import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useCampaign, useCampaignActions, useCampaignEvent, useProseBlockIds } from '@solo-rpg/module-sdk/client'
import type { SceneView } from '../shared/index.js'
import { useGamebookApi } from './api.js'
import { GamebookContext, type Activity, type GamebookContextValue } from './gamebookContext.js'
import { errorMessage } from './labels.js'

const TEXT_NOT_FOUND =
  'Začátek posledního tahu už ve scéně není (smazaný nebo přepsaný odstavec), takže jeho text nejde odstranit automaticky.\n\nVrátit jen předchozí varianty? Text si pak smaž ručně.'

/** Jak často se ptát na běh, který spustilo jiné okno nebo který přežil nové načtení aplikace */
const POLL_MS = 2000

const without = <T,>(record: Record<string, T>, key: string): Record<string, T> => {
  const { [key]: _removed, ...rest } = record
  return rest
}

/**
 * Stav hry ve scénách typu próza. Drží se podle scény, takže běh v jedné scéně nebrání hrát jinou. Text od AI se vkládá
 * jen do scény, ke které patří: když hráč mezitím přepnul jinam, zůstane u ní jako nevložený koncept.
 */
export function GamebookProvider({ children }: { children: ReactNode }) {
  const { currentScene } = useCampaign()
  const { notify, insertIntoScene, saveProse, truncateProse, openSceneEnd, reload } = useCampaignActions()
  const api = useGamebookApi()

  const sceneId = currentScene?.mode === 'prose' ? currentScene.id : null
  const [views, setViews] = useState<Record<string, SceneView>>({})
  const [activities, setActivities] = useState<Record<string, Activity>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})

  const sceneIdRef = useRef(sceneId)
  useEffect(() => { sceneIdRef.current = sceneId }, [sceneId])
  const busy = useRef(new Set<string>())
  /** Kolikrát se stav scény změnil akcí – pomalé načtení nesmí přepsat novější stav */
  const revisions = useRef(new Map<string, number>())
  /** Koncepty už vložené do prózy (běh → id prvního bloku), aby je opakování po chybě nevložilo podruhé */
  const inserted = useRef(new Map<string, string | null>())
  /** Pokyn posledního běhu scény – „Zkusit znovu“ ho pošle znovu */
  const instructions = useRef(new Map<string, string>())

  const store = useCallback((id: string, view: SceneView) => {
    revisions.current.set(id, (revisions.current.get(id) ?? 0) + 1)
    setViews(prev => ({ ...prev, [id]: view }))
  }, [])

  const load = useCallback(async (id: string) => {
    const revision = revisions.current.get(id)
    try {
      const view = await api.view(id)
      if (revisions.current.get(id) === revision) store(id, view)
    } catch (error) {
      setErrors(prev => ({ ...prev, [id]: errorMessage(error, 'Stav gamebooku se nepodařilo načíst.') }))
    }
  }, [api, store])

  useEffect(() => {
    if (sceneId) void load(sceneId)
  }, [sceneId, load])
  useCampaignEvent('campaign.reloaded', () => {
    const id = sceneIdRef.current
    if (id && !busy.current.has(id)) void load(id)
  })

  const view = sceneId ? views[sceneId] ?? null : null
  const activity = sceneId ? activities[sceneId] ?? null : null
  const error = sceneId ? errors[sceneId] ?? null : null

  // Běh, o kterém tahle instance neví, že ho spustila
  useEffect(() => {
    if (!sceneId || !view?.running || activity) return
    const timer = setTimeout(() => void load(sceneId), POLL_MS)
    return () => clearTimeout(timer)
  }, [sceneId, view, activity, load])

  // Id odstavců potřebuje krok zpět; scény, kde se nehraje, zůstanou beze změny
  useProseBlockIds(!!activity || !!view && (view.state.turns.length > 0 || !!view.state.pending || !!view.state.draft))

  /** Obal akcí: ve scéně jedna akce naráz, chyba se ukáže v panelu (nebo jako hláška, když je otevřená jiná scéna) */
  const act = useCallback(async (kind: Activity, fallback: string, fn: (id: string) => Promise<void>) => {
    const id = sceneIdRef.current
    if (!id || busy.current.has(id)) return
    busy.current.add(id)
    setActivities(prev => ({ ...prev, [id]: kind }))
    setErrors(prev => without(prev, id))
    try {
      await fn(id)
    } catch (reason) {
      const message = errorMessage(reason, fallback)
      if (sceneIdRef.current !== id) notify(`Gamebook: ${message}`, 'error')
      await load(id)
      setErrors(prev => ({ ...prev, [id]: message }))
    } finally {
      busy.current.delete(id)
      setActivities(prev => without(prev, id))
    }
  }, [load, notify])

  /** Vloží koncept na konec prózy a ohlásí to serveru; v jiné scéně ho nechá být */
  const insert = useCallback(async (id: string, current: SceneView | undefined) => {
    const draft = current?.state.draft
    if (!draft || sceneIdRef.current !== id) return
    let firstBlockId = inserted.current.get(draft.runId)
    if (firstBlockId === undefined) {
      const { blockIds } = await insertIntoScene({ markdown: draft.text }, { at: 'end' })
      firstBlockId = blockIds[0] ?? null
      inserted.current.set(draft.runId, firstBlockId)
    }
    await saveProse()
    store(id, await api.accept(id, draft.runId, firstBlockId))
  }, [api, insertIntoScene, saveProse, store])

  /** Text k rozhodnuté volbě: napřed uloží prózu, ať AI vidí i úpravy z poslední vteřiny */
  const generate = useCallback(async (id: string, instruction: string) => {
    instructions.current.set(id, instruction)
    if (sceneIdRef.current === id) await saveProse()
    const next = await api.turn(id, instruction)
    store(id, next)
    await insert(id, next)
  }, [api, insert, saveProse, store])

  const viewsRef = useRef(views)
  useEffect(() => { viewsRef.current = views }, [views])

  /**
   * Odebere poslední tah i s textem. Když jeho začátek v próze není, nabídne vrátit aspoň varianty. Vrací, zda text
   * opravdu zmizel (jen pak ho jde napsat znovu).
   */
  const removeLastTurn = useCallback(async (id: string, keepDecision: boolean): Promise<boolean> => {
    const last = viewsRef.current[id]?.state.turns.at(-1)
    if (!last) return false
    const removed = !last.hasText || (last.firstBlockId !== null && (await truncateProse(last.firstBlockId)))
    if (!removed && !window.confirm(TEXT_NOT_FOUND)) return false
    store(id, await api.revert(id, keepDecision && removed))
    return removed
  }, [api, store, truncateProse])

  const value = useMemo<GamebookContextValue>(() => ({
    sceneId,
    view,
    activity,
    error,
    start: request => void act('write', 'Úvod scény se nepodařilo napsat.', async id => {
      let next: SceneView
      try {
        next = await api.start(id, request)
      } finally {
        // Zadání a 🔞 zapsal server do scény, i když AI selhala
        await reload().catch(() => undefined)
      }
      store(id, next)
      await insert(id, next)
    }),
    choose: request => void act('write', 'Pokračování se nepodařilo napsat.', async id => {
      const chosen = await api.choose(id, request)
      store(id, chosen.view)
      await generate(id, '')
    }),
    retry: () => void act('write', 'Pokračování se nepodařilo napsat.', id => generate(id, instructions.current.get(id) ?? '')),
    cancelPending: () => void act('change', 'Vrátit se k variantám se nepodařilo.', async id => store(id, await api.cancelPending(id))),
    insertDraft: () => void act('write', 'Text se nepodařilo vložit.', id => insert(id, viewsRef.current[id])),
    discardDraft: () => void act('change', 'Text se nepodařilo zahodit.', async id => store(id, await api.discardDraft(id))),
    stepBack: () => void act('change', 'Krok zpět se nepodařil.', async id => { await removeLastTurn(id, false) }),
    rewrite: instruction => void act('write', 'Tah se nepodařilo napsat znovu.', async id => {
      if (await removeLastTurn(id, true)) await generate(id, instruction)
    }),
    suggestChoices: () => void act('write', 'Varianty se nepodařilo navrhnout.', async id => {
      await saveProse()
      store(id, await api.choices(id))
    }),
    endScene: () => void act('change', 'Ukončení scény se nepodařilo otevřít.', () => openSceneEnd()),
    refresh: () => {
      const id = sceneIdRef.current
      if (!id) return
      setErrors(prev => without(prev, id))
      void load(id)
    },
  }), [sceneId, view, activity, error, act, api, generate, insert, load, openSceneEnd, reload, removeLastTurn, saveProse, store])

  return <GamebookContext.Provider value={value}>{children}</GamebookContext.Provider>
}
