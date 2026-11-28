import { useEffect } from 'react'
import type { AiCorrectionSettings, AiModelInfo, AiProviderId, AiSettings } from '@solo-rpg/shared'
import { inputClass } from '../utils/forms'

export type AiModelList = { status: 'loading' } | { status: 'ready'; models: AiModelInfo[] } | { status: 'error'; message: string }

interface AiCorrectionTabProps {
  settings: AiSettings
  value: AiCorrectionSettings
  onChange: (value: AiCorrectionSettings) => void
  /** Katalogy modelů providerů (sdílené se záložkou Provideři) */
  lists: Partial<Record<AiProviderId, AiModelList>>
  onLoadModels: (provider: AiProviderId) => void
}

/**
 * Záložka „Korekce“ dialogu Nastavení AI: zapnutí jazykové korekce textů od AI a volba korektora (provider + model).
 * Korektor dostane text, který vygeneroval vypravěč nebo AI v próze, opraví gramatiku a neexistující slova a do hry
 * se dostane až opravený text. Když korektor selže nebo odmítne, použije se původní text.
 */
export default function AiCorrectionTab({ settings, value, onChange, lists, onLoadModels }: AiCorrectionTabProps) {
  const provider = settings.providers.find(p => p.id === value.provider)
  const list = lists[value.provider]
  const known = list?.status === 'ready' ? list.models.find(m => m.id === value.model.trim()) : undefined
  const isDefault = value.provider === settings.defaultCorrection.provider && value.model.trim() === settings.defaultCorrection.model

  // Katalog modelů zvoleného providera načíst, jakmile je potřeba (první zobrazení záložky / změna providera)
  useEffect(() => {
    if (!list) onLoadModels(value.provider)
  }, [value.provider, list, onLoadModels])

  return (
    <div className="flex flex-col gap-4 text-sm text-[var(--text)]">
      <p className="opacity-80">
        Necenzurované modely píšou dobře, ale občas vyrobí neexistující slovo nebo špatně vyskloňují. Korekce pošle každý
        text, který AI vygeneruje (vypravěč ve hrané scéně, pokračování a přepis v próze), ještě druhému modelu –
        korektorovi. Ten opraví gramatiku, skloňování, pravopis a nesmyslná slova, ale nemění děj, styl ani sílu výrazů.
        Do hry se dostane až opravený text.
      </p>

      <label className="flex items-center gap-3 cursor-pointer select-none rounded-lg border border-[var(--accent)]/30 px-3 py-2">
        <input
          type="checkbox"
          checked={value.enabled}
          onChange={e => onChange({ ...value, enabled: e.target.checked })}
          className="w-4 h-4 accent-cyan-400 cursor-pointer"
        />
        <span>
          <span className="font-semibold text-[var(--accent)]">Opravovat texty od AI korektorem</span>
          <span className="block opacity-70">Každé generování pak znamená dva požadavky na AI – trvá o něco déle a korektor se platí zvlášť.</span>
        </span>
      </label>

      <div className={`flex flex-col gap-3 ${value.enabled ? '' : 'opacity-60'}`}>
        <label className="flex flex-col gap-1">
          Korektor – přes koho se volá
          <select
            value={value.provider}
            onChange={e => {
              const next = e.target.value as AiProviderId
              // Model patří ke katalogu providera – při změně providera nabídnout jeho aktuální model
              onChange({ ...value, provider: next, model: next === settings.defaultCorrection.provider ? settings.defaultCorrection.model : (settings.providers.find(p => p.id === next)?.model ?? '') })
            }}
            className={inputClass}
          >
            {settings.providers.map(p => (
              <option key={p.id} value={p.id}>{p.label}{p.hasApiKey ? '' : ' (chybí API klíč)'}</option>
            ))}
          </select>
        </label>
        {provider && !provider.hasApiKey && (
          <p className="text-amber-300">
            Bez klíče korekce nepoběží – doplň <code>{provider.apiKeyEnv}</code> do <code>solo-rpg-be/.env</code> a restartuj server.
          </p>
        )}

        <label className="flex flex-col gap-1">
          <span className="flex items-center gap-2 flex-wrap">
            Model korektora
            {list?.status === 'loading' && <span className="text-xs opacity-60">načítám katalog…</span>}
            {list?.status === 'ready' && <span className="text-xs opacity-60">{list.models.length} modelů v katalogu – piš a vybírej z nápovědy</span>}
            {!isDefault && (
              <button
                type="button"
                onClick={() => onChange({ ...value, ...settings.defaultCorrection })}
                title={`Vrátit výchozího korektora (${settings.defaultCorrection.model})`}
                className="text-xs px-2 py-0.5 rounded-md border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors cursor-pointer"
              >
                ↩ Výchozí
              </button>
            )}
          </span>
          <input
            type="text"
            list={`ai-correction-models-${value.provider}`}
            value={value.model}
            onChange={e => onChange({ ...value, model: e.target.value })}
            placeholder={settings.defaultCorrection.model}
            spellCheck={false}
            className={`${inputClass} font-mono text-sm`}
          />
          <datalist id={`ai-correction-models-${value.provider}`}>
            {list?.status === 'ready' && list.models.map(m => (
              <option key={m.id} value={m.id}>{m.name !== m.id ? m.name : ''}</option>
            ))}
          </datalist>
          {list?.status === 'error' && <span className="text-xs text-amber-300">{list.message}</span>}
          {known && <span className="text-xs text-emerald-300">✓ {known.name}</span>}
          {list?.status === 'ready' && !known && value.model.trim() && (
            <span className="text-xs text-amber-300">Model „{value.model.trim()}“ v katalogu providera není – zkontroluj id (uložit ho přesto můžeš).</span>
          )}
        </label>
      </div>

      <ul className="list-disc pl-5 opacity-80 flex flex-col gap-1">
        <li>Když korektor selže, odmítne text upravit nebo vrátí něco jiného než opravený text, použije se původní text a hra pokračuje.</li>
        <li>Každá korekce je v záložce „Historie a spotřeba“ jako samostatný požadavek; u neúspěšné je tam celá odpověď korektora.</li>
        <li>Pokyn pro korektora je v souboru <code>solo-rpg-be/prompts/correction-prompt.md</code> a dá se upravit.</li>
      </ul>
    </div>
  )
}
