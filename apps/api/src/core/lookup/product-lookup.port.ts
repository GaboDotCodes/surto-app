import type { WebSuggestion } from '@surto/shared'

export interface ProductLookupPort {
  lookupByBarcode(barcode: string): Promise<WebSuggestion | null>
}

export class ProductLookupError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message)
    this.name = 'ProductLookupError'
  }
}

export class NoneProductLookupAdapter implements ProductLookupPort {
  async lookupByBarcode(_barcode: string): Promise<WebSuggestion | null> {
    return null
  }
}
