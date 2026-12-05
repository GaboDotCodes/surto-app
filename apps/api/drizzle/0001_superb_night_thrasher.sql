CREATE TABLE `app_settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`default_warehouse_id` text,
	`default_price_list_id` text,
	`tax_zero_id` text,
	`tax_five_id` text,
	`tax_nineteen_id` text,
	`metadata_similarity_threshold` real DEFAULT 0.45 NOT NULL,
	`updated_at` text NOT NULL
);
