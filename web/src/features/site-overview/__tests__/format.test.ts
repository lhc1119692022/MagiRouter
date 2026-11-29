import { describe, expect, it } from 'vitest'

import { toIntlLocale } from '@/i18n/languages'

import {
  formatOverviewMoneyDelta,
  formatRateDeltaPercent,
  formatSignedCompactNumber,
  formatSignedIntDelta,
} from '../lib/format'

describe('site-overview delta formatters', () => {
  it.each(['en', 'zhCN', 'zhTW', 'fr', 'ru', 'ja', 'vi', 'invalid-locale'])(
    'formats signed numeric and rate deltas safely for %s',
    (language) => {
      const locale = toIntlLocale(language)
      const money = formatOverviewMoneyDelta(1250.5, '$', locale)
      const compact = formatSignedCompactNumber(-12500, locale)
      const count = formatSignedIntDelta(18, locale)
      const rate = formatRateDeltaPercent(-1.99, locale)

      expect(money).toMatch(/^\+\$/)
      expect(money).not.toContain('%')
      expect(compact).toMatch(/^-/)
      expect(compact).not.toContain('%')
      expect(count).toBe('+18')
      expect(rate).toMatch(/^-1[.,]99%$/)
    }
  )

  it('returns null for zero, near-zero, and non-finite deltas', () => {
    expect(formatOverviewMoneyDelta(0, '$', 'en-US')).toBeNull()
    expect(formatOverviewMoneyDelta(0.001, '$', 'en-US')).toBeNull()
    expect(formatOverviewMoneyDelta(null, '$', 'en-US')).toBeNull()
    expect(formatSignedCompactNumber(0, 'en-US')).toBeNull()
    expect(formatSignedCompactNumber(Number.NaN, 'en-US')).toBeNull()
    expect(formatSignedIntDelta(0, 'en-US')).toBeNull()
    expect(formatRateDeltaPercent(0, 'en-US')).toBeNull()
    expect(formatRateDeltaPercent(0.001, 'en-US')).toBeNull()
    expect(formatRateDeltaPercent(undefined, 'en-US')).toBeNull()
  })
})
