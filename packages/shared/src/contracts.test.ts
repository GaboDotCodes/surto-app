import { describe, expect, it } from 'vitest'
import {
  ADDON_REGISTRY,
  AddonMetadataSchema,
  AlegraCatalogsResponseSchema,
  AlegraCompanySchema,
  AlegraIdSchema,
  AlegraItemSchema,
  AlegraPriceListSchema,
  AlegraStatusResponseSchema,
  AlegraTaxSchema,
  AlegraWarehouseSchema,
  ApiErrorResponseSchema,
  DEFAULT_METADATA_SIMILARITY_THRESHOLD,
  HealthResponseSchema,
  OperationalSettingsSchema,
  UpdateOperationalSettingsSchema,
} from './index.js'

describe('@surto/shared contracts', () => {
  it('validates HealthResponseSchema with database connectivity metadata', () => {
    const parsed = HealthResponseSchema.parse({
      status: 'ok',
      service: 'surto-api',
      version: '0.1.0',
      timestamp: '2026-12-05T12:00:00.000Z',
      database: {
        status: 'up',
        migrationsApplied: 1,
      },
    })

    expect(parsed.status).toBe('ok')
    expect(parsed.database.status).toBe('up')
    expect(parsed.database.migrationsApplied).toBe(1)

    expect(() =>
      HealthResponseSchema.parse({
        status: 'unknown',
        service: 'surto-api',
      }),
    ).toThrow()
  })

  it('registers Carga Rápida de Pedidos and Configuración de Alegra in ADDON_REGISTRY', () => {
    for (const entry of ADDON_REGISTRY) {
      expect(() => AddonMetadataSchema.parse(entry)).not.toThrow()
    }

    const orderIntake = ADDON_REGISTRY.find((entry) => entry.id === 'order-intake')
    const settings = ADDON_REGISTRY.find((entry) => entry.id === 'settings')

    expect(orderIntake).toMatchObject({
      id: 'order-intake',
      name: 'Carga Rápida de Pedidos',
      route: '/addons/order-intake',
      kind: 'addon',
      status: 'active',
    })

    expect(settings).toMatchObject({
      id: 'settings',
      name: 'Configuración de Alegra',
      route: '/settings',
      kind: 'system',
      status: 'active',
    })
  })

  it('coerces Alegra IDs to non-empty strings supporting legacy numeric IDs and UUID v7', () => {
    expect(AlegraIdSchema.parse(1)).toBe('1')
    expect(AlegraIdSchema.parse(' 42 ')).toBe('42')
    expect(AlegraIdSchema.parse('0196b4d2-7a80-7b1a-9f3c-1234567890ab')).toBe(
      '0196b4d2-7a80-7b1a-9f3c-1234567890ab',
    )
    expect(() => AlegraIdSchema.parse('   ')).toThrow()
  })

  it('validates standard ApiErrorResponseSchema payloads', () => {
    const parsed = ApiErrorResponseSchema.parse({
      error: {
        code: 'NOT_FOUND',
        message: 'Recurso no encontrado',
      },
    })
    expect(parsed.error.code).toBe('NOT_FOUND')
  })

  it('validates Alegra catalogs with mixed legacy numeric and UUID v7 IDs and coerces tax percentage', () => {
    const warehouse = AlegraWarehouseSchema.parse({
      id: '0196b4d2-7a80-7b1a-9f3c-1234567890ab',
      name: 'Bodega Principal',
      status: 'active',
    })
    expect(warehouse.id).toBe('0196b4d2-7a80-7b1a-9f3c-1234567890ab')

    const priceList = AlegraPriceListSchema.parse({
      id: 1,
      name: 'General',
      status: 'active',
      type: 'amount',
      percentage: null,
    })
    expect(priceList.id).toBe('1')

    const taxFromString = AlegraTaxSchema.parse({
      id: '3',
      name: 'IVA 19%',
      percentage: '19.00',
      type: 'IVA',
      status: 'active',
      deductible: true,
    })
    expect(taxFromString.percentage).toBe(19)

    const taxFromNumber = AlegraTaxSchema.parse({
      id: 5,
      name: 'IVA 5%',
      percentage: 5,
      status: 'active',
    })
    expect(taxFromNumber.id).toBe('5')
    expect(taxFromNumber.percentage).toBe(5)

    const company = AlegraCompanySchema.parse({
      id: 1001,
      name: 'Droguería y Papelería San Miguel',
      identification: '900123456-7',
    })
    expect(company.id).toBe('1001')

    const catalogs = AlegraCatalogsResponseSchema.parse({
      warehouses: [warehouse],
      priceLists: [priceList],
      taxes: [taxFromString, taxFromNumber],
    })
    expect(catalogs.taxes).toHaveLength(2)
  })

  it('validates AlegraItemSchema with price lists, taxes, inventory, and status', () => {
    const item = AlegraItemSchema.parse({
      id: '0196b4d2-7a80-7b1a-9f3c-999999999999',
      name: 'Acetaminofén 500mg Caja x 10',
      reference: '7702057012345',
      description: 'Analgésico oral',
      status: 'active',
      price: [{ idPriceList: 1, price: '8500' }],
      tax: [{ id: 3, name: 'IVA 19%', percentage: '19.00' }],
      inventory: {
        unit: 'unit',
        unitCost: '4200',
        availableQuantity: 25,
        warehouses: [{ id: '1', name: 'Principal', availableQuantity: 25 }],
      },
    })

    expect(item.id).toBe('0196b4d2-7a80-7b1a-9f3c-999999999999')
    expect(item.price[0]).toEqual({ idPriceList: '1', price: 8500 })
    expect(item.tax[0]?.id).toBe('3')
    expect(item.inventory?.unitCost).toBe(4200)
  })

  it('validates AlegraStatusResponseSchema and OperationalSettingsSchema defaults', () => {
    const status = AlegraStatusResponseSchema.parse({
      connected: true,
      configured: true,
      companyName: 'Droguería y Papelería San Miguel',
      companyId: '1001',
      error: null,
      searchProvider: 'serper',
      searchConfigured: true,
      llmProvider: 'none',
      llmConfigured: false,
    })
    expect(status.connected).toBe(true)

    const settings = OperationalSettingsSchema.parse({
      defaultWarehouseId: '1',
      defaultPriceListId: '1',
      taxZeroId: null,
      taxFiveId: '2',
      taxNineteenId: '3',
    })
    expect(settings.metadataSimilarityThreshold).toBe(DEFAULT_METADATA_SIMILARITY_THRESHOLD)
    expect(settings.metadataSimilarityThreshold).toBe(0.45)

    const update = UpdateOperationalSettingsSchema.parse({
      defaultWarehouseId: '0196b4d2-7a80-7b1a-9f3c-1234567890ab',
      defaultPriceListId: '1',
      taxZeroId: '',
      taxFiveId: '2',
      taxNineteenId: '3',
      metadataSimilarityThreshold: 0.6,
    })
    expect(update.taxZeroId).toBeNull()
    expect(update.metadataSimilarityThreshold).toBe(0.6)

    expect(() =>
      UpdateOperationalSettingsSchema.parse({
        defaultWarehouseId: '1',
        defaultPriceListId: '1',
        taxZeroId: null,
        taxFiveId: null,
        taxNineteenId: null,
        metadataSimilarityThreshold: 1.5,
      }),
    ).toThrow()
  })
})
