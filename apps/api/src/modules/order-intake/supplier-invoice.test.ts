import { strToU8, zipSync } from 'fflate'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ApiErrorResponseSchema,
  ConfirmInvoiceLineMatchResponseSchema,
  IntakeSessionDetailSchema,
  LinkPackagingRuleResponseSchema,
  ScanBarcodeResponseSchema,
  SupplierInvoiceSchema,
  SupplierSkuMappingListResponseSchema,
  type AlegraItem,
  type OrderIntakeSseEvent,
} from '@surto/shared'
import { createAppRuntime, type AppRuntime } from '../../app.js'
import { loadEnv } from '../../config/env.js'
import { FakeAiAdapter } from '../../core/ai/fake-ai.adapter.js'
import { FakeAlegraAdapter } from '../../core/alegra/fake-alegra.adapter.js'
import { FakeProductLookupAdapter } from '../../core/lookup/fake-lookup.adapter.js'
import { createDatabase, type DatabaseClient } from '../../db/client.js'

interface SampleInvoiceLineSpec {
  id: string
  quantity: number
  unitCost: number
  taxPercent: number
  description: string
  supplierSku?: string | null
  gtin?: string | null
  omitTaxTotal?: boolean
}

function buildDianInvoiceXml(options: {
  invoiceNumber: string
  issueDate?: string
  supplierNit: string
  supplierName: string
  lines: SampleInvoiceLineSpec[]
}): string {
  const issueDate = options.issueDate ?? '2026-12-05'
  const linesXml = options.lines
    .map((line) => {
      const lineExt = (line.quantity * line.unitCost).toFixed(2)
      const taxAmount = ((line.quantity * line.unitCost * line.taxPercent) / 100).toFixed(2)
      const taxBlock = line.omitTaxTotal
        ? ''
        : `
    <cac:TaxTotal>
      <cbc:TaxAmount currencyID="COP">${taxAmount}</cbc:TaxAmount>
      <cac:TaxSubtotal>
        <cbc:TaxableAmount currencyID="COP">${lineExt}</cbc:TaxableAmount>
        <cbc:TaxAmount currencyID="COP">${taxAmount}</cbc:TaxAmount>
        <cac:TaxCategory>
          <cbc:Percent>${line.taxPercent.toFixed(2)}</cbc:Percent>
          <cac:TaxScheme>
            <cbc:ID>01</cbc:ID>
            <cbc:Name>IVA</cbc:Name>
          </cac:TaxScheme>
        </cac:TaxCategory>
      </cac:TaxSubtotal>
    </cac:TaxTotal>`
      const sellerSkuBlock = line.supplierSku
        ? `
      <cac:SellersItemIdentification>
        <cbc:ID>${line.supplierSku}</cbc:ID>
      </cac:SellersItemIdentification>`
        : ''
      const gtinBlock = line.gtin
        ? `
      <cac:StandardItemIdentification>
        <cbc:ID schemeID="010" schemeName="GTIN">${line.gtin}</cbc:ID>
      </cac:StandardItemIdentification>`
        : ''

      return `
  <cac:InvoiceLine>
    <cbc:ID>${line.id}</cbc:ID>
    <cbc:InvoicedQuantity unitCode="EA">${line.quantity}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="COP">${lineExt}</cbc:LineExtensionAmount>${taxBlock}
    <cac:Item>
      <cbc:Description>${line.description}</cbc:Description>${sellerSkuBlock}${gtinBlock}
    </cac:Item>
    <cac:Price>
      <cbc:PriceAmount currencyID="COP">${line.unitCost.toFixed(2)}</cbc:PriceAmount>
      <cbc:BaseQuantity unitCode="EA">1</cbc:BaseQuantity>
    </cac:Price>
  </cac:InvoiceLine>`
    })
    .join('\n')

  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
         xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
         xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:UBLVersionID>UBL 2.1</cbc:UBLVersionID>
  <cbc:ID>${options.invoiceNumber}</cbc:ID>
  <cbc:IssueDate>${issueDate}</cbc:IssueDate>
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cac:PartyName>
        <cbc:Name>${options.supplierName}</cbc:Name>
      </cac:PartyName>
      <cac:PartyTaxScheme>
        <cbc:RegistrationName>${options.supplierName}</cbc:RegistrationName>
        <cbc:CompanyID schemeID="4" schemeName="31">${options.supplierNit}</cbc:CompanyID>
      </cac:PartyTaxScheme>
    </cac:Party>
  </cac:AccountingSupplierParty>
${linesXml}
</Invoice>`
}

function wrapInDianAttachedDocument(innerInvoiceXml: string, docNumber = 'AD-9001'): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<AttachedDocument xmlns="urn:oasis:names:specification:ubl:schema:xsd:AttachedDocument-2"
                  xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
                  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:UBLVersionID>UBL 2.1</cbc:UBLVersionID>
  <cbc:ID>${docNumber}</cbc:ID>
  <cac:Attachment>
    <cac:ExternalReference>
      <cbc:MimeCode>text/xml</cbc:MimeCode>
      <cbc:EncodingCode>UTF-8</cbc:EncodingCode>
      <cbc:Description><![CDATA[${innerInvoiceXml}]]></cbc:Description>
    </cac:ExternalReference>
  </cac:Attachment>
</AttachedDocument>`
}

describe('Seam 1 — Factura de Proveedor XML UBL 2.1 DIAN, Mapeo de SKU y Conciliación (/api/addons/order-intake)', () => {
  const resources: Array<{ runtime: AppRuntime; dbClient: DatabaseClient }> = []

  afterEach(async () => {
    while (resources.length > 0) {
      const resource = resources.pop()!
      await resource.runtime.worker.stop()
      resource.dbClient.close()
    }
  })

  function setupHarness(options: { alegraItems?: AlegraItem[] } = {}) {
    const dbClient = createDatabase(':memory:')
    const env = loadEnv({
      NODE_ENV: 'test',
      DATABASE_PATH: ':memory:',
      SEARCH_PROVIDER: 'none',
    })
    const alegraPort = new FakeAlegraAdapter({
      items: options.alegraItems ?? [],
    })
    const lookupPort = new FakeProductLookupAdapter({ suggestions: {} })

    const runtime = createAppRuntime({
      dbClient,
      env,
      alegraPort,
      productLookupPort: lookupPort,
    })

    resources.push({ runtime, dbClient })
    return { ...runtime, dbClient, alegraPort }
  }

  async function configureDefaultTaxes(app: AppRuntime['app']) {
    const res = await app.request('/api/settings/defaults', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        defaultWarehouseId: '1',
        defaultPriceListId: '1',
        taxZeroId: '1',
        taxFiveId: '2',
        taxNineteenId: '3',
        metadataSimilarityThreshold: 0.45,
      }),
    })
    expect(res.status).toBe(200)
  }

  async function createSession(app: AppRuntime['app'], label = 'Pedido DIAN') {
    const res = await app.request('/api/addons/order-intake/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label }),
    })
    expect(res.status).toBe(201)
    return IntakeSessionDetailSchema.parse(await res.json())
  }

  async function uploadInvoiceFile(
    app: AppRuntime['app'],
    sessionId: string,
    fileName: string,
    content: string | Uint8Array,
    mimeType: string,
  ) {
    const formData = new FormData()
    const bytes = typeof content === 'string' ? strToU8(content) : content
    const blob = new Blob([new Uint8Array(bytes)], { type: mimeType })
    formData.append('file', blob, fileName)
    return app.request(`/api/addons/order-intake/sessions/${sessionId}/invoice`, {
      method: 'POST',
      body: formData,
    })
  }

  it('parses direct UBL 2.1 <Invoice>, <AttachedDocument> CDATA XML, and .zip archives with multi-IVA (0%, 5%, 19%), and rejects malformed/PDF/completed uploads', async () => {
    const { app } = setupHarness()
    await configureDefaultTaxes(app)
    const session = await createSession(app, 'Factura Distribuidora')

    const baseInvoiceXml = buildDianInvoiceXml({
      invoiceNumber: 'FE-2026-0041',
      issueDate: '2026-12-05',
      supplierNit: '800197268',
      supplierName: 'COOPIDROGAS DISTRIBUIDORA SAS',
      lines: [
        {
          id: '1',
          quantity: 4,
          unitCost: 8500,
          taxPercent: 0,
          description: 'Acetaminofén 500mg Caja x 10 Tabletas',
          supplierSku: '004512',
          gtin: '7702057010001',
        },
        {
          id: '2',
          quantity: 6,
          unitCost: 12400,
          taxPercent: 5,
          description: 'Suero Oral Pediátrico Manzana 500ml',
          supplierSku: 'SKU-SUERO-5',
          gtin: '7702057010002',
        },
        {
          id: '3',
          quantity: 10,
          unitCost: 3900,
          taxPercent: 19,
          description: 'Cuaderno Argollado Norma 100 Hojas Cuadriculado',
          supplierSku: 'SKU-CUAD-19',
          gtin: '7702057010003',
        },
      ],
    })

    // 1. Direct <Invoice> XML upload
    const directRes = await uploadInvoiceFile(
      app,
      session.id,
      'fv-2026-0041.xml',
      baseInvoiceXml,
      'application/xml',
    )
    expect(directRes.status).toBe(201)
    const directInvoice = SupplierInvoiceSchema.parse(await directRes.json())
    expect(directInvoice.sourceType).toBe('xml')
    expect(directInvoice.supplierId).toBe('800197268')
    expect(directInvoice.supplierName).toBe('COOPIDROGAS DISTRIBUIDORA SAS')
    expect(directInvoice.invoiceNumber).toBe('FE-2026-0041')
    expect(directInvoice.issueDate).toBe('2026-12-05')
    expect(directInvoice.lines).toHaveLength(3)
    expect(directInvoice.lines[0]?.supplierSku).toBe('004512') // preserves leading zeros
    expect(directInvoice.lines[0]?.taxPercent).toBe(0)
    expect(directInvoice.lines[1]?.taxPercent).toBe(5)
    expect(directInvoice.lines[2]?.taxPercent).toBe(19)

    // 2. Replace with <AttachedDocument> CDATA XML
    const attachedXml = wrapInDianAttachedDocument(baseInvoiceXml)
    const attachedRes = await uploadInvoiceFile(
      app,
      session.id,
      'ad-2026-0041.xml',
      attachedXml,
      'text/xml',
    )
    expect(attachedRes.status).toBe(201)
    const attachedInvoice = SupplierInvoiceSchema.parse(await attachedRes.json())
    expect(attachedInvoice.id).not.toBe(directInvoice.id)
    expect(attachedInvoice.invoiceNumber).toBe('FE-2026-0041')
    expect(attachedInvoice.lines).toHaveLength(3)

    // 3. Replace with real .zip containing <AttachedDocument> XML + PDF representation
    const zipBytes = zipSync({
      'factura-grafica.pdf': strToU8('%PDF-1.4 fake graphical representation'),
      'ad08001972680012600000041.xml': strToU8(attachedXml),
    })
    const zipRes = await uploadInvoiceFile(
      app,
      session.id,
      'dian-fe-2026-0041.zip',
      zipBytes,
      'application/zip',
    )
    expect(zipRes.status).toBe(201)
    const zipInvoice = SupplierInvoiceSchema.parse(await zipRes.json())
    expect(zipInvoice.sourceType).toBe('zip')
    expect(zipInvoice.supplierId).toBe('800197268')
    expect(zipInvoice.lines).toHaveLength(3)

    // Verify session detail exposes the active SupplierInvoice
    const detailRes = await app.request(`/api/addons/order-intake/sessions/${session.id}`)
    const detail = IntakeSessionDetailSchema.parse(await detailRes.json())
    expect(detail.supplierInvoice?.id).toBe(zipInvoice.id)
    expect(detail.supplierInvoice?.reconciliation.totalInvoiceLines).toBe(3)
    expect(detail.supplierInvoice?.reconciliation.unmatchedInvoiceLinesCount).toBe(3)

    // 4. Reject malformed XML with 400 VALIDATION_ERROR
    const badXmlRes = await uploadInvoiceFile(
      app,
      session.id,
      'broken.xml',
      '<Invoice><unclosed>',
      'application/xml',
    )
    expect(badXmlRes.status).toBe(400)
    const badXmlErr = ApiErrorResponseSchema.parse(await badXmlRes.json())
    expect(badXmlErr.error.code).toBe('VALIDATION_ERROR')

    // 5. Reject PDF with 422 explaining AI provider is needed
    const pdfRes = await uploadInvoiceFile(
      app,
      session.id,
      'factura.pdf',
      '%PDF-1.7 sample',
      'application/pdf',
    )
    expect(pdfRes.status).toBe(422)
    const pdfErr = ApiErrorResponseSchema.parse(await pdfRes.json())
    expect(pdfErr.error.code).toBe('AI_PROVIDER_REQUIRED')

    // 6. Reject upload on completed session with 409 CONFLICT
    await app.request(`/api/addons/order-intake/sessions/${session.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'completed' }),
    })
    const completedRes = await uploadInvoiceFile(
      app,
      session.id,
      'fv-late.xml',
      baseInvoiceXml,
      'application/xml',
    )
    expect(completedRes.status).toBe(409)
  })

  it('auto-matches by exact barcode and by packBarcode of a Regla de Empaque with transparent cost proration, exact multi-IVA mapping, and SSE events', async () => {
    const { app, worker, eventBus } = setupHarness({ alegraItems: [] })
    await configureDefaultTaxes(app)
    const session = await createSession(app, 'Cruce Exacto y Empaque')

    const unitBarcode = '7702057010019'
    const fivePctBarcode = '7702057010005'
    const boxBarcode = '7702057090010'
    const sealBarcode = '7702057090011'

    // 1. Scan unit products & box product, then link a Regla de Empaque (box -> seal x 10)
    await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: unitBarcode }),
    })
    await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: fivePctBarcode }),
    })
    const boxScanRes = await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: boxBarcode }),
    })
    const boxScan = ScanBarcodeResponseSchema.parse(await boxScanRes.json())
    // Scan 2nd box
    await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: boxBarcode }),
    })
    await worker.waitForIdle()

    const linkRes = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/lines/${boxScan.line.id}/link-pack`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetBarcode: sealBarcode,
          unitsPerPack: 10,
          label: 'Caja x 10 Sobres',
        }),
      },
    )
    expect(linkRes.status).toBe(200)
    const linked = LinkPackagingRuleResponseSchema.parse(await linkRes.json())
    expect(linked.line.scannedQuantity).toBe(20)
    expect(linked.line.packScanCount).toBe(2)
    await worker.waitForIdle()

    // Subscribe to SSE events for this session
    const events: OrderIntakeSseEvent[] = []
    const unsubscribe = eventBus.subscribe(session.id, (event) => {
      events.push(event)
    })

    try {
      const invoiceXml = buildDianInvoiceXml({
        invoiceNumber: 'FE-2026-0099',
        supplierNit: '890900123',
        supplierName: 'DROGUERÍAS ALIADAS SA',
        lines: [
          {
            id: '1',
            quantity: 1,
            unitCost: 4500,
            taxPercent: 19,
            description: 'Cuaderno Cosido 100 Hojas',
            gtin: unitBarcode,
            supplierSku: 'SKU-CUAD',
          },
          {
            id: '2',
            quantity: 1,
            unitCost: 9200,
            taxPercent: 5,
            description: 'Ensure Polvo Vainilla 400g',
            gtin: fivePctBarcode,
            supplierSku: 'SKU-ENSURE',
          },
          {
            id: '3',
            quantity: 2,
            unitCost: 18500, // 2 cajas a $18.500 c/u -> $1.850 por sello!
            taxPercent: 0,
            description: 'Dolex Gripa Caja x 10 Sobres',
            gtin: boxBarcode,
            supplierSku: 'SKU-DOLEX-CAJA',
          },
        ],
      })

      const uploadRes = await uploadInvoiceFile(
        app,
        session.id,
        'fe-0099.xml',
        invoiceXml,
        'application/xml',
      )
      expect(uploadRes.status).toBe(201)
      const invoice = SupplierInvoiceSchema.parse(await uploadRes.json())

      expect(invoice.reconciliation.matchedCount).toBe(3)
      expect(invoice.reconciliation.hasDiscrepancies).toBe(false)

      const detailRes = await app.request(`/api/addons/order-intake/sessions/${session.id}`)
      const detail = IntakeSessionDetailSchema.parse(await detailRes.json())

      const line19 = detail.lines.find((line) => line.barcode === unitBarcode)
      expect(line19?.draftUnitCost).toBe(4500)
      expect(line19?.draftTaxId).toBe('3') // IVA 19%
      expect(line19?.taxSource).toBe('invoice')
      expect(line19?.invoiceMatch?.matchType).toBe('exact')
      expect(line19?.invoiceMatch?.appliedUnitsPerPack).toBe(1)

      const line5 = detail.lines.find((line) => line.barcode === fivePctBarcode)
      expect(line5?.draftUnitCost).toBe(9200)
      expect(line5?.draftTaxId).toBe('2') // IVA 5%
      expect(line5?.taxSource).toBe('invoice')

      const sealLine = detail.lines.find((line) => line.barcode === sealBarcode)
      expect(sealLine?.draftUnitCost).toBe(1850) // 18500 / 10
      expect(sealLine?.draftTaxId).toBe('1') // IVA 0%
      expect(sealLine?.taxSource).toBe('invoice')
      expect(sealLine?.invoiceMatch).toMatchObject({
        matchType: 'exact',
        rawUnitCost: 18500,
        proratedUnitCost: 1850,
        appliedUnitsPerPack: 10,
        taxPercent: 0,
        invoicedQuantity: 2,
        reconciliationStatus: 'matched',
      })

      // SSE events emitted for invoice_matched and line_updated
      expect(events.some((event) => event.type === 'invoice_matched')).toBe(true)
      expect(events.filter((event) => event.type === 'line_updated').length).toBeGreaterThanOrEqual(
        3,
      )
    } finally {
      unsubscribe()
    }
  })

  it('auto-matches immediately when scanning a barcode AFTER uploading the Factura de Proveedor and re-prorates when a Regla de Empaque is linked afterward', async () => {
    const { app, worker } = setupHarness({ alegraItems: [] })
    await configureDefaultTaxes(app)
    const session = await createSession(app, 'Factura Antes de Escanear')

    const directBarcode = '7702057055001'
    const lateBoxBarcode = '7702057055010'

    const invoiceXml = buildDianInvoiceXml({
      invoiceNumber: 'FE-PRE-01',
      supplierNit: '900444555',
      supplierName: 'DISTRIBUIDORA CENTRAL SAS',
      lines: [
        {
          id: '1',
          quantity: 3,
          unitCost: 6200,
          taxPercent: 19,
          description: 'Jabón Protex Avena 120g',
          gtin: directBarcode,
          supplierSku: 'PROTEX-120',
        },
        {
          id: '2',
          quantity: 1,
          unitCost: 24000,
          taxPercent: 0,
          description: 'Ibuprofeno 400mg Caja x 12 Sobres',
          gtin: lateBoxBarcode,
          supplierSku: 'IBU-CAJA-12',
        },
      ],
    })

    // Upload invoice BEFORE scanning anything
    const uploadRes = await uploadInvoiceFile(
      app,
      session.id,
      'fe-pre-01.xml',
      invoiceXml,
      'application/xml',
    )
    expect(uploadRes.status).toBe(201)

    // Scan directBarcode -> immediately auto-matched in the scan response!
    const scan1Res = await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: directBarcode }),
    })
    const scan1 = ScanBarcodeResponseSchema.parse(await scan1Res.json())
    expect(scan1.line.draftUnitCost).toBe(6200)
    expect(scan1.line.draftTaxId).toBe('3')
    expect(scan1.line.taxSource).toBe('invoice')
    expect(scan1.line.invoiceMatch?.matchType).toBe('exact')

    // Scan lateBoxBarcode -> matched at raw 24000 first, then link same-barcode Regla de Empaque (x12) -> re-prorates to 2000!
    const scan2Res = await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: lateBoxBarcode }),
    })
    const scan2 = ScanBarcodeResponseSchema.parse(await scan2Res.json())
    expect(scan2.line.draftUnitCost).toBe(24000)
    await worker.waitForIdle()

    const linkRes = await app.request(
      `/api/addons/order-intake/sessions/${session.id}/lines/${scan2.line.id}/link-pack`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          unitsPerPack: 12,
          label: 'Caja x 12 Sobres',
        }),
      },
    )
    expect(linkRes.status).toBe(200)
    const linked = LinkPackagingRuleResponseSchema.parse(await linkRes.json())
    expect(linked.line.scannedQuantity).toBe(12)
    expect(linked.line.draftUnitCost).toBe(2000) // 24000 / 12
    expect(linked.line.invoiceMatch).toMatchObject({
      rawUnitCost: 24000,
      proratedUnitCost: 2000,
      appliedUnitsPerPack: 12,
      reconciliationStatus: 'matched',
    })
  })

  it('suggests invoice line candidates by Spanish name similarity, confirms in 1 click saving Mapeo de SKU de Proveedor, and auto-matches future invoices from the same supplier', async () => {
    const { app, worker } = setupHarness({ alegraItems: [] })
    await configureDefaultTaxes(app)
    const session1 = await createSession(app, 'Pedido Proveedor 1')

    const acetaminofenBarcode = '7702057088001'
    const cuadernoBarcode = '7702057088002'

    // Scan two products and give them names
    const scanA = ScanBarcodeResponseSchema.parse(
      await (
        await app.request(`/api/addons/order-intake/sessions/${session1.id}/scan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ barcode: acetaminofenBarcode }),
        })
      ).json(),
    )
    const scanB = ScanBarcodeResponseSchema.parse(
      await (
        await app.request(`/api/addons/order-intake/sessions/${session1.id}/scan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ barcode: cuadernoBarcode }),
        })
      ).json(),
    )
    await worker.waitForIdle()

    await app.request(`/api/addons/order-intake/sessions/${session1.id}/lines/${scanA.line.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draftName: 'Acetaminofén 500mg Tabletas MK' }),
    })
    await app.request(`/api/addons/order-intake/sessions/${session1.id}/lines/${scanB.line.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draftName: 'Cuaderno Argollado Norma 100 Hojas' }),
    })

    // Upload invoice with internal supplier SKUs (no GTIN!)
    const invoice1Xml = buildDianInvoiceXml({
      invoiceNumber: 'FE-PROV-100',
      supplierNit: '860012345',
      supplierName: 'MAYORISTA FARMA COLOMBIA SAS',
      lines: [
        {
          id: '1',
          quantity: 5,
          unitCost: 3100,
          taxPercent: 19,
          description: 'CUADERNO ARGOLLADO NORMA 100 HOJAS CUADRICULADO',
          supplierSku: 'INT-CUAD-100',
        },
        {
          id: '2',
          quantity: 10,
          unitCost: 1200,
          taxPercent: 0,
          description: 'ACETAMINOFEN 500 MG TABLETAS MK CAJA',
          supplierSku: 'INT-ACETA-500',
        },
      ],
    })

    const upload1Res = await uploadInvoiceFile(
      app,
      session1.id,
      'fe-prov-100.xml',
      invoice1Xml,
      'application/xml',
    )
    expect(upload1Res.status).toBe(201)

    // Session detail should rank the closest candidate #1 for each unmatched intake line
    const detail1 = IntakeSessionDetailSchema.parse(
      await (await app.request(`/api/addons/order-intake/sessions/${session1.id}`)).json(),
    )
    const acetaCandidates = detail1.invoiceMatchSuggestions[scanA.line.id] ?? []
    expect(acetaCandidates.length).toBeGreaterThanOrEqual(1)
    expect(acetaCandidates[0]?.supplierSku).toBe('INT-ACETA-500')
    expect(acetaCandidates[0]?.similarityScore).toBeGreaterThan(0.4)

    const cuadCandidates = detail1.invoiceMatchSuggestions[scanB.line.id] ?? []
    expect(cuadCandidates[0]?.supplierSku).toBe('INT-CUAD-100')

    // Confirm acetaminofen match in 1 click (rememberMapping defaults to true)
    const confirmRes = await app.request(
      `/api/addons/order-intake/sessions/${session1.id}/invoice/lines/${acetaCandidates[0]!.invoiceLineId}/match`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ intakeLineId: scanA.line.id }),
      },
    )
    expect(confirmRes.status).toBe(200)
    const confirmed = ConfirmInvoiceLineMatchResponseSchema.parse(await confirmRes.json())
    expect(confirmed.line.draftUnitCost).toBe(1200)
    expect(confirmed.line.draftTaxId).toBe('1')
    expect(confirmed.line.taxSource).toBe('invoice')
    expect(confirmed.line.invoiceMatch?.matchType).toBe('confirmed')
    expect(confirmed.savedMapping).toMatchObject({
      supplierId: '860012345',
      supplierSku: 'INT-ACETA-500',
      barcode: acetaminofenBarcode,
    })

    // Inspect persisted Mapeos de SKU de Proveedor via public GET endpoint
    const mappingsRes = await app.request('/api/addons/order-intake/supplier-sku-mappings')
    expect(mappingsRes.status).toBe(200)
    const mappingsList = SupplierSkuMappingListResponseSchema.parse(await mappingsRes.json())
    expect(mappingsList.mappings).toHaveLength(1)
    expect(mappingsList.mappings[0]?.supplierSku).toBe('INT-ACETA-500')

    // Second session from the SAME supplier: should auto-match with matchType = 'mapped'!
    const session2 = await createSession(app, 'Pedido Proveedor 2')
    await app.request(`/api/addons/order-intake/sessions/${session2.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: acetaminofenBarcode }),
    })
    await worker.waitForIdle()

    const invoice2Xml = buildDianInvoiceXml({
      invoiceNumber: 'FE-PROV-200',
      supplierNit: '860012345',
      supplierName: 'MAYORISTA FARMA COLOMBIA SAS',
      lines: [
        {
          id: '1',
          quantity: 1,
          unitCost: 1350, // updated cost in 2nd invoice
          taxPercent: 0,
          description: 'ACETAMINOFEN 500 MG TABLETAS MK',
          supplierSku: 'INT-ACETA-500',
        },
      ],
    })
    const upload2Res = await uploadInvoiceFile(
      app,
      session2.id,
      'fe-prov-200.xml',
      invoice2Xml,
      'application/xml',
    )
    expect(upload2Res.status).toBe(201)
    const invoice2 = SupplierInvoiceSchema.parse(await upload2Res.json())
    expect(invoice2.lines[0]?.matchType).toBe('mapped')
    expect(invoice2.reconciliation.matchedCount).toBe(1)

    const detail2 = IntakeSessionDetailSchema.parse(
      await (await app.request(`/api/addons/order-intake/sessions/${session2.id}`)).json(),
    )
    const autoMappedLine = detail2.lines.find((line) => line.barcode === acetaminofenBarcode)
    expect(autoMappedLine?.draftUnitCost).toBe(1350)
    expect(autoMappedLine?.draftTaxId).toBe('1')
    expect(autoMappedLine?.taxSource).toBe('invoice')
    expect(autoMappedLine?.invoiceMatch?.matchType).toBe('mapped')
  })

  it('reports reconciliation statuses for matched, shortage, excess, and unmatched_invoice lines', async () => {
    const { app, worker } = setupHarness({ alegraItems: [] })
    await configureDefaultTaxes(app)
    const session = await createSession(app, 'Conciliación Discrepancias')

    const exactBarcode = '7702057077001'
    const shortageBarcode = '7702057077002'
    const excessBarcode = '7702057077003'
    const missingFromScanBarcode = '7702057077004'

    // Scan: exact = 2, shortage = 1 (invoiced 4), excess = 5 (invoiced 3)
    const scanLine = async (barcode: string, qty: number) => {
      const first = ScanBarcodeResponseSchema.parse(
        await (
          await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ barcode }),
          })
        ).json(),
      )
      if (qty > 1) {
        await app.request(`/api/addons/order-intake/sessions/${session.id}/lines/${first.line.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scannedQuantity: qty }),
        })
      }
    }

    await scanLine(exactBarcode, 2)
    await scanLine(shortageBarcode, 1)
    await scanLine(excessBarcode, 5)
    await worker.waitForIdle()

    const invoiceXml = buildDianInvoiceXml({
      invoiceNumber: 'FE-REC-01',
      supplierNit: '800555666',
      supplierName: 'PROVEEDOR CONCILIACIÓN SAS',
      lines: [
        {
          id: '1',
          quantity: 2,
          unitCost: 5000,
          taxPercent: 0,
          description: 'Producto Exacto',
          gtin: exactBarcode,
        },
        {
          id: '2',
          quantity: 4,
          unitCost: 8000,
          taxPercent: 5,
          description: 'Producto Con Faltante',
          gtin: shortageBarcode,
        },
        {
          id: '3',
          quantity: 3,
          unitCost: 2500,
          taxPercent: 19,
          description: 'Producto Con Sobrante',
          gtin: excessBarcode,
        },
        {
          id: '4',
          quantity: 6,
          unitCost: 4100,
          taxPercent: 19,
          description: 'Producto No Escaneado En Pedido',
          gtin: missingFromScanBarcode,
        },
      ],
    })

    const uploadRes = await uploadInvoiceFile(
      app,
      session.id,
      'fe-rec-01.xml',
      invoiceXml,
      'application/xml',
    )
    expect(uploadRes.status).toBe(201)
    const invoice = SupplierInvoiceSchema.parse(await uploadRes.json())

    expect(invoice.reconciliation).toEqual({
      totalInvoiceLines: 4,
      matchedCount: 3,
      discrepancyCount: 3, // shortage + excess + unmatched_invoice
      unmatchedInvoiceLinesCount: 1,
      unmatchedScannedLinesCount: 0,
      unmatchedScannedLines: [],
      hasDiscrepancies: true,
    })

    const byLineNo = new Map(invoice.lines.map((line) => [line.lineNumber, line]))
    expect(byLineNo.get('1')).toMatchObject({
      reconciliationStatus: 'matched',
      scannedComparableQuantity: 2,
      quantityDifference: 0,
    })
    expect(byLineNo.get('2')).toMatchObject({
      reconciliationStatus: 'shortage',
      scannedComparableQuantity: 1,
      quantityDifference: -3,
    })
    expect(byLineNo.get('3')).toMatchObject({
      reconciliationStatus: 'excess',
      scannedComparableQuantity: 5,
      quantityDifference: 2,
    })
    expect(byLineNo.get('4')).toMatchObject({
      reconciliationStatus: 'unmatched_invoice',
      scannedComparableQuantity: 0,
      quantityDifference: -6,
    })
  })

  it('reports unmatched_scan discrepancies when extra scanned Líneas de Ingreso are not on the Factura de Proveedor', async () => {
    const { app, worker } = setupHarness({ alegraItems: [] })
    await configureDefaultTaxes(app)
    const session = await createSession(app, 'Conciliación Sobrantes Sin Facturar')

    const billedBarcode = '7702057091001'
    const unbilledBarcode = '7702057091002'

    const scanBilled = ScanBarcodeResponseSchema.parse(
      await (
        await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ barcode: billedBarcode }),
        })
      ).json(),
    )
    const scanUnbilled = ScanBarcodeResponseSchema.parse(
      await (
        await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ barcode: unbilledBarcode }),
        })
      ).json(),
    )
    await worker.waitForIdle()

    await app.request(
      `/api/addons/order-intake/sessions/${session.id}/lines/${scanUnbilled.line.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ draftName: 'Producto Extra Sin Factura', scannedQuantity: 3 }),
      },
    )

    const invoiceXml = buildDianInvoiceXml({
      invoiceNumber: 'FE-UNBILLED-01',
      supplierNit: '800555999',
      supplierName: 'PROVEEDOR EXTRA SAS',
      lines: [
        {
          id: '1',
          quantity: 1,
          unitCost: 5000,
          taxPercent: 0,
          description: 'Producto Facturado',
          gtin: billedBarcode,
        },
      ],
    })

    const uploadRes = await uploadInvoiceFile(
      app,
      session.id,
      'fe-unbilled-01.xml',
      invoiceXml,
      'application/xml',
    )
    expect(uploadRes.status).toBe(201)
    const invoice = SupplierInvoiceSchema.parse(await uploadRes.json())

    expect(scanBilled.line.barcode).toBe(billedBarcode)
    expect(invoice.reconciliation).toEqual({
      totalInvoiceLines: 1,
      matchedCount: 1,
      discrepancyCount: 1,
      unmatchedInvoiceLinesCount: 0,
      unmatchedScannedLinesCount: 1,
      unmatchedScannedLines: [
        {
          intakeLineId: scanUnbilled.line.id,
          barcode: unbilledBarcode,
          name: 'Producto Extra Sin Factura',
          scannedQuantity: 3,
        },
      ],
      hasDiscrepancies: true,
    })
  })

  it('clears stale AI tax suggestion and sets taxSource=invoice with draftTaxId=null when invoice line has unmapped 0% IVA', async () => {
    const dbClient = createDatabase(':memory:')
    const env = loadEnv({
      NODE_ENV: 'test',
      DATABASE_PATH: ':memory:',
      SEARCH_PROVIDER: 'none',
    })
    const alegraPort = new FakeAlegraAdapter({ items: [] })
    const barcode = '7702057092001'
    const lookupPort = new FakeProductLookupAdapter({
      suggestions: {
        [barcode]: {
          barcode,
          title: 'Medicamento Exento 0%',
          presentation: 'Caja x 10',
          description: 'Producto farmacéutico',
          imageUrl: null,
          averagePriceCop: 12000,
          minPriceCop: 12000,
          maxPriceCop: 12000,
          sourceCount: 1,
          sources: [],
          provider: 'fake',
          detectedPackHint: null,
          fetchedAt: '2026-12-05T12:00:00.000Z',
        },
      },
    })
    const aiAssistantPort = new FakeAiAdapter({
      provider: 'gemini',
      taxByBarcode: {
        [barcode]: {
          taxPercent: 19,
          rationale: 'Sugerencia errónea IA 19%',
          confidence: 'medium',
        },
      },
    })
    const runtime = createAppRuntime({
      dbClient,
      env,
      alegraPort,
      productLookupPort: lookupPort,
      aiAssistantPort,
    })
    resources.push({ runtime, dbClient })

    const { app, worker } = runtime

    // Configure taxNineteenId = '3', but leave taxZeroId = null (unmapped 0% IVA!)
    await app.request('/api/settings/defaults', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        defaultWarehouseId: '1',
        defaultPriceListId: '1',
        taxZeroId: null,
        taxFiveId: '2',
        taxNineteenId: '3',
        metadataSimilarityThreshold: 0.45,
      }),
    })

    const session = await createSession(app, 'IVA 0% sin mapear')
    const scan = ScanBarcodeResponseSchema.parse(
      await (
        await app.request(`/api/addons/order-intake/sessions/${session.id}/scan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ barcode }),
        })
      ).json(),
    )
    await worker.waitForIdle()

    // Confirm AI suggested 19% IVA first
    const beforeDetail = IntakeSessionDetailSchema.parse(
      await (await app.request(`/api/addons/order-intake/sessions/${session.id}`)).json(),
    )
    const beforeLine = beforeDetail.lines.find((l) => l.id === scan.line.id)!
    expect(beforeLine.draftTaxId).toBe('3')
    expect(beforeLine.taxSource).toBe('ai_suggested')
    expect(beforeLine.aiTaxSuggestion).not.toBeNull()

    // Upload invoice with 0% IVA (unmapped because taxZeroId is null)
    const invoiceXml = buildDianInvoiceXml({
      invoiceNumber: 'FE-EXENTO-01',
      supplierNit: '800555888',
      supplierName: 'DROGUERÍA EXENTA SAS',
      lines: [
        {
          id: '1',
          quantity: 1,
          unitCost: 7500,
          taxPercent: 0,
          description: 'Medicamento Exento 0%',
          gtin: barcode,
        },
      ],
    })
    const uploadRes = await uploadInvoiceFile(
      app,
      session.id,
      'fe-exento-01.xml',
      invoiceXml,
      'application/xml',
    )
    expect(uploadRes.status).toBe(201)

    const afterDetail = IntakeSessionDetailSchema.parse(
      await (await app.request(`/api/addons/order-intake/sessions/${session.id}`)).json(),
    )
    const afterLine = afterDetail.lines.find((l) => l.id === scan.line.id)!
    expect(afterLine.draftUnitCost).toBe(7500)
    expect(afterLine.taxSource).toBe('invoice')
    expect(afterLine.draftTaxId).toBeNull()
    expect(afterLine.aiTaxSuggestion).toBeNull()
  })
})
