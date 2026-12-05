import { Link, useNavigate } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import type { QuotaDataItem } from '@/features/dashboard/types'
import { EXCLUDED_GROUPS, FILTER_ALL } from '@/features/pricing/constants'
import type { usePricingData } from '@/features/pricing/hooks/use-pricing-data'
import type { PricingModel } from '@/features/pricing/types'
import { toIntlLocale } from '@/i18n/languages'
import { getChartSeriesColor } from '@/lib/colors'
import { formatQuotedAmount } from '@/lib/currency'
import { formatCompactNumber, formatNumber, formatQuota } from '@/lib/format'
import { getLobeIcon } from '@/lib/lobe-icon'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { summarizeOverviewModels } from './use-overview-report'

const circumference = 2 * Math.PI * 56

type Spending = { name: string; quota: number; count: number; tokens: number }
type PricingCatalog = ReturnType<typeof usePricingData>

function resolveFallbackOfficialQuota(
  quota: number,
  entry: PricingModel | undefined,
  groupRatio: Record<string, number>
): number | undefined {
  if (!entry || !Array.isArray(entry.enable_groups)) return undefined
  const enabledGroups = entry.enable_groups.filter(
    (group) => group !== FILTER_ALL && !EXCLUDED_GROUPS.includes(group)
  )
  if (enabledGroups.length === 0) return undefined
  const uniqueRatios = new Set<number>()
  for (const group of enabledGroups) {
    const ratio = groupRatio[group]
    if (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio <= 0) {
      return undefined
    }
    uniqueRatios.add(ratio)
  }
  if (uniqueRatios.size !== 1) return undefined
  const [ratio] = uniqueRatios
  return Math.round(quota / ratio)
}

function spendingRows(
  rows: QuotaDataItem[],
  metadata: Map<string, PricingModel>,
  groupRatio: Record<string, number>
) {
  const summaries = summarizeOverviewModels(rows)
  const total = summaries.reduce((sum, item) => sum + item.quota, 0)
  const totalCount = summaries.reduce((sum, item) => sum + item.count, 0)
  const totalTokens = summaries.reduce((sum, item) => sum + item.token, 0)
  let offset = 0
  let totalOfficial = 0
  let allModelsHaveOfficial = summaries.length > 0
  const models = summaries.map((item) => {
    const share = total > 0 ? item.quota / total : 0
    const officialQuota =
      item.officialQuota ??
      resolveFallbackOfficialQuota(
        item.quota,
        metadata.get(item.name),
        groupRatio
      )
    if (officialQuota != null) {
      totalOfficial += officialQuota
    } else {
      allModelsHaveOfficial = false
    }
    const result = {
      name: item.name,
      quota: item.quota,
      count: item.count,
      tokens: item.token,
      officialQuota,
      share,
      color: item.color,
      offset,
    }
    offset += share * circumference
    return result
  })
  return {
    total,
    totalCount,
    totalTokens,
    totalOfficial: allModelsHaveOfficial ? totalOfficial : undefined,
    models,
  }
}

export function ModelSpendingPanel(props: {
  rows: QuotaDataItem[]
  catalog: PricingCatalog
  isPending?: boolean
  isError?: boolean
  onRetry?: () => void
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const navigate = useNavigate()
  const quotaPerUnit = useSystemConfigStore(
    (state) => state.config.currency.quotaPerUnit || 500000
  )
  const [focus, setFocus] = useState<string | null>(null)
  const metadata = useMemo(
    () =>
      new Map(props.catalog.models.map((model) => [model.model_name, model])),
    [props.catalog.models]
  )
  const spending = useMemo(
    () => spendingRows(props.rows, metadata, props.catalog.groupRatio),
    [props.rows, metadata, props.catalog.groupRatio]
  )
  const selected = spending.models.find((item) => item.name === focus)
  const percent = (share: number) =>
    `${formatNumber(Math.round(share * 100), locale)}%`
  const formatOfficialUsd = (officialQuota: number) =>
    formatQuotedAmount(officialQuota / quotaPerUnit, 'USD', {
      locale,
      digitsLarge: 2,
      digitsSmall: 4,
      abbreviate: true,
    })
  const formatOfficialTooltip = (officialQuota: number) => {
    const officialUsd = officialQuota / quotaPerUnit
    const usdText = formatQuotedAmount(officialUsd, 'USD', {
      locale,
      digitsLarge: 2,
      digitsSmall: 4,
      abbreviate: false,
    })
    const exchangeRate = props.catalog.usdExchangeRate
    if (Number.isFinite(exchangeRate) && exchangeRate > 1.05) {
      const cnyText = formatQuotedAmount(officialUsd * exchangeRate, 'CNY', {
        locale,
        digitsLarge: 2,
        digitsSmall: 2,
        abbreviate: false,
      })
      return `${t('Official standard')} (1x): ${usdText} (≈ ${cnyText})`
    }
    return `${t('Official standard')} (1x): ${usdText}`
  }
  const hasData =
    !props.isPending && !props.isError && spending.models.length > 0

  return (
    <section
      className='dash-panel overview-report-model-share'
      aria-label={t('Model spending share')}
    >
      <div className='dash-panel-head'>
        <h2 className='dash-panel-title'>{t('Model spending share')}</h2>
        {hasData && (
          <div className='dash-model-head-stats tabular-nums'>
            <span className='console-head-meta'>
              {t('Total')} {formatQuota(spending.total)}
            </span>
            {spending.totalOfficial != null && (
              <span
                className='dash-official-pill'
                title={formatOfficialTooltip(spending.totalOfficial)}
              >
                {t('Official standard')}{' '}
                {formatOfficialUsd(spending.totalOfficial)}
              </span>
            )}
          </div>
        )}
      </div>
      {props.isPending && (
        <LoadingState size='sm' className='overview-report-state' />
      )}
      {props.isError && (
        <div role='alert'>
          <ErrorState
            title={t('Failed to load')}
            className='overview-report-state'
            onRetry={props.onRetry}
          />
        </div>
      )}
      {!props.isPending && !props.isError && !spending.models.length && (
        <p className='overview-report-state'>{t('No data available')}</p>
      )}
      {hasData && (
        <div className='dash-pie-layout'>
          <div className='dash-pie-aside'>
            <div className='dash-pie-wrap'>
              <svg
                className='dash-pie-svg'
                viewBox='0 0 152 152'
                role='img'
                aria-label={t('Model spending share')}
              >
                <circle
                  cx='76'
                  cy='76'
                  r='56'
                  fill='none'
                  stroke='var(--bg-cream)'
                  strokeWidth='20'
                />
                {spending.models
                  .filter((item) => item.share > 0)
                  .map((item) => {
                    const length = circumference * item.share
                    const gap = length < 2.2 || item.share === 1 ? 0 : 2.2
                    const known = metadata.has(item.name)
                    return (
                      <circle
                        key={item.name}
                        className='dash-pie-seg'
                        data-linked={known}
                        cx='76'
                        cy='76'
                        r='56'
                        fill='none'
                        stroke={item.color}
                        strokeWidth={focus === item.name ? 23 : 20}
                        opacity={selected && focus !== item.name ? 0.45 : 1}
                        strokeDasharray={`${length - gap} ${circumference}`}
                        strokeDashoffset={-item.offset}
                        transform='rotate(-90 76 76)'
                        onPointerEnter={() => setFocus(item.name)}
                        onPointerLeave={() => setFocus(null)}
                        onClick={
                          known
                            ? () =>
                                void navigate({
                                  to: '/pricing/$modelId',
                                  params: { modelId: item.name },
                                })
                            : undefined
                        }
                      >
                        <title>
                          {item.name || t('Unknown')} ·{' '}
                          {formatQuota(item.quota)} · {percent(item.share)}
                          {item.officialQuota != null
                            ? ` · ${t('Official')} ${formatOfficialUsd(item.officialQuota)}`
                            : ''}
                        </title>
                      </circle>
                    )
                  })}
              </svg>
              <div className='dash-pie-center' aria-hidden='true'>
                <span className='dash-pie-center-val tabular-nums'>
                  {selected
                    ? percent(selected.share)
                    : formatQuota(spending.total)}
                </span>
                <span className='dash-pie-center-sub'>
                  {selected
                    ? selected.name || t('Unknown')
                    : t('{{count}} models', { count: spending.models.length })}
                </span>
                {selected && selected.officialQuota != null && (
                  <span className='dash-pie-center-official tabular-nums'>
                    {t('Official')} {formatOfficialUsd(selected.officialQuota)}
                  </span>
                )}
              </div>
            </div>
            <div className='dash-pie-summary tabular-nums'>
              <div className='dash-pie-summary-item'>
                <span className='dash-pie-summary-label'>{t('Requests')}</span>
                <strong className='dash-pie-summary-val'>
                  {formatNumber(spending.totalCount, locale)}
                </strong>
              </div>
              <div className='dash-pie-summary-item'>
                <span className='dash-pie-summary-label'>{t('Tokens')}</span>
                <strong
                  className='dash-pie-summary-val'
                  title={formatNumber(spending.totalTokens, locale)}
                >
                  {formatCompactNumber(spending.totalTokens, locale)}
                </strong>
              </div>
            </div>
          </div>
          <div className='dash-pie-legend'>
            {spending.models.map((item) => {
              const name = item.name || t('Unknown')
              const officialText =
                item.officialQuota != null
                  ? formatOfficialUsd(item.officialQuota)
                  : null
              const contents = (
                <div className='dash-pie-item-content'>
                  <div className='dash-pie-item-top'>
                    <span className='dash-pie-item-left'>
                      <span
                        className='dash-pie-swatch'
                        aria-hidden='true'
                        style={{ backgroundColor: item.color }}
                      />
                      <span className='dash-pie-name'>{name}</span>
                    </span>
                    <span className='dash-pie-stat tabular-nums'>
                      <strong>{formatQuota(item.quota)}</strong> ·{' '}
                      {percent(item.share)}
                    </span>
                  </div>
                  <div className='dash-pie-item-meta tabular-nums'>
                    <span className='dash-pie-meta-usage'>
                      <span>
                        {t('{{value}} requests', {
                          value: formatNumber(item.count, locale),
                        })}
                      </span>
                      <span aria-hidden='true'>·</span>
                      <span title={formatNumber(item.tokens, locale)}>
                        {formatCompactNumber(item.tokens, locale)} {t('Tokens')}
                      </span>
                    </span>
                    {officialText && item.officialQuota != null && (
                      <span
                        className='dash-pie-official'
                        title={formatOfficialTooltip(item.officialQuota)}
                      >
                        {t('Official')} {officialText}
                      </span>
                    )}
                  </div>
                </div>
              )
              const interaction = {
                title: name,
                className: 'dash-pie-item',
                onPointerEnter: () => setFocus(item.name),
                onPointerLeave: () => setFocus(null),
                onFocus: () => setFocus(item.name),
                onBlur: () => setFocus(null),
              }
              return metadata.has(item.name) ? (
                <Link
                  key={item.name}
                  to='/pricing/$modelId'
                  params={{ modelId: item.name }}
                  {...interaction}
                >
                  {contents}
                </Link>
              ) : (
                <div key={item.name} {...interaction}>
                  {contents}
                </div>
              )
            })}
          </div>
        </div>
      )}
    </section>
  )
}

export function VendorBreakdownPanel(props: {
  rows: QuotaDataItem[]
  catalog: PricingCatalog
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const metadata = useMemo(
    () =>
      new Map(props.catalog.models.map((model) => [model.model_name, model])),
    [props.catalog.models]
  )
  const summaries = useMemo(
    () => summarizeOverviewModels(props.rows),
    [props.rows]
  )
  const totalQuota = useMemo(
    () => summaries.reduce((sum, item) => sum + item.quota, 0),
    [summaries]
  )
  const vendors = useMemo(() => {
    const totals = new Map<number, Spending & { id: number; icon?: string }>()
    for (const model of summaries) {
      const entry = metadata.get(model.name)
      const id = entry?.vendor_name ? (entry.vendor_id ?? 0) : 0
      const vendor = totals.get(id) ?? {
        id,
        name: entry?.vendor_name ?? '',
        icon: entry?.vendor_icon,
        quota: 0,
        count: 0,
        tokens: 0,
      }
      vendor.quota += model.quota
      vendor.count += model.count
      vendor.tokens += model.token
      totals.set(id, vendor)
    }
    return [...totals.values()].sort(
      (left, right) =>
        right.quota - left.quota || left.name.localeCompare(right.name)
    )
  }, [metadata, summaries])
  const percent = (share: number) =>
    `${formatNumber(Math.round(share * 100), locale)}%`
  const knownVendorCount = vendors.filter((vendor) => vendor.id !== 0).length
  const vendorReady = !props.catalog.isLoading && !props.catalog.error
  const empty = (
    <p className='overview-report-state'>{t('No data available')}</p>
  )

  return (
    <section
      className='dash-panel overview-report-vendor-share'
      aria-label={t('Vendor spending breakdown')}
    >
      <div className='dash-panel-head'>
        <h2 className='dash-panel-title'>{t('Vendor spending breakdown')}</h2>
        {vendorReady && (
          <span className='console-head-meta tabular-nums'>
            {t('{{count}} vendors', { count: knownVendorCount })}
          </span>
        )}
      </div>
      {props.catalog.isLoading && (
        <LoadingState size='sm' className='overview-report-state' />
      )}
      {props.catalog.error && (
        <div role='alert'>
          <ErrorState
            title={t('Failed to load model metadata')}
            className='overview-report-state'
            onRetry={() => void props.catalog.refetch()}
          />
        </div>
      )}
      {vendorReady && !vendors.length && empty}
      {vendorReady && vendors.length > 0 && (
        <ul className='dash-vendor-list'>
          {vendors.map((vendor, index) => {
            const share = totalQuota > 0 ? vendor.quota / totalQuota : 0
            const name = vendor.name || t('Unassigned vendor')
            return (
              <li key={vendor.id} className='dash-vendor-row'>
                <div className='dash-vendor-top'>
                  <span className='dash-vendor-id'>
                    <span className='dash-vendor-logo' aria-hidden='true'>
                      {vendor.icon
                        ? getLobeIcon(vendor.icon, 15)
                        : name.slice(0, 1)}
                    </span>
                    <span className='dash-vendor-name' title={name}>
                      {name}
                    </span>
                  </span>
                  <span className='dash-vendor-nums tabular-nums'>
                    <strong>{formatQuota(vendor.quota)}</strong> ·{' '}
                    {percent(share)}
                  </span>
                </div>
                <div className='dash-share-track' aria-hidden='true'>
                  <div
                    className='dash-share-fill'
                    style={{
                      width: `${Math.max(0, Math.min(100, share * 100))}%`,
                      backgroundColor: getChartSeriesColor(index),
                    }}
                  />
                </div>
                <div className='dash-vendor-sub tabular-nums'>
                  <span>
                    {t('{{value}} requests', {
                      value: formatNumber(vendor.count, locale),
                    })}
                  </span>
                  <span>
                    {formatCompactNumber(vendor.tokens, locale)} {t('Tokens')}
                  </span>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
