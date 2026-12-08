CREATE TABLE `family_push_device` (
	`endpoint` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`email` text NOT NULL,
	FOREIGN KEY (`email`) REFERENCES `family_member`(`email`) ON UPDATE no action ON DELETE cascade
);
