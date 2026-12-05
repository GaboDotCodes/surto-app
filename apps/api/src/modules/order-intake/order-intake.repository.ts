import { randomUUID } from 'node:crypto'
import { and, desc, eq, sql } from 'drizzle-orm'
import {
  AiTaxSuggestionSchema,
  AlegraItemSnapshotSchema,
  DeleteIntakeLineResponseSchema,
  DetectedPackHintSchema,
  IntakeLineSchema,
  IntakeSessionDetailSchema,
  IntakeSessionSummarySchema,
  ScanBarcodeResponseSchema,
  WebSuggestionSchema,
  type AiTaxSuggestion,
  type AlegraItemSnapshot,
  type CreateIntakeSessionInput,
  type DeleteIntakeLineResponse,
  type DetectedPackHint,
  type IntakeLine,
  type IntakeSessionDetail,
  type IntakeSessionSummary,
  type PackagingRule,
  type ScanBarcodeResponse,
  type UpdateIntakeLineInput,
  type UpdateIntakeSessionInput,
  type WebSuggestion,
} from '@surto/shared'
import { ApiError } from '../../core/http/error-handler.js'
import type { DatabaseClient } from '../../db/client.js'
import { backgroundJobs, intakeLines, intakeSessions, packagingRules } from '../../db/schema.js'
import {
  loadPackagingRuleById,
  loadPackagingRulesMap,
  mapPackagingRuleRow,
} from './packaging-rules.service.js'
import { listSyncBatchesForSession } from './sync-batch.service.js'

export interface OrderIntakeRepository {
  listSessions: () => IntakeSessionSummary[]
  createSession: (input: CreateIntakeSessionInput) => IntakeSessionDetail
  getSessionDetail: (sessionId: string) => IntakeSessionDetail | null
  getSessionSummary: (sessionId: string) => IntakeSessionSummary | null
  updateSession: (sessionId: string, input: UpdateIntakeSessionInput) => IntakeSessionSummary | null
  scanBarcode: (sessionId: string, barcode: string) => ScanBarcodeResponse
  retryLineLookup: (sessionId: string, lineId: string) => IntakeLine
  triggerLineWebEnrich: (sessionId: string, lineId: string) => IntakeLine
  updateLine: (sessionId: string, lineId: string, input: UpdateIntakeLineInput) => IntakeLine
  deleteLine: (sessionId: string, lineId: string) => DeleteIntakeLineResponse
}

function normalizeOptionalLabel(value: string | null | undefined): string | null {
  if (value == null) return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function parseAlegraSnapshot(rawJson: string | null): AlegraItemSnapshot | null {
  if (!rawJson) return null
  try {
    const parsed = JSON.parse(rawJson) as unknown
    const result = AlegraItemSnapshotSchema.safeParse(parsed)
    return result.success ? result.data : null
  } catch {
    return null
  }
}

function parseWebSuggestion(rawJson: string | null): WebSuggestion | null {
  if (!rawJson) return null
  try {
    const parsed = JSON.parse(rawJson) as unknown
    const result = WebSuggestionSchema.safeParse(parsed)
    return result.success ? result.data : null
  } catch {
    return null
  }
}

function parseDetectedPackHint(rawJson: string | null): DetectedPackHint | null {
  if (!rawJson) return null
  try {
    const parsed = JSON.parse(rawJson) as unknown
    const result = DetectedPackHintSchema.safeParse(parsed)
    return result.success ? result.data : null
  } catch {
    return null
  }
}

function parseAiTaxSuggestion(rawJson: string | null): AiTaxSuggestion | null {
  if (!rawJson) return null
  try {
    const parsed = JSON.parse(rawJson) as unknown
    const result = AiTaxSuggestionSchema.safeParse(parsed)
    return result.success ? result.data : null
  } catch {
    return null
  }
}

export function mapIntakeLineRow(
  row: typeof intakeLines.$inferSelect,
  packagingRule: PackagingRule | null = null,
): IntakeLine {
  const webSuggestion = parseWebSuggestion(row.webSuggestionJson)
  const detectedPackHint = parseDetectedPackHint(row.detectedPackHintJson)
  const aiTaxSuggestion = parseAiTaxSuggestion(row.aiTaxSuggestionJson)

  return IntakeLineSchema.parse({
    id: row.id,
    sessionId: row.sessionId,
    barcode: row.barcode,
    origin: row.origin,
    alegraItemId: row.alegraItemId,
    alegraLookupStatus: row.alegraLookupStatus,
    alegraLookupError: row.alegraLookupError,
    webEnrichStatus: row.webEnrichStatus,
    scannedQuantity: row.scannedQuantity,
    syncedQuantity: row.syncedQuantity,
    draftName: row.draftName,
    draftPresentation: row.draftPresentation,
    draftDescription: row.draftDescription,
    draftSalePrice: row.draftSalePrice,
    draftUnitCost: row.draftUnitCost,
    draftTaxId: row.draftTaxId,
    taxSource: row.taxSource,
    aiTaxSuggestion,
    alegraSnapshotJson: row.alegraSnapshotJson,
    alegraSnapshot: parseAlegraSnapshot(row.alegraSnapshotJson),
    webSuggestionJson: row.webSuggestionJson,
    webSuggestion,
    hasMetadataWarning: Boolean(row.hasMetadataWarning),
    approvedChanges: Boolean(row.approvedChanges),
    detectedPackHintJson: row.detectedPackHintJson,
    detectedPackHint,
    packagingRuleId: row.packagingRuleId,
    packagingRule,
    packScanCount: row.packScanCount,
    syncStatus: row.syncStatus,
    syncError: row.syncError,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  })
}

export function createOrderIntakeRepository(dbClient: DatabaseClient): OrderIntakeRepository {
  const { db } = dbClient

  type DbOrTx = Pick<typeof db, 'select'>

  const assertOpenSession = (runner: DbOrTx, sessionId: string) => {
    const session = runner
      .select({ id: intakeSessions.id, status: intakeSessions.status })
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
        'La Sesión de Ingreso está finalizada en modo solo lectura; reábrela para modificarla',
      )
    }

    return session
  }

  const listSessions = (): IntakeSessionSummary[] => {
    const rows = db
      .select({
        id: intakeSessions.id,
        label: intakeSessions.label,
        status: intakeSessions.status,
        mode: intakeSessions.mode,
        enrichExistingEnabled: intakeSessions.enrichExistingEnabled,
        createdAt: intakeSessions.createdAt,
        updatedAt: intakeSessions.updatedAt,
        lineCount: sql<number>`COUNT(${intakeLines.id})`,
        totalUnits: sql<number>`COALESCE(SUM(${intakeLines.scannedQuantity}), 0)`,
      })
      .from(intakeSessions)
      .leftJoin(intakeLines, eq(intakeLines.sessionId, intakeSessions.id))
      .groupBy(intakeSessions.id)
      .orderBy(
        desc(intakeSessions.updatedAt),
        desc(intakeSessions.createdAt),
        desc(sql`${intakeSessions}.rowid`),
      )
      .all()

    return rows.map((row) =>
      IntakeSessionSummarySchema.parse({
        ...row,
        enrichExistingEnabled: Boolean(row.enrichExistingEnabled),
        lineCount: Number(row.lineCount),
        totalUnits: Number(row.totalUnits),
      }),
    )
  }

  const getSessionSummary = (sessionId: string): IntakeSessionSummary | null => {
    const row = db
      .select({
        id: intakeSessions.id,
        label: intakeSessions.label,
        status: intakeSessions.status,
        mode: intakeSessions.mode,
        enrichExistingEnabled: intakeSessions.enrichExistingEnabled,
        createdAt: intakeSessions.createdAt,
        updatedAt: intakeSessions.updatedAt,
        lineCount: sql<number>`COUNT(${intakeLines.id})`,
        totalUnits: sql<number>`COALESCE(SUM(${intakeLines.scannedQuantity}), 0)`,
      })
      .from(intakeSessions)
      .leftJoin(intakeLines, eq(intakeLines.sessionId, intakeSessions.id))
      .where(eq(intakeSessions.id, sessionId))
      .groupBy(intakeSessions.id)
      .get()

    if (!row) return null

    return IntakeSessionSummarySchema.parse({
      ...row,
      enrichExistingEnabled: Boolean(row.enrichExistingEnabled),
      lineCount: Number(row.lineCount),
      totalUnits: Number(row.totalUnits),
    })
  }

  const getSessionDetail = (sessionId: string): IntakeSessionDetail | null => {
    const summary = getSessionSummary(sessionId)
    if (!summary) return null

    const lineRows = db
      .select()
      .from(intakeLines)
      .where(eq(intakeLines.sessionId, sessionId))
      .orderBy(desc(intakeLines.updatedAt), desc(intakeLines.createdAt), desc(sql`rowid`))
      .all()

    const rulesById = loadPackagingRulesMap(
      db,
      lineRows.map((row) => row.packagingRuleId),
    )

    return IntakeSessionDetailSchema.parse({
      ...summary,
      lines: lineRows.map((row) =>
        mapIntakeLineRow(row, row.packagingRuleId ? (rulesById.get(row.packagingRuleId) ?? null) : null),
      ),
      syncBatches: listSyncBatchesForSession(dbClient, sessionId),
    })
  }

  const createSession = (input: CreateIntakeSessionInput): IntakeSessionDetail => {
    const now = new Date().toISOString()
    const id = randomUUID()
    const label = normalizeOptionalLabel(input.label)

    db.insert(intakeSessions)
      .values({
        id,
        label,
        status: 'open',
        mode: input.mode ?? 'assisted',
        enrichExistingEnabled: input.enrichExistingEnabled ?? false,
        createdAt: now,
        updatedAt: now,
      })
      .run()

    return IntakeSessionDetailSchema.parse({
      id,
      label,
      status: 'open',
      mode: input.mode ?? 'assisted',
      enrichExistingEnabled: input.enrichExistingEnabled ?? false,
      lineCount: 0,
      totalUnits: 0,
      createdAt: now,
      updatedAt: now,
      lines: [],
      syncBatches: [],
    })
  }

  const updateSession = (
    sessionId: string,
    input: UpdateIntakeSessionInput,
  ): IntakeSessionSummary | null => {
    const existing = db
      .select()
      .from(intakeSessions)
      .where(eq(intakeSessions.id, sessionId))
      .get()

    if (!existing) return null

    const now = new Date().toISOString()
    const nextLabel =
      input.label !== undefined ? normalizeOptionalLabel(input.label) : existing.label

    db.update(intakeSessions)
      .set({
        label: nextLabel,
        status: input.status ?? existing.status,
        mode: input.mode ?? existing.mode,
        enrichExistingEnabled:
          input.enrichExistingEnabled !== undefined
            ? input.enrichExistingEnabled
            : existing.enrichExistingEnabled,
        updatedAt: now,
      })
      .where(eq(intakeSessions.id, sessionId))
      .run()

    return getSessionSummary(sessionId)
  }

  const scanBarcode = (sessionId: string, barcode: string): ScanBarcodeResponse => {
    return db.transaction((tx) => {
      assertOpenSession(tx, sessionId)

      const now = new Date().toISOString()
      const candidateId = randomUUID()
      const normalizedBarcode = barcode.trim()

      // Instant indexed SQLite lookup (0 ms, zero network calls)
      const matchedRuleRow = tx
        .select()
        .from(packagingRules)
        .where(eq(packagingRules.packBarcode, normalizedBarcode))
        .get()
      const matchedRule = matchedRuleRow ? mapPackagingRuleRow(matchedRuleRow) : null

      const effectiveBarcode = matchedRule ? matchedRule.targetBarcode : normalizedBarcode
      const addedUnits = matchedRule ? matchedRule.unitsPerPack : 1
      const addedPackCount = matchedRule ? 1 : 0

      const upserted = tx
        .insert(intakeLines)
        .values({
          id: candidateId,
          sessionId,
          barcode: effectiveBarcode,
          origin: 'local_draft',
          alegraLookupStatus: 'pending',
          webEnrichStatus: 'idle',
          scannedQuantity: addedUnits,
          syncedQuantity: 0,
          hasMetadataWarning: false,
          approvedChanges: false,
          packagingRuleId: matchedRule?.id ?? null,
          packScanCount: addedPackCount,
          syncStatus: 'pending',
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [intakeLines.sessionId, intakeLines.barcode],
          set: {
            scannedQuantity: sql`${intakeLines.scannedQuantity} + ${addedUnits}`,
            ...(matchedRule
              ? {
                  packScanCount: sql`${intakeLines.packScanCount} + 1`,
                  packagingRuleId: matchedRule.id,
                }
              : {}),
            updatedAt: now,
          },
        })
        .returning()
        .get()

      const isNew = upserted.id === candidateId

      if (isNew) {
        tx.insert(backgroundJobs)
          .values({
            id: randomUUID(),
            sessionId,
            lineId: upserted.id,
            barcode: effectiveBarcode,
            jobType: 'alegra_lookup',
            status: 'pending',
            attempts: 0,
            lastError: null,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing()
          .run()
      }

      tx.update(intakeSessions)
        .set({ updatedAt: now })
        .where(eq(intakeSessions.id, sessionId))
        .run()

      const hydratedRule = matchedRule ?? loadPackagingRuleById(tx, upserted.packagingRuleId)
      const line = mapIntakeLineRow(upserted, hydratedRule)
      return ScanBarcodeResponseSchema.parse({
        line,
        isNew,
        appliedPackagingRule: matchedRule,
        addedUnits,
      })
    })
  }

  const retryLineLookup = (sessionId: string, lineId: string): IntakeLine => {
    return db.transaction((tx) => {
      assertOpenSession(tx, sessionId)

      const existing = tx
        .select()
        .from(intakeLines)
        .where(and(eq(intakeLines.id, lineId), eq(intakeLines.sessionId, sessionId)))
        .get()

      if (!existing) {
        throw new ApiError(404, 'NOT_FOUND', 'Línea de Ingreso no encontrada')
      }

      const now = new Date().toISOString()

      const updated = tx
        .update(intakeLines)
        .set({
          alegraLookupStatus: 'pending',
          alegraLookupError: null,
          updatedAt: now,
        })
        .where(and(eq(intakeLines.id, lineId), eq(intakeLines.sessionId, sessionId)))
        .returning()
        .get()

      tx.insert(backgroundJobs)
        .values({
          id: randomUUID(),
          sessionId,
          lineId: existing.id,
          barcode: existing.barcode,
          jobType: 'alegra_lookup',
          status: 'pending',
          attempts: 0,
          lastError: null,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [backgroundJobs.sessionId, backgroundJobs.barcode, backgroundJobs.jobType],
          set: {
            lineId: existing.id,
            status: 'pending',
            lastError: null,
            updatedAt: now,
          },
        })
        .run()

      tx.update(intakeSessions)
        .set({ updatedAt: now })
        .where(eq(intakeSessions.id, sessionId))
        .run()

      return mapIntakeLineRow(updated, loadPackagingRuleById(tx, updated.packagingRuleId))
    })
  }

  const triggerLineWebEnrich = (sessionId: string, lineId: string): IntakeLine => {
    return db.transaction((tx) => {
      assertOpenSession(tx, sessionId)

      const existing = tx
        .select()
        .from(intakeLines)
        .where(and(eq(intakeLines.id, lineId), eq(intakeLines.sessionId, sessionId)))
        .get()

      if (!existing) {
        throw new ApiError(404, 'NOT_FOUND', 'Línea de Ingreso no encontrada')
      }

      const now = new Date().toISOString()

      const updated = tx
        .update(intakeLines)
        .set({
          webEnrichStatus: 'pending',
          updatedAt: now,
        })
        .where(and(eq(intakeLines.id, lineId), eq(intakeLines.sessionId, sessionId)))
        .returning()
        .get()

      tx.insert(backgroundJobs)
        .values({
          id: randomUUID(),
          sessionId,
          lineId: existing.id,
          barcode: existing.barcode,
          jobType: 'web_enrich',
          status: 'pending',
          attempts: 0,
          lastError: null,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [backgroundJobs.sessionId, backgroundJobs.barcode, backgroundJobs.jobType],
          set: {
            lineId: existing.id,
            status: 'pending',
            lastError: null,
            updatedAt: now,
          },
        })
        .run()

      tx.update(intakeSessions)
        .set({ updatedAt: now })
        .where(eq(intakeSessions.id, sessionId))
        .run()

      return mapIntakeLineRow(updated, loadPackagingRuleById(tx, updated.packagingRuleId))
    })
  }

  const updateLine = (
    sessionId: string,
    lineId: string,
    input: UpdateIntakeLineInput,
  ): IntakeLine => {
    return db.transaction((tx) => {
      assertOpenSession(tx, sessionId)

      const existing = tx
        .select()
        .from(intakeLines)
        .where(and(eq(intakeLines.id, lineId), eq(intakeLines.sessionId, sessionId)))
        .get()

      if (!existing) {
        throw new ApiError(404, 'NOT_FOUND', 'Línea de Ingreso no encontrada')
      }

      if (input.scannedQuantity !== undefined && input.scannedQuantity < existing.syncedQuantity) {
        throw new ApiError(
          409,
          'CONFLICT',
          `No puedes reducir la cantidad por debajo de las ${existing.syncedQuantity} unidades ya sincronizadas`,
        )
      }

      const now = new Date().toISOString()
      const normalizeOptionalText = (value: string | null | undefined, fallback: string | null) => {
        if (value === undefined) return fallback
        if (value === null) return null
        const trimmed = value.trim()
        return trimmed.length > 0 ? trimmed : null
      }

      const existingAiTax = parseAiTaxSuggestion(existing.aiTaxSuggestionJson)
      let nextDraftTaxId =
        input.draftTaxId !== undefined ? input.draftTaxId : existing.draftTaxId
      let nextTaxSource =
        input.taxSource !== undefined ? input.taxSource : existing.taxSource
      let nextAiTaxSuggestionJson = existing.aiTaxSuggestionJson

      if (input.confirmAiTaxSuggestion) {
        if (existingAiTax) {
          nextDraftTaxId = nextDraftTaxId ?? existingAiTax.alegraTaxId
          nextTaxSource = 'manual'
          nextAiTaxSuggestionJson = JSON.stringify(
            AiTaxSuggestionSchema.parse({
              ...existingAiTax,
              alegraTaxId: nextDraftTaxId,
              confirmed: true,
            }),
          )
        } else if (nextDraftTaxId) {
          nextTaxSource = 'manual'
        }
      } else if (input.draftTaxId !== undefined) {
        if (input.draftTaxId === null) {
          nextTaxSource = input.taxSource !== undefined ? input.taxSource : null
          nextAiTaxSuggestionJson = null
        } else {
          nextTaxSource = input.taxSource !== undefined ? input.taxSource : 'manual'
          if (existingAiTax) {
            nextAiTaxSuggestionJson =
              existingAiTax.alegraTaxId === input.draftTaxId
                ? JSON.stringify(
                    AiTaxSuggestionSchema.parse({
                      ...existingAiTax,
                      confirmed: true,
                    }),
                  )
                : null
          }
        }
      }

      const updated = tx
        .update(intakeLines)
        .set({
          scannedQuantity: input.scannedQuantity ?? existing.scannedQuantity,
          draftName: normalizeOptionalText(input.draftName, existing.draftName),
          draftPresentation: normalizeOptionalText(
            input.draftPresentation,
            existing.draftPresentation,
          ),
          draftDescription: normalizeOptionalText(
            input.draftDescription,
            existing.draftDescription,
          ),
          draftSalePrice:
            input.draftSalePrice !== undefined ? input.draftSalePrice : existing.draftSalePrice,
          draftUnitCost:
            input.draftUnitCost !== undefined ? input.draftUnitCost : existing.draftUnitCost,
          draftTaxId: nextDraftTaxId,
          taxSource: nextTaxSource,
          aiTaxSuggestionJson: nextAiTaxSuggestionJson,
          approvedChanges:
            input.approvedChanges !== undefined ? input.approvedChanges : existing.approvedChanges,
          detectedPackHintJson: input.dismissPackHint ? null : existing.detectedPackHintJson,
          updatedAt: now,
        })
        .where(and(eq(intakeLines.id, lineId), eq(intakeLines.sessionId, sessionId)))
        .returning()
        .get()

      tx.update(intakeSessions)
        .set({ updatedAt: now })
        .where(eq(intakeSessions.id, sessionId))
        .run()

      return mapIntakeLineRow(updated, loadPackagingRuleById(tx, updated.packagingRuleId))
    })
  }

  const deleteLine = (sessionId: string, lineId: string): DeleteIntakeLineResponse => {
    return db.transaction((tx) => {
      assertOpenSession(tx, sessionId)

      const existing = tx
        .select()
        .from(intakeLines)
        .where(and(eq(intakeLines.id, lineId), eq(intakeLines.sessionId, sessionId)))
        .get()

      if (!existing) {
        throw new ApiError(404, 'NOT_FOUND', 'Línea de Ingreso no encontrada')
      }

      if (existing.syncedQuantity > 0) {
        throw new ApiError(
          409,
          'CONFLICT',
          'No puedes eliminar una Línea de Ingreso que ya tiene unidades sincronizadas con Alegra',
        )
      }

      const now = new Date().toISOString()

      tx.delete(intakeLines)
        .where(and(eq(intakeLines.id, lineId), eq(intakeLines.sessionId, sessionId)))
        .run()

      tx.update(intakeSessions)
        .set({ updatedAt: now })
        .where(eq(intakeSessions.id, sessionId))
        .run()

      return DeleteIntakeLineResponseSchema.parse({ deletedId: lineId })
    })
  }

  return {
    listSessions,
    createSession,
    getSessionDetail,
    getSessionSummary,
    updateSession,
    scanBarcode,
    retryLineLookup,
    triggerLineWebEnrich,
    updateLine,
    deleteLine,
  }
}
