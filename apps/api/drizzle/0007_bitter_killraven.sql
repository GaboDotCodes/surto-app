CREATE TABLE `supplier_invoice_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`invoice_id` text NOT NULL,
	`line_number` text,
	`supplier_sku` text,
	`gtin` text,
	`description` text NOT NULL,
	`invoiced_quantity` real NOT NULL,
	`unit_cost` real NOT NULL,
	`tax_percent` real DEFAULT 0 NOT NULL,
	`matched_intake_line_id` text,
	`match_type` text DEFAULT 'unmatched' NOT NULL,
	`prorated_unit_cost` real,
	`applied_units_per_pack` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`invoice_id`) REFERENCES `supplier_invoices`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`matched_intake_line_id`) REFERENCES `intake_lines`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `supplier_invoice_lines_invoice_idx` ON `supplier_invoice_lines` (`invoice_id`);--> statement-breakpoint
CREATE INDEX `supplier_invoice_lines_matched_line_idx` ON `supplier_invoice_lines` (`matched_intake_line_id`);--> statement-breakpoint
CREATE TABLE `supplier_invoices` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`source_type` text NOT NULL,
	`file_name` text NOT NULL,
	`supplier_id` text,
	`supplier_name` text,
	`invoice_number` text,
	`issue_date` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `intake_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `supplier_invoices_session_unique` ON `supplier_invoices` (`session_id`);--> statement-breakpoint
CREATE TABLE `supplier_sku_mappings` (
	`id` text PRIMARY KEY NOT NULL,
	`supplier_id` text NOT NULL,
	`supplier_sku` text NOT NULL,
	`barcode` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `supplier_sku_mappings_supplier_sku_unique` ON `supplier_sku_mappings` (`supplier_id`,`supplier_sku`);--> statement-breakpoint
CREATE INDEX `supplier_sku_mappings_barcode_idx` ON `supplier_sku_mappings` (`barcode`);