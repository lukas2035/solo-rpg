import { useRef, useState } from 'react'
import { DEFAULT_PROSE_BACKGROUND, type Character } from '@solo-rpg/shared'
import type { ModuleForm } from '@solo-rpg/module-sdk/client'
import ModuleSlot from '../moduleHost/ModuleSlot'
import ProseBackgroundModal, { type ProseBackgroundDraft } from './ProseBackgroundModal'
import { assetUrl, useAssetVersion } from '../utils/api'
import { isCtrlEnter, useChangedSinceOpen, useUnsavedGuard } from '../hooks/useUnsavedGuard'
import UnsavedChangesDialog from './UnsavedChangesDialog'
import { useEscapeKey } from '../utils/escapeKey'
import { inputClass, selectAll } from '../utils/forms'

/** Hodnoty formuláře; `image` = undefined → portrét beze změny, null → odstranit, string → nový (odkaz z knihovny, data:/http URL) */
export interface CharacterFormValues {
  firstName: string
  lastName: string
  nickname: string
  notes: string
  image: string | null | undefined
  /** Odkaz na character sheet (http/https); null = žádný */
  link: string | null
  /** Postava hráče (`Character.player`) */
  player: boolean
}

/** Doplní chybějící protokol a ověří, že jde o http(s) adresu; prázdný vstup → null, neplatný → undefined */
function normalizeLink(raw: string): string | null | undefined {
  const value = raw.trim()
  if (!value) return null
  const withProtocol = /^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`
  try {
    const url = new URL(withProtocol)
    return (url.protocol === 'http:' || url.protocol === 'https:') && !/\s/.test(withProtocol) ? withProtocol : undefined
  } catch {
    return undefined
  }
}

interface CharacterModalProps {
  /** Hra – pro knihovnu obrázků kampaně (výběr portrétu) */
  game: string
  /** Knihovna obrázků změnila odkazy (nahrazení / smazání) – rodič znovu načte postavy a scény */
  onLibraryChanged?: () => void | Promise<void>
  /** Upravovaná postava; null = vytvoření nové */
  character: Character | null
  /** Aktuální portrét jako URL použitelná v <img> */
  image: string | null
  /** Uloží postavu; při chybě (např. duplicitní jméno) vyhodí výjimku s hláškou pro uživatele */
  onSubmit: (values: CharacterFormValues) => Promise<void>
  onDelete?: () => Promise<void>
  onClose: () => void
  /**
   * Sekce modulů (slot `entity.form`), uloží se po uložení postavy; `entityId` je null u postavy, která ještě nemá
   * soubor. Bez něj se slot nevykreslí (rychlé založení postavy z výběru).
   */
  moduleSlot?: { form: ModuleForm; entityId: string | null }
}

/** Dialog pro vytvoření a úpravu postavy (jméno, příjmení, nickname, portrét, markdown poznámky) */
export default function CharacterModal({ game, onLibraryChanged, character, image, onSubmit, onDelete, onClose, moduleSlot }: CharacterModalProps) {
  const isEdit = character !== null
  const [firstName, setFirstName] = useState(character?.firstName ?? '')
  const [lastName, setLastName] = useState(character?.lastName ?? '')
  const [nickname, setNickname] = useState(character?.nickname ?? '')
  // Nickname sleduje křestní jméno, dokud ho uživatel ručně nepřepíše
  const [nicknameAuto, setNicknameAuto] = useState(!character || character.nickname === character.firstName)
  const [link, setLink] = useState(character?.link ?? '')
  const linkRef = useRef<HTMLInputElement | null>(null)
  const [player, setPlayer] = useState(character?.player ?? false)
  const [notes, setNotes] = useState(character?.notes ?? '')
  // Nový portrét platí až po změně (`imageChanged`); do té doby se ukazuje aktuální portrét z props.
  // `editImage` = odkaz z knihovny (`assets/…`), http(s) URL, nebo data: URL nového souboru; null = bez portrétu
  const [editImage, setEditImage] = useState<string | null>(null)
  const [imageChanged, setImageChanged] = useState(false)
  const [portraitOpen, setPortraitOpen] = useState(false)
  const assetVersion = useAssetVersion()
  const imagePreview = !imageChanged ? image : editImage && !/^(https?:|data:|blob:)/i.test(editImage) ? assetUrl(game, editImage, assetVersion) : editImage
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const firstNameRef = useRef<HTMLInputElement | null>(null)

  const dirty = useChangedSinceOpen([firstName, lastName, nickname, link, player, notes, imageChanged])
  const guard = useUnsavedGuard({ dirty, blocked: saving, onClose, onSave: () => void handleSubmit() })
  // Společný zásobník Esc: dialog se otevírá i nad jiným dialogem a výběr portrétu zase nad ním
  useEscapeKey(guard.requestClose)

  const handleFirstNameChange = (value: string) => {
    setFirstName(value)
    if (nicknameAuto) setNickname(value)
  }

  const handleNicknameChange = (value: string) => {
    setNickname(value)
    setNicknameAuto(value === '' || value === firstName)
  }

  const handleImageChange = (next: string | null) => {
    setEditImage(next)
    setImageChanged(true)
  }

  /** Výběr z dialogu obrázku: portrét se jen připraví, uloží se (a nový soubor nahraje do knihovny) až s postavou */
  const applyPortrait = async (draft: ProseBackgroundDraft) => {
    if (draft.image === (imageChanged ? editImage : (character?.image ?? null))) return
    if (!(draft.image instanceof File)) { handleImageChange(draft.image); return }
    const file = draft.image
    handleImageChange(await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as string)
      reader.onerror = () => reject(new Error('Obrázek se nepodařilo načíst.'))
      reader.readAsDataURL(file)
    }))
  }

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (saving) return
    const first = firstName.trim()
    const nick = nickname.trim() || first
    if (!first) {
      setError('Vyplň jméno postavy.')
      firstNameRef.current?.focus()
      return
    }
    const normalizedLink = normalizeLink(link)
    if (normalizedLink === undefined) {
      setError('Odkaz musí být platná webová adresa (http:// nebo https://).')
      linkRef.current?.focus()
      return
    }
    setSaving(true)
    setError(null)
    try {
      await onSubmit({
        firstName: first,
        lastName: lastName.trim(),
        nickname: nick,
        notes,
        image: imageChanged ? editImage : undefined,
        link: normalizedLink,
        player,
      })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Uložení postavy selhalo.')
      firstNameRef.current?.focus()
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!onDelete || !character) return
    if (!window.confirm(`Opravdu chceš smazat postavu „${character.name}“ včetně jejího souboru ve vaultu?`)) return
    setSaving(true)
    try {
      await onDelete()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Smazání postavy selhalo.')
    } finally {
      setSaving(false)
    }
  }

  const submitOnEnter = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.ctrlKey) {
      e.preventDefault()
      void handleSubmit()
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" {...guard.backdropProps}>
      <form
        {...guard.formProps}
        onSubmit={handleSubmit}
        onKeyDown={(e) => { if (isCtrlEnter(e)) void handleSubmit() }}
        className="bg-[#111] border-2 border-[var(--accent)]/60 rounded-xl p-6 w-[720px] max-w-full max-h-full outline-none overflow-y-auto flex flex-col gap-4"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-xl font-bold text-[var(--accent)]">{isEdit ? 'Upravit postavu' : 'Nová postava'}</h2>

        <div className="flex gap-4 flex-col sm:flex-row">
          <div className="flex-1 flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-left text-sm text-[var(--text)]">
              Jméno
              <input
                ref={firstNameRef}
                type="text"
                autoFocus
                value={firstName}
                onFocus={selectAll}
                onChange={(e) => handleFirstNameChange(e.target.value)}
                onKeyDown={submitOnEnter}
                className={inputClass}
              />
            </label>
            <label className="flex flex-col gap-1 text-left text-sm text-[var(--text)]">
              Příjmení
              <input
                type="text"
                value={lastName}
                onFocus={selectAll}
                onChange={(e) => setLastName(e.target.value)}
                onKeyDown={submitOnEnter}
                className={inputClass}
              />
            </label>
            <label className="flex flex-col gap-1 text-left text-sm text-[var(--text)]">
              Nickname <span className="opacity-60">(zobrazuje se u replik)</span>
              <input
                type="text"
                value={nickname}
                onFocus={selectAll}
                onChange={(e) => handleNicknameChange(e.target.value)}
                onKeyDown={submitOnEnter}
                className={inputClass}
              />
            </label>
            <label className="flex flex-col gap-1 text-left text-sm text-[var(--text)]">
              Odkaz <span className="opacity-60">(character sheet – D&amp;D Beyond, Ghouls…)</span>
              <input
                ref={linkRef}
                type="text"
                inputMode="url"
                value={link}
                onFocus={selectAll}
                onChange={(e) => setLink(e.target.value)}
                onKeyDown={submitOnEnter}
                placeholder="https://…"
                className={inputClass}
              />
            </label>
            <label
              title="Protagonista, za kterého hraješ. AI ho nepřipojuje k dějovým linkám (byl by u všech). Nezávisí na 🤖 ve scéně – to říká jen, kdo píše repliky."
              className="flex items-center gap-2 text-left text-sm text-[var(--text)] cursor-pointer select-none"
            >
              <input type="checkbox" checked={player} onChange={(e) => setPlayer(e.target.checked)} className="w-4 h-4 accent-[var(--accent)] cursor-pointer" />
              🎮 Postava hráče <span className="opacity-60">(protagonista, za kterého hraješ)</span>
            </label>
          </div>

          <div className="flex flex-col gap-1 sm:w-56 text-left text-sm text-[var(--text)]">
            <span>Portrét</span>
            {/* Klik = výběr obrázku (soubor, URL, schránka, knihovna obrázků kampaně); soubor jde i přetáhnout */}
            <button
              type="button"
              onClick={() => setPortraitOpen(true)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                const file = e.dataTransfer.files[0]
                if (file && file.type.startsWith('image/')) void applyPortrait({ ...DEFAULT_PROSE_BACKGROUND, image: file })
              }}
              title="Vybrat portrét: ze souboru, z URL, ze schránky nebo z knihovny obrázků kampaně"
              className="relative flex-1 min-h-40 flex items-center justify-center rounded-lg border-2 border-dashed border-[var(--accent)]/40 hover:border-[var(--accent)] p-3 cursor-pointer transition-colors"
            >
              {imagePreview ? (
                <img src={imagePreview} alt="Portrét" className="max-h-48 max-w-full rounded-md object-contain" draggable={false} />
              ) : (
                <span className="flex flex-col items-center gap-1 opacity-60">
                  <span className="text-3xl">+</span>
                  <span className="text-xs">Vybrat portrét</span>
                </span>
              )}
            </button>
            <div className="flex gap-3 text-xs">
              <button type="button" onClick={() => setPortraitOpen(true)} className="text-[var(--accent)] hover:underline">
                {imagePreview ? 'Změnit portrét' : 'Vybrat portrét'}
              </button>
              {imagePreview && (
                <button type="button" onClick={() => handleImageChange(null)} className="text-[var(--accent)] hover:underline">
                  Odebrat portrét
                </button>
              )}
            </div>
          </div>
        </div>

        <label className="flex flex-col gap-1 text-left text-sm text-[var(--text)]">
          Poznámky <span className="opacity-60">(markdown, tělo souboru postavy v Obsidianu)</span>
          <textarea
            rows={8}
            value={notes}
            onFocus={selectAll}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Popis, vzhled, motivace, vztahy…"
            className={`${inputClass} font-mono text-sm resize-y whitespace-pre-wrap`}
          />
        </label>

        {moduleSlot && <ModuleSlot name="entity.form" kind="character" entityId={moduleSlot.entityId} form={moduleSlot.form} />}

        {error && (
          <div className="px-3 py-2 rounded-lg bg-red-900/70 border border-red-500 text-sm text-red-100">{error}</div>
        )}

        <div className="flex gap-3 items-center">
          {isEdit && onDelete && (
            <button
              type="button"
              onClick={handleDelete}
              disabled={saving}
              className="px-4 py-2 rounded-lg border border-red-500/60 text-red-300 hover:border-red-400 hover:text-red-200 transition-colors disabled:opacity-50"
            >
              Smazat
            </button>
          )}
          <div className="ml-auto flex gap-3 items-center">
            <span className="text-xs text-[var(--text)] opacity-60">Ctrl+Enter uloží</span>
            <button
              type="button"
              onClick={guard.requestClose}
              className="px-4 py-2 rounded-lg border border-[var(--accent)]/40 text-[var(--text)] hover:border-[var(--accent)] transition-colors"
            >
              Zrušit
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[var(--accent)] text-white font-semibold hover:opacity-80 transition-opacity disabled:opacity-50"
            >
              {saving ? 'Ukládám…' : isEdit ? 'Uložit' : 'Vytvořit'}
            </button>
          </div>
        </div>
      </form>

      <UnsavedChangesDialog guard={guard} title={isEdit ? 'Postava má neuložené změny' : 'Postava ještě není vytvořená'} saveLabel={isEdit ? 'Uložit' : 'Vytvořit'} />
      {portraitOpen && (
        <div onClick={(e) => e.stopPropagation()}>
          <ProseBackgroundModal
            variant="play"
            title="🖼 Portrét postavy"
            description="Obrázek postavy – ze souboru, z URL, ze schránky, nebo z knihovny obrázků kampaně. Nový obrázek se po uložení postavy přidá do knihovny."
            saveLabel="Použít portrét"
            game={game}
            value={{ ...DEFAULT_PROSE_BACKGROUND, image: imageChanged ? editImage : (character?.image ?? null) }}
            onSave={applyPortrait}
            onLibraryChanged={onLibraryChanged}
            onClose={() => setPortraitOpen(false)}
          />
        </div>
      )}
    </div>
  )
}
