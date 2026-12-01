package controller

import (
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
)

func TestPaymentReturnPathUsesDefaultDashboardRoutes(t *testing.T) {
	previousAddress := system_setting.ServerAddress
	system_setting.ServerAddress = "https://dashboard.example.com/"
	t.Cleanup(func() { system_setting.ServerAddress = previousAddress })

	assert.Equal(
		t,
		"https://dashboard.example.com/wallet?pay=success",
		paymentReturnPath("/wallet?pay=success"),
	)
	assert.Equal(
		t,
		"https://dashboard.example.com/usage-logs",
		paymentReturnPath("/usage-logs"),
	)
}

func TestPaymentReturnPathForRequestFollowsTrustedHost(t *testing.T) {
	previousAddress := system_setting.ServerAddress
	previousSecure := common.SessionCookieSecure
	previousTrusted := common.SessionCookieTrustedURLs
	system_setting.ServerAddress = "https://magirouter.com/"
	common.SessionCookieSecure = true
	common.SessionCookieTrustedURLs = []string{
		"https://magirouter.com",
		"https://hk.magirouter.com",
		"https://us.magirouter.com",
	}
	t.Cleanup(func() {
		system_setting.ServerAddress = previousAddress
		common.SessionCookieSecure = previousSecure
		common.SessionCookieTrustedURLs = previousTrusted
	})

	gin.SetMode(gin.TestMode)

	trustedCtx, _ := gin.CreateTestContext(httptest.NewRecorder())
	trustedCtx.Request = httptest.NewRequest("POST", "http://hk.magirouter.com/api/user/pay", nil)
	trustedCtx.Request.Host = "HK.MAGIROUTER.COM:443"
	assert.Equal(
		t,
		"https://hk.magirouter.com/usage-logs",
		paymentReturnPathForRequest(trustedCtx, "/usage-logs"),
	)
	assert.Equal(
		t,
		"https://hk.magirouter.com",
		requestBaseAddress(trustedCtx),
	)

	untrustedCtx, _ := gin.CreateTestContext(httptest.NewRecorder())
	untrustedCtx.Request = httptest.NewRequest("POST", "http://evil.example/api/user/pay", nil)
	untrustedCtx.Request.Host = "evil.example"
	assert.Equal(
		t,
		"https://magirouter.com/usage-logs",
		paymentReturnPathForRequest(untrustedCtx, "/usage-logs"),
	)

	common.SessionCookieSecure = false
	assert.Equal(
		t,
		"https://magirouter.com/usage-logs",
		paymentReturnPathForRequest(trustedCtx, "/usage-logs"),
	)
}
