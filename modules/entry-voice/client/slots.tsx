import { useAssetUrl, type SlotProps } from '@solo-rpg/module-sdk/client'
import { useVoice } from './voiceContext.js'

const actionClass =
  'px-2 py-0.5 rounded-md border border-[var(--accent)]/50 bg-black/90 text-xs text-[var(--text)] hover:border-[var(--accent)] cursor-pointer disabled:opacity-50 disabled:cursor-wait shadow'

/** Slot `scene.entryActions` (rozkliknutá replika): namluvit / namluvit znovu; při skrytých značkách i přehrát */
export function EntryActions({ sceneId, entryId }: SlotProps['scene.entryActions']) {
  const voice = useVoice()
  if (voice.sceneId !== sceneId) return null
  const recording = voice.recording(entryId)
  const busy = voice.narrating === entryId
  return (
    <>
      {recording && !voice.settings.showBadges && <PlayButton entryId={entryId} assetRef={recording.ref} className={actionClass} />}
      <button
        type="button"
        onClick={() => void voice.narrate(entryId)}
        disabled={voice.narrating !== null}
        title={recording ? 'Namluvit repliku znovu hlasovou AI (stará nahrávka se nahradí)' : 'Namluvit repliku hlasovou AI – nahrávka se uloží k replice'}
        className={`${actionClass} ${busy ? 'animate-pulse' : ''}`}
      >
        🔊 {busy ? 'Namlouvám…' : recording ? 'Namluvit znovu' : 'Namluvit'}
      </button>
    </>
  )
}

/** Slot `scene.entryBadges`: malá značka namluvené repliky, klik přehraje */
export function EntryBadges({ sceneId, entryId }: SlotProps['scene.entryBadges']) {
  const voice = useVoice()
  if (voice.sceneId !== sceneId || !voice.settings.showBadges) return null
  const recording = voice.recording(entryId)
  if (!recording && voice.narrating !== entryId) return null
  if (!recording) return <span className="px-1 rounded-md border border-[var(--accent)]/40 bg-black/80 text-[10px] leading-4 animate-pulse select-none">🔊</span>
  const stale = voice.isStale(entryId)
  return (
    <PlayButton
      entryId={entryId}
      assetRef={recording.ref}
      className={`px-1 rounded-md border bg-black/80 text-[10px] leading-4 cursor-pointer shadow ${stale ? 'border-amber-400/70' : 'border-[var(--accent)]/40 hover:border-[var(--accent)]'}`}
      compact
      stale={stale}
    />
  )
}

function PlayButton({ entryId, assetRef, className, compact, stale }: { entryId: string; assetRef: string; className: string; compact?: boolean; stale?: boolean }) {
  const voice = useVoice()
  const url = useAssetUrl(assetRef)
  const playing = voice.playing === entryId
  const title = `${playing ? 'Zastavit nahrávku' : 'Přehrát namluvenou repliku'}${stale ? ' – text se od namluvení změnil, nahrávka je ze starší verze' : ''}`
  return (
    <button type="button" disabled={!url} onClick={() => url && voice.toggle(entryId, url)} title={title} className={className}>
      {playing ? '⏹' : '▶️'}{compact ? '' : playing ? ' Zastavit' : ' Přehrát'}{stale ? ' ⚠️' : ''}
    </button>
  )
}

const toolbarButtonClass =
  'px-3 py-2 rounded-lg text-sm font-bold whitespace-nowrap cursor-pointer transition-all bg-black/70 text-[var(--accent)] border-2 border-[var(--accent)]/60 hover:border-[var(--accent)] disabled:cursor-wait disabled:opacity-60'
const panelButtonClass =
  'px-3 py-1.5 rounded-lg border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors disabled:opacity-40 disabled:hover:border-[var(--accent)]/40 cursor-pointer disabled:cursor-default'
const primaryButtonClass =
  'px-4 py-1.5 rounded-lg bg-[var(--accent)] text-white font-semibold hover:opacity-80 transition-opacity disabled:opacity-40 cursor-pointer disabled:cursor-default'

/**
 * Slot `scene.inputToolbar`: 🔊 Hromadně (otevře / zavře panel hromadného namlouvání) a zaškrtávátko „ukazovat značky
 * namluvených replik“ – to platí pro celou kampaň
 */
export function VoiceToolbar({ sceneId }: SlotProps['scene.inputToolbar']) {
  const voice = useVoice()
  if (voice.sceneId !== sceneId) return null
  const open = !!voice.bulk
  return (
    <>
      <button
        type="button"
        onClick={() => (open ? voice.closeBulk() : voice.openBulk())}
        title="Hromadné namlouvání: vyber kliknutím repliky scény a namluv je najednou"
        className={`${toolbarButtonClass} ${open ? 'bg-[var(--accent)]/20' : ''}`}
      >
        🔊 Hromadně
      </button>
      <label title="Ukazovat u namluvených replik značku ▶️ (platí pro celou kampaň)" className="flex items-center gap-1 text-[var(--accent)] cursor-pointer">
        <span className="text-sm select-none">▶️</span>
        <input
          type="checkbox"
          checked={voice.settings.showBadges}
          onChange={e => void voice.setShowBadges(e.target.checked)}
          className="w-4 h-4 accent-[var(--accent)] cursor-pointer"
        />
      </label>
    </>
  )
}

/** Slot `scene.dock`: panel hromadného namlouvání – výběr, počet znaků, spuštění a průběh */
export function BulkDock({ sceneId }: SlotProps['scene.dock']) {
  const voice = useVoice()
  const bulk = voice.bulk
  if (voice.sceneId !== sceneId || !bulk) return null
  const count = bulk.selected.size
  const running = !!bulk.progress
  return (
    <div className="flex flex-col gap-2 px-4 py-3 rounded-lg border border-[var(--accent)]/60 bg-black/85 text-sm">
      <div className="flex items-center gap-3 flex-wrap">
        <span className="font-bold text-[var(--accent)]">🔊 Hromadné namlouvání</span>
        <span className="opacity-80">
          {running
            ? `Namlouvám ${bulk.progress!.done + 1} / ${bulk.progress!.total}…`
            : `Vybráno ${count} z ${voice.eligible.length} nenamluvených · ${voice.selectedChars.toLocaleString('cs')} znaků`}
        </span>
        <button type="button" onClick={voice.closeBulk} title="Zavřít hromadné namlouvání (běžící namlouvání se zastaví po aktuální replice)" className={`${panelButtonClass} ml-auto`}>
          ✕ Zavřít
        </button>
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        <button type="button" onClick={voice.selectAll} disabled={running || !voice.eligible.length} className={panelButtonClass}>
          Vybrat vše
        </button>
        <button type="button" onClick={voice.clearSelection} disabled={running || !count} className={panelButtonClass}>
          Zrušit výběr
        </button>
        <button
          type="button"
          onClick={() => voice.setFromMode(!bulk.fromMode)}
          disabled={running || !voice.eligible.length}
          title="Pak klikni na repliku – vybere se ona a všechny nenamluvené pod ní"
          className={`${panelButtonClass} ${bulk.fromMode ? 'bg-[var(--accent)]/30 border-[var(--accent)]' : ''}`}
        >
          ⤵️ Od repliky dál
        </button>
        {running ? (
          <button type="button" onClick={voice.stopBulk} className={`${primaryButtonClass} ml-auto`}>
            ⏹ Zastavit
          </button>
        ) : (
          <button type="button" onClick={() => void voice.runBulk()} disabled={!count} className={`${primaryButtonClass} ml-auto`}>
            🔊 Namluvit vybrané ({count})
          </button>
        )}
      </div>
      <div className="text-xs opacity-70">
        {bulk.fromMode
          ? 'Klikni na repliku, od které se má namlouvat – vybere se ona a všechny nenamluvené pod ní.'
          : 'Klikem na repliku ve scéně ji vybereš nebo výběr zrušíš. Namluvené repliky (ztlumené) vybrat nejde; repliky se změněným textem (⚠️) ano.'}
      </div>
    </div>
  )
}
