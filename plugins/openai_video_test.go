package plugins

import (
	"net/http"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	relaychannel "github.com/QuantumNous/new-api/relay/channel"
	jspluginadaptor "github.com/QuantumNous/new-api/relay/channel/task/jsplugin"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestOpenAIVideoPluginPassthroughAndCompletion(t *testing.T) {
	plugin, found := jsplugin.DefaultRegistry.Generation().Get("openai-video")
	require.True(t, found)

	t.Run("decodeRequest preserves custom video fields and smart duration", func(t *testing.T) {
		value, err := plugin.Engine.CallPath(t.Context(), "protocols", []string{"openai_video", "decodeRequest"}, map[string]any{
			"model": "seedance-2.5-按秒",
			"body": map[string]any{
				"kind": "json",
				"value": map[string]any{
					"model":   "seedance-2.5-按秒",
					"prompt":  "a neon city flythrough",
					"seconds": -1,
					"metadata": map[string]any{
						"resolution":     "1080p",
						"ratio":          "16:9",
						"generate_audio": true,
					},
				},
			},
		})
		require.NoError(t, err)
		decoded, ok := value.(map[string]any)
		require.True(t, ok)
		assert.Equal(t, "seedance-2.5-按秒", decoded["model"])
		assert.Equal(t, "text_to_video", decoded["action"])
		reqBody, ok := decoded["requestBody"].(map[string]any)
		require.True(t, ok)
		assert.EqualValues(t, -1, reqBody["seconds"])
		metadata, ok := reqBody["metadata"].(map[string]any)
		require.True(t, ok)
		assert.Equal(t, "1080p", metadata["resolution"])
	})

	t.Run("buildSubmitRequest allows empty prompt when Wan media is provided", func(t *testing.T) {
		rawDesc, err := plugin.Engine.Call(t.Context(), "buildSubmitRequest", map[string]any{
			"baseUrl":       "https://newapi.prompt-hubs.com",
			"apiKey":        "sk-test",
			"model":         "wan-3.0-按秒",
			"upstreamModel": "wan-3.0-线路十",
			"upstream":      map[string]any{"kind": "new_api"},
			"requestBody": map[string]any{
				"model":      "wan-3.0-按秒",
				"resolution": "1080P",
				"duration":   -1,
				"media":      []any{map[string]any{"type": "first_frame", "url": "https://example.com/frame.png"}},
			},
		})
		require.NoError(t, err)
		desc, ok := rawDesc.(map[string]any)
		require.True(t, ok)
		assert.Equal(t, "https://newapi.prompt-hubs.com/v1/videos", desc["url"])
		assert.Equal(t, "POST", desc["method"])
		assert.Equal(t, "image_to_video", desc["action"])
		bodyMap, ok := desc["body"].(map[string]any)
		require.True(t, ok)
		assert.Equal(t, "wan-3.0-线路十", bodyMap["model"])
		assert.Equal(t, "1080P", bodyMap["resolution"])
	})

	t.Run("ParseTaskResult extracts completion usage facts and strips upstream URLs on render", func(t *testing.T) {
		adaptor := jspluginadaptor.New(plugin)
		adaptor.Init(&relaycommon.RelayInfo{
			ChannelMeta: &relaycommon.ChannelMeta{
				ChannelType:    constant.ChannelTypeNewAPI,
				ChannelBaseUrl: "https://newapi.prompt-hubs.com",
				ApiKey:         "sk-upstream",
			},
		})
		task := &model.Task{
			TaskID:     "task_public_1",
			Status:     model.TaskStatusInProgress,
			Properties: model.Properties{OriginModelName: "seedance-2.5-按秒", UpstreamModelName: "S-2.5-全分辨率-线路八"},
			PrivateData: model.TaskPrivateData{
				UpstreamTaskID: "up_task_99",
			},
		}
		upstreamBody := []byte(`{
			"id": "up_task_99",
			"object": "video",
			"model": "S-2.5-全分辨率-线路八",
			"status": "completed",
			"progress": 100,
			"seconds": 8,
			"resolution": "1080P",
			"outputs": [{"type": "video", "content_url": "https://newapi.prompt-hubs.com/v1/videos/up_task_99/content?signature=abc"}]
		}`)
		result, err := adaptor.ParseTaskResult(task, &http.Response{StatusCode: http.StatusOK, Header: make(http.Header)}, upstreamBody)
		require.NoError(t, err)
		assert.Equal(t, "SUCCESS", result.Status)
		assert.Equal(t, "https://newapi.prompt-hubs.com/v1/videos/up_task_99/content?signature=abc", result.Url)
		assert.Equal(t, float64(8), result.UsageFacts["seconds"])
		assert.Equal(t, "1080p", result.UsageFacts["resolution"])

		task.Status = model.TaskStatusSuccess
		task.Progress = "100%"
		task.Data = upstreamBody
		renderedBytes, err := adaptor.ConvertToOpenAIVideo(task)
		require.NoError(t, err)
		var rendered map[string]any
		require.NoError(t, common.Unmarshal(renderedBytes, &rendered))
		assert.Equal(t, "task_public_1", rendered["id"])
		assert.Equal(t, "seedance-2.5-按秒", rendered["model"])
		assert.Equal(t, "completed", rendered["status"])
		assert.NotContains(t, rendered, "outputs")
		assert.NotContains(t, rendered, "url")
		assert.NotContains(t, rendered, "video_url")

		contentReq, err := adaptor.BuildContentRequest(t.Context(), task, "video", relaychannel.TaskArtifactClientRequest{Method: http.MethodGet})
		require.NoError(t, err)
		assert.Equal(t, "https://newapi.prompt-hubs.com/v1/videos/up_task_99/content", contentReq.URL)
		assert.Equal(t, "Bearer sk-upstream", contentReq.Headers["Authorization"])
	})
}
