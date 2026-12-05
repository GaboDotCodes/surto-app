import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import {
  ConfirmInvoiceLineMatchInputSchema,
  CreateIntakeSessionSchema,
  ExecuteSyncBatchInputSchema,
  IntakeSessionListResponseSchema,
  LinkPackagingRuleInputSchema,
  PackagingRuleListResponseSchema,
  RetrySyncBatchInputSchema,
  ScanBarcodeSchema,
  SupplierSkuMappingListResponseSchema,
  UpdateIntakeLineSchema,
  UpdateIntakeSessionSchema,
  type OrderIntakeSseEvent,
} from '@surto/shared'
import {
  createSessionEventBus,
  type SessionEventBus,
} from '../../core/events/session-event-bus.js'
import { ApiError } from '../../core/http/error-handler.js'
import { validate } from '../../core/http/validate.js'
import type { IntakeWorker } from '../../core/queue/intake-worker.js'
import type { DatabaseClient } from '../../db/client.js'
import type { InvoiceService } from './invoice.service.js'
import { createOrderIntakeRepository } from './order-intake.repository.js'
import type { PackagingRulesService } from './packaging-rules.service.js'
import type { SyncBatchService } from './sync-batch.service.js'

const DEFAULT_SSE_HEARTBEAT_INTERVAL_MS = 25_000

export interface OrderIntakeRoutesDeps {
  dbClient: DatabaseClient
  worker?: IntakeWorker
  eventBus?: SessionEventBus
  syncBatchService?: SyncBatchService
  packagingRulesService?: PackagingRulesService
  invoiceService?: InvoiceService
  sseHeartbeatIntervalMs?: number
}

export function createOrderIntakeRoutes({
  dbClient,
  worker,
  eventBus = createSessionEventBus(),
  syncBatchService,
  packagingRulesService,
  invoiceService,
  sseHeartbeatIntervalMs = DEFAULT_SSE_HEARTBEAT_INTERVAL_MS,
}: OrderIntakeRoutesDeps) {
  const repository = createOrderIntakeRepository(dbClient)

  return new Hono()
    .get('/packaging-rules', (c) => {
      if (!packagingRulesService) {
        throw new ApiError(
          503,
          'SERVICE_UNAVAILABLE',
          'El servicio de Reglas de Empaque no está disponible',
        )
      }
      const rules = packagingRulesService.listPackagingRules()
      const payload = PackagingRuleListResponseSchema.parse({ rules })
      return c.json(payload, 200)
    })
    .get('/supplier-sku-mappings', (c) => {
      if (!invoiceService) {
        throw new ApiError(
          503,
          'SERVICE_UNAVAILABLE',
          'El servicio de Factura de Proveedor no está disponible',
        )
      }
      const mappings = invoiceService.listSupplierSkuMappings()
      const payload = SupplierSkuMappingListResponseSchema.parse({ mappings })
      return c.json(payload, 200)
    })
    .get('/sessions', (c) => {
      const sessions = repository.listSessions()
      const payload = IntakeSessionListResponseSchema.parse({ sessions })
      return c.json(payload, 200)
    })
    .post('/sessions', validate('json', CreateIntakeSessionSchema), (c) => {
      const body = c.req.valid('json')
      const created = repository.createSession(body)
      return c.json(created, 201)
    })
    .get('/sessions/:id', (c) => {
      const sessionId = c.req.param('id')
      const detail = repository.getSessionDetail(sessionId)
      if (!detail) {
        throw new ApiError(404, 'NOT_FOUND', 'Sesión de Ingreso no encontrada')
      }
      const hydrated = invoiceService ? invoiceService.hydrateSessionDetail(detail) : detail
      return c.json(hydrated, 200)
    })
    .get('/sessions/:id/events', (c) => {
      const sessionId = c.req.param('id')
      const summary = repository.getSessionSummary(sessionId)
      if (!summary) {
        throw new ApiError(404, 'NOT_FOUND', 'Sesión de Ingreso no encontrada')
      }

      c.header('X-Accel-Buffering', 'no')

      return streamSSE(c, async (stream) => {
        let closed = false
        let resolveDone!: () => void
        const donePromise = new Promise<void>((resolve) => {
          resolveDone = resolve
        })

        const sendEvent = async (event: OrderIntakeSseEvent) => {
          if (closed || stream.aborted || stream.closed) return
          try {
            await stream.writeSSE({
              event: event.type,
              data: JSON.stringify(event),
            })
          } catch {
            cleanup()
          }
        }

        const unsubscribe = eventBus.subscribe(sessionId, (event) => {
          void sendEvent(event)
        })

        const heartbeatTimer = setInterval(() => {
          void sendEvent({
            type: 'heartbeat',
            sessionId,
            timestamp: new Date().toISOString(),
          })
        }, sseHeartbeatIntervalMs)
        heartbeatTimer.unref?.()

        const onSignalAbort = () => {
          cleanup()
        }

        const cleanup = () => {
          if (closed) return
          closed = true
          clearInterval(heartbeatTimer)
          unsubscribe()
          c.req.raw.signal?.removeEventListener('abort', onSignalAbort)
          resolveDone()
        }

        stream.onAbort(cleanup)
        c.req.raw.signal?.addEventListener('abort', onSignalAbort, { once: true })

        if (c.req.raw.signal?.aborted) {
          cleanup()
          return
        }

        await sendEvent({
          type: 'connected',
          sessionId,
          timestamp: new Date().toISOString(),
        })

        await donePromise
      })
    })
    .patch('/sessions/:id', validate('json', UpdateIntakeSessionSchema), (c) => {
      const sessionId = c.req.param('id')
      const body = c.req.valid('json')
      const updated = repository.updateSession(sessionId, body)
      if (!updated) {
        throw new ApiError(404, 'NOT_FOUND', 'Sesión de Ingreso no encontrada')
      }
      if (body.status === 'open') {
        worker?.notify()
      }
      return c.json(updated, 200)
    })
    .post('/sessions/:id/scan', validate('json', ScanBarcodeSchema), (c) => {
      const sessionId = c.req.param('id')
      const { barcode } = c.req.valid('json')
      const result = repository.scanBarcode(sessionId, barcode)
      const syncedLine = invoiceService
        ? invoiceService.syncLineWithInvoice(sessionId, result.line.id)
        : null
      if (result.isNew) {
        worker?.notify()
      }
      return c.json(
        syncedLine ? { ...result, line: syncedLine } : result,
        200,
      )
    })
    .post('/sessions/:id/lines/:lineId/retry-lookup', (c) => {
      const sessionId = c.req.param('id')
      const lineId = c.req.param('lineId')
      const updated = repository.retryLineLookup(sessionId, lineId)
      worker?.notify()
      return c.json(updated, 200)
    })
    .post('/sessions/:id/lines/:lineId/enrich', (c) => {
      const sessionId = c.req.param('id')
      const lineId = c.req.param('lineId')
      const updated = repository.triggerLineWebEnrich(sessionId, lineId)
      worker?.notify()
      return c.json(updated, 200)
    })
    .post(
      '/sessions/:id/lines/:lineId/link-pack',
      validate('json', LinkPackagingRuleInputSchema),
      async (c) => {
        if (!packagingRulesService) {
          throw new ApiError(
            503,
            'SERVICE_UNAVAILABLE',
            'El servicio de Reglas de Empaque no está disponible',
          )
        }
        const sessionId = c.req.param('id')
        const lineId = c.req.param('lineId')
        const body = c.req.valid('json')
        const result = await packagingRulesService.linkPackagingRule(sessionId, lineId, body)
        const syncedLine = invoiceService
          ? invoiceService.syncLineWithInvoice(sessionId, result.line.id)
          : null
        return c.json(syncedLine ? { ...result, line: syncedLine } : result, 200)
      },
    )
    .patch('/sessions/:id/lines/:lineId', validate('json', UpdateIntakeLineSchema), (c) => {
      const sessionId = c.req.param('id')
      const lineId = c.req.param('lineId')
      const body = c.req.valid('json')
      const updated = repository.updateLine(sessionId, lineId, body)
      const hydrated = invoiceService
        ? invoiceService.hydrateLineInvoiceMatch(sessionId, updated)
        : updated
      return c.json(hydrated, 200)
    })
    .delete('/sessions/:id/lines/:lineId', (c) => {
      const sessionId = c.req.param('id')
      const lineId = c.req.param('lineId')
      const result = repository.deleteLine(sessionId, lineId)
      return c.json(result, 200)
    })
    .post('/sessions/:id/invoice', async (c) => {
      if (!invoiceService) {
        throw new ApiError(
          503,
          'SERVICE_UNAVAILABLE',
          'El servicio de Factura de Proveedor no está disponible',
        )
      }
      const sessionId = c.req.param('id')
      let formData: FormData
      try {
        formData = await c.req.formData()
      } catch {
        throw new ApiError(
          400,
          'VALIDATION_ERROR',
          'Debes enviar la Factura de Proveedor en formato multipart/form-data con el campo "file"',
        )
      }

      const fileEntry = formData.get('file')
      if (!fileEntry || typeof fileEntry === 'string') {
        throw new ApiError(
          400,
          'VALIDATION_ERROR',
          'Falta el archivo de Factura de Proveedor en el campo "file"',
        )
      }

      const arrayBuffer = await fileEntry.arrayBuffer()
      if (arrayBuffer.byteLength === 0) {
        throw new ApiError(
          400,
          'VALIDATION_ERROR',
          'El archivo de Factura de Proveedor está vacío',
        )
      }

      const invoice = await invoiceService.uploadSupplierInvoice(sessionId, {
        fileName: fileEntry.name || 'factura.xml',
        mimeType: fileEntry.type || null,
        buffer: new Uint8Array(arrayBuffer),
      })
      return c.json(invoice, 201)
    })
    .post(
      '/sessions/:id/invoice/lines/:invoiceLineId/match',
      validate('json', ConfirmInvoiceLineMatchInputSchema),
      (c) => {
        if (!invoiceService) {
          throw new ApiError(
            503,
            'SERVICE_UNAVAILABLE',
            'El servicio de Factura de Proveedor no está disponible',
          )
        }
        const sessionId = c.req.param('id')
        const invoiceLineId = c.req.param('invoiceLineId')
        const body = c.req.valid('json')
        const result = invoiceService.confirmInvoiceLineMatch(sessionId, invoiceLineId, body)
        return c.json(result, 200)
      },
    )
    .post('/sessions/:id/sync', validate('json', ExecuteSyncBatchInputSchema), async (c) => {
      if (!syncBatchService) {
        throw new ApiError(
          503,
          'SERVICE_UNAVAILABLE',
          'El servicio de Lote de Sincronización no está disponible',
        )
      }
      const sessionId = c.req.param('id')
      const body = c.req.valid('json')
      const batch = await syncBatchService.executeSyncBatch(sessionId, body)
      return c.json(batch, 200)
    })
    .post(
      '/sessions/:id/sync/:batchId/retry',
      validate('json', RetrySyncBatchInputSchema),
      async (c) => {
        if (!syncBatchService) {
          throw new ApiError(
            503,
            'SERVICE_UNAVAILABLE',
            'El servicio de Lote de Sincronización no está disponible',
          )
        }
        const sessionId = c.req.param('id')
        const batchId = c.req.param('batchId')
        const body = c.req.valid('json')
        const batch = await syncBatchService.retrySyncBatch(sessionId, batchId, body)
        return c.json(batch, 200)
      },
    )
}
