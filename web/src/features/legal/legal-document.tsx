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
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { FileWarning } from 'lucide-react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { PublicLayout } from '@/components/layout'
import { RichContent } from '@/components/rich-content'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { isHttpUrl, isLikelyHtml } from '@/lib/content-format'
import { cn } from '@/lib/utils'

import type { LegalDocumentResponse } from './types'

type LegalDocumentProps = {
  title: string
  queryKey: string
  fetchDocument: () => Promise<LegalDocumentResponse>
  emptyMessage: string
  fallbackContent?: string
}

type ParsedLegalMarkdown = {
  heading: string | null
  meta: string | null
  body: string
}

function parseLeadingMarkdownHeader(content: string): ParsedLegalMarkdown {
  const lines = content.split(/\r?\n/)
  let index = 0

  while (index < lines.length && lines[index].trim() === '') {
    index += 1
  }

  const headingMatch = /^#\s+(.+)$/.exec(lines[index] ?? '')
  if (!headingMatch) {
    return { heading: null, meta: null, body: content }
  }

  const heading = headingMatch[1].trim()
  index += 1

  while (index < lines.length && lines[index].trim() === '') {
    index += 1
  }

  let meta: string | null = null
  const candidateMeta = lines[index]?.trim() ?? ''
  if (candidateMeta.startsWith('**') && candidateMeta.includes('·')) {
    meta = candidateMeta.replaceAll('**', '').trim()
    index += 1

    while (index < lines.length && lines[index].trim() === '') {
      index += 1
    }
  }

  if (/^-{3,}$/.test(lines[index]?.trim() ?? '')) {
    index += 1
    while (index < lines.length && lines[index].trim() === '') {
      index += 1
    }
  }

  return {
    heading,
    meta,
    body: lines.slice(index).join('\n').trim(),
  }
}

export function LegalDocument(props: LegalDocumentProps) {
  const { t } = useTranslation()
  const { data, isLoading } = useQuery({
    queryKey: [props.queryKey],
    queryFn: props.fetchDocument,
    staleTime: 10 * 60 * 1000,
  })

  const configuredContent = data?.data?.trim() ?? ''
  const rawContent = configuredContent || props.fallbackContent?.trim() || ''
  const hasContent = rawContent.length > 0
  const isUrl = hasContent && isHttpUrl(rawContent)
  const contentIsHtml = hasContent && isLikelyHtml(rawContent)
  const success = data?.success ?? false

  const parsedMarkdown = useMemo(
    () =>
      hasContent && !isUrl && !contentIsHtml
        ? parseLeadingMarkdownHeader(rawContent)
        : { heading: null, meta: null, body: rawContent },
    [contentIsHtml, hasContent, isUrl, rawContent]
  )

  if (isLoading) {
    return (
      <PublicLayout>
        <div className='mx-auto flex max-w-[760px] flex-col gap-5 px-2 py-12 sm:px-4 sm:py-16'>
          <Skeleton className='h-8 w-44 rounded-full' />
          <Skeleton className='h-10 w-[55%]' />
          <Skeleton className='h-4 w-[40%]' />
          <div className='mt-6 space-y-3'>
            <Skeleton className='h-4 w-full' />
            <Skeleton className='h-4 w-[92%]' />
            <Skeleton className='h-4 w-[84%]' />
          </div>
        </div>
      </PublicLayout>
    )
  }

  if ((!success && !props.fallbackContent?.trim()) || !hasContent) {
    return (
      <PublicLayout>
        <div className='mx-auto max-w-2xl py-16'>
          <Card className='border-dashed'>
            <CardHeader className='flex flex-row items-center gap-4'>
              <div className='bg-muted rounded-lg p-2'>
                <FileWarning className='text-muted-foreground h-5 w-5' />
              </div>
              <div className='space-y-1'>
                <CardTitle className='text-lg font-semibold'>
                  {props.title}
                </CardTitle>
                <p className='text-muted-foreground text-sm'>
                  {data?.message || props.emptyMessage}
                </p>
              </div>
            </CardHeader>
          </Card>
        </div>
      </PublicLayout>
    )
  }

  if (isUrl) {
    return (
      <PublicLayout>
        <div className='mx-auto max-w-2xl py-16'>
          <Card>
            <CardHeader>
              <CardTitle>{props.title}</CardTitle>
            </CardHeader>
            <CardContent className='space-y-4'>
              <p className='text-muted-foreground text-sm'>
                {t(
                  'The administrator configured an external link for this document.'
                )}
              </p>
              <Button
                render={
                  <a
                    href={rawContent}
                    target='_blank'
                    rel='noopener noreferrer'
                  />
                }
              >
                {t('View document')}
              </Button>
            </CardContent>
          </Card>
        </div>
      </PublicLayout>
    )
  }

  const displayTitle = parsedMarkdown.heading || props.title
  const showEyebrow =
    Boolean(parsedMarkdown.heading) && parsedMarkdown.heading !== props.title
  const isPrivacyPolicy = props.queryKey === 'privacy-policy'
  const isUserAgreement = !isPrivacyPolicy

  return (
    <PublicLayout showMainContainer={!contentIsHtml}>
      {contentIsHtml ? (
        <RichContent mode='html' htmlVariant='isolated' content={rawContent} />
      ) : (
        <article className='mx-auto max-w-[760px] px-2 pt-6 pb-20 sm:px-4 sm:pt-10 sm:pb-24'>
          <header className='border-border/70 mb-10 space-y-6 border-b pb-8 sm:mb-12 sm:pb-10'>
            <nav
              aria-label={t('Legal')}
              className='bg-muted/60 border-border/60 inline-flex items-center gap-1 rounded-full border p-1'
            >
              <Link
                to='/user-agreement'
                aria-current={isUserAgreement ? 'page' : undefined}
                className={cn(
                  'rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors',
                  isUserAgreement
                    ? 'bg-foreground text-background shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {t('User Agreement')}
              </Link>
              <Link
                to='/privacy-policy'
                aria-current={isPrivacyPolicy ? 'page' : undefined}
                className={cn(
                  'rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors',
                  isPrivacyPolicy
                    ? 'bg-foreground text-background shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {t('Privacy Policy')}
              </Link>
            </nav>

            <div className='space-y-3'>
              {showEyebrow ? (
                <p className='text-muted-foreground text-xs font-medium tracking-wider uppercase'>
                  {props.title}
                </p>
              ) : null}
              <h1 className='text-foreground text-2xl font-semibold tracking-tight sm:text-3xl sm:leading-tight'>
                {displayTitle}
              </h1>
              {parsedMarkdown.meta ? (
                <p className='text-muted-foreground text-sm leading-6'>
                  {parsedMarkdown.meta}
                </p>
              ) : null}
            </div>
          </header>

          <RichContent
            mode='markdown'
            content={parsedMarkdown.body}
            className='legal-document-prose prose-neutral dark:prose-invert max-w-none'
          />
        </article>
      )}
    </PublicLayout>
  )
}
