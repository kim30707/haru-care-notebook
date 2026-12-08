CREATE TABLE `family_parent_device` (
	`endpoint` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`email` text NOT NULL,
	`p256dh` text NOT NULL,
	`auth` text NOT NULL
);
