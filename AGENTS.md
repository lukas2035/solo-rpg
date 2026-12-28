# Solo RPG – pokyny pro AI agenty

Jediný zdroj pravidel pro všechny AI nástroje v tomto repu (Claude Code, GitHub Copilot a další). `CLAUDE.md` tento
soubor jen importuje – pravidla piš sem, ne tam.

## Projekt
Správce sólového hraní RPG (kampaně, scény, postavy, AI vypravěč), běží lokálně. Monorepo přes npm workspaces:
`packages/shared` (typy + Zod), `solo-rpg-be` (Fastify 5 + TypeScript, Postgres přes Drizzle, běh přes `tsx`),
`solo-rpg-fe` (Vite + React 19 + Tailwind). Nic se nekompiluje do `dist` – balíčky exportují přímo `.ts` zdroje.

## Než začneš
1. `docs/ARCHITECTURE_V2.md` – platná architektura jádra, cíle a plán.
2. `docs/ARCHITECTURE_MODULES.md` – architektura modulů (závazná pro cokoli, co se modulů týká).
3. `docs/ARCHITECTURE_AI_GENERATION.md` – architektura AI generování (generátory, sestavovač kontextu, skrytá paměť
   scény).
4. `docs/ARCHITECTURE_ENTITY_GRAPH.md` – graf entit, dějové linky a kontext z nich (implementováno).
   **Zadání grafu**: `docs/TASK_GRAPH_1_CLEANUP.md` → `docs/TASK_GRAPH_2_CORE.md` → `docs/TASK_GRAPH_3_MODULES.md`,
   všechna tři hotová (úklid 9. 12. 2026, graf v jádru a moduly grafu 10. 12. 2026); starší dokumenty můžou ještě zmiňovat
   zrušené věci (vestavěný AI vypravěč, nitě, frakce, questy, lore) – při rozporu platí zadání.
   Starší zadání: `docs/TASK_AI_GENERATION_PHASE1.md` (AI generování), `docs/TASK_MODULES_PHASE1.md` (framework
   modulů), `docs/TASK_MODULE_DND.md` (modul D&D 5.5), `docs/TASK_MODULE_GAMEBOOK.md` (modul Gamebook, hotový
   24. 12. 2026), `docs/TASK_MODULE_TABLE_LIBRARY.md` (modul Knihovna tabulek, hotový 28. 12. 2026).
5. `COPILOT_HANDOFF.md` – podrobný popis stavu a historie; je dlouhý, hledej v něm cíleně.

Složka `reference/` obsahuje Lukášovy podklady (exporty knih pravidel apod.). Necommituje se; smíš z ní číst, ale
obsah knih nekopíruj do repozitáře.

## Spolupráce s Lukášem
- Komunikace **česky a stručně**. Komentáře v kódu a texty v UI česky.
- Před zásadním rozhodnutím (architektura, chování, rozsah) se **zeptej**; jinak pracuj samostatně.
- Říkej věci na rovinu, i když to znamená opravit dřívější tvrzení. Co není ověřené, označ jako neověřené.
- Terminologie: „vypravěč“ / „narrator“, nikdy „DM“ (aplikace není vázaná na D&D).

## Prostředí (Windows, PowerShell 5)
- Spouštění skriptů PowerShellu je vypnuté → **`npm.cmd` / `npx.cmd`**, ne `npm` / `npx`.
- PowerShell 5 nezná `&&` ani `||` → příkazy odděluj `;`.
- Do řetězců v příkazech PowerShellu nedávej české uvozovky „ “ ani jiné ne‑ASCII znaky (poškodí se); takové
  úpravy dělej editací souboru, ne skriptem.

## Příkazy
| Účel | Příkaz (z kořene repa) |
|---|---|
| Typová kontrola všeho | `npm.cmd run build` |
| Testy BE (potřebují běžící Postgres; vlastní DB `solo_rpg_test`, ne data hráče) | `npm.cmd run db:up` ; `npm.cmd run test -w solo-rpg-be` |
| Lint | `npm.cmd run lint` |
| Vývojový běh (Docker + BE + FE) | `npm.cmd run dev` |
| Migrace schématu DB | `npm.cmd run db:generate -w solo-rpg-be` |

## Zvyklosti v kódu
- FE: **Tailwind**, ne inline styly; barvy přes CSS proměnné aplikace (`var(--accent)`).
- Typy sdílené BE a FE patří do `packages/shared` se Zod schématem. Typy patřící jednomu modulu tam **nepatří**.
- Tvar `entities.fields` se mění jen se zvýšením verze a migrací ve stejném commitu (`solo-rpg-be/src/storage/kinds.ts`);
  `fields` se nikdy nečtou bez průchodu Zodem.
- AI nikdy nezapisuje do kampaně přímo – výstup je návrh, který hráč přijme nebo odmítne. Výjimky (rozhodl Lukáš):
  modul „Tah vypravěče“ (`narrator-turn`) vkládá tah rovnou do scény (hráč ho upraví, smaže nebo přegeneruje);
  modul „Gamebook“ (`gamebook`) vkládá pokračování příběhu rovnou do prózy scény (hráč ho upraví, vrátí o krok nebo
  nechá napsat znovu; 24. 12. 2026);
  modul „Aktualizace grafu“ (`graph-update`) zapisuje změny grafu entit rovnou – každá je v historii a jde vrátit
  (9. 12. 2026).
- Komentuj jen to, co vyžaduje vysvětlení.
- V pracovním stromu bývají Lukášovy rozdělané změny – nepřepisuj je a nepřibaluj je do svých commitů.

## Moduly – závazná pravidla
Rozšíření aplikace jsou moduly ve složce `modules/<id>/` zapínané per kampaň (framework i moduly jsou v kódu, viz `docs/ARCHITECTURE_MODULES.md`).
- Modul mluví s jádrem **jen přes kontrakt** (`packages/module-sdk`): sloty v UI, okna, hooky, vlastní routy, data, použití AI.
- **Nikdy nevkládej kód modulu, jeho import ani podmínku „je modul zapnutý“ do souborů jádra**
  (`solo-rpg-be`, `solo-rpg-fe`, `packages/`).
- **Chybí‑li v jádru místo (slot) nebo hook, který modul potřebuje:** nejdřív ho do jádra doplň **obecně** – pojmenovaný
  podle místa v aplikaci, ne podle modulu, s props použitelnými pro libovolný modul – a zapiš do katalogu
  (`docs/ARCHITECTURE_MODULES.md` §8.3, §6.3). Teprve pak ho v modulu použij. Postup je v §8.6 téhož dokumentu.
- Modul si svá data ukládá jen do vlastního úložiště modulů, ne do `fields` entit jádra.
- Modul neimportuje nic z `solo-rpg-be`, `solo-rpg-fe` ani z jiného modulu (výjimky v §3.4).
