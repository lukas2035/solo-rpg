import { randomInt } from 'node:crypto'
import fs from 'node:fs/promises'
import { AiError, NotFoundError, ValidationError, type ModuleServerContext } from '@solo-rpg/module-sdk/server'
import { campaignNarratorName, type GameDetail, type SceneMeta } from '@solo-rpg/shared'
import {
  HiddenRollSchema,
  INTERPRET_GENERATOR_ID,
  TABLE_GENERATOR_ID,
  TableInputSchema,
  TableOutputSchema,
  memoryTitle,
  type HiddenRoll,
  type InterpretRequest,
  type InterpretResponse,
  type RollRequest,
  type RollResponse,
  type TableOutput,
  type TableRequest,
  type TableResponse,
} from '../shared/index.js'
import {
  INTERPRET_MAX_TOKENS,
  TABLE_MAX_TOKENS,
  buildInterpretMessages,
  buildTableMessages,
  hiddenRollMarkdown,
  parseInterpretation,
  parseTable,
  sceneTextFromEntries,
  sceneTextFromProse,
  type SceneText,
} from './table.js'

/** Prompty se čtou při každém běhu, ať je jde ladit bez restartu serveru */
async function readPrompt(file: string): Promise<string> {
  const url = new URL(`./prompts/${file}`, import.meta.url)
  try {
    return await fs.readFile(url, 'utf8')
  } catch {
    throw new AiError(500, `Soubor s promptem modulu Náhodná tabulka nenalezen: ${url.pathname}`)
  }
}

interface TableRun {
  input: TableRequest
  output: TableOutput
}

export class TableService {
  constructor(private readonly ctx: ModuleServerContext) {}

  /**
   * Vyrobí tabulku. Viditelná tabulka se tvoří bez skryté paměti – její řádky uvidí hráč a nesmí nic vyzradit.
   * Skrytá tabulka paměť zná a hráč dostane jen `runId` (běh je tajný).
   */
  async table(game: string, sceneId: string, request: TableRequest): Promise<TableResponse> {
    const system = await readPrompt('table.md')
    const { runId, output } = await this.ctx.generation.run<TableOutput>({
      game,
      sceneId,
      generatorId: TABLE_GENERATOR_ID,
      input: request,
      secret: request.hidden,
      buildMessages: async material =>
        buildTableMessages(material, { ...request, system, sceneText: await this.sceneText(game, material.detail, material.scene, request.fullScene) }),
      parse: result => ({ rows: parseTable(result.content, request.size) }),
      options: { maxTokens: TABLE_MAX_TOKENS[request.size], memory: request.hidden },
    })
    return { runId, size: request.size, hidden: request.hidden, rows: request.hidden ? null : output.rows }
  }

  /** Hod na tabulku. Skrytý hod se zapíše do skryté paměti scény a hráč se nedozví ani číslo, ani řádek */
  async roll(game: string, sceneId: string, request: RollRequest): Promise<RollResponse> {
    const { input, output } = await this.tableRun(game, sceneId, request.tableRunId)
    if (request.roll !== null && request.roll > input.size) throw new ValidationError(`Na tabulce ${input.size} možností nejde padnout ${request.roll}.`)
    const roll = request.roll ?? randomInt(1, input.size + 1)
    const row = output.rows[roll - 1]!
    if (!input.hidden) return { roll, row, memoryItemId: null }

    if (await this.hiddenRoll(game, sceneId, request.tableRunId)) throw new ValidationError('Na tuto skrytou tabulku už se házelo.')
    const data: HiddenRoll = { tableRunId: request.tableRunId, prompt: input.prompt, size: input.size, roll, row, rows: output.rows }
    const item = await this.ctx.memory.add(game, sceneId, {
      generatorId: TABLE_GENERATOR_ID,
      title: memoryTitle(input.prompt),
      markdown: hiddenRollMarkdown(input.prompt, input.size, roll, row),
      data,
      runId: request.tableRunId,
    })
    return { roll: null, row: null, memoryItemId: item.id }
  }

  /** Výklad hodu – navazující běh nad tabulkou; skrytá paměť je přiložená vždy */
  async interpret(game: string, sceneId: string, request: InterpretRequest): Promise<InterpretResponse> {
    const { input, output } = await this.tableRun(game, sceneId, request.tableRunId)
    let roll: number
    let row: string
    let title: string | null = null
    if (input.hidden) {
      const hidden = await this.hiddenRoll(game, sceneId, request.tableRunId)
      if (!hidden) throw new ValidationError('Na skrytou tabulku se ještě nehodilo (nebo byl výsledek smazán ze skryté paměti).')
      ;({ roll, row } = hidden.data)
      title = hidden.title
    } else {
      if (request.roll === null) throw new ValidationError('Chybí číslo, které padlo.')
      if (request.roll > input.size) throw new ValidationError(`Na tabulce ${input.size} možností nejde padnout ${request.roll}.`)
      roll = request.roll
      row = output.rows[roll - 1]!
    }

    const system = await readPrompt('interpret.md')
    const result = await this.ctx.generation.run<string>({
      game,
      sceneId,
      generatorId: INTERPRET_GENERATOR_ID,
      input: input.hidden ? { tableRunId: request.tableRunId } : { tableRunId: request.tableRunId, roll },
      parentRunId: request.tableRunId,
      secret: input.hidden,
      buildMessages: async material =>
        buildInterpretMessages(material, {
          prompt: input.prompt,
          size: input.size,
          roll,
          row,
          hidden: input.hidden,
          memoryTitle: title,
          system,
          sceneText: await this.sceneText(game, material.detail, material.scene, input.fullScene),
        }),
      parse: res => parseInterpretation(res.content),
      options: { maxTokens: INTERPRET_MAX_TOKENS },
    })
    return { runId: result.runId, text: result.output }
  }

  /** Konec textu scény; `whole` = celý text bez ořezu (volba hráče v dialogu, platí i pro výklad) */
  private async sceneText(game: string, detail: GameDetail, scene: SceneMeta, whole: boolean): Promise<SceneText | null> {
    const limit = whole ? Infinity : undefined
    const text = scene.mode === 'prose'
      ? sceneTextFromProse(await this.ctx.storage.getSceneDocument(game, scene.id), limit)
      : sceneTextFromEntries((await this.ctx.storage.getSceneEntries(game, scene.id)) ?? [], detail.setup.characters, campaignNarratorName(detail.setup.narratorName), limit)
    return text && whole ? { ...text, whole: true } : text
  }

  /** Úspěšný běh tabulky v této scéně */
  private async tableRun(game: string, sceneId: string, runId: string): Promise<TableRun> {
    if (!(await this.ctx.storage.getGame(game))) throw new NotFoundError(`Hra „${game}“ neexistuje.`)
    const run = await this.ctx.generation.getRun(game, runId)
    const input = TableInputSchema.safeParse(run?.input)
    const output = TableOutputSchema.safeParse(run?.output)
    if (!run || run.sceneId !== sceneId || run.generatorId !== TABLE_GENERATOR_ID || run.status !== 'ok' || !input.success || !output.success) {
      throw new ValidationError('Běh tabulky neexistuje nebo už byl smazán.')
    }
    if (output.data.rows.length !== input.data.size) throw new ValidationError('Běh tabulky má poškozený výstup.')
    return { input: input.data, output: output.data }
  }

  /** Skrytý hod na tabulku (položka skryté paměti zapsaná tímto modulem) */
  private async hiddenRoll(game: string, sceneId: string, tableRunId: string): Promise<{ title: string; data: HiddenRoll } | null> {
    for (const item of await this.ctx.memory.list(game, sceneId)) {
      if (item.runId !== tableRunId || item.generatorId !== TABLE_GENERATOR_ID) continue
      const data = HiddenRollSchema.safeParse(item.data)
      if (data.success) return { title: item.title, data: data.data }
    }
    return null
  }
}
