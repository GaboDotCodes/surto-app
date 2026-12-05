import { computed, reactive, ref, watch, type ComputedRef, type Ref } from 'vue'
import {
  DEFAULT_METADATA_SIMILARITY_THRESHOLD,
  type AiModelRouting,
  type AlegraPriceList,
  type AlegraTax,
  type AlegraWarehouse,
  type LlmProvider,
  type SearchProvider,
} from '@surto/shared'
import {
  useAlegraCatalogsQuery,
  useAlegraStatusQuery,
  useOperationalSettingsQuery,
  useUpdateOperationalSettingsMutation,
} from '@/queries/useSettingsQueries'

export type IntegrationTone = 'success' | 'warning' | 'danger' | 'neutral'

export interface IntegrationCardSummary {
  title: string
  tone: IntegrationTone
  badge: string
  headline: string
  detail: string
}

export interface SelectOptionItem {
  value: string
  label: string
}

export interface SettingsFormState {
  defaultWarehouseId: string
  defaultPriceListId: string
  taxZeroId: string
  taxFiveId: string
  taxNineteenId: string
  metadataSimilarityThreshold: string
}

export interface SettingsConfigContext {
  alegraSummary: ComputedRef<IntegrationCardSummary>
  searchSummary: ComputedRef<IntegrationCardSummary>
  llmSummary: ComputedRef<IntegrationCardSummary>
  llmModels: ComputedRef<AiModelRouting | null>
  isAlegraConnected: ComputedRef<boolean>
  isCheckingStatus: ComputedRef<boolean>
  catalogsLoading: ComputedRef<boolean>
  catalogsError: ComputedRef<string | null>
  defaultsLoading: ComputedRef<boolean>
  warehouseOptions: ComputedRef<SelectOptionItem[]>
  priceListOptions: ComputedRef<SelectOptionItem[]>
  taxZeroOptions: ComputedRef<SelectOptionItem[]>
  taxFiveOptions: ComputedRef<SelectOptionItem[]>
  taxNineteenOptions: ComputedRef<SelectOptionItem[]>
  form: SettingsFormState
  thresholdError: ComputedRef<string | null>
  isSaving: ComputedRef<boolean>
  saveSuccessMessage: Ref<string | null>
  saveErrorMessage: Ref<string | null>
  lastUpdatedAt: ComputedRef<string | null>
  refreshConnections: () => Promise<void>
  saveSettings: () => Promise<void>
}

const SEARCH_PROVIDER_LABELS: Record<SearchProvider, string> = {
  serper: 'Serper.dev',
  tavily: 'Tavily',
  none: 'Desactivado',
}

const LLM_PROVIDER_LABELS: Record<LlmProvider, string> = {
  gemini: 'Google Gemini',
  openai: 'OpenAI',
  none: 'Desactivado',
}

function buildTaxOptionsForRate(
  taxes: readonly AlegraTax[],
  targetPercentage: number,
  currentValue: string,
): SelectOptionItem[] {
  const sorted = [...taxes].sort((a, b) => {
    const aMatches = Math.abs(a.percentage - targetPercentage) < 0.01 ? 0 : 1
    const bMatches = Math.abs(b.percentage - targetPercentage) < 0.01 ? 0 : 1
    if (aMatches !== bMatches) {
      return aMatches - bMatches
    }
    return a.percentage - b.percentage || a.name.localeCompare(b.name, 'es-CO')
  })

  const options: SelectOptionItem[] = sorted.map((tax) => {
    const inactiveTag = tax.status === 'inactive' ? ' [Inactivo]' : ''
    return {
      value: tax.id,
      label: `${tax.name} (${tax.percentage}%)${inactiveTag}`,
    }
  })

  if (currentValue && !options.some((opt) => opt.value === currentValue)) {
    options.unshift({
      value: currentValue,
      label: `ID actual (${currentValue})`,
    })
  }

  return options
}

function buildWarehouseOptions(
  warehouses: readonly AlegraWarehouse[],
  currentValue: string,
): SelectOptionItem[] {
  const options = warehouses.map((warehouse) => {
    const inactiveTag = warehouse.status === 'inactive' ? ' [Inactiva]' : ''
    return {
      value: warehouse.id,
      label: `${warehouse.name}${inactiveTag}`,
    }
  })

  if (currentValue && !options.some((opt) => opt.value === currentValue)) {
    options.unshift({
      value: currentValue,
      label: `ID configurado (${currentValue})`,
    })
  }

  return options
}

function buildPriceListOptions(
  priceLists: readonly AlegraPriceList[],
  currentValue: string,
): SelectOptionItem[] {
  const options = priceLists.map((list) => {
    const typeLabel =
      list.type === 'percentage' && list.percentage !== null && list.percentage !== undefined
        ? ` (${list.percentage}%)`
        : ''
    const inactiveTag = list.status === 'inactive' ? ' [Inactiva]' : ''
    return {
      value: list.id,
      label: `${list.name}${typeLabel}${inactiveTag}`,
    }
  })

  if (currentValue && !options.some((opt) => opt.value === currentValue)) {
    options.unshift({
      value: currentValue,
      label: `ID configurado (${currentValue})`,
    })
  }

  return options
}

export function useSettingsConfig(): SettingsConfigContext {
  const statusQuery = useAlegraStatusQuery()
  const isAlegraConnected = computed(() => Boolean(statusQuery.data.value?.connected))
  const catalogsQuery = useAlegraCatalogsQuery(isAlegraConnected)
  const defaultsQuery = useOperationalSettingsQuery()
  const updateMutation = useUpdateOperationalSettingsMutation()

  const form = reactive<SettingsFormState>({
    defaultWarehouseId: '',
    defaultPriceListId: '',
    taxZeroId: '',
    taxFiveId: '',
    taxNineteenId: '',
    metadataSimilarityThreshold: String(DEFAULT_METADATA_SIMILARITY_THRESHOLD),
  })

  const saveSuccessMessage = ref<string | null>(null)
  const saveErrorMessage = ref<string | null>(null)

  watch(
    () => defaultsQuery.data.value,
    (loaded) => {
      if (!loaded) {
        return
      }
      form.defaultWarehouseId = loaded.defaultWarehouseId ?? ''
      form.defaultPriceListId = loaded.defaultPriceListId ?? ''
      form.taxZeroId = loaded.taxZeroId ?? ''
      form.taxFiveId = loaded.taxFiveId ?? ''
      form.taxNineteenId = loaded.taxNineteenId ?? ''
      form.metadataSimilarityThreshold = String(loaded.metadataSimilarityThreshold)
    },
    { immediate: true },
  )

  const alegraSummary = computed<IntegrationCardSummary>(() => {
    if (statusQuery.isPending.value) {
      return {
        title: 'Alegra API v1',
        tone: 'neutral',
        badge: 'Verificando…',
        headline: 'Consultando cuenta de Alegra',
        detail: 'Validando credenciales desde el backend local',
      }
    }

    if (statusQuery.isError.value || !statusQuery.data.value) {
      return {
        title: 'Alegra API v1',
        tone: 'danger',
        badge: 'Sin respuesta',
        headline: 'No se pudo consultar el backend',
        detail: 'Verifica que el servicio local de Surto esté activo',
      }
    }

    const status = statusQuery.data.value
    if (status.connected) {
      return {
        title: 'Alegra API v1',
        tone: 'success',
        badge: 'Conectado',
        headline: status.companyName ?? 'Cuenta de Alegra activa',
        detail: 'Autenticación HTTP Basic activa exclusivamente desde .env del backend.',
      }
    }

    if (!status.configured) {
      return {
        title: 'Alegra API v1',
        tone: 'warning',
        badge: 'Sin configurar',
        headline: 'Credenciales pendientes en .env',
        detail:
          'Define ALEGRA_EMAIL y ALEGRA_API_TOKEN en el archivo .env del backend y reinicia el servicio.',
      }
    }

    return {
      title: 'Alegra API v1',
      tone: 'danger',
      badge: 'Desconectado',
      headline: 'Error al conectar con Alegra',
      detail: status.error ?? 'Revisa tus credenciales de Alegra en el archivo .env del backend.',
    }
  })

  const searchSummary = computed<IntegrationCardSummary>(() => {
    const status = statusQuery.data.value
    if (!status) {
      return {
        title: 'Búsqueda Web Colombia',
        tone: 'neutral',
        badge: 'Verificando…',
        headline: 'Consultando proveedor de Sugerencias Web',
        detail: 'Sin exponer claves al navegador',
      }
    }

    const providerName = SEARCH_PROVIDER_LABELS[status.searchProvider]
    if (status.searchProvider === 'none') {
      return {
        title: 'Búsqueda Web Colombia',
        tone: 'neutral',
        badge: 'Desactivado',
        headline: 'Sin proveedor web activo',
        detail: 'Puedes operar manualmente o configurar Serper.dev / Tavily en .env.',
      }
    }

    if (status.searchConfigured) {
      return {
        title: 'Búsqueda Web Colombia',
        tone: 'success',
        badge: 'Configurado',
        headline: providerName,
        detail: 'Listo para generar Sugerencias Web y precios de mercado en COP.',
      }
    }

    return {
      title: 'Búsqueda Web Colombia',
      tone: 'warning',
      badge: 'Clave faltante',
      headline: providerName,
      detail: 'Proveedor seleccionado en .env pero falta SEARCH_API_KEY en el backend.',
    }
  })

  const llmSummary = computed<IntegrationCardSummary>(() => {
    const status = statusQuery.data.value
    if (!status) {
      return {
        title: 'Asistencia IA Opcional',
        tone: 'neutral',
        badge: 'Verificando…',
        headline: 'Consultando proveedor de IA',
        detail: 'Operación determinista disponible sin IA',
      }
    }

    const providerName = LLM_PROVIDER_LABELS[status.llmProvider]
    if (status.llmProvider === 'none') {
      return {
        title: 'Asistencia IA Opcional',
        tone: 'neutral',
        badge: 'Desactivado',
        headline: 'Modo determinista activo',
        detail: 'Opcional para sugerir IVA DIAN y extraer Facturas de Proveedor en PDF/imagen.',
      }
    }

    if (status.llmConfigured) {
      return {
        title: 'Asistencia IA Opcional',
        tone: 'success',
        badge: 'Configurado',
        headline: providerName,
        detail: 'Disponible para normalización semántica, IVA probable y lectura de PDF/imagen.',
      }
    }

    return {
      title: 'Asistencia IA Opcional',
      tone: 'warning',
      badge: 'Clave faltante',
      headline: providerName,
      detail: 'Proveedor seleccionado en .env pero falta LLM_API_KEY en el backend.',
    }
  })

  const llmModels = computed<AiModelRouting | null>(
    () => statusQuery.data.value?.llmModels ?? null,
  )

  const warehouseOptions = computed(() =>
    buildWarehouseOptions(catalogsQuery.data.value?.warehouses ?? [], form.defaultWarehouseId),
  )

  const priceListOptions = computed(() =>
    buildPriceListOptions(catalogsQuery.data.value?.priceLists ?? [], form.defaultPriceListId),
  )

  const taxZeroOptions = computed(() =>
    buildTaxOptionsForRate(catalogsQuery.data.value?.taxes ?? [], 0, form.taxZeroId),
  )

  const taxFiveOptions = computed(() =>
    buildTaxOptionsForRate(catalogsQuery.data.value?.taxes ?? [], 5, form.taxFiveId),
  )

  const taxNineteenOptions = computed(() =>
    buildTaxOptionsForRate(catalogsQuery.data.value?.taxes ?? [], 19, form.taxNineteenId),
  )

  const thresholdError = computed<string | null>(() => {
    const parsed = Number(form.metadataSimilarityThreshold)
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
      return 'Ingresa un número decimal entre 0 y 1 (por ejemplo, 0.45).'
    }
    return null
  })

  const catalogsError = computed<string | null>(() => {
    if (!catalogsQuery.isError.value) {
      return null
    }
    return 'No se pudieron cargar los catálogos desde Alegra. Intenta verificar nuevamente la conexión.'
  })

  const refreshConnections = async () => {
    const statusResult = await statusQuery.refetch()
    if (statusResult.data?.connected) {
      await catalogsQuery.refetch()
    }
  }

  const saveSettings = async () => {
    saveSuccessMessage.value = null
    saveErrorMessage.value = null

    if (thresholdError.value) {
      saveErrorMessage.value = thresholdError.value
      return
    }

    try {
      await updateMutation.mutateAsync({
        defaultWarehouseId: form.defaultWarehouseId || null,
        defaultPriceListId: form.defaultPriceListId || null,
        taxZeroId: form.taxZeroId || null,
        taxFiveId: form.taxFiveId || null,
        taxNineteenId: form.taxNineteenId || null,
        metadataSimilarityThreshold: Number(form.metadataSimilarityThreshold),
      })
      saveSuccessMessage.value = 'Configuración operativa guardada en SQLite local.'
    } catch {
      saveErrorMessage.value = 'No se pudo guardar la configuración operativa. Intenta nuevamente.'
    }
  }

  return {
    alegraSummary,
    searchSummary,
    llmSummary,
    llmModels,
    isAlegraConnected,
    isCheckingStatus: computed(() => statusQuery.isFetching.value || catalogsQuery.isFetching.value),
    catalogsLoading: computed(() => catalogsQuery.isPending.value && isAlegraConnected.value),
    catalogsError,
    defaultsLoading: computed(() => defaultsQuery.isPending.value),
    warehouseOptions,
    priceListOptions,
    taxZeroOptions,
    taxFiveOptions,
    taxNineteenOptions,
    form,
    thresholdError,
    isSaving: computed(() => updateMutation.isPending.value),
    saveSuccessMessage,
    saveErrorMessage,
    lastUpdatedAt: computed(() => defaultsQuery.data.value?.updatedAt ?? null),
    refreshConnections,
    saveSettings,
  }
}
