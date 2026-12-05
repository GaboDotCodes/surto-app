import { Hono } from 'hono'
import type { ApiEnv } from './config/env.js'
import { AlegraHttpAdapter } from './core/alegra/alegra-http.adapter.js'
import { UnconfiguredAlegraAdapter, type AlegraPort } from './core/alegra/alegra.port.js'
import {
  createSessionEventBus,
  type SessionEventBus,
} from './core/events/session-event-bus.js'
import { errorHandler, notFoundHandler } from './core/http/error-handler.js'
import { createRequestLogger } from './core/http/request-logger.js'
import { createIntakeWorker, type IntakeWorker } from './core/queue/intake-worker.js'
import type { DatabaseClient } from './db/client.js'
import { createHealthRoutes } from './modules/health/health.routes.js'
import { createOrderIntakeRoutes } from './modules/order-intake/order-intake.routes.js'
import { createSyncBatchService } from './modules/order-intake/sync-batch.service.js'
import { createSettingsRepository } from './modules/settings/settings.repository.js'
import { createSettingsRoutes } from './modules/settings/settings.routes.js'
import { createSettingsService } from './modules/settings/settings.service.js'

export interface AppDependencies {
  dbClient: DatabaseClient
  env: ApiEnv
  alegraPort?: AlegraPort
  eventBus?: SessionEventBus
  worker?: IntakeWorker
  autoStartWorker?: boolean
  sseHeartbeatIntervalMs?: number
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

export function createAppRuntime({
  dbClient,
  env,
  alegraPort,
  eventBus,
  worker,
  autoStartWorker = true,
  sseHeartbeatIntervalMs,
  version = '0.1.0',
}: AppDependencies) {
  const app = new Hono()
  const resolvedAlegraPort = alegraPort ?? createDefaultAlegraPort(env)
  const resolvedEventBus = eventBus ?? createSessionEventBus()
  const resolvedWorker =
    worker ??
    createIntakeWorker({
      dbClient,
      alegraPort: resolvedAlegraPort,
      eventBus: resolvedEventBus,
    })

  if (autoStartWorker) {
    resolvedWorker.start()
  }

  const settingsRepository = createSettingsRepository(dbClient)
  const settingsService = createSettingsService({
    repository: settingsRepository,
    alegraPort: resolvedAlegraPort,
    env,
  })
  const syncBatchService = createSyncBatchService({
    dbClient,
    alegraPort: resolvedAlegraPort,
    settingsService,
    eventBus: resolvedEventBus,
  })

  app.use('*', createRequestLogger(env.NODE_ENV !== 'test'))
  app.onError(errorHandler)
  app.notFound(notFoundHandler)

  const routes = app
    .route('/api/health', createHealthRoutes({ dbClient, version }))
    .route('/api/settings', createSettingsRoutes({ settingsService }))
    .route(
      '/api/addons/order-intake',
      createOrderIntakeRoutes({
        dbClient,
        worker: resolvedWorker,
        eventBus: resolvedEventBus,
        syncBatchService,
        sseHeartbeatIntervalMs,
      }),
    )

  return {
    app: routes,
    worker: resolvedWorker,
    eventBus: resolvedEventBus,
    alegraPort: resolvedAlegraPort,
  }
}

export function createApp(deps: AppDependencies) {
  return createAppRuntime(deps).app
}

export type AppRuntime = ReturnType<typeof createAppRuntime>
export type AppType = ReturnType<typeof createApp>
