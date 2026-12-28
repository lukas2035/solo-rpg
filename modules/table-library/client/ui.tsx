import { useState, type ReactNode } from 'react'
import { NestedDialog, inputClass } from '@solo-rpg/module-sdk/ui'
import { allTags, parseTags, sameText } from '../shared/index.js'

export function Dialog({ title, onClose, children, footer }: { title: string; onClose(): void; children: ReactNode; footer: ReactNode }) {
  return (
    <NestedDialog onEscape={onClose}>
      <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
        <div role="dialog" aria-label={title} className="bg-[#111] border-2 border-[var(--accent)]/60 rounded-xl p-5 w-[720px] max-w-full max-h-full flex flex-col gap-4 text-left text-sm text-[var(--text)]">
          <h2 className="text-lg font-bold text-[var(--accent)]">{title}</h2>
          <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-3 pr-1">{children}</div>
          <div className="flex flex-wrap items-center gap-2 justify-end">{footer}</div>
        </div>
      </div>
    </NestedDialog>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span>
        <span className="font-semibold">{label}</span>
        {hint && <span className="block text-xs opacity-60">{hint}</span>}
      </span>
      {children}
    </label>
  )
}

export function ErrorBox({ children }: { children: ReactNode }) {
  return <div role="alert" className="px-3 py-2 rounded-lg bg-red-900/70 border border-red-500 text-red-100 text-sm">{children}</div>
}

export function Warnings({ items }: { items: readonly string[] }) {
  if (!items.length) return null
  return (
    <ul className="px-3 py-2 rounded-lg border border-amber-500/50 bg-amber-900/20 text-xs text-amber-200 flex flex-col gap-1">
      {items.map(item => <li key={item}>⚠️ {item}</li>)}
    </ul>
  )
}

/** Štítky psané čárkou oddělené; známé štítky jde přidat i odebrat klikem */
export function TagsField({ value, known, onChange }: { value: string[]; known: string[]; onChange(tags: string[]): void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const suggestions = allTags([{ tags: known }, { tags: ['Fantasy'] }])
  const toggle = (tag: string) => {
    setDraft(null)
    onChange(value.some(t => sameText(t, tag)) ? value.filter(t => !sameText(t, tag)) : [...value, tag])
  }
  return (
    <div className="flex flex-col gap-1.5">
      <Field label="Štítky" hint="Oddělené čárkou. Bez štítku je tabulka univerzální a nabízí se v každé kampani.">
        <input
          value={draft ?? value.join(', ')}
          onChange={e => { setDraft(e.target.value); onChange(parseTags(e.target.value)) }}
          onBlur={() => setDraft(null)}
          placeholder="Fantasy, D&D"
          className={inputClass}
        />
      </Field>
      <div className="flex flex-wrap gap-1.5">
        {suggestions.map(tag => <Chip key={tag} selected={value.some(t => sameText(t, tag))} onClick={() => toggle(tag)}>{tag}</Chip>)}
      </div>
    </div>
  )
}

export function Chip({ selected, onClick, title, children }: { selected: boolean; onClick(): void; title?: string; children: ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      aria-pressed={selected}
      onClick={onClick}
      className={`px-2.5 py-0.5 rounded-full border text-xs font-semibold transition-colors cursor-pointer ${
        selected ? 'border-[var(--accent)] bg-[var(--accent)]/25 text-white' : 'border-[var(--accent)]/30 opacity-60 hover:opacity-100'
      }`}
    >
      {children}
    </button>
  )
}
