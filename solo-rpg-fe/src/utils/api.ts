import type {
  AiModelInfo,
  AiProviderId,
  AiVoiceInfo,
  SpeechTestRequest,
  AiRequestsResponse,
  AiProviderInfo,
  GameAiConfig,
  AiGenerateRequest,
  AiSuggestion,
  AiSuggestionAcceptRequest,
  AiSuggestionAcceptResponse,
  AiSuggestionRejectRequest,
  AiSuggestionState,
  AssetKind,
  AssetResponse,
  Character,
  CharacterInput,
  GameDetail,
  GameMeta,
  GameSettings,
  GameSetup,
  ImageRef,
  Narrator,
  NarratorInput,
  Note,
  NoteDoc,
  NoteInput,
  ProseDoc,
  ProseAiRequest,
  ProseAiResponse,
  SceneCorrectionRequest,
  SceneCorrectionResponse,
  ImagePromptRequest,
  ImagePromptResponse,
  ProseImage,
  ProseImageDeleteResponse,
  ProseSound,
  ProseSoundDeleteResponse,
  SoundKind,
  SceneInput,
  SceneMeta,
  SceneProse,
  SceneSummaryResponse,
  SceneImportRequest,
  SceneImportResponse,
  RulesPromptResponse,
  StoryEntry,
  StoryThread,
  ThreadInput,
  Faction,
  FactionInput,
  Quest,
  QuestInput,
  StoryLocation,
  LocationInput,
  LoreEntry,
  LoreInput,
  GameSession,
  GameSessionInput,
  SessionDraft,
  SessionDraftResponse,
  VaultInfo,
  UiConfig,
  PickResponse,
  BackupGameResponse,
  GameModulesState,
  ModuleStateUpdate,
  ModuleDataInfo,
  GenerationRun,
  GenerationRunSummary,
  SceneMemoryItem,
} from '@solo-rpg/shared'
import { isRemoteImage } from '@solo-rpg/shared'
import { useSyncExternalStore } from 'react'
import { getVaultPath } from './vaultPath'

/**
 * Klient lokálního API (solo-rpg-be). Ve vývoji Vite proxy přesměruje
 * /api a /vault na BE, v produkci lze nastavit VITE_API_BASE.
 */
const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? ''

export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** Cesta ke složce s hrami uložená v prohlížeči – BE podle ní přepne otevřený vault (hlavička musí být ASCII, proto encode) */
function vaultHeaders(): Record<string, string> {
  const vaultPath = getVaultPath()
  return vaultPath ? { 'x-vault-path': encodeURIComponent(vaultPath) } : {}
}

/** Stejná informace jako query parametr – pro EventSource a <img>, kde hlavičky nastavit nejde */
function vaultQuery(separator: '?' | '&'): string {
  const vaultPath = getVaultPath()
  return vaultPath ? `${separator}vault=${encodeURIComponent(vaultPath)}` : ''
}

async function request<T>(method: string, url: string, body?: unknown, init?: { keepalive?: boolean }): Promise<T> {
  const response = await send(method, url, body, init)
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

/** Jako `request`, ale odpověď vrátí jako binární data (zvuk, obrázek…) */
async function requestBlob(method: string, url: string, body?: unknown): Promise<Blob> {
  return (await send(method, url, body)).blob()
}

async function send(method: string, url: string, body?: unknown, init?: { keepalive?: boolean }): Promise<Response> {
  const response = await fetch(`${API_BASE}${url}`, {
    method,
    keepalive: init?.keepalive,
    headers: {
      ...vaultHeaders(),
      ...(body instanceof FormData || body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`
    try {
      const data = (await response.json()) as { error?: string }
      if (data.error) message = data.error
    } catch {
      // tělo není JSON
    }
    throw new ApiError(response.status, message)
  }
  return response
}

const gamePath = (game: string) => `/api/games/${encodeURIComponent(game)}`

// ---------- složka s hrami (vault) ----------

export const getVaultInfo = () => request<VaultInfo>('GET', '/api/vault')
/** Přepne BE na jinou složku s hrami; `create` = založit, pokud neexistuje */
export const setVaultPath = (path: string, create = false) => request<VaultInfo>('PUT', '/api/vault', { path, create })

// ---------- nativní dialogy (BE běží na stejném počítači) ----------

/** Nativní výběr složky; vrací cestu, null při zrušení. Vyhodí ApiError 501, kde není dostupný. */
export const pickFolder = (options: { title?: string; initialPath?: string } = {}) =>
  request<PickResponse>('POST', '/api/system/pick-folder', options).then(r => r.path)
/** Nativní dialog „Uložit jako“; vrací cestu, null při zrušení. Vyhodí ApiError 501, kde není dostupný. */
export const pickSaveFile = (options: { title?: string; fileName: string; initialDir?: string; extension?: string }) =>
  request<PickResponse>('POST', '/api/system/pick-save-file', options).then(r => r.path)

// ---------- nastavení vzhledu z .env ----------

export const getUiConfig = () => request<UiConfig>('GET', '/api/ui-config')

// ---------- AI: provideři a historie (společné pro všechny hry), AI kampaně ----------

/** Provideři daní natvrdo v aplikaci (informativní – adresa API, stav klíče z `.env`) */
export const getAiProviders = () => request<AiProviderInfo[]>('GET', '/api/ai/providers')
/** Nastavení AI kampaně: seznam AI (provider + model) a jejich přiřazení k použitím */
export const getGameAi = (game: string) => request<GameAiConfig>('GET', `${gamePath(game)}/ai`)
export const saveGameAi = (game: string, config: GameAiConfig) => request<GameAiConfig>('PUT', `${gamePath(game)}/ai`, config)
/** Katalog modelů providera (nápověda k výběru modelu) */
export const listAiModels = (provider: AiProviderId) => request<AiModelInfo[]>('GET', `/api/ai/providers/${provider}/models`)
/** Katalog hlasů hlasové AI (ElevenLabs) */
export const listAiVoices = (provider: AiProviderId) => request<AiVoiceInfo[]>('GET', `/api/ai/providers/${provider}/voices`)
/** Namluví krátký text hlasovou AI (nic se neukládá); vrací zvuk */
export const testSpeech = (body: SpeechTestRequest) => requestBlob('POST', '/api/ai/speech/test', body)
/** Historie požadavků na AI od nejnovějšího (`before` = id, od kterého pokračovat ke starším) + souhrny spotřeby */
export const listAiRequests = (options: { limit?: number; before?: number } = {}) =>
  request<AiRequestsResponse>('GET', `/api/ai/requests?limit=${options.limit ?? 100}${options.before ? `&before=${options.before}` : ''}`)

// ---------- AI generování: běhy a skrytá paměť scény (docs/ARCHITECTURE_AI_GENERATION.md §6.4, §7.3) ----------

/** Metadata běhů generování kampaně (volitelně jedné scény) od nejnovějšího */
export const listGenerationRuns = (game: string, options: { scene?: string; limit?: number } = {}) => {
  const query = new URLSearchParams()
  if (options.scene) query.set('scene', options.scene)
  if (options.limit) query.set('limit', String(options.limit))
  const qs = query.toString()
  return request<GenerationRunSummary[]>('GET', `${gamePath(game)}/generation/runs${qs ? `?${qs}` : ''}`)
}
/** Běh generování; tajný běh má `input`, `output` a `trace` jen s `reveal` */
export const getGenerationRun = (game: string, runId: string, reveal = false) =>
  request<GenerationRun>('GET', `${gamePath(game)}/generation/runs/${encodeURIComponent(runId)}${reveal ? '?reveal=1' : ''}`)
const sceneMemoryPath = (game: string, sceneId: string) => `${gamePath(game)}/scenes/${encodeURIComponent(sceneId)}/memory`
/** Skrytá paměť scény; obsah (`markdown`, `data`) jen u odkrytých položek */
export const listSceneMemory = (game: string, sceneId: string) => request<SceneMemoryItem[]>('GET', sceneMemoryPath(game, sceneId))
export const revealSceneMemory = (game: string, sceneId: string, itemId: string) =>
  request<SceneMemoryItem>('POST', `${sceneMemoryPath(game, sceneId)}/${encodeURIComponent(itemId)}/reveal`)
export const deleteSceneMemory = (game: string, sceneId: string, itemId: string) =>
  request<void>('DELETE', `${sceneMemoryPath(game, sceneId)}/${encodeURIComponent(itemId)}`)

// ---------- záloha hry ----------

/** Zabalí celou složku hry do zipu na dané absolutní cestě */
export const backupGame = (game: string, targetPath: string) =>
  request<BackupGameResponse>('POST', `${gamePath(game)}/backup`, { targetPath })

/** Vyexportuje hru do Obsidian vaultu (aktuální exportní složka); vrací cestu ke složce hry */
export const exportGameToVault = (game: string) =>
  request<{ path: string }>('POST', `${gamePath(game)}/export`).then(r => r.path)

// ---------- hry ----------

export const listGames = () => request<GameMeta[]>('GET', '/api/games')
export const createGame = (name: string) => request<GameDetail>('POST', '/api/games', { name })
export const getGame = (game: string) => request<GameDetail>('GET', gamePath(game))
export const renameGame = (game: string, name: string) => request<GameMeta>('PATCH', gamePath(game), { name })
export const deleteGame = (game: string) => request<void>('DELETE', gamePath(game))

// ---------- setup (pozadí, aktuální vypravěč) ----------

export const saveSetup = (game: string, settings: GameSettings) => request<GameSetup>('PUT', `${gamePath(game)}/setup`, settings)

// ---------- postavy ----------

export const createCharacter = (game: string, input: CharacterInput) =>
  request<Character>('POST', `${gamePath(game)}/characters`, input)
export const updateCharacter = (game: string, characterId: string, input: CharacterInput) =>
  request<Character>('PUT', `${gamePath(game)}/characters/${encodeURIComponent(characterId)}`, input)
export const deleteCharacter = (game: string, characterId: string) =>
  request<void>('DELETE', `${gamePath(game)}/characters/${encodeURIComponent(characterId)}`)

// ---------- vypravěči ----------

export const createNarrator = (game: string, input: NarratorInput) =>
  request<Narrator>('POST', `${gamePath(game)}/narrators`, input)
export const updateNarrator = (game: string, narratorId: string, input: NarratorInput) =>
  request<Narrator>('PUT', `${gamePath(game)}/narrators/${encodeURIComponent(narratorId)}`, input)
export const deleteNarrator = (game: string, narratorId: string) =>
  request<void>('DELETE', `${gamePath(game)}/narrators/${encodeURIComponent(narratorId)}`)

// ---------- obrázky ----------

export async function uploadAsset(game: string, kind: AssetKind, file: Blob, filename: string, ownerName?: string): Promise<ImageRef> {
  const form = new FormData()
  form.append('kind', kind)
  if (ownerName) form.append('ownerName', ownerName)
  form.append('file', file, filename)
  const result = await request<AssetResponse>('POST', `${gamePath(game)}/assets`, form)
  bumpAssetVersion()
  return result.path
}

export async function assetFromUrl(game: string, kind: AssetKind, url: string, ownerName?: string): Promise<ImageRef> {
  const result = await request<AssetResponse>('POST', `${gamePath(game)}/assets/from-url`, { kind, url, ownerName })
  bumpAssetVersion()
  return result.path
}

/**
 * Uloží obrázek zadaný jako File, data: URL nebo http(s) URL do vaultu
 * a vrátí odkaz použitelný v GameSetup. `ownerName` = celé jméno postavy (portrait) / jméno vypravěče (narrator) / název scény (scene).
 */
export async function storeImage(game: string, kind: AssetKind, image: File | string, ownerName?: string): Promise<ImageRef> {
  if (image instanceof File) return uploadAsset(game, kind, image, image.name, ownerName)
  if (image.startsWith('data:') || image.startsWith('blob:')) {
    const blob = await (await fetch(image)).blob()
    const ext = blob.type.split('/')[1]?.replace('jpeg', 'jpg') || 'png'
    return uploadAsset(game, kind, blob, `obrazek.${ext}`, ownerName)
  }
  if (/^https?:/i.test(image)) return assetFromUrl(game, kind, image, ownerName)
  return image
}

// ---------- knihovna obrázků prózy (per kampaň) ----------

export const listProseImages = (game: string) => request<ProseImage[]>('GET', `${gamePath(game)}/prose-images`)

/** Nahradí obrázek v knihovně novým souborem; BE přepíše odkazy ve všech textech i pozadích. Vrátí nový odkaz. */
export async function replaceProseImage(game: string, imagePath: string, file: File): Promise<ImageRef> {
  const form = new FormData()
  form.append('file', file, file.name)
  const result = await request<AssetResponse>('PUT', `${gamePath(game)}/prose-images/${encodeURIComponent(assetIdFromPath(imagePath))}`, form)
  bumpAssetVersion()
  return result.path
}

/** Smaže obrázek z knihovny i všechny odkazy na něj v kampani; vrátí počet odstraněných odkazů */
export const deleteProseImage = (game: string, imagePath: string) =>
  request<ProseImageDeleteResponse>('DELETE', `${gamePath(game)}/prose-images/${encodeURIComponent(assetIdFromPath(imagePath))}`).then(r => r.removedReferences)

// ---------- knihovna zvuků prózy (per kampaň) ----------

export const listProseSounds = (game: string) => request<ProseSound[]>('GET', `${gamePath(game)}/prose-sounds`)

/** Nahraje zvuk do knihovny s danou kategorií; vrátí odkaz `assets/<id>.<ext>` */
export async function uploadProseSound(game: string, file: File, kind: SoundKind): Promise<string> {
  const form = new FormData()
  // Kategorie musí jít před souborem – BE čte multipart sekvenčně
  form.append('kind', kind)
  form.append('file', file, file.name)
  const result = await request<AssetResponse>('POST', `${gamePath(game)}/prose-sounds`, form)
  bumpAssetVersion()
  return result.path
}

/** Nahradí zvuk novým souborem (kategorie zůstane); BE přepíše odkazy ve všech textech. Vrátí nový odkaz. */
export async function replaceProseSound(game: string, soundPath: string, file: File): Promise<string> {
  const form = new FormData()
  form.append('file', file, file.name)
  const result = await request<AssetResponse>('PUT', `${gamePath(game)}/prose-sounds/${encodeURIComponent(assetIdFromPath(soundPath))}`, form)
  bumpAssetVersion()
  return result.path
}

/** Změní kategorii zvuku (v knihovně i ve všech ikonách v textech) */
export const setProseSoundKind = (game: string, soundPath: string, kind: SoundKind) =>
  request<void>('PATCH', `${gamePath(game)}/prose-sounds/${encodeURIComponent(assetIdFromPath(soundPath))}`, { kind })

/** Přejmenuje zvuk v knihovně – jen zobrazovaný název, uložený soubor se nemění */
export const renameProseSound = (game: string, soundPath: string, name: string) =>
  request<void>('PATCH', `${gamePath(game)}/prose-sounds/${encodeURIComponent(assetIdFromPath(soundPath))}`, { name })

/** Smaže zvuk z knihovny i všechny ikony s ním v kampani; vrátí počet odstraněných odkazů */
export const deleteProseSound = (game: string, soundPath: string) =>
  request<ProseSoundDeleteResponse>('DELETE', `${gamePath(game)}/prose-sounds/${encodeURIComponent(assetIdFromPath(soundPath))}`).then(r => r.removedReferences)

/** Id assetu z jeho veřejné cesty `assets/<id><ext>` */
function assetIdFromPath(imagePath: string): string {
  const file = imagePath.split('/').pop() ?? imagePath
  return file.replace(/\.[^.]+$/, '')
}

// Verze obrázků: soubor ve vaultu má po přepsání stejnou cestu, takže by prohlížeč
// zobrazoval starou verzi z cache. Po každém uploadu / načtení z vaultu verzi zvýšíme
// a přidáme ji do URL jako ?v=.
let assetVersion = Date.now()
const assetVersionListeners = new Set<() => void>()

export function bumpAssetVersion(): void {
  assetVersion = Date.now()
  assetVersionListeners.forEach(listener => listener())
}

/** React hook – aktuální verze obrázků; změna vyvolá překreslení komponenty. */
export function useAssetVersion(): number {
  return useSyncExternalStore(
    listener => {
      assetVersionListeners.add(listener)
      return () => assetVersionListeners.delete(listener)
    },
    () => assetVersion
  )
}

/** Převod odkazu na obrázek (cesta ve vaultu / vzdálená URL) na URL použitelnou v <img>. */
export function assetUrl(game: string, ref: ImageRef, version: number = assetVersion): string | null {
  if (!ref) return null
  if (isRemoteImage(ref)) return ref
  const encodedPath = ref.split('/').map(encodeURIComponent).join('/')
  return `${API_BASE}/vault/${encodeURIComponent(game)}/${encodedPath}?v=${version}${vaultQuery('&')}`
}

// ---------- scény ----------

export const listScenes = (game: string) => request<SceneMeta[]>('GET', `${gamePath(game)}/scenes`)
export const createScene = (game: string, input: SceneInput) => request<SceneMeta>('POST', `${gamePath(game)}/scenes`, input)
export const updateScene = (game: string, sceneId: string, input: SceneInput) =>
  request<SceneMeta>('PATCH', `${gamePath(game)}/scenes/${encodeURIComponent(sceneId)}`, input)
export const getSceneEntries = (game: string, sceneId: string) =>
  request<StoryEntry[]>('GET', `${gamePath(game)}/scenes/${encodeURIComponent(sceneId)}`)
export const saveSceneEntries = (game: string, sceneId: string, entries: StoryEntry[]) =>
  request<void>('PUT', `${gamePath(game)}/scenes/${encodeURIComponent(sceneId)}`, entries)
export const deleteScene = (game: string, sceneId: string) =>
  request<void>('DELETE', `${gamePath(game)}/scenes/${encodeURIComponent(sceneId)}`)

/** Próza (textový editor): dokument TipTap JSON, `doc: null` = zatím prázdná scéna */
export const getSceneProse = (game: string, sceneId: string) =>
  request<SceneProse>('GET', `${gamePath(game)}/scenes/${encodeURIComponent(sceneId)}/prose`)
export const saveSceneProse = (game: string, sceneId: string, doc: ProseDoc) =>
  request<void>('PUT', `${gamePath(game)}/scenes/${encodeURIComponent(sceneId)}/prose`, { doc } satisfies SceneProse)
/** AI v editoru prózy (pokračování / přepracování úseku) – vrátí markdown od modelu a aktualizovanou historii scény */
export const proseAi = (game: string, sceneId: string, body: ProseAiRequest) =>
  request<ProseAiResponse>('POST', `${gamePath(game)}/scenes/${encodeURIComponent(sceneId)}/prose/ai`, body)

/** Ruční korekce celé scény (🩹): bloky textu (próza / repliky) → opravené bloky ve stejném pořadí; nic se neukládá */
export const correctScene = (game: string, sceneId: string, blocks: SceneCorrectionRequest['blocks']) =>
  request<SceneCorrectionResponse>('POST', `${gamePath(game)}/scenes/${encodeURIComponent(sceneId)}/correction`, { blocks } satisfies SceneCorrectionRequest)

/** Import odehraného přepisu (`**Jméno**: text`) – BE ho rozdělí na záznamy podle mluvčích a připíše na konec scény */
export const importSceneTranscript = (game: string, sceneId: string, text: string, resolutions?: Record<string, string>) =>
  request<SceneImportResponse>('POST', `${gamePath(game)}/scenes/${encodeURIComponent(sceneId)}/import`, { text, resolutions } satisfies SceneImportRequest)

// ---------- AI vypravěč: návrh → přijmout / odmítnout ----------

/** Nechá aktuálního vypravěče navrhnout pokračování; nic se neukládá, návrh se zobrazí k přijetí/odmítnutí. `prompt` = jednorázový pokyn hráče */
export const generateAiSuggestion = (game: string, sceneId: string, prompt?: string) =>
  request<AiSuggestion>('POST', `${gamePath(game)}/scenes/${encodeURIComponent(sceneId)}/ai`, { prompt: prompt?.trim() || undefined } satisfies AiGenerateRequest)

/** Rozpracovaný (nepřijatý) návrh scény + nasbírané důvody odmítnutí */
export const getAiSuggestion = (game: string, sceneId: string) =>
  request<AiSuggestionState>('GET', `${gamePath(game)}/scenes/${encodeURIComponent(sceneId)}/ai/suggestion`)

/**
 * Přijme návrh – `entries` jsou (hráčem případně upravené) záznamy, které BE připíše na konec scény.
 * `partial` = přijetí jen části (hodnocení po replikách); zbylé repliky vrátí BE jako `suggestion`.
 */
export const acceptAiSuggestion = (game: string, sceneId: string, suggestionId: string, entries: StoryEntry[], partial = false) =>
  request<AiSuggestionAcceptResponse>(
    'POST',
    `${gamePath(game)}/scenes/${encodeURIComponent(sceneId)}/ai/suggestions/${encodeURIComponent(suggestionId)}/accept`,
    { entries, partial } satisfies AiSuggestionAcceptRequest,
  )

/** Odmítne návrh; neprázdný důvod dostane model při dalším pokusu */
export const rejectAiSuggestion = (game: string, sceneId: string, suggestionId: string, reason: string) =>
  request<AiSuggestionState>(
    'POST',
    `${gamePath(game)}/scenes/${encodeURIComponent(sceneId)}/ai/suggestions/${encodeURIComponent(suggestionId)}/reject`,
    { reason } satisfies AiSuggestionRejectRequest,
  )

/** Nechá AI shrnout děj scény (nic neukládá – výsledek se vloží do pole „Shrnutí“ v dialogu scény) */
export const summarizeScene = (game: string, sceneId: string) =>
  request<SceneSummaryResponse>('POST', `${gamePath(game)}/scenes/${encodeURIComponent(sceneId)}/summary`)

/** Nechá AI připravit prompt pro generátor obrázků (Midjourney) podle zadání a případně shrnutí scén; nic neukládá */
export const generateImagePrompt = (game: string, sceneId: string, body: ImagePromptRequest) =>
  request<ImagePromptResponse>('POST', `${gamePath(game)}/scenes/${encodeURIComponent(sceneId)}/image-prompt`, body)

/** Sekce o kostkách a pravidlech přesně tak, jak ji dostává AI (`prompts/rules-prompt.md` + pravidla hry) – pro textový export */
export const getRulesPrompt = (game: string) => request<RulesPromptResponse>('GET', `${gamePath(game)}/rules-prompt`)

// ---------- dějové nitě (threads) ----------

export const listThreads = (game: string) => request<StoryThread[]>('GET', `${gamePath(game)}/threads`)
export const createThread = (game: string, input: ThreadInput) => request<StoryThread>('POST', `${gamePath(game)}/threads`, input)
export const updateThread = (game: string, threadId: string, input: ThreadInput) =>
  request<StoryThread>('PUT', `${gamePath(game)}/threads/${encodeURIComponent(threadId)}`, input)
export const deleteThread = (game: string, threadId: string) =>
  request<void>('DELETE', `${gamePath(game)}/threads/${encodeURIComponent(threadId)}`)

// ---------- frakce (factions) ----------

export const listFactions = (game: string) => request<Faction[]>('GET', `${gamePath(game)}/factions`)
export const createFaction = (game: string, input: FactionInput) => request<Faction>('POST', `${gamePath(game)}/factions`, input)
export const updateFaction = (game: string, factionId: string, input: FactionInput) =>
  request<Faction>('PUT', `${gamePath(game)}/factions/${encodeURIComponent(factionId)}`, input)
export const deleteFaction = (game: string, factionId: string) =>
  request<void>('DELETE', `${gamePath(game)}/factions/${encodeURIComponent(factionId)}`)

// ---------- questy (quests) ----------

export const listQuests = (game: string) => request<Quest[]>('GET', `${gamePath(game)}/quests`)
export const createQuest = (game: string, input: QuestInput) => request<Quest>('POST', `${gamePath(game)}/quests`, input)
export const updateQuest = (game: string, questId: string, input: QuestInput) =>
  request<Quest>('PUT', `${gamePath(game)}/quests/${encodeURIComponent(questId)}`, input)
export const deleteQuest = (game: string, questId: string) =>
  request<void>('DELETE', `${gamePath(game)}/quests/${encodeURIComponent(questId)}`)

// ---------- lokace (locations) ----------

export const listLocations = (game: string) => request<StoryLocation[]>('GET', `${gamePath(game)}/locations`)
export const createLocation = (game: string, input: LocationInput) => request<StoryLocation>('POST', `${gamePath(game)}/locations`, input)
export const updateLocation = (game: string, locationId: string, input: LocationInput) =>
  request<StoryLocation>('PUT', `${gamePath(game)}/locations/${encodeURIComponent(locationId)}`, input)
export const deleteLocation = (game: string, locationId: string) =>
  request<void>('DELETE', `${gamePath(game)}/locations/${encodeURIComponent(locationId)}`)

// ---------- lore ----------

export const listLore = (game: string) => request<LoreEntry[]>('GET', `${gamePath(game)}/lore`)
export const createLore = (game: string, input: LoreInput) => request<LoreEntry>('POST', `${gamePath(game)}/lore`, input)
export const updateLore = (game: string, loreId: string, input: LoreInput) =>
  request<LoreEntry>('PUT', `${gamePath(game)}/lore/${encodeURIComponent(loreId)}`, input)
export const deleteLore = (game: string, loreId: string) =>
  request<void>('DELETE', `${gamePath(game)}/lore/${encodeURIComponent(loreId)}`)

// ---------- poznámkové listy ----------

export const listNotes = (game: string) => request<Note[]>('GET', `${gamePath(game)}/notes`)
export const createNote = (game: string, input: NoteInput) => request<Note>('POST', `${gamePath(game)}/notes`, input)
export const updateNote = (game: string, noteId: string, input: NoteInput) =>
  request<Note>('PUT', `${gamePath(game)}/notes/${encodeURIComponent(noteId)}`, input)
export const deleteNote = (game: string, noteId: string) =>
  request<void>('DELETE', `${gamePath(game)}/notes/${encodeURIComponent(noteId)}`)
/** Obsah listu – stejný dokument jako próza; `doc: null` = zatím prázdný */
export const getNoteDoc = (game: string, noteId: string) =>
  request<NoteDoc>('GET', `${gamePath(game)}/notes/${encodeURIComponent(noteId)}/doc`)
export const saveNoteDoc = (game: string, noteId: string, doc: ProseDoc) =>
  request<void>('PUT', `${gamePath(game)}/notes/${encodeURIComponent(noteId)}/doc`, { doc } satisfies NoteDoc)

// ---------- herní sezení (stopky) ----------

export const listSessions = (game: string) => request<GameSession[]>('GET', `${gamePath(game)}/sessions`)
export const createSession = (game: string, input: GameSessionInput) => request<GameSession>('POST', `${gamePath(game)}/sessions`, input)
export const updateSession = (game: string, sessionId: string, input: GameSessionInput) =>
  request<GameSession>('PUT', `${gamePath(game)}/sessions/${encodeURIComponent(sessionId)}`, input)
export const deleteSession = (game: string, sessionId: string) =>
  request<void>('DELETE', `${gamePath(game)}/sessions/${encodeURIComponent(sessionId)}`)
/** Rozepsané sezení hry (historie stopek, hodnocení, popis); `draft: null` = žádné */
export const getSessionDraft = (game: string) => request<SessionDraftResponse>('GET', `${gamePath(game)}/session-draft`)
/** `keepalive` = požadavek doběhne i při zavírání / obnovení stránky */
export const saveSessionDraft = (game: string, draft: SessionDraft | null, keepalive = false) =>
  request<void>('PUT', `${gamePath(game)}/session-draft`, { draft } satisfies SessionDraftResponse, { keepalive })

// ---------- moduly (docs/ARCHITECTURE_MODULES.md §4.2, §5.3, §8.5) ----------

const modulePath = (game: string, moduleId: string) => `${gamePath(game)}/modules/${encodeURIComponent(moduleId)}`
/** Zapnutí / vypnutí / nastavení modulu v kampani; vrací nový stav modulů kampaně (zapnutí zapne i `requires`) */
export const updateModuleState = (game: string, moduleId: string, update: ModuleStateUpdate) =>
  request<GameModulesState>('PUT', modulePath(game, moduleId), update)
export const getModuleDataInfo = (game: string, moduleId: string) => request<ModuleDataInfo>('GET', `${modulePath(game, moduleId)}/data`)
/** Smaže data, události a nastavení vypnutého modulu */
export const deleteModuleData = (game: string, moduleId: string) => request<void>('DELETE', `${modulePath(game, moduleId)}/data`)
/** Požadavek modulu na `/api/games/:game/modules/<id><path>` (datové API hostu i vlastní routy modulu) */
export const moduleRequest = <T,>(game: string, moduleId: string, method: string, path: string, body?: unknown) =>
  request<T>(method, `${modulePath(game, moduleId)}${path}`, body)

// ---------- změny ve vaultu ----------

/**
 * Přihlásí se k hlášení změn souborů hry (SSE). `onChange` dostane relativní cesty změněných souborů.
 * Vrací funkci pro odhlášení.
 */
export function subscribeVaultChanges(game: string, onChange: (paths: string[]) => void): () => void {
  const source = new EventSource(`${API_BASE}${gamePath(game)}/events${vaultQuery('?')}`)
  source.addEventListener('change', (event) => {
    try {
      const data = JSON.parse((event as MessageEvent<string>).data) as { paths?: string[] }
      onChange(data.paths ?? [])
    } catch {
      onChange([])
    }
  })
  return () => source.close()
}
