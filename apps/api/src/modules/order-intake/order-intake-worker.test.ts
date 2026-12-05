import { afterEach, describe, expect, it } from 'vitest'
import {
  ApiErrorResponseSchema,
  IntakeLineSchema,
  IntakeSessionDetailSchema,
  OrderIntakeSseEventSchema,
  ScanBarcodeResponseSchema,
  type AlegraItem,
  type OrderIntakeSseEvent,
} from '@surto/shared'
import { createAppRuntime, type AppRuntime } from '../../app.js'
import { loadEnv } from '../../config/env.js'
import { AlegraUpstreamError } from '../../core/alegra/alegra.port.js'
import { FakeAlegraAdapter } from '../../core/alegra/fake-alegra.adapter.js'
import { createDatabase, type DatabaseClient } from '../../db/client.js'

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const SAMPLE_ALEGRA_ITEM: AlegraItem = {
  id: '0196b4d2-7a80-7b1a-9f3c-444444444444',
  name: 'Acetaminofén 500mg Caja x 10',
  reference: ' 7702057011234 ',
  description: 'Analgésico y antipirético OTC',
  status: 'active',
  price: [
    { idPriceList: '1', name: 'General', price: 8500 },
    { idPriceList: '2', name: 'Mayorista', price: 7800 },
  ],
  tax: [{ id: '3', name: 'IVA 19%', percentage: 19 }],
  inventory: {
    unit: 'unit',
    unitCost: 5200,
    availableQuantity: 24,
    warehouses: [{ id: '1', name: 'Bodega Principal', availableQuantity: 24 }],
  },
}

const INACTIVE_ALEGRA_ITEM: AlegraItem = {
  id: '905',
  name: 'Alcohol Antiséptico Descontinuado',
  reference: '7702057099999',
  description: null,
  status: 'inactive',
  price: [{ idPriceList: '1', name: 'General', price: 4500 }],
  tax: [{ id: '1', name: 'Exento (0%)', percentage: 0 }],
  inventory: {
    unit: 'unit',
    unitCost: 2600,
    availableQuantity: 0,
    warehouses: [],
  },
}

const PARTIAL_ONLY_ALEGRA_ITEM: AlegraItem = {
  id: '906',
  name: 'Referencia Más Larga',
  reference: '770205701234599',
  description: null,
  status: 'active',
  price: [{ idPriceList: '1', name: 'General', price: 12000 }],
  tax: [],
  inventory: {
    unit: 'unit',
    unitCost: 8000,
    availableQuantity: 5,
    warehouses: [],
  },
}

describe('Seam 1 — Async Alegra Worker & Live SSE (/api/addons/order-intake)', () => {
  const resources: Array<{ runtime?: AppRuntime; dbClient: DatabaseClient }> = []

  afterEach(async () => {
    while (resources.length > 0) {
      const resource = resources.pop()
      if (resource?.runtime) {
        await resource.runtime.worker.stop()
      }
      resource?.dbClient.close()
    }
  })

  function setupRuntime(options: {
    alegraPort?: FakeAlegraAdapter
    autoStartWorker?: boolean
    dbClient?: DatabaseClient
  } = {}) {
    const dbClient = options.dbClient ?? createDatabase(':memory:')
    const env = loadEnv({ NODE_ENV: 'test', DATABASE_PATH: ':memory:' })
    const alegraPort =
      options.alegraPort ??
      new FakeAlegraAdapter({
        items: [SAMPLE_ALEGRA_ITEM, INACTIVE_ALEGRA_ITEM, PARTIAL_ONLY_ALEGRA_ITEM],
      })
    const runtime = createAppRuntime({
      dbClient,
      env,
      alegraPort,
      autoStartWorker: options.autoStartWorker,
    })
    resources.push({ runtime, dbClient })
    return { ...runtime, dbClient, alegraPort }
  }

  async function createSession(app: AppRuntime['app'], label = 'Pedido San Miguel') {
    const res = await app.request('/api/addons/order-intake/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label }),
    })
    expect(res.status).toBe(201)
    return IntakeSessionDetailSchema.parse(await res.json())
  }

  it('returns immediately on scan with pending status and asynchronously classifies exact Alegra matches, inactive items, and partial-only misses as Borrador de Producto', async () => {
    const gate = createDeferred<void>()
    const alegraPort = new FakeAlegraAdapter({
      items: [SAMPLE_ALEGRA_ITEM, INACTIVE_ALEGRA_ITEM, PARTIAL_ONLY_ALEGRA_ITEM],
      onFindItemByReference: async () => {
        await gate.promise
      },
    })
    const { app, worker } = setupRuntime({ alegraPort })
    const session = await createSession(app)

    // Scan returns immediately while Alegra lookup is still blocked by the gate
    const scanExactRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '  7702057011234  ' }),
    })
    expect(scanExactRes.status).toBe(200)
    const exactScan = ScanBarcodeResponseSchema.parse(await scanExactRes.json())
    expect(exactScan.isNew).toBe(true)
    expect(exactScan.line.alegraLookupStatus).toBe('pending')

    // Scan inactive item and a code that only partially matches PARTIAL_ONLY_ALEGRA_ITEM
    await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7702057099999' }),
    })
    await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7702057012345' }),
    })

    // Unblock Alegra lookups and wait deterministically for worker idle
    gate.resolve()
    await worker.waitForIdle()

    expect(alegraPort.lookupCalls).toEqual([
      '7702057011234',
      '7702057099999',
      '7702057012345',
    ])

    const detailRes = await app.request(`/api/addons/order-intake/sessions/${session.id}`)
    expect(detailRes.status).toBe(200)
    const detail = IntakeSessionDetailSchema.parse(await detailRes.json())

    const exactLine = detail.lines.find((line) => line.barcode === '7702057011234')
    expect(exactLine).toBeDefined()
    expect(exactLine?.origin).toBe('alegra_existing')
    expect(exactLine?.alegraItemId).toBe('0196b4d2-7a80-7b1a-9f3c-444444444444')
    expect(exactLine?.alegraLookupStatus).toBe('ready')
    expect(exactLine?.alegraLookupError).toBeNull()
    expect(exactLine?.draftUnitCost).toBe(5200)
    expect(exactLine?.draftTaxId).toBe('3')
    expect(exactLine?.taxSource).toBe('alegra')
    expect(exactLine?.alegraSnapshot).toEqual({
      name: 'Acetaminofén 500mg Caja x 10',
      description: 'Analgésico y antipirético OTC',
      price: [
        { idPriceList: '1', name: 'General', price: 8500 },
        { idPriceList: '2', name: 'Mayorista', price: 7800 },
      ],
      unitCost: 5200,
      taxes: [{ id: '3', name: 'IVA 19%', percentage: 19 }],
      status: 'active',
      warehouses: [{ id: '1', name: 'Bodega Principal', availableQuantity: 24 }],
      availableQuantity: 24,
    })

    const inactiveLine = detail.lines.find((line) => line.barcode === '7702057099999')
    expect(inactiveLine?.origin).toBe('alegra_existing')
    expect(inactiveLine?.alegraItemId).toBe('905')
    expect(inactiveLine?.alegraLookupStatus).toBe('ready')
    expect(inactiveLine?.alegraSnapshot?.status).toBe('inactive')

    const partialMissLine = detail.lines.find((line) => line.barcode === '7702057012345')
    expect(partialMissLine?.origin).toBe('local_draft')
    expect(partialMissLine?.alegraItemId).toBeNull()
    expect(partialMissLine?.alegraLookupStatus).toBe('no_match')
    expect(partialMissLine?.alegraSnapshot).toBeNull()
  })

  it('consolidates scannedQuantity atomically during in-flight Alegra lookup without triggering a second lookup or overwriting quantity', async () => {
    const lookupStarted = createDeferred<void>()
    const lookupRelease = createDeferred<void>()
    const alegraPort = new FakeAlegraAdapter({
      items: [SAMPLE_ALEGRA_ITEM],
      onFindItemByReference: async () => {
        lookupStarted.resolve()
        await lookupRelease.promise
      },
    })

    const { app, worker } = setupRuntime({ alegraPort })
    const session = await createSession(app, 'Concurrencia en vuelo')

    // First scan creates the line and starts the background Alegra lookup
    const firstScanRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7702057011234' }),
    })
    const firstScan = ScanBarcodeResponseSchema.parse(await firstScanRes.json())
    expect(firstScan.isNew).toBe(true)
    expect(firstScan.line.scannedQuantity).toBe(1)

    // Ensure the worker is actively inside alegraPort.findItemByReference
    await lookupStarted.promise

    // Fire 4 concurrent re-scans of the SAME barcode while the lookup is in-flight
    const repeatResponses = await Promise.all(
      Array.from({ length: 4 }, () =>
        app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ barcode: '7702057011234' }),
        }),
      ),
    )

    for (const res of repeatResponses) {
      expect(res.status).toBe(200)
      const parsed = ScanBarcodeResponseSchema.parse(await res.json())
      expect(parsed.isNew).toBe(false)
    }

    // Release the in-flight lookup and wait for the worker to finish
    lookupRelease.resolve()
    await worker.waitForIdle()

    // Worker must have queried Alegra ONLY ONCE and preserved scannedQuantity === 5
    expect(alegraPort.lookupCalls).toEqual(['7702057011234'])

    const detailAfterLookup = IntakeSessionDetailSchema.parse(
      await (await app.request(`/api/addons/order-intake/sessions/${session.id}`)).json(),
    )
    expect(detailAfterLookup.lines).toHaveLength(1)
    expect(detailAfterLookup.lines[0]?.scannedQuantity).toBe(5)
    expect(detailAfterLookup.lines[0]?.origin).toBe('alegra_existing')
    expect(detailAfterLookup.lines[0]?.alegraItemId).toBe(SAMPLE_ALEGRA_ITEM.id)
    expect(detailAfterLookup.lines[0]?.alegraLookupStatus).toBe('ready')

    // Re-scanning again after lookup completes increments quantity without querying Alegra again
    const laterScanRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7702057011234' }),
    })
    const laterScan = ScanBarcodeResponseSchema.parse(await laterScanRes.json())
    expect(laterScan.isNew).toBe(false)
    expect(laterScan.line.scannedQuantity).toBe(6)
    await worker.waitForIdle()

    expect(alegraPort.lookupCalls).toEqual(['7702057011234'])
  })

  it('marks alegraLookupStatus as error on network failure and recovers cleanly via POST /lines/:lineId/retry-lookup', async () => {
    const alegraPort = new FakeAlegraAdapter({
      items: [SAMPLE_ALEGRA_ITEM],
      failWith: new AlegraUpstreamError(503, 'No se pudo establecer conexión de red con Alegra'),
    })
    const { app, worker } = setupRuntime({ alegraPort })
    const session = await createSession(app, 'Recuperación de error')

    const scanRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7702057011234' }),
    })
    const { line } = ScanBarcodeResponseSchema.parse(await scanRes.json())
    await worker.waitForIdle()

    const errorDetail = IntakeSessionDetailSchema.parse(
      await (await app.request(`/api/addons/order-intake/sessions/${session.id}`)).json(),
    )
    expect(errorDetail.lines[0]?.alegraLookupStatus).toBe('error')
    expect(errorDetail.lines[0]?.alegraLookupError).toContain('conexión de red con Alegra')

    // Alegra recovers; operator triggers on-demand retry
    alegraPort.failWith = null

    const retryRes = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/lines/${line.id}/retry-lookup`,
      { method: 'POST' },
    )
    expect(retryRes.status).toBe(200)
    const retriedLine = IntakeLineSchema.parse(await retryRes.json())
    expect(retriedLine.alegraLookupStatus).toBe('pending')
    expect(retriedLine.alegraLookupError).toBeNull()

    await worker.waitForIdle()

    const recoveredDetail = IntakeSessionDetailSchema.parse(
      await (await app.request(`/api/addons/order-intake/sessions/${session.id}`)).json(),
    )
    expect(recoveredDetail.lines[0]?.origin).toBe('alegra_existing')
    expect(recoveredDetail.lines[0]?.alegraItemId).toBe(SAMPLE_ALEGRA_ITEM.id)
    expect(recoveredDetail.lines[0]?.alegraLookupStatus).toBe('ready')
    expect(recoveredDetail.lines[0]?.alegraLookupError).toBeNull()
    expect(recoveredDetail.lines[0]?.alegraSnapshot?.name).toBe('Acetaminofén 500mg Caja x 10')

    // Retrying an unknown line returns 404
    const missingLineRes = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/lines/non-existent/retry-lookup`,
      { method: 'POST' },
    )
    expect(missingLineRes.status).toBe(404)
    expect(ApiErrorResponseSchema.parse(await missingLineRes.json()).error.code).toBe('NOT_FOUND')

    // Retrying on a completed session returns 409 CONFLICT
    await app.request(`/api/addons/order-intake/sessions/${session.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'completed' }),
    })
    const completedRetryRes = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/lines/${line.id}/retry-lookup`,
      { method: 'POST' },
    )
    expect(completedRetryRes.status).toBe(409)
    expect(ApiErrorResponseSchema.parse(await completedRetryRes.json()).error.code).toBe('CONFLICT')
  })

  it('automatically recovers pending and interrupted running jobs for open sessions upon backend restart', async () => {
    const dbClient = createDatabase(':memory:')
    const env = loadEnv({ NODE_ENV: 'test', DATABASE_PATH: ':memory:' })

    // Boot instance #1 with worker paused so scanned jobs stay queued in SQLite
    const runtime1 = createAppRuntime({
      dbClient,
      env,
      alegraPort: new FakeAlegraAdapter({ items: [SAMPLE_ALEGRA_ITEM] }),
      autoStartWorker: false,
    })

    const openSession = await createSession(runtime1.app, 'Sesión abierta antes de reinicio')
    const closedSession = await createSession(runtime1.app, 'Sesión cerrada antes de reinicio')

    await runtime1.app.request(`/api/addons/order-intake/sessions/${openSession.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7702057011234' }),
    })
    await runtime1.app.request(`/api/addons/order-intake/sessions/${openSession.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7709999888877' }),
    })
    await runtime1.app.request(`/api/addons/order-intake/sessions/${closedSession.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7702057011234' }),
    })
    await runtime1.app.request(`/api/addons/order-intake/sessions/${closedSession.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'completed' }),
    })

    // Simulate one job interrupted mid-flight ('running') when backend crashed
    dbClient.sqlite
      .prepare(
        `UPDATE background_jobs SET status = 'running' WHERE session_id = ? AND barcode = ?`,
      )
      .run(openSession.id, '7702057011234')

    await runtime1.worker.stop()

    // Boot brand-new backend instance #2 on the SAME SQLite database
    const alegraPort2 = new FakeAlegraAdapter({ items: [SAMPLE_ALEGRA_ITEM] })
    const runtime2 = createAppRuntime({
      dbClient,
      env,
      alegraPort: alegraPort2,
      autoStartWorker: true,
    })
    resources.push({ runtime: runtime2, dbClient })

    await runtime2.worker.waitForIdle()

    // Both jobs from the open session were recovered automatically
    const openDetail = IntakeSessionDetailSchema.parse(
      await (
        await runtime2.app.request(`/api/addons/order-intake/sessions/${openSession.id}`)
      ).json(),
    )
    const recoveredExisting = openDetail.lines.find((l) => l.barcode === '7702057011234')
    const recoveredDraft = openDetail.lines.find((l) => l.barcode === '7709999888877')
    expect(recoveredExisting?.origin).toBe('alegra_existing')
    expect(recoveredExisting?.alegraLookupStatus).toBe('ready')
    expect(recoveredDraft?.origin).toBe('local_draft')
    expect(recoveredDraft?.alegraLookupStatus).toBe('no_match')

    // Closed session's job was NOT processed while completed
    const closedDetailBeforeReopen = IntakeSessionDetailSchema.parse(
      await (
        await runtime2.app.request(`/api/addons/order-intake/sessions/${closedSession.id}`)
      ).json(),
    )
    expect(closedDetailBeforeReopen.lines[0]?.alegraLookupStatus).toBe('pending')

    // Reopening the closed session immediately resumes its pending lookup
    await runtime2.app.request(`/api/addons/order-intake/sessions/${closedSession.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'open' }),
    })
    await runtime2.worker.waitForIdle()

    const closedDetailAfterReopen = IntakeSessionDetailSchema.parse(
      await (
        await runtime2.app.request(`/api/addons/order-intake/sessions/${closedSession.id}`)
      ).json(),
    )
    expect(closedDetailAfterReopen.lines[0]?.origin).toBe('alegra_existing')
    expect(closedDetailAfterReopen.lines[0]?.alegraLookupStatus).toBe('ready')
  })

  it('streams initial connected event and live line_updated SSE events for a session and cleans up on disconnect', async () => {
    const { app, eventBus } = setupRuntime()
    const session = await createSession(app, 'Stream SSE en vivo')

    // Unknown session returns 404
    const missingRes = await app.request('/api/addons/order-intake/sessions/non-existent/events')
    expect(missingRes.status).toBe(404)

    const abortController = new AbortController()
    const sseRes = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/events`,
      { signal: abortController.signal },
    )
    expect(sseRes.status).toBe(200)
    expect(sseRes.headers.get('content-type')).toContain('text/event-stream')
    expect(sseRes.body).not.toBeNull()

    const reader = sseRes.body!.getReader()
    const decoder = new TextDecoder()
    let buffer = ''

    const readNextSseEvent = async (): Promise<OrderIntakeSseEvent> => {
      while (true) {
        const separatorIdx = buffer.indexOf('\n\n')
        if (separatorIdx !== -1) {
          const frame = buffer.slice(0, separatorIdx)
          buffer = buffer.slice(separatorIdx + 2)
          const dataLines = frame
            .split('\n')
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5).trim())
          if (dataLines.length > 0) {
            return OrderIntakeSseEventSchema.parse(JSON.parse(dataLines.join('\n')))
          }
        }
        const chunk = await reader.read()
        if (chunk.done) {
          throw new Error('SSE stream ended unexpectedly before receiving event')
        }
        buffer += decoder.decode(chunk.value, { stream: true })
      }
    }

    // 1. Initial connected event
    const connectedEvent = await readNextSseEvent()
    expect(connectedEvent.type).toBe('connected')
    expect(connectedEvent.sessionId).toBe(session.id)
    expect(eventBus.listenerCount(session.id)).toBe(1)

    // 2. Scan barcode -> background worker completes -> live line_updated arrives via SSE
    const scanRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7702057011234' }),
    })
    expect(scanRes.status).toBe(200)

    const lineEvent = await readNextSseEvent()
    expect(lineEvent.type).toBe('line_updated')
    if (lineEvent.type === 'line_updated') {
      expect(lineEvent.sessionId).toBe(session.id)
      expect(lineEvent.line.barcode).toBe('7702057011234')
      expect(lineEvent.line.origin).toBe('alegra_existing')
      expect(lineEvent.line.alegraLookupStatus).toBe('ready')
      expect(lineEvent.line.alegraItemId).toBe(SAMPLE_ALEGRA_ITEM.id)
      expect(lineEvent.line.alegraSnapshot?.name).toBe('Acetaminofén 500mg Caja x 10')
    }

    // 3. Disconnect cleans up subscription cleanly
    abortController.abort()
    await reader.cancel()
    expect(eventBus.listenerCount(session.id)).toBe(0)
  })
})
