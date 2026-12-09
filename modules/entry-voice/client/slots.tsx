import { useAssetUrl, type SlotProps } from '@solo-rpg/module-sdk/client'
import { InputBarToggle, inputBarButtonClass } from '@solo-rpg/module-sdk/ui'
import { useVoice } from './voiceContext.js'

const actionClass =
  'px-2 py-0.5 rounded-md border border-[var(--accent)]/50 bg-black/90 text-xs text-[var(--text)] hover:border-[var(--accent)] cursor-pointer disabled:opacity-50 disabled:cursor-wait shadow'

/** Slot `scene.entryActions` (rozkliknutá replika): namluvit / namluvit znovu; při skrytých značkách i přehrát */
export function EntryActions({ sceneId, entryId }: SlotProps['scene.entryActions']) {
  const voice = useVoice()
  if (voice.sceneId !== sceneId) return null
  const recording = voice.recording(entryId)
  const busy = voice.narrating.has(entryId)
  return (
    <>
      {recording && !voice.settings.showBadges && <PlayButton entryId={entryId} assetRef={recording.ref} className={actionClass} />}
      <button
        type="button"
        onClick={() => void voice.narrate(entryId)}
        disabled={busy}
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
  if (!recording && !voice.narrating.has(entryId)) return null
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
  const title = `${playing ? 'Zastavit nahrávku' : 'Přehrát namluvenou repliku'} (pravým tlačítkem: přehrávat od ní dál až do konce scény)${stale ? ' – text se od namluvení změnil, nahrávka je ze starší verze' : ''}`
  return (
    <button
      type="button"
      disabled={!url}
      onClick={() => voice.toggle(entryId)}
      onContextMenu={e => {
        e.preventDefault()
        e.stopPropagation()
        voice.playFrom(entryId)
      }}
      title={title}
      className={className}
    >
      {playing ? '⏹' : '▶️'}{compact ? '' : playing ? ' Zastavit' : ' Přehrát'}{stale ? ' ⚠️' : ''}
    </button>
  )
}

const panelButtonClass =
  'px-3 py-1.5 rounded-lg border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors disabled:opacity-40 disabled:hover:border-[var(--accent)]/40 cursor-pointer disabled:cursor-default'
const primaryButtonClass =
  'px-4 py-1.5 rounded-lg bg-[var(--accent)] text-white font-semibold hover:opacity-80 transition-opacity disabled:opacity-40 cursor-pointer disabled:cursor-default'

/** Slot `scene.inputToolbar`: 🔊 Hromadně (panel hromadného namlouvání) a 🎧 Přehrávat (přehrávání scény) */
export function VoiceToolbar({ sceneId }: SlotProps['scene.inputToolbar']) {
  const voice = useVoice()
  if (voice.sceneId !== sceneId) return null
  const bulkOpen = !!voice.bulk
  const listenOpen = voice.listenOpen
  // Přehrávání běží i se zavřeným panelem – tlačítko to ukazuje
  const listening = !!voice.listen.entry
  return (
    <>
      <button
        type="button"
        onClick={() => (bulkOpen ? voice.closeBulk() : voice.openBulk())}
        title="Hromadné namlouvání: vyber kliknutím repliky scény a namluv je najednou"
        className={`${inputBarButtonClass} ${bulkOpen ? 'bg-[var(--accent)]/20' : ''}`}
      >
        🔊 Hromadně
      </button>
      <button
        type="button"
        onClick={() => (listenOpen ? voice.closeListen() : voice.openListen())}
        title={listenOpen ? 'Skrýt panel přehrávání (přehrávání běží dál)' : 'Přehrávání scény: ukázat panel přehrávání'}
        className={`${inputBarButtonClass} ${listenOpen || listening ? 'bg-[var(--accent)]/20' : ''}`}
      >
        🎧 {listening ? (voice.listen.paused ? 'Pozastaveno' : 'Hraje…') : 'Přehrávat'}
      </button>
    </>
  )
}

/**
 * Slot `scene.inputOptions`: automatické namlouvání nových replik od AI a od hráče a zaškrtávátko „ukazovat značky
 * namluvených replik“ – vše platí pro celou kampaň
 */
export function VoiceOptions({ sceneId }: SlotProps['scene.inputOptions']) {
  const voice = useVoice()
  if (voice.sceneId !== sceneId) return null
  return (
    <>
      <InputBarToggle
        icon="🔊🤖"
        title="Automaticky namlouvat nové texty od AI (Tah vypravěče, AI pokračuje, přegenerování repliky, která už nahrávku měla) – platí pro celou kampaň"
        checked={voice.settings.autoAi}
        onChange={checked => void voice.setAutoOption('autoAi', checked)}
      />
      <InputBarToggle
        icon="🔊✍️"
        title="Automaticky namlouvat nové texty, které napíšeš ty (úpravy textu ne) – platí pro celou kampaň"
        checked={voice.settings.autoPlayer}
        onChange={checked => void voice.setAutoOption('autoPlayer', checked)}
      />
      <InputBarToggle
        icon="🎧"
        title="Automaticky namluvené repliky hned přehrát – postupně v pořadí, v jakém se odeslaly (čeká se vždy na tu dřívější)"
        checked={voice.settings.autoPlay}
        onChange={checked => void voice.setAutoOption('autoPlay', checked)}
      />
      <InputBarToggle
        icon="▶️"
        title="Ukazovat u namluvených replik značku ▶️ (platí pro celou kampaň)"
        checked={voice.settings.showBadges}
        onChange={checked => void voice.setShowBadges(checked)}
      />
    </>
  )
}

/** Slot `scene.dock`: panel hromadného namlouvání nebo přehrávání scény (otevřený je nejvýš jeden) */
export function VoiceDock({ sceneId }: SlotProps['scene.dock']) {
  const voice = useVoice()
  if (voice.sceneId !== sceneId) return null
  if (voice.bulk) return <BulkPanel />
  if (voice.listenOpen) return <ListenPanel />
  return null
}

/** Přehrávání scény – ovládání, pozice a opakování */
function ListenPanel() {
  const voice = useVoice()
  const listen = voice.listen
  const total = voice.playable.length
  const position = listen.entry ? voice.playable.indexOf(listen.entry) + 1 : 0
  const status = listen.entry
    ? listen.waiting
      ? `${listen.paused ? 'Pozastaveno – ' : ''}čeká na namluvení repliky…`
      : `${listen.paused ? 'Pozastaveno' : 'Hraje'} ${position} / ${total}`
    : total
      ? `Namluvených replik: ${total}`
      : 'Scéna zatím nemá žádné namluvené repliky.'
  return (
    <div className="flex flex-col gap-2 px-4 py-3 rounded-lg border border-[var(--accent)]/60 bg-black/85 text-sm">
      <div className="flex items-center gap-3 flex-wrap">
        <span className="font-bold text-[var(--accent)]">🎧 Přehrávání scény</span>
        <span className="opacity-80">{status}</span>
        <button type="button" onClick={voice.closeListen} title="Skrýt panel – přehrávání běží dál (zastaví ho ⏹ Stop)" className={`${panelButtonClass} ml-auto`}>
          ✕ Zavřít
        </button>
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        <button type="button" onClick={() => voice.skip(-1)} disabled={!listen.entry} title="Předchozí namluvená replika" className={panelButtonClass}>
          ⏮
        </button>
        <button
          type="button"
          onClick={voice.togglePause}
          disabled={!total && !listen.entry}
          title={!listen.entry ? 'Přehrát od první namluvené repliky scény' : listen.paused ? 'Pokračovat' : 'Pozastavit'}
          className={primaryButtonClass}
        >
          {!listen.entry ? '▶️ Od začátku' : listen.paused ? '▶️ Pokračovat' : '⏸ Pauza'}
        </button>
        <button type="button" onClick={() => voice.skip(1)} disabled={!listen.entry} title="Další namluvená replika" className={panelButtonClass}>
          ⏭
        </button>
        <button type="button" onClick={voice.stopListen} disabled={!listen.entry} title="Zastavit přehrávání" className={panelButtonClass}>
          ⏹ Stop
        </button>
        <label title="Po poslední nahrávce scény pokračovat znovu od první" className="flex items-center gap-1.5 ml-2 cursor-pointer select-none">
          <input type="checkbox" checked={listen.loop} onChange={e => voice.setLoop(e.target.checked)} className="w-4 h-4 accent-[var(--accent)] cursor-pointer" />
          🔁 Dokola
        </label>
      </div>
      <div className="text-xs opacity-70">
        Klikni na namluvenou repliku – přehraje se ona a po ní všechny další namluvené až do konce scény. Repliky bez nahrávky
        (ztlumené) se přeskočí, na repliku, která se právě namlouvá, se počká. Panel jde skrýt, přehrávání poběží dál a klik
        na text zase otevře editaci. Stejně funguje pravé tlačítko na ▶️ u repliky.
      </div>
    </div>
  )
}

/** Hromadné namlouvání – výběr, počet znaků, spuštění a průběh */
function BulkPanel() {
  const voice = useVoice()
  const bulk = voice.bulk!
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
