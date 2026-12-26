import { NotFoundError, ValidationError, type ModuleServerContext } from '@solo-rpg/module-sdk/server'
import { campaignNarratorName, proseTextBlocks } from '@solo-rpg/shared'
import {
  MAX_SPEECH_CHARS,
  speechText,
  splitSpeaker,
  textHash,
  VOICE_USAGE,
  type AltVoiceOption,
  type CharacterVoice,
  type ProseVoice,
  type SceneRecording,
  type SceneVoices,
  type SpeechAiOption,
  type VoiceCast,
  type VoiceRecording,
} from '../shared/index.js'

/** Kolekce nahrávek u scény: hlavní hlas postav / alternativní hlas (postava přepnutá ve scéně v 🎭 Hlasy) */
type Variant = 'voices' | 'altVoices'
const VARIANTS: readonly Variant[] = ['voices', 'altVoices']
const itemKey = (variant: Variant, itemId: string) => `${variant}/${itemId}`
const asScene = (variant: Variant, recording: VoiceRecording): SceneRecording =>
  variant === 'altVoices' ? { ...recording, alt: true } : recording

/** Kdo čte repliky scény: jména mluvčích pro prózu, varianta nahrávky a hlasová AI podle jména postavy */
interface SceneReaders {
  speakers: string[]
  variant(name: string | null): Variant
  voice(name: string | null): Promise<{ ai: string | undefined; variant: Variant }>
}

/**
 * Namlouvání replik hrané scény a odstavců prózy: nahrávky jsou soubory modulu, odkaz a otisk textu jsou v kolekci
 * `voices` u scény (id položky = id repliky / odstavce)
 */
export class VoiceService {
  constructor(private readonly ctx: ModuleServerContext) {}

  /**
   * Nahrávky scény – u každé repliky ta z varianty, kterou scéna pro jejího mluvčího používá (druhá zůstane uložená).
   * Nahrávky smazaných replik / odstavců rovnou uklidí (i se souborem), z obou variant.
   */
  async list(game: string, sceneId: string): Promise<SceneVoices> {
    const readers = await this.readers(game, sceneId)
    const variantOf = new Map((await this.speakersOf(game, sceneId, readers)).map(item => [item.id, readers.variant(item.speaker)]))
    const result: SceneVoices = {}
    for (const variant of VARIANTS) {
      for (const { id, data } of await this.ctx.data.list<VoiceRecording>(game, variant, sceneId)) {
        const used = variantOf.get(id)
        if (used === variant) result[id] = asScene(variant, data)
        if (used) continue
        await this.ctx.files.delete(game, data.ref)
        await this.ctx.data.delete(game, itemKey(variant, id), sceneId)
      }
    }
    return result
  }

  /** Repliky (u prózy odstavce) scény s mluvčím – jménem postavy nebo vypravěče, null = bez mluvčího */
  private async speakersOf(game: string, sceneId: string, readers: SceneReaders): Promise<{ id: string; speaker: string | null }[]> {
    const scene = (await this.ctx.storage.listScenes(game)).find(s => s.id === sceneId)
    if (!scene) throw new NotFoundError('Scéna neexistuje.')
    if (scene.mode === 'prose') {
      return proseTextBlocks(await this.ctx.storage.getSceneDocument(game, sceneId))
        .map(b => ({ id: b.id, speaker: splitSpeaker(b.text, readers.speakers).speaker }))
    }
    return (await this.ctx.storage.getSceneEntries(game, sceneId) ?? []).map(e => ({ id: e.id, speaker: e.characterName ?? null }))
  }

  /** Namluví repliku hrané scény (znovu namluvená nahradí předchozí nahrávku) */
  async narrate(game: string, sceneId: string, entryId: string): Promise<VoiceRecording> {
    const entries = await this.ctx.storage.getSceneEntries(game, sceneId)
    if (!entries) throw new NotFoundError('Scéna neexistuje.')
    const entry = entries.find(e => e.id === entryId)
    if (!entry) throw new NotFoundError('Replika ve scéně není – možná ji mezitím někdo smazal.')
    if (entry.kind === 'background') throw new ValidationError('Namluvit jde jen repliku příběhu.')
    const { ai, variant } = await (await this.readers(game, sceneId)).voice(entry.characterName ?? null)
    const recording = await this.record(game, sceneId, entryId, { source: entry.text, spoken: entry.text, ai, variant, what: 'Replika', long: 'dlouhá' })
    // Replika smazaná během namlouvání – úklid po smazání (`forgetItems`) už proběhl, nahrávka by zůstala viset
    if (!(await this.ctx.storage.getSceneEntries(game, sceneId))?.some(e => e.id === entryId)) {
      await this.forgetItems(game, sceneId, [entryId])
      throw new NotFoundError('Replika byla během namlouvání smazaná.')
    }
    return recording
  }

  /**
   * Namluví odstavec prózy (podle uloženého dokumentu – FE ho před namlouváním uloží). Odstavec „Jméno: text“ se
   * jménem postavy nebo vypravěče se čte bez jména, u postavy jejím hlasem.
   */
  async narrateBlock(game: string, sceneId: string, blockId: string): Promise<VoiceRecording> {
    const block = proseTextBlocks(await this.ctx.storage.getSceneDocument(game, sceneId)).find(b => b.id === blockId)
    if (!block) throw new NotFoundError('Odstavec ve scéně není – možná ho mezitím někdo smazal.')
    const readers = await this.readers(game, sceneId)
    const { speaker, text } = splitSpeaker(block.text, readers.speakers)
    const { ai, variant } = await readers.voice(speaker)
    return this.record(game, sceneId, blockId, { source: block.text, spoken: text, ai, variant, what: 'Odstavec', long: 'dlouhý' })
  }

  /**
   * Namluví text a uloží nahrávku k položce scény do varianty mluvčího (nahradí jen nahrávku téže varianty);
   * `source` = text, ze kterého je otisk (zastaralost nahrávky)
   */
  private async record(
    game: string,
    sceneId: string,
    itemId: string,
    { source, spoken, ai, variant, what, long }: { source: string; spoken: string; ai: string | undefined; variant: Variant; what: string; long: string },
  ): Promise<SceneRecording> {
    const text = speechText(spoken)
    if (!text) throw new ValidationError(`${what} nemá žádný text k namluvení.`)
    if (text.length > MAX_SPEECH_CHARS) throw new ValidationError(`${what} je na namluvení moc ${long} (${text.length} znaků, nejvýš ${MAX_SPEECH_CHARS}).`)

    const scene = (await this.ctx.storage.listScenes(game)).find(s => s.id === sceneId)
    const speech = await this.ctx.ai.speech(game, VOICE_USAGE, text, { scene: scene?.title, ai })
    const ref = await this.ctx.files.save(game, { filename: `${itemId}.mp3`, mimeType: speech.contentType, data: speech.audio })
    const previous = await this.ctx.data.get<VoiceRecording>(game, itemKey(variant, itemId), sceneId)
    const recording: VoiceRecording = { ref, textHash: textHash(source), createdAt: Date.now() }
    await this.ctx.data.set(game, itemKey(variant, itemId), recording, sceneId)
    if (previous && previous.ref !== ref) await this.ctx.files.delete(game, previous.ref)
    return asScene(variant, recording)
  }

  /** Hlasové AI kampaně pro výběr hlasu postavy */
  speechAis(game: string): Promise<SpeechAiOption[]> {
    return this.ctx.ai.speechAis(game)
  }

  /** Postavy s alternativním hlasem a popis jejich hlasů – nabídka panelu 🎭 Hlasy */
  async altVoices(game: string): Promise<AltVoiceOption[]> {
    const characters = (await this.ctx.storage.getGame(game))?.setup.characters ?? []
    const ais = await this.ctx.ai.speechAis(game)
    const describe = (id: string) => {
      const ai = ais.find(a => a.id === id)
      return ai ? `${ai.name} – ${ai.voice}` : '⚠️ smazaná hlasová AI (čte se výchozím hlasem)'
    }
    const result: AltVoiceOption[] = []
    for (const c of characters) {
      const alt = await this.ctx.data.get<CharacterVoice>(game, 'characterAltVoice', c.id)
      if (!alt) continue
      const main = await this.ctx.data.get<CharacterVoice>(game, 'characterVoice', c.id)
      result.push({ characterId: c.id, name: c.name, voice: main ? describe(main.ai) : null, altVoice: describe(alt.ai) })
    }
    return result
  }

  /**
   * Kdo ve scéně čte: postava podle jména (celé jméno nebo přezdívka) hlavním hlasem (`characterVoice`, bez něj
   * výchozím hlasem modulu), nebo – je‑li ve scéně přepnutá (`voiceCast`) a alternativní hlas má – alternativním.
   * Vypravěč a text bez mluvčího = výchozí hlas, hlavní varianta.
   */
  private async readers(game: string, sceneId: string): Promise<SceneReaders> {
    const setup = (await this.ctx.storage.getGame(game))?.setup
    const characters = setup?.characters ?? []
    const alt = new Map<string, string>()
    for (const id of (await this.ctx.data.get<VoiceCast>(game, 'voiceCast', sceneId))?.alt ?? []) {
      const voice = await this.ctx.data.get<CharacterVoice>(game, 'characterAltVoice', id)
      if (voice) alt.set(id, voice.ai)
    }
    const find = (name: string | null) => (name ? characters.find(c => c.name === name || c.nickname === name) : undefined)
    return {
      speakers: [...characters.flatMap(c => [c.name, c.nickname]), campaignNarratorName(setup?.narratorName)],
      variant: name => {
        const character = find(name)
        return character && alt.has(character.id) ? 'altVoices' : 'voices'
      },
      voice: async name => {
        const character = find(name)
        if (!character) return { ai: undefined, variant: 'voices' }
        const altAi = alt.get(character.id)
        if (altAi) return { ai: altAi, variant: 'altVoices' }
        return { ai: (await this.ctx.data.get<CharacterVoice>(game, 'characterVoice', character.id))?.ai, variant: 'voices' }
      },
    }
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
    for (const variant of VARIANTS) {
      for (const { id } of await this.ctx.data.list<VoiceRecording>(game, variant, sceneId)) {
        await this.ctx.data.delete(game, itemKey(variant, id), sceneId)
      }
    }
    await this.ctx.data.delete(game, 'proseVoice', sceneId)
  }

  /** Před smazáním scény: smaže soubory jejích nahrávek z obou variant (záznamy v datech zmizí se scénou) */
  async forgetScene(game: string, sceneId: string): Promise<void> {
    for (const variant of VARIANTS) {
      for (const { data } of await this.ctx.data.list<VoiceRecording>(game, variant, sceneId)) {
        await this.ctx.files.delete(game, data.ref)
      }
    }
  }

  /** Po smazání replik: smaže jejich nahrávky i soubory z obou variant (hlavní i alternativní hlas) */
  async forgetItems(game: string, sceneId: string, itemIds: readonly string[]): Promise<void> {
    const removed = new Set(itemIds)
    for (const variant of VARIANTS) {
      for (const { id, data } of await this.ctx.data.list<VoiceRecording>(game, variant, sceneId)) {
        if (!removed.has(id)) continue
        await this.ctx.files.delete(game, data.ref)
        await this.ctx.data.delete(game, itemKey(variant, id), sceneId)
      }
    }
  }

  /** Smaže nahrávku repliky / odstavce – jen tu, kterou scéna používá (druhá varianta zůstane) */
  async remove(game: string, sceneId: string, itemId: string): Promise<void> {
    const readers = await this.readers(game, sceneId)
    const item = (await this.speakersOf(game, sceneId, readers)).find(i => i.id === itemId)
    const variant = readers.variant(item?.speaker ?? null)
    const previous = await this.ctx.data.get<VoiceRecording>(game, itemKey(variant, itemId), sceneId)
    if (!previous) return
    await this.ctx.data.delete(game, itemKey(variant, itemId), sceneId)
    await this.ctx.files.delete(game, previous.ref)
  }
}
