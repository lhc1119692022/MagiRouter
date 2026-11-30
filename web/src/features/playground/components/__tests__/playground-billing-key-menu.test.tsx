import { readFileSync } from 'node:fs'

import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { PlaygroundBilling } from '../playground-billing'

afterEach(() => {
  cleanup()
})

async function renderKeyMenu(selection: number | null) {
  const onSelect = vi.fn()
  const onCreateKey = vi.fn()
  const root = createRootRoute()
  const indexRoute = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => (
      <PlaygroundBilling
        layout='media'
        selection={selection}
        onSelect={onSelect}
        onCreateKey={onCreateKey}
        keys={{
          eligible: [
            {
              id: 1,
              name: '生图贵',
              group: '「生图」备用',
              status: 1,
              expires: -1,
              hasQuota: true,
            },
            {
              id: 2,
              name: 'Claude',
              group: 'Claude Max 「0注 企业」',
              status: 1,
              expires: -1,
              hasQuota: true,
            },
          ],
          loading: false,
          error: false,
          retry: vi.fn(),
        }}
        disabled={false}
        group={selection === 1 ? '「生图」备用' : ''}
        models={[]}
        modelId=''
        editingPreset={false}
        returnSearch={{ mode: 'image' }}
        onSelectModel={vi.fn()}
        loadingModels={false}
        modelsError={null}
        retryModels={vi.fn()}
        onDetails={vi.fn()}
      />
    ),
  })
  const router = createRouter({
    routeTree: root.addChildren([indexRoute]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  render(<RouterProvider router={router} />)
  return { onSelect, onCreateKey }
}

function mountStudioStyles() {
  const style = document.createElement('style')
  style.textContent = readFileSync(
    'src/features/playground/studio-document.css',
    'utf8'
  )
  document.head.appendChild(style)
  return () => {
    style.remove()
  }
}

describe('PlaygroundBilling API key menu styling', () => {
  test('uses design-system typography and symmetric item padding without a right blank gutter', async () => {
    const user = userEvent.setup()
    const unmountStyles = mountStudioStyles()
    try {
      await renderKeyMenu(null)
      await user.click(screen.getByRole('combobox', { name: 'API Key' }))

      const popup = document.querySelector<HTMLElement>(
        '[data-slot="select-content"].pg-key-select-content'
      )
      expect(popup).not.toBeNull()

      const popupStyle = getComputedStyle(popup as HTMLElement)
      expect(popupStyle.fontFamily).toContain('var(--font-sans)')
      expect(popupStyle.borderRadius).toBe('14px')
      expect(popupStyle.padding).toBe('5px')

      const firstOption = await screen.findByRole('option', { name: '生图贵' })
      const optionStyle = getComputedStyle(firstOption)
      expect(optionStyle.fontSize).toBe('12.5px')
      expect(optionStyle.fontWeight).toBe('400')
      expect(optionStyle.paddingLeft).toBe('10px')
      expect(optionStyle.paddingRight).toBe('10px')
      expect(optionStyle.borderRadius).toBe('9px')

      const optionName = firstOption.querySelector<HTMLElement>(
        '.pg-key-option-name'
      )
      expect(optionName).not.toBeNull()
      expect(getComputedStyle(optionName as HTMLElement).fontWeight).toBe('400')
    } finally {
      unmountStyles()
    }
  })

  test('renders selected key state with medium weight and inline checkmark indicator without shifting unselected options', async () => {
    const user = userEvent.setup()
    const unmountStyles = mountStudioStyles()
    try {
      await renderKeyMenu(1)
      await user.click(screen.getByRole('combobox', { name: 'API Key' }))

      const selectedOption = await screen.findByRole('option', {
        name: '生图贵',
      })
      const unselectedOption = await screen.findByRole('option', {
        name: 'Claude',
      })

      expect(selectedOption).toHaveAttribute('aria-selected', 'true')
      expect(getComputedStyle(selectedOption).fontWeight).toBe('500')
      expect(getComputedStyle(unselectedOption).fontWeight).toBe('400')
      expect(getComputedStyle(unselectedOption).paddingRight).toBe('10px')

      const indicator = selectedOption.querySelector<HTMLElement>(
        ':scope > span:not([data-slot="select-item-text"])'
      )
      expect(indicator).not.toBeNull()
      expect(getComputedStyle(indicator as HTMLElement).position).toBe('static')

      const createOption = await screen.findByRole('option', {
        name: 'Create an API key',
      })
      expect(getComputedStyle(createOption).fontSize).toBe('12.5px')
      expect(getComputedStyle(createOption).fontWeight).toBe('500')
      expect(getComputedStyle(createOption).paddingRight).toBe('10px')
    } finally {
      unmountStyles()
    }
  })
})
