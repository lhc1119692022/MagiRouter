package perfmetrics

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestGroupProbeSummaryComputesMedianLatencyOfSuccesses(t *testing.T) {
	ResetChannelProbesForTest()
	t.Cleanup(ResetChannelProbesForTest)

	RecordChannelProbe([]string{"fast"}, ProbeSample{Timestamp: 100, Model: "gpt-mini", Success: true, LatencyMs: 400})
	RecordChannelProbe([]string{"fast"}, ProbeSample{Timestamp: 101, Model: "gpt-mini", Success: true, LatencyMs: 500})
	RecordChannelProbe([]string{"fast"}, ProbeSample{Timestamp: 102, Model: "gpt-mini", Success: true, LatencyMs: 9000})
	RecordChannelProbe([]string{"fast"}, ProbeSample{Timestamp: 103, Model: "gpt-mini", Success: false, LatencyMs: 30000})

	summary := GetGroupProbeSummary("fast")
	require.NotNil(t, summary)
	assert.Equal(t, int64(30000), summary.LatencyMs)
	assert.Equal(t, int64(500), summary.MedianLatencyMs)
	assert.Equal(t, 4, summary.RecentSamples)
}

func TestRecordRelayResultUsesAttemptStartTime(t *testing.T) {
	now := time.Now()
	info := &relaycommon.RelayInfo{
		OriginModelName:   "gpt-attempt-timing-test",
		UsingGroup:        "fallback-group",
		IsStream:          true,
		StartTime:         now.Add(-20 * time.Second),
		AttemptStartTime:  now.Add(-500 * time.Millisecond),
		FirstResponseTime: now.Add(-300 * time.Millisecond),
	}

	RecordRelayResult(context.Background(), info, nil)

	bucketKeyMatch := bucketKey{
		model:    "gpt-attempt-timing-test",
		group:    "fallback-group",
		bucketTs: bucketStart(now.Unix()),
	}
	raw, ok := hotBuckets.Load(bucketKeyMatch)
	require.True(t, ok)
	snap := raw.(*atomicBucket).snapshot()
	t.Cleanup(func() { hotBuckets.Delete(bucketKeyMatch) })

	assert.Equal(t, int64(1), snap.requestCount)
	// Attempt TTFT is ~200ms (not 19.7s from the earlier failed attempt).
	assert.Less(t, snap.ttftSumMs, int64(2000))
	assert.Less(t, snap.totalLatencyMs, int64(2000))
}

func TestRecordAndTrafficTrackingConcurrentSafety(t *testing.T) {
	prevRedis := common.RedisEnabled
	common.RedisEnabled = false
	ResetChannelTrafficForTest()
	t.Cleanup(func() {
		common.RedisEnabled = prevRedis
		ResetChannelTrafficForTest()
	})

	now := time.Now()
	bucketTs := bucketStart(now.Unix())
	key := bucketKey{model: "gpt-concurrent-perf", group: "default", bucketTs: bucketTs}
	t.Cleanup(func() {
		hotBuckets.Delete(key)
		redisPendingBuckets.Delete(key)
	})

	var workers sync.WaitGroup
	for workerIdx := range 12 {
		workers.Add(1)
		go func(id int) {
			defer workers.Done()
			for step := range 50 {
				RecordChannelTraffic(801, now.Unix()+int64(step%3))
				Record(Sample{
					Model:     "gpt-concurrent-perf",
					Group:     "default",
					LatencyMs: int64(100 + id),
					TtftMs:    int64(40 + id),
					HasTtft:   true,
					Success:   true,
				})
			}
		}(workerIdx)
	}
	workers.Wait()

	raw, ok := hotBuckets.Load(key)
	require.True(t, ok)
	assert.Equal(t, int64(600), raw.(*atomicBucket).snapshot().requestCount)
	assert.GreaterOrEqual(t, GetChannelLastTrafficTime(801), now.Unix())
	_, pendingExists := redisPendingBuckets.Load(key)
	assert.False(t, pendingExists)
}

func TestRecordConnectivityProbeIgnoresTtftCacheThroughputAndTraffic(t *testing.T) {
	prevRedis := common.RedisEnabled
	common.RedisEnabled = false
	ResetChannelTrafficForTest()
	ResetHotBucketsForTest()
	t.Cleanup(func() {
		common.RedisEnabled = prevRedis
		ResetChannelTrafficForTest()
		ResetHotBucketsForTest()
	})

	RecordConnectivityProbe([]string{"group-a", "group-a", "group-b", " "}, "gpt-idle-model", true, 650)
	RecordConnectivityProbe([]string{"group-a"}, "gpt-idle-model", false, 1200)

	bucketTs := bucketStart(time.Now().Unix())
	keyA := bucketKey{model: "gpt-idle-model", group: "group-a", bucketTs: bucketTs}
	keyB := bucketKey{model: "gpt-idle-model", group: "group-b", bucketTs: bucketTs}

	rawA, okA := hotBuckets.Load(keyA)
	require.True(t, okA)
	snapA := rawA.(*atomicBucket).snapshot()
	assert.Equal(t, int64(2), snapA.requestCount)
	assert.Equal(t, int64(1), snapA.successCount)
	assert.Equal(t, int64(1850), snapA.totalLatencyMs)
	assert.Equal(t, int64(0), snapA.ttftCount)
	assert.Equal(t, int64(0), snapA.ttftSumMs)
	assert.Equal(t, int64(0), snapA.tpsCount)
	assert.Equal(t, int64(0), snapA.outputTokens)
	assert.Equal(t, int64(0), snapA.generationMs)
	assert.Equal(t, int64(0), snapA.promptTokens)
	assert.Equal(t, int64(0), snapA.cachedTokens)
	assert.Nil(t, cacheHitRate(snapA))
	assert.Equal(t, float64(0), avgTps(snapA))
	assert.True(t, isThroughputInsufficient(snapA, "gpt-idle-model"))

	rawB, okB := hotBuckets.Load(keyB)
	require.True(t, okB)
	snapB := rawB.(*atomicBucket).snapshot()
	assert.Equal(t, int64(1), snapB.requestCount)
	assert.Equal(t, int64(1), snapB.successCount)

	// Mixing real traffic into the same bucket preserves pure real TTFT, cache, and TPS.
	for range MinThroughputSamples {
		Record(Sample{
			Model:        "gpt-idle-model",
			Group:        "group-a",
			LatencyMs:    3000,
			TtftMs:       500,
			HasTtft:      true,
			Success:      true,
			OutputTokens: 100,
			GenerationMs: 2000,
			PromptTokens: 200,
			CachedTokens: 150,
		})
	}
	mixed := rawA.(*atomicBucket).snapshot()
	assert.Equal(t, int64(500), avg(mixed.ttftSumMs, mixed.ttftCount))
	assert.Equal(t, float64(50), avgTps(mixed))
	hitRate := cacheHitRate(mixed)
	require.NotNil(t, hitRate)
	assert.Equal(t, float64(75), *hitRate)
}
