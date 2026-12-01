package model

import (
	"errors"
	"maps"
	"math"
	"os"
	"strconv"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"
)

func TestRequestPolicyDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			var driver gorm.Dialector
			switch dialect {
			case "sqlite":
				driver = sqlite.Open(":memory:")
			case "mysql":
				dsn := os.Getenv("TEST_MYSQL_DSN")
				if dsn == "" {
					t.Skip("TEST_MYSQL_DSN not configured")
				}
				driver = mysql.Open(dsn)
			case "postgres":
				dsn := os.Getenv("TEST_POSTGRES_DSN")
				if dsn == "" {
					t.Skip("TEST_POSTGRES_DSN not configured")
				}
				driver = postgres.Open(dsn)
			}
			db, err := gorm.Open(driver, &gorm.Config{NamingStrategy: schema.NamingStrategy{TablePrefix: "policy_test_"}})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			sqlDB.SetMaxOpenConns(1)
			previousDB, previousType, previousSnapshot := DB, common.MainDatabaseType(), CurrentRequestPolicy()
			common.OptionMapRWMutex.Lock()
			previousOptions := maps.Clone(common.OptionMap)
			common.OptionMap = maps.Clone(previousSnapshot.Options)
			common.OptionMapRWMutex.Unlock()
			DB = db
			common.SetMainDatabaseType(common.DatabaseType(dialect))
			initCol()
			t.Cleanup(func() {
				require.NoError(t, db.Migrator().DropTable(&Option{}))
				for k, v := range previousSnapshot.Options {
					require.NoError(t, updateOptionMap(k, v))
				}
				requestPolicySnapshot.Store(previousSnapshot)
				common.OptionMapRWMutex.Lock()
				common.OptionMap = previousOptions
				common.OptionMapRWMutex.Unlock()
				DB = previousDB
				common.SetMainDatabaseType(previousType)
				initCol()
				require.NoError(t, sqlDB.Close())
			})
			require.NoError(t, db.AutoMigrate(&Option{}))
			var version string
			query := "SELECT version()"
			if dialect == "sqlite" {
				query = "SELECT sqlite_version()"
			}
			require.NoError(t, db.Raw(query).Scan(&version).Error)
			t.Logf("database version: %s", version)
			rules := `[{"name":"session","model_regex":[".*"],"key_sources":[{"type":"request_header","key":"X-Session"}],"ttl_seconds":0,"skip_retry_on_failure":false,"include_using_group":false,"param_override_template":{"temperature":0},"future_field":{"enabled":false}}]`
			require.NoError(t, UpdateRequestPolicyOptions(map[string]string{"RetryTimes": "2", "channel_affinity_setting.rules": rules}))
			assert.Equal(t, 2, CurrentRequestPolicy().RetryTimes)
			assert.Equal(t, 2, common.RetryTimes, "the runtime global follows the same write")
			require.NoError(t, UpdateOption("AutomaticRetryStatusCodes", "429,500-503"))
			assert.Equal(t, "429,500-503", CurrentRequestPolicy().Options["AutomaticRetryStatusCodes"])
			assert.Equal(t, "429,500-503", operation_setting.AutomaticRetryStatusCodesToString())
			require.NoError(t, UpdateRequestPolicyOptions(map[string]string{
				"monitor_setting.consecutive_failure_disable_threshold": "5",
				"monitor_setting.recovery_backoff_max_minutes":          "360",
			}))
			assert.Equal(t, "5", CurrentRequestPolicy().Options["monitor_setting.consecutive_failure_disable_threshold"])
			assert.Equal(t, "360", CurrentRequestPolicy().Options["monitor_setting.recovery_backoff_max_minutes"])
			assert.Equal(t, 5, operation_setting.GetMonitorSetting().ConsecutiveFailureDisableThreshold)
			assert.Equal(t, 360, operation_setting.GetMonitorSetting().RecoveryBackoffMaxMinutes)
			assert.Error(t, UpdateRequestPolicyOptions(map[string]string{"monitor_setting.consecutive_failure_disable_threshold": "51"}))
			assert.Error(t, UpdateRequestPolicyOptions(map[string]string{"monitor_setting.recovery_backoff_max_minutes": "1441"}))
			require.NoError(t, UpdateRequestPolicyOptions(map[string]string{
				"monitor_setting.channel_notify_only_critical":    "false",
				"monitor_setting.channel_notify_on_enable":        "true",
				"monitor_setting.channel_notify_cooldown_minutes": "15",
				"monitor_setting.channel_notify_grace_minutes":    "25",
				"monitor_setting.prompt_injection_exclude_groups": "GPT Plus, GPT Team, GPT Plus",
			}))
			assert.Equal(t, "false", CurrentRequestPolicy().Options["monitor_setting.channel_notify_only_critical"])
			assert.Equal(t, "true", CurrentRequestPolicy().Options["monitor_setting.channel_notify_on_enable"])
			assert.Equal(t, "15", CurrentRequestPolicy().Options["monitor_setting.channel_notify_cooldown_minutes"])
			assert.Equal(t, "25", CurrentRequestPolicy().Options["monitor_setting.channel_notify_grace_minutes"])
			assert.Equal(t, "GPT Plus, GPT Team, GPT Plus", CurrentRequestPolicy().Options["monitor_setting.prompt_injection_exclude_groups"])
			assert.False(t, operation_setting.GetMonitorSetting().ChannelNotifyOnlyCritical)
			assert.True(t, operation_setting.GetMonitorSetting().ChannelNotifyOnEnable)
			assert.Equal(t, 15, operation_setting.GetMonitorSetting().ChannelNotifyCooldownMinutes)
			assert.Equal(t, 25, operation_setting.GetMonitorSetting().ChannelNotifyGraceMinutes)
			assert.Equal(t, "GPT Plus,GPT Team", operation_setting.GetMonitorSetting().PromptInjectionExcludeGroups)
			assert.Error(t, UpdateRequestPolicyOptions(map[string]string{"monitor_setting.channel_notify_only_critical": "invalid"}))
			assert.Error(t, UpdateRequestPolicyOptions(map[string]string{"monitor_setting.channel_notify_on_enable": "notabool"}))
			assert.Error(t, UpdateRequestPolicyOptions(map[string]string{"monitor_setting.channel_notify_cooldown_minutes": "-1"}))
			assert.Error(t, UpdateRequestPolicyOptions(map[string]string{"monitor_setting.channel_notify_cooldown_minutes": "1441"}))
			assert.Error(t, UpdateRequestPolicyOptions(map[string]string{"monitor_setting.channel_notify_cooldown_minutes": "1.5"}))
			assert.Error(t, UpdateRequestPolicyOptions(map[string]string{"monitor_setting.channel_notify_cooldown_minutes": "bad"}))
			assert.Error(t, UpdateRequestPolicyOptions(map[string]string{"monitor_setting.channel_notify_grace_minutes": "-1"}))
			assert.Error(t, UpdateRequestPolicyOptions(map[string]string{"monitor_setting.channel_notify_grace_minutes": "241"}))
			assert.Error(t, UpdateRequestPolicyOptions(map[string]string{"monitor_setting.prompt_injection_exclude_groups": strings.Repeat("a", 4001)}))
			require.NoError(t, UpdateRequestPolicyOptions(map[string]string{
				"monitor_setting.llm_probe_enabled":                             "false",
				"monitor_setting.llm_probe_interval_minutes":                    "180",
				"monitor_setting.llm_quality_enabled":                           "true",
				"monitor_setting.llm_quality_frequency":                        "every_3_days",
				"monitor_setting.llm_quality_sample_percent":                    "15",
				"monitor_setting.llm_probe_alert_mail_enabled":                  "false",
				"monitor_setting.llm_probe_alert_failure_threshold":             "3",
				"monitor_setting.llm_probe_alert_consecutive_failures":          "4",
				"monitor_setting.llm_probe_alert_failure_cooldown_minutes":      "720",
				"monitor_setting.llm_quality_report_email_enabled":              "true",
				"monitor_setting.llm_quality_suites":                            "short,long,agent,group_routing,config_health",
			}))
			assert.False(t, operation_setting.GetMonitorSetting().LLMProbeEnabled)
			assert.Equal(t, 180, operation_setting.GetMonitorSetting().LLMProbeIntervalMinutes)
			assert.True(t, operation_setting.GetMonitorSetting().LLMQualityEnabled)
			assert.Equal(t, "every_3_days", operation_setting.GetMonitorSetting().LLMQualityFrequency)
			assert.Equal(t, 15, operation_setting.GetMonitorSetting().LLMQualitySamplePercent)
			assert.False(t, operation_setting.GetMonitorSetting().LLMProbeAlertMailEnabled)
			assert.Equal(t, 3, operation_setting.GetMonitorSetting().LLMProbeAlertFailureThreshold)
			assert.Equal(t, 4, operation_setting.GetMonitorSetting().LLMProbeAlertConsecutiveFailures)
			assert.Equal(t, 720, operation_setting.GetMonitorSetting().LLMProbeAlertFailureCooldownMinutes)
			assert.True(t, operation_setting.GetMonitorSetting().LLMQualityReportEmailEnabled)
			assert.Error(t, UpdateRequestPolicyOptions(map[string]string{"monitor_setting.llm_quality_frequency": "hourly"}))
			assert.Error(t, UpdateRequestPolicyOptions(map[string]string{"monitor_setting.llm_quality_sample_percent": "101"}))
			assert.Error(t, UpdateRequestPolicyOptions(map[string]string{"monitor_setting.llm_probe_interval_minutes": "59"}))
			assert.Error(t, UpdateRequestPolicyOptions(map[string]string{"monitor_setting.llm_probe_alert_consecutive_failures": "0"}))
			assert.Error(t, UpdateRequestPolicyOptions(map[string]string{"monitor_setting.llm_quality_suites": "unknown_suite"}))
			assert.Error(t, UpdateRequestPolicyOptions(map[string]string{"request_policy_setting.mode": "off"}), "the removed mode switch is not a policy option")
			assert.False(t, CurrentRequestPolicy().Affinity.Rules[0].SkipRetryOnFailure)
			assert.Equal(t, rules, CurrentRequestPolicy().Options["channel_affinity_setting.rules"])
			LoadOptionsFromDatabase()
			LoadOptionsFromDatabase()
			assert.Equal(t, rules, CurrentRequestPolicy().Options["channel_affinity_setting.rules"], "legacy rule JSON survives reloads without dropping extension fields")
			require.NoError(t, UpdateRequestPolicyOptions(map[string]string{"channel_affinity_setting.session_mode": "strict"}))
			LoadOptionsFromDatabase()
			LoadOptionsFromDatabase()
			assert.Equal(t, "strict", CurrentRequestPolicy().Affinity.SessionMode)
			assert.Equal(t, rules, CurrentRequestPolicy().Options["channel_affinity_setting.rules"], "a global mode never rewrites rule fields")
			snapshot := CurrentRequestPolicy()
			assert.Error(t, UpdateRequestPolicyOptions(map[string]string{"channel_affinity_setting.session_mode": "unknown"}))
			assert.Same(t, snapshot, CurrentRequestPolicy())
			for _, value := range []string{"-1", "1.5", "bad", strconv.Itoa(math.MaxInt)} {
				assert.Error(t, UpdateRequestPolicyOptions(map[string]string{"RetryTimes": value}))
				assert.Same(t, snapshot, CurrentRequestPolicy())
			}
			assert.Error(t, UpdateRequestPolicyOptions(map[string]string{"channel_affinity_setting.rules": "[", "RetryTimes": "8"}))
			assert.Same(t, snapshot, CurrentRequestPolicy())
			var option Option
			require.NoError(t, db.Where(map[string]any{"key": "RetryTimes"}).First(&option).Error)
			assert.Equal(t, "2", option.Value)
			require.NoError(t, db.Callback().Update().Before("gorm:update").Register("policy_fail", func(tx *gorm.DB) {
				if tx.Statement.Table == "policy_test_options" {
					tx.AddError(errors.New("save rejected"))
				}
			}))
			assert.Error(t, UpdateRequestPolicyOptions(map[string]string{"RetryTimes": "8", "channel_affinity_setting.session_mode": "off"}))
			assert.Same(t, snapshot, CurrentRequestPolicy())
			require.NoError(t, db.Callback().Update().Remove("policy_fail"))
			option = Option{}
			require.NoError(t, db.Where(map[string]any{"key": "RetryTimes"}).First(&option).Error)
			assert.Equal(t, "2", option.Value)
			LoadOptionsFromDatabase()
			assert.Equal(t, "strict", CurrentRequestPolicy().Affinity.SessionMode, "a failed save keeps the persisted global mode")
		})
	}
}
