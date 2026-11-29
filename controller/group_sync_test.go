package controller

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupGroupSyncTestEnv(t *testing.T, dsn string) *gorm.DB {
	t.Helper()
	gin.SetMode(gin.TestMode)
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(
		&model.Option{},
		&model.Channel{},
		&model.Ability{},
		&model.Model{},
		&model.Vendor{},
		&model.AuditLog{},
	))

	origDB := model.DB
	origLogDB := model.LOG_DB
	origRedis := common.RedisEnabled
	origOptionMap := common.OptionMap
	origRatios := ratio_setting.GroupRatio2JSONString()
	origUsable := setting.UserUsableGroups2JSONString()
	origUserMgmt := ratio_setting.UserManagementGroups2JSONString()
	origGroupExpr := billing_setting.GetGroupBillingExprCopy()
	origPricingOrder := console_setting.GetConsoleSetting().PricingFilterOrder
	origStatusOrder := console_setting.GetConsoleSetting().ChannelStatusGroupOrder

	model.DB = db
	model.LOG_DB = db
	common.RedisEnabled = false
	common.OptionMapRWMutex.Lock()
	common.OptionMap = map[string]string{}
	common.OptionMapRWMutex.Unlock()

	t.Cleanup(func() {
		_ = ratio_setting.UpdateGroupRatioByJSONString(origRatios)
		_ = setting.UpdateUserUsableGroupsByJSONString(origUsable)
		_ = ratio_setting.UpdateUserManagementGroupsByJSONString(origUserMgmt)
		if encoded, marshalErr := common.Marshal(origGroupExpr); marshalErr == nil {
			_ = model.UpdateOptionsBulk(map[string]string{billing_setting.GroupBillingExprOption: string(encoded)})
		}
		console_setting.GetConsoleSetting().PricingFilterOrder = origPricingOrder
		console_setting.GetConsoleSetting().ChannelStatusGroupOrder = origStatusOrder
		model.DB = origDB
		model.LOG_DB = origLogDB
		common.RedisEnabled = origRedis
		common.OptionMapRWMutex.Lock()
		common.OptionMap = origOptionMap
		common.OptionMapRWMutex.Unlock()
	})
	return db
}

func TestUpdateGroupSettingsSyncsDependentOptionsAndGuardsEnabledChannels(t *testing.T) {
	db := setupGroupSyncTestEnv(t, "file:ctrl_group_sync_prune?mode=memory&cache=shared")

	require.NoError(t, model.UpdateOptionsBulk(map[string]string{
		model.GroupRatioOptionKey:                       `{"default":1,"legacy":0.5,"active":1}`,
		model.UserUsableGroupsOptionKey:                 `{"default":"Default","legacy":"Legacy","active":"Active"}`,
		model.UserManagementGroupsOptionKey:             `{}`,
		console_setting.PricingFilterOrderOption:        `{"vendors":["OpenAI"],"groups":["legacy","active","default"]}`,
		console_setting.ChannelStatusGroupOrderOption:   `["legacy","active","default"]`,
		billing_setting.GroupBillingExprOption:          `{"legacy::gpt-image-2":"tier(\"image\", fixed(0.12))","active::seedream-5.5":"tier(\"image\", fixed(0.07))"}`,
	}))

	ch := &model.Channel{
		Name:   "legacy-image",
		Type:   constant.ChannelTypeOpenAI,
		Status: common.ChannelStatusEnabled,
		Models: "seedream-5.5",
		Group:  "legacy",
	}
	require.NoError(t, db.Create(ch).Error)
	require.NoError(t, ch.AddAbilities(db))

	// Removing a group still referenced by an enabled channel must fail atomically.
	code, resp := sendGroupOptionRequest(t, UpdateGroupSettings, "/api/option/group_settings", map[string]any{
		"options": map[string]any{
			model.GroupRatioOptionKey:       `{"default":1,"active":1}`,
			model.UserUsableGroupsOptionKey: `{"default":"Default","active":"Active"}`,
		},
	})
	assert.Equal(t, http.StatusOK, code)
	assert.Equal(t, false, resp["success"])
	assert.Contains(t, resp["message"], "legacy")
	assert.Equal(t, []string{"legacy", "active", "default"}, console_setting.GetPricingFilterOrder().Groups)

	// Once the channel is disabled, removing the group succeeds and prunes dependent options.
	ch.Status = common.ChannelStatusManuallyDisabled
	require.NoError(t, db.Save(ch).Error)
	require.NoError(t, ch.UpdateAbilities(db))

	code, resp = sendGroupOptionRequest(t, UpdateGroupSettings, "/api/option/group_settings", map[string]any{
		"options": map[string]any{
			model.GroupRatioOptionKey:       `{"default":1,"active":1}`,
			model.UserUsableGroupsOptionKey: `{"default":"Default","active":"Active"}`,
		},
	})
	assert.Equal(t, http.StatusOK, code)
	assert.Equal(t, true, resp["success"])
	assert.Equal(t, []string{"OpenAI"}, console_setting.GetPricingFilterOrder().Vendors)
	assert.Equal(t, []string{"active", "default"}, console_setting.GetPricingFilterOrder().Groups)
	assert.Equal(t, []string{"active", "default"}, console_setting.GetChannelStatusGroupOrder())
	assert.Equal(t, map[string]string{
		"active::seedream-5.5": `tier("image", fixed(0.07))`,
	}, billing_setting.GetGroupBillingExprCopy())

	// Converting a billing group to user-management-only also prunes it from billing/display options.
	code, resp = sendGroupOptionRequest(t, UpdateGroupSettings, "/api/option/group_settings", map[string]any{
		"options": map[string]any{
			model.GroupRatioOptionKey:           `{"default":1}`,
			model.UserUsableGroupsOptionKey:     `{"default":"Default"}`,
			model.UserManagementGroupsOptionKey: `{"active":"User tier"}`,
		},
	})
	assert.Equal(t, http.StatusOK, code)
	assert.Equal(t, true, resp["success"])
	assert.Equal(t, []string{"default"}, console_setting.GetPricingFilterOrder().Groups)
	assert.Equal(t, []string{"default"}, console_setting.GetChannelStatusGroupOrder())
	assert.Empty(t, billing_setting.GetGroupBillingExprCopy())
}

func TestUpdatePricingFilterOrderOptionPrunesStaleGroups(t *testing.T) {
	_ = setupGroupSyncTestEnv(t, "file:ctrl_pricing_filter_order_prune?mode=memory&cache=shared")

	require.NoError(t, model.UpdateOptionsBulk(map[string]string{
		model.GroupRatioOptionKey:       `{"default":1,"active":1}`,
		model.UserUsableGroupsOptionKey: `{"default":"Default","active":"Active"}`,
	}))

	code, resp := sendGroupOptionRequest(t, UpdateOption, "/api/option/", map[string]any{
		"key":   console_setting.PricingFilterOrderOption,
		"value": `{"vendors":["OpenAI"],"groups":["ghost-old","active","default"]}`,
	})
	assert.Equal(t, http.StatusOK, code)
	assert.Equal(t, true, resp["success"])
	assert.Equal(t, []string{"OpenAI"}, console_setting.GetPricingFilterOrder().Vendors)
	assert.Equal(t, []string{"active", "default"}, console_setting.GetPricingFilterOrder().Groups)
}

func TestModelSquareStateMarksUnexposedGroupChannelUnavailable(t *testing.T) {
	db := setupGroupSyncTestEnv(t, "file:ctrl_model_square_unexposed?mode=memory&cache=shared")

	require.NoError(t, model.UpdateOptionsBulk(map[string]string{
		model.GroupRatioOptionKey:       `{"default":1,"image-line":1}`,
		model.UserUsableGroupsOptionKey: `{"default":"Default","image-line":"Image line"}`,
	}))

	meta := &model.Model{ModelName: "seedream-5.5", Status: 1}
	require.NoError(t, db.Create(meta).Error)

	ch := &model.Channel{
		Name:   "EzAI Seedream",
		Type:   constant.ChannelTypeOpenAI,
		Status: common.ChannelStatusEnabled,
		Models: "seedream-5.5",
		Group:  "stale-promo",
	}
	require.NoError(t, db.Create(ch).Error)
	require.NoError(t, ch.AddAbilities(db))

	r := gin.New()
	r.GET("/api/models/search", SearchModelsMeta)

	queryModel := func() model.Model {
		w := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/api/models/search?keyword=seedream-5.5&page_size=10", bytes.NewReader(nil))
		r.ServeHTTP(w, req)
		require.Equal(t, http.StatusOK, w.Code)
		var out struct {
			Success bool `json:"success"`
			Data    struct {
				Items []model.Model `json:"items"`
			} `json:"data"`
		}
		require.NoError(t, json.Unmarshal(w.Body.Bytes(), &out))
		require.True(t, out.Success)
		require.Len(t, out.Data.Items, 1)
		return out.Data.Items[0]
	}

	item := queryModel()
	assert.Equal(t, model.ModelSquareUnavailable, item.SquareState)
	assert.Len(t, item.BoundChannels, 1)
	assert.Equal(t, []string{"stale-promo"}, item.EnableGroups)

	// Reassigning the channel to an exposed usable group makes the model visible.
	ch.Group = "image-line"
	require.NoError(t, db.Save(ch).Error)
	require.NoError(t, ch.UpdateAbilities(db))

	item = queryModel()
	assert.Equal(t, model.ModelSquareVisible, item.SquareState)
	assert.Equal(t, []string{"image-line"}, item.EnableGroups)
}
