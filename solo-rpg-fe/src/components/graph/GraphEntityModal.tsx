import { useEffect, useMemo, useRef, useState } from 'react'
import type { ModuleForm } from '@solo-rpg/module-sdk/client'
import type { GraphEntity, GraphEntityKind, GraphEntityUpdateInput, GraphSnapshot, SceneMeta } from '@solo-rpg/shared'
import * as api from '../../utils/api'
import { inputClass, selectAll } from '../../utils/forms'
import { ancestors, byName, descendantIds, GRAPH_KIND_META, GRAPH_TABS, linksOf, scenesOf } from '../../utils/graph'
import { isCtrlEnter, useUnsavedGuard } from '../../hooks/useUnsavedGuard'
import ImageDropField from '../ImageDropField'
import UnsavedChangesDialog from '../UnsavedChangesDialog'
import ModuleSlot from '../../moduleHost/ModuleSlot'
import GraphHistory from './GraphHistory'

interface GraphEntityModalProps {
  game: string
  graph: GraphSnapshot
  scenes: SceneMeta[]
  /** Upravovaná entita; null = založení nové druhu `createKind` */
  entity: GraphEntity | null
  createKind: GraphEntityKind
  /** Předvyplněná nadřazená linka / místo u nové entity */
  createParentId?: string | null
  imageUrl: (entity: GraphEntity) => string | null
  /** Linka aktuální scény (detail linky ji označí) */
  currentStorylineId: string | null
  /** Graf se změnil – znovu načíst (graf, místa, scény, postavy) */
  onChanged: () => Promise<void>
  /** Po založení nové entity (přepne dialog na její detail) */
  onCreated: (entityId: string) => void
  onOpenEntity: (entity: GraphEntity) => void
  onOpenScene: (scene: SceneMeta) => void
  /** Založit dílčí linku / podřízené místo s touto entitou jako rodičem */
  onCreateChild: (parent: GraphEntity) => void
  /** Jméno a portrét postavy se upravují ve stávajícím dialogu postavy */
  onEditCharacter: (characterId: string) => void
  moduleForm: { form: ModuleForm; submit(entityId: string): Promise<string[]> }
  onModuleErrors: (errors: string[]) => void
  onClose: () => void
}

const splitAliases = (text: string) => text.split(',').map(s => s.trim()).filter(Boolean)
const sectionHeading = 'text-xs uppercase tracking-wide opacity-70'
const chipClass = 'px-2 py-1 rounded-md border border-[var(--accent)]/40 bg-black/40 text-xs hover:border-[var(--accent)] transition-colors'
const smallButton = 'px-2 py-1 rounded-md border border-[var(--accent)]/40 text-xs hover:border-[var(--accent)] transition-colors disabled:opacity-50'

/** Detail entity grafu (jeden dialog pro všechny druhy): pole, tajemství, vazby, scény, historie, sloučení */
export default function GraphEntityModal(props: GraphEntityModalProps) {
  const { game, graph, scenes, entity, createKind, createParentId = null, imageUrl, currentStorylineId, onChanged, onCreated, moduleForm, onModuleErrors, onClose } = props
  const kind = entity?.kind ?? createKind
  const meta = GRAPH_KIND_META[kind]
  const isEdit = entity !== null
  const hasParent = kind === 'storyline' || kind === 'location'
  const byId = useMemo(() => new Map(graph.entities.map(e => [e.id, e])), [graph])
  const names = useMemo(() => new Map([...graph.entities.map(e => [e.id, e.name] as const), ...scenes.map(s => [s.id, s.title] as const)]), [graph, scenes])

  const [tab, setTab] = useState<'detail' | 'history'>('detail')
  const [name, setName] = useState(entity?.name ?? '')
  const [aliases, setAliases] = useState(entity?.aliases.join(', ') ?? '')
  const [state, setState] = useState(entity?.state ?? '')
  const [notes, setNotes] = useState(entity?.notes ?? '')
  const [parentId, setParentId] = useState<string | null>(entity ? entity.parentId ?? null : createParentId)
  /** null = tajemství není odkryté (a nemění se) */
  const [secret, setSecret] = useState<string | null>(entity ? null : '')
  const [originalSecret, setOriginalSecret] = useState('')
  const [image, setImage] = useState<string | null>(entity ? imageUrl(entity) : null)
  const [imageChanged, setImageChanged] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [existingId, setExistingId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  /** Rozepsaná nová vazba (tlačítko Přidat ji založí hned, jinak se založí při uložení) */
  const [linkDraft, setLinkDraft] = useState<LinkDraft>(EMPTY_LINK_DRAFT)
  const nameRef = useRef<HTMLInputElement | null>(null)

  // Entita se změnila zvenku (modul, jiné okno): pole, která hráč neupravil, převezmou novou hodnotu – Uložit by
  // jinak cizí změnu přepsalo starou hodnotou z formuláře
  const [base, setBase] = useState(entity)
  if (entity && base && entity.updatedAt !== base.updatedAt) {
    if (name === base.name) setName(entity.name)
    if (aliases === base.aliases.join(', ')) setAliases(entity.aliases.join(', '))
    if (state === base.state) setState(entity.state)
    if (notes === base.notes) setNotes(entity.notes)
    if (parentId === (base.parentId ?? null)) setParentId(entity.parentId ?? null)
    setBase(entity)
  }

  const dirty =
    name !== (entity?.name ?? '') || splitAliases(aliases).join('\u0000') !== (entity?.aliases ?? []).join('\u0000') ||
    state !== (entity?.state ?? '') || notes !== (entity?.notes ?? '') || (secret !== null && secret !== originalSecret) ||
    parentId !== (entity ? entity.parentId ?? null : createParentId) || imageChanged || linkDraft.targetId !== ''
  const guard = useUnsavedGuard({ dirty, blocked: busy, onClose, onSave: done => void handleSave(undefined, done) })
  const { requestClose, requestLeave } = guard
  // Odchod z detailu jinam formulář zahodí stejně jako zavření
  const onOpenEntity = (target: GraphEntity) => requestLeave(() => props.onOpenEntity(target))
  const onOpenScene = (scene: SceneMeta) => requestLeave(() => props.onOpenScene(scene))
  const onCreateChild = (parent: GraphEntity) => requestLeave(() => props.onCreateChild(parent))
  const onEditCharacter = (characterId: string) => requestLeave(() => props.onEditCharacter(characterId))

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') requestClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [requestClose])

  const parentCandidates = useMemo(() => {
    if (!hasParent) return []
    const excluded = entity ? descendantIds(entity, graph.entities) : new Set<string>()
    return graph.entities.filter(e => e.kind === kind && !excluded.has(e.id)).sort(byName)
  }, [graph, kind, entity, hasParent])
  const path = useMemo(() => {
    const parent = parentId ? byId.get(parentId) : undefined
    return parent ? [...ancestors(parent, byId), parent] : []
  }, [parentId, byId])
  const children = useMemo(() => (entity && hasParent ? graph.entities.filter(e => e.parentId === entity.id).sort(byName) : []), [graph, entity, hasParent])
  const links = useMemo(() => (entity ? linksOf(graph, entity.id) : []), [graph, entity])
  const entityScenes = useMemo(() => (entity ? scenesOf(entity, scenes) : []), [entity, scenes])

  /** Akce, která hned mění graf (vazby, uzavření linky…) */
  const act = async (fn: () => Promise<unknown>) => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await fn()
      await onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Akce selhala.')
    } finally {
      setBusy(false)
    }
  }

  const revealSecret = async () => {
    if (!entity) return
    try {
      const text = await api.getGraphSecret(game, entity.id)
      setSecret(text)
      setOriginalSecret(text)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tajemství se nepodařilo načíst.')
    }
  }

  const storeImage = async (entityName: string): Promise<string | null | undefined> => {
    if (!imageChanged || kind === 'character') return undefined
    if (!image) return null
    return api.storeImage(game, kind === 'location' ? 'location' : 'illustration', image, entityName)
  }

  /** `done` = kam po uložení (z potvrzení neuložených změn); jinak se dialog zavře / přepne na založenou entitu */
  const handleSave = async (e?: React.FormEvent, done?: () => void) => {
    e?.preventDefault()
    if (busy) return
    const trimmed = name.trim()
    if (!trimmed) {
      setError('Vyplň jméno.')
      nameRef.current?.focus()
      return
    }
    setBusy(true)
    setError(null)
    setExistingId(null)
    try {
      let id: string
      if (!entity) {
        const result = await api.createGraphEntity(game, {
          kind,
          name: trimmed,
          aliases: splitAliases(aliases),
          state,
          notes,
          ...(secret ? { secret } : {}),
          ...(hasParent ? { parentId } : {}),
        })
        id = result.entityId!
        const ref = await storeImage(trimmed)
        if (ref) await api.updateGraphEntity(game, id, { image: ref })
      } else {
        id = entity.id
        const update: GraphEntityUpdateInput = {}
        if (kind !== 'character' && trimmed !== entity.name) update.name = trimmed
        if (splitAliases(aliases).join('\u0000') !== entity.aliases.join('\u0000')) update.aliases = splitAliases(aliases)
        if (state !== entity.state) update.state = state
        if (notes !== entity.notes) update.notes = notes
        if (secret !== null && secret !== originalSecret) update.secret = secret
        if (hasParent && parentId !== (entity.parentId ?? null)) update.parentId = parentId
        const ref = await storeImage(trimmed)
        if (ref !== undefined) update.image = ref
        if (Object.keys(update).length) await api.updateGraphEntity(game, id, update)
        if (linkDraft.targetId) {
          await api.setGraphLink(game, id, linkDraft.targetId, linkDraft.note.trim())
          setLinkDraft(EMPTY_LINK_DRAFT)
        }
      }
      const moduleErrors = await moduleForm.submit(id)
      if (moduleErrors.length) onModuleErrors(moduleErrors)
      await onChanged()
      if (done) done()
      else if (entity) onClose()
      else onCreated(id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Uložení selhalo.')
      if (err instanceof api.ApiError && err.existingId) setExistingId(err.existingId)
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async () => {
    if (!entity) return
    const extra = entity.kind === 'storyline' ? ' Scény linky zůstanou, jen nebudou patřit do žádné linky.' : ''
    if (!window.confirm(`Opravdu smazat „${entity.name}“ i s jejími vazbami?${extra} Smazání jde vrátit v historii.`)) return
    setBusy(true)
    try {
      await api.deleteGraphEntity(game, entity.id)
      await onChanged()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Smazání selhalo.')
      setBusy(false)
    }
  }

  const existing = existingId ? byId.get(existingId) : undefined

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" {...guard.backdropProps}>
      <form
        {...guard.formProps}
        onSubmit={handleSave}
        onKeyDown={(e) => { if (isCtrlEnter(e)) void handleSave() }}
        className="bg-[#111] border-2 border-[var(--accent)]/60 rounded-xl p-6 w-[820px] max-w-full max-h-full outline-none overflow-y-auto flex flex-col gap-4 text-left text-[var(--text)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <h2 className="text-xl font-bold text-[var(--accent)] truncate">
              {meta.icon} {isEdit ? entity.name : meta.newLabel}
            </h2>
            {path.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 text-xs opacity-80 mt-1">
                {path.map(p => (
                  <span key={p.id} className="flex items-center gap-1">
                    <button type="button" onClick={() => onOpenEntity(p)} className="hover:text-[var(--accent)] hover:underline">{p.name}</button>
                    <span className="opacity-50">→</span>
                  </span>
                ))}
                <span className="font-semibold text-[var(--accent)]">{name.trim() || '…'}</span>
              </div>
            )}
          </div>
          {isEdit && (
            <div className="flex gap-1 flex-shrink-0">
              {(['detail', 'history'] as const).map(t => (
                <button key={t} type="button" onClick={() => setTab(t)} className={`px-3 py-1 rounded-md text-sm border ${tab === t ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]' : 'border-[var(--accent)]/30 opacity-70 hover:opacity-100'}`}>
                  {t === 'detail' ? 'Detail' : 'Historie'}
                </button>
              ))}
            </div>
          )}
        </div>

        {tab === 'history' && entity ? (
          <GraphHistory game={game} query={{ entityId: entity.id }} names={names} scenes={scenes} onChanged={onChanged} />
        ) : (
          <>
            {/* Dějová linka: stav linky a aktuální linka */}
            {entity?.kind === 'storyline' && (
              <div className="flex flex-wrap items-center gap-2 -mt-1">
                <span className={`text-xs px-2 py-0.5 rounded-full border ${entity.status === 'closed' ? 'border-white/30 opacity-70' : 'border-emerald-500/60 text-emerald-300'}`}>
                  {entity.status === 'closed' ? 'Uzavřená' : 'Rozehraná'}
                </span>
                <button type="button" disabled={busy} onClick={() => {
                  const open = entity.status !== 'closed' ? children.filter(c => c.status !== 'closed') : []
                  if (open.length && !window.confirm(`Linka má ${open.length} rozehraných dílčích linek (${open.map(c => `„${c.name}“`).join(', ')}). Ty zůstanou otevřené. Uzavřít?`)) return
                  void act(async () => {
                    await api.updateGraphEntity(game, entity.id, { status: entity.status !== 'closed' ? 'closed' : 'active' })
                  })
                }} className={smallButton}>
                  {entity.status === 'closed' ? 'Znovu otevřít' : 'Uzavřít linku'}
                </button>
                {entity.id === currentStorylineId && <span className="text-xs text-[var(--accent)]">★ Linka aktuální scény</span>}
              </div>
            )}

            <div className="flex gap-4 flex-col sm:flex-row">
              <div className="flex-1 flex flex-col gap-3">
                <label className="flex flex-col gap-1 text-left text-sm">
                  {kind === 'storyline' ? 'Název' : 'Jméno'}
                  {kind === 'character' && isEdit ? (
                    <div className="flex items-center gap-2">
                      <input type="text" value={name} readOnly className={`${inputClass} flex-1 min-w-0 opacity-80`} />
                      <button type="button" onClick={() => onEditCharacter(entity.id)} className={`${smallButton} whitespace-nowrap`}>Jméno a portrét…</button>
                    </div>
                  ) : (
                    <input ref={nameRef} type="text" autoFocus={!isEdit} value={name} onFocus={selectAll} onChange={(e) => setName(e.target.value)} className={inputClass} />
                  )}
                </label>
                {existing && (
                  <button type="button" onClick={() => onOpenEntity(existing)} className={`${smallButton} self-start`}>Otevřít existující „{existing.name}“</button>
                )}
                <label className="flex flex-col gap-1 text-left text-sm">
                  Další jména <span className="opacity-60">(oddělená čárkou – přezdívky, „hlídač“; podle nich se entita hledá)</span>
                  <input type="text" value={aliases} onChange={(e) => setAliases(e.target.value)} className={inputClass} />
                </label>
                {hasParent && (
                  <label className="flex flex-col gap-1 text-left text-sm">
                    {kind === 'storyline' ? 'Nadřazená linka' : 'Leží v'} <span className="opacity-60">{kind === 'storyline' ? '(případ, na který navazuje – AI z něj zná poslední scény; prázdné = samostatný příběh)' : '(prázdné = nejvyšší úroveň)'}</span>
                    <select value={parentId ?? ''} onChange={(e) => setParentId(e.target.value || null)} className={inputClass}>
                      <option value="">— žádná —</option>
                      {parentCandidates.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  </label>
                )}
              </div>
              {kind === 'character' ? (
                image && <img src={image} alt="" className="sm:w-40 w-32 rounded-lg border border-[var(--accent)]/30 object-cover self-start" />
              ) : (
                <ImageDropField label="Obrázek" value={image} onChange={(next) => { setImage(next); setImageChanged(true) }} className="sm:w-44" />
              )}
            </div>

            <label className="flex flex-col gap-1 text-left text-sm">
              Stav <span className="opacity-60">{kind === 'storyline' ? '(kde děj linky je – čte ho AI)' : '(jak na tom entita teď je – čte ho AI)'}</span>
              <textarea rows={4} value={state} onChange={(e) => setState(e.target.value)} className={`${inputClass} text-sm resize-y whitespace-pre-wrap`} />
            </label>
            <label className="flex flex-col gap-1 text-left text-sm">
              Poznámky <span className="opacity-60">(tvoje; AI je čte, ale nepřepisuje)</span>
              <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} className={`${inputClass} text-sm resize-y whitespace-pre-wrap`} />
            </label>
            <div className="flex flex-col gap-1 text-left text-sm">
              <span>Tajemství <span className="opacity-60">(co ví jen vypravěč)</span></span>
              {secret === null ? (
                <button type="button" onClick={() => void revealSecret()} className={`${smallButton} self-start`}>
                  {entity?.hasSecret ? '🔒 Odkrýt' : '＋ Přidat tajemství'}
                </button>
              ) : (
                <textarea rows={3} value={secret} onChange={(e) => setSecret(e.target.value)} className={`${inputClass} text-sm resize-y whitespace-pre-wrap`} />
              )}
            </div>

            {entity && (
              <LinksSection
                entity={entity}
                graph={graph}
                links={links}
                busy={busy}
                draft={linkDraft}
                onDraftChange={setLinkDraft}
                onOpen={onOpenEntity}
                onSet={(otherId, note) => act(() => api.setGraphLink(game, entity.id, otherId, note))}
                onRemove={(otherId) => act(() => api.removeGraphLink(game, entity.id, otherId))}
              />
            )}

            {entity && (children.length > 0 || hasParent) && (
              <div className="flex flex-col gap-1.5">
                <span className={sectionHeading}>{kind === 'storyline' ? 'Dílčí linky' : 'Podřízená místa'}</span>
                <div className="flex flex-wrap gap-1.5">
                  {children.map(c => (
                    <button key={c.id} type="button" onClick={() => onOpenEntity(c)} className={`${chipClass} ${c.status === 'closed' ? 'opacity-60' : ''}`}>{meta.icon} {c.name}</button>
                  ))}
                  <button type="button" onClick={() => onCreateChild(entity)} className="px-2 py-1 rounded-md border border-dashed border-[var(--accent)]/70 text-xs text-[var(--accent)] hover:border-solid">
                    ＋ {kind === 'storyline' ? 'Dílčí linka' : 'Podřízené místo'}
                  </button>
                </div>
              </div>
            )}

            {entity && entity.kind !== 'other' && (
              <div className="flex flex-col gap-1.5">
                <span className={sectionHeading}>Scény ({entityScenes.length})</span>
                {entityScenes.length === 0 ? (
                  <span className="text-xs opacity-60">{entity.kind === 'storyline' ? 'Linka zatím nemá scény – přiřadíš ji v úpravě scény.' : 'Zatím v žádné scéně.'}</span>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {entityScenes.map(s => (
                      <button key={s.id} type="button" onClick={() => onOpenScene(s)} className={chipClass}>🎬 {String(s.order).padStart(2, '0')} · {s.title}</button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <ModuleSlot name="entity.form" kind={kind} entityId={entity?.id ?? null} form={moduleForm.form} />
          </>
        )}

        {error && <div className="px-3 py-2 rounded-lg bg-red-900/70 border border-red-500 text-sm text-red-100">{error}</div>}

        <div className="flex gap-3 items-center flex-wrap">
          {entity && (
            <>
              <button type="button" onClick={() => void handleDelete()} disabled={busy} className="px-4 py-2 rounded-lg border border-red-500/60 text-red-300 hover:border-red-400 hover:text-red-200 transition-colors disabled:opacity-50">
                Smazat
              </button>
              <MergeButton entity={entity} graph={graph} busy={busy} onMerge={(removeId) => act(() => api.mergeGraphEntities(game, entity.id, removeId))} />
            </>
          )}
          <div className="ml-auto flex gap-3 items-center">
            {tab === 'detail' && <span className="text-xs opacity-60">Ctrl+Enter uloží</span>}
            <button type="button" onClick={requestClose} className="px-4 py-2 rounded-lg border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors">
              {tab === 'history' ? 'Zavřít' : 'Zrušit'}
            </button>
            {tab === 'detail' && (
              <button type="submit" disabled={busy} className="px-4 py-2 rounded-lg bg-[var(--accent)] text-white font-semibold hover:opacity-80 transition-opacity disabled:opacity-50">
                {busy ? 'Ukládám…' : isEdit ? 'Uložit' : 'Vytvořit'}
              </button>
            )}
          </div>
        </div>
      </form>
      <UnsavedChangesDialog guard={guard} title={isEdit ? `„${entity.name}“ má neuložené změny` : 'Entita ještě není založená'} saveLabel={isEdit ? 'Uložit' : 'Vytvořit'} />
    </div>
  )
}

interface LinkDraft { targetId: string; note: string }
const EMPTY_LINK_DRAFT: LinkDraft = { targetId: '', note: '' }

/** Vazby s větami: úprava věty (uloží se při opuštění pole), odebrání, přidání nové */
function LinksSection({ entity, graph, links, busy, draft, onDraftChange, onOpen, onSet, onRemove }: {
  entity: GraphEntity
  graph: GraphSnapshot
  links: ReturnType<typeof linksOf>
  busy: boolean
  draft: LinkDraft
  onDraftChange: (draft: LinkDraft) => void
  onOpen: (entity: GraphEntity) => void
  onSet: (otherId: string, note: string) => Promise<void>
  onRemove: (otherId: string) => Promise<void>
}) {
  const { targetId, note } = draft
  const linked = new Set(links.map(l => l.other.id))
  const candidates = graph.entities.filter(e => e.id !== entity.id && !linked.has(e.id))

  return (
    <div className="flex flex-col gap-1.5">
      <span className={sectionHeading}>Vazby ({links.length})</span>
      {links.length > 0 && (
        <ul className="flex flex-col gap-1">
          {links.map(({ link, other }) => (
            <li key={link.id} className="flex items-center gap-2">
              <button type="button" onClick={() => onOpen(other)} className={`${chipClass} flex-shrink-0 max-w-[14rem] truncate`} title={GRAPH_KIND_META[other.kind].label}>
                {GRAPH_KIND_META[other.kind].icon} {other.name}
              </button>
              <input
                type="text"
                defaultValue={link.note}
                key={`${link.id}:${link.note}`}
                placeholder="věta o vztahu (může zůstat prázdná)"
                onBlur={(e) => { if (e.target.value.trim() !== link.note) void onSet(other.id, e.target.value.trim()) }}
                onKeyDown={(e) => {
                  // Esc: věta se ukládá opuštěním pole, zavření dialogu by ji jinak zahodilo
                  if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() } else if (e.key === 'Escape') e.currentTarget.blur()
                }}
                className={`${inputClass} py-1 text-sm flex-1`}
              />
              {link.by === 'ai' && <span className="text-xs opacity-60" title="Větu napsala AI">🤖</span>}
              <button type="button" disabled={busy} onClick={() => { if (window.confirm(`Odebrat vazbu s „${other.name}“?`)) void onRemove(other.id) }} title="Odebrat vazbu" className="w-7 h-7 rounded-md border border-[var(--accent)]/30 hover:border-red-400 text-xs flex-shrink-0">✕</button>
            </li>
          ))}
        </ul>
      )}
      {candidates.length > 0 && (
        <div className="flex items-center gap-2">
          <select value={targetId} onChange={(e) => onDraftChange({ targetId: e.target.value, note })} className={`${inputClass} py-1 text-sm max-w-[16rem]`}>
            <option value="">＋ Přidat vazbu s…</option>
            {GRAPH_TABS.map(k => {
              const ofKind = candidates.filter(e => e.kind === k).sort(byName)
              return ofKind.length ? (
                <optgroup key={k} label={GRAPH_KIND_META[k].plural}>
                  {ofKind.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
                </optgroup>
              ) : null
            })}
          </select>
          {targetId && (
            <>
              <input type="text" value={note} onChange={(e) => onDraftChange({ targetId, note: e.target.value })} placeholder="věta o vztahu" className={`${inputClass} py-1 text-sm flex-1`} />
              <button type="button" disabled={busy} onClick={() => void onSet(targetId, note.trim()).then(() => onDraftChange(EMPTY_LINK_DRAFT))} className={smallButton}>Přidat</button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

/** „Sloučit s…“: vybraná entita stejného druhu zanikne, tato převezme její vazby, další jména a scény */
function MergeButton({ entity, graph, busy, onMerge }: { entity: GraphEntity; graph: GraphSnapshot; busy: boolean; onMerge: (removeId: string) => Promise<void> }) {
  const candidates = graph.entities.filter(e => e.kind === entity.kind && e.id !== entity.id).sort(byName)
  if (candidates.length === 0) return null
  return (
    <select
      value=""
      disabled={busy}
      onChange={(e) => {
        const other = candidates.find(c => c.id === e.target.value)
        if (other && window.confirm(`Sloučit „${other.name}“ do „${entity.name}“? „${other.name}“ zanikne, „${entity.name}“ převezme její vazby, jména a scény. Sloučení nejde vrátit.`)) void onMerge(other.id)
      }}
      className={`${inputClass} py-2 text-sm w-auto`}
      title="Ruční oprava duplicity"
    >
      <option value="">Sloučit s…</option>
      {candidates.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select>
  )
}
