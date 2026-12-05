import { afterEach, describe, expect, it } from 'vitest'
import {
  ApiErrorResponseSchema,
  IntakeSessionDetailSchema,
  ScanBarcodeResponseSchema,
  SyncBatchSchema,
  type AlegraItem,
  type OrderIntakeSseEvent,
} from '@surto/shared'
import { createAppRuntime, type AppRuntime } from '../../app.js'
import { loadEnv } from '../../config/env.js'
import { FakeAiAdapter } from '../../core/ai/fake-ai.adapter.js'
import { AlegraTimeoutError, AlegraUpstreamError } from '../../core/alegra/alegra.port.js'
import { FakeAlegraAdapter } from '../../core/alegra/fake-alegra.adapter.js'
import { FakeProductLookupAdapter } from '../../core/lookup/fake-lookup.adapter.js'
import { createDatabase, type DatabaseClient } from '../../db/client.js'

interface TestHarness {
  runtime: AppRuntime
  dbClient: DatabaseClient
  alegraPort: FakeAlegraAdapter
}

function createHarness(items: AlegraItem[] = []): TestHarness {
  const dbClient = createDatabase(':memory:')
  const env = loadEnv({
    NODE_ENV: 'test',
    DATABASE_PATH: ':memory:',
    ALEGRA_DEFAULT_WAREHOUSE_ID: '1',
    ALEGRA_DEFAULT_PRICE_LIST_ID: '1',
  })
  const alegraPort = new FakeAlegraAdapter({ items })
  const runtime = createAppRuntime({
    dbClient,
    env,
    alegraPort,
  })
  return { runtime, dbClient, alegraPort }
}

describe('Seam 1 — Lote de Sincronización (/api/addons/order-intake/sessions/:id/sync)', () => {
  const harnesses: TestHarness[] = []

  afterEach(async () => {
    while (harnesses.length > 0) {
      const h = harnesses.pop()!
      await h.runtime.worker.stop()
      h.dbClient.close()
    }
  })

  it('performs zero writes during scanning, then executes a full Lote de Sincronización: creates drafts, updates ONLY approved existing items preserving untouched price lists, and emits ONE consolidated inventory adjustment with valid unitCost', async () => {
    const existingApproved: AlegraItem = {
      id: '0196b4d2-7a80-7b1a-9f3c-111111111111',
      name: 'Acetaminofén Genérico',
      reference: '7701111111111',
      description: 'Descripción vieja',
      status: 'active',
      price: [
        { idPriceList: '1', name: 'General', price: 8000 },
        { idPriceList: '2', name: 'Mayorista', price: 7200 },
      ],
      tax: [{ id: '3', name: 'IVA 19%', percentage: 19 }],
      inventory: {
        unit: 'unit',
        unitCost: 4800,
        availableQuantity: 10,
        warehouses: [{ id: '1', name: 'Principal', availableQuantity: 10 }],
      },
    }

    const existingStockOnly: AlegraItem = {
      id: '202',
      name: 'Alcohol Antiséptico 350ml',
      reference: '7702222222222',
      description: 'Uso externo',
      status: 'active',
      price: [{ idPriceList: '1', name: 'General', price: 5500 }],
      tax: [{ id: '1', name: 'Exento (0%)', percentage: 0 }],
      inventory: {
        unit: 'unit',
        unitCost: 3100,
        availableQuantity: 4,
        warehouses: [{ id: '1', name: 'Principal', availableQuantity: 4 }],
      },
    }

    const harness = createHarness([existingApproved, existingStockOnly])
    harnesses.push(harness)
    const { app, worker, eventBus } = harness.runtime

    // Create open session
    const sessionRes = await app.request('/api/addons/order-intake/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'Pedido Copidrogas #1', mode: 'auto' }),
    })
    const session = IntakeSessionDetailSchema.parse(await sessionRes.json())

    // Capture live SSE events emitted on eventBus
    const sseEvents: OrderIntakeSseEvent[] = []
    const unsubscribe = eventBus.subscribe(session.id, (ev) => sseEvents.push(ev))

    // Scan 3 barcodes: 1 new draft (qty 3), 1 existing with approved changes (qty 2), 1 existing stock-only (qty 5)
    const scanDraftRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7703333333333' }),
    })
    const draftLine = ScanBarcodeResponseSchema.parse(await scanDraftRes.json()).line

    const scanApprovedRes = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/scan`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ barcode: '7701111111111' }),
      },
    )
    const approvedLine = ScanBarcodeResponseSchema.parse(await scanApprovedRes.json()).line

    const scanStockOnlyRes = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/scan`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ barcode: '7702222222222' }),
      },
    )
    const stockOnlyLine = ScanBarcodeResponseSchema.parse(await scanStockOnlyRes.json()).line

    await worker.waitForIdle()

    // Guarantee ZERO write calls happened to Alegra during scanning
    expect(harness.alegraPort.createdInputs).toHaveLength(0)
    expect(harness.alegraPort.updatedInputs).toHaveLength(0)
    expect(harness.alegraPort.adjustments).toHaveLength(0)

    // Complete draft metadata & quantities, and approve update on existingApproved
    await app.request(`/api/addons/order-intake/sessions/${session.id}/lines/${draftLine.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scannedQuantity: 3,
        draftName: 'Ibuprofeno 400mg Caja x 10',
        draftDescription: 'Analgésico y antiinflamatorio',
        draftSalePrice: 9500,
        draftUnitCost: 5200,
        draftTaxId: '3',
        taxSource: 'manual',
      }),
    })

    await app.request(
      `/api/addons/order-intake/sessions/${session.id}/lines/${approvedLine.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scannedQuantity: 2,
          draftName: 'Acetaminofén 500mg Caja x 10',
          draftDescription: 'Analgésico actualizado',
          draftSalePrice: 8900,
          approvedChanges: true,
        }),
      },
    )

    await app.request(
      `/api/addons/order-intake/sessions/${session.id}/lines/${stockOnlyLine.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scannedQuantity: 5,
          // Note: user did not approve metadata edits and did not override unitCost
          draftName: 'Nombre ignorado sin aprobar',
          approvedChanges: false,
        }),
      },
    )

    // Execute full Lote de Sincronización
    const syncRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    expect(syncRes.status).toBe(200)
    const batch = SyncBatchSchema.parse(await syncRes.json())

    expect(batch.status).toBe('completed')
    expect(batch.alegraAdjustmentId).toBeTruthy()
    expect(batch.summary).toEqual({
      createdCount: 1,
      updatedCount: 1,
      adjustedCount: 2,
      failedCount: 0,
      ambiguousCount: 0,
      totalItems: 4,
    })

    // 1. Draft creation payload verified
    expect(harness.alegraPort.createdInputs).toHaveLength(1)
    expect(harness.alegraPort.createdInputs[0]).toEqual({
      name: 'Ibuprofeno 400mg Caja x 10',
      reference: '7703333333333',
      description: 'Analgésico y antiinflamatorio',
      type: 'product',
      price: [{ idPriceList: '1', price: 9500 }],
      tax: [{ id: '3' }],
      inventory: {
        unit: 'unit',
        unitCost: 5200,
        warehouse: [{ id: '1', initialQuantity: 3 }],
      },
    })

    // 2. ONLY the approved existing item was updated, preserving price list '2' (Mayorista: 7200)
    expect(harness.alegraPort.updatedInputs).toHaveLength(1)
    expect(harness.alegraPort.updatedInputs[0]).toEqual({
      id: existingApproved.id,
      input: {
        name: 'Acetaminofén 500mg Caja x 10',
        description: 'Analgésico actualizado',
        price: [
          { idPriceList: '1', price: 8900 },
          { idPriceList: '2', price: 7200 },
        ],
      },
    })

    // 3. ONE consolidated inventory adjustment containing ONLY the 2 existing items (not the newly created draft!)
    expect(harness.alegraPort.adjustments).toHaveLength(1)
    const adjustment = harness.alegraPort.adjustments[0]!
    expect(adjustment.date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(adjustment.warehouse).toEqual({ id: '1' })
    expect(adjustment.observations).toContain('Pedido Copidrogas #1')
    expect(adjustment.items).toHaveLength(2)
    expect(adjustment.items).toEqual(
      expect.arrayContaining([
        { id: existingApproved.id, type: 'in', quantity: 2, unitCost: 4800 },
        { id: existingStockOnly.id, type: 'in', quantity: 5, unitCost: 3100 },
      ]),
    )

    // 4. Session detail reflects synced quantities, new origin, cleared approvedChanges, and persisted syncBatches
    const detailRes = await app.request(`/api/addons/order-intake/sessions/${session.id}`)
    const detail = IntakeSessionDetailSchema.parse(await detailRes.json())
    expect(detail.syncBatches).toHaveLength(1)
    expect(detail.syncBatches[0]?.id).toBe(batch.id)

    const syncedDraft = detail.lines.find((l) => l.id === draftLine.id)!
    expect(syncedDraft.origin).toBe('alegra_existing')
    expect(syncedDraft.alegraItemId).toBeTruthy()
    expect(syncedDraft.syncedQuantity).toBe(3)
    expect(syncedDraft.syncStatus).toBe('synced')

    const syncedApproved = detail.lines.find((l) => l.id === approvedLine.id)!
    expect(syncedApproved.syncedQuantity).toBe(2)
    expect(syncedApproved.approvedChanges).toBe(false)
    expect(syncedApproved.alegraSnapshot?.name).toBe('Acetaminofén 500mg Caja x 10')

    const syncedStockOnly = detail.lines.find((l) => l.id === stockOnlyLine.id)!
    expect(syncedStockOnly.syncedQuantity).toBe(5)
    expect(syncedStockOnly.syncStatus).toBe('synced')

    // 5. SSE emitted sync_progress events
    const progressEvents = sseEvents.filter((e) => e.type === 'sync_progress')
    expect(progressEvents.length).toBeGreaterThanOrEqual(2)
    expect(progressEvents[progressEvents.length - 1]).toMatchObject({
      type: 'sync_progress',
      batchId: batch.id,
      status: 'completed',
    })

    unsubscribe()
  })

  it('blocks updating an inactive Producto de Alegra until confirmReactivateLineIds is provided, then sends status=active preserving other price lists', async () => {
    const inactiveItem: AlegraItem = {
      id: '303',
      name: 'Vitamina C Descontinuada',
      reference: '7704444444444',
      description: 'Versión anterior',
      status: 'inactive',
      price: [
        { idPriceList: '1', name: 'General', price: 11000 },
        { idPriceList: '2', name: 'Mayorista', price: 9900 },
      ],
      tax: [{ id: '3', name: 'IVA 19%', percentage: 19 }],
      inventory: {
        unit: 'unit',
        unitCost: 6000,
        availableQuantity: 0,
        warehouses: [{ id: '1', name: 'Principal', availableQuantity: 0 }],
      },
    }

    const harness = createHarness([inactiveItem])
    harnesses.push(harness)
    const { app, worker } = harness.runtime

    const sessionRes = await app.request('/api/addons/order-intake/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'Ítem Inactivo' }),
    })
    const session = IntakeSessionDetailSchema.parse(await sessionRes.json())

    const scanRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7704444444444' }),
    })
    const line = ScanBarcodeResponseSchema.parse(await scanRes.json()).line
    await worker.waitForIdle()

    await app.request(`/api/addons/order-intake/sessions/${session.id}/lines/${line.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scannedQuantity: 4,
        draftName: 'Vitamina C 1000mg Reactivada',
        draftSalePrice: 12500,
        approvedChanges: true,
      }),
    })

    // Without confirmReactivateLineIds -> 409 INACTIVE_ITEM_REACTIVATION_REQUIRED and ZERO writes
    const blockedRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    expect(blockedRes.status).toBe(409)
    const blockedErr = ApiErrorResponseSchema.parse(await blockedRes.json())
    expect(blockedErr.error.code).toBe('INACTIVE_ITEM_REACTIVATION_REQUIRED')
    expect(harness.alegraPort.updatedInputs).toHaveLength(0)
    expect(harness.alegraPort.adjustments).toHaveLength(0)

    // With explicit confirmation -> sends status: 'active' and preserves price list '2'
    const confirmedRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmReactivateLineIds: [line.id] }),
    })
    expect(confirmedRes.status).toBe(200)
    const batch = SyncBatchSchema.parse(await confirmedRes.json())
    expect(batch.status).toBe('completed')
    expect(harness.alegraPort.updatedInputs).toHaveLength(1)
    expect(harness.alegraPort.updatedInputs[0]).toEqual({
      id: '303',
      input: {
        name: 'Vitamina C 1000mg Reactivada',
        status: 'active',
        price: [
          { idPriceList: '1', price: 12500 },
          { idPriceList: '2', price: 9900 },
        ],
      },
    })
    expect(harness.alegraPort.adjustments).toHaveLength(1)
    expect(harness.alegraPort.adjustments[0]?.items).toEqual([
      { id: '303', type: 'in', quantity: 4, unitCost: 6000 },
    ])
  })

  it('supports partial sync (lineIds), allows drafts with unitCost=0, and subsequent scans + second sync send ONLY the new delta', async () => {
    const existingItem: AlegraItem = {
      id: '404',
      name: 'Gasa Estéril x 5',
      reference: '7705555555555',
      status: 'active',
      price: [{ idPriceList: '1', name: 'General', price: 3500 }],
      tax: [],
      inventory: {
        unit: 'unit',
        unitCost: 1900,
        availableQuantity: 2,
        warehouses: [{ id: '1', name: 'Principal', availableQuantity: 2 }],
      },
    }

    const harness = createHarness([existingItem])
    harnesses.push(harness)
    const { app, worker } = harness.runtime

    const sessionRes = await app.request('/api/addons/order-intake/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'Sincronización Parcial' }),
    })
    const session = IntakeSessionDetailSchema.parse(await sessionRes.json())

    const scan1 = await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7705555555555' }),
    })
    const existingLine = ScanBarcodeResponseSchema.parse(await scan1.json()).line

    const scan2 = await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7706666666666' }),
    })
    const draftLine = ScanBarcodeResponseSchema.parse(await scan2.json()).line
    await worker.waitForIdle()

    await app.request(`/api/addons/order-intake/sessions/${session.id}/lines/${existingLine.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scannedQuantity: 3 }),
    })

    // Sync ONLY existingLine (partial batch)
    const partialRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lineIds: [existingLine.id] }),
    })
    expect(partialRes.status).toBe(200)
    const firstBatch = SyncBatchSchema.parse(await partialRes.json())
    expect(firstBatch.status).toBe('completed')
    expect(harness.alegraPort.createdInputs).toHaveLength(0)
    expect(harness.alegraPort.adjustments).toHaveLength(1)
    expect(harness.alegraPort.adjustments[0]?.items).toEqual([
      { id: '404', type: 'in', quantity: 3, unitCost: 1900 },
    ])

    // Scan existingLine twice more (3 -> 5, delta = 2) and complete draftLine with unitCost = 0
    await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7705555555555' }),
    })
    await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7705555555555' }),
    })
    await app.request(`/api/addons/order-intake/sessions/${session.id}/lines/${draftLine.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scannedQuantity: 4,
        draftName: 'Cuaderno Argollado 100 Hojas',
        draftSalePrice: 7500,
        draftUnitCost: 0,
      }),
    })

    // Second full sync sends ONLY delta=2 for existingLine and creates draftLine with initialQuantity=4
    const secondRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    expect(secondRes.status).toBe(200)
    const secondBatch = SyncBatchSchema.parse(await secondRes.json())
    expect(secondBatch.status).toBe('completed')
    expect(harness.alegraPort.createdInputs).toHaveLength(1)
    expect(harness.alegraPort.createdInputs[0]?.inventory.unitCost).toBe(0)
    expect(harness.alegraPort.createdInputs[0]?.inventory.warehouse).toEqual([
      { id: '1', initialQuantity: 4 },
    ])
    expect(harness.alegraPort.adjustments).toHaveLength(2)
    expect(harness.alegraPort.adjustments[1]?.items).toEqual([
      { id: '404', type: 'in', quantity: 2, unitCost: 1900 },
    ])
  })

  it('persists successful drafts immediately on partial failure and retries ONLY failed lines without duplicating created ones', async () => {
    const harness = createHarness([])
    harnesses.push(harness)
    const { app, worker } = harness.runtime

    const sessionRes = await app.request('/api/addons/order-intake/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'Fallo Parcial' }),
    })
    const session = IntakeSessionDetailSchema.parse(await sessionRes.json())

    const s1 = await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7707777000001' }),
    })
    const lineOk = ScanBarcodeResponseSchema.parse(await s1.json()).line

    const s2 = await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7707777000002' }),
    })
    const lineFail = ScanBarcodeResponseSchema.parse(await s2.json()).line
    await worker.waitForIdle()

    await app.request(`/api/addons/order-intake/sessions/${session.id}/lines/${lineOk.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scannedQuantity: 2,
        draftName: 'Producto Exitoso',
        draftSalePrice: 5000,
        draftUnitCost: 3000,
      }),
    })
    await app.request(`/api/addons/order-intake/sessions/${session.id}/lines/${lineFail.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scannedQuantity: 3,
        draftName: 'Producto Fallido Temporal',
        draftSalePrice: 6000,
        draftUnitCost: 3500,
      }),
    })

    // Fail ONLY the second draft creation deterministically
    let failSecond = true
    harness.alegraPort.onCreateItem = (input) => {
      if (input.reference === '7707777000002' && failSecond) {
        throw new AlegraUpstreamError(500, 'Error temporal al crear ítem en Alegra')
      }
    }

    const syncRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    expect(syncRes.status).toBe(200)
    const batch = SyncBatchSchema.parse(await syncRes.json())
    expect(batch.status).toBe('partial_error')
    expect(batch.summary.createdCount).toBe(1)
    expect(batch.summary.failedCount).toBe(1)

    // Verify first line is already persisted as synced alegra_existing while second line is in error
    const midDetailRes = await app.request(`/api/addons/order-intake/sessions/${session.id}`)
    const midDetail = IntakeSessionDetailSchema.parse(await midDetailRes.json())
    const persistedOk = midDetail.lines.find((l) => l.id === lineOk.id)!
    const persistedFail = midDetail.lines.find((l) => l.id === lineFail.id)!
    expect(persistedOk.origin).toBe('alegra_existing')
    expect(persistedOk.alegraItemId).toBeTruthy()
    expect(persistedOk.syncedQuantity).toBe(2)
    expect(persistedOk.syncStatus).toBe('synced')

    expect(persistedFail.origin).toBe('local_draft')
    expect(persistedFail.syncedQuantity).toBe(0)
    expect(persistedFail.syncStatus).toBe('error')
    expect(persistedFail.syncError).toContain('Error temporal')

    // Now retry the batch after transient issue resolves
    failSecond = false
    const retryRes = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/sync/${batch.id}/retry`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      },
    )
    expect(retryRes.status).toBe(200)
    const retriedBatch = SyncBatchSchema.parse(await retryRes.json())
    expect(retriedBatch.status).toBe('completed')
    expect(retriedBatch.summary.createdCount).toBe(2)
    expect(retriedBatch.summary.failedCount).toBe(0)

    // Total createItem calls across both runs: exactly 2 (never duplicated lineOk!)
    expect(harness.alegraPort.createdInputs).toHaveLength(2)
    expect(harness.alegraPort.createdInputs.map((i) => i.reference)).toEqual([
      '7707777000001',
      '7707777000002',
    ])
  })

  it('checks findItemByReference on retry after ambiguous timeout during draft creation and avoids duplicating an already-created item', async () => {
    const harness = createHarness([])
    harnesses.push(harness)
    const { app, worker } = harness.runtime

    const sessionRes = await app.request('/api/addons/order-intake/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'Timeout Creación' }),
    })
    const session = IntakeSessionDetailSchema.parse(await sessionRes.json())

    const s1 = await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7708888000001' }),
    })
    const lineAlreadyCreated = ScanBarcodeResponseSchema.parse(await s1.json()).line

    const s2 = await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7708888000002' }),
    })
    const lineNotCreated = ScanBarcodeResponseSchema.parse(await s2.json()).line
    await worker.waitForIdle()

    await app.request(
      `/api/addons/order-intake/sessions/${session.id}/lines/${lineAlreadyCreated.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scannedQuantity: 6,
          draftName: 'Crema Hidratante 200ml',
          draftSalePrice: 18500,
          draftUnitCost: 11000,
        }),
      },
    )
    await app.request(`/api/addons/order-intake/sessions/${session.id}/lines/${lineNotCreated.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scannedQuantity: 2,
        draftName: 'Protector Solar FPS 50',
        draftSalePrice: 45000,
        draftUnitCost: 29000,
      }),
    })

    // Simulate ambiguous timeouts on both creates:
    // - 7708888000001 WAS actually saved in Alegra before the response timed out
    // - 7708888000002 was NOT saved in Alegra
    let simulateTimeout = true
    harness.alegraPort.onCreateItem = (input) => {
      if (!simulateTimeout) return
      if (input.reference === '7708888000001') {
        harness.alegraPort.items.set('999', {
          id: '999',
          name: input.name,
          reference: input.reference,
          status: 'active',
          price: input.price,
          tax: [],
          inventory: {
            unit: 'unit',
            unitCost: input.inventory.unitCost,
            availableQuantity: 6,
            warehouses: [{ id: '1', availableQuantity: 6 }],
          },
        })
      }
      throw new AlegraTimeoutError('504 Gateway Timeout')
    }

    const syncRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    expect(syncRes.status).toBe(200)
    const timedOutBatch = SyncBatchSchema.parse(await syncRes.json())
    expect(timedOutBatch.status).toBe('ambiguous_timeout')
    expect(timedOutBatch.summary.ambiguousCount).toBe(2)

    // Retry: must lookup both via findItemByReference, adopt 999 WITHOUT calling createItem, and create ONLY 7708888000002
    simulateTimeout = false
    const lookupCountBeforeRetry = harness.alegraPort.lookupCalls.length

    const retryRes = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/sync/${timedOutBatch.id}/retry`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      },
    )
    expect(retryRes.status).toBe(200)
    const retriedBatch = SyncBatchSchema.parse(await retryRes.json())
    expect(retriedBatch.status).toBe('completed')
    expect(retriedBatch.summary.createdCount).toBe(2)

    // findItemByReference was called for both ambiguous barcodes
    const retryLookups = harness.alegraPort.lookupCalls.slice(lookupCountBeforeRetry)
    expect(retryLookups).toEqual(['7708888000001', '7708888000002'])

    // createItem was ONLY called for 7708888000002 (NOT duplicated for 7708888000001!)
    expect(harness.alegraPort.createdInputs).toHaveLength(1)
    expect(harness.alegraPort.createdInputs[0]?.reference).toBe('7708888000002')

    const detailRes = await app.request(`/api/addons/order-intake/sessions/${session.id}`)
    const detail = IntakeSessionDetailSchema.parse(await detailRes.json())
    const adopted = detail.lines.find((l) => l.id === lineAlreadyCreated.id)!
    expect(adopted.origin).toBe('alegra_existing')
    expect(adopted.alegraItemId).toBe('999')
    expect(adopted.syncedQuantity).toBe(6)
    expect(adopted.syncStatus).toBe('synced')
  })

  it('requires confirmAmbiguousAdjustmentRetry=true before re-sending an inventory adjustment that timed out ambiguously', async () => {
    const existingItem: AlegraItem = {
      id: '505',
      name: 'Loratadina 10mg',
      reference: '7709999000001',
      status: 'active',
      price: [{ idPriceList: '1', name: 'General', price: 4200 }],
      tax: [],
      inventory: {
        unit: 'unit',
        unitCost: 2100,
        availableQuantity: 8,
        warehouses: [{ id: '1', name: 'Principal', availableQuantity: 8 }],
      },
    }

    const harness = createHarness([existingItem])
    harnesses.push(harness)
    const { app, worker } = harness.runtime

    const sessionRes = await app.request('/api/addons/order-intake/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'Timeout Ajuste' }),
    })
    const session = IntakeSessionDetailSchema.parse(await sessionRes.json())

    const scanRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7709999000001' }),
    })
    const line = ScanBarcodeResponseSchema.parse(await scanRes.json()).line
    await worker.waitForIdle()

    await app.request(`/api/addons/order-intake/sessions/${session.id}/lines/${line.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scannedQuantity: 7 }),
    })

    let failAdjustmentTimeout = true
    harness.alegraPort.onCreateInventoryAdjustment = () => {
      if (failAdjustmentTimeout) {
        throw new AlegraTimeoutError('504 Gateway Timeout on adjustment')
      }
    }

    const syncRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    expect(syncRes.status).toBe(200)
    const timedOutBatch = SyncBatchSchema.parse(await syncRes.json())
    expect(timedOutBatch.status).toBe('ambiguous_timeout')
    expect(timedOutBatch.summary.ambiguousCount).toBe(1)
    expect(timedOutBatch.alegraAdjustmentId).toBeNull()

    // Retry WITHOUT confirmation -> 409 AMBIGUOUS_ADJUSTMENT_CONFIRMATION_REQUIRED
    failAdjustmentTimeout = false
    const blockedRetryRes = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/sync/${timedOutBatch.id}/retry`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      },
    )
    expect(blockedRetryRes.status).toBe(409)
    const blockedErr = ApiErrorResponseSchema.parse(await blockedRetryRes.json())
    expect(blockedErr.error.code).toBe('AMBIGUOUS_ADJUSTMENT_CONFIRMATION_REQUIRED')
    expect(harness.alegraPort.adjustments).toHaveLength(0)

    // Retry WITH explicit confirmation -> sends adjustment and completes batch
    const confirmedRetryRes = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/sync/${timedOutBatch.id}/retry`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmAmbiguousAdjustmentRetry: true }),
      },
    )
    expect(confirmedRetryRes.status).toBe(200)
    const completedBatch = SyncBatchSchema.parse(await confirmedRetryRes.json())
    expect(completedBatch.status).toBe('completed')
    expect(completedBatch.alegraAdjustmentId).toBeTruthy()
    expect(harness.alegraPort.adjustments).toHaveLength(1)
    expect(harness.alegraPort.adjustments[0]?.items).toEqual([
      { id: '505', type: 'in', quantity: 7, unitCost: 2100 },
    ])
  })

  it('rejects sync on completed sessions (409) and rejects incomplete drafts missing name or sale price (400)', async () => {
    const harness = createHarness([])
    harnesses.push(harness)
    const { app, worker } = harness.runtime

    const sessionRes = await app.request('/api/addons/order-intake/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'Validaciones' }),
    })
    const session = IntakeSessionDetailSchema.parse(await sessionRes.json())

    await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7700000111222' }),
    })
    await worker.waitForIdle()

    // Draft missing name & sale price -> 400 VALIDATION_ERROR
    const invalidDraftRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    expect(invalidDraftRes.status).toBe(400)
    expect(ApiErrorResponseSchema.parse(await invalidDraftRes.json()).error.code).toBe(
      'VALIDATION_ERROR',
    )

    // Completed session -> 409 CONFLICT
    await app.request(`/api/addons/order-intake/sessions/${session.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'completed' }),
    })
    const closedRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    expect(closedRes.status).toBe(409)
    expect(ApiErrorResponseSchema.parse(await closedRes.json()).error.code).toBe('CONFLICT')
  })

  it('blocks syncing lines whose Alegra lookup failed (alegraLookupStatus=error) so POST /items is never sent for unverified barcodes', async () => {
    const dbClient = createDatabase(':memory:')
    const env = loadEnv({
      NODE_ENV: 'test',
      DATABASE_PATH: ':memory:',
      ALEGRA_DEFAULT_WAREHOUSE_ID: '1',
      ALEGRA_DEFAULT_PRICE_LIST_ID: '1',
    })
    const alegraPort = new FakeAlegraAdapter({ items: [] })
    alegraPort.findItemByReference = async () => {
      throw new AlegraUpstreamError(503, 'Alegra temporalmente no disponible')
    }
    const runtime = createAppRuntime({ dbClient, env, alegraPort })
    const harness: TestHarness = { runtime, dbClient, alegraPort }
    harnesses.push(harness)

    const { app, worker } = runtime
    const sessionRes = await app.request('/api/addons/order-intake/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'Lookup con error' }),
    })
    const session = IntakeSessionDetailSchema.parse(await sessionRes.json())

    const scanRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7709999888777' }),
    })
    const line = ScanBarcodeResponseSchema.parse(await scanRes.json()).line
    await worker.waitForIdle()

    // Even if operator fills draft fields, errored Alegra lookup must block sync
    await app.request(`/api/addons/order-intake/sessions/${session.id}/lines/${line.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draftName: 'Producto No Verificado', draftSalePrice: 12000 }),
    })

    const detail = IntakeSessionDetailSchema.parse(
      await (await app.request(`/api/addons/order-intake/sessions/${session.id}`)).json(),
    )
    expect(detail.lines[0]?.alegraLookupStatus).toBe('error')

    const syncRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    expect(syncRes.status).toBe(409)
    const err = ApiErrorResponseSchema.parse(await syncRes.json())
    expect(err.error.code).toBe('CONFLICT')
    expect(alegraPort.createdInputs).toHaveLength(0)
  })

  it('rejects syncing a Borrador de Producto with unconfirmed AI IVA suggestion until explicitly confirmed', async () => {
    const dbClient = createDatabase(':memory:')
    const env = loadEnv({
      NODE_ENV: 'test',
      DATABASE_PATH: ':memory:',
      ALEGRA_DEFAULT_WAREHOUSE_ID: '1',
      ALEGRA_DEFAULT_PRICE_LIST_ID: '1',
    })
    const alegraPort = new FakeAlegraAdapter({ items: [] })
    const productLookupPort = new FakeProductLookupAdapter({
      suggestions: {
        '7708888111222': {
          barcode: '7708888111222',
          title: 'Vitamina C 500mg Caja x 10',
          presentation: 'Caja x 10',
          description: 'Suplemento',
          imageUrl: null,
          averagePriceCop: 14500,
          minPriceCop: 14000,
          maxPriceCop: 15000,
          sourceCount: 2,
          sources: [],
          provider: 'fake',
          detectedPackHint: null,
          fetchedAt: '2026-12-05T12:00:00.000Z',
        },
      },
    })
    const aiAssistantPort = new FakeAiAdapter({
      provider: 'gemini',
      taxByBarcode: {
        '7708888111222': {
          taxPercent: 0,
          rationale: 'Medicamento excluido de IVA',
          confidence: 'high',
        },
      },
    })
    const runtime = createAppRuntime({
      dbClient,
      env,
      alegraPort,
      productLookupPort,
      aiAssistantPort,
    })
    harnesses.push({ runtime, dbClient, alegraPort })

    const { app, worker } = runtime

    await app.request('/api/settings/defaults', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        defaultWarehouseId: '1',
        defaultPriceListId: '1',
        taxZeroId: '1',
        taxFiveId: '2',
        taxNineteenId: '3',
        metadataSimilarityThreshold: 0.45,
      }),
    })

    const sessionRes = await app.request('/api/addons/order-intake/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'IVA IA sin confirmar' }),
    })
    const session = IntakeSessionDetailSchema.parse(await sessionRes.json())

    const scanRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7708888111222' }),
    })
    const line = ScanBarcodeResponseSchema.parse(await scanRes.json()).line
    await worker.waitForIdle()

    // Attempt to sync BEFORE confirming AI IVA -> blocked with 400 VALIDATION_ERROR
    const blockedRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    expect(blockedRes.status).toBe(400)
    const blockedErr = ApiErrorResponseSchema.parse(await blockedRes.json())
    expect(blockedErr.error.code).toBe('VALIDATION_ERROR')
    expect(blockedErr.error.message).toContain('Confirma el IVA sugerido por IA antes de sincronizar')
    expect(alegraPort.createdInputs).toHaveLength(0)

    // Confirm AI IVA -> sync now succeeds
    await app.request(`/api/addons/order-intake/sessions/${session.id}/lines/${line.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmAiTaxSuggestion: true }),
    })

    const okRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    expect(okRes.status).toBe(200)
    const batch = SyncBatchSchema.parse(await okRes.json())
    expect(batch.status).toBe('completed')
    expect(alegraPort.createdInputs).toHaveLength(1)
    expect(alegraPort.createdInputs[0]?.tax).toEqual([{ id: '1' }])
  })
})
