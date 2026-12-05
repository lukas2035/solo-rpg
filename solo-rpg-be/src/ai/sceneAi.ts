import fs from 'node:fs/promises'
import { campaignNarratorName, type Character, type GameDetail, type Narrator, type SceneMeta, type StoryEntry } from '@solo-rpg/shared'
import type { FastifyBaseLogger as Logger } from 'fastify'
import type { Config } from '../config.js'
import type { StorageProvider } from '../vault/StorageProvider.js'
import { NotFoundError } from '../vault/StorageProvider.js'
import { NO_ADDITIONS, type NarratorAdditions, type NarratorPipeline } from '../narrative/narratorPipeline.js'
import { correctText } from './correction.js'
import { describeAi, requireGameAi } from './gameAi.js'
import { AiError, chatCompletionWith } from './provider.js'
import { buildMessages, parseAiReply, previousNarratorNames } from './scenePrompt.js'
import { buildRulesSection } from './rulesPrompt.js'
import type { ChatMessage } from './types.js'

export interface SceneReplyDraft {
  entries: StoryEntry[]
  raw: string
  /** Co přispěvatelé (moduly) vložili do promptu */
  included: string[]
  /** Data přispěvatelů pro `AiSuggestion.moduleTags` */
  tags: Record<string, unknown>
}

/** Vše načtené, z čeho se skládá požadavek na AI vypravěče scény */
export interface SceneReplyPromptInput {
  detail: GameDetail
  scene: SceneMeta
  narrator: Narrator
  entries: StoryEntry[]
  defaultPrompt: string
  /** Sekce o kostkách a pravidlech (`rulesPrompt.ts`); prázdná = bez ní */
  rulesPrompt: string
  rejectedReasons: string[]
  /** Sekce přispěvatelů (moduly) po slotech; bez nich je prompt čistě základní */
  additions?: Pick<NarratorAdditions, 'context' | 'direction'>
  userPrompt: string
  budget: { transcriptTokens: number }
}

export interface SceneReplyPrompt {
  messages: ChatMessage[]
  /** Postavy scény (hráčské i hrané AI) */
  inScene: Character[]
  playerCharacters: Character[]
  aiCharacters: Character[]
  narratorName: string
}

/** Sestaví zprávy pro AI vypravěče scény – čistá funkce bez volání AI a úložiště */
export function buildSceneReplyPrompt(input: SceneReplyPromptInput): SceneReplyPrompt {
  const { detail, scene, narrator, entries, userPrompt } = input
  // Vůči AI vystupuje vypravěč vždy pod jednotným názvem kampaně
  const narratorName = campaignNarratorName(detail.setup.narratorName)

  const inScene = detail.setup.characters.filter(c => scene.characters.includes(c.name))
  const aiSet = new Set(scene.aiCharacters)
  const aiCharacters = inScene.filter(c => aiSet.has(c.name))
  const playerCharacters = inScene.filter(c => !aiSet.has(c.name))

  const messages = buildMessages({
    defaultPrompt: input.defaultPrompt,
    rulesPrompt: input.rulesPrompt,
    narrator,
    narratorName,
    scene,
    playerCharacters,
    aiCharacters,
    entries,
    contextSections: input.additions?.context,
    rejectedReasons: input.rejectedReasons,
    directionSections: input.additions?.direction,
    transcriptBudgetTokens: input.budget.transcriptTokens,
    userPrompt,
  })
  return { messages, inScene, playerCharacters, aiCharacters, narratorName }
}

export interface DraftSceneReplyOptions {
  /** Důvody odmítnutí předchozích návrhů ve scéně */
  rejectedReasons?: string[]
  log?: Logger
  /** Jednorázový pokyn hráče pro toto volání (markdown); prázdný = bez pokynu */
  userPrompt?: string
  /** Hooky přispěvatelů (moduly); bez nich čistě základní vypravěč */
  narrator?: NarratorPipeline
}

/**
 * Nechá aktuálního vypravěče hry navrhnout pokračování scény: sestaví prompt (postavy, scéna, přepis + sekce
 * přispěvatelů z hooku `beforeGenerate`), zavolá AI, kterou má kampaň přiřazenou vypravěči, a odpověď rozparsuje na
 * záznamy (je-li zapnutá korekce, nechá text ještě opravit).
 * **Nic neukládá** – o uložení rozhoduje hráč přes Suggestion → Accept (viz `narrative/suggestions.ts`).
 */
export async function draftSceneReply(
  storage: StorageProvider,
  config: Config,
  gameName: string,
  sceneId: string,
  options: DraftSceneReplyOptions = {},
): Promise<SceneReplyDraft> {
  const { rejectedReasons = [], log, userPrompt = '' } = options
  const detail = await storage.getGame(gameName)
  if (!detail) throw new NotFoundError(`Hra „${gameName}“ neexistuje.`)
  // AI přiřazená v kampani vypravěči hraných scén
  const aiConfig = await storage.getGameAi(gameName)
  const ai = requireGameAi(config, aiConfig, 'narrator')
  const scene = detail.scenes.find(s => s.id === sceneId)
  if (!scene) throw new NotFoundError(`Scéna „${sceneId}“ neexistuje.`)

  const narrator = detail.setup.narrators.find(n => n.name === scene.narrator) ?? null
  if (!narrator) throw new AiError(400, 'Scéna nemá vypravěče – vyber ho přes 🎭.')

  const entries = (await storage.getSceneEntries(gameName, sceneId)) ?? []

  let defaultPrompt: string
  try {
    defaultPrompt = await fs.readFile(config.ai.promptPath, 'utf8')
  } catch {
    throw new AiError(500, `Soubor s výchozím promptem nenalezen: ${config.ai.promptPath}`)
  }

  const budget = { contextTokens: config.ai.contextTokens, transcriptTokens: config.ai.transcriptTokens }
  const additions = options.narrator ? await options.narrator.beforeGenerate({ game: gameName, detail, scene, entries, userPrompt, rejectedReasons, budget }) : NO_ADDITIONS
  const { messages, inScene, playerCharacters, aiCharacters, narratorName } = buildSceneReplyPrompt({
    detail,
    scene,
    narrator,
    entries,
    defaultPrompt,
    rulesPrompt: scene.rulesInAi ? await buildRulesSection(config, detail.setup) : '',
    rejectedReasons,
    additions,
    userPrompt,
    budget,
  })
  if (config.ai.debug) {
    const dump = messages.map(m => `───── ${m.role.toUpperCase()} ─────\n${m.content}`).join('\n\n')
    const modules = Object.keys(additions.tags)
    log?.info(
      `[AI] ${describeAi(ai)} scéna="${scene.title}" režim=${scene.aiMode} hráč=[${playerCharacters.map(c => c.name).join(', ')}] AI=[${aiCharacters.map(c => c.name).join(', ')}] kontext=${additions.included.length} položek${modules.length ? ` moduly=[${modules.join(', ')}]` : ''}${userPrompt.trim() ? ' prompt=ano' : ''}\n${dump}`,
    )
  }
  // Řádky uvozené názvem vypravěče kampaně (nebo jménem dřívějšího vypravěče scény) se uloží pod aktuálního
  const aliases = [narratorName, ...previousNarratorNames(entries, narrator)]
  const parse = (text: string) => parseAiReply(text, inScene, narrator, aliases)
  // Odpověď, kterou nejde převést na záznamy (odmítnutí, prázdný text…), se celá uloží do historie AI požadavků
  const { raw, entries: generated } = await chatCompletionWith(
    ai.provider,
    messages,
    {
      apiKey: ai.apiKey,
      model: ai.model,
      maxTokens: config.ai.maxTokens,
      temperature: config.ai.temperature,
      meta: { purpose: 'narrator', game: gameName, scene: scene.title },
    },
    result => {
      const parsed = parse(result.content)
      if (parsed.length === 0) throw new AiError(502, 'Odpověď AI se nepodařilo převést na záznamy scény.')
      return { raw: result.content, entries: parsed }
    },
  )
  if (config.ai.debug) log?.info(`[AI] odpověď modelu:\n${raw}`)

  // Jazyková korekce (je-li zapnutá): opravený text musí mít stejné mluvčí ve stejném pořadí, jinak platí původní
  const speakers = (list: StoryEntry[]) => list.map(e => e.characterName ?? `\u0000${e.narratorName ?? ''}`).join('\n')
  const correction = await correctText(config, aiConfig, raw, {
    game: gameName,
    scene: scene.title,
    log,
    validate: corrected => (speakers(parse(corrected)) === speakers(generated) ? null : 'Korektor změnil rozdělení textu na repliky nebo jejich mluvčí.'),
  })
  const newEntries = correction.corrected ? parse(correction.text) : generated
  return { entries: newEntries, raw: correction.text, included: additions.included, tags: additions.tags }
}
