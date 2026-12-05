import { DEFAULT_METADATA_SIMILARITY_THRESHOLD } from '@surto/shared'

const GENERIC_PLACEHOLDER_NAMES = new Set([
  'producto sin nombre',
  'sin nombre',
  'pendiente',
  'nuevo producto',
  'producto nuevo',
  'producto',
  'item sin nombre',
  'articulo sin nombre',
  'generico',
  'producto generico',
  'temporal',
  'por definir',
  'sin descripcion',
  'na',
  'n a',
])

export function normalizeSpanishText(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0
  if (a.length === 0) return b.length
  if (b.length === 0) return a.length

  let prev = new Array<number>(b.length + 1)
  let curr = new Array<number>(b.length + 1)

  for (let j = 0; j <= b.length; j++) {
    prev[j] = j
  }

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      curr[j] = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost)
    }
    ;[prev, curr] = [curr, prev]
  }

  return prev[b.length]!
}

export function calculateTitleSimilarity(a: string, b: string): number {
  const normA = normalizeSpanishText(a)
  const normB = normalizeSpanishText(b)

  if (!normA || !normB) return 0
  if (normA === normB) return 1

  const tokensA = new Set(normA.split(' ').filter((token) => token.length > 0))
  const tokensB = new Set(normB.split(' ').filter((token) => token.length > 0))

  let intersectionCount = 0
  for (const token of tokensA) {
    if (tokensB.has(token)) {
      intersectionCount += 1
    }
  }

  const unionCount = new Set([...tokensA, ...tokensB]).size
  const tokenJaccard = unionCount > 0 ? intersectionCount / unionCount : 0

  const maxLen = Math.max(normA.length, normB.length)
  const charSimilarity = maxLen > 0 ? 1 - levenshteinDistance(normA, normB) / maxLen : 0

  // Weighted blend favoring shared domain tokens while preserving character-level tolerance
  return Number((tokenJaccard * 0.65 + charSimilarity * 0.35).toFixed(4))
}

export function isPlaceholderProductName(
  name: string | null | undefined,
  barcode?: string | null,
): boolean {
  if (!name) return true
  const trimmed = name.trim()
  if (trimmed.length < 5) return true

  if (barcode && trimmed === barcode.trim()) return true

  const normalized = normalizeSpanishText(trimmed)
  if (normalized.length < 5) return true
  if (barcode && normalized === normalizeSpanishText(barcode)) return true
  if (GENERIC_PLACEHOLDER_NAMES.has(normalized)) return true

  return false
}

export function evaluateMetadataWarning(
  alegraName: string | null | undefined,
  webTitle: string | null | undefined,
  threshold: number = DEFAULT_METADATA_SIMILARITY_THRESHOLD,
  barcode?: string | null,
): boolean {
  if (!webTitle || !webTitle.trim()) return false
  if (isPlaceholderProductName(alegraName, barcode)) return true

  const similarity = calculateTitleSimilarity(alegraName!, webTitle)
  return similarity < threshold
}
