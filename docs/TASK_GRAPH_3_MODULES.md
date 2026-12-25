# Zadání 3/3: Moduly `graph-update` a `context-graph`, vizuální prohlížeč grafu

Zadání pro implementaci (Claude Opus 5.5). Architektura a zdůvodnění: `docs/ARCHITECTURE_ENTITY_GRAPH.md`
(§5, §6, §7.1, §8) – **přečti ji celou**. Pravidla repa: `AGENTS.md`. Moduly: `docs/ARCHITECTURE_MODULES.md`
(§12 kontrolní seznam), generování: `docs/ARCHITECTURE_AI_GENERATION.md` (§4, §5, §6).

**Předpoklad:** hotové `docs/TASK_GRAPH_1_CLEANUP.md` a `docs/TASK_GRAPH_2_CORE.md` (graf v jádru, API grafu,
hook `onSceneSummarized`, `BuiltContext.secret`, `graphNeighborhood`, slot `entity.form` v detailu entity).

---

## 1. Cíl

1. Modul **`graph-update`** („Aktualizace grafu“): AI po shrnutí scény (a na pokyn) zapíše do grafu, co se ve scéně
   stalo – nové entity, stavy, tajemství, vazby.
2. Modul **`context-graph`** („Kontext z grafu“): sestavovač kontextu, který bez AI vypíše dějovou linku scény
   a její okolí.
3. **Vizuální prohlížeč grafu** v jádru (jen čtení).

Vzory: `modules/scene-opening` a `modules/narrator-turn` (rozložení složek, `manifest.ts`, `server/`, `client/`,
`shared/`, `test/`, prompty v `.md` čtené při každém běhu, integrační testy rout proti testovací DB).

## 2. Rozhodnutí, která už padla (neotevírat)

- AI zapisuje do grafu **rovnou**, bez schvalování; hráč změny vidí a může je vrátit. Výjimka: u druhů nastavených
  na „zeptat se“ (výchozí: místa) se založení nabídne k potvrzení.
- AI **nemaže** entity ani vazby, **nezakládá dějové linky**, **neřadí scény do linek** a nesahá na poznámky hráče,
  věty vazeb napsané hráčem, portréty ani jména postav.
- **Hráčské postavy scény** (`scene.characters` bez `scene.aiCharacters`) modul k lince nepřipojuje; jejich stav
  a tajemství vést smí.
- Aktualizace běží **automaticky po shrnutí scény** a kdykoli na tlačítko; hromadně vždy v pořadí děje, jedna
  scéna po druhé.
- Ochranu před návratem děje vynucuje jádro (zadání 2 §6); modul ji nesmí obcházet.
- Tajemství smí obsahovat i domyšlené věci; stav jen to, co ve scéně je.
- Sestavení kontextu nevolá AI. Výběr „jeden z více“ pro aktualizaci grafu se nezavádí.
- Moduly o sobě nevědí a nic si neimportují.

## 3. Na co si dát pozor

- Žádný kód ani jméno těchto modulů v jádru. Chybí‑li v kontraktu něco obecného, doplň to nejdřív do jádra
  samostatným commitem a zapiš do katalogu (`ARCHITECTURE_MODULES.md` §8.6).
- Pokyn v promptu není pojistka. Všechna pravidla z §2 hlídá **kód** při zpracování odpovědi AI.
- Odpověď AI je JSON v textu (structured output se nepoužívá) – parsuj tolerantně, neplatné položky zahoď
  a ohlas, zbytek proveď.
- Běh aktualizace je vždy **tajný** (`secret: true`) – píše tajemství.
- Data modulu jen přes `ctx.data`; do grafu jen přes `ctx.storage` (API grafu) s `origin.by = 'ai'`.
- Prompty česky (jako ostatní moduly), v souborech `server/prompts/*.md`.

## 4. Modul `graph-update`

### 4.1 Manifest
- `id: 'graph-update'`, název „Aktualizace grafu“, ikona 🕸.
- `aiUsages`: `update` (fallback `summary`) pro všechny scény. Původní `update-adult` pro 🔞 scény zrušeno 25. 12. 2026:
  úkol je náročný a pracuje s hotovým textem, takže ho má dělat vždy ta nejlepší AI.
- `generators`: jeden (`id: 'update'`, `sceneModes: ['play', 'prose']`, `aiUsage: 'update'`).
  **Bez klientského dialogu**, takže se v nabídce ✨ neukáže; existuje, aby běh šel
  přes `ctx.generation.run` a byl vidět ve stopě 🔍.
- `settings`: `autoOnSummary: boolean` (výchozí `true`); `create: { character, location, other }` s hodnotami
  `'auto' | 'ask' | 'never'` (výchozí `auto`, `ask`, `auto`); `stateWords` (80) a `storylineStateWords` (250).
- `data`:
  - `scene` (scope `entity`, `entityKinds: ['scene']`): `{ processedAt, storylineId, sourceHash, lastRunId,
    proposals: [...] }` – `storylineId` je linka, se kterou byla scéna zpracována (`null` = bez linky);
    `sourceHash` otisk textu scény a shrnutí při zpracování; `proposals` čekající návrhy k potvrzení.
  - `job` (scope `campaign`): stav fronty pro klienta (co běží, kolik zbývá, poslední chyba).

### 4.2 Kdy je scéna „nezpracovaná“
Nemá data `scene`, **nebo** se liší `storylineId` od současné linky scény, **nebo** se liší `sourceHash`
(architektura §6.5a, §6.5b). Prázdná scéna (bez textu) se nepočítá.

### 4.3 Fronta
- Jedna fronta na kampaň v paměti procesu, zpracovává scény **po jedné v pořadí zařazení**. Po restartu BE je
  prázdná – nezpracované scény se poznají z dat (§4.2) a hráč je dožene.
- Zařazuje: hook `onSceneSummarized` (při `autoOnSummary`), tlačítko u scény, dohnání. Scéna, která už ve frontě
  čeká, se nezařadí podruhé.
- Chyba jedné scény frontu nezastaví (zapíše se do `job`); chyba „AI není dostupná“ frontu zastaví.

### 4.4 Jeden běh
`ctx.generation.run({ secret: true, options: { context: false, memory: true }, … })`.

**Co jde do zpráv (materiál skládá modul):**
1. pokyny (`prompts/update.md`) – co je stav, tajemství, vazba; co AI nesmí; formát odpovědi;
2. bloky jádra, které běh vyžaduje (zadání kampaně, zadání scény, skrytá paměť scény);
3. linka scény a její nadřazené (jméno, stav) – nebo věta „scéna nepatří do žádné dějové linky“;
4. okolí linky z grafu (`graphNeighborhood`, hloubka 2) s **id entit**, stavy, tajemstvími a větami vazeb;
   u entit, jejichž stav je novější než tato scéna, značka „stav novější – neměnit“;
5. **rejstřík všech entit kampaně**: id, druh, jméno, další jména (bez stavů);
6. postavy scény s označením, které hraje hráč;
7. text scény (repliky přes `formatTranscript`, próza jako markdown) a její shrnutí. Příliš dlouhý text ořízni
   zepředu na rozpočet a přidej shrnutí.

**Co AI vrací** – JSON `{ "changes": [...] }`, položky:

| `op` | Pole | Význam |
|---|---|---|
| `createEntity` | `ref`, `kind`, `name`, `aliases?`, `state`, `secret?`, `parentRef?` (jen místo) | nová entita; `ref` je dočasné označení pro odkazy v téže odpovědi |
| `updateState` | `id`, `state` | nový stav (celý text) |
| `updateSecret` | `id`, `secret` | nové tajemství (celý text) |
| `addAlias` | `id`, `alias` | další jméno |
| `link` | `a`, `b` (id nebo `ref`), `note` | založí nebo přepíše vazbu; `a`/`b` může být i linka scény |
| `updateStoryline` | `state`, `secret?` | stav (a tajemství) linky scény |
| `setLocation` | `id` nebo `ref` | místo scény |

**Zpracování odpovědi (kódem, v tomto pořadí):**
1. Zahodit položky s neznámým `op`, neexistujícím id, chybějícími poli.
2. `createEntity`: podle nastavení `create[kind]` – `never` zahodit; `ask` uložit do `proposals` (i s vazbami, které
   na `ref` odkazují) a neprovádět; `auto` provést. Kolize jména (`ConflictError`) → použít existující entitu
   a pokračovat (její stav přitom neměnit). Druh `storyline` zahodit vždy.
3. `link`: zahodit, je‑li jedním koncem linka a druhým **hráčská postava scény**. Zahodit, přepisuje‑li větu
   napsanou hráčem (`by: 'player'`).
4. `updateStoryline` a vazby na linku: zahodit, nemá‑li scéna linku.
5. Všechny zápisy přes API grafu s `origin: { by: 'ai', sceneId, runId, moduleId }`. Přeskočení ochranou
   (`skipped`) je normální výsledek, ne chyba.
6. Uložit data `scene` (`processedAt`, `storylineId`, `sourceHash`, `lastRunId`).

**Výsledek běhu** pro klienta: seznam provedených změn, přeskočených změn s důvodem a čekajících návrhů.

### 4.5 Uzavření linky (architektura §6.6)
Routa „shrnout a uzavřít“: AI ze shrnutí scén linky (a shrnutí jejích uzavřených dílčích linek) napíše celkové
shrnutí → `updateState` linky; má‑li nadřazenou, navrhne i nový stav nadřazené linky; pak `status: 'closed'`.
Běh je vázaný na poslední scénu linky (`ctx.generation.run` scénu vyžaduje). Linka bez scén se jen uzavře.
V UI tlačítko ve slotu `entity.form` u entity druhu `storyline`.

### 4.6 Routy modulu
- `GET /status` – fronta, počet nezpracovaných scén, z toho bez linky, poslední chyba.
- `POST /scenes/:scene/update` – zařadit scénu.
- `POST /catch-up` – zařadit všechny nezpracované scény v pořadí děje.
- `GET /scenes/:scene/result` – výsledek posledního běhu scény.
- `POST /scenes/:scene/proposals/:id/accept` (s volitelně upraveným názvem a stavem) a `…/reject`.
- `POST /storylines/:id/close`.
Vrácení změn dělá klient přes routy jádra (historie grafu), modul je nezdvojuje.

### 4.7 Klient
- `Provider`, který při práci fronty dotazuje `/status` a po dokončení volá `actions.reload()`.
- Slot `scene.dock` (hraná scéna) a `scene.proseDock` (próza): tlačítko „🕸 Aktualizovat graf“, stav (běží /
  zpracováno / scéna se od zpracování změnila), po běhu rozbalovací **seznam změn** s „vrátit“ u položky i celého
  běhu a s přeskočenými změnami; návrhy k potvrzení jako zaškrtávací seznam s upravitelným názvem a popisem.
- Slot `campaign.toolbar`: ukazatel „N nezpracovaných scén“ → dialog dohnání: kolik scén, kolik z nich nemá linku
  (s upozorněním, že se zpracují omezeně, a odkazem na přehled scén k hromadnému přiřazení), tlačítko „Zpracovat“,
  průběh.
- `Settings`: přepínač automatiky po shrnutí, chování podle druhu, délky stavu.
- Slot `entity.form` u linky: „Shrnout a uzavřít linku“.

### 4.8 Testy (`modules/graph-update/test`)
Jednotkové (čisté funkce, snímky zpráv):
- stavba zpráv pro scénu s linkou, bez linky, pro starší scénu (značky „stav novější“);
- parsování odpovědi: platná, s neplatnými položkami, bez JSON bloku.

Integrační (testovací DB, AI nahrazená stubem jako v `scene-opening/test/routes.test.ts`):
- běh založí entity, vazby k lince, nastaví stavy a místo scény; historie má záznamy s `runId`;
- **opakovatelnost:** druhý běh se stejnou odpovědí nic nezdvojí;
- **hráčská postava** se k lince nepřipojí, i když to AI vrátí; její stav se změní;
- **scéna bez linky:** entity a vazby mezi nimi vzniknou, k lince nic; po přiřazení linky je scéna znovu
  nezpracovaná a druhý běh entity k lince připojí;
- **starší scéna:** stav entity ze scény 40 se během nad scénou 12 nezmění, výsledek hlásí přeskočení; nová vazba
  vznikne (pravidlo §6.5c architektury);
- `create.location = 'ask'`: místo se nezaloží, vznikne návrh; přijetí ho založí i s vazbami; odmítnutí ne;
- kolize jména použije existující entitu;
- věta vazby od hráče zůstane;
- hook po shrnutí zařadí scénu; dvě shrnutí po sobě se zpracují v pořadí; `autoOnSummary: false` nezařadí;
- dohnání zpracuje nezpracované scény v pořadí děje;
- uzavření linky nastaví stav a `closed`, aktualizuje nadřazenou.

## 5. Modul `context-graph`

### 5.1 Manifest
`id: 'context-graph'`, název „Kontext z grafu“, `contextBuilder: { label: 'Dějová linka a její okolí', hint: … }`,
`settings`: `hubThreshold` (15), `sceneSummaries` (nejvýš kolik posledních scén linky, 8), `includeSecrets` (`true`).
Žádné AI, žádná data, žádné routy, žádný klient kromě `Settings`.

### 5.2 `build(request)` – podle architektury §5
1. Výchozí body: linka scény + nadřazené; postavy scény; místo scény + nadřazená místa.
2. `ctx.storage.getGraph` + `graphNeighborhood`: krok 1 z linky vždy; krok 2 jen do rozpočtu, řazený podle
   poslední změny vazby; přes uzly nad `hubThreshold` a přes hráčské postavy scény se nerozbaluje.
3. Sekce (`ContextSection`), v tomto pořadí důležitosti při nedostatku místa:
   `storyline` (jméno, stav) → `related` (entity kroku 1: jméno, druh, věta vazby, stav, vazby mezi nimi) →
   `scene-cast` (postavy a místo scény se stavem; u postav linky věta „N scén na tomto místě, naposledy před
   M scénami“ – spočítáno ze scén) → `secrets` („Co ví jen vypravěč“: tajemství zahrnutých entit) →
   `recent-scenes` (shrnutí posledních scén linky; uzavřené dílčí linky jen svým stavem) → `parents` (nadřazené
   linky: jméno, stav, jejich entity zkráceně) → `wider` (krok 2).
4. Aktuální scéna se jako zdroj **nepoužívá** (pravidlo builderu). Poznámkové listy také ne.
5. `sources`: každá použitá entita a scéna. `warnings`: scéna nemá linku; scény linky bez shrnutí nebo se zastaralým
   shrnutím; co se nevešlo do rozpočtu.
6. Obsahuje‑li výstup tajemství, vrátit `secret: true`.
7. Dodržet `budgetTokens` (`estimateTokens`) – builder ořezává sám podle pořadí v bodě 3.

Formát výstupu: architektura §5.5.

### 5.3 Náhled kontextu (jádro, obecně)
`POST /api/games/:game/generation/context-preview` (`{ sceneId }` → výstup účinného builderu; výhled
z `ARCHITECTURE_AI_GENERATION.md` §10) a v 🧠 Nastavení AI u výběru builderu tlačítko „Ukázat kontext pro tuto
scénu“. Tajný kontext ukázat až po stejném varování jako tajný běh.

### 5.4 Testy
Čisté (falešný snímek grafu, bez DB kde to jde):
- Lukášův příklad (architektura §3.3): scéna v „První návštěva skladu“ → v kontextu Adéla, hlídač, sklady, kancelář
  s popisem nadřazeného místa, z nadřazené linky Martin a Julie zkráceně; snímek výstupu;
- scéna bez linky → jen postavy a místo, varování;
- hráčská postava se nerozbaluje; uzel nad prahem se vypíše, ale nerozbalí;
- malý rozpočet → pořadí ořezu, varování co vypadlo;
- tajemství → sekce `secrets` a `secret: true`; `includeSecrets: false` → bez nich;
- uzavřená dílčí linka jen stavem; scéna bez shrnutí ve varováních.
Integrační: modul vybraný jako builder kampaně dodá kontext běhu generátoru (falešný generátor v testu).

## 6. Vizuální prohlížeč grafu (jádro, FE) – architektura §7.1

- Otevírá se z prohlížeče grafu (tlačítko „Mapa“) jako velké okno.
- **Rozložení je strom, ne volná síť:** kořeny = linky bez nadřazené, pod nimi dílčí linky. U každé linky skupina
  jejích entit (postavy, místa se svými vnořenými místy, ostatní) spojená čarami s linkou. Entita ve více linkách
  se kreslí u každé.
- Uzel: portrét / obrázek nebo ikona druhu + jméno. Linka: ikona, jméno, stav (aktivní / uzavřená), počet scén.
- **Scény:** u linky počet; rozbalením řada dlaždic v pořadí děje (obrázek scény), klik scénu otevře.
- **Klik na entitu:** zvýrazní všechny její výskyty, entity s vazbou `related` a scény, kde vystupuje; vedle se
  ukáže stav, věty vazeb a tlačítko „Otevřít detail“. Trvalé čáry mezi entitami se nekreslí.
- Linky jdou sbalit; uzavřené jsou sbalené. Posun a zoom plochy.
- Jen čtení. Jen současný stav, bez historie.
- **Bez nové knihovny**, pokud to jde: rozložení je deterministický strom, stačí React + SVG/CSS. Knihovnu přidej
  jen tehdy, když by vlastní posun a zoom vyšly neúměrně složitě – a napiš proč.
- První verze má být jednoduchá; doladí se podle hraní.

## 7. Fáze

Každá fáze = samostatný commit (nebo několik); po každé build, lint, testy.

1. **`graph-update` – server:** manifest, prompty, stavba zpráv, parsování, zpracování změn, fronta, routy, testy.
2. **`graph-update` – klient:** Provider, sloty, seznam změn s vrácením, návrhy, dohnání, nastavení.
3. **`graph-update` – uzavření linky** (routa, prompt, slot v detailu entity, test).
4. **`context-graph`:** modul + testy.
5. **Náhled kontextu** v jádru (routa, UI).
6. **Vizuální prohlížeč grafu.**
7. **Dokumentace a pravidla:**
   - `AGENTS.md`, pravidlo o zápisu AI: doplnit druhou výjimku – modul „Aktualizace grafu“ (`graph-update`)
     zapisuje změny grafu entit rovnou; každá je v historii a jde vrátit (rozhodl Lukáš 9. 12. 2026).
   - `ARCHITECTURE_V2.md` §4.1 („Stav kampaně vlastní hráč“) upravit stejně; §6 stav a plán.
   - `ARCHITECTURE_AI_GENERATION.md` §9.4 (první builder je `context-graph`), §10 (náhled kontextu hotov).
   - `ARCHITECTURE_ENTITY_GRAPH.md`: stav z „návrh“ na „implementováno“, §9 kroky, co se rozhodlo jinak.
   - `modules/graph-update/README.md`, `modules/context-graph/README.md`, registrace v `modules/*.ts`.

## 8. Ověření celku

1. Build, lint, testy zelené; kyselinový test (smazání obou modulů a jejich řádků) projde.
2. Ručně s reálnou AI, Lukášův scénář:
   - linka „Práce od Vectra Logistics“ aktuální; odehrát krátkou scénu v kanceláři s Martinem; shrnout →
     graf se sám aktualizuje, v seznamu změn je vidět co; Marek (hráčská postava) k lince připojen není;
   - dílčí linka „První návštěva skladu“; scéna s hlídačem a Adélou; tlačítkem aktualizovat uprostřed scény →
     hlídač a Adéla vzniknou a jsou u linky; místo se nabídne k potvrzení;
   - v 🧠 vybrat „Kontext z grafu“, ukázat náhled kontextu → odpovídá architektuře §5.5;
   - „Tah vypravěče“ v další scéně dostane kontext (ověřit ve stopě 🔍, s varováním před tajným obsahem);
   - upravit starou scénu a znovu shrnout → stavy novějších entit zůstanou, v seznamu „přeskočeno“;
   - vypnout oba moduly, odehrát tři scény bez linky, zapnout → dohnání nabídne tři scény;
   - uzavřít dílčí linku → má shrnutí, nadřazená linka má aktualizovaný stav;
   - otevřít „Mapu“ → strom linek odpovídá, klik na „Sklady“ zvýrazní výskyty.
3. Výsledek ručního ověření popiš Lukášovi – hlavně to, co AI zapsala špatně (duplicitní entity, chybné vazby).
   Kvalita zápisu na reálných scénách je hlavní neověřená věc celého návrhu (architektura §10 bod 6).

## 9. Když narazíš na něco, co tu není

Znění promptů, podobu seznamu změn a rozložení mapy lad' sám. Cokoli, co by měnilo rozhodnutí z §2 nebo
z architektury, **nejdřív prober s Lukášem**.
