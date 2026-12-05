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
AI_PROMPT_PATH=prompts/scene-prompt.md   # výchozí prompt pro vedení scény (uprav si ho podle sebe)
```

V `.env` se zadávají jen API klíče providerů (`*_MODEL` je model předvyplněný u nové AI). Která AI se k čemu použije, se nastavuje
pro každou kampaň zvlášť tlačítkem 🧠 **Nastavení AI**:

- **Použití** – která AI píše za vypravěče ve hraných scénách, shrnuje běžné scény, shrnuje scény s obsahem pro dospělé 🔞,
  vybírá kontext, píše prózu a dělá korekci.
- **AI** – seznam AI kampaně (jméno, provider + model, označení „necenzurovaná“). Každá kampaň začíná se dvěma: *Necenzurovaná AI*
  (Venice AI / DeepSeek uncensored) pro psaní a shrnutí 🔞 scén a *AI s restrikcemi* (OpenRouter / GPT-6.2 Sol) pro shrnutí běžných scén a korekci.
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
  s vypravěči, postavami, lokacemi, frakcemi, questy, nitěmi, lore a přepisem všech scén (včetně shrnutí a tajemství).
  Jen text – obrázky se vynechají, wikilinky se převedou na prostý text. Hodí se jako kontext pro ChatGPT / Gemini.
  Poznámkové listy se přikládají podle připnutí k exportovaným scénám (nemá-li některá scéna žádný, jdou všechny);
  tlačítkem **📝 Poznámkové listy** v dialogu exportu lze ručně přidat i další.
- **Import odehraného textu** – tlačítko 📥 v horní liště otevře dialog, kam vložíš přepis ze schránky (např. z Notionu).
  Repliky ve tvaru `**Jméno**: text` nebo `**Jméno:** text` (tučné nevadí) se rozdělí podle mluvčích a připíší na konec
  aktuální scény; jména se párují na postavy hry (celé jméno, přezdívka i křestní jméno) a vypravěče. Když jméno sedí na
  víc postav (dvě Kláry), dialog je vypíše a nechá tě vybrat, o kterou jde – do té doby se nic neuloží. Řádky bez jména navazují na
  předchozí repliku jako víceřádkový markdown, neznámé tučné jméno vytvoří dočasnou postavu (v pásu postav ji můžeš uložit).

### AI vypravěč (OpenRouter)

- 🤖 v horním pásu otevře nastavení AI pro **aktuální scénu**: zapnutí, rozdělení postav scény na „hraju já“ / „hraje AI“,
  volitelný **doplňující popis situace** (shrnutí jen pro AI, vloží se za popis scény) a tlačítko „Nechat AI pokračovat“.
  Ukládá se do frontmatteru scény (`ai`, `aiCharacters`, `aiPrompt`); nová scéna dědí z poslední zapnutí a AI postavy (ne popis).
- Kampaň má **jednoho vypravěče s jedním jménem** (🎭 → políčko „Jméno vypravěče“: DM, Storyteller, GM…; výchozí „Vypravěč“).
  Pod tímto jménem jde vypravěč do AI, do Obsidianu i do všech exportů. Jednotliví vypravěči v seznamu pod ním jsou jen
  jeho **styly** – ve hrané scéně se zobrazí jako „Jméno vypravěče + jméno stylu“ (např. `DM Seduction`) s portrétem stylu;
  styl, jehož jméno názvem vypravěče už začíná (`DM`, `DM seduction`), se nezdvojuje. V próze se vkládá jen jméno vypravěče.
- Odpovídá vždy **vypravěč (styl) aktuální scény** (🎭; ukládá se per scéna, nová scéna ho dědí z předchozí). Každý má vedle popisu i vlastní **AI prompt** (v souboru za značkou
  `<!-- ai-prompt -->`), který se připojí na konec požadavku.
- Požadavek = `prompts/scene-prompt.md` (system) + postavy hráče a AI s popisy + popis scény + celý dosavadní průběh scény
  (formát jako 📋 kopírování) + prompt vypravěče. Odpověď ve tvaru `Jméno: text` se rozparsuje na záznamy a uloží do scény.
- V AI módu se vypravěč nespouští automaticky – vpravo od záložky vypravěče je tlačítko **🤖 AI pokračuje**, které nechá
  AI napsat další text do scény (počká na uložení tvého posledního záznamu). Stejný efekt má Enter v prázdném zadávacím
  políčku. AI postavy jsou v pásu označené 🤖 AI.
- **✍️ Zadat prompt** (vedle „AI pokračuje“): dialog s markdown políčkem pro jednorázový pokyn vypravěči („nech vejít
  cizince, neprozrazuj kdo to je“). Pokyn platí jen pro toto volání; po přijetí první repliky se zapíše do scény jako
  záznam **💬 Prompt AI** (není součást příběhu – AI ho příště nevidí, do exportu ani kopírování markdownu nejde).
  Při odmítnutí návrhu s novým pokusem můžeš prompt upravit nebo smazat. Zaškrtávátko **💬 Prompty** v liště scény prompty
  mezi texty skryje/zobrazí. Texty vygenerované AI mají při editaci ikonku 🤖 AI; tooltip ukáže začátek promptu, pokud nějaký byl.
- **Schvalování textů od AI** (dialog 🤖 AI, per scéna, dědí se do nové): **📋 Panel** – každá replika v panelu pod příběhem
  s možností upravit text a mluvčího; **📝 V textu** – replika se ukáže rovnou jako běžný text ve scéně s tlačítky
  Přijmout / Odmítnout / Znovu pod ním, fokus je na Přijmout (stačí Enter); **⚡ Automaticky** – vše se bez schvalování
  rovnou zapíše do scény.
- **Shrnutí děje scény**: dialog scény (✏️) má víceřádkové markdown pole „Shrnutí děje scény“ – rychlý kontext pro tebe
  i AI. Tlačítko „🤖 Shrnout pomocí AI“ pošle přepis scény stejnému modelu s promptem `prompts/scene-summary-prompt.md`
  (`AI_SUMMARY_PROMPT_PATH`) a výsledek vloží do pole; uloží se až tlačítkem „Uložit“ (do souboru scény za značku `<!-- summary -->`).
- **Kostky a pravidla pod příběhem**: tlačítko 🎲 v horní liště otevře dialog s markdown popisem pravidlového systému,
  který pod příběhem používáš (VtM 5e, D&D 5e, Fate…, případně vlastní tabulka pro výklad orákula). Zda se popis posílá
  AI vypravěči, nastavíš **pro každou scénu zvlášť** v dialogu 🤖 AI (zaškrtávátko „Posílat informace o kostkách
  a pravidlech AI vypravěči“, nová scéna ho dědí z předchozí). Týká se jen generování nových textů vypravěče ve scéně
  řízené AI: se zapnutým přepínačem se k požadavku připojí prompt `prompts/rules-prompt.md` (`AI_RULES_PROMPT_PATH`)
  vysvětlující, že si házíš kostkami jako orákulem a výsledky zapisuješ do textu, plus tvůj popis pravidel. S vypnutým
  přepínačem se vypravěči o kostkách neposílá vůbec nic (čistě příběhové scény). Ke shrnutí scény i do textového exportu
  hry (📤) jdou pravidla vždy – export používá stejný text (`rules-prompt.md` + tvůj popis) jako AI, takže úprava souboru
  se projeví i v něm.
  Popis se ukládá do `game.md` za značku `<!-- rules -->` (tvé poznámky nad ní zůstávají), přepínač do scény jako `rulesInAi`.
- **Režim AI scény**: v dialogu 🤖 AI zvolíš pro každou scénu **📜 Základní** (vypravěč dostane jen svůj prompt, postavy,
  popis scény a její průběh – bez kontextu kampaně a bez režie) nebo **🎬 Pokročilá** (kontext z ostatních scén, panel
  Režie, události přes více beatů, puls kampaně). V pokročilém režimu dialog ukazuje i probíhající událost, přijaté
  beaty a připravený brief. Nová scéna dědí režim z předchozí, první scéna nové hry je základní; události se vážou
  ke konkrétní scéně a do další se nepřenášejí.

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
    ├── narrators/<Jméno>.md  # vypravěči (styly jediného vypravěče kampaně) – jméno + markdown popis; styl scény je ve frontmatteru scény (`narrator: [[Jméno]]`)
    ├── threads/<Název>.md   # dějové nitě (threads) – otevřené komplikace, hrozby, záhady… (frontmatter + markdown popis)
    ├── factions/<Název>.md  # frakce – organizace ve světě (frontmatter + markdown popis, tajemství za `<!-- secrets -->`)
    ├── locations/<Název>.md # lokace – hierarchická místa světa (`parentLocation`), popis + tajemství za `<!-- secrets -->`
    ├── lore/<Název>.md      # lore – encyklopedie světa (historie, legendy, náboženství…), obsah + skutečná pravda za `<!-- secrets -->`
    ├── portraits/           # portréty postav podle celého jména; portraits/narrators/ = vypravěči, portraits/factions/ = emblémy frakcí, portraits/locations/ = obrázky lokací
    ├── backgrounds/         # pozadí hry + obrázky scén (podle názvu scény)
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

Postavy jsou wikilinky na soubory v `characters/` (celé jméno) s aliasem = nickname, vypravěči wikilinky na soubory
v `narrators/` s aliasem = jméno vypravěče kampaně (`narratorName` v `game.md`) – v Obsidianu se tak všude zobrazí
jednotně (např. „DM“), odkaz přitom vede na konkrétní styl. Můžeš dopisovat záznamy
i ručně v Obsidianu (`**[[Celé jméno]]**: text` nebo `**Nickname**: text`) – aplikace změnu souborů zaznamená
(BE sleduje složku hry) a nabídne tlačítko „Načíst aktuální stav“.
Soubor scény bez značky `<!-- entries -->` se čte celý jako záznamy (starý formát); záznamy `**DM**:` / `**Vypravěč**:` / `**<jméno vypravěče kampaně>**:`
se čtou jako vypravěč bez souboru.
Nová hra nemá žádného vypravěče – vytvoří se tlačítkem „Zadat vypravěče“ (bez vypravěče nelze psát jeho text).
Starší hry s `dm` v `game.md` se při otevření automaticky převedou na soubor v `narrators/`.
Aplikace při zápisu zachovává vlastní frontmatter klíče a tělo poznámek u postav i hry.
Přejmenování postavy v aplikaci přejmenuje soubor, portrét i odkazy ve scénách; přejmenování scény
přejmenuje její soubor i obrázek.
Pořadí scén určuje frontmatter `order` (= prefix `001 - ` v názvu souboru). V dialogu scény lze zvolit **pozici v příběhu** –
novou scénu vložit před libovolnou stávající nebo existující scénu přesunout; následující scény se automaticky přečíslují
(přepíší se jejich soubory, `id` zůstává). Po smazání scény se mezera v číslování také zaplní.

### Dějové nitě (threads)

Dějová nit je otevřená nitka příběhu, která může později něco způsobit – komplikace, hrozba, záhada, příležitost,
závazek nebo vztah. Panel 🧵 v horním pásu zobrazí otevřené nitě (skryté / aktivní / eskalované), vyřešené a vyhaslé jsou
sbalené v archivu; filtrovat lze podle typu, stavu, horizontu a jistoty, hledat podle názvu. Stav a hodiny (±1) se mění
přímo v seznamu, klik na název otevře detail.

```yaml
---
id: thread-1700000000000
title: Kamera u Phoenixu
type: complication        # complication | threat | mystery | opportunity | obligation | relationship
status: latent            # latent | active | escalated | resolved | expired
horizon: short-term       # immediate | short-term | long-term
certainty: unresolved     # confirmed | unresolved (zatím není jisté, zda se to ve fikci opravdu stalo)
revealCondition: Někdo si prohlédne záznam z kamery.   # jen popis, nic se neděje automaticky
clock:                    # volitelné hodiny postupu/eskalace, ručně spravované
  current: 1
  max: 4
characters:
  - '[[Marek Novák]]'
scene: '[[Vloupání]]'     # scéna, ve které nit vznikla (volitelné)
---

Markdown popis nitě – co představuje a proč vznikla.
```

Hodnoty výčtů jsou v souboru stabilní anglické klíče, UI zobrazuje české popisky. Vazby jsou wikilinky podle názvu
(stejně jako u scén); přejmenování/smazání postavy nebo scény se do nití propíše automaticky. Přejmenování nitě
přejmenuje soubor, `id` zůstává. Zpětné vazby (postava → nitě) se dopočítávají, nikam se neduplikují.
Nit může mít i `factions: ['[[Název frakce]]']` – frakce pak na svém detailu zobrazí související nitě.

### Frakce (factions)

Frakce je organizovaná síla ve světě – stát, cech, kult, gang, klan, tajná společnost… Záložka 🏴 v postranním
panelu (vedle nití) ukazuje aktivní frakce s postojem k družině (rychle měnitelný v seznamu), vůdcem, nadřazenou frakcí
a počtem otevřených nití; neaktivní/rozpuštěné/zničené jsou sbalené. Filtry podle typu, stavu a postoje.
Typ `group` (👥 Volná skupina / parta) je odlehčená varianta pro neformální partu („Markovi kamarádi“): formulář
nabízí jen název, obrázek, členy, popis a tajemství; vůdce, hierarchie, cíle a vztahy se skrývají a ukládají prázdné.

```yaml
---
id: faction-1700000000000
title: Pražská Camarilla
type: political            # political | military | religious | criminal | commercial | clan | secret | supernatural | group | other
status: active             # active | dormant | disbanded | destroyed | unknown
stance: tense              # postoj k družině: allied | friendly | neutral | tense | hostile | unknown
leader: '[[Kníže Pražský]]'        # existující postava, nebo null
parentFaction: '[[Camarilla]]'     # nadřazená frakce, nebo null (podfrakce se dopočítávají)
goals:                     # obecné záměry organizace (prosté texty, v pořadí)
  - Udržet Maškarádu
characters:                # důležité postavy
  - '[[Marek Novák]]'
relations:                 # vztahy k jiným frakcím – uložené jen u frakce, kde vznikly
  - faction: '[[Anarchové]]'
    stance: hostile
    note: Boj o vliv nad městem.
emblem: portraits/factions/Pražská Camarilla.png
---

Veřejný markdown popis – co frakce je, kde působí, jakou má roli.

<!-- secrets -->

Tajemství: pravda kampaně, kterou družina nemusí znát (do budoucna dostupné jen AI vypravěči).
```

Druhá strana vztahu ho vidí jako „příchozí“ (jen pro čtení, s odkazem na zdrojovou frakci) – jeden vztah = jeden
záznam. Nadřazená frakce nesmí být frakce sama ani vytvořit cyklus (400). Přejmenování/smazání postavy se propíše do
`leader`/`characters`, přejmenování/smazání frakce do `parentFaction`, `relations` ostatních frakcí a `factions` nití.

### Lokace (locations)

Lokace je fyzické místo ve světě – kontinent, region, ostrov, město, čtvrť, budova, dungeon, divočina, památka… Záložka 📍
v postranním panelu bez filtru zobrazuje lokace jako strom (odsazení podle hloubky), s filtrem plochý seznam; hledat lze
podle názvu, filtrovat podle typu a stavu, stav se mění přímo v seznamu. Detail ukazuje breadcrumb od kořene
(`Severní kontinent → Laern → Starý přístav`), nadřazenou lokaci, podřízené lokace (s tlačítkem „Podřízená lokace“) a
dopočítané vazby: scény, questy, nitě, frakce a lore, které na lokaci odkazují. Vazby vlastní druhá strana
(`locations: ['[[Laern]]']` u nitě/questu/frakce, `location: '[[Laern]]'` u scény) – lokace sama drží jen rodiče.

```yaml
---
id: location-1700000000000
title: Laern
type: city                 # continent | region | island | city | town | village | district | building | dungeon | wilderness | landmark | other
status: visited            # unknown (postavy ji ještě neobjevily) | known | visited | abandoned | destroyed
parentLocation: '[[Severní kontinent]]'   # nadřazená lokace, nebo null (podřízené se dopočítávají)
image: portraits/locations/Laern.png
---

Veřejný markdown popis – jak místo vypadá, kdo tam žije.

<!-- secrets -->

Tajemství místa, které postavy nemusí znát.
```

Nadřazená lokace nesmí být lokace sama ani vytvořit cyklus (400). Přejmenování/smazání lokace se propíše do
`parentLocation` ostatních lokací, `locations` nití, questů, frakcí a lore i `location` scén.

### Lore

Lore je encyklopedie světa – historie, legenda, náboženství, kultura, magie, kosmologie, politika, událost, proroctví.
Není to úkol ani hrozba, ale informace. Záložka 📖 hledá v názvu i obsahu, filtruje podle typu, znalosti a pravdivosti;
obě osy se mění přímo v seznamu. Dvě nezávislé osy: `knowledge` (co o tom postavy vědí: unknown | rumored | known)
a `truth` (je to skutečně pravda: unknown | confirmed | partial | debunked) – legenda může být `known` + `debunked`.

```yaml
---
id: lore-1700000000000
title: Velký požár Laernu
type: history              # history | legend | religion | culture | magic | cosmology | politics | event | prophecy | other
truth: confirmed           # unknown | confirmed | partial | debunked (záměrně ne true/false – YAML by četl boolean)
knowledge: rumored         # unknown | rumored | known
characters: []
locations:
  - '[[Laern]]'
factions:
  - '[[Přístavní cech]]'
quests: []
threads:
  - '[[Pohřešovaní lidé]]'
---

Obsah tak, jak je znám ve světě.

<!-- secrets -->

Skutečná pravda – co se opravdu stalo.
```

Vazby vlastní záznam lore; postava, lokace, frakce, quest i nit na svém detailu zobrazí související lore
(dopočítané). Přejmenování/smazání kterékoli z těchto entit se do lore propíše automaticky.

## API (výběr)

```
GET/POST      /api/games
GET/PATCH/DEL /api/games/:game
PUT           /api/games/:game/setup
POST/PUT/DEL  /api/games/:game/characters[/:id]
POST/PUT/DEL  /api/games/:game/narrators[/:id]   ({ name, description?, image? })
GET/POST/PUT/DEL /api/games/:game/threads[/:id]  ({ title, type, status?, horizon?, certainty?, revealCondition?, clock?, characters?, scene?, factions?, description? })
GET/POST/PUT/DEL /api/games/:game/factions[/:id] ({ title, type, status?, stance?, leader?, parentFaction?, goals?, characters?, relations?, emblem?, description?, secrets?, locations? })
GET/POST/PUT/DEL /api/games/:game/locations[/:id] ({ title, type, status?, parentLocation?, image?, description?, secrets? })
GET/POST/PUT/DEL /api/games/:game/lore[/:id]     ({ title, type, truth?, knowledge?, characters?, locations?, factions?, quests?, threads?, content?, secrets? })
GET/POST/PUT/DEL /api/games/:game/sessions[/:id] ({ startedAt, durationSeconds, fun (0–10 po 0,5), description? }) – herní sezení v sessions.md
POST          /api/games/:game/assets            (multipart: kind portrait|narrator|faction|location|background|scene, ownerName?, file)
POST          /api/games/:game/assets/from-url   ({ kind, url, ownerName? })
GET/POST      /api/games/:game/scenes            (POST: { title, description?, image?, characters?, location?, ai?, aiCharacters? })
GET/PUT/PATCH/DEL /api/games/:game/scenes/:scene (PUT = záznamy, PATCH = název/popis/shrnutí/obrázek/postavy/lokace/AI nastavení)
POST          /api/games/:game/scenes/:scene/ai  ({ prompt? } – jednorázový pokyn hráče; AI vypravěč navrhne pokračování; → AiSuggestion)
POST          /api/games/:game/scenes/:scene/summary (AI shrnutí děje scény, nic neukládá; → { summary, raw })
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

- AI vypravěč: streamování odpovědi, přepínání modelů (`ModelRouter`, mature flag), strukturované návrhy změn nití/questů
- Automatické návrhy dějových nití z AI shrnutí scén; automatika hodin
- Cloudový `StorageProvider` (databáze/S3) a účty uživatelů
