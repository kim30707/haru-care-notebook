CREATE TABLE `family_book` (
	`id` integer PRIMARY KEY NOT NULL,
	`revision` integer NOT NULL,
	`content` text NOT NULL,
	CONSTRAINT "single_family_book" CHECK("family_book"."id"=1)
);
--> statement-breakpoint
CREATE TABLE `family_change` (
	`id` integer PRIMARY KEY NOT NULL,
	`revision` integer NOT NULL,
	CONSTRAINT "single_family_change" CHECK("family_change"."id"=1)
);
--> statement-breakpoint
CREATE TABLE `family_fact` (
	`day` text NOT NULL,
	`key` text NOT NULL,
	`value` text NOT NULL,
	PRIMARY KEY(`day`, `key`)
);
--> statement-breakpoint
CREATE TABLE `family_media` (
	`id` text PRIMARY KEY NOT NULL,
	`day` text NOT NULL,
	`object_key` text NOT NULL,
	`mime` text NOT NULL,
	`name` text NOT NULL,
	`size` integer NOT NULL,
	`author` text NOT NULL,
	`created` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `family_media_day` ON `family_media` (`day`,`created`);--> statement-breakpoint
CREATE TABLE `family_member` (
	`email` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `family_request` (
	`id` text PRIMARY KEY NOT NULL,
	`day` text NOT NULL,
	`text` text NOT NULL,
	`confirmed` integer DEFAULT 0 NOT NULL,
	`created` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `family_request_day` ON `family_request` (`day`,`created`);