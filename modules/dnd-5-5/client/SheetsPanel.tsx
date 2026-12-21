import { useEffect, useState } from 'react'
import { useCampaign, useCampaignActions } from '@solo-rpg/module-sdk/client'
import { inputClass } from '@solo-rpg/module-sdk/ui'
import { adjustHp, ddbCharacterId, isConnected, openSheets, useDdbSheets, type DdbSheet } from './ddbBridge.js'
import { buttonClass, parseCount, primaryButtonClass } from './format.js'

/** Panel 📜 Sheety – HP a AC postav ze sheetů D&D Beyond a úprava HP přes most (userscript) */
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
    <div className="p-3 flex flex-col gap-3">
      {disconnected.length > 0 && (
        <button type="button" onClick={() => open(disconnected.map(c => c.character.link as string))} className={primaryButtonClass}
          title="Otevře sheety v tabech prohlížeče; userscript v Tampermonkey je pak propojí s tímto panelem">
          Otevřít sheety ({disconnected.length})
        </button>
      )}
      {characters.map(({ character, ddbId }) => (
        <SheetRow
          key={character.id}
          name={character.nickname}
          sheet={sheets[ddbId]}
          connected={isConnected(sheets[ddbId], now)}
          onOpen={() => open([character.link as string])}
          onAdjust={async (mode, amount) => {
            try {
              await adjustHp(ddbId, mode, amount)
            } catch (error) {
              notify(error instanceof Error ? error.message : 'HP se nepodařilo změnit.', 'error')
            }
          }}
        />
      ))}
    </div>
  )
}

interface SheetRowProps {
  name: string
  sheet: DdbSheet | undefined
  connected: boolean
  onOpen(): void
  onAdjust(mode: 'damage' | 'heal', amount: number): Promise<void>
}

function SheetRow({ name, sheet, connected, onOpen, onAdjust }: SheetRowProps) {
  const [amount, setAmount] = useState(0)
  const [busy, setBusy] = useState(false)
  const hp = sheet?.state.hp

  const adjust = async (mode: 'damage' | 'heal') => {
    if (amount <= 0) return
    setBusy(true)
    await onAdjust(mode, amount)
    setBusy(false)
    setAmount(0)
  }

  return (
    <div className={`flex flex-col gap-1.5 p-2 rounded-lg border border-[var(--accent)]/25 bg-black/30 ${connected ? '' : 'opacity-60'}`}>
      <div className="flex items-baseline gap-3">
        <span className="font-semibold flex-1 truncate">{name}</span>
        {sheet && (
          <>
            <span className="text-xs tabular-nums" title="Armor Class">AC {sheet.state.ac ?? '–'}</span>
            <span className="text-sm font-semibold tabular-nums" title="Hit Points">
              HP {hp ? `${hp.current ?? '–'}/${hp.max ?? '–'}` : '0 / smrt?'}
              {hp && hp.temp > 0 && <span className="text-cyan-300"> +{hp.temp}</span>}
            </span>
          </>
        )}
        {!connected && <button type="button" onClick={onOpen} className={buttonClass}>Otevřít sheet</button>}
      </div>
      {connected && (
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
      )}
    </div>
  )
}
