package model

import (
	"math"
	"slices"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"

	"github.com/tidwall/gjson"
	"gorm.io/gorm"
)

const (
	channelResponsePrimaryWindowHours  = 6
	channelResponseFallbackWindowHours = 24
	channelResponseMinPrimarySamples   = 5
	channelResponseTrimRatio           = 0.10
	channelResponseCacheTTL            = 60 * time.Second
	channelResponseMaxRowsScan         = 20000
	channelResponseMaxSamplesPerChan   = 500
)

type ChannelResponseMetrics struct {
	TrimmedMeanMs int64 `json:"trimmed_mean_ms"`
	P50Ms         int64 `json:"p50_ms"`
	P95Ms         int64 `json:"p95_ms"`
	SampleCount   int   `json:"sample_count"`
	WindowHours   int   `json:"window_hours"`
	LastActiveAt  int64 `json:"last_active_at,omitempty"`
}

type channelResponseCacheState struct {
	mu        sync.Mutex
	db        *gorm.DB
	expiresAt time.Time
	byChannel map[int]*ChannelResponseMetrics
}

var (
	channelResponseCache channelResponseCacheState
	channelResponseNow   = time.Now
)

func ResetChannelResponseMetricsCacheForTest() {
	channelResponseCache.mu.Lock()
	defer channelResponseCache.mu.Unlock()
	channelResponseCache.db = nil
	channelResponseCache.expiresAt = time.Time{}
	channelResponseCache.byChannel = nil
}

func GetChannelResponseMetrics(channelIDs []int) map[int]*ChannelResponseMetrics {
	if LOG_DB == nil || len(channelIDs) == 0 {
		return nil
	}
	snapshot := loadChannelResponseMetricsSnapshot(LOG_DB)
	if len(snapshot) == 0 {
		return nil
	}
	result := make(map[int]*ChannelResponseMetrics, len(channelIDs))
	for _, id := range channelIDs {
		if id <= 0 {
			continue
		}
		if item, ok := snapshot[id]; ok && item != nil {
			copied := *item
			result[id] = &copied
		}
	}
	return result
}

func loadChannelResponseMetricsSnapshot(db *gorm.DB) map[int]*ChannelResponseMetrics {
	now := channelResponseNow()

	channelResponseCache.mu.Lock()
	if channelResponseCache.db == db && now.Before(channelResponseCache.expiresAt) {
		cached := channelResponseCache.byChannel
		channelResponseCache.mu.Unlock()
		return cached
	}
	channelResponseCache.mu.Unlock()

	computed, ok := queryChannelResponseMetrics(db, now.Unix())
	if !ok {
		channelResponseCache.mu.Lock()
		cached := channelResponseCache.byChannel
		if channelResponseCache.db != db {
			cached = nil
		}
		channelResponseCache.mu.Unlock()
		return cached
	}

	channelResponseCache.mu.Lock()
	channelResponseCache.db = db
	channelResponseCache.expiresAt = now.Add(channelResponseCacheTTL)
	channelResponseCache.byChannel = computed
	channelResponseCache.mu.Unlock()
	return computed
}

func queryChannelResponseMetrics(db *gorm.DB, nowUnix int64) (map[int]*ChannelResponseMetrics, bool) {
	if db == nil {
		return nil, false
	}
	primaryCutoff := nowUnix - int64(channelResponsePrimaryWindowHours)*3600
	fallbackCutoff := nowUnix - int64(channelResponseFallbackWindowHours)*3600

	rows, err := db.Table("logs").
		Select("channel_id, created_at, use_time, other").
		Where("created_at >= ? AND type = ? AND channel_id > 0", fallbackCutoff, LogTypeConsume).
		Order("created_at DESC").
		Limit(channelResponseMaxRowsScan).
		Rows()
	if err != nil {
		common.SysLog(common.LogText("failed to query channel response metrics: %v", err))
		return nil, false
	}
	defer rows.Close()

	type channelBuckets struct {
		lastActive int64
		samples6h  []int64
		samples24h []int64
	}
	collected := make(map[int]*channelBuckets)

	for rows.Next() {
		var channelID int
		var createdAt int64
		var useTime int
		var other string
		if scanErr := rows.Scan(&channelID, &createdAt, &useTime, &other); scanErr != nil {
			continue
		}
		if channelID <= 0 {
			continue
		}
		bucket := collected[channelID]
		if bucket == nil {
			bucket = &channelBuckets{}
			collected[channelID] = bucket
		}
		if createdAt > bucket.lastActive {
			bucket.lastActive = createdAt
		}
		latencyMs := extractLogLatencyMs(other, useTime)
		if latencyMs <= 0 {
			continue
		}
		if len(bucket.samples24h) < channelResponseMaxSamplesPerChan {
			bucket.samples24h = append(bucket.samples24h, latencyMs)
		}
		if createdAt >= primaryCutoff && len(bucket.samples6h) < channelResponseMaxSamplesPerChan {
			bucket.samples6h = append(bucket.samples6h, latencyMs)
		}
	}

	out := make(map[int]*ChannelResponseMetrics, len(collected))
	for channelID, bucket := range collected {
		var samples []int64
		var windowHours int
		switch {
		case len(bucket.samples6h) >= channelResponseMinPrimarySamples:
			samples = bucket.samples6h
			windowHours = channelResponsePrimaryWindowHours
		case len(bucket.samples24h) > 0:
			samples = bucket.samples24h
			windowHours = channelResponseFallbackWindowHours
		}
		if len(samples) == 0 {
			if bucket.lastActive > 0 {
				out[channelID] = &ChannelResponseMetrics{
					LastActiveAt: bucket.lastActive,
				}
			}
			continue
		}
		out[channelID] = buildChannelResponseMetrics(samples, windowHours, bucket.lastActive)
	}
	return out, true
}

func extractLogLatencyMs(other string, useTimeSeconds int) int64 {
	if other != "" {
		if frt := gjson.Get(other, "frt"); frt.Exists() {
			if val := frt.Float(); val > 0 && !math.IsNaN(val) && !math.IsInf(val, 0) {
				return int64(math.Round(val))
			}
		}
	}
	if useTimeSeconds > 0 {
		return int64(useTimeSeconds) * 1000
	}
	return 0
}

func buildChannelResponseMetrics(samples []int64, windowHours int, lastActiveAt int64) *ChannelResponseMetrics {
	sorted := append([]int64(nil), samples...)
	slices.Sort(sorted)
	return &ChannelResponseMetrics{
		TrimmedMeanMs: computeTrimmedMeanMs(sorted),
		P50Ms:         percentileSortedInt64(sorted, 0.50),
		P95Ms:         percentileSortedInt64(sorted, 0.95),
		SampleCount:   len(sorted),
		WindowHours:   windowHours,
		LastActiveAt:  lastActiveAt,
	}
}

func computeTrimmedMeanMs(sorted []int64) int64 {
	count := len(sorted)
	if count == 0 {
		return 0
	}
	if count < channelResponseMinPrimarySamples {
		mid := count / 2
		if count%2 == 1 {
			return sorted[mid]
		}
		return (sorted[mid-1] + sorted[mid]) / 2
	}
	trim := max(1, int(math.Floor(float64(count)*channelResponseTrimRatio)))
	for 2*trim >= count && trim > 0 {
		trim--
	}
	core := sorted[trim : count-trim]
	var total int64
	for _, val := range core {
		total += val
	}
	return int64(math.Round(float64(total) / float64(len(core))))
}

func percentileSortedInt64(sorted []int64, pct float64) int64 {
	count := len(sorted)
	if count == 0 {
		return 0
	}
	if pct <= 0 {
		return sorted[0]
	}
	if pct >= 1 {
		return sorted[count-1]
	}
	idx := int(math.Ceil(pct*float64(count))) - 1
	idx = max(0, min(count-1, idx))
	return sorted[idx]
}
