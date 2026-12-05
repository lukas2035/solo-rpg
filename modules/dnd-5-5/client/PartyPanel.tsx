import { useState } from 'react'
import { useCampaign, useCampaignActions } from '@solo-rpg/module-sdk/client'
import { inputClass } from '@solo-rpg/module-sdk/ui'
import {
  MAX_LEVEL,
  clampXpToLevel,
  isLevelUpPending,
  levelProgress,
  minXpForLevel,
  nextLevelXp,
  type Sheet,
  type XpLogItem,
} from '../shared/index.js'
import { buttonClass, formatXp, linkButtonClass, parseCount, primaryButtonClass } from './format.js'
import { useParty, type PartyMember } from './partyContext.js'
import { Portrait, ProgressBar } from './ui.js'
import { XpDialog, type XpDialogTarget } from './XpDialog.js'

const HISTORY_LIMIT = 50
const LEVELS = Array.from({ length: MAX_LEVEL }, (_, i) => i + 1)

const errorMessage = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback)

/** Panel 🛡️ Družina (docs/TASK_MODULE_DND.md §6.1) */
export function PartyPanel() {
  const party = useParty()
  const { setup } = useCampaign()
  const { notify } = useCampaignActions()
  const [xpFor, setXpFor] = useState<PartyMember | 'party' | null>(null)
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [passiveOpen, setPassiveOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)

  const xpMode = party.leveling === 'xp'
  const active = party.members.filter(m => m.sheet.active)
  const passive = party.members.filter(m => !m.sheet.active)
  const candidates = setup.characters.filter(c => !party.sheets[c.id])

  const run = async (action: () => Promise<void>, fallback: string) => {
    try {
      await action()
    } catch (error) {
      notify(errorMessage(error, fallback), 'error')
    }
  }

  const save = (member: PartyMember, sheet: Sheet) => run(() => party.saveSheet(member.character.id, sheet), 'Postavu se nepodařilo uložit.')

  const remove = (member: PartyMember) => {
    if (!window.confirm(`Odebrat postavu „${member.character.nickname}“ ze správy modulu D&D 5.5? Smaže se její úroveň a XP (historie XP zůstane).`)) return
    void run(() => party.removeSheet(member.character.id), 'Postavu se nepodařilo odebrat.')
  }

  const row = (member: PartyMember) =>
    editing === member.character.id ? (
      <MemberEditor
        key={member.character.id}
        member={member}
        xpMode={xpMode}
        onCancel={() => setEditing(null)}
        onSave={async sheet => {
          await save(member, sheet)
          setEditing(null)
        }}
      />
    ) : (
      <MemberRow
        key={member.character.id}
        member={member}
        xpMode={xpMode}
        onXp={() => setXpFor(member)}
        onLevelUp={() => void save(member, { ...member.sheet, level: Math.min(MAX_LEVEL, member.sheet.level + 1) })}
        onToggleActive={() => void save(member, { ...member.sheet, active: !member.sheet.active })}
        onEdit={() => setEditing(member.character.id)}
        onRemove={() => remove(member)}
      />
    )

  const xpTarget: XpDialogTarget | null =
    xpFor === null ? null : xpFor === 'party' ? { kind: 'party', count: active.length } : { kind: 'character', name: xpFor.character.nickname }

  if (!party.loaded) return <p className="p-3 opacity-70">Načítám družinu…</p>
  if (party.error) {
    return (
      <div className="p-3 flex flex-col gap-2 items-start">
        <p className="text-red-300">{party.error}</p>
        <button type="button" onClick={() => void party.reload()} className={buttonClass}>Zkusit znovu</button>
      </div>
    )
  }

  return (
    <div className="p-3 flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        {xpMode && (
          <button
            type="button"
            onClick={() => setXpFor('party')}
            disabled={active.length === 0}
            title={active.length === 0 ? 'V družině není žádná aktivní postava' : 'Přidat XP aktivním postavám rovným dílem'}
            className={primaryButtonClass}
          >
            + XP družině
          </button>
        )}
        <button type="button" onClick={() => setAdding(a => !a)} disabled={candidates.length === 0 && !adding} className={buttonClass}
          title={candidates.length === 0 ? 'Všechny postavy kampaně už modul spravuje' : undefined}>
          {adding ? 'Zavřít přidání' : '+ Přidat postavu'}
        </button>
      </div>

      {adding && candidates.length > 0 && (
        <AddMemberForm
          candidates={candidates}
          xpMode={xpMode}
          onCancel={() => setAdding(false)}
          onAdd={async (characterId, sheet) => {
            await run(() => party.saveSheet(characterId, sheet), 'Postavu se nepodařilo přidat.')
            setAdding(false)
          }}
        />
      )}

      {party.members.length === 0 && !adding && (
        <p className="opacity-70">Družina je prázdná. Přidej postavy kampaně, jejichž úroveň{xpMode ? ' a XP' : ''} má modul spravovat.</p>
      )}

      {active.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="text-xs uppercase tracking-wide opacity-60">Aktivní ({active.length})</h3>
          {active.map(row)}
        </section>
      )}
      {party.members.length > 0 && active.length === 0 && <p className="opacity-70 text-xs">Žádná postava není aktivní.</p>}

      {passive.length > 0 && (
        <section className="flex flex-col gap-2">
          <button type="button" onClick={() => setPassiveOpen(o => !o)} className="text-left text-xs uppercase tracking-wide opacity-60 hover:opacity-100">
            {passiveOpen ? '▾' : '▸'} Pasivní ({passive.length})
          </button>
          {passiveOpen && passive.map(row)}
        </section>
      )}

      {xpMode && (
        <section className="flex flex-col gap-2 border-t border-[var(--accent)]/20 pt-2">
          <button type="button" onClick={() => setHistoryOpen(o => !o)} className="text-left text-xs uppercase tracking-wide opacity-60 hover:opacity-100">
            {historyOpen ? '▾' : '▸'} Historie XP ({party.log.length})
          </button>
          {historyOpen && (
            <XpHistory items={party.log.slice(0, HISTORY_LIMIT)} hidden={Math.max(0, party.log.length - HISTORY_LIMIT)}
              onRevert={item => run(() => party.revert(item.id), 'Přidání XP se nepodařilo vrátit.')} />
          )}
        </section>
      )}

      {xpTarget && xpFor && (
        <XpDialog
          target={xpTarget}
          onClose={() => setXpFor(null)}
          onConfirm={async (total, note) => {
            await party.grant(
              xpFor === 'party'
                ? { target: 'party', total, kind: 'party', note }
                : { target: { characterId: xpFor.character.id }, total, kind: 'character', note },
            )
          }}
        />
      )}
    </div>
  )
}

interface MemberRowProps {
  member: PartyMember
  xpMode: boolean
  onXp(): void
  onLevelUp(): void
  onToggleActive(): void
  onEdit(): void
  onRemove(): void
}

function MemberRow({ member, xpMode, onXp, onLevelUp, onToggleActive, onEdit, onRemove }: MemberRowProps) {
  const { character, sheet } = member
  const next = nextLevelXp(sheet.level)
  const levelUp = xpMode && isLevelUpPending(sheet)
  const canLevelUp = sheet.level < MAX_LEVEL && (!xpMode || levelUp)

  return (
    <div className={`flex gap-2 p-2 rounded-lg border ${levelUp ? 'border-amber-400/70 bg-amber-950/30' : 'border-[var(--accent)]/25 bg-black/30'} ${sheet.active ? '' : 'opacity-75'}`}>
      <Portrait character={character} />
      <div className="flex-1 min-w-0 flex flex-col gap-1">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-semibold truncate" title={character.name}>{character.nickname}</span>
          <span className="text-xs opacity-70 whitespace-nowrap">úroveň {sheet.level}</span>
          {levelUp && <span className="px-1.5 rounded bg-amber-400 text-black text-[10px] font-bold tracking-wide">LEVEL UP</span>}
        </div>
        {xpMode && (
          <>
            <div className="text-xs opacity-80 tabular-nums">
              {formatXp(sheet.xp)} / {next === null ? 'max. úroveň' : `${formatXp(next)} XP`}
            </div>
            <ProgressBar value={levelProgress(sheet)} highlight={levelUp} />
          </>
        )}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-0.5">
          {xpMode && sheet.active && <button type="button" onClick={onXp} className={buttonClass}>+ XP</button>}
          {canLevelUp && (
            <button type="button" onClick={onLevelUp} className={levelUp ? `${buttonClass} border-amber-400 text-amber-200` : buttonClass}>
              Zvýšit úroveň
            </button>
          )}
          <button type="button" onClick={onToggleActive} className={linkButtonClass}
            title={sheet.active ? 'Pasivní postava nedostává XP družiny a nepočítá se do obtížnosti' : 'Vrátit mezi aktivní postavy'}>
            {sheet.active ? 'Do pasivních' : 'Do aktivních'}
          </button>
          <button type="button" onClick={onEdit} className={linkButtonClass}>Upravit</button>
          <button type="button" onClick={onRemove} className="text-xs text-red-300 hover:underline">Odebrat</button>
        </div>
      </div>
    </div>
  )
}

function MemberEditor({ member, xpMode, onSave, onCancel }: { member: PartyMember; xpMode: boolean; onSave(sheet: Sheet): Promise<void>; onCancel(): void }) {
  const [level, setLevel] = useState(member.sheet.level)
  const [xp, setXp] = useState(member.sheet.xp)
  const levelChanged = level !== member.sheet.level
  const finalXp = xpMode && levelChanged ? clampXpToLevel(level, xp) : xp

  return (
    <form
      onSubmit={e => {
        e.preventDefault()
        void onSave({ ...member.sheet, level, xp: finalXp })
      }}
      className="flex gap-2 p-2 rounded-lg border border-[var(--accent)]/60 bg-black/40"
    >
      <Portrait character={member.character} />
      <div className="flex-1 min-w-0 flex flex-col gap-2">
        <span className="font-semibold truncate">{member.character.nickname}</span>
        <div className="flex flex-wrap gap-2">
          <label className="flex flex-col gap-0.5 text-xs">
            Úroveň
            <select value={level} onChange={e => setLevel(Number(e.target.value))} className={`${inputClass} py-1`}>
              {LEVELS.map(l => <option key={l} value={l}>{l}</option>)}
            </select>
          </label>
          {xpMode && (
            <label className="flex flex-col gap-0.5 text-xs">
              XP
              <input type="text" inputMode="numeric" value={String(xp)} onChange={e => setXp(parseCount(e.target.value))} className={`${inputClass} py-1 w-28 tabular-nums`} />
            </label>
          )}
        </div>
        {xpMode && finalXp !== xp && <p className="text-xs text-amber-300">XP jsou pod minimem úrovně {level} – uloží se {formatXp(finalXp)}.</p>}
        <div className="flex gap-2">
          <button type="submit" className={primaryButtonClass}>Uložit</button>
          <button type="button" onClick={onCancel} className={buttonClass}>Zrušit</button>
        </div>
      </div>
    </form>
  )
}

interface AddMemberFormProps {
  candidates: { id: string; nickname: string; name: string }[]
  xpMode: boolean
  onAdd(characterId: string, sheet: Sheet): Promise<void>
  onCancel(): void
}

function AddMemberForm({ candidates, xpMode, onAdd, onCancel }: AddMemberFormProps) {
  const [characterId, setCharacterId] = useState(candidates[0].id)
  const [level, setLevel] = useState(1)
  const [extra, setExtra] = useState(0)
  const selected = candidates.some(c => c.id === characterId) ? characterId : candidates[0].id
  const xp = minXpForLevel(level) + (xpMode ? extra : 0)

  return (
    <form
      onSubmit={e => {
        e.preventDefault()
        void onAdd(selected, { active: true, level, xp })
      }}
      className="flex flex-col gap-2 p-2 rounded-lg border border-[var(--accent)]/60 bg-black/40"
    >
      <label className="flex flex-col gap-0.5 text-xs">
        Postava kampaně
        <select value={selected} onChange={e => setCharacterId(e.target.value)} className={`${inputClass} py-1`}>
          {candidates.map(c => <option key={c.id} value={c.id}>{c.nickname}{c.nickname !== c.name ? ` (${c.name})` : ''}</option>)}
        </select>
      </label>
      <div className="flex flex-wrap gap-2">
        <label className="flex flex-col gap-0.5 text-xs">
          Úroveň
          <select value={level} onChange={e => setLevel(Number(e.target.value))} className={`${inputClass} py-1`}>
            {LEVELS.map(l => <option key={l} value={l}>{l}</option>)}
          </select>
        </label>
        {xpMode && (
          <label className="flex flex-col gap-0.5 text-xs">
            XP navíc
            <input type="text" inputMode="numeric" value={String(extra)} onChange={e => setExtra(parseCount(e.target.value))} className={`${inputClass} py-1 w-28 tabular-nums`} />
          </label>
        )}
      </div>
      {xpMode && <p className="text-xs opacity-70">Začne s {formatXp(xp)} XP (minimum úrovně {level} je {formatXp(minXpForLevel(level))}).</p>}
      <div className="flex gap-2">
        <button type="submit" className={primaryButtonClass}>Přidat do družiny</button>
        <button type="button" onClick={onCancel} className={buttonClass}>Zrušit</button>
      </div>
    </form>
  )
}

const KIND_LABEL: Record<XpLogItem['data']['kind'], string> = {
  character: '',
  party: '🛡️ Družina',
  encounter: '⚔️ Encounter',
}

function XpHistory({ items, hidden, onRevert }: { items: XpLogItem[]; hidden: number; onRevert(item: XpLogItem): Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null)
  if (items.length === 0) return <p className="text-xs opacity-70">Zatím žádné přidání XP.</p>

  return (
    <ul className="flex flex-col gap-1.5">
      {items.map(item => {
        const { data } = item
        const reverted = data.revertedAt !== null
        const amount = data.grants[0]?.amount ?? 0
        const who = data.grants.map(g => g.characterName).join(', ') || '—'
        const when = new Date(data.createdAt).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })
        return (
          <li key={item.id} className="flex gap-2 items-start text-xs p-1.5 rounded border border-[var(--accent)]/15 bg-black/20">
            <div className={`flex-1 min-w-0 ${reverted ? 'line-through opacity-50' : ''}`}>
              <div className="flex flex-wrap gap-x-2">
                <span className="opacity-60 tabular-nums">{when}</span>
                {KIND_LABEL[data.kind] && <span className="opacity-80">{KIND_LABEL[data.kind]}</span>}
                <span className="font-semibold tabular-nums">
                  +{formatXp(data.total)} XP{data.kind !== 'character' && ` (${data.grants.length} × ${formatXp(amount)})`}
                </span>
              </div>
              <div className="opacity-80 truncate" title={who}>{who}</div>
              {data.note && <div className="opacity-70 italic break-words">{data.note}</div>}
            </div>
            {reverted ? (
              <span className="text-[10px] opacity-60 whitespace-nowrap">vráceno</span>
            ) : (
              <button
                type="button"
                disabled={busy !== null}
                onClick={async () => {
                  if (!window.confirm(`Vrátit přidání ${formatXp(data.total)} XP (${who})?`)) return
                  setBusy(item.id)
                  await onRevert(item)
                  setBusy(null)
                }}
                className={buttonClass}
              >
                {busy === item.id ? '…' : 'Vrátit'}
              </button>
            )}
          </li>
        )
      })}
      {hidden > 0 && <li className="text-xs opacity-60">Starších záznamů: {hidden}</li>}
    </ul>
  )
}
