package service

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	channelrouting "github.com/QuantumNous/new-api/pkg/channel_routing"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
)

const channelFailureStaleWindow = 6 * time.Hour
const channelFailurePruneThreshold = 256
const channelPendingDisableTTL = 30 * time.Second

type channelFailureState struct {
	count    int
	lastFail time.Time
}

var (
	channelFailureMu         sync.Mutex
	channelFailureStates     = make(map[int]map[string]channelFailureState)
	channelFailureActiveIDs  sync.Map
	channelPendingDisableEnd = make(map[int]time.Time)
	channelCircuitNow        = time.Now
)

func normalizeChannelFailureUsingKey(isMultiKey bool, usingKey string) string {
	if !isMultiKey {
		return ""
	}
	return usingKey
}

func pruneStaleChannelFailuresLocked(now time.Time) {
	for chID, keyStates := range channelFailureStates {
		for keyName, entry := range keyStates {
			if !entry.lastFail.IsZero() && now.Sub(entry.lastFail) > channelFailureStaleWindow {
				delete(keyStates, keyName)
			}
		}
		if len(keyStates) == 0 {
			delete(channelFailureStates, chID)
			channelFailureActiveIDs.Delete(chID)
		}
	}
}

func isClientRequestCanceled(c *gin.Context, err *types.NewAPIError) bool {
	if c != nil && c.Request != nil && errors.Is(c.Request.Context().Err(), context.Canceled) {
		return true
	}
	if err == nil {
		return false
	}
	if c != nil && c.Request != nil && c.Request.Context().Err() == nil && RelayErrorSource(err) == "upstream" {
		return false
	}
	return isContextCanceledError(err)
}

func isContextCanceledError(err *types.NewAPIError) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, context.Canceled) {
		return true
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "context canceled") || strings.Contains(msg, "client disconnected")
}

// IsConsecutiveDisableEligibleError reports whether an error reflects an
// upstream/transport availability failure (5xx, timeout, dial/network error)
// that should count toward consecutive-failure auto-isolation. Client/local
// errors, non-retryable rejections, and 4xx validation/rate-limit errors are
// excluded.
func IsConsecutiveDisableEligibleError(err *types.NewAPIError) bool {
	return isConsecutiveDisableEligibleErrorForContext(nil, err)
}

func isConsecutiveDisableEligibleErrorForContext(c *gin.Context, err *types.NewAPIError) bool {
	if err == nil {
		return false
	}
	if types.IsSkipRetryError(err) || isClientRequestCanceled(c, err) {
		return false
	}
	switch RelayErrorSource(err) {
	case "transport":
		return true
	case "upstream":
		if err.StatusCode >= http.StatusInternalServerError && err.StatusCode <= 599 {
			return true
		}
		if err.StatusCode == http.StatusRequestTimeout {
			return true
		}
		return false
	default:
		return false
	}
}

// ClassifyChannelAttemptOutcome classifies one completed upstream attempt for
// per-channel runtime routing telemetry. Client cancellations and non-channel
// 4xx client validation rejections are ignored so they never penalize healthy
// channels.
func ClassifyChannelAttemptOutcome(c *gin.Context, err *types.NewAPIError) (ignore bool, success bool, isTimeout bool) {
	return ClassifyChannelAttemptWithStream(c, err, nil)
}

// ClassifyChannelAttemptWithStream extends ClassifyChannelAttemptOutcome with
// mid-stream outcome inspection when headers succeeded (err == nil) but the
// upstream SSE/WebSocket stream later dropped, timed out, or emitted a 5xx error.
func ClassifyChannelAttemptWithStream(c *gin.Context, err *types.NewAPIError, stream *relaycommon.StreamStatus) (ignore bool, success bool, isTimeout bool) {
	if err == nil {
		if stream == nil {
			if _, disconnected := GetClientDisconnectInfo(c); disconnected {
				return true, false, false
			}
			return false, true, false
		}
		if stream.EndReason == relaycommon.StreamEndReasonClientGone {
			return true, false, false
		}
		if failed, streamTimeout, _, _ := stream.UpstreamFailure(); failed {
			return false, false, streamTimeout
		}
		if !stream.IsNormalEnd() || stream.HasErrors() || stream.ResponseFailed() {
			outcome := stream.OutcomeSnapshot()
			if outcome.ErrorStatus >= http.StatusBadRequest && outcome.ErrorStatus < http.StatusInternalServerError {
				return true, false, false
			}
			return false, false, false
		}
		return false, true, false
	}
	if isClientRequestCanceled(c, err) {
		return true, false, false
	}
	if errors.Is(err, context.DeadlineExceeded) ||
		err.StatusCode == http.StatusRequestTimeout ||
		err.StatusCode == http.StatusGatewayTimeout ||
		err.StatusCode == 524 {
		return false, false, true
	}
	lowerMsg := strings.ToLower(err.Error())
	if strings.Contains(lowerMsg, "timeout") || strings.Contains(lowerMsg, "deadline exceeded") {
		return false, false, true
	}
	if isConsecutiveDisableEligibleErrorForContext(c, err) || err.StatusCode == http.StatusTooManyRequests || types.IsChannelError(err) || matchesChannelDisableRule(err) {
		return false, false, false
	}
	if err.StatusCode >= http.StatusBadRequest && err.StatusCode < http.StatusInternalServerError {
		return true, false, false
	}
	return false, false, false
}

// SyntheticStreamFailureError turns an upstream mid-stream failure into a
// synthetic retry-eligible NewAPIError so circuit breaking and affinity
// eviction treat mid-stream upstream outages consistently with pre-header 5xx.
func SyntheticStreamFailureError(stream *relaycommon.StreamStatus) *types.NewAPIError {
	if stream == nil {
		return nil
	}
	failed, isTimeout, statusCode, streamErr := stream.UpstreamFailure()
	if !failed || streamErr == nil {
		return nil
	}
	code := types.ErrorCodeDoRequestFailed
	if !isTimeout && statusCode >= http.StatusInternalServerError && stream.ResponseFailed() {
		code = types.ErrorCodeBadResponseStatusCode
	}
	if statusCode == 0 {
		statusCode = http.StatusBadGateway
	}
	return types.NewOpenAIError(streamErr, code, statusCode)
}

// IsAffinityEvictableError reports whether an error reflects an upstream or
// channel health failure where keeping the broken session-affinity binding
// would trap subsequent client reconnects on the failing channel.
func IsAffinityEvictableError(c *gin.Context, err *types.NewAPIError) bool {
	if err == nil || isClientRequestCanceled(c, err) {
		return false
	}
	return isConsecutiveDisableEligibleErrorForContext(c, err) || types.IsChannelError(err) || matchesChannelDisableRule(err)
}

// MarkChannelPendingDisable records that a channel has just been queued for
// asynchronous auto-disable so concurrent requests stop routing to it before
// the database update completes. Returns false if it was already marked.
func MarkChannelPendingDisable(channelID int) bool {
	if channelID <= 0 {
		return false
	}
	now := channelCircuitNow()
	channelFailureMu.Lock()
	if until, ok := channelPendingDisableEnd[channelID]; ok && now.Before(until) {
		channelFailureMu.Unlock()
		return false
	}
	channelPendingDisableEnd[channelID] = now.Add(channelPendingDisableTTL)
	channelFailureMu.Unlock()
	channelrouting.MarkPendingDisable(channelID, channelPendingDisableTTL)
	return true
}

func ClearChannelPendingDisable(channelID int) {
	if channelID <= 0 {
		return
	}
	channelFailureMu.Lock()
	delete(channelPendingDisableEnd, channelID)
	channelFailureMu.Unlock()
	channelrouting.ClearPendingDisable(channelID)
}

func IsChannelPendingDisable(channelID int) bool {
	if channelID <= 0 {
		return false
	}
	now := channelCircuitNow()
	channelFailureMu.Lock()
	defer channelFailureMu.Unlock()
	until, ok := channelPendingDisableEnd[channelID]
	if !ok {
		return false
	}
	if !now.Before(until) {
		delete(channelPendingDisableEnd, channelID)
		return false
	}
	return true
}

// HasChannelFailureCount reports whether the channel currently has any active
// non-stale consecutive failure count across its keys.
func HasChannelFailureCount(channelID int) bool {
	if channelID <= 0 {
		return false
	}
	if _, active := channelFailureActiveIDs.Load(channelID); !active {
		return false
	}
	now := channelCircuitNow()
	channelFailureMu.Lock()
	defer channelFailureMu.Unlock()
	keyStates, exists := channelFailureStates[channelID]
	if !exists {
		channelFailureActiveIDs.Delete(channelID)
		return false
	}
	for keyName, state := range keyStates {
		if !state.lastFail.IsZero() && now.Sub(state.lastFail) > channelFailureStaleWindow {
			delete(keyStates, keyName)
			continue
		}
		if state.count > 0 {
			return true
		}
	}
	if len(keyStates) == 0 {
		delete(channelFailureStates, channelID)
		channelFailureActiveIDs.Delete(channelID)
	}
	return false
}

func RecordChannelFailure(channelID int, isMultiKey bool, usingKey string) int {
	if channelID <= 0 {
		return 0
	}
	keyName := normalizeChannelFailureUsingKey(isMultiKey, usingKey)
	now := channelCircuitNow()

	channelFailureMu.Lock()
	defer channelFailureMu.Unlock()

	if len(channelFailureStates) > channelFailurePruneThreshold {
		pruneStaleChannelFailuresLocked(now)
	}
	keyStates := channelFailureStates[channelID]
	if keyStates == nil {
		keyStates = make(map[string]channelFailureState)
		channelFailureStates[channelID] = keyStates
	}
	state := keyStates[keyName]
	if state.count > 0 && !state.lastFail.IsZero() && now.Sub(state.lastFail) > channelFailureStaleWindow {
		state.count = 0
	}
	state.count++
	state.lastFail = now
	keyStates[keyName] = state
	channelFailureActiveIDs.Store(channelID, struct{}{})
	return state.count
}

func ResetChannelFailureCount(channelID int, usingKey string) {
	if channelID <= 0 {
		return
	}
	if _, active := channelFailureActiveIDs.Load(channelID); !active {
		return
	}
	channelFailureMu.Lock()
	defer channelFailureMu.Unlock()

	keyStates, exists := channelFailureStates[channelID]
	if !exists {
		channelFailureActiveIDs.Delete(channelID)
		return
	}
	if usingKey == "" {
		delete(channelFailureStates, channelID)
		channelFailureActiveIDs.Delete(channelID)
		return
	}
	delete(keyStates, usingKey)
	delete(keyStates, "")
	if len(keyStates) == 0 {
		delete(channelFailureStates, channelID)
		channelFailureActiveIDs.Delete(channelID)
	}
}

func GetChannelFailureCount(channelID int, isMultiKey bool, usingKey string) int {
	if channelID <= 0 {
		return 0
	}
	if _, active := channelFailureActiveIDs.Load(channelID); !active {
		return 0
	}
	keyName := normalizeChannelFailureUsingKey(isMultiKey, usingKey)
	now := channelCircuitNow()

	channelFailureMu.Lock()
	defer channelFailureMu.Unlock()

	keyStates, exists := channelFailureStates[channelID]
	if !exists {
		channelFailureActiveIDs.Delete(channelID)
		return 0
	}
	state, exists := keyStates[keyName]
	if !exists {
		return 0
	}
	if !state.lastFail.IsZero() && now.Sub(state.lastFail) > channelFailureStaleWindow {
		delete(keyStates, keyName)
		if len(keyStates) == 0 {
			delete(channelFailureStates, channelID)
			channelFailureActiveIDs.Delete(channelID)
		}
		return 0
	}
	return state.count
}

func ResetAllChannelFailureCountsForTest() {
	channelFailureMu.Lock()
	pendingIDs := make([]int, 0, len(channelPendingDisableEnd))
	for channelID := range channelPendingDisableEnd {
		pendingIDs = append(pendingIDs, channelID)
	}
	clear(channelFailureStates)
	clear(channelPendingDisableEnd)
	channelFailureActiveIDs.Range(func(key, _ any) bool {
		channelFailureActiveIDs.Delete(key)
		return true
	})
	channelFailureMu.Unlock()
	for _, channelID := range pendingIDs {
		channelrouting.ClearPendingDisable(channelID)
	}
}
