package controller

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestProcessChannelErrorUsesSnapshotWithoutLeakingChannelMetadata(t *testing.T) {
	gin.SetMode(gin.TestMode)
	previousDB, previousLogDB := model.DB, model.LOG_DB
	previousRedisEnabled := common.RedisEnabled
	previousMainDatabaseType := common.MainDatabaseType()
	previousLogDatabaseType := common.LogDatabaseType()
	previousErrorLogEnabled := constant.ErrorLogEnabled

	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := database.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	require.NoError(t, database.AutoMigrate(&model.User{}, &model.Log{}))
	model.DB, model.LOG_DB = database, database
	common.RedisEnabled = false
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	constant.ErrorLogEnabled = true
	t.Cleanup(func() {
		model.DB, model.LOG_DB = previousDB, previousLogDB
		common.RedisEnabled = previousRedisEnabled
		common.SetDatabaseTypes(previousMainDatabaseType, previousLogDatabaseType)
		constant.ErrorLogEnabled = previousErrorLogEnabled
		require.NoError(t, sqlDB.Close())
	})

	require.NoError(t, database.Create(&model.User{Id: 7, Username: "log-owner", Group: "default"}).Error)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	ctx.Set("id", 7)
	ctx.Set("username", "log-owner")
	ctx.Set("token_name", "test-token")
	ctx.Set("token_id", 11)
	ctx.Set("original_model", "gpt-test")
	ctx.Set("group", "default")
	ctx.Set("channel_id", 202)
	ctx.Set("channel_name", "mutable-context-channel")
	ctx.Set("channel_type", 9)
	ctx.Set("use_channel", []string{"101"})
	ctx.Set(common.RequestIdKey, "local-req-7")
	ctx.Set(common.UpstreamRequestIdKey, "upstream-req-secret-7")
	common.SetContextKey(ctx, constant.ContextKeyRequestStartTime, time.Now().Add(-time.Second))

	channelSnapshot := types.ChannelError{
		ChannelId:   101,
		ChannelType: 1,
		ChannelName: "snapshot-channel",
		AutoBan:     false,
	}
	apiErr := types.NewOpenAIError(errors.New("upstream https://secret-source.example.net failed"), types.ErrorCodeBadResponseStatusCode, http.StatusBadGateway)

	// Intermediate retry failure logs to server/auto-ban path only and must not write a user-visible DB row.
	service.HandleChannelError(ctx, channelSnapshot, apiErr)
	var countAfterRetryAttempt int64
	require.NoError(t, database.Model(&model.Log{}).Count(&countAfterRetryAttempt).Error)
	assert.Zero(t, countAfterRetryAttempt)

	processChannelError(ctx, channelSnapshot, apiErr, nil)

	var stored model.Log
	require.NoError(t, database.First(&stored).Error)
	assert.Equal(t, channelSnapshot.ChannelId, stored.ChannelId)
	assert.Equal(t, "upstream-req-secret-7", stored.UpstreamRequestId)
	assert.NotContains(t, stored.Content, "secret-source.example.net")
	assert.Contains(t, stored.Content, "status_code=502")
	storedOther, err := common.StrToMap(stored.Other)
	require.NoError(t, err)
	assert.Equal(t, float64(http.StatusBadGateway), storedOther["status_code"])
	assert.Equal(t, "upstream_error", storedOther["error_type"])
	assert.Equal(t, "upstream_error", storedOther["error_code"])
	for _, key := range []string{"channel_id", "channel_name", "channel_type"} {
		assert.NotContains(t, storedOther, key)
	}
	adminInfo, ok := storedOther["admin_info"].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, []any{"101"}, adminInfo["use_channel"])
	assert.Contains(t, adminInfo["upstream_error"], "status_code=502")

	logs, total, err := model.GetUserLogs(7, model.LogFilter{Type: model.LogTypeError}, 0, 10)
	require.NoError(t, err)
	require.Equal(t, int64(1), total)
	require.Len(t, logs, 1)
	assert.Zero(t, logs[0].ChannelId)
	assert.Empty(t, logs[0].ChannelName)
	assert.Empty(t, logs[0].UpstreamRequestId)
	assert.Equal(t, "local-req-7", logs[0].RequestId)
	assert.NotContains(t, logs[0].Content, "secret-source.example.net")
	userOther, err := common.StrToMap(logs[0].Other)
	require.NoError(t, err)
	assert.NotContains(t, userOther, "admin_info")
	for _, key := range []string{"channel_id", "channel_name", "channel_type"} {
		assert.NotContains(t, userOther, key)
	}
}

func TestLogFilterFromQueryHidesUpstreamRequestIdForNonAdmin(t *testing.T) {
	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/log/self?request_id=local-1&upstream_request_id=up-secret&channel=9&username=alice", nil)

	userFilter, ok := logFilterFromQuery(ctx, false)
	require.True(t, ok)
	assert.Equal(t, "local-1", userFilter.RequestId)
	assert.Empty(t, userFilter.UpstreamRequestId)
	assert.Zero(t, userFilter.Channel)
	assert.Empty(t, userFilter.Username)

	adminFilter, ok := logFilterFromQuery(ctx, true)
	require.True(t, ok)
	assert.Equal(t, "local-1", adminFilter.RequestId)
	assert.Equal(t, "up-secret", adminFilter.UpstreamRequestId)
	assert.Equal(t, 9, adminFilter.Channel)
	assert.Equal(t, "alice", adminFilter.Username)
}

func setupRelayLoopErrorLogTestEnv(t *testing.T, upstreamURL string) (*gorm.DB, *model.Channel) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	require.NoError(t, i18n.Init())
	service.InitHttpClient()
	service.ResetAllChannelFailureCountsForTest()
	t.Cleanup(service.ResetAllChannelFailureCountsForTest)

	previousDB, previousLogDB := model.DB, model.LOG_DB
	previousRedisEnabled := common.RedisEnabled
	previousMemoryCache := common.MemoryCacheEnabled
	previousMainType, previousLogType := common.MainDatabaseType(), common.LogDatabaseType()
	previousErrorLogEnabled := constant.ErrorLogEnabled
	previousRetryTimes := common.RetryTimes
	previousRetryMaxElapsed := common.RelayRetryMaxElapsed
	previousAutoDisable := common.AutomaticDisableChannelEnabled
	previousUsableGroups := setting.UserUsableGroups2JSONString()
	previousGroupRatios := ratio_setting.GroupRatio2JSONString()
	general := operation_setting.GetGeneralSetting()
	previousPingEnabled, previousPingSeconds := general.PingIntervalEnabled, general.PingIntervalSeconds

	dsn := fmt.Sprintf("file:%s?mode=memory&cache=shared", strings.ReplaceAll(t.Name(), "/", "_"))
	database, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := database.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	require.NoError(t, database.AutoMigrate(&model.User{}, &model.UserSubscription{}, &model.Token{}, &model.Channel{}, &model.Ability{}, &model.Log{}))

	model.DB, model.LOG_DB = database, database
	common.RedisEnabled = false
	common.MemoryCacheEnabled = true
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	constant.ErrorLogEnabled = true
	common.AutomaticDisableChannelEnabled = false
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"测试":"测试","default":"Default"}`))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"测试":1,"default":1}`))

	t.Cleanup(func() {
		model.DB, model.LOG_DB = previousDB, previousLogDB
		common.RedisEnabled = previousRedisEnabled
		common.MemoryCacheEnabled = previousMemoryCache
		common.SetDatabaseTypes(previousMainType, previousLogType)
		constant.ErrorLogEnabled = previousErrorLogEnabled
		common.RetryTimes = previousRetryTimes
		common.RelayRetryMaxElapsed = previousRetryMaxElapsed
		common.AutomaticDisableChannelEnabled = previousAutoDisable
		general.PingIntervalEnabled, general.PingIntervalSeconds = previousPingEnabled, previousPingSeconds
		require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(previousUsableGroups))
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(previousGroupRatios))
		if previousMemoryCache && previousDB != nil &&
			previousDB.Migrator().HasTable(&model.Channel{}) && previousDB.Migrator().HasTable(&model.Ability{}) {
			model.InitChannelCache()
		}
		require.NoError(t, sqlDB.Close())
	})

	require.NoError(t, database.Create(&model.User{Id: 1, Username: "root", Group: "default", Quota: 1_000_000_000, Status: common.UserStatusEnabled}).Error)
	require.NoError(t, database.Create(&model.Token{Id: 11, UserId: 1, Key: "sk-test", Name: "测试", Group: "测试", Status: common.TokenStatusEnabled, UnlimitedQuota: true}).Error)
	autoBan := 0
	priority := int64(20)
	weight := uint(10)
	channel := &model.Channel{
		Id:       102,
		Type:     constant.ChannelTypeOpenAI,
		Key:      "upstream-key",
		Status:   common.ChannelStatusEnabled,
		Name:     "single-image-upstream",
		BaseURL:  common.GetPointer(upstreamURL),
		Models:   "gpt-image-2.5-sunburst",
		Group:    "测试",
		Priority: &priority,
		Weight:   &weight,
		AutoBan:  &autoBan,
	}
	require.NoError(t, database.Create(channel).Error)
	require.NoError(t, channel.AddAbilities(database))
	model.InitChannelCache()
	return database, channel
}

func newRelayImageEditContext(t *testing.T, reqCtx context.Context, channel *model.Channel) (*gin.Context, *httptest.ResponseRecorder) {
	t.Helper()
	body := `{"model":"gpt-image-2.5-sunburst","prompt":"make car brighter","stream":true}`
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", strings.NewReader(body)).WithContext(reqCtx)
	c.Request.Header.Set("Content-Type", "application/json")
	c.Set("id", 1)
	c.Set("username", "root")
	c.Set("token_id", 11)
	c.Set("token_name", "测试")
	c.Set("token_unlimited_quota", true)
	c.Set("group", "测试")
	c.Set("original_model", "gpt-image-2.5-sunburst")
	c.Set(common.RequestIdKey, "req-relay-loop-test")
	common.SetContextKey(c, constant.ContextKeyUserGroup, "default")
	common.SetContextKey(c, constant.ContextKeyUserQuota, 1_000_000_000)
	common.SetContextKey(c, constant.ContextKeyRequestStartTime, time.Now())
	require.Nil(t, middleware.SetupContextForSelectedChannel(c, channel, "gpt-image-2.5-sunburst"))
	return c, recorder
}

func TestRelayStopsCascadingSlow502RetriesAndRecordsErrorLog(t *testing.T) {
	var upstreamCalls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		upstreamCalls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadGateway)
		_, _ = w.Write([]byte(`{"error":{"message":"Upstream service temporarily unavailable","type":"openai_error"}}`))
	}))
	defer server.Close()

	database, channel := setupRelayLoopErrorLogTestEnv(t, server.URL)
	common.RetryTimes = 2
	common.RelayRetryMaxElapsed = 180
	general := operation_setting.GetGeneralSetting()
	general.PingIntervalEnabled = false

	c, recorder := newRelayImageEditContext(t, context.Background(), channel)
	// Simulate an attempt that already spent 250s before returning 502.
	common.SetContextKey(c, constant.ContextKeyRequestStartTime, time.Now().Add(-250*time.Second))

	Relay(c, types.RelayFormatOpenAIImage)

	assert.Equal(t, int32(1), upstreamCalls.Load(), "slow 502 past retry time budget must not trigger additional retries")
	assert.Equal(t, http.StatusBadGateway, recorder.Code)

	var storedLogs []model.Log
	require.NoError(t, database.Order("id asc").Find(&storedLogs).Error)
	require.Len(t, storedLogs, 1, "final failure must write exactly one DB error log")
	assert.Equal(t, model.LogTypeError, storedLogs[0].Type)
	assert.Equal(t, "测试", storedLogs[0].Group)
	assert.Contains(t, storedLogs[0].Other, "retry_time_budget_exhausted")
}

func TestRelayRecordsErrorLogWhenRetryChannelLookupFails(t *testing.T) {
	var upstreamCalls atomic.Int32
	var database *gorm.DB
	var channel *model.Channel
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if upstreamCalls.Add(1) == 1 {
			// Disable the only channel before retry selects next channel.
			require.NoError(t, database.Model(&model.Channel{}).Where("id = ?", channel.Id).Update("status", common.ChannelStatusManuallyDisabled).Error)
			require.NoError(t, database.Model(&model.Ability{}).Where("channel_id = ?", channel.Id).Update("enabled", false).Error)
			model.InitChannelCache()
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadGateway)
		_, _ = w.Write([]byte(`{"error":{"message":"Upstream service temporarily unavailable","type":"openai_error"}}`))
	}))
	defer server.Close()

	database, channel = setupRelayLoopErrorLogTestEnv(t, server.URL)
	common.RetryTimes = 2
	common.RelayRetryMaxElapsed = 180
	general := operation_setting.GetGeneralSetting()
	general.PingIntervalEnabled = false

	c, _ := newRelayImageEditContext(t, context.Background(), channel)
	Relay(c, types.RelayFormatOpenAIImage)

	assert.Equal(t, int32(1), upstreamCalls.Load())
	var storedLogs []model.Log
	require.NoError(t, database.Order("id asc").Find(&storedLogs).Error)
	require.Len(t, storedLogs, 1, "getChannel failure after retryable attempt must still persist a DB error log")
	assert.Equal(t, model.LogTypeError, storedLogs[0].Type)
	assert.Equal(t, channel.Id, storedLogs[0].ChannelId)
	assert.Equal(t, "测试", storedLogs[0].Group)
}

func TestRelayCancelsInFlightStreamAndLogs499WithoutRetry(t *testing.T) {
	var upstreamCalls atomic.Int32
	upstreamStarted := make(chan struct{})
	upstreamCanceled := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		upstreamCalls.Add(1)
		_, _ = io.Copy(io.Discard, r.Body)
		close(upstreamStarted)
		<-r.Context().Done()
		close(upstreamCanceled)
	}))
	defer server.Close()

	database, channel := setupRelayLoopErrorLogTestEnv(t, server.URL)
	common.RetryTimes = 2
	common.RelayRetryMaxElapsed = 180
	general := operation_setting.GetGeneralSetting()
	general.PingIntervalEnabled = false

	reqCtx, cancel := context.WithCancel(context.Background())
	defer cancel()
	c, _ := newRelayImageEditContext(t, reqCtx, channel)

	finished := make(chan struct{})
	go func() {
		defer close(finished)
		Relay(c, types.RelayFormatOpenAIImage)
	}()

	select {
	case <-upstreamStarted:
	case <-time.After(3 * time.Second):
		t.Fatal("upstream never received request")
	}
	cancel()

	select {
	case <-upstreamCanceled:
	case <-time.After(3 * time.Second):
		t.Fatal("upstream request was not canceled when client stopped")
	}
	select {
	case <-finished:
	case <-time.After(3 * time.Second):
		t.Fatal("Relay did not terminate promptly after client disconnect")
	}

	assert.Equal(t, int32(1), upstreamCalls.Load(), "client disconnect must not trigger retries")
	var storedLogs []model.Log
	require.NoError(t, database.Order("id asc").Find(&storedLogs).Error)
	require.Len(t, storedLogs, 1)
	assert.Equal(t, model.LogTypeError, storedLogs[0].Type)
	assert.Contains(t, storedLogs[0].Content, "status_code=499")
	assert.Contains(t, storedLogs[0].Other, "client_disconnected")
}
