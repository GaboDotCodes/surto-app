import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  AlegraStatusResponse,
  IntakeLine,
  IntakeSessionDetail,
  IntakeSessionSummary,
  SupplierInvoice,
  UpdateIntakeLineInput,
} from '@surto/shared'
import * as orderIntakeApi from '@/api/orderIntakeApi'
import * as settingsApi from '@/api/settingsApi'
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
    scannedQuantity: 2,
    syncedQuantity: 0,
    draftName: 'Dolex Gripa Antigripal',
    draftPresentation: 'Caja x 12 sobres',
    draftDescription: 'Analgésico antigripal',
    draftSalePrice: 18500,
    draftUnitCost: null,
    draftTaxId: '10',
    taxSource: 'ai_suggested',
    aiTaxSuggestion: {
      taxPercent: 0,
      alegraTaxId: '10',
      rationale: 'Medicamento de uso humano excluido de IVA según Art. 424 ET',
      confidence: 'high',
      modelUsed: 'gemini-2.5-flash',
      confirmed: false,
    },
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

function setupLayer1Mocks(options: {
  initialSession: IntakeSessionDetail
  statusResponse: AlegraStatusResponse
  uploadedPdfInvoice?: SupplierInvoice
}) {
  let currentSession = structuredClone(options.initialSession)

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

  vi.spyOn(orderIntakeApi, 'subscribeToSessionEvents').mockImplementation((_sessionId, handlers) => {
    handlers.onStatusChange?.('connected')
    return () => {
      handlers.onStatusChange?.('disconnected')
    }
  })

  const updateLineSpy = vi
    .spyOn(orderIntakeApi, 'updateIntakeLine')
    .mockImplementation(
      async (_sessionId: string, lineId: string, input: UpdateIntakeLineInput) => {
        const line = currentSession.lines.find((l) => l.id === lineId)!
        if (input.confirmAiTaxSuggestion && line.aiTaxSuggestion) {
          line.aiTaxSuggestion = {
            ...line.aiTaxSuggestion,
            confirmed: true,
          }
          line.taxSource = 'manual'
          line.draftTaxId = line.draftTaxId ?? line.aiTaxSuggestion.alegraTaxId
        } else if (input.draftTaxId !== undefined) {
          line.draftTaxId = input.draftTaxId
          line.taxSource = input.taxSource ?? (input.draftTaxId ? 'manual' : null)
        }
        return structuredClone(line)
      },
    )

  const uploadInvoiceSpy = vi
    .spyOn(orderIntakeApi, 'uploadSupplierInvoice')
    .mockImplementation(async (_sessionId: string, _file: File) => {
      const invoice = structuredClone(options.uploadedPdfInvoice!)
      currentSession = {
        ...currentSession,
        supplierInvoice: invoice,
      }
      return invoice
    })

  vi.spyOn(settingsApi, 'getAlegraStatus').mockResolvedValue(options.statusResponse)

  vi.spyOn(settingsApi, 'getOperationalSettings').mockResolvedValue({
    defaultWarehouseId: '1',
    defaultPriceListId: '1',
    taxZeroId: '10',
    taxFiveId: '20',
    taxNineteenId: '30',
    metadataSimilarityThreshold: 0.45,
    updatedAt: '2026-12-05T10:00:00.000Z',
  })

  vi.spyOn(settingsApi, 'getAlegraCatalogs').mockResolvedValue({
    warehouses: [{ id: '1', name: 'Bodega Principal', status: 'active' }],
    priceLists: [{ id: '1', name: 'General', status: 'active', type: 'amount', percentage: null }],
    taxes: [
      { id: '10', name: 'Exento (0%)', percentage: 0, type: 'IVA', status: 'active' },
      { id: '20', name: 'IVA 5%', percentage: 5, type: 'IVA', status: 'active' },
      { id: '30', name: 'IVA 19%', percentage: 19, type: 'IVA', status: 'active' },
    ],
  })

  return { updateLineSpy, uploadInvoiceSpy }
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

describe('Seam 2 — Asistencia IA Opcional en OrderIntakeView (Capa 3 + Capa 4 + provide/inject)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('when AI is disabled (llmConfigured: false), clearly informs that PDF/imagen requires AI while keeping XML/ZIP active', async () => {
    const draftLine = makeLine({
      id: 'line-no-ai',
      sessionId: 'sess-no-ai',
      barcode: '7702057010001',
      draftTaxId: null,
      taxSource: null,
      aiTaxSuggestion: null,
    })

    setupLayer1Mocks({
      initialSession: {
        id: 'sess-no-ai',
        label: 'Pedido Sin IA',
        status: 'open',
        mode: 'assisted',
        enrichExistingEnabled: false,
        lineCount: 1,
        totalUnits: 2,
        createdAt: '2026-12-05T12:00:00.000Z',
        updatedAt: '2026-12-05T12:00:00.000Z',
        lines: [draftLine],
        syncBatches: [],
        supplierInvoice: null,
        invoiceMatchSuggestions: {},
      },
      statusResponse: {
        connected: true,
        configured: true,
        companyName: 'Droguería y Papelería San Miguel',
        companyId: '1001',
        error: null,
        searchProvider: 'serper',
        searchConfigured: true,
        llmProvider: 'none',
        llmConfigured: false,
        llmModels: null,
      },
    })

    const wrapper = mountOrderIntakeView()
    await flushPromises()
    await flushPromises()

    await wrapper.find('[data-testid="open-final-review-btn"]').trigger('click')
    await flushPromises()
    await flushPromises()

    const fileInput = wrapper.find('[data-testid="supplier-invoice-file-input"]')
    expect(fileInput.attributes('accept')).toContain('.xml')
    expect(fileInput.attributes('accept')).toContain('.zip')
    expect(fileInput.attributes('accept')).not.toContain('.pdf')

    const notice = wrapper.find('[data-testid="invoice-ai-required-notice"]')
    expect(notice.exists()).toBe(true)
    expect(notice.text()).toContain('PDF o imagen')
    expect(notice.text()).toContain('XML/ZIP')
  })

  it('when AI is enabled (llmConfigured: true), shows "Sugerido por IA — confirmar" badge + rationale + 1-click confirmation, and allows uploading PDF invoices in Revisión Final', async () => {
    const aiDraftLine = makeLine({
      id: 'line-ai-1',
      sessionId: 'sess-ai',
      barcode: '7702057090100',
    })

    const uploadedPdfInvoice: SupplierInvoice = {
      id: 'inv-pdf-1',
      sessionId: 'sess-ai',
      sourceType: 'pdf',
      fileName: 'factura-coopidrogas.pdf',
      supplierId: '800197268',
      supplierName: 'COOPIDROGAS SAS',
      invoiceNumber: 'PDF-778',
      issueDate: '2026-12-05',
      lines: [
        {
          id: 'inv-line-pdf-1',
          invoiceId: 'inv-pdf-1',
          lineNumber: '1',
          supplierSku: 'COOP-10',
          gtin: '7702057090100',
          description: 'Dolex Gripa Antigripal Caja x 12',
          invoicedQuantity: 2,
          unitCost: 14500,
          taxPercent: 0,
          matchedIntakeLineId: 'line-ai-1',
          matchType: 'exact',
          proratedUnitCost: 14500,
          appliedUnitsPerPack: 1,
          reconciliationStatus: 'matched',
          scannedComparableQuantity: 2,
          quantityDifference: 0,
        },
      ],
      reconciliation: {
        totalInvoiceLines: 1,
        matchedCount: 1,
        discrepancyCount: 0,
        unmatchedInvoiceLinesCount: 0,
        hasDiscrepancies: false,
      },
      createdAt: '2026-12-05T12:05:00.000Z',
      updatedAt: '2026-12-05T12:05:00.000Z',
    }

    const { updateLineSpy, uploadInvoiceSpy } = setupLayer1Mocks({
      initialSession: {
        id: 'sess-ai',
        label: 'Pedido Con IA',
        status: 'open',
        mode: 'assisted',
        enrichExistingEnabled: false,
        lineCount: 1,
        totalUnits: 2,
        createdAt: '2026-12-05T12:00:00.000Z',
        updatedAt: '2026-12-05T12:00:00.000Z',
        lines: [aiDraftLine],
        syncBatches: [],
        supplierInvoice: null,
        invoiceMatchSuggestions: {},
      },
      statusResponse: {
        connected: true,
        configured: true,
        companyName: 'Droguería y Papelería San Miguel',
        companyId: '1001',
        error: null,
        searchProvider: 'serper',
        searchConfigured: true,
        llmProvider: 'gemini',
        llmConfigured: true,
        llmModels: {
          fast: 'gemini-2.5-flash-lite',
          reasoning: 'gemini-2.5-flash',
          vision: 'gemini-2.5-pro',
        },
      },
      uploadedPdfInvoice,
    })

    const wrapper = mountOrderIntakeView()
    await flushPromises()
    await flushPromises()

    // In Modo Asistido: badge & detail panel display AI tax suggestion pending confirmation
    expect(wrapper.text()).toContain('Sugerido por IA — confirmar')
    expect(wrapper.text()).toContain('Medicamento de uso humano excluido de IVA según Art. 424 ET')

    // Open Revisión Final
    await wrapper.find('[data-testid="open-final-review-btn"]').trigger('click')
    await flushPromises()
    await flushPromises()

    // SupplierInvoicePanel enables PDF/Image upload and displays updated label
    const panelText = wrapper.find('[data-testid="supplier-invoice-panel"]').text()
    expect(panelText).toContain('Adjuntar Factura de Proveedor (XML/ZIP DIAN o PDF/Imagen con IA)')
    const fileInput = wrapper.find('[data-testid="supplier-invoice-file-input"]')
    expect(fileInput.attributes('accept')).toContain('.pdf')
    expect(fileInput.attributes('accept')).toContain('.png')
    expect(fileInput.attributes('accept')).toContain('.jpg')
    expect(wrapper.find('[data-testid="invoice-ai-required-notice"]').exists()).toBe(false)

    // Draft card shows AI tax suggestion banner with 1-click "Confirmar IVA"
    const aiBanner = wrapper.find('[data-testid="ai-tax-suggestion-banner-line-ai-1"]')
    expect(aiBanner.exists()).toBe(true)
    expect(aiBanner.text()).toContain('Sugerido por IA — confirmar')
    expect(aiBanner.text()).toContain('IVA 0%')
    expect(aiBanner.text()).toContain('Art. 424 ET')

    // Click "Confirmar IVA" -> calls Layer 1 updateIntakeLine({ confirmAiTaxSuggestion: true })
    await wrapper.find('[data-testid="confirm-ai-tax-btn-line-ai-1"]').trigger('click')
    await flushPromises()
    await flushPromises()

    expect(updateLineSpy).toHaveBeenCalledWith('sess-ai', 'line-ai-1', {
      confirmAiTaxSuggestion: true,
    })
    expect(wrapper.find('[data-testid="ai-tax-suggestion-banner-line-ai-1"]').exists()).toBe(false)

    // Upload a PDF Factura de Proveedor via file input
    const pdfFile = new File(['%PDF-1.4 fake'], 'factura-coopidrogas.pdf', {
      type: 'application/pdf',
    })
    Object.defineProperty(fileInput.element, 'files', {
      value: [pdfFile],
      configurable: true,
    })
    await fileInput.trigger('change')
    await flushPromises()
    await flushPromises()

    expect(uploadInvoiceSpy).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('PDF-778')
    expect(wrapper.text()).toContain('COOPIDROGAS SAS')
  })
})
