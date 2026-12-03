import { describe, expect, test } from 'vitest'

import type { SystemStatus } from '@/features/auth/types'

import {
  getConfiguredGroupOrder,
  sortGroupNamesByOrder,
  sortItemsByGroupOrder,
} from '../group-order'

describe('group-order utilities', () => {
  test('extracts configured multiplier group order from top-level or nested status payload', () => {
    expect(
      getConfiguredGroupOrder({
        pricing_filter_order: {
          groups: ['GPT Pro 「企业」', 'Claude Max 「0注 企业」'],
        },
      } as SystemStatus)
    ).toEqual(['GPT Pro 「企业」', 'Claude Max 「0注 企业」'])

    expect(
      getConfiguredGroupOrder({
        data: {
          pricing_filter_order: {
            groups: [' 「生图」专线 ', 'GPT Team', '「生图」专线'],
          },
        },
      } as SystemStatus)
    ).toEqual(['「生图」专线', 'GPT Team'])

    expect(getConfiguredGroupOrder(null)).toEqual([])
  })

  test('orders configured groups first, pins special entries at the top, and preserves fallback order for unconfigured groups', () => {
    const raw = [
      'Claude AWS 「逆向」',
      'Claude Max 「0注 企业」',
      'GPT Pro 「企业」',
      'auto',
      '测试',
    ]
    const configured = ['GPT Pro 「企业」', 'Claude Max 「0注 企业」']

    expect(
      sortGroupNamesByOrder(raw, configured, { pinFirst: ['auto'] })
    ).toEqual([
      'auto',
      'GPT Pro 「企业」',
      'Claude Max 「0注 企业」',
      'Claude AWS 「逆向」',
      '测试',
    ])
  })

  test('sorts option objects stably by configured group order', () => {
    const options = [
      { value: 'Claude AWS 「逆向」', ratio: 0.55 },
      { value: 'GPT UltraFast 「特惠」', ratio: 0.25 },
      { value: 'Claude Max 「0注 企业」', ratio: 1.1 },
    ]

    expect(
      sortItemsByGroupOrder(options, (item) => item.value, [
        'Claude Max 「0注 企业」',
        'GPT UltraFast 「特惠」',
      ]).map((item) => item.value)
    ).toEqual([
      'Claude Max 「0注 企业」',
      'GPT UltraFast 「特惠」',
      'Claude AWS 「逆向」',
    ])
  })
})
