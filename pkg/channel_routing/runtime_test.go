package channelrouting

import (
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestSelectCandidatePrefersFasterChannelUnderPeakEWMA(t *testing.T) {
	ResetForTest()
	t.Cleanup(ResetForTest)

	base := time.Date(2026, 11, 28, 12, 0, 0, 0, time.UTC)
	nowFunc = func() time.Time { return base }

	RecordAttempt(10, AttemptSample{TtftMs: 700, LatencyMs: 1200, Success: true})
	RecordAttempt(10, AttemptSample{TtftMs: 800, LatencyMs: 1300, Success: true})
	RecordAttempt(20, AttemptSample{TtftMs: 4200, LatencyMs: 5000, Success: true})
	RecordAttempt(20, AttemptSample{TtftMs: 4500, LatencyMs: 5200, Success: true})

	candidates := []Candidate{
		{ChannelID: 10, Weight: 100},
		{ChannelID: 20, Weight: 100},
	}
	// Always skip exploration branch (rngFloat64 = 0.99); P2C compares both candidates.
	for range 20 {
		idx := selectCandidateWithRNG(candidates, func(n int) int { return 0 }, func() float64 { return 0.99 })
		assert.Equal(t, 0, idx, "faster channel should win P2C comparison")
	}
}

func TestSelectCandidateAccountsForInFlightLoad(t *testing.T) {
	ResetForTest()
	t.Cleanup(ResetForTest)

	base := time.Date(2026, 11, 28, 12, 0, 0, 0, time.UTC)
	nowFunc = func() time.Time { return base }

	RecordAttempt(10, AttemptSample{TtftMs: 1000, LatencyMs: 1200, Success: true})
	RecordAttempt(20, AttemptSample{TtftMs: 1200, LatencyMs: 1400, Success: true})

	release1 := AcquireInFlight(10)
	release2 := AcquireInFlight(10)
	defer release1()
	defer release2()

	candidates := []Candidate{
		{ChannelID: 10, Weight: 100},
		{ChannelID: 20, Weight: 100},
	}
	idx := selectCandidateWithRNG(candidates, func(n int) int { return 0 }, func() float64 { return 0.99 })
	assert.Equal(t, 1, idx, "channel with fewer in-flight requests should win")
}

func TestSoftDemotionAndRecovery(t *testing.T) {
	ResetForTest()
	t.Cleanup(ResetForTest)

	current := time.Date(2026, 11, 28, 12, 0, 0, 0, time.UTC)
	nowFunc = func() time.Time { return current }

	RecordAttempt(10, AttemptSample{TtftMs: 800, LatencyMs: 1000, Success: true})
	peerMedian := PeerMedianTtftMs([]int{10, 20})
	require.Equal(t, int64(800), peerMedian)

	// Consecutive slow but successful attempts record latency telemetry without soft-demoting the channel.
	for range 3 {
		RecordAttempt(20, AttemptSample{TtftMs: 9000, LatencyMs: 9500, Success: true, PeerMedianMs: peerMedian})
	}

	snap, ok := GetSnapshot(20)
	require.True(t, ok)
	assert.False(t, snap.SoftDemoted)
	assert.Equal(t, int64(9000), snap.P50TtftMs)
	assert.Equal(t, int64(9000), snap.P95TtftMs)

	candidates := []Candidate{
		{ChannelID: 10, Weight: 100},
		{ChannelID: 20, Weight: 100},
	}
	// Equal-priority P2C comparison still favors the faster peer without demoting the slow channel.
	assert.Equal(t, 0, selectCandidateWithRNG(candidates, func(n int) int { return 0 }, func() float64 { return 0.50 }))

	// Consecutive failures soft-demote the channel; exploration still probes it and a success clears demotion.
	for range 3 {
		RecordAttempt(20, AttemptSample{TtftMs: 0, LatencyMs: 2500, Success: false, PeerMedianMs: peerMedian})
	}
	snap, ok = GetSnapshot(20)
	require.True(t, ok)
	assert.True(t, snap.SoftDemoted)
	assert.Equal(t, 0, selectCandidateWithRNG(candidates, func(n int) int { return 0 }, func() float64 { return 0.50 }))
	assert.Equal(t, 1, selectCandidateWithRNG(candidates, func(n int) int { return 0 }, func() float64 { return 0.01 }))

	RecordAttempt(20, AttemptSample{TtftMs: 18000, LatencyMs: 19000, Success: true, PeerMedianMs: peerMedian})
	snap, ok = GetSnapshot(20)
	require.True(t, ok)
	assert.False(t, snap.SoftDemoted)
}

func TestTimeoutTriggersSoftDemotionFaster(t *testing.T) {
	ResetForTest()
	t.Cleanup(ResetForTest)

	base := time.Date(2026, 11, 28, 12, 0, 0, 0, time.UTC)
	nowFunc = func() time.Time { return base }

	RecordAttempt(30, AttemptSample{TtftMs: 0, LatencyMs: 30000, Success: false, IsTimeout: true})
	snap, ok := GetSnapshot(30)
	require.True(t, ok)
	assert.False(t, snap.SoftDemoted)

	RecordAttempt(30, AttemptSample{TtftMs: 0, LatencyMs: 30000, Success: false, IsTimeout: true})
	snap, ok = GetSnapshot(30)
	require.True(t, ok)
	assert.True(t, snap.SoftDemoted)
	assert.Greater(t, snap.ErrorRate, 0.5)
}

func TestColdFallbackPreservesWeightedRandom(t *testing.T) {
	ResetForTest()
	t.Cleanup(ResetForTest)

	candidates := []Candidate{
		{ChannelID: 10, Weight: 10},
		{ChannelID: 20, Weight: 90},
	}
	assert.Equal(t, 0, selectCandidateWithRNG(candidates, func(n int) int { return 5 }, func() float64 { return 0.5 }))
	assert.Equal(t, 1, selectCandidateWithRNG(candidates, func(n int) int { return 50 }, func() float64 { return 0.5 }))
}

func TestChannelRoutingConcurrentSelectAndRecordRaceFree(t *testing.T) {
	ResetForTest()
	t.Cleanup(ResetForTest)

	candidates := []Candidate{
		{ChannelID: 101, Weight: 100},
		{ChannelID: 102, Weight: 100},
		{ChannelID: 103, Weight: 100},
	}
	peerIDs := []int{101, 102, 103}

	var workers sync.WaitGroup
	for workerIdx := range 16 {
		workers.Add(1)
		go func(id int) {
			defer workers.Done()
			for step := range 100 {
				selected := SelectCandidate(candidates)
				assert.GreaterOrEqual(t, selected, 0)
				assert.Less(t, selected, len(candidates))

				channelID := candidates[selected].ChannelID
				release := AcquireInFlight(channelID)
				peerMedian := PeerMedianTtftMs(peerIDs)
				RecordAttempt(channelID, AttemptSample{
					TtftMs:       int64(200 + (id+step)%400),
					LatencyMs:    int64(500 + (id+step)%800),
					Success:      step%7 != 0,
					IsTimeout:    step%19 == 0,
					PeerMedianMs: peerMedian,
				})
				release()
				release()
				_, _ = GetSnapshot(channelID)
			}
		}(workerIdx)
	}
	workers.Wait()

	for _, channelID := range peerIDs {
		snap, ok := GetSnapshot(channelID)
		require.True(t, ok)
		assert.Equal(t, int64(0), snap.InFlight)
		assert.Greater(t, snap.SampleCount, int64(0))
	}
}

func TestConsecutiveNonTimeoutFailuresTriggerSoftDemotionAndRecover(t *testing.T) {
	ResetForTest()
	t.Cleanup(ResetForTest)

	current := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	nowFunc = func() time.Time { return current }

	RecordAttempt(40, AttemptSample{LatencyMs: 200, Success: false})
	RecordAttempt(40, AttemptSample{LatencyMs: 200, Success: false})
	assert.False(t, IsSoftDemoted(40))

	RecordAttempt(40, AttemptSample{LatencyMs: 200, Success: false})
	assert.True(t, IsSoftDemoted(40))

	// Cooldown expires after 60s and exposes channel for recovery probe.
	current = current.Add(61 * time.Second)
	assert.False(t, IsSoftDemoted(40))

	// A failed recovery probe immediately re-demotes with exponential backoff (120s).
	RecordAttempt(40, AttemptSample{LatencyMs: 200, Success: false})
	assert.True(t, IsSoftDemoted(40))
	current = current.Add(90 * time.Second)
	assert.True(t, IsSoftDemoted(40))

	// A healthy non-slow success clears failure soft demotion even for slower image models.
	RecordAttempt(40, AttemptSample{LatencyMs: 9000, Success: true})
	assert.False(t, IsSoftDemoted(40))
}

func TestSkipLatencyDemotionAllowsHealthySlowImagesButDemotesTimeouts(t *testing.T) {
	ResetForTest()
	t.Cleanup(ResetForTest)

	base := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	nowFunc = func() time.Time { return base }

	for range 5 {
		RecordAttempt(41, AttemptSample{LatencyMs: 22000, Success: true, SkipLatencyDemotion: true})
	}
	assert.False(t, IsSoftDemoted(41))

	RecordAttempt(41, AttemptSample{LatencyMs: 60000, Success: false, IsTimeout: true, SkipLatencyDemotion: true})
	assert.False(t, IsSoftDemoted(41))
	RecordAttempt(41, AttemptSample{LatencyMs: 60000, Success: false, IsTimeout: true, SkipLatencyDemotion: true})
	assert.True(t, IsSoftDemoted(41))

	// A normal slow image success clears timeout demotion immediately.
	RecordAttempt(41, AttemptSample{LatencyMs: 18000, Success: true, SkipLatencyDemotion: true})
	assert.False(t, IsSoftDemoted(41))
}

func TestSelectTieredCandidateFailsOverAcrossPrioritiesAndRecovers(t *testing.T) {
	ResetForTest()
	t.Cleanup(ResetForTest)

	current := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	nowFunc = func() time.Time { return current }

	candidates := []TieredCandidate{
		{ChannelID: 85, Priority: 100, Weight: 100},
		{ChannelID: 86, Priority: 50, Weight: 100},
		{ChannelID: 87, Priority: 10, Weight: 100},
	}

	assert.Equal(t, 0, selectTieredCandidateWithRNG(candidates, 0, func(n int) int { return 0 }, func() float64 { return 0.5 }))

	// Two consecutive 504 timeouts soft-demote tier 0 (#85), routing new traffic to tier 1 (#86).
	RecordAttempt(85, AttemptSample{LatencyMs: 60000, Success: false, IsTimeout: true, SkipLatencyDemotion: true})
	RecordAttempt(85, AttemptSample{LatencyMs: 60000, Success: false, IsTimeout: true, SkipLatencyDemotion: true})
	for range 10 {
		assert.Equal(t, 1, selectTieredCandidateWithRNG(candidates, 0, func(n int) int { return 0 }, func() float64 { return 0.0 }))
	}

	// When tier 1 (#86) also degrades via repeated 5xx failures, traffic moves to tier 2 (#87).
	for range 3 {
		RecordAttempt(86, AttemptSample{LatencyMs: 300, Success: false})
	}
	assert.Equal(t, 2, selectTieredCandidateWithRNG(candidates, 0, func(n int) int { return 0 }, func() float64 { return 0.5 }))

	// When all tiers are soft-demoted, fallback stays on startTierIdx instead of failing.
	for range 2 {
		RecordAttempt(87, AttemptSample{LatencyMs: 60000, Success: false, IsTimeout: true})
	}
	assert.Equal(t, 0, selectTieredCandidateWithRNG(candidates, 0, func(n int) int { return 0 }, func() float64 { return 0.5 }))

	// If tier 0 is pending disable while tier 1 is only soft-demoted, avoid pending disable.
	MarkPendingDisable(85, 30*time.Second)
	assert.Equal(t, 1, selectTieredCandidateWithRNG(candidates, 0, func(n int) int { return 0 }, func() float64 { return 0.5 }))
	ClearPendingDisable(85)

	// Once cooldown expires, traffic automatically probes tier 0 (#85) again.
	current = current.Add(61 * time.Second)
	assert.Equal(t, 0, selectTieredCandidateWithRNG(candidates, 0, func(n int) int { return 0 }, func() float64 { return 0.5 }))
}

func TestSelectCandidateStrictlyAvoidsPendingDisablePeer(t *testing.T) {
	ResetForTest()
	t.Cleanup(ResetForTest)

	MarkPendingDisable(10, 30*time.Second)
	candidates := []Candidate{
		{ChannelID: 10, Weight: 100},
		{ChannelID: 20, Weight: 100},
	}
	// Even on exploration roll (< 0.05), pending-disable channel must not be picked.
	assert.Equal(t, 1, selectCandidateWithRNG(candidates, func(n int) int { return 0 }, func() float64 { return 0.0 }))
}
