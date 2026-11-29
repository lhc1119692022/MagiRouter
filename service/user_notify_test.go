package service

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/system_setting"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

// A low-balance reminder goes out once, on the charge that takes a wallet or
// subscription balance below the threshold. A balance already below it earns
// nothing more until a top-up lifts it back above the line. The site switch
// and the user's switch both turn reminders off; a user who never chose gets
// them.
func TestQuotaReminderFiresOncePerDrop(t *testing.T) {
	previousEnabled, previousThreshold := common.QuotaRemindEnabled, common.QuotaRemindThreshold
	t.Cleanup(func() {
		common.QuotaRemindEnabled, common.QuotaRemindThreshold = previousEnabled, previousThreshold
	})
	common.QuotaRemindThreshold = 1000
	on, off := true, false
	// changes move the balance from start: negative ones are charges, which
	// may remind; positive ones are top-ups. want holds one entry per charge.
	for _, tc := range []struct {
		name        string
		siteEnabled bool
		setting     dto.UserSetting
		start       int64
		changes     []int64
		want        []bool
	}{
		{
			name:        "never chosen: one reminder per drop, again after a top-up",
			siteEnabled: true,
			start:       1500,
			changes:     []int64{-400, -200, -300, +1500, -1200},
			want:        []bool{false, true, false, true},
		},
		{
			name:        "switched on with its own threshold",
			siteEnabled: true,
			setting:     dto.UserSetting{QuotaWarningEnabled: &on, QuotaWarningThreshold: 5000},
			start:       6000,
			changes:     []int64{-500, -600, -2000},
			want:        []bool{false, true, false},
		},
		{
			name:        "a charge that lands exactly on the threshold does not remind",
			siteEnabled: true,
			start:       1200,
			changes:     []int64{-200, -1},
			want:        []bool{false, true},
		},
		{
			name:        "user switched off",
			siteEnabled: true,
			setting:     dto.UserSetting{QuotaWarningEnabled: &off},
			start:       1500,
			changes:     []int64{-600},
			want:        []bool{false},
		},
		{
			name:    "site switched off",
			setting: dto.UserSetting{QuotaWarningEnabled: &on},
			start:   1500,
			changes: []int64{-600},
			want:    []bool{false},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			common.QuotaRemindEnabled = tc.siteEnabled
			got := make([]bool, 0, len(tc.want))
			balance := tc.start
			for _, change := range tc.changes {
				if change < 0 {
					got = append(got, quotaReminderDue(tc.setting, balance, balance+change))
				}
				balance += change
			}
			assert.Equal(t, tc.want, got)
		})
	}
}

// Channel notices go to every enabled administrator whose channel switch is
// on, in that administrator's saved language. Until an administrator chooses,
// root receives them and other administrators do not; other users never do.
func TestChannelNoticesFollowEachAdministratorsSwitch(t *testing.T) {
	previousDB := model.DB
	previousCache, previousRedis := common.MemoryCacheEnabled, common.RedisEnabled
	previousNotifyLimit := constant.NotifyLimitCount
	previousClient, previousWorker := httpClient, system_setting.WorkerUrl
	fetch := system_setting.GetFetchSetting()
	previousFetch := *fetch
	monitorSetting := operation_setting.GetMonitorSetting()
	previousMonitor := *monitorSetting
	ResetChannelNotifyCooldownForTest()
	t.Cleanup(func() {
		model.DB = previousDB
		common.MemoryCacheEnabled, common.RedisEnabled = previousCache, previousRedis
		constant.NotifyLimitCount = previousNotifyLimit
		httpClient, system_setting.WorkerUrl = previousClient, previousWorker
		*fetch = previousFetch
		*monitorSetting = previousMonitor
		ResetChannelNotifyCooldownForTest()
	})
	monitorSetting.ChannelNotifyOnlyCritical = false
	monitorSetting.ChannelNotifyOnEnable = true
	monitorSetting.ChannelNotifyCooldownMinutes = 0
	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := database.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	require.NoError(t, database.AutoMigrate(&model.Channel{}, &model.Ability{}, &model.User{}))
	model.DB = database
	common.MemoryCacheEnabled, common.RedisEnabled = false, false
	constant.NotifyLimitCount = 100

	var mutex sync.Mutex
	received := map[string][]string{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var payload WebhookPayload
		if err := common.DecodeJson(r.Body, &payload); err == nil {
			mutex.Lock()
			recipient := strings.TrimPrefix(r.URL.Path, "/")
			received[recipient] = append(received[recipient], payload.Type+" "+payload.Title)
			mutex.Unlock()
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(server.Close)
	httpClient, system_setting.WorkerUrl = server.Client(), ""
	fetch.EnableSSRFProtection = false

	on, off := true, false
	for _, user := range []struct {
		name     string
		role     int
		status   int
		receives *bool
		language string
	}{
		{"root-never-chose", common.RoleRootUser, common.UserStatusEnabled, nil, ""},
		{"root-turned-off", common.RoleRootUser, common.UserStatusEnabled, &off, ""},
		{"admin-never-chose", common.RoleAdminUser, common.UserStatusEnabled, nil, ""},
		{"admin-turned-on", common.RoleAdminUser, common.UserStatusEnabled, &on, "zhCN"},
		{"disabled-admin-turned-on", common.RoleAdminUser, common.UserStatusDisabled, &on, ""},
		{"user-with-switch-stored-on", common.RoleCommonUser, common.UserStatusEnabled, &on, ""},
	} {
		setting, err := common.Marshal(dto.UserSetting{
			NotifyType:           dto.NotifyTypeWebhook,
			WebhookUrl:           server.URL + "/" + user.name,
			ChannelNotifyEnabled: user.receives,
			Language:             user.language,
		})
		require.NoError(t, err)
		require.NoError(t, database.Create(&model.User{Username: user.name, Role: user.role, Status: user.status, Setting: string(setting), AffCode: user.name}).Error)
	}
	channel := &model.Channel{Name: "notice-review", Key: "fixture-key", Type: 1, Status: common.ChannelStatusEnabled, Group: "default", Models: "test-model"}
	require.NoError(t, channel.Insert())

	DisableChannel(types.ChannelError{ChannelId: channel.Id, ChannelName: channel.Name, AutoBan: true}, "upstream failed")
	EnableChannel(channel.Id, "", channel.Name)
	NotifyChannelWatchers(dto.NotifyTypeChannelTest, func(lang string) (string, string) {
		return i18n.Translate(lang, i18n.MsgChannelTestCompletedSubject), i18n.Translate(lang, i18n.MsgChannelTestCompletedContent)
	})

	disabledType := formatNotifyType(channel.Id, common.ChannelStatusAutoDisabled)
	enabledType := formatNotifyType(channel.Id, common.ChannelStatusEnabled)
	assert.Equal(t, map[string][]string{
		"root-never-chose": {
			fmt.Sprintf(`%s Channel "notice-review" (#%d) has been disabled`, disabledType, channel.Id),
			fmt.Sprintf(`%s Channel "notice-review" (#%d) has been enabled`, enabledType, channel.Id),
			"channel_test Channel test completed",
		},
		"admin-turned-on": {
			fmt.Sprintf("%s 通道「notice-review」（#%d）已被禁用", disabledType, channel.Id),
			fmt.Sprintf("%s 通道「notice-review」（#%d）已被启用", enabledType, channel.Id),
			"channel_test 通道测试完成",
		},
	}, received)
}

func setupChannelNotifyFilterTest(t *testing.T) (*gorm.DB, func() []WebhookPayload, func()) {
	t.Helper()
	previousDB := model.DB
	previousCache, previousRedis := common.MemoryCacheEnabled, common.RedisEnabled
	previousNotifyLimit := constant.NotifyLimitCount
	previousClient, previousWorker := httpClient, system_setting.WorkerUrl
	previousKeywords := append([]string(nil), operation_setting.AutomaticDisableKeywords...)
	previousNow := channelNotifyNow
	fetch := system_setting.GetFetchSetting()
	previousFetch := *fetch
	monitorSetting := operation_setting.GetMonitorSetting()
	previousMonitor := *monitorSetting
	ResetChannelNotifyCooldownForTest()
	t.Cleanup(func() {
		model.DB = previousDB
		common.MemoryCacheEnabled, common.RedisEnabled = previousCache, previousRedis
		constant.NotifyLimitCount = previousNotifyLimit
		httpClient, system_setting.WorkerUrl = previousClient, previousWorker
		operation_setting.AutomaticDisableKeywords = previousKeywords
		channelNotifyNow = previousNow
		*fetch = previousFetch
		*monitorSetting = previousMonitor
		ResetChannelNotifyCooldownForTest()
	})

	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := database.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	require.NoError(t, database.AutoMigrate(&model.Channel{}, &model.Ability{}, &model.User{}))
	model.DB = database
	common.MemoryCacheEnabled, common.RedisEnabled = false, false
	constant.NotifyLimitCount = 100
	monitorSetting.ChannelNotifyOnlyCritical = true
	monitorSetting.ChannelNotifyOnEnable = false
	monitorSetting.ChannelNotifyCooldownMinutes = 0

	var mutex sync.Mutex
	var payloads []WebhookPayload
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var payload WebhookPayload
		if err := common.DecodeJson(r.Body, &payload); err == nil {
			mutex.Lock()
			payloads = append(payloads, payload)
			mutex.Unlock()
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(server.Close)
	httpClient, system_setting.WorkerUrl = server.Client(), ""
	fetch.EnableSSRFProtection = false

	settingBytes, err := common.Marshal(dto.UserSetting{
		NotifyType: dto.NotifyTypeWebhook,
		WebhookUrl: server.URL,
	})
	require.NoError(t, err)
	require.NoError(t, database.Create(&model.User{
		Username: "root-watcher",
		Role:     common.RoleRootUser,
		Status:   common.UserStatusEnabled,
		Setting:  string(settingBytes),
		AffCode:  "root-watcher",
	}).Error)

	readPayloads := func() []WebhookPayload {
		mutex.Lock()
		defer mutex.Unlock()
		return append([]WebhookPayload(nil), payloads...)
	}
	clearPayloads := func() {
		mutex.Lock()
		defer mutex.Unlock()
		payloads = nil
	}
	return database, readPayloads, clearPayloads
}

func TestChannelNotifyFiltersTransientWithBackupVsLastChannel(t *testing.T) {
	_, readPayloads, clearPayloads := setupChannelNotifyFilterTest(t)

	primary := &model.Channel{Name: "primary", Key: "k1", Type: 1, Status: common.ChannelStatusEnabled, Group: "default", Models: "gpt-4o"}
	backup := &model.Channel{Name: "backup", Key: "k2", Type: 1, Status: common.ChannelStatusEnabled, Group: "default", Models: "gpt-4o"}
	require.NoError(t, primary.Insert())
	require.NoError(t, backup.Insert())

	DisableChannel(types.ChannelError{ChannelId: primary.Id, ChannelName: primary.Name, AutoBan: true}, "consecutive upstream failures (3/3): status code: 502")
	assert.Empty(t, readPayloads())

	DisableChannel(types.ChannelError{ChannelId: backup.Id, ChannelName: backup.Name, AutoBan: true}, "response time 35s exceeded threshold 30s")
	notices := readPayloads()
	require.Len(t, notices, 1)
	assert.Equal(t, formatNotifyType(backup.Id, common.ChannelStatusAutoDisabled), notices[0].Type)

	clearPayloads()
}

func TestChannelNotifyCriticalReasonsAlwaysNotifyWithBackup(t *testing.T) {
	_, readPayloads, clearPayloads := setupChannelNotifyFilterTest(t)
	operation_setting.AutomaticDisableKeywords = []string{"custom fatal vendor outage"}

	backup := &model.Channel{Name: "backup", Key: "backup-key", Type: 1, Status: common.ChannelStatusEnabled, Group: "default", Models: "gpt-4o"}
	require.NoError(t, backup.Insert())

	reasons := []string{
		"upstream returned status code: 401",
		"Insufficient balance for request",
		"plugin_needs_login",
		"upstream error: custom fatal vendor outage",
	}
	for index, reason := range reasons {
		clearPayloads()
		channel := &model.Channel{
			Name:   fmt.Sprintf("critical-%d", index),
			Key:    fmt.Sprintf("k-%d", index),
			Type:   1,
			Status: common.ChannelStatusEnabled,
			Group:  "default",
			Models: "gpt-4o",
		}
		require.NoError(t, channel.Insert())

		DisableChannel(types.ChannelError{ChannelId: channel.Id, ChannelName: channel.Name, AutoBan: true}, reason)
		notices := readPayloads()
		require.Len(t, notices, 1, "expected critical alert for reason %q", reason)
		assert.Equal(t, formatNotifyType(channel.Id, common.ChannelStatusAutoDisabled), notices[0].Type)
	}
}

func TestChannelNotifyMultiKeySingleKeyDisableSuppressed(t *testing.T) {
	_, readPayloads, clearPayloads := setupChannelNotifyFilterTest(t)

	multi := &model.Channel{
		Name:   "multi-key",
		Key:    "fixture-key-1\nfixture-key-2",
		Type:   1,
		Status: common.ChannelStatusEnabled,
		Group:  "default",
		Models: "gpt-4o",
		ChannelInfo: model.ChannelInfo{
			IsMultiKey:   true,
			MultiKeySize: 2,
			MultiKeyMode: constant.MultiKeyModePolling,
		},
	}
	require.NoError(t, multi.Insert())

	DisableChannel(types.ChannelError{
		ChannelId:   multi.Id,
		ChannelName: multi.Name,
		IsMultiKey:  true,
		UsingKey:    "fixture-key-1",
		AutoBan:     true,
	}, "invalid_api_key")
	assert.Empty(t, readPayloads())

	clearPayloads()
	DisableChannel(types.ChannelError{
		ChannelId:   multi.Id,
		ChannelName: multi.Name,
		IsMultiKey:  true,
		UsingKey:    "fixture-key-2",
		AutoBan:     true,
	}, "invalid_api_key")
	notices := readPayloads()
	require.Len(t, notices, 1)
	assert.Equal(t, formatNotifyType(multi.Id, common.ChannelStatusAutoDisabled), notices[0].Type)
}

func TestChannelNotifyEnableControlledBySetting(t *testing.T) {
	_, readPayloads, clearPayloads := setupChannelNotifyFilterTest(t)
	monitorSetting := operation_setting.GetMonitorSetting()

	channel := &model.Channel{Name: "recoverable", Key: "k1", Type: 1, Status: common.ChannelStatusAutoDisabled, Group: "default", Models: "gpt-4o"}
	require.NoError(t, channel.Insert())

	EnableChannel(channel.Id, "", channel.Name)
	assert.Empty(t, readPayloads())

	require.True(t, model.UpdateChannelStatus(channel.Id, "", common.ChannelStatusAutoDisabled, "timeout"))
	clearPayloads()
	monitorSetting.ChannelNotifyOnEnable = true
	EnableChannel(channel.Id, "", channel.Name)
	notices := readPayloads()
	require.Len(t, notices, 1)
	assert.Equal(t, formatNotifyType(channel.Id, common.ChannelStatusEnabled), notices[0].Type)
}

func TestChannelNotifyCooldownSuppressesRepeatedAlerts(t *testing.T) {
	_, readPayloads, clearPayloads := setupChannelNotifyFilterTest(t)
	monitorSetting := operation_setting.GetMonitorSetting()
	monitorSetting.ChannelNotifyCooldownMinutes = 60

	currentTime := time.Date(2026, 11, 29, 12, 0, 0, 0, time.UTC)
	channelNotifyNow = func() time.Time { return currentTime }

	channel := &model.Channel{Name: "flapping", Key: "k1", Type: 1, Status: common.ChannelStatusEnabled, Group: "default", Models: "gpt-4o"}
	require.NoError(t, channel.Insert())

	DisableChannel(types.ChannelError{ChannelId: channel.Id, ChannelName: channel.Name, AutoBan: true}, "status code: 401")
	require.Len(t, readPayloads(), 1)

	clearPayloads()
	require.True(t, model.UpdateChannelStatus(channel.Id, "", common.ChannelStatusEnabled, ""))
	currentTime = currentTime.Add(30 * time.Minute)
	DisableChannel(types.ChannelError{ChannelId: channel.Id, ChannelName: channel.Name, AutoBan: true}, "status code: 401")
	assert.Empty(t, readPayloads())

	require.True(t, model.UpdateChannelStatus(channel.Id, "", common.ChannelStatusEnabled, ""))
	currentTime = currentTime.Add(30 * time.Minute)
	DisableChannel(types.ChannelError{ChannelId: channel.Id, ChannelName: channel.Name, AutoBan: true}, "status code: 401")
	require.Len(t, readPayloads(), 1)
}
