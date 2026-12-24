import fs from 'node:fs/promises'
import { AiError, ConflictError, NotFoundError, ValidationError, type ModuleServerContext } from '@solo-rpg/module-sdk/server'
import type { SceneMeta } from '@solo-rpg/shared'
import {
  CHOICES_GENERATOR_ID,
  DifficultySchema,
  EMPTY_STATE,
  GamebookStateSchema,
  MAX_TURNS,
  TURN_GENERATOR_ID,
  parseSettings,
  type AcceptRequest,
  type ChooseRequest,
  type ChooseResponse,
  type Decision,
  type Difficulty,
  type GamebookSettings,
  type GamebookState,
  type ParsedChoice,
  type RevertRequest,
  type SceneView,
  type StartRequest,
  type TurnOutput,
  type TurnRequest,
} from '../shared/index.js'
import { decide, rollD100, type RollDice } from './dice.js'
import { CHOICES_MAX_TOKENS, MAX_TOKENS, buildTurnMessages, sceneText, type TurnMessagesInput } from './messages.js'
import { parseReply } from './parse.js'

const STATE_KEY = 'state'

/** Prompty se čtou při každém běhu, ať je jde ladit bez restartu serveru */
async function readPrompt(file: string): Promise<string> {
  const url = new URL(`./prompts/${file}`, import.meta.url)
  try {
    return await fs.readFile(url, 'utf8')
  } catch {
    throw new AiError(500, `Soubor s promptem modulu Gamebook nenalezen: ${url.pathname}`)
  }
}

export class GamebookService {
  /** Scény, ve kterých právě běží AI nebo se mění stav */
  private readonly locked = new Set<string>()
  private readonly generating = new Set<string>()

  constructor(
    private readonly ctx: ModuleServerContext,
    /** Zdroj hodů – testy ho podstrčí */
    public roll: RollDice = rollD100,
  ) {}

  // ---------- čtení ----------

  private async state(game: string, sceneId: string): Promise<GamebookState> {
    const parsed = GamebookStateSchema.safeParse(await this.ctx.data.get<unknown>(game, STATE_KEY, sceneId))
    return parsed.success ? parsed.data : EMPTY_STATE
  }

  private async settings(game: string): Promise<GamebookSettings> {
    return parseSettings(await this.ctx.settings<unknown>(game))
  }

  private async scene(game: string, sceneId: string): Promise<SceneMeta> {
    const detail = await this.ctx.storage.getGame(game)
    if (!detail) throw new NotFoundError(`Hra „${game}“ neexistuje.`)
    const scene = detail.scenes.find(s => s.id === sceneId)
    if (!scene) throw new NotFoundError(`Scéna „${sceneId}“ v kampani neexistuje.`)
    if (scene.mode !== 'prose') throw new ValidationError('Gamebook jde hrát jen ve scéně typu próza.')
    return scene
  }

  private async text(game: string, sceneId: string, settings: GamebookSettings) {
    return sceneText(await this.ctx.storage.getSceneDocument(game, sceneId), settings.sceneTextTokens)
  }

  async view(game: string, sceneId: string): Promise<SceneView> {
    await this.scene(game, sceneId)
    return this.viewOf(game, sceneId, await this.state(game, sceneId))
  }

  private async viewOf(game: string, sceneId: string, state: GamebookState): Promise<SceneView> {
    const text = await this.text(game, sceneId, await this.settings(game))
    return { state, running: this.generating.has(sceneId), hasText: text !== null, textOmitted: text?.omitted ?? false }
  }

  // ---------- zápis ----------

  private async save(game: string, sceneId: string, state: GamebookState): Promise<GamebookState> {
    const next = { ...state, turns: state.turns.slice(-MAX_TURNS) }
    await this.ctx.data.set(game, STATE_KEY, next, sceneId)
    return next
  }

  /** Ve scéně běží nejvýš jedna změna naráz; `generates` = uvnitř se volá AI (klient ukáže „AI píše…“) */
  private async exclusive<T>(game: string, sceneId: string, generates: boolean, fn: (scene: SceneMeta) => Promise<T>): Promise<T> {
    if (this.locked.has(sceneId)) throw new ConflictError('Ve scéně už AI píše – počkej, až skončí.')
    this.locked.add(sceneId)
    if (generates) this.generating.add(sceneId)
    try {
      return await fn(await this.scene(game, sceneId))
    } finally {
      this.locked.delete(sceneId)
      this.generating.delete(sceneId)
    }
  }

  /** Změna stavu bez AI */
  private async change(game: string, sceneId: string, fn: (state: GamebookState) => GamebookState | Promise<GamebookState>): Promise<SceneView> {
    return this.exclusive(game, sceneId, false, async () => this.viewOf(game, sceneId, await this.save(game, sceneId, await fn(await this.state(game, sceneId)))))
  }

  /** Úvod scény: uloží zadání a 🔞 do scény a vygeneruje první text */
  async start(game: string, sceneId: string, request: StartRequest): Promise<SceneView> {
    await this.exclusive(game, sceneId, true, async scene => {
      const state = await this.state(game, sceneId)
      if (state.draft) throw new ConflictError('Vygenerovaný text ještě není ve scéně – vlož ho, nebo zahoď.')
      if (state.turns.length || state.pending || (await this.text(game, sceneId, await this.settings(game)))) {
        throw new ValidationError('Začít jde jen v prázdné scéně.')
      }
      if (scene.aiPrompt !== request.brief || scene.adult !== request.adult) {
        await this.ctx.storage.updateScene(game, sceneId, { title: scene.title, aiPrompt: request.brief, adult: request.adult })
      }
      await this.generateTurn(game, sceneId, state, '')
    })
    return this.view(game, sceneId)
  }

  /** Výběr varianty: hodí se hned a výsledek se uloží, takže po chybě AI platí stejný hod */
  async choose(game: string, sceneId: string, request: ChooseRequest): Promise<ChooseResponse> {
    const result: { decision?: Decision } = {}
    const view = await this.change(game, sceneId, async state => {
      if (state.draft) throw new ConflictError('Vygenerovaný text ještě není ve scéně – vlož ho, nebo zahoď.')
      if (state.pending) throw new ConflictError('Volba už padla – pokračuj v ní, nebo se vrať k variantám.')
      let option: { choiceId: string | null; text: string; difficulty: Difficulty }
      if ('choiceId' in request) {
        const choice = state.turns.at(-1)?.choices.find(c => c.id === request.choiceId)
        if (!choice) throw new ValidationError('Tahle varianta už neplatí.')
        option = { choiceId: choice.id, text: choice.text, difficulty: choice.difficulty }
      } else {
        option = { choiceId: null, text: request.text, difficulty: DifficultySchema.parse(request.difficulty) }
      }
      const decision = decide(option, (await this.settings(game)).chances, this.roll)
      result.decision = decision
      return { ...state, pending: decision }
    })
    return { decision: result.decision!, view }
  }

  /** Zpět k variantám: zruší volbu, na kterou AI ještě nenapsala text */
  cancelPending(game: string, sceneId: string): Promise<SceneView> {
    return this.change(game, sceneId, state => {
      if (state.draft) throw new ConflictError('Text k volbě už je napsaný – vlož ho, nebo zahoď.')
      return { ...state, pending: null }
    })
  }

  /** Vygeneruje pokračování z rozhodnuté volby (bez tahů úvod scény) a uloží ho jako koncept */
  async turn(game: string, sceneId: string, request: TurnRequest): Promise<SceneView> {
    await this.exclusive(game, sceneId, true, async () => {
      const state = await this.state(game, sceneId)
      if (state.draft) throw new ConflictError('Vygenerovaný text ještě není ve scéně – vlož ho, nebo zahoď.')
      if (!state.pending && state.turns.length) throw new ValidationError('Nejdřív vyber, jak pokračovat.')
      await this.generateTurn(game, sceneId, state, request.instruction)
    })
    return this.view(game, sceneId)
  }

  /** Klient vložil koncept do prózy → stane se tahem; opakované volání nic nezdvojí */
  accept(game: string, sceneId: string, request: AcceptRequest): Promise<SceneView> {
    return this.change(game, sceneId, state => {
      const { draft } = state
      if (draft?.runId === request.runId) {
        const { text: _text, ...turn } = draft
        return { turns: [...state.turns, { ...turn, firstBlockId: request.firstBlockId }], pending: null, draft: null }
      }
      if (state.turns.some(t => t.runId === request.runId)) return state
      throw new ValidationError('Tento text už ve scéně nečeká na vložení.')
    })
  }

  /** Zahodí nevložený text; volba i hod zůstanou, AI může psát znovu */
  discardDraft(game: string, sceneId: string): Promise<SceneView> {
    return this.change(game, sceneId, state => ({ ...state, draft: null }))
  }

  /** Jen varianty k hotovému textu: u posledního tahu je nahradí, bez tahů založí tah bez textu */
  async choices(game: string, sceneId: string): Promise<SceneView> {
    await this.exclusive(game, sceneId, true, async () => {
      const state = await this.state(game, sceneId)
      if (state.draft) throw new ConflictError('Vygenerovaný text ještě není ve scéně – vlož ho, nebo zahoď.')
      if (state.pending) throw new ConflictError('Volba už padla – pokračuj v ní, nebo se vrať k variantám.')
      if (!(await this.text(game, sceneId, await this.settings(game)))) throw new ValidationError('Scéna zatím nemá žádný text.')
      const last = state.turns.at(-1)
      const { runId, output } = await this.run(game, sceneId, CHOICES_GENERATOR_ID, state, { kind: 'choices', replaced: last?.choices ?? [] })
      const fresh = { runId, choices: this.withIds(output.choices), ending: output.ending }
      const turns = last
        ? [...state.turns.slice(0, -1), { ...last, ...fresh }]
        : [{ id: this.ctx.newId('trn'), createdAt: Date.now(), decision: null, hasText: false, firstBlockId: null, ...fresh }]
      await this.save(game, sceneId, { ...state, turns })
    })
    return this.view(game, sceneId)
  }

  /** Odebere poslední tah (text z prózy odřízl klient); platí zase předchozí varianty, nebo volba tahu čeká na nový text */
  revert(game: string, sceneId: string, request: RevertRequest): Promise<SceneView> {
    return this.change(game, sceneId, state => {
      if (state.draft) throw new ConflictError('Vygenerovaný text ještě není ve scéně – vlož ho, nebo zahoď.')
      const last = state.turns.at(-1)
      if (!last) throw new ValidationError('Ve scéně není žádný tah, který by šlo vrátit.')
      if (request.keepDecision && !last.hasText) throw new ValidationError('Poslední tah nemá text, který by šlo napsat znovu.')
      return { ...state, turns: state.turns.slice(0, -1), pending: request.keepDecision ? last.decision : null }
    })
  }

  // ---------- AI ----------

  private withIds(choices: ParsedChoice[]) {
    return choices.map(c => ({ id: this.ctx.newId('chc'), ...c }))
  }

  private async generateTurn(game: string, sceneId: string, state: GamebookState, instruction: string): Promise<void> {
    const task: TurnMessagesInput['task'] = state.pending ? { kind: 'continue', decision: state.pending, instruction } : { kind: 'opening', instruction }
    const { runId, output } = await this.run(game, sceneId, TURN_GENERATOR_ID, state, task)
    await this.save(game, sceneId, {
      ...state,
      draft: {
        id: this.ctx.newId('trn'),
        runId,
        createdAt: Date.now(),
        decision: state.pending,
        hasText: true,
        choices: this.withIds(output.choices),
        ending: output.ending,
        text: output.text,
      },
    })
  }

  private async run(game: string, sceneId: string, generatorId: string, state: GamebookState, task: TurnMessagesInput['task']) {
    const settings = await this.settings(game)
    const [system, graph, text] = await Promise.all([readPrompt('turn.md'), this.ctx.storage.getGraph(game), this.text(game, sceneId, settings)])
    const pastDecisions = state.turns.flatMap(t => (t.decision ? [t.decision] : []))
    return this.ctx.generation.run<TurnOutput>({
      game,
      sceneId,
      generatorId,
      input: { task, settings },
      buildMessages: material => buildTurnMessages(material, { system, settings, graph, sceneText: text, pastDecisions, task }),
      parse: result => parseReply(result, { task: task.kind === 'choices' ? 'choices' : 'turn', choiceCount: settings.choiceCount }),
      options: { maxTokens: task.kind === 'choices' ? CHOICES_MAX_TOKENS : MAX_TOKENS[settings.length] },
    })
  }
}
