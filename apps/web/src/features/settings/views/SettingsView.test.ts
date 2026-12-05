import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import type {
  AlegraCatalogsResponse,
  AlegraStatusResponse,
  HealthResponse,
  OperationalSettings,
} from '@surto/shared'
import App from '@/App.vue'
import * as healthApi from '@/api/healthApi'
import * as settingsApi from '@/api/settingsApi'
import { createAppRouter } from '@/router'

const HEALTHY_RESPONSE: HealthResponse = {
  status: 'ok',
  service: 'surto-api',
  version: '0.1.0',
  timestamp: '2026-12-05T12:00:00.000Z',
  database: { status: 'up', migrationsApplied: 2 },
}

const CONNECTED_STATUS: AlegraStatusResponse = {
  connected: true,
  configured: true,
  companyName: 'Droguería y Papelería San Miguel',
  companyId: '1001',
  error: null,
  searchProvider: 'serper',
  searchConfigured: true,
  llmProvider: 'gemini',
  llmConfigured: false,
}

const SAMPLE_CATALOGS: AlegraCatalogsResponse = {
  warehouses: [
    { id: '1', name: 'Bodega Principal', status: 'active', isDefault: true },
    {
      id: '0196b4d2-7a80-7b1a-9f3c-1234567890ab',
      name: 'Bodega Papelería',
      status: 'active',
    },
  ],
  priceLists: [
    { id: '1', name: 'General', status: 'active', type: 'amount', percentage: null },
    { id: '2', name: 'Mayorista', status: 'active', type: 'percentage', percentage: 10 },
  ],
  taxes: [
    { id: '10', name: 'Exento (0%)', percentage: 0, type: 'IVA', status: 'active' },
    { id: '20', name: 'IVA 5%', percentage: 5, type: 'IVA', status: 'active' },
    { id: '30', name: 'IVA 19%', percentage: 19, type: 'IVA', status: 'active' },
  ],
}

const INITIAL_DEFAULTS: OperationalSettings = {
  defaultWarehouseId: '1',
  defaultPriceListId: '1',
  taxZeroId: null,
  taxFiveId: null,
  taxNineteenId: '30',
  metadataSimilarityThreshold: 0.45,
  updatedAt: null,
}

async function mountSettingsRoute() {
  const router = createAppRouter(createMemoryHistory())
  await router.push('/settings')
  await router.isReady()

  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  })

  const wrapper = mount(App, {
    global: {
      plugins: [router, [VueQueryPlugin, { queryClient }]],
    },
  })

  await flushPromises()
  await flushPromises()
  return { wrapper, router, queryClient }
}

describe('Seam 2 — SettingsView (Vue 3 4-Layer + TanStack Vue Query + provide/inject)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('displays Alegra connection status, external provider flags, and loads real Alegra catalogs into selects', async () => {
    vi.spyOn(healthApi, 'getHealth').mockResolvedValue(HEALTHY_RESPONSE)
    vi.spyOn(settingsApi, 'getAlegraStatus').mockResolvedValue(CONNECTED_STATUS)
    vi.spyOn(settingsApi, 'getAlegraCatalogs').mockResolvedValue(SAMPLE_CATALOGS)
    vi.spyOn(settingsApi, 'getOperationalSettings').mockResolvedValue(INITIAL_DEFAULTS)

    const { wrapper } = await mountSettingsRoute()

    expect(wrapper.text()).toContain('Droguería y Papelería San Miguel')
    expect(wrapper.text()).toContain('Conectado')
    expect(wrapper.text()).toContain('Serper.dev')
    expect(wrapper.text()).toContain('Google Gemini')

    const warehouseSelect = wrapper.find('[data-testid="default-warehouse-select"]')
    expect(warehouseSelect.exists()).toBe(true)
    expect(warehouseSelect.text()).toContain('Bodega Principal')
    expect(warehouseSelect.text()).toContain('Bodega Papelería')

    const priceListSelect = wrapper.find('[data-testid="default-price-list-select"]')
    expect(priceListSelect.text()).toContain('General')
    expect(priceListSelect.text()).toContain('Mayorista')

    expect(wrapper.find('[data-testid="tax-zero-select"]').text()).toContain('Exento (0%)')
    expect(wrapper.find('[data-testid="tax-five-select"]').text()).toContain('IVA 5%')
    expect(wrapper.find('[data-testid="tax-nineteen-select"]').text()).toContain('IVA 19%')
  })

  it('submits updated operational defaults and tax mappings via Layer 1 API and shows confirmation', async () => {
    vi.spyOn(healthApi, 'getHealth').mockResolvedValue(HEALTHY_RESPONSE)
    vi.spyOn(settingsApi, 'getAlegraStatus').mockResolvedValue(CONNECTED_STATUS)
    vi.spyOn(settingsApi, 'getAlegraCatalogs').mockResolvedValue(SAMPLE_CATALOGS)
    vi.spyOn(settingsApi, 'getOperationalSettings').mockResolvedValue(INITIAL_DEFAULTS)

    const savedPayload: OperationalSettings = {
      defaultWarehouseId: '0196b4d2-7a80-7b1a-9f3c-1234567890ab',
      defaultPriceListId: '2',
      taxZeroId: '10',
      taxFiveId: '20',
      taxNineteenId: '30',
      metadataSimilarityThreshold: 0.6,
      updatedAt: '2026-12-05T14:00:00.000Z',
    }
    const updateSpy = vi
      .spyOn(settingsApi, 'updateOperationalSettings')
      .mockResolvedValue(savedPayload)

    const { wrapper } = await mountSettingsRoute()

    await wrapper
      .find('[data-testid="default-warehouse-select"]')
      .setValue('0196b4d2-7a80-7b1a-9f3c-1234567890ab')
    await wrapper.find('[data-testid="default-price-list-select"]').setValue('2')
    await wrapper.find('[data-testid="tax-zero-select"]').setValue('10')
    await wrapper.find('[data-testid="tax-five-select"]').setValue('20')
    await wrapper.find('[data-testid="tax-nineteen-select"]').setValue('30')
    await wrapper.find('[data-testid="metadata-threshold-input"]').setValue('0.6')

    await wrapper.find('form[data-testid="operational-defaults-form"]').trigger('submit')
    await flushPromises()

    expect(updateSpy).toHaveBeenCalledTimes(1)
    expect(updateSpy).toHaveBeenCalledWith({
      defaultWarehouseId: '0196b4d2-7a80-7b1a-9f3c-1234567890ab',
      defaultPriceListId: '2',
      taxZeroId: '10',
      taxFiveId: '20',
      taxNineteenId: '30',
      metadataSimilarityThreshold: 0.6,
    })

    expect(wrapper.text()).toContain('Configuración operativa guardada')
  })

  it('handles unconfigured Alegra state cleanly without requesting catalogs', async () => {
    vi.spyOn(healthApi, 'getHealth').mockResolvedValue(HEALTHY_RESPONSE)
    vi.spyOn(settingsApi, 'getAlegraStatus').mockResolvedValue({
      connected: false,
      configured: false,
      companyName: null,
      companyId: null,
      error: null,
      searchProvider: 'none',
      searchConfigured: false,
      llmProvider: 'none',
      llmConfigured: false,
    })
    const catalogsSpy = vi
      .spyOn(settingsApi, 'getAlegraCatalogs')
      .mockResolvedValue(SAMPLE_CATALOGS)
    vi.spyOn(settingsApi, 'getOperationalSettings').mockResolvedValue(INITIAL_DEFAULTS)

    const { wrapper } = await mountSettingsRoute()

    expect(catalogsSpy).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Sin configurar')
    expect(wrapper.text()).toContain('.env')
  })

  it('refreshes Alegra status on demand and loads catalogs once connection recovers', async () => {
    vi.spyOn(healthApi, 'getHealth').mockResolvedValue(HEALTHY_RESPONSE)
    const statusSpy = vi
      .spyOn(settingsApi, 'getAlegraStatus')
      .mockResolvedValueOnce({
        connected: false,
        configured: true,
        companyName: null,
        companyId: null,
        error: 'Credenciales de Alegra inválidas o expiradas (401)',
        searchProvider: 'none',
        searchConfigured: false,
        llmProvider: 'none',
        llmConfigured: false,
      })
      .mockResolvedValueOnce(CONNECTED_STATUS)
    const catalogsSpy = vi
      .spyOn(settingsApi, 'getAlegraCatalogs')
      .mockResolvedValue(SAMPLE_CATALOGS)
    vi.spyOn(settingsApi, 'getOperationalSettings').mockResolvedValue(INITIAL_DEFAULTS)

    const { wrapper } = await mountSettingsRoute()

    expect(wrapper.text()).toContain('Desconectado')
    expect(catalogsSpy).not.toHaveBeenCalled()

    await wrapper.find('[data-testid="refresh-connections-button"]').trigger('click')
    await flushPromises()
    await flushPromises()

    expect(statusSpy).toHaveBeenCalledTimes(2)
    expect(catalogsSpy).toHaveBeenCalled()
    expect(wrapper.text()).toContain('Droguería y Papelería San Miguel')
    expect(wrapper.find('[data-testid="default-warehouse-select"]').text()).toContain(
      'Bodega Papelería',
    )
  })

  it('displays active multi-model AI routing table (Rápido / Razonamiento / Visión) when AI is configured', async () => {
    vi.spyOn(healthApi, 'getHealth').mockResolvedValue(HEALTHY_RESPONSE)
    vi.spyOn(settingsApi, 'getAlegraStatus').mockResolvedValue({
      ...CONNECTED_STATUS,
      llmProvider: 'gemini',
      llmConfigured: true,
      llmModels: {
        fast: 'gemini-2.5-flash-lite',
        reasoning: 'gemini-2.5-flash',
        vision: 'gemini-2.5-pro',
      },
    })
    vi.spyOn(settingsApi, 'getAlegraCatalogs').mockResolvedValue(SAMPLE_CATALOGS)
    vi.spyOn(settingsApi, 'getOperationalSettings').mockResolvedValue(INITIAL_DEFAULTS)

    const { wrapper } = await mountSettingsRoute()

    const routingTable = wrapper.find('[data-testid="llm-model-routing"]')
    expect(routingTable.exists()).toBe(true)
    expect(routingTable.text()).toContain('Rápido')
    expect(routingTable.text()).toContain('gemini-2.5-flash-lite')
    expect(routingTable.text()).toContain('Razonamiento')
    expect(routingTable.text()).toContain('gemini-2.5-flash')
    expect(routingTable.text()).toContain('Visión')
    expect(routingTable.text()).toContain('gemini-2.5-pro')
  })
})
