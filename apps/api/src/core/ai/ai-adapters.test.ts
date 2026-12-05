import { describe, expect, it, vi } from 'vitest'
import {
  AiAssistantError,
  NoneAiAdapter,
  resolveDefaultAiModels,
} from './ai-assistant.port.js'
import { GeminiAiAdapter } from './gemini-ai.adapter.js'
import { OpenAiAdapter } from './openai-ai.adapter.js'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('HTTP Edge Contracts — Multi-Model AiAssistantPort Adapters', () => {
  it('NoneAiAdapter reports unconfigured and throws AiAssistantError(NOT_CONFIGURED)', async () => {
    const adapter = new NoneAiAdapter()
    expect(adapter.provider).toBe('none')
    expect(adapter.isConfigured).toBe(false)
    expect(adapter.models).toBeNull()

    await expect(
      adapter.normalizeWebSuggestion({
        barcode: '7702057011234',
        title: 'Dolex Gripa',
        presentation: null,
        description: null,
        detectedPackHint: null,
      }),
    ).rejects.toMatchObject({ name: 'AiAssistantError', code: 'NOT_CONFIGURED' })

    await expect(
      adapter.suggestDianTaxRate({
        barcode: '7702057011234',
        title: 'Dolex Gripa',
      }),
    ).rejects.toMatchObject({ name: 'AiAssistantError', code: 'NOT_CONFIGURED' })

    await expect(
      adapter.extractInvoiceFromDocument({
        fileName: 'factura.pdf',
        mimeType: 'application/pdf',
        base64Data: 'JVBERi0xLjQ=',
      }),
    ).rejects.toMatchObject({ name: 'AiAssistantError', code: 'NOT_CONFIGURED' })
  })

  it('resolveDefaultAiModels provides task-specific defaults per provider and honors custom overrides', () => {
    expect(resolveDefaultAiModels('gemini')).toEqual({
      fast: 'gemini-2.5-flash-lite',
      reasoning: 'gemini-2.5-flash',
      vision: 'gemini-2.5-pro',
    })

    expect(resolveDefaultAiModels('openai')).toEqual({
      fast: 'gpt-4o-mini',
      reasoning: 'gpt-4.1-mini',
      vision: 'gpt-4o',
    })

    expect(
      resolveDefaultAiModels('gemini', {
        fast: 'gemini-custom-fast',
        reasoning: '   ',
        vision: 'gemini-custom-vision',
      }),
    ).toEqual({
      fast: 'gemini-custom-fast',
      reasoning: 'gemini-2.5-flash',
      vision: 'gemini-custom-vision',
    })
  })

  it('GeminiAiAdapter routes fast, reasoning, and vision tasks to the configured models with x-goog-api-key header and multimodal inlineData', async () => {
    const calls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = []

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const headers = Object.fromEntries(new Headers(init?.headers).entries())
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      calls.push({ url, headers, body })

      if (url.includes('gemini-2.5-flash-lite:generateContent')) {
        return jsonResponse({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      title: 'Dolex Gripa Antigripal',
                      presentation: 'Caja x 12 sobres',
                      description: 'Analgésico antigripal en sobres para síntomas de gripa',
                      detectedPackHint: {
                        isPack: true,
                        suggestedUnitsPerPack: 12,
                        matchedPhrase: 'caja x 12 sobres',
                        rawTitle: 'DOLEX GRIPA CAJA X 12 SOBRES - FARMATODO',
                      },
                    }),
                  },
                ],
              },
            },
          ],
        })
      }

      if (url.includes('gemini-2.5-flash:generateContent')) {
        return jsonResponse({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      taxPercent: 0,
                      rationale: 'Medicamento de uso humano excluido de IVA en Colombia (Art. 424 ET)',
                      confidence: 'high',
                    }),
                  },
                ],
              },
            },
          ],
        })
      }

      if (url.includes('gemini-2.5-pro:generateContent')) {
        return jsonResponse({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      supplierId: '800197268',
                      supplierName: 'COOPIDROGAS SAS',
                      invoiceNumber: 'FV-9921',
                      issueDate: '2026-12-05',
                      lines: [
                        {
                          lineNumber: '1',
                          supplierSku: 'COOP-101',
                          gtin: '7702057011234',
                          description: 'Dolex Gripa Caja x 12 Sobres',
                          invoicedQuantity: 3,
                          unitCost: 24000,
                          taxPercent: 0,
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        })
      }

      return jsonResponse({ error: 'unexpected url' }, 500)
    })

    const adapter = new GeminiAiAdapter({
      apiKey: 'gemini-secret-key-test',
      fetchFn: fetchMock as unknown as typeof fetch,
    })

    expect(adapter.provider).toBe('gemini')
    expect(adapter.isConfigured).toBe(true)
    expect(adapter.models).toEqual({
      fast: 'gemini-2.5-flash-lite',
      reasoning: 'gemini-2.5-flash',
      vision: 'gemini-2.5-pro',
    })

    const normalized = await adapter.normalizeWebSuggestion({
      barcode: '7702057011234',
      title: 'DOLEX GRIPA CAJA X 12 SOBRES - FARMATODO',
      presentation: null,
      description: 'Compra online Dolex Gripa',
      detectedPackHint: null,
    })
    expect(normalized.title).toBe('Dolex Gripa Antigripal')
    expect(normalized.detectedPackHint?.suggestedUnitsPerPack).toBe(12)

    const tax = await adapter.suggestDianTaxRate({
      barcode: '7702057011234',
      title: 'Dolex Gripa Antigripal',
      presentation: 'Caja x 12 sobres',
      description: 'Medicamento analgésico',
    })
    expect(tax).toEqual({
      taxPercent: 0,
      rationale: 'Medicamento de uso humano excluido de IVA en Colombia (Art. 424 ET)',
      confidence: 'high',
      modelUsed: 'gemini-2.5-flash',
    })

    const invoice = await adapter.extractInvoiceFromDocument({
      fileName: 'factura-coopidrogas.pdf',
      mimeType: 'application/pdf',
      base64Data: 'JVBERi0xLjQK',
    })
    expect(invoice.invoiceNumber).toBe('FV-9921')
    expect(invoice.lines).toHaveLength(1)
    expect(invoice.lines[0]?.unitCost).toBe(24000)

    expect(calls).toHaveLength(3)
    // Verify API key is sent in header and never leaked into query string
    for (const call of calls) {
      expect(call.url).not.toContain('gemini-secret-key-test')
      expect(call.headers['x-goog-api-key']).toBe('gemini-secret-key-test')
      expect((call.body.generationConfig as Record<string, unknown>)?.responseMimeType).toBe(
        'application/json',
      )
    }

    // Verify exact task -> model routing
    expect(calls[0]?.url).toContain('/models/gemini-2.5-flash-lite:generateContent')
    expect(calls[1]?.url).toContain('/models/gemini-2.5-flash:generateContent')
    expect(calls[2]?.url).toContain('/models/gemini-2.5-pro:generateContent')

    // Verify multimodal inlineData part on vision call
    const visionContents = calls[2]?.body.contents as Array<{ parts: Array<Record<string, unknown>> }>
    const inlinePart = visionContents[0]?.parts.find((part) => 'inlineData' in part)
    expect(inlinePart).toEqual({
      inlineData: {
        mimeType: 'application/pdf',
        data: 'JVBERi0xLjQK',
      },
    })
  })

  it('GeminiAiAdapter wraps HTTP errors and invalid JSON responses into AiAssistantError', async () => {
    const failingHttp = new GeminiAiAdapter({
      apiKey: 'gemini-test',
      fetchFn: vi.fn(async () => jsonResponse({ error: 'quota exceeded' }, 429)) as unknown as typeof fetch,
    })

    await expect(
      failingHttp.suggestDianTaxRate({ barcode: '7701', title: 'Producto' }),
    ).rejects.toBeInstanceOf(AiAssistantError)

    const invalidJson = new GeminiAiAdapter({
      apiKey: 'gemini-test',
      fetchFn: vi.fn(async () =>
        jsonResponse({
          candidates: [{ content: { parts: [{ text: '{"taxPercent": 12}' }] } }],
        }),
      ) as unknown as typeof fetch,
    })

    await expect(
      invalidJson.suggestDianTaxRate({ barcode: '7701', title: 'Producto' }),
    ).rejects.toMatchObject({ name: 'AiAssistantError', code: 'INVALID_RESPONSE' })
  })

  it('OpenAiAdapter routes fast, reasoning, and vision tasks to configured models with Bearer auth and multimodal blocks', async () => {
    const calls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = []

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const headers = Object.fromEntries(new Headers(init?.headers).entries())
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      calls.push({ url, headers, body })

      if (body.model === 'gpt-4o-mini') {
        return jsonResponse({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  title: 'Cuaderno Norma Argollado 100 Hojas',
                  presentation: 'Unidad 100 hojas',
                  description: 'Cuaderno cuadriculado pasta dura',
                  detectedPackHint: null,
                }),
              },
            },
          ],
        })
      }

      if (body.model === 'gpt-4.1-mini') {
        return jsonResponse({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  taxPercent: 19,
                  rationale: 'Artículo de papelería gravado con tarifa general IVA 19% en Colombia',
                  confidence: 'high',
                }),
              },
            },
          ],
        })
      }

      if (body.model === 'gpt-4o') {
        return jsonResponse({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  supplierId: '900123456',
                  supplierName: 'PAPELERIA MAYORISTA SAS',
                  invoiceNumber: 'FAC-771',
                  issueDate: '2026-12-04',
                  lines: [
                    {
                      lineNumber: '1',
                      supplierSku: 'PAP-500',
                      gtin: '7702057099999',
                      description: 'Cuaderno Norma Argollado 100 Hojas',
                      invoicedQuantity: 10,
                      unitCost: 5800,
                      taxPercent: 19,
                    },
                  ],
                }),
              },
            },
          ],
        })
      }

      return jsonResponse({ error: 'unexpected model' }, 500)
    })

    const adapter = new OpenAiAdapter({
      apiKey: 'openai-secret-key-test',
      fetchFn: fetchMock as unknown as typeof fetch,
    })

    expect(adapter.provider).toBe('openai')
    expect(adapter.isConfigured).toBe(true)

    const normalized = await adapter.normalizeWebSuggestion({
      barcode: '7702057099999',
      title: 'CUADERNO NORMA 100H PANAMERICANA',
      presentation: null,
      description: null,
      detectedPackHint: null,
    })
    expect(normalized.title).toBe('Cuaderno Norma Argollado 100 Hojas')

    const tax = await adapter.suggestDianTaxRate({
      barcode: '7702057099999',
      title: 'Cuaderno Norma Argollado 100 Hojas',
    })
    expect(tax).toEqual({
      taxPercent: 19,
      rationale: 'Artículo de papelería gravado con tarifa general IVA 19% en Colombia',
      confidence: 'high',
      modelUsed: 'gpt-4.1-mini',
    })

    const imageInvoice = await adapter.extractInvoiceFromDocument({
      fileName: 'factura-foto.jpg',
      mimeType: 'image/jpeg',
      base64Data: '/9j/4AAQSkZJRg==',
    })
    expect(imageInvoice.supplierName).toBe('PAPELERIA MAYORISTA SAS')
    expect(imageInvoice.lines[0]?.taxPercent).toBe(19)

    const pdfInvoice = await adapter.extractInvoiceFromDocument({
      fileName: 'factura-papeleria.pdf',
      mimeType: 'application/pdf',
      base64Data: 'JVBERi0xLjQK',
    })
    expect(pdfInvoice.invoiceNumber).toBe('FAC-771')

    expect(calls).toHaveLength(4)
    for (const call of calls) {
      expect(call.url).toBe('https://api.openai.com/v1/chat/completions')
      expect(call.headers.authorization).toBe('Bearer openai-secret-key-test')
      expect(call.body.response_format).toEqual({ type: 'json_object' })
    }

    expect(calls[0]?.body.model).toBe('gpt-4o-mini')
    expect(calls[1]?.body.model).toBe('gpt-4.1-mini')
    expect(calls[2]?.body.model).toBe('gpt-4o')
    expect(calls[3]?.body.model).toBe('gpt-4o')

    const imageMessages = calls[2]?.body.messages as Array<{ content: unknown }>
    const imageUserBlocks = imageMessages[1]?.content as Array<Record<string, unknown>>
    expect(imageUserBlocks.some((b) => b.type === 'image_url')).toBe(true)

    const pdfMessages = calls[3]?.body.messages as Array<{ content: unknown }>
    const pdfUserBlocks = pdfMessages[1]?.content as Array<Record<string, unknown>>
    expect(pdfUserBlocks.some((b) => b.type === 'file')).toBe(true)
  })
})
