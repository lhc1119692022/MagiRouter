package service

import (
	"context"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/operation_setting"
)

const (
	channelAlertDigestLastSentOptionKey = "channel_alert_digest.last_sent_at"
	channelOtherInfoAlertNotifiedAt     = "alert_notified_at"
)

type ChannelAlertDigestSummary struct {
	CheckedDisabled int `json:"checked_disabled"`
	PendingGrace    int `json:"pending_grace"`
	Eligible        int `json:"eligible"`
	Notified        int `json:"notified"`
	Suppressed      int `json:"suppressed"`
}

var (
	channelAlertDigestMu       sync.Mutex
	channelAlertDigestLastSent = make(map[any]time.Time)
)

func ResetChannelAlertDigestStateForTest() {
	channelAlertDigestMu.Lock()
	defer channelAlertDigestMu.Unlock()
	channelAlertDigestLastSent = make(map[any]time.Time)
}

func extractOtherInfoUnix(info map[string]any, key string) int64 {
	if info == nil {
		return 0
	}
	raw, ok := info[key]
	if !ok || raw == nil {
		return 0
	}
	switch v := raw.(type) {
	case int64:
		return v
	case int:
		return int64(v)
	case float64:
		return int64(v)
	case string:
		parsed, err := strconv.ParseInt(strings.TrimSpace(v), 10, 64)
		if err == nil {
			return parsed
		}
	}
	return 0
}

func readGlobalDigestLastSentAt() time.Time {
	channelAlertDigestMu.Lock()
	memLast := channelAlertDigestLastSent[model.DB]
	channelAlertDigestMu.Unlock()

	var dbLast time.Time
	if model.DB != nil {
		var opt model.Option
		if err := model.DB.Where("key = ?", channelAlertDigestLastSentOptionKey).First(&opt).Error; err == nil {
			if ts, parseErr := strconv.ParseInt(strings.TrimSpace(opt.Value), 10, 64); parseErr == nil && ts > 0 {
				dbLast = time.Unix(ts, 0)
			}
		}
	}
	if dbLast.After(memLast) {
		return dbLast
	}
	return memLast
}

func recordGlobalDigestLastSentAt(ts time.Time) {
	channelAlertDigestMu.Lock()
	channelAlertDigestLastSent[model.DB] = ts
	channelAlertDigestMu.Unlock()

	if model.DB == nil {
		return
	}
	val := strconv.FormatInt(ts.Unix(), 10)
	opt := model.Option{Key: channelAlertDigestLastSentOptionKey, Value: val}
	_ = model.DB.Save(&opt).Error
}

func markChannelsDigestNotified(channelIDs []int, now time.Time) {
	nowUnix := now.Unix()
	for _, channelID := range channelIDs {
		_, _ = model.UpdateChannelOtherInfo(channelID, func(ch *model.Channel) (map[string]any, error) {
			if ch.Status != common.ChannelStatusAutoDisabled {
				return nil, nil
			}
			info := ch.GetOtherInfo()
			info[channelOtherInfoAlertNotifiedAt] = nowUnix
			ch.SetOtherInfo(info)
			return map[string]any{}, nil
		})
	}
}

// RunChannelAlertDigest inspects currently auto-disabled channels and sends at
// most one consolidated visual summary email per cooldown window for channels
// that remained unhealthy past the flapping grace period.
func RunChannelAlertDigest(ctx context.Context) (ChannelAlertDigestSummary, error) {
	summary := ChannelAlertDigestSummary{}
	if model.DB == nil {
		return summary, nil
	}

	monitorSetting := operation_setting.GetMonitorSetting()
	graceMinutes := monitorSetting.ChannelNotifyGraceMinutes
	cooldownMinutes := monitorSetting.ChannelNotifyCooldownMinutes
	now := channelNotifyNow()
	nowUnix := now.Unix()

	if cooldownMinutes > 0 {
		lastDigest := readGlobalDigestLastSentAt()
		if !lastDigest.IsZero() && now.Sub(lastDigest) >= 0 && now.Sub(lastDigest) < time.Duration(cooldownMinutes)*time.Minute {
			return summary, nil
		}
	}

	var disabledChannels []*model.Channel
	if err := model.DB.WithContext(ctx).
		Where("status = ?", common.ChannelStatusAutoDisabled).
		Order("id asc").
		Find(&disabledChannels).Error; err != nil {
		return summary, err
	}
	summary.CheckedDisabled = len(disabledChannels)
	if len(disabledChannels) == 0 {
		return summary, nil
	}

	graceSeconds := int64(graceMinutes) * 60
	cooldownSeconds := int64(cooldownMinutes) * 60
	items := make([]ChannelAlertDigestItem, 0, len(disabledChannels))
	notifiedIDs := make([]int, 0, len(disabledChannels))

	for _, ch := range disabledChannels {
		if ch == nil {
			continue
		}
		info := ch.GetOtherInfo()
		reason, _ := info["status_reason"].(string)
		disabledAt := extractOtherInfoUnix(info, "status_time")
		if disabledAt <= 0 {
			disabledAt = ch.TestTime
		}
		if disabledAt > 0 && graceSeconds > 0 && nowUnix-disabledAt < graceSeconds {
			summary.PendingGrace++
			continue
		}
		if !shouldNotifyChannelDisabled(ch, reason) {
			summary.Suppressed++
			continue
		}
		if cooldownSeconds > 0 {
			lastNotified := extractOtherInfoUnix(info, channelOtherInfoAlertNotifiedAt)
			if lastNotified > 0 && nowUnix-lastNotified < cooldownSeconds {
				summary.Suppressed++
				continue
			}
		}

		uncoveredNames := model.FindGroupModelsWithoutEnabledChannel(ch.GetGroups(), ch.GetModels(), ch.Id, 4)

		var disabledFor time.Duration
		if disabledAt > 0 && nowUnix >= disabledAt {
			disabledFor = time.Duration(nowUnix-disabledAt) * time.Second
		}
		items = append(items, ChannelAlertDigestItem{
			ChannelID:       ch.Id,
			ChannelName:     ch.Name,
			Groups:          ch.GetGroups(),
			Reason:          reason,
			DisabledAt:      disabledAt,
			DisabledFor:     disabledFor,
			UncoveredModels: uncoveredNames,
		})
		notifiedIDs = append(notifiedIDs, ch.Id)
	}

	summary.Eligible = len(items)
	if len(items) == 0 {
		return summary, nil
	}

	sort.Slice(items, func(i, j int) bool {
		iNoBackup := len(items[i].UncoveredModels) > 0
		jNoBackup := len(items[j].UncoveredModels) > 0
		if iNoBackup != jNoBackup {
			return iNoBackup
		}
		return items[i].DisabledFor > items[j].DisabledFor
	})

	sentAdmins := NotifyChannelWatchersRich(dto.NotifyTypeChannelDigest, func(lang string) (string, string, string) {
		return RenderChannelAlertDigestEmail(lang, items, graceMinutes, cooldownMinutes, now)
	})
	if sentAdmins > 0 {
		summary.Notified = len(items)
		recordGlobalDigestLastSentAt(now)
		markChannelsDigestNotified(notifiedIDs, now)
	}
	return summary, nil
}
