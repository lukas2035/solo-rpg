/** Typy modulu „Tah vypravěče“ sdílené serverovou a klientskou částí */
import { z } from 'zod'

export const MODULE_ID = 'narrator-turn'
/** Generátor tahu vypravěče (tlačítka u vstupu, prázdný Enter, dialog ve ✨) */
export const TURN_GENERATOR_ID = 'turn'

export const TURN_LENGTHS = ['short', 'medium', 'long'] as const
export const TurnLengthSchema = z.enum(TURN_LENGTHS)
export type TurnLength = z.infer<typeof TurnLengthSchema>

export const EXTRA_PROMPT_MAX_LENGTH = 4000
export const PROMPT_MAX_LENGTH = 2000
export const REASON_MAX_LENGTH = 500
/** Kolik posledních důvodů odmítnutí si scéna pamatuje */
export const MAX_REASONS = 5

/** Nastavení modulu per kampaň */
export const TurnSettingsSchema = z.object({
  /** Posílat AI sekci o kostkách a pravidlech hry (`settings.rules` kampaně) */
  rules: z.boolean().default(false),
  /** Délka jedné odpovědi */
  length: TurnLengthSchema.default('medium'),
  /** Vlastní doplněk promptu – připojí se na konec system zprávy */
  extraPrompt: z.string().max(EXTRA_PROMPT_MAX_LENGTH).default(''),
})
export type TurnSettings = z.infer<typeof TurnSettingsSchema>

export const DEFAULT_SETTINGS: TurnSettings = { rules: false, length: 'medium', extraPrompt: '' }

/** Replika návrhu; `character` = celé jméno postavy scény, null = vypravěč */
export const DraftEntrySchema = z.object({
  character: z.string().min(1).nullable(),
  text: z.string(),
})
export type DraftEntry = z.infer<typeof DraftEntrySchema>

/** Rozpracovaný návrh tahu – čeká na přijetí nebo odmítnutí */
export const TurnDraftSchema = z.object({
  runId: z.string().min(1),
  /** Jednorázový pokyn hráče, podle kterého návrh vznikl (prázdný = bez pokynu) */
  prompt: z.string(),
  entries: z.array(DraftEntrySchema),
})
export type TurnDraft = z.infer<typeof TurnDraftSchema>

/** Stav modulu u scény (`ctx.data`, klíč `turn`) */
export const TurnStateSchema = z.object({
  draft: TurnDraftSchema.nullable().default(null),
  /** Důvody odmítnutí předchozích návrhů (posledních `MAX_REASONS`) – jdou do dalšího běhu */
  rejectedReasons: z.array(z.string()).max(MAX_REASONS).default([]),
})
export type TurnState = z.infer<typeof TurnStateSchema>

export const EMPTY_STATE: TurnState = { draft: null, rejectedReasons: [] }

// ---------- API modulu ----------

/** POST /scenes/:scene/turn */
export const TurnRequestSchema = z.object({
  /** Jednorázový pokyn pro tento tah („Tah s pokynem“); prázdný = běžný tah */
  prompt: z.string().trim().max(PROMPT_MAX_LENGTH).default(''),
})
export type TurnRequest = z.infer<typeof TurnRequestSchema>

/** POST /scenes/:scene/accept */
export const AcceptRequestSchema = z.object({ runId: z.string().min(1) })
export type AcceptRequest = z.infer<typeof AcceptRequestSchema>

/** POST /scenes/:scene/reject */
export const RejectRequestSchema = z.object({
  runId: z.string().min(1),
  /** Proč hráč návrh odmítl; prázdný = bez důvodu */
  reason: z.string().trim().max(REASON_MAX_LENGTH).default(''),
})
export type RejectRequest = z.infer<typeof RejectRequestSchema>

// ---------- Záznamy ----------

/** Výstup běhu tahu (`GenerationRun.output`) */
export const TurnOutputSchema = z.object({ entries: z.array(DraftEntrySchema) })
export type TurnOutput = z.infer<typeof TurnOutputSchema>

export const NO_NARRATOR_MESSAGE = 'Scéna nemá vypravěče – vyber ho v pásu kampaně.'
