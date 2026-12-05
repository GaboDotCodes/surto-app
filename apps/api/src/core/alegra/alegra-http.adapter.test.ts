import { describe, expect, it, vi } from 'vitest'
import {
  AlegraAuthError,
  AlegraTimeoutError,
  AlegraUpstreamError,
  isAlegraTimeoutError,
} from './alegra.port.js'
import { AlegraHttpAdapter } from './alegra-http.adapter.js'

function jsonResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: {
      'Content-Type': 'application/json',
      ...init.headers,
    },
  })
}

describe('HTTP Edge Contract — AlegraHttpAdapter', () => {
  it('sends HTTP Basic Auth header and JSON Accept header against Alegra API v1', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        id: '1001',
        name: 'Droguería y Papelería San Miguel',
        identification: '900123456-7',
      }),
    )

    const adapter = new AlegraHttpAdapter({
      email: 'tienda@sanmiguel.co',
      apiToken: 'secret-token-123',
      fetch: fetchMock,
      sleep: async () => {},
    })

    const company = await adapter.getCompany()

    expect(company).toEqual({
      id: '1001',
      name: 'Droguería y Papelería San Miguel',
      identification: '900123456-7',
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('https://api.alegra.com/api/v1/company')
    const headers = new Headers(init?.headers)
    const expectedAuth = `Basic ${Buffer.from('tienda@sanmiguel.co:secret-token-123').toString('base64')}`
    expect(headers.get('authorization')).toBe(expectedAuth)
    expect(headers.get('accept')).toBe('application/json')
  })

  it('reads catalogs with mixed legacy numeric and UUID v7 IDs and coerces tax percentages', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse([
          { id: 1, name: 'Principal', status: 'active' },
          { id: '0196b4d2-7a80-7b1a-9f3c-1234567890ab', name: 'Bodega Norte', status: 'active' },
        ]),
      )
      .mockResolvedValueOnce(
        jsonResponse([
          { id: 1, name: 'General', status: 'active', type: 'amount', percentage: null },
          {
            id: '0196b4d2-7a80-7b1a-9f3c-222222222222',
            name: 'Mayorista',
            status: 'active',
            type: 'percentage',
            percentage: '10.5',
          },
        ]),
      )
      .mockResolvedValueOnce(
        jsonResponse([
          { id: '1', name: 'Exento 0%', percentage: '0.00', type: 'IVA', status: 'active' },
          { id: 2, name: 'IVA 5%', percentage: 5, type: 'IVA', status: 'active' },
          {
            id: '0196b4d2-7a80-7b1a-9f3c-333333333333',
            name: 'IVA 19%',
            percentage: '19.00',
            type: 'IVA',
            status: 'active',
          },
        ]),
      )

    const adapter = new AlegraHttpAdapter({
      email: 'tienda@sanmiguel.co',
      apiToken: 'token',
      fetch: fetchMock,
      sleep: async () => {},
    })

    const [warehouses, priceLists, taxes] = await Promise.all([
      adapter.getWarehouses(),
      adapter.getPriceLists(),
      adapter.getTaxes(),
    ])

    expect(warehouses.map((w) => w.id)).toEqual([
      '1',
      '0196b4d2-7a80-7b1a-9f3c-1234567890ab',
    ])
    expect(priceLists.map((p) => p.id)).toEqual([
      '1',
      '0196b4d2-7a80-7b1a-9f3c-222222222222',
    ])
    expect(priceLists[1]?.percentage).toBe(10.5)
    expect(taxes.map((t) => ({ id: t.id, percentage: t.percentage }))).toEqual([
      { id: '1', percentage: 0 },
      { id: '2', percentage: 5 },
      { id: '0196b4d2-7a80-7b1a-9f3c-333333333333', percentage: 19 },
    ])
  })

  it('throttles proactively when X-Rate-Limit-Remaining drops below threshold', async () => {
    const sleepCalls: number[] = []
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse(
          { id: '1', name: 'San Miguel' },
          {
            headers: {
              'X-Rate-Limit-Limit': '150',
              'X-Rate-Limit-Remaining': '4',
              'X-Rate-Limit-Reset': '20',
            },
          },
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          { id: '1', name: 'San Miguel' },
          {
            headers: {
              'X-Rate-Limit-Limit': '150',
              'X-Rate-Limit-Remaining': '140',
              'X-Rate-Limit-Reset': '60',
            },
          },
        ),
      )

    const adapter = new AlegraHttpAdapter({
      email: 'tienda@sanmiguel.co',
      apiToken: 'token',
      fetch: fetchMock,
      sleep: async (ms) => {
        sleepCalls.push(ms)
      },
    })

    await adapter.getCompany()
    expect(sleepCalls).toHaveLength(0)

    await adapter.getCompany()
    expect(sleepCalls).toHaveLength(1)
    expect(sleepCalls[0]).toBeGreaterThan(0)
  })

  it('retries with backoff on HTTP 429 honoring X-Rate-Limit-Reset and on transient 5xx responses', async () => {
    const sleepCalls: number[] = []
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse(
          { message: 'Too Many Requests' },
          {
            status: 429,
            headers: {
              'X-Rate-Limit-Limit': '150',
              'X-Rate-Limit-Remaining': '0',
              'X-Rate-Limit-Reset': '2',
            },
          },
        ),
      )
      .mockResolvedValueOnce(jsonResponse({ message: 'Bad Gateway' }, { status: 502 }))
      .mockResolvedValueOnce(jsonResponse({ id: '1', name: 'San Miguel' }))

    const adapter = new AlegraHttpAdapter({
      email: 'tienda@sanmiguel.co',
      apiToken: 'token',
      fetch: fetchMock,
      sleep: async (ms) => {
        sleepCalls.push(ms)
      },
      baseBackoffMs: 100,
    })

    const company = await adapter.getCompany()
    expect(company.name).toBe('San Miguel')
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(sleepCalls).toHaveLength(2)
    expect(sleepCalls[0]).toBeGreaterThanOrEqual(2000)
    expect(sleepCalls[1]).toBeGreaterThanOrEqual(200)
  })

  it('enforces bounded concurrency of at most 3 simultaneous in-flight requests', async () => {
    let inFlight = 0
    let maxInFlight = 0

    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 15))
      inFlight -= 1
      return jsonResponse({ id: '1', name: 'San Miguel' })
    })

    const adapter = new AlegraHttpAdapter({
      email: 'tienda@sanmiguel.co',
      apiToken: 'token',
      fetch: fetchMock,
      sleep: async () => {},
      maxConcurrency: 3,
    })

    await Promise.all(Array.from({ length: 8 }, () => adapter.getCompany()))

    expect(maxInFlight).toBeLessThanOrEqual(3)
    expect(maxInFlight).toBeGreaterThan(1)
  })

  it('searches items with limit <= 30 and enforces exact trimmed reference matching', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse([
        {
          id: '10',
          name: 'Producto parecido',
          reference: '770205701234599',
          status: 'active',
          price: [{ idPriceList: '1', price: 5000 }],
          tax: [],
        },
        {
          id: '0196b4d2-7a80-7b1a-9f3c-444444444444',
          name: 'Acetaminofén 500mg',
          reference: ' 7702057012345 ',
          status: 'active',
          price: [{ idPriceList: '1', price: 8500 }],
          tax: [{ id: '3', name: 'IVA 19%', percentage: '19.00' }],
        },
      ]),
    )

    const adapter = new AlegraHttpAdapter({
      email: 'tienda@sanmiguel.co',
      apiToken: 'token',
      fetch: fetchMock,
      sleep: async () => {},
    })

    const found = await adapter.findItemByReference('  7702057012345  ')

    expect(found?.id).toBe('0196b4d2-7a80-7b1a-9f3c-444444444444')
    expect(found?.name).toBe('Acetaminofén 500mg')

    const [requestedUrl] = fetchMock.mock.calls[0]!
    const parsedUrl = new URL(String(requestedUrl))
    expect(parsedUrl.pathname).toBe('/api/v1/items')
    expect(parsedUrl.searchParams.get('reference')).toBe('7702057012345')
    expect(Number(parsedUrl.searchParams.get('limit'))).toBeLessThanOrEqual(30)
  })

  it('returns null when Alegra only returns partial reference matches and no exact trimmed match', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse([
        {
          id: '10',
          name: 'Producto con sufijo',
          reference: '770205701234599',
          status: 'active',
          price: [{ idPriceList: '1', price: 5000 }],
          tax: [],
        },
        {
          id: '11',
          name: 'Producto con prefijo',
          reference: '007702057012345',
          status: 'active',
          price: [{ idPriceList: '1', price: 6000 }],
          tax: [],
        },
      ]),
    )

    const adapter = new AlegraHttpAdapter({
      email: 'tienda@sanmiguel.co',
      apiToken: 'token',
      fetch: fetchMock,
      sleep: async () => {},
    })

    const found = await adapter.findItemByReference('7702057012345')
    expect(found).toBeNull()
  })

  it('sends canonical POST /items, PUT /items/{id}, and POST /inventory-adjustments payloads', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({
          id: '0196b4d2-7a80-7b1a-9f3c-555555555555',
          name: 'Ibuprofeno 400mg',
          reference: '7702057000111',
          status: 'active',
          price: [{ idPriceList: '1', price: 9000 }],
          tax: [{ id: '3' }],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          id: '0196b4d2-7a80-7b1a-9f3c-555555555555',
          name: 'Ibuprofeno 400mg x 10',
          reference: '7702057000111',
          status: 'active',
          price: [{ idPriceList: '1', price: 9500 }],
          tax: [{ id: '3' }],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          id: '0196b4d2-7a80-7b1a-9f3c-666666666666',
          date: '2026-12-05',
          observations: 'Sesión de Ingreso #1',
        }),
      )

    const adapter = new AlegraHttpAdapter({
      email: 'tienda@sanmiguel.co',
      apiToken: 'token',
      fetch: fetchMock,
      sleep: async () => {},
    })

    const created = await adapter.createItem({
      name: 'Ibuprofeno 400mg',
      reference: '7702057000111',
      type: 'product',
      price: [{ idPriceList: '1', price: 9000 }],
      tax: [{ id: '3' }],
      inventory: {
        unit: 'unit',
        unitCost: 4500,
        warehouse: [{ id: '1', initialQuantity: 10 }],
      },
    })
    expect(created.id).toBe('0196b4d2-7a80-7b1a-9f3c-555555555555')

    const createPayload = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))
    expect(createPayload.inventory.warehouse).toEqual([{ id: '1', initialQuantity: 10 }])
    expect(createPayload.tax).toEqual([{ id: '3' }])

    const updated = await adapter.updateItem(created.id, {
      name: 'Ibuprofeno 400mg x 10',
      price: [{ idPriceList: '1', price: 9500 }],
    })
    expect(updated.name).toBe('Ibuprofeno 400mg x 10')
    expect(fetchMock.mock.calls[1]?.[1]?.method).toBe('PUT')

    const adjustment = await adapter.createInventoryAdjustment({
      date: '2026-12-05',
      warehouse: { id: '1' },
      observations: 'Sesión de Ingreso #1',
      items: [{ id: created.id, quantity: 5, type: 'in', unitCost: 4500 }],
    })
    expect(adjustment.id).toBe('0196b4d2-7a80-7b1a-9f3c-666666666666')
    const adjPayload = JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body))
    expect(adjPayload.observations).toBe('Sesión de Ingreso #1')
    expect(adjPayload.items).toEqual([
      { id: created.id, quantity: 5, type: 'in', unitCost: 4500 },
    ])
  })

  it('fails fast without retrying on 401/403 auth errors and never leaks secrets in errors', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ message: 'Unauthorized' }, { status: 401 }))
      .mockResolvedValueOnce(jsonResponse({ message: 'Bad Request' }, { status: 400 }))

    const adapter = new AlegraHttpAdapter({
      email: 'tienda@sanmiguel.co',
      apiToken: 'super-secret-token',
      fetch: fetchMock,
      sleep: async () => {},
    })

    await expect(adapter.getCompany()).rejects.toThrow(AlegraAuthError)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    try {
      await adapter.getWarehouses()
    } catch (error) {
      expect(error).toBeInstanceOf(AlegraUpstreamError)
      expect(String(error)).not.toContain('super-secret-token')
      expect(String(error)).not.toContain('tienda@sanmiguel.co')
    }
  })

  it('sends PUT /items/{id} preserving untouched price lists and including status=active on reactivation', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        id: '42',
        name: 'Acetaminofén 500mg Renovado',
        reference: '7702057000111',
        description: 'Descripción actualizada',
        status: 'active',
        price: [
          { idPriceList: '1', price: 9800 },
          { idPriceList: '2', price: 8900 },
        ],
        tax: [{ id: '3' }],
      }),
    )

    const adapter = new AlegraHttpAdapter({
      email: 'tienda@sanmiguel.co',
      apiToken: 'token',
      fetch: fetchMock,
      sleep: async () => {},
    })

    const updated = await adapter.updateItem('42', {
      name: 'Acetaminofén 500mg Renovado',
      description: 'Descripción actualizada',
      status: 'active',
      price: [
        { idPriceList: '1', price: 9800 },
        { idPriceList: '2', price: 8900 },
      ],
    })

    expect(updated.status).toBe('active')
    expect(updated.price).toEqual([
      { idPriceList: '1', price: 9800 },
      { idPriceList: '2', price: 8900 },
    ])

    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('https://api.alegra.com/api/v1/items/42')
    expect(init?.method).toBe('PUT')
    expect(JSON.parse(String(init?.body))).toEqual({
      name: 'Acetaminofén 500mg Renovado',
      description: 'Descripción actualizada',
      status: 'active',
      price: [
        { idPriceList: '1', price: 9800 },
        { idPriceList: '2', price: 8900 },
      ],
    })
  })

  it('classifies AbortError and HTTP 504 as AlegraTimeoutError without blindly retrying non-idempotent POST writes', async () => {
    const abortError = new DOMException('The operation was aborted', 'AbortError')
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(abortError)
      .mockResolvedValueOnce(jsonResponse({ message: 'Gateway Timeout' }, { status: 504 }))

    const adapter = new AlegraHttpAdapter({
      email: 'tienda@sanmiguel.co',
      apiToken: 'token',
      fetch: fetchMock,
      sleep: async () => {},
      maxRetries: 3,
    })

    let createErr: unknown
    try {
      await adapter.createItem({
        name: 'Vitamina C',
        reference: '7702057999001',
        type: 'product',
        price: [{ idPriceList: '1', price: 12000 }],
        inventory: {
          unit: 'unit',
          unitCost: 7000,
          warehouse: [{ id: '1', initialQuantity: 3 }],
        },
      })
    } catch (err) {
      createErr = err
    }

    expect(createErr).toBeInstanceOf(AlegraTimeoutError)
    expect(isAlegraTimeoutError(createErr)).toBe(true)
    expect((createErr as AlegraTimeoutError).isTimeout).toBe(true)
    // Must not blindly retry POST /items after an ambiguous timeout
    expect(fetchMock).toHaveBeenCalledTimes(1)

    let adjErr: unknown
    try {
      await adapter.createInventoryAdjustment({
        date: '2026-12-05',
        warehouse: { id: '1' },
        observations: 'Surto - Sesión Pedido (abcd1234)',
        items: [{ id: '10', quantity: 5, type: 'in', unitCost: 3000 }],
      })
    } catch (err) {
      adjErr = err
    }

    expect(adjErr).toBeInstanceOf(AlegraTimeoutError)
    expect(isAlegraTimeoutError(adjErr)).toBe(true)
    expect((adjErr as AlegraTimeoutError).statusCode).toBe(504)
    // Must not blindly retry POST /inventory-adjustments after HTTP 504
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('never retries non-idempotent POST /items or POST /inventory-adjustments on 5xx or network errors (while GET still retries)', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      // 1. POST /items -> HTTP 500 (must fail immediately after 1 attempt)
      .mockResolvedValueOnce(jsonResponse({ message: 'Internal Server Error' }, { status: 500 }))
      // 2. POST /inventory-adjustments -> network error (must fail immediately after 1 attempt)
      .mockRejectedValueOnce(new TypeError('fetch failed: ECONNRESET'))
      // 3. GET /company -> network error then 200 (GET retries)
      .mockRejectedValueOnce(new TypeError('fetch failed: transient socket'))
      .mockResolvedValueOnce(jsonResponse({ id: '1', name: 'San Miguel' }))

    const adapter = new AlegraHttpAdapter({
      email: 'tienda@sanmiguel.co',
      apiToken: 'token',
      fetch: fetchMock,
      sleep: async () => {},
      maxRetries: 3,
    })

    await expect(
      adapter.createItem({
        name: 'Vitamina D',
        reference: '7702057999002',
        type: 'product',
        price: [{ idPriceList: '1', price: 18000 }],
        inventory: {
          unit: 'unit',
          unitCost: 11000,
          warehouse: [{ id: '1', initialQuantity: 2 }],
        },
      }),
    ).rejects.toThrow(AlegraUpstreamError)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await expect(
      adapter.createInventoryAdjustment({
        date: '2026-12-05',
        warehouse: { id: '1' },
        observations: 'Surto - Sesión Pedido (abcd1234)',
        items: [{ id: '10', quantity: 5, type: 'in', unitCost: 3000 }],
      }),
    ).rejects.toThrow(AlegraUpstreamError)
    expect(fetchMock).toHaveBeenCalledTimes(2)

    const company = await adapter.getCompany()
    expect(company.name).toBe('San Miguel')
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })
})
