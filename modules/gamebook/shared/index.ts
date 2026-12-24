/** Typy modulu „Gamebook“ sdílené serverovou a klientskou částí (docs/TASK_MODULE_GAMEBOOK.md) */
import { z } from 'zod'

export const MODULE_ID = 'gamebook'
/** Generátor tahu: text i varianty jedním voláním */
export const TURN_GENERATOR_ID = 'turn'
/** Generátor samotných variant k hotovému textu */
export const CHOICES_GENERATOR_ID = 'choices'

export const MAX_TURNS = 200
export const MAX_CHOICES = 6
export const CHOICE_TEXT_MAX_LENGTH = 500
export const CUSTOM_TEXT_MAX_LENGTH = 1000
export const INSTRUCTION_MAX_LENGTH = 1000
export const EXTRA_PROMPT_MAX_LENGTH = 4000
export const NEUTRAL_MAX_LENGTH = 4000
/** Stejný limit jako `SceneMeta.aiPrompt` */
export const BRIEF_MAX_LENGTH = 5000

// ---------- Obtížnosti a hod (§5) ----------

export const DIFFICULTIES = ['none', 'easy', 'medium', 'hard', 'extreme'] as const
export const DifficultySchema = z.enum(DIFFICULTIES)
export type Difficulty = z.infer<typeof DifficultySchema>
export type RiskyDifficulty = Exclude<Difficulty, 'none'>

export const DIFFICULTY_LABEL: Record<Difficulty, string> = {
  none: 'bez rizika',
  easy: 'snadná',
  medium: 'střední',
  hard: 'těžká',
  extreme: 'skoro nemožná',
}

const ChanceSchema = z.number().int().min(1).max(99)
export const ChancesSchema = z.object({ easy: ChanceSchema, medium: ChanceSchema, hard: ChanceSchema, extreme: ChanceSchema })
export type Chances = z.infer<typeof ChancesSchema>

/** Šance na úspěch v %; null = varianta bez rizika, nehází se */
export const chanceOf = (difficulty: Difficulty, chances: Chances): number | null => (difficulty === 'none' ? null : chances[difficulty])

/** Úspěch = hod 1–100 je nejvýš roven šanci */
export const isSuccess = (roll: number, chance: number): boolean => roll <= chance

// ---------- Nastavení (§4.3) ----------

export const CHOICE_COUNTS = ['auto', '2', '3', '4', '5', '6'] as const
export const ChoiceCountSchema = z.union([z.literal('auto'), z.number().int().min(2).max(MAX_CHOICES)])
export type ChoiceCount = z.infer<typeof ChoiceCountSchema>

export const RISKS = ['rare', 'balanced', 'often'] as const
export const RiskSchema = z.enum(RISKS)
export type Risk = z.infer<typeof RiskSchema>

export const LENGTHS = ['short', 'medium', 'long'] as const
export const LengthSchema = z.enum(LENGTHS)
export type Length = z.infer<typeof LengthSchema>

export const SCENE_TEXT_TOKENS = { min: 2000, max: 30_000 } as const
export const SUMMARY_COUNT = { min: 0, max: 20 } as const

export const DEFAULT_CHANCES: Chances = { easy: 80, medium: 60, hard: 40, extreme: 15 }

export const GamebookSettingsSchema = z.object({
  /** Kolik variant má AI nabídnout; `auto` = 2–5 podle situace */
  choiceCount: ChoiceCountSchema.default('auto'),
  /** Jak často mají být varianty riskantní */
  risk: RiskSchema.default('balanced'),
  /** Délka textu jednoho tahu */
  length: LengthSchema.default('medium'),
  /** Šance na úspěch podle obtížnosti (%) */
  chances: ChancesSchema.default(DEFAULT_CHANCES),
  /** Strop textu aktuální scény, který dostane AI (tokeny) */
  sceneTextTokens: z.number().int().min(SCENE_TEXT_TOKENS.min).max(SCENE_TEXT_TOKENS.max).default(8000),
  /** Kolik předchozích scén poslat jako shrnutí */
  summaryCount: z.number().int().min(SUMMARY_COUNT.min).max(SUMMARY_COUNT.max).default(6),
  /** Vlastní doplněk promptu */
  extraPrompt: z.string().max(EXTRA_PROMPT_MAX_LENGTH).default(''),
  /** Doplněk promptu jen pro scény 🔞 */
  adultPrompt: z.string().max(EXTRA_PROMPT_MAX_LENGTH).default(''),
})
export type GamebookSettings = z.infer<typeof GamebookSettingsSchema>

export const DEFAULT_SETTINGS: GamebookSettings = GamebookSettingsSchema.parse({})

export const parseSettings = (value: unknown): GamebookSettings => {
  const parsed = GamebookSettingsSchema.safeParse(value ?? {})
  return parsed.success ? parsed.data : DEFAULT_SETTINGS
}

// ---------- Stav scény (§4.4) ----------

export const ChoiceSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1).max(CHOICE_TEXT_MAX_LENGTH),
  difficulty: DifficultySchema,
})
export type Choice = z.infer<typeof ChoiceSchema>

export const DecisionSchema = z.object({
  /** null = vlastní varianta hráče */
  choiceId: z.string().nullable(),
  text: z.string().min(1).max(CUSTOM_TEXT_MAX_LENGTH),
  difficulty: DifficultySchema,
  /** Šance z nastavení v okamžiku hodu; null = bez rizika */
  chance: z.number().int().nullable(),
  /** Hod 1–100 */
  roll: z.number().int().nullable(),
  success: z.boolean().nullable(),
})
export type Decision = z.infer<typeof DecisionSchema>

export const TurnSchema = z.object({
  id: z.string().min(1),
  /** Běh generování, který tah (nebo jeho poslední varianty) napsal */
  runId: z.string().min(1),
  createdAt: z.number(),
  /** Volba, která k tahu vedla; null = začátek scény nebo jen varianty k textu hráče */
  decision: DecisionSchema.nullable(),
  /** false = tah přidal jen varianty k textu hráče */
  hasText: z.boolean(),
  /** Id bloku prózy, kterým text tahu začíná; null = neznámé */
  firstBlockId: z.string().nullable(),
  choices: z.array(ChoiceSchema).max(MAX_CHOICES),
  /** Scéna dospěla ke konci – krátký důvod */
  ending: z.string().nullable(),
})
export type Turn = z.infer<typeof TurnSchema>

export const DraftSchema = TurnSchema.omit({ firstBlockId: true }).extend({ text: z.string().min(1) })
export type Draft = z.infer<typeof DraftSchema>

export const GamebookStateSchema = z.object({
  /** Poslední tah nese platné varianty */
  turns: z.array(TurnSchema).max(MAX_TURNS),
  /** Zvoleno a hozeno, čeká na text */
  pending: DecisionSchema.nullable(),
  /** Vygenerovaný text, který ještě není v próze */
  draft: DraftSchema.nullable(),
})
export type GamebookState = z.infer<typeof GamebookStateSchema>

export const EMPTY_STATE: GamebookState = { turns: [], pending: null, draft: null }

// ---------- Neutrální shrnutí scény 🔞 (§8.2) ----------

export const NeutralSummarySchema = z.object({
  text: z.string().min(1).max(NEUTRAL_MAX_LENGTH),
  /** `summaryHash` shrnutí scény, ze kterého vzniklo; nesedí‑li, je zastaralé */
  sourceHash: z.string().min(1),
})
export type NeutralSummary = z.infer<typeof NeutralSummarySchema>

/** Otisk shrnutí scény (FNV‑1a, jen k porovnání, zda se změnilo) */
export function summaryHash(summary: string): string {
  let hash = 0xcbf29ce484222325n
  for (const char of summary.trim()) hash = BigInt.asUintN(64, (hash ^ BigInt(char.codePointAt(0)!)) * 0x100000001b3n)
  return hash.toString(16)
}

// ---------- Výstup AI ----------

export interface ParsedChoice {
  text: string
  difficulty: Difficulty
}

/** Výstup běhu (`GenerationRun.output`); u generátoru `choices` je text prázdný */
export interface TurnOutput {
  text: string
  choices: ParsedChoice[]
  ending: string | null
}

// ---------- API modulu (§9) ----------

/** Odpověď rout, které mění nebo čtou stav scény */
export interface SceneView {
  state: GamebookState
  /** Ve scéně právě běží AI (i kdyby ji spustilo jiné okno) */
  running: boolean
  /** Uložený text scény není prázdný */
  hasText: boolean
  /** Začátek scény se nevejde do `sceneTextTokens`, AI ho nevidí */
  textOmitted: boolean
}

/** POST /scenes/:scene/start */
export const StartRequestSchema = z.object({
  brief: z.string().trim().max(BRIEF_MAX_LENGTH).default(''),
  adult: z.boolean(),
})
export type StartRequest = z.infer<typeof StartRequestSchema>

/** POST /scenes/:scene/choose – nabídnutá varianta, nebo vlastní text s obtížností */
export const ChooseRequestSchema = z.union([
  z.strictObject({ choiceId: z.string().min(1) }),
  z.strictObject({ text: z.string().trim().min(1).max(CUSTOM_TEXT_MAX_LENGTH), difficulty: DifficultySchema }),
])
export type ChooseRequest = z.infer<typeof ChooseRequestSchema>

/** Odpověď `POST /scenes/:scene/choose` */
export interface ChooseResponse {
  decision: Decision
  view: SceneView
}

/** POST /scenes/:scene/turn */
export const TurnRequestSchema = z.object({
  /** Pokyn jen pro tento běh („kratší“, „víc dialogů“) */
  instruction: z.string().trim().max(INSTRUCTION_MAX_LENGTH).default(''),
})
export type TurnRequest = z.infer<typeof TurnRequestSchema>

/** POST /scenes/:scene/accept – klient vložil text konceptu do prózy */
export const AcceptRequestSchema = z.object({
  runId: z.string().min(1),
  /** Id prvního vloženého bloku; null = editor id nedal */
  firstBlockId: z.string().min(1).nullable(),
})
export type AcceptRequest = z.infer<typeof AcceptRequestSchema>

/** POST /scenes/:scene/revert – odebere poslední tah */
export const RevertRequestSchema = z.object({
  /** Vrátí volbu tahu i s hodem, aby ji AI napsala znovu; jinak platí zase předchozí varianty */
  keepDecision: z.boolean().default(false),
})
export type RevertRequest = z.infer<typeof RevertRequestSchema>

/** GET a PUT /scenes/:scene/neutral */
export interface NeutralView {
  /** Prázdný = zatím není */
  text: string
  /** Odpovídá současnému shrnutí scény */
  current: boolean
}

export const NeutralRequestSchema = z.object({ text: z.string().trim().max(NEUTRAL_MAX_LENGTH) })
