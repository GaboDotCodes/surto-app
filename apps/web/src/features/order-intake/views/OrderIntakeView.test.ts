import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  CreateIntakeSessionInput,
  IntakeLine,
  IntakeSessionDetail,
  IntakeSessionSummary,
  OrderIntakeSseEvent,
  SseConnectionStatus,
  UpdateIntakeLineInput,
  UpdateIntakeSessionInput,
} from '@surto/shared'
import * as orderIntakeApi from '@/api/orderIntakeApi'
import * as settingsApi from '@/api/settingsApi'
import { installFakeEventSource } from '@/test-utils/fakeEventSource'
import OrderIntakeView from './OrderIntakeView.vue'

function makeLine(overrides: Partial<IntakeLine> & Pick<IntakeLine, 'id' | 'sessionId' | 'barcode'>): IntakeLine {
  const now = '2026-12-05T12:00:00.000Z'
  return {
    origin: 'local_draft',
    alegraItemId: null,
    alegraLookupStatus: 'idle',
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

function createFakeOrderIntakeBackend(
  initialSessions: IntakeSessionDetail[] = [],
  options: { defaultPriceListId?: string } = {},
) {
  const sessions = new Map<string, IntakeSessionDetail>()
  let seq = 1

  for (const session of initialSessions) {
    sessions.set(session.id, structuredClone(session))
  }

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
    defaultPriceListId: options.defaultPriceListId ?? '1',
    taxZeroId: '1',
    taxFiveId: '2',
    taxNineteenId: '3',
    metadataSimilarityThreshold: 0.45,
    updatedAt: '2026-12-05T12:00:00.000Z',
  })

  vi.spyOn(settingsApi, 'getAlegraCatalogs').mockResolvedValue({
    warehouses: [{ id: '1', name: 'Principal', status: 'active' }],
    priceLists: [
      { id: '1', name: 'Mayorista', status: 'active', type: 'amount', percentage: null },
      { id: '2', name: 'Mostrador General', status: 'active', type: 'amount', percentage: null },
    ],
    taxes: [
      { id: '1', name: 'Exento (0%)', percentage: 0, type: 'IVA', status: 'active' },
      { id: '2', name: 'IVA 5%', percentage: 5, type: 'IVA', status: 'active' },
      { id: '3', name: 'IVA 19%', percentage: 19, type: 'IVA', status: 'active' },
    ],
  })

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

  const listSpy = vi.spyOn(orderIntakeApi, 'listIntakeSessions').mockImplementation(async () => ({
    sessions: Array.from(sessions.values()).map(toSummary),
  }))

  const createSpy = vi
    .spyOn(orderIntakeApi, 'createIntakeSession')
    .mockImplementation(async (input: CreateIntakeSessionInput) => {
      const now = new Date().toISOString()
      const detail: IntakeSessionDetail = {
        id: `session-${seq++}`,
        label: input.label?.trim() || null,
        status: 'open',
        mode: input.mode ?? 'assisted',
        enrichExistingEnabled: input.enrichExistingEnabled ?? false,
        lineCount: 0,
        totalUnits: 0,
        createdAt: now,
        updatedAt: now,
        lines: [],
        syncBatches: [],
        supplierInvoice: null,
        invoiceMatchSuggestions: {},
      }
      sessions.set(detail.id, structuredClone(detail))
      return structuredClone(detail)
    })

  const getSpy = vi
    .spyOn(orderIntakeApi, 'getIntakeSession')
    .mockImplementation(async (sessionId: string) => {
      const found = sessions.get(sessionId)
      if (!found) throw new Error('Sesión de Ingreso no encontrada')
      return structuredClone({
        ...found,
        lineCount: found.lines.length,
        totalUnits: found.lines.reduce((acc, line) => acc + line.scannedQuantity, 0),
      })
    })

  const updateSessionSpy = vi
    .spyOn(orderIntakeApi, 'updateIntakeSession')
    .mockImplementation(async (sessionId: string, input: UpdateIntakeSessionInput) => {
      const found = sessions.get(sessionId)
      if (!found) throw new Error('Sesión de Ingreso no encontrada')
      if (input.label !== undefined) found.label = input.label
      if (input.status !== undefined) found.status = input.status
      if (input.mode !== undefined) found.mode = input.mode
      if (input.enrichExistingEnabled !== undefined) {
        found.enrichExistingEnabled = input.enrichExistingEnabled
      }
      found.updatedAt = new Date().toISOString()
      return toSummary(found)
    })

  const scanSpy = vi
    .spyOn(orderIntakeApi, 'scanIntakeBarcode')
    .mockImplementation(async (sessionId: string, input) => {
      const found = sessions.get(sessionId)
      if (!found) throw new Error('Sesión de Ingreso no encontrada')
      if (found.status === 'completed') throw new Error('Sesión finalizada')

      const barcode = input.barcode.trim()
      const existing = found.lines.find((line) => line.barcode === barcode)
      const now = new Date().toISOString()

      if (existing) {
        existing.scannedQuantity += 1
        existing.updatedAt = now
        found.updatedAt = now
        return {
          line: structuredClone(existing),
          isNew: false,
          appliedPackagingRule: null,
          addedUnits: 1,
        }
      }

      const created = makeLine({
        id: `line-${seq++}`,
        sessionId,
        barcode,
        alegraLookupStatus: 'pending',
        createdAt: now,
        updatedAt: now,
      })
      found.lines.unshift(created)
      found.updatedAt = now
      return {
        line: structuredClone(created),
        isNew: true,
        appliedPackagingRule: null,
        addedUnits: 1,
      }
    })

  const retryLookupSpy = vi
    .spyOn(orderIntakeApi, 'retryIntakeLineLookup')
    .mockImplementation(async (sessionId: string, lineId: string) => {
      const found = sessions.get(sessionId)
      if (!found) throw new Error('Sesión de Ingreso no encontrada')
      const line = found.lines.find((item) => item.id === lineId)
      if (!line) throw new Error('Línea de Ingreso no encontrada')
      line.alegraLookupStatus = 'pending'
      line.alegraLookupError = null
      line.updatedAt = new Date().toISOString()
      return structuredClone(line)
    })

  const eventSource = installFakeEventSource()

  const emitSseEvent = (sessionId: string, event: OrderIntakeSseEvent) => {
    eventSource.emitEvent(sessionId, event)
  }

  const triggerSseReconnect = (sessionId: string) => {
    eventSource.triggerReconnect(sessionId)
  }

  const updateLineSpy = vi
    .spyOn(orderIntakeApi, 'updateIntakeLine')
    .mockImplementation(async (sessionId: string, lineId: string, input: UpdateIntakeLineInput) => {
      const found = sessions.get(sessionId)
      if (!found) throw new Error('Sesión de Ingreso no encontrada')
      const line = found.lines.find((item) => item.id === lineId)
      if (!line) throw new Error('Línea de Ingreso no encontrada')
      if (input.scannedQuantity !== undefined && input.scannedQuantity < line.syncedQuantity) {
        throw new Error('No puedes reducir por debajo de la cantidad sincronizada')
      }
      Object.assign(line, input, { updatedAt: new Date().toISOString() })
      return structuredClone(line)
    })

  const deleteLineSpy = vi
    .spyOn(orderIntakeApi, 'deleteIntakeLine')
    .mockImplementation(async (sessionId: string, lineId: string) => {
      const found = sessions.get(sessionId)
      if (!found) throw new Error('Sesión de Ingreso no encontrada')
      const index = found.lines.findIndex((item) => item.id === lineId)
      if (index === -1) throw new Error('Línea de Ingreso no encontrada')
      if (found.lines[index]!.syncedQuantity > 0) {
        throw new Error('No puedes eliminar una línea sincronizada')
      }
      found.lines.splice(index, 1)
      return { deletedId: lineId }
    })

  return {
    sessions,
    listSpy,
    createSpy,
    getSpy,
    updateSessionSpy,
    scanSpy,
    retryLookupSpy,
    eventSource,
    emitSseEvent,
    triggerSseReconnect,
    updateLineSpy,
    deleteLineSpy,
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

function simulateBarcodeGunScan(barcode: string) {
  for (const ch of barcode) {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true, cancelable: true }))
  }
  window.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
  )
}

describe('Seam 2 — Order Intake Feature (Vue 3 4-Layer + provide/inject + TanStack Vue Query)', () => {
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

  it('creates a Sesión de Ingreso, finalizes it into readonly mode, and reopens it', async () => {
    const backend = createFakeOrderIntakeBackend()
    const wrapper = mountOrderIntakeView()
    await flushPromises()

    await wrapper.find('[data-testid="new-session-label-input"]').setValue('Pedido Copidrogas')
    await wrapper.find('[data-testid="create-session-btn"]').trigger('submit')
    await flushPromises()

    expect(backend.createSpy).toHaveBeenCalledWith({ label: 'Pedido Copidrogas' })
    expect(wrapper.text()).toContain('Pedido Copidrogas')
    expect(wrapper.text()).toContain('Abierta')

    // Finalize session
    await wrapper.find('[data-testid="toggle-finalize-session-btn"]').trigger('click')
    await flushPromises()

    expect(backend.updateSessionSpy).toHaveBeenCalledWith('session-1', { status: 'completed' })
    expect(wrapper.text()).toContain('Finalizada')

    // Global scanner burst while finalized must be ignored
    simulateBarcodeGunScan('7702057011234')
    await flushPromises()
    expect(backend.scanSpy).not.toHaveBeenCalled()

    // Reopen session
    await wrapper.find('[data-testid="toggle-finalize-session-btn"]').trigger('click')
    await flushPromises()

    expect(backend.updateSessionSpy).toHaveBeenCalledWith('session-1', { status: 'open' })
    expect(wrapper.text()).toContain('Abierta')

    wrapper.unmount()
  })

  it('queues a rapid burst of 20 global barcode-gun scans without dropping any, deduplicates, and toggles audio mute', async () => {
    const initialSession: IntakeSessionDetail = {
      id: 'session-burst',
      label: 'Recepción Rápida',
      status: 'open',
      mode: 'assisted',
      enrichExistingEnabled: false,
      lineCount: 0,
      totalUnits: 0,
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:00:00.000Z',
      lines: [],
      syncBatches: [],
      supplierInvoice: null,
      invoiceMatchSuggestions: {},
    }
    const backend = createFakeOrderIntakeBackend([initialSession])
    const wrapper = mountOrderIntakeView()
    await flushPromises()

    // Toggle audio mute button
    const muteBtn = wrapper.find('[data-testid="audio-mute-btn"]')
    expect(muteBtn.text()).toContain('Audio activo')
    await muteBtn.trigger('click')
    expect(muteBtn.text()).toContain('Audio silenciado')

    // Fire 20 rapid global barcode-gun scans: 10 unique barcodes, each scanned twice
    for (let i = 1; i <= 10; i++) {
      const code = `77010000000${String(i).padStart(2, '0')}`
      simulateBarcodeGunScan(code)
      simulateBarcodeGunScan(code)
    }

    await flushPromises()
    // Drain all 20 queued sequential promises
    for (let i = 0; i < 25; i++) {
      await flushPromises()
    }

    expect(backend.scanSpy).toHaveBeenCalledTimes(20)
    expect(wrapper.findAll('[data-testid^="intake-line-row-"]')).toHaveLength(10)
    expect(wrapper.text()).toContain('20 unidades')

    // Typing inside an editable input must NOT trigger global scan
    const labelInput = wrapper.find('[data-testid="new-session-label-input"]').element as HTMLInputElement
    labelInput.focus()
    for (const ch of '7709999999999') {
      labelInput.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true }))
    }
    labelInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flushPromises()
    expect(backend.scanSpy).toHaveBeenCalledTimes(20)

    wrapper.unmount()
  })

  it('hot-swaps between Modo Asistido and Modo Auto preserving scanned lines without reload', async () => {
    const existingLine = makeLine({
      id: 'line-a',
      sessionId: 'session-mode',
      barcode: '7702057011234',
      scannedQuantity: 3,
      draftName: 'Acetaminofén 500mg',
    })
    const initialSession: IntakeSessionDetail = {
      id: 'session-mode',
      label: 'Cambio de Modo',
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

    const backend = createFakeOrderIntakeBackend([initialSession])
    const wrapper = mountOrderIntakeView()
    await flushPromises()

    // Modo Asistido shows editable detail panel
    expect(wrapper.find('[data-testid="assisted-detail-panel"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('Acetaminofén 500mg')

    // Hot-swap to Modo Auto
    await wrapper.find('[data-testid="mode-auto-btn"]').trigger('click')
    await flushPromises()

    expect(backend.updateSessionSpy).toHaveBeenCalledWith('session-mode', { mode: 'auto' })
    expect(wrapper.find('[data-testid="assisted-detail-panel"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="auto-mode-compact-list"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('Acetaminofén 500mg')

    // Hot-swap back to Modo Asistido preserving lines
    await wrapper.find('[data-testid="mode-assisted-btn"]').trigger('click')
    await flushPromises()

    expect(backend.updateSessionSpy).toHaveBeenCalledWith('session-mode', { mode: 'assisted' })
    expect(wrapper.find('[data-testid="assisted-detail-panel"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('Acetaminofén 500mg')

    wrapper.unmount()
  })

  it('supports manual quantity editing and deletion when syncedQuantity === 0, and blocks reducing below syncedQuantity or deleting partially synced lines', async () => {
    const unsyncedLine = makeLine({
      id: 'line-unsynced',
      sessionId: 'session-guards',
      barcode: '7701111111111',
      scannedQuantity: 2,
      syncedQuantity: 0,
      draftName: 'Alcohol Antiséptico',
    })
    const syncedLine = makeLine({
      id: 'line-synced',
      sessionId: 'session-guards',
      barcode: '7702222222222',
      scannedQuantity: 4,
      syncedQuantity: 4,
      syncStatus: 'synced',
      draftName: 'Gasa Estéril',
    })
    const initialSession: IntakeSessionDetail = {
      id: 'session-guards',
      label: 'Guardas de Sincronización',
      status: 'open',
      mode: 'assisted',
      enrichExistingEnabled: false,
      lineCount: 2,
      totalUnits: 6,
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:00:00.000Z',
      lines: [unsyncedLine, syncedLine],
      syncBatches: [],
      supplierInvoice: null,
      invoiceMatchSuggestions: {},
    }

    const backend = createFakeOrderIntakeBackend([initialSession])
    const wrapper = mountOrderIntakeView()
    await flushPromises()

    // Increment unsynced line via "+" button
    await wrapper.find('[data-testid="qty-inc-line-unsynced"]').trigger('click')
    await flushPromises()
    expect(backend.updateLineSpy).toHaveBeenCalledWith('session-guards', 'line-unsynced', {
      scannedQuantity: 3,
    })

    // Synced line: "-" button is disabled when scannedQuantity === syncedQuantity, and delete button is disabled
    const syncedDecBtn = wrapper.find('[data-testid="qty-dec-line-synced"]')
    const syncedDeleteBtn = wrapper.find('[data-testid="delete-line-line-synced"]')
    expect((syncedDecBtn.element as HTMLButtonElement).disabled).toBe(true)
    expect((syncedDeleteBtn.element as HTMLButtonElement).disabled).toBe(true)

    // Trying to type a value below syncedQuantity into direct numeric input is rejected in UI without calling API
    const syncedQtyInput = wrapper.find('[data-testid="qty-input-line-synced"]')
    await syncedQtyInput.setValue('2')
    await syncedQtyInput.trigger('change')
    await flushPromises()
    expect(backend.updateLineSpy).not.toHaveBeenCalledWith('session-guards', 'line-synced', {
      scannedQuantity: 2,
    })
    expect(wrapper.text()).toContain('No puedes reducir')

    // Deleting unsynced line succeeds
    await wrapper.find('[data-testid="delete-line-line-unsynced"]').trigger('click')
    await flushPromises()
    expect(backend.deleteLineSpy).toHaveBeenCalledWith('session-guards', 'line-unsynced')
    expect(wrapper.find('[data-testid="intake-line-row-line-unsynced"]').exists()).toBe(false)

    wrapper.unmount()
  })

  it('switches between multiple Sesiones de Ingreso, scans manually, and edits Borrador de Producto detail in Modo Asistido', async () => {
    const sessionA: IntakeSessionDetail = {
      id: 'session-a',
      label: 'Proveedor A',
      status: 'open',
      mode: 'assisted',
      enrichExistingEnabled: false,
      lineCount: 1,
      totalUnits: 1,
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:01:00.000Z',
      lines: [
        makeLine({
          id: 'line-1',
          sessionId: 'session-a',
          barcode: '7705555000001',
          draftName: 'Vitamina C',
        }),
      ],
      syncBatches: [],
      supplierInvoice: null,
      invoiceMatchSuggestions: {},
    }
    const sessionB: IntakeSessionDetail = {
      id: 'session-b',
      label: 'Proveedor B',
      status: 'open',
      mode: 'assisted',
      enrichExistingEnabled: false,
      lineCount: 0,
      totalUnits: 0,
      createdAt: '2026-12-05T11:00:00.000Z',
      updatedAt: '2026-12-05T11:00:00.000Z',
      lines: [],
      syncBatches: [],
      supplierInvoice: null,
      invoiceMatchSuggestions: {},
    }

    const backend = createFakeOrderIntakeBackend([sessionA, sessionB])
    const wrapper = mountOrderIntakeView()
    await flushPromises()

    expect(wrapper.text()).toContain('Vitamina C')

    // Switch to Proveedor B
    await wrapper.find('[data-testid="select-session-session-b"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('Vitamina C')

    // Submit barcode manually
    await wrapper.find('[data-testid="manual-barcode-input"]').setValue('7706666000002')
    await wrapper.find('[data-testid="manual-scan-submit-btn"]').trigger('submit')
    await flushPromises()
    await flushPromises()

    expect(backend.scanSpy).toHaveBeenCalledWith('session-b', { barcode: '7706666000002' })
    expect(wrapper.text()).toContain('7706666000002')

    // Edit draft detail in Modo Asistido panel
    await wrapper.find('#draft-name').setValue('Ibuprofeno 400mg')
    await wrapper.find('#draft-sale-price').setValue('9500')
    await wrapper.find('[data-testid="save-draft-btn"]').trigger('submit')
    await flushPromises()

    expect(backend.updateLineSpy).toHaveBeenCalledWith(
      'session-b',
      expect.any(String),
      expect.objectContaining({
        draftName: 'Ibuprofeno 400mg',
        draftSalePrice: 9500,
      }),
    )
    expect(wrapper.text()).toContain('Ibuprofeno 400mg')

    wrapper.unmount()
  })

  it('updates TanStack Vue Query cache and lookup badges live via SSE without refetch, renders Alegra snapshot in Modo Asistido and Modo Auto, resyncs on reconnect, and supports retry on error', async () => {
    const initialSession: IntakeSessionDetail = {
      id: 'session-sse',
      label: 'Recepción En Vivo',
      status: 'open',
      mode: 'assisted',
      enrichExistingEnabled: false,
      lineCount: 0,
      totalUnits: 0,
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:00:00.000Z',
      lines: [],
      syncBatches: [],
      supplierInvoice: null,
      invoiceMatchSuggestions: {},
    }

    const backend = createFakeOrderIntakeBackend([initialSession])
    const wrapper = mountOrderIntakeView()
    await flushPromises()

    expect(
      backend.eventSource.instances.some((inst) => inst.sessionId === 'session-sse' && !inst.closed),
    ).toBe(true)

    // 1. Scan a new barcode -> shows 'Consultando Alegra...'
    await wrapper.find('[data-testid="manual-barcode-input"]').setValue('7702057011234')
    await wrapper.find('[data-testid="manual-scan-submit-btn"]').trigger('submit')
    await flushPromises()
    await flushPromises()

    expect(wrapper.text()).toContain('Consultando Alegra...')

    const scannedLine = backend.sessions.get('session-sse')!.lines[0]!
    const getCallsBeforeSse = backend.getSpy.mock.calls.length

    // 2. Live SSE line_updated arrives with an inactive Producto de Alegra snapshot
    const resolvedLine: IntakeLine = {
      ...scannedLine,
      origin: 'alegra_existing',
      alegraItemId: '0196b4d2-7a80-7b1a-9f3c-444444444444',
      alegraLookupStatus: 'ready',
      alegraLookupError: null,
      draftUnitCost: 5200,
      draftTaxId: '3',
      taxSource: 'alegra',
      alegraSnapshot: {
        name: 'Acetaminofén 500mg Caja x 10',
        description: 'Analgésico OTC',
        price: [{ idPriceList: '1', name: 'General', price: 8500 }],
        unitCost: 5200,
        taxes: [{ id: '3', name: 'IVA 19%', percentage: 19 }],
        status: 'inactive',
        warehouses: [],
        availableQuantity: 12,
      },
      alegraSnapshotJson: null,
      updatedAt: '2026-12-05T12:00:05.000Z',
    }
    backend.sessions.get('session-sse')!.lines[0] = structuredClone(resolvedLine)

    backend.emitSseEvent('session-sse', {
      type: 'line_updated',
      sessionId: 'session-sse',
      line: resolvedLine,
      timestamp: '2026-12-05T12:00:05.000Z',
    })
    await flushPromises()

    // Cache updated directly via SSE without triggering a full session refetch
    expect(backend.getSpy.mock.calls.length).toBe(getCallsBeforeSse)
    expect(wrapper.text()).toContain('Producto de Alegra')
    expect(wrapper.text()).toContain('Inactivo en Alegra')
    expect(wrapper.text()).toContain('Acetaminofén 500mg Caja x 10')
    expect(wrapper.text()).toContain('8.500')
    expect(wrapper.text()).toContain('5.200')

    // Hot-swap to Modo Auto -> badges & snapshot info also render in compact table
    await wrapper.find('[data-testid="mode-auto-btn"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="auto-mode-compact-list"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('Producto de Alegra')
    expect(wrapper.text()).toContain('Inactivo en Alegra')
    expect(wrapper.text()).toContain('Acetaminofén 500mg Caja x 10')

    // 3. Scan another barcode and receive SSE error -> displays 'Error de conexión' and retry button
    await wrapper.find('[data-testid="manual-barcode-input"]').setValue('7709999111111')
    await wrapper.find('[data-testid="manual-scan-submit-btn"]').trigger('submit')
    await flushPromises()
    await flushPromises()

    const failingLine = backend.sessions.get('session-sse')!.lines[0]!
    const erroredLine: IntakeLine = {
      ...failingLine,
      alegraLookupStatus: 'error',
      alegraLookupError: 'No se pudo conectar con Alegra',
      updatedAt: '2026-12-05T12:00:10.000Z',
    }
    backend.sessions.get('session-sse')!.lines[0] = structuredClone(erroredLine)

    backend.emitSseEvent('session-sse', {
      type: 'line_updated',
      sessionId: 'session-sse',
      line: erroredLine,
      timestamp: '2026-12-05T12:00:10.000Z',
    })
    await flushPromises()

    expect(wrapper.text()).toContain('Error de conexión')
    const retryBtn = wrapper.find(`[data-testid="retry-lookup-${failingLine.id}"]`)
    expect(retryBtn.exists()).toBe(true)

    await retryBtn.trigger('click')
    await flushPromises()

    expect(backend.retryLookupSpy).toHaveBeenCalledWith('session-sse', failingLine.id)
    expect(wrapper.text()).toContain('Consultando Alegra...')

    // 4. Reconnect triggers full session detail resync to catch missed transitions
    backend.sessions.get('session-sse')!.lines[0] = {
      ...failingLine,
      origin: 'local_draft',
      alegraLookupStatus: 'no_match',
      alegraLookupError: null,
      updatedAt: '2026-12-05T12:00:15.000Z',
    }

    const getCallsBeforeReconnect = backend.getSpy.mock.calls.length
    backend.triggerSseReconnect('session-sse')
    await flushPromises()

    expect(backend.getSpy.mock.calls.length).toBeGreaterThan(getCallsBeforeReconnect)
    expect(wrapper.text()).toContain('Borrador de Producto')

    wrapper.unmount()
    expect(backend.eventSource.instances.every((inst) => inst.closed)).toBe(true)
  })

  it('loads operational settings & Alegra catalogs immediately in Modo Asistido: renders 1-click tax chips and displays defaultPriceListId price instead of price[0]', async () => {
    const existingLine: IntakeLine = {
      id: 'line-multi-price',
      sessionId: 'session-assisted-prices',
      barcode: '7702057098001',
      origin: 'alegra_existing',
      alegraItemId: '404',
      alegraLookupStatus: 'ready',
      alegraLookupError: null,
      scannedQuantity: 2,
      syncedQuantity: 0,
      draftName: null,
      draftPresentation: null,
      draftDescription: null,
      draftSalePrice: null,
      draftUnitCost: 5000,
      draftTaxId: '3',
      taxSource: 'alegra',
      aiTaxSuggestion: null,
      alegraSnapshot: {
        name: 'Crema Dental Triple Acción 75ml',
        description: 'Higiene oral',
        price: [
          { idPriceList: '1', name: 'Mayorista', price: 11000 },
          { idPriceList: '2', name: 'Mostrador General', price: 9500 },
        ],
        unitCost: 5000,
        taxes: [{ id: '3', name: 'IVA 19%', percentage: 19 }],
        status: 'active',
        warehouses: [],
        availableQuantity: 12,
      },
      alegraSnapshotJson: null,
      webEnrichStatus: 'ready',
      webSuggestion: {
        barcode: '7702057098001',
        title: 'Crema Dental Triple Acción 75ml',
        presentation: '75ml',
        description: 'Precio mercado',
        imageUrl: null,
        averagePriceCop: 10000,
        minPriceCop: 9500,
        maxPriceCop: 10500,
        sourceCount: 2,
        sources: [],
        provider: 'serper',
        detectedPackHint: null,
        fetchedAt: '2026-12-05T12:00:00.000Z',
      },
      webSuggestionJson: null,
      hasMetadataWarning: false,
      approvedChanges: false,
      detectedPackHint: null,
      detectedPackHintJson: null,
      packagingRuleId: null,
      packagingRule: null,
      packScanCount: 0,
      invoiceMatch: null,
      syncStatus: 'pending',
      syncError: null,
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:00:00.000Z',
    }

    const draftLine: IntakeLine = {
      ...existingLine,
      id: 'line-draft-assisted-tax',
      barcode: '7702057098002',
      origin: 'local_draft',
      alegraItemId: null,
      alegraLookupStatus: 'no_match',
      alegraSnapshot: null,
      draftName: 'Producto Nuevo Mostrador',
      draftTaxId: null,
      taxSource: null,
      webEnrichStatus: 'no_match',
      webSuggestion: null,
    }

    const session: IntakeSessionDetail = {
      id: 'session-assisted-prices',
      label: 'Pedido Modo Asistido',
      status: 'open',
      mode: 'assisted',
      enrichExistingEnabled: false,
      lineCount: 2,
      totalUnits: 4,
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:00:00.000Z',
      lines: [existingLine, draftLine],
      syncBatches: [],
      supplierInvoice: null,
      invoiceMatchSuggestions: {},
    }

    const backend = createFakeOrderIntakeBackend([session], { defaultPriceListId: '2' })
    const wrapper = mountOrderIntakeView()
    await flushPromises()
    await flushPromises()

    // #13: existing product shows defaultPriceListId='2' price ($ 9.500), NOT price[0] ($ 11.000)!
    const listRow = wrapper.get('[data-testid="intake-line-row-line-multi-price"]')
    expect(listRow.text()).toContain('9.500')
    expect(listRow.text()).not.toContain('11.000')

    const snapshotCard = wrapper.get('[data-testid="alegra-snapshot-summary"]')
    expect(snapshotCard.text()).toContain('9.500')
    expect(snapshotCard.text()).not.toContain('11.000')

    const comparisonCard = wrapper.get('[data-testid="price-comparison-line-multi-price"]')
    expect(comparisonCard.text()).toContain('9.500')
    expect(comparisonCard.text()).not.toContain('11.000')

    // #14: select Borrador de Producto in Modo Asistido -> 1-click tax chips are immediately loaded & usable!
    await wrapper.get('[data-testid="intake-line-row-line-draft-assisted-tax"]').trigger('click')
    await flushPromises()

    const taxChips = wrapper.find('[data-testid="assisted-tax-chips"]')
    expect(taxChips.exists()).toBe(true)
    const iva19Btn = wrapper.find('[data-testid="assisted-tax-btn-3"]')
    expect(iva19Btn.exists()).toBe(true)

    await iva19Btn.trigger('click')
    await flushPromises()
    expect(backend.updateLineSpy).toHaveBeenCalledWith(
      'session-assisted-prices',
      'line-draft-assisted-tax',
      { draftTaxId: '3', taxSource: 'manual' },
    )

    wrapper.unmount()
  })
})
