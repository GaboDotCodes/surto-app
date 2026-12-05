import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  IntakeLine,
  IntakeSessionDetail,
  IntakeSessionSummary,
  OrderIntakeSseEvent,
  UpdateIntakeLineInput,
  UpdateIntakeSessionInput,
  WebSuggestion,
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
    webEnrichStatus: 'idle',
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
    syncStatus: 'pending',
    syncError: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  }
}

function makeSuggestion(
  overrides: Partial<WebSuggestion> & Pick<WebSuggestion, 'barcode' | 'title'>,
): WebSuggestion {
  return {
    presentation: null,
    description: null,
    imageUrl: 'https://cdn.farmatodo.com.co/producto.jpg',
    averagePriceCop: 10200,
    minPriceCop: 9500,
    maxPriceCop: 10900,
    sourceCount: 3,
    sources: [
      { store: 'Farmatodo', priceCop: 9500, url: 'https://farmatodo.com.co/item' },
      { store: 'Cruz Verde', priceCop: 10200, url: 'https://cruzverde.com.co/item' },
      { store: 'La Rebaja', priceCop: 10900, url: 'https://larebajavirtual.com/item' },
    ],
    provider: 'serper',
    detectedPackHint: null,
    fetchedAt: '2026-12-05T12:05:00.000Z',
    ...overrides,
  }
}

function setupLayer1Mocks(initialSession: IntakeSessionDetail) {
  let currentSession = structuredClone(initialSession)
  let sseHandler: ((event: OrderIntakeSseEvent) => void) | null = null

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

  const getSessionSpy = vi
    .spyOn(orderIntakeApi, 'getIntakeSession')
    .mockImplementation(async () => structuredClone(currentSession))

  const updateSessionSpy = vi
    .spyOn(orderIntakeApi, 'updateIntakeSession')
    .mockImplementation(async (_sessionId: string, input: UpdateIntakeSessionInput) => {
      if (input.enrichExistingEnabled !== undefined) {
        currentSession.enrichExistingEnabled = input.enrichExistingEnabled
      }
      if (input.mode !== undefined) {
        currentSession.mode = input.mode
      }
      if (input.status !== undefined) {
        currentSession.status = input.status
      }
      currentSession.updatedAt = new Date().toISOString()
      return toSummary(currentSession)
    })

  const updateLineSpy = vi
    .spyOn(orderIntakeApi, 'updateIntakeLine')
    .mockImplementation(async (_sessionId: string, lineId: string, input: UpdateIntakeLineInput) => {
      const line = currentSession.lines.find((l) => l.id === lineId)
      if (!line) throw new Error('Line not found')
      Object.assign(line, input, { updatedAt: new Date().toISOString() })
      return structuredClone(line)
    })

  const triggerEnrichSpy = vi
    .spyOn(orderIntakeApi, 'triggerLineWebEnrich')
    .mockImplementation(async (_sessionId: string, lineId: string) => {
      const line = currentSession.lines.find((l) => l.id === lineId)
      if (!line) throw new Error('Line not found')
      line.webEnrichStatus = 'pending'
      line.updatedAt = new Date().toISOString()
      return structuredClone(line)
    })

  vi.spyOn(orderIntakeApi, 'subscribeToSessionEvents').mockImplementation((_sessionId, handlers) => {
    sseHandler = handlers.onEvent
    handlers.onStatusChange?.('connected')
    return () => {
      sseHandler = null
    }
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
    taxFiveId: null,
    taxNineteenId: '3',
    metadataSimilarityThreshold: 0.45,
    updatedAt: null,
  })

  vi.spyOn(settingsApi, 'getAlegraCatalogs').mockResolvedValue({
    warehouses: [{ id: '1', name: 'Principal', status: 'active' }],
    priceLists: [{ id: '1', name: 'General', status: 'active', type: 'amount', percentage: null }],
    taxes: [
      { id: '1', name: 'Exento (0%)', percentage: 0, type: 'IVA', status: 'active' },
      { id: '3', name: 'IVA 19%', percentage: 19, type: 'IVA', status: 'active' },
    ],
  })

  const emitSseEvent = (event: OrderIntakeSseEvent) => {
    if (!sseHandler) throw new Error('No active SSE listener')
    if (event.type === 'line_updated') {
      currentSession = {
        ...currentSession,
        lines: currentSession.lines.map((line) =>
          line.id === event.line.id ? structuredClone(event.line) : line,
        ),
      }
    }
    sseHandler(event)
  }

  return {
    getSessionSpy,
    updateSessionSpy,
    updateLineSpy,
    triggerEnrichSpy,
    emitSseEvent,
    getSession: () => currentSession,
  }
}

function mountOrderIntakeView() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })

  return mount(OrderIntakeView, {
    attachTo: document.body,
    global: {
      plugins: [[VueQueryPlugin, { queryClient }]],
    },
  })
}

describe('Seam 2 — Web Enrichment UI, Existing Toggle, Price Comparison & Metadata Divergence', () => {
  beforeEach(() => {
    const store = new Map<string, string>()
    Object.defineProperty(window, 'localStorage', {
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => store.set(key, value),
        removeItem: (key: string) => store.delete(key),
        clear: () => store.clear(),
      },
      configurable: true,
      writable: true,
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('toggles enrichExistingEnabled live, triggers manual "Verificar en internet", updates via SSE without refetch, compares Alegra vs Mercado COP prices with 1-click apply, and hides metadata warning when titles match', async () => {
    const existingLine = makeLine({
      id: 'line-existing-ok',
      sessionId: 'session-web-1',
      barcode: '7702057011111',
      origin: 'alegra_existing',
      alegraItemId: 'alegra-1',
      alegraLookupStatus: 'ready',
      webEnrichStatus: 'idle',
      scannedQuantity: 3,
      alegraSnapshot: {
        name: 'Acetaminofén 500mg Caja x 10',
        description: 'Analgésico OTC',
        price: [{ idPriceList: '1', name: 'General', price: 8500 }],
        unitCost: 5200,
        taxes: [{ id: '1', name: 'Exento (0%)', percentage: 0 }],
        status: 'active',
        warehouses: [],
      },
    })

    const session: IntakeSessionDetail = {
      id: 'session-web-1',
      label: 'Enriquecimiento Web',
      status: 'open',
      mode: 'assisted',
      enrichExistingEnabled: false,
      lineCount: 1,
      totalUnits: 3,
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:00:00.000Z',
      lines: [existingLine],
      syncBatches: [],
      supplierInvoice: null,
      invoiceMatchSuggestions: {},
    }

    const mocks = setupLayer1Mocks(session)
    const wrapper = mountOrderIntakeView()
    await flushPromises()

    // 1. Live toggle for existing Alegra items
    const toggle = wrapper.find('[data-testid="toggle-enrich-existing"]')
    expect(toggle.exists()).toBe(true)
    expect((toggle.element as HTMLInputElement).checked).toBe(false)
    await toggle.setValue(true)
    await flushPromises()
    expect(mocks.updateSessionSpy).toHaveBeenCalledWith('session-web-1', {
      enrichExistingEnabled: true,
    })

    // 2. Manual "Verificar en internet" button triggers Layer 1 POST /enrich
    const verifyBtn = wrapper.find('[data-testid="verify-web-btn-line-existing-ok"]')
    expect(verifyBtn.exists()).toBe(true)
    expect(verifyBtn.text()).toContain('Verificar en internet')

    const getCallsBeforeSse = mocks.getSessionSpy.mock.calls.length
    await verifyBtn.trigger('click')
    await flushPromises()

    expect(mocks.triggerEnrichSpy).toHaveBeenCalledWith('session-web-1', 'line-existing-ok')
    expect(wrapper.text()).toContain('Consultando Sugerencia Web')

    // 3. Live SSE line_updated arrives with matching WebSuggestion (hasMetadataWarning: false)
    const suggestion = makeSuggestion({
      barcode: '7702057011111',
      title: 'Acetaminofén 500mg Caja x 10 Tabletas',
      imageUrl: 'https://cdn.farmatodo.com.co/acetaminofen.jpg',
      averagePriceCop: 10200,
      minPriceCop: 9500,
      maxPriceCop: 10900,
      sourceCount: 3,
    })

    mocks.emitSseEvent({
      type: 'line_updated',
      sessionId: 'session-web-1',
      line: {
        ...existingLine,
        webEnrichStatus: 'ready',
        webSuggestion: suggestion,
        webSuggestionJson: JSON.stringify(suggestion),
        hasMetadataWarning: false,
        updatedAt: '2026-12-05T12:05:00.000Z',
      },
      timestamp: '2026-12-05T12:05:00.000Z',
    })
    await flushPromises()

    // Updated live via SSE without full session refetch
    expect(mocks.getSessionSpy.mock.calls.length).toBe(getCallsBeforeSse)

    // Preview photo rendered inside Surto
    const img = wrapper.find('[data-testid="web-suggestion-image-line-existing-ok"]')
    expect(img.exists()).toBe(true)
    expect(img.attributes('src')).toBe('https://cdn.farmatodo.com.co/acetaminofen.jpg')

    // Alegra vs Mercado comparison with % diff (+20% from 8500 -> 10200) and source count
    expect(wrapper.text()).toContain('8.500')
    expect(wrapper.text()).toContain('10.200')
    expect(wrapper.text()).toContain('+20%')
    expect(wrapper.text()).toContain('3 fuentes')

    // NO metadata divergence warning because hasMetadataWarning === false
    expect(wrapper.find('[data-testid="metadata-warning-line-existing-ok"]').exists()).toBe(false)

    // 4. 1-click "Aplicar precio sugerido" updates draftSalePrice & sets approvedChanges: true
    const applyPriceBtn = wrapper.find('[data-testid="apply-suggested-price-line-existing-ok"]')
    expect(applyPriceBtn.exists()).toBe(true)
    await applyPriceBtn.trigger('click')
    await flushPromises()

    expect(mocks.updateLineSpy).toHaveBeenCalledWith('session-web-1', 'line-existing-ok', {
      draftSalePrice: 10200,
      approvedChanges: true,
    })

    wrapper.unmount()
  })

  it('shows metadata divergence alert ONLY when hasMetadataWarning is true (with 1-click apply metadata) and displays draft WebSuggestion preview & no_match state in Revisión Final', async () => {
    const divergentExisting = makeLine({
      id: 'line-divergent',
      sessionId: 'session-web-2',
      barcode: '7702057022222',
      origin: 'alegra_existing',
      alegraItemId: 'alegra-2',
      alegraLookupStatus: 'ready',
      webEnrichStatus: 'ready',
      scannedQuantity: 2,
      hasMetadataWarning: true,
      alegraSnapshot: {
        name: 'Producto sin nombre',
        description: null,
        price: [{ idPriceList: '1', name: 'General', price: 10000 }],
        unitCost: 6000,
        taxes: [{ id: '3', name: 'IVA 19%', percentage: 19 }],
        status: 'active',
        warehouses: [],
      },
      webSuggestion: makeSuggestion({
        barcode: '7702057022222',
        title: 'Ibuprofeno 400mg Caja x 10 Cápsulas',
        presentation: 'Caja x 10 Cápsulas',
        description: 'Antiinflamatorio analgésico',
        averagePriceCop: 11000,
        minPriceCop: 10500,
        maxPriceCop: 11500,
        sourceCount: 2,
      }),
    })

    const enrichedDraft = makeLine({
      id: 'line-draft-web',
      sessionId: 'session-web-2',
      barcode: '7709999000001',
      origin: 'local_draft',
      alegraLookupStatus: 'no_match',
      webEnrichStatus: 'ready',
      scannedQuantity: 1,
      draftName: 'Dolex Gripa Caja x 10 Sobres',
      draftPresentation: 'Caja x 10 Sobres',
      draftSalePrice: 14500,
      webSuggestion: makeSuggestion({
        barcode: '7709999000001',
        title: 'Dolex Gripa Caja x 10 Sobres',
        presentation: 'Caja x 10 Sobres',
        imageUrl: 'https://cdn.farmatodo.com.co/dolex.jpg',
        averagePriceCop: 14500,
        minPriceCop: 13800,
        maxPriceCop: 15200,
        sourceCount: 4,
        detectedPackHint: {
          isPack: true,
          suggestedUnitsPerPack: 10,
          matchedPhrase: 'Caja x 10 Sobres',
          rawTitle: 'Dolex Gripa Caja x 10 Sobres',
        },
      }),
      detectedPackHint: {
        isPack: true,
        suggestedUnitsPerPack: 10,
        matchedPhrase: 'Caja x 10 Sobres',
        rawTitle: 'Dolex Gripa Caja x 10 Sobres',
      },
    })

    const noMatchDraft = makeLine({
      id: 'line-draft-nomatch',
      sessionId: 'session-web-2',
      barcode: '7700000999999',
      origin: 'local_draft',
      alegraLookupStatus: 'no_match',
      webEnrichStatus: 'no_match',
      scannedQuantity: 1,
    })

    const session: IntakeSessionDetail = {
      id: 'session-web-2',
      label: 'Revisión Web y Divergencias',
      status: 'open',
      mode: 'assisted',
      enrichExistingEnabled: true,
      lineCount: 3,
      totalUnits: 4,
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:00:00.000Z',
      lines: [divergentExisting, enrichedDraft, noMatchDraft],
      syncBatches: [],
      supplierInvoice: null,
      invoiceMatchSuggestions: {},
    }

    const mocks = setupLayer1Mocks(session)
    const wrapper = mountOrderIntakeView()
    await flushPromises()

    // Metadata warning is visible for divergent existing product
    const warningBox = wrapper.find('[data-testid="metadata-warning-line-divergent"]')
    expect(warningBox.exists()).toBe(true)
    expect(warningBox.text()).toContain('Ibuprofeno 400mg Caja x 10 Cápsulas')

    // 1-click apply metadata copies web title/presentation/description & approves changes
    await wrapper.find('[data-testid="apply-web-metadata-line-divergent"]').trigger('click')
    await flushPromises()

    expect(mocks.updateLineSpy).toHaveBeenCalledWith('session-web-2', 'line-divergent', {
      draftName: 'Ibuprofeno 400mg Caja x 10 Cápsulas',
      draftPresentation: 'Caja x 10 Cápsulas',
      draftDescription: 'Antiinflamatorio analgésico',
      approvedChanges: true,
    })

    // Open Revisión Final -> shows Alertas de divergencia, draft preview photo, Empaque Contenedor hint, and no_match state
    await wrapper.find('[data-testid="open-final-review-btn"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="final-review-metadata-warnings"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="final-review-metadata-warnings"]').text()).toContain(
      'Producto sin nombre',
    )

    const draftImg = wrapper.find('[data-testid="web-suggestion-image-line-draft-web"]')
    expect(draftImg.exists()).toBe(true)
    expect(draftImg.attributes('src')).toBe('https://cdn.farmatodo.com.co/dolex.jpg')
    expect(wrapper.text()).toContain('Empaque Contenedor')
    expect(wrapper.text()).toContain('Sin coincidencia en internet')

    wrapper.unmount()
  })
})
