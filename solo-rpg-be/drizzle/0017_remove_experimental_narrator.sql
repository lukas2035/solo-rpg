-- Úklid: modul experimental-narrator je odstraněn i s daty (docs/TASK_GRAPH_1_CLEANUP.md, fáze 1). Historie ai_requests zůstává.
DELETE FROM "module_data" WHERE "module_id" = 'experimental-narrator';--> statement-breakpoint
DELETE FROM "events" WHERE "kind" LIKE 'module.experimental-narrator.%';--> statement-breakpoint
UPDATE "games" SET "modules" = "modules" - 'experimental-narrator' WHERE "modules" ? 'experimental-narrator';--> statement-breakpoint
UPDATE "games" SET "ai_config" = jsonb_set("ai_config", '{moduleUsage}', ("ai_config"->'moduleUsage') - 'experimental-narrator:context-scenes')
  WHERE "ai_config"->'moduleUsage' ? 'experimental-narrator:context-scenes';
