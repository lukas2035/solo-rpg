# Zadání: framework modulů + modul „Experimentální AI vypravěč“

Zadání pro implementaci (Claude Opus 5.5). Sepsal Copilot (Claude Fable 5.2) 5. 12. 2026 po rozboru kódu a rozhovoru
s Lukášem. **Nejdřív si přečti `docs/ARCHITECTURE_MODULES.md`** – tam je návrh a zdůvodnění; tady je jen co udělat,
v jakém pořadí a jak poznat, že je hotovo. Čísla řádků odpovídají commitu `47cf9de` a jsou orientační – vždy si místo
dohledej (`grep`).

## 1. Cíl

1. Zavést do aplikace **moduly** podle `ARCHITECTURE_MODULES.md` (SDK, host na BE i FE, data, sloty, zapínání per kampaň).
2. **Odstranit z jádra „pokročilý“ režim AI vypravěče** (Režie / Director, puls kampaně, brief, události, automatický
   kontext kampaně, výběr kontextových scén) a tentýž kód zprovoznit jako modul `experimental-narrator`
   („Experimentální AI vypravěč“), ve výchozím stavu vypnutý.

Mimo rozsah: jakýkoli další modul (D&D, dungeon, Mythic…), sloty `entity.form` a `sidePanel.tab`, věci z §11 architektury,
refaktoring `StoryEditor.tsx` nad rámec nutného, zlepšování samotné Režie.

## 2. Rozhodnutí, která už padla (neotevírat)

- Moduly jsou složky v repu kompilované s aplikací; zapnutí je příznak u kampaně.
- Do modulu jde **všechno** z pokročilého režimu včetně kontextu kampaně (`contextBuilder`) a `contextScenes`.
  Jádro po změně umí přesně to, co dnešní režim `basic`.
- Stávající data pokročilého režimu se **zahazují** (žádný převod do dat modulu): příznak `aiMode`, stav Režie u scén,
  události `director.*`, `pulseOverride`, `rulesSystem`, hrany `contextScenes`. Je to vědomá výjimka z pravidla
  „migrace neztrácí informaci“ v `kinds.ts` – do `_legacy` nic nedávat.
- Při vypnutí modulu jeho data zůstávají; maže je jen výslovné „Smazat data modulu“.

## 3. Prostředí a zvyklosti

- Windows, PowerShell 5: `npm.cmd` (ne `npm`), žádné `&&`. Do řetězců v PowerShellu nedávat české uvozovky „ “.
- S Lukášem česky a stručně; komentáře v kódu a texty v UI česky; „vypravěč“, nikdy „DM“. FE: Tailwind, ne inline styly.
- Příkazy: `npm.cmd run build` (kořen – typová kontrola všech workspace), `npm.cmd run test -w solo-rpg-be`
  (potřebuje běžící Postgres: `npm.cmd run db:up`), `npm.cmd run lint`, migrace schématu `npm.cmd run db:generate -w solo-rpg-be`.
- V pracovním stromu mohou být Lukášovy necommitnuté změny (`ProseEditor.tsx`, `StoryEditor.tsx`, `shared`) – nepřepsat,
  před začátkem se domluvit / commitnout.
- Po každé fázi: build + testy + lint zelené, samostatný commit.

## 4. Fáze

### Fáze 0 – pojistky a kostra (žádná změna chování)

1. **Zlaté testy promptu** (`solo-rpg-be/test/narratorPrompt.golden.test.ts`), dokud je kód v původním stavu:
   nad pevnou fixturou kampaně (postavy, 2–3 scény se shrnutím, nit, quest, frakce, lokace, lore) zachytit přesný
   výstup zpráv pro AI (`buildMessages` tak, jak ho skládá `draftSceneReply`) ve třech případech:
   (a) scéna `basic`, (b) scéna `advanced` bez briefu, (c) scéna `advanced` s briefem a probíhající událostí.
   Uložit jako snapshoty. Volání modelu neprovádět – testovat sestavení zpráv (podle potřeby z `draftSceneReply`
   vyčlenit čistou funkci „sestav zprávy“, která se pak stane místem pro hooky).
2. **Kostra workspace:** `packages/module-sdk` a `modules` (viz architektura §3), prázdné agregační soubory
   (`MODULE_MANIFESTS = []` atd.), úpravy `workspaces`, `tsconfig` obou aplikací, `npm.cmd install`.
3. **Ověřit nástroje** z architektury §3.3 „Neověřeno“ na pokusném modulu (`modules/_probe`): Tailwind třída použitá
   jen v modulu se dostane do buildu FE; Vite dev server soubor z `modules/` načte; test z `modules/_probe/test/` běží
   pod Vitestem BE; `oxlint` modul vidí. Co nejde, vyřešit náhradou popsanou tamtéž a **zapsat výsledek do
   `ARCHITECTURE_MODULES.md` §3.3** (přepsat „Neověřeno“ na skutečný stav). Pokusný modul pak smazat.
4. `scripts/check-module-boundaries.mjs` + zapojení do `npm run lint` (architektura §3.4 a §8.7 – hranice importů
   i shoda jmen slotů mezi SDK a katalogem v dokumentu).
5. `modules/README.md` – krátká pravidla pro každého, kdo do složky přijde (i pro AI): co modul smí importovat,
   jak se registruje, a především postup z architektury §8.6 („chybí slot → nejdřív obecný slot v jádru, pak modul“)
   s odkazem na `docs/ARCHITECTURE_MODULES.md`.

Hotovo, když: build, testy, lint zelené; aplikace se chová stejně; zlaté testy existují a procházejí.

### Fáze 1 – framework na serveru

1. **SDK** (`packages/module-sdk`): `index.ts` (manifest, `ModuleDataSpec`, `GameModulesStateSchema`), `server.ts`
   (kontrakt z architektury §6 a §7). Přesunout do SDK interface `StorageProvider` + `NotFoundError`, `ValidationError`,
   `ConflictError` (`solo-rpg-be/src/vault/StorageProvider.ts`) a `AiError`, `ChatMessage`, `ChatResult`
   (`solo-rpg-be/src/ai/types.ts`); původní soubory je re‑exportují.
2. **DB** (Drizzle, `solo-rpg-be/src/storage/schema.ts` + vygenerovaná migrace `0014_*`): sloupec `games.modules`,
   tabulka `module_data` (architektura §5.2).
3. **Stav modulů:** `GameSetup.modules` (čtení v `PostgresProvider`), metody úložiště pro zápis stavu jednoho modulu,
   routa `PUT /api/games/:game/modules/:moduleId`. Stav modulů **nesmí** jít přes `saveSetup` / autosave nastavení.
4. **Host** (`solo-rpg-be/src/moduleHost/`):
   - registr z `@solo-rpg/modules/server`, kontrola unikátních id a `requires`;
   - `ModuleDataStore` nad `module_data` (migrace verzí + Zod podle manifestu, nevalidní data = null + varování v logu);
   - obecné datové REST API (architektura §5.3) včetně `clientWritable`;
   - připojení rout modulu s prefixem a kontrolou `enabled` (409);
   - `ModuleServerContext` pro každý modul (`storage`, `data`, `settings`, `events` s vynuceným prefixem
     `module.<id>.`, `ai`, `dataDir`, `newId`);
   - „Smazat data modulu“: `DELETE /api/games/:game/modules/:moduleId/data` (jen u vypnutého modulu).
5. **AI pro moduly:** `GameAiConfig.moduleUsage`, úprava `upgradeGameAiConfig` / `validateGameAiConfig` / `usagesOfAi`
   (`packages/shared/src/index.ts` ~1719–1815), `resolveGameAi` pro použití modulu s `fallback`em
   (`solo-rpg-be/src/ai/gameAi.ts`), `ModuleAi` nad `chatCompletion(With)`; `AiRequestPurposeSchema` uvolnit na řetězec.
6. **Hooky vypravěče:** `SuggestionService` (`narrative/suggestions.ts`) a `draftSceneReply` (`ai/sceneAi.ts`) volají
   hooky zapnutých modulů podle architektury §6.3. V této fázi ještě Director v jádru zůstává – nejjednodušší je
   zapojit ho dočasně jako **vnitřní** přispěvatele přes stejné rozhraní hooků (ať se rozhraní ověří na skutečném
   případu) a ve fázi 3 ho jen přestěhovat. `AiSuggestion.briefId` → `moduleTags`.
7. Testy: `ModuleDataStore` (get/set/list/byEntity, migrace verze, nevalidní data, kaskáda při smazání entity a hry),
   stav modulů (zapnout/vypnout/zachování neznámých id), routy vypnutého modulu = 409, dispatch hooků (pořadí,
   výjimka v `beforeGenerate` blokuje, výjimka v `onSuggestionAccepted` neblokuje), `moduleUsage` + fallback.

Hotovo, když: zlaté testy beze změny snapshotů; stávající testy zelené; nové testy zelené.

### Fáze 2 – framework na klientu

1. **SDK** `client.tsx` + `ui/`: kontrakt z architektury §8; do `ui/` přesunout `FloatingWindow`, `NestedDialog`,
   `ChipGroup`, `inputClass` (z `solo-rpg-fe/src/components`, `utils/forms.ts`) a přidat `ToolbarButton`; v FE nechat
   re‑exporty na původních cestách (žádné hromadné přepisování importů).
2. **Host** (`solo-rpg-fe/src/moduleHost/`): `CampaignContext` (snímek + akce), `ModuleHostProvider` (zapnuté moduly
   kampaně, jejich `Provider`y, implementace hooků SDK), `<ModuleSlot>` s error boundary, levé okno modulů s panely (záložky, odtržení, pamatování rozložení – architektura §8.4) včetně tlačítka v `CharacterBar`, sběrnice
   událostí editoru, hlídače generování (`useNarratorGuard`), `useModuleData`.
3. **`StoryEditor.tsx`:** obalit obsah `CampaignContext` + `ModuleHostProvider`; vysílat události
   (`scene.changed`, `suggestion.created`, `suggestion.resolved`, `scene.saved`, `campaign.reloaded`);
   `handleGenerateAi` / `handlePromptAi` projdou hlídači.
4. **Sloty do jádra:** `campaign.toolbar` (`CharacterBar`), `scene.inputToolbar` (`InputArea`), `scene.dock`
   (`StoryEditor`, místo dnešního `DirectorPanel`u – ten tam zatím zůstane vedle), `scene.aiSettings` (`AiSceneModal`),
   `scene.form` (`SceneModal`); formulářové sloty s `form.onSubmit` (architektura §8.3).
5. **Dialog „Moduly“** – tlačítko 🧩 v `CharacterBar` + `ModulesModal` (architektura §8.5) + klient pro
   `PUT …/modules/:id` a mazání dat.
6. **`AiSettingsModal`:** skupiny použití AI zapnutých modulů; `AiRequestHistory` popisky účelů z manifestů.

Hotovo, když: s prázdným registrem se UI nezměnilo (kromě tlačítka 🧩 a dialogu „Moduly“ s textem, že žádné nejsou);
pokusný modul (dočasný, necommitovat) umí přidat tlačítko, zobrazit dva panely jako záložky v levém okně modulů,
jeden odtrhnout do vlastního okna a vrátit zpět (rozložení přežije reload), uložit data u scény a přežít vypnutí/zapnutí.

### Fáze 3 – modul `experimental-narrator`

Přestěhovat, ne přepisovat. Chování při zapnutém modulu a scéně označené jako aktivní = dnešní `advanced`.

**Manifest:** `id: 'experimental-narrator'`, název „Experimentální AI vypravěč“, `experimental: true`, ikona 🎬,
popis ve smyslu „AI vede kampaň jako režisér: puls a napětí kampaně, režijní zadání, události a zvraty, automatický
kontext kampaně. Experimentální – výsledky jsou nespolehlivé.“
- `settings`: `{ rulesSystem: RulesSystem ('none'), pulseOverride: PulseOverride ({ tension: null, phase: null }) }`
- `data.scene`: `scope: 'entity'`, `entityKinds: ['scene']`, tvar
  `{ active: boolean, director: SceneDirector | null, contextSceneIds: string[] }`, výchozí (nic uloženo) =
  `{ active: false, director: null, contextSceneIds: [] }`; zapisuje jen server (`clientWritable: false`).
- `aiUsages`: `{ key: 'context-scenes', label: 'Výběr kontextových scén', fallback: 'narrator' }` (texty převzít
  z dnešního `USAGE_LABELS.context`).

**Přesuny – server** (`modules/experimental-narrator/server/`):

| Odkud | Kam / co s tím |
|---|---|
| `solo-rpg-be/src/director/` (`briefBuilder`, `briefPrompt`, `directorService`, `pulse`, `rng`, `rulesAdapter`, `tables`, `tables/director-tables.json`) | `server/director/`. `DirectorService` bere `ModuleServerContext`: stav scény čte/zapisuje přes `ctx.data` (`scene`), beaty přes `ctx.events`, `rulesSystem` a `pulseOverride` z `ctx.settings`. Kontrola `scene.aiMode === 'advanced'` → `data.scene.active`. |
| `solo-rpg-be/src/narrative/contextBuilder.ts` | `server/context/contextBuilder.ts`. **Výjimka:** `estimateTokens` a `transcriptCutoff` používá jádro (`ai/scenePrompt.ts`) → nechat v jádru (např. `ai/tokens.ts`) a zpřístupnit modulu přes SDK. `scene.contextScenes` → `contextSceneIds` z dat modulu (předat parametrem). |
| `solo-rpg-be/src/ai/sceneContextScenes.ts` | `server/context/suggestContextScenes.ts`, volá `ctx.ai.chatWith(game, 'context-scenes', …)`; vrací id scén. |
| routy v `routes/games.ts` ~476–507 (`…/director`, `…/director/brief`, `…/director/event`) a ~516–519 (`…/context-scenes`) | `server/routes.ts` pod `/api/games/:game/modules/experimental-narrator/scenes/:scene/…` + `PUT …/scenes/:scene` pro `active` a `contextSceneIds`. |
| větve `advanced` v `ai/sceneAi.ts` (kontext, brief, událost) a napojení Directoru v `narrative/suggestions.ts` | `server/narratorHooks.ts`: `beforeGenerate` (neaktivní scéna → `null`; jinak sekce `context` z contextBuilderu, sekce `direction` z briefu, `tag: { briefId }`, `included`; chybí výsledek hodu → `ValidationError` se stávající hláškou), `onSuggestionAccepted` → `consume`, `onSceneForgotten` → `clear`. |
| události `director.beat.accepted` atd. | `module.experimental-narrator.beat.accepted` atd. (prefix doplní host) |
| `test/director.test.ts`, `test/directorService.test.ts`, `test/contextBuilder.test.ts` | `modules/experimental-narrator/test/` |

**Přesuny – sdílené typy** (`modules/experimental-narrator/shared/`), z `packages/shared/src/index.ts`:
`RulesSystemSchema`, `PacingPhaseSchema`, `PulseOverrideSchema` (~107–123), celý blok „Director“ (~1238–1415:
`CampaignPulse`, `BriefMode`, `EventType`, `ObstacleKind`, `NO_ROLL_OBSTACLES`, `BeatKind`, `Stakes`, `RollOutcome`,
`RollPhase`, `BriefFocus`, `NarrativeBrief`, `EventBeat`, `DirectorEvent`, `SceneDirector`, `DirectorState`,
`BriefRequest`, `BriefPatch`), `SceneContextSuggestionResponse` (~1541).

**Přesuny – klient** (`modules/experimental-narrator/client/`):

| Odkud | Kam / co s tím |
|---|---|
| `solo-rpg-fe/src/components/DirectorPanel.tsx`, `utils/director.ts` | `client/` (beze změny vzhledu) |
| stav a obsluha Režie ve `StoryEditor.tsx` (`directorBySceneId`, `directorBusy`, `directorOpenFor`, `refreshDirector`, `handleCreateBrief`, patch/clear/abandon, `handlePulseOverride`, načtení při přepnutí scény ~921–933, obnovení po přijetí návrhu ~876–880 a po uložení nastavení ~1330–1341) | `client/DirectorProvider.tsx` (`ClientModule.Provider`): stav v React contextu modulu, obnovování přes `useCampaignEvent`, pravidlo „bez briefu nejdřív režie / chybí výsledek hodu“ přes `useNarratorGuard` (dnes `handleGenerateAi` ~1099–1117, `handlePromptAi` ~1120–1130) |
| vykreslení `DirectorPanel` (~2073–2090) | slot `scene.dock` |
| tlačítko Režie v `InputArea` (`onToggleDirector`, `directorOpen`, `briefPending`) | slot `scene.inputToolbar` (`ToolbarButton`) |
| přepínač režimu a `DirectorSummary` v `AiSceneModal` | slot `scene.aiSettings`: zaškrtávátko „Experimentální AI vypravěč v této scéně“ + souhrn režie |
| výběr kontextových scén v `SceneModal` (`contextScenes`, `onSuggestContextScenes`) | slot `scene.form` (pracuje s id scén; zobrazuje názvy) |
| korekce pulsu v `CampaignSettingsModal`, „Systém pravidel pro režii“ v `RulesModal` | `client/Settings.tsx` (`ClientModule.Settings`) |
| funkce Directoru a `suggestContextScenes` v `utils/api.ts` (~382–408) | `client/api.ts` nad `useModule().api` |
| `aiSuggestion.briefId` | `aiSuggestion.moduleTags['experimental-narrator']?.briefId` |

Registrace: tři řádky v `modules/manifests.ts`, `server.ts`, `client.ts`; `README.md` modulu.

Hotovo, když: po zapnutí modulu v kampani a aktivaci ve scéně funguje Režie jako dřív (viz §5); zlatý test (b) a (c)
dává **stejné snapshoty** při zapnutém modulu a aktivní scéně; (a) stejný při vypnutém.

### Fáze 4 – úklid jádra a migrace dat

Po této fázi nesmí v `solo-rpg-be`, `solo-rpg-fe` a `packages/` zůstat žádná zmínka o Režii
(`grep -i "director|pulse|brief|aiMode|rulesSystem|contextScenes|buildSceneContext"` – povoleny jen CSS `animate-pulse`,
staré SQL migrace a historické migrační funkce v `kinds.ts`).

1. **Shared:** z `SceneMeta` / `SceneInput` pryč `aiMode`, `contextScenes`; z `GameSettings` pryč `rulesSystem`,
   `pulseOverride`; pryč `AiModeSchema`; z `AiUsageSchema` pryč `context` (`upgradeGameAiConfig` starý klíč zahodí);
   z `AiSuggestion` pryč `briefId` (hotovo ve fázi 1).
2. **Entity:** `SceneFields` bez `aiMode` a `director`; scéna **v12** s migrací, která oba klíče odstraní
   (`kinds.ts`); z `LINK_SPECS.scene` pryč `contextScenes`.
3. **SQL migrace `0015_*`:** `ALTER TABLE games DROP COLUMN rules_system, DROP COLUMN pulse_override`;
   `DELETE FROM links WHERE kind = 'contextScenes'`; `DELETE FROM events WHERE kind LIKE 'director.%'`.
4. **Úložiště:** pryč `getSceneDirector` / `saveSceneDirector` (`StorageProvider`, `PostgresProvider` ~1839–1855,
   `ObsidianVaultProvider`), čtení/zápis `aiMode`, `rulesSystem`, `pulseOverride`, `contextScenes`
   (`PostgresProvider`, `VaultImporter`, `ObsidianExporter`, `ObsidianVaultProvider`, `vault/sceneMarkdown.ts`).
   Import ze starého vaultu tyto klíče tiše ignoruje.
5. **BE:** `ai/sceneAi.ts` a `narrative/suggestions.ts` bez jakékoli znalosti Directoru (jen hooky); smazat
   `src/director/`, `src/narrative/contextBuilder.ts`, `src/ai/sceneContextScenes.ts`, routy Directoru.
6. **FE:** `StoryEditor.tsx`, `AiSceneModal`, `InputArea`, `SceneModal`, `CampaignSettingsModal`, `RulesModal`,
   `AiSettingsModal`, `utils/api.ts`, exporty (`utils/exportGame.ts`) bez pokročilého režimu.
7. **Dokumentace:** `docs/ARCHITECTURE_V2.md` je už přepsaná na cílový stav (§4 „AI v jádru“) – po dokončení jen
   odstranit z §4 odstavec o přechodném stavu a z §5 poznámku, co teprve zmizí; `COPILOT_HANDOFF.md` – oprava zmínek
   o `aiMode`, `rulesSystem`, pulsu a Directoru; `README.md` modulu.
8. **Kyselinový test** (jen lokálně ověřit, necommitovat): smazat `modules/experimental-narrator/` a jeho tři řádky →
   build, testy jádra a lint projdou.

## 5. Akceptační kritéria (celek)

1. **Čistá kampaň bez modulů** se chová jako dnes scéna v základním režimu: žádné tlačítko Režie, žádný přepínač
   režimu AI, žádný výběr kontextových scén, žádná korekce pulsu ani „systém pravidel pro režii“; prompt vypravěče je
   shodný se zlatým testem (a).
2. Tlačítko 🧩 v pásu kampaně otevře dialog **Moduly** se seznamem modulů; „Experimentální AI vypravěč“ je v něm
   nezaškrtnutý. Zaškrtnutí i odškrtnutí se uloží a projeví hned, bez reloadu.
3. Se zapnutým modulem: v 🤖 nastavení AI scény lze modul pro scénu aktivovat; pak funguje panel Režie (puls, napětí,
   vytvořit / přehodit / upravit / přeskočit brief, událost přes více beatů, uzavření a zahození události), kontext
   kampaně v promptu, ruční i AI výběr kontextových scén, nastavení pulsu a systému pravidel v nastavení modulu,
   přiřazení AI pro „Výběr kontextových scén“ v 🧠.
4. **Vypnutí** modulu uprostřed rozehrané scény: UI Režie zmizí, další generování je základní, nic nespadne.
   **Opětovné zapnutí:** rozpracovaný brief, událost i historie beatů (puls) jsou zpět.
5. „Smazat data modulu“ odstraní data scén, události i nastavení modulu; jádro nedotčeno.
6. Existující kampaně po migraci: všechny scény základní, modul vypnutý, žádná chyba při načtení (včetně scén se
   starou verzí `fields`).
7. Pád komponenty modulu (vyzkoušet umělou výjimkou) neshodí editor – slot zobrazí krátkou chybu.
8. `npm.cmd run build`, `npm.cmd run test -w solo-rpg-be`, `npm.cmd run lint` (včetně kontroly hranic modulů) zelené.
9. Kyselinový test z fáze 4 bod 8 prošel.

## 6. Na co si dát pozor

- **Autosave nastavení** ve `StoryEditor` posílá celé `GameSettings` – stav modulů do něj nesmí (přepsal by ho starou hodnotou).
- **Názvy vs. id:** API jádra identifikuje scény/postavy většinou jménem, DB id. Data modulu drží **id** a musí snést,
  že entita mezitím zmizela.
- **Návrh přijatý po částech:** dnes se brief spotřebuje až přijetím poslední repliky (`suggestions.ts`, větev
  `remaining.length`). `onSuggestionAccepted` proto volat jen při úplném přijetí.
- **Stav návrhů je v paměti procesu** (`SuggestionService.scenes`) – `moduleTags` jsou součástí návrhu, nic dalšího
  si host v paměti držet nemusí.
- **Pořadí sekcí promptu** je domluvené (`scenePrompt.ts`, komentář v záhlaví) – sloty `context` a `direction` musí
  sedět přesně na dnešní místa; hlídají to zlaté testy.
- **`included` / `contextIncluded`** dnes plní contextBuilder a zobrazuje je panel návrhu – po změně je plní moduly.
- **Výkon FE:** hodnota `CampaignContext` přes `useMemo`; sloty nesmí způsobit překreslení celého editoru při psaní.
- **Neslučovat fáze.** Fáze 1–2 nesmí změnit chování; fáze 3 jen stěhuje; mazání a migrace dat až ve fázi 4.

## 7. Otevřené body k rozhodnutí při implementaci (zeptat se Lukáše, pokud na ně dojde)

- Kam s testy modulu, kdyby Vitest neuměl glob mimo `solo-rpg-be` (architektura §3.3 bod 3).
