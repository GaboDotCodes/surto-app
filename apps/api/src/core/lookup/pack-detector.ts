import type { DetectedPackHint } from '@surto/shared'

const SINGLE_RETAIL_DOSE_UNITS = new Set([
  'tableta',
  'tabletas',
  'tab',
  'capsula',
  'capsulas',
  'cap',
  'comprimido',
  'comprimidos',
  'gragea',
  'grageas',
  'pastilla',
  'pastillas',
  'pildora',
  'pildoras',
  'perla',
  'perlas',
  'gomita',
  'gomitas',
  'ml',
  'mg',
  'gr',
  'g',
  'kg',
  'lt',
  'l',
  'oz',
  'hoja',
  'hojas',
])

const CONTAINER_PACK_REGEX =
  /\b(caja|display|paca|paquete|estuche|bandeja|empaque|bolsa)\s*(?:x|×|por|de|con)\s*(\d{1,3})(?:\s+([a-zA-ZáéíóúÁÉÍÓÚñÑ]+))?/gi

function stripAccents(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}

export function detectPackHint(
  title: string | null | undefined,
  description?: string | null,
): DetectedPackHint | null {
  const candidates = [title, description].filter(
    (text): text is string => typeof text === 'string' && text.trim().length > 0,
  )

  for (const text of candidates) {
    CONTAINER_PACK_REGEX.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = CONTAINER_PACK_REGEX.exec(text)) !== null) {
      const containerWord = stripAccents((match[1] ?? '').toLowerCase())
      const units = Number.parseInt(match[2] ?? '', 10)
      const followingWord = match[3] ? stripAccents(match[3].toLowerCase()) : null

      if (!Number.isInteger(units) || units < 2 || units > 500) {
        continue
      }

      // A single consumer medicine box like "Caja x 10 Tabletas" or "Caja x 20 Cápsulas"
      // is normally sold as a single retail box unless packaged as display/paca/sobres/blisters/sellos.
      if (
        (containerWord === 'caja' || containerWord === 'empaque' || containerWord === 'bolsa') &&
        followingWord &&
        SINGLE_RETAIL_DOSE_UNITS.has(followingWord)
      ) {
        continue
      }

      const matchedPhrase = match[0].trim()
      return {
        isPack: true,
        suggestedUnitsPerPack: units,
        matchedPhrase,
        rawTitle: title?.trim() || text.trim(),
      }
    }
  }

  return null
}

const PRESENTATION_REGEX =
  /\b(?:caja|frasco|display|paca|estuche|sobre|bl[ií]ster|tubo|botella|tarro|bolsa|paquete|rollo|sachet)\s*(?:x|×|por|de|con)\s*\d+(?:\s*[a-zA-ZáéíóúÁÉÍÓÚñÑ]+)?|\b\d+(?:[.,]\d+)?\s*(?:ml|mg|g|gr|kg|l|lt|oz|tabletas?|c[aá]psulas?|sobres?|unidades?|und|uds|hojas?|rollos?)\b/i

export function extractPresentationFromText(text: string | null | undefined): string | null {
  if (!text) return null
  const match = PRESENTATION_REGEX.exec(text)
  return match ? match[0].trim() : null
}
