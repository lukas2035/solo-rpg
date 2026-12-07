# Zadání: AI generování – jádro + moduly „Začátek scény“, „Náhodná tabulka“ a „Tah vypravěče“

Zadání pro implementaci (Claude Opus 5.5). Architektura a zdůvodnění jsou v `docs/ARCHITECTURE_AI_GENERATION.md` –
**přečti ji celou, než začneš**; tady je jen co, v jakém pořadí a jak poznat, že je hotovo. Framework modulů:
`docs/ARCHITECTURE_MODULES.md`. Pravidla repa: `AGENTS.md`.

---

## 1. Cíl

1. Do jádra a SDK doplnit **obecnou** podporu AI generování: generátory jako rozšiřující bod modulů, sestavovač
   kontextu jako vyměnitelný druh modulu (zatím žádný neexistuje), skrytou paměť scény, záznam běhů se stopou a UI
   k tomu (spouštěč, prohlížeč stopy, dialog skryté paměti, výběr builderu).
2. Postavit na tom tři moduly: **`scene-opening`**, **`random-table`** a **`narrator-turn`**.

Po fázích 1 a 2 (bez modulů) se aplikace **nesmí viditelně změnit**.

## 2. Rozhodnutí, která už padla (neotevírat)

- Builder dodává jen věci mimo aktuální scénu; materiál aktuální scény si skládá generátor.
- Builder se vybírá v 🧠 Nastavení AI (`GameAiConfig.contextBuilder`), nejvýš jeden, výchozí žádný; přepnutí platí hned.
- Skrytá paměť scény je součást jádra a přikládá se ke každému běhu generování v téže scéně.
- Běhy se ukládají do DB včetně zpráv, drží se posledních 200 na kampaň; jen u generování z modulů.
- Vestavěný AI vypravěč 🤖, próza, shrnutí a korekce se v tomto zadání **nemění a nerozšiřují**. Vestavěného
  vypravěče později nahradí modul `narrator-turn`; jeho odstranění z jádra je **samostatné budoucí zadání**
  (architektura §11) – tady se z něj nic nemaže ani nestěhuje.
- Zadání kampaně pro AI (`GameAiConfig.generationBrief`) jde do každého běhu a obsahuje jen to, co platí celou
  kampaň; prompt vypravěče (`Narrator.aiPrompt`) generátory nečtou.
- Atmosféra a typ scény = zadání scény (`SceneMeta.aiPrompt`, beze změny tvaru `fields`); jádro ho přikládá ke
  každému běhu v té scéně. Není to věc builderu. Scény 🔞 mohou použít jinou AI (`GeneratorSpec.aiUsageAdult`).
- `scene-opening` vytváří v hrané scéně i tajné pozadí (do skryté paměti až při vložení textu do scény).
- Velikosti tabulky: 6 / 10 / 20.

## 3. Na co si dát pozor

- **Žádný kód ani jméno modulu v jádru.** Fáze 1 a 2 jsou commity bez jediné zmínky o `scene-opening` /
  `random-table` / `narrator-turn`. Testy jádra používají falešné moduly definované v testu (vzor: `solo-rpg-be/test/moduleHost.test.ts`).
- **Kyselinový test:** po smazání složek všech tří modulů a jejich řádků v `modules/*.ts` projde build, testy i lint.
- Zlatý test promptu vestavěného vypravěče (`solo-rpg-be/test/narratorPrompt.golden.test.ts`) musí projít beze změny.
- Schéma DB se mění přes `npm.cmd run db:generate -w solo-rpg-be`; migraci commitni s kódem.
- Typy sdílené BE a FE (`GenerationRun`, `GenerationTrace`, `SceneMemoryItem`, `ContextSection`, `ContextSource`)
  do `packages/shared` se Zod schématem; SDK je re‑exportuje. Typy jednoho modulu do `modules/<id>/shared/`.
- `GameAiConfig` je uložený JSON – nová pole `contextBuilder` (`null`) a `generationBrief` (`''`) musí mít výchozí
  hodnotu, aby prošly staré kampaně; `validateGameAiConfig` nesmí `contextBuilder` zahazovat kvůli neznámému id.
- V pracovním stromu mohou být Lukášovy rozdělané změny – nepřepisovat, nepřibalovat.
- PowerShell 5: `npm.cmd`, `;` místo `&&`, žádné české uvozovky v příkazech.
- Texty UI a komentáře česky; FE Tailwind + `var(--accent)`.

## 4. Fáze

Každá fáze = samostatný commit (nebo několik); po každé `npm.cmd run build`, `npm.cmd run lint`,
`npm.cmd run db:up ; npm.cmd run test -w solo-rpg-be`.

### Fáze 1 – jádro na serveru

SDK (`packages/module-sdk`):
- `index.ts`: `GeneratorSpec`, `ModuleManifest.generators`, `ModuleManifest.contextBuilder`.
- `server.ts`: `ContextBuilder`, `ContextRequest`, `BuiltContext`, `ServerModule.contextBuilder`, `ModuleGeneration`,
  `GenerationRequest`, `GenerationMaterial`, `GenerationResult`, `ModuleSceneMemory`; `ctx.generation`, `ctx.memory`.
- Přesunout `formatTranscript` a `parseSpeakerLines` ze `solo-rpg-be/src/ai/scenePrompt.ts` do SDK, v jádru
  re‑export (žádná změna chování).

Shared: schémata z §3 výše; `GameAiConfig.contextBuilder`, `GameAiConfig.generationBrief`.

BE:
- Tabulky `generation_runs`, `scene_memory`; sloupec `ai_requests.generation_run_id` (+ `ChatMeta`, `AiRequest`).
- `moduleHost/generation.ts` – běh podle architektury §4.2 (ověření, kontext, paměť, pojistka vložení, volání AI,
  uložení, ořez). `moduleHost/contextBuilders.ts` – účinný builder kampaně (§5.2, §5.3).
- Úložiště běhů a paměti (vzor `storage/ModuleRepository.ts`).
- `validateRegistry`: nové kontroly (§3.1).
- `config.ai.generationRunsKept` (výchozí 200).
- Routy jádra: běhy (§6.4), skrytá paměť (§7.3).
- „Smazat data modulu“ (`ModuleHost.deleteData`) smaže i běhy modulu; položky skryté paměti **nechá** (jsou to data scény).

Testy (falešný modul s generátorem, falešný builder, AI nahrazená stubem):
- bez builderu je kontext prázdný a `contextMarkdown === ''`;
- zadání kampaně: prázdné → `briefMarkdown === ''`; neprázdné se musí objevit ve zprávách (pojistka);
- zadání scény: totéž pro `sceneBriefMarkdown`; jiná scéna ho nedostane;
- scéna 🔞 použije `aiUsageAdult`, běžná `aiUsage`; generátor bez `aiUsageAdult` vždy `aiUsage`;
- vybraný, ale vypnutý builder se nevolá; zapnutý se volá s `consumer` a `budgetTokens`;
- výjimka builderu → běh `error`, chyba jde ven;
- paměť scény se přiloží; jiná scéna ji nedostane; `options.memory: false` ji vynechá;
- pojistka: `buildMessages`, který neprázdnou paměť nevloží, skončí chybou;
- `parse` vyhodí → běh `rejected` s `responseText` ve stopě;
- běh s přiloženou pamětí je `secret`; `GET …/runs/:id` bez `reveal` nevrátí `trace`;
- ořez: po 201. běhu jich je 200;
- smazání scény smaže běhy i paměť;
- neznámý `generatorId`, nepovolený režim scény, cizí `parentRunId` → `ValidationError`.

### Fáze 2 – jádro na klientu

- SDK `client.tsx`: `ClientModule.generators`, `GeneratorDialogProps`, `SceneInsert`, `insertIntoScene`,
  `showGenerationRun`; `ui/GenerationTraceButton`.
- `moduleHost/GeneratorLauncher.tsx` (✨ + nabídka + „Historie generování“), vložit do `SceneBar` vedle ✏️.
- `moduleHost/GenerationRunModal.tsx` (prohlížeč stopy, vše sbalené, tajný běh po potvrzení) + seznam běhů scény.
- Dialog skryté paměti scény + tlačítko 🔒 v `SceneBar` (jen když scéna položky má).
- `AiSettingsModal`: sekce „Zadání pro generátory“ (jen když registr má modul s generátorem) a „Kontext pro
  generátory“ (jen když registr má modul s `contextBuilder`).
- `SceneModal`: pole „Zadání scény pro AI“ (`aiPrompt`) – jen když registr má modul s generátorem.
- SDK hook `useEmptySubmitAction` + napojení v `InputArea` / `StoryEditor` podle architektury §8.4 (vestavěný
  vypravěč má přednost, je‑li ve scéně zapnutý; bez modulů beze změny chování). Zapsat do `ARCHITECTURE_MODULES.md` §8.4.
- `AiRequestHistory`: 🔍 u řádků s `generationRunId`.
- `insertIntoScene` ve `StoryEditor` (hraná scéna – text i repliky s mluvčími) a `ProseEditor` (próza) podle
  architektury §8.2.
- Dokumentace: do `ARCHITECTURE_MODULES.md` doplnit odkaz na nové rozšiřující body (§2 pojmy, §4.1 manifest, §6.1,
  §8.2, §11 – škrtnout „vkládání textu do scény“, §12 kontrolní seznam); `ARCHITECTURE_V2.md` §4.5 a §6;
  `modules/README.md`; v `ARCHITECTURE_AI_GENERATION.md` opravit vše, co se při implementaci ukázalo jinak,
  a změnit stav z „návrh“.

Ověření: bez zapnutého modulu s generátorem není v UI nic nového (žádné ✨, žádné 🔒, žádná sekce v 🧠).

### Fáze 3 – modul `scene-opening`

Podle architektury §9.1. Navíc:
- Systémové prompty jako soubory `server/prompts/*.md` (česky), ať je Lukáš může ladit bez zásahu do kódu.
- Prompt obrázku: vyjít z `solo-rpg-be/prompts/image-prompt.md` (zkopírovat a upravit do modulu, neimportovat).
- Styl pro 🔞 scény podle architektury §9.1: zaškrtávátko připisuje blok na konec zadání scény; výchozí text je
  v příloze A tohoto zadání – převzít **doslova** do `shared/` modulu jako výchozí hodnotu nastavení `adultStyle`
  a nabídnout k úpravě ve formuláři nastavení modulu. Testy: zaškrtnutí připíše blok, odškrtnutí ho odebere,
  stav zaškrtávátka se pozná ze zadání, generování se stylem označí scénu 🔞.
- Testy: sestavení zpráv (snapshot) pro hranou scénu a prózu, s kontextem i bez; druhý běh má `parentRunId`
  a nedostane paměť; routa generování nevrací tajné pozadí; do skryté paměti se zapíše až po `accept`, zahozený
  běh nic nezanechá; v próze tajné pozadí nevzniká.
- `README.md` modulu.

Ověření ručně: nová scéna → ✨ → Začátek scény → text → Vložit (hraná: záznam vypravěče + 🔒 ukazuje 1 položku;
próza: text v dokumentu); se zaškrtnutým Midjourney je prompt ke zkopírování; 🔍 ukáže obě volání.

### Fáze 4 – modul `random-table`

Podle architektury §9.2. Ve skrytém režimu hráč vidí jen vyprávění (rozhodnuto).
- Parsování tabulky: JSON pole přesně N neprázdných řetězců (Zod); model občas obalí odpověď blokem kódu – očistit
  jako `cleanImagePrompt`.
- Los na serveru: `crypto.randomInt`.
- Skrytý režim: routa nikdy nevrací řádky; test to hlídá.
- Testy: viditelný i skrytý tok, zápis do skryté paměti po určení hodu, výklad dostane paměť, odkrytí.

Ověření ručně (Lukášův scénář): skrytá tabulka 20 → zadám 17 → vidím vyprávění, ne řádek → 🔒 ukazuje 1 položku →
Odkrýt ukáže, co bylo pod 17.

### Fáze 5 – modul `narrator-turn`

Podle architektury §9.3. **Píše se nově** – ze stávajícího vypravěče se smí převzít znění promptu
(`solo-rpg-be/prompts/scene-prompt.md`, `rules-prompt.md` – zkopírovat do modulu a upravit) a přes SDK
`formatTranscript` / `parseSpeakerLines`; nic dalšího z jádra se nestěhuje ani nemaže.
- Vestavěný vypravěč 🤖 musí fungovat dál beze změny (zlatý test, `suggestions.test.ts`).
- Enter v prázdném políčku spustí „Tah vypravěče“ (`useEmptySubmitAction`); ve scéně se zapnutým vestavěným
  vypravěčem má přednost on.
- Testy: zprávy obsahují zadání kampaně a skrytou paměť; postavy hrané AI vs. hráčem; ořez přepisu; důvody
  odmítnutí jdou do dalšího běhu; výstup s neznámým mluvčím.

Ověření ručně (Lukášův scénář): Začátek scény s tajným pozadím → napíšu „podívám se za roh“ → Tah vypravěče →
odpověď odpovídá tajnému pozadí, které jsem neviděl (zkontrolovat přes 🔒 Odkrýt až potom).

### Další (mimo toto zadání)
`context-notes` (první builder + náhled kontextu), **odstranění vestavěného vypravěče z jádra** včetně promptů
vypravěčů a sloučení na jediného vypravěče kampaně (architektura §11 – až Lukáš potvrdí, že `narrator-turn` stačí),
modul typů scén se stylem psaní (architektura §9.5), úklid starých tlačítek na scéně.

V tomto zadání se s vypravěči **nic nedělá**: nové moduly jejich prompt nečtou a text vkládají pod vypravěčem scény.

## 5. Akceptační kritéria (celek)

1. Build, lint (včetně hranic modulů) a testy BE projdou.
2. Bez modulů s generátory se UI ani prompty jádra nezměnily.
3. Kyselinový test (smazání všech tří modulů) projde.
4. Každý běh generování je dohledatelný v „Historii generování“ scény a jde u něj zobrazit přesně to, co odešlo.
5. Skrytá tabulka: hráč se k řádkům bez výslovného odkrytí nedostane (ani přes dialog, ani přes prohlížeč stopy
   bez potvrzení).
6. Přepnutí builderu v 🧠 se projeví u nejbližšího běhu (ověřeno testem s falešným builderem).

## 6. Otevřené body

Žádné – vše z rozhovoru je rozhodnuto (skrytá tabulka ukazuje jen vyprávění; Enter v prázdném políčku spouští
`narrator-turn` přes `useEmptySubmitAction`; tlačítka modulu jsou vidět, dokud je modul zapnutý, bez vypínače po
scénách). Co se objeví při implementaci, řeš podle §7.

## 7. Když narazíš

Zásadní odchylku od architektury (jiný tvar kontraktu, jiné místo v UI, změna chování jádra) nejdřív **konzultuj
s Lukášem**. Drobnosti rozhodni sám a zapiš do architektury.

## Příloha A – výchozí text stylu pro 🔞 scény (`scene-opening`, nastavení `adultStyle`)

První řádek je pevná značka, podle které dialog blok v zadání scény pozná – neměnit. Zbytek si Lukáš doplní
(hlavně o příklady).

```md
**Styl scény (🔞):**
Tohle je erotická scéna pro dospělé, silně explicitní. Všechny postavy jsou dospělé a jednají dobrovolně.
- Piš otevřeně a bez obalu. Nic nezamlžuj, nepřeskakuj, nestříhej pryč a nenahrazuj náznakem ani metaforou.
- Používej expresivní, vulgární výrazy – záměrně, v popisu i v přímé řeči. Věci nazývej pravými jmény,
  vyhni se eufemismům, lékařským termínům a květnatým opisům.
- Soustřeď se na fyzické detaily a na to, co je vidět: těla, dotyky, pohyb, polohy, výrazy tváře, reakce těla.
  K tomu zvuky, dech, teplo, vůně a chuť.
- Popisuj konkrétně a postupně, krok za krokem. Nespěchej k vyvrcholení a neshrnuj.
- Postavy mluví a reagují po svém – přímá řeč je stejně syrová jako popis.
- Nemoralizuj, neomlouvej se, nepřidávej varování ani komentáře mimo příběh.

Příklady:
(doplní Lukáš)
```