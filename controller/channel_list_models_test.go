package controller

import (
	"net/http"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestChannelListModelsIncludesConfiguredModels(t *testing.T) {
	modelManagementDB(t, "sqlite", "")

	exactMeta := model.Model{ModelName: "custom-meta-only", NameRule: model.NameRuleExact, Status: 1}
	sharedMeta := model.Model{ModelName: "shared-model", NameRule: model.NameRuleExact, Status: 1}
	prefixRule := model.Model{ModelName: "gpt-prefix-", NameRule: model.NameRulePrefix, Status: 1}
	deletedMeta := model.Model{ModelName: "deleted-meta", NameRule: model.NameRuleExact, Status: 1}
	for _, record := range []*model.Model{&exactMeta, &sharedMeta, &prefixRule, &deletedMeta} {
		require.NoError(t, record.Insert())
	}
	require.NoError(t, deletedMeta.Delete())

	enabledChannel := model.Channel{
		Name:   "ch-enabled",
		Models: "shared-model, channel-only-enabled",
		Group:  "default",
		Status: common.ChannelStatusEnabled,
	}
	disabledChannel := model.Channel{
		Name:   "ch-disabled",
		Models: "channel-only-disabled",
		Group:  "default",
		Status: common.ChannelStatusManuallyDisabled,
	}
	for _, ch := range []*model.Channel{&enabledChannel, &disabledChannel} {
		require.NoError(t, ch.Insert())
	}

	var response struct {
		Success          bool               `json:"success"`
		Data             []dto.OpenAIModels `json:"data"`
		ConfiguredModels []string           `json:"configured_models"`
	}
	modelManagementRequest(t, ChannelListModels, http.MethodGet, "/api/channel/models", nil, &response)

	assert.True(t, response.Success)
	assert.NotEmpty(t, response.Data)
	assert.Equal(t, []string{
		"channel-only-disabled",
		"channel-only-enabled",
		"custom-meta-only",
		"shared-model",
	}, response.ConfiguredModels)
}
