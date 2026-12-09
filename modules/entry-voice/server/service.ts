import { NotFoundError, ValidationError, type ModuleServerContext } from '@solo-rpg/module-sdk/server'
import { campaignNarratorName, proseTextBlocks } from '@solo-rpg/shared'
import {
  MAX_SPEECH_CHARS,
  speechText,
  splitSpeaker,
  textHash,
  VOICE_USAGE,
  type CharacterVoice,
  type ProseVoice,
  type SceneVoices,
  type SpeechAiOption,
  type VoiceRecording,
} from '../shared/index.js'

const itemKey = (itemId: string) => `voices/${itemId}`

/**
 * Namlouvání replik hrané scény a odstavců prózy: nahrávky jsou soubory modulu, odkaz a otisk textu jsou v kolekci
 * `voices` u scény (id položky = id repliky / odstavce)
 */
export class VoiceService {
  constructor(private readonly ctx: ModuleServerContext) {}

  /** Nahrávky scény; nahrávky smazaných replik / odstavců rovnou uklidí (i se souborem) */
  async list(game: string, sceneId: string): Promise<SceneVoices> {
    const scene = (await this.ctx.storage.listScenes(game)).find(s => s.id === sceneId)
    if (!scene) throw new NotFoundError('Scéna neexistuje.')
    const present = new Set(scene.mode === 'prose'
      ? proseTextBlocks(await this.ctx.storage.getSceneDocument(game, sceneId)).map(b => b.id)
      : (await this.ctx.storage.getSceneEntries(game, sceneId) ?? []).map(e => e.id))
    const result: SceneVoices = {}
    for (const { id, data } of await this.ctx.data.list<VoiceRecording>(game, 'voices', sceneId)) {
      if (present.has(id)) {
        result[id] = data
        continue
      }
      await this.ctx.files.delete(game, data.ref)
      await this.ctx.data.delete(game, itemKey(id), sceneId)
    }
    return result
  }

  /** Namluví repliku hrané scény (znovu namluvená nahradí předchozí nahrávku) */
  async narrate(game: string, sceneId: string, entryId: string): Promise<VoiceRecording> {
    const entries = await this.ctx.storage.getSceneEntries(game, sceneId)
    if (!entries) throw new NotFoundError('Scéna neexistuje.')
    const entry = entries.find(e => e.id === entryId)
    if (!entry) throw new NotFoundError('Replika ve scéně není – možná ji mezitím někdo smazal.')
    if (entry.kind === 'prompt' || entry.kind === 'background') throw new ValidationError('Namluvit jde jen repliku příběhu.')
    const ai = entry.characterName ? await this.characterVoice(game, [entry.characterName]) : undefined
    return this.record(game, sceneId, entryId, { source: entry.text, spoken: entry.text, ai, what: 'Replika', long: 'dlouhá' })
  }

  /**
   * Namluví odstavec prózy (podle uloženého dokumentu – FE ho před namlouváním uloží). Odstavec „Jméno: text“ se
   * jménem postavy nebo vypravěče se čte bez jména, u postavy jejím hlasem.
   */
  async narrateBlock(game: string, sceneId: string, blockId: string): Promise<VoiceRecording> {
    const block = proseTextBlocks(await this.ctx.storage.getSceneDocument(game, sceneId)).find(b => b.id === blockId)
    if (!block) throw new NotFoundError('Odstavec ve scéně není – možná ho mezitím někdo smazal.')
    const setup = (await this.ctx.storage.getGame(game))?.setup
    const characters = setup?.characters ?? []
    const speakers = [
      ...characters.flatMap(c => [c.name, c.nickname]),
      campaignNarratorName(setup?.narratorName),
    ]
    const { speaker, text } = splitSpeaker(block.text, speakers)
    const ai = speaker ? await this.characterVoice(game, [speaker]) : undefined
    return this.record(game, sceneId, blockId, { source: block.text, spoken: text, ai, what: 'Odstavec', long: 'dlouhý' })
  }

  /** Namluví text a uloží nahrávku k položce scény; `source` = text, ze kterého je otisk (zastaralost nahrávky) */
  private async record(
    game: string,
    sceneId: string,
    itemId: string,
    { source, spoken, ai, what, long }: { source: string; spoken: string; ai: string | undefined; what: string; long: string },
  ): Promise<VoiceRecording> {
    const text = speechText(spoken)
    if (!text) throw new ValidationError(`${what} nemá žádný text k namluvení.`)
    if (text.length > MAX_SPEECH_CHARS) throw new ValidationError(`${what} je na namluvení moc ${long} (${text.length} znaků, nejvýš ${MAX_SPEECH_CHARS}).`)

    const scene = (await this.ctx.storage.listScenes(game)).find(s => s.id === sceneId)
    const speech = await this.ctx.ai.speech(game, VOICE_USAGE, text, { scene: scene?.title, ai })
    const ref = await this.ctx.files.save(game, { filename: `${itemId}.mp3`, mimeType: speech.contentType, data: speech.audio })
    const previous = await this.ctx.data.get<VoiceRecording>(game, itemKey(itemId), sceneId)
    const recording: VoiceRecording = { ref, textHash: textHash(source), createdAt: Date.now() }
    await this.ctx.data.set(game, itemKey(itemId), recording, sceneId)
    if (previous && previous.ref !== ref) await this.ctx.files.delete(game, previous.ref)
    return recording
  }

  /** Hlasové AI kampaně pro výběr hlasu postavy */
  speechAis(game: string): Promise<SpeechAiOption[]> {
    return this.ctx.ai.speechAis(game)
  }

  /** Hlasová AI postavy podle jména (celé jméno nebo přezdívka); undefined = výchozí hlas modulu */
  private async characterVoice(game: string, names: string[]): Promise<string | undefined> {
    const character = (await this.ctx.storage.getGame(game))?.setup.characters.find(c => names.includes(c.name) || names.includes(c.nickname))
    if (!character) return undefined
    return (await this.ctx.data.get<CharacterVoice>(game, 'characterVoice', character.id))?.ai
  }

  /** Zapne namlouvání prózy u scény */
  async enableProse(game: string, sceneId: string): Promise<ProseVoice> {
    const scene = (await this.ctx.storage.listScenes(game)).find(s => s.id === sceneId)
    if (!scene) throw new NotFoundError('Scéna neexistuje.')
    if (scene.mode !== 'prose') throw new ValidationError('Namlouvání odstavců jde zapnout jen u prózy.')
    const value: ProseVoice = { enabledAt: Date.now() }
    await this.ctx.data.set(game, 'proseVoice', value, sceneId)
    return value
  }

  /** Vypne namlouvání prózy u scény a smaže všechny její nahrávky */
  async disableProse(game: string, sceneId: string): Promise<void> {
    await this.forgetScene(game, sceneId)
    for (const { id } of await this.ctx.data.list<VoiceRecording>(game, 'voices', sceneId)) {
      await this.ctx.data.delete(game, itemKey(id), sceneId)
    }
    await this.ctx.data.delete(game, 'proseVoice', sceneId)
  }

  /** Před smazáním scény: smaže soubory jejích nahrávek (záznamy v datech zmizí se scénou) */
  async forgetScene(game: string, sceneId: string): Promise<void> {
    for (const { data } of await this.ctx.data.list<VoiceRecording>(game, 'voices', sceneId)) {
      await this.ctx.files.delete(game, data.ref)
    }
  }

  /** Smaže nahrávku repliky / odstavce */
  async remove(game: string, sceneId: string, itemId: string): Promise<void> {
    const previous = await this.ctx.data.get<VoiceRecording>(game, itemKey(itemId), sceneId)
    if (!previous) return
    await this.ctx.data.delete(game, itemKey(itemId), sceneId)
    await this.ctx.files.delete(game, previous.ref)
  }
}
