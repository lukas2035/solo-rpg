# Solo RPG – Graf entit a kontext z dějových linek

> **Stav: implementováno** (návrh odsouhlasen 9. 12. 2026 z rozhovoru s Lukášem). Jádro (§3, §7) 10. 12. 2026,
> upřesnění v §9.0; moduly `graph-update` a `context-graph` (§5, §6), náhled kontextu a vizuální prohlížeč (§7.1)
> také 10. 12. 2026, upřesnění v §9.0a. Zbývá ladění podle hraní (§9 krok 6).
> Navazuje na `ARCHITECTURE_V2.md` (datový model) a `ARCHITECTURE_AI_GENERATION.md` (sestavovač kontextu, §5).
> Co je označeno „Rozhodl Lukáš“, je dané; zbylé otevřené body jsou v §10.
>
> **Zadání pro implementaci, v tomto pořadí:** `TASK_GRAPH_1_CLEANUP.md` (úklid) → `TASK_GRAPH_2_CORE.md` (graf
> v jádru) → `TASK_GRAPH_3_MODULES.md` (moduly `graph-update` a `context-graph`, vizuální prohlížeč).
> Kde se tento dokument a zadání liší v podrobnosti, platí zadání (vznikla později, po průzkumu kódu).

## 0. TL;DR

| Oblast | Rozhodnutí |
|---|---|
| Cíl | Kontext pro generátory a paměť stavu světa, která funguje stejně pro krátký příběh i pro kampaň o 200 scénách. |
| Staré entity | Nitě, frakce, questy a lore **mizí úplně** včetně panelů, dialogů a dat. Při hraní se ukázaly jako „vedení účetnictví“. (Rozhodl Lukáš.) |
| Druhy entit v grafu | **Postava, dějová linka (`storyline`), místo, ostatní.** Všechny mají totéž: jméno, další jména, popis současného stavu, vazby. Druh je jen štítek. (Rozhodl Lukáš.) |
| Vazba | Jeden obecný druh vazby mezi dvěma entitami s **volným textem**, který vztah popisuje („zadal Markovi práci“). |
| Dějová linka | Entita, do které patří scény. Může mít nadřazenou linku (dílčí linka). Nese stav děje. Nahrazuje nit i zamýšlené „sekvence“ a „oblouky“. (Název rozhodl Lukáš.) |
| Kdo graf plní | **Hráč i AI.** Hráč zakládá, co chce mít pod kontrolou (linku, důležité postavy, vztah vlastními slovy); AI jednou úzkou úlohou „aktualizuj graf“ doplňuje zbytek (vedlejší postavy, stavy, vazby). AI zapisuje **rovnou**, ne jako návrh, a **nepřepisuje, co napsal hráč**. (Rozhodl Lukáš 9. 12. 2026.) |
| Hráčská postava | Postavu hráče (protagonistu) AI k lince **nepřipojuje**; do kontextu jde jako postava scény. Je to **trvalý příznak postavy** „🎮 Postava hráče“ – 🤖 ve scéně říká jen, kdo píše repliky. Ostatní postavy scény se k lince scény připojí vždy. (Původně se odvozovala ze scény – postava bez 🤖; změnu rozhodl Lukáš 12. 12. 2026, protože vedlejší postavy často hraje sám a 🤖 jim nedává.) |
| Tajemství | Entita má skryté pole „tajemství“: píše ho AI, hráč ho vidí až po odkrytí, do kontextu jde jako „co ví jen vypravěč“. (Rozhodl Lukáš.) |
| Sestavení kontextu | **Bez AI.** Aplikace vezme linku scény a její okolí v grafu a vypíše je do textu. Strop rozpočtu místo neomezené hloubky. |
| Kde co je | Graf (entity, vazby, prohlížeč) v **jádru**. Sestavovač kontextu a aktualizace grafu jsou **dva moduly**. |
| Vestavěný vypravěč 🤖 a `experimental-narrator` | Odstraňují se úplně. (Rozhodl Lukáš 9. 12. 2026; rozsah je v `ARCHITECTURE_AI_GENERATION.md` §11.) |
| Odloženo | Výběr entit pomocí AI, vektorové hledání, automatické slučování duplicit. |

---

## 1. Proč takhle

### 1.1 Co se neosvědčilo
- **Entity s mnoha parametry** (typ, stav, horizont, hodiny, postoj, cíle, tajemství…). Lukáš je při hraní
  nepoužíval – vyplňování je práce navíc, která hru zdržuje.
- **Poznámkové listy jako jediný zdroj kontextu** (původní výhled `context-notes`). U dlouhé kampaně roste volný
  text bez omezení a nejde se zeptat „co víme o postavě X“.
- **Široká AI, která vede kampaň** (Director). To se nevrací: zde AI nerozhoduje o ději, jen zapisuje, co se ve
  scéně už stalo.

### 1.2 Zvažované varianty
1. **Jen poznámkové listy + sekvence scén.** Zamítnuto: neškáluje, stav světa je rozsetý po listech.
2. **Graf entit + AI, která z něj pro každé generování vybírá.** Zamítnuto jako první krok: každé generování je
   pomalejší a dražší a chybný výběr je tichá chyba v návaznosti. Zůstává jako možné pozdější rozšíření (§9).
3. **Graf entit plněný AI + deterministické sestavení kontextu od dějové linky.** **Zvoleno.**

### 1.3 Proč velikost kontextu neroste s kampaní
Výchozím bodem je dějová linka scény, ne postava. Linka je přirozeně úzká – patří k ní jen to, co se toho děje
týká (typicky do 10 entit, výjimečně 30). Kampaň roste do počtu linek a entit celkem, ne do velikosti okolí jedné
linky. Dvě věci to mohou rozbít a návrh s nimi počítá:
- **Uzly, na které je napojené všechno** (hlavní postava). Přes ně se graf dál nerozbaluje (§5.2).
- **Entita, která žije 200 scén.** Do kontextu jde jen její krátký současný stav, který se přepisuje, ne historie (§3.1).

---

## 2. Pojmy

- **Graf entit** – entity kampaně a vazby mezi nimi (tabulky `entities` a `links`, existují).
- **Dějová linka** (`storyline`) – děj, do kterého patří scény; může obsahovat dílčí linky. V tomto dokumentu
  „linka“ znamená vždy dějovou linku; spojení dvou entit je „vazba“ (v kódu `link`).
- **Aktuální dějová linka** – linka aktuální scény. Nová scéna přebírá neuzavřenou linku předchozí scény.
- **Stav entity** – krátký text „jak to s ní je teď“. Vlastní ho AI, hráč ho může přepsat.
- **Poznámky entity** – text hráče (stávající sloupec `notes`). AI ho čte, nikdy nepřepisuje.
- **Tajemství entity** – text, který ví jen vypravěč (kdo je napojený na Kindred). Hráči je skrytý, dokud si ho neodkryje.
- **Vazba** – spojení dvou entit s větou, která ho popisuje.
- **Hráčská postava** – protagonista, za kterého hráč hraje: příznak postavy `Character.player` (v grafu
  `GraphEntity.player`), zapíná se v dialogu postavy. Nezávisí na `aiCharacters` (to říká jen, kdo píše repliky). Moduly
  ji poznají funkcí `playerCharacterTest` z SDK; v kampani, kde příznak nemá žádná postava, platí dřívější pravidlo
  „postava scény bez 🤖“.
- **Aktualizace grafu** – běh AI, který z textu scény navrhne změny grafu.
- **Záznam změn** – seznam provedených změn grafu, podle kterého jdou vrátit.

---

## 3. Datový model (jádro)

### 3.1 Entita
Společné všem druhům, žádná pole podle druhu navíc:

| Údaj | Kde | Kdo píše |
|---|---|---|
| jméno | `entities.name` | AI při založení, hráč |
| další jména (přezdívky, „hlídač“, „ten z kanceláře“) | `entities.aliases` | AI, hráč |
| stav | `entities.ai_state` (v API `state`) | AI, hráč |
| poznámky hráče | `entities.notes` | jen hráč |
| tajemství | `fields.secret` u všech čtyř druhů (postava v4, místo v3) | AI; hráč po odkrytí |
| obrázek | stávající sloupce obrázku entity | hráč |

Stav je záměrně krátký (návrh: do ~80 slov). Při aktualizaci ho AI **přepisuje celý**, nepřipisuje na konec – tím se
drží velikost. Historie je ve shrnutích scén a v záznamu změn.

**Stav dějové linky smí být delší** (návrh: do ~250 slov). Patří do něj i fakta případu, která nejsou vlastností
žádné entity: dohodnutá odměna, lhůta, co kdo řekl. Zvláštní vazba „tato informace souvisí s Martinem“ se nedělá –
stačí jméno v textu.

**Co napsal hráč, AI nepřepisuje.** Poznámky nikdy. Stav, který hráč ručně upravil, AI přepíše až při další změně
děje – jeho ruční úprava je ale v záznamu změn a jde vrátit. Co má vydržet trvale („Marek neví, že existují
upíři“), patří do poznámek.

### 3.2 Druhy
| `kind` | UI | Zvláštnost |
|---|---|---|
| `character` | Postava | Vystupuje ve scénách, má portrét a hlas. Stávající pole (jméno, příjmení, přezdívka, odkaz) zůstávají. |
| `storyline` | Dějová linka | Patří do ní scény; `fields.status`: `active` / `closed`; vazba `parent` na nadřazenou linku. |
| `location` | Místo | Scéna se k němu může vázat (stávající vazba `scene.location`). Může mít nadřazené místo (vazba `parent`, existuje). Pole typ, stav, popis a tajemství mizí. |
| `other` | Ostatní | Firma, klan, předmět, tajemství – cokoli dalšího. |

Přidat později další štítek (např. „organizace“) znamená jen nový `kind` bez vlastních polí.

Beze změny zůstávají `scene`, `narrator`, `session`, `note`.

**Poznámkové listy nejsou součástí grafu** (potvrdil Lukáš 9. 12. 2026). Jsou to soukromé poznámky hráče připnuté
ke scénám: nemají vazby `related`, nejdou do kontextu, AI je nečte ani nemění a v prohlížeči grafu nejsou. Dřívější
výhled sestavovače `context-notes` (`ARCHITECTURE_AI_GENERATION.md` §9.4), který by je používal jako zdroj kontextu,
tímto návrhem **padá**. Technicky zůstávají uložené jako dosud (druh `note` v tabulce entit), nic se na nich nemění.

### 3.3 Vazby
Tabulka `links (from_id, to_id, kind, position, data jsonb)` už existuje (ověřeno v `storage/schema.ts`; sloupec
`note` nemá). Věta vazby, její autor a scéna původu se ukládají do `data`: `{ note, by: 'player' | 'ai', sceneId }`. Sloupec „`note`“
v tabulce níže znamená `data.note`.

Jména entit jsou v kampani **jedinečná v rámci druhu** (unikátní index `(game_id, kind, lower(name))`). Druhý
„Hlídač“ tedy založit nejde – AI musí použít existujícího, nebo jméno odlišit („Hlídač u vrat“).

| `links.kind` | Odkud → kam | `note` |
|---|---|---|
| `related` | libovolná entita grafu → libovolná jiná | věta o vztahu (od hráče smí zůstat prázdná – doplní ji AI) |
| `parent` | linka → nadřazená linka; místo → nadřazené místo (nejvýš jedna) | – |
| `storyline` | scéna → linka (**nejvýš jedna**) | – |
| `location`, `characters`, `aiCharacters`, `notes` | scéna → … (stávající) | – |

**Scéna patří do jedné linky** a přes ni do všech jejích nadřazených (rozhodl Lukáš). Kdyby se ve scéně někdy
potkaly dva nesouvisející děje, řeší se to sdílenými entitami (Julie je připojená k oběma linkám), ne druhou linkou
u scény.

`related` se čte oběma směry; mezi dvěma entitami je nejvýš jedna. Směr `from → to` určuje jen, z čí strany je věta
napsaná („Hlídač → Firma: pracuje pro ni jako noční ostraha“).

U vazby `related` se eviduje, kdo větu napsal (hráč / AI). Větu od hráče AI nepřepisuje.

**Místo nemusí patřit k lince.** Kancelář, kde sedí Adéla, je navázaná jen na svou scénu (`scene.location`) a na
nadřazené místo. Do kontextu se dostane jen ve scéně, která se tam odehrává. Vodítko, kdy místo zakládat: má
obrázek, atmosféru, nebo se tam děj vrací. Jinak stačí popis ve scéně (budka hlídače).

Příklad (Lukášův scénář, Vampire: The Masquerade):

```
Noční sklady (linka) ── zadal Markovi práci ───────────────── Zadavatel 1 (postava)
                     ── zadal Markovi práci ───────────────── Zadavatel 2 (postava)
                     ── zde byl úkol zadán ────────────────── Kanceláře v centru (místo)
                     ── zde se má odehrávat vyšetřování ───── Sklady u lesa (místo)
                     ── v noci pracuje ve skladech ────────── Adéla (postava)
                     ── hlídá sklady, vystoupil v jedné scéně  Hlídač (postava)
Zadavatel 1 ── pracuje pro ── Firma (ostatní) ── patří jí ── Sklady u lesa
Hlídač ── noční ostraha ── Firma
```

### 3.4 Záznam změn
Každá změna grafu se zapíše do tabulky `events` v databázi (existuje, neměnný log jádra) jako `graph.change`.
Je to zároveň **trvalá historie grafu** (požadavek Lukáš, 9. 12. 2026).

- **Co se zapisuje:** které entity nebo vazby se změna týká, druh změny, hodnota **před a po**, kdo ji udělal
  (AI / hráč), čas, scéna, ze které vzešla, a id běhu aktualizace. Zapisují se i změny zahozené ochranou před
  návratem děje (§6.5c) – s důvodem.
- **Zapisují se i ruční úpravy hráče**, ne jen změny od AI. Historie entity je tak úplná.
- **Nemaže se a neořezává.** Na rozdíl od stopy běhů generování (posledních 200 na kampaň) historie grafu zůstává
  celá. Stopa starého běhu (přesný prompt) tedy časem zmizí, jeho změny ne. Je součástí zálohy databáze.
- **Vrácení je nová změna**, která nastaví dřívější hodnotu – historie se nepřepisuje. Jde vrátit jednotlivou
  změnu i celý běh; u starší změny, po které přišly další, se nabídne „obnovit tuto verzi“.
- U tajemství se hodnoty před a po v seznamech skrývají za „Odkrýt“.

Ověřeno v kódu: tabulka `events` žádný ořez nemá (řádky mizí jen se smazáním kampaně). Záznam zapisuje **jádro**
uvnitř API grafu, ne modul – události modulů dostávají předponu `module.<id>.` a „Smazat data modulu“ je maže.

### 3.5 Migrace a mazání
- `thread`, `faction`, `quest`, `lore`: druhy se ruší a jejich řádky i vazby se smažou. Je to vědomá výjimka
  z pravidla „migrace neztrácí informaci“ (stejně jako scéna v12); před migrací záloha (`scripts/backup.ps1`).
- `location` v2: popis → `state`, tajemství → `notes`, typ a stav → `_legacy`.
- Kvůli pravidlu z `AGENTS.md` jde změna tvaru `fields` a migrace ve stejném commitu (`kinds.ts`).

---

## 4. Co z jádra zmizí

Samostatný úklidový krok **před** stavbou grafu. **Hotovo 9. 12. 2026** (`docs/TASK_GRAPH_1_CLEANUP.md`, commity
„Úklid 1/5“ až „Úklid 5/5“); místa zatím zůstala ve zjednodušené podobě (název, nadřazené místo, obrázek, stav).

- **Staré entity:** typy a schémata ve `packages/shared`, metody `StorageProvider` (`list/create/update/delete`
  pro nitě, frakce, questy, lore), routy v `routes/games.ts`, FE panely a dialogy (`ThreadsPanel`, `ThreadModal`,
  `FactionsPanel`, `FactionModal`, `QuestsPanel`, `QuestModal`, `LorePanel`, `LoreModal`, `LocationsPanel`,
  `LocationModal`, `utils/threads.ts`, příslušné části `SidePanel` a `StoryEditor`), export a import.
- **Návrhy questů po shrnutí scény** (`ai/sceneSummary.ts`) – mizí s questy.
- **Modul `experimental-narrator`** – celý (stojí na starých entitách i na hoocích vypravěče).
- **Vestavěný vypravěč 🤖** – podle `ARCHITECTURE_AI_GENERATION.md` §11 (výčet tam), včetně zrušení více vypravěčů:
  kampaň má jediného. Zbývá jen převod stávajících dat (§10).

Ověřeno průzkumem kódu (podrobný seznam je v `TASK_GRAPH_1_CLEANUP.md`):
- Modulů `dnd-5-5` a `entry-voice` se staré entity netýkají.
- `narrator-turn`, `random-table` a `scene-opening` čtou **popis místa** scény a posílají ho AI – po zjednodušení
  místa budou číst jeho stav.
- `VaultImporter`, `ObsidianExporter` a `ObsidianVaultProvider` (zbytky v1) staré druhy obsahují; odstraní se
  z nich jen to, co mizí, export a import zbylých druhů zůstane.
- Návrh názvu scény sdílí s návrhy questů jeden blok odpovědi shrnutí; název zůstává.
- Záznamy `kind: 'prompt'` ve scénách (pokyny pro starého vypravěče) se smažou.

---

## 5. Sestavení kontextu – modul `context-graph`

Sestavovač kontextu podle stávajícího kontraktu (`ContextBuilder`, `ARCHITECTURE_AI_GENERATION.md` §5). Nahrazuje
zamýšlený `context-notes`. **Nevolá AI a nic nezapisuje.**

### 5.1 Výchozí body
1. Dějová linka scény a její nadřazené linky.
2. Postavy scény (`characters`, `aiCharacters`) – včetně hráčských; ty se k lince nepřipojují, takže se do kontextu
   dostanou jen tudy.
3. Místo scény a jeho nadřazená místa (popis skladu u lesa platí i pro halu uvnitř).

Scéna bez linky dostane jen body 2 a 3 a varování „scéna nepatří do žádné dějové linky“.

### 5.2 Rozbalení
- **Krok 1:** vše, co je vazbou `related` spojené s linkou scény. Jde do kontextu vždy.
- **Krok 2:** sousedé entit z kroku 1 (firma přes zadavatele). Jen dokud se vejdou do rozpočtu, řazeno podle toho,
  kdy se vazba naposledy změnila.
- **Přes hodně propojené uzly se nerozbaluje.** Entita s více než N vazbami (návrh: 15, v nastavení modulu) se do
  kontextu vypíše, ale její sousedé se nepřidávají. Tím se hlavní postava nestane cestou k celé kampani.
- Nadřazené linky: jméno, stav a jejich entity **zkráceně** – jen jméno a věta o vztahu, bez stavu. Při scéně ve
  skladu tak AI ví o Martinovi a Julii z nadřazené linky „Práce od Vectra Logistics“.
- **Přes hráčské postavy scény se nerozbaluje nikdy**, bez ohledu na počet vazeb.

- **Další linky téhož případu** (26. 12. 2026): případ = strom linek od nejvyšší nadřazené. Nejvýš 3 naposledy hrané
  linky stromu jdou do kontextu jako nadřazené – stav a entity zkráceně, i s tajemstvími. Bez toho nová linka
  („druhý den“) přišla o všechno, co se stalo v sousední. Pořadí scén samo o sobě nestačí: scéna bez linky nebo
  z jiného příběhu (oběd s kamarádkou mezi dvěma scénami případu) z případu nic dostat nemá (rozhodl Lukáš).

### 5.2a Tajemství
Tajemství entit, které se do kontextu dostaly, jdou do samostatné sekce „Co ví jen vypravěč“. Ve stopě 🔍 budou
vidět; stávající varování před tajným obsahem stopy stačí (potvrdil Lukáš 9. 12. 2026). Aby varování naskočilo,
musí sestavovač umět říct, že jeho kontext je tajný – do kontraktu přibude `BuiltContext.secret` a jádro pak běh
označí jako tajný (dnes to dělá jen při neprázdné skryté paměti scény).

Tajemství se **neposílá do prohlížeče samo od sebe**: klient dostává jen informaci, že entita tajemství má; text až
po „Odkrýt“.

### 5.3 Shrnutí scén a linek
Stav linky říká „kde děj je“. K němu se přidají:
- shrnutí (`SceneMeta.summary`) posledních scén téže linky, od nejnovější, dokud se vejdou; volná místa doplní
  poslední scény ostatních neuzavřených linek případu;
- **uzavřené dílčí linky jen svým celkovým shrnutím** (§6.6), bez jednotlivých scén.

Tím se drží velikost i u dlouhé linky: „První návštěva skladu“ má po uzavření jeden odstavec, ne deset shrnutí scén.
Scény bez shrnutí nebo se zastaralým shrnutím jdou do `warnings`.

### 5.3a Kdo se na místě vyskytuje
U postav linky builder připíše, jak souvisejí s místem scény – spočítá to ze scén, nic se neukládá: „Julie – 3 scény
na tomto místě, naposledy před 2 scénami“. Generátor tak ví, že v kancelářích na Pankráci bude spíš Julie nebo
Martin než Adéla, a hráč nemusí zadávat žádné váhy. Počítají se všichni účastníci scény (`sceneParticipants`) kromě
těch, kdo v ní byli jen na dálku (📞, `remoteCharacters`; 26. 12. 2026).

### 5.4 Pořadí při nedostatku místa
Stav linky → entity z kroku 1 → postavy a místo scény → další linky případu → tajemství → shrnutí posledních scén → nadřazené linky → krok 2.
Co se nevešlo, je vyjmenováno ve `warnings`, aby to bylo vidět ve stopě 🔍.

### 5.5 Výstup
```md
### Dějová linka: Noční sklady
Marek (detektiv) má zjistit, co se v noci děje ve skladech firmy. Vyšetřování začalo, Marek je poprvé na místě.

### Co s linkou souvisí
- **Zadavatel 1** (postava) – zadal Markovi práci. Stav: … Pracuje pro: Firma.
- **Kanceláře v centru** (místo) – zde byl úkol zadán. Stav: …
- **Sklady u lesa** (místo) – zde se má odehrávat vyšetřování. Stav: … Patří: Firma.
- **Adéla** (postava) – v noci pracuje ve skladech. Stav: …
- **Hlídač** (postava) – hlídá sklady. Stav: … Noční ostraha: Firma.

### Poslední scény
- Zadání v kanceláři: …
```

---

## 6. Aktualizace grafu – modul `graph-update`

Jediné místo, kde AI do grafu zapisuje. Úzká úloha podobná shrnutí scény: zapisuje, co ve scéně je. Jedinou
výjimkou je tajemství, kde smí zapsat i to, co ve scéně zaznělo jen jako skrytá paměť scény nebo co si vypravěč
domyslel (proč to policie zametla pod koberec).

### 6.1 Kdy běží
Dvěma způsoby:
- **Automaticky po shrnutí scény** (rozhodl Lukáš 9. 12. 2026). Shrnutí je okamžik, kdy hráč scénu považuje za
  hotovou. Jádro na to potřebuje obecný hook „scéna byla shrnuta“ (doplnit do kontraktu postupem
  z `ARCHITECTURE_MODULES.md` §8.6); modul se na něj zavěsí. Selže‑li aktualizace, shrnutí zůstane uložené a hráč
  dostane upozornění.
- **Na pokyn hráče u scény** (tlačítko), kdykoli během scény i opakovaně – hlídač má být v grafu hned, jak se ve
  scéně objeví.

**Hromadné shrnutí** (např. 17 scén): aktualizace běží pro každou scénu zvlášť a **v pořadí děje, jedna po druhé** –
každá staví na grafu po té předchozí. Jeden běh nad 17 scénami najednou by byl levnější, ale ztrácel by detaily
a hůř by se vracel.

Nastavení modulu určuje chování podle druhu entity: **založit rovnou** / **zeptat se** / **nezakládat**. Výchozí
je u všech druhů „rovnou“ (rozhodl Lukáš 10. 12. 2026; původně se místa potvrzovala). Druhy na „zeptat se“ se po běhu
nabídnou k zaškrtnutí s návrhem popisu, který hráč může přepsat – hromadně za celou kampaň v jednom dialogu.

### 6.2 Co AI dostane
- text scény (repliky nebo próza) a její shrnutí,
- linku scény s okolím v grafu – stejný výpis jako v §5.5, s id entit,
- **rejstřík všech entit kampaně**: id, druh, jméno, další jména. Kvůli rozpoznání existujících entit – bez něj
  vznikne tatáž postava třikrát pod různými jmény. Odhad velikosti: 500 entit ≈ jednotky tisíc tokenů.

### 6.3 Co AI vrátí
Seznam změn v JSON (parsuje se z textu jako dnes shrnutí):

| Změna | Význam |
|---|---|
| `createEntity` | nová entita (druh, jméno, další jména, stav) |
| `updateState` | nový stav existující entity (celý text) |
| `updateSecret` | nové tajemství entity (celý text); hráči se v seznamu změn ukáže jen „tajemství změněno“ |
| `addAlias` | další jméno existující entity |
| `link` | založí nebo přepíše vazbu mezi dvěma entitami (věta) |
| `setLocation` | nastaví místo scény; u nového místa volitelně nadřazené místo |
| `closeStoryline` | linka skončila |

Linky zakládá a scény do nich řadí **hráč** (§7); AI linku jen aktualizuje a může navrhnout její uzavření.
Důvod (Lukáš): rámec příběhu dnešní AI sama postavit neumí (zkušenost s Directorem); uvnitř linky už vymýšlí ona –
postavy, zvraty, tajemství. Zakládání linek pomocí AI je výhled (§9).

AI **nemaže** entity ani vazby a **nesahá** na poznámky hráče, věty vazeb napsané hráčem, portréty ani pole postavy.
**Hráčské postavy scény k lince nepřipojuje** (jejich stav a tajemství vést smí). **Ostatní postavy scény k lince
scény připojí vždy** – když vazbu AI nenapíše, doplní ji kód obecnou větou „Vystupuje ve scéně ‚…‘“ (jen k vlastní
lince scény, ne k nadřazeným). Postavou scény je tu i ta, která v hrané scéně mluvila a pak byla ze seznamu odebrána
(`sceneParticipants`; rozhodl Lukáš 26. 12. 2026). Změna, která odkazuje na
neexistující id nebo zakládá entitu se jménem shodným s existující, se neprovede a ohlásí se.

### 6.4 Zápis
Změny se provedou rovnou a zapíšou do záznamu změn (§3.4). Hráč po běhu vidí jejich seznam a může vrátit
jednotlivou změnu nebo celý běh. Je to druhá výjimka z pravidla „AI nezapisuje přímo“ (první je tah vypravěče);
rozhodl Lukáš 9. 12. 2026. S implementací modulu se výjimka doplní do `AGENTS.md` a upraví se
`ARCHITECTURE_V2.md` §4.1 („Stav kampaně vlastní hráč“).

### 6.5 Sledování
Běh jde přes společný běh generování (`ctx.generation.run`), takže je vidět ve stopě 🔍. Ověřeno v kódu: běh musí
mít generátor deklarovaný v manifestu a existující scénu, ale nic do scény nevkládat nemusí; generátor bez
klientského dialogu se v nabídce ✨ neukáže. Běh je označený jako tajný (píše tajemství), takže stopa před
zobrazením varuje.

### 6.5a Opakované zpracování téže scény
Scéna se zpracovává opakovaně: tlačítkem během hraní, při shrnutí, při novém shrnutí po zpětné úpravě. Historie
shrnutí ani rozdíly textu se kvůli tomu **neukládají** – stačí dvě pravidla:
- **Běh je opakovatelný.** AI vždy dostane současný graf a celou scénu a vrací jen to, v čem se graf se scénou
  rozchází. Stav se přepisuje celý, vazba mezi dvěma entitami je jedna, existující entity pozná podle rejstříku.
  Druhý běh nad nezměněnou scénou tedy nevrátí nic nebo téměř nic.
- **Starší scéna nesmí vrátit děj zpět** – viz §6.5c.

### 6.5c Ochrana před návratem děje (závazné, klíčové pravidlo)
Běh nad starší scénou (zpětná úprava, nové shrnutí, dodatečné přiřazení linky) doplňuje graf z minulosti. Nesmí
přitom přepsat nic, co odpovídá pozdějšímu ději: Adéla, která ve scéně 40 zemřela, nesmí po úpravě scény 12 zase žít.

**Jak je to zajištěno – kódem, ne jen pokynem v promptu:**
- U stavu a tajemství každé entity (i linky) se eviduje, **ze které scény pocházejí** (při ruční úpravě hráčem: jako
  by pocházely z nejnovější scény kampaně).
- Změna `updateState` / `updateSecret` z běhu nad scénou S se provede jen tehdy, když dosavadní stav entity
  nepochází ze scény **pozdější** než S (pořadí děje = pořadí scén v kampani). Jinak se **zahodí** a v seznamu změn
  je „přeskočeno – stav je novější“. **Hlídá to jádro v API grafu**, ne modul – platí tak pro jakýkoli modul,
  který do grafu zapisuje.
- Totéž platí pro `closeStoryline` a pro přepsání věty existující vazby.
- **Vždy povoleno** i ze starší scény: nová entita, nová vazba, další jméno, místo scény. Nová entita ze starší
  scény dostane stav z této scény – novější o ní nic neví.
- Hlídá se **po entitách**, ne po linkách: postavu, o které žádná pozdější scéna nic nezapsala, smí starší scéna
  aktualizovat normálně.
- Prompt běhu navíc AI řekne, že zpracovává starší scénu a u kterých entit je stav novější, aby změny zbytečně
  nenavrhovala. Je to úspora, ne pojistka – pojistkou je kontrola při zápisu.

Při dohánění nezpracovaných scén (§8.3) pravidlo nic neblokuje: jdou popořadě, takže žádný stav není novější.

**Povinný automatický test:** entita se stavem ze scény 40; běh nad scénou 12 vrátí `updateState` → stav se
nezmění, změna je hlášená jako přeskočená; nová vazba z téhož běhu se provede.

### 6.5b Scéna bez linky a pozdější přiřazení
Graf se nesmí rozsypat, ani když hráč linku nepřiřadí hned.
- **Scéna bez linky se zpracuje v omezeném rozsahu:** založí a aktualizuje entity, vazby mezi entitami a místo
  scény. K žádné lince nic nepřipojuje a stav žádné linky nemění. Výsledek je platný graf – entita bez linky není
  chyba, jen se nedostane do kontextu přes linku.
- **Modul si u scény pamatuje, s jakou linkou ji zpracoval.** Liší‑li se to od současné linky scény (dřív žádná,
  teď přiřazená; nebo jiná), scéna se počítá jako nezpracovaná a nabídne se v dohnání (§8.3).
- **Dopracování** je běžný běh nad toutéž scénou: díky opakovatelnosti (§6.5a) nic nezdvojí, jen připojí entity
  scény k lince s větou o vztahu. Stav linky přepíše jen tehdy, když to dovolí pravidlo o starší scéně.
- Při přeřazení scény do jiné linky AI staré vazby k původní lince nemaže (nemaže nikdy); odebere je hráč.

### 6.6 Uzavření linky
Když hráč linku uzavře, AI ze shrnutí jejích scén napíše **celkové shrnutí linky** a uloží ho jako její stav. Je‑li
linka dílčí, zároveň se aktualizuje stav nadřazené linky (co se z dílčí linky pro celek změnilo). Řetěz je tedy:
shrnutí scény → shrnutí dílčí linky → stav nadřazené linky. (Postup popsal Lukáš.)

Stav uzavřené linky je její celkové shrnutí: **aktualizace grafu z jejích scén ho nemění** (jen ho čte), mění ho
uzavření dílčí linky a hráč. Uzavřít jde i linku s rozehranými dílčími linkami (vedlejší věc smí přežít hlavní) –
obě tlačítka uzavření na to upozorní; dílčí linky zůstanou otevřené a jejich pozdější uzavření doplní shrnutí
nadřazené linky. (Rozhodl Lukáš 12. 12. 2026.)

---

## 7. UI jádra

- **Prohlížeč grafu** místo dnešních panelů nití, questů, frakcí, lokací a lore: seznam entit podle druhu
  s hledáním; detail entity = jméno, další jména, stav, poznámky, vazby s větami, scény. Hlavně na čtení; vše jde
  přepsat nebo smazat. Žádné formuláře s parametry. Otevírá se jako dialog (🕸 v liště postav; Escape zavře) – při čtení
  textu se nepoužívá, takže nemá ubírat místo scéně (rozhodl Lukáš 10. 12. 2026; původně panel vpravo).
- **Aktuální dějová linka** je linka aktuální scény. **Nová scéna převezme neuzavřenou linku předchozí scény**
  (přepínač aktuální linky kampaně na pásu scény byl 11. 12. 2026 zrušen). Hráč linku přeruší tím, že nové scéně
  vybere jinou, a později se do ní vrátí; rozehrané linky jsou po ruce. U scény
  jde linka změnit; přehled scén může být seskupený podle linek. Linku (i dílčí) zakládá hráč a může ji kdykoli
  přejmenovat – vše se váže přes id.
- **Výběr postav do scény** nabízí nejdřív postavy aktuální linky (a jejích nadřazených), teprve pak ostatní.
  Vedlejší postavy založené AI tak nepřekážejí mimo svou linku.
- **Dialog „nová entita“ ze scény:** založí postavu, místo nebo ostatní a **rovnou ji připojí k lince rozehrané
  scény**; jedno pole na větu o vztahu k lince (může zůstat prázdné, doplní ji AI). Stejně jde připojit už existující
  entitu (Julie z předchozí linky). Doplnění příjmení nebo portrétu pomocí AI dnes v dialogu postavy není; je to
  výhled pro samostatný modul, ne součást tohoto návrhu.
- **Tajemství:** v detailu entity schované za „Odkrýt“, stejně jako skrytá paměť scény 🔒.
- **Historie změn** (data v §3.4) je vidět na třech místech:
  - **po běhu aktualizace** – seznam toho, co se právě změnilo, s „vrátit“ u každé položky i u celého běhu;
  - **v detailu entity** – záložka „Historie“: všechny její změny od nejnovější, před a po, kdo a ze které scény,
    „obnovit tuto verzi“;
  - **přehled za kampaň** – všechny běhy aktualizace a ruční úpravy, s filtrem podle scény a entity.
- **Sloučit dvě entity** (ruční oprava duplicity): přesune vazby a další jména na jednu z nich.

### 7.1 Vizuální prohlížeč grafu (námět Lukáš, 9. 12. 2026)
Obrazový přehled „co s čím souvisí“. Slouží i ke kontrole správnosti grafu: duplicita (dva uzly „Hlídač“) nebo
entita u špatné linky je v obrázku vidět na první pohled.

- **Kostrou je strom dějových linek**, ne volná síť. Linka je uzel s ikonou; pod ní její dílčí linky.
- **Kolem každé linky její entity** (postavy, místa, ostatní) jako uzly s portrétem nebo obrázkem, spojené čarou
  s linkou. U dílčí linky jen entity, které patří jí (Adéla, hlídač, sklady u „První návštěvy skladu“).
- **Místa drží svou hierarchii:** pod „Sklady Vectra Logistics“ jsou kancelář a hala.
- **Scény linky** jsou ve výchozím stavu jen počet u linky („12 scén“). Po rozbalení řada malých dlaždic v pořadí
  děje (obrázek scény, pokud ho má); kliknutí scénu otevře. Scén je řádově víc než entit, trvale zobrazené by
  obrázek ovládly. Kliknutí na entitu zvýrazní i scény, ve kterých vystupuje (postavy a místo scény jsou známé).
  Dlaždice nese značku, pokud scéna neprošla aktualizací grafu.
- **Entita ve více linkách se kreslí u každé z nich.** Kliknutí zvýrazní všechny její výskyty a vše, s čím má
  vazbu, a otevře detail (stav, poznámky, věty vazeb). Vazby mezi entitami (Hlídač – Firma) se ukážou při
  kliknutí, ne trvale – trvalé čáry každý s každým by obrázek znečitelnily.
- Linky jdou sbalit; uzavřené jsou ve výchozím stavu sbalené, aby se dlouhá kampaň vešla.
- Ukazuje **jen současný stav**. Vývoj entity v čase se nekreslí (rozhodl Lukáš); kdo ho potřebuje, má záznam změn.
- Jen k prohlížení a proklikům; úpravy se dělají v detailu entity.

Implementováno bez knihovny (React + CSS, posun a zoom vlastní); upřesnění v §9.0a.

---

## 8. Rozdělení jádro / moduly

| Co | Kde | Proč |
|---|---|---|
| Druhy entit, stav, vazby, záznam změn, API grafu, prohlížeč | jádro | Je to datový model kampaně; postavy a scény jsou v jádru. |
| Čtení grafu pro moduly (okolí entity do hloubky, rejstřík) | `module-sdk` / `ctx.storage` | Potřebují ho oba moduly. |
| Sestavení kontextu | modul `context-graph` | Vyměnitelné – způsob stavby kontextu se bude ladit. |
| Aktualizace grafu pomocí AI | modul `graph-update` | Sestavovač kontextu nesmí zapisovat do dat jádra, proto dva moduly. |

Jádro funguje i bez obou modulů: graf jde plnit a číst ručně.

### 8.1 Proč je aktualizace modul, ne jádro
- Jádro neobsahuje AI logiku nad rámec úzkých úloh; totéž se už stalo s tahem vypravěče.
- Prompt a pravidla aktualizace se budou ladit. Kdyby se modul neosvědčil, napíše se jiný a ten první se vypne.
- Vypnutý modul = hraní bez AI nad grafem, bez jediné podmínky v jádru.
- Cena je malá: framework modulů existuje, přibude jen hook „scéna byla shrnuta“ a zápis do grafu přes `ctx`.

**Žádný výběr „jeden z více“ se pro aktualizaci nezavádí** (na rozdíl od sestavovače kontextu). Je to obyčejný
modul; že nemají běžet dva najednou, hlídá hráč vypínačem. Rozhraní pro výměnu by bylo zbytečné.

### 8.2 Moduly spolu nemluví
`graph-update` a `context-graph` o sobě nevědí a nic si neimportují (pravidlo hranic modulů). Oba čtou graf přes
jádro; společné čtení okolí linky je v SDK. Stejně tak generátory („Začátek scény“, „Tah vypravěče“) nevědí, který
sestavovač kontextu je aktivní – kontext jim dodá společný běh generování v jádru. Modul tedy ovlivňuje jiný modul
jen přes kontrakt jádra; přímé rozhraní mezi moduly není potřeba.

### 8.3 Hraní bez grafu (závazný požadavek, Lukáš)
Aplikace musí jít hrát, aniž hráč na graf sáhne – postaru, sólo, s kostkami a tabulkami, s AI jen minimálně nebo
vůbec.
- Nic v jádru graf nevyžaduje: scéna nemusí mít linku ani místo, prázdný graf není chyba, nic se nevynucuje.
- Bez modulu `graph-update` se graf sám nemění; bez `context-graph` je kontext prázdný (stávající chování).
- **Dohnání:** po zapnutí modulu nabídne akce „zpracovat nezpracované scény“ všechny scény, které aktualizací
  neprošly (modul si eviduje, které scény zpracoval, ve vlastních datech). Zpracuje je v pořadí děje, jednu po
  druhé, stejně jako hromadné shrnutí (§6.1). Modul nic nevynucuje ani nespouští sám – jen nabídne.
- **Hromadné přiřazení linky je funkce jádra**, ne modulu: v přehledu scén jde označit víc scén (typicky souvislý
  úsek) a přiřadit jim linku. Funguje i bez AI. Dohnání před spuštěním řekne, kolik scén linku nemá, a odkáže
  tam. Scéna bez linky se zpracovat dá, ale její entity se nepřipojí k žádné lince, takže přiřadit předem je lepší.

---

## 9. Postup

1. ~~**Úklid** (§4): odstranění `experimental-narrator`, vestavěného vypravěče a starých entit. Před tím záloha.~~
   **Hotovo 9. 12. 2026.**
2. ~~**Graf v jádru** (§3, §7): druhy, stav, vazby, linka u scény, prohlížeč, záznam změn.~~
   **Hotovo 10. 12. 2026** (`TASK_GRAPH_2_CORE.md`), upřesnění v §9.0.
3. ~~**Modul `graph-update`** (§6) – aby se graf začal plnit při hraní.~~ **Hotovo 10. 12. 2026.**
4. ~~**Modul `context-graph`** (§5) + náhled kontextu před generováním (`context-preview`).~~ **Hotovo 10. 12. 2026.**
5. ~~**Vizuální prohlížeč grafu** (§7.1).~~ **Hotovo 10. 12. 2026** (`TASK_GRAPH_3_MODULES.md`, kroky 3–5),
   upřesnění v §9.0a.
6. **Ladění podle hraní:** práh pro hodně propojené uzly, délka stavu, kdy pouštět aktualizaci.

### 9.0 Upřesnění z implementace jádra (krok 2)
Co se při implementaci rozhodlo podrobněji nebo jinak, než říká návrh (platí kód a `ARCHITECTURE_V2.md` §3.4):

- **Původ hodnoty:** `fields.stateSceneId` a `fields.secretSceneId` (a `data.sceneId` u vazby) drží scénu, ze které
  stav, tajemství nebo věta pochází – podle nich jádro vynucuje ochranu před návratem děje (§6.5c). Přeskočená změna
  se zapíše s důvodem `newer` (hodnota je z pozdější scény) nebo `player` (větu vazby napsal hráč).
- **Historie zahrnuje i scénu:** přiřazení linky a místa scéně jsou změny `scene.storyline` / `scene.location`,
  vratné jako ostatní. Ruční úpravy nemají `runId`, v historii kampaně je tedy pohromadě jen běh AI.
- **„Obnovit tuto verzi“** nastaví hodnotu, kterou daná změna zapsala; „Vrátit“ hodnotu před ní.
- **Aktuální linka** je linka aktuální scény (`ModuleCampaign.currentStorylineId`). Předvolba
  `preferences.currentStorylineId` se už nečte. Nová scéna bez výslovné linky převezme neuzavřenou linku scény, za
  kterou se vkládá (i na serveru); do uzavřené linky nepatří.
- **Duplicitní jméno** v rámci druhu vrátí `409` s `existingId`; UI nabídne otevřít nebo připojit existující entitu.
- **Postava:** jméno a portrét se dál upravují v dialogu postavy (jméno skládá jméno, příjmení a přezdívku);
  detail v grafu na něj odkazuje. Slot modulů `entity.form` je v detailu všech čtyř druhů.
- **Scény u entity** jsou v detailu seznam názvů (linka = scény v ní, místo = scény na něm, postava = scény s ní);
  dlaždice a seskupení přehledu scén podle linek se nedělaly. Přehled scén má místo toho u scény její linku,
  filtr „jen bez linky“ a hromadné přiřazení.
- **Výběr postav** řadí postavy linky scény (a nadřazených) dopředu i u výběru z pásu postav; v dialogu výběru jde
  řazení „linka nahoře“ vypnout.
- **Pro moduly připraveno:** API grafu v `storage`, hook `onSceneSummarized`, `BuiltContext.secret` (běh se
  stopou obsahující tajemství je tajný) a čistá funkce `graphNeighborhood` v `@solo-rpg/module-sdk`
  (`ARCHITECTURE_MODULES.md` §6.2–6.3, `ARCHITECTURE_AI_GENERATION.md`).

### 9.0a Upřesnění z implementace modulů a prohlížeče (kroky 3–5)
Co se rozhodlo podrobněji nebo jinak (platí kód; popis modulů v `modules/graph-update/README.md`
a `modules/context-graph/README.md`):

- **Fronta aktualizací** žije jen v paměti serveru, jedna na kampaň, scény jedna po druhé. Po restartu se ztratí;
  nezpracované scény (nikdy, nebo se od běhu změnil text, shrnutí či linka – otisk v datech modulu u scény) nabídne
  dohnání 📚. Poslední chyba fronty se ukládá do dat modulu.
- **Běh aktualizace je vždy tajný** a nepoužívá builder kampaně (`context: false`): AI dostává vlastní výpis okolí
  linky s id (včetně sousedů nadřazených linek), rejstřík entit a skrytou paměť scény.
- **Návrhy** („zeptat se“) jsou v datech modulu u scény, potvrzují se ale hromadně v souhrnném dialogu modulu
  (🕸 v liště kampaně); před přijetím jde upravit jméno a stav, přijetí založí entitu i s vazbami (a případně ji
  nastaví jako místo scény). Stejné jméno z více scén se založí jednou, další přijetí použije existující entitu.
- **Kontrakt modulů** dostal akce `refreshGraph`, `revertGraphChange` a `revertGraphRun` (`ARCHITECTURE_MODULES.md`
  §8.1) – modul po zápisu obnoví graf v klientu, nepotřebuje obecné „načti vše znovu“.
- **Detail entity** v jádru převezme změny zvenku (např. doběhlá aktualizace) u polí, která hráč zrovna neupravuje.
- **Uzavření linky** (§6.6): celkové shrnutí, tajemství i **nový stav nadřazené linky se zapisují rovnou** (ne jako
  návrh) a uzavření linky patří ke stejnému běhu AI – vrácení běhu linku znovu otevře. Linka bez scén se uzavře bez AI
  (změna hráče). Před spuštěním se ukáže, kolik scén linky nemá shrnutí.
- **Kontext z grafu:** krok 2 řadí „podle poslední změny vazby“ přibližně – vazby nemají čas, novější je ta s vyšším
  id. Tajemství jdou jen od entit z linky, kroku 1 a scény (ne z kroku 2 a nadřazených linek). Výskyt na místě
  (§5.3a) se počítá pro postavy linky i jejích nadřazených linek. Text je v pořadí čtení (linka, nadřazené, krok 1,
  krok 2, scéna, poslední scény, tajemství); ořez podle §5.4. Víceřádková shrnutí scén zůstávají odsazená pod scénou.
- **Náhled kontextu** je v 🧠 Nastavení AI u výběru builderu, pro aktuální scénu, s rozpočtem jako běh bez vlastního
  rozpočtu (`config.ai.contextTokens`); tajný kontext až po varování (`ARCHITECTURE_AI_GENERATION.md` §10).
- **Mapa grafu** (🗺️ v liště vpravo nahoře i v prohlížeči grafu) je HTML/CSS strom v posouvatelné a zoomovatelné ploše, bez knihovny. U linky
  jsou propojená místa i se všemi vnořenými místy (i nepropojenými). Navíc skupina **„Mimo linky“** – entity bez vazby
  na žádnou linku, pro kontrolu grafu, a **„Scény mimo linky“** (scény děje bez linky). Úplně dole sbalená sekce
  **„Scény mimo příběh“** – všechny scény s příznakem 🚫, i když mají linku (u linky se nepočítají); jen pro info,
  nejdou přetahovat. Klik na dlaždici přepne editor na scénu a mapu
  zavře; „Otevřít detail“ otevře detail entity nad mapou. Úpravy přímo v mapě (hráč, každá v historii grafu):
  dvojklik do prázdné plochy založí dějovou linku (karta se jménem na místě dvojkliku, linka se pak zařadí do
  stromu); přetažení entity na linku vytvoří vazbu s prázdnou poznámkou (stávající vazby zůstávají); přetažení scény
  na linku jí linku přiřadí, do „Scény mimo linky“ ji zruší. **Značka „scéna neprošla aktualizací grafu“ na dlaždici chybí** – stav zpracování zná jen
  modul; doplnit by šla přes obecný slot dlaždice scény (`ARCHITECTURE_MODULES.md` §8.6), až to bude potřeba.

### 9.1 Výhled – co na grafu postaví další moduly
Není součástí tohoto návrhu; graf a kontext jsou navržené tak, aby to šlo.
- **Obsazení nové scény** (rozšíření generátoru „Začátek scény“): do scény přejdou postavy z konce předchozí scény
  (bez těch, které odešly nebo zemřely); další vybere AI z postav linky podle místa (§5.3a). **Zda přibude nová
  postava, rozhodne aplikace hodem**, AI jen doplní, kdo to je – princip jako u Mythic GME: děj řídí pravidla
  aplikace, AI ho vyplňuje. (Námět Lukáš.)
- **Posun linky mimo scénu:** při návratu do přerušené linky hráč napíše „uběhl týden“ a AI aktualizuje stav
  a tajemství linky – co se mezitím stalo. Podoba se dohodne později.
- **Zakládání linek pomocí AI** – až bude důvěra, že to AI zvládne.

### 9.2 Později, jen pokud to hraní ukáže jako potřebné
- výběr entit levnou AI, když se okolí linky nevejde do rozpočtu (jen z volitelných položek, výběr ve stopě),
- návrh slučování duplicit, vektorové hledání (`pgvector` je v DB připraven).

---

## 10. Otevřené body

1. ~~Zápis rovnou, nebo jako návrh?~~ **Rozhodnuto 9. 12. 2026: rovnou**, s možností vrátit (§6.4).
2. ~~Postavy založené AI a výběr postav do scény.~~ **Rozhodnuto:** výběr nabízí nejdřív postavy aktuální linky (§7).
3. ~~Automatické spouštění aktualizace.~~ **Rozhodnuto:** automaticky po shrnutí scény, jinak tlačítkem (§6.1).
4. ~~Scéna ve více linkách.~~ **Rozhodnuto:** scéna patří do jedné linky (§3.3).
5. **Více vypravěčů → jeden.** Že zůstane jediný vypravěč, je rozhodnuto (`ARCHITECTURE_AI_GENERATION.md` §11,
   7. 12. 2026). Zbývá detail pro zadání úklidu: stávající kampaně s více vypravěči – návrh: repliky sloučit pod
   vypravěče s nejvíce replikami a ponechat jeho portrét.
6. **Správnost grafu na dlouhé kampani** je neověřená. Nejde o velikost – ta roste zhruba lineárně s počtem linek
   a okolí jedné linky zůstává malé (§1.3). Jde o chyby, které se sčítají: duplicitní entita, stav, který AI
   zhoršila, vazba k nesprávné entitě. Ukáže až hraní; pojistkou je záznam změn, vrácení a ruční sloučení.
