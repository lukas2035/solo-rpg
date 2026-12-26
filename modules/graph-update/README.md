# Aktualizace grafu (`graph-update`)

Ze scény zapíše do grafu kampaně, co se v ní stalo: nové postavy, místa a ostatní, jejich stav, tajemství, další
jména a vazby k dějové lince, nový stav linky a místo scény. **Zapisuje rovnou**, ne jako návrh – každá změna je
v historii grafu a jde vrátit (výjimka ze zásady „AI nezapisuje sama“, rozhodl Lukáš 9. 12. 2026). Napsané hráčem
AI nepřepisuje a ochrana před návratem děje je v jádře. Umí taky **shrnout a uzavřít dějovou linku**.
Architektura: `docs/ARCHITECTURE_ENTITY_GRAPH.md` §6, zadání `docs/TASK_GRAPH_3_MODULES.md` §3–4.

Zapíná se per kampaň (okno Moduly).

**Postavy scény a linka:** každá postava scény (ze seznamu, u hrané scény i ta, která v ní mluvila a pak byla odebrána) se připojí k lince scény – větou od AI, a když ji AI
nenapíše, obecnou větou „Vystupuje ve scéně ‚…‘“ (AI ji při dalším běhu v lince vidí označenou a má ji nahradit
konkrétní větou o roli postavy). Výjimkou je postava hráče (🎮 v dialogu postavy), ta by byla
u všech linek. V kampani bez postavy 🎮 platí za postavu hráče každá postava scény bez 🤖.

## Kdy běží
- **Po shrnutí scény** (hook `onSceneSummarized`), když je v nastavení zapnuté „po shrnutí rovnou zpracovat“.
- **🕸 v pásu scény** (dock u scény) – ruční spuštění pro aktuální scénu. Prázdnou scénu odmítne.
- **📚 Dohnání** (tlačítko v liště se značkou počtu): všechny nezpracované scény v pořadí děje. Nezpracovaná =
  ještě neprošla, nebo se od posledního běhu změnil její text, shrnutí či linka. Scénu 🚫 mimo příběh modul
  nezpracuje ani nepočítá (tlačítko u ní je vypnuté) a do shrnutí linky při jejím uzavření nejde.
- Scény se zpracovávají ve **frontě kampaně** jedna po druhé (fronta žije jen v paměti serveru; po restartu se
  nezpracované scény zase ukážou v dohnání). Poslední chyba fronty se ukládá a dock ji ukáže.

## Co hráč vidí (dock 🕸 u scény)
- Výsledek posledního běhu: provedené změny s tlačítkem **Vrátit** (jednotlivě i celý běh), změny, které jádro
  přeskočilo (novější hodnota z pozdější scény, věta vazby od hráče), a zahozené položky odpovědi AI s důvodem.
- Čekají-li ve scéně návrhy k potvrzení, dock na ně jen upozorní a otevře souhrnný dialog (viz níže).
- 🔍 stopa běhu (běh je vždy tajný – AI dostává tajemství entit).

## Souhrnný dialog (🕸 v liště kampaně, slot `campaign.toolbar`)
- Tlačítko se ukáže, když nějaká scéna není v grafu nebo čekají návrhy; odznak je jejich součet.
- **Seznam scén mimo graf** v pořadí děje: u každé, jestli ještě nebyla zapsaná, nebo se od zápisu změnila, a jestli
  je bez dějové linky. Když u ní selhal poslední pokus (např. došel kredit u poskytovatele AI), ukáže chybu přímo u ní.
- **Dohnání**: zpracuje všechny nezpracované scény v pořadí děje.
- **Návrhy k potvrzení** ze všech scén najednou, po scénách – entity druhu nastaveného na „zeptat se“ (výchozí
  žádný). Před přijetím jde upravit jméno a stav; přijetí entitu založí i s vazbami (a případně ji nastaví jako místo
  scény). Stejné jméno navržené ve více scénách se založí jednou – další přijetí použije už založenou entitu (doplní
  vazby a místo scény, stav nepřepíše).

## Uzavření linky (🏁 v detailu dějové linky, slot `entity.form`)
AI ze shrnutí scén linky (a stavů jejích uzavřených dílčích linek) napíše **celkové shrnutí**, které nahradí stav
linky, případně tajemství, a **nový stav nadřazené linky**. Pak se linka uzavře. Všechny zápisy patří k jednomu běhu,
takže vrácení běhu v historii linku zase otevře. Před spuštěním varuje, kolik scén nemá shrnutí a které dílčí linky
zůstanou rozehrané. Linka bez scén se jen uzavře (bez AI). Stav uzavřené linky aktualizace grafu už nemění – scény
proto zpracuj před uzavřením.

## Nastavení (okno Moduly)
- **Po shrnutí scény rovnou zpracovat** (výchozí ano).
- **Zakládání entit** po druzích (postava, místo, ostatní): rovnou / zeptat se / nezakládat; výchozí všude
  „rovnou“. Linky zakládá jen hráč.
- **Délka stavu** entity (~80 slov) a dějové linky (~250 slov) – orientační, jde do promptu.

## Data
- **U scény** (`scene`, v1): kdy a s jakou linkou byla zpracována, otisk zdroje (text + shrnutí), poslední běh,
  zahozené položky a návrhy. Otisk (`v3:…`) se počítá z obsahu scény bez jmen (postava v něm je svým id) – přejmenování
  vypravěče, postavy ani její přezdívka scénu nezmění; starší otisk (`v2:…` s postavami jménem, bez prefixu z přepisu se
  jmény) se při zjišťování stavu převede, pokud sedí.
- **Kampaň** (`job`, v1): poslední chyba fronty.
- **Záznamy běhů:** `update` (vstup `{ storylineId }`, výstup `{ changes, dropped }`) a `close`; oba tajné.
- **Použití AI:** `update` pro všechny scény včetně 🔞; bez nastavení AI shrnutí běžných scén (ve výchozím stavu s restrikcemi).

## Prompty a zprávy
`server/prompts/update.md` (aktualizace) a `server/prompts/close.md` (uzavření linky). Zpráva aktualizace: zadání
kampaně a scény → linka scény se stavem a tajemstvím → nadřazené linky → okolí linky v grafu (entity a vazby, včetně
sousedů nadřazených linek) → rejstřík ostatních entit (jména a další jména) → skrytá paměť scény → postavy scény
(id, celé jméno, přezdívka, další jména, jen na dálku 📞, odešla před koncem) → shrnutí a text scény. V textu hrané scény je mluvčí repliky uveden celým
jménem a id postavy, ne přezdívkou – dvě postavy se stejnou přezdívkou se tak nespletou. Zmínky v textu (oslovení,
vyprávění) určuje AI z kontextu: přednost má postava ze seznamu postav scény. Odpověď je JSON se seznamem operací (`createEntity`, `updateState`, `updateSecret`, `addAlias`, `link`,
`updateStoryline`, `setLocation`); neplatné položky se zahodí s důvodem, zbytek se provede.

## API (`/api/games/:game/modules/graph-update`)
`GET /status`, `POST /scenes/:scene/update`, `POST /catch-up`, `GET /scenes/:scene/result`,
`GET /proposals`, `POST /scenes/:scene/proposals/:id/accept|reject`, `POST /storylines/:id/close`.
