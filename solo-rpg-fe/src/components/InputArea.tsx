import { useEffect, useRef, useState } from 'react'
import { ALTGR_CLEANUP_WINDOW_MS, stripDeadKey } from '../utils/deadKeys'
import ModuleSlot from '../moduleHost/ModuleSlot'

interface Character {
  id: string
  name: string
  /** Zobrazované jméno */
  nickname: string
  image: string | null
  /** Postavu v aktuální scéně hraje AI */
  ai?: boolean
}

interface InputAreaProps {
  /** Aktuální scéna (pro sloty modulů); null = žádná */
  sceneId: string | null
  characters: Character[]
  /** Zobrazit u jmen pořadové číslo pro přepínání klávesnicí (drženo Ctrl/Alt) */
  showShortcutNumbers?: boolean
  onAddEntry: (text: string, characterId: string | null, markdown?: boolean) => void
  /** Ztmavené pozadí aktuální scény (false = původní jas obrázku) */
  darkBackground?: boolean
  onDarkBackgroundChange?: (value: boolean) => void
  /** Otevře dialog pozadí scény (obrázek ze souboru / URL / knihovny); bez handleru se tlačítko skryje */
  onOpenBackground?: () => void
  /** Vloží na konec scény záznam „změna pozadí“ – od něj dál má scéna jiný obrázek na pozadí */
  onInsertBackground?: () => void
  /** Zapne / vypne interaktivní pohled (obrázek pozadí celý vlevo, scéna v úzkém sloupci vpravo) */
  onToggleInteractive?: () => void
  interactive?: boolean
  /** Jméno aktuálního vypravěče; null = hra vypravěče nemá a text vypravěče nelze zadávat */
  narratorName: string | null
  /** Otevře vytvoření prvního vypravěče (tlačítko „Zadat vypravěče“) */
  onCreateNarrator: () => void
  /** Scéna řízená AI: tlačítko 🤖 vpravo od vypravěče nechá AI napsat další text; undefined = AI ve scéně vypnutá */
  onGenerateAi?: () => void
  /** Otevře dialog „Zadat prompt“ – jednorázový pokyn pro další text AI; undefined = bez tlačítka */
  onPromptAi?: () => void
  /** AI právě generuje – tlačítko je neaktivní a pulzuje */
  aiBusy?: boolean
  /** Otevře/zavře panel režie Directoru (puls kampaně + brief); undefined = bez tlačítka */
  onToggleDirector?: () => void
  directorOpen?: boolean
  /** Scéna má rozpracovaný brief – tlačítko 🤖 ho použije */
  briefPending?: boolean
  /** Ruční korekce celé scény (🩹); undefined = bez tlačítka */
  onCorrectScene?: () => void
  /** Korekce scény právě běží – tlačítko je neaktivní a pulzuje */
  correctionBusy?: boolean
}

export default function InputArea({ sceneId, characters, showShortcutNumbers, onAddEntry, darkBackground = false, onDarkBackgroundChange, onOpenBackground, onInsertBackground, onToggleInteractive, interactive = false, narratorName, onCreateNarrator, onGenerateAi, onPromptAi, aiBusy = false, onToggleDirector, directorOpen = false, briefPending = false, onCorrectScene, correctionBusy = false }: InputAreaProps) {
  const [text, setText] = useState('')
  const [selectedCharacterId, setSelectedCharacterId] = useState<string | null>(null)
  const [quoteMode, setQuoteMode] = useState(false)
  const [multilineMode, setMultilineMode] = useState(false)
  const hasNarrator = narratorName !== null
  // Víceřádkový mód nejde vypnout, dokud je v textu znak nového řádku
  const multilineLocked = multilineMode && text.includes('\n')
  // Uživatel pro aktuální záznam uvozovky odmítl (mezera/smazání) – nepředvyplňovat znovu
  const quoteEscapedRef = useRef(false)
  const previousCharacterIdRef = useRef<string | null>(null)
  // AltGr+číslo vloží na české klávesnici znak – po zpracování zkratky ho zahodit
  const suppressNextInputRef = useRef(false)
  // AltGr+číslo je na české klávesnici mrtvá klávesa (ˇ ^ ˘ …), jejíž stav drží OS – znak nevloží hned,
  // ale „nakazí“ až další psaný znak; ten se proto očistí (číslice = která mrtvá klávesa, dokdy čekat)
  const altGrDeadRef = useRef<{ digit: string; until: number } | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  // Bez vypravěče nelze mluvit „za vypravěče“ → výchozí výběr padne na první postavu scény
  const activeCharacterId = selectedCharacterId === null && !hasNarrator ? characters[0]?.id ?? null : selectedCharacterId

  // Držet viditelný poslední (aktuálně psaný) řádek – starší zalomené řádky odjedou nahoru
  useEffect(() => {
    const el = textareaRef.current
    if (el) {
      el.scrollTop = el.scrollHeight
    }
  }, [text])

  const selectCharacter = (id: string | null) => {
    setSelectedCharacterId(current => {
      if (current !== id) {
        previousCharacterIdRef.current = current
      }
      return id
    })
  }

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ctrl+K přepne režim přímé řeči (uvozovky)
      if (e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && e.code === 'KeyK') {
        e.preventDefault()
        handleQuoteModeToggle(!quoteMode)
        return
      }
      // Alt+číslo, Ctrl+číslo nebo AltGr+číslo
      // AltGr se v prohlížečích hlásí buď jako Ctrl+Alt, nebo jen jako modifikátor 'AltGraph'
      const altGr = e.getModifierState('AltGraph') || (e.ctrlKey && e.altKey)
      if ((!e.ctrlKey && !e.altKey && !altGr) || e.shiftKey || e.metaKey) return
      // e.code = fyzická klávesa, nezávislá na rozložení klávesnice (česká, …)
      const match = e.code.match(/^(?:Digit|Numpad)([0-9])$/)
      if (!match) return
      const digit = match[1]

      const character = digit === '0' ? null : characters[parseInt(digit) - 1]
      const hasTarget = digit === '0' ? hasNarrator : !!character
      // Numpad pod AltGr mrtvou klávesu nedává
      const deadKey = altGr && e.code.startsWith('Digit')
      // AltGr+číslo se ignoruje i bez mluvčího pod daným číslem – jinak by mrtvá klávesa prošla do textu
      if (!hasTarget && !deadKey) return
      e.preventDefault()
      suppressNextInputRef.current = true
      altGrDeadRef.current = deadKey ? { digit, until: Date.now() + ALTGR_CLEANUP_WINDOW_MS } : null
      if (hasTarget) {
        selectCharacter(character ? character.id : null)
        // Focus do pole pro psaní – ne když uživatel právě píše v jiném poli (dialog, poznámky)
        const active = document.activeElement
        const typingElsewhere = active instanceof HTMLElement && active !== textareaRef.current && (active.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName))
        if (!typingElsewhere) textareaRef.current?.focus()
      }
    }

    const clearSuppress = () => {
      suppressNextInputRef.current = false
    }

    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('keyup', clearSuppress)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('keyup', clearSuppress)
    }
  })

  const handleQuoteModeToggle = (checked: boolean) => {
    setQuoteMode(checked)
    quoteEscapedRef.current = false
    if (checked && text === '') {
      setText('"')
    } else if (!checked && text === '"') {
      setText('')
    }
  }

  const handleTextChange = (value: string) => {
    if (quoteMode && text === '"') {
      // Mezera jako první znak = nechci přímou řeč, uvozovky i mezera zmizí
      if (value === '" ') {
        quoteEscapedRef.current = true
        setText('')
        return
      }
      // Smazání předvyplněné uvozovky = taky nechci přímou řeč
      if (value === '') {
        quoteEscapedRef.current = true
        setText('')
        return
      }
    }
    setText(value)
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    // Text vypravěče nelze zadat, dokud hra žádného vypravěče nemá
    if (activeCharacterId === null && !hasNarrator) {
      onCreateNarrator()
      return
    }
    let finalText = text
    // Prázdné políčko (nebo jen předvyplněná uvozovka) + odeslání = „🤖 AI pokračuje“, pokud je AI ve scéně zapnutá
    const isEmpty = finalText.trim() === '' || (quoteMode && finalText.trim() === '"')
    if (isEmpty) {
      if (onGenerateAi && !aiBusy) onGenerateAi()
      return
    }
    if (quoteMode) {
      // Lichý počet uvozovek → automaticky uzavřít na konci
      const quoteCount = (finalText.match(/"/g) || []).length
      if (quoteCount % 2 === 1) {
        finalText += '"'
      }
    }
    onAddEntry(finalText, activeCharacterId, multilineMode)
    quoteEscapedRef.current = false
    setText(quoteMode ? '"' : '')
  }

  const handleMultilineToggle = () => {
    if (multilineLocked) return
    setMultilineMode(m => !m)
  }

  const tabClass = (isSelected: boolean) =>
    `px-4 py-2 rounded-lg text-sm font-bold whitespace-nowrap cursor-pointer transition-all ${
      isSelected
        ? 'bg-[#aa3bff] text-white border-2 border-[#aa3bff] shadow-[0_0_20px_rgba(170,59,255,0.5)]'
        : 'bg-black/70 text-gray-400 border-2 border-[#aa3bff]/40 hover:border-[#aa3bff]/70'
    }`

  return (
    <div className="flex-shrink-0 border-t-2 border-[#aa3bff]/50 bg-black/90 p-4 flex flex-col gap-3">
      <div className="flex gap-2 overflow-x-auto pb-1">
        {characters.map((char, index) => (
          <button
            key={char.id}
            type="button"
            onClick={() => { selectCharacter(char.id); textareaRef.current?.focus() }}
            title={char.ai ? `${char.name} – hraje AI` : char.name}
            className={tabClass(activeCharacterId === char.id)}
          >
            {char.ai ? '🤖 ' : ''}{showShortcutNumbers ? `${char.nickname} ${index + 1}` : char.nickname}
          </button>
        ))}
        {hasNarrator ? (
          <button
            type="button"
            onClick={() => { selectCharacter(null); textareaRef.current?.focus() }}
            className={`ml-6 ${tabClass(activeCharacterId === null)}`}
          >
            {showShortcutNumbers ? `${narratorName} 0` : narratorName}
          </button>
        ) : (
          <button
            type="button"
            onClick={onCreateNarrator}
            title="Hra zatím nemá vypravěče – vytvoř prvního"
            className="ml-6 px-4 py-2 rounded-lg text-sm font-bold whitespace-nowrap cursor-pointer transition-all bg-black/70 text-[#aa3bff] border-2 border-dashed border-[#aa3bff]/60 hover:border-[#aa3bff] hover:border-solid"
          >
            Zadat vypravěče
          </button>
        )}
        {hasNarrator && onGenerateAi && (
          <button
            type="button"
            onClick={onGenerateAi}
            disabled={aiBusy}
            title={aiBusy ? `${narratorName} píše…` : briefPending ? `Nechat AI (${narratorName}) psát podle připravené režie (nebo Enter v prázdném políčku)` : `Připravit režii a nechat AI (${narratorName}) napsat další text do scény (nebo Enter v prázdném políčku)`}
            className={`px-3 py-2 rounded-lg text-sm font-bold whitespace-nowrap cursor-pointer transition-all bg-black/70 text-cyan-300 border-2 border-cyan-500/60 hover:border-cyan-400 hover:bg-cyan-950/60 disabled:cursor-wait ${
              aiBusy ? 'animate-pulse border-cyan-400' : ''
            }`}
          >
            🤖 {aiBusy ? 'Píše…' : briefPending ? 'AI píše podle režie' : 'AI pokračuje'}
          </button>
        )}
        {hasNarrator && onGenerateAi && onPromptAi && (
          <button
            type="button"
            onClick={onPromptAi}
            disabled={aiBusy}
            title={`Zadat jednorázový pokyn, podle kterého má AI (${narratorName}) napsat další text`}
            className="px-3 py-2 rounded-lg text-sm font-bold whitespace-nowrap cursor-pointer transition-all bg-black/70 text-cyan-300 border-2 border-cyan-500/60 hover:border-cyan-400 hover:bg-cyan-950/60 disabled:cursor-wait disabled:opacity-60"
          >
            ✍️ Zadat prompt
          </button>
        )}
        {hasNarrator && onToggleDirector && (
          <button
            type="button"
            onClick={onToggleDirector}
            title="Režie Directoru: puls kampaně a co se má stát v dalším beatu"
            className={`px-3 py-2 rounded-lg text-sm font-bold whitespace-nowrap cursor-pointer transition-all bg-black/70 border-2 ${
              directorOpen ? 'text-amber-200 border-amber-400 bg-amber-950/60' : 'text-amber-300 border-amber-500/60 hover:border-amber-400 hover:bg-amber-950/60'
            }`}
          >
            🎬
          </button>
        )}
        {sceneId && <ModuleSlot name="scene.inputToolbar" sceneId={sceneId} />}

        <div className="ml-auto flex items-center gap-3 flex-shrink-0">
          {onCorrectScene && (
            <button
              type="button"
              onClick={onCorrectScene}
              disabled={correctionBusy}
              title="Korekce celé scény: AI opraví text podle druhu korekce v ⚙️ Nastavení kampaně – jazyk, případně i narativní konzistenci (opravy se rovnou uloží)"
              className={`text-sm cursor-pointer hover:scale-110 transition-transform disabled:cursor-wait disabled:hover:scale-100 ${correctionBusy ? 'animate-pulse' : ''}`}
            >
              🩹
            </button>
          )}
          {onToggleInteractive && (
            <button
              type="button"
              onClick={onToggleInteractive}
              title={interactive ? 'Ukončit interaktivní pohled' : 'Interaktivní pohled: obrázek pozadí celý vlevo, scéna v úzkém sloupci vpravo'}
              className={`text-sm cursor-pointer hover:scale-110 transition-transform rounded-md px-1 ${interactive ? 'bg-cyan-500/30 ring-1 ring-cyan-400' : ''}`}
            >
              📺
            </button>
          )}
          {onOpenBackground && (
            <button
              type="button"
              onClick={onOpenBackground}
              title="Pozadí scény: obrázek ze souboru, z URL nebo z knihovny obrázků kampaně"
              className="text-sm cursor-pointer hover:scale-110 transition-transform"
            >
              🖼
            </button>
          )}
          {onInsertBackground && (
            <button
              type="button"
              onClick={onInsertBackground}
              title="Vložit změnu pozadí: od tohoto místa scény dál bude na pozadí jiný obrázek"
              className="text-sm cursor-pointer hover:scale-110 transition-transform"
            >
              🎞️
            </button>
          )}
          <label
            title="Ztmavit obrázek na pozadí (platí pro tuto scénu, nová scéna ho převezme)"
            className={`flex items-center gap-1 text-[#aa3bff] ${onDarkBackgroundChange ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'}`}
          >
            <span className="text-sm select-none">🌙</span>
            <input
              type="checkbox"
              checked={darkBackground}
              disabled={!onDarkBackgroundChange}
              onChange={(e) => onDarkBackgroundChange?.(e.target.checked)}
              className="w-4 h-4 accent-[#aa3bff] cursor-pointer"
            />
          </label>
          <label
            title="Víceřádkový markdown mód (zapnutí: Ctrl+Enter, odeslání pak Ctrl+Enter)"
            className={`flex items-center gap-1 text-[#aa3bff] ${multilineLocked ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}
          >
            <span className="text-sm select-none">📝</span>
            <input
              type="checkbox"
              checked={multilineMode}
              disabled={multilineLocked}
              onChange={handleMultilineToggle}
              className={`w-4 h-4 accent-[#aa3bff] ${multilineLocked ? 'cursor-not-allowed' : 'cursor-pointer'}`}
            />
          </label>
          <label
            title="Režim přímé řeči – automatické uvozovky"
            className="flex items-center gap-1 cursor-pointer text-[#aa3bff]"
          >
            <span className="text-sm select-none">💬</span>
            <input
              type="checkbox"
              checked={quoteMode}
              onChange={(e) => handleQuoteModeToggle(e.target.checked)}
              className="w-4 h-4 accent-[#aa3bff] cursor-pointer"
            />
          </label>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="flex gap-3">
        <textarea
          ref={textareaRef}
          rows={multilineMode ? 5 : 1}
          value={text}
          onChange={(e) => handleTextChange(e.target.value)}
          onBeforeInput={(e) => {
            // Zahodit znak vložený kombinací AltGr+číslo (přepínání tabů)
            if (suppressNextInputRef.current) {
              e.preventDefault()
              suppressNextInputRef.current = false
              return
            }
            // První znak po zkratce AltGr+číslo zbavit diakritiky mrtvé klávesy („^“ → nic, „â“ → „a“, „^k“ → „k“)
            const pending = altGrDeadRef.current
            if (!pending) return
            altGrDeadRef.current = null
            if (Date.now() > pending.until) return
            const data = (e.nativeEvent as InputEvent).data
            if (!data) return
            const cleaned = stripDeadKey(data, pending.digit)
            if (cleaned === data) return
            e.preventDefault()
            // execCommand zachová pozici kurzoru i historii „zpět“ a změnu ohlásí přes onChange
            if (cleaned) document.execCommand('insertText', false, cleaned)
          }}
          onKeyDown={(e) => {
            // Ctrl+Enter: ve víceřádkovém módu s víc řádky odešle záznam,
            // jinak (jednořádkový text) přepne víceřádkový mód
            if (e.key === 'Enter' && e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) {
              e.preventDefault()
              if (multilineMode && text.includes('\n')) {
                handleSubmit(e)
              } else {
                handleMultilineToggle()
              }
              return
            }
            // Enter odešle záznam (textarea by jinak vložila nový řádek);
            // ve víceřádkovém módu Enter normálně vkládá nový řádek
            if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !multilineMode) {
              e.preventDefault()
              handleSubmit(e)
              return
            }
            // Tab přepne na předchozí vybraný charakter (střídání dvou mluvčích)
            if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
              e.preventDefault()
              if (previousCharacterIdRef.current !== null || hasNarrator) selectCharacter(previousCharacterIdRef.current)
            }
          }}
          placeholder="Napíš další akci nebo dialog..."
          className={`flex-1 px-4 py-3 bg-black/70 border-2 border-[#aa3bff]/40 rounded-lg text-base text-gray-400 outline-none transition-all focus:border-[#aa3bff] focus:shadow-[0_0_20px_rgba(170,59,255,0.3)] resize-none whitespace-pre-wrap break-words leading-normal ${multilineMode ? 'overflow-y-auto' : 'overflow-hidden'}`}
        />
        <button
          type="submit"
          className="px-6 py-3 bg-[#aa3bff] text-white text-xl font-bold rounded-lg cursor-pointer shadow-[0_0_20px_rgba(170,59,255,0.5)] transition-opacity hover:opacity-80"
        >
          →
        </button>
      </form>
    </div>
  )
}
