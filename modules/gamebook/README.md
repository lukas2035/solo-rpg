# Gamebook (`gamebook`)

Hraní příběhu na pokračování ve scénách typu **próza**. AI napíše situaci rovnou do textu scény a pod ním nabídne
varianty, jak pokračovat. U riskantních variant **hodí aplikace**; AI dostane jen hotový výsledek (úspěch / neúspěch),
nikdy číslo ani procenta. Text i nové varianty jsou jedno volání AI. Zadání a důvody návrhu:
`docs/TASK_MODULE_GAMEBOOK.md`.

## Než začneš
- **Přiřaď AI v 🧠.** Použití „Gamebook“ a „Gamebook 🔞“ dědí AI prózy, dokud jim nedáš vlastní. Mají‑li běžné scény psát
  AI s restrikcemi a scény 🔞 AI bez nich, **musí mít každé jinou AI**.
- **Zapnutí modulu přepne sestavovač kontextu kampaně** na „Předchozí scény“ – i v kampani, která používala kontext
  z grafu, a platí to pro všechny generátory. Zpátky ho dáš v 🧠.
- Osobu, čas a styl psaní napiš do zadání kampaně (🧠 „Zadání pro generátory“). Bez nich AI píše v druhé osobě
  přítomného času.

## Hraní
Všechno je hned pod textem scény (slot `scene.proseEnd`).

1. **Prázdná scéna:** zadání scény, 🔞 a **Začít**. Zadání i 🔞 se uloží do scény.
2. **Varianty** A, B, C… nebo **Vlastní** (s volitelnou obtížností, Ctrl+Enter odešle). Hod padne při výběru a hned je vidět.
3. AI napíše pokračování, které se vloží na konec textu. Text jde kdykoli upravit, AI vychází z upravené verze.
4. Když je cíl scény rozhodnutý, modul nabídne **🏁 Ukončit scénu**. Pokračovat jde i tak. Shrnutí z ukončení je to,
   co se o scéně dozví další scény.

Pod variantami:
- **↩ Krok zpět** – smaže text posledního tahu a vše za ním, vrátí předchozí varianty. Jde opakovat až na začátek.
  Smazaný text vrátí Ctrl+Z (varianty ne).
- **🔁 Napsat znovu** – stejná volba i hod, nový text; volitelný pokyn platí jen pro tento běh.
- **🎲 Jiné varianty** – jen nové varianty k současnému textu. Hodí se i po větší ruční úpravě.
- **🔍** – stopa posledního běhu.

Ve scéně, která už text má, ale nehrála se, je jen tlačítko **🎲 Navrhnout varianty**.

**Když se něco nepovede:**
- AI selže po hodu → **Zkusit znovu** použije stejnou volbu i stejný hod.
- Přepneš scénu, zatímco AI píše → text do jiné scény nespadne; po návratu ho modul nabídne k vložení.
- AI vrátí text bez variant → text se použije a varianty jdou navrhnout zvlášť.
- Začátek posledního tahu v textu už není (smazaný odstavec) → modul nabídne vrátit jen varianty.

## Nastavení (okno Moduly)
Počet variant (podle situace, nebo pevně 2–6), jak často mají být riskantní, délka textu, šance pro jednotlivé
obtížnosti (výchozí 80 / 60 / 40 / 15 %), kolik předchozích scén a kolik textu aktuální scény AI dostane, doplněk promptu
a doplněk jen pro scény 🔞. Změna šancí platí hned i pro zobrazené varianty, už hozené volby se nemění.

## Kontext a scény 🔞
Sestavovač „Předchozí scény“ pošle shrnutí posledních scén před aktuální v pořadí příběhu. Vynechá scény 🚫 mimo příběh,
přes rozpočet kontextu vynechává od nejstarší. AI nevolá a nic nezapisuje.

Plné shrnutí scény 🔞 dostanou jen další scény 🔞. Do **běžné** scény jde jen její **neutrální shrnutí** (2–4 věty bez
explicitních detailů). Vzniká samo po uložení shrnutí scény 🔞; když chybí, doplní se před tahem v běžné scéně. Když se
nepovede, scéna se vynechá s varováním ve stopě 🔍 a tah pokračuje. Upravit ho jde ve formuláři scény. S jiným
sestavovačem kontextu se neutrální shrnutí nevytváří, protože ho nikdo nečte.

## Data
- `state` (u scény, zapisuje jen server): `turns` (nejvýš 200, poslední nese platné varianty), `pending` (zvoleno
  a hozeno, čeká na text), `draft` (vygenerováno, ještě není v próze).
- `neutral` (u scény 🔞): text a otisk shrnutí, ze kterého vznikl. Jiný otisk = zastaralé.
- Samotný text je obyčejná próza scény; po vypnutí modulu zůstává čitelná a upravitelná, varianty se po zapnutí vrátí.
- Záznamy běhů: generátory `turn` (text a varianty) a `choices` (jen varianty). Neutrální shrnutí je v historii AI
  požadavků, stopu 🔍 nemá.

## Rozšiřující body
**Sloty:** `scene.proseEnd` (hra), `scene.form` (neutrální shrnutí). **Hook:** `onSceneSummarized`.
**Akce:** `insertIntoScene({ at: 'end' })`, `truncateProse`, `saveProse`, `openSceneEnd`; id odstavců
(`useProseBlockIds`) jen ve scénách, kde se hraje.

Routy pod `/api/games/:game/modules/gamebook/scenes/:scene`:

| Routa | Co dělá |
|---|---|
| `GET /` | stav scény (`SceneView`) |
| `POST /start` `{ brief, adult }` | uloží zadání a 🔞, vygeneruje úvod → `draft` |
| `POST /choose` `{ choiceId }` nebo `{ text, difficulty }` | hod, uloží `pending` |
| `DELETE /pending` | zpět k variantám |
| `POST /turn` `{ instruction? }` | pokračování z `pending` → `draft` (bez tahů úvod) |
| `POST /accept` `{ runId, firstBlockId }` | `draft` → tah; opakování nic nezdvojí |
| `DELETE /draft` | zahodí nevložený text, volba zůstane |
| `POST /choices` | jen varianty |
| `POST /revert` `{ keepDecision }` | odebere poslední tah |
| `GET`, `PUT /neutral` `{ text }` | neutrální shrnutí; prázdný text ho smaže |

Ve scéně běží nejvýš jedna změna naráz, další skončí chybou 409. Hod i šanci počítá výhradně server.

## Prompty
`server/prompts/turn.md` a `server/prompts/neutral-summary.md` se čtou při každém běhu, jde je ladit bez restartu.
Zprávu tahu skládá `server/messages.ts`: stálé bloky první, proměnlivé na konec. Odpověď čte `server/parse.ts`, tolerantně
k drobným odchylkám formátu.

## Testy
`test/rules.test.ts` (hod, nastavení), `test/parse.test.ts` (odpovědi AI), `test/messages.test.ts` (zprávy),
`test/context.test.ts` (sestavovač), `test/routes.test.ts` (routy nad Postgresem se stubem AI):
`npm.cmd run db:up ; npm.cmd run test -w solo-rpg-be`.
