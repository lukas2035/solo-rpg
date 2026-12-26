/** Klientská část kontraktu modulů (docs/ARCHITECTURE_MODULES.md §8) */
import type {
  EntityKind,
  GameSetup,
  GraphSnapshot,
  GraphWriteResult,
  ImageRef,
  ProseDoc,
  SceneMeta,
  StoryEntry,
  StoryLocation,
} from '@solo-rpg/shared'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react'
import type { ModuleManifest } from './index.js'
import type { FloatingBox } from './ui/FloatingWindow.js'

/**
 * Sloty = pojmenovaná místa v UI jádra (§8.3, §8.7). Uzavřený seznam; každé jméno musí být v katalogu
 * v docs/ARCHITECTURE_MODULES.md §8.3 – hlídá `scripts/check-module-boundaries.mjs`.
 */
export type SlotId =
  /** `CharacterBar` – pás tlačítek kampaně; rychlá akce modulu. Props: žádné */
  | 'campaign.toolbar'
  /** `InputArea` – horní řádek u psaní hrané scény, vlevo; akce nad aktuální scénou. Props: `{ sceneId }` */
  | 'scene.inputToolbar'
  /** `InputArea` – horní řádek u psaní hrané scény, vpravo; přepínače a ikonky. Props: `{ sceneId }` */
  | 'scene.inputOptions'
  /** `StoryEditor` – nad vstupem hrané scény; panel ukotvený ke scéně. Props: `{ sceneId }` */
  | 'scene.dock'
  /** `StoryPanel` – akce u jedné repliky hrané scény (vidět po rozkliknutí repliky). Props: `{ sceneId, entryId }` */
  | 'scene.entryActions'
  /** `StoryPanel` – malé značky u repliky hrané scény, vidět pořád (vpravo nahoře). Props: `{ sceneId, entryId }` */
  | 'scene.entryBadges'
  /** `ProseEditor` – lišta editoru prózy scény, vpravo před stavem uložení; akce nad prózou. Props: `{ sceneId }` */
  | 'scene.proseToolbar'
  /** `StoryEditor` – pod stránkou prózy scény; panel ukotvený ke scéně. Props: `{ sceneId }` */
  | 'scene.proseDock'
  /** `ProseEditor` – konec stránky prózy scény, hned pod textem (roluje s ním); obsah navazující na text. Props: `{ sceneId }` */
  | 'scene.proseEnd'
  /** `ProseEditor` – malé značky u textového bloku prózy s id, vpravo v okraji stránky. Props: `{ sceneId, blockId }` */
  | 'scene.proseBlockBadges'
  /** `SceneModal` – formulář scény; pole modulu u scény. Props: `{ sceneId | null }` + `form` */
  | 'scene.form'
  /** Formuláře entit (dnes `CharacterModal`); rozšíření parametrů entity. Props: `{ kind, entityId | null }` + `form` */
  | 'entity.form'

/**
 * Formulář jádra, do kterého slot přispívá (§8.3). Sekce modulu si drží rozpracovanou hodnotu sama a uloží ji
 * ve funkci předané `onSubmit` – jádro ji zavolá s id entity, až entitu úspěšně uloží. Vrací odhlášení.
 */
export interface ModuleForm {
  onSubmit(fn: (entityId: string) => Promise<void>): () => void
}

interface SlotPropsBySlot {
  'campaign.toolbar': Record<never, never>
  'scene.inputToolbar': { sceneId: string }
  'scene.inputOptions': { sceneId: string }
  'scene.dock': { sceneId: string }
  /** `entryId` = id repliky (`StoryEntry.id`); změny pozadí slot nemají */
  'scene.entryActions': { sceneId: string; entryId: string }
  /** Jako `scene.entryActions`; klik na značku repliku nerozklikne */
  'scene.entryBadges': { sceneId: string; entryId: string }
  'scene.proseToolbar': { sceneId: string }
  'scene.proseDock': { sceneId: string }
  'scene.proseEnd': { sceneId: string }
  /** `blockId` = id textového bloku prózy (`useProseBlockIds`, `proseTextBlocks`); jen u bloků s textem */
  'scene.proseBlockBadges': { sceneId: string; blockId: string }
  /** `sceneId` je null u nové scény (id dostane až v `form.onSubmit`) */
  'scene.form': { sceneId: string | null; form: ModuleForm }
  /** `kind` = druh entity formuláře (modul si vybere, ke kterým se přidá); `entityId` je null u nové entity */
  'entity.form': { kind: EntityKind; entityId: string | null; form: ModuleForm }
}
/** Props komponenty ve slotu – mapovaný typ hlídá, že každý `SlotId` má své props */
export type SlotProps = { [S in SlotId]: SlotPropsBySlot[S] }

/** Panel modulu – záložka v levém okně modulů, jde odtrhnout do vlastního okna (§8.4) */
export interface ModulePanel {
  id: string
  title: string
  icon: string
  component: ComponentType
  /** Výchozí poloha a velikost odtrženého okna */
  detachedBox?: FloatingBox
}

export interface ModuleSettingsProps {
  value: unknown
  onChange(value: unknown): void
}

export interface ClientModule {
  manifest: ModuleManifest
  /**
   * Volitelný obal držící stav modulu sdílený jeho sloty a panely. Host ho připojí jednou, dokud je modul zapnutý;
   * po vypnutí se odpojí a stav zmizí.
   */
  Provider?: ComponentType<{ children: ReactNode }>
  /** Příspěvky do slotů (§8.3) */
  slots?: { [S in SlotId]?: ComponentType<SlotProps[S]> }
  /** Panely modulu (§8.4) */
  panels?: ModulePanel[]
  /** Formulář nastavení modulu v dialogu „Moduly“ (bez něj modul nastavení nemá) */
  Settings?: ComponentType<ModuleSettingsProps>
  /**
   * Dialogy generátorů (docs/ARCHITECTURE_AI_GENERATION.md §8.1); klíč = `GeneratorSpec.id` z manifestu.
   * Otevírá je spouštěč ✨ jádra; dialog si modul vykreslí sám (typicky přes `NestedDialog`).
   */
  generators?: Record<string, ComponentType<GeneratorDialogProps>>
}

export interface GeneratorDialogProps {
  /** Scéna, ve které hráč generátor spustil (při přepnutí scény host dialog zavře) */
  sceneId: string
  close(): void
}

/** Obsah vkládaný do aktuální scény (docs/ARCHITECTURE_AI_GENERATION.md §8.2) */
export type SceneInsert =
  /** Souvislý text: v hrané scéně jedna replika vypravěče, v próze text do dokumentu */
  | { markdown: string }
  /** Repliky s mluvčími (jen hraná scéna); `character` = celé jméno postavy scény, null = vypravěč */
  | { entries: { character: string | null; text: string }[] }

/** Výsledek `insertIntoScene` */
export interface SceneInsertResult {
  /** Id vložených replik hrané scény v pořadí vložení (prázdné repliky se vynechají); v próze prázdné */
  entryIds: string[]
  /** Id vložených textových bloků prózy v pořadí (jen když id některý modul chce, viz `useProseBlockIds`); jinak prázdné */
  blockIds: string[]
}

export interface SceneInsertOptions {
  /**
   * Kam v próze text vložit: `cursor` (výchozí) = na pozici kurzoru, bez kurzoru na konec; `end` = vždy na konec
   * dokumentu – kurzor zůstane, kde je, a stránka se posune na začátek nového textu. V hrané scéně vždy na konec.
   */
  at?: 'cursor' | 'end'
  /**
   * Vložené repliky neposílat AI (`StoryEntry.noAi`) – pomůcka pro hráče, která není součástí děje (tabulka možností).
   * Jen hraná scéna; v próze se neuplatní. Hráč to u repliky může přepnout.
   */
  noAi?: boolean
}

export const defineClientModule = (module: ClientModule) => module

// ---------------------------------------------------------------------------------------------------------------
// Stav a akce kampaně (§8.1)

export interface CampaignSnapshot {
  gameName: string
  /** Postavy, vypravěč kampaně, nastavení, modules */
  setup: GameSetup
  scenes: SceneMeta[]
  locations: StoryLocation[]
  currentScene: SceneMeta | null
  /** Repliky aktuální hrané scény */
  currentEntries: StoryEntry[]
  /**
   * Uložený dokument prózy aktuální scény (null = hraná scéna, próza bez textu nebo se ještě načítá). Mění se po
   * uložení (editor ukládá s krátkým zpožděním); textové bloky s id vrátí `proseTextBlocks` z `@solo-rpg/shared`.
   */
  currentProse: ProseDoc | null
  /** Graf entit kampaně bez textů tajemství (docs/ARCHITECTURE_ENTITY_GRAPH.md) */
  graph: GraphSnapshot
  /** Dějová linka aktuální scény; null = žádná scéna nebo scéna bez linky */
  currentStorylineId: string | null
}

export interface CampaignActions {
  /** Znovu načte kampaň z BE (po zápisu modulu do dat jádra) */
  reload(): Promise<void>
  /** Hláška v pruhu stavu editoru */
  notify(message: string, kind?: 'info' | 'error'): void
  /**
   * Vloží text od AI do aktuální scény jako přijatý hráčem (docs/ARCHITECTURE_AI_GENERATION.md §8.2): hraná scéna
   * = repliky na konec scény, próza = text na pozici kurzoru (bez kurzoru na konec), nebo podle `options.at`.
   * Nejde‑li to (neznámá postava, repliky v próze), promise se zamítne s hláškou pro hráče.
   */
  insertIntoScene(content: SceneInsert, options?: SceneInsertOptions): Promise<SceneInsertResult>
  /**
   * Nahradí text repliky aktuální hrané scény textem od AI (docs/ARCHITECTURE_AI_GENERATION.md §8.2) – stejně, jako
   * kdyby ho hráč upravil; replika dostane příznak AI. Není‑li replika v aktuální hrané scéně, promise se zamítne.
   */
  updateSceneEntry(entryId: string, change: { text: string }): Promise<void>
  /**
   * Uloží rozpracované změny prózy aktuální scény hned (editor jinak ukládá se zpožděním) – např. před požadavkem
   * na BE, který čte dokument z úložiště. Mimo prózu nic neudělá.
   */
  saveProse(): Promise<void>
  /**
   * Odstraní z dokumentu prózy aktuální scény id textových bloků (`useProseBlockIds`) a dokument uloží. Modul má
   * nejdřív přestat id vyžadovat, jinak je editor při další úpravě rozdá znovu. Mimo prózu nic neudělá.
   */
  clearProseBlockIds(): Promise<void>
  /**
   * Odřízne konec prózy aktuální scény: odstraní textový blok s id (`useProseBlockIds`, `SceneInsertResult.blockIds`)
   * a vše za ním – i to, co tam dopsal hráč – a dokument uloží. Hráč to vrátí jedním Ctrl+Z. Není‑li blok v dokumentu
   * (nebo scéna není próza), vrátí `false` a nic nezmění.
   */
  truncateProse(fromBlockId: string): Promise<boolean>
  /** Znovu načte graf entit a scény (po zápisu modulu do grafu přes jeho server); ohlásí `graph.changed` */
  refreshGraph(): Promise<void>
  /**
   * Vrátí jednu změnu grafu, resp. všechny změny jednoho běhu generování, přes historii grafu jádra
   * (docs/ARCHITECTURE_ENTITY_GRAPH.md §6.5) – jako hráč tlačítkem v historii. Pak graf znovu načte.
   */
  revertGraphChange(changeId: number): Promise<GraphWriteResult>
  revertGraphRun(runId: string): Promise<GraphWriteResult>
  /**
   * Otevře dialog jádra „Ukončit scénu“ pro aktuální scénu (jako 🏁 v pásu scény, i když ho kampaň skrývá): AI napíše
   * shrnutí a hráč ho uloží. Rozpracovanou prózu napřed uloží, ať shrnutí vychází z posledního textu.
   */
  openSceneEnd(): Promise<void>
  /** Otevře prohlížeč stopy běhu generování (§8.3) */
  showGenerationRun(runId: string): void
  /** Otevře okno modulů na panelu tohoto modulu (nebo vynese odtržený panel do popředí) */
  openPanel(panelId: string): void
  closePanel(panelId: string): void
}

/** Události editoru (§8.4) */
export interface CampaignEvents {
  /** Přepnutí scény (null = žádná scéna) */
  'scene.changed': { sceneId: string | null }
  /** Uložen formulář scény (po uložení dat modulů z `form.onSubmit`) */
  'scene.saved': { sceneId: string }
  /** Kampaň se znovu načetla z BE */
  'campaign.reloaded': Record<string, never>
  /** Graf entit se změnil – po změně provedené klientem nebo po novém načtení (`graph` ve snímku je už nový) */
  'graph.changed': Record<string, never>
  /**
   * Do hrané scény přibyly repliky nebo se změnil jejich text – ohlásí se až po uložení. `by`: kdo text napsal
   * (`player` = hráč psaním nebo úpravou, `ai` = generátor modulu nebo korektor, `import` = import
   * přepisu). Změny pozadí se nehlásí.
   */
  'scene.entriesWritten': { sceneId: string; entryIds: string[]; change: 'added' | 'edited'; by: 'player' | 'ai' | 'import' }
}
export type CampaignEventName = keyof CampaignEvents

/** Stav repliky nebo bloku prózy v režimu výběru: vybraná / jde vybrat / vybrat nejde (ztlumená) */
export type PickState = 'selected' | 'selectable' | 'disabled'
export type EntryPickState = PickState

/**
 * Režim výběru replik hrané scény (`useEntryPicker`, §8.4): dokud je zapnutý, klik na repliku příběhu ji neotevře
 * k editaci, ale zavolá `onPick`; jádro repliky orámuje podle `state`. Změny pozadí se nevybírají.
 */
export interface EntryPicker {
  state(entryId: string): EntryPickState
  /** Klik na repliku ve stavu `selected` nebo `selectable` */
  onPick(entryId: string): void
  /** Tooltip repliky, která vybrat nejde */
  disabledHint?: string
}

/**
 * Režim výběru textových bloků prózy (`useProseBlockPicker`, §8.4): dokud je zapnutý, text prózy nejde upravovat
 * a klik na blok s id zavolá `onPick`; jádro bloky orámuje podle `state`. Bloky bez id (tabulky…) se nevybírají.
 */
export interface ProseBlockPicker {
  state(blockId: string): PickState
  /** Klik na blok ve stavu `selected` nebo `selectable` */
  onPick(blockId: string): void
  /** Tooltip bloku, který vybrat nejde */
  disabledHint?: string
}

/** Akce pro odeslání prázdného políčka hrané scény (`useEmptySubmitAction`); chybu (i zamítnutou promise) ohlásí jádro */
export type EmptySubmitAction = (request: { sceneId: string }) => void | Promise<void>

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

// ---------------------------------------------------------------------------------------------------------------
// Rozhraní hostu – implementuje ho jádro (`solo-rpg-fe/src/moduleHost`); moduly používají jen hooky níže

export interface ModuleHostBridge {
  gameName: string
  actions: Omit<CampaignActions, 'openPanel' | 'closePanel'>
  openPanel(moduleId: string, panelId: string): void
  closePanel(moduleId: string, panelId: string): void
  saveSettings(moduleId: string, settings: unknown): Promise<void>
  /** Požadavek na `/api/games/:game/modules/<moduleId><path>`; vyhodí chybu s hláškou BE */
  request<T>(moduleId: string, method: HttpMethod, path: string, body?: unknown): Promise<T>
  /** URL obrázku kampaně (cesta ve vaultu / vzdálená URL) použitelná v `<img>`; null = bez obrázku */
  assetUrl(ref: ImageRef): string | null
  subscribe<E extends CampaignEventName>(name: E, handler: (payload: CampaignEvents[E]) => void): () => void
  /** Registrace akce prázdného Enteru; jádro použije akci prvního zapnutého modulu v pořadí registrace modulů */
  addEmptySubmitAction(moduleId: string, action: EmptySubmitAction): () => void
  /** Zapne (null = vypne) režim výběru replik modulu; zapnutý může být jen jeden – poslední vyhrává */
  setEntryPicker(moduleId: string, picker: EntryPicker | null): void
  /** Zvýrazní repliku hrané scény za modul (null = nic); každý modul má nejvýš jednu */
  setEntryHighlight(moduleId: string, entryId: string | null): void
  /** Modul vyžaduje (nebo už ne) id textových bloků v próze aktuální scény; editor je rozdává, dokud je chce aspoň jeden */
  setProseBlockIds(moduleId: string, on: boolean): void
  /** Zapne (null = vypne) režim výběru bloků prózy modulu; zapnutý může být jen jeden – poslední vyhrává */
  setProseBlockPicker(moduleId: string, picker: ProseBlockPicker | null): void
  /** Zvýrazní blok prózy za modul (null = nic); každý modul má nejvýš jeden */
  setProseBlockHighlight(moduleId: string, blockId: string | null): void
}

export interface ModuleScope {
  id: string
  /** Nastavení modulu v kampani (prošlé schématem, jinak `defaults`) */
  settings: unknown
}

export const CampaignSnapshotContext = createContext<CampaignSnapshot | null>(null)
export const ModuleHostBridgeContext = createContext<ModuleHostBridge | null>(null)
export const ModuleScopeContext = createContext<ModuleScope | null>(null)

function useRequired<T>(value: T | null, what: string): T {
  if (value === null) throw new Error(`${what} je dostupné jen v komponentě modulu vykreslené hostem modulů.`)
  return value
}
const useBridge = () => useRequired(useContext(ModuleHostBridgeContext), 'Rozhraní hostu modulů')
const useScope = () => useRequired(useContext(ModuleScopeContext), 'Kontext modulu')

/** Drží poslední verzi funkce, aby odběr nemusel při každém renderu znovu vznikat */
function useLatest<T>(value: T) {
  const ref = useRef(value)
  useEffect(() => { ref.current = value })
  return ref
}

// ---------------------------------------------------------------------------------------------------------------
// Hooky pro komponenty modulu (§8.2)

export function useCampaign(): CampaignSnapshot {
  return useRequired(useContext(CampaignSnapshotContext), 'Stav kampaně')
}

/** URL obrázku kampaně (např. portrét postavy `character.image`) pro `<img>`; null = bez obrázku */
export function useAssetUrl(ref: ImageRef): string | null {
  return useBridge().assetUrl(ref)
}

/** Převod odkazů na soubory kampaně na URL mimo vykreslování (např. při přehrávání víc nahrávek za sebou) */
export function useAssetUrlResolver(): (ref: ImageRef) => string | null {
  const bridge = useBridge()
  return useCallback((ref: ImageRef) => bridge.assetUrl(ref), [bridge])
}

export function useCampaignActions(): CampaignActions {
  const bridge = useBridge()
  const { id } = useScope()
  return useMemo(
    () => ({
      ...bridge.actions,
      openPanel: (panelId: string) => bridge.openPanel(id, panelId),
      closePanel: (panelId: string) => bridge.closePanel(id, panelId),
    }),
    [bridge, id],
  )
}

export interface ModuleApi {
  /** `path` je relativní k `/api/games/:game/modules/<id>` (např. `/scenes/scn_123`) */
  request<T>(method: HttpMethod, path: string, body?: unknown): Promise<T>
}

export interface ModuleHandle<S> {
  id: string
  settings: S
  saveSettings(next: S): Promise<void>
  api: ModuleApi
}

export function useModule<S = unknown>(): ModuleHandle<S> {
  const bridge = useBridge()
  const { id, settings } = useScope()
  return useMemo(
    () => ({
      id,
      settings: settings as S,
      saveSettings: (next: S) => bridge.saveSettings(id, next),
      api: {
        request: async <T,>(method: HttpMethod, path: string, body?: unknown) => {
          const result = await bridge.request<T>(id, method, path, body)
          if (method !== 'GET') notifyDataChange(bridge, id, path)
          return result
        },
      },
    }),
    [bridge, id, settings],
  )
}

// Zápis dat modulu jedním místem (formulář, `api.request`) obnoví ostatní `useModuleData` se stejnou cestou
type DataListener = (path: string, source: object | undefined) => void
const dataListeners = new WeakMap<ModuleHostBridge, Map<string, Set<DataListener>>>()

function dataListenersOf(bridge: ModuleHostBridge, moduleId: string): Set<DataListener> {
  let byModule = dataListeners.get(bridge)
  if (!byModule) dataListeners.set(bridge, byModule = new Map())
  let listeners = byModule.get(moduleId)
  if (!listeners) byModule.set(moduleId, listeners = new Set())
  return listeners
}

/** Jednotný tvar cesty k datům (`/data/…` + seřazený query), jiné cesty → null */
function normalizeDataPath(path: string): string | null {
  const url = new URL(path, 'http://module.local')
  if (!url.pathname.startsWith('/data/')) return null
  url.searchParams.sort()
  return `${decodeURIComponent(url.pathname)}?${url.searchParams.toString()}`
}

function notifyDataChange(bridge: ModuleHostBridge, moduleId: string, path: string, source?: object) {
  const normalized = normalizeDataPath(path)
  if (normalized === null) return
  for (const listener of dataListenersOf(bridge, moduleId)) listener(normalized, source)
}

/** Cesta obecného datového API (§5.3); klíč `kolekce/položka` míří na položku kolekce */
function dataPath(key: string, entityId?: string): string {
  const slash = key.indexOf('/')
  const path = slash < 0
    ? `/data/${encodeURIComponent(key)}`
    : `/data/${encodeURIComponent(key.slice(0, slash))}/items/${encodeURIComponent(key.slice(slash + 1))}`
  return entityId ? `${path}?entity=${encodeURIComponent(entityId)}` : path
}

export interface ModuleDataHandle<T> {
  value: T | null
  loading: boolean
  /** Chyba posledního načtení (null = v pořádku) */
  error: string | null
  save(value: T): Promise<void>
  remove(): Promise<void>
  reload(): Promise<void>
}

/**
 * Hodnota dat modulu (§5.3) – klíč z `manifest.data`, u kolekce `kolekce/položka`. Načte se při připojení,
 * při změně klíče/entity, po `campaign.reloaded` a po zápisu téže cesty jinde v modulu (`save`/`remove`
 * jiné instance, `api.request` jinou metodou než GET).
 */
export function useModuleData<T>(key: string, entityId?: string): ModuleDataHandle<T> {
  const bridge = useBridge()
  const { id } = useScope()
  const path = dataPath(key, entityId)
  const [state, setState] = useState<{ path: string; value: T | null; loading: boolean; error: string | null }>({
    path, value: null, loading: true, error: null,
  })
  const generation = useRef(0)
  const self = useRef({})

  const reload = useCallback(async () => {
    const mine = ++generation.current
    setState(prev => ({ path, value: prev.path === path ? prev.value : null, loading: true, error: null }))
    try {
      const value = await bridge.request<T | null>(id, 'GET', path)
      if (generation.current === mine) setState({ path, value, loading: false, error: null })
    } catch (err) {
      if (generation.current === mine) {
        setState({ path, value: null, loading: false, error: err instanceof Error ? err.message : String(err) })
      }
    }
  }, [bridge, id, path])

  useEffect(() => { void reload() }, [reload])
  useEffect(() => bridge.subscribe('campaign.reloaded', () => { void reload() }), [bridge, reload])
  useEffect(() => {
    const normalized = normalizeDataPath(path)
    const listener: DataListener = (changed, source) => {
      if (changed === normalized && source !== self.current) void reload()
    }
    const listeners = dataListenersOf(bridge, id)
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }, [bridge, id, path, reload])

  const save = useCallback(async (value: T) => {
    const saved = await bridge.request<T>(id, 'PUT', path, value)
    generation.current++
    setState({ path, value: saved, loading: false, error: null })
    notifyDataChange(bridge, id, path, self.current)
  }, [bridge, id, path])

  const remove = useCallback(async () => {
    await bridge.request<void>(id, 'DELETE', path)
    generation.current++
    setState({ path, value: null, loading: false, error: null })
    notifyDataChange(bridge, id, path, self.current)
  }, [bridge, id, path])

  const current = state.path === path ? state : { value: null, loading: true, error: null }
  return { value: current.value, loading: current.loading, error: current.error, save, remove, reload }
}

/** Odběr události editoru (§8.4) */
export function useCampaignEvent<E extends CampaignEventName>(name: E, handler: (payload: CampaignEvents[E]) => void): void {
  const bridge = useBridge()
  const latest = useLatest(handler)
  useEffect(() => bridge.subscribe(name, payload => latest.current(payload)), [bridge, name, latest])
}

/**
 * Akce pro odeslání prázdného políčka hrané scény (Enter bez textu; docs/ARCHITECTURE_AI_GENERATION.md §8.4).
 * Zavolá se, jen když žádný dřív registrovaný zapnutý modul vlastní akci nemá.
 */
export function useEmptySubmitAction(action: EmptySubmitAction): void {
  const bridge = useBridge()
  const { id } = useScope()
  const latest = useLatest(action)
  useEffect(() => bridge.addEmptySubmitAction(id, request => latest.current(request)), [bridge, id, latest])
}

/**
 * Režim výběru replik (§8.4): dokud komponenta předává `picker`, klik na repliku hrané scény volá `picker.onPick`
 * místo editace. `null` nebo odpojení komponenty režim vypne. `picker` memoizuj (`useMemo`) – nový objekt = překreslení scény.
 */
export function useEntryPicker(picker: EntryPicker | null): void {
  const bridge = useBridge()
  const { id } = useScope()
  useEffect(() => {
    bridge.setEntryPicker(id, picker)
    return () => bridge.setEntryPicker(id, null)
  }, [bridge, id, picker])
}

/**
 * Zvýraznění repliky hrané scény (§8.4), např. právě přehrávané: jádro ji orámuje a při změně posune do viditelné
 * části scény (ne během editace repliky). Na klik ani editaci nemá vliv. `null` nebo odpojení komponenty ho zruší.
 */
export function useEntryHighlight(entryId: string | null): void {
  const bridge = useBridge()
  const { id } = useScope()
  useEffect(() => {
    bridge.setEntryHighlight(id, entryId)
    return () => bridge.setEntryHighlight(id, null)
  }, [bridge, id, entryId])
}

/**
 * Id textových bloků prózy (§8.4): dokud komponenta předává `true`, editor prózy aktuální scény dá každému odstavci
 * a nadpisu stabilní id (uloží se do dokumentu) a nové bloky ho dostanou hned. Bez žádosti žádného modulu nová id
 * nevznikají; už uložená zůstávají, dokud je neodstraní `clearProseBlockIds`. Modul si sám určí, u kterých scén id chce.
 */
export function useProseBlockIds(on: boolean): void {
  const bridge = useBridge()
  const { id } = useScope()
  useEffect(() => {
    bridge.setProseBlockIds(id, on)
    return () => bridge.setProseBlockIds(id, false)
  }, [bridge, id, on])
}

/**
 * Režim výběru bloků prózy (§8.4) – obdoba `useEntryPicker` pro prózu: klik na blok s id volá `picker.onPick`, text
 * mezitím nejde upravovat. `null` nebo odpojení komponenty režim vypne. `picker` memoizuj (`useMemo`).
 */
export function useProseBlockPicker(picker: ProseBlockPicker | null): void {
  const bridge = useBridge()
  const { id } = useScope()
  useEffect(() => {
    bridge.setProseBlockPicker(id, picker)
    return () => bridge.setProseBlockPicker(id, null)
  }, [bridge, id, picker])
}

/**
 * Zvýraznění bloku prózy (§8.4) – obdoba `useEntryHighlight`: jádro blok orámuje a při změně ho posune do viditelné
 * části stránky (ne když hráč v textu píše). `null` nebo odpojení komponenty ho zruší.
 */
export function useProseBlockHighlight(blockId: string | null): void {
  const bridge = useBridge()
  const { id } = useScope()
  useEffect(() => {
    bridge.setProseBlockHighlight(id, blockId)
    return () => bridge.setProseBlockHighlight(id, null)
  }, [bridge, id, blockId])
}

/** Uloží data sekce modulu, až jádro uloží formulář (sloty `scene.form`, `entity.form`) */
export function useFormSubmit(form: ModuleForm, fn: (entityId: string) => Promise<void>): void {
  const latest = useLatest(fn)
  useEffect(() => form.onSubmit(entityId => latest.current(entityId)), [form, latest])
}
