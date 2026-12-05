import { describe, expect, it } from 'vitest'
import { aggregateCopPrices, extractCopPrices, parseSingleCopPrice } from './price-parser.js'
import { detectPackHint } from './pack-detector.js'
import {
  calculateTitleSimilarity,
  evaluateMetadataWarning,
  isPlaceholderProductName,
} from './title-similarity.js'

describe('Colombia COP price parser & outlier filter', () => {
  it('parses Colombian COP currency strings accurately', () => {
    expect(parseSingleCopPrice('$12.500')).toBe(12500)
    expect(parseSingleCopPrice('$ 8.900')).toBe(8900)
    expect(parseSingleCopPrice('COP 15,400')).toBe(15400)
    expect(parseSingleCopPrice('$12.500,00')).toBe(12500)
    expect(parseSingleCopPrice('$12,500.00')).toBe(12500)
    expect(parseSingleCopPrice('25.900 COP')).toBe(25900)
    expect(parseSingleCopPrice('$1.250.000')).toBe(1250000)
    expect(parseSingleCopPrice('Sin precio')).toBeNull()
  })

  it('extracts multiple COP prices from Colombian retail snippets while ignoring barcodes', () => {
    const snippet =
      'Compra EAN 7702057011234 Dolex Gripa en Farmatodo por $12.500 o en Cruz Verde COP 13.200 hoy.'
    expect(extractCopPrices(snippet)).toEqual([12500, 13200])
  })

  it('discards extreme high and low COP outliers and calculates average, min, max, and sourceCount', () => {
    const highOutlierResult = aggregateCopPrices([
      { store: 'Farmatodo', priceCop: 8000 },
      { store: 'Cruz Verde', priceCop: 8500 },
      { store: 'La Rebaja', priceCop: 9000 },
      { store: 'Mayorista Caja', priceCop: 85000 },
    ])

    expect(highOutlierResult.sourceCount).toBe(3)
    expect(highOutlierResult.minPriceCop).toBe(8000)
    expect(highOutlierResult.maxPriceCop).toBe(9000)
    expect(highOutlierResult.averagePriceCop).toBe(8500)

    const lowOutlierResult = aggregateCopPrices([
      { store: 'Error Feed', priceCop: 800 },
      { store: 'Farmatodo', priceCop: 12000 },
      { store: 'Cruz Verde', priceCop: 12600 },
      { store: 'Éxito', priceCop: 12900 },
    ])

    expect(lowOutlierResult.sourceCount).toBe(3)
    expect(lowOutlierResult.minPriceCop).toBe(12000)
    expect(lowOutlierResult.maxPriceCop).toBe(12900)
    expect(lowOutlierResult.averagePriceCop).toBe(12500)

    const normalSpread = aggregateCopPrices([
      { store: 'Farmatodo', priceCop: 10000 },
      { store: 'Cruz Verde', priceCop: 12000 },
      { store: 'Panamericana', priceCop: 14000 },
    ])

    expect(normalSpread.sourceCount).toBe(3)
    expect(normalSpread.averagePriceCop).toBe(12000)
    expect(normalSpread.minPriceCop).toBe(10000)
    expect(normalSpread.maxPriceCop).toBe(14000)

    const empty = aggregateCopPrices([])
    expect(empty.averagePriceCop).toBeNull()
    expect(empty.minPriceCop).toBeNull()
    expect(empty.maxPriceCop).toBeNull()
    expect(empty.sourceCount).toBe(0)
  })
})

describe('Empaque Contenedor heuristic detector', () => {
  it('detects wholesale container packs such as caja x 10 sobres, display x 12, paca x 24, estuche x 6, and caja x 10', () => {
    expect(detectPackHint('Dolex Gripa Caja por 10 Sobres')).toEqual({
      isPack: true,
      suggestedUnitsPerPack: 10,
      matchedPhrase: 'Caja por 10 Sobres',
      rawTitle: 'Dolex Gripa Caja por 10 Sobres',
    })

    expect(detectPackHint('Alka-Seltzer Display x 12 Sobres')).toEqual({
      isPack: true,
      suggestedUnitsPerPack: 12,
      matchedPhrase: 'Display x 12 Sobres',
      rawTitle: 'Alka-Seltzer Display x 12 Sobres',
    })

    expect(detectPackHint('Papel Higiénico Familia Paca x 24 Rollos')).toEqual({
      isPack: true,
      suggestedUnitsPerPack: 24,
      matchedPhrase: 'Paca x 24 Rollos',
      rawTitle: 'Papel Higiénico Familia Paca x 24 Rollos',
    })

    expect(detectPackHint('Lapicero Kilométrico Estuche x 6')).toEqual({
      isPack: true,
      suggestedUnitsPerPack: 6,
      matchedPhrase: 'Estuche x 6',
      rawTitle: 'Lapicero Kilométrico Estuche x 6',
    })

    expect(detectPackHint('Acetaminofén Caja x 10 Blisters')).toEqual({
      isPack: true,
      suggestedUnitsPerPack: 10,
      matchedPhrase: 'Caja x 10 Blisters',
      rawTitle: 'Acetaminofén Caja x 10 Blisters',
    })

    expect(detectPackHint('Resaltador Faber Castell Caja x 10')).toEqual({
      isPack: true,
      suggestedUnitsPerPack: 10,
      matchedPhrase: 'Caja x 10',
      rawTitle: 'Resaltador Faber Castell Caja x 10',
    })
  })

  it('does not confuse single retail medicine boxes containing tabletas or cápsulas with Empaque Contenedor', () => {
    expect(detectPackHint('Acetaminofén 500mg Caja x 10 Tabletas')).toBeNull()
    expect(detectPackHint('Ibuprofeno 400mg Caja por 20 Cápsulas')).toBeNull()
    expect(detectPackHint('Loratadina 10mg Caja x 10 Comprimidos')).toBeNull()
    expect(detectPackHint('Alcohol Antiséptico Frasco x 350 ml')).toBeNull()
  })
})

describe('Normalized Spanish title similarity & metadata warning evaluator', () => {
  it('ignores accents, casing, and punctuation when comparing Spanish titles', () => {
    const score = calculateTitleSimilarity(
      'Acetaminofén 500mg - Caja x 10',
      'ACETAMINOFEN 500MG CAJA X 10',
    )
    expect(score).toBeGreaterThanOrEqual(0.95)
  })

  it('triggers metadata warning on generic placeholders, short names, barcode-as-name, or similarity below threshold', () => {
    expect(isPlaceholderProductName('', '7702057011234')).toBe(true)
    expect(isPlaceholderProductName('ABC', '7702057011234')).toBe(true)
    expect(isPlaceholderProductName('7702057011234', '7702057011234')).toBe(true)
    expect(isPlaceholderProductName('Producto sin nombre', '7702057011234')).toBe(true)
    expect(isPlaceholderProductName('Pendiente', '7702057011234')).toBe(true)
    expect(isPlaceholderProductName('Nuevo producto', '7702057011234')).toBe(true)

    expect(
      evaluateMetadataWarning('Producto sin nombre', 'Dolex Gripa Sobre x 12', 0.45, '7702057011234'),
    ).toBe(true)

    expect(
      evaluateMetadataWarning('Cuaderno Norma 100 Hojas', 'Dolex Gripa Sobre x 12', 0.45),
    ).toBe(true)

    expect(
      evaluateMetadataWarning(
        'Acetaminofén 500mg Tabletas',
        'Acetaminofen 500mg Caja x 10 Tabletas',
        0.45,
      ),
    ).toBe(false)

    // Higher configured threshold flags moderate drift
    expect(
      evaluateMetadataWarning(
        'Acetaminofén 500mg',
        'Acetaminofen 500mg Caja x 10 Tabletas Genfar',
        0.85,
      ),
    ).toBe(true)
  })
})
