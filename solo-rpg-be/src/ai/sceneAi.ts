import fs from 'node:fs/promises'
import { campaignNarratorName, type Character, type DirectorEvent, type GameDetail, type NarrativeBrief, type Narrator, type SceneMeta, type StoryEntry } from '@solo-rpg/shared'
import type { FastifyBaseLogger as Logger } from 'fastify'
import type { Config } from '../config.js'
import { buildBriefSection } from '../director/briefPrompt.js'
import type { StorageProvider } from '../vault/StorageProvider.js'
import { NotFoundError } from '../vault/StorageProvider.js'
import { buildSceneContext, type SceneContext } from '../narrative/contextBuilder.js'
import { correctText } from './correction.js'
import { describeAi, requireGameAi } from './gameAi.js'
import { AiError, chatCompletionWith } from './provider.js'
import { buildMessages, parseAiReply, previousNarratorNames } from './scenePrompt.js'
import { buildRulesSection } from './rulesPrompt.js'
import type { ChatMessage } from './types.js'

export interface SceneReplyDraft {
  entries: StoryEntry[]
  raw: string
  context: SceneContext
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
  brief: NarrativeBrief | null
  /** Probíhající událost Režie, do které brief patří (jen u briefu s `eventId`) */
  event: DirectorEvent | null
  userPrompt: string
  budget: { contextTokens: number; transcriptTokens: number }
  /** Čas pro výběr kontextu kampaně (testy); výchozí = teď */
  now?: number
}

export interface SceneReplyPrompt {
  messages: ChatMessage[]
  context: SceneContext
  /** Postavy scény (hráčské i hrané AI) */
  inScene: Character[]
  playerCharacters: Character[]
  aiCharacters: Character[]
  narratorName: string
  /** Brief, který se do promptu skutečně dostal (jen v pokročilém režimu) */
  activeBrief: NarrativeBrief | null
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

  const advanced = scene.aiMode === 'advanced'
  // Základní režim: žádný kontext kampaně ani Režie – jen vypravěč, postavy, scéna a její průběh
  const context: SceneContext = advanced ? buildSceneContext(detail, scene, { budgetTokens: input.budget.contextTokens, now: input.now }) : { sections: [], included: [], dropped: 0, tokensUsed: 0 }
  const activeBrief = advanced ? input.brief : null
  const messages = buildMessages({
    defaultPrompt: input.defaultPrompt,
    rulesPrompt: input.rulesPrompt,
    narrator,
    narratorName,
    scene,
    playerCharacters,
    aiCharacters,
    entries,
    contextSections: context.sections,
    rejectedReasons: input.rejectedReasons,
    briefSection: activeBrief ? buildBriefSection(activeBrief, detail, input.event) : undefined,
    transcriptBudgetTokens: input.budget.transcriptTokens,
    userPrompt,
  })
  return { messages, context, inScene, playerCharacters, aiCharacters, narratorName, activeBrief }
}

/**
 * Nechá aktuálního vypravěče hry navrhnout pokračování scény: sestaví prompt (postavy, scéna, přepis; v pokročilém
 * režimu scény navíc kontext kampaně a Režie), zavolá AI, kterou má kampaň přiřazenou vypravěči, a odpověď rozparsuje na záznamy (je-li zapnutá korekce, nechá text ještě opravit).
 * **Nic neukládá** – o uložení rozhoduje hráč přes Suggestion → Accept (viz `narrative/suggestions.ts`).
 * `brief` se uplatní jen u scény v režimu `advanced`; základní režim ho ignoruje.
 */
export async function draftSceneReply(
  storage: StorageProvider,
  config: Config,
  gameName: string,
  sceneId: string,
  rejectedReasons: string[] = [],
  log?: Logger,
  brief: NarrativeBrief | null = null,
  /** Jednorázový pokyn hráče pro toto volání (markdown); prázdný = bez pokynu */
  userPrompt = '',
): Promise<SceneReplyDraft> {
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

  // Beat uvnitř probíhající události: AI dostane i její dosavadní průběh
  const event = scene.aiMode === 'advanced' && brief?.eventId ? ((await storage.getSceneDirector(gameName, sceneId))?.event ?? null) : null
  const { messages, context, inScene, playerCharacters, aiCharacters, narratorName, activeBrief } = buildSceneReplyPrompt({
    detail,
    scene,
    narrator,
    entries,
    defaultPrompt,
    rulesPrompt: scene.rulesInAi ? await buildRulesSection(config, detail.setup) : '',
    rejectedReasons,
    brief,
    event,
    userPrompt,
    budget: { contextTokens: config.ai.contextTokens, transcriptTokens: config.ai.transcriptTokens },
  })
  if (config.ai.debug) {
    const dump = messages.map(m => `───── ${m.role.toUpperCase()} ─────\n${m.content}`).join('\n\n')
    log?.info(
      `[AI] ${describeAi(ai)} scéna="${scene.title}" režim=${scene.aiMode} hráč=[${playerCharacters.map(c => c.name).join(', ')}] AI=[${aiCharacters.map(c => c.name).join(', ')}] kontext≈${context.tokensUsed} tokenů (${context.included.length} položek, ${context.dropped} vynecháno)${activeBrief ? ` režie=${activeBrief.id}` : ''}${userPrompt.trim() ? ' prompt=ano' : ''}\n${dump}`,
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
  return { entries: newEntries, raw: correction.text, context }
}
