import { eq } from 'drizzle-orm'
import type { OperationalSettings, UpdateOperationalSettingsInput } from '@surto/shared'
import type { DatabaseClient } from '../../db/client.js'
import { appSettings } from '../../db/schema.js'

const SETTINGS_SINGLETON_ID = 1

export interface SettingsRepository {
  findSaved(): OperationalSettings | null
  save(input: UpdateOperationalSettingsInput): OperationalSettings
}

export function createSettingsRepository(dbClient: DatabaseClient): SettingsRepository {
  return {
    findSaved() {
      const row = dbClient.db
        .select()
        .from(appSettings)
        .where(eq(appSettings.id, SETTINGS_SINGLETON_ID))
        .get()

      if (!row) {
        return null
      }

      return {
        defaultWarehouseId: row.defaultWarehouseId,
        defaultPriceListId: row.defaultPriceListId,
        taxZeroId: row.taxZeroId,
        taxFiveId: row.taxFiveId,
        taxNineteenId: row.taxNineteenId,
        metadataSimilarityThreshold: row.metadataSimilarityThreshold,
        updatedAt: row.updatedAt,
      }
    },

    save(input) {
      const updatedAt = new Date().toISOString()

      dbClient.db
        .insert(appSettings)
        .values({
          id: SETTINGS_SINGLETON_ID,
          defaultWarehouseId: input.defaultWarehouseId,
          defaultPriceListId: input.defaultPriceListId,
          taxZeroId: input.taxZeroId,
          taxFiveId: input.taxFiveId,
          taxNineteenId: input.taxNineteenId,
          metadataSimilarityThreshold: input.metadataSimilarityThreshold,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: appSettings.id,
          set: {
            defaultWarehouseId: input.defaultWarehouseId,
            defaultPriceListId: input.defaultPriceListId,
            taxZeroId: input.taxZeroId,
            taxFiveId: input.taxFiveId,
            taxNineteenId: input.taxNineteenId,
            metadataSimilarityThreshold: input.metadataSimilarityThreshold,
            updatedAt,
          },
        })
        .run()

      return {
        defaultWarehouseId: input.defaultWarehouseId,
        defaultPriceListId: input.defaultPriceListId,
        taxZeroId: input.taxZeroId,
        taxFiveId: input.taxFiveId,
        taxNineteenId: input.taxNineteenId,
        metadataSimilarityThreshold: input.metadataSimilarityThreshold,
        updatedAt,
      }
    },
  }
}
