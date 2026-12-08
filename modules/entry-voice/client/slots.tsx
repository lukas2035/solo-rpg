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

/** Slot `scene.inputToolbar`: zaškrtávátko „ukazovat značky namluvených replik“ – platí pro celou kampaň */
export function BadgesToggle({ sceneId }: SlotProps['scene.inputToolbar']) {
  const voice = useVoice()
  if (voice.sceneId !== sceneId) return null
  return (
    <label title="Ukazovat u namluvených replik značku ▶️ (platí pro celou kampaň)" className="flex items-center gap-1 text-[var(--accent)] cursor-pointer">
      <span className="text-sm select-none">🔊</span>
      <input
        type="checkbox"
        checked={voice.settings.showBadges}
        onChange={e => void voice.setShowBadges(e.target.checked)}
        className="w-4 h-4 accent-[var(--accent)] cursor-pointer"
      />
    </label>
  )
}
