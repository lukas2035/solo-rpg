/**
 * Úložiště kampaně, jak ho vidí jádro i moduly (`ModuleServerContext.storage`). Implementace jsou v BE
 * (`PostgresProvider`, `ObsidianVaultProvider`); BE tyto typy re‑exportuje z `solo-rpg-be/src/vault/StorageProvider.ts`.
 */
import type { AssetKind, Character, CharacterInput, GameAiConfig, GameDetail, GameMeta, GameSession, GameSessionInput, GameSettings, GameSetup, GraphChange, GraphChangesQuery, GraphEntityCreateInput, GraphEntityUpdateInput, GraphLinkInput, GraphOrigin, GraphSnapshot, GraphWriteResult, LocationInput, Narrator, NarratorInput, Note, NoteInput, ProseDoc, ProseImage, ProseSound, SceneInput, SceneMeta, SessionDraft, SoundKind, StoryEntry, StoryLocation } from '@solo-rpg/shared'

export interface AssetInput {
  /** Druh obrázku, nebo druh zvuku (knihovna zvuků) */
  kind: AssetKind | SoundKind
  /** Celé jméno postavy (portrait), jméno vypravěče (narrator), název scény (scene) či místa (location) – určuje název souboru */
  ownerName?: string
  /** Původní název souboru (pro odvození přípony a jména pozadí) */
  filename: string
  mimeType?: string
  data: Buffer
}

/**
 * Abstrakce úložiště her. Aktuální implementace zapisuje do Obsidian vaultu,
 * do budoucna sem přijde např. databázový/cloudový provider.
 */
export interface StorageProvider {
  listGames(): Promise<GameMeta[]>
  createGame(name: string): Promise<GameDetail>
  getGame(name: string): Promise<GameDetail | null>
  renameGame(oldName: string, newName: string): Promise<GameMeta>
  deleteGame(name: string): Promise<void>

  saveSetup(name: string, settings: GameSettings): Promise<GameSetup>

  createCharacter(name: string, input: CharacterInput): Promise<Character>
  updateCharacter(name: string, characterId: string, input: CharacterInput): Promise<Character>
  deleteCharacter(name: string, characterId: string): Promise<void>

  /** Upraví jediného vypravěče kampaně (popis, portrét); jméno se mění přes `saveSetup` (`narratorName`) */
  updateNarrator(name: string, input: NarratorInput): Promise<Narrator>

  saveAsset(name: string, asset: AssetInput): Promise<string>

  /**
   * Knihovna obrázků (per kampaň): lokální assety druhu `illustration` / `texture` / `scene` s počtem odkazů
   * (obrázky v textech scén + pozadí prózy + obrázky scén). Vrácené pole je seřazené od nejnovějšího.
   */
  listProseImages(name: string): Promise<ProseImage[]>
  /** Nahradí obrázek novým souborem: uloží nový asset, přepíše všechny odkazy v kampani a starý asset smaže. Vrací nový ImageRef */
  replaceProseImage(name: string, assetId: string, asset: AssetInput): Promise<string>
  /** Smaže obrázek z knihovny včetně všech odkazů (uzly v textech scén, pozadí scén). Vrací počet odstraněných odkazů */
  deleteProseImage(name: string, assetId: string): Promise<number>

  /** Knihovna zvuků (per kampaň): assety druhu `narration` / `ambient` s počtem vložení v textech, od nejnovějšího */
  listProseSounds(name: string): Promise<ProseSound[]>
  /** Změní druh zvuku v knihovně i u všech jeho vložení v textech */
  setProseSoundKind(name: string, assetId: string, kind: SoundKind): Promise<void>
  /** Přejmenuje zvuk v knihovně (jen zobrazovaný název; uložený soubor ani popisky ikonek v textech se nemění) */
  renameProseSound(name: string, assetId: string, soundName: string): Promise<void>
  /** Nahradí zvuk novým souborem (druh zůstane), přepíše odkazy v textech a starý asset smaže. Vrací nový odkaz */
  replaceProseSound(name: string, assetId: string, asset: AssetInput): Promise<string>
  /** Smaže zvuk z knihovny i všechna jeho vložení v textech. Vrací počet odstraněných vložení */
  deleteProseSound(name: string, assetId: string): Promise<number>

  /**
   * Soubor modulu (`ModuleServerContext.files`): uloží se jako asset kampaně druhu `module:<moduleId>`, takže není
   * v knihovně obrázků ani zvuků. Vrací odkaz `assets/<id><ext>`.
   */
  saveModuleFile(name: string, moduleId: string, file: { filename: string; mimeType: string; data: Buffer }): Promise<string>
  /** Smaže soubor modulu podle odkazu; soubor jiného modulu nebo neexistující odkaz nic neudělá */
  deleteModuleFile(name: string, moduleId: string, ref: string): Promise<void>
  /** Smaže všechny soubory modulu v kampani („Smazat data modulu“) */
  deleteModuleFiles(name: string, moduleId: string): Promise<void>

  listScenes(name: string): Promise<SceneMeta[]>
  createScene(name: string, input: SceneInput): Promise<SceneMeta>
  updateScene(name: string, sceneId: string, input: SceneInput): Promise<SceneMeta>
  getSceneEntries(name: string, sceneId: string): Promise<StoryEntry[] | null>
  saveSceneEntries(name: string, sceneId: string, entries: StoryEntry[]): Promise<void>
  /** Dokument prózy scény (režim `prose`); null = scéna zatím žádný text nemá. Neexistující scéna → NotFoundError */
  getSceneDocument(name: string, sceneId: string): Promise<ProseDoc | null>
  saveSceneDocument(name: string, sceneId: string, doc: ProseDoc): Promise<void>
  deleteScene(name: string, sceneId: string): Promise<void>

  listLocations(name: string): Promise<StoryLocation[]>
  createLocation(name: string, input: LocationInput): Promise<StoryLocation>
  updateLocation(name: string, locationId: string, input: LocationInput): Promise<StoryLocation>
  deleteLocation(name: string, locationId: string): Promise<void>

  /** Poznámkové listy hry (průběžné poznámky hráče; připnutí ke scénám nese `SceneMeta.notes`) */
  listNotes(name: string): Promise<Note[]>
  createNote(name: string, input: NoteInput): Promise<Note>
  updateNote(name: string, noteId: string, input: NoteInput): Promise<Note>
  /** Smaže list včetně obsahu a připnutí ke scénám */
  deleteNote(name: string, noteId: string): Promise<void>
  /** Obsah listu (dokument editoru); null = list zatím nic nemá. Neexistující list → NotFoundError */
  getNoteDocument(name: string, noteId: string): Promise<ProseDoc | null>
  saveNoteDocument(name: string, noteId: string, doc: ProseDoc): Promise<void>

  /** Herní sezení (stopky) – záznamy v jednom souboru `sessions.md` */
  listSessions(name: string): Promise<GameSession[]>
  createSession(name: string, input: GameSessionInput): Promise<GameSession>
  updateSession(name: string, sessionId: string, input: GameSessionInput): Promise<GameSession>
  deleteSession(name: string, sessionId: string): Promise<void>
  /** Rozepsané (neuložené) sezení hry včetně historie stopek; null = žádné */
  getSessionDraft(name: string): Promise<SessionDraft | null>
  saveSessionDraft(name: string, draft: SessionDraft | null): Promise<void>

  /** Nastavení AI kampaně (seznam AI + přiřazení k použitím); kampaň bez uloženého nastavení dostane výchozí dvě AI */
  getGameAi(name: string): Promise<GameAiConfig>
  /** Uloží nastavení AI kampaně; neplatné vazby (duplicitní jméno, použití odkazující na neexistující AI) → ValidationError */
  saveGameAi(name: string, config: GameAiConfig): Promise<GameAiConfig>

  /** Neměnný log událostí hry (události modulů, později záznam změn grafu) – viz tabulka `events` */
  appendEvent(name: string, event: GameEventInput): Promise<void>
  /** Poslední události hry daných druhů, od nejnovější (`limit` nejvýš 500) */
  listEvents(name: string, query: { kinds: readonly string[]; sceneId?: string; limit?: number }): Promise<GameEvent[]>

  // ---------- graf entit (docs/TASK_GRAPH_2_CORE.md §7.1) ----------
  // Mluví v id. Každý zápis bere původ změny, zapíše ji do historie (`graph.change`) a vrátí provedené
  // i přeskočené změny. Ochranu před návratem děje (změna od AI ze starší scény) vynucuje úložiště.

  /** Entity a vazby grafu bez textů tajemství */
  getGraph(name: string): Promise<GraphSnapshot>
  /** Texty tajemství daných entit (jen server; klientovi až na výslovné odkrytí) */
  getGraphSecrets(name: string, entityIds: readonly string[]): Promise<Record<string, string>>
  /** Založí entitu; kolize jména v rámci druhu → ConflictError s `existingId` */
  createGraphEntity(name: string, input: GraphEntityCreateInput, origin: GraphOrigin): Promise<GraphWriteResult>
  updateGraphEntity(name: string, entityId: string, input: GraphEntityUpdateInput, origin: GraphOrigin): Promise<GraphWriteResult>
  deleteGraphEntity(name: string, entityId: string, origin: GraphOrigin): Promise<GraphWriteResult>
  /** Sloučí `removeId` do `keepId` (stejný druh): přesune vazby, další jména a scény; kolizní vazby spojí */
  mergeGraphEntities(name: string, keepId: string, removeId: string, origin: GraphOrigin): Promise<GraphWriteResult>
  /** Založí nebo přepíše vazbu mezi dvěma entitami (mezi dvojicí nejvýš jedna, bez ohledu na směr) */
  setGraphLink(name: string, aId: string, bId: string, input: GraphLinkInput, origin: GraphOrigin): Promise<GraphWriteResult>
  removeGraphLink(name: string, aId: string, bId: string, origin: GraphOrigin): Promise<GraphWriteResult>
  /** Přiřadí scénám dějovou linku (null = žádná) */
  setScenesStoryline(name: string, sceneIds: readonly string[], storylineId: string | null, origin: GraphOrigin): Promise<GraphWriteResult>
  /** Nastaví místo scény (null = žádné) */
  setSceneLocation(name: string, sceneId: string, locationId: string | null, origin: GraphOrigin): Promise<GraphWriteResult>
  /** Historie změn grafu od nejnovější; `revealSecrets` pošle i hodnoty tajemství */
  listGraphChanges(name: string, query: GraphChangesQuery, options?: { revealSecrets?: boolean }): Promise<GraphChange[]>
  /** Vrátí jednu změnu (jako novou změnu s `revertOf`) */
  revertGraphChange(name: string, changeId: number, origin: GraphOrigin): Promise<GraphWriteResult>
  /** Vrátí všechny dosud nevrácené změny běhu v opačném pořadí */
  revertGraphRun(name: string, runId: string, origin: GraphOrigin): Promise<GraphWriteResult>
  /** „Obnovit tuto verzi“: nastaví pole entity nebo větu vazby na hodnotu před (`before`) či po (`after`) starší změně */
  restoreGraphChange(name: string, changeId: number, side: 'before' | 'after', origin: GraphOrigin): Promise<GraphWriteResult>
}

export interface GameEventInput {
  sceneId: string | null
  /** Druh události, např. `graph.change`; události modulů mají předponu `module.<id>.` */
  kind: string
  payload: unknown
}

export interface GameEvent extends GameEventInput {
  id: number
  createdAt: number
}

export class NotFoundError extends Error {}
export class ConflictError extends Error {
  /** Id existující entity, se kterou zápis koliduje (graf entit – volající může použít ji) */
  constructor(
    message: string,
    readonly existingId?: string,
  ) {
    super(message)
  }
}
export class ValidationError extends Error {}
