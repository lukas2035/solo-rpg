# Zadání 1/3: Úklid – vestavěný AI vypravěč, `experimental-narrator`, více vypravěčů, staré entity

Zadání pro implementaci (Claude Opus 5.5). Proč se to dělá a co přijde potom: `docs/ARCHITECTURE_ENTITY_GRAPH.md`
(přečti celý) a `docs/ARCHITECTURE_AI_GENERATION.md` §11. Pravidla repa: `AGENTS.md`. Navazují
`docs/TASK_GRAPH_2_CORE.md` a `docs/TASK_GRAPH_3_MODULES.md` – ty v tomto zadání **nezačínej**.

Čísla řádků níže jsou orientační (stav k 9. 12. 2026, commit `4a22ad2`); před úpravou si místo vždy dohledej.

---

## 1. Cíl

Z aplikace zmizí vše, co Lukáš nepoužívá a co překáží grafu entit:

1. modul `experimental-narrator` (celý),
2. vestavěný AI vypravěč 🤖 (přepínač „AI pro tuto scénu“, návrh → přijetí, prompty, tlačítka),
3. více vypravěčů – kampaň má právě jednoho,
4. entity nit, frakce, quest, lore včetně panelů, dialogů a dat; místo (`location`) se zjednoduší.

Po tomto zadání aplikace funguje jako dnes **minus** tyto věci. Moduly `narrator-turn`, `scene-opening`,
`random-table`, `entry-voice`, `dnd-5-5` fungují dál. Nic nového se nepřidává (žádné dějové linky, žádný graf).

## 2. Rozhodnutí, která už padla (neotevírat)

- Všechno vyjmenované v §1 se **maže bez náhrady a bez převodu dat** (Lukáš to nepoužívá). Je to vědomá výjimka
  z pravidla „migrace neztrácí informaci“, stejně jako scéna v12.
- Použití AI `narrator` v `AiUsageSchema` **zůstává** jako výchozí (fallback) pro moduly; jen se přepíše popisek.
- `SceneMeta.aiPrompt` (zadání scény) a `SceneMeta.aiCharacters` **zůstávají**.
- Značky „🤖 AI“ u postav a replik zůstávají (ukazují `aiCharacters` a `entry.ai`).
- Druh entity `location` zůstává, s vazbou `parent` a vazbou scéna → místo. Mizí pole typ, stav, popis, tajemství;
  popis se převede do nového pole **stav** (`state`, sloupec `entities.ai_state`).
- Kampaň má jediného vypravěče. Při slučování vyhrává vypravěč s nejvíce replikami (shoda → nižší `sort_order`);
  jeho portrét zůstane, všechny repliky vypravěčů se převedou pod něj.
- Záznamy `kind: 'prompt'` ve scénách (pokyny pro starého vypravěče) se **smažou** včetně sloupce `prompt_id`.
- Zbytky v1 (`ObsidianVaultProvider`, `VaultImporter`, `ObsidianExporter`) se **neruší** – jen se z nich odstraní
  to, co mizí, aby dál šel export a import zbylých druhů. Jejich úplný úklid je jiný krok (`ARCHITECTURE_V2.md` §6).

## 3. Na co si dát pozor

- **Před fází s migrací dat udělej zálohu** (`scripts/backup.ps1`) a napiš Lukášovi, že ji má.
- Řádky rušených druhů musí z DB zmizet **SQL migrací dřív**, než zmizí jejich schéma z `kinds.ts` – jinak
  `parseFields` / `KIND_VERSIONS[kind]` spadne při načtení kampaně.
- Záznamy typované `Record<EntityKind, …>` se mění vždy společně: `PREFIX` (`storage/ids.ts`), `KIND_LABEL`,
  `CONFLICT_MESSAGE`, `PARENT_*_MESSAGE` (`PostgresProvider.ts` L195–231), `FIELD_SCHEMAS`, `KIND_VERSIONS`,
  `LINK_SPECS` (`kinds.ts`), `ids` ve `VaultImporter.ts` L91–102.
- Změna tvaru `fields` = zvýšení verze + migrace ve stejném commitu (`kinds.ts`).
- Schéma DB se mění přes `npm.cmd run db:generate -w solo-rpg-be`; datové migrace jako ruční SQL soubor v `drizzle/`
  (vzor `0015_clumsy_caretaker.sql`). Migraci commitni s kódem.
- `scripts/check-module-boundaries.mjs` kontroluje shodu SDK s `docs/ARCHITECTURE_MODULES.md` (sloty §8.3, hooky
  §6.3). Když měníš SDK, měň i dokument a případně skript, jinak neprojde lint.
- V pracovním stromu mohou být Lukášovy rozdělané změny – nepřepisovat, nepřibalovat.
- PowerShell 5: `npm.cmd`, `;` místo `&&`, žádné české uvozovky v příkazech. Texty UI a komentáře česky.

## 4. Fáze

Každá fáze = samostatný commit (nebo několik). Po každé: `npm.cmd run build`, `npm.cmd run lint`,
`npm.cmd run db:up ; npm.cmd run test -w solo-rpg-be`. Pořadí dodrž – každá fáze uvolňuje tu další.

### Fáze 1 – odstranění modulu `experimental-narrator`

- Smazat složku `modules/experimental-narrator/` a jeho řádky v `modules/manifests.ts`, `modules/server.ts`,
  `modules/client.ts` (import + položka pole). Workspaces, tsconfig a vitest berou moduly globem – nic dalšího.
- SQL migrace dat (id modulu `experimental-narrator`):
  - `DELETE FROM module_data WHERE module_id = 'experimental-narrator'`,
  - `DELETE FROM events WHERE kind LIKE 'module.experimental-narrator.%'`,
  - odstranit klíč `experimental-narrator` z `games.modules`,
  - odstranit klíč `experimental-narrator:context-scenes` z `games.ai_config -> moduleUsage`.
  Historii `ai_requests` nech být.
- SDK a hooky vypravěče se v této fázi **ještě nemažou** (dělá to fáze 2); po fázi 1 je jen nikdo nepoužívá.

Hotovo, když: build, lint a testy projdou; dialog „Moduly“ modul nenabízí.

### Fáze 2 – odstranění vestavěného AI vypravěče

**Nejdřív přesuň, co zůstává potřeba:**
- `ai/sceneSummary.ts` L10 importuje `formatTranscript`, `storyEntries` ze `scenePrompt.ts` → importuj
  z `@solo-rpg/module-sdk/server`.
- `vault/sceneImport.ts` L4 importuje `normalize`, `parseSpeakerLines`, `previousNarratorNames` → `normalize`
  a `previousNarratorNames` přesuň do `sceneImport.ts` (nebo do SDK `transcript.ts`, pokud je tam potřebuje
  i `narrator-turn`, který má dnes vlastní kopii v `server/turn.ts` L134).
- **`aiCharacters` dnes jde nastavit jen v `AiSceneModal`.** Před jeho smazáním dej přepínač „hraje AI“ do
  `SceneModal` k výběru postav scény (u každé vybrané postavy 🤖). `StoryEditor.tsx` L392 dnes ukazuje značku 🤖 jen
  při `currentScene.ai` – změň na vždy podle `aiCharacters`.
- `aiError` ve `StoryEditor.tsx` (L175) sdílí hromadné shrnutí (L1390, L1409, L1417) – zachovej pro shrnutí
  (přejmenuj) a z lišty stavu (L2123–2148) nech jen to, co shrnutí potřebuje.

**Backend – smazat:**
- `narrative/suggestions.ts` (`SuggestionService`), `narrative/narratorPipeline.ts`, `ai/sceneAi.ts`,
  `ai/scenePrompt.ts`, `ai/tokens.ts` (po smazání `scenePrompt.ts` ho nikdo neimportuje – ověř),
  `prompts/scene-prompt.md`.
- `routes/games.ts`: importy `AiGenerateRequestSchema`, `AiSuggestion*`, `SuggestionService`; `SuggestionParams`
  (L72); instance `suggestions` (L97); `suggestions.forget` v mazání scény (L394); routy
  `POST …/scenes/:scene/ai`, `GET …/ai/suggestion`, `POST …/ai/suggestions/:suggestion/accept|reject` (L443–473).
- `moduleHost/host.ts`: import `createNarratorPipeline`, `narratorContributors`, `narratorPipeline` (L254–264).
- `storage/ids.ts`: prefix `suggestion`.
- `config.ts`: `promptPath` / `AI_PROMPT_PATH` (+ `.env.example` L40, `README.md` L52). **Zůstávají**
  `contextTokens`, `transcriptTokens`, `maxTokens`, `temperature`, `debug`, `rulesPromptPath` (používá je próza,
  shrnutí, moduly).
- Zůstávají prompty `rules-prompt.md`, `correction*.md`, `prose*.md`, `image-prompt.md`, `scene-summary-prompt.md`.

**Shared (`packages/shared/src/index.ts`) – smazat:**
- `AiReviewSchema` / `AiReview`; `AiSuggestionSchema`, `AiGenerateRequestSchema`, `AiSuggestionStateSchema`,
  `AiSuggestionAcceptRequestSchema`, `AiSuggestionAcceptResponseSchema`, `AiSuggestionRejectRequestSchema`.
- Ze `SceneMetaSchema` a `SceneInputSchema`: `ai`, `rulesInAi`, `aiReview`.
- Ze `StoryEntry`: hodnota `'prompt'` v `kind`, pole `promptId`, funkce `promptPreview()`.
- Opravit komentáře, které vestavěného vypravěče zmiňují (`aiPrompt`, `RulesPromptResponseSchema`, L1248).
- `AiRequestPurposeSchema` hodnotu `'narrator'` **nech** (stará historie požadavků).

**Entity a DB:**
- `kinds.ts`: `SceneFields` bez `ai`, `rulesInAi`, `aiReview` → scéna **v13** s migrací, která klíče zahodí
  (komentář jako u v12: vědomá ztráta). Import `AiReviewSchema` pryč.
- `PostgresProvider`: `createScene` (dědění `ai`, `rulesInAi`, `aiReview`, L1130–1148), `updateScene`
  (L1195–1198), `toScene` (L709–713).
- SQL migrace: `DELETE FROM scene_entries WHERE speaker_kind = 'prompt'`; sloupec `scene_entries.prompt_id` pryč
  (drizzle schéma + `db:generate`). `getSceneEntries` / `saveSceneEntries` bez `promptId`.
- `vault/sceneMarkdown.ts` (L83–98, L123–148) a `ObsidianVaultProvider` / `VaultImporter` (L169–172): odstranit
  čtení a zápis promptů a polí `ai`, `rulesInAi`, `aiReview`.

**SDK (`packages/module-sdk/src`) – smazat:**
- `server.ts`: `NarratorHooks`, `NarratorTurn`, `NarratorContribution`, `NarratorPromptSlot`,
  `ServerModule.narrator`, import `AiSuggestion`.
- `client.tsx`: slot `scene.aiSettings` (+ props), `CampaignSnapshot.aiSuggestion` / `aiBusy`,
  `CampaignActions.generateNarrator`, události `suggestion.created` / `suggestion.resolved`, `NarratorRequest`,
  `NarratorGuard`, `useNarratorGuard`, `addGuard` v `ModuleHostBridge`. **`useEmptySubmitAction` zůstává**
  (používá ho `narrator-turn`); oprav komentáře, které vestavěného vypravěče zmiňují.
- `storage.ts` L139: komentář s příkladem `ai.suggestion.accepted` nahraď jiným.
- `scripts/check-module-boundaries.mjs` L261–271: kontrolu `NarratorHooks` odstraň. V `docs/ARCHITECTURE_MODULES.md`
  odstraň §6.3 hooky vypravěče, řádek slotu `scene.aiSettings` v §8.3, `aiSuggestion` / `aiBusy` v §8.1, hlídač
  generování v §8.4 a §9 (modul `experimental-narrator`).

**Frontend – smazat:**
- Komponenty `AiSceneModal`, `AiSuggestionPanel`, `AiInlineReview`, `AiPromptModal`.
- `utils/api.ts`: `generateAiSuggestion`, `getAiSuggestion`, `acceptAiSuggestion`, `rejectAiSuggestion`.
- `moduleHost/runtime.ts`: `guards`, `addGuard`, `runGuards`; `ModuleHostProvider.tsx`: `generateNarrator`, `addGuard`.
- `StoryEditor.tsx`: stav `showAiModal`, `aiBusy`, `aiAccepting`, `aiPromptModal`, `showAiPrompts`,
  `aiSuggestion`, `aiSceneFormHost`; `displayEntries` filtr promptů, `hasAiPrompts`; celý tok L863–962
  (`runAi`, `applyAcceptResult`, načtení rozpracovaného návrhu, přijetí, odmítnutí), `narratorGuardsPass`,
  `handleGenerateAi`, `handlePromptAi`, `handleAiSettingsSave`; `inlinePending` a panel návrhu (L1853–1878,
  L2110–2122); vykreslení modálů; `aiSuggestion` / `aiBusy` / `generateNarrator` ve snímku a akcích pro moduly.
- `InputArea.tsx`: tlačítka „🤖 AI pokračuje“ a „✍️ Zadat prompt“ (L214–235), props `onGenerateAi`, `onPromptAi`,
  `aiBusy`; v `handleSubmit` smazat větev vestavěného vypravěče (L167–173) – Enter v prázdném políčku volá jen
  `onEmptySubmit` (modul).
- `CharacterBar.tsx`: tlačítko 🤖 (L378–390) a jeho props.
- `SceneBar.tsx`: zaškrtávátko „💬 Prompty“ (L99–106).
- `StoryPanel.tsx`: podpora záznamů `prompt` (L44–53, L98–105, L291–316, L377–381, L420–441). Značka „🤖 AI“ zůstává.
- `AiSettingsModal.tsx` L70: popisek použití `narrator` přepiš na „výchozí AI pro moduly, které nemají vlastní“.

**Moduly:** `entry-voice/server/service.ts` L50 (stráž `entry.kind === 'prompt'`) a test `routes.test.ts` L197 –
odstranit s typem.

**Testy:**
- Smazat `test/suggestions.test.ts`, `test/narratorPrompt.golden.test.ts` + `__snapshots__/narratorPrompt/`.
- Upravit `test/moduleHost.test.ts` (import `AiSuggestion`, `createNarratorPipeline`, hook `narrator:` na testovacím
  modulu, `describe('pipeline vypravěče')`), `test/PostgresProvider.test.ts` (L113, L205–218), `test/proseAi.test.ts`
  (L18, L29), `test/sceneMarkdown.test.ts` (L5–49, prompty).
- Doplnit test migrace scény v12 → v13.

Hotovo, když: v UI není žádné tlačítko ani dialog vestavěného vypravěče; „Tah vypravěče“ (Enter v prázdném políčku),
„Začátek scény“ a „Náhodná tabulka“ fungují; `aiCharacters` jde nastavit v dialogu scény.

### Fáze 3 – jediný vypravěč kampaně

**Cílový stav:**
- Každá kampaň má **právě jednu** entitu `narrator`. Vzniká s kampaní; nejde smazat ani přidat další.
- Jméno vypravěče je `GameSettings.narratorName` (už existuje); BE drží `entities.name` vypravěče s ním v souladu.
  Entita nese portrét.
- `GameSetup.narrators: Narrator[]` → `GameSetup.narrator: Narrator`. `Narrator` / `NarratorInput` bez `aiPrompt`.
- `SceneMeta.narrator` a `SceneInput.narrator` mizí; vazba `links.kind = 'narrator'` také.
- Replika vypravěče (`speaker_kind = 'narrator'`) patří vždy tomuto jednomu.

**Datová migrace (SQL, po záloze)** pro každou kampaň:
1. vítěz = vypravěč s nejvíce řádky v `scene_entries` (shoda → nižší `sort_order`); kampaň bez vypravěče dostane
   nového se jménem `games.narrator_name` (prázdné → „Vypravěč“);
2. `UPDATE scene_entries SET speaker_id = <vítěz>, speaker_name = <jméno vítěze> WHERE speaker_kind = 'narrator'`
   (včetně řádků se `speaker_id IS NULL`);
3. smazat ostatní entity `narrator` (jejich assety nech, případné osiřelé soubory neřeš);
4. `DELETE FROM links WHERE kind = 'narrator'`;
5. `entities.name` vítěze = jméno vypravěče kampaně.
- `kinds.ts`: `NarratorFields` bez `aiPrompt` → vypravěč **v2** s migrací.

**Kód:**
- BE: `PostgresProvider` – `toScene` (L708), `createScene` (L1140–1141, L1157), `updateScene` (L1213), `getGame`
  (L857), CRUD vypravěčů (L1053–1087) → jediná `updateNarrator`; `createGame` vypravěče založí; `saveSetup` drží
  jméno v souladu; `saveSceneEntries` (L1273) řeší vždy jediného vypravěče. Routy `POST /narrators`,
  `DELETE /narrators/:narrator` pryč, zůstane úprava jediného.
- SDK: `storage.ts` (`createNarrator`, `deleteNarrator` pryč), `transcript.ts` – `parseSpeakerLines` bez
  `otherNarrators`; `vault/sceneImport.ts` (L53–70) podle toho.
- v1: `ObsidianVaultProvider` (soubory vypravěčů, `renameNarratorInScenes`, `clearNarratorInScenes`, `narrator`
  ve frontmatteru scény), `ObsidianExporter.ts` L48–50, `VaultImporter.ts` (L93, L136–141, L259), `sceneMarkdown.ts`.
- Shared: `narratorDisplayName` pryč; oprav komentáře u `narratorName` a `NarratorSchema`.
- FE: smazat `NarratorPickerModal`; `NarratorModal` zmenšit na portrét (jméno se mění v nastavení kampaně), otevírá
  se z nastavení kampaně nebo z pásu postav místo 🎭 výběru; `StoryEditor.tsx` – `displayNarrators`,
  `currentNarrator`, `handleNarratorSubmit`, `deleteNarrator`, `setSceneNarrator`, `handleSelectNarrator`,
  `handleEntrySpeakerChange` (`narratorId`), `insertIntoScene` (už nikdy „Scéna nemá vypravěče“); `StoryPanel`
  (jedna volba „vypravěč“ ve výběru mluvčího); `InputArea` – záložní „Zadat vypravěče“ (L326–335) a `hasNarrator`
  pryč; `CharacterBar` 🎭 (L370–377); `exportGame.ts` L183–192.
- Moduly: `narrator-turn` (`client/TurnProvider.tsx` L80, `server/service.ts` L53–63, `NO_NARRATOR_MESSAGE`,
  testy `routes.test.ts`), `scene-opening/server/service.ts` L58 a `random-table/server/service.ts` L136
  (`scene.narrator ?? 'Vypravěč'` → `campaignNarratorName(setup.narratorName)`).
- Testy: `PostgresProvider.test.ts` L391–400; nový test: nová kampaň má vypravěče; replika vypravěče se uloží a načte.
  Datovou migraci ověř ručně na kopii DB se dvěma vypravěči a popiš výsledek v commitu.

Hotovo, když: nikde v UI nejde vybrat ani založit vypravěče; staré scény ukazují repliky vypravěče pod jedním jménem
a portrétem; `narrator-turn` funguje v nové kampani bez jakéhokoli nastavování vypravěče.

### Fáze 4 – odstranění nití, frakcí, questů a lore; zjednodušení místa

**Místo po úpravě:** `StoryLocation { id, title, parentLocation, image, state, createdAt, updatedAt }`,
`LocationInput { title, parentLocation, image, state }`. `state` se čte a zapisuje do sloupce `entities.ai_state`.

**SQL migrace (po záloze):**
- `DELETE FROM entities WHERE kind IN ('thread','faction','quest','lore')` (vazby zmizí kaskádou);
- místa: `ai_state = fields->>'description'`; neprázdné `fields->>'secrets'` připojit do `notes`; `fields` nechat jen
  `_legacy: { type, status }`; `schema_version = 2`;
- assety druhu `faction`: zjisti, zda je něco načítá přes `AssetKindSchema`; pokud ano, řádky smaž, jinak nech.
- `kinds.ts`: `LocationFields = { _legacy }` v2 + migrace 1 → 2 (vše staré do `_legacy`); smazat `ThreadFields`,
  `FactionFields`, `QuestFields`, `LoreFields`, `FactionRelationData` a jejich položky ve všech záznamech podle druhu.

**Shared:** z `EntityKindSchema` pryč `thread`, `faction`, `quest`, `lore`. Smazat bloky Thread (L698–769), Faction
(L771–846), Quest (L848–941), Lore (L988–1041), `QuestProposalSchema`, pole `quests` v `SceneSummaryResponseSchema`,
`GameDetail.threads/factions/quests/lore`, `AssetKind 'faction'`. Z Location pryč `LocationTypeSchema`,
`LocationStatusSchema`, pole `type`, `status`, `description`, `secrets`; přidat `state`. `locationPath` zůstává.

**SDK:** `storage.ts` – metody `*Thread*`, `*Faction*`, `*Quest*`, `*Lore*` pryč; `client.tsx` – `CampaignSnapshot`
bez `threads`, `quests`, `factions`, `lore` (`locations` zůstává). Oprav `docs/ARCHITECTURE_MODULES.md` §8.1.

**Backend:**
- `routes/games.ts`: routy `/threads`, `/factions`, `/quests`, `/lore` (L495–568, L595–618) a jejich schémata.
- `PostgresProvider.ts`: mappery `toThread`, `toFaction`, `toQuest`, `toLore`; sekce Thread (L1340–1399), Faction
  (L1408–1489), Quest (L1498–1578), Lore (L1642–1698); `toDetail` (L872–876); `resolveParent` jen pro `location`;
  `toLocation` + CRUD místa podle nového tvaru.
- `ai/sceneSummary.ts`: odstranit `formatExistingQuests`, návrhy questů a jejich parsování. **Návrh názvu scény
  zůstává** – blok JSON na konci odpovědi obsahuje už jen `{"title": …}`. Uprav `prompts/scene-summary-prompt.md`
  (sekce „Nové questy“ L9–13, formát L21–25). Řádek `Lokace: …` (L51) zůstává.
- `ObsidianExporter.ts` (frakce L52–61, nitě L80–83, questy L84–87, lore L88–91; místa bez typu a stavu),
  `VaultImporter.ts` (L155–163, L188–220, L239–252, L265–288; místa L146–154), `ObsidianVaultProvider.ts` – smazat
  sekce Thread (L1529–1726), Faction (L1728–2000), Quest (L2002–2262), Lore (L2484–2650), jejich konstanty,
  rozhraní a kaskády přejmenování (L729–749, L1451, L1520, L2378–2385); místo podle nového tvaru.
- Komentáře: `schema.ts` L7, L9, L65, L95, L99; `config.ts` L55.

**Frontend:**
- Smazat: `ThreadsPanel`, `ThreadModal`, `FactionsPanel`, `FactionModal`, `QuestsPanel`, `QuestModal`,
  `QuestProposalsPanel`, `LorePanel`, `LoreModal`, `EntityChecklist`, `RelatedEntities` (ověř, že je nic dalšího
  nepoužívá), `utils/threads.ts`, `utils/factions.ts`, `utils/quests.ts`, `utils/lore.ts`, `utils/locations.ts`.
- **Místa zůstanou použitelná:** `LocationsPanel` a `LocationModal` zjednoduš na název, nadřazené místo, obrázek
  a stav (víceřádkový text). `SidePanel` bude mít jedinou záložku „Místa“. (V zadání 2 je nahradí prohlížeč grafu.)
- `SceneModal.tsx` L288–297: výběr místa bez ikon typu (`LOCATION_TYPE_ICONS`).
- `CharacterBar.tsx`: tlačítka a počty nití, frakcí, questů, lore (props L59–77, tlačítka L517–590); místa zůstávají.
- `utils/api.ts`: funkce nití, frakcí, questů, lore (L430–455, L466–473).
- `utils/exportGame.ts`: sekce frakcí, questů, nití, lore; místa bez typu a stavu, se stavem místo popisu.
- `StoryEditor.tsx`: stavy, memo a handlery nití, frakcí, questů a lore (stav L180–202, memo L432–528, handlery
  L1477–1655 a L1719–1747, modály L2429–2487 a L2514–2527, `QuestProposalsPanel` L2100–2105, synchronizace při
  přejmenování a smazání postavy L779–835, export L1294–1298, `addQuestProposals` ve shrnutí L1398–1402 a L2573).
  U míst zůstává přejmenování a smazání, které upravuje `scene.location`.
- Texty: `ExportGameModal.tsx` L22, L101–102; `AiSettingsModal.tsx` L71 („navrhuje nové questy“).

**Moduly – čtou popis místa, přepni na `state`:**
- `narrator-turn/server/turn.ts` L85–91, testy `turn.test.ts` (L16–63), `routes.test.ts` L113–117, README L47.
- `random-table/server/table.ts` L27–35, testy + snapshot `table.test.ts.snap`, README L36.
- `scene-opening/server/opening.ts` L55–63, testy + snapshot `opening.test.ts.snap`, README L45–47.
- Chování beze změny: je‑li stav místa neprázdný, jde do promptu tam, kde dnes popis.

**Testy:** `PostgresProvider.test.ts` – smazat `describe('frakce, questy, lokace, lore')` kromě částí o místě
(rodič, cyklus, vazba scény), upravit round‑trip export → import (L509–565); `sceneSummary.test.ts` – jen název
scény; doplnit test migrace místa v1 → v2.

Hotovo, když: v UI zůstal z postranního panelu jen seznam míst; shrnutí scény dál navrhuje název; export do
Obsidianu a `scripts/import-vault.ts` projdou na kampani s postavami, scénami, místy a poznámkovými listy.

### Fáze 5 – dokumentace

- `docs/ARCHITECTURE_V2.md`: §0 TL;DR (AI, datový model), §1.1 cíle (výčet entit), §3.2, §4 (zásady, §4.3 tabulka
  použití bez `narrator` jako vypravěče jádra, §4.4 smyčka návrh → přijetí pryč, §4.5), §5 struktura kódu,
  §6 Hotovo / Zrušeno / Plán (bod 1 splněn).
- `docs/ARCHITECTURE_AI_GENERATION.md`: §0 (řádky o vestavěném vypravěči a `experimental-narrator`), §4.3, §8.4,
  §9.1, §9.3, §9.4 (`context-notes` padá – viz `ARCHITECTURE_ENTITY_GRAPH.md` §3.2), §10, §11 (označit jako provedeno).
- `docs/ARCHITECTURE_MODULES.md`: vše, co zmiňuje hooky vypravěče, `experimental-narrator` a staré entity
  (§0, §3.1, §6.2, §6.3, §8.1, §8.3, §8.4, §9, §11).
- `README.md` (API, struktura vaultu, sekce nití, frakcí, lore), `COPILOT_HANDOFF.md` (stručná poznámka nahoře, že
  uvedené části byly odstraněny + oprava přehledu stavu), `modules/README.md` L54.
- `docs/ARCHITECTURE_ENTITY_GRAPH.md` §4 a §9: označit krok 1 jako hotový.
- `AGENTS.md`: z pravidla o AI odstranit zmínku, která po úklidu neplatí, pokud taková je; jinak beze změny.

## 5. Ověření celku

1. `npm.cmd run build`, `npm.cmd run lint`, testy BE – vše zelené.
2. Hledání v kódu (mimo `docs/` a `drizzle/`) nenajde: `experimental-narrator`, `SuggestionService`, `AiSuggestion`,
   `NarratorHooks`, `useNarratorGuard`, `generateNarrator`, `rulesInAi`, `aiReview`, `StoryThread`, `Faction`,
   `Quest`, `LoreEntry`, `promptId`.
3. Ručně v běžící aplikaci (`npm.cmd run dev`) na Lukášově kampani (po záloze): otevřít starou scénu, připsat
   repliku za postavu i za vypravěče, spustit „Tah vypravěče“, „Začátek scény“, „Náhodnou tabulku“, shrnutí scény
   i hromadné shrnutí, export do Obsidianu.
4. Kyselinový test modulů (jen lokálně, necommitovat): po smazání složek všech modulů a jejich řádků
   v `modules/*.ts` projde build, testy i lint.

## 6. Když narazíš na něco, co tu není

Rozsah je zmapovaný průzkumem kódu, ne úplným přečtením. Najdeš‑li další místo, které na mazaných věcech stojí,
odstraň ho ve stejném duchu. Najdeš‑li něco, co vypadá jako Lukášem používaná funkce a zadání ji maže, **zastav se
a zeptej se** (`AGENTS.md`: před zásadním rozhodnutím se ptej).
