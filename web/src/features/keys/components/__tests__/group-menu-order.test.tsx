import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { ApiKeysMutateDrawer } from '../api-keys-mutate-drawer'
import { ApiKeysProvider } from '../api-keys-provider'
import { ApiKeysTable } from '../api-keys-table'

const i18n = createInstance()
await i18n.init({
  lng: 'en',
  resources: { en: { translation: {} } },
  initAsync: false,
})

const clients: QueryClient[] = []

const CONFIGURED_ORDER = [
  'GPT Pro 「企业」',
  'Claude Max 「0注 企业」',
  'GPT UltraFast 「需传参」',
]

const USER_GROUPS_FIXTURE = {
  'Claude AWS 「逆向」': { desc: '高缓高智', ratio: 0.55 },
  'Claude Max 「0注 企业」': { desc: '企业级稳定，满血0注入', ratio: 1.1 },
  'GPT Pro 「企业」': { desc: '企业稳态', ratio: 0.9 },
  'GPT UltraFast 「需传参」': { desc: '极速专线', ratio: 0.4 },
  auto: { desc: '自动路由', ratio: 'auto' },
}

function createTestQueryClient() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)
  return client
}

beforeEach(() => {
  localStorage.clear()
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
    if (url === '/api/status') {
      return {
        data: {
          success: true,
          data: {
            default_use_auto_group: false,
            pricing_filter_order: {
              groups: CONFIGURED_ORDER,
            },
          },
        },
      }
    }
    if (url === '/api/user/self/groups') {
      return {
        data: {
          success: true,
          data: USER_GROUPS_FIXTURE,
          user_group: 'default',
          require_explicit_group: true,
          smart_routing_enabled: false,
        },
      }
    }
    if (url === '/api/token/auto-groups') {
      return {
        data: {
          success: true,
          data: { groups: [], max_count: 5 },
        },
      }
    }
    if (url === '/api/user/models') {
      return { data: { success: true, data: [] } }
    }
    if (url.startsWith('/api/token/')) {
      return {
        data: {
          success: true,
          data: { items: [], total: 0, page: 1, page_size: 20 },
        },
      }
    }
    return { data: { success: true, data: {} } }
  })
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  clients.splice(0).forEach((client) => client.clear())
  vi.restoreAllMocks()
})

describe('API keys group menus follow Model Square multiplier group order', () => {
  test('orders API keys table group filter menu by configured order and detaches non-clipping popup', async () => {
    const user = userEvent.setup()
    const queryClient = createTestQueryClient()
    queryClient.setQueryData(['status'], {
      pricing_filter_order: { groups: CONFIGURED_ORDER },
    })
    const rootRoute = createRootRoute()
    const authRoute = createRoute({
      getParentRoute: () => rootRoute,
      id: '_authenticated',
    })
    const keysRoute = createRoute({
      getParentRoute: () => authRoute,
      path: 'keys/',
      component: () => (
        <ApiKeysProvider>
          <ApiKeysTable />
        </ApiKeysProvider>
      ),
    })
    const router = createRouter({
      routeTree: rootRoute.addChildren([authRoute.addChildren([keysRoute])]),
      history: createMemoryHistory({ initialEntries: ['/keys/'] }),
    })
    await router.load()

    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </I18nextProvider>
    )

    const trigger = await screen.findByRole('combobox', {
      name: 'Filter by group',
    })
    await user.click(trigger)

    const popup = document.querySelector<HTMLElement>(
      '[data-slot="select-content"]'
    )
    expect(popup).not.toBeNull()
    expect(popup).toHaveAttribute('data-align-trigger', 'false')
    expect(popup).not.toHaveClass('w-(--anchor-width)')
    expect(popup).toHaveClass('w-max')

    await waitFor(() => {
      const labels = screen
        .getAllByRole('option')
        .map((option) => option.textContent?.trim())
      expect(labels).toEqual([
        'All Groups',
        'Auto',
        'GPT Pro 「企业」',
        'Claude Max 「0注 企业」',
        'GPT UltraFast 「需传参」',
        'Claude AWS 「逆向」',
      ])
    })
  })

  test('orders API key drawer billing group picker by configured order', async () => {
    const user = userEvent.setup()
    const queryClient = createTestQueryClient()

    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={queryClient}>
          <ApiKeysProvider>
            <ApiKeysMutateDrawer open onOpenChange={vi.fn()} />
          </ApiKeysProvider>
        </QueryClientProvider>
      </I18nextProvider>
    )

    const combobox = await screen.findByRole('combobox')
    await waitFor(() => expect(combobox).not.toBeDisabled())
    await user.click(combobox)

    await waitFor(() => {
      const options = screen.getAllByRole('option')
      expect(
        options.map((option) => option.getAttribute('data-value'))
      ).toEqual([
        'auto',
        'GPT Pro 「企业」',
        'Claude Max 「0注 企业」',
        'GPT UltraFast 「需传参」',
        'Claude AWS 「逆向」',
      ])
    })
  })
})
