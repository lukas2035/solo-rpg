# Knihovna tabulek (`table-library`)

Hráčovy vlastní obecné náhodné tabulky (místo, prostředí, nálada, komplikace…) **společné pro všechny kampaně**. Hází
se na nich i na jejich kombinacích a výsledek jde předat do scény. Modul AI nepoužívá. Zadání a rozhodnutí:
`docs/TASK_MODULE_TABLE_LIBRARY.md`. Jednorázové tabulky, které vymýšlí AI pro konkrétní scénu, dělá `random-table`.

Zapíná se per kampaň (🧩 Moduly) a ovládá v panelu **📚 Tabulky** v okně modulů.

## Panel
- **🎲 Házet:** klik na tabulku nebo kombinaci hodí a přidá výsledky. Každý jde přehodit, zadat číslem z vlastní kostky,
  přepsat nebo odebrat. Pak:
  - **Vložit do scény** – hraná scéna: replika vypravěče, próza: text na kurzor;
  - **Do zadání pro AI** – připíše výsledky na konec `SceneMeta.aiPrompt` (pole „Zadání scény pro AI“ v ✏️ úpravě
    scény). Čtou ho generátory všech zapnutých modulů; bez nich se nic nestane. Hned po připsání jde **Vrátit**;
  - **Kopírovat** a **Uložit jako kombinaci** (převezme štítky tabulek; je‑li mezi nimi univerzální, je univerzální i ona).
- **Štítky kampaně** určují, co se v kampani nabízí. Nic nevybráno = vše; tabulka bez štítku se nabízí vždy.
- **📚 Správa:** import, nová tabulka, úprava, smazání, kopie tabulky jako Markdown, export celé knihovny do JSON.
  Kombinace tu jde založit a upravit (název, štítky, tabulky a jejich pořadí; táž tabulka v ní může být víckrát).
  Správa ukazuje všechny tabulky bez ohledu na štítky.

## Import
Jedna tabulka na vložený text nebo soubor (`.txt`, `.md`, `.csv`); víc souborů se projde po jednom. Rozpozná jen varianty
pod sebou, číslo a text, rozsahy (`1–3`, `00` = 100), hlavičku s kostkou (`D20⇥Název`), markdown tabulku a CSV. Před
uložením je náhled s upozorněními (nesedící počet, díra v číslech, řádek bez čísla, opakování). U seznamu bez čísel se
název na prvním řádku odhadne podle počtu a jde přepnout. Tabulku stejného názvu nahradí (id zůstane, kombinace platí
dál), nebo přidá druhou. JSON je záloha knihovny: položky se stejným id přepíše, ostatní přidá.

## Data
- `tables` a `combos` – kolekce se `scope: 'app'` (`docs/ARCHITECTURE_MODULES.md` §5.2), zapisuje je klient obecným
  datovým API. Smazání kampaně ani „Smazat data modulu“ se jich netýká.
- Čísla řádků se neukládají: řádek má `span` (kolik čísel zabírá), zbytek plyne z pořadí. Kostka = součet `span`.
- Smazaná tabulka v kombinaci zůstane jako chybějící a při hodu se přeskočí.
- **Nastavení v kampani:** `{ tags }` – vybrané štítky.

## Rozšiřující body
- Klient: `Provider` (načtená knihovna) a panel `tables`; žádný slot.
- Server: `POST /scenes/:scene/brief` – `{ text }`, připíše text na konec zadání scény (nejvýš 5000 znaků celkem);
  `POST /scenes/:scene/brief/undo` – `{ text }`, zase ho odebere (400, když už v zadání není).

## Testy
`test/tables.test.ts` (import, čísla, štítky, export) a `test/routes.test.ts` (sdílení mezi kampaněmi, zadání scény).
