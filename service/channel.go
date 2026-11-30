package service

import (
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/operation_setting"
)

type channelNotifyCooldownKey struct {
	db        any
	channelId int
}

var (
	channelNotifyCooldownMu sync.Mutex
	channelNotifyLastSent   = make(map[channelNotifyCooldownKey]time.Time)
	channelNotifyNow        = time.Now
)

var criticalChannelDisableKeywords = []string{
	strings.ToLower(model.ChannelStatusReasonAllKeysDisabled),
	"all_keys_disabled",
	strings.ToLower(model.ChannelStatusReasonPluginNeedsLogin),
	strings.ToLower(model.ChannelStatusReasonPluginLoginRequired),
	"plugin_needs_login",
	"insufficient balance",
	"invalid_api_key",
	"invalid api key",
	"unauthorized",
	"authentication",
	"forbidden",
	"permission",
	"account_deactivated",
	"account_disabled",
	"billing",
	"quota",
	"balance",
	"credit",
	"revoked",
	"expired",
	"suspended",
	"banned",
	"status code: 401",
	"status code: 403",
	"http 401",
	"http 403",
	"code 401",
	"code 403",
	"(401)",
	"(403)",
}

func ResetChannelNotifyCooldownForTest() {
	channelNotifyCooldownMu.Lock()
	defer channelNotifyCooldownMu.Unlock()
	channelNotifyLastSent = make(map[channelNotifyCooldownKey]time.Time)
}

func consumeChannelNotifyCooldown(channelId int, cooldownMinutes int) bool {
	if channelId <= 0 || cooldownMinutes <= 0 {
		return true
	}
	now := channelNotifyNow()
	window := time.Duration(cooldownMinutes) * time.Minute
	key := channelNotifyCooldownKey{db: model.DB, channelId: channelId}

	channelNotifyCooldownMu.Lock()
	defer channelNotifyCooldownMu.Unlock()

	if lastSent, ok := channelNotifyLastSent[key]; ok {
		elapsed := now.Sub(lastSent)
		if elapsed >= 0 && elapsed < window {
			return false
		}
	}
	channelNotifyLastSent[key] = now
	return true
}

func isCriticalChannelDisableReason(reason string) bool {
	lowerReason := strings.ToLower(strings.TrimSpace(reason))
	if lowerReason == "" {
		return false
	}
	for _, keyword := range criticalChannelDisableKeywords {
		if keyword != "" && strings.Contains(lowerReason, keyword) {
			return true
		}
	}
	matched, _ := AcSearch(lowerReason, operation_setting.AutomaticDisableKeywords, true)
	return matched
}

func shouldNotifyChannelDisabled(channel *model.Channel, reason string) bool {
	monitorSetting := operation_setting.GetMonitorSetting()
	if !monitorSetting.ChannelNotifyOnlyCritical {
		return true
	}
	if isCriticalChannelDisableReason(reason) {
		return true
	}
	if channel != nil && channel.ChannelInfo.IsMultiKey && channel.Status == common.ChannelStatusAutoDisabled {
		if storedReason, ok := channel.GetOtherInfo()["status_reason"].(string); ok && isCriticalChannelDisableReason(storedReason) {
			return true
		}
	}
	if channel != nil {
		uncovered := model.FindGroupModelsWithoutEnabledChannel(channel.GetGroups(), channel.GetModels(), channel.Id, 1)
		if len(uncovered) > 0 {
			return true
		}
	}
	return false
}

func formatNotifyType(channelId int, status int) string {
	return fmt.Sprintf("%s_%d_%d", dto.NotifyTypeChannelUpdate, channelId, status)
}

func shouldCloseActiveWebSocketsAfterDisable(channelId int) (bool, *model.Channel) {
	channel, err := model.GetChannelById(channelId, true)
	if err != nil {
		common.SysLog(common.LogText("failed to check channel status before closing active websockets: channel_id=%d, error=%v", channelId, err))
		return true, nil
	}
	return channel.Status != common.ChannelStatusEnabled, channel
}

// disable & notify
func DisableChannel(channelError types.ChannelError, reason string) {
	common.SysLog(common.LogText("channel %q (#%d) failed, disabling it, reason: %s", channelError.ChannelName, channelError.ChannelId, common.LocalLogPreview(reason)))

	// 检查是否启用自动禁用功能
	if !channelError.AutoBan {
		common.SysLog(common.LogText("channel %q (#%d) has automatic disabling turned off, skipping", channelError.ChannelName, channelError.ChannelId))
		return
	}

	resetKey := ""
	if channelError.IsMultiKey {
		resetKey = channelError.UsingKey
	}
	ResetChannelFailureCount(channelError.ChannelId, resetKey)

	success := model.UpdateChannelStatus(channelError.ChannelId, channelError.UsingKey, common.ChannelStatusAutoDisabled, reason)
	if success {
		closeWebSockets, channel := shouldCloseActiveWebSocketsAfterDisable(channelError.ChannelId)
		if closeWebSockets {
			CloseActiveWebSocketsForChannel(channelError.ChannelId, ChannelDisabledCloseReason)
		}
		if channelError.IsMultiKey && channel != nil && channel.Status == common.ChannelStatusEnabled && reason != model.ChannelStatusReasonPluginNeedsLogin {
			common.SysLog(common.LogText("channel %q (#%d) single key disabled while channel remains enabled, skipping disabled notification", channelError.ChannelName, channelError.ChannelId))
		} else if !shouldNotifyChannelDisabled(channel, reason) {
			common.SysLog(common.LogText("channel %q (#%d) disabled transiently with active backup channels, skipping disabled notification", channelError.ChannelName, channelError.ChannelId))
		} else if monitorSetting := operation_setting.GetMonitorSetting(); monitorSetting.ChannelNotifyGraceMinutes > 0 {
			common.SysLog(common.LogText("channel %q (#%d) disabled notification deferred to digest (%d min grace)", channelError.ChannelName, channelError.ChannelId, monitorSetting.ChannelNotifyGraceMinutes))
		} else if !consumeChannelNotifyCooldown(channelError.ChannelId, operation_setting.GetMonitorSetting().ChannelNotifyCooldownMinutes) {
			common.SysLog(common.LogText("channel %q (#%d) disabled notification suppressed by cooldown", channelError.ChannelName, channelError.ChannelId))
		} else {
			item := ChannelAlertDigestItem{
				ChannelID:   channelError.ChannelId,
				ChannelName: channelError.ChannelName,
				Reason:      reason,
				DisabledAt:  channelNotifyNow().Unix(),
			}
			if channel != nil {
				item.Groups = channel.GetGroups()
				item.UncoveredModels = model.FindGroupModelsWithoutEnabledChannel(channel.GetGroups(), channel.GetModels(), channel.Id, 4)
			}
			NotifyChannelWatchersRich(formatNotifyType(channelError.ChannelId, common.ChannelStatusAutoDisabled), func(lang string) (string, string, string) {
				return RenderChannelDisabledEmail(lang, item, channelNotifyNow())
			})
		}
		if common.IsMasterNode && channel != nil {
			scheduledPlugins.disabled(channel, channelError.UsingKey, time.Now())
		}
	}
}

func EnableChannel(channelId int, usingKey string, channelName string) {
	ResetChannelFailureCount(channelId, usingKey)
	ClearChannelPendingDisable(channelId)
	success := model.UpdateChannelStatus(channelId, usingKey, common.ChannelStatusEnabled, "")
	if success {
		monitorSetting := operation_setting.GetMonitorSetting()
		if !monitorSetting.ChannelNotifyOnEnable {
			common.SysLog(common.LogText("channel %q (#%d) re-enabled, skipping recovery notification", channelName, channelId))
			return
		}
		if !consumeChannelNotifyCooldown(channelId, monitorSetting.ChannelNotifyCooldownMinutes) {
			common.SysLog(common.LogText("channel %q (#%d) recovery notification suppressed by cooldown", channelName, channelId))
			return
		}
		NotifyChannelWatchersRich(formatNotifyType(channelId, common.ChannelStatusEnabled), func(lang string) (string, string, string) {
			return RenderChannelEnabledEmail(lang, channelName, channelId, channelNotifyNow())
		})
	}
}

func ShouldDisableChannel(err *types.NewAPIError) bool {
	if !common.AutomaticDisableChannelEnabled {
		return false
	}
	if err == nil {
		return false
	}
	// Channel key and config errors fail for every request, so they disable.
	// Errors new-api raised itself never do: the request may not have reached
	// the upstream, and their message can carry client input that would
	// otherwise match a disable keyword.
	switch RelayErrorSource(err) {
	case "channel":
		return true
	case "local":
		return false
	}
	if types.IsSkipRetryError(err) {
		return false
	}
	if operation_setting.ShouldDisableByStatusCode(err.StatusCode) {
		return true
	}

	lowerMessage := strings.ToLower(err.Error())
	search, _ := AcSearch(lowerMessage, operation_setting.AutomaticDisableKeywords, true)
	return search
}

func ShouldEnableChannel(newAPIError *types.NewAPIError, status int) bool {
	if !common.AutomaticEnableChannelEnabled {
		return false
	}
	if newAPIError != nil {
		return false
	}
	if status != common.ChannelStatusAutoDisabled {
		return false
	}
	return true
}
