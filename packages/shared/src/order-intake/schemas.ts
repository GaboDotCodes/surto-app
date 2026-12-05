import { z } from 'zod'
import {
  AlegraItemPriceSchema,
  AlegraItemTaxSchema,
  AlegraItemWarehouseSchema,
  AlegraStatusSchema,
} from '../alegra/catalogs.js'
import { AlegraIdSchema } from '../alegra/id.js'
import { AiTaxSuggestionSchema } from './ai.js'
import { DetectedPackHintSchema, WebSuggestionSchema } from './enrichment.js'
import {
  IntakeLineInvoiceMatchSchema,
  InvoiceMatchCandidateSchema,
  SupplierInvoiceSchema,
  SupplierSkuMappingSchema,
} from './invoice.js'
import { PackagingRuleSchema } from './packaging.js'
import { SyncBatchSchema } from './sync.js'

export const IntakeSessionStatusSchema = z.enum(['open', 'completed'])
export type IntakeSessionStatus = z.infer<typeof IntakeSessionStatusSchema>

export const IntakeModeSchema = z.enum(['assisted', 'auto'])
export type IntakeMode = z.infer<typeof IntakeModeSchema>

export const IntakeLineOriginSchema = z.enum(['alegra_existing', 'local_draft'])
export type IntakeLineOrigin = z.infer<typeof IntakeLineOriginSchema>

export const LookupStatusSchema = z.enum(['idle', 'pending', 'ready', 'no_match', 'error'])
export type LookupStatus = z.infer<typeof LookupStatusSchema>

export const SyncStatusSchema = z.enum(['pending', 'synced', 'partial', 'error'])
export type SyncStatus = z.infer<typeof SyncStatusSchema>

export const TaxSourceSchema = z.enum(['invoice', 'alegra', 'ai_suggested', 'manual'])
export type TaxSource = z.infer<typeof TaxSourceSchema>

export const IntakeSessionSummarySchema = z.object({
  id: z.string().min(1),
  label: z.string().nullable(),
  status: IntakeSessionStatusSchema,
  mode: IntakeModeSchema,
  enrichExistingEnabled: z.boolean(),
  lineCount: z.number().int().min(0),
  totalUnits: z.number().int().min(0),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
})
export type IntakeSessionSummary = z.infer<typeof IntakeSessionSummarySchema>

export const AlegraItemSnapshotSchema = z.object({
  name: z.string().min(1),
  description: z.string().nullable().default(null),
  price: z.array(AlegraItemPriceSchema).default([]),
  unitCost: z.number().min(0).nullable().default(null),
  taxes: z.array(AlegraItemTaxSchema).default([]),
  status: AlegraStatusSchema.default('active'),
  warehouses: z.array(AlegraItemWarehouseSchema).default([]),
  availableQuantity: z.number().nullable().optional(),
})
export type AlegraItemSnapshot = z.infer<typeof AlegraItemSnapshotSchema>

export const IntakeLineSchema = z.object({
  id: z.string().min(1),
  sessionId: z.string().min(1),
  barcode: z.string().min(1),
  origin: IntakeLineOriginSchema,
  alegraItemId: AlegraIdSchema.nullable(),
  alegraLookupStatus: LookupStatusSchema,
  alegraLookupError: z.string().nullable(),
  webEnrichStatus: LookupStatusSchema,
  scannedQuantity: z.number().int().min(1),
  syncedQuantity: z.number().int().min(0),
  draftName: z.string().nullable(),
  draftPresentation: z.string().nullable(),
  draftDescription: z.string().nullable(),
  draftSalePrice: z.number().min(0).nullable(),
  draftUnitCost: z.number().min(0).nullable(),
  draftTaxId: AlegraIdSchema.nullable(),
  taxSource: TaxSourceSchema.nullable(),
  aiTaxSuggestion: AiTaxSuggestionSchema.nullable().default(null),
  alegraSnapshotJson: z.string().nullable(),
  alegraSnapshot: AlegraItemSnapshotSchema.nullable().default(null),
  webSuggestionJson: z.string().nullable(),
  webSuggestion: WebSuggestionSchema.nullable().default(null),
  hasMetadataWarning: z.boolean(),
  approvedChanges: z.boolean(),
  detectedPackHintJson: z.string().nullable(),
  detectedPackHint: DetectedPackHintSchema.nullable().default(null),
  packagingRuleId: z.string().nullable(),
  packagingRule: PackagingRuleSchema.nullable().default(null),
  packScanCount: z.number().int().min(0),
  invoiceMatch: IntakeLineInvoiceMatchSchema.nullable().optional(),
  syncStatus: SyncStatusSchema,
  syncError: z.string().nullable(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
})
export type IntakeLine = z.infer<typeof IntakeLineSchema>

export const IntakeSessionDetailSchema = IntakeSessionSummarySchema.extend({
  lines: z.array(IntakeLineSchema),
  syncBatches: z.array(SyncBatchSchema).default([]),
  supplierInvoice: SupplierInvoiceSchema.nullable().default(null),
  invoiceMatchSuggestions: z.record(z.string(), z.array(InvoiceMatchCandidateSchema)).default({}),
})
export type IntakeSessionDetail = z.infer<typeof IntakeSessionDetailSchema>

export const ConfirmInvoiceLineMatchResponseSchema = z.object({
  invoice: SupplierInvoiceSchema,
  line: IntakeLineSchema,
  savedMapping: SupplierSkuMappingSchema.nullable(),
})
export type ConfirmInvoiceLineMatchResponse = z.infer<typeof ConfirmInvoiceLineMatchResponseSchema>

export const IntakeSessionListResponseSchema = z.object({
  sessions: z.array(IntakeSessionSummarySchema),
})
export type IntakeSessionListResponse = z.infer<typeof IntakeSessionListResponseSchema>

export const CreateIntakeSessionSchema = z.object({
  label: z
    .string()
    .trim()
    .max(120, 'El nombre de la Sesión de Ingreso no puede superar 120 caracteres')
    .nullable()
    .optional(),
  mode: IntakeModeSchema.optional(),
  enrichExistingEnabled: z.boolean().optional(),
})
export type CreateIntakeSessionInput = z.infer<typeof CreateIntakeSessionSchema>

export const UpdateIntakeSessionSchema = z.object({
  label: z
    .string()
    .trim()
    .max(120, 'El nombre de la Sesión de Ingreso no puede superar 120 caracteres')
    .nullable()
    .optional(),
  status: IntakeSessionStatusSchema.optional(),
  mode: IntakeModeSchema.optional(),
  enrichExistingEnabled: z.boolean().optional(),
})
export type UpdateIntakeSessionInput = z.infer<typeof UpdateIntakeSessionSchema>

export const ScanBarcodeSchema = z.object({
  barcode: z
    .string()
    .trim()
    .min(1, 'El código de barras no puede estar vacío')
    .max(64, 'El código de barras no puede superar 64 caracteres'),
})
export type ScanBarcodeInput = z.infer<typeof ScanBarcodeSchema>

export const ScanBarcodeResponseSchema = z.object({
  line: IntakeLineSchema,
  isNew: z.boolean(),
  appliedPackagingRule: PackagingRuleSchema.nullable().default(null),
  addedUnits: z.number().int().min(1).default(1),
})
export type ScanBarcodeResponse = z.infer<typeof ScanBarcodeResponseSchema>

export const LinkPackagingRuleResponseSchema = z.object({
  rule: PackagingRuleSchema,
  line: IntakeLineSchema,
  mergedIntoExistingLine: z.boolean(),
  removedLineId: z.string().min(1).nullable(),
})
export type LinkPackagingRuleResponse = z.infer<typeof LinkPackagingRuleResponseSchema>

export const UpdateIntakeLineSchema = z.object({
  scannedQuantity: z.number().int().min(1, 'La cantidad debe ser al menos 1').optional(),
  draftName: z.string().trim().max(150).nullable().optional(),
  draftPresentation: z.string().trim().max(120).nullable().optional(),
  draftDescription: z.string().trim().max(500).nullable().optional(),
  draftSalePrice: z.number().min(0, 'El precio de venta no puede ser negativo').nullable().optional(),
  draftUnitCost: z.number().min(0, 'El costo unitario no puede ser negativo').nullable().optional(),
  draftTaxId: AlegraIdSchema.nullable().optional(),
  taxSource: TaxSourceSchema.nullable().optional(),
  confirmAiTaxSuggestion: z.boolean().optional(),
  approvedChanges: z.boolean().optional(),
  dismissPackHint: z.boolean().optional(),
})
export type UpdateIntakeLineInput = z.infer<typeof UpdateIntakeLineSchema>

export const DeleteIntakeLineResponseSchema = z.object({
  deletedId: z.string().min(1),
})
export type DeleteIntakeLineResponse = z.infer<typeof DeleteIntakeLineResponseSchema>
