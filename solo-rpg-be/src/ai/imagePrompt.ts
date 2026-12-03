import fs from 'node:fs/promises'
import { previousSceneWithSummary, type ImagePromptRequest, type ImagePromptResponse } from '@solo-rpg/shared'
import type { FastifyBaseLogger as Logger } from 'fastify'
import type { Config } from '../config.js'
import type { StorageProvider } from '../vault/StorageProvider.js'
import { NotFoundError } from '../vault/StorageProvider.js'
import { describeAi, requireGameAi } from './gameAi.js'
import { AiError, chatCompletion, type ChatMessage } from './provider.js'

/** Odstraní obal, který model občas přidá navzdory pokynu: blok kódu nebo uvozovky kolem celého promptu */
export function cleanImagePrompt(raw: string): string {
  let text = raw.trim()
  const fenced = text.match(/^```[a-z]*\n([\s\S]*?)\n```$/i)
  if (fenced) text = fenced[1].trim()
  const quoted = text.match(/^["„“”](.*)["“”]$/s)
  return (quoted ? quoted[1] : text).trim()
}

/**
 * Připraví prompt pro generátor obrázků (Midjourney) podle zadání hráče – AI kampaně přiřazená použití `image-prompt`
 * (výchozí „AI pro prompty obrázků“), systémový prompt `prompts/image-prompt.md`. Volitelně přiloží shrnutí aktuální scény
 * a nejbližší předchozí scény se shrnutím, ze kterých má AI vytáhnout vizuální detaily. Nic neukládá.
 */
export async function generateImagePrompt(
  storage: StorageProvider,
  config: Config,
  gameName: string,
  sceneId: string,
  body: ImagePromptRequest,
  log?: Logger,
): Promise<ImagePromptResponse> {
  const detail = await storage.getGame(gameName)
  if (!detail) throw new NotFoundError(`Hra „${gameName}“ neexistuje.`)
  const scene = detail.scenes.find(s => s.id === sceneId)
  if (!scene) throw new NotFoundError(`Scéna „${sceneId}“ neexistuje.`)
  const ai = requireGameAi(config, await storage.getGameAi(gameName), 'image-prompt')

  let prompt: string
  try {
    prompt = (await fs.readFile(config.ai.imagePromptPath, 'utf8')).trim()
  } catch {
    throw new AiError(500, `Soubor s promptem pro přípravu promptu obrázku nenalezen: ${config.ai.imagePromptPath}`)
  }

  const sections = [`## Zadání obrázku\n${body.request.trim()}`]
  const previous = body.includePreviousSummary ? previousSceneWithSummary(detail.scenes, scene) : null
  // Chronologicky: předchozí scéna před aktuální
  if (previous) sections.push(`## Shrnutí předchozí scény „${previous.title}“\n${previous.summary.trim()}`)
  if (body.includeCurrentSummary && scene.summary.trim()) sections.push(`## Shrnutí aktuální scény „${scene.title}“\n${scene.summary.trim()}`)

  const messages: ChatMessage[] = [
    { role: 'system', content: prompt },
    { role: 'user', content: sections.join('\n\n') },
  ]
  if (config.ai.debug) {
    const dump = messages.map(m => `───── ${m.role.toUpperCase()} ─────\n${m.content}`).join('\n\n')
    log?.info(`[AI prompt obrázku] ${describeAi(ai)} scéna="${scene.title}"\n${dump}`)
  }
  const raw = await chatCompletion(ai.provider, messages, {
    apiKey: ai.apiKey,
    model: ai.model,
    maxTokens: config.ai.maxTokens,
    temperature: 0.7,
    meta: { purpose: 'image-prompt', game: gameName, scene: scene.title },
  })
  if (config.ai.debug) log?.info(`[AI prompt obrázku] odpověď modelu:\n${raw}`)
  const result = cleanImagePrompt(raw)
  if (!result) throw new AiError(502, 'AI vrátila prázdný prompt.')
  return { prompt: result }
}
