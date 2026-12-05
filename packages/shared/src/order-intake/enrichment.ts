import { z } from 'zod'

export const WebSuggestionProviderSchema = z.enum(['serper', 'tavily', 'cache', 'fake', 'none'])
export type WebSuggestionProvider = z.infer<typeof WebSuggestionProviderSchema>

export const DetectedPackHintSchema = z.object({
  isPack: z.boolean(),
  suggestedUnitsPerPack: z.number().int().min(2).nullable().default(null),
  matchedPhrase: z.string().nullable().default(null),
  rawTitle: z.string().nullable().default(null),
})
export type DetectedPackHint = z.infer<typeof DetectedPackHintSchema>

export const PriceSourceSchema = z.object({
  store: z.string().min(1),
  priceCop: z.number().min(0),
  url: z.string().nullable().optional(),
})
export type PriceSource = z.infer<typeof PriceSourceSchema>

export const WebSuggestionSchema = z.object({
  barcode: z.string().min(1),
  title: z.string().min(1),
  presentation: z.string().nullable().default(null),
  description: z.string().nullable().default(null),
  imageUrl: z.string().nullable().default(null),
  averagePriceCop: z.number().min(0).nullable().default(null),
  minPriceCop: z.number().min(0).nullable().default(null),
  maxPriceCop: z.number().min(0).nullable().default(null),
  sourceCount: z.number().int().min(0).default(0),
  sources: z.array(PriceSourceSchema).default([]),
  provider: WebSuggestionProviderSchema,
  detectedPackHint: DetectedPackHintSchema.nullable().default(null),
  fetchedAt: z.string().min(1),
})
export type WebSuggestion = z.infer<typeof WebSuggestionSchema>
