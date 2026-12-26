# Tah vypravěče (`narrator-turn`)

Generátor 🗣️ pro hrané scény. Hráč odehraje svůj tah („podívám se za roh“) a pak nechá AI odpovědět za svět a za
postavy hrané AI. AI vychází ze zadání kampaně a scény, kontextu (builder), **skryté paměti scény** 🔒 a přepisu
scény. Tah se **vloží rovnou do scény** (výjimka ze zásady „AI nezapisuje sama“, rozhodl Lukáš). Hráč ho pak upraví,
smaže, nebo repliku přegeneruje. Je to nástupce vestavěného vypravěče 🤖,
psaný znovu jako generátor. Architektura: `docs/ARCHITECTURE_AI_GENERATION.md` §9.3.

Zapíná se per kampaň (okno Moduly). Tlačítka jsou ve všech hraných scénách, dokud je modul zapnutý.

## Ovládání
- **🗣️ Tah vypravěče** (u vstupu scény) – vygeneruje další krok scény a vloží ho do ní.
- **Enter v prázdném políčku** udělá totéž. Výjimka: když má scéna zapnutého vestavěného 🤖 vypravěče, má Enter
  přednost on (jádro).
- **✍️ Tah s pokynem** – otevře nad vstupem pole pro jednorázový pokyn („ať se otevře hrob“). Pokyn se neukládá
  do scény; je v záznamu běhu (🔍 v historii generování).
- **✨ → Tah vypravěče** – dialog s nastavením modulu a pokynem.
- **🔁 Přegenerovat** – po kliknutí na repliku napsanou tahem (vpravo nahoře) (slot `scene.entryActions`). Otevře dialog na pokyn,
  jak ji napsat jinak (prázdný = prostě jinak). AI dostane scénu jen po tuto repliku, původní pokyn tahu, původní
  znění a tvůj pokyn; nový text nahradí stávající, mluvčí zůstává. Přegenerovat jde i opakovaně.
- Přepne‑li se scéna během generování, výsledek se do scény nevloží – zůstane v historii generování.
- Nemá‑li scéna vypravěče (pás kampaně), tlačítka zůstávají a po kliknutí to řeknou.
- **Upozornění na postavy hrané AI:** nehraje‑li AI ve scéně žádnou postavu (`aiCharacters` průnik `characters`),
  každé spuštění tahu (tlačítka, Enter, pokyn, dialog ✨) nejdřív ukáže dialog modulu. V něm jde postavy scény
  rovnou označit jako hrané AI (uloží se ke scéně, jde změnit v dialogu scény – 🤖 u postavy), **OK** tah spustí, **Zrušit** ne. Přegenerování se
  neptá.

## Nastavení (okno Moduly nebo dialog ✨)
- **Délka tahu:** krátká (1–3 řádky) / střední (3–8) / delší (8–15). Zároveň určuje limit tokenů odpovědi.
- **Posílat pravidla hry:** obecná sekce o kostkách a orákulu (`server/prompts/rules.md`) + pravidla z ⚙️ Nastavení
  kampaně. Výchozí vypnuto.
- **Vlastní doplněk promptu:** připojí se na konec systémového promptu.

## Data
- **Stav scény** (`ctx.data`, klíč `turn` u scény, `TurnState` v2): repliky scény napsané tahem (`entryId` a běh,
  který napsal jejich aktuální text), posledních 500. Jen u nich se ukáže 🔁. v1 (návrh a důvody odmítnutí) se
  migrací převede na prázdný seznam.
- **Záznamy běhů:** `turn` (vstup `{ prompt, settings }`, u přegenerování navíc `regenerate: { entryId, instruction,
  original }` a `parentRunId`; výstup `{ entries }`); běh se skrytou pamětí je tajný.
- **Použití AI:** `turn` a `turn-adult` (scény 🔞); když nejsou nastavená, použije se AI vypravěče.

## Prompty
`server/prompts/turn.md` (systémový prompt) a `server/prompts/rules.md` (sekce pravidel) se čtou při každém běhu.
Vycházejí z promptů vestavěného vypravěče (`solo-rpg-be/prompts/scene-prompt.md`, `rules-prompt.md`).

Prompt tahu drží děj jednoduchý (26. 12. 2026): nová stopa nebo zvrat jen na hráčův popud a nejvýš jedna za odpověď,
na zmatek hráče postava odpoví prostým vysvětlením, postavy napřed reagují jako lidé a scéna smí doznít.

Zpráva pro AI: zadání kampaně → zadání scény → jméno vypravěče → postavy hráče (za ty AI nemluví) → postavy hrané AI →
scéna (místo se stavem, popis) → kontext → co ví jen vypravěč → přepis scény (ořez na 8000 tokenů od
nejstarších) → pokyn hráče → úkol s délkou. Vypravěč scény je jen mluvčí, jeho `aiPrompt` se nečte.
Přegenerování: přepis končí před replikou a úkol žádá jen novou repliku daného mluvčího (původní znění + pokyn hráče,
délka podobná původní).

Odpověď: řádky `Jméno: text` → `parseSpeakerLines` (SDK). Postavy podle celého jména i přezdívky; vypravěč podle
jména, názvu vypravěče kampaně, obecných označení i dřívějších vypravěčů scény; neznámý mluvčí připadne vypravěči
i se jménem v textu. Prázdná odpověď → běh `rejected`. U přegenerování se vezmou repliky daného mluvčího (spojené),
když žádná není, celá odpověď.

## Rozdíly proti vestavěnému vypravěči 🤖
Chybí záznamy `kind: 'prompt'` ve scéně, režimy schvalování, důvody odmítnutí, jazyková korekce a pokyny vypravěče
(`aiPrompt`). Navíc má zadání kampaně a scény, kontext z builderu, skrytou paměť scény a přegenerování jedné repliky
s pokynem.

## Rozšiřující body
Server (`server/`), routy pod `/api/games/:game/modules/narrator-turn`:
- `GET /scenes/:scene` → `TurnState`;
- `POST /scenes/:scene/turn` – `{ prompt? }` → `{ runId, entries }`; nic neukládá (do scény vkládá klient přes
  `insertIntoScene`);
- `POST /scenes/:scene/written` – `{ runId, entryIds }` → `TurnState`; klient hlásí id vložených replik. Běh musí být
  úspěšný tah téže scény, jinak 400. Repliky, které už ve scéně nejsou, se zapomenou;
- `POST /scenes/:scene/regenerate` – `{ entryId, instruction? }` → `{ runId, text }`; replika nenapsaná tahem nebo
  smazaná ze scény → 400. Text do scény dá klient přes `updateSceneEntry`;
- `POST /scenes/:scene/ai-characters` – `{ characters }` → označí postavy scény jako hrané AI (k dosavadním; přes
  `storage.updateScene`), vrací `{ aiCharacters }`; postava mimo scénu → 400.

Klient (`client/`): Provider (stav aktuální scény, vložení tahu, Enter v prázdném políčku, dialogy upozornění na
postavy hrané AI a přegenerování), sloty `scene.inputToolbar`, `scene.dock` a `scene.entryActions`, formulář
nastavení, generátor `turn` (dialog).

`characterBlock` a sestavení scény jsou už třetí kopií (jádro, `scene-opening`, tady) – kandidát na přesun do
`module-sdk`. `previousNarratorNames` je zkopírovaná z jádra.

## Testy
`test/turn.test.ts` (sestavení zpráv, parsování) a `test/routes.test.ts` (routy nad Postgresem se stubem AI):
`npm.cmd run db:up ; npm.cmd run test -w solo-rpg-be`.
