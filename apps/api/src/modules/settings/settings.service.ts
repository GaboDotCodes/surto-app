import {
  AlegraCatalogsResponseSchema,
  AlegraStatusResponseSchema,
  DEFAULT_METADATA_SIMILARITY_THRESHOLD,
  OperationalSettingsSchema,
  type AlegraCatalogsResponse,
  type AlegraStatusResponse,
  type OperationalSettings,
  type UpdateOperationalSettingsInput,
} from '@surto/shared'
import type { ApiEnv } from '../../config/env.js'
import type { AiAssistantPort } from '../../core/ai/ai-assistant.port.js'
import {
  AlegraAuthError,
  AlegraNotConfiguredError,
  AlegraUpstreamError,
  type AlegraPort,
} from '../../core/alegra/alegra.port.js'
import { ApiError } from '../../core/http/error-handler.js'
import type { SettingsRepository } from './settings.repository.js'

export interface SettingsServiceDeps {
  repository: SettingsRepository
  alegraPort: AlegraPort
  aiAssistantPort?: AiAssistantPort
  env: ApiEnv
}

export interface SettingsService {
  getAlegraStatus(): Promise<AlegraStatusResponse>
  getAlegraCatalogs(): Promise<AlegraCatalogsResponse>
  getOperationalSettings(): OperationalSettings
  updateOperationalSettings(input: UpdateOperationalSettingsInput): OperationalSettings
}

function normalizeOptionalEnvId(value: string): string | null {
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

export function createSettingsService({
  repository,
  alegraPort,
  aiAssistantPort,
  env,
}: SettingsServiceDeps): SettingsService {
  const getProviderFlags = () => {
    const llmConfigured = aiAssistantPort
      ? aiAssistantPort.isConfigured
      : env.LLM_PROVIDER !== 'none' && env.LLM_API_KEY.trim().length > 0
    const llmProvider =
      aiAssistantPort && aiAssistantPort.provider !== 'none'
        ? aiAssistantPort.provider
        : env.LLM_PROVIDER
    const llmModels =
      aiAssistantPort && aiAssistantPort.isConfigured ? aiAssistantPort.models : null

    return {
      searchProvider: env.SEARCH_PROVIDER,
      searchConfigured: env.SEARCH_PROVIDER !== 'none' && env.SEARCH_API_KEY.trim().length > 0,
      llmProvider,
      llmConfigured,
      llmModels,
    }
  }

  return {
    async getAlegraStatus() {
      const providers = getProviderFlags()
      try {
        const company = await alegraPort.getCompany()
        return AlegraStatusResponseSchema.parse({
          connected: true,
          configured: true,
          companyName: company.name,
          companyId: company.id ?? null,
          error: null,
          ...providers,
        })
      } catch (err) {
        if (err instanceof AlegraNotConfiguredError) {
          return AlegraStatusResponseSchema.parse({
            connected: false,
            configured: false,
            companyName: null,
            companyId: null,
            error: null,
            ...providers,
          })
        }

        const safeMessage =
          err instanceof AlegraAuthError || err instanceof AlegraUpstreamError
            ? err.message
            : 'No fue posible validar la conexión con Alegra'

        return AlegraStatusResponseSchema.parse({
          connected: false,
          configured: true,
          companyName: null,
          companyId: null,
          error: safeMessage,
          ...providers,
        })
      }
    },

    async getAlegraCatalogs() {
      try {
        const [warehouses, priceLists, taxes] = await Promise.all([
          alegraPort.getWarehouses(),
          alegraPort.getPriceLists(),
          alegraPort.getTaxes(),
        ])

        return AlegraCatalogsResponseSchema.parse({
          warehouses,
          priceLists,
          taxes,
        })
      } catch (err) {
        if (err instanceof AlegraNotConfiguredError) {
          throw new ApiError(
            503,
            'SERVICE_UNAVAILABLE',
            'Configura ALEGRA_EMAIL y ALEGRA_API_TOKEN en el archivo .env del backend para cargar catálogos de Alegra',
          )
        }
        if (err instanceof AlegraAuthError || err instanceof AlegraUpstreamError) {
          throw new ApiError(502, 'UPSTREAM_ERROR', err.message)
        }
        throw new ApiError(
          502,
          'UPSTREAM_ERROR',
          'No se pudieron cargar los catálogos desde Alegra API v1',
        )
      }
    },

    getOperationalSettings() {
      const saved = repository.findSaved()
      if (saved) {
        return OperationalSettingsSchema.parse(saved)
      }

      return OperationalSettingsSchema.parse({
        defaultWarehouseId: normalizeOptionalEnvId(env.ALEGRA_DEFAULT_WAREHOUSE_ID),
        defaultPriceListId: normalizeOptionalEnvId(env.ALEGRA_DEFAULT_PRICE_LIST_ID),
        taxZeroId: null,
        taxFiveId: null,
        taxNineteenId: normalizeOptionalEnvId(env.ALEGRA_DEFAULT_TAX_ID),
        metadataSimilarityThreshold: DEFAULT_METADATA_SIMILARITY_THRESHOLD,
        updatedAt: null,
      })
    },

    updateOperationalSettings(input) {
      const saved = repository.save(input)
      return OperationalSettingsSchema.parse(saved)
    },
  }
}
