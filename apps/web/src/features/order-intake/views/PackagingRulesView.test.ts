import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  IntakeLine,
  IntakeSessionDetail,
  IntakeSessionSummary,
  LinkPackagingRuleInput,
  LinkPackagingRuleResponse,
  OrderIntakeSseEvent,
  PackagingRule,
  ScanBarcodeInput,
  UpdateIntakeLineInput,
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
    averagePriceCop: 18000,
    minPriceCop: 17000,
    maxPriceCop: 19000,
    sourceCount: 3,
    sources: [{ store: 'Farmatodo', priceCop: 18000, url: 'https://farmatodo.com.co/p' }],
    provider: 'serper',
    detectedPackHint: null,
    fetchedAt: '2026-12-05T12:05:00.000Z',
    ...overrides,
  }
}

function fireHardwareScan(barcode: string) {
  for (const ch of barcode) {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true }))
  }
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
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

  vi.spyOn(orderIntakeApi, 'getIntakeSession').mockImplementation(async () =>
    structuredClone(currentSession),
  )

  const scanSpy = vi
    .spyOn(orderIntakeApi, 'scanIntakeBarcode')
    .mockImplementation(async (_sessionId: string, input: ScanBarcodeInput) => {
      const existing = currentSession.lines.find((l) => l.barcode === input.barcode)
      if (existing) {
        existing.scannedQuantity += 1
        existing.updatedAt = new Date().toISOString()
        return {
          line: structuredClone(existing),
          isNew: false,
          appliedPackagingRule: null,
          addedUnits: 1,
        }
      }
      const created = makeLine({
        id: `line-${input.barcode}`,
        sessionId: currentSession.id,
        barcode: input.barcode,
      })
      currentSession.lines.unshift(created)
      currentSession.lineCount = currentSession.lines.length
      currentSession.totalUnits += 1
      return {
        line: structuredClone(created),
        isNew: true,
        appliedPackagingRule: null,
        addedUnits: 1,
      }
    })

  const updateLineSpy = vi
    .spyOn(orderIntakeApi, 'updateIntakeLine')
    .mockImplementation(
      async (_sessionId: string, lineId: string, input: UpdateIntakeLineInput) => {
        const line = currentSession.lines.find((l) => l.id === lineId)
        if (!line) throw new Error('Line not found')
        if (input.dismissPackHint) {
          line.detectedPackHint = null
          line.detectedPackHintJson = null
        }
        if (input.draftSalePrice !== undefined) {
          line.draftSalePrice = input.draftSalePrice
        }
        if (input.approvedChanges !== undefined) {
          line.approvedChanges = input.approvedChanges
        }
        line.updatedAt = new Date().toISOString()
        return structuredClone(line)
      },
    )

  const linkPackSpy = vi
    .spyOn(orderIntakeApi, 'linkPackagingRule')
    .mockImplementation(
      async (
        _sessionId: string,
        lineId: string,
        input: LinkPackagingRuleInput,
      ): Promise<LinkPackagingRuleResponse> => {
        const line = currentSession.lines.find((l) => l.id === lineId)
        if (!line) throw new Error('Line not found')
        const now = new Date().toISOString()
        const packBarcode = line.packagingRule?.packBarcode ?? line.barcode
        const targetBarcode = input.targetBarcode?.trim() || packBarcode
        const packCount = line.packScanCount > 0 ? line.packScanCount : Math.max(1, line.scannedQuantity)
        const convertedUnits = packCount * input.unitsPerPack

        const rule: PackagingRule = {
          id: `rule-${packBarcode}`,
          packBarcode,
          targetBarcode,
          alegraItemId: null,
          unitsPerPack: input.unitsPerPack,
          label: input.label ?? null,
          createdAt: now,
          updatedAt: now,
        }

        const existingTarget = currentSession.lines.find(
          (l) => l.barcode === targetBarcode && l.id !== line.id,
        )

        if (existingTarget) {
          existingTarget.scannedQuantity += convertedUnits
          existingTarget.packScanCount += packCount
          existingTarget.packagingRuleId = rule.id
          existingTarget.packagingRule = rule
          existingTarget.updatedAt = now
          currentSession.lines = currentSession.lines.filter((l) => l.id !== line.id)
          return {
            rule,
            line: structuredClone(existingTarget),
            mergedIntoExistingLine: true,
            removedLineId: line.id,
          }
        }

        line.barcode = targetBarcode
        line.scannedQuantity = convertedUnits
        line.packScanCount = packCount
        line.packagingRuleId = rule.id
        line.packagingRule = rule
        line.detectedPackHint = null
        line.detectedPackHintJson = null
        line.updatedAt = now

        return {
          rule,
          line: structuredClone(line),
          mergedIntoExistingLine: false,
          removedLineId: null,
        }
      },
    )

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

  return {
    scanSpy,
    updateLineSpy,
    linkPackSpy,
    emitSseEvent: (event: OrderIntakeSseEvent) => sseHandler?.(event),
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

describe('Seam 2 — Empaques Contenedores y Reglas de Empaque UI (Modo Asistido, Modo Auto y Prorrateo)', () => {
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

  it('shows non-blocking pack detection banner in Modo Asistido, captures EAN_SELLO via hardware scan without creating a regular scan, and supports dismissing pack hint', async () => {
    const boxLine1 = makeLine({
      id: 'line-box-1',
      sessionId: 'session-pack-1',
      barcode: '7702057090001',
      scannedQuantity: 2,
      webEnrichStatus: 'ready',
      draftName: 'Dolex Gripa Caja x 10 Sobres',
      detectedPackHint: {
        isPack: true,
        suggestedUnitsPerPack: 10,
        matchedPhrase: 'Caja x 10 Sobres',
        rawTitle: 'Dolex Gripa Caja x 10 Sobres',
      },
      webSuggestion: makeSuggestion({
        barcode: '7702057090001',
        title: 'Dolex Gripa Caja x 10 Sobres',
        averagePriceCop: 21000,
      }),
    })

    const boxLine2 = makeLine({
      id: 'line-box-2',
      sessionId: 'session-pack-1',
      barcode: '7702057090002',
      scannedQuantity: 1,
      webEnrichStatus: 'ready',
      draftName: 'Advil Caja x 10 Cápsulas',
      detectedPackHint: {
        isPack: true,
        suggestedUnitsPerPack: 10,
        matchedPhrase: 'Caja x 10 Cápsulas',
        rawTitle: 'Advil Caja x 10 Cápsulas',
      },
    })

    const session: IntakeSessionDetail = {
      id: 'session-pack-1',
      label: 'Empaques Asistido',
      status: 'open',
      mode: 'assisted',
      enrichExistingEnabled: false,
      lineCount: 2,
      totalUnits: 3,
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:00:00.000Z',
      lines: [boxLine1, boxLine2],
      syncBatches: [],
      supplierInvoice: null,
      invoiceMatchSuggestions: {},
    }

    const mocks = setupLayer1Mocks(session)
    const wrapper = mountOrderIntakeView()
    await flushPromises()

    // Non-blocking banner visible for selected boxLine1
    const banner = wrapper.find('[data-testid="pack-hint-banner-line-box-1"]')
    expect(banner.exists()).toBe(true)
    expect(banner.text()).toContain('Empaque Contenedor')

    // Click "Vincular sello" -> enters seal-capture mode and prefills unitsPerPack = 10
    await wrapper.find('[data-testid="start-link-pack-btn-line-box-1"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="capturing-seal-indicator-line-box-1"]').exists()).toBe(true)

    // Hardware scanner shoots EAN_SELLO -> populates targetBarcode WITHOUT calling scanIntakeBarcode!
    fireHardwareScan('7702057010001')
    await flushPromises()

    expect(mocks.scanSpy).not.toHaveBeenCalled()
    const targetInput = wrapper.find('[data-testid="target-barcode-input-line-box-1"]')
    expect((targetInput.element as HTMLInputElement).value).toBe('7702057010001')

    // Save Regla de Empaque
    await wrapper.find('[data-testid="save-pack-rule-btn-line-box-1"]').trigger('click')
    await flushPromises()

    expect(mocks.linkPackSpy).toHaveBeenCalledWith('session-pack-1', 'line-box-1', {
      targetBarcode: '7702057010001',
      unitsPerPack: 10,
      label: 'Caja x 10 Sobres',
    })

    // Breakdown displayed: 2 × 10 = 20 uds.
    const activeRuleBox = wrapper.find('[data-testid="active-packaging-rule-line-box-1"]')
    expect(activeRuleBox.exists()).toBe(true)
    expect(activeRuleBox.text()).toContain('2 × 10 = 20')

    // Select boxLine2 and click "Se vende por caja completa"
    await wrapper.find('[data-testid="intake-line-row-line-box-2"]').trigger('click')
    await flushPromises()

    const dismissBtn = wrapper.find('[data-testid="dismiss-pack-hint-btn-line-box-2"]')
    expect(dismissBtn.exists()).toBe(true)
    await dismissBtn.trigger('click')
    await flushPromises()

    expect(mocks.updateLineSpy).toHaveBeenCalledWith('session-pack-1', 'line-box-2', {
      dismissPackHint: true,
    })
    expect(wrapper.find('[data-testid="pack-hint-banner-line-box-2"]').exists()).toBe(false)

    wrapper.unmount()
  })

  it('shows non-blocking Empaque detectado badge in Modo Auto and resolves unlinked packs in Revisión Final (including merging into an existing seal line)', async () => {
    const existingSeal = makeLine({
      id: 'line-seal-existing',
      sessionId: 'session-pack-auto',
      barcode: '7702057010001',
      origin: 'alegra_existing',
      alegraItemId: 'alegra-seal-1',
      alegraLookupStatus: 'ready',
      scannedQuantity: 3,
      alegraSnapshot: {
        name: 'Dolex Gripa Sobre Individual',
        description: null,
        price: [{ idPriceList: '1', name: 'General', price: 2200 }],
        unitCost: 1300,
        taxes: [{ id: '1', name: 'Exento (0%)', percentage: 0 }],
        status: 'active',
        warehouses: [],
      },
    })

    const unlinkedBox = makeLine({
      id: 'line-box-auto',
      sessionId: 'session-pack-auto',
      barcode: '7702057090001',
      scannedQuantity: 2,
      webEnrichStatus: 'ready',
      draftName: 'Dolex Gripa Caja x 10 Sobres',
      detectedPackHint: {
        isPack: true,
        suggestedUnitsPerPack: 10,
        matchedPhrase: 'Caja x 10 Sobres',
        rawTitle: 'Dolex Gripa Caja x 10 Sobres',
      },
    })

    const session: IntakeSessionDetail = {
      id: 'session-pack-auto',
      label: 'Escaneo Auto Empaques',
      status: 'open',
      mode: 'auto',
      enrichExistingEnabled: false,
      lineCount: 2,
      totalUnits: 5,
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:00:00.000Z',
      lines: [unlinkedBox, existingSeal],
      syncBatches: [],
      supplierInvoice: null,
      invoiceMatchSuggestions: {},
    }

    const mocks = setupLayer1Mocks(session)
    const wrapper = mountOrderIntakeView()
    await flushPromises()

    // Modo Auto shows compact badge without blocking regular scanning
    expect(wrapper.find('[data-testid="pack-detected-badge-line-box-auto"]').exists()).toBe(true)

    fireHardwareScan('7700000123456')
    await flushPromises()
    expect(mocks.scanSpy).toHaveBeenCalledWith('session-pack-auto', { barcode: '7700000123456' })

    // Open Revisión Final -> "Alertas de empaque sin vincular" section is visible
    await wrapper.find('[data-testid="open-final-review-btn"]').trigger('click')
    await flushPromises()

    const packAlertsSection = wrapper.find('[data-testid="final-review-pack-alerts"]')
    expect(packAlertsSection.exists()).toBe(true)
    expect(packAlertsSection.text()).toContain('7702057090001')

    // Link box -> existingSeal (merges 2 * 10 = 20 into existing 3 = 23 units and removes line-box-auto!)
    await wrapper.find('[data-testid="start-link-pack-btn-line-box-auto"]').trigger('click')
    await flushPromises()
    await wrapper
      .find('[data-testid="target-barcode-input-line-box-auto"]')
      .setValue('7702057010001')
    await wrapper.find('[data-testid="save-pack-rule-btn-line-box-auto"]').trigger('click')
    await flushPromises()

    expect(mocks.linkPackSpy).toHaveBeenCalledWith('session-pack-auto', 'line-box-auto', {
      targetBarcode: '7702057010001',
      unitsPerPack: 10,
      label: 'Caja x 10 Sobres',
    })

    // Unlinked pack alert section disappears and merged line reflects 23 units (Delta +23)
    expect(wrapper.find('[data-testid="final-review-pack-alerts"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="draft-review-card-line-box-auto"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="existing-review-card-line-seal-existing"]').text()).toContain(
      '+23 uds.',
    )

    wrapper.unmount()
  })

  it('displays both container market price and editable prorated unit price (precioCaja ÷ unitsPerPack) with 1-click apply when packBarcode === targetBarcode', async () => {
    const sameBarcodeRule: PackagingRule = {
      id: 'rule-same-1',
      packBarcode: '7702057099999',
      targetBarcode: '7702057099999',
      alegraItemId: null,
      unitsPerPack: 10,
      label: 'Caja x 10 sobres',
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:00:00.000Z',
    }

    const line = makeLine({
      id: 'line-same-pack',
      sessionId: 'session-pack-prorate',
      barcode: '7702057099999',
      scannedQuantity: 20,
      packScanCount: 2,
      packagingRuleId: sameBarcodeRule.id,
      packagingRule: sameBarcodeRule,
      webEnrichStatus: 'ready',
      draftName: 'Sal de Frutas Lua Caja x 10',
      webSuggestion: makeSuggestion({
        barcode: '7702057099999',
        title: 'Sal de Frutas Lua Caja x 10',
        averagePriceCop: 18000,
      }),
    })

    const session: IntakeSessionDetail = {
      id: 'session-pack-prorate',
      label: 'Prorrateo Empaque',
      status: 'open',
      mode: 'assisted',
      enrichExistingEnabled: false,
      lineCount: 1,
      totalUnits: 20,
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:00:00.000Z',
      lines: [line],
      syncBatches: [],
      supplierInvoice: null,
      invoiceMatchSuggestions: {},
    }

    const mocks = setupLayer1Mocks(session)
    const wrapper = mountOrderIntakeView()
    await flushPromises()

    const prorateBox = wrapper.find('[data-testid="prorated-price-box-line-same-pack"]')
    expect(prorateBox.exists()).toBe(true)
    // Shows both box market price ($ 18.000) and prorated unit price ($ 1.800)
    expect(prorateBox.text()).toContain('18.000')
    expect(prorateBox.text()).toContain('1.800')

    // 1-click apply prorated unit price updates draftSalePrice to 1800
    await wrapper.find('[data-testid="apply-prorated-price-btn-line-same-pack"]').trigger('click')
    await flushPromises()

    expect(mocks.updateLineSpy).toHaveBeenCalledWith('session-pack-prorate', 'line-same-pack', {
      draftSalePrice: 1800,
    })

    wrapper.unmount()
  })
})
