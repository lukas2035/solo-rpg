import { NotFoundError, ValidationError, type ModuleServerContext } from '@solo-rpg/module-sdk/server'
import { MAX_SPEECH_CHARS, speechText, textHash, VOICE_USAGE, type CharacterVoice, type SceneVoices, type SpeechAiOption, type VoiceRecording } from '../shared/index.js'

const itemKey = (entryId: string) => `voices/${entryId}`

/** Namlouvání replik: nahrávky jsou soubory modulu, odkaz a otisk textu jsou v kolekci `voices` u scény */
export class VoiceService {
  constructor(private readonly ctx: ModuleServerContext) {}

  /** Nahrávky scény; nahrávky smazaných replik rovnou uklidí (i se souborem) */
  async list(game: string, sceneId: string): Promise<SceneVoices> {
    const entries = await this.ctx.storage.getSceneEntries(game, sceneId)
    if (!entries) throw new NotFoundError('Scéna neexistuje.')
    const present = new Set(entries.map(e => e.id))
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

  /** Namluví repliku (znovu namluvená nahradí předchozí nahrávku) */
  async narrate(game: string, sceneId: string, entryId: string): Promise<VoiceRecording> {
    const entries = await this.ctx.storage.getSceneEntries(game, sceneId)
    if (!entries) throw new NotFoundError('Scéna neexistuje.')
    const entry = entries.find(e => e.id === entryId)
    if (!entry) throw new NotFoundError('Replika ve scéně není – možná ji mezitím někdo smazal.')
    if (entry.kind === 'prompt' || entry.kind === 'background') throw new ValidationError('Namluvit jde jen repliku příběhu.')
    const text = speechText(entry.text)
    if (!text) throw new ValidationError('Replika nemá žádný text k namluvení.')
    if (text.length > MAX_SPEECH_CHARS) throw new ValidationError(`Replika je na namluvení moc dlouhá (${text.length} znaků, nejvýš ${MAX_SPEECH_CHARS}).`)

    const scene = (await this.ctx.storage.listScenes(game)).find(s => s.id === sceneId)
    const ai = entry.characterName ? await this.characterVoice(game, entry.characterName) : undefined
    const speech = await this.ctx.ai.speech(game, VOICE_USAGE, text, { scene: scene?.title, ai })
    const ref = await this.ctx.files.save(game, { filename: `${entryId}.mp3`, mimeType: speech.contentType, data: speech.audio })
    const previous = await this.ctx.data.get<VoiceRecording>(game, itemKey(entryId), sceneId)
    const recording: VoiceRecording = { ref, textHash: textHash(entry.text), createdAt: Date.now() }
    await this.ctx.data.set(game, itemKey(entryId), recording, sceneId)
    if (previous && previous.ref !== ref) await this.ctx.files.delete(game, previous.ref)
    return recording
  }

  /** Hlasové AI kampaně pro výběr hlasu postavy */
  speechAis(game: string): Promise<SpeechAiOption[]> {
    return this.ctx.ai.speechAis(game)
  }

  /** Hlasová AI zvolená u postavy (podle jména z repliky); undefined = výchozí hlas modulu */
  private async characterVoice(game: string, characterName: string): Promise<string | undefined> {
    const character = (await this.ctx.storage.getGame(game))?.setup.characters.find(c => c.name === characterName)
    if (!character) return undefined
    return (await this.ctx.data.get<CharacterVoice>(game, 'characterVoice', character.id))?.ai
  }

  /** Před smazáním scény: smaže soubory jejích nahrávek (záznamy v datech zmizí se scénou) */
  async forgetScene(game: string, sceneId: string): Promise<void> {
    for (const { data } of await this.ctx.data.list<VoiceRecording>(game, 'voices', sceneId)) {
      await this.ctx.files.delete(game, data.ref)
    }
  }

  /** Smaže nahrávku repliky */
  async remove(game: string, sceneId: string, entryId: string): Promise<void> {
    const previous = await this.ctx.data.get<VoiceRecording>(game, itemKey(entryId), sceneId)
    if (!previous) return
    await this.ctx.data.delete(game, itemKey(entryId), sceneId)
    await this.ctx.files.delete(game, previous.ref)
  }
}
