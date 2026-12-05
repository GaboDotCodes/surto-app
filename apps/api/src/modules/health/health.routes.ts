import { Hono } from 'hono'
import { HealthResponseSchema } from '@surto/shared'
import type { DatabaseClient } from '../../db/client.js'

export interface HealthRoutesDeps {
  dbClient: DatabaseClient
  version: string
}

export function createHealthRoutes({ dbClient, version }: HealthRoutesDeps) {
  return new Hono().get('/', (c) => {
    const dbHealth = dbClient.checkHealth()
    const isHealthy = dbHealth.status === 'up'

    const payload = HealthResponseSchema.parse({
      status: isHealthy ? 'ok' : 'degraded',
      service: 'surto-api',
      version,
      timestamp: new Date().toISOString(),
      database: dbHealth,
    })

    return c.json(payload, isHealthy ? 200 : 503)
  })
}
