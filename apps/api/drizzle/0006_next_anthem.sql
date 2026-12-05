CREATE TABLE `packaging_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`pack_barcode` text NOT NULL,
	`target_barcode` text NOT NULL,
	`alegra_item_id` text,
	`units_per_pack` integer NOT NULL,
	`label` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `packaging_rules_pack_barcode_unique` ON `packaging_rules` (`pack_barcode`);--> statement-breakpoint
CREATE INDEX `packaging_rules_target_barcode_idx` ON `packaging_rules` (`target_barcode`);