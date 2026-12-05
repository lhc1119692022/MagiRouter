package model

import (
	"testing"

	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/stretchr/testify/require"
)

func TestGetQuotaDataByUserIdWithGroupComputesOfficialQuota(t *testing.T) {
	truncateTables(t)
	prevGroupRatio := ratio_setting.GroupRatio2JSONString()
	prevGroupGroupRatio := ratio_setting.GroupGroupRatio2JSONString()
	t.Cleanup(func() {
		_ = ratio_setting.UpdateGroupRatioByJSONString(prevGroupRatio)
		_ = ratio_setting.UpdateGroupGroupRatioByJSONString(prevGroupGroupRatio)
	})

	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":0.5,"pro":0.25,"free":0}`))
	require.NoError(t, ratio_setting.UpdateGroupGroupRatioByJSONString(`{"svip":{"pro":0.2}}`))

	require.NoError(t, DB.Create(&QuotaData{
		UserID:    1,
		Username:  "alice",
		ModelName: "gpt-6.2-astra",
		UseGroup:  "pro",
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
		CreatedAt: 3600,
		Count:     1,
		Quota:     100000,
		TokenUsed: 2000,
	}).Error)

	standardRows, err := GetQuotaDataByUserIdWithGroup(1, "default", 0, 7200)
	require.NoError(t, err)
	byModel := make(map[string]*QuotaData, len(standardRows))
	for _, row := range standardRows {
		byModel[row.ModelName] = row
	}

	require.Len(t, standardRows, 3)
	require.Equal(t, 5, byModel["gpt-6.2-astra"].Count)
	require.Equal(t, 500000, byModel["gpt-6.2-astra"].Quota)
	// 250000 / 0.25 + 250000 / 0.5 = 1000000 + 500000 = 1500000
	require.Equal(t, 1500000, byModel["gpt-6.2-astra"].OfficialQuota)
	require.Equal(t, 20000, byModel["gpt-6.2-astra"].TokenUsed)
	require.Equal(t, 0, byModel["free-model"].OfficialQuota)
	// Empty use_group falls back to default group ratio (0.5): 100000 / 0.5 = 200000
	require.Equal(t, 200000, byModel["legacy-model"].OfficialQuota)

	// svip overrides pro group ratio to 0.2: 250000 / 0.2 + 250000 / 0.5 = 1750000
	svipRows, err := GetQuotaDataByUserIdWithGroup(1, "svip", 0, 7200)
	require.NoError(t, err)
	svipByModel := make(map[string]*QuotaData, len(svipRows))
	for _, row := range svipRows {
		svipByModel[row.ModelName] = row
	}
	require.Equal(t, 1750000, svipByModel["gpt-6.2-astra"].OfficialQuota)
}
