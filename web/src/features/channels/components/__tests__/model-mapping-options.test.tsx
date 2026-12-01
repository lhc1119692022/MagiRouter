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
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from '@tanstack/react-router'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { channelSchema, type Channel } from '../../types'
import { ChannelsProvider } from '../channels-provider'
import { ChannelMutateDrawer } from '../drawers/channel-mutate-drawer'

const originalAuth = useAuthStore.getState().auth
let client: QueryClient
let editingChannel: Channel

function DrawerHarness(props: { currentRow?: Channel }) {
  const [open, setOpen] = useState(true)
  const [router] = useState(() =>
    createRouter({
      routeTree: createRootRoute(),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    })
  )

  return (
    <QueryClientProvider client={client}>
      <RouterContextProvider router={router}>
        <ChannelsProvider>
          <ChannelMutateDrawer
            open={open}
            onOpenChange={setOpen}
            currentRow={props.currentRow ?? null}
          />
        </ChannelsProvider>
      </RouterContextProvider>
    </QueryClientProvider>
  )
}

function useWideScreen() {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: 1920,
  })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 900,
    bottom: 900,
    width: 900,
    height: 900,
    toJSON: () => ({}),
  } as DOMRect)
}

beforeEach(() => {
  editingChannel = channelSchema.parse({
    id: 42,
    name: 'Existing channel',
    type: 1,
    key: '',
    status: 1,
    created_time: 1,
    test_time: 0,
    response_time: 0,
    balance_updated_time: 0,
    models: 'channel-local-model',
    model_mapping: JSON.stringify({ 'mapped-alias': 'saved-upstream-target' }),
    group: 'default',
    base_url: 'https://saved.example',
    setting: JSON.stringify({ upstream_group_ratio: 1 }),
  })
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  useAuthStore.setState({
    auth: {
      ...originalAuth,
      user: { id: 1, username: 'root', role: ROLE.SUPER_ADMIN },
    },
  })
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/channel/42') {
      return { data: { success: true, data: editingChannel } }
    }
    if (url === '/api/channel/fetch_models/42') {
      return {
        data: {
          success: true,
          data: ['vendor/gpt-5-live', 'raw-claude-4-live'],
        },
      }
    }
    if (url === '/api/task_plugin_options') {
      return { data: { success: true, data: [] } }
    }
    if (url === '/api/request_plugin/instances') {
      return { data: { success: true, data: { instances: [] } } }
    }
    if (url === '/api/channel/models') {
      return {
        data: {
          success: true,
          data: [{ id: 'builtin-gpt-4o' }, { id: 'builtin-o3' }],
          configured_models: ['my-configured-claude', 'my-configured-gpt'],
        },
      }
    }
    if (url === '/api/channel/default_base_urls') {
      return { data: { success: true, data: {} } }
    }
    if (url === '/api/group/') {
      return { data: { success: true, data: ['default'] } }
    }
    if (url === '/api/prefill_group') {
      return { data: { success: true, data: [] } }
    }
    throw new Error(`Unexpected GET ${url}`)
  })
  vi.spyOn(api, 'post').mockImplementation(async (url) => {
    if (url === '/api/channel/fetch_models') {
      return {
        data: {
          success: true,
          data: ['vendor/gpt-5-live', 'raw-claude-4-live'],
        },
      }
    }
    throw new Error(`Unexpected POST ${url}`)
  })
})

afterEach(() => {
  cleanup()
  client.clear()
  useAuthStore.setState({ auth: originalAuth })
  vi.restoreAllMocks()
  window.localStorage.clear()
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: 1024,
  })
})

test('when creating a channel after fetching upstream models, request options prioritize configured models and upstream options show only fetched models', async () => {
  const user = userEvent.setup()
  render(<DrawerHarness />)

  await user.click(screen.getByRole('option', { name: /^OpenAI / }))
  await user.type(screen.getByLabelText(/API Key/i), 'sk-test-key')
  await user.click(screen.getByRole('button', { name: 'Fetch from Upstream' }))
  const fetchedCheckbox = await screen.findByRole('checkbox', {
    name: 'vendor/gpt-5-live',
  })
  await user.click(fetchedCheckbox)

  await user.click(screen.getByRole('tab', { name: /Routing & Mapping/ }))
  await user.click(screen.getByRole('button', { name: 'Add Mapping' }))

  const requestInput = screen.getByRole('combobox', {
    name: 'Request Model Name',
  })
  await user.click(requestInput)
  const requestOptions = within(screen.getByRole('listbox'))
    .getAllByRole('option')
    .map((option) => option.textContent)
  expect(requestOptions).toEqual([
    'my-configured-claude',
    'my-configured-gpt',
    'builtin-gpt-4o',
    'builtin-o3',
  ])
  expect(requestOptions).not.toContain('vendor/gpt-5-live')

  const upstreamInput = screen.getByRole('combobox', {
    name: 'Upstream Model Name',
  })
  await user.click(upstreamInput)
  const upstreamOptions = within(screen.getByRole('listbox'))
    .getAllByRole('option')
    .map((option) => option.textContent)
  expect(upstreamOptions).toEqual(['vendor/gpt-5-live', 'raw-claude-4-live'])
})

test('floating redirect panel uses the same configured request options and fetched-only upstream options', async () => {
  useWideScreen()
  const user = userEvent.setup()
  render(<DrawerHarness currentRow={editingChannel} />)

  await screen.findByDisplayValue('Existing channel')
  await user.click(screen.getByRole('button', { name: 'Fetch from Upstream' }))
  await user.click(
    await screen.findByRole('button', { name: 'Redirect raw-claude-4-live' })
  )

  const panel = within(
    await screen.findByRole('complementary', { name: 'Model redirects' })
  )
  const requestInputs = panel.getAllByRole('combobox', {
    name: 'Request Model Name',
  })
  await user.click(requestInputs[1])
  const requestOptions = within(screen.getByRole('listbox'))
    .getAllByRole('option')
    .map((option) => option.textContent)
  expect(requestOptions.slice(0, 2)).toEqual([
    'my-configured-claude',
    'my-configured-gpt',
  ])
  expect(requestOptions).not.toContain('raw-claude-4-live')

  const upstreamInputs = panel.getAllByRole('combobox', {
    name: 'Upstream Model Name',
  })
  await user.click(upstreamInputs[1])
  const upstreamOptions = within(screen.getByRole('listbox'))
    .getAllByRole('option')
    .map((option) => option.textContent)
  expect(upstreamOptions).toEqual(['vendor/gpt-5-live', 'raw-claude-4-live'])
})

test('without fetching upstream models, upstream options fall back to channel models and existing targets instead of built-in models', async () => {
  const user = userEvent.setup()
  render(<DrawerHarness currentRow={editingChannel} />)

  await screen.findByDisplayValue('Existing channel')
  await user.click(screen.getByRole('tab', { name: /Routing & Mapping/ }))

  const upstreamInput = screen.getByRole('combobox', {
    name: 'Upstream Model Name',
  })
  await user.click(upstreamInput)
  const upstreamOptions = within(screen.getByRole('listbox'))
    .getAllByRole('option')
    .map((option) => option.textContent)
  expect(upstreamOptions).toEqual([
    'channel-local-model',
    'saved-upstream-target',
  ])
  expect(upstreamOptions).not.toContain('builtin-gpt-4o')
  expect(upstreamOptions).not.toContain('my-configured-claude')
})
