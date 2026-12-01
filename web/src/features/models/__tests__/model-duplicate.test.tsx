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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { Row } from '@tanstack/react-table'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ModelPricingEntry } from '@/features/model-pricing/api'
import {
  extractCopyableModelPricing,
  pricingOptions,
} from '@/features/model-pricing/pricing'
import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import { DataTableRowActions } from '../components/data-table-row-actions'
import { ModelsDialogs } from '../components/models-dialogs'
import { ModelsProvider } from '../components/models-provider'
import type { Model } from '../types'

const baseModel: Model = {
  id: 7,
  model_name: 'claude-sonnet-4-5',
  description: 'Flagship model',
  icon: 'Claude',
  tags: 'Editorial,@mr:catalog:v1=chat',
  vendor_id: 3,
  endpoints: JSON.stringify({
    openai: { path: '/v1/chat/completions', method: 'POST' },
  }),
  supported_endpoints: ['openai'],
  status: 1,
  sync_official: 0,
  name_rule: 0,
  created_time: 1,
  updated_time: 1,
}

afterEach(() => {
  cleanup()
  useAuthStore.getState().auth.reset()
  vi.restoreAllMocks()
})

function renderModelActions(currentModel: Model = baseModel, role = 100) {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'admin', role })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <ModelsProvider>
        <DataTableRowActions row={{ original: currentModel } as Row<Model>} />
        <ModelsDialogs />
      </ModelsProvider>
    </QueryClientProvider>
  )
  return client
}

describe('extractCopyableModelPricing', () => {
  it('copies effective built-in tiered expressions even when configured overrides are empty', () => {
    const entry: ModelPricingEntry = {
      model_name: 'claude-sonnet-4-5',
      version: 'empty',
      configured: {},
      effective: {
        'billing_setting.billing_mode': 'tiered_expr',
        'billing_setting.billing_expr': 'tier("base", p * 3 + c * 15)',
      },
    }
    expect(extractCopyableModelPricing(entry)).toEqual({
      'billing_setting.billing_mode': 'tiered_expr',
      'billing_setting.billing_expr': 'tier("base", p * 3 + c * 15)',
    })
  })

  it('copies ratio, resolved completion ratio, non-default cache ratios, and group rules while omitting plugin expressions', () => {
    const entry: ModelPricingEntry = {
      model_name: 'gpt-4o',
      version: 'v1',
      configured: {
        ModelRatio: 1.25,
        'billing_setting.plugin_billing_expr': { sora: 'fixed(0.2)' },
        'billing_setting.group_billing_expr': { vip: 'p * 1 + c * 4' },
      },
      effective: {
        ModelRatio: 1.25,
        CompletionRatio: 4,
        CacheRatio: 0.5,
        CreateCacheRatio: 1.25,
        ImageRatio: 1,
      },
      cache_write_mode: 'standard',
    }
    expect(extractCopyableModelPricing(entry)).toEqual({
      ModelRatio: 1.25,
      CompletionRatio: 4,
      CacheRatio: 0.5,
      CreateCacheRatio: 1.25,
      'billing_setting.group_billing_expr': { vip: 'p * 1 + c * 4' },
    })
  })

  it('preserves explicit zero fixed price and returns null when source has no pricing', () => {
    expect(
      extractCopyableModelPricing({
        model_name: 'free-model',
        version: 'v1',
        configured: { ModelPrice: 0 },
        effective: { ModelPrice: 0 },
      })
    ).toEqual({ ModelPrice: 0 })

    expect(
      extractCopyableModelPricing({
        model_name: 'unpriced-model',
        version: 'empty',
        configured: {},
        effective: {
          CompletionRatio: 1,
          CacheRatio: 1,
          CreateCacheRatio: 1,
          ImageRatio: 1,
        },
      })
    ).toBeNull()
  })
})

describe('Model duplication workflow', () => {
  it('prefills metadata from the source model, creates a new record via POST, and copies pricing', async () => {
    const vendors = [{ id: 3, name: 'Anthropic', icon: 'Claude', status: 1 }]
    vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
      if (url === '/api/models/7') {
        return { data: { success: true, data: baseModel } }
      }
      if (url === '/api/vendors/') {
        return { data: { success: true, data: { items: vendors } } }
      }
      if (url === '/api/option/model_pricing') {
        const params = config?.params as URLSearchParams | undefined
        const requested = params?.getAll('model') ?? []
        if (requested.includes('claude-sonnet-4-5')) {
          return {
            data: {
              success: true,
              data: {
                entries: [
                  {
                    model_name: 'claude-sonnet-4-5',
                    version: 'src-v1',
                    configured: { ModelRatio: 1.5 },
                    effective: {
                      ModelRatio: 1.5,
                      CompletionRatio: 5,
                      CacheRatio: 0.1,
                      CreateCacheRatio: 1.25,
                      ImageRatio: 1,
                    },
                    cache_write_mode: 'claude_ttl',
                  },
                ],
                options: pricingOptions({}),
                empty_version: 'empty-v0',
              },
            },
          }
        }
        return {
          data: {
            success: true,
            data: {
              entries: [
                {
                  model_name: requested[0] ?? 'claude-sonnet-4-5-vip',
                  version: 'empty-v0',
                  configured: {},
                  effective: {},
                },
              ],
              options: pricingOptions({}),
              empty_version: 'empty-v0',
            },
          },
        }
      }
      return { data: { success: true, data: { items: [] } } }
    })

    const post = vi.spyOn(api, 'post').mockImplementation(async (url, body) => {
      if (url === '/api/models/') {
        return {
          data: {
            success: true,
            data: { ...(body as Partial<Model>), id: 99 },
          },
        }
      }
      throw new Error(`Unexpected POST ${url}`)
    })
    const put = vi.spyOn(api, 'put')
    const patch = vi.spyOn(api, 'patch').mockResolvedValue({
      data: { success: true },
    })

    const client = renderModelActions(baseModel, 100)
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: 'Open menu' }))
    await user.click(screen.getByRole('menuitem', { name: 'Create Copy' }))

    expect(
      await screen.findByRole('heading', { name: 'Create Model Copy' })
    ).toBeVisible()
    const nameInput = await screen.findByDisplayValue('claude-sonnet-4-5-copy')
    expect(screen.getByDisplayValue('Flagship model')).toBeVisible()
    expect(
      await screen.findByRole('switch', { name: 'Copy pricing configuration' })
    ).toBeChecked()

    await user.clear(nameInput)
    await user.type(nameInput, 'claude-sonnet-4-5-vip')
    await user.click(screen.getByRole('button', { name: 'Create Copy' }))

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    expect(put).not.toHaveBeenCalled()
    expect(post).toHaveBeenCalledWith(
      '/api/models/',
      expect.objectContaining({
        id: undefined,
        model_name: 'claude-sonnet-4-5-vip',
        description: 'Flagship model',
        icon: 'Claude',
        vendor_id: 3,
        status: 1,
        sync_official: 0,
      }),
      expect.anything()
    )
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith('/api/option/model_pricing', {
        changes: [
          {
            model_name: 'claude-sonnet-4-5-vip',
            expected_version: 'empty-v0',
            pricing: {
              ModelRatio: 1.5,
              CompletionRatio: 5,
              CacheRatio: 0.1,
              CreateCacheRatio: 1.25,
            },
          },
        ],
      })
    )
    client.clear()
  })

  it('skips pricing copy when the toggle is turned off', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/models/7') {
        return { data: { success: true, data: baseModel } }
      }
      if (url === '/api/option/model_pricing') {
        return {
          data: {
            success: true,
            data: {
              entries: [
                {
                  model_name: 'claude-sonnet-4-5',
                  version: 'v1',
                  configured: { ModelPrice: 0.05 },
                  effective: { ModelPrice: 0.05 },
                },
              ],
              options: pricingOptions({}),
              empty_version: 'empty',
            },
          },
        }
      }
      return { data: { success: true, data: { items: [] } } }
    })
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: true,
        data: { ...baseModel, id: 100, model_name: 'claude-sonnet-4-5-copy' },
      },
    })
    const patch = vi.spyOn(api, 'patch')

    const client = renderModelActions(baseModel, 100)
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: 'Open menu' }))
    await user.click(screen.getByRole('menuitem', { name: 'Create Copy' }))
    const copyPricingSwitch = await screen.findByRole('switch', {
      name: 'Copy pricing configuration',
    })
    await user.click(copyPricingSwitch)
    expect(copyPricingSwitch).not.toBeChecked()

    await user.click(screen.getByRole('button', { name: 'Create Copy' }))
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    expect(patch).not.toHaveBeenCalled()
    client.clear()
  })

  it('transitions directly to the new model Pricing tab when clicking Create & Edit Pricing', async () => {
    let copiedModel: Model | null = null
    vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
      if (url === '/api/models/7') {
        return { data: { success: true, data: baseModel } }
      }
      if (url === '/api/models/101' && copiedModel) {
        return { data: { success: true, data: copiedModel } }
      }
      if (url === '/api/option/model_pricing') {
        const params = config?.params as URLSearchParams | undefined
        const requested = params?.getAll('model') ?? []
        const target = requested[0] ?? 'claude-sonnet-4-5'
        return {
          data: {
            success: true,
            data: {
              entries: [
                {
                  model_name: target,
                  version: 'v1',
                  configured: { ModelPrice: 0.02 },
                  effective: { ModelPrice: 0.02 },
                },
              ],
              options: pricingOptions({}),
              empty_version: 'empty',
            },
          },
        }
      }
      return { data: { success: true, data: { items: [] } } }
    })
    vi.spyOn(api, 'post').mockImplementation(async (_url, body) => {
      copiedModel = { ...baseModel, ...(body as Partial<Model>), id: 101 }
      return { data: { success: true, data: copiedModel } }
    })
    vi.spyOn(api, 'patch').mockResolvedValue({ data: { success: true } })

    const client = renderModelActions(baseModel, 100)
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: 'Open menu' }))
    await user.click(screen.getByRole('menuitem', { name: 'Create Copy' }))
    await screen.findByRole('switch', { name: 'Copy pricing configuration' })

    await user.click(
      screen.getByRole('button', { name: 'Create & Edit Pricing' })
    )

    expect(
      await screen.findByRole('heading', { name: 'claude-sonnet-4-5-copy' })
    ).toBeVisible()
    expect(screen.getByRole('tab', { name: 'Pricing' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    expect(
      await screen.findByRole('button', { name: 'Save model prices' })
    ).toBeVisible()
    client.clear()
  })

  it('keeps the newly created model open on Pricing tab when copying pricing fails after metadata creation', async () => {
    let copiedModel: Model | null = null
    vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
      if (url === '/api/models/7') {
        return { data: { success: true, data: baseModel } }
      }
      if (url === '/api/models/102' && copiedModel) {
        return { data: { success: true, data: copiedModel } }
      }
      if (url === '/api/option/model_pricing') {
        const params = config?.params as URLSearchParams | undefined
        const target = params?.getAll('model')[0] ?? 'claude-sonnet-4-5'
        return {
          data: {
            success: true,
            data: {
              entries: [
                {
                  model_name: target,
                  version: 'v1',
                  configured: { ModelPrice: 0.05 },
                  effective: { ModelPrice: 0.05 },
                },
              ],
              options: pricingOptions({}),
              empty_version: 'empty',
            },
          },
        }
      }
      return { data: { success: true, data: { items: [] } } }
    })
    vi.spyOn(api, 'post').mockImplementation(async (_url, body) => {
      copiedModel = { ...baseModel, ...(body as Partial<Model>), id: 102 }
      return { data: { success: true, data: copiedModel } }
    })
    vi.spyOn(api, 'patch').mockResolvedValue({
      data: { success: false, message: 'pricing expression unsupported' },
    })

    const client = renderModelActions(baseModel, 100)
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: 'Open menu' }))
    await user.click(screen.getByRole('menuitem', { name: 'Create Copy' }))
    await screen.findByRole('switch', { name: 'Copy pricing configuration' })

    await user.click(screen.getByRole('button', { name: 'Create Copy' }))

    expect(
      await screen.findByRole('heading', { name: 'claude-sonnet-4-5-copy' })
    ).toBeVisible()
    expect(screen.getByRole('tab', { name: 'Pricing' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    client.clear()
  })

  it('duplicates a channel-only model without requesting /api/models/0 and hides pricing copy for non-super-admins', async () => {
    const channelOnly: Model = {
      id: 0,
      model_name: 'channel-only-model',
      status: 0,
      sync_official: 0,
      name_rule: 0,
      created_time: 0,
      updated_time: 0,
    }
    const get = vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: { items: [] } },
    })
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: true,
        data: {
          ...channelOnly,
          id: 103,
          model_name: 'channel-only-model-copy',
          status: 1,
          sync_official: 1,
        },
      },
    })

    const client = renderModelActions(channelOnly, 10)
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: 'Open menu' }))
    await user.click(screen.getByRole('menuitem', { name: 'Create Copy' }))

    expect(
      await screen.findByDisplayValue('channel-only-model-copy')
    ).toBeVisible()
    expect(
      screen.queryByRole('switch', { name: 'Copy pricing configuration' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Create & Edit Pricing' })
    ).not.toBeInTheDocument()
    expect(get).not.toHaveBeenCalledWith('/api/models/0')

    await user.click(screen.getByRole('button', { name: 'Create Copy' }))
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    expect(post).toHaveBeenCalledWith(
      '/api/models/',
      expect.objectContaining({
        model_name: 'channel-only-model-copy',
        status: 1,
        sync_official: 1,
      }),
      expect.anything()
    )
    client.clear()
  })
})
