# Experimentální AI vypravěč (`experimental-narrator`)

AI vede kampaň jako režisér. Puls a napětí kampaně určují, co se má stát. Režie připraví zadání (brief) a vede
události a zvraty. Automatický kontext kampaně posílá vypravěči shrnutí předchozích scén, vlákna a postavy.
Modul je experimentální a výsledky jsou nespolehlivé.

Zapíná se per kampaň (okno Moduly). V kampani se pak zapíná **per scéna**: checkbox v nastavení AI scény.
Nová scéna převezme zapnutí od sousední scény. Ve scéně bez zapnutého modulu píše jen běžný vypravěč jádra.

Kampaně z doby, kdy byl pokročilý režim v jádru: migrace scén na verzi 12 zahodila `aiMode` i stav Režie a migrace
DB 0015 systém pravidel, přepis pulsu a ručně vybrané kontextové scény. Po přechodu jsou všechny scény bez modulu;
modul je potřeba v kampani zapnout a nastavit znovu.

## Data
- **Nastavení modulu v kampani** (`NarratorSettings`): systém pravidel pro Režii a ruční přepis pulsu (napětí, fáze).
- **Data modulu u scény** (`scene`, scope `entity`, verze 1, `SceneDataSchema`):
  - `active` – modul je ve scéně zapnutý;
  - `contextSceneIds` – ručně vybrané kontextové scény (prázdné = všechny předchozí);
  - `director` – rozpracovaný brief a probíhající událost.

  Data se mažou spolu se scénou.
- **Události modulu** (`ctx.events`):
  - `brief.created`, `beat.accepted`;
  - `event.started`, `event.resolved`, `event.abandoned`.

  Z `beat.accepted` se počítá puls kampaně.
- **Použití AI** `context-scenes` („Výběr kontextových scén“). Když není nastavené, použije se AI vypravěče.

## Rozšiřující body
Server (`server/`):
- hooky vypravěče:
  - `beforeGenerate` – kontext kampaně do slotu `context` a brief do slotu `direction`; blokuje, když brief
    čeká na výsledek hodu;
  - `onSuggestionAccepted` – spotřebuje brief, posune událost a zapíše beat;
  - `onSceneForgotten` – zahodí brief scény;
- routy pod `/api/games/:game/modules/experimental-narrator`:
  - `GET`/`PUT /scenes/:scene` – nastavení scény; `inherit: true` převezme `active` od sousední scény;
  - `GET /scenes/:scene/director`;
  - `POST`/`PATCH`/`DELETE /scenes/:scene/director/brief`;
  - `DELETE /scenes/:scene/director/event`;
  - `POST /scenes/:scene/context-scenes` – AI návrh kontextových scén, nic neukládá.

Klient (`client/`):
- `Provider` (`DirectorProvider`):
  - drží stav Režie aktuální scény;
  - přes `useNarratorGuard` před generováním vytvoří brief, nebo vyžádá výsledek hodu;
  - „Přeskočit režii“ nastaví jednorázový příznak, který strážce jednou propustí;
- sloty:
  - `scene.dock` – panel Režie;
  - `scene.inputToolbar` – tlačítko 🎬;
  - `scene.aiSettings` – zapnutí ve scéně a souhrn stavu;
  - `scene.form` – výběr kontextových scén, ukládá se přes `useFormSubmit`;
- `Settings` – formulář nastavení modulu.

## Testy
`test/` běží v testech BE nad skutečným Postgresem (`npm.cmd run test -w solo-rpg-be`). Testy smějí importovat
z jádra (výjimka v `docs/ARCHITECTURE_MODULES.md` §3.4).

Golden test `narratorPrompt.golden.test.ts` hlídá přesné znění promptu vypravěče se zapnutým modulem.
