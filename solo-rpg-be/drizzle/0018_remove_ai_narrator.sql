-- Úklid: vestavěný AI vypravěč je odstraněn (docs/TASK_GRAPH_1_CLEANUP.md, fáze 2) – pokyny pro něj ve scénách se mažou bez náhrady.
DELETE FROM "scene_entries" WHERE "speaker_kind" = 'prompt';--> statement-breakpoint
ALTER TABLE "scene_entries" DROP COLUMN "prompt_id";