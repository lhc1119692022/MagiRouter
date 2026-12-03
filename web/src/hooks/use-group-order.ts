import { hashKey, QueryClientContext } from '@tanstack/react-query'
import { useCallback, useContext, useMemo, useSyncExternalStore } from 'react'

import type { SystemStatus } from '@/features/auth/types'
import { getConfiguredGroupOrder } from '@/lib/group-order'
import { readCachedStatus, STATUS_QUERY_KEY } from '@/lib/status-query'

const STATUS_QUERY_HASH = hashKey(STATUS_QUERY_KEY)
const NOOP_UNSUBSCRIBE = () => {}

export function useConfiguredGroupOrder(): string[] {
  const queryClient = useContext(QueryClientContext)
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!queryClient) return NOOP_UNSUBSCRIBE
      return queryClient.getQueryCache().subscribe((event) => {
        if (
          event.query.queryHash === STATUS_QUERY_HASH &&
          (event.type === 'added' ||
            event.type === 'updated' ||
            event.type === 'removed')
        ) {
          onStoreChange()
        }
      })
    },
    [queryClient]
  )
  const getSnapshot = useCallback(
    () =>
      queryClient?.getQueryData<SystemStatus | null>(STATUS_QUERY_KEY) ??
      undefined,
    [queryClient]
  )
  const data = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  return useMemo(
    () =>
      getConfiguredGroupOrder(
        data ?? (readCachedStatus() as SystemStatus | null)
      ),
    [data]
  )
}
