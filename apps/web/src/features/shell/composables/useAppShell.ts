import { computed, type ComputedRef } from 'vue'
import { useRoute } from 'vue-router'
import { ADDON_REGISTRY, type AddonMetadata, type HealthResponse } from '@surto/shared'
import { useHealthQuery } from '@/queries/useHealthQuery'

export type ShellHealthTone = 'success' | 'warning' | 'danger' | 'neutral'

export interface ShellHealthSummary {
  tone: ShellHealthTone
  label: string
  detail: string
  isLoading: boolean
  isFetching: boolean
  data: HealthResponse | undefined
}

export interface AppShellContext {
  addons: ComputedRef<readonly AddonMetadata[]>
  systemModules: ComputedRef<readonly AddonMetadata[]>
  activeModule: ComputedRef<AddonMetadata | undefined>
  health: ComputedRef<ShellHealthSummary>
  refreshHealth: () => Promise<void>
}

export function useAppShell(): AppShellContext {
  const route = useRoute()
  const healthQuery = useHealthQuery()

  const addons = computed(() => ADDON_REGISTRY.filter((entry) => entry.kind === 'addon'))
  const systemModules = computed(() => ADDON_REGISTRY.filter((entry) => entry.kind === 'system'))

  const activeModule = computed(() =>
    ADDON_REGISTRY.find((entry) => route.path.startsWith(entry.route)),
  )

  const health = computed<ShellHealthSummary>(() => {
    const data = healthQuery.data.value
    const isPending = healthQuery.isPending.value
    const isFetching = healthQuery.isFetching.value
    const isError = healthQuery.isError.value

    if (isPending) {
      return {
        tone: 'neutral',
        label: 'Verificando servidor…',
        detail: 'Consultando SQLite local',
        isLoading: true,
        isFetching,
        data: undefined,
      }
    }

    if (isError || !data) {
      return {
        tone: 'danger',
        label: 'Sin conexión con el servidor',
        detail: 'Verifica que el servicio local de Surto esté activo',
        isLoading: false,
        isFetching,
        data: undefined,
      }
    }

    if (data.status === 'ok' && data.database.status === 'up') {
      const migrationsLabel =
        data.database.migrationsApplied === 1
          ? '1 migración aplicada'
          : `${data.database.migrationsApplied} migraciones aplicadas`

      return {
        tone: 'success',
        label: 'Servidor y SQLite en línea',
        detail: `v${data.version} · ${migrationsLabel}`,
        isLoading: false,
        isFetching,
        data,
      }
    }

    return {
      tone: 'warning',
      label: 'Servidor degradado',
      detail: 'SQLite local no disponible',
      isLoading: false,
      isFetching,
      data,
    }
  })

  const refreshHealth = async () => {
    await healthQuery.refetch()
  }

  return {
    addons,
    systemModules,
    activeModule,
    health,
    refreshHealth,
  }
}
