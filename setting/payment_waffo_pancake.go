package setting

import "strings"

const DefaultWaffoPancakeCurrency = "USD"

// Waffo Pancake hosted checkout configuration. Gateway is enabled once
// MerchantID + PrivateKey + ProductID are populated (no separate Enabled
// flag, matching Stripe / Creem). StoreID + ProductID are operator-bound
// via SaveWaffoPancakeConfig.
var (
	WaffoPancakeMerchantID string
	WaffoPancakePrivateKey string
	WaffoPancakeReturnURL  string
	WaffoPancakeCurrency   string  = DefaultWaffoPancakeCurrency
	WaffoPancakeUnitPrice  float64 = 1.0
	WaffoPancakeMinTopUp   int     = 1
	WaffoPancakeStoreID    string
	WaffoPancakeProductID  string
)

func NormalizeWaffoPancakeCurrency(raw string) string {
	normalized := strings.ToUpper(strings.TrimSpace(raw))
	if normalized == "" {
		return DefaultWaffoPancakeCurrency
	}
	return normalized
}

func GetWaffoPancakeCurrency() string {
	return NormalizeWaffoPancakeCurrency(WaffoPancakeCurrency)
}
