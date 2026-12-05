import { WebSuggestionSchema, type PriceSource, type WebSuggestion } from '@surto/shared'
import { detectPackHint, extractPresentationFromText } from './pack-detector.js'
import { aggregateCopPrices, extractCopPrices } from './price-parser.js'
import { ProductLookupError, type ProductLookupPort } from './product-lookup.port.js'

const DEFAULT_TAVILY_BASE_URL = 'https://api.tavily.com'

export const COLOMBIA_PREFERRED_DOMAINS = [
  'farmatodo.com.co',
  'cruzverde.com.co',
  'larebajavirtual.com',
  'locatelcolombia.com',
  'drogueriascafam.com.co',
  'exito.com',
  'panamericana.com.co',
  'mercadolibre.com.co',
] as const

export interface TavilyLookupAdapterOptions {
  apiKey: string
  fetchFn?: typeof fetch
  baseUrl?: string
  preferredDomains?: readonly string[]
  now?: () => Date
}

interface TavilyResultItem {
  title?: unknown
  url?: unknown
  content?: unknown
  raw_content?: unknown
}

function cleanRetailTitle(raw: string): string {
  return raw
    .replace(/\s+[|–—-]\s+(?:Farmatodo|Cruz Verde|La Rebaja|Éxito|Exito|Panamericana|Locatel|Droguer[ií]as?\s+Cafam|Mercado\s*Libre|Falabella).*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 150)
}

function extractStoreFromUrl(url: string | null | undefined): string {
  if (!url) return 'Web Colombia'
  try {
    const hostname = new URL(url).hostname.replace(/^www\./i, '')
    return hostname || 'Web Colombia'
  } catch {
    return 'Web Colombia'
  }
}

function normalizeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null
  } catch {
    return null
  }
}

function extractFirstImageUrl(images: unknown): string | null {
  if (!Array.isArray(images)) return null
  for (const entry of images) {
    if (typeof entry === 'string') {
      const normalized = normalizeHttpUrl(entry)
      if (normalized) return normalized
    } else if (entry && typeof entry === 'object' && 'url' in entry) {
      const normalized = normalizeHttpUrl((entry as { url?: unknown }).url)
      if (normalized) return normalized
    }
  }
  return null
}

export class TavilyLookupAdapter implements ProductLookupPort {
  private readonly apiKey: string
  private readonly fetchFn: typeof fetch
  private readonly baseUrl: string
  private readonly preferredDomains: readonly string[]
  private readonly now: () => Date

  constructor(options: TavilyLookupAdapterOptions) {
    this.apiKey = options.apiKey.trim()
    this.fetchFn = options.fetchFn ?? fetch
    this.baseUrl = (options.baseUrl ?? DEFAULT_TAVILY_BASE_URL).replace(/\/+$/, '')
    this.preferredDomains = options.preferredDomains ?? COLOMBIA_PREFERRED_DOMAINS
    this.now = options.now ?? (() => new Date())
  }

  async lookupByBarcode(barcode: string): Promise<WebSuggestion | null> {
    const normalizedBarcode = barcode.trim()
    if (!normalizedBarcode || !this.apiKey) return null

    const response = await this.fetchFn(`${this.baseUrl}/search`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        query: `${normalizedBarcode} precio Colombia`,
        topic: 'general',
        country: 'colombia',
        include_images: true,
        include_domains: [...this.preferredDomains],
        include_domains_mode: 'prefer',
      }),
    })

    if (!response.ok) {
      throw new ProductLookupError(
        response.status,
        `Tavily respondió con estado HTTP ${response.status}`,
      )
    }

    const data = (await response.json()) as {
      results?: TavilyResultItem[]
      images?: unknown
    }

    const results = Array.isArray(data.results) ? data.results : []
    if (results.length === 0) return null

    const sources: PriceSource[] = []
    let bestTitle: string | null = null
    let bestDescription: string | null = null
    const bestImageUrl = extractFirstImageUrl(data.images)

    for (const item of results) {
      const rawTitle = typeof item.title === 'string' ? item.title.trim() : ''
      if (rawTitle && !bestTitle) {
        bestTitle = cleanRetailTitle(rawTitle)
      }

      const content = typeof item.content === 'string' ? item.content.trim() : ''
      const rawContent = typeof item.raw_content === 'string' ? item.raw_content.trim() : ''
      if (content && !bestDescription) {
        bestDescription = content.slice(0, 480)
      }

      const link = normalizeHttpUrl(item.url)
      const prices = extractCopPrices(`${rawTitle} ${content} ${rawContent}`)
      if (prices.length > 0) {
        sources.push({
          store: extractStoreFromUrl(link),
          priceCop: prices[0]!,
          url: link,
        })
      }
    }

    if (!bestTitle) return null

    const aggregated = aggregateCopPrices(sources)
    const detectedPackHint = detectPackHint(bestTitle, bestDescription)
    const presentation =
      extractPresentationFromText(bestTitle) ?? extractPresentationFromText(bestDescription)

    return WebSuggestionSchema.parse({
      barcode: normalizedBarcode,
      title: bestTitle,
      presentation,
      description: bestDescription,
      imageUrl: bestImageUrl,
      averagePriceCop: aggregated.averagePriceCop,
      minPriceCop: aggregated.minPriceCop,
      maxPriceCop: aggregated.maxPriceCop,
      sourceCount: aggregated.sourceCount,
      sources: aggregated.filteredSources,
      provider: 'tavily',
      detectedPackHint,
      fetchedAt: this.now().toISOString(),
    })
  }
}
