import { z } from 'zod'

export { proseDocToMarkdown, proseAudioToMarkdown, parseProseAudioMarkdown, PROSE_AUDIO_MARKDOWN_LINE } from './proseMarkdown'
export { parseImportedTables, importedTablesToNodes, type ImportedTable, type ImportedTableTitleStyle } from './proseTableImport'

/**
 * Odkaz na obrázek:
 *  - cesta relativní ke složce hry ve vaultu (např. `portraits/Aria.png`)
 *  - nebo vzdálená http(s) URL
 *  - null = žádný obrázek
 */
export const ImageRefSchema = z.string().min(1).nullable()
export type ImageRef = z.infer<typeof ImageRefSchema>

/** Druhy entit kampaně (řádky tabulky `entities`) */
export const EntityKindSchema = z.enum(['character', 'narrator', 'scene', 'location', 'session', 'note', 'storyline', 'other'])
export type EntityKind = z.infer<typeof EntityKindSchema>
export const ENTITY_KINDS: readonly EntityKind[] = EntityKindSchema.options

/**
 * Postava (PC i NPC – zatím nerozlišujeme). Soubor ve vaultu: `characters/<Celé jméno>.md`,
 * portrét `portraits/<Celé jméno>.<ext>`. Ve scénách se používá `**[[Celé jméno|nickname]]**:`.
 */
export const CharacterSchema = z.object({
  id: z.string().min(1),
  /** Celé jméno = `firstName lastName` (identita postavy, název souboru) */
  name: z.string().min(1),
  firstName: z.string().min(1),
  lastName: z.string(),
  /** Zobrazované jméno (v pásu postav, u replik) */
  nickname: z.string().min(1),
  image: ImageRefSchema,
  /** Odkaz na character sheet postavy v externí aplikaci (D&D Beyond, Ghouls…); null = žádný */
  link: z.string().nullable(),
  /** Čas (ms) posledního přidání postavy do scény (i převzetím do nové scény); null = nikdy. Řadí nabídku „naposledy použitých“ postav. */
  sceneAddedAt: z.number().nullable(),
  /**
   * Postava hráče (protagonista, za kterého hráč hraje) – nezávisí na tom, kdo píše její repliky (🤖). AI ji
   * nepřipojuje k dějovým linkám (byla by u všech).
   */
  player: z.boolean(),
  /** Volný markdown – tělo souboru postavy */
  notes: z.string(),
})
export type Character = z.infer<typeof CharacterSchema>

/** Odkaz postavy: jen http(s) adresa (žádné `javascript:` apod.) */
export const CharacterLinkSchema = z.string().trim().max(2000).regex(/^https?:\/\/\S+$/i, 'Odkaz musí být adresa začínající http:// nebo https://.')

/** Vstup pro vytvoření/úpravu postavy */
export const CharacterInputSchema = z.object({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().max(100),
  nickname: z.string().trim().min(1).max(100),
  image: ImageRefSchema.optional(),
  /** undefined = beze změny, null = odebrat */
  link: CharacterLinkSchema.nullable().optional(),
  /** undefined = beze změny (u nové postavy false) */
  player: z.boolean().optional(),
  notes: z.string().optional(),
})
export type CharacterInput = z.infer<typeof CharacterInputSchema>

/** Celé jméno postavy z křestního jména a příjmení */
export function fullName(firstName: string, lastName: string): string {
  return `${firstName.trim()} ${lastName.trim()}`.trim()
}

/**
 * Vypravěč kampaně (narrator) – v každé kampani právě jeden; vzniká s ní a nejde ho smazat ani přidat další.
 * Jméno = `campaignNarratorName(GameSettings.narratorName)` (mění se v nastavení kampaně), entita nese portrét.
 */
export const NarratorSchema = z.object({
  id: z.string().min(1),
  /** Jméno vypravěče kampaně (odvozené z `GameSettings.narratorName`) */
  name: z.string().min(1),
  /** Volný markdown popis */
  description: z.string(),
  image: ImageRefSchema,
})
export type Narrator = z.infer<typeof NarratorSchema>

/** Vstup pro úpravu vypravěče kampaně (jméno se mění v nastavení kampaně); co chybí, zůstává */
export const NarratorInputSchema = z.object({
  description: z.string().optional(),
  image: ImageRefSchema.optional(),
})
export type NarratorInput = z.infer<typeof NarratorInputSchema>

/** Název vypravěče kampaně, dokud si ho hráč nenastaví (`GameSettings.narratorName` prázdné) */
export const DEFAULT_NARRATOR_NAME = 'Vypravěč'

/** Jméno vypravěče kampaně (Vypravěč, Storyteller, GM…) – pod ním jde vypravěč do AI, Obsidianu i všech exportů */
export function campaignNarratorName(narratorName: string | null | undefined): string {
  return narratorName?.trim() || DEFAULT_NARRATOR_NAME
}

/** Barva písma prózy ve starém tvaru (do v9 fields / starý frontmatter `proseTextColor`); dnes nahrazena `ProseFont` */
export const ProseTextColorSchema = z.enum(['light', 'dark'])
export type ProseTextColor = z.infer<typeof ProseTextColorSchema>

/** CSS barva `#rrggbb` */
export const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Barva musí být ve tvaru #rrggbb')

/**
 * Způsob vykreslení obrázku pozadí prózy:
 * - `repeat` / `repeat-x` / `repeat-y` – dlaždice v původní velikosti (textura papíru apod.)
 * - `original` – jednou, v původní velikosti, nahoře uprostřed
 * - `fit-width` / `fit-height` – roztažený na šířku / výšku stránky se zachováním poměru stran (přesah se ořízne)
 */
export const ProseBackgroundModeSchema = z.enum(['repeat', 'repeat-x', 'repeat-y', 'original', 'fit-width', 'fit-height'])
export type ProseBackgroundMode = z.infer<typeof ProseBackgroundModeSchema>

/** Pozadí stránky prózy: obrázek (null = jen barva), způsob vykreslení a barva podkladu pod ním */
export const ProseBackgroundSchema = z.object({
  image: ImageRefSchema,
  mode: ProseBackgroundModeSchema,
  color: HexColorSchema,
})
export type ProseBackground = z.infer<typeof ProseBackgroundSchema>

/** Barvy podkladu odpovídající dřívějšímu přepínači světlé / tmavé písmo */
export const PROSE_BACKGROUND_DARK_COLOR = '#1a1a1a'
export const PROSE_BACKGROUND_LIGHT_COLOR = '#e9e4d8'
export const DEFAULT_PROSE_BACKGROUND: ProseBackground = { image: null, mode: 'repeat', color: PROSE_BACKGROUND_DARK_COLOR }

/** Stín písma (CSS `text-shadow`); null = bez stínu */
export const ProseFontShadowSchema = z.object({
  color: HexColorSchema,
  /** Rozostření v px */
  blur: z.number().min(0).max(40),
  /** Posun v px */
  x: z.number().min(-20).max(20),
  y: z.number().min(-20).max(20),
})
export type ProseFontShadow = z.infer<typeof ProseFontShadowSchema>

/** Písmo prózy – jedno pro celou scénu: rodina (CSS `font-family`), základní velikost v px, barva a volitelný stín */
export const ProseFontSchema = z.object({
  family: z.string().trim().min(1).max(200),
  size: z.number().min(10).max(72),
  color: HexColorSchema,
  shadow: ProseFontShadowSchema.nullable(),
})
export type ProseFont = z.infer<typeof ProseFontSchema>

export const PROSE_FONT_DEFAULT_FAMILY = "Georgia, 'Times New Roman', serif"
/** Výchozí světlé písmo (na tmavém podkladu) – odpovídá dřívějšímu `proseTextColor: 'light'` */
export const PROSE_FONT_LIGHT: ProseFont = { family: PROSE_FONT_DEFAULT_FAMILY, size: 19, color: '#ece6d9', shadow: null }
/** Výchozí tmavé písmo (na světlém podkladu) – odpovídá dřívějšímu `proseTextColor: 'dark'` */
export const PROSE_FONT_DARK: ProseFont = { family: PROSE_FONT_DEFAULT_FAMILY, size: 19, color: '#1f1a14', shadow: null }

/** Převod starého přepínače barvy písma na vzhled prózy (migrace fields, starý frontmatter) */
export function proseAppearanceFromLegacy(texture: ImageRef, textColor: ProseTextColor): { proseBackground: ProseBackground; proseFont: ProseFont } {
  const dark = textColor === 'dark'
  return {
    proseBackground: { image: texture, mode: 'repeat', color: dark ? PROSE_BACKGROUND_LIGHT_COLOR : PROSE_BACKGROUND_DARK_COLOR },
    proseFont: dark ? PROSE_FONT_DARK : PROSE_FONT_LIGHT,
  }
}

/** Písmo uložené v knihovně kampaně (GameSettings.proseFonts) – pojmenované, znovu použitelné v libovolné scéně */
export const ProseFontPresetSchema = ProseFontSchema.extend({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(60),
})
export type ProseFontPreset = z.infer<typeof ProseFontPresetSchema>

/** K čemu kampaň obrázek z knihovny používá: portrét postavy, pozadí (scény / stránky prózy / změna pozadí ve scéně), obrázek v textu prózy, obrázek v galerii fotopříběhu, obrázek v poznámkovém listu */
export const ImageUseSchema = z.enum(['portrait', 'background', 'prose', 'gallery', 'notes'])
export type ImageUse = z.infer<typeof ImageUseSchema>
export const IMAGE_USES: readonly ImageUse[] = ImageUseSchema.options

/**
 * Položka knihovny obrázků (`GET …/prose-images`) – lokální asset druhu `illustration`, `texture`, `scene` nebo `portrait`.
 * Použití se při každém načtení knihovny počítá z aktuálního stavu kampaně (nikam se neukládá, takže nemůže zastarat).
 */
export const ProseImageSchema = z.object({
  /** ImageRef (`assets/<id><ext>`) – stejný řetězec jako `src` obrázku v textu / `proseBackground.image` */
  path: z.string().min(1),
  /** Původní název souboru (informativně) */
  name: z.string(),
  size: z.number().int().nonnegative(),
  createdAt: z.number(),
  /** Kolikrát na obrázek kampaň odkazuje celkem */
  usage: z.number().int().nonnegative(),
  /** Počet odkazů podle druhu použití */
  uses: z.record(ImageUseSchema, z.number().int().nonnegative()),
  /** Kde přesně se obrázek používá (lidsky čitelný seznam, např. „Portrét: Doris“, „Pozadí scény: Knihovna“) */
  places: z.array(z.string()),
})
export type ProseImage = z.infer<typeof ProseImageSchema>

/** Odpověď `DELETE …/prose-images/:asset` – kolik odkazů v textech a pozadích scén bylo odstraněno */
export const ProseImageDeleteResponseSchema = z.object({ removedReferences: z.number().int().nonnegative() })
export type ProseImageDeleteResponse = z.infer<typeof ProseImageDeleteResponseSchema>

/**
 * Druh zvuku v knihovně (autor ho volí při nahrání, jde změnit): `narration` = namluvený příběh (přehrává se vždy jen
 * jeden, nový ho vystřídá), `ambient` = ambientní zvuk / podkres (může jich hrát víc naráz, výchozí opakování),
 * `music` = hudba (hraje vždy jen jedna, nová ji vystřídá; výchozí opakování). Ukládá se jako `kind` assetu.
 */
export const SoundKindSchema = z.enum(['narration', 'ambient', 'music'])
export type SoundKind = z.infer<typeof SoundKindSchema>
export const SOUND_KINDS: readonly SoundKind[] = SoundKindSchema.options

/** Druh zvuku z neověřené hodnoty (atribut uzlu, HTML, markdown); neznámý = namluvený příběh */
export function soundKindOf(value: unknown): SoundKind {
  const parsed = SoundKindSchema.safeParse(value)
  return parsed.success ? parsed.data : 'narration'
}

/** Položka knihovny zvuků (`GET …/prose-sounds`); použití se počítá z aktuálních dokumentů prózy a poznámek */
export const ProseSoundSchema = z.object({
  /** Odkaz `assets/<id><ext>` – stejný řetězec jako `src` zvuku v textu */
  path: z.string().min(1),
  name: z.string(),
  size: z.number().int().nonnegative(),
  createdAt: z.number(),
  kind: SoundKindSchema,
  /** Kolikrát je zvuk vložený v textech */
  usage: z.number().int().nonnegative(),
  /** Kde přesně (např. „Próza: Knihovna“) */
  places: z.array(z.string()),
})
export type ProseSound = z.infer<typeof ProseSoundSchema>

/**
 * Tělo `PATCH …/prose-sounds/:asset` – změna druhu zvuku (přepíše i druh u všech jeho vložení v textech) a/nebo
 * přejmenování v knihovně (mění jen zobrazovaný název; uložený soubor ani popisky ikonek v textech se nemění)
 */
export const ProseSoundUpdateRequestSchema = z
  .object({ kind: SoundKindSchema.optional(), name: z.string().trim().min(1).max(200).optional() })
  .refine(v => v.kind !== undefined || v.name !== undefined, { message: 'Chybí druh nebo název zvuku.' })
export type ProseSoundUpdateRequest = z.infer<typeof ProseSoundUpdateRequestSchema>

/** Odpověď `DELETE …/prose-sounds/:asset` – kolik vložení zvuku v textech bylo odstraněno */
export const ProseSoundDeleteResponseSchema = ProseImageDeleteResponseSchema
export type ProseSoundDeleteResponse = ProseImageDeleteResponse

/** Interaktivní pohled: šířka sloupce s textem vpravo v px (výchozí, rozsah uložené hodnoty) */
export const INTERACTIVE_TEXT_WIDTH_DEFAULT = 420
export const INTERACTIVE_TEXT_WIDTH_MIN = 240
export const INTERACTIVE_TEXT_WIDTH_MAX = 4000

/**
 * Druh ruční korekce celé scény (🩹) – každý má vlastní prompt pro korektora:
 * - `language` = jen jazyková korekce (gramatika, překlepy, nesmyslná slova),
 * - `narrative` = jazyk + narativní konzistence s minimálními zásahy,
 * - `rewrite` = jazyk + narativní konzistence, příběh smí měnit i ve větším rozsahu.
 * Přepínat jde kvůli tomu, že korektor s restrikcemi může text odmítnout zpracovat.
 */
export const CorrectionModeSchema = z.enum(['language', 'narrative', 'rewrite'])
export type CorrectionMode = z.infer<typeof CorrectionModeSchema>
export const CORRECTION_MODES: readonly CorrectionMode[] = CorrectionModeSchema.options

/**
 * Nastavení zobrazení a výchozích hodnot kampaně (Postgres `games.preferences`, frontmatter `preferences` v game.md).
 * Chybějící klíč = výchozí hodnota, takže přidání dalšího nastavení nevyžaduje migraci dat.
 */
export const CampaignPreferencesSchema = z.object({
  /** Interaktivní pohled: šířka sloupce s textem vpravo v px (mění se i tažením předělu, kampaň si pamatuje poslední) */
  interactiveTextWidth: z.number().int().min(INTERACTIVE_TEXT_WIDTH_MIN).max(INTERACTIVE_TEXT_WIDTH_MAX).default(INTERACTIVE_TEXT_WIDTH_DEFAULT),
  /** Hraná scéna (mimo interaktivní pohled): pozadí se mění podle změn pozadí při scrollování; vypnuto = až klikem na obrázek změny */
  autoBackground: z.boolean().default(true),
  /** Interaktivní pohled, hraná scéna: obrázek vlevo se mění podle změn pozadí při scrollování; vypnuto = až klikem na obrázek změny */
  interactiveAutoBackground: z.boolean().default(true),
  /** Interaktivní pohled, próza: obrázek vlevo se mění podle obrázků v textu při scrollování; vypnuto = až klikem na obrázek v textu */
  interactiveAutoProseImage: z.boolean().default(true),
  /** Interaktivní pohled, próza: obrázky v textu jako malé ikonky (neruší při čtení; velký obrázek je vlevo) */
  interactiveProseImageIcons: z.boolean().default(false),
  /**
   * Hlídat ukončení scén: značky ⏳/⚠️ u scén bez aktuálního shrnutí, 🏁 v pásu scény, dotaz na ukončení před novou
   * scénou a hromadné ukončení starších scén. Vypnuto = nic z toho (kampaň hraná čistě sólo, bez shrnutí)
   */
  trackSceneEnd: z.boolean().default(true),
  /** Výchozí hodnota příznaku 🔞 (`SceneMeta.adult`) pro nové scény */
  newSceneAdult: z.boolean().default(false),
  /**
   * Nabízet u postav scény přepínač 📞 „jen na dálku“ (`SceneMeta.remoteCharacters`). Vypnuto = ovládání se schová, už
   * označené postavy označení neztratí a dál ho ukazují
   */
  remoteCharacters: z.boolean().default(true),
  /** Druh ruční korekce celé scény (🩹) – určuje prompt korektora */
  correctionMode: CorrectionModeSchema.default('language'),
  /**
   * Bývalá „aktuální dějová linka kampaně“ (přepínač na pásu scény, zrušeno 11. 12. 2026) – nečte se; nová scéna přebírá
   * linku předchozí scény, za aktuální linku se bere linka aktuální scény. Zůstává kvůli uloženým předvolbám
   */
  currentStorylineId: z.string().min(1).nullable().default(null),
})
export type CampaignPreferences = z.infer<typeof CampaignPreferencesSchema>
export const DEFAULT_CAMPAIGN_PREFERENCES: CampaignPreferences = CampaignPreferencesSchema.parse({})

/** Nastavení kampaně z úložiště: neplatné nebo chybějící položky dostanou výchozí hodnotu (ostatní zůstanou) */
export function campaignPreferencesFrom(raw: unknown): CampaignPreferences {
  const source = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const result: Record<string, unknown> = {}
  for (const [key, field] of Object.entries(CampaignPreferencesSchema.shape)) {
    const parsed = field.safeParse(source[key])
    result[key] = parsed.success ? parsed.data : DEFAULT_CAMPAIGN_PREFERENCES[key as keyof CampaignPreferences]
  }
  return result as CampaignPreferences
}

/** Nastavení hry bez postav a vypravěče (ti mají vlastní endpointy) */
export const GameSettingsSchema = z.object({
  backgroundImage: ImageRefSchema,
  /**
   * Jméno vypravěče kampaně (Storyteller, GM…; frontmatter `narratorName`) – viz `campaignNarratorName`.
   * Prázdné = výchozí „Vypravěč“. Entita vypravěče (`GameSetup.narrator`) nese totéž jméno.
   */
  narratorName: z.string().trim().max(60).default(''),
  /** Popis herních pravidel běžících pod příběhem (VtM 5e, D&D 5e, Fate…; markdown, tělo `game.md` za `<!-- rules -->`); prázdné = bez pravidel */
  rules: z.string().max(20000),
  /** Knihovna písem prózy kampaně (frontmatter `proseFonts`) – pojmenovaná nastavení k použití v libovolné scéně */
  proseFonts: z.array(ProseFontPresetSchema).max(100),
  /** Nastavení zobrazení a výchozích hodnot kampaně (šířka interaktivního pohledu, automatické pozadí, 🔞 nových scén) */
  preferences: CampaignPreferencesSchema.default(DEFAULT_CAMPAIGN_PREFERENCES),
})
export type GameSettings = z.infer<typeof GameSettingsSchema>

/** Stav jednoho modulu v kampani; `settings` validuje až host schématem z manifestu modulu */
export const ModuleStateSchema = z.object({
  enabled: z.boolean(),
  settings: z.unknown().optional(),
})
export type ModuleState = z.infer<typeof ModuleStateSchema>

/**
 * Stav modulů kampaně (docs/ARCHITECTURE_MODULES.md §4.2): klíč = id modulu, chybějící klíč = modul vypnutý
 * s výchozím nastavením. Záznamy modulů, které v kódu (už) nejsou, se zachovávají beze změny.
 */
export const GameModulesStateSchema = z.record(z.string(), ModuleStateSchema)
export type GameModulesState = z.infer<typeof GameModulesStateSchema>

/** Tělo `PUT /api/games/:game/modules/:moduleId` – co chybí, zůstává */
export const ModuleStateUpdateSchema = z.object({
  enabled: z.boolean().optional(),
  settings: z.unknown().optional(),
})
export type ModuleStateUpdate = z.infer<typeof ModuleStateUpdateSchema>

/** Odpověď `GET /api/games/:game/modules/:moduleId/data` – zda má modul v kampani uložená data (pro dialog „Moduly“) */
export const ModuleDataInfoSchema = z.object({
  /** Data modulu, jeho události nebo uložené nastavení */
  hasData: z.boolean(),
})
export type ModuleDataInfo = z.infer<typeof ModuleDataInfoSchema>

/** Stav modulů z úložiště: poškozené záznamy se berou jako chybějící (= modul vypnutý), ostatní zůstanou */
export function gameModulesStateFrom(raw: unknown): GameModulesState {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const result: GameModulesState = {}
  for (const [id, value] of Object.entries(source)) {
    const parsed = ModuleStateSchema.safeParse(value)
    if (parsed.success) result[id] = parsed.data
  }
  return result
}

export const GameSetupSchema = GameSettingsSchema.extend({
  characters: z.array(CharacterSchema),
  /** Jediný vypravěč kampaně */
  narrator: NarratorSchema,
  /** Stav modulů – mění se jen vlastním endpointem, ne přes `saveSetup` (autosave nastavení by ho přepsal) */
  modules: GameModulesStateSchema,
})
export type GameSetup = z.infer<typeof GameSetupSchema>

export const GameMetaSchema = z.object({
  name: z.string().min(1),
  createdAt: z.number(),
  updatedAt: z.number(),
})
export type GameMeta = z.infer<typeof GameMetaSchema>

/**
 * Režim scény:
 * - `play` – hraná scéna: repliky postav a vypravěče, kostky
 * - `prose` – próza: scéna je souvislý text (WYSIWYG markdown editor s obrázky), bez postav a AI
 */
export const SceneModeSchema = z.enum(['play', 'prose'])
export type SceneMode = z.infer<typeof SceneModeSchema>

/** Nejvíc obrázků v galerii jednoho fotopříběhu */
export const SCENE_GALLERY_MAX = 500

/**
 * Fotopříběh = próza s galerií obrázků mimo text (`SceneMeta.gallery`). Pro hráče je to třetí druh scény, uvnitř zůstává
 * prózou (`mode: 'prose'`), takže pro něj platí všechno, co umí próza (AI, namlouvání, shrnutí, export).
 */
export const isPhotoStory = (scene: { mode: SceneMode; photoStory: boolean }): boolean => scene.mode === 'prose' && scene.photoStory


/**
 * Rozložení obrázku v próze: přes celou šířku stránky, půlka stránky s textem obtékajícím zprava/zleva, nebo malá
 * ikonka vpravo u textu (stejná jako ikonky v interaktivním pohledu)
 */
export const ProseImageLayoutSchema = z.enum(['full', 'left', 'right', 'icon'])
export type ProseImageLayout = z.infer<typeof ProseImageLayoutSchema>

/**
 * Dokument prózy = strom bloků ve formátu ProseMirror/TipTap JSON (kořen `type: 'doc'`).
 * Uzly: paragraph, heading (attrs.level), bulletList/orderedList/listItem, blockquote, horizontalRule, codeBlock,
 * image (attrs.src = ImageRef, attrs.layout = ProseImageLayout, attrs.alt), table → tableRow → tableCell/tableHeader,
 * audio (ikonka zvuku; attrs = ProseAudioAttrs).
 * Značky: bold, italic, strike, code.
 * Ukládá se celý najednou (JSONB v tabulce `scene_documents`), do Obsidianu se exportuje jako markdown.
 */
export interface ProseNode {
  type: string
  attrs?: Record<string, unknown>
  content?: ProseNode[]
  marks?: { type: string; attrs?: Record<string, unknown> }[]
  text?: string
}
export const ProseNodeSchema: z.ZodType<ProseNode> = z.lazy(() =>
  z.object({
    type: z.string().min(1),
    attrs: z.record(z.string(), z.unknown()).optional(),
    content: z.array(ProseNodeSchema).optional(),
    marks: z.array(z.object({ type: z.string().min(1), attrs: z.record(z.string(), z.unknown()).optional() })).optional(),
    text: z.string().optional(),
  }),
)
export const ProseDocSchema = z.object({
  type: z.literal('doc'),
  attrs: z.record(z.string(), z.unknown()).optional(),
  content: z.array(ProseNodeSchema).optional(),
})
export type ProseDoc = z.infer<typeof ProseDocSchema>

/** Odpověď `GET …/scenes/:scene/prose` a tělo `PUT` – dokument prózy; null = scéna zatím nemá žádný text */
export const SceneProseSchema = z.object({ doc: ProseDocSchema.nullable() })
export type SceneProse = z.infer<typeof SceneProseSchema>

/** Odkazy (`attrs.src`) všech obrázků v dokumentu prózy v pořadí výskytu, včetně duplicit */
export function proseImageRefs(doc: ProseDoc): string[] {
  const out: string[] = []
  const walk = (node: ProseNode) => {
    if (node.type === 'image' && typeof node.attrs?.src === 'string') out.push(node.attrs.src)
    node.content?.forEach(walk)
  }
  doc.content?.forEach(walk)
  return out
}

/**
 * Přepíše odkazy obrázků v dokumentu podle `map` (starý src → nový src; null = obrázek z textu odstranit).
 * Vrací nový dokument a počet zasažených obrázků; dokument beze změny vrací jako tentýž objekt.
 */
export function remapProseImages(doc: ProseDoc, map: ReadonlyMap<string, string | null>): { doc: ProseDoc; changed: number } {
  let changed = 0
  const walk = (node: ProseNode): ProseNode | null => {
    if (node.type === 'image') {
      const src = typeof node.attrs?.src === 'string' ? node.attrs.src : null
      if (src === null || !map.has(src)) return node
      changed++
      const next = map.get(src)
      return next === null || next === undefined ? null : { ...node, attrs: { ...node.attrs, src: next } }
    }
    if (!node.content) return node
    const content = node.content.map(walk).filter((n): n is ProseNode => n !== null)
    return { ...node, content }
  }
  const content = (doc.content ?? []).map(walk).filter((n): n is ProseNode => n !== null)
  return changed === 0 ? { doc, changed: 0 } : { doc: { ...doc, content }, changed }
}

/** Typ uzlu zvuku v dokumentu prózy */
export const PROSE_AUDIO_NODE = 'audio'

/**
 * Atributy uzlu `audio` (ikonka zvuku v textu; klik ji pustí v přehrávači). `start` / `end` (sekundy) dovolí vložit
 * na různá místa textu různé úseky jedné dlouhé nahrávky; null = od začátku / do konce.
 */
export interface ProseAudioAttrs {
  /** Odkaz `assets/<id><ext>` do knihovny zvuků */
  src: string
  kind: SoundKind
  /** Popisek ikonky (výchozí = název souboru) */
  title: string
  start: number | null
  end: number | null
}

/** Atributy zvuku z uzlu (tolerantní k chybějícím / neplatným hodnotám); null = uzel není zvuk nebo nemá `src` */
export function proseAudioAttrs(node: ProseNode): ProseAudioAttrs | null {
  if (node.type !== PROSE_AUDIO_NODE || typeof node.attrs?.src !== 'string' || !node.attrs.src) return null
  const seconds = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)
  return {
    src: node.attrs.src,
    kind: soundKindOf(node.attrs.kind),
    title: typeof node.attrs.title === 'string' ? node.attrs.title : '',
    start: seconds(node.attrs.start),
    end: seconds(node.attrs.end),
  }
}

/** Odkazy (`attrs.src`) všech zvuků v dokumentu prózy v pořadí výskytu, včetně duplicit */
export function proseSoundRefs(doc: ProseDoc): string[] {
  const out: string[] = []
  const walk = (node: ProseNode) => {
    const audio = proseAudioAttrs(node)
    if (audio) out.push(audio.src)
    node.content?.forEach(walk)
  }
  doc.content?.forEach(walk)
  return out
}

/**
 * Upraví zvuky v dokumentu: `update` dostane atributy zvuku a vrátí nové (null = zvuk z textu odstranit,
 * undefined = beze změny). Vrací nový dokument a počet zasažených zvuků; dokument beze změny vrací jako tentýž objekt.
 */
export function updateProseSounds(doc: ProseDoc, update: (audio: ProseAudioAttrs) => Partial<ProseAudioAttrs> | null | undefined): { doc: ProseDoc; changed: number } {
  let changed = 0
  const walk = (node: ProseNode): ProseNode | null => {
    const audio = proseAudioAttrs(node)
    if (audio) {
      const next = update(audio)
      if (next === undefined) return node
      changed++
      return next === null ? null : { ...node, attrs: { ...node.attrs, ...next } }
    }
    if (!node.content) return node
    return { ...node, content: node.content.map(walk).filter((n): n is ProseNode => n !== null) }
  }
  const content = (doc.content ?? []).map(walk).filter((n): n is ProseNode => n !== null)
  return changed === 0 ? { doc, changed: 0 } : { doc: { ...doc, content }, changed }
}

/**
 * Stabilní id textového bloku prózy (atribut odstavce a nadpisu, i v seznamu nebo citaci; v tabulkách ne). Dokument
 * ho má jen ve scénách, kde si id vyžádal modul (`useProseBlockIds`) – jinak se v dokumentu nevyskytuje. Id přežije
 * psaní i úpravy textu bloku, rozdělený blok dostane pro novou část nové id.
 */
export const PROSE_BLOCK_ID_ATTR = 'blockId'
/** Uzly prózy, které nesou id bloku */
export const PROSE_BLOCK_ID_NODES: readonly string[] = ['paragraph', 'heading']

/** Textový blok prózy s id (`proseTextBlocks`) */
export interface ProseTextBlock {
  id: string
  /** Prostý text bloku bez formátování; zalomení řádku = `\n` */
  text: string
}

/** Id bloku z uzlu; null = uzel id nemá */
export function proseBlockId(node: ProseNode): string | null {
  const id = node.attrs?.[PROSE_BLOCK_ID_ATTR]
  return typeof id === 'string' && id ? id : null
}

/** Prostý text uzlu prózy (text a zalomení řádků, bez obrázků a zvuků) */
function proseNodeText(node: ProseNode): string {
  if (node.type === 'text') return node.text ?? ''
  if (node.type === 'hardBreak') return '\n'
  return (node.content ?? []).map(proseNodeText).join('')
}

/** Textové bloky dokumentu s id v pořadí dokumentu; bloky bez textu (jen mezery) se vynechají, tabulky se neprocházejí */
export function proseTextBlocks(doc: ProseDoc | null): ProseTextBlock[] {
  const out: ProseTextBlock[] = []
  const walk = (node: ProseNode) => {
    if (node.type === 'table') return
    if (PROSE_BLOCK_ID_NODES.includes(node.type)) {
      const id = proseBlockId(node)
      const text = proseNodeText(node)
      if (id && text.trim()) out.push({ id, text })
      return
    }
    node.content?.forEach(walk)
  }
  doc?.content?.forEach(walk)
  return out
}

/** Režim AI v editoru prózy: `continue` = napsat pokračování na konec, `rewrite` = přepracovat označený úsek (nebo celý text) */
export const ProseAiModeSchema = z.enum(['continue', 'rewrite'])
export type ProseAiMode = z.infer<typeof ProseAiModeSchema>

/** Položka historie AI v editoru prózy – pokyn autora spolu s odpovědí modelu (markdown), aby šly obojí znovu použít / zkopírovat */
export const ProsePromptEntrySchema = z.object({
  mode: ProseAiModeSchema,
  prompt: z.string(),
  /** Text vrácený modelem (u `rewrite` nový úsek); prázdný u položek z doby, kdy se odpovědi neukládaly */
  response: z.string(),
  /** Čas odeslání (ms); 0 = neznámý (starší položky) */
  createdAt: z.number(),
})
export type ProsePromptEntry = z.infer<typeof ProsePromptEntrySchema>

export const SceneMetaSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  order: z.number().int().nonnegative(),
  /** Markdown popis scény (tělo souboru před značkou `<!-- entries -->`) */
  description: z.string(),
  /** Obrázek scény – pozadí při jejím přehrávání (`backgrounds/<Název scény>.<ext>`) */
  image: ImageRefSchema,
  /** Celá jména postav přítomných ve scéně (frontmatter `characters` jako wikilinky) */
  characters: z.array(z.string()),
  /** Název místa, kde se scéna odehrává (frontmatter `location` jako wikilink); null = neuvedeno */
  location: z.string().nullable(),
  /** Id dějové linky, do které scéna patří; null = žádná */
  storylineId: z.string().nullable(),
  /** Celá jména postav scény hraných AI (frontmatter `aiCharacters` jako wikilinky) – AI píše jejich repliky; repliky ostatních píše hráč. Postavu hráče určuje `Character.player`, ne tento seznam. Nově přidanou postavu, která není postavou hráče, server zařadí sem sám (lze vypnout). */
  aiCharacters: z.array(z.string()),
  /**
   * Celá jména postav, které jsou ve scéně jen na dálku (telefon, zpráva…) – na místě scény fyzicky nejsou (frontmatter
   * `remoteCharacters`; nedědí se). Zůstává i postavě odebrané z `characters`, proto nemusí být jejich podmnožinou.
   */
  remoteCharacters: z.array(z.string()),
  /** Celá jména postav, které mají ve scéně repliku (dopočítává server ze záznamů) – číst přes `sceneParticipants` */
  speakers: z.array(z.string()),
  /** Volitelný doplňující/shrnující popis situace jen pro AI (frontmatter `aiPrompt`) – generátory modulů ho vkládají za popis scény */
  aiPrompt: z.string(),
  /** Ztmavený obrázek na pozadí při přehrávání scény (frontmatter `darkBackground`; dědí se do nové scény). Výchozí false = původní jas */
  darkBackground: z.boolean(),
  /** Scéna obsahuje obsah pro dospělé – explicitní erotiku (frontmatter `adult`; nedědí se). V seznamu scén se značí 🔞 */
  adult: z.boolean(),
  /**
   * Scéna je mimo příběh (frontmatter `offStory`; nedědí se) – test, odbočka, pokus: nepotřebuje shrnutí, aktualizace
   * grafu ji nezpracuje a kontext pro AI ji vynechá. V seznamu scén se značí 🚫
   */
  offStory: z.boolean(),
  /** Režim scény (frontmatter `mode`); výchozí `play`. Prózu (`prose`) tvoří dokument editoru místo replik */
  mode: SceneModeSchema,
  /** Próza je fotopříběh (frontmatter `photoStory`; nedědí se) – číst přes `isPhotoStory`, u hrané scény nemá význam */
  photoStory: z.boolean(),
  /**
   * Galerie fotopříběhu – obrázky mimo text v pořadí prohlížení, bez duplicit (frontmatter `gallery`; nedědí se). Při přepnutí
   * scény na jiný druh zůstává uložená
   */
  gallery: z.array(z.string().min(1)),
  /** Pozadí stránky prózy – obrázek, způsob vykreslení, barva podkladu (frontmatter `proseBackground`; dědí se do nové scény) */
  proseBackground: ProseBackgroundSchema,
  /** Písmo prózy – stejné pro celou scénu (frontmatter `proseFont`; dědí se do nové scény) */
  proseFont: ProseFontSchema,
  /** Historie AI v editoru prózy – pokyny i odpovědi (nejnovější první; frontmatter `prosePrompts`) – k opětovnému použití */
  prosePrompts: z.array(ProsePromptEntrySchema),
  /** Celkové zhodnocení / shrnutí děje scény (markdown; tělo souboru za značkou `<!-- summary -->`) – rychlý kontext pro hráče i AI */
  summary: z.string(),
  /** Shrnutí je zastaralé – od jeho posledního uložení se změnily záznamy nebo popis scény (frontmatter `summaryStale`) */
  summaryStale: z.boolean(),
  /** Počet záznamů (replik) ve scéně; u prózy 1, když má dokument text – FE podle něj pozná, že scéna má co shrnout */
  entryCount: z.number().int().nonnegative(),
  /** Názvy poznámkových listů připnutých k této scéně (frontmatter `notes` jako wikilinky; dědí se do nové scény) */
  notes: z.array(z.string()),
  createdAt: z.number(),
  updatedAt: z.number(),
})
export type SceneMeta = z.infer<typeof SceneMetaSchema>

/**
 * Všichni, kdo se scény účastnili: postavy v seznamu scény a u hrané scény i ty, které v ní mluvily a pak byly odebrány.
 * Pro zpětné pohledy (shrnutí, graf, export, scény postavy); kdo ve scéně je teď, říká `characters`. Próza repliky
 * nemá – platí jen seznam.
 */
export function sceneParticipants(scene: Pick<SceneMeta, 'mode' | 'characters' | 'speakers'>): string[] {
  return scene.mode === 'play' ? [...new Set([...scene.characters, ...scene.speakers])] : scene.characters
}

/** Poznámka k postavě v podkladech pro AI: je ve scéně jen na dálku; jinak prázdný řetězec */
export function remoteCharacterNote(scene: Pick<SceneMeta, 'remoteCharacters'>, name: string): string {
  return scene.remoteCharacters.includes(name) ? ' – jen na dálku (telefon, zpráva…), na místě scény fyzicky není' : ''
}

/**
 * Vstup pro vytvoření/úpravu scény; `characters` undefined při vytvoření = převzít z poslední scény.
 * `order` = požadovaná pozice (1 = první); při vytvoření undefined = na konec, při úpravě undefined = beze změny.
 * Ostatní scény se podle toho přečíslují (frontmatter `order` i prefix názvu souboru).
 */
export const SceneInputSchema = z.object({
  title: z.string().trim().min(1).max(100),
  order: z.number().int().positive().optional(),
  description: z.string().optional(),
  image: ImageRefSchema.optional(),
  characters: z.array(z.string().trim().min(1)).optional(),
  location: z.string().trim().min(1).nullable().optional(),
  /** Id dějové linky; při vytvoření undefined = aktuální linka kampaně (není‑li uzavřená), null = žádná */
  storylineId: z.string().min(1).nullable().optional(),
  aiCharacters: z.array(z.string().trim().min(1)).optional(),
  /** Postavy jen na dálku; při vytvoření undefined = žádná (nedědí se) */
  remoteCharacters: z.array(z.string().trim().min(1)).optional(),
  aiPrompt: z.string().max(5000).optional(),
  darkBackground: z.boolean().optional(),
  /** Scéna obsahuje obsah pro dospělé; při vytvoření undefined = false (nedědí se) */
  adult: z.boolean().optional(),
  /** Scéna je mimo příběh; při vytvoření undefined = false (nedědí se) */
  offStory: z.boolean().optional(),
  /** Režim scény; při vytvoření undefined = `play` */
  mode: SceneModeSchema.optional(),
  /** Próza je fotopříběh; při vytvoření undefined = false (nedědí se) */
  photoStory: z.boolean().optional(),
  /** Celá galerie fotopříběhu v pořadí; undefined při úpravě = beze změny, při vytvoření = prázdná */
  gallery: z.array(z.string().min(1)).max(SCENE_GALLERY_MAX).optional(),
  /** Pozadí prózy; undefined při vytvoření = převzít ze sousední scény */
  proseBackground: ProseBackgroundSchema.optional(),
  /** Písmo prózy; undefined při vytvoření = převzít ze sousední scény */
  proseFont: ProseFontSchema.optional(),
  prosePrompts: z.array(ProsePromptEntrySchema).max(100).optional(),
  summary: z.string().max(20000).optional(),
  /** Názvy poznámkových listů připnutých ke scéně; undefined při vytvoření = převzít ze sousední scény */
  notes: z.array(z.string().trim().min(1)).max(100).optional(),
})
export type SceneInput = z.infer<typeof SceneInputSchema>

/**
 * Poznámkový list = volné průběžné poznámky hráče k dobrodružství (dokument stejného editoru jako próza).
 * Hra jich může mít víc (podle prostředí, kde se děj zrovna odehrává); ke scénám se „připínají“ (`SceneMeta.notes`),
 * připnutí se dědí do další scény. Obsah se drží zvlášť jako ProseDoc (`GET/PUT …/notes/:note/doc`).
 */
export const NoteSchema = z.object({
  id: z.string().min(1),
  /** Název listu = identita (unikátní v rámci hry) */
  title: z.string().min(1),
  createdAt: z.number(),
  updatedAt: z.number(),
})
export type Note = z.infer<typeof NoteSchema>

export const NoteInputSchema = z.object({ title: z.string().trim().min(1).max(100) })
export type NoteInput = z.infer<typeof NoteInputSchema>

/** Odpověď `GET …/notes/:note/doc` a tělo `PUT`; null = list zatím nemá žádný text */
export const NoteDocSchema = z.object({ doc: ProseDocSchema.nullable() })
export type NoteDoc = z.infer<typeof NoteDocSchema>

/**
 * StoryLocation = fyzické místo ve světě kampaně (kontinent, město, budova…), hierarchické přes `parentLocation`.
 * Místo drží jen rodiče a svůj aktuální stav (`state`, sloupec `entities.ai_state`); vazbu na místo má scéna.
 * Název `StoryLocation` (ne `Location`) kvůli kolizi s DOM typem `Location`.
 */
export const StoryLocationSchema = z.object({
  id: z.string().min(1),
  /** Název = identita místa */
  title: z.string().min(1),
  /** Název nadřazeného místa, null = nejvyšší úroveň */
  parentLocation: z.string().nullable(),
  /** Obrázek místa */
  image: ImageRefSchema,
  /** Aktuální stav místa (víceřádkový text) – generátory ho posílají AI jako popis místa scény */
  state: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
})
export type StoryLocation = z.infer<typeof StoryLocationSchema>

/** Vstup pro vytvoření/úpravu místa; nevyplněná pole při úpravě zůstávají beze změny (`image: null` = odebrat) */
export const LocationInputSchema = z.object({
  title: z.string().trim().min(1).max(100),
  parentLocation: z.string().trim().min(1).nullable().optional(),
  image: ImageRefSchema.optional(),
  state: z.string().optional(),
})
export type LocationInput = z.infer<typeof LocationInputSchema>

// ---------- graf entit (docs/ARCHITECTURE_ENTITY_GRAPH.md, docs/TASK_GRAPH_2_CORE.md) ----------

/** Druhy entit, které tvoří graf: postava, dějová linka, místo, ostatní */
export const GraphEntityKindSchema = z.enum(['character', 'storyline', 'location', 'other'])
export type GraphEntityKind = z.infer<typeof GraphEntityKindSchema>
export const GRAPH_ENTITY_KINDS: readonly GraphEntityKind[] = GraphEntityKindSchema.options

/** Stav dějové linky: rozehraná / uzavřená */
export const StorylineStatusSchema = z.enum(['active', 'closed'])
export type StorylineStatus = z.infer<typeof StorylineStatusSchema>

/**
 * Entita grafu, jak ji vidí klient. Text tajemství tu není – jen `hasSecret`; text se čte zvlášť až na výslovné
 * odkrytí. Jméno postavy je jen ke čtení (mění se přes API postav).
 */
export const GraphEntitySchema = z.object({
  id: z.string().min(1),
  kind: GraphEntityKindSchema,
  name: z.string().min(1),
  /** Další jména (přezdívky, „hlídač“) */
  aliases: z.array(z.string()),
  /** Současný stav entity (krátký text; u linky stav děje) */
  state: z.string(),
  /** Scéna, ze které současný stav pochází (ochrana před návratem děje); null = neznámá */
  stateSceneId: z.string().nullable(),
  /** Poznámky hráče – AI je čte, nikdy nepřepisuje */
  notes: z.string(),
  hasSecret: z.boolean(),
  image: ImageRefSchema,
  /** Jen dějová linka */
  status: StorylineStatusSchema.optional(),
  /** Jen postava: postava hráče (`Character.player`) */
  player: z.boolean().optional(),
  /** Jen dějová linka a místo: nadřazená linka / místo (null = nejvyšší úroveň) */
  parentId: z.string().nullable().optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
})
export type GraphEntity = z.infer<typeof GraphEntitySchema>

/** Kdo větu vazby napsal */
export const GraphAuthorSchema = z.enum(['player', 'ai'])
export type GraphAuthor = z.infer<typeof GraphAuthorSchema>

/** Vazba mezi dvěma entitami grafu; čte se oběma směry, `fromId` = z čí strany je věta napsaná */
export const GraphLinkSchema = z.object({
  id: z.number().int(),
  fromId: z.string().min(1),
  toId: z.string().min(1),
  note: z.string(),
  by: GraphAuthorSchema,
})
export type GraphLink = z.infer<typeof GraphLinkSchema>

export const GraphSnapshotSchema = z.object({
  entities: z.array(GraphEntitySchema),
  links: z.array(GraphLinkSchema),
})
export type GraphSnapshot = z.infer<typeof GraphSnapshotSchema>

/** Původ změny grafu: hráč, nebo AI (s během generování, modulem a scénou, ze které změna vzešla) */
export const GraphOriginSchema = z.object({
  by: GraphAuthorSchema,
  sceneId: z.string().min(1).optional(),
  runId: z.string().min(1).optional(),
  moduleId: z.string().min(1).optional(),
})
export type GraphOrigin = z.infer<typeof GraphOriginSchema>

/** Druh změny grafu v historii */
export const GraphChangeOpSchema = z.enum([
  'entity.create',
  'entity.update',
  'entity.delete',
  'entity.merge',
  'link.set',
  'link.remove',
  'scene.storyline',
  'scene.location',
])
export type GraphChangeOp = z.infer<typeof GraphChangeOpSchema>

/** Pole entity, jehož změnu zapisuje `entity.update` (jedno pole na změnu) */
export const GraphEntityFieldSchema = z.enum(['name', 'aliases', 'state', 'secret', 'notes', 'status', 'parent', 'image'])
export type GraphEntityField = z.infer<typeof GraphEntityFieldSchema>

/** Důvod přeskočené změny: `newer` = hodnota pochází z pozdější scény; `player` = větu vazby napsal hráč */
export const GraphSkipReasonSchema = z.enum(['newer', 'player'])
export type GraphSkipReason = z.infer<typeof GraphSkipReasonSchema>

/**
 * Jedna změna grafu z historie (událost `graph.change` v tabulce `events`). `before` / `after` u tajemství se bez
 * odkrytí neposílají (`hidden: true`).
 */
export const GraphChangeSchema = z.object({
  /** Id události (pořadí změn) */
  id: z.number().int(),
  createdAt: z.number(),
  op: GraphChangeOpSchema,
  /** Entita, které se změna týká (u `scene.*` scéna, u `entity.merge` ponechaná entita) */
  entityId: z.string().optional(),
  linkId: z.number().int().optional(),
  /** Druhá entita (druhý konec vazby, u `entity.merge` odstraněná entita) */
  otherEntityId: z.string().optional(),
  field: GraphEntityFieldSchema.optional(),
  before: z.unknown(),
  after: z.unknown(),
  /** Hodnoty před a po jsou skryté (tajemství) */
  hidden: z.boolean().optional(),
  by: GraphAuthorSchema,
  sceneId: z.string().optional(),
  runId: z.string().optional(),
  moduleId: z.string().optional(),
  /** Změna se neprovedla (ochrana před návratem děje) */
  skipped: GraphSkipReasonSchema.optional(),
  /** Tato změna vrací změnu s daným id */
  revertOf: z.number().int().optional(),
})
export type GraphChange = z.infer<typeof GraphChangeSchema>

/** Výsledek zápisu do grafu: provedené a přeskočené změny, u založení id nové entity */
export interface GraphWriteResult {
  applied: GraphChange[]
  skipped: GraphChange[]
  entityId?: string
}

const graphText = z.string().max(20000)

/** Založení entity grafu; postava dostane jméno a příjmení z `name` (první slovo / zbytek) */
export const GraphEntityCreateInputSchema = z.object({
  kind: GraphEntityKindSchema,
  name: z.string().trim().min(1).max(100),
  aliases: z.array(z.string().trim().min(1).max(100)).max(50).optional(),
  state: graphText.optional(),
  notes: graphText.optional(),
  secret: graphText.optional(),
  image: ImageRefSchema.optional(),
  /** Jen dějová linka; výchozí `active` */
  status: StorylineStatusSchema.optional(),
  /** Jen dějová linka a místo */
  parentId: z.string().min(1).nullable().optional(),
})
export type GraphEntityCreateInput = z.infer<typeof GraphEntityCreateInputSchema>

/** Úprava entity grafu; chybějící pole zůstávají beze změny. Jméno postavy se tudy měnit nedá */
export const GraphEntityUpdateInputSchema = GraphEntityCreateInputSchema.omit({ kind: true }).partial()
export type GraphEntityUpdateInput = z.infer<typeof GraphEntityUpdateInputSchema>

export const GraphLinkInputSchema = z.object({ note: z.string().trim().max(2000) })
export type GraphLinkInput = z.infer<typeof GraphLinkInputSchema>

/** Dotaz na historii změn grafu (od nejnovější); `beforeId` = stránkování (jen změny se starším id) */
export const GraphChangesQuerySchema = z.object({
  entityId: z.string().min(1).optional(),
  sceneId: z.string().min(1).optional(),
  runId: z.string().min(1).optional(),
  beforeId: z.number().int().optional(),
  limit: z.number().int().min(1).max(500).optional(),
})
export type GraphChangesQuery = z.infer<typeof GraphChangesQuerySchema>

/**
 * GameSession = jedno reálné herní sezení (měřené stopkami). Může mít připojené scény, kterých se týkalo.
 * Slouží k přehledu, kolik času hra zabrala a jak jednotlivá sezení bavila.
 */
export const FunRatingSchema = z
  .number()
  .min(0)
  .max(10)
  .refine(v => Number.isInteger(v * 2), { message: 'Zábavnost musí být v krocích po 0,5.' })

/** Nejvyšší délka popisu herního sezení (znaky) */
export const SESSION_DESCRIPTION_MAX = 30_000

export const GameSessionSchema = z.object({
  id: z.string().min(1),
  /** Začátek sezení (ms) – datum, kdy bylo odehráno */
  startedAt: z.number(),
  /** Uložení záznamu (ms) */
  endedAt: z.number(),
  /** Čistý herní čas naměřený stopkami bez pauz (s) – původní hodnota, nikdy se nepřepisuje */
  durationSeconds: z.number().int().min(0),
  /** Ručně nastavená doba (s), když stopky neodpovídaly skutečnosti; naměřená doba zůstává v `durationSeconds` */
  customDurationSeconds: z.number().int().min(0).optional(),
  /** Zábavnost 0–10 po půl stupních */
  fun: FunRatingSchema,
  description: z.string(),
  /** Sezení obsahovalo obsah pro dospělé – erotiku a sex. V přehledu sezení se značí 🔞 */
  adult: z.boolean(),
  /** Názvy scén, kterých se sezení týkalo (v pořadí připojení) – export je může přiložit jako podklad k hodnocení */
  scenes: z.array(z.string()),
})
export type GameSession = z.infer<typeof GameSessionSchema>

export const GameSessionInputSchema = z.object({
  startedAt: z.number().int().positive(),
  durationSeconds: z.number().int().min(0),
  /** Vynechání (undefined) vlastní dobu zruší */
  customDurationSeconds: z.number().int().min(0).optional(),
  fun: FunRatingSchema,
  description: z.string().max(SESSION_DESCRIPTION_MAX).optional(),
  /** Vynechání při vytvoření = false, při úpravě = beze změny */
  adult: z.boolean().optional(),
  /** Názvy připojených scén; neexistující se vypustí. Vynechání při vytvoření = žádné, při úpravě = beze změny */
  scenes: z.array(z.string().trim().min(1)).max(200).optional(),
})
export type GameSessionInput = z.infer<typeof GameSessionInputSchema>

/** Platná doba sezení (s): vlastní, pokud je nastavená, jinak naměřená */
export function sessionDurationSeconds(session: Pick<GameSession, 'durationSeconds' | 'customDurationSeconds'>): number {
  return session.customDurationSeconds ?? session.durationSeconds
}

/** Událost stopek rozepsaného sezení: spuštění (i pokračování po pauze) nebo pauza */
export const SessionDraftEventSchema = z.object({
  type: z.enum(['start', 'pause']),
  /** Okamžik události (ms) */
  at: z.number().int().positive(),
})
export type SessionDraftEvent = z.infer<typeof SessionDraftEventSchema>

/**
 * Rozepsané (ještě neuložené) herní sezení hry. Uběhlý čas se neukládá – dopočítává se z historie
 * stopek start → pauza → start → …; končí-li historie spuštěním, stopky běží.
 */
export const SessionDraftSchema = z.object({
  events: z
    .array(SessionDraftEventSchema)
    .max(5000)
    .refine(
      events => events.every((e, i) => e.type === (i % 2 === 0 ? 'start' : 'pause') && (i === 0 || e.at >= events[i - 1].at)),
      { message: 'Historie stopek musí střídat start a pauzu a jít v čase vzestupně.' },
    ),
  fun: FunRatingSchema,
  description: z.string().max(SESSION_DESCRIPTION_MAX),
  /** Rozepsané označení „obsah pro dospělé“ (starší uložené stavy ho nemají) */
  adult: z.boolean().default(false),
  /** Názvy scén připojených k rozepsanému sezení (starší uložené stavy je nemají) */
  scenes: z.array(z.string().min(1)).max(200).default([]),
  /** Rozepsaná vlastní doba (hodiny + minuty 0–60); chybí = platí naměřená doba stopek */
  customDuration: z
    .object({ hours: z.number().int().min(0).max(999), minutes: z.number().int().min(0).max(60) })
    .optional(),
})
export type SessionDraft = z.infer<typeof SessionDraftSchema>

/** Odpověď / tělo `…/session-draft`; `draft: null` = žádné rozepsané sezení */
export interface SessionDraftResponse {
  draft: SessionDraft | null
}

/** Čistý čas rozepsaného sezení (ms) dopočítaný z historie stopek; běžící úsek se počítá do `now` */
export function sessionDraftElapsedMs(events: readonly SessionDraftEvent[], now: number): number {
  let total = 0
  for (let i = 0; i < events.length; i += 2) {
    const end = i + 1 < events.length ? events[i + 1].at : now
    total += Math.max(0, end - events[i].at)
  }
  return total
}

/** Začátek aktuálně běžícího úseku stopek (ms); null = stopky stojí nebo jsou v pauze */
export function sessionDraftRunningSince(events: readonly SessionDraftEvent[]): number | null {
  const last = events.at(-1)
  return last?.type === 'start' ? last.at : null
}

/** Řetězec rodičů místa od kořene k místu samotnému (breadcrumb); cyklus/chybějící rodič řetězec ukončí */
export function locationPath(location: StoryLocation, all: readonly StoryLocation[]): StoryLocation[] {
  const chain: StoryLocation[] = [location]
  const seen = new Set<string>([location.id])
  let cursor: StoryLocation | undefined = location
  while (cursor?.parentLocation) {
    const parentTitle: string = cursor.parentLocation
    const parent = all.find(l => l.title === parentTitle)
    if (!parent || seen.has(parent.id)) break
    seen.add(parent.id)
    chain.unshift(parent)
    cursor = parent
  }
  return chain
}

export const StoryEntrySchema = z.object({
  id: z.string().min(1),
  /** null = vypravěč */
  characterName: z.string().nullable(),
  /** Jméno vypravěče kampaně (jen u záznamů vypravěče; při uložení se bere vždy aktuální jméno vypravěče kampaně) */
  narratorName: z.string().nullable().optional(),
  text: z.string(),
  timestamp: z.number(),
  /** Text je víceřádkový markdown */
  markdown: z.boolean().optional(),
  /**
   * Druh záznamu; chybí = replika příběhu. Ostatní druhy nejsou součástí příběhu (AI je v přepisu nedostává, do exportu
   * nejdou) a `characterName` i `narratorName` mají null:
   * - `background` = změna obrázku na pozadí hrané scény: `text` je `ImageRef` (asset z knihovny nebo URL) a platí od
   *   tohoto místa do další změny pozadí / konce scény; nad první změnou platí obrázek scény
   */
  kind: z.enum(['background']).optional(),
  /** Text vygenerovala AI */
  ai: z.boolean().optional(),
  /** Neposílat AI: hráč text ve scéně vidí, ale do přepisu pro AI (vypravěč, shrnutí, graf…) nejde – např. tabulka možností */
  noAi: z.boolean().optional(),
})
export type StoryEntry = z.infer<typeof StoryEntrySchema>

export const GameDetailSchema = z.object({
  meta: GameMetaSchema,
  setup: GameSetupSchema,
  scenes: z.array(SceneMetaSchema),
  locations: z.array(StoryLocationSchema),
  /** Poznámkové listy hry (bez obsahu – ten se načítá zvlášť) */
  notes: z.array(NoteSchema),
})
export type GameDetail = z.infer<typeof GameDetailSchema>

// --- API request DTO ---

export const CreateGameRequestSchema = z.object({ name: z.string().trim().min(1).max(100) })
export type CreateGameRequest = z.infer<typeof CreateGameRequestSchema>

export const RenameGameRequestSchema = z.object({ name: z.string().trim().min(1).max(100) })
export type RenameGameRequest = z.infer<typeof RenameGameRequestSchema>

export const CreateSceneRequestSchema = SceneInputSchema
export type CreateSceneRequest = SceneInput

/** Druh obrázku; `illustration` = obrázek v textu prózy, `texture` = textura pod textem prózy */
export const AssetKindSchema = z.enum(['portrait', 'background', 'narrator', 'scene', 'location', 'illustration', 'texture'])
export type AssetKind = z.infer<typeof AssetKindSchema>

export const AssetFromUrlRequestSchema = z.object({
  kind: AssetKindSchema,
  url: z.url(),
  /** Celé jméno postavy (portrait), jméno vypravěče (narrator), název scény (scene) či místa (location) – určuje název souboru */
  ownerName: z.string().optional(),
})
export type AssetFromUrlRequest = z.infer<typeof AssetFromUrlRequestSchema>

export const AssetResponseSchema = z.object({ path: z.string().min(1) })
export type AssetResponse = z.infer<typeof AssetResponseSchema>

export const ApiErrorSchema = z.object({ error: z.string() })
export type ApiError = z.infer<typeof ApiErrorSchema>

/** Odpověď `POST /api/games/:game/scenes/:scene/summary` – AI shrnutí děje scény (neukládá se, FE ho vloží do dialogu scény) */
export const SceneSummaryResponseSchema = z.object({
  summary: z.string(),
  /**
   * Nový název scény místo výchozího „Scéna N“ – z úvodního nadpisu H1 prózy, jinak návrh AI. Null = scéna má vlastní
   * název (nebo ho AI nenavrhla) a nemá se měnit. Hromadné doplnění ho rovnou uloží, dialog scény ho předvyplní.
   */
  title: z.string().nullable(),
  /** Surová odpověď modelu (pro ladění promptu) */
  raw: z.string(),
})
export type SceneSummaryResponse = z.infer<typeof SceneSummaryResponseSchema>

/** Maximální délka názvu scény (viz SceneInputSchema) */
export const SCENE_TITLE_MAX = 100

/** Výchozí název nové scény „Scéna N“ – takovou scénu AI shrnutí zároveň pojmenuje */
export function isDefaultSceneTitle(title: string): boolean {
  return /^scéna\s+\d+$/i.test(title.trim())
}

/** Uklidí navržený název scény (mezery, uvozovky, délka); prázdný nebo opět výchozí „Scéna N“ → null */
export function cleanSceneTitle(raw: string): string | null {
  let title = raw.replace(/\s+/g, ' ').trim().replace(/^["'„“”«»]+|["'„“”«»]+$/g, '').trim()
  if (title.length > SCENE_TITLE_MAX) title = title.slice(0, SCENE_TITLE_MAX).trim()
  return title && !isDefaultSceneTitle(title) ? title : null
}

/**
 * Text nadpisu H1, pokud je prvním textem dokumentu prózy (obrázky, zvuky, oddělovače a prázdné odstavce před ním
 * se přeskočí). Když dokument začíná jiným textem nebo jiným nadpisem, vrací null.
 */
export function proseLeadingHeading(doc: ProseDoc | null): string | null {
  const text = (node: ProseNode): string =>
    node.type === 'text' ? (node.text ?? '') : node.type === 'hardBreak' ? ' ' : (node.content ?? []).map(text).join('')
  for (const node of doc?.content ?? []) {
    const content = text(node).trim()
    if (!content) continue
    return node.type === 'heading' && node.attrs?.level === 1 ? cleanSceneTitle(content) : null
  }
  return null
}

/**
 * Tělo `POST /api/games/:game/scenes/:scene/prose/ai`.
 * `continue`: pokyn autora, BE si vezme dosavadní text scény z úložiště a model napíše pokračování.
 * `rewrite`: FE pošle markdown upravovaného úseku (`selection`) a text před/za ním jako kontext (`before`/`after`, prázdné
 * při úpravě celého textu); `previous` = předchozí pokus modelu, který autorovi nevyhověl (při „Přepracovat“).
 */
export const ProseAiRequestSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('continue'),
    prompt: z.string().trim().min(1).max(20000),
    /** Poslat AI postavy scény (jména a popisy); chybí = neposílat */
    characters: z.boolean().optional(),
  }),
  z.object({
    mode: z.literal('rewrite'),
    prompt: z.string().trim().min(1).max(20000),
    selection: z.string().trim().min(1).max(500000),
    before: z.string().max(500000),
    after: z.string().max(500000),
    previous: z.string().max(500000).optional(),
    /** Poslat AI postavy scény (jména a popisy); chybí = neposílat */
    characters: z.boolean().optional(),
  }),
])
export type ProseAiRequest = z.infer<typeof ProseAiRequestSchema>

/** Odpověď – text od modelu (markdown; pokračování k připsání na konec, nebo nový úsek místo `selection`) a aktualizovaná historie scény */
export const ProseAiResponseSchema = z.object({
  text: z.string(),
  prompts: z.array(ProsePromptEntrySchema),
  /** Běh se stopou (co odešlo AI a co přišlo zpět) v záznamech běhů generování – `module_id = 'core'` */
  runId: z.string(),
})
export type ProseAiResponse = z.infer<typeof ProseAiResponseSchema>

/**
 * Tělo `POST /api/games/:game/scenes/:scene/correction` – ruční jazyková korekce celé scény. FE pošle text scény
 * rozdělený na bloky (próza: bloky dokumentu jako markdown bez obrázků a tabulek; hra: repliky). `label` = mluvčí
 * repliky (korektor ho dostane jako `**Jméno**:` kvůli souvislostem, ale nesmí ho měnit). `segment` (próza) = číslo souvislého
 * úseku textu: bloky se stejným číslem leží v dokumentu hned za sebou (bez obrázku, tabulky… mezi nimi) – literární revize
 * (`rewrite`) takový úsek přepisuje jako celek a smí v něm měnit počet odstavců.
 */
export const SceneCorrectionRequestSchema = z.object({
  blocks: z.array(z.object({
    text: z.string().max(200_000),
    label: z.string().max(200).optional(),
    segment: z.number().int().min(0).optional(),
  })).max(20_000),
})
export type SceneCorrectionRequest = z.infer<typeof SceneCorrectionRequestSchema>

/** Úsek prózy přepsaný literární revizí jako celek: bloky `from`..`to` (indexy z požadavku, včetně) nahradí `text` */
export const SceneCorrectionGroupSchema = z.object({
  from: z.number().int().min(0),
  to: z.number().int().min(0),
  text: z.string(),
})
export type SceneCorrectionGroup = z.infer<typeof SceneCorrectionGroupSchema>

/**
 * Odpověď korekce scény – opravené bloky ve stejném pořadí (nezměněný blok = přesně původní text); nic se neukládá.
 * Literární revize prózy (bloky se `segment`) vrací změny v `groups` a `blocks` nechává původní.
 */
export const SceneCorrectionResponseSchema = z.object({
  blocks: z.array(z.string()),
  /** Změněné úseky prózy z literární revize (jen u bloků se `segment`) */
  groups: z.array(SceneCorrectionGroupSchema).optional(),
  /** Počet bloků, které se opravit nepodařilo (zůstal původní text) */
  failed: z.number().int(),
  /** Důvody selhání (bez duplicit) */
  errors: z.array(z.string()),
})
export type SceneCorrectionResponse = z.infer<typeof SceneCorrectionResponseSchema>

/**
 * Tělo `POST /api/games/:game/scenes/:scene/image-prompt` – AI připraví prompt pro generátor obrázků (Midjourney)
 * podle zadání hráče; volitelně z přiloženého shrnutí aktuální / předchozí scény vytáhne vizuální detaily.
 */
export const ImagePromptRequestSchema = z.object({
  request: z.string().trim().min(1).max(4000),
  /** Přiložit shrnutí aktuální scény (když nějaké má) */
  includeCurrentSummary: z.boolean(),
  /** Přiložit shrnutí nejbližší předchozí scény, která ho má (viz `previousSceneWithSummary`) */
  includePreviousSummary: z.boolean(),
})
export type ImagePromptRequest = z.infer<typeof ImagePromptRequestSchema>

export const ImagePromptResponseSchema = z.object({ prompt: z.string() })
export type ImagePromptResponse = z.infer<typeof ImagePromptResponseSchema>

/** Nejbližší předchozí scéna (podle pořadí), která má neprázdné shrnutí – prázdné a mimo příběh se přeskakují; null = žádná taková */
export function previousSceneWithSummary<T extends Pick<SceneMeta, 'id' | 'order' | 'summary'> & { offStory?: boolean }>(scenes: readonly T[], scene: Pick<SceneMeta, 'id' | 'order'>): T | null {
  let best: T | null = null
  for (const s of scenes) {
    if (s.id === scene.id || s.order >= scene.order || !s.summary.trim() || s.offStory) continue
    if (!best || s.order > best.order) best = s
  }
  return best
}

/** Tělo `POST /api/games/:game/scenes/:scene/import` – přepis odehraného textu (např. z Notionu) ve tvaru `**Jméno**: text` */
export const SceneImportRequestSchema = z.object({
  text: z.string().min(1).max(500000),
  /** Rozhodnutí nejednoznačných jmen z předchozího pokusu: jméno v textu → celé jméno zvolené postavy */
  resolutions: z.record(z.string(), z.string()).optional(),
})
export type SceneImportRequest = z.infer<typeof SceneImportRequestSchema>

/** Jméno mluvčího v přepisu, které odpovídá více postavám hry (stejné křestní jméno nebo přezdívka) */
export const SceneImportAmbiguitySchema = z.object({
  /** Jméno tak, jak je v textu */
  name: z.string(),
  /** Celá jména postav, které přicházejí v úvahu */
  candidates: z.array(z.string()),
})
export type SceneImportAmbiguity = z.infer<typeof SceneImportAmbiguitySchema>

/**
 * Odpověď importu přepisu – záznamy připsané na konec scény (už uložené) a postavy hry, které import do scény doplnil.
 * Když `ambiguous` není prázdné, nic se neuložilo: FE nechá hráče vybrat postavy a pošle požadavek znovu s `resolutions`.
 */
export const SceneImportResponseSchema = z.object({
  entries: z.array(StoryEntrySchema),
  addedCharacters: z.array(z.string()),
  ambiguous: z.array(SceneImportAmbiguitySchema),
})
export type SceneImportResponse = z.infer<typeof SceneImportResponseSchema>

/** Odpověď `GET /api/games/:game/rules-prompt` – kompletní sekce o kostkách a pravidlech, jak ji dostává AI (pro textový export hry) */
export const RulesPromptResponseSchema = z.object({
  /** `prompts/rules-prompt.md` + `## Herní pravidla pod příběhem` s popisem pravidel hry */
  text: z.string(),
})
export type RulesPromptResponse = z.infer<typeof RulesPromptResponseSchema>

// ---------- složka s hrami (vault) ----------

/** Odpověď `GET /api/vault` a `PUT /api/vault` – aktuálně otevřená složka s hrami */
export const VaultInfoSchema = z.object({
  /** Absolutní cesta ke složce s hrami, kterou BE právě používá */
  path: z.string().min(1),
  /** Výchozí cesta z konfigurace BE (VAULT_PATH) */
  defaultPath: z.string().min(1),
  /** Umí BE otevřít nativní dialog pro výběr složky / souboru? (jen Windows) */
  nativeDialogs: z.boolean(),
})
export type VaultInfo = z.infer<typeof VaultInfoSchema>

export const SetVaultRequestSchema = z.object({
  path: z.string().trim().min(1),
  /** Vytvořit složku, pokud neexistuje */
  create: z.boolean().optional(),
})
export type SetVaultRequest = z.infer<typeof SetVaultRequestSchema>

// ---------- nativní dialogy ----------

export const PickFolderRequestSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  initialPath: z.string().trim().min(1).optional(),
})
export type PickFolderRequest = z.infer<typeof PickFolderRequestSchema>

export const PickSaveFileRequestSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  fileName: z.string().trim().min(1).max(255),
  initialDir: z.string().trim().min(1).optional(),
  extension: z.string().trim().regex(/^[a-z0-9]+$/i).optional(),
})
export type PickSaveFileRequest = z.infer<typeof PickSaveFileRequestSchema>

/** Vybraná cesta; null = uživatel dialog zrušil */
export const PickResponseSchema = z.object({ path: z.string().nullable() })
export type PickResponse = z.infer<typeof PickResponseSchema>

// ---------- záloha hry ----------

export const BackupGameRequestSchema = z.object({
  /** Absolutní cesta k cílovému .zip souboru */
  targetPath: z.string().trim().min(1),
})
export type BackupGameRequest = z.infer<typeof BackupGameRequestSchema>

export const BackupGameResponseSchema = z.object({ path: z.string().min(1), bytes: z.number().int().nonnegative() })
export type BackupGameResponse = z.infer<typeof BackupGameResponseSchema>

/** Nastavení vzhledu FE čtená z `solo-rpg-be/.env` (`GET /api/ui-config`) */
export const UiConfigSchema = z.object({
  /** Ukazovat v interaktivním pohledu při zvětšování obrázku procenta (UI_SHOW_ZOOM_PERCENT) */
  showZoomPercent: z.boolean(),
})
export type UiConfig = z.infer<typeof UiConfigSchema>

// ---------- AI provideři a AI kampaně ----------

/**
 * Provideři AI jsou dané natvrdo v aplikaci (připojení, formát API); API klíče zůstávají v `solo-rpg-be/.env`
 * a na FE se nikdy neposílají. Z providerů si hráč v každé kampani skládá vlastní „AI“ (viz `GameAi`).
 */
export const AiProviderIdSchema = z.enum(['openrouter', 'mistral', 'venice', 'elevenlabs'])
export type AiProviderId = z.infer<typeof AiProviderIdSchema>

/** Druh AI: `text` = jazykový model (chat), `speech` = převod textu na řeč (hlas) */
export const AiKindSchema = z.enum(['text', 'speech'])
export type AiKind = z.infer<typeof AiKindSchema>

/** Jaký druh AI který provider poskytuje */
export const AI_PROVIDER_KINDS: Record<AiProviderId, AiKind> = {
  openrouter: 'text',
  mistral: 'text',
  venice: 'text',
  elevenlabs: 'speech',
}

/** Informace o providerovi (`GET /api/ai/providers`) */
export const AiProviderInfoSchema = z.object({
  id: AiProviderIdSchema,
  kind: AiKindSchema,
  label: z.string(),
  description: z.string(),
  /** Adresa API providera (daná natvrdo, jen pro zobrazení) */
  baseUrl: z.string(),
  /** Název env proměnné s API klíčem v `solo-rpg-be/.env` */
  apiKeyEnv: z.string(),
  /** Je API klíč vyplněný? (samotný klíč se neposílá) */
  hasApiKey: z.boolean(),
  /** Model předvyplněný při volbě tohoto providera u nové AI – z `.env`, jinak vestavěný */
  defaultModel: z.string(),
  /** Stránka s katalogem modelů providera */
  modelsUrl: z.string(),
})
export type AiProviderInfo = z.infer<typeof AiProviderInfoSchema>

/**
 * „AI“ kampaně = pojmenovaná kombinace providera a modelu, kterou si hráč v kampani vytvoří a pak ji přiřazuje
 * jednotlivým použitím (vypravěč, shrnutí, korekce…). Textová AI generuje text, hlasová (`kind: 'speech'`) převádí
 * text na řeč zvoleným hlasem; použití jádra jsou všechna textová, moduly mohou mít i hlasová (`ModuleAiUsage.kind`).
 */
export const GameAiSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(60),
  /** Druh AI; chybí = textová (nastavení z doby před hlasovými AI) – čti přes `aiKindOf` */
  kind: AiKindSchema.optional(),
  /** Hráč označil, že tato AI zvládne necenzurovaný obsah – je na něm, aby zvolil model, který ho opravdu umožňuje */
  uncensored: z.boolean(),
  provider: AiProviderIdSchema,
  /** Model (id v katalogu providera) */
  model: z.string().trim().min(1).max(200),
  /** Hlas hlasové AI (id a jméno z katalogu hlasů providera); textová AI ho nemá */
  voice: z.object({ id: z.string().trim().min(1).max(100), name: z.string().trim().max(100) }).optional(),
})
export type GameAi = z.infer<typeof GameAiSchema>

/** Druh AI kampaně (uložené AI bez `kind` jsou textové) */
export const aiKindOf = (ai: Pick<GameAi, 'kind'>): AiKind => ai.kind ?? 'text'

/**
 * K čemu aplikace AI používá – každému použití je v kampani přiřazena jedna AI.
 * `narrator` = výchozí AI pro moduly, které nemají vlastní přiřazení (fallback jejich použití), `summary` = shrnutí scén,
 * `prose` = pokračování a přepis prózy; varianta `-adult` platí pro scény označené jako obsah pro dospělé
 * (`SceneMeta.adult`, výběr dělá `aiUsageForScene`).
 * `correction` (jazyková korekce) a `image-prompt` (prompt pro Midjourney) mají jednu AI pro všechny scény.
 */
export const AiUsageSchema = z.enum(['narrator', 'narrator-adult', 'summary', 'summary-adult', 'prose', 'prose-adult', 'correction', 'image-prompt'])
export type AiUsage = z.infer<typeof AiUsageSchema>
export const AI_USAGES: readonly AiUsage[] = AiUsageSchema.options

/** Použití, která mají zvláštní AI pro scény 🔞 */
export type SceneAiUsage = 'narrator' | 'summary' | 'prose'

/** Použití AI pro konkrétní scénu: 🔞 scéna → varianta `-adult`, ostatní → základní */
export const aiUsageForScene = (usage: SceneAiUsage, scene: { adult: boolean }): AiUsage => (scene.adult ? `${usage}-adult` : usage)

/** Nastavení AI kampaně (`GET/PUT /api/games/:game/ai`) */
export const GameAiConfigSchema = z.object({
  ais: z.array(GameAiSchema).min(1).max(30),
  /** Použití → id AI z `ais` */
  usage: z.record(AiUsageSchema, z.string().min(1)),
  /**
   * Použití AI moduly (`'<moduleId>:<key>'` → id AI z `ais`); nepřiřazené použití modulu dostane AI přiřazenou
   * jeho `fallback` použití jádra (docs/ARCHITECTURE_MODULES.md §7)
   */
  moduleUsage: z.record(z.string(), z.string().min(1)).default({}),
  /** Zapnutá jazyková korekce textů od AI (použití `correction`) */
  correctionEnabled: z.boolean(),
  /**
   * Sestavovač kontextu pro generátory = id modulu s `contextBuilder` (docs/ARCHITECTURE_AI_GENERATION.md §5.2);
   * null = žádný. Platí, jen když modul existuje a je v kampani zapnutý; neznámé id se zachová.
   */
  contextBuilder: z.string().min(1).nullable().default(null),
  /** Zadání kampaně pro AI – přikládá se ke každému běhu generování (§5a); prázdné = žádný blok */
  generationBrief: z.string().max(20000).default(''),
  /**
   * Výchozí AI, které kampaň už jednou dostala (`upgradeGameAiConfig`) – hráčem smazaná se znovu nedoplní.
   * Dnes `speech` (ženská hlasová AI) a `speech-male` (mužská hlasová AI).
   */
  seededAis: z.array(z.string().min(1).max(64)).max(50).default([]),
})
export type GameAiConfig = z.infer<typeof GameAiConfigSchema>

const DEFAULT_UNCENSORED_AI_ID = 'uncensored'
const DEFAULT_RESTRICTED_AI_ID = 'restricted'
const DEFAULT_IMAGE_PROMPT_AI_ID = 'image-prompt'
const DEFAULT_SPEECH_AI_ID = 'speech'
const DEFAULT_MALE_SPEECH_AI_ID = 'speech-male'
/** Jméno, které měla výchozí (ženská) hlasová AI dřív – nepřejmenovaná se přejmenuje (`upgradeGameAiConfig`) */
const OLD_SPEECH_AI_NAME = 'Hlasová AI'

/** Výchozí AI pro přípravu promptů obrázků – levnější model, stačí na krátký anglický prompt */
const defaultImagePromptAi = (): GameAi => ({ id: DEFAULT_IMAGE_PROMPT_AI_ID, name: 'AI pro prompty obrázků', uncensored: false, provider: 'openrouter', model: 'openai/gpt-6-luna' })

/** Výchozí ženská hlasová AI: ElevenLabs v4 (nejnovější model), hlas ElevenLabs „Jessica“ */
const defaultSpeechAi = (): GameAi => ({
  id: DEFAULT_SPEECH_AI_ID,
  name: 'Ženská hlasová AI',
  kind: 'speech',
  uncensored: false,
  provider: 'elevenlabs',
  model: 'eleven_v4',
  voice: { id: 'cgSgspJ2msm6clMCkdW9', name: 'Jessica - Playful, Bright, Warm' },
})

/** Výchozí mužská hlasová AI: ElevenLabs v4, hlas ElevenLabs „Chris“ */
const defaultMaleSpeechAi = (): GameAi => ({
  id: DEFAULT_MALE_SPEECH_AI_ID,
  name: 'Mužská hlasová AI',
  kind: 'speech',
  uncensored: false,
  provider: 'elevenlabs',
  model: 'eleven_v4',
  voice: { id: 'iP95p4xoKVk53GoZ742B', name: 'Chris - Charming, Down-to-Earth' },
})

/** Výchozí AI, které se do uložené kampaně doplní jednou (podle `seededAis`) */
const SEEDED_AIS: ReadonlyArray<() => GameAi> = [defaultSpeechAi, defaultMaleSpeechAi]

/**
 * Výchozí nastavení AI nové kampaně (a kampaně, která ještě žádné AI nemá): AI s restrikcemi (lepší a rychlejší) pro
 * všechno v běžných scénách a pro korekci, necenzurovaná AI jen pro scény s obsahem pro dospělé, AI pro prompty
 * obrázků a ženská a mužská hlasová AI.
 */
export function defaultGameAiConfig(): GameAiConfig {
  return {
    ais: [
      { id: DEFAULT_UNCENSORED_AI_ID, name: 'Necenzurovaná AI', uncensored: true, provider: 'venice', model: 'deepseek-v4-1-flash-1017-uncensored' },
      { id: DEFAULT_RESTRICTED_AI_ID, name: 'AI s restrikcemi', uncensored: false, provider: 'openrouter', model: 'openai/gpt-6.2-sol' },
      defaultImagePromptAi(),
      defaultSpeechAi(),
      defaultMaleSpeechAi(),
    ],
    usage: {
      narrator: DEFAULT_RESTRICTED_AI_ID,
      'narrator-adult': DEFAULT_UNCENSORED_AI_ID,
      summary: DEFAULT_RESTRICTED_AI_ID,
      'summary-adult': DEFAULT_UNCENSORED_AI_ID,
      prose: DEFAULT_RESTRICTED_AI_ID,
      'prose-adult': DEFAULT_UNCENSORED_AI_ID,
      correction: DEFAULT_RESTRICTED_AI_ID,
      'image-prompt': DEFAULT_IMAGE_PROMPT_AI_ID,
    },
    moduleUsage: {},
    correctionEnabled: false,
    contextBuilder: null,
    generationBrief: '',
    seededAis: SEEDED_AIS.map(ai => ai().id),
  }
}

/** Existuje už AI se stejným id nebo jménem jako `target`? Vrací ji */
const findSameAi = (ais: unknown[], target: GameAi): { id?: unknown } | undefined =>
  ais.find(a => {
    const ai = a as { id?: unknown; name?: unknown } | null
    return ai?.id === target.id || (typeof ai?.name === 'string' && ai.name.trim().toLocaleLowerCase('cs') === target.name.toLocaleLowerCase('cs'))
  }) as { id?: unknown } | undefined

/**
 * Doplní do uloženého nastavení použití, která přibyla později, aby kvůli nim uložené nastavení nepropadlo na výchozí:
 * - `summary-adult` převezme AI, která dosud shrnovala všechny scény (`summary`);
 * - `narrator-adult` a `prose-adult` vzniknou rozdělením dosud jediné AI na běžné a 🔞 scény: necenzurovaná AI zůstane
 *   u 🔞 scén a běžné převezme AI pro shrnutí běžných scén; jiná zůstane u běžných a 🔞 scény převezme AI pro shrnutí 🔞;
 * - `image-prompt` dostane nově přidanou výchozí „AI pro prompty obrázků“ (když už AI s tím id nebo jménem existuje,
 *   použije se ta; když je seznam AI plný, převezme ho AI korekce);
 * - zruší se zaniklé použití `context` (výběr kontextových scén je dnes použitím modulu);
 * - jednou (podle `seededAis`) doplní výchozí hlasové AI (ženskou a mužskou), pokud AI se stejným id nebo jménem ještě
 *   nemá a seznam není plný – když ji hráč smaže, už se nevrátí;
 * - výchozí hlasovou AI se starým jménem „Hlasová AI“ přejmenuje na „Ženská hlasová AI“ (jméno, které hráč změnil, nechá).
 * Jiný než očekávaný tvar vrací beze změny.
 */
export function upgradeGameAiConfig(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return raw
  const { usage, ais, seededAis } = raw as { usage?: unknown; ais?: unknown; seededAis?: unknown }
  if (!usage || typeof usage !== 'object' || !Array.isArray(ais)) return raw
  const removed = 'context' in usage
  const current = { ...(usage as Record<string, unknown>) }
  delete current.context
  const added: Record<string, unknown> = {}
  let nextAis: unknown[] = ais
  if (current['summary-adult'] === undefined && current.summary !== undefined) added['summary-adult'] = current.summary
  const uncensoredIds = ais.filter(a => (a as { uncensored?: unknown } | null)?.uncensored === true).map(a => (a as { id?: unknown }).id)
  for (const key of ['narrator', 'prose'] as const) {
    const single = current[key]
    if (single === undefined || current[`${key}-adult`] !== undefined) continue
    if (uncensoredIds.includes(single)) {
      added[`${key}-adult`] = single
      if (current.summary !== undefined) added[key] = current.summary
    } else added[`${key}-adult`] = current['summary-adult'] ?? added['summary-adult'] ?? single
  }
  if (current['image-prompt'] === undefined) {
    const imageAi = defaultImagePromptAi()
    const existing = findSameAi(ais, imageAi)
    if (existing && typeof existing.id === 'string') added['image-prompt'] = existing.id
    else if (ais.length < 30) {
      nextAis = [...ais, imageAi]
      added['image-prompt'] = imageAi.id
    } else if (current.correction !== undefined) added['image-prompt'] = current.correction
  }
  const renamed = nextAis.some(a => {
    const ai = a as { id?: unknown; name?: unknown } | null
    return ai?.id === DEFAULT_SPEECH_AI_ID && ai.name === OLD_SPEECH_AI_NAME
  })
  if (renamed) {
    nextAis = nextAis.map(a => ((a as { id?: unknown }).id === DEFAULT_SPEECH_AI_ID ? { ...(a as object), name: defaultSpeechAi().name } : a))
  }
  const seeded = Array.isArray(seededAis) ? seededAis : []
  const toSeed = SEEDED_AIS.map(create => create()).filter(ai => !seeded.includes(ai.id))
  for (const ai of toSeed) {
    if (!findSameAi(nextAis, ai) && nextAis.length < 30) nextAis = [...nextAis, ai]
  }
  if (Object.keys(added).length === 0 && !removed && !renamed && toSeed.length === 0) return raw
  return {
    ...raw,
    ais: nextAis,
    usage: { ...current, ...added },
    ...(toSeed.length ? { seededAis: [...seeded, ...toSeed.map(ai => ai.id)] } : {}),
  }
}

/** Kontrola vazeb, které schéma nepohlídá; vrací hlášku pro uživatele, nebo null = v pořádku */
export function validateGameAiConfig(config: GameAiConfig): string | null {
  const ids = new Set<string>()
  const names = new Set<string>()
  for (const ai of config.ais) {
    if (ids.has(ai.id)) return `AI „${ai.name}“ má stejné id jako jiná AI.`
    ids.add(ai.id)
    const key = ai.name.trim().toLocaleLowerCase('cs')
    if (names.has(key)) return `AI se jménem „${ai.name.trim()}“ už existuje. Zvol jiné jméno.`
    names.add(key)
    const kind = aiKindOf(ai)
    if (AI_PROVIDER_KINDS[ai.provider] !== kind) {
      return kind === 'speech' ? `Hlasová AI „${ai.name}“ potřebuje providera pro převod textu na řeč.` : `Textová AI „${ai.name}“ nemůže používat providera pro převod textu na řeč.`
    }
    if (kind === 'speech' && !ai.voice) return `Hlasová AI „${ai.name}“ nemá vybraný hlas.`
  }
  const speechIds = new Set(config.ais.filter(ai => aiKindOf(ai) === 'speech').map(ai => ai.id))
  for (const usage of AI_USAGES) {
    if (!ids.has(config.usage[usage])) return 'Některé použití odkazuje na AI, která neexistuje – AI, která se používá, nejde smazat.'
    if (speechIds.has(config.usage[usage])) return 'Hlasovou AI nejde přiřadit použití, které generuje text.'
  }
  for (const aiId of Object.values(config.moduleUsage)) {
    if (!ids.has(aiId)) return 'Některé použití modulu odkazuje na AI, která neexistuje – AI, která se používá, nejde smazat.'
    // Druh použití modulu zná jen manifest modulu (textové i hlasové) – přiřazení jiného druhu BE bere jako nepřiřazené
  }
  return null
}

/** Zahodí přiřazení použití modulů na AI, která v seznamu není (§7: taková přiřazení propadnou na `fallback`) */
export function pruneModuleUsage(config: GameAiConfig): GameAiConfig {
  const ids = new Set(config.ais.map(ai => ai.id))
  const entries = Object.entries(config.moduleUsage)
  const kept = entries.filter(([, aiId]) => ids.has(aiId))
  return kept.length === entries.length ? config : { ...config, moduleUsage: Object.fromEntries(kept) }
}

/**
 * Která použití danou AI mají přiřazenou (AI, která se používá, nejde smazat): použití jádra (`AiUsage`)
 * a použití modulů (`'<moduleId>:<key>'`)
 */
export function usagesOfAi(config: GameAiConfig, aiId: string): string[] {
  const core: string[] = AI_USAGES.filter(usage => config.usage[usage] === aiId)
  return [...core, ...Object.keys(config.moduleUsage).filter(key => config.moduleUsage[key] === aiId)]
}
/** Model z katalogu providera (`GET /api/ai/providers/:id/models`) */
export const AiModelInfoSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  /** Velikost kontextového okna v tokenech; null = provider ji neuvádí */
  contextLength: z.number().nullable(),
})
export type AiModelInfo = z.infer<typeof AiModelInfoSchema>

/** Hlas z katalogu hlasové AI (`GET /api/ai/providers/:id/voices`) */
export const AiVoiceInfoSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  /** Původ hlasu u providera (ElevenLabs: `premade`, `cloned`, `generated`, `professional`…); null = neuvádí */
  category: z.string().nullable(),
  description: z.string().nullable(),
  /** Štítky providera (pohlaví, věk, přízvuk, použití…) */
  labels: z.record(z.string(), z.string()),
  /** Ukázka hlasu (adresa u providera); null = není */
  previewUrl: z.string().nullable(),
})
export type AiVoiceInfo = z.infer<typeof AiVoiceInfoSchema>

/** Nejdelší text pro vyzkoušení hlasové AI – zkouška nemá zbytečně utrácet kredity */
export const SPEECH_TEST_MAX_CHARS = 500

/** Vyzkoušení hlasové AI v jejím dialogu (`POST /api/ai/speech/test`, odpověď = zvuk) – nic se neukládá */
export const SpeechTestRequestSchema = z.object({
  provider: AiProviderIdSchema,
  model: z.string().trim().min(1).max(200),
  voiceId: z.string().trim().min(1).max(100),
  text: z.string().trim().min(1).max(SPEECH_TEST_MAX_CHARS),
  /** Kampaň, ze které se zkouší – jen do historie AI požadavků */
  game: z.string().optional(),
})
export type SpeechTestRequest = z.infer<typeof SpeechTestRequestSchema>

/** K čemu požadavek na AI sloužil: účel jádra, nebo použití modulu `module:<moduleId>:<key>` */
export const AiRequestPurposeSchema = z.union([
  z.enum(['narrator', 'summary', 'prose', 'prose-rewrite', 'correction', 'image-prompt', 'speech-test']),
  z.templateLiteral(['module:', z.string()]),
])
export type AiRequestPurpose = z.infer<typeof AiRequestPurposeSchema>

/** Jeden požadavek na AI v historii (metadata; text odpovědi jen u neúspěšných požadavků) */
export const AiRequestSchema = z.object({
  id: z.number().int(),
  /** Čas odeslání (ms) */
  createdAt: z.number(),
  provider: z.string(),
  model: z.string(),
  purpose: z.string(),
  game: z.string().nullable(),
  scene: z.string().nullable(),
  /** `error` = požadavek selhal (síť, chyba providera); `rejected` = odpověď přišla, ale nešla použít (odmítnutí, nečekaná podoba) */
  status: z.enum(['ok', 'error', 'rejected']),
  error: z.string().nullable(),
  /** Celá odpověď providera / modelu u neúspěšného požadavku; u úspěšného null */
  responseText: z.string().nullable(),
  durationMs: z.number(),
  /** Spotřeba hlášená providerem; null = neuvedl ji */
  promptTokens: z.number().nullable(),
  completionTokens: z.number().nullable(),
  /** Část výstupních tokenů spotřebovaná uvažováním modelu */
  reasoningTokens: z.number().nullable(),
  /** Cena v USD hlášená providerem; null = provider cenu neposílá */
  costUsd: z.number().nullable(),
  maxTokens: z.number(),
  promptChars: z.number(),
  responseChars: z.number(),
  /** Běh generování, ke kterému požadavek patří (stopa: `GET /api/games/:game/generation/runs/:id`); null = jiný požadavek */
  generationRunId: z.string().nullable(),
})
export type AiRequest = z.infer<typeof AiRequestSchema>

// --- AI generování (docs/ARCHITECTURE_AI_GENERATION.md) ---

/** Sekce kontextu od sestavovače kontextu (§5.1) */
export const ContextSectionSchema = z.object({
  id: z.string(),
  title: z.string(),
  markdown: z.string(),
})
export type ContextSection = z.infer<typeof ContextSectionSchema>

/** Z čeho kontext vznikl – čitelně do stopy a UI (§5.1) */
export const ContextSourceSchema = z.object({
  /** `scene-summary`, `note`, … – volný řetězec builderu */
  kind: z.string(),
  /** Id entity, pokud zdroj nějakou je */
  entityId: z.string().optional(),
  label: z.string(),
})
export type ContextSource = z.infer<typeof ContextSourceSchema>

/** Zpráva odeslaná AI tak, jak je ve stopě běhu */
export const GenerationMessageSchema = z.object({
  role: z.enum(['system', 'user', 'assistant']),
  content: z.string(),
})

/** Stopa běhu generování – přesně to, co odešlo a co přišlo (§6.1) */
export const GenerationTraceSchema = z.object({
  /** Která AI kampaně a které použití modulu; null = běh selhal dřív, než se AI určila */
  ai: z.object({ name: z.string(), provider: z.string(), model: z.string(), usage: z.string() }).nullable(),
  /** Prázdné, když běh selhal před sestavením zpráv */
  messages: z.array(GenerationMessageSchema),
  /** Surová odpověď modelu (i úspěšná); null = odpověď nepřišla */
  responseText: z.string().nullable(),
  context: z.object({
    builderId: z.string().nullable(),
    sections: z.array(ContextSectionSchema),
    sources: z.array(ContextSourceSchema),
    warnings: z.array(z.string()),
    /** Odhad velikosti kontextu (`estimateTokens`) */
    tokens: z.number(),
  }),
  /** Položky skryté paměti scény přiložené k běhu */
  memory: z.array(z.object({ id: z.string(), title: z.string() })),
  tokens: z.object({ prompt: z.number().nullable(), completion: z.number().nullable(), costUsd: z.number().nullable() }),
})
export type GenerationTrace = z.infer<typeof GenerationTraceSchema>

export const GenerationRunStatusSchema = z.enum(['ok', 'error', 'rejected'])
export type GenerationRunStatus = z.infer<typeof GenerationRunStatusSchema>

/** Metadata běhu generování (`GET /api/games/:game/generation/runs`) */
export const GenerationRunSummarySchema = z.object({
  id: z.string(),
  sceneId: z.string(),
  moduleId: z.string(),
  generatorId: z.string(),
  /** Běh, na který tento navazuje; nemusí už existovat (ořez) */
  parentRunId: z.string().nullable(),
  /** `error` = běh selhal (builder, AI, chyba modulu); `rejected` = odpověď přišla, ale `parse` ji odmítl */
  status: GenerationRunStatusSchema,
  error: z.string().nullable(),
  /** Běh obsahuje informace, které hráč nemá vidět (§6.3) */
  secret: z.boolean(),
  durationMs: z.number(),
  createdAt: z.number(),
})
export type GenerationRunSummary = z.infer<typeof GenerationRunSummarySchema>

/** Běh generování; u tajného běhu bez odkrytí (`?reveal=1`) chybí `input`, `output` i `trace` */
export const GenerationRunSchema = GenerationRunSummarySchema.extend({
  /** Vstup hráče z dialogu generátoru */
  input: z.unknown().optional(),
  /** Výstup `parse`; null u neúspěšného běhu */
  output: z.unknown().optional(),
  trace: GenerationTraceSchema.optional(),
})
export type GenerationRun = z.infer<typeof GenerationRunSchema>

/** `POST /api/games/:game/generation/context-preview` – kontext, který by účinný builder dodal generátoru ve scéně */
export const ContextPreviewRequestSchema = z.object({
  sceneId: z.string().min(1),
  /** Ukázat i tajný kontext (hráč potvrdil varování) */
  reveal: z.boolean().optional(),
})
export type ContextPreviewRequest = z.infer<typeof ContextPreviewRequestSchema>

export interface ContextPreview {
  /** Účinný builder; null = žádný (generátory dostanou prázdný kontext) */
  builderId: string | null
  /** Bez `reveal` u tajného kontextu prázdné (`hidden`) */
  sections: ContextSection[]
  sources: ContextSource[]
  warnings: string[]
  /** Odhad velikosti (`estimateTokens`) a rozpočet, se kterým builder pracoval */
  tokens: number
  budgetTokens: number
  /** Kontext obsahuje tajemství */
  secret: boolean
  /** Sekce se kvůli tajemství nevrátily (chybí `reveal`) */
  hidden: boolean
}

/** Položka skryté paměti scény – „co ví jen vypravěč“ (§7) */
export const SceneMemoryItemSchema = z.object({
  id: z.string(),
  sceneId: z.string(),
  moduleId: z.string(),
  generatorId: z.string(),
  /** Běh, ze kterého položka vznikla; null = neuvedeno */
  runId: z.string().nullable(),
  /** Smí vidět hráč – nesmí nic prozradit */
  title: z.string(),
  /** To, co dostane AI; v API pro UI chybí u neodkrytých položek */
  markdown: z.string().optional(),
  /** Strukturovaná podoba pro modul, který položku zapsal; v API pro UI chybí u neodkrytých položek */
  data: z.unknown().optional(),
  revealed: z.boolean(),
  createdAt: z.number(),
})
export type SceneMemoryItem = z.infer<typeof SceneMemoryItemSchema>

export const AiUsageTotalsSchema = z.object({
  requests: z.number(),
  errors: z.number(),
  promptTokens: z.number(),
  completionTokens: z.number(),
  /** Součet známých cen; požadavky bez ceny do něj nevstupují (viz `pricedRequests`) */
  costUsd: z.number(),
  /** Kolik požadavků má cenu od providera */
  pricedRequests: z.number(),
})
export type AiUsageTotals = z.infer<typeof AiUsageTotalsSchema>

/** Odpověď `GET /api/ai/requests` */
export const AiRequestsResponseSchema = z.object({
  /** Od nejnovějšího */
  items: z.array(AiRequestSchema),
  /** Existují starší záznamy (další stránka: `before` = id posledního) */
  hasMore: z.boolean(),
  today: AiUsageTotalsSchema,
  total: AiUsageTotalsSchema,
  byModel: z.array(AiUsageTotalsSchema.extend({ provider: z.string(), model: z.string() })),
})
export type AiRequestsResponse = z.infer<typeof AiRequestsResponseSchema>

/** Kurz USD → CZK z denního kurzovního lístku ČNB */
export const UsdCzkRateSchema = z.object({
  /** Kolik Kč stojí 1 USD */
  rate: z.number().positive(),
  /** Den, ke kterému kurz platí (YYYY-MM-DD, datum lístku ČNB) */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
})
export type UsdCzkRate = z.infer<typeof UsdCzkRateSchema>

/** Zobrazení cen AI – nastavení celé aplikace (`GET/PUT /api/settings/currency`) */
export const CurrencySettingsSchema = z.object({
  /** Ukazovat ceny v Kč místo v USD (jen když je kurz) */
  showCzk: z.boolean(),
  /** Uložený kurz; null = ještě nestažený */
  usdCzk: UsdCzkRateSchema.nullable(),
})
export type CurrencySettings = z.infer<typeof CurrencySettingsSchema>
export const DEFAULT_CURRENCY_SETTINGS: CurrencySettings = { showCzk: false, usdCzk: null }

/** Znaky, které nesmí být v názvu hry (název = složka ve vaultu). */
export const INVALID_GAME_NAME_CHARS = /[\\/:*?"<>|#^[\]]/

export function isValidGameName(name: string): boolean {
  const trimmed = name.trim()
  return trimmed.length > 0 && trimmed.length <= 100 && !INVALID_GAME_NAME_CHARS.test(trimmed) && !trimmed.startsWith('.')
}

/** Je odkaz na obrázek vzdálená URL (nikoli soubor ve vaultu)? */
export function isRemoteImage(ref: string): boolean {
  return /^(https?:|data:)/i.test(ref)
}
