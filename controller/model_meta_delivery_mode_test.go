package controller

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestModelMetaControllerImageDeliveryMode(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db := modelManagementDB(t, "sqlite", ":memory:")

	t.Run("create normalizes valid mode and rejects invalid mode", func(t *testing.T) {
		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(http.MethodPost, "/api/models/", strings.NewReader(`{"model_name":"ctrl-img-1","status":1,"image_delivery_mode":"Stream"}`))
		c.Request.Header.Set("Content-Type", "application/json")
		CreateModelMeta(c)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		var resp struct {
			Success bool        `json:"success"`
			Data    model.Model `json:"data"`
		}
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &resp))
		assert.True(t, resp.Success)
		assert.Equal(t, model.ImageDeliveryModeStream, resp.Data.ImageDeliveryMode)

		badRec := httptest.NewRecorder()
		badC, _ := gin.CreateTestContext(badRec)
		badC.Request = httptest.NewRequest(http.MethodPost, "/api/models/", strings.NewReader(`{"model_name":"ctrl-img-bad","status":1,"image_delivery_mode":"bogus"}`))
		badC.Request.Header.Set("Content-Type", "application/json")
		CreateModelMeta(badC)
		var badResp struct {
			Success bool   `json:"success"`
			Message string `json:"message"`
		}
		require.NoError(t, json.Unmarshal(badRec.Body.Bytes(), &badResp))
		assert.False(t, badResp.Success)
		assert.Contains(t, badResp.Message, "invalid image delivery mode")
	})

	t.Run("update normalizes mode and batch update records audit payload", func(t *testing.T) {
		m := &model.Model{ModelName: "ctrl-img-2", Status: 1, SyncOfficial: 1, ImageDeliveryMode: model.ImageDeliveryModeSync}
		require.NoError(t, m.Insert())

		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		payload := `{"id":` + strings.TrimSpace(string(mustJSONInt(m.Id))) + `,"model_name":"ctrl-img-2","status":1,"sync_official":1,"image_delivery_mode":"ASYNC"}`
		c.Request = httptest.NewRequest(http.MethodPut, "/api/models/", strings.NewReader(payload))
		c.Request.Header.Set("Content-Type", "application/json")
		UpdateModelMeta(c)
		require.Equal(t, http.StatusOK, rec.Code)
		var stored model.Model
		require.NoError(t, db.First(&stored, m.Id).Error)
		assert.Equal(t, model.ImageDeliveryModeAsync, stored.ImageDeliveryMode)

		batchRec := httptest.NewRecorder()
		batchC, _ := gin.CreateTestContext(batchRec)
		batchBody := `{"model_ids":[` + string(mustJSONInt(m.Id)) + `],"image_delivery_mode":"auto"}`
		batchC.Request = httptest.NewRequest(http.MethodPut, "/api/models/batch", strings.NewReader(batchBody))
		batchC.Request.Header.Set("Content-Type", "application/json")
		BatchUpdateModelMeta(batchC)
		require.Equal(t, http.StatusOK, batchRec.Code)
		require.NoError(t, db.First(&stored, m.Id).Error)
		assert.Equal(t, model.ImageDeliveryModeAuto, stored.ImageDeliveryMode)

		var audits []model.AuditLog
		require.NoError(t, db.Where("action = ?", "model.update_batch").Find(&audits).Error)
		require.NotEmpty(t, audits)
		otherJSON, err := json.Marshal(audits[len(audits)-1].Other)
		require.NoError(t, err)
		assert.Contains(t, string(otherJSON), `"image_delivery_mode":"auto"`)
	})
}

func mustJSONInt(v int) []byte {
	b, _ := json.Marshal(v)
	return b
}
