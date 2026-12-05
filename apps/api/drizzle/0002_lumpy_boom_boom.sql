CREATE TABLE `intake_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`barcode` text NOT NULL,
	`origin` text DEFAULT 'local_draft' NOT NULL,
	`alegra_item_id` text,
	`alegra_lookup_status` text DEFAULT 'idle' NOT NULL,
	`alegra_lookup_error` text,
	`web_enrich_status` text DEFAULT 'idle' NOT NULL,
	`scanned_quantity` integer DEFAULT 1 NOT NULL,
	`synced_quantity` integer DEFAULT 0 NOT NULL,
	`draft_name` text,
	`draft_presentation` text,
	`draft_description` text,
	`draft_sale_price` real,
	`draft_unit_cost` real,
	`draft_tax_id` text,
	`tax_source` text,
	`alegra_snapshot_json` text,
	`web_suggestion_json` text,
	`has_metadata_warning` integer DEFAULT false NOT NULL,
	`approved_changes` integer DEFAULT false NOT NULL,
	`detected_pack_hint_json` text,
	`packaging_rule_id` text,
	`pack_scan_count` integer DEFAULT 0 NOT NULL,
	`sync_status` text DEFAULT 'pending' NOT NULL,
	`sync_error` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `intake_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `intake_lines_session_barcode_unique` ON `intake_lines` (`session_id`,`barcode`);--> statement-breakpoint
CREATE INDEX `intake_lines_session_updated_idx` ON `intake_lines` (`session_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE `intake_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`label` text,
	`status` text DEFAULT 'open' NOT NULL,
	`mode` text DEFAULT 'assisted' NOT NULL,
	`enrich_existing_enabled` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
