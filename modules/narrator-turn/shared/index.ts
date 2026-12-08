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
export const INSTRUCTION_MAX_LENGTH = 2000
/** Kolik posledních replik z tahů si scéna pamatuje (starší už přegenerovat nejde) */
export const MAX_WRITTEN = 500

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

/** Replika tahu; `character` = celé jméno postavy scény, null = vypravěč */
export const TurnEntrySchema = z.object({
  character: z.string().min(1).nullable(),
  text: z.string(),
})
export type TurnEntry = z.infer<typeof TurnEntrySchema>

/** Replika scény, kterou napsal tah (jen takové jde přegenerovat) */
export const WrittenEntrySchema = z.object({
  /** `StoryEntry.id` ve scéně */
  entryId: z.string().min(1),
  /** Běh, který aktuální text repliky napsal (tah nebo poslední přegenerování) */
  runId: z.string().min(1),
})
export type WrittenEntry = z.infer<typeof WrittenEntrySchema>

/**
 * Stav modulu u scény (`ctx.data`, klíč `turn`).
 * v2: tahy se vkládají rovnou do scény – místo návrhu a důvodů odmítnutí seznam replik napsaných tahem.
 */
export const TurnStateSchema = z.object({
  written: z.array(WrittenEntrySchema).max(MAX_WRITTEN).default([]),
})
export type TurnState = z.infer<typeof TurnStateSchema>

export const EMPTY_STATE: TurnState = { written: [] }

// ---------- API modulu ----------

/** POST /scenes/:scene/turn */
export const TurnRequestSchema = z.object({
  /** Jednorázový pokyn pro tento tah („Tah s pokynem“); prázdný = běžný tah */
  prompt: z.string().trim().max(PROMPT_MAX_LENGTH).default(''),
})
export type TurnRequest = z.infer<typeof TurnRequestSchema>

/** Odpověď `POST /scenes/:scene/turn`: repliky pro vložení do scény */
export interface TurnResponse {
  runId: string
  entries: TurnEntry[]
}

/** POST /scenes/:scene/written – klient vložil repliky tahu do scény a hlásí jejich id */
export const WrittenRequestSchema = z.object({
  runId: z.string().min(1),
  entryIds: z.array(z.string().min(1)).min(1),
})
export type WrittenRequest = z.infer<typeof WrittenRequestSchema>

/** POST /scenes/:scene/regenerate – napsat jednu repliku tahu znovu */
export const RegenerateRequestSchema = z.object({
  entryId: z.string().min(1),
  /** Jak repliku přepsat; prázdný = jen jinak */
  instruction: z.string().trim().max(INSTRUCTION_MAX_LENGTH).default(''),
})
export type RegenerateRequest = z.infer<typeof RegenerateRequestSchema>

/** Odpověď `POST /scenes/:scene/regenerate`: nový text repliky (do scény ho dá klient) */
export interface RegenerateResponse {
  runId: string
  text: string
}

/** POST /scenes/:scene/ai-characters – označí postavy scény jako hrané AI (k dosavadním) */
export const AiCharactersRequestSchema = z.object({
  /** Celá jména postav scény */
  characters: z.array(z.string().trim().min(1)).min(1),
})
export type AiCharactersRequest = z.infer<typeof AiCharactersRequestSchema>

/** Odpověď `POST /scenes/:scene/ai-characters`: všechny postavy scény hrané AI po změně */
export interface AiCharactersResponse {
  aiCharacters: string[]
}

// ---------- Záznamy ----------

/** Výstup běhu tahu i přegenerování (`GenerationRun.output`) */
export const TurnOutputSchema = z.object({ entries: z.array(TurnEntrySchema) })
export type TurnOutput = z.infer<typeof TurnOutputSchema>

/** Vstup běhu (`GenerationRun.input`); u přegenerování navíc `regenerate` */
export const TurnRunInputSchema = z.object({
  /** Pokyn tahu (u přegenerování pokyn původního tahu) */
  prompt: z.string().default(''),
})

export const NO_NARRATOR_MESSAGE = 'Scéna nemá vypravěče – vyber ho v pásu kampaně.'
