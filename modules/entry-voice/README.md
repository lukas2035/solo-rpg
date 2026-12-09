# Modul Namlouvání replik (`entry-voice`)

Hlasová AI kampaně namluví repliku hrané scény. Nahrávka se uloží k replice, takže se za stejný text neplatí znovu.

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
  chyba namlouvání zastaví), ✕ Zavřít. Přepnutí scény panel zavře.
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

## AI
Hlasové použití `voice` (`kind: 'speech'`). V dialogu 🧠 → Použití mu jde přiřadit hlasovou AI; nepřiřazené = první
hlasová AI kampaně (výchozí „Ženská hlasová AI“, ElevenLabs `eleven_v4`, hlas Jessica; kampaň dostane i „Mužskou
hlasovou AI“ s hlasem Chris). Kampaň bez hlasové AI → hláška 503.
**Hlas postavy:** v dialogu postavy (slot `entity.form`) jde vybrat hlasovou AI, kterou se čtou repliky té postavy;
„Výchozí hlas“ = podle použití. Vypravěč se čte výchozím hlasem. Smazaná hlasová AI → výchozí hlas. Nahrávky
namluvené dřív se změnou hlasu nemění (namluv je znovu).
Hlasové AI posílá jen text repliky bez jména mluvčího, markdownu, wikilinků a obrázků (`speechText`), nejvýš
5000 znaků (`MAX_SPEECH_CHARS`, limit providera neověřený).

## Data
- Kolekce `voices` u scény (`scope: 'entity'`), id položky = id repliky: `{ ref, textHash, createdAt }`.
- `characterVoice` u postavy (`scope: 'entity'`, zapisuje FE přes obecné datové API): `{ ai }` = id hlasové AI kampaně;
  bez záznamu = výchozí hlas. BE ho najde podle jména postavy v replice (`characterName`).
  `textHash` = FNV-1a otisk textu repliky v době namluvení; FE ho porovná s aktuálním textem.
- Nahrávky = soubory modulu (`ctx.files`), v knihovně zvuků nejsou. Nahrávky smazaných replik se uklidí při
  načtení nahrávek scény (GET), nahrávky smazané scény v `lifecycle.onSceneDeleting`, „Smazat data modulu“ smaže
  všechny.

## Routy (`/api/games/:game/modules/entry-voice`)
- `GET /speech-ais` → hlasové AI kampaně `{ id, name, voice }[]` (nabídka hlasu postavy)
- `GET /scenes/:scene` → `Record<entryId, VoiceRecording>`
- `POST /scenes/:scene/entries/:entry` → namluví repliku, vrací `VoiceRecording`
- `DELETE /scenes/:scene/entries/:entry` → smaže nahrávku (204)
