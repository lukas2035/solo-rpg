# Tah vypravěče (`narrator-turn`)

Generátor 🗣️ pro hrané scény. Hráč odehraje svůj tah („podívám se za roh“) a pak nechá AI odpovědět za svět a za
postavy hrané AI. AI vychází ze zadání kampaně a scény, kontextu (builder), **skryté paměti scény** 🔒 a přepisu
scény. Výsledek je návrh, který hráč upraví a přijme, nebo odmítne. Je to nástupce vestavěného vypravěče 🤖,
psaný znovu jako generátor. Architektura: `docs/ARCHITECTURE_AI_GENERATION.md` §9.3.

Zapíná se per kampaň (okno Moduly). Tlačítka jsou ve všech hraných scénách, dokud je modul zapnutý.

## Ovládání
- **🗣️ Tah vypravěče** (u vstupu scény) – vygeneruje další krok scény.
- **Enter v prázdném políčku** udělá totéž. Výjimka: když má scéna zapnutého vestavěného 🤖 vypravěče, má Enter
  přednost on (jádro). Je‑li rozpracovaný návrh, Enter nic nespustí, jen připomene, že návrh čeká.
- **✍️ Tah s pokynem** – otevře nad vstupem pole pro jednorázový pokyn („ať se otevře hrob“). Pokyn se neukládá
  do scény; je v záznamu běhu (🔍) a v návrhu.
- **✨ → Tah vypravěče** – dialog s nastavením modulu, pokynem a seznamem důvodů odmítnutí (lze vymazat).
- **Návrh** se ukáže nad vstupem scény: repliky s mluvčím (vypravěč nebo postava scény), text jde upravit, repliku
  odebrat. **Přijmout** vloží repliky do scény, **Znovu** napíše nový návrh se stejným pokynem, **Odmítnout…**
  návrh zahodí – volitelný důvod dostane AI v dalších tazích (posledních 5; přijetí je vymaže). 🔍 ukáže běh.
- Nemá‑li scéna vypravěče (pás kampaně), tlačítka zůstávají a po kliknutí to řeknou.

## Nastavení (okno Moduly nebo dialog ✨)
- **Délka tahu:** krátká (1–3 řádky) / střední (3–8) / delší (8–15). Zároveň určuje limit tokenů odpovědi.
- **Posílat pravidla hry:** obecná sekce o kostkách a orákulu (`server/prompts/rules.md`) + pravidla z ⚙️ Nastavení
  kampaně. Výchozí vypnuto.
- **Vlastní doplněk promptu:** připojí se na konec systémového promptu.

## Data
- **Stav scény** (`ctx.data`, klíč `turn` u scény, `TurnState`): rozpracovaný návrh (`runId`, pokyn, repliky, jak je
  vrátila AI) a důvody odmítnutí. Úpravy návrhu drží jen klient, do scény jdou až přijetím.
- **Záznamy běhů:** `turn` (vstup `{ prompt, rejectedReasons, settings }`, výstup `{ entries }`); běh se skrytou
  pamětí je tajný.
- **Použití AI:** `turn` a `turn-adult` (scény 🔞); když nejsou nastavená, použije se AI vypravěče.

## Prompty
`server/prompts/turn.md` (systémový prompt) a `server/prompts/rules.md` (sekce pravidel) se čtou při každém běhu.
Vycházejí z promptů vestavěného vypravěče (`solo-rpg-be/prompts/scene-prompt.md`, `rules-prompt.md`).

Zpráva pro AI: zadání kampaně → zadání scény → jméno vypravěče → postavy hráče (za ty AI nemluví) → postavy hrané AI →
scéna (lokace s popisem bez tajemství, popis) → kontext → co ví jen vypravěč → přepis scény (ořez na 8000 tokenů od
nejstarších) → důvody odmítnutí → pokyn hráče → úkol s délkou. Vypravěč scény je jen mluvčí, jeho `aiPrompt` se
nečte.

Odpověď: řádky `Jméno: text` → `parseSpeakerLines` (SDK). Postavy podle celého jména i přezdívky; vypravěč podle
jména, názvu vypravěče kampaně, obecných označení i dřívějších vypravěčů scény; neznámý mluvčí připadne vypravěči
i se jménem v textu. Prázdná odpověď → běh `rejected`.

## Rozdíly proti vestavěnému vypravěči 🤖
Chybí záznamy `kind: 'prompt'` ve scéně, režimy schvalování `inline` / `auto`, přijetí po částech, jazyková korekce
a pokyny vypravěče (`aiPrompt`). Navíc má zadání kampaně a scény, kontext z builderu a skrytou paměť scény.

## Rozšiřující body
Server (`server/`), routy pod `/api/games/:game/modules/narrator-turn`:
- `GET /scenes/:scene` → `TurnState`;
- `POST /scenes/:scene/turn` – `{ prompt? }` → `TurnState` s novým návrhem (předchozí přepíše); bez vypravěče 400;
- `POST /scenes/:scene/accept` – `{ runId }` → návrh i důvody smaže; jiný `runId` nic nezmění (opakování je neškodné);
- `POST /scenes/:scene/reject` – `{ runId, reason? }` → návrh smaže, důvod uloží; jiný `runId` → 400;
- `DELETE /scenes/:scene/reasons` – vymaže důvody odmítnutí.

Klient (`client/`): Provider (stav návrhu pro aktuální scénu, Enter v prázdném políčku), sloty `scene.inputToolbar`
a `scene.dock`, formulář nastavení, generátor `turn` (dialog).

`characterBlock` a sestavení scény jsou už třetí kopií (jádro, `scene-opening`, tady) – kandidát na přesun do
`module-sdk`. `previousNarratorNames` je zkopírovaná z jádra.

## Testy
`test/turn.test.ts` (sestavení zpráv, parsování) a `test/routes.test.ts` (routy nad Postgresem se stubem AI):
`npm.cmd run db:up ; npm.cmd run test -w solo-rpg-be`.
