import { Hono } from 'hono'
import type { ApiEnv } from './config/env.js'
import type { DatabaseClient } from './db/client.js'
import { errorHandler, notFoundHandler } from './core/http/error-handler.js'
import { createRequestLogger } from './core/http/request-logger.js'
import { createHealthRoutes } from './modules/health/health.routes.js'
import { createOrderIntakeRoutes } from './modules/order-intake/order-intake.routes.js'

export interface AppDependencies {
  dbClient: DatabaseClient
  env: ApiEnv
  version?: string
}

export function createApp({ dbClient, env, version = '0.1.0' }: AppDependencies) {
  const app = new Hono()

  app.use('*', createRequestLogger(env.NODE_ENV !== 'test'))
  app.onError(errorHandler)
  app.notFound(notFoundHandler)

  const routes = app
    .route('/api/health', createHealthRoutes({ dbClient, version }))
    .route('/api/addons/order-intake', createOrderIntakeRoutes({ dbClient }))

  return routes
}

export type AppType = ReturnType<typeof createApp>
