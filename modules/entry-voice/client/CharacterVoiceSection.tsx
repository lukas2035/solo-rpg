import { useEffect, useState } from 'react'
import { useFormSubmit, useModule, type SlotProps } from '@solo-rpg/module-sdk/client'
import { inputClass } from '@solo-rpg/module-sdk/ui'
import type { CharacterVoice, SpeechAiOption } from '../shared/index.js'
import { useVoice } from './voiceContext.js'

/** Hlavní hlas postavy / alternativní hlas (ve scéně se přepíná v 🎭 Hlasy) */
type VoiceKey = 'characterVoice' | 'characterAltVoice'
const voicePath = (key: VoiceKey, characterId: string) => `/data/${key}?entity=${encodeURIComponent(characterId)}`

/**
 * Slot `entity.form`: hlasová AI, kterou se namlouvají repliky postavy, a alternativní hlas pro scény, kde ji hráč
 * v 🎭 Hlasy přepne; ukládá se s formulářem postavy
 */
export function CharacterVoiceSection({ kind, entityId, form }: SlotProps['entity.form']) {
  const { api } = useModule()
  const { reloadAltVoices } = useVoice()
  /** Nabídka hlasových AI a uložené hlasy postavy; null = načítá se */
  const [loaded, setLoaded] = useState<{ ais: SpeechAiOption[]; saved: Record<VoiceKey, string> } | null>(null)
  /** Hlasy, kterými hráč hýbal; '' = výchozí hlas modulu / bez alternativního hlasu */
  const [draft, setDraft] = useState<Partial<Record<VoiceKey, string>>>({})

  useEffect(() => {
    if (kind !== 'character') return
    let cancelled = false
    const saved = (key: VoiceKey) =>
      entityId ? api.request<CharacterVoice | null>('GET', voicePath(key, entityId)).catch(() => null) : Promise.resolve(null)
    void Promise.all([
      api.request<SpeechAiOption[]>('GET', '/speech-ais').catch(() => []),
      saved('characterVoice'),
      saved('characterAltVoice'),
    ]).then(([ais, main, alt]) => {
      if (!cancelled) setLoaded({ ais, saved: { characterVoice: main?.ai ?? '', characterAltVoice: alt?.ai ?? '' } })
    })
    return () => { cancelled = true }
  }, [api, kind, entityId])

  useFormSubmit(form, async id => {
    const keys = Object.keys(draft) as VoiceKey[]
    for (const key of keys) {
      const value = draft[key]
      if (value) await api.request<CharacterVoice>('PUT', voicePath(key, id), { ai: value } satisfies CharacterVoice)
      else if (entityId) await api.request<void>('DELETE', voicePath(key, id))
    }
    if (keys.length) reloadAltVoices()
  })

  if (kind !== 'character' || !loaded) return null

  const select = (key: VoiceKey, empty: string) => {
    const current = draft[key] ?? loaded.saved[key]
    // Uložená AI mezitím mohla zmizet z nastavení AI – namlouvá se pak výchozím hlasem
    const missing = current !== '' && !loaded.ais.some(ai => ai.id === current)
    return (
      <select value={current} onChange={e => setDraft(d => ({ ...d, [key]: e.target.value }))} className={`${inputClass} py-1`}>
        <option value="">{empty}</option>
        {loaded.ais.map(ai => (
          <option key={ai.id} value={ai.id}>{ai.name} – {ai.voice}</option>
        ))}
        {missing && <option value={current}>⚠️ Smazaná hlasová AI – namlouvá se výchozím hlasem</option>}
      </select>
    )
  }

  return (
    <div className="flex flex-col gap-2 text-left text-sm text-[var(--text)] p-3 rounded-lg border border-[var(--accent)]/30">
      <label className="flex flex-col gap-1">
        <span className="font-semibold">🔊 Hlas postavy</span>
        {select('characterVoice', 'Výchozí hlas (podle použití „Namlouvání replik“ v 🧠)')}
        <span className="text-xs opacity-60">Hlasová AI, kterou modul Namlouvání replik čte repliky této postavy. Nahrávky namluvené dřív se nemění.</span>
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-semibold">🎭 Alternativní hlas</span>
        {select('characterAltVoice', 'Žádný')}
        <span className="text-xs opacity-60">
          Druhý hlas pro vybrané scény: ve scéně ho zapneš tlačítkem 🎭 Hlasy. Nahrávky hlavního hlasu zůstanou uložené
          a po přepnutí zpět se hrají zase ony.
        </span>
      </label>
    </div>
  )
}
