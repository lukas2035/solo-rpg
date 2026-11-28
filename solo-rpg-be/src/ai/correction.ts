/**
 * Jazyková korekce textů od AI: text vygenerovaný vypravěčem nebo AI v próze se pošle „korektorovi“ – AI, kterou má
 * kampaň přiřazenou použití `correction` (výchozí „AI s restrikcemi“ = GPT přes OpenRouter). Ten opraví gramatiku,
 * skloňování a neexistující slova. Zapíná se v kampani v dialogu „Nastavení AI“ (`GameAiConfig.correctionEnabled`).
 *
 * Korekce nesmí generování nikdy shodit: když korektor selže, odmítne nebo vrátí něco, co nevypadá jako opravený
 * text, použije se původní text a důvod (včetně celé odpovědi korektora) zůstane v historii AI požadavků.
 */
import fs from 'node:fs/promises'
import type { FastifyBaseLogger as Logger } from 'fastify'
import type { GameAiConfig } from '@solo-rpg/shared'
import type { Config } from '../config.js'
import { describeAi, missingKeyMessage, resolveGameAi } from './gameAi.js'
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
export function checkCorrection(original: string, result: Pick<ChatResult, 'content' | 'finishReason' | 'refusal'>): string | null {
  if (result.refusal) return `Korektor odmítl text opravit: ${result.refusal}`
  if (result.finishReason === 'content_filter') return 'Odpověď korektora zastavil obsahový filtr providera.'
  if (result.finishReason === 'length') return 'Odpověď korektora je useknutá limitem délky odpovědi.'
  const corrected = unwrapCorrection(result.content)
  if (!corrected) return 'Korektor vrátil prázdný text.'
  if (REFUSAL_START.test(corrected) && !REFUSAL_START.test(original)) return 'Odpověď korektora vypadá jako odmítnutí, ne jako opravený text.'
  // U krátkých textů může oprava jednoho slova změnit délku výrazně – proto i absolutní tolerance
  const diff = Math.abs(corrected.length - original.trim().length)
  if (diff > Math.max(80, original.trim().length * 0.35)) {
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

  const messages: ChatMessage[] = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: text },
  ]
  try {
    const corrected = await chatCompletionWith(
      provider,
      messages,
      // Oprava má být věrná, ne kreativní; limit jako u generování (opravený text je stejně dlouhý, navíc případné uvažování modelu)
      { apiKey, model, maxTokens: config.ai.maxTokens, temperature: 0.2, meta },
      result => {
        const problem = checkCorrection(text, result) ?? options.validate?.(unwrapCorrection(result.content)) ?? null
        if (problem) throw new AiError(502, problem)
        return unwrapCorrection(result.content)
      },
    )
    if (config.ai.debug) options.log?.info(`[AI korekce] ${describeAi(ai)}${corrected === text.trim() ? ' beze změny' : `\n${corrected}`}`)
    return { text: corrected, corrected: true }
  } catch (error) {
    warn(error instanceof Error ? error.message : String(error))
    return original
  }
}
