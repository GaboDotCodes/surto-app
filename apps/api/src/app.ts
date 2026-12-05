import { Hono } from 'hono'
import type { ApiEnv } from './config/env.js'
import { AlegraHttpAdapter } from './core/alegra/alegra-http.adapter.js'
import { UnconfiguredAlegraAdapter, type AlegraPort } from './core/alegra/alegra.port.js'
import { errorHandler, notFoundHandler } from './core/http/error-handler.js'
import { createRequestLogger } from './core/http/request-logger.js'
import type { DatabaseClient } from './db/client.js'
import { createHealthRoutes } from './modules/health/health.routes.js'
import { createOrderIntakeRoutes } from './modules/order-intake/order-intake.routes.js'
import { createSettingsRepository } from './modules/settings/settings.repository.js'
import { createSettingsRoutes } from './modules/settings/settings.routes.js'
import { createSettingsService } from './modules/settings/settings.service.js'

export interface AppDependencies {
  dbClient: DatabaseClient
  env: ApiEnv
  alegraPort?: AlegraPort
  version?: string
}

function createDefaultAlegraPort(env: ApiEnv): AlegraPort {
  const email = env.ALEGRA_EMAIL.trim()
  const apiToken = env.ALEGRA_API_TOKEN.trim()
  if (!email || !apiToken) {
    return new UnconfiguredAlegraAdapter()
  }
  return new AlegraHttpAdapter({ email, apiToken })
}

export function createApp({ dbClient, env, alegraPort, version = '0.1.0' }: AppDependencies) {
  const app = new Hono()
  const resolvedAlegraPort = alegraPort ?? createDefaultAlegraPort(env)

  const settingsRepository = createSettingsRepository(dbClient)
  const settingsService = createSettingsService({
    repository: settingsRepository,
    alegraPort: resolvedAlegraPort,
    env,
  })

  app.use('*', createRequestLogger(env.NODE_ENV !== 'test'))
  app.onError(errorHandler)
  app.notFound(notFoundHandler)

  const routes = app
    .route('/api/health', createHealthRoutes({ dbClient, version }))
    .route('/api/settings', createSettingsRoutes({ settingsService }))
    .route('/api/addons/order-intake', createOrderIntakeRoutes({ dbClient }))

  return routes
}

export type AppType = ReturnType<typeof createApp>
