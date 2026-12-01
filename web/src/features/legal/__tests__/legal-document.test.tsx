import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, test, vi } from 'vitest'

import {
  DEFAULT_PRIVACY_POLICY_MARKDOWN,
  DEFAULT_USER_AGREEMENT_MARKDOWN,
} from '@/lib/platform-legal-templates'

import { LegalDocument } from '../legal-document'
import type { LegalDocumentResponse } from '../types'

vi.mock('@/components/layout', () => ({
  PublicLayout: (props: { children: ReactNode }) => (
    <main>{props.children}</main>
  ),
}))

vi.mock('@tanstack/react-router', () => ({
  Link: (props: {
    to: string
    children: ReactNode
    className?: string
    'aria-current'?: 'page'
  }) => (
    <a
      href={props.to}
      className={props.className}
      aria-current={props['aria-current']}
    >
      {props.children}
    </a>
  ),
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function renderLegalDocument(params: {
  title: string
  queryKey: string
  response: LegalDocumentResponse
  fallbackContent?: string
}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <LegalDocument
        title={params.title}
        queryKey={params.queryKey}
        fetchDocument={async () => params.response}
        emptyMessage='Empty legal document'
        fallbackContent={params.fallbackContent}
      />
    </QueryClientProvider>
  )
}

test('promotes leading markdown H1 and metadata without duplicate H1 headings', async () => {
  const view = renderLegalDocument({
    title: 'User Agreement',
    queryKey: 'user-agreement',
    response: { success: true, data: '' },
    fallbackContent: DEFAULT_USER_AGREEMENT_MARKDOWN,
  })

  const headings = await screen.findAllByRole('heading', { level: 1 })
  expect(headings).toHaveLength(1)
  expect(headings[0]).toHaveTextContent('平台技术服务协议与合规使用声明')
  expect(
    screen.getByText(/Terms of Service & Compliance Policy · 版本：v2\.2/)
  ).toBeVisible()
  expect(view.container.querySelector('.legal-document-prose')).not.toBeNull()

  const userAgreementLink = screen.getByRole('link', {
    name: 'User Agreement',
  })
  const privacyPolicyLink = screen.getByRole('link', { name: 'Privacy Policy' })
  expect(userAgreementLink).toHaveAttribute('href', '/user-agreement')
  expect(userAgreementLink).toHaveAttribute('aria-current', 'page')
  expect(privacyPolicyLink).toHaveAttribute('href', '/privacy-policy')
  expect(privacyPolicyLink).not.toHaveAttribute('aria-current')
  expect(screen.getByText(/仇恨、歧视或煽动敌意/)).toBeVisible()
  expect(screen.getByText(/深度伪造（Deepfake）、AI 换脸/)).toBeVisible()
  expect(screen.getByText(/不支持中国大陆地区/)).toBeVisible()
  expect(screen.getAllByText(/support@magirouter\.com/).length).toBeGreaterThan(
    0
  )
})

test('marks privacy policy tab active and falls back to title when markdown lacks H1', async () => {
  renderLegalDocument({
    title: 'Privacy Policy',
    queryKey: 'privacy-policy',
    response: {
      success: true,
      data: '## 第一节\n\n自定义隐私政策说明。',
    },
    fallbackContent: DEFAULT_PRIVACY_POLICY_MARKDOWN,
  })

  const headings = await screen.findAllByRole('heading', { level: 1 })
  expect(headings).toHaveLength(1)
  expect(headings[0]).toHaveTextContent('Privacy Policy')
  expect(screen.getByText('自定义隐私政策说明。')).toBeVisible()

  const privacyPolicyLink = screen.getByRole('link', { name: 'Privacy Policy' })
  expect(privacyPolicyLink).toHaveAttribute('aria-current', 'page')
})

test('renders external link card when document content is an HTTP URL', async () => {
  renderLegalDocument({
    title: 'User Agreement',
    queryKey: 'user-agreement',
    response: {
      success: true,
      data: 'https://example.com/legal/terms',
    },
  })

  const externalLink = await screen.findByRole('button', {
    name: 'View document',
  })
  expect(externalLink).toHaveAttribute(
    'href',
    'https://example.com/legal/terms'
  )
  expect(externalLink).toHaveAttribute('target', '_blank')
})
