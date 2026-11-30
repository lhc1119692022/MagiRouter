package service

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"

	"github.com/gin-gonic/gin"
)

func CloseResponseBodyGracefully(httpResponse *http.Response) {
	if httpResponse == nil || httpResponse.Body == nil {
		return
	}
	err := httpResponse.Body.Close()
	if err != nil {
		common.SysError(common.LogText("failed to close response body: %s", err.Error()))
	}
}

var allowedUpstreamResponseHeaders = map[string]bool{
	"Accept-Ranges":        true,
	"Cache-Control":        true,
	"Content-Disposition":  true,
	"Content-Encoding":     true,
	"Content-Language":     true,
	"Content-Range":        true,
	"Content-Type":         true,
	"Etag":                 true,
	"Last-Modified":        true,
	"Retry-After":          true,
	"Vary":                 true,
	"X-Codex-Turn-State":   true,
	"X-Reasoning-Included": true,
}

// ShouldCopyUpstreamHeader checks whether a given upstream response header
// should be copied to the client response. Only safe functional headers on the
// allowlist are forwarded so upstream proxy, CDN, and vendor fingerprint
// headers are never leaked to clients. When the upstream header is
// X-Oneapi-Request-Id, the value is captured into the Gin context for admin
// logging and never forwarded.
func ShouldCopyUpstreamHeader(c *gin.Context, k string, v []string) bool {
	if strings.EqualFold(k, common.RequestIdKey) {
		if c != nil && len(v) > 0 {
			c.Set(common.UpstreamRequestIdKey, v[0])
		}
		return false
	}
	return allowedUpstreamResponseHeaders[http.CanonicalHeaderKey(k)]
}

func sanitizeClientDisconnectError(err error) string {
	if err == nil {
		return ""
	}
	if errors.Is(err, context.Canceled) {
		return context.Canceled.Error()
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return context.DeadlineExceeded.Error()
	}
	return "response write failed"
}

// MarkClientDisconnected records that the client closed the connection before
// or while receiving a non-streaming response. Billing settlement stays intact
// so completed upstream work is still accounted for, while logs surface that
// delivery did not finish.
func MarkClientDisconnected(c *gin.Context, err error) {
	if c == nil {
		return
	}
	common.SetContextKey(c, constant.ContextKeyClientDisconnected, true)
	if reason := sanitizeClientDisconnectError(err); reason != "" && common.GetContextKeyString(c, constant.ContextKeyClientDisconnectErr) == "" {
		common.SetContextKey(c, constant.ContextKeyClientDisconnectErr, reason)
	}
}

// GetClientDisconnectInfo reports whether a non-streaming response observed a
// client disconnect, along with a sanitized public reason.
func GetClientDisconnectInfo(c *gin.Context) (string, bool) {
	if c == nil || !common.GetContextKeyBool(c, constant.ContextKeyClientDisconnected) {
		return "", false
	}
	return common.GetContextKeyString(c, constant.ContextKeyClientDisconnectErr), true
}

func flushResponseWriterError(w http.ResponseWriter) error {
	if flusher, ok := w.(http.Flusher); ok {
		flusher.Flush()
	}
	writer := w
	for writer != nil {
		if flusher, ok := writer.(interface{ FlushError() error }); ok {
			return flusher.FlushError()
		}
		unwrapper, ok := writer.(interface{ Unwrap() http.ResponseWriter })
		if !ok {
			break
		}
		writer = unwrapper.Unwrap()
	}
	return nil
}

func IOCopyBytesGracefully(c *gin.Context, src *http.Response, data []byte) {
	if c.Writer == nil {
		return
	}

	clientGoneBeforeWrite := c.Request != nil && c.Request.Context().Err() != nil
	body := io.NopCloser(bytes.NewBuffer(data))

	// We shouldn't set the header before we parse the response body, because the parse part may fail.
	// And then we will have to send an error response, but in this case, the header has already been set.
	// So the httpClient will be confused by the response.
	// For example, Postman will report error, and we cannot check the response at all.
	if src != nil {
		for k, v := range src.Header {
			if len(v) == 0 || !ShouldCopyUpstreamHeader(c, k, v) {
				continue
			}
			if !clientGoneBeforeWrite {
				c.Writer.Header().Set(k, v[0])
			}
		}
	}

	if clientGoneBeforeWrite {
		ctxErr := c.Request.Context().Err()
		MarkClientDisconnected(c, ctxErr)
		logger.LogWarn(c, common.LogText("client disconnected before response delivery: %s", ctxErr.Error()))
		return
	}

	// set Content-Length header manually BEFORE calling WriteHeader
	c.Writer.Header().Set("Content-Length", fmt.Sprintf("%d", len(data)))

	// Write header with status code (this sends the headers)
	if src != nil {
		c.Writer.WriteHeader(src.StatusCode)
	} else {
		c.Writer.WriteHeader(http.StatusOK)
	}

	_, err := io.Copy(c.Writer, body)
	if err != nil {
		MarkClientDisconnected(c, err)
		logger.LogError(c, common.LogText("failed to copy response body: %s", err.Error()))
	}
	if flushErr := flushResponseWriterError(c.Writer); flushErr != nil {
		MarkClientDisconnected(c, flushErr)
		logger.LogError(c, common.LogText("failed to flush response body: %s", flushErr.Error()))
	}
	if c.Request != nil {
		if ctxErr := c.Request.Context().Err(); ctxErr != nil {
			MarkClientDisconnected(c, ctxErr)
		}
	}
}
