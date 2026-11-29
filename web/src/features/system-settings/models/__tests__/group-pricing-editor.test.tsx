import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { USD_PRICING_CURRENCY } from '@/features/model-pricing/currency'

import { GroupPricingEditor } from '../group-pricing-editor'

afterEach(() => {
  cleanup()
})

function GroupPricingEditorHarness(props: {
  groups: string[]
  groupRatio: Record<string, number>
  initialExpressions?: Record<string, string>
}) {
  const [expressions, setExpressions] = useState<Record<string, string>>(
    props.initialExpressions ?? {}
  )

  return (
    <GroupPricingEditor
      modelName='gpt-image-2.6-sunburst'
      groups={props.groups}
      groupRatio={props.groupRatio}
      expressions={expressions}
      onChange={setExpressions}
      defaultExpression='tier("base", p * 1 + c * 2)'
      currency={USD_PRICING_CURRENCY}
    >
      <div>Default form</div>
    </GroupPricingEditor>
  )
}

describe('GroupPricingEditor add-group menu', () => {
  it('expands the add-group menu beyond the trigger width so long group labels are not clipped', async () => {
    const user = userEvent.setup()
    const longGroup = 'Claude Max 「0注 企业」'

    render(
      <GroupPricingEditor
        modelName='gpt-image-2.6-sunburst'
        groups={[longGroup, 'GPT UltraFast「企业」']}
        groupRatio={{ [longGroup]: 0.55, 'GPT UltraFast「企业」': 0.75 }}
        expressions={{}}
        onChange={vi.fn()}
        defaultExpression='tier("base", p * 1 + c * 2)'
        currency={USD_PRICING_CURRENCY}
      >
        <div>Default form</div>
      </GroupPricingEditor>
    )

    await user.click(
      screen.getByRole('combobox', { name: 'Add group pricing' })
    )

    const popup = document.querySelector<HTMLElement>(
      '[data-slot="select-content"]'
    )
    expect(popup).not.toBeNull()
    expect(popup).not.toHaveClass('w-(--anchor-width)')
    expect(popup).toHaveClass(
      'w-max',
      'min-w-[max(16rem,var(--anchor-width))]',
      'max-w-[min(28rem,calc(100vw-2rem))]'
    )

    const longOption = screen.getByRole('option', {
      name: `${longGroup} (0.55x)`,
    })
    expect(longOption).toBeVisible()
    expect(longOption).toHaveAttribute('title', `${longGroup} (0.55x)`)
  })

  it('adds and activates a group pricing override when selecting an option from the menu', async () => {
    const user = userEvent.setup()
    const targetGroup = 'Claude Max 「0注 企业」'

    render(
      <GroupPricingEditorHarness
        groups={[targetGroup, 'default']}
        groupRatio={{ [targetGroup]: 0.55, default: 1 }}
      />
    )

    await user.click(
      screen.getByRole('combobox', { name: 'Add group pricing' })
    )
    await user.click(
      screen.getByRole('option', { name: `${targetGroup} (0.55x)` })
    )

    expect(screen.getByRole('tab', { name: targetGroup })).toHaveAttribute(
      'aria-selected',
      'true'
    )
  })
})
