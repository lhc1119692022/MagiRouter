/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { zodResolver } from '@hookform/resolvers/zod'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useMemo, useState } from 'react'
import { useForm } from 'react-hook-form'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { USD_PRICING_CURRENCY } from '@/features/model-pricing/currency'
import { api } from '@/lib/api'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { positiveIntegerSchema } from '../../utils/numeric-field'
import { GroupPricingEditor } from '../group-pricing-editor'
import {
  sortGroupPricingRows,
  type GroupPricingRow,
} from '../group-pricing-rows'
import { GroupRatioForm } from '../group-ratio-form'
import { GroupSaveConfirmDialog } from '../group-save-confirm-dialog'
import { RatioSettingsCard } from '../ratio-settings-card'

const defaults = {
  GroupRatio: '{"default":1,"vip":0.8}',
  TopupGroupRatio: '{"vip":1.2}',
  UserUsableGroups: '{"default":"Standard access","vip":"Premium access"}',
  GroupGroupRatio: '{}',
  AutoGroups: '["default","vip"]',
  MaxTokenAutoGroups: 5,
  DefaultUseAutoGroup: false,
  GroupSpecialUsableGroup: '{}',
  UserManagementGroups: '{}',
}

const schema = z.object({
  GroupRatio: z.string(),
  TopupGroupRatio: z.string(),
  UserUsableGroups: z.string(),
  GroupGroupRatio: z.string(),
  AutoGroups: z.string(),
  MaxTokenAutoGroups: positiveIntegerSchema('Enter a positive integer'),
  DefaultUseAutoGroup: z.boolean(),
  GroupSpecialUsableGroup: z.string(),
  UserManagementGroups: z.string(),
})

const defaultModelDefaults = {
  ModelPrice: '{}',
  ModelRatio: '{}',
  CacheRatio: '{}',
  CreateCacheRatio: '{}',
  CompletionRatio: '{}',
  ImageRatio: '{}',
  AudioRatio: '{}',
  AudioCompletionRatio: '{}',
  ExposeRatioEnabled: false,
  BillingMode: '{}',
  BillingExpr: '{}',
  PluginBillingExpr: '{}',
}

function Fixture(props: {
  onSave?: (values: typeof defaults) => Promise<void>
  initial?: Partial<typeof defaults>
  isSaving?: boolean
}) {
  const [actions, setActions] = useState<HTMLDivElement | null>(null)
  const form = useForm({
    defaultValues: { ...defaults, ...props.initial },
    resolver: zodResolver(schema),
  })
  return (
    <SettingsPageProvider actionsContainer={actions}>
      <div ref={setActions} />
      <GroupRatioForm
        form={form}
        onSave={props.onSave ?? (async () => {})}
        isSaving={props.isSaving ?? false}
      />
    </SettingsPageProvider>
  )
}

function RatioCardFixture(props: {
  initial?: Partial<typeof defaults>
  queryClient: QueryClient
}) {
  const [actions, setActions] = useState<HTMLDivElement | null>(null)
  const groupDefaults = useMemo(
    () => ({ ...defaults, ...props.initial }),
    [props.initial]
  )
  return (
    <QueryClientProvider client={props.queryClient}>
      <SettingsPageProvider actionsContainer={actions}>
        <div ref={setActions} />
        <RatioSettingsCard
          modelDefaults={defaultModelDefaults}
          groupDefaults={groupDefaults}
          toolPricesDefault='{}'
          visibleTabs={['groups']}
        />
      </SettingsPageProvider>
    </QueryClientProvider>
  )
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('group settings workspace', () => {
  it('filters by description and clears search without discarding edits', async () => {
    const user = userEvent.setup()
    render(<Fixture />)
    const search = screen.getByRole('textbox', {
      name: 'Search groups by name or description',
    })
    await user.type(search, 'PREMIUM')
    expect(screen.getAllByRole('textbox', { name: 'Group name' })).toHaveLength(
      1
    )
    expect(screen.getByRole('textbox', { name: 'Group name' })).toHaveValue(
      'vip'
    )
    await user.clear(screen.getByRole('spinbutton', { name: 'Ratio' }))
    await user.type(screen.getByRole('spinbutton', { name: 'Ratio' }), '0.6')
    await user.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(screen.getAllByRole('textbox', { name: 'Group name' })).toHaveLength(
      2
    )
    expect(screen.getAllByRole('spinbutton', { name: 'Ratio' })[1]).toHaveValue(
      0.6
    )
    await user.type(search, 'missing')
    expect(screen.getByText('No results found')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Add group' }))
    expect(search).toHaveValue('')
    expect(
      screen
        .getAllByRole<HTMLInputElement>('textbox', { name: 'Group name' })
        .map((input) => input.value)
    ).toEqual(['group_1', 'default', 'vip'])
    expect(screen.getAllByRole('spinbutton', { name: 'Ratio' })[2]).toHaveValue(
      0.6
    )
  })

  it('prepends consecutive new groups and saves them without changing existing settings', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async (_values: typeof defaults) => {})
    render(<Fixture onSave={onSave} />)

    await user.click(screen.getByRole('button', { name: 'Add group' }))
    await user.click(screen.getByRole('button', { name: 'Add group' }))
    expect(
      screen
        .getAllByRole<HTMLInputElement>('textbox', { name: 'Group name' })
        .map((input) => input.value)
    ).toEqual(['group_2', 'group_1', 'default', 'vip'])

    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const saved = onSave.mock.calls[0][0]
    expect(JSON.parse(saved.GroupRatio)).toEqual({
      group_2: 1,
      group_1: 1,
      default: 1,
      vip: 0.8,
    })
    expect(JSON.parse(saved.UserUsableGroups)).toEqual({
      group_2: '',
      group_1: '',
      default: 'Standard access',
      vip: 'Premium access',
    })
    expect(JSON.parse(saved.TopupGroupRatio)).toEqual({ vip: 1.2 })
    expect(saved.AutoGroups).toBe(defaults.AutoGroups)
  })

  it('keeps unfinished visibility rules while switching sections and supports keyboard tabs', async () => {
    const user = userEvent.setup()
    render(
      <Fixture
        initial={{
          GroupSpecialUsableGroup: '{"vip":{"+:default":"Standard"}}',
        }}
      />
    )
    const pricing = screen.getByRole('tab', { name: 'Pricing groups' })
    pricing.focus()
    await user.keyboard('{ArrowRight}{Enter}')
    expect(
      screen.getByRole('tab', { name: 'Special ratio rules' })
    ).toHaveAttribute('aria-selected', 'true')
    expect(
      screen.queryByRole('table', { name: 'Pricing groups' })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Group visibility' }))
    await user.click(screen.getByRole('button', { name: 'Add rule' }))
    expect(
      screen.getAllByRole('combobox', { name: 'Group name' })
    ).toHaveLength(2)
    await user.click(pricing)
    await user.click(screen.getByRole('tab', { name: 'Group visibility' }))
    expect(
      screen.getAllByRole('combobox', { name: 'Group name' })
    ).toHaveLength(2)
    const toggle = screen.getByRole('button', { name: 'Rules for vip' })
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await user.click(screen.getByRole('button', { name: 'Add rule' }))
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
  })

  it('reorders and removes auto groups with named controls and saves across sections', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async (_values: typeof defaults) => {})
    render(<Fixture onSave={onSave} />)
    await user.click(screen.getByRole('tab', { name: 'Auto group order' }))
    const list = screen.getByRole('list', { name: 'Auto group order' })
    expect(
      screen.getByRole('button', { name: 'Move default up' })
    ).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Move vip down' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Move vip up' }))
    expect(within(list).getAllByRole('listitem')[0]).toHaveTextContent('vip')
    await user.click(
      screen.getByRole('switch', { name: 'Default to auto groups' })
    )
    await user.click(screen.getByRole('button', { name: 'Remove default' }))
    expect(screen.getByRole('button', { name: 'Move vip up' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Move vip down' })).toBeDisabled()
    await user.click(screen.getByRole('tab', { name: 'Pricing groups' }))
    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect(onSave.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        AutoGroups: '[\n  "vip"\n]',
        DefaultUseAutoGroup: true,
      })
    )
  })

  it('reorders from the drag handle with arrow keys, preserves unknown groups and saves the new order', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async (_values: typeof defaults) => {})
    render(
      <Fixture
        onSave={onSave}
        initial={{
          AutoGroups: '["default","vip","retired"]',
          MaxTokenAutoGroups: 1,
        }}
      />
    )
    await user.click(screen.getByRole('tab', { name: 'Auto group order' }))
    const list = screen.getByRole('list', { name: 'Auto group order' })
    const handle = screen.getByRole('button', {
      name: 'Drag default to reorder',
    })
    handle.focus()
    await user.keyboard('{ArrowUp}')
    expect(within(list).getAllByRole('listitem')[0]).toHaveTextContent(
      'default'
    )
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}')
    expect(within(list).getAllByRole('listitem')[2]).toHaveTextContent(
      'default'
    )
    expect(handle).toHaveFocus()
    await user.keyboard('{ArrowUp}')
    expect(within(list).getAllByRole('listitem')[1]).toHaveTextContent(
      'default'
    )
    expect(screen.getByText('Not in pricing table')).toBeVisible()
    await user.click(screen.getByRole('tab', { name: 'Pricing groups' }))
    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect(JSON.parse(onSave.mock.calls[0][0].AutoGroups)).toEqual([
      'vip',
      'default',
      'retired',
    ])
  })

  it('keeps a single auto group unchanged when using its drag handle keyboard controls', async () => {
    const user = userEvent.setup()
    render(<Fixture initial={{ AutoGroups: '["default"]' }} />)
    await user.click(screen.getByRole('tab', { name: 'Auto group order' }))
    const handle = screen.getByRole('button', {
      name: 'Drag default to reorder',
    })
    handle.focus()
    await user.keyboard('{ArrowUp}{ArrowDown}')
    const list = screen.getByRole('list', { name: 'Auto group order' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(1)
    expect(within(list).getByRole('listitem')).toHaveTextContent('default')
    expect(handle).toHaveFocus()
    expect(
      screen.getByRole('button', { name: 'Move default up' })
    ).toBeDisabled()
    expect(
      screen.getByRole('button', { name: 'Move default down' })
    ).toBeDisabled()
  })

  it('opens the auto section and focuses its invalid limit when saving from another section', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async (_values: typeof defaults) => {})
    render(<Fixture onSave={onSave} />)
    await user.click(screen.getByRole('tab', { name: 'Auto group order' }))
    fireEvent.change(
      screen.getByRole('spinbutton', {
        name: 'Maximum custom groups per token',
      }),
      { target: { value: '0' } }
    )
    await user.click(screen.getByRole('tab', { name: 'Pricing groups' }))
    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    await waitFor(() =>
      expect(
        screen.getByRole('tab', { name: 'Auto group order' })
      ).toHaveAttribute('aria-selected', 'true')
    )
    const input = screen.getByRole('spinbutton', {
      name: 'Maximum custom groups per token',
    })
    expect(input).toHaveAttribute('aria-invalid', 'true')
    await waitFor(() => expect(input).toHaveFocus())
    expect(screen.getByText('Enter a positive integer')).toBeVisible()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('shows empty state guidance and disables save during a pending request', async () => {
    const user = userEvent.setup()
    render(
      <Fixture
        isSaving
        initial={{
          GroupRatio: '{}',
          TopupGroupRatio: '{}',
          UserUsableGroups: '{}',
          AutoGroups: '[]',
        }}
      />
    )
    expect(
      screen.getByText('No groups yet. Add a group to get started.')
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'Saving...' })).toBeDisabled()
    await user.click(screen.getByRole('tab', { name: 'Special ratio rules' }))
    expect(
      screen.getByText('Base group ratios apply until you add an override.')
    ).toBeVisible()
    await user.click(screen.getByRole('tab', { name: 'Auto group order' }))
    expect(screen.getByText('No auto groups configured')).toBeVisible()
  })

  it('preserves pricing edits when switching between visual and JSON editors', async () => {
    const user = userEvent.setup()
    render(<Fixture />)
    await user.clear(
      screen.getAllByRole('textbox', { name: 'Group description' })[1]
    )
    await user.type(
      screen.getAllByRole('textbox', { name: 'Group description' })[1],
      'Updated description'
    )
    await user.click(screen.getByRole('button', { name: 'Switch to JSON' }))
    await user.click(screen.getByRole('button', { name: 'Switch to Visual' }))
    expect(
      screen.getAllByRole('textbox', { name: 'Group description' })[1]
    ).toHaveValue('Updated description')
  })

  it('toggles a group to user management only, updates serialized fields, and restores ratio and selectability when toggled back', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async (_values: typeof defaults) => {})
    render(
      <Fixture
        onSave={onSave}
        initial={{
          GroupRatio: '{"default":1.5,"vip":0.8}',
          TopupGroupRatio: '{"default":1.1,"vip":1.2}',
        }}
      />
    )

    const defaultRow = screen.getByDisplayValue('default').closest('tr')
    expect(defaultRow).not.toBeNull()
    const rowScope = within(defaultRow as HTMLTableRowElement)

    expect(rowScope.getByRole('spinbutton', { name: 'Ratio' })).toHaveValue(1.5)
    expect(
      rowScope.getByRole('checkbox', { name: 'User selectable' })
    ).toBeChecked()
    expect(
      rowScope.getByRole('textbox', { name: 'Group description' })
    ).toHaveValue('Standard access')

    const userManagementCheckbox = rowScope.getByRole('checkbox', {
      name: 'User management only',
    })
    await user.click(userManagementCheckbox)

    expect(userManagementCheckbox).toBeChecked()
    expect(
      rowScope.queryByRole('spinbutton', { name: 'Ratio' })
    ).not.toBeInTheDocument()
    expect(
      rowScope.queryByRole('checkbox', { name: 'User selectable' })
    ).not.toBeInTheDocument()
    expect(
      rowScope.getByRole('spinbutton', { name: 'Top-up ratio' })
    ).toHaveValue(1.1)
    expect(
      rowScope.getByRole('textbox', { name: 'Group description' })
    ).toHaveValue('Standard access')

    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    const savedWhenUserManaged = onSave.mock.calls[0][0]
    expect(JSON.parse(savedWhenUserManaged.GroupRatio)).toEqual({ vip: 0.8 })
    expect(JSON.parse(savedWhenUserManaged.UserUsableGroups)).toEqual({
      vip: 'Premium access',
    })
    expect(JSON.parse(savedWhenUserManaged.TopupGroupRatio)).toEqual({
      default: 1.1,
      vip: 1.2,
    })
    expect(JSON.parse(savedWhenUserManaged.UserManagementGroups)).toEqual({
      default: 'Standard access',
    })

    await user.click(userManagementCheckbox)

    expect(userManagementCheckbox).not.toBeChecked()
    expect(rowScope.getByRole('spinbutton', { name: 'Ratio' })).toHaveValue(1.5)
    expect(
      rowScope.getByRole('checkbox', { name: 'User selectable' })
    ).toBeChecked()

    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2))
    const savedWhenRestored = onSave.mock.calls[1][0]
    expect(JSON.parse(savedWhenRestored.GroupRatio)).toEqual({
      default: 1.5,
      vip: 0.8,
    })
    expect(JSON.parse(savedWhenRestored.UserUsableGroups)).toEqual({
      default: 'Standard access',
      vip: 'Premium access',
    })
    expect(JSON.parse(savedWhenRestored.UserManagementGroups)).toEqual({})
  })

  it('treats user-management-only groups as user groups while excluding them from billing and auto targets', async () => {
    const user = userEvent.setup()
    render(
      <Fixture
        initial={{
          GroupRatio: '{"standard":1,"vip_line":0.8}',
          TopupGroupRatio: '{"default":1.1}',
          UserUsableGroups: '{"standard":"Standard access"}',
          UserManagementGroups:
            '{"default":"Default user tier","member":"Member tier"}',
          GroupGroupRatio: '{"standard":{"default":0.5}}',
          GroupSpecialUsableGroup:
            '{"default":{"+:vip_line":"VIP line"},"standard":{"+:default":"Legacy target"}}',
          AutoGroups: '["default","standard"]',
        }}
      />
    )

    const pricingTable = screen.getByRole('table', { name: 'Pricing groups' })
    const defaultRow = within(pricingTable)
      .getByDisplayValue('default')
      .closest('tr')
    expect(defaultRow).not.toBeNull()
    await user.click(
      within(defaultRow as HTMLTableRowElement).getByRole('button', {
        name: 'Details',
      })
    )
    const detailDialog = screen.getByRole('dialog')
    expect(within(detailDialog).getByText('User management only')).toBeVisible()
    expect(
      within(detailDialog).getByText('Effective billing groups')
    ).toBeVisible()
    expect(within(detailDialog).getByText('standard')).toBeVisible()
    expect(within(detailDialog).getByText('vip_line')).toBeVisible()
    expect(within(detailDialog).queryByText('member')).not.toBeInTheDocument()
    await user.keyboard('{Escape}')

    await user.click(screen.getByRole('tab', { name: 'Special ratio rules' }))
    await user.click(screen.getByRole('button', { name: 'Rules for standard' }))
    const overridesPanel = screen.getByRole('tabpanel', {
      name: 'Special ratio rules',
    })
    expect(
      within(overridesPanel).getByText('User management only')
    ).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Add user group' }))
    const addUserDialog = screen.getByRole('dialog')
    const userGroupPicker = within(addUserDialog).getByRole('combobox', {
      name: 'Select a group',
    })
    await user.click(userGroupPicker)
    const userGroupOptions = screen
      .getAllByRole('option')
      .map((option) => option.textContent)
    expect(userGroupOptions).toContain('default')
    expect(userGroupOptions).toContain('member')
    expect(userGroupOptions).toContain('standard')
    await user.click(screen.getByRole('option', { name: 'default' }))
    await user.click(within(addUserDialog).getByRole('button', { name: 'Add' }))

    const defaultRulesHeader = screen
      .getByRole('button', { name: 'Rules for default' })
      .closest('div')
    expect(defaultRulesHeader).not.toBeNull()
    await user.click(
      within(defaultRulesHeader as HTMLDivElement).getByRole('button', {
        name: 'Add ratio override',
      })
    )
    const overrideDialog = screen.getByRole('dialog')
    await user.click(
      within(overrideDialog).getByRole('combobox', { name: 'Select a group' })
    )
    const billingTargetOptions = screen
      .getAllByRole('option')
      .map((option) => option.textContent)
    expect(billingTargetOptions).toContain('standard')
    expect(billingTargetOptions).toContain('vip_line')
    expect(billingTargetOptions).not.toContain('default')
    expect(billingTargetOptions).not.toContain('member')
    await user.keyboard('{Escape}{Escape}')

    await user.click(screen.getByRole('tab', { name: 'Group visibility' }))
    const visibilityPanel = screen.getByRole('tabpanel', {
      name: 'Group visibility',
    })
    expect(
      within(visibilityPanel).getByText('User management only')
    ).toBeVisible()
    const visibilityPicker = within(visibilityPanel).getByRole('combobox', {
      name: 'Add rules for a user group',
    })
    await user.click(visibilityPicker)
    const visibilityUserOptions = screen
      .getAllByRole('option')
      .map((option) => option.textContent)
    expect(visibilityUserOptions).toContain('member')
    expect(visibilityUserOptions).toContain('vip_line')
    await user.keyboard('{Escape}')

    const defaultVisibilitySection = within(visibilityPanel)
      .getByRole('button', { name: 'Rules for default' })
      .closest('div')?.parentElement
    expect(defaultVisibilitySection).not.toBeNull()
    const targetCombo = within(
      defaultVisibilitySection as HTMLElement
    ).getByRole('combobox', { name: 'Group name' })
    await user.click(targetCombo)
    const visibilityTargetOptions = screen
      .getAllByRole('option')
      .map((option) => option.textContent)
    expect(visibilityTargetOptions).toContain('standard')
    expect(visibilityTargetOptions).toContain('vip_line')
    expect(visibilityTargetOptions).not.toContain('default')
    expect(visibilityTargetOptions).not.toContain('member')
    await user.keyboard('{Escape}')

    await user.click(screen.getByRole('tab', { name: 'Auto group order' }))
    const autoList = screen.getByRole('list', { name: 'Auto group order' })
    expect(within(autoList).getByText('User management only')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Remove default' }))
    await user.click(screen.getByRole('combobox', { name: 'Add group' }))
    const autoCandidates = screen
      .getAllByRole('option')
      .map((option) => option.textContent)
    expect(autoCandidates).toContain('vip_line')
    expect(autoCandidates).not.toContain('default')
    expect(autoCandidates).not.toContain('member')
  })

  it('persists group_ratio_setting.user_management_groups via atomic diff-only PUT /api/option/group_settings and invalidates group queries', async () => {
    const user = userEvent.setup()
    const putSpy = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true } })
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

    render(<RatioCardFixture queryClient={queryClient} />)

    const defaultRow = screen.getByDisplayValue('default').closest('tr')
    expect(defaultRow).not.toBeNull()
    await user.click(
      within(defaultRow as HTMLTableRowElement).getByRole('checkbox', {
        name: 'User management only',
      })
    )

    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )

    await waitFor(() => expect(putSpy).toHaveBeenCalledTimes(1))
    const [url, payload] = putSpy.mock.calls[0] as [
      string,
      { options: Record<string, unknown> },
    ]
    expect(url).toBe('/api/option/group_settings')
    expect(Object.keys(payload.options)).toEqual([
      'GroupRatio',
      'UserUsableGroups',
      'group_ratio_setting.user_management_groups',
    ])
    expect(
      JSON.parse(
        String(payload.options['group_ratio_setting.user_management_groups'])
      )
    ).toEqual({ default: 'Standard access' })
    expect(JSON.parse(String(payload.options.GroupRatio))).toEqual({ vip: 0.8 })
    expect(JSON.parse(String(payload.options.UserUsableGroups))).toEqual({
      vip: 'Premium access',
    })

    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['groups'] })
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['user-groups'] })
  })

  it('locks the default group from renaming or deletion and protects the last billing group', async () => {
    const user = userEvent.setup()
    render(
      <Fixture
        initial={{
          GroupRatio: '{"default":1}',
          TopupGroupRatio: '{}',
          UserUsableGroups: '{"default":"Default group"}',
        }}
      />
    )

    const defaultInput = screen.getByDisplayValue('default')
    expect(defaultInput).toBeDisabled()
    const defaultRow = defaultInput.closest('tr') as HTMLTableRowElement
    expect(
      within(defaultRow).getByRole('button', { name: 'Delete' })
    ).toBeDisabled()
    const defaultUmgCheckbox = within(defaultRow).getByRole('checkbox', {
      name: 'User management only',
    })
    expect(defaultUmgCheckbox).toHaveAttribute('aria-disabled', 'true')

    // Adding a second billing group enables toggling default to user-management-only,
    // while protecting the remaining billing group from deletion.
    await user.click(screen.getByRole('button', { name: 'Add group' }))
    expect(defaultUmgCheckbox).not.toHaveAttribute('aria-disabled', 'true')
    await user.click(defaultUmgCheckbox)

    const newGroupRow = screen
      .getByDisplayValue('group_1')
      .closest('tr') as HTMLTableRowElement
    expect(
      within(newGroupRow).getByRole('button', { name: 'Delete' })
    ).toBeDisabled()
    expect(
      within(newGroupRow).getByRole('checkbox', {
        name: 'User management only',
      })
    ).toHaveAttribute('aria-disabled', 'true')
  })

  it('blocks saving JSON when default is deleted or zero billing groups remain, and allows restoring default', async () => {
    const user = userEvent.setup()
    const putSpy = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true } })
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })

    render(<RatioCardFixture queryClient={queryClient} />)

    await user.click(screen.getByRole('button', { name: 'Switch to JSON' }))
    const groupRatioEditor = screen.getByRole('textbox', {
      name: 'Group ratios',
    })
    fireEvent.input(groupRatioEditor, { target: { value: '{"vip":0.8}' } })
    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )

    await waitFor(() =>
      expect(
        screen.getByText('The default group cannot be deleted')
      ).toBeVisible()
    )
    expect(putSpy).not.toHaveBeenCalled()

    // Switching back to visual shows the restore banner and lets the admin restore default.
    await user.click(screen.getByRole('button', { name: 'Switch to Visual' }))
    await user.click(
      screen.getByRole('button', { name: 'Restore default group' })
    )
    expect(screen.getByDisplayValue('default')).toBeDisabled()

    // Emptying GroupRatio while default is in UserManagementGroups is also blocked.
    await user.click(screen.getByRole('button', { name: 'Switch to JSON' }))
    const umgEditor = screen.getByRole('textbox', {
      name: 'User management only groups',
    })
    fireEvent.input(screen.getByRole('textbox', { name: 'Group ratios' }), {
      target: { value: '{}' },
    })
    fireEvent.input(umgEditor, {
      target: { value: '{"default":"Standard member"}' },
    })
    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    await waitFor(() =>
      expect(
        screen.getByText('At least one billing group must be kept')
      ).toBeVisible()
    )
    expect(putSpy).not.toHaveBeenCalled()
  })

  it('rejects reserved group names in UserManagementGroups JSON and prevents saving', async () => {
    const user = userEvent.setup()
    const putSpy = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true } })
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })

    render(<RatioCardFixture queryClient={queryClient} />)

    await user.click(screen.getByRole('button', { name: 'Switch to JSON' }))
    const editor = screen.getByRole('textbox', {
      name: 'User management only groups',
    })
    fireEvent.input(editor, { target: { value: '{"auto":"Reserved"}' } })
    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )

    await waitFor(() =>
      expect(
        screen.getByText(
          'Expected a JSON object mapping non-reserved group names to description strings'
        )
      ).toBeVisible()
    )
    expect(putSpy).not.toHaveBeenCalled()
  })

  it('allows inline editing of persisted group names and alias creation without locking, then previews and commits global sync on save', async () => {
    const user = userEvent.setup()
    const putSpy = vi
      .spyOn(api, 'put')
      .mockImplementation(async (url, body) => {
        if (url === '/api/option/group_settings') {
          const payload = body as {
            options: Record<string, unknown>
            renames?: Array<{ old_name: string; new_name: string }>
            dry_run?: boolean
          }
          const renames = payload.renames ?? []
          return {
            data: {
              success: true,
              message: '',
              data: {
                dry_run: Boolean(payload.dry_run),
                renames: renames.map((item) => ({
                  old_name: item.old_name,
                  new_name: item.new_name,
                  dry_run: Boolean(payload.dry_run),
                  channels: 3,
                  users: 4,
                  tokens: 5,
                  subscriptions: 1,
                  model_group_prices: 2,
                  updated_options: [
                    'GroupRatio',
                    'billing_setting.group_billing_expr',
                  ],
                })),
                total_channels: renames.length > 0 ? 3 : 0,
                total_users: renames.length > 0 ? 4 : 0,
                total_tokens: renames.length > 0 ? 5 : 0,
                total_subscriptions: renames.length > 0 ? 1 : 0,
                total_model_group_prices: renames.length > 0 ? 2 : 0,
                updated_options: [
                  'GroupRatio',
                  'billing_setting.group_billing_expr',
                ],
              },
            },
          }
        }
        return { data: { success: true } }
      })
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: {
          options: {
            'billing_setting.billing_mode': '{}',
            'billing_setting.billing_expr': '{}',
            'billing_setting.plugin_billing_expr': '{}',
            'billing_setting.group_billing_expr': '{}',
          },
          entries: [],
        },
      },
    })

    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

    render(<RatioCardFixture queryClient={queryClient} />)

    // Default stays locked, while persisted non-default groups are directly editable with no per-row Rename button.
    expect(screen.getByDisplayValue('default')).toBeDisabled()
    const vipInput = screen.getByDisplayValue('vip')
    expect(vipInput).toBeEnabled()
    const vipRow = vipInput.closest('tr') as HTMLTableRowElement
    expect(
      within(vipRow).queryByRole('button', { name: 'Rename' })
    ).not.toBeInTheDocument()

    // Adding a new group and typing an existing saved group name + suffix never locks the input.
    await user.click(screen.getByRole('button', { name: 'Add group' }))
    const newGroupInput = screen.getByDisplayValue('group_1')
    await user.clear(newGroupInput)
    await user.type(newGroupInput, 'vip')
    expect(newGroupInput).toBeEnabled()
    expect(newGroupInput).toHaveAttribute('aria-invalid', 'true')
    await user.type(newGroupInput, '_alias')
    expect(newGroupInput).toHaveValue('vip_alias')
    expect(newGroupInput).toHaveAttribute('aria-invalid', 'false')

    // Directly rename persisted vip -> gold and update its ratio in the same session.
    await user.clear(vipInput)
    await user.type(vipInput, 'gold')
    expect(within(vipRow).getByText('Renamed from vip')).toBeVisible()
    const vipRatioInput = within(vipRow).getByRole('spinbutton', {
      name: 'Ratio',
    })
    await user.clear(vipRatioInput)
    await user.type(vipRatioInput, '0.6')

    // Clicking Save opens the unified confirmation dialog and auto-runs dry_run preview.
    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Confirm group name changes')).toBeVisible()

    await waitFor(() =>
      expect(within(dialog).getByText('Impact preview')).toBeVisible()
    )
    expect(putSpy).toHaveBeenCalledWith(
      '/api/option/group_settings',
      expect.objectContaining({
        dry_run: true,
        renames: [{ old_name: 'vip', new_name: 'gold' }],
      })
    )

    await user.click(
      within(dialog).getByRole('button', { name: 'Confirm & sync all' })
    )
    await waitFor(() => {
      const commitCall = putSpy.mock.calls.find(
        ([url, payload]) =>
          url === '/api/option/group_settings' &&
          (payload as { dry_run?: boolean }).dry_run === false
      )
      expect(commitCall).toBeDefined()
      const commitPayload = commitCall?.[1] as {
        options: Record<string, string>
        renames: Array<{ old_name: string; new_name: string }>
      }
      expect(commitPayload.renames).toEqual([
        { old_name: 'vip', new_name: 'gold' },
      ])
      expect(JSON.parse(commitPayload.options.GroupRatio)).toEqual({
        vip_alias: 1,
        default: 1,
        gold: 0.6,
      })
    })

    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    expect(screen.queryByText('Renamed from vip')).not.toBeInTheDocument()
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['billing-groups'] })
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['pricing'] })
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['model-pricing-config'],
    })
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['channels'] })
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['users'] })
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['tokens'] })
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['models'] })
  })

  it('catches duplicate group names at save time, resolves them inline in the dialog without losing focus, and saves cleanly', async () => {
    const user = userEvent.setup()
    const putSpy = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true } })
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })

    render(<RatioCardFixture queryClient={queryClient} />)

    await user.click(screen.getByRole('button', { name: 'Add group' }))
    const newGroupInput = screen.getByDisplayValue('group_1')
    await user.clear(newGroupInput)
    await user.type(newGroupInput, 'vip')
    expect(newGroupInput).toBeEnabled()

    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Group name conflicts')).toBeVisible()
    expect(
      within(dialog).getByRole('button', { name: 'Confirm & save' })
    ).toBeDisabled()
    expect(putSpy).not.toHaveBeenCalled()

    // Append a suffix right inside the dialog — input stays mounted & focused across keystrokes.
    const conflictInputs = within(dialog).getAllByRole('textbox', {
      name: 'Resolve group name',
    })
    expect(conflictInputs).toHaveLength(2)
    await user.click(conflictInputs[0])
    await user.type(conflictInputs[0], '_pro')
    expect(conflictInputs[0]).toHaveValue('vip_pro')
    expect(conflictInputs[0]).toHaveFocus()

    const confirmButton = within(dialog).getByRole('button', {
      name: 'Confirm & save',
    })
    expect(confirmButton).toBeEnabled()
    await user.click(confirmButton)

    await waitFor(() => expect(putSpy).toHaveBeenCalledTimes(1))
    const [, payload] = putSpy.mock.calls[0] as [
      string,
      { options: Record<string, string>; renames?: unknown },
    ]
    expect(payload.renames).toBeUndefined()
    expect(JSON.parse(payload.options.GroupRatio)).toEqual({
      vip_pro: 1,
      default: 1,
      vip: 0.8,
    })
  })

  it('detects JSON group renames at save time and lets cancel discard dialog state without committing', async () => {
    const user = userEvent.setup()
    const putSpy = vi
      .spyOn(api, 'put')
      .mockImplementation(async (_url, body) => {
        const payload = body as {
          renames?: Array<{ old_name: string; new_name: string }>
          dry_run?: boolean
        }
        const renames = payload.renames ?? []
        return {
          data: {
            success: true,
            message: '',
            data: {
              dry_run: Boolean(payload.dry_run),
              renames: renames.map((item) => ({
                old_name: item.old_name,
                new_name: item.new_name,
                dry_run: Boolean(payload.dry_run),
                channels: 1,
                users: 2,
                tokens: 3,
                subscriptions: 0,
                model_group_prices: 1,
                updated_options: ['GroupRatio'],
              })),
              total_channels: 1,
              total_users: 2,
              total_tokens: 3,
              total_subscriptions: 0,
              total_model_group_prices: 1,
              updated_options: ['GroupRatio'],
            },
          },
        }
      })
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: {
          options: {
            'billing_setting.billing_mode': '{}',
            'billing_setting.billing_expr': '{}',
            'billing_setting.plugin_billing_expr': '{}',
            'billing_setting.group_billing_expr': '{}',
          },
          entries: [],
        },
      },
    })
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })

    render(<RatioCardFixture queryClient={queryClient} />)

    await user.click(screen.getByRole('button', { name: 'Switch to JSON' }))
    fireEvent.input(screen.getByRole('textbox', { name: 'Group ratios' }), {
      target: { value: '{"default":1,"gold":0.8}' },
    })
    fireEvent.input(
      screen.getByRole('textbox', { name: 'Selectable groups' }),
      {
        target: {
          value: '{"default":"Standard access","gold":"Premium access"}',
        },
      }
    )
    fireEvent.input(
      screen.getByRole('textbox', { name: 'Top-up group ratios' }),
      {
        target: { value: '{"gold":1.2}' },
      }
    )

    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    const dialog = await screen.findByRole('dialog')
    await waitFor(() =>
      expect(within(dialog).getByText('Impact preview')).toBeVisible()
    )

    // Canceling closes the dialog without committing.
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    expect(
      putSpy.mock.calls.some(
        ([, payload]) => (payload as { dry_run?: boolean }).dry_run === false
      )
    ).toBe(false)

    // Re-opening and confirming commits the JSON rename alignment.
    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    const reopened = await screen.findByRole('dialog')
    await waitFor(() =>
      expect(within(reopened).getByText('Impact preview')).toBeVisible()
    )
    await user.click(
      within(reopened).getByRole('button', { name: 'Confirm & sync all' })
    )
    await waitFor(() =>
      expect(putSpy).toHaveBeenCalledWith(
        '/api/option/group_settings',
        expect.objectContaining({
          dry_run: false,
          renames: [{ old_name: 'vip', new_name: 'gold' }],
        })
      )
    )
  })

  it('flags inactive groups in GroupPricingEditor while displaying real active billing group ratios', async () => {
    const user = userEvent.setup()
    render(
      <GroupPricingEditor
        modelName='gpt-5'
        groups={['default', 'gold']}
        groupRatio={{ default: 1, gold: 0.75 }}
        expressions={{
          legacy_vip: 'tier("base", p * 2 + c * 4)',
          gold: 'tier("base", p * 1.5 + c * 3)',
        }}
        onChange={vi.fn()}
        defaultExpression='tier("base", p * 1 + c * 2)'
        currency={USD_PRICING_CURRENCY}
      >
        <div>Default form</div>
      </GroupPricingEditor>
    )

    await user.click(screen.getByRole('tab', { name: 'gold' }))
    expect(
      screen.getByText(
        'Group pricing multiplies by group ratio (0.75x) on settlement.'
      )
    ).toBeVisible()

    await user.click(screen.getByRole('tab', { name: 'legacy_vip' }))
    expect(screen.getByText('Inactive group')).toBeVisible()
  })

  it('hides invalid rename targets from alignment until fixed in dialog and supports saving without global sync', async () => {
    const user = userEvent.setup()
    const putSpy = vi
      .spyOn(api, 'put')
      .mockImplementation(async (_url, body) => {
        const payload = body as {
          renames?: Array<{ old_name: string; new_name: string }>
          dry_run?: boolean
        }
        const renames = payload.renames ?? []
        return {
          data: {
            success: true,
            message: '',
            data: {
              dry_run: Boolean(payload.dry_run),
              renames: renames.map((item) => ({
                old_name: item.old_name,
                new_name: item.new_name,
                dry_run: Boolean(payload.dry_run),
                channels: 1,
                users: 1,
                tokens: 0,
                subscriptions: 0,
                model_group_prices: 0,
                updated_options: ['GroupRatio'],
              })),
              total_channels: renames.length,
              total_users: renames.length,
              total_tokens: 0,
              total_subscriptions: 0,
              total_model_group_prices: 0,
              updated_options: ['GroupRatio'],
            },
          },
        }
      })
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })

    render(<RatioCardFixture queryClient={queryClient} />)

    const vipInput = screen.getByDisplayValue('vip')
    await user.clear(vipInput)
    await user.type(vipInput, 'vip,2')
    expect(vipInput).toBeEnabled()
    expect(
      screen.getByText("Group name cannot contain commas or '::'")
    ).toBeVisible()

    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    const dialog = await screen.findByRole('dialog')
    expect(
      within(dialog).queryByText('Global name alignment')
    ).not.toBeInTheDocument()

    const conflictInput = within(dialog).getByRole('textbox', {
      name: 'Resolve group name',
    })
    await user.clear(conflictInput)
    await user.type(conflictInput, ' vip_pro ')

    await waitFor(() =>
      expect(within(dialog).getByText('Global name alignment')).toBeVisible()
    )
    expect(within(dialog).getByText('1 / 1')).toBeVisible()

    await user.click(
      within(dialog).getByRole('checkbox', {
        name: /Sync references globally for vip/,
      })
    )
    expect(within(dialog).getByText('0 / 1')).toBeVisible()
    expect(within(dialog).getByText('Replace without sync')).toBeVisible()

    await user.click(
      within(dialog).getByRole('button', { name: 'Confirm & save' })
    )
    await waitFor(() =>
      expect(
        putSpy.mock.calls.some(
          ([url, payload]) =>
            url === '/api/option/group_settings' &&
            !(payload as { dry_run?: boolean }).dry_run
        )
      ).toBe(true)
    )
    const commitCall = putSpy.mock.calls.find(
      ([url, payload]) =>
        url === '/api/option/group_settings' &&
        !(payload as { dry_run?: boolean }).dry_run
    )
    const commitPayload = commitCall?.[1] as {
      options: Record<string, string>
      renames?: unknown
    }
    expect(commitPayload.renames).toBeUndefined()
    expect(JSON.parse(commitPayload.options.GroupRatio)).toEqual({
      default: 1,
      vip_pro: 0.8,
    })
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    expect(screen.getByDisplayValue('vip_pro')).toBeVisible()
  })

  it('preserves in-dialog conflict edits when initialRows prop changes while dialog stays open', async () => {
    const user = userEvent.setup()
    const initialRows: GroupPricingRow[] = [
      {
        _id: 'r1',
        originalName: 'default',
        name: 'default',
        ratio: '1',
        topupRatio: '',
        selectable: true,
        userManagementOnly: false,
        description: 'Default',
        isProtectedDefault: true,
      },
      {
        _id: 'r2',
        name: 'vip',
        ratio: '1',
        topupRatio: '',
        selectable: true,
        userManagementOnly: false,
        description: '',
      },
      {
        _id: 'r3',
        originalName: 'vip',
        name: 'vip',
        ratio: '0.8',
        topupRatio: '',
        selectable: true,
        userManagementOnly: false,
        description: 'VIP',
      },
    ]

    const { rerender } = render(
      <GroupSaveConfirmDialog
        open
        mode='visual'
        initialRows={initialRows}
        onOpenChange={vi.fn()}
        onConfirm={vi.fn().mockResolvedValue(undefined)}
      />
    )

    const inputs = screen.getAllByRole('textbox', {
      name: 'Resolve group name',
    })
    await user.type(inputs[0], '_alias')
    expect(inputs[0]).toHaveValue('vip_alias')

    rerender(
      <GroupSaveConfirmDialog
        open
        mode='visual'
        initialRows={initialRows.map((row) => ({ ...row }))}
        onOpenChange={vi.fn()}
        onConfirm={vi.fn().mockResolvedValue(undefined)}
      />
    )

    expect(
      screen.getAllByRole('textbox', { name: 'Resolve group name' })[0]
    ).toHaveValue('vip_alias')
  })

  it('sorts pricing groups by column headers and toolbar controls without jumping while editing or dirtying the form', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    const sortingDefaults = {
      ...defaults,
      GroupRatio: JSON.stringify({
        'Gemini Ultra': 0.4,
        'Claude Cursor': 0.5,
        'Claude AWS': 0.55,
        default: 1,
      }),
      TopupGroupRatio: JSON.stringify({
        'Claude Cursor': 0.8,
        'Gemini Ultra': 1.2,
      }),
      UserUsableGroups: JSON.stringify({
        'Gemini Ultra': '全 4 系模型',
        'Claude Cursor': 'Cursor 高智商',
        'Claude AWS': 'AWS 高智商',
        default: 'Default group',
      }),
      UserManagementGroups: JSON.stringify({
        vip_only: 'VIP 会员标签',
      }),
    }

    render(<Fixture initial={sortingDefaults} onSave={onSave} />)

    const readVisibleGroupNames = () =>
      screen
        .getAllByRole('textbox', { name: 'Group name' })
        .map((el) => (el as HTMLInputElement).value)

    // Initial default order preserved.
    expect(readVisibleGroupNames()).toEqual([
      'Gemini Ultra',
      'Claude Cursor',
      'Claude AWS',
      'default',
      'vip_only',
    ])

    // Click Group name column header: sorts A -> Z (clusters Claude* together).
    const nameHeaderBtn = screen.getByRole('button', { name: 'Group name' })
    expect(nameHeaderBtn.closest('th')).toHaveAttribute('aria-sort', 'none')
    await user.click(nameHeaderBtn)
    expect(nameHeaderBtn).toHaveAttribute('aria-pressed', 'true')
    expect(nameHeaderBtn.closest('th')).toHaveAttribute(
      'aria-sort',
      'ascending'
    )
    expect(readVisibleGroupNames()).toEqual([
      'Claude AWS',
      'Claude Cursor',
      'default',
      'Gemini Ultra',
      'vip_only',
    ])

    // Click Group name header again: flips to Z -> A.
    await user.click(nameHeaderBtn)
    expect(nameHeaderBtn.closest('th')).toHaveAttribute(
      'aria-sort',
      'descending'
    )
    expect(readVisibleGroupNames()).toEqual([
      'vip_only',
      'Gemini Ultra',
      'default',
      'Claude Cursor',
      'Claude AWS',
    ])

    // Click Ratio column header: ascending numeric ratio, user-management-only stays at bottom.
    const ratioHeaderBtn = screen.getByRole('button', { name: 'Ratio' })
    await user.click(ratioHeaderBtn)
    expect(readVisibleGroupNames()).toEqual([
      'Gemini Ultra',
      'Claude Cursor',
      'Claude AWS',
      'default',
      'vip_only',
    ])

    // Flip direction via toolbar button: descending numeric ratio, user-management-only still stays at bottom.
    await user.click(screen.getByRole('button', { name: 'Ascending' }))
    expect(readVisibleGroupNames()).toEqual([
      'default',
      'Claude AWS',
      'Claude Cursor',
      'Gemini Ultra',
      'vip_only',
    ])

    // Editing a row while sorted keeps it in place (no mid-typing jump).
    const geminiInput = screen.getByDisplayValue('Gemini Ultra')
    await user.clear(geminiInput)
    await user.type(geminiInput, 'AAA Gemini')
    expect(readVisibleGroupNames()).toEqual([
      'default',
      'Claude AWS',
      'Claude Cursor',
      'AAA Gemini',
      'vip_only',
    ])

    // Adding a group while sorted pins the newly added row at the top for immediate editing.
    await user.click(screen.getByRole('button', { name: 'Add group' }))
    expect(readVisibleGroupNames()[0]).toBe('group_1')

    // Clicking the already-flipped Ratio header a third time returns to default order.
    await user.click(ratioHeaderBtn)
    expect(ratioHeaderBtn).toHaveAttribute('aria-pressed', 'false')
    expect(ratioHeaderBtn.closest('th')).toHaveAttribute('aria-sort', 'none')
    expect(readVisibleGroupNames()).toEqual([
      'group_1',
      'AAA Gemini',
      'Claude Cursor',
      'Claude AWS',
      'default',
      'vip_only',
    ])
    expect(onSave).not.toHaveBeenCalled()
  })

  it('sorts GroupPricingRow collections across topupRatio, userManagementOnly, selectable, and description with empty values last', () => {
    const rows: GroupPricingRow[] = [
      {
        _id: '1',
        name: 'Claude 10',
        ratio: '0.5',
        topupRatio: '',
        selectable: false,
        userManagementOnly: false,
        description: 'Hidden desc',
      },
      {
        _id: '2',
        name: 'Claude 2',
        ratio: '0.4',
        topupRatio: '1.2',
        selectable: true,
        userManagementOnly: false,
        description: 'B desc',
      },
      {
        _id: '3',
        name: 'vip_tag',
        ratio: '1',
        topupRatio: '0.9',
        selectable: false,
        userManagementOnly: true,
        description: 'A desc',
      },
    ]

    expect(
      sortGroupPricingRows(rows, 'name', false, 'en-US').map((r) => r.name)
    ).toEqual(['Claude 2', 'Claude 10', 'vip_tag'])

    expect(
      sortGroupPricingRows(rows, 'topupRatio', false, 'en-US').map(
        (r) => r.name
      )
    ).toEqual(['vip_tag', 'Claude 2', 'Claude 10'])

    expect(
      sortGroupPricingRows(rows, 'userManagementOnly', true, 'en-US').map(
        (r) => r.name
      )
    ).toEqual(['vip_tag', 'Claude 2', 'Claude 10'])

    expect(
      sortGroupPricingRows(rows, 'selectable', true, 'en-US').map((r) => r.name)
    ).toEqual(['Claude 2', 'Claude 10', 'vip_tag'])

    expect(
      sortGroupPricingRows(rows, 'description', false, 'en-US').map(
        (r) => r.name
      )
    ).toEqual(['vip_tag', 'Claude 2', 'Claude 10'])
  })
})
