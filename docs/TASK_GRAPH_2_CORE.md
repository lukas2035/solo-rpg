# Zadání 2/3: Graf entit v jádru

Zadání pro implementaci (Claude Opus 5.5). Architektura a zdůvodnění: `docs/ARCHITECTURE_ENTITY_GRAPH.md` –
**přečti ji celou, než začneš**; tady je jen co, v jakém pořadí a jak poznat, že je hotovo. Pravidla repa:
`AGENTS.md`. Framework modulů: `docs/ARCHITECTURE_MODULES.md`.

**Předpoklad:** hotové `docs/TASK_GRAPH_1_CLEANUP.md` (žádné nitě, frakce, questy, lore; místo má jen název,
rodiče, obrázek a stav; jediný vypravěč). **Navazuje** `docs/TASK_GRAPH_3_MODULES.md` – moduly tady nezačínej.

---

## 1. Cíl

Do jádra přibude obecný graf entit, který jde plnit a číst **ručně, bez AI a bez modulů**:

1. druhy entit `storyline` (dějová linka) a `other` (ostatní) vedle `character` a `location`,
2. společné údaje entit grafu: další jména, stav, tajemství, poznámky,
3. vazby mezi entitami s větou o vztahu,
4. scéna patří do jedné dějové linky; kampaň má aktuální linku,
5. historie změn grafu s vrácením a ochrana před návratem děje,
6. API grafu pro jádro i moduly, rozšíření kontraktu modulů,
7. UI: prohlížeč grafu, detail entity, správa linek, hromadné přiřazení scén.

Aplikace musí jít hrát, aniž hráč na graf sáhne (architektura §8.3): scéna bez linky, prázdný graf a kampaň bez
aktuální linky jsou platné stavy.

## 2. Rozhodnutí, která už padla (neotevírat)

- Čtyři druhy v grafu: postava, dějová linka, místo, ostatní. Žádná pole podle druhu kromě `status` u linky.
- Jeden druh vazby mezi entitami (`related`) s volným textem; mezi dvěma entitami nejvýš jedna, čte se oběma směry.
- Scéna patří nejvýš do jedné linky. Linka může mít nadřazenou linku, místo nadřazené místo.
- Linky zakládá hráč. Hráčské postavy se k linkám nepřipojují automaticky (to hlídá až modul; jádro to nezakazuje).
- Poznámkové listy (`note`) **nejsou** součást grafu – nesahat na ně.
- Tajemství entity hráč nevidí, dokud si ho neodkryje.
- Historie změn se neořezává; vrácení je nová změna.
- **Nové API grafu mluví v ID**, ne ve jménech (směr z `ARCHITECTURE_V2.md` §5 technický dluh). Stávající API scén
  a postav (jména) se kvůli tomu nepředělává.

## 3. Na co si dát pozor

- **Žádný kód ani jméno modulu v jádru.** Jádro nesmí vědět o `graph-update` ani `context-graph`.
- Změna tvaru `fields` = zvýšení verze + migrace ve stejném commitu; `fields` se nečtou bez Zodu.
- Jména entit jsou jedinečná v rámci druhu a kampaně (unikátní index `(game_id, kind, lower(name))`). API grafu
  vrací při kolizi `ConflictError` s id existující entity, aby volající mohl použít ji.
- **Tajemství nesmí odejít na klienta samo od sebe** – není v `GameDetail` ani ve snímku kampaně pro moduly. Klient
  dostává jen `hasSecret`; text až na výslovné odkrytí.
- `ObsidianVaultProvider implements StorageProvider` – nové metody rozhraní tam musí být (stačí vyhodit
  „nepodporováno“, jako dnes `appendEvent` nic nedělá). Export grafu do Obsidianu není součást zadání.
- Předvolby kampaně FE ukládá celé s prodlevou (autosave). Aktuální linku proto mění jen FE přes stejný stav;
  když ji BE zneplatní (smazání linky), FE si musí stav obnovit, jinak ji autosave vrátí.
- PowerShell 5, čeština v UI a komentářích, Tailwind + `var(--accent)`.

## 4. Datový model

### 4.1 Druhy a pole
- `EntityKindSchema`: přidat `storyline` (prefix id `stl`) a `other` (prefix `oth`).
- Pole společná čtyřem druhům grafu (ve `fields`, proto zvýšení verze u `character` a `location`):
  - `secret: string` (výchozí `''`),
  - `stateSceneId: string | null` – scéna, ze které pochází současný stav (ochrana §6),
  - `secretSceneId: string | null` – totéž pro tajemství.
- `StorylineFields`: navíc `status: 'active' | 'closed'`.
- Stav = sloupec `entities.ai_state`, další jména = `entities.aliases`, poznámky hráče = `entities.notes`
  (všechny tři existují). Obrázek = stávající sloupce obrázku.

### 4.2 Vazby
- `related`: mezi dvěma entitami grafu, `links.data = { note: string, by: 'player' | 'ai' }`. Dvojice je
  neuspořádaná – API před zápisem hledá vazbu v obou směrech; směr uložení = z čí strany je věta napsaná.
- `parent`: linka → linka, místo → místo (kontrola cyklu jako dnes `resolveParent`).
- `storyline`: scéna → linka, nejvýš jedna. V API `SceneMeta.storylineId: string | null`,
  `SceneInput.storylineId?: string | null`.
- Doplnit do `LINK_SPECS`.

### 4.3 Aktuální linka kampaně
- `CampaignPreferences.currentStorylineId: string | null` (výchozí `null`; nový klíč nepotřebuje migraci).
- `createScene`: nemá‑li vstup `storylineId`, scéna dostane aktuální linku kampaně (pokud existuje a není uzavřená).
- Smazání linky: BE předvolbu vynuluje.

### 4.4 Sdílené typy (`packages/shared`, se Zodem)
`GraphEntityKind`, `GraphEntity { id, kind, name, aliases, state, stateSceneId, notes, hasSecret, image,
status?, parentId?, createdAt, updatedAt }`, `GraphLink { id, fromId, toId, note, by }`, `GraphSnapshot { entities,
links }`, `GraphChange` (§5), vstupy pro založení a úpravu, `GraphOrigin { by: 'player' | 'ai', sceneId?: string,
runId?: string, moduleId?: string }`.

## 5. Historie změn

- Každá změna grafu přes API grafu zapíše do `events` událost `graph.change`. Zapisuje **jádro** uvnitř API (ne
  modul přes `ctx.events`, ty mají předponu modulu).
- Payload: `{ op, entityId?, linkId?, otherEntityId?, field?, before, after, by, sceneId?, runId?, moduleId?,
  skipped?: string, revertOf?: number }`.
  `op`: `entity.create`, `entity.update` (jedno pole na událost: `name`, `aliases`, `state`, `secret`, `notes`,
  `status`, `parent`, `image`), `entity.delete`, `entity.merge`, `link.set`, `link.remove`, `scene.storyline`,
  `scene.location`.
- Zapisují se i ruční úpravy hráče a i **přeskočené** změny (ochrana §6) s důvodem.
- Čtení: nová metoda úložiště s filtrem podle entity, scény, běhu a stránkováním (dnešní `listEvents` filtr podle
  obsahu neumí; přidej dotaz nad `payload` a případně index). U změn tajemství se `before` / `after` klientovi
  neposílají bez odkrytí.
- **Vrácení:** `revertGraphChange(changeId)` provede opačnou změnu jako novou událost (`revertOf`); vrácení založení
  entity ji smaže jen tehdy, když na ni mezitím nevzniklo nic dalšího, jinak chyba s vysvětlením. `revertGraphRun(runId)`
  vrátí všechny změny běhu v opačném pořadí. „Obnovit tuto verzi“ = nastavit pole na `before`/`after` starší změny.

## 6. Ochrana před návratem děje (architektura §6.5c – závazné)

Vynucuje **jádro** v API grafu, aby platila pro jakýkoli modul:
- Změna `state`, `secret`, `status` linky nebo přepsání věty existující vazby s `origin.by === 'ai'` a `origin.sceneId = S`
  se provede jen tehdy, když dosavadní hodnota nepochází ze scény **pozdější** než S (pořadí = `SceneMeta.order`).
  U stavu a tajemství se porovnává `stateSceneId` / `secretSceneId`; u vazby se scéna původu uloží do `data`.
- Jinak se změna neprovede, zapíše se `graph.change` se `skipped: 'newer'` a API vrátí, že byla přeskočena.
- Úspěšná změna nastaví příslušné `…SceneId` na S. Změna hráčem nastaví `…SceneId` na poslední scénu kampaně.
- Vždy povoleno: nová entita, nová vazba, další jméno, místo scény.
- Změny bez `origin.sceneId` od AI nejsou dovolené pro `state` / `secret` (chyba) – vyjma operace uzavření linky,
  která uvede poslední scénu linky.

## 7. API

### 7.1 Úložiště (`StorageProvider` v `packages/module-sdk/src/storage.ts`, implementace `PostgresProvider`)
Všechny zápisy berou `origin: GraphOrigin` a vracejí provedené / přeskočené změny.
- `getGraph(game): GraphSnapshot` (bez textů tajemství),
- `getGraphSecrets(game, entityIds): Record<id, string>` (jen server),
- `createGraphEntity`, `updateGraphEntity`, `deleteGraphEntity`, `mergeGraphEntities(game, keepId, removeId)`
  (přesune vazby, další jména a scény; kolizní vazby spojí – věty za sebe),
- `setGraphLink(game, aId, bId, { note })`, `removeGraphLink`,
- `setScenesStoryline(game, sceneIds, storylineId | null)` (hromadně),
- `listGraphChanges`, `revertGraphChange`, `revertGraphRun`.

Postava založená přes graf: z `name` udělej `firstName` (první slovo), `lastName` (zbytek), `nickname` jako
u `CharacterModal`. Přejmenování postavy zůstává ve stávajícím API postav; `GraphEntity.name` postavy je jen ke čtení.

### 7.2 Routy jádra (`/api/games/:game/graph/…`)
Čtení grafu, CRUD entit a vazeb, sloučení, hromadné přiřazení linky, historie, vrácení, odkrytí tajemství
(`GET …/graph/entities/:id/secret`). Routy volají API s `origin.by = 'player'`.

### 7.3 Kontrakt modulů (doplnit obecně, zapsat do `ARCHITECTURE_MODULES.md` §6.3, §8.1, §8.3)
- **Server:** `ctx.storage` má metody z 7.1. Nový hook životního cyklu `lifecycle.onSceneSummarized(game, sceneId)`:
  jádro ho zavolá po uložení scény, když se **text shrnutí změnil a není prázdný** (`PATCH /scenes/:scene`,
  `routes/games.ts`; vzor rozeslání `ModuleHost.sceneDeleting`). Volá se jen zapnutým modulům, **nečeká se na něj**
  a jeho chyba se jen zaloguje – uložení scény nesmí zpomalit ani shodit. Hromadné shrnutí (smyčka ve FE,
  `fillMissingSummaries`) ukládá scény popořadě, takže hooky přijdou v pořadí děje.
- **`BuiltContext.secret?: boolean`** (`ContextBuilder`): vrátí‑li builder `secret: true`, jádro označí běh
  generování jako tajný (stejně jako při neprázdné skryté paměti, `moduleHost/generation.ts` L85, L116).
- **Pomocná funkce v SDK** (čistá, bez DB): `graphNeighborhood(snapshot, rootIds, { depth, hubThreshold,
  noExpandIds })` – vrátí entity a vazby okolí po krocích; přes uzly s více než `hubThreshold` vazbami a přes
  `noExpandIds` se nerozbaluje. Budou ji používat oba moduly.
- **Klient:** `CampaignSnapshot.graph: GraphSnapshot` a `currentStorylineId`; slot `entity.form` vložit i do detailu
  entity grafu (dnes je jen v `CharacterModal`) s `kind` a `entityId`; událost `graph.changed` po každé změně grafu,
  kterou klient provedl nebo po `reload()`.
- `GenerationMaterial.detail` / `ContextRequest.detail` (`GameDetail`) graf neobsahují – moduly si ho čtou přes
  `ctx.storage.getGraph`.

## 8. UI jádra (architektura §7; vizuální prohlížeč §7.1 je až v zadání 3)

- **Prohlížeč grafu** nahradí postranní panel míst: záložky Dějové linky / Postavy / Místa / Ostatní, hledání podle
  jména a dalších jmen. Linky jako strom (dílčí pod nadřazenou), uzavřené odlišené. Místa jako strom.
- **Detail entity** (jeden dialog pro všechny druhy; u postavy odkaz na stávající `CharacterModal` pro jméno
  a portrét): jméno, další jména, stav, poznámky, tajemství za „Odkrýt“, vazby s větami (přidat, upravit, odebrat),
  scény (u linky její scény, u místa scény na něm, u postavy scény s ní), záložka **Historie** s „obnovit tuto
  verzi“, slot `entity.form`. Tlačítka Smazat a „Sloučit s…“.
- **Dějové linky:** založit, založit dílčí, přejmenovat, uzavřít / znovu otevřít, nastavit jako aktuální.
  **Přepínač aktuální linky** na pásu scény (`SceneBar`) – výběr z neuzavřených linek + „žádná“.
- **Scéna:** v `SceneModal` výběr linky (výchozí = aktuální linka kampaně); u výběru místa možnost založit nové.
- **„Nová entita“ ze scény:** tlačítko na pásu scény; založí postavu, místo nebo ostatní, **rovnou připojí k lince
  rozehrané scény** a nabídne pole na větu o vztahu. Stejně „připojit existující“.
- **Hromadné přiřazení linky:** v přehledu scén (`SceneSummariesModal`) zaškrtávání scén (i rozsah se Shift)
  a „Přiřadit linku…“. U scény je vidět její linka; filtr „bez linky“.
- **Výběr postav do scény** (`CharacterPicker`, `CharacterPickerModal`): nejdřív postavy připojené k lince scény
  a jejím nadřazeným, pak ostatní podle dnešního řazení.
- **Historie změn kampaně:** dialog se seznamem změn (seskupené podle běhu / ruční), filtr podle scény a entity,
  „vrátit“ u položky i u běhu.

Žádné formuláře s parametry navíc. Texty česky; v UI „Dějová linka“, „Dílčí linka“, „Vazba“, „Stav“, „Tajemství“.

## 9. Fáze

Každá fáze = samostatný commit (nebo několik); po každé build, lint, testy BE.

### Fáze 1 – data a úložiště
Shared typy; `kinds.ts` (nové druhy, verze `character` a `location`, migrace); `ids.ts`; `LINK_SPECS`;
`PostgresProvider` – API z §7.1 včetně historie (§5) a ochrany (§6); `createScene` s aktuální linkou; stuby
v `ObsidianVaultProvider`.

Testy (`solo-rpg-be/test`, vlastní soubor):
- založení, úprava, smazání entity každého druhu; kolize jména vrací id existující entity;
- vazba je mezi dvojicí jedna bez ohledu na směr; věta a autor se uloží;
- rodič linky a místa, odmítnutí cyklu;
- scéna a linka: přiřazení, hromadné přiřazení, nová scéna dostane aktuální linku, bez aktuální linky nic;
- sloučení dvou entit přenese vazby, jména a scény;
- historie: každá změna má záznam s před/po a původem; vrácení změny i celého běhu; filtr podle entity;
- **ochrana (povinný test z architektury §6.5c):** entita se stavem ze scény 40, změna od AI ze scény 12 se
  neprovede a zapíše se jako přeskočená; nová vazba z téže scény projde; změna od AI ze scény 41 projde; ruční
  úprava hráčem nastaví původ na poslední scénu;
- tajemství není v `getGraph`, je v `getGraphSecrets`;
- migrace `character` a `location` na novou verzi.

### Fáze 2 – routy a kontrakt modulů
Routy §7.2; hook `onSceneSummarized`; `BuiltContext.secret`; `graphNeighborhood` v SDK; dokumentace kontraktu
(`ARCHITECTURE_MODULES.md` §6.3, §8.1, §8.3 – a případně `check-module-boundaries.mjs`, pokud katalog hlídá).

Testy: routy grafu (včetně toho, že odpověď neobsahuje tajemství bez odkrytí); hook se zavolá jen při změně
neprázdného shrnutí, jen zapnutému modulu, výjimka v hooku neshodí uložení (falešný modul v testu, vzor
`test/moduleHost.test.ts`); builder se `secret: true` označí běh jako tajný; `graphNeighborhood` – hloubka, práh
hodně propojených uzlů, `noExpandIds`.

Po fázích 1 a 2 se UI **nesmí viditelně změnit**.

### Fáze 3 – UI: prohlížeč, detail, linky
Prohlížeč grafu místo panelu míst, detail entity s historií, správa linek, přepínač aktuální linky, linka
v `SceneModal`, „nová entita“ ze scény, `CampaignSnapshot.graph`, slot `entity.form` v detailu, událost `graph.changed`.
Smazat `LocationsPanel` a `LocationModal` ze zadání 1 (nahrazuje je prohlížeč a detail).

### Fáze 4 – UI: hromadné přiřazení, výběr postav, historie kampaně
Zaškrtávání a „Přiřadit linku…“ v přehledu scén, řazení výběru postav podle linky, dialog historie změn.

### Fáze 5 – dokumentace
`ARCHITECTURE_V2.md` (§0, §1.1, §3 datový model: druhy, stav, vazby, historie; §6 stav a plán),
`ARCHITECTURE_ENTITY_GRAPH.md` (§9 krok 2 hotov; upřesnit, co se při implementaci rozhodlo jinak),
`ARCHITECTURE_MODULES.md` (viz fáze 2), `README.md`.

## 10. Ověření celku

1. Build, lint, testy zelené. Kyselinový test modulů (smazání všech modulů) projde.
2. Ručně, **bez jediného zapnutého modulu**, podle Lukášova příkladu (architektura §3.3):
   - založit linku „Práce od Vectra Logistics“, nastavit ji jako aktuální, založit scénu → patří do linky;
   - ze scény založit postavu Martin s větou „přivítal Marka a zadal mu úkol“ → je připojená k lince;
   - připojit existující postavu Julii;
   - založit dílčí linku „První návštěva skladu“, místo „Sklady Vectra Logistics“ a pod ním „Kancelář“;
   - přejmenovat linku → vše drží;
   - upravit stav místa, podívat se do historie, vrátit změnu;
   - přepnout aktuální linku na „žádná“, založit scénu → nemá linku, nic nespadne;
   - v přehledu scén označit tři scény a přiřadit jim linku.
3. Kampaň bez jediné entity grafu se otevře a hraje jako před zadáním.

## 11. Když narazíš na něco, co tu není

Podrobnosti tvaru API a rozložení UI jsou na tobě, pokud dodržíš rozhodnutí z §2 a architekturu. Změna, která by
se dotkla rozhodnutí (druhy entit, kdo co píše, ochrana, tajemství), není na tobě – **zeptej se Lukáše**.
