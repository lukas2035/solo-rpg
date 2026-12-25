# Zadání: modul „Gamebook“ (`gamebook`)

Zadání pro implementaci. Sepsal Claude (Opus 5.6) 24. 12. 2026 z rozhovoru s Lukášem. **Stav: hotovo, všech šest fází (24. 12. 2026).** Popis modulu: `modules/gamebook/README.md`.
Pravidla repa: `AGENTS.md`. Architektura: `docs/ARCHITECTURE_MODULES.md` (§8.6 postup pro nový slot, §12 kontrolní
seznam), `docs/ARCHITECTURE_AI_GENERATION.md` (§4 generátory, §5 sestavovač kontextu, §5a–5b zadání, §8.2 vložení do
scény). Vzory: `modules/scene-opening` (próza, zadání scény, 🔞), `modules/narrator-turn` (tah, stav u scény),
`modules/context-graph` (sestavovač kontextu).

## 1. Co modul dělá

Hraní lineárního příběhu s AI jako gamebook, ve scénách typu **próza**:

1. Hráč založí scénu, napíše zadání (o čem je, atmosféra, čeho chce dosáhnout) a klikne na **Začít**.
2. AI napíše situaci rovnou do textu scény. Pod koncem textu se objeví **varianty** A, B, C… a pole **Vlastní**.
3. Některé varianty mají šanci na úspěch. Po výběru **hodí aplikace** a výsledek je hned vidět.
4. AI dostane volbu i výsledek, napíše pokračování a nové varianty – **jedním voláním**.
5. Když scéna dospěje ke konci, AI to oznámí a modul nabídne její ukončení. Hráč založí další scénu.

Text je obyčejná próza: hráč ho může kdykoli upravit a AI při dalším tahu vychází z upravené verze.

**Mimo rozsah první verze:** víc větví příběhu vedle sebe (jen krok zpět), statistiky a inventář postavy, stupně
úspěchu, hrané scény (`play`), graf entit, vlastní obrázky a zvuky, zkracování dlouhé scény průběžným shrnutím.

## 2. Rozhodnutí z rozhovoru (neotevírat)

- Modul **v této aplikaci**, ne nová aplikace. Lukáš na gamebook použije samostatnou kampaň bez modulů grafu.
- **Mechaniku dělá aplikace, ne AI.** AI u varianty určí jen **stupeň obtížnosti**. Procenta doplní aplikace
  podle tabulky v nastavení, aplikace hodí a vyhodnotí. AI dostane hotové „ÚSPĚCH“ / „NEÚSPĚCH“ a jen ho popíše.
  Hozené číslo ani procenta se jí neposílají.
- U **vlastní varianty** volí obtížnost hráč, výchozí je „bez rizika“ (žádné volání AI navíc).
- Výsledek je jen úspěch, nebo neúspěch. Neúspěch příběh zkomplikuje, neukončí ho.
- Text jde **rovnou do scény** bez potvrzování – další výjimka z pravidla „AI jen navrhuje“ (jako `narrator-turn`).
  Při implementaci ji doplnit do `AGENTS.md`.
- Zvolená varianta se do prózy **nevypisuje**; AI ji zapracuje do děje, aby text zůstal čitelný jako povídka.
- Graf entit se nepoužívá. Z entit jádra stačí **postavy scény**; návaznost drží **shrnutí předchozích scén**.
- Volání AI má být levné: jedno na tah, vstup se stropem.
- Běžné scény píše AI s restrikcemi, scény 🔞 AI bez restrikcí (stávající příznak `SceneMeta.adult`).

## 3. Co doplnit do jádra (nejdřív, obecně, samostatné commity)

Vše podle `ARCHITECTURE_MODULES.md` §8.6: bez zmínky o modulu, s doplněním SDK a dokumentace. Bez zapnutého modulu se
UI ani chování nezmění.

### 3.1 Slot `scene.proseEnd`
- **Kde:** `ProseEditor`, uvnitř rolované stránky hned za textem. Props `{ sceneId }`. Stávající
  `scene.proseDock` nestačí: je až pod stránkou, mimo rolování.
- Editor ho dostane jako obecný prop (`pageEnd?: ReactNode`), stejně jako `toolbarEnd` a `blockBadges`; slot do něj
  vkládá `StoryEditor`.
- **Rozložení:** obsah slotu má šířku a okraje sloupce textu (`.prose-sheet`), a to i v interaktivním pohledu a vedle
  sloupce fotopříběhu. Je hned pod posledním odstavcem a pod ním zůstane volné místo (asi třetina výšky stránky),
  aby varianty nebyly nalepené na spodní hraně. Pozor: `EditorContent` má dnes `min-h-full` a obsah pod krátkým
  textem by odsunul pod stránku; platit to má dál jen bez obsahu slotu.
- Klik do slotu nesmí přesunout kurzor do editoru. Klik do prázdného místa pod textem funguje jako dosud.
- Písmo a barvy: slot není součást prózy, použije písmo a barvy aplikace a musí být čitelný na libovolném pozadí
  stránky (vlastní tmavý podklad panelu).
- Doplnit `SlotId`, `SlotPropsBySlot` a katalog v §8.3.

### 3.2 Vložení na konec prózy
- `insertIntoScene(content, options?: { at?: 'cursor' | 'end' })`, výchozí `'cursor'` = dnešní chování.
- `'end'`: vždy na konec dokumentu bez ohledu na kurzor. Prázdné odstavce na konci se před vložením odstraní.
  Stránka se posune na **začátek** nového textu, aby ho hráč četl odshora; kurzor ani fokus se nemění.
- `SceneInsertResult` dostane `blockIds: string[]`: id vložených textových bloků, když je některý modul vyžaduje
  (`useProseBlockIds`), jinak prázdné. U hrané scény prázdné.

### 3.3 Odříznutí konce prózy
- Akce `truncateProse(fromBlockId: string): Promise<boolean>`: odstraní z prózy aktuální scény blok s tímto id
  a vše za ním a dokument uloží. Blok neexistuje → `false`, nic se nezmění.
- Jeden krok historie editoru, takže Ctrl+Z ho vrátí.

### 3.4 Ukončení scény z modulu
- Akce `openSceneEnd(): Promise<void>`: uloží rozpracovanou prózu a otevře pro aktuální scénu stejný dialog jako 🏁 v pásu scény (`SceneEndModal`).
  Funguje i s vypnutou předvolbou `trackSceneEnd`.

## 4. Manifest a data

```ts
id: 'gamebook', name: 'Gamebook', icon: '📖'
description: 'Příběh na pokračování ve scénách typu próza: AI napíše situaci a nabídne varianty, jak pokračovat. '
  + 'U riskantních hodí aplikace. Kontext pro AI jsou shrnutí předchozích scén.'
contextBuilder: { label: 'Předchozí scény', hint: 'Shrnutí posledních scén v pořadí příběhu, bez grafu.' }
```

### 4.1 Použití AI

| Klíč | K čemu | `fallback` |
|---|---|---|
| `turn` | tahy a varianty v běžných scénách | `prose` |
| `turn-adult` | tahy a varianty ve scénách 🔞 | `prose` |
| `neutral-summary` | neutrální shrnutí scény 🔞 (§8.2) | `summary-adult` |

Od 25. 12. 2026 má `turn-adult` fallback `prose-adult`, takže se AI přepíná podle scény sama i bez přiřazení v 🧠.

### 4.2 Generátory
`turn` (text i varianty) a `choices` (jen varianty). Oba `sceneModes: ['prose']`, `aiUsage: 'turn'`,
`aiUsageAdult: 'turn-adult'`. Bez klientského dialogu, takže nejsou v nabídce ✨; stopu 🔍 mají.

### 4.3 Nastavení (dialog 🧩 Moduly)

| Pole | Hodnoty | Výchozí |
|---|---|---|
| `choiceCount` | `'auto'` (2–5 podle situace) nebo pevně 2–6 | `'auto'` |
| `risk` – jak často mají být varianty riskantní | `'rare'` / `'balanced'` / `'often'` | `'balanced'` |
| `length` – délka textu tahu | `'short'` (80–150 slov) / `'medium'` (150–300) / `'long'` (300–500) | `'medium'` |
| `chances` – šance v % (celá čísla 1–99) | `easy` / `medium` / `hard` / `extreme` | 80 / 60 / 40 / 15 |
| `sceneTextTokens` – strop textu aktuální scény | 2 000–30 000 | 8 000 |
| `summaryCount` – kolik předchozích scén poslat | 0–20 | 6 |
| `extraPrompt` – vlastní doplněk promptu | text do 4 000 znaků | prázdný |
| `adultPrompt` – doplněk jen pro scény 🔞 | text do 4 000 znaků | prázdný |

Osoba, čas a styl psaní do nastavení **nepatří**: píší se do zadání kampaně (🧠 „Zadání pro generátory“).

### 4.4 Data scény
Klíč `state`, `scope: 'entity'`, `entityKinds: ['scene']`, zapisuje **jen server**.

```ts
type Difficulty = 'none' | 'easy' | 'medium' | 'hard' | 'extreme'
interface Choice { id: string; text: string; difficulty: Difficulty }
interface Decision {
  choiceId: string | null            // null = vlastní varianta
  text: string
  difficulty: Difficulty
  chance: number | null              // snímek z nastavení v okamžiku hodu; null = bez rizika
  roll: number | null                // 1–100
  success: boolean | null
}
interface Turn {
  id: string; runId: string; createdAt: number
  decision: Decision | null          // volba, která k tahu vedla; null = začátek scény nebo jen varianty
  hasText: boolean                   // false = tah přidal jen varianty k textu hráče
  firstBlockId: string | null        // kde v próze text tahu začíná
  choices: Choice[]
  ending: string | null              // scéna dospěla ke konci – krátký důvod
}
interface GamebookState {
  turns: Turn[]                      // poslední tah nese platné varianty; nejvýš 200, starší se zahodí
  pending: Decision | null           // zvoleno a hozeno, čeká na text
  draft: (Omit<Turn, 'firstBlockId'> & { text: string }) | null   // vygenerováno, ještě není v próze
}
```

Druhý klíč `neutral` (scéna, zapisuje jen server): `{ text: string, sourceHash: string }` – §8.2. Původně měl být
`clientWritable`; úpravu hráče ale ukládá routa `PUT /neutral`, aby otisk shrnutí počítal server a rozběhnutá AI úpravu
nepřepsala.

## 5. Pravidla mechaniky (čisté funkce, s testy)

- **Obtížnosti a popisky:** `none` bez rizika, `easy` snadná, `medium` střední, `hard` těžká, `extreme` skoro nemožná.
- Hod je celé číslo 1–100 na **serveru** (`crypto.randomInt(1, 101)`); generátor čísel jde v testech podstrčit.
  **Úspěch = hod ≤ šance.** U `none` se nehází.
- Hod padne při **výběru varianty** a hned se uloží do `pending`. Když AI selže, „Zkusit znovu“ použije **stejnou
  volbu i stejný hod**.
- Krok zpět a nový výběr znamenají nový hod. Že jde takhle hod „opravit“, nevadí, je to sólová hra.

## 6. Průběh tahu

Klient posune stav ve třech krocích; server hlídá, že odpovídají uloženému stavu, a nepustí ve scéně dva běhy naráz
(`ConflictError`).

1. **Výběr** – `choose`: server vyhodnotí volbu, uloží `pending`, vrátí `Decision`. Klient hned ukáže výsledek.
2. **Generování** – klient zavolá `saveProse()` (AI musí vidět i úpravy z poslední vteřiny) a pak `turn`. Server
   zavolá AI a výsledek uloží jako `draft`.
3. **Vložení** – klient vloží text přes `insertIntoScene({ markdown }, { at: 'end' })`, uloží prózu a zavolá `accept`
   s id prvního bloku. Server z `draft` udělá tah a smaže `pending`.

- **Přepnutí scény nebo zavření aplikace během generování:** `draft` zůstane u scény. Po návratu modul ukáže
  „Vygenerovaný text ještě není ve scéně“ s tlačítky **Vložit** a **Zahodit**. Sám nevkládá, protože nepozná, jestli
  text v próze už není.
- Modul u scén, kde se hraje, zapne `useProseBlockIds(true)`.

### 6.1 Akce nad posledním tahem
- **↩ Krok zpět:** `truncateProse(firstBlockId)`, potom `revert`. Zmizí text tahu a platí zase předchozí varianty. Jde
  opakovat až na začátek scény. Před provedením potvrzení, že se smaže **všechno od tohoto místa do konce scény**,
  i to, co tam hráč dopsal. U tahu bez textu (`hasText: false`) se próza nemění.
- **🔁 Napsat znovu:** totéž, ale volba i hod zůstanou a AI napíše tah znovu. Volitelný pokyn („kratší“, „víc
  dialogů“) platí jen pro tento běh.
- **🎲 Jiné varianty:** generátor `choices` nad aktuálním textem; text scény se nemění, varianty posledního tahu se
  nahradí. Hodí se i po větší ruční úpravě.
- Když `truncateProse` vrátí `false` (hráč odstavec smazal nebo zmizela id bloků), modul to řekne a nabídne vrátit jen
  varianty; text si hráč smaže sám.

## 7. UI

Všechno je ve slotu `scene.proseEnd`. Panel se ukáže jen ve scéně typu próza.

**Prázdná scéna:**
- Pole **Zadání scény** (`SceneMeta.aiPrompt`, limit 5 000 znaků) s nápovědou „o co jde, atmosféra, čeho chceš
  dosáhnout“, zaškrtávátko **🔞** (`SceneMeta.adult`) a tlačítko **Začít**. Obojí se uloží do scény.
- Upozornění, když předchozí scéna nemá aktuální shrnutí (AI by na ni nenavázala). Začít jde i tak.

**Scéna s textem, ale bez tahů:** tlačítko **Navrhnout varianty** (generátor `choices`, vznikne tah s `hasText: false`).

**Varianty:**
- Tlačítka pod sebou: písmeno, text a u riskantních procenta s barvou podle obtížnosti (název obtížnosti v tooltipu).
- Poslední řádek **Vlastní**: textové pole, výběr obtížnosti (výchozí bez rizika, u ostatních se ukážou procenta),
  odeslání tlačítkem nebo Ctrl+Enter.
- Pod nimi drobně ↩, 🔁, 🎲 a 🔍 (stopa posledního běhu přes `showGenerationRun`).

**Po výběru:** ostatní varianty zmizí, zůstane zvolená s výsledkem, např. „🎲 62 při šanci 45 % – neúspěch“,
a „AI píše…“. Při chybě hláška, **Zkusit znovu** (stejný hod) a **Zpět k variantám** (zruší `pending`).

**Konec scény** (`ending`): rámeček s důvodem a tlačítkem **🏁 Ukončit scénu** (`openSceneEnd`). Varianty a Vlastní
zůstávají, takže hráč může pokračovat.

**Dlouhá scéna:** když se text nevejde do `sceneTextTokens`, drobné upozornění „AI už nevidí začátek scény – zvaž její
ukončení“.

## 8. Co dostane AI

### 8.1 Zpráva tahu
Systémová zpráva: `server/prompts/turn.md` (čte se při každém běhu), délka, počet variant, četnost rizika,
`extraPrompt` a u scén 🔞 `adultPrompt`. Uživatelská zpráva, **stálé bloky první** (kvůli možnému cachování u providera):

1. `briefMarkdown`, `sceneBriefMarkdown`, `contextMarkdown`, `memoryMarkdown` – povinné, hlídá je jádro;
2. scéna: název, místo, popis a postavy s poznámkami; hráčova postava zvlášť (`playerCharacterTest`);
3. **dřívější volby** („– skočit partnerovi do řeči → neúspěch“, nejvýš 30) – jen když je začátek textu oříznutý;
4. text scény z uloženého dokumentu (`proseDocToMarkdown`, bez obrázků), konec do `sceneTextTokens`, řez na odstavci;
5. poslední volba s výsledkem: `Hráč zvolil: …` a `Výsledek: ÚSPĚCH` / `Výsledek: NEÚSPĚCH` / `Výsledek: bez hodu`;
6. úkol (začátek scény / pokračování / jen varianty) a případný pokyn hráče.

Pravidla v promptu:
- Zapracuj zvolenou akci do děje, popiš její následky a zastav se v místě, kde se má hráč rozhodnout. Za hráčovu
  postavu nedělej další zásadní rozhodnutí.
- Výsledek je daný, neměň ho a nezlehčuj. Neúspěch = komplikace nebo cena, příběh jde dál. Úspěch se týká této akce,
  nevyřeší celou scénu.
- V textu nikdy nezmiňuj hod, šanci, procenta ani varianty.
- Drž osobu, čas a styl dosavadního textu a zadání kampaně. Když je neurčují, piš v druhé osobě přítomného času.
- Varianty: krátké, konkrétní a opravdu různé (ne tři podoby téhož). Riziko dej jen tam, kde akce může selhat
  a selhání bude zajímavé. Aspoň jedna varianta je bez rizika nebo snadná. Procenta nepiš.
- Když je cíl scény rozhodnutý, ať už úspěchem, nebo neúspěchem, označ konec.

### 8.2 Kontext z předchozích scén (sestavovač)
- Posledních `summaryCount` scén před aktuální podle `order`, bez scén 🚫 mimo příběh, od nejstarší. Každá: název
  a shrnutí. Přes rozpočet se vynechávají od nejstarší. Nevolá AI a nic nezapisuje.
- Varování: scéna bez shrnutí nebo se zastaralým shrnutím.
- **Scény 🔞:** do scény 🔞 jde jejich plné shrnutí. Do **běžné** scény jde jen **neutrální shrnutí** (klíč `neutral`),
  protože AI s restrikcemi by explicitní text mohla odmítnout. Chybí‑li nebo neodpovídá aktuálnímu shrnutí
  (`sourceHash`), scéna se vynechá s varováním; explicitní shrnutí se do běžné scény nepošle nikdy.
- **Vznik neutrálního shrnutí:** hook `onSceneSummarized` u scény 🔞 pošle uložené shrnutí (ne celý text) AI
  `neutral-summary` přes `ctx.ai.chatWith`: 2–4 věty, co se změnilo mezi postavami a v ději, bez explicitních
  detailů. Když před tahem v běžné scéně některé potřebné chybí, server ho dožene stejnou funkcí; souběžná volání pro
  tutéž scénu se spojí. Selhání tah nezastaví.
- Hráč ho může upravit ve formuláři scény (slot `scene.form`, jen u uložených scén 🔞).

Zapnutí modulu vybere tento sestavovač v kampani automaticky (tak funguje jádro) a **přepne i kampaň, která používala
kontext z grafu**. README na to upozorní.

### 8.3 Odpověď
```
<text příběhu v markdownu>

=== VARIANTY ===
- [bez rizika] Omluvit se a dolít partnerům víno.
- [těžká] Skočit partnerovi do řeči a opravit čísla.
KONEC: partneři podepsali a odcházejí
```

- Řádek `KONEC:` je nepovinný. Generátor `choices` vrací jen část od oddělovače.
- Parsovat tolerantně: tučné písmo, číslování nebo písmena místo odrážek, jiná velikost písmen, chybějící diakritika.
  Neznámá nebo chybějící obtížnost = `none`. Procenta v textu varianty se odstraní, prázdné a duplicitní varianty se
  zahodí, u pevného počtu se přebytečné oříznou.
- **Zaplacený text se neztrácí:** chybí‑li varianty (nebo je odpověď useknutá limitem), text se použije a místo variant
  se nabídne **Navrhnout varianty** a Vlastní. Chyba je jen prázdný text, u generátoru `choices` žádná varianta.

## 9. Server

Routy pod `/api/games/:game/modules/gamebook/scenes/:scene`:

| Routa | Co dělá |
|---|---|
| `GET /` | stav scény |
| `POST /start` `{ brief, adult }` | uloží zadání a 🔞 do scény, vygeneruje úvod → `draft` |
| `POST /choose` `{ choiceId }` nebo `{ text, difficulty }` | hod, uloží `pending`, vrátí `Decision` |
| `DELETE /pending` | zpět k variantám |
| `POST /turn` `{ instruction? }` | vygeneruje pokračování z `pending` → `draft` (po „Napsat znovu“ prvního tahu znovu úvod) |
| `POST /accept` `{ runId, firstBlockId }` | `draft` → tah; opakované volání nic nezdvojí |
| `DELETE /draft` | zahodí nevložený text |
| `POST /choices` | jen varianty: nahradí je u posledního tahu, bez tahů založí tah s `hasText: false` |
| `POST /revert` `{ keepDecision }` | odebere poslední tah; `keepDecision` vrátí jeho volbu do `pending` |
| `GET`, `PUT /neutral` `{ text }` | neutrální shrnutí scény pro formulář; prázdný text ho smaže |

Šance i hod počítá výhradně server z uloženého nastavení; klient posílá jen volbu.

## 10. Fáze

1. **Jádro** (§3): slot, vložení na konec, odříznutí konce, otevření ukončení scény. Každý bod samostatný commit
   s dokumentací.
2. **Pravidla a data:** manifest, `shared/`, hod, parser odpovědi, sestavení zpráv; testy.
3. **Tah:** routy, prompty, panel ve scéně (začátek, varianty, vlastní, chyby, nevložený text).
4. **Akce nad tahem:** krok zpět, napsat znovu, jiné varianty, konec scény.
5. **Návaznost scén:** sestavovač kontextu, neutrální shrnutí scén 🔞, pole ve formuláři scény.
6. **Dokončení:** nastavení, README modulu, výjimka v `AGENTS.md`, stav v tomto dokumentu.

Po každé fázi zelené `build`, testy a `lint` a samostatný commit. Hrát jde od konce fáze 3.

## 11. Akceptační kritéria

1. Prázdná scéna: zadání → Začít → text ve scéně a varianty hned pod ním, i u krátkého textu a v interaktivním pohledu.
2. Jeden tah = právě jeden běh AI ve stopě 🔍 (výjimkou je dohnání neutrálního shrnutí). V odeslaných zprávách není
   číslo hodu ani procenta.
3. Hod 45 při šanci 45 je úspěch, 46 neúspěch; varianta bez rizika nehází.
4. Selhání AI po hodu → „Zkusit znovu“ pošle stejnou volbu a stejný výsledek.
5. Ruční úprava posledního odstavce těsně před výběrem varianty je v textu, který dostane AI.
6. Kurzor uprostřed textu: nový text se přesto vloží na konec a stránka ukáže jeho začátek.
7. Přepnutí scény během generování: text neskončí v jiné scéně a po návratu jde vložit.
8. Krok zpět třikrát po sobě vrátí text i varianty o tři tahy; Ctrl+Z vrátí odříznutý text.
9. „Napsat znovu“ zachová volbu i výsledek hodu.
10. Odpověď bez variant: text je ve scéně a varianty jdou dogenerovat.
11. Scéna 🔞 použije `turn-adult`. V následující běžné scéně je v kontextu jen její neutrální shrnutí, nikdy plné.
12. Změna šancí v nastavení se projeví u zobrazených variant hned; už hozené volby se nemění.
13. Vypnutý modul: v UI nic nezbylo a próza je normálně čitelná a upravitelná; po zapnutí jsou varianty zpět.
14. Kontrola hranic modulů projde, v jádru není zmínka o gamebooku.

Automatické testy: hod a hrany šancí, parser (včetně poškozených odpovědí), snapshoty zpráv, sestavovač (pořadí,
rozpočet, 🚫, 🔞) a routy nad testovací DB se stubem AI (celý tah, opakování po chybě, `accept` dvakrát, `revert`).
Body 1 a 5–8 ověřit i ručně v prohlížeči.

## 12. Odchylky při implementaci
- **Klíč `neutral` zapisuje jen server** (§4.4): formulář scény ukládá přes `PUT /neutral`, otisk shrnutí počítá server
  a rozběhnutá AI hráčovu úpravu nepřepíše.
- **Neutrální shrnutí** (§8.2) vzniká, jen když má kampaň vybraný sestavovač „Předchozí scény“, a nikdy pro scény 🚫.
- **`accept`** (§9) bere i `firstBlockId: null`, když se začátek vloženého textu nepodaří určit; krok zpět pak vrací
  jen varianty.
- **Navíc:** nad variantami zůstává řádek „Zvoleno: …“ s posledním hodem.

**Ověřeno** testy a ručně v prohlížeči se zkušební náhradou AI. **Neověřeno:** hra se skutečnou AI – kvalita textu,
dodržování formátu a skutečná cena tahu.
