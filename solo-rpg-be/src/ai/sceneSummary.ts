import fs from 'node:fs/promises'
import { SCENE_TITLE_MAX, aiUsageForScene, campaignNarratorName, cleanSceneTitle, isDefaultSceneTitle, proseLeadingHeading, remoteCharacterNote, sceneParticipants, type AiUsage, type Character, type SceneMeta, type SceneSummaryResponse } from '@solo-rpg/shared'
import { z } from 'zod'
import type { FastifyBaseLogger as Logger } from 'fastify'
import type { Config } from '../config.js'
import type { StorageProvider } from '../vault/StorageProvider.js'
import { NotFoundError } from '../vault/StorageProvider.js'
import { describeAi, requireGameAi } from './gameAi.js'
import { AiError, chatCompletion, type ChatMessage } from './provider.js'
import { formatTranscript, storyEntries } from '@solo-rpg/module-sdk/server'
import { proseDocToMarkdown } from '../vault/proseMarkdown.js'
import { buildRulesSection } from './rulesPrompt.js'

/**
 * Nechá model shrnout děj scény (AI přiřazená použití `summary` / `summary-adult`, prompt ze souboru
 * `prompts/scene-summary-prompt.md`). Výsledek se neukládá – FE ho vloží do pole „Shrnutí“ v dialogu scény.
 */
export async function summarizeScene(storage: StorageProvider, config: Config, gameName: string, sceneId: string, log?: Logger): Promise<SceneSummaryResponse> {
  const detail = await storage.getGame(gameName)
  if (!detail) throw new NotFoundError(`Hra „${gameName}“ neexistuje.`)
  const scene = detail.scenes.find(s => s.id === sceneId)
  if (!scene) throw new NotFoundError(`Scéna „${sceneId}“ neexistuje.`)
  // Scény označené jako obsah pro dospělé shrnuje AI přiřazená použití `summary-adult`, ostatní `summary`
  const ai = requireGameAi(config, await storage.getGameAi(gameName), summaryUsage(scene))

  const entries = (await storage.getSceneEntries(gameName, sceneId)) ?? []
  // Próza: místo přepisu replik se shrnuje souvislý text editoru (bez obrázků)
  const isProse = scene.mode === 'prose'
  const proseDoc = isProse ? await storage.getSceneDocument(gameName, sceneId) : null
  const proseText = proseDoc ? proseDocToMarkdown(proseDoc, () => null).trim() : ''
  if (isProse ? !proseText : storyEntries(entries).length === 0) {
    throw new AiError(400, isProse ? 'Scéna zatím nemá žádný text – není co shrnout.' : 'Scéna zatím nemá žádné záznamy – není co shrnout.')
  }

  // Výchozí název „Scéna N“ se nahradí: úvodním nadpisem H1 prózy, jinak názvem, který navrhne AI spolu se shrnutím
  const defaultTitle = isDefaultSceneTitle(scene.title)
  const headingTitle = defaultTitle ? proseLeadingHeading(proseDoc) : null
  const askTitle = defaultTitle && !headingTitle

  let prompt: string
  try {
    prompt = await fs.readFile(config.ai.summaryPromptPath, 'utf8')
  } catch {
    throw new AiError(500, `Soubor s promptem pro shrnutí scény nenalezen: ${config.ai.summaryPromptPath}`)
  }

  const characters = summaryCharacters(detail.setup.characters, scene)

  const sections: string[] = []
  const sceneLines = [`## Scéna: ${scene.title}`]
  if (scene.location) sceneLines.push(`Lokace: ${scene.location}`)
  if (scene.description.trim()) sceneLines.push(scene.description.trim())
  sections.push(sceneLines.join('\n'))
  if (characters.length) {
    sections.push(summaryCharactersMarkdown(characters, scene))
  }
  if (scene.summary.trim()) sections.push(`## Dosavadní shrnutí (nahraď novým, aktualizovaným)\n${scene.summary.trim()}`)
  sections.push(isProse ? `## Text scény (próza)\n${proseText}` : `## Přepis scény\n${formatTranscript(entries, characters, campaignNarratorName(detail.setup.narratorName))}`)
  sections.push(askTitle
    ? '## Úkol\nShrň děj této scény podle pokynů. Scéna má zatím jen výchozí název, proto na úplný konec přidej blok ```json '
      + 's klíčem `"title"` – krátkým výstižným názvem scény (česky, nejvýše 6 slov, bez uvozovek a bez slova „Scéna“), '
      + 'např. `{"title": "Přepadení u brodu"}`.'
    : '## Úkol\nShrň děj této scény podle pokynů.')

  const messages: ChatMessage[] = [
    // Pravidla se ke shrnutí přikládají vždy
    { role: 'system', content: [prompt.trim(), await buildRulesSection(config, detail.setup)].filter(Boolean).join('\n\n') },
    { role: 'user', content: sections.join('\n\n') },
  ]
  if (config.ai.debug) {
    const dump = messages.map(m => `───── ${m.role.toUpperCase()} ─────\n${m.content}`).join('\n\n')
    log?.info(`[AI shrnutí] ${describeAi(ai)} scéna="${scene.title}"\n${dump}`)
  }
  const raw = await chatCompletion(ai.provider, messages, {
    apiKey: ai.apiKey,
    model: ai.model,
    maxTokens: config.ai.maxTokens,
    // Shrnutí má být věcné a stabilní, ne kreativní
    temperature: Math.min(config.ai.temperature, 0.3),
    meta: { purpose: 'summary', game: gameName, scene: scene.title },
  })
  if (config.ai.debug) log?.info(`[AI shrnutí] odpověď modelu:\n${raw}`)

  const { summary, title: aiTitle } = parseSummaryReply(raw)
  const proposed = headingTitle ?? (askTitle ? aiTitle : null)
  const title = proposed ? uniqueSceneTitle(proposed, detail.scenes.filter(s => s.id !== scene.id).map(s => s.title)) : null
  return { summary, title, raw }
}

/** Postavy pro shrnutí: i ty, které ve scéně mluvily a pak byly ze seznamu odebrány */
export function summaryCharacters(characters: readonly Character[], scene: Pick<SceneMeta, 'mode' | 'characters' | 'speakers'>): Character[] {
  const participants = sceneParticipants(scene)
  return characters.filter(c => participants.includes(c.name))
}

export function summaryCharactersMarkdown(characters: readonly Character[], scene: Pick<SceneMeta, 'remoteCharacters'>): string {
  const lines = characters.map(c => `- ${c.nickname === c.name ? c.name : `${c.nickname} (${c.name})`}${remoteCharacterNote(scene, c.name)}`)
  return ['## Postavy ve scéně', ...lines].join('\n')
}

/** Název, který nekoliduje s ostatními scénami (bez ohledu na velikost písmen): při shodě přidá „ (2)“, „ (3)“… */
export function uniqueSceneTitle(title: string, taken: readonly string[]): string {
  const used = new Set(taken.map(t => t.trim().toLocaleLowerCase('cs')))
  if (!used.has(title.toLocaleLowerCase('cs'))) return title
  for (let n = 2; ; n++) {
    const suffix = ` (${n})`
    const candidate = `${title.slice(0, SCENE_TITLE_MAX - suffix.length).trim()}${suffix}`
    if (!used.has(candidate.toLocaleLowerCase('cs'))) return candidate
  }
}

/** Které použití AI shrnuje danou scénu: scény s obsahem pro dospělé mají vlastní (typicky necenzurovanou) AI */
export function summaryUsage(scene: Pick<SceneMeta, 'adult'>): AiUsage {
  return aiUsageForScene('summary', scene)
}

const TitleBlockSchema = z.object({ title: z.string().optional() })

/**
 * Oddělí od odpovědi závěrečný ```json blok s navrženým názvem scény (`title`). Bez bloku / s nevalidním JSON → shrnutí
 * celé, název null. Výchozí název „Scéna N“ se zahodí.
 */
export function parseSummaryReply(raw: string): { summary: string; title: string | null } {
  const text = raw.trim()
  const match = /```(?:json)?\s*(\{[\s\S]*?\})\s*```\s*$/i.exec(text)
  if (!match) return { summary: text, title: null }
  const summary = text.slice(0, match.index).trim()
  try {
    const block = TitleBlockSchema.parse(JSON.parse(match[1]))
    return { summary, title: block.title ? cleanSceneTitle(block.title) : null }
  } catch {
    return { summary, title: null }
  }
}
