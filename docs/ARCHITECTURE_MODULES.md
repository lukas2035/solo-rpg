# Solo RPG – Architektura modulů

Výstup rozhovoru Lukáš ↔ Copilot (Claude Fable 5.2) z 5. 12. 2026. Dokument je psaný pro toho, kdo bude moduly
implementovat (Claude Opus 5.5) – má z něj jít pochopit **co, proč a kde přesně**, bez dalšího doptávání.
Navazuje na `docs/ARCHITECTURE_V2.md` (Postgres, generické entity, `events`) a `COPILOT_HANDOFF.md`; kde si odporují,
platí tento dokument. Konkrétní zadání první práce (framework + přestěhování pokročilého AI vypravěče do modulu) je
v `docs/TASK_MODULES_PHASE1.md`.

Stav (24. 12. 2026): **implementováno.** Framework je v kódu (`packages/module-sdk`, `solo-rpg-be/src/moduleHost/`,
`module_data`, `games.modules`, sloty v UI, kontrola hranic v `npm run lint`) a běží na něm moduly `dnd-5-5`,
`scene-opening`, `random-table`, `table-library`, `narrator-turn`, `entry-voice`, `graph-update`, `context-graph` a `gamebook`. Co ještě v kódu není, je v textu označené
(např. slot `sidePanel.tab` „zatím nevloženo“, §11).

---

## 0. TL;DR

| Oblast | Rozhodnutí |
|---|---|
| Forma modulu | **Složka v repu** `modules/<id>/`, kompilovaná s aplikací. Žádné pluginy načítané za běhu. (Rozhodl Lukáš.) |
| Zapnutí / vypnutí | Příznak **per kampaň** (`games.modules`). Kód je přítomen vždy; vypnutý modul se nikde neprojeví. Lze kdykoli zapnout, vypnout a znovu zapnout – data modulu při vypnutí zůstávají. |
| Jak modul rozšiřuje aplikaci | Jen přes **pevně dané, typované rozšiřující body**: sloty v UI, panely v levém okně modulů, hooky životního cyklu, vlastní API routy, vlastní data, vlastní použití AI, generátory a sestavovač kontextu (`docs/ARCHITECTURE_AI_GENERATION.md`). Jádro o konkrétním modulu nic neví. |
| Data modulu | Tabulka `module_data` (JSONB, Zod, verze + migrace) – data na úrovni kampaně i „přilepená“ k libovolné entitě (postava, scéna…). Jádro si do svých `fields` modulová data **nikdy** nepřidává. |
| Přístup k datům kampaně | Modul má na serveru celý `StorageProvider`, na klientu snímek kampaně (`useCampaign()`). Moduly jsou vlastní, důvěryhodný kód – žádný sandbox. |
| AI | Modul deklaruje vlastní „použití AI“; v dialogu Nastavení AI (🧠) se mu přiřadí některá z AI kampaně. |
| AI vypravěč | Jádro **žádného AI vypravěče nemá**. Pokročilý vypravěč (Režie/Director, puls, kontext kampaně) se 5. 12. 2026 přestěhoval do modulu `experimental-narrator`; ten i vestavěný základní vypravěč 🤖 byly 9. 12. 2026 odstraněny (úklid, `docs/TASK_GRAPH_1_CLEANUP.md`). Tah vypravěče dělá modul `narrator-turn` (generátor, `docs/ARCHITECTURE_AI_GENERATION.md` §9.3). |

---

## 1. Proč moduly a proč takhle

### 1.1 Co Lukáš chce
- Rozšíření, která jdou v průběhu kampaně zapnout a zase vypnout: pomůcky pro D&D 5.5 (stavba encounteru z JSONu
  s nestvůrami, XP), generátor místností dungeonu přes AI, čistě narativní generátor scén, Mythic GME 2e,
  experimentální AI vypravěč…
- Modul má **vlastní tlačítka, dialogy a okna**, **vlastní data**, přístup ke **všem datům kampaně**, může si vybrat
  **AI** z těch, které jsou v kampani nadefinované, a může **rozšířit parametry entit** (D&D → úroveň a XP postavy).
- Aplikace přitom nesmí zarůst podmínkami `if (modul X zapnutý)` rozesetými po kódu.

### 1.2 Zvažované varianty
1. **Přímo do aplikace + přepínače.** Nejrychlejší na začátku, ale přesně to, čeho se Lukáš bojí: `StoryEditor.tsx`
   má už dnes 136 KB a pokročilý režim v něm zabírá ~70 míst, `games.ts` 36 KB, `shared/index.ts` 93 KB. Každá další
   funkce by přidala větve do týchž souborů. **Zamítnuto.**
2. **Skutečné pluginy načítané za běhu.** Sandbox, verzované API, ztráta sdílených typů, vlastní build. Pro jednoho
   vývojáře a vlastní kód čistá režie. **Zamítnuto.**
3. **Moduly ve složkách v repu + úzké rozšiřující body v jádru.** Modul je obyčejný TypeScript kompilovaný s aplikací
   (plné typy, refaktoring přes IDE, žádný runtime loader), ale s jádrem mluví jen přes kontrakt. **Zvoleno.**

### 1.3 Cena zvolené varianty (aby bylo jasné, co se kupuje)
- Jednorázově: framework (host na BE a FE, SDK, tabulka, sloty) a přestěhování Režie. Viz `TASK_MODULES_PHASE1.md`.
- Trvale: disciplína. Když modul potřebuje něco, co kontrakt neumí, **rozšíří se kontrakt** (nový slot / hook v SDK),
  nikdy se nesahá z modulu do jádra ani z jádra do modulu. Hlídá to skript (§3.4).
- Největší riziko je **bujení slotů**. Pravidlo: slot nebo hook se přidává, až když ho konkrétní modul opravdu
  potřebuje, a navrhuje se obecně (pojmenovaný podle místa v aplikaci, ne podle modulu).

---

## 2. Pojmy

- **Jádro** – `packages/shared`, `solo-rpg-be`, `solo-rpg-fe`. Funguje samo, bez jediného modulu.
- **Modul** – složka `modules/<id>/`. Má manifest, volitelně serverovou a klientskou část a sdílené typy.
- **SDK** – balíček `packages/module-sdk` (`@solo-rpg/module-sdk`). Jen **kontrakty** (typy, `defineXxxModule`,
  React hooky bez implementace hostu) a malá sada sdílených UI prvků. Jediné, co smí modul z „aplikace“ importovat.
- **Host** – implementace kontraktu v jádru: `solo-rpg-be/src/moduleHost/` a `solo-rpg-fe/src/moduleHost/`.
- **Rozšiřující bod** – místo, kde jádro dá modulům slovo: *slot* (UI), *panel*, *hook* (životní cyklus), *routy*, *data*,
  *použití AI*, *nastavení*, *generátor* a *sestavovač kontextu* (oba v `docs/ARCHITECTURE_AI_GENERATION.md`).
- **Generátor** – úzká AI úloha modulu spouštěná hráčem z nabídky ✨ ve scéně (vlastní dialog, společný běh
  generování se stopou, vložení výsledku do scény). **Sestavovač kontextu** – modul, který generátorům dodává
  souvislosti z kampaně mimo aktuální scénu; v kampani je účinný nejvýš jeden.
- **Zapnutý modul** – modul, který má v dané kampani `enabled: true`. Vše níže platí jen pro zapnuté moduly.

Směr závislostí (šipka = „importuje“), žádné cykly:

```
packages/shared  ◄──  packages/module-sdk  ◄──  modules/<id>
       ▲                      ▲                      ▲
       └──────────── solo-rpg-be / solo-rpg-fe ──────┘   (z modules/ jen tři agregační soubory, viz §3.2)
```

---

## 3. Uspořádání repozitáře

### 3.1 Složky

```
packages/
  shared/                      beze změny (jádro); modulové typy sem NEPATŘÍ
  module-sdk/                  @solo-rpg/module-sdk
    src/
      index.ts                 izomorfní část: ModuleManifest, defineManifest, ModuleDataSpec, stav modulů (Zod), id slotů
      server.ts                ServerModule, ModuleServerContext, generování a skrytá paměť, StorageProvider (interface) + chybové třídy
      client.tsx               ClientModule, sloty a jejich props, hooky (useCampaign, useModule, …), ModuleSlot
      ui/                      sdílené UI prvky: FloatingWindow, NestedDialog, ChipGroup, inputClass, ToolbarButton, InputBar…
modules/                       workspace @solo-rpg/modules (jeden package.json pro všechny moduly)
  package.json
  manifests.ts                 export const MODULE_MANIFESTS = [...]            ← agregace (izomorfní)
  server.ts                    export const SERVER_MODULES = [...]              ← agregace pro BE
  client.ts                    export const CLIENT_MODULES = [...]              ← agregace pro FE
  <id>/                        např. narrator-turn, scene-opening, random-table, entry-voice, dnd-5-5
    manifest.ts                id, název, popis, nastavení, data, použití AI (bez Reactu a bez Node API)
    shared/                    Zod schémata a typy modulu (DTO pro jeho API, tvar jeho dat)
    server/index.ts            defineServerModule({...}) + služby, routy, prompty, tabulky
    client/index.tsx           defineClientModule({...}) + komponenty, api klient modulu
    test/                      testy modulu
    scripts/                   (volitelně) vývojářské Node skripty spouštěné ručně, viz §3.4 pravidlo 7
    README.md                   co modul dělá, jaká data drží, které rozšiřující body používá
solo-rpg-be/src/moduleHost/    registr, ModuleDataStore nad Postgresem, připojení rout, dispatch hooků, AI fasáda
solo-rpg-fe/src/moduleHost/    CampaignContext, ModuleHostProvider, <ModuleSlot>, levé okno modulů (panely), dialog „Moduly“
```

Hostové složky se jmenují `moduleHost/`, ne `modules/`, aby se nepletly s kořenovou složkou modulů.

### 3.2 Registrace modulu
Přidat modul = založit složku a doplnit **tři řádky** (po jednom v `modules/manifests.ts`, `modules/server.ts`,
`modules/client.ts`). Odebrat modul = smazat složku a ty tři řádky. Jádro importuje pouze:

- BE: `@solo-rpg/modules/server` (a `…/manifests`),
- FE: `@solo-rpg/modules/client` (a `…/manifests`).

Nic dalšího z `modules/` jádro importovat nesmí. **Kyselinový test architektury:** po smazání složky modulu a jeho tří
řádků musí `npm.cmd run build` a testy projít bez jediné další změny.

### 3.3 Nástroje (build, běh)
Repo nic neemituje (`tsc --noEmit`, BE běží přes `tsx`, FE přes Vite; `@solo-rpg/shared` exportuje přímo `src/index.ts`).
Stejně se zapojí i `module-sdk` a `modules` – `exports` ukazují na `.ts` soubory.

- Kořenový `package.json`: do `workspaces` přidat `packages/module-sdk` a `modules`.
- `modules/package.json`: závislosti `@solo-rpg/shared`, `@solo-rpg/module-sdk`, `zod`, `react` (+ typy `fastify`
  jako dev) – aby npm zaručilo, že se z `modules/` dají rozřešit.
- Typová kontrola: serverové části pod konfigurací BE (`solo-rpg-be/tsconfig.json` → `include` rozšířit o
  `../modules/manifests.ts`, `../modules/server.ts`, `../modules/*/manifest.ts`, `../modules/*/shared`,
  `../modules/*/server`, `../modules/*/test`; ne `../modules/*.ts`, to by do BE zatáhlo `client.ts` a s ním `.tsx`),
  klientské pod konfigurací FE (`tsconfig.app.json` → `../modules/*/manifest.ts`, `…/shared`, `…/client`,
  `../modules/client.ts`, `../modules/manifests.ts`). `shared/` a `manifest.ts` se tedy kontrolují dvakrát (Node i DOM)
  – správně, musí být izomorfní.
- **Ověřeno spikem (5. 12. 2026):** soubor v `modules/<x>/server/` importující `zod`, `@solo-rpg/shared` a typy
  `fastify` jde spustit přes `tsx` z `solo-rpg-be` a projde `tsc` s rozšířeným `include`; soubor `.tsx`
  v `modules/<x>/client/` importující `react` a `@solo-rpg/shared` projde `tsc` s konfigurací FE.
- `module-sdk` má vlastní `tsconfig.json` a krok `build` (`tsc --noEmit`), zapojený do kořenového `npm run build`.
- **Ověřeno sondou (fáze 0, dočasný modul `modules/_probe`, poté smazán):**
  1. Tailwind 4 třídy mimo `solo-rpg-fe` opravdu nevidí (třída ze sondy v CSS chyběla). Řešení je v
     `solo-rpg-fe/src/index.css`: `@source "../../modules";` a `@source "../../packages/module-sdk";` – pak se třída
     objeví v produkčním buildu i na dev serveru.
  2. Vite (build i dev server) soubory z `modules/` a `packages/module-sdk/` načte bez `server.fs.allow` (servíruje je
     přes `/@fs/…`, React zůstává jeden – z `node_modules/.vite/deps`).
  3. Vitest v BE: `include: ['test/**/*.test.ts', '../modules/*/test/**/*.test.ts']` funguje – testy modulů leží
     u modulů a běží v `npm.cmd run test -w solo-rpg-be`. Typově je kontroluje BE `tsc` (díky `include` výše).
  4. `oxlint` z kořene: `oxlint -c solo-rpg-fe/.oxlintrc.json modules packages/module-sdk` (cesty s `..` oxlint
     odmítá, proto se nespouští z `solo-rpg-fe`). Je součástí kořenového `npm run lint`.

### 3.4 Pravidla importů (hlídá `scripts/check-module-boundaries.mjs`, součást `npm run lint`)
1. Soubor v `modules/<id>/` smí importovat jen: vlastní složku, `@solo-rpg/shared`, `@solo-rpg/module-sdk[/server|/client|/ui]`
   a npm balíčky z `modules/package.json`.
2. `server/` nesmí importovat `client/` a naopak; `shared/` a `manifest.ts` nesmí importovat ani jedno, ani `react`,
   ani `node:*`.
3. Modul nesmí importovat jiný modul. Výjimka: `modules/<jiný>/shared/` modulu uvedeného v `manifest.requires`.
4. Jádro (`solo-rpg-be`, `solo-rpg-fe`, `packages/*`) nesmí importovat nic z `modules/` kromě tří agregačních souborů.
5. `packages/shared` nesmí obsahovat typy patřící jednomu modulu.
6. **Výjimka pro testy (rozhodl Lukáš):** soubory v `modules/<id>/test/` smí relativně importovat ze `solo-rpg-be/src/`
   (integrační a zlaté testy modulu nad skutečným úložištěm a sestavením promptu). Kód modulu mimo `test/` dál ne;
   směr závislosti zůstává modul → jádro, takže smazání modulu jádro nerozbije.
7. **Vývojářské skripty (rozhodl Lukáš):** `modules/<id>/scripts/` jsou samostatné Node skripty spouštěné ručně
   (např. příprava dat); aplikace je nenačítá. Smí `node:*`, vlastní `shared/` modulu a balíčky podle pravidla 1;
   nesmí `server/`, `client/` ani `test/` a nesmí nic ze `solo-rpg-be/src/`. Do typové kontroly ani agregace nepatří.

Skript stačí jednoduchý (projít soubory, regexem vytáhnout `from '…'`, ověřit pravidla, při porušení `exit 1`).

---

## 4. Manifest a stav modulu

### 4.1 Manifest (izomorfní – čte ho BE i FE)

```ts
// packages/module-sdk/src/index.ts
export interface ModuleManifest<Settings = unknown> {
  /** kebab-case; klíč v DB – nikdy se nemění */
  id: string
  /** Zobrazovaný název a popis (česky) – do dialogu „Moduly“ */
  name: string
  description: string
  icon: string
  /** Štítek „experimentální“ v UI */
  experimental?: boolean
  /** Moduly, které musí být zapnuté spolu s tímto (host je při zapnutí zapne také, při vypnutí závislého varuje) */
  requires?: string[]
  /** Nastavení modulu per kampaň; `defaults` se použije, dokud hráč nic nezmění, i když uložená data neprojdou schématem */
  settings?: { schema: z.ZodType<Settings>; defaults: Settings }
  /** Data, která modul ukládá (§5) – klíč → specifikace */
  data?: Record<string, ModuleDataSpec>
  /** Použití AI, která modul potřebuje (§7) */
  aiUsages?: ModuleAiUsage[]
  /** Generátory, které modul nabízí – `GeneratorSpec` (docs/ARCHITECTURE_AI_GENERATION.md §3.1, §4) */
  generators?: GeneratorSpec[]
  /** Modul umí sestavovat kontext pro generátory; serverová část pak musí mít `contextBuilder` (tamtéž §5) */
  contextBuilder?: { label: string; hint: string }
}

export interface ModuleDataSpec<T = unknown> {
  /** `campaign` = jedna hodnota (nebo kolekce) pro kampaň; `entity` = hodnota přilepená k entitě */
  /** `app` = data společná pro celou aplikaci, mimo kampaně (§5.2) */
  scope: 'campaign' | 'entity' | 'app'
  /** U `entity`: ke kterým druhům entit smí být (`character`, `scene`, …) */
  entityKinds?: EntityKind[]
  /** Kolekce položek pod klíči `<klíč>/<idPoložky>` (místnosti dungeonu, encountery…) místo jedné hodnoty */
  collection?: boolean
  schema: z.ZodType<T>
  /** Verze tvaru + migrace v → v+1, stejný princip jako `solo-rpg-be/src/storage/kinds.ts` */
  version: number
  migrations?: Record<number, (old: unknown) => unknown>
  /** Smí hodnotu zapisovat FE přes obecné REST API (§5.3)? Výchozí false = zapisuje jen serverová část modulu */
  clientWritable?: boolean
}

/** Textové použití (výchozí) má `fallback` na použití jádra; hlasové (`kind: 'speech'`) bere první hlasovou AI kampaně */
export type ModuleAiUsage =
  | { key: string; label: string; hint: string; kind?: 'text'; fallback: AiUsage }
  | { key: string; label: string; hint: string; kind: 'speech' }
```

(`EntityKind` dnes žije v BE; přesunout do `@solo-rpg/shared`, pokud tam ještě není.)

### 4.2 Stav modulů kampaně
Nový sloupec `games.modules jsonb NOT NULL DEFAULT '{}'`:

```ts
/** Klíč = id modulu. Chybějící klíč = modul vypnutý s výchozím nastavením. */
type GameModulesState = Record<string, { enabled: boolean; settings: unknown }>
```

- Součást `GameSetup` (`setup.modules`), takže ji FE dostane s kampaní. `settings` se validují schématem z manifestu
  až při čtení (`host.settingsOf(game, moduleId)`); neplatná → `defaults`.
- **Záznamy neznámých modulů se zachovávají beze změny** (modul mohl být dočasně odebrán z kódu).
- API: `PUT /api/games/:game/modules/:moduleId` s tělem `{ enabled?: boolean; settings?: unknown }`
  (settings validuje host schématem modulu), odpověď = nový `GameModulesState`.
- **Nepřidávat** `modules` do `GameSettings`, které FE ukládá autosavem s debounce (`StoryEditor` posílá celé
  nastavení) – stav modulů má vlastní endpoint, aby ho autosave nepřepsal starou hodnotou.

### 4.3 Životní cyklus
| Akce | Co se stane |
|---|---|
| Zapnout | `enabled = true`; zavolá se `lifecycle.onEnabled` (pokud je). UI modulu se objeví bez reloadu. |
| Vypnout | `enabled = false`; `lifecycle.onDisabled`. **Data a nastavení zůstávají.** Sloty, panely, hooky a routy modulu přestanou existovat (routy vrací 409). |
| Změnit nastavení | Uloží se zvalidované nastavení; když se opravdu změnilo, zavolá se `lifecycle.onSettingsChanged(game, previous, next)` – i u vypnutého modulu (např. přepočet dat modulu podle nového režimu). |
| Shrnutí scény se změnilo | `lifecycle.onSceneSummarized(game, sceneId)` – jen u zapnutého modulu, na pozadí (§6.3). |
| Znovu zapnout | Modul naváže na svá uložená data. |
| „Smazat data modulu“ (samostatné tlačítko s potvrzením, jen u vypnutého modulu) | Smaže řádky `module_data` modulu, jeho `events` (`module.<id>.%`) a `settings`. |
| Smazání entity / kampaně | Data modulu přilepená k entitě / kampani zmizí kaskádou (FK). |

Pravidlo pro autory modulů: **modul musí snést, že byl vypnutý** – mezitím se kampaň měnila (scény přibyly, entity
zmizely). Odkazy na entity si proto drží přes **id** a při čtení neexistující id tiše přeskočí.

---

## 5. Data modulu

### 5.1 Proč ne do `entities.fields`
`fields` validuje Zod schéma jádra per `kind` s verzí a migracemi. Kdyby si moduly přidávaly vlastní klíče, schéma
jádra by záviselo na zapnutých modulech, vypnutí modulu by znamenalo migraci a „smazat data modulu“ by bylo UPDATE přes
všechny entity. Proto mají moduly **vlastní tabulku** a jádro o jejich datech neví.

### 5.2 Tabulka

```sql
module_data (
  id             integer generated always as identity primary key,
  tenant_id      text not null default 'local',
  game_id        text not null references games(id) on delete cascade,
  module_id      text not null,
  entity_id      text references entities(id) on delete cascade,   -- null = data kampaně
  key            text not null,                                    -- 'sheet' | 'scene' | 'rooms/room_ab12'
  data           jsonb not null,
  schema_version integer not null default 1,
  created_at, updated_at
)
unique (game_id, module_id, coalesce(entity_id, ''), key)
index  (game_id, module_id, key)
```

- **Data kampaně:** `entity_id = null` (stav dungeonu, tabulky Mythicu, seznam chaos faktoru…).
- **Rozšíření entity:** `entity_id` = postava / scéna / cokoli (D&D: `key = 'sheet'` u postavy → `{ level, xp }`;
  Tah vypravěče: `key = 'turn'` u scény → repliky napsané tahem).
- **Data aplikace:** `scope: 'app'` – společná všem kampaním. Leží ve vlastní tabulce
  `module_app_data` (`tenant_id`, `module_id`, `key`, `data`, `schema_version`, časy; unikátní `tenant_id + module_id +
  key`), takže přežijí smazání kampaně i „Smazat data modulu“ a `hasData` je nepočítá. Kolekce, verze, migrace a Zod
  fungují stejně; k entitě nepatří (`entityId` je chyba). (28. 12. 2026)
- **Kolekce:** `key = '<kolekce>/<id>'`, výpis podle prefixu. Vlastní druhy entit v tabulce `entities` moduly
  v první verzi nemají (viz §11).
- Čtení **vždy** přes specifikaci z manifestu: migrace `schema_version → version`, pak Zod. Data, která neprojdou,
  se berou jako neexistující (a zalogují se) – modul nesmí shodit kampaň.
- Záloha: je to Postgres, `pg_dump` ji pokryje. Export do Obsidianu modulová data v první verzi **neobsahuje** (§11).

### 5.3 Přístup
Server (`ctx.data`, viz §6.2):

```ts
interface ModuleDataStore {
  get<T>(game: string, key: string, entityId?: string): Promise<T | null>
  set<T>(game: string, key: string, value: T, entityId?: string): Promise<void>
  delete(game: string, key: string, entityId?: string): Promise<void>
  /** Položky kolekce (`key` = název kolekce) */
  list<T>(game: string, collection: string, entityId?: string): Promise<{ id: string; data: T }[]>
  /** Hodnota klíče u všech entit, které ji mají (D&D: listy všech postav) */
  byEntity<T>(game: string, key: string): Promise<Record<string, T>>
}
```

Obecné REST API hostu (aby jednoduchý modul **nepotřeboval žádný serverový kód** – stačí manifest a formulář):

```
GET    /api/games/:game/modules/:id/data/:key            ?entity=<id>   → hodnota | null
GET    /api/games/:game/modules/:id/data/:key/by-entity                 → { [entityId]: hodnota }
GET    /api/games/:game/modules/:id/data/:key/items      ?entity=<id>   → [{ id, data }]      (kolekce)
PUT    /api/games/:game/modules/:id/data/:key[/items/:itemId]  ?entity= → uloží (jen clientWritable, validace schématem)
DELETE /api/games/:game/modules/:id/data/:key[/items/:itemId]  ?entity=
GET    /api/games/:game/modules/:id/data                                → { hasData } (má modul v kampani nějaká data – dialog „Moduly“)
DELETE /api/games/:game/modules/:id/data                                → smaže všechna data modulu v kampani (204)
```

Klient: hook `useModuleData(key, entityId?)` → `{ value, loading, error, save(value), remove(), reload() }` nad tímto
API (znovu načte i po `campaign.reloaded` a po zápisu téže cesty jinde v modulu – `save`/`remove` jiné instance nebo
`api.request` s jinou metodou než GET; zápisy na BE vlastními routami modulu si modul obnoví sám přes `reload()`).

U dat se `scope: 'app'` platí stejné metody, REST API i `useModuleData`; kampaň v adrese jen určuje, že je v ní modul
zapnutý, a na výsledek vliv nemá.

### 5.4 Ostatní úložiště
- **Log událostí:** modul zapisuje do existující tabulky `events` přes `ctx.events.append/list`; host mu vynutí prefix
  druhu `module.<id>.` (např. `module.mythic.chaos.changed`).
- **Statická data modulu** (např. tabulky Mythicu): soubory ve složce modulu (`server/tables/*.json`).
- **Uživatelská data mimo kampaň** (JSON s nestvůrami z Monster Manualu – Lukášův soubor, ne součást repa):
  `DATA_DIR/modules/<id>/`; cestu modul dostane jako `ctx.dataDir`. `npm run backup` ji **nezálohuje**
  (ukládá jen databázi a `data/assets`); data, která jde upravovat v aplikaci, patří do DB (`scope: 'app'`).
- **Obrázky:** přes stávající assety jádra (`AssetStore`), modul si drží jen `ImageRef`.
- **Vlastní soubory v kampani** (namluvené repliky…): `ctx.files.save/delete` – asset kampaně druhu `module:<id>`,
  takže není v knihovně obrázků ani zvuků. Modul si drží odkaz `assets/<id><ext>` (na FE `useAssetUrl`) a soubory
  sám maže; host je smaže se smazáním kampaně a při „Smazat data modulu“.

---

## 6. Serverová část modulu

### 6.1 Kontrakt

```ts
// packages/module-sdk/src/server.ts
export interface ServerModule {
  manifest: ModuleManifest
  /** Jednou při startu BE – modul si z kontextu postaví své služby */
  setup?(ctx: ModuleServerContext): void | Promise<void>
  /** Vlastní routy; `app` je zapouzdřená instance s prefixem `/api/games/:game/modules/<id>` */
  routes?(app: FastifyInstance, ctx: ModuleServerContext): void
  /** Sestavovač kontextu pro generátory – jen u modulů s `manifest.contextBuilder` (docs/ARCHITECTURE_AI_GENERATION.md §5) */
  contextBuilder?: ContextBuilder
  lifecycle?: {
    onEnabled?(game: string): Promise<void>
    onDisabled?(game: string): Promise<void>
    /** Po uložení změněného nastavení (i u vypnutého modulu); `previous`/`next` zvalidované, chyba se jen zaloguje */
    onSettingsChanged?(game: string, previous: unknown, next: unknown): Promise<void>
    /**
     * Těsně před smazáním scény (route `DELETE /scenes/:scene`, i u vypnutého modulu) – data modulu u scény ještě
     * existují, po smazání zmizí kaskádou. Úklid toho, co jádro samo nesmaže (soubory `ctx.files`). Chyba se jen
     * zaloguje a scéna se smaže; kdyby smazání scény selhalo, úklid už proběhl (soubory jsou pryč, odkazy zůstanou).
     */
    onSceneDeleting?(game: string, sceneId: string): Promise<void>
    /** Po uložení hrané scény, ze které zmizely repliky (i u vypnutého modulu) – úklid dat a souborů modulu k nim (§6.3) */
    onEntriesDeleted?(game: string, sceneId: string, entryIds: string[]): Promise<void>
    /** Po uložení scény se změněným neprázdným shrnutím – jen u zapnutého modulu, na pozadí (§6.3) */
    onSceneSummarized?(game: string, sceneId: string): Promise<void>
  }
}
export const defineServerModule = (module: ServerModule) => module
```

### 6.2 Kontext (co modul od hostu dostane)

```ts
export interface ModuleServerContext {
  moduleId: string
  log: FastifyBaseLogger
  /** Celé úložiště kampaně – čtení i zápis všeho, co umí jádro (postavy, scény, repliky, místa, poznámkové listy, …) */
  storage: StorageProvider
  /** Vlastní data modulu (§5.3) */
  data: ModuleDataStore
  /** Nastavení modulu v kampani (zvalidované, s výchozími hodnotami) */
  settings<S>(game: string): Promise<S>
  /** Je modul v kampani zapnutý? (routy to hlídá host sám; hodí se uvnitř služeb) */
  enabled(game: string): Promise<boolean>
  events: {
    append(game: string, event: { sceneId?: string; kind: string; payload: unknown }): Promise<void>
    list(game: string, query: { kinds: string[]; sceneId?: string; limit?: number }): Promise<GameEvent[]>
  }
  ai: ModuleAi          // §7
  /** Soubory modulu v kampani mimo knihovny obrázků a zvuků (§5.4) */
  files: { save(game, { filename, mimeType, data }): Promise<string>; delete(game, ref): Promise<void> }
  /** Běh generování se stopou (docs/ARCHITECTURE_AI_GENERATION.md §4.2) */
  generation: ModuleGeneration
  /** Skrytá paměť scény – „co ví jen vypravěč“ (docs/ARCHITECTURE_AI_GENERATION.md §7) */
  memory: ModuleSceneMemory
  /** `DATA_DIR/modules/<id>/` – uživatelské soubory modulu mimo kampaň */
  dataDir: string
  newId(prefix: string): string
}
```

- **`StorageProvider` (interface) a chybové třídy** `NotFoundError`, `ValidationError`, `ConflictError`, `AiError` se
  přesunou do SDK (`@solo-rpg/module-sdk/server`); původní soubory v BE je jen re‑exportují, takže se v jádru nemění
  žádný import. Důvod: modul je potřebuje typově a nesmí importovat z `solo-rpg-be`.
- **Pravidlo zápisu:** modul smí přes `storage` měnit data jádra tak, jak by to udělal hráč v UI (vytvořit postavu,
  připsat repliku, upravit scénu). Vlastní stav si ukládá **jen** do `ctx.data` / `ctx.events`.
- **Graf entit** (`docs/ARCHITECTURE_ENTITY_GRAPH.md`, `docs/TASK_GRAPH_2_CORE.md` §7.1): `storage.getGraph` (bez
  textů tajemství), `getGraphSecrets` (jen server), `createGraphEntity` / `updateGraphEntity` / `deleteGraphEntity` /
  `mergeGraphEntities`, `setGraphLink` / `removeGraphLink`, `setScenesStoryline`, `setSceneLocation`,
  `listGraphChanges`, `revertGraphChange`, `revertGraphRun`, `restoreGraphChange`. Každý zápis bere
  `origin: GraphOrigin` (`by`, `sceneId`, `runId`, `moduleId`), zapíše se do historie (`graph.change`) a vrací
  provedené a přeskočené změny. Jádro samo vynucuje ochranu před návratem děje (změna od AI ze starší scény než
  dosavadní hodnota se přeskočí) a pravidla pro AI: nemaže, neslučuje, neodebírá vazby, nemění poznámky a nepřepisuje
  větu vazby od hráče; stav a tajemství mění jen s `origin.sceneId`.
  `GameDetail` (a tedy `ContextRequest.detail`) graf neobsahuje – modul si ho čte přes `storage.getGraph`.
- **Okolí v grafu:** `graphNeighborhood(snapshot, rootIds, { depth, hubThreshold, noExpandIds })` z
  `@solo-rpg/module-sdk` (čistá funkce) – entity po krocích přes vazby, přes hodně propojené uzly a `noExpandIds`
  se nerozbaluje (výchozí body se rozbalují vždy, kromě `noExpandIds`).
- **Postava hráče:** `playerCharacterTest(snapshot, scene.aiCharacters)` z `@solo-rpg/module-sdk` vrátí test
  „je entita postavou hráče?“ – podle příznaku `GraphEntity.player`; nemá‑li ho v kampani žádná postava, podle
  dřívějšího pravidla (postava scény bez 🤖).
- **Routy:** host je registruje jako Fastify plugin s prefixem a `preHandler`em, který ověří existenci kampaně a
  `enabled` (jinak `409 { error: 'Modul „…“ není v této kampani zapnutý.' }`). Chyby jdou stávajícím `sendError`.
  Parametr `:game` je dostupný v `request.params`.

### 6.3 Hooky
Serverové hooky modulu jsou `lifecycle` (§6.1, §4.3) a `onSceneSummarized` (pro moduly nad grafem entit). Hooky vestavěného AI vypravěče (`NarratorHooks`:
`beforeGenerate`, `onSuggestionAccepted`, …) byly odstraněny spolu s vypravěčem a modulem `experimental-narrator`
(úklid, `docs/TASK_GRAPH_1_CLEANUP.md`). Další hooky se přidávají obecně postupem z §8.6 a zapisují se sem.

| Hook | Kdy | Komu | Chyba |
|---|---|---|---|
| `onEnabled` / `onDisabled` | po zapnutí / vypnutí modulu v kampani | tomu modulu | jen zaloguje |
| `onSettingsChanged` | po uložení změněného nastavení | tomu modulu (i vypnutému) | jen zaloguje |
| `onSceneDeleting` | těsně před smazáním scény (`DELETE /scenes/:scene`) | všem modulům (i vypnutým), čeká se | jen zaloguje, scéna se smaže |
| `onEntriesDeleted` | po uložení replik hrané scény (`PUT /scenes/:scene`), když některé zmizely – mazání po jedné, hromadné i vymazání scény; dostane id smazaných záznamů (i změn pozadí) | všem modulům (i vypnutým), čeká se | jen zaloguje, repliky zůstanou smazané |
| `onSceneSummarized` | po uložení scény (`PATCH /scenes/:scene`), když se text shrnutí změnil a není prázdný | zapnutým modulům, **nečeká se** (běží na pozadí za sebou) | jen zaloguje, uložení scény se nezdrží |

Hromadné shrnutí scén (FE, `fillMissingSummaries`) ukládá scény popořadě, takže `onSceneSummarized` přichází
v pořadí děje.

---

## 7. AI pro moduly

- Modul deklaruje svá použití v manifestu (`aiUsages`). Identifikátor použití = `<moduleId>:<key>`.
- `GameAiConfig` dostane `moduleUsage: Record<string, string>` (`'<moduleId>:<key>'` → id AI z `ais`). Nepřiřazené
  použití = AI přiřazená `fallback` použití jádra; použití pro 🔞 scény (`aiUsageAdult`) má mít fallback s `-adult`
  (`narrator-adult`, `prose-adult`, `summary-adult`). `validateGameAiConfig`, `usagesOfAi` a mazání AI v dialogu musí
  s `moduleUsage` počítat (AI přiřazenou modulu nelze smazat bez přeřazení; přiřazení na neexistující AI se zahodí).
- Dialog „Nastavení AI“ (`AiSettingsModal`) pod použitími jádra vypíše pro každý **zapnutý** modul skupinu jeho použití
  (label a hint z manifestu). Tím je splněno „modul si vybere některou z nadefinovaných AI“.
- Server:

```ts
export interface ModuleAi {
  /** Zavolá AI přiřazenou použití `usage` modulu; chybí‑li klíč providera → AiError 503 se stejnou hláškou jako jádro */
  chat(game: string, usage: string, messages: ChatMessage[], options?: { maxTokens?: number; temperature?: number; scene?: string }): Promise<string>
  /** Varianta s převodem odpovědi – když `process` vyhodí, odpověď se uloží do historie jako nepoužitelná (jako `chatCompletionWith`) */
  chatWith<T>(game: string, usage: string, messages: ChatMessage[], process: (result: ChatResult) => T | Promise<T>, options?: …): Promise<T>
  /**
   * Namluví text hlasovou AI hlasového použití (`kind: 'speech'`); `options.ai` = konkrétní hlasová AI kampaně (např.
   * hlas postavy), neexistující → přiřazení použití. Kampaň bez hlasové AI / bez klíče → AiError 503
   */
  speech(game: string, usage: string, text: string, options?: { scene?: string; ai?: string }): Promise<{ audio: Buffer; contentType: string }>
  /** Hlasové AI kampaně s hlasem `{ id, name, voice }` – pro výběr hlasu v UI modulu */
  speechAis(game: string): Promise<ModuleSpeechAiInfo[]>
}
```

- **Hlasová použití** (`kind: 'speech'`): přiřadit jde jen hlasovou AI, nepřiřazené = první hlasová AI kampaně.
  Modul smí pro jedno namluvení zvolit jinou hlasovou AI kampaně (`options.ai`, nabídku dá `speechAis`) – tak
  `entry-voice` čte repliky postavy hlasem zvoleným u postavy.
  Druh použití zná jen manifest, proto `validateGameAiConfig` druh u `moduleUsage` nehlídá – BE přiřazení AI jiného
  druhu bere jako nepřiřazené a dialog nabízí jen AI správného druhu. Generátory hlasové použití mít nesmějí.

- Každé volání se zapíše do historie AI požadavků s `purpose = 'module:<moduleId>:<key>'`. `AiRequestPurposeSchema`
  je dnes uzavřený enum → uvolnit na `string` (FE `PURPOSE_LABELS` doplní popisek z manifestů, neznámé zobrazí syrově).
- Sestavení promptu je věc modulu. Užitečné stavební kameny jádra (`formatTranscript`, `parseSpeakerLines`,
  `estimateTokens`, `transcriptCutoff`) se modulům zpřístupní re‑exportem ze SDK, až je první modul bude potřebovat
  (čisté funkce nad typy ze `shared` – přesunout do SDK, v jádru re‑exportovat).

---

## 8. Klientská část modulu

### 8.1 Předpoklad: `CampaignContext`
Veškerý stav otevřené kampaně dnes žije v jedné komponentě `StoryEditor`. Moduly ho potřebují číst, takže host zavede
kontext, který `StoryEditor` naplní (není to refaktoring `StoryEditoru` – jen `useMemo` nad stavem, který už má):

```ts
export interface CampaignSnapshot {
  gameName: string
  setup: GameSetup                 // postavy, vypravěč kampaně, nastavení, modules
  scenes: SceneMeta[]
  locations: StoryLocation[]
  currentScene: SceneMeta | null
  /** Repliky aktuální hrané scény */
  currentEntries: StoryEntry[]
  /** Uložený dokument prózy aktuální scény (null = hraná scéna / bez textu / načítá se); bloky s id: `proseTextBlocks(doc)` */
  currentProse: ProseDoc | null
  /** Graf entit bez textů tajemství (docs/ARCHITECTURE_ENTITY_GRAPH.md); tajemství jen přes server */
  graph: GraphSnapshot
  /** Dějová linka aktuální scény */
  currentStorylineId: string | null
}

export interface CampaignActions {
  /** Znovu načte kampaň z BE (po zápisu modulu do dat jádra) */
  reload(): Promise<void>
  /** Hláška v pruhu chyb / stavu editoru */
  notify(message: string, kind?: 'info' | 'error'): void
  /** Vloží text od AI do aktuální scény jako přijatý hráčem (docs/ARCHITECTURE_AI_GENERATION.md §8.2); vrací id vložených replik / bloků prózy */
  insertIntoScene(content: SceneInsert, options?: { at?: 'cursor' | 'end'; noAi?: boolean }): Promise<{ entryIds: string[]; blockIds: string[] }>
  /** Nahradí text repliky aktuální hrané scény textem od AI (docs/ARCHITECTURE_AI_GENERATION.md §8.2) */
  updateSceneEntry(entryId: string, change: { text: string }): Promise<void>
  /** Uloží rozpracovanou prózu aktuální scény hned (editor jinak ukládá se zpožděním); mimo prózu nic */
  saveProse(): Promise<void>
  /** Odstraní z prózy aktuální scény id textových bloků a uloží ji (modul má nejdřív přestat id vyžadovat) */
  clearProseBlockIds(): Promise<void>
  /** Odstraní z prózy aktuální scény blok s id a vše za ním a uloží ji (jeden krok Ctrl+Z); false = blok v ní není */
  truncateProse(fromBlockId: string): Promise<boolean>
  /** Znovu načte graf entit a scény (po zápisu modulu do grafu přes jeho server); ohlásí `graph.changed` */
  refreshGraph(): Promise<void>
  /** Vrátí změnu grafu / všechny změny běhu přes historii grafu jádra (docs/ARCHITECTURE_ENTITY_GRAPH.md §6.5) a graf znovu načte */
  revertGraphChange(changeId: number): Promise<GraphWriteResult>
  revertGraphRun(runId: string): Promise<GraphWriteResult>
  /** Uloží rozpracovanou prózu a otevře dialog jádra „Ukončit scénu“ (🏁) pro aktuální scénu, i když ho kampaň skrývá */
  openSceneEnd(): Promise<void>
  /** Otevře prohlížeč stopy běhu generování (docs/ARCHITECTURE_AI_GENERATION.md §8.3) */
  showGenerationRun(runId: string): void
  /** Otevře okno modulů na daném panelu (nebo vynese odtržený panel do popředí) */
  openPanel(panelId: string): void
  closePanel(panelId: string): void
}
```

### 8.2 Kontrakt

```tsx
// packages/module-sdk/src/client.tsx
export interface ClientModule {
  manifest: ModuleManifest
  /**
   * Volitelný obal držící stav modulu sdílený jeho sloty a okny (React context modulu). Host ho připojí jednou
   * pod CampaignContext, dokud je modul zapnutý; po vypnutí se odpojí a stav zmizí.
   */
  Provider?: ComponentType<{ children: ReactNode }>
  /** Příspěvky do slotů (§8.3) */
  slots?: { [S in SlotId]?: ComponentType<SlotProps[S]> }
  /** Panely modulu – záložky v levém okně modulů, které jde odtrhnout do vlastního okna (§8.4) */
  panels?: ModulePanel[]   // { id, title, icon, component, detachedBox? }
  /** Formulář nastavení modulu v dialogu „Moduly“ (bez něj modul nastavení nemá) */
  Settings?: ComponentType<{ value: unknown; onChange(value: unknown): void }>
  /** Dialogy generátorů, klíč = `GeneratorSpec.id`; otevírá je spouštěč ✨ (docs/ARCHITECTURE_AI_GENERATION.md §8.1) */
  generators?: Record<string, ComponentType<{ sceneId: string; close(): void }>>
}
export const defineClientModule = (module: ClientModule) => module
```

Hooky pro komponenty modulu (implementaci dodá host přes context; SDK definuje jen typy a `useContext`):

| Hook | Vrací |
|---|---|
| `useCampaign()` | `CampaignSnapshot` |
| `useAssetUrl(ref)` | URL obrázku kampaně (např. portrét `character.image`) pro `<img>`; null = bez obrázku |
| `useAssetUrlResolver()` | funkce `ref → URL \| null` jako `useAssetUrl`, ale volatelná mimo vykreslování (např. přehrávání víc nahrávek za sebou) |
| `useCampaignActions()` | `CampaignActions` (`openPanel` / `closePanel` míří na panely volajícího modulu) |
| `useModule<S>()` | `{ id, settings: S, saveSettings(next), api }` – `api.request<T>(method, path, body?)` míří na `/api/games/:game/modules/<id>/…` a nese stejné hlavičky jako `utils/api.ts` |
| `useModuleData<T>(key, entityId?)` | `{ value, loading, error, save, remove, reload }` (§5.3); klíč `kolekce/položka` míří na položku kolekce |
| `useCampaignEvent(name, handler)` | odběr událostí editoru (§8.4) |
| `useEmptySubmitAction(fn)` | registrace akce pro odeslání prázdného políčka hrané scény (§8.4) |
| `useFormSubmit(form, fn)` | registrace uložení sekce modulu ve formulářovém slotu (§8.3) |
| `useEntryPicker(picker \| null)` | režim výběru replik hrané scény – klik vybírá místo editace (§8.4) |
| `useEntryHighlight(entryId \| null)` | zvýraznění repliky hrané scény (rámeček, posun scény na ni), klik a editace beze změny (§8.4) |
| `useProseBlockIds(on)` | žádost o stabilní id textových bloků prózy aktuální scény (§8.4) |
| `useProseBlockPicker(picker \| null)` | režim výběru bloků prózy – klik vybírá blok, text nejde upravovat (§8.4) |
| `useProseBlockHighlight(blockId \| null)` | zvýraznění bloku prózy (rámeček, posun stránky na něj) (§8.4) |

**Vykreslování (implementace hostu):** komponenty modulu ve slotech a panelech se vykreslují portálem pod jedním
kořenem modulu (`ModuleRoot` v `solo-rpg-fe/src/moduleHost/`) – uvnitř jeho `Provider`u a error boundary. Slot
v jádru je jen prázdné místo, kam host portál zavěsí. Proto sloty i panely jednoho modulu sdílejí stav `Provider`u,
i když leží v různých částech stromu jádra, a odtržení / vrácení panelu ho nepřipojuje znovu.

### 8.3 Sloty
Slot = pojmenované místo v UI jádra, kam jádro vloží `<ModuleSlot name="…" {...props} />`. Host do něj vykreslí
komponenty všech zapnutých modulů (v pořadí registrace), **každou v error boundary** – pád modulu nesmí shodit editor.
Seznam slotů je uzavřený typ v SDK; nový slot = změna SDK + jedno `<ModuleSlot>` v jádru.

| Slot | Kde | Props | K čemu |
|---|---|---|---|
| `campaign.toolbar` | `CharacterBar` – pás tlačítek kampaně | – (`Record<never, never>`) | rychlá akce modulu v pásu kampaně (např. otevření jeho panelu) |
| `scene.inputToolbar` | `InputArea` – horní řádek u psaní hrané scény, vlevo (jen když je otevřená scéna) | `{ sceneId }` | akce nad aktuální scénou (Tah vypravěče, 🔊 Hromadně); tlačítka s textem stylem `inputBarButtonClass` |
| `scene.inputOptions` | `InputArea` – horní řádek u psaní hrané scény, vpravo před ikonkami jádra | `{ sceneId }` | přepínače a ikonky modulu (▶️ značky namluvených replik); přepínač přes `InputBarToggle` |
| `scene.dock` | `StoryEditor` – nad vstupem hrané scény | `{ sceneId }` | panel modulu ukotvený ke scéně (hromadné namlouvání u `entry-voice`) |
| `scene.entryActions` | `StoryPanel` – u každé repliky hrané scény, vpravo nahoře na textu vedle 🤖 AI; vidět jen u repliky rozkliknuté k editaci, aby tlačítka nerušila čtení (ne u změn pozadí); klik na akci editaci neukončí | `{ sceneId, entryId }` | akce modulu nad jednou replikou (🔁 Přegenerovat u `narrator-turn`, 🔊 Namluvit u `entry-voice`) |
| `scene.entryBadges` | `StoryPanel` – u každé repliky hrané scény, vpravo nahoře na textu (za akcemi a 🤖 AI); vidět pořád (ne u změn pozadí); klik na značku repliku nerozklikne ani neukončí editaci | `{ sceneId, entryId }` | malá trvalá značka stavu repliky (▶️ namluveno u `entry-voice`) – drobná, ať neruší čtení |
| `scene.proseToolbar` | `ProseEditor` – lišta editoru prózy scény, vpravo před stavem uložení (jen próza scén, ne poznámkový list) | `{ sceneId }` | akce a přepínače modulu nad prózou (🔊 Namlouvání u `entry-voice`); tlačítka stylem `inputBarButtonClass` |
| `scene.proseDock` | `StoryEditor` – pod stránkou prózy scény | `{ sceneId }` | panel modulu ukotvený k próze (obdoba `scene.dock`); okraje si panel dává sám |
| `scene.proseEnd` | `ProseEditor` – konec stránky prózy scény, hned pod textem; roluje s ním (jen próza scén, ne poznámkový list) | `{ sceneId }` | obsah, který na text navazuje a má se číst až za ním. Drží šířku sloupce textu, má písmo aplikace a pod sebou volné místo; na pozadí stránky (obrázek, libovolná barva) musí být čitelný, takže si modul dá vlastní podklad. Není součástí dokumentu (neukládá se, neexportuje). Bez obsahu je stránka beze změny |
| `scene.proseBlockBadges` | `ProseEditor` – u každého textového bloku prózy s id a textem (§8.4 Id bloků prózy), v pravém okraji stránky u začátku bloku, mimo editovatelný text; vidět pořád | `{ sceneId, blockId }` | malá trvalá značka stavu bloku (▶️ namluveno u `entry-voice`) – drobná, okraj stránky je úzký |
| `scene.form` | `SceneModal` – formulář scény | `{ sceneId \| null }` + `form` | pole modulu u scény (dnes ho žádný modul nepoužívá) |
| `entity.form` | formuláře entit – `CharacterModal` otevřený z editoru (ne rychlé založení postavy z výběru) a detail entity grafu `GraphEntityModal` (`kind`: `character`, `storyline`, `location`, `other`; postava tak může mít sekci modulu na obou místech) | `{ kind, entityId \| null }` + `form` | rozšíření parametrů entity (D&D: úroveň, XP) |
| `sidePanel.tab` *(zatím nevloženo)* | `SidePanel` – vedle záložek prohlížeče grafu | – | vlastní záložka modulu |

- Tlačítka: SDK dodá `ToolbarButton` (ikona, title, aktivní stav, tečka „něco čeká“) ve stylu stávajících tlačítek, aby
  moduly vypadaly jako aplikace. Styl = Tailwind + CSS proměnné aplikace (`var(--accent)`). Pro horní řádek u psaní
  scény dodá `inputBarButtonClass` (menší tlačítko s textem) a `InputBarToggle` (ikona + zaškrtávátko).
- **Sloty ve formulářích** dostanou `form: { onSubmit(fn: (entityId: string) => Promise<void>): () => void }`
  (vrací odhlášení; v komponentě stačí `useFormSubmit(form, fn)`). Sekce modulu
  si drží rozpracovanou hodnotu sama a uloží ji (typicky `useModuleData().save`), až když hráč formulář jádra potvrdí –
  jádro po úspěšném uložení entity zavolá všechny zaregistrované funkce s id uložené entity (funguje i pro novou
  entitu, která před uložením id nemá). Zrušení formuláře = nic se neuloží. Selže‑li uložení sekce modulu, entita
    jádra zůstane uložená a editor ukáže hlášku s chybou.
- Sloty přibývaly s moduly, které je potřebovaly (první fáze: `scene.inputToolbar`, `scene.dock`, `scene.form`,
  `campaign.toolbar` + levé okno modulů s panely, §8.4; `entity.form` s modulem D&D 5.5; ostatní s `narrator-turn`
  a `entry-voice`). Slot `scene.aiSettings` (dialog vestavěného vypravěče) zmizel s ním v úklidu
  (`docs/TASK_GRAPH_1_CLEANUP.md`). `sidePanel.tab` je navržený a přidá se s prvním modulem, který ho použije.

### 8.4 Panely modulů, události, akce prázdného Enteru
- **Panely a levé okno modulů.** Modul nabídne jeden nebo více **panelů** (`ClientModule.panels`) – větší pracovní
  plochy (stavba encounteru, družina, generátor místností). Host je zobrazuje takto (rozhodl Lukáš 5. 12. 2026):
  - **Okno modulů** = jedno plovoucí okno, které se poprvé otevře **vlevo od scény** – zrcadlově k oknu poznámek
    vpravo (`notesFloatingDefaultBox` ve `StoryEditor.tsx`: stejná šířka a výška, `x = 24`). Je to běžné
    `FloatingWindow` (jde přesunout a změnit velikost). Cílí na široký monitor; chování na malém displeji se zatím neřeší.
  - Každý panel každého zapnutého modulu je v něm **záložka** (ikona + název; pořadí = pořadí registrace modulů,
    uvnitř modulu pořadí v `panels`). Obsah neaktivní záložky zůstává připojený (neztrácí rozpracovaný stav).
  - U záložky je tlačítko **„odtrhnout“** – panel se přesune do vlastního `FloatingWindow`; zavřením toho okna se
    vrátí mezi záložky. O samostatném okně tedy rozhoduje hráč za běhu, ne modul.
  - U záložky i v titulku odtrženého okna je tlačítko **📌 „připnout navrch“** – panel se přesune do **okna navrchu**
    (Document Picture‑in‑Picture, jen Chrome a Edge), které zůstává vidět i nad jinými taby a aplikacemi (21. 12. 2026;
    Lukáš chtěl bojový přehled družiny vidět při hraní v jiném tabu – místo nového slotu stačilo dát tuhle možnost
    panelům, viz §8.6). Připnutý může být **nejvýš jeden** panel
    (prohlížeč dovolí jedno takové okno na stránku; připnutí dalšího to první zavře). Zavřením okna navrchu nebo klikem
    na 📌 záložku v okně modulů se panel vrátí, kde byl. Okno navrchu dostane kopii stylů aplikace a barvy kampaně;
    panel v něm běží dál ve stromu Reactu hostu (stejný stav, hooky, akce). Připnutí se nepamatuje – po obnovení
    stránky ho prohlížeč bez kliknutí znovu otevřít nedovolí. Odchod z editoru, vypnutí modulu nebo přepnutí kampaně
    okno zavře. Modul nic dalšího nepotřebuje: `actions.openPanel` připnutý panel jen vynese do popředí, `closePanel`
    okno navrchu zavře. Pozor na `document` / `window` v panelu: v okně navrchu je panel v jiném dokumentu (globální
    posluchače kláves, `document.activeElement` apod. se týkají hlavního okna).
  - Okno se otevírá a zavírá **tlačítkem v pásu kampaně** (`CharacterBar`, u tlačítek poznámek); tlačítko je vidět
    jen tehdy, když aspoň jeden zapnutý modul má panel. Modul může panel otevřít sám: `actions.openPanel(panelId)`
    (otevře okno a přepne na záložku, nebo vynese odtržené okno do popředí).
  - Rozložení se pamatuje v `localStorage` per kampaň (`solo-rpg:module-panels:<kampaň>`): otevřeno/zavřeno, aktivní
    záložka, které panely jsou odtržené, poloha a velikost oken. Po vypnutí modulu jeho záložky a odtržená okna zmizí.
  - Skládání panelů různých modulů **pod sebe** v jednom okně se zatím nedělá; víc věcí pod sebou si modul uspořádá
    sám uvnitř svého panelu.
  - `FloatingWindow` se přesune do SDK `ui/`, `StoryEditor` ji dál používá pro poznámky a portréty. Modální dialogy
    si modul vykreslí sám (`NestedDialog` ze SDK) ze svého `Provider`u, slotu nebo panelu.
- **Události editoru** (`useCampaignEvent`): `scene.changed` (přepnutí scény), `scene.saved` (uložen formulář scény),
  `campaign.reloaded`, `graph.changed` (graf entit se změnil – po změně z klienta nebo po novém načtení;
  `useCampaign().graph` je už nový), `scene.entriesWritten { sceneId, entryIds, change: 'added' | 'edited', by: 'player' | 'ai' |
  'import' }` (do hrané scény přibyly repliky nebo se změnil jejich text, ohlásí se po uložení; `ai` =
  `insertIntoScene` / `updateSceneEntry` z modulu, korekce 🩹; změny pozadí se nehlásí –
  odebírá ho např. automatické namlouvání `entry-voice`).
- **Odeslání prázdného políčka (Enter):** modul může přes `useEmptySubmitAction(fn)` zaregistrovat
  `(request: { sceneId: string }) => void | Promise<void>` – co se stane, když hráč v hrané scéně odešle prázdné
  políčko pro psaní (typicky „pokračuj ve scéně“). Jádro (`InputArea` → `StoryEditor`) zavolá akci prvního zapnutého
  modulu, který nějakou zaregistroval (pořadí registrace modulů); jinak se nestane nic. Chybu akce (i zamítnutou
  promise) ukáže editor v pruhu hlášek. Bez modulů je chování beze změny.
- **Režim výběru replik:** modul přes `useEntryPicker(picker)` přepne hranou scénu (`StoryPanel`) do výběru –
  `picker = { state(entryId): 'selected' | 'selectable' | 'disabled'; onPick(entryId); disabledHint? }`. Dokud je
  zapnutý, klik na repliku příběhu **neotevře editaci**, ale zavolá `onPick` (u `disabled` nic); mazání pravým tlačítkem
  a změna mluvčího nejdou, rozepsaná editace se ukončí. Jádro repliky orámuje: vybraná = plný rámeček v barvě
  aplikace, jde vybrat = přerušovaný, nejde = ztlumená. Změny pozadí se nevybírají.
  Stejný výběr používá i jádro pro 🗑️ hromadné mazání (`useBulkEntryDelete`): dokud je otevřené, má přednost před
  výběrem modulu a sloty `scene.inputToolbar` a `scene.dock` jsou skryté (zůstanou připojené, stav modulu se neztratí).
  Zapnutý je nejvýš jeden výběr (poslední vyhrává); `null` nebo odpojení komponenty ho vypne. Výběr si drží modul
  (typicky v `Provider`u) a ovládání ukáže ve slotu `scene.dock` (hromadné namlouvání a přehrávání u `entry-voice`).
- **Zvýraznění repliky:** `useEntryHighlight(entryId | null)` – jádro repliku orámuje (jako vybranou) a při změně ji
  posune do viditelné části scény, není‑li celá vidět; během editace repliky se scéna neposouvá. Na klik ani editaci
  nemá vliv (na rozdíl od režimu výběru). Každý modul má nejvýš jednu zvýrazněnou repliku; scéna se posune na
  naposledy zvýrazněnou. Použití: právě přehrávaná replika u `entry-voice`.

- **Id bloků prózy:** próza je jeden dokument TipTapu a její odstavce id nemají. Modul, který potřebuje data navázaná
  na odstavec (nahrávka u `entry-voice`), si přes `useProseBlockIds(true)` vyžádá stabilní id: editor prózy aktuální
  scény dá každému odstavci a nadpisu (i v seznamu a citaci, v tabulce ne) atribut `blockId` (`PROSE_BLOCK_ID_ATTR`
  v `@solo-rpg/shared`) a uloží ho do dokumentu. Id přežije psaní a úpravy, rozdělený blok dostane pro novou část nové
  id (Enter na začátku bloku nechá id textu), vložený obsah id nenese a korekce 🩹 i přepracování AI vrátí blokům
  v nahrazeném úseku jejich id v pořadí. Bez žádosti se nová id nerozdávají – scény, kde je žádný modul nechce, je
  nemají (rozhodl Lukáš: id jen u scén, kde je modul zapne). Odstranit je jde akcí `clearProseBlockIds()`. Bloky s id
  a textem čte modul z `currentProse` přes `proseTextBlocks(doc)` (prostý text, stejná funkce i na serveru přes
  `storage.getSceneDocument`).
- **Výběr a zvýraznění bloků prózy:** `useProseBlockPicker(picker)` a `useProseBlockHighlight(blockId | null)` –
  obdoba výběru a zvýraznění replik pro prózu (stejné stavy a orámování). Ve výběru text prózy nejde upravovat a klik
  na blok s id zavolá `onPick`; zvýrazněný blok se posune do viditelné části, jen když hráč zrovna nepíše (editor nemá fokus).

### 8.5 Dialog „Moduly“
Správa modulů má **vlastní tlačítko 🧩 v pásu kampaně** (`CharacterBar`, vedle ⚙️ a 🧠) a vlastní dialog
`ModulesModal` (`solo-rpg-fe/src/moduleHost/`). Do ⚙️ `CampaignSettingsModal` nepatří – ten je už dnes velký a seznam
modulů i s jejich nastavením poroste. (Rozhodl Lukáš 5. 12. 2026.) V ⚙️ je jen sekce „🧩 Moduly“ se seznamem zapnutých
modulů a tlačítkem „Nastavení modulů…“, které otevře tento dialog nad nastavením kampaně (stejně jako odkaz na 🧠 AI).

- Seznam **všech** modulů z `MODULE_MANIFESTS`: ikona, název, popis, štítek „experimentální“, zaškrtávátko zapnuto/vypnuto.
- Zaškrtnutí i odškrtnutí se ukládá **hned** (`PUT …/modules/:id`, žádné tlačítko Uložit) a projeví se bez reloadu;
  při chybě se zaškrtávátko vrátí a zobrazí se hláška.
- Zapnutý modul s nastavením má rozbalitelnou část s formulářem `Settings` (ukládá se s debounce stejným endpointem).
- Vypnutý modul, který má v kampani uložená data (`GET …/modules/:id/data` → `{ hasData }`), ukazuje poznámku
  „data zůstávají uložená“ a tlačítko „Smazat data modulu“ (s potvrzením; `DELETE …/modules/:id/data`).
- `requires`: zapnutí modulu zapne i moduly, které vyžaduje (dialog to oznámí); modul, na kterém závisí jiný zapnutý
  modul, nejde vypnout, dokud je ten závislý zapnutý (zaškrtávátko je neaktivní s vysvětlením).
- Tlačítko 🧩 ukazuje počet zapnutých modulů (malý odznak), aby bylo vidět, že kampaň nějaké používá.
- Dialog se zavírá Esc a klikem mimo jako ostatní dialogy aplikace.

### 8.6 Když modul potřebuje místo, které ještě neexistuje (závazný postup)
Časem přijde modul, který bude chtít něco zobrazit tam, kde žádný slot není (nový řádek v dialogu místa, odznak
u portrétu, položka v kontextovém menu repliky…). **Zakázané řešení:** vložit komponentu modulu, jeho import nebo
podmínku `if (modul zapnutý)` přímo do souboru jádra. **Správný postup – vždy dva oddělené kroky:**

1. **Nejdřív obecný slot v jádru** (samostatný commit, bez jediné zmínky o modulu):
   - pojmenovat ho podle **místa v aplikaci**, ne podle modulu ani jeho obsahu (`character.portraitBadge`, ne `dnd.levelBadge`);
   - navrhnout props tak, aby dávaly smysl pro **libovolný** modul – předat kontext místa (id entity, druh, `form`),
     nic specifického pro jeden modul;
   - přidat ho do typu `SlotId` + `SlotProps` v SDK (s dokumentačním komentářem), vložit `<ModuleSlot name="…" />`
     do komponenty jádra a doplnit řádek do katalogu v §8.3;
   - ověřit, že bez modulů se UI nezměnilo.
2. **Teprve pak modul**, který do slotu přispěje přes `slots` ve svém `defineClientModule`.

Totéž platí pro serverovou stranu: chybí‑li hook (např. do AI prózy nebo do exportu), nejdřív se obecně doplní do
kontraktu v SDK a do hostu, zapíše se do §6.3, a pak ho modul použije.

Než se slot přidá, zkontrolovat, jestli nestačí existující: **panel modulu** v levém okně (`panels`, §8.4) pokryje
většinu samostatných nástrojů a nový slot nepotřebuje.

### 8.7 Jména a katalog slotů
- Každý slot má **jedinečné jméno** ve tvaru `<oblast>.<místo>` (`scene.dock`, `entity.form`). Podle jména se slot
  identifikuje všude: v jádru (`<ModuleSlot name="scene.dock" />`) i v modulu (`slots: { 'scene.dock': Panel }`).
  Překlep neprojde typovou kontrolou – jména jsou uzavřený typ.
- **Zdroj pravdy je kód:** `SlotId` / `SlotProps` v `packages/module-sdk/src/client.tsx`, u každého slotu komentář
  „kde je, k čemu je, jaké má props“. **Katalog pro čtení je tabulka v §8.3** – musí obsahovat každý slot.
- Shodu hlídá `scripts/check-module-boundaries.mjs`: každé jméno ze `SlotId` musí být v tabulce §8.3 a naopak
  (u navržených, ještě nevložených slotů je v tabulce poznámka „zatím nevloženo“). Stejně tak selže, když soubor
  jádra importuje cokoli z `modules/<id>/`.
- Hooky (§6.3) skript nekontroluje (jediné jsou `lifecycle`); popis v §6.3 drž ručně ve shodě se `ServerModule`
  v `packages/module-sdk/src/server.ts`.

---

## 9. Modul „Experimentální AI vypravěč“ (`experimental-narrator`) – odstraněn

Modul (Director, puls, výběr kontextových scén, hooky vypravěče) byl odstraněn i s daty v úklidu před grafem entit
(`docs/TASK_GRAPH_1_CLEANUP.md`, fáze 1). Referenční implementací kontraktu jsou dnes `narrator-turn`,
`scene-opening` a `entry-voice`.

---

## 10. Jak na budoucí moduly (ověření, že architektura stačí)

| Potřeba | Mechanismus |
|---|---|
| D&D 5.5: úroveň a XP u postavy | `data.sheet` (`scope: 'entity'`, `entityKinds: ['character']`, `clientWritable`) + slot `entity.form`. Žádný serverový kód. |
| D&D 5.5: stavba encounteru z JSONu nestvůr | panel modulu v levém okně (`panels`), případně víc panelů (encounter, družina…); nestvůry z `ctx.dataDir` přes routu modulu; rozpracované encountery jako kolekce `encounters`; úrovně družiny z `data.sheet` (`byEntity`). |
| Generátor místností dungeonu přes AI | panel s formulářem („nový dungeon“, popis, zadání místnosti); stav dungeonu a místnosti v datech kampaně modulu; routa modulu poskládá prompt z `ctx.storage` (scéna, shrnutí, postavy) a vlastních dat, zavolá `ctx.ai.chat(game, 'rooms', …)`. |
| Narativní generátor scén | generátor (`manifest.generators` + dialog v `ClientModule.generators`), běh přes `ctx.generation.run`; výsledek vloží do scény hráč přes `actions.insertIntoScene` (docs/ARCHITECTURE_AI_GENERATION.md). |
| Mythic GME 2e | data kampaně (chaos faktor, seznamy), statické tabulky v modulu, panel s hody; výklad věštby do scény jako generátor (`ctx.generation.run`, výsledek do skryté paměti scény, aby ho znaly i další generátory). |
| Dva moduly nad stejnými pravidly | `requires` + import `shared/` druhého modulu (např. generátor encounterů vyžaduje `dnd-5-5`). |

---

## 11. Co záměrně (zatím) není

- **Vlastní druhy entit modulů** v tabulce `entities` (s vazbami `links` a místem v grafu kampaně). Kolekce v
  `module_data` pro začátek stačí; až bude modul potřebovat entitu, na kterou se odkazují scény, navrhne se
  registrace `kind` z manifestu.
- ~~**Vkládání textu do scény z modulu**~~ – hotovo jinak, než bylo plánováno: `actions.insertIntoScene(content)` na
  klientu vloží text, který hráč v dialogu generátoru přijal (docs/ARCHITECTURE_AI_GENERATION.md §8.2).
  `ctx.narrator.propose` ani `actions.insertProse` nebudou.
- **Serverové hooky mimo životní cyklus** (shrnutí scény, próza, korekce, export hry do Markdownu) – přidají se obecně
  podle §8.6, až je modul bude potřebovat.
- **Export modulových dat do Obsidianu** a import zpět.
- ~~**Globální data per uživatel v DB** (mimo kampaň)~~ – hotovo: `scope: 'app'` (§5.2).
- **Sandbox, oprávnění, cizí moduly.** Moduly jsou vlastní kód. Kdyby někdy přišel SaaS s moduly třetích stran, je to
  jiná architektura.

---

## 12. Kontrolní seznam pro nový modul

1. `modules/<id>/manifest.ts` – id (kebab-case, napořád), název, popis, ikona, `settings`, `data`, `aiUsages`,
   případně `generators` / `contextBuilder` (AI generování: postup a pravidla v `docs/ARCHITECTURE_AI_GENERATION.md`;
   generátor = položka v manifestu + dialog v `ClientModule.generators` + běh přes `ctx.generation.run` ve vlastní routě).
2. `shared/` – Zod schémata dat a DTO. Nic z toho do `packages/shared`.
3. `server/index.ts` (je‑li potřeba) – `defineServerModule`; stav jen přes `ctx.data` / `ctx.events`.
4. `client/index.tsx` – `defineClientModule`; UI jen přes sloty, panely a `Settings`; Tailwind, texty česky.
5. Tři řádky v `modules/manifests.ts`, `server.ts`, `client.ts`.
6. Testy v `test/`; `README.md` (co dělá, jaká data, které rozšiřující body).
7. Chybí slot nebo hook? → **nikdy nevkládat kód modulu do jádra.** Nejdřív obecný slot / hook podle §8.6
   (samostatný commit), zapsat do katalogu (§8.3, §6.3), teprve pak ho v modulu použít.
8. Ověřit: zapnout → funguje; vypnout → v UI ani v promptech po modulu nic nezbylo; znovu zapnout → data zpět;
   `npm.cmd run build`, testy a `npm.cmd run lint` (včetně kontroly hranic) projdou.
