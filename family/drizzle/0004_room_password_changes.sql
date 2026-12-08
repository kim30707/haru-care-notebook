CREATE TABLE `family_room_password` (
	`role` text PRIMARY KEY NOT NULL,
	`revision` integer NOT NULL,
	`salt` text NOT NULL,
	`verifier` text NOT NULL,
	`numeric` integer NOT NULL,
	CONSTRAINT "room_password_role" CHECK("family_room_password"."role" IN ('parent','helper'))
);

--> statement-breakpoint
-- The initial parent password changes in this release. Retire its previous sign-ins and phone subscriptions.
DELETE FROM family_room_session WHERE role='parent';
--> statement-breakpoint
DELETE FROM family_room_device WHERE role='parent';
