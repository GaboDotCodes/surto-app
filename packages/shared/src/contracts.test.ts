import { describe, expect, it } from 'vitest'
import {
  ADDON_REGISTRY,
  AddonMetadataSchema,
  AlegraIdSchema,
  ApiErrorResponseSchema,
  HealthResponseSchema,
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
})
