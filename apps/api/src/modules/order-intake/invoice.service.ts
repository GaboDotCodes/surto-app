import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm'
import {
  AiExtractedInvoiceSchema,
  AlegraItemSnapshotSchema,
  ConfirmInvoiceLineMatchResponseSchema,
  IntakeLineInvoiceMatchSchema,
  InvoiceMatchCandidateSchema,
  SupplierInvoiceLineSchema,
  SupplierInvoiceSchema,
  SupplierSkuMappingSchema,
  WebSuggestionSchema,
  type ConfirmInvoiceLineMatchInput,
  type ConfirmInvoiceLineMatchResponse,
  type IntakeLine,
  type IntakeLineInvoiceMatch,
  type IntakeSessionDetail,
  type InvoiceLineMatchType,
  type InvoiceMatchCandidate,
  type InvoiceReconciliationStatus,
  type PackagingRule,
  type SupplierInvoice,
  type SupplierInvoiceLine,
  type SupplierInvoiceSourceType,
  type SupplierSkuMapping,
} from '@surto/shared'
import { AiAssistantError, NoneAiAdapter, type AiAssistantPort } from '../../core/ai/ai-assistant.port.js'
import type { SessionEventBus } from '../../core/events/session-event-bus.js'
import { ApiError } from '../../core/http/error-handler.js'
import { parseDianInvoiceFile, type ParsedDianInvoiceLine } from '../../core/invoice/dian-ubl-parser.js'
import { calculateTitleSimilarity } from '../../core/lookup/title-similarity.js'
import type { DatabaseClient } from '../../db/client.js'
import {
  intakeLines,
  intakeSessions,
  packagingRules,
  supplierInvoiceLines,
  supplierInvoices,
  supplierSkuMappings,
} from '../../db/schema.js'
import type { SettingsService } from '../settings/settings.service.js'
import { mapIntakeLineRow } from './order-intake.repository.js'
import { loadPackagingRuleById, loadPackagingRulesMap, mapPackagingRuleRow } from './packaging-rules.service.js'

export interface UploadSupplierInvoiceInput {
  fileName: string
  mimeType?: string | null
  buffer: Uint8Array
}

export interface InvoiceServiceDeps {
  dbClient: DatabaseClient
  settingsService: SettingsService
  eventBus: SessionEventBus
  aiAssistantPort?: AiAssistantPort
}

export interface InvoiceService {
  uploadSupplierInvoice: (
    sessionId: string,
    input: UploadSupplierInvoiceInput,
  ) => Promise<SupplierInvoice>
  confirmInvoiceLineMatch: (
    sessionId: string,
    invoiceLineId: string,
    input: ConfirmInvoiceLineMatchInput,
  ) => ConfirmInvoiceLineMatchResponse
  syncLineWithInvoice: (sessionId: string, intakeLineId: string) => IntakeLine | null
  hydrateSessionDetail: (detail: IntakeSessionDetail) => IntakeSessionDetail
  hydrateLineInvoiceMatch: (sessionId: string, line: IntakeLine) => IntakeLine
  listSupplierSkuMappings: () => SupplierSkuMapping[]
}

function parseSnapshotName(rawJson: string | null): string | null {
  if (!rawJson) return null
  try {
    const parsed = AlegraItemSnapshotSchema.safeParse(JSON.parse(rawJson) as unknown)
    return parsed.success ? parsed.data.name : null
  } catch {
    return null
  }
}

function parseSuggestionTitle(rawJson: string | null): string | null {
  if (!rawJson) return null
  try {
    const parsed = WebSuggestionSchema.safeParse(JSON.parse(rawJson) as unknown)
    return parsed.success ? parsed.data.title : null
  } catch {
    return null
  }
}

const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.heic', '.heif']

function isPdfOrImageUpload(fileName: string, mimeType: string | null | undefined): boolean {
  const lowerName = fileName.toLowerCase()
  const lowerMime = (mimeType ?? '').toLowerCase()
  if (lowerName.endsWith('.pdf') || lowerMime === 'application/pdf') return true
  if (lowerMime.startsWith('image/')) return true
  return IMAGE_EXTENSIONS.some((ext) => lowerName.endsWith(ext))
}

function resolveDocumentSourceAndMime(
  fileName: string,
  mimeType: string | null | undefined,
): { sourceType: Extract<SupplierInvoiceSourceType, 'pdf' | 'image'>; mimeType: string } {
  const lowerName = fileName.toLowerCase()
  const lowerMime = (mimeType ?? '').trim().toLowerCase()

  if (lowerName.endsWith('.pdf') || lowerMime === 'application/pdf') {
    return { sourceType: 'pdf', mimeType: 'application/pdf' }
  }

  if (lowerMime.startsWith('image/')) {
    return { sourceType: 'image', mimeType: lowerMime }
  }
  if (lowerName.endsWith('.png')) {
    return { sourceType: 'image', mimeType: 'image/png' }
  }
  if (lowerName.endsWith('.webp')) {
    return { sourceType: 'image', mimeType: 'image/webp' }
  }
  return { sourceType: 'image', mimeType: 'image/jpeg' }
}

function isXmlOrZipUpload(
  fileName: string,
  mimeType: string | null | undefined,
  buffer: Uint8Array,
): boolean {
  const lowerName = fileName.toLowerCase()
  const lowerMime = (mimeType ?? '').toLowerCase()
  if (lowerName.endsWith('.xml') || lowerName.endsWith('.zip')) return true
  if (
    lowerMime.includes('xml') ||
    lowerMime.includes('zip') ||
    lowerMime === 'application/octet-stream'
  ) {
    return true
  }
  // ZIP magic bytes PK\x03\x04
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04
  ) {
    return true
  }
  return false
}

function roundMoney(value: number): number {
  return Number(value.toFixed(2))
}

function mapDianTaxPercentToAlegraTaxId(
  taxPercent: number,
  settingsService: SettingsService,
): string | null {
  const settings = settingsService.getOperationalSettings()
  if (Math.abs(taxPercent - 0) < 0.01) {
    return settings.taxZeroId
  }
  if (Math.abs(taxPercent - 5) < 0.01) {
    return settings.taxFiveId
  }
  if (Math.abs(taxPercent - 19) < 0.01) {
    return settings.taxNineteenId
  }
  return null
}

function mapSkuMappingRow(row: typeof supplierSkuMappings.$inferSelect): SupplierSkuMapping {
  return SupplierSkuMappingSchema.parse({
    id: row.id,
    supplierId: row.supplierId,
    supplierSku: row.supplierSku,
    barcode: row.barcode,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  })
}

function computeReconciliationForLine(
  invRow: typeof supplierInvoiceLines.$inferSelect,
  matchedIntakeRow: { scannedQuantity: number } | null,
): {
  reconciliationStatus: InvoiceReconciliationStatus
  scannedComparableQuantity: number
  quantityDifference: number
} {
  if (!matchedIntakeRow || !invRow.matchedIntakeLineId) {
    return {
      reconciliationStatus: 'unmatched_invoice',
      scannedComparableQuantity: 0,
      quantityDifference: roundMoney(-invRow.invoicedQuantity),
    }
  }

  const divisor = invRow.appliedUnitsPerPack > 1 ? invRow.appliedUnitsPerPack : 1
  const scannedComparableQuantity =
    divisor > 1
      ? roundMoney(matchedIntakeRow.scannedQuantity / divisor)
      : matchedIntakeRow.scannedQuantity
  const quantityDifference = roundMoney(scannedComparableQuantity - invRow.invoicedQuantity)

  if (Math.abs(quantityDifference) < 0.001) {
    return {
      reconciliationStatus: 'matched',
      scannedComparableQuantity,
      quantityDifference: 0,
    }
  }

  return {
    reconciliationStatus: quantityDifference < 0 ? 'shortage' : 'excess',
    scannedComparableQuantity,
    quantityDifference,
  }
}

export function createInvoiceService({
  dbClient,
  settingsService,
  eventBus,
  aiAssistantPort = new NoneAiAdapter(),
}: InvoiceServiceDeps): InvoiceService {
  const { db } = dbClient
  type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0]
  type DbReadable = Pick<typeof db, 'select'>

  const assertOpenSession = (runner: DbReadable, sessionId: string) => {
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

  const buildSupplierInvoice = (
    runner: DbReadable,
    invoiceRow: typeof supplierInvoices.$inferSelect,
  ): {
    invoice: SupplierInvoice
    invoiceMatchByLineId: Map<string, IntakeLineInvoiceMatch>
  } => {
    const invLineRows = runner
      .select()
      .from(supplierInvoiceLines)
      .where(eq(supplierInvoiceLines.invoiceId, invoiceRow.id))
      .orderBy(asc(sql`rowid`))
      .all()

    const sessionIntakeRows = runner
      .select({
        id: intakeLines.id,
        barcode: intakeLines.barcode,
        scannedQuantity: intakeLines.scannedQuantity,
        draftName: intakeLines.draftName,
        alegraSnapshotJson: intakeLines.alegraSnapshotJson,
        webSuggestionJson: intakeLines.webSuggestionJson,
      })
      .from(intakeLines)
      .where(eq(intakeLines.sessionId, invoiceRow.sessionId))
      .orderBy(asc(intakeLines.createdAt), asc(sql`${intakeLines}.rowid`))
      .all()

    const intakeById = new Map(sessionIntakeRows.map((row) => [row.id, row]))
    const invoiceMatchByLineId = new Map<string, IntakeLineInvoiceMatch>()

    const mappedLines: SupplierInvoiceLine[] = invLineRows.map((row) => {
      const matchedIntake = row.matchedIntakeLineId
        ? (intakeById.get(row.matchedIntakeLineId) ?? null)
        : null
      const effectiveMatchedLineId = matchedIntake ? row.matchedIntakeLineId : null
      const effectiveMatchType: InvoiceLineMatchType = effectiveMatchedLineId
        ? (row.matchType as InvoiceLineMatchType)
        : 'unmatched'

      const rec = computeReconciliationForLine(
        { ...row, matchedIntakeLineId: effectiveMatchedLineId },
        matchedIntake,
      )

      const mapped = SupplierInvoiceLineSchema.parse({
        id: row.id,
        invoiceId: row.invoiceId,
        lineNumber: row.lineNumber,
        supplierSku: row.supplierSku,
        gtin: row.gtin,
        description: row.description,
        invoicedQuantity: row.invoicedQuantity,
        unitCost: row.unitCost,
        taxPercent: row.taxPercent,
        matchedIntakeLineId: effectiveMatchedLineId,
        matchType: effectiveMatchType,
        proratedUnitCost: effectiveMatchedLineId ? (row.proratedUnitCost ?? row.unitCost) : null,
        appliedUnitsPerPack: effectiveMatchedLineId ? Math.max(1, row.appliedUnitsPerPack) : 1,
        reconciliationStatus: rec.reconciliationStatus,
        scannedComparableQuantity: rec.scannedComparableQuantity,
        quantityDifference: rec.quantityDifference,
      })

      if (effectiveMatchedLineId) {
        invoiceMatchByLineId.set(
          effectiveMatchedLineId,
          IntakeLineInvoiceMatchSchema.parse({
            invoiceLineId: mapped.id,
            matchType: mapped.matchType,
            rawUnitCost: mapped.unitCost,
            proratedUnitCost: mapped.proratedUnitCost ?? mapped.unitCost,
            appliedUnitsPerPack: mapped.appliedUnitsPerPack,
            taxPercent: mapped.taxPercent,
            invoicedQuantity: mapped.invoicedQuantity,
            reconciliationStatus: mapped.reconciliationStatus,
          }),
        )
      }

      return mapped
    })

    const matchedCount = mappedLines.filter((line) => line.matchedIntakeLineId !== null).length
    const unmatchedInvoiceLinesCount = mappedLines.filter(
      (line) => line.reconciliationStatus === 'unmatched_invoice',
    ).length
    const unmatchedScannedLines = sessionIntakeRows
      .filter((row) => !invoiceMatchByLineId.has(row.id))
      .map((row) => ({
        intakeLineId: row.id,
        barcode: row.barcode,
        name:
          row.draftName?.trim() ||
          parseSnapshotName(row.alegraSnapshotJson) ||
          parseSuggestionTitle(row.webSuggestionJson) ||
          null,
        scannedQuantity: row.scannedQuantity,
      }))
    const unmatchedScannedLinesCount = unmatchedScannedLines.length
    const discrepancyCount =
      mappedLines.filter(
        (line) =>
          line.reconciliationStatus === 'shortage' ||
          line.reconciliationStatus === 'excess' ||
          line.reconciliationStatus === 'unmatched_invoice',
      ).length + unmatchedScannedLinesCount

    const invoice = SupplierInvoiceSchema.parse({
      id: invoiceRow.id,
      sessionId: invoiceRow.sessionId,
      sourceType: invoiceRow.sourceType,
      fileName: invoiceRow.fileName,
      supplierId: invoiceRow.supplierId,
      supplierName: invoiceRow.supplierName,
      invoiceNumber: invoiceRow.invoiceNumber,
      issueDate: invoiceRow.issueDate,
      lines: mappedLines,
      reconciliation: {
        totalInvoiceLines: mappedLines.length,
        matchedCount,
        discrepancyCount,
        unmatchedInvoiceLinesCount,
        unmatchedScannedLinesCount,
        unmatchedScannedLines,
        hasDiscrepancies: discrepancyCount > 0,
      },
      createdAt: invoiceRow.createdAt,
      updatedAt: invoiceRow.updatedAt,
    })

    return { invoice, invoiceMatchByLineId }
  }

  const buildMatchSuggestions = (
    lines: IntakeLine[],
    invoice: SupplierInvoice,
  ): Record<string, InvoiceMatchCandidate[]> => {
    const matchedIntakeIds = new Set(
      invoice.lines
        .map((line) => line.matchedIntakeLineId)
        .filter((id): id is string => Boolean(id)),
    )
    const unmatchedInvoiceLines = invoice.lines.filter((line) => line.matchedIntakeLineId === null)
    const suggestions: Record<string, InvoiceMatchCandidate[]> = {}

    if (unmatchedInvoiceLines.length === 0) {
      return suggestions
    }

    for (const intakeLine of lines) {
      if (matchedIntakeIds.has(intakeLine.id)) continue

      const candidateName =
        intakeLine.draftName?.trim() ||
        intakeLine.alegraSnapshot?.name?.trim() ||
        intakeLine.webSuggestion?.title?.trim() ||
        ''

      const scored = unmatchedInvoiceLines
        .map((invLine) => {
          const similarityScore = candidateName
            ? calculateTitleSimilarity(candidateName, invLine.description)
            : 0
          return {
            invLine,
            candidate: InvoiceMatchCandidateSchema.parse({
              invoiceLineId: invLine.id,
              description: invLine.description,
              supplierSku: invLine.supplierSku,
              gtin: invLine.gtin,
              invoicedQuantity: invLine.invoicedQuantity,
              unitCost: invLine.unitCost,
              taxPercent: invLine.taxPercent,
              similarityScore,
            }),
          }
        })
        .sort((a, b) => {
          if (b.candidate.similarityScore !== a.candidate.similarityScore) {
            return b.candidate.similarityScore - a.candidate.similarityScore
          }
          return (a.invLine.lineNumber ?? '').localeCompare(b.invLine.lineNumber ?? '')
        })

      const positiveMatches = scored.filter((entry) => entry.candidate.similarityScore > 0)
      const chosen =
        positiveMatches.length > 0 ? positiveMatches.slice(0, 5) : scored.slice(0, 5)

      suggestions[intakeLine.id] = chosen.map((entry) => entry.candidate)
    }

    return suggestions
  }

  const applyInvoiceMatchToLineTx = (
    tx: DbTx,
    params: {
      sessionId: string
      invRow: typeof supplierInvoiceLines.$inferSelect
      intakeRow: typeof intakeLines.$inferSelect
      matchType: Exclude<InvoiceLineMatchType, 'unmatched'>
      appliedUnitsPerPack: number
      now: string
    },
  ): typeof intakeLines.$inferSelect => {
    const units = Math.max(1, params.appliedUnitsPerPack)
    const proratedUnitCost =
      units > 1 ? roundMoney(params.invRow.unitCost / units) : roundMoney(params.invRow.unitCost)
    const mappedTaxId = mapDianTaxPercentToAlegraTaxId(params.invRow.taxPercent, settingsService)

    tx.update(supplierInvoiceLines)
      .set({
        matchedIntakeLineId: params.intakeRow.id,
        matchType: params.matchType,
        proratedUnitCost,
        appliedUnitsPerPack: units,
        updatedAt: params.now,
      })
      .where(eq(supplierInvoiceLines.id, params.invRow.id))
      .run()

    const updatedIntakeRow = tx
      .update(intakeLines)
      .set({
        draftUnitCost: proratedUnitCost,
        draftTaxId: mappedTaxId,
        taxSource: 'invoice',
        aiTaxSuggestionJson: null,
        updatedAt: params.now,
      })
      .where(and(eq(intakeLines.id, params.intakeRow.id), eq(intakeLines.sessionId, params.sessionId)))
      .returning()
      .get()

    return updatedIntakeRow
  }

  const runAutoMatchTx = (
    tx: DbTx,
    invoiceRow: typeof supplierInvoices.$inferSelect,
    options: { onlyIntakeLineId?: string; now: string },
  ): {
    updatedIntakeRows: Array<{ row: typeof intakeLines.$inferSelect; rule: PackagingRule | null }>
    matchedDelta: number
  } => {
    // Normalize any orphaned rows whose matchedIntakeLineId was cleared by FK ON DELETE SET NULL
    tx.update(supplierInvoiceLines)
      .set({
        matchType: 'unmatched',
        proratedUnitCost: null,
        appliedUnitsPerPack: 1,
      })
      .where(
        and(
          eq(supplierInvoiceLines.invoiceId, invoiceRow.id),
          isNull(supplierInvoiceLines.matchedIntakeLineId),
          ne(supplierInvoiceLines.matchType, 'unmatched'),
        ),
      )
      .run()

    const allInvLines = tx
      .select()
      .from(supplierInvoiceLines)
      .where(eq(supplierInvoiceLines.invoiceId, invoiceRow.id))
      .orderBy(asc(sql`rowid`))
      .all()

    const sessionIntakeRows = tx
      .select()
      .from(intakeLines)
      .where(eq(intakeLines.sessionId, invoiceRow.sessionId))
      .all()

    const rulesById = loadPackagingRulesMap(
      tx,
      sessionIntakeRows.map((row) => row.packagingRuleId),
    )

    // Also load any packaging rules targeting session barcodes (in case operator scanned seal directly)
    const sessionBarcodes = sessionIntakeRows.map((row) => row.barcode)
    const rulesByTargetBarcode = new Map<string, PackagingRule[]>()
    if (sessionBarcodes.length > 0) {
      const targetRuleRows = tx
        .select()
        .from(packagingRules)
        .where(inArray(packagingRules.targetBarcode, sessionBarcodes))
        .all()
      for (const row of targetRuleRows) {
        const mapped = mapPackagingRuleRow(row)
        const list = rulesByTargetBarcode.get(mapped.targetBarcode) ?? []
        list.push(mapped)
        rulesByTargetBarcode.set(mapped.targetBarcode, list)
      }
    }

    const skuMappingBySku = new Map<string, string>()
    if (invoiceRow.supplierId) {
      const mappingRows = tx
        .select()
        .from(supplierSkuMappings)
        .where(eq(supplierSkuMappings.supplierId, invoiceRow.supplierId))
        .all()
      for (const row of mappingRows) {
        skuMappingBySku.set(row.supplierSku.trim(), row.barcode.trim())
      }
    }

    const updatedIntakeRows: Array<{
      row: typeof intakeLines.$inferSelect
      rule: PackagingRule | null
    }> = []
    let matchedDelta = 0

    // If a single line just had a Regla de Empaque linked and already has an invoice match, re-evaluate proration
    if (options.onlyIntakeLineId) {
      const targetRow = sessionIntakeRows.find((row) => row.id === options.onlyIntakeLineId)
      const existingInvMatch = allInvLines.find(
        (inv) => inv.matchedIntakeLineId === options.onlyIntakeLineId,
      )
      if (targetRow && existingInvMatch) {
        const rule = targetRow.packagingRuleId ? (rulesById.get(targetRow.packagingRuleId) ?? null) : null
        if (rule && rule.unitsPerPack > 1) {
          const invCodes = [existingInvMatch.gtin?.trim(), existingInvMatch.supplierSku?.trim()].filter(
            (code): code is string => Boolean(code),
          )
          const mappedCode = existingInvMatch.supplierSku
            ? skuMappingBySku.get(existingInvMatch.supplierSku.trim())
            : undefined
          if (mappedCode) invCodes.push(mappedCode)

          const matchesPack =
            rule.packBarcode === targetRow.barcode ||
            invCodes.includes(rule.packBarcode) ||
            existingInvMatch.matchType === 'confirmed'

          const desiredUnits = matchesPack ? rule.unitsPerPack : 1
          const expectedProrated =
            desiredUnits > 1
              ? roundMoney(existingInvMatch.unitCost / desiredUnits)
              : roundMoney(existingInvMatch.unitCost)

          if (
            existingInvMatch.appliedUnitsPerPack !== desiredUnits ||
            existingInvMatch.proratedUnitCost !== expectedProrated ||
            targetRow.draftUnitCost !== expectedProrated
          ) {
            const refreshed = applyInvoiceMatchToLineTx(tx, {
              sessionId: invoiceRow.sessionId,
              invRow: existingInvMatch,
              intakeRow: targetRow,
              matchType:
                existingInvMatch.matchType === 'unmatched'
                  ? 'exact'
                  : (existingInvMatch.matchType as Exclude<InvoiceLineMatchType, 'unmatched'>),
              appliedUnitsPerPack: desiredUnits,
              now: options.now,
            })
            updatedIntakeRows.push({ row: refreshed, rule })
            matchedDelta += 1
          }
        }
        return { updatedIntakeRows, matchedDelta }
      }
    }

    const alreadyMatchedIntakeIds = new Set(
      allInvLines
        .map((inv) => inv.matchedIntakeLineId)
        .filter((id): id is string => Boolean(id)),
    )

    const candidateIntakeRows = sessionIntakeRows.filter((row) => {
      if (alreadyMatchedIntakeIds.has(row.id)) return false
      if (options.onlyIntakeLineId && row.id !== options.onlyIntakeLineId) return false
      return true
    })

    if (candidateIntakeRows.length === 0) {
      return { updatedIntakeRows, matchedDelta }
    }

    const getRulesForIntakeLine = (row: typeof intakeLines.$inferSelect): PackagingRule[] => {
      const rules: PackagingRule[] = []
      const direct = row.packagingRuleId ? rulesById.get(row.packagingRuleId) : undefined
      if (direct) rules.push(direct)
      for (const targetRule of rulesByTargetBarcode.get(row.barcode) ?? []) {
        if (!rules.some((r) => r.id === targetRule.id)) {
          rules.push(targetRule)
        }
      }
      return rules
    }

    const findMatchForBarcode = (
      code: string,
    ): {
      intakeRow: typeof intakeLines.$inferSelect
      appliedUnitsPerPack: number
      primaryRule: PackagingRule | null
    } | null => {
      // Check packBarcode matches first (so box-level invoice lines prorate cleanly)
      for (const intakeRow of candidateIntakeRows) {
        if (alreadyMatchedIntakeIds.has(intakeRow.id)) continue
        const rules = getRulesForIntakeLine(intakeRow)
        const matchingPackRule = rules.find((rule) => rule.packBarcode === code)
        if (matchingPackRule) {
          return {
            intakeRow,
            appliedUnitsPerPack: matchingPackRule.unitsPerPack,
            primaryRule: intakeRow.packagingRuleId
              ? (rulesById.get(intakeRow.packagingRuleId) ?? matchingPackRule)
              : matchingPackRule,
          }
        }
      }

      // Check direct retail barcode matches
      for (const intakeRow of candidateIntakeRows) {
        if (alreadyMatchedIntakeIds.has(intakeRow.id)) continue
        if (intakeRow.barcode === code) {
          const directRule = intakeRow.packagingRuleId
            ? (rulesById.get(intakeRow.packagingRuleId) ?? null)
            : null
          const isSameBarcodePack = Boolean(
            directRule && directRule.packBarcode === intakeRow.barcode && directRule.unitsPerPack > 1,
          )
          return {
            intakeRow,
            appliedUnitsPerPack: isSameBarcodePack && directRule ? directRule.unitsPerPack : 1,
            primaryRule: directRule,
          }
        }
      }

      return null
    }

    const unmatchedInvLines = allInvLines.filter((inv) => inv.matchedIntakeLineId === null)

    // Pass 1: Priority 1 — Exact match by GTIN or supplierSku
    const stillUnmatchedAfterExact: Array<typeof supplierInvoiceLines.$inferSelect> = []

    for (const invRow of unmatchedInvLines) {
      const gtin = invRow.gtin?.trim() || null
      const sku = invRow.supplierSku?.trim() || null

      const exactMatch =
        (gtin ? findMatchForBarcode(gtin) : null) ?? (sku ? findMatchForBarcode(sku) : null)

      if (exactMatch) {
        alreadyMatchedIntakeIds.add(exactMatch.intakeRow.id)
        const updatedRow = applyInvoiceMatchToLineTx(tx, {
          sessionId: invoiceRow.sessionId,
          invRow,
          intakeRow: exactMatch.intakeRow,
          matchType: 'exact',
          appliedUnitsPerPack: exactMatch.appliedUnitsPerPack,
          now: options.now,
        })
        updatedIntakeRows.push({ row: updatedRow, rule: exactMatch.primaryRule })
        matchedDelta += 1
      } else {
        stillUnmatchedAfterExact.push(invRow)
      }
    }

    // Pass 2: Priority 2 — Supplier SKU Mapping match
    if (invoiceRow.supplierId && skuMappingBySku.size > 0) {
      for (const invRow of stillUnmatchedAfterExact) {
        const sku = invRow.supplierSku?.trim()
        if (!sku) continue
        const mappedBarcode = skuMappingBySku.get(sku)
        if (!mappedBarcode) continue

        const mappedMatch = findMatchForBarcode(mappedBarcode)
        if (mappedMatch) {
          alreadyMatchedIntakeIds.add(mappedMatch.intakeRow.id)
          const updatedRow = applyInvoiceMatchToLineTx(tx, {
            sessionId: invoiceRow.sessionId,
            invRow,
            intakeRow: mappedMatch.intakeRow,
            matchType: 'mapped',
            appliedUnitsPerPack: mappedMatch.appliedUnitsPerPack,
            now: options.now,
          })
          updatedIntakeRows.push({ row: updatedRow, rule: mappedMatch.primaryRule })
          matchedDelta += 1
        }
      }
    }

    return { updatedIntakeRows, matchedDelta }
  }

  const uploadSupplierInvoice = async (
    sessionId: string,
    input: UploadSupplierInvoiceInput,
  ): Promise<SupplierInvoice> => {
    const fileName = input.fileName.trim() || 'factura.xml'

    // Check session existence & open status before parsing/rejecting file type
    assertOpenSession(db, sessionId)

    let parsed: {
      sourceType: SupplierInvoiceSourceType
      supplierId: string | null
      supplierName: string | null
      invoiceNumber: string | null
      issueDate: string | null
      lines: ParsedDianInvoiceLine[]
    }

    if (isPdfOrImageUpload(fileName, input.mimeType)) {
      if (!aiAssistantPort.isConfigured) {
        throw new ApiError(
          422,
          'AI_PROVIDER_REQUIRED',
          'La carga de facturas en PDF o imagen requiere configurar un proveedor de IA (LLM_PROVIDER). Las facturas electrónicas XML/ZIP DIAN siguen disponibles sin IA.',
        )
      }

      const { sourceType, mimeType } = resolveDocumentSourceAndMime(fileName, input.mimeType)
      const base64Data = Buffer.from(input.buffer).toString('base64')

      try {
        const extractedRaw = await aiAssistantPort.extractInvoiceFromDocument({
          fileName,
          mimeType,
          base64Data,
        })
        const extracted = AiExtractedInvoiceSchema.parse(extractedRaw)
        parsed = {
          sourceType,
          supplierId: extracted.supplierId,
          supplierName: extracted.supplierName,
          invoiceNumber: extracted.invoiceNumber,
          issueDate: extracted.issueDate,
          lines: extracted.lines.map((line, index) => ({
            lineNumber: line.lineNumber ?? String(index + 1),
            supplierSku: line.supplierSku,
            gtin: line.gtin,
            description: line.description,
            invoicedQuantity: line.invoicedQuantity,
            unitCost: roundMoney(line.unitCost),
            taxPercent: roundMoney(line.taxPercent),
          })),
        }
      } catch (error) {
        if (error instanceof ApiError) throw error
        if (error instanceof AiAssistantError) {
          throw new ApiError(
            error.code === 'INVALID_RESPONSE' ? 422 : 502,
            'UPSTREAM_ERROR',
            error.message,
          )
        }
        throw new ApiError(
          502,
          'UPSTREAM_ERROR',
          'No fue posible extraer las Líneas de Factura desde el PDF o imagen con el proveedor de IA',
        )
      }
    } else if (isXmlOrZipUpload(fileName, input.mimeType, input.buffer)) {
      parsed = parseDianInvoiceFile(fileName, input.buffer)
    } else {
      throw new ApiError(
        400,
        'VALIDATION_ERROR',
        'Formato de archivo no soportado. Sube una Factura de Proveedor en formato XML UBL 2.1, ZIP DIAN o PDF/imagen (con IA configurada).',
      )
    }

    const now = new Date().toISOString()

    let builtInvoice!: SupplierInvoice
    let emittedLines: IntakeLine[] = []

    db.transaction((tx) => {
      assertOpenSession(tx, sessionId)

      // Replace any previous invoice attached to this open session
      tx.delete(supplierInvoices).where(eq(supplierInvoices.sessionId, sessionId)).run()

      const invoiceId = randomUUID()
      const insertedInvoice = tx
        .insert(supplierInvoices)
        .values({
          id: invoiceId,
          sessionId,
          sourceType: parsed.sourceType,
          fileName,
          supplierId: parsed.supplierId,
          supplierName: parsed.supplierName,
          invoiceNumber: parsed.invoiceNumber,
          issueDate: parsed.issueDate,
          createdAt: now,
          updatedAt: now,
        })
        .returning()
        .get()

      for (const parsedLine of parsed.lines) {
        tx.insert(supplierInvoiceLines)
          .values({
            id: randomUUID(),
            invoiceId,
            lineNumber: parsedLine.lineNumber,
            supplierSku: parsedLine.supplierSku,
            gtin: parsedLine.gtin,
            description: parsedLine.description,
            invoicedQuantity: parsedLine.invoicedQuantity,
            unitCost: parsedLine.unitCost,
            taxPercent: parsedLine.taxPercent,
            matchedIntakeLineId: null,
            matchType: 'unmatched',
            proratedUnitCost: null,
            appliedUnitsPerPack: 1,
            createdAt: now,
            updatedAt: now,
          })
          .run()
      }

      const { updatedIntakeRows } = runAutoMatchTx(tx, insertedInvoice, { now })

      tx.update(intakeSessions)
        .set({ updatedAt: now })
        .where(eq(intakeSessions.id, sessionId))
        .run()

      const built = buildSupplierInvoice(tx, insertedInvoice)
      builtInvoice = built.invoice
      emittedLines = updatedIntakeRows.map(({ row, rule }) => ({
        ...mapIntakeLineRow(row, rule),
        invoiceMatch: built.invoiceMatchByLineId.get(row.id) ?? null,
      }))
    })

    for (const line of emittedLines) {
      eventBus.publish(sessionId, {
        type: 'line_updated',
        sessionId,
        line,
        timestamp: now,
      })
    }

    eventBus.publish(sessionId, {
      type: 'invoice_matched',
      sessionId,
      invoiceId: builtInvoice.id,
      matchedCount: builtInvoice.reconciliation.matchedCount,
      timestamp: now,
    })

    return builtInvoice
  }

  const confirmInvoiceLineMatch = (
    sessionId: string,
    invoiceLineId: string,
    input: ConfirmInvoiceLineMatchInput,
  ): ConfirmInvoiceLineMatchResponse => {
    const now = new Date().toISOString()

    let result!: ConfirmInvoiceLineMatchResponse

    db.transaction((tx) => {
      assertOpenSession(tx, sessionId)

      const invoiceRow = tx
        .select()
        .from(supplierInvoices)
        .where(eq(supplierInvoices.sessionId, sessionId))
        .get()

      if (!invoiceRow) {
        throw new ApiError(
          404,
          'NOT_FOUND',
          'La Sesión de Ingreso no tiene una Factura de Proveedor adjunta',
        )
      }

      const invLineRow = tx
        .select()
        .from(supplierInvoiceLines)
        .where(
          and(
            eq(supplierInvoiceLines.id, invoiceLineId),
            eq(supplierInvoiceLines.invoiceId, invoiceRow.id),
          ),
        )
        .get()

      if (!invLineRow) {
        throw new ApiError(404, 'NOT_FOUND', 'Línea de Factura no encontrada')
      }

      const intakeRow = tx
        .select()
        .from(intakeLines)
        .where(and(eq(intakeLines.id, input.intakeLineId), eq(intakeLines.sessionId, sessionId)))
        .get()

      if (!intakeRow) {
        throw new ApiError(404, 'NOT_FOUND', 'Línea de Ingreso no encontrada')
      }

      // Unlink any other invoice line previously attached to the same intake line
      tx.update(supplierInvoiceLines)
        .set({
          matchedIntakeLineId: null,
          matchType: 'unmatched',
          proratedUnitCost: null,
          appliedUnitsPerPack: 1,
          updatedAt: now,
        })
        .where(
          and(
            eq(supplierInvoiceLines.invoiceId, invoiceRow.id),
            eq(supplierInvoiceLines.matchedIntakeLineId, intakeRow.id),
            ne(supplierInvoiceLines.id, invLineRow.id),
          ),
        )
        .run()

      const packagingRule = loadPackagingRuleById(tx, intakeRow.packagingRuleId)
      const hasPackRule = Boolean(packagingRule && packagingRule.unitsPerPack > 1)
      const shouldProrate =
        input.prorateByPack !== undefined ? input.prorateByPack && hasPackRule : hasPackRule
      const appliedUnitsPerPack =
        shouldProrate && packagingRule ? packagingRule.unitsPerPack : 1

      const updatedIntakeRow = applyInvoiceMatchToLineTx(tx, {
        sessionId,
        invRow: invLineRow,
        intakeRow,
        matchType: 'confirmed',
        appliedUnitsPerPack,
        now,
      })

      let savedMapping: SupplierSkuMapping | null = null
      const supplierId = invoiceRow.supplierId?.trim() || null
      const supplierSku = invLineRow.supplierSku?.trim() || null

      if (input.rememberMapping && supplierId && supplierSku) {
        const barcodeToRemember =
          appliedUnitsPerPack > 1 && packagingRule?.packBarcode
            ? packagingRule.packBarcode
            : intakeRow.barcode

        const mappingRow = tx
          .insert(supplierSkuMappings)
          .values({
            id: randomUUID(),
            supplierId,
            supplierSku,
            barcode: barcodeToRemember,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: [supplierSkuMappings.supplierId, supplierSkuMappings.supplierSku],
            set: {
              barcode: barcodeToRemember,
              updatedAt: now,
            },
          })
          .returning()
          .get()

        savedMapping = mapSkuMappingRow(mappingRow)
      }

      tx.update(supplierInvoices)
        .set({ updatedAt: now })
        .where(eq(supplierInvoices.id, invoiceRow.id))
        .run()

      tx.update(intakeSessions)
        .set({ updatedAt: now })
        .where(eq(intakeSessions.id, sessionId))
        .run()

      const built = buildSupplierInvoice(tx, { ...invoiceRow, updatedAt: now })
      const hydratedLine: IntakeLine = {
        ...mapIntakeLineRow(updatedIntakeRow, packagingRule),
        invoiceMatch: built.invoiceMatchByLineId.get(updatedIntakeRow.id) ?? null,
      }

      result = ConfirmInvoiceLineMatchResponseSchema.parse({
        invoice: built.invoice,
        line: hydratedLine,
        savedMapping,
      })
    })

    eventBus.publish(sessionId, {
      type: 'line_updated',
      sessionId,
      line: result.line,
      timestamp: now,
    })
    eventBus.publish(sessionId, {
      type: 'invoice_matched',
      sessionId,
      invoiceId: result.invoice.id,
      matchedCount: result.invoice.reconciliation.matchedCount,
      timestamp: now,
    })

    return result
  }

  const syncLineWithInvoice = (sessionId: string, intakeLineId: string): IntakeLine | null => {
    const invoiceRow = db
      .select()
      .from(supplierInvoices)
      .where(eq(supplierInvoices.sessionId, sessionId))
      .get()

    if (!invoiceRow) return null

    const now = new Date().toISOString()
    let hydratedLine: IntakeLine | null = null
    let matchedCount = 0
    let didUpdate = false

    db.transaction((tx) => {
      const currentInvoice = tx
        .select()
        .from(supplierInvoices)
        .where(eq(supplierInvoices.sessionId, sessionId))
        .get()
      if (!currentInvoice) return

      const { updatedIntakeRows, matchedDelta } = runAutoMatchTx(tx, currentInvoice, {
        onlyIntakeLineId: intakeLineId,
        now,
      })

      const built = buildSupplierInvoice(tx, currentInvoice)
      matchedCount = built.invoice.reconciliation.matchedCount

      if (updatedIntakeRows.length > 0 && matchedDelta > 0) {
        didUpdate = true
        const { row, rule } = updatedIntakeRows[0]!
        hydratedLine = {
          ...mapIntakeLineRow(row, rule),
          invoiceMatch: built.invoiceMatchByLineId.get(row.id) ?? null,
        }
      } else {
        // Even if already matched (e.g. re-scan incremented scannedQuantity), refresh invoiceMatch reconciliation
        const currentRow = tx
          .select()
          .from(intakeLines)
          .where(and(eq(intakeLines.id, intakeLineId), eq(intakeLines.sessionId, sessionId)))
          .get()
        if (currentRow) {
          const invoiceMatch = built.invoiceMatchByLineId.get(currentRow.id) ?? null
          if (invoiceMatch) {
            hydratedLine = {
              ...mapIntakeLineRow(currentRow, loadPackagingRuleById(tx, currentRow.packagingRuleId)),
              invoiceMatch,
            }
          }
        }
      }
    })

    if (didUpdate && hydratedLine) {
      eventBus.publish(sessionId, {
        type: 'line_updated',
        sessionId,
        line: hydratedLine,
        timestamp: now,
      })
      eventBus.publish(sessionId, {
        type: 'invoice_matched',
        sessionId,
        invoiceId: invoiceRow.id,
        matchedCount,
        timestamp: now,
      })
    }

    return hydratedLine
  }

  const hydrateSessionDetail = (detail: IntakeSessionDetail): IntakeSessionDetail => {
    const invoiceRow = db
      .select()
      .from(supplierInvoices)
      .where(eq(supplierInvoices.sessionId, detail.id))
      .get()

    if (!invoiceRow) {
      return {
        ...detail,
        supplierInvoice: null,
        invoiceMatchSuggestions: {},
      }
    }

    const { invoice, invoiceMatchByLineId } = buildSupplierInvoice(db, invoiceRow)
    const linesWithInvoiceMatch = detail.lines.map((line) => ({
      ...line,
      invoiceMatch: invoiceMatchByLineId.get(line.id) ?? null,
    }))
    const suggestions = buildMatchSuggestions(linesWithInvoiceMatch, invoice)

    return {
      ...detail,
      lines: linesWithInvoiceMatch,
      supplierInvoice: invoice,
      invoiceMatchSuggestions: suggestions,
    }
  }

  const hydrateLineInvoiceMatch = (sessionId: string, line: IntakeLine): IntakeLine => {
    const invoiceRow = db
      .select()
      .from(supplierInvoices)
      .where(eq(supplierInvoices.sessionId, sessionId))
      .get()

    if (!invoiceRow) return line

    const { invoiceMatchByLineId } = buildSupplierInvoice(db, invoiceRow)
    const match = invoiceMatchByLineId.get(line.id) ?? null
    return {
      ...line,
      invoiceMatch: match,
    }
  }

  const listSupplierSkuMappings = (): SupplierSkuMapping[] => {
    const rows = db
      .select()
      .from(supplierSkuMappings)
      .orderBy(desc(supplierSkuMappings.updatedAt), desc(sql`${supplierSkuMappings}.rowid`))
      .all()

    return rows.map(mapSkuMappingRow)
  }

  return {
    uploadSupplierInvoice,
    confirmInvoiceLineMatch,
    syncLineWithInvoice,
    hydrateSessionDetail,
    hydrateLineInvoiceMatch,
    listSupplierSkuMappings,
  }
}
