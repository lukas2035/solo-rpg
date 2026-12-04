import { useEffect, useRef, useState } from 'react'
import FloatingWindow from './FloatingWindow'
import { closePlayer, formatTime, removeTrack, updateTrack, useAudioTracks, type AudioTrack } from '../utils/audioPlayer'

/**
 * Plovoucí přehrávač zvuků z prózy (výchozí poloha vlevo nahoře, jde přetáhnout a zvětšit). Každá stopa má
 * vlastní posuvník, opakování a hlasitost: nahoře namluvený příběh (vždy jen jeden), pod ním ambientní zvuky.
 * Okno se zobrazí po kliknutí na ikonku zvuku v textu a zůstává (i po přepnutí scény), dokud ho autor nezavře.
 */
export default function AudioPlayerWindow({ game }: { game: string }) {
  const tracks = useAudioTracks()

  // Přepnutí jiné hry / odchod ze hry přehrávání ukončí
  useEffect(() => () => closePlayer(), [game])

  if (tracks.length === 0) return null

  const pauseAll = () => {
    document.querySelectorAll<HTMLAudioElement>('audio[data-prose-audio-track]').forEach(a => a.pause())
  }

  return (
    <FloatingWindow
      title="🔊 Přehrávač"
      defaultBox={{ x: 16, y: 16, width: 440, height: 250 }}
      minWidth={320}
      minHeight={140}
      onClose={closePlayer}
      titleExtra={
        <button
          type="button"
          onClick={pauseAll}
          title="Pozastavit všechny zvuky"
          className="ml-auto px-1.5 h-5 rounded text-xs text-[var(--accent)] hover:bg-white/15"
        >
          ⏸ vše
        </button>
      }
    >
      <div className="flex-1 min-h-0 overflow-y-auto p-2 flex flex-col gap-2 text-white">
        {tracks.map(track => <TrackRow key={track.id} track={track} />)}
      </div>
    </FloatingWindow>
  )
}

function TrackRow({ track }: { track: AudioTrack }) {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(track.start ?? 0)
  const [duration, setDuration] = useState<number | null>(null)
  const [error, setError] = useState(false)
  const rangeStart = track.start ?? 0
  const fileEnd = duration ?? track.end ?? 0
  const rangeEnd = track.end !== null && duration !== null ? Math.min(track.end, duration) : fileEnd
  // Celý soubor bez úseku opakuje prohlížeč sám (plynule); úsek hlídá TrackRow
  const nativeLoop = track.loop && track.start === null && track.end === null
  const latest = useRef({ rangeStart, end: track.end, loop: track.loop })
  useEffect(() => { latest.current = { rangeStart, end: track.end, loop: track.loop } })

  // Spuštění z textu (i opakované kliknutí na tutéž ikonku): skok na začátek úseku a přehrát
  useEffect(() => {
    const a = audioRef.current
    if (!a) return
    const start = () => {
      a.currentTime = latest.current.rangeStart
      setTime(a.currentTime)
      a.play().catch(err => console.warn('Přehrání zvuku selhalo:', err))
    }
    if (a.readyState >= HTMLMediaElement.HAVE_METADATA) {
      start()
      return
    }
    a.addEventListener('loadedmetadata', start, { once: true })
    return () => a.removeEventListener('loadedmetadata', start)
  }, [track.nonce, track.url])

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = track.volume
  }, [track.volume])

  // Během přehrávání: plynulý posuvník + hlídání konce úseku (timeupdate chodí jen ~4× za sekundu)
  useEffect(() => {
    if (!playing) return
    let frame = 0
    const tick = () => {
      const a = audioRef.current
      if (a) {
        const { rangeStart: from, end, loop } = latest.current
        if (end !== null && a.currentTime >= end) {
          if (loop) a.currentTime = from
          else a.pause()
        }
        setTime(a.currentTime)
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing])

  // Odebrání stopy / zavření okna: zastavit
  useEffect(() => () => audioRef.current?.pause(), [])

  const togglePlay = () => {
    const a = audioRef.current
    if (!a) return
    if (!a.paused) {
      a.pause()
      return
    }
    // Mimo úsek (dohráno, nebo posunuto před začátek) → od začátku úseku
    if (a.currentTime < rangeStart || (track.end !== null && a.currentTime >= track.end) || a.ended) a.currentTime = rangeStart
    a.play().catch(err => console.warn('Přehrání zvuku selhalo:', err))
  }

  const seek = (value: number) => {
    const a = audioRef.current
    if (!a) return
    a.currentTime = Math.min(Math.max(value, rangeStart), rangeEnd || value)
    setTime(a.currentTime)
  }

  const handleEnded = () => {
    const a = audioRef.current
    // Konec souboru u úseku bez konce, který má začátek: opakování řešíme sami (nativní loop by začal od 0:00)
    if (a && track.loop && !nativeLoop) {
      a.currentTime = rangeStart
      void a.play().catch(() => {})
    }
  }

  const ambient = track.kind === 'ambient'
  const button = 'h-7 min-w-7 px-1.5 rounded-md text-sm hover:bg-white/15 disabled:opacity-40 transition-colors'

  return (
    <div className={`rounded-lg border p-2 flex flex-col gap-1 ${ambient ? 'border-emerald-400/40 bg-emerald-950/40' : 'border-cyan-400/40 bg-cyan-950/40'}`}>
      <audio
        ref={audioRef}
        data-prose-audio-track
        src={track.url}
        preload="auto"
        loop={nativeLoop}
        onPlay={() => setPlaying(true)}
        onPause={() => { setPlaying(false); if (audioRef.current) setTime(audioRef.current.currentTime) }}
        onEnded={handleEnded}
        onLoadedMetadata={e => { setDuration(e.currentTarget.duration); setError(false) }}
        onTimeUpdate={e => { if (!playing) setTime(e.currentTarget.currentTime) }}
        onError={() => setError(true)}
      />
      <div className="flex items-center gap-2 text-sm">
        <span title={ambient ? 'Ambientní zvuk' : 'Namluvený příběh'}>{ambient ? '🌧' : '🎙'}</span>
        <span className="flex-1 min-w-0 truncate font-semibold" title={track.title}>{track.title}</span>
        {(track.start !== null || track.end !== null) && (
          <span className="text-xs opacity-60 whitespace-nowrap" title="Přehrává se jen tento úsek nahrávky">
            úsek {formatTime(rangeStart)}–{track.end !== null ? formatTime(track.end) : 'konec'}
          </span>
        )}
        <button type="button" onClick={() => removeTrack(track.id)} title="Zavřít tuto stopu" className="w-6 h-6 rounded text-xs hover:bg-red-500/40">✕</button>
      </div>
      {error ? (
        <div className="text-xs text-red-300">Soubor se nepodařilo načíst (možná byl smazán z knihovny).</div>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <span className="text-xs tabular-nums opacity-80 w-12 text-right" title="Pozice v nahrávce">{formatTime(time)}</span>
            <input
              type="range"
              min={rangeStart}
              max={Math.max(rangeStart, rangeEnd)}
              step={0.1}
              value={Math.min(Math.max(time, rangeStart), Math.max(rangeStart, rangeEnd))}
              disabled={duration === null}
              onChange={e => seek(Number(e.target.value))}
              title="Posunout v nahrávce"
              className={`flex-1 min-w-0 ${ambient ? 'accent-emerald-400' : 'accent-cyan-400'}`}
            />
            <span className="text-xs tabular-nums opacity-60 w-12" title={track.end !== null ? 'Konec úseku' : 'Délka nahrávky'}>
              {duration === null ? '…' : formatTime(rangeEnd)}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => seek(time - 10)} disabled={duration === null} title="O 10 s zpět" className={button}>⏪</button>
            <button type="button" onClick={togglePlay} disabled={duration === null} title={playing ? 'Pozastavit' : 'Přehrát'} className={`${button} w-10 text-base`}>
              {playing ? '⏸' : '▶'}
            </button>
            <button type="button" onClick={() => seek(time + 10)} disabled={duration === null} title="O 10 s vpřed" className={button}>⏩</button>
            <button
              type="button"
              onClick={() => updateTrack(track.id, { loop: !track.loop })}
              title={track.loop ? 'Opakování zapnuté – kliknutím vypnout' : 'Opakovat dokola'}
              className={`${button} ${track.loop ? 'bg-[var(--accent)]/40 ring-1 ring-[var(--accent)]' : 'opacity-70'}`}
            >
              🔁
            </button>
            <span className="ml-auto text-xs opacity-70" title="Hlasitost">{track.volume === 0 ? '🔇' : '🔈'}</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={track.volume}
              onChange={e => updateTrack(track.id, { volume: Number(e.target.value) })}
              title={`Hlasitost ${Math.round(track.volume * 100)} %`}
              className="w-24 accent-white"
            />
          </div>
        </>
      )}
    </div>
  )
}
