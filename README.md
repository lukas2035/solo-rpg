# Solo RPG

Monorepo pro správce sólového RPG hraní. Data (postavy, scény, repliky, vazby) jsou v **Postgresu** (lokálně v Dockeru),
obrázky ve složce `data/assets`. Hru lze kdykoli **exportovat do Obsidian vaultu** (Markdown + YAML frontmatter) nebo
z něj importovat. Plán dalšího vývoje je v [`docs/ARCHITECTURE_V2.md`](docs/ARCHITECTURE_V2.md).

## Struktura

| Složka | Popis |
|---|---|
| `solo-rpg-fe/` | React + Vite + Tailwind – herní UI |
| `solo-rpg-be/` | Fastify (Node + TypeScript) – lokální API, Postgres (Drizzle), assety na disku |
| `packages/shared/` | Sdílené typy a zod schémata (FE ↔ BE) |
| `data/` | Data Postgresu (`db/`) a obrázky (`assets/`) – gitignored, **tohle zálohuj** |
| `vault/` | Výchozí složka pro export/zálohy do Obsidianu (gitignored) |

## Spuštění (lokálně)

Požadavky: Node.js 22+, npm 10+ a **Docker Desktop** (Postgres běží v kontejneru).

```bash
npm install
cp solo-rpg-be/.env.example solo-rpg-be/.env   # lokální konfigurace BE (není v gitu)
npm run dev        # docker compose up -d (Postgres) + BE (http://127.0.0.1:3001) + FE (http://localhost:5173)
```

> Na Windows s vypnutým spouštěním PowerShell skriptů použij `npm.cmd`.

Užitečné příkazy:

```bash
npm run db:up / db:down                      # jen databáze
npm run import:vault -w solo-rpg-be -- --vault D:\cesta\k\vaultu [--game "Název"] [--replace]   # import her z Obsidian vaultu (v1)
npm run db:generate -w solo-rpg-be           # nová SQL migrace po změně src/storage/schema.ts (aplikuje se při startu)
npm test -w solo-rpg-be                      # integrační testy nad samostatnou DB solo_rpg_test (založí se sama)
npm run backup -- -Target D:\OneDrive\SoloRPG   # pg_dump + zip obrázků do dvou souborů
```

Konfigurace BE je v `solo-rpg-be/.env` (viz `.env.example`):

```
DATABASE_URL=postgres://solo:solo@localhost:5432/solo_rpg   # Postgres z docker-compose.yml
DATA_DIR=../data      # obrázky (assets/) – vedle dat DB
VAULT_PATH=../vault   # výchozí složka pro export/zálohy do Obsidianu – lze ji přepnout v prohlížeči (viz níže)
PORT=3001
OPENROUTER_API_KEY=   # klíč z https://openrouter.ai/keys – bez něj AI přes OpenRouter nepoběží
OPENROUTER_MODEL=mistralai/mistral-medium-3-5
MISTRAL_API_KEY=      # klíč z https://console.mistral.ai/api-keys
MISTRAL_MODEL=mistral-medium-latest
VENICE_API_KEY=       # klíč z https://venice.ai/settings/api (necenzurované modely)
VENICE_MODEL=venice-uncensored-1-2
```

V `.env` se zadávají jen API klíče providerů (`*_MODEL` je model předvyplněný u nové AI). Která AI se k čemu použije, se nastavuje
pro každou kampaň zvlášť tlačítkem 🧠 **Nastavení AI**:

- **Použití** – která AI je výchozí pro moduly (pokud modulu nepřiřadíš jinou), shrnuje scény a píše prózu – každé zvlášť
  pro běžné scény a pro scény s obsahem pro dospělé 🔞, aplikace mezi nimi přepíná sama podle scény. Korekce a prompty
  obrázků mají jednu AI pro všechny scény. Pod nimi jsou použití zapnutých modulů.
- **AI** – seznam AI kampaně (jméno, provider + model, označení „necenzurovaná“). Každá kampaň začíná se dvěma: *Necenzurovaná AI*
  (Venice AI / DeepSeek uncensored) pro scény 🔞 a *AI s restrikcemi* (OpenRouter / GPT-6.2 Sol) pro běžné scény a korekci.
- **Provideři** – informativní přehled providerů daných natvrdo v aplikaci (adresa API, stav klíče).
- **Historie a spotřeba** – každý požadavek na AI s tokeny a cenou.

**Jazyková korekce** textů od AI se zapíná v záložce Použití: vygenerovaný text opraví AI přiřazená korekci podle pokynu
v `solo-rpg-be/prompts/correction-prompt.md`.

### Složka pro export, zálohy

- Při prvním spuštění se aplikace zeptá na **složku Obsidian vaultu** – do ní se hry exportují a zálohují (každá hra =
  podsložka). Volba se uloží do `localStorage` prohlížeče (`solo-rpg:vault-path`); na úvodní stránce ji lze změnit
  („Změnit složku“ v zápatí). FE posílá cestu s každým požadavkem (hlavička `x-vault-path`, u SSE a obrázků query `?vault=`).
- Na Windows BE otevře nativní dialog pro výběr složky / „Uložit jako“ (přes PowerShell + WinForms); jinde se cesta zadává ručně.
- **Zálohovat hru** na úvodní stránce: vyber hru → dialog „Uložit jako“ s předvyplněným názvem
  `<hra> YYYY-MM-DD_HH-mm.zip` → hra se vyexportuje do vaultu a její složka se zabalí do zipu (`archiver`).
  Zálohu **všech** dat (DB dump + obrázky) dělá `npm run backup`.
- **Export hry do textu** – tlačítko 📤 v horní liště otevřené hry stáhne `<hra>.md`: jeden Markdown soubor
  s vypravěčem, postavami, místy (se stavem) a přepisem všech scén (včetně shrnutí).
  Jen text – obrázky se vynechají, wikilinky se převedou na prostý text. Hodí se jako kontext pro ChatGPT / Gemini.
  Poznámkové listy se přikládají podle připnutí k exportovaným scénám (nemá-li některá scéna žádný, jdou všechny);
  tlačítkem **📝 Poznámkové listy** v dialogu exportu lze ručně přidat i další.
- **Import odehraného textu** – tlačítko 📥 v horní liště otevře dialog, kam vložíš přepis ze schránky (např. z Notionu).
  Repliky ve tvaru `**Jméno**: text` nebo `**Jméno:** text` (tučné nevadí) se rozdělí podle mluvčích a připíší na konec
  aktuální scény; jména se párují na postavy hry (celé jméno, přezdívka i křestní jméno) a vypravěče. Když jméno sedí na
  víc postav (dvě Kláry), dialog je vypíše a nechá tě vybrat, o kterou jde – do té doby se nic neuloží. Řádky bez jména navazují na
  předchozí repliku jako víceřádkový markdown, neznámé tučné jméno vytvoří dočasnou postavu (v pásu postav ji můžeš uložit).

### Vypravěč a AI ve scénách

Jádro žádného AI vypravěče nemá (vestavěný vypravěč 🤖 byl odstraněn 9. 12. 2026, viz
[`docs/TASK_GRAPH_1_CLEANUP.md`](docs/TASK_GRAPH_1_CLEANUP.md)). AI ve scénách dodávají **moduly** zapínané v 🧩 Moduly
([`modules/README.md`](modules/README.md)):

- **🗣️ Tah vypravěče** (`modules/narrator-turn`) – AI odehraje další krok hrané scény za vypravěče a postavy hrané AI.
  Spouští se tlačítkem „Tah vypravěče“ / „Tah s pokynem“ u psaní nebo Enterem v prázdném políčku; tah se vloží rovnou
  do scény a repliku tahu jde přegenerovat 🔁. Podrobnosti v [README modulu](modules/narrator-turn/README.md).
- Další generátory jsou v nabídce ✨ v liště scény (🌅 Začátek scény, Náhodná tabulka…).
- Kampaň má **jediného vypravěče**. Jeho jméno (Storyteller, GM…; výchozí „Vypravěč“) se nastavuje v ⚙️ Nastavení
  kampaně a pod ním jde vypravěč do AI, do Obsidianu i do všech exportů; tamtéž je i jeho portrét.
- Kdo z postav scény hraje AI, se volí v dialogu scény (✏️) – 🤖 u vybrané postavy. Tamtéž je **zadání scény pro AI**
  (atmosféra a typ scény), které dostane každý generátor v té scéně. Texty od AI mají značku 🤖 AI.
- **📞 Na dálku**: postava, která ve scéně jen telefonuje, píše zprávy apod. a na jejím místě není. Přepíná se u postavy
  v horním pásu (po najetí myší) nebo v dialogu scény (✏️); AI pak ví, že na místě není. Do další scény se nepřenáší.
  Přepínač jde pro celou kampaň schovat v ⚙️ Nastavení kampaně (výchozí je zapnutý).
- Když postava ze scény odejde, jde ji v pásu odebrat (✕). Ve hrané scéně zůstává mezi účastníky, pokud v ní něco řekla
  (shrnutí, graf, export). Próza repliky nemá, tam se počítá jen seznam postav.
- **🚫 Mimo příběh**: zaškrtávátko v dialogu scény (✏️) pro test, odbočku nebo pokus, který na hru nemá vliv. Taková
  scéna se neukončuje (nehlásí ⚠️, hromadné ukončení ji přeskočí), aktualizace grafu ji nezpracuje a AI ji
  nebere do kontextu (poslední scény linky, předchozí scéna pro prompt obrázku). V seznamu scén má 🚫.
- **Ukončení scény** = uložení jejího shrnutí. Scéna, která má text a nemá aktuální shrnutí (žádné, nebo zastaralé –
  do scény se od shrnutí dopsalo), je **neukončená**: v seznamu scén má ⏳, je‑li to právě hraná (poslední) scéna,
  jinak ⚠️. Ukončuje se:
  - **🏁 v pásu scény** (jen u neukončené scény) – AI napíše shrnutí (u scény s výchozím názvem „Scéna N“ navrhne
    i název), zkontroluješ ho a uložíš;
  - **při založení nové scény (+)**, je‑li poslední scéna neukončená – dialog nabídne „Ukončit a pokračovat“ (shrnutí,
    uložení, pak dialog nové scény) nebo „Pokračovat bez ukončení“;
  - **🏁 Ukončit starší scény (N)** v pásu scény – hromadně všechny neukončené kromě právě hrané; shrnutí od AI se
    uloží rovnou, bez kontroly.

  Kampaň hraná čistě sólo může v nastavení kampaně (🎬 Nové scény) vypnout **„Hlídat ukončení scén“**: zmizí značky
  ⏳/⚠️, 🏁 v pásu scény, dotaz před novou scénou i hromadné ukončení – hraje se bez jakýchkoli upozornění.

  Uložené shrnutí spustí moduly navázané na shrnutí scény – „Aktualizace grafu“ podle něj zaktualizuje graf (je‑li
  v jejím nastavení zapnuté „Aktualizovat graf po shrnutí scény“).
- **Shrnutí děje scény**: dialog scény (✏️) má víceřádkové markdown pole „Shrnutí děje scény“ – rychlý kontext pro tebe
  i AI. Tlačítko „🤖 Shrnout pomocí AI“ pošle přepis scény AI přiřazené shrnutí (u 🔞 scén shrnutí pro dospělé)
  s promptem `prompts/scene-summary-prompt.md` (`AI_SUMMARY_PROMPT_PATH`) a výsledek vloží do pole (scéně s výchozím
  názvem „Scéna N“ navrhne i název); uloží se až tlačítkem „Uložit“ (v exportu do Obsidianu za značkou `<!-- summary -->` v souboru scény).
- **Kostky a pravidla pod příběhem**: v ⚙️ Nastavení kampaně (Upravit pravidla…) se otevře dialog s markdown popisem pravidlového systému,
  který pod příběhem používáš (VtM 5e, D&D 5e, Fate…, případně vlastní tabulka pro výklad orákula). Ke shrnutí scény
  i do textového exportu hry (📤) jdou pravidla vždy spolu s promptem `prompts/rules-prompt.md` (`AI_RULES_PROMPT_PATH`),
  který vysvětluje, že si házíš kostkami jako orákulem. Zda je dostane i generátor modulu, je nastavení modulu
  (např. „posílat pravidla hry“ u Tahu vypravěče). V exportu do Obsidianu je popis v `game.md` za značkou `<!-- rules -->`.

### Herní sezení (stopky)

- ⏱️ v horním pásu otevře dialog sezení: **stopky** (spustit / pauza / pokračovat / reset), **zábavnost 0–10 po půl stupních**
  (hvězdičky nebo posuvník) a nepovinný **popis**, jak sezení bavilo. Sezení není vázané na scénu – běží v reálném čase,
  přežije zavření dialogu i obnovení stránky (localStorage per hra); tlačítko svítí zeleně za běhu, oranžově v pauze.
- „🏁 Ukončit a uložit sezení“ zapíše datum, délku, hodnocení a popis do `sessions.md` ve složce hry a stopky vynuluje. V dialogu je
  i historie všech sezení (celkový čas, průměrná zábavnost, úprava hodnocení/popisu, smazání).

Další příkazy: `npm run build` (typecheck + build všech workspaces), `npm run lint` (oxlint FE).

## Struktura vaultu

```
vault/
└── <Název hry>/
    ├── game.md              # nastavení hry (frontmatter) + volné poznámky
    ├── sessions.md          # herní sezení (stopky): souhrn + blok na sezení (začátek, konec, délka v s, zábavnost, popis)
    ├── characters/<Celé jméno>.md  # jedna postava (PC i NPC) = jeden soubor (frontmatter + markdown poznámky)
    ├── narrators/<Jméno>.md  # jediný vypravěč kampaně (soubor podle jeho jména) – markdown popis, portrét
    ├── locations/<Název>.md # místa – hierarchie (`parentLocation`), obrázek; tělo = stav místa
    ├── notes/<Název>.md     # poznámkové listy (připínají se ke scénám)
    ├── portraits/           # portréty postav podle celého jména; portraits/narrators/ = vypravěč, portraits/locations/ = obrázky míst
    ├── backgrounds/         # pozadí hry + obrázky scén (podle názvu scény)
    ├── illustrations/, textures/, sounds/  # obrázky, textury a zvuky z prózy
    └── scenes/001 - Název.md  # scény = popis + záznamy příběhu
```

Formát scény (frontmatter `title`, `image`, `characters` = wikilinky postav přítomných ve scéně; tělo = markdown popis, volitelně značka `<!-- summary -->` + shrnutí děje, značka `<!-- entries -->`, záznamy):

```markdown
Popis scény v markdownu (upravuje se v dialogu scény i v Obsidianu).

<!-- summary -->

Shrnutí děje scény (ručně nebo od AI) – co se stalo, klíčové body, otevřené otázky.

<!-- entries -->

<!-- entry id="1700000000000" ts="1700000000000" -->
**[[Aria Stormwind|Aria]]**: Jednořádková replika postavy.

<!-- entry id="1700000000001" ts="1700000000001" -->
**[[Kronikář|DM]]**:
Víceřádkový markdown vypravěče.
```

Postavy jsou wikilinky na soubory v `characters/` (celé jméno) s aliasem = nickname, vypravěč wikilink na svůj soubor
v `narrators/` s aliasem = jméno vypravěče kampaně (`narratorName` v `game.md`). Můžeš dopisovat záznamy
i ručně v Obsidianu (`**[[Celé jméno]]**: text` nebo `**Nickname**: text`) – aplikace změnu souborů zaznamená
(BE sleduje složku hry) a nabídne tlačítko „Načíst aktuální stav“.
Soubor scény bez značky `<!-- entries -->` se čte celý jako záznamy (starý formát); záznamy `**DM**:` / `**Vypravěč**:` / `**<jméno vypravěče kampaně>**:`
se čtou jako vypravěč kampaně.
Každá kampaň má právě jednoho vypravěče – vzniká s kampaní, nejde přidat další ani ho smazat. Starší vault s více
soubory v `narrators/` se při importu bere jako jeden vypravěč (soubor se jménem vypravěče kampaně, jinak první).
Starší hry s `dm` v `game.md` se při otevření automaticky převedou na soubor v `narrators/`.
Aplikace při zápisu zachovává vlastní frontmatter klíče a tělo poznámek u postav i hry.
Přejmenování postavy v aplikaci přejmenuje soubor, portrét i odkazy ve scénách; přejmenování scény
přejmenuje její soubor i obrázek.
Pořadí scén určuje frontmatter `order` (= prefix `001 - ` v názvu souboru). V dialogu scény lze zvolit **pozici v příběhu** –
novou scénu vložit před libovolnou stávající nebo existující scénu přesunout; následující scény se automaticky přečíslují
(přepíší se jejich soubory, `id` zůstává). Po smazání scény se mezera v číslování také zaplní.

### Graf entit a dějové linky

Kampaň vede **graf entit** čtyř druhů: postava, **dějová linka**, místo a ostatní (firma, klan, předmět…). Každá
entita má jméno, další jména, **stav** (jak na tom teď je – čte ho AI), poznámky hráče, obrázek a **tajemství**
(co ví jen vypravěč, skryté za „Odkrýt“). Entity spojují **vazby s větou** („zadal Markovi práci“); linka a místo
mohou mít nadřazenou linku / místo. Scéna patří nejvýš do jedné linky a k jednomu místu. Návrh:
`docs/ARCHITECTURE_ENTITY_GRAPH.md`, popis jádra: `docs/ARCHITECTURE_V2.md` §3.4.

- **Prohlížeč grafu** (🕸 v liště postav): záložky Dějové linky / Postavy / Místa / Ostatní, hledání i podle dalších
  jmen, linky a místa jako strom. Detail entity: pole, vazby, dílčí linky / podřízená místa, scény, Smazat, Sloučit
  s…, záložka **Historie** (Vrátit, Obnovit tuto verzi). 🕘 otevře historii změn celé kampaně.
- **Linka nové scény**: nová scéna (dialog ✏️) přebírá linku poslední scény, pokud není uzavřená (jinak žádnou);
  místo a postavy přebírá z poslední scény taky. Za aktuální linku (zvýrazněnou v grafu a na mapě) se bere linka
  aktuální scény. Linku jde uzavřít.
- **🧩 Entita do scény:** založí postavu, místo nebo ostatní (nebo připojí existující) rovnou k lince scény s větou.
- **Dialog scény:** výběr linky a „＋ Nové místo…“; výběr postav nabízí nejdřív postavy linky scény.
- **Přehled shrnutí scén:** u scény její linka, filtr „jen bez linky“, zaškrtávání (Shift = úsek) a „Přiřadit linku“.

Každá změna grafu (i ruční) se zapisuje do historie a jde vrátit. Graf sám nic nevynucuje – kampaň bez entit se hraje
jako dřív. Dějové nitě, frakce, questy a lore byly v úklidu 9. 12. 2026 odstraněny; místo z nich má název, nadřazené
místo, obrázek, stav a nově i další jména, tajemství a vazby. Do vaultu se místa exportují takto:

```yaml
---
id: location-1700000000000
title: Laern
parentLocation: '[[Severní kontinent]]'   # nadřazené místo, nebo null (podřízená se dopočítávají)
image: portraits/locations/Laern.png
---

Stav místa – jak to tam teď vypadá.
```

Nadřazené místo nesmí být místo samo ani vytvořit cyklus (400). Přejmenování / smazání místa se propíše do
`parentLocation` ostatních míst i do `location` scén.

## API (výběr)

```
GET/POST      /api/games
GET/PATCH/DEL /api/games/:game
PUT           /api/games/:game/setup
POST/PUT/DEL  /api/games/:game/characters[/:id]
PUT           /api/games/:game/narrator          ({ description?, image? } – jediný vypravěč kampaně; jméno = narratorName v nastavení)
GET/POST/PUT/DEL /api/games/:game/locations[/:id] ({ title, parentLocation?, image?, state? } – starší API míst; UI používá API grafu)
GET           /api/games/:game/graph             (snímek grafu: entity bez textu tajemství, vazby)
POST/PATCH/DEL /api/games/:game/graph/entities[/:id] (+ GET …/:id/secret, POST …/:id/merge { removeId }; duplicitní jméno → 409 + existingId)
PUT/DEL       /api/games/:game/graph/links/:a/:b ({ note } – vazba s větou)
PUT           /api/games/:game/graph/scenes/storyline ({ sceneIds, storylineId | null } – hromadné přiřazení linky)
GET           /api/games/:game/graph/changes     (historie; ?entityId&sceneId&runId&beforeId&limit&reveal=1)
POST          /api/games/:game/graph/changes/:id/revert | …/restore { side } | …/graph/runs/:run/revert
GET/POST/PUT/DEL /api/games/:game/notes[/:id]    (poznámkové listy; obsah GET/PUT …/notes/:id/doc)
GET/POST/PUT/DEL /api/games/:game/sessions[/:id] ({ startedAt, durationSeconds, fun (0–10 po 0,5), description? }) – herní sezení
POST          /api/games/:game/assets            (multipart: kind portrait|narrator|location|background|scene|illustration|texture, ownerName?, file)
POST          /api/games/:game/assets/from-url   ({ kind, url, ownerName? })
GET/POST      /api/games/:game/scenes            (POST: { title, description?, image?, characters?, location?, aiCharacters?, aiPrompt?, … })
GET/PUT/PATCH/DEL /api/games/:game/scenes/:scene (PUT = záznamy, PATCH = název/popis/shrnutí/obrázek/postavy/místo/zadání pro AI)
POST          /api/games/:game/scenes/:scene/summary (AI shrnutí děje scény, nic neukládá; → { summary, title, raw })
…             /api/games/:game/modules/…         (stav, data a routy modulů – docs/ARCHITECTURE_MODULES.md)
GET           /api/games/:game/generation/runs[/:runId] (běhy generování se stopou – docs/ARCHITECTURE_AI_GENERATION.md §6.4)
GET           /api/games/:game/events            (SSE – změny souborů hry provedené mimo aplikaci)
POST          /api/games/:game/backup            ({ targetPath } – zip celé složky hry; → { path, bytes })
GET/PUT       /api/vault                         (aktuální složka s hrami; PUT { path, create? } ji přepne)
GET           /api/ai/providers                  (provideři dané natvrdo: adresa API, stav klíče – informativní)
GET/PUT       /api/games/:game/ai                (AI kampaně: seznam AI + přiřazení k použitím + zapnutí korekce)
GET           /api/ai/providers/:id/models       (katalog modelů providera – nápověda k výběru modelu)
GET           /api/ai/requests                   (historie všech AI požadavků: tokeny, cena, doba + souhrny spotřeby; ?limit=&before=)
POST          /api/system/pick-folder            ({ title?, initialPath? } – nativní výběr složky, jen Windows; → { path | null })
POST          /api/system/pick-save-file         ({ title?, fileName, initialDir?, extension? } – nativní „Uložit jako“; → { path | null })
GET           /vault/<Hra>/<cesta>                (statické soubory z aktuální složky s hrami)
```

## Další kroky (plán)

- Moduly nad grafem entit: aktualizace grafu pomocí AI a kontext pro generátory z dějových linek –
  [`docs/ARCHITECTURE_ENTITY_GRAPH.md`](docs/ARCHITECTURE_ENTITY_GRAPH.md), zadání `docs/TASK_GRAPH_3_MODULES.md`
- Cloudový `StorageProvider` (databáze/S3) a účty uživatelů
