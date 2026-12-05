import { WebSuggestionSchema, type PriceSource, type WebSuggestion } from '@surto/shared'
import { detectPackHint, extractPresentationFromText } from './pack-detector.js'
import { aggregateCopPrices, extractCopPrices, parseSingleCopPrice } from './price-parser.js'
import { ProductLookupError, type ProductLookupPort } from './product-lookup.port.js'

const DEFAULT_SERPER_BASE_URL = 'https://google.serper.dev'

export interface SerperLookupAdapterOptions {
  apiKey: string
  fetchFn?: typeof fetch
  baseUrl?: string
  now?: () => Date
}

interface SerperShoppingItem {
  title?: unknown
  source?: unknown
  link?: unknown
  price?: unknown
  imageUrl?: unknown
  delivery?: unknown
}

interface SerperOrganicItem {
  title?: unknown
  link?: unknown
  snippet?: unknown
  imageUrl?: unknown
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

export class SerperLookupAdapter implements ProductLookupPort {
  private readonly apiKey: string
  private readonly fetchFn: typeof fetch
  private readonly baseUrl: string
  private readonly now: () => Date

  constructor(options: SerperLookupAdapterOptions) {
    this.apiKey = options.apiKey.trim()
    this.fetchFn = options.fetchFn ?? fetch
    this.baseUrl = (options.baseUrl ?? DEFAULT_SERPER_BASE_URL).replace(/\/+$/, '')
    this.now = options.now ?? (() => new Date())
  }

  private async postJson<T>(endpoint: '/shopping' | '/search', payload: Record<string, unknown>): Promise<T> {
    const response = await this.fetchFn(`${this.baseUrl}${endpoint}`, {
      method: 'POST',
      headers: {
        'X-API-KEY': this.apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    })

    if (!response.ok) {
      throw new ProductLookupError(
        response.status,
        `Serper.dev respondió con estado HTTP ${response.status}`,
      )
    }

    return (await response.json()) as T
  }

  async lookupByBarcode(barcode: string): Promise<WebSuggestion | null> {
    const normalizedBarcode = barcode.trim()
    if (!normalizedBarcode || !this.apiKey) return null

    const shoppingData = await this.postJson<{ shopping?: SerperShoppingItem[] }>('/shopping', {
      q: normalizedBarcode,
      gl: 'co',
      hl: 'es',
    })

    const shoppingItems = Array.isArray(shoppingData.shopping) ? shoppingData.shopping : []

    let organicItems: SerperOrganicItem[] = []
    if (shoppingItems.length < 2) {
      const searchData = await this.postJson<{ organic?: SerperOrganicItem[] }>('/search', {
        q: `"${normalizedBarcode}" precio Colombia`,
        gl: 'co',
        hl: 'es',
      })
      organicItems = Array.isArray(searchData.organic) ? searchData.organic : []
    }

    const sources: PriceSource[] = []
    let bestTitle: string | null = null
    let bestDescription: string | null = null
    let bestImageUrl: string | null = null

    for (const item of shoppingItems) {
      const rawTitle = typeof item.title === 'string' ? item.title.trim() : ''
      if (rawTitle && !bestTitle) {
        bestTitle = cleanRetailTitle(rawTitle)
      }

      const imageUrl = normalizeHttpUrl(item.imageUrl)
      if (imageUrl && !bestImageUrl) {
        bestImageUrl = imageUrl
      }

      const parsedPrice = parseSingleCopPrice(
        typeof item.price === 'string' || typeof item.price === 'number' ? item.price : null,
      )
      if (parsedPrice !== null) {
        const link = normalizeHttpUrl(item.link)
        const store =
          typeof item.source === 'string' && item.source.trim().length > 0
            ? item.source.trim()
            : extractStoreFromUrl(link)
        sources.push({
          store,
          priceCop: parsedPrice,
          url: link,
        })
      }
    }

    for (const item of organicItems) {
      const rawTitle = typeof item.title === 'string' ? item.title.trim() : ''
      if (rawTitle && !bestTitle) {
        bestTitle = cleanRetailTitle(rawTitle)
      }

      const snippet = typeof item.snippet === 'string' ? item.snippet.trim() : ''
      if (snippet && !bestDescription) {
        bestDescription = snippet.slice(0, 480)
      }

      const imageUrl = normalizeHttpUrl(item.imageUrl)
      if (imageUrl && !bestImageUrl) {
        bestImageUrl = imageUrl
      }

      const link = normalizeHttpUrl(item.link)
      const pricesInSnippet = extractCopPrices(`${rawTitle} ${snippet}`)
      if (pricesInSnippet.length > 0) {
        sources.push({
          store: extractStoreFromUrl(link),
          priceCop: pricesInSnippet[0]!,
          url: link,
        })
      }
    }

    if (!bestTitle) {
      return null
    }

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
      provider: 'serper',
      detectedPackHint,
      fetchedAt: this.now().toISOString(),
    })
  }
}
