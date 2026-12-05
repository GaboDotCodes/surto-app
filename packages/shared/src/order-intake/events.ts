import { z } from 'zod'
import { IntakeLineSchema } from './schemas.js'

export const ORDER_INTAKE_SSE_EVENT_TYPES = [
  'connected',
  'heartbeat',
  'line_updated',
  'lookup_error',
  'sync_progress',
  'invoice_matched',
] as const

export const SseConnectionStatusSchema = z.enum([
  'disconnected',
  'connecting',
  'connected',
  'reconnecting',
])
export type SseConnectionStatus = z.infer<typeof SseConnectionStatusSchema>

export const OrderIntakeConnectedEventSchema = z.object({
  type: z.literal('connected'),
  sessionId: z.string().min(1),
  timestamp: z.string().min(1),
})
export type OrderIntakeConnectedEvent = z.infer<typeof OrderIntakeConnectedEventSchema>

export const OrderIntakeHeartbeatEventSchema = z.object({
  type: z.literal('heartbeat'),
  sessionId: z.string().min(1),
  timestamp: z.string().min(1),
})
export type OrderIntakeHeartbeatEvent = z.infer<typeof OrderIntakeHeartbeatEventSchema>

export const OrderIntakeLineUpdatedEventSchema = z.object({
  type: z.literal('line_updated'),
  sessionId: z.string().min(1),
  line: IntakeLineSchema,
  removedLineId: z.string().min(1).nullable().optional(),
  timestamp: z.string().min(1),
})
export type OrderIntakeLineUpdatedEvent = z.infer<typeof OrderIntakeLineUpdatedEventSchema>

export const OrderIntakeLookupErrorEventSchema = z.object({
  type: z.literal('lookup_error'),
  sessionId: z.string().min(1),
  lineId: z.string().min(1),
  barcode: z.string().min(1),
  source: z.enum(['alegra', 'web']),
  message: z.string().min(1),
  timestamp: z.string().min(1),
})
export type OrderIntakeLookupErrorEvent = z.infer<typeof OrderIntakeLookupErrorEventSchema>

export const OrderIntakeSyncProgressEventSchema = z.object({
  type: z.literal('sync_progress'),
  sessionId: z.string().min(1),
  batchId: z.string().min(1),
  status: z.string().min(1),
  completedCount: z.number().int().min(0),
  totalCount: z.number().int().min(0),
  message: z.string().nullable().default(null),
  timestamp: z.string().min(1),
})
export type OrderIntakeSyncProgressEvent = z.infer<typeof OrderIntakeSyncProgressEventSchema>

export const OrderIntakeInvoiceMatchedEventSchema = z.object({
  type: z.literal('invoice_matched'),
  sessionId: z.string().min(1),
  invoiceId: z.string().min(1),
  matchedCount: z.number().int().min(0),
  timestamp: z.string().min(1),
})
export type OrderIntakeInvoiceMatchedEvent = z.infer<typeof OrderIntakeInvoiceMatchedEventSchema>

export const OrderIntakeSseEventSchema = z.discriminatedUnion('type', [
  OrderIntakeConnectedEventSchema,
  OrderIntakeHeartbeatEventSchema,
  OrderIntakeLineUpdatedEventSchema,
  OrderIntakeLookupErrorEventSchema,
  OrderIntakeSyncProgressEventSchema,
  OrderIntakeInvoiceMatchedEventSchema,
])
export type OrderIntakeSseEvent = z.infer<typeof OrderIntakeSseEventSchema>
