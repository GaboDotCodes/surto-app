import { computed, ref, watch, type ComputedRef, type Ref } from 'vue'
import type {
  ExecuteSyncBatchInput,
  IntakeLine,
  IntakeSessionDetail,
  OrderIntakeSyncProgressEvent,
  SyncBatch,
  UpdateIntakeLineInput,
} from '@surto/shared'
import {
  useExecuteSyncBatchMutation,
  useRetrySyncBatchMutation,
} from '@/queries/useOrderIntakeQueries'
import { useAlegraCatalogsQuery, useOperationalSettingsQuery } from '@/queries/useSettingsQueries'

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
  quickTaxOptions: ComputedRef<QuickTaxOption[]>
  draftLines: ComputedRef<IntakeLine[]>
  existingPendingLines: ComputedRef<IntakeLine[]>
  unlinkedPackHintLines: ComputedRef<IntakeLine[]>
  metadataWarningLines: ComputedRef<IntakeLine[]>
  errorLines: ComputedRef<IntakeLine[]>
  syncedLines: ComputedRef<IntakeLine[]>
  syncBatches: ComputedRef<SyncBatch[]>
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
  executeSync: () => Promise<void>
  retrySyncBatch: (batchId: string) => Promise<void>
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

  const isReviewOpen = computed(() => activeView.value === 'final_review')
  const settingsQuery = useOperationalSettingsQuery(isReviewOpen)
  const catalogsQuery = useAlegraCatalogsQuery(isReviewOpen)

  const executeSyncMutation = useExecuteSyncBatchMutation()
  const retrySyncMutation = useRetrySyncBatchMutation()

  // Reset per-session selections when switching sessions
  watch(
    () => activeSession.value?.id,
    () => {
      selectedSyncLineIds.value = []
      confirmedReactivateLineIds.value = []
      confirmedAmbiguousBatchIds.value = []
      syncFeedbackMessage.value = null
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
    (activeSession.value?.lines ?? []).filter((line) => line.origin === 'local_draft'),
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

  const dismissSyncFeedback = () => {
    syncFeedbackMessage.value = null
  }

  return {
    activeView,
    quickTaxOptions,
    draftLines,
    existingPendingLines,
    unlinkedPackHintLines,
    metadataWarningLines,
    errorLines,
    syncedLines,
    syncBatches,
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
    executeSync,
    retrySyncBatch,
    dismissSyncFeedback,
  }
}
