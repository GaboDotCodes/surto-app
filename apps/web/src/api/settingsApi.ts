import {
  AlegraCatalogsResponseSchema,
  AlegraStatusResponseSchema,
  OperationalSettingsSchema,
  type AlegraCatalogsResponse,
  type AlegraStatusResponse,
  type OperationalSettings,
  type UpdateOperationalSettingsInput,
} from '@surto/shared'
import { httpClient } from './httpClient'

export async function getAlegraStatus(): Promise<AlegraStatusResponse> {
  const response = await httpClient.get<unknown>('/settings/alegra-status')
  return AlegraStatusResponseSchema.parse(response.data)
}

export async function getAlegraCatalogs(): Promise<AlegraCatalogsResponse> {
  const response = await httpClient.get<unknown>('/settings/alegra-catalogs')
  return AlegraCatalogsResponseSchema.parse(response.data)
}

export async function getOperationalSettings(): Promise<OperationalSettings> {
  const response = await httpClient.get<unknown>('/settings/defaults')
  return OperationalSettingsSchema.parse(response.data)
}

export async function updateOperationalSettings(
  input: UpdateOperationalSettingsInput,
): Promise<OperationalSettings> {
  const response = await httpClient.put<unknown>('/settings/defaults', input)
  return OperationalSettingsSchema.parse(response.data)
}
