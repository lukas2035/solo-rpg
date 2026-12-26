import { z } from 'zod'
import {
  GraphAuthorSchema,
  ProseBackgroundSchema,
  ProseFontSchema,
  ProsePromptEntrySchema,
  ProseTextColorSchema,
  proseAppearanceFromLegacy,
  SceneModeSchema,
  StorylineStatusSchema,
} from '@solo-rpg/shared'
import type { EntityKind } from './ids.js'

/**
 * Tvar `entities.fields` per `kind` (JSONB) + verze a migrace.
 *
 * Pravidla (docs/ARCHITECTURE_V2.md §3.3):
 * - `fields` se nikdy nečtou bez průchodu Zodem (`parseFields`).
 * - Změna schématu = `CURRENT_VERSION++` + migrační funkce (v → v+1) ve stejném commitu.
 * - Migrace neztrácí informaci: co nejde namapovat, patří do `_legacy`.
 *
 * Vazby na jiné entity v `fields` NEJSOU – ty jsou v tabulce `links` (viz LINK_SPECS níže).
 * Obrázky jsou ve sloupcích `image_asset_id` / `image_url`, uživatelské poznámky ve sloupci `notes`.
 */

const legacy = { _legacy: z.unknown().optional() }

/**
 * Pole společná entitám grafu (postava, dějová linka, místo, ostatní). Stav je ve sloupci `ai_state`, další jména
 * v `aliases`, poznámky hráče v `notes`. `…SceneId` = scéna, ze které hodnota pochází (ochrana před návratem děje).
 */
const graph = {
  secret: z.string(),
  stateSceneId: z.string().nullable(),
  secretSceneId: z.string().nullable(),
}
export const EMPTY_GRAPH_FIELDS = { secret: '', stateSceneId: null, secretSceneId: null } as const

export const CharacterFields = z.object({
  firstName: z.string(),
  lastName: z.string(),
  nickname: z.string(),
  /** Odkaz na character sheet v externí aplikaci */
  link: z.string().nullable(),
  /** Čas (ms) posledního přidání postavy do scény */
  sceneAddedAt: z.number().nullable(),
  /** Postava hráče (`Character.player`) */
  player: z.boolean(),
  ...graph,
  ...legacy,
})
export const NarratorFields = z.object({ description: z.string(), ...legacy })
export const SceneFields = z.object({
  description: z.string(),
  aiPrompt: z.string(),
  /** Ztmavený obrázek na pozadí scény (výchozí false = původní jas) */
  darkBackground: z.boolean(),
  /** Scéna obsahuje obsah pro dospělé (explicitní erotiku) */
  adult: z.boolean(),
  /** Scéna je mimo příběh (`SceneMeta.offStory`) */
  offStory: z.boolean(),
  /** Režim scény: hraná (repliky) / próza (dokument editoru v `scene_documents`) */
  mode: SceneModeSchema,
  /** Próza je fotopříběh (`SceneMeta.photoStory`) */
  photoStory: z.boolean(),
  /** Galerie fotopříběhu – ImageRef `assets/<id><ext>` nebo URL v pořadí prohlížení */
  gallery: z.array(z.string().min(1)),
  /** Pozadí stránky prózy (obrázek jako ImageRef `assets/<id><ext>` nebo URL, způsob vykreslení, barva podkladu) */
  proseBackground: ProseBackgroundSchema,
  /** Písmo prózy (jedno pro celou scénu) */
  proseFont: ProseFontSchema,
  /** Historie AI v editoru prózy – pokyn + odpověď modelu (nejnovější první) */
  prosePrompts: z.array(ProsePromptEntrySchema),
  summary: z.string(),
  summaryStale: z.boolean(),
  ...legacy,
})
/**
 * Místo: název ve sloupci `name`, stav místa ve sloupci `ai_state`, rodič v `links`. Ve `fields` zůstal jen `_legacy`
 * (typ a stav z v1).
 */
export const LocationFields = z.object({ ...graph, ...legacy })
/** Dějová linka: scény patří do linky vazbou `storyline`, nadřazená linka je vazba `parent` */
export const StorylineFields = z.object({ status: StorylineStatusSchema, ...graph, ...legacy })
/** Ostatní entity grafu (firma, klan, předmět…) – jen společná pole */
export const OtherFields = z.object({ ...graph, ...legacy })
export const SessionFields = z.object({
  startedAt: z.number(),
  endedAt: z.number(),
  durationSeconds: z.number().int().min(0),
  customDurationSeconds: z.number().int().min(0).optional(),
  fun: z.number(),
  description: z.string(),
  /** Obsah pro dospělé; chybí = ne (starší záznamy) */
  adult: z.boolean().optional(),
  ...legacy,
})
/** Poznámkový list: název je ve sloupci `name`, obsah (ProseDoc) v `scene_documents` pod id listu */
export const NoteFields = z.object({ ...legacy })

export const FIELD_SCHEMAS = {
  character: CharacterFields,
  narrator: NarratorFields,
  scene: SceneFields,
  location: LocationFields,
  session: SessionFields,
  note: NoteFields,
  storyline: StorylineFields,
  other: OtherFields,
} satisfies Record<EntityKind, z.ZodTypeAny>

export type FieldsOf<K extends EntityKind> = z.infer<(typeof FIELD_SCHEMAS)[K]>

type Migration = (old: unknown) => unknown

/**
 * Převede historii promptů prózy ze starého tvaru (pole řetězců) na položky s odpovědí; položky, které už tvar mají,
 * ponechá. Používá ho migrace scény v8 → v9 i čtení frontmatteru z Obsidian vaultu.
 */
export function legacyProsePrompts(raw: unknown): z.infer<typeof ProsePromptEntrySchema>[] {
  if (!Array.isArray(raw)) return []
  const result: z.infer<typeof ProsePromptEntrySchema>[] = []
  for (const item of raw) {
    if (typeof item === 'string') {
      if (item.trim()) result.push({ mode: 'continue', prompt: item, response: '', createdAt: 0 })
      continue
    }
    const parsed = ProsePromptEntrySchema.safeParse(item)
    if (parsed.success && parsed.data.prompt.trim()) result.push(parsed.data)
  }
  return result
}

/** Aktuální verze tvaru `fields` per kind a řetězec migrací `migrations[v]` převádí v → v+1 */
export const KIND_VERSIONS: Record<EntityKind, { current: number; migrations: Record<number, Migration> }> = {
  // v2: odkaz na character sheet postavy
  // v3: čas posledního přidání do scény (historie „naposledy použitých“ postav)
  // v4: postava je entita grafu – tajemství a scény původu stavu a tajemství
  // v5: příznak postavy hráče (dřív se odvozoval ze scény – postava bez 🤖); stávající postavy ho nemají, hráč ho zapne
  character: {
    current: 5,
    migrations: {
      1: old => ({ ...(old as object), link: null }),
      2: old => ({ ...(old as object), sceneAddedAt: null }),
      3: old => ({ ...(old as object), ...EMPTY_GRAPH_FIELDS }),
      4: old => ({ ...(old as object), player: false }),
    },
  },
  // v2: bez doplňkového promptu pro AI (jediný vypravěč kampaně; prompt patřil zrušenému vestavěnému vypravěči) –
  //     neprázdný text zůstane v `_legacy.aiPrompt`
  narrator: {
    current: 2,
    migrations: {
      1: old => {
        const { aiPrompt, ...rest } = old as { aiPrompt?: unknown; _legacy?: unknown }
        if (typeof aiPrompt !== 'string' || !aiPrompt.trim()) return rest
        const legacyObj = rest._legacy && typeof rest._legacy === 'object' ? (rest._legacy as object) : {}
        return { ...rest, _legacy: { ...legacyObj, aiPrompt } }
      },
    },
  },
  // v2: příznak zastaralého shrnutí; starší scény bez shrnutí FE pozná podle entryCount, takže výchozí false
  // v3: stav Directoru (brief + událost) u scény
  // v4: režim AI (stávající scény zůstávají v pokročilém režimu) + přepínač pravidel per scéna (dřív `games.rules_in_ai`;
  //     SQL migrace 0002 ho do scén překopírovala, proto mají přednost už přítomné klíče)
  // v5: ztmavení pozadí per scéna (dřív `games.bright_background`; SQL migrace 0004 ho do scén překopírovala jako negaci)
  // v6: způsob schvalování textů od AI (panel = dosavadní chování)
  // v7: režim scény (play = dosavadní chování) + vzhled prózy (textura, barva písma)
  // v8: historie promptů pro AI pokračování prózy
  // v9: historie prózy ukládá i odpověď modelu a režim (continue / rewrite); staré řetězce → položky bez odpovědi
  // v10: textura + přepínač barvy písma → pozadí (obrázek, režim, barva podkladu) a písmo (rodina, velikost, barva, stín)
  // v11: příznak obsahu pro dospělé (stávající scény ho nemají)
  // v12: pokročilý režim AI se přestěhoval do modulu – `aiMode` a stav Režie se zahazují (vědomá výjimka z pravidla
  //      „migrace neztrácí informaci“: modul stará data nepřebírá, všechny scény jsou po migraci základní)
  // v13: vestavěný AI vypravěč je odstraněn – přepínač `ai`, `rulesInAi` a `aiReview` se zahazují (vědomá výjimka
  //      z pravidla „migrace neztrácí informaci“, docs/TASK_GRAPH_1_CLEANUP.md fáze 2)
  // v14: příznak „mimo příběh“ (stávající scény do příběhu patří)
  // v15: fotopříběh – příznak u prózy a galerie obrázků mimo text (stávající scény zůstávají, čím jsou)
  scene: {
    current: 15,
    migrations: {
      1: old => ({ ...(old as object), summaryStale: false }),
      2: old => ({ ...(old as object), director: null }),
      3: old => ({ aiMode: 'advanced', rulesInAi: false, ...(old as object) }),
      4: old => ({ darkBackground: false, ...(old as object) }),
      5: old => ({ ...(old as object), aiReview: 'panel' }),
      6: old => ({ ...(old as object), mode: 'play', proseTexture: null, proseTextColor: 'light' }),
      7: old => ({ ...(old as object), prosePrompts: [] }),
      8: old => {
        const o = old as { prosePrompts?: unknown }
        return { ...o, prosePrompts: legacyProsePrompts(o.prosePrompts) }
      },
      9: old => {
        const { proseTexture, proseTextColor, ...rest } = old as { proseTexture?: unknown; proseTextColor?: unknown }
        const texture = typeof proseTexture === 'string' && proseTexture ? proseTexture : null
        return { ...rest, ...proseAppearanceFromLegacy(texture, ProseTextColorSchema.catch('light').parse(proseTextColor)) }
      },
      10: old => ({ ...(old as object), adult: false }),
      11: old => {
        const { aiMode: _aiMode, director: _director, ...rest } = old as { aiMode?: unknown; director?: unknown }
        return rest
      },
      12: old => {
        const { ai: _ai, rulesInAi: _rulesInAi, aiReview: _aiReview, ...rest } = old as { ai?: unknown; rulesInAi?: unknown; aiReview?: unknown }
        return rest
      },
      13: old => ({ ...(old as object), offStory: false }),
      14: old => ({ ...(old as object), photoStory: false, gallery: [] }),
    },
  },
  // v2: místo zjednodušené na název, rodiče, obrázek a stav (`ai_state`) – vše staré z `fields` do `_legacy`
  //     (SQL migrace 0020 přesunula popis do `ai_state`, tajemství do `notes` a v `_legacy` nechala typ a stav)
  // v3: místo je entita grafu – tajemství a scény původu stavu a tajemství
  location: {
    current: 3,
    migrations: {
      1: old => ({ _legacy: old }),
      2: old => ({ ...(old as object), ...EMPTY_GRAPH_FIELDS }),
    },
  },
  session: { current: 1, migrations: {} },
  note: { current: 1, migrations: {} },
  storyline: { current: 1, migrations: {} },
  other: { current: 1, migrations: {} },
}

/** Projde řetězcem migrací od `storedVersion` k aktuální verzi a zvaliduje výsledek. */
export function parseFields<K extends EntityKind>(kind: K, raw: unknown, storedVersion: number): FieldsOf<K> {
  const { current, migrations } = KIND_VERSIONS[kind]
  let data = raw
  for (let v = storedVersion; v < current; v++) {
    const migrate = migrations[v]
    if (!migrate) throw new Error(`Chybí migrace fields pro ${kind} v${v} → v${v + 1}.`)
    data = migrate(data)
  }
  return FIELD_SCHEMAS[kind].parse(data) as FieldsOf<K>
}

export function currentVersion(kind: EntityKind): number {
  return KIND_VERSIONS[kind].current
}

// ---------- hrany ----------

export interface LinkSpec {
  /** Druh cílové entity (u `related` kterýkoli druh grafu) */
  target: EntityKind | readonly EntityKind[]
  /** `one` = nejvýš jedna hrana (parent, location), `many` = seznam s pořadím */
  cardinality: 'one' | 'many'
  /** Hrana nese data */
  withData?: boolean
}

/** Druhy entit grafu (cíle vazby `related`) */
export const GRAPH_KINDS = ['character', 'storyline', 'location', 'other'] as const satisfies readonly EntityKind[]

/**
 * Vazba `related` mezi entitami grafu: věta o vztahu, kdo ji napsal a ze které scény pochází (ochrana před návratem
 * děje). Mezi dvojicí entit nejvýš jedna; směr uložení = z čí strany je věta napsaná.
 */
const RELATED: LinkSpec = { target: GRAPH_KINDS, cardinality: 'many', withData: true }

export const RelatedLinkData = z.object({
  note: z.string().catch(''),
  by: GraphAuthorSchema.catch('player'),
  sceneId: z.string().nullable().catch(null),
})
export type RelatedLinkData = z.infer<typeof RelatedLinkData>

/**
 * Hrany, které v1 API vyjadřuje jako pole s názvy; klíč = název pole v API = `links.kind`.
 * Z (kind zdrojové entity, kind hrany) plyne cílový kind, takže převod jméno ↔ id je mechanický.
 */
export const LINK_SPECS: Record<EntityKind, Record<string, LinkSpec>> = {
  narrator: {},
  scene: {
    characters: { target: 'character', cardinality: 'many' },
    aiCharacters: { target: 'character', cardinality: 'many' },
    /** Postavy jen na dálku (telefon…); nemusí být v `characters` – zůstává i odebrané postavě */
    remoteCharacters: { target: 'character', cardinality: 'many' },
    location: { target: 'location', cardinality: 'one' },
    /** Poznámkové listy připnuté ke scéně */
    notes: { target: 'note', cardinality: 'many' },
    /** Dějová linka, do které scéna patří (nejvýš jedna) */
    storyline: { target: 'storyline', cardinality: 'one' },
  },
  character: { related: RELATED },
  location: {
    parent: { target: 'location', cardinality: 'one' },
    related: RELATED,
  },
  storyline: {
    parent: { target: 'storyline', cardinality: 'one' },
    related: RELATED,
  },
  other: { related: RELATED },
  session: {
    /** Scény, kterých se sezení týkalo */
    scenes: { target: 'scene', cardinality: 'many' },
  },
  note: {},
}
