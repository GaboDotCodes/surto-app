CREATE TABLE `product_lookup_cache` (
	`barcode` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`payload_json` text NOT NULL,
	`fetched_at` text NOT NULL,
	`expires_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `product_lookup_cache_expires_idx` ON `product_lookup_cache` (`expires_at`);