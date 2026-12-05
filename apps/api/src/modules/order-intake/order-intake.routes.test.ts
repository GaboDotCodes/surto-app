import { afterEach, describe, expect, it } from 'vitest'
import {
  ApiErrorResponseSchema,
  DeleteIntakeLineResponseSchema,
  IntakeLineSchema,
  IntakeSessionDetailSchema,
  IntakeSessionListResponseSchema,
  IntakeSessionSummarySchema,
  ScanBarcodeResponseSchema,
} from '@surto/shared'
import { createApp } from '../../app.js'
import { loadEnv } from '../../config/env.js'
import { createDatabase, type DatabaseClient } from '../../db/client.js'

function createTestContext() {
  const dbClient = createDatabase(':memory:')
  const env = loadEnv({ NODE_ENV: 'test', DATABASE_PATH: ':memory:' })
  const app = createApp({ dbClient, env })
  return { app, dbClient }
}

describe('Seam 1 — Order Intake HTTP API (/api/addons/order-intake)', () => {
  const openClients: DatabaseClient[] = []

  afterEach(() => {
    while (openClients.length > 0) {
      openClients.pop()?.close()
    }
  })

  it('creates, lists, retrieves, updates, finalizes (completed), and reopens Sesiones de Ingreso', async () => {
    const { app, dbClient } = createTestContext()
    openClients.push(dbClient)

    const initialListRes = await app.request('/api/addons/order-intake/sessions')
    expect(initialListRes.status).toBe(200)
    const initialList = IntakeSessionListResponseSchema.parse(await initialListRes.json())
    expect(initialList.sessions).toEqual([])

    const firstCreateRes = await app.request('/api/addons/order-intake/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: '  Pedido Copidrogas Lunes  ' }),
    })
    expect(firstCreateRes.status).toBe(201)
    const firstSession = IntakeSessionDetailSchema.parse(await firstCreateRes.json())
    expect(firstSession.label).toBe('Pedido Copidrogas Lunes')
    expect(firstSession.status).toBe('open')
    expect(firstSession.mode).toBe('assisted')
    expect(firstSession.enrichExistingEnabled).toBe(false)
    expect(firstSession.lineCount).toBe(0)
    expect(firstSession.totalUnits).toBe(0)
    expect(firstSession.lines).toEqual([])

    const secondCreateRes = await app.request('/api/addons/order-intake/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    expect(secondCreateRes.status).toBe(201)
    const secondSession = IntakeSessionDetailSchema.parse(await secondCreateRes.json())
    expect(secondSession.label).toBeNull()

    const listRes = await app.request('/api/addons/order-intake/sessions')
    expect(listRes.status).toBe(200)
    const list = IntakeSessionListResponseSchema.parse(await listRes.json())
    expect(list.sessions).toHaveLength(2)
    expect(list.sessions[0]?.id).toBe(secondSession.id)
    expect(list.sessions[1]?.id).toBe(firstSession.id)

    // Hot-swap mode & toggle enrichExistingEnabled
    const patchModeRes = await app.request(
      `/api/addons/order-intake/sessions/${firstSession.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'auto',
          enrichExistingEnabled: true,
          label: 'Pedido Copidrogas Urgente',
        }),
      },
    )
    expect(patchModeRes.status).toBe(200)
    const patched = IntakeSessionSummarySchema.parse(await patchModeRes.json())
    expect(patched.mode).toBe('auto')
    expect(patched.enrichExistingEnabled).toBe(true)
    expect(patched.label).toBe('Pedido Copidrogas Urgente')

    // Finalize session -> completed
    const finalizeRes = await app.request(
      `/api/addons/order-intake/sessions/${firstSession.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'completed' }),
      },
    )
    expect(finalizeRes.status).toBe(200)
    const completed = IntakeSessionSummarySchema.parse(await finalizeRes.json())
    expect(completed.status).toBe('completed')

    // Reopen session -> open
    const reopenRes = await app.request(
      `/api/addons/order-intake/sessions/${firstSession.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'open' }),
      },
    )
    expect(reopenRes.status).toBe(200)
    const reopened = IntakeSessionSummarySchema.parse(await reopenRes.json())
    expect(reopened.status).toBe('open')

    // Detail endpoint returns session + lines
    const detailRes = await app.request(`/api/addons/order-intake/sessions/${firstSession.id}`)
    expect(detailRes.status).toBe(200)
    const detail = IntakeSessionDetailSchema.parse(await detailRes.json())
    expect(detail.id).toBe(firstSession.id)
    expect(detail.mode).toBe('auto')
    expect(detail.status).toBe('open')

    // Unknown session returns 404
    const missingRes = await app.request('/api/addons/order-intake/sessions/non-existent')
    expect(missingRes.status).toBe(404)
    const missingBody = ApiErrorResponseSchema.parse(await missingRes.json())
    expect(missingBody.error.code).toBe('NOT_FOUND')
  })

  it('handles 20 rapid scans atomically without loss, trims barcodes, and deduplicates repeated scans', async () => {
    const { app, dbClient } = createTestContext()
    openClients.push(dbClient)

    const createRes = await app.request('/api/addons/order-intake/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'Ráfaga de prueba' }),
    })
    const session = IntakeSessionDetailSchema.parse(await createRes.json())

    // 20 rapid scans: 10 unique barcodes, some repeated multiple times with surrounding whitespace
    const scanBurst = [
      ' 7700000000001 ',
      '7700000000002',
      '7700000000001',
      '7700000000003',
      '7700000000002',
      '7700000000004',
      '7700000000001',
      '7700000000005',
      '7700000000006',
      '7700000000002',
      '7700000000007',
      '7700000000008',
      '7700000000009',
      '7700000000010',
      '7700000000001',
      '7700000000005',
      '7700000000003',
      '7700000000004',
      '7700000000001',
      '7700000000002',
    ]

    const responses = await Promise.all(
      scanBurst.map((barcode) =>
        app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ barcode }),
        }),
      ),
    )

    const parsedScans = await Promise.all(
      responses.map(async (res) => {
        expect(res.status).toBe(200)
        return ScanBarcodeResponseSchema.parse(await res.json())
      }),
    )

    // Exactly 10 new lines should have been flagged isNew: true, and 10 repeats as isNew: false
    expect(parsedScans.filter((item) => item.isNew)).toHaveLength(10)
    expect(parsedScans.filter((item) => !item.isNew)).toHaveLength(10)

    const detailRes = await app.request(`/api/addons/order-intake/sessions/${session.id}`)
    const detail = IntakeSessionDetailSchema.parse(await detailRes.json())
    expect(detail.lineCount).toBe(10)
    expect(detail.totalUnits).toBe(20)
    expect(detail.lines).toHaveLength(10)

    const qtyByBarcode = new Map(detail.lines.map((line) => [line.barcode, line.scannedQuantity]))
    expect(qtyByBarcode.get('7700000000001')).toBe(5)
    expect(qtyByBarcode.get('7700000000002')).toBe(4)
    expect(qtyByBarcode.get('7700000000003')).toBe(2)
    expect(qtyByBarcode.get('7700000000004')).toBe(2)
    expect(qtyByBarcode.get('7700000000005')).toBe(2)
    expect(qtyByBarcode.get('7700000000010')).toBe(1)

    // Blank barcode rejected with 400 VALIDATION_ERROR
    const blankRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '   ' }),
    })
    expect(blankRes.status).toBe(400)
    expect(ApiErrorResponseSchema.parse(await blankRes.json()).error.code).toBe('VALIDATION_ERROR')
  })

  it('rejects scanning into a completed Sesión de Ingreso with 409 CONFLICT until reopened', async () => {
    const { app, dbClient } = createTestContext()
    openClients.push(dbClient)

    const createRes = await app.request('/api/addons/order-intake/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'Solo lectura' }),
    })
    const session = IntakeSessionDetailSchema.parse(await createRes.json())

    await app.request(`/api/addons/order-intake/sessions/${session.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'completed' }),
    })

    const blockedRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7701234567890' }),
    })
    expect(blockedRes.status).toBe(409)
    expect(ApiErrorResponseSchema.parse(await blockedRes.json()).error.code).toBe('CONFLICT')

    // Reopening allows scanning again
    await app.request(`/api/addons/order-intake/sessions/${session.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'open' }),
    })

    const allowedRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7701234567890' }),
    })
    expect(allowedRes.status).toBe(200)
    const scanned = ScanBarcodeResponseSchema.parse(await allowedRes.json())
    expect(scanned.isNew).toBe(true)
    expect(scanned.line.scannedQuantity).toBe(1)
  })

  it('allows manual quantity and draft edits and deletion when syncedQuantity === 0, and enforces readonly on completed sessions', async () => {
    const { app, dbClient } = createTestContext()
    openClients.push(dbClient)

    const sessionRes = await app.request('/api/addons/order-intake/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'Edición manual' }),
    })
    const session = IntakeSessionDetailSchema.parse(await sessionRes.json())

    const scanRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7709999000001' }),
    })
    const { line } = ScanBarcodeResponseSchema.parse(await scanRes.json())

    const patchRes = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/lines/${line.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scannedQuantity: 12,
          draftName: 'Acetaminofén 500mg',
          draftPresentation: 'Caja x 10 tabletas',
          draftDescription: 'Analgésico y antipirético',
          draftSalePrice: 6500,
          draftUnitCost: 4200,
          draftTaxId: '3',
          taxSource: 'manual',
          approvedChanges: true,
        }),
      },
    )
    expect(patchRes.status).toBe(200)
    const updatedLine = IntakeLineSchema.parse(await patchRes.json())
    expect(updatedLine.scannedQuantity).toBe(12)
    expect(updatedLine.draftName).toBe('Acetaminofén 500mg')
    expect(updatedLine.draftPresentation).toBe('Caja x 10 tabletas')
    expect(updatedLine.draftDescription).toBe('Analgésico y antipirético')
    expect(updatedLine.draftSalePrice).toBe(6500)
    expect(updatedLine.draftUnitCost).toBe(4200)
    expect(updatedLine.draftTaxId).toBe('3')
    expect(updatedLine.taxSource).toBe('manual')
    expect(updatedLine.approvedChanges).toBe(true)

    // Completed session rejects both PATCH and DELETE
    await app.request(`/api/addons/order-intake/sessions/${session.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'completed' }),
    })

    const blockedPatch = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/lines/${line.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scannedQuantity: 15 }),
      },
    )
    expect(blockedPatch.status).toBe(409)

    const blockedDelete = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/lines/${line.id}`,
      { method: 'DELETE' },
    )
    expect(blockedDelete.status).toBe(409)

    // Reopen and delete line with syncedQuantity === 0
    await app.request(`/api/addons/order-intake/sessions/${session.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'open' }),
    })

    const deleteRes = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/lines/${line.id}`,
      { method: 'DELETE' },
    )
    expect(deleteRes.status).toBe(200)
    expect(DeleteIntakeLineResponseSchema.parse(await deleteRes.json())).toEqual({
      deletedId: line.id,
    })

    const detailRes = await app.request(`/api/addons/order-intake/sessions/${session.id}`)
    const detail = IntakeSessionDetailSchema.parse(await detailRes.json())
    expect(detail.lines).toEqual([])
    expect(detail.lineCount).toBe(0)
    expect(detail.totalUnits).toBe(0)
  })

  it('rejects reducing scannedQuantity below syncedQuantity and deleting partially synced lines with 409 CONFLICT', async () => {
    const { app, dbClient } = createTestContext()
    openClients.push(dbClient)

    const sessionRes = await app.request('/api/addons/order-intake/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'Parcialmente sincronizada' }),
    })
    const session = IntakeSessionDetailSchema.parse(await sessionRes.json())

    const scanRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7708888000001' }),
    })
    const { line } = ScanBarcodeResponseSchema.parse(await scanRes.json())

    // Simulate a line that already has 4 units synced to Alegra and 5 scanned
    dbClient.sqlite
      .prepare(
        `UPDATE intake_lines SET scanned_quantity = 5, synced_quantity = 4, sync_status = 'partial' WHERE id = ?`,
      )
      .run(line.id)

    // Reducing to 3 (< syncedQuantity 4) must be rejected
    const belowRes = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/lines/${line.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scannedQuantity: 3 }),
      },
    )
    expect(belowRes.status).toBe(409)
    expect(ApiErrorResponseSchema.parse(await belowRes.json()).error.code).toBe('CONFLICT')

    // Setting scannedQuantity equal to syncedQuantity (4) or higher (6) is allowed
    const equalRes = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/lines/${line.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scannedQuantity: 4 }),
      },
    )
    expect(equalRes.status).toBe(200)
    expect(IntakeLineSchema.parse(await equalRes.json()).scannedQuantity).toBe(4)

    // Deleting a line with syncedQuantity > 0 must be rejected
    const deleteBlockedRes = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/lines/${line.id}`,
      { method: 'DELETE' },
    )
    expect(deleteBlockedRes.status).toBe(409)
    expect(ApiErrorResponseSchema.parse(await deleteBlockedRes.json()).error.code).toBe('CONFLICT')
  })
})
