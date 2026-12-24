import { useState } from 'react'
import { useCampaign, useModule } from '@solo-rpg/module-sdk/client'
import { inputClass } from '@solo-rpg/module-sdk/ui'
import type { SceneMeta } from '@solo-rpg/shared'
import { BRIEF_MAX_LENGTH, parseSettings } from '../shared/index.js'
import { useGamebook } from './gamebookContext.js'
import { boxClass, previousSceneWarning, primaryButtonClass } from './labels.js'

/** Prázdná scéna: zadání, 🔞 a Začít */
export function StartForm({ scene }: { scene: SceneMeta }) {
  const { scenes } = useCampaign()
  const settings = parseSettings(useModule().settings)
  const { activity, view, start } = useGamebook()
  const [brief, setBrief] = useState(scene.aiPrompt)
  const [adult, setAdult] = useState(scene.adult)
  const writing = !!activity || !!view?.running
  const warning = settings.summaryCount > 0 ? previousSceneWarning(scenes, scene) : null

  return (
    <form
      onSubmit={e => {
        e.preventDefault()
        if (!writing) start({ brief: brief.trim(), adult })
      }}
      className={boxClass}
    >
      <label className="flex flex-col gap-1">
        <span>
          <span className="font-semibold">📖 Zadání scény</span>
          <span className="block text-xs opacity-60">O co jde, atmosféra, čeho chceš dosáhnout.</span>
        </span>
        <textarea
          value={brief}
          onChange={e => setBrief(e.target.value)}
          disabled={writing}
          rows={4}
          maxLength={BRIEF_MAX_LENGTH}
          className={`${inputClass} resize-y`}
        />
      </label>
      {warning && <p className="text-xs text-yellow-200">⚠️ {warning}</p>}
      <div className="flex flex-wrap items-center gap-4">
        <label title="Scéna obsahuje obsah pro dospělé – píše ji AI přiřazená použití „Gamebook 🔞“" className="flex items-center gap-2 cursor-pointer">
          <input type="checkbox" checked={adult} disabled={writing} onChange={e => setAdult(e.target.checked)} />
          🔞 pro dospělé
        </label>
        <button type="submit" disabled={writing} className={`${primaryButtonClass} ml-auto ${writing ? 'animate-pulse' : ''}`}>
          {writing ? 'AI píše…' : 'Začít'}
        </button>
      </div>
    </form>
  )
}
