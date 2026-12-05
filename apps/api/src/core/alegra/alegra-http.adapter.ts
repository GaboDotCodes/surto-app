import {
  AlegraCompanySchema,
  AlegraCreateItemInputSchema,
  AlegraInventoryAdjustmentInputSchema,
  AlegraInventoryAdjustmentSchema,
  AlegraItemSchema,
  AlegraPriceListSchema,
  AlegraTaxSchema,
  AlegraUpdateItemInputSchema,
  AlegraWarehouseSchema,
  type AlegraCompany,
  type AlegraCreateItemInput,
  type AlegraId,
  type AlegraInventoryAdjustment,
  type AlegraInventoryAdjustmentInput,
  type AlegraItem,
  type AlegraPriceList,
  type AlegraTax,
  type AlegraUpdateItemInput,
  type AlegraWarehouse,
} from '@surto/shared'
import { z } from 'zod'
import {
  AlegraAuthError,
  AlegraTimeoutError,
  AlegraUpstreamError,
  type AlegraPort,
} from './alegra.port.js'

const DEFAULT_ALEGRA_BASE_URL = 'https://api.alegra.com/api/v1'
const DEFAULT_MAX_CONCURRENCY = 3
const DEFAULT_MAX_RETRIES = 3
const DEFAULT_BASE_BACKOFF_MS = 500
const DEFAULT_RATE_LIMIT_THRESHOLD = 10
const MAX_ALEGRA_PAGE_LIMIT = 30

export type SleepFn = (ms: number) => Promise<void>

export interface AlegraHttpAdapterOptions {
  email: string
  apiToken: string
  baseUrl?: string
  fetch?: typeof fetch
  sleep?: SleepFn
  maxConcurrency?: number
  maxRetries?: number
  baseBackoffMs?: number
  rateLimitThreshold?: number
}

interface RateLimitState {
  limit: number | null
  remaining: number | null
  resetSeconds: number | null
  observedAtMs: number
}

const defaultSleep: SleepFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

class ConcurrencySemaphore {
  private readonly maxConcurrent: number
  private active = 0
  private readonly waiters: Array<() => void> = []

  constructor(maxConcurrent: number) {
    this.maxConcurrent = Math.max(1, maxConcurrent)
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.maxConcurrent) {
      await new Promise<void>((resolve) => {
        this.waiters.push(resolve)
      })
    }
    this.active += 1
    try {
      return await task()
    } finally {
      this.active -= 1
      const next = this.waiters.shift()
      if (next) {
        next()
      }
    }
  }
}

function parsePositiveHeaderNumber(headers: Headers, name: string): number | null {
  const raw = headers.get(name)
  if (raw === null) {
    return null
  }
  const parsed = Number(raw.trim())
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
}

function isAbortOrTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false
  }
  if (error.name === 'AbortError' || error.name === 'TimeoutError') {
    return true
  }
  const cause = (error as { cause?: { code?: unknown; name?: unknown } }).cause
  if (cause) {
    if (cause.name === 'AbortError' || cause.name === 'TimeoutError') {
      return true
    }
    if (
      cause.code === 'ETIMEDOUT' ||
      cause.code === 'UND_ERR_HEADERS_TIMEOUT' ||
      cause.code === 'UND_ERR_BODY_TIMEOUT' ||
      cause.code === 'UND_ERR_CONNECT_TIMEOUT'
    ) {
      return true
    }
  }
  return /timed?\s*out|aborted/i.test(error.message)
}

function unwrapArrayPayload(payload: unknown): unknown[] {
  if (Array.isArray(payload)) {
    return payload
  }
  if (
    payload !== null &&
    typeof payload === 'object' &&
    'data' in payload &&
    Array.isArray((payload as { data?: unknown }).data)
  ) {
    return (payload as { data: unknown[] }).data
  }
  return []
}

export class AlegraHttpAdapter implements AlegraPort {
  private readonly baseUrl: string
  private readonly authHeader: string
  private readonly fetchImpl: typeof fetch
  private readonly sleepImpl: SleepFn
  private readonly semaphore: ConcurrencySemaphore
  private readonly maxRetries: number
  private readonly baseBackoffMs: number
  private readonly rateLimitThreshold: number
  private rateLimit: RateLimitState = {
    limit: null,
    remaining: null,
    resetSeconds: null,
    observedAtMs: 0,
  }

  constructor(options: AlegraHttpAdapterOptions) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_ALEGRA_BASE_URL).replace(/\/+$/, '')
    const encoded = Buffer.from(`${options.email}:${options.apiToken}`).toString('base64')
    this.authHeader = `Basic ${encoded}`
    this.fetchImpl = options.fetch ?? globalThis.fetch
    this.sleepImpl = options.sleep ?? defaultSleep
    this.semaphore = new ConcurrencySemaphore(options.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY)
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES
    this.baseBackoffMs = options.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS
    this.rateLimitThreshold = options.rateLimitThreshold ?? DEFAULT_RATE_LIMIT_THRESHOLD
  }

  async getCompany(): Promise<AlegraCompany> {
    const payload = await this.requestJson<unknown>('GET', '/company')
    return AlegraCompanySchema.parse(payload)
  }

  async getWarehouses(): Promise<AlegraWarehouse[]> {
    const warehouses: AlegraWarehouse[] = []
    let start = 0
    const maxPages = 10

    for (let page = 0; page < maxPages; page += 1) {
      const payload = await this.requestJson<unknown>(
        'GET',
        `/warehouses?start=${start}&limit=${MAX_ALEGRA_PAGE_LIMIT}`,
      )
      const batch = z.array(AlegraWarehouseSchema).parse(unwrapArrayPayload(payload))
      warehouses.push(...batch)
      if (batch.length < MAX_ALEGRA_PAGE_LIMIT) {
        break
      }
      start += MAX_ALEGRA_PAGE_LIMIT
    }

    return warehouses
  }

  async getPriceLists(): Promise<AlegraPriceList[]> {
    const payload = await this.requestJson<unknown>('GET', '/price-lists')
    return z.array(AlegraPriceListSchema).parse(unwrapArrayPayload(payload))
  }

  async getTaxes(): Promise<AlegraTax[]> {
    const payload = await this.requestJson<unknown>('GET', '/taxes')
    return z.array(AlegraTaxSchema).parse(unwrapArrayPayload(payload))
  }

  async findItemByReference(reference: string): Promise<AlegraItem | null> {
    const normalized = reference.trim()
    if (!normalized) {
      return null
    }

    const query = new URLSearchParams({
      reference: normalized,
      limit: String(MAX_ALEGRA_PAGE_LIMIT),
    })

    const payload = await this.requestJson<unknown>('GET', `/items?${query.toString()}`)
    const items = z.array(AlegraItemSchema).parse(unwrapArrayPayload(payload))

    return items.find((item) => item.reference?.trim() === normalized) ?? null
  }

  async createItem(input: AlegraCreateItemInput): Promise<AlegraItem> {
    const validated = AlegraCreateItemInputSchema.parse(input)
    const payload = await this.requestJson<unknown>('POST', '/items', validated)
    return AlegraItemSchema.parse(payload)
  }

  async updateItem(id: AlegraId, input: AlegraUpdateItemInput): Promise<AlegraItem> {
    const validated = AlegraUpdateItemInputSchema.parse(input)
    const payload = await this.requestJson<unknown>(
      'PUT',
      `/items/${encodeURIComponent(id)}`,
      validated,
    )
    return AlegraItemSchema.parse(payload)
  }

  async createInventoryAdjustment(
    input: AlegraInventoryAdjustmentInput,
  ): Promise<AlegraInventoryAdjustment> {
    const validated = AlegraInventoryAdjustmentInputSchema.parse(input)
    const payload = await this.requestJson<unknown>('POST', '/inventory-adjustments', validated)
    return AlegraInventoryAdjustmentSchema.parse(payload)
  }

  private async requestJson<T>(
    method: 'GET' | 'POST' | 'PUT',
    path: string,
    body?: unknown,
  ): Promise<T> {
    return this.semaphore.run(async () => {
      const url = `${this.baseUrl}${path}`
      const headers: Record<string, string> = {
        Authorization: this.authHeader,
        Accept: 'application/json',
      }
      let serializedBody: string | undefined
      if (body !== undefined) {
        headers['Content-Type'] = 'application/json'
        serializedBody = JSON.stringify(body)
      }

      for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
        await this.applyProactiveThrottle()

        let response: Response
        try {
          response = await this.fetchImpl(url, {
            method,
            headers,
            body: serializedBody,
          })
        } catch (err) {
          const isTimeout = isAbortOrTimeoutError(err)
          if (isTimeout) {
            if (method === 'GET' && attempt < this.maxRetries) {
              await this.sleepImpl(this.computeBackoffMs(attempt))
              continue
            }
            throw new AlegraTimeoutError(
              'Tiempo de espera agotado al comunicarse con Alegra; verifica el estado antes de reintentar',
              504,
            )
          }
          if (method === 'GET' && attempt < this.maxRetries) {
            await this.sleepImpl(this.computeBackoffMs(attempt))
            continue
          }
          if (attempt < this.maxRetries) {
            await this.sleepImpl(this.computeBackoffMs(attempt))
            continue
          }
          throw new AlegraUpstreamError(503, 'No se pudo establecer conexión de red con Alegra')
        }

        this.updateRateLimitState(response.headers)

        if (response.status === 401 || response.status === 403) {
          throw new AlegraAuthError(
            response.status,
            response.status === 401
              ? 'Credenciales de Alegra inválidas o expiradas (401)'
              : 'La cuenta de Alegra no tiene permisos para esta operación (403)',
          )
        }

        if (response.status === 429) {
          if (attempt < this.maxRetries) {
            const retryWaitMs = this.computeRateLimitRetryMs(response.headers, attempt)
            await this.sleepImpl(retryWaitMs)
            this.rateLimit.remaining = null
            continue
          }
          throw new AlegraUpstreamError(
            429,
            'Alegra excedió el límite de solicitudes (429) tras los reintentos configurados',
          )
        }

        if (response.status === 504) {
          if (method === 'GET' && attempt < this.maxRetries) {
            await this.sleepImpl(this.computeBackoffMs(attempt))
            continue
          }
          throw new AlegraTimeoutError(
            'Alegra no respondió a tiempo (504 Gateway Timeout); verifica el estado antes de reintentar',
            504,
          )
        }

        if (response.status >= 500) {
          if (attempt < this.maxRetries) {
            await this.sleepImpl(this.computeBackoffMs(attempt))
            continue
          }
          throw new AlegraUpstreamError(
            response.status,
            `Alegra devolvió un error temporal del servidor (${response.status})`,
          )
        }

        if (!response.ok) {
          const detail = await this.extractSafeErrorMessage(response)
          throw new AlegraUpstreamError(
            response.status,
            `Alegra rechazó la solicitud (${response.status}): ${detail}`,
          )
        }

        const text = await response.text()
        if (!text.trim()) {
          return {} as T
        }
        return JSON.parse(text) as T
      }

      throw new AlegraUpstreamError(503, 'No se pudo completar la solicitud hacia Alegra')
    })
  }

  private updateRateLimitState(headers: Headers): void {
    const limit = parsePositiveHeaderNumber(headers, 'x-rate-limit-limit')
    const remaining = parsePositiveHeaderNumber(headers, 'x-rate-limit-remaining')
    const resetSeconds = parsePositiveHeaderNumber(headers, 'x-rate-limit-reset')

    if (limit !== null || remaining !== null || resetSeconds !== null) {
      this.rateLimit = {
        limit: limit ?? this.rateLimit.limit,
        remaining: remaining ?? this.rateLimit.remaining,
        resetSeconds: resetSeconds ?? this.rateLimit.resetSeconds,
        observedAtMs: Date.now(),
      }
    }
  }

  private async applyProactiveThrottle(): Promise<void> {
    const { remaining, resetSeconds, observedAtMs } = this.rateLimit
    if (remaining === null || remaining >= this.rateLimitThreshold) {
      return
    }

    const elapsedMs = Math.max(0, Date.now() - observedAtMs)
    const remainingWindowMs = Math.max(0, (resetSeconds ?? 1) * 1000 - elapsedMs)

    if (remainingWindowMs === 0) {
      return
    }

    const delayMs =
      remaining === 0
        ? remainingWindowMs
        : Math.max(250, Math.ceil(remainingWindowMs / (remaining + 1)))

    await this.sleepImpl(delayMs)
    if (remaining === 0) {
      this.rateLimit.remaining = null
    }
  }

  private computeBackoffMs(attempt: number): number {
    return this.baseBackoffMs * 2 ** attempt
  }

  private computeRateLimitRetryMs(headers: Headers, attempt: number): number {
    const resetSeconds =
      parsePositiveHeaderNumber(headers, 'x-rate-limit-reset') ??
      parsePositiveHeaderNumber(headers, 'retry-after')
    const backoffMs = this.computeBackoffMs(attempt)
    if (resetSeconds !== null && resetSeconds > 0) {
      return Math.max(resetSeconds * 1000, backoffMs)
    }
    return backoffMs
  }

  private async extractSafeErrorMessage(response: Response): Promise<string> {
    try {
      const payload = (await response.json()) as { message?: unknown }
      if (typeof payload.message === 'string' && payload.message.trim()) {
        return payload.message.trim().slice(0, 200)
      }
    } catch {
      // Ignore non-JSON error bodies
    }
    return response.statusText || 'Error sin detalle'
  }
}
