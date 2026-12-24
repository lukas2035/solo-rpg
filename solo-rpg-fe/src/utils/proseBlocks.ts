import { Extension, type Editor } from '@tiptap/react'
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { closeHistory } from '@tiptap/pm/history'
import { Fragment, Slice, type Node as PmNode } from '@tiptap/pm/model'
import { PROSE_BLOCK_ID_ATTR, PROSE_BLOCK_ID_NODES, type ProseDoc, type ProseNode } from '@solo-rpg/shared'

/**
 * Stabilní id textových bloků prózy (odstavce a nadpisy mimo tabulky, viz PROSE_BLOCK_ID_ATTR) a značení bloků
 * třídami (výběr a zvýraznění bloků z modulů). Atribut je registrovaný vždy, aby se id v dokumentu neztratila;
 * nová id ale rozdává jen editor, kterému to `enabled()` dovolí.
 */

const BLOCK_TYPES = new Set(PROSE_BLOCK_ID_NODES)
const idsKey = new PluginKey('proseBlockIds')
const marksKey = new PluginKey<DecorationSet>('proseBlockMarks')

/** Meta transakce pro plugin id: `assign` = rozdat chybějící id, `skip` = v této transakci id nerozdávat */
type IdsMeta = 'assign' | 'skip'

/** Třídy a tooltip bloku podle jeho id (výběr / zvýraznění) */
export type BlockMarks = ReadonlyMap<string, { className: string; title?: string }>

const newBlockId = () => `b_${Array.from(crypto.getRandomValues(new Uint8Array(6)), b => (b % 36).toString(36)).join('')}`

const blockIdOf = (node: PmNode): string | null => {
  const id = node.attrs[PROSE_BLOCK_ID_ATTR]
  return typeof id === 'string' && id ? id : null
}

/** Textové bloky s id (i bez id) v pořadí dokumentu, bez tabulek */
function forEachBlock(doc: PmNode, fn: (node: PmNode, pos: number) => void, from = 0, to = doc.content.size): void {
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name === 'table') return false
    if (!node.isTextblock) return true
    if (BLOCK_TYPES.has(node.type.name)) fn(node, pos)
    return false
  })
}

/** Rozdá id blokům bez id a opraví duplicity (druhý výskyt dostane nové id) */
function assignIds(tr: Transaction): Transaction {
  const seen = new Set<string>()
  let previous: { node: PmNode; pos: number; id: string } | null = null
  forEachBlock(tr.doc, (node, pos) => {
    let id = blockIdOf(node)
    if (id && seen.has(id)) id = null
    if (!id) {
      id = newBlockId()
      // Enter na začátku bloku: původní id zůstalo prázdnému bloku nahoře a text se přesunul do nového bloku pod ním –
      // id patří textu, takže si je vymění
      if (previous && previous.pos + previous.node.nodeSize === pos && !previous.node.textContent && node.textContent) {
        tr.setNodeMarkup(previous.pos, undefined, { ...previous.node.attrs, [PROSE_BLOCK_ID_ATTR]: id })
        id = previous.id
      }
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, [PROSE_BLOCK_ID_ATTR]: id })
    }
    seen.add(id)
    previous = { node, pos, id }
  })
  return tr
}

/** Vložený obsah (schránka, přetažení) id nenese – jinak by vznikla dvojčata bloků, ze kterých se text zkopíroval */
function stripIds(fragment: Fragment): Fragment {
  const nodes: PmNode[] = []
  fragment.forEach(node => {
    if (node.isText) {
      nodes.push(node)
      return
    }
    const content = stripIds(node.content)
    nodes.push(BLOCK_TYPES.has(node.type.name) && blockIdOf(node)
      ? node.type.create({ ...node.attrs, [PROSE_BLOCK_ID_ATTR]: null }, content, node.marks)
      : node.copy(content))
  })
  return Fragment.fromArray(nodes)
}

export interface ProseBlocksOptions {
  /** Smí editor rozdávat nová id? (čte se při každé transakci) */
  enabled: () => boolean
}

export const ProseBlocks = Extension.create<ProseBlocksOptions>({
  name: 'proseBlocks',

  addOptions() {
    return { enabled: () => false }
  },

  addGlobalAttributes() {
    return [{
      types: [...BLOCK_TYPES],
      attributes: {
        [PROSE_BLOCK_ID_ATTR]: {
          default: null,
          // Nová část rozděleného bloku dostane nové id, původní id zůstane první části
          keepOnSplit: false,
          parseHTML: element => element.getAttribute('data-block-id'),
          renderHTML: attrs => (attrs[PROSE_BLOCK_ID_ATTR] ? { 'data-block-id': attrs[PROSE_BLOCK_ID_ATTR] } : {}),
        },
      },
    }]
  },

  addProseMirrorPlugins() {
    const { enabled } = this.options
    return [
      new Plugin({
        key: idsKey,
        props: {
          transformPasted: slice => new Slice(stripIds(slice.content), slice.openStart, slice.openEnd),
        },
        appendTransaction(transactions, _old, state) {
          if (!enabled()) return null
          const metas = transactions.map(t => t.getMeta(idsKey) as IdsMeta | undefined)
          if (metas.includes('skip')) return null
          // Načtení dokumentu (setContent bez události update) se přeskočí – id rozdá až `assignProseBlockIds`, aby se uložila
          const edited = transactions.some(t => t.docChanged && !t.getMeta('preventUpdate'))
          if (!edited && !metas.includes('assign')) return null
          const tr = assignIds(state.tr)
          return tr.docChanged ? tr : null
        },
      }),
      new Plugin<DecorationSet>({
        key: marksKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, set, _old, state) {
            const marks = tr.getMeta(marksKey) as BlockMarks | undefined
            if (marks === undefined) return tr.docChanged ? set.map(tr.mapping, tr.doc) : set
            return buildMarks(state.doc, marks)
          },
        },
        props: {
          decorations: state => marksKey.getState(state),
        },
      }),
    ]
  },
})

/** Poslední nastavené značení – při změně dokumentu se dekorace jen posouvají, nové bloky ho proto dostanou přes `setProseBlockMarks` */
function buildMarks(doc: PmNode, marks: BlockMarks): DecorationSet {
  if (marks.size === 0) return DecorationSet.empty
  const decorations: Decoration[] = []
  forEachBlock(doc, (node, pos) => {
    const id = blockIdOf(node)
    const mark = id ? marks.get(id) : undefined
    if (mark) decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: mark.className, ...(mark.title ? { title: mark.title } : {}) }))
  })
  return DecorationSet.create(doc, decorations)
}

/** Rozdá id všem blokům bez id (po zapnutí id nebo načtení dokumentu); změna se uloží jako běžná úprava, mimo historii Ctrl+Z */
export function assignProseBlockIds(editor: Editor): void {
  editor.view.dispatch(editor.state.tr.setMeta(idsKey, 'assign' satisfies IdsMeta).setMeta('addToHistory', false))
}

/** Odstraní z dokumentu všechna id bloků */
export function clearProseBlockIds(editor: Editor): void {
  const tr = editor.state.tr.setMeta(idsKey, 'skip' satisfies IdsMeta).setMeta('addToHistory', false)
  forEachBlock(tr.doc, (node, pos) => {
    if (blockIdOf(node)) tr.setNodeMarkup(pos, undefined, { ...node.attrs, [PROSE_BLOCK_ID_ATTR]: null })
  })
  if (tr.docChanged) editor.view.dispatch(tr)
}

/** Nastaví třídy (a tooltip) blokům podle id; prázdná mapa značení zruší */
export function setProseBlockMarks(editor: Editor, marks: BlockMarks): void {
  editor.view.dispatch(editor.state.tr.setMeta(marksKey, marks).setMeta('addToHistory', false))
}

/** Id textového bloku na pozici dokumentu (nejbližší blok s id, který pozici obsahuje); null = žádný */
export function proseBlockIdAt(view: EditorView, pos: number): string | null {
  const $pos = view.state.doc.resolve(pos)
  for (let depth = $pos.depth; depth >= 0; depth--) {
    const node = $pos.node(depth)
    if (node.type.name === 'table') return null
    if (BLOCK_TYPES.has(node.type.name)) return blockIdOf(node)
  }
  // Klik přímo na hranici bloku (pozice před ním)
  const after = $pos.nodeAfter
  return after && BLOCK_TYPES.has(after.type.name) ? blockIdOf(after) : null
}

/** Id bloků s textem v rozsahu dokumentu v pořadí (před nahrazením úseku – viz `restoreProseBlockIds`) */
export function proseBlockIdsIn(doc: PmNode, from: number, to: number): string[] {
  const ids: string[] = []
  forEachBlock(doc, node => {
    const id = blockIdOf(node)
    if (id && node.textContent.trim()) ids.push(id)
  }, from, to)
  return ids
}

/** Id bloků s textem, které celé leží v rozsahu dokumentu, v pořadí (bloky, které rozsah jen protíná, se vynechají) */
export function proseBlockIdsInside(doc: PmNode, from: number, to: number): string[] {
  const ids: string[] = []
  forEachBlock(doc, (node, pos) => {
    const id = blockIdOf(node)
    if (id && pos >= from && pos + node.nodeSize <= to && node.textContent.trim()) ids.push(id)
  }, from, to)
  return ids
}

/** Začátek prázdných odstavců na konci dokumentu (bez nich = konec dokumentu) */
export function trailingBlankStart(doc: PmNode): number {
  let pos = doc.content.size
  for (let i = doc.childCount - 1; i >= 0; i--) {
    const node = doc.child(i)
    if (node.type.name !== 'paragraph' || node.content.size > 0) break
    pos -= node.nodeSize
  }
  return pos
}

/**
 * Odstraní textový blok s daným id a vše za ním (samostatný krok historie Ctrl+Z). Začíná‑li blokem seznam nebo
 * citace, zmizí celé. Vrací false, když blok v dokumentu není.
 */
export function truncateProseFrom(editor: Editor, blockId: string): boolean {
  const { doc, schema, tr } = editor.state
  let start = -1
  forEachBlock(doc, (node, pos) => { if (start < 0 && blockIdOf(node) === blockId) start = pos })
  if (start < 0) return false
  let $start = doc.resolve(start)
  while ($start.depth > 0 && $start.index() === 0) $start = doc.resolve($start.before())
  start = $start.pos
  closeHistory(tr)
  // Dokument musí mít aspoň jeden blok
  if (start === 0) tr.replaceWith(0, doc.content.size, schema.nodes.paragraph.create())
  else tr.delete(start, doc.content.size)
  editor.view.dispatch(tr)
  return true
}

/** Rozsah dokumentu, který transakce změnila (v pozicích po změně); null = nic */
export function changedRange(tr: Transaction): { from: number; to: number } | null {
  let from = Infinity
  let to = -Infinity
  tr.mapping.maps.forEach((map, i) => {
    const rest = tr.mapping.slice(i + 1)
    map.forEach((_oldFrom, _oldTo, newFrom, newTo) => {
      from = Math.min(from, rest.map(newFrom, -1))
      to = Math.max(to, rest.map(newTo, 1))
    })
  })
  return from <= to ? { from, to } : null
}

/**
 * Po nahrazení úseku textem od AI (korekce, přepracování) vrátí blokům s textem v novém úseku postupně id bloků
 * původního úseku – nahrávky a další data navázaná na id tak zůstanou u bloků (jen jejich text se změnil).
 */
export function restoreProseBlockIds(tr: Transaction, from: number, to: number, ids: readonly string[]): void {
  if (ids.length === 0) return
  const used = new Set<string>()
  forEachBlock(tr.doc, node => {
    const id = blockIdOf(node)
    if (id) used.add(id)
  }, 0, from)
  forEachBlock(tr.doc, node => {
    const id = blockIdOf(node)
    if (id) used.add(id)
  }, Math.min(to, tr.doc.content.size), tr.doc.content.size)
  const queue = ids.filter(id => !used.has(id))
  forEachBlock(tr.doc, (node, pos) => {
    if (!node.textContent.trim()) return
    const id = queue.shift()
    if (id) tr.setNodeMarkup(pos, undefined, { ...node.attrs, [PROSE_BLOCK_ID_ATTR]: id })
  }, from, Math.min(to, tr.doc.content.size))
}

/** Dokument k uložení: bez prázdných atributů id (dokument bez zapnutých id zůstane takový, jaký byl) */
export function withoutEmptyBlockIds(doc: ProseDoc): ProseDoc {
  const clean = (node: ProseNode): ProseNode => {
    let next = node
    if (node.attrs && PROSE_BLOCK_ID_ATTR in node.attrs && !node.attrs[PROSE_BLOCK_ID_ATTR]) {
      const { [PROSE_BLOCK_ID_ATTR]: _removed, ...attrs } = node.attrs
      next = Object.keys(attrs).length ? { ...node, attrs } : (({ attrs: _a, ...rest }) => rest)(node)
    }
    return next.content ? { ...next, content: next.content.map(clean) } : next
  }
  return { ...doc, content: doc.content?.map(clean) }
}
