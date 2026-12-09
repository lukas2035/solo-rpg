import { useState } from 'react'
import { useCampaign } from '@solo-rpg/module-sdk/client'
import { NestedDialog } from '@solo-rpg/module-sdk/ui'
import { buttonClass, primaryButtonClass } from './labels.js'

interface NoAiCharacterDialogProps {
  /** Celá jména postav scény */
  characters: string[]
  /** OK: vybrané postavy označí jako hrané AI (prázdný výběr = beze změny) a spustí tah; chybu ukáže dialog */
  onConfirm(selected: string[]): Promise<void>
  onCancel(): void
}

/** Upozornění před tahem: ve scéně nehraje AI žádnou postavu – hráč ji může rovnou označit, pokračovat, nebo zrušit */
export function NoAiCharacterDialog({ characters, onConfirm, onCancel }: NoAiCharacterDialogProps) {
  const { setup } = useCampaign()
  const [selected, setSelected] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const label = (name: string) => {
    const character = setup.characters.find(c => c.name === name)
    return character ? (character.nickname === name ? name : `${character.nickname} (${name})`) : name
  }
  const toggle = (name: string) => setSelected(list => (list.includes(name) ? list.filter(n => n !== name) : [...list, name]))
  const cancel = () => {
    if (!saving) onCancel()
  }
  const confirm = async () => {
    if (saving) return
    setSaving(true)
    setError(null)
    try {
      await onConfirm(selected)
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Postavy se nepodařilo označit.')
      setSaving(false)
    }
  }

  return (
    <NestedDialog onEscape={cancel}>
      <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" onClick={cancel}>
        <div
          onClick={e => e.stopPropagation()}
          className="bg-[#111] border-2 border-amber-400/70 rounded-xl p-5 w-[520px] max-w-full max-h-full overflow-y-auto flex flex-col gap-4 text-left text-sm text-[var(--text)]"
        >
          <h2 className="text-lg font-bold text-amber-300">⚠️ Ve scéně nehraje AI žádnou postavu</h2>
          <p>
            Vypravěč odehraje jen svět a vedlejší postavy. Za postavy scény mluvit nebude – všechny hraješ ty.
          </p>

          {characters.length > 0 ? (
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-1">Chceš, aby některou hrála AI? Označ ji:</legend>
              <div className="flex flex-wrap gap-1.5">
                {characters.map(name => {
                  const on = selected.includes(name)
                  return (
                    <button
                      key={name}
                      type="button"
                      onClick={() => toggle(name)}
                      disabled={saving}
                      aria-pressed={on}
                      className={`px-2.5 py-1 rounded-full border text-xs font-semibold transition-all cursor-pointer disabled:cursor-default ${
                        on
                          ? 'border-[var(--accent)] bg-[var(--accent)]/25 text-white'
                          : 'border-[var(--accent)]/30 opacity-60 hover:opacity-100 hover:border-[var(--accent)]/70'
                      }`}
                    >
                      {on ? '🤖 ' : ''}{label(name)}
                    </button>
                  )
                })}
              </div>
              <span className="text-xs opacity-60">Označení se uloží ke scéně (jde změnit v dialogu scény u výběru postav – 🤖). Bez označení tah proběhne tak, jak je.</span>
            </fieldset>
          ) : (
            <p className="text-xs opacity-60">Scéna nemá žádné postavy – přidat je můžeš v nastavení scény.</p>
          )}

          {error && <div className="px-3 py-2 rounded-lg bg-red-900/70 border border-red-500 text-red-100">{error}</div>}

          <div className="flex items-center gap-2 justify-end">
            <button type="button" onClick={cancel} disabled={saving} className={buttonClass}>
              Zrušit
            </button>
            <button type="button" autoFocus onClick={() => void confirm()} disabled={saving} className={primaryButtonClass}>
              {saving ? 'Ukládám…' : 'OK'}
            </button>
          </div>
        </div>
      </div>
    </NestedDialog>
  )
}
