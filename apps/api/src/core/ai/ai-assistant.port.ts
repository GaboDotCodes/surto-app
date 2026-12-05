import { z } from 'zod'
import {
  AiConfidenceSchema,
  AiExtractedInvoiceSchema,
  AiModelRoutingSchema,
  AiNormalizedWebSuggestionSchema,
  DianTaxPercentSchema,
  type AiConfidence,
  type AiExtractedInvoice,
  type AiModelRouting,
  type AiNormalizedWebSuggestion,
  type DetectedPackHint,
  type DianTaxPercent,
  type LlmProvider,
} from '@surto/shared'

export type AiAssistantErrorCode =
  | 'NOT_CONFIGURED'
  | 'TIMEOUT'
  | 'UPSTREAM_ERROR'
  | 'INVALID_RESPONSE'

export class AiAssistantError extends Error {
  readonly code: AiAssistantErrorCode
  readonly statusCode?: number

  constructor(code: AiAssistantErrorCode, message: string, statusCode?: number) {
    super(message)
    this.name = 'AiAssistantError'
    this.code = code
    this.statusCode = statusCode
  }
}

export interface NormalizeWebSuggestionInput {
  barcode: string
  title: string
  presentation: string | null
  description: string | null
  detectedPackHint: DetectedPackHint | null
}

export interface SuggestDianTaxRateInput {
  barcode: string
  title: string
  presentation?: string | null
  description?: string | null
}

export interface SuggestDianTaxRateOutput {
  taxPercent: DianTaxPercent
  rationale: string | null
  confidence: AiConfidence | null
  modelUsed: string | null
}

export interface ExtractInvoiceDocumentInput {
  fileName: string
  mimeType: string
  base64Data: string
}

export interface AiAssistantPort {
  readonly provider: LlmProvider
  readonly isConfigured: boolean
  readonly models: AiModelRouting | null
  normalizeWebSuggestion(input: NormalizeWebSuggestionInput): Promise<AiNormalizedWebSuggestion>
  suggestDianTaxRate(input: SuggestDianTaxRateInput): Promise<SuggestDianTaxRateOutput>
  extractInvoiceFromDocument(input: ExtractInvoiceDocumentInput): Promise<AiExtractedInvoice>
}

export const DEFAULT_GEMINI_MODELS: AiModelRouting = {
  fast: 'gemini-2.5-flash-lite',
  reasoning: 'gemini-2.5-flash',
  vision: 'gemini-2.5-pro',
}

export const DEFAULT_OPENAI_MODELS: AiModelRouting = {
  fast: 'gpt-4o-mini',
  reasoning: 'gpt-4.1-mini',
  vision: 'gpt-4o',
}

export function resolveDefaultAiModels(
  provider: Exclude<LlmProvider, 'none'>,
  overrides?: Partial<Record<keyof AiModelRouting, string | undefined>>,
): AiModelRouting {
  const defaults = provider === 'gemini' ? DEFAULT_GEMINI_MODELS : DEFAULT_OPENAI_MODELS
  const pick = (override: string | undefined, fallback: string) => {
    const trimmed = override?.trim()
    return trimmed && trimmed.length > 0 ? trimmed : fallback
  }

  return AiModelRoutingSchema.parse({
    fast: pick(overrides?.fast, defaults.fast),
    reasoning: pick(overrides?.reasoning, defaults.reasoning),
    vision: pick(overrides?.vision, defaults.vision),
  })
}

const RawDianTaxResponseSchema = z.object({
  taxPercent: DianTaxPercentSchema,
  rationale: z.string().trim().max(400).nullable().optional().default(null),
  confidence: AiConfidenceSchema.nullable().optional().default(null),
})

export function parseJsonFromModelText(rawText: string): unknown {
  const trimmed = rawText.trim()
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()

  try {
    return JSON.parse(unfenced) as unknown
  } catch {
    throw new AiAssistantError(
      'INVALID_RESPONSE',
      'El proveedor de IA devolvió una respuesta que no es JSON válido',
    )
  }
}

export function parseNormalizedWebSuggestionPayload(
  rawText: string,
  fallbackRawTitle: string,
): AiNormalizedWebSuggestion {
  const parsedJson = parseJsonFromModelText(rawText)
  const result = AiNormalizedWebSuggestionSchema.safeParse(parsedJson)
  if (!result.success) {
    throw new AiAssistantError(
      'INVALID_RESPONSE',
      'La respuesta de normalización web del proveedor de IA no cumple el esquema esperado',
    )
  }

  const hint = result.data.detectedPackHint
  return {
    ...result.data,
    detectedPackHint:
      hint && hint.isPack
        ? {
            ...hint,
            rawTitle: hint.rawTitle ?? fallbackRawTitle,
          }
        : null,
  }
}

export function parseDianTaxSuggestionPayload(
  rawText: string,
  modelUsed: string,
): SuggestDianTaxRateOutput {
  const parsedJson = parseJsonFromModelText(rawText)
  const result = RawDianTaxResponseSchema.safeParse(parsedJson)
  if (!result.success) {
    throw new AiAssistantError(
      'INVALID_RESPONSE',
      'La sugerencia de IVA DIAN del proveedor de IA no cumple el esquema esperado (0, 5 o 19)',
    )
  }

  return {
    taxPercent: result.data.taxPercent,
    rationale: result.data.rationale ?? null,
    confidence: result.data.confidence ?? null,
    modelUsed,
  }
}

export function parseExtractedInvoicePayload(rawText: string): AiExtractedInvoice {
  const parsedJson = parseJsonFromModelText(rawText)
  const result = AiExtractedInvoiceSchema.safeParse(parsedJson)
  if (!result.success) {
    throw new AiAssistantError(
      'INVALID_RESPONSE',
      'La extracción de Factura de Proveedor por IA no produjo Líneas de Factura válidas',
    )
  }

  return result.data
}

export function buildNormalizeWebSuggestionPrompt(input: NormalizeWebSuggestionInput): string {
  return [
    'Eres un asistente de catálogo para una droguería y papelería en Colombia.',
    'Normaliza el título, presentación y descripción de un producto a español limpio para punto de venta (sin nombres de tiendas como Farmatodo, Cruz Verde, Éxito o Mercado Libre).',
    'Además evalúa si el producto corresponde a un Empaque Contenedor mayorista (caja, display, paca o paquete con múltiples sellos/sobres/blísters/unidades que se venden individualmente).',
    'Responde EXCLUSIVAMENTE con un objeto JSON válido con estas claves exactas:',
    '{',
    '  "title": string (máx 150 chars, limpio y legible),',
    '  "presentation": string | null (ej. "Caja x 12 sobres", "Frasco x 120 ml"),',
    '  "description": string | null (breve descripción útil de mostrador, máx 500 chars),',
    '  "detectedPackHint": { "isPack": boolean, "suggestedUnitsPerPack": number | null (>= 2 si es empaque contenedor), "matchedPhrase": string | null, "rawTitle": string | null } | null',
    '}',
    '',
    `Datos de entrada: ${JSON.stringify(input)}`,
  ].join('\n')
}

export function buildDianTaxRatePrompt(input: SuggestDianTaxRateInput): string {
  return [
    'Eres un asesor tributario de referencia para una droguería y papelería en Colombia (reglas DIAN IVA).',
    'Clasifica la tarifa probable de IVA en Colombia para el siguiente producto: 0 (excluido/exento, p. ej. medicamentos de uso humano según Art. 424 ET, cuadernos escolares tipo libro según normativa aplicable si corresponde), 5 (tarifa diferencial, p. ej. ciertos productos de higiene femenina/canasta 5%), o 19 (tarifa general: cuidado personal, cosméticos, aseo, mayoría de papelería y suplementos gravados).',
    'Responde EXCLUSIVAMENTE con un objeto JSON válido con estas claves exactas:',
    '{',
    '  "taxPercent": 0 | 5 | 19,',
    '  "rationale": string (explicación breve en español de 1 frase, máx 240 chars),',
    '  "confidence": "high" | "medium" | "low"',
    '}',
    '',
    `Producto: ${JSON.stringify(input)}`,
  ].join('\n')
}

export function buildExtractInvoicePrompt(fileName: string): string {
  return [
    'Eres un extractor contable de alta precisión para Facturas de Proveedor en Colombia (moneda COP).',
    `Extrae todos los datos estructurados del documento adjunto (${fileName}).`,
    'Para cada Línea de Factura, devuelve descripción, SKU del proveedor si existe, código de barras GTIN/EAN si existe, cantidad facturada, costo unitario SIN IVA (o neto unitario antes de impuesto) y porcentaje de IVA (0, 5 o 19).',
    'Responde EXCLUSIVAMENTE con un objeto JSON válido con estas claves exactas:',
    '{',
    '  "supplierId": string | null (NIT del proveedor sin dígito de verificación si es posible),',
    '  "supplierName": string | null,',
    '  "invoiceNumber": string | null,',
    '  "issueDate": string | null (YYYY-MM-DD si aparece),',
    '  "lines": [',
    '    {',
    '      "lineNumber": string | null,',
    '      "supplierSku": string | null,',
    '      "gtin": string | null,',
    '      "description": string,',
    '      "invoicedQuantity": number,',
    '      "unitCost": number,',
    '      "taxPercent": number',
    '    }',
    '  ]',
    '}',
  ].join('\n')
}

export class NoneAiAdapter implements AiAssistantPort {
  readonly provider: LlmProvider = 'none'
  readonly isConfigured = false
  readonly models: AiModelRouting | null = null

  async normalizeWebSuggestion(
    _input: NormalizeWebSuggestionInput,
  ): Promise<AiNormalizedWebSuggestion> {
    throw new AiAssistantError(
      'NOT_CONFIGURED',
      'Asistencia IA desactivada (LLM_PROVIDER=none)',
    )
  }

  async suggestDianTaxRate(_input: SuggestDianTaxRateInput): Promise<SuggestDianTaxRateOutput> {
    throw new AiAssistantError(
      'NOT_CONFIGURED',
      'Asistencia IA desactivada (LLM_PROVIDER=none)',
    )
  }

  async extractInvoiceFromDocument(
    _input: ExtractInvoiceDocumentInput,
  ): Promise<AiExtractedInvoice> {
    throw new AiAssistantError(
      'NOT_CONFIGURED',
      'Asistencia IA desactivada (LLM_PROVIDER=none)',
    )
  }
}
