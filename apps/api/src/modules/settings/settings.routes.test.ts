import { afterEach, describe, expect, it } from 'vitest'
import {
  AlegraCatalogsResponseSchema,
  AlegraStatusResponseSchema,
  ApiErrorResponseSchema,
  DEFAULT_METADATA_SIMILARITY_THRESHOLD,
  OperationalSettingsSchema,
} from '@surto/shared'
import { createApp } from '../../app.js'
import { loadEnv } from '../../config/env.js'
import { AlegraAuthError } from '../../core/alegra/alegra.port.js'
import { FakeAlegraAdapter } from '../../core/alegra/fake-alegra.adapter.js'
import { createDatabase, type DatabaseClient } from '../../db/client.js'

describe('Seam 1 — /api/settings (Hono + SQLite + AlegraPort fake)', () => {
  const openClients: DatabaseClient[] = []

  afterEach(() => {
    while (openClients.length > 0) {
      openClients.pop()?.close()
    }
  })

  function setupTestApp(options: {
    envOverrides?: Record<string, string>
    alegraPort?: FakeAlegraAdapter
    dbClient?: DatabaseClient
  } = {}) {
    const dbClient = options.dbClient ?? createDatabase(':memory:')
    if (!options.dbClient) {
      openClients.push(dbClient)
    }
    const env = loadEnv({
      NODE_ENV: 'test',
      DATABASE_PATH: ':memory:',
      ...options.envOverrides,
    })
    const app = createApp({
      dbClient,
      env,
      alegraPort: options.alegraPort,
    })
    return { app, dbClient, env }
  }

  it('GET /api/settings/alegra-status returns connected company and provider flags without leaking any secrets', async () => {
    const secretEmail = 'privado@sanmiguel.co'
    const secretAlegraToken = 'alegra-top-secret-999'
    const secretSearchKey = 'serper-top-secret-888'
    const secretLlmKey = 'gemini-top-secret-777'

    const { app } = setupTestApp({
      envOverrides: {
        ALEGRA_EMAIL: secretEmail,
        ALEGRA_API_TOKEN: secretAlegraToken,
        SEARCH_PROVIDER: 'serper',
        SEARCH_API_KEY: secretSearchKey,
        LLM_PROVIDER: 'gemini',
        LLM_API_KEY: secretLlmKey,
      },
      alegraPort: new FakeAlegraAdapter({
        company: {
          id: '1001',
          name: 'Droguería y Papelería San Miguel',
        },
      }),
    })

    const response = await app.request('/api/settings/alegra-status')
    expect(response.status).toBe(200)

    const rawText = await response.text()
    expect(rawText).not.toContain(secretEmail)
    expect(rawText).not.toContain(secretAlegraToken)
    expect(rawText).not.toContain(secretSearchKey)
    expect(rawText).not.toContain(secretLlmKey)

    const body = AlegraStatusResponseSchema.parse(JSON.parse(rawText))
    expect(body).toEqual({
      connected: true,
      configured: true,
      companyName: 'Droguería y Papelería San Miguel',
      companyId: '1001',
      error: null,
      searchProvider: 'serper',
      searchConfigured: true,
      llmProvider: 'gemini',
      llmConfigured: true,
      llmModels: {
        fast: 'gemini-2.5-flash-lite',
        reasoning: 'gemini-2.5-flash',
        vision: 'gemini-2.5-pro',
      },
    })
  })

  it('GET /api/settings/alegra-status reports unconfigured cleanly when env credentials are missing', async () => {
    const { app } = setupTestApp({
      envOverrides: {
        ALEGRA_EMAIL: '',
        ALEGRA_API_TOKEN: '',
        SEARCH_PROVIDER: 'serper',
        SEARCH_API_KEY: '',
        LLM_PROVIDER: 'none',
        LLM_API_KEY: '',
      },
    })

    const response = await app.request('/api/settings/alegra-status')
    expect(response.status).toBe(200)

    const body = AlegraStatusResponseSchema.parse(await response.json())
    expect(body.configured).toBe(false)
    expect(body.connected).toBe(false)
    expect(body.companyName).toBeNull()
    expect(body.searchProvider).toBe('serper')
    expect(body.searchConfigured).toBe(false)
    expect(body.llmProvider).toBe('none')
    expect(body.llmConfigured).toBe(false)
  })

  it('GET /api/settings/alegra-status reports disconnected cleanly when Alegra rejects auth', async () => {
    const { app } = setupTestApp({
      envOverrides: {
        ALEGRA_EMAIL: 'tienda@sanmiguel.co',
        ALEGRA_API_TOKEN: 'bad-token',
      },
      alegraPort: new FakeAlegraAdapter({
        failWith: new AlegraAuthError(401, 'Credenciales de Alegra inválidas o expiradas (401)'),
      }),
    })

    const response = await app.request('/api/settings/alegra-status')
    expect(response.status).toBe(200)

    const body = AlegraStatusResponseSchema.parse(await response.json())
    expect(body.configured).toBe(true)
    expect(body.connected).toBe(false)
    expect(body.error).toContain('401')
  })

  it('GET /api/settings/alegra-catalogs loads real warehouses, price lists, and taxes from AlegraPort', async () => {
    const { app } = setupTestApp({
      alegraPort: new FakeAlegraAdapter({
        warehouses: [
          { id: '1', name: 'Bodega Principal', status: 'active' },
          { id: '0196b4d2-7a80-7b1a-9f3c-1234567890ab', name: 'Bodega Papelería', status: 'active' },
        ],
        priceLists: [{ id: '1', name: 'General', status: 'active', type: 'amount', percentage: null }],
        taxes: [
          { id: '1', name: 'Exento 0%', percentage: 0, type: 'IVA', status: 'active' },
          { id: '2', name: 'IVA 5%', percentage: 5, type: 'IVA', status: 'active' },
          { id: '3', name: 'IVA 19%', percentage: 19, type: 'IVA', status: 'active' },
        ],
      }),
    })

    const response = await app.request('/api/settings/alegra-catalogs')
    expect(response.status).toBe(200)

    const body = AlegraCatalogsResponseSchema.parse(await response.json())
    expect(body.warehouses).toHaveLength(2)
    expect(body.warehouses[1]?.id).toBe('0196b4d2-7a80-7b1a-9f3c-1234567890ab')
    expect(body.priceLists).toHaveLength(1)
    expect(body.taxes.map((t) => t.percentage)).toEqual([0, 5, 19])
  })

  it('GET /api/settings/alegra-catalogs returns structured 503 when Alegra credentials are not configured', async () => {
    const { app } = setupTestApp({
      envOverrides: {
        ALEGRA_EMAIL: '',
        ALEGRA_API_TOKEN: '',
      },
    })

    const response = await app.request('/api/settings/alegra-catalogs')
    expect(response.status).toBe(503)

    const body = ApiErrorResponseSchema.parse(await response.json())
    expect(body.error.code).toBe('SERVICE_UNAVAILABLE')
  })

  it('GET /api/settings/defaults falls back cleanly to env vars when SQLite has no saved settings yet', async () => {
    const { app } = setupTestApp({
      envOverrides: {
        ALEGRA_DEFAULT_WAREHOUSE_ID: '0196b4d2-7a80-7b1a-9f3c-1234567890ab',
        ALEGRA_DEFAULT_PRICE_LIST_ID: '1',
        ALEGRA_DEFAULT_TAX_ID: '3',
      },
      alegraPort: new FakeAlegraAdapter(),
    })

    const response = await app.request('/api/settings/defaults')
    expect(response.status).toBe(200)

    const body = OperationalSettingsSchema.parse(await response.json())
    expect(body).toMatchObject({
      defaultWarehouseId: '0196b4d2-7a80-7b1a-9f3c-1234567890ab',
      defaultPriceListId: '1',
      taxZeroId: null,
      taxFiveId: null,
      taxNineteenId: '3',
      metadataSimilarityThreshold: DEFAULT_METADATA_SIMILARITY_THRESHOLD,
    })
  })

  it('PUT /api/settings/defaults persists operational settings in SQLite and overrides env fallback across reads', async () => {
    const { app, dbClient } = setupTestApp({
      envOverrides: {
        ALEGRA_DEFAULT_WAREHOUSE_ID: '1',
        ALEGRA_DEFAULT_PRICE_LIST_ID: '1',
        ALEGRA_DEFAULT_TAX_ID: '',
      },
      alegraPort: new FakeAlegraAdapter(),
    })

    const putResponse = await app.request('/api/settings/defaults', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        defaultWarehouseId: '0196b4d2-7a80-7b1a-9f3c-1234567890ab',
        defaultPriceListId: '2',
        taxZeroId: '1',
        taxFiveId: '2',
        taxNineteenId: '3',
        metadataSimilarityThreshold: 0.55,
      }),
    })
    expect(putResponse.status).toBe(200)

    const saved = OperationalSettingsSchema.parse(await putResponse.json())
    expect(saved).toMatchObject({
      defaultWarehouseId: '0196b4d2-7a80-7b1a-9f3c-1234567890ab',
      defaultPriceListId: '2',
      taxZeroId: '1',
      taxFiveId: '2',
      taxNineteenId: '3',
      metadataSimilarityThreshold: 0.55,
    })
    expect(saved.updatedAt).toBeTruthy()

    // Simulate a fresh Hono app instance backed by the same SQLite database (restart survival)
    const restartedApp = createApp({
      dbClient,
      env: loadEnv({
        NODE_ENV: 'test',
        DATABASE_PATH: ':memory:',
        ALEGRA_DEFAULT_WAREHOUSE_ID: '1',
        ALEGRA_DEFAULT_PRICE_LIST_ID: '1',
      }),
      alegraPort: new FakeAlegraAdapter(),
    })

    const getResponse = await restartedApp.request('/api/settings/defaults')
    expect(getResponse.status).toBe(200)
    const persisted = OperationalSettingsSchema.parse(await getResponse.json())
    expect(persisted).toMatchObject({
      defaultWarehouseId: '0196b4d2-7a80-7b1a-9f3c-1234567890ab',
      defaultPriceListId: '2',
      taxZeroId: '1',
      taxFiveId: '2',
      taxNineteenId: '3',
      metadataSimilarityThreshold: 0.55,
    })
  })

  it('PUT /api/settings/defaults rejects invalid threshold values with structured 400 ApiErrorResponse', async () => {
    const { app } = setupTestApp({
      alegraPort: new FakeAlegraAdapter(),
    })

    const response = await app.request('/api/settings/defaults', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        defaultWarehouseId: '1',
        defaultPriceListId: '1',
        taxZeroId: null,
        taxFiveId: null,
        taxNineteenId: null,
        metadataSimilarityThreshold: 2.5,
      }),
    })

    expect(response.status).toBe(400)
    const body = ApiErrorResponseSchema.parse(await response.json())
    expect(body.error.code).toBe('VALIDATION_ERROR')
  })
})
