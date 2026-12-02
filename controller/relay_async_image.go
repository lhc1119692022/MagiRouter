package controller

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	channelrouting "github.com/QuantumNous/new-api/pkg/channel_routing"
	perfmetrics "github.com/QuantumNous/new-api/pkg/perf_metrics"
	"github.com/QuantumNous/new-api/relay"
	relaychannel "github.com/QuantumNous/new-api/relay/channel"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relay/requestplugin"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/bytedance/gopkg/util/gopool"
	"github.com/gin-gonic/gin"
)

const (
	asyncImageTaskTimeout      = 10 * time.Minute
	asyncImageDownloadTimeout  = 30 * time.Second
	maxAsyncImageDownloadBytes = 32 << 20
)

type asyncImageRequestSnapshot struct {
	method  string
	rawURL  string
	headers http.Header
	body    []byte
	keys    map[string]any
}

// IsAsyncImageRequest reports whether the caller opted into asynchronous OpenAI
// Images execution via query (?async=true / ?async=1) or header (X-Async: true).
func IsAsyncImageRequest(c *gin.Context) bool {
	if c == nil || c.Request == nil {
		return false
	}
	if isTruthyAsyncFlag(c.Query("async")) {
		return true
	}
	return isTruthyAsyncFlag(c.GetHeader("X-Async"))
}

func isTruthyAsyncFlag(raw string) bool {
	trimmed := strings.ToLower(strings.TrimSpace(raw))
	return trimmed == "true" || trimmed == "1"
}

func serveOpenAIImageTaskArtifact(c *gin.Context, task *model.Task, artifactKey string) {
	result, err := service.ParseOpenAIImageTaskResult(task)
	if err != nil {
		writeTaskArtifactProjectionError(c, err)
		return
	}
	if result == nil {
		writeTaskArtifactError(c, http.StatusNotFound, "artifact_not_found", "Task or artifact not found")
		return
	}
	for _, img := range result.Images {
		if img.Key != artifactKey {
			continue
		}
		if img.LocalFile != "" {
			if serveErr := service.ServeLocalImageArtifact(c, img.LocalFile, img.MimeType); serveErr != nil {
				if os.IsNotExist(serveErr) {
					writeTaskArtifactError(c, http.StatusNotFound, "artifact_not_found", "Task or artifact not found")
					return
				}
				writeTaskArtifactError(c, http.StatusInternalServerError, "artifact_internal_error", "Failed to read artifact content")
			}
			return
		}
		if img.URL != "" {
			descriptor := &relaychannel.TaskContentRequest{
				URL:            img.URL,
				Method:         c.Request.Method,
				Credentialless: true,
			}
			if proxyErr := proxyTaskMedia(c, task, descriptor); proxyErr != nil {
				writeTaskMediaProxyError(c, proxyErr)
			}
			return
		}
	}
	writeTaskArtifactError(c, http.StatusNotFound, "artifact_not_found", "Task or artifact not found")
}

func snapshotAsyncImageRequest(c *gin.Context, body []byte) asyncImageRequestSnapshot {
	copiedBody := make([]byte, len(body))
	copy(copiedBody, body)

	copiedKeys := make(map[string]any, len(c.Keys))
	for key, value := range c.Keys {
		switch key {
		case common.KeyBodyStorage, "event_stream_headers_set", "request_policy_state",
			string(constant.ContextKeyFileSourcesToCleanup), string(constant.ContextKeyConsumeLog),
			string(constant.ContextKeyClientDisconnected), string(constant.ContextKeyClientDisconnectErr),
			string(constant.ContextKeyRecoveredTaskId), string(constant.ContextKeyAsyncImageTaskId):
			continue
		}
		copiedKeys[key] = value
	}

	return asyncImageRequestSnapshot{
		method:  c.Request.Method,
		rawURL:  c.Request.URL.RequestURI(),
		headers: c.Request.Header.Clone(),
		body:    copiedBody,
		keys:    copiedKeys,
	}
}

func newAsyncImageBackgroundContext(parent context.Context, snap asyncImageRequestSnapshot, taskID string) (*gin.Context, *httptest.ResponseRecorder) {
	recorder := httptest.NewRecorder()
	bgCtx, _ := gin.CreateTestContext(recorder)
	req := httptest.NewRequest(snap.method, snap.rawURL, bytes.NewReader(snap.body)).WithContext(parent)
	req.Header = snap.headers.Clone()
	bgCtx.Request = req
	bgCtx.Keys = make(map[string]any, len(snap.keys)+2)
	maps.Copy(bgCtx.Keys, snap.keys)
	common.SetContextKey(bgCtx, constant.ContextKeyAsyncImageTaskId, taskID)
	return bgCtx, recorder
}

// RelayAsyncImage accepts an OpenAI Images request asynchronously, reserves
// billing upfront, persists a queued task row, runs the upstream relay in the
// background, and immediately returns a task handle compatible with
// GET /v1/images/tasks/:task_id.
func RelayAsyncImage(c *gin.Context) {
	requestId := c.GetString(common.RequestIdKey)
	var (
		newAPIError *types.NewAPIError
		relayInfo   *relaycommon.RelayInfo
		handedOff   bool
	)

	defer func() {
		if newAPIError != nil {
			if !handedOff && relayInfo != nil {
				newAPIError = relay.RefundFailedRequestBilling(c, relayInfo, newAPIError)
			}
			logger.LogError(c, common.LogText("async image submit error: %s", common.LocalLogPreview(newAPIError.Error())))
			upstreamURLs := common.UpstreamAddresses(c)
			c.Header("Content-Type", "application/json; charset=utf-8")
			c.JSON(newAPIError.StatusCode, gin.H{
				"error": service.SanitizeClientOpenAIError(newAPIError, requestId, upstreamURLs...),
			})
		}
	}()

	ingressSteps, ingressRecord, ingressErr := requestplugin.Ingress(c, types.RelayFormatOpenAIImage)
	if ingressErr != nil {
		ingress := &relaycommon.RelayInfo{}
		ingress.SetRequestPluginIngress(ingressSteps, ingressRecord)
		service.RecordRelayErrorLog(c, 0, ingressErr, ingress)
		newAPIError = ingressErr
		return
	}

	request, err := helper.GetAndValidateRequest(c, types.RelayFormatOpenAIImage)
	if err != nil {
		if common.IsRequestBodyTooLargeError(err) || errors.Is(err, common.ErrRequestBodyTooLarge) {
			newAPIError = types.NewErrorWithStatusCode(err, types.ErrorCodeReadRequestBodyFailed, http.StatusRequestEntityTooLarge, types.ErrOptionWithSkipRetry())
		} else {
			newAPIError = types.NewError(err, types.ErrorCodeInvalidRequest, types.ErrOptionWithStatusCode(http.StatusBadRequest), types.ErrOptionWithSkipRetry())
		}
		return
	}

	imageReq, ok := request.(*dto.ImageRequest)
	if !ok {
		newAPIError = types.NewErrorWithStatusCode(errors.New("invalid image request"), types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
		return
	}
	imageReq.Stream = nil

	imageCount, err := imageReq.ImageCount(false)
	if err != nil {
		newAPIError = types.NewErrorWithStatusCode(err, types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
		return
	}

	relayInfo, err = relaycommon.GenRelayInfo(c, types.RelayFormatOpenAIImage, imageReq, nil)
	if err != nil {
		newAPIError = types.NewError(err, types.ErrorCodeGenRelayInfoFailed, types.ErrOptionWithSkipRetry())
		return
	}
	relayInfo.IsStream = false
	relayInfo.ForcePreConsume = true
	relayInfo.SetRequestPluginIngress(ingressSteps, ingressRecord)

	if newAPIError = relay.PrepareRequestBilling(c, relayInfo); newAPIError != nil {
		return
	}
	if newAPIError = service.PrepareImageBillingForRequest(c, relayInfo, imageCount); newAPIError != nil {
		return
	}

	bodyStorage, bodyErr := common.GetBodyStorage(c)
	if bodyErr != nil {
		if common.IsRequestBodyTooLargeError(bodyErr) || errors.Is(bodyErr, common.ErrRequestBodyTooLarge) {
			newAPIError = types.NewErrorWithStatusCode(bodyErr, types.ErrorCodeReadRequestBodyFailed, http.StatusRequestEntityTooLarge, types.ErrOptionWithSkipRetry())
		} else {
			newAPIError = types.NewErrorWithStatusCode(bodyErr, types.ErrorCodeReadRequestBodyFailed, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
		}
		return
	}
	rawBody, readErr := bodyStorage.Bytes()
	if readErr != nil {
		newAPIError = types.NewErrorWithStatusCode(readErr, types.ErrorCodeReadRequestBodyFailed, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
		return
	}

	action := constant.TaskActionImageGeneration
	if relayInfo.RelayMode == relayconstant.RelayModeImagesEdits {
		action = constant.TaskActionImageEdit
	}
	taskID := "img_" + strings.ReplaceAll(common.GetUUID(), "-", "")
	nowUnix := time.Now().Unix()

	task := &model.Task{
		TaskID:     taskID,
		Platform:   constant.TaskPlatformOpenAIImage,
		UserId:     relayInfo.UserId,
		Group:      relayInfo.UsingGroup,
		ChannelId:  c.GetInt("channel_id"),
		Quota:      relayInfo.FinalPreConsumedQuota,
		Action:     action,
		Status:     model.TaskStatusQueued,
		Progress:   "0%",
		SubmitTime: nowUnix,
		Properties: model.Properties{
			OriginModelName: relayInfo.OriginModelName,
		},
		PrivateData: model.TaskPrivateData{
			Execution:      service.TaskExecutionSnapshotFromContext(c),
			BillingSource:  relayInfo.BillingSource,
			SubscriptionId: relayInfo.SubscriptionId,
			TokenId:        relayInfo.TokenId,
			NodeName:       common.NodeName,
			BillingContext: &model.TaskBillingContext{
				ModelPrice:      relayInfo.PriceData.ModelPrice,
				GroupRatio:      relayInfo.PriceData.GroupRatioInfo.GroupRatio,
				ModelRatio:      relayInfo.PriceData.ModelRatio,
				OtherRatios:     relayInfo.PriceData.OtherRatios(),
				OriginModelName: relayInfo.OriginModelName,
				PerCallBilling:  relayInfo.PriceData.UsePrice,
				TieredSnapshot:  relayInfo.TieredBillingSnapshot,
			},
		},
	}

	if insertErr := task.InsertWithContext(c.Request.Context()); insertErr != nil {
		newAPIError = types.NewErrorWithStatusCode(errors.New("failed to persist async image task"), types.ErrorCodeUpdateDataError, http.StatusInternalServerError, types.ErrOptionWithSkipRetry())
		return
	}

	snapshot := snapshotAsyncImageRequest(c, rawBody)
	handedOff = true

	gopool.Go(func() {
		executeAsyncOpenAIImageTask(task, relayInfo, snapshot)
	})

	c.JSON(http.StatusOK, gin.H{
		"id":         task.TaskID,
		"task_id":    task.TaskID,
		"status":     "queued",
		"model":      relayInfo.OriginModelName,
		"created_at": nowUnix,
	})
}

func executeAsyncOpenAIImageTask(task *model.Task, relayInfo *relaycommon.RelayInfo, snap asyncImageRequestSnapshot) {
	ctx, cancel := context.WithTimeout(context.Background(), asyncImageTaskTimeout)
	defer cancel()

	bgCtx, recorder := newAsyncImageBackgroundContext(ctx, snap, task.TaskID)
	defer common.CleanupBodyStorage(bgCtx)

	task.Status = model.TaskStatusInProgress
	task.Progress = "10%"
	task.StartTime = time.Now().Unix()
	if updated, err := task.UpdateWithStatus(model.TaskStatusQueued); err != nil || !updated {
		return
	}

	var attemptErr *types.NewAPIError
	defer func() {
		if recovered := recover(); recovered != nil {
			attemptErr = types.NewError(fmt.Errorf("async image relay panic: %v", recovered), types.ErrorCodeBadResponse, types.ErrOptionWithSkipRetry())
			failAsyncOpenAIImageTask(bgCtx, task, relayInfo, attemptErr)
		}
	}()

	retryParam := &service.RetryParam{
		Ctx:         bgCtx,
		TokenGroup:  relayInfo.TokenGroup,
		ModelName:   relayInfo.OriginModelName,
		RequestPath: bgCtx.Request.URL.Path,
		Retry:       common.GetPointer(0),
	}
	relayInfo.RetryIndex = 0
	relayInfo.LastError = nil

	for ; retryParam.GetRetry() <= common.RetryTimes; retryParam.IncreaseRetry() {
		recorder.Body.Reset()
		recorder.Code = http.StatusOK
		for headerKey := range recorder.Header() {
			delete(recorder.Header(), headerKey)
		}
		if retryParam.GetRetry() > 0 {
			relayInfo.ResetAttemptTiming()
		}
		relayInfo.RetryIndex = retryParam.GetRetry()

		channel, channelErr := getChannel(bgCtx, relayInfo, retryParam)
		if channelErr != nil {
			attemptErr = channelErr
			break
		}
		service.AppendUsedChannel(bgCtx, channel.Id)
		if billingErr := relay.PrepareBillingForSelectedGroup(bgCtx, relayInfo); billingErr != nil {
			attemptErr = billingErr
			break
		}

		bodyStorage, bodyErr := common.GetBodyStorage(bgCtx)
		if bodyErr != nil {
			attemptErr = types.NewErrorWithStatusCode(bodyErr, types.ErrorCodeReadRequestBodyFailed, http.StatusInternalServerError, types.ErrOptionWithSkipRetry())
			break
		}
		bgCtx.Request.Body = io.NopCloser(bodyStorage)
		bgCtx.Request.MultipartForm = nil

		attemptStart := relayInfo.EffectiveAttemptStartTime()
		func() {
			releaseInFlight := channelrouting.AcquireInFlight(channel.Id)
			defer releaseInFlight()
			attemptErr = relay.ImageHelper(bgCtx, relayInfo)
		}()

		ignore, okOutcome, isTimeout := service.ClassifyChannelAttemptWithStream(bgCtx, attemptErr, nil)
		if !ignore {
			var latencyMs int64
			if !attemptStart.IsZero() {
				latencyMs = max(int64(0), time.Since(attemptStart).Milliseconds())
			}
			peerMedianMs := channelrouting.PeerMedianTtftMs(model.GetChannelPeerIDs(relayInfo.UsingGroup, relayInfo.OriginModelName))
			channelrouting.RecordAttempt(channel.Id, channelrouting.AttemptSample{
				LatencyMs:           latencyMs,
				Success:             okOutcome,
				IsTimeout:           isTimeout,
				PeerMedianMs:        peerMedianMs,
				SkipLatencyDemotion: true,
			})
		}

		if attemptErr == nil {
			service.MarkRequestPolicySuccess(bgCtx, nil)
			perfmetrics.RecordRelayResult(bgCtx.Request.Context(), relayInfo, nil)

			result, extractErr := service.ExtractOpenAIImageArtifacts(task.TaskID, recorder.Body.Bytes())
			if extractErr != nil || result == nil || len(result.Images) == 0 {
				failMsg := "upstream returned no image data"
				if extractErr != nil {
					failMsg = extractErr.Error()
				}
				task.Status = model.TaskStatusFailure
				task.Progress = "100%"
				task.FinishTime = time.Now().Unix()
				task.FailReason = failMsg
				_, _ = task.UpdateWithStatus(model.TaskStatusInProgress)
				return
			}

			task.ChannelId = relayInfo.ChannelId
			task.Properties.UpstreamModelName = relayInfo.UpstreamModelName
			if consumeLog, ok := common.GetContextKeyType[*model.RecordConsumeLogParams](bgCtx, constant.ContextKeyConsumeLog); ok && consumeLog != nil {
				task.Quota = consumeLog.Quota
			}
			persistOpenAIImageTaskArtifacts(bgCtx.Request.Context(), task, result)
			task.SetData(result)
			task.Status = model.TaskStatusSuccess
			task.Progress = "100%"
			task.FinishTime = time.Now().Unix()
			_, _ = task.UpdateWithStatus(model.TaskStatusInProgress)
			return
		}

		attemptErr = service.NormalizeViolationFeeError(attemptErr)
		relayInfo.LastError = attemptErr
		decision := service.DecideRelayRetry(bgCtx, attemptErr, common.RetryTimes-retryParam.GetRetry())
		service.RecordPolicyFailure(bgCtx, channel.Id, attemptErr, decision)
		channelErrSnapshot := *types.NewChannelError(channel.Id, channel.Type, channel.Name, channel.ChannelInfo.IsMultiKey, common.GetContextKeyString(bgCtx, constant.ContextKeyChannelKey), channel.GetAutoBan())
		if decision.Action == "retry" {
			service.ClearCurrentChannelAffinityCache(bgCtx)
			service.HandleChannelError(bgCtx, channelErrSnapshot, attemptErr)
			continue
		}
		disabled := processChannelErrorAndReportDisable(bgCtx, channelErrSnapshot, attemptErr, relayInfo)
		if service.ShouldEvictChannelAffinityOnFailure(bgCtx, attemptErr, disabled) {
			service.ClearCurrentChannelAffinityCache(bgCtx)
		}
		break
	}

	failAsyncOpenAIImageTask(bgCtx, task, relayInfo, attemptErr)
}

func failAsyncOpenAIImageTask(bgCtx *gin.Context, task *model.Task, relayInfo *relaycommon.RelayInfo, apiErr *types.NewAPIError) {
	if apiErr == nil {
		apiErr = types.NewErrorWithStatusCode(errors.New("async image generation failed"), types.ErrorCodeBadResponse, http.StatusInternalServerError, types.ErrOptionWithSkipRetry())
	}
	perfmetrics.RecordRelayResult(bgCtx.Request.Context(), relayInfo, apiErr)
	service.RecordRequestPolicyTermination(bgCtx, apiErr)
	apiErr = relay.RefundFailedRequestBilling(bgCtx, relayInfo, apiErr)

	sanitized := service.SanitizeClientOpenAIError(apiErr, bgCtx.GetString(common.RequestIdKey), common.UpstreamAddresses(bgCtx)...)
	task.Status = model.TaskStatusFailure
	task.Progress = "100%"
	task.FinishTime = time.Now().Unix()
	task.FailReason = sanitized.Message
	_, _ = task.UpdateWithStatus(model.TaskStatusInProgress)
}

func openAIImageTaskPublicStatus(status model.TaskStatus) string {
	switch status {
	case model.TaskStatusNotStart, model.TaskStatusQueued, model.TaskStatusSubmitted:
		return "queued"
	case model.TaskStatusInProgress:
		return "in_progress"
	case model.TaskStatusSuccess:
		return "completed"
	case model.TaskStatusFailure:
		return "failed"
	default:
		return "unknown"
	}
}

func buildOpenAIImageArtifactURL(taskID, artifactKey string) (string, error) {
	if absoluteURL, err := service.BuildTaskArtifactContentURL(taskID, artifactKey); err == nil {
		return absoluteURL, nil
	}
	access, err := service.IssueTaskArtifactAccess(taskID, artifactKey)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("/v1/tasks/%s/artifacts/%s/content?%s=%s",
		url.PathEscape(taskID),
		url.PathEscape(artifactKey),
		service.TaskArtifactAccessQueryParameter,
		url.QueryEscape(access),
	), nil
}

func downloadOpenAIImageAsBase64(ctx context.Context, rawURL string) (string, error) {
	if err := service.ValidateSSRFProtectedFetchURL(rawURL); err != nil {
		return "", err
	}
	fetchCtx, cancel := context.WithTimeout(ctx, asyncImageDownloadTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(fetchCtx, http.MethodGet, rawURL, nil)
	if err != nil {
		return "", err
	}
	resp, err := service.GetHttpClient().Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return "", fmt.Errorf("upstream image download returned HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxAsyncImageDownloadBytes+1))
	if err != nil {
		return "", err
	}
	if len(data) > maxAsyncImageDownloadBytes {
		return "", errors.New("image exceeds maximum size")
	}
	return base64.StdEncoding.EncodeToString(data), nil
}

// GetOpenAIImageTask returns the status and completed image payload for an
// asynchronous or disconnect-recovered OpenAI Images task.
func GetOpenAIImageTask(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	task, exists, err := model.GetByTaskId(c.GetInt("id"), c.Param("task_id"))
	if err != nil {
		videoProxyError(c, http.StatusInternalServerError, "server_error", "Failed to query image task")
		return
	}
	if !exists || task == nil || task.Platform != constant.TaskPlatformOpenAIImage || !task.ResultRetrievable() {
		videoProxyError(c, http.StatusNotFound, "invalid_request_error", "Image task not found")
		return
	}

	createdAt := task.CreatedAt
	if createdAt == 0 {
		createdAt = task.SubmitTime
	}
	publicStatus := openAIImageTaskPublicStatus(task.Status)
	response := gin.H{
		"id":         task.TaskID,
		"task_id":    task.TaskID,
		"status":     publicStatus,
		"progress":   task.Progress,
		"model":      task.Properties.OriginModelName,
		"created_at": createdAt,
	}
	if task.FinishTime > 0 {
		response["finished_at"] = task.FinishTime
	}

	switch task.Status {
	case model.TaskStatusFailure:
		message := strings.TrimSpace(task.FailReason)
		if message == "" {
			message = "Image generation failed"
		}
		response["error"] = gin.H{"message": message}
	case model.TaskStatusSuccess:
		result, parseErr := service.ParseOpenAIImageTaskResult(task)
		if parseErr != nil || result == nil || len(result.Images) == 0 {
			videoProxyError(c, http.StatusInternalServerError, "server_error", "Image task result is unavailable")
			return
		}
		wantsB64 := strings.EqualFold(strings.TrimSpace(c.Query("response_format")), "b64_json")
		artifactStore := service.GetTaskArtifactStore()
		items := make([]gin.H, 0, len(result.Images))
		for _, img := range result.Images {
			entry := gin.H{}
			if img.RevisedPrompt != "" {
				entry["revised_prompt"] = img.RevisedPrompt
			}
			storedRef, _ := artifactStore.Resolve(task, img.Key)
			if wantsB64 {
				var encoded string
				if storedRef != nil {
					raw, _, readErr := service.ReadStoredTaskArtifactBytes(c.Request.Context(), storedRef, maxAsyncImageDownloadBytes)
					if readErr == nil {
						encoded = base64.StdEncoding.EncodeToString(raw)
					}
				}
				if encoded == "" && img.LocalFile != "" {
					raw, readErr := service.ReadLocalImageArtifact(img.LocalFile)
					if readErr != nil {
						videoProxyError(c, http.StatusGone, "artifact_expired", "Image artifact is no longer available")
						return
					}
					encoded = base64.StdEncoding.EncodeToString(raw)
				} else if encoded == "" && img.URL != "" {
					downloaded, dlErr := downloadOpenAIImageAsBase64(c.Request.Context(), img.URL)
					if dlErr != nil {
						videoProxyError(c, http.StatusBadGateway, "upstream_error", "Failed to fetch generated image")
						return
					}
					encoded = downloaded
				}
				entry["b64_json"] = encoded
			} else {
				var contentURL string
				if storedRef != nil && strings.TrimSpace(storedRef.PublicURL) != "" {
					contentURL = storedRef.PublicURL
				} else {
					var urlErr error
					contentURL, urlErr = buildOpenAIImageArtifactURL(task.TaskID, img.Key)
					if urlErr != nil {
						videoProxyError(c, http.StatusInternalServerError, "server_error", "Failed to build image artifact URL")
						return
					}
				}
				entry["url"] = contentURL
			}
			items = append(items, entry)
		}
		response["created"] = result.Created
		response["data"] = items
	}

	c.JSON(http.StatusOK, response)
}
