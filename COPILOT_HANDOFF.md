# Kontext pro Copilota (Claude Fable 5.1) – projekt Solo RPG

Tento text je předávací zpráva „od tebe pro tebe“. Napsal ji Claude Fable 5.1 v předchozí session
(otevřené nad `solo-rpg-fe`), aby nová session nad monorepem `c:\development\solo-rpg` věděla, co se udělalo,
proč, a co je v plánu dál. Přečti si ho celý, než začneš cokoli měnit. Uživatel je Lukáš (@lukas2035),
komunikuje **česky**, je fullstack (React i Java/Spring Boot na stejné úrovni).

> **⚠️ 6. 10. 2026 – přestavba (v2) běží.** Tento soubor popisuje **stav v1** (Obsidian vault jako úložiště).
> Rozhodnutí o nové architektuře (Postgres v Dockeru, generické entity + JSONB, assety na FS, dvouvrstvá AI Director/Narrative,
> pořadí prací) jsou v **`docs/ARCHITECTURE_V2.md`** – přečti ho jako první; kde si odporují, platí v2.
> **Krok 1 je hotový:** úložištěm je Postgres (`solo-rpg-be/src/storage/PostgresProvider.ts`), Obsidian vault je jen cíl
> exportu/záloh a zdroj importu (`VaultImporter`, `ObsidianExporter`). Sekce §3 „Layout vaultu“ níže platí pro formát exportu.
> Sekce §2 („neotevírat znovu“) stále platí pro FE/BE stack, ale **ne** pro Obsidian jako core úložiště.

> **5. 12. 2026 – moduly (fáze 0–4 zadání hotové).** Rozšíření aplikace jdou přes zapínatelné moduly per kampaň
> a pokročilý AI vypravěč (Režie/Director, puls, kontext kampaně) je přestěhovaný z jádra do modulu
> `modules/experimental-narrator/` (viz jeho README). Popisy Directoru, pulsu, `aiMode`, `rulesSystem`/`pulseOverride`,
> `contextBuilder` a kontextových scén níže jsou **historické** – v jádru už nejsou (scene schema v12, migrace DB 0015).
> Architektura: **`docs/ARCHITECTURE_MODULES.md`**, zadání implementace: **`docs/TASK_MODULES_PHASE1.md`**.
> **Pravidlo pro každý budoucí modul:** kód modulu se nikdy nevkládá do souborů jádra. Chybí‑li v jádru místo (slot)
> nebo hook, nejdřív se obecně doplní do jádra a katalogu, teprve pak ho modul použije (`ARCHITECTURE_MODULES.md` §8.6).
> `docs/ARCHITECTURE_V2.md` je k témuž dni přepsaná: plán „AI vede kampaň“ (Director v jádru, extrakce stavu) je zrušen.

> **9. 12. 2026 – úklid před grafem entit (`docs/TASK_GRAPH_1_CLEANUP.md`) je hotový.** Z aplikace zmizely: vestavěný
> AI vypravěč 🤖 (návrh → přijetí, `SuggestionService`, `scene-prompt.md`, pole scény `ai`/`rulesInAi`/`aiReview`,
> záznamy `kind: 'prompt'`), modul `experimental-narrator` (Director, puls, kontext kampaně), **více vypravěčů**
> (kampaň má jediného: jméno = `narratorName`, entita nese portrét; `SceneMeta.narrator` a `Narrator.aiPrompt` zrušeny)
> a entity **nitě, frakce, questy a lore** (i návrhy questů po shrnutí scény). Místo má už jen název, nadřazené místo,
> obrázek a stav (`state`). Tah vypravěče dělá modul `narrator-turn`; použití AI `narrator` = „Výchozí AI pro moduly“.
> Popisy těchto částí níže (§3 Vypravěči, Dějové nitě, Frakce, Questy, AI vypravěč, Director, layout vaultu…) jsou
> **historické**. Další práce: graf entit – `docs/ARCHITECTURE_ENTITY_GRAPH.md`, `docs/TASK_GRAPH_2_CORE.md`.

---

## 1. Vize projektu (co Lukáš chce)

- Aplikace **Solo RPG** = správce sólového hraní RPG. Dnes: editor příběhu (scény, repliky postav a vypravěče/narratora,
  portréty, pozadí). Do budoucna: NPC, questy, lokace atd. **Terminologie:** používat „narrator / vypravěč“, nikdy „DM“
  (aplikace není vázaná na D&D – funguje s VtM, Fate…).
- **Teď:** vše běží **lokálně na localhostu** a ukládá se do složky, kterou umí otevřít **Obsidian** jako vault
  (Markdown + YAML frontmatter + obrázky). Lukáš chce soubory ručně editovat v Obsidianu a appka to musí přežít
  (zachovat jeho poznámky/frontmatter klíče, načíst ručně dopsané repliky).
- **AI vypravěč přes OpenRouter – první verze HOTOVÁ** (viz §3 „AI vypravěč“). Další plán: SSE streaming odpovědi,
  přepínání modelů (`ModelRouter`, běžný model vs. Mistral Large pro explicitní 18+ scény; flag mature na úrovni hry/uživatele,
  defaultně vypnuto, uživatelský přepínač režimu scény, ne regex klasifikace), strukturované návrhy změn nití/questů.
- **Ještě později (možná):** cloud, více uživatelů, monetizace. Proto: doménový model nezávislý na úložišti,
  `StorageProvider` interface → dnes `ObsidianVaultProvider`, později Postgres/S3.

## 2. Architektonická rozhodnutí (už odsouhlasená, neotevírat znovu)

- **Nepřecházet na Next.js.** FE zůstává Vite + React 19 SPA. Důvod: zápis na disk vyžaduje dlouhoběžící
  Node server, žádné SEO, cloud později = klasický BE.
- **BE = Node + TypeScript (Fastify 5, tsx), ne Spring Boot.** Zvažováno, Lukáš souhlasil s Node kvůli sdíleným
  typům s FE (`packages/shared` + Zod), snadnému SSE streamingu z LLM, Markdown ekosystému a levnějšímu hostingu.
- Monorepo přes **npm workspaces**, root `c:\development\solo-rpg`. Git repozitář, remote
  `origin` = https://github.com/lukas2035/solo-rpg (větev `main`); push funguje přes Git Credential Manager.
- Windows prostředí, PowerShell 5 – používat `npm.cmd`, ne `&&`.

## 3. Aktuální stav – co je HOTOVÉ a otestované

```
solo-rpg/
├── package.json            npm workspaces; scripts: dev (concurrently BE+FE), dev:be, dev:fe, build, lint
├── .gitignore, README.md
├── packages/shared/        @solo-rpg/shared – TS typy + zod schémata (src/index.ts):
│                           ImageRef, Character, Narrator, GameSetup, GameMeta, GameDetail, SceneMeta, StoryEntry,
│                           StoryThread (+ ThreadType/Status/Horizon/Certainty/Clock, ThreadInput, OPEN_THREAD_STATUSES),
│                           Faction (+ FactionType/Status/Stance, FactionRelation, FactionInput),
│                           AssetKind/AssetResponse, isValidGameName, INVALID_GAME_NAME_CHARS, isRemoteImage
├── solo-rpg-be/            Fastify 5 + TS; .env: VAULT_PATH=../vault (výchozí, FE ho může přepnout), PORT=3001
│   └── src/
│       ├── server.ts, config.ts
│       ├── routes/games.ts, routes/vault.ts (GET/PUT /api/vault, nativní dialogy, /vault/* statické soubory z aktuálního vaultu)
│       ├── system/dialogs.ts (Windows dialogy výběr složky / Uložit jako přes powershell.exe -STA + WinForms; jinde 501)
│       └── vault/StorageProvider.ts (interface + NotFound/Conflict/ValidationError)
│                 VaultManager.ts (aktuální složka s hrami → provider + watcher; `use(path)` přepne, hook čte `x-vault-path` / `?vault=`)
│                 backup.ts (zip celé složky hry přes `archiver`, zápis do .tmp + rename)
│                 ObsidianVaultProvider.ts (fs + gray-matter; CRUD postav, migrace npcs/ → characters/)
│                 sceneMarkdown.ts (parseEntries / serializeEntries / renameSpeaker)
│                 sessionsMarkdown.ts (parseSessions / serializeSessions – herní sezení v `sessions.md`)
│                 GameWatcher.ts (fs.watch recursive na složku otevřené hry → SSE `change` události)
│                 fsUtils.ts (assertInside, writeFileAtomic, safeFileName…)
├── solo-rpg-fe/            Vite + React 19 + react-router + Tailwind, lint = oxlint
│   └── src/
│       ├── pages/Home.tsx (seznam her přes API, „Zálohovat hru“, zápatí s aktuální složkou her + „Změnit složku“)
│       ├── pages/StoryEditor.tsx (přepnuto na API, scény, autosave nastavení s debounce)
│       ├── components/ VaultGate (při startu: bez uložené cesty zobrazí VaultSetup, jinak PUT /api/vault a teprve pak app),
│       │               VaultSetup (pole cesty + 📂 nativní výběr + „Vytvořit složku a použít“ když neexistuje),
│       │               CharacterBar, CharacterModal, SceneBar, SceneModal, ImageDropField (sdílené pole obrázku),
│       │               NarratorPickerModal (výběr aktuálního vypravěče), NarratorModal (formulář vypravěče),
│       │               SidePanel (aside se záložkami Nitě | Frakce), ThreadsPanel + ThreadModal (dějové nitě),
│       │               FactionsPanel + FactionModal (frakce), ChipGroup (chipy pro výčty), EntityChecklist (checklist entit),
│       │               InputArea, PortraitModal, FloatingPortrait (plovoucí okno portrétu), StoryPanel, SessionModal (stopky + hodnocení + historie sezení)
│       ├── hooks/ useSessionTimer.ts (rozepsané sezení – historie stopek, hodnocení, popis; ukládá se na BE per hra)
│       └── utils/ api.ts (API klient, ApiError; každý request nese `x-vault-path`), vaultPath.ts (cesta k hrám v localStorage `solo-rpg:vault-path` + useVaultPath),
│                  forms.ts (selectAll, inputClass), threads.ts / factions.ts (české popisky/barvy výčtů),
│                  exportGame.ts (buildGameMarkdown – celá hra do jednoho textového .md bez obrázků; toPlainMarkdown ruší obrázky
│                  a wikilinky; downloadTextFile přes Blob; volá se z CharacterBar 📤 → ExportGameModal → StoryEditor.handleExportGame, který
│                  si čerstvě stáhne getGame + getSceneEntries všech scén; defaultExportNotes = výchozí výběr poznámkových listů
│                  (připnuté k exportovaným scénám / všechny), v ExportGameModal lze tlačítkem 📝 ručně přidat další → `extraNoteIds`)
│                  (bývalý import z IndexedDB – legacyBrowserStorage/importLegacyGames – byl odstraněn, data jsou jen ve vaultu)
└── vault/                  výchozí VAULT_PATH (gitignored jako `/vault/` – POZOR, ne `vault/`, to by ignorovalo i src/vault) – otevřít v Obsidianu „Open folder as vault“
```

### Layout vaultu (na hru)
(Stav v1. Po úklidu 9. 12. 2026 export nepíše `threads/`, `factions/`, `quests/`, `lore/`; `narrators/` má jediný
soubor, místa jen `id`, `title`, `parentLocation`, `image` a tělo = stav. Aktuální přehled je v `README.md`.)
```
vault/<Název hry>/
  game.md                 frontmatter: name, createdAt, updatedAt, background, narrator (legacy wikilink `[[Jméno]]` | null – jen fallback pro scény
                          bez klíče `narrator`; UI ho už nemění, vypravěč je per scéna);
                          tělo = volné poznámky hráče + volitelně `<!-- rules -->` + popis pravidel pod příběhem
                          (`GameSettings.rules`; `splitGameBody`/`joinGameBody`, saveSetup poznámky zachová). UI: `RulesModal` přes 🎲 v CharacterBar,
                          StoryEditor.handleRulesSave ukládá hned (ne debounce) a synchronizuje `lastSavedSetupRef`.
                          frontmatter `preferences` = předvolby kampaně (`CampaignPreferences`: interactiveTextWidth, autoBackground,
                          interactiveAutoBackground, interactiveAutoProseImage, interactiveProseImageIcons, newSceneAdult; zapisují se jen hodnoty odlišné od výchozích,
                          neplatné/chybějící → výchozí přes `campaignPreferencesFrom`; Postgres `games.preferences` jsonb). Přehled všeho, co se ukládá
                          pro kampaň, je v dialogu ⚙️ `CampaignSettingsModal` (CharacterBar) – edituje předvolby, název vypravěče a korekci pulsu,
                          pravidla/AI otevírá v jejich dialozích, písma a pozadí hry jen ukazuje; `newSceneAdult` předvyplní 🔞 v `SceneModal`.
                          (staré klíče `rulesInAi` a `brightBackground` v game.md jsou legacy – slouží jen jako fallback pro scény bez vlastního
                          `rulesInAi` / `darkBackground` (`brightBackground: false` → `darkBackground: true`), saveSetup je maže)
  characters/<Celé jméno>.md  frontmatter: id, name (celé), firstName, lastName, nickname, portrait, order;
                          tělo = markdown poznámky (editovatelné v modalu i v Obsidianu). PC i NPC bez rozlišení.
                          (stará složka npcs/ se při prvním čtení automaticky přejmenuje, `name` se rozdělí na jméno/příjmení)
  narrators/<Jméno>.md    frontmatter: id, name, portrait, order; tělo = markdown popis (description), za značkou `<!-- ai-prompt -->`
                          doplňkový AI prompt vypravěče (aiPrompt; značka chybí, když je prázdný). Vypravěč = narrator,
                          napojený na AI (OpenRouter). Nová hra nemá žádného; starý `dm{name,portrait}` v game.md
                          se při getGame automaticky migruje (soubor + přesun `_dm.*` → portraits/narrators/, výchozí „DM“ bez portrétu se zahodí).
  portraits/<Celé jméno>.png   portréty postav; portraits/narrators/<Jméno>.ext vypravěči (`narrator`); portraits/factions/<Název>.ext emblémy (`faction`)
  threads/<Název>.md      frontmatter: id (thread-<ts>, stabilní i při přejmenování), title, type, status, horizon, certainty,
                          revealCondition (string|null), clock ({current,max}|null), characters (wikilinky), scene (wikilink|null),
                          factions (wikilinky), createdAt, updatedAt; tělo = markdown popis (description). Výčty = malé anglické klíče, UI česky.
  factions/<Název>.md     frontmatter: id (faction-<ts>), title, type, status, stance, leader (wikilink|null), parentFaction (wikilink|null),
                          goals (string[]), characters (wikilinky), relations ([{faction: wikilink, stance, note}]), emblem, createdAt, updatedAt;
                          tělo = veřejný popis, za značkou `<!-- secrets -->` tajemství (značka chybí, když jsou prázdná).
  quests/<Název>.md       frontmatter: id (quest-<ts>), title, type, status, questGiver (wikilink|null), parentQuest (wikilink|null),
                          objectives ([{id, title, status, optional?}] – `optional` jen když true), rewards (string[]),
                          characters/threads/factions (wikilinky), createdAt, updatedAt;
                          tělo = popis, pak `<!-- outcome -->` výsledek, pak `<!-- notes -->` poznámky (značky chybí, když prázdné).
  backgrounds/<soubor>    obrázky scén jako backgrounds/<Název scény>.ext (+ případné staré pozadí hry `background` v game.md;
                          v UI se už nenastavuje ani nemaže, slouží jen jako fallback pro scény bez obrázku)
  scenes/001 - Název.md   frontmatter: id, title, order, image, characters (wikilinky `[[Celé jméno]]` postav ve scéně), location,
                          narrator (wikilink `[[Jméno]]` vypravěče scény | null = bez vypravěče; klíč chybí → legacy `game.md narrator`;
                          dědí se do nové scény; neznámé jméno → 404; Postgres = link kind `narrator`),
                          ai (bool – AI vypravěč zapnutý), aiMode (historické, při čtení se ignoruje), rulesInAi (bool – posílat AI
                          kostky/pravidla; chybí → legacy `game.md rulesInAi`), darkBackground (bool – ztmavený obrázek pozadí při přehrávání scény;
                          zapisuje se jen `true`, chybí → legacy `game.md brightBackground === false`; dědí se do nové scény; checkbox 🌙 v `InputArea`,
                          `StoryEditor.handleDarkBackgroundChange` = optimistický PATCH scény), adult (bool – scéna obsahuje obsah pro dospělé / explicitní erotiku;
                          zapisuje se jen `true`, nedědí se; checkbox 🔞 v `SceneModal`, v seznamech scén značka 🔞 přes `utils/scenes.sceneBadges`; scene schema v11),
                          aiCharacters (wikilinky postav hraných AI), aiPrompt (volitelný doplňující popis
                          situace jen pro AI; null když prázdný, nedědí se do nové scény), aiReview (`panel` | `inline` | `auto` – způsob schvalování textů
                          od AI; zapisuje se jen jiná hodnota než `panel`, dědí se do nové scény), createdAt, updatedAt
                          tělo: markdown popis scény, pak značka `<!-- entries -->`, pak záznamy
                          záznamy: <!-- entry id="..." ts="..." --> + **[[Celé jméno|nickname]]**: text  |  **[[Jméno vypravěče|jméno vypravěče kampaně]]**:\n víceřádkový text
                          volitelné atributy markeru: `ai="1"` (text vygenerovala AI), `prompt="<id>"` (id promptu hráče, podle kterého AI psala),
                          `kind="prompt"` = jednorázový pokyn hráče pro AI (bez mluvčího, hlavička `**Prompt AI**:`; do AI přepisu ani exportu nejde),
                          `kind="background"` = změna obrázku na pozadí hrané scény (`StoryEntry.kind = 'background'`, `text` = ImageRef; hlavička `**Pozadí**:`;
                          Postgres `scene_entries.speaker_kind = 'background'`; bez mluvčího, do AI přepisu ani exportu nejde; počítá se do použití obrázku
                          v knihovně – nahrazení obrázku odkaz přepíše, smazání obrázku záznam smaže). FE: tlačítko 🎞️ v `InputArea` vloží záznam na konec scény,
                          `StoryPanel` podle scrollování hlásí platnou změnu (`onActiveBackgroundChange` = poslední záznam `background` s horním okrajem nad
                          spodním okrajem viditelné části) a `StoryEditor.displayBackground` ji použije místo obrázku scény – jen když je zapnutá předvolba
                          kampaně `autoBackground` (mimo interaktivní pohled) / `interactiveAutoBackground` (v něm); vypnuto = `StoryPanel`
                          `onBackgroundImageClick` přepne pozadí klikem na náhled změny pozadí (klik na zobrazený vrátí obrázek scény; `shownBackgroundId`
                          zvýrazní zobrazený), zapnuto = klik otevře obrázek na celou obrazovku.
                          Prohlížení obrázků: `ZoomableImage` (zvětšení kolečkem kolem kurzoru 100–800 %, posun tažením a klávesami ↑ ↓, procenta v rohu podle
                          `UI_SHOW_ZOOM_PERCENT` přes `utils/uiConfig.useUiConfig`) používá interaktivní pohled (`InteractiveBackdrop`, dvojklik = 100 %)
                          i každé zobrazení přes celou obrazovku (`PortraitModal`: klik bez tažení nebo Esc zavře).
                          Interaktivní pohled (📺) funguje u hrané scény i prózy: obrázek vlevo, text ve sloupci vpravo; šířka sloupce s textem v px
                          (`CampaignPreferences.interactiveTextWidth`, výchozí 420, 240–4000, v užším okně se zúží tak, aby obrázku zůstalo ≥ 160 px –
                          `utils/interactiveView`) se mění tažením předělu v `InteractiveBackdrop` (dvojklik = výchozí) i v ⚙️ nastavení kampaně a ukládá
                          se s nastavením kampaně (autosave). Hraná scéna ukazuje vlevo pozadí; próza obrázek z textu – s předvolbou
                          `interactiveAutoProseImage` ten, ke kterému čtenář doscrolloval (`ProseEditor.onVisibleImageChange`: poslední obrázek s horním
                          okrajem nad 60 % výšky stránky, jinak první), vždy i ten, na který autor klikl; s předvolbou `interactiveProseImageIcons`
                          (přepíná i tlačítko ▪️ v liště prózy v interaktivním pohledu) jsou obrázky v textu jen malé poloprůhledné ikonky 72 px u okraje
                          (`ProseEditor.imageIcons` → `ProseImageContext.icons`; ikonka obrázku zobrazeného vlevo – `shownImage` – má rámeček)
                          Fotopříběh (📸, próza s `photoStory`): v interaktivním pohledu (zapíná ho hráč) obrázek vlevo obalí
                          `SceneGallery` (`InteractiveBackdrop.frame`) – šipky, klávesy ← → mimo psaní, pás náhledů (přidání souborů tažením /
                          Ctrl+V / výběrem / z knihovny, řazení tažením, odebrání), ovládání se po 2,5 s bez pohybu myši schová. Obrázek z textu
                          se ukáže jen klikem, automatika podle scrollování je vypnutá. Změny galerie ukládá fronta `changeGallery`
                          V běžném zobrazení ukazuje galerii `SceneGalleryColumn` ve sloupci vpravo od textu (`ProseEditor.aside`, při posouvání textu
                          stojí); klik otevře `PortraitModal` s listováním (`onStep`). Společná logika úprav je v `hooks/useGalleryEditor`
                          (`ProseEditor` props `interactive` + `onImageClick`, bez obrázku je plocha prázdná s nápovědou) – lišta nad obrázkem v textu
                          (obtékání, nahrazení, smazání) se v tomto pohledu nezobrazuje; pohled se u prózy ukončuje tlačítkem 📺 v liště editoru
                          (soubor bez značky = starý formát, celé tělo jsou záznamy; `**DM**:`/`**Vypravěč**:` = vypravěč bez souboru)
```
Parser scén dělí i ručně dopsané záznamy bez markeru podle řádků `**Jméno**:` – wikilink `[[..]]` vždy,
plain jméno jen pokud je to známý mluvčí (celé jméno, nickname, jméno vypravěče), aby `**Důležité**:` v odstavci vypravěče nebyl nový mluvčí.
Víceřádkový text → `markdown: true`. `StoryEntry.characterName` = celé jméno; alias v odkazu je nickname.
`StoryEntry.narratorName` = jméno vypravěče u záznamů vypravěče (null = starý zápis bez souboru). Wikilink, který je zároveň
postavou i vypravěčem, se bere jako postava.
Přejmenování postavy / změna nicku na BE přepíše hlavičky mluvčího ve všech scénách a přejmenuje portrét; stejně přejmenování
vypravěče (+ přepíše `narrator` ve frontmatteru scén). Smazání vypravěče ho odebere ze všech scén (`narrator: null`).
Nová hra **nemá** automatickou „Scéna 1“ – FE při hře bez scén otevře povinný `SceneModal`.

### Postavy (FE)
- „+“ v pásu i klik na postavu otevře `CharacterModal`: Jméno, Příjmení, Nickname (sleduje křestní jméno, dokud ho
  uživatel nepřepíše), portrét (klik/drop/URL), markdown poznámky. Fokus/Tab označí celý text. Enter odešle, Esc zavře.
- Submit: `POST/PUT /characters` (409 při duplicitním celém jménu → hláška v dialogu) → `storeImage(kind portrait, celé jméno)`
  → `PUT` s cestou portrétu. Postavy se **neukládají přes setup autosave** (ten jen pozadí + pravidla).
- Mluvčí dopsaný v Obsidianu bez souboru postavy = dočasná postava (`id: tmp-…`); klik na ni otevře dialog a vytvoří soubor.
- V UI (pás, taby, repliky) se zobrazuje nickname.

### Vypravěči (FE) – historické, od 9. 12. 2026 jediný vypravěč kampaně
- **Jeden vypravěč kampaně, jedno jméno** (`GameSettings.narratorName`; Postgres `games.narrator_name`, vault `game.md narratorName`;
  prázdné = „Vypravěč“, helper `campaignNarratorName` ve shared). První políčko v `NarratorPickerModal`, ukládá se setup autosavem.
  Pod tímto jménem jde vypravěč **všude ven**: AI prompt + přepis (`scenePrompt.ts`), shrnutí scény, 📋 kopie, textový export
  (`exportGame.ts`), Obsidian (`**[[Styl|DM]]**:` – alias wikilinku; `saveSetup` vaultu při změně jména přepíše hlavičky scén přes
  `renameNarratorAlias`), próza (Alt+0 vloží `DM: `). `Narrator` = jen **styl** (portrét, popis, AI prompt); `StoryEntry.narratorName`
  dál drží jméno stylu. Ve hrané scéně (StoryPanel, tab v InputArea, návrh AI, dialog 🤖) se zobrazuje `narratorDisplayName` =
  „jméno kampaně + jméno stylu“ (`DM Seduction`) + portrét stylu; styl, jehož jméno jménem kampaně už začíná, se nezdvojuje
  (`DM`, `DM seduction` – rozhodnutí Lukáše, data se nepřejmenovávají). Parser AI odpovědi / importu bere jméno kampaně jako
  alias aktuálního vypravěče.
- 🎭 v pásu otevře `NarratorPickerModal`: seznam vypravěčů hry (portrét, jméno, první řádek popisu), klik = vybrat
  vypravěče **aktuální scény** (`SceneMeta.narrator`, `StoryEditor.setSceneNarrator` = optimistický PATCH scény; nová scéna
  dědí z předchozí), ✏️ = upravit, „+ Nový vypravěč“ → `NarratorModal` (jméno, markdown
  popis, portrét). Submit: `POST/PUT /narrators` (409 duplicitní jméno) → `storeImage(kind narrator, jméno)` → `PUT` s cestou.
- Dokud hra nemá vypravěče: v `InputArea` je místo tabu vypravěče tlačítko **„Zadat vypravěče“** (otevře `NarratorModal`),
  výběr vypravěče (klik, Ctrl/Alt+0, Tab) není možný, výchozí výběr padne na první postavu; první vytvořený vypravěč se
  rovnou stane vypravěčem aktuální scény. Záznam vypravěče nese `narrator` (portrét + jméno v `StoryPanel`); bez souboru → placeholder „Vypravěč“.
- **🗑️ Hromadně mazat** (hraná scéna, `InputArea` vlevo nahoře): `useBulkEntryDelete` + `BulkDeletePanel` – výběr textů
  klikem, „od textu dál“, smazání po potvrzení. Nahrávky smazaných replik uklidí hook modulů `onEntriesDeleted`.
- `StoryPanel`: klik do textu = inline editace (`onEntryEdit`), pravý klik = smazání, **klik na jméno nad textem = změna
  mluvčího** (`speakerOptions` = postavy aktuální scény + vypravěči hry, `onEntrySpeakerChange` → `handleEntrySpeakerChange`
  přepíše `character`/`narrator` záznamu a uloží scénu). Select má hodnoty `c:<id>` / `n:<id>`; aktuální mluvčí mimo nabídku
  (dočasná postava) se přidá jako první možnost.
- `public/dm.png` byl odstraněn – žádný výchozí portrét vypravěče.

### Scény (FE)
- `SceneBar`: select scén, „+“ (nová) a ✏️ (úprava aktuální) → `SceneModal`: název, pozice v příběhu, markdown popis, obrázek scény.
- **Pozice scény**: `SceneInput.order` (1 = první). `createScene` bez `order` = na konec, jinak vloží na pozici (postavy/AI
  nastavení dědí ze scény, za kterou se vkládá); `updateScene` s `order` scénu přesune, bez něj pozici nemění. BE pak
  `renumberScenes` srovná všechny scény na souvislou řadu 1..n (přepíše `order` + přejmenuje soubory `001 - `, jen kde se
  něco mění); totéž po `deleteScene`. FE po create/update/delete znovu načte `GET /scenes`.
- Obrázek scény se ukládá jako `backgrounds/<Název scény>.ext` (AssetKind `scene`, `ownerName` = název) a při aktivní
  scéně má přednost před pozadím hry. Přejmenování scény přejmenuje soubor i obrázek; smazání scény smaže i obrázek.
- Submit: `POST /scenes` nebo `PATCH /scenes/:id` (409 při duplicitním názvu) → `storeImage` → `PATCH` s cestou.
  `image: undefined` = beze změny, `null` = odebrat (stejný vzor jako u postav).
- Hra bez scén → dialog s `required` (bez Zrušit, Esc nezavře). Smazat lze i poslední scénu → znovu povinný dialog.
- **Postavy scény**: každá scéna má `characters` (celá jména). V pásu a v InputArea jsou jen postavy aktuální scény
  (+ dočasní `tmp-` mluvčí, kteří v ní mluví). Checklist v `SceneModal` vybírá z postav hry; nová scéna předvyplní
  postavy poslední scény (BE to dělá i bez `characters` v POST), první scéna všechny postavy hry. „+“ v pásu (malé
  tlačítko) vytvoří postavu a přidá ji do aktuální scény (`PATCH /scenes/:id {title, characters}`). Tlačítko
  „Nová postava“ v `SceneModal` otevře vnořený `CharacterModal` (`onCreateCharacter`) a novou postavu zaškrtne.
  BE při rename/delete postavy
  přepíše seznamy ve scénách; soubor scény bez klíče `characters` = všechny postavy hry (zpětná kompatibilita).
- Sdílené: `ImageDropField` (klik/drop/URL), `utils/forms.ts` (`selectAll`, `inputClass`).

### Dějové nitě / Threads (FE + BE) – odstraněno 9. 12. 2026
- Zadání přišlo od ChatGPT; **odchylky odsouhlasené s Lukášem**: vazby jsou wikilinky podle názvu (ne `char_marek` ID),
  žádná generická `links:{locations,quests,factions}` struktura ani `entityType` (YAGNI – přidá se až s entitami),
  složka malým `threads/`, jediné markdown tělo místo `## Description`/`## Notes` sekcí, výčty jako stabilní lowercase
  klíče s českými popisky (`utils/threads.ts`), navíc volitelná vazba `scene` (kde nit vznikla, default = aktuální scéna).
- Typy: complication/threat/mystery/opportunity/obligation/relationship (povinné, bez defaultu). Stavy: latent/active/
  escalated (= otevřené, `OPEN_THREAD_STATUSES`) + resolved/expired. Horizont immediate/short-term/long-term.
  Jistota confirmed/unresolved (+ `revealCondition` – jen text, nic automatického). Hodiny volitelné, ručně (max 1–24).
- BE `ObsidianVaultProvider`: `listThreads/createThread/updateThread/deleteThread`, 409 na duplicitní název (case-insensitive),
  přejmenování = rename souboru se stejným id; `normalizeSceneCharacters` filtruje neznámé postavy, `normalizeThreadScene`
  neznámou scénu → null. Hooky `renameCharacterInThreads` (updateCharacter/deleteCharacter) a `renameSceneInThreads`
  (updateScene/deleteScene). `GameDetail.threads` se vrací v `getGame`; `createGame` zakládá `threads/`.
- FE: 🧵 v pásu (odznak = počet otevřených) přepíná `ThreadsPanel` (aside vpravo od příběhu): hledání, filtry typ/stav/
  horizont/jistota, výchozí jen otevřené, „Vyřešené a vyhaslé (n)“ sbalené; v řádku select stavu a ± hodin
  (`patchThread` posílá celou nit). Klik na název / „+ Nová“ → `ThreadModal` (chipy pro výčty, hodiny s klikatelnými
  tečkami, checklist postav, select scény, markdown popis, Smazat s confirm, 409 hláška). `StoryEditor` drží `threads`
  stav, propisuje rename/delete postav a scén i lokálně.

### Frakce / Factions (FE + BE) – odstraněno 9. 12. 2026
- Zadání opět od ChatGPT (počítalo s neexistujícími Quests, `EntityLinks`, ID vazbami a backlink systémem); **odchylky
  odsouhlasené s Lukášem**: wikilinky podle názvu, žádné Quests/Locations (`headquartersLocationId` se přidá až s lokacemi),
  9 typů místo 12 (political/military/religious/criminal/commercial/clan/secret/supernatural/other), **jeden výčet
  `FactionStance`** pro postoj k družině i pro vztahy mezi frakcemi (allied/friendly/neutral/tense/hostile/unknown),
  vztah bez vlastního `id` (klíč = cílová frakce), `goals` jen ve frontmatteru (žádná duplicitní `## Goals` sekce),
  žádné `links.factions` vedle `relations`, tajemství za značkou `<!-- secrets -->` (analogie `<!-- entries -->`),
  směr vazby nit → frakce (`StoryThread.factions`), nitě frakce se dopočítávají. Emblém = `ImageRef` (AssetKind `faction`).
- **Jeden vztah = jeden záznam:** `relations` jsou uložené jen u zdrojové frakce; FE druhé straně zobrazí „příchozí“
  vztahy jen pro čtení s odkazem na zdroj (`factionIncomingRelations` v `StoryEditor`). Podfrakce = computed z `parentFaction`.
- BE `ObsidianVaultProvider`: `listFactions/createFaction/updateFaction/deleteFaction`; `resolveParentFaction` → 400 na
  sebe/cyklus; `normalizeFactionRelations` (jen existující cizí frakce, dedup, kanonický pravopis); neznámé hodnoty výčtů
  ze souboru → other/active/unknown. Hooky: `renameCharacterInFactions` (leader + characters), `renameFactionInFactions`
  (parentFaction + relations), `renameFactionInThreads`; delete frakce vyčistí parent/relations/thread.factions.
  `FactionInput.emblem`: undefined = ponechat, null = odebrat.
- FE: 🏴 v pásu (odznak = počet aktivních) otevírá `SidePanel` na záložce Frakce; `FactionsPanel` – hledání, filtry
  typ/stav/postoj, v řádku rychlý select postoje, neaktivní sbalené. `FactionModal` – chipy typ/stav/postoj, emblém,
  select vůdce a nadřazené frakce, cíle CRUD + pořadí, checklist postav, editor vztahů + příchozí vztahy, dopočítané
  podfrakce a nitě (klik otevře příslušný modal), popis, sbalitelná tajemství. Vytvoření s emblémem = create → asset → update.

### Questy / Quests (FE + BE) – odstraněno 9. 12. 2026
- Zadání od ChatGPT (počítalo s `links.{characters,locations,quests,threads,factions}` podle ID, `entityType`, `## Description`
  sekcemi, PascalCase výčty); **odchylky odsouhlasené s Lukášem**: wikilinky podle názvu jako u nití/frakcí, složka `quests/`,
  žádné `links`/`entityType`/Locations, lowercase výčty + české popisky (`utils/quests.ts`), popis volitelný, `optional`
  se zapisuje jen pokud true, Výsledek/Poznámky za značkami `<!-- outcome -->`/`<!-- notes -->`. Frakce už existují →
  vazba quest → frakce je funkční. Progress se nikam neukládá (`questProgress()` ve shared počítá jen povinné cíle).
- Typy: main/side/personal/investigation/faction/exploration/survival (povinné). Stavy: available/active/paused
  (= otevřené, `OPEN_QUEST_STATUSES`) + completed/failed/abandoned; `QUEST_STATUS_ORDER` = výchozí řazení.
  Cíle: pending/active/completed/failed/skipped. Změna stavu questu nic nedělá s nitěmi ani cíli (ručně, záměrně).
- Směr vazeb: quest → characters/threads/factions, questGiver, parentQuest. Backlinky (podřízené questy, „Součást questů“
  v `ThreadModal`) se dopočítávají ve FE (`questChildren`, `threadQuests` ve `StoryEditor`).
- BE `ObsidianVaultProvider`: `listQuests/createQuest/updateQuest/deleteQuest`; `normalizeObjectives(input, previous)`
  zachová id existujících cílů (nové `objective-<ts>-<n>`), `parseObjectives` snese ruční soubor (string = title, chybějící id
  → `objective-<index>`); `resolveParentQuest` → 400 na sebe/cyklus; `normalizeCharacterRef` (dřív `normalizeFactionLeader`)
  pro questGiver i leader; neznámé výčty → side/available/pending. Hooky: `renameCharacterInQuests`, `renameThreadInQuests`,
  `renameFactionInQuests`, `renameQuestInQuests` (parentQuest); delete questu → child questy parentQuest=null.
- FE: 📜 v pásu (odznak = počet aktivních) → `SidePanel` záložka Questy; `QuestsPanel` – hledání, filtry typ/stav/postava,
  řazení dle stavu pak updatedAt, řádek = typ·stav·progress bar, další cíl, zadavatel, rychlý select stavu; ukončené sbalené.
  `QuestModal` – chipy typ/stav, popis, editor cílů (klik na značku cykluje pending→active→completed, select stavu, „volit.“,
  ↑↓✕, Enter přidá), zadavatel, nadřazený quest (+ ↗), odměny CRUD + pořadí, checklisty postav/nití/frakcí, dopočítané
  navazující questy, Výsledek, sbalitelné Poznámky, Smazat s confirm.

### Herní sezení / stopky (FE + BE)
- **Účel (Lukáš):** měřit reálný čas každého sezení, ohodnotit zábavnost 0–10 po 0,5 a připsat popis – pro pozdější analýzu,
  co na sólo hraní baví; přehled celkového času ve hře. Sezení **není vázané na scénu**.
- **Shared:** `GameSession {id, startedAt, endedAt, durationSeconds, fun, description}`, `GameSessionInput`, `FunRatingSchema`
  (0–10, `v*2` celé číslo). `id` = `String(startedAt)`.
- **BE:** `vault/sessionsMarkdown.ts` – jeden soubor `<Hra>/sessions.md`: `# Herní sezení`, řádek „Celkem: N sezení · čas · průměr“
  (jen pro čtení, přepisuje se), pak bloky `## <datum> · <délka> · <fun>/10` + odrážky `Začátek` (ISO, zdroj id), `Konec`,
  `Délka (s)`, `Zábavnost` (tečka), prázdný řádek, popis (volný markdown až k dalšímu `## `). Parser bere odrážky jen do prvního
  ne-odrážkového řádku, takže odrážky v popisu nevadí. `ObsidianVaultProvider.list/create/update/deleteSession` (create posune
  `startedAt` o 1 ms při kolizi, `touchGame`), routy `GET/POST/PUT/DELETE /api/games/:game/sessions[/:session]`.
- **Obsah pro dospělé (🔞):** `GameSession.adult` (bool – sezení obsahovalo erotiku a sex; stejná značka jako `SceneMeta.adult`),
  `GameSessionInput.adult` volitelné (vynechání = false při vytvoření, beze změny při úpravě), `SessionDraft.adult` (default false).
  Postgres `SessionFields.adult` je volitelné (chybí = ne, bez migrace); `sessions.md` má u označených sezení odrážku
  `Obsah pro dospělé: ano` a 🔞 v nadpisu. FE: zaškrtávátko `AdultCheckbox` v `SessionModal` (rozepsané sezení i úprava uloženého),
  značka 🔞 v historii, v `SessionsExportModal` (+ tlačítko „Zrušit výběr 🔞“ odškrtne označená sezení) i v exportu (`utils/exportSessions`).
- **Rozepsané sezení (draft) – na BE:** shared `SessionDraft {events: [{type: 'start'|'pause', at}], fun, description}` (události se
  střídají a jdou vzestupně; uběhlý čas se **neukládá**, dopočítá ho `sessionDraftElapsedMs`, běh = poslední událost `start`).
  Postgres: sloupec `games.session_draft` (JSONB, null = nic; migrace `0008_session_draft`), `get/saveSessionDraft` (nemění `updated_at` hry;
  vault provider jen v paměti), routy `GET/PUT /api/games/:game/session-draft` (`{draft}`).
- **FE:** `hooks/useSessionTimer(game)` – draft načte z BE při zobrazení kampaně (do té doby `loaded = false` a ovládání nic nemění),
  události stopek ukládá hned, popis/hodnocení s debounce 600 ms + `pagehide` (keepalive) a odchod ze stránky; při chybě opakuje po 5 s.
  Starý stav z localStorage `solo-rpg:session-timer:<hra>` se při prvním načtení převede na BE a smaže. Tik 1 s jen za běhu,
  `start/pause/reset/clear/setFun/setDescription`. Běží-li stopky při načtení bez přerušení > 1 h, vrací `overrun` →
  `SessionOverrunDialog` (ve `StoryEditor`): hráč zvolí, kolik započítat, zbytek se zapíše jako pauza (`resolveOverrun`), pak běh / pauza.
  `SessionModal` – velké hodiny, ▶/⏸/↺, `FunRating` (10 hvězd s klikatelnými půlkami + range 0–10 step 0,5), textarea popisu,
  „🏁 Ukončit a uložit sezení“ (POST, pak `timer.clear()`), historie (řazená od nejnovější, celkem/průměr, inline ✏️ úprava fun+popisu, ✕ smazání).
  `CharacterBar` tlačítko ⏱️ (`onOpenSession`, `sessionRunning` = zelené + pulzující tečka, `sessionPaused` = oranžové).

### AI vypravěč / OpenRouter (FE + BE) – první verze; vestavěný vypravěč odstraněn 9. 12. 2026 (nahradil ho modul `narrator-turn`)
- **Rozhodnutí Lukáše:** samostatné tlačítko 🤖 + dialog scény (ne v NarratorPickeru); AI řádky za hráčovy postavy i neznámá
  jména se **ukládají** (neznámé jméno → záznam vypravěče s prefixem `Jméno: `), uživatel si je smaže; AI odpoví po **každém**
  záznamu hráče v AI módu (i za vypravěče). Bez streamování (zatím jen indikátor „🤖 <vypravěč> píše…“).
- **Konfigurace** (`solo-rpg-be/.env`, `config.ts` → `config.ai`): API klíče providerů `OPENROUTER_API_KEY` / `MISTRAL_API_KEY` /
  `VENICE_API_KEY` (AI s providerem bez klíče vrací 503), `<PROVIDER>_MODEL` = model předvyplněný u nové AI (`AI_PROVIDER` se už nečte),
  `AI_PROMPT_PATH` (default `prompts/scene-prompt.md`),
  `AI_MAX_TOKENS` (10000 – společný limit délky odpovědi pro vypravěče, prózu i shrnutí), `AI_TEMPERATURE` (0.9). **`solo-rpg-be/prompts/scene-prompt.md`** = výchozí prompt pro vedení scény
  (Lukáš tam vloží svůj text z ChatGPT; je verzovaný v gitu).
- **Provideři** jsou natvrdo v `solo-rpg-be/src/ai/registry.ts` (`AI_PROVIDER_DEFS`: label, `baseUrl`, env proměnné, předvyplněný model;
  id = `AiProviderIdSchema` v shared): OpenRouter, Mistral AI, **Venice AI** (`ai/venice.ts`; posílá `venice_parameters` – vypnutý systémový
  prompt Venice a odstranění `<think>` bloků). Klíče se na FE neposílají, jen `hasApiKey` (`GET /api/ai/providers`). Katalog modelů
  pro nápovědu: `ai/models.ts` (`GET <baseUrl>/models`). Nový provider = záznam v registru + klient + větev v `callProvider`.
- **Hlasová AI – ElevenLabs** (převod textu na řeč; `ELEVENLABS_API_KEY`, `ELEVENLABS_MODEL` = `eleven_v4`):
  druh providera `AI_PROVIDER_KINDS` (shared: `text` / `speech`), `GameAi.kind` (volitelné, chybí = textová, čti `aiKindOf`)
  a `GameAi.voice { id, name }`. `validateGameAiConfig`: druh AI = druh providera, hlasová AI musí mít hlas a nejde přiřadit
  použití jádra ani modulu (všechna generují text); `resolveGameAi` padá jen na textovou AI. Klient `ai/elevenLabs.ts`
  (`POST /v1/text-to-speech/{voice}` → MP3, katalog `GET /v1/models` a `GET /v2/voices`), vstupní bod `ai/speech.ts
  synthesizeSpeech(provider, options)` – zapisuje do historie (`promptChars` = znaky textu, tokeny/cena `null`).
  `callProvider('elevenlabs')` vrací 400. Routy: `GET /api/ai/providers/:id/voices`, `POST /api/ai/speech/test` (vrací zvuk,
  účel `speech-test`, max `SPEECH_TEST_MAX_CHARS` znaků). FE: přepínač druhu, výběr hlasu s ukázkou a „▶ Vyzkoušet“ v `AiEditModal`.
  V kampani ji používá modul **Namlouvání replik** (`modules/entry-voice`, viz jeho README) přes hlasové použití AI modulu
  (`ModuleAiUsage.kind: 'speech'`, `ctx.ai.speech`); nahrávky jsou soubory modulu (`ctx.files`, asset druhu `module:<id>`, ne
  v knihovně zvuků). Volání se skutečným klíčem neověřeno. V próze namlouvá odstavce scén, kde je hráč zapne (🔊 Namlouvání
  v liště prózy) – odstavce mají pak stabilní id (`blockId`, `utils/proseBlocks.ts`, `useProseBlockIds`, ARCHITECTURE_MODULES §8.4).
  Výchozí hlasové AI v `defaultGameAiConfig`: „Ženská hlasová AI“ (id `speech`, `eleven_v4`, hlas Jessica
  `cgSgspJ2msm6clMCkdW9`) a „Mužská hlasová AI“ (id `speech-male`, `eleven_v4`, hlas Chris `iP95p4xoKVk53GoZ742B`). Do uložených
  nastavení je jednou doplní `upgradeGameAiConfig` a zapíše do `GameAiConfig.seededAis` – smazaná se už nevrátí; dřívější
  nepřejmenovanou „Hlasovou AI“ (id `speech`) přejmenuje na ženskou.
- **AI kampaně** (dialog 🧠 v `CharacterBar` → `AiSettingsModal` + `AiEditModal`; uloženo per kampaň ve sloupci `games.ai_config`,
  migrace `0012`; `GET/PUT /api/games/:game/ai`; `StorageProvider.getGameAi/saveGameAi`): `GameAiConfig { ais: GameAi[], usage, correctionEnabled }`.
  `GameAi` = pojmenovaná kombinace providera a modelu + příznak `uncensored` (jen informace od hráče, aplikace ho nevynucuje).
  `usage` přiřazuje každému použití (`AiUsage`; `narrator`, `summary` a `prose` mají variantu `-adult` pro 🔞 scény – `aiUsageForScene`: `narrator`, `summary` = shrnutí běžných scén, `summary-adult` = shrnutí scén s `SceneMeta.adult`
  (`sceneSummary.summaryUsage`), `context`, `prose` = pokračování i přepis, `correction`, `image-prompt` = prompt obrázku 🎨) jednu AI. Nové použití přidané později musí
  doplnit `upgradeGameAiConfig`, jinak uložené nastavení neprojde schématem a propadne na výchozí.
  Kampaň bez uloženého nastavení (starší i nová) dostane `defaultGameAiConfig()`: „Necenzurovaná AI“ (venice /
  `deepseek-v4-1-flash-1017-uncensored`) pro všechno v 🔞 scénách, „AI s restrikcemi“ (openrouter / `openai/gpt-6.2-sol`) pro všechno v běžných scénách a korekci
  a „AI pro prompty obrázků“ (openrouter / `openai/gpt-6-luna`, id `image-prompt`). Uloženému nastavení bez `image-prompt` ji
  `upgradeGameAiConfig` doplní (existující AI se stejným id/jménem použije; při 30 AI přiřadí AI korekce).
  `validateGameAiConfig`: unikátní jména, použití musí mířit na existující AI → používanou AI nejde smazat (BE 400, FE tlačítko vypnuté).
  AI funkce si AI berou přes `ai/gameAi.ts requireGameAi(config, aiConfig, usage)` (503 se jménem AI a env proměnnou, když chybí klíč).
  Dialog ukládá každou změnu hned (PUT celého nastavení). Záložky: Použití / AI / Provideři (jen informativní) / Historie a spotřeba.
  Globální `DATA_DIR/ai-settings.json` a `AiSettingsStore` už neexistují (starý soubor se ignoruje).
- **Historie AI požadavků** (záložka „📊 Historie a spotřeba“ v dialogu 🧠 → `AiRequestHistory`): `ai/provider.ts chatCompletion` každý
  požadavek (i neúspěšný) předá přes `ai/usage.ts recordAiRequest` do `storage/AiRequestLog.ts` → tabulka `ai_requests`
  (migrace `0010_ai_requests.sql`; jen metadata: provider, model, účel = `ChatOptions.meta.purpose`, hra, scéna, stav, doba,
  tokeny vstup/výstup/uvažování, cena USD, limit, počty znaků – texty se neukládají). Spotřebu čte `parseUsage` z odpovědi providera
  (cena: OpenRouter `usage.cost`, Venice `cost.usd`, Mistral žádná → `null`). Nové volání AI musí předat `meta`, jinak má účel `other`.
  `AI_MAX_TOKENS` = společný limit délky odpovědi (default 10000).
  Neúspěšné požadavky: stav `error` (požadavek selhal) / `rejected` (odpověď přišla, ale nešla použít) a sloupec `response_text`
  (migrace `0011`) s **celou** odpovědí providera / modelu – tělo chybové odpovědi (`AiError.responseText`), odmítnutí, nezpracovatelný
  text. Volající, který odpověď parsuje, má použít `chatCompletionWith(provider, messages, options, process)`: když `process` vyhodí,
  zapíše se `rejected` + celý text (takhle to dělá vypravěč i korekce). V historii se řádek rozbalí klikem.
- **Jazyková korekce textů od AI** (zapíná se pro kampaň v dialogu 🧠 → Použití: `GameAiConfig.correctionEnabled`; korektor = AI
  přiřazená použití `correction`, výchozí „AI s restrikcemi“):
  `ai/correction.ts correctText()` pošle vygenerovaný text korektorovi se systémovým promptem `prompts/correction-prompt.md`
  (`AI_CORRECTION_PROMPT_PATH`) a vrátí opravený text. Volá se v `sceneAi.draftSceneReply` (celá surová odpověď vypravěče; opravený
  text musí mít stejné mluvčí ve stejném pořadí) a v `proseAi.runProseAi` (pokračování i přepis). Shrnutí a výběr kontextu se neopravují.
  Korekce nikdy neshodí generování: při chybě, odmítnutí (`message.refusal`, `finish_reason`, typický začátek odpovědi), useknutí nebo
  výrazně jiné délce (`checkCorrection`) se použije původní text; v historii je požadavek s účelem `correction`.
  Prompt opravuje i jednotlivá slova, která v příběhu zjevně nedávají logický smysl (při nejistotě nic nemění).
- **Ruční korekce celé scény (🩹)** – nezávisí na `correctionEnabled`, spouští se vždy jen tlačítkem; endpoint
  `POST …/scenes/:scene/correction` (`SceneCorrectionRequest { blocks: {text, label?}[] }` → `{ blocks, failed, errors }`) volá
  `correctBlocks()`: bloky se skládají do dávek (`correctionChunkChars` podle `maxTokens`, 3 souběžně) oddělených prázdným řádkem,
  replika s `label` jde jako `**label**: text`; při nesouhlasu počtu odstavců / mluvčích se dávka zkusí po blocích, jiné chyby nechají
  původní text (`failed` + `errors`). Nezměněný blok se vrací přesně původní.
  - **Druh korekce** = `CampaignPreferences.correctionMode` (⚙️ Nastavení kampaně → 🩹 Korekce celé scény): `language` =
    `correction-prompt.md`, `narrative` = jazyk + narativní konzistence s minimálními zásahy (`correction-narrative-prompt.md`,
    `AI_CORRECTION_NARRATIVE_PROMPT_PATH`), `rewrite` = literární revize – jazyk + narativní konzistence s volnějšími úpravami děje
    (`correction-rewrite-prompt.md`, `AI_CORRECTION_REWRITE_PROMPT_PATH`). Narativní druh: při opravě jen části scény (víc dávek /
    oprava po blocích) dostane korektor celou scénu jako kontext (zpráva user + assistant před dávkou), volnější tolerance délky a vyšší
    teplota (`MODE_SETTINGS`). Prázdný soubor promptu = chyba 500. Automatická korekce (`correctText`) je vždy jen jazyková.
  - **Literární revize** (`rewrite`) má vlastní cestu `ai/correctionRewrite.ts` (`correctRewrite`; `language`/`narrative` dál přes
    `correctBlocks` beze změny): smí měnit počet odstavců, takže se nekontroluje jejich počet ani se nezkouší po blocích. Próza: FE
    posílá u bloků `segment` (souvislý úsek mezi obrázky/tabulkami/hr/kódem); úsek se přepíše jako celek, víc úseků v požadavku
    oddělují značky `⟦ZACHOVAT n⟧`, výsledek jde v `groups` `{from,to,text}` a FE nahradí celý rozsah bloků. Hra: odpověď se dělí podle
    `**Jméno**:` (počet/pořadí replik musí sedět), výsledek v `blocks`. Celá scéna do ~24 000 znaků = 1 požadavek; delší po dávkách
    postupně s celou scénou jako kontextem. `max_tokens` = max(`AI_MAX_TOKENS`, délka/2,5 × 1,6 + 4000), timeout 10 min, volitelně
    `AI_CORRECTION_REWRITE_REASONING_EFFORT`. HTTP 429/5xx = až 2 opakování (Retry-After, max 60 s), HTTP 402 = revize se zastaví a
    zbytek hlásí jako neopravený. Každý požadavek loguje HTTP status, `finish_reason`, tokeny (prompt/completion/reasoning) a cenu.
    `AiError` nese `httpStatus` a `retryAfterMs` (vyplňují klienti providerů).
  - Próza (`ProseEditor`, 🩹 v liště): bloky nejvyšší úrovně bez obrázků/tabulek/kódu → `ProseCorrectionModal` ukáže diff (`diffWords`)
    jen změněných odstavců; „Použít“ nahradí bloky v jedné transakci (jedno Ctrl+Z), mezitím upravené bloky přeskočí.
    Bloky s id (`blockId`, zapnuté namlouvání prózy) si po nahrazení id ponechají v pořadí (`restoreProseBlockIds`); totéž
    přepracování AI.
  - Hra (`InputArea` 🩹 → `StoryEditor.handleCorrectScene`): repliky (záznamy bez `kind`) se opraví a rovnou uloží; repliky změněné během
    korekce se přeskočí; výsledek hlásí pruh nad vstupem („Opraveno X z Y replik“).
- **Knihovna obrázků kampaně** (`ProseImageLibraryModal`, `GET/PUT/DELETE …/prose-images`): assety druhu `illustration`, `texture`, `scene`
  a `portrait`. Použití (`ProseImage.uses` podle `ImageUse`: portrét / pozadí / próza / poznámky + `places` = kde přesně) se **nikam
  neukládá** – `PostgresProvider.imageReferences` ho při každém načtení knihovny spočítá z aktuálního stavu (postavy, dokumenty prózy
  a poznámek, pozadí scén, záznamy `background`), takže nemůže zastarat. Nahrazení / smazání obrázku přepíše všechny odkazy
  (`remapProseReferences`, včetně portrétů). Portrét postavy se vybírá v `CharacterModal` stejným dialogem jako pozadí scény
  (`ProseBackgroundModal variant="play"`: soubor, URL, schránka, knihovna). Vypravěči, frakce a lokace zatím knihovnu nepoužívají.
- **Zvuky v próze** (jen scény typu próza, `ProseEditor soundsEnabled`): knihovna `ProseSoundLibraryModal` (🎧 Zvuky; nahrání s volbou
  druhu `narration` = namluvený příběh (výchozí) / `ambient`, náhled, změna druhu, ✎ přejmenování (jen zobrazovaný název, přípona
  zůstane), nahrazení, smazání s varováním) nad
  `…/prose-sounds`. 🔊 Zvuk vloží blokový uzel `audio` (`utils/proseAudioNode.ts`, NodeView `ProseAudioView` – ikonka, ✎ = popisek
  a úsek od–do, takže jedna dlouhá nahrávka jde použít na více místech). Klik na ikonku → `utils/audioPlayer.ts` (store mimo editor,
  hraje i po přepnutí scény) → plovoucí `AudioPlayerWindow` (mountnutý jednou ve `StoryEditor`): naráz jedno vyprávění (nové nahradí
  staré) + libovolně ambientů, každá stopa s posuvníkem, smyčkou (ambient výchozí zapnutá) a hlasitostí. Korekce/AI uzel přeskakují.
- **Datový model:** `Narrator.aiPrompt` (tělo souboru za `<!-- ai-prompt -->`, `NarratorInput.aiPrompt?`), `SceneMeta.ai` +
  `SceneMeta.aiCharacters` (frontmatter `ai`, `aiCharacters` wikilinky; `SceneInput.ai?/aiCharacters?`, undefined = beze změny).
- **Režim AI per scéna** *(historické – od scene schema v12 v jádru není, nahradilo ho zapnutí modulu ve scéně)*
  (`SceneMeta.aiMode: AiMode = 'basic' | 'advanced'`, `SceneMeta.rulesInAi: boolean`; scene schema v4,
  Postgres migrace `0002_scene_ai_mode.sql` nastaví existujícím scénám `advanced` + `rulesInAi` ze hry a smaže `games.rules_in_ai`):
  **basic** = `sceneAi.ts` posílá jen system prompt + postavy s poznámkami + popis scény (název, lokace, popis, aiPrompt) + průběh +
  pokyny vypravěče + důvody odmítnutí; bez kontextu kampaně (`contextBuilder`) a bez Režie (`directorService.pending()` vrací null,
  `create()` hází ValidationError). **advanced** = vše (kontext kampaně, brief, eventy, puls). `rulesInAi` platí v obou režimech
  (`buildRulesSection` už nemá přepínač; volá se jen když `scene.rulesInAi`). Nová scéna dědí `aiMode` i `rulesInAi` ze sousední
  (`createScene`: `input.aiMode ?? neighbor?.aiMode ?? 'basic'`, `rulesInAi` default false; stejně `darkBackground` – scene schema v5,
  migrace `0004_scene_dark_background.sql` = `NOT games.bright_background` do scén a drop sloupce). FE: `AiSceneModal` má přepínač
  📜 Základní / 🎬 Pokročilá, checkbox pravidel (přesunut z `RulesModal`, tlačítko 🎲 už nemá zvýraznění) a v advanced
  `DirectorSummary` (událost, beaty, další beat, brief, puls); `StoryEditor` načítá Director a ukazuje panel/tlačítko 🎬 jen
  pro `aiMode === 'advanced'`, v basic 🤖 volá rovnou `runAi`. Při přepnutí advanced → basic uložený brief/event zůstává a ignoruje se.
  Sdílené popisky Directoru pro FE: `utils/director.ts`.
  BE: `aiCharacters` jen z postav scény (filtr i při změně `characters`), nová scéna dědí `ai`+`aiCharacters` z poslední,
  rename/delete postavy propisuje i `aiCharacters` (`renameSpeakerInScenes`, `removeCharacterFromScenes`). Helper `splitByMarker`.
- **BE modul `src/ai/`:** `types.ts` (`ChatMessage`, `ChatOptions`, `AiError{status}` – sendError ji mapuje na HTTP stav),
  `provider.ts` (`chatCompletion(provider, …)` přepíná podle `config.ai.provider`, `requireApiKey`), `openRouter.ts` / `mistral.ts` (klienti),
  `scenePrompt.ts` (`buildMessages` – system = soubor promptu, user = Vypravěč → Postavy hráče → Postavy AI (s `notes`) →
  Scéna (title, location, description) → volitelně „Doplňující popis situace“ (`scene.aiPrompt`) → Dosavadní průběh (`formatTranscript`, stejný formát jako 📋 export: `**Nick**: text`,
  víceřádkové `**Jméno**:\ntext`) → Pokyny vypravěče (`aiPrompt`) → Úkol; `parseAiReply` – řádky `Jméno: text` i `**Jméno**:`,
  vypravěč = jméno vypravěče kampaně (jediné jméno, které AI v promptu i přepisu vidí), Narrator/Vypravěč/GM/DM/Storyteller nebo
  jméno některého stylu ze scény (`previousNarratorNames` z `entries.narratorName` – jen tolerance parseru, prompt už žádná další
  jména vypravěče nezmiňuje; řádky se uloží pod aktuálního vypravěče),
  postava podle celého jména či nicku, řádky bez mluvčího =
  pokračování (markdown), code fence se odstraní, „neznámé jméno“ jen ≤ 3 slova bez uvozovek, jinak pokračování),
  `sceneAi.ts` (`draftSceneReply`: getGame → aktuální vypravěč (400 bez něj) → postavy scény rozdělené podle `aiCharacters`
  → entries → `buildSceneContext` → prompt (+ odmítnuté důvody) → provider → parse → vrací `{ entries, raw, context }` – **neukládá**).
- **Návrhy AI (krok 2 v2, `src/narrative/`):** `contextBuilder.ts` *(historické – přesunut do modulu experimental-narrator)*
  (`buildSceneContext(detail, scene, {budgetTokens})` – graf
  podle jmen, BFS hloubka 2 od postav + lokace scény, skóre vzdálenost/recency/stav, sekce Shrnutí předchozích scén (30 % budgetu)
  → Lokace → Questy → Nitě → Frakce → Postavy mimo scénu → Lore → „Tajemství (hráč nezná)“ (`secrets`, `revealCondition`);
  entity s `(id: …)`; `transcriptCutoff` ořeže přepis od nejstarších). `suggestions.ts` (`SuggestionService` – in‑memory stav per
  `hra::scéna` {pending, rejectedReasons ≤ 5}; `generate` / `get` / `accept(entries)` (dedup podle id, připojí za aktuální stav
  scény) / `reject(reason)` / `forget`; každý krok → `storage.appendEvent` → tabulka `events` (`ai.suggestion.created|accepted|rejected`)).
  Env: `AI_CONTEXT_TOKENS` (12000), `AI_TRANSCRIPT_TOKENS` (8000). Shared: `AiSuggestion`, `AiSuggestionState`,
  `AiSuggestionAcceptRequest/Response`, `AiSuggestionRejectRequest`. Testy: `test/contextBuilder.test.ts`, `test/suggestions.test.ts`.
- **FE návrhy – hodnocení po replikách:** `AiSuggestionPanel` pod `StoryPanel` ukáže vždy jen **první zbývající repliku**
  (jako text: mluvčí + odstavec; „✏️ upravit“ přepne na select mluvčího + textarea). ✅ Přijmout (a další) → `accept` s
  `partial: true` – BE repliku připíše a vrátí zbylé jako `suggestion` (poslední → null, teprve pak se spotřebuje brief a vynulují
  důvody). ❌ Odmítnout… / 🔄 Zkusit znovu zahodí **tuto i všechny další** repliky (`reject`) a AI pokračuje od tohoto místa
  (už přijaté repliky jsou ve scéně). Rozbalovací „kontext (n)“. Panel se remountuje přes `key = id návrhu : id repliky`.
  `StoryEditor`: `aiSuggestion` stav, `runAi` jen nastaví návrh, při přepnutí scény `getAiSuggestion`; accept → `applyAcceptResult` (`resolveEntries` + append).
- **Schvalování per scéna** (`SceneMeta.aiReview: AiReview = 'panel' | 'inline' | 'auto'`, scene schema v6, migrace `5 → aiReview: 'panel'`;
  dědí se do nové scény, segment „Schvalování textů od AI“ v `AiSceneModal`): **panel** = `AiSuggestionPanel` výše; **inline** =
  první replika se vykreslí ve `StoryPanel` jako běžný záznam (prop `pending: { entry, footer }`, `renderEntry(entry, readOnly)` bez
  editace/mazání/změny mluvčího, čárkovaný rámeček) a pod ní `AiInlineReview` (hlavička „replika 1 z N“, ✅ Přijmout má při
  mountu fokus → Enter přijme, ❌ Odmítnout… s důvodem/promptem, 🔄 Zkusit znovu); **auto** = `runAi` po `generate` rovnou volá
  `accept` s `partial: false` na všechny repliky a zapíše je přes `applyAcceptResult` (žádný návrh se nezobrazí). `aiReviewRef`
  drží hodnotu pro dlouho běžící `runAi`.
- **FE:** `AiSceneModal` (zapnout/vypnout, karta vypravěče s „✏️ Prompt“/„🎭 Vybrat“, řádek na postavu s přepínačem 🧑 Já / 🤖 AI,
  „Nechat AI pokračovat“ = uložit + `runAi`), `NarratorModal` má textarea „🤖 AI prompt“, `CharacterBar` má 🤖 (cyan zvýraznění +
  tečka při zapnuté AI, pulz při generování) a odznak „🤖 AI“ + cyan rámeček u AI postav (`DisplayCharacter.ai`), `InputArea`
  taby AI postav s prefixem 🤖. `CharacterBar` karta postavy: klik na portrét = `PortraitModal` (celá obrazovka; bez portrétu = editace),
  při hoveru ikony ✏️ (editace), 🗗 (`onPortraitFloat` → `FloatingPortrait`: plovoucí okno v stránce, `fixed` z-40/41, přetažení za
  titulek, změna velikosti rohovými úchyty se zamčeným poměrem stran obrázku (`naturalWidth/naturalHeight`, výška se dopočítává
  z šířky), clamp do viewportu, více oken najednou – `StoryEditor.floatingPortraitIds`, poslední = nahoře; ⛶/dvojklik = `PortraitModal`;
  stejné okno otevře i 🗗 vedle 🖼️ v horní liště pro obrázek pozadí (`onFloatBackground`, zástupné ID `BACKGROUND_FLOAT_ID`, název
  „Pozadí – <scéna>“, obrázek sleduje `displayBackground` aktuální scény))
  a ✕ (`onCharacterRemoveFromScene` → `removeCharacterFromCurrentScene`: PATCH scény bez postavy
  v `characters` i `aiCharacters`, postava ve hře i její záznamy zůstávají; jen pro `DisplayCharacter.inScene`, ne dočasné mluvčí),
  smazání postavy z celé hry jen tlačítkem v dialogu postavy (pravý klik na portrét už nic nemaže).   `StoryEditor`: `persistStory` vrací Promise a ukládá ji do `pendingSaveRef`; AI se **nespouští automaticky
    po záznamu hráče**, ale tlačítkem „🤖 AI pokračuje“ v `InputArea` vpravo od záložky vypravěče (`onGenerateAi`/`aiBusy` props,
    jen když `scene.ai` a existuje vypravěč; odeslání prázdného políčka v `handleSubmit` volá totéž) → `handleGenerateAi`
  → `runAi(sceneId, prompt?)`, který nejdřív počká na `pendingSaveRef`
    (guard přes `currentSceneIdRef` – odpověď se nepřipíše do jiné scény; `charactersRef` pro resolve); banner pod StoryPanelem
  „🤖 X píše…“ / chyba se „Zkusit znovu“; `handleAiSettingsSave` = `PATCH /scenes/:id {title, ai, aiCharacters}`; lokální rename/delete
  postavy aktualizuje i `aiCharacters` ve `scenes`.
  **Prompt hráče pro AI**: tlačítko „✍️ Zadat prompt“ vedle „AI pokračuje“ → `AiPromptModal` (markdown textarea, Ctrl+Enter)
  → `POST …/ai { prompt }` → `ScenePromptContext.userPrompt` = sekce „Pokyn hráče pro tento krok“ (jen pro toto volání).
  `SuggestionService.generate` vytvoří `suggestion.promptEntry` (`kind:'prompt'`, bez mluvčího) a repliky návrhu dostanou
  `ai:true, promptId`; prompt se do scény zapíše až v `accept` **před první přijatou repliku** (odmítnutí celého návrhu nic nezapíše).
  Formulář odmítnutí v `AiSuggestionPanel` nabízí prompt k úpravě pro nový pokus (prázdný = bez promptu).
  `StoryPanel`: prompt záznam = 💬 box s dashed rámečkem (vždy markdown, bez mluvčího); u AI textu v editaci badge „🤖 AI“
  s tooltipem (`promptPreview` – prvních 8 slov promptu). Zaškrtávátko „💬 Prompty“ v `SceneBar` (jen když `scene.ai` nebo scéna
  prompty obsahuje; localStorage `solo-rpg:showAiPrompts`, default zapnuto) prompty skryje/zobrazí. Prompty se nikdy neposílají
  do AI přepisu (`storyEntries()` ve `scenePrompt.ts`), do shrnutí, exportu hry ani „Zkopírovat jako Markdown“.
- **Ověřeno:** build + lint (jen pre-existující warning), API smoke test (aiPrompt roundtrip/zachování/vymazání sekce, ai +
  aiCharacters PATCH s filtrem neznámé a mimo-scénové postavy, dědění do nové scény, rename/delete postavy, 503 bez klíče),
  unit test parseru a pořadí částí promptu. **Reálné volání OpenRouteru neproběhlo** (Lukáš teprve doplní klíč) – první věc
  k ověření v další session; případně doladit `SPEAKER_LINE`/prompt podle skutečných odpovědí Mistralu.

### Změny ve vaultu zvenčí (Obsidian)
- Tlačítka „znovu načíst“ (📂/💬) jsou pryč. FE se při otevření hry připojí na `GET /api/games/:name/events` (SSE,
  `api.subscribeVaultChanges`). BE `GameWatcher` sleduje složku hry přes `fs.watch({recursive})` – jen dokud je někdo
  připojený; na Windows jeden handle na strom, počet souborů nehraje roli. Ignoruje `*.tmp` a skryté složky (`.obsidian`).
- Vlastní zápisy BE se nehlásí: hooky `preHandler`/`onResponse` pro POST/PUT/PATCH/DELETE na `/api/games/:game/*`
  volají `watcher.noteOwnChange(game)` → 1,5 s tiché okno. Události se sdružují (debounce 400 ms).
- FE zobrazí oranžový banner „Došlo ke změně v souborech hry“ s tlačítkem „Načíst aktuální stav“ (`reloadFromVault`:
  getGame + záznamy aktuální scény) a ✕ pro skrytí.

### API (BE, port 3001; Vite proxy přesměrovává `/api` a `/vault` z 5173)
```
GET  /api/health
GET/POST /api/games            GET/PATCH(rename)/DELETE /api/games/:name
PUT  /api/games/:name/setup    (GameSettings: backgroundImage, rules, narratorName, proseFonts, preferences; vypravěč je per scéna – `PATCH scenes/:id { narrator }`, 404 pro neznámého)
POST /api/games/:name/characters             PUT/DELETE /api/games/:name/characters/:id
POST /api/games/:name/narrators              PUT/DELETE /api/games/:name/narrators/:id   ({ name, description?, aiPrompt?, image? })
GET/POST /api/games/:name/threads            PUT/DELETE /api/games/:name/threads/:id     (ThreadInput; title+type povinné)
GET/POST /api/games/:name/factions           PUT/DELETE /api/games/:name/factions/:id    (FactionInput; title+type povinné)
GET/POST /api/games/:name/quests             PUT/DELETE /api/games/:name/quests/:id      (QuestInput; jen title povinný, type default side)
POST /api/games/:name/assets (multipart: kind portrait|narrator|faction|background|scene, ownerName?, file)
POST /api/games/:name/assets/from-url ({ kind, url, ownerName? })
GET/POST /api/games/:name/scenes ({title, description?, image?, characters?, location?, ai?, rulesInAi?, aiReview?, darkBackground?, adult?, aiCharacters?})
GET(záznamy)/PUT(záznamy)/PATCH(meta)/DELETE /api/games/:name/scenes/:id
POST /api/games/:name/scenes/:id/ai  ({ prompt? } – jednorázový pokyn hráče; AI vypravěč navrhne pokračování, NEUKLÁDÁ; → AiSuggestion (+ promptEntry); 503 bez klíče, 400 bez vypravěče, 502 chyba providera)
GET  /api/games/:name/scenes/:id/ai/suggestion  (→ { suggestion | null, rejectedReasons })
POST /api/games/:name/scenes/:id/ai/suggestions/:sug/accept ({ entries, partial? } – upravené repliky; → { entries, suggestion: zbylý návrh | null }; partial nechá nepřijaté repliky jako návrh; 404 neaktuální návrh)
POST /api/games/:name/scenes/:id/ai/suggestions/:sug/reject ({ reason } → AiSuggestionState; 404 neaktuální návrh)
POST /api/games/:name/scenes/:id/image-prompt  ({ request, includeCurrentSummary, includePreviousSummary } → { prompt }; prompt pro Midjourney; neukládá)
   (Režie a výběr kontextových scén jsou routy modulu pod /api/games/:name/modules/experimental-narrator/… – README modulu)
POST /api/games/:name/scenes/:id/import ({ text, resolutions? } – import odehraného přepisu, `vault/sceneImport.ts`; → { entries, addedCharacters, ambiguous }; 400 prázdný/nerozpoznaný text)
  Přepis `**Jméno**: text` / `**Jméno:** text` (tučné nepovinné) parsuje `ai/scenePrompt.ts#parseSpeakerLines` (společné jádro
  s `parseAiReply`) s volbou `unknownSpeaker: 'bold-character'` a vlastním `matchCharacter`: celé jméno → jednoznačné; jinak
  `resolutions[jméno]` (case-insensitive); jinak postavy se stejnou přezdívkou **nebo křestním jménem** – jedna = shoda, více =
  nejednoznačné → BE **nic neuloží** a vrátí `ambiguous: [{ name, candidates }]` (varianty zápisu sjednocené), FE
  `ImportTranscriptModal` zobrazí radio výběr a pošle znovu s `resolutions`. Aktuální vypravěč (+ obecná označení a předchozí
  vypravěči scény) i ostatní vypravěči hry pod svým jménem; tučné neznámé jméno (≤3 slova) = dočasná postava, netučné
  `Něco: text` = pokračování předchozího záznamu (markdown). Postavy hry mluvící v přepisu, které ve scéně chybí, import do
  scény doplní. FE: ikona 📥 v `CharacterBar` → `ImportTranscriptModal` → `handleImportTranscript`.
POST /api/games/:name/scenes/:id/summary (AI shrnutí děje scény – `ai/sceneSummary.ts`, prompt `prompts/scene-summary-prompt.md`, teplota max 0.3; nic neukládá → { summary, quests: navržené nové questy [{title, description}], title, raw }; 400 bez záznamů; `title` = nový název scény s výchozím názvem „Scéna N“ (`isDefaultSceneTitle`): u prózy z úvodního H1 (`proseLeadingHeading`, bez AI), jinak AI dostane pokyn přidat `"title"` do JSON bloku; unikátní vůči ostatním scénám (`uniqueSceneTitle`), jinak null. Hromadné doplnění ho uloží, `SceneModal` předvyplní pole Název)
  Oba AI endpointy (ai i summary) připojují k system promptu `ai/rulesPrompt.ts#buildRulesSection`: obsah
  `prompts/rules-prompt.md` (`AI_RULES_PROMPT_PATH` – orákulum, hody zapsané v textu jsou fakta, AI nehází) +
  `## Herní pravidla pod příběhem` = `setup.rules` (nebo věta „žádný konkrétní systém“, když je prázdné).
  Přepínač `SceneMeta.rulesInAi` (per scéna, dialog 🤖 AI) respektuje jen endpoint `ai` (generování textů vypravěče; při
  vypnutém se `buildRulesSection` nevolá a neposílá se nic, příběhové scény bez kostek AI nemate). Shrnutí (`summary`) dostává pravidla vždy.
  FE export (`utils/exportGame.ts`) má sekci o kostkách a pravidlech vždy: bere ji z `GET /api/games/:name/rules-prompt`
  (→ { text } = `buildRulesSection`, tj. stejný text jako dostává AI); při chybě záložní zkrácený text v kódu FE.
GET  /api/games/:name/events  (SSE: event `change`, data `{paths: string[]}` – změny souborů hry mimo BE)
POST /api/games/:name/backup  ({ targetPath: absolutní .zip } → 201 { path, bytes }; 400 pro cíl uvnitř hry / špatnou příponu / chybějící složku)
GET/PUT /api/vault            (→ { path, defaultPath, nativeDialogs }; PUT { path, create? } přepne složku s hrami, 400 když neexistuje)
GET  /api/ai/providers        (→ AiProviderInfo[] – provideři dané natvrdo, stav klíče; informativní)
GET/PUT /api/games/:name/ai   (→ GameAiConfig { ais[], usage, correctionEnabled }; PUT celé nastavení, 400 při duplicitním jménu / použití neexistující AI)
POST /api/games/:name/scenes/:scene/correction  (ruční korekce scény: { blocks: {text, label?}[] } → { blocks: string[], failed, errors }; 503 bez klíče)
GET  /api/ai/providers/:id/models  (katalog modelů providera → AiModelInfo[]; 503 bez klíče u Mistralu, 502 při chybě providera)
GET  /api/ai/requests?limit=&before=  (historie AI požadavků od nejnovějšího + souhrny dnes / celkem / po modelech → AiRequestsResponse)
POST /api/system/pick-folder, /api/system/pick-save-file  (nativní dialogy; → { path | null }; 501 mimo Windows, 409 když už jeden běží)
GET  /vault/*  (statické soubory z aktuálně otevřené složky s hrami)
```

### Složka s hrami volitelná per prohlížeč (VaultManager)
- BE už nemá jeden pevný vault: `VaultManager` drží aktuální `{ path, storage, watcher }`; `use(path)` přepne (složka musí
  existovat, nebo `create`). Hook `onRequest` v `routes/vault.ts` čte hlavičku `x-vault-path` (URL-encoded, kvůli ne-ASCII
  znakům) nebo query `vault` a když se liší, přepne. FE (`utils/api.ts`) posílá hlavičku s každým requestem, `?vault=` u
  EventSource a `assetUrl`. `/vault/*` se servíruje ručně přes `reply.sendFile(rel, vault.path)` (`@fastify/static` se `serve:false`).
- FE: `VaultGate` v `App.tsx` – bez uložené cesty (localStorage `solo-rpg:vault-path`) zobrazí `VaultSetup`; s cestou zavolá
  `PUT /api/vault`, při 400 (složka zmizela) znovu nabídne výběr, při nedostupném BE pustí app dál (Home ukáže hlášku).
- Nativní dialogy (`system/dialogs.ts`): `powershell.exe -STA -EncodedCommand`, WinForms `OpenFileDialog` (trik s fiktivním
  názvem souboru → rodičovská složka; moderní vzhled s adresním řádkem) a `SaveFileDialog`; neviditelný TopMost owner form,
  aby dialog vyskočil před prohlížeč. Jen jeden dialog naráz (`DialogBusyError` → 409). Ověřeno: oba dialogy se otevřou se
  správným titulkem, zrušení vrací `{ path: null }`.
- Záloha (`vault/backup.ts`): `archiver` 8 (ESM, `new ZipArchive(...)`, default export není), složka hry jako kořenová položka
  zipu, zápis do `<cíl>.tmp` + rename. Ověřeno smoke testem vč. českého názvu hry.

### Shrnutí děje scény (`SceneMeta.summary`)
- Nové pole scény `summary` (markdown). V souboru scény leží mezi popisem a záznamy za značkou `<!-- summary -->`
  (`splitSceneBody`/`joinSceneBody` v `ObsidianVaultProvider.ts`; značka se nezapisuje, když je shrnutí prázdné).
  `SceneInput.summary` volitelný – PATCH bez něj shrnutí zachová, `""` ho smaže.
- FE: `SceneModal` má textarea „Shrnutí děje scény“ + tlačítko „🤖 Shrnout pomocí AI“ (jen u existující scény, prop
  `onSummarize`); výsledek se vloží do pole a uloží až „Uložit“ (`api.summarizeScene`). Při neprázdném poli se ptá na přepsání.
- Ověřeno reálným voláním OpenRouteru (Mistral Large): odstavec + Klíčové body + Otevřené otázky podle promptu.
- ~~Nápad na příště: shrnutí předchozích scén přidat do promptu AI vypravěče~~ – hotovo v kroku 2 v2 (`contextBuilder.ts`).
- **Příznak `SceneMeta.summaryStale`** (fields scény v2, frontmatter `summaryStale`): nastaví se při změně replik (`saveSceneEntries`
  porovnává id+text, no‑op uložení ho nemění) nebo popisu scény; vynuluje ho uložení jiného `summary`. `SceneMeta.entryCount` =
  počet replik (ze `scene_entries`, ve `Snapshot.entryCounts`). FE `utils/scenes.ts#needsSummary` = `summaryStale || (entryCount > 0 && !summary)`;
  takové scény mají ⚠️ v `SceneBar` a tlačítko „🤖 Doplnit shrnutí (n)“ je postupně shrne a uloží (`SceneModal` ukazuje „⚠️ zastaralé“).
  `updateEntity` při přepisu `fields` zapisuje i aktuální `schema_version` (`CURRENT_VERSION_BY_KIND`), jinak by se migrace v1→v2 spouštěla znovu.
- **Návrhy nových questů ze shrnutí** – prompt dostává sekci „Existující questy (nenavrhuj znovu…)“ (`formatExistingQuests`:
  název, stav, první řádek popisu) a má odpověď zakončit blokem ```` ```json {"quests":[{title,description}]} ```` (vždy, i prázdným).
  `parseSummaryReply` blok oddělí (bez bloku / rozbitý JSON → jen shrnutí), vyhodí návrhy se shodným názvem (case‑insensitive)
  s existujícím questem → `SceneSummaryResponse.quests: QuestProposal[]`. FE `QuestProposalsPanel` pod scénou (žlutý) – návrhy
  z dialogu scény i z hromadného doplnění (`addQuestProposals`, dedup proti questům i čekajícím návrhům), „✅ Vytvořit quest“ =
  `createQuest({title, description, status:'available'})`, „❌ Zamítnout“, ✏️ úprava před schválením. `QuestInput.type` je
  **nepovinný** (BE default `side`, při úpravě zachová původní); `QuestModal` typ nevyžaduje. Test `test/sceneSummary.test.ts`.
- **Výběr scén pro kontext (`SceneMeta.contextScenes`)** *(historické – teď `contextSceneIds` v datech modulu experimental-narrator)*
  – vazba scéna → scéna (`links.kind = contextScenes`, frontmatter wikilinky).
  Prázdné = `contextBuilder` posílá shrnutí všech předchozích scén (od nejnovější do 30 % rozpočtu); neprázdné = jen těchto scén
  (i pozdějších). `ai/sceneContextScenes.ts#suggestContextScenes` (prompt `prompts/scene-context-prompt.md`, `AI_CONTEXT_PROMPT_PATH`,
  temperature 0) pošle modelu postavy/název/popis/lokaci scény + shrnutí všech předchozích scén a čeká seznam id (`parseSelectedScenes`,
  fallback na názvy). Route `POST …/scenes/:id/context-scenes` → `{ scenes: názvy, raw }`, nic neukládá. FE `SceneModal`: sekce
  „Kontext pro AI vypravěče“ – chipy s ✕,   select „＋ přidat scénu…“, tlačítko „🤖 Vybrat (znovu) pomocí AI“ nahradí seznam; uloží se s „Uložit“.
- **Prompt pro obrázek (Midjourney)** – 🎨 v `SceneBar` → `ImagePromptModal`: zadání česky + zaškrtávátka „shrnutí aktuální scény“
  (vypnuté bez shrnutí) a „shrnutí předchozí scény“ (`previousSceneWithSummary` ze shared = nejbližší dřívější scéna s neprázdným
  shrnutím, prázdné přeskočí; výchozí zaškrtnuté jen když aktuální scéna shrnutí nemá). `POST …/scenes/:id/image-prompt`
  (`ImagePromptRequestSchema`) → `ai/imagePrompt.ts#generateImagePrompt` (použití `image-prompt`, prompt `prompts/image-prompt.md`,
  `AI_IMAGE_PROMPT_PATH`, temperature 0.7, `cleanImagePrompt` sundá ``` a uvozovky) → `{ prompt }`, nic neukládá.
  FE: „🎨 Vygenerovat do schránky 📋“ (`navigator.clipboard.writeText`, při selhání hláška) / „Jen vygenerovat“; výsledek
  v upravitelném poli s „📋 Kopírovat“; zadání se pamatuje ve `StoryEditor` mezi otevřeními. Midjourney nemá API → jen schránka.

### Director v1 – režie beatu (`solo-rpg-be/src/director/`, FE `DirectorPanel`) – jen scény s `aiMode === 'advanced'` (odstraněno s `experimental-narrator`)
> *Historické:* celá sekce popisuje stav před přestěhováním do modulu `modules/experimental-narrator/` (fáze 3–4 zadání
> `TASK_MODULES_PHASE1.md`). Logika zůstala, ale cesty, routy, ukládání (data modulu místo `SceneFields.director`,
> nastavení modulu místo `GameSettings.rulesSystem/pulseOverride`) a názvy událostí jsou jiné – viz README modulu.
- **Viditelný krok před psaním AI:** 🤖 bez briefu → `POST …/director/brief` a panel „🎬 Režie“ pod scénou (hráč může přehodit
  se seedem, upravit cokoli, přeskočit = `DELETE` + psát volně, nebo „Nechat AI psát“). S briefem 🤖 rovnou píše; brief se
  **spotřebuje až přijetím návrhu** (`director.consume` → event `director.beat.accepted` {suggestionId, brief, summary});
  odmítnutí + znovu brief použije znovu. **Brief i probíhající událost se persistují** u scény (`SceneFields.director:
  { brief, event } | null`, scene schema v3; `storage.getSceneDirector/saveSceneDirector`, zápis neposouvá `updatedAt`
  scény); FE načte přes GET při přepnutí scény a panel otevře, má‑li scéna brief nebo aktivní událost.
- **Událost přes více beatů** (`DirectorEvent {id, title, eventType, obstacleKind, stakes, focus, difficulty, status, beats[]}`):
  přijetí beatu v režimu `event` bez aktivní události ji **založí** (event `director.event.started`), výjimka = jednorázová
  událost (beatKind resolution a rollPhase ≠ before). Další briefy scény jsou **beaty události** (`brief.eventId`, `buildEventBeat`:
  dědí typ/podobu/sázky/focus thread+quest+faction, postavy/lokace aktuální; beatKind z tabulky `eventBeat.kind[context]`,
  kontext afterRoll/fail/partial/success/none, po 3 beatech tlak na rozuzlení `resolvePush`). Beat **resolution** událost
  uzavře (`director.event.resolved` {outcome}; v DB se pak drží `event: null`, status jen v logu). Hráč může událost uzavřít
  ručně („⚡ Uzavřít“ = `POST brief { resolve: { outcome } }` → brief rozuzlení s celkovým výsledkem) nebo zahodit
  (`DELETE …/director/event` → `director.event.abandoned`, smaže i brief události).
- **Fáze hodu** `brief.rollPhase` none/before/after: `before` = AI dovede k hodu/střetu a zastaví se; následující beat
  je `after` se zděděnou obtížností – hráč **musí zadat `outcome`**, jinak FE 🤖 jen otevře panel a BE `generate` vrátí 400.
  `applyBriefPatch`: zadaný outcome → after; bez hodu → none (kromě rozuzlení události s celkovým výsledkem).
- **`CampaignPulse`** (`pulse.ts#computePulse`): napětí 0–10 = eskalované nitě ×2 (cap 4) + aktivní (cap 3) + hodiny ≥75 % (cap 2)
  + ≥2 aktivní questy (+1) + posledních 5 beatů (obstacle/fail +0.5, reward/resolution −1); fáze calm ≤3 / rising ≤6 / peak,
  aftermath po resolution/reward; `consequenceDebt` (fail +1, consequence beat −1, cap 3), `beatsSinceTwist`, `signals` („proč?“).
  Historie beatů = `listEvents(kinds: director.beat.accepted, limit 50)`. **Ruční korekce** `GameSettings.pulseOverride {tension, phase}`
  (DB `games.pulseOverride`, frontmatter `pulseTension`/`pulsePhase`) má přednost → `overridden` flagy.
- **Tabulky** `tables/director-tables.json` (Zod validace, seedovaný `rng.ts` mulberry32, `weightedPick` podle pásma napětí):
  mode continue/event, eventType obstacle/neutral/opportunity/reward, beatKind escalation/consequence/resolution/reveal, stakes,
  twist šance roste s `beatsSinceTwist` (→ beatKind reveal), dluh následků vynutí consequence bez reward/zvratu, reward bez hodu.
  **Podoba překážky** `obstacleKind` (jen při eventType obstacle, tabulka per pásmo napětí): check (zkouška dovednosti) /
  social / encounter (boj či střet – v high pásmu nejčastější) / hazard / dilemma. `encounter` a `dilemma` jsou bez hodu
  (`NO_ROLL_OBSTACLES`, `difficulty = null`): prompt uvede protivníka a „ZASTAV SE před první výměnou“ – boj hráč odehraje
  podle svých pravidel; dilema = volba hráče. `applyBriefPatch`: ne‑obstacle → kind null, obstacle bez kind → check.
  Focus thread/quest = vážený los z top 3 (stav + sdílené postavy ×2 + lokace + hodiny ≥50 %), faction z nitě/questu.
- **Rules adapter v1** (`rulesAdapter.ts`): `GameSettings.rulesSystem` none/dnd5e/vtm5e/fate (select v `RulesModal`) přeloží
  obtížnost 1–5 → `difficultyLabel` (DC 10/13/15/18/20, Difficulty 2–6, Fate +1..+5). Hráč hází sám a výsledek
  success/partial/fail zadá do briefu (`outcome`).
- **Prompt:** `briefPrompt.ts#buildBriefSection` → sekce „## Režie (závazné zadání pro tento beat)“ před „## Úkol“
  (`ScenePromptContext.briefSection`); bez výsledku hodu „doveď k hodu a ZASTAV SE“, s výsledkem „Výsledek NEMĚŇ“.
  `AiSuggestion.briefId` váže návrh na brief (`DirectorPanel.suggestionPending`).
- Testy: `test/director.test.ts` (puls, tabulky, builder, patch, prompt – bez DB), `test/directorService.test.ts` (Postgres, mock AI
  zachytává brief, consume → event). **Neověřeno s reálným modelem** – play‑test, zda Mistral respektuje „zastav se před hodem“.

### Ověřeno
- `npm.cmd run build` (shared, BE, FE) prochází; `npm.cmd run lint` – jen 1 pre-existující warning v `InputArea.tsx`.
- API smoke test (Node fetch skript – PowerShell mrší uvozovky v JSON, nepoužívat curl s inline JSON).
- Roundtrip s ručními úpravami „z Obsidianu“ (frontmatter i poznámky zůstaly, ruční repliky se načetly).
- Headless Edge render FE: hra, scény, postavy i portrét z `/vault/...` se zobrazí.
- Ve vaultu existují testovací hry („Testovací hra“, „Testovací hra 2“) – lze smazat.
- Postavy: API smoke test (create/409/portrét/alias ve scéně/rename vč. portrétu a wikilinků/migrace npcs/delete)
  + CDP test dialogu v headless Edge (předvyplnění nicku, Enter, 409 hláška, editace) – vše prošlo.
- Scény: API smoke test (create s popisem/409/obrázek scény/záznamy pod `<!-- entries -->`/rename souboru i obrázku/
  starý formát bez značky/odebrání obrázku/delete) + CDP test (povinný dialog u hry bez scén, Esc nezavře, vytvoření, ✏️ editace).
- Vypravěči: API smoke test (migrace legacy `dm` vč. přesunu `_dm.jpg`, parse `**DM**:` → narratorName null, create/409,
  setup výběr/404, zápis `**[[Jméno]]**:` do scény a zpětný parse, rename souboru + wikilinků + game.md, delete vynuluje
  aktuálního, nová hra bez vypravěče) – vše prošlo.
- Dějové nitě: API smoke test (create s defaulty/filtr neznámé postavy/wikilinky v souboru/409 case-insensitive/400 clock
  current>max/400 bez type/rename souboru se stejným id/propagace rename+delete postavy a scény/detail hry/delete/404) – prošlo.
  FE jen build + lint, headless klikací test neproběhl.
- Frakce: API smoke test (defaulty/kanonický pravopis parent/filtr neznámé postavy a vůdce/wikilinky + `<!-- secrets -->`
  v souboru/409/400 bez type/400 self-parent i cyklus/normalizace relations a thread.factions/rename souboru + propagace do
  relations, parentFaction, nití/rename+delete postavy → leader+characters/vymazání tajemství odstraní značku/delete vyčistí
  vazby/404/ruční soubor z Obsidianu) – prošlo. FE jen build + lint, klikací test neproběhl.
- Questy: API smoke test (~75 kontrol: defaulty/markdown s outcome+notes značkami/objectives id stabilní při update/
  409/400 bez type/400 prázdný cíl/400 self-parent i cyklus/rename souboru + propagace do parentQuest/rename+delete postavy,
  nitě, frakce/delete → child parent null/ruční soubor s cíli jako stringy/404) – prošlo. **CDP klikací test v headless Edge**
  (tab Questy, validace typu, cíle přes Enter, cyklování stavu, progress, řádek v panelu, rychlá změna stavu, editace,
  backlink v ThreadModal, bez chyb v konzoli) – prošlo.

## 4. Spuštění
```
cd c:\development\solo-rpg
npm.cmd run dev          # BE http://127.0.0.1:3001 + FE http://localhost:5173
```

## 5. Co je DALŠÍ na řadě
**Stav k 9. 12. 2026:** úklid (`docs/TASK_GRAPH_1_CLEANUP.md`) je hotový; další je **graf entit a dějové linky** –
`docs/ARCHITECTURE_ENTITY_GRAPH.md`, zadání `docs/TASK_GRAPH_2_CORE.md` → `docs/TASK_GRAPH_3_MODULES.md`. Celkový plán
je v `docs/ARCHITECTURE_V2.md` §6. Níže **historické** v1 nápady – nitě, frakce, questy, lore, Director i vestavěný
vypravěč z nich už v aplikaci nejsou, takže se neplní:
1. **AI vypravěč – další kroky:** ~~AI context builder pro nitě/frakce/questy/lokace/lore (oddělit `description` od `secrets`)~~ hotovo (krok 2);
   play‑test kroku 2 s reálným Mistralem a doladění vah v `contextBuilder.ts`; SSE streaming odpovědi;
   `ModelRouter` (přepínání modelů, mature flag); strukturované návrhy změn cílů/stavu questů a nití po scéně (krok 4).
2. **Další typy poznámek ve vaultu:** lokace (`locations/*.md`) – vazby na nitě, frakce (sídlo `headquarters`, území) a questy
   (přidat pole + hooky rename/delete jako u postav/scén). Rozšíření postav (typ PC/NPC, vztahy, backlinky „frakce/questy postavy“).
   **Quests – další krok:** vazba scéna → quest (Related Scenes), AI návrhy změn cílů/stavu po scéně (strukturované akce).
3. **Threads – další krok:** návrhy nití z AI shrnutí scén, automatika hodin (zatím záměrně ručně), backlinky
   „nitě této postavy“ v `CharacterModal`. **Factions:** AI context builder musí oddělovat `description` (veřejné) a `secrets` (jen AI vypravěč).
4. Případně `chokidar` sledování vaultu – nyní řeší `GameWatcher` + SSE.
4. ~~Git init monorepa~~ – hotovo, repo je na GitHubu.

## 6. Pracovní konvence z minulé session
- Odpovídat česky, stručně; komentáře v kódu česky.
- Před většími kroky krátce vysvětlit přístup; plán držet v todos.
- Po změnách vždy `npm.cmd run build` + `lint` z rootu; API testovat Node skriptem.
- Neměnit nesouvisející kód; FE styl: Tailwind, funkční komponenty, typy z `@solo-rpg/shared`.
