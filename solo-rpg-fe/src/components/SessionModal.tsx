import { useEffect, useState } from 'react'
import { SESSION_DESCRIPTION_MAX, sessionDurationSeconds, type GameSession, type SceneMeta } from '@solo-rpg/shared'
import { inputClass } from '../utils/forms'
import * as api from '../utils/api'
import type { useSessionTimer } from '../hooks/useSessionTimer'
import { isCtrlEnter, useUnsavedGuard } from '../hooks/useUnsavedGuard'
import UnsavedChangesDialog from './UnsavedChangesDialog'
import SessionsExportModal from './SessionsExportModal'
import { formatSessionDate as formatDate, formatSessionDuration as formatDuration, formatSessionFun as formatFun } from '../utils/exportSessions'

type Timer = ReturnType<typeof useSessionTimer>

interface SessionModalProps {
  game: string
  timer: Timer
  /** Scény hry – k připojení k sezení */
  scenes: SceneMeta[]
  /** Aktuálně otevřená scéna – předvybraná v nabídce připojení */
  currentSceneId: string | null
  onClose: () => void
}

/** Rozepsaná úprava uloženého sezení; vlastní doba se zadává v hodinách a minutách */
interface EditState {
  id: string
  fun: number
  description: string
  adult: boolean
  scenes: string[]
  useCustomDuration: boolean
  customHours: string
  customMinutes: string
}

function toEditState(session: GameSession): EditState {
  const custom = session.customDurationSeconds ?? session.durationSeconds
  return {
    id: session.id,
    fun: session.fun,
    description: session.description,
    adult: session.adult,
    scenes: session.scenes,
    useCustomDuration: session.customDurationSeconds !== undefined,
    customHours: String(Math.floor(custom / 3600)),
    customMinutes: String(Math.round((custom % 3600) / 60)),
  }
}

function customSecondsFrom(edit: EditState): number | undefined {
  if (!edit.useCustomDuration) return undefined
  const h = Math.max(0, Number.parseInt(edit.customHours, 10) || 0)
  const m = Math.max(0, Number.parseInt(edit.customMinutes, 10) || 0)
  return h * 3600 + m * 60
}

/** Celé číslo z pole formuláře omezené na rozsah (prázdné / nesmysl = 0) */
const clampInt = (value: string, max: number) => Math.min(max, Math.max(0, Number.parseInt(value, 10) || 0))

/** Vlastní doba sezení: hodiny a minuty v polích, minuty navíc posuvníkem po 5 min (0–60) */
function CustomDurationFields({ hours, minutes, onHours, onMinutes, note }: {
  hours: string
  minutes: string
  onHours: (value: string) => void
  onMinutes: (value: string) => void
  note: string
}) {
  return (
    <div className="flex flex-col gap-2 text-xs">
      <div className="flex items-center gap-2">
        <input type="number" min={0} value={hours} onChange={(e) => onHours(e.target.value)} className={`${inputClass} w-20 text-sm`} aria-label="Hodiny" />
        <span>h</span>
        <input type="number" min={0} max={60} value={minutes} onChange={(e) => onMinutes(e.target.value)} className={`${inputClass} w-20 text-sm`} aria-label="Minuty" />
        <span>min</span>
        <span className="opacity-60 ml-2">{note}</span>
      </div>
      <div className="flex items-center gap-3">
        <span className="opacity-60 w-6 text-right tabular-nums">0</span>
        <input
          type="range"
          min={0}
          max={60}
          step={5}
          value={clampInt(minutes, 60)}
          onChange={(e) => onMinutes(e.target.value)}
          className="flex-1 accent-[var(--accent)] cursor-pointer"
          aria-label="Minuty po 5 minutách"
        />
        <span className="opacity-60 w-6 tabular-nums">60</span>
      </div>
    </div>
  )
}

function formatClock(ms: number): string {
  const total = Math.floor(ms / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

/** Hodnocení 0–10 po půl stupních: 10 hvězd, každá půlka klikatelná; pod tím posuvník pro klávesnici */
function FunRating({ value, onChange }: { value: number; onChange: (fun: number) => void }) {
  const [hover, setHover] = useState<number | null>(null)
  const shown = hover ?? value
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <div className="flex" onMouseLeave={() => setHover(null)}>
          {Array.from({ length: 10 }, (_, i) => {
            const fill = Math.min(1, Math.max(0, shown - i)) // 0 | 0.5 | 1
            return (
              <div key={i} className="relative w-8 h-8 text-2xl leading-8 select-none">
                <span className="absolute inset-0 text-center text-white/15">★</span>
                <span className="absolute inset-0 text-center text-amber-400 overflow-hidden" style={{ width: `${fill * 100}%` }}>
                  <span className="block w-8">★</span>
                </span>
                <button type="button" title={`${formatFun(i + 0.5)}`} className="absolute inset-y-0 left-0 w-1/2 cursor-pointer" onMouseEnter={() => setHover(i + 0.5)} onClick={() => onChange(i + 0.5)} />
                <button type="button" title={`${formatFun(i + 1)}`} className="absolute inset-y-0 right-0 w-1/2 cursor-pointer" onMouseEnter={() => setHover(i + 1)} onClick={() => onChange(i + 1)} />
              </div>
            )
          })}
        </div>
        <span className="text-2xl font-bold text-amber-300 w-16 text-right tabular-nums">{formatFun(shown)}</span>
        <span className="text-xs opacity-60">/ 10</span>
      </div>
      <input type="range" min={0} max={10} step={0.5} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-amber-400 cursor-pointer" />
    </div>
  )
}

/** Zaškrtávátko „obsah pro dospělé“ – stejná značka 🔞 jako u scén */
function AdultCheckbox({ checked, onChange, disabled }: { checked: boolean; onChange: (adult: boolean) => void; disabled?: boolean }) {
  return (
    <label
      className={`flex items-center gap-2 text-sm select-none w-fit ${disabled ? 'opacity-50' : 'cursor-pointer'}`}
      title="Sezení obsahovalo erotiku a sex. V přehledu sezení se označí 🔞."
    >
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="w-4 h-4 accent-[var(--accent)] cursor-pointer" />
      🔞 Obsah pro dospělé <span className="opacity-60">(erotika a sex)</span>
    </label>
  )
}

/**
 * Připojené scény sezení: seznam se ✕ a pod ním rozbalovací nabídka (předvybraná aktuální scéna) s tlačítkem Přidat.
 * Scéna 🔞 při přidání označí 🔞 i sezení (to řeší `onAdd` volajícího).
 */
function SceneLinker({ linked, scenes, currentSceneId, onAdd, onRemove, disabled }: {
  linked: readonly string[]
  scenes: readonly SceneMeta[]
  currentSceneId: string | null
  onAdd: (scene: SceneMeta) => void
  onRemove: (title: string) => void
  disabled?: boolean
}) {
  const ordered = [...scenes].sort((a, b) => a.order - b.order)
  const available = ordered.filter(s => !linked.includes(s.title))
  const [picked, setPicked] = useState<string | null>(null)
  // Výběr hráče, dokud je k dispozici; jinak aktuální scéna, jinak první nepřipojená
  const selected = available.find(s => s.id === picked) ?? available.find(s => s.id === currentSceneId) ?? available[0] ?? null

  return (
    <div className="flex flex-col gap-2 text-sm">
      <span className="font-semibold">Scény sezení <span className="opacity-60 font-normal">(kterých se sezení týkalo – lze je přiložit k exportu)</span></span>
      {linked.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {linked.map(title => {
            const scene = ordered.find(s => s.title === title)
            return (
              <li
                key={title}
                title={scene ? undefined : 'Scéna už ve hře neexistuje'}
                className={`flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-md border text-xs ${scene ? 'border-[var(--accent)]/40 bg-black/40' : 'border-white/20 opacity-50 line-through'}`}
              >
                {scene && <span className="opacity-60">{ordered.indexOf(scene) + 1}.</span>}
                <span>{title}</span>
                {scene?.adult && <span title="Obsah pro dospělé">🔞</span>}
                <button type="button" onClick={() => onRemove(title)} disabled={disabled} title="Odpojit scénu" className="px-1 rounded hover:bg-red-500/30 text-red-300 disabled:opacity-40">✕</button>
              </li>
            )
          })}
        </ul>
      )}
      <div className="flex items-center gap-2">
        <select
          value={selected?.id ?? ''}
          onChange={(e) => setPicked(e.target.value)}
          disabled={disabled || !available.length}
          className={`${inputClass} flex-1 min-w-0 text-sm`}
          aria-label="Scéna k připojení"
        >
          {!available.length && <option value="">{scenes.length ? 'Všechny scény jsou připojené' : 'Hra zatím nemá scény'}</option>}
          {available.map(s => (
            <option key={s.id} value={s.id}>
              {ordered.indexOf(s) + 1}. {s.title}{s.adult ? ' 🔞' : ''}{s.id === currentSceneId ? ' (aktuální)' : ''}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => selected && onAdd(selected)}
          disabled={disabled || !selected}
          title={selected?.adult ? 'Scéna je 🔞 – sezení se označí jako obsah pro dospělé' : 'Připojit scénu k sezení'}
          className="px-3 py-1.5 rounded-lg border border-[var(--accent)]/60 text-[var(--accent)] font-semibold hover:border-[var(--accent)] hover:bg-black/60 disabled:opacity-40 disabled:cursor-not-allowed transition-all whitespace-nowrap"
        >
          ➕ Přidat
        </button>
      </div>
    </div>
  )
}

/** Dialog herního sezení: stopky (start / pauza / reset), hodnocení zábavnosti, popis a historie sezení hry */
export default function SessionModal({ game, timer, scenes, currentSceneId, onClose }: SessionModalProps) {
  const { state, running, elapsed, loaded } = timer
  const [sessions, setSessions] = useState<GameSession[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [editing, setEditing] = useState<EditState | null>(null)
  const [savingEdit, setSavingEdit] = useState(false)
  const [exporting, setExporting] = useState(false)

  // Nové sezení drží stopky (zavřením dialogu nezmizí), chrání se jen úprava už uloženého
  const editedSession = editing ? sessions?.find(s => s.id === editing.id) : undefined
  const dirty = editing !== null && editedSession !== undefined && JSON.stringify(editing) !== JSON.stringify(toEditState(editedSession))
  const guard = useUnsavedGuard({ dirty, blocked: savingEdit, onClose, onSave: done => { if (editedSession) void handleEditSave(editedSession, done) } })
  const { requestClose, requestLeave } = guard

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !exporting) requestClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [requestClose, exporting])

  useEffect(() => {
    api.listSessions(game).then(setSessions).catch(err => setError(err instanceof Error ? err.message : 'Načtení sezení selhalo.'))
  }, [game])

  const elapsedSeconds = Math.floor(elapsed / 1000)
  const draftCustom = state.customDuration
  const draftCustomSeconds = draftCustom ? draftCustom.hours * 3600 + draftCustom.minutes * 60 : undefined
  // Se zadanou vlastní dobou jde sezení uložit i bez spuštěných stopek
  const canSave = (elapsedSeconds > 0 || (draftCustomSeconds ?? 0) > 0) && !saving

  const toggleDraftCustom = (on: boolean) =>
    timer.setCustomDuration(on ? { hours: Math.min(999, Math.floor(elapsedSeconds / 3600)), minutes: Math.round((elapsedSeconds % 3600) / 60) } : undefined)

  const handleReset = () => {
    if (elapsed > 0 && !window.confirm('Vynulovat stopky? Naměřený čas se zahodí.')) return
    timer.reset()
  }

  const handleSave = async () => {
    if (!canSave) return
    if (running) timer.pause()
    setSaving(true)
    setError(null)
    try {
      const saved = await api.createSession(game, {
        startedAt: timer.startedAt ?? Date.now() - Math.max(elapsed, (draftCustomSeconds ?? 0) * 1000),
        durationSeconds: elapsedSeconds,
        customDurationSeconds: draftCustomSeconds,
        fun: state.fun,
        description: state.description,
        adult: state.adult,
        scenes: state.scenes,
      })
      setSessions(prev => [...(prev ?? []), saved])
      timer.clear()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Uložení sezení selhalo.')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (session: GameSession) => {
    if (!window.confirm(`Smazat sezení z ${formatDate(session.startedAt)}?`)) return
    try {
      await api.deleteSession(game, session.id)
      setSessions(prev => (prev ?? []).filter(s => s.id !== session.id))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Smazání sezení selhalo.')
    }
  }

  const handleEditSave = async (session: GameSession, done?: () => void) => {
    if (!editing || savingEdit) return
    setSavingEdit(true)
    try {
      const saved = await api.updateSession(game, session.id, {
        startedAt: session.startedAt,
        durationSeconds: session.durationSeconds,
        customDurationSeconds: customSecondsFrom(editing),
        fun: editing.fun,
        description: editing.description,
        adult: editing.adult,
        scenes: editing.scenes,
      })
      setSessions(prev => (prev ?? []).map(s => (s.id === session.id ? saved : s)))
      setEditing(null)
      done?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Uložení změn selhalo.')
    } finally {
      setSavingEdit(false)
    }
  }

  const list = [...(sessions ?? [])].sort((a, b) => b.startedAt - a.startedAt)
  const totalSeconds = list.reduce((sum, s) => sum + sessionDurationSeconds(s), 0)
  const avgFun = list.length ? list.reduce((sum, s) => sum + s.fun, 0) / list.length : 0

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" {...guard.backdropProps}>
      <div
        {...guard.formProps}
        className="bg-[#111] border-2 border-[var(--accent)]/60 rounded-xl p-6 outline-none w-[720px] max-w-full max-h-full overflow-y-auto flex flex-col gap-5 text-left text-[var(--text)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-bold text-[var(--accent)]">⏱️ Herní sezení – {game}</h2>
          <button type="button" onClick={requestClose} title="Zavřít (Esc)" className="px-2 py-1 rounded-md border border-[var(--accent)]/40 hover:border-[var(--accent)] text-sm transition-colors">✕</button>
        </div>

        {/* Stopky */}
        <div className="flex flex-col items-center gap-3 p-4 rounded-lg border border-[var(--accent)]/30 bg-black/40">
          <div className={`font-mono text-6xl font-bold tabular-nums tracking-wider ${running ? 'text-emerald-300' : elapsed > 0 ? 'text-amber-300' : 'text-white/60'}`}>
            {formatClock(elapsed)}
          </div>
          <div className="text-xs opacity-60">
            {!loaded ? 'Načítám rozepsané sezení…' : running ? '▶ Sezení běží' : elapsed > 0 ? '⏸ Pozastaveno' : 'Stopky stojí'}
            {timer.startedAt && ` · začátek ${formatDate(timer.startedAt)}`}
          </div>
          <div className="flex gap-2">
            {running ? (
              <button type="button" onClick={timer.pause} className="px-5 py-2 rounded-lg bg-amber-500 text-black font-bold hover:opacity-90 transition-opacity">⏸ Pauza</button>
            ) : (
              <button type="button" onClick={timer.start} disabled={!loaded} className="px-5 py-2 rounded-lg bg-emerald-500 text-black font-bold hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed transition-opacity">
                {elapsed > 0 ? '▶ Pokračovat' : '▶ Spustit'}
              </button>
            )}
            <button type="button" onClick={handleReset} disabled={elapsed === 0} className="px-4 py-2 rounded-lg border border-[var(--accent)]/60 text-[var(--accent)] hover:border-[var(--accent)] hover:bg-black/60 disabled:opacity-40 disabled:cursor-not-allowed transition-all">↺ Reset</button>
          </div>
        </div>

        {/* Hodnocení a popis */}
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Jak mě to bavilo</span>
            <FunRating value={state.fun} onChange={timer.setFun} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Popis sezení <span className="opacity-60 font-normal">(nepovinné – co bavilo, co ne, co změnit)</span></span>
            <textarea
              value={state.description}
              onChange={(e) => timer.setDescription(e.target.value)}
              disabled={!loaded}
              maxLength={SESSION_DESCRIPTION_MAX}
              rows={4}
              className={`${inputClass} resize-y text-sm`}
              placeholder="Např. skvělá scéna v klubu, ale vypravěč moc opakoval popisy…"
            />
          </label>
          <AdultCheckbox checked={state.adult} onChange={timer.setAdult} disabled={!loaded} />
          <SceneLinker
            linked={state.scenes}
            scenes={scenes}
            currentSceneId={currentSceneId}
            onAdd={(scene) => timer.addScene(scene.title, scene.adult)}
            onRemove={timer.removeScene}
            disabled={!loaded}
          />
          {/* Vlastní doba už při zadávání – naměřená doba stopek se uloží vedle ní */}
          <div className="flex flex-col gap-2 p-2 rounded-md border border-[var(--accent)]/20 bg-black/30 text-sm">
            <label className={`flex items-center gap-2 select-none ${loaded ? 'cursor-pointer' : 'opacity-50'}`}>
              <input type="checkbox" checked={draftCustom !== undefined} disabled={!loaded} onChange={(e) => toggleDraftCustom(e.target.checked)} className="accent-[var(--accent)]" />
              <span>Nastavit vlastní dobu <span className="opacity-60">(stopky zatím naměřily {formatDuration(elapsedSeconds)})</span></span>
            </label>
            {draftCustom && (
              <CustomDurationFields
                hours={String(draftCustom.hours)}
                minutes={String(draftCustom.minutes)}
                onHours={(value) => timer.setCustomDuration({ ...draftCustom, hours: clampInt(value, 999) })}
                onMinutes={(value) => timer.setCustomDuration({ ...draftCustom, minutes: clampInt(value, 60) })}
                note="Sezení půjde uložit i bez spuštěných stopek; naměřená doba se zachová."
              />
            )}
          </div>
          <div className="flex items-center gap-3">
            <button type="button" onClick={() => void handleSave()} disabled={!canSave} className="px-5 py-2 rounded-lg bg-[var(--accent)] text-white font-bold hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed transition-opacity">
              🏁 Ukončit a uložit sezení
            </button>
            <span className="text-xs opacity-60">
              Uloží {draftCustomSeconds !== undefined ? `vlastní dobu ${formatDuration(draftCustomSeconds)} (naměřeno ${formatClock(elapsed)})` : `čas ${formatClock(elapsed)}`}, hodnocení a popis do <code>sessions.md</code> a vynuluje stopky.
            </span>
          </div>
        </div>

        {timer.error && <div className="px-3 py-2 rounded-lg bg-amber-900/70 border border-amber-500 text-sm text-amber-100">{timer.error}</div>}
        {error && <div className="px-3 py-2 rounded-lg bg-red-900/70 border border-red-500 text-sm text-red-100">{error}</div>}

        {/* Historie */}
        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-3">
            <h3 className="font-semibold text-[var(--accent)]">Odehraná sezení</h3>
            <div className="flex items-baseline gap-3">
              {list.length > 0 && (
                <span className="text-xs opacity-70">
                  {list.length}× · celkem {formatDuration(totalSeconds)} · průměr {formatFun(Math.round(avgFun * 10) / 10)}/10
                </span>
              )}
              <button
                type="button"
                onClick={() => setExporting(true)}
                disabled={!list.length}
                title="Exportovat sezení do schránky nebo .md souboru"
                className="px-3 py-1 rounded-lg border border-[var(--accent)]/40 hover:border-[var(--accent)] text-xs transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                📄 Export
              </button>
            </div>
          </div>
          {sessions === null ? (
            <div className="text-sm opacity-60">Načítám…</div>
          ) : list.length === 0 ? (
            <div className="text-sm opacity-60">Zatím žádné sezení – spusť stopky a po hraní ulož.</div>
          ) : (
            <ul className="flex flex-col gap-2">
              {list.map(session => (
                <li key={session.id} className="p-3 rounded-lg border border-[var(--accent)]/20 bg-black/30 text-sm">
                  <div className="flex items-center gap-3 flex-wrap">
                    <span className="font-semibold">{formatDate(session.startedAt)}</span>
                    <span className="opacity-70">{formatDuration(sessionDurationSeconds(session))}</span>
                    {session.customDurationSeconds !== undefined && (
                      <span
                        title={`Doba nastavená ručně; stopky naměřily ${formatDuration(session.durationSeconds)}`}
                        className="px-1.5 py-0.5 rounded border border-sky-400/40 text-sky-300 text-xs"
                      >
                        vlastní doba · naměřeno {formatDuration(session.durationSeconds)}
                      </span>
                    )}
                    <span className="text-amber-300 font-bold">★ {formatFun(session.fun)}</span>
                    {session.adult && <span title="Obsah pro dospělé (erotika a sex)">🔞</span>}
                    <span className="ml-auto flex gap-1">
                      <button type="button" title="Upravit hodnocení, popis, scény, dobu a označení 🔞" onClick={() => requestLeave(() => setEditing(editing?.id === session.id ? null : toEditState(session)))} className="px-2 py-0.5 rounded-md border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors">✏️</button>
                      <button type="button" title="Smazat sezení" onClick={() => void handleDelete(session)} className="px-2 py-0.5 rounded-md border border-red-400/40 text-red-300 hover:border-red-400 transition-colors">✕</button>
                    </span>
                  </div>
                  {editing?.id === session.id ? (
                    <div className="mt-3 flex flex-col gap-2" onKeyDown={(e) => { if (isCtrlEnter(e)) void handleEditSave(session) }}>
                      <FunRating value={editing.fun} onChange={(fun) => setEditing(prev => (prev ? { ...prev, fun } : prev))} />
                      <textarea value={editing.description} onChange={(e) => setEditing(prev => (prev ? { ...prev, description: e.target.value } : prev))} rows={3} className={`${inputClass} resize-y text-sm`} />
                      <AdultCheckbox checked={editing.adult} onChange={(adult) => setEditing(prev => (prev ? { ...prev, adult } : prev))} />
                      <SceneLinker
                        linked={editing.scenes}
                        scenes={scenes}
                        currentSceneId={currentSceneId}
                        onAdd={(scene) => setEditing(prev => (prev && !prev.scenes.includes(scene.title) ? { ...prev, scenes: [...prev.scenes, scene.title], adult: prev.adult || scene.adult } : prev))}
                        onRemove={(title) => setEditing(prev => (prev ? { ...prev, scenes: prev.scenes.filter(t => t !== title) } : prev))}
                      />
                      {/* Doba: naměřená zůstává, vlastní ji jen překryje */}
                      <div className="flex flex-col gap-2 p-2 rounded-md border border-[var(--accent)]/20 bg-black/30">
                        <label className="flex items-center gap-2 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={editing.useCustomDuration}
                            onChange={(e) => setEditing(prev => (prev ? { ...prev, useCustomDuration: e.target.checked } : prev))}
                            className="accent-[var(--accent)]"
                          />
                          <span>Nastavit vlastní dobu <span className="opacity-60">(stopky naměřily {formatDuration(session.durationSeconds)})</span></span>
                        </label>
                        {editing.useCustomDuration && (
                          <CustomDurationFields
                            hours={editing.customHours}
                            minutes={editing.customMinutes}
                            onHours={(customHours) => setEditing(prev => (prev ? { ...prev, customHours } : prev))}
                            onMinutes={(customMinutes) => setEditing(prev => (prev ? { ...prev, customMinutes } : prev))}
                            note="U sezení se zobrazí, že jde o vlastní nastavenou dobu; naměřená se zachová."
                          />
                        )}
                      </div>
                      <div className="flex gap-2 items-center">
                        <button type="button" disabled={savingEdit} onClick={() => void handleEditSave(session)} className="disabled:opacity-50 px-3 py-1 rounded-md bg-[var(--accent)] text-white text-xs font-bold">Uložit</button>
                        <button type="button" onClick={() => requestLeave(() => setEditing(null))} className="px-3 py-1 rounded-md border border-[var(--accent)]/40 text-xs">Zrušit</button>
                        <span className="text-xs opacity-60">Ctrl+Enter uloží</span>
                      </div>
                    </div>
                  ) : (
                    <>
                      {session.scenes.length > 0 && (
                        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                          <span className="opacity-60">🎬 Scény:</span>
                          {session.scenes.map(title => (
                            <span key={title} className="px-1.5 py-0.5 rounded border border-[var(--accent)]/30 bg-black/40">
                              {title}{scenes.find(s => s.title === title)?.adult ? ' 🔞' : ''}
                            </span>
                          ))}
                        </div>
                      )}
                      {session.description && <p className="mt-2 whitespace-pre-wrap opacity-85">{session.description}</p>}
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <UnsavedChangesDialog guard={guard} title="Úprava sezení není uložená" />
      {exporting && <SessionsExportModal game={game} sessions={list} onClose={() => setExporting(false)} />}
    </div>
  )
}
