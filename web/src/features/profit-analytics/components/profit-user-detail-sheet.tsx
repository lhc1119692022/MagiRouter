import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { GroupBadge } from '@/components/group-badge'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { toIntlLocale } from '@/i18n/languages'
import { formatCompactNumber, formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import {
  formatDateTime,
  formatMoney,
  formatOneDecimal,
  marginToneClass,
} from '../lib/format'
import type { ProfitRecentOrderItem, ProfitUserBreakdown } from '../types'

interface ProfitUserDetailSheetProps {
  user: ProfitUserBreakdown | null
  onOpenChange: (open: boolean) => void
  symbol: string
  orders: ProfitRecentOrderItem[]
}

export function ProfitUserDetailSheet(props: ProfitUserDetailSheetProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const user = props.user

  const userOrders = useMemo(() => {
    if (!user) return []
    return props.orders.filter((item) => item.user_id === user.user_id)
  }, [props.orders, user])

  const orderTypeLabel = (
    orderType: 'topup' | 'subscription' | 'subscription_balance'
  ): string => {
    if (orderType === 'subscription') return t('Subscription direct pay')
    if (orderType === 'subscription_balance') return t('Subscription balance')
    return t('Wallet top-up')
  }

  return (
    <Sheet open={user !== null} onOpenChange={props.onOpenChange}>
      <SheetContent className='w-full overflow-y-auto sm:max-w-lg'>
        {user && (
          <>
            <SheetHeader className='pb-2'>
              <div className='flex flex-wrap items-center gap-2'>
                <SheetTitle>
                  {user.display_name || user.username || `#${user.user_id}`}
                </SheetTitle>
                {user.group && <GroupBadge group={user.group} size='sm' />}
                {user.user_deleted && (
                  <Badge
                    variant='outline'
                    className='border-amber-500/40 text-amber-700 dark:text-amber-400'
                  >
                    {t('Deleted user')}
                  </Badge>
                )}
              </div>
              <SheetDescription>
                @{user.username || `user_${user.user_id}`} · #{user.user_id}
              </SheetDescription>
            </SheetHeader>

            <div className='space-y-5 px-4 pb-6'>
              <div className='grid grid-cols-2 gap-3'>
                <div className='bg-muted/40 rounded-lg p-3'>
                  <div className='text-muted-foreground text-xs'>
                    {t('Cash paid')}
                  </div>
                  <div className='mt-1 text-lg font-semibold tabular-nums'>
                    {formatMoney(user.cash_paid, props.symbol, locale)}
                  </div>
                  <div className='text-muted-foreground mt-0.5 text-[11px] tabular-nums'>
                    {t('Net {{net}} · {{count}} orders', {
                      net: formatMoney(
                        user.net_cash_paid,
                        props.symbol,
                        locale
                      ),
                      count: user.paid_orders,
                    })}
                  </div>
                </div>

                <div className='bg-muted/40 rounded-lg p-3'>
                  <div className='text-muted-foreground text-xs'>
                    {t('Billed consumption')}
                  </div>
                  <div className='mt-1 text-lg font-semibold tabular-nums'>
                    {formatMoney(user.billed_local, props.symbol, locale)}
                  </div>
                  <div className='text-muted-foreground mt-0.5 text-[11px] tabular-nums'>
                    {formatNumber(user.requests, locale)} {t('Requests')} ·{' '}
                    {formatCompactNumber(user.tokens, locale)} {t('Tokens')}
                  </div>
                </div>

                <div className='bg-muted/40 rounded-lg p-3'>
                  <div className='text-muted-foreground text-xs'>
                    {t('Gross profit')}
                  </div>
                  <div
                    className={cn(
                      'mt-1 text-lg font-semibold tabular-nums',
                      marginToneClass(user.gross_profit)
                    )}
                  >
                    {formatMoney(user.gross_profit, props.symbol, locale, true)}
                  </div>
                  <div className='text-muted-foreground mt-0.5 text-[11px] tabular-nums'>
                    {t('Upstream cost')}{' '}
                    {formatMoney(user.estimated_cost, props.symbol, locale)}
                    {user.billed_local > 0
                      ? ` · ${formatOneDecimal(user.margin_rate, locale)}%`
                      : ''}
                  </div>
                </div>

                <div className='bg-muted/40 rounded-lg p-3'>
                  <div className='text-muted-foreground text-xs'>
                    {t('Remaining balance')}
                  </div>
                  <div className='mt-1 text-lg font-semibold tabular-nums'>
                    {formatMoney(
                      user.total_remaining_local,
                      props.symbol,
                      locale
                    )}
                  </div>
                  <div className='text-muted-foreground mt-0.5 text-[11px] tabular-nums'>
                    {t('Wallet {{wallet}} · Sub {{sub}}', {
                      wallet: formatMoney(
                        user.remaining_wallet_local,
                        props.symbol,
                        locale
                      ),
                      sub: formatMoney(
                        user.remaining_sub_local,
                        props.symbol,
                        locale
                      ),
                    })}
                  </div>
                </div>
              </div>

              <div className='space-y-2 text-sm'>
                <div className='text-muted-foreground text-xs font-medium'>
                  {t('Cash & consumption reconciliation')}
                </div>
                <div className='space-y-1.5 rounded-lg border p-3 text-xs'>
                  <div className='flex items-center justify-between'>
                    <span className='text-muted-foreground'>
                      {t('Wallet top-up')} / {t('Subscription direct')}
                    </span>
                    <span className='tabular-nums'>
                      {formatMoney(
                        user.wallet_topup_money,
                        props.symbol,
                        locale
                      )}{' '}
                      /{' '}
                      {formatMoney(
                        user.subscription_direct_money,
                        props.symbol,
                        locale
                      )}
                    </span>
                  </div>
                  {user.subscription_balance_money > 0 && (
                    <div className='flex items-center justify-between'>
                      <span className='text-muted-foreground'>
                        {t('Balance sub conversion')}
                      </span>
                      <span className='tabular-nums'>
                        {formatMoney(
                          user.subscription_balance_money,
                          props.symbol,
                          locale
                        )}
                      </span>
                    </div>
                  )}
                  <div className='flex items-center justify-between'>
                    <span className='text-muted-foreground'>
                      {t('Cash vs consumption gap')}
                    </span>
                    <span
                      className={cn(
                        'font-medium tabular-nums',
                        marginToneClass(user.cash_vs_billed_diff)
                      )}
                    >
                      {formatMoney(
                        user.cash_vs_billed_diff,
                        props.symbol,
                        locale,
                        true
                      )}
                    </span>
                  </div>
                  <div className='flex items-center justify-between'>
                    <span className='text-muted-foreground'>
                      {t('Cash net contribution')}
                    </span>
                    <span
                      className={cn(
                        'font-medium tabular-nums',
                        marginToneClass(user.cash_net_contribution)
                      )}
                    >
                      {formatMoney(
                        user.cash_net_contribution,
                        props.symbol,
                        locale,
                        true
                      )}
                    </span>
                  </div>
                  {(user.redeemed_local > 0 || user.checkin_local > 0) && (
                    <div className='flex items-center justify-between'>
                      <span className='text-muted-foreground'>
                        {t('Giveaways (redemption / check-in)')}
                      </span>
                      <span className='tabular-nums'>
                        {formatMoney(user.redeemed_local, props.symbol, locale)}{' '}
                        /{' '}
                        {formatMoney(user.checkin_local, props.symbol, locale)}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {(user.top_channels?.length ?? 0) > 0 && (
                <>
                  <Separator />
                  <div className='space-y-2'>
                    <div className='text-muted-foreground text-xs font-medium'>
                      {t('Upstream channel attribution')}
                    </div>
                    <div className='divide-y rounded-lg border'>
                      {user.top_channels?.map((ch) => {
                        const share =
                          user.billed_local > 0
                            ? (ch.billed_local / user.billed_local) * 100
                            : 0
                        return (
                          <div
                            key={ch.channel_id}
                            className='flex items-center justify-between gap-2 px-3 py-2 text-xs'
                          >
                            <div className='min-w-0'>
                              <div className='truncate font-medium'>
                                {ch.channel_name}
                              </div>
                              <div className='text-muted-foreground tabular-nums'>
                                {formatNumber(ch.requests, locale)}{' '}
                                {t('Requests')} ·{' '}
                                {formatOneDecimal(share, locale)}%
                              </div>
                            </div>
                            <div className='shrink-0 text-right tabular-nums'>
                              <div className='font-medium'>
                                {formatMoney(
                                  ch.billed_local,
                                  props.symbol,
                                  locale
                                )}
                              </div>
                              <div className='text-muted-foreground'>
                                {t('Cost')}{' '}
                                {formatMoney(
                                  ch.estimated_cost,
                                  props.symbol,
                                  locale
                                )}
                              </div>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                </>
              )}

              {(user.top_models?.length ?? 0) > 0 && (
                <div className='space-y-2'>
                  <div className='text-muted-foreground text-xs font-medium'>
                    {t('Top models consumed')}
                  </div>
                  <div className='divide-y rounded-lg border'>
                    {user.top_models?.map((item) => (
                      <div
                        key={item.model_name}
                        className='flex items-center justify-between gap-2 px-3 py-2 text-xs'
                      >
                        <div className='min-w-0'>
                          <div className='truncate font-mono font-medium'>
                            {item.model_name}
                          </div>
                          <div className='text-muted-foreground tabular-nums'>
                            {formatNumber(item.requests, locale)}{' '}
                            {t('Requests')}
                          </div>
                        </div>
                        <div className='shrink-0 text-right tabular-nums'>
                          <div className='font-medium'>
                            {formatMoney(
                              item.billed_local,
                              props.symbol,
                              locale
                            )}
                          </div>
                          <div className='text-muted-foreground'>
                            {t('Cost')}{' '}
                            {formatMoney(
                              item.estimated_cost,
                              props.symbol,
                              locale
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {userOrders.length > 0 && (
                <div className='space-y-2'>
                  <div className='text-muted-foreground text-xs font-medium'>
                    {t('Paid orders in period')} ({userOrders.length})
                  </div>
                  <div className='divide-y rounded-lg border'>
                    {userOrders.map((order) => (
                      <div
                        key={`${order.order_type}-${order.trade_no}`}
                        className='flex items-center justify-between gap-2 px-3 py-2 text-xs'
                      >
                        <div className='min-w-0'>
                          <div className='truncate font-mono font-medium'>
                            {order.trade_no}
                          </div>
                          <div className='text-muted-foreground'>
                            {orderTypeLabel(order.order_type)} ·{' '}
                            {order.payment_method.toUpperCase()}
                          </div>
                        </div>
                        <div className='shrink-0 text-right tabular-nums'>
                          <div className='font-medium'>
                            {formatMoney(order.money, props.symbol, locale)}
                          </div>
                          <div className='text-muted-foreground'>
                            {formatDateTime(order.completed_at, locale)}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
