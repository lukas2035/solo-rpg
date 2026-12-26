# Náhodná tabulka (`random-table`)

Generátor 🎲 pro hrané scény i prózu. Podle otázky hráče („co najde detektiv v kanceláři skladu“) vyrobí AI tabulku
**6 / 10 / 20** možností, aplikace z ní hodem vybere jednu a AI výsledek vyloží. Skrytá tabulka ukáže hráči jen
vyprávění – tabulku i padlý řádek zná jen vypravěč (skrytá paměť scény 🔒). Architektura:
`docs/ARCHITECTURE_AI_GENERATION.md` §9.2.

Zapíná se per kampaň (okno Moduly). Spouští se tlačítkem ✨ v pásu scény → „Náhodná tabulka“. Funguje v hrané scéně
i v próze.

## Próza
- AI dostane místo přepisu replik **konec textu prózy** (posledních ~5000 znaků od hranice odstavce, bez obrázků)
  a postavy scény v jedné sekci, postava hráče označená.
- Výklad má navázat jako další text prózy (styl, vypravěčská osoba, čas). „Vložit do scény“ / „Vložit řádek do scény“
  přidá text na konec dokumentu.
- Skrytá tabulka funguje i tady (výsledek jde do skryté paměti 🔒), jen 🤖 AI v próze (pokračování a úpravy textu)
  skrytou paměť nečte – výsledek tak zná jen výklad.

## Dialog
- **Na co se tabulka ptá**, **počet možností** (6 / 10 / 20), **Skrytá tabulka** a **Poslat AI celou scénu**
  (jinak AI dostane jen konec textu scény; volba platí pro tabulku i její výklad).
- **Viditelná tabulka:** ukáže tabulku (číslo | možnost).
  **Vložit tabulku do scény** (hned po vygenerování, i po hodu) vloží celou tabulku jako markdown: otázka tučně
  a GFM tabulka (`tableMarkdown`); v hrané scéně je to replika vypravěče, v próze tabulka v textu (na kurzor, jinak na
  konec). Padlý řádek je tučně. V hrané scéně tabulku **AI nečte** (`insertIntoScene(…, { noAi: true })`, jde přepnout
  u repliky), jinak by možnosti, které nepadly, brala jako fakta; do děje patří výklad nebo padlý řádek. V próze AI
  tabulku čte. Dialog zůstane otevřený, jde dál házet a vykládat. Hod: vlastní číslo („Použít“) nebo „🎲 Hodit“ (losuje server);
  padlý řádek se zvýrazní. Pak „Vložit řádek do scény“ (tak, jak je), nebo „Vyložit pomocí AI“.
- **Skrytá tabulka:** ukáže jen „Tabulka má N skrytých řádků“. Po hodu se výsledek zapíše do skryté paměti scény
  a hned se spustí výklad; hráč vidí jen vyprávění (ani číslo z 🎲). Hodit jde jen jednou.
- **Výklad** jde před vložením upravit, nebo nechat napsat znovu („Znovu vyložit“ – hod se neopakuje).
- **Nová tabulka** vrátí dialog k zadání (otázka i volby zůstanou).

Velikost, skrytost a volbu celé scény si modul pamatuje v nastavení kampaně.

## Data
- **Nastavení modulu v kampani** (`TableSettings`): poslední volby dialogu.
- **Skrytá paměť scény** (jen skrytá tabulka): položka „Náhodná tabulka: <otázka>“ s číslem a padlým řádkem
  v `markdown` a s celou tabulkou v `data` (`HiddenRoll`); `runId` = běh tabulky. Po „Odkrýt“ v 🔒 hráč uvidí číslo
  a řádek, celou tabulku pak v 🔍 běhu tabulky.
- **Záznamy běhů:** `table` (vstup `{ prompt, size, hidden, fullScene }`, výstup `{ rows }`; skrytá tabulka je tajný běh)
  a `interpret` (`parentRunId` = běh tabulky).
- **Použití AI:** `text` a `text-adult` (scény 🔞) – tabulka i výklad; když nejsou nastavená, použije se AI
  vypravěče.

## Prompty
Systémové prompty jsou v `server/prompts/` a čtou se při každém běhu (úprava platí bez restartu serveru):
- `table.md` – tabulka; model vrací JSON pole řetězců;
- `interpret.md` – výklad hodu (replika vypravěče, nemluví za hráčovy postavy, neprozradí víc, než postavy poznají).

Zpráva pro AI obsahuje zadání kampaně, zadání scény, kontext (builder), skrytou paměť, scénu (místo se stavem,
popis, postavy – v hrané scéně rozdělené na hráčovy a ostatní), konec přepisu scény nebo prózy a otázku (tabulka) nebo výsledek hodu (výklad).
**Viditelná tabulka se tvoří bez skryté paměti** – její řádky vidí hráč.

## Rozšiřující body
Server (`server/`), routy pod `/api/games/:game/modules/random-table`:
- `POST /scenes/:scene/table` – `{ prompt, size, hidden, fullScene? }` → `{ runId, size, hidden, rows }`; u skryté tabulky
  `rows: null`;
- `POST /scenes/:scene/roll` – `{ tableRunId, roll }` (`roll: null` = losuje server) → `{ roll, row, memoryItemId }`;
  u skryté tabulky `roll` i `row` null a výsledek jde do skryté paměti; druhý hod na skrytou tabulku → 400;
- `POST /scenes/:scene/interpret` – `{ tableRunId, roll }` → `{ runId, text }`; u skryté tabulky se `roll` ignoruje
  a hod se čte ze skryté paměti.

Klient (`client/`): generátor `table` (dialog). Generátor `interpret` dialog nemá, v nabídce ✨ se nezobrazuje.

## Testy
`test/table.test.ts` (parsování, skrytá paměť, snapshoty zpráv) a `test/routes.test.ts` (routy nad Postgresem se
stubem AI): `npm.cmd run db:up ; npm.cmd run test -w solo-rpg-be`.
