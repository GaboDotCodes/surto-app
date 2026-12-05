import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ConfirmInvoiceLineMatchInput,
  ConfirmInvoiceLineMatchResponse,
  IntakeLine,
  IntakeSessionDetail,
  IntakeSessionSummary,
  SupplierInvoice,
} from '@surto/shared'
import * as orderIntakeApi from '@/api/orderIntakeApi'
import * as settingsApi from '@/api/settingsApi'
import { installFakeEventSource } from '@/test-utils/fakeEventSource'
import OrderIntakeView from './OrderIntakeView.vue'

function makeLine(
  overrides: Partial<IntakeLine> & Pick<IntakeLine, 'id' | 'sessionId' | 'barcode'>,
): IntakeLine {
  const now = '2026-12-05T12:00:00.000Z'
  return {
    origin: 'local_draft',
    alegraItemId: null,
    alegraLookupStatus: 'no_match',
    alegraLookupError: null,
    webEnrichStatus: 'ready',
    scannedQuantity: 1,
    syncedQuantity: 0,
    draftName: null,
    draftPresentation: null,
    draftDescription: null,
    draftSalePrice: null,
    draftUnitCost: null,
    draftTaxId: null,
    taxSource: null,
    aiTaxSuggestion: null,
    alegraSnapshotJson: null,
    alegraSnapshot: null,
    webSuggestionJson: null,
    webSuggestion: null,
    hasMetadataWarning: false,
    approvedChanges: false,
    detectedPackHintJson: null,
    detectedPackHint: null,
    packagingRuleId: null,
    packagingRule: null,
    packScanCount: 0,
    invoiceMatch: null,
    syncStatus: 'pending',
    syncError: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  }
}

function setupLayer1Mocks(
  initialSession: IntakeSessionDetail,
  uploadedInvoiceResult: {
    invoice: SupplierInvoice
    updatedLines: IntakeLine[]
    suggestions: IntakeSessionDetail['invoiceMatchSuggestions']
  },
) {
  let currentSession = structuredClone(initialSession)

  const toSummary = (detail: IntakeSessionDetail): IntakeSessionSummary => ({
    id: detail.id,
    label: detail.label,
    status: detail.status,
    mode: detail.mode,
    enrichExistingEnabled: detail.enrichExistingEnabled,
    lineCount: detail.lines.length,
    totalUnits: detail.lines.reduce((acc, line) => acc + line.scannedQuantity, 0),
    createdAt: detail.createdAt,
    updatedAt: detail.updatedAt,
  })

  vi.spyOn(orderIntakeApi, 'listIntakeSessions').mockImplementation(async () => ({
    sessions: [toSummary(currentSession)],
  }))

  vi.spyOn(orderIntakeApi, 'getIntakeSession').mockImplementation(async () =>
    structuredClone(currentSession),
  )

  installFakeEventSource()

  const uploadInvoiceSpy = vi
    .spyOn(orderIntakeApi, 'uploadSupplierInvoice')
    .mockImplementation(async (_sessionId: string, _file: File) => {
      currentSession = {
        ...currentSession,
        lines: structuredClone(uploadedInvoiceResult.updatedLines),
        supplierInvoice: structuredClone(uploadedInvoiceResult.invoice),
        invoiceMatchSuggestions: structuredClone(uploadedInvoiceResult.suggestions),
      }
      return structuredClone(uploadedInvoiceResult.invoice)
    })

  const confirmMatchSpy = vi
    .spyOn(orderIntakeApi, 'confirmInvoiceLineMatch')
    .mockImplementation(
      async (
        _sessionId: string,
        invoiceLineId: string,
        input: ConfirmInvoiceLineMatchInput,
      ): Promise<ConfirmInvoiceLineMatchResponse> => {
        const invoice = currentSession.supplierInvoice!
        const invLine = invoice.lines.find((line) => line.id === invoiceLineId)!
        const intakeLine = currentSession.lines.find((line) => line.id === input.intakeLineId)!

        invLine.matchedIntakeLineId = intakeLine.id
        invLine.matchType = 'confirmed'
        invLine.proratedUnitCost = invLine.unitCost
        invLine.appliedUnitsPerPack = 1
        invLine.scannedComparableQuantity = intakeLine.scannedQuantity
        invLine.quantityDifference = intakeLine.scannedQuantity - invLine.invoicedQuantity
        invLine.reconciliationStatus =
          invLine.quantityDifference === 0
            ? 'matched'
            : invLine.quantityDifference < 0
              ? 'shortage'
              : 'excess'

        invoice.reconciliation.matchedCount += 1
        invoice.reconciliation.unmatchedInvoiceLinesCount = Math.max(
          0,
          invoice.reconciliation.unmatchedInvoiceLinesCount - 1,
        )
        invoice.reconciliation.discrepancyCount = invoice.lines.filter(
          (l) => l.reconciliationStatus !== 'matched',
        ).length
        invoice.reconciliation.hasDiscrepancies = invoice.reconciliation.discrepancyCount > 0

        intakeLine.draftUnitCost = invLine.unitCost
        intakeLine.draftTaxId = '3'
        intakeLine.taxSource = 'invoice'
        intakeLine.invoiceMatch = {
          invoiceLineId: invLine.id,
          matchType: 'confirmed',
          rawUnitCost: invLine.unitCost,
          proratedUnitCost: invLine.unitCost,
          appliedUnitsPerPack: 1,
          taxPercent: invLine.taxPercent,
          invoicedQuantity: invLine.invoicedQuantity,
          reconciliationStatus: invLine.reconciliationStatus,
        }

        delete currentSession.invoiceMatchSuggestions[intakeLine.id]

        return {
          invoice: structuredClone(invoice),
          line: structuredClone(intakeLine),
          savedMapping:
            input.rememberMapping !== false && invLine.supplierSku
              ? {
                  id: 'map-1',
                  supplierId: invoice.supplierId ?? '800197268',
                  supplierSku: invLine.supplierSku,
                  barcode: intakeLine.barcode,
                  createdAt: '2026-12-05T12:15:00.000Z',
                  updatedAt: '2026-12-05T12:15:00.000Z',
                }
              : null,
        }
      },
    )

  vi.spyOn(settingsApi, 'getAlegraStatus').mockResolvedValue({
    connected: true,
    configured: true,
    companyName: 'Droguería y Papelería San Miguel',
    companyId: '1001',
    error: null,
    searchProvider: 'none',
    searchConfigured: false,
    llmProvider: 'none',
    llmConfigured: false,
    llmModels: null,
  })

  vi.spyOn(settingsApi, 'getOperationalSettings').mockResolvedValue({
    defaultWarehouseId: '1',
    defaultPriceListId: '1',
    taxZeroId: '1',
    taxFiveId: '2',
    taxNineteenId: '3',
    metadataSimilarityThreshold: 0.45,
    updatedAt: '2026-12-05T10:00:00.000Z',
  })

  vi.spyOn(settingsApi, 'getAlegraCatalogs').mockResolvedValue({
    warehouses: [{ id: '1', name: 'Bodega Principal', status: 'active' }],
    priceLists: [{ id: '1', name: 'General', status: 'active', type: 'amount', percentage: null }],
    taxes: [
      { id: '1', name: 'Exento (0%)', percentage: 0, type: 'IVA', status: 'active' },
      { id: '2', name: 'IVA 5%', percentage: 5, type: 'IVA', status: 'active' },
      { id: '3', name: 'IVA 19%', percentage: 19, type: 'IVA', status: 'active' },
    ],
  })

  return { uploadInvoiceSpy, confirmMatchSpy }
}

function mountOrderIntakeView() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })

  return mount(OrderIntakeView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }]],
    },
  })
}

describe('Seam 2 — Factura de Proveedor XML DIAN y Conciliación en Revisión Final (OrderIntakeView)', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('uploads an XML Factura de Proveedor in Revisión Final, renders supplier/lines/multi-IVA/reconciliation alerts/prorated cost, and confirms a suggested match in 1 click', async () => {
    const now = '2026-12-05T12:00:00.000Z'
    const packRule = {
      id: 'rule-dolex',
      packBarcode: '7702057090010',
      targetBarcode: '7702057090011',
      alegraItemId: null,
      unitsPerPack: 10,
      label: 'Caja x 10 Sobres',
      createdAt: now,
      updatedAt: now,
    }

    const boxSealLine = makeLine({
      id: 'line-seal',
      sessionId: 'sess-inv',
      barcode: '7702057090011',
      draftName: 'Dolex Gripa Sobre Individual',
      scannedQuantity: 20, // 2 boxes x 10
      packScanCount: 2,
      packagingRuleId: packRule.id,
      packagingRule: packRule,
    })

    const unmatchedCuadernoLine = makeLine({
      id: 'line-cuaderno',
      sessionId: 'sess-inv',
      barcode: '7702057088002',
      draftName: 'Cuaderno Argollado Norma 100 Hojas',
      scannedQuantity: 4,
    })

    const initialSession: IntakeSessionDetail = {
      id: 'sess-inv',
      label: 'Recepción Coopidrogas',
      status: 'open',
      mode: 'auto',
      enrichExistingEnabled: false,
      lineCount: 2,
      totalUnits: 24,
      createdAt: now,
      updatedAt: now,
      lines: [boxSealLine, unmatchedCuadernoLine],
      syncBatches: [],
      supplierInvoice: null,
      invoiceMatchSuggestions: {},
    }

    const uploadedInvoice: SupplierInvoice = {
      id: 'inv-1',
      sessionId: 'sess-inv',
      sourceType: 'xml',
      fileName: 'fe-2026-0041.xml',
      supplierId: '800197268',
      supplierName: 'COOPIDROGAS DISTRIBUIDORA SAS',
      invoiceNumber: 'FE-2026-0041',
      issueDate: '2026-12-05',
      lines: [
        {
          id: 'inv-line-1',
          invoiceId: 'inv-1',
          lineNumber: '1',
          supplierSku: 'SKU-DOLEX-CAJA',
          gtin: '7702057090010',
          description: 'Dolex Gripa Caja x 10 Sobres',
          invoicedQuantity: 3, // invoiced 3 boxes, scanned 2 -> shortage (-1)
          unitCost: 18500,
          taxPercent: 0,
          matchedIntakeLineId: 'line-seal',
          matchType: 'exact',
          proratedUnitCost: 1850,
          appliedUnitsPerPack: 10,
          reconciliationStatus: 'shortage',
          scannedComparableQuantity: 2,
          quantityDifference: -1,
        },
        {
          id: 'inv-line-2',
          invoiceId: 'inv-1',
          lineNumber: '2',
          supplierSku: 'INT-CUAD-100',
          gtin: null,
          description: 'CUADERNO ARGOLLADO NORMA 100 HOJAS CUADRICULADO',
          invoicedQuantity: 4,
          unitCost: 3900,
          taxPercent: 19,
          matchedIntakeLineId: null,
          matchType: 'unmatched',
          proratedUnitCost: null,
          appliedUnitsPerPack: 1,
          reconciliationStatus: 'unmatched_invoice',
          scannedComparableQuantity: 0,
          quantityDifference: -4,
        },
      ],
      reconciliation: {
        totalInvoiceLines: 2,
        matchedCount: 1,
        discrepancyCount: 2,
        unmatchedInvoiceLinesCount: 1,
        unmatchedScannedLinesCount: 0,
        unmatchedScannedLines: [],
        hasDiscrepancies: true,
      },
      createdAt: now,
      updatedAt: now,
    }

    const updatedSealLine: IntakeLine = {
      ...boxSealLine,
      draftUnitCost: 1850,
      draftTaxId: '1',
      taxSource: 'invoice',
      invoiceMatch: {
        invoiceLineId: 'inv-line-1',
        matchType: 'exact',
        rawUnitCost: 18500,
        proratedUnitCost: 1850,
        appliedUnitsPerPack: 10,
        taxPercent: 0,
        invoicedQuantity: 3,
        reconciliationStatus: 'shortage',
      },
    }

    const { uploadInvoiceSpy, confirmMatchSpy } = setupLayer1Mocks(initialSession, {
      invoice: uploadedInvoice,
      updatedLines: [updatedSealLine, unmatchedCuadernoLine],
      suggestions: {
        'line-cuaderno': [
          {
            invoiceLineId: 'inv-line-2',
            description: 'CUADERNO ARGOLLADO NORMA 100 HOJAS CUADRICULADO',
            supplierSku: 'INT-CUAD-100',
            gtin: null,
            invoicedQuantity: 4,
            unitCost: 3900,
            taxPercent: 19,
            similarityScore: 0.84,
          },
        ],
      },
    })

    const wrapper = mountOrderIntakeView()
    await flushPromises()

    // Open Revisión Final
    await wrapper.get('[data-testid="open-final-review-btn"]').trigger('click')
    await flushPromises()

    // Upload XML file via SupplierInvoicePanel
    const fileInput = wrapper.get('[data-testid="supplier-invoice-file-input"]')
    const xmlFile = new File(['<Invoice />'], 'fe-2026-0041.xml', { type: 'application/xml' })
    Object.defineProperty(fileInput.element, 'files', {
      value: [xmlFile],
      configurable: true,
    })
    await fileInput.trigger('change')
    await flushPromises()

    expect(uploadInvoiceSpy).toHaveBeenCalledWith('sess-inv', xmlFile)

    // Verify supplier metadata, reconciliation banner, multi-IVA, and transparent proration render
    const panelText = wrapper.get('[data-testid="supplier-invoice-panel"]').text()
    expect(panelText).toContain('COOPIDROGAS DISTRIBUIDORA SAS')
    expect(panelText).toContain('800197268')
    expect(panelText).toContain('FE-2026-0041')
    expect(panelText).toContain('0%')
    expect(panelText).toContain('19%')
    expect(panelText).toContain('10') // appliedUnitsPerPack proration breakdown

    const reconciliationBanner = wrapper.get('[data-testid="invoice-reconciliation-banner"]').text()
    expect(reconciliationBanner).toContain('discrepancia')

    // Confirm suggested match in 1 click ("Confirmar cruce y memorizar SKU")
    const confirmBtn = wrapper.get(
      '[data-testid="confirm-invoice-match-btn-line-cuaderno-inv-line-2"]',
    )
    expect(confirmBtn.text()).toContain('Confirmar cruce')
    await confirmBtn.trigger('click')
    await flushPromises()

    expect(confirmMatchSpy).toHaveBeenCalledWith('sess-inv', 'inv-line-2', {
      intakeLineId: 'line-cuaderno',
      rememberMapping: true,
    })

    // Candidate suggestion section clears for line-cuaderno after confirmation
    expect(
      wrapper.find('[data-testid="confirm-invoice-match-btn-line-cuaderno-inv-line-2"]').exists(),
    ).toBe(false)

    // Draft card shows transparent Factura de Proveedor provenance & proration
    expect(wrapper.get('[data-testid="draft-invoice-match-line-seal"]').text()).toContain('÷ 10')

    // Returning to scanning view shows invoice indicator in scan bar and provenance in detail panel
    await wrapper.get('[data-testid="back-to-scanning-btn"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="scan-bar-invoice-trigger-btn"]').text()).toContain(
      'FE-2026-0041',
    )

    wrapper.unmount()
  })

  it('displays a clear error banner in SupplierInvoicePanel when uploading a PDF without an AI provider configured', async () => {
    const now = '2026-12-05T12:00:00.000Z'
    const initialSession: IntakeSessionDetail = {
      id: 'sess-pdf-err',
      label: 'Recepción PDF',
      status: 'open',
      mode: 'assisted',
      enrichExistingEnabled: false,
      lineCount: 0,
      totalUnits: 0,
      createdAt: now,
      updatedAt: now,
      lines: [],
      syncBatches: [],
      supplierInvoice: null,
      invoiceMatchSuggestions: {},
    }

    vi.spyOn(orderIntakeApi, 'listIntakeSessions').mockResolvedValue({
      sessions: [
        {
          id: initialSession.id,
          label: initialSession.label,
          status: initialSession.status,
          mode: initialSession.mode,
          enrichExistingEnabled: initialSession.enrichExistingEnabled,
          lineCount: 0,
          totalUnits: 0,
          createdAt: now,
          updatedAt: now,
        },
      ],
    })
    vi.spyOn(orderIntakeApi, 'getIntakeSession').mockResolvedValue(initialSession)
    installFakeEventSource()
    vi.spyOn(orderIntakeApi, 'uploadSupplierInvoice').mockRejectedValue({
      response: {
        data: {
          error: {
            code: 'AI_PROVIDER_REQUIRED',
            message:
              'La extracción de Factura de Proveedor en PDF o imagen requiere un proveedor de IA configurado (LLM_PROVIDER).',
          },
        },
      },
    })
    vi.spyOn(settingsApi, 'getAlegraStatus').mockResolvedValue({
      connected: true,
      configured: true,
      companyName: 'Droguería y Papelería San Miguel',
      companyId: '1001',
      error: null,
      searchProvider: 'none',
      searchConfigured: false,
      llmProvider: 'none',
      llmConfigured: false,
      llmModels: null,
    })

    vi.spyOn(settingsApi, 'getOperationalSettings').mockResolvedValue({
      defaultWarehouseId: '1',
      defaultPriceListId: '1',
      taxZeroId: '1',
      taxFiveId: '2',
      taxNineteenId: '3',
      metadataSimilarityThreshold: 0.45,
      updatedAt: now,
    })
    vi.spyOn(settingsApi, 'getAlegraCatalogs').mockResolvedValue({
      warehouses: [],
      priceLists: [],
      taxes: [],
    })

    const wrapper = mountOrderIntakeView()
    await flushPromises()

    await wrapper.get('[data-testid="open-final-review-btn"]').trigger('click')
    await flushPromises()

    const fileInput = wrapper.get('[data-testid="supplier-invoice-file-input"]')
    const pdfFile = new File(['%PDF'], 'factura.pdf', { type: 'application/pdf' })
    Object.defineProperty(fileInput.element, 'files', {
      value: [pdfFile],
      configurable: true,
    })
    await fileInput.trigger('change')
    await flushPromises()

    expect(wrapper.get('[data-testid="supplier-invoice-error-banner"]').text()).toContain(
      'proveedor de IA',
    )

    wrapper.unmount()
  })

  it('renders an explicit alert list when extra unbilled scanned lines exist (unmatched_scan)', async () => {
    const now = '2026-12-05T12:00:00.000Z'
    const billedLine = makeLine({
      id: 'line-billed',
      sessionId: 'sess-unmatched-scan',
      barcode: '7702057091001',
      scannedQuantity: 2,
      draftName: 'Producto Facturado',
    })
    const extraLine = makeLine({
      id: 'line-extra',
      sessionId: 'sess-unmatched-scan',
      barcode: '7702057091002',
      scannedQuantity: 3,
      draftName: 'Producto Extra Sin Facturar',
    })

    const invoice: SupplierInvoice = {
      id: 'inv-unmatched-scan',
      sessionId: 'sess-unmatched-scan',
      sourceType: 'xml',
      fileName: 'factura-extra.xml',
      supplierId: '800555999',
      supplierName: 'PROVEEDOR TEST SAS',
      invoiceNumber: 'FE-777',
      issueDate: '2026-12-05',
      lines: [
        {
          id: 'inv-line-billed',
          invoiceId: 'inv-unmatched-scan',
          lineNumber: '1',
          supplierSku: 'SKU-1',
          gtin: '7702057091001',
          description: 'Producto Facturado',
          invoicedQuantity: 2,
          unitCost: 5000,
          taxPercent: 0,
          matchedIntakeLineId: 'line-billed',
          matchType: 'exact',
          proratedUnitCost: 5000,
          appliedUnitsPerPack: 1,
          reconciliationStatus: 'matched',
          scannedComparableQuantity: 2,
          quantityDifference: 0,
        },
      ],
      reconciliation: {
        totalInvoiceLines: 1,
        matchedCount: 1,
        discrepancyCount: 1,
        unmatchedInvoiceLinesCount: 0,
        unmatchedScannedLinesCount: 1,
        unmatchedScannedLines: [
          {
            intakeLineId: 'line-extra',
            barcode: '7702057091002',
            name: 'Producto Extra Sin Facturar',
            scannedQuantity: 3,
          },
        ],
        hasDiscrepancies: true,
      },
      createdAt: now,
      updatedAt: now,
    }

    const session: IntakeSessionDetail = {
      id: 'sess-unmatched-scan',
      label: 'Pedido con Sobrante Sin Factura',
      status: 'open',
      mode: 'auto',
      enrichExistingEnabled: false,
      lineCount: 2,
      totalUnits: 5,
      createdAt: now,
      updatedAt: now,
      lines: [billedLine, extraLine],
      syncBatches: [],
      supplierInvoice: invoice,
      invoiceMatchSuggestions: {},
    }

    setupLayer1Mocks(session, {
      invoice,
      updatedLines: [billedLine, extraLine],
      suggestions: {},
    })

    const wrapper = mountOrderIntakeView()
    await flushPromises()

    await wrapper.get('[data-testid="open-final-review-btn"]').trigger('click')
    await flushPromises()

    const alertList = wrapper.find('[data-testid="unmatched-scanned-lines-alert"]')
    expect(alertList.exists()).toBe(true)
    expect(alertList.text()).toContain('7702057091002')
    expect(alertList.text()).toContain('Producto Extra Sin Facturar')
    expect(alertList.text()).toContain('3')

    wrapper.unmount()
  })
})
