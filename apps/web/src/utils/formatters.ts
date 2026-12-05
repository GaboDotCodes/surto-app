import type { AlegraItemSnapshot } from '@surto/shared'

const copFormatter = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  maximumFractionDigits: 0,
})

export function formatCop(value: number | null | undefined, fallback = 'Sin definir'): string {
  if (value == null || !Number.isFinite(value)) return fallback
  return copFormatter.format(value)
}

export function formatCopOrNull(value: number | null | undefined): string | null {
  if (value == null || !Number.isFinite(value)) return null
  return copFormatter.format(value)
}

export function parseOptionalNumber(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? raw : null
  }
  const trimmed = raw.trim()
  if (!trimmed) return null
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
}

export function resolveAlegraDisplayPrice(
  snapshot: AlegraItemSnapshot | null | undefined,
  defaultPriceListId?: string | null,
): number | null {
  const prices = snapshot?.price
  if (!prices || prices.length === 0) return null

  if (defaultPriceListId) {
    const matched = prices.find((entry) => entry.idPriceList === defaultPriceListId)
    if (matched) return matched.price
  }

  return prices[0]?.price ?? null
}
