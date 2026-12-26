import { useEffect, useState } from 'react'
import { CORRECTION_MODES, DEFAULT_NARRATOR_NAME, INTERACTIVE_TEXT_WIDTH_DEFAULT, INTERACTIVE_TEXT_WIDTH_MIN } from '@solo-rpg/shared'
import type { CampaignPreferences, CorrectionMode, GameSettings } from '@solo-rpg/shared'
import { useModuleHostInternal } from '../moduleHost/context'
import ImageDropField from './ImageDropField'
import { isCtrlEnter, useChangedSinceOpen, useUnsavedGuard } from '../hooks/useUnsavedGuard'
import UnsavedChangesDialog from './UnsavedChangesDialog'
import { inputClass } from '../utils/forms'
import { clampInteractiveTextWidth, maxInteractiveTextWidth, useViewportWidth } from '../utils/interactiveView'

/** Hodnoty, které se v dialogu přímo upravují (pravidla, písma a AI mají vlastní dialogy; přejmenování kampaně se ukládá hned) */
export interface CampaignSettingsValues {
  narratorName: string
  preferences: CampaignPreferences
  /** Nový portrét vypravěče (data:/http URL, null = odebrat); chybí = beze změny */
  narratorImage?: string | null
}

interface CampaignSettingsModalProps {
  /** Název kampaně (hry) */
  gameName: string
  /** Přejmenuje kampaň hned (i složku ve vaultu); při chybě vyhodí výjimku s hláškou pro uživatele */
  onRename: (name: string) => Promise<void>
  /** Portrét vypravěče kampaně jako URL použitelná v <img> */
  narratorImageUrl: string | null
  /** Aktuální nastavení kampaně (stejný objekt, který se ukládá do `game.md` / tabulky `games`) */
  settings: GameSettings
  /** Pozadí hry (záložní obrázek, když scéna nemá vlastní) jako URL použitelná v <img> */
  backgroundImageUrl: string | null
  onSubmit: (values: CampaignSettingsValues) => Promise<void>
  /** Otevře dialog 🎲 pravidel pod příběhem (nad tímto dialogem) */
  onOpenRules: () => void
  /** Otevře dialog 🧠 nastavení AI kampaně (nad tímto dialogem) */
  onOpenAi: () => void
  /** Nad dialogem je otevřený jiný dialog – Esc patří jemu */
  covered?: boolean
  onClose: () => void
}

const sectionClass = 'flex flex-col gap-3 rounded-lg border border-[var(--accent)]/25 bg-black/30 p-4'
const headingClass = 'text-sm font-semibold uppercase tracking-wide text-[var(--accent)]'
const checkboxClass = 'mt-0.5 w-4 h-4 shrink-0 accent-[var(--accent)] cursor-pointer'
const secondaryButton = 'px-3 py-1.5 rounded-lg border border-[var(--accent)]/40 text-sm text-[var(--text)] hover:border-[var(--accent)] transition-colors'

/** Druhy ruční korekce celé scény 🩹 – každý má vlastní prompt v `solo-rpg-be/prompts` */
const CORRECTION_MODE_LABELS: Record<CorrectionMode, { label: string; hint: string }> = {
  language: {
    label: '🩹 Jazyková korekce',
    hint: 'Opraví gramatiku, překlepy a slova, která nedávají smysl; děj nemění. Prompt correction-prompt.md.',
  },
  narrative: {
    label: '🧵 Jazyk + narativní konzistence (minimální zásahy)',
    hint: 'Navíc srovná nesrovnalosti v ději, ale mění jen to nejnutnější. Prompt correction-narrative-prompt.md.',
  },
  rewrite: {
    label: '✒️ Jazyk + narativní konzistence (volné úpravy děje)',
    hint: 'Navíc srovná nesrovnalosti v ději a nebojí se příběh upravit i ve větší míře. Prompt correction-rewrite-prompt.md.',
  },
}

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (value: boolean) => void; label: string; hint: string }) {
  return (
    <label className="flex gap-3 items-start text-left text-sm text-[var(--text)] cursor-pointer">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} className={checkboxClass} />
      <span>
        <span className="font-semibold">{label}</span>
        <span className="block opacity-70">{hint}</span>
      </span>
    </label>
  )
}

/**
 * Dialog ⚙️ Nastavení kampaně: přehled všeho, co se ukládá pro celou kampaň (ne pro jednotlivou scénu) – předvolby
 * zobrazení, vypravěč, pravidla, knihovna písem, pozadí hry, odkaz na nastavení AI a přehled zapnutých modulů. Uloží se hned tlačítkem Uložit.
 */
export default function CampaignSettingsModal({ gameName, onRename, narratorImageUrl, settings, backgroundImageUrl, onSubmit, onOpenRules, onOpenAi, covered: coveredByEditor = false, onClose }: CampaignSettingsModalProps) {
  const moduleHost = useModuleHostInternal()
  // Dialog „Moduly“ se otevírá nad tímto dialogem – Esc patří jemu
  const covered = coveredByEditor || (moduleHost?.modulesModalOpen ?? false)
  const [narratorName, setNarratorName] = useState(settings.narratorName)
  const [narratorImage, setNarratorImage] = useState<string | null>(narratorImageUrl)
  const [narratorImageChanged, setNarratorImageChanged] = useState(false)
  const [preferences, setPreferences] = useState<CampaignPreferences>(settings.preferences)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const viewportWidth = useViewportWidth()
  // Posuvník jde do šířky okna (vlevo musí zůstat místo na obrázek); uložená větší šířka z širšího monitoru se neořízne
  const widthMax = Math.max(maxInteractiveTextWidth(viewportWidth), preferences.interactiveTextWidth)

  const dirty = useChangedSinceOpen([narratorName, narratorImageChanged, preferences])
  const guard = useUnsavedGuard({ dirty, blocked: saving, onClose, onSave: () => void handleSubmit() })
  const { requestClose } = guard
  useEffect(() => {
    if (covered) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') requestClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [requestClose, covered])

  const setPreference = <K extends keyof CampaignPreferences>(key: K, value: CampaignPreferences[K]) =>
    setPreferences(prev => ({ ...prev, [key]: value }))
  const setWidth = (value: number) => setPreference('interactiveTextWidth', clampInteractiveTextWidth(value))

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (saving) return
    setSaving(true)
    setError(null)
    try {
      await onSubmit({
        narratorName: narratorName.trim(),
        preferences: { ...preferences, interactiveTextWidth: clampInteractiveTextWidth(preferences.interactiveTextWidth) },
        ...(narratorImageChanged ? { narratorImage } : {}),
      })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Uložení nastavení kampaně selhalo.')
    } finally {
      setSaving(false)
    }
  }

  const rulesPreview = settings.rules.trim()

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" {...guard.backdropProps}>
      <form
        {...guard.formProps}
        onSubmit={handleSubmit}
        onKeyDown={(e) => { if (isCtrlEnter(e)) void handleSubmit() }}
        className="bg-[#111] border-2 border-[var(--accent)]/60 rounded-xl p-6 w-[760px] max-w-full max-h-full outline-none overflow-y-auto flex flex-col gap-4"
        onClick={e => e.stopPropagation()}
      >
        <h2 className="text-xl font-bold text-[var(--accent)]">⚙️ Nastavení kampaně</h2>
        <p className="text-sm text-[var(--text)] opacity-80">
          Vše, co se ukládá pro celou kampaň (ne pro jednotlivou scénu). Nastavení jednotlivých scén najdeš v dialogu scény a 🤖 AI.
        </p>

        <CampaignNameSection gameName={gameName} onRename={onRename} />

        <section className={sectionClass}>
          <h3 className={headingClass}>🎙️ Vypravěč</h3>
          <label className="flex flex-col gap-1 text-left text-sm text-[var(--text)]">
            <span>
              <span className="font-semibold">Název vypravěče kampaně</span>
              <span className="block opacity-70">Jak vypravěč vystupuje ve scéně a v exportech (Storyteller, GM…); prázdné = „{DEFAULT_NARRATOR_NAME}“.</span>
            </span>
            <input
              value={narratorName}
              maxLength={60}
              onChange={e => setNarratorName(e.target.value)}
              placeholder={DEFAULT_NARRATOR_NAME}
              className={inputClass}
            />
          </label>
          <ImageDropField
            label="Portrét"
            value={narratorImage}
            onChange={image => { setNarratorImage(image); setNarratorImageChanged(true) }}
            removeLabel="Odebrat portrét"
            className="w-56"
          />
        </section>

        <section className={sectionClass}>
          <div className="flex items-center gap-3">
            <h3 className={headingClass}>🎲 Kostky a pravidla pod příběhem</h3>
            <button type="button" onClick={onOpenRules} className={`${secondaryButton} ml-auto`}>Upravit pravidla…</button>
          </div>
          <div className="text-left text-sm text-[var(--text)]">
            <span className="font-semibold">Popis pravidel:</span>{' '}
            {rulesPreview
              ? <span className="block mt-1 max-h-20 overflow-hidden whitespace-pre-wrap font-mono text-xs opacity-70">{rulesPreview}</span>
              : <span className="opacity-60">nevyplněn</span>}
          </div>
        </section>

        <section className={sectionClass}>
          <h3 className={headingClass}>📺 Interaktivní pohled</h3>
          <div className="flex flex-col gap-2 text-left text-sm text-[var(--text)]">
            <span>
              <span className="font-semibold">Šířka sloupce s textem vpravo</span>
              <span className="block opacity-70">
                V pixelech; obrázek vlevo zabere zbytek okna. Mění se i tažením předělu v interaktivním pohledu – kampaň si pamatuje
                poslední nastavenou šířku. V užším okně se sloupec zúží, aby vlevo zůstal obrázek.
              </span>
            </span>
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={INTERACTIVE_TEXT_WIDTH_MIN}
                max={widthMax}
                step={1}
                value={preferences.interactiveTextWidth}
                onChange={e => setWidth(Number(e.target.value))}
                className="flex-1 accent-[var(--accent)] cursor-pointer"
                aria-label="Šířka sloupce s textem v px"
              />
              <input
                type="number"
                min={INTERACTIVE_TEXT_WIDTH_MIN}
                max={widthMax}
                step={1}
                value={preferences.interactiveTextWidth}
                onChange={e => { if (e.target.value !== '') setPreference('interactiveTextWidth', Math.round(Number(e.target.value))) }}
                onBlur={() => setWidth(preferences.interactiveTextWidth)}
                className={`${inputClass} w-24 text-right`}
                aria-label="Šířka sloupce s textem v px (číslo)"
              />
              <span className="opacity-70">px</span>
              <button
                type="button"
                onClick={() => setWidth(INTERACTIVE_TEXT_WIDTH_DEFAULT)}
                disabled={preferences.interactiveTextWidth === INTERACTIVE_TEXT_WIDTH_DEFAULT}
                title={`Vrátit výchozí šířku ${INTERACTIVE_TEXT_WIDTH_DEFAULT} px`}
                className={`${secondaryButton} disabled:opacity-40`}
              >
                Výchozí
              </button>
            </div>
            <span className="text-xs opacity-60">Okno má teď šířku {viewportWidth} px.</span>
          </div>
          <Toggle
            checked={preferences.interactiveAutoBackground}
            onChange={v => setPreference('interactiveAutoBackground', v)}
            label="Hra: automaticky přepínat pozadí"
            hint="Obrázek vlevo se mění podle změn pozadí ve scéně při scrollování. Vypnuto = změníš ho kliknutím na obrázek změny pozadí v textu."
          />
          <Toggle
            checked={preferences.interactiveAutoProseImage}
            onChange={v => setPreference('interactiveAutoProseImage', v)}
            label="Próza: automaticky přepínat obrázek"
            hint="Obrázek vlevo se mění podle obrázků v textu, ke kterým doscrolluješ. Kliknutím na obrázek v textu ho zobrazíš vždy. Fotopříběhu se netýká – tam obrázky přepínáš sám."
          />
          <Toggle
            checked={preferences.interactiveProseImageIcons}
            onChange={v => setPreference('interactiveProseImageIcons', v)}
            label="Próza: obrázky v textu jako ikonky"
            hint="Obrázky v textu se zmenší na malé poloprůhledné ikonky u okraje, aby nerušily – velký obrázek je vlevo. Klik na ikonku ho zobrazí vlevo. Přepnout jde i tlačítkem ▪️ v liště prózy."
          />
        </section>

        <section className={sectionClass}>
          <h3 className={headingClass}>🖼️ Pozadí hrané scény</h3>
          <Toggle
            checked={preferences.autoBackground}
            onChange={v => setPreference('autoBackground', v)}
            label="Automaticky přepínat pozadí podle změn pozadí"
            hint="Platí mimo interaktivní pohled. Zapnuto = pozadí se mění při scrollování a klik na obrázek změny pozadí ho otevře na celou obrazovku. Vypnuto = pozadí přepneš kliknutím na obrázek změny pozadí (klik na zobrazený vrátí obrázek scény)."
          />
          <div className="flex gap-3 items-start text-left text-sm text-[var(--text)]">
            {backgroundImageUrl
              ? <img src={backgroundImageUrl} alt="Pozadí hry" className="w-24 h-14 shrink-0 rounded-md object-cover border border-[var(--accent)]/40" />
              : <div className="w-24 h-14 shrink-0 rounded-md border border-dashed border-[var(--accent)]/30 flex items-center justify-center text-xs opacity-50">žádné</div>}
            <span>
              <span className="font-semibold">Pozadí hry</span>
              <span className="block opacity-70">Záložní obrázek pro scény bez vlastního obrázku (pozadí scény nastavíš tlačítkem 🌄 v liště).</span>
            </span>
          </div>
        </section>

        <section className={sectionClass}>
          <h3 className={headingClass}>🎬 Scény</h3>
          <Toggle
            checked={preferences.newSceneAdult}
            onChange={v => setPreference('newSceneAdult', v)}
            label="🔞 Obsah pro dospělé – výchozí hodnota"
            hint="Předvyplní příznak 🔞 v dialogu nové scény (shrnutí takové scény dělá AI pro obsah pro dospělé)."
          />
          <Toggle
            checked={preferences.trackSceneEnd}
            onChange={v => setPreference('trackSceneEnd', v)}
            label="🏁 Hlídat ukončení scén"
            hint="Scény bez shrnutí označí ⏳/⚠️, v pásu scény nabídne 🏁 a před novou scénou se zeptá na ukončení. Vypnuto = hraní bez jakýchkoli upozornění, shrnutí scén se nepíšou."
          />
          <Toggle
            checked={preferences.remoteCharacters}
            onChange={v => setPreference('remoteCharacters', v)}
            label="📞 Postavy na dálku"
            hint="U postav ve scéně nabídne přepínač 📞 – postava jen telefonuje, píše zprávy apod. a na místě scény není. Vypnuto = přepínač se schová; postavy, které už 📞 mají, o něj nepřijdou a dál ho ukazují."
          />
        </section>

        <section className={sectionClass}>
          <h3 className={headingClass}>🔤 Knihovna písem prózy</h3>
          <div className="text-left text-sm text-[var(--text)]">
            {settings.proseFonts.length > 0
              ? <>Uložená písma ({settings.proseFonts.length}): <span className="opacity-80">{settings.proseFonts.map(f => f.name).join(', ')}</span></>
              : <span className="opacity-60">Žádná uložená písma.</span>}
            <span className="block opacity-70 mt-1">Spravuješ je v dialogu písma v editoru prózy.</span>
          </div>
        </section>

        <section className={sectionClass}>
          <h3 className={headingClass}>🩹 Korekce celé scény</h3>
          <label className="flex flex-col gap-1 text-left text-sm text-[var(--text)]">
            <span>
              <span className="font-semibold">Druh korekce</span>
              <span className="block opacity-70">
                Platí pro ruční korekci celé scény tlačítkem 🩹 (automatická korekce textů od AI je vždy jen jazyková). Když korektor
                text odmítne zpracovat, přepni na mírnější druh.
              </span>
            </span>
            <select
              value={preferences.correctionMode}
              onChange={e => setPreference('correctionMode', e.target.value as CorrectionMode)}
              className={inputClass}
            >
              {CORRECTION_MODES.map(mode => <option key={mode} value={mode}>{CORRECTION_MODE_LABELS[mode].label}</option>)}
            </select>
            <span className="text-xs opacity-60">{CORRECTION_MODE_LABELS[preferences.correctionMode].hint}</span>
          </label>
        </section>

        <section className={sectionClass}>
          <div className="flex items-center gap-3">
            <h3 className={headingClass}>🧠 AI kampaně</h3>
            <button type="button" onClick={onOpenAi} className={`${secondaryButton} ml-auto`}>Nastavení AI…</button>
          </div>
          <p className="text-left text-sm text-[var(--text)] opacity-70">Která AI se k čemu v této kampani používá, seznam AI, provideři, historie a spotřeba.</p>
        </section>

        {moduleHost && (
          <section className={sectionClass}>
            <div className="flex items-center gap-3">
              <h3 className={headingClass}>🧩 Moduly</h3>
              <button type="button" onClick={moduleHost.openModulesModal} className={`${secondaryButton} ml-auto`}>Nastavení modulů…</button>
            </div>
            <div className="text-left text-sm text-[var(--text)]">
              {moduleHost.enabledManifests.length > 0
                ? (
                  <>
                    <span className="font-semibold">Zapnuté moduly:</span>
                    <ul className="mt-1 flex flex-col gap-1">
                      {moduleHost.enabledManifests.map(manifest => (
                        <li key={manifest.id} className="flex items-center gap-2">
                          <span>{manifest.icon}</span>
                          <span>{manifest.name}</span>
                          {manifest.experimental && (
                            <span className="px-1.5 py-0.5 rounded border border-amber-400/60 text-amber-300 text-[10px] uppercase tracking-wide">
                              experimentální
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </>
                )
                : <span className="opacity-60">Žádný modul není zapnutý.</span>}
              <span className="block opacity-70 mt-1">Zapnutí, vypnutí a nastavení modulů kampaně. Ukládá se hned, nezávisle na tlačítku Uložit.</span>
            </div>
          </section>
        )}

        {error && <p className="text-sm text-red-300">{error}</p>}

        <div className="flex gap-3 justify-end items-center">
          <span className="text-xs text-[var(--text)] opacity-60">Ctrl+Enter uloží</span>
          <button
            type="button"
            onClick={requestClose}
            className="px-4 py-2 rounded-lg border border-[var(--accent)]/40 text-[var(--text)] hover:border-[var(--accent)] transition-colors"
          >
            Zrušit
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-lg bg-[var(--accent)] text-white font-semibold hover:opacity-80 transition-opacity disabled:opacity-50"
          >
            {saving ? 'Ukládám…' : 'Uložit'}
          </button>
        </div>
      </form>
      <UnsavedChangesDialog guard={guard} title="Nastavení kampaně má neuložené změny" />
    </div>
  )
}

/**
 * Sekce s názvem kampaně: běžně jen text, tlačítko Přejmenovat ho vymění za pole s potvrzením. Přejmenování se
 * provede hned (přejmenuje i složku ve vaultu), nezávisle na tlačítku Uložit.
 */
function CampaignNameSection({ gameName, onRename }: { gameName: string; onRename: (name: string) => Promise<void> }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(gameName)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const trimmed = draft.trim()
  const canConfirm = !busy && trimmed !== '' && trimmed !== gameName

  const start = () => { setDraft(gameName); setError(null); setEditing(true) }
  const cancel = () => { setEditing(false); setError(null) }
  const confirm = async () => {
    if (!canConfirm) return
    setBusy(true)
    setError(null)
    try {
      await onRename(trimmed)
      setEditing(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Přejmenování kampaně selhalo.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className={sectionClass}>
      <h3 className={headingClass}>📛 Název kampaně</h3>
      {editing ? (
        <div className="flex flex-col gap-2 text-left text-sm text-[var(--text)]">
          <div className="flex items-center gap-2">
            <input
              autoFocus
              value={draft}
              maxLength={120}
              onChange={e => setDraft(e.target.value)}
              onKeyDown={e => {
                // Enter neodešle celý formulář nastavení a Escape zruší jen přejmenování, ne dialog
                if (e.key === 'Enter') { e.preventDefault(); void confirm() }
                if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel() }
              }}
              aria-label="Nový název kampaně"
              className={`${inputClass} flex-1`}
            />
            <button type="button" onClick={() => void confirm()} disabled={!canConfirm} className="px-3 py-1.5 rounded-lg bg-[var(--accent)] text-white text-sm font-semibold hover:opacity-80 transition-opacity disabled:opacity-40">
              {busy ? 'Přejmenovávám…' : 'Přejmenovat'}
            </button>
            <button type="button" onClick={cancel} disabled={busy} className={secondaryButton}>Zrušit</button>
          </div>
          <span className="text-xs opacity-60">Přejmenuje se i složka ve vaultu. Provede se hned, nezávisle na tlačítku Uložit.</span>
        </div>
      ) : (
        <div className="flex items-center gap-3 text-left text-[var(--text)]">
          <span className="text-lg font-semibold break-all">{gameName}</span>
          <button type="button" onClick={start} title="Změnit název kampaně" className={`${secondaryButton} ml-auto shrink-0`}>✏️ Přejmenovat</button>
        </div>
      )}
      {error && <p className="text-left text-sm text-red-300">{error}</p>}
    </section>
  )
}
