package model

import (
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestComputeTrimmedMeanMsRemovesOutliers(t *testing.T) {
	// 10 samples with one extreme low and one extreme high outlier (40s spike)
	samples := []int64{100, 1000, 1100, 1200, 1200, 1300, 1300, 1400, 1500, 40000}
	assert.Equal(t, int64(1250), computeTrimmedMeanMs(samples))

	// Fewer than 5 samples fall back to median to resist a single spike
	small := []int64{900, 1100, 38000}
	assert.Equal(t, int64(1100), computeTrimmedMeanMs(small))

	smallEven := []int64{900, 1000, 1400, 38000}
	assert.Equal(t, int64(1200), computeTrimmedMeanMs(smallEven))
}

func TestGetChannelResponseMetricsWindowsAndFallback(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.Exec(`CREATE TABLE logs (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		channel_id INTEGER,
		created_at INTEGER,
		type INTEGER,
		use_time INTEGER,
		other TEXT
	)`).Error)

	prevLogDB := LOG_DB
	prevNow := channelResponseNow
	LOG_DB = db
	fixedNow := time.Unix(1795960000, 0)
	channelResponseNow = func() time.Time { return fixedNow }
	ResetChannelResponseMetricsCacheForTest()
	t.Cleanup(func() {
		LOG_DB = prevLogDB
		channelResponseNow = prevNow
		ResetChannelResponseMetricsCacheForTest()
	})

	nowUnix := fixedNow.Unix()
	insertLog := func(channelID int, ageSec int64, logType int, useTime int, other string) {
		require.NoError(t, db.Exec(
			`INSERT INTO logs (channel_id, created_at, type, use_time, other) VALUES (?, ?, ?, ?, ?)`,
			channelID, nowUnix-ageSec, logType, useTime, other,
		).Error)
	}

	// Channel 10: 6 samples within 6h (including a 45s outlier) + 1 old sample in 12h
	// Primary 6h window should be selected and the 45s outlier + lowest value trimmed.
	insertLog(10, 60, LogTypeConsume, 5, `{"frt":500}`)
	insertLog(10, 120, LogTypeConsume, 5, `{"frt":2000}`)
	insertLog(10, 180, LogTypeConsume, 5, `{"frt":2100}`)
	insertLog(10, 240, LogTypeConsume, 5, `{"frt":2200}`)
	insertLog(10, 300, LogTypeConsume, 5, `{"frt":2300}`)
	insertLog(10, 360, LogTypeConsume, 45, `{"frt":45000}`)
	insertLog(10, 12*3600, LogTypeConsume, 9, `{"frt":9000}`)
	// Error log should be ignored
	insertLog(10, 30, LogTypeError, 60, `{"frt":60000}`)

	// Channel 20: only 2 samples in 6h, plus 4 samples in 10h -> falls back to 24h window
	insertLog(20, 300, LogTypeConsume, 3, `{"frt":1000}`)
	insertLog(20, 600, LogTypeConsume, 3, `{"frt":1200}`)
	insertLog(20, 10*3600, LogTypeConsume, 2, ``) // fallback to use_time * 1000 = 2000ms
	insertLog(20, 11*3600, LogTypeConsume, 3, `{"frt":1400}`)
	insertLog(20, 12*3600, LogTypeConsume, 3, `{"frt":1600}`)
	insertLog(20, 13*3600, LogTypeConsume, 30, `{"frt":30000}`)

	// Channel 30: outside 24h -> excluded
	insertLog(30, 26*3600, LogTypeConsume, 2, `{"frt":1000}`)

	metrics := GetChannelResponseMetrics([]int{10, 20, 30})
	require.Contains(t, metrics, 10)
	require.Contains(t, metrics, 20)
	assert.NotContains(t, metrics, 30)

	ch10 := metrics[10]
	assert.Equal(t, 6, ch10.WindowHours)
	assert.Equal(t, 6, ch10.SampleCount)
	assert.Equal(t, int64(2150), ch10.TrimmedMeanMs)
	assert.Equal(t, nowUnix-60, ch10.LastActiveAt)

	ch20 := metrics[20]
	assert.Equal(t, 24, ch20.WindowHours)
	assert.Equal(t, 6, ch20.SampleCount)
	assert.Equal(t, int64(1550), ch20.TrimmedMeanMs)
	assert.Equal(t, nowUnix-300, ch20.LastActiveAt)
}
