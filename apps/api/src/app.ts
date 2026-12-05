import { Hono } from 'hono'
import type { ApiEnv } from './config/env.js'
import {
  NoneAiAdapter,
  resolveDefaultAiModels,
  type AiAssistantPort,
} from './core/ai/ai-assistant.port.js'
import { GeminiAiAdapter } from './core/ai/gemini-ai.adapter.js'
import { OpenAiAdapter } from './core/ai/openai-ai.adapter.js'
import { AlegraHttpAdapter } from './core/alegra/alegra-http.adapter.js'
import { UnconfiguredAlegraAdapter, type AlegraPort } from './core/alegra/alegra.port.js'
import {
  createSessionEventBus,
  type SessionEventBus,
} from './core/events/session-event-bus.js'
import { errorHandler, notFoundHandler } from './core/http/error-handler.js'
import { createRequestLogger } from './core/http/request-logger.js'
import { CachedProductLookupAdapter } from './core/lookup/cached-lookup.adapter.js'
import {
  NoneProductLookupAdapter,
  type ProductLookupPort,
} from './core/lookup/product-lookup.port.js'
import { SerperLookupAdapter } from './core/lookup/serper-lookup.adapter.js'
import { TavilyLookupAdapter } from './core/lookup/tavily-lookup.adapter.js'
import { createIntakeWorker, type IntakeWorker } from './modules/order-intake/intake-worker.js'
import type { DatabaseClient } from './db/client.js'
import { createHealthRoutes } from './modules/health/health.routes.js'
import { createInvoiceService } from './modules/order-intake/invoice.service.js'
import { createOrderIntakeRoutes } from './modules/order-intake/order-intake.routes.js'
import { createPackagingRulesService } from './modules/order-intake/packaging-rules.service.js'
import { createSyncBatchService } from './modules/order-intake/sync-batch.service.js'
import { createSettingsRepository } from './modules/settings/settings.repository.js'
import { createSettingsRoutes } from './modules/settings/settings.routes.js'
import { createSettingsService } from './modules/settings/settings.service.js'

export interface AppDependencies {
  dbClient: DatabaseClient
  env: ApiEnv
  alegraPort?: AlegraPort
  productLookupPort?: ProductLookupPort
  aiAssistantPort?: AiAssistantPort
  eventBus?: SessionEventBus
  worker?: IntakeWorker
  autoStartWorker?: boolean
  sseHeartbeatIntervalMs?: number
  now?: () => Date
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

function createDefaultProductLookupPort(env: ApiEnv, now?: () => Date): ProductLookupPort {
  const apiKey = env.SEARCH_API_KEY.trim()
  if (!apiKey || env.SEARCH_PROVIDER === 'none') {
    return new NoneProductLookupAdapter()
  }
  if (env.SEARCH_PROVIDER === 'serper') {
    return new SerperLookupAdapter({ apiKey, now })
  }
  if (env.SEARCH_PROVIDER === 'tavily') {
    return new TavilyLookupAdapter({ apiKey, now })
  }
  return new NoneProductLookupAdapter()
}

function createDefaultAiAssistantPort(env: ApiEnv): AiAssistantPort {
  const apiKey = env.LLM_API_KEY.trim()
  if (!apiKey || env.LLM_PROVIDER === 'none') {
    return new NoneAiAdapter()
  }
  const modelOverrides = {
    fast: env.LLM_MODEL_FAST,
    reasoning: env.LLM_MODEL_REASONING,
    vision: env.LLM_MODEL_VISION,
  }
  if (env.LLM_PROVIDER === 'gemini') {
    return new GeminiAiAdapter({
      apiKey,
      models: resolveDefaultAiModels('gemini', modelOverrides),
    })
  }
  if (env.LLM_PROVIDER === 'openai') {
    return new OpenAiAdapter({
      apiKey,
      models: resolveDefaultAiModels('openai', modelOverrides),
    })
  }
  return new NoneAiAdapter()
}

function wrapWithLookupCache(
  dbClient: DatabaseClient,
  port: ProductLookupPort,
  now?: () => Date,
): ProductLookupPort {
  if (port instanceof CachedProductLookupAdapter || port instanceof NoneProductLookupAdapter) {
    return port
  }
  return new CachedProductLookupAdapter({ dbClient, inner: port, now })
}

export function createAppRuntime({
  dbClient,
  env,
  alegraPort,
  productLookupPort,
  aiAssistantPort,
  eventBus,
  worker,
  autoStartWorker = true,
  sseHeartbeatIntervalMs,
  now,
  version = '0.1.0',
}: AppDependencies) {
  const app = new Hono()
  const resolvedAlegraPort = alegraPort ?? createDefaultAlegraPort(env)
  const rawProductLookupPort = productLookupPort ?? createDefaultProductLookupPort(env, now)
  const resolvedProductLookupPort = wrapWithLookupCache(dbClient, rawProductLookupPort, now)
  const resolvedAiAssistantPort = aiAssistantPort ?? createDefaultAiAssistantPort(env)
  const resolvedEventBus = eventBus ?? createSessionEventBus()

  const settingsRepository = createSettingsRepository(dbClient)
  const settingsService = createSettingsService({
    repository: settingsRepository,
    alegraPort: resolvedAlegraPort,
    aiAssistantPort: resolvedAiAssistantPort,
    env,
  })

  const resolvedWorker =
    worker ??
    createIntakeWorker({
      dbClient,
      alegraPort: resolvedAlegraPort,
      productLookupPort: resolvedProductLookupPort,
      aiAssistantPort: resolvedAiAssistantPort,
      getOperationalSettings: () => settingsService.getOperationalSettings(),
      getMetadataSimilarityThreshold: () =>
        settingsService.getOperationalSettings().metadataSimilarityThreshold,
      eventBus: resolvedEventBus,
    })

  if (autoStartWorker) {
    resolvedWorker.start()
  }

  const syncBatchService = createSyncBatchService({
    dbClient,
    alegraPort: resolvedAlegraPort,
    settingsService,
    eventBus: resolvedEventBus,
  })

  const packagingRulesService = createPackagingRulesService({
    dbClient,
    alegraPort: resolvedAlegraPort,
    eventBus: resolvedEventBus,
    worker: resolvedWorker,
  })

  const invoiceService = createInvoiceService({
    dbClient,
    settingsService,
    eventBus: resolvedEventBus,
    aiAssistantPort: resolvedAiAssistantPort,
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
        packagingRulesService,
        invoiceService,
        sseHeartbeatIntervalMs,
      }),
    )

  return {
    app: routes,
    worker: resolvedWorker,
    eventBus: resolvedEventBus,
    alegraPort: resolvedAlegraPort,
    productLookupPort: resolvedProductLookupPort,
    aiAssistantPort: resolvedAiAssistantPort,
  }
}

export function createApp(deps: AppDependencies) {
  return createAppRuntime(deps).app
}

export type AppRuntime = ReturnType<typeof createAppRuntime>
export type AppType = ReturnType<typeof createApp>
