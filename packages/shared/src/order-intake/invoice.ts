import { z } from 'zod'

export const SupplierInvoiceSourceTypeSchema = z.enum(['xml', 'zip', 'pdf', 'image'])
export type SupplierInvoiceSourceType = z.infer<typeof SupplierInvoiceSourceTypeSchema>

export const InvoiceLineMatchTypeSchema = z.enum([
  'unmatched',
  'exact',
  'mapped',
  'suggested',
  'confirmed',
])
export type InvoiceLineMatchType = z.infer<typeof InvoiceLineMatchTypeSchema>

export const InvoiceReconciliationStatusSchema = z.enum([
  'matched',
  'shortage',
  'excess',
  'unmatched_invoice',
  'unmatched_scan',
])
export type InvoiceReconciliationStatus = z.infer<typeof InvoiceReconciliationStatusSchema>

export const InvoiceMatchCandidateSchema = z.object({
  invoiceLineId: z.string().min(1),
  description: z.string().min(1),
  supplierSku: z.string().nullable(),
  gtin: z.string().nullable(),
  invoicedQuantity: z.number().min(0),
  unitCost: z.number().min(0),
  taxPercent: z.number().min(0),
  similarityScore: z.number().min(0).max(1),
})
export type InvoiceMatchCandidate = z.infer<typeof InvoiceMatchCandidateSchema>

export const IntakeLineInvoiceMatchSchema = z.object({
  invoiceLineId: z.string().min(1),
  matchType: InvoiceLineMatchTypeSchema,
  rawUnitCost: z.number().min(0),
  proratedUnitCost: z.number().min(0),
  appliedUnitsPerPack: z.number().int().min(1),
  taxPercent: z.number().min(0),
  invoicedQuantity: z.number().min(0),
  reconciliationStatus: InvoiceReconciliationStatusSchema,
})
export type IntakeLineInvoiceMatch = z.infer<typeof IntakeLineInvoiceMatchSchema>

export const SupplierInvoiceLineSchema = z.object({
  id: z.string().min(1),
  invoiceId: z.string().min(1),
  lineNumber: z.string().nullable(),
  supplierSku: z.string().nullable(),
  gtin: z.string().nullable(),
  description: z.string().min(1),
  invoicedQuantity: z.number().min(0),
  unitCost: z.number().min(0),
  taxPercent: z.number().min(0),
  matchedIntakeLineId: z.string().min(1).nullable(),
  matchType: InvoiceLineMatchTypeSchema,
  proratedUnitCost: z.number().min(0).nullable(),
  appliedUnitsPerPack: z.number().int().min(1),
  reconciliationStatus: InvoiceReconciliationStatusSchema,
  scannedComparableQuantity: z.number().min(0),
  quantityDifference: z.number(),
})
export type SupplierInvoiceLine = z.infer<typeof SupplierInvoiceLineSchema>

export const UnmatchedScannedLineSchema = z.object({
  intakeLineId: z.string().min(1),
  barcode: z.string().min(1),
  name: z.string().nullable(),
  scannedQuantity: z.number().int().min(0),
})
export type UnmatchedScannedLine = z.infer<typeof UnmatchedScannedLineSchema>

export const SupplierInvoiceReconciliationSchema = z.object({
  totalInvoiceLines: z.number().int().min(0),
  matchedCount: z.number().int().min(0),
  discrepancyCount: z.number().int().min(0),
  unmatchedInvoiceLinesCount: z.number().int().min(0),
  unmatchedScannedLinesCount: z.number().int().min(0).default(0),
  unmatchedScannedLines: z.array(UnmatchedScannedLineSchema).default([]),
  hasDiscrepancies: z.boolean(),
})
export type SupplierInvoiceReconciliation = z.infer<typeof SupplierInvoiceReconciliationSchema>

export const SupplierInvoiceSchema = z.object({
  id: z.string().min(1),
  sessionId: z.string().min(1),
  sourceType: SupplierInvoiceSourceTypeSchema,
  fileName: z.string().min(1),
  supplierId: z.string().nullable(),
  supplierName: z.string().nullable(),
  invoiceNumber: z.string().nullable(),
  issueDate: z.string().nullable(),
  lines: z.array(SupplierInvoiceLineSchema),
  reconciliation: SupplierInvoiceReconciliationSchema,
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
})
export type SupplierInvoice = z.infer<typeof SupplierInvoiceSchema>

export const ConfirmInvoiceLineMatchInputSchema = z.object({
  intakeLineId: z.string().min(1),
  rememberMapping: z.boolean().default(true),
  prorateByPack: z.boolean().optional(),
})
export type ConfirmInvoiceLineMatchInput = z.infer<typeof ConfirmInvoiceLineMatchInputSchema>

export const SupplierSkuMappingSchema = z.object({
  id: z.string().min(1),
  supplierId: z.string().min(1),
  supplierSku: z.string().min(1),
  barcode: z.string().min(1),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
})
export type SupplierSkuMapping = z.infer<typeof SupplierSkuMappingSchema>

export const SupplierSkuMappingListResponseSchema = z.object({
  mappings: z.array(SupplierSkuMappingSchema),
})
export type SupplierSkuMappingListResponse = z.infer<typeof SupplierSkuMappingListResponseSchema>
