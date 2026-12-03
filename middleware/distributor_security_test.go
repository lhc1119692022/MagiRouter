package middleware

import (
	"testing"

	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestParseAndValidateGeminiModelPathRejectsTraversalAndInjection(t *testing.T) {
	t.Parallel()

	model, err := parseAndValidateGeminiModelPath("/v1beta/models/gemini-2.5-flash:generateContent", "")
	require.NoError(t, err)
	assert.Equal(t, "gemini-2.5-flash", model)

	model, err = parseAndValidateGeminiModelPath("/v1/models/gemini-2.5-pro:streamGenerateContent", "")
	require.NoError(t, err)
	assert.Equal(t, "gemini-2.5-pro", model)

	for _, tc := range []struct {
		path    string
		rawPath string
	}{
		{path: "/v1beta/models/gemini-2.5-flash:generateContent/../../../v1/chat/completions"},
		{path: "/v1beta/models/gemini-2.5-flash:embedContent/../../secret"},
		{path: "/v1beta/models/gemini-2.5-flash:evilAction"},
		{path: "/v1beta/models/gemini-2.5-flash:generateContent", rawPath: "/v1beta/models/gemini-2.5-flash%2f..%2fsecret:generateContent"},
		{path: "/v1beta/models/..:generateContent"},
		{path: "/v1beta/models/gemini-2.5-flash@x:../../pwn#:generateContent"},
	} {
		_, err := parseAndValidateGeminiModelPath(tc.path, tc.rawPath)
		assert.Error(t, err, tc.path+" "+tc.rawPath)
	}
}

func TestTokenModelLimitBlocksInjectedModifiersAndWildcards(t *testing.T) {
	t.Parallel()

	limit := map[string]bool{
		"text-embedding-3-small":      true,
		"gpt-4-gizmo-*":               true,
		"gemini-2.5-flash-thinking-*": true,
	}

	assert.True(t, TokenModelLimitAllows(limit, "text-embedding-3-small"))
	assert.True(t, TokenModelLimitAllows(limit, "text-embedding-3-small@thinking:off"))
	assert.False(t, TokenModelLimitAllows(limit, "text-embedding-3-small@x:../../evil#"))
	assert.False(t, TokenModelLimitAllows(limit, "text-embedding-3-small@unknown:value"))
	assert.False(t, TokenModelLimitAllows(limit, "gpt-4-gizmo-../../evil#"))
	assert.False(t, TokenModelLimitAllows(limit, "gemini-2.5-flash-thinking-8192/../../pwn"))

	assert.Error(t, relaycommon.ValidateRelayModelName("text-embedding-3-small@x:../../evil#"))
	assert.NoError(t, relaycommon.ValidateRelayModelName("@cf/meta/llama-3.1-8b-instruct"))
	assert.NoError(t, relaycommon.ValidateRelayModelName("claude-3-5-sonnet@20240620"))
	assert.NoError(t, relaycommon.ValidateRelayModelName("qwen3.8-max@thinking:on@temperature:0.2"))
}
