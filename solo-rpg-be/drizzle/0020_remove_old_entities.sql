-- Úklid: dějové nitě, frakce, questy a lore jsou odstraněné, místo je zjednodušené (docs/TASK_GRAPH_1_CLEANUP.md, fáze 4).
-- Vazby z i na smazané entity zmizí kaskádou; assety (např. emblémy frakcí) zůstávají.
DELETE FROM "entities" WHERE "kind" IN ('thread', 'faction', 'quest', 'lore');--> statement-breakpoint
-- Místo v2: popis → stav místa (ai_state), neprázdné tajemství → na konec poznámek, ve fields jen _legacy { type, status }.
UPDATE "entities"
SET
  "ai_state" = CASE WHEN "ai_state" = '' THEN coalesce("fields"->>'description', '') ELSE "ai_state" END,
  "notes" = CASE
    WHEN btrim(coalesce("fields"->>'secrets', '')) = '' THEN "notes"
    WHEN btrim("notes") = '' THEN '**Tajemství:** ' || ("fields"->>'secrets')
    ELSE "notes" || E'\n\n**Tajemství:** ' || ("fields"->>'secrets')
  END,
  "fields" = jsonb_build_object('_legacy', jsonb_strip_nulls(jsonb_build_object('type', "fields"->'type', 'status', "fields"->'status'))),
  "schema_version" = 2
WHERE "kind" = 'location' AND "schema_version" = 1;
