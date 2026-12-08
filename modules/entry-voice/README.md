# Modul Namlouvání replik (`entry-voice`)

Hlasová AI kampaně namluví repliku hrané scény. Nahrávka se uloží k replice, takže se za stejný text neplatí znovu.

## Co hráč vidí
- **🔊 Namluvit** – po kliknutí na repliku vpravo nahoře (slot `scene.entryActions`). U namluvené repliky
  **🔊 Namluvit znovu** – stará nahrávka se nahradí.
- **▶️** – malá značka vpravo nahoře u každé namluvené repliky (slot `scene.entryBadges`), vidět pořád. Klik nahrávku
  přehraje, další klik (⏹) zastaví. Hraje vždy jen jedna nahrávka; přepnutí scény přehrávání zastaví.
  Když se text repliky od namluvení změnil, značka má oranžový rámeček a ⚠️ – nahrávka je ze starší verze.
- **▶️ ☑** vpravo v horním řádku u psaní scény (slot `scene.inputOptions`) – zapíná a vypíná značky ▶️. Platí pro celou kampaň a ukládá se
  do nastavení modulu (`showBadges`). Se skrytými značkami jde nahrávku přehrát tlačítkem **▶️ Přehrát** u rozkliknuté
  repliky.
- **🔊 Hromadně** vlevo v horním řádku u psaní scény (slot `scene.inputToolbar`) – otevře panel hromadného namlouvání nad polem pro psaní (slot `scene.dock`) a přepne
  scénu do režimu výběru replik (`useEntryPicker`): klik na repliku ji vybere / výběr zruší (editace se neotevře).
  Vybrat jde jen nenamluvená replika nebo replika se změněným textem (⚠️); namluvené jsou ztlumené. V panelu:
  Vybrat vše, Zrušit výběr, **⤵️ Od repliky dál** (další klik vybere repliku a všechny vybíratelné pod ní), počet
  vybraných a znaků, **Namluvit vybrané** (postupně odshora, průběh „3 / 12“, ⏹ Zastavit po aktuální replice; první
  chyba namlouvání zastaví), ✕ Zavřít. Přepnutí scény panel zavře.
- **🎧 Přehrávat** vedle Hromadně – otevře panel přehrávání scény (slot `scene.dock`) a přepne scénu do režimu výběru:
  klik na namluvenou repliku přehraje ji a po ní všechny další namluvené až do konce scény (repliky bez nahrávky jsou
  ztlumené a přeskočí se). Hrající replika má plný rámeček a scéna se na ni posune (`focus` výběru). Klik na jinou
  namluvenou repliku přeskočí na ni. V panelu: ⏮ / ⏭, ▶️ Od začátku / ⏸ Pauza / ▶️ Pokračovat, ⏹ Stop, **🔁 Dokola**
  (po poslední nahrávce znovu od první; neukládá se), pozice „3 / 12“, ✕ Zavřít. Hromadné namlouvání a přehrávání jsou
  otevřené nejvýš jedno; přepnutí scény přehrávání zastaví a panel zavře.

## AI
Hlasové použití `voice` (`kind: 'speech'`). V dialogu 🧠 → Použití mu jde přiřadit hlasovou AI; nepřiřazené = první
hlasová AI kampaně (výchozí „Hlasová AI“, ElevenLabs `eleven_v4`, hlas Jessica). Kampaň bez hlasové AI → hláška 503.
Hlasové AI posílá jen text repliky bez jména mluvčího, markdownu, wikilinků a obrázků (`speechText`), nejvýš
5000 znaků (`MAX_SPEECH_CHARS`, limit providera neověřený).

## Data
- Kolekce `voices` u scény (`scope: 'entity'`), id položky = id repliky: `{ ref, textHash, createdAt }`.
  `textHash` = FNV-1a otisk textu repliky v době namluvení; FE ho porovná s aktuálním textem.
- Nahrávky = soubory modulu (`ctx.files`), v knihovně zvuků nejsou. Nahrávky smazaných replik se uklidí při
  načtení nahrávek scény (GET), nahrávky smazané scény v `lifecycle.onSceneDeleting`, „Smazat data modulu“ smaže
  všechny.

## Routy (`/api/games/:game/modules/entry-voice`)
- `GET /scenes/:scene` → `Record<entryId, VoiceRecording>`
- `POST /scenes/:scene/entries/:entry` → namluví repliku, vrací `VoiceRecording`
- `DELETE /scenes/:scene/entries/:entry` → smaže nahrávku (204)
