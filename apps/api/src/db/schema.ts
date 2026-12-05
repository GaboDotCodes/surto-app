import { integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const systemMeta = sqliteTable('system_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/**
 * Operational defaults persisted locally in SQLite (singleton row id = 1).
 * Credentials and API secrets are NEVER stored in this table.
 */
export const appSettings = sqliteTable('app_settings', {
  id: integer('id').primaryKey(),
  defaultWarehouseId: text('default_warehouse_id'),
  defaultPriceListId: text('default_price_list_id'),
  taxZeroId: text('tax_zero_id'),
  taxFiveId: text('tax_five_id'),
  taxNineteenId: text('tax_nineteen_id'),
  metadataSimilarityThreshold: real('metadata_similarity_threshold').notNull().default(0.45),
  updatedAt: text('updated_at').notNull(),
})
