package service

import (
	"context"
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
	monitorSetting.ChannelNotifyGraceMinutes = 0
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
	ResetChannelAlertDigestStateForTest()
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
		ResetChannelAlertDigestStateForTest()
	})

	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := database.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	require.NoError(t, database.AutoMigrate(&model.Channel{}, &model.Ability{}, &model.User{}, &model.Option{}))
	model.DB = database
	common.MemoryCacheEnabled, common.RedisEnabled = false, false
	constant.NotifyLimitCount = 100
	monitorSetting.ChannelNotifyOnlyCritical = true
	monitorSetting.ChannelNotifyOnEnable = false
	monitorSetting.ChannelNotifyCooldownMinutes = 0
	monitorSetting.ChannelNotifyGraceMinutes = 0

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

func TestChannelNotifyWithBackupDefersDisableAndEnableToDaily1400Summary(t *testing.T) {
	_, readPayloads, clearPayloads := setupChannelNotifyFilterTest(t)
	operation_setting.AutomaticDisableKeywords = []string{"custom fatal vendor outage"}
	monitorSetting := operation_setting.GetMonitorSetting()
	monitorSetting.ChannelNotifyOnEnable = true

	currentTime := time.Date(2026, 12, 1, 10, 0, 0, 0, beijingLocation)
	channelNotifyNow = func() time.Time { return currentTime }

	backup := &model.Channel{Name: "backup", Key: "backup-key", Type: 1, Status: common.ChannelStatusEnabled, Group: "default", Models: "gpt-4o"}
	require.NoError(t, backup.Insert())

	primary := &model.Channel{
		Name:   "backed-up-primary",
		Key:    "primary-key",
		Type:   1,
		Status: common.ChannelStatusEnabled,
		Group:  "default",
		Models: "gpt-4o",
	}
	require.NoError(t, primary.Insert())

	// Auto-disable and auto-enable with backup coverage must NOT send immediate emails.
	DisableChannel(types.ChannelError{ChannelId: primary.Id, ChannelName: primary.Name, AutoBan: true}, "upstream returned status code: 401")
	assert.Empty(t, readPayloads())

	currentTime = currentTime.Add(30 * time.Minute)
	EnableChannel(primary.Id, "", primary.Name)
	assert.Empty(t, readPayloads())

	// Before 14:00 Asia/Shanghai: daily summary does not fire yet.
	res, err := RunChannelAlertDigest(context.Background())
	require.NoError(t, err)
	assert.Equal(t, 0, res.DailySummaryNotified)
	assert.Empty(t, readPayloads())

	// At 14:00 Asia/Shanghai: sends ONE consolidated summary email for both disable & enable.
	currentTime = time.Date(2026, 12, 1, 14, 0, 0, 0, beijingLocation)
	res, err = RunChannelAlertDigest(context.Background())
	require.NoError(t, err)
	assert.Equal(t, 2, res.DailySummaryNotified)
	notices := readPayloads()
	require.Len(t, notices, 1)
	assert.Contains(t, notices[0].Content, "backed-up-primary")

	// Subsequent checks on the same day do not repeat the summary.
	clearPayloads()
	currentTime = time.Date(2026, 12, 1, 14, 15, 0, 0, beijingLocation)
	res, err = RunChannelAlertDigest(context.Background())
	require.NoError(t, err)
	assert.Equal(t, 0, res.DailySummaryNotified)
	assert.Empty(t, readPayloads())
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

func TestZeroChannelNotifyCooldownSendsOncePerOutage(t *testing.T) {
	_, readPayloads, clearPayloads := setupChannelNotifyFilterTest(t)
	monitorSetting := operation_setting.GetMonitorSetting()
	monitorSetting.ChannelNotifyCooldownMinutes = 0
	monitorSetting.ChannelNotifyGraceMinutes = 0

	currentTime := time.Date(2026, 11, 29, 12, 0, 0, 0, time.UTC)
	channelNotifyNow = func() time.Time { return currentTime }
	channel := &model.Channel{Name: "zero-cooldown-immediate", Key: "k1", Type: 1, Status: common.ChannelStatusEnabled, Group: "default", Models: "gpt-4o"}
	require.NoError(t, channel.Insert())

	DisableChannel(types.ChannelError{ChannelId: channel.Id, ChannelName: channel.Name, AutoBan: true}, "status code: 401")
	require.Len(t, readPayloads(), 1)

	EnableChannel(channel.Id, "", channel.Name)
	clearPayloads()
	currentTime = currentTime.Add(time.Minute)
	DisableChannel(types.ChannelError{ChannelId: channel.Id, ChannelName: channel.Name, AutoBan: true}, "status code: 401")
	assert.Len(t, readPayloads(), 1)

	// Manual re-enable clears both persisted alert marker and in-memory cooldown.
	require.True(t, model.UpdateChannelStatus(channel.Id, "", common.ChannelStatusEnabled, "manual operation"))
	ClearChannelNotifyCooldown(channel.Id)
	var manuallyRecovered model.Channel
	require.NoError(t, model.DB.First(&manuallyRecovered, channel.Id).Error)
	assert.NotContains(t, manuallyRecovered.GetOtherInfo(), model.ChannelOtherInfoAlertNotifiedAt)

	clearPayloads()
	currentTime = currentTime.Add(time.Minute)
	DisableChannel(types.ChannelError{ChannelId: channel.Id, ChannelName: channel.Name, AutoBan: true}, "status code: 401")
	assert.Len(t, readPayloads(), 1)
}

func TestChannelAlertDigestFiltersTransientFlapsAndBatchesPersistentOutages(t *testing.T) {
	database, readPayloads, clearPayloads := setupChannelNotifyFilterTest(t)
	monitorSetting := operation_setting.GetMonitorSetting()
	monitorSetting.ChannelNotifyGraceMinutes = 20
	monitorSetting.ChannelNotifyCooldownMinutes = 240

	currentTime := time.Date(2026, 11, 29, 10, 0, 0, 0, time.UTC)
	channelNotifyNow = func() time.Time { return currentTime }

	flapping := &model.Channel{Name: "flapping-ch", Key: "k1", Type: 1, Status: common.ChannelStatusEnabled, Group: "default", Models: "gpt-4o"}
	persistentA := &model.Channel{Name: "persist-a", Key: "k2", Type: 1, Status: common.ChannelStatusEnabled, Group: "default", Models: "claude-sonnet"}
	persistentB := &model.Channel{Name: "persist-b", Key: "k3", Type: 1, Status: common.ChannelStatusEnabled, Group: "vip", Models: "grok-4"}
	require.NoError(t, flapping.Insert())
	require.NoError(t, persistentA.Insert())
	require.NoError(t, persistentB.Insert())

	// Disabling with grace > 0 must NOT fire immediate emails.
	DisableChannel(types.ChannelError{ChannelId: flapping.Id, ChannelName: flapping.Name, AutoBan: true}, "status code: 401")
	DisableChannel(types.ChannelError{ChannelId: persistentA.Id, ChannelName: persistentA.Name, AutoBan: true}, `{"error":{"message":"Insufficient balance in upstream account"}}`)
	DisableChannel(types.ChannelError{ChannelId: persistentB.Id, ChannelName: persistentB.Name, AutoBan: true}, "<html><head><title>502 Bad Gateway</title></head><body>cloudflare</body></html>")
	assert.Empty(t, readPayloads())

	// Set status_time explicitly to currentTime for deterministic grace checking.
	for _, chID := range []int{flapping.Id, persistentA.Id, persistentB.Id} {
		_, err := model.UpdateChannelOtherInfo(chID, func(ch *model.Channel) (map[string]any, error) {
			info := ch.GetOtherInfo()
			info["status_time"] = currentTime.Unix()
			ch.SetOtherInfo(info)
			return map[string]any{}, nil
		})
		require.NoError(t, err)
	}

	// After 10 minutes (<20m grace): digest sends nothing.
	currentTime = currentTime.Add(10 * time.Minute)
	res, err := RunChannelAlertDigest(context.Background())
	require.NoError(t, err)
	assert.Equal(t, 3, res.PendingGrace)
	assert.Equal(t, 0, res.Notified)
	assert.Empty(t, readPayloads())

	// Flapping channel recovers at 15 minutes.
	currentTime = currentTime.Add(5 * time.Minute)
	require.True(t, model.UpdateChannelStatus(flapping.Id, "", common.ChannelStatusEnabled, ""))

	// At 25 minutes (>=20m grace): ONE consolidated digest email covers persistentA + persistentB only.
	currentTime = currentTime.Add(10 * time.Minute)
	res, err = RunChannelAlertDigest(context.Background())
	require.NoError(t, err)
	assert.Equal(t, 2, res.Notified)
	notices := readPayloads()
	require.Len(t, notices, 1)
	assert.Equal(t, dto.NotifyTypeChannelDigest, notices[0].Type)
	assert.Contains(t, notices[0].Content, "persist-a")
	assert.Contains(t, notices[0].Content, "persist-b")
	assert.NotContains(t, notices[0].Content, "flapping-ch")

	// Simulate container restart (clear in-memory digest map) 1 hour later: DB cooldown still suppresses.
	clearPayloads()
	ResetChannelAlertDigestStateForTest()
	currentTime = currentTime.Add(60 * time.Minute)
	res, err = RunChannelAlertDigest(context.Background())
	require.NoError(t, err)
	assert.Equal(t, 0, res.Notified)
	assert.Empty(t, readPayloads())

	// 3 more hours later (total 4h since last digest): reminder digest fires once.
	currentTime = currentTime.Add(180 * time.Minute)
	res, err = RunChannelAlertDigest(context.Background())
	require.NoError(t, err)
	assert.Equal(t, 2, res.Notified)
	require.Len(t, readPayloads(), 1)
	_ = database
}

func TestChannelAlertDigestZeroCooldownNotifiesOncePerOutage(t *testing.T) {
	_, readPayloads, clearPayloads := setupChannelNotifyFilterTest(t)
	monitorSetting := operation_setting.GetMonitorSetting()
	monitorSetting.ChannelNotifyGraceMinutes = 20
	monitorSetting.ChannelNotifyCooldownMinutes = 0

	currentTime := time.Date(2026, 11, 29, 10, 0, 0, 0, time.UTC)
	channelNotifyNow = func() time.Time { return currentTime }
	channel := &model.Channel{Name: "zero-cooldown", Key: "k1", Type: 1, Status: common.ChannelStatusEnabled, Group: "default", Models: "gpt-4o"}
	require.NoError(t, channel.Insert())
	setDisabledAt := func(disabledAt int64) {
		_, err := model.UpdateChannelOtherInfo(channel.Id, func(ch *model.Channel) (map[string]any, error) {
			info := ch.GetOtherInfo()
			info["status_time"] = disabledAt
			ch.SetOtherInfo(info)
			return map[string]any{}, nil
		})
		require.NoError(t, err)
	}

	DisableChannel(types.ChannelError{ChannelId: channel.Id, ChannelName: channel.Name, AutoBan: true}, "status code: 401")
	setDisabledAt(currentTime.Unix())
	currentTime = currentTime.Add(21 * time.Minute)
	res, err := RunChannelAlertDigest(context.Background())
	require.NoError(t, err)
	assert.Equal(t, 1, res.Notified)
	require.Len(t, readPayloads(), 1)

	res, err = RunChannelAlertDigest(context.Background())
	require.NoError(t, err)
	assert.Equal(t, 0, res.Notified)
	assert.Len(t, readPayloads(), 1)

	EnableChannel(channel.Id, "", channel.Name)
	var recovered model.Channel
	require.NoError(t, model.DB.First(&recovered, channel.Id).Error)
	assert.NotContains(t, recovered.GetOtherInfo(), channelOtherInfoAlertNotifiedAt)
	clearPayloads()

	currentTime = currentTime.Add(time.Minute)
	DisableChannel(types.ChannelError{ChannelId: channel.Id, ChannelName: channel.Name, AutoBan: true}, "status code: 401")
	setDisabledAt(currentTime.Unix())
	currentTime = currentTime.Add(21 * time.Minute)
	res, err = RunChannelAlertDigest(context.Background())
	require.NoError(t, err)
	assert.Equal(t, 1, res.Notified)
	require.Len(t, readPayloads(), 1)
}

func TestSummarizeChannelErrorAndAdminEmailTemplate(t *testing.T) {
	jsonErr := `status code: 401, body: {"error":{"message":"Incorrect API key provided: sk-***","type":"invalid_request_error"}}`
	sum := SummarizeChannelError(jsonErr, true)
	assert.Contains(t, sum.Category, "鉴权")
	assert.Contains(t, sum.Category, "401")
	assert.Equal(t, "Incorrect API key provided: sk-***", sum.ShortCause)
	assert.NotContains(t, sum.ShortCause, `{"error"`)

	htmlErr := `<html><head><title>502 Bad Gateway</title></head><body><center><h1>502 Bad Gateway</h1></center></body></html>`
	sumHTML := SummarizeChannelError(htmlErr, true)
	assert.Contains(t, sumHTML.Category, "上游服务异常")
	assert.NotContains(t, sumHTML.ShortCause, "<html")
	assert.Contains(t, sumHTML.ShortCause, "502 Bad Gateway")

	subject, plain, bodyHTML := RenderChannelAlertDigestEmail("zh-CN", []ChannelAlertDigestItem{
		{
			ChannelID:       42,
			ChannelName:     "西宫-Grok",
			Groups:          []string{"Grok Ultra"},
			Reason:          jsonErr,
			DisabledFor:     35 * time.Minute,
			UncoveredModels: []string{"Grok Ultra/grok-4.6"},
		},
	}, 20, 240, time.Date(2026, 11, 29, 12, 0, 0, 0, time.UTC))
	assert.Contains(t, subject, "1 个渠道持续自动禁用")
	assert.Contains(t, plain, "西宫-Grok")
	assert.Contains(t, bodyHTML, "magirouter-logo.png")
	assert.Contains(t, bodyHTML, `width="26" height="26"`)
	assert.Contains(t, bodyHTML, `.mr-kpi-col{width:50%!important;`)
	assert.Contains(t, bodyHTML, "西宫-Grok")
	assert.Contains(t, bodyHTML, "无备用渠道")
	assert.Contains(t, bodyHTML, "无备用兜底：")
	assert.NotContains(t, bodyHTML, `{"error"`)
}
