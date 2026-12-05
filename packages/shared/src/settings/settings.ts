import { z } from 'zod'
import {
  AlegraPriceListSchema,
  AlegraTaxSchema,
  AlegraWarehouseSchema,
} from '../alegra/catalogs.js'
import { AlegraIdSchema } from '../alegra/id.js'
import { AiModelRoutingSchema } from '../order-intake/ai.js'

export const DEFAULT_METADATA_SIMILARITY_THRESHOLD = 0.45

export const SearchProviderSchema = z.enum(['serper', 'tavily', 'none'])
export type SearchProvider = z.infer<typeof SearchProviderSchema>

export const LlmProviderSchema = z.enum(['none', 'gemini', 'openai'])
export type LlmProvider = z.infer<typeof LlmProviderSchema>

const NullableAlegraIdInputSchema = z
  .union([AlegraIdSchema, z.literal(''), z.null()])
  .transform((value) => (value === '' || value === null ? null : value))

/**
 * Public status response for Alegra and optional external providers.
 * Strictly exposes booleans, provider identifiers, and company name — never secrets or credentials.
 */
export const AlegraStatusResponseSchema = z.object({
  connected: z.boolean(),
  configured: z.boolean(),
  companyName: z.string().nullable(),
  companyId: AlegraIdSchema.nullable(),
  error: z.string().nullable(),
  searchProvider: SearchProviderSchema,
  searchConfigured: z.boolean(),
  llmProvider: LlmProviderSchema,
  llmConfigured: z.boolean(),
  llmModels: AiModelRoutingSchema.nullable().optional(),
})
export type AlegraStatusResponse = z.infer<typeof AlegraStatusResponseSchema>

export const AlegraCatalogsResponseSchema = z.object({
  warehouses: z.array(AlegraWarehouseSchema),
  priceLists: z.array(AlegraPriceListSchema),
  taxes: z.array(AlegraTaxSchema),
})
export type AlegraCatalogsResponse = z.infer<typeof AlegraCatalogsResponseSchema>

export const OperationalSettingsSchema = z.object({
  defaultWarehouseId: AlegraIdSchema.nullable(),
  defaultPriceListId: AlegraIdSchema.nullable(),
  taxZeroId: AlegraIdSchema.nullable(),
  taxFiveId: AlegraIdSchema.nullable(),
  taxNineteenId: AlegraIdSchema.nullable(),
  metadataSimilarityThreshold: z
    .number()
    .min(0)
    .max(1)
    .default(DEFAULT_METADATA_SIMILARITY_THRESHOLD),
  updatedAt: z.string().nullable().optional(),
})
export type OperationalSettings = z.infer<typeof OperationalSettingsSchema>

export const UpdateOperationalSettingsSchema = z.object({
  defaultWarehouseId: NullableAlegraIdInputSchema,
  defaultPriceListId: NullableAlegraIdInputSchema,
  taxZeroId: NullableAlegraIdInputSchema,
  taxFiveId: NullableAlegraIdInputSchema,
  taxNineteenId: NullableAlegraIdInputSchema,
  metadataSimilarityThreshold: z.coerce
    .number()
    .min(0, 'El umbral debe estar entre 0 y 1')
    .max(1, 'El umbral debe estar entre 0 y 1'),
})
export type UpdateOperationalSettingsInput = z.infer<typeof UpdateOperationalSettingsSchema>
