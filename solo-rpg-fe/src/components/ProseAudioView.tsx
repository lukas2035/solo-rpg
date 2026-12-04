import { useContext, useEffect, useRef, useState } from 'react'
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import { proseAudioAttrs, type ProseAudioAttrs, type ProseNode } from '@solo-rpg/shared'
import { assetUrl, useAssetVersion } from '../utils/api'
import { formatTimeInput, parseTime, playSound, useAudioTracks } from '../utils/audioPlayer'
import { ProseAudioContext, rangeLabel } from '../utils/proseAudio'

export default function ProseAudioView({ node, updateAttributes, deleteNode, selected, editor }: NodeViewProps) {
  const { game } = useContext(ProseAudioContext)
  const version = useAssetVersion()
  const tracks = useAudioTracks()
  const audio = proseAudioAttrs(node.toJSON() as ProseNode)
  const url = audio ? assetUrl(game, audio.src, version) : null
  const [editing, setEditing] = useState(false)
  const ambient = audio?.kind === 'ambient'
  const range = audio ? rangeLabel(audio.start, audio.end) : ''
  // Ikonka, jejíž zvuk je právě v přehrávači, svítí
  const inPlayer = !!url && tracks.some(t =>
    t.url.replace(/\?.*$/, '') === url.replace(/\?.*$/, '') && t.start === audio?.start && t.end === audio?.end)

  const play = () => {
    if (!audio || !url) return
    playSound({ url, title: audio.title || 'Zvuk', kind: audio.kind, start: audio.start, end: audio.end })
  }

  return (
    <NodeViewWrapper as="div" className="prose-audio group relative my-1 font-sans" data-drag-handle>
      <div contentEditable={false} className="inline-flex items-center gap-1">
        <button
          type="button"
          onClick={play}
          disabled={!url}
          title={url
            ? `${ambient ? 'Ambientní zvuk' : 'Namluvený příběh'}${range ? ` (${range})` : ''} – kliknutím přehrát`
            : 'Zvuk chybí v knihovně'}
          className={`inline-flex items-center gap-1.5 max-w-[28rem] pl-2 pr-3 h-7 rounded-full border text-sm leading-none text-white shadow transition-colors disabled:opacity-50 ${
            ambient ? 'bg-emerald-950/80 border-emerald-400/60 hover:bg-emerald-800/80' : 'bg-cyan-950/80 border-cyan-400/60 hover:bg-cyan-800/80'
          } ${selected || inPlayer ? 'ring-2 ring-[var(--accent)]' : ''}`}
        >
          <span aria-hidden>{inPlayer ? '🔉' : '🔊'}</span>
          <span className="truncate">{audio?.title || (ambient ? 'Ambient' : 'Příběh')}</span>
          {range && <span className="opacity-70 text-xs whitespace-nowrap">{range}</span>}
        </button>
        {editor.isEditable && (
          <button
            type="button"
            title="Upravit popisek a úsek nahrávky"
            onClick={() => setEditing(v => !v)}
            className={`w-7 h-7 rounded-full text-xs text-white bg-black/60 border border-white/20 hover:bg-white/20 transition-opacity ${
              editing || selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
            }`}
          >
            ✎
          </button>
        )}
      </div>
      {editing && audio && editor.isEditable && (
        <AudioEditPopover
          audio={audio}
          onSave={attrs => { updateAttributes(attrs); setEditing(false) }}
          onDelete={() => deleteNode()}
          onClose={() => setEditing(false)}
        />
      )}
    </NodeViewWrapper>
  )
}

function AudioEditPopover({ audio, onSave, onDelete, onClose }: {
  audio: ProseAudioAttrs
  onSave: (attrs: Pick<ProseAudioAttrs, 'title' | 'start' | 'end'>) => void
  onDelete: () => void
  onClose: () => void
}) {
  const [title, setTitle] = useState(audio.title)
  const [start, setStart] = useState(formatTimeInput(audio.start))
  const [end, setEnd] = useState(formatTimeInput(audio.end))
  const boxRef = useRef<HTMLDivElement | null>(null)
  const startValue = parseTime(start)
  const endValue = parseTime(end)
  const error = startValue === undefined || endValue === undefined
    ? 'Čas zadej jako sekundy nebo m:ss (např. 90 nebo 1:30).'
    : startValue !== null && endValue !== null && endValue <= startValue
      ? 'Konec musí být až za začátkem.'
      : null

  useEffect(() => {
    const close = (e: MouseEvent) => { if (!boxRef.current?.contains(e.target as globalThis.Node)) onClose() }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [onClose])

  const save = () => {
    if (error || startValue === undefined || endValue === undefined) return
    onSave({ title: title.trim(), start: startValue, end: endValue })
  }

  const input = 'h-8 px-2 rounded-md bg-black/60 border border-white/20 text-sm text-white focus:outline-none focus:border-cyan-400'

  return (
    <div
      ref={boxRef}
      contentEditable={false}
      onKeyDown={e => {
        if (e.key === 'Enter') { e.preventDefault(); save() }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose() }
      }}
      className="absolute left-0 top-full mt-1 z-30 w-80 p-3 rounded-lg bg-neutral-900 border border-white/15 shadow-xl text-white text-sm flex flex-col gap-2"
    >
      <div className="text-xs opacity-70">
        {audio.kind === 'ambient' ? '🌧 Ambientní zvuk' : '🎙 Namluvený příběh'} · druh se mění v 🎧 knihovně zvuků
      </div>
      <label className="flex flex-col gap-1">
        <span className="text-xs opacity-70">Popisek</span>
        <input autoFocus value={title} onChange={e => setTitle(e.target.value)} className={input} />
      </label>
      <div className="flex gap-2">
        <label className="flex-1 flex flex-col gap-1">
          <span className="text-xs opacity-70">Od (m:ss)</span>
          <input value={start} placeholder="začátek" onChange={e => setStart(e.target.value)} className={input} />
        </label>
        <label className="flex-1 flex flex-col gap-1">
          <span className="text-xs opacity-70">Do (m:ss)</span>
          <input value={end} placeholder="konec" onChange={e => setEnd(e.target.value)} className={input} />
        </label>
      </div>
      <div className="text-xs opacity-60">Prázdné = od začátku / do konce nahrávky. Úsek jde odměřit v přehrávači.</div>
      {error && <div className="text-xs text-red-300">{error}</div>}
      <div className="flex gap-2">
        <button type="button" onClick={save} disabled={!!error} className="flex-1 h-8 rounded-md bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 font-semibold">
          Uložit
        </button>
        <button type="button" onClick={onClose} className="px-3 h-8 rounded-md border border-white/20 hover:bg-white/10">Zrušit</button>
        <button type="button" onClick={onDelete} title="Odstranit ikonku z textu (zvuk v knihovně zůstane)" className="px-3 h-8 rounded-md border border-white/20 hover:bg-red-500/40">
          🗑
        </button>
      </div>
    </div>
  )
}
