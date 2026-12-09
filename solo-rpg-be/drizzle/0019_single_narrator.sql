-- Úklid: kampaň má právě jednoho vypravěče (docs/TASK_GRAPH_1_CLEANUP.md, fáze 3).
-- 1. Kampaň bez vypravěče dostane nového se jménem vypravěče kampaně.
INSERT INTO "entities" ("id", "tenant_id", "game_id", "kind", "name", "fields", "schema_version")
SELECT 'nar_' || substr(md5(random()::text || g."id"), 1, 12), g."tenant_id", g."id", 'narrator',
       coalesce(nullif(trim(g."narrator_name"), ''), 'Vypravěč'), '{"description":""}'::jsonb, 2
FROM "games" g
WHERE NOT EXISTS (SELECT 1 FROM "entities" e WHERE e."game_id" = g."id" AND e."kind" = 'narrator');--> statement-breakpoint
-- 2. Vítěz = vypravěč s nejvíce replikami (shoda → nižší pořadí).
CREATE TEMP TABLE "narrator_winner" AS
SELECT DISTINCT ON (e."game_id") e."game_id", e."id"
FROM "entities" e
LEFT JOIN (
  SELECT "speaker_id", count(*) AS "n" FROM "scene_entries" WHERE "speaker_kind" = 'narrator' GROUP BY "speaker_id"
) c ON c."speaker_id" = e."id"
WHERE e."kind" = 'narrator'
ORDER BY e."game_id", coalesce(c."n", 0) DESC, e."sort_order" ASC, e."created_at" ASC, e."id" ASC;--> statement-breakpoint
-- 3. Všechny repliky vypravěče (i bez mluvčího) patří vítězi; snímek jména = jméno vypravěče kampaně.
UPDATE "scene_entries" se
SET "speaker_id" = w."id", "speaker_name" = coalesce(nullif(trim(g."narrator_name"), ''), 'Vypravěč')
FROM "narrator_winner" w
JOIN "games" g ON g."id" = w."game_id"
WHERE se."game_id" = w."game_id" AND se."speaker_kind" = 'narrator';--> statement-breakpoint
-- 4. Ostatní vypravěči pryč (jejich assety zůstávají), vazby scéna → vypravěč také.
DELETE FROM "entities" e
USING "narrator_winner" w
WHERE e."kind" = 'narrator' AND e."game_id" = w."game_id" AND e."id" <> w."id";--> statement-breakpoint
DELETE FROM "links" WHERE "kind" = 'narrator';--> statement-breakpoint
-- 5. Jméno vítěze = jméno vypravěče kampaně.
UPDATE "entities" e
SET "name" = coalesce(nullif(trim(g."narrator_name"), ''), 'Vypravěč'), "sort_order" = 0
FROM "narrator_winner" w
JOIN "games" g ON g."id" = w."game_id"
WHERE e."id" = w."id";--> statement-breakpoint
DROP TABLE "narrator_winner";
