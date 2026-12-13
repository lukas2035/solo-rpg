import { useAssetUrl, type SlotProps } from '@solo-rpg/module-sdk/client'
import { InputBarToggle, inputBarButtonClass } from '@solo-rpg/module-sdk/ui'
import { useVoice, type VoiceMode } from './voiceContext.js'

/** Slova pro texty panelů: repliky hrané scény / odstavce prózy */
const WORDS = {
  play: { acc: 'repliku', plural: 'repliky', genPlural: 'replik', recorded: 'namluvená', recordedPlural: 'namluvené', unrecorded: 'nenamluvené', unrecordedGen: 'nenamluvených', self: 'ona', from: 'ní', under: 'pod ní' },
  prose: { acc: 'odstavec', plural: 'odstavce', genPlural: 'odstavců', recorded: 'namluvený', recordedPlural: 'namluvené', unrecorded: 'nenamluvené', unrecordedGen: 'nenamluvených', self: 'on', from: 'něj', under: 'pod ním' },
} as const
const words = (mode: VoiceMode | null) => WORDS[mode ?? 'play']

const actionClass =
  'px-2 py-0.5 rounded-md border border-[var(--accent)]/50 bg-black/90 text-xs text-[var(--text)] hover:border-[var(--accent)] cursor-pointer disabled:opacity-50 disabled:cursor-wait shadow'

/** Slot `scene.entryActions` (rozkliknutá replika): namluvit / namluvit znovu; při skrytých značkách i přehrát */
export function EntryActions({ sceneId, entryId }: SlotProps['scene.entryActions']) {
  const voice = useVoice()
  if (voice.sceneId !== sceneId || voice.mode !== 'play') return null
  const recording = voice.recording(entryId)
  const busy = voice.narrating.has(entryId)
  return (
    <>
      {recording && !voice.settings.showBadges && <PlayButton entryId={entryId} assetRef={recording.ref} className={actionClass} alt={recording.alt} />}
      <button
        type="button"
        onClick={() => void voice.narrate(entryId)}
        disabled={busy}
        title={recording
          ? `Namluvit repliku znovu hlasovou AI (stará nahrávka ${recording.alt ? 'alternativního hlasu ' : ''}se nahradí)`
          : 'Namluvit repliku hlasovou AI – nahrávka se uloží k replice'}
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
  if (voice.sceneId !== sceneId || voice.mode !== 'play' || !voice.settings.showBadges) return null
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
      alt={recording.alt}
    />
  )
}

/**
 * Slot `scene.proseBlockBadges`: značka namluveného odstavce prózy (▶️, ⚠️ u změněného textu + 🔊 namluvit znovu).
 * V okraji stránky textu nepřekáží, proto je vidět vždy (nezávisle na `showBadges`).
 */
export function ProseBlockBadges({ sceneId, blockId }: SlotProps['scene.proseBlockBadges']) {
  const voice = useVoice()
  if (voice.sceneId !== sceneId || voice.mode !== 'prose') return null
  const recording = voice.recording(blockId)
  const busy = voice.narrating.has(blockId)
  if (!recording && !busy) return null
  if (busy) return <span className={`${badgeClass} border-[var(--accent)]/40 animate-pulse select-none`} title="Namlouvám…">🔊</span>
  const stale = voice.isStale(blockId)
  return (
    <>
      <PlayButton
        entryId={blockId}
        assetRef={recording!.ref}
        className={`${badgeClass} ${stale ? 'border-amber-400/70' : 'border-[var(--accent)]/40 hover:border-[var(--accent)]'}`}
        compact
        stale={stale}
        alt={recording!.alt}
      />
      {stale && (
        <button
          type="button"
          onClick={() => void voice.narrate(blockId)}
          title="Text odstavce se od namluvení změnil – namluvit ho znovu (stará nahrávka se nahradí)"
          className={`${badgeClass} border-amber-400/70 hover:border-amber-300`}
        >
          🔊
        </button>
      )}
    </>
  )
}
const badgeClass = 'px-1 rounded-md border bg-black/80 text-[10px] leading-4 cursor-pointer shadow'

function PlayButton({ entryId, assetRef, className, compact, stale, alt }: { entryId: string; assetRef: string; className: string; compact?: boolean; stale?: boolean; alt?: boolean }) {
  const voice = useVoice()
  const url = useAssetUrl(assetRef)
  const playing = voice.playing === entryId
  const w = words(voice.mode)
  const title = `${playing ? 'Zastavit nahrávku' : `Přehrát ${w.recorded} ${w.acc}`} (pravým tlačítkem: přehrávat od ${w.from} dál až do konce scény)${alt ? ' – alternativní hlas postavy (🎭 Hlasy)' : ''}${stale ? ' – text se od namluvení změnil, nahrávka je ze starší verze' : ''}`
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
      {playing ? '⏹' : '▶️'}{alt ? '²' : ''}{compact ? '' : playing ? ' Zastavit' : ' Přehrát'}{stale ? ' ⚠️' : ''}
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
  if (voice.sceneId !== sceneId || voice.mode !== 'play') return null
  return <PanelButtons />
}

/**
 * Slot `scene.proseToolbar`: 🔊 Namlouvání – zapne / vypne namlouvání odstavců této prózy (odstavce dostanou id);
 * se zapnutým i 🔊 Hromadně a 🎧 Přehrávat
 */
export function ProseToolbar({ sceneId }: SlotProps['scene.proseToolbar']) {
  const voice = useVoice()
  if (voice.proseSceneId !== sceneId) return null
  const on = voice.proseEnabled
  return (
    <>
      <button
        type="button"
        onClick={() => void voice.setProseEnabled(!on)}
        title={on
          ? 'Namlouvání odstavců je u této scény zapnuté – kliknutím ho vypneš (smaže nahrávky i id odstavců)'
          : 'Zapnout namlouvání odstavců u této scény: odstavce dostanou id, pak je jde vybrat a namluvit hlasovou AI'}
        className={`${inputBarButtonClass} ${on ? 'bg-[var(--accent)]/20' : 'opacity-70'}`}
      >
        🔊 Namlouvání{on ? ' ✓' : ''}
      </button>
      {on && voice.sceneId === sceneId && <PanelButtons />}
    </>
  )
}

function PanelButtons() {
  const voice = useVoice()
  const w = words(voice.mode)
  const bulkOpen = voice.bulkOpen
  // Hromadné namlouvání běží i se skrytým panelem – tlačítko ukazuje průběh
  const progress = voice.bulk?.progress ?? null
  const listenOpen = voice.listenOpen
  // Přehrávání běží i se zavřeným panelem – tlačítko to ukazuje
  const listening = !!voice.listen.entry
  return (
    <>
      <button
        type="button"
        onClick={() => (bulkOpen ? voice.closeBulk() : voice.openBulk())}
        title={progress
          ? `Hromadné namlouvání běží (${progress.done} / ${progress.total} hotovo) – ${bulkOpen ? 'skrýt panel (namlouvání poběží dál)' : 'ukázat panel'}`
          : `Hromadné namlouvání: vyber kliknutím ${w.plural} scény a namluv je najednou`}
        className={`${inputBarButtonClass} ${bulkOpen || progress ? 'bg-[var(--accent)]/20' : ''} ${progress && !bulkOpen ? 'animate-pulse' : ''}`}
      >
        🔊 {progress ? `Namlouvám ${progress.done + 1} / ${progress.total}…` : 'Hromadně'}
      </button>
      <button
        type="button"
        onClick={() => (listenOpen ? voice.closeListen() : voice.openListen())}
        title={listenOpen ? 'Skrýt panel přehrávání (přehrávání běží dál)' : 'Přehrávání scény: ukázat panel přehrávání'}
        className={`${inputBarButtonClass} ${listenOpen || listening ? 'bg-[var(--accent)]/20' : ''}`}
      >
        🎧 {listening ? (voice.listen.paused ? 'Pozastaveno' : 'Hraje…') : 'Přehrávat'}
      </button>
      {voice.altVoices.length > 0 && (
        <button
          type="button"
          onClick={() => (voice.castOpen ? voice.closeCast() : voice.openCast())}
          title="Hlasy postav v této scéně: hlavní, nebo alternativní hlas (nahrávky obou zůstávají uložené)"
          className={`${inputBarButtonClass} ${voice.castOpen || voice.castAlt.size ? 'bg-[var(--accent)]/20' : ''}`}
        >
          🎭 Hlasy{voice.castAlt.size ? ` (${voice.castAlt.size})` : ''}
        </button>
      )}
    </>
  )
}

/**
 * Slot `scene.inputOptions`: automatické namlouvání nových replik od AI a od hráče a zaškrtávátko „ukazovat značky
 * namluvených replik“ – vše platí pro celou kampaň
 */
export function VoiceOptions({ sceneId }: SlotProps['scene.inputOptions']) {
  const voice = useVoice()
  if (voice.sceneId !== sceneId || voice.mode !== 'play') return null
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
  if (voice.sceneId !== sceneId || voice.mode !== 'play') return null
  if (voice.bulkOpen) return <BulkPanel />
  if (voice.listenOpen) return <ListenPanel />
  if (voice.castOpen) return <CastPanel />
  return null
}

/** Slot `scene.proseDock`: totéž pod stránkou prózy */
export function ProseDock({ sceneId }: SlotProps['scene.proseDock']) {
  const voice = useVoice()
  if (voice.sceneId !== sceneId || voice.mode !== 'prose' || (!voice.bulkOpen && !voice.listenOpen && !voice.castOpen)) return null
  return <div className="mx-4 mb-4">{voice.bulkOpen ? <BulkPanel /> : voice.listenOpen ? <ListenPanel /> : <CastPanel />}</div>
}

/** Hlasy postav ve scéně: hlavní, nebo alternativní hlas (volba platí jen pro tuto scénu) */
function CastPanel() {
  const voice = useVoice()
  const w = words(voice.mode)
  return (
    <div className="flex flex-col gap-2 px-4 py-3 rounded-lg border border-[var(--accent)]/60 bg-black/85 text-sm">
      <div className="flex items-center gap-3 flex-wrap">
        <span className="font-bold text-[var(--accent)]">🎭 Hlasy postav v této scéně</span>
        <button type="button" onClick={voice.closeCast} className={`${panelButtonClass} ml-auto`}>
          ✕ Zavřít
        </button>
      </div>
      {voice.altVoices.map(option => {
        const alt = voice.castAlt.has(option.characterId)
        return (
          <div key={option.characterId} className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold min-w-32">{option.name}</span>
            <button
              type="button"
              onClick={() => void voice.setCastAlt(option.characterId, false)}
              title={option.voice ?? 'Výchozí hlas (podle použití „Namlouvání replik“ v 🧠)'}
              className={`${panelButtonClass} ${!alt ? 'bg-[var(--accent)]/30 border-[var(--accent)]' : ''}`}
            >
              Hlavní hlas
            </button>
            <button
              type="button"
              onClick={() => void voice.setCastAlt(option.characterId, true)}
              title={option.altVoice}
              className={`${panelButtonClass} ${alt ? 'bg-[var(--accent)]/30 border-[var(--accent)]' : ''}`}
            >
              🎭 Alternativní
            </button>
            <span className="text-xs opacity-60">{alt ? option.altVoice : option.voice ?? 'výchozí hlas'}</span>
          </div>
        )
      })}
      <div className="text-xs opacity-70">
        Volba platí jen pro tuto scénu: namlouvání i přehrávání {w.genPlural} postavy použije zvolený hlas. Nahrávky
        druhého hlasu zůstávají uložené – po přepnutí zpět se hrají zase ony. {voice.mode === 'prose' ? 'Odstavce' : 'Repliky'} bez
        nahrávky ve zvoleném hlasu namluvíš přes 🔊 Hromadně. Postavu s alternativním hlasem nastavíš v jejím dialogu.
      </div>
    </div>
  )
}

/** Přehrávání scény – ovládání, pozice a opakování */
function ListenPanel() {
  const voice = useVoice()
  const w = words(voice.mode)
  const listen = voice.listen
  const total = voice.playable.length
  const position = listen.entry ? voice.playable.indexOf(listen.entry) + 1 : 0
  const status = listen.entry
    ? listen.waiting
      ? `${listen.paused ? 'Pozastaveno – ' : ''}čeká na namluvení…`
      : `${listen.paused ? 'Pozastaveno' : 'Hraje'} ${position} / ${total}`
    : total
      ? `Namluvených ${w.genPlural}: ${total}`
      : `Scéna zatím nemá žádné ${w.recordedPlural} ${w.plural}.`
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
        <button type="button" onClick={() => voice.skip(-1)} disabled={!listen.entry} title={`Předchozí ${w.recorded} ${w.acc}`} className={panelButtonClass}>
          ⏮
        </button>
        <button
          type="button"
          onClick={voice.togglePause}
          disabled={!total && !listen.entry}
          title={!listen.entry ? 'Přehrát od začátku scény' : listen.paused ? 'Pokračovat' : 'Pozastavit'}
          className={primaryButtonClass}
        >
          {!listen.entry ? '▶️ Od začátku' : listen.paused ? '▶️ Pokračovat' : '⏸ Pauza'}
        </button>
        <button type="button" onClick={() => voice.skip(1)} disabled={!listen.entry} title={`Další ${w.recorded} ${w.acc}`} className={panelButtonClass}>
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
        {voice.mode === 'prose'
          ? 'Klikni na namluvený odstavec – přehraje se on a po něm všechny další namluvené až do konce scény. Odstavce bez nahrávky (ztlumené) se přeskočí, na odstavec, který se právě namlouvá, se počká. Dokud je panel otevřený, text nejde upravovat; skryj ho a přehrávání poběží dál. Stejně funguje pravé tlačítko na ▶️ u odstavce.'
          : 'Klikni na namluvenou repliku – přehraje se ona a po ní všechny další namluvené až do konce scény. Repliky bez nahrávky (ztlumené) se přeskočí, na repliku, která se právě namlouvá, se počká. Panel jde skrýt, přehrávání poběží dál a klik na text zase otevře editaci. Stejně funguje pravé tlačítko na ▶️ u repliky.'}
      </div>
    </div>
  )
}

/** Hromadné namlouvání – výběr, počet znaků, spuštění a průběh */
function BulkPanel() {
  const voice = useVoice()
  const w = words(voice.mode)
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
            : `Vybráno ${count} z ${voice.eligible.length} ${w.unrecordedGen} · ${voice.selectedChars.toLocaleString('cs')} znaků`}
        </span>
        <button
          type="button"
          onClick={voice.closeBulk}
          title={running ? 'Skrýt panel – namlouvání poběží dál (zastaví ho ⏹ Zastavit, panel zase ukáže 🔊 v liště)' : 'Zavřít hromadné namlouvání'}
          className={`${panelButtonClass} ml-auto`}
        >
          {running ? '✕ Skrýt' : '✕ Zavřít'}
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
          title={`Pak klikni na ${w.acc} – vybere se ${w.self} a všechny ${w.unrecorded} ${w.under}`}
          className={`${panelButtonClass} ${bulk.fromMode ? 'bg-[var(--accent)]/30 border-[var(--accent)]' : ''}`}
        >
          ⤵️ Od {voice.mode === 'prose' ? 'odstavce' : 'repliky'} dál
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
          ? `Klikni na ${w.acc}, od které${voice.mode === 'prose' ? 'ho' : ''} se má namlouvat – vybere se ${w.self} a všechny ${w.unrecorded} ${w.under}.`
          : voice.mode === 'prose'
            ? 'Klikem na odstavec ho vybereš nebo výběr zrušíš (text mezitím nejde upravovat). Namluvené odstavce (ztlumené) vybrat nejde; odstavce se změněným textem (⚠️) ano.'
            : 'Klikem na repliku ve scéně ji vybereš nebo výběr zrušíš. Namluvené repliky (ztlumené) vybrat nejde; repliky se změněným textem (⚠️) ano.'}
      </div>
    </div>
  )
}
