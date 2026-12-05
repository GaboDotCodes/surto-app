import { z } from 'zod'
import { AlegraIdSchema } from '../alegra/id.js'
import { DetectedPackHintSchema } from './enrichment.js'

export const AiTaskProfileSchema = z.enum(['fast', 'reasoning', 'vision'])
export type AiTaskProfile = z.infer<typeof AiTaskProfileSchema>

export const AiModelRoutingSchema = z.object({
  fast: z.string().min(1),
  reasoning: z.string().min(1),
  vision: z.string().min(1),
})
export type AiModelRouting = z.infer<typeof AiModelRoutingSchema>

export const DianTaxPercentSchema = z.union([z.literal(0), z.literal(5), z.literal(19)])
export type DianTaxPercent = z.infer<typeof DianTaxPercentSchema>

export const AiConfidenceSchema = z.enum(['high', 'medium', 'low'])
export type AiConfidence = z.infer<typeof AiConfidenceSchema>

export const AiTaxSuggestionSchema = z.object({
  taxPercent: DianTaxPercentSchema,
  alegraTaxId: AlegraIdSchema.nullable().default(null),
  rationale: z.string().trim().max(400).nullable().default(null),
  confidence: AiConfidenceSchema.nullable().default(null),
  modelUsed: z.string().trim().min(1).nullable().default(null),
  confirmed: z.boolean().default(false),
})
export type AiTaxSuggestion = z.infer<typeof AiTaxSuggestionSchema>

export const AiNormalizedWebSuggestionSchema = z.object({
  title: z.string().trim().min(1).max(150),
  presentation: z.string().trim().max(120).nullable().default(null),
  description: z.string().trim().max(500).nullable().default(null),
  detectedPackHint: DetectedPackHintSchema.nullable().default(null),
})
export type AiNormalizedWebSuggestion = z.infer<typeof AiNormalizedWebSuggestionSchema>

export const AiExtractedInvoiceLineSchema = z.object({
  lineNumber: z.string().trim().nullable().default(null),
  supplierSku: z.string().trim().nullable().default(null),
  gtin: z.string().trim().nullable().default(null),
  description: z.string().trim().min(1),
  invoicedQuantity: z.coerce.number().min(0),
  unitCost: z.coerce.number().min(0),
  taxPercent: z.coerce.number().min(0).default(0),
})
export type AiExtractedInvoiceLine = z.infer<typeof AiExtractedInvoiceLineSchema>

export const AiExtractedInvoiceSchema = z.object({
  supplierId: z.string().trim().nullable().default(null),
  supplierName: z.string().trim().nullable().default(null),
  invoiceNumber: z.string().trim().nullable().default(null),
  issueDate: z.string().trim().nullable().default(null),
  lines: z.array(AiExtractedInvoiceLineSchema).min(1),
})
export type AiExtractedInvoice = z.infer<typeof AiExtractedInvoiceSchema>
