import { useCallback, useEffect, useRef, useState } from 'react'
import { SOUND_KINDS, type ProseSound, type SoundKind } from '@solo-rpg/shared'
import { assetUrl, deleteProseSound, listProseSounds, renameProseSound, replaceProseSound, setProseSoundKind, uploadProseSound, useAssetVersion } from '../utils/api'
import { formatTime, playSound } from '../utils/audioPlayer'
import { SOUND_KIND_LABELS, soundTitle } from '../utils/proseAudio'
import { useEscapeKey } from '../utils/escapeKey'

interface ProseSoundLibraryModalProps {
  game: string
  /** Výběr zvuku k vložení do textu: dialog nabídne „Vložit“ a po výběru se zavře */
  onSelect?: (sound: ProseSound) => void
  /** Volá se po změně druhu / nahrazení / smazání – rodič si znovu načte text (odkazy v něm se mohly změnit) */
  onChanged?: () => void | Promise<void>
  onClose: () => void
}

const AUDIO_ACCEPT = 'audio/*,.mp3,.ogg,.oga,.opus,.wav,.m4a,.aac,.flac,.webm'

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} kB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * Knihovna zvuků kampaně (soubory leží vedle obrázků v úložišti assetů, ne v DB). Při nahrání autor zvolí druh
 * (výchozí namluvený příběh, ambientní zvuk nebo hudba); druh jde později změnit – přepíše se i u ikonek v textech.
 * Zvuk jde přehrát na zkoušku, vložit do textu, nahradit jiným souborem nebo smazat (s varováním, kde se používá).
 */
export default function ProseSoundLibraryModal({ game, onSelect, onChanged, onClose }: ProseSoundLibraryModalProps) {
  const version = useAssetVersion()
  const [sounds, setSounds] = useState<ProseSound[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [uploadKind, setUploadKind] = useState<SoundKind>('narration')
  const [filter, setFilter] = useState<SoundKind | null>(null)
  const [durations, setDurations] = useState<Record<string, number>>({})
  // Po nahrání jednoho souboru ho v seznamu zvýraznit (ať jde hned vložit)
  const [highlighted, setHighlighted] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<{ path: string; value: string } | null>(null)
  const uploadRef = useRef<HTMLInputElement | null>(null)
  const replaceRef = useRef<HTMLInputElement | null>(null)
  const replacingRef = useRef<string | null>(null)
  // Esc nejdřív zruší rozepsané přejmenování, teprve pak zavře dialog
  useEscapeKey(() => { if (renaming) setRenaming(null); else if (!busy) onClose() })
  const visible = (sounds ?? []).filter(s => !filter || s.kind === filter)

  const reload = useCallback(async () => {
    try {
      setSounds(await listProseSounds(game))
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Načtení knihovny zvuků selhalo.')
    }
  }, [game])

  useEffect(() => { void reload() }, [reload])

  // Délky nahrávek (jen metadata, bez stahování celých souborů); ref drží už načtené, ať se nenačítají znovu
  const loadedDurationsRef = useRef(new Set<string>())
  useEffect(() => {
    const pending = (sounds ?? []).filter(s => !loadedDurationsRef.current.has(s.path))
    const audios = pending.map(s => {
      const url = assetUrl(game, s.path, version)
      if (!url) return null
      const a = new Audio()
      a.preload = 'metadata'
      a.onloadedmetadata = () => {
        loadedDurationsRef.current.add(s.path)
        setDurations(prev => ({ ...prev, [s.path]: a.duration }))
      }
      a.src = url
      return a
    })
    return () => audios.forEach(a => { if (a) { a.onloadedmetadata = null; a.removeAttribute('src'); a.load() } })
  }, [sounds, game, version])

  const run = async (key: string, action: () => Promise<unknown>, failure: string) => {
    setBusy(key)
    try {
      await action()
      await reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : failure)
    } finally {
      setBusy(null)
    }
  }

  const handleUpload = (files: File[]) =>
    run('upload', async () => {
      let last: string | null = null
      for (const file of files) last = await uploadProseSound(game, file, uploadKind)
      if (files.length === 1 && last) setHighlighted(last)
    }, 'Nahrání zvuku selhalo.')

  const handleKind = (sound: ProseSound, kind: SoundKind) =>
    run(sound.path, async () => {
      await setProseSoundKind(game, sound.path, kind)
      if (sound.usage > 0) await onChanged?.()
    }, 'Změna druhu zvuku selhala.')

  // Přejmenování: edituje se název bez přípony, původní přípona se připojí zpět
  const startRename = (sound: ProseSound) => setRenaming({ path: sound.path, value: soundTitle(sound.name) })
  const handleRename = (sound: ProseSound) => {
    if (!renaming) return
    const base = renaming.value.trim()
    setRenaming(null)
    const name = `${base}${sound.name.slice(soundTitle(sound.name).length)}`
    if (!base || name === sound.name) return
    void run(sound.path, () => renameProseSound(game, sound.path, name), 'Přejmenování zvuku selhalo.')
  }

  const handleReplaceFile = (file: File) => {
    const path = replacingRef.current
    replacingRef.current = null
    if (!path) return
    void run(path, async () => {
      await replaceProseSound(game, path, file)
      loadedDurationsRef.current.delete(path)
      await onChanged?.()
    }, 'Nahrazení zvuku selhalo.')
  }

  const handleDelete = (sound: ProseSound) => {
    const warning = sound.usage > 0
      ? `Zvuk „${sound.name}“ je vložený v textech ${sound.usage}×:\n${sound.places.map(p => `• ${p}`).join('\n')}\n\nSmazáním se odstraní i tyto ikonky.\n\nOpravdu smazat?`
      : `Opravdu smazat zvuk „${sound.name}“ z knihovny?`
    if (!window.confirm(warning)) return
    void run(sound.path, async () => {
      await deleteProseSound(game, sound.path)
      if (sound.usage > 0) await onChanged?.()
    }, 'Smazání zvuku selhalo.')
  }

  const preview = (sound: ProseSound) => {
    const url = assetUrl(game, sound.path, version)
    if (url) playSound({ url, title: soundTitle(sound.name), kind: sound.kind, start: null, end: null })
  }

  const smallButton = 'px-2 h-7 rounded-md text-xs border border-white/15 hover:border-cyan-400/60 hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed'

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" onClick={e => { e.stopPropagation(); if (!busy) onClose() }}>
      <div
        className="bg-[#111] border-2 border-cyan-500/60 rounded-xl p-6 w-[820px] max-w-full max-h-full overflow-hidden flex flex-col gap-4"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center gap-3">
          <h2 className="text-xl font-bold text-cyan-300">🎧 {onSelect ? 'Vlož zvuk do textu' : 'Knihovna zvuků'}</h2>
          <span className="text-xs opacity-60">{sounds ? (filter ? `${visible.length} z ${sounds.length} zvuků` : `${sounds.length} zvuků`) : ''}</span>
          <button type="button" onClick={() => void reload()} title="Načíst znovu a přepočítat použití" className="ml-auto px-3 h-8 rounded-md border border-white/15 hover:bg-white/10 text-sm">↻ Aktualizovat</button>
          <button type="button" onClick={onClose} className="px-3 h-8 rounded-md border border-white/15 hover:bg-white/10 text-sm">Zavřít</button>
        </div>

        {/* Nahrání: nejdřív druh, pak soubor(y) */}
        <div className="flex items-center gap-2 flex-wrap p-3 rounded-lg bg-white/5 border border-white/10 text-sm">
          <span className="opacity-80">Nahrát nový zvuk jako</span>
          <select
            value={uploadKind}
            onChange={e => setUploadKind(e.target.value as SoundKind)}
            className="h-8 px-2 rounded-md bg-black border border-white/20 text-white"
          >
            {SOUND_KINDS.map(kind => (
              <option key={kind} value={kind}>{SOUND_KIND_LABELS[kind].icon} {SOUND_KIND_LABELS[kind].label}</option>
            ))}
          </select>
          <button
            type="button"
            disabled={!!busy}
            onClick={() => uploadRef.current?.click()}
            className="px-3 h-8 rounded-md bg-cyan-600 hover:bg-cyan-500 font-semibold disabled:opacity-40"
          >
            {busy === 'upload' ? 'Nahrávám…' : '⬆ Vybrat soubor…'}
          </button>
          <span className="text-xs opacity-60">MP3, OGG, WAV, M4A…</span>
        </div>

        <div className="flex items-center gap-2 flex-wrap text-xs">
          <span className="opacity-70">Zobrazit:</span>
          {([null, ...SOUND_KINDS] as (SoundKind | null)[]).map(kind => (
            <button
              key={kind ?? 'all'}
              type="button"
              onClick={() => setFilter(kind)}
              className={`px-2 h-7 rounded-md border transition-colors ${filter === kind ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200' : 'border-white/15 hover:border-white/40'}`}
            >
              {kind ? `${SOUND_KIND_LABELS[kind].icon} ${SOUND_KIND_LABELS[kind].label}` : 'Vše'}
            </button>
          ))}
        </div>
        {error && <div className="text-sm text-red-300">{error}</div>}

        <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-2">
          {sounds === null ? (
            <div className="text-sm opacity-60 py-8 text-center">Načítám…</div>
          ) : sounds.length === 0 ? (
            <div className="text-sm opacity-60 py-8 text-center">Knihovna zvuků je prázdná – nahraj první zvuk výše.</div>
          ) : visible.length === 0 ? (
            <div className="text-sm opacity-60 py-8 text-center">Žádný zvuk tohoto druhu.</div>
          ) : (
            visible.map(sound => {
              const isBusy = busy === sound.path
              const duration = durations[sound.path]
              return (
                <div
                  key={sound.path}
                  onDoubleClick={() => onSelect?.(sound)}
                  className={`flex items-center gap-3 p-2 rounded-lg border bg-white/5 ${highlighted === sound.path ? 'border-cyan-400 ring-1 ring-cyan-400/60' : 'border-white/10'}`}
                >
                  <button type="button" onClick={() => preview(sound)} title="Přehrát v přehrávači" className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-lg flex-shrink-0">▶</button>
                  <div className="flex-1 min-w-0 flex flex-col gap-0.5 text-sm">
                    {renaming?.path === sound.path ? (
                      <form className="flex items-center gap-1" onDoubleClick={e => e.stopPropagation()} onSubmit={e => { e.preventDefault(); handleRename(sound) }}>
                        <input
                          autoFocus
                          value={renaming.value}
                          onChange={e => setRenaming({ path: sound.path, value: e.target.value })}
                          onFocus={e => e.currentTarget.select()}
                          maxLength={190}
                          className="flex-1 min-w-0 h-7 px-2 rounded-md bg-black border border-cyan-400/60 text-white"
                        />
                        <span className="text-xs opacity-60">{sound.name.slice(soundTitle(sound.name).length)}</span>
                        <button type="submit" title="Uložit název" className={smallButton}>✓</button>
                        <button type="button" title="Zrušit" onClick={() => setRenaming(null)} className={smallButton}>✕</button>
                      </form>
                    ) : (
                      <div className="flex items-center gap-1 min-w-0">
                        <span className="truncate font-semibold" title={sound.name}>{sound.name}</span>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => startRename(sound)}
                          title="Přejmenovat v knihovně (uložený soubor ani popisky ikonek v textech se nemění)"
                          className="flex-shrink-0 px-1 rounded opacity-50 hover:opacity-100 hover:bg-white/10 text-xs disabled:opacity-20"
                        >
                          ✎
                        </button>
                      </div>
                    )}
                    <div className="flex items-center gap-2 text-xs opacity-60">
                      {duration !== undefined && Number.isFinite(duration) && <span>{formatTime(duration)}</span>}
                      <span>{formatSize(sound.size)}</span>
                      <span className={sound.usage === 0 ? 'text-amber-300' : ''} title={sound.usage === 0 ? 'Zvuk není vložený v žádném textu' : `Kde se používá:\n${sound.places.join('\n')}`}>
                        {sound.usage === 0 ? 'nepoužitý' : `${sound.usage}× v textu`}
                      </span>
                    </div>
                  </div>
                  <select
                    value={sound.kind}
                    disabled={isBusy}
                    onChange={e => void handleKind(sound, e.target.value as SoundKind)}
                    title="Druh zvuku (změní se i u ikonek v textech)"
                    className="h-7 px-1 rounded-md bg-black border border-white/20 text-xs text-white"
                  >
                    {SOUND_KINDS.map(kind => (
                      <option key={kind} value={kind}>{SOUND_KIND_LABELS[kind].icon} {SOUND_KIND_LABELS[kind].label}</option>
                    ))}
                  </select>
                  {onSelect && (
                    <button type="button" disabled={isBusy} onClick={() => onSelect(sound)} className={`${smallButton} text-cyan-300`}>Vložit</button>
                  )}
                  <button
                    type="button"
                    title="Nahradit jiným souborem (všude v textech)"
                    disabled={isBusy}
                    onClick={() => { replacingRef.current = sound.path; replaceRef.current?.click() }}
                    className={smallButton}
                  >
                    🔁
                  </button>
                  <button
                    type="button"
                    title="Smazat z knihovny i z textů"
                    disabled={isBusy}
                    onClick={() => handleDelete(sound)}
                    className={`${smallButton} hover:bg-red-500/30 hover:border-red-400/60`}
                  >
                    🗑
                  </button>
                </div>
              )
            })
          )}
        </div>

        <input
          ref={uploadRef}
          type="file"
          accept={AUDIO_ACCEPT}
          multiple
          className="hidden"
          onChange={e => {
            const files = Array.from(e.target.files ?? [])
            e.target.value = ''
            if (files.length) void handleUpload(files)
          }}
        />
        <input
          ref={replaceRef}
          type="file"
          accept={AUDIO_ACCEPT}
          className="hidden"
          onChange={e => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) handleReplaceFile(file)
          }}
        />
      </div>
    </div>
  )
}
