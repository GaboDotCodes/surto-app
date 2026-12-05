import { randomUUID } from 'node:crypto'
import { and, asc, eq, sql } from 'drizzle-orm'
import {
  AlegraItemSnapshotSchema,
  type AlegraItem,
  type AlegraItemSnapshot,
  type IntakeLine,
} from '@surto/shared'
import type { DatabaseClient } from '../../db/client.js'
import { backgroundJobs, intakeLines, intakeSessions } from '../../db/schema.js'
import { mapIntakeLineRow } from '../../modules/order-intake/order-intake.repository.js'
import type { AlegraPort } from '../alegra/alegra.port.js'
import type { SessionEventBus } from '../events/session-event-bus.js'

export type BackgroundJobType = 'alegra_lookup'

export interface IntakeWorkerDeps {
  dbClient: DatabaseClient
  alegraPort: AlegraPort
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
  jobType: string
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

function toSafeErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim().slice(0, 240)
  }
  return 'Error al consultar Alegra'
}

export function createIntakeWorker({
  dbClient,
  alegraPort,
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
      tx.update(backgroundJobs)
        .set({
          status: 'running',
          attempts: sql`${backgroundJobs.attempts} + 1`,
          updatedAt: now,
        })
        .where(eq(backgroundJobs.id, candidate.id))
        .run()

      return candidate
    })
  }

  const processAlegraLookup = async (job: ClaimedJob): Promise<void> => {
    if (!isDbOpen()) return

    // Skip if line was already deleted before the lookup starts
    const preCheck = db
      .select({ id: intakeLines.id })
      .from(intakeLines)
      .where(and(eq(intakeLines.id, job.lineId), eq(intakeLines.sessionId, job.sessionId)))
      .get()

    if (!preCheck) {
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

        if (!current) {
          return
        }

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

          // CRITICAL: Never overwrite scannedQuantity or syncedQuantity!
          const updatedRow = tx
            .update(intakeLines)
            .set({
              origin: 'alegra_existing',
              alegraItemId: found.id,
              alegraLookupStatus: 'ready',
              alegraLookupError: null,
              alegraSnapshotJson: JSON.stringify(snapshot),
              draftUnitCost: nextDraftUnitCost,
              draftTaxId: nextDraftTaxId,
              taxSource: nextTaxSource,
              updatedAt: now,
            })
            .where(and(eq(intakeLines.id, job.lineId), eq(intakeLines.sessionId, job.sessionId)))
            .returning()
            .get()

          updatedLine = mapIntakeLineRow(updatedRow)
        } else {
          // CRITICAL: Never overwrite scannedQuantity or syncedQuantity!
          const updatedRow = tx
            .update(intakeLines)
            .set({
              origin: 'local_draft',
              alegraItemId: null,
              alegraLookupStatus: 'no_match',
              alegraLookupError: null,
              alegraSnapshotJson: null,
              updatedAt: now,
            })
            .where(and(eq(intakeLines.id, job.lineId), eq(intakeLines.sessionId, job.sessionId)))
            .returning()
            .get()

          updatedLine = mapIntakeLineRow(updatedRow)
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

        if (!current) {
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

        updatedLine = mapIntakeLineRow(updatedRow)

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
