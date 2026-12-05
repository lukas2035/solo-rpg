# Zadání: modul „D&D 5.5“ (`dnd-5-5`)

Zadání pro implementaci (Claude Opus 5.5). Sepsal Copilot (Claude Fable 5.2) 5. 12. 2026 z Lukášových poznámek
a doplňujících odpovědí. **Předpoklad:** je hotové `docs/TASK_MODULES_PHASE1.md` (framework modulů včetně levého okna
s panely). Architektura a závazná pravidla: `docs/ARCHITECTURE_MODULES.md`, `AGENTS.md`.

## 1. Co modul dělá

Pomůcky pro kampaň hranou podle D&D 5.5 (pravidla 2024):
1. **Družina** – které postavy kampaně modul spravuje, jejich úroveň a XP, grafický postup k další úrovni, „level up“.
2. **Přidávání XP** – jedné postavě nebo celé družině, rychlými tlačítky; s historií a možností přidání vrátit.
3. **Encounter** – skládání nestvůr z JSON souborů, součet XP, obtížnost vůči aktivním postavám, rozdání XP družině.
4. **Zásoby družiny** – společné počty jídla, vody a pochodní.
5. **Režim levelování** XP / milestone v nastavení modulu.

Mimo rozsah: peníze a nákup, ceny z PHB, inventář jednotlivých postav, staty a schopnosti postav, iniciativa a průběh
boje, uložené / pojmenované encountery, vazba encounteru na scénu, jakákoli AI, chování na malém displeji.

## 2. Rozhodnutí z rozhovoru (neotevírat)

- Obtížnost encounteru podle **pravidel 2024**: rozpočet XP na postavu (nízká / střední / vysoká), **bez násobitelů**
  podle počtu nestvůr.
- V režimu **milestone** se XP nikde neukazují ani nepřidávají: postava má jen úroveň a tlačítko na její zvýšení,
  encounter ukazuje jen obtížnost. (V poznámkách bylo omylem „pokud je přes EXP“.)
- **Jeden rozpracovaný encounter** uložený v kampani; po rozdání XP se vyprázdní.
- **Zásoby jen jednoduše**: počty s tlačítky +/−, bez peněz a nákupu.
- JSON s nestvůrami zatím neexistují – formát určuje toto zadání (§5), Lukáš je podle něj připraví.
- Nastavení modulu je v dialogu 🧩 **Moduly** (ne v ⚙️ nastavení kampaně, jak stálo v původních poznámkách).

## 3. Manifest a data

```ts
id: 'dnd-5-5', name: 'D&D 5.5', icon: '🐉',
description: 'Družina, úrovně a XP, stavba encounteru z nestvůr a společné zásoby podle pravidel D&D 5.5 (2024).'
settings: { leveling: 'xp' | 'milestone' }        // výchozí 'xp'
```

| Klíč dat | Rozsah | Tvar | Zapisuje |
|---|---|---|---|
| `sheet` | entita `character` | `{ active: boolean, level: 1–20, xp: number ≥ 0 }` – existence záznamu = postava je modulem spravovaná | klient i server |
| `encounter` | kampaň | `{ items: { key, name, cr, xp, source, tag, count }[] }` – u položky je **snímek** jména, CR, XP a zdroje, aby encounter přežil změnu souborů | klient |
| `supplies` | kampaň | `{ rations: number, water: number, torches: number }` (≥ 0) | klient |
| `xp-log` | kampaň, kolekce | `{ createdAt, kind: 'character' \| 'party' \| 'encounter', total, grants: { characterId, characterName, amount }[], note, revertedAt: number \| null }` | jen server |

Odkazy na postavy jsou **id**; smazaná postava se v seznamech i v historii tiše přeskočí (v historii zůstane jméno
ze snímku `characterName`).

## 4. Pravidla (čisté funkce v `shared/`, s testy)

Tabulky dát jako **data** (`shared/tables.ts` nebo JSON), ne rozeseté konstanty – ať jdou snadno opravit.

- **XP na úroveň** (minimum pro úroveň 1–20; ✅ ověřeno proti PHB 2024, tabulka „Character Advancement“):
  0, 300, 900, 2 700, 6 500, 14 000, 23 000, 34 000, 48 000, 64 000,
  85 000, 100 000, 120 000, 140 000, 165 000, 195 000, 225 000, 265 000, 305 000, 355 000.
- **XP podle CR** (✅ ověřeno proti Monster Manual 2025, tabulka „Experience Points by Challenge Rating“).
  Pozor: **CR 0 je v pravidlech „0 nebo 10“** – při dopočtu z CR použít 10; nestvůra s CR 0 za 0 XP musí mít v JSON
  výslovně `"xp": 0`. Hodnoty: 0 → 10, 1/8 → 25, 1/4 → 50, 1/2 → 100, 1 → 200, 2 → 450, 3 → 700, 4 → 1 100, 5 → 1 800, 6 → 2 300,
  7 → 2 900, 8 → 3 900, 9 → 5 000, 10 → 5 900, 11 → 7 200, 12 → 8 400, 13 → 10 000, 14 → 11 500, 15 → 13 000,
  16 → 15 000, 17 → 18 000, 18 → 20 000, 19 → 22 000, 20 → 25 000, 21 → 33 000, 22 → 41 000, 23 → 50 000, 24 → 62 000,
  25 → 75 000, 26 → 90 000, 27 → 105 000, 28 → 120 000, 29 → 135 000, 30 → 155 000.
- **Rozpočet XP na postavu podle úrovně (nízká / střední / vysoká)** – ✅ ověřeno 5. 12. 2026 proti DMG 2024
  (kapitola „Combat Encounter Difficulty“, tabulka „XP Budget per Character“), všech 60 hodnot souhlasí:

  | Úr. | N / S / V | Úr. | N / S / V | Úr. | N / S / V | Úr. | N / S / V |
  |---|---|---|---|---|---|---|---|
  | 1 | 50 / 75 / 100 | 6 | 600 / 1 000 / 1 400 | 11 | 1 900 / 2 900 / 4 100 | 16 | 3 800 / 6 100 / 9 800 |
  | 2 | 100 / 150 / 200 | 7 | 750 / 1 300 / 1 700 | 12 | 2 200 / 3 700 / 4 700 | 17 | 4 500 / 7 200 / 11 700 |
  | 3 | 150 / 225 / 400 | 8 | 1 000 / 1 700 / 2 100 | 13 | 2 600 / 4 200 / 5 400 | 18 | 5 000 / 8 700 / 14 200 |
  | 4 | 250 / 375 / 500 | 9 | 1 300 / 2 000 / 2 600 | 14 | 2 900 / 4 900 / 6 200 | 19 | 5 500 / 10 700 / 17 200 |
  | 5 | 500 / 750 / 1 100 | 10 | 1 600 / 2 300 / 3 100 | 15 | 3 300 / 5 400 / 7 800 | 20 | 6 400 / 13 200 / 22 000 |

- **Obtížnost encounteru:** rozpočty družiny = součet hodnot aktivních postav pro každý stupeň. Součet XP nestvůr
  (XP × počet) se porovná: pod nízkým rozpočtem „pod nízkou“, ≥ nízký „nízká“, ≥ střední „střední“, ≥ vysoký „vysoká“;
  nad vysokým rozpočtem navíc varování, o kolik. Bez aktivních postav obtížnost nejde určit (zobrazit to).
- **Postup:** `progress = (xp − min(level)) / (min(level + 1) − min(level))`; na úrovni 20 plný pruh bez cíle.
- **Level up čeká**, když `level < 20` a `xp ≥ min(level + 1)`. XP se přičítají vždy celé; úroveň se **sama nemění** –
  hráč ji zvýší tlačítkem, až postavu opravdu vyleveluje (může čekat i víc úrovní najednou).
- **Dělení XP družině:** `floor(total / počet aktivních)` každé aktivní postavě; zbytek po dělení propadá (ukázat
  „každá postava +N“ ještě před potvrzením).

## 5. Nestvůry – soubory a formát

- Složka `DATA_DIR/modules/dnd-5-5/monsters/` (`ctx.dataDir`), **všechny** soubory `*.json` v ní. Jeden soubor = jeden
  zdroj (`Monster Manual.json`, `Ravenloft - Horrors Within.json`…). Složka je mimo repo (`/data/` je v `.gitignore`)
  – obsah knih se **necommituje**. Modul při prvním použití složku založí a přidá do ní `README.txt` s popisem formátu.
- Formát:

```json
{
  "source": "Monster Manual (2025)",
  "tag": "MM",
  "monsters": [
    { "name": "Goblin Warrior", "cr": "1/4", "xp": 50, "type": "Fey (Goblinoid)", "size": "Small", "ac": 15, "hp": 10, "page": 142, "notes": "" }
  ]
}
```

  **Zdroj nestvůry** (požadavek Lukáše): každý soubor nese plný název zdroje `source` a krátkou značku `tag`
  (`MM` = Monster Manual, `R` = Ravenloft: The Horrors Within, `AU` = Arcana Unleashed…; 1–6 znaků, zobrazuje se
  velkými písmeny). Všechny nestvůry v souboru zdroj dědí; jednotlivá nestvůra ho může přepsat vlastním `source` + `tag`
  (pro soubor míchající víc zdrojů). Chybí‑li `source`, použije se název souboru; chybí‑li `tag`, zobrazí se plný
  název. Stejná značka u dvou různých zdrojů se nahlásí mezi problémy (načtení to nebrání).

  Povinné u nestvůry: `name`, `cr` (řetězec `"0"`, `"1/8"`, `"1/4"`, `"1/2"`, `"1"` … `"30"`). `xp` volitelné – chybí‑li, dopočítá
  se z CR. Ostatní pole volitelná, jen pro zobrazení; neznámá pole ignorovat.
- Routa modulu `GET …/modules/dnd-5-5/monsters` vrátí všechny nestvůry ze všech souborů + seznam problémů
  (soubor nejde přečíst, položka neprošla validací – se jménem souboru a pořadím položky). Vadná položka se přeskočí,
  zbytek se načte. Cache podle času změny souborů; v UI tlačítko „Načíst znovu“.
- Klíč nestvůry = `source + '/' + name`.

## 6. UI

Tři panely v levém okně modulů (`panels`): 🛡️ **Družina**, ⚔️ **Encounter**, 🎒 **Zásoby**. Styl jako zbytek aplikace
(Tailwind, `var(--accent)`), texty česky.

### 6.1 Družina
- **Aktivní postavy** nahoře: portrét, jméno, úroveň; v režimu XP navíc `xp / cíl`, pruh postupu a tlačítko **+ XP**.
  Když čeká level up: výrazný štítek **„LEVEL UP“** a tlačítko „Zvýšit úroveň“ (úroveň +1; štítek zmizí, až XP
  nestačí na další).
- **Pasivní postavy** pod nimi (sbalitelná část) – stejné údaje, bez tlačítek pro XP. Přepínač aktivní ↔ pasivní u každé postavy.
- **Přidat postavu:** výběr z postav kampaně, které modul ještě nespravuje → zadat úroveň (XP = minimum úrovně)
  a volitelně XP navíc; nová postava je aktivní.
- **Upravit / odebrat:** ruční oprava úrovně a XP; odebrání ze správy (s potvrzením) smaže `sheet` postavy.
  Při ruční změně úrovně v režimu XP: je‑li XP pod minimem nové úrovně, nastaví se na minimum.
- **+ XP družině** (nad seznamem aktivních): stejný dialog jako u postavy, výsledek se dělí podle §4.
- **Historie XP** (sbalitelná, nejnovější nahoře, posledních ~50): kdy, komu, kolik, poznámka; u každého záznamu
  **„Vrátit“** – odečte přesně to, co záznam přidal (XP neklesne pod 0), a záznam označí jako vrácený (zůstává vidět
  přeškrtnutý, podruhé vrátit nejde).
- **Režim milestone:** žádné XP, pruhy, tlačítka + XP, štítek LEVEL UP ani historie; u postavy jen úroveň a „Zvýšit úroveň“.

### 6.2 Dialog přidání XP
- Nahoře velké číslo – **součet k přidání** (dá se i přepsat ručně; jen nezáporné celé číslo).
- Tlačítka, každé kliknutí přičte: **+5, +10, +25, +50, +100, +200, +450, +700** (XP za CR 0 až 3 a navíc +5).
  Tlačítko „Vynulovat“.
- Volitelná krátká poznámka (do historie).
- Potvrzení: **Enter** nebo tlačítko s textem podle cíle – „Přidat 150 XP – Klára“ / „Přidat 600 XP družině (4 × 150)“.
  Esc zavře bez změny. Součet 0 nejde potvrdit.

### 6.3 Encounter
- **Přidání nestvůry** tlačítkem **+**: vyhledávání podle jména, filtr podle zdroje a CR; u výsledku jméno, CR, XP
  a **značka zdroje** jako malý štítek (`MM`, `R`, `AU`; plný název v tooltipu). Filtr zdrojů nabízí značku i plný
  název. Opakované přidání téže nestvůry zvýší počet. Navíc „vlastní položka“ (jméno + XP) pro nestvůru, která v souborech není.
- **Seznam**: jméno se štítkem zdroje, CR, XP za kus, počet (+/−, 0 = odebrat), XP celkem za řádek.
- Pod seznamem: **celkové XP**; pod tím **obtížnost** vůči aktivním postavám – slovně i pruhem se třemi prahy
  družiny (nízká / střední / vysoká) a výpisem, z jakých postav a úrovní se počítá.
- Pod tím (jen režim XP): **„Rozdat XP družině“** – ukáže dělení, po potvrzení přidá XP aktivním postavám, zapíše do
  historie (`kind: 'encounter'`, poznámka = „3× Goblin Warrior, 1× Bugbear“) a encounter **vyprázdní**.
- Vždy: „Vyprázdnit“ (s potvrzením).
- Prázdná složka s nestvůrami / chyby v souborech: srozumitelná hláška s cestou ke složce a seznamem problémů.

### 6.4 Zásoby
Tři řádky – **jídlo (dávky), voda, pochodně**: počet, tlačítka −1 / +1 / +5, ruční přepsání. Tlačítko
**„Uplynul den“**: odečte 1 jídlo a 1 vodu za každou aktivní postavu (neklesne pod 0; když nestačí, upozorní, kolik chybí).

### 6.5 Dialog postavy (`CharacterModal`)
Sekce modulu: zaškrtávátko „Spravovat v modulu D&D 5.5“, po zaškrtnutí aktivní/pasivní, úroveň, XP a pruh postupu
(v režimu milestone jen úroveň). Ukládá se s formulářem postavy.
**Slot `entity.form` v jádru zatím není** → nejdřív ho obecně doplnit podle `ARCHITECTURE_MODULES.md` §8.6
(samostatný commit: SDK, `<ModuleSlot>` v `CharacterModal`, katalog §8.3 – odstranit „zatím nevloženo“), pak ho použít.

## 7. Server

Modul potřebuje serverovou část kvůli souborům nestvůr a kvůli tomu, aby přidání XP a zápis do historie byly jedna operace:

| Routa (pod `/api/games/:game/modules/dnd-5-5`) | Co dělá |
|---|---|
| `GET /monsters` , `POST /monsters/reload` | §5 |
| `POST /xp/grant` `{ target: { characterId } \| 'party', total, kind, note }` | spočítá dělení, přičte XP do `sheet`, zapíše `xp-log`; vrátí nové listy a záznam |
| `POST /xp/revert/:logId` | odečte přidané XP, nastaví `revertedAt` |

`sheet`, `encounter` a `supplies` čte a zapisuje klient přes obecné datové API (`useModuleData`). V režimu milestone
`/xp/*` vrací chybu validace. Úložiště modulů nemá transakce – zápisy dělat v pořadí „listy postav, pak historie“
(jeden uživatel; riziko je přijatelné).

## 8. Fáze

1. **Pravidla a data** – manifest, `shared/` (schémata, tabulky, čisté funkce), testy.
2. **Slot `entity.form`** v jádru (obecně, samostatný commit).
3. **Družina + XP** – panel, dialog XP, historie a vrácení, sekce v dialogu postavy, routy `/xp/*`.
4. **Encounter** – načítání nestvůr, panel, rozdání XP.
5. **Zásoby** a nastavení modulu (XP / milestone) včetně skrytí všeho kolem XP.

Po každé fázi build, testy, lint zelené a samostatný commit.

## 9. Akceptační kritéria

1. Modul jde v 🧩 zapnout a vypnout; po vypnutí není v UI nic z D&D, po zapnutí jsou úrovně, XP, encounter, zásoby
   i historie zpět.
2. Přidání postavy s úrovní 3 → XP 900, pruh na 0 %. Po +1 800 XP: 2 700, štítek LEVEL UP; „Zvýšit úroveň“ → úroveň 4, štítek zmizí.
3. +XP družině 610 při 4 aktivních → každá +152, v historii jeden záznam; „Vrátit“ odečte 152 každé a záznam je označen jako vrácený.
4. Pasivní postava nedostane XP z družiny ani z encounteru a nepočítá se do obtížnosti; své hodnoty si drží.
5. Encounter načte nestvůry ze **všech** JSON souborů ve složce; vadný soubor nebo položka se ohlásí a zbytek funguje.
   U každé nestvůry je vidět značka zdroje (např. `MM`) a podle zdroje jde filtrovat.
6. Součet XP a obtížnost se přepočítají při každé změně encounteru i družiny; „Rozdat XP družině“ přidá XP, zapíše historii a vyprázdní encounter.
7. Přepnutí na milestone skryje všechno kolem XP (družina, dialog postavy, encounter); zpět na XP: postavám, jejichž
   XP jsou pod minimem jejich úrovně, se XP zvednou na minimum.
8. Zásoby: +/− a „Uplynul den“ fungují a přežijí reload.
9. Testy čistých funkcí (XP ↔ úroveň, postup, level up, dělení, obtížnost na hranách prahů, XP z CR, validace
   souboru nestvůr) a serverových rout (grant, revert, milestone).
10. Kontrola hranic modulů projde: žádný import z jádra, v jádru žádná zmínka o `dnd`.

## 10. Potvrzeno Lukášem (5. 12. 2026)

- **„Poměrově“** u XP družině = **rovným dílem** se zaokrouhlením dolů, zbytek propadá.
- **„Aktivní se zobrazuje všude“** = všude **v rámci modulu** (seznam družiny, obtížnost, XP družině, „Uplynul den“) – bez vazby na postavy ve scéně.
- Tlačítka XP: +5, +10, +25, +50, +100, +200, +450, +700.
- Historie **i** „Vrátit“ (obojí).
- Nastavení modulu v dialogu 🧩 Moduly.
- Navíc oproti poznámkám zůstává: „vlastní položka“ v encounteru a tlačítko „Uplynul den“ v zásobách.

**Stav ověření tabulek v §4:** všechny tři jsou ověřené 5. 12. 2026 proti exportům knih v `reference/` – rozpočty XP
na postavu (DMG 2024, včetně pravidla „XP se dělí rovným dílem“), XP na úroveň (PHB 2024) a XP podle CR (Monster Manual 2025).
