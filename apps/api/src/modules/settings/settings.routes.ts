import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { UpdateOperationalSettingsSchema } from '@surto/shared'
import { ApiError } from '../../core/http/error-handler.js'
import type { SettingsService } from './settings.service.js'

export interface SettingsRoutesDeps {
  settingsService: SettingsService
}

export function createSettingsRoutes({ settingsService }: SettingsRoutesDeps) {
  return new Hono()
    .get('/alegra-status', async (c) => {
      const status = await settingsService.getAlegraStatus()
      return c.json(status, 200)
    })
    .get('/alegra-catalogs', async (c) => {
      const catalogs = await settingsService.getAlegraCatalogs()
      return c.json(catalogs, 200)
    })
    .get('/defaults', (c) => {
      const settings = settingsService.getOperationalSettings()
      return c.json(settings, 200)
    })
    .put(
      '/defaults',
      zValidator('json', UpdateOperationalSettingsSchema, (result) => {
        if (!result.success) {
          throw new ApiError(
            400,
            'VALIDATION_ERROR',
            'Los datos de configuración operativa no son válidos',
            result.error.flatten(),
          )
        }
      }),
      (c) => {
        const input = c.req.valid('json')
        const saved = settingsService.updateOperationalSettings(input)
        return c.json(saved, 200)
      },
    )
}
