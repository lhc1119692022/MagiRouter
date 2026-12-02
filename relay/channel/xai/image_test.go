package xai

import (
	"bytes"
	"encoding/base64"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestConvertImageRequest_GenerationAndEdits(t *testing.T) {
	gin.SetMode(gin.TestMode)
	adaptor := &Adaptor{}

	t.Run("generation forwards official fields and omits unsupported OpenAI fields", func(t *testing.T) {
		rawBody := `{
			"model": "grok-imagine-image-2.0",
			"prompt": "London landmarks collage",
			"aspect_ratio": "5:2",
			"resolution": "2K",
			"quality": "medium",
			"n": 4,
			"response_format": "b64_json",
			"size": "1536x1024",
			"output_format": "png",
			"user": "user-42"
		}`
		var req dto.ImageRequest
		require.NoError(t, common.Unmarshal([]byte(rawBody), &req))

		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", bytes.NewBufferString(rawBody))
		c.Request.Header.Set("Content-Type", "application/json")

		info := &relaycommon.RelayInfo{RelayMode: constant.RelayModeImagesGenerations}
		converted, err := adaptor.ConvertImageRequest(c, info, req)
		require.NoError(t, err)

		encoded, err := common.Marshal(converted)
		require.NoError(t, err)
		var got map[string]any
		require.NoError(t, common.Unmarshal(encoded, &got))
		require.Equal(t, map[string]any{
			"model":           "grok-imagine-image-2.0",
			"prompt":          "London landmarks collage",
			"aspect_ratio":    "5:2",
			"resolution":      "2k",
			"quality":         "medium",
			"n":               float64(4),
			"response_format": "b64_json",
			"user":            "user-42",
		}, got)
	})

	t.Run("edits normalizes single image and multi-image JSON payloads", func(t *testing.T) {
		singleBody := `{
			"model": "grok-imagine-image-2.0",
			"prompt": "Pencil sketch",
			"image": {"url": "https://cdn.example/a.png", "type": "image_url"},
			"aspect_ratio": "3:2",
			"resolution": "2k",
			"quality": "low"
		}`
		var singleReq dto.ImageRequest
		require.NoError(t, common.Unmarshal([]byte(singleBody), &singleReq))

		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", bytes.NewBufferString(singleBody))
		c.Request.Header.Set("Content-Type", "application/json")

		info := &relaycommon.RelayInfo{RelayMode: constant.RelayModeImagesEdits}
		converted, err := adaptor.ConvertImageRequest(c, info, singleReq)
		require.NoError(t, err)
		xaiReq, ok := converted.(*ImageRequest)
		require.True(t, ok)
		require.NotNil(t, xaiReq.Image)
		require.Equal(t, "https://cdn.example/a.png", xaiReq.Image.URL)
		require.Equal(t, "image_url", xaiReq.Image.Type)
		require.Empty(t, xaiReq.Images)

		multiBody := `{
			"model": "grok-imagine-image-2.0",
			"prompt": "Combine <IMAGE_0> and <IMAGE_1>",
			"images": [
				{"url": "https://cdn.example/a.png"},
				{"image_url": "https://cdn.example/b.png"}
			]
		}`
		var multiReq dto.ImageRequest
		require.NoError(t, common.Unmarshal([]byte(multiBody), &multiReq))
		converted, err = adaptor.ConvertImageRequest(c, info, multiReq)
		require.NoError(t, err)
		xaiReq, ok = converted.(*ImageRequest)
		require.True(t, ok)
		require.Nil(t, xaiReq.Image)
		require.Len(t, xaiReq.Images, 2)
		require.Equal(t, "https://cdn.example/a.png", xaiReq.Images[0].URL)
		require.Equal(t, "https://cdn.example/b.png", xaiReq.Images[1].URL)
	})

	t.Run("multipart edits converts uploaded files into JSON data URI and forces JSON Content-Type", func(t *testing.T) {
		var body bytes.Buffer
		writer := multipart.NewWriter(&body)
		require.NoError(t, writer.WriteField("model", "grok-imagine-image-2.0"))
		require.NoError(t, writer.WriteField("prompt", "Add dramatic lighting"))
		require.NoError(t, writer.WriteField("aspect_ratio", "16:9"))
		require.NoError(t, writer.WriteField("resolution", "2k"))
		part, err := writer.CreateFormFile("image", "photo.png")
		require.NoError(t, err)
		rawPNG := []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}
		_, err = part.Write(rawPNG)
		require.NoError(t, err)
		require.NoError(t, writer.Close())

		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", &body)
		c.Request.Header.Set("Content-Type", writer.FormDataContentType())

		info := &relaycommon.RelayInfo{
			RelayMode:   constant.RelayModeImagesEdits,
			ChannelMeta: &relaycommon.ChannelMeta{ApiKey: "xai-key"},
		}
		req := dto.ImageRequest{
			Model:   "grok-imagine-image-2.0",
			Prompt:  "Add dramatic lighting",
			Quality: "medium",
		}
		converted, err := adaptor.ConvertImageRequest(c, info, req)
		require.NoError(t, err)
		xaiReq, ok := converted.(*ImageRequest)
		require.True(t, ok)
		require.NotNil(t, xaiReq.Image)
		require.Equal(t, "data:image/png;base64,"+base64.StdEncoding.EncodeToString(rawPNG), xaiReq.Image.URL)
		require.Equal(t, "16:9", xaiReq.AspectRatio)
		require.Equal(t, "2k", xaiReq.Resolution)
		require.Equal(t, "medium", xaiReq.Quality)

		header := make(http.Header)
		require.NoError(t, adaptor.SetupRequestHeader(c, &header, info))
		require.Equal(t, "application/json", header.Get("Content-Type"))
		require.Equal(t, "Bearer xai-key", header.Get("Authorization"))
	})
}

func TestConvertImageRequest_ValidationErrors(t *testing.T) {
	gin.SetMode(gin.TestMode)
	adaptor := &Adaptor{}

	sixImages, err := common.Marshal([]map[string]string{
		{"url": "https://cdn.example/1.png"},
		{"url": "https://cdn.example/2.png"},
		{"url": "https://cdn.example/3.png"},
		{"url": "https://cdn.example/4.png"},
		{"url": "https://cdn.example/5.png"},
		{"url": "https://cdn.example/6.png"},
	})
	require.NoError(t, err)

	cases := []struct {
		name      string
		relayMode int
		body      string
		wantErr   string
	}{
		{
			name:      "rejects unsupported high quality",
			relayMode: constant.RelayModeImagesGenerations,
			body:      `{"model":"grok-imagine-image-2.0","prompt":"a cat","quality":"high"}`,
			wantErr:   "quality must be one of auto, low, medium",
		},
		{
			name:      "rejects n above 10",
			relayMode: constant.RelayModeImagesGenerations,
			body:      `{"model":"grok-imagine-image-2.0","prompt":"a cat","n":11}`,
			wantErr:   "n must be an integer between 1 and 10",
		},
		{
			name:      "rejects invalid aspect_ratio",
			relayMode: constant.RelayModeImagesGenerations,
			body:      `{"model":"grok-imagine-image-2.0","prompt":"a cat","aspect_ratio":"7:5"}`,
			wantErr:   "aspect_ratio is not supported",
		},
		{
			name:      "rejects invalid resolution",
			relayMode: constant.RelayModeImagesGenerations,
			body:      `{"model":"grok-imagine-image-2.0","prompt":"a cat","resolution":"4k"}`,
			wantErr:   "resolution must be one of 1k, 1.5k, 2k",
		},
		{
			name:      "rejects storage_options",
			relayMode: constant.RelayModeImagesGenerations,
			body:      `{"model":"grok-imagine-image-2.0","prompt":"a cat","storage_options":{"filename":"out.jpg"}}`,
			wantErr:   "storage_options is not supported",
		},
		{
			name:      "rejects deferred mode",
			relayMode: constant.RelayModeImagesGenerations,
			body:      `{"model":"grok-imagine-image-2.0","prompt":"a cat","deferred":true}`,
			wantErr:   "deferred image generation is not supported",
		},
		{
			name:      "rejects mutually exclusive image and images",
			relayMode: constant.RelayModeImagesEdits,
			body:      `{"model":"grok-imagine-image-2.0","prompt":"edit","image":{"url":"https://cdn.example/a.png"},"images":[{"url":"https://cdn.example/b.png"}]}`,
			wantErr:   "image and images are mutually exclusive",
		},
		{
			name:      "rejects file_id in image input",
			relayMode: constant.RelayModeImagesEdits,
			body:      `{"model":"grok-imagine-image-2.0","prompt":"edit","image":{"file_id":"file-123"}}`,
			wantErr:   "file_id is not supported",
		},
		{
			name:      "rejects more than 5 input images",
			relayMode: constant.RelayModeImagesEdits,
			body:      `{"model":"grok-imagine-image-2.0","prompt":"edit","images":` + string(sixImages) + `}`,
			wantErr:   "at most 5 input images are supported",
		},
		{
			name:      "requires image or images on edits",
			relayMode: constant.RelayModeImagesEdits,
			body:      `{"model":"grok-imagine-image-2.0","prompt":"edit"}`,
			wantErr:   "image or images is required for image edits",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var req dto.ImageRequest
			require.NoError(t, common.Unmarshal([]byte(tc.body), &req))
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", bytes.NewBufferString(tc.body))
			c.Request.Header.Set("Content-Type", "application/json")

			_, err := adaptor.ConvertImageRequest(c, &relaycommon.RelayInfo{RelayMode: tc.relayMode}, req)
			require.Error(t, err)
			var apiErr *types.NewAPIError
			require.ErrorAs(t, err, &apiErr)
			require.Equal(t, http.StatusBadRequest, apiErr.StatusCode)
			require.Contains(t, err.Error(), tc.wantErr)
		})
	}
}

func TestXAIDoResponseStreamsImageJSONAsSSE(t *testing.T) {
	gin.SetMode(gin.TestMode)
	adaptor := &Adaptor{}

	for _, relayMode := range []int{constant.RelayModeImagesGenerations, constant.RelayModeImagesEdits} {
		t.Run("streaming wraps JSON response as SSE", func(t *testing.T) {
			rec := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(rec)
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil)

			resp := &http.Response{
				StatusCode: http.StatusOK,
				Header:     http.Header{"Content-Type": []string{"application/json"}},
				Body:       io.NopCloser(strings.NewReader(`{"created":1730000001,"data":[{"url":"https://cdn.example/xai.png","revised_prompt":"a glowing fox"}]}`)),
			}
			info := &relaycommon.RelayInfo{
				RelayMode:   relayMode,
				IsStream:    true,
				ChannelMeta: &relaycommon.ChannelMeta{},
			}

			_, apiErr := adaptor.DoResponse(c, resp, info)
			require.Nil(t, apiErr)
			require.Equal(t, http.StatusOK, rec.Code)
			require.Contains(t, rec.Header().Get("Content-Type"), "text/event-stream")
			body := rec.Body.String()
			require.Contains(t, body, "event: image_generation.completed")
			require.Contains(t, body, `"url":"https://cdn.example/xai.png"`)
			require.Contains(t, body, "data: [DONE]")
		})
	}

	t.Run("non-streaming keeps JSON response", func(t *testing.T) {
		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil)

		resp := &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": []string{"application/json"}},
			Body:       io.NopCloser(strings.NewReader(`{"created":1730000001,"data":[{"url":"https://cdn.example/xai.png"}]}`)),
		}
		info := &relaycommon.RelayInfo{
			RelayMode:   constant.RelayModeImagesGenerations,
			IsStream:    false,
			ChannelMeta: &relaycommon.ChannelMeta{},
		}

		_, apiErr := adaptor.DoResponse(c, resp, info)
		require.Nil(t, apiErr)
		require.Equal(t, http.StatusOK, rec.Code)
		require.Contains(t, rec.Body.String(), `"url":"https://cdn.example/xai.png"`)
		require.NotContains(t, rec.Body.String(), "data: [DONE]")
	})
}
