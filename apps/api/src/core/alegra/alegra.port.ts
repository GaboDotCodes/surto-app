import type {
  AlegraCompany,
  AlegraCreateItemInput,
  AlegraId,
  AlegraInventoryAdjustment,
  AlegraInventoryAdjustmentInput,
  AlegraItem,
  AlegraPriceList,
  AlegraTax,
  AlegraUpdateItemInput,
  AlegraWarehouse,
} from '@surto/shared'

export interface AlegraPort {
  getCompany(): Promise<AlegraCompany>
  getWarehouses(): Promise<AlegraWarehouse[]>
  getPriceLists(): Promise<AlegraPriceList[]>
  getTaxes(): Promise<AlegraTax[]>
  findItemByReference(reference: string): Promise<AlegraItem | null>
  createItem(input: AlegraCreateItemInput): Promise<AlegraItem>
  updateItem(id: AlegraId, input: AlegraUpdateItemInput): Promise<AlegraItem>
  createInventoryAdjustment(
    input: AlegraInventoryAdjustmentInput,
  ): Promise<AlegraInventoryAdjustment>
}

export class AlegraError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AlegraError'
  }
}

export class AlegraNotConfiguredError extends AlegraError {
  constructor(
    message = 'Las credenciales de Alegra no están configuradas en el entorno del backend',
  ) {
    super(message)
    this.name = 'AlegraNotConfiguredError'
  }
}

export class AlegraAuthError extends AlegraError {
  readonly statusCode: number

  constructor(statusCode: number, message = 'Credenciales o permisos de Alegra rechazados') {
    super(message)
    this.name = 'AlegraAuthError'
    this.statusCode = statusCode
  }
}

export class AlegraUpstreamError extends AlegraError {
  readonly statusCode: number

  constructor(statusCode: number, message: string) {
    super(message)
    this.name = 'AlegraUpstreamError'
    this.statusCode = statusCode
  }
}

export class UnconfiguredAlegraAdapter implements AlegraPort {
  async getCompany(): Promise<AlegraCompany> {
    throw new AlegraNotConfiguredError()
  }

  async getWarehouses(): Promise<AlegraWarehouse[]> {
    throw new AlegraNotConfiguredError()
  }

  async getPriceLists(): Promise<AlegraPriceList[]> {
    throw new AlegraNotConfiguredError()
  }

  async getTaxes(): Promise<AlegraTax[]> {
    throw new AlegraNotConfiguredError()
  }

  async findItemByReference(): Promise<AlegraItem | null> {
    throw new AlegraNotConfiguredError()
  }

  async createItem(): Promise<AlegraItem> {
    throw new AlegraNotConfiguredError()
  }

  async updateItem(): Promise<AlegraItem> {
    throw new AlegraNotConfiguredError()
  }

  async createInventoryAdjustment(): Promise<AlegraInventoryAdjustment> {
    throw new AlegraNotConfiguredError()
  }
}
