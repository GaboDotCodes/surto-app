export function cleanRetailTitle(raw: string): string {
  return raw
    .replace(
      /\s+[|–—-]\s+(?:Farmatodo|Cruz Verde|La Rebaja|Éxito|Exito|Panamericana|Locatel|Droguer[ií]as?\s+Cafam|Mercado\s*Libre|Falabella).*$/i,
      '',
    )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 150)
}

export function extractStoreFromUrl(url: string | null | undefined): string {
  if (!url) return 'Web Colombia'
  try {
    const hostname = new URL(url).hostname.replace(/^www\./i, '')
    return hostname || 'Web Colombia'
  } catch {
    return 'Web Colombia'
  }
}

export function normalizeHttpUrl(raw: unknown): string | null {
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
