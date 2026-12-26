ALTER TABLE "scene_entries" ADD COLUMN "no_ai" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Už vložené náhodné tabulky (modul random-table, `tableMarkdown`): AI v nich četla i možnosti, které nepadly
UPDATE "scene_entries" SET "no_ai" = true WHERE "speaker_kind" = 'narrator' AND "text" LIKE '**🎲 %' AND "text" ~ '\n\| k[0-9]+ \| Možnost \|\n';
