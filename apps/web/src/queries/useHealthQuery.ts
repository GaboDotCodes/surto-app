import { useQuery } from '@tanstack/vue-query'
import { getHealth } from '@/api/healthApi'
import { healthKeys } from './healthKeys'

export function useHealthQuery() {
  return useQuery({
    queryKey: healthKeys.status(),
    queryFn: getHealth,
    refetchInterval: 30_000,
    staleTime: 10_000,
  })
}
