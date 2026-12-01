package service

import (
	"context"
	"encoding/json"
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
	channelAlertDigestLastSentOptionKey      = "channel_alert_digest.last_sent_at"
	channelDailySummaryEventsOptionKey       = "channel_daily_summary.events"
	channelDailySummaryLastSentDateOptionKey = "channel_daily_summary.last_sent_date"
	channelDailySummarySendHour              = 14
	channelDailySummaryMaxEvents             = 500
	channelOtherInfoAlertNotifiedAt          = model.ChannelOtherInfoAlertNotifiedAt
)

var beijingLocation = time.FixedZone("Asia/Shanghai", 8*3600)

type ChannelDailySummaryEvent struct {
	ChannelID   int      `json:"channel_id"`
	ChannelName string   `json:"channel_name"`
	Groups      []string `json:"groups,omitempty"`
	Action      string   `json:"action"`
	Reason      string   `json:"reason,omitempty"`
	OccurredAt  int64    `json:"occurred_at"`
}

type ChannelAlertDigestSummary struct {
	CheckedDisabled      int `json:"checked_disabled"`
	PendingGrace         int `json:"pending_grace"`
	Eligible             int `json:"eligible"`
	Notified             int `json:"notified"`
	Suppressed           int `json:"suppressed"`
	DailySummaryNotified int `json:"daily_summary_notified"`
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

func channelHasBackupCoverage(channel *model.Channel) bool {
	if channel == nil {
		return false
	}
	uncovered := model.FindGroupModelsWithoutEnabledChannel(channel.GetGroups(), channel.GetModels(), channel.Id, 1)
	return len(uncovered) == 0
}

func readBackedUpChannelEventsLocked() []ChannelDailySummaryEvent {
	if model.DB == nil {
		return nil
	}
	var opt model.Option
	if err := model.DB.Where("key = ?", channelDailySummaryEventsOptionKey).First(&opt).Error; err != nil {
		return nil
	}
	raw := strings.TrimSpace(opt.Value)
	if raw == "" {
		return nil
	}
	var events []ChannelDailySummaryEvent
	if err := json.Unmarshal([]byte(raw), &events); err != nil {
		return nil
	}
	return events
}

func saveBackedUpChannelEventsLocked(events []ChannelDailySummaryEvent) {
	if model.DB == nil {
		return
	}
	if len(events) > channelDailySummaryMaxEvents {
		events = events[len(events)-channelDailySummaryMaxEvents:]
	}
	encoded, err := json.Marshal(events)
	if err != nil {
		return
	}
	opt := model.Option{Key: channelDailySummaryEventsOptionKey, Value: string(encoded)}
	_ = model.DB.Save(&opt).Error
}

func RecordBackedUpChannelEvent(event ChannelDailySummaryEvent) {
	if model.DB == nil || event.ChannelID <= 0 {
		return
	}
	channelAlertDigestMu.Lock()
	defer channelAlertDigestMu.Unlock()
	events := readBackedUpChannelEventsLocked()
	events = append(events, event)
	saveBackedUpChannelEventsLocked(events)
}

func readBackedUpDailySummaryLastSentDateLocked() string {
	if model.DB == nil {
		return ""
	}
	var opt model.Option
	if err := model.DB.Where("key = ?", channelDailySummaryLastSentDateOptionKey).First(&opt).Error; err != nil {
		return ""
	}
	return strings.TrimSpace(opt.Value)
}

func recordBackedUpDailySummaryLastSentDateLocked(dateKey string) {
	if model.DB == nil {
		return
	}
	opt := model.Option{Key: channelDailySummaryLastSentDateOptionKey, Value: dateKey}
	_ = model.DB.Save(&opt).Error
}

func runBackedUpChannelDailySummary(now time.Time, backedUpDisabled []ChannelAlertDigestItem) int {
	localNow := now.In(beijingLocation)
	if localNow.Hour() < channelDailySummarySendHour {
		return 0
	}
	todayKey := localNow.Format("2006-01-02")

	channelAlertDigestMu.Lock()
	lastDate := readBackedUpDailySummaryLastSentDateLocked()
	if lastDate == todayKey {
		channelAlertDigestMu.Unlock()
		return 0
	}
	events := readBackedUpChannelEventsLocked()
	if len(events) == 0 && len(backedUpDisabled) == 0 {
		recordBackedUpDailySummaryLastSentDateLocked(todayKey)
		channelAlertDigestMu.Unlock()
		return 0
	}
	channelAlertDigestMu.Unlock()

	sentAdmins := NotifyChannelWatchersRich(dto.NotifyTypeChannelDigest, func(lang string) (string, string, string) {
		return RenderBackedUpChannelDailySummaryEmail(lang, events, backedUpDisabled, now)
	})

	channelAlertDigestMu.Lock()
	recordBackedUpDailySummaryLastSentDateLocked(todayKey)
	if sentAdmins > 0 {
		currentEvents := readBackedUpChannelEventsLocked()
		remaining := make([]ChannelDailySummaryEvent, 0)
		cutoff := now.Unix()
		for _, ev := range currentEvents {
			if ev.OccurredAt > cutoff {
				remaining = append(remaining, ev)
			}
		}
		saveBackedUpChannelEventsLocked(remaining)
	}
	channelAlertDigestMu.Unlock()

	if sentAdmins > 0 {
		if len(events) > 0 {
			return len(events)
		}
		return len(backedUpDisabled)
	}
	return 0
}

// RunChannelAlertDigest inspects currently auto-disabled channels and sends:
// 1. Urgent alerts for channels without backup coverage (per-channel cooldown, default 1440m).
// 2. One consolidated daily summary at 14:00 Asia/Shanghai for backed-up channel disable/enable events.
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

	var disabledChannels []*model.Channel
	if err := model.DB.WithContext(ctx).
		Where("status = ?", common.ChannelStatusAutoDisabled).
		Order("id asc").
		Find(&disabledChannels).Error; err != nil {
		return summary, err
	}
	summary.CheckedDisabled = len(disabledChannels)

	graceSeconds := int64(graceMinutes) * 60
	cooldownSeconds := int64(cooldownMinutes) * 60
	urgentItems := make([]ChannelAlertDigestItem, 0, len(disabledChannels))
	urgentNotifiedIDs := make([]int, 0, len(disabledChannels))
	backedUpDisabled := make([]ChannelAlertDigestItem, 0)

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
		var disabledFor time.Duration
		if disabledAt > 0 && nowUnix >= disabledAt {
			disabledFor = time.Duration(nowUnix-disabledAt) * time.Second
		}
		uncoveredNames := model.FindGroupModelsWithoutEnabledChannel(ch.GetGroups(), ch.GetModels(), ch.Id, 4)
		item := ChannelAlertDigestItem{
			ChannelID:       ch.Id,
			ChannelName:     ch.Name,
			Groups:          ch.GetGroups(),
			Reason:          reason,
			DisabledAt:      disabledAt,
			DisabledFor:     disabledFor,
			UncoveredModels: uncoveredNames,
		}
		if len(uncoveredNames) == 0 {
			backedUpDisabled = append(backedUpDisabled, item)
			continue
		}
		if disabledAt > 0 && graceSeconds > 0 && nowUnix-disabledAt < graceSeconds {
			summary.PendingGrace++
			continue
		}
		if !shouldNotifyChannelDisabled(ch, reason) {
			summary.Suppressed++
			continue
		}
		lastNotified := extractOtherInfoUnix(info, channelOtherInfoAlertNotifiedAt)
		if cooldownSeconds > 0 {
			if lastNotified > 0 && nowUnix-lastNotified < cooldownSeconds {
				summary.Suppressed++
				continue
			}
		} else if lastNotified > 0 && (disabledAt <= 0 || lastNotified >= disabledAt) {
			summary.Suppressed++
			continue
		}

		urgentItems = append(urgentItems, item)
		urgentNotifiedIDs = append(urgentNotifiedIDs, ch.Id)
	}

	summary.Eligible = len(urgentItems)
	if len(urgentItems) > 0 {
		sort.Slice(urgentItems, func(i, j int) bool {
			return urgentItems[i].DisabledFor > urgentItems[j].DisabledFor
		})

		sentAdmins := NotifyChannelWatchersRich(dto.NotifyTypeChannelDigest, func(lang string) (string, string, string) {
			return RenderChannelAlertDigestEmail(lang, urgentItems, graceMinutes, cooldownMinutes, now)
		})
		if sentAdmins > 0 {
			summary.Notified = len(urgentItems)
			recordGlobalDigestLastSentAt(now)
			markChannelsDigestNotified(urgentNotifiedIDs, now)
		}
	}

	summary.DailySummaryNotified = runBackedUpChannelDailySummary(now, backedUpDisabled)
	return summary, nil
}
