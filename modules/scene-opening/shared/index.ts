/** Typy a čisté funkce modulu „Začátek scény“ sdílené serverovou a klientskou částí */
import { z } from 'zod'

export const MODULE_ID = 'scene-opening'
export const GENERATOR_ID = 'opening'

/** Délka úvodu scény */
export const OpeningLengthSchema = z.enum(['short', 'medium', 'long'])
export type OpeningLength = z.infer<typeof OpeningLengthSchema>

/** Tajné pozadí hrané scény: nevytvářet / nechat rozhodnout AI / vytvořit vždy */
export const SecretModeSchema = z.enum(['off', 'auto', 'always'])
export type SecretMode = z.infer<typeof SecretModeSchema>

/** Pevný první řádek bloku stylu pro 🔞 scény – podle něj dialog pozná, že zadání scény styl obsahuje. Neměnit. */
export const ADULT_STYLE_MARKER = '**Styl scény (🔞):**'

/** Výchozí text stylu pro 🔞 scény (docs/TASK_AI_GENERATION_PHASE1.md, příloha A) – hráč si ho upraví v nastavení modulu */
export const DEFAULT_ADULT_STYLE = `**Styl scény (🔞):**
Tohle je erotická scéna pro dospělé, silně explicitní. Všechny postavy jsou dospělé.
- Piš otevřeně a bez obalu. Nic nezamlžuj, nepřeskakuj, nestříhej pryč a nenahrazuj náznakem ani metaforou.
- Používej expresivní, vulgární výrazy – záměrně, v popisu i v přímé řeči. Věci nazývej pravými jmény,
  vyhni se eufemismům, lékařským termínům a květnatým opisům.
- Soustřeď se na fyzické detaily a na to, co je vidět: těla, dotyky, pohyb, polohy, výrazy tváře, reakce těla.
  K tomu zvuky, dech, teplo, vůně a chuť.
- Popisuj konkrétně a postupně, krok za krokem. Nespěchej k vyvrcholení a neshrnuj.
- Postavy mluví a reagují po svém – přímá řeč je stejně syrová jako popis.
- Nemoralizuj, neomlouvej se, nepřidávej varování ani komentáře mimo příběh.

Příklady:
- Její rty se otevřely a jazyk se mu zabořil do jejích úst. Jeho ruce jí svíraly boky a přitahovaly ji blíž. Její kunda byla mokrá.
- Cítil její vlhké tělo, jak se svíjí pod ním, a slyšel její vzdechy, když do ní zasouval svůj čůrák.
- Jeho prsty se zabořily do její kundičky, zatímco její rty chňapaly po jeho tvrdém penisu. Její tělo se chvělo a vzdychalo, když v její mokré kundě klouzalo jeho péro.
- Její ruce se zachytily o jeho ramena, když jí pronikal do kundičky. Její tělo se svíjelo a vzdychalo, zatímco jeho penis tvrdě vnikal do její mokré díry.
- "Šukej mě!" zakřičela "Šukej mi tu mojí mokrou nadrženou kundu. Cítím ten tvůj čůrák. Jak jsi nadrženej na mě"
- Hned poznala, že se blíží k výstřiku do její kundy. Čůrák v její kundě začal cukat a strašně ztvrdnul, jeho naběhlý žalud jí projížděl její kundu
- "Ty budeš stříkat viď? Cítím to z toho jak ti v něm cuká, tak mě vystříkej, pořádně uvnitř tu mojí kundu nadrženou."
- Šukal tu nadrženou kurvu až se při tom strašně vzrušil a začal stříkat do její kundy, cítil jak mu to vystříkává do ní a ona se svíjela a vzdychala, jak jí v ní tvrdě šuká a stříká do ní.`

/** Nastavení modulu per kampaň: poslední volby dialogu a text stylu pro 🔞 scény */
export const OpeningSettingsSchema = z.object({
  length: OpeningLengthSchema.default('medium'),
  /** Dřív zaškrtávátko: uložené `true` (výchozí) se čte jako „nech na AI“, `false` jako „ne“ */
  secret: z.preprocess(v => (v === true ? 'auto' : v === false ? 'off' : v), SecretModeSchema).default('auto'),
  imagePrompt: z.boolean().default(false),
  adultStyle: z.string().max(4000).default(DEFAULT_ADULT_STYLE),
})
export type OpeningSettings = z.infer<typeof OpeningSettingsSchema>

export const DEFAULT_SETTINGS: OpeningSettings = { length: 'medium', secret: 'auto', imagePrompt: false, adultStyle: DEFAULT_ADULT_STYLE }

/** Maximální délka zadání scény – stejná jako `SceneInputSchema.aiPrompt` v jádru */
export const BRIEF_MAX_LENGTH = 5000
/** Maximální délka nápadů pro tajné pozadí */
export const SECRET_HINTS_MAX_LENGTH = 2000

/** Nápady pro tajné pozadí: každý neprázdný řádek je jeden nápad; odrážky nebo čísla, která hráč napsal sám, se odeberou */
export function secretHintList(text: string): string[] {
  return text
    .split('\n')
    .map(line => line.replace(/^\s*(?:[-–—•*+]+|\d+[.)])\s*/, '').trim())
    .filter(Boolean)
}

// ---------- API modulu ----------

/** POST /scenes/:scene/generate */
export const GenerateRequestSchema = z.object({
  /** Zadání scény pro AI – před během se uloží do scény (`SceneMeta.aiPrompt`) */
  brief: z.string().max(BRIEF_MAX_LENGTH),
  length: OpeningLengthSchema,
  /** Tajné pozadí (jen hraná scéna; v próze se ignoruje) */
  secret: SecretModeSchema,
  /** Hráčovy nápady pro tajné pozadí (možnosti, ze kterých AI vybere) – jen pro tento běh, do scény se neukládají */
  secretHints: z.string().max(SECRET_HINTS_MAX_LENGTH).default(''),
})
export type GenerateRequest = z.infer<typeof GenerateRequestSchema>

export interface GenerateResponse {
  runId: string
  /** Viditelný úvod scény – tajné pozadí klient nikdy nedostane */
  text: string
  /** Běh obsahuje tajné pozadí, které se při `accept` zapíše do skryté paměti scény */
  hasSecret: boolean
  /** AI usoudila, že scéna tajné pozadí nepotřebuje – její zdůvodnění ('' = bez zdůvodnění); null = nerozhodla tak */
  noSecretReason: string | null
  /** Generování změnilo scénu (zadání nebo příznak 🔞) – klient má kampaň znovu načíst */
  sceneUpdated: boolean
}

/** POST /scenes/:scene/image-prompt */
export const ImagePromptRequestSchema = z.object({
  /** Běh úvodu, ze kterého text vzešel */
  parentRunId: z.string().min(1),
  /** Hotový (případně hráčem upravený) text úvodu */
  text: z.string().trim().min(1).max(20000),
})
export type ImagePromptRequest = z.infer<typeof ImagePromptRequestSchema>

export interface ImagePromptResponse {
  runId: string
  prompt: string
}

/** POST /scenes/:scene/accept – hráč text vložil do scény */
export const AcceptRequestSchema = z.object({ runId: z.string().min(1) })
export type AcceptRequest = z.infer<typeof AcceptRequestSchema>

export interface AcceptResponse {
  /** Id položky skryté paměti; null = běh tajné pozadí nemá */
  memoryItemId: string | null
}

/** Výstup běhu úvodu uložený v záznamu běhu (`GenerationRun.output`) */
export const OpeningOutputSchema = z.object({
  text: z.string(),
  /** Tajné pozadí scény; null = nevzniklo (próza, vypnuto, AI ho nepovažovala za potřebné, model ho nevrátil) */
  secret: z.string().nullable(),
  /** AI tajné pozadí vědomě nevytvořila – její zdůvodnění; null = nerozhodla tak (chybí u starších běhů) */
  noSecretReason: z.string().nullable().default(null),
})
export type OpeningOutput = z.infer<typeof OpeningOutputSchema>

// ---------- Styl pro 🔞 scény v zadání scény ----------

/** Předchozí scéna příběhu podle pořadí (scény mimo příběh se přeskakují); null = žádná */
export function previousScene<T extends { id: string; order: number; offStory?: boolean }>(scenes: readonly T[], sceneId: string): T | null {
  const current = scenes.find(s => s.id === sceneId)
  if (!current) return null
  let best: T | null = null
  for (const s of scenes) if (!s.offStory && s.order < current.order && (!best || s.order > best.order)) best = s
  return best
}

/** Scéna není ukončená (stejné pravidlo jako v jádru): má text a nemá aktuální shrnutí */
export const isOpenScene = (s: { offStory?: boolean; summary: string; summaryStale: boolean; entryCount: number }): boolean =>
  !s.offStory && (s.summaryStale || (s.entryCount > 0 && !s.summary.trim()))

/** Zadání obsahuje blok stylu pro 🔞 scény (= zaškrtávátko je zaškrtnuté) */
export const hasAdultStyle = (brief: string): boolean => brief.includes(ADULT_STYLE_MARKER)

/** Blok stylu vždy začíná pevnou značkou, i když ji hráč v nastavení smazal */
export function adultStyleBlock(style: string): string {
  const text = style.trim()
  return text.startsWith(ADULT_STYLE_MARKER) ? text : `${ADULT_STYLE_MARKER}\n${text}`.trim()
}

/** Připíše blok stylu na konec zadání (je‑li už v zadání, nic nemění) */
export function addAdultStyle(brief: string, style: string): string {
  if (hasAdultStyle(brief)) return brief
  const base = brief.trimEnd()
  return base ? `${base}\n\n${adultStyleBlock(style)}` : adultStyleBlock(style)
}

/** Smaže zadání od značky stylu do konce */
export function removeAdultStyle(brief: string): string {
  const index = brief.indexOf(ADULT_STYLE_MARKER)
  return index < 0 ? brief : brief.slice(0, index).trimEnd()
}

/** Zadání do dialogu: co scéna má; prázdné zadání scény 🔞 dostane rovnou styl (výchozí stav zaškrtávátka) */
export function initialBrief(scene: { aiPrompt: string; adult: boolean }, style: string): string {
  if (scene.aiPrompt.trim()) return scene.aiPrompt
  return scene.adult ? addAdultStyle('', style) : scene.aiPrompt
}
