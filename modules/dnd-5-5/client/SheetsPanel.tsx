import { useEffect, useState, type ReactNode } from 'react'
import { useCampaign, useCampaignActions } from '@solo-rpg/module-sdk/client'
import { inputClass } from '@solo-rpg/module-sdk/ui'
import { EMPTY_SHEET_CARD, type SheetCard } from '../shared/index.js'
import {
  adjustHp,
  changeSlot,
  ddbCharacterId,
  isConnected,
  openSheets,
  rescan,
  useDdbSheets,
  type DdbAttack,
  type DdbSheet,
  type DdbSlots,
  type DdbSpell,
} from './ddbBridge.js'
import { buttonClass, linkButtonClass, parseCount, primaryButtonClass } from './format.js'
import { useQueuedData } from './queuedData.js'

/**
 * Panel 📜 Sheety – karty postav ze sheetů D&D Beyond (přes most = userscript): AC, HP s úpravou, sloty kouzel,
 * vybrané útoky a kouzla a seznam všech. Hodí se připnout navrch (📌).
 */
export function SheetsPanel() {
  const { setup } = useCampaign()
  const { notify } = useCampaignActions()
  const sheets = useDdbSheets()
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 10_000)
    return () => window.clearInterval(timer)
  }, [])

  const characters = setup.characters
    .map(c => ({ character: c, ddbId: ddbCharacterId(c.link) }))
    .filter((c): c is { character: typeof c.character; ddbId: string } => c.ddbId !== null)

  const disconnected = characters.filter(c => !isConnected(sheets[c.ddbId], now))

  const open = (links: string[]) => {
    const blocked = openSheets(links)
    if (blocked > 0) notify(`Prohlížeč zablokoval ${blocked} tabů – povol této stránce vyskakovací okna a zkus to znovu.`, 'error')
  }

  if (characters.length === 0) {
    return <p className="p-3 opacity-70">Žádná postava kampaně nemá odkaz na sheet D&D Beyond (nastavíš ho v dialogu postavy).</p>
  }

  return (
    <div className="p-3 flex flex-col gap-3 text-left">
      {disconnected.length > 0 && (
        <button type="button" onClick={() => open(disconnected.map(c => c.character.link as string))} className={primaryButtonClass}
          title="Otevře sheety v tabech prohlížeče; userscript v Tampermonkey je pak propojí s tímto panelem">
          Otevřít sheety ({disconnected.length})
        </button>
      )}
      {characters.map(({ character, ddbId }) => (
        <CharacterCard
          key={character.id}
          characterId={character.id}
          name={character.nickname}
          sheet={sheets[ddbId]}
          connected={isConnected(sheets[ddbId], now)}
          onOpen={() => open([character.link as string])}
          onRescan={() => {
            if (!rescan(ddbId)) notify('Sheet postavy není otevřený – otevři ho tlačítkem v panelu.', 'error')
          }}
          onAdjust={async (mode, amount) => {
            try {
              await adjustHp(ddbId, mode, amount)
            } catch (error) {
              notify(error instanceof Error ? error.message : 'HP se nepodařilo změnit.', 'error')
            }
          }}
          onSlot={async (level, use) => {
            try {
              await changeSlot(ddbId, level, use)
            } catch (error) {
              notify(error instanceof Error ? error.message : 'Slot se nepodařilo změnit.', 'error')
            }
          }}
        />
      ))}
    </div>
  )
}

interface CharacterCardProps {
  characterId: string
  name: string
  sheet: DdbSheet | undefined
  connected: boolean
  onOpen(): void
  onRescan(): void
  onAdjust(mode: 'damage' | 'heal', amount: number): Promise<void>
  onSlot(level: number, use: boolean): Promise<void>
}

function CharacterCard({ characterId, name, sheet, connected, onOpen, onRescan, onAdjust, onSlot }: CharacterCardProps) {
  const card = useQueuedData<SheetCard>('sheet-card', EMPTY_SHEET_CARD, 'Výběr útoků a kouzel se nepodařilo uložit.', characterId)
  const state = sheet?.state
  const hp = state?.hp
  const attacks = state?.attacks ?? []
  const spells = state?.spells ?? []
  const chosen = card.value
  // Dokud není vybraný žádný útok, ukazujeme všechny – u většiny postav jich je pár
  const shownAttacks = chosen.attacks.length === 0 ? attacks : attacks.filter(a => chosen.attacks.includes(a.name))
  const shownSpells = spells.filter(s => chosen.spells.includes(s.name))

  const toggle = (list: 'attacks' | 'spells', itemName: string) =>
    void card.update(current => ({
      ...current,
      [list]: current[list].includes(itemName) ? current[list].filter(n => n !== itemName) : [...current[list], itemName],
    }))

  return (
    <div className={`flex flex-col gap-1.5 p-2 rounded-lg border border-[var(--accent)]/25 bg-black/30 ${connected ? '' : 'opacity-60'}`}>
      <div className="flex items-baseline gap-3">
        <span className="font-semibold flex-1 truncate">{name}</span>
        {state && (
          <>
            <span className="text-xs tabular-nums" title="Armor Class">AC {state.ac ?? '–'}</span>
            <span className="text-sm font-semibold tabular-nums" title="Hit Points">
              HP {hp ? `${hp.current ?? '–'}/${hp.max ?? '–'}` : '0 / smrt?'}
              {hp && hp.temp > 0 && <span className="text-cyan-300"> +{hp.temp}</span>}
            </span>
          </>
        )}
        {connected
          ? <button type="button" onClick={onRescan} className={linkButtonClass} title="Znovu načíst útoky, kouzla a sloty ze sheetu">↻</button>
          : <button type="button" onClick={onOpen} className={buttonClass}>Otevřít sheet</button>}
      </div>

      {connected && <HpForm name={name} onAdjust={onAdjust} />}

      {state?.slots && state.slots.length > 0 && <SlotsRow slots={state.slots} casting={state.casting ?? null} onSlot={connected ? onSlot : null} />}

      {(shownAttacks.length > 0 || shownSpells.length > 0) && (
        <div className="flex flex-col">
          {shownAttacks.map(a => <AttackRow key={`a-${a.name}`} attack={a} />)}
          {shownSpells.map(s => <SpellRow key={`s-${s.name}`} spell={s} />)}
        </div>
      )}

      {state && state.attacks == null && state.spells == null && (
        <p className="text-xs opacity-60">Útoky a kouzla zatím nepřišly – aktualizuj userscript na verzi 1.1 nebo klikni na ↻.</p>
      )}

      {(attacks.length > 0 || spells.length > 0) && (
        <details className="text-xs">
          <summary className="cursor-pointer opacity-70 hover:opacity-100 select-none">
            Vše (útoky {attacks.length}, kouzla {spells.length}) – ★ přidá na kartu
          </summary>
          <AllItems attacks={attacks} spells={spells} chosen={chosen} onToggle={toggle} />
        </details>
      )}
    </div>
  )
}

function HpForm({ name, onAdjust }: { name: string; onAdjust: CharacterCardProps['onAdjust'] }) {
  const [amount, setAmount] = useState(0)
  const [busy, setBusy] = useState(false)

  const adjust = async (mode: 'damage' | 'heal') => {
    if (amount <= 0) return
    setBusy(true)
    await onAdjust(mode, amount)
    setBusy(false)
    setAmount(0)
  }

  return (
    <form
      className="flex items-center gap-1.5"
      onSubmit={e => {
        e.preventDefault()
        void adjust('damage')
      }}
    >
      <input
        type="text"
        inputMode="numeric"
        value={amount === 0 ? '' : String(amount)}
        onChange={e => setAmount(parseCount(e.target.value, 999))}
        placeholder="HP"
        aria-label={`Úprava HP – ${name}`}
        className={`${inputClass} py-1 w-16 tabular-nums`}
      />
      <button type="submit" disabled={busy || amount <= 0} className={`${buttonClass} border-red-400/60 text-red-200`} title="Ubrat HP (Enter)">
        Zranění
      </button>
      <button type="button" onClick={() => void adjust('heal')} disabled={busy || amount <= 0} className={`${buttonClass} border-emerald-400/60 text-emerald-200`} title="Přidat HP">
        Léčení
      </button>
    </form>
  )
}

interface SlotsRowProps {
  slots: DdbSlots[]
  casting: { attack: string; dc: number } | null
  /** null = sheet není připojený, sloty jen ukazujeme */
  onSlot: ((level: number, use: boolean) => Promise<void>) | null
}

/** Sloty kouzel jako v D&D Beyond: ● utracený (klik = vrátit), ○ volný (klik = utratit); utracené jsou vlevo */
function SlotsRow({ slots, casting, onSlot }: SlotsRowProps) {
  const [busy, setBusy] = useState<number | null>(null)

  const click = async (level: number, use: boolean) => {
    if (!onSlot || busy !== null) return
    setBusy(level)
    await onSlot(level, use)
    setBusy(null)
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      {slots.map(s => {
        const free = s.total - s.used
        return (
          <span key={s.level} className={`flex items-center gap-1 ${busy === s.level ? 'animate-pulse' : ''}`}
            title={`Sloty ${s.level}. úrovně: volné ${free} z ${s.total}`}>
            <span className="opacity-60">{s.level}.</span>
            <span className="flex">
              {Array.from({ length: s.total }, (_, i) => {
                const available = i >= s.used
                return (
                  <button
                    key={i}
                    type="button"
                    disabled={!onSlot || busy !== null}
                    onClick={() => void click(s.level, available)}
                    aria-label={available ? `Utratit slot ${s.level}. úrovně` : `Vrátit slot ${s.level}. úrovně`}
                    title={onSlot ? (available ? 'Utratit slot' : 'Vrátit slot') : undefined}
                    className={`px-px leading-none enabled:cursor-pointer enabled:hover:scale-125 transition-transform ${available ? 'opacity-70' : 'text-[var(--accent)]'}`}
                  >
                    {available ? '○' : '●'}
                  </button>
                )
              })}
            </span>
          </span>
        )
      })}
      {casting && <span className="opacity-60 ml-auto tabular-nums">kouzla {casting.attack} · DC {casting.dc}</span>}
    </div>
  )
}

const ACTIVATION: Record<string, string> = { '1A': 'akce', '1BA': 'bonus', '1R': 'reakce' }
const activationLabel = (activation: string) => ACTIVATION[activation] ?? activation
const levelLabel = (level: number) => (level === 0 ? 'cantrip' : `${level}. úr.`)

function ItemRow({ name, sub, hit, damage }: { name: string; sub: string; hit: string; damage: string }) {
  return (
    <div className="grid grid-cols-[1fr_auto_4.5rem] items-baseline gap-2 py-0.5 border-t border-white/5 first:border-t-0">
      <span className="truncate">
        {name}
        {sub && <span className="ml-1.5 text-xs opacity-50">{sub}</span>}
      </span>
      <span className="text-xs font-semibold tabular-nums text-right">{hit}</span>
      <span className="text-xs tabular-nums text-right truncate" title={damage}>{damage}</span>
    </div>
  )
}

const AttackRow = ({ attack }: { attack: DdbAttack }) => (
  <ItemRow name={attack.name} sub={attack.range} hit={attack.toHit} damage={attack.damage} />
)

const SpellRow = ({ spell }: { spell: DdbSpell }) => (
  <ItemRow
    name={spell.name}
    sub={`${levelLabel(spell.level)} · ${activationLabel(spell.activation)} · ${spell.range}`}
    hit={spell.hit}
    damage={spell.damage}
  />
)

interface AllItemsProps {
  attacks: DdbAttack[]
  spells: DdbSpell[]
  chosen: SheetCard
  onToggle(list: 'attacks' | 'spells', name: string): void
}

function AllItems({ attacks, spells, chosen, onToggle }: AllItemsProps) {
  const levels = [...new Set(spells.map(s => s.level))].sort((a, b) => a - b)
  return (
    <div className="mt-1.5 flex flex-col gap-2">
      {attacks.length > 0 && (
        <ItemGroup title="Útoky">
          {attacks.map(a => (
            <Starred key={a.name} on={chosen.attacks.includes(a.name)} onToggle={() => onToggle('attacks', a.name)}>
              <AttackRow attack={a} />
            </Starred>
          ))}
        </ItemGroup>
      )}
      {levels.map(level => (
        <ItemGroup key={level} title={level === 0 ? 'Cantripy' : `${level}. úroveň`}>
          {spells.filter(s => s.level === level).map(s => (
            <Starred key={s.name} on={chosen.spells.includes(s.name)} onToggle={() => onToggle('spells', s.name)}>
              <SpellRow spell={s} />
            </Starred>
          ))}
        </ItemGroup>
      ))}
    </div>
  )
}

function ItemGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <div className="text-[0.65rem] uppercase tracking-wide opacity-50">{title}</div>
      {children}
    </div>
  )
}

function Starred({ on, onToggle, children }: { on: boolean; onToggle(): void; children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-1.5">
      <button type="button" onClick={onToggle} aria-pressed={on} title={on ? 'Odebrat z karty' : 'Přidat na kartu'}
        className={`text-sm leading-none ${on ? 'text-[var(--accent)]' : 'opacity-40 hover:opacity-100'}`}>
        {on ? '★' : '☆'}
      </button>
      <div className="flex-1 min-w-0">{children}</div>
    </div>
  )
}
