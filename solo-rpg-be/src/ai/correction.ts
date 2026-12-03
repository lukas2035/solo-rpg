/**
 * Jazyková korekce textů od AI: text vygenerovaný vypravěčem nebo AI v próze se pošle „korektorovi“ – AI, kterou má
 * kampaň přiřazenou použití `correction` (výchozí „AI s restrikcemi“ = GPT přes OpenRouter). Ten opraví gramatiku,
 * skloňování, neexistující slova a slova, která v příběhu nedávají smysl. Zapíná se v kampani v dialogu „Nastavení AI“ (`GameAiConfig.correctionEnabled`).
 * Celou scénu (prózu i repliky hry) jde opravit i ručně tlačítkem 🩹 – viz `correctBlocks` (nezávisí na zapnutí).
 *
 * Korekce nesmí generování nikdy shodit: když korektor selže, odmítne nebo vrátí něco, co nevypadá jako opravený
 * text, použije se původní text a důvod (včetně celé odpovědi korektora) zůstane v historii AI požadavků.
 */
import fs from 'node:fs/promises'
import type { FastifyBaseLogger as Logger } from 'fastify'
import type { CorrectionMode, GameAiConfig } from '@solo-rpg/shared'
import type { Config } from '../config.js'
import { describeAi, missingKeyMessage, resolveGameAi, type ResolvedAi } from './gameAi.js'
import { AiError, chatCompletionWith, type ChatMessage, type ChatResult } from './provider.js'
import { NO_USAGE, recordAiRequest } from './usage.js'

export interface CorrectionOptions {
  game?: string
  scene?: string
  /** Kontrola nad rámec obecné (např. že zůstali stejní mluvčí); vrací důvod zamítnutí, nebo null = v pořádku */
  validate?: (corrected: string) => string | null
  log?: Logger
}

export interface CorrectionResult {
  /** Opravený text; když korekce neproběhla nebo se nepovedla, původní text */
  text: string
  /** Korektor vrátil použitelný opravený text (může být i shodný s původním) */
  corrected: boolean
}

/** Typické začátky odmítnutí („I'm sorry, but I can't…“, „Omlouvám se, ale…“) */
const REFUSAL_START = /^\s*(i['’]m sorry|i am sorry|sorry,|i can(['’]t|not)\b|i (won['’]t|cannot|am unable|['’]m unable)\b|omlouvám se|je mi líto|bohužel (ti |vám )?(nemohu|nemůžu)|(s tímto|s tím|s tímhle) (ti |vám )?(nemohu|nemůžu)|nemohu (ti |vám )?(s tímto|s tím|pomoci|pomoct|vyhovět)|nemůžu (ti |vám )?(s tímto|s tím|pomoci|pomoct|vyhovět))/i

/** Odstraní obal, který model občas přidá navzdory pokynu: blok kódu kolem celého textu */
export function unwrapCorrection(text: string): string {
  const trimmed = text.trim()
  const fenced = trimmed.match(/^```[a-z]*\n([\s\S]*?)\n```$/i)
  return (fenced ? fenced[1] : trimmed).trim()
}

/**
 * Obecná kontrola, že odpověď korektora je opravený text a ne něco jiného (odmítnutí, shrnutí, komentář):
 * vrací důvod zamítnutí, nebo null = v pořádku. Korektura mění jednotlivá slova, takže délka textu zůstává podobná.
 */
export function checkCorrection(original: string, result: Pick<ChatResult, 'content' | 'finishReason' | 'refusal'>, lengthTolerance = 0.35): string | null {
  if (result.refusal) return `Korektor odmítl text opravit: ${result.refusal}`
  if (result.finishReason === 'content_filter') return 'Odpověď korektora zastavil obsahový filtr providera.'
  if (result.finishReason === 'length') return 'Odpověď korektora je useknutá limitem délky odpovědi.'
  const corrected = unwrapCorrection(result.content)
  if (!corrected) return 'Korektor vrátil prázdný text.'
  if (REFUSAL_START.test(corrected) && !REFUSAL_START.test(original)) return 'Odpověď korektora vypadá jako odmítnutí, ne jako opravený text.'
  // U krátkých textů může oprava jednoho slova změnit délku výrazně – proto i absolutní tolerance
  const diff = Math.abs(corrected.length - original.trim().length)
  if (diff > Math.max(80, original.trim().length * lengthTolerance)) {
    return `Odpověď korektora má výrazně jinou délku než původní text (${corrected.length} místo ${original.trim().length} znaků) – nejspíš nejde o opravený text.`
  }
  return null
}

export async function correctText(config: Config, aiConfig: GameAiConfig, text: string, options: CorrectionOptions = {}): Promise<CorrectionResult> {
  const original = { text, corrected: false }
  if (!aiConfig.correctionEnabled || !text.trim()) return original
  const ai = resolveGameAi(config, aiConfig, 'correction')
  const { provider, model, apiKey } = ai
  const meta = { purpose: 'correction' as const, game: options.game, scene: options.scene }
  const warn = (message: string) => options.log?.warn(`[AI korekce] ${message} – použit původní text.`)

  if (!apiKey) {
    const message = `Korekce je zapnutá, ale nejde spustit: ${missingKeyMessage(ai)}`
    // Požadavek se neodeslal, ale v historii má být vidět, proč korekce neproběhla
    recordAiRequest({ provider, model, meta, status: 'error', error: message, durationMs: 0, usage: NO_USAGE, maxTokens: 0, promptChars: text.length, responseChars: 0, responseText: null })
    warn(message)
    return original
  }

  let systemPrompt: string
  try {
    systemPrompt = (await fs.readFile(config.ai.correctionPromptPath, 'utf8')).trim()
  } catch {
    warn(`Soubor s promptem pro korekci nenalezen: ${config.ai.correctionPromptPath}`)
    return original
  }

  try {
    const corrected = await requestCorrection(config, { ...ai, apiKey }, systemPrompt, text, meta, { validate: options.validate })
    if (config.ai.debug) options.log?.info(`[AI korekce] ${describeAi(ai)}${corrected === text.trim() ? ' beze změny' : `\n${corrected}`}`)
    return { text: corrected, corrected: true }
  } catch (error) {
    warn(error instanceof Error ? error.message : String(error))
    return original
  }
}

type CorrectionMeta = { purpose: 'correction'; game?: string; scene?: string }

interface RequestOptions {
  validate?: (corrected: string) => string | null
  /** Celý text scény jako kontext pro posouzení narativní konzistence, když se opravuje jen její část */
  context?: string
  /** Povolená změna délky textu (podíl původní délky) – viz `checkCorrection` */
  lengthTolerance?: number
  temperature?: number
}

/** Parametry korektora podle druhu korekce: čím volnější úpravy, tím víc se smí změnit délka textu a tím vyšší teplota */
const MODE_SETTINGS: Record<CorrectionMode, { lengthTolerance: number; temperature: number }> = {
  language: { lengthTolerance: 0.35, temperature: 0.2 },
  narrative: { lengthTolerance: 0.5, temperature: 0.3 },
  rewrite: { lengthTolerance: 1, temperature: 0.6 },
}

/** Jedno volání korektora; když odpověď neprojde kontrolou (obecnou i vlastní `validate`), vyhodí AiError */
async function requestCorrection(
  config: Config,
  ai: ResolvedAi & { apiKey: string },
  systemPrompt: string,
  text: string,
  meta: CorrectionMeta,
  options: RequestOptions = {},
): Promise<string> {
  const messages: ChatMessage[] = [{ role: 'system', content: systemPrompt }]
  if (options.context) {
    messages.push(
      { role: 'user', content: `Celá scéna – jen kontext pro posouzení narativní konzistence. Neopravuj ji a nevracej ji; opravíš až část, kterou pošlu v další zprávě.\n\n${options.context}` },
      { role: 'assistant', content: 'Rozumím, pošli část k opravě.' },
    )
  }
  messages.push({ role: 'user', content: text })
  return chatCompletionWith(
    ai.provider,
    messages,
    // Oprava má být věrná, ne kreativní; limit jako u generování (opravený text je stejně dlouhý, navíc případné uvažování modelu)
    { apiKey: ai.apiKey, model: ai.model, maxTokens: config.ai.maxTokens, temperature: options.temperature ?? 0.2, meta },
    result => {
      const problem = checkCorrection(text, result, options.lengthTolerance) ?? options.validate?.(unwrapCorrection(result.content)) ?? null
      if (problem) throw new AiError(502, problem)
      return unwrapCorrection(result.content)
    },
  )
}

/** Načte prompt korektora; chybějící nebo prázdný soubor = AiError 500 */
export async function loadCorrectionPrompt(promptPath: string): Promise<string> {
  let prompt: string
  try {
    prompt = (await fs.readFile(promptPath, 'utf8')).trim()
  } catch {
    throw new AiError(500, `Soubor s promptem pro korekci nenalezen: ${promptPath}`)
  }
  if (!prompt) throw new AiError(500, `Soubor s promptem pro korekci je prázdný – doplň ho: ${promptPath}`)
  return prompt
}

// ---------- ruční korekce celé scény ----------

/** Blok textu scény ke korekci: odstavec / blok prózy (markdown), nebo replika hry s mluvčím v `label` */
export interface CorrectionBlock {
  text: string
  label?: string
}

export interface BlocksCorrectionResult {
  /** Opravené bloky ve stejném pořadí; blok beze změny (nebo neopravený) má přesně původní text */
  blocks: string[]
  /** Počet bloků, které se opravit nepodařilo */
  failed: number
  /** Důvody selhání bez duplicit */
  errors: string[]
}

/** Hranice odstavců – bloky se korektorovi posílají oddělené prázdným řádkem a podle nich se odpověď zase rozdělí */
const PARAGRAPH_BREAK = /\n\s*\n/
/** Kolik dávek korektora běží souběžně */
const CORRECTION_CONCURRENCY = 3

/** Maximální délka dávky ve znacích – opravený text musí (i s případným uvažováním modelu) vejít do limitu odpovědi */
export function correctionChunkChars(maxTokens: number): number {
  return Math.max(1500, Math.min(8000, Math.floor(maxTokens * 0.8)))
}

interface PreparedBlock {
  index: number
  /** Text bloku pro korektora (s `**Jméno**: ` u replik) */
  formatted: string
  prefix: string
  parts: number
}

/**
 * Ruční korekce celé scény (tlačítko 🩹): bloky se poskládají do dávek (oddělené prázdným řádkem, délka podle limitu
 * odpovědi) a každou dávku opraví korektor kampaně (použití `correction`) – bez ohledu na to, jestli je zapnutá
 * automatická korekce textů od AI. Odpověď se rozdělí zpět na bloky podle prázdných řádků; když nesedí počet odstavců
 * nebo mluvčí, dávka se zkusí opravit po jednotlivých blocích. Co se nepovede, zůstane beze změny a hlásí se ve `failed`.
 * `mode` (druh korekce kampaně) vybírá prompt korektora; u narativních druhů dostane korektor při opravě části scény
 * celou scénu jako kontext a smí víc měnit délku textu. Automatická korekce (`correctText`) je vždy jen jazyková.
 * Chybějící klíč nebo prompt shodí celý požadavek (AiError). Nic neukládá – o použití rozhoduje FE.
 */
export async function correctBlocks(
  config: Config,
  aiConfig: GameAiConfig,
  blocks: readonly CorrectionBlock[],
  options: { game?: string; scene?: string; log?: Logger; mode?: CorrectionMode } = {},
): Promise<BlocksCorrectionResult> {
  const result: string[] = blocks.map(b => b.text)
  const prepared: PreparedBlock[] = []
  blocks.forEach((block, index) => {
    const body = block.text.trim()
    // Bez písmen (oddělovač, emoji…) není co opravovat
    if (!/\p{L}/u.test(body)) return
    const prefix = block.label ? `**${block.label}**: ` : ''
    const formatted = prefix + body
    prepared.push({ index, formatted, prefix, parts: formatted.split(PARAGRAPH_BREAK).length })
  })
  if (prepared.length === 0) return { blocks: result, failed: 0, errors: [] }

  const resolved = resolveGameAi(config, aiConfig, 'correction')
  if (!resolved.apiKey) throw new AiError(503, `Korekci nejde spustit: ${missingKeyMessage(resolved)}`)
  const ai = { ...resolved, apiKey: resolved.apiKey }
  const mode = options.mode ?? 'language'
  const systemPrompt = await loadCorrectionPrompt(config.ai.correctionModePromptPaths[mode])
  const meta: CorrectionMeta = { purpose: 'correction', game: options.game, scene: options.scene }

  // Dávky po sobě jdoucích bloků do limitu délky (dlouhý blok jde sám)
  const limit = correctionChunkChars(config.ai.maxTokens)
  const chunks: PreparedBlock[][] = []
  let current: PreparedBlock[] = []
  let length = 0
  for (const item of prepared) {
    if (current.length > 0 && length + item.formatted.length + 2 > limit) {
      chunks.push(current)
      current = []
      length = 0
    }
    current.push(item)
    length += item.formatted.length + 2
  }
  if (current.length > 0) chunks.push(current)

  // Narativní korekce potřebuje vidět celý děj: když se opravuje jen část scény, dostane korektor celou scénu jako kontext
  const fullScene = prepared.map(i => i.formatted).join('\n\n')
  const { lengthTolerance, temperature } = MODE_SETTINGS[mode]

  let failed = 0
  const errors = new Set<string>()

  const correctChunk = async (items: PreparedBlock[]): Promise<void> => {
    const text = items.map(i => i.formatted).join('\n\n')
    let structural = false
    let split: string[][] = []
    const validate = (corrected: string): string | null => {
      const parts = corrected.split(PARAGRAPH_BREAK)
      if (parts.length !== items.reduce((sum, i) => sum + i.parts, 0)) {
        structural = true
        return 'Korektor změnil počet odstavců.'
      }
      split = []
      let at = 0
      for (const item of items) {
        const own = parts.slice(at, at + item.parts)
        at += item.parts
        if (item.prefix && !own[0].trimStart().startsWith(item.prefix.trim())) {
          structural = true
          return 'Korektor změnil mluvčí replik.'
        }
        split.push(own)
      }
      return null
    }
    try {
      const context = mode !== 'language' && items.length < prepared.length ? fullScene : undefined
      await requestCorrection(config, ai, systemPrompt, text, meta, { validate, context, lengthTolerance, temperature })
    } catch (error) {
      if (structural && items.length > 1) {
        // Dávku nešlo rozdělit zpět na bloky – zkusit bloky jednotlivě
        for (const item of items) await correctChunk([item])
        return
      }
      failed += items.length
      errors.add(error instanceof Error ? error.message : String(error))
      return
    }
    items.forEach((item, k) => {
      let corrected = split[k].join('\n\n').trim()
      if (item.prefix) corrected = corrected.replace(/^\s*\*\*[^*\n]+\*\*:\s*/, '')
      // Beze změny = přesně původní text (i bílé znaky)
      if (item.prefix + corrected !== item.formatted) result[item.index] = corrected
    })
  }

  let next = 0
  const worker = async () => {
    while (next < chunks.length) await correctChunk(chunks[next++])
  }
  await Promise.all(Array.from({ length: Math.min(CORRECTION_CONCURRENCY, chunks.length) }, worker))
  if (config.ai.debug) {
    const changed = result.filter((text, i) => text !== blocks[i].text).length
    options.log?.info(`[AI korekce scény/${mode}] ${describeAi(ai)} bloků=${prepared.length} dávek=${chunks.length} změněno=${changed} selhalo=${failed}`)
  }
  return { blocks: result, failed, errors: [...errors] }
}
