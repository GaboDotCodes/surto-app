import { z } from 'zod'

export const DatabaseHealthStatusSchema = z.enum(['up', 'down'])
export type DatabaseHealthStatus = z.infer<typeof DatabaseHealthStatusSchema>

export const ServiceHealthStatusSchema = z.enum(['ok', 'degraded'])
export type ServiceHealthStatus = z.infer<typeof ServiceHealthStatusSchema>

export const HealthResponseSchema = z.object({
  status: ServiceHealthStatusSchema,
  service: z.literal('surto-api'),
  version: z.string().min(1),
  timestamp: z.string().datetime(),
  database: z.object({
    status: DatabaseHealthStatusSchema,
    migrationsApplied: z.number().int().nonnegative(),
  }),
})

export type HealthResponse = z.infer<typeof HealthResponseSchema>
