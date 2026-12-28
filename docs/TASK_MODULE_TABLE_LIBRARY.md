# Zadání: modul „Knihovna tabulek“ (`table-library`)

Sepsal Claude (Opus 5.6) 28. 12. 2026 z rozhovoru s Lukášem. **Stav: hotovo,
všechny tři fáze (28. 12. 2026).** Popis modulu: `modules/table-library/README.md`.
Pravidla repa: `AGENTS.md`. Architektura: `docs/ARCHITECTURE_MODULES.md` (§5 data, §8.4 panely, §8.6 rozšíření jádra,
§12 kontrolní seznam). Vzory: `modules/dnd-5-5` (panely), `modules/random-table` (hod, vložení do scény).

## 1. Co modul dělá

Drží hráčovy vlastní obecné náhodné tabulky (místo, prostředí, nálada, komplikace…), hází na nich i na jejich
kombinacích a výsledek předá do scény. **Hod nepotřebuje AI.**

| | `random-table` 🎲 | `table-library` 📚 |
|---|---|---|
| Tabulka | jednorázová, vyrobí ji AI pro danou scénu | stálá, naimportuje a upravuje ji hráč |
| Platí pro | jednu scénu | všechny kampaně |
| Výsledek | hotová odpověď na otázku | slovo nebo sousloví jako podnět |

Moduly na sobě nezávisí a jeden druhý neimportuje.

## 2. Rozhodnutí

- Tabulky nejsou v kódu: hráč je importuje za běhu, upravuje v aplikaci a kdykoli vyexportuje (Lukáš).
- Tabulky a kombinace jsou **společné pro celou aplikaci**; kampaň si jen vybírá podle štítků.
- Ukládají se do databáze, takže je pokryje `npm run backup`.
- První dovezené tabulky dostanou štítek **Fantasy**, ne D&D (§4).

## 3. Rozšíření jádra (samostatný commit, bez zmínky o modulu)

Dnes jsou data modulu v DB vždy vázaná na kampaň (`module_data.game_id not null`). Obecně se doplní
`ModuleDataSpec.scope: 'app'` – data modulu společná pro celou aplikaci.

- Nová tabulka `module_app_data` (`tenant_id`, `module_id`, `key`, `data`, `schema_version`, časy; unikátní
  `tenant_id + module_id + key`). Samostatná, aby se neměnil význam `game_id` ani unikátní index `module_data`.
- `ModuleDataStore`, REST API (§5.3) i `useModuleData` zůstanou stejné: u `scope: 'app'` se kampaň použije jen
  k ověření, že je v ní modul zapnutý, a data se čtou z nové tabulky. Zod, verze a migrace platí beze změny.
- „Smazat data modulu“ v kampani data aplikace **nemaže** a `hasData` je nepočítá. Smazání kampaně se jich netýká.
- Testy: stejná data jsou vidět ze dvou kampaní; přežijí smazání dat modulu i celé kampaně.
- Dokumentace: §5 a §11 v `ARCHITECTURE_MODULES.md`.

## 4. Data

```ts
interface TableRow { text: string; span: number }   // span = kolik čísel na kostce řádek zabírá, výchozí 1
interface LibraryTable { name: string; note: string; tags: string[]; rows: TableRow[] }
interface Combo { name: string; tags: string[]; tableIds: string[] }   // táž tabulka může být víckrát
```

- `tables` a `combos`: `scope: 'app'`, kolekce, `clientWritable`.
- **Čísla se neukládají**, počítají se z pořadí a `span`. Po přidání, smazání nebo přesunutí řádku tak vždy sedí.
  Kostka = součet `span` (100 řádků → k100). Rozsah „1–3“ je `span: 3`.
- Text řádku se ukládá, jak je, včetně anglického názvu v závorce.
- **Štítky** jsou volný text a tabulka jich může mít víc. Tabulka **bez štítku je univerzální** a nabízí se všude.
  - „Fantasy“ = hodí se do jakékoli fantasy kampaně, tedy i do D&D.
  - „D&D“ jen pro tabulky závislé na pravidlech nebo světě D&D (kouzla, povolání, nestvůry).
- **Nastavení v kampani:** `{ tags: string[] }` – které štítky se nabízejí; prázdné = všechny tabulky. Vybírají se
  přímo v panelu, formulář v dialogu 🧩 Moduly modul nemá.
- Kombinace, které chybí smazaná tabulka, zůstanou; chybějící místo se označí a při hodu přeskočí.

## 5. Import a export

Import = vložený text nebo soubor (`.txt`, `.md`, `.csv`, `.json`). Před uložením je vždy **náhled**: název, štítky,
kostka, řádky a upozornění. V první verzi je v jednom vložení jedna tabulka; víc najednou jde více soubory nebo JSONem.

| Tvar | Příklad | Výsledek |
|---|---|---|
| Jen varianty | `Vesnice (Village)` | čísla se doplní podle pořadí |
| Číslo a text | `1⇥Osídlená oblast`, `1. …`, `1–3 …` | číslo nebo rozsah se oddělí od textu |
| Hlavička s kostkou | `D20⇥Prostředí dobrodružství` | název tabulky a očekávaný počet |
| Markdown tabulka, CSV | `\| 1 \| Osídlená oblast \|` | totéž po sloupcích |
| JSON | vlastní export | beze ztrát, i více tabulek |

- **První řádek jako název:** u seznamu bez čísel se předvyplní, když počet bez něj vychází na běžnou kostku
  (4, 6, 8, 10, 12, 20, 30, 100) a s ním ne. V náhledu jde přepnout.
- **Upozornění (neblokují):** počet neodpovídá hlavičce nebo běžné kostce, díra či překryv v číslech, stejné řádky.
- **Stejný název** už existuje → hráč zvolí nahradit, nebo přidat jako novou. Nahrazení zachová id, takže kombinace platí dál.
- **Export:** jedna tabulka do schránky jako Markdown (do Notion); všechny tabulky a kombinace do jednoho JSON souboru.

Ověřené vzorky od Lukáše (použijí se jako testy, zkrácené):
- „Location Type – místo“: 101 řádků, první je název, zbývá přesně 100 variant bez duplicit → k100.
- „Prostředí dobrodružství“: hlavička `D20`, 20 číslovaných řádků oddělených tabulátorem → k20.

## 6. Rozhraní

Jeden panel **📚 Tabulky** v okně modulů (nový slot není potřeba), dvě části:

1. **Házení:** hledání a seznam kombinací a tabulek podle štítků kampaně. Klik hodí a výsledek přidá do **výběru**. Každý výsledek jde přehodit, zadat číslem z vlastní kostky, upravit nebo odebrat.
   Aktuální výběr jde uložit jako kombinaci.
2. **Správa:** import, úprava názvu, štítků a řádků, smazání s potvrzením, export; založení a úprava
   kombinací včetně pořadí tabulek.

Co s výběrem:
- **Do zadání pro AI** (s tlačítkem Vrátit) – připíše výsledky na konec zadání scény (`SceneMeta.aiPrompt`). Odtud je dostane
  ✨ „Začátek scény“ i „Tah vypravěče“, takže AI scénu rozepíše **bez nového promptu v tomto modulu**.
- **Vložit do scény** – vloží výsledky jako text; hráč ho předtím může upravit.
- **Kopírovat.**

Bez otevřené scény jde házet a kopírovat, vkládání je neaktivní.

## 7. Fáze

1. **Jádro:** `scope: 'app'` s testy a dokumentací (§3).
2. **Tabulky:** manifest, data, import s náhledem, správa, export.
3. **Házení:** panel, výběr, kombinace, předání do scény, nastavení štítků v kampani.

Hotovo: obě ukázkové tabulky jdou naimportovat; jsou vidět ve dvou kampaních; hod na kombinaci jde přidat do zadání
scény a „Začátek scény“ z něj vychází; `build`, testy i `lint` projdou; ruční průchod v prohlížeči.

## 8. Zatím ne

- Vlastní AI generátor modulu (rozepsání výběru jedním klikem) – až se ukáže, že cesta přes zadání scény nestačí.
- Skryté hody do paměti vypravěče, tabulky odkazující na jiné tabulky, přímé napojení na Notion.
