import {
  AiExtractedInvoiceSchema,
  AiNormalizedWebSuggestionSchema,
  type AiExtractedInvoice,
  type AiModelRouting,
  type AiNormalizedWebSuggestion,
  type LlmProvider,
} from '@surto/shared'
import {
  AiAssistantError,
  resolveDefaultAiModels,
  type AiAssistantPort,
  type ExtractInvoiceDocumentInput,
  type NormalizeWebSuggestionInput,
  type SuggestDianTaxRateInput,
  type SuggestDianTaxRateOutput,
} from './ai-assistant.port.js'

export interface FakeAiCallRecord {
  task: 'normalizeWebSuggestion' | 'suggestDianTaxRate' | 'extractInvoiceFromDocument'
  model: string
  input: unknown
}

export interface FakeAiAdapterOptions {
  provider?: Exclude<LlmProvider, 'none'>
  models?: Partial<Record<keyof AiModelRouting, string | undefined>>
  normalizedByBarcode?: Record<string, AiNormalizedWebSuggestion>
  taxByBarcode?: Record<string, Omit<SuggestDianTaxRateOutput, 'modelUsed'> & { modelUsed?: string | null }>
  extractedInvoicesByFileName?: Record<string, AiExtractedInvoice>
  defaultExtractedInvoice?: AiExtractedInvoice | null
  normalizeError?: Error | null
  taxError?: Error | null
  invoiceError?: Error | null
  failAllWith?: Error | null
}

export class FakeAiAdapter implements AiAssistantPort {
  readonly provider: Exclude<LlmProvider, 'none'>
  readonly isConfigured = true
  readonly models: AiModelRouting
  readonly calls: FakeAiCallRecord[] = []

  private readonly normalizedByBarcode = new Map<string, AiNormalizedWebSuggestion>()
  private readonly taxByBarcode = new Map<
    string,
    Omit<SuggestDianTaxRateOutput, 'modelUsed'> & { modelUsed?: string | null }
  >()
  private readonly extractedInvoicesByFileName = new Map<string, AiExtractedInvoice>()
  private defaultExtractedInvoice: AiExtractedInvoice | null
  normalizeError: Error | null
  taxError: Error | null
  invoiceError: Error | null
  failAllWith: Error | null

  constructor(options: FakeAiAdapterOptions = {}) {
    this.provider = options.provider ?? 'gemini'
    this.models = resolveDefaultAiModels(this.provider, options.models)
    this.defaultExtractedInvoice = options.defaultExtractedInvoice ?? null
    this.normalizeError = options.normalizeError ?? null
    this.taxError = options.taxError ?? null
    this.invoiceError = options.invoiceError ?? null
    this.failAllWith = options.failAllWith ?? null

    for (const [barcode, value] of Object.entries(options.normalizedByBarcode ?? {})) {
      this.normalizedByBarcode.set(barcode.trim(), AiNormalizedWebSuggestionSchema.parse(value))
    }
    for (const [barcode, value] of Object.entries(options.taxByBarcode ?? {})) {
      this.taxByBarcode.set(barcode.trim(), value)
    }
    for (const [fileName, value] of Object.entries(options.extractedInvoicesByFileName ?? {})) {
      this.extractedInvoicesByFileName.set(fileName.trim(), AiExtractedInvoiceSchema.parse(value))
    }
  }

  async normalizeWebSuggestion(
    input: NormalizeWebSuggestionInput,
  ): Promise<AiNormalizedWebSuggestion> {
    this.calls.push({
      task: 'normalizeWebSuggestion',
      model: this.models.fast,
      input,
    })

    const err = this.failAllWith ?? this.normalizeError
    if (err) throw err

    const configured = this.normalizedByBarcode.get(input.barcode.trim())
    if (configured) {
      return structuredClone(configured)
    }

    return AiNormalizedWebSuggestionSchema.parse({
      title: input.title,
      presentation: input.presentation,
      description: input.description,
      detectedPackHint: input.detectedPackHint,
    })
  }

  async suggestDianTaxRate(input: SuggestDianTaxRateInput): Promise<SuggestDianTaxRateOutput> {
    this.calls.push({
      task: 'suggestDianTaxRate',
      model: this.models.reasoning,
      input,
    })

    const err = this.failAllWith ?? this.taxError
    if (err) throw err

    const configured = this.taxByBarcode.get(input.barcode.trim())
    if (configured) {
      return {
        taxPercent: configured.taxPercent,
        rationale: configured.rationale ?? null,
        confidence: configured.confidence ?? null,
        modelUsed: configured.modelUsed ?? this.models.reasoning,
      }
    }

    return {
      taxPercent: 19,
      rationale: 'Tarifa general IVA 19% Colombia',
      confidence: 'medium',
      modelUsed: this.models.reasoning,
    }
  }

  async extractInvoiceFromDocument(
    input: ExtractInvoiceDocumentInput,
  ): Promise<AiExtractedInvoice> {
    this.calls.push({
      task: 'extractInvoiceFromDocument',
      model: this.models.vision,
      input,
    })

    const err = this.failAllWith ?? this.invoiceError
    if (err) throw err

    const configured =
      this.extractedInvoicesByFileName.get(input.fileName.trim()) ?? this.defaultExtractedInvoice
    if (!configured) {
      throw new AiAssistantError(
        'INVALID_RESPONSE',
        `FakeAiAdapter no tiene factura configurada para ${input.fileName}`,
      )
    }

    return structuredClone(configured)
  }
}
