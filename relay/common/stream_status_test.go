package common

import (
	"fmt"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestStreamStatus_SetEndReason_FirstWins(t *testing.T) {
	t.Parallel()
	s := NewStreamStatus()

	s.SetEndReason(StreamEndReasonDone, nil)
	s.SetEndReason(StreamEndReasonTimeout, nil)
	s.SetEndReason(StreamEndReasonClientGone, fmt.Errorf("context canceled"))

	assert.Equal(t, StreamEndReasonDone, s.EndReason)
	assert.Nil(t, s.EndError)
}

func TestStreamStatus_SetEndReason_WithError(t *testing.T) {
	t.Parallel()
	s := NewStreamStatus()

	expectedErr := fmt.Errorf("read: connection reset")
	s.SetEndReason(StreamEndReasonScannerErr, expectedErr)

	assert.Equal(t, StreamEndReasonScannerErr, s.EndReason)
	assert.Equal(t, expectedErr, s.EndError)
}

func TestStreamStatus_SetEndReason_NilSafe(t *testing.T) {
	t.Parallel()
	var s *StreamStatus
	s.SetEndReason(StreamEndReasonDone, nil)
}

func TestStreamStatus_SetEndReason_Concurrent(t *testing.T) {
	t.Parallel()
	s := NewStreamStatus()

	reasons := []StreamEndReason{
		StreamEndReasonDone,
		StreamEndReasonTimeout,
		StreamEndReasonClientGone,
		StreamEndReasonScannerErr,
		StreamEndReasonHandlerStop,
		StreamEndReasonEOF,
		StreamEndReasonPanic,
		StreamEndReasonPingFail,
	}

	var wg sync.WaitGroup
	for _, r := range reasons {
		wg.Add(1)
		go func(reason StreamEndReason) {
			defer wg.Done()
			s.SetEndReason(reason, nil)
		}(r)
	}
	wg.Wait()

	assert.NotEqual(t, StreamEndReasonNone, s.EndReason)
}

func TestStreamStatus_RecordError_Basic(t *testing.T) {
	t.Parallel()
	s := NewStreamStatus()

	s.RecordError("bad json")
	s.RecordError("another bad json")
	s.RecordError("client gone")

	assert.True(t, s.HasErrors())
	assert.Equal(t, 3, s.TotalErrorCount())
	assert.Len(t, s.Errors, 3)
}

func TestStreamStatus_RecordError_CapAtMax(t *testing.T) {
	t.Parallel()
	s := NewStreamStatus()

	for i := range 30 {
		s.RecordError(fmt.Sprintf("error_%d", i))
	}

	assert.Equal(t, maxStreamErrorEntries, len(s.Errors))
	assert.Equal(t, 30, s.TotalErrorCount())
}

func TestStreamStatus_RecordError_NilSafe(t *testing.T) {
	t.Parallel()
	var s *StreamStatus
	s.RecordError("should not panic")
}

func TestStreamStatus_RecordError_Concurrent(t *testing.T) {
	t.Parallel()
	s := NewStreamStatus()

	var wg sync.WaitGroup
	for i := range 100 {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			s.RecordError(fmt.Sprintf("error_%d", idx))
		}(i)
	}
	wg.Wait()

	assert.Equal(t, 100, s.TotalErrorCount())
	assert.LessOrEqual(t, len(s.Errors), maxStreamErrorEntries)
}

func TestStreamStatus_HasErrors_Empty(t *testing.T) {
	t.Parallel()
	s := NewStreamStatus()
	assert.False(t, s.HasErrors())
	assert.Equal(t, 0, s.TotalErrorCount())
}

func TestStreamStatus_HasErrors_NilSafe(t *testing.T) {
	t.Parallel()
	var s *StreamStatus
	assert.False(t, s.HasErrors())
	assert.Equal(t, 0, s.TotalErrorCount())
}

func TestStreamStatus_IsNormalEnd(t *testing.T) {
	t.Parallel()
	tests := []struct {
		reason StreamEndReason
		normal bool
	}{
		{StreamEndReasonDone, true},
		{StreamEndReasonEOF, true},
		{StreamEndReasonHandlerStop, true},
		{StreamEndReasonTimeout, false},
		{StreamEndReasonClientGone, false},
		{StreamEndReasonScannerErr, false},
		{StreamEndReasonPanic, false},
		{StreamEndReasonPingFail, false},
		{StreamEndReasonNone, false},
	}
	for _, tt := range tests {
		s := NewStreamStatus()
		s.SetEndReason(tt.reason, nil)
		assert.Equal(t, tt.normal, s.IsNormalEnd(), "reason=%s", tt.reason)
	}
}

func TestStreamStatus_IsNormalEnd_NilSafe(t *testing.T) {
	t.Parallel()
	var s *StreamStatus
	assert.True(t, s.IsNormalEnd())
}

func TestStreamStatus_Summary(t *testing.T) {
	t.Parallel()

	s := NewStreamStatus()
	s.SetEndReason(StreamEndReasonDone, nil)
	summary := s.Summary()
	assert.Contains(t, summary, "reason=done")
	assert.NotContains(t, summary, "soft_errors")

	s2 := NewStreamStatus()
	s2.SetEndReason(StreamEndReasonTimeout, nil)
	s2.RecordError("bad json")
	s2.RecordError("write failed")
	summary2 := s2.Summary()
	assert.Contains(t, summary2, "reason=timeout")
	assert.Contains(t, summary2, "soft_errors=2")
}

func TestStreamStatus_Summary_NilSafe(t *testing.T) {
	t.Parallel()
	var s *StreamStatus
	assert.Equal(t, "StreamStatus<nil>", s.Summary())
}

func TestStreamStatus_UpstreamFailureAndRequireTerminal(t *testing.T) {
	t.Parallel()

	t.Run("premature EOF when terminal event required", func(t *testing.T) {
		t.Parallel()
		s := NewStreamStatus()
		s.RequireTerminal()
		s.SetEndReason(StreamEndReasonEOF, nil)

		assert.False(t, s.IsNormalEnd())
		failed, isTimeout, statusCode, err := s.UpstreamFailure()
		assert.True(t, failed)
		assert.False(t, isTimeout)
		assert.Equal(t, 502, statusCode)
		assert.Error(t, err)
	})

	t.Run("normal EOF without terminal requirement", func(t *testing.T) {
		t.Parallel()
		s := NewStreamStatus()
		s.SetEndReason(StreamEndReasonEOF, nil)

		assert.True(t, s.IsNormalEnd())
		failed, isTimeout, statusCode, err := s.UpstreamFailure()
		assert.False(t, failed)
		assert.False(t, isTimeout)
		assert.Equal(t, 0, statusCode)
		assert.NoError(t, err)
	})

	t.Run("client gone is not upstream failure", func(t *testing.T) {
		t.Parallel()
		s := NewStreamStatus()
		s.RequireTerminal()
		s.SetEndReason(StreamEndReasonClientGone, fmt.Errorf("context canceled"))

		failed, isTimeout, statusCode, err := s.UpstreamFailure()
		assert.False(t, failed)
		assert.False(t, isTimeout)
		assert.Equal(t, 0, statusCode)
		assert.NoError(t, err)
	})

	t.Run("4xx response failure is not upstream failure", func(t *testing.T) {
		t.Parallel()
		s := NewStreamStatus()
		s.MarkFailed("bad_param", "invalid_request_error", 400)
		s.SetEndReason(StreamEndReasonDone, nil)

		failed, isTimeout, statusCode, err := s.UpstreamFailure()
		assert.False(t, failed)
		assert.False(t, isTimeout)
		assert.Equal(t, 0, statusCode)
		assert.NoError(t, err)
	})

	t.Run("5xx response failure is upstream failure", func(t *testing.T) {
		t.Parallel()
		s := NewStreamStatus()
		s.MarkFailed("overloaded", "server_error", 503)
		s.SetEndReason(StreamEndReasonDone, nil)

		failed, isTimeout, statusCode, err := s.UpstreamFailure()
		assert.True(t, failed)
		assert.False(t, isTimeout)
		assert.Equal(t, 503, statusCode)
		assert.Error(t, err)
	})

	t.Run("timeout is upstream timeout failure", func(t *testing.T) {
		t.Parallel()
		s := NewStreamStatus()
		s.SetEndReason(StreamEndReasonTimeout, nil)

		failed, isTimeout, statusCode, err := s.UpstreamFailure()
		assert.True(t, failed)
		assert.True(t, isTimeout)
		assert.Equal(t, 504, statusCode)
		assert.Error(t, err)
	})
}
