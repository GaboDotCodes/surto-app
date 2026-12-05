import {
  DeleteIntakeLineResponseSchema,
  IntakeLineSchema,
  IntakeSessionDetailSchema,
  IntakeSessionListResponseSchema,
  IntakeSessionSummarySchema,
  ScanBarcodeResponseSchema,
  type CreateIntakeSessionInput,
  type DeleteIntakeLineResponse,
  type IntakeLine,
  type IntakeSessionDetail,
  type IntakeSessionListResponse,
  type IntakeSessionSummary,
  type ScanBarcodeInput,
  type ScanBarcodeResponse,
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
