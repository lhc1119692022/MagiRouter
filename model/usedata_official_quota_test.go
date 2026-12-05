package model

import (
	"testing"

	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/stretchr/testify/require"
)

func TestGetQuotaDataByUserIdWithGroupComputesOfficialQuota(t *testing.T) {
	truncateTables(t)
	prevGroupRatio := ratio_setting.GroupRatio2JSONString()
	prevGroupGroupRatio := ratio_setting.GroupGroupRatio2JSONString()
	prevModelRatio := ratio_setting.ModelRatio2JSONString()
	prevOfficialPrices := console_setting.GetConsoleSetting().OfficialModelPrices
	t.Cleanup(func() {
		_ = ratio_setting.UpdateGroupRatioByJSONString(prevGroupRatio)
		_ = ratio_setting.UpdateGroupGroupRatioByJSONString(prevGroupGroupRatio)
		_ = ratio_setting.UpdateModelRatioByJSONString(prevModelRatio)
		console_setting.GetConsoleSetting().OfficialModelPrices = prevOfficialPrices
	})

	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":0.5,"pro":0.25,"plus":0.08,"free":0}`))
	require.NoError(t, ratio_setting.UpdateGroupGroupRatioByJSONString(`{"svip":{"default":0.4,"pro":0.2}}`))
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"scaled-model":1.0}`))
	console_setting.GetConsoleSetting().OfficialModelPrices = `{"scaled-model":{"source_url":"https://example.com/pricing","input_usd_per_million":6}}`
	require.NoError(t, DB.Create(&Channel{Id: 77, Name: "plus-ch", Group: "plus"}).Error)

	require.NoError(t, DB.Create(&QuotaData{
		UserID:    1,
		Username:  "alice",
		ModelName: "gpt-6.2-astra",
		UseGroup:  "pro",
		TokenID:   10,
		CreatedAt: 3600,
		Count:     3,
		Quota:     250000,
		TokenUsed: 12000,
	}).Error)
	require.NoError(t, DB.Create(&QuotaData{
		UserID:    1,
		Username:  "alice",
		ModelName: "gpt-6.2-astra",
		UseGroup:  "default",
		TokenID:   10,
		CreatedAt: 3600,
		Count:     2,
		Quota:     250000,
		TokenUsed: 8000,
	}).Error)
	require.NoError(t, DB.Create(&QuotaData{
		UserID:    1,
		Username:  "alice",
		ModelName: "free-model",
		UseGroup:  "free",
		TokenID:   10,
		CreatedAt: 3600,
		Count:     1,
		Quota:     0,
		TokenUsed: 500,
	}).Error)
	require.NoError(t, DB.Create(&QuotaData{
		UserID:    1,
		Username:  "alice",
		ModelName: "legacy-model",
		UseGroup:  "",
		TokenID:   10,
		CreatedAt: 3600,
		Count:     1,
		Quota:     100000,
		TokenUsed: 2000,
	}).Error)
	require.NoError(t, DB.Create(&QuotaData{
		UserID:    1,
		Username:  "alice",
		ModelName: "auto-channel-model",
		UseGroup:  "auto",
		TokenID:   10,
		ChannelID: 77,
		CreatedAt: 3600,
		Count:     1,
		Quota:     80000,
		TokenUsed: 4000,
	}).Error)
	require.NoError(t, DB.Create(&QuotaData{
		UserID:    1,
		Username:  "alice",
		ModelName: "probe-model",
		UseGroup:  "",
		TokenID:   0,
		ChannelID: 77,
		CreatedAt: 3600,
		Count:     1,
		Quota:     100000,
		TokenUsed: 1000,
	}).Error)
	require.NoError(t, DB.Create(&QuotaData{
		UserID:    1,
		Username:  "alice",
		ModelName: "scaled-model",
		UseGroup:  "default",
		TokenID:   10,
		CreatedAt: 3600,
		Count:     1,
		Quota:     100000,
		TokenUsed: 3000,
	}).Error)

	standardRows, err := GetQuotaDataByUserIdWithGroup(1, "default", 0, 7200)
	require.NoError(t, err)
	byModel := make(map[string]*QuotaData, len(standardRows))
	for _, row := range standardRows {
		byModel[row.ModelName] = row
	}

	require.Len(t, standardRows, 6)
	require.Equal(t, 5, byModel["gpt-6.2-astra"].Count)
	require.Equal(t, 500000, byModel["gpt-6.2-astra"].Quota)
	// 250000 / 0.25 + 250000 / 0.5 = 1000000 + 500000 = 1500000
	require.Equal(t, 1500000, byModel["gpt-6.2-astra"].OfficialQuota)
	require.Equal(t, 20000, byModel["gpt-6.2-astra"].TokenUsed)
	require.Equal(t, 0, byModel["free-model"].OfficialQuota)
	// Empty use_group on a real API key falls back to default group ratio (0.5): 100000 / 0.5 = 200000
	require.Equal(t, 200000, byModel["legacy-model"].OfficialQuota)
	// Auto use_group on a real API key falls back to channel 77's "plus" ratio (0.08): 80000 / 0.08 = 1000000
	require.Equal(t, 1000000, byModel["auto-channel-model"].OfficialQuota)
	// Automated channel-test probe (token_id == 0, empty use_group) already settles at 1x
	require.Equal(t, 100000, byModel["probe-model"].OfficialQuota)
	// Official reference price ($6/1M vs model_ratio 1.0 => $2/1M = 3x): 100000 / 0.5 * 3 = 600000
	require.Equal(t, 600000, byModel["scaled-model"].OfficialQuota)

	// svip overrides pro group ratio to 0.2: 250000 / 0.2 + 250000 / 0.5 = 1750000
	svipRows, err := GetQuotaDataByUserIdWithGroup(1, "svip", 0, 7200)
	require.NoError(t, err)
	svipByModel := make(map[string]*QuotaData, len(svipRows))
	for _, row := range svipRows {
		svipByModel[row.ModelName] = row
	}
	// svip overrides pro (0.2) and default (0.4): 250000 / 0.2 + 250000 / 0.4 = 1250000 + 625000 = 1875000
	require.Equal(t, 1875000, svipByModel["gpt-6.2-astra"].OfficialQuota)
	// Channel-test probe stays at 1x even when svip overrides default
	require.Equal(t, 100000, svipByModel["probe-model"].OfficialQuota)
}
