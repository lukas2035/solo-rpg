# Modul Namlouvání replik (`entry-voice`)

Hlasová AI kampaně namluví repliku hrané scény. Nahrávka se uloží k replice, takže se za stejný text neplatí znovu.

## Co hráč vidí
- **🔊 Namluvit** – po kliknutí na repliku vpravo nahoře (slot `scene.entryActions`). U namluvené repliky
  **🔊 Namluvit znovu** – stará nahrávka se nahradí.
- **▶️** – malá značka vpravo nahoře u každé namluvené repliky (slot `scene.entryBadges`), vidět pořád. Klik nahrávku
  přehraje, další klik (⏹) zastaví. Hraje vždy jen jedna nahrávka; přepnutí scény přehrávání zastaví.
  Když se text repliky od namluvení změnil, značka má oranžový rámeček a ⚠️ – nahrávka je ze starší verze.
- **🔊 ☑** u psaní scény (slot `scene.inputToolbar`) – zapíná a vypíná značky ▶️. Platí pro celou kampaň a ukládá se
  do nastavení modulu (`showBadges`). Se skrytými značkami jde nahrávku přehrát tlačítkem **▶️ Přehrát** u rozkliknuté
  repliky.

## AI
Hlasové použití `voice` (`kind: 'speech'`). V dialogu 🧠 → Použití mu jde přiřadit hlasovou AI; nepřiřazené = první
hlasová AI kampaně (výchozí „Hlasová AI“, ElevenLabs `eleven_v4`, hlas Jessica). Kampaň bez hlasové AI → hláška 503.
Hlasové AI posílá jen text repliky bez jména mluvčího, markdownu, wikilinků a obrázků (`speechText`), nejvýš
5000 znaků (`MAX_SPEECH_CHARS`, limit providera neověřený).

## Data
- Kolekce `voices` u scény (`scope: 'entity'`), id položky = id repliky: `{ ref, textHash, createdAt }`.
  `textHash` = FNV-1a otisk textu repliky v době namluvení; FE ho porovná s aktuálním textem.
- Nahrávky = soubory modulu (`ctx.files`), v knihovně zvuků nejsou. Nahrávky smazaných replik se uklidí při
  načtení nahrávek scény (GET), „Smazat data modulu“ smaže všechny.
- Nahrávky smazané **scény** zatím zůstanou jako soubory bez odkazu (modul se o smazání scény nedozví).

## Routy (`/api/games/:game/modules/entry-voice`)
- `GET /scenes/:scene` → `Record<entryId, VoiceRecording>`
- `POST /scenes/:scene/entries/:entry` → namluví repliku, vrací `VoiceRecording`
- `DELETE /scenes/:scene/entries/:entry` → smaže nahrávku (204)
