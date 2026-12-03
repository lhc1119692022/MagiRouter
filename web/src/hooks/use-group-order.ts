import {
  QueryClient,
  QueryClientContext,
  useQuery,
} from '@tanstack/react-query'
import { useContext, useMemo } from 'react'

import type { SystemStatus } from '@/features/auth/types'
import { getConfiguredGroupOrder } from '@/lib/group-order'
import { readCachedStatus, STATUS_QUERY_KEY } from '@/lib/status-query'

const FALLBACK_QUERY_CLIENT = new QueryClient({
  defaultOptions: { queries: { enabled: false, retry: false } },
})

export function useConfiguredGroupOrder(): string[] {
  const queryClient = useContext(QueryClientContext)
  const { data } = useQuery(
    {
      queryKey: STATUS_QUERY_KEY,
      queryFn: () => readCachedStatus() as SystemStatus | null,
      enabled: false,
    },
    queryClient ?? FALLBACK_QUERY_CLIENT
  )

  return useMemo(
    () =>
      getConfiguredGroupOrder(
        (data as SystemStatus | null | undefined) ??
          (readCachedStatus() as SystemStatus | null)
      ),
    [data]
  )
}
