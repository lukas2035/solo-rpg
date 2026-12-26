# Solo RPG – Architektura AI generování (generátory, sestavovač kontextu, skrytá paměť scény)

Výstup rozhovoru Lukáš ↔ Copilot (Claude Fable 5.2) ze 7. 12. 2026. Psáno pro toho, kdo to bude implementovat
(Claude Opus 5.5). Navazuje na `docs/ARCHITECTURE_MODULES.md` (framework modulů – platí beze změny, tento dokument ho
**rozšiřuje** o nové rozšiřující body) a na `docs/ARCHITECTURE_V2.md` §4 (AI v jádru). Zadání práce po fázích je
v `docs/TASK_AI_GENERATION_PHASE1.md`.

Stav: **jádro je v kódu** (fáze 1 – server, fáze 2 – klient; `docs/TASK_AI_GENERATION_PHASE1.md`), z modulů §9 jsou
hotové `scene-opening` (fáze 3), `random-table` (fáze 4) a `narrator-turn` (fáze 5). Vestavěný AI vypravěč byl
9. 12. 2026 odstraněn (§11). První builder je `context-graph` (§9.4) a náhled kontextu je v jádru (§10), obojí
10. 12. 2026. Druhý builder s vlastními generátory je `gamebook` (§9.5, 24. 12. 2026). Upřesnění z implementace jsou
u příslušných oddílů (§4.2, §8.5, §9.1, §9.2, §9.3). Co je
v textu označené „neověřeno“, je potřeba při implementaci ověřit.

---

## 0. TL;DR

| Oblast | Rozhodnutí |
|---|---|
| Směr | Místo AI, která „vede kampaň“, **malé atomické scény a úzké generátory**: každý dělá jednu věc na výslovný pokyn hráče (začátek scény, náhodná tabulka, tah vypravěče…). |
| Generátor | **Modul** (`modules/<id>/`), který v manifestu deklaruje jeden či více generátorů. Má vlastní dialog; jádro mu dá spouštěč, společný běh generování, kontext, skrytou paměť scény, vložení textu do scény a sledování. |
| Sestavovač kontextu (context builder) | **Druh modulu**, který umí jednu věc: pro danou scénu sestavit kontext **z věcí mimo aktuální scénu**. V kampani je aktivní nejvýš jeden (výběr v 🧠 Nastavení AI). **Ve výchozím stavu žádný** → kontext je prázdný. Jde kdykoli vyměnit; přepnutí platí hned pro každé další generování. (Rozhodl Lukáš.) |
| Hranice kontextu | Builder = jen to, co leží **mimo** aktuální scénu. Materiál aktuální scény (popis, postavy, dosavadní text, pokyn hráče) si skládá generátor sám. (Rozhodl Lukáš.) |
| Skrytá paměť scény | **Součást jádra.** Co ví jen vypravěč (skrytá tabulka + co padlo). Zapisují ji generátory, jádro ji přikládá ke **každému** dalšímu generování v téže scéně, hráč si ji může odkrýt. (Rozhodl Lukáš.) |
| Sledování | Každý běh generování se **ukládá do DB** včetně přesných zpráv poslaných AI, použitého kontextu a odpovědi; drží se posledních 200 běhů na kampaň. V UI jen za tlačítkem 🔍, nikdy samo od sebe. (Rozhodl Lukáš.) |
| Zadání kampaně pro AI | Jeden text na kampaň – jen to, co platí **po celou kampaň** (hra a edice, svět, fakta o něm, jazyk a forma psaní), který jádro přiloží ke **každému** běhu generování – i bez builderu. Jediné místo místo promptů rozesetých po vypravěčích. (§5a) |
| Zadání scény pro AI | **Atmosféra a typ scény se mění scénu od scény** (horor → rozhovor ve food courtu → erotika → snídaně), proto nepatří do zadání kampaně ani do builderu. Je to vlastnost scény (stávající pole `SceneMeta.aiPrompt`), kterou jádro přiloží ke každému běhu v té scéně. Scéna označená 🔞 může použít jinou AI. (§5b; rozhodnuto 7. 12. 2026) |
| Vestavěný AI vypravěč (🤖) | **Odstraněn 9. 12. 2026** (úklid, `docs/TASK_GRAPH_1_CLEANUP.md`; §11). Jeho roli převzal modul **„Tah vypravěče“** (`narrator-turn`) postavený nově na této architektuře (§9.3). Kód se nestěhoval 1:1. |
| Modul `experimental-narrator` | **Odstraněn 9. 12. 2026** i s daty (stál na hoocích vestavěného vypravěče). |

---

## 1. Proč takhle

### 1.1 Co se neosvědčilo
Široká AI, která si sama staví kontext celé kampaně a rozhoduje o ději (Director → modul `experimental-narrator`,
9. 12. 2026 odstraněn), při hraní nefungovala. Úloha je příliš obecná.

### 1.2 Co Lukáš chce
- Příběh rozdělený do **malých scén**. Od AI se chce vždy jen malá, přesně zadaná část: popis začátku scény, tabulka
  20 možností „co tam je“, výklad toho, co padlo.
- **Hráč nemá vědět všechno.** AI vygeneruje tabulku, hráč ji (volitelně) nevidí, hodí kostkou, AI výsledek vyloží do
  příběhu. Když padne „nic tam není“, hráč to neví – dozví se to jen jednáním postav („podívám se za roh“).
- **Kontext zvlášť a vyměnitelně.** Spolehlivý zdroj souvislostí konečně existuje: **poznámkové listy připnuté ke
  scénám** (`SceneMeta.notes`) označují scény, které spolu souvisejí; jako kontext se pošlou jejich **shrnutí**
  (`SceneMeta.summary`), ne celé texty. Jak přesně kontext stavět, se bude ladit – proto je to vyměnitelný modul.
  (Kontext z poznámkových listů byl 9. 12. 2026 opuštěn ve prospěch grafu entit – §9.4.)
- **Vidět, co se AI poslalo** – na vyžádání, kvůli ladění.

### 1.3 Zvažované varianty
1. **Generátor = obyčejný modul bez podpory jádra** (každý si sám volá `ctx.ai`, sám si řeší kontext, sledování,
   tajné informace). Zamítnuto: kontext by nešel vyměnit na jednom místě, sledování by se psalo N‑krát a tajná
   informace jednoho generátoru by se nedostala k druhému.
2. **Jádro s jedním obecným dialogem generátoru** (modul dodá jen prompt a schéma výstupu). Zamítnuto: tabulka
   s hodem a začátek scény s promptem obrázku mají úplně jiné UI; obecný dialog by brzy zarostl výjimkami.
3. **Jádro dodá společný běh generování + služby, modul dodá dialog a prompt.** **Zvoleno.** Jádro vlastní vše, co má
   být stejné (kontext, paměť, záznam běhu, sledování, vložení do scény, spouštěč), modul vše, co je specifické.

---

## 2. Pojmy

- **Generátor** – jedna úzká AI úloha nad aktuální scénou. Deklaruje ho modul v manifestu (`generators`).
- **Běh generování** (`GenerationRun`) – jedno zavolání AI generátorem. Jádro ho uloží i se stopou (§6).
- **Sestavovač kontextu** (context builder; v kódu `ContextBuilder`) – modul, který pro scénu vrátí sekce kontextu
  z dat kampaně mimo aktuální scénu.
- **Kontext** – výstup builderu. Bez aktivního builderu prázdný.
- **Materiál scény** – to, co generátor čte z aktuální scény sám (popis, postavy, přepis, pokyn hráče).
- **Skrytá paměť scény** (`SceneMemory`) – položky „co ví jen vypravěč“ přilepené ke scéně.
- **Stopa** (trace) – přesně to, co šlo na AI a co se vrátilo; součást běhu.

Co kdo vlastní:

```
                     ┌──────────── jádro: běh generování (moduleHost/generation) ────────────┐
dialog generátoru →  │ 0. zadání kampaně + zadání scény (píše hráč; §5a, §5b)                │
(modul, FE)          │ 1. kontext  ← aktivní ContextBuilder (modul) nebo nic                 │
   │  routa modulu   │ 2. skrytá paměť scény (tabulka scene_memory)                          │
   └───────────────► │ 3. zprávy   ← generátor (modul): materiál scény + bloky 0–2           │
                     │ 4. volání AI přiřazené použití modulu (u scény 🔞 případně jiné)      │
                     │ 5. záznam běhu + stopa (generation_runs), ořez na 200                 │
                     └───────────────────────────────────────────────────────────────────────┘
        výsledek → dialog → hráč přijme → vložení do scény (akce jádra) / zápis do skryté paměti
```

---

## 3. Rozšíření kontraktu modulů (SDK)

Všechno níže přibude do `packages/module-sdk`. Jádro nezná žádný konkrétní generátor ani builder.

### 3.1 Manifest (izomorfní, `src/index.ts`)

```ts
export interface ModuleManifest<Settings = unknown> {
  // … stávající pole …
  /** Generátory, které modul nabízí (§4) */
  generators?: GeneratorSpec[]
  /** Modul umí sestavovat kontext (§5); serverová část pak musí mít `contextBuilder` */
  contextBuilder?: { label: string; hint: string }
}

export interface GeneratorSpec {
  /** Klíč v rámci modulu (kebab-case), nikdy se nemění – je v záznamech běhů */
  id: string
  label: string
  icon: string
  /** Jedna věta do nabídky generátorů */
  hint: string
  /** Ve kterých režimech scény se nabízí */
  sceneModes: SceneMode[]
  /** Klíč z `aiUsages` – která AI se použije, když běh neurčí jinou */
  aiUsage: string
  /** Klíč z `aiUsages` pro scény označené 🔞 (`SceneMeta.adult`); chybí = i ty použijí `aiUsage` (§5b) */
  aiUsageAdult?: string
}
```

`validateRegistry` (BE host) navíc ověří: unikátní `id` generátorů v modulu, `aiUsage` existuje v `aiUsages`,
`manifest.contextBuilder` je uvedený právě tehdy, když má `ServerModule.contextBuilder`.

### 3.2 Server (`src/server.ts`)

```ts
export interface ServerModule {
  // … stávající pole …
  /** Sestavovač kontextu (§5) – jen u modulů s `manifest.contextBuilder` */
  contextBuilder?: ContextBuilder
}

export interface ModuleServerContext {
  // … stávající pole …
  /** Běh generování (§4.2) */
  generation: ModuleGeneration
  /** Skrytá paměť scény (§7) */
  memory: ModuleSceneMemory
}
```

### 3.3 Klient (`src/client.tsx`)

```ts
export interface ClientModule {
  // … stávající pole …
  /** Dialogy generátorů; klíč = `GeneratorSpec.id`. Otevírá je spouštěč jádra (§8.1) */
  generators?: Record<string, ComponentType<GeneratorDialogProps>>
}

export interface GeneratorDialogProps {
  sceneId: string
  close(): void
}

export interface CampaignActions {
  // … stávající akce …
  /** Vloží text od AI do aktuální scény jako přijatý hráčem (§8.2); vrací id vložených replik / bloků prózy */
  insertIntoScene(content: SceneInsert, options?: SceneInsertOptions): Promise<SceneInsertResult>
  /** Nahradí text repliky aktuální hrané scény (přegenerování, §8.2) */
  updateSceneEntry(entryId: string, change: { text: string }): Promise<void>
  /** Otevře prohlížeč stopy běhu (§8.3) */
  showGenerationRun(runId: string): void
}
```

Do `SDK ui/` přibude `GenerationTraceButton` (`{ runId }`, tlačítko 🔍 volající `showGenerationRun`), aby ho měly
všechny dialogy generátorů stejné.

---

## 4. Generátory

### 4.1 Co je generátor
Modul s `manifest.generators`, routami pro svůj dialog a dialogem v `ClientModule.generators`. Tok:

1. Hráč otevře dialog ze spouštěče (§8.1), vyplní zadání, klikne Generovat.
2. Dialog zavolá **routu modulu** (`useModule().api.request`), ta zavolá `ctx.generation.run(...)`.
3. Routa vrátí dialogu výsledek – **jen to, co hráč smí vidět** (u skryté tabulky jen `runId` a počet řádků).
4. Hráč výsledek upraví, přijme (`insertIntoScene`), nechá vygenerovat znovu, nebo zahodí.

Platí zásady jádra: AI nic nezapisuje do kampaně sama; dialog generátoru je místo, kde hráč návrh přijímá. Výjimky:
**skrytá paměť** – tu hráč z principu nevidí, takže ji generátor zapisuje bez potvrzení (§7.3) – a **Tah vypravěče**
(§9.3), který repliky vkládá rovnou do scény; hráč je pak upraví, smaže nebo přegeneruje (rozhodl Lukáš).

### 4.2 Běh generování

```ts
export interface ModuleGeneration {
  run<T>(request: GenerationRequest<T>): Promise<GenerationResult<T>>
  /** Dřívější běh tohoto modulu (např. tabulka, nad kterou se teď vykládá hod); null = neexistuje / už smazán ořezem */
  getRun(game: string, runId: string): Promise<GenerationRun | null>
}

export interface GenerationRequest<T> {
  game: string
  sceneId: string
  /** `GeneratorSpec.id` tohoto modulu */
  generatorId: string
  /** Vstup hráče z dialogu (JSON) – uloží se do záznamu běhu */
  input: unknown
  /** Sestaví zprávy pro AI z materiálu, který připravilo jádro */
  buildMessages(material: GenerationMaterial): ChatMessage[] | Promise<ChatMessage[]>
  /** Převod odpovědi na výstup (JSON‑serializovatelný). Vyhodí‑li, běh je `rejected` a odpověď zůstane ve stopě */
  parse(result: ChatResult): T | Promise<T>
  /** Běh navazuje na jiný (výklad hodu → běh, který vyrobil tabulku) */
  parentRunId?: string
  /** Běh obsahuje informace, které hráč nemá vidět (§6.3) */
  secret?: boolean
  options?: {
    /** Jiné použití AI než `GeneratorSpec.aiUsage` (druhé volání téhož generátoru – např. prompt obrázku) */
    aiUsage?: string
    maxTokens?: number
    temperature?: number
    /** false = builder se nevolá a kontext je prázdný (úloha kontext nepotřebuje) */
    context?: boolean
    /** false = skrytá paměť se nepřikládá (úloha nesmí znát tajemství – např. prompt obrázku pro hráče) */
    memory?: boolean
    /** Strop velikosti kontextu; výchozí `config.ai.contextTokens` */
    contextBudgetTokens?: number
  }
}

export interface GenerationMaterial {
  detail: GameDetail
  scene: SceneMeta
  /** Výstup aktivního builderu; bez builderu prázdné sekce a `builderId: null` */
  context: BuiltContext & { builderId: string | null }
  /** Položky skryté paměti scény (od nejstarší) */
  memory: SceneMemoryItem[]
  /** Hotové markdown bloky k vložení do promptu; prázdný řetězec = není co vložit */
  briefMarkdown: string
  sceneBriefMarkdown: string
  contextMarkdown: string
  memoryMarkdown: string
}

export interface GenerationResult<T> {
  runId: string
  output: T
}
```

Co `run` udělá (implementace v `solo-rpg-be/src/moduleHost/generation.ts`):

1. Ověří, že `generatorId` je v manifestu modulu, scéna existuje a její `mode` je v `sceneModes`
   (jinak `ValidationError`). `parentRunId` musí být běh téhož modulu v téže kampani.
2. Načte kampaň a scénu. Zavolá **aktivní builder** (§5.3), pokud `options.context !== false`. Načte skrytou paměť
   scény, pokud `options.memory !== false`.
3. Vyrobí `briefMarkdown`, `sceneBriefMarkdown`, `contextMarkdown` a `memoryMarkdown` (pevný formát jádra, §5a,
   §5b, §5.4 a §7.2) a zavolá `buildMessages`.
4. **Pojistka:** je‑li některý z těch bloků neprázdný a není obsažen v žádné zprávě, je to chyba v kódu
   modulu → `Error`. Generátor nesmí zadání kampaně, zadání scény, kontext ani tajnou paměť „zapomenout“; nechce‑li
   kontext nebo paměť, řekne to přes `options` (zadání kampaně a scény vypnout nejde).
5. Zavolá AI přiřazenou použití (`options.aiUsage`, jinak u scény 🔞 `GeneratorSpec.aiUsageAdult`, jinak
   `GeneratorSpec.aiUsage`) stejnou cestou jako `ctx.ai.chatWith`
   (historie AI požadavků, `purpose = module:<id>:<usage>`); do `meta` přidá id běhu.
6. Uloží běh (§6) – úspěšný i neúspěšný – a ořízne staré běhy kampaně.
7. Vrátí `{ runId, output }`, nebo pošle chybu dál (běh je uložen se stavem `error` / `rejected`).

Jeden běh = **jedno** volání AI. Generátor, který potřebuje dvě (text + prompt obrázku; tabulka + výklad), udělá
dva běhy spojené přes `parentRunId`.

Upřesnění z implementace (fáze 1):
- Kampaň, která neexistuje → `NotFoundError`; neexistující scéna je `ValidationError` (jako u nepovoleného režimu).
- Chybí‑li `input`, uloží se `{}`.
- Běh se uloží i tehdy, když selže už před voláním AI (výjimka builderu, pojistka, AI nepřiřazená) – stav `error`,
  ve stopě je to, co bylo do té chvíle známo (`ai` může být `null`, `messages` prázdné).

### 4.3 Materiál aktuální scény
Generátor ho čte z `material.detail`, `material.scene` a z `ctx.storage` (`getSceneEntries`, `getSceneDocument`).
Aby se formátování neopisovalo:

- `formatTranscript`, `parseSpeakerLines`, `storyEntries`, `estimateTokens` a `transcriptCutoff` jsou v SDK
  (`@solo-rpg/module-sdk/server`); používá je i jádro (shrnutí scény). Původní `ai/scenePrompt.ts` zmizel
  s vestavěným vypravěčem.
- **Kdo koho hraje** (`SceneMeta.characters`, `aiCharacters`; vypravěč je v kampani jediný – jméno
  `campaignNarratorName(setup.narratorName)`) a **pravidla hry** (`GameSettings.rules`)
  zůstávají daty jádra – jsou to fakta o scéně a kampani, ne nastavení jedné AI. Generátor je čte z `material`.
  **Výchozí 🤖** (rozhodl Lukáš 13. 12. 2026): postava nově přidaná do scény, která není postavou hráče
  (`Character.player`), dostane 🤖 – AI ji hraje, dokud to hráč ve scéně nevypne. Server to dělá při uložení scény
  bez výslovného `aiCharacters` (výběr postav v pásu, přidání do scény, nová scéna – převzaté postavy si nesou volbu
  sousední scény); dialog scény posílá seznam výslovně a 🤖 u nově vybrané postavy zaškrtne sám.
  Postava hráče 🤖 ze sousední scény nepřebírá (ani v dialogu nové scény) a označením za postavu hráče ho ztratí
  v aktuální scéně (14. 12. 2026). Ručně ji AI hrát může – v dialogu scény jde 🤖 zapnout.
- **Účastníci scény a 📞 na dálku** (rozhodl Lukáš 26. 12. 2026). `SceneMeta.characters` = kdo ve scéně je teď; podle
  něj se řídí generátory při hraní. Zpětné pohledy (shrnutí, aktualizace grafu, export, scény u postavy) berou
  `sceneParticipants(scene)`: u hrané scény navíc postavy, které v ní mají repliku (`speakers`, dopočítává server),
  i když byly ze seznamu odebrány; próza repliky nemá, platí v ní jen seznam. `remoteCharacters` = postava je ve scéně
  jen na dálku (telefon, zpráva…): generátory k ní připisují poznámku z `remoteCharacterNote`, do výskytu na místě se
  nepočítá. Příznak se do nové scény nedědí a odebrané postavě zůstává. Přepínač 📞
  jde schovat předvolbou kampaně `remoteCharacters` (výchozí zapnuto); už označené postavy tím označení neztratí. Nový generátor, který vypisuje postavy
  scény, má poznámku přidat také.
  Zda pravidla do promptu poslat, je přepínač generátoru (nastavení modulu), ne věc builderu: pravidla musí jít
  poslat i bez builderu a builder je vyměnitelný.
- `proseDocToMarkdown` je v `@solo-rpg/shared` – próza se do promptu převádí jím.
- Společný „popis scény“ (název, popis, lokace, postavy s popisem) zatím **nezavádět** do SDK – první dva
  generátory si ho napíšou; až budou tři a bude vidět, co je opravdu společné, vytáhne se.

---

## 5. Sestavovač kontextu

### 5.1 Kontrakt

```ts
export interface ContextBuilder {
  build(request: ContextRequest): Promise<BuiltContext>
}

export interface ContextRequest {
  game: string
  detail: GameDetail
  scene: SceneMeta
  /** Kdo o kontext žádá – builder může podle generátoru volit, co pošle */
  consumer: { moduleId: string; generatorId: string }
  /** Strop velikosti v tokenech (`estimateTokens`); dodržet ho je odpovědnost builderu */
  budgetTokens: number
}

export interface BuiltContext {
  sections: ContextSection[]
  /** Čitelný seznam toho, z čeho kontext vznikl – do stopy a do UI */
  sources: ContextSource[]
  /** Na co hráče upozornit („3 související scény nemají shrnutí“) */
  warnings?: string[]
  /** Kontext obsahuje tajemství (co hráč nemá vidět) – jádro pak označí běh jako tajný (§6.3) */
  secret?: boolean
}

export interface ContextSection {
  id: string
  title: string
  markdown: string
}

export interface ContextSource {
  /** `scene-summary`, `note`, … – volný řetězec builderu */
  kind: string
  /** Id entity, pokud zdroj nějakou je */
  entityId?: string
  label: string
}
```

Builder je obyčejný modul: má `ctx` (`storage`, `data`, `settings`, `ai`, `memory`), může mít nastavení, vlastní data
(např. uložené výtahy z mnoha shrnutí) i vlastní použití AI (komprese). **Nesmí** nic zapisovat do dat jádra a
**nesmí** číst aktuální scénu jako zdroj kontextu (to je materiál generátoru).

### 5.2 Výběr builderu v kampani
- `GameAiConfig` (`packages/shared`) dostane `contextBuilder: string | null` (id modulu; výchozí `null`). Ukládá se
  stávajícím endpointem nastavení AI kampaně – nepatří do `GameSettings` (autosave) ani do stavu modulů.
- **Účinný builder** = modul s tímto id, pokud existuje v registru, má `contextBuilder` a je v kampani **zapnutý**.
  Jinak žádný. Neznámé id se zachová beze změny (modul mohl být dočasně odebrán z kódu).
- **Výběr jde za zapínáním modulů** (rozhodl Lukáš 13. 12. 2026 – dvě místa se snadno rozejdou; `ModuleHost.update`):
  zapnutí modulu s builderem (i přes `requires`) ho rovnou vybere; vypnutí vybraného přepne na jiný zapnutý builder,
  a není‑li žádný, na `null`. Ručně jde výběr v dialogu dál změnit (i na „žádný“) – platí do dalšího zapnutí nebo
  vypnutí modulu s builderem. Dřív se uložená hodnota při vypnutí nemazala a zapnutí ji nenastavovalo.
- Dialog 🧠 „Nastavení AI“ dostane sekci **„Kontext pro generátory“**: výběr „žádný“ + zapnuté moduly
  s `manifest.contextBuilder` (label a hint z manifestu). Sekce se zobrazí jen tehdy, když registr obsahuje aspoň
  jeden takový modul – bez modulů se dialog nezmění. Je‑li vybraný modul vypnutý, sekce to řekne.
- Přepnutí platí **hned** pro každé další generování. Scéna si builder nepamatuje; builder je bezstavový vůči scéně.

### 5.3 Volání builderu (host)
- Bez účinného builderu: `{ sections: [], sources: [], builderId: null }`.
- Výjimka z builderu **zastaví běh** a hráč ji uvidí (tichý běh bez kontextu by dal matoucí výsledek). Běh se uloží
  se stavem `error`.
- Host změří velikost (`estimateTokens`) a při překročení `budgetTokens` jen zaloguje varování – neořezává.

### 5.4 Formát v promptu
`contextMarkdown` (pevný, v jádru):

```md
## Souvislosti z kampaně
### <title sekce>
<markdown sekce>
```

Prázdné sekce → prázdný řetězec (žádný nadpis).

### 5.5 Co builder není
- Není to hook do AI jádra. Próza, shrnutí ani korekce builder **nepoužívají** (vestavěný vypravěč 🤖, který měl
  vlastní `NarratorHooks`, byl odstraněn). Kdyby to bylo někdy potřeba, přidá se to jako samostatné rozhodnutí.
- Není povinný: generátor musí dávat smysl s prázdným kontextem.

---

## 5a. Zadání kampaně pro AI

**Problém:** generátor tabulek musí vědět, že se hraje Vampire: the Masquerade (5. edice, současnost, upíři skrytí
ve společnosti) – i když žádný builder není. Dřív byla tahle informace schovaná v promptu vypravěče (entita
`Narrator`, pole `aiPrompt` – zrušeno v úklidu) a sloužila jen vestavěnému vypravěči. Lukáš ji chce mít na jednom
místě, ne u vypravěče.

**Řešení:** `GameAiConfig.generationBrief: string` (výchozí prázdný; markdown, do 20 000 znaků) – text psaný hráčem.
Patří sem **jen to, co platí po celou kampaň**: jaká hra a edice se hraje, svět a jeho fakta, jazyk a forma psaní
(osoba, čas), co AI nemá dělat nikdy. **Nepatří sem atmosféra, tón ani typ scény** – ty se mění scénu od scény
(§5b). Edituje se v 🧠 „Nastavení AI“ v sekci **„Zadání pro generátory“**
(zobrazí se, jen když registr obsahuje modul s generátorem). Jádro ho přiloží ke každému běhu:

```md
## Zadání kampaně
<text>
```

- Není to kontext (nic se nestaví, nic se nevybírá) a nejde vypnout; prázdný text = žádný blok.
- Co je specifické pro jeden generátor (jak dlouhé odstavce má psát „Tah vypravěče“), patří do nastavení toho
  modulu, ne sem.
- Prompt vypravěče (`Narrator.aiPrompt`) už neexistuje – zrušen s vestavěným vypravěčem (§11).

---

## 5b. Zadání scény pro AI (atmosféra a typ scény)

**Problém:** kampaň je Vampire: the Masquerade od začátku do konce, ale scény se střídají – hororový hřbitov,
příjemný rozhovor ve food courtu, akce, flirt na diskotéce, explicitní erotika, snídaně. Atmosféra je vlastnost
**scény**, ne kampaně.

**Proč ne builder:** atmosféra je údaj o **aktuální** scéně (builder dodává jen věci mimo ni), zadává ji hráč
(nic se nestaví) a musí fungovat i bez builderu. Builder ji smí **číst** – u souvisejících scén z ní pozná
třeba stupňování napětí.

**Řešení:** stávající pole scény `SceneMeta.aiPrompt` („doplňující popis situace jen pro AI“; do nové scény se
nedědí) se stává **zadáním scény pro AI**: o jakou scénu jde, jaká má být atmosféra a tempo, co se v ní má nebo nemá
stát. Žádná změna tvaru `fields`. Jádro ho přiloží ke každému běhu v té scéně:

```md
## Zadání scény
<text>
```

- Editace: pole je ve formuláři scény (`SceneModal`, popisek „Zadání scény pro AI“). Generátor `scene-opening` ho nabídne ve svém dialogu
  a uloží do scény, protože atmosféru hráč určuje typicky právě při zakládání scény.
- Prázdné = žádný blok; generátor pak vychází jen z popisu scény a zadání kampaně.
- Přednastavené atmosféry (horor, akce, rozhovor, romantika…) na jedno kliknutí zatím **nejsou** – volný text stačí,
  dokud se neukáže, které se opakují. Jediná výjimka je styl pro 🔞 scény, který do zadání umí připsat
  `scene-opening` (§9.1).

**Explicitní scény a jiná AI.** Scéna už má příznak 🔞 (`SceneMeta.adult`) a jádro podle něj volí AI pro
shrnutí, prózu i výchozí AI modulů (`summary` / `summary-adult`, `prose` / `prose-adult`, `narrator` / `narrator-adult`). Stejný vzor pro generátory: `GeneratorSpec.aiUsageAdult` – u scény 🔞 se
použije AI přiřazená tomuto použití, jinak AI jeho fallbacku `-adult` (ve výchozím stavu necenzurovaná). Generátor bez `aiUsageAdult` píše
všechny scény jednou AI.

---

## 6. Záznam běhu a sledování

### 6.1 Tabulka

```sql
generation_runs (
  id            text primary key,                                   -- 'gen_…'
  tenant_id     text not null default 'local',
  game_id       text not null references games(id) on delete cascade,
  scene_id      text not null references entities(id) on delete cascade,
  module_id     text not null,
  generator_id  text not null,
  parent_run_id text,                                               -- bez FK (rodič může zmizet ořezem)
  status        text not null,                                      -- 'ok' | 'error' | 'rejected'
  error         text,
  secret        boolean not null default false,
  input         jsonb not null,
  output        jsonb,                                              -- null u neúspěšného
  trace         jsonb not null,
  duration_ms   integer not null,
  created_at    timestamptz not null default now()
)
index (game_id, created_at desc), index (scene_id, created_at desc)
```

`trace` (Zod schéma v `packages/shared`, typ `GenerationTrace`):

```ts
{
  ai: { name: string; provider: string; model: string; usage: string } | null,   // která AI kampaně a které použití; null = běh selhal dřív, než se AI určila
  messages: ChatMessage[],            // přesně to, co odešlo
  responseText: string | null,        // surová odpověď modelu (i úspěšná)
  context: { builderId: string | null; sections: ContextSection[]; sources: ContextSource[]; warnings: string[]; tokens: number },
  memory: { id: string; title: string }[],   // které položky skryté paměti byly přiloženy
  tokens: { prompt: number | null; completion: number | null; costUsd: number | null },
}
```

`ai_requests` dostane nullable sloupec `generation_run_id` (bez FK), aby šla ze stávající historie AI požadavků
otevřít stopa. Texty promptů se do `ai_requests` dál neukládají.

**Běhy jádra** (14. 12. 2026): AI v editoru prózy (`solo-rpg-be/src/ai/proseAi.ts`) ukládá každé zavolání (i neúspěšné)
do stejné tabulky s `module_id = 'core'` a `generator_id` `prose-continue` / `prose-rewrite`; `input` = požadavek
z editoru, `output` = `{ text }` po jazykové korekci, kontext a paměť prázdné (próza je nepoužívá). Stopu otevře
🔍 „Co odešlo AI“ v dialogu AI v próze (historie běhů scény); `ProseAiResponse.runId` nese id běhu.
Zaškrtávátko „Poslat AI postavy scény“ (výchozí zapnuté, `ProseAiRequest.characters`) přidá sekci
`## Postavy ve scéně` (jména, označení postavy hráče, poznámky postavy); scéna bez postav ji nepošle vůbec.

### 6.2 Ořez
Po každém uloženém běhu se smažou běhy kampaně starší než nejnovějších **200** (`config.ai.generationRunsKept`,
výchozí 200). Maže se celý řádek. **Důsledek pro moduly:** běh je pracovní záznam, ne úložiště – co má vydržet, patří
do skryté paměti scény (§7), do scény samotné, nebo do `ctx.data` modulu.

### 6.3 Tajné běhy
Běh je `secret`, když to generátor řekl (`request.secret`), když byla přiložena neprázdná skrytá paměť **nebo**
když sestavovač kontextu vrátil `BuiltContext.secret: true` (pak stopa tajemství obsahuje). Prohlížeč stopy u tajného běhu nejdřív ukáže varování („Tento běh obsahuje informace,
které jako hráč nemáš znát. Zobrazit?“) a teprve po potvrzení načte obsah.

### 6.4 API jádra

```
GET /api/games/:game/generation/runs?scene=<id>&limit=   → metadata běhů (bez input/output/trace), od nejnovějšího
GET /api/games/:game/generation/runs/:runId              → běh bez tajného obsahu: u secret chybí input, output, trace
GET /api/games/:game/generation/runs/:runId?reveal=1     → celý běh
```

`limit` je 1–200, výchozí 50; `reveal` přijímá `1` i `true`. Neexistující (nebo ořezaný) běh → 404. Proto má
`GenerationRun` pole `input`, `output` a `trace` volitelná – u tajného běhu bez `reveal` chybí.

Typy `GenerationRun`, `GenerationRunSummary`, `GenerationTrace` patří do `packages/shared` (sdílí je jádro BE i FE
a SDK je re‑exportuje).

---

## 7. Skrytá paměť scény

### 7.1 Co to je
Seznam položek „co ví jen vypravěč“ u jedné scény. Příklad: skrytá tabulka 20 možností, padlo 17 – „Sklad je
prázdný, nic nadpřirozeného tu není.“ Hráč vidí jen vyprávění; paměť zajistí, že další generování v téže scéně
(z kteréhokoli generátoru) se té pravdy drží.

Je to data **jádra** (ne `module_data`), protože ji čtou všechny generátory a musí přežít vypnutí modulu, který ji
zapsal.

```sql
scene_memory (
  id           text primary key,                                    -- 'mem_…'
  tenant_id    text not null default 'local',
  game_id      text not null references games(id) on delete cascade,
  scene_id     text not null references entities(id) on delete cascade,
  module_id    text not null,
  generator_id text not null,
  run_id       text,                                                -- běh, ze kterého vznikla (bez FK)
  title        text not null,     -- smí vidět hráč, NESMÍ nic prozradit („Co je ve skladu“)
  markdown     text not null,     -- to, co dostane AI
  data         jsonb,             -- strukturovaná podoba pro modul, který ji zapsal (řádky tabulky, hod)
  revealed     boolean not null default false,
  created_at   timestamptz not null default now()
)
index (scene_id, created_at)
```

### 7.2 Formát v promptu
`memoryMarkdown` (pevný, v jádru):

```md
## Co ví jen vypravěč
Následující je pravda této scény. Drž se jí. Hráč ji nezná – neprozrazuj ji přímo; smí ji zjistit jen jednáním postav.
### <title>
<markdown>
```

Odkryté položky (`revealed`) se přikládají dál, s poznámkou „(hráč už zná)“ u nadpisu.

### 7.3 Přístup
Moduly (server):

```ts
export interface ModuleSceneMemory {
  add(game: string, sceneId: string, item: { generatorId: string; title: string; markdown: string; data?: unknown; runId?: string }): Promise<SceneMemoryItem>
  /** Všechny položky scény včetně obsahu (od nejstarší) */
  list(game: string, sceneId: string): Promise<SceneMemoryItem[]>
  /** Jen položky zapsané tímto modulem */
  remove(game: string, itemId: string): Promise<void>
}
```

Jádro (API pro UI):

```
GET    /api/games/:game/scenes/:scene/memory             → položky; `markdown` a `data` jen u odkrytých
POST   /api/games/:game/scenes/:scene/memory/:id/reveal  → označí jako odkrytou a vrátí ji celou
DELETE /api/games/:game/scenes/:scene/memory/:id         → smaže (hráč smí kteroukoli)
```

Pravidla:
- Paměť platí **jen pro svou scénu**. Do dalších scén se nedědí; přenos mezi scénami je případně věc builderu
  (má `ctx.memory.list` souvisejících scén).
- Generátor zapisuje položku ve chvíli, kdy se tajemství stane pravdou scény – u skryté tabulky po určení hodu,
  ne při vygenerování tabulky.
- Smazání scény maže paměť kaskádou.
- `add` s `generatorId`, který modul nemá v manifestu, je chyba v kódu modulu (`Error`); neexistující scéna →
  `ValidationError`. `remove` cizí položku tiše přeskočí.
- Routy `reveal` a `DELETE` vrací 404, když položka v dané scéně není. „Smazat data modulu“ maže jeho běhy
  generování, skrytou paměť ne (patří scéně).

### 7.4 UI jádra
V pásu scény (`SceneBar`) tlačítko **🔒 s počtem položek**, viditelné jen když scéna nějakou má. Otevře dialog se
seznamem (název, kdo ji zapsal, kdy) a u každé „Odkrýt“ (s potvrzením) a „Smazat“. Bez položek se UI nezmění.

---

## 8. Klient

### 8.1 Spouštěč generátorů
Nový druh rozšiřujícího bodu (není to slot – host potřebuje seznam, ne volné místo):

- Host (`solo-rpg-fe/src/moduleHost/GeneratorLauncher.tsx`) vykreslí **jedno tlačítko ✨** s nabídkou generátorů
  všech zapnutých modulů, jejichž `sceneModes` obsahují režim aktuální scény (ikona, název, hint; pořadí =
  registrace modulů, uvnitř modulu pořadí v manifestu). Bez dostupného generátoru tlačítko není.
- Poslední položka nabídky: **„🔍 Historie generování“** – seznam běhů scény (§8.3), aby šel dohledat i běh, který
  skončil chybou.
- Výběr generátoru otevře jeho dialog (`ClientModule.generators[id]`) pod kořenem modulu (`ModuleRoot` – uvnitř
  `Provider`u a error boundary). Otevřený je nejvýš jeden. Dialog si modul vykreslí přes `NestedDialog` ze SDK.
- **Umístění je prozatímní:** `SceneBar`, vedle ✏️. Lukáš tlačítka na scéně bude přeskupovat; spouštěč je jedna
  komponenta, kterou jde přesunout jedním řádkem.

### 8.2 Vložení do scény
`actions.insertIntoScene(content, options?)` – volá UI generátoru, když hráč výsledek přijme:

```ts
export type SceneInsert =
  /** Souvislý text: v hrané scéně jedna replika vypravěče, v próze text do dokumentu */
  | { markdown: string }
  /** Repliky s mluvčími (jen hraná scéna); `character` = celé jméno postavy scény, null = vypravěč */
  | { entries: { character: string | null; text: string }[] }
```

- **Hraná scéna:** připíše na konec scény záznamy (`ai: true`, `markdown: true` u víceřádkového textu; vypravěč =
  jediný vypravěč kampaně) stejnou cestou, jakou `StoryEditor` ukládá vlastní repliky. Postava, která ve scéně není
  → chyba (promise se zamítne, UI generátoru zůstane otevřené).
- **Próza:** `{ markdown }` vloží do dokumentu editoru – na pozici kurzoru, bez kurzoru na konec (`ProseEditor` už
  vkládání markdownu od AI umí: `insertContentAt(…, { contentType: 'markdown' })`). `{ entries }` v próze → chyba.
  S `options.at: 'end'` jde text vždy na konec dokumentu (prázdné odstavce na konci se nahradí), kurzor zůstane, kde
  je, a stránka se posune na **začátek** nového textu – pro moduly, které v příběhu pokračují za jeho koncem.
- **`options.noAi`** (jen hraná scéna) vloží repliky s příznakem „neposílat AI“ (`StoryEntry.noAi`): hráč je ve scéně
  vidí (značka 🙈), ale `storyEntries` / `formatTranscript` je vynechají, takže nejdou do tahu vypravěče, shrnutí,
  grafu ani jiných generátorů. Hráč příznak přepne u rozkliknuté repliky. Modul, který si přepis skládá sám, musí
  použít `storyEntries`. V próze se příznak neuplatní.
- **Výsledek** `{ entryIds, blockIds }` – id vložených replik hrané scény (v próze prázdné), resp. id vložených
  textových bloků prózy (jen když id některý modul chce, `useProseBlockIds`). Modul si je může zapamatovat a později
  repliku změnit nebo konec prózy odříznout.

`actions.truncateProse(fromBlockId)` odstraní z prózy aktuální scény textový blok s tímto id a **vše za ním** (i co
dopsal hráč), dokument uloží a vrátí `true`; jde vrátit jedním Ctrl+Z. Blok, který v dokumentu není, nebo hraná scéna
→ `false`, nic se nezmění. Modul, který tím vrací svůj text, má hráče předem upozornit, co všechno zmizí.

`actions.updateSceneEntry(entryId, { text })` nahradí text repliky aktuální hrané scény (`ai: true`, `markdown` podle
počtu řádků) stejnou cestou ukládání. Prázdný text, próza, neexistující replika nebo záznam s `kind` → chyba.
Mluvčího nemění.

Tím se nahrazuje plán `ctx.narrator.propose` / `actions.insertProse` z `ARCHITECTURE_MODULES.md` §11.

### 8.3 Prohlížeč stopy
`GenerationRunModal` v jádru (`solo-rpg-fe/src/moduleHost/`), otevírá ho `actions.showGenerationRun(runId)`, položka
„Historie generování“ a 🔍 v historii AI požadavků (`AiRequestHistory`, u řádků s `generationRunId`):

- hlavička: generátor, čas, AI a model, stav, tokeny a cena;
- **Kontext:** builder (nebo „žádný“), zdroje, varování, velikost v tokenech; sekce rozbalovací;
- **Skrytá paměť:** které položky byly přiloženy (jen názvy);
- **Zprávy:** každá zpráva (`system` / `user`) rozbalovací, s tlačítkem Kopírovat;
- **Odpověď:** surový text modelu;
- vše **ve výchozím stavu sbalené**; tajný běh až po potvrzení (§6.3).

### 8.4 Odeslání prázdného políčka (Enter)
Modul, který pokračuje ve scéně, může obsadit Enter v prázdném políčku pro psaní hrané scény – obecně, bez podmínky
na konkrétní modul (dřív tím šel vestavěný vypravěč „AI pokračuje“, odstraněn v úklidu, §11):

- SDK: hook `useEmptySubmitAction(fn: (request: { sceneId: string }) => void | Promise<void>)` – modul jím
  zaregistruje akci pro odeslání prázdného políčka hrané scény.
- Jádro (`InputArea` / `StoryEditor`): při odeslání prázdného políčka se zavolá akce prvního zapnutého modulu,
  který nějakou zaregistroval (pořadí registrace modulů); jinak se nestane nic.

### 8.5 Upřesnění z implementace (fáze 2)
- **Dialog generátoru** dostane props `{ sceneId, close }` (`GeneratorDialogProps`). Při přepnutí scény ho host
  zavře. Otevírá se jen generátor, který má v manifestu režim aktuální scény a v `ClientModule.generators`
  komponentu; položka bez komponenty se v nabídce ✨ neukáže.
- **Historie generování** (poslední položka ✨) je seznam posledních 100 běhů scény (generátor, čas, stav, 🔒);
  kliknutí otevře prohlížeč stopy. Prohlížeč a seznam jsou nad ostatními dialogy (i nad dialogem generátoru).
- **🔒 skrytá paměť** se načítá jen tehdy, když registr obsahuje modul s generátorem, a znovu po zavření dialogu
  generátoru (generátor do paměti typicky právě zapsal). „Smazat“ se také potvrzuje.
- **Zadání pro generátory** (🧠, §5a) se ukládá samo – chvíli po psaní, při opuštění pole a při zavření dialogu.
- **`insertIntoScene` v hrané scéně** ukládá repliky stejnou cestou jako hráčovy (`persistStory`): selhání uložení
  na serveru se jen zaloguje, promise se nezamítne. Zamítne se při chybě, kterou jde poznat předem (postava,
  která ve scéně není, repliky do prózy, editor prózy ještě nenačtený).
- **Prázdný Enter** (§8.4): chybu akce modulu (výjimku i zamítnutou promise) ukáže editor v pruhu hlášek.
- **🔍 v historii AI požadavků** (`AiRequestHistory`) otevře stopu i mimo editor kampaně (dialog 🧠).

---

## 9. Nástřel modulů

Ověření, že kontrakt stačí. Závazné jsou první tři (zadání ve fázích 3 až 5), další jsou výhled.

### 9.1 `scene-opening` – „Začátek scény“ (první, nejdůležitější)
- **Co dělá:** **vytvoří scénu** – napíše úvodní popis (kde jsme, co je vidět a slyšet, nálada) a v hrané scéně
  k němu i **tajné pozadí**: co se ve scéně doopravdy děje a hráč to neví. Nic jiného; v další hře už nepokračuje.
  Je to nejtěžší úloha ze všech generátorů – proto samostatný modul s vlastním promptem.
- **Režimy:** `play` i `prose` (v próze bez tajného pozadí).
- **Dialog:** **zadání scény** (§5b; předvyplněné tím, co scéna už má, při generování se uloží do scény) – jediné
  textové pole, samostatný jednorázový pokyn tu **není** (u začátku scény by říkal totéž; rozhodl Lukáš) –,
  délka (krátký / střední / delší), zaškrtávátko **„Styl pro 🔞 scény“** (viz níže), volba **„Tajné pozadí scény“**
  *Ne / Nech na AI / Vždy* (jen hraná scéna, výchozí „Nech na AI“; do 13. 12. 2026 zaškrtávátko „Vytvořit tajné
  pozadí scény“), zaškrtávátko **„Připravit prompt pro Midjourney“**, Generovat. Výsledek:
  upravitelný text, „Vložit do scény“, „Znovu“, 🔍; prompt obrázku v samostatném poli s tlačítkem „Kopírovat“.
- **Styl pro 🔞 scény** (rozhodl Lukáš 7. 12. 2026; místo samostatného modulu typů scén, dokud jsou typy jen dva):
  - Zaškrtnutí **připíše na konec pole „Zadání scény“ blok se stylem** – od té chvíle je to obyčejný text zadání,
    který hráč vidí a může upravit. Uloží se se zadáním do scény, takže ho dostane i každý další generátor v té
    scéně („Tah vypravěče“, tabulka). Nezaškrtnuto = v zadání nic navíc není.
  - Blok začíná pevným řádkem `**Styl scény (🔞):**`. Zaškrtávátko je zaškrtnuté právě tehdy, když zadání tento
    řádek obsahuje (tedy i při znovuotevření dialogu); odškrtnutí smaže text od tohoto řádku do konce zadání.
  - Text bloku = nastavení modulu `adultStyle` (per kampaň, upravitelné v 🧩 u modulu); výchozí hodnota je
    konstanta v `shared/` modulu – znění v příloze zadání. Lukáš si ji doplní o příklady.
  - Výchozí stav zaškrtávátka u scény s prázdným zadáním = scéna je 🔞 (`SceneMeta.adult`). Generování se
    zaškrtnutým stylem **označí scénu jako 🔞**, pokud ještě není – jinak by explicitní zadání dostala běžná AI.
- **Tajné pozadí:** jedno volání AI vrátí viditelný text i tajnou část (oddělené pevnou značkou nebo JSON). Routa
  klientovi pošle **jen viditelný text**; tajná část zůstane ve výstupu běhu (`secret: true`). Do skryté paměti
  scény se zapíše až ve chvíli, kdy hráč text **vloží do scény** (routa modulu `accept`) – zahozený nebo znovu
  generovaný pokus žádné tajemství nezanechá.
- **Generátory:** `opening` (text; `aiUsage: 'text'`, fallback `narrator` = „Výchozí AI pro moduly“) a druhé volání téhož generátoru
  s `options.aiUsage: 'image-prompt'` (fallback `image-prompt`, `memory: false`, `context: false`, `parentRunId` =
  běh textu) – prompt obrázku vzniká z hotového (případně hráčem upraveného) textu.
- **Materiál scény:** název, popis, lokace, postavy scény; má‑li už scéna text, i jeho konec. Zadání scény (§5b)
  přikládá jádro; dialog ho uloží do scény před spuštěním běhu.
- **AI:** použití `text` + `text-adult` (`aiUsageAdult`, fallback `narrator` / `narrator-adult`) – explicitní scény píše jiná AI.
- **Data:** žádná. Nastavení modulu: poslední volby dialogu a `adultStyle` (text stylu pro 🔞 scény).
- **Později:** varianta „začátek přes tabulku“ (vyžaduje `random-table`), přímé generování obrázku (Venice AI).

Upřesnění z implementace (fáze 3; modul `modules/scene-opening/`, podrobnosti v jeho `README.md`):
- **Oddělovač tajného pozadí** je řádek `=== TAJNÉ POZADÍ ===` (ne JSON – próza v JSON hůř drží formát). Parsování
  toleruje drobné odchylky modelu (`**TAJNÉ POZADÍ**`, `## Tajné pozadí`, bez diakritiky). Když model oddělovač
  nevrátí, běh se neodmítá: celý text je úvod a tajné pozadí nevznikne (`hasSecret: false`; dialog to hráči řekne).
- **„Nech na AI“** (rozhodl Lukáš 13. 12. 2026): AI sama posoudí, jestli scéně tajné pozadí prospěje. Když ne,
  napíše za oddělovač `ŽÁDNÉ – důvod` a routa vrátí `noSecretReason`, které dialog ukáže. Starší uložené nastavení
  `secret: true` se čte jako „Nech na AI“, `false` jako „Ne“.
- **Nápady pro tajné pozadí** (rozhodl Lukáš 13. 12. 2026): pole dialogu s možnostmi, ze kterých AI jednu vybere –
  hráč tak nastaví otázku, ne odpověď. Posílá se jen v tomto běhu (`secretHints`, ve vstupu tajného běhu), do zadání
  scény se neukládá, aby nevybrané možnosti neviděly další generátory. Vyplněné nápady = pozadí vznikne vždy.
- **Zadání scény a příznak 🔞 ukládá routa `generate` na serveru** (`ctx.storage.updateScene`) a vrací
  `sceneUpdated`; klient pak kampaň znovu načte.
- **`accept` je idempotentní** (podle `runId` položky paměti) a přijme jen úspěšný běh úvodu z téže scény. Položka
  paměti má titulek „Tajné pozadí scény“ (vidí ho hráč v 🔒, nesmí nic prozradit).
- **Prompt obrázku** se spouští automaticky po textu (je‑li zaškrtnutý) a ručně tlačítkem z upraveného textu; jeho
  zpráva obsahuje jen zadání kampaně, zadání scény, název a lokaci scény a text úvodu.
- **Materiál scény:** místo se svým stavem (`StoryLocation.state`; do úklidu 9. 12. 2026 popis místa bez tajemství);
  postavy v hrané scéně rozdělené na hráčovy a ostatní (`aiCharacters`). Konec dosavadního textu: hraná scéna ~1500 tokenů přepisu, próza posledních
  5000 znaků (obojí oříznuté na hranici repliky / odstavce).
- **Prompty** jsou čtyři soubory v `server/prompts/` (úvod, tajné pozadí, rozhodnutí o tajném pozadí, prompt
  obrázku) a čtou se při každém běhu.
- **Ikona** 🌅 (🎬 měl v době vzniku `experimental-narrator`, dnes odstraněný).
- Snapshoty zpráv testují čisté `buildOpeningMessages` s testovacími prompty – úprava promptů snapshot nemění.

### 9.2 `random-table` – „Náhodná tabulka“
- **Co dělá:** podle zadání („co vidí detektiv s pracovnicí skladu v noci ve skladu“) vyrobí tabulku **6 / 10 / 20**
  možností (výchozí 20), z níž se hodem vybere jedna.
- **Režimy:** `play` i `prose` (próza od 20. 12. 2026).
- **Dva způsoby:**
  - **Viditelná:** tabulka se ukáže; „🎲 Hodit“ (číslo vylosuje aplikace) nebo ruční zadání čísla; vybraný řádek jde
    vložit do scény tak, jak je, nebo nechat vyložit AI.
  - **Skrytá:** routa vrátí jen `runId` a velikost. Hráč zadá číslo (nebo 🎲). Server najde řádek, zapíše ho do
    skryté paměti scény a spustí běh `interpret` – AI napíše, co postavy vnímají, aniž prozradí víc. Hráč vidí
    vyprávění; vybraný řádek a tabulku jen po „Odkrýt“.
- **Generátory:** `table` (výstup: přesně N řádků; JSON, Zod, při jiném počtu `rejected`; ve skrytém režimu
  `secret: true`) a `interpret` (`parentRunId` = běh tabulky, vstup = hod).
- **Řádek vybírá server, ne AI** – hod je poctivý a ověřitelný.
- **Ve skrytém režimu hráč vidí jen vyprávění** (rozhodl Lukáš). Číslo ani text vybraného řádku se neukazují;
  dostane se k nim jen přes 🔒 „Odkrýt“. Volba „ukázat vybraný řádek hned“ se případně doplní později.

Upřesnění z implementace (fáze 4; modul `modules/random-table/`, podrobnosti v jeho `README.md`):
- **Tři routy místo jedné:** `table` (vyrobí tabulku), `roll` (hod) a `interpret` (výklad). Ve skrytém režimu
  dialog po hodu sám zavolá `interpret`, takže pro hráče je to jeden krok. Výklad jde zopakovat („Znovu vyložit“),
  aniž by se házelo znovu. Hod na skrytou tabulku je **jen jeden** (druhý routa odmítne); viditelná tabulka server
  nic neukládá a jeden hod hlídá jen dialog.
- **Viditelná tabulka se tvoří bez skryté paměti** (`options.memory: false`) – její řádky vidí hráč a nesmí nic
  vyzradit; běh proto není tajný. Skrytá tabulka paměť dostává (`secret: true`). Výklad dostává paměť vždy.
- **Výsledek skrytého hodu** je položka skryté paměti s titulkem „Náhodná tabulka: <otázka>“ (jen hráčova otázka,
  zkrácená na 60 znaků), obsahem „Na otázku … padlo na tabulce N možností číslo X: <řádek>“ a `data` s celou
  tabulkou; `runId` = běh tabulky. Do promptů tak jde jen padlý řádek, ne celá tabulka. Po „Odkrýt“ hráč vidí
  číslo a řádek; celou tabulku ukáže 🔍 tajného běhu tabulky (s potvrzením).
- **Výklad** dostane otázku, číslo a řádek i ve skrytém režimu (běh je tajný) s pokynem neprozradit víc, než
  postavy samy poznají. Nezmiňuje tabulku ani hod.
- **Parsování tabulky:** JSON pole řetězců (toleruje blok kódu a text okolo); záložně očíslovaný seznam. Číslování
  v řádcích se odstraní, prázdné řádky vynechají; jiný počet než N → `rejected`.
- **Generátor `interpret` nemá dialog**, takže se v nabídce ✨ nezobrazuje. Obě použití AI (`text`, `text-adult`)
  sdílí tabulka i výklad; bez nastavení se použije výchozí AI pro moduly (použití `narrator` / `narrator-adult`).
- **Nastavení modulu** = poslední volby dialogu (velikost, skrytá); formulář v okně Moduly modul nemá.
- `sceneMarkdown` a konec přepisu jsou zkopírované ze `scene-opening` (moduly se navzájem neimportují); při třetím
  výskytu je čas přesunout je do `module-sdk`.
- **Próza** (20. 12. 2026): AI dostane konec textu prózy (posledních ~5000 znaků od hranice odstavce, obrázky
  vynechané) a postavy scény bez dělení na hráčovy a ostatní (postava hráče označená podle `Character.player`).
  Výklad má úkol navázat jako další text prózy (styl, osoba, čas); „Vložit do scény“ ho přidá na konec dokumentu.
  Skrytá tabulka funguje i v próze, ale AI v próze (jádro) skrytou paměť nečte – výsledek zná jen výklad.
- **Tabulka do scény** (20. 12. 2026): viditelnou tabulku jde vložit do scény celou – markdown s otázkou a GFM
  tabulkou přes `insertIntoScene` (hraná scéna: replika vypravěče, próza: tabulka v dokumentu); padlý řádek tučně.
  Skrytou tabulku vložit nejde. Dialog ukazuje řádky jako tabulku.
- **Celá scéna** (20. 12. 2026): zaškrtávátko „Poslat AI celou scénu“ v dialogu pošle celý dosavadní text scény
  (přepis i prózu) bez ořezu, sekce se pak jmenuje „Dosavadní text scény (celý)“. Volba je ve vstupu běhu tabulky
  (`fullScene`, starší běhy bez pole = ne) a výklad ji od tabulky přebírá; dialog si ji pamatuje v nastavení modulu.

### 9.3 `narrator-turn` – „Tah vypravěče“
- **Co dělá:** hráč odehrál svůj tah („podívám se za roh“), teď je na tahu vypravěč: odpoví za svět a za postavy
  hrané AI. Vychází z přepisu scény, zadání kampaně, kontextu a **skryté paměti scény**. Scénu nezakládá (to dělá
  `scene-opening`) a tabulky nevyrábí.
- **Je to nástupce vestavěného vypravěče 🤖** (ten byl 9. 12. 2026 odstraněn), psaný znovu jako generátor – ne
  přestěhovaný kód (§11).
- **Režimy:** `play`.
- **UI:** dvě tlačítka ve slotu `scene.inputToolbar` – **„Tah vypravěče“** a **„Tah s pokynem“** (jednorázový
  pokyn hráče) – plus položka ve spouštěči ✨. Tah se **vloží rovnou do scény** (výjimka ze zásady „AI nezapisuje
  sama“, rozhodl Lukáš); repliky jde upravit a smazat jako jakékoli jiné. U replik napsaných tahem je ve slotu
  `scene.entryActions` tlačítko **🔁 Přegenerovat** (§9.3 níže). Dialog generátoru (`generators`) slouží jako
  nastavení a ruční spuštění.
- **Kdy jsou tlačítka vidět:** v každé hrané scéně, dokud je modul v kampani zapnutý; žádný vypínač po scénách
  (rozhodl Lukáš). Kampaň má vždy právě jednoho vypravěče, takže tah nic nastavovat nepotřebuje (dřívější hláška
  „Scéna nemá vypravěče“ zmizela s úklidem).
- **Enter v prázdném políčku** spustí „Tah vypravěče“ – přes `useEmptySubmitAction` (§8.4), stejně jako dřív
  u vestavěného vypravěče (rozhodl Lukáš).
- **Vstup z jádra:** postavy scény a kdo je hraje (`SceneMeta.characters`, `aiCharacters`), vypravěč kampaně jen
  jako mluvčí (jméno), přepis přes `formatTranscript` ořezaný na rozpočet, volitelně pravidla hry.
- **Výstup:** řádky `Jméno: text` → `parseSpeakerLines` → `insertIntoScene({ entries })`.
- **Stav:** id replik napsaných tahem (a běh, který napsal jejich aktuální text) drží modul v `ctx.data` u scény.
- **Nastavení modulu:** posílat pravidla hry (ano/ne), délka odpovědi, vlastní doplněk promptu.
- **AI:** použití `turn` + `turn-adult` (`aiUsageAdult`) – explicitní scény píše jiná AI.
- **Vyměnitelnost:** jiný modul se stejnou rolí (jiná tlačítka, jiný postup, dialogy navíc) se prostě zapne místo
  tohoto. Jádro žádnou „roli pokračování“ nezná a nic nevynucuje – zapnout oba najednou je hráčova volba.
- **Záměrně chybí oproti vestavěnému vypravěči (v1):** záznamy `kind: 'prompt'` ve scéně (pokyn je v záznamu běhu),
  režimy schvalování `inline` / `auto`, důvody odmítnutí. Doplní se, jen když budou při hraní chybět.

Upřesnění z implementace (fáze 5; modul `modules/narrator-turn/`, podrobnosti v jeho `README.md`):
- **Routy:** `turn` (vygeneruje tah a vrátí repliky; nic neukládá), `written` (klient repliky vložil přes
  `insertIntoScene` a hlásí jejich id), `regenerate` (nový text jedné repliky; do scény ho dá klient přes
  `updateSceneEntry`), `ai-characters` a `GET` stavu. `written` přijme jen úspěšný běh tahu téže scény a zapomene
  repliky, které už ve scéně nejsou; pamatuje si posledních 500.
- **Přegenerování** jde jen u repliky napsané tahem, napíše znovu **jen ji** a mluvčí zůstává. AI dostane scénu po
  tuto repliku (bez ní a bez všeho za ní), pokyn původního tahu, původní znění a pokyn hráče z dialogu (prázdný =
  „napiš ji jinak“). Z odpovědi se vezmou repliky toho mluvčího (žádná → celá odpověď). Běh má `parentRunId`
  předchozího běhu repliky.
- **Přepnutí scény během generování:** klient výsledek do scény nevloží (vkládá se vždy do aktuální) – zůstane jen
  v historii generování.
- **Zpráva pro AI** má strukturu převzatou od vestavěného vypravěče (jméno vypravěče, postavy hráče / hrané AI,
  scéna, přepis, pokyn hráče) plus bloky jádra (zadání kampaně a scény, kontext, paměť). Místo jde se svým stavem
  (`StoryLocation.state`). Přepis se ořezává od nejstarších na 8000 tokenů (konstanta – stejná jako výchozí `AI_TRANSCRIPT_TOKENS`;
  konfiguraci jádra modul nevidí).
- **Pravidla** (nastavení „posílat pravidla hry“) = vlastní kopie `rules-prompt.md` + pravidla kampaně; výchozí
  vypnuto. **Délka** (krátká / střední / delší, výchozí střední) určuje pokyn v úkolu i `maxTokens`.
- **Parsování:** `parseSpeakerLines` s `unknownSpeaker: 'narrator'`; aliasy vypravěče = název vypravěče kampaně
  a jiná jména vypravěče u replik scény (`previousNarratorNames`, kopie z jádra; pozůstatek více vypravěčů). Prázdný výsledek → `rejected`.
- **Jazyková korekce** vestavěného vypravěče modul nemá.
- `characterBlock` a sestavení scény jsou třetí kopií (jádro, `scene-opening`, `narrator-turn`) – kandidát na přesun
  do `module-sdk`.

### 9.4 První builder: `context-graph` – „Kontext z grafu“ (hotovo 10. 12. 2026)
Bez AI vypíše dějovou linku scény a její okolí v grafu entit: linku, nadřazené linky, entity ve vazbě s linkou, širší
okolí (hloubka 2, bez rozbalování hodně propojených uzlů), postavy a místo scény, shrnutí posledních scén linky
a tajemství zahrnutých entit (pak `secret: true`). Při malém rozpočtu ořezává od nejméně důležitého a hlásí to ve
`warnings`. Podrobnosti: `modules/context-graph/README.md`, `docs/ARCHITECTURE_ENTITY_GRAPH.md` §5.

### 9.5 Gamebook: `gamebook` (hotovo 24. 12. 2026)
Hra na pokračování ve scénách typu próza: generátory `turn` (text i varianty jedním voláním) a `choices` (jen varianty),
oba bez klientského dialogu – ovládají se z panelu pod textem (slot `scene.proseEnd`). Hod a jeho vyhodnocení dělá server,
AI dostane jen úspěch / neúspěch. Text se vkládá rovnou do scény. Modul je zároveň builder „Předchozí scény“: shrnutí
posledních scén v pořadí příběhu; scéna 🔞 jde do běžné scény jen jako neutrální shrnutí. Podrobnosti:
`modules/gamebook/README.md`, zadání `docs/TASK_MODULE_GAMEBOOK.md`.

### Zrušené buildery
**`context-notes` – „Kontext podle poznámkových listů“ (zrušeno 9. 12. 2026):** poznámkové listy nejsou součástí
grafu entit a do kontextu nejdou. Modul nikdy v kódu nebyl. Původní výhled (jen pro historii):

Vezme scény, které mají s aktuální scénou společný aspoň jeden připnutý poznámkový list (`SceneMeta.notes`) a jsou
před ní; pošle jejich **shrnutí** (`summary`), od nejnovější, dokud se vejdou do rozpočtu, v promptu chronologicky.
Scény bez shrnutí nebo se zastaralým shrnutím hlásí ve `warnings` (hráč je doplní ukončením scény 🏁).
Komprese při stovkách scén (výtah z výtahů) je věc tohoto nebo dalšího builderu – kontrakt ji neomezuje.

### 9.5 Další výhled
- **Typy scén se stylem psaní** (Lukáš, 7. 12. 2026): modul, kde má každý typ scény vlastní pokyny ke stylu (např.
  erotická scéna – expresivní, vulgární výrazy; běžná scéna – nic navíc). Nahrazuje dřívější prompty vypravěčů.
  **Kontrakt na to zatím nemá místo** – modul by potřeboval přispět blokem do každého běhu generování ve scéně,
  což neumí generátor ani builder. Až modul přijde, doplní se obecný rozšiřující bod (příspěvek modulu do zadání
  scény) postupem z `ARCHITECTURE_MODULES.md` §8.6. Do té doby: styl se píše do zadání scény (§5b) a scény 🔞
  mohou mít jinou AI.
- Generátor místností dungeonu (D&D 5.5, `requires: ['dnd-5-5']`), generátor NPC, přímé generování obrázků.

---

## 10. Co záměrně není

- **Kontext, zadání kampaně a skrytá paměť pro prózu, shrnutí a korekci** (AI jádra mimo generátory). Vestavěný
  vypravěč 🤖, kterého se to dřív týkalo také, byl odstraněn (§11).
- **„Role“ modulů vynucovaná jádrem** (právě jeden modul pro pokračování scény). Jediný výběr „jeden z více“ je builder.
- **Sledování AI požadavků jádra** – stopa se ukládá jen u běhů generování z modulů. (Rozhodl Lukáš.)
- **Builder per scéna / více builderů najednou.** Jeden na kampaň, platí hned.
- **Obecný dialog generátoru v jádru** (§1.3).
- **Dědění skryté paměti mezi scénami.**
- **Streaming odpovědí, structured output u providerů** – generátory parsují JSON z textu jako dnes shrnutí scén.

**Náhled kontextu** (dřív v tomto seznamu) je hotový (10. 12. 2026): `POST /api/games/:game/generation/context-preview`
s `{ sceneId, reveal? }` vrátí, co by účinný builder kampaně dodal generátoru ve scéně (`ContextPreview`: sekce,
zdroje, varování, tokeny a rozpočet `config.ai.contextTokens`). AI se nevolá a nic se neukládá; builder dostane
`consumer` `{ moduleId: 'core', generatorId: 'context-preview' }`. Tajný kontext vrátí sekce jen s `reveal: true`
(`hidden: true` jinak). V UI: 🧠 Nastavení AI → Kontext pro generátory → **🧭 Ukázat kontext pro tuto scénu**;
tajný kontext se ukáže po stejném varování jako tajný běh (`ContextPreviewModal`, sdílí `ContextView` se stopou běhu).

---

## 11. Budoucnost vestavěného AI vypravěče

**Provedeno 9. 12. 2026** (úklid, `docs/TASK_GRAPH_1_CLEANUP.md`, fáze 1–3): vestavěný vypravěč 🤖 a modul
`experimental-narrator` jsou z kódu pryč, kampaň má jediného vypravěče (jméno `GameSettings.narratorName`, entita
nese portrét), `SceneMeta.narrator` i `Narrator.aiPrompt` zmizely. Použití AI `narrator` zůstalo jako „Výchozí AI
pro moduly“. Text níže je původní rozhodnutí a plán – platí jako historie.

**Otázka (Lukáš):** nepřesunout vestavěného vypravěče 🤖 do modulu, aby šel vyměnit a dostal se k tajným věcem?

**Odpověď: ano, cílový stav je jádro bez vypravěče – ale ne stěhováním stávajícího kódu.**

Proč ne přestěhovat 1:1:
- Vestavěný vypravěč je vrostlý do jádra: `SuggestionService`, `ai/sceneAi.ts`, `ai/scenePrompt.ts`,
  `NarratorHooks` + `narratorPipeline`, `AiSceneModal`, `AiSuggestionPanel`, `AiInlineReview`, `AiPromptModal`,
  desítky míst ve `StoryEditor.tsx`, pole scény `ai`, `rulesInAi`, `aiReview`, záznamy `kind: 'prompt'`,
  události `suggestion.*`, `generateNarrator`, hlídače generování. Přestěhovat to znamená přenést do modulu i celou
  tuhle plochu kontraktu – a pak ji stejně zahodit, protože nová architektura (běh generování, skrytá paměť,
  zadání kampaně, `insertIntoScene`) dělá totéž jinak.
- Je to dnes jediná AI, se kterou se dá hrát. Velký přesun bez přidané hodnoty je riziko bez zisku.

Postup („škrtič“ – nové vedle starého, pak staré pryč):
1. Postavit `narrator-turn` (§9.3) na nové architektuře. Vestavěný vypravěč zůstává netknutý; ve scéně jde použít
   kterýkoli z nich.
2. Lukáš s modulem hraje. Co z vestavěného vypravěče chybí, doplní se do modulu.
3. Až Lukáš řekne, že modul stačí → **samostatné zadání „odstranění vestavěného vypravěče“**:
   - z jádra pryč vše vyjmenované výše; pole scény migrací `fields` (`kinds.ts`, zvýšení verze);
   - `NarratorHooks`, `useNarratorGuard`, `generateNarrator`, události `suggestion.*`, `aiSuggestion` / `aiBusy`
     ve snímku kampaně a sloty `scene.aiSettings` zmizí z SDK;
   - modul `experimental-narrator` na těchto hoocích stojí → **smaže se s nimi** (Lukáš ho nepoužívá);
   - entita `Narrator` zůstane jako mluvčí (jméno, portrét), její `aiPrompt` se zruší;
   - **více vypravěčů se ruší úplně** (rozhodl Lukáš 7. 12. 2026): kampaň má jediného vypravěče (jméno =
     `GameSettings.narratorName`, portrét), zmizí výběr a správa vypravěčů (`NarratorPickerModal`, `NarratorModal`)
     i `SceneMeta.narrator`. Je to změna datového modelu jádra s migrací – **před zadáním rozhodnout s Lukášem**,
     co se stávajícími kampaněmi, které mají vypravěčů víc (repliky sloučit pod jednoho; čí portrét zůstane);
   - `SceneMeta.aiPrompt` (zadání scény, §5b) **zůstává**;
   - `SceneMeta.aiCharacters` zůstává (kdo koho hraje je fakt scény); nastavuje se v dialogu postav / scény.
   - použití AI `narrator` v `AiUsageSchema` zůstane jako výchozí (fallback) pro moduly.

Do odstranění platilo: vestavěný vypravěč se **nerozšiřuje** (žádná skrytá paměť, žádný builder, žádné nové funkce).
Body 1–3 jsou splněné; zadání bodu 3 bylo `docs/TASK_GRAPH_1_CLEANUP.md` (více vypravěčů: vítěz = vypravěč s nejvíce
replikami, jeho portrét zůstal).
