CREATE TABLE `family_room_attempt` (
	`key` text PRIMARY KEY NOT NULL,
	`count` integer NOT NULL,
	`expires` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `room_attempt_expiry` ON `family_room_attempt` (`expires`);--> statement-breakpoint
CREATE TABLE `family_room_device` (
	`endpoint` text PRIMARY KEY NOT NULL,
	`role` text NOT NULL,
	`user_id` text NOT NULL,
	`p256dh` text,
	`auth` text
);
--> statement-breakpoint
CREATE INDEX `room_device_role` ON `family_room_device` (`role`);--> statement-breakpoint
CREATE TABLE `family_room_session` (
	`digest` text PRIMARY KEY NOT NULL,
	`role` text NOT NULL,
	`device` text NOT NULL,
	`expires` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `room_session_expiry` ON `family_room_session` (`expires`);--> statement-breakpoint
CREATE INDEX `room_session_device` ON `family_room_session` (`role`,`device`);