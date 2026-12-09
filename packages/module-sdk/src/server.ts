/** Serverová část kontraktu modulů (docs/ARCHITECTURE_MODULES.md §6, §7; AI generování: docs/ARCHITECTURE_AI_GENERATION.md) */
import type { AiSuggestion, ContextSection, ContextSource, GameDetail, GenerationRun, SceneMemoryItem, SceneMeta, StoryEntry } from '@solo-rpg/shared'
import type { FastifyBaseLogger, FastifyInstance } from 'fastify'
import type { ChatMessage, ChatResult } from './ai.js'
import type { ModuleManifest } from './index.js'
import type { GameEvent, StorageProvider } from './storage.js'

export { AiError, type ChatMessage, type ChatResult, type ChatUsage } from './ai.js'
export { ConflictError, NotFoundError, ValidationError, type AssetInput, type GameEvent, type GameEventInput, type StorageProvider } from './storage.js'
export { estimateTokens, transcriptCutoff } from './tokens.js'
export { formatTranscript, parseSpeakerLines, storyEntries, type ParseSpeakerLinesOptions } from './transcript.js'

/**
 * Hooky AI vypravěče (§6.3). Seznam musí odpovídat dokumentu – hlídá `scripts/check-module-boundaries.mjs`.
 */
export interface NarratorHooks {
  /**
   * Před generováním návrhu. Modul může přispět sekcemi do promptu, nebo generování zablokovat vyhozením
   * `ValidationError` („Nejdřív v režii zadej výsledek hodu.“). Null = modul se této scény neúčastní.
   */
  beforeGenerate?(turn: NarratorTurn): Promise<NarratorContribution | null>
  /** Návrh byl celý přijat (ne po částech) → např. modul zapíše, co se v příběhu odehrálo */
  onSuggestionAccepted?(event: { game: string; sceneId: string; suggestion: AiSuggestion; tag: unknown }): Promise<void>
  onSuggestionRejected?(event: { game: string; sceneId: string; suggestion: AiSuggestion; reason: string; tag: unknown }): Promise<void>
  /** Stav scény se zahazuje (smazání scény) */
  onSceneForgotten?(game: string, sceneId: string): Promise<void>
}

export interface NarratorTurn {
  game: string
  detail: GameDetail
  scene: SceneMeta
  entries: StoryEntry[]
  userPrompt: string
  rejectedReasons: string[]
  /** Rozpočty z konfigurace (`config.ai.contextTokens`, …) */
  budget: { contextTokens: number; transcriptTokens: number }
}

export interface NarratorContribution {
  sections: { slot: NarratorPromptSlot; markdown: string }[]
  /** Čitelný seznam toho, co modul do promptu vložil (jde do `AiSuggestion.contextIncluded` a do logu) */
  included?: string[]
  /** Libovolná data modulu připnutá k návrhu; vrátí se v `onSuggestionAccepted/Rejected` a FE je vidí v návrhu */
  tag?: unknown
}

/**
 * Místo v uživatelské zprávě promptu (pořadí viz `solo-rpg-be/src/ai/scenePrompt.ts`):
 * - `context`   – za popisem scény, před přepisem (dnešní „3b kontext kampaně“)
 * - `direction` – za důvody odmítnutí, před jednorázovým pokynem hráče (dnešní sekce „Režie“)
 */
export type NarratorPromptSlot = 'context' | 'direction'

export interface ServerModule {
  manifest: ModuleManifest
  /** Jednou při startu BE – modul si z kontextu postaví své služby */
  setup?(ctx: ModuleServerContext): void | Promise<void>
  /** Vlastní routy; `app` je zapouzdřená instance s prefixem `/api/games/:game/modules/<id>` */
  routes?(app: FastifyInstance, ctx: ModuleServerContext): void
  /** Hooky do pipeline AI vypravěče hraných scén (§6.3) */
  narrator?: NarratorHooks
  /** Sestavovač kontextu pro generátory – jen u modulů s `manifest.contextBuilder` */
  contextBuilder?: ContextBuilder
  lifecycle?: {
    onEnabled?(game: string): Promise<void>
    onDisabled?(game: string): Promise<void>
    /**
     * Po uložení změněného nastavení (i u vypnutého modulu). `previous` a `next` jsou zvalidované schématem
     * nastavení (`previous` případně výchozí); chyba se jen zaloguje, nastavení zůstane uložené.
     */
    onSettingsChanged?(game: string, previous: unknown, next: unknown): Promise<void>
    /**
     * Těsně před smazáním scény (i u vypnutého modulu) – data modulu u scény ještě existují, po smazání zmizí
     * s ní. Modul tu uklidí, co jádro samo nesmaže (vlastní soubory). Chyba se jen zaloguje, scéna se smaže.
     */
    onSceneDeleting?(game: string, sceneId: string): Promise<void>
  }
}

export const defineServerModule = (module: ServerModule) => module

/** Co modul od hostu dostane (§6.2) */
export interface ModuleServerContext {
  moduleId: string
  log: FastifyBaseLogger
  /** Celé úložiště kampaně – čtení i zápis všeho, co umí jádro (postavy, scény, repliky, nitě, questy, …) */
  storage: StorageProvider
  /** Vlastní data modulu (§5.3) */
  data: ModuleDataStore
  /** Nastavení modulu v kampani (zvalidované, s výchozími hodnotami) */
  settings<S>(game: string): Promise<S>
  /** Je modul v kampani zapnutý? (routy to hlídá host sám; hodí se uvnitř služeb) */
  enabled(game: string): Promise<boolean>
  events: {
    /** `kind` bez prefixu – host doplní `module.<id>.` */
    append(game: string, event: { sceneId?: string; kind: string; payload: unknown }): Promise<void>
    /** `kinds` bez prefixu; vrácené události mají `kind` také bez něj */
    list(game: string, query: { kinds: string[]; sceneId?: string; limit?: number }): Promise<GameEvent[]>
  }
  ai: ModuleAi
  /** Soubory modulu v kampani mimo knihovny obrázků a zvuků */
  files: ModuleFiles
  /** Běh generování se stopou (docs/ARCHITECTURE_AI_GENERATION.md §4.2) */
  generation: ModuleGeneration
  /** Skrytá paměť scény – „co ví jen vypravěč“ (docs/ARCHITECTURE_AI_GENERATION.md §7) */
  memory: ModuleSceneMemory
  /** `DATA_DIR/modules/<id>/` – uživatelské soubory modulu mimo kampaň */
  dataDir: string
  newId(prefix: string): string
}

/**
 * Vlastní data modulu (§5.3). `key` musí být deklarovaný v `manifest.data`; čtení projde migracemi a Zod schématem
 * ze specifikace – data, která neprojdou, se berou jako neexistující (a zalogují se).
 */
export interface ModuleDataStore {
  get<T>(game: string, key: string, entityId?: string): Promise<T | null>
  set<T>(game: string, key: string, value: T, entityId?: string): Promise<void>
  delete(game: string, key: string, entityId?: string): Promise<void>
  /** Položky kolekce (`key` = název kolekce) */
  list<T>(game: string, collection: string, entityId?: string): Promise<{ id: string; data: T }[]>
  /** Hodnota klíče u všech entit, které ji mají (D&D: listy všech postav) */
  byEntity<T>(game: string, key: string): Promise<Record<string, T>>
}

export interface ModuleAiOptions {
  maxTokens?: number
  temperature?: number
  /** Název scény do historie AI požadavků */
  scene?: string
}

/** AI pro moduly (§7); `usage` = klíč použití z `manifest.aiUsages` */
export interface ModuleAi {
  /** Zavolá AI přiřazenou použití `usage` modulu; chybí‑li klíč providera → AiError 503 se stejnou hláškou jako jádro */
  chat(game: string, usage: string, messages: ChatMessage[], options?: ModuleAiOptions): Promise<string>
  /** Varianta s převodem odpovědi – když `process` vyhodí, odpověď se uloží do historie jako nepoužitelná (jako `chatCompletionWith`) */
  chatWith<T>(game: string, usage: string, messages: ChatMessage[], process: (result: ChatResult) => T | Promise<T>, options?: ModuleAiOptions): Promise<T>
  /**
   * Namluví text hlasovou AI přiřazenou hlasovému použití `usage` (`kind: 'speech'`) jejím hlasem. `options.ai` =
   * id konkrétní hlasové AI kampaně (např. hlas zvolený u postavy); neexistující nebo jiná než hlasová AI → použije se
   * přiřazení použití. Kampaň bez hlasové AI → AiError 503; chybí‑li klíč providera → AiError 503 jako u textu.
   */
  speech(game: string, usage: string, text: string, options?: { scene?: string; ai?: string }): Promise<ModuleSpeech>
  /** Hlasové AI kampaně s vybraným hlasem (pro výběr hlasu v UI modulu), v pořadí nastavení AI */
  speechAis(game: string): Promise<ModuleSpeechAiInfo[]>
}

/** Hlasová AI kampaně (`ModuleAi.speechAis`) */
export interface ModuleSpeechAiInfo {
  id: string
  name: string
  /** Jméno hlasu u providera */
  voice: string
}

/** Výsledek `ModuleAi.speech` */
export interface ModuleSpeech {
  audio: Buffer
  /** MIME typ zvuku (`audio/mpeg`) */
  contentType: string
}

/**
 * Soubory modulu v kampani (zvuky, obrázky) – leží u ostatních souborů kampaně, ale nejsou v knihovně obrázků ani
 * zvuků. Vrácený odkaz (`assets/<id><ext>`) jde na FE zobrazit přes `useAssetUrl`. Smažou se se smazáním kampaně
 * a při „Smazat data modulu“; jinak je maže modul sám.
 */
export interface ModuleFiles {
  save(game: string, file: { filename: string; mimeType: string; data: Buffer }): Promise<string>
  /** Smaže soubor tohoto modulu; cizí nebo neexistující odkaz nic neudělá */
  delete(game: string, ref: string): Promise<void>
}

// ---------- AI generování (docs/ARCHITECTURE_AI_GENERATION.md) ----------

/** Sestavovač kontextu (§5.1): dodává jen souvislosti mimo aktuální scénu */
export interface ContextBuilder {
  build(request: ContextRequest): Promise<BuiltContext>
}

export interface ContextRequest {
  game: string
  detail: GameDetail
  scene: SceneMeta
  /** Kdo o kontext žádá – builder může podle generátoru volit, co pošle */
  consumer: { moduleId: string; generatorId: string }
  /** Strop velikosti v tokenech (`estimateTokens`); dodržet ho je odpovědnost builderu */
  budgetTokens: number
}

export interface BuiltContext {
  sections: ContextSection[]
  /** Čitelný seznam toho, z čeho kontext vznikl – do stopy a do UI */
  sources: ContextSource[]
  /** Na co hráče upozornit („3 související scény nemají shrnutí“) */
  warnings?: string[]
}

/** Běh generování (§4.2) – jeden běh = jedno volání AI */
export interface ModuleGeneration {
  run<T>(request: GenerationRequest<T>): Promise<GenerationResult<T>>
  /** Dřívější běh tohoto modulu (celý, i tajný); null = neexistuje / už smazán ořezem */
  getRun(game: string, runId: string): Promise<GenerationRun | null>
}

export interface GenerationRequest<T> {
  game: string
  sceneId: string
  /** `GeneratorSpec.id` tohoto modulu */
  generatorId: string
  /** Vstup hráče z dialogu (JSON) – uloží se do záznamu běhu */
  input: unknown
  /** Sestaví zprávy pro AI z materiálu, který připravilo jádro; neprázdné bloky `*Markdown` musí ve zprávách být */
  buildMessages(material: GenerationMaterial): ChatMessage[] | Promise<ChatMessage[]>
  /** Převod odpovědi na výstup (JSON‑serializovatelný). Vyhodí‑li, běh je `rejected` a odpověď zůstane ve stopě */
  parse(result: ChatResult): T | Promise<T>
  /** Běh navazuje na jiný běh tohoto modulu v téže kampani */
  parentRunId?: string
  /** Běh obsahuje informace, které hráč nemá vidět (§6.3) */
  secret?: boolean
  options?: {
    /** Jiné použití AI než `GeneratorSpec.aiUsage` (druhé volání téhož generátoru – např. prompt obrázku) */
    aiUsage?: string
    maxTokens?: number
    temperature?: number
    /** false = builder se nevolá a kontext je prázdný */
    context?: boolean
    /** false = skrytá paměť se nepřikládá (úloha nesmí znát tajemství) */
    memory?: boolean
    /** Strop velikosti kontextu; výchozí `config.ai.contextTokens` */
    contextBudgetTokens?: number
  }
}

export interface GenerationMaterial {
  detail: GameDetail
  scene: SceneMeta
  /** Výstup účinného builderu; bez builderu prázdné sekce a `builderId: null` */
  context: BuiltContext & { builderId: string | null }
  /** Položky skryté paměti scény (od nejstarší) */
  memory: SceneMemoryItem[]
  /** Hotové markdown bloky k vložení do promptu; prázdný řetězec = není co vložit */
  briefMarkdown: string
  sceneBriefMarkdown: string
  contextMarkdown: string
  memoryMarkdown: string
}

export interface GenerationResult<T> {
  runId: string
  output: T
}

/** Skrytá paměť scény (§7.3) */
export interface ModuleSceneMemory {
  add(game: string, sceneId: string, item: { generatorId: string; title: string; markdown: string; data?: unknown; runId?: string }): Promise<SceneMemoryItem>
  /** Všechny položky scény včetně obsahu (od nejstarší) */
  list(game: string, sceneId: string): Promise<SceneMemoryItem[]>
  /** Smaže položku – jen položky zapsané tímto modulem */
  remove(game: string, itemId: string): Promise<void>
}
