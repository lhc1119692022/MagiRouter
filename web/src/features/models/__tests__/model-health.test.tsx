import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { ModelSquareStatus } from '../components/model-square-status'
import { evaluateModelHealth } from '../lib/model-health'
import type { Model } from '../types'

afterEach(() => {
  cleanup()
})

function makeModel(overrides: Partial<Model> = {}): Model {
  return {
    id: 67,
    model_name: 'seedream-5.5',
    description: 'Image model',
    tags: '@mr:catalog:v1=image',
    vendor_id: 4,
    status: 1,
    sync_official: 1,
    created_time: 0,
    updated_time: 0,
    name_rule: 0,
    configured_channel_count: 1,
    square_state: 'unavailable',
    ...overrides,
  }
}

describe('model health and square status for unexposed channel groups', () => {
  it('flags enabled channels bound only to unexposed groups distinctly from missing channels', () => {
    const withUnexposedChannel = makeModel({
      bound_channels: [{ name: 'EzAI Seedream', type: 1 }],
      enable_groups: ['「生图」特惠'],
    })
    const health = evaluateModelHealth(withUnexposedChannel, undefined, {
      canPrice: false,
      pricingLoaded: true,
    })
    expect(health.issues).toContainEqual(
      expect.objectContaining({
        code: 'no_available_channel',
        titleKey: 'Groups not visible in model square',
        descriptionKey:
          'Enabled channels only belong to groups not visible in the model square. This model will not appear in the model square.',
      })
    )

    render(<ModelSquareStatus model={withUnexposedChannel} detail />)
    expect(
      screen.getByText(
        'Enabled channels only belong to groups not visible in the model square. This model will not appear in the model square.'
      )
    ).toBeVisible()
  })

  it('keeps the standard unavailable message when no enabled channel exists', () => {
    const withoutChannel = makeModel({
      bound_channels: [],
      enable_groups: [],
    })
    const health = evaluateModelHealth(withoutChannel, undefined, {
      canPrice: false,
      pricingLoaded: true,
    })
    expect(health.issues).toContainEqual(
      expect.objectContaining({
        code: 'no_available_channel',
        titleKey: 'No available channel',
        descriptionKey:
          'No enabled channel currently serves this model, so it will not appear in the model square.',
      })
    )
  })
})
