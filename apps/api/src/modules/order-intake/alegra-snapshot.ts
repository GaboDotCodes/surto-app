import {
  AlegraItemSnapshotSchema,
  type AlegraItem,
  type AlegraItemSnapshot,
} from '@surto/shared'

export function toAlegraSnapshot(item: AlegraItem): AlegraItemSnapshot {
  return AlegraItemSnapshotSchema.parse({
    name: item.name,
    description: item.description ?? null,
    price: item.price,
    unitCost: item.inventory?.unitCost ?? null,
    taxes: item.tax,
    status: item.status,
    warehouses: item.inventory?.warehouses ?? [],
    availableQuantity: item.inventory?.availableQuantity ?? null,
  })
}
