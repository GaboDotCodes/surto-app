import { randomUUID } from 'node:crypto'
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm'
import {
  AlegraItemSnapshotSchema,
  LinkPackagingRuleResponseSchema,
  PackagingRuleSchema,
  WebSuggestionSchema,
  type AlegraItem,
  type AlegraItemSnapshot,
  type IntakeLine,
  type LinkPackagingRuleInput,
  type LinkPackagingRuleResponse,
  type PackagingRule,
  type WebSuggestion,
} from '@surto/shared'
import type { AlegraPort } from '../../core/alegra/alegra.port.js'
import type { SessionEventBus } from '../../core/events/session-event-bus.js'
import { ApiError } from '../../core/http/error-handler.js'
import type { IntakeWorker } from '../../core/queue/intake-worker.js'
import type { DatabaseClient } from '../../db/client.js'
import { backgroundJobs, intakeLines, intakeSessions, packagingRules } from '../../db/schema.js'
import { mapIntakeLineRow } from './order-intake.repository.js'

export interface PackagingRulesServiceDeps {
  dbClient: DatabaseClient
  alegraPort: AlegraPort
  eventBus: SessionEventBus
  worker?: IntakeWorker
}

export interface PackagingRulesService {
  listPackagingRules: () => PackagingRule[]
  linkPackagingRule: (
    sessionId: string,
    lineId: string,
    input: LinkPackagingRuleInput,
  ) => Promise<LinkPackagingRuleResponse>
}

export function mapPackagingRuleRow(row: typeof packagingRules.$inferSelect): PackagingRule {
  return PackagingRuleSchema.parse({
    id: row.id,
    packBarcode: row.packBarcode,
    targetBarcode: row.targetBarcode,
    alegraItemId: row.alegraItemId,
    unitsPerPack: row.unitsPerPack,
    label: row.label,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  })
}

type DbSelectable = Pick<DatabaseClient['db'], 'select'>

export function loadPackagingRuleById(
  runner: DbSelectable,
  ruleId: string | null | undefined,
): PackagingRule | null {
  if (!ruleId) return null
  const row = runner.select().from(packagingRules).where(eq(packagingRules.id, ruleId)).get()
  return row ? mapPackagingRuleRow(row) : null
}

export function loadPackagingRulesMap(
  runner: DbSelectable,
  ruleIds: Array<string | null | undefined>,
): Map<string, PackagingRule> {
  const uniqueIds = Array.from(new Set(ruleIds.filter((id): id is string => Boolean(id))))
  const result = new Map<string, PackagingRule>()
  if (uniqueIds.length === 0) return result

  const rows = runner
    .select()
    .from(packagingRules)
    .where(inArray(packagingRules.id, uniqueIds))
    .all()

  for (const row of rows) {
    result.set(row.id, mapPackagingRuleRow(row))
  }
  return result
}

function toAlegraSnapshot(item: AlegraItem): AlegraItemSnapshot {
  return AlegraItemSnapshotSchema.parse({
    name: item.name,
    description: item.description ?? null,
    price: item.price,
    unitCost: item.inventory?.unitCost ?? null,
    taxes: item.tax,
    status: item.status,
    warehouses: item.inventory?.warehouses ?? [],
    availableQuantity: item.inventory?.availableQuantity ?? null,
  })
}

function parseWebSuggestion(rawJson: string | null): WebSuggestion | null {
  if (!rawJson) return null
  try {
    const parsed = WebSuggestionSchema.safeParse(JSON.parse(rawJson) as unknown)
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function normalizeOptionalLabel(
  inputLabel: string | null | undefined,
  fallback: string | null,
): string | null {
  if (inputLabel === undefined) return fallback
  if (inputLabel === null) return null
  const trimmed = inputLabel.trim()
  return trimmed.length > 0 ? trimmed : null
}

export function createPackagingRulesService({
  dbClient,
  alegraPort,
  eventBus,
  worker,
}: PackagingRulesServiceDeps): PackagingRulesService {
  const { db } = dbClient

  const listPackagingRules = (): PackagingRule[] => {
    const rows = db
      .select()
      .from(packagingRules)
      .orderBy(desc(packagingRules.updatedAt), desc(sql`${packagingRules}.rowid`))
      .all()

    return rows.map(mapPackagingRuleRow)
  }

  const upsertPackagingRule = (
    tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
    params: {
      packBarcode: string
      targetBarcode: string
      alegraItemId: string | null
      unitsPerPack: number
      label: string | null
      now: string
    },
  ): PackagingRule => {
    const row = tx
      .insert(packagingRules)
      .values({
        id: randomUUID(),
        packBarcode: params.packBarcode,
        targetBarcode: params.targetBarcode,
        alegraItemId: params.alegraItemId,
        unitsPerPack: params.unitsPerPack,
        label: params.label,
        createdAt: params.now,
        updatedAt: params.now,
      })
      .onConflictDoUpdate({
        target: packagingRules.packBarcode,
        set: {
          targetBarcode: params.targetBarcode,
          alegraItemId: params.alegraItemId,
          unitsPerPack: params.unitsPerPack,
          label: params.label,
          updatedAt: params.now,
        },
      })
      .returning()
      .get()

    return mapPackagingRuleRow(row)
  }

  const linkPackagingRule = async (
    sessionId: string,
    lineId: string,
    input: LinkPackagingRuleInput,
  ): Promise<LinkPackagingRuleResponse> => {
    // 1. Validate session & line before any external Alegra check
    const initialSession = db
      .select()
      .from(intakeSessions)
      .where(eq(intakeSessions.id, sessionId))
      .get()

    if (!initialSession) {
      throw new ApiError(404, 'NOT_FOUND', 'Sesión de Ingreso no encontrada')
    }
    if (initialSession.status === 'completed') {
      throw new ApiError(
        409,
        'CONFLICT',
        'La Sesión de Ingreso está finalizada en modo solo lectura; reábrela para modificarla',
      )
    }

    const initialLine = db
      .select()
      .from(intakeLines)
      .where(and(eq(intakeLines.id, lineId), eq(intakeLines.sessionId, sessionId)))
      .get()

    if (!initialLine) {
      throw new ApiError(404, 'NOT_FOUND', 'Línea de Ingreso no encontrada')
    }

    const initialRule = loadPackagingRuleById(db, initialLine.packagingRuleId)
    const packBarcode = initialRule?.packBarcode ?? initialLine.barcode
    const targetBarcode =
      input.targetBarcode?.trim() || initialRule?.targetBarcode || packBarcode
    const nextLabel = normalizeOptionalLabel(input.label, initialRule?.label ?? null)
    const packCount =
      initialLine.packScanCount > 0
        ? initialLine.packScanCount
        : Math.max(1, initialLine.scannedQuantity)
    const convertedUnits = packCount * input.unitsPerPack

    if (initialLine.syncedQuantity > 0 && targetBarcode !== initialLine.barcode) {
      throw new ApiError(
        409,
        'CONFLICT',
        'No puedes cambiar el código destino de una Línea de Ingreso que ya tiene unidades sincronizadas con Alegra',
      )
    }

    if (initialLine.syncedQuantity > 0 && convertedUnits < initialLine.syncedQuantity) {
      throw new ApiError(
        409,
        'CONFLICT',
        `La cantidad convertida (${convertedUnits} uds.) no puede ser menor a las ${initialLine.syncedQuantity} unidades ya sincronizadas`,
      )
    }

    const isDistinctTarget = targetBarcode !== initialLine.barcode

    // Check if targetBarcode already exists in this session (avoids unnecessary Alegra network call!)
    const preExistingSessionTarget = isDistinctTarget
      ? db
          .select({ id: intakeLines.id })
          .from(intakeLines)
          .where(
            and(
              eq(intakeLines.sessionId, sessionId),
              eq(intakeLines.barcode, targetBarcode),
              ne(intakeLines.id, initialLine.id),
            ),
          )
          .get()
      : null

    // If distinct target and NOT already in this session, check Alegra outside SQLite write tx
    let foundInAlegra: AlegraItem | null = null
    let alegraCheckFailed = false

    if (isDistinctTarget && !preExistingSessionTarget) {
      try {
        foundInAlegra = await alegraPort.findItemByReference(targetBarcode)
      } catch {
        alegraCheckFailed = true
      }
    }

    let shouldNotifyWorker = false
    let emittedLine: IntakeLine | null = null
    let emittedRemovedLineId: string | null = null

    const response = db.transaction((tx): LinkPackagingRuleResponse => {
      const session = tx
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
          'La Sesión de Ingreso está finalizada en modo solo lectura; reábrela para modificarla',
        )
      }

      const currentLine = tx
        .select()
        .from(intakeLines)
        .where(and(eq(intakeLines.id, lineId), eq(intakeLines.sessionId, sessionId)))
        .get()

      if (!currentLine) {
        throw new ApiError(404, 'NOT_FOUND', 'Línea de Ingreso no encontrada')
      }

      const currentRule = loadPackagingRuleById(tx, currentLine.packagingRuleId)
      const currentPackCount =
        currentLine.packScanCount > 0
          ? currentLine.packScanCount
          : Math.max(1, currentLine.scannedQuantity)
      const currentConvertedUnits = currentPackCount * input.unitsPerPack

      if (currentLine.syncedQuantity > 0 && targetBarcode !== currentLine.barcode) {
        throw new ApiError(
          409,
          'CONFLICT',
          'No puedes cambiar el código destino de una Línea de Ingreso que ya tiene unidades sincronizadas con Alegra',
        )
      }

      if (currentLine.syncedQuantity > 0 && currentConvertedUnits < currentLine.syncedQuantity) {
        throw new ApiError(
          409,
          'CONFLICT',
          `La cantidad convertida (${currentConvertedUnits} uds.) no puede ser menor a las ${currentLine.syncedQuantity} unidades ya sincronizadas`,
        )
      }

      const now = new Date().toISOString()

      // CASE 1 — Distinct targetBarcode (EAN_SELLO)
      if (targetBarcode !== currentLine.barcode) {
        const existingTarget = tx
          .select()
          .from(intakeLines)
          .where(
            and(
              eq(intakeLines.sessionId, sessionId),
              eq(intakeLines.barcode, targetBarcode),
              ne(intakeLines.id, currentLine.id),
            ),
          )
          .get()

        // Step 1a: Merge into existing line in the same session without duplicating rows
        if (existingTarget) {
          const rule = upsertPackagingRule(tx, {
            packBarcode,
            targetBarcode,
            alegraItemId: existingTarget.alegraItemId ?? currentRule?.alegraItemId ?? null,
            unitsPerPack: input.unitsPerPack,
            label: nextLabel,
            now,
          })

          const mergedRow = tx
            .update(intakeLines)
            .set({
              scannedQuantity: sql`${intakeLines.scannedQuantity} + ${currentConvertedUnits}`,
              packScanCount: sql`${intakeLines.packScanCount} + ${currentPackCount}`,
              packagingRuleId: rule.id,
              updatedAt: now,
            })
            .where(and(eq(intakeLines.id, existingTarget.id), eq(intakeLines.sessionId, sessionId)))
            .returning()
            .get()

          tx.delete(intakeLines)
            .where(and(eq(intakeLines.id, currentLine.id), eq(intakeLines.sessionId, sessionId)))
            .run()

          tx.update(intakeSessions)
            .set({ updatedAt: now })
            .where(eq(intakeSessions.id, sessionId))
            .run()

          const mappedLine = mapIntakeLineRow(mergedRow, rule)
          emittedLine = mappedLine
          emittedRemovedLineId = currentLine.id

          return LinkPackagingRuleResponseSchema.parse({
            rule,
            line: mappedLine,
            mergedIntoExistingLine: true,
            removedLineId: currentLine.id,
          })
        }

        // Step 1b: Target does not exist in session -> remove stale jobs for old box line
        tx.delete(backgroundJobs).where(eq(backgroundJobs.lineId, currentLine.id)).run()

        // Found in Alegra -> adopt existing Alegra product on this line
        if (foundInAlegra) {
          const snapshot = toAlegraSnapshot(foundInAlegra)
          const firstTaxId = snapshot.taxes[0]?.id ?? null
          const shouldEnqueueWeb = Boolean(session.enrichExistingEnabled)

          const rule = upsertPackagingRule(tx, {
            packBarcode,
            targetBarcode,
            alegraItemId: foundInAlegra.id,
            unitsPerPack: input.unitsPerPack,
            label: nextLabel,
            now,
          })

          const updatedRow = tx
            .update(intakeLines)
            .set({
              barcode: targetBarcode,
              origin: 'alegra_existing',
              alegraItemId: foundInAlegra.id,
              alegraSnapshotJson: JSON.stringify(snapshot),
              alegraLookupStatus: 'ready',
              alegraLookupError: null,
              scannedQuantity: currentConvertedUnits,
              packScanCount: currentPackCount,
              packagingRuleId: rule.id,
              detectedPackHintJson: null,
              webSuggestionJson: null,
              hasMetadataWarning: false,
              draftName: null,
              draftPresentation: null,
              draftDescription: null,
              draftSalePrice: null,
              draftUnitCost:
                currentLine.taxSource === 'invoice'
                  ? currentLine.draftUnitCost
                  : (snapshot.unitCost ?? currentLine.draftUnitCost),
              draftTaxId:
                currentLine.taxSource === 'invoice'
                  ? currentLine.draftTaxId
                  : (firstTaxId ?? currentLine.draftTaxId),
              taxSource:
                currentLine.taxSource === 'invoice'
                  ? 'invoice'
                  : firstTaxId
                    ? 'alegra'
                    : currentLine.taxSource,
              webEnrichStatus: shouldEnqueueWeb ? 'pending' : 'idle',
              updatedAt: now,
            })
            .where(and(eq(intakeLines.id, currentLine.id), eq(intakeLines.sessionId, sessionId)))
            .returning()
            .get()

          if (shouldEnqueueWeb) {
            tx.insert(backgroundJobs)
              .values({
                id: randomUUID(),
                sessionId,
                lineId: currentLine.id,
                barcode: targetBarcode,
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
                  lineId: currentLine.id,
                  status: 'pending',
                  lastError: null,
                  updatedAt: now,
                },
              })
              .run()
            shouldNotifyWorker = true
          }

          tx.update(intakeSessions)
            .set({ updatedAt: now })
            .where(eq(intakeSessions.id, sessionId))
            .run()

          const mappedLine = mapIntakeLineRow(updatedRow, rule)
          emittedLine = mappedLine

          return LinkPackagingRuleResponseSchema.parse({
            rule,
            line: mappedLine,
            mergedIntoExistingLine: false,
            removedLineId: null,
          })
        }

        // Not found in Alegra -> update Borrador de Producto in place to EAN_SELLO & enqueue web_enrich for EAN_SELLO
        const oldSuggestion = parseWebSuggestion(currentLine.webSuggestionJson)
        const nextDraftName =
          oldSuggestion && currentLine.draftName === oldSuggestion.title
            ? null
            : currentLine.draftName
        const nextDraftPresentation =
          oldSuggestion && currentLine.draftPresentation === oldSuggestion.presentation
            ? null
            : currentLine.draftPresentation
        const nextDraftDescription =
          oldSuggestion && currentLine.draftDescription === oldSuggestion.description
            ? null
            : currentLine.draftDescription
        const nextDraftSalePrice =
          oldSuggestion && currentLine.draftSalePrice === oldSuggestion.averagePriceCop
            ? null
            : currentLine.draftSalePrice

        const rule = upsertPackagingRule(tx, {
          packBarcode,
          targetBarcode,
          alegraItemId: null,
          unitsPerPack: input.unitsPerPack,
          label: nextLabel,
          now,
        })

        const updatedRow = tx
          .update(intakeLines)
          .set({
            barcode: targetBarcode,
            origin: 'local_draft',
            alegraItemId: null,
            alegraSnapshotJson: null,
            alegraLookupStatus: alegraCheckFailed ? 'pending' : 'no_match',
            alegraLookupError: null,
            scannedQuantity: currentConvertedUnits,
            packScanCount: currentPackCount,
            packagingRuleId: rule.id,
            detectedPackHintJson: null,
            webSuggestionJson: null,
            hasMetadataWarning: false,
            draftName: nextDraftName,
            draftPresentation: nextDraftPresentation,
            draftDescription: nextDraftDescription,
            draftSalePrice: nextDraftSalePrice,
            webEnrichStatus: alegraCheckFailed ? 'idle' : 'pending',
            updatedAt: now,
          })
          .where(and(eq(intakeLines.id, currentLine.id), eq(intakeLines.sessionId, sessionId)))
          .returning()
          .get()

        const nextJobType = alegraCheckFailed ? 'alegra_lookup' : 'web_enrich'
        tx.insert(backgroundJobs)
          .values({
            id: randomUUID(),
            sessionId,
            lineId: currentLine.id,
            barcode: targetBarcode,
            jobType: nextJobType,
            status: 'pending',
            attempts: 0,
            lastError: null,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: [backgroundJobs.sessionId, backgroundJobs.barcode, backgroundJobs.jobType],
            set: {
              lineId: currentLine.id,
              status: 'pending',
              lastError: null,
              updatedAt: now,
            },
          })
          .run()
        shouldNotifyWorker = true

        tx.update(intakeSessions)
          .set({ updatedAt: now })
          .where(eq(intakeSessions.id, sessionId))
          .run()

        const mappedLine = mapIntakeLineRow(updatedRow, rule)
        emittedLine = mappedLine

        return LinkPackagingRuleResponseSchema.parse({
          rule,
          line: mappedLine,
          mergedIntoExistingLine: false,
          removedLineId: null,
        })
      }

      // CASE 2 — Same barcode (targetBarcode === currentLine.barcode): keep webSuggestionJson for prorated pricing
      const rule = upsertPackagingRule(tx, {
        packBarcode,
        targetBarcode,
        alegraItemId: currentLine.alegraItemId ?? currentRule?.alegraItemId ?? null,
        unitsPerPack: input.unitsPerPack,
        label: nextLabel,
        now,
      })

      const updatedRow = tx
        .update(intakeLines)
        .set({
          scannedQuantity: currentConvertedUnits,
          packScanCount: currentPackCount,
          packagingRuleId: rule.id,
          detectedPackHintJson: null,
          updatedAt: now,
        })
        .where(and(eq(intakeLines.id, currentLine.id), eq(intakeLines.sessionId, sessionId)))
        .returning()
        .get()

      tx.update(intakeSessions)
        .set({ updatedAt: now })
        .where(eq(intakeSessions.id, sessionId))
        .run()

      const mappedLine = mapIntakeLineRow(updatedRow, rule)
      emittedLine = mappedLine

      return LinkPackagingRuleResponseSchema.parse({
        rule,
        line: mappedLine,
        mergedIntoExistingLine: false,
        removedLineId: null,
      })
    })

    if (shouldNotifyWorker) {
      worker?.notify()
    }

    if (emittedLine) {
      eventBus.publish(sessionId, {
        type: 'line_updated',
        sessionId,
        line: emittedLine,
        ...(emittedRemovedLineId ? { removedLineId: emittedRemovedLineId } : {}),
        timestamp: new Date().toISOString(),
      })
    }

    return response
  }

  return {
    listPackagingRules,
    linkPackagingRule,
  }
}
