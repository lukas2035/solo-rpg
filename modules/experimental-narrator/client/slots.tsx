import { useEffect, useState } from 'react'
import { OPEN_THREAD_STATUSES } from '@solo-rpg/shared'
import { useCampaign, useFormSubmit, type SlotProps } from '@solo-rpg/module-sdk/client'
import { ToolbarButton, inputClass } from '@solo-rpg/module-sdk/ui'
import type { DirectorState } from '../shared/index.js'
import { useNarratorApi } from './api.js'
import DirectorPanel from './DirectorPanel.js'
import { useDirector } from './directorContext.js'
import { BEAT_SHORT, OUTCOME_LABEL, PHASE_LABEL, STAKES_LABEL, eventTitle } from './labels.js'

/** Slot `scene.dock`: panel Režie nad vstupem scény */
export function DirectorDock({ sceneId }: SlotProps['scene.dock']) {
  const director = useDirector()
  const { threads, quests, currentScene, aiBusy } = useCampaign()
  const state = director.scene?.director
  if (!director.open || !state || director.scene?.sceneId !== sceneId) return null
  return (
    <DirectorPanel
      state={state}
      busy={director.busy}
      aiBusy={aiBusy}
      suggestionPending={director.suggestionPending}
      canWrite={director.canWrite}
      threadOptions={threads.filter(t => OPEN_THREAD_STATUSES.includes(t.status)).map(t => t.title)}
      questOptions={quests.filter(q => q.status === 'active' || q.status === 'available').map(q => q.title)}
      onCreate={seed => void director.createBrief(seed)}
      onPatch={patch => void director.patchBrief(patch)}
      onSkip={() => void director.skipBrief()}
      onWrite={director.write}
      onClose={director.close}
      onPulseOverride={override => void director.setPulseOverride(override)}
      onResolveEvent={outcome => void director.createBrief(undefined, { outcome })}
      onAbandonEvent={() => void director.abandonEvent()}
      darken={!(currentScene?.darkBackground ?? false)}
    />
  )
}

/** Slot `scene.inputToolbar`: tlačítko Režie (jen v aktivní scéně se zapnutou AI a vypravěčem) */
export function DirectorToolbarButton({ sceneId }: SlotProps['scene.inputToolbar']) {
  const director = useDirector()
  if (director.scene?.sceneId !== sceneId || !director.scene.settings.active || !director.canWrite) return null
  const briefPending = !!director.scene.director?.brief
  return (
    <ToolbarButton
      icon="🎬"
      title="Režie Directoru: puls kampaně a co se má stát v dalším beatu"
      onClick={director.toggleOpen}
      active={director.open || briefPending}
      dot={briefPending}
    />
  )
}

/** Souhrn Režie v nastavení AI scény: probíhající událost, beaty, rozpracovaný brief a puls */
function DirectorSummary({ director }: { director: DirectorState | null }) {
  if (!director) {
    return <p className="text-xs opacity-70">Stav režie se načte po uložení nastavení.</p>
  }
  const { event, brief, pulse } = director
  const nextBeat = event ? event.beats.length + 1 : 1
  return (
    <div className="flex flex-col gap-1.5 text-xs">
      {event ? (
        <div>
          <div className="text-amber-200">
            ⚡ Probíhající událost: <span className="font-semibold">{eventTitle(event)}</span>
            <span className="opacity-70"> · sázky {STAKES_LABEL[event.stakes]} · {event.beats.length === 0 ? 'zatím bez beatů' : `${event.beats.length}. beat odehrán`}, další = {nextBeat}. beat</span>
          </div>
          {event.beats.length > 0 && (
            <div className="opacity-70">
              {event.beats.map((b, i) => (
                <span key={i}>{i > 0 && ' → '}{i + 1}. {BEAT_SHORT[b.beatKind]}{b.outcome ? ` (${OUTCOME_LABEL[b.outcome]})` : ''}</span>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="opacity-80">Žádná probíhající událost – další režie může novou založit.</div>
      )}
      <div className="opacity-80">
        {brief
          ? `🎬 Rozpracovaný brief: ${BEAT_SHORT[brief.beatKind]}${brief.eventId && event && brief.eventId === event.id ? ` (${nextBeat}. beat události)` : brief.mode === 'event' ? ' (nová událost)' : ' (pokračování)'} – čeká na „Nechat AI psát“`
          : '🎬 Bez rozpracovaného briefu – 🤖 ho nejdřív připraví.'}
      </div>
      <div className="opacity-70">Puls kampaně (společný pro celou hru): napětí {pulse.tension}/10, fáze {PHASE_LABEL[pulse.phase]}</div>
    </div>
  )
}

/** Slot `scene.aiSettings`: zapnutí experimentálního vypravěče ve scéně + souhrn Režie */
export function AiSettingsSection({ sceneId, form }: SlotProps['scene.aiSettings']) {
  const director = useDirector()
  const api = useNarratorApi()
  const loaded = director.scene?.sceneId === sceneId ? director.scene : null
  /** null = hráč zaškrtávátkem nehýbal (platí uložená hodnota) */
  const [active, setActive] = useState<boolean | null>(null)
  const saved = loaded?.settings.active ?? false
  const checked = active ?? saved

  useFormSubmit(form, async id => {
    if (active !== null && active !== saved) await api.saveSceneSettings(id, { active })
  })

  return (
    <fieldset className="flex flex-col gap-2 text-left text-sm text-[var(--text)]">
      <label className="flex items-start gap-3 cursor-pointer">
        <input type="checkbox" checked={checked} onChange={e => setActive(e.target.checked)} disabled={!loaded} className="mt-0.5 w-5 h-5 accent-[var(--accent)] cursor-pointer" />
        <span>
          <span className="font-semibold">🎬 Experimentální AI vypravěč v této scéně</span>
          <span className="block text-xs opacity-70">
            Navíc kontext kampaně (shrnutí jiných scén, lokace, questy, nitě, frakce, lore, tajemství) a Režie: puls kampaně,
            brief pro další beat a události přes více beatů (🎬 vedle 🤖 u vstupu).
          </span>
        </span>
      </label>
      {checked && (
        <div className="p-3 rounded-lg border border-amber-500/40 bg-amber-950/40 text-amber-50">
          <DirectorSummary director={saved ? loaded?.director ?? null : null} />
        </div>
      )}
    </fieldset>
  )
}

/** Slot `scene.form`: výběr předchozích scén, jejichž shrnutí dostane AI jako kontext (id scén, zobrazují se názvy) */
export function ContextScenesField({ sceneId, form }: SlotProps['scene.form']) {
  const { scenes } = useCampaign()
  const api = useNarratorApi()
  /** Uložený výběr (null = načítá se) a rozpracovaný výběr hráče (null = beze změny) */
  const [saved, setSaved] = useState<{ sceneId: string | null; ids: string[] } | null>(sceneId ? null : { sceneId: null, ids: [] })
  const [draft, setDraft] = useState<string[] | null>(null)
  const [suggesting, setSuggesting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!sceneId) return
    let cancelled = false
    api.getSceneSettings(sceneId)
      .then(settings => { if (!cancelled) setSaved({ sceneId, ids: settings.contextSceneIds }) })
      .catch(err => { if (!cancelled) setError(err instanceof Error ? err.message : 'Načtení kontextových scén selhalo.') })
    return () => { cancelled = true }
  }, [api, sceneId])

  const current = saved && saved.sceneId === sceneId ? saved : null
  const selectedIds = draft ?? current?.ids ?? []
  /** Ostatní scény hry (kandidáti pro kontext) v pořadí; samotná scéna se vynechá */
  const otherScenes = [...scenes].sort((a, b) => a.order - b.order).filter(s => s.id !== sceneId)
  const contextSelected = otherScenes.filter(s => selectedIds.includes(s.id))
  const contextAvailable = otherScenes.filter(s => !selectedIds.includes(s.id))

  useFormSubmit(form, async id => {
    // Nová scéna převezme zapnutí vypravěče ze sousední scény (jako dřív režim AI)
    if (!sceneId) {
      await api.saveSceneSettings(id, { inherit: true, ...(draft ? { contextSceneIds: contextSelected.map(s => s.id) } : {}) })
      return
    }
    if (draft) await api.saveSceneSettings(id, { contextSceneIds: contextSelected.map(s => s.id) })
  })

  const handleSuggest = async () => {
    if (!sceneId || suggesting) return
    setSuggesting(true)
    setError(null)
    try {
      setDraft((await api.suggestContextScenes(sceneId)).sceneIds)
    } catch (err) {
      setError(err instanceof Error ? `AI výběr scén selhal: ${err.message}` : 'AI výběr scén selhal.')
    } finally {
      setSuggesting(false)
    }
  }

  const scene = sceneId ? scenes.find(s => s.id === sceneId) : null
  if (scene?.mode === 'prose' || otherScenes.length === 0) return null

  return (
    <fieldset className="flex flex-col gap-2 text-left text-sm text-[var(--text)]">
      <legend className="mb-1 flex items-center gap-3 w-full">
        <span>
          🎬 Kontext pro experimentálního AI vypravěče{' '}
          <span className="opacity-60">
            (shrnutí těchto scén dostane AI; {contextSelected.length === 0 ? 'prázdné = všechny předchozí scény do rozpočtu' : `${contextSelected.length} vybráno`})
          </span>
        </span>
        {sceneId && (
          <button
            type="button"
            onClick={() => void handleSuggest()}
            disabled={suggesting || !current}
            title="Nechat AI vybrat podle postav, názvu a popisu této scény relevantní předchozí scény – nahradí aktuální seznam, uloží se tlačítkem „Uložit“"
            className="ml-auto px-2 py-1 rounded-md border border-dashed border-[var(--accent)]/70 text-xs text-[var(--accent)] hover:border-solid hover:bg-black/40 transition-all disabled:opacity-50 whitespace-nowrap"
          >
            {suggesting ? '🤖 Vybírám…' : contextSelected.length ? '🤖 Vybrat znovu pomocí AI' : '🤖 Vybrat pomocí AI'}
          </button>
        )}
      </legend>
      <div className={`flex flex-wrap gap-2 items-center ${suggesting ? 'animate-pulse' : ''}`}>
        {contextSelected.map(s => (
          <span key={s.id} className="flex items-center gap-1 px-2 py-1 rounded-lg border border-[var(--accent)] bg-[var(--accent)]/15 text-xs">
            {String(s.order).padStart(2, '0')} · {s.title}
            <button
              type="button"
              onClick={() => setDraft(selectedIds.filter(id => id !== s.id))}
              title="Odebrat z kontextu"
              className="ml-1 opacity-60 hover:opacity-100"
            >
              ✕
            </button>
          </span>
        ))}
        {contextAvailable.length > 0 && (
          <select
            value=""
            onChange={e => { if (e.target.value) setDraft([...selectedIds, e.target.value]) }}
            disabled={!current}
            className={`${inputClass} text-xs w-auto py-1`}
            title="Přidat scénu do kontextu ručně"
          >
            <option value="">＋ přidat scénu…</option>
            {contextAvailable.map(s => (
              <option key={s.id} value={s.id}>{String(s.order).padStart(2, '0')} · {s.title}{s.summary.trim() ? '' : ' (bez shrnutí)'}</option>
            ))}
          </select>
        )}
      </div>
      {error && <p className="text-xs text-red-300">{error}</p>}
    </fieldset>
  )
}
