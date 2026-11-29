import { Coins, CreditCard, TrendingUp, Wallet } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Card, CardContent } from '@/components/ui/card'
import { IconBadge } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { toIntlLocale } from '@/i18n/languages'
import { formatCompactNumber, formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import {
  deltaBadgeClass,
  formatDeltaPercent,
  formatMoney,
  formatOneDecimal,
  marginToneClass,
} from '../lib/format'
import type { ProfitSummary } from '../types'

interface ProfitHeroCardsProps {
  summary: ProfitSummary | undefined
  symbol: string
  loading: boolean
}

export function ProfitHeroCards(props: ProfitHeroCardsProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const summary = props.summary

  if (props.loading && !summary) {
    return (
      <div className='grid gap-4 sm:grid-cols-2 xl:grid-cols-4'>
        {[0, 1, 2, 3].map((item) => (
          <Card key={item}>
            <CardContent className='space-y-3 p-5'>
              <Skeleton className='h-4 w-24' />
              <Skeleton className='h-8 w-36' />
              <Skeleton className='h-3.5 w-44' />
            </CardContent>
          </Card>
        ))}
      </div>
    )
  }

  const cashDelta = formatDeltaPercent(summary?.cash_revenue_change_pct, locale)
  const billedDelta = formatDeltaPercent(
    summary?.billed_local_change_pct,
    locale
  )
  const upstreamDelta = formatDeltaPercent(
    summary?.upstream_cost_change_pct,
    locale
  )
  const paidOrdersCount =
    (summary?.wallet_topup_orders ?? 0) +
    (summary?.subscription_direct_orders ?? 0)
  const fixedCostTotal =
    (summary?.channel_fixed_cost ?? 0) + (summary?.platform_fixed_cost ?? 0)

  let profitCardTone = ''
  if (summary && summary.billed_gross_profit > 0) {
    profitCardTone =
      'border-emerald-500/30 bg-emerald-500/[0.03] dark:bg-emerald-500/[0.06]'
  } else if (summary && summary.billed_gross_profit < 0) {
    profitCardTone =
      'border-destructive/30 bg-destructive/[0.03] dark:bg-destructive/[0.06]'
  }

  let marginBadgeTone = 'bg-muted text-muted-foreground'
  if (summary && summary.billed_gross_profit > 0) {
    marginBadgeTone = 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
  } else if (summary && summary.billed_gross_profit < 0) {
    marginBadgeTone = 'bg-destructive/12 text-destructive'
  }

  return (
    <div className='grid gap-4 sm:grid-cols-2 xl:grid-cols-4'>
      <Card>
        <CardContent className='flex h-full flex-col justify-between gap-3 p-5'>
          <div className='flex items-center justify-between gap-2'>
            <span className='text-muted-foreground text-xs font-medium'>
              {t('Cash revenue')}
            </span>
            <IconBadge tone='chart-1' size='stat'>
              <Wallet aria-hidden='true' />
            </IconBadge>
          </div>
          <div className='flex flex-wrap items-baseline gap-2'>
            <span className='text-2xl font-bold tracking-tight tabular-nums sm:text-3xl'>
              {summary
                ? formatMoney(summary.cash_revenue, props.symbol, locale)
                : '-'}
            </span>
            {cashDelta && (
              <span
                className={cn(
                  'inline-flex items-center rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums',
                  deltaBadgeClass(summary?.cash_revenue_change_pct)
                )}
              >
                {cashDelta}
              </span>
            )}
          </div>
          <p className='text-muted-foreground truncate text-xs tabular-nums'>
            {summary
              ? t('Net {{net}} · {{orders}} orders · {{users}} payers', {
                  net: formatMoney(
                    summary.net_cash_inflow,
                    props.symbol,
                    locale
                  ),
                  orders: formatNumber(paidOrdersCount, locale),
                  users: formatNumber(summary.paying_users, locale),
                })
              : '-'}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardContent className='flex h-full flex-col justify-between gap-3 p-5'>
          <div className='flex items-center justify-between gap-2'>
            <span className='text-muted-foreground text-xs font-medium'>
              {t('Billed consumption')}
            </span>
            <IconBadge tone='chart-2' size='stat'>
              <Coins aria-hidden='true' />
            </IconBadge>
          </div>
          <div className='flex flex-wrap items-baseline gap-2'>
            <span className='text-2xl font-bold tracking-tight tabular-nums sm:text-3xl'>
              {summary
                ? formatMoney(summary.billed_local, props.symbol, locale)
                : '-'}
            </span>
            {billedDelta && (
              <span
                className={cn(
                  'inline-flex items-center rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums',
                  deltaBadgeClass(summary?.billed_local_change_pct)
                )}
              >
                {billedDelta}
              </span>
            )}
          </div>
          <p className='text-muted-foreground truncate text-xs tabular-nums'>
            {summary
              ? `${formatMoney(summary.billed_usd, '$', locale)} · ${t(
                  '{{users}} active · {{requests}} req',
                  {
                    users: formatNumber(summary.active_users, locale),
                    requests: formatCompactNumber(
                      summary.total_requests,
                      locale
                    ),
                  }
                )}`
              : '-'}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardContent className='flex h-full flex-col justify-between gap-3 p-5'>
          <div className='flex items-center justify-between gap-2'>
            <span className='text-muted-foreground text-xs font-medium'>
              {t('Estimated total cost')}
            </span>
            <IconBadge tone='chart-3' size='stat'>
              <CreditCard aria-hidden='true' />
            </IconBadge>
          </div>
          <div className='flex flex-wrap items-baseline gap-2'>
            <span className='text-2xl font-bold tracking-tight tabular-nums sm:text-3xl'>
              {summary
                ? formatMoney(
                    summary.total_estimated_cost,
                    props.symbol,
                    locale
                  )
                : '-'}
            </span>
            {upstreamDelta && (
              <span
                className={cn(
                  'inline-flex items-center rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums',
                  deltaBadgeClass(summary?.upstream_cost_change_pct, true)
                )}
                title={t('Upstream variable cost vs previous period')}
              >
                {upstreamDelta}
              </span>
            )}
          </div>
          <p className='text-muted-foreground truncate text-xs tabular-nums'>
            {summary
              ? t('Upstream {{upstream}} · Fixed {{fixed}}', {
                  upstream: formatMoney(
                    summary.upstream_variable_cost,
                    props.symbol,
                    locale
                  ),
                  fixed: formatMoney(fixedCostTotal, props.symbol, locale),
                })
              : '-'}
          </p>
        </CardContent>
      </Card>

      <Card className={profitCardTone}>
        <CardContent className='flex h-full flex-col justify-between gap-3 p-5'>
          <div className='flex items-center justify-between gap-2'>
            <span className='text-muted-foreground text-xs font-medium'>
              {t('Billed gross profit')}
            </span>
            <IconBadge tone='chart-1' size='stat'>
              <TrendingUp aria-hidden='true' />
            </IconBadge>
          </div>
          <div className='flex flex-wrap items-baseline gap-2'>
            <span
              className={cn(
                'text-2xl font-bold tracking-tight tabular-nums sm:text-3xl',
                summary ? marginToneClass(summary.billed_gross_profit) : ''
              )}
            >
              {summary
                ? formatMoney(
                    summary.billed_gross_profit,
                    props.symbol,
                    locale,
                    true
                  )
                : '-'}
            </span>
            {summary && summary.billed_local > 0 && (
              <span
                className={cn(
                  'inline-flex items-center rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums',
                  marginBadgeTone
                )}
              >
                {t('Gross {{pct}}%', {
                  pct: formatOneDecimal(summary.billed_gross_margin, locale),
                })}
              </span>
            )}
          </div>
          <p className='text-muted-foreground truncate text-xs tabular-nums'>
            {summary
              ? t('Cash net {{cashNet}} · Billed net {{billedNet}}', {
                  cashNet: formatMoney(
                    summary.cash_net_profit,
                    props.symbol,
                    locale,
                    true
                  ),
                  billedNet: formatMoney(
                    summary.billed_net_profit,
                    props.symbol,
                    locale,
                    true
                  ),
                })
              : '-'}
          </p>
        </CardContent>
      </Card>
    </div>
  )
}
