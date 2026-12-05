import { afterEach, describe, expect, it } from 'vitest'
import {
  AlegraStatusResponseSchema,
  ApiErrorResponseSchema,
  ConfirmInvoiceLineMatchResponseSchema,
  IntakeLineSchema,
  IntakeSessionDetailSchema,
  LinkPackagingRuleResponseSchema,
  ScanBarcodeResponseSchema,
  SupplierInvoiceSchema,
  type OrderIntakeSseEvent,
  type WebSuggestion,
} from '@surto/shared'
import { createAppRuntime, type AppRuntime } from '../../app.js'
import { loadEnv } from '../../config/env.js'
import { AiAssistantError } from '../../core/ai/ai-assistant.port.js'
import { FakeAiAdapter } from '../../core/ai/fake-ai.adapter.js'
import { FakeAlegraAdapter } from '../../core/alegra/fake-alegra.adapter.js'
import { FakeProductLookupAdapter } from '../../core/lookup/fake-lookup.adapter.js'
import { createDatabase, type DatabaseClient } from '../../db/client.js'

const SAMPLE_XML_INVOICE = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
         xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
         xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:UBLVersionID>UBL 2.1</cbc:UBLVersionID>
  <cbc:ID>FE-DET-01</cbc:ID>
  <cbc:IssueDate>2026-12-05</cbc:IssueDate>
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cac:PartyTaxScheme>
        <cbc:RegistrationName>COOPIDROGAS SAS</cbc:RegistrationName>
        <cbc:CompanyID>800197268</cbc:CompanyID>
      </cac:PartyTaxScheme>
    </cac:Party>
  </cac:AccountingSupplierParty>
  <cac:InvoiceLine>
    <cbc:ID>1</cbc:ID>
    <cbc:InvoicedQuantity unitCode="EA">2</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="COP">10000.00</cbc:LineExtensionAmount>
    <cac:TaxTotal>
      <cbc:TaxAmount currencyID="COP">0.00</cbc:TaxAmount>
      <cac:TaxSubtotal>
        <cbc:TaxableAmount currencyID="COP">10000.00</cbc:TaxableAmount>
        <cbc:TaxAmount currencyID="COP">0.00</cbc:TaxAmount>
        <cac:TaxCategory>
          <cbc:Percent>0.00</cbc:Percent>
          <cac:TaxScheme>
            <cbc:ID>01</cbc:ID>
            <cbc:Name>IVA</cbc:Name>
          </cac:TaxScheme>
        </cac:TaxCategory>
      </cac:TaxSubtotal>
    </cac:TaxTotal>
    <cac:Item>
      <cbc:Description>Acetaminofén 500mg</cbc:Description>
      <cac:StandardItemIdentification>
        <cbc:ID>7702057010001</cbc:ID>
      </cac:StandardItemIdentification>
    </cac:Item>
    <cac:Price>
      <cbc:PriceAmount currencyID="COP">5000.00</cbc:PriceAmount>
      <cbc:BaseQuantity unitCode="EA">1</cbc:BaseQuantity>
    </cac:Price>
  </cac:InvoiceLine>
</Invoice>`

function makeDeterministicSuggestion(
  overrides: Partial<WebSuggestion> & Pick<WebSuggestion, 'barcode' | 'title'>,
): WebSuggestion {
  return {
    presentation: null,
    description: 'Resultado crudo de tienda online Colombia',
    imageUrl: 'https://cdn.farmatodo.com.co/dolex.jpg',
    averagePriceCop: 22000,
    minPriceCop: 21000,
    maxPriceCop: 23000,
    sourceCount: 2,
    sources: [
      { store: 'Farmatodo', priceCop: 21000, url: 'https://farmatodo.com.co/dolex' },
      { store: 'Cruz Verde', priceCop: 23000, url: 'https://cruzverde.com.co/dolex' },
    ],
    provider: 'fake',
    detectedPackHint: null,
    fetchedAt: '2026-12-05T12:00:00.000Z',
    ...overrides,
  }
}

describe('Seam 1 — Asistencia IA Opcional (Normalización Web, IVA DIAN y Factura PDF/Imagen)', () => {
  const resources: Array<{ runtime: AppRuntime; dbClient: DatabaseClient }> = []

  afterEach(async () => {
    while (resources.length > 0) {
      const resource = resources.pop()!
      await resource.runtime.worker.stop()
      resource.dbClient.close()
    }
  })

  function setupHarness(options: {
    suggestions?: Record<string, WebSuggestion | null>
    aiAssistantPort?: FakeAiAdapter
    envOverrides?: Record<string, string>
  } = {}) {
    const dbClient = createDatabase(':memory:')
    const env = loadEnv({
      NODE_ENV: 'test',
      DATABASE_PATH: ':memory:',
      SEARCH_PROVIDER: 'none',
      LLM_PROVIDER: 'none',
      ...options.envOverrides,
    })

    const alegraPort = new FakeAlegraAdapter({ items: [] })
    const productLookupPort = new FakeProductLookupAdapter({
      suggestions: options.suggestions ?? {},
    })

    const runtime = createAppRuntime({
      dbClient,
      env,
      alegraPort,
      productLookupPort,
      aiAssistantPort: options.aiAssistantPort,
    })
    resources.push({ runtime, dbClient })

    return { app: runtime.app, runtime, dbClient }
  }

  async function configureOperationalTaxes(app: AppRuntime['app']) {
    const res = await app.request('/api/settings/defaults', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        defaultWarehouseId: '1',
        defaultPriceListId: '1',
        taxZeroId: '10',
        taxFiveId: '20',
        taxNineteenId: '30',
        metadataSimilarityThreshold: 0.45,
      }),
    })
    expect(res.status).toBe(200)
  }

  async function createSession(app: AppRuntime['app'], label: string): Promise<string> {
    const res = await app.request('/api/addons/order-intake/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label, mode: 'assisted' }),
    })
    expect(res.status).toBe(201)
    const detail = IntakeSessionDetailSchema.parse(await res.json())
    return detail.id
  }

  async function uploadFile(
    app: AppRuntime['app'],
    sessionId: string,
    fileName: string,
    mimeType: string,
    content: Uint8Array | string,
  ) {
    const formData = new FormData()
    const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content
    const blob = new Blob([Buffer.from(bytes)], { type: mimeType })
    formData.append('file', blob, fileName)
    return app.request(`/api/addons/order-intake/sessions/${sessionId}/invoice`, {
      method: 'POST',
      body: formData,
    })
  }

  it('operates deterministically when LLM_PROVIDER=none: web lookup works without AI tax, XML works, PDF returns 422 AI_PROVIDER_REQUIRED', async () => {
    const { app, runtime } = setupHarness({
      suggestions: {
        '7702057010001': makeDeterministicSuggestion({
          barcode: '7702057010001',
          title: 'ACETAMINOFEN 500MG CAJA X 10',
          presentation: 'Caja x 10',
        }),
      },
    })
    await configureOperationalTaxes(app)

    const statusRes = await app.request('/api/settings/alegra-status')
    expect(statusRes.status).toBe(200)
    const status = AlegraStatusResponseSchema.parse(await statusRes.json())
    expect(status.llmProvider).toBe('none')
    expect(status.llmConfigured).toBe(false)
    expect(status.llmModels).toBeNull()

    const sessionId = await createSession(app, 'Pedido sin IA')
    const scanRes = await app.request(`/api/addons/order-intake/sessions/${sessionId}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7702057010001' }),
    })
    expect(scanRes.status).toBe(200)
    await runtime.worker.waitForIdle()

    const detailRes = await app.request(`/api/addons/order-intake/sessions/${sessionId}`)
    const detail = IntakeSessionDetailSchema.parse(await detailRes.json())
    expect(detail.lines[0]?.webEnrichStatus).toBe('ready')
    expect(detail.lines[0]?.draftName).toBe('ACETAMINOFEN 500MG CAJA X 10')
    expect(detail.lines[0]?.aiTaxSuggestion).toBeNull()
    expect(detail.lines[0]?.taxSource).toBeNull()

    // PDF upload rejected cleanly with 422 AI_PROVIDER_REQUIRED
    const pdfRes = await uploadFile(
      app,
      sessionId,
      'factura-proveedor.pdf',
      'application/pdf',
      '%PDF-1.4 fake pdf bytes',
    )
    expect(pdfRes.status).toBe(422)
    const pdfErr = ApiErrorResponseSchema.parse(await pdfRes.json())
    expect(pdfErr.error.code).toBe('AI_PROVIDER_REQUIRED')
    expect(pdfErr.error.message).toContain('XML/ZIP')

    // XML DIAN upload still succeeds deterministically
    const xmlRes = await uploadFile(
      app,
      sessionId,
      'factura-dian.xml',
      'application/xml',
      SAMPLE_XML_INVOICE,
    )
    expect(xmlRes.status).toBe(201)
    const uploadedXml = SupplierInvoiceSchema.parse(await xmlRes.json())
    expect(uploadedXml.sourceType).toBe('xml')
    expect(uploadedXml.reconciliation.matchedCount).toBe(1)
  })

  it('normalizes web suggestion, refines detectedPackHint, suggests DIAN IVA mapped to Alegra tax ID, and supports 1-click confirmation without overriding invoice tax', async () => {
    const aiFake = new FakeAiAdapter({
      provider: 'gemini',
      normalizedByBarcode: {
        '7702057090100': {
          title: 'Dolex Gripa Antigripal',
          presentation: 'Caja x 12 sobres',
          description: 'Analgésico antigripal en sobres para venta individual',
          detectedPackHint: {
            isPack: true,
            suggestedUnitsPerPack: 12,
            matchedPhrase: 'caja x 12 sobres',
            rawTitle: 'DOLEX GRIPA PROMO DISPLAY X12 SOBRES - FARMATODO',
          },
        },
      },
      taxByBarcode: {
        '7702057090100': {
          taxPercent: 0,
          rationale: 'Medicamento de uso humano excluido de IVA según Art. 424 ET',
          confidence: 'high',
        },
        '7702057010001': {
          taxPercent: 19,
          rationale: 'No debería sobrescribir la Factura de Proveedor',
          confidence: 'medium',
        },
      },
    })

    const { app, runtime } = setupHarness({
      aiAssistantPort: aiFake,
      suggestions: {
        '7702057090100': makeDeterministicSuggestion({
          barcode: '7702057090100',
          title: 'DOLEX GRIPA PROMO DISPLAY X12 SOBRES - FARMATODO',
          presentation: null,
          description: 'Compra online con envío gratis',
          detectedPackHint: null,
        }),
        '7702057010001': makeDeterministicSuggestion({
          barcode: '7702057010001',
          title: 'Acetaminofén 500mg Tabletas',
        }),
      },
    })
    await configureOperationalTaxes(app)

    // Settings status exposes active provider + multi-model routing without secrets
    const statusRes = await app.request('/api/settings/alegra-status')
    const status = AlegraStatusResponseSchema.parse(await statusRes.json())
    expect(status.llmProvider).toBe('gemini')
    expect(status.llmConfigured).toBe(true)
    expect(status.llmModels).toEqual({
      fast: 'gemini-2.5-flash-lite',
      reasoning: 'gemini-2.5-flash',
      vision: 'gemini-2.5-pro',
    })

    const sessionId = await createSession(app, 'Pedido con IA activa')
    const emittedEvents: OrderIntakeSseEvent[] = []
    const unsubscribe = runtime.eventBus.subscribe(sessionId, (event) => {
      emittedEvents.push(event)
    })

    const scanRes = await app.request(`/api/addons/order-intake/sessions/${sessionId}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7702057090100' }),
    })
    const scanned = ScanBarcodeResponseSchema.parse(await scanRes.json())
    await runtime.worker.waitForIdle()
    unsubscribe()

    // Verify fast model used for normalization and reasoning model used for DIAN IVA
    expect(aiFake.calls.map((c) => ({ task: c.task, model: c.model }))).toEqual([
      { task: 'normalizeWebSuggestion', model: 'gemini-2.5-flash-lite' },
      { task: 'suggestDianTaxRate', model: 'gemini-2.5-flash' },
    ])

    const detailRes = await app.request(`/api/addons/order-intake/sessions/${sessionId}`)
    const detail = IntakeSessionDetailSchema.parse(await detailRes.json())
    const line = detail.lines.find((l) => l.id === scanned.line.id)!

    expect(line.webEnrichStatus).toBe('ready')
    expect(line.webSuggestion?.title).toBe('Dolex Gripa Antigripal')
    expect(line.webSuggestion?.presentation).toBe('Caja x 12 sobres')
    expect(line.draftName).toBe('Dolex Gripa Antigripal')
    expect(line.draftPresentation).toBe('Caja x 12 sobres')
    expect(line.detectedPackHint).toMatchObject({
      isPack: true,
      suggestedUnitsPerPack: 12,
      matchedPhrase: 'caja x 12 sobres',
    })

    // DIAN IVA suggestion mapped to taxZeroId ('10') with pending confirmation
    expect(line.draftTaxId).toBe('10')
    expect(line.taxSource).toBe('ai_suggested')
    expect(line.aiTaxSuggestion).toEqual({
      taxPercent: 0,
      alegraTaxId: '10',
      rationale: 'Medicamento de uso humano excluido de IVA según Art. 424 ET',
      confidence: 'high',
      modelUsed: 'gemini-2.5-flash',
      confirmed: false,
    })

    // Verify SSE emitted line_updated with the AI tax suggestion
    expect(
      emittedEvents.some(
        (event) =>
          event.type === 'line_updated' &&
          event.line.id === line.id &&
          event.line.taxSource === 'ai_suggested',
      ),
    ).toBe(true)

    // 1-click confirm AI tax suggestion switches taxSource to 'manual' and confirmed = true
    const confirmRes = await app.request(
      `/api/addons/order-intake/sessions/${sessionId}/lines/${line.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmAiTaxSuggestion: true }),
      },
    )
    expect(confirmRes.status).toBe(200)
    const confirmedLine = IntakeLineSchema.parse(await confirmRes.json())
    expect(confirmedLine.draftTaxId).toBe('10')
    expect(confirmedLine.taxSource).toBe('manual')
    expect(confirmedLine.aiTaxSuggestion?.confirmed).toBe(true)

    // Manual override to another tax clears pending AI suggestion and sets taxSource = 'manual'
    const overrideRes = await app.request(
      `/api/addons/order-intake/sessions/${sessionId}/lines/${line.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ draftTaxId: '30' }),
      },
    )
    expect(overrideRes.status).toBe(200)
    const overriddenLine = IntakeLineSchema.parse(await overrideRes.json())
    expect(overriddenLine.draftTaxId).toBe('30')
    expect(overriddenLine.taxSource).toBe('manual')
    expect(overriddenLine.aiTaxSuggestion).toBeNull()

    // Now attach XML invoice FIRST and scan a product that matches the invoice -> AI must NOT override invoice tax
    const xmlRes = await uploadFile(
      app,
      sessionId,
      'factura-previa.xml',
      'application/xml',
      SAMPLE_XML_INVOICE,
    )
    expect(xmlRes.status).toBe(201)

    const invoicedScanRes = await app.request(
      `/api/addons/order-intake/sessions/${sessionId}/scan`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ barcode: '7702057010001' }),
      },
    )
    const invoicedScanned = ScanBarcodeResponseSchema.parse(await invoicedScanRes.json())
    await runtime.worker.waitForIdle()

    const afterDetailRes = await app.request(`/api/addons/order-intake/sessions/${sessionId}`)
    const afterDetail = IntakeSessionDetailSchema.parse(await afterDetailRes.json())
    const invoicedLine = afterDetail.lines.find((l) => l.id === invoicedScanned.line.id)!
    expect(invoicedLine.draftTaxId).toBe('10')
    expect(invoicedLine.taxSource).toBe('invoice')
    expect(invoicedLine.aiTaxSuggestion).toBeNull()
  })

  it('extracts PDF and image Factura de Proveedor via vision model and feeds exact auto-match, pack proration, SKU mapping, and reconciliation', async () => {
    const aiFake = new FakeAiAdapter({
      provider: 'openai',
      extractedInvoicesByFileName: {
        'factura-coopidrogas.pdf': {
          supplierId: '800197268',
          supplierName: 'COOPIDROGAS SAS',
          invoiceNumber: 'PDF-2026-01',
          issueDate: '2026-12-05',
          lines: [
            {
              lineNumber: '1',
              supplierSku: 'COOP-CAJA-01',
              gtin: '7702057090500',
              description: 'Dolex Forte Caja x 10 Sobres',
              invoicedQuantity: 2,
              unitCost: 25000,
              taxPercent: 0,
            },
            {
              lineNumber: '2',
              supplierSku: 'COOP-SKU-99',
              gtin: null,
              description: 'Cuaderno Norma Argollado 100 Hojas',
              invoicedQuantity: 5,
              unitCost: 6200,
              taxPercent: 19,
            },
          ],
        },
        'foto-factura.jpg': {
          supplierId: '900555111',
          supplierName: 'PAPELERIA EL CENTRO',
          invoiceNumber: 'IMG-88',
          issueDate: '2026-12-05',
          lines: [
            {
              lineNumber: '1',
              supplierSku: 'IMG-SKU-1',
              gtin: '7702057077777',
              description: 'Cuaderno Norma Argollado 100 Hojas',
              invoicedQuantity: 5,
              unitCost: 6000,
              taxPercent: 19,
            },
          ],
        },
      },
    })

    const { app, runtime } = setupHarness({
      aiAssistantPort: aiFake,
      suggestions: {
        '7702057077777': makeDeterministicSuggestion({
          barcode: '7702057077777',
          title: 'Cuaderno Norma Argollado 100 Hojas',
        }),
      },
    })
    await configureOperationalTaxes(app)

    const sessionId = await createSession(app, 'Pedido con PDF e Imagen')

    // Scan box barcode 7702057090500 and link packaging rule (10 units/pack -> seal 7702057010500)
    const boxScanRes = await app.request(`/api/addons/order-intake/sessions/${sessionId}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7702057090500' }),
    })
    const boxLine = ScanBarcodeResponseSchema.parse(await boxScanRes.json()).line
    await runtime.worker.waitForIdle()

    const linkRes = await app.request(
      `/api/addons/order-intake/sessions/${sessionId}/lines/${boxLine.id}/link-pack`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetBarcode: '7702057010500',
          unitsPerPack: 10,
          label: 'Caja x 10 sobres',
        }),
      },
    )
    const linked = LinkPackagingRuleResponseSchema.parse(await linkRes.json())
    await runtime.worker.waitForIdle()

    // Scan Cuaderno 4 times (shortage vs invoiced 5)
    let cuadernoLineId = ''
    for (let i = 0; i < 4; i++) {
      const scanRes = await app.request(`/api/addons/order-intake/sessions/${sessionId}/scan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ barcode: '7702057077777' }),
      })
      cuadernoLineId = ScanBarcodeResponseSchema.parse(await scanRes.json()).line.id
    }
    await runtime.worker.waitForIdle()

    // Upload PDF invoice
    const pdfRes = await uploadFile(
      app,
      sessionId,
      'factura-coopidrogas.pdf',
      'application/pdf',
      '%PDF-1.4 sample invoice content',
    )
    expect(pdfRes.status).toBe(201)
    const pdfInvoice = SupplierInvoiceSchema.parse(await pdfRes.json())

    // Vision model was invoked
    expect(
      aiFake.calls.some(
        (call) => call.task === 'extractInvoiceFromDocument' && call.model === 'gpt-4o',
      ),
    ).toBe(true)

    expect(pdfInvoice.sourceType).toBe('pdf')
    expect(pdfInvoice.invoiceNumber).toBe('PDF-2026-01')
    expect(pdfInvoice.reconciliation.matchedCount).toBe(1)
    expect(pdfInvoice.reconciliation.hasDiscrepancies).toBe(true)

    // Box line was auto-matched by packBarcode GTIN with proration: 25000 / 10 = 2500
    const boxInvLine = pdfInvoice.lines.find((l) => l.gtin === '7702057090500')!
    expect(boxInvLine.matchedIntakeLineId).toBe(linked.line.id)
    expect(boxInvLine.appliedUnitsPerPack).toBe(10)
    expect(boxInvLine.proratedUnitCost).toBe(2500)
    expect(boxInvLine.reconciliationStatus).toBe('shortage') // 1 box scanned vs 2 invoiced

    // Confirm unmatched Cuaderno line by similarity and memorize SKU mapping
    const cuadernoInvLine = pdfInvoice.lines.find((l) => l.supplierSku === 'COOP-SKU-99')!
    const confirmRes = await app.request(
      `/api/addons/order-intake/sessions/${sessionId}/invoice/lines/${cuadernoInvLine.id}/match`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          intakeLineId: cuadernoLineId,
          rememberMapping: true,
        }),
      },
    )
    expect(confirmRes.status).toBe(200)
    const confirmed = ConfirmInvoiceLineMatchResponseSchema.parse(await confirmRes.json())
    expect(confirmed.line.draftUnitCost).toBe(6200)
    expect(confirmed.line.draftTaxId).toBe('30')
    expect(confirmed.line.taxSource).toBe('invoice')
    expect(confirmed.savedMapping?.supplierSku).toBe('COOP-SKU-99')

    // Replacing with an image invoice (.jpg) also flows through vision model cleanly
    const imgRes = await uploadFile(
      app,
      sessionId,
      'foto-factura.jpg',
      'image/jpeg',
      new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
    )
    expect(imgRes.status).toBe(201)
    const imgInvoice = SupplierInvoiceSchema.parse(await imgRes.json())
    expect(imgInvoice.sourceType).toBe('image')
    expect(imgInvoice.reconciliation.matchedCount).toBe(1)
  })

  it('degrades gracefully to deterministic WebSuggestion when AI calls time out or fail without marking line as error', async () => {
    const aiFake = new FakeAiAdapter({
      provider: 'gemini',
      failAllWith: new AiAssistantError('TIMEOUT', 'Tiempo límite excedido en proveedor IA'),
    })

    const { app, runtime } = setupHarness({
      aiAssistantPort: aiFake,
      suggestions: {
        '7702057088888': makeDeterministicSuggestion({
          barcode: '7702057088888',
          title: 'Ibuprofeno 400mg Caja x 10 Tabletas',
          presentation: 'Caja x 10 tabletas',
          averagePriceCop: 7500,
        }),
      },
    })
    await configureOperationalTaxes(app)

    const sessionId = await createSession(app, 'Pedido con timeout IA')
    const scanRes = await app.request(`/api/addons/order-intake/sessions/${sessionId}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '7702057088888' }),
    })
    expect(scanRes.status).toBe(200)
    await runtime.worker.waitForIdle()

    // Both AI hooks were attempted and failed silently
    expect(aiFake.calls.map((c) => c.task)).toEqual([
      'normalizeWebSuggestion',
      'suggestDianTaxRate',
    ])

    const detailRes = await app.request(`/api/addons/order-intake/sessions/${sessionId}`)
    const detail = IntakeSessionDetailSchema.parse(await detailRes.json())
    const line = detail.lines[0]!

    // Deterministic web suggestion succeeded with status 'ready' and zero error state
    expect(line.webEnrichStatus).toBe('ready')
    expect(line.draftName).toBe('Ibuprofeno 400mg Caja x 10 Tabletas')
    expect(line.draftSalePrice).toBe(7500)
    expect(line.aiTaxSuggestion).toBeNull()
    expect(line.taxSource).toBeNull()
  })
})
