import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { LineSparkline } from '../stat-card'

afterEach(() => {
  cleanup()
})

describe('LineSparkline', () => {
  it('renders a smooth monotone cubic curve with an endpoint ring and no area gradient fill', () => {
    const { container } = render(
      <LineSparkline values={[10, 45, 20, 60, 0, 0]} tone='accent-1' />
    )
    const path = container.querySelector('svg path')
    expect(path).not.toBeNull()
    expect(path?.getAttribute('d')).toContain(' C ')
    expect(container.querySelector('linearGradient')).toBeNull()
    const dot = container.querySelector('[data-sparkline-dot="true"]')
    expect(dot).not.toBeNull()
  })

  it('keeps flat zero and single-value series cleanly aligned without NaN coordinates', () => {
    const { container: zeroContainer } = render(
      <LineSparkline values={[0, 0, 0, 0]} tone='accent-2' />
    )
    const zeroPath = zeroContainer.querySelector('svg path')
    const zeroDot = zeroContainer.querySelector<HTMLElement>(
      '[data-sparkline-dot="true"]'
    )
    expect(zeroPath?.getAttribute('d')).toBeTruthy()
    expect(zeroPath?.getAttribute('d')).not.toContain('NaN')
    expect(Number.parseFloat(zeroDot?.style.top ?? '0')).toBeGreaterThan(50)

    const { container: singleContainer } = render(
      <LineSparkline values={[42]} tone='accent-3' />
    )
    const singlePath = singleContainer.querySelector('svg path')
    const singleDot = singleContainer.querySelector<HTMLElement>(
      '[data-sparkline-dot="true"]'
    )
    expect(singlePath?.getAttribute('d')).toMatch(/^M 0 18 L 160 18$/)
    expect(singleDot?.style.top).toBe('50%')
  })
})
