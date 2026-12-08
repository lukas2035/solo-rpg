# Solo RPG – Architektura v2

Vznikl jako plán přestavby z rozhovoru Lukáš ↔ Copilot 6. 10. 2026; **aktualizováno 5. 12. 2026**: přestavba úložiště
je hotová a původní pojetí AI („AI vede kampaň“ – Director, extrakce stavu) bylo opuštěno, viz §4 a §6. Dokument teď
popisuje **platnou architekturu jádra** a plán. Rozšíření aplikace přes moduly popisuje `docs/ARCHITECTURE_MODULES.md`.
Doplňuje `COPILOT_HANDOFF.md` (podrobný popis stavu, formát exportu do vaultu); tam, kde si odporují, platí tento
dokument. Uživatel je Lukáš (@lukas2035), komunikuje **česky**, je fullstack.

Styl práce, který si Lukáš přeje: před zásadními rozhodnutími se **zeptat** (`ask_user`), jinak pracovat samostatně;
odpovídat stručně a upřímně, i když to znamená opravit dřívější tvrzení (viz MinIO níže).

---

## 0. TL;DR rozhodnutí

| Oblast | Rozhodnutí |
|---|---|
| Primární úložiště | **PostgreSQL v Dockeru** (image `pgvector/pgvector:pg17`), Drizzle ORM. Obsidian už **není** úložiště – jen jednosměrný export. |
| Datový model | Jedna tabulka `entities` (společné sloupce + `fields jsonb` per typ, `schema_version`), tabulka `links` (generické hrany), tabulka `events` (log). Validace Zod per `kind`. |
| Identita | Všude **ID** (`npc_…`, `loc_…` + nanoid). Jméno je měnitelné pole; doplňuje se jen pro UI a do promptu. |
| Assety | **Filesystem** (`./data/assets/<hash>`), rozhraní `AssetStore` tvarované podle S3; v cloudu `S3AssetStore` (Cloudflare R2). Žádné MinIO/RustFS/LocalStack. |
| Záloha | Dva soubory: `pg_dump` + ZIP složky `./data/assets` → OneDrive. Aplikační export hry (JSON + assety) až později kvůli SaaS. |
| AI | **Úzké, konkrétní úlohy na pokyn hráče** (vypravěč hrané scény, shrnutí, próza, korekce, prompty obrázků); výstup je vždy návrh → přijmout / odmítnout. Kampaň má vlastní pojmenované AI přiřazené k použitím. Stav entit spravuje hráč, ne AI. Vše širší je **modul**. |
| Rozšíření | **Moduly** zapínané per kampaň (`docs/ARCHITECTURE_MODULES.md`); jádro funguje i bez nich. |
| Nasazení | Lokálně. SaaS je vzdálený cíl – drží se jen připravenost (`tenant_id` ve schématu, `AssetStore` podle S3). |
| Zůstává | Fastify 5 + TS, Vite + React 19 SPA, `packages/shared` + Zod, npm workspaces, Windows/PowerShell 5 (`npm.cmd`, bez `&&`). |

---

## 1. Cíle a motivace

### 1.1 Cíle (platné od 5. 12. 2026)
- **Správce sólového hraní RPG** nezávislý na herním systému: kampaň, scény (hrané repliky i próza), postavy,
  vypravěči, nitě, questy, frakce, lokace, lore, poznámky, herní sezení. Každá entita umí odkazovat na jakoukoli jinou.
- **Hráč má kampaň v rukou.** Entity a jejich stav spravuje sám; AI je nástroj pro konkrétní úkoly (§4), ne autonomní
  vypravěč celé kampaně.
- **Rozšiřitelnost přes moduly**, které jdou v kampani kdykoli zapnout a vypnout (pomůcky pro konkrétní pravidla,
  generátory, experimentální AI) – bez zásahů do jádra a bez podmínek rozesetých po kódu.
- Data v Postgresu, prohlížení v aplikaci, volitelný jednosměrný export do Obsidianu.
- Výhledově možná SaaS – proto doménový model nezávislý na úložišti a `tenant_id` od začátku.

### 1.2 Proč přestavba úložiště (historie, hotovo)
- Obsidian jako obousměrné úložiště byl hlavní zdroj komplexity (`ObsidianVaultProvider.ts` ≈ 114 KB / ~150 funkcí:
  identita podle jména + wikilinky, kaskádové přejmenování souborů, zachování cizího frontmatteru, watcher, migrace).
  Lukáš **už na Obsidianu jako core úložišti netrvá** – stačí data prohlížet v appce a volitelně exportovat do vaultu.
- Do budoucna SaaS → potřeba multi‑tenant DB, relace, audit log, metering tokenů.

### Co v1 architektura neunesla (diagnóza)
1. Identita podle jména – přejmenování = kaskáda přes soubory.
2. Vazby typované per dvojici (`Quest.characters`, `Faction.locations`, …) – N×N polí, každé s vlastním parserem a zpětným dopočtem.
3. `StorageProvider` má ~60 metod po typech – nová entita = 4 metody + provider + routa + FE util. *(Trvá, viz §5 technický dluh.)*

---

## 2. Technologie a infrastruktura

### 2.1 Docker Compose (root monorepa)
```yaml
services:
  db:
    image: pgvector/pgvector:pg17
    ports: ["5432:5432"]
    environment: { POSTGRES_USER: solo, POSTGRES_PASSWORD: solo, POSTGRES_DB: solo_rpg }
    volumes: ["./data/db:/var/lib/postgresql/data"]   # bind mount kvůli jednoduché záloze
```
- `npm run dev` má před startem BE pustit `docker compose up -d`.
- Docker Desktop na Windows: WSL2, nastavit autostart (jinak ranní `npm run dev` spadne na connection refused).
- Proč Docker a ne nativní Postgres: pgvector na Windows je bolest, pinnutá verze = stejná jako v produkci, reset `down -v`.
- Proč ne SQLite/PGlite: Lukášovi nevadí Docker na pozadí → nejkonzervativnější varianta bez přepisu dialektu.
  (PGlite byla alternativa, kdyby Docker vadil.)

### 2.2 Datová složka a záloha
```
./data/db/        Postgres (bind mount)
./data/assets/    soubory assetů podle content hashe (ab/cd/abcd….webp)
```
- **Záloha = dva soubory** do OneDrive (`scripts\backup.ps1`, ručně nebo Task Scheduler):
  1. `docker exec solo-db pg_dump -U solo -Fc solo_rpg > db-YYYYMMDD.dump` (konzistentní za běhu),
  2. `Compress-Archive .\data\assets assets-YYYYMMDD.zip`.
- Obnova: `pg_restore` + rozbalit. Zálohovat ZIPy, ne tisíce malých souborů (OneDrive).
- Alternativa: `docker compose stop` + zazipovat celé `./data` (vázané na verzi Postgresu).
- Aplikační export hry (JSON + assety, verzované schéma) **není teď potřeba**; přijde s nasazením (přenos do cloudu, „stáhnout má data“).

### 2.3 Assety
- Obrázky **nikdy do Postgresu**.
- DB tabulka `assets`: `id, tenant_id, game_id, kind (portrait|scene|background|emblem), mime, size, width, height, sha256, storage_key, created_at, deleted_at`.
  Entity odkazují `portraitAssetId` apod. `size` sčítat od začátku (kvóta pro subscription).
- Rozhraní navržené **podle S3, ne podle FS**, aby přechod byl jen výměna implementace:
  ```ts
  interface AssetStore {
    put(key: string, body: Buffer | Readable, meta: { contentType: string }): Promise<void>
    get(key: string): Promise<Readable>
    head(key: string): Promise<{ size: number; contentType: string } | null>
    delete(key: string): Promise<void>
  }
  ```
  Pravidla: klíč = content hash, neměnný; žádné rename/move; žádný `existsSync`/`readdir` v aplikační logice (seznam drží DB);
  metadata v DB; výdej `GET /api/assets/:id` streamem přes BE (v cloudu volitelně presigned URL – změna jedné routy).
- `FsAssetStore` (~50 řádků) teď, `S3AssetStore` (AWS SDK v3, R2; `requestChecksumCalculation: 'WHEN_REQUIRED'`) později,
  **oba proti stejné testovací sadě**.
- Při uploadu `sharp`: validace, resize (limit ~2048 px), náhled – lze odložit, ale rozhraní s tím počítat.
- Mazání: soft‑delete + GC nereferencovaných souborů (dedupe přes hash → stejný portrét ve dvou hrách = jeden soubor).
- Export do vaultu kopíruje soubory pod čitelnými názvy (`portraits/Klára Nováková.webp`) – čitelnost řeší export.

### 2.4 Historie rozhodnutí o lokálním S3 (aby se to neotvíralo znovu)
- MinIO: repozitář `minio/minio` má status **„no longer maintained“**, komunitní edice jen zdrojáky, Docker image bez aktualizací (ověřeno 6. 10. 2026). **Ne.**
- LocalStack: emuluje celý AWS, těžké, tlačí do placené verze. **Ne.**
- RustFS (Apache 2.0) / Garage (AGPL): funkční alternativy, ale pro jednoho hráče zbytečná služba a záloha by vyžadovala `rclone`. **Ne (zatím).**
- Rozdíly S3 vs. R2 vs. lokální servery jsou v okrajích (lifecycle, object lock, CORS, checksum hlavičky); jádro
  `Put/Get/Head/Delete/presign` je identické → stačí dodržet pravidla v 2.3.

---

## 3. Datový model

### 3.1 Tabulky
```sql
games     ( id, tenant_id, name, settings jsonb, created_at, updated_at, deleted_at )
entities  ( id, tenant_id, game_id, kind, name, aliases text[],
            fields jsonb, schema_version int,
            ai_state text,          -- nevyužito (původně text vlastněný AI; zrušeno, viz §4)
            notes text,             -- text vlastněný uživatelem, AI nesahá
            created_at, updated_at, deleted_at )
links     ( id, game_id, from_id, to_id, kind, note, created_at )      -- generické hrany
events    ( id, tenant_id, game_id, scene_id, kind, payload jsonb, created_at )  -- neměnný log
assets    ( … viz 2.3 )
scene_entries ( id, game_id, scene_id, order, speaker_id, text, markdown bool, created_at )  -- repliky
scene_documents ( scene_id PK, game_id, doc jsonb, updated_at )  -- próza: text scény v režimu „textový editor“
```
- **Sloupec** = to, podle čeho se filtruje/joinuje nebo je společné všem. **JSONB** = per‑typ (stance, relations, clock, objectives…).
- Nová entita = nový `kind` + Zod schéma, **žádná DB migrace**. Zrušení = smazat schéma + řádky. Zásadní změna = nová verze schématu.
- Výhled: `pgvector` sloupec/tabulka pro paměť až když graf+recency nestačí. `tenant_id` zatím konstanta.
- Proč ne per‑typ tabulky: každá změna = migrace + ORM typ + repository; polymorfní FK pro hrany. Proč ne NoSQL: relace, event log,
  pgvector a jeden backup chceme v jedné DB; JSONB dává totéž „hoď tam dokument“.
- **Režim scény** (`fields.mode`): `play` = repliky v `scene_entries` + AI vypravěč; `prose` = souvislý text psaný jako v Notionu
  (TipTap/ProseMirror), uložený jako JSON strom v `scene_documents.doc` (`ProseDoc` ve shared). Obrázky v textu nesou v `attrs.src`
  odkaz do vaultu (`assets/<id>.<ext>`, kind `illustration`) a `attrs.layout` (`full` | `left` | `right` – obtékání textem); na URL se
  překládají až ve FE. Vzhled prózy je per scéna: `proseBackground` (obrázek kind `texture` + režim `repeat`/`repeat-x`/`repeat-y`/
  `original`/`fit-width`/`fit-height` + barva podkladu) a `proseFont` (web-safe rodina, velikost, barva, volitelný stín);
  nová scéna ho dědí od předchozí (starší `proseTexture`/`proseTextColor` převádí migrace fields v10). Pojmenované fonty kampaně
  jsou v `games.prose_fonts` (`GameSettings.proseFonts`); předvolby kampaně (šířka textu v interaktivním pohledu, automatické
  přepínání pozadí / obrázku prózy, výchozí 🔞 nových scén) v `games.preferences` jsonb (`GameSettings.preferences`).   Knihovna obrázků je per kampaň nad `assets` kind `illustration`/`texture`/`scene`
    (ilustrace v textu, pozadí stránky prózy, obrázky = pozadí hraných scén):
    `GET/PUT/DELETE /api/games/:game/prose-images[/:asset]` (nahrazení přemapuje odkazy ve scénách i dokumentech, smazání je odstraní);
  v Obsidian vaultu není knihovna podporována. Do Obsidian vaultu se próza exportuje jednosměrně jako markdown (`vault/proseMarkdown.ts`).
  Knihovna zvuků je per kampaň nad `assets` kind `narration`/`ambient`/`music` (soubory v `AssetStore` jako obrázky, ne v DB):
    `GET/POST/PUT/PATCH/DELETE /api/games/:game/prose-sounds[/:asset]` (POST multipart `kind` + soubory, limit 300 MB; PATCH mění druh
    i u ikonek v textech, `name` přejmenuje jen zobrazovaný název v knihovně – `original_name`, soubor ani ikonky se nemění). Assety se servírují s podporou HTTP Range (přetáčení). V próze je zvuk blokový uzel `audio`
    (`ProseAudioAttrs`: src, kind, title, volitelný úsek start/end v sekundách), v markdownu `![🔊 název](cesta) <!-- sound kind="…" start="…" end="…" -->`;
    export do vaultu kopíruje soubory do `sounds/`.
  API: `GET/PUT /api/games/:game/scenes/:scene/prose`.
  AI v editoru: `POST …/prose/ai` (`ai/proseAi.ts`) ve dvou režimech. `continue` (prompt `prompts/prose-prompt.md`) dostane
  pokyn autora + celý dosavadní text bez obrázků (ořez zepředu na `AI_TRANSCRIPT_TOKENS`) a vrátí markdown, který FE připíše
  na konec editoru (`@tiptap/markdown`). `rewrite` (prompt `prompts/prose-rewrite-prompt.md`) dostane od FE markdown označeného
  úseku (výběr rozšířený na celé bloky; bez výběru celý text) + text před/za ním jako kontext (ořez na rozpočet) + volitelně
  předchozí nevyhovující pokus; vrátí jen nový úsek, FE ho ukáže jako slovní diff (`diff`) a po potvrzení jím nahradí původní
  (rozložení obrázků se podle `src` obnoví). Každé odeslání se uloží do historie scény `prosePrompts` jako
  `ProsePromptEntry { mode, prompt, response, createdAt }` (nejnovější první, max 50; FE: kopírovat pokyn i odpověď /
  znovu použít / smazat). Fields scény v9; staré řetězce se migrují na položky bez odpovědi (`legacyProsePrompts`, i pro vault).

### 3.2 Entita (shared typ, orientačně)
```ts
Entity {
  id: string            // 'npc_V1StGXR8', 'loc_…', 'thr_…', 'fac_…', 'qst_…', 'lor_…', 'scn_…', 'nar_…'
  kind: EntityKind
  name: string
  aliases: string[]     // nevyužito (původně pro resolver jmen z výstupu AI)
  fields: unknown       // validuje Zod schéma per kind, verze schema_version
  notes: string         // uživatel
  aiState: string       // nevyužito (sloupec ai_state)
  links: Link[]         // { to, kind?, note? } – dopočítané backlinky ve FE / dotazem
}
```
- Čitelné prefixy + nanoid: modelům se s nimi pracuje spolehlivěji než s UUID, snadný debug.
- Duplicitní jména se nezakazují (jen FE varování). Přejmenování = update jednoho řádku.
- Typovaná pole nechat jen tam, kde mají sémantiku (vůdce frakce, nadřazená lokace/quest); zbytek přes `links.kind`
  (`member`, `enemy`, `located_in`, `part_of`, `knows`, …).

### 3.3 Verzování a migrace `fields`
- Každé `kind` má `CURRENT_VERSION` a řetězec čistých funkcí `migrations[v]: (old) => new` (v → v+1).
- **Lazy** migrace při čtení (teď), **eager** skript při startu/deployi (před SaaS, aby šly staré migrace smazat).
- **Nikdy neztrácet informaci**: co nejde namapovat → `fields._legacy` nebo připojit do `notes`; volitelně AI „převeď starý popis
  do nových polí“ jako návrh ke schválení.
- ID a `links` migrace nemění; `events` se nechávají ve verzi vzniku (čtou se tolerantně).
- Disciplína: změna Zod schématu = `CURRENT++` + migrace **ve stejném commitu** + fixture `kind.vN.json` + test průchodu řetězcem.
  Během lokálního vývoje bez rozehrané kampaně je přípustné „smazat DB a reimportovat“.
- **Nikdy nečíst `fields` bez průchodu Zodem.**

---

## 4. AI v jádru

> **Změna směru (5. 12. 2026).** Původní plán byl dvouvrstvý „AI vypravěč, který vede kampaň“: rozhodovací vrstva
> Director (puls kampaně, tabulky, `NarrativeBrief`), automatický výběr kontextu kampaně a po každém přijatém textu
> extrakce stavu do entit (`Patch`). Director a kontext kampaně byly implementovány jako „pokročilý“ režim AI scény
> a při hraní se **neosvědčily** – úloha je pro dnešní modely příliš široká a obecná. Proto:
> - Director, puls, brief, události i automatický kontext kampaně **odešly z jádra** do vypínatelného modulu
>   „Experimentální AI vypravěč“ (`docs/ARCHITECTURE_MODULES.md` §9, zadání `docs/TASK_MODULES_PHASE1.md`).
> - Extrakce stavu → `Patch` → diff UI, text entity vlastněný AI (`ai_state`), resolver jmen z výstupu AI a
>   „důvod odmítnutí jako constraint entity“ se **ruší bez náhrady**. Entity (postavy, nitě, questy, frakce, lokace,
>   lore) si spravuje hráč sám.
> - Další práce s AI půjde cestou **úzkých, konkrétně zadaných úloh řízených per scéna**, každá jako samostatný modul.

### 4.1 Zásady
- **AI dělá jednu konkrétní věc na výslovný pokyn hráče** (napiš pokračování scény, shrň scénu, oprav text, připrav
  prompt obrázku). Jádro neobsahuje nic, co by „vedlo kampaň“.
- **AI nikdy nezapisuje přímo.** Výstup je návrh, který hráč přijme, upraví nebo odmítne. Výjimka: modul „Tah
  vypravěče“ vkládá tah rovnou do scény; hráč ho upraví, smaže nebo přegeneruje (rozhodl Lukáš).
- **Stav kampaně vlastní hráč.** AI smí nanejvýš navrhnout (např. návrhy questů po shrnutí scény), nic neaplikuje sama.
- Vše širší nebo experimentální patří do **modulu**, ne do jádra.

### 4.2 AI kampaně
- Provideři jsou dané natvrdo v kódu (`solo-rpg-be/src/ai/registry.ts`: OpenRouter, Mistral, Venice – textové;
  ElevenLabs – hlasový, převod textu na řeč); druh providera je v `AI_PROVIDER_KINDS` (shared). API klíče jen
  v `solo-rpg-be/.env`, na FE se neposílají.
- Každá kampaň má vlastní seznam pojmenovaných „AI“ (provider + model) a přiřazení AI k jednotlivým použitím –
  `GameAiConfig` (`games.ai_config`), dialog 🧠 „Nastavení AI“, výběr na serveru v `ai/gameAi.ts`.
- AI má druh (`GameAi.kind`, čti přes `aiKindOf`; chybí = textová): **textová** generuje text, **hlasová**
  (`kind: 'speech'`, navíc `voice`) namlouvá text. Všechna dnešní použití jádra i modulů generují text, hlasovou AI
  jim nejde přiřadit (`validateGameAiConfig`). Převod na řeč: `ai/speech.ts synthesizeSpeech` (zapisuje do historie,
  počet znaků místo tokenů); v dialogu AI jde hlas vyzkoušet (`POST /api/ai/speech/test`, nic se neukládá).
  Použití hlasové AI v kampani (namlouvání scén přes modul) je další krok.
- Každý požadavek na AI (i neúspěšný) se zapisuje do historie `ai_requests` (metadata, tokeny, cena; text odpovědi jen
  u neúspěšných, texty promptů nikdy).

### 4.3 Použití AI v jádru
| Použití | Co dělá | Kde |
|---|---|---|
| `narrator` | návrh pokračování hrané scény | `ai/sceneAi.ts`, `ai/scenePrompt.ts` |
| `summary`, `summary-adult` | shrnutí scény (+ návrhy questů, pojmenování scény s výchozím názvem) | `ai/sceneSummary.ts` |
| `prose` | pokračování / přepis úseku v editoru prózy | `ai/proseAi.ts` |
| `correction` | jazyková korekce a revize textů | `ai/correction.ts`, `ai/correctionRewrite.ts` |
| `image-prompt` | příprava promptu pro generátor obrázků | `ai/imagePrompt.ts` |

**Vypravěč hrané scény** dostane jen to, co se týká scény: výchozí prompt (`prompts/scene-prompt.md`), při zapnutém
`rulesInAi` sekci o kostkách a pravidlech, postavy hráče a postavy hrané AI, popis scény a doplňující popis situace,
dosavadní průběh scény (ořezaný od nejstarších na rozpočet tokenů), pokyny vypravěče, důvody odmítnutí předchozích
návrhů a případný jednorázový pokyn hráče. Přesné pořadí je v záhlaví `ai/scenePrompt.ts`. Žádný kontext kampaně –
ten může do promptu doplnit jen zapnutý modul.

### 4.4 Smyčka návrh → přijetí
`narrative/suggestions.ts`: `generate` vrátí `AiSuggestion` (nic neukládá), hráč návrh v panelu upraví a **přijme**
(celý nebo po částech – repliky se připíší do scény), nebo **odmítne** s důvodem (posledních 5 důvodů jde do dalšího
pokusu). Rozpracovaný návrh je v paměti procesu per scéna (restart BE = hráč si vygeneruje nový). Každý krok se
zapisuje do `events` (`ai.suggestion.created / accepted / rejected`). Jednorázový pokyn hráče se uloží do scény jako
záznam `kind: 'prompt'` až s první přijatou replikou; texty od AI nesou `ai: true` a `promptId`.

### 4.5 Rozšiřování AI moduly
Moduly se do AI zapojují třemi způsoby (`docs/ARCHITECTURE_MODULES.md` §6.3 a §7): **hooky vypravěče** (modul přidá
sekce do promptu, může generování podmínit a dozví se o přijetí či odmítnutí návrhu), **vlastní použití AI**
(modul si sám poskládá prompt a zavolá AI, kterou mu hráč v 🧠 přiřadil) a **generátory**
(`docs/ARCHITECTURE_AI_GENERATION.md`): úzké úlohy spouštěné hráčem z nabídky ✨ ve scéně. Pro generátory jádro
dodává společný běh (`ctx.generation.run`) se zadáním kampaně (`GameAiConfig.generationBrief`), zadáním scény
(`SceneMeta.aiPrompt`), kontextem od vybraného **sestavovače kontextu** (`GameAiConfig.contextBuilder`) a **skrytou
pamětí scény** (tabulka `scene_memory`); každý běh se ukládá se stopou (tabulka `generation_runs`, posledních 200 na
kampaň, prohlížeč 🔍). Výsledek vkládá do scény až hráč (`actions.insertIntoScene`).

### 4.6 Hranice systém ↔ AI
V DB (entity, `links`, `events`, repliky `speaker_id`) jen ID. Do promptu jdou jména; odpověď vypravěče se na mluvčí
páruje podle jmen a přezdívek postav scény (`parseSpeakerLines`). Export do Obsidianu odvozuje názvy souborů
a wikilinky ze jmen při generování.

---

## 5. Struktura kódu

```
packages/shared/            typy + Zod schémata sdílená BE a FE
packages/module-sdk/        kontrakt modulů (manifest, server, client, úložiště)
modules/<id>/               moduly zapínané per kampaň (registrace v modules/manifests.ts, server.ts, client.ts)
solo-rpg-be/src/
  ai/         provideři, AI kampaně, vypravěč, shrnutí, próza, korekce, prompty obrázků, historie požadavků
  moduleHost/ načtení modulů, hooky vypravěče, routy a úložiště modulů
  narrative/  smyčka návrh → přijetí (suggestions.ts)
  routes/     games.ts, ai.ts, vault.ts
  storage/    Postgres (Drizzle schéma, PostgresProvider, kinds.ts), AssetStore, VaultImporter, ObsidianExporter
  vault/      StorageProvider (interface), zbytky v1: VaultManager, ObsidianVaultProvider (čtečka pro import / zapisovač exportu)
  system/     nativní dialogy Windows
solo-rpg-fe/src/            pages/StoryEditor.tsx (editor kampaně), components/, moduleHost/ (sloty, okna), utils/api.ts
```

### Známý technický dluh
- **API a FE mluví jmény, DB používá ID.** Scéna v API nese jména postav a vypravěče, kampaň se adresuje názvem;
  překlad jméno ↔ id dělá `PostgresProvider` (`Snapshot`). Funguje to (unikátní index nedovolí dvě stejně pojmenované
  entity téhož druhu v kampani), ale je to mezivrstva navíc a `StorageProvider` má desítky metod po typech.
- **Zbytky v1** po Obsidianu jako úložišti: `VaultManager`, `x-vault-path`, `routes/vault.ts`, `system/dialogs.ts`,
  FE `VaultGate` / `VaultSetup` / `vaultPath`, většina `ObsidianVaultProvider`.
- Velké soubory: `StoryEditor.tsx`, `routes/games.ts`, `packages/shared/src/index.ts`, `PostgresProvider.ts`.

---

## 6. Stav a plán

### Hotovo
- **Úložiště v2:** Postgres + Drizzle, generické entity a hrany, assety na disku, import ze starého vaultu,
  jednosměrný export do Obsidianu, záloha (`scripts/backup.ps1`).
- **Smyčka návrh → přijetí** pro AI vypravěče hraných scén, jednorázový pokyn hráče, způsoby schvalování textů.
- **Scény v režimu prózy** (editor, knihovny obrázků a zvuků, AI pokračování a přepis), poznámkové listy, herní sezení.
- **AI kampaně** (více providerů, pojmenované AI, přiřazení k použitím), historie AI požadavků, korekce, shrnutí scén
  s návrhy questů, prompty obrázků.
- **Moduly** – framework (`packages/module-sdk`, host na BE i FE) a přestěhování pokročilého režimu do modulu
  „Experimentální AI vypravěč“ (`docs/TASK_MODULES_PHASE1.md`).
- **AI generování – jádro** (`docs/TASK_AI_GENERATION_PHASE1.md` fáze 1 a 2): generátory a sestavovač kontextu
  v kontraktu modulů, běh generování se stopou, skrytá paměť scény, zadání kampaně a scény pro AI; na klientu
  spouštěč ✨, prohlížeč stopy 🔍, dialog skryté paměti 🔒 a vkládání výsledku do scény. Bez modulu s generátorem
  se UI nemění.

### Zrušeno
- Director a automatický kontext kampaně **v jádru** (→ modul „Experimentální AI vypravěč“).
- Extrakce stavu → `Patch` → diff UI, text entity vlastněný AI, resolver jmen z výstupu AI, důvod odmítnutí jako
  constraint entity. Sloupce `entities.ai_state` a `entities.aliases` zůstávají ve schématu nevyužité.

### Plán
1. **Moduly AI generování** – „Začátek scény“, „Náhodná tabulka“, „Tah vypravěče“ (`docs/TASK_AI_GENERATION_PHASE1.md`
   fáze 3–5); až se „Tah vypravěče“ osvědčí, vestavěný AI vypravěč z jádra zmizí (`ARCHITECTURE_AI_GENERATION.md` §11).
2. **Jednotlivé moduly** podle potřeby (D&D 5.5 – `docs/TASK_MODULE_DND.md`, generátor místností dungeonu, narativní
   generátor scén, Mythic GME 2e…); každý nový rozšiřující bod se nejdřív doplní do kontraktu (`ARCHITECTURE_MODULES.md` §8.6).
3. **Přechod API a FE na ID + úklid v1** – samostatný krok až po modulech (odstraní technický dluh z §5; rozhodnuto
   5. 12. 2026, že to moduly neblokuje).
4. **SaaS** – vzdálený cíl. Teď se pro něj nedělá nic kromě zachování připravenosti (`tenant_id` ve schématu, rozhraní
   `AssetStore` podle S3). Auth, metering tokenů, kvóty, billing a `S3AssetStore` až jednou.

### Bez termínu (jen aby se nezapomnělo)
Structured output v `ai/provider.ts` (návrhy questů se dnes parsují z JSON bloku v textu); zpracování obrázků při
uploadu (`sharp`), dedupe GC a kvóty assetů; eager migrace `fields` + fixture testy per verzi; soft‑delete; streaming
odpovědí AI.

Před každým větším krokem: krátký návrh → `ask_user` na sporné body → implementace → testy.

---

## 7. Otevřené otázky
- Export do Obsidianu: granularita (celá hra při kliknutí vs. průběžně) a zda do něj patří data modulů.
- Jazyk promptů pro AI (dnes česky).
- Kdy a jak rozdělit velké soubory z §5 (souvisí s krokem 3 plánu).
