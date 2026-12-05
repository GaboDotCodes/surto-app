import type { PriceSource } from '@surto/shared'

const MIN_VALID_COP = 100
const MAX_VALID_COP = 50_000_000

export interface AggregatedCopPrices {
  averagePriceCop: number | null
  minPriceCop: number | null
  maxPriceCop: number | null
  sourceCount: number
  filteredSources: PriceSource[]
}

function normalizeNumericToken(rawDigits: string): number | null {
  const cleaned = rawDigits.replace(/\s+/g, '')
  if (!cleaned) return null

  let integerPart = cleaned

  // Strip decimal cents like ,00 or .00 when preceded by separator + digits
  if (/[.,]\d{2}$/.test(integerPart) && !/^\d{1,3}[.,]\d{2}$/.test(integerPart)) {
    integerPart = integerPart.slice(0, -3)
  } else if (/^\d+[.,]\d{2}$/.test(integerPart)) {
    // e.g. "12500.00" or "8900,50" (4+ digits before decimal separator)
    const beforeSep = integerPart.slice(0, -3)
    if (beforeSep.length >= 3) {
      integerPart = beforeSep
    }
  }

  // Remaining dots/commas are thousands separators in COP
  const normalized = integerPart.replace(/[.,]/g, '')
  if (!/^\d+$/.test(normalized)) return null

  const parsed = Number.parseInt(normalized, 10)
  if (!Number.isFinite(parsed) || parsed < MIN_VALID_COP || parsed > MAX_VALID_COP) {
    return null
  }
  return parsed
}

export function parseSingleCopPrice(raw: string | number | null | undefined): number | null {
  if (raw == null) return null
  if (typeof raw === 'number') {
    const rounded = Math.round(raw)
    return Number.isFinite(rounded) && rounded >= MIN_VALID_COP && rounded <= MAX_VALID_COP
      ? rounded
      : null
  }

  const trimmed = raw.trim()
  if (!trimmed) return null

  const extracted = extractCopPrices(trimmed)
  if (extracted.length > 0) {
    return extracted[0] ?? null
  }

  // Bare numeric string such as "12.500" or "12500"
  if (/^\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{2})?$|^\d{3,8}(?:[.,]\d{2})?$/.test(trimmed)) {
    return normalizeNumericToken(trimmed)
  }

  return null
}

const CURRENCY_PRICE_PATTERNS = [
  /(?:COP\s*\$?|\$\s*(?:COP\s*)?)(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{2})?|\d{3,8}(?:[.,]\d{2})?)/gi,
  /(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{2})?|\d{3,8}(?:[.,]\d{2})?)\s*(?:COP|pesos?)\b/gi,
]

export function extractCopPrices(text: string): number[] {
  if (!text) return []

  const matches: Array<{ index: number; value: number }> = []
  const seenSpans = new Set<string>()

  for (const pattern of CURRENCY_PRICE_PATTERNS) {
    pattern.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = pattern.exec(text)) !== null) {
      const token = match[1]
      if (!token) continue
      const spanKey = `${match.index}:${match[0].length}`
      if (seenSpans.has(spanKey)) continue
      seenSpans.add(spanKey)

      const parsed = normalizeNumericToken(token)
      if (parsed !== null) {
        matches.push({ index: match.index, value: parsed })
      }
    }
  }

  matches.sort((a, b) => a.index - b.index)
  return matches.map((entry) => entry.value)
}

function percentile(sorted: number[], p: number): number {
  const index = (sorted.length - 1) * p
  const lower = Math.floor(index)
  const upper = Math.ceil(index)
  if (lower === upper) {
    return sorted[lower]!
  }
  const weight = index - lower
  return sorted[lower]! * (1 - weight) + sorted[upper]! * weight
}

export function aggregateCopPrices(sources: PriceSource[]): AggregatedCopPrices {
  const valid = sources.filter(
    (source) =>
      Number.isFinite(source.priceCop) &&
      source.priceCop >= MIN_VALID_COP &&
      source.priceCop <= MAX_VALID_COP,
  )

  if (valid.length === 0) {
    return {
      averagePriceCop: null,
      minPriceCop: null,
      maxPriceCop: null,
      sourceCount: 0,
      filteredSources: [],
    }
  }

  let filtered = valid

  if (valid.length >= 3) {
    const sortedPrices = valid.map((s) => s.priceCop).sort((a, b) => a - b)
    const median = percentile(sortedPrices, 0.5)
    const q1 = percentile(sortedPrices, 0.25)
    const q3 = percentile(sortedPrices, 0.75)
    const iqr = q3 - q1

    // Combine median-ratio guardrails (catches 10x wholesale boxes or 0.1x typos even if IQR is 0)
    // with classic Tukey 1.5*IQR fence when spread is non-zero.
    const ratioLower = median * 0.35
    const ratioUpper = median * 2.5

    const iqrLower = iqr > 0 ? q1 - 1.5 * iqr : ratioLower
    const iqrUpper = iqr > 0 ? q3 + 1.5 * iqr : ratioUpper

    const lowerBound = Math.max(ratioLower, iqrLower)
    const upperBound = Math.min(ratioUpper, iqrUpper)

    const inliers = valid.filter(
      (source) => source.priceCop >= lowerBound && source.priceCop <= upperBound,
    )

    // Never discard everything if distribution is skewed
    if (inliers.length > 0) {
      filtered = inliers
    }
  }

  const prices = filtered.map((s) => s.priceCop)
  const sum = prices.reduce((acc, value) => acc + value, 0)
  const averagePriceCop = Math.round(sum / prices.length)
  const minPriceCop = Math.min(...prices)
  const maxPriceCop = Math.max(...prices)

  return {
    averagePriceCop,
    minPriceCop,
    maxPriceCop,
    sourceCount: filtered.length,
    filteredSources: filtered,
  }
}
