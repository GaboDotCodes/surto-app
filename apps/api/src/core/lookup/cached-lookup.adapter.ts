import { eq } from 'drizzle-orm'
import { WebSuggestionSchema, type WebSuggestion } from '@surto/shared'
import type { DatabaseClient } from '../../db/client.js'
import { productLookupCache } from '../../db/schema.js'
import type { ProductLookupPort } from './product-lookup.port.js'

export const DEFAULT_LOOKUP_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000

export interface CachedProductLookupAdapterOptions {
  dbClient: DatabaseClient
  inner: ProductLookupPort
  ttlMs?: number
  now?: () => Date
}

export class CachedProductLookupAdapter implements ProductLookupPort {
  private readonly dbClient: DatabaseClient
  private readonly inner: ProductLookupPort
  private readonly ttlMs: number
  private readonly now: () => Date

  constructor(options: CachedProductLookupAdapterOptions) {
    this.dbClient = options.dbClient
    this.inner = options.inner
    this.ttlMs = options.ttlMs ?? DEFAULT_LOOKUP_CACHE_TTL_MS
    this.now = options.now ?? (() => new Date())
  }

  async lookupByBarcode(barcode: string): Promise<WebSuggestion | null> {
    const normalized = barcode.trim()
    if (!normalized) return null

    const nowDate = this.now()
    const nowIso = nowDate.toISOString()

    if (this.dbClient.sqlite.open) {
      const cached = this.dbClient.db
        .select()
        .from(productLookupCache)
        .where(eq(productLookupCache.barcode, normalized))
        .get()

      if (cached && cached.expiresAt > nowIso) {
        try {
          const parsed = WebSuggestionSchema.safeParse(JSON.parse(cached.payloadJson) as unknown)
          if (parsed.success) {
            return {
              ...parsed.data,
              provider: 'cache',
            }
          }
        } catch {
          // Corrupted cache entry: fall through to fresh lookup
        }
      }
    }

    const fresh = await this.inner.lookupByBarcode(normalized)
    if (!fresh) {
      return null
    }

    const validated = WebSuggestionSchema.parse(fresh)
    if (this.dbClient.sqlite.open) {
      const refreshedNow = this.now()
      const fetchedAt = validated.fetchedAt || refreshedNow.toISOString()
      const expiresAt = new Date(refreshedNow.getTime() + this.ttlMs).toISOString()
      const payloadJson = JSON.stringify(validated)

      this.dbClient.db
        .insert(productLookupCache)
        .values({
          barcode: normalized,
          provider: validated.provider,
          payloadJson,
          fetchedAt,
          expiresAt,
        })
        .onConflictDoUpdate({
          target: productLookupCache.barcode,
          set: {
            provider: validated.provider,
            payloadJson,
            fetchedAt,
            expiresAt,
          },
        })
        .run()
    }

    return validated
  }
}
