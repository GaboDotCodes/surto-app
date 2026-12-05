import { randomUUID } from 'node:crypto'
import { and, asc, eq, sql } from 'drizzle-orm'
import {
  AiTaxSuggestionSchema,
  AlegraItemSnapshotSchema,
  DEFAULT_METADATA_SIMILARITY_THRESHOLD,
  WebSuggestionSchema,
  type DianTaxPercent,
  type IntakeLine,
  type OperationalSettings,
  type WebSuggestion,
} from '@surto/shared'
import { NoneAiAdapter, type AiAssistantPort } from '../../core/ai/ai-assistant.port.js'
import type { AlegraPort } from '../../core/alegra/alegra.port.js'
import type { SessionEventBus } from '../../core/events/session-event-bus.js'
import {
  NoneProductLookupAdapter,
  type ProductLookupPort,
} from '../../core/lookup/product-lookup.port.js'
import { evaluateMetadataWarning } from '../../core/lookup/title-similarity.js'
import type { DatabaseClient } from '../../db/client.js'
import { backgroundJobs, intakeLines, intakeSessions, packagingRules } from '../../db/schema.js'
import { toAlegraSnapshot } from './alegra-snapshot.js'
import { mapIntakeLineRow } from './order-intake.repository.js'
import { loadPackagingRuleById } from './packaging-rules.service.js'

export type BackgroundJobType = 'alegra_lookup' | 'web_enrich'

export interface IntakeWorkerDeps {
  dbClient: DatabaseClient
  alegraPort: AlegraPort
  productLookupPort?: ProductLookupPort
  aiAssistantPort?: AiAssistantPort
  getOperationalSettings?: () => OperationalSettings
  getMetadataSimilarityThreshold?: () => number
  eventBus: SessionEventBus
  maxConcurrency?: number
}

export interface IntakeWorker {
  start: () => void
  stop: () => Promise<void>
  notify: () => void
  waitForIdle: () => Promise<void>
}

interface ClaimedJob {
  id: string
  sessionId: string
  lineId: string
  barcode: string
  jobType: BackgroundJobType
}

function isBackgroundJobType(value: string): value is BackgroundJobType {
  return value === 'alegra_lookup' || value === 'web_enrich'
}

function toSafeErrorMessage(error: unknown, fallback = 'Error al consultar Alegra'): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim().slice(0, 240)
  }
  return fallback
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

function mapDianPercentToAlegraTaxId(
  taxPercent: DianTaxPercent,
  settings: OperationalSettings | null,
): string | null {
  if (!settings) return null
  if (taxPercent === 0) return settings.taxZeroId
  if (taxPercent === 5) return settings.taxFiveId
  return settings.taxNineteenId
}

export function createIntakeWorker({
  dbClient,
  alegraPort,
  productLookupPort = new NoneProductLookupAdapter(),
  aiAssistantPort = new NoneAiAdapter(),
  getOperationalSettings,
  getMetadataSimilarityThreshold = () => DEFAULT_METADATA_SIMILARITY_THRESHOLD,
  eventBus,
  maxConcurrency = 3,
}: IntakeWorkerDeps): IntakeWorker {
  const { db, sqlite } = dbClient
  const concurrencyLimit = Math.max(1, maxConcurrency)

  let running = false
  let drainScheduled = false
  let activeCount = 0
  const inFlightTasks = new Set<Promise<void>>()
  const idleWaiters: Array<() => void> = []

  const isDbOpen = () => sqlite.open

  const hasPendingOpenJobs = (): boolean => {
    if (!isDbOpen()) return false
    const row = db
      .select({ id: backgroundJobs.id })
      .from(backgroundJobs)
      .innerJoin(intakeSessions, eq(intakeSessions.id, backgroundJobs.sessionId))
      .where(and(eq(backgroundJobs.status, 'pending'), eq(intakeSessions.status, 'open')))
      .limit(1)
      .get()
    return Boolean(row)
  }

  const checkIdle = () => {
    if (idleWaiters.length === 0) return
    const isIdle = !drainScheduled && activeCount === 0 && (!running || !hasPendingOpenJobs())
    if (!isIdle) return
    while (idleWaiters.length > 0) {
      idleWaiters.shift()?.()
    }
  }

  const recoverPendingJobsOnStartup = () => {
    if (!isDbOpen()) return
    const now = new Date().toISOString()

    db.transaction((tx) => {
      // Reset any jobs left in 'running' state after an abrupt process shutdown
      const openRunningJobs = tx
        .select({ id: backgroundJobs.id })
        .from(backgroundJobs)
        .innerJoin(intakeSessions, eq(intakeSessions.id, backgroundJobs.sessionId))
        .where(and(eq(backgroundJobs.status, 'running'), eq(intakeSessions.status, 'open')))
        .all()

      for (const job of openRunningJobs) {
        tx.update(backgroundJobs)
          .set({ status: 'pending', updatedAt: now })
          .where(eq(backgroundJobs.id, job.id))
          .run()
      }

      // Defensively ensure every line in an open session marked 'pending' has an enqueued job
      const orphanedPendingLines = tx
        .select({
          id: intakeLines.id,
          sessionId: intakeLines.sessionId,
          barcode: intakeLines.barcode,
        })
        .from(intakeLines)
        .innerJoin(intakeSessions, eq(intakeSessions.id, intakeLines.sessionId))
        .where(and(eq(intakeLines.alegraLookupStatus, 'pending'), eq(intakeSessions.status, 'open')))
        .all()

      for (const line of orphanedPendingLines) {
        tx.insert(backgroundJobs)
          .values({
            id: randomUUID(),
            sessionId: line.sessionId,
            lineId: line.id,
            barcode: line.barcode,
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

      const orphanedWebPendingLines = tx
        .select({
          id: intakeLines.id,
          sessionId: intakeLines.sessionId,
          barcode: intakeLines.barcode,
        })
        .from(intakeLines)
        .innerJoin(intakeSessions, eq(intakeSessions.id, intakeLines.sessionId))
        .where(and(eq(intakeLines.webEnrichStatus, 'pending'), eq(intakeSessions.status, 'open')))
        .all()

      for (const line of orphanedWebPendingLines) {
        tx.insert(backgroundJobs)
          .values({
            id: randomUUID(),
            sessionId: line.sessionId,
            lineId: line.id,
            barcode: line.barcode,
            jobType: 'web_enrich',
            status: 'pending',
            attempts: 0,
            lastError: null,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing()
          .run()
      }
    })
  }

  const claimNextJob = (): ClaimedJob | null => {
    if (!isDbOpen()) return null

    return db.transaction((tx) => {
      const candidate = tx
        .select({
          id: backgroundJobs.id,
          sessionId: backgroundJobs.sessionId,
          lineId: backgroundJobs.lineId,
          barcode: backgroundJobs.barcode,
          jobType: backgroundJobs.jobType,
        })
        .from(backgroundJobs)
        .innerJoin(intakeSessions, eq(intakeSessions.id, backgroundJobs.sessionId))
        .where(and(eq(backgroundJobs.status, 'pending'), eq(intakeSessions.status, 'open')))
        .orderBy(asc(backgroundJobs.createdAt), asc(sql`${backgroundJobs}.rowid`))
        .limit(1)
        .get()

      if (!candidate) return null

      const now = new Date().toISOString()
      if (!isBackgroundJobType(candidate.jobType)) {
        tx.update(backgroundJobs)
          .set({
            status: 'failed',
            lastError: `Tipo de trabajo desconocido: ${candidate.jobType}`,
            updatedAt: now,
          })
          .where(eq(backgroundJobs.id, candidate.id))
          .run()
        return null
      }

      tx.update(backgroundJobs)
        .set({
          status: 'running',
          attempts: sql`${backgroundJobs.attempts} + 1`,
          updatedAt: now,
        })
        .where(eq(backgroundJobs.id, candidate.id))
        .run()

      return {
        ...candidate,
        jobType: candidate.jobType,
      }
    })
  }

  const processAlegraLookup = async (job: ClaimedJob): Promise<void> => {
    if (!isDbOpen()) return

    // Skip if line was already deleted or its barcode changed (e.g., linked to EAN_SELLO)
    const preCheck = db
      .select({ id: intakeLines.id, barcode: intakeLines.barcode })
      .from(intakeLines)
      .where(and(eq(intakeLines.id, job.lineId), eq(intakeLines.sessionId, job.sessionId)))
      .get()

    if (!preCheck || preCheck.barcode !== job.barcode) {
      return
    }

    try {
      const found = await alegraPort.findItemByReference(job.barcode)
      if (!isDbOpen()) return

      const now = new Date().toISOString()
      let updatedLine: IntakeLine | null = null

      db.transaction((tx) => {
        const current = tx
          .select()
          .from(intakeLines)
          .where(and(eq(intakeLines.id, job.lineId), eq(intakeLines.sessionId, job.sessionId)))
          .get()

        if (!current || current.barcode !== job.barcode) {
          return
        }

        const sessionRow = tx
          .select({ enrichExistingEnabled: intakeSessions.enrichExistingEnabled })
          .from(intakeSessions)
          .where(eq(intakeSessions.id, job.sessionId))
          .get()

        if (found) {
          const snapshot = toAlegraSnapshot(found)
          const firstTaxId = snapshot.taxes[0]?.id ?? null
          const nextDraftUnitCost =
            current.draftUnitCost === null && snapshot.unitCost !== null
              ? snapshot.unitCost
              : current.draftUnitCost
          const nextDraftTaxId =
            current.draftTaxId === null && firstTaxId !== null ? firstTaxId : current.draftTaxId
          const nextTaxSource =
            current.draftTaxId === null && firstTaxId !== null ? 'alegra' : current.taxSource
          const shouldEnqueueWeb =
            Boolean(sessionRow?.enrichExistingEnabled) && current.webEnrichStatus !== 'ready'

          // CRITICAL: Never overwrite scannedQuantity or syncedQuantity!
          const updatedRow = tx
            .update(intakeLines)
            .set({
              origin: 'alegra_existing',
              alegraItemId: found.id,
              alegraLookupStatus: 'ready',
              alegraLookupError: null,
              alegraSnapshotJson: JSON.stringify(snapshot),
              webEnrichStatus: shouldEnqueueWeb ? 'pending' : current.webEnrichStatus,
              draftUnitCost: nextDraftUnitCost,
              draftTaxId: nextDraftTaxId,
              taxSource: nextTaxSource,
              updatedAt: now,
            })
            .where(and(eq(intakeLines.id, job.lineId), eq(intakeLines.sessionId, job.sessionId)))
            .returning()
            .get()

          if (shouldEnqueueWeb) {
            tx.insert(backgroundJobs)
              .values({
                id: randomUUID(),
                sessionId: job.sessionId,
                lineId: current.id,
                barcode: current.barcode,
                jobType: 'web_enrich',
                status: 'pending',
                attempts: 0,
                lastError: null,
                createdAt: now,
                updatedAt: now,
              })
              .onConflictDoNothing()
              .run()
          }

          if (current.packagingRuleId) {
            tx.update(packagingRules)
              .set({ alegraItemId: found.id, updatedAt: now })
              .where(eq(packagingRules.id, current.packagingRuleId))
              .run()
          }

          updatedLine = mapIntakeLineRow(
            updatedRow,
            loadPackagingRuleById(tx, updatedRow.packagingRuleId),
          )
        } else {
          const shouldEnqueueWeb = current.webEnrichStatus !== 'ready'

          // CRITICAL: Never overwrite scannedQuantity or syncedQuantity!
          const updatedRow = tx
            .update(intakeLines)
            .set({
              origin: 'local_draft',
              alegraItemId: null,
              alegraLookupStatus: 'no_match',
              alegraLookupError: null,
              alegraSnapshotJson: null,
              webEnrichStatus: shouldEnqueueWeb ? 'pending' : current.webEnrichStatus,
              updatedAt: now,
            })
            .where(and(eq(intakeLines.id, job.lineId), eq(intakeLines.sessionId, job.sessionId)))
            .returning()
            .get()

          if (shouldEnqueueWeb) {
            tx.insert(backgroundJobs)
              .values({
                id: randomUUID(),
                sessionId: job.sessionId,
                lineId: current.id,
                barcode: current.barcode,
                jobType: 'web_enrich',
                status: 'pending',
                attempts: 0,
                lastError: null,
                createdAt: now,
                updatedAt: now,
              })
              .onConflictDoNothing()
              .run()
          }

          updatedLine = mapIntakeLineRow(
            updatedRow,
            loadPackagingRuleById(tx, updatedRow.packagingRuleId),
          )
        }

        tx.update(backgroundJobs)
          .set({
            status: 'completed',
            lastError: null,
            updatedAt: now,
          })
          .where(eq(backgroundJobs.id, job.id))
          .run()

        tx.update(intakeSessions)
          .set({ updatedAt: now })
          .where(eq(intakeSessions.id, job.sessionId))
          .run()
      })

      if (updatedLine) {
        eventBus.publish(job.sessionId, {
          type: 'line_updated',
          sessionId: job.sessionId,
          line: updatedLine,
          timestamp: now,
        })
      }
    } catch (error) {
      if (!isDbOpen()) return

      const now = new Date().toISOString()
      const message = toSafeErrorMessage(error)
      let updatedLine: IntakeLine | null = null

      db.transaction((tx) => {
        const current = tx
          .select()
          .from(intakeLines)
          .where(and(eq(intakeLines.id, job.lineId), eq(intakeLines.sessionId, job.sessionId)))
          .get()

        if (!current || current.barcode !== job.barcode) {
          return
        }

        // CRITICAL: Never overwrite scannedQuantity or syncedQuantity!
        const updatedRow = tx
          .update(intakeLines)
          .set({
            alegraLookupStatus: 'error',
            alegraLookupError: message,
            updatedAt: now,
          })
          .where(and(eq(intakeLines.id, job.lineId), eq(intakeLines.sessionId, job.sessionId)))
          .returning()
          .get()

        updatedLine = mapIntakeLineRow(
          updatedRow,
          loadPackagingRuleById(tx, updatedRow.packagingRuleId),
        )

        tx.update(backgroundJobs)
          .set({
            status: 'failed',
            lastError: message,
            updatedAt: now,
          })
          .where(eq(backgroundJobs.id, job.id))
          .run()
      })

      if (updatedLine) {
        eventBus.publish(job.sessionId, {
          type: 'line_updated',
          sessionId: job.sessionId,
          line: updatedLine,
          timestamp: now,
        })
      }
    }
  }

  const processWebEnrich = async (job: ClaimedJob): Promise<void> => {
    if (!isDbOpen()) return

    const preCheck = db
      .select({ id: intakeLines.id, barcode: intakeLines.barcode })
      .from(intakeLines)
      .where(and(eq(intakeLines.id, job.lineId), eq(intakeLines.sessionId, job.sessionId)))
      .get()

    if (!preCheck || preCheck.barcode !== job.barcode) {
      return
    }

    try {
      const rawSuggestion = await productLookupPort.lookupByBarcode(preCheck.barcode)
      if (!isDbOpen()) return

      // Step 1: Optional AI Web Normalization & Pack Hint refinement (degrades cleanly on any error/timeout)
      let suggestion: WebSuggestion | null = rawSuggestion
      if (rawSuggestion && aiAssistantPort.isConfigured) {
        try {
          const normalized = await aiAssistantPort.normalizeWebSuggestion({
            barcode: rawSuggestion.barcode,
            title: rawSuggestion.title,
            presentation: rawSuggestion.presentation,
            description: rawSuggestion.description,
            detectedPackHint: rawSuggestion.detectedPackHint,
          })
          suggestion = WebSuggestionSchema.parse({
            ...rawSuggestion,
            title: normalized.title,
            presentation: normalized.presentation ?? rawSuggestion.presentation,
            description: normalized.description ?? rawSuggestion.description,
            detectedPackHint: normalized.detectedPackHint ?? rawSuggestion.detectedPackHint,
          })
        } catch {
          // Graceful degradation: preserve deterministic WebSuggestion without failing the line
          suggestion = rawSuggestion
        }
      }

      if (!isDbOpen()) return

      const now = new Date().toISOString()
      let updatedLine: IntakeLine | null = null
      let aiTaxCandidate: {
        barcode: string
        title: string
        presentation: string | null
        description: string | null
      } | null = null

      db.transaction((tx) => {
        const current = tx
          .select()
          .from(intakeLines)
          .where(and(eq(intakeLines.id, job.lineId), eq(intakeLines.sessionId, job.sessionId)))
          .get()

        if (!current || current.barcode !== job.barcode) {
          return
        }

        if (!suggestion) {
          // CRITICAL: Never overwrite scannedQuantity or syncedQuantity!
          const updatedRow = tx
            .update(intakeLines)
            .set({
              webEnrichStatus: 'no_match',
              updatedAt: now,
            })
            .where(and(eq(intakeLines.id, job.lineId), eq(intakeLines.sessionId, job.sessionId)))
            .returning()
            .get()

          updatedLine = mapIntakeLineRow(
            updatedRow,
            loadPackagingRuleById(tx, updatedRow.packagingRuleId),
          )
        } else {
          const webSuggestionJson = JSON.stringify(suggestion)
          const detectedPackHintJson =
            !current.packagingRuleId && suggestion.detectedPackHint
              ? JSON.stringify(suggestion.detectedPackHint)
              : current.detectedPackHintJson

          if (current.origin === 'local_draft') {
            // Pre-fill only empty fields so manual operator edits are preserved
            const updatedRow = tx
              .update(intakeLines)
              .set({
                webEnrichStatus: 'ready',
                webSuggestionJson,
                detectedPackHintJson,
                hasMetadataWarning: false,
                draftName: current.draftName ?? suggestion.title,
                draftPresentation: current.draftPresentation ?? suggestion.presentation,
                draftDescription: current.draftDescription ?? suggestion.description,
                draftSalePrice: current.draftSalePrice ?? suggestion.averagePriceCop,
                updatedAt: now,
              })
              .where(and(eq(intakeLines.id, job.lineId), eq(intakeLines.sessionId, job.sessionId)))
              .returning()
              .get()

            updatedLine = mapIntakeLineRow(
              updatedRow,
              loadPackagingRuleById(tx, updatedRow.packagingRuleId),
            )
          } else {
            // Existing Alegra product: keep user in control (never overwrite Alegra data silently)
            const alegraName = parseSnapshotName(current.alegraSnapshotJson)
            const threshold = getMetadataSimilarityThreshold()
            const hasMetadataWarning = evaluateMetadataWarning(
              alegraName,
              suggestion.title,
              threshold,
              current.barcode,
            )

            const updatedRow = tx
              .update(intakeLines)
              .set({
                webEnrichStatus: 'ready',
                webSuggestionJson,
                detectedPackHintJson,
                hasMetadataWarning,
                updatedAt: now,
              })
              .where(and(eq(intakeLines.id, job.lineId), eq(intakeLines.sessionId, job.sessionId)))
              .returning()
              .get()

            updatedLine = mapIntakeLineRow(
              updatedRow,
              loadPackagingRuleById(tx, updatedRow.packagingRuleId),
            )
          }
        }

        if (
          updatedLine &&
          aiAssistantPort.isConfigured &&
          updatedLine.origin === 'local_draft' &&
          updatedLine.taxSource !== 'invoice' &&
          updatedLine.taxSource !== 'manual'
        ) {
          const candidateTitle = updatedLine.draftName ?? suggestion?.title ?? null
          if (candidateTitle) {
            aiTaxCandidate = {
              barcode: updatedLine.barcode,
              title: candidateTitle,
              presentation: updatedLine.draftPresentation ?? suggestion?.presentation ?? null,
              description: updatedLine.draftDescription ?? suggestion?.description ?? null,
            }
          }
        }

        tx.update(backgroundJobs)
          .set({
            status: 'completed',
            lastError: null,
            updatedAt: now,
          })
          .where(eq(backgroundJobs.id, job.id))
          .run()

        tx.update(intakeSessions)
          .set({ updatedAt: now })
          .where(eq(intakeSessions.id, job.sessionId))
          .run()
      })

      if (updatedLine) {
        eventBus.publish(job.sessionId, {
          type: 'line_updated',
          sessionId: job.sessionId,
          line: updatedLine,
          timestamp: now,
        })
      }

      // Step 2: Optional AI DIAN IVA classification for local_draft without invoice/manual tax
      if (aiTaxCandidate && aiAssistantPort.isConfigured && isDbOpen()) {
        try {
          const taxSuggestion = await aiAssistantPort.suggestDianTaxRate(aiTaxCandidate)
          if (!isDbOpen()) return

          const operationalSettings = getOperationalSettings ? getOperationalSettings() : null
          const mappedAlegraTaxId = mapDianPercentToAlegraTaxId(
            taxSuggestion.taxPercent,
            operationalSettings,
          )
          const taxNow = new Date().toISOString()
          let taxUpdatedLine: IntakeLine | null = null

          db.transaction((tx) => {
            const current = tx
              .select()
              .from(intakeLines)
              .where(and(eq(intakeLines.id, job.lineId), eq(intakeLines.sessionId, job.sessionId)))
              .get()

            // Guard: never override invoice or manual tax selections or non-draft lines
            if (
              !current ||
              current.barcode !== job.barcode ||
              current.origin !== 'local_draft' ||
              current.taxSource === 'invoice' ||
              current.taxSource === 'manual'
            ) {
              return
            }

            const persistedSuggestion = AiTaxSuggestionSchema.parse({
              taxPercent: taxSuggestion.taxPercent,
              alegraTaxId: mappedAlegraTaxId,
              rationale: taxSuggestion.rationale,
              confidence: taxSuggestion.confidence,
              modelUsed: taxSuggestion.modelUsed,
              confirmed: false,
            })

            const updatedRow = tx
              .update(intakeLines)
              .set({
                draftTaxId: mappedAlegraTaxId ?? current.draftTaxId,
                taxSource: 'ai_suggested',
                aiTaxSuggestionJson: JSON.stringify(persistedSuggestion),
                updatedAt: taxNow,
              })
              .where(and(eq(intakeLines.id, job.lineId), eq(intakeLines.sessionId, job.sessionId)))
              .returning()
              .get()

            taxUpdatedLine = mapIntakeLineRow(
              updatedRow,
              loadPackagingRuleById(tx, updatedRow.packagingRuleId),
            )
          })

          if (taxUpdatedLine) {
            eventBus.publish(job.sessionId, {
              type: 'line_updated',
              sessionId: job.sessionId,
              line: taxUpdatedLine,
              timestamp: taxNow,
            })
          }
        } catch {
          // Graceful degradation: leave manual tax selection intact without failing the line
        }
      }
    } catch (error) {
      if (!isDbOpen()) return

      const now = new Date().toISOString()
      const message = toSafeErrorMessage(error, 'Error al consultar Sugerencia Web')
      let updatedLine: IntakeLine | null = null

      db.transaction((tx) => {
        const current = tx
          .select()
          .from(intakeLines)
          .where(and(eq(intakeLines.id, job.lineId), eq(intakeLines.sessionId, job.sessionId)))
          .get()

        if (!current || current.barcode !== job.barcode) {
          return
        }

        const updatedRow = tx
          .update(intakeLines)
          .set({
            webEnrichStatus: 'error',
            updatedAt: now,
          })
          .where(and(eq(intakeLines.id, job.lineId), eq(intakeLines.sessionId, job.sessionId)))
          .returning()
          .get()

        updatedLine = mapIntakeLineRow(
          updatedRow,
          loadPackagingRuleById(tx, updatedRow.packagingRuleId),
        )

        tx.update(backgroundJobs)
          .set({
            status: 'failed',
            lastError: message,
            updatedAt: now,
          })
          .where(eq(backgroundJobs.id, job.id))
          .run()
      })

      if (updatedLine) {
        eventBus.publish(job.sessionId, {
          type: 'line_updated',
          sessionId: job.sessionId,
          line: updatedLine,
          timestamp: now,
        })
        eventBus.publish(job.sessionId, {
          type: 'lookup_error',
          sessionId: job.sessionId,
          lineId: job.lineId,
          barcode: job.barcode,
          source: 'web',
          message,
          timestamp: now,
        })
      }
    }
  }

  const drain = () => {
    drainScheduled = false
    if (!running || !isDbOpen()) {
      checkIdle()
      return
    }

    while (running && activeCount < concurrencyLimit) {
      const job = claimNextJob()
      if (!job) break

      activeCount += 1
      let task!: Promise<void>
      task = (async () => {
        try {
          if (job.jobType === 'alegra_lookup') {
            await processAlegraLookup(job)
          } else if (job.jobType === 'web_enrich') {
            await processWebEnrich(job)
          }
        } finally {
          activeCount -= 1
          inFlightTasks.delete(task)
          if (running && isDbOpen()) {
            scheduleDrain()
          } else {
            checkIdle()
          }
        }
      })()

      inFlightTasks.add(task)
    }

    checkIdle()
  }

  const scheduleDrain = () => {
    if (!running || drainScheduled) return
    drainScheduled = true
    setImmediate(() => {
      drain()
    })
  }

  const start = () => {
    if (running) return
    running = true
    recoverPendingJobsOnStartup()
    scheduleDrain()
  }

  const stop = async () => {
    running = false
    if (inFlightTasks.size > 0) {
      await Promise.allSettled(Array.from(inFlightTasks))
    }
    checkIdle()
  }

  const notify = () => {
    if (!running) return
    scheduleDrain()
  }

  const waitForIdle = async (): Promise<void> => {
    if (!drainScheduled && activeCount === 0 && (!running || !hasPendingOpenJobs())) {
      return
    }
    await new Promise<void>((resolve) => {
      idleWaiters.push(resolve)
    })
  }

  return {
    start,
    stop,
    notify,
    waitForIdle,
  }
}
