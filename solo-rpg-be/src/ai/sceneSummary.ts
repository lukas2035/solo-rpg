import fs from 'node:fs/promises'
import { QuestProposalSchema, SCENE_TITLE_MAX, campaignNarratorName, cleanSceneTitle, isDefaultSceneTitle, proseLeadingHeading, type AiUsage, type Quest, type QuestProposal, type SceneMeta, type SceneSummaryResponse } from '@solo-rpg/shared'
import { z } from 'zod'
import type { FastifyBaseLogger as Logger } from 'fastify'
import type { Config } from '../config.js'
import type { StorageProvider } from '../vault/StorageProvider.js'
import { NotFoundError } from '../vault/StorageProvider.js'
import { describeAi, requireGameAi } from './gameAi.js'
import { AiError, chatCompletion, type ChatMessage } from './provider.js'
import { formatTranscript, storyEntries } from './scenePrompt.js'
import { proseDocToMarkdown } from '../vault/proseMarkdown.js'
import { buildRulesSection } from './rulesPrompt.js'

/**
 * Nechá model shrnout děj scény (stejný AI provider + model jako AI vypravěč, jiný prompt ze souboru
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

  const characters =  detail.setup.characters.filter(c => scene.characters.includes(c.name))

  const sections: string[] = []
  const sceneLines = [`## Scéna: ${scene.title}`]
  if (scene.location) sceneLines.push(`Lokace: ${scene.location}`)
  if (scene.description.trim()) sceneLines.push(scene.description.trim())
  sections.push(sceneLines.join('\n'))
  if (characters.length) {
    sections.push(`## Postavy ve scéně\n${characters.map(c => (c.nickname === c.name ? `- ${c.name}` : `- ${c.nickname} (${c.name})`)).join('\n')}`)
  }
  if (scene.summary.trim()) sections.push(`## Dosavadní shrnutí (nahraď novým, aktualizovaným)\n${scene.summary.trim()}`)
  sections.push(formatExistingQuests(detail.quests))
  sections.push(isProse ? `## Text scény (próza)\n${proseText}` : `## Přepis scény\n${formatTranscript(entries, characters, campaignNarratorName(detail.setup.narratorName))}`)
  sections.push(askTitle
    ? '## Úkol\nShrň děj této scény podle pokynů a na konec přidej JSON blok s novými questy (nebo prázdným seznamem).\n'
      + 'Scéna má zatím jen výchozí název, proto do stejného JSON bloku přidej i klíč `"title"` s krátkým výstižným názvem scény '
      + '(česky, nejvýše 6 slov, bez uvozovek a bez slova „Scéna“), např. `{"title": "Přepadení u brodu", "quests": []}`.'
    : '## Úkol\nShrň děj této scény podle pokynů a na konec přidej JSON blok s novými questy (nebo prázdným seznamem).')

  const messages: ChatMessage[] = [
    // Pravidla se ke shrnutí přikládají vždy (přepínač rulesInAi se týká jen generování textů vypravěče)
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

  const { summary, quests, title: aiTitle } = parseSummaryReply(raw, detail.quests)
  const proposed = headingTitle ?? (askTitle ? aiTitle : null)
  const title = proposed ? uniqueSceneTitle(proposed, detail.scenes.filter(s => s.id !== scene.id).map(s => s.title)) : null
  return { summary, quests, title, raw }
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
  return scene.adult ? 'summary-adult' : 'summary'
}

/** Seznam existujících questů pro model – aby nenavrhoval duplikáty (název, stav, první řádek popisu) */
export function formatExistingQuests(quests: readonly Quest[]): string {
  if (!quests.length) return '## Existující questy\n(zatím žádné)'
  const lines = quests.map(q => {
    const firstLine = q.description.trim().split('\n').find(l => l.trim())?.trim() ?? ''
    return `- ${q.title} [${q.status}]${firstLine ? ` – ${firstLine}` : ''}`
  })
  return `## Existující questy (nenavrhuj znovu ani pod jiným názvem)\n${lines.join('\n')}`
}

const QuestBlockSchema = z.object({ quests: z.array(QuestProposalSchema).default([]), title: z.string().optional() })

/**
 * Oddělí od odpovědi závěrečný ```json blok s navrženými questy (a případně názvem scény `title`). Bez bloku / s nevalidním
 * JSON → shrnutí celé, questy prázdné, název null.
 * Návrhy shodné názvem (bez ohledu na velikost písmen) s existujícím questem se vyhodí – pojistka proti duplikaci.
 */
export function parseSummaryReply(raw: string, existing: readonly Pick<Quest, 'title'>[]): { summary: string; quests: QuestProposal[]; title: string | null } {
  const text = raw.trim()
  const match = /```(?:json)?\s*(\{[\s\S]*?\})\s*```\s*$/i.exec(text)
  if (!match) return { summary: text, quests: [], title: null }
  const summary = text.slice(0, match.index).trim()
  let quests: QuestProposal[]
  let title: string | null
  try {
    const block = QuestBlockSchema.parse(JSON.parse(match[1]))
    quests = block.quests
    title = block.title ? cleanSceneTitle(block.title) : null
  } catch {
    return { summary, quests: [], title: null }
  }
  const taken = new Set(existing.map(q => q.title.trim().toLocaleLowerCase('cs')))
  const unique: QuestProposal[] = []
  for (const q of quests) {
    const key = q.title.trim().toLocaleLowerCase('cs')
    if (!key || taken.has(key)) continue
    taken.add(key)
    unique.push({ title: q.title.trim(), description: q.description.trim() })
  }
  return { summary, quests: unique, title }
}
