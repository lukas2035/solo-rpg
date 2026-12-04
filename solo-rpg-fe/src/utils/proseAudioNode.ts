import { Node, mergeAttributes, ReactNodeViewRenderer } from '@tiptap/react'
import { PROSE_AUDIO_NODE, parseProseAudioMarkdown, proseAudioAttrs, proseAudioToMarkdown, type ProseAudioAttrs, type ProseNode } from '@solo-rpg/shared'
import ProseAudioView from '../components/ProseAudioView'

/**
 * Ikonka zvuku v textu prózy (blokový uzel `audio`, atributy viz ProseAudioAttrs). Klik ji pustí v plovoucím
 * přehrávači; v editaci jde přes ✎ změnit popisek a úsek nahrávky (od–do), aby šla jedna dlouhá nahrávka
 * použít na více místech textu. V markdownu (AI, korekce, export) má tvar z `proseAudioToMarkdown`.
 */

const seconds = (value: string | null) => {
  if (value === null || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 ? n : null
}

export const ProseAudio = Node.create({
  name: PROSE_AUDIO_NODE,
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      src: { default: null, parseHTML: el => el.getAttribute('data-src'), renderHTML: attrs => ({ 'data-src': attrs.src }) },
      kind: {
        default: 'narration',
        parseHTML: el => (el.getAttribute('data-kind') === 'ambient' ? 'ambient' : 'narration'),
        renderHTML: attrs => ({ 'data-kind': attrs.kind }),
      },
      title: { default: '', parseHTML: el => el.getAttribute('data-title') ?? '', renderHTML: attrs => ({ 'data-title': attrs.title }) },
      start: {
        default: null,
        parseHTML: el => seconds(el.getAttribute('data-start')),
        renderHTML: attrs => (attrs.start === null ? {} : { 'data-start': String(attrs.start) }),
      },
      end: {
        default: null,
        parseHTML: el => seconds(el.getAttribute('data-end')),
        renderHTML: attrs => (attrs.end === null ? {} : { 'data-end': String(attrs.end) }),
      },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-prose-audio]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return ['div', mergeAttributes({ 'data-prose-audio': '' }, HTMLAttributes), `🔊 ${node.attrs.title ?? ''}`]
  },

  renderText({ node }) {
    return `🔊 ${node.attrs.title ?? ''}`
  },

  addNodeView() {
    return ReactNodeViewRenderer(ProseAudioView)
  },

  // Markdown (@tiptap/markdown): celý řádek `![🔊 …](…) <!-- sound … -->` je jeden blok – musí se rozpoznat dřív,
  // než by ho marked vzal jako obrázek a HTML komentář
  markdownTokenizer: {
    name: PROSE_AUDIO_NODE,
    level: 'block',
    start: (src: string) => src.search(/^ {0,3}!\[🔊/m),
    tokenize: (src: string) => {
      const match = src.match(/^ {0,3}(!\[🔊[^\n]*?-->)[ \t]*(?:\n+|$)/)
      const audio = match ? parseProseAudioMarkdown(match[1]) : null
      if (!match || !audio) return undefined
      return { type: PROSE_AUDIO_NODE, raw: match[0], audio }
    },
  },

  parseMarkdown: (token, helpers) => helpers.createNode(PROSE_AUDIO_NODE, token.audio as ProseAudioAttrs, []),

  renderMarkdown: node => {
    const audio = proseAudioAttrs(node as ProseNode)
    return audio ? proseAudioToMarkdown(audio) : ''
  },
})

