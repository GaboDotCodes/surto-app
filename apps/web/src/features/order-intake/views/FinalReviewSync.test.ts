import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ExecuteSyncBatchInput,
  IntakeLine,
  IntakeSessionDetail,
  IntakeSessionSummary,
  OrderIntakeSseEvent,
  RetrySyncBatchInput,
  SyncBatch,
  UpdateIntakeLineInput,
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

function setupLayer1Mocks(session: IntakeSessionDetail) {
  let currentSession = structuredClone(session)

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
  const eventSource = installFakeEventSource()

  const updateLineSpy = vi
    .spyOn(orderIntakeApi, 'updateIntakeLine')
    .mockImplementation(async (_sessionId: string, lineId: string, input: UpdateIntakeLineInput) => {
      const line = currentSession.lines.find((l) => l.id === lineId)
      if (!line) throw new Error('Line not found')
      Object.assign(line, input, { updatedAt: new Date().toISOString() })
      return structuredClone(line)
    })

  const executeSyncSpy = vi
    .spyOn(orderIntakeApi, 'executeSyncBatch')
    .mockImplementation(async (sessionId: string, _input?: ExecuteSyncBatchInput) => {
      const batch: SyncBatch = {
        id: 'batch-1',
        sessionId,
        status: 'completed',
        alegraAdjustmentId: 'adj-901',
        summary: {
          createdCount: 1,
          updatedCount: 0,
          adjustedCount: 1,
          failedCount: 0,
          ambiguousCount: 0,
          totalItems: 2,
        },
        items: [],
        createdAt: '2026-12-05T12:10:00.000Z',
        updatedAt: '2026-12-05T12:10:02.000Z',
      }
      currentSession = {
        ...currentSession,
        syncBatches: [batch, ...currentSession.syncBatches],
      }
      return structuredClone(batch)
    })

  const retrySyncSpy = vi
    .spyOn(orderIntakeApi, 'retrySyncBatch')
    .mockImplementation(async (sessionId: string, batchId: string, _input?: RetrySyncBatchInput) => {
      const batch: SyncBatch = {
        id: batchId,
        sessionId,
        status: 'completed',
        alegraAdjustmentId: 'adj-902',
        summary: {
          createdCount: 0,
          updatedCount: 0,
          adjustedCount: 1,
          failedCount: 0,
          ambiguousCount: 0,
          totalItems: 1,
        },
        items: [],
        createdAt: '2026-12-05T12:10:00.000Z',
        updatedAt: '2026-12-05T12:12:00.000Z',
      }
      currentSession = {
        ...currentSession,
        syncBatches: currentSession.syncBatches.map((b) => (b.id === batchId ? batch : b)),
      }
      return structuredClone(batch)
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
    taxZeroId: 'tax-0',
    taxFiveId: 'tax-5',
    taxNineteenId: 'tax-19',
    metadataSimilarityThreshold: 0.45,
    updatedAt: '2026-12-05T10:00:00.000Z',
  })

  vi.spyOn(settingsApi, 'getAlegraCatalogs').mockResolvedValue({
    warehouses: [{ id: '1', name: 'Bodega Principal', status: 'active' }],
    priceLists: [{ id: '1', name: 'General', status: 'active', type: 'amount', percentage: null }],
    taxes: [
      { id: 'tax-0', name: 'Exento (0%)', percentage: 0, type: 'IVA', status: 'active' },
      { id: 'tax-5', name: 'IVA 5%', percentage: 5, type: 'IVA', status: 'active' },
      { id: 'tax-19', name: 'IVA 19%', percentage: 19, type: 'IVA', status: 'active' },
    ],
  })

  const retryLookupSpy = vi
    .spyOn(orderIntakeApi, 'retryIntakeLineLookup')
    .mockImplementation(async (_sessionId: string, lineId: string) => {
      const line = currentSession.lines.find((l) => l.id === lineId)
      if (!line) throw new Error('Line not found')
      line.alegraLookupStatus = 'pending'
      line.alegraLookupError = null
      line.updatedAt = new Date().toISOString()
      return structuredClone(line)
    })

  return {
    updateLineSpy,
    executeSyncSpy,
    retrySyncSpy,
    retryLookupSpy,
    emitSse: (event: OrderIntakeSseEvent) => eventSource.emitEvent(currentSession.id, event),
    getSession: () => currentSession,
  }
}

function mountView() {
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

describe('Seam 2 — Revisión Final y Lote de Sincronización (Vue 3 4-Layer)', () => {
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
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('groups Borradores de Producto, Productos de Alegra with pending deltas, and errors; shows unitCost=0 soft warning; supports 1-click tax selection and partial/full sync', async () => {
    const session: IntakeSessionDetail = {
      id: 'session-review',
      label: 'Pedido Revisión Final',
      status: 'open',
      mode: 'auto',
      enrichExistingEnabled: false,
      lineCount: 3,
      totalUnits: 9,
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:05:00.000Z',
      lines: [
        makeLine({
          id: 'line-draft-zero',
          sessionId: 'session-review',
          barcode: '7701111000001',
          origin: 'local_draft',
          scannedQuantity: 3,
          draftName: 'Ibuprofeno 400mg',
          draftSalePrice: 9500,
          draftUnitCost: 0,
        }),
        makeLine({
          id: 'line-existing-delta',
          sessionId: 'session-review',
          barcode: '7702222000002',
          origin: 'alegra_existing',
          alegraItemId: '202',
          alegraLookupStatus: 'ready',
          scannedQuantity: 5,
          syncedQuantity: 2,
          draftUnitCost: 4800,
          alegraSnapshot: {
            name: 'Acetaminofén 500mg',
            description: 'Analgésico',
            price: [{ idPriceList: '1', name: 'General', price: 8500 }],
            unitCost: 4800,
            taxes: [{ id: 'tax-19', name: 'IVA 19%', percentage: 19 }],
            status: 'active',
            warehouses: [],
            availableQuantity: 10,
          },
        }),
        makeLine({
          id: 'line-error',
          sessionId: 'session-review',
          barcode: '7703333000003',
          origin: 'local_draft',
          scannedQuantity: 1,
          draftName: 'Alcohol 350ml',
          draftSalePrice: 4500,
          draftUnitCost: 2200,
          syncStatus: 'error',
          syncError: 'Error temporal en Alegra',
        }),
      ],
      syncBatches: [],
      supplierInvoice: null,
      invoiceMatchSuggestions: {},
    }

    const mocks = setupLayer1Mocks(session)
    const wrapper = mountView()
    await flushPromises()

    // Open Revisión Final tab
    await wrapper.find('[data-testid="open-final-review-btn"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="final-review-panel"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="final-review-drafts"]').text()).toContain('Ibuprofeno 400mg')
    expect(wrapper.find('[data-testid="final-review-existing"]').text()).toContain(
      'Acetaminofén 500mg',
    )
    expect(wrapper.find('[data-testid="final-review-existing"]').text()).toContain('+3')
    expect(wrapper.find('[data-testid="final-review-errors"]').text()).toContain(
      'Error temporal en Alegra',
    )

    // Soft warning shown for draft with unitCost === 0
    expect(wrapper.find('[data-testid="zero-cost-warning-line-draft-zero"]').exists()).toBe(true)

    // 1-click tax selection using configured Alegra tax IDs (IVA 19% -> tax-19)
    await wrapper.find('[data-testid="tax-btn-line-draft-zero-tax-19"]').trigger('click')
    await flushPromises()
    expect(mocks.updateLineSpy).toHaveBeenCalledWith('session-review', 'line-draft-zero', {
      draftTaxId: 'tax-19',
      taxSource: 'manual',
    })

    // Partial sync: select ONLY line-draft-zero checkbox and execute Lote de Sincronización
    await wrapper.find('[data-testid="sync-select-line-draft-zero"]').setValue(true)
    await wrapper.find('[data-testid="execute-sync-batch-btn"]').trigger('click')
    await flushPromises()

    expect(mocks.executeSyncSpy).toHaveBeenCalledWith('session-review', {
      lineIds: ['line-draft-zero'],
      confirmReactivateLineIds: [],
    })
    expect(wrapper.text()).toContain('adj-901')

    wrapper.unmount()
  })

  it('requires explicit reactivation confirmation UI for inactive Producto de Alegra and explicit confirmation before retrying ambiguous inventory adjustment', async () => {
    const ambiguousBatch: SyncBatch = {
      id: 'batch-ambig',
      sessionId: 'session-guards',
      status: 'ambiguous_timeout',
      alegraAdjustmentId: null,
      summary: {
        createdCount: 0,
        updatedCount: 0,
        adjustedCount: 0,
        failedCount: 0,
        ambiguousCount: 1,
        totalItems: 1,
      },
      items: [
        {
          id: 'item-1',
          batchId: 'batch-ambig',
          lineId: 'line-inactive',
          barcode: '7704444000004',
          action: 'adjust_inventory',
          status: 'ambiguous_timeout',
          alegraItemId: '303',
          quantityDelta: 4,
          unitCost: 6000,
          errorMessage: 'Timeout ambiguo en ajuste de inventario',
          createdAt: '2026-12-05T12:05:00.000Z',
          updatedAt: '2026-12-05T12:05:05.000Z',
        },
      ],
      createdAt: '2026-12-05T12:05:00.000Z',
      updatedAt: '2026-12-05T12:05:05.000Z',
    }

    const session: IntakeSessionDetail = {
      id: 'session-guards',
      label: 'Inactivo y Timeout',
      status: 'open',
      mode: 'auto',
      enrichExistingEnabled: false,
      lineCount: 1,
      totalUnits: 4,
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:05:05.000Z',
      lines: [
        makeLine({
          id: 'line-inactive',
          sessionId: 'session-guards',
          barcode: '7704444000004',
          origin: 'alegra_existing',
          alegraItemId: '303',
          alegraLookupStatus: 'ready',
          scannedQuantity: 4,
          syncedQuantity: 0,
          draftName: 'Vitamina C Reactivada',
          draftSalePrice: 12500,
          draftUnitCost: 6000,
          approvedChanges: true,
          syncStatus: 'error',
          syncError: 'Timeout ambiguo en ajuste de inventario',
          alegraSnapshot: {
            name: 'Vitamina C Vieja',
            description: null,
            price: [{ idPriceList: '1', name: 'General', price: 11000 }],
            unitCost: 6000,
            taxes: [],
            status: 'inactive',
            warehouses: [],
            availableQuantity: 0,
          },
        }),
      ],
      syncBatches: [ambiguousBatch],
      supplierInvoice: null,
      invoiceMatchSuggestions: {},
    }

    const mocks = setupLayer1Mocks(session)
    const wrapper = mountView()
    await flushPromises()

    await wrapper.find('[data-testid="open-final-review-btn"]').trigger('click')
    await flushPromises()

    // Inactive item with approvedChanges displays explicit reactivation checkbox
    const reactivateCheckbox = wrapper.find('[data-testid="confirm-reactivate-line-inactive"]')
    expect(reactivateCheckbox.exists()).toBe(true)
    await reactivateCheckbox.setValue(true)

    // Execute full sync passes confirmReactivateLineIds: ['line-inactive']
    await wrapper.find('[data-testid="execute-sync-batch-btn"]').trigger('click')
    await flushPromises()

    expect(mocks.executeSyncSpy).toHaveBeenCalledWith('session-guards', {
      confirmReactivateLineIds: ['line-inactive'],
    })

    // Ambiguous adjustment batch displays warning + confirmation checkbox; retry button disabled until confirmed
    const retryBtn = wrapper.find('[data-testid="retry-batch-batch-ambig"]')
    expect((retryBtn.element as HTMLButtonElement).disabled).toBe(true)

    await wrapper.find('[data-testid="confirm-ambiguous-retry-batch-ambig"]').setValue(true)
    expect((retryBtn.element as HTMLButtonElement).disabled).toBe(false)

    await retryBtn.trigger('click')
    await flushPromises()

    expect(mocks.retrySyncSpy).toHaveBeenCalledWith('session-guards', 'batch-ambig', {
      confirmAmbiguousAdjustmentRetry: true,
      confirmReactivateLineIds: ['line-inactive'],
    })

    wrapper.unmount()
  })

  it('allows quick inline edits in Revisión Final that clear unitCost=0 warning and renders live sync_progress SSE events', async () => {
    const session: IntakeSessionDetail = {
      id: 'session-inline',
      label: 'Edición Inline Revisión Final',
      status: 'open',
      mode: 'assisted',
      enrichExistingEnabled: false,
      lineCount: 1,
      totalUnits: 2,
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:00:00.000Z',
      lines: [
        makeLine({
          id: 'line-edit',
          sessionId: 'session-inline',
          barcode: '7705555000005',
          origin: 'local_draft',
          scannedQuantity: 2,
          draftName: null,
          draftSalePrice: null,
          draftUnitCost: 0,
        }),
      ],
      syncBatches: [],
      supplierInvoice: null,
      invoiceMatchSuggestions: {},
    }

    const mocks = setupLayer1Mocks(session)
    const wrapper = mountView()
    await flushPromises()

    await wrapper.find('[data-testid="open-final-review-btn"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="zero-cost-warning-line-edit"]').exists()).toBe(true)

    await wrapper.find('[data-testid="review-name-line-edit"]').setValue('Jarabe Tos 120ml')
    await wrapper.find('[data-testid="review-sale-price-line-edit"]').setValue('14500')
    await wrapper.find('[data-testid="review-unit-cost-line-edit"]').setValue('8200')
    await wrapper.find('[data-testid="save-review-line-line-edit"]').trigger('click')
    await flushPromises()

    expect(mocks.updateLineSpy).toHaveBeenCalledWith('session-inline', 'line-edit', {
      draftName: 'Jarabe Tos 120ml',
      draftDescription: null,
      draftSalePrice: 14500,
      draftUnitCost: 8200,
    })
    expect(wrapper.find('[data-testid="zero-cost-warning-line-edit"]').exists()).toBe(false)

    // Live sync_progress SSE event updates progress banner
    mocks.emitSse({
      type: 'sync_progress',
      sessionId: 'session-inline',
      batchId: 'batch-live',
      status: 'in_progress',
      completedCount: 1,
      totalCount: 3,
      message: 'Creando Borrador de Producto...',
      timestamp: '2026-12-05T12:05:00.000Z',
    })
    await flushPromises()

    expect(wrapper.find('[data-testid="sync-progress-banner"]').text()).toContain('1/3')
    expect(wrapper.find('[data-testid="sync-progress-banner"]').text()).toContain(
      'Creando Borrador de Producto...',
    )

    wrapper.unmount()
  })

  it('classifies errored Alegra lookups ONLY under Errores y Reintentos with 1-click retry, highlights unconfirmed AI IVA drafts, and allows editing unitCost on existing Productos de Alegra', async () => {
    const erroredLookupLine = makeLine({
      id: 'line-lookup-err',
      sessionId: 'session-review-fixes',
      barcode: '7709999000111',
      origin: 'local_draft',
      alegraLookupStatus: 'error',
      alegraLookupError: 'Alegra temporalmente no disponible (503)',
      draftName: 'Producto Fallido',
      draftSalePrice: 12000,
    })

    const unconfirmedAiDraft = makeLine({
      id: 'line-ai-iva',
      sessionId: 'session-review-fixes',
      barcode: '7709999000222',
      origin: 'local_draft',
      alegraLookupStatus: 'no_match',
      draftName: 'Vitamina C 500mg',
      draftSalePrice: 14500,
      draftUnitCost: 8500,
      draftTaxId: '1',
      taxSource: 'ai_suggested',
      aiTaxSuggestion: {
        taxPercent: 0,
        alegraTaxId: '1',
        rationale: 'Medicamento excluido de IVA',
        confidence: 'high',
        modelUsed: 'gemini-2.5-flash',
        confirmed: false,
      },
    })

    const existingProduct = makeLine({
      id: 'line-existing-cost',
      sessionId: 'session-review-fixes',
      barcode: '7709999000333',
      origin: 'alegra_existing',
      alegraItemId: '991',
      alegraLookupStatus: 'ready',
      scannedQuantity: 6,
      syncedQuantity: 0,
      draftUnitCost: null,
      alegraSnapshot: {
        name: 'Alcohol Antiséptico 350ml',
        description: null,
        price: [{ idPriceList: '1', name: 'General', price: 6500 }],
        unitCost: 3400,
        taxes: [{ id: '1', name: 'Exento (0%)', percentage: 0 }],
        status: 'active',
        warehouses: [],
        availableQuantity: 4,
      },
    })

    const session: IntakeSessionDetail = {
      id: 'session-review-fixes',
      label: 'Revisión Fixes',
      status: 'open',
      mode: 'auto',
      enrichExistingEnabled: false,
      lineCount: 3,
      totalUnits: 8,
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:00:00.000Z',
      lines: [erroredLookupLine, unconfirmedAiDraft, existingProduct],
      syncBatches: [],
      supplierInvoice: null,
      invoiceMatchSuggestions: {},
    }

    const mocks = setupLayer1Mocks(session)
    const wrapper = mountView()
    await flushPromises()

    await wrapper.find('[data-testid="open-final-review-btn"]').trigger('click')
    await flushPromises()

    // #9 UI: errored lookup is NOT in Borradores de Producto; it IS in Errores y Reintentos with 1-click retry
    expect(wrapper.find('[data-testid="draft-review-card-line-lookup-err"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="final-review-errors"]').text()).toContain('7709999000111')
    const retryBtn = wrapper.find('[data-testid="retry-alegra-lookup-line-lookup-err"]')
    expect(retryBtn.exists()).toBe(true)
    expect(retryBtn.text()).toContain('Reintentar consulta Alegra')
    await retryBtn.trigger('click')
    await flushPromises()
    expect(mocks.retryLookupSpy).toHaveBeenCalledWith('session-review-fixes', 'line-lookup-err')

    // #10 UI: unconfirmed AI IVA draft clearly highlighted with badge + 1-click Confirmar IVA button
    expect(wrapper.find('[data-testid="unconfirmed-ai-tax-badge-line-ai-iva"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="confirm-ai-tax-btn-line-ai-iva"]').exists()).toBe(true)

    // #11: existing Producto de Alegra has editable unitCost defaulting to alegraSnapshot.unitCost (3400)
    const existingCostInput = wrapper.find('[data-testid="existing-unit-cost-line-existing-cost"]')
    expect(existingCostInput.exists()).toBe(true)
    expect((existingCostInput.element as HTMLInputElement).value).toBe('3400')

    await existingCostInput.setValue('3950')
    await existingCostInput.trigger('change')
    await flushPromises()

    expect(mocks.updateLineSpy).toHaveBeenCalledWith('session-review-fixes', 'line-existing-cost', {
      draftUnitCost: 3950,
    })

    wrapper.unmount()
  })
})
