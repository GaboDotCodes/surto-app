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
import { AlegraUpstreamError, type AlegraPort } from './alegra.port.js'

export interface FakeAlegraAdapterSeed {
  company?: AlegraCompany
  warehouses?: AlegraWarehouse[]
  priceLists?: AlegraPriceList[]
  taxes?: AlegraTax[]
  items?: AlegraItem[]
  failWith?: Error | null
  onFindItemByReference?: (reference: string) => Promise<void> | void
  onCreateItem?: (input: AlegraCreateItemInput) => Promise<void> | void
  onUpdateItem?: (id: AlegraId, input: AlegraUpdateItemInput) => Promise<void> | void
  onCreateInventoryAdjustment?: (input: AlegraInventoryAdjustmentInput) => Promise<void> | void
}

export class FakeAlegraAdapter implements AlegraPort {
  company: AlegraCompany
  warehouses: AlegraWarehouse[]
  priceLists: AlegraPriceList[]
  taxes: AlegraTax[]
  items: Map<string, AlegraItem>
  createdInputs: AlegraCreateItemInput[] = []
  updatedInputs: Array<{ id: AlegraId; input: AlegraUpdateItemInput }> = []
  adjustments: AlegraInventoryAdjustmentInput[] = []
  lookupCalls: string[] = []
  failWith: Error | null
  onFindItemByReference?: (reference: string) => Promise<void> | void
  onCreateItem?: (input: AlegraCreateItemInput) => Promise<void> | void
  onUpdateItem?: (id: AlegraId, input: AlegraUpdateItemInput) => Promise<void> | void
  onCreateInventoryAdjustment?: (input: AlegraInventoryAdjustmentInput) => Promise<void> | void
  private nextId = 100

  constructor(seed: FakeAlegraAdapterSeed = {}) {
    this.company = seed.company ?? {
      id: '1001',
      name: 'Droguería y Papelería San Miguel',
      identification: '900123456-7',
    }
    this.warehouses = seed.warehouses ?? [
      { id: '1', name: 'Bodega Principal', status: 'active', isDefault: true },
      {
        id: '0196b4d2-7a80-7b1a-9f3c-1234567890ab',
        name: 'Bodega Secundaria',
        status: 'active',
      },
    ]
    this.priceLists = seed.priceLists ?? [
      { id: '1', name: 'General', status: 'active', type: 'amount', percentage: null },
      { id: '2', name: 'Mayorista', status: 'active', type: 'percentage', percentage: 10 },
    ]
    this.taxes = seed.taxes ?? [
      { id: '1', name: 'Exento (0%)', percentage: 0, type: 'IVA', status: 'active' },
      { id: '2', name: 'IVA 5%', percentage: 5, type: 'IVA', status: 'active' },
      { id: '3', name: 'IVA 19%', percentage: 19, type: 'IVA', status: 'active' },
    ]
    this.items = new Map((seed.items ?? []).map((item) => [item.id, item]))
    this.failWith = seed.failWith ?? null
    this.onFindItemByReference = seed.onFindItemByReference
    this.onCreateItem = seed.onCreateItem
    this.onUpdateItem = seed.onUpdateItem
    this.onCreateInventoryAdjustment = seed.onCreateInventoryAdjustment
  }

  private assertHealthy(): void {
    if (this.failWith) {
      throw this.failWith
    }
  }

  async getCompany(): Promise<AlegraCompany> {
    this.assertHealthy()
    return { ...this.company }
  }

  async getWarehouses(): Promise<AlegraWarehouse[]> {
    this.assertHealthy()
    return this.warehouses.map((warehouse) => ({ ...warehouse }))
  }

  async getPriceLists(): Promise<AlegraPriceList[]> {
    this.assertHealthy()
    return this.priceLists.map((list) => ({ ...list }))
  }

  async getTaxes(): Promise<AlegraTax[]> {
    this.assertHealthy()
    return this.taxes.map((tax) => ({ ...tax }))
  }

  async findItemByReference(reference: string): Promise<AlegraItem | null> {
    const normalized = reference.trim()
    this.lookupCalls.push(normalized)
    if (this.onFindItemByReference) {
      await this.onFindItemByReference(normalized)
    }
    this.assertHealthy()
    for (const item of this.items.values()) {
      if (item.reference?.trim() === normalized) {
        return structuredClone(item)
      }
    }
    return null
  }

  async createItem(input: AlegraCreateItemInput): Promise<AlegraItem> {
    this.assertHealthy()
    if (this.onCreateItem) {
      await this.onCreateItem(input)
    }
    this.createdInputs.push(structuredClone(input))
    const id = String(this.nextId++)
    const initialQty = input.inventory.warehouse.reduce(
      (sum, entry) => sum + entry.initialQuantity,
      0,
    )
    const created: AlegraItem = {
      id,
      name: input.name,
      reference: input.reference,
      description: input.description ?? null,
      status: 'active',
      price: input.price.map((entry) => ({
        idPriceList: entry.idPriceList,
        price: entry.price,
      })),
      tax: (input.tax ?? []).map((entry) => {
        const known = this.taxes.find((tax) => tax.id === entry.id)
        return {
          id: entry.id,
          name: known?.name,
          percentage: known?.percentage,
        }
      }),
      inventory: {
        unit: input.inventory.unit,
        unitCost: input.inventory.unitCost,
        availableQuantity: initialQty,
        warehouses: input.inventory.warehouse.map((entry) => ({
          id: entry.id,
          availableQuantity: entry.initialQuantity,
        })),
      },
    }
    this.items.set(id, created)
    return structuredClone(created)
  }

  async updateItem(id: AlegraId, input: AlegraUpdateItemInput): Promise<AlegraItem> {
    this.assertHealthy()
    if (this.onUpdateItem) {
      await this.onUpdateItem(id, input)
    }
    this.updatedInputs.push({ id, input: structuredClone(input) })
    const existing = this.items.get(id)
    if (!existing) {
      throw new AlegraUpstreamError(404, `Ítem de Alegra ${id} no encontrado`)
    }
    if (existing.status === 'inactive' && input.status !== 'active') {
      throw new AlegraUpstreamError(
        400,
        'No se puede actualizar un ítem inactivo sin reactivarlo explícitamente',
      )
    }

    const updated: AlegraItem = {
      ...existing,
      name: input.name ?? existing.name,
      description: input.description !== undefined ? input.description : existing.description,
      status: input.status ?? existing.status,
      price: input.price ?? existing.price,
      tax: input.tax
        ? input.tax.map((entry) => {
            const known = this.taxes.find((tax) => tax.id === entry.id)
            return { id: entry.id, name: known?.name, percentage: known?.percentage }
          })
        : existing.tax,
    }
    this.items.set(id, updated)
    return structuredClone(updated)
  }

  async createInventoryAdjustment(
    input: AlegraInventoryAdjustmentInput,
  ): Promise<AlegraInventoryAdjustment> {
    this.assertHealthy()
    if (this.onCreateInventoryAdjustment) {
      await this.onCreateInventoryAdjustment(input)
    }
    this.adjustments.push(structuredClone(input))

    for (const line of input.items) {
      const existing = this.items.get(line.id)
      if (existing?.inventory) {
        const delta = line.type === 'in' ? line.quantity : -line.quantity
        existing.inventory.availableQuantity = (existing.inventory.availableQuantity ?? 0) + delta
      }
    }

    return {
      id: `adj-${this.nextId++}`,
      date: input.date,
      observations: input.observations ?? null,
    }
  }
}
