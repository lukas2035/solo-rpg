import type { ModuleSettingsProps } from '@solo-rpg/module-sdk/client'
import { DEFAULT_SETTINGS, DndSettingsSchema, type DndSettings, type LevelingMode } from '../shared/index.js'

const OPTIONS: { value: LevelingMode; label: string; description: string }[] = [
  {
    value: 'xp',
    label: 'Zkušenosti (XP)',
    description: 'Postavy sbírají XP za encountery a za hraní; po dosažení prahu se ukáže LEVEL UP.',
  },
  {
    value: 'milestone',
    label: 'Milníky (milestone)',
    description: 'Úroveň zvyšuješ ručně v důležitých bodech příběhu. Všechno kolem XP se skryje; uložené XP zůstanou.',
  },
]

/** Nastavení modulu v dialogu „Moduly“: způsob postupu na úrovně */
export function DndSettingsForm({ value, onChange }: ModuleSettingsProps) {
  const parsed = DndSettingsSchema.safeParse(value)
  const settings: DndSettings = parsed.success ? parsed.data : DEFAULT_SETTINGS

  return (
    <fieldset className="flex flex-col gap-2 text-left text-sm text-[var(--text)]">
      <legend className="font-semibold mb-1">Postup na úrovně</legend>
      {OPTIONS.map(option => (
        <label key={option.value}
          className={`flex gap-2 items-start p-2 rounded-lg border cursor-pointer ${settings.leveling === option.value ? 'border-[var(--accent)] bg-[var(--accent)]/10' : 'border-[var(--accent)]/25 hover:border-[var(--accent)]/60'}`}>
          <input type="radio" name="dnd-leveling" value={option.value} checked={settings.leveling === option.value}
            onChange={() => onChange({ ...settings, leveling: option.value })} className="mt-1 accent-[var(--accent)]" />
          <span>
            <span className="font-semibold">{option.label}</span>
            <span className="block opacity-70">{option.description}</span>
          </span>
        </label>
      ))}
      <p className="text-xs opacity-70">Při přepnutí z milníků zpět na XP se postavám, které mají méně XP než minimum své úrovně, XP zvednou na toto minimum.</p>
    </fieldset>
  )
}
