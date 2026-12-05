import { afterEach, describe, expect, it } from 'vitest'
import {
  ApiErrorResponseSchema,
  IntakeLineSchema,
  IntakeSessionDetailSchema,
  OrderIntakeSseEventSchema,
  ScanBarcodeResponseSchema,
  type AlegraItem,
  type OrderIntakeSseEvent,
  type WebSuggestion,
} from '@surto/shared'
import { createAppRuntime, type AppRuntime } from '../../app.js'
import { loadEnv } from '../../config/env.js'
import { FakeAlegraAdapter } from '../../core/alegra/fake-alegra.adapter.js'
import { FakeProductLookupAdapter } from '../../core/lookup/fake-lookup.adapter.js'
import { createDatabase, type DatabaseClient } from '../../db/client.js'

const EXISTING_MATCHING_ITEM: AlegraItem = {
  id: '0196b4d2-7a80-7b1a-9f3c-100000000001',
  name: 'Acetaminofén 500mg Tabletas',
  reference: '7702057011111',
  description: 'Analgésico OTC',
  status: 'active',
  price: [{ idPriceList: '1', name: 'General', price: 8500 }],
  tax: [{ id: '1', name: 'Exento (0%)', percentage: 0 }],
  inventory: {
    unit: 'unit',
    unitCost: 5200,
    availableQuantity: 10,
    warehouses: [],
  },
}

const EXISTING_PLACEHOLDER_ITEM: AlegraItem = {
  id: '202',
  name: 'Producto sin nombre',
  reference: '7702057022222',
  description: null,
  status: 'active',
  price: [{ idPriceList: '1', name: 'General', price: 10000 }],
  tax: [{ id: '3', name: 'IVA 19%', percentage: 19 }],
  inventory: {
    unit: 'unit',
    unitCost: 6000,
    availableQuantity: 5,
    warehouses: [],
  },
}

const EXISTING_DRIFTED_ITEM: AlegraItem = {
  id: '303',
  name: 'Cuaderno Norma Argollado',
  reference: '7702057033333',
  description: null,
  status: 'active',
  price: [{ idPriceList: '1', name: 'General', price: 9000 }],
  tax: [{ id: '3', name: 'IVA 19%', percentage: 19 }],
  inventory: {
    unit: 'unit',
    unitCost: 5500,
    availableQuantity: 8,
    warehouses: [],
  },
}

function makeSuggestion(overrides: Partial<WebSuggestion> & Pick<WebSuggestion, 'barcode' | 'title'>): WebSuggestion {
  return {
    presentation: null,
    description: null,
    imageUrl: 'https://cdn.farmatodo.com.co/producto.jpg',
    averagePriceCop: 12500,
    minPriceCop: 11800,
    maxPriceCop: 13200,
    sourceCount: 3,
    sources: [
      { store: 'Farmatodo', priceCop: 11800, url: 'https://farmatodo.com.co/p' },
      { store: 'Cruz Verde', priceCop: 12500, url: 'https://cruzverde.com.co/p' },
      { store: 'La Rebaja', priceCop: 13200, url: 'https://larebajavirtual.com/p' },
    ],
    provider: 'fake',
    detectedPackHint: null,
    fetchedAt: '2026-12-05T12:00:00.000Z',
    ...overrides,
  }
}

describe('Seam 1 — Colombia Web Enrichment, 7-day SQLite Cache & Existing Toggle', () => {
  const resources: Array<{ runtime: AppRuntime; dbClient: DatabaseClient }> = []

  afterEach(async () => {
    while (resources.length > 0) {
      const resource = resources.pop()!
      await resource.runtime.worker.stop()
      resource.dbClient.close()
    }
  })

  function setupHarness(options: {
    alegraItems?: AlegraItem[]
    suggestions?: Record<string, WebSuggestion | null>
    productLookupPort?: FakeProductLookupAdapter
    now?: () => Date
    useDefaultNoneLookup?: boolean
  } = {}) {
    const dbClient = createDatabase(':memory:')
    const env = loadEnv({
      NODE_ENV: 'test',
      DATABASE_PATH: ':memory:',
      SEARCH_PROVIDER: 'none',
    })
    const alegraPort = new FakeAlegraAdapter({
      items: options.alegraItems ?? [
        EXISTING_MATCHING_ITEM,
        EXISTING_PLACEHOLDER_ITEM,
        EXISTING_DRIFTED_ITEM,
      ],
    })
    const lookupPort = options.useDefaultNoneLookup
      ? undefined
      : (options.productLookupPort ??
        new FakeProductLookupAdapter({ suggestions: options.suggestions }))

    const runtime = createAppRuntime({
      dbClient,
      env,
      alegraPort,
      productLookupPort: lookupPort,
      now: options.now,
    })

    resources.push({ runtime, dbClient })
    return { ...runtime, dbClient, alegraPort, lookupPort }
  }

  async function createSession(
    app: AppRuntime['app'],
    body: { label?: string; enrichExistingEnabled?: boolean } = {},
  ) {
    const res = await app.request('/api/addons/order-intake/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    expect(res.status).toBe(201)
    return IntakeSessionDetailSchema.parse(await res.json())
  }

  it('automatically enriches Borrador de Producto via worker, persists WebSuggestion & DetectedPackHint, streams SSE line_updated, and preserves scannedQuantity', async () => {
    const draftBarcode = '7709999000001'
    const packHint = {
      isPack: true,
      suggestedUnitsPerPack: 10,
      matchedPhrase: 'Caja x 10 Sobres',
      rawTitle: 'Dolex Gripa Caja x 10 Sobres',
    }
    const { app, worker, eventBus, lookupPort } = setupHarness({
      suggestions: {
        [draftBarcode]: makeSuggestion({
          barcode: draftBarcode,
          title: 'Dolex Gripa Caja x 10 Sobres',
          presentation: 'Caja x 10 Sobres',
          description: 'Antigripal en sobres para adultos',
          averagePriceCop: 14500,
          minPriceCop: 13800,
          maxPriceCop: 15200,
          sourceCount: 4,
          detectedPackHint: packHint,
        }),
      },
    })

    const session = await createSession(app, { label: 'Enriquecimiento Borrador' })
    const events: OrderIntakeSseEvent[] = []
    const unsubscribe = eventBus.subscribe(session.id, (ev) => {
      events.push(OrderIntakeSseEventSchema.parse(ev))
    })

    const scan1 = await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: draftBarcode }),
    })
    expect(scan1.status).toBe(200)

    // Repeat scan quickly to confirm web_enrich never overwrites scannedQuantity
    await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: draftBarcode }),
    })

    await worker.waitForIdle()
    unsubscribe()

    expect(lookupPort?.lookupCalls).toEqual([draftBarcode])

    const detail = IntakeSessionDetailSchema.parse(
      await (await app.request(`/api/addons/order-intake/sessions/${session.id}`)).json(),
    )
    const line = detail.lines.find((l) => l.barcode === draftBarcode)
    expect(line).toBeDefined()
    expect(line?.origin).toBe('local_draft')
    expect(line?.scannedQuantity).toBe(2)
    expect(line?.webEnrichStatus).toBe('ready')
    expect(line?.draftName).toBe('Dolex Gripa Caja x 10 Sobres')
    expect(line?.draftPresentation).toBe('Caja x 10 Sobres')
    expect(line?.draftDescription).toBe('Antigripal en sobres para adultos')
    expect(line?.draftSalePrice).toBe(14500)
    expect(line?.webSuggestion?.averagePriceCop).toBe(14500)
    expect(line?.webSuggestion?.sourceCount).toBe(4)
    expect(line?.webSuggestion?.imageUrl).toBe('https://cdn.farmatodo.com.co/producto.jpg')
    expect(line?.detectedPackHint).toEqual(packHint)
    expect(line?.hasMetadataWarning).toBe(false)

    const readySseEvent = events.find(
      (ev) => ev.type === 'line_updated' && ev.line.webEnrichStatus === 'ready',
    )
    expect(readySseEvent).toBeDefined()
  })

  it('serves repeated barcode lookups across different sessions from 7-day SQLite cache and refreshes after TTL expiry', async () => {
    let currentTime = new Date('2026-12-01T10:00:00.000Z')
    const barcode = '7708888000001'
    const { app, worker, lookupPort } = setupHarness({
      now: () => currentTime,
      suggestions: {
        [barcode]: makeSuggestion({
          barcode,
          title: 'Alcohol Antiséptico JGB 350 ml',
          averagePriceCop: 6500,
        }),
      },
    })

    // Session 1 triggers external lookup and populates SQLite product_lookup_cache
    const session1 = await createSession(app, { label: 'Lunes' })
    await app.request(`/api/addons/order-intake/sessions/${session1.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode }),
    })
    await worker.waitForIdle()
    expect(lookupPort?.lookupCalls).toEqual([barcode])

    // 3 days later (within 7-day TTL): Session 2 MUST hit SQLite cache with zero extra external calls
    currentTime = new Date('2026-12-04T10:00:00.000Z')
    const session2 = await createSession(app, { label: 'Jueves' })
    await app.request(`/api/addons/order-intake/sessions/${session2.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode }),
    })
    await worker.waitForIdle()

    expect(lookupPort?.lookupCalls).toEqual([barcode])

    const detail2 = IntakeSessionDetailSchema.parse(
      await (await app.request(`/api/addons/order-intake/sessions/${session2.id}`)).json(),
    )
    expect(detail2.lines[0]?.webEnrichStatus).toBe('ready')
    expect(detail2.lines[0]?.webSuggestion?.title).toBe('Alcohol Antiséptico JGB 350 ml')
    expect(detail2.lines[0]?.webSuggestion?.provider).toBe('cache')

    // 8 days later (past 7-day TTL): Session 3 MUST refresh from external lookup port
    currentTime = new Date('2026-12-09T11:00:00.000Z')
    const session3 = await createSession(app, { label: 'Próxima semana' })
    await app.request(`/api/addons/order-intake/sessions/${session3.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode }),
    })
    await worker.waitForIdle()

    expect(lookupPort?.lookupCalls).toEqual([barcode, barcode])
  })

  it('degrades gracefully to no_match without error when SEARCH_PROVIDER=none or no web match is found', async () => {
    const { app, worker } = setupHarness({ useDefaultNoneLookup: true })
    const session = await createSession(app, { label: 'Modo sin proveedor web' })

    const scanRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7700000111222' }),
    })
    const scanned = ScanBarcodeResponseSchema.parse(await scanRes.json())
    await worker.waitForIdle()

    const detail = IntakeSessionDetailSchema.parse(
      await (await app.request(`/api/addons/order-intake/sessions/${session.id}`)).json(),
    )
    const line = detail.lines.find((l) => l.id === scanned.line.id)
    expect(line?.origin).toBe('local_draft')
    expect(line?.webEnrichStatus).toBe('no_match')
    expect(line?.webSuggestion).toBeNull()
    expect(line?.hasMetadataWarning).toBe(false)
  })

  it('skips automatic web lookup on existing Alegra items when toggle is OFF and supports on-demand POST /lines/:lineId/enrich', async () => {
    const { app, worker, lookupPort } = setupHarness({
      suggestions: {
        '7702057011111': makeSuggestion({
          barcode: '7702057011111',
          title: 'Acetaminofen 500mg Caja x 10 Tabletas',
          averagePriceCop: 10200,
          minPriceCop: 9500,
          maxPriceCop: 11000,
          sourceCount: 3,
        }),
      },
    })

    const session = await createSession(app, {
      label: 'Toggle Apagado',
      enrichExistingEnabled: false,
    })

    const scanRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7702057011111' }),
    })
    const { line } = ScanBarcodeResponseSchema.parse(await scanRes.json())
    await worker.waitForIdle()

    // Toggle OFF -> no external web lookup called automatically
    expect(lookupPort?.lookupCalls).toEqual([])
    const detailBefore = IntakeSessionDetailSchema.parse(
      await (await app.request(`/api/addons/order-intake/sessions/${session.id}`)).json(),
    )
    expect(detailBefore.lines[0]?.origin).toBe('alegra_existing')
    expect(detailBefore.lines[0]?.webEnrichStatus).toBe('idle')

    // Manual on-demand trigger returns immediately with webEnrichStatus: 'pending'
    const enrichRes = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/lines/${line.id}/enrich`,
      { method: 'POST' },
    )
    expect(enrichRes.status).toBe(200)
    const pendingLine = IntakeLineSchema.parse(await enrichRes.json())
    expect(pendingLine.webEnrichStatus).toBe('pending')

    await worker.waitForIdle()
    expect(lookupPort?.lookupCalls).toEqual(['7702057011111'])

    const detailAfter = IntakeSessionDetailSchema.parse(
      await (await app.request(`/api/addons/order-intake/sessions/${session.id}`)).json(),
    )
    const enriched = detailAfter.lines[0]!
    expect(enriched.webEnrichStatus).toBe('ready')
    expect(enriched.webSuggestion?.averagePriceCop).toBe(10200)
    // Similar title -> NO metadata warning; Alegra fields NOT overwritten silently
    expect(enriched.hasMetadataWarning).toBe(false)
    expect(enriched.approvedChanges).toBe(false)
    expect(enriched.draftSalePrice).toBeNull()

    // Unknown line returns 404
    const notFoundRes = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/lines/missing-line/enrich`,
      { method: 'POST' },
    )
    expect(notFoundRes.status).toBe(404)
    expect(ApiErrorResponseSchema.parse(await notFoundRes.json()).error.code).toBe('NOT_FOUND')

    // Completed session returns 409 CONFLICT
    await app.request(`/api/addons/order-intake/sessions/${session.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'completed' }),
    })
    const conflictRes = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/lines/${line.id}/enrich`,
      { method: 'POST' },
    )
    expect(conflictRes.status).toBe(409)
    expect(ApiErrorResponseSchema.parse(await conflictRes.json()).error.code).toBe('CONFLICT')
  })

  it('auto-enriches existing Alegra items when toggle is turned ON live and evaluates hasMetadataWarning against configured similarity threshold and placeholders', async () => {
    const { app, worker, lookupPort } = setupHarness({
      suggestions: {
        '7702057011111': makeSuggestion({
          barcode: '7702057011111',
          title: 'Acetaminofen 500mg Tabletas Genfar',
          averagePriceCop: 9800,
        }),
        '7702057022222': makeSuggestion({
          barcode: '7702057022222',
          title: 'Ibuprofeno 400mg Caja x 10 Cápsulas',
          averagePriceCop: 11200,
        }),
        '7702057033333': makeSuggestion({
          barcode: '7702057033333',
          title: 'Cuaderno Norma Argollado 100 Hojas Cuadriculado',
          averagePriceCop: 12000,
        }),
      },
    })

    // Configure higher similarity threshold (0.65) via operational settings
    const settingsRes = await app.request('/api/settings/defaults', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        defaultWarehouseId: '1',
        defaultPriceListId: '1',
        taxZeroId: '1',
        taxFiveId: null,
        taxNineteenId: '3',
        metadataSimilarityThreshold: 0.65,
      }),
    })
    expect(settingsRes.status).toBe(200)

    const session = await createSession(app, { label: 'Toggle En Vivo', enrichExistingEnabled: false })

    // Enable live toggle before scanning
    const toggleRes = await app.request(`/api/addons/order-intake/sessions/${session.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enrichExistingEnabled: true }),
    })
    expect(toggleRes.status).toBe(200)

    // Scan 3 existing Alegra products
    for (const barcode of ['7702057011111', '7702057022222', '7702057033333']) {
      await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ barcode }),
      })
    }

    await worker.waitForIdle()
    expect(lookupPort?.lookupCalls).toHaveLength(3)

    const detail = IntakeSessionDetailSchema.parse(
      await (await app.request(`/api/addons/order-intake/sessions/${session.id}`)).json(),
    )

    const matchingLine = detail.lines.find((l) => l.barcode === '7702057011111')
    const placeholderLine = detail.lines.find((l) => l.barcode === '7702057022222')
    const driftedLine = detail.lines.find((l) => l.barcode === '7702057033333')

    // Similar title above threshold -> no metadata warning (only price comparison)
    expect(matchingLine?.webEnrichStatus).toBe('ready')
    expect(matchingLine?.hasMetadataWarning).toBe(false)

    // Generic placeholder name ("Producto sin nombre") -> metadata warning TRUE
    expect(placeholderLine?.webEnrichStatus).toBe('ready')
    expect(placeholderLine?.hasMetadataWarning).toBe(true)

    // Moderate drift below configured 0.75 threshold -> metadata warning TRUE
    expect(driftedLine?.webEnrichStatus).toBe('ready')
    expect(driftedLine?.hasMetadataWarning).toBe(true)
  })
})
