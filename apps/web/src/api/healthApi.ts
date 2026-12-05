import { HealthResponseSchema, type HealthResponse } from '@surto/shared'
import { httpClient } from './httpClient'

export async function getHealth(): Promise<HealthResponse> {
  const response = await httpClient.get<unknown>('/health')
  return HealthResponseSchema.parse(response.data)
}
