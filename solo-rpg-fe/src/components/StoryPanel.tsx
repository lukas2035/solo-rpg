import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkBreaks from 'remark-breaks'
import type { EntryPicker, EntryPickState } from '@solo-rpg/module-sdk/client'
import { useEntryHighlightInternal, useEntryPickerInternal } from '../moduleHost/context'

/** Replika zvýrazněná modulem (`useEntryHighlight`) mimo režim výběru */
const HIGHLIGHT_CLASS = 'ring-2 ring-[var(--accent)] shadow-[0_0_14px_rgba(170,59,255,0.35)]'
/** Orámování repliky v režimu výběru replik modulu */
const PICK_CLASSES: Record<EntryPickState, string> = {
  selected: 'cursor-pointer ring-2 ring-[var(--accent)] shadow-[0_0_14px_rgba(170,59,255,0.35)]',
  selectable: 'cursor-pointer outline outline-1 outline-dashed outline-[var(--accent)]/40 hover:outline-[var(--accent)]',
  disabled: 'cursor-not-allowed opacity-50',
}

interface Character {
  id: string
  name: string
  /** Zobrazované jméno */
  nickname: string
  image: string | null
}

/** Vypravěč kampaně (portrét); jméno záznamu je vždy `narratorName` */
interface Narrator {
  image: string | null
}

interface StoryEntry {
  id: string
  character: Character | null
  /** Vypravěč záznamu (jen když `character` je null) */
  narrator: Narrator | null
  text: string
  timestamp: number
  /** Text je víceřádkový markdown */
  markdown?: boolean
  /** `background` = změna obrázku na pozadí scény od tohoto místa dál (`backgroundImage` = URL obrázku) */
  kind?: 'background'
  /** URL obrázku u záznamu `background`; null = obrázek se nepodařilo najít */
  backgroundImage?: string | null
  /** Text vygenerovala AI */
  ai?: boolean
  /** Neposílat AI */
  noAi?: boolean
}

interface StoryPanelProps {
  entries: StoryEntry[]
  onPortraitClick: (image: string, characterName: string) => void
  onEntryDelete?: (entryId: string) => void
  onEntryEdit?: (entryId: string, newText: string) => void
  /** Přepnutí „neposílat AI“ u repliky (tlačítko u rozkliknuté repliky) */
  onEntryNoAiChange?: (entryId: string, noAi: boolean) => void
  /** Postavy, na které lze záznam přepsat klikem na jméno (postavy aktuální scény); vypravěč jde vybrat vždy */
  speakerOptions?: { characters: Character[] }
  /** Jméno vypravěče kampaně – popisek všech záznamů vypravěče */
  narratorName?: string
  /** Změna mluvčího záznamu: `{ characterId }` = postava, `{ narrator: true }` = vypravěč kampaně */
  onEntrySpeakerChange?: (entryId: string, speaker: { characterId: string } | { narrator: true }) => void
  /** Ztmavit podklad textů (při zesvětleném pozadí) */
  darkenEntries?: boolean
  /**
   * Která změna pozadí právě platí: poslední záznam `background`, který už se při scrollování objevil (je vidět nebo
   * nad viditelnou částí); null = žádný, platí obrázek scény. Volá se jen při změně.
   */
  onActiveBackgroundChange?: (entryId: string | null) => void
  /** Klik na záznam změny pozadí → výběr jiného obrázku */
  onBackgroundEntryClick?: (entryId: string) => void
  /**
   * Ruční přepínání pozadí (automatické podle scrollování je vypnuté): klik na obrázek změny pozadí ho zobrazí jako pozadí
   * (klik na právě zobrazený vrátí obrázek scény). Bez handleru klik na obrázek otevře celou obrazovku.
   */
  onBackgroundImageClick?: (entryId: string) => void
  /** Změna pozadí, jejíž obrázek je právě zobrazený jako pozadí (zvýrazní se) */
  shownBackgroundId?: string | null
  /** Klik do prázdného místa mezi záznamy (kde je vidět pozadí scény) → zobrazit pozadí na celou obrazovku */
  onBackgroundClick?: () => void
  /** Doplňkové akce u repliky (slot modulů `scene.entryActions`); ukážou se vpravo nahoře, až hráč repliku rozklikne */
  entryActions?: (entryId: string) => ReactNode
  /** Značky modulů u repliky (slot `scene.entryBadges`); vidět pořád vpravo nahoře */
  entryBadges?: (entryId: string) => ReactNode
  /** Režim výběru replik jádra (hromadné mazání); má přednost před výběrem modulu */
  entryPicker?: EntryPicker | null
}

const ENTRY_IMAGE_MAX_WIDTH = 140 // Zvětšená šířka pro obrázky
/** Popisek záznamu vypravěče bez souboru, když rodič nepředá název vypravěče kampaně */
const NARRATOR_FALLBACK = 'Vypravěč'

export default function StoryPanel({ entries, onPortraitClick, onEntryDelete, onEntryEdit, onEntryNoAiChange, speakerOptions, narratorName = NARRATOR_FALLBACK, onEntrySpeakerChange, darkenEntries, onActiveBackgroundChange, onBackgroundEntryClick, onBackgroundImageClick, shownBackgroundId, onBackgroundClick, entryActions, entryBadges, entryPicker }: StoryPanelProps) {
  const [aspectRatios, setAspectRatios] = useState<Record<string, number>>({})
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editText, setEditText] = useState('')
  /** Záznam, u kterého je otevřený výběr mluvčího */
  const [speakerEditId, setSpeakerEditId] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const editRef = useRef<HTMLTextAreaElement | null>(null)
  const canChangeSpeaker = Boolean(onEntrySpeakerChange && speakerOptions)
  const modulePicker = useEntryPickerInternal()
  const picker = entryPicker ?? modulePicker
  // Zapnutí režimu výběru ukončí rozepsanou editaci (blur ji už uložil) i výběr mluvčího
  if (picker && (editingId !== null || speakerEditId !== null)) {
    setEditingId(null)
    setSpeakerEditId(null)
  }

  useEffect(() => {
    const el = scrollRef.current
    if (el) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    }
  }, [entries.length])

  // Replika zvýrazněná modulem (např. právě přehrávaná): posunout ji do viditelné části – ne při editaci, aby
  // rozepsaná replika neujela z obrazovky
  const highlight = useEntryHighlightInternal()
  const highlightFocus = highlight.focus
  const editingRef = useRef(false)
  useEffect(() => { editingRef.current = editingId !== null || speakerEditId !== null })
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !highlightFocus || editingRef.current) return
    const node = el.querySelector<HTMLElement>(`[data-entry-id="${CSS.escape(highlightFocus)}"]`)
    if (!node) return
    const view = el.getBoundingClientRect()
    const box = node.getBoundingClientRect()
    if (box.top < view.top || box.bottom > view.bottom) node.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [highlightFocus])

  // Platná změna pozadí = poslední záznam `background`, jehož horní okraj je nad spodním okrajem viditelné části
  // (už se „objevil“). Přepočítá se při scrollování, změně velikosti a změně záznamů.
  const activeBackgroundRef = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !onActiveBackgroundChange) return
    const update = () => {
      const bottom = el.getBoundingClientRect().bottom
      let active: string | null = null
      for (const node of el.querySelectorAll<HTMLElement>('[data-background-entry]')) {
        if (node.getBoundingClientRect().top >= bottom) break
        active = node.dataset.backgroundEntry ?? null
      }
      if (active === activeBackgroundRef.current) return
      activeBackgroundRef.current = active
      onActiveBackgroundChange(active)
    }
    update()
    el.addEventListener('scroll', update, { passive: true })
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => {
      el.removeEventListener('scroll', update)
      observer.disconnect()
    }
  }, [entries, onActiveBackgroundChange])

  // Výška editační textarey podle skutečného (zalomeného) obsahu, ne jen podle počtu řádků
  useLayoutEffect(() => {
    const el = editRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [editingId, editText])

  const handleImageLoad = (entryId: string, img: HTMLImageElement) => {
    const ratio = img.naturalWidth / img.naturalHeight
    setAspectRatios(prev => ({ ...prev, [entryId]: ratio }))
  }

  const handleEntryContextMenu = (e: React.MouseEvent, entry: StoryEntry) => {
    e.preventDefault()
    if (!onEntryDelete) return
    if (window.confirm(entry.kind === 'background' ? 'Opravdu chceš smazat tuto změnu pozadí?' : 'Opravdu chceš smazat tento text?')) {
      onEntryDelete(entry.id)
    }
  }

  const startEditing = (entry: StoryEntry) => {
    if (!onEntryEdit) return
    setEditingId(entry.id)
    setEditText(entry.text)
    // Fokus a kurzor na konec textu až po vykreslení textarey
    requestAnimationFrame(() => {
      const el = editRef.current
      if (el) {
        el.focus()
        el.setSelectionRange(el.value.length, el.value.length)
      }
    })
  }

  /** Čas konce poslední editace – klik mimo pole, kterým se editace ukončuje, nemá zároveň otevřít pozadí */
  const editEndedAtRef = useRef(0)
  const cancelEditing = () => {
    editEndedAtRef.current = Date.now()
    setEditingId(null)
    setEditText('')
  }

  const saveEditing = (entry: StoryEntry) => {
    const newText = editText.trim() === '' ? entry.text : editText
    if (newText !== entry.text) {
      onEntryEdit?.(entry.id, newText)
    }
    cancelEditing()
  }

  const ENTRY_IMAGE_HEIGHT = 100 // Zvětšená výška

  /** Klik na prvek uvnitř nevezme fokus (ani z portálu modulu – nativní událost probublá DOMem) */
  const preventFocusSteal = (el: HTMLDivElement | null) => {
    if (el) el.onmousedown = (e) => e.preventDefault()
  }

  /** Hodnota selectu mluvčího: `c:<id postavy>` / `n` = vypravěč kampaně */
  const speakerValue = (entry: StoryEntry) => (entry.character ? `c:${entry.character.id}` : 'n')

  const applySpeaker = (entry: StoryEntry, value: string) => {
    setSpeakerEditId(null)
    if (!value || value === speakerValue(entry)) return
    onEntrySpeakerChange?.(entry.id, value.startsWith('c:') ? { characterId: value.slice(2) } : { narrator: true })
  }

  /** Jeden záznam scény */
  const renderEntry = (entry: StoryEntry) => {
        if (entry.kind === 'background') {
          const shown = shownBackgroundId === entry.id
          return (
            <div
              key={entry.id}
              data-background-entry={entry.id}
              data-empty-area
              className="flex animate-fadeIn gap-4 items-center"
              onContextMenu={(e) => handleEntryContextMenu(e, entry)}
            >
              <div data-empty-area style={{ width: `${ENTRY_IMAGE_MAX_WIDTH}px`, flexShrink: 0 }}>
                {entry.backgroundImage ? (
                  <img
                    src={entry.backgroundImage}
                    alt="Nové pozadí scény"
                    title={onBackgroundImageClick
                      ? shown ? 'Právě zobrazené pozadí – klik = vrátit obrázek scény' : 'Klik = zobrazit tento obrázek jako pozadí'
                      : 'Zobrazit obrázek na celou obrazovku'}
                    className={`w-full h-16 rounded-md object-cover border cursor-pointer hover:opacity-80 transition-opacity ${
                      shown && onBackgroundImageClick ? 'border-solid border-amber-300 ring-2 ring-amber-300/70' : 'border-dashed border-amber-400/60'
                    }`}
                    onClick={() => (onBackgroundImageClick ? onBackgroundImageClick(entry.id) : onPortraitClick(entry.backgroundImage!, 'Pozadí'))}
                  />
                ) : (
                  <div className="w-full h-16 rounded-md bg-amber-950/40 border border-dashed border-amber-400/50 flex items-center justify-center text-xs text-amber-200/80">
                    obrázek chybí
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => onBackgroundEntryClick?.(entry.id)}
                disabled={!onBackgroundEntryClick}
                title="Od tohoto místa dál má scéna toto pozadí (do další změny pozadí). Klik = vybrat jiný obrázek, pravé tlačítko = smazat změnu."
                className={`flex-1 flex items-center gap-3 text-left text-sm text-amber-200 rounded-lg px-3 py-2 border border-dashed border-amber-400/50 ${darkenEntries ? 'bg-black/75' : 'bg-black/30'} ${onBackgroundEntryClick ? 'cursor-pointer hover:border-amber-300' : ''}`}
              >
                <span className="text-base">🎞️</span>
                <span className="font-semibold">Změna pozadí</span>
                <span className="opacity-70">odtud dál platí tento obrázek</span>
              </button>
            </div>
          )
        }
        const ratio = aspectRatios[entry.id] || 1
        const width = Math.min(ENTRY_IMAGE_HEIGHT * ratio, ENTRY_IMAGE_MAX_WIDTH)
        // Mluvčí záznamu: postava, nebo vypravěč (portrét + jméno)
        const speaker = entry.character
          ? { name: entry.character.name, label: entry.character.nickname, image: entry.character.image }
          : { name: narratorName, label: narratorName, image: entry.narrator?.image ?? null }
        // Režim výběru replik (modul nebo hromadné mazání): klik vybírá, editace, mazání ani změna mluvčího nejdou
        const pickState = picker ? picker.state(entry.id) : null
        const speakerEditable = canChangeSpeaker && !picker
        const editable = Boolean(onEntryEdit) && !picker
        const editing = editingId === entry.id
        // Akce modulů jen u rozkliknuté repliky – při čtení příběhu nemají rušit
        const actions = entryActions && editing ? entryActions(entry.id) : null
        const badges = entryBadges ? entryBadges(entry.id) : null
        const aiBadge = editing && entry.ai
        const noAiToggle = editing && onEntryNoAiChange
        const noAiBadge = !noAiToggle && entry.noAi

        return (
          <div key={entry.id} data-entry-id={entry.id} data-empty-area className="group flex animate-fadeIn gap-4" style={{ alignItems: 'flex-start' }}>
            {/* Fixní šířka kontejner pro obrázek */}
            <div data-empty-area style={{ width: `${ENTRY_IMAGE_MAX_WIDTH}px`, flexShrink: 0 }}>
              {speaker.image ? (
                <img
                  src={speaker.image}
                  alt={speaker.name}
                  className="rounded-md object-contain flex-shrink-0 border border-[var(--accent)] cursor-pointer hover:opacity-80 transition-opacity"
                  style={{
                    height: `${ENTRY_IMAGE_HEIGHT}px`,
                    width: `${width}px`,
                  }}
                  onLoad={(e) => handleImageLoad(entry.id, e.currentTarget)}
                  onClick={() => onPortraitClick(speaker.image!, speaker.name)}
                />
              ) : (
                // Mluvčí bez portrétu: jen malá ikona místo prázdného boxu (sloupec si drží šířku kvůli zarovnání textu)
                // Ikona vycentrovaná ve čtverci o výšce portrétu, aby osa seděla s postavami s obrázkem
                <div
                  className="flex items-center justify-center"
                  style={{ height: `${ENTRY_IMAGE_HEIGHT}px`, width: `${ENTRY_IMAGE_HEIGHT}px` }}
                >
                  <div
                    title={`${speaker.name} – bez obrázku`}
                    className="w-14 h-14 rounded-full bg-black/50 border border-[var(--accent)]/40 flex items-center justify-center text-2xl opacity-80 select-none"
                  >
                    {entry.character ? '👤' : '🎭'}
                  </div>
                </div>
              )}
            </div>

            {/* Text vlevo */}
            <div data-empty-area className="relative flex-1 text-left">
              {speakerEditId === entry.id && speakerOptions ? (
                <select
                  autoFocus
                  defaultValue={speakerValue(entry)}
                  onChange={(e) => applySpeaker(entry, e.target.value)}
                  onBlur={() => { editEndedAtRef.current = Date.now(); setSpeakerEditId(null) }}
                  onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setSpeakerEditId(null) } }}
                  className="mb-1 bg-black/70 border border-[var(--accent)] rounded-md px-2 py-0.5 text-sm font-semibold text-[var(--accent)] focus:outline-none"
                >
                  <option value="n">🎭 {narratorName}</option>
                  {/* Aktuální mluvčí může být mimo scénu (dočasná postava) – nabídnout ho, aby select měl platnou hodnotu */}
                  {entry.character && !speakerOptions.characters.some(c => c.id === entry.character!.id) && (
                    <option value={`c:${entry.character.id}`}>{entry.character.nickname}</option>
                  )}
                  {speakerOptions.characters.map(c => (
                    <option key={c.id} value={`c:${c.id}`}>{c.nickname === c.name ? c.name : `${c.nickname} (${c.name})`}</option>
                  ))}
                </select>
              ) : (
                <div
                  className={`text-sm font-semibold mb-1 inline-block text-[var(--accent)] ${speakerEditable ? 'cursor-pointer hover:underline decoration-dotted' : ''}`}
                  title={speakerEditable ? `${speaker.name} – klikni pro změnu mluvčího` : speaker.name}
                  onClick={() => { if (speakerEditable) setSpeakerEditId(entry.id) }}
                >
                  {speaker.label}:
                </div>
              )}
              <div
                className={`relative text-[var(--text)] leading-relaxed rounded-lg p-3 ${darkenEntries ? 'bg-black/75' : 'bg-black/30'} ${editable && editingId !== entry.id ? 'cursor-pointer' : ''} ${pickState ? PICK_CLASSES[pickState] : highlight.ids.has(entry.id) ? HIGHLIGHT_CLASS : ''}`}
                title={pickState === 'disabled' ? picker?.disabledHint : undefined}
                onContextMenu={picker ? undefined : (e) => handleEntryContextMenu(e, entry)}
                onClick={() => {
                  if (picker) {
                    if (pickState && pickState !== 'disabled') picker.onPick(entry.id)
                    return
                  }
                  if (editable && editingId !== entry.id) startEditing(entry)
                }}
              >
                {(actions || aiBadge || badges || noAiToggle || noAiBadge) && (
                  // mousedown nesmí vzít fokus textaree – její blur by editaci ukončil a tlačítko zmizelo dřív než klik.
                  // Nativní posluchač: tlačítka modulů jsou v portálu, React handler by jejich události nedostal (DOM ano).
                  // Klik na značku nemá repliku rozkliknout.
                  <div
                    ref={preventFocusSteal}
                    className="absolute -top-2.5 right-2 z-10 flex items-center gap-1"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {actions}
                    {noAiToggle && (
                      <button
                        type="button"
                        onClick={() => onEntryNoAiChange(entry.id, !entry.noAi)}
                        title={entry.noAi ? 'AI tento text nedostává. Klik = zase ho posílat.' : 'Klik = text zůstane jen pro tebe, AI ho nedostane (vypravěč, shrnutí, graf).'}
                        className={`px-1.5 py-0.5 rounded-md border text-xs shadow ${entry.noAi ? 'border-amber-300 bg-amber-950 text-amber-200' : 'border-white/40 bg-black text-white/80 hover:border-amber-300 hover:text-amber-200'}`}
                      >
                        {entry.noAi ? '🙈 AI nečte' : '🙈 Neposílat AI'}
                      </button>
                    )}
                    {noAiBadge && (
                      <span title="Jen pro tebe – AI tento text nedostává" className="px-1.5 py-0.5 rounded-md border border-amber-300/60 bg-amber-950 text-amber-200 text-xs cursor-help select-none shadow">
                        🙈 AI nečte
                      </span>
                    )}
                    {aiBadge && (
                      <span
                        title="Text vygenerovala AI"
                        className="px-1.5 py-0.5 rounded-md border border-cyan-400/70 bg-cyan-950 text-cyan-200 text-xs cursor-help select-none shadow"
                      >
                        🤖 AI
                      </span>
                    )}
                    {badges}
                  </div>
                )}
                {editingId === entry.id ? (
                  <textarea
                    ref={editRef}
                    rows={entry.markdown ? 5 : 1}
                    value={editText}
                    onChange={(e) => setEditText(e.target.value)}
                    onBlur={() => saveEditing(entry)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.preventDefault()
                        cancelEditing()
                        return
                      }
                      // Víceřádkový markdown: Enter vkládá řádek, Ctrl+Enter uloží;
                      // jednoduchý text: Enter uloží
                      if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.metaKey) {
                        if (entry.markdown ? e.ctrlKey : !e.ctrlKey) {
                          e.preventDefault()
                          saveEditing(entry)
                        }
                      }
                    }}
                    className="w-full bg-black/50 border-2 border-[#aa3bff]/60 rounded-lg px-3 py-2 text-[var(--text)] leading-relaxed outline-none focus:border-[#aa3bff] focus:shadow-[0_0_20px_rgba(170,59,255,0.3)] resize-none overflow-hidden whitespace-pre-wrap break-words"
                  />
                ) : entry.markdown ? (
                  <div className="markdown-body">
                    <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks]}>{entry.text}</ReactMarkdown>
                  </div>
                ) : (
                  entry.text
                )}
              </div>
            </div>
          </div>
        )
  }

  return (
    <div
      ref={scrollRef}
      className="flex-1 overflow-y-auto p-2 pl-6 space-y-4"
      // Jen klik do prázdné plochy (panel sám nebo prázdná místa v řádku záznamu označená `data-empty-area`) – ne na text, jméno či portrét a ne klik, kterým se právě ukončila editace
      onClick={(e) => { if ((e.target === e.currentTarget || (e.target as HTMLElement).hasAttribute('data-empty-area')) && editingId === null && speakerEditId === null && Date.now() - editEndedAtRef.current > 500) onBackgroundClick?.() }}
    >
      {entries.map((entry) => renderEntry(entry))}
    </div>
  )
}
