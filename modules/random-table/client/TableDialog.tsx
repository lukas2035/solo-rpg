import { useState } from 'react'
import { useCampaign, useCampaignActions, useModule, type GeneratorDialogProps } from '@solo-rpg/module-sdk/client'
import { ChipGroup, GenerationTraceButton, NestedDialog, inputClass } from '@solo-rpg/module-sdk/ui'
import {
  DEFAULT_SETTINGS,
  PROMPT_MAX_LENGTH,
  TableSettingsSchema,
  type InterpretResponse,
  type RollResponse,
  type TableResponse,
  type TableSettings,
  type TableSize,
} from '../shared/index.js'
import { SIZE_LABEL, SIZE_OPTIONS, buttonClass, primaryButtonClass, type SizeKey } from './labels.js'

const message = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback)

type Busy = 'table' | 'roll' | 'interpret' | 'insert' | null

/** Dialog generátoru „Náhodná tabulka“ (docs/ARCHITECTURE_AI_GENERATION.md §9.2) */
export function TableDialog({ sceneId, close }: GeneratorDialogProps) {
  const table = useModule<TableSettings>()
  const { scenes } = useCampaign()
  const actions = useCampaignActions()
  const parsed = TableSettingsSchema.safeParse(table.settings)
  const settings = parsed.success ? parsed.data : DEFAULT_SETTINGS
  const scene = scenes.find(s => s.id === sceneId)

  const [prompt, setPrompt] = useState('')
  const [size, setSize] = useState<TableSize>(settings.size)
  const [hidden, setHidden] = useState(settings.hidden)

  const [busy, setBusy] = useState<Busy>(null)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<TableResponse | null>(null)
  const [manual, setManual] = useState('')
  /** Hozeno; u skryté tabulky bez čísla i řádku */
  const [rolled, setRolled] = useState<RollResponse | null>(null)
  const [interpretation, setInterpretation] = useState<{ runId: string; text: string } | null>(null)

  const path = `/scenes/${encodeURIComponent(sceneId)}`
  const tooLong = prompt.length > PROMPT_MAX_LENGTH
  const manualRoll = Number(manual)
  const manualValid = result !== null && Number.isInteger(manualRoll) && manualRoll >= 1 && manualRoll <= result.size

  const reset = () => {
    setResult(null)
    setRolled(null)
    setManual('')
    setInterpretation(null)
    setError(null)
  }

  const generate = async () => {
    if (busy || tooLong || !prompt.trim()) return
    setBusy('table')
    setError(null)
    if (size !== settings.size || hidden !== settings.hidden) table.saveSettings({ ...settings, size, hidden }).catch(() => {})
    try {
      const response = await table.api.request<TableResponse>('POST', `${path}/table`, { prompt, size, hidden })
      reset()
      setResult(response)
    } catch (err) {
      setError(message(err, 'Tabulku se nepodařilo vygenerovat.'))
    } finally {
      setBusy(null)
    }
  }

  const interpret = async (tableRunId: string, roll: number | null) => {
    setBusy('interpret')
    setError(null)
    try {
      const response = await table.api.request<InterpretResponse>('POST', `${path}/interpret`, { tableRunId, roll })
      setInterpretation({ runId: response.runId, text: response.text })
    } catch (err) {
      setError(message(err, 'Výsledek se nepodařilo vyložit.'))
    } finally {
      setBusy(null)
    }
  }

  const roll = async (value: number | null) => {
    if (!result || busy || rolled) return
    setBusy('roll')
    setError(null)
    try {
      const response = await table.api.request<RollResponse>('POST', `${path}/roll`, { tableRunId: result.runId, roll: value })
      setRolled(response)
      setBusy(null)
      // Skrytý výsledek hráč nevidí – vyprávění je jediné, co z hodu dostane
      if (result.hidden) await interpret(result.runId, null)
    } catch (err) {
      setError(message(err, 'Hod se nepodařil.'))
      setBusy(null)
    }
  }

  const insert = async (markdown: string, notice: string) => {
    if (busy || !markdown.trim()) return
    setBusy('insert')
    setError(null)
    try {
      await actions.insertIntoScene({ markdown: markdown.trim() })
      actions.notify(notice)
      close()
    } catch (err) {
      setError(message(err, 'Text se nepodařilo vložit do scény.'))
      setBusy(null)
    }
  }

  return (
    <NestedDialog onEscape={close}>
      <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" onClick={close}>
        <div
          onClick={e => e.stopPropagation()}
          className="bg-[#111] border-2 border-[var(--accent)]/60 rounded-xl p-5 w-[720px] max-w-full max-h-full overflow-y-auto flex flex-col gap-4 text-left text-sm text-[var(--text)]"
        >
          <h2 className="text-lg font-bold text-[var(--accent)]">🎲 Náhodná tabulka{scene ? ` – ${scene.title}` : ''}</h2>

          {!result && (
            <>
              <label className="flex flex-col gap-1">
                <span>
                  <span className="font-semibold">Na co se tabulka ptá</span>
                  <span className="block text-xs opacity-60">Např. „co najde detektiv v kanceláři skladu“ nebo „jak zareaguje stráž na úplatek“.</span>
                </span>
                <textarea value={prompt} onChange={e => setPrompt(e.target.value)} rows={3} autoFocus className={`${inputClass} resize-y`} />
                {tooLong && <span className="text-xs text-amber-300">Zadání je delší než {PROMPT_MAX_LENGTH} znaků ({prompt.length}) – zkrať ho.</span>}
              </label>

              <ChipGroup<SizeKey> label="Počet možností" options={SIZE_OPTIONS} value={String(size) as SizeKey} labels={SIZE_LABEL} onChange={v => setSize(Number(v) as TableSize)} />

              <label className="flex items-center gap-2 cursor-pointer" title="Tabulku ani výsledek hodu neuvidíš – výsledek se zapíše do skryté paměti scény a AI ho vypráví">
                <input type="checkbox" checked={hidden} onChange={e => setHidden(e.target.checked)} />
                Skrytá tabulka (uvidíš jen vyprávění)
              </label>
            </>
          )}

          {result && (
            <div className="flex flex-col gap-2">
              <span className="text-xs opacity-60">Otázka: {prompt.trim()}</span>
              {result.rows ? (
                <ol className="flex flex-col gap-0.5">
                  {result.rows.map((row, i) => (
                    <li
                      key={i}
                      className={`flex gap-2 px-2 py-1 rounded-md ${rolled?.roll === i + 1 ? 'bg-[var(--accent)]/25 border border-[var(--accent)] text-white' : 'border border-transparent'}`}
                    >
                      <span className="w-6 shrink-0 text-right font-semibold opacity-70">{i + 1}.</span>
                      <span>{row}</span>
                    </li>
                  ))}
                </ol>
              ) : (
                <div className="px-3 py-2 rounded-lg border border-[var(--accent)]/30 bg-black/40">
                  🔒 Tabulka má {result.size} skrytých řádků – uvidíš jen vyprávění výsledku.
                </div>
              )}

              {!rolled ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span>Hod:</span>
                  <input
                    type="number"
                    min={1}
                    max={result.size}
                    value={manual}
                    onChange={e => setManual(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter' && manualValid) void roll(manualRoll) }}
                    placeholder={`1–${result.size}`}
                    className={`${inputClass} w-20`}
                  />
                  <button type="button" onClick={() => void roll(manualRoll)} disabled={busy !== null || !manualValid} className={buttonClass} title="Číslo, které ti padlo na vlastní kostce">
                    Použít
                  </button>
                  <button type="button" onClick={() => void roll(null)} disabled={busy !== null} className={buttonClass} title={`Hodí k${result.size}`}>
                    {busy === 'roll' ? 'Házím…' : `🎲 Hodit k${result.size}`}
                  </button>
                </div>
              ) : rolled.row !== null ? (
                <span className="font-semibold">Padlo {rolled.roll}: {rolled.row}</span>
              ) : (
                <span className="opacity-80">Hozeno – výsledek je ve skryté paměti scény 🔒.</span>
              )}
            </div>
          )}

          {error && <div className="px-3 py-2 rounded-lg bg-red-900/70 border border-red-500 text-red-100">{error}</div>}

          {busy === 'interpret' && !interpretation && <span className="opacity-60">Vykládám výsledek…</span>}

          {interpretation && (
            <div className="flex flex-col gap-1">
              <span className="font-semibold">Výklad</span>
              <textarea
                value={interpretation.text}
                onChange={e => setInterpretation({ ...interpretation, text: e.target.value })}
                rows={8}
                className={`${inputClass} resize-y`}
              />
              <span className="text-xs opacity-60">Text můžeš před vložením upravit.</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 justify-end">
            {result && <GenerationTraceButton runId={result.runId} />}
            {interpretation && <GenerationTraceButton runId={interpretation.runId} />}
            <button type="button" onClick={close} className={buttonClass}>
              Zavřít
            </button>
            {!result && (
              <button type="button" onClick={() => void generate()} disabled={busy !== null || tooLong || !prompt.trim()} className={primaryButtonClass}>
                {busy === 'table' ? 'Generuji…' : 'Generovat'}
              </button>
            )}
            {result && (
              <button type="button" onClick={reset} disabled={busy !== null} className={buttonClass} title="Zpět k zadání – otázka i volby zůstanou">
                Nová tabulka
              </button>
            )}
            {result && rolled && (
              <button
                type="button"
                onClick={() => void interpret(result.runId, rolled.roll)}
                disabled={busy !== null}
                className={interpretation || result.hidden ? buttonClass : primaryButtonClass}
              >
                {busy === 'interpret' ? 'Vykládám…' : interpretation || result.hidden ? 'Znovu vyložit' : 'Vyložit pomocí AI'}
              </button>
            )}
            {result && rolled?.row && !interpretation && (
              <button type="button" onClick={() => void insert(rolled.row ?? '', 'Řádek tabulky je vložený do scény.')} disabled={busy !== null} className={buttonClass}>
                Vložit řádek do scény
              </button>
            )}
            {interpretation && (
              <button
                type="button"
                onClick={() => void insert(interpretation.text, 'Výklad je vložený do scény.')}
                disabled={busy !== null || !interpretation.text.trim()}
                className={primaryButtonClass}
              >
                {busy === 'insert' ? 'Vkládám…' : 'Vložit do scény'}
              </button>
            )}
          </div>
        </div>
      </div>
    </NestedDialog>
  )
}
