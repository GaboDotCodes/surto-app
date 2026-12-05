import { afterEach, describe, expect, it } from 'vitest'
import { ApiErrorResponseSchema, HealthResponseSchema } from '@surto/shared'
import { createApp } from '../../app.js'
import { loadEnv } from '../../config/env.js'
import { createDatabase, type DatabaseClient } from '../../db/client.js'

describe('Seam 1 — GET /api/health & API error handling', () => {
  const openClients: DatabaseClient[] = []

  afterEach(() => {
    while (openClients.length > 0) {
      const client = openClients.pop()
      client?.close()
    }
  })

  it('returns 200 with a Zod-valid HealthResponse verifying live SQLite and applied migrations', async () => {
    const dbClient = createDatabase(':memory:')
    openClients.push(dbClient)
    const env = loadEnv({ NODE_ENV: 'test', DATABASE_PATH: ':memory:' })
    const app = createApp({ dbClient, env })

    const response = await app.request('/api/health')
    expect(response.status).toBe(200)

    const body = HealthResponseSchema.parse(await response.json())
    expect(body.status).toBe('ok')
    expect(body.service).toBe('surto-api')
    expect(body.database.status).toBe('up')
    expect(body.database.migrationsApplied).toBeGreaterThanOrEqual(1)
  })

  it('returns 503 with degraded status when SQLite database is unavailable', async () => {
    const dbClient = createDatabase(':memory:')
    dbClient.close()
    const env = loadEnv({ NODE_ENV: 'test', DATABASE_PATH: ':memory:' })
    const app = createApp({ dbClient, env })

    const response = await app.request('/api/health')
    expect(response.status).toBe(503)

    const body = HealthResponseSchema.parse(await response.json())
    expect(body.status).toBe('degraded')
    expect(body.database.status).toBe('down')
    expect(body.database.migrationsApplied).toBe(0)
  })

  it('returns a structured 404 ApiErrorResponse for unknown routes', async () => {
    const dbClient = createDatabase(':memory:')
    openClients.push(dbClient)
    const env = loadEnv({ NODE_ENV: 'test', DATABASE_PATH: ':memory:' })
    const app = createApp({ dbClient, env })

    const response = await app.request('/api/unknown-route')
    expect(response.status).toBe(404)

    const body = ApiErrorResponseSchema.parse(await response.json())
    expect(body.error.code).toBe('NOT_FOUND')
  })
})
