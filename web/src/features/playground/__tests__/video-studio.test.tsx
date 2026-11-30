import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { PricingModel } from '@/features/pricing/types'
import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import { Playground } from '..'

const clients: QueryClient[] = []

async function renderVideoPlayground(
  modelName: string,
  modelOverrides?: Partial<PricingModel>
) {
  useAuthStore.getState().auth.setUser({
    id: 37,
    username: 'video-user',
    role: 1,
    group: 'default',
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)

  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/user/models') {
      return {
        data: {
          success: true,
          group: 'default',
          billing_key_id: 42,
          data: [modelName],
        },
      }
    }
    if (url === '/api/user/self/groups') {
      return {
        data: {
          success: true,
          data: { default: { desc: 'Default', ratio: 1 } },
        },
      }
    }
    if (url === '/api/status') {
      return {
        data: { success: true, data: { usd_exchange_rate: 7 } },
      }
    }
    if (url === '/api/pricing') {
      return {
        data: {
          success: true,
          vendors: [],
          data: [
            {
              id: 101,
              model_name: modelName,
              quota_type: 1,
              model_ratio: 1,
              completion_ratio: 1,
              model_price: 0.0325,
              output_modalities: ['video'],
              supported_endpoint_types: ['openai-video'],
              enable_groups: ['default'],
              ...modelOverrides,
            },
          ],
        },
      }
    }
    if (url.startsWith('/api/token/')) {
      return {
        data: {
          success: true,
          data: {
            items: [
              {
                id: 42,
                name: 'Studio key',
                status: 1,
                expired_time: -1,
                unlimited_quota: true,
                group: 'default',
              },
            ],
          },
        },
      }
    }
    return { data: { success: true, data: [], vendors: [] } }
  })

  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <Playground initialMode='video' initialModel={modelName} />
      ),
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )

  const user = userEvent.setup()
  const keyPicker = await screen.findByRole('combobox', { name: 'API Key' })
  await waitFor(() => expect(keyPicker).toBeEnabled())
  await user.click(keyPicker)
  await user.click(await screen.findByRole('option', { name: 'Studio key' }))
  await waitFor(() =>
    expect(screen.getByRole('combobox', { name: 'Select model' })).toHaveValue(
      modelName
    )
  )
  return user
}

afterEach(() => {
  cleanup()
  clients.splice(0).forEach((client) => client.clear())
  useAuthStore.getState().auth.reset()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Video studio parameter panel, constraints, and async polling', () => {
  it('renders Muse controls with fixed 720p, 1-60s duration, and submits /v1/videos with auto polling and authenticated content download', async () => {
    const user = await renderVideoPlayground('muse')
    expect(screen.getByText('720p（固定输出）')).toBeVisible()
    expect(screen.queryByText('生成原生音频')).toBeNull()
    expect(screen.getByText('POST /v1/videos')).toBeVisible()

    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'muse-live' } },
    })
    const createObjectUrl = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:muse-finished-video')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    const calls: Array<{ url: string; method?: string; auth?: string }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const headers = (init?.headers ?? {}) as Record<string, string>
        calls.push({ url, method: init?.method, auth: headers.Authorization })

        if (url === '/v1/videos' && init?.method === 'POST') {
          return new Response(
            JSON.stringify({
              id: 'task_muse_001',
              task_id: 'task_muse_001',
              object: 'video',
              model: 'muse',
              status: 'completed',
              progress: 100,
              result_url:
                'https://api-new.ip233.com/v1/videos/task_muse_001/content',
            }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }
          )
        }
        if (url === '/v1/videos/task_muse_001/content') {
          return new Response(new Blob(['mp4-bytes'], { type: 'video/mp4' }), {
            status: 200,
            headers: { 'Content-Type': 'video/mp4' },
          })
        }
        return new Response('{}', { status: 404 })
      })
    )

    await user.type(
      screen.getByRole('textbox', { name: /Prompt/ }),
      'A cinematic product reveal with slow push-in'
    )
    await user.click(screen.getByRole('button', { name: /^Generate/ }))

    await waitFor(() => {
      expect(createObjectUrl).toHaveBeenCalledTimes(1)
    })
    expect(calls).toEqual([
      { url: '/v1/videos', method: 'POST', auth: 'Bearer sk-muse-live' },
      {
        url: '/v1/videos/task_muse_001/content',
        method: 'GET',
        auth: 'Bearer sk-muse-live',
      },
    ])
    const videoEl = document.querySelector('video')
    expect(videoEl).not.toBeNull()
    expect(videoEl).toHaveAttribute('src', 'blob:muse-finished-video')
  })

  it('silently hides disallowed controls without a warning banner and omits disabled fields from the request body', async () => {
    const user = await renderVideoPlayground('Seedance 2.0', {
      tags: '@mr:vcap:v1=m:t2v;r:720p;d:5;au:0;cf:0;rv:0;sd:0',
    })

    expect(screen.queryByTestId('pg-video-restriction-banner')).toBeNull()
    expect(screen.getByText('文生视频（固定）')).toBeVisible()
    expect(screen.getByText('720p（固定输出）')).toBeVisible()
    expect(screen.getByText('固定 5 秒')).toBeVisible()
    expect(screen.queryByRole('button', { name: '1080p' })).toBeNull()
    expect(screen.queryByRole('button', { name: '4k' })).toBeNull()
    expect(screen.queryByText('生成原生音频')).toBeNull()
    expect(screen.queryByText('固定镜头')).toBeNull()

    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'restricted-key' } },
    })
    let capturedBody: Record<string, unknown> | null = null
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (typeof init?.body === 'string') {
          capturedBody = JSON.parse(init.body) as Record<string, unknown>
        }
        return new Response(
          JSON.stringify({
            id: 'task_restricted',
            status: 'completed',
            result_url: 'https://cdn.example.test/video.mp4',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      })
    )

    await user.type(
      screen.getByRole('textbox', { name: /Prompt/ }),
      'Sunset over mountains'
    )
    await user.click(screen.getByRole('button', { name: /^Generate/ }))

    await waitFor(() => expect(capturedBody).not.toBeNull())
    const metadata = (capturedBody?.metadata ?? {}) as Record<string, unknown>
    expect('generate_audio' in metadata).toBe(false)
    expect('camera_fixed' in metadata).toBe(false)
    expect(metadata.resolution).toBe('720p')
  })

  it('recovers an existing async task by task_id without recreating a new task', async () => {
    const user = await renderVideoPlayground('wan-3.0-prime')
    expect(screen.getByRole('button', { name: '1080P' })).toBeVisible()
    expect(screen.getByRole('button', { name: '多镜头' })).toBeVisible()

    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'sk-wan-recover' } },
    })
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:wan-recovered-video')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    const requestedUrls: Array<{ url: string; method?: string }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        requestedUrls.push({ url, method: init?.method })
        if (url === '/v1/videos/task_existing_99') {
          return new Response(
            JSON.stringify({
              id: 'task_existing_99',
              status: 'completed',
              progress: 100,
              result_url: '/v1/videos/task_existing_99/content',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        }
        if (url === '/v1/videos/task_existing_99/content') {
          return new Response(new Blob(['video-data'], { type: 'video/mp4' }), {
            status: 200,
            headers: { 'Content-Type': 'video/mp4' },
          })
        }
        return new Response('{}', { status: 404 })
      })
    )

    const guide = screen.getByTestId('pg-video-polling-guide')
    await user.click(
      within(guide).getByRole('button', {
        name: /已有任务？按任务 ID 恢复查询/,
      })
    )
    await user.type(
      within(guide).getByPlaceholderText(
        '输入已有 task_id 恢复查询与下载（无需重新生成）'
      ),
      'task_existing_99'
    )
    await user.click(
      within(guide).getByRole('button', { name: '按任务 ID 恢复查询' })
    )

    await waitFor(() => {
      const videoEl = document.querySelector('video')
      expect(videoEl).not.toBeNull()
      expect(videoEl).toHaveAttribute('src', 'blob:wan-recovered-video')
    })
    expect(requestedUrls).toEqual([
      { url: '/v1/videos/task_existing_99', method: 'GET' },
      { url: '/v1/videos/task_existing_99/content', method: 'GET' },
    ])
  })

  it('automatically polls a queued task until completion and downloads /content with auth', async () => {
    const user = await renderVideoPlayground('muse')
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'muse-poll' } },
    })
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:muse-polled-video')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    const originalSetTimeout = window.setTimeout.bind(window)
    vi.spyOn(window, 'setTimeout').mockImplementation(((
      handler: TimerHandler,
      timeout?: number,
      ...args: unknown[]
    ) =>
      originalSetTimeout(
        handler,
        timeout === 3000 ? 10 : timeout,
        ...args
      )) as typeof window.setTimeout)

    let pollAttempts = 0
    const calls: Array<{ url: string; method?: string }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        calls.push({ url, method: init?.method })
        if (url === '/v1/videos' && init?.method === 'POST') {
          return new Response(
            JSON.stringify({
              id: 'task_poll_42',
              task_id: 'task_poll_42',
              status: 'queued',
              progress: 0,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        }
        if (url === '/v1/videos/task_poll_42') {
          pollAttempts += 1
          if (pollAttempts === 1) {
            return new Response(
              JSON.stringify({
                id: 'task_poll_42',
                status: 'running',
                progress: 65,
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            )
          }
          return new Response(
            JSON.stringify({
              id: 'task_poll_42',
              status: 'completed',
              progress: 100,
              result_url:
                'https://api-new.ip233.com/v1/videos/task_poll_42/content',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        }
        if (url === '/v1/videos/task_poll_42/content') {
          return new Response(new Blob(['polled-mp4'], { type: 'video/mp4' }), {
            status: 200,
            headers: { 'Content-Type': 'video/mp4' },
          })
        }
        return new Response('{}', { status: 404 })
      })
    )

    await user.type(
      screen.getByRole('textbox', { name: /Prompt/ }),
      'Slow camera orbit around a glowing lantern'
    )
    await user.click(screen.getByRole('button', { name: /^Generate/ }))

    await waitFor(
      () => {
        const videoEl = document.querySelector('video')
        expect(videoEl).not.toBeNull()
        expect(videoEl).toHaveAttribute('src', 'blob:muse-polled-video')
      },
      { timeout: 4000 }
    )

    expect(calls).toEqual([
      { url: '/v1/videos', method: 'POST' },
      { url: '/v1/videos/task_poll_42', method: 'GET' },
      { url: '/v1/videos/task_poll_42', method: 'GET' },
      { url: '/v1/videos/task_poll_42/content', method: 'GET' },
    ])
  })
})
