import type { SystemStatus } from '@/features/auth/types'
import { parsePricingFilterOrderConfig } from '@/features/pricing/lib/filter-order-config'

export function getConfiguredGroupOrder(
  status?: SystemStatus | null
): string[] {
  return parsePricingFilterOrderConfig(
    status?.pricing_filter_order ?? status?.data?.pricing_filter_order
  ).groups
}

export function sortItemsByGroupOrder<T>(
  items: readonly T[],
  getGroupName: (item: T) => string,
  configuredOrder?: readonly string[],
  options?: { pinFirst?: readonly string[] }
): T[] {
  if (items.length <= 1) return [...items]
  const pinFirst = options?.pinFirst ?? []
  if (pinFirst.length === 0 && !configuredOrder?.length) {
    return [...items]
  }

  const pinRank = new Map<string, number>()
  for (const [index, entry] of pinFirst.entries()) {
    const trimmed = entry.trim()
    if (trimmed && !pinRank.has(trimmed)) {
      pinRank.set(trimmed, index)
    }
  }

  const orderRank = new Map<string, number>()
  for (const [index, entry] of (configuredOrder ?? []).entries()) {
    const trimmed = entry.trim()
    if (trimmed && !orderRank.has(trimmed)) {
      orderRank.set(trimmed, index)
    }
  }

  return items
    .map((item, originalIndex) => ({
      item,
      groupName: getGroupName(item).trim(),
      originalIndex,
    }))
    .sort((left, right) => {
      const leftPin = pinRank.get(left.groupName) ?? Number.POSITIVE_INFINITY
      const rightPin = pinRank.get(right.groupName) ?? Number.POSITIVE_INFINITY
      if (leftPin !== rightPin) return leftPin - rightPin

      const leftRank = orderRank.get(left.groupName) ?? Number.POSITIVE_INFINITY
      const rightRank =
        orderRank.get(right.groupName) ?? Number.POSITIVE_INFINITY
      if (leftRank !== rightRank) return leftRank - rightRank

      return left.originalIndex - right.originalIndex
    })
    .map((entry) => entry.item)
}

export function sortGroupNamesByOrder(
  groups: readonly string[],
  configuredOrder?: readonly string[],
  options?: { pinFirst?: readonly string[] }
): string[] {
  return sortItemsByGroupOrder(
    groups,
    (group) => group,
    configuredOrder,
    options
  )
}
