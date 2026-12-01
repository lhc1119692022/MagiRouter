package controller

import (
	"crypto/subtle"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/gin-gonic/gin"
)

func requestBaseAddress(ctx *gin.Context) string {
	if ctx != nil && ctx.Request != nil && common.SessionCookieSecure {
		host := strings.TrimSpace(ctx.Request.Host)
		if host != "" {
			if origin, err := common.NormalizeOrigin("https://" + host); err == nil {
				for _, trustedOrigin := range common.SessionCookieTrustedURLs {
					if subtle.ConstantTimeCompare([]byte(origin), []byte(trustedOrigin)) == 1 {
						return origin
					}
				}
			}
		}
	}
	return strings.TrimRight(system_setting.ServerAddress, "/")
}

func paymentReturnPath(suffix string) string {
	return paymentReturnPathForRequest(nil, suffix)
}

func paymentReturnPathForRequest(ctx *gin.Context, suffix string) string {
	return requestBaseAddress(ctx) + suffix
}
