import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import {
  SyncBatchItemSchema,
  SyncBatchSchema,
  type AlegraCreateItemInput,
  type AlegraInventoryAdjustmentInput,
  type AlegraUpdateItemInput,
  type ExecuteSyncBatchInput,
  type IntakeLine,
  type RetrySyncBatchInput,
  type SyncBatch,
  type SyncBatchItem,
  type SyncBatchStatus,
} from '@surto/shared'
import { isAlegraTimeoutError, type AlegraPort } from '../../core/alegra/alegra.port.js'
import type { SessionEventBus } from '../../core/events/session-event-bus.js'
import { ApiError } from '../../core/http/error-handler.js'
import type { DatabaseClient } from '../../db/client.js'
import {
  intakeLines,
  intakeSessions,
  packagingRules,
  syncBatches,
  syncBatchItems,
} from '../../db/schema.js'
import type { SettingsService } from '../settings/settings.service.js'
import { toAlegraSnapshot } from './alegra-snapshot.js'
import { mapIntakeLineRow } from './order-intake.repository.js'
import { loadPackagingRuleById, loadPackagingRulesMap } from './packaging-rules.service.js'

export interface SyncBatchServiceDeps {
  dbClient: DatabaseClient
  alegraPort: AlegraPort
  settingsService: SettingsService
  eventBus: SessionEventBus
}

export interface SyncBatchService {
  executeSyncBatch: (sessionId: string, input: ExecuteSyncBatchInput) => Promise<SyncBatch>
  retrySyncBatch: (
    sessionId: string,
    batchId: string,
    input: RetrySyncBatchInput,
  ) => Promise<SyncBatch>
  listSessionSyncBatches: (sessionId: string) => SyncBatch[]
}

function toSafeErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim().slice(0, 240)
  }
  return fallback
}

function computeLineSyncStatus(scannedQuantity: number, syncedQuantity: number) {
  if (syncedQuantity <= 0) return 'pending' as const
  if (scannedQuantity > syncedQuantity) return 'partial' as const
  return 'synced' as const
}

export function mapSyncBatchItemRow(row: typeof syncBatchItems.$inferSelect): SyncBatchItem {
  return SyncBatchItemSchema.parse({
    id: row.id,
    batchId: row.batchId,
    lineId: row.lineId,
    barcode: row.barcode,
    action: row.action,
    status: row.status,
    alegraItemId: row.alegraItemId,
    quantityDelta: row.quantityDelta,
    unitCost: row.unitCost,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  })
}

export function mapSyncBatchRow(
  batchRow: typeof syncBatches.$inferSelect,
  itemRows: Array<typeof syncBatchItems.$inferSelect>,
): SyncBatch {
  const items = itemRows.map(mapSyncBatchItemRow)
  const summary = {
    createdCount: items.filter((i) => i.action === 'create_item' && i.status === 'completed')
      .length,
    updatedCount: items.filter((i) => i.action === 'update_item' && i.status === 'completed')
      .length,
    adjustedCount: items.filter((i) => i.action === 'adjust_inventory' && i.status === 'completed')
      .length,
    failedCount: items.filter((i) => i.status === 'failed').length,
    ambiguousCount: items.filter((i) => i.status === 'ambiguous_timeout').length,
    totalItems: items.length,
  }

  return SyncBatchSchema.parse({
    id: batchRow.id,
    sessionId: batchRow.sessionId,
    status: batchRow.status,
    alegraAdjustmentId: batchRow.alegraAdjustmentId,
    summary,
    items,
    createdAt: batchRow.createdAt,
    updatedAt: batchRow.updatedAt,
  })
}

export function listSyncBatchesForSession(
  dbClient: DatabaseClient,
  sessionId: string,
): SyncBatch[] {
  const { db } = dbClient
  const batches = db
    .select()
    .from(syncBatches)
    .where(eq(syncBatches.sessionId, sessionId))
    .orderBy(desc(syncBatches.createdAt), desc(sql`${syncBatches}.rowid`))
    .all()

  if (batches.length === 0) return []

  const batchIds = batches.map((b) => b.id)
  const allItems = db
    .select()
    .from(syncBatchItems)
    .where(inArray(syncBatchItems.batchId, batchIds))
    .orderBy(asc(syncBatchItems.createdAt), asc(sql`${syncBatchItems}.rowid`))
    .all()

  const itemsByBatch = new Map<string, Array<typeof syncBatchItems.$inferSelect>>()
  for (const item of allItems) {
    const list = itemsByBatch.get(item.batchId)
    if (list) {
      list.push(item)
    } else {
      itemsByBatch.set(item.batchId, [item])
    }
  }

  return batches.map((batch) => mapSyncBatchRow(batch, itemsByBatch.get(batch.id) ?? []))
}

function buildDescriptionForCreate(line: IntakeLine): string | undefined {
  const descText = line.draftDescription?.trim()
  if (descText) return descText.slice(0, 500)
  const presText = line.draftPresentation?.trim()
  if (presText) return presText.slice(0, 500)
  return undefined
}

function buildCreateItemPayload(
  line: IntakeLine,
  defaultWarehouseId: string,
  defaultPriceListId: string,
  initialQuantity: number,
): AlegraCreateItemInput {
  const description = buildDescriptionForCreate(line)
  return {
    name: line.draftName!.trim().slice(0, 150),
    reference: line.barcode.trim(),
    ...(description ? { description } : {}),
    type: 'product',
    price: [{ idPriceList: defaultPriceListId, price: line.draftSalePrice! }],
    ...(line.draftTaxId ? { tax: [{ id: line.draftTaxId }] } : {}),
    inventory: {
      unit: 'unit',
      unitCost: line.draftUnitCost ?? 0,
      warehouse: [{ id: defaultWarehouseId, initialQuantity }],
    },
  }
}

function buildUpdateItemPayload(
  line: IntakeLine,
  defaultPriceListId: string,
  reactivate: boolean,
): AlegraUpdateItemInput {
  const payload: AlegraUpdateItemInput = {}

  if (line.draftName && line.draftName.trim().length > 0) {
    payload.name = line.draftName.trim().slice(0, 150)
  }

  if (line.draftDescription !== null) {
    payload.description = line.draftDescription.trim().slice(0, 500)
  }

  if (line.draftSalePrice !== null) {
    const existingPrices = line.alegraSnapshot?.price ?? []
    let replacedDefault = false
    const mergedPrices = existingPrices.map((entry) => {
      if (entry.idPriceList === defaultPriceListId) {
        replacedDefault = true
        return { idPriceList: defaultPriceListId, price: line.draftSalePrice! }
      }
      return { idPriceList: entry.idPriceList, price: entry.price }
    })
    if (!replacedDefault) {
      mergedPrices.unshift({ idPriceList: defaultPriceListId, price: line.draftSalePrice })
    }
    payload.price = mergedPrices
  }

  if (line.draftTaxId !== null && line.alegraSnapshot?.taxes[0]?.id !== line.draftTaxId) {
    payload.tax = [{ id: line.draftTaxId }]
  }

  if (reactivate) {
    payload.status = 'active'
  }

  if (
    payload.name === undefined &&
    payload.description === undefined &&
    payload.price === undefined &&
    payload.tax === undefined &&
    payload.status === undefined &&
    line.alegraSnapshot?.name
  ) {
    payload.name = line.alegraSnapshot.name
  }

  return payload
}

function resolveExistingUnitCost(line: IntakeLine): number {
  if (line.draftUnitCost !== null && Number.isFinite(line.draftUnitCost)) {
    return line.draftUnitCost
  }
  if (line.alegraSnapshot?.unitCost !== null && line.alegraSnapshot?.unitCost !== undefined) {
    return line.alegraSnapshot.unitCost
  }
  return 0
}

function buildAdjustmentObservations(session: { id: string; label: string | null }): string {
  const label = session.label?.trim() || 'Sin nombre'
  const shortId = session.id.slice(0, 8)
  return `Surto - Sesión ${label} (${shortId})`.slice(0, 500)
}

function deriveBatchStatus(items: Array<{ status: string }>): SyncBatchStatus {
  if (items.some((item) => item.status === 'ambiguous_timeout')) {
    return 'ambiguous_timeout'
  }
  if (items.some((item) => item.status === 'failed' || item.status === 'pending')) {
    return 'partial_error'
  }
  return 'completed'
}

export function createSyncBatchService({
  dbClient,
  alegraPort,
  settingsService,
  eventBus,
}: SyncBatchServiceDeps): SyncBatchService {
  const { db } = dbClient

  const loadBatch = (sessionId: string, batchId: string): SyncBatch | null => {
    const batchRow = db
      .select()
      .from(syncBatches)
      .where(and(eq(syncBatches.id, batchId), eq(syncBatches.sessionId, sessionId)))
      .get()
    if (!batchRow) return null

    const itemRows = db
      .select()
      .from(syncBatchItems)
      .where(eq(syncBatchItems.batchId, batchId))
      .orderBy(asc(syncBatchItems.createdAt), asc(sql`${syncBatchItems}.rowid`))
      .all()

    return mapSyncBatchRow(batchRow, itemRows)
  }

  const getOpenSessionOrThrow = (sessionId: string) => {
    const session = db
      .select()
      .from(intakeSessions)
      .where(eq(intakeSessions.id, sessionId))
      .get()
    if (!session) {
      throw new ApiError(404, 'NOT_FOUND', 'Sesión de Ingreso no encontrada')
    }
    if (session.status === 'completed') {
      throw new ApiError(
        409,
        'CONFLICT',
        'La Sesión de Ingreso está finalizada en modo solo lectura; reábrela para ejecutar un Lote de Sincronización',
      )
    }
    return session
  }

  const readLine = (sessionId: string, lineId: string): IntakeLine | null => {
    const row = db
      .select()
      .from(intakeLines)
      .where(and(eq(intakeLines.id, lineId), eq(intakeLines.sessionId, sessionId)))
      .get()
    return row ? mapIntakeLineRow(row, loadPackagingRuleById(db, row.packagingRuleId)) : null
  }

  const emitProgress = (
    sessionId: string,
    batchId: string,
    status: SyncBatchStatus,
    completedCount: number,
    totalCount: number,
    message: string | null,
  ) => {
    eventBus.publish(sessionId, {
      type: 'sync_progress',
      sessionId,
      batchId,
      status,
      completedCount,
      totalCount,
      message,
      timestamp: new Date().toISOString(),
    })
  }

  const emitLineUpdated = (sessionId: string, line: IntakeLine) => {
    eventBus.publish(sessionId, {
      type: 'line_updated',
      sessionId,
      line,
      timestamp: new Date().toISOString(),
    })
  }

  const runBatchItems = async (params: {
    session: { id: string; label: string | null }
    batchId: string
    itemsToRun: SyncBatchItem[]
    totalItemsInBatch: number
    alreadyCompletedCount: number
    confirmReactivateSet: Set<string>
    defaultWarehouseId: string
    defaultPriceListId: string
  }): Promise<SyncBatch> => {
    const {
      session,
      batchId,
      itemsToRun,
      totalItemsInBatch,
      confirmReactivateSet,
      defaultWarehouseId,
      defaultPriceListId,
    } = params

    let completedCount = params.alreadyCompletedCount
    const failedLineIdsInRun = new Set<string>()

    const createItems = itemsToRun.filter((i) => i.action === 'create_item')
    const updateItems = itemsToRun.filter((i) => i.action === 'update_item')
    const adjustItems = itemsToRun.filter((i) => i.action === 'adjust_inventory')

    // STEP A — Incremental Draft Creation
    for (const item of createItems) {
      const currentLine = readLine(session.id, item.lineId)
      if (!currentLine) {
        const now = new Date().toISOString()
        db.update(syncBatchItems)
          .set({
            status: 'failed',
            errorMessage: 'La Línea de Ingreso ya no existe en la sesión',
            updatedAt: now,
          })
          .where(eq(syncBatchItems.id, item.id))
          .run()
        continue
      }

      // If previous attempt was ambiguous_timeout, verify Alegra FIRST before creating to avoid duplicates
      if (item.status === 'ambiguous_timeout') {
        try {
          const alreadyCreated = await alegraPort.findItemByReference(currentLine.barcode)
          if (alreadyCreated) {
            const now = new Date().toISOString()
            const snapshot = toAlegraSnapshot(alreadyCreated)
            const adoptedSyncedQty = Math.min(
              currentLine.scannedQuantity,
              item.quantityDelta > 0 ? item.quantityDelta : currentLine.scannedQuantity,
            )

            let updatedLine!: IntakeLine
            db.transaction((tx) => {
              const latestRow = tx
                .select()
                .from(intakeLines)
                .where(eq(intakeLines.id, currentLine.id))
                .get()!
              const nextSyncStatus = computeLineSyncStatus(
                latestRow.scannedQuantity,
                adoptedSyncedQty,
              )

              const savedRow = tx
                .update(intakeLines)
                .set({
                  origin: 'alegra_existing',
                  alegraItemId: alreadyCreated.id,
                  alegraLookupStatus: 'ready',
                  alegraLookupError: null,
                  alegraSnapshotJson: JSON.stringify(snapshot),
                  syncedQuantity: adoptedSyncedQty,
                  syncStatus: nextSyncStatus,
                  syncError: null,
                  approvedChanges: false,
                  updatedAt: now,
                })
                .where(eq(intakeLines.id, currentLine.id))
                .returning()
                .get()

              updatedLine = mapIntakeLineRow(
                savedRow,
                loadPackagingRuleById(tx, savedRow.packagingRuleId),
              )

              tx.update(syncBatchItems)
                .set({
                  status: 'completed',
                  alegraItemId: alreadyCreated.id,
                  quantityDelta: adoptedSyncedQty,
                  errorMessage: null,
                  updatedAt: now,
                })
                .where(eq(syncBatchItems.id, item.id))
                .run()
            })

            completedCount += 1
            emitLineUpdated(session.id, updatedLine)
            emitProgress(
              session.id,
              batchId,
              'in_progress',
              completedCount,
              totalItemsInBatch,
              `Producto ${currentLine.barcode} verificado en Alegra sin duplicar`,
            )
            continue
          }
        } catch (verifyErr) {
          const now = new Date().toISOString()
          const isTimeout = isAlegraTimeoutError(verifyErr)
          const msg = toSafeErrorMessage(
            verifyErr,
            'No se pudo verificar si el Borrador de Producto ya existe en Alegra',
          )
          let updatedLine!: IntakeLine
          db.transaction((tx) => {
            const savedRow = tx
              .update(intakeLines)
              .set({
                syncStatus: 'error',
                syncError: msg,
                updatedAt: now,
              })
              .where(eq(intakeLines.id, currentLine.id))
              .returning()
              .get()
            updatedLine = mapIntakeLineRow(
              savedRow,
              loadPackagingRuleById(tx, savedRow.packagingRuleId),
            )

            tx.update(syncBatchItems)
              .set({
                status: isTimeout ? 'ambiguous_timeout' : 'failed',
                errorMessage: msg,
                updatedAt: now,
              })
              .where(eq(syncBatchItems.id, item.id))
              .run()
          })
          failedLineIdsInRun.add(currentLine.id)
          emitLineUpdated(session.id, updatedLine)
          emitProgress(
            session.id,
            batchId,
            'in_progress',
            completedCount,
            totalItemsInBatch,
            msg,
          )
          continue
        }
      }

      if (!currentLine.draftName?.trim() || currentLine.draftSalePrice === null) {
        const now = new Date().toISOString()
        const msg =
          'El Borrador de Producto requiere nombre y precio de venta (>= 0) antes de crearse en Alegra'
        db.transaction((tx) => {
          tx.update(intakeLines)
            .set({ syncStatus: 'error', syncError: msg, updatedAt: now })
            .where(eq(intakeLines.id, currentLine.id))
            .run()
          tx.update(syncBatchItems)
            .set({ status: 'failed', errorMessage: msg, updatedAt: now })
            .where(eq(syncBatchItems.id, item.id))
            .run()
        })
        failedLineIdsInRun.add(currentLine.id)
        continue
      }

      if (
        currentLine.taxSource === 'ai_suggested' &&
        currentLine.aiTaxSuggestion?.confirmed !== true
      ) {
        const now = new Date().toISOString()
        const msg = 'Confirma el IVA sugerido por IA antes de sincronizar'
        db.transaction((tx) => {
          tx.update(intakeLines)
            .set({ syncStatus: 'error', syncError: msg, updatedAt: now })
            .where(eq(intakeLines.id, currentLine.id))
            .run()
          tx.update(syncBatchItems)
            .set({ status: 'failed', errorMessage: msg, updatedAt: now })
            .where(eq(syncBatchItems.id, item.id))
            .run()
        })
        failedLineIdsInRun.add(currentLine.id)
        continue
      }

      const initialQty = currentLine.scannedQuantity
      const unitCost = currentLine.draftUnitCost ?? 0
      const payload = buildCreateItemPayload(
        currentLine,
        defaultWarehouseId,
        defaultPriceListId,
        initialQty,
      )

      // Persist the exact quantityDelta/unitCost about to be sent
      db.update(syncBatchItems)
        .set({
          quantityDelta: initialQty,
          unitCost,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(syncBatchItems.id, item.id))
        .run()

      try {
        const created = await alegraPort.createItem(payload)
        const now = new Date().toISOString()
        const snapshot = toAlegraSnapshot(created)

        let updatedLine!: IntakeLine
        db.transaction((tx) => {
          const latestRow = tx
            .select()
            .from(intakeLines)
            .where(eq(intakeLines.id, currentLine.id))
            .get()!
          const nextSyncStatus = computeLineSyncStatus(latestRow.scannedQuantity, initialQty)

          const savedRow = tx
            .update(intakeLines)
            .set({
              origin: 'alegra_existing',
              alegraItemId: created.id,
              alegraLookupStatus: 'ready',
              alegraLookupError: null,
              alegraSnapshotJson: JSON.stringify(snapshot),
              syncedQuantity: initialQty,
              syncStatus: nextSyncStatus,
              syncError: null,
              approvedChanges: false,
              updatedAt: now,
            })
            .where(eq(intakeLines.id, currentLine.id))
            .returning()
            .get()

              if (savedRow.packagingRuleId) {
                tx.update(packagingRules)
                  .set({ alegraItemId: created.id, updatedAt: now })
                  .where(eq(packagingRules.id, savedRow.packagingRuleId))
                  .run()
              }

              updatedLine = mapIntakeLineRow(
                savedRow,
                loadPackagingRuleById(tx, savedRow.packagingRuleId),
              )

              tx.update(syncBatchItems)
                .set({
                  status: 'completed',
                  alegraItemId: created.id,
                  quantityDelta: initialQty,
              unitCost,
              errorMessage: null,
              updatedAt: now,
            })
            .where(eq(syncBatchItems.id, item.id))
            .run()
        })

        completedCount += 1
        emitLineUpdated(session.id, updatedLine)
        emitProgress(
          session.id,
          batchId,
          'in_progress',
          completedCount,
          totalItemsInBatch,
          `Borrador de Producto creado en Alegra: ${created.name}`,
        )
      } catch (err) {
        const now = new Date().toISOString()
        const isTimeout = isAlegraTimeoutError(err)
        const msg = isTimeout
          ? 'Tiempo de espera agotado al crear el Borrador de Producto en Alegra. Al reintentar se verificará primero si ya existe para evitar duplicados.'
          : toSafeErrorMessage(err, 'No se pudo crear el Borrador de Producto en Alegra')

        let updatedLine!: IntakeLine
        db.transaction((tx) => {
          const savedRow = tx
            .update(intakeLines)
            .set({
              syncStatus: 'error',
              syncError: msg,
              updatedAt: now,
            })
            .where(eq(intakeLines.id, currentLine.id))
            .returning()
            .get()
          updatedLine = mapIntakeLineRow(
            savedRow,
            loadPackagingRuleById(tx, savedRow.packagingRuleId),
          )

          tx.update(syncBatchItems)
            .set({
              status: isTimeout ? 'ambiguous_timeout' : 'failed',
              errorMessage: msg,
              updatedAt: now,
            })
            .where(eq(syncBatchItems.id, item.id))
            .run()
        })

        failedLineIdsInRun.add(currentLine.id)
        emitLineUpdated(session.id, updatedLine)
        emitProgress(session.id, batchId, 'in_progress', completedCount, totalItemsInBatch, msg)
      }
    }

    // STEP B — Conditional Update of Existing Items (only when approvedChanges === true)
    for (const item of updateItems) {
      const currentLine = readLine(session.id, item.lineId)
      if (!currentLine || !currentLine.alegraItemId) {
        const now = new Date().toISOString()
        db.update(syncBatchItems)
          .set({
            status: 'failed',
            errorMessage: 'La Línea de Ingreso no tiene un Producto de Alegra asociado',
            updatedAt: now,
          })
          .where(eq(syncBatchItems.id, item.id))
          .run()
        continue
      }

      const reactivate =
        currentLine.alegraSnapshot?.status === 'inactive' &&
        confirmReactivateSet.has(currentLine.id)
      const updatePayload = buildUpdateItemPayload(currentLine, defaultPriceListId, reactivate)

      try {
        const updatedItem = await alegraPort.updateItem(currentLine.alegraItemId, updatePayload)
        const now = new Date().toISOString()
        const snapshot = toAlegraSnapshot(updatedItem)

        let updatedLine!: IntakeLine
        db.transaction((tx) => {
          const latestRow = tx
            .select()
            .from(intakeLines)
            .where(eq(intakeLines.id, currentLine.id))
            .get()!
          const nextSyncStatus = computeLineSyncStatus(
            latestRow.scannedQuantity,
            latestRow.syncedQuantity,
          )

          const savedRow = tx
            .update(intakeLines)
            .set({
              approvedChanges: false,
              alegraSnapshotJson: JSON.stringify(snapshot),
              syncStatus: nextSyncStatus,
              syncError: null,
              updatedAt: now,
            })
            .where(eq(intakeLines.id, currentLine.id))
            .returning()
            .get()

          updatedLine = mapIntakeLineRow(
            savedRow,
            loadPackagingRuleById(tx, savedRow.packagingRuleId),
          )

          tx.update(syncBatchItems)
            .set({
              status: 'completed',
              alegraItemId: updatedItem.id,
              errorMessage: null,
              updatedAt: now,
            })
            .where(eq(syncBatchItems.id, item.id))
            .run()
        })

        completedCount += 1
        emitLineUpdated(session.id, updatedLine)
        emitProgress(
          session.id,
          batchId,
          'in_progress',
          completedCount,
          totalItemsInBatch,
          `Producto de Alegra actualizado: ${updatedItem.name}`,
        )
      } catch (err) {
        const now = new Date().toISOString()
        const isTimeout = isAlegraTimeoutError(err)
        const msg = isTimeout
          ? 'Tiempo de espera agotado al actualizar el Producto de Alegra.'
          : toSafeErrorMessage(err, 'No se pudo actualizar el Producto de Alegra')

        let updatedLine!: IntakeLine
        db.transaction((tx) => {
          const savedRow = tx
            .update(intakeLines)
            .set({
              syncStatus: 'error',
              syncError: msg,
              updatedAt: now,
            })
            .where(eq(intakeLines.id, currentLine.id))
            .returning()
            .get()
          updatedLine = mapIntakeLineRow(
            savedRow,
            loadPackagingRuleById(tx, savedRow.packagingRuleId),
          )

          tx.update(syncBatchItems)
            .set({
              status: isTimeout ? 'ambiguous_timeout' : 'failed',
              errorMessage: msg,
              updatedAt: now,
            })
            .where(eq(syncBatchItems.id, item.id))
            .run()
        })

        failedLineIdsInRun.add(currentLine.id)
        emitLineUpdated(session.id, updatedLine)
        emitProgress(session.id, batchId, 'in_progress', completedCount, totalItemsInBatch, msg)
      }
    }

    // STEP C — Single Consolidated Inventory Adjustment
    if (adjustItems.length > 0) {
      interface PreparedAdjustment {
        batchItem: SyncBatchItem
        line: IntakeLine
        alegraItemId: string
        delta: number
        unitCost: number
      }

      const prepared: PreparedAdjustment[] = []

      for (const item of adjustItems) {
        const currentLine = readLine(session.id, item.lineId)
        if (!currentLine || !currentLine.alegraItemId) {
          db.update(syncBatchItems)
            .set({
              status: 'failed',
              errorMessage: 'La Línea de Ingreso no tiene un Producto de Alegra asociado',
              updatedAt: new Date().toISOString(),
            })
            .where(eq(syncBatchItems.id, item.id))
            .run()
          continue
        }

        const delta = currentLine.scannedQuantity - currentLine.syncedQuantity
        if (delta <= 0) {
          db.update(syncBatchItems)
            .set({
              status: 'completed',
              quantityDelta: 0,
              errorMessage: null,
              updatedAt: new Date().toISOString(),
            })
            .where(eq(syncBatchItems.id, item.id))
            .run()
          completedCount += 1
          continue
        }

        const unitCost = resolveExistingUnitCost(currentLine)
        db.update(syncBatchItems)
          .set({
            alegraItemId: currentLine.alegraItemId,
            quantityDelta: delta,
            unitCost,
            updatedAt: new Date().toISOString(),
          })
          .where(eq(syncBatchItems.id, item.id))
          .run()

        prepared.push({
          batchItem: item,
          line: currentLine,
          alegraItemId: currentLine.alegraItemId,
          delta,
          unitCost,
        })
      }

      if (prepared.length > 0) {
        const adjustmentPayload: AlegraInventoryAdjustmentInput = {
          date: new Date().toISOString().slice(0, 10),
          warehouse: { id: defaultWarehouseId },
          observations: buildAdjustmentObservations(session),
          items: prepared.map((entry) => ({
            id: entry.alegraItemId,
            type: 'in',
            quantity: entry.delta,
            unitCost: entry.unitCost,
          })),
        }

        try {
          const createdAdjustment = await alegraPort.createInventoryAdjustment(adjustmentPayload)
          const now = new Date().toISOString()
          const updatedLines: IntakeLine[] = []

          db.transaction((tx) => {
            tx.update(syncBatches)
              .set({
                alegraAdjustmentId: createdAdjustment.id,
                updatedAt: now,
              })
              .where(eq(syncBatches.id, batchId))
              .run()

            for (const entry of prepared) {
              const latestRow = tx
                .select()
                .from(intakeLines)
                .where(eq(intakeLines.id, entry.line.id))
                .get()!

              const nextSyncedQuantity = latestRow.syncedQuantity + entry.delta
              const hadOtherError = failedLineIdsInRun.has(entry.line.id)
              const nextSyncStatus = hadOtherError
                ? 'error'
                : computeLineSyncStatus(latestRow.scannedQuantity, nextSyncedQuantity)

              const savedRow = tx
                .update(intakeLines)
                .set({
                  syncedQuantity: nextSyncedQuantity,
                  syncStatus: nextSyncStatus,
                  syncError: hadOtherError ? latestRow.syncError : null,
                  updatedAt: now,
                })
                .where(eq(intakeLines.id, entry.line.id))
                .returning()
                .get()

              updatedLines.push(
                mapIntakeLineRow(savedRow, loadPackagingRuleById(tx, savedRow.packagingRuleId)),
              )

              tx.update(syncBatchItems)
                .set({
                  status: 'completed',
                  quantityDelta: entry.delta,
                  unitCost: entry.unitCost,
                  errorMessage: null,
                  updatedAt: now,
                })
                .where(eq(syncBatchItems.id, entry.batchItem.id))
                .run()
            }
          })

          completedCount += prepared.length
          for (const updatedLine of updatedLines) {
            emitLineUpdated(session.id, updatedLine)
          }
          emitProgress(
            session.id,
            batchId,
            'in_progress',
            completedCount,
            totalItemsInBatch,
            `Ajuste de inventario consolidado #${createdAdjustment.id} aplicado (${prepared.length} productos)`,
          )
        } catch (err) {
          const now = new Date().toISOString()
          const isTimeout = isAlegraTimeoutError(err)
          const msg = isTimeout
            ? 'Tiempo de espera agotado al registrar el ajuste de inventario consolidado en Alegra. Verifica en Alegra si el ajuste se aplicó antes de confirmar el reenvío para evitar doble suma de stock.'
            : toSafeErrorMessage(err, 'No se pudo registrar el ajuste de inventario en Alegra')

          const updatedLines: IntakeLine[] = []
          db.transaction((tx) => {
            for (const entry of prepared) {
              const savedRow = tx
                .update(intakeLines)
                .set({
                  syncStatus: 'error',
                  syncError: msg,
                  updatedAt: now,
                })
                .where(eq(intakeLines.id, entry.line.id))
                .returning()
                .get()
              updatedLines.push(
                mapIntakeLineRow(savedRow, loadPackagingRuleById(tx, savedRow.packagingRuleId)),
              )

              tx.update(syncBatchItems)
                .set({
                  status: isTimeout ? 'ambiguous_timeout' : 'failed',
                  errorMessage: msg,
                  updatedAt: now,
                })
                .where(eq(syncBatchItems.id, entry.batchItem.id))
                .run()
            }
          })

          for (const updatedLine of updatedLines) {
            emitLineUpdated(session.id, updatedLine)
          }
          emitProgress(session.id, batchId, 'in_progress', completedCount, totalItemsInBatch, msg)
        }
      }
    }

    // Finalize batch status
    const now = new Date().toISOString()
    const finalItems = db
      .select()
      .from(syncBatchItems)
      .where(eq(syncBatchItems.batchId, batchId))
      .all()
    const finalStatus = deriveBatchStatus(finalItems)

    db.transaction((tx) => {
      tx.update(syncBatches)
        .set({
          status: finalStatus,
          updatedAt: now,
        })
        .where(eq(syncBatches.id, batchId))
        .run()

      tx.update(intakeSessions)
        .set({ updatedAt: now })
        .where(eq(intakeSessions.id, session.id))
        .run()
    })

    const finalBatch = loadBatch(session.id, batchId)!
    const finalCompleted = finalBatch.items.filter((i) => i.status === 'completed').length
    const finalMessage =
      finalStatus === 'completed'
        ? 'Lote de Sincronización completado exitosamente'
        : finalStatus === 'ambiguous_timeout'
          ? 'Lote de Sincronización con timeout ambiguo; revisa y confirma antes de reintentar'
          : 'Lote de Sincronización completado con errores parciales; puedes reintentar solo los fallidos'

    emitProgress(
      session.id,
      batchId,
      finalStatus,
      finalCompleted,
      finalBatch.items.length,
      finalMessage,
    )

    return finalBatch
  }

  const executeSyncBatch = async (
    sessionId: string,
    input: ExecuteSyncBatchInput,
  ): Promise<SyncBatch> => {
    const session = getOpenSessionOrThrow(sessionId)
    const settings = settingsService.getOperationalSettings()

    const defaultWarehouseId = settings.defaultWarehouseId
    const defaultPriceListId = settings.defaultPriceListId

    if (!defaultWarehouseId) {
      throw new ApiError(
        400,
        'BAD_REQUEST',
        'Configura una bodega por defecto en Configuración de Alegra antes de ejecutar un Lote de Sincronización',
      )
    }

    if (!defaultPriceListId) {
      throw new ApiError(
        400,
        'BAD_REQUEST',
        'Configura una lista de precios por defecto en Configuración de Alegra antes de ejecutar un Lote de Sincronización',
      )
    }

    const allLineRows = db
      .select()
      .from(intakeLines)
      .where(eq(intakeLines.sessionId, sessionId))
      .orderBy(asc(intakeLines.createdAt), asc(sql`${intakeLines}.rowid`))
      .all()

    const rulesById = loadPackagingRulesMap(
      db,
      allLineRows.map((row) => row.packagingRuleId),
    )
    const allLines = allLineRows.map((row) =>
      mapIntakeLineRow(row, row.packagingRuleId ? (rulesById.get(row.packagingRuleId) ?? null) : null),
    )
    const selectedLineIdSet =
      input.lineIds && input.lineIds.length > 0 ? new Set(input.lineIds) : null

    const candidateLines = selectedLineIdSet
      ? allLines.filter((line) => selectedLineIdSet.has(line.id))
      : allLines

    if (selectedLineIdSet && candidateLines.length === 0) {
      throw new ApiError(
        400,
        'BAD_REQUEST',
        'Ninguna de las Líneas de Ingreso seleccionadas pertenece a esta Sesión de Ingreso',
      )
    }

    const pendingLookups = candidateLines.filter((l) => l.alegraLookupStatus === 'pending')
    if (pendingLookups.length > 0) {
      throw new ApiError(
        409,
        'CONFLICT',
        'Hay Líneas de Ingreso cuya consulta en Alegra aún está en curso; espera a que finalice antes de sincronizar',
        { lineIds: pendingLookups.map((l) => l.id) },
      )
    }

    const erroredLookups = candidateLines.filter((l) => l.alegraLookupStatus === 'error')
    if (erroredLookups.length > 0) {
      throw new ApiError(
        409,
        'CONFLICT',
        'Hay Líneas de Ingreso cuya consulta en Alegra falló; reintenta la consulta antes de sincronizar para evitar duplicados',
        { lineIds: erroredLookups.map((l) => l.id) },
      )
    }

    const confirmReactivateSet = new Set(input.confirmReactivateLineIds ?? [])

    // Plan items
    interface PlannedItem {
      line: IntakeLine
      action: 'create_item' | 'update_item' | 'adjust_inventory'
      alegraItemId: string | null
      quantityDelta: number
      unitCost: number | null
    }

    const planned: PlannedItem[] = []
    const invalidDrafts: Array<{ lineId: string; barcode: string; reason: string }> = []
    const inactiveNeedingConfirmation: Array<{ lineId: string; barcode: string; name: string }> = []

    for (const line of candidateLines) {
      if (line.origin === 'local_draft') {
        const name = line.draftName?.trim() ?? ''
        if (!name) {
          invalidDrafts.push({
            lineId: line.id,
            barcode: line.barcode,
            reason: 'Falta el nombre del Borrador de Producto',
          })
          continue
        }
        if (line.draftSalePrice === null || line.draftSalePrice < 0) {
          invalidDrafts.push({
            lineId: line.id,
            barcode: line.barcode,
            reason: 'Falta un precio de venta válido (>= 0)',
          })
          continue
        }
        if (line.barcode.trim().length > 45) {
          invalidDrafts.push({
            lineId: line.id,
            barcode: line.barcode,
            reason: 'El código de barras supera los 45 caracteres permitidos por Alegra',
          })
          continue
        }
        if (line.taxSource === 'ai_suggested' && line.aiTaxSuggestion?.confirmed !== true) {
          invalidDrafts.push({
            lineId: line.id,
            barcode: line.barcode,
            reason: 'Confirma el IVA sugerido por IA antes de sincronizar',
          })
          continue
        }

        planned.push({
          line,
          action: 'create_item',
          alegraItemId: null,
          quantityDelta: line.scannedQuantity,
          unitCost: line.draftUnitCost ?? 0,
        })
      } else if (line.origin === 'alegra_existing' && line.alegraItemId) {
        if (line.approvedChanges) {
          if (
            line.alegraSnapshot?.status === 'inactive' &&
            !confirmReactivateSet.has(line.id)
          ) {
            inactiveNeedingConfirmation.push({
              lineId: line.id,
              barcode: line.barcode,
              name: line.alegraSnapshot.name,
            })
            continue
          }

          planned.push({
            line,
            action: 'update_item',
            alegraItemId: line.alegraItemId,
            quantityDelta: 0,
            unitCost: null,
          })
        }

        const delta = line.scannedQuantity - line.syncedQuantity
        if (delta > 0) {
          planned.push({
            line,
            action: 'adjust_inventory',
            alegraItemId: line.alegraItemId,
            quantityDelta: delta,
            unitCost: resolveExistingUnitCost(line),
          })
        }
      }
    }

    if (invalidDrafts.length > 0) {
      const hasUnconfirmedAiTax = invalidDrafts.some(
        (draft) => draft.reason === 'Confirma el IVA sugerido por IA antes de sincronizar',
      )
      const message =
        invalidDrafts.length === 1
          ? invalidDrafts[0]!.reason
          : hasUnconfirmedAiTax
            ? `Hay ${invalidDrafts.length} Borrador(es) de Producto que requieren revisión: confirma el IVA sugerido por IA y completa nombre y precio de venta (>= 0)`
            : `Hay ${invalidDrafts.length} Borrador(es) de Producto incompletos (requieren nombre y precio de venta >= 0)`
      throw new ApiError(400, 'VALIDATION_ERROR', message, { invalidDrafts })
    }

    if (inactiveNeedingConfirmation.length > 0) {
      throw new ApiError(
        409,
        'INACTIVE_ITEM_REACTIVATION_REQUIRED',
        'Uno o más Productos de Alegra están inactivos; confirma explícitamente su reactivación antes de editarlos',
        { inactiveItems: inactiveNeedingConfirmation },
      )
    }

    if (planned.length === 0) {
      throw new ApiError(
        400,
        'BAD_REQUEST',
        'No hay Borradores de Producto ni deltas o cambios aprobados pendientes por sincronizar',
      )
    }

    // Persist batch and planned items BEFORE any Alegra HTTP call for durability
    const batchId = randomUUID()
    const now = new Date().toISOString()

    const persistedItems = db.transaction((tx) => {
      tx.insert(syncBatches)
        .values({
          id: batchId,
          sessionId,
          status: 'in_progress',
          alegraAdjustmentId: null,
          createdAt: now,
          updatedAt: now,
        })
        .run()

      const inserted: Array<typeof syncBatchItems.$inferSelect> = []
      for (const entry of planned) {
        const row = tx
          .insert(syncBatchItems)
          .values({
            id: randomUUID(),
            batchId,
            lineId: entry.line.id,
            barcode: entry.line.barcode,
            action: entry.action,
            status: 'pending',
            alegraItemId: entry.alegraItemId,
            quantityDelta: entry.quantityDelta,
            unitCost: entry.unitCost,
            errorMessage: null,
            createdAt: now,
            updatedAt: now,
          })
          .returning()
          .get()
        inserted.push(row)
      }

      return inserted.map(mapSyncBatchItemRow)
    })

    emitProgress(
      sessionId,
      batchId,
      'in_progress',
      0,
      persistedItems.length,
      'Ejecutando Lote de Sincronización hacia Alegra...',
    )

    return runBatchItems({
      session,
      batchId,
      itemsToRun: persistedItems,
      totalItemsInBatch: persistedItems.length,
      alreadyCompletedCount: 0,
      confirmReactivateSet,
      defaultWarehouseId,
      defaultPriceListId,
    })
  }

  const retrySyncBatch = async (
    sessionId: string,
    batchId: string,
    input: RetrySyncBatchInput,
  ): Promise<SyncBatch> => {
    const session = getOpenSessionOrThrow(sessionId)
    const batch = loadBatch(sessionId, batchId)
    if (!batch) {
      throw new ApiError(404, 'NOT_FOUND', 'Lote de Sincronización no encontrado')
    }

    const settings = settingsService.getOperationalSettings()
    const defaultWarehouseId = settings.defaultWarehouseId
    const defaultPriceListId = settings.defaultPriceListId
    if (!defaultWarehouseId || !defaultPriceListId) {
      throw new ApiError(
        400,
        'BAD_REQUEST',
        'Configura bodega y lista de precios por defecto en Configuración de Alegra antes de reintentar',
      )
    }

    const retryableItems = batch.items.filter(
      (item) =>
        item.status === 'failed' ||
        item.status === 'ambiguous_timeout' ||
        item.status === 'pending',
    )

    if (retryableItems.length === 0) {
      throw new ApiError(
        400,
        'BAD_REQUEST',
        'Este Lote de Sincronización no tiene ítems fallidos o pendientes para reintentar',
      )
    }

    // Require explicit confirmation before re-sending an ambiguous inventory adjustment
    const ambiguousAdjustments = retryableItems.filter(
      (item) => item.action === 'adjust_inventory' && item.status === 'ambiguous_timeout',
    )
    if (ambiguousAdjustments.length > 0 && input.confirmAmbiguousAdjustmentRetry !== true) {
      throw new ApiError(
        409,
        'AMBIGUOUS_ADJUSTMENT_CONFIRMATION_REQUIRED',
        'El ajuste de inventario consolidado terminó en timeout ambiguo. Verifica primero en Alegra que no se haya aplicado y confirma el reenvío para evitar duplicar existencias.',
        {
          batchId,
          lineIds: ambiguousAdjustments.map((item) => item.lineId),
        },
      )
    }

    const confirmReactivateSet = new Set(input.confirmReactivateLineIds ?? [])
    const inactiveUpdates = retryableItems.filter((item) => {
      if (item.action !== 'update_item') return false
      const line = readLine(sessionId, item.lineId)
      return line?.alegraSnapshot?.status === 'inactive' && !confirmReactivateSet.has(item.lineId)
    })
    if (inactiveUpdates.length > 0) {
      throw new ApiError(
        409,
        'INACTIVE_ITEM_REACTIVATION_REQUIRED',
        'Uno o más Productos de Alegra están inactivos; confirma explícitamente su reactivación antes de reintentar su actualización',
        { lineIds: inactiveUpdates.map((i) => i.lineId) },
      )
    }

    const now = new Date().toISOString()
    db.update(syncBatches)
      .set({ status: 'in_progress', updatedAt: now })
      .where(eq(syncBatches.id, batchId))
      .run()

    const alreadyCompletedCount = batch.items.filter((i) => i.status === 'completed').length
    emitProgress(
      sessionId,
      batchId,
      'in_progress',
      alreadyCompletedCount,
      batch.items.length,
      'Reintentando ítems pendientes del Lote de Sincronización...',
    )

    return runBatchItems({
      session,
      batchId,
      itemsToRun: retryableItems,
      totalItemsInBatch: batch.items.length,
      alreadyCompletedCount,
      confirmReactivateSet,
      defaultWarehouseId,
      defaultPriceListId,
    })
  }

  return {
    executeSyncBatch,
    retrySyncBatch,
    listSessionSyncBatches: (sessionId: string) => listSyncBatchesForSession(dbClient, sessionId),
  }
}
