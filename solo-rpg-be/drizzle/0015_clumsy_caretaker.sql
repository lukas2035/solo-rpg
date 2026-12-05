ALTER TABLE "games" DROP COLUMN "rules_system";--> statement-breakpoint
ALTER TABLE "games" DROP COLUMN "pulse_override";--> statement-breakpoint
DELETE FROM "links" WHERE "kind" = 'contextScenes';--> statement-breakpoint
DELETE FROM "events" WHERE "kind" LIKE 'director.%';
