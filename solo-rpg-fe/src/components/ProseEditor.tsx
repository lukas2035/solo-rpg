import { createContext, useCallback, useContext, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react'
import { EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor, useEditorState, type Editor, type JSONContent, type NodeViewProps } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Image from '@tiptap/extension-image'
import { Placeholder } from '@tiptap/extensions'
import { Markdown } from '@tiptap/markdown'
import { TableKit } from '@tiptap/extension-table'
import Highlight from '@tiptap/extension-highlight'
import { importedTablesToNodes, PROSE_AUDIO_NODE, type ImageRef, type ProseAiRequest, type ProseBackground, type ProseDoc, type ProseFont, type ProseFontPreset, type ProseImageLayout, type ProsePromptEntry, type ProseSound, type SceneCorrectionRequest, type SceneCorrectionResponse } from '@solo-rpg/shared'
import { assetUrl, useAssetVersion } from '../utils/api'
import { proseBackgroundStyle, proseFontStyle } from '../utils/proseStyle'
import { imageFilesFrom, imageUrlFromTransfer } from '../utils/imageTransfer'
import ProseAiModal, { type ProseAiDraft, type ProseRewriteTarget } from './ProseAiModal'
import ProseCorrectionModal from './ProseCorrectionModal'
import ProseBackgroundModal, { type ProseBackgroundDraft } from './ProseBackgroundModal'
import ProseFontModal from './ProseFontModal'
import ProseImageLibraryModal from './ProseImageLibraryModal'
import ProseSoundLibraryModal from './ProseSoundLibraryModal'
import { ProseAudio } from '../utils/proseAudioNode'
import { ProseAudioContext, soundTitle } from '../utils/proseAudio'
import FloatingPortrait from './FloatingPortrait'
import PortraitModal from './PortraitModal'
import TableInsertModal, { type TableInsertSpec } from './TableInsertModal'
import TableContextMenu from './TableContextMenu'
import { restoreMissingImages } from '../utils/proseImages'
import { ALTGR_CLEANUP_WINDOW_MS, stripDeadKey } from '../utils/deadKeys'
import { assignProseBlockIds, changedRange, clearProseBlockIds, proseBlockIdAt, proseBlockIdsIn, proseBlockIdsInside, ProseBlocks, restoreProseBlockIds, setProseBlockMarks, trailingBlankStart, truncateProseFrom, withoutEmptyBlockIds, type BlockMarks } from '../utils/proseBlocks'
import { useProseBlocksInternal, type ProseBlocksHost } from '../moduleHost/context'
import type { PickState } from '@solo-rpg/module-sdk/client'

/**
 * Textový editor pro scény v režimu „próza“ a pro poznámkové listy (WYSIWYG markdown přes TipTap/ProseMirror).
 *
 * Dokument se drží jako TipTap JSON (ProseDoc) a ukládá se automaticky s prodlevou; při odchodu ze scény
 * se rozpracovaný stav uloží okamžitě. Obrázky v textu nesou jako `src` odkaz do vaultu (ImageRef),
 * na URL se překládají až při vykreslení – export i přesun vaultu tak nic nerozbijí.
 *
 * AI a změna vzhledu (pozadí, písmo) jsou volitelné – poznámky je nepotřebují a příslušná tlačítka se skryjí.
 */

interface ProseEditorProps {
  game: string
  /** Id dokumentu (scéna nebo poznámkový list) – změna přepne dokument (a uloží ten předchozí) */
  sceneId: string
  /** Načtený dokument; null = nový prázdný, undefined = ještě se načítá (editor je zatím jen pro čtení) */
  doc: ProseDoc | null | undefined
  /** Vzhled stránky (per scéna): pozadí a písmo */
  background: ProseBackground
  font: ProseFont
  /** Knihovna písem kampaně (GameSettings.proseFonts) */
  fontPresets?: ProseFontPreset[]
  onSave: (sceneId: string, doc: ProseDoc) => Promise<void>
  /** Uloží obrázek (soubor nebo URL) do vaultu a vrátí odkaz pro `src` */
  onUploadImage: (image: File | string) => Promise<ImageRef>
  /** Uloží pozadí scény; nový soubor / URL v `image` rodič nejdřív nahraje. Bez handleru se tlačítko skryje */
  onBackgroundChange?: (draft: ProseBackgroundDraft) => Promise<void>
  onFontChange?: (font: ProseFont) => Promise<void>
  onFontPresetsChange?: (presets: ProseFontPreset[]) => Promise<void>
  /** Knihovna obrázků změnila odkazy (nahrazení / smazání) – rodič znovu načte scény a dokument */
  onLibraryChanged: () => Promise<void>
  /** Historie AI této scény – pokyny i odpovědi (nejnovější první) */
  aiPrompts?: ProsePromptEntry[]
  /** Pošle požadavek AI a vrátí markdown od modelu (pokračování, nebo nový úsek místo označeného). Bez handleru se AI skryje */
  onGenerateAi?: (body: ProseAiRequest) => Promise<string>
  onDeleteAiPrompt?: (entry: ProsePromptEntry) => Promise<void>
  /** Otevře historii běhů AI scény se stopou (tlačítko 🔍 v dialogu AI); bez handleru se tlačítko skryje */
  onShowAiRuns?: () => void
  /** Ruční korekce celé scény (🩹): pošle bloky textu korektorovi a vrátí opravené. Bez handleru se tlačítko skryje */
  onCorrect?: (blocks: SceneCorrectionRequest['blocks']) => Promise<SceneCorrectionResponse>
  /** Text prázdného dokumentu */
  placeholder?: string
  /** Třídy vnějšího obalu (výchozí = karta s okraji ve scéně; plovoucí okno chce vyplnit celý prostor) */
  className?: string
  /** Vlastní obsah na začátku lišty (např. výběr poznámkového listu) */
  toolbarStart?: React.ReactNode
  /**
   * Mluvčí pro zkratky Alt/Ctrl/AltGr+číslo (stejně jako v hraném režimu): index 0 = vypravěč (klávesa 0),
   * 1–9 = postavy. Zkratka vloží nový odstavec s „Jméno: “ a kurzorem za mezerou.
   */
  speakers?: (string | null)[]
  /** Zapne / vypne interaktivní pohled (tlačítko 📺 v liště); bez handleru se tlačítko skryje */
  onToggleInteractive?: () => void
  /**
   * Interaktivní pohled: klik na obrázek v textu ho pošle rodiči (zobrazí se velký vedle textu) a lišta nad obrázkem
   * (obtékání, nahrazení, smazání…) se skryje – obrázky se v tomto pohledu neupravují.
   */
  interactive?: boolean
  onImageClick?: (url: string) => void
  /**
   * Interaktivní pohled: automatické přepínání obrázku vlevo podle scrollování – hlásí obrázek z textu, ke kterému čtenář
   * doscrolloval (poslední, jehož horní okraj je nad 60 % výšky stránky; jinak první v textu); null = text nemá obrázek.
   * Bez handleru se obrázek přepíná jen kliknutím.
   */
  onVisibleImageChange?: (url: string | null) => void
  /** Interaktivní pohled: obrázky v textu zmenšit na malé ikonky (předvolba kampaně `interactiveProseImageIcons`) */
  imageIcons?: boolean
  /** Přepnutí ikonek tlačítkem v liště interaktivního pohledu (uloží se do předvoleb kampaně) */
  onImageIconsChange?: (icons: boolean) => void
  /** URL obrázku právě zobrazeného vlevo v interaktivním pohledu – v režimu ikonek je jeho ikonka v rámečku */
  shownImage?: string | null
  /**
   * Zvuky v textu: tlačítka pro vložení zvuku z knihovny a správu knihovny zvuků (zatím jen próza scén).
   * Bez toho se tlačítka skryjí; už vložené ikonky zvuků se ale zobrazují a přehrávají vždy.
   */
  soundsEnabled?: boolean
  /** Nabídnout u obrázků rozložení „ikonka“ (zatím jen próza scén); už nastavené ikonky se zobrazují vždy */
  imageIconLayout?: boolean
  /**
   * Napojit textové bloky na host modulů (jen próza scén): id bloků na žádost modulu (`useProseBlockIds`), výběr
   * bloků (`useProseBlockPicker`) a jejich zvýraznění (`useProseBlockHighlight`)
   */
  moduleBlocks?: boolean
  /** Značky u textových bloků s id (slot modulů `scene.proseBlockBadges`) – v pravém okraji stránky u začátku bloku */
  blockBadges?: (blockId: string) => React.ReactNode
  /** Vlastní obsah na konci lišty, před stavem uložení (slot modulů `scene.proseToolbar`) */
  toolbarEnd?: React.ReactNode
  /**
   * Obsah na konci stránky hned pod textem – roluje s ním a drží šířku jeho sloupce (slot modulů `scene.proseEnd`).
   * Dokud v něm nic není, stránka vypadá jako bez něj.
   */
  pageEnd?: React.ReactNode
  /** Úzký sloupec vpravo od textu (galerie fotopříběhu); má výšku stránky a při posouvání textu zůstává na místě */
  aside?: React.ReactNode
  ref?: Ref<ProseEditorHandle>
}

/** Ovládání editoru zvenku (vkládání textu od generátorů modulů) */
export interface ProseEditorHandle {
  /**
   * Vloží markdown. `cursor` (výchozí) = na pozici kurzoru – jen pokud hráč do dokumentu od jeho načtení klikl; jinak
   * na konec. `end` = vždy na konec: kurzor ani fokus se nezmění a stránka se posune na začátek nového textu. Vrací id
   * vložených textových bloků (jsou‑li id zapnutá). Editor, který se ještě načítá, vyhodí chybu.
   */
  insertMarkdown(markdown: string, at?: 'cursor' | 'end'): string[]
  /** Uloží rozpracované změny hned; nepodaří‑li se to, vyhodí chybu */
  save(): Promise<void>
  /** Odstraní z dokumentu id textových bloků a uloží ho */
  clearBlockIds(): Promise<void>
  /** Odstraní blok s id a vše za ním a dokument uloží; false = blok v dokumentu není */
  truncateFrom(blockId: string): Promise<boolean>
}

/** Úsek dokumentu k přepracování AI: pozice v ProseMirroru + markdown úseku a textu kolem (kontext pro model) */
interface AiSelectionRange extends ProseRewriteTarget {
  from: number
  to: number
}

/** Rozpracovaný návrh úpravy: úsek, pokyn a text od AI čekající na potvrzení */
interface AiDraft extends ProseAiDraft {
  range: AiSelectionRange
}

/** Blok nejvyšší úrovně dokumentu poslaný ke korekci: pozice + markdown v okamžiku spuštění */
interface CorrectionBlockRange {
  from: number
  to: number
  markdown: string
  /** Souvislý úsek textu (mezi obrázky, tabulkami…) – literární revize ho přepisuje jako celek */
  segment: number
}

interface ProseCorrectionState {
  sceneId: string
  blocks: CorrectionBlockRange[]
  busy: boolean
  error: string | null
  result: SceneCorrectionResponse | null
}

/** Bloky, které korektor nedostane (nemají text k opravě, nebo by je markdown mohl rozbít) */
const CORRECTION_SKIPPED_NODES = new Set(['image', 'table', 'horizontalRule', 'codeBlock', PROSE_AUDIO_NODE])

/** Textové bloky nejvyšší úrovně dokumentu pro korekci (bez obrázků, zvuků, tabulek a prázdných odstavců) */
function captureCorrectionBlocks(ed: Editor): CorrectionBlockRange[] {
  const blocks: CorrectionBlockRange[] = []
  let segment = 0
  ed.state.doc.forEach((node, offset) => {
    let hasImage = false
    node.descendants(child => {
      if (child.type.name === 'image' || child.type.name === PROSE_AUDIO_NODE) hasImage = true
      return !hasImage
    })
    // Obrázek, zvuk, tabulka… přeruší souvislý úsek textu (prázdný odstavec ne)
    if (CORRECTION_SKIPPED_NODES.has(node.type.name) || hasImage) {
      if (blocks.at(-1)?.segment === segment) segment++
      return
    }
    if (!node.textContent.trim()) return
    const markdown = rangeToMarkdown(ed, offset, offset + node.nodeSize)
    if (markdown) blocks.push({ from: offset, to: offset + node.nodeSize, markdown, segment })
  })
  return blocks
}

/**
 * Změny z výsledku korekce jako náhrady rozsahů bloků (indexy včetně) ve vzestupném pořadí: literární revize vrací
 * celé úseky v `groups`, ostatní druhy korekce jednotlivé bloky v `blocks`.
 */
function correctionReplacements(state: ProseCorrectionState): { from: number; to: number; text: string }[] {
  const result = state.result
  if (!result) return []
  if (result.groups) return [...result.groups].sort((a, b) => a.from - b.from)
  return state.blocks.flatMap((block, i) => {
    const corrected = result.blocks[i]
    return corrected !== undefined && corrected !== block.markdown ? [{ from: i, to: i, text: corrected }] : []
  })
}

const SAVE_DELAY_MS = 1000

/** Posune stránku tak, aby blok nejvyšší úrovně na pozici dokumentu začínal kousek pod jejím horním okrajem */
function scrollBlockToTop(ed: Editor, page: HTMLElement | null, pos: number) {
  const node = ed.view.nodeDOM(pos)
  if (!page || !(node instanceof HTMLElement)) return
  const top = page.scrollTop + node.getBoundingClientRect().top - page.getBoundingClientRect().top
  page.scrollTo({ top: Math.max(0, top - 24), behavior: 'smooth' })
}

/** Prázdný dokument TipTapu (jeden prázdný odstavec) */
const EMPTY_DOC: ProseDoc = { type: 'doc', content: [{ type: 'paragraph' }] }

// Kontext pro NodeView obrázku (TipTap 3 vykresluje React NodeView uvnitř stromu editoru, takže context projde)
interface ProseImageContextValue {
  game: string
  onReplace: (pos: number, image: File | string) => void
  /** Otevřít obrázek v plovoucím okně (dvojklik na obrázek nebo 🗗 v jeho liště) */
  onFloat: (src: ImageRef) => void
  /** Zobrazit obrázek na celou obrazovku (⛶ v jeho liště) */
  onFullscreen: (url: string) => void
  /** Interaktivní pohled: klik na obrázek volá `onShow`, lišta nad obrázkem se nezobrazuje */
  interactive: boolean
  /** Interaktivní pohled: obrázky v textu jen jako malé ikonky (předvolba kampaně) */
  icons: boolean
  /** URL obrázku právě zobrazeného vlevo v interaktivním pohledu (jeho ikonka dostane rámeček) */
  shownUrl: string | null
  onShow: (url: string) => void
  /** V liště obrázku nabízet rozložení „ikonka“ */
  iconLayout: boolean
}
const ProseImageContext = createContext<ProseImageContextValue>({ game: '', onReplace: () => {}, onFloat: () => {}, onFullscreen: () => {}, interactive: false, icons: false, shownUrl: null, onShow: () => {}, iconLayout: false })

/** Obrázek s rozložením: přes celou šířku / vlevo vedle textu / vpravo vedle textu */
const ProseImage = Image.extend({
  name: 'image',
  draggable: true,
  addAttributes() {
    return {
      ...this.parent?.(),
      layout: {
        default: 'full' as ProseImageLayout,
        parseHTML: element => (element.getAttribute('data-layout') as ProseImageLayout | null) ?? 'full',
        renderHTML: attributes => ({ 'data-layout': attributes.layout }),
      },
    }
  },
  addNodeView() {
    return ReactNodeViewRenderer(ProseImageView)
  },
})

const LAYOUTS: { value: ProseImageLayout; label: string; title: string }[] = [
  { value: 'full', label: '▬', title: 'Na celou šířku' },
  { value: 'left', label: '◧', title: 'Vlevo, text vpravo' },
  { value: 'right', label: '◨', title: 'Vpravo, text vlevo' },
  { value: 'icon', label: '▪', title: 'Jako malá ikonka vpravo u textu' },
]

function ProseImageView({ node, updateAttributes, deleteNode, selected, editor, getPos }: NodeViewProps) {
  const version = useAssetVersion()
  const storage = useContext(ProseImageContext)
  const src = typeof node.attrs.src === 'string' ? node.attrs.src : null
  const layout = (node.attrs.layout as ProseImageLayout) ?? 'full'
  const url = src ? assetUrl(storage.game, src, version) : null
  const fileRef = useRef<HTMLInputElement | null>(null)

  // Ikonky: malý čtvereček u okraje textu (vlevo jen u obrázků s rozložením vlevo), poloprůhledný, aby nerušil při čtení;
  // ikonka obrázku zobrazeného vlevo je plně viditelná a má rámeček. Rozložení „ikonka“ vypadá stejně i mimo interaktivní pohled.
  const asIcon = storage.icons || layout === 'icon'
  const shown = asIcon && !!url && url === storage.shownUrl
  const layoutClass = asIcon
    ? `${layout === 'left' ? 'float-left mr-3' : 'float-right ml-3'} w-[72px] mb-1 transition-opacity ${shown ? 'opacity-100' : 'opacity-60 hover:opacity-100'}`
    : layout === 'left'
      ? 'float-left w-1/2 mr-6 mb-2'
      : layout === 'right'
        ? 'float-right w-1/2 ml-6 mb-2'
        : 'w-full clear-both'

  return (
    <NodeViewWrapper
      as="figure"
      data-layout={layout}
      className={`prose-image group relative ${asIcon ? 'my-1' : 'my-3'} ${layoutClass} ${selected ? 'ring-2 ring-[var(--accent)] rounded-lg' : ''}`}
      data-drag-handle
    >
      {url ? (
        <img
          src={url}
          alt={typeof node.attrs.alt === 'string' ? node.attrs.alt : ''}
          title={storage.interactive ? 'Klik = zobrazit obrázek vlevo vedle textu' : 'Dvojklik = zobrazit na celou obrazovku'}
          onClick={storage.interactive ? () => storage.onShow(url) : undefined}
          onDoubleClick={storage.interactive ? undefined : e => { e.preventDefault(); storage.onFullscreen(url) }}
          className={`block w-full rounded-lg select-none ${asIcon ? `aspect-square object-cover rounded-md ${shown ? 'ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-black' : ''}` : 'h-auto'} ${storage.interactive ? 'cursor-pointer' : ''}`}
          draggable={false}
        />
      ) : (
        <div className={`w-full ${asIcon ? 'aspect-square text-[10px]' : 'aspect-video text-sm'} rounded-lg bg-black/40 flex items-center justify-center text-center opacity-60`}>Obrázek chybí</div>
      )}
      {editor.isEditable && !storage.interactive && (
        <div
          contentEditable={false}
          className={`absolute ${asIcon ? 'top-full right-0 z-10' : 'top-2 left-1/2 -translate-x-1/2'} flex gap-1 px-1.5 py-1 rounded-lg bg-black/80 border border-white/20 text-sm text-white shadow-lg transition-opacity ${
            selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          }`}
        >
          {LAYOUTS.filter(l => l.value !== 'icon' || storage.iconLayout || layout === 'icon').map(l => (
            <button
              key={l.value}
              type="button"
              title={l.title}
              onMouseDown={e => e.preventDefault()}
              onClick={() => updateAttributes({ layout: l.value })}
              className={`w-7 h-7 rounded-md hover:bg-white/15 ${layout === l.value ? 'bg-[var(--accent)]/40' : ''}`}
            >
              {l.label}
            </button>
          ))}
          <span className="w-px bg-white/20 mx-0.5" />
          <button
            type="button"
            title="Otevřít v plovoucím okně"
            disabled={!src}
            onMouseDown={e => e.preventDefault()}
            onClick={() => { if (src) storage.onFloat(src) }}
            className="w-7 h-7 rounded-md hover:bg-white/15 disabled:opacity-40"
          >
            🗗
          </button>
          <button
            type="button"
            title="Zobrazit na celou obrazovku (nebo dvojklik na obrázek)"
            disabled={!url}
            onMouseDown={e => e.preventDefault()}
            onClick={() => { if (url) storage.onFullscreen(url) }}
            className="w-7 h-7 rounded-md hover:bg-white/15 disabled:opacity-40"
          >
            ⛶
          </button>
          <button
            type="button"
            title="Nahradit obrázek"
            onMouseDown={e => e.preventDefault()}
            onClick={() => fileRef.current?.click()}
            className="w-7 h-7 rounded-md hover:bg-white/15"
          >
            🖼
          </button>
          <button type="button" title="Odstranit obrázek" onMouseDown={e => e.preventDefault()} onClick={() => deleteNode()} className="w-7 h-7 rounded-md hover:bg-red-500/40">
            ✕
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={e => {
              const file = e.target.files?.[0]
              e.target.value = ''
              const pos = getPos()
              if (file && typeof pos === 'number') storage.onReplace(pos, file)
            }}
          />
        </div>
      )}
    </NodeViewWrapper>
  )
}

/** Markdown části dokumentu mezi pozicemi (přes @tiptap/markdown; obrázky jako `![alt](src)`) */
function rangeToMarkdown(ed: Editor, from: number, to: number): string {
  if (to <= from) return ''
  const content = ed.state.doc.slice(from, to).content.toJSON() as JSONContent[] | null
  return (ed.markdown?.serialize({ type: 'doc', content: content ?? [] }) ?? '').trim()
}

/**
 * Úsek k přepracování AI: výběr v editoru rozšířený na celé bloky nejvyšší úrovně (odstavce, seznamy, citace…),
 * aby šel po návratu nahradit markdownem bez rozbití struktury. Bez výběru = celý dokument. Null = dokument je prázdný.
 */
function captureAiSelection(ed: Editor): AiSelectionRange | null {
  const { doc, selection } = ed.state
  let from = 0
  let to = doc.content.size
  let whole = true
  if (!selection.empty) {
    const $from = doc.resolve(selection.from)
    const $to = doc.resolve(selection.to)
    from = $from.depth >= 1 ? $from.before(1) : selection.from
    // Výběr končící na začátku dalšího bloku (typicky tažením přes konec odstavce) ten blok nezahrnuje
    const endsAtBlockStart = $to.depth >= 1 && $to.parentOffset === 0 && $to.before(1) > from
    to = $to.depth >= 1 ? (endsAtBlockStart ? $to.before(1) : $to.after(1)) : selection.to
    whole = false
  }
  const text = rangeToMarkdown(ed, from, to)
  if (!text) return null
  return {
    from,
    to,
    whole,
    selection: text,
    before: whole ? '' : rangeToMarkdown(ed, 0, from),
    after: whole ? '' : rangeToMarkdown(ed, to, doc.content.size),
  }
}

/** Nahradí úsek markdownem od AI a obrázkům, které v něm zůstaly, vrátí původní rozložení (markdown ho nenese) */
function replaceRangeWithMarkdown(ed: Editor, range: AiSelectionRange, markdown: string): void {
  const layouts = new Map<string, ProseImageLayout>()
  ed.state.doc.nodesBetween(range.from, range.to, node => {
    if (node.type.name === 'image' && typeof node.attrs.src === 'string') layouts.set(node.attrs.src, node.attrs.layout as ProseImageLayout)
  })
  const blockIds = proseBlockIdsIn(ed.state.doc, range.from, range.to)
  const sizeBefore = ed.state.doc.content.size
  ed.chain().focus().insertContentAt({ from: range.from, to: range.to }, markdown, { contentType: 'markdown' }).run()
  if (layouts.size === 0 && blockIds.length === 0) return
  const newTo = range.to + (ed.state.doc.content.size - sizeBefore)
  const tr = ed.state.tr
  ed.state.doc.nodesBetween(range.from, Math.min(newTo, ed.state.doc.content.size), (node, pos) => {
    if (node.type.name !== 'image' || typeof node.attrs.src !== 'string') return
    const layout = layouts.get(node.attrs.src)
    if (layout && layout !== node.attrs.layout) tr.setNodeMarkup(pos, undefined, { ...node.attrs, layout })
  })
  // Přepracované bloky si nechají svá id (data modulů navázaná na blok zůstanou u něj)
  restoreProseBlockIds(tr, range.from, newTo, blockIds)
  if (tr.docChanged) ed.view.dispatch(tr)
}

const SPEAKER_SHORTCUTS_KEY = 'prose.speakerShortcuts'

/** Barvy zvýrazňovače – poloprůhledné, aby text zůstal čitelný na světlém i tmavém pozadí stránky */
const HIGHLIGHT_COLORS: { value: string; title: string }[] = [
  { value: 'rgba(250, 204, 21, 0.5)', title: 'Žlutá' },
  { value: 'rgba(74, 222, 128, 0.45)', title: 'Zelená' },
  { value: 'rgba(96, 165, 250, 0.45)', title: 'Modrá' },
  { value: 'rgba(244, 114, 182, 0.45)', title: 'Růžová' },
  { value: 'rgba(251, 146, 60, 0.5)', title: 'Oranžová' },
]
const HIGHLIGHT_COLOR_KEY = 'prose.highlightColor'

/** Bloky prózy bez napojení na moduly */
const NO_MODULE_BLOCKS: ProseBlocksHost = { ids: false, picker: null, highlight: { ids: new Set(), focus: null } }
/** Orámování bloku v režimu výběru bloků modulu */
const BLOCK_PICK_CLASSES: Record<PickState, string> = {
  selected: 'cursor-pointer rounded-sm outline outline-2 outline-offset-4 outline-[var(--accent)] bg-[var(--accent)]/15',
  selectable: 'cursor-pointer rounded-sm outline outline-1 outline-dashed outline-offset-4 outline-[var(--accent)]/50 hover:outline-[var(--accent)]',
  disabled: 'cursor-not-allowed opacity-50',
}
/** Blok zvýrazněný modulem mimo režim výběru */
const BLOCK_HIGHLIGHT_CLASS = 'rounded-sm outline outline-2 outline-offset-4 outline-[var(--accent)] bg-[var(--accent)]/15'

export default function ProseEditor({ game, sceneId, doc, background, font, fontPresets = [], onSave, onUploadImage, onBackgroundChange, onFontChange, onFontPresetsChange, onLibraryChanged, aiPrompts = [], onGenerateAi, onDeleteAiPrompt, onShowAiRuns, onCorrect, placeholder, className, toolbarStart, speakers, onToggleInteractive, interactive = false, onImageClick, onVisibleImageChange, imageIcons = false, onImageIconsChange, shownImage = null, soundsEnabled = false, imageIconLayout = false, moduleBlocks = false, blockBadges, toolbarEnd, pageEnd, aside, ref }: ProseEditorProps) {
  const version = useAssetVersion()
  const hostBlocks = useProseBlocksInternal()
  const blocks = moduleBlocks ? hostBlocks : NO_MODULE_BLOCKS
  // Pro callbacky TipTapu (registrují se jednou)
  const blockIdsRef = useRef(blocks.ids)
  const blockPickerRef = useRef(blocks.picker)
  useEffect(() => {
    blockIdsRef.current = blocks.ids
    blockPickerRef.current = blocks.picker
  })
  const [status, setStatus] = useState<'saved' | 'dirty' | 'saving' | 'error'>('saved')
  const [uploading, setUploading] = useState(0)
  // Dialogy vzhledu a knihovny; `library: 'insert'` = výběr obrázku k vložení do textu, `'browse'` = správa knihovny
  const [backgroundOpen, setBackgroundOpen] = useState(false)
  const [fontOpen, setFontOpen] = useState(false)
  const [library, setLibrary] = useState<'insert' | 'browse' | null>(null)
  // Knihovna zvuků: `insert` = výběr zvuku k vložení do textu, `browse` = správa
  const [soundLibrary, setSoundLibrary] = useState<'insert' | 'browse' | null>(null)
  // Tabulky: dialog před vložením + kontextová nabídka (pravé tlačítko nad tabulkou)
  const [tableOpen, setTableOpen] = useState(false)
  const [tableMenu, setTableMenu] = useState<{ x: number; y: number } | null>(null)
  // AI dialog: otevřený? + úsek zachycený při otevření (null = dokument je prázdný, úprava není možná)
  const [aiOpen, setAiOpen] = useState(false)
  /** Zaškrtávátko „Poslat AI postavy scény“ v dialogu AI (výchozí zapnuté) */
  const [aiSendCharacters, setAiSendCharacters] = useState(true)
  const [aiRange, setAiRange] = useState<AiSelectionRange | null>(null)
  // Nepotvrzený návrh úpravy od AI – přežije zavření dialogu, dokud ho autor nepoužije nebo nezahodí
  const [aiDraft, setAiDraft] = useState<AiDraft | null>(null)
  const aiDraftRef = useRef<AiDraft | null>(null)
  // Ruční korekce celé scény (🩹): bloky poslané korektorovi, průběh a výsledek k potvrzení
  const [correction, setCorrection] = useState<ProseCorrectionState | null>(null)
  const correctionRunRef = useRef(0)
  // Obrázky z textu otevřené v plovoucích oknech (poslední v poli je nahoře) + obrázek na celou obrazovku
  const [floatingImages, setFloatingImages] = useState<ImageRef[]>([])
  const [fullscreenImage, setFullscreenImage] = useState<{ url: string; name: string } | null>(null)
  const timerRef = useRef<number | null>(null)
  const dirtyRef = useRef(false)
  /** Právě běžící uložení (aby `save()` počkalo i na uložení spuštěné dřív) */
  const savingRef = useRef<Promise<void> | null>(null)
  // Aktuální hodnoty pro callbacky z TipTapu (ty se registrují jednou)
  const latest = useRef({ sceneId, onSave, onUploadImage, speakers, onImageClick, onVisibleImageChange })
  const editorRef = useRef<Editor | null>(null)
  /** Zkratky Alt/Ctrl+číslo pro jméno mluvčího – uživatelská volba (localStorage), výchozí zapnuto */
  const [speakerShortcuts, setSpeakerShortcuts] = useState(() => localStorage.getItem(SPEAKER_SHORTCUTS_KEY) !== 'off')
  const speakerShortcutsRef = useRef(speakerShortcuts)
  useEffect(() => { speakerShortcutsRef.current = speakerShortcuts }, [speakerShortcuts])
  /** Po zkratce AltGr+číslo: číslice (= která mrtvá klávesa) a dokdy čekat na znak k očištění */
  const altGrDeadRef = useRef<{ digit: string; until: number } | null>(null)
  // Zvýrazňovač: naposledy použitá barva (localStorage) + otevřená paleta
  const [highlightColor, setHighlightColor] = useState(() => {
    const stored = localStorage.getItem(HIGHLIGHT_COLOR_KEY)
    return HIGHLIGHT_COLORS.some(c => c.value === stored) ? stored! : HIGHLIGHT_COLORS[0].value
  })
  const [highlightOpen, setHighlightOpen] = useState(false)
  const highlightRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!highlightOpen) return
    const close = (e: MouseEvent) => { if (!highlightRef.current?.contains(e.target as Node)) setHighlightOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setHighlightOpen(false) }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', onKey)
    }
  }, [highlightOpen])
  const pickHighlight = (color: string) => {
    setHighlightColor(color)
    localStorage.setItem(HIGHLIGHT_COLOR_KEY, color)
    setHighlightOpen(false)
    editorRef.current?.chain().focus().setHighlight({ color }).run()
  }
  const toggleSpeakerShortcuts = () => {
    setSpeakerShortcuts(v => { localStorage.setItem(SPEAKER_SHORTCUTS_KEY, v ? 'off' : 'on'); return !v })
  }

  const flush = useCallback(async (ed: Editor, id: string) => {
    if (timerRef.current) { window.clearTimeout(timerRef.current); timerRef.current = null }
    if (!dirtyRef.current) {
      await savingRef.current
      return
    }
    dirtyRef.current = false
    setStatus('saving')
    const saving = (async () => {
      try {
        await latest.current.onSave(id, withoutEmptyBlockIds(ed.getJSON() as ProseDoc))
        setStatus(prev => (dirtyRef.current ? 'dirty' : prev === 'saving' ? 'saved' : prev))
      } catch (err) {
        console.error('Uložení prózy selhalo:', err)
        dirtyRef.current = true
        setStatus('error')
      }
    })()
    savingRef.current = saving
    await saving
    if (savingRef.current === saving) savingRef.current = null
  }, [])

  const insertImages = useCallback(async (ed: Editor, images: (File | string)[], pos?: number) => {
    setUploading(n => n + images.length)
    try {
      for (const image of images) {
        try {
          const ref = await latest.current.onUploadImage(image)
          const chain = ed.chain().focus()
          if (typeof pos === 'number') chain.insertContentAt(pos, { type: 'image', attrs: { src: ref, layout: 'full' } })
          else chain.insertContent({ type: 'image', attrs: { src: ref, layout: 'full' } })
          chain.run()
        } catch (err) {
          console.error('Nahrání obrázku selhalo:', err)
        }
      }
    } finally {
      setUploading(n => Math.max(0, n - images.length))
    }
  }, [])

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ link: false }),
      ProseImage,
      // Ikonky zvuků – registrované vždy, aby dokument (i poznámky) zvuky při uložení neztratil
      ProseAudio,
      // Tabulky (řádky, sloupce, záhlaví, změna šířky sloupců tažením); Tab v poslední buňce přidá řádek
      TableKit.configure({ table: { resizable: true, lastColumnResizable: false } }),
      // Zvýraznění textu (barva v atributu `color`); v markdownu „==text==“
      Highlight.configure({ multicolor: true }),
      Placeholder.configure({ placeholder: placeholder ?? 'Začni psát… „# “ pro nadpis, „- “ pro seznam, „> “ pro citaci' }),
      // Parsování markdownu z AI při vkládání (insertContentAt s contentType: 'markdown')
      Markdown,
      // Id textových bloků (nová rozdává jen na žádost modulu) a jejich značení při výběru / zvýraznění
      ProseBlocks.configure({ enabled: () => blockIdsRef.current }),
    ],
    content: doc ?? EMPTY_DOC,
    editable: doc !== undefined,
    editorProps: {
      // Odsazení stránky je součástí editovatelného prvku (.prose-sheet), aby výběr myší šel začít i skončit v okrajích
      attributes: { class: 'prose-content prose-sheet outline-none min-h-full' },
      // Režim výběru bloků modulu: klik vybírá blok místo umístění kurzoru
      handleDOMEvents: {
        mousedown: (view, event) => {
          const picker = blockPickerRef.current
          if (!picker || event.button !== 0) return false
          event.preventDefault()
          const hit = view.posAtCoords({ left: event.clientX, top: event.clientY })
          const id = hit ? proseBlockIdAt(view, hit.pos) : null
          if (id && picker.state(id) !== 'disabled') picker.onPick(id)
          return true
        },
      },
      // Alt+číslo, Ctrl+číslo nebo AltGr+číslo → odstavec „Jméno: “ (mluvčí jako v hraném režimu; 0 = vypravěč).
      // AltGr+číslo je na české klávesnici mrtvá klávesa (ˇ ^ ˘ …), jejíž stav drží OS – následující znak se proto
      // očistí v handleTextInput
      handleKeyDown: (view, event) => {
        if (!speakerShortcutsRef.current) return false
        // AltGr se v prohlížečích hlásí buď jako Ctrl+Alt, nebo jen jako modifikátor 'AltGraph'
        const altGr = event.getModifierState('AltGraph') || (event.ctrlKey && event.altKey)
        if ((!event.ctrlKey && !event.altKey && !altGr) || event.shiftKey || event.metaKey) return false
        // e.code = fyzická klávesa, nezávislá na rozložení klávesnice
        const match = event.code.match(/^(?:Digit|Numpad)([0-9])$/)
        if (!match) return false
        const digit = match[1]
        const name = latest.current.speakers?.[parseInt(digit)]
        // Numpad pod AltGr mrtvou klávesu nedává
        const deadKey = altGr && event.code.startsWith('Digit')
        // AltGr+číslo se ignoruje i bez mluvčího pod daným číslem – jinak by mrtvá klávesa prošla do textu
        if (!name && !deadKey) return false
        event.preventDefault()
        altGrDeadRef.current = deadKey ? { digit, until: Date.now() + ALTGR_CLEANUP_WINDOW_MS } : null
        const ed = editorRef.current
        if (!ed || !name) return true
        const { $from, empty } = view.state.selection
        // Na prázdném řádku se nový odstavec nepřidává – jméno se vloží rovnou do něj
        const inEmptyBlock = empty && $from.parent.isTextblock && $from.parent.textContent.trim() === ''
        // Rozdělení odstavce musí být samostatná transakce: setParagraph (clearNodes) po splitBlock ve stejném
        // řetězci mapuje pozice dvakrát a na konci dokumentu spadne („Position out of range“)
        if (!inEmptyBlock) ed.chain().focus().splitBlock().run()
        ed.chain().focus().setParagraph().unsetAllMarks().insertContent({ type: 'text', text: `${name}: ` }).run()
        return true
      },
      // První znak po zkratce AltGr+číslo zbavit diakritiky mrtvé klávesy („ˇ“ → nic, „č“ → „c“, „ˇč“ → „č“)
      handleTextInput: (view, from, to, text) => {
        const pending = altGrDeadRef.current
        if (!pending) return false
        altGrDeadRef.current = null
        if (Date.now() > pending.until) return false
        const cleaned = stripDeadKey(text, pending.digit)
        if (cleaned === text) return false
        view.dispatch(view.state.tr.insertText(cleaned, from, to))
        return true
      },
      // Vložení / přetažení obrázků → upload do vaultu a vložení uzlu
      handlePaste: (view, event) => {
        const files = imageFilesFrom(event.clipboardData?.files)
        if (files.length === 0) return false
        event.preventDefault()
        const ed = editorRef.current
        if (ed) void insertImages(ed, files, view.state.selection.to)
        return true
      },
      handleDrop: (view, event, _slice, moved) => {
        if (moved) return false
        const data = event.dataTransfer
        if (!data) return false
        const files = imageFilesFrom(data.files)
        const url = files.length === 0 ? imageUrlFromTransfer(data) : null
        if (files.length === 0 && !url) return false
        event.preventDefault()
        const coords = view.posAtCoords({ left: event.clientX, top: event.clientY })
        const ed = editorRef.current
        if (ed) void insertImages(ed, files.length ? files : [url!], coords?.pos ?? view.state.selection.to)
        return true
      },
    },
    onUpdate: ({ editor: ed, transaction }) => {
      dirtyRef.current = true
      setStatus('dirty')
      if (timerRef.current) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => void flush(ed, latest.current.sceneId), SAVE_DELAY_MS)
      // Pozice čekajícího návrhu úpravy posunout podle změn v dokumentu, aby po potvrzení nahradil správný úsek
      const draft = aiDraftRef.current
      if (draft && transaction.docChanged) {
        const from = transaction.mapping.map(draft.range.from, -1)
        const to = Math.max(from, transaction.mapping.map(draft.range.to, 1))
        if (from !== draft.range.from || to !== draft.range.to) {
          const next = { ...draft, range: { ...draft.range, from, to } }
          aiDraftRef.current = next
          setAiDraft(next)
        }
      }
    },
  })
  useEffect(() => {
    latest.current = { sceneId, onSave, onUploadImage, speakers, onImageClick, onVisibleImageChange }
    editorRef.current = editor
    aiDraftRef.current = aiDraft
  })

  // Hra pro překlad odkazů v NodeView + náhrada obrázku z jeho lišty
  const imageContext = useMemo<ProseImageContextValue>(() => ({
    game,
    onReplace: (pos, image) => {
      const ed = editorRef.current
      if (!ed) return
      void (async () => {
        setUploading(n => n + 1)
        try {
          const ref = await latest.current.onUploadImage(image)
          const node = ed.state.doc.nodeAt(pos)
          if (node?.type.name === 'image') {
            ed.view.dispatch(ed.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, src: ref }))
          }
        } catch (err) {
          console.error('Nahrazení obrázku selhalo:', err)
        } finally {
          setUploading(n => Math.max(0, n - 1))
        }
      })()
    },
    onFloat: src => setFloatingImages(prev => [...prev.filter(s => s !== src), src]),
    onFullscreen: url => setFullscreenImage({ url, name: 'Ilustrace' }),
    interactive,
    icons: interactive && imageIcons,
    shownUrl: interactive ? shownImage : null,
    onShow: url => latest.current.onImageClick?.(url),
    iconLayout: imageIconLayout,
  }), [game, interactive, imageIcons, shownImage, imageIconLayout])

  const floatingWindows = useMemo(
    () => floatingImages.flatMap((src, i) => {
      const url = assetUrl(game, src, version)
      return url ? [{ src, url, name: `Ilustrace ${i + 1}` }] : []
    }),
    [floatingImages, game, version]
  )

  // Přepnutí scény: uložit předchozí a načíst nový dokument (bez vyvolání onUpdate)
  const loadedFor = useRef<string | null>(null)
  useEffect(() => {
    if (!editor) return
    // Jiná scéna než naposledy načtená → nejdřív uložit rozpracovaný text té předchozí
    if (loadedFor.current !== null && loadedFor.current !== sceneId) {
      void flush(editor, loadedFor.current)
      loadedFor.current = null
      // Návrh úpravy patří k dokumentu předchozí scény
      aiDraftRef.current = null
      setAiDraft(null)
      setAiOpen(false)
      setFloatingImages([])
      setFullscreenImage(null)
    }
    if (doc === undefined) {
      editor.setEditable(false)
      return
    }
    if (loadedFor.current === sceneId) return
    loadedFor.current = sceneId
    focusedSinceLoadRef.current = false
    editor.commands.setContent(doc ?? EMPTY_DOC, { emitUpdate: false })
    editor.setEditable(true)
    dirtyRef.current = false
    setStatus('saved')
  }, [editor, sceneId, doc, flush])

  // Kurzor má smysl jen tehdy, když do dokumentu hráč od načtení klikl – jinak je na začátku a vkládá se na konec
  const focusedSinceLoadRef = useRef(false)
  useEffect(() => {
    if (!editor) return
    const onFocus = () => { focusedSinceLoadRef.current = true }
    editor.on('focus', onFocus)
    return () => { editor.off('focus', onFocus) }
  }, [editor])

  useImperativeHandle(ref, () => ({
    insertMarkdown(markdown, at = 'cursor') {
      const ed = editorRef.current
      if (!ed || !ed.isEditable || loadedFor.current !== latest.current.sceneId) throw new Error('Editor prózy se ještě načítá – zkus to za chvíli.')
      const text = markdown.trim()
      if (!text) return []
      const { doc: current, selection } = ed.state
      let target: number | { from: number; to: number }
      if (at === 'end') target = { from: trailingBlankStart(current), to: current.content.size }
      else target = focusedSinceLoadRef.current ? selection.to : current.content.size
      let inserted = null as ReturnType<typeof changedRange>
      ed.chain()
        .insertContentAt(target, text, { contentType: 'markdown', updateSelection: at !== 'end' })
        .command(({ tr }) => { inserted = changedRange(tr); return true })
        .run()
      window.setTimeout(() => {
        if (at !== 'end') ed.commands.scrollIntoView()
        else if (inserted) scrollBlockToTop(ed, pageRef.current, inserted.from)
      }, 0)
      return inserted && blockIdsRef.current ? proseBlockIdsInside(ed.state.doc, inserted.from, inserted.to) : []
    },
    async save() {
      const ed = editorRef.current
      if (!ed || !loadedFor.current) return
      await flush(ed, loadedFor.current)
      if (dirtyRef.current) throw new Error('Text scény se nepodařilo uložit.')
    },
    async clearBlockIds() {
      const ed = editorRef.current
      if (!ed || !loadedFor.current) return
      clearProseBlockIds(ed)
      await flush(ed, loadedFor.current)
      if (dirtyRef.current) throw new Error('Text scény se nepodařilo uložit.')
    },
    async truncateFrom(blockId) {
      const ed = editorRef.current
      if (!ed || !ed.isEditable || loadedFor.current !== latest.current.sceneId) throw new Error('Editor prózy se ještě načítá – zkus to za chvíli.')
      if (!truncateProseFrom(ed, blockId)) return false
      await flush(ed, loadedFor.current)
      if (dirtyRef.current) throw new Error('Text scény se nepodařilo uložit.')
      return true
    },
  }), [flush])

  // Interaktivní pohled s automatickým přepínáním: při scrollování / změně obsahu hlásit obrázek, ke kterému čtenář doscrolloval
  const pageRef = useRef<HTMLDivElement | null>(null)
  const [pageElement, setPageElement] = useState<HTMLDivElement | null>(null)
  const loading = doc === undefined

  // Modul chce id bloků: rozdat je blokům načteného dokumentu (uloží se jako běžná úprava)
  useEffect(() => {
    if (editor && blocks.ids && !loading && loadedFor.current === sceneId) assignProseBlockIds(editor)
  }, [editor, blocks.ids, loading, sceneId, doc])

  // Režim výběru bloků: text nejde upravovat (klik vybírá blok, viz handleDOMEvents)
  const picking = !!blocks.picker
  useEffect(() => {
    if (editor && !loading) editor.setEditable(!picking, false)
  }, [editor, picking, loading, sceneId])

  // Značení bloků: výběr modulu, jinak zvýraznění
  const marksShownRef = useRef(false)
  useEffect(() => {
    if (!editor || loading) return
    const marks = new Map<string, { className: string; title?: string }>() satisfies BlockMarks
    const { picker, highlight } = blocks
    if (picker) {
      for (const id of proseBlockIdsIn(editor.state.doc, 0, editor.state.doc.content.size)) {
        const state = picker.state(id)
        marks.set(id, { className: BLOCK_PICK_CLASSES[state], title: state === 'disabled' ? picker.disabledHint : undefined })
      }
    } else {
      for (const id of highlight.ids) marks.set(id, { className: BLOCK_HIGHLIGHT_CLASS })
    }
    if (marks.size === 0 && !marksShownRef.current) return
    marksShownRef.current = marks.size > 0
    setProseBlockMarks(editor, marks)
  }, [editor, blocks, loading, sceneId, doc])

  // Zvýrazněný blok posunout do viditelné části stránky – ne když hráč v textu píše
  const highlightFocus = blocks.highlight.focus
  useEffect(() => {
    const page = pageRef.current
    if (!editor || !page || !highlightFocus || editor.isFocused) return
    const node = page.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(highlightFocus)}"]`)
    if (!node) return
    const view = page.getBoundingClientRect()
    const box = node.getBoundingClientRect()
    if (box.top < view.top || box.bottom > view.bottom) node.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [editor, highlightFocus])
  const autoImage = interactive && !!onVisibleImageChange
  useEffect(() => {
    const page = pageRef.current
    if (!autoImage || !page || !editor) return
    let reported: string | null | undefined
    let frame = 0
    const update = () => {
      frame = 0
      // Dokud není načtený dokument této scény, editor ukazuje text předchozí – nehlásit jeho obrázky
      if (loadedFor.current !== sceneId) return
      const images = Array.from(page.querySelectorAll<HTMLImageElement>('figure.prose-image img'))
      const threshold = page.getBoundingClientRect().top + page.clientHeight * 0.6
      const reached = images.filter(img => img.getBoundingClientRect().top < threshold)
      const url = (reached[reached.length - 1] ?? images[0])?.getAttribute('src') ?? null
      if (url === reported) return
      reported = url
      latest.current.onVisibleImageChange?.(url)
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update) }
    schedule()
    page.addEventListener('scroll', schedule, { passive: true })
    // Načtení obrázku (událost load nebublá → zachytávání) a změny výšky textu posunou polohu obrázků
    page.addEventListener('load', schedule, true)
    // Každá změna dokumentu (i načtení scény přes setContent) může obrázky přidat, odebrat nebo posunout
    editor.on('transaction', schedule)
    const observer = new ResizeObserver(schedule)
    observer.observe(page)
    if (page.firstElementChild) observer.observe(page.firstElementChild)
    return () => {
      page.removeEventListener('scroll', schedule)
      page.removeEventListener('load', schedule, true)
      editor.off('transaction', schedule)
      observer.disconnect()
      if (frame) cancelAnimationFrame(frame)
    }
  }, [autoImage, sceneId, editor])

  // Uložit při odchodu ze stránky / odpojení komponenty (TipTap editor ničí odloženě, getJSON v cleanupu je bezpečný)
  useEffect(() => {
    if (!editor) return
    const save = () => { if (loadedFor.current) void flush(editor, loadedFor.current) }
    window.addEventListener('beforeunload', save)
    return () => {
      window.removeEventListener('beforeunload', save)
      save()
    }
  }, [editor, flush])

  const backgroundUrl = background.image ? assetUrl(game, background.image, version) : null

  /** Otevře AI dialog; výběr v editoru se zachytí teď (po otevření dialogu editor ztratí fokus). Čekající návrh má přednost. */
  const openAi = () => {
    const ed = editorRef.current
    if (!ed) return
    setAiRange(aiDraft ? aiDraft.range : captureAiSelection(ed))
    setAiOpen(true)
  }

  /** Dialog hlásí stav návrhu: text od AI k potvrzení, nebo null po použití / zahození */
  const handleDraftChange = (draft: ProseAiDraft | null) => {
    if (!draft || !aiRange) {
      aiDraftRef.current = null
      setAiDraft(null)
      return
    }
    const next = { ...draft, range: aiRange }
    aiDraftRef.current = next
    setAiDraft(next)
  }

  /** Pošle pokyn AI a vrácený markdown připíše na konec dokumentu (vyvolá onUpdate → autosave) */
  const continueAi = async (prompt: string) => {
    const ed = editorRef.current
    if (!ed) throw new Error('Editor není připraven.')
    if (!onGenerateAi) throw new Error('AI není pro tento dokument k dispozici.')
    // Dosavadní text si BE bere z úložiště – rozpracované změny napřed uložit
    await flush(ed, latest.current.sceneId)
    const text = (await onGenerateAi({ mode: 'continue', prompt, characters: aiSendCharacters })).trim()
    if (!text) throw new Error('AI vrátila prázdný text.')
    const end = ed.state.doc.content.size
    ed.chain().focus('end').insertContentAt(end, text, { contentType: 'markdown' }).run()
    window.setTimeout(() => ed.commands.scrollIntoView(), 0)
  }

  /** Nechá AI přepracovat zachycený úsek; vrátí nový markdown (dialog ho ukáže jako diff k potvrzení).
   *  Obrázky, které model z úseku vynechal, se do výsledku vrátí (viz restoreMissingImages). */
  const rewriteAi = async (prompt: string, previous?: string) => {
    if (!aiRange) throw new Error('Není co upravovat.')
    if (!onGenerateAi) throw new Error('AI není pro tento dokument k dispozici.')
    const text = (await onGenerateAi({ mode: 'rewrite', prompt, selection: aiRange.selection, before: aiRange.before, after: aiRange.after, previous, characters: aiSendCharacters })).trim()
    if (!text) throw new Error('AI vrátila prázdný text.')
    const fixed = restoreMissingImages(aiRange.selection, text)
    return { text: fixed.text, restoredImages: fixed.restored }
  }

  /** Potvrzený výsledek úpravy: nahradí původní úsek v editoru (pozice případně posunuté podle mezitím provedených změn) */
  const applyRewrite = (text: string) => {
    const ed = editorRef.current
    const range = aiDraft?.range ?? aiRange
    if (!ed || !range) return
    replaceRangeWithMarkdown(ed, range, text)
    window.setTimeout(() => ed.commands.scrollIntoView(), 0)
  }

  /** Spustí korekci celé scény: zachytí textové bloky a pošle je korektorovi (výsledek ukáže dialog k potvrzení) */
  const runCorrection = async () => {
    const ed = editorRef.current
    if (!ed || !onCorrect) return
    const run = ++correctionRunRef.current
    const blocks = captureCorrectionBlocks(ed)
    const base = { sceneId: latest.current.sceneId, blocks, result: null }
    if (blocks.length === 0) {
      setCorrection({ ...base, busy: false, error: 'Scéna zatím nemá žádný text k opravě.' })
      return
    }
    setCorrection({ ...base, busy: true, error: null })
    try {
      const result = await onCorrect(blocks.map(b => ({ text: b.markdown, segment: b.segment })))
      // Dialog mezitím zavřen nebo korekce spuštěna znovu – výsledek zahodit
      if (run !== correctionRunRef.current) return
      setCorrection({ ...base, busy: false, error: null, result })
    } catch (err) {
      if (run !== correctionRunRef.current) return
      setCorrection({ ...base, busy: false, error: err instanceof Error ? err.message : 'Korekce selhala.' })
    }
  }

  const closeCorrection = () => {
    correctionRunRef.current++
    setCorrection(null)
  }

  /**
   * Použije opravy: změněné bloky (u literární revize celé úseky `groups`) nahradí opraveným markdownem v jedné transakci
   * (jedno Ctrl+Z). Postupuje od konce, aby se pozice dřívějších bloků neposunuly; blok / úsek, který se mezitím
   * v editoru změnil, se přeskočí.
   */
  const applyCorrection = () => {
    const ed = editorRef.current
    const state = correction
    if (!ed || !state?.result || state.sceneId !== latest.current.sceneId) return
    const unchanged = (block: CorrectionBlockRange) =>
      block.to <= ed.state.doc.content.size && rangeToMarkdown(ed, block.from, block.to) === block.markdown
    const chain = ed.chain()
    let changed = false
    for (const change of correctionReplacements(state).reverse()) {
      const range = state.blocks.slice(change.from, change.to + 1)
      if (range.length === 0 || !range.every(unchanged)) continue
      const from = range[0].from
      const to = range[range.length - 1].to
      // Opravené bloky si nechají svá id (data modulů navázaná na blok zůstanou u něj)
      const blockIds = proseBlockIdsIn(ed.state.doc, from, to)
      let sizeBefore = 0
      chain
        .command(({ tr }) => { sizeBefore = tr.doc.content.size; return true })
        .insertContentAt({ from, to }, change.text, { contentType: 'markdown' })
        .command(({ tr }) => { restoreProseBlockIds(tr, from, to + tr.doc.content.size - sizeBefore, blockIds); return true })
      changed = true
    }
    if (changed) chain.run()
    closeCorrection()
  }

  const correctionChanges = correction?.result
    ? correctionReplacements(correction).map(change => ({
      original: correction.blocks.slice(change.from, change.to + 1).map(b => b.markdown).join('\n\n'),
      corrected: change.text,
    }))
    : null

  const pickImage = () => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/*'
    input.multiple = true
    input.onchange = () => {
      const files = imageFilesFrom(input.files)
      if (files.length && editor) void insertImages(editor, files)
    }
    input.click()
  }

  /** Vloží do textu obrázek vybraný z knihovny (bez nahrávání – odkaz už existuje) */
  const insertFromLibrary = (path: ImageRef) => {
    setLibrary(null)
    if (editor && path) editor.chain().focus().insertContent({ type: 'image', attrs: { src: path, layout: 'full' } }).run()
  }

  /** Vloží do textu ikonku zvuku z knihovny (popisek = název souboru, celá nahrávka; úsek jde nastavit přes ✎) */
  const insertSound = (sound: ProseSound) => {
    setSoundLibrary(null)
    editor?.chain().focus().insertContent({
      type: PROSE_AUDIO_NODE,
      attrs: { src: sound.path, kind: sound.kind, title: soundTitle(sound.name), start: null, end: null },
    }).run()
  }

  const audioContext = useMemo(() => ({ game }), [game])

  /** Po změně knihovny: odkazy v dokumentu se mohly změnit na BE → rozpracované změny uložit a nechat rodiče znovu načíst */
  const handleLibraryChanged = async () => {
    const ed = editorRef.current
    if (ed && loadedFor.current) {
      await flush(ed, loadedFor.current)
      loadedFor.current = null
    }
    await onLibraryChanged()
  }

  const insertTable = (spec: TableInsertSpec) => {
    if (!editor) return
    if (spec.kind === 'empty') {
      editor.chain().focus().insertTable({ rows: spec.rows, cols: spec.cols, withHeaderRow: spec.withHeaderRow }).run()
      return
    }
    // Naimportované tabulky vložit jako hotové uzly (název + tabulka); za poslední přidat odstavec, aby šlo psát dál
    const nodes = importedTablesToNodes(spec.tables, spec.titleStyle, spec.withHeaderRow) as JSONContent[]
    editor.chain().focus().insertContent([...nodes, { type: 'paragraph' }]).run()
  }

  /** Pravé tlačítko nad tabulkou → vlastní nabídka (kurzor se nejdřív přesune na kliknutou buňku) */
  const handleContextMenu = (e: React.MouseEvent) => {
    const ed = editorRef.current
    if (!ed) return
    const target = e.target as HTMLElement
    if (!target.closest('.prose-content table')) return
    e.preventDefault()
    const hit = ed.view.posAtCoords({ left: e.clientX, top: e.clientY })
    if (hit) ed.chain().focus().setTextSelection(hit.pos).run()
    setTableMenu({ x: e.clientX, y: e.clientY })
  }

  // Výběr v tabulce (editor se při pouhém posunu kurzoru nepřekresluje – proto přes useEditorState)
  const inTable = useEditorState({ editor, selector: ({ editor: ed }) => ed?.isActive('table') ?? false }) ?? false

  const statusLabel = uploading > 0
    ? `Nahrávám obrázek${uploading > 1 ? ` (${uploading})` : ''}…`
    : doc === undefined ? 'Načítám…' : status === 'saving' ? 'Ukládám…' : status === 'dirty' ? 'Neuloženo' : status === 'error' ? '⚠️ Uložení selhalo' : 'Uloženo'

  const toolButton = 'px-2 h-7 min-w-7 rounded-md text-sm hover:bg-white/15 disabled:opacity-40 transition-colors'
  const active = (name: string, attrs?: Record<string, unknown>) => (editor?.isActive(name, attrs) ? 'bg-[var(--accent)]/40' : '')

  return (
    <div className={className ?? 'flex-1 min-h-0 flex flex-col m-4 mt-0 rounded-xl overflow-hidden border border-white/10 shadow-xl'}>
      {/* Lišta editoru */}
      <div className="flex-shrink-0 flex items-center gap-1 px-2 py-1.5 bg-black/85 text-white border-b border-white/10 flex-wrap">
        {toolbarStart && (
          <>
            {toolbarStart}
            <span className="w-px h-5 bg-white/20 mx-1" />
          </>
        )}
        <button type="button" title="Nadpis 1 (Ctrl+Alt+1)" onClick={() => editor?.chain().focus().toggleHeading({ level: 1 }).run()} className={`${toolButton} font-bold ${active('heading', { level: 1 })}`}>H1</button>
        <button type="button" title="Nadpis 2 (Ctrl+Alt+2)" onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()} className={`${toolButton} font-bold ${active('heading', { level: 2 })}`}>H2</button>
        <button type="button" title="Nadpis 3 (Ctrl+Alt+3)" onClick={() => editor?.chain().focus().toggleHeading({ level: 3 }).run()} className={`${toolButton} font-bold ${active('heading', { level: 3 })}`}>H3</button>
        <span className="w-px h-5 bg-white/20 mx-1" />
        <button type="button" title="Tučně (Ctrl+B)" onClick={() => editor?.chain().focus().toggleBold().run()} className={`${toolButton} font-bold ${active('bold')}`}>B</button>
        <button type="button" title="Kurzíva (Ctrl+I)" onClick={() => editor?.chain().focus().toggleItalic().run()} className={`${toolButton} italic ${active('italic')}`}>I</button>
        <button type="button" title="Přeškrtnuté (Ctrl+Shift+S)" onClick={() => editor?.chain().focus().toggleStrike().run()} className={`${toolButton} line-through ${active('strike')}`}>S</button>
        <div ref={highlightRef} className="relative flex items-center">
          <button
            type="button"
            title="Zvýraznit naposledy použitou barvou (Ctrl+Shift+H = žlutě)"
            onClick={() => editor?.chain().focus().toggleHighlight({ color: highlightColor }).run()}
            className={`${toolButton} rounded-r-none ${active('highlight')}`}
          >
            <span className="px-1 rounded-sm" style={{ backgroundColor: highlightColor }}>🖍</span>
          </button>
          <button
            type="button"
            title="Barva zvýraznění"
            aria-expanded={highlightOpen}
            onClick={() => setHighlightOpen(v => !v)}
            className={`${toolButton} !px-1 !min-w-0 rounded-l-none text-xs ${highlightOpen ? 'bg-white/15' : ''}`}
          >
            ▾
          </button>
          {highlightOpen && (
            <div className="absolute left-0 top-full mt-1 z-30 flex items-center gap-1 p-1.5 rounded-lg bg-neutral-900 border border-white/15 shadow-xl">
              {HIGHLIGHT_COLORS.map(c => (
                <button
                  key={c.value}
                  type="button"
                  title={c.title}
                  onClick={() => pickHighlight(c.value)}
                  className={`w-6 h-6 rounded-md bg-white hover:scale-110 transition-transform ${c.value === highlightColor ? 'ring-2 ring-white' : 'ring-1 ring-white/30'}`}
                >
                  <span className="block w-full h-full rounded-md" style={{ backgroundColor: c.value }} />
                </button>
              ))}
              <span className="w-px h-5 bg-white/20 mx-0.5" />
              <button
                type="button"
                title="Zrušit zvýraznění"
                onClick={() => { setHighlightOpen(false); editor?.chain().focus().unsetHighlight().run() }}
                className={toolButton}
              >
                ✕
              </button>
            </div>
          )}
        </div>
        <span className="w-px h-5 bg-white/20 mx-1" />
        <button type="button" title="Odrážky" onClick={() => editor?.chain().focus().toggleBulletList().run()} className={`${toolButton} ${active('bulletList')}`}>•≡</button>
        <button type="button" title="Číslovaný seznam" onClick={() => editor?.chain().focus().toggleOrderedList().run()} className={`${toolButton} ${active('orderedList')}`}>1≡</button>
        <button type="button" title="Citace" onClick={() => editor?.chain().focus().toggleBlockquote().run()} className={`${toolButton} ${active('blockquote')}`}>❝</button>
        <button type="button" title="Oddělovač (---)" onClick={() => editor?.chain().focus().setHorizontalRule().run()} className={toolButton}>―</button>
        <button
          type="button"
          title={inTable ? 'Tabulka: pravým tlačítkem nad tabulkou otevřeš nabídku řádků a sloupců' : 'Vložit tabulku'}
          disabled={doc === undefined}
          onClick={e => { if (inTable) setTableMenu({ x: e.clientX, y: e.clientY + 12 }); else setTableOpen(true) }}
          className={`${toolButton} ${active('table')}`}
        >
          ▦ Tabulka
        </button>
        <span className="w-px h-5 bg-white/20 mx-1" />
        <button type="button" title="Vložit nový obrázek (nebo přetáhni / vlož ze schránky)" onClick={pickImage} className={toolButton}>🖼 Obrázek</button>
        <button type="button" title="Vložit obrázek z knihovny kampaně" disabled={doc === undefined} onClick={() => setLibrary('insert')} className={toolButton}>📚 Z knihovny</button>
        {soundsEnabled && (
          <button type="button" title="Vložit do textu ikonku zvuku z knihovny zvuků (kliknutím na ni se zvuk přehraje)" disabled={doc === undefined} onClick={() => setSoundLibrary('insert')} className={toolButton}>
            🔊 Zvuk
          </button>
        )}
        {onGenerateAi && (
          <>
            <span className="w-px h-5 bg-white/20 mx-1" />
            <button
              type="button"
              title={aiDraft ? 'AI: čeká návrh úpravy k potvrzení – otevřít' : 'AI: pokračovat v příběhu, nebo přepracovat označený text'}
              disabled={doc === undefined}
              onClick={openAi}
              className={`${toolButton} text-cyan-300 ${aiDraft ? 'bg-cyan-500/25 ring-1 ring-cyan-400/60' : ''}`}
            >
              🤖 AI{aiDraft ? ' ●' : ''}
            </button>
          </>
        )}
        {onCorrect && (
          <button
            type="button"
            title="Korekce celé scény: AI opraví text podle druhu korekce v ⚙️ Nastavení kampaně – jazyk, případně i narativní konzistenci – změny uvidíš a potvrdíš"
            disabled={doc === undefined || !!correction?.busy}
            onClick={() => void runCorrection()}
            className={`${toolButton} ${correction?.busy ? 'animate-pulse' : ''}`}
          >
            🩹
          </button>
        )}
        <span className="w-px h-5 bg-white/20 mx-1" />
        {onBackgroundChange && (
          <button type="button" title="Pozadí stránky: obrázek, způsob vykreslení, barva podkladu" onClick={() => setBackgroundOpen(true)} className={toolButton}>
            🧻 Pozadí
          </button>
        )}
        {onFontChange && (
          <button type="button" title="Písmo scény: rodina, velikost, barva, stín; knihovna písem kampaně" onClick={() => setFontOpen(true)} className={toolButton}>
            🔤 Písmo
          </button>
        )}
        <button type="button" title="Knihovna obrázků kampaně: náhledy, nahrazení, mazání" onClick={() => setLibrary('browse')} className={toolButton}>
          🗂️ Knihovna
        </button>
        {soundsEnabled && (
          <button type="button" title="Knihovna zvuků kampaně: nahrání (namluvený příběh / ambient / hudba), přehrání, nahrazení, mazání" onClick={() => setSoundLibrary('browse')} className={toolButton}>
            🎧 Zvuky
          </button>
        )}
        {speakers && (
          <button
            type="button"
            onClick={toggleSpeakerShortcuts}
            title={speakerShortcuts
              ? 'Zkratky mluvčích zapnuté: Alt/Ctrl/AltGr+1–9 vloží „Jméno postavy: “, 0 = vypravěč – kliknutím vypnout'
              : 'Zkratky mluvčích (Alt/Ctrl+číslo vloží jméno postavy) jsou vypnuté – kliknutím zapnout'}
            className={`${toolButton} ${speakerShortcuts ? 'bg-[var(--accent)]/40' : 'opacity-60'}`}
          >
            ⌨ 1–9
          </button>
        )}
        {onToggleInteractive && (
          <button
            type="button"
            onClick={onToggleInteractive}
            title={interactive ? 'Ukončit interaktivní pohled' : 'Interaktivní pohled: text v užším sloupci vpravo, obrázek z textu se po kliknutí zobrazí velký vlevo'}
            className={`${toolButton} ${interactive ? 'bg-cyan-500/30 ring-1 ring-cyan-400' : ''}`}
          >
            📺
          </button>
        )}
        {interactive && onImageIconsChange && (
          <button
            type="button"
            onClick={() => onImageIconsChange(!imageIcons)}
            title={imageIcons ? 'Obrázky v textu v plné velikosti (předvolba kampaně)' : 'Obrázky v textu jako malé ikonky, aby nerušily (předvolba kampaně)'}
            className={`${toolButton} ${imageIcons ? 'bg-cyan-500/30 ring-1 ring-cyan-400' : ''}`}
          >
            ▪️
          </button>
        )}
        <span className="ml-auto" />
        {toolbarEnd}
        <span className={`text-xs ${status === 'error' ? 'text-red-300' : 'opacity-60'}`}>{statusLabel}</span>
      </div>

      {/* Stránka */}
      <div
        ref={el => { pageRef.current = el; setPageElement(el) }}
        data-interactive={interactive || undefined}
        data-aside={aside ? true : undefined}
        className={`prose-page flex-1 min-h-0 overflow-y-auto ${aside ? 'flex items-start' : ''}`}
        style={{ ...proseBackgroundStyle(background, backgroundUrl), ...proseFontStyle(font) }}
        onClick={e => { if (e.target === e.currentTarget) editor?.commands.focus('end') }}
        onContextMenu={handleContextMenu}
      >
        <div className={`relative min-h-full cursor-text ${aside ? 'flex-1 min-w-0' : ''}`} onClick={e => { if (e.target === e.currentTarget) editor?.commands.focus('end') }}>
          <ProseImageContext.Provider value={imageContext}>
            <ProseAudioContext.Provider value={audioContext}>
              <EditorContent editor={editor} className="min-h-full" />
            </ProseAudioContext.Provider>
          </ProseImageContext.Provider>
          {pageEnd && (
            <div className="prose-sheet prose-end" onClick={e => { if (e.target === e.currentTarget) editor?.commands.focus('end') }}>
              {pageEnd}
            </div>
          )}
          {blockBadges && editor && pageElement && <BlockBadgeLayer editor={editor} page={pageElement} render={blockBadges} />}
        </div>
        {aside && <div className="sticky top-0 h-full w-34 shrink-0">{aside}</div>}
      </div>

      {aiOpen && onGenerateAi && (
        <ProseAiModal
          prompts={aiPrompts}
          rewriteTarget={aiRange}
          draft={aiDraft}
          onDraftChange={handleDraftChange}
          onContinue={continueAi}
          onRewrite={rewriteAi}
          onApplyRewrite={applyRewrite}
          onDeletePrompt={onDeleteAiPrompt ?? (async () => {})}
          onShowRuns={onShowAiRuns}
          sendCharacters={aiSendCharacters}
          onSendCharactersChange={setAiSendCharacters}
          onClose={() => setAiOpen(false)}
        />
      )}
      {correction && correction.sceneId === sceneId && (
        <ProseCorrectionModal
          busy={correction.busy}
          total={correction.blocks.length}
          error={correction.error}
          changes={correctionChanges}
          failed={correction.result?.failed ?? 0}
          errors={correction.result?.errors ?? []}
          onApply={applyCorrection}
          onRetry={() => void runCorrection()}
          onClose={closeCorrection}
        />
      )}
      {tableOpen && <TableInsertModal onInsert={insertTable} onClose={() => setTableOpen(false)} />}
      {tableMenu && editor && <TableContextMenu editor={editor} x={tableMenu.x} y={tableMenu.y} onClose={() => setTableMenu(null)} />}
      {backgroundOpen && onBackgroundChange && (
        <ProseBackgroundModal
          game={game}
          value={background}
          onSave={onBackgroundChange}
          onLibraryChanged={handleLibraryChanged}
          onClose={() => setBackgroundOpen(false)}
        />
      )}
      {fontOpen && onFontChange && (
        <ProseFontModal
          value={font}
          presets={fontPresets}
          onSave={onFontChange}
          onPresetsChange={onFontPresetsChange ?? (async () => {})}
          onClose={() => setFontOpen(false)}
        />
      )}
      {library && (
        <ProseImageLibraryModal
          game={game}
          title={library === 'insert' ? 'Vlož obrázek z knihovny' : undefined}
          onSelect={library === 'insert' ? insertFromLibrary : undefined}
          onChanged={handleLibraryChanged}
          onClose={() => setLibrary(null)}
        />
      )}
      {soundLibrary && (
        <ProseSoundLibraryModal
          game={game}
          onSelect={soundLibrary === 'insert' ? insertSound : undefined}
          onChanged={handleLibraryChanged}
          onClose={() => setSoundLibrary(null)}
        />
      )}

      {floatingWindows.map((w, i) => (
        <FloatingPortrait
          key={w.src}
          image={w.url}
          name={w.name}
          index={i}
          active={i === floatingWindows.length - 1}
          onFocus={() => setFloatingImages(prev => [...prev.filter(s => s !== w.src), w.src])}
          onClose={() => setFloatingImages(prev => prev.filter(s => s !== w.src))}
          onFullscreen={() => setFullscreenImage({ url: w.url, name: w.name })}
        />
      ))}
      {fullscreenImage && (
        <PortraitModal image={fullscreenImage.url} character={fullscreenImage.name} onClose={() => setFullscreenImage(null)} />
      )}
    </div>
  )
}

/** Poloha značek bloku: svisle u začátku bloku, vodorovně za pravým okrajem textu (v odsazení stránky) */
interface BadgePosition {
  id: string
  top: number
  left: number
}

/**
 * Vrstva značek u textových bloků s id (mimo editovatelný text, aby klik na značku nehýbal kurzorem). Polohy se
 * přepočítají po každé transakci editoru, změně velikosti stránky a načtení obrázku.
 */
function BlockBadgeLayer({ editor, page, render }: { editor: Editor; page: HTMLElement; render: (blockId: string) => React.ReactNode }) {
  const [positions, setPositions] = useState<BadgePosition[]>([])
  useEffect(() => {
    let frame = 0
    const update = () => {
      frame = 0
      const sheet = editor.view.dom as HTMLElement
      const container = sheet.closest('.relative') as HTMLElement | null
      if (!container) return
      const base = container.getBoundingClientRect()
      const sheetBox = sheet.getBoundingClientRect()
      const left = sheetBox.right - (parseFloat(getComputedStyle(sheet).paddingRight) || 0) - base.left + 8
      const ids = new Set(proseBlockIdsIn(editor.state.doc, 0, editor.state.doc.content.size))
      const next: BadgePosition[] = []
      for (const node of sheet.querySelectorAll<HTMLElement>('[data-block-id]')) {
        const id = node.dataset.blockId
        if (!id || !ids.has(id)) continue
        next.push({ id, top: node.getBoundingClientRect().top - base.top, left })
      }
      setPositions(prev => (
        prev.length === next.length && prev.every((p, i) => p.id === next[i].id && p.top === next[i].top && p.left === next[i].left) ? prev : next
      ))
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update) }
    schedule()
    editor.on('transaction', schedule)
    page.addEventListener('load', schedule, true)
    const observer = new ResizeObserver(schedule)
    observer.observe(page)
    observer.observe(editor.view.dom)
    return () => {
      editor.off('transaction', schedule)
      page.removeEventListener('load', schedule, true)
      observer.disconnect()
      if (frame) cancelAnimationFrame(frame)
    }
  }, [editor, page])

  return (
    <>
      {positions.map(p => (
        <div key={p.id} className="absolute z-10 flex items-center gap-1 cursor-default" style={{ top: p.top, left: p.left }} onClick={e => e.stopPropagation()}>
          {render(p.id)}
        </div>
      ))}
    </>
  )
}
