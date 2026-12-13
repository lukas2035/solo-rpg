# Začátek scény (`scene-opening`)

Generátor 🌅 pro nové scény. Napíše úvod scény – atmosféru, prostředí a výchozí situaci. U hrané scény umí navíc
vytvořit **tajné pozadí**, tedy co se ve scéně doopravdy děje. To vidí jen AI. Volitelně připraví prompt pro
Midjourney. Architektura: `docs/ARCHITECTURE_AI_GENERATION.md` §9.1.

Zapíná se per kampaň (okno Moduly). Spouští se tlačítkem ✨ v pásu scény → „Začátek scény“. Funguje v hrané scéně
i v próze.

## Dialog
- **Zadání scény** – předvyplněné ze scény (`SceneMeta.aiPrompt`). Při generování se do scény uloží a dostane ho
  i každý další generátor a vypravěč.
- **Styl pro 🔞 scény** – zaškrtnutí připíše na konec zadání blok stylu z nastavení modulu, odškrtnutí ho smaže (od
  řádku `**Styl scény (🔞):**` do konce). Zda je zaškrtnuté, se pozná ze zadání. Generování se stylem označí
  scénu 🔞, takže běh použije AI pro 🔞. Prázdné zadání scény 🔞 má styl předvyplněný.
- **Délka** – krátký / střední / delší úvod.
- **Navázat na předchozí scénu „…“** – jen když scéna má předchozí (podle pořadí; scény 🚫 mimo příběh se přeskočí). AI dostane shrnutí předchozí
  scény (`SceneMeta.summary`) a krátký konec jejího textu, jen pro tento běh – do zadání scény se nic neuloží. Chybí‑li
  shrnutí nebo je zastaralé, dialog na to upozorní. Výjimka z hranice kontextu (materiál mimo aktuální scénu jinak
  přináší sestavovač kontextu) – volba se týká jen tohoto generátoru a hráč ji zapíná sám (rozhodl Lukáš).
- **Tajné pozadí scény** – jen v hrané scéně: *Ne* / *Nech na AI* (výchozí) / *Vždy*. Při „Nech na AI“ AI sama
  rozhodne, jestli scéně skryté dno prospěje (skryté motivy, hrozba, záhada). U klidné nebo přechodové scény ho
  vynechá a dialog ukáže její krátké zdůvodnění.
- **Nápady pro tajné pozadí** – jen když tajné pozadí není „Ne“. Hráč napíše možnosti (třeba „policie je napojená
  a případ zamete“ / „policie opravdu vyšetřuje“) a AI jednu vybere nebo vymyslí lepší – hráč neví kterou. Každý
  nápad na vlastní řádek; odrážky se doplní samy (napsané odrážky nebo čísla se odeberou, `secretHintList`). Jen pro
  tento běh: do zadání scény se neukládají, takže je další generátory (Tah vypravěče) nevidí; vybraná varianta
  skončí ve skryté paměti. Vyplněné nápady znamenají, že pozadí vznikne vždy (i při „Nech na AI“).
- **Připravit prompt pro Midjourney** – po vygenerování textu se spustí druhý běh. Tlačítkem „Znovu z textu“ jde
  prompt připravit z ručně upraveného úvodu.
- **Vložit do scény** – hraná scéna: záznam vypravěče; próza: text na konec dokumentu. Teprve teď se tajné pozadí
  zapíše do skryté paměti scény 🔒. Zahozený nebo znovu vygenerovaný text nic nezanechá.

Volby dialogu (délka, předchozí scéna, tajné pozadí, Midjourney) si modul pamatuje v nastavení kampaně.

## Data
- **Nastavení modulu v kampani** (`OpeningSettings`): poslední volby dialogu a text stylu pro 🔞 scény
  (`adultStyle`; výchozí text je v `shared/index.ts`, upravuje se v okně Moduly).
- **Skrytá paměť scény**: položka „Tajné pozadí scény“ s `runId` běhu, ze kterého vzešla.
- **Scéna**: generování ukládá zadání scény (`aiPrompt`) a příznak 🔞 (`adult`) přes `ctx.storage.updateScene`.
- **Použití AI**:
  - `text` – úvod scény; když není nastavené, použije se AI vypravěče;
  - `text-adult` – úvod scény 🔞; když není nastavené, použije se AI vypravěče;
  - `image-prompt` – prompt obrázku; když není nastavené, použije se AI promptů obrázků.

## Prompty
Systémové prompty jsou v `server/prompts/` a čtou se při každém běhu (úprava platí bez restartu serveru):
- `opening.md` – úvod scény;
- `secret-background.md` – připojí se, když je tajné pozadí „Vždy“ nebo „Nech na AI“; model ho oddělí řádkem
  `=== TAJNÉ POZADÍ ===`. Obsahuje i pravidla pro nápady hráče (sekce zprávy „Nápady pro tajné pozadí“);
- `secret-decide.md` – připojí se navíc při „Nech na AI“ bez nápadů: kdy se pozadí hodí a kdy ne. Když ho AI
  nevytvoří, napíše za oddělovač `ŽÁDNÉ – důvod`;
- `image-prompt.md` – prompt pro Midjourney (upravená kopie promptu jádra).

Zpráva pro AI obsahuje zadání kampaně, zadání scény, kontext (builder), skrytou paměť, předchozí scénu (je‑li volba zapnutá; shrnutí a konec textu), scénu (místo se stavem,
popis, postavy – v hrané scéně rozdělené na hráčovy a ostatní) a konec dosavadního textu scény, má‑li
scéna už nějaký text. Prompt obrázku dostane jen zadání, název a místo scény a hotový text úvodu – bez kontextu
a bez skryté paměti.

## Rozšiřující body
Server (`server/`), routy pod `/api/games/:game/modules/scene-opening`:
- `POST /scenes/:scene/generate` – `{ brief, length, secret: 'off' | 'auto' | 'always', secretHints, previous }` →
  `{ runId, text, hasSecret, noSecretReason, sceneUpdated }`; tajné pozadí nikdy nevrací;
- `POST /scenes/:scene/image-prompt` – `{ parentRunId, text }` → `{ runId, prompt }`;
- `POST /scenes/:scene/accept` – `{ runId }` → `{ memoryItemId }`; zapíše tajné pozadí do skryté paměti,
  opakované volání nic nezdvojí.

Klient (`client/`): generátor `opening` (dialog), formulář nastavení modulu.

## Testy
`test/opening.test.ts` (styl 🔞, parsování, snapshoty zpráv) a `test/routes.test.ts` (routy nad Postgresem se stubem
AI): `npm.cmd run db:up ; npm.cmd run test -w solo-rpg-be`.
