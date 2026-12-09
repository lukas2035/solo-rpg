import { useEffect, useState } from 'react'
import { useFormSubmit, useModule, type SlotProps } from '@solo-rpg/module-sdk/client'
import { inputClass } from '@solo-rpg/module-sdk/ui'
import type { CharacterVoice, SpeechAiOption } from '../shared/index.js'

const voicePath = (characterId: string) => `/data/characterVoice?entity=${encodeURIComponent(characterId)}`

/** Slot `entity.form`: hlasová AI, kterou se namlouvají repliky postavy; ukládá se s formulářem postavy */
export function CharacterVoiceSection({ kind, entityId, form }: SlotProps['entity.form']) {
  const { api } = useModule()
  /** Nabídka hlasových AI a uložený hlas postavy; null = načítá se */
  const [loaded, setLoaded] = useState<{ ais: SpeechAiOption[]; saved: string } | null>(null)
  /** null = hráč výběrem nehýbal (platí uložený); '' = výchozí hlas modulu */
  const [draft, setDraft] = useState<string | null>(null)

  useEffect(() => {
    if (kind !== 'character') return
    let cancelled = false
    void Promise.all([
      api.request<SpeechAiOption[]>('GET', '/speech-ais').catch(() => []),
      entityId ? api.request<CharacterVoice | null>('GET', voicePath(entityId)).catch(() => null) : Promise.resolve(null),
    ]).then(([ais, saved]) => {
      if (!cancelled) setLoaded({ ais, saved: saved?.ai ?? '' })
    })
    return () => { cancelled = true }
  }, [api, kind, entityId])

  useFormSubmit(form, async id => {
    if (draft === null) return
    if (draft) await api.request<CharacterVoice>('PUT', voicePath(id), { ai: draft } satisfies CharacterVoice)
    else if (entityId) await api.request<void>('DELETE', voicePath(id))
  })

  if (kind !== 'character' || !loaded) return null

  const { ais } = loaded
  const current = draft ?? loaded.saved
  // Uložená AI mezitím mohla zmizet z nastavení AI – namlouvá se pak výchozím hlasem
  const missing = current !== '' && !ais.some(ai => ai.id === current)

  return (
    <label className="flex flex-col gap-1 text-left text-sm text-[var(--text)] p-3 rounded-lg border border-[var(--accent)]/30">
      <span className="font-semibold">🔊 Hlas postavy</span>
      <select value={current} onChange={e => setDraft(e.target.value)} className={`${inputClass} py-1`}>
        <option value="">Výchozí hlas (podle použití „Namlouvání replik“ v 🧠)</option>
        {ais.map(ai => (
          <option key={ai.id} value={ai.id}>{ai.name} – {ai.voice}</option>
        ))}
        {missing && <option value={current}>⚠️ Smazaná hlasová AI – namlouvá se výchozím hlasem</option>}
      </select>
      <span className="text-xs opacity-60">Hlasová AI, kterou modul Namlouvání replik čte repliky této postavy. Nahrávky namluvené dřív se nemění.</span>
    </label>
  )
}
