package operation_setting

import (
	"fmt"
	"os"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/setting/config"
)

type MonitorSetting struct {
	AutoTestChannelEnabled             bool    `json:"auto_test_channel_enabled"`
	AutoTestChannelMinutes             float64 `json:"auto_test_channel_minutes"`
	ChannelTestMode                    string  `json:"channel_test_mode"`
	ChannelTestConcurrency             int     `json:"channel_test_concurrency"`
	ChannelTestModelStrategy           string  `json:"channel_test_model_strategy"`
	ChannelTestSamplePercent           int     `json:"channel_test_sample_percent"`
	ChannelTestExcludeModels           string  `json:"channel_test_exclude_models"`
	ChannelTestIdleMinutes             int     `json:"channel_test_idle_minutes"`
	ChannelTestPassiveFallbackMinutes  int     `json:"channel_test_passive_fallback_minutes"`
	ConsecutiveFailureDisableThreshold int     `json:"consecutive_failure_disable_threshold"`
	RecoveryBackoffMaxMinutes          int     `json:"recovery_backoff_max_minutes"`
	ChannelNotifyOnlyCritical          bool    `json:"channel_notify_only_critical"`
	ChannelNotifyOnEnable              bool    `json:"channel_notify_on_enable"`
	ChannelNotifyCooldownMinutes       int     `json:"channel_notify_cooldown_minutes"`
	ChannelNotifyGraceMinutes          int     `json:"channel_notify_grace_minutes"`
	PromptInjectionExcludeGroups       string  `json:"prompt_injection_exclude_groups"`
}

const (
	ChannelTestModeScheduledAll    = "scheduled_all"
	ChannelTestModeAutoBanOnly     = "auto_ban_only"
	ChannelTestModePassiveRecovery = "passive_recovery"

	ChannelTestModelStrategyFixed  = "fixed"
	ChannelTestModelStrategyRandom = "random"

	ChannelTestConcurrencyOptionKey = "monitor_setting.channel_test_concurrency"
	DefaultChannelTestConcurrency   = 1
	MaxChannelTestConcurrency       = 32

	DefaultChannelTestSamplePercent = 100
	MinChannelTestSamplePercent     = 1
	MaxChannelTestSamplePercent     = 100

	DefaultChannelTestIdleMinutes = 15
	MinChannelTestIdleMinutes     = 0
	MaxChannelTestIdleMinutes     = 1440

	DefaultChannelTestPassiveFallbackMinutes = 120
	MinChannelTestPassiveFallbackMinutes     = 0
	MaxChannelTestPassiveFallbackMinutes     = 1440

	DefaultConsecutiveFailureDisableThreshold = 3
	MinConsecutiveFailureDisableThreshold     = 0
	MaxConsecutiveFailureDisableThreshold     = 50

	DefaultRecoveryBackoffMaxMinutes = 240
	MinRecoveryBackoffMaxMinutes     = 0
	MaxRecoveryBackoffMaxMinutes     = 1440

	DefaultChannelNotifyCooldownMinutes = 240
	MinChannelNotifyCooldownMinutes     = 0
	MaxChannelNotifyCooldownMinutes     = 1440

	DefaultChannelNotifyGraceMinutes = 20
	MinChannelNotifyGraceMinutes     = 0
	MaxChannelNotifyGraceMinutes     = 240

	MaxPromptInjectionExcludeGroupsLen = 4000
)

// 默认配置
var monitorSetting = MonitorSetting{
	AutoTestChannelEnabled:             false,
	AutoTestChannelMinutes:             10,
	ChannelTestMode:                    ChannelTestModeScheduledAll,
	ChannelTestConcurrency:             DefaultChannelTestConcurrency,
	ChannelTestModelStrategy:           ChannelTestModelStrategyFixed,
	ChannelTestSamplePercent:           DefaultChannelTestSamplePercent,
	ChannelTestExcludeModels:           "",
	ChannelTestIdleMinutes:             DefaultChannelTestIdleMinutes,
	ChannelTestPassiveFallbackMinutes:  DefaultChannelTestPassiveFallbackMinutes,
	ConsecutiveFailureDisableThreshold: DefaultConsecutiveFailureDisableThreshold,
	RecoveryBackoffMaxMinutes:          DefaultRecoveryBackoffMaxMinutes,
	ChannelNotifyOnlyCritical:          true,
	ChannelNotifyOnEnable:              false,
	ChannelNotifyCooldownMinutes:       DefaultChannelNotifyCooldownMinutes,
	ChannelNotifyGraceMinutes:          DefaultChannelNotifyGraceMinutes,
	PromptInjectionExcludeGroups:       "",
}

func init() {
	// 注册到全局配置管理器
	config.GlobalConfig.Register("monitor_setting", &monitorSetting)
}

func GetMonitorSetting() *MonitorSetting {
	if os.Getenv("CHANNEL_TEST_FREQUENCY") != "" {
		frequency, err := strconv.Atoi(os.Getenv("CHANNEL_TEST_FREQUENCY"))
		if err == nil && frequency > 0 {
			monitorSetting.AutoTestChannelEnabled = true
			monitorSetting.AutoTestChannelMinutes = float64(frequency)
			monitorSetting.ChannelTestMode = ChannelTestModeScheduledAll
		}
	}
	if enabled, ok := os.LookupEnv("CHANNEL_TEST_ENABLED"); ok {
		parsed, err := strconv.ParseBool(enabled)
		if err == nil {
			monitorSetting.AutoTestChannelEnabled = parsed
		}
	}
	switch monitorSetting.ChannelTestMode {
	case ChannelTestModeAutoBanOnly, ChannelTestModePassiveRecovery:
	default:
		monitorSetting.ChannelTestMode = ChannelTestModeScheduledAll
	}
	monitorSetting.ChannelTestConcurrency = NormalizeChannelTestConcurrency(monitorSetting.ChannelTestConcurrency)
	monitorSetting.ChannelTestModelStrategy = NormalizeChannelTestModelStrategy(monitorSetting.ChannelTestModelStrategy)
	monitorSetting.ChannelTestSamplePercent = NormalizeChannelTestSamplePercent(monitorSetting.ChannelTestSamplePercent)
	monitorSetting.ChannelTestIdleMinutes = NormalizeChannelTestIdleMinutes(monitorSetting.ChannelTestIdleMinutes)
	monitorSetting.ChannelTestPassiveFallbackMinutes = NormalizeChannelTestPassiveFallbackMinutes(monitorSetting.ChannelTestPassiveFallbackMinutes)
	monitorSetting.ConsecutiveFailureDisableThreshold = NormalizeConsecutiveFailureDisableThreshold(monitorSetting.ConsecutiveFailureDisableThreshold)
	monitorSetting.RecoveryBackoffMaxMinutes = NormalizeRecoveryBackoffMaxMinutes(monitorSetting.RecoveryBackoffMaxMinutes)
	monitorSetting.ChannelNotifyCooldownMinutes = NormalizeChannelNotifyCooldownMinutes(monitorSetting.ChannelNotifyCooldownMinutes)
	monitorSetting.ChannelNotifyGraceMinutes = NormalizeChannelNotifyGraceMinutes(monitorSetting.ChannelNotifyGraceMinutes)
	monitorSetting.PromptInjectionExcludeGroups = NormalizePromptInjectionExcludeGroups(monitorSetting.PromptInjectionExcludeGroups)
	return &monitorSetting
}

func NormalizeChannelTestConcurrency(concurrency int) int {
	if concurrency < 1 {
		return DefaultChannelTestConcurrency
	}
	if concurrency > MaxChannelTestConcurrency {
		return MaxChannelTestConcurrency
	}
	return concurrency
}

func ValidateChannelTestConcurrency(value string) error {
	concurrency, err := strconv.Atoi(value)
	if err != nil || concurrency < 1 || concurrency > MaxChannelTestConcurrency {
		return fmt.Errorf("channel test concurrency must be between 1 and %d", MaxChannelTestConcurrency)
	}
	return nil
}

func NormalizeChannelTestModelStrategy(strategy string) string {
	switch strings.TrimSpace(strategy) {
	case ChannelTestModelStrategyRandom:
		return ChannelTestModelStrategyRandom
	default:
		return ChannelTestModelStrategyFixed
	}
}

func ValidateChannelTestModelStrategy(value string) error {
	switch strings.TrimSpace(value) {
	case ChannelTestModelStrategyFixed, ChannelTestModelStrategyRandom:
		return nil
	default:
		return fmt.Errorf("invalid channel test model strategy")
	}
}

func NormalizeChannelTestSamplePercent(percent int) int {
	if percent < MinChannelTestSamplePercent {
		return DefaultChannelTestSamplePercent
	}
	if percent > MaxChannelTestSamplePercent {
		return MaxChannelTestSamplePercent
	}
	return percent
}

func ValidateChannelTestSamplePercent(value string) error {
	percent, err := strconv.Atoi(strings.TrimSpace(value))
	if err != nil || percent < MinChannelTestSamplePercent || percent > MaxChannelTestSamplePercent {
		return fmt.Errorf("channel test sample percent must be between %d and %d", MinChannelTestSamplePercent, MaxChannelTestSamplePercent)
	}
	return nil
}

func NormalizeChannelTestIdleMinutes(minutes int) int {
	if minutes < MinChannelTestIdleMinutes {
		return MinChannelTestIdleMinutes
	}
	if minutes > MaxChannelTestIdleMinutes {
		return MaxChannelTestIdleMinutes
	}
	return minutes
}

func ValidateChannelTestIdleMinutes(value string) error {
	minutes, err := strconv.Atoi(strings.TrimSpace(value))
	if err != nil || minutes < MinChannelTestIdleMinutes || minutes > MaxChannelTestIdleMinutes {
		return fmt.Errorf("channel test idle minutes must be between %d and %d", MinChannelTestIdleMinutes, MaxChannelTestIdleMinutes)
	}
	return nil
}

func NormalizeChannelTestPassiveFallbackMinutes(minutes int) int {
	if minutes < MinChannelTestPassiveFallbackMinutes {
		return MinChannelTestPassiveFallbackMinutes
	}
	if minutes > MaxChannelTestPassiveFallbackMinutes {
		return MaxChannelTestPassiveFallbackMinutes
	}
	return minutes
}

func ValidateChannelTestPassiveFallbackMinutes(value string) error {
	minutes, err := strconv.Atoi(strings.TrimSpace(value))
	if err != nil || minutes < MinChannelTestPassiveFallbackMinutes || minutes > MaxChannelTestPassiveFallbackMinutes {
		return fmt.Errorf("channel test passive fallback minutes must be between %d and %d", MinChannelTestPassiveFallbackMinutes, MaxChannelTestPassiveFallbackMinutes)
	}
	return nil
}

func NormalizeConsecutiveFailureDisableThreshold(threshold int) int {
	if threshold < MinConsecutiveFailureDisableThreshold {
		return MinConsecutiveFailureDisableThreshold
	}
	if threshold > MaxConsecutiveFailureDisableThreshold {
		return MaxConsecutiveFailureDisableThreshold
	}
	return threshold
}

func ValidateConsecutiveFailureDisableThreshold(value string) error {
	threshold, err := strconv.Atoi(strings.TrimSpace(value))
	if err != nil || threshold < MinConsecutiveFailureDisableThreshold || threshold > MaxConsecutiveFailureDisableThreshold {
		return fmt.Errorf("consecutive failure disable threshold must be between %d and %d", MinConsecutiveFailureDisableThreshold, MaxConsecutiveFailureDisableThreshold)
	}
	return nil
}

func NormalizeRecoveryBackoffMaxMinutes(minutes int) int {
	if minutes < MinRecoveryBackoffMaxMinutes {
		return MinRecoveryBackoffMaxMinutes
	}
	if minutes > MaxRecoveryBackoffMaxMinutes {
		return MaxRecoveryBackoffMaxMinutes
	}
	return minutes
}

func ValidateRecoveryBackoffMaxMinutes(value string) error {
	minutes, err := strconv.Atoi(strings.TrimSpace(value))
	if err != nil || minutes < MinRecoveryBackoffMaxMinutes || minutes > MaxRecoveryBackoffMaxMinutes {
		return fmt.Errorf("recovery backoff max minutes must be between %d and %d", MinRecoveryBackoffMaxMinutes, MaxRecoveryBackoffMaxMinutes)
	}
	return nil
}

func NormalizeChannelNotifyCooldownMinutes(minutes int) int {
	if minutes < MinChannelNotifyCooldownMinutes {
		return MinChannelNotifyCooldownMinutes
	}
	if minutes > MaxChannelNotifyCooldownMinutes {
		return MaxChannelNotifyCooldownMinutes
	}
	return minutes
}

func ValidateChannelNotifyCooldownMinutes(value string) error {
	minutes, err := strconv.Atoi(strings.TrimSpace(value))
	if err != nil || minutes < MinChannelNotifyCooldownMinutes || minutes > MaxChannelNotifyCooldownMinutes {
		return fmt.Errorf("channel notify cooldown minutes must be between %d and %d", MinChannelNotifyCooldownMinutes, MaxChannelNotifyCooldownMinutes)
	}
	return nil
}

func NormalizeChannelNotifyGraceMinutes(minutes int) int {
	if minutes < MinChannelNotifyGraceMinutes {
		return MinChannelNotifyGraceMinutes
	}
	if minutes > MaxChannelNotifyGraceMinutes {
		return MaxChannelNotifyGraceMinutes
	}
	return minutes
}

func ValidateChannelNotifyGraceMinutes(value string) error {
	minutes, err := strconv.Atoi(strings.TrimSpace(value))
	if err != nil || minutes < MinChannelNotifyGraceMinutes || minutes > MaxChannelNotifyGraceMinutes {
		return fmt.Errorf("channel notify grace minutes must be between %d and %d", MinChannelNotifyGraceMinutes, MaxChannelNotifyGraceMinutes)
	}
	return nil
}

func ParseChannelTestExcludeKeywords(raw string) []string {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	fields := strings.FieldsFunc(raw, func(r rune) bool {
		return r == ',' || r == '\n' || r == '\r' || r == ';'
	})
	keywords := make([]string, 0, len(fields))
	for _, field := range fields {
		trimmed := strings.ToLower(strings.TrimSpace(field))
		if trimmed != "" {
			keywords = append(keywords, trimmed)
		}
	}
	return keywords
}

func NormalizePromptInjectionExcludeGroups(raw string) string {
	if strings.TrimSpace(raw) == "" {
		return ""
	}
	fields := strings.FieldsFunc(raw, func(r rune) bool {
		return r == ',' || r == '，' || r == '\n' || r == '\r' || r == ';' || r == '；'
	})
	seen := make(map[string]struct{}, len(fields))
	groups := make([]string, 0, len(fields))
	for _, field := range fields {
		trimmed := strings.TrimSpace(field)
		if trimmed == "" {
			continue
		}
		if _, exists := seen[trimmed]; exists {
			continue
		}
		seen[trimmed] = struct{}{}
		groups = append(groups, trimmed)
	}
	return strings.Join(groups, ",")
}

func ValidatePromptInjectionExcludeGroups(value string) error {
	if len(value) > MaxPromptInjectionExcludeGroupsLen {
		return fmt.Errorf("prompt injection exclude groups cannot exceed %d characters", MaxPromptInjectionExcludeGroupsLen)
	}
	return nil
}
