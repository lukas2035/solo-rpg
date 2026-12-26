# Modul Namlouvání replik (`entry-voice`)

Hlasová AI kampaně namluví repliku hrané scény nebo odstavec prózy. Nahrávka se uloží k replice / odstavci, takže se za
stejný text neplatí znovu.

## Co hráč vidí
- **🔊 Namluvit** – po kliknutí na repliku vpravo nahoře (slot `scene.entryActions`). U namluvené repliky
  **🔊 Namluvit znovu** – stará nahrávka se nahradí.
- **▶️** – malá značka vpravo nahoře u každé namluvené repliky (slot `scene.entryBadges`), vidět pořád. Levý klik
  přehraje jen tuto nahrávku (běžící přehrávání scény se zastaví), další klik (⏹) ji zastaví. **Pravý klik** spustí
  přehrávání scény od této repliky dál (viz 🎧 Přehrávat) – bez otevření panelu. Hraje vždy jen jedna nahrávka;
  přepnutí scény přehrávání zastaví.
  Když se text repliky od namluvení změnil, značka má oranžový rámeček a ⚠️ – nahrávka je ze starší verze.
- **🔊🤖 ☑ a 🔊✍️ ☑** vpravo v horním řádku u psaní scény (slot `scene.inputOptions`) – automatické namlouvání nových
  replik od AI a od hráče (nastavení `autoAi`, `autoPlayer`, platí pro celou kampaň). Modul odebírá událost jádra
  `scene.entriesWritten` a nové repliky posílá namluvit hned, souběžně nejvýš tři (`AUTO_PARALLEL`). Text přepsaný AI
  (přegenerování, korekce) namluví znovu, jen pokud už nahrávku měl; úpravy hráče a import přepisu se automaticky
  nenamlouvají. První chyba (např. došlý kredit) zahodí, co ještě nebylo odesláno.
- **🎧 ☑** (nastavení `autoPlay`, výchozí zapnuto) – nové automaticky namlouvané repliky spustí přehrávání scény od
  první z nich, jako pravý klik na její ▶️: na každou repliku se počká, až se namluví, takže hrají v pořadí scény,
  i když pozdější (kratší) dorazí dřív. Když přehrávání scény už běží, nové repliky jen přibudou na jeho konec.
  Jednotlivě puštěnou nahrávku (levý klik) nepřeruší – počká, až dohraje. Přepis textu AI přehrávání nespouští.
- **▶️ ☑** vpravo v horním řádku u psaní scény (slot `scene.inputOptions`) – zapíná a vypíná značky ▶️. Platí pro celou kampaň a ukládá se
  do nastavení modulu (`showBadges`). Se skrytými značkami jde nahrávku přehrát tlačítkem **▶️ Přehrát** u rozkliknuté
  repliky.
- **🔊 Hromadně** vlevo v horním řádku u psaní scény (slot `scene.inputToolbar`) – otevře panel hromadného namlouvání nad polem pro psaní (slot `scene.dock`) a přepne
  scénu do režimu výběru replik (`useEntryPicker`): klik na repliku ji vybere / výběr zruší (editace se neotevře).
  Vybrat jde jen nenamluvená replika nebo replika se změněným textem (⚠️); namluvené jsou ztlumené. V panelu:
  Vybrat vše, Zrušit výběr, **⤵️ Od repliky dál** (další klik vybere repliku a všechny vybíratelné pod ní), počet
  vybraných a znaků, **Namluvit vybrané** (postupně odshora, průběh „3 / 12“, ⏹ Zastavit po aktuální replice; první
  chyba namlouvání zastaví), ✕ Zavřít / ✕ Skrýt. **Běžící namlouvání na panelu nezávisí**: skrytý panel ho
  nezastaví, jen vypne režim výběru (klik na text a obrázky funguje jako obvykle) a tlačítko ukazuje „🔊 Namlouvám
  3 / 12…“; dalším klikem se panel s průběhem zase ukáže, konec ohlásí notifikace. Zavření neběžícího panelu výběr
  zahodí. Otevření panelu přehrávání hromadné namlouvání jen skryje. Přepnutí scény namlouvání zastaví a panel zavře.
- Repliky „neposílat AI“ (🙈, např. vložená náhodná tabulka) se automaticky nenamlouvají; ručně to jde.
- **Přehrávání scény** – jedna logika pro panel, pravý klik na ▶️ i automatické přehrávání: od zvolené repliky
  přehrává nahrávky jednu po druhé až do konce scény; repliky bez nahrávky přeskočí, na repliku, která se právě
  namlouvá (nebo čeká ve frontě), počká. Hrající (nebo čekající) replika má plný rámeček a scéna se na ni posune
  (`useEntryHighlight`; ne během editace repliky). Běží nezávisle na panelu.
- **🎧 Přehrávat** vedle Hromadně – ukáže / skryje panel přehrávání (slot `scene.dock`); když přehrávání běží se
  skrytým panelem, tlačítko ukazuje „🎧 Hraje…“. Jen s otevřeným panelem je scéna v režimu výběru: klik na namluvenou
  repliku spustí přehrávání od ní (repliky bez nahrávky jsou ztlumené). Se skrytým panelem klik na text otevře
  editaci jako obvykle, i během přehrávání. V panelu: ⏮ / ⏭, ▶️ Od začátku / ⏸ Pauza / ▶️ Pokračovat, **⏹ Stop**
  (jediné, co přehrávání zastaví), **🔁 Dokola** (po poslední nahrávce znovu od první; neukládá se), pozice „3 / 12“
  nebo „čeká na namluvení“, ✕ Zavřít (jen skryje panel). Otevření hromadného namlouvání panel přehrávání skryje
  (přehrávání běží dál); přepnutí scény přehrávání zastaví a panel zavře.

## Próza
Namlouvání odstavců se zapíná **u každé scény zvlášť** – próza, kterou hráč jen píše a často předělává, zůstane beze změny
(rozhodl Lukáš). Úsek k namluvení = odstavec nebo nadpis (i v seznamu a citaci; tabulky, obrázky, zvuky a prázdné řádky ne).
- **🔊 Namlouvání** v liště editoru prózy (slot `scene.proseToolbar`) – zapne namlouvání u scény: modul si vyžádá id
  odstavců (`useProseBlockIds`), editor je dá všem odstavcům a uloží do dokumentu. Vypnutí (s potvrzením) smaže nahrávky
  scény i id odstavců (`clearProseBlockIds`). Příznak zapnutí = data `proseVoice` u scény.
- Se zapnutým namlouváním jsou vedle **🔊 Hromadně** a **🎧 Přehrávat** – stejné panely jako u hrané scény, jen pod
  stránkou prózy (slot `scene.proseDock`) a nad odstavci (`useProseBlockPicker`, `useProseBlockHighlight`). Dokud je panel
  otevřený, text prózy nejde upravovat (klik vybírá odstavec); po zavření panelu přehrávání běží dál.
- **▶️** v pravém okraji stránky u namluveného odstavce (slot `scene.proseBlockBadges`) – levý klik přehraje jen jeho
  nahrávku, pravý přehrávání scény od něj dál. Změněný odstavec má ⚠️ a vedle **🔊** = namluvit znovu. Značky jsou v próze
  vidět vždy (v okraji textu nepřekáží; přepínač ▶️ platí jen pro hranou scénu).
- Před namlouváním se rozpracovaný text uloží (`saveProse`) – server čte odstavec z uloženého dokumentu.
- Odstavec „Jméno: text“ (zkratky Alt+číslo v próze), kde jméno je celé jméno nebo přezdívka postavy (nebo název
  vypravěče kampaně), se čte bez jména – u postavy jejím hlasem (`splitSpeaker`).
- Korekce 🩹 a přepracování AI nechávají odstavcům id, takže přepsaný odstavec má ⚠️ místo ztracené nahrávky. Vyjmutý
  a znovu vložený text id nenese (nahrávka se při dalším načtení scény uklidí).
- Automatické namlouvání (🔊🤖 / 🔊✍️) zatím platí jen pro hranou scénu.

## AI
Hlasové použití `voice` (`kind: 'speech'`). V dialogu 🧠 → Použití mu jde přiřadit hlasovou AI; nepřiřazené = první
hlasová AI kampaně (výchozí „Ženská hlasová AI“, ElevenLabs `eleven_v4`, hlas Jessica; kampaň dostane i „Mužskou
hlasovou AI“ s hlasem Chris). Kampaň bez hlasové AI → hláška 503.
**Hlas postavy:** v dialogu postavy (slot `entity.form`) jde vybrat hlasovou AI, kterou se čtou repliky té postavy;
„Výchozí hlas“ = podle použití. Vypravěč se čte výchozím hlasem. Smazaná hlasová AI → výchozí hlas. Nahrávky
namluvené dřív se změnou hlasu nemění (namluv je znovu).
**Alternativní hlas postavy:** v dialogu postavy jde vybrat i druhý hlas (🎭 Alternativní hlas) pro vybrané scény
(např. jiný hlas jen pro určitý druh scén, rozhodl Lukáš). Ve scéně se přepíná tlačítkem **🎭 Hlasy** vedle 🎧 Přehrávat
(v hrané scéně i v próze se zapnutým namlouváním; vidět je, jen když nějaká postava alternativní hlas má). Panel nad
polem pro psaní / pod prózou (slot `scene.dock` / `scene.proseDock`, otevřený je nejvýš jeden z panelů) ukáže postavy
s alternativním hlasem a u každé **Hlavní hlas** / **🎭 Alternativní**; volba platí jen pro tuto scénu (počet
přepnutých postav je v tlačítku). Nahrávky obou variant zůstávají uložené zvlášť: scéna vrací, namlouvá (ručně, hromadně,
automaticky) a maže jen nahrávky zvolené varianty, takže po přepnutí se repliky bez nahrávky v novém hlasu tváří jako
nenamluvené (namluví je 🔊 Hromadně) a po přepnutí zpět hrají zase původní nahrávky. Druhá varianta se při přehrávání
nepoužívá ani jako náhrada. Značka nahrávky alternativního hlasu je **▶️²**.
Hlasové AI posílá jen text repliky bez jména mluvčího, markdownu, wikilinků a obrázků (`speechText`), nejvýš
5000 znaků (`MAX_SPEECH_CHARS`, limit providera neověřený).

## Data
- Kolekce `voices` u scény (`scope: 'entity'`), id položky = id repliky / odstavce prózy: `{ ref, textHash, createdAt }`.
- `proseVoice` u scény: `{ enabledAt }` = namlouvání odstavců zapnuté (bez záznamu vypnuté).
- `characterVoice` u postavy (`scope: 'entity'`, zapisuje FE přes obecné datové API): `{ ai }` = id hlasové AI kampaně;
  bez záznamu = výchozí hlas. BE ho najde podle jména postavy v replice (`characterName`).
- `characterAltVoice` u postavy (stejně): `{ ai }` = alternativní hlas; bez záznamu = postava ho nemá.
- `voiceCast` u scény (zapisuje FE přes obecné datové API): `{ alt }` = id postav čtených v této scéně alternativním
  hlasem; bez záznamu = všechny hlavním. Postava v `alt` bez `characterAltVoice` se čte hlavním hlasem.
- Kolekce `altVoices` u scény: nahrávky alternativního hlasu, stejný tvar jako `voices`. Úklid smazaných replik,
  vypnutí prózy, smazání scény i „Smazat data modulu“ platí pro obě kolekce.
  `textHash` = FNV-1a otisk textu repliky (u prózy prostého textu odstavce, `proseTextBlocks`) v době namluvení; FE ho
  porovná s aktuálním textem.
- Nahrávky = soubory modulu (`ctx.files`), v knihovně zvuků nejsou. Nahrávky smazaných replik (oba hlasy) se
  smažou hned v `lifecycle.onEntriesDeleted`; smazané odstavce prózy se uklidí až při načtení nahrávek scény (GET, smazání
  v editoru jde vrátit Ctrl+Z), nahrávky smazané scény v `lifecycle.onSceneDeleting`, „Smazat data modulu“ smaže
  všechny.

## Routy (`/api/games/:game/modules/entry-voice`)
- `GET /speech-ais` → hlasové AI kampaně `{ id, name, voice }[]` (nabídka hlasu postavy)
- `GET /alt-voices` → postavy s alternativním hlasem `{ characterId, name, voice, altVoice }[]` (panel 🎭 Hlasy)
- `GET /scenes/:scene` → `Record<entryId, SceneRecording>` – u každé repliky nahrávka varianty, kterou scéna používá
  (`alt: true` = alternativní hlas)
- `POST /scenes/:scene/entries/:entry` → namluví repliku hlasem a do varianty podle `voiceCast`, vrací `SceneRecording`
- `DELETE /scenes/:scene/entries/:entry` → smaže nahrávku používané varianty (204)
- `PUT /scenes/:scene/prose` → zapne namlouvání prózy (`ProseVoice`); `DELETE /scenes/:scene/prose` → vypne a smaže nahrávky (204)
- `POST /scenes/:scene/blocks/:block` → namluví odstavec prózy, vrací `SceneRecording`; `DELETE` → smaže nahrávku
  používané varianty (204)
