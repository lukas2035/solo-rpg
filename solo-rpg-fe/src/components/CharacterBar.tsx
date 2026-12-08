import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ModulePanelsButton, ModulesButton } from '../moduleHost/ModuleButtons'
import ModuleSlot from '../moduleHost/ModuleSlot'

interface Character {
  id: string
  /** Celé jméno */
  name: string
  /** Zobrazované jméno */
  nickname: string
  image: string | null
  /** Odkaz na character sheet v externí aplikaci */
  link?: string | null
  /** Postavu v aktuální scéně hraje AI */
  ai?: boolean
  /** Postava je v seznamu postav scény (lze ji ze scény odebrat); dočasní mluvčí ne */
  inScene?: boolean
}

interface CharacterBarProps {
  characters: Character[]
  /** Zobrazit u jmen pořadové číslo pro přepínání klávesnicí (drženo Ctrl/Alt) */
  showShortcutNumbers?: boolean
  onAddCharacter: () => void
  /** Ikona ✏️ u postavy (nebo klik na postavu bez portrétu) → otevřít editaci */
  onCharacterClick: (characterId: string) => void
  /** Klik na portrét → zobrazit na celou obrazovku */
  onPortraitClick?: (image: string, characterName: string) => void
  /** Ikona 🗗 u postavy → otevřít portrét v plovoucím okně */
  onPortraitFloat?: (characterId: string) => void
  onCharacterImageDrop: (characterId: string, file: File) => void
  /** Ikona ✕ u postavy → odebrat jen z aktuální scény (postava ve hře zůstává) */
  onCharacterRemoveFromScene?: (characterId: string) => void
  onExportMarkdown?: () => string
  /** Otevře dialog exportu hry (celá hra nebo vybrané scény) do jednoho textového Markdown souboru */
  onExportGame?: () => void
  onRenameGame?: () => Promise<boolean>
  /** Otevře výběr aktuálního vypravěče */
  onSelectNarrator?: () => void
  /** Otevře nastavení AI vypravěče pro aktuální scénu */
  onOpenAi?: () => void
  /** Otevře dialog AI providerů (přes koho a jakým modelem se AI volá; společné pro všechny hry) */
  onOpenAiProviders?: () => void
  /** Otevře dialog pravidel pod příběhem (popis systému + systém pro režii) */
  onOpenRules?: () => void
  /** Otevře dialog nastavení kampaně (přehled všech parametrů ukládaných pro celou kampaň) */
  onOpenCampaignSettings?: () => void
  /** AI je pro aktuální scénu zapnutá (zvýraznění tlačítka) */
  aiEnabled?: boolean
  /** AI právě generuje odpověď */
  aiBusy?: boolean
  /** Otevře dialog herního sezení (stopky, hodnocení) */
  onOpenSession?: () => void
  /** Stopky sezení běží (zvýraznění tlačítka) */
  sessionRunning?: boolean
  /** Stopky stojí, ale je naměřený čas (pauza) */
  sessionPaused?: boolean
  onToggleThreads?: () => void
  onToggleFactions?: () => void
  onToggleQuests?: () => void
  onToggleLocations?: () => void
  onToggleLore?: () => void
  threadsOpen?: boolean
  factionsOpen?: boolean
  questsOpen?: boolean
  locationsOpen?: boolean
  loreOpen?: boolean
  /** Počet otevřených dějových nití (odznak na tlačítku) */
  openThreadCount?: number
  /** Počet aktivních frakcí (odznak na tlačítku) */
  activeFactionCount?: number
  /** Počet aktivních questů (odznak na tlačítku) */
  activeQuestCount?: number
  /** Počet lokací a záznamů lore (odznak na tlačítku) */
  locationCount?: number
  loreCount?: number
  onClearStory?: () => Promise<boolean>
  /** Ikona 📥 → dialog pro vložení odehraného přepisu do aktuální scény */
  onImportTranscript?: () => void
  /** Ikona 🌄 → dialog výběru pozadí aktuální scény (soubor, URL, knihovna obrázků kampaně) */
  onOpenBackground?: () => void
  /** Ikona 🗂 → knihovna obrázků kampaně (prohlížení, filtry podle použití, nahrazení a mazání obrázků) */
  onOpenImageLibrary?: () => void
  /** Ikona 🎧 → knihovna zvuků kampaně (přehrání libovolného zvuku nezávisle na scéně, správa zvuků) */
  onOpenSoundLibrary?: () => void
  /** Ikona 📺 → interaktivní pohled (obrázek celý vlevo, scéna ve sloupci vpravo) */
  onToggleInteractive?: () => void
  onShowBackground?: () => void
  /** Ikona 🗗 vedle 🖼️ → otevřít obrázek pozadí v plovoucím okně */
  onFloatBackground?: () => void
  /** 📝 Zobrazit poznámkové listy místo aktuální scény */
  onToggleNotesInPlace?: () => void
  notesInPlaceOpen?: boolean
  /** 🗒 Otevřít poznámkové listy v plovoucím okně vedle scény */
  onToggleNotesFloating?: () => void
  notesFloatingOpen?: boolean
}

export default function CharacterBar({
  characters,
  showShortcutNumbers,
  onAddCharacter,
  onCharacterClick,
  onPortraitClick,
  onPortraitFloat,
  onCharacterImageDrop,
  onCharacterRemoveFromScene,
  onExportMarkdown,
  onExportGame,
  onRenameGame,
  onSelectNarrator,
  onOpenAi,
  onOpenAiProviders,
  onOpenRules,
  onOpenCampaignSettings,
  aiEnabled = false,
  aiBusy = false,
  onOpenSession,
  sessionRunning = false,
  sessionPaused = false,
  onToggleThreads,
  onToggleFactions,
  onToggleQuests,
  onToggleLocations,
  onToggleLore,
  threadsOpen = false,
  factionsOpen = false,
  questsOpen = false,
  locationsOpen = false,
  loreOpen = false,
  openThreadCount = 0,
  activeFactionCount = 0,
  activeQuestCount = 0,
  locationCount = 0,
  loreCount = 0,
  onClearStory,
  onImportTranscript,
  onOpenBackground,
  onOpenImageLibrary,
  onOpenSoundLibrary,
  onToggleInteractive,
  onShowBackground,
  onFloatBackground,
  onToggleNotesInPlace,
  notesInPlaceOpen = false,
  onToggleNotesFloating,
  notesFloatingOpen = false,
}: CharacterBarProps) {
  const navigate = useNavigate()
  const [aspectRatios, setAspectRatios] = useState<Record<string, number>>({})
  const [copied, setCopied] = useState(false)
  const [feedback, setFeedback] = useState<'story-cleared' | 'story-clear-failed' | 'renamed' | 'rename-failed' | null>(null)

  const showFeedback = (value: NonNullable<typeof feedback>) => {
    setFeedback(value)
    setTimeout(() => setFeedback(null), 1500)
  }

  const handleRenameGame = async () => {
    if (!onRenameGame) return
    showFeedback((await onRenameGame()) ? 'renamed' : 'rename-failed')
  }

  const handleClearStory = async () => {
    if (!onClearStory) return
    if (!window.confirm('Opravdu vymazat všechny záznamy aktuální scény (i ve vaultu)?')) return
    showFeedback((await onClearStory()) ? 'story-cleared' : 'story-clear-failed')
  }

  const isImageFile = (f: File) =>
    f.type.startsWith('image/') ||
    (!f.type && /\.(png|jpe?g|jfif|gif|webp|avif|bmp|svg)$/i.test(f.name))

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
  }

  const handleDrop = (e: React.DragEvent, characterId: string) => {
    e.preventDefault()
    e.stopPropagation()
    const files = Array.from(e.dataTransfer.files)
    const imageFile = files.find(isImageFile)
    if (imageFile) {
      onCharacterImageDrop(characterId, imageFile)
    }
  }

  const handleCopyMarkdown = async () => {
    if (!onExportMarkdown) return
    try {
      await navigator.clipboard.writeText(onExportMarkdown())
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // schránka není dostupná (např. bez HTTPS) – neděláme nic
    }
  }

  const handleImageLoad = (characterId: string, img: HTMLImageElement) => {
    const ratio = img.naturalWidth / img.naturalHeight
    setAspectRatios(prev => ({ ...prev, [characterId]: ratio }))
  }

  const CHARACTER_HEIGHT = 112 // h-28 = 7rem = 112px

  const isSheetLink = (link: string | null | undefined): link is string => !!link && /^https?:\/\//i.test(link)
  const sheetLinks = [...new Set(characters.map(c => c.link).filter(isSheetLink))]

  const handleOpenAllSheets = () => {
    // Bez `noopener` ve features, aby šlo poznat tab zablokovaný prohlížečem (window.open pak vrací null)
    let blocked = 0
    for (const link of sheetLinks) {
      const tab = window.open(link, '_blank')
      if (tab) tab.opener = null
      else blocked++
    }
    if (blocked > 0) {
      window.alert(
        `Prohlížeč zablokoval ${blocked} z ${sheetLinks.length} tabů.\n\n` +
        'Povol této stránce vyskakovací okna: klikni na ikonku zablokovaného okna vpravo v adresním řádku ' +
        'a zvol „Vždy povolit vyskakovací okna a přesměrování“. Pak klikni na tlačítko znovu.'
      )
    }
  }

  return (
    <div className="relative bg-gradient-to-b from-black/80 to-black/40 border-b-2 border-[var(--accent)] px-4 py-4">
      <div className="flex gap-3 overflow-x-auto items-center w-full">
        {characters.map((character, index) => {
          const ratio = aspectRatios[character.id] || 1
          const width = CHARACTER_HEIGHT * ratio

          return (
            <div
              key={character.id}
              className="group relative flex-shrink-0 flex flex-col items-center gap-2 cursor-pointer"
              title={`${character.name}${character.ai ? ' (hraje AI)' : ''}${character.image ? ' – klikni pro zvětšení' : ' – klikni pro úpravu'}`}
              onDragOver={handleDragOver}
              onDrop={(e) => handleDrop(e, character.id)}
              onClick={() => {
                if (character.image && onPortraitClick) onPortraitClick(character.image, character.name)
                else onCharacterClick(character.id)
              }}
            >
              <div
                className={`rounded-lg border-2 overflow-hidden bg-gradient-to-b from-gray-700 to-gray-900 flex items-center justify-center hover:border-[var(--accent)] hover:shadow-lg hover:shadow-[var(--accent)]/50 transition-all ${
                  character.ai ? 'border-cyan-400 shadow-[0_0_14px_rgba(34,211,238,0.45)]' : 'border-[var(--accent)]'
                }`}
                style={{
                  height: `${CHARACTER_HEIGHT}px`,
                  width: character.image ? `${width}px` : `${CHARACTER_HEIGHT}px`,
                }}
              >
                {character.image ? (
                  <img
                    src={character.image}
                    alt={character.name}
                    className="h-full w-full object-contain"
                    onLoad={(e) => handleImageLoad(character.id, e.currentTarget)}
                  />
                ) : (
                  <div className="text-xs text-[var(--text)] text-center px-2">
                    Přetáhni obrázek
                  </div>
                )}
              </div>
              {character.ai && (
                <span
                  title="Tuto postavu hraje AI"
                  className="absolute top-1 right-1 px-1.5 py-0.5 rounded-md bg-cyan-500 text-black text-[10px] font-bold leading-none shadow pointer-events-none group-hover:opacity-0 transition-opacity"
                >
                  🤖 AI
                </span>
              )}
              {/* Akce zobrazené při najetí myší: upravit / plovoucí portrét / odkaz na character sheet / odebrat ze scény */}
              <div className="absolute top-1 left-1 right-1 ml-auto max-w-[5.75rem] flex flex-wrap justify-end gap-1 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none [&>*]:pointer-events-auto">
                <button
                  type="button"
                  title="Upravit postavu"
                  onClick={(e) => { e.stopPropagation(); onCharacterClick(character.id) }}
                  className="w-[calc((100%-0.5rem)/3)] aspect-square rounded-md border border-[var(--accent)]/70 bg-black/80 text-sm flex items-center justify-center hover:bg-black hover:border-[var(--accent)] transition-colors"
                >
                  ✏️
                </button>
                {character.image && onPortraitFloat && (
                  <button
                    type="button"
                    title="Otevřít portrét v plovoucím okně"
                    onClick={(e) => { e.stopPropagation(); onPortraitFloat(character.id) }}
                    className="w-[calc((100%-0.5rem)/3)] aspect-square rounded-md border border-[var(--accent)]/70 bg-black/80 text-sm text-[var(--accent)] flex items-center justify-center hover:bg-black hover:border-[var(--accent)] transition-colors"
                  >
                    🗗
                  </button>
                )}
                {isSheetLink(character.link) && (
                  <a
                    href={character.link}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={`Otevřít character sheet v novém tabu – Ctrl+klik nebo kolečko myši ho otevře na pozadí (${character.link})`}
                    onClick={(e) => e.stopPropagation()}
                    className="w-[calc((100%-0.5rem)/3)] aspect-square rounded-md border border-[var(--accent)]/70 bg-black/80 text-sm flex items-center justify-center hover:bg-black hover:border-[var(--accent)] transition-colors"
                  >
                    🔗
                  </a>
                )}
                {character.inScene && onCharacterRemoveFromScene && (
                  <button
                    type="button"
                    title="Odebrat ze scény (postava ve hře zůstává, její repliky také)"
                    onClick={(e) => { e.stopPropagation(); onCharacterRemoveFromScene(character.id) }}
                    className="w-[calc((100%-0.5rem)/3)] aspect-square rounded-md border border-red-400/70 bg-black/80 text-sm text-red-300 font-bold flex items-center justify-center hover:bg-black hover:border-red-400 transition-colors"
                  >
                    ✕
                  </button>
                )}
              </div>
              <span className={`text-xs font-semibold text-center max-w-[120px] truncate hover:opacity-80 transition-opacity ${character.ai ? 'text-cyan-300' : 'text-[var(--accent)]'}`}>
                {showShortcutNumbers ? `${character.nickname} ${index + 1}` : character.nickname}
              </span>
            </div>
          )
        })}

        <button
          onClick={onAddCharacter}
          title="Přidat postavy do scény (výběr ze všech postav hry, nebo vytvoření nové)"
          className="flex-shrink-0 self-center w-10 h-10 rounded-lg border-2 border-dashed border-[var(--accent)] bg-black/50 flex items-center justify-center cursor-pointer hover:bg-black/80 hover:border-solid transition-all"
          type="button"
        >
          <span className="text-2xl leading-none text-[var(--accent)]">+</span>
        </button>

        <div className="flex-shrink-0 ml-auto self-start grid grid-rows-3 grid-flow-col gap-1">
          <button
            type="button"
            onClick={() => navigate('/')}
            title="Zpět na úvodní obrazovku"
            className="w-8 h-8 rounded-md border border-[var(--accent)]/60 bg-black/50 flex items-center justify-center cursor-pointer text-sm text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all"
          >
            🏠
          </button>
          <button
            type="button"
            onClick={handleCopyMarkdown}
            title="Zkopírovat příběh jako Markdown"
            className="w-8 h-8 rounded-md border border-[var(--accent)]/60 bg-black/50 flex items-center justify-center cursor-pointer text-sm text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all"
          >
            {copied ? '✓' : '📋'}
          </button>
          {onExportGame && (
            <button
              type="button"
              onClick={onExportGame}
              title="Exportovat hru (celou nebo vybrané scény) do jednoho Markdown souboru – kontext pro AI chat"
              className="w-8 h-8 rounded-md border border-[var(--accent)]/60 bg-black/50 flex items-center justify-center cursor-pointer text-sm text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all"
            >
              📤
            </button>
          )}
          <button
            type="button"
            onClick={handleRenameGame}
            title="Přejmenovat aktuální hru"
            className="w-8 h-8 rounded-md border border-[var(--accent)]/60 bg-black/50 flex items-center justify-center cursor-pointer text-sm text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all"
          >
            {feedback === 'renamed' ? '✓' : feedback === 'rename-failed' ? '✗' : '✏️'}
          </button>
          <button
            type="button"
            onClick={() => onSelectNarrator?.()}
            title="Vybrat vypravěče (nebo vytvořit nového)"
            className="w-8 h-8 rounded-md border border-[var(--accent)]/60 bg-black/50 flex items-center justify-center cursor-pointer text-sm text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all"
          >
            🎭
          </button>
          <button
            type="button"
            onClick={() => onOpenAi?.()}
            title={aiEnabled ? 'AI vypravěč je pro tuto scénu zapnutý – nastavení' : 'AI vypravěč pro tuto scénu (vypnuto) – nastavení'}
            className={`relative w-8 h-8 rounded-md border bg-black/50 flex items-center justify-center cursor-pointer text-sm hover:bg-black/80 transition-all ${
              aiEnabled ? 'border-cyan-400 bg-cyan-500/20 text-cyan-300 hover:border-cyan-300' : 'border-[var(--accent)]/60 text-[var(--accent)] hover:border-[var(--accent)]'
            } ${aiBusy ? 'animate-pulse' : ''}`}
          >
            🤖
            {aiEnabled && (
              <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-cyan-400 shadow-[0_0_6px_rgba(34,211,238,0.9)] pointer-events-none" />
            )}
          </button>
          {onOpenAiProviders && (
            <button
              type="button"
              onClick={onOpenAiProviders}
              title="Nastavení AI kampaně – která AI se k čemu používá, seznam AI, provideři, historie a spotřeba"
              className="w-8 h-8 rounded-md border border-[var(--accent)]/60 bg-black/50 flex items-center justify-center cursor-pointer text-sm text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all"
            >
              🧠
            </button>
          )}
          {onOpenRules && (
            <button
              type="button"
              onClick={onOpenRules}
              title="Kostky a pravidla pod příběhem"
              className="w-8 h-8 rounded-md border bg-black/50 flex items-center justify-center cursor-pointer text-sm hover:bg-black/80 transition-all border-[var(--accent)]/60 text-[var(--accent)] hover:border-[var(--accent)]"
            >
              🎲
            </button>
          )}
          {onOpenCampaignSettings && (
            <button
              type="button"
              onClick={onOpenCampaignSettings}
              title="Nastavení kampaně – přehled všeho, co se ukládá pro celou kampaň"
              className="w-8 h-8 rounded-md border bg-black/50 flex items-center justify-center cursor-pointer text-sm hover:bg-black/80 transition-all border-[var(--accent)]/60 text-[var(--accent)] hover:border-[var(--accent)]"
            >
              ⚙️
            </button>
          )}
          <ModulesButton />
          <button
            type="button"
            onClick={() => onOpenSession?.()}
            title={sessionRunning ? 'Herní sezení běží – stopky a hodnocení' : sessionPaused ? 'Herní sezení pozastaveno – stopky a hodnocení' : 'Herní sezení – stopky a hodnocení'}
            className={`relative w-8 h-8 rounded-md border bg-black/50 flex items-center justify-center cursor-pointer text-sm hover:bg-black/80 transition-all ${
              sessionRunning
                ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300 hover:border-emerald-300'
                : sessionPaused
                  ? 'border-amber-400 bg-amber-500/20 text-amber-300 hover:border-amber-300'
                  : 'border-[var(--accent)]/60 text-[var(--accent)] hover:border-[var(--accent)]'
            }`}
          >
            ⏱️
            {sessionRunning && (
              <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)] animate-pulse pointer-events-none" />
            )}
          </button>
          <button
            type="button"
            onClick={handleClearStory}
            title="Vymazat všechny záznamy aktuální scény"
            className="w-8 h-8 rounded-md border border-[var(--accent)]/60 bg-black/50 flex items-center justify-center cursor-pointer text-sm text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all"
          >
            {feedback === 'story-cleared' ? '✓' : feedback === 'story-clear-failed' ? '✗' : '🗑️'}
          </button>
          {onImportTranscript && (
            <button
              type="button"
              onClick={onImportTranscript}
              title="Vložit odehraný text (např. z Notionu) do aktuální scény – rozdělí se podle jmen mluvčích"
              className="w-8 h-8 rounded-md border border-[var(--accent)]/60 bg-black/50 flex items-center justify-center cursor-pointer text-sm text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all"
            >
              📥
            </button>
          )}
          {onToggleInteractive && (
            <button
              type="button"
              onClick={onToggleInteractive}
              title="Interaktivní pohled: obrázek celý vlevo, scéna ve sloupci vpravo – u prózy se vlevo zobrazí obrázek, na který v textu klikneš (ukončíš ho tlačítkem 📺 ve spodní liště, u prózy v liště editoru)"
              className="w-8 h-8 rounded-md border border-[var(--accent)]/60 bg-black/50 flex items-center justify-center cursor-pointer text-sm text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all"
            >
              📺
            </button>
          )}
          {onOpenImageLibrary && (
            <button
              type="button"
              onClick={onOpenImageLibrary}
              title="Knihovna obrázků kampaně – portréty, pozadí, ilustrace; filtry podle použití"
              className="w-8 h-8 rounded-md border border-[var(--accent)]/60 bg-black/50 flex items-center justify-center cursor-pointer text-sm text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all"
            >
              🗂️
            </button>
          )}
          {onOpenSoundLibrary && (
            <button
              type="button"
              onClick={onOpenSoundLibrary}
              title="Knihovna zvuků kampaně – přehrání libovolného zvuku v kterékoli scéně, nahrání, nahrazení, mazání"
              className="w-8 h-8 rounded-md border border-[var(--accent)]/60 bg-black/50 flex items-center justify-center cursor-pointer text-sm text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all"
            >
              🎧
            </button>
          )}
          {onOpenBackground && (
            <button
              type="button"
              onClick={onOpenBackground}
              title="Vybrat pozadí scény (u prózy pozadí stránky): obrázek ze souboru, z URL nebo z knihovny obrázků kampaně"
              className="w-8 h-8 rounded-md border border-[var(--accent)]/60 bg-black/50 flex items-center justify-center cursor-pointer text-sm text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all"
            >
              🌄
            </button>
          )}
          <button
            type="button"
            onClick={() => onShowBackground?.()}
            title="Zobrazit obrázek pozadí na celou stránku"
            className="w-8 h-8 rounded-md border border-[var(--accent)]/60 bg-black/50 flex items-center justify-center cursor-pointer text-sm text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all"
          >
            🖼️
          </button>
          {onFloatBackground && (
            <button
              type="button"
              onClick={onFloatBackground}
              title="Otevřít obrázek pozadí v plovoucím okně"
              className="w-8 h-8 rounded-md border border-[var(--accent)]/60 bg-black/50 flex items-center justify-center cursor-pointer text-sm text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all"
            >
              🗗
            </button>
          )}
          <button
            type="button"
            onClick={() => onToggleThreads?.()}
            title={threadsOpen ? 'Skrýt dějové nitě' : 'Zobrazit dějové nitě'}
            className={`relative w-8 h-8 rounded-md border bg-black/50 flex items-center justify-center cursor-pointer text-sm text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all ${
              threadsOpen ? 'border-[var(--accent)] bg-[var(--accent)]/20' : 'border-[var(--accent)]/60'
            }`}
          >
            🧵
            {openThreadCount > 0 && (
              <span className="absolute top-0 right-0 min-w-[1rem] h-4 px-1 rounded-full bg-[var(--accent)] text-white text-[10px] font-bold flex items-center justify-center leading-none pointer-events-none">
                {openThreadCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => onToggleFactions?.()}
            title={factionsOpen ? 'Skrýt frakce' : 'Zobrazit frakce'}
            className={`relative w-8 h-8 rounded-md border bg-black/50 flex items-center justify-center cursor-pointer text-sm text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all ${
              factionsOpen ? 'border-[var(--accent)] bg-[var(--accent)]/20' : 'border-[var(--accent)]/60'
            }`}
          >
            🏴
            {activeFactionCount > 0 && (
              <span className="absolute top-0 right-0 min-w-[1rem] h-4 px-1 rounded-full bg-[var(--accent)] text-white text-[10px] font-bold flex items-center justify-center leading-none pointer-events-none">
                {activeFactionCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => onToggleQuests?.()}
            title={questsOpen ? 'Skrýt questy' : 'Zobrazit questy'}
            className={`relative w-8 h-8 rounded-md border bg-black/50 flex items-center justify-center cursor-pointer text-sm text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all ${
              questsOpen ? 'border-[var(--accent)] bg-[var(--accent)]/20' : 'border-[var(--accent)]/60'
            }`}
          >
            📜
            {activeQuestCount > 0 && (
              <span className="absolute top-0 right-0 min-w-[1rem] h-4 px-1 rounded-full bg-[var(--accent)] text-white text-[10px] font-bold flex items-center justify-center leading-none pointer-events-none">
                {activeQuestCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => onToggleLocations?.()}
            title={locationsOpen ? 'Skrýt lokace' : 'Zobrazit lokace'}
            className={`relative w-8 h-8 rounded-md border bg-black/50 flex items-center justify-center cursor-pointer text-sm text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all ${
              locationsOpen ? 'border-[var(--accent)] bg-[var(--accent)]/20' : 'border-[var(--accent)]/60'
            }`}
          >
            📍
            {locationCount > 0 && (
              <span className="absolute top-0 right-0 min-w-[1rem] h-4 px-1 rounded-full bg-[var(--accent)] text-white text-[10px] font-bold flex items-center justify-center leading-none pointer-events-none">
                {locationCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => onToggleLore?.()}
            title={loreOpen ? 'Skrýt lore' : 'Zobrazit lore'}
            className={`relative w-8 h-8 rounded-md border bg-black/50 flex items-center justify-center cursor-pointer text-sm text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all ${
              loreOpen ? 'border-[var(--accent)] bg-[var(--accent)]/20' : 'border-[var(--accent)]/60'
            }`}
          >
            📖
            {loreCount > 0 && (
              <span className="absolute top-0 right-0 min-w-[1rem] h-4 px-1 rounded-full bg-[var(--accent)] text-white text-[10px] font-bold flex items-center justify-center leading-none pointer-events-none">
                {loreCount}
              </span>
            )}
          </button>
          {onToggleNotesInPlace && (
            <button
              type="button"
              onClick={onToggleNotesInPlace}
              title={notesInPlaceOpen ? 'Zpět na scénu' : 'Zobrazit poznámkové listy místo scény'}
              className={`w-8 h-8 rounded-md border bg-black/50 flex items-center justify-center cursor-pointer text-sm text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all ${
                notesInPlaceOpen ? 'border-[var(--accent)] bg-[var(--accent)]/20' : 'border-[var(--accent)]/60'
              }`}
            >
              📝
            </button>
          )}
          {onToggleNotesFloating && (
            <button
              type="button"
              onClick={onToggleNotesFloating}
              title={notesFloatingOpen ? 'Zavřít plovoucí okno s poznámkami' : 'Otevřít poznámkové listy v plovoucím okně (vedle scény)'}
              className={`w-8 h-8 rounded-md border bg-black/50 flex items-center justify-center cursor-pointer text-sm text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all ${
                notesFloatingOpen ? 'border-[var(--accent)] bg-[var(--accent)]/20' : 'border-[var(--accent)]/60'
              }`}
            >
              🗒️
            </button>
          )}
          <ModulePanelsButton />
          <ModuleSlot name="campaign.toolbar" />
          {sheetLinks.length > 1 && (
            <button
              type="button"
              onClick={handleOpenAllSheets}
              title={`Otevřít character sheety všech ${sheetLinks.length} postav scény v nových tabech (prohlížeč si napoprvé vyžádá povolení vyskakovacích oken)`}
              className="relative w-8 h-8 rounded-md border border-[var(--accent)]/60 bg-black/50 flex items-center justify-center cursor-pointer text-sm text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all"
            >
              🔗
              <span className="absolute top-0 right-0 min-w-[1rem] h-4 px-1 rounded-full bg-[var(--accent)] text-white text-[10px] font-bold flex items-center justify-center leading-none pointer-events-none">
                {sheetLinks.length}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
