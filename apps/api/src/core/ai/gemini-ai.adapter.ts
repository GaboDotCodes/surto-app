import type {
  AiExtractedInvoice,
  AiModelRouting,
  AiNormalizedWebSuggestion,
  LlmProvider,
} from '@surto/shared'
import {
  AiAssistantError,
  buildDianTaxRatePrompt,
  buildExtractInvoicePrompt,
  buildNormalizeWebSuggestionPrompt,
  parseDianTaxSuggestionPayload,
  parseExtractedInvoicePayload,
  parseNormalizedWebSuggestionPayload,
  resolveDefaultAiModels,
  type AiAssistantPort,
  type ExtractInvoiceDocumentInput,
  type NormalizeWebSuggestionInput,
  type SuggestDianTaxRateInput,
  type SuggestDianTaxRateOutput,
} from './ai-assistant.port.js'

const DEFAULT_GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta'
const DEFAULT_TEXT_TIMEOUT_MS = 15_000
const DEFAULT_VISION_TIMEOUT_MS = 45_000

export interface GeminiAiAdapterOptions {
  apiKey: string
  models?: Partial<Record<keyof AiModelRouting, string | undefined>>
  fetchFn?: typeof fetch
  baseUrl?: string
  timeoutMs?: number
  visionTimeoutMs?: number
}

interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string
      }>
    }
  }>
}

function isAbortLikeError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'AbortError' || error.name === 'TimeoutError')
  )
}

export class GeminiAiAdapter implements AiAssistantPort {
  readonly provider: LlmProvider = 'gemini'
  readonly isConfigured: boolean
  readonly models: AiModelRouting

  private readonly apiKey: string
  private readonly fetchFn: typeof fetch
  private readonly baseUrl: string
  private readonly timeoutMs: number
  private readonly visionTimeoutMs: number

  constructor(options: GeminiAiAdapterOptions) {
    this.apiKey = options.apiKey.trim()
    this.isConfigured = this.apiKey.length > 0
    this.models = resolveDefaultAiModels('gemini', options.models)
    this.fetchFn = options.fetchFn ?? fetch
    this.baseUrl = (options.baseUrl ?? DEFAULT_GEMINI_BASE_URL).replace(/\/+$/, '')
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TEXT_TIMEOUT_MS
    this.visionTimeoutMs = options.visionTimeoutMs ?? DEFAULT_VISION_TIMEOUT_MS
  }

  private async generateJson(
    model: string,
    parts: Array<Record<string, unknown>>,
    timeoutMs: number,
  ): Promise<string> {
    if (!this.isConfigured) {
      throw new AiAssistantError(
        'NOT_CONFIGURED',
        'Falta LLM_API_KEY para Google Gemini en el backend',
      )
    }

    const url = `${this.baseUrl}/models/${encodeURIComponent(model)}:generateContent`
    let response: Response
    try {
      response = await this.fetchFn(url, {
        method: 'POST',
        headers: {
          'x-goog-api-key': this.apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.1,
          },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      if (isAbortLikeError(error)) {
        throw new AiAssistantError(
          'TIMEOUT',
          `La consulta a Google Gemini (${model}) excedió el tiempo límite`,
        )
      }
      throw new AiAssistantError(
        'UPSTREAM_ERROR',
        `Error de red consultando Google Gemini (${model})`,
      )
    }

    if (!response.ok) {
      throw new AiAssistantError(
        'UPSTREAM_ERROR',
        `Google Gemini (${model}) respondió con estado HTTP ${response.status}`,
        response.status,
      )
    }

    let data: GeminiGenerateContentResponse
    try {
      data = (await response.json()) as GeminiGenerateContentResponse
    } catch {
      throw new AiAssistantError(
        'INVALID_RESPONSE',
        `Google Gemini (${model}) devolvió un cuerpo JSON inválido`,
      )
    }

    const text = data.candidates?.[0]?.content?.parts
      ?.map((part) => part.text ?? '')
      .join('')
      .trim()

    if (!text) {
      throw new AiAssistantError(
        'INVALID_RESPONSE',
        `Google Gemini (${model}) no devolvió contenido textual`,
      )
    }

    return text
  }

  async normalizeWebSuggestion(
    input: NormalizeWebSuggestionInput,
  ): Promise<AiNormalizedWebSuggestion> {
    const prompt = buildNormalizeWebSuggestionPrompt(input)
    const rawText = await this.generateJson(
      this.models.fast,
      [{ text: prompt }],
      this.timeoutMs,
    )
    return parseNormalizedWebSuggestionPayload(rawText, input.title)
  }

  async suggestDianTaxRate(input: SuggestDianTaxRateInput): Promise<SuggestDianTaxRateOutput> {
    const prompt = buildDianTaxRatePrompt(input)
    const rawText = await this.generateJson(
      this.models.reasoning,
      [{ text: prompt }],
      this.timeoutMs,
    )
    return parseDianTaxSuggestionPayload(rawText, this.models.reasoning)
  }

  async extractInvoiceFromDocument(
    input: ExtractInvoiceDocumentInput,
  ): Promise<AiExtractedInvoice> {
    const prompt = buildExtractInvoicePrompt(input.fileName)
    const rawText = await this.generateJson(
      this.models.vision,
      [
        { text: prompt },
        {
          inlineData: {
            mimeType: input.mimeType,
            data: input.base64Data,
          },
        },
      ],
      this.visionTimeoutMs,
    )
    return parseExtractedInvoicePayload(rawText)
  }
}
