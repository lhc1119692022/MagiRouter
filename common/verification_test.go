package common

import (
	"regexp"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestGenerateNumericVerificationCode(t *testing.T) {
	sixDigitPattern := regexp.MustCompile(`^\d{6}$`)
	seen := make(map[string]struct{})

	for range 32 {
		code, err := GenerateNumericVerificationCode(6)
		require.NoError(t, err)
		assert.True(t, sixDigitPattern.MatchString(code), "expected 6 numeric digits, got %q", code)
		seen[code] = struct{}{}
	}
	assert.Greater(t, len(seen), 1, "generated verification codes should not be constant")

	_, zeroErr := GenerateNumericVerificationCode(0)
	assert.Error(t, zeroErr)
	_, negativeErr := GenerateNumericVerificationCode(-3)
	assert.Error(t, negativeErr)
}

func TestVerifyCodeWithKeySecurityControls(t *testing.T) {
	email := "verify-controls@qq.com"
	t.Cleanup(func() {
		DeleteKey(email, EmailVerificationPurpose)
		DeleteKey(email, PasswordResetPurpose)
	})

	RegisterVerificationCodeWithKey(email, "482910", EmailVerificationPurpose)

	assert.False(t, VerifyCodeWithKey(email, "482910", PasswordResetPurpose))
	assert.True(t, VerifyCodeWithKey(email, "482910", EmailVerificationPurpose))

	DeleteKey(email, EmailVerificationPurpose)
	assert.False(t, VerifyCodeWithKey(email, "482910", EmailVerificationPurpose))

	RegisterVerificationCodeWithKey(email, "739104", EmailVerificationPurpose)
	for range VerificationMaxAttempts {
		assert.False(t, VerifyCodeWithKey(email, "000000", EmailVerificationPurpose))
	}
	assert.False(t, VerifyCodeWithKey(email, "739104", EmailVerificationPurpose), "code must be invalidated after max failed attempts")

	RegisterVerificationCodeWithKey(email, "615243", EmailVerificationPurpose)
	verificationMutex.Lock()
	entry := verificationMap[EmailVerificationPurpose+email]
	entry.time = time.Now().Add(-time.Duration(VerificationValidMinutes)*time.Minute - time.Second)
	verificationMap[EmailVerificationPurpose+email] = entry
	verificationMutex.Unlock()

	assert.False(t, VerifyCodeWithKey(email, "615243", EmailVerificationPurpose), "expired code must be rejected")
}

func TestConsumeCodeWithKeySecurityControls(t *testing.T) {
	email := "consume-controls@qq.com"
	t.Cleanup(func() {
		DeleteKey(email, PasswordResetPurpose)
	})

	RegisterVerificationCodeWithKey(email, "reset-secret-1", PasswordResetPurpose)
	assert.True(t, ConsumeCodeWithKey(email, "reset-secret-1", PasswordResetPurpose))
	assert.False(t, ConsumeCodeWithKey(email, "reset-secret-1", PasswordResetPurpose), "consumed code must not replay")

	RegisterVerificationCodeWithKey(email, "reset-secret-2", PasswordResetPurpose)
	for range VerificationMaxAttempts {
		assert.False(t, ConsumeCodeWithKey(email, "wrong-token", PasswordResetPurpose))
	}
	assert.False(t, ConsumeCodeWithKey(email, "reset-secret-2", PasswordResetPurpose), "code must be invalidated after max failed attempts")

	RegisterVerificationCodeWithKey(email, "reset-secret-3", PasswordResetPurpose)
	verificationMutex.Lock()
	entry := verificationMap[PasswordResetPurpose+email]
	entry.time = time.Now().Add(-time.Duration(VerificationValidMinutes)*time.Minute - time.Second)
	verificationMap[PasswordResetPurpose+email] = entry
	verificationMutex.Unlock()
	assert.False(t, ConsumeCodeWithKey(email, "reset-secret-3", PasswordResetPurpose), "expired code must be rejected")
}

func TestDeleteKeyIfMatchPreservesNewerCodeAttempts(t *testing.T) {
	email := "delete-if-match@qq.com"
	t.Cleanup(func() {
		DeleteKey(email, PasswordResetPurpose)
	})

	RegisterVerificationCodeWithKey(email, "newer-secret", PasswordResetPurpose)
	for range VerificationMaxAttempts + 2 {
		assert.False(t, DeleteKeyIfMatch(email, "stale-secret", PasswordResetPurpose))
	}
	assert.True(t, ConsumeCodeWithKey(email, "newer-secret", PasswordResetPurpose), "mismatched cleanup must not burn attempts or revoke newer code")

	RegisterVerificationCodeWithKey(email, "revoked-secret", PasswordResetPurpose)
	assert.True(t, DeleteKeyIfMatch(email, "revoked-secret", PasswordResetPurpose))
	assert.False(t, VerifyCodeWithKey(email, "revoked-secret", PasswordResetPurpose))
}
