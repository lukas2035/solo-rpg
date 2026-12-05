/** Typy modulu „Experimentální AI vypravěč“ sdílené jeho serverovou a klientskou částí */
import { z } from 'zod'

/**
 * Systém pravidel pro rules adapter Directoru: abstraktní obtížnost 1–5 se překládá na konkrétní hodnotu systému
 * (D&D 5e DC, VtM 5e Difficulty, Fate žebřík). `none` = v briefu zůstane jen 1–5.
 */
export const RulesSystemSchema = z.enum(['none', 'dnd5e', 'vtm5e', 'fate'])
export type RulesSystem = z.infer<typeof RulesSystemSchema>

/** Fáze pacingu kampaně (odvozená z napětí, nebo ručně přepsaná) */
export const PacingPhaseSchema = z.enum(['calm', 'rising', 'peak', 'aftermath'])
export type PacingPhase = z.infer<typeof PacingPhaseSchema>

/** Ruční korekce pulsu kampaně hráčem; null = nechat dopočítat */
export const PulseOverrideSchema = z.object({
  tension: z.number().int().min(0).max(10).nullable(),
  phase: PacingPhaseSchema.nullable(),
})
export type PulseOverride = z.infer<typeof PulseOverrideSchema>

// ---------- Director (docs/ARCHITECTURE_V2.md §4.1) ----------

/**
 * Puls kampaně – stav, podle kterého Director mění váhy tabulek. Dopočítává se z nití (stav, hodiny), questů a
 * historie přijatých beatů v událostech modulu; hráč může napětí a fázi přepsat (nastavení modulu `pulseOverride`).
 */
export const CampaignPulseSchema = z.object({
  /** Napětí 0–10 */
  tension: z.number().int().min(0).max(10),
  phase: PacingPhaseSchema,
  /** Kolik následků „dluží“ příběh hráči (neúspěchy bez odezvy); > 0 → Director vynutí beat typu consequence */
  consequenceDebt: z.number().int().nonnegative(),
  /** Počet přijatých beatů od posledního zvratu */
  beatsSinceTwist: z.number().int().nonnegative(),
  openThreads: z.number().int().nonnegative(),
  escalatedThreads: z.number().int().nonnegative(),
  openQuests: z.number().int().nonnegative(),
  /** Které hodnoty jsou ručně přepsané */
  overridden: z.object({ tension: z.boolean(), phase: z.boolean() }),
  /** Čitelné vysvětlení, z čeho se napětí skládá (pro UI „proč“) */
  signals: z.array(z.string()),
})
export type CampaignPulse = z.infer<typeof CampaignPulseSchema>

/** `continue` = jen rozvíjet rozehranou situaci; `event` = Director vnese nový prvek */
export const BriefModeSchema = z.enum(['continue', 'event'])
export type BriefMode = z.infer<typeof BriefModeSchema>

export const EventTypeSchema = z.enum(['obstacle', 'neutral', 'opportunity', 'reward'])
export type EventType = z.infer<typeof EventTypeSchema>

/**
 * Podoba překážky (jen při `eventType = obstacle`): `check` zkouška dovednosti / jeden hod, `social` střet vůlí
 * (přesvědčování, výslech, vyjednávání), `encounter` fyzický střet / boj s protivníkem – řeší se podle pravidel hráče,
 * ne jedním hodem, `hazard` nebezpečí prostředí (past, požár, pronásledování), `dilemma` volba bez hodu – obě cesty něco stojí.
 */
export const ObstacleKindSchema = z.enum(['check', 'social', 'encounter', 'hazard', 'dilemma'])
export type ObstacleKind = z.infer<typeof ObstacleKindSchema>
/** Překážky, které se neřeší jedním hodem na obtížnost (brief má `difficulty = null`) */
export const NO_ROLL_OBSTACLES: readonly ObstacleKind[] = ['encounter', 'dilemma']

/** Dramatická funkce beatu */
export const BeatKindSchema = z.enum(['escalation', 'consequence', 'resolution', 'reveal'])
export type BeatKind = z.infer<typeof BeatKindSchema>

export const StakesSchema = z.enum(['low', 'medium', 'high'])
export type Stakes = z.infer<typeof StakesSchema>

/** Výsledek hodu hráče podle jeho systému (zadává ručně před psaním AI) */
export const RollOutcomeSchema = z.enum(['success', 'partial', 'fail'])
export type RollOutcome = z.infer<typeof RollOutcomeSchema>

/**
 * Fáze hodu v beatu: `none` bez hodu; `before` AI dovede scénu k hodu / střetu a zastaví se (hráč pak hází či bojuje);
 * `after` hráč už hodil / odehrál střet – do briefu zadá `outcome` a AI popíše dopad
 */
export const RollPhaseSchema = z.enum(['none', 'before', 'after'])
export type RollPhase = z.infer<typeof RollPhaseSchema>

/** Entity, kterých se beat týká – vybírá aplikace (ne AI); jména + id, aby je AI mohla citovat */
export const BriefFocusSchema = z.object({
  characters: z.array(z.string()),
  thread: z.string().nullable(),
  quest: z.string().nullable(),
  faction: z.string().nullable(),
  location: z.string().nullable(),
})
export type BriefFocus = z.infer<typeof BriefFocusSchema>

/**
 * Režijní zadání pro AI vypravěče – výstup Directoru. Hráč ho v panelu může přehodit (nový seed), upravit nebo
 * přeskočit; teprve pak AI píše. Uložen u scény (`SceneDirector`), do `events` jde při přijetí návrhu.
 */
export const NarrativeBriefSchema = z.object({
  id: z.string().min(1),
  sceneId: z.string().min(1),
  /** Seed RNG – stejný seed nad stejným stavem dá stejný brief */
  seed: z.number().int(),
  mode: BriefModeSchema,
  /** null při `mode = continue` */
  eventType: EventTypeSchema.nullable(),
  /** Podoba překážky; null mimo `eventType = obstacle` */
  obstacleKind: ObstacleKindSchema.nullable(),
  beatKind: BeatKindSchema,
  /** Abstraktní obtížnost 1–5; null = beat nevyžaduje hod */
  difficulty: z.number().int().min(1).max(5).nullable(),
  /** Překlad obtížnosti do systému hry (`DC 15`, `Difficulty 4`, `+3 (Good)`); null bez systému / bez hodu */
  difficultyLabel: z.string().nullable(),
  /** Fáze hodu: `before` = zastavit před hodem/střetem, `after` = výsledek už padl (`outcome` povinný před psaním) */
  rollPhase: RollPhaseSchema,
  stakes: StakesSchema,
  /** Významný zvrat (zrada, odhalení, nová skutečnost) */
  twist: z.boolean(),
  focus: BriefFocusSchema,
  /** Výsledek hodu hráče; null = ještě nehodil / hod není potřeba */
  outcome: RollOutcomeSchema.nullable(),
  /** Volná poznámka hráče pro AI („ať se objeví ten dopis“) */
  notes: z.string(),
  /** Probíhající událost scény, jejímž beatem tento brief je; null = pokračování nebo první beat nové události */
  eventId: z.string().nullable(),
  /** Snímek pulsu, ze kterého brief vznikl */
  pulse: CampaignPulseSchema,
  createdAt: z.number(),
})
export type NarrativeBrief = z.infer<typeof NarrativeBriefSchema>

/** Jeden přijatý beat uvnitř události */
export const EventBeatSchema = z.object({
  briefId: z.string(),
  suggestionId: z.string(),
  beatKind: BeatKindSchema,
  rollPhase: RollPhaseSchema,
  difficulty: z.number().int().min(1).max(5).nullable(),
  outcome: RollOutcomeSchema.nullable(),
  twist: z.boolean(),
  createdAt: z.number(),
})
export type EventBeat = z.infer<typeof EventBeatSchema>

export const DirectorEventStatusSchema = z.enum(['active', 'resolved', 'abandoned'])
export type DirectorEventStatus = z.infer<typeof DirectorEventStatusSchema>

/**
 * Událost Directoru – trvá přes několik beatů (uvedení → hod/střet → dopad → rozuzlení). Vzniká přijetím prvního beatu
 * briefu `mode = event`, uzavře ji beat `resolution` (nebo hráč ručně). Scéna má nejvýš jednu aktivní; uložena u scény.
 */
export const DirectorEventSchema = z.object({
  id: z.string().min(1),
  sceneId: z.string().min(1),
  eventType: EventTypeSchema,
  obstacleKind: ObstacleKindSchema.nullable(),
  stakes: StakesSchema,
  focus: BriefFocusSchema,
  status: DirectorEventStatusSchema,
  beats: z.array(EventBeatSchema),
  createdAt: z.number(),
  resolvedAt: z.number().nullable(),
})
export type DirectorEvent = z.infer<typeof DirectorEventSchema>

/** Stav Directoru uložený u scény (přežije restart BE) */
export const SceneDirectorSchema = z.object({
  brief: NarrativeBriefSchema.nullable(),
  event: DirectorEventSchema.nullable(),
})
export type SceneDirector = z.infer<typeof SceneDirectorSchema>

/** Odpověď `GET …/scenes/:scene/director` – aktuální puls, rozpracovaný brief a probíhající událost scény */
export const DirectorStateSchema = z.object({
  pulse: CampaignPulseSchema,
  brief: NarrativeBriefSchema.nullable(),
  event: DirectorEventSchema.nullable(),
})
export type DirectorState = z.infer<typeof DirectorStateSchema>

/**
 * Tělo `POST …/director/brief` – volitelný seed (bez něj náhodný = „přehodit“). `resolve` při aktivní události
 * vynutí beat rozuzlení s daným celkovým výsledkem (null = bez hodu) – „uzavřít událost“.
 */
export const BriefRequestSchema = z.object({
  seed: z.number().int().optional(),
  resolve: z.object({ outcome: RollOutcomeSchema.nullable() }).optional(),
})
export type BriefRequest = z.infer<typeof BriefRequestSchema>

/** Tělo `PATCH …/director/brief` – ruční úpravy hráče; `difficulty` se přepočítá i do `difficultyLabel` */
export const BriefPatchSchema = z.object({
  mode: BriefModeSchema.optional(),
  eventType: EventTypeSchema.nullable().optional(),
  obstacleKind: ObstacleKindSchema.nullable().optional(),
  beatKind: BeatKindSchema.optional(),
  difficulty: z.number().int().min(1).max(5).nullable().optional(),
  rollPhase: RollPhaseSchema.optional(),
  stakes: StakesSchema.optional(),
  twist: z.boolean().optional(),
  outcome: RollOutcomeSchema.nullable().optional(),
  notes: z.string().trim().max(2000).optional(),
  focus: BriefFocusSchema.partial().optional(),
})
export type BriefPatch = z.infer<typeof BriefPatchSchema>

/** Odpověď `POST …/scenes/:scene/context-scenes` – AI výběr předchozích scén relevantních pro tuto scénu (neukládá se) */
export const SceneContextSuggestionResponseSchema = z.object({
  /** Id vybraných scén v chronologickém pořadí */
  sceneIds: z.array(z.string()),
  raw: z.string(),
})
export type SceneContextSuggestionResponse = z.infer<typeof SceneContextSuggestionResponseSchema>

// ---------- data a nastavení modulu ----------

export const MODULE_ID = 'experimental-narrator'

/** Nastavení modulu v kampani */
export const NarratorSettingsSchema = z.object({
  rulesSystem: RulesSystemSchema,
  pulseOverride: PulseOverrideSchema,
})
export type NarratorSettings = z.infer<typeof NarratorSettingsSchema>
export const DEFAULT_SETTINGS: NarratorSettings = { rulesSystem: 'none', pulseOverride: { tension: null, phase: null } }

/** Data modulu u scény (klíč `scene`); zapisuje jen server */
export const SceneDataSchema = z.object({
  /** Experimentální vypravěč je v této scéně zapnutý (dřív `aiMode: 'advanced'`) */
  active: z.boolean(),
  director: SceneDirectorSchema.nullable(),
  /** Vlastní výběr předchozích scén do kontextu (id); prázdné = všechny předchozí */
  contextSceneIds: z.array(z.string()),
})
export type SceneData = z.infer<typeof SceneDataSchema>
export const DEFAULT_SCENE_DATA: SceneData = { active: false, director: null, contextSceneIds: [] }

/** Tělo `PUT …/scenes/:scene` – zapnutí modulu ve scéně a výběr kontextových scén */
export const SceneDataPatchSchema = z.object({
  active: z.boolean().optional(),
  contextSceneIds: z.array(z.string().min(1)).max(500).optional(),
  /** Nová scéna: bez `active` ho převzít ze scény, za kterou je vložená (na začátku z následující) */
  inherit: z.boolean().optional(),
})
export type SceneDataPatch = z.infer<typeof SceneDataPatchSchema>

/** Odpověď `GET`/`PUT …/scenes/:scene` – nastavení modulu ve scéně (bez stavu Režie) */
export type SceneSettings = Pick<SceneData, 'active' | 'contextSceneIds'>

/** Klíč v `AiSuggestion.moduleTags` je id modulu; hodnota = brief, podle kterého návrh vznikl */
export interface DirectorTag {
  briefId: string
}
