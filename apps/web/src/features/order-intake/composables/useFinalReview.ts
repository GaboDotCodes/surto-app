import { computed, ref, watch, type ComputedRef, type Ref } from 'vue'
import type {
  AiModelRouting,
  ExecuteSyncBatchInput,
  IntakeLine,
  IntakeSessionDetail,
  InvoiceMatchCandidate,
  LlmProvider,
  OrderIntakeSyncProgressEvent,
  SupplierInvoice,
  SyncBatch,
  UpdateIntakeLineInput,
} from '@surto/shared'
import {
  useConfirmInvoiceLineMatchMutation,
  useExecuteSyncBatchMutation,
  useRetrySyncBatchMutation,
  useUploadSupplierInvoiceMutation,
} from '@/queries/useOrderIntakeQueries'
import {
  useAlegraCatalogsQuery,
  useAlegraStatusQuery,
  useOperationalSettingsQuery,
} from '@/queries/useSettingsQueries'

export type OrderIntakeActiveView = 'scanning' | 'final_review'

export interface QuickTaxOption {
  id: string
  label: string
  rateLabel: string
}

export interface UseFinalReviewDeps {
  activeSession: ComputedRef<IntakeSessionDetail | null>
  isSessionReadonly: ComputedRef<boolean>
  errorMessage: Ref<string | null>
  latestSyncProgress: Ref<OrderIntakeSyncProgressEvent | null>
  updateLineDraft: (lineId: string, patch: UpdateIntakeLineInput) => Promise<void>
  playErrorAudio: () => void
  extractApiErrorMessage: (err: unknown, fallback: string) => string
}

export interface FinalReviewSlice {
  activeView: Ref<OrderIntakeActiveView>
  aiConfigured: ComputedRef<boolean>
  llmProvider: ComputedRef<LlmProvider>
  llmModels: ComputedRef<AiModelRouting | null>
  defaultPriceListId: ComputedRef<string | null>
  quickTaxOptions: ComputedRef<QuickTaxOption[]>
  draftLines: ComputedRef<IntakeLine[]>
  existingPendingLines: ComputedRef<IntakeLine[]>
  unlinkedPackHintLines: ComputedRef<IntakeLine[]>
  metadataWarningLines: ComputedRef<IntakeLine[]>
  errorLines: ComputedRef<IntakeLine[]>
  syncedLines: ComputedRef<IntakeLine[]>
  syncBatches: ComputedRef<SyncBatch[]>
  supplierInvoice: ComputedRef<SupplierInvoice | null>
  invoiceMatchSuggestions: ComputedRef<Record<string, InvoiceMatchCandidate[]>>
  isUploadingInvoice: ComputedRef<boolean>
  invoiceUploadError: Ref<string | null>
  matchingInvoiceLineId: Ref<string | null>
  pendingReviewCount: ComputedRef<number>
  selectedSyncLineIds: Ref<string[]>
  confirmedReactivateLineIds: Ref<string[]>
  confirmedAmbiguousBatchIds: Ref<string[]>
  isSyncingBatch: ComputedRef<boolean>
  retryingBatchId: Ref<string | null>
  latestSyncProgress: Ref<OrderIntakeSyncProgressEvent | null>
  syncFeedbackMessage: Ref<string | null>
  openFinalReview: () => void
  closeFinalReview: () => void
  toggleSyncLineSelection: (lineId: string) => void
  selectAllPendingForSync: () => void
  clearSyncSelection: () => void
  toggleConfirmReactivate: (lineId: string) => void
  toggleConfirmAmbiguousRetry: (batchId: string) => void
  selectLineTax: (lineId: string, taxId: string | null) => Promise<void>
  confirmAiTaxSuggestion: (lineId: string) => Promise<void>
  executeSync: () => Promise<void>
  retrySyncBatch: (batchId: string) => Promise<void>
  uploadSupplierInvoice: (file: File) => Promise<void>
  confirmInvoiceLineMatch: (
    invoiceLineId: string,
    intakeLineId: string,
    options?: { rememberMapping?: boolean; prorateByPack?: boolean },
  ) => Promise<void>
  dismissInvoiceUploadError: () => void
  dismissSyncFeedback: () => void
}

export function useFinalReview({
  activeSession,
  isSessionReadonly,
  errorMessage,
  latestSyncProgress,
  updateLineDraft,
  playErrorAudio,
  extractApiErrorMessage,
}: UseFinalReviewDeps): FinalReviewSlice {
  const activeView = ref<OrderIntakeActiveView>('scanning')
  const selectedSyncLineIds = ref<string[]>([])
  const confirmedReactivateLineIds = ref<string[]>([])
  const confirmedAmbiguousBatchIds = ref<string[]>([])
  const retryingBatchId = ref<string | null>(null)
  const syncFeedbackMessage = ref<string | null>(null)
  const invoiceUploadError = ref<string | null>(null)
  const matchingInvoiceLineId = ref<string | null>(null)

  const hasActiveSession = computed(() => Boolean(activeSession.value))
  const alegraStatusQuery = useAlegraStatusQuery(hasActiveSession)
  const settingsQuery = useOperationalSettingsQuery(hasActiveSession)
  const shouldLoadCatalogs = computed(
    () => hasActiveSession.value && Boolean(alegraStatusQuery.data.value?.connected),
  )
  const catalogsQuery = useAlegraCatalogsQuery(shouldLoadCatalogs)

  const defaultPriceListId = computed<string | null>(
    () => settingsQuery.data.value?.defaultPriceListId ?? null,
  )

  const aiConfigured = computed(() => Boolean(alegraStatusQuery.data.value?.llmConfigured))
  const llmProvider = computed<LlmProvider>(
    () => alegraStatusQuery.data.value?.llmProvider ?? 'none',
  )
  const llmModels = computed<AiModelRouting | null>(
    () => alegraStatusQuery.data.value?.llmModels ?? null,
  )

  const executeSyncMutation = useExecuteSyncBatchMutation()
  const retrySyncMutation = useRetrySyncBatchMutation()
  const uploadInvoiceMutation = useUploadSupplierInvoiceMutation()
  const confirmInvoiceMatchMutation = useConfirmInvoiceLineMatchMutation()

  // Reset per-session selections when switching sessions
  watch(
    () => activeSession.value?.id,
    () => {
      selectedSyncLineIds.value = []
      confirmedReactivateLineIds.value = []
      confirmedAmbiguousBatchIds.value = []
      syncFeedbackMessage.value = null
      invoiceUploadError.value = null
      matchingInvoiceLineId.value = null
    },
  )

  const quickTaxOptions = computed<QuickTaxOption[]>(() => {
    const settings = settingsQuery.data.value
    const catalogTaxes = catalogsQuery.data.value?.taxes ?? []
    const taxById = new Map(catalogTaxes.map((tax) => [tax.id, tax]))

    const configured: QuickTaxOption[] = []
    const seen = new Set<string>()

    const pushConfigured = (id: string | null | undefined, fallbackRate: string) => {
      if (!id || seen.has(id)) return
      seen.add(id)
      const catalogMatch = taxById.get(id)
      configured.push({
        id,
        label: catalogMatch ? catalogMatch.name : `IVA ${fallbackRate}`,
        rateLabel: catalogMatch ? `${catalogMatch.percentage}%` : fallbackRate,
      })
    }

    pushConfigured(settings?.taxZeroId, '0%')
    pushConfigured(settings?.taxFiveId, '5%')
    pushConfigured(settings?.taxNineteenId, '19%')

    if (configured.length > 0) {
      return configured
    }

    return catalogTaxes
      .filter((tax) => tax.status === 'active')
      .map((tax) => ({
        id: tax.id,
        label: tax.name,
        rateLabel: `${tax.percentage}%`,
      }))
  })

  const draftLines = computed<IntakeLine[]>(() =>
    (activeSession.value?.lines ?? []).filter(
      (line) => line.origin === 'local_draft' && line.alegraLookupStatus !== 'error',
    ),
  )

  const existingPendingLines = computed<IntakeLine[]>(() =>
    (activeSession.value?.lines ?? []).filter(
      (line) =>
        line.origin === 'alegra_existing' &&
        (line.scannedQuantity > line.syncedQuantity || line.approvedChanges),
    ),
  )

  const unlinkedPackHintLines = computed<IntakeLine[]>(() =>
    (activeSession.value?.lines ?? []).filter(
      (line) => Boolean(line.detectedPackHint?.isPack) && !line.packagingRule,
    ),
  )

  const metadataWarningLines = computed<IntakeLine[]>(() =>
    (activeSession.value?.lines ?? []).filter(
      (line) => line.origin === 'alegra_existing' && line.hasMetadataWarning,
    ),
  )

  const errorLines = computed<IntakeLine[]>(() =>
    (activeSession.value?.lines ?? []).filter(
      (line) => line.syncStatus === 'error' || line.alegraLookupStatus === 'error',
    ),
  )

  const syncedLines = computed<IntakeLine[]>(() =>
    (activeSession.value?.lines ?? []).filter(
      (line) =>
        line.origin === 'alegra_existing' &&
        line.scannedQuantity === line.syncedQuantity &&
        !line.approvedChanges &&
        line.syncStatus === 'synced',
    ),
  )

  const syncBatches = computed<SyncBatch[]>(() => activeSession.value?.syncBatches ?? [])

  const supplierInvoice = computed<SupplierInvoice | null>(
    () => activeSession.value?.supplierInvoice ?? null,
  )

  const invoiceMatchSuggestions = computed<Record<string, InvoiceMatchCandidate[]>>(
    () => activeSession.value?.invoiceMatchSuggestions ?? {},
  )

  const pendingReviewCount = computed(() => {
    const actionableIds = new Set<string>()
    for (const line of draftLines.value) actionableIds.add(line.id)
    for (const line of existingPendingLines.value) actionableIds.add(line.id)
    for (const line of unlinkedPackHintLines.value) actionableIds.add(line.id)
    for (const line of errorLines.value) actionableIds.add(line.id)
    return actionableIds.size
  })

  const openFinalReview = () => {
    activeView.value = 'final_review'
    errorMessage.value = null
  }

  const closeFinalReview = () => {
    activeView.value = 'scanning'
  }

  const toggleSyncLineSelection = (lineId: string) => {
    if (selectedSyncLineIds.value.includes(lineId)) {
      selectedSyncLineIds.value = selectedSyncLineIds.value.filter((id) => id !== lineId)
    } else {
      selectedSyncLineIds.value = [...selectedSyncLineIds.value, lineId]
    }
  }

  const selectAllPendingForSync = () => {
    const ids = new Set<string>()
    for (const line of draftLines.value) ids.add(line.id)
    for (const line of existingPendingLines.value) ids.add(line.id)
    selectedSyncLineIds.value = Array.from(ids)
  }

  const clearSyncSelection = () => {
    selectedSyncLineIds.value = []
  }

  const toggleConfirmReactivate = (lineId: string) => {
    if (confirmedReactivateLineIds.value.includes(lineId)) {
      confirmedReactivateLineIds.value = confirmedReactivateLineIds.value.filter(
        (id) => id !== lineId,
      )
    } else {
      confirmedReactivateLineIds.value = [...confirmedReactivateLineIds.value, lineId]
    }
  }

  const toggleConfirmAmbiguousRetry = (batchId: string) => {
    if (confirmedAmbiguousBatchIds.value.includes(batchId)) {
      confirmedAmbiguousBatchIds.value = confirmedAmbiguousBatchIds.value.filter(
        (id) => id !== batchId,
      )
    } else {
      confirmedAmbiguousBatchIds.value = [...confirmedAmbiguousBatchIds.value, batchId]
    }
  }

  const selectLineTax = async (lineId: string, taxId: string | null) => {
    await updateLineDraft(lineId, {
      draftTaxId: taxId,
      taxSource: taxId ? 'manual' : null,
    })
  }

  const confirmAiTaxSuggestion = async (lineId: string) => {
    await updateLineDraft(lineId, {
      confirmAiTaxSuggestion: true,
    })
  }

  const executeSync = async () => {
    const session = activeSession.value
    if (!session || isSessionReadonly.value) return

    errorMessage.value = null
    syncFeedbackMessage.value = null

    const input: ExecuteSyncBatchInput = {
      ...(selectedSyncLineIds.value.length > 0 ? { lineIds: [...selectedSyncLineIds.value] } : {}),
      confirmReactivateLineIds: [...confirmedReactivateLineIds.value],
    }

    try {
      const batch = await executeSyncMutation.mutateAsync({
        sessionId: session.id,
        input,
      })

      selectedSyncLineIds.value = []

      if (batch.status === 'completed') {
        const adjNote = batch.alegraAdjustmentId ? ` · Ajuste #${batch.alegraAdjustmentId}` : ''
        syncFeedbackMessage.value = `Lote de Sincronización completado: ${batch.summary.createdCount} creados, ${batch.summary.updatedCount} actualizados, ${batch.summary.adjustedCount} ajustados${adjNote}.`
      } else if (batch.status === 'ambiguous_timeout') {
        syncFeedbackMessage.value =
          'El Lote de Sincronización terminó con timeout ambiguo. Revisa el historial del lote antes de reintentar.'
      } else {
        syncFeedbackMessage.value = `Lote de Sincronización con errores parciales: ${batch.summary.failedCount} fallido(s). Puedes reintentar solo los pendientes.`
      }
    } catch (err) {
      errorMessage.value = extractApiErrorMessage(
        err,
        'No se pudo ejecutar el Lote de Sincronización hacia Alegra',
      )
      playErrorAudio()
    }
  }

  const retrySyncBatch = async (batchId: string) => {
    const session = activeSession.value
    if (!session || isSessionReadonly.value) return

    errorMessage.value = null
    syncFeedbackMessage.value = null
    retryingBatchId.value = batchId

    const confirmAmbiguous = confirmedAmbiguousBatchIds.value.includes(batchId)

    try {
      const batch = await retrySyncMutation.mutateAsync({
        sessionId: session.id,
        batchId,
        input: {
          ...(confirmAmbiguous ? { confirmAmbiguousAdjustmentRetry: true } : {}),
          confirmReactivateLineIds: [...confirmedReactivateLineIds.value],
        },
      })

      if (batch.status === 'completed') {
        confirmedAmbiguousBatchIds.value = confirmedAmbiguousBatchIds.value.filter(
          (id) => id !== batchId,
        )
        const adjNote = batch.alegraAdjustmentId ? ` · Ajuste #${batch.alegraAdjustmentId}` : ''
        syncFeedbackMessage.value = `Reintento completado: ${batch.summary.createdCount} creados, ${batch.summary.updatedCount} actualizados, ${batch.summary.adjustedCount} ajustados${adjNote}.`
      } else {
        syncFeedbackMessage.value =
          'El reintento finalizó con ítems aún pendientes o en timeout ambiguo.'
      }
    } catch (err) {
      errorMessage.value = extractApiErrorMessage(
        err,
        'No se pudo reintentar el Lote de Sincronización',
      )
      playErrorAudio()
    } finally {
      if (retryingBatchId.value === batchId) {
        retryingBatchId.value = null
      }
    }
  }

  const uploadSupplierInvoice = async (file: File) => {
    const session = activeSession.value
    if (!session || isSessionReadonly.value) return

    invoiceUploadError.value = null
    errorMessage.value = null
    try {
      await uploadInvoiceMutation.mutateAsync({
        sessionId: session.id,
        file,
      })
    } catch (err) {
      invoiceUploadError.value = extractApiErrorMessage(
        err,
        'No se pudo procesar la Factura de Proveedor',
      )
      playErrorAudio()
    }
  }

  const confirmInvoiceLineMatch = async (
    invoiceLineId: string,
    intakeLineId: string,
    options: { rememberMapping?: boolean; prorateByPack?: boolean } = {},
  ) => {
    const session = activeSession.value
    if (!session || isSessionReadonly.value) return

    invoiceUploadError.value = null
    errorMessage.value = null
    matchingInvoiceLineId.value = invoiceLineId
    try {
      await confirmInvoiceMatchMutation.mutateAsync({
        sessionId: session.id,
        invoiceLineId,
        input: {
          intakeLineId,
          rememberMapping: options.rememberMapping ?? true,
          ...(options.prorateByPack !== undefined ? { prorateByPack: options.prorateByPack } : {}),
        },
      })
    } catch (err) {
      invoiceUploadError.value = extractApiErrorMessage(
        err,
        'No se pudo confirmar el cruce con la Línea de Factura',
      )
      playErrorAudio()
    } finally {
      if (matchingInvoiceLineId.value === invoiceLineId) {
        matchingInvoiceLineId.value = null
      }
    }
  }

  const dismissInvoiceUploadError = () => {
    invoiceUploadError.value = null
  }

  const dismissSyncFeedback = () => {
    syncFeedbackMessage.value = null
  }

  return {
    activeView,
    aiConfigured,
    llmProvider,
    llmModels,
    defaultPriceListId,
    quickTaxOptions,
    draftLines,
    existingPendingLines,
    unlinkedPackHintLines,
    metadataWarningLines,
    errorLines,
    syncedLines,
    syncBatches,
    supplierInvoice,
    invoiceMatchSuggestions,
    isUploadingInvoice: computed(() => uploadInvoiceMutation.isPending.value),
    invoiceUploadError,
    matchingInvoiceLineId,
    pendingReviewCount,
    selectedSyncLineIds,
    confirmedReactivateLineIds,
    confirmedAmbiguousBatchIds,
    isSyncingBatch: computed(() => executeSyncMutation.isPending.value),
    retryingBatchId,
    latestSyncProgress,
    syncFeedbackMessage,
    openFinalReview,
    closeFinalReview,
    toggleSyncLineSelection,
    selectAllPendingForSync,
    clearSyncSelection,
    toggleConfirmReactivate,
    toggleConfirmAmbiguousRetry,
    selectLineTax,
    confirmAiTaxSuggestion,
    executeSync,
    retrySyncBatch,
    uploadSupplierInvoice,
    confirmInvoiceLineMatch,
    dismissInvoiceUploadError,
    dismissSyncFeedback,
  }
}
