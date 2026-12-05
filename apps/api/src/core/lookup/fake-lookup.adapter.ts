import { WebSuggestionSchema, type WebSuggestion } from '@surto/shared'
import type { ProductLookupPort } from './product-lookup.port.js'

export interface FakeProductLookupAdapterOptions {
  suggestions?: Record<string, WebSuggestion | null>
  failWith?: Error | null
  onLookup?: (barcode: string) => Promise<void> | void
}

export class FakeProductLookupAdapter implements ProductLookupPort {
  public readonly lookupCalls: string[] = []
  public failWith: Error | null
  private readonly suggestions: Map<string, WebSuggestion | null>
  private readonly onLookup?: (barcode: string) => Promise<void> | void

  constructor(options: FakeProductLookupAdapterOptions = {}) {
    this.suggestions = new Map(Object.entries(options.suggestions ?? {}))
    this.failWith = options.failWith ?? null
    this.onLookup = options.onLookup
  }

  setSuggestion(barcode: string, suggestion: WebSuggestion | null): void {
    this.suggestions.set(barcode.trim(), suggestion)
  }

  async lookupByBarcode(barcode: string): Promise<WebSuggestion | null> {
    const normalized = barcode.trim()
    this.lookupCalls.push(normalized)

    if (this.onLookup) {
      await this.onLookup(normalized)
    }

    if (this.failWith) {
      throw this.failWith
    }

    const found = this.suggestions.get(normalized) ?? null
    return found ? WebSuggestionSchema.parse(found) : null
  }
}
