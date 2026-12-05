import { afterEach, describe, expect, it } from 'vitest'
import {
  ApiErrorResponseSchema,
  IntakeLineSchema,
  IntakeSessionDetailSchema,
  LinkPackagingRuleResponseSchema,
  OrderIntakeSseEventSchema,
  PackagingRuleListResponseSchema,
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

const SEAL_IN_ALEGRA: AlegraItem = {
  id: '0196b4d2-7a80-7b1a-9f3c-200000000001',
  name: 'Dolex Gripa Sobre Individual',
  reference: '7702057010001',
  description: 'Sello individual antigripal',
  status: 'active',
  price: [{ idPriceList: '1', name: 'General', price: 2200 }],
  tax: [{ id: '1', name: 'Exento (0%)', percentage: 0 }],
  inventory: {
    unit: 'unit',
    unitCost: 1350,
    availableQuantity: 25,
    warehouses: [],
  },
}

function makeSuggestion(
  overrides: Partial<WebSuggestion> & Pick<WebSuggestion, 'barcode' | 'title'>,
): WebSuggestion {
  return {
    presentation: null,
    description: null,
    imageUrl: 'https://cdn.farmatodo.com.co/producto.jpg',
    averagePriceCop: 15000,
    minPriceCop: 14000,
    maxPriceCop: 16000,
    sourceCount: 3,
    sources: [
      { store: 'Farmatodo', priceCop: 14000, url: 'https://farmatodo.com.co/p' },
      { store: 'Cruz Verde', priceCop: 15000, url: 'https://cruzverde.com.co/p' },
      { store: 'La Rebaja', priceCop: 16000, url: 'https://larebajavirtual.com/p' },
    ],
    provider: 'fake',
    detectedPackHint: null,
    fetchedAt: '2026-12-05T12:00:00.000Z',
    ...overrides,
  }
}

describe('Seam 1 — Empaques Contenedores y Reglas de Empaque (/api/addons/order-intake)', () => {
  const resources: Array<{ runtime: AppRuntime; dbClient: DatabaseClient }> = []

  afterEach(async () => {
    while (resources.length > 0) {
      const resource = resources.pop()!
      await resource.runtime.worker.stop()
      resource.dbClient.close()
    }
  })

  function setupHarness(
    options: {
      alegraItems?: AlegraItem[]
      suggestions?: Record<string, WebSuggestion | null>
    } = {},
  ) {
    const dbClient = createDatabase(':memory:')
    const env = loadEnv({
      NODE_ENV: 'test',
      DATABASE_PATH: ':memory:',
      SEARCH_PROVIDER: 'none',
    })
    const alegraPort = new FakeAlegraAdapter({
      items: options.alegraItems ?? [SEAL_IN_ALEGRA],
    })
    const lookupPort = new FakeProductLookupAdapter({
      suggestions: options.suggestions ?? {},
    })

    const runtime = createAppRuntime({
      dbClient,
      env,
      alegraPort,
      productLookupPort: lookupPort,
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

  it('creates and edits a Regla de Empaque, updates scannedQuantity to packScanCount * unitsPerPack, persists in SQLite, and supports dismissPackHint', async () => {
    const boxBarcode = '7702057090010'
    const packHint = {
      isPack: true,
      suggestedUnitsPerPack: 10,
      matchedPhrase: 'Caja x 10 Sobres',
      rawTitle: 'Sal de Frutas Lua Caja x 10 Sobres',
    }
    const { app, worker } = setupHarness({
      alegraItems: [],
      suggestions: {
        [boxBarcode]: makeSuggestion({
          barcode: boxBarcode,
          title: 'Sal de Frutas Lua Caja x 10 Sobres',
          presentation: 'Caja x 10 Sobres',
          averagePriceCop: 18000,
          detectedPackHint: packHint,
        }),
      },
    })

    const session = await createSession(app, { label: 'Pedido Empaques' })

    // Scan box twice (2 boxes)
    const scan1 = ScanBarcodeResponseSchema.parse(
      await (
        await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ barcode: boxBarcode }),
        })
      ).json(),
    )
    await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: boxBarcode }),
    })
    await worker.waitForIdle()

    // Verify detectedPackHint arrived
    const detailBefore = IntakeSessionDetailSchema.parse(
      await (await app.request(`/api/addons/order-intake/sessions/${session.id}`)).json(),
    )
    expect(detailBefore.lines[0]?.detectedPackHint?.isPack).toBe(true)
    expect(detailBefore.lines[0]?.scannedQuantity).toBe(2)

    // Create same-barcode Regla de Empaque (2 boxes * 10 = 20 units)
    const linkRes1 = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/lines/${scan1.line.id}/link-pack`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          unitsPerPack: 10,
          label: 'Caja x 10 sobres',
        }),
      },
    )
    expect(linkRes1.status).toBe(200)
    const linked1 = LinkPackagingRuleResponseSchema.parse(await linkRes1.json())
    expect(linked1.mergedIntoExistingLine).toBe(false)
    expect(linked1.removedLineId).toBeNull()
    expect(linked1.rule.packBarcode).toBe(boxBarcode)
    expect(linked1.rule.targetBarcode).toBe(boxBarcode)
    expect(linked1.rule.unitsPerPack).toBe(10)
    expect(linked1.rule.label).toBe('Caja x 10 sobres')
    expect(linked1.line.scannedQuantity).toBe(20)
    expect(linked1.line.packScanCount).toBe(2)
    expect(linked1.line.packagingRule?.id).toBe(linked1.rule.id)
    // Clearing detectedPackHint while preserving box webSuggestion for prorated unit pricing
    expect(linked1.line.detectedPackHint).toBeNull()
    expect(linked1.line.webSuggestion?.averagePriceCop).toBe(18000)

    // Edit the same Regla de Empaque to 12 unitsPerPack -> 2 * 12 = 24 units
    const linkRes2 = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/lines/${scan1.line.id}/link-pack`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          unitsPerPack: 12,
          label: 'Caja x 12 sobres',
        }),
      },
    )
    expect(linkRes2.status).toBe(200)
    const linked2 = LinkPackagingRuleResponseSchema.parse(await linkRes2.json())
    expect(linked2.rule.id).toBe(linked1.rule.id)
    expect(linked2.rule.unitsPerPack).toBe(12)
    expect(linked2.line.scannedQuantity).toBe(24)
    expect(linked2.line.packScanCount).toBe(2)

    // Persisted in GET /packaging-rules
    const listRes = await app.request('/api/addons/order-intake/packaging-rules')
    expect(listRes.status).toBe(200)
    const listBody = PackagingRuleListResponseSchema.parse(await listRes.json())
    expect(listBody.rules).toHaveLength(1)
    expect(listBody.rules[0]?.unitsPerPack).toBe(12)

    // Another box dismissed with "Se vende por caja completa" clears detectedPackHint without changing quantity
    const dismissBox = '7702057090099'
    const session2 = await createSession(app, { label: 'Caja Completa' })
    const { app: app2, worker: worker2 } = setupHarness({
      alegraItems: [],
      suggestions: {
        [dismissBox]: makeSuggestion({
          barcode: dismissBox,
          title: 'Advil Max Caja x 10 Cápsulas',
          averagePriceCop: 22000,
          detectedPackHint: {
            isPack: true,
            suggestedUnitsPerPack: 10,
            matchedPhrase: 'Caja x 10 Cápsulas',
            rawTitle: 'Advil Max Caja x 10 Cápsulas',
          },
        }),
      },
    })
    const s2 = await createSession(app2, { label: 'Descartar Hint' })
    const scanned2 = ScanBarcodeResponseSchema.parse(
      await (
        await app2.request(`/api/addons/order-intake/sessions/${s2.id}/scan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ barcode: dismissBox }),
        })
      ).json(),
    )
    await worker2.waitForIdle()

    const dismissRes = await app2.request(
      `/api/addons/order-intake/sessions/${s2.id}/lines/${scanned2.line.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dismissPackHint: true }),
      },
    )
    expect(dismissRes.status).toBe(200)
    const dismissedLine = IntakeLineSchema.parse(await dismissRes.json())
    expect(dismissedLine.detectedPackHint).toBeNull()
    expect(dismissedLine.scannedQuantity).toBe(1)
    expect(dismissedLine.webSuggestion?.averagePriceCop).toBe(22000)

    // Completed session rejects link-pack with 409 CONFLICT
    await app.request(`/api/addons/order-intake/sessions/${session2.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'completed' }),
    })
    const completedRes = await app.request(
      `/api/addons/order-intake/sessions/${session2.id}/lines/any-line/link-pack`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ unitsPerPack: 10 }),
      },
    )
    expect(completedRes.status).toBe(409)
    expect(ApiErrorResponseSchema.parse(await completedRes.json()).error.code).toBe('CONFLICT')
  })

  it('resolves saved packBarcode instantaneously on scan in a NEW session, adding +unitsPerPack without duplicate lookups', async () => {
    const boxBarcode = '7702057090100'
    const sealBarcode = SEAL_IN_ALEGRA.reference!
    const { app, worker, alegraPort } = setupHarness({
      alegraItems: [SEAL_IN_ALEGRA],
    })

    // Session 1: scan box & link to EAN_SELLO (unitsPerPack = 10)
    const session1 = await createSession(app, { label: 'Pedido Inicial' })
    const initialScan = ScanBarcodeResponseSchema.parse(
      await (
        await app.request(`/api/addons/order-intake/sessions/${session1.id}/scan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ barcode: boxBarcode }),
        })
      ).json(),
    )
    await worker.waitForIdle()

    const linkRes = await app.request(
      `/api/addons/order-intake/sessions/${session1.id}/lines/${initialScan.line.id}/link-pack`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetBarcode: sealBarcode,
          unitsPerPack: 10,
          label: 'Caja x 10 sobres Dolex',
        }),
      },
    )
    expect(linkRes.status).toBe(200)
    await worker.waitForIdle()

    // Reset lookup counter to assert zero network calls during scan and single lookup per session
    const callsBeforeNewSession = alegraPort.lookupCalls.length

    // Session 2 (new order): scan boxBarcode ONCE -> resolves immediately to sealBarcode + 10 units
    const session2 = await createSession(app, { label: 'Pedido Recurrente' })
    const scan1 = ScanBarcodeResponseSchema.parse(
      await (
        await app.request(`/api/addons/order-intake/sessions/${session2.id}/scan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ barcode: boxBarcode }),
        })
      ).json(),
    )

    // Instant SQLite resolution: zero network calls made synchronously inside /scan
    expect(alegraPort.lookupCalls.length).toBe(callsBeforeNewSession)
    expect(scan1.isNew).toBe(true)
    expect(scan1.addedUnits).toBe(10)
    expect(scan1.appliedPackagingRule?.packBarcode).toBe(boxBarcode)
    expect(scan1.appliedPackagingRule?.targetBarcode).toBe(sealBarcode)
    expect(scan1.line.barcode).toBe(sealBarcode)
    expect(scan1.line.scannedQuantity).toBe(10)
    expect(scan1.line.packScanCount).toBe(1)

    // Scan boxBarcode a second time -> +10 more units (20 total, 2 packs), no extra lookup
    const scan2 = ScanBarcodeResponseSchema.parse(
      await (
        await app.request(`/api/addons/order-intake/sessions/${session2.id}/scan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ barcode: boxBarcode }),
        })
      ).json(),
    )
    expect(scan2.isNew).toBe(false)
    expect(scan2.addedUnits).toBe(10)
    expect(scan2.line.id).toBe(scan1.line.id)
    expect(scan2.line.scannedQuantity).toBe(20)
    expect(scan2.line.packScanCount).toBe(2)

    await worker.waitForIdle()

    // Worker looked up ONLY sealBarcode ONCE (never boxBarcode in session 2)
    expect(alegraPort.lookupCalls.slice(callsBeforeNewSession)).toEqual([sealBarcode])

    const detail2 = IntakeSessionDetailSchema.parse(
      await (await app.request(`/api/addons/order-intake/sessions/${session2.id}`)).json(),
    )
    expect(detail2.lines).toHaveLength(1)
    expect(detail2.lines[0]?.origin).toBe('alegra_existing')
    expect(detail2.lines[0]?.alegraItemId).toBe(SEAL_IN_ALEGRA.id)
    expect(detail2.lines[0]?.scannedQuantity).toBe(20)
    expect(detail2.lines[0]?.packScanCount).toBe(2)
    expect(detail2.lines[0]?.packagingRule?.unitsPerPack).toBe(10)
  })

  it('merges into existing EAN_SELLO line in the SAME session without duplicating rows and emits SSE line_updated', async () => {
    const boxBarcode = '7702057090200'
    const sealBarcode = SEAL_IN_ALEGRA.reference!
    const { app, worker, eventBus } = setupHarness({
      alegraItems: [SEAL_IN_ALEGRA],
    })

    const session = await createSession(app, { label: 'Fusión en Sesión' })

    // Operator scans 3 loose seals first
    for (let i = 0; i < 3; i++) {
      await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ barcode: sealBarcode }),
      })
    }

    // Operator then scans 2 boxes of the unknown box barcode
    const boxScan = ScanBarcodeResponseSchema.parse(
      await (
        await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ barcode: boxBarcode }),
        })
      ).json(),
    )
    await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: boxBarcode }),
    })
    await worker.waitForIdle()

    const events: OrderIntakeSseEvent[] = []
    const unsubscribe = eventBus.subscribe(session.id, (ev) => {
      events.push(OrderIntakeSseEventSchema.parse(ev))
    })

    // Link box (2 scanned * 10 = 20 units) -> merges into existing seal line (3 + 20 = 23 units)
    const linkRes = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/lines/${boxScan.line.id}/link-pack`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetBarcode: sealBarcode,
          unitsPerPack: 10,
          label: 'Caja x 10',
        }),
      },
    )
    unsubscribe()

    expect(linkRes.status).toBe(200)
    const linked = LinkPackagingRuleResponseSchema.parse(await linkRes.json())
    expect(linked.mergedIntoExistingLine).toBe(true)
    expect(linked.removedLineId).toBe(boxScan.line.id)
    expect(linked.line.barcode).toBe(sealBarcode)
    expect(linked.line.origin).toBe('alegra_existing')
    expect(linked.line.scannedQuantity).toBe(23)
    expect(linked.line.packScanCount).toBe(2)
    expect(linked.rule.alegraItemId).toBe(SEAL_IN_ALEGRA.id)

    // Session now has ONLY 1 line (zero duplicate rows!)
    const detail = IntakeSessionDetailSchema.parse(
      await (await app.request(`/api/addons/order-intake/sessions/${session.id}`)).json(),
    )
    expect(detail.lines).toHaveLength(1)
    expect(detail.lines[0]?.barcode).toBe(sealBarcode)
    expect(detail.lines[0]?.scannedQuantity).toBe(23)

    // SSE line_updated emitted with removedLineId
    const mergeEvent = events.find(
      (ev) => ev.type === 'line_updated' && ev.removedLineId === boxScan.line.id,
    )
    expect(mergeEvent).toBeDefined()
  })

  it('resolves to existing Producto de Alegra when linking EAN_CAJA -> EAN_SELLO that exists in Alegra and saves alegraItemId on the rule', async () => {
    const boxBarcode = '7702057090300'
    const sealBarcode = SEAL_IN_ALEGRA.reference!
    const { app, worker, lookupPort } = setupHarness({
      alegraItems: [SEAL_IN_ALEGRA],
      suggestions: {
        [boxBarcode]: makeSuggestion({
          barcode: boxBarcode,
          title: 'Dolex Gripa Caja x 10 Sobres',
          averagePriceCop: 21000,
          detectedPackHint: {
            isPack: true,
            suggestedUnitsPerPack: 10,
            matchedPhrase: 'Caja x 10 Sobres',
            rawTitle: 'Dolex Gripa Caja x 10 Sobres',
          },
        }),
        [sealBarcode]: makeSuggestion({
          barcode: sealBarcode,
          title: 'Dolex Gripa Sobre Individual',
          averagePriceCop: 2300,
        }),
      },
    })

    const session = await createSession(app, {
      label: 'Vínculo hacia Alegra',
      enrichExistingEnabled: true,
    })

    const boxScan = ScanBarcodeResponseSchema.parse(
      await (
        await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ barcode: boxBarcode }),
        })
      ).json(),
    )
    await worker.waitForIdle()

    const linkRes = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/lines/${boxScan.line.id}/link-pack`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetBarcode: sealBarcode,
          unitsPerPack: 10,
          label: 'Caja x 10 sobres',
        }),
      },
    )
    expect(linkRes.status).toBe(200)
    const linked = LinkPackagingRuleResponseSchema.parse(await linkRes.json())
    expect(linked.mergedIntoExistingLine).toBe(false)
    expect(linked.rule.alegraItemId).toBe(SEAL_IN_ALEGRA.id)
    expect(linked.line.barcode).toBe(sealBarcode)
    expect(linked.line.origin).toBe('alegra_existing')
    expect(linked.line.alegraItemId).toBe(SEAL_IN_ALEGRA.id)
    expect(linked.line.alegraSnapshot?.name).toBe('Dolex Gripa Sobre Individual')
    expect(linked.line.scannedQuantity).toBe(10)
    expect(linked.line.packScanCount).toBe(1)
    expect(linked.line.detectedPackHint).toBeNull()
    expect(linked.line.webEnrichStatus).toBe('pending')

    await worker.waitForIdle()

    // Web enrichment queried sealBarcode after linking
    expect(lookupPort.lookupCalls).toContain(sealBarcode)
    const detail = IntakeSessionDetailSchema.parse(
      await (await app.request(`/api/addons/order-intake/sessions/${session.id}`)).json(),
    )
    expect(detail.lines[0]?.webSuggestion?.barcode).toBe(sealBarcode)
    expect(detail.lines[0]?.webSuggestion?.averagePriceCop).toBe(2300)
  })

  it('updates Borrador de Producto to EAN_SELLO and triggers web_enrich querying EAN_SELLO (not EAN_CAJA) when EAN_SELLO does not exist in Alegra', async () => {
    const boxBarcode = '7702057090400'
    const sealBarcode = '7702057010400'
    const { app, worker, lookupPort } = setupHarness({
      alegraItems: [],
      suggestions: {
        [boxBarcode]: makeSuggestion({
          barcode: boxBarcode,
          title: 'Noraver Gripa Display x 12 Sobres',
          presentation: 'Display x 12 Sobres',
          averagePriceCop: 26000,
          detectedPackHint: {
            isPack: true,
            suggestedUnitsPerPack: 12,
            matchedPhrase: 'Display x 12 Sobres',
            rawTitle: 'Noraver Gripa Display x 12 Sobres',
          },
        }),
        [sealBarcode]: makeSuggestion({
          barcode: sealBarcode,
          title: 'Noraver Gripa Sobre Individual',
          presentation: 'Sobre x 1 unidad',
          description: 'Alivio de síntomas de gripa',
          averagePriceCop: 2400,
          minPriceCop: 2200,
          maxPriceCop: 2600,
        }),
      },
    })

    const session = await createSession(app, { label: 'Borrador Sello Nuevo' })

    // Scan 2 boxes
    const scan1 = ScanBarcodeResponseSchema.parse(
      await (
        await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ barcode: boxBarcode }),
        })
      ).json(),
    )
    await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: boxBarcode }),
    })
    await worker.waitForIdle()
    expect(lookupPort.lookupCalls).toEqual([boxBarcode])

    // Link box -> new sealBarcode not in Alegra
    const linkRes = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/lines/${scan1.line.id}/link-pack`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetBarcode: sealBarcode,
          unitsPerPack: 12,
          label: 'Display x 12 sobres',
        }),
      },
    )
    expect(linkRes.status).toBe(200)
    const linked = LinkPackagingRuleResponseSchema.parse(await linkRes.json())
    expect(linked.line.barcode).toBe(sealBarcode)
    expect(linked.line.origin).toBe('local_draft')
    expect(linked.line.scannedQuantity).toBe(24)
    expect(linked.line.packScanCount).toBe(2)
    expect(linked.line.webEnrichStatus).toBe('pending')
    expect(linked.line.detectedPackHint).toBeNull()

    await worker.waitForIdle()

    // Worker queried sealBarcode (NOT boxBarcode again!)
    expect(lookupPort.lookupCalls).toEqual([boxBarcode, sealBarcode])

    const detail = IntakeSessionDetailSchema.parse(
      await (await app.request(`/api/addons/order-intake/sessions/${session.id}`)).json(),
    )
    const updatedLine = detail.lines[0]!
    expect(updatedLine.barcode).toBe(sealBarcode)
    expect(updatedLine.webEnrichStatus).toBe('ready')
    expect(updatedLine.webSuggestion?.barcode).toBe(sealBarcode)
    // Auto-filled box title/price were replaced with the seal's real title & price!
    expect(updatedLine.draftName).toBe('Noraver Gripa Sobre Individual')
    expect(updatedLine.draftPresentation).toBe('Sobre x 1 unidad')
    expect(updatedLine.draftSalePrice).toBe(2400)
  })

  it('protects lines with syncedQuantity > 0 from changing targetBarcode or reducing below syncedQuantity', async () => {
    const { app, worker } = setupHarness({
      alegraItems: [SEAL_IN_ALEGRA],
    })

    // Configure defaults so we can sync a batch first
    await app.request('/api/settings/defaults', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        defaultWarehouseId: '1',
        defaultPriceListId: '1',
        taxZeroId: '1',
        taxFiveId: null,
        taxNineteenId: '3',
        metadataSimilarityThreshold: 0.45,
      }),
    })

    const session = await createSession(app, { label: 'Protección Sincronizada' })
    const scanned = ScanBarcodeResponseSchema.parse(
      await (
        await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ barcode: SEAL_IN_ALEGRA.reference! }),
        })
      ).json(),
    )
    await worker.waitForIdle()

    // Sync 1 unit to Alegra (syncedQuantity becomes 1)
    const syncRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    expect(syncRes.status).toBe(200)

    // Changing targetBarcode to a different code on a synced line MUST return 409 CONFLICT
    const changeTargetRes = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/lines/${scanned.line.id}/link-pack`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetBarcode: '7709999888777',
          unitsPerPack: 10,
        }),
      },
    )
    expect(changeTargetRes.status).toBe(409)
    expect(ApiErrorResponseSchema.parse(await changeTargetRes.json()).error.code).toBe('CONFLICT')

    // Linking same barcode with unitsPerPack >= syncedQuantity IS allowed safely (1 * 10 = 10 >= 1)
    const sameTargetRes = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/lines/${scanned.line.id}/link-pack`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          unitsPerPack: 10,
          label: 'Caja x 10',
        }),
      },
    )
    expect(sameTargetRes.status).toBe(200)
    const linked = LinkPackagingRuleResponseSchema.parse(await sameTargetRes.json())
    expect(linked.line.scannedQuantity).toBe(10)
    expect(linked.line.syncedQuantity).toBe(1)
  })
})
