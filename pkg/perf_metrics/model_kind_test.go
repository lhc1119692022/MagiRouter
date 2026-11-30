package perfmetrics

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestClassifyModelCapabilitiesNonTextEndpointAliases(t *testing.T) {
	cases := []struct {
		name      string
		endpoints []string
		want      []string
	}{
		{name: "text-to-video alias", endpoints: []string{"text-to-video"}, want: []string{ModelKindVideo}},
		{name: "image-to-video alias", endpoints: []string{"image-to-video"}, want: []string{ModelKindVideo}},
		{name: "video generations path", endpoints: []string{"/v1/video/generations"}, want: []string{ModelKindVideo}},
		{name: "tts alias", endpoints: []string{"tts"}, want: []string{ModelKindAudio}},
		{name: "speech alias", endpoints: []string{"speech"}, want: []string{ModelKindAudio}},
		{name: "audio-generation alias", endpoints: []string{"audio-generation"}, want: []string{ModelKindAudio}},
		{name: "music-generation alias", endpoints: []string{"music-generation"}, want: []string{ModelKindAudio}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, ClassifyModelCapabilities("custom-unnamed-model", "", tc.endpoints))
			assert.False(t, IsTextCapabilityModel("custom-unnamed-model", "", tc.endpoints))
		})
	}
}

func TestClassifyModelKindVideoModelsForMagiAndMuse(t *testing.T) {
	for _, modelName := range []string{"magi-2", "sand.ai/magi-2", "muse", "meta/muse", "muse-2"} {
		assert.Equal(t, ModelKindVideo, ClassifyModelKind(modelName), modelName)
		assert.True(t, IsRandomTestExcludedByDefault(modelName), modelName)
	}
	assert.Equal(t, ModelKindText, ClassifyModelKind("magistral-medium"))
}
