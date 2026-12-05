import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import { toValue, type MaybeRefOrGetter } from 'vue'
import type { UpdateOperationalSettingsInput } from '@surto/shared'
import {
  getAlegraCatalogs,
  getAlegraStatus,
  getOperationalSettings,
  updateOperationalSettings,
} from '@/api/settingsApi'
import { settingsKeys } from './settingsKeys'

export function useAlegraStatusQuery(enabled: MaybeRefOrGetter<boolean> = true) {
  return useQuery({
    queryKey: settingsKeys.alegraStatus(),
    queryFn: getAlegraStatus,
    enabled: () => toValue(enabled),
    staleTime: 15_000,
  })
}

export function useAlegraCatalogsQuery(enabled: MaybeRefOrGetter<boolean>) {
  return useQuery({
    queryKey: settingsKeys.alegraCatalogs(),
    queryFn: getAlegraCatalogs,
    enabled: () => toValue(enabled),
    staleTime: 60_000,
    retry: false,
  })
}

export function useOperationalSettingsQuery(enabled: MaybeRefOrGetter<boolean> = true) {
  return useQuery({
    queryKey: settingsKeys.defaults(),
    queryFn: getOperationalSettings,
    enabled: () => toValue(enabled),
    staleTime: 30_000,
  })
}

export function useUpdateOperationalSettingsMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: UpdateOperationalSettingsInput) => updateOperationalSettings(input),
    onSuccess: (saved) => {
      queryClient.setQueryData(settingsKeys.defaults(), saved)
      void queryClient.invalidateQueries({ queryKey: settingsKeys.defaults() })
    },
  })
}
