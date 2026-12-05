import { computed, ref, watchEffect, type ComputedRef, type Ref } from 'vue'
import type {
  IntakeLine,
  IntakeMode,
  IntakeSessionDetail,
  IntakeSessionSummary,
  LinkPackagingRuleInput,
  LinkPackagingRuleResponse,
  SseConnectionStatus,
  UpdateIntakeLineInput,
} from '@surto/shared'
import { useBarcodeScannerListener } from '@/composables/useBarcodeScannerListener'
import { useScannerAudio } from '@/composables/useScannerAudio'
import {
  useCreateIntakeSessionMutation,
  useDeleteIntakeLineMutation,
  useIntakeSessionDetailQuery,
  useIntakeSessionsQuery,
  useLinkPackagingRuleMutation,
  useRetryLineLookupMutation,
  useScanBarcodeMutation,
  useTriggerLineWebEnrichMutation,
  useUpdateIntakeLineMutation,
  useUpdateIntakeSessionMutation,
} from '@/queries/useOrderIntakeQueries'
import { useFinalReview, type FinalReviewSlice } from './useFinalReview'
import { useSessionSse } from './useSessionSse'

export interface ScanFeedback {
  type: 'new' | 'repeat' | 'error'
  barcode: string
  message: string
  timestamp: number
}

export interface OrderIntakeContext extends FinalReviewSlice {
  sessions: ComputedRef<IntakeSessionSummary[]>
  isLoadingSessions: ComputedRef<boolean>
  activeSessionId: Ref<string | null>
  activeSession: ComputedRef<IntakeSessionDetail | null>
  isLoadingSessionDetail: ComputedRef<boolean>
  isSessionReadonly: ComputedRef<boolean>
  selectedLineId: Ref<string | null>
  selectedLine: ComputedRef<IntakeLine | null>
  pendingScanCount: Ref<number>
  lastScanFeedback: Ref<ScanFeedback | null>
  errorMessage: Ref<string | null>
  isAudioMuted: Ref<boolean>
  sseConnectionStatus: Ref<SseConnectionStatus>
  retryingLineId: Ref<string | null>
  enrichingLineId: Ref<string | null>
  pendingPackLinkLineId: Ref<string | null>
  capturedSealBarcode: Ref<string | null>
  linkingPackLineId: Ref<string | null>
  isCreatingSession: ComputedRef<boolean>
  isUpdatingSession: ComputedRef<boolean>
  toggleAudioMute: () => void
  createSession: (label?: string) => Promise<void>
  selectSession: (sessionId: string) => void
  setMode: (mode: IntakeMode) => Promise<void>
  toggleFinalizeSession: () => Promise<void>
  toggleEnrichExisting: () => Promise<void>
  submitScan: (rawBarcode: string) => void
  selectLine: (lineId: string | null) => void
  incrementLineQuantity: (line: IntakeLine) => Promise<void>
  decrementLineQuantity: (line: IntakeLine) => Promise<void>
  updateLineQuantity: (line: IntakeLine, nextQuantity: number) => Promise<void>
  updateLineDraft: (lineId: string, patch: UpdateIntakeLineInput) => Promise<void>
  retryLineLookup: (line: IntakeLine) => Promise<void>
  triggerLineEnrich: (lineId: string) => Promise<void>
  applySuggestedPrice: (lineId: string) => Promise<void>
  applyProratedUnitPrice: (lineId: string) => Promise<void>
  applyWebMetadata: (lineId: string) => Promise<void>
  startPackSealCapture: (lineId: string) => void
  cancelPackSealCapture: () => void
  clearCapturedSealBarcode: () => void
  linkPackagingRule: (
    lineId: string,
    input: LinkPackagingRuleInput,
  ) => Promise<LinkPackagingRuleResponse | null>
  dismissPackHint: (lineId: string) => Promise<void>
  deleteLine: (line: IntakeLine) => Promise<void>
  dismissError: () => void
}

function extractApiErrorMessage(err: unknown, fallback: string): string {
  if (typeof err === 'object' && err !== null) {
    const maybeAxios = err as {
      response?: { data?: { error?: { message?: unknown } } }
      message?: unknown
    }
    const apiMessage = maybeAxios.response?.data?.error?.message
    if (typeof apiMessage === 'string' && apiMessage.trim().length > 0) {
      return apiMessage
    }
    if (typeof maybeAxios.message === 'string' && maybeAxios.message.trim().length > 0) {
      return maybeAxios.message
    }
  }
  return fallback
}

interface QueuedScan {
  sessionId: string
  barcode: string
}

export function useOrderIntake(): OrderIntakeContext {
  const sessionsQuery = useIntakeSessionsQuery()
  const activeSessionId = ref<string | null>(null)
  const sessionDetailQuery = useIntakeSessionDetailQuery(activeSessionId)

  const createSessionMutation = useCreateIntakeSessionMutation()
  const updateSessionMutation = useUpdateIntakeSessionMutation()
  const scanMutation = useScanBarcodeMutation()
  const updateLineMutation = useUpdateIntakeLineMutation()
  const retryLineLookupMutation = useRetryLineLookupMutation()
  const triggerLineWebEnrichMutation = useTriggerLineWebEnrichMutation()
  const linkPackagingRuleMutation = useLinkPackagingRuleMutation()
  const deleteLineMutation = useDeleteIntakeLineMutation()

  const { connectionStatus: sseConnectionStatus, latestSyncProgress } =
    useSessionSse(activeSessionId)
  const audio = useScannerAudio()

  const selectedLineId = ref<string | null>(null)
  const pendingScanCount = ref(0)
  const lastScanFeedback = ref<ScanFeedback | null>(null)
  const errorMessage = ref<string | null>(null)
  const retryingLineId = ref<string | null>(null)
  const enrichingLineId = ref<string | null>(null)
  const pendingPackLinkLineId = ref<string | null>(null)
  const capturedSealBarcode = ref<string | null>(null)
  const linkingPackLineId = ref<string | null>(null)

  const sessions = computed<IntakeSessionSummary[]>(() => sessionsQuery.data.value?.sessions ?? [])
  const isLoadingSessions = computed(() => sessionsQuery.isPending.value)
  const activeSession = computed<IntakeSessionDetail | null>(
    () => sessionDetailQuery.data.value ?? null,
  )
  const isLoadingSessionDetail = computed(
    () => Boolean(activeSessionId.value) && sessionDetailQuery.isPending.value,
  )
  const isSessionReadonly = computed(() => activeSession.value?.status === 'completed')

  // Declaratively select the first open (or newest) session when sessions load
  watchEffect(() => {
    if (activeSessionId.value) return
    const list = sessions.value
    if (list.length === 0) return
    const firstOpen = list.find((item) => item.status === 'open')
    activeSessionId.value = firstOpen?.id ?? list[0]?.id ?? null
  })

  // Keep selectedLineId valid against active session lines
  watchEffect(() => {
    const lines = activeSession.value?.lines ?? []
    if (lines.length === 0) {
      selectedLineId.value = null
      return
    }
    if (!selectedLineId.value || !lines.some((line) => line.id === selectedLineId.value)) {
      selectedLineId.value = lines[0]?.id ?? null
    }
  })

  const selectedLine = computed<IntakeLine | null>(() => {
    const lines = activeSession.value?.lines ?? []
    if (!selectedLineId.value) return lines[0] ?? null
    return lines.find((line) => line.id === selectedLineId.value) ?? lines[0] ?? null
  })

  const scanQueue: QueuedScan[] = []
  let isDrainingQueue = false

  const drainScanQueue = async () => {
    if (isDrainingQueue) return
    isDrainingQueue = true

    try {
      while (scanQueue.length > 0) {
        const next = scanQueue.shift()!
        try {
          const result = await scanMutation.mutateAsync({
            sessionId: next.sessionId,
            input: { barcode: next.barcode },
          })

          selectedLineId.value = result.line.id
          errorMessage.value = null

          if (result.appliedPackagingRule) {
            if (result.isNew) {
              audio.playNewScan()
            } else {
              audio.playRepeatScan()
            }
            lastScanFeedback.value = {
              type: result.isNew ? 'new' : 'repeat',
              barcode: result.line.barcode,
              message: `Empaque Contenedor aplicado (+${result.addedUnits} uds.): ${result.line.barcode} (${result.line.packScanCount} × ${result.appliedPackagingRule.unitsPerPack} = ${result.line.scannedQuantity} uds.)`,
              timestamp: Date.now(),
            }
          } else if (result.isNew) {
            audio.playNewScan()
            lastScanFeedback.value = {
              type: 'new',
              barcode: result.line.barcode,
              message: `Nueva Línea de Ingreso: ${result.line.barcode} (1 ud.)`,
              timestamp: Date.now(),
            }
          } else {
            audio.playRepeatScan()
            lastScanFeedback.value = {
              type: 'repeat',
              barcode: result.line.barcode,
              message: `Cantidad sumada: ${result.line.barcode} (${result.line.scannedQuantity} uds.)`,
              timestamp: Date.now(),
            }
          }
        } catch (err) {
          const message = extractApiErrorMessage(err, 'Error al registrar el código escaneado')
          errorMessage.value = message
          audio.playError()
          lastScanFeedback.value = {
            type: 'error',
            barcode: next.barcode,
            message,
            timestamp: Date.now(),
          }
        } finally {
          pendingScanCount.value = Math.max(0, pendingScanCount.value - 1)
        }
      }
    } finally {
      isDrainingQueue = false
    }
  }

  const submitScan = (rawBarcode: string) => {
    const barcode = rawBarcode.trim()
    if (!barcode) return

    const session = activeSession.value
    if (!session) {
      const message = 'Crea o selecciona una Sesión de Ingreso antes de escanear'
      errorMessage.value = message
      audio.playError()
      lastScanFeedback.value = {
        type: 'error',
        barcode,
        message,
        timestamp: Date.now(),
      }
      return
    }

    if (session.status === 'completed') {
      const message =
        'La Sesión de Ingreso está finalizada en modo solo lectura; reábrela para seguir escaneando'
      errorMessage.value = message
      audio.playError()
      lastScanFeedback.value = {
        type: 'error',
        barcode,
        message,
        timestamp: Date.now(),
      }
      return
    }

    scanQueue.push({ sessionId: session.id, barcode })
    pendingScanCount.value += 1
    void drainScanQueue()
  }

  const finalReview = useFinalReview({
    activeSession,
    isSessionReadonly,
    errorMessage,
    latestSyncProgress,
    updateLineDraft: (lineId, patch) => updateLineDraft(lineId, patch),
    playErrorAudio: () => audio.playError(),
    extractApiErrorMessage,
  })

  const handleHardwareScan = (rawBarcode: string) => {
    const trimmed = rawBarcode.trim()
    if (!trimmed) return

    if (pendingPackLinkLineId.value) {
      capturedSealBarcode.value = trimmed
      audio.playNewScan()
      return
    }

    submitScan(trimmed)
  }

  useBarcodeScannerListener({
    enabled: computed(
      () =>
        Boolean(activeSession.value) &&
        !isSessionReadonly.value &&
        (finalReview.activeView.value === 'scanning' || Boolean(pendingPackLinkLineId.value)),
    ),
    onScan: handleHardwareScan,
  })

  const createSession = async (label?: string) => {
    errorMessage.value = null
    try {
      const trimmed = label?.trim()
      const created = await createSessionMutation.mutateAsync(
        trimmed ? { label: trimmed } : {},
      )
      activeSessionId.value = created.id
      selectedLineId.value = null
      lastScanFeedback.value = null
      pendingPackLinkLineId.value = null
      capturedSealBarcode.value = null
    } catch (err) {
      errorMessage.value = extractApiErrorMessage(err, 'No se pudo crear la Sesión de Ingreso')
      audio.playError()
    }
  }

  const selectSession = (sessionId: string) => {
    activeSessionId.value = sessionId
    selectedLineId.value = null
    errorMessage.value = null
    lastScanFeedback.value = null
    pendingPackLinkLineId.value = null
    capturedSealBarcode.value = null
  }

  const setMode = async (mode: IntakeMode) => {
    const session = activeSession.value
    if (!session || session.mode === mode) return
    errorMessage.value = null
    try {
      await updateSessionMutation.mutateAsync({
        sessionId: session.id,
        input: { mode },
      })
    } catch (err) {
      errorMessage.value = extractApiErrorMessage(err, 'No se pudo cambiar el modo de operación')
      audio.playError()
    }
  }

  const toggleFinalizeSession = async () => {
    const session = activeSession.value
    if (!session) return
    errorMessage.value = null
    const nextStatus = session.status === 'open' ? 'completed' : 'open'
    try {
      await updateSessionMutation.mutateAsync({
        sessionId: session.id,
        input: { status: nextStatus },
      })
    } catch (err) {
      errorMessage.value = extractApiErrorMessage(
        err,
        'No se pudo actualizar el estado de la Sesión de Ingreso',
      )
      audio.playError()
    }
  }

  const toggleEnrichExisting = async () => {
    const session = activeSession.value
    if (!session) return
    errorMessage.value = null
    try {
      await updateSessionMutation.mutateAsync({
        sessionId: session.id,
        input: { enrichExistingEnabled: !session.enrichExistingEnabled },
      })
    } catch (err) {
      errorMessage.value = extractApiErrorMessage(
        err,
        'No se pudo actualizar la preferencia de verificación web',
      )
      audio.playError()
    }
  }

  const selectLine = (lineId: string | null) => {
    selectedLineId.value = lineId
  }

  const updateLineQuantity = async (line: IntakeLine, nextQuantity: number) => {
    const session = activeSession.value
    if (!session) return

    if (session.status === 'completed') {
      errorMessage.value = 'La Sesión de Ingreso está finalizada en modo solo lectura'
      audio.playError()
      return
    }

    if (!Number.isInteger(nextQuantity) || nextQuantity < 1) {
      errorMessage.value = 'La cantidad debe ser un entero mayor o igual a 1'
      audio.playError()
      return
    }

    if (nextQuantity < line.syncedQuantity) {
      errorMessage.value = `No puedes reducir la cantidad por debajo de las ${line.syncedQuantity} unidades ya sincronizadas`
      audio.playError()
      return
    }

    if (nextQuantity === line.scannedQuantity) return

    errorMessage.value = null
    try {
      await updateLineMutation.mutateAsync({
        sessionId: session.id,
        lineId: line.id,
        input: { scannedQuantity: nextQuantity },
      })
    } catch (err) {
      errorMessage.value = extractApiErrorMessage(
        err,
        'No se pudo actualizar la cantidad de la Línea de Ingreso',
      )
      audio.playError()
    }
  }

  const incrementLineQuantity = async (line: IntakeLine) => {
    await updateLineQuantity(line, line.scannedQuantity + 1)
  }

  const decrementLineQuantity = async (line: IntakeLine) => {
    await updateLineQuantity(line, line.scannedQuantity - 1)
  }

  const updateLineDraft = async (lineId: string, patch: UpdateIntakeLineInput) => {
    const session = activeSession.value
    if (!session) return

    if (session.status === 'completed') {
      errorMessage.value = 'La Sesión de Ingreso está finalizada en modo solo lectura'
      audio.playError()
      return
    }

    errorMessage.value = null
    try {
      await updateLineMutation.mutateAsync({
        sessionId: session.id,
        lineId,
        input: patch,
      })
    } catch (err) {
      errorMessage.value = extractApiErrorMessage(
        err,
        'No se pudo guardar los cambios de la Línea de Ingreso',
      )
      audio.playError()
    }
  }

  const retryLineLookup = async (line: IntakeLine) => {
    const session = activeSession.value
    if (!session) return

    if (session.status === 'completed') {
      errorMessage.value = 'La Sesión de Ingreso está finalizada en modo solo lectura'
      audio.playError()
      return
    }

    errorMessage.value = null
    retryingLineId.value = line.id
    try {
      await retryLineLookupMutation.mutateAsync({
        sessionId: session.id,
        lineId: line.id,
      })
    } catch (err) {
      errorMessage.value = extractApiErrorMessage(
        err,
        'No se pudo reintentar la consulta en Alegra',
      )
      audio.playError()
    } finally {
      if (retryingLineId.value === line.id) {
        retryingLineId.value = null
      }
    }
  }

  const triggerLineEnrich = async (lineId: string) => {
    const session = activeSession.value
    if (!session) return

    if (session.status === 'completed') {
      errorMessage.value = 'La Sesión de Ingreso está finalizada en modo solo lectura'
      audio.playError()
      return
    }

    errorMessage.value = null
    enrichingLineId.value = lineId
    try {
      await triggerLineWebEnrichMutation.mutateAsync({
        sessionId: session.id,
        lineId,
      })
    } catch (err) {
      errorMessage.value = extractApiErrorMessage(
        err,
        'No se pudo iniciar la verificación web de la Línea de Ingreso',
      )
      audio.playError()
    } finally {
      if (enrichingLineId.value === lineId) {
        enrichingLineId.value = null
      }
    }
  }

  const applySuggestedPrice = async (lineId: string) => {
    const session = activeSession.value
    if (!session || session.status === 'completed') return

    const line = session.lines.find((item) => item.id === lineId)
    const suggestedPrice = line?.webSuggestion?.averagePriceCop
    if (!line || suggestedPrice == null) return

    await updateLineDraft(lineId, {
      draftSalePrice: suggestedPrice,
      ...(line.origin === 'alegra_existing' ? { approvedChanges: true } : {}),
    })
  }

  const applyProratedUnitPrice = async (lineId: string) => {
    const session = activeSession.value
    if (!session || session.status === 'completed') return

    const line = session.lines.find((item) => item.id === lineId)
    const boxPrice = line?.webSuggestion?.averagePriceCop
    const unitsPerPack = line?.packagingRule?.unitsPerPack
    if (!line || boxPrice == null || !unitsPerPack || unitsPerPack < 2) return

    const proratedPrice = Math.round(boxPrice / unitsPerPack)
    await updateLineDraft(lineId, {
      draftSalePrice: proratedPrice,
      ...(line.origin === 'alegra_existing' ? { approvedChanges: true } : {}),
    })
  }

  const startPackSealCapture = (lineId: string) => {
    pendingPackLinkLineId.value = lineId
    capturedSealBarcode.value = null
    errorMessage.value = null
  }

  const cancelPackSealCapture = () => {
    pendingPackLinkLineId.value = null
    capturedSealBarcode.value = null
  }

  const clearCapturedSealBarcode = () => {
    capturedSealBarcode.value = null
  }

  const linkPackagingRule = async (
    lineId: string,
    input: LinkPackagingRuleInput,
  ): Promise<LinkPackagingRuleResponse | null> => {
    const session = activeSession.value
    if (!session) return null

    if (session.status === 'completed') {
      errorMessage.value = 'La Sesión de Ingreso está finalizada en modo solo lectura'
      audio.playError()
      return null
    }

    errorMessage.value = null
    linkingPackLineId.value = lineId
    try {
      const result = await linkPackagingRuleMutation.mutateAsync({
        sessionId: session.id,
        lineId,
        input,
      })

      selectedLineId.value = result.line.id
      pendingPackLinkLineId.value = null
      capturedSealBarcode.value = null
      audio.playNewScan()
      lastScanFeedback.value = {
        type: 'repeat',
        barcode: result.line.barcode,
        message: result.mergedIntoExistingLine
          ? `Regla de Empaque fusionada en ${result.line.barcode} (${result.line.scannedQuantity} uds.)`
          : `Regla de Empaque guardada: ${result.line.packScanCount} × ${result.rule.unitsPerPack} = ${result.line.scannedQuantity} uds.`,
        timestamp: Date.now(),
      }
      return result
    } catch (err) {
      errorMessage.value = extractApiErrorMessage(
        err,
        'No se pudo guardar la Regla de Empaque',
      )
      audio.playError()
      return null
    } finally {
      if (linkingPackLineId.value === lineId) {
        linkingPackLineId.value = null
      }
    }
  }

  const dismissPackHint = async (lineId: string) => {
    if (pendingPackLinkLineId.value === lineId) {
      cancelPackSealCapture()
    }
    await updateLineDraft(lineId, { dismissPackHint: true })
  }

  const applyWebMetadata = async (lineId: string) => {
    const session = activeSession.value
    if (!session || session.status === 'completed') return

    const line = session.lines.find((item) => item.id === lineId)
    const suggestion = line?.webSuggestion
    if (!line || !suggestion) return

    const patch: UpdateIntakeLineInput = {
      draftName: suggestion.title,
      ...(suggestion.presentation ? { draftPresentation: suggestion.presentation } : {}),
      ...(suggestion.description ? { draftDescription: suggestion.description } : {}),
      ...(line.origin === 'alegra_existing' ? { approvedChanges: true } : {}),
    }

    await updateLineDraft(lineId, patch)
  }

  const deleteLine = async (line: IntakeLine) => {
    const session = activeSession.value
    if (!session) return

    if (session.status === 'completed') {
      errorMessage.value = 'La Sesión de Ingreso está finalizada en modo solo lectura'
      audio.playError()
      return
    }

    if (line.syncedQuantity > 0) {
      errorMessage.value =
        'No puedes eliminar una Línea de Ingreso que ya tiene unidades sincronizadas con Alegra'
      audio.playError()
      return
    }

    errorMessage.value = null
    try {
      await deleteLineMutation.mutateAsync({
        sessionId: session.id,
        lineId: line.id,
      })
    } catch (err) {
      errorMessage.value = extractApiErrorMessage(
        err,
        'No se pudo eliminar la Línea de Ingreso',
      )
      audio.playError()
    }
  }

  const dismissError = () => {
    errorMessage.value = null
  }

  return {
    sessions,
    isLoadingSessions,
    activeSessionId,
    activeSession,
    isLoadingSessionDetail,
    isSessionReadonly,
    selectedLineId,
    selectedLine,
    pendingScanCount,
    lastScanFeedback,
    errorMessage,
    isAudioMuted: audio.isMuted,
    sseConnectionStatus,
    retryingLineId,
    enrichingLineId,
    pendingPackLinkLineId,
    capturedSealBarcode,
    linkingPackLineId,
    isCreatingSession: computed(() => createSessionMutation.isPending.value),
    isUpdatingSession: computed(() => updateSessionMutation.isPending.value),
    toggleAudioMute: audio.toggleMute,
    createSession,
    selectSession,
    setMode,
    toggleFinalizeSession,
    toggleEnrichExisting,
    submitScan,
    selectLine,
    incrementLineQuantity,
    decrementLineQuantity,
    updateLineQuantity,
    updateLineDraft,
    retryLineLookup,
    triggerLineEnrich,
    applySuggestedPrice,
    applyProratedUnitPrice,
    applyWebMetadata,
    startPackSealCapture,
    cancelPackSealCapture,
    clearCapturedSealBarcode,
    linkPackagingRule,
    dismissPackHint,
    deleteLine,
    dismissError,
    ...finalReview,
  }
}
