# D&D 5.5 (`dnd-5-5`)

Pomůcky pro hraní podle pravidel D&D 2024 (5.5): družina a zkušenosti (XP), encounter z nestvůr a zásoby.
Modul nic neposílá AI ani nemění texty kampaně. Zapíná se per kampaň (okno Moduly). Zadání je v
`docs/TASK_MODULE_DND.md`.

## Data
- **Nastavení modulu v kampani** (`DndSettings`): `leveling` – `xp` (postup za XP), nebo `milestone` (úroveň se
  zvyšuje ručně, XP se nepočítají).
- **List postavy** (`sheet`, scope `entity`, verze 1): `active`, `level`, `xp`. Postava je v družině modulu,
  právě když má list. List se maže spolu s postavou.
- **Historie XP** (`xp-log/<id>`, kolekce): kdo kolik dostal, druh (`character`/`party`/`encounter`), poznámka,
  `revertedAt`. Jména postav se ukládají, takže historie přežije smazání postavy.
- **Encounter** (`encounter`, kampaň): položky se snímkem jména, CR, XP a zdroje nestvůry, takže přežijí změnu
  souborů. Vlastní položka nemá CR ani zdroj.
- **Zásoby** (`supplies`, kampaň): počty `rations` (jídlo), `water`, `torches`; nikdy záporné.
- **Karta postavy** (`sheet-card`, scope `entity`, verze 1): `attacks`, `spells` – názvy útoků a kouzel ze sheetu
  D&D Beyond vybrané na kartu v panelu Sheety.

## Rozšiřující body
Server (`server/`):
- routy pod `/api/games/:game/modules/dnd-5-5`:
  - `GET /monsters`, `POST /monsters/reload` – nestvůry ze všech `*.json` ve složce `DATA_DIR/modules/dnd-5-5/monsters/`
    a seznam problémů; cache podle času změny souborů. Složku i `README.txt` s formátem založí první načtení;
  - `POST /xp/grant` – přidá XP postavě nebo družině (každé aktivní `floor(total / počet)`) a zapíše záznam historie;
  - `POST /xp/revert/:logId` – odečte přesně to, co záznam přidal, a označí ho jako vrácený (podruhé 409);
  - v režimu milestone obě vrací 400.

  List postavy, encounter a zásoby klient zapisuje přes obecné REST rozhraní dat modulu (`/data/sheet?entity=`,
  `/data/encounter`, `/data/supplies`).
- `lifecycle.onSettingsChanged` – při přepnutí milestone → XP zvedne XP pod minimem úrovně na minimum (všechny listy).

Klient (`client/`):
- `Provider` (`PartyProvider`) – listy postav, historie XP a operace nad nimi; po načtení kampaně a po změně režimu
  postupu se znovu načte;
- panel **Družina** (🛡️) – aktivní a pasivní postavy, přidání XP, zvýšení úrovně, historie s „Vrátit“;
- panel **Encounter** (⚔️) – výběr nestvůr (hledání, filtr zdroje a CR, vlastní položka), obtížnost vůči aktivním
  postavám, „Rozdat XP družině“ (zapíše `kind: 'encounter'` a encounter vyprázdní);
- panel **Sheety** (📜) – karty postav ze sheetů D&D Beyond: AC, HP se zraněním a léčením (zapíše do sheetu),
  sloty kouzel (jako v D&D Beyond: ● utracený, ○ volný; klik na ○ utratí, na ● vrátí – userscript klikne na slot
  v záložce Spells), útok kouzlem a DC, vybrané útoky a kouzla (zásah / DC, zranění) a seznam všech s ★ pro výběr
  (`sheet-card`; bez vybraných útoků ukazuje všechny). Funguje přes most `client/ddbBridge.ts` ↔ userscript
  `userscripts/dndbeyond-bridge.user.js` (Tampermonkey): sheet otevřený z aplikace (panel nebo 🔗 v liště postav)
  posílá stav přes `postMessage` oknu, které ho otevřelo, a na pokyn klikne v sheetu na Damage / Heal. Útoky
  a kouzla jsou v DOM sheetu jen u otevřené záložky, proto userscript po načtení (a na ↻ v kartě) přepne Spells →
  Actions a vrátí původní záložku. Postava se páruje podle ID v odkazu na sheet. Panel jde připnout navrch (📌, §8.4
  `docs/ARCHITECTURE_MODULES.md`);
- panel **Zásoby** (🎒) – jídlo, voda, pochodně (−1 / +1 / +5, ruční přepsání) a „Uplynul den“ (−1 jídlo a −1 voda
  za každou aktivní postavu, upozorní, kolik chybělo);
- `Settings` – volba XP / milestone v okně Moduly; v režimu milestone je všechno kolem XP skryté;
- slot `entity.form` – sekce „Spravovat v modulu D&D 5.5“ v dialogu postavy, ukládá se přes `useFormSubmit`.

## Data nestvůr
`scripts/` převádí exporty příruček na JSON nestvůr do `data/modules/dnd-5-5/monsters/` (necommituje se).
Skript běží mimo aplikaci (výjimka v `docs/ARCHITECTURE_MODULES.md` §3.4).

## Testy
`test/` běží v testech BE nad skutečným Postgresem (`npm.cmd run test -w solo-rpg-be`). Testy smějí importovat
z jádra (výjimka v `docs/ARCHITECTURE_MODULES.md` §3.4).
