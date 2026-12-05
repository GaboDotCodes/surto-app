import { z } from 'zod'
import { AlegraIdSchema } from '../alegra/id.js'

export const SyncBatchStatusSchema = z.enum([
  'pending',
  'in_progress',
  'completed',
  'partial_error',
  'ambiguous_timeout',
])
export type SyncBatchStatus = z.infer<typeof SyncBatchStatusSchema>

export const SyncBatchItemActionSchema = z.enum([
  'create_item',
  'update_item',
  'adjust_inventory',
])
export type SyncBatchItemAction = z.infer<typeof SyncBatchItemActionSchema>

export const SyncBatchItemStatusSchema = z.enum([
  'pending',
  'completed',
  'failed',
  'ambiguous_timeout',
])
export type SyncBatchItemStatus = z.infer<typeof SyncBatchItemStatusSchema>

export const SyncBatchItemSchema = z.object({
  id: z.string().min(1),
  batchId: z.string().min(1),
  lineId: z.string().min(1),
  barcode: z.string().min(1),
  action: SyncBatchItemActionSchema,
  status: SyncBatchItemStatusSchema,
  alegraItemId: AlegraIdSchema.nullable(),
  quantityDelta: z.number().int().min(0),
  unitCost: z.number().min(0).nullable(),
  errorMessage: z.string().nullable(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
})
export type SyncBatchItem = z.infer<typeof SyncBatchItemSchema>

export const SyncBatchSummarySchema = z.object({
  createdCount: z.number().int().min(0),
  updatedCount: z.number().int().min(0),
  adjustedCount: z.number().int().min(0),
  failedCount: z.number().int().min(0),
  ambiguousCount: z.number().int().min(0),
  totalItems: z.number().int().min(0),
})
export type SyncBatchSummary = z.infer<typeof SyncBatchSummarySchema>

export const SyncBatchSchema = z.object({
  id: z.string().min(1),
  sessionId: z.string().min(1),
  status: SyncBatchStatusSchema,
  alegraAdjustmentId: AlegraIdSchema.nullable(),
  summary: SyncBatchSummarySchema,
  items: z.array(SyncBatchItemSchema),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
})
export type SyncBatch = z.infer<typeof SyncBatchSchema>

export const ExecuteSyncBatchInputSchema = z.object({
  lineIds: z.array(z.string().min(1)).optional(),
  confirmReactivateLineIds: z.array(z.string().min(1)).optional(),
  confirmAmbiguousAdjustmentRetry: z.boolean().optional(),
})
export type ExecuteSyncBatchInput = z.infer<typeof ExecuteSyncBatchInputSchema>

export const RetrySyncBatchInputSchema = z.object({
  confirmAmbiguousAdjustmentRetry: z.boolean().optional(),
  confirmReactivateLineIds: z.array(z.string().min(1)).optional(),
})
export type RetrySyncBatchInput = z.infer<typeof RetrySyncBatchInputSchema>
