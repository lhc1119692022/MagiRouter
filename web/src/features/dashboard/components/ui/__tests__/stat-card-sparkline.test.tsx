import { cleanup, fireEvent, render } from '@testing-library/react'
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

  it('shows vertical guide, active point, and detail tooltip on pointer hover and keyboard navigation', () => {
    const points = [
      {
        label: 'Dec 2, 2026',
        headline: '$0.12',
        rows: [
          { label: 'Spend', value: '$0.12', color: '#00B894' },
          { label: 'Requests', value: '5', color: '#2E8CFF' },
        ],
      },
      {
        label: 'Dec 3, 2026',
        headline: '$0.48',
        rows: [
          { label: 'Spend', value: '$0.48', color: '#00B894' },
          { label: 'Requests', value: '18', color: '#2E8CFF' },
        ],
      },
      {
        label: 'Dec 4, 2026',
        headline: '$0',
        rows: [
          { label: 'Spend', value: '$0', color: '#00B894' },
          { label: 'Requests', value: '0', color: '#2E8CFF' },
        ],
      },
    ]

    const { container, getByRole, queryByRole } = render(
      <LineSparkline
        values={[12, 48, 0]}
        points={points}
        ariaLabel='Today spend trend'
        tone='accent-1'
      />
    )

    const group = getByRole('group', { name: 'Today spend trend' })
    group.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        right: 204,
        bottom: 34,
        width: 204,
        height: 34,
        x: 0,
        y: 0,
        toJSON: () => {},
      }) as DOMRect

    expect(queryByRole('tooltip')).toBeNull()

    fireEvent.pointerMove(group, { clientX: 100 })
    const tooltip = getByRole('tooltip')
    expect(tooltip).toHaveTextContent('Dec 3, 2026')
    expect(tooltip).toHaveTextContent('$0.48')
    expect(tooltip).toHaveTextContent('Requests')
    expect(tooltip).toHaveTextContent('18')
    expect(
      container.querySelector('[data-sparkline-guide="true"]')
    ).not.toBeNull()
    expect(
      container.querySelector('[data-sparkline-active-dot="true"]')
    ).not.toBeNull()

    fireEvent.keyDown(group, { key: 'ArrowRight' })
    expect(getByRole('tooltip')).toHaveTextContent('Dec 4, 2026')
    expect(getByRole('tooltip')).toHaveTextContent('$0')

    fireEvent.pointerLeave(group)
    expect(queryByRole('tooltip')).toBeNull()
  })
})
