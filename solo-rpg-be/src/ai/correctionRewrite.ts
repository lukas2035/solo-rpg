/**
 * Literární revize celé scény (druh korekce `rewrite`, tlačítko 🩹). Na rozdíl od jazykové a narativní korekce
 * (`correctBlocks`) smí korektor měnit počet odstavců, takže se text nemapuje 1:1 po odstavcích, ale po celých úsecích:
 * - próza (bloky se `segment`): souvislý úsek textu mezi obrázky / tabulkami se přepíše jako celek a FE ho celý nahradí
 *   (`groups`). Víc úseků v jednom požadavku oddělují značky `⟦ZACHOVAT n⟧`, které korektor musí nechat na místě;
 * - hra (repliky s `label`): odpověď se rozdělí podle řádků `**Jméno**:` – počet a pořadí replik musí zůstat, počet
 *   odstavců v replice ne.
 * Běžná scéna jde jedním požadavkem; delší se dělí na dávky (s celou scénou jako kontextem) a ty se posílají postupně.
 * Dávka, která neprojde kontrolou, se nezkouší po odstavcích (to by násobilo požadavky) – zůstane původní text.
 * Při HTTP 429 / 5xx se požadavek zopakuje (podle Retry-After), při HTTP 402 (došel kredit / rozpočet) se revize zastaví.
 */
import type { FastifyBaseLogger as Logger } from 'fastify'
import type { GameAiConfig, SceneCorrectionGroup, SceneCorrectionResponse } from '@solo-rpg/shared'
import type { Config } from '../config.js'
import { checkCorrection, loadCorrectionPrompt, unwrapCorrection, type CorrectionBlock } from './correction.js'
import { describeAi, missingKeyMessage, resolveGameAi, type ResolvedAi } from './gameAi.js'
import { AiError, chatCompletionWith, type ChatMessage, type ChatResult } from './provider.js'

export interface RewriteBlock extends CorrectionBlock {
  segment?: number
}

export interface RewriteOptions {
  game?: string
  scene?: string
  log?: Logger
  /** Čekání před opakováním požadavku (testy ho nahrazují) */
  sleep?: (ms: number) => Promise<void>
}

/** Max. délka textu v jednom požadavku – běžná scéna se vejde celá */
export const REWRITE_CHUNK_CHARS = 24_000
const REWRITE_TIMEOUT_MS = 10 * 60_000
const REWRITE_TEMPERATURE = 0.6
/** Přepsaný text smí být až o 100 % delší či kratší (kontrola jen proti shrnutí / komentáři místo textu) */
const REWRITE_LENGTH_TOLERANCE = 1
const RETRY_DELAYS_MS = [3_000, 10_000]
const MAX_RETRY_AFTER_MS = 60_000

/** Limit odpovědi: přepsaný text může být delší než původní (≈ 2,5 znaku na token, rezerva 1,6×) + rezerva na uvažování modelu */
export function rewriteMaxTokens(chars: number, base: number): number {
  return Math.max(base, Math.ceil((chars / 2.5) * 1.6) + 4000)
}

const marker = (n: number) => `⟦ZACHOVAT ${n}⟧`
const MARKER_LINE = /^[ \t]*⟦ZACHOVAT (\d+)⟧[ \t]*$/gm
const SPEAKER_LINE = /^[ \t]*\*\*[^*\n]+\*\*:/m
const MARKERS_NOTE = '\n\n## Technické značky\n\nŘádky ve tvaru `⟦ZACHOVAT n⟧` označují místo obrázku nebo tabulky mezi úseky textu. Každou značku ponech beze změny na samostatném řádku a na stejném místě; text nepřesouvej přes značku z jednoho úseku do druhého.'

/** Jednotka revize: úsek prózy (bloky `from`..`to`) nebo jedna replika (`label`) */
interface Unit {
  from: number
  to: number
  /** Text poslaný korektorovi (u repliky s `**Jméno**: `) */
  text: string
  /** Původní text k porovnání s výsledkem (u repliky bez mluvčího) */
  original: string
  label?: string
}

class BudgetExhausted extends Error {}

const hasLetters = (text: string) => /\p{L}/u.test(text)

/** Úseky prózy: po sobě jdoucí bloky se stejným `segment` (blok bez něj je úsek sám o sobě); delší než limit se rozdělí */
function proseUnits(blocks: readonly RewriteBlock[], limit: number): Unit[] {
  const units: Unit[] = []
  let current: { from: number; to: number; texts: string[]; length: number; key: string } | null = null
  const flush = () => {
    if (current && hasLetters(current.texts.join(''))) {
      const text = current.texts.join('\n\n')
      units.push({ from: current.from, to: current.to, text, original: text })
    }
    current = null
  }
  blocks.forEach((block, index) => {
    const key = block.segment === undefined ? `b${index}` : `s${block.segment}`
    const text = block.text.trim()
    if (current && (current.key !== key || current.length + text.length + 2 > limit)) flush()
    if (!current) current = { from: index, to: index, texts: [], length: 0, key }
    current.to = index
    if (text) current.texts.push(text)
    current.length += text.length + 2
  })
  flush()
  return units
}

/** Repliky hry: každý blok s textem je samostatná jednotka s mluvčím */
function replyUnits(blocks: readonly RewriteBlock[]): Unit[] {
  return blocks.flatMap((block, index) => {
    const body = block.text.trim()
    if (!hasLetters(body)) return []
    return [{ from: index, to: index, text: `**${block.label}**: ${body}`, original: body, label: block.label }]
  })
}

/** Dávky po sobě jdoucích jednotek do limitu délky */
function batchUnits(units: Unit[], limit: number): Unit[][] {
  const batches: Unit[][] = []
  let current: Unit[] = []
  let length = 0
  for (const unit of units) {
    if (current.length > 0 && length + unit.text.length + 20 > limit) {
      batches.push(current)
      current = []
      length = 0
    }
    current.push(unit)
    length += unit.text.length + 20
  }
  if (current.length > 0) batches.push(current)
  return batches
}

/** Text dávky prózy: úseky oddělené značkami `⟦ZACHOVAT n⟧` */
const proseBatchText = (units: Unit[]) => units.map((u, i) => (i === 0 ? u.text : `${marker(i)}\n\n${u.text}`)).join('\n\n')

/** Rozdělí odpověď na úseky podle značek; vrací úseky, nebo důvod zamítnutí */
export function splitByMarkers(text: string, count: number): string[] | string {
  const matches = [...text.matchAll(MARKER_LINE)]
  if (matches.length !== count - 1 || matches.some((m, i) => Number(m[1]) !== i + 1)) {
    return `Korektor nezachoval značky míst obrázků (${matches.length} místo ${count - 1}).`
  }
  const parts: string[] = []
  let at = 0
  for (const m of matches) {
    parts.push(text.slice(at, m.index).trim())
    at = m.index + m[0].length
  }
  parts.push(text.slice(at).trim())
  return parts.some(p => !p) ? 'Korektor vrátil prázdný úsek textu.' : parts
}

/** Rozdělí odpověď na repliky podle řádků `**Jméno**:` v původním pořadí; vrací texty replik, nebo důvod zamítnutí */
export function splitBySpeakers(text: string, labels: readonly string[]): string[] | string {
  const starts: number[] = []
  for (let k = 0; k < labels.length; k++) {
    const prefix = `**${labels[k]}**:`
    if (k === 0) {
      if (!text.startsWith(prefix)) return 'Korektor změnil mluvčí replik.'
      starts.push(0)
      continue
    }
    const index = text.indexOf(`\n${prefix}`, starts[k - 1] + labels[k - 1].length + 5)
    if (index < 0) return 'Korektor změnil mluvčí replik.'
    starts.push(index + 1)
  }
  const bodies = starts.map((start, k) => text.slice(start + labels[k].length + 5, starts[k + 1] ?? text.length).trim())
  if (bodies.some(b => !b)) return 'Korektor vrátil prázdnou repliku.'
  if (bodies.some(b => SPEAKER_LINE.test(b))) return 'Korektor přidal repliku jiného mluvčího.'
  return bodies
}

const sleepMs = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

/** Krátký popis odpovědi / chyby do logu: HTTP status, finish_reason a spotřeba */
function describeResult(result: ChatResult | null, error?: unknown): string {
  const parts: string[] = []
  if (error instanceof AiError && error.httpStatus !== undefined) parts.push(`HTTP ${error.httpStatus}`)
  else if (result) parts.push('HTTP 200')
  if (result) {
    const u = result.usage
    parts.push(`finish=${result.finishReason ?? '?'}`, `prompt=${u.promptTokens ?? '?'}`, `completion=${u.completionTokens ?? '?'}`, `reasoning=${u.reasoningTokens ?? '?'}`, `cost=${u.costUsd ?? '?'}`)
  }
  if (error instanceof AiError && error.retryAfterMs !== undefined) parts.push(`retry-after=${Math.round(error.retryAfterMs / 1000)}s`)
  return parts.join(' ')
}

export async function correctRewrite(
  config: Config,
  aiConfig: GameAiConfig,
  blocks: readonly RewriteBlock[],
  options: RewriteOptions = {},
): Promise<SceneCorrectionResponse> {
  const resultBlocks = blocks.map(b => b.text)
  const groups: SceneCorrectionGroup[] = []
  // Hra = všechny bloky s textem mají mluvčího; jinak próza (úseky)
  const replies = blocks.some(b => hasLetters(b.text)) && blocks.every(b => !hasLetters(b.text) || b.label !== undefined)
  const units = replies ? replyUnits(blocks) : proseUnits(blocks, REWRITE_CHUNK_CHARS)
  if (units.length === 0) return { blocks: resultBlocks, failed: 0, errors: [] }

  const resolved = resolveGameAi(config, aiConfig, 'correction')
  if (!resolved.apiKey) throw new AiError(503, `Korekci nejde spustit: ${missingKeyMessage(resolved)}`)
  const ai: ResolvedAi & { apiKey: string } = { ...resolved, apiKey: resolved.apiKey }
  const basePrompt = await loadCorrectionPrompt(config.ai.correctionModePromptPaths.rewrite)
  const meta = { purpose: 'correction' as const, game: options.game, scene: options.scene }
  const sleep = options.sleep ?? sleepMs

  const batches = batchUnits(units, REWRITE_CHUNK_CHARS)
  // Kontext celé scény jen tehdy, když se scéna nevejde do jednoho požadavku
  const context = batches.length > 1 ? units.map(u => u.text).join('\n\n') : undefined

  let failed = 0
  const errors = new Set<string>()
  const blockCount = (batch: Unit[]) => batch.reduce((sum, u) => sum + (u.to - u.from + 1), 0)

  /** Jeden požadavek na dávku; vrací texty jednotek, nebo vyhodí AiError (do historie jde i zamítnutá odpověď) */
  const request = async (batch: Unit[], label: string): Promise<string[]> => {
    const text = replies ? batch.map(u => u.text).join('\n\n') : proseBatchText(batch)
    const systemPrompt = !replies && batch.length > 1 ? basePrompt + MARKERS_NOTE : basePrompt
    const messages: ChatMessage[] = [{ role: 'system', content: systemPrompt }]
    if (context) {
      messages.push(
        { role: 'user', content: `Celá scéna – jen kontext pro posouzení narativní konzistence. Neupravuj ji a nevracej ji; upravíš až část, kterou pošlu v další zprávě.\n\n${context}` },
        { role: 'assistant', content: 'Rozumím, pošli část k úpravě.' },
      )
    }
    messages.push({ role: 'user', content: text })
    let last: ChatResult | null = null
    const started = Date.now()
    try {
      const parts = await chatCompletionWith(
        ai.provider,
        messages,
        {
          apiKey: ai.apiKey,
          model: ai.model,
          maxTokens: rewriteMaxTokens(text.length, config.ai.maxTokens),
          temperature: REWRITE_TEMPERATURE,
          timeoutMs: REWRITE_TIMEOUT_MS,
          reasoningEffort: config.ai.correctionRewriteReasoningEffort ?? undefined,
          meta,
        },
        result => {
          last = result
          const problem = checkCorrection(text, result, REWRITE_LENGTH_TOLERANCE)
          if (problem) throw new AiError(502, problem)
          const corrected = unwrapCorrection(result.content)
          const split = replies ? splitBySpeakers(corrected, batch.map(u => u.label ?? '')) : splitByMarkers(corrected, batch.length)
          if (typeof split === 'string') throw new AiError(502, split)
          return split
        },
      )
      options.log?.info(`[AI revize] ${label}: ${describeResult(last)} ${Date.now() - started} ms`)
      return parts
    } catch (error) {
      options.log?.warn(`[AI revize] ${label}: ${describeResult(last, error)} ${Date.now() - started} ms – ${error instanceof Error ? error.message : String(error)}`)
      throw error
    }
  }

  /** Požadavek s opakováním při HTTP 429 / 5xx; HTTP 402 zastaví celou revizi */
  const requestWithRetry = async (batch: Unit[], label: string): Promise<string[]> => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await request(batch, `${label} pokus ${attempt + 1}`)
      } catch (error) {
        if (error instanceof AiError && error.httpStatus === 402) {
          throw new BudgetExhausted(`Provider odmítl požadavek kvůli kreditu nebo rozpočtu (HTTP 402) – revize zastavena: ${error.message}`)
        }
        const retriable = error instanceof AiError && error.httpStatus !== undefined && (error.httpStatus === 429 || error.httpStatus >= 500)
        if (!retriable || attempt >= RETRY_DELAYS_MS.length) throw error
        await sleep(Math.min(error.retryAfterMs ?? RETRY_DELAYS_MS[attempt], MAX_RETRY_AFTER_MS))
      }
    }
  }

  for (let b = 0; b < batches.length; b++) {
    const batch = batches[b]
    let parts: string[]
    try {
      parts = await requestWithRetry(batch, `dávka ${b + 1}/${batches.length}`)
    } catch (error) {
      if (error instanceof BudgetExhausted) {
        failed += batches.slice(b).reduce((sum, rest) => sum + blockCount(rest), 0)
        errors.add(error.message)
        break
      }
      failed += blockCount(batch)
      errors.add(error instanceof Error ? error.message : String(error))
      continue
    }
    batch.forEach((unit, k) => {
      if (parts[k] === unit.original) return
      if (replies) resultBlocks[unit.from] = parts[k]
      else groups.push({ from: unit.from, to: unit.to, text: parts[k] })
    })
  }

  if (config.ai.debug) {
    options.log?.info(`[AI revize scény] ${describeAi(ai)} jednotek=${units.length} dávek=${batches.length} změněno=${replies ? resultBlocks.filter((t, i) => t !== blocks[i].text).length : groups.length} selhalo=${failed}`)
  }
  return replies ? { blocks: resultBlocks, failed, errors: [...errors] } : { blocks: resultBlocks, groups, failed, errors: [...errors] }
}
