import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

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

export const intakeSessions = sqliteTable('intake_sessions', {
  id: text('id').primaryKey(),
  label: text('label'),
  status: text('status').notNull().default('open'),
  mode: text('mode').notNull().default('assisted'),
  enrichExistingEnabled: integer('enrich_existing_enabled', { mode: 'boolean' })
    .notNull()
    .default(false),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const intakeLines = sqliteTable(
  'intake_lines',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => intakeSessions.id, { onDelete: 'cascade' }),
    barcode: text('barcode').notNull(),
    origin: text('origin').notNull().default('local_draft'),
    alegraItemId: text('alegra_item_id'),
    alegraLookupStatus: text('alegra_lookup_status').notNull().default('idle'),
    alegraLookupError: text('alegra_lookup_error'),
    webEnrichStatus: text('web_enrich_status').notNull().default('idle'),
    scannedQuantity: integer('scanned_quantity').notNull().default(1),
    syncedQuantity: integer('synced_quantity').notNull().default(0),
    draftName: text('draft_name'),
    draftPresentation: text('draft_presentation'),
    draftDescription: text('draft_description'),
    draftSalePrice: real('draft_sale_price'),
    draftUnitCost: real('draft_unit_cost'),
    draftTaxId: text('draft_tax_id'),
    taxSource: text('tax_source'),
    alegraSnapshotJson: text('alegra_snapshot_json'),
    webSuggestionJson: text('web_suggestion_json'),
    hasMetadataWarning: integer('has_metadata_warning', { mode: 'boolean' })
      .notNull()
      .default(false),
    approvedChanges: integer('approved_changes', { mode: 'boolean' }).notNull().default(false),
    detectedPackHintJson: text('detected_pack_hint_json'),
    packagingRuleId: text('packaging_rule_id'),
    packScanCount: integer('pack_scan_count').notNull().default(0),
    syncStatus: text('sync_status').notNull().default('pending'),
    syncError: text('sync_error'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('intake_lines_session_barcode_unique').on(table.sessionId, table.barcode),
    index('intake_lines_session_updated_idx').on(table.sessionId, table.updatedAt),
  ],
)

export const backgroundJobs = sqliteTable(
  'background_jobs',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => intakeSessions.id, { onDelete: 'cascade' }),
    lineId: text('line_id')
      .notNull()
      .references(() => intakeLines.id, { onDelete: 'cascade' }),
    barcode: text('barcode').notNull(),
    jobType: text('job_type').notNull(),
    status: text('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('background_jobs_session_barcode_type_unique').on(
      table.sessionId,
      table.barcode,
      table.jobType,
    ),
    index('background_jobs_status_created_idx').on(table.status, table.createdAt),
  ],
)

export const syncBatches = sqliteTable(
  'sync_batches',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => intakeSessions.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('pending'),
    alegraAdjustmentId: text('alegra_adjustment_id'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [index('sync_batches_session_created_idx').on(table.sessionId, table.createdAt)],
)

export const syncBatchItems = sqliteTable(
  'sync_batch_items',
  {
    id: text('id').primaryKey(),
    batchId: text('batch_id')
      .notNull()
      .references(() => syncBatches.id, { onDelete: 'cascade' }),
    lineId: text('line_id')
      .notNull()
      .references(() => intakeLines.id, { onDelete: 'cascade' }),
    barcode: text('barcode').notNull(),
    action: text('action').notNull(),
    status: text('status').notNull().default('pending'),
    alegraItemId: text('alegra_item_id'),
    quantityDelta: integer('quantity_delta').notNull().default(0),
    unitCost: real('unit_cost'),
    errorMessage: text('error_message'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [index('sync_batch_items_batch_created_idx').on(table.batchId, table.createdAt)],
)

export const productLookupCache = sqliteTable(
  'product_lookup_cache',
  {
    barcode: text('barcode').primaryKey(),
    provider: text('provider').notNull(),
    payloadJson: text('payload_json').notNull(),
    fetchedAt: text('fetched_at').notNull(),
    expiresAt: text('expires_at').notNull(),
  },
  (table) => [index('product_lookup_cache_expires_idx').on(table.expiresAt)],
)

export const packagingRules = sqliteTable(
  'packaging_rules',
  {
    id: text('id').primaryKey(),
    packBarcode: text('pack_barcode').notNull(),
    targetBarcode: text('target_barcode').notNull(),
    alegraItemId: text('alegra_item_id'),
    unitsPerPack: integer('units_per_pack').notNull(),
    label: text('label'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('packaging_rules_pack_barcode_unique').on(table.packBarcode),
    index('packaging_rules_target_barcode_idx').on(table.targetBarcode),
  ],
)
