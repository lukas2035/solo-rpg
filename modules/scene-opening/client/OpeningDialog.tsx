import { useState } from 'react'
import { useCampaign, useCampaignActions, useModule, type GeneratorDialogProps } from '@solo-rpg/module-sdk/client'
import { ChipGroup, GenerationTraceButton, NestedDialog, inputClass } from '@solo-rpg/module-sdk/ui'
import {
  BRIEF_MAX_LENGTH,
  DEFAULT_SETTINGS,
  SECRET_HINTS_MAX_LENGTH,
  OpeningSettingsSchema,
  addAdultStyle,
  hasAdultStyle,
  initialBrief,
  previousScene,
  removeAdultStyle,
  secretHintList,
  type AcceptResponse,
  type GenerateResponse,
  type ImagePromptResponse,
  type OpeningLength,
  type OpeningSettings,
  type SecretMode,
} from '../shared/index.js'
import { LENGTH_HINT, LENGTH_LABEL, LENGTH_OPTIONS, SECRET_HINT, SECRET_LABEL, SECRET_OPTIONS, buttonClass, primaryButtonClass } from './labels.js'

interface OpeningResult {
  runId: string
  text: string
  hasSecret: boolean
  noSecretReason: string | null
  /** Volba tajného pozadí, se kterou běh vznikl */
  secret: SecretMode
}

/** Poznámka pod vygenerovaným úvodem: co se stalo s tajným pozadím */
function secretNote(result: OpeningResult): string {
  if (result.hasSecret) return '🔒 Tajné pozadí je připravené – do skryté paměti scény se uloží, až text vložíš.'
  if (result.noSecretReason !== null) {
    return result.noSecretReason ? `AI tajné pozadí nevytvořila: ${result.noSecretReason}` : 'AI usoudila, že tajné pozadí tu není potřeba.'
  }
  if (result.secret !== 'off') return 'Tajné pozadí se tentokrát nepodařilo vytvořit (AI ho nevrátila).'
  return 'Text můžeš před vložením upravit.'
}

const message = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback)

/** Dialog generátoru „Začátek scény“ (docs/ARCHITECTURE_AI_GENERATION.md §9.1) */
export function OpeningDialog({ sceneId, close }: GeneratorDialogProps) {
  const opening = useModule<OpeningSettings>()
  const { scenes } = useCampaign()
  const actions = useCampaignActions()
  const parsed = OpeningSettingsSchema.safeParse(opening.settings)
  const settings = parsed.success ? parsed.data : DEFAULT_SETTINGS
  const scene = scenes.find(s => s.id === sceneId)
  const isPlay = scene?.mode === 'play'
  const prevScene = previousScene(scenes, sceneId)

  const [brief, setBrief] = useState(() => (scene ? initialBrief(scene, settings.adultStyle) : ''))
  const [length, setLength] = useState<OpeningLength>(settings.length)
  const [secret, setSecret] = useState<SecretMode>(settings.secret)
  /** Nápady pro tajné pozadí – jen pro tento dialog, nikam se neukládají */
  const [secretHints, setSecretHints] = useState('')
  const [imagePrompt, setImagePrompt] = useState(settings.imagePrompt)
  const [previous, setPrevious] = useState(settings.previous)

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<OpeningResult | null>(null)
  /** Text už je ve scéně (zbývá případně uložit tajné pozadí) */
  const [inserted, setInserted] = useState(false)

  const [image, setImage] = useState<{ runId: string; prompt: string } | null>(null)
  const [imageBusy, setImageBusy] = useState(false)
  const [imageError, setImageError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const adultStyle = hasAdultStyle(brief)
  const showHints = isPlay && secret !== 'off'
  const hintsTooLong = showHints && secretHints.length > SECRET_HINTS_MAX_LENGTH
  /** Stejné pravidlo jako na serveru: aspoň jeden řádek s textem */
  const hasHints = secretHintList(secretHints).length > 0
  const tooLong = brief.length > BRIEF_MAX_LENGTH || hintsTooLong
  const path = `/scenes/${encodeURIComponent(sceneId)}`

  const toggleAdultStyle = (checked: boolean) => setBrief(b => (checked ? addAdultStyle(b, settings.adultStyle) : removeAdultStyle(b)))

  const makeImagePrompt = async (parentRunId: string, text: string) => {
    setImageBusy(true)
    setImageError(null)
    setCopied(false)
    try {
      setImage(await opening.api.request<ImagePromptResponse>('POST', `${path}/image-prompt`, { parentRunId, text }))
    } catch (err) {
      setImageError(message(err, 'Prompt obrázku se nepodařilo připravit.'))
    } finally {
      setImageBusy(false)
    }
  }

  const generate = async () => {
    if (busy || tooLong) return
    setBusy(true)
    setError(null)
    setInserted(false)
    if (length !== settings.length || secret !== settings.secret || imagePrompt !== settings.imagePrompt || (prevScene && previous !== settings.previous)) {
      opening.saveSettings({ ...settings, length, secret, imagePrompt, previous: prevScene ? previous : settings.previous }).catch(() => {})
    }
    try {
      const mode: SecretMode = isPlay ? secret : 'off'
      const body = { brief, length, secret: mode, secretHints: mode === 'off' ? '' : secretHints, previous: prevScene !== null && previous }
      const response = await opening.api.request<GenerateResponse>('POST', `${path}/generate`, body)
      setResult({ runId: response.runId, text: response.text, hasSecret: response.hasSecret, noSecretReason: response.noSecretReason, secret: mode })
      setImage(null)
      setImageError(null)
      if (response.sceneUpdated) void actions.reload()
      setBusy(false)
      if (imagePrompt) await makeImagePrompt(response.runId, response.text)
    } catch (err) {
      setError(message(err, 'Úvod scény se nepodařilo vygenerovat.'))
      setBusy(false)
    }
  }

  const insert = async () => {
    if (!result || busy || !result.text.trim()) return
    setBusy(true)
    setError(null)
    try {
      if (!inserted) {
        await actions.insertIntoScene({ markdown: result.text.trim() })
        setInserted(true)
      }
      if (result.hasSecret) await opening.api.request<AcceptResponse>('POST', `${path}/accept`, { runId: result.runId })
      actions.notify(result.hasSecret ? 'Úvod scény je vložený, tajné pozadí je ve skryté paměti scény 🔒.' : 'Úvod scény je vložený.')
      close()
    } catch (err) {
      setError(message(err, 'Úvod se nepodařilo vložit do scény.'))
      setBusy(false)
    }
  }

  const copy = async () => {
    if (!image) return
    try {
      await navigator.clipboard.writeText(image.prompt)
      setCopied(true)
    } catch {
      setImageError('Prompt se nepodařilo zkopírovat do schránky.')
    }
  }

  const checkboxClass = 'flex items-center gap-2 cursor-pointer'

  return (
    <NestedDialog onEscape={close}>
      <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" onClick={close}>
        <div
          onClick={e => e.stopPropagation()}
          className="bg-[#111] border-2 border-[var(--accent)]/60 rounded-xl p-5 w-[720px] max-w-full max-h-full overflow-y-auto flex flex-col gap-4 text-left text-sm text-[var(--text)]"
        >
          <h2 className="text-lg font-bold text-[var(--accent)]">🌅 Začátek scény{scene ? ` – ${scene.title}` : ''}</h2>

          <label className="flex flex-col gap-1">
            <span>
              <span className="font-semibold">Zadání scény</span>
              <span className="block text-xs opacity-60">Atmosféra, typ scény, co se má nebo nemá stát. Uloží se do scény a dostane ho i každý další generátor v ní.</span>
            </span>
            <textarea value={brief} onChange={e => setBrief(e.target.value)} rows={6} className={`${inputClass} resize-y`} />
            {brief.length > BRIEF_MAX_LENGTH && <span className="text-xs text-amber-300">Zadání je delší než {BRIEF_MAX_LENGTH} znaků ({brief.length}) – zkrať ho.</span>}
          </label>

          <ChipGroup label="Délka úvodu" options={LENGTH_OPTIONS} value={length} labels={LENGTH_LABEL} hints={LENGTH_HINT} onChange={setLength} />

          {isPlay && (
            <ChipGroup
              label={
                <span title="Co se ve scéně doopravdy děje – uvidí ho jen AI, do skryté paměti scény se zapíše při vložení textu">
                  Tajné pozadí scény
                </span>
              }
              options={SECRET_OPTIONS}
              value={secret}
              labels={SECRET_LABEL}
              hints={SECRET_HINT}
              onChange={setSecret}
            />
          )}

          {showHints && (
            <label className="flex flex-col gap-1">
              <span>
                <span className="font-semibold">Nápady pro tajné pozadí</span>
                <span className="block text-xs opacity-60">
                  Možnosti, ze kterých AI jednu vybere (nebo vymyslí lepší) – nebudeš vědět kterou. Každý nápad na nový řádek
                  (Enter), odrážky se doplní samy. Jen pro toto generování, do zadání scény se neuloží.
                </span>
              </span>
              <textarea
                value={secretHints}
                onChange={e => setSecretHints(e.target.value)}
                rows={3}
                placeholder={'vyšetřovatel je podplacený a případ zamete (spíš ano)\nvyšetřovatel opravdu vyšetřuje a nic netuší'}
                className={`${inputClass} resize-y`}
              />
              {secret === 'auto' && (
                <span className="flex flex-col text-xs">
                  <span className="opacity-60">ℹ️ „Nech na AI“ se chová podle toho, jestli je toto pole vyplněné:</span>
                  <span className={hasHints ? 'opacity-60' : 'font-semibold'}>
                    • prázdné → AI sama rozhodne, jestli tajné pozadí vytvoří (může, ale nemusí);
                  </span>
                  <span className={hasHints ? 'font-semibold' : 'opacity-60'}>
                    • vyplněné → tajné pozadí vznikne vždy; AI jen vybere z nápadů, nebo vymyslí lepší.
                  </span>
                </span>
              )}
              {hintsTooLong && (
                <span className="text-xs text-amber-300">
                  Nápady jsou delší než {SECRET_HINTS_MAX_LENGTH} znaků ({secretHints.length}) – zkrať je.
                </span>
              )}
            </label>
          )}

          <div className="flex flex-col gap-1.5">
            {prevScene && (
              <div className="flex flex-col gap-0.5">
                <label className={checkboxClass} title="AI dostane shrnutí předchozí scény a konec jejího textu – jen pro toto generování, do zadání scény se nic neuloží">
                  <input type="checkbox" checked={previous} onChange={e => setPrevious(e.target.checked)} />
                  Navázat na předchozí scénu „{prevScene.title}“
                </label>
                {previous && !prevScene.summary.trim() && (
                  <span className="ml-6 text-xs text-amber-300">⚠️ Předchozí scéna nemá shrnutí – AI dostane jen konec jejího textu. Shrnutí vytvoříš v dialogu té scény.</span>
                )}
                {previous && prevScene.summary.trim() && prevScene.summaryStale && (
                  <span className="ml-6 text-xs text-amber-300">⚠️ Shrnutí předchozí scény je zastaralé – scéna se od něj změnila.</span>
                )}
              </div>
            )}
            <label className={checkboxClass} title="Připíše na konec zadání blok stylu z nastavení modulu; generování pak scénu označí 🔞">
              <input type="checkbox" checked={adultStyle} onChange={e => toggleAdultStyle(e.target.checked)} />
              Styl pro 🔞 scény
            </label>
            <label className={checkboxClass}>
              <input type="checkbox" checked={imagePrompt} onChange={e => setImagePrompt(e.target.checked)} />
              Připravit prompt pro Midjourney
            </label>
          </div>

          {error && <div className="px-3 py-2 rounded-lg bg-red-900/70 border border-red-500 text-red-100">{error}</div>}

          {result && (
            <div className="flex flex-col gap-1">
              <span className="font-semibold">Úvod scény</span>
              <textarea
                value={result.text}
                onChange={e => setResult({ ...result, text: e.target.value })}
                readOnly={inserted}
                rows={10}
                className={`${inputClass} resize-y`}
              />
              <span className="text-xs opacity-60">{secretNote(result)}</span>
            </div>
          )}

          {result && (imagePrompt || image || imageError) && (
            <div className="flex flex-col gap-1">
              <span className="font-semibold">Prompt pro Midjourney</span>
              <textarea value={image?.prompt ?? ''} readOnly rows={4} placeholder={imageBusy ? 'Připravuji…' : ''} className={`${inputClass} resize-y`} />
              {imageError && <span className="text-xs text-red-300">{imageError}</span>}
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => void copy()} disabled={!image} className={buttonClass}>
                  {copied ? 'Zkopírováno ✓' : 'Kopírovat'}
                </button>
                <button
                  type="button"
                  onClick={() => void makeImagePrompt(result.runId, result.text)}
                  disabled={imageBusy || !result.text.trim()}
                  title="Připraví prompt znovu – z aktuálního (případně upraveného) textu úvodu"
                  className={buttonClass}
                >
                  {imageBusy ? 'Připravuji…' : image ? 'Znovu z textu' : 'Připravit'}
                </button>
                {image && <GenerationTraceButton runId={image.runId} />}
              </div>
            </div>
          )}

          <div className="flex items-center gap-2 justify-end">
            {result && <GenerationTraceButton runId={result.runId} />}
            <button type="button" onClick={close} className={buttonClass}>
              Zavřít
            </button>
            {result ? (
              <>
                <button type="button" onClick={() => void generate()} disabled={busy || tooLong || inserted} className={buttonClass}>
                  Znovu
                </button>
                <button type="button" onClick={() => void insert()} disabled={busy || !result.text.trim()} className={primaryButtonClass}>
                  {busy ? 'Pracuji…' : inserted ? 'Uložit tajné pozadí' : 'Vložit do scény'}
                </button>
              </>
            ) : (
              <button type="button" onClick={() => void generate()} disabled={busy || tooLong} className={primaryButtonClass}>
                {busy ? 'Generuji…' : 'Generovat'}
              </button>
            )}
          </div>
        </div>
      </div>
    </NestedDialog>
  )
}
