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
	LLMProbeEnabled                     bool    `json:"llm_probe_enabled"`
	LLMProbeIntervalMinutes             int     `json:"llm_probe_interval_minutes"`
	LLMQualityEnabled                   bool    `json:"llm_quality_enabled"`
	LLMQualityFrequency                string  `json:"llm_quality_frequency"`
	LLMQualitySamplePercent            int     `json:"llm_quality_sample_percent"`
	LLMProbeAlertMailEnabled            bool    `json:"llm_probe_alert_mail_enabled"`
	LLMProbeAlertFailureThreshold       int     `json:"llm_probe_alert_failure_threshold"`
	LLMProbeAlertConsecutiveFailures    int     `json:"llm_probe_alert_consecutive_failures"`
	LLMProbeAlertFailureCooldownMinutes int     `json:"llm_probe_alert_failure_cooldown_minutes"`
	LLMQualityReportEmailEnabled        bool    `json:"llm_quality_report_email_enabled"`
	LLMQualitySuites                    string  `json:"llm_quality_suites"`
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

	DefaultChannelTestPassiveFallbackMinutes = 60
	MinChannelTestPassiveFallbackMinutes     = 0
	MaxChannelTestPassiveFallbackMinutes     = 1440

	DefaultConsecutiveFailureDisableThreshold = 3
	MinConsecutiveFailureDisableThreshold     = 0
	MaxConsecutiveFailureDisableThreshold     = 50

	DefaultRecoveryBackoffMaxMinutes = 240
	MinRecoveryBackoffMaxMinutes     = 0
	MaxRecoveryBackoffMaxMinutes     = 1440

	DefaultChannelNotifyCooldownMinutes = 1440
	MinChannelNotifyCooldownMinutes     = 0
	MaxChannelNotifyCooldownMinutes     = 1440

	DefaultChannelNotifyGraceMinutes = 20
	MinChannelNotifyGraceMinutes     = 0
	MaxChannelNotifyGraceMinutes     = 240

	MaxPromptInjectionExcludeGroupsLen = 4000

	DefaultLLMProbeIntervalMinutes             = 60
	MinLLMProbeIntervalMinutes                 = 60
	MaxLLMProbeIntervalMinutes                 = 10080
	LLMQualityFrequencyEvery3Days              = "every_3_days"
	LLMQualityFrequencyWeekly                  = "weekly"
	DefaultLLMQualityFrequency                 = LLMQualityFrequencyWeekly
	DefaultLLMQualitySamplePercent             = 10
	MinLLMQualitySamplePercent                 = 1
	MaxLLMQualitySamplePercent                 = 100
	MinLLMProbeAlertFailureThreshold           = 1
	MaxLLMProbeAlertFailureThreshold           = 100
	DefaultLLMProbeAlertConsecutiveFailures    = 2
	MinLLMProbeAlertConsecutiveFailures        = 1
	MaxLLMProbeAlertConsecutiveFailures        = 20
	DefaultLLMProbeAlertFailureCooldownMinutes = 240
	MaxLLMProbeAlertFailureCooldownMinutes    = 10080
	DefaultLLMQualitySuites                    = "short,long,agent,group_routing,config_health"
	MaxLLMQualitySuitesLen                     = 128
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
	LLMProbeEnabled:                     false,
	LLMProbeIntervalMinutes:             DefaultLLMProbeIntervalMinutes,
	LLMQualityEnabled:                   false,
	LLMQualityFrequency:                 DefaultLLMQualityFrequency,
	LLMQualitySamplePercent:             DefaultLLMQualitySamplePercent,
	LLMProbeAlertMailEnabled:            true,
	LLMProbeAlertFailureThreshold:       MinLLMProbeAlertFailureThreshold,
	LLMProbeAlertConsecutiveFailures:    DefaultLLMProbeAlertConsecutiveFailures,
	LLMProbeAlertFailureCooldownMinutes: DefaultLLMProbeAlertFailureCooldownMinutes,
	LLMQualityReportEmailEnabled:        false,
	LLMQualitySuites:                    DefaultLLMQualitySuites,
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
	monitorSetting.LLMProbeIntervalMinutes = NormalizeLLMProbeIntervalMinutes(monitorSetting.LLMProbeIntervalMinutes)
	monitorSetting.LLMQualityFrequency = NormalizeLLMQualityFrequency(monitorSetting.LLMQualityFrequency)
	monitorSetting.LLMQualitySamplePercent = NormalizeLLMQualitySamplePercent(monitorSetting.LLMQualitySamplePercent)
	monitorSetting.LLMProbeAlertFailureThreshold = NormalizeLLMProbeAlertFailureThreshold(monitorSetting.LLMProbeAlertFailureThreshold)
	monitorSetting.LLMProbeAlertConsecutiveFailures = NormalizeLLMProbeAlertConsecutiveFailures(monitorSetting.LLMProbeAlertConsecutiveFailures)
	monitorSetting.LLMProbeAlertFailureCooldownMinutes = NormalizeLLMProbeAlertFailureCooldownMinutes(monitorSetting.LLMProbeAlertFailureCooldownMinutes)
	monitorSetting.LLMQualitySuites = NormalizeLLMQualitySuites(monitorSetting.LLMQualitySuites)
	return &monitorSetting
}

func NormalizeLLMProbeIntervalMinutes(minutes int) int {
	if minutes < MinLLMProbeIntervalMinutes {
		return DefaultLLMProbeIntervalMinutes
	}
	return min(minutes, MaxLLMProbeIntervalMinutes)
}

func ValidateLLMProbeIntervalMinutes(value string) error {
	minutes, err := strconv.Atoi(strings.TrimSpace(value))
	if err != nil || minutes < MinLLMProbeIntervalMinutes || minutes > MaxLLMProbeIntervalMinutes {
		return fmt.Errorf("LLM availability interval must be between %d and %d minutes", MinLLMProbeIntervalMinutes, MaxLLMProbeIntervalMinutes)
	}
	return nil
}

func NormalizeLLMQualityFrequency(value string) string {
	switch strings.TrimSpace(value) {
	case LLMQualityFrequencyWeekly, LLMQualityFrequencyEvery3Days:
		return strings.TrimSpace(value)
	default:
		return DefaultLLMQualityFrequency
	}
}

func ValidateLLMQualityFrequency(value string) error {
	switch strings.TrimSpace(value) {
	case LLMQualityFrequencyWeekly, LLMQualityFrequencyEvery3Days, "daily":
		return nil
	default:
		return fmt.Errorf("LLM quality report frequency must be %s or %s", LLMQualityFrequencyWeekly, LLMQualityFrequencyEvery3Days)
	}
}

func NormalizeLLMQualitySamplePercent(percent int) int {
	if percent < MinLLMQualitySamplePercent {
		return DefaultLLMQualitySamplePercent
	}
	return min(percent, MaxLLMQualitySamplePercent)
}

func ValidateLLMQualitySamplePercent(value string) error {
	percent, err := strconv.Atoi(strings.TrimSpace(value))
	if err != nil || percent < MinLLMQualitySamplePercent || percent > MaxLLMQualitySamplePercent {
		return fmt.Errorf("LLM quality sample rate must be between %d and %d", MinLLMQualitySamplePercent, MaxLLMQualitySamplePercent)
	}
	return nil
}

func NormalizeLLMProbeAlertFailureThreshold(threshold int) int {
	if threshold < MinLLMProbeAlertFailureThreshold {
		return MinLLMProbeAlertFailureThreshold
	}
	return min(threshold, MaxLLMProbeAlertFailureThreshold)
}

func ValidateLLMProbeAlertFailureThreshold(value string) error {
	threshold, err := strconv.Atoi(strings.TrimSpace(value))
	if err != nil || threshold < MinLLMProbeAlertFailureThreshold || threshold > MaxLLMProbeAlertFailureThreshold {
		return fmt.Errorf("LLM failure alert threshold must be between %d and %d", MinLLMProbeAlertFailureThreshold, MaxLLMProbeAlertFailureThreshold)
	}
	return nil
}

func NormalizeLLMProbeAlertConsecutiveFailures(count int) int {
	if count < MinLLMProbeAlertConsecutiveFailures {
		return DefaultLLMProbeAlertConsecutiveFailures
	}
	return min(count, MaxLLMProbeAlertConsecutiveFailures)
}

func ValidateLLMProbeAlertConsecutiveFailures(value string) error {
	count, err := strconv.Atoi(strings.TrimSpace(value))
	if err != nil || count < MinLLMProbeAlertConsecutiveFailures || count > MaxLLMProbeAlertConsecutiveFailures {
		return fmt.Errorf("LLM consecutive failure threshold must be between %d and %d", MinLLMProbeAlertConsecutiveFailures, MaxLLMProbeAlertConsecutiveFailures)
	}
	return nil
}

func NormalizeLLMProbeAlertFailureCooldownMinutes(minutes int) int {
	if minutes < 0 {
		return 0
	}
	return min(minutes, MaxLLMProbeAlertFailureCooldownMinutes)
}

func ValidateLLMProbeAlertFailureCooldownMinutes(value string) error {
	minutes, err := strconv.Atoi(strings.TrimSpace(value))
	if err != nil || minutes < 0 || minutes > MaxLLMProbeAlertFailureCooldownMinutes {
		return fmt.Errorf("LLM failure alert cooldown must be between 0 and %d minutes", MaxLLMProbeAlertFailureCooldownMinutes)
	}
	return nil
}

func NormalizeLLMQualitySuites(raw string) string {
	allowed := map[string]struct{}{
		"short": {},
		"long": {},
		"agent": {},
		"group_routing": {},
		"config_health": {},
	}
	seen := make(map[string]struct{})
	items := make([]string, 0, len(allowed))
	for _, item := range strings.Split(raw, ",") {
		value := strings.TrimSpace(item)
		if _, ok := allowed[value]; !ok {
			continue
		}
		if _, ok := seen[value]; ok {
			continue
		}
		seen[value] = struct{}{}
		items = append(items, value)
	}
	return strings.Join(items, ",")
}

func ValidateLLMQualitySuites(value string) error {
	if len(value) > MaxLLMQualitySuitesLen {
		return fmt.Errorf("LLM quality suites cannot exceed %d characters", MaxLLMQualitySuitesLen)
	}
	if NormalizeLLMQualitySuites(value) != strings.Join(strings.Split(value, ","), ",") || strings.TrimSpace(value) == "" {
		return fmt.Errorf("invalid LLM quality suite")
	}
	return nil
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
