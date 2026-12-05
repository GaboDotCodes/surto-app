import { computed, toValue, type MaybeRefOrGetter } from 'vue'
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/vue-query'
import type {
  ConfirmInvoiceLineMatchInput,
  CreateIntakeSessionInput,
  ExecuteSyncBatchInput,
  IntakeLine,
  IntakeSessionDetail,
  IntakeSessionListResponse,
  IntakeSessionSummary,
  LinkPackagingRuleInput,
  OrderIntakeSyncProgressEvent,
  RetrySyncBatchInput,
  ScanBarcodeInput,
  SyncBatch,
  UpdateIntakeLineInput,
  UpdateIntakeSessionInput,
} from '@surto/shared'
import {
  confirmInvoiceLineMatch,
  createIntakeSession,
  deleteIntakeLine,
  executeSyncBatch,
  getIntakeSession,
  getSessionEventsUrl,
  linkPackagingRule,
  listIntakeSessions,
  listPackagingRules,
  parseOrderIntakeSseEvent,
  retryIntakeLineLookup,
  retrySyncBatch,
  scanIntakeBarcode,
  triggerLineWebEnrich,
  updateIntakeLine,
  updateIntakeSession,
  uploadSupplierInvoice,
} from '@/api/orderIntakeApi'
import { orderIntakeKeys } from './orderIntakeKeys'

function toSummary(detail: IntakeSessionDetail): IntakeSessionSummary {
  return {
    id: detail.id,
    label: detail.label,
    status: detail.status,
    mode: detail.mode,
    enrichExistingEnabled: detail.enrichExistingEnabled,
    lineCount: detail.lineCount,
    totalUnits: detail.totalUnits,
    createdAt: detail.createdAt,
    updatedAt: detail.updatedAt,
  }
}

function upsertSummaryInListCache(queryClient: QueryClient, summary: IntakeSessionSummary): void {
  queryClient.setQueryData<IntakeSessionListResponse>(orderIntakeKeys.sessions(), (prev) => {
    const existing = prev?.sessions ?? []
    const remaining = existing.filter((item) => item.id !== summary.id)
    return {
      sessions: [summary, ...remaining],
    }
  })
}

function mergeLineIntoSessionCache(
  queryClient: QueryClient,
  sessionId: string,
  line: IntakeLine,
  moveToTop: boolean,
  removedLineId?: string | null,
): void {
  let nextSummary: IntakeSessionSummary | null = null

  queryClient.setQueryData<IntakeSessionDetail>(orderIntakeKeys.session(sessionId), (prev) => {
    if (!prev) return prev

    const baseLines = removedLineId
      ? prev.lines.filter((item) => item.id !== removedLineId)
      : prev.lines
    const exists = baseLines.some((item) => item.id === line.id)
    let nextLines: IntakeLine[]

    if (moveToTop) {
      nextLines = [line, ...baseLines.filter((item) => item.id !== line.id)]
    } else if (exists) {
      nextLines = baseLines.map((item) => (item.id === line.id ? line : item))
    } else {
      nextLines = [line, ...baseLines]
    }

    const updated: IntakeSessionDetail = {
      ...prev,
      lines: nextLines,
      lineCount: nextLines.length,
      totalUnits: nextLines.reduce((acc, item) => acc + item.scannedQuantity, 0),
      updatedAt: line.updatedAt,
    }
    nextSummary = toSummary(updated)
    return updated
  })

  if (nextSummary) {
    upsertSummaryInListCache(queryClient, nextSummary)
  }
}

function removeLineFromSessionCache(
  queryClient: QueryClient,
  sessionId: string,
  lineId: string,
): void {
  let nextSummary: IntakeSessionSummary | null = null

  queryClient.setQueryData<IntakeSessionDetail>(orderIntakeKeys.session(sessionId), (prev) => {
    if (!prev) return prev
    const nextLines = prev.lines.filter((item) => item.id !== lineId)
    const updated: IntakeSessionDetail = {
      ...prev,
      lines: nextLines,
      lineCount: nextLines.length,
      totalUnits: nextLines.reduce((acc, item) => acc + item.scannedQuantity, 0),
      updatedAt: new Date().toISOString(),
    }
    nextSummary = toSummary(updated)
    return updated
  })

  if (nextSummary) {
    upsertSummaryInListCache(queryClient, nextSummary)
  }
}

export function useIntakeSessionsQuery() {
  return useQuery({
    queryKey: orderIntakeKeys.sessions(),
    queryFn: listIntakeSessions,
    staleTime: 10_000,
  })
}

export function useIntakeSessionDetailQuery(sessionId: MaybeRefOrGetter<string | null>) {
  const resolvedId = computed(() => toValue(sessionId))
  return useQuery({
    queryKey: computed(() => orderIntakeKeys.session(resolvedId.value ?? '')),
    queryFn: () => getIntakeSession(resolvedId.value!),
    enabled: computed(() => Boolean(resolvedId.value)),
    staleTime: 5_000,
  })
}

export function useCreateIntakeSessionMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: CreateIntakeSessionInput) => createIntakeSession(input),
    onSuccess: (created) => {
      queryClient.setQueryData(orderIntakeKeys.session(created.id), created)
      upsertSummaryInListCache(queryClient, toSummary(created))
    },
  })
}

export function useUpdateIntakeSessionMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({
      sessionId,
      input,
    }: {
      sessionId: string
      input: UpdateIntakeSessionInput
    }) => updateIntakeSession(sessionId, input),
    onSuccess: (updatedSummary) => {
      queryClient.setQueryData<IntakeSessionDetail>(
        orderIntakeKeys.session(updatedSummary.id),
        (prev) => (prev ? { ...prev, ...updatedSummary } : prev),
      )
      upsertSummaryInListCache(queryClient, updatedSummary)
    },
  })
}

export function useScanBarcodeMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ sessionId, input }: { sessionId: string; input: ScanBarcodeInput }) =>
      scanIntakeBarcode(sessionId, input),
    onSuccess: (result, variables) => {
      mergeLineIntoSessionCache(queryClient, variables.sessionId, result.line, true)
    },
  })
}

export function useUpdateIntakeLineMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({
      sessionId,
      lineId,
      input,
    }: {
      sessionId: string
      lineId: string
      input: UpdateIntakeLineInput
    }) => updateIntakeLine(sessionId, lineId, input),
    onSuccess: (updatedLine, variables) => {
      mergeLineIntoSessionCache(queryClient, variables.sessionId, updatedLine, false)
    },
  })
}

export function useDeleteIntakeLineMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ sessionId, lineId }: { sessionId: string; lineId: string }) =>
      deleteIntakeLine(sessionId, lineId),
    onSuccess: (_result, variables) => {
      removeLineFromSessionCache(queryClient, variables.sessionId, variables.lineId)
    },
  })
}

export function useRetryLineLookupMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ sessionId, lineId }: { sessionId: string; lineId: string }) =>
      retryIntakeLineLookup(sessionId, lineId),
    onSuccess: (updatedLine, variables) => {
      mergeLineIntoSessionCache(queryClient, variables.sessionId, updatedLine, false)
    },
  })
}

export function useTriggerLineWebEnrichMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ sessionId, lineId }: { sessionId: string; lineId: string }) =>
      triggerLineWebEnrich(sessionId, lineId),
    onSuccess: (updatedLine, variables) => {
      mergeLineIntoSessionCache(queryClient, variables.sessionId, updatedLine, false)
    },
  })
}

export function usePackagingRulesQuery() {
  return useQuery({
    queryKey: orderIntakeKeys.packagingRules(),
    queryFn: listPackagingRules,
    staleTime: 30_000,
  })
}

export function useLinkPackagingRuleMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({
      sessionId,
      lineId,
      input,
    }: {
      sessionId: string
      lineId: string
      input: LinkPackagingRuleInput
    }) => linkPackagingRule(sessionId, lineId, input),
    onSuccess: (result, variables) => {
      mergeLineIntoSessionCache(
        queryClient,
        variables.sessionId,
        result.line,
        false,
        result.removedLineId,
      )
      void queryClient.invalidateQueries({ queryKey: orderIntakeKeys.packagingRules() })
    },
  })
}

function upsertSyncBatchInSessionCache(
  queryClient: QueryClient,
  sessionId: string,
  batch: SyncBatch,
): void {
  queryClient.setQueryData<IntakeSessionDetail>(orderIntakeKeys.session(sessionId), (prev) => {
    if (!prev) return prev
    const existingBatches = prev.syncBatches ?? []
    const exists = existingBatches.some((item) => item.id === batch.id)
    const nextBatches = exists
      ? existingBatches.map((item) => (item.id === batch.id ? batch : item))
      : [batch, ...existingBatches]
    return {
      ...prev,
      syncBatches: nextBatches,
      updatedAt: batch.updatedAt,
    }
  })
}

export function useExecuteSyncBatchMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ sessionId, input }: { sessionId: string; input: ExecuteSyncBatchInput }) =>
      executeSyncBatch(sessionId, input),
    onSuccess: (batch, variables) => {
      upsertSyncBatchInSessionCache(queryClient, variables.sessionId, batch)
      void queryClient.invalidateQueries({ queryKey: orderIntakeKeys.session(variables.sessionId) })
      void queryClient.invalidateQueries({ queryKey: orderIntakeKeys.sessions() })
    },
  })
}

export function useRetrySyncBatchMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({
      sessionId,
      batchId,
      input,
    }: {
      sessionId: string
      batchId: string
      input: RetrySyncBatchInput
    }) => retrySyncBatch(sessionId, batchId, input),
    onSuccess: (batch, variables) => {
      upsertSyncBatchInSessionCache(queryClient, variables.sessionId, batch)
      void queryClient.invalidateQueries({ queryKey: orderIntakeKeys.session(variables.sessionId) })
      void queryClient.invalidateQueries({ queryKey: orderIntakeKeys.sessions() })
    },
  })
}

export function useUploadSupplierInvoiceMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ sessionId, file }: { sessionId: string; file: File }) =>
      uploadSupplierInvoice(sessionId, file),
    onSuccess: (invoice, variables) => {
      queryClient.setQueryData<IntakeSessionDetail>(
        orderIntakeKeys.session(variables.sessionId),
        (prev) => (prev ? { ...prev, supplierInvoice: invoice, updatedAt: invoice.updatedAt } : prev),
      )
      void queryClient.invalidateQueries({ queryKey: orderIntakeKeys.session(variables.sessionId) })
      void queryClient.invalidateQueries({ queryKey: orderIntakeKeys.sessions() })
    },
  })
}

export function useConfirmInvoiceLineMatchMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({
      sessionId,
      invoiceLineId,
      input,
    }: {
      sessionId: string
      invoiceLineId: string
      input: ConfirmInvoiceLineMatchInput
    }) => confirmInvoiceLineMatch(sessionId, invoiceLineId, input),
    onSuccess: (result, variables) => {
      mergeLineIntoSessionCache(queryClient, variables.sessionId, result.line, false)
      queryClient.setQueryData<IntakeSessionDetail>(
        orderIntakeKeys.session(variables.sessionId),
        (prev) =>
          prev
            ? {
                ...prev,
                supplierInvoice: result.invoice,
                updatedAt: result.invoice.updatedAt,
              }
            : prev,
      )
      void queryClient.invalidateQueries({ queryKey: orderIntakeKeys.session(variables.sessionId) })
    },
  })
}

export function useOrderIntakeCacheSync() {
  const queryClient = useQueryClient()

  const applyLineUpdate = (
    sessionId: string,
    line: IntakeLine,
    removedLineId?: string | null,
  ) => {
    mergeLineIntoSessionCache(queryClient, sessionId, line, false, removedLineId)
  }

  const applySyncProgress = (event: OrderIntakeSyncProgressEvent) => {
    if (
      event.status === 'completed' ||
      event.status === 'partial_error' ||
      event.status === 'ambiguous_timeout'
    ) {
      void queryClient.invalidateQueries({ queryKey: orderIntakeKeys.session(event.sessionId) })
      void queryClient.invalidateQueries({ queryKey: orderIntakeKeys.sessions() })
    }
  }

  const applyInvoiceMatched = (sessionId: string) => {
    void queryClient.invalidateQueries({ queryKey: orderIntakeKeys.session(sessionId) })
  }

  const resyncSession = (sessionId: string) => {
    void queryClient.invalidateQueries({ queryKey: orderIntakeKeys.session(sessionId) })
    void queryClient.invalidateQueries({ queryKey: orderIntakeKeys.sessions() })
  }

  return {
    getEventsUrl: getSessionEventsUrl,
    parseEvent: parseOrderIntakeSseEvent,
    applyLineUpdate,
    applySyncProgress,
    applyInvoiceMatched,
    resyncSession,
  }
}
