import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import type { HealthResponse } from '@surto/shared'
import App from '@/App.vue'
import * as healthApi from '@/api/healthApi'
import * as orderIntakeApi from '@/api/orderIntakeApi'
import * as settingsApi from '@/api/settingsApi'
import { createAppRouter } from '@/router'

async function mountAppAt(initialRoute = '/addons/order-intake') {
  const router = createAppRouter(createMemoryHistory())
  await router.push(initialRoute)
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
  return { wrapper, router, queryClient }
}

describe('Seam 2 — Addon Shell (Vue 3 4-Layer + provide/inject + TanStack Vue Query)', () => {
  beforeEach(() => {
    vi.spyOn(orderIntakeApi, 'listIntakeSessions').mockResolvedValue({ sessions: [] })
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
    vi.spyOn(settingsApi, 'getOperationalSettings').mockResolvedValue({
      defaultWarehouseId: '1',
      defaultPriceListId: '1',
      taxZeroId: null,
      taxFiveId: null,
      taxNineteenId: null,
      metadataSimilarityThreshold: 0.45,
      updatedAt: null,
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('renders registered modules from @surto/shared and displays live healthy server/SQLite status', async () => {
    const healthyPayload: HealthResponse = {
      status: 'ok',
      service: 'surto-api',
      version: '0.1.0',
      timestamp: '2026-12-05T12:00:00.000Z',
      database: {
        status: 'up',
        migrationsApplied: 1,
      },
    }

    const getHealthSpy = vi.spyOn(healthApi, 'getHealth').mockResolvedValue(healthyPayload)

    const { wrapper, router } = await mountAppAt('/addons/order-intake')

    expect(getHealthSpy).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('Carga Rápida de Pedidos')
    expect(wrapper.text()).toContain('Configuración de Alegra')
    expect(wrapper.text()).toContain('Servidor y SQLite en línea')

    const settingsLink = wrapper.find('a[href="/settings"]')
    expect(settingsLink.exists()).toBe(true)
    await settingsLink.trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.path).toBe('/settings')
    expect(wrapper.text()).toContain('Configuración de Alegra')
  })

  it('shows offline status when backend health check fails and recovers on manual refresh', async () => {
    const healthyPayload: HealthResponse = {
      status: 'ok',
      service: 'surto-api',
      version: '0.1.0',
      timestamp: '2026-12-05T12:05:00.000Z',
      database: {
        status: 'up',
        migrationsApplied: 1,
      },
    }

    const getHealthSpy = vi
      .spyOn(healthApi, 'getHealth')
      .mockRejectedValueOnce(new Error('Network Error'))
      .mockResolvedValueOnce(healthyPayload)

    const { wrapper } = await mountAppAt('/addons/order-intake')

    expect(wrapper.text()).toContain('Sin conexión con el servidor')

    const refreshButton = wrapper.find('[data-testid="refresh-health-button"]')
    expect(refreshButton.exists()).toBe(true)
    await refreshButton.trigger('click')
    await flushPromises()

    expect(getHealthSpy).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('Servidor y SQLite en línea')
  })

  it('shows degraded status when backend reports SQLite down', async () => {
    const degradedPayload: HealthResponse = {
      status: 'degraded',
      service: 'surto-api',
      version: '0.1.0',
      timestamp: '2026-12-05T12:10:00.000Z',
      database: {
        status: 'down',
        migrationsApplied: 0,
      },
    }

    vi.spyOn(healthApi, 'getHealth').mockResolvedValue(degradedPayload)

    const { wrapper } = await mountAppAt('/settings')

    expect(wrapper.text()).toContain('Servidor degradado')
    expect(wrapper.text()).toContain('SQLite local no disponible')
  })
})
