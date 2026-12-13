/** Typy a schémata modulu „Aktualizace grafu“ sdílené serverovou a klientskou částí */
import { z } from 'zod'
import type { GraphChange } from '@solo-rpg/shared'

export const MODULE_ID = 'graph-update'
export const GENERATOR_ID = 'update'
/** Generátor „Shrnout a uzavřít linku“ */
export const CLOSE_GENERATOR_ID = 'close'

// ---------- nastavení ----------

/** Co dělat, když AI chce založit entitu daného druhu: založit rovnou / nabídnout k potvrzení / nezakládat */
export const CreateModeSchema = z.enum(['auto', 'ask', 'never'])
export type CreateMode = z.infer<typeof CreateModeSchema>

/** Druhy entit, které AI smí zakládat (dějové linky zakládá jen hráč) */
export const CREATABLE_KINDS = ['character', 'location', 'other'] as const
export type CreatableKind = (typeof CREATABLE_KINDS)[number]

export const GraphUpdateSettingsSchema = z.object({
  /** Po uložení shrnutí scény ji rovnou zpracovat */
  autoOnSummary: z.boolean().default(true),
  create: z
    .object({
      character: CreateModeSchema.default('auto'),
      location: CreateModeSchema.default('auto'),
      other: CreateModeSchema.default('auto'),
    })
    .default({ character: 'auto', location: 'auto', other: 'auto' }),
  /** Orientační délka stavu entity ve slovech */
  stateWords: z.number().int().min(20).max(400).default(80),
  /** Orientační délka stavu dějové linky ve slovech */
  storylineStateWords: z.number().int().min(50).max(1000).default(250),
})
export type GraphUpdateSettings = z.infer<typeof GraphUpdateSettingsSchema>

export const DEFAULT_SETTINGS: GraphUpdateSettings = {
  autoOnSummary: true,
  create: { character: 'auto', location: 'auto', other: 'auto' },
  stateWords: 80,
  storylineStateWords: 250,
}

// ---------- odpověď AI ----------

const text = z.string().trim().min(1).max(20000)
const name = z.string().trim().min(1).max(100)
/** Id existující entity nebo `ref` entity založené v téže odpovědi */
const target = z.string().trim().min(1).max(100)

/** Jedna změna, kterou AI navrhla (tvar odpovědi popisuje `server/prompts/update.md`) */
export const UpdateChangeSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('createEntity'),
    ref: target,
    kind: z.enum(['character', 'location', 'other', 'storyline']),
    name,
    aliases: z.array(name).max(20).optional(),
    state: z.string().trim().max(20000).default(''),
    secret: z.string().trim().max(20000).optional(),
    parentRef: target.optional(),
  }),
  z.object({ op: z.literal('updateState'), id: target, state: text }),
  z.object({ op: z.literal('updateSecret'), id: target, secret: text }),
  z.object({ op: z.literal('addAlias'), id: target, alias: name }),
  z.object({ op: z.literal('link'), a: target, b: target, note: z.string().trim().max(2000) }),
  z.object({ op: z.literal('updateStoryline'), state: text, secret: z.string().trim().max(20000).optional() }),
  z.object({ op: z.literal('setLocation'), id: target.optional(), ref: target.optional() }),
])
export type UpdateChange = z.infer<typeof UpdateChangeSchema>

/** Položka odpovědi AI, která se neprovedla, a proč */
export const DroppedChangeSchema = z.object({
  op: z.string(),
  /** Krátký čitelný popis položky („vazba Hlídač – Marek“) */
  label: z.string(),
  reason: z.string(),
})
export type DroppedChange = z.infer<typeof DroppedChangeSchema>

/** Výstup běhu uložený v záznamu běhu: platné změny a zahozené položky */
export interface UpdateOutput {
  changes: UpdateChange[]
  dropped: DroppedChange[]
}

// ---------- data modulu ----------

/** Vazba navržené entity: druhý konec je existující entita (`otherId`) nebo jiný návrh téhož běhu (`otherProposalId`) */
export const ProposalLinkSchema = z.object({
  otherId: z.string().optional(),
  otherProposalId: z.string().optional(),
  note: z.string(),
})

/** Entita, kterou AI chtěla založit u druhu nastaveného na „zeptat se“ */
export const ProposalSchema = z.object({
  id: z.string(),
  kind: z.enum(CREATABLE_KINDS),
  name: z.string(),
  aliases: z.array(z.string()),
  state: z.string(),
  secret: z.string().optional(),
  /** Nadřazené místo – existující entita nebo jiný návrh */
  parentId: z.string().optional(),
  parentProposalId: z.string().optional(),
  links: z.array(ProposalLinkSchema),
  /** Má se stát místem scény */
  sceneLocation: z.boolean(),
  status: z.enum(['pending', 'accepted', 'rejected']),
  /** Id založené entity po přijetí */
  entityId: z.string().optional(),
})
export type Proposal = z.infer<typeof ProposalSchema>

/** Data u scény: s jakou linkou a z jakého textu byla zpracována, poslední běh, zahozené položky a návrhy */
export const SceneUpdateDataSchema = z.object({
  processedAt: z.number(),
  storylineId: z.string().nullable(),
  sourceHash: z.string(),
  lastRunId: z.string(),
  dropped: z.array(DroppedChangeSchema).default([]),
  proposals: z.array(ProposalSchema).default([]),
})
export type SceneUpdateData = z.infer<typeof SceneUpdateDataSchema>

/** Poslední chyba fronty kampaně (fronta sama žije jen v paměti serveru) */
export const JobDataSchema = z.object({
  lastError: z.object({ sceneId: z.string(), sceneTitle: z.string(), message: z.string(), at: z.number() }).nullable(),
})
export type JobData = z.infer<typeof JobDataSchema>

// ---------- API modulu ----------

/** GET /status */
export interface UpdateStatus {
  /** Právě zpracovávaná scéna */
  running: string | null
  /** Scény čekající ve frontě (v pořadí zpracování) */
  queued: string[]
  /** Nezpracované scény v pořadí děje (§4.2 zadání) */
  unprocessed: string[]
  /** Z nich scény bez dějové linky */
  unprocessedWithoutStoryline: number
  /** Z nich scény už jednou zapsané, které se od zápisu změnily (ostatní ještě neprošly) */
  unprocessedChanged: string[]
  /** Počet návrhů nových entit čekajících na potvrzení (ve všech scénách) */
  pendingProposals: number
  lastError: JobData['lastError']
}

/** GET /proposals – čekající návrhy po scénách v pořadí děje */
export interface ScenePendingProposals {
  sceneId: string
  proposals: Proposal[]
}

/** Stav zpracování jedné scény pro klienta */
export type SceneUpdateState = 'never' | 'processed' | 'changed' | 'empty' | 'offStory'

/** GET /scenes/:scene/result */
export interface UpdateResult {
  state: SceneUpdateState
  processedAt: number | null
  runId: string | null
  /** Provedené změny běhu (z historie grafu) */
  applied: GraphChange[]
  /** Změny, které jádro přeskočilo (ochrana před návratem děje, věta od hráče) */
  skipped: GraphChange[]
  /** Id provedených změn, které už hráč vrátil (hledá se mezi posledními 500 změnami kampaně) */
  reverted: number[]
  /** Položky odpovědi AI, které modul zahodil */
  dropped: DroppedChange[]
  proposals: Proposal[]
}

/** POST /scenes/:scene/proposals/:id/accept – hráč může název a stav před přijetím upravit */
export const AcceptProposalSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  state: z.string().trim().max(20000).optional(),
})
export type AcceptProposal = z.infer<typeof AcceptProposalSchema>

/** Odpověď AI při uzavření linky */
export const CloseOutputSchema = z.object({
  summary: z.string().trim().min(1),
  secret: z.string().trim().min(1).optional().catch(undefined),
  parentState: z.string().trim().min(1).optional().catch(undefined),
})
export type CloseOutput = z.infer<typeof CloseOutputSchema>

/** POST /storylines/:id/close */
export interface CloseResult {
  /** Běh AI (null = linka bez scén se jen uzavřela) */
  runId: string | null
  applied: GraphChange[]
  skipped: GraphChange[]
}
