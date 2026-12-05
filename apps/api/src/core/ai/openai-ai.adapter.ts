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

const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1'
const DEFAULT_TEXT_TIMEOUT_MS = 15_000
const DEFAULT_VISION_TIMEOUT_MS = 45_000

export interface OpenAiAdapterOptions {
  apiKey: string
  models?: Partial<Record<keyof AiModelRouting, string | undefined>>
  fetchFn?: typeof fetch
  baseUrl?: string
  timeoutMs?: number
  visionTimeoutMs?: number
}

interface OpenAiChatCompletionResponse {
  choices?: Array<{
    message?: {
      content?: string | null
    }
  }>
}

function isAbortLikeError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'AbortError' || error.name === 'TimeoutError')
  )
}

export class OpenAiAdapter implements AiAssistantPort {
  readonly provider: LlmProvider = 'openai'
  readonly isConfigured: boolean
  readonly models: AiModelRouting

  private readonly apiKey: string
  private readonly fetchFn: typeof fetch
  private readonly baseUrl: string
  private readonly timeoutMs: number
  private readonly visionTimeoutMs: number

  constructor(options: OpenAiAdapterOptions) {
    this.apiKey = options.apiKey.trim()
    this.isConfigured = this.apiKey.length > 0
    this.models = resolveDefaultAiModels('openai', options.models)
    this.fetchFn = options.fetchFn ?? fetch
    this.baseUrl = (options.baseUrl ?? DEFAULT_OPENAI_BASE_URL).replace(/\/+$/, '')
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TEXT_TIMEOUT_MS
    this.visionTimeoutMs = options.visionTimeoutMs ?? DEFAULT_VISION_TIMEOUT_MS
  }

  private async chatJson(
    model: string,
    userContent: string | Array<Record<string, unknown>>,
    timeoutMs: number,
  ): Promise<string> {
    if (!this.isConfigured) {
      throw new AiAssistantError(
        'NOT_CONFIGURED',
        'Falta LLM_API_KEY para OpenAI en el backend',
      )
    }

    const url = `${this.baseUrl}/chat/completions`
    let response: Response
    try {
      response = await this.fetchFn(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content: 'Responde estrictamente en JSON válido siguiendo el esquema solicitado.',
            },
            {
              role: 'user',
              content: userContent,
            },
          ],
        }),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      if (isAbortLikeError(error)) {
        throw new AiAssistantError(
          'TIMEOUT',
          `La consulta a OpenAI (${model}) excedió el tiempo límite`,
        )
      }
      throw new AiAssistantError('UPSTREAM_ERROR', `Error de red consultando OpenAI (${model})`)
    }

    if (!response.ok) {
      throw new AiAssistantError(
        'UPSTREAM_ERROR',
        `OpenAI (${model}) respondió con estado HTTP ${response.status}`,
        response.status,
      )
    }

    let data: OpenAiChatCompletionResponse
    try {
      data = (await response.json()) as OpenAiChatCompletionResponse
    } catch {
      throw new AiAssistantError(
        'INVALID_RESPONSE',
        `OpenAI (${model}) devolvió un cuerpo JSON inválido`,
      )
    }

    const text = data.choices?.[0]?.message?.content?.trim()
    if (!text) {
      throw new AiAssistantError(
        'INVALID_RESPONSE',
        `OpenAI (${model}) no devolvió contenido textual`,
      )
    }

    return text
  }

  async normalizeWebSuggestion(
    input: NormalizeWebSuggestionInput,
  ): Promise<AiNormalizedWebSuggestion> {
    const prompt = buildNormalizeWebSuggestionPrompt(input)
    const rawText = await this.chatJson(this.models.fast, prompt, this.timeoutMs)
    return parseNormalizedWebSuggestionPayload(rawText, input.title)
  }

  async suggestDianTaxRate(input: SuggestDianTaxRateInput): Promise<SuggestDianTaxRateOutput> {
    const prompt = buildDianTaxRatePrompt(input)
    const rawText = await this.chatJson(this.models.reasoning, prompt, this.timeoutMs)
    return parseDianTaxSuggestionPayload(rawText, this.models.reasoning)
  }

  async extractInvoiceFromDocument(
    input: ExtractInvoiceDocumentInput,
  ): Promise<AiExtractedInvoice> {
    const prompt = buildExtractInvoicePrompt(input.fileName)
    const dataUrl = `data:${input.mimeType};base64,${input.base64Data}`
    const attachmentBlock: Record<string, unknown> =
      input.mimeType === 'application/pdf'
        ? {
            type: 'file',
            file: {
              filename: input.fileName,
              file_data: dataUrl,
            },
          }
        : {
            type: 'image_url',
            image_url: {
              url: dataUrl,
              detail: 'high',
            },
          }

    const rawText = await this.chatJson(
      this.models.vision,
      [{ type: 'text', text: prompt }, attachmentBlock],
      this.visionTimeoutMs,
    )
    return parseExtractedInvoicePayload(rawText)
  }
}
