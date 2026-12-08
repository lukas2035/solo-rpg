import { useState } from 'react'
import { useCampaign, useCampaignActions, useModule, type GeneratorDialogProps } from '@solo-rpg/module-sdk/client'
import { NestedDialog, inputClass } from '@solo-rpg/module-sdk/ui'
import { PROMPT_MAX_LENGTH, type TurnSettings } from '../shared/index.js'
import { buttonClass, parseSettings, primaryButtonClass } from './labels.js'
import { SettingsFields } from './Settings.js'
import { useTurn } from './turnContext.js'

const message = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback)

/** Dialog generátoru „Tah vypravěče“ (docs/ARCHITECTURE_AI_GENERATION.md §9.3): nastavení a ruční spuštění */
export function TurnDialog({ sceneId, close }: GeneratorDialogProps) {
  const turnModule = useModule<TurnSettings>()
  const turn = useTurn()
  const { scenes } = useCampaign()
  const { notify } = useCampaignActions()
  const scene = scenes.find(s => s.id === sceneId)
  const saved = parseSettings(turnModule.settings)

  const [settings, setSettings] = useState<TurnSettings>(saved)
  const [prompt, setPrompt] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const changed = JSON.stringify(settings) !== JSON.stringify(saved)
  const reasons = turn.sceneId === sceneId ? turn.state?.rejectedReasons ?? [] : []
  const hasDraft = turn.sceneId === sceneId && !!turn.state?.draft

  /** Server čte nastavení při běhu – musí být uložené dřív, než se tah spustí */
  const save = async (): Promise<boolean> => {
    if (!changed) return true
    setSaving(true)
    setError(null)
    try {
      await turnModule.saveSettings(settings)
      return true
    } catch (err) {
      setError(message(err, 'Nastavení se nepodařilo uložit.'))
      return false
    } finally {
      setSaving(false)
    }
  }

  const start = async () => {
    if (turn.busy || saving || turn.sceneId !== sceneId) return
    if (!(await save())) return
    if (await turn.run(prompt)) {
      notify('Návrh tahu je nad vstupem scény.')
      close()
    }
  }

  return (
    <NestedDialog onEscape={close}>
      <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" onClick={close}>
        <div
          onClick={e => e.stopPropagation()}
          className="bg-[#111] border-2 border-[var(--accent)]/60 rounded-xl p-5 w-[640px] max-w-full max-h-full overflow-y-auto flex flex-col gap-4 text-left text-sm text-[var(--text)]"
        >
          <h2 className="text-lg font-bold text-[var(--accent)]">🗣️ Tah vypravěče{scene ? ` – ${scene.title}` : ''}</h2>

          <SettingsFields settings={settings} onChange={setSettings} />

          <label className="flex flex-col gap-1">
            <span>
              <span className="font-semibold">Pokyn pro tento tah</span>
              <span className="block text-xs opacity-60">Nepovinné – co se má v tomto kroku stát. Neukládá se.</span>
            </span>
            <textarea value={prompt} onChange={e => setPrompt(e.target.value)} rows={3} maxLength={PROMPT_MAX_LENGTH} className={`${inputClass} resize-y`} />
          </label>

          {reasons.length > 0 && (
            <div className="flex flex-col gap-1">
              <span className="font-semibold">Důvody odmítnutí, které AI dostane</span>
              <ul className="list-disc pl-5 text-xs opacity-80">
                {reasons.map((r, i) => <li key={i}>{r}</li>)}
              </ul>
              <div>
                <button type="button" onClick={() => void turn.clearReasons()} disabled={turn.busy} className={buttonClass}>
                  Vymazat důvody
                </button>
              </div>
            </div>
          )}

          {hasDraft && <p className="text-xs text-amber-300">Scéna má rozpracovaný návrh – nový tah ho nahradí.</p>}
          {error && <div className="px-3 py-2 rounded-lg bg-red-900/70 border border-red-500 text-red-100">{error}</div>}

          <div className="flex items-center gap-2 justify-end">
            <button type="button" onClick={close} className={buttonClass}>
              Zavřít
            </button>
            <button type="button" onClick={() => void save()} disabled={!changed || saving} className={buttonClass}>
              Uložit nastavení
            </button>
            <button type="button" onClick={() => void start()} disabled={turn.busy || saving || turn.sceneId !== sceneId} className={primaryButtonClass}>
              {turn.busy ? 'Píše…' : 'Spustit tah'}
            </button>
          </div>
        </div>
      </div>
    </NestedDialog>
  )
}
