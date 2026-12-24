import { useEffect, useState } from 'react'
import { useCampaign, useFormSubmit, type SlotProps } from '@solo-rpg/module-sdk/client'
import { inputClass } from '@solo-rpg/module-sdk/ui'
import { NEUTRAL_MAX_LENGTH, type NeutralView } from '../shared/index.js'
import { useGamebookApi } from './api.js'
import { errorMessage } from './labels.js'

/** Slot `scene.form`: neutrální shrnutí – jen u uložené scény 🔞, která má shrnutí */
export function NeutralSummaryField({ sceneId, form }: SlotProps['scene.form']) {
  const { scenes } = useCampaign()
  const scene = scenes.find(s => s.id === sceneId)
  if (!scene?.adult || !scene.summary.trim()) return null
  return <Field key={scene.id} sceneId={scene.id} form={form} />
}

function Field({ sceneId, form }: { sceneId: string; form: SlotProps['scene.form']['form'] }) {
  const api = useGamebookApi()
  const [loaded, setLoaded] = useState<NeutralView | null>(null)
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    api.neutral(sceneId).then(
      view => {
        if (cancelled) return
        setLoaded(view)
        setText(view.text)
      },
      reason => { if (!cancelled) setError(errorMessage(reason, 'Neutrální shrnutí se nepodařilo načíst.')) },
    )
    return () => { cancelled = true }
  }, [api, sceneId])

  useFormSubmit(form, async id => {
    // Bez úpravy se nic neukládá – po změně shrnutí scény vznikne nové samo
    if (loaded && text.trim() !== loaded.text.trim()) await api.saveNeutral(id, text.trim())
  })

  return (
    <label className="flex flex-col gap-1 text-left text-sm text-[var(--text)]">
      <span>
        <span className="font-semibold">📖 Neutrální shrnutí 🔞 scény</span>
        <span className="block text-xs opacity-60">
          Jen tohle se o scéně dozví AI v běžných scénách; plné shrnutí dostanou jen další scény 🔞. Vzniká samo ze shrnutí scény. Když ho smažeš, vytvoří se před dalším tahem znovu.
        </span>
      </span>
      <textarea
        value={text}
        onChange={e => setText(e.target.value)}
        disabled={!loaded}
        rows={3}
        maxLength={NEUTRAL_MAX_LENGTH}
        placeholder={loaded ? '(zatím není)' : 'Načítá se…'}
        className={`${inputClass} resize-y`}
      />
      {loaded && loaded.text && !loaded.current && <span className="text-xs text-yellow-200">Je ze starší verze shrnutí – před dalším tahem se vytvoří znovu.</span>}
      {error && <span className="text-xs text-red-300">{error}</span>}
    </label>
  )
}
