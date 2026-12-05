import {
  ConfirmInvoiceLineMatchResponseSchema,
  DeleteIntakeLineResponseSchema,
  IntakeLineSchema,
  IntakeSessionDetailSchema,
  IntakeSessionListResponseSchema,
  IntakeSessionSummarySchema,
  LinkPackagingRuleResponseSchema,
  OrderIntakeSseEventSchema,
  PackagingRuleListResponseSchema,
  ScanBarcodeResponseSchema,
  SupplierInvoiceSchema,
  SupplierSkuMappingListResponseSchema,
  SyncBatchSchema,
  type ConfirmInvoiceLineMatchInput,
  type ConfirmInvoiceLineMatchResponse,
  type CreateIntakeSessionInput,
  type DeleteIntakeLineResponse,
  type ExecuteSyncBatchInput,
  type IntakeLine,
  type IntakeSessionDetail,
  type IntakeSessionListResponse,
  type IntakeSessionSummary,
  type LinkPackagingRuleInput,
  type LinkPackagingRuleResponse,
  type OrderIntakeSseEvent,
  type PackagingRuleListResponse,
  type RetrySyncBatchInput,
  type ScanBarcodeInput,
  type ScanBarcodeResponse,
  type SupplierInvoice,
  type SupplierSkuMappingListResponse,
  type SyncBatch,
  type UpdateIntakeLineInput,
  type UpdateIntakeSessionInput,
} from '@surto/shared'
import { httpClient } from './httpClient'

const BASE_PATH = '/addons/order-intake'

export async function listIntakeSessions(): Promise<IntakeSessionListResponse> {
  const response = await httpClient.get<unknown>(`${BASE_PATH}/sessions`)
  return IntakeSessionListResponseSchema.parse(response.data)
}

export async function createIntakeSession(
  input: CreateIntakeSessionInput,
): Promise<IntakeSessionDetail> {
  const response = await httpClient.post<unknown>(`${BASE_PATH}/sessions`, input)
  return IntakeSessionDetailSchema.parse(response.data)
}

export async function getIntakeSession(sessionId: string): Promise<IntakeSessionDetail> {
  const response = await httpClient.get<unknown>(`${BASE_PATH}/sessions/${sessionId}`)
  return IntakeSessionDetailSchema.parse(response.data)
}

export async function updateIntakeSession(
  sessionId: string,
  input: UpdateIntakeSessionInput,
): Promise<IntakeSessionSummary> {
  const response = await httpClient.patch<unknown>(`${BASE_PATH}/sessions/${sessionId}`, input)
  return IntakeSessionSummarySchema.parse(response.data)
}

export async function scanIntakeBarcode(
  sessionId: string,
  input: ScanBarcodeInput,
): Promise<ScanBarcodeResponse> {
  const response = await httpClient.post<unknown>(`${BASE_PATH}/sessions/${sessionId}/scan`, input)
  return ScanBarcodeResponseSchema.parse(response.data)
}

export async function updateIntakeLine(
  sessionId: string,
  lineId: string,
  input: UpdateIntakeLineInput,
): Promise<IntakeLine> {
  const response = await httpClient.patch<unknown>(
    `${BASE_PATH}/sessions/${sessionId}/lines/${lineId}`,
    input,
  )
  return IntakeLineSchema.parse(response.data)
}

export async function deleteIntakeLine(
  sessionId: string,
  lineId: string,
): Promise<DeleteIntakeLineResponse> {
  const response = await httpClient.delete<unknown>(
    `${BASE_PATH}/sessions/${sessionId}/lines/${lineId}`,
  )
  return DeleteIntakeLineResponseSchema.parse(response.data)
}

export async function retryIntakeLineLookup(
  sessionId: string,
  lineId: string,
): Promise<IntakeLine> {
  const response = await httpClient.post<unknown>(
    `${BASE_PATH}/sessions/${sessionId}/lines/${lineId}/retry-lookup`,
  )
  return IntakeLineSchema.parse(response.data)
}

export async function triggerLineWebEnrich(
  sessionId: string,
  lineId: string,
): Promise<IntakeLine> {
  const response = await httpClient.post<unknown>(
    `${BASE_PATH}/sessions/${sessionId}/lines/${lineId}/enrich`,
  )
  return IntakeLineSchema.parse(response.data)
}

export async function linkPackagingRule(
  sessionId: string,
  lineId: string,
  input: LinkPackagingRuleInput,
): Promise<LinkPackagingRuleResponse> {
  const response = await httpClient.post<unknown>(
    `${BASE_PATH}/sessions/${sessionId}/lines/${lineId}/link-pack`,
    input,
  )
  return LinkPackagingRuleResponseSchema.parse(response.data)
}

export async function listPackagingRules(): Promise<PackagingRuleListResponse> {
  const response = await httpClient.get<unknown>(`${BASE_PATH}/packaging-rules`)
  return PackagingRuleListResponseSchema.parse(response.data)
}

export async function uploadSupplierInvoice(
  sessionId: string,
  file: File,
): Promise<SupplierInvoice> {
  const formData = new FormData()
  formData.append('file', file)
  const response = await httpClient.post<unknown>(
    `${BASE_PATH}/sessions/${sessionId}/invoice`,
    formData,
    {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
    },
  )
  return SupplierInvoiceSchema.parse(response.data)
}

export async function confirmInvoiceLineMatch(
  sessionId: string,
  invoiceLineId: string,
  input: ConfirmInvoiceLineMatchInput,
): Promise<ConfirmInvoiceLineMatchResponse> {
  const response = await httpClient.post<unknown>(
    `${BASE_PATH}/sessions/${sessionId}/invoice/lines/${invoiceLineId}/match`,
    input,
  )
  return ConfirmInvoiceLineMatchResponseSchema.parse(response.data)
}

export async function listSupplierSkuMappings(): Promise<SupplierSkuMappingListResponse> {
  const response = await httpClient.get<unknown>(`${BASE_PATH}/supplier-sku-mappings`)
  return SupplierSkuMappingListResponseSchema.parse(response.data)
}

export async function executeSyncBatch(
  sessionId: string,
  input: ExecuteSyncBatchInput = {},
): Promise<SyncBatch> {
  const response = await httpClient.post<unknown>(`${BASE_PATH}/sessions/${sessionId}/sync`, input)
  return SyncBatchSchema.parse(response.data)
}

export async function retrySyncBatch(
  sessionId: string,
  batchId: string,
  input: RetrySyncBatchInput = {},
): Promise<SyncBatch> {
  const response = await httpClient.post<unknown>(
    `${BASE_PATH}/sessions/${sessionId}/sync/${batchId}/retry`,
    input,
  )
  return SyncBatchSchema.parse(response.data)
}

export function getSessionEventsUrl(sessionId: string): string {
  const baseUrl = (httpClient.defaults.baseURL ?? '/api').replace(/\/+$/, '')
  return `${baseUrl}${BASE_PATH}/sessions/${encodeURIComponent(sessionId)}/events`
}

export function parseOrderIntakeSseEvent(raw: string): OrderIntakeSseEvent | null {
  try {
    const json = JSON.parse(raw) as unknown
    const parsed = OrderIntakeSseEventSchema.safeParse(json)
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}
