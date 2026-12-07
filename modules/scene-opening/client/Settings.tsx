import { inputClass } from '@solo-rpg/module-sdk/ui'
import type { ModuleSettingsProps } from '@solo-rpg/module-sdk/client'
import { ADULT_STYLE_MARKER, DEFAULT_ADULT_STYLE, DEFAULT_SETTINGS, OpeningSettingsSchema, type OpeningSettings } from '../shared/index.js'
import { buttonClass } from './labels.js'

/** Nastavení modulu v dialogu „Moduly“: text stylu pro 🔞 scény */
export function OpeningSettingsForm({ value, onChange }: ModuleSettingsProps) {
  const parsed = OpeningSettingsSchema.safeParse(value)
  const settings: OpeningSettings = parsed.success ? parsed.data : DEFAULT_SETTINGS
  const update = (patch: Partial<OpeningSettings>) => onChange({ ...settings, ...patch })

  return (
    <div className="flex flex-col gap-2 text-left text-sm text-[var(--text)]">
      <label className="flex flex-col gap-1">
        <span>
          <span className="font-semibold">Styl pro 🔞 scény</span>
          <span className="block opacity-70">
            Zaškrtávátko „Styl pro 🔞 scény“ v dialogu Začátek scény připíše tento text na konec zadání scény. Blok vždy začíná
            řádkem <code>{ADULT_STYLE_MARKER}</code> – podle něj dialog styl v zadání pozná.
          </span>
        </span>
        <textarea
          value={settings.adultStyle}
          onChange={e => update({ adultStyle: e.target.value })}
          rows={14}
          maxLength={4000}
          className={`${inputClass} resize-y font-mono text-xs`}
        />
      </label>
      <div>
        <button type="button" onClick={() => update({ adultStyle: DEFAULT_ADULT_STYLE })} disabled={settings.adultStyle === DEFAULT_ADULT_STYLE} className={buttonClass}>
          Obnovit výchozí text
        </button>
      </div>
    </div>
  )
}
