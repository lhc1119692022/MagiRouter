package controller

import (
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupAsyncImageTestDB(t *testing.T) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Task{}))

	oldDB := model.DB
	oldSecret := common.CryptoSecret
	oldServerAddr := system_setting.ServerAddress
	oldTaskPublic := system_setting.TaskPublicAddress

	model.DB = db
	common.CryptoSecret = "test-crypto-secret-for-image-tasks"
	system_setting.ServerAddress = "https://magirouter.example"
	system_setting.TaskPublicAddress = ""
	t.Setenv("IMAGE_ARTIFACT_DIR", t.TempDir())

	t.Cleanup(func() {
		model.DB = oldDB
		common.CryptoSecret = oldSecret
		system_setting.ServerAddress = oldServerAddr
		system_setting.TaskPublicAddress = oldTaskPublic
	})
}

func TestIsAsyncImageRequest(t *testing.T) {
	gin.SetMode(gin.TestMode)

	cases := []struct {
		name   string
		target string
		header string
		want   bool
	}{
		{name: "query true", target: "/v1/images/edits?async=true", want: true},
		{name: "query 1", target: "/v1/images/generations?async=1", want: true},
		{name: "header true", target: "/v1/images/edits", header: "true", want: true},
		{name: "query false", target: "/v1/images/edits?async=false", want: false},
		{name: "default sync", target: "/v1/images/edits", want: false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(recorder)
			ctx.Request = httptest.NewRequest(http.MethodPost, tc.target, nil)
			if tc.header != "" {
				ctx.Request.Header.Set("X-Async", tc.header)
			}
			assert.Equal(t, tc.want, IsAsyncImageRequest(ctx))
		})
	}
}

func TestRecoveredImageTaskLifecycle_Base64AndURL(t *testing.T) {
	gin.SetMode(gin.TestMode)
	setupAsyncImageTestDB(t)

	// 1x1 valid PNG bytes
	pngBytes := []byte{
		0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
		0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
		0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
		0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
		0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
		0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
		0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
		0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
		0x42, 0x60, 0x82,
	}
	b64 := base64.StdEncoding.EncodeToString(pngBytes)

	t.Run("recovers base64 image, serves artifact content, and supports b64_json retrieval", func(t *testing.T) {
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil)
		ctx.Set(common.RequestIdKey, "req-b64-499")

		info := &relaycommon.RelayInfo{
			RelayMode:       relayconstant.RelayModeImagesEdits,
			UserId:          6,
			UsingGroup:      "image-line",
			OriginModelName: "gpt-image-2.5-sunburst",
			ChannelMeta: &relaycommon.ChannelMeta{
				ChannelId:         83,
				UpstreamModelName: "gpt-image-2.5-sunburst-firefly",
			},
		}
		payload := []byte(`{"created":1730000000,"data":[{"b64_json":"` + b64 + `","revised_prompt":"polished floor"}]}`)
		taskID := service.SaveRecoveredImageTask(ctx, info, payload)
		require.Equal(t, "img_req-b64-499", taskID)
		assert.Equal(t, taskID, common.GetContextKeyString(ctx, constant.ContextKeyRecoveredTaskId))

		// Dashboard artifact projection
		artRec := httptest.NewRecorder()
		artCtx, _ := gin.CreateTestContext(artRec)
		artCtx.Request = httptest.NewRequest(http.MethodGet, "/api/task/"+taskID+"/artifacts", nil)
		artCtx.Params = gin.Params{{Key: "task_id", Value: taskID}}
		artCtx.Set("id", 6)
		GetDashboardTaskArtifacts(artCtx)
		require.Equal(t, http.StatusOK, artRec.Code)
		var artResp struct {
			Success bool `json:"success"`
			Data    struct {
				TaskID    string                 `json:"task_id"`
				Artifacts []taskArtifactResponse `json:"artifacts"`
			} `json:"data"`
		}
		require.NoError(t, json.Unmarshal(artRec.Body.Bytes(), &artResp))
		require.True(t, artResp.Success)
		require.Len(t, artResp.Data.Artifacts, 1)
		assert.Equal(t, "image-1", artResp.Data.Artifacts[0].Key)
		assert.Equal(t, "image", artResp.Data.Artifacts[0].Type)
		assert.Equal(t, "image/png", artResp.Data.Artifacts[0].MimeType)
		assert.Contains(t, artResp.Data.Artifacts[0].ContentURL, "/v1/tasks/"+taskID+"/artifacts/image-1/content?access=")

		// Artifact binary content endpoint
		binRec := httptest.NewRecorder()
		binCtx, _ := gin.CreateTestContext(binRec)
		binCtx.Request = httptest.NewRequest(http.MethodGet, "/v1/tasks/"+taskID+"/artifacts/image-1/content", nil)
		binCtx.Params = gin.Params{{Key: "key", Value: taskID}, {Key: "artifact_key", Value: "image-1"}}
		binCtx.Set("id", 6)
		TaskArtifactContent(binCtx)
		require.Equal(t, http.StatusOK, binRec.Code)
		assert.Equal(t, "image/png", binRec.Header().Get("Content-Type"))
		assert.Equal(t, pngBytes, binRec.Body.Bytes())

		// OpenAI image task retrieval (URL default)
		urlRec := httptest.NewRecorder()
		urlCtx, _ := gin.CreateTestContext(urlRec)
		urlCtx.Request = httptest.NewRequest(http.MethodGet, "/v1/images/tasks/"+taskID+"?response_format=url", nil)
		urlCtx.Params = gin.Params{{Key: "task_id", Value: taskID}}
		urlCtx.Set("id", 6)
		GetOpenAIImageTask(urlCtx)
		require.Equal(t, http.StatusOK, urlRec.Code)
		var taskResp struct {
			ID     string `json:"id"`
			TaskID string `json:"task_id"`
			Status string `json:"status"`
			Model  string `json:"model"`
			Data   []struct {
				URL           string `json:"url"`
				B64JSON       string `json:"b64_json"`
				RevisedPrompt string `json:"revised_prompt"`
			} `json:"data"`
		}
		require.NoError(t, json.Unmarshal(urlRec.Body.Bytes(), &taskResp))
		assert.Equal(t, taskID, taskResp.TaskID)
		assert.Equal(t, "completed", taskResp.Status)
		assert.Equal(t, "gpt-image-2.5-sunburst", taskResp.Model)
		require.Len(t, taskResp.Data, 1)
		assert.Contains(t, taskResp.Data[0].URL, "/v1/tasks/"+taskID+"/artifacts/image-1/content?access=")
		assert.Equal(t, "polished floor", taskResp.Data[0].RevisedPrompt)

		// OpenAI image task retrieval (b64_json)
		b64Rec := httptest.NewRecorder()
		b64Ctx, _ := gin.CreateTestContext(b64Rec)
		b64Ctx.Request = httptest.NewRequest(http.MethodGet, "/v1/images/tasks/"+taskID+"?response_format=b64_json", nil)
		b64Ctx.Params = gin.Params{{Key: "task_id", Value: taskID}}
		b64Ctx.Set("id", 6)
		GetOpenAIImageTask(b64Ctx)
		require.Equal(t, http.StatusOK, b64Rec.Code)
		taskResp.Data = nil
		require.NoError(t, json.Unmarshal(b64Rec.Body.Bytes(), &taskResp))
		require.Len(t, taskResp.Data, 1)
		assert.Equal(t, b64, taskResp.Data[0].B64JSON)

		// Cross-user isolation
		otherRec := httptest.NewRecorder()
		otherCtx, _ := gin.CreateTestContext(otherRec)
		otherCtx.Request = httptest.NewRequest(http.MethodGet, "/v1/images/tasks/"+taskID, nil)
		otherCtx.Params = gin.Params{{Key: "task_id", Value: taskID}}
		otherCtx.Set("id", 99)
		GetOpenAIImageTask(otherCtx)
		assert.Equal(t, http.StatusNotFound, otherRec.Code)
	})

	t.Run("recovers object-shaped URL response and exposes queued/failed statuses", func(t *testing.T) {
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil)
		ctx.Set(common.RequestIdKey, "req-url-499")

		info := &relaycommon.RelayInfo{
			RelayMode:       relayconstant.RelayModeImagesEdits,
			UserId:          6,
			UsingGroup:      "image-line",
			OriginModelName: "gpt-image-2.5-sunburst",
			ChannelMeta:     &relaycommon.ChannelMeta{ChannelId: 83},
		}
		payload := []byte(`{"created":1730000001,"data":{"url":"https://upstream.example/firefly.webp"}}`)
		taskID := service.SaveRecoveredImageTask(ctx, info, payload)
		require.Equal(t, "img_req-url-499", taskID)

		getRec := httptest.NewRecorder()
		getCtx, _ := gin.CreateTestContext(getRec)
		getCtx.Request = httptest.NewRequest(http.MethodGet, "/v1/images/tasks/"+taskID, nil)
		getCtx.Params = gin.Params{{Key: "task_id", Value: taskID}}
		getCtx.Set("id", 6)
		GetOpenAIImageTask(getCtx)
		require.Equal(t, http.StatusOK, getRec.Code)
		assert.Contains(t, getRec.Body.String(), `"status":"completed"`)
		assert.Contains(t, getRec.Body.String(), "/v1/tasks/"+taskID+"/artifacts/image-1/content?access=")

		// Verify queued & failed statuses
		queuedTask := &model.Task{
			TaskID:   "img_queued_1",
			Platform: constant.TaskPlatformOpenAIImage,
			UserId:   6,
			Status:   model.TaskStatusQueued,
			Progress: "0%",
		}
		require.NoError(t, queuedTask.Insert())
		qRec := httptest.NewRecorder()
		qCtx, _ := gin.CreateTestContext(qRec)
		qCtx.Request = httptest.NewRequest(http.MethodGet, "/v1/images/tasks/img_queued_1", nil)
		qCtx.Params = gin.Params{{Key: "task_id", Value: "img_queued_1"}}
		qCtx.Set("id", 6)
		GetOpenAIImageTask(qCtx)
		require.Equal(t, http.StatusOK, qRec.Code)
		assert.Contains(t, qRec.Body.String(), `"status":"queued"`)

		failedTask := &model.Task{
			TaskID:     "img_failed_1",
			Platform:   constant.TaskPlatformOpenAIImage,
			UserId:     6,
			Status:     model.TaskStatusFailure,
			Progress:   "100%",
			FailReason: "upstream rate limit exceeded",
		}
		require.NoError(t, failedTask.Insert())
		fRec := httptest.NewRecorder()
		fCtx, _ := gin.CreateTestContext(fRec)
		fCtx.Request = httptest.NewRequest(http.MethodGet, "/v1/images/tasks/img_failed_1", nil)
		fCtx.Params = gin.Params{{Key: "task_id", Value: "img_failed_1"}}
		fCtx.Set("id", 6)
		GetOpenAIImageTask(fCtx)
		require.Equal(t, http.StatusOK, fRec.Code)
		assert.Contains(t, fRec.Body.String(), `"status":"failed"`)
		assert.Contains(t, fRec.Body.String(), "upstream rate limit exceeded")
	})
}
