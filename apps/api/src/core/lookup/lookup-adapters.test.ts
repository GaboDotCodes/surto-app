import { describe, expect, it, vi } from 'vitest'
import { NoneProductLookupAdapter } from './product-lookup.port.js'
import { SerperLookupAdapter } from './serper-lookup.adapter.js'
import { COLOMBIA_PREFERRED_DOMAINS, TavilyLookupAdapter } from './tavily-lookup.adapter.js'

describe('ProductLookupPort HTTP adapters (Serper.dev & Tavily)', () => {
  it('NoneProductLookupAdapter returns null without making network requests', async () => {
    const adapter = new NoneProductLookupAdapter()
    await expect(adapter.lookupByBarcode('7702057011234')).resolves.toBeNull()
  })

  it('SerperLookupAdapter queries /shopping with X-API-KEY and gl=co/hl=es, discards COP outliers, and skips /search when >= 2 shopping results exist', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    const fetchMock: typeof fetch = vi.fn(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString()
      calls.push({ url, init })
      return new Response(
        JSON.stringify({
          shopping: [
            {
              title: 'Dolex Gripa Caja x 10 Sobres',
              source: 'Farmatodo',
              link: 'https://www.farmatodo.com.co/producto/dolex-gripa',
              price: '$12.500',
              imageUrl: 'https://cdn.farmatodo.com.co/dolex.jpg',
            },
            {
              title: 'Dolex Gripa Caja x 10 Sobres',
              source: 'Cruz Verde',
              link: 'https://www.cruzverde.com.co/dolex-gripa',
              price: '$13.100',
              imageUrl: 'https://cdn.cruzverde.com.co/dolex.jpg',
            },
            {
              title: 'Dolex Gripa Caja x 10 Sobres',
              source: 'La Rebaja',
              link: 'https://www.larebajavirtual.com/dolex-gripa',
              price: '$12.800',
            },
            {
              title: 'Dolex Gripa Paca Mayorista',
              source: 'Distribuidora X',
              link: 'https://mayorista.example.co/dolex',
              price: '$128.000',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    })

    const adapter = new SerperLookupAdapter({
      apiKey: 'serper-secret-key',
      fetchFn: fetchMock,
      now: () => new Date('2026-12-05T15:00:00.000Z'),
    })

    const result = await adapter.lookupByBarcode('7702057011234')

    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe('https://google.serper.dev/shopping')
    expect(calls[0]?.init?.method).toBe('POST')
    expect(new Headers(calls[0]?.init?.headers).get('X-API-KEY')).toBe('serper-secret-key')
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      q: '7702057011234',
      gl: 'co',
      hl: 'es',
    })

    expect(result).not.toBeNull()
    expect(result?.provider).toBe('serper')
    expect(result?.barcode).toBe('7702057011234')
    expect(result?.title).toBe('Dolex Gripa Caja x 10 Sobres')
    expect(result?.imageUrl).toBe('https://cdn.farmatodo.com.co/dolex.jpg')
    // Outlier $128.000 must be discarded -> avg(12500, 13100, 12800) = 12800
    expect(result?.averagePriceCop).toBe(12800)
    expect(result?.minPriceCop).toBe(12500)
    expect(result?.maxPriceCop).toBe(13100)
    expect(result?.sourceCount).toBe(3)
    expect(result?.detectedPackHint).toEqual({
      isPack: true,
      suggestedUnitsPerPack: 10,
      matchedPhrase: 'Caja x 10 Sobres',
      rawTitle: 'Dolex Gripa Caja x 10 Sobres',
    })
    expect(result?.fetchedAt).toBe('2026-12-05T15:00:00.000Z')
  })

  it('SerperLookupAdapter falls back to /search when /shopping yields fewer than 2 results', async () => {
    const calls: Array<{ url: string; body: unknown }> = []
    const fetchMock: typeof fetch = vi.fn(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString()
      calls.push({ url, body: JSON.parse(String(init?.body)) })

      if (url.endsWith('/shopping')) {
        return new Response(
          JSON.stringify({
            shopping: [
              {
                title: 'Cuaderno Norma Argollado 100 Hojas',
                source: 'Panamericana',
                link: 'https://www.panamericana.com.co/cuaderno',
                price: '$9.500',
                imageUrl: 'https://cdn.panamericana.com.co/cuaderno.png',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }

      return new Response(
        JSON.stringify({
          organic: [
            {
              title: 'Cuaderno Norma Argollado 100 Hojas - Éxito',
              link: 'https://www.exito.com/cuaderno-norma',
              snippet: 'Cuaderno universitario Norma 100 hojas cuadriculado por $10.500 COP en Colombia.',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    })

    const adapter = new SerperLookupAdapter({
      apiKey: 'serper-secret-key',
      fetchFn: fetchMock,
      now: () => new Date('2026-12-05T15:05:00.000Z'),
    })

    const result = await adapter.lookupByBarcode('7702111222333')

    expect(calls).toHaveLength(2)
    expect(calls[0]?.url).toBe('https://google.serper.dev/shopping')
    expect(calls[1]?.url).toBe('https://google.serper.dev/search')
    expect(calls[1]?.body).toEqual({
      q: '"7702111222333" precio Colombia',
      gl: 'co',
      hl: 'es',
    })

    expect(result?.title).toBe('Cuaderno Norma Argollado 100 Hojas')
    expect(result?.description).toContain('Cuaderno universitario Norma')
    expect(result?.averagePriceCop).toBe(10000)
    expect(result?.minPriceCop).toBe(9500)
    expect(result?.maxPriceCop).toBe(10500)
    expect(result?.sourceCount).toBe(2)
  })

  it('SerperLookupAdapter returns null when neither /shopping nor /search has results', async () => {
    const fetchMock: typeof fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ shopping: [], organic: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    )

    const adapter = new SerperLookupAdapter({
      apiKey: 'serper-secret-key',
      fetchFn: fetchMock,
    })

    await expect(adapter.lookupByBarcode('7700000000000')).resolves.toBeNull()
  })

  it('TavilyLookupAdapter sends Bearer auth, country=colombia, topic=general, include_images=true, and Colombian domains', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    const fetchMock: typeof fetch = vi.fn(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString()
      calls.push({ url, init })
      return new Response(
        JSON.stringify({
          images: ['https://cdn.farmatodo.com.co/alcohol.jpg'],
          results: [
            {
              title: 'Alcohol Antiséptico JGB 350 ml | Farmatodo',
              url: 'https://www.farmatodo.com.co/producto/alcohol-jgb',
              content: 'Alcohol antiséptico 70% frasco x 350 ml precio $6.200 COP entrega hoy.',
            },
            {
              title: 'Alcohol Antiséptico JGB 350 ml - Cruz Verde',
              url: 'https://www.cruzverde.com.co/alcohol-jgb',
              content: 'Encuentra Alcohol Antiséptico JGB 350 ml por $6.800 en Cruz Verde Colombia.',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    })

    const adapter = new TavilyLookupAdapter({
      apiKey: 'tvly-secret-token',
      fetchFn: fetchMock,
      now: () => new Date('2026-12-05T16:00:00.000Z'),
    })

    const result = await adapter.lookupByBarcode('7702045001122')

    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe('https://api.tavily.com/search')
    expect(calls[0]?.init?.method).toBe('POST')
    expect(new Headers(calls[0]?.init?.headers).get('Authorization')).toBe(
      'Bearer tvly-secret-token',
    )

    const sentBody = JSON.parse(String(calls[0]?.init?.body)) as Record<string, unknown>
    expect(sentBody.topic).toBe('general')
    expect(sentBody.country).toBe('colombia')
    expect(sentBody.include_images).toBe(true)
    expect(sentBody.include_domains).toEqual(COLOMBIA_PREFERRED_DOMAINS)
    expect(String(sentBody.query)).toContain('7702045001122')

    expect(result).not.toBeNull()
    expect(result?.provider).toBe('tavily')
    expect(result?.title).toBe('Alcohol Antiséptico JGB 350 ml')
    expect(result?.imageUrl).toBe('https://cdn.farmatodo.com.co/alcohol.jpg')
    expect(result?.averagePriceCop).toBe(6500)
    expect(result?.minPriceCop).toBe(6200)
    expect(result?.maxPriceCop).toBe(6800)
    expect(result?.sourceCount).toBe(2)
  })
})
