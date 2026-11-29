package operation_setting

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestGetMonitorSetting_ChannelTestEnabledEnvOverridesEnabledConfig(t *testing.T) {
	orig := monitorSetting
	t.Cleanup(func() { monitorSetting = orig })

	t.Setenv("CHANNEL_TEST_ENABLED", "false")
	t.Setenv("CHANNEL_TEST_FREQUENCY", "5")
	monitorSetting = MonitorSetting{
		AutoTestChannelEnabled: true,
		AutoTestChannelMinutes: 20,
	}

	setting := GetMonitorSetting()

	require.NotNil(t, setting)
	assert.False(t, setting.AutoTestChannelEnabled)
	assert.Equal(t, float64(5), setting.AutoTestChannelMinutes)
}

func TestGetMonitorSetting_ChannelTestEnabledEnvCanEnableDisabledConfig(t *testing.T) {
	orig := monitorSetting
	t.Cleanup(func() { monitorSetting = orig })

	t.Setenv("CHANNEL_TEST_ENABLED", "true")
	monitorSetting = MonitorSetting{
		AutoTestChannelEnabled: false,
		AutoTestChannelMinutes: 12,
	}

	setting := GetMonitorSetting()

	require.NotNil(t, setting)
	assert.True(t, setting.AutoTestChannelEnabled)
	assert.Equal(t, float64(12), setting.AutoTestChannelMinutes)
}

func TestGetMonitorSettingPreservesAutoBanOnlyMode(t *testing.T) {
	orig := monitorSetting
	t.Cleanup(func() { monitorSetting = orig })

	t.Setenv("CHANNEL_TEST_ENABLED", "")
	t.Setenv("CHANNEL_TEST_FREQUENCY", "")
	monitorSetting = MonitorSetting{ChannelTestMode: ChannelTestModeAutoBanOnly}

	setting := GetMonitorSetting()

	require.NotNil(t, setting)
	assert.Equal(t, ChannelTestModeAutoBanOnly, setting.ChannelTestMode)
}

func TestGetMonitorSettingNormalizesChannelTestConcurrency(t *testing.T) {
	orig := monitorSetting
	t.Cleanup(func() { monitorSetting = orig })

	tests := []struct {
		name        string
		concurrency int
		want        int
	}{
		{name: "missing uses safe default", concurrency: 0, want: DefaultChannelTestConcurrency},
		{name: "configured value is preserved", concurrency: 8, want: 8},
		{name: "oversized value is capped", concurrency: MaxChannelTestConcurrency + 1, want: MaxChannelTestConcurrency},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			monitorSetting = MonitorSetting{ChannelTestConcurrency: test.concurrency}

			setting := GetMonitorSetting()

			require.NotNil(t, setting)
			assert.Equal(t, test.want, setting.ChannelTestConcurrency)
		})
	}
}

func TestValidateChannelTestConcurrency(t *testing.T) {
	require.NoError(t, ValidateChannelTestConcurrency("1"))
	require.NoError(t, ValidateChannelTestConcurrency("32"))
	assert.Error(t, ValidateChannelTestConcurrency("0"))
	assert.Error(t, ValidateChannelTestConcurrency("33"))
	assert.Error(t, ValidateChannelTestConcurrency("1.5"))
}

func TestMonitorSettingModelStrategyAndSampling(t *testing.T) {
	orig := monitorSetting
	t.Cleanup(func() { monitorSetting = orig })

	monitorSetting = MonitorSetting{
		ChannelTestModelStrategy: ChannelTestModelStrategyRandom,
		ChannelTestSamplePercent: 35,
		ChannelTestExcludeModels: "sora, o1-pro\nopus",
	}
	setting := GetMonitorSetting()
	assert.Equal(t, ChannelTestModelStrategyRandom, setting.ChannelTestModelStrategy)
	assert.Equal(t, 35, setting.ChannelTestSamplePercent)
	assert.Equal(t, []string{"sora", "o1-pro", "opus"}, ParseChannelTestExcludeKeywords(setting.ChannelTestExcludeModels))

	require.NoError(t, ValidateChannelTestModelStrategy("fixed"))
	require.NoError(t, ValidateChannelTestModelStrategy("random"))
	assert.Error(t, ValidateChannelTestModelStrategy("invalid"))

	require.NoError(t, ValidateChannelTestSamplePercent("1"))
	require.NoError(t, ValidateChannelTestSamplePercent("100"))
	assert.Error(t, ValidateChannelTestSamplePercent("0"))
	assert.Error(t, ValidateChannelTestSamplePercent("101"))

	require.NoError(t, ValidateChannelTestIdleMinutes("0"))
	require.NoError(t, ValidateChannelTestIdleMinutes("15"))
	require.NoError(t, ValidateChannelTestIdleMinutes("1440"))
	assert.Error(t, ValidateChannelTestIdleMinutes("-1"))
	assert.Error(t, ValidateChannelTestIdleMinutes("1441"))
	assert.Equal(t, 0, NormalizeChannelTestIdleMinutes(-5))
	assert.Equal(t, 1440, NormalizeChannelTestIdleMinutes(2000))
	assert.Equal(t, 15, DefaultChannelTestIdleMinutes)

	require.NoError(t, ValidateChannelTestPassiveFallbackMinutes("0"))
	require.NoError(t, ValidateChannelTestPassiveFallbackMinutes("120"))
	require.NoError(t, ValidateChannelTestPassiveFallbackMinutes("1440"))
	assert.Error(t, ValidateChannelTestPassiveFallbackMinutes("-1"))
	assert.Error(t, ValidateChannelTestPassiveFallbackMinutes("1441"))
	assert.Equal(t, 0, NormalizeChannelTestPassiveFallbackMinutes(-5))
	assert.Equal(t, 1440, NormalizeChannelTestPassiveFallbackMinutes(2000))
	assert.Equal(t, 120, DefaultChannelTestPassiveFallbackMinutes)

	require.NoError(t, ValidateConsecutiveFailureDisableThreshold("0"))
	require.NoError(t, ValidateConsecutiveFailureDisableThreshold("3"))
	require.NoError(t, ValidateConsecutiveFailureDisableThreshold("50"))
	assert.Error(t, ValidateConsecutiveFailureDisableThreshold("-1"))
	assert.Error(t, ValidateConsecutiveFailureDisableThreshold("51"))
	assert.Equal(t, 0, NormalizeConsecutiveFailureDisableThreshold(-3))
	assert.Equal(t, 50, NormalizeConsecutiveFailureDisableThreshold(99))

	require.NoError(t, ValidateRecoveryBackoffMaxMinutes("0"))
	require.NoError(t, ValidateRecoveryBackoffMaxMinutes("240"))
	require.NoError(t, ValidateRecoveryBackoffMaxMinutes("1440"))
	assert.Error(t, ValidateRecoveryBackoffMaxMinutes("-1"))
	assert.Error(t, ValidateRecoveryBackoffMaxMinutes("1441"))
	assert.Equal(t, 0, NormalizeRecoveryBackoffMaxMinutes(-10))
	assert.Equal(t, 1440, NormalizeRecoveryBackoffMaxMinutes(5000))

	require.NoError(t, ValidateChannelNotifyGraceMinutes("0"))
	require.NoError(t, ValidateChannelNotifyGraceMinutes("20"))
	require.NoError(t, ValidateChannelNotifyGraceMinutes("240"))
	assert.Error(t, ValidateChannelNotifyGraceMinutes("-1"))
	assert.Error(t, ValidateChannelNotifyGraceMinutes("241"))
	assert.Equal(t, 0, NormalizeChannelNotifyGraceMinutes(-5))
	assert.Equal(t, 240, NormalizeChannelNotifyGraceMinutes(500))
}
