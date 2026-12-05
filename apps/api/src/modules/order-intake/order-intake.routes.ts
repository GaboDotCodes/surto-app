import { Hono } from 'hono'
import {
  CreateIntakeSessionSchema,
  IntakeSessionListResponseSchema,
  ScanBarcodeSchema,
  UpdateIntakeLineSchema,
  UpdateIntakeSessionSchema,
} from '@surto/shared'
import { ApiError } from '../../core/http/error-handler.js'
import { validate } from '../../core/http/validate.js'
import type { DatabaseClient } from '../../db/client.js'
import { createOrderIntakeRepository } from './order-intake.repository.js'

export interface OrderIntakeRoutesDeps {
  dbClient: DatabaseClient
}

export function createOrderIntakeRoutes({ dbClient }: OrderIntakeRoutesDeps) {
  const repository = createOrderIntakeRepository(dbClient)

  return new Hono()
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
      return c.json(detail, 200)
    })
    .patch('/sessions/:id', validate('json', UpdateIntakeSessionSchema), (c) => {
      const sessionId = c.req.param('id')
      const body = c.req.valid('json')
      const updated = repository.updateSession(sessionId, body)
      if (!updated) {
        throw new ApiError(404, 'NOT_FOUND', 'Sesión de Ingreso no encontrada')
      }
      return c.json(updated, 200)
    })
    .post('/sessions/:id/scan', validate('json', ScanBarcodeSchema), (c) => {
      const sessionId = c.req.param('id')
      const { barcode } = c.req.valid('json')
      const result = repository.scanBarcode(sessionId, barcode)
      return c.json(result, 200)
    })
    .patch('/sessions/:id/lines/:lineId', validate('json', UpdateIntakeLineSchema), (c) => {
      const sessionId = c.req.param('id')
      const lineId = c.req.param('lineId')
      const body = c.req.valid('json')
      const updated = repository.updateLine(sessionId, lineId, body)
      return c.json(updated, 200)
    })
    .delete('/sessions/:id/lines/:lineId', (c) => {
      const sessionId = c.req.param('id')
      const lineId = c.req.param('lineId')
      const result = repository.deleteLine(sessionId, lineId)
      return c.json(result, 200)
    })
}
