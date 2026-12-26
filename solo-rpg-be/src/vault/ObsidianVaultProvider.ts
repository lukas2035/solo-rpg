import fs from 'node:fs/promises'
import path from 'node:path'
import matter from 'gray-matter'
import { z } from 'zod'
import {
  campaignNarratorName,
  DEFAULT_PROSE_BACKGROUND,
  PROSE_FONT_LIGHT,
  ProseBackgroundSchema,
  ProseFontPresetSchema,
  campaignPreferencesFrom,
  DEFAULT_CAMPAIGN_PREFERENCES,
  type CampaignPreferences,
  ProseFontSchema,
  ProseTextColorSchema,
  SceneModeSchema,
  fullName,
  isValidGameName,
  isRemoteImage,
  proseAppearanceFromLegacy,
  type Character,
  type CharacterInput,
  type GameDetail,
  type GameMeta,
  type GameSession,
  type GameSessionInput,
  type GraphChange,
  type GraphSnapshot,
  type GraphWriteResult,
  type SessionDraft,
  type GameAiConfig,
  defaultGameAiConfig,
  validateGameAiConfig,
  type GameSettings,
  type GameSetup,
  type LocationInput,
  type Narrator,
  type NarratorInput,
  type Note,
  type NoteInput,
  type ProseDoc,
  type ProseImage,
  type ProseSound,
  type SceneInput,
  type SceneMeta,
  type StoryEntry,
  type StoryLocation,
} from '@solo-rpg/shared'
import {
  ConflictError,
  NotFoundError,
  ValidationError,
  type AssetInput,
  type GameEvent,
  type StorageProvider,
} from './StorageProvider.js'
import {
  assertInside,
  ensureDir,
  exists,
  imageExtension,
  audioExtension,
  listFiles,
  readTextIfExists,
  removeIfExists,
  safeFileName,
  writeFileAtomic,
} from './fsUtils.js'
import { parseEntries, renameNarratorAlias, renameSpeaker, serializeEntries } from './sceneMarkdown.js'
import { proseDocToMarkdown } from './proseMarkdown.js'
import { legacyProsePrompts } from '../storage/kinds.js'
import { parseSessions, serializeSessions, sessionId } from './sessionsMarkdown.js'

const GAME_FILE = 'game.md'
const SESSIONS_FILE = 'sessions.md'
const CHARACTER_DIR = 'characters'
/** Původní název složky postav – při čtení se automaticky přejmenuje na `characters` */
const LEGACY_CHARACTER_DIR = 'npcs'
const PORTRAIT_DIR = 'portraits'
const NARRATOR_DIR = 'narrators'
/** Portréty vypravěčů odděleně od postav, aby se stejná jména nepřepisovala */
const NARRATOR_PORTRAIT_DIR = `${PORTRAIT_DIR}/narrators`
const BACKGROUND_DIR = 'backgrounds'
const SCENE_DIR = 'scenes'
const LOCATION_DIR = 'locations'
/** Obrázky lokací odděleně od portrétů postav */
const LOCATION_IMAGE_DIR = `${PORTRAIT_DIR}/locations`
const NOTE_DIR = 'notes'
/** Obrázky v textu prózy a textury pod ní */
const ILLUSTRATION_DIR = 'illustrations'
const TEXTURE_DIR = 'textures'
/** Zvuky z textu prózy (namluvený příběh, ambientní zvuky) */
const SOUND_DIR = 'sounds'
/** Odděluje markdown popis scény (před) od záznamů příběhu (za) */
const ENTRIES_MARKER = /<!--\s*entries\s*-->/
/** Odděluje popis scény (před) od jejího shrnutí děje (za); leží před `<!-- entries -->` */
const SUMMARY_MARKER = /<!--\s*summary\s*-->/
/** Ve starších souborech míst odděluje popis (před) od tajemství (za) */
const SECRETS_MARKER = /<!--\s*secrets\s*-->/
/** Odděluje popis vypravěče (před) od jeho doplňkového AI promptu (za) */
const AI_PROMPT_MARKER = /<!--\s*ai-prompt\s*-->/
/** Tělo questu: popis, pak `<!-- outcome -->` výsledek, pak `<!-- notes -->` poznámky (značky chybí, když je sekce prázdná) */
const RULES_MARKER = /<!--\s*rules\s*-->/

type Frontmatter = Record<string, unknown>

interface GameFile {
  data: Frontmatter
  body: string
}

interface CharacterFile {
  fileName: string
  data: Frontmatter
  body: string
  character: Character
}

interface NarratorFile {
  fileName: string
  data: Frontmatter
  body: string
  narrator: Narrator
}

interface SceneFile {
  fileName: string
  data: Frontmatter
  body: string
  /** Část těla se záznamy příběhu (za `<!-- entries -->`) */
  entriesBody: string
  meta: SceneMeta
}

interface LocationFile {
  fileName: string
  data: Frontmatter
  location: StoryLocation
}

interface NoteFile {
  fileName: string
  data: Frontmatter
  body: string
  note: Note
}

function toTimestamp(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (value instanceof Date) return value.getTime()
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return fallback
}

function toIso(ts: number): string {
  return new Date(ts).toISOString()
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/**
 * Vzhled prózy z frontmatteru scény: nové klíče `proseBackground` / `proseFont`; starší soubory mají jen
 * `proseTexture` + `proseTextColor`, z nichž se vzhled odvodí.
 */
function readProseAppearance(data: Frontmatter): Pick<SceneMeta, 'proseBackground' | 'proseFont'> {
  const legacy = proseAppearanceFromLegacy(stringOrNull(data.proseTexture), ProseTextColorSchema.catch('light').parse(data.proseTextColor ?? 'light'))
  return {
    proseBackground: ProseBackgroundSchema.catch(legacy.proseBackground).parse(data.proseBackground ?? legacy.proseBackground),
    proseFont: ProseFontSchema.catch(legacy.proseFont).parse(data.proseFont ?? legacy.proseFont),
  }
}

/** Rozdělí staré jednoduché `name` na křestní jméno a příjmení (poslední slovo). */
function splitName(name: string): { firstName: string; lastName: string } {
  const parts = name.trim().split(/\s+/)
  if (parts.length < 2) return { firstName: name.trim(), lastName: '' }
  return { firstName: parts.slice(0, -1).join(' '), lastName: parts[parts.length - 1] }
}

/** Klíč pro porovnání jmen postav (souborový systém Windows nerozlišuje velikost písmen). */
function nameKey(name: string): string {
  return safeFileName(name).toLocaleLowerCase('cs')
}

/**
 * Tělo scény = markdown popis + volitelně `<!-- summary -->` shrnutí + `<!-- entries -->` + záznamy.
 * Bez značky entries je celé tělo záznamy (starý formát).
 */
function splitSceneBody(body: string): { description: string; summary: string; entries: string } {
  const match = body.match(ENTRIES_MARKER)
  if (!match || match.index === undefined) return { description: '', summary: '', entries: body }
  const { description, summary } = splitByMarker(body.slice(0, match.index), SUMMARY_MARKER, 'summary')
  return { description, summary, entries: body.slice(match.index + match[0].length) }
}

function joinSceneBody(description: string, summary: string, entriesMd: string): string {
  const parts: string[] = []
  if (description.trim()) parts.push(description.trimEnd())
  if (summary.trim()) parts.push(`<!-- summary -->\n\n${summary.trimEnd()}`)
  const head = parts.length ? `\n${parts.join('\n\n')}\n\n` : '\n'
  return `${head}<!-- entries -->\n${entriesMd}`
}

/** Tělo místa ze staršího vaultu = popis (dnes stav místa) + volitelně `<!-- secrets -->` + tajemství */
function splitLocationBody(body: string): { description: string; secrets: string } {
  return splitByMarker(body, SECRETS_MARKER, 'secrets')
}

/** Tělo `game.md` = poznámky hráče + volitelně `<!-- rules -->` + popis pravidel */
function splitGameBody(body: string): { notes: string; rules: string } {
  const { description, rules } = splitByMarker(body, RULES_MARKER, 'rules')
  return { notes: description, rules }
}

function joinGameBody(notes: string, rules: string): string {
  const head = notes.trimEnd()
  if (!rules.trim()) return `${head}\n`
  return `${head}\n\n<!-- rules -->\n\n${rules.trimEnd()}\n`
}

/** Rozdělí tělo na část před značkou a za ní; bez značky je vše `description` */
function splitByMarker<K extends string>(body: string, marker: RegExp, key: K): { description: string } & Record<K, string> {
  const match = body.match(marker)
  const clean = (s: string) => s.replace(/^\n+/, '').trimEnd()
  if (!match || match.index === undefined) return { description: clean(body), [key]: '' } as { description: string } & Record<K, string>
  return { description: clean(body.slice(0, match.index)), [key]: clean(body.slice(match.index + match[0].length)) } as { description: string } & Record<K, string>
}

/** Frontmatter `characters` scény: wikilinky `[[Celé jméno|alias]]` nebo prostá jména → celá jména */
function parseCharacterLinks(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const names: string[] = []
  for (const item of value) {
    const name = parseLink(item)
    if (name && !names.includes(name)) names.push(name)
  }
  return names
}

/** Wikilink `[[Jméno|alias]]` nebo prosté jméno → jméno; null pro neplatnou hodnotu */
function parseLink(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const link = value.trim().match(/^\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]$/)
  return stringOrNull(link ? link[1] : value)
}

function toCharacterLinks(names: string[]): string[] {
  return names.map(n => `[[${n}]]`)
}

/** Nahradí (newName) nebo odebere (null) název v seznamu wikilinků */
function replaceRef(list: string[], oldName: string, newName: string | null): string[] {
  return list.flatMap(n => (n === oldName ? (newName ? [newName] : []) : [n]))
}

/**
 * Úložiště her ve struktuře čitelné Obsidianem:
 *
 * <vault>/<Hra>/game.md, characters/*.md, narrators/*.md, locations/*.md, notes/*.md, portraits/, backgrounds/, scenes/*.md
 */
export class ObsidianVaultProvider implements StorageProvider {
  constructor(private readonly vaultPath: string) {}

  async init(): Promise<void> {
    await ensureDir(this.vaultPath)
  }

  // ---------- cesty ----------

  private gameDir(name: string): string {
    if (!isValidGameName(name)) throw new ValidationError(`Neplatný název hry: „${name}“`)
    const dir = path.join(this.vaultPath, name.trim())
    assertInside(this.vaultPath, dir)
    return dir
  }

  private async requireGameDir(name: string): Promise<string> {
    const dir = this.gameDir(name)
    if (!(await exists(path.join(dir, GAME_FILE)))) throw new NotFoundError(`Hra „${name}“ neexistuje.`)
    return dir
  }

  // ---------- game.md ----------

  private async readGameFile(dir: string): Promise<GameFile | null> {
    const raw = await readTextIfExists(path.join(dir, GAME_FILE))
    if (raw === null) return null
    const parsed = matter(raw)
    return { data: parsed.data as Frontmatter, body: parsed.content }
  }

  private async writeGameFile(dir: string, file: GameFile): Promise<void> {
    await writeFileAtomic(path.join(dir, GAME_FILE), matter.stringify(file.body, file.data))
  }

  private metaFromGameFile(name: string, file: GameFile, stat: { birthtimeMs: number; mtimeMs: number }): GameMeta {
    return {
      name,
      createdAt: toTimestamp(file.data.createdAt, stat.birthtimeMs),
      updatedAt: toTimestamp(file.data.updatedAt, stat.mtimeMs),
    }
  }

  /**
   * Jediný vypravěč kampaně: soubor v `narrators/` se jménem vypravěče kampaně, jinak první z nich (starší vault mohl
   * mít víc vypravěčů), jinak vypravěč bez souboru. Jméno je vždy název vypravěče kampaně.
   */
  private pickNarrator(file: GameFile, narrators: NarratorFile[]): { file: NarratorFile | null; narrator: Narrator } {
    const name = campaignNarratorName(typeof file.data.narratorName === 'string' ? file.data.narratorName : null)
    const chosen = narrators.find(n => nameKey(n.narrator.name) === nameKey(name)) ?? narrators[0] ?? null
    return { file: chosen, narrator: chosen ? { ...chosen.narrator, name } : { id: 'narrator', name, description: '', image: null } }
  }

  private setupFromGameFile(file: GameFile, characters: Character[], narrators: NarratorFile[]): GameSetup {
    return {
      characters,
      narrator: this.pickNarrator(file, narrators).narrator,
      backgroundImage: stringOrNull(file.data.background),
      rules: splitGameBody(file.body).rules,
      narratorName: typeof file.data.narratorName === 'string' ? file.data.narratorName.trim() : '',
      proseFonts: z.array(ProseFontPresetSchema).catch([]).parse(file.data.proseFonts ?? []),
      preferences: campaignPreferencesFrom(file.data.preferences),
      // Moduly v Obsidian vaultu nejsou podporované (jen Postgres)
      modules: {},
    }
  }

  /** Název vypravěče kampaně – alias wikilinků vypravěčů v hlavičkách záznamů scén */
  private async narratorAlias(dir: string): Promise<string> {
    const value = (await this.readGameFile(dir))?.data.narratorName
    return campaignNarratorName(typeof value === 'string' ? value : null)
  }

  private async touchGame(dir: string, mutate?: (file: GameFile) => void): Promise<void> {
    const file = (await this.readGameFile(dir)) ?? { data: {}, body: '' }
    mutate?.(file)
    file.data.updatedAt = toIso(Date.now())
    await this.writeGameFile(dir, file)
  }

  // ---------- hry ----------

  async listGames(): Promise<GameMeta[]> {
    await ensureDir(this.vaultPath)
    const dirents = await fs.readdir(this.vaultPath, { withFileTypes: true })
    const games: GameMeta[] = []
    for (const dirent of dirents) {
      if (!dirent.isDirectory() || dirent.name.startsWith('.')) continue
      const dir = path.join(this.vaultPath, dirent.name)
      const file = await this.readGameFile(dir)
      if (!file) continue
      const stat = await fs.stat(path.join(dir, GAME_FILE))
      games.push(this.metaFromGameFile(dirent.name, file, stat))
    }
    return games.sort((a, b) => b.updatedAt - a.updatedAt)
  }

  async createGame(name: string): Promise<GameDetail> {
    const trimmed = name.trim()
    const dir = this.gameDir(trimmed)
    if (await exists(dir)) throw new ConflictError(`Hra „${trimmed}“ už existuje.`)

    const now = toIso(Date.now())
    await ensureDir(dir)
    await Promise.all([CHARACTER_DIR, NARRATOR_DIR, LOCATION_DIR, PORTRAIT_DIR, BACKGROUND_DIR, SCENE_DIR].map(sub => ensureDir(path.join(dir, sub))))
    await this.writeGameFile(dir, {
      data: {
        name: trimmed,
        createdAt: now,
        updatedAt: now,
        background: null,
      },
      body: `# ${trimmed}\n\nPoznámky ke hře (volný text, aplikace jej nemění).\n`,
    })
    const detail = await this.getGame(trimmed)
    if (!detail) throw new Error('Vytvoření hry selhalo.')
    return detail
  }

  async getGame(name: string): Promise<GameDetail | null> {
    let dir: string
    try {
      dir = this.gameDir(name)
    } catch {
      return null
    }
    let file = await this.readGameFile(dir)
    if (!file) return null
    if (await this.migrateLegacyNarrator(dir, file)) file = (await this.readGameFile(dir)) ?? file
    const stat = await fs.stat(path.join(dir, GAME_FILE))
    const characters = await this.readCharacters(dir)
    const narrators = await this.readNarrators(dir)
    const scenes = await this.listScenes(name)
    const locations = await this.readLocations(dir)
    const notes = await this.readNotes(dir)
    return {
      meta: this.metaFromGameFile(name.trim(), file, stat),
      setup: this.setupFromGameFile(file, characters.map(c => c.character), narrators),
      scenes,
      locations: locations.map(l => l.location),
      notes: notes.map(n => n.note),
    }
  }

  async renameGame(oldName: string, newName: string): Promise<GameMeta> {
    const oldDir = await this.requireGameDir(oldName)
    const trimmed = newName.trim()
    const newDir = this.gameDir(trimmed)
    if (oldDir === newDir) {
      const file = await this.readGameFile(oldDir)
      const stat = await fs.stat(path.join(oldDir, GAME_FILE))
      return this.metaFromGameFile(trimmed, file!, stat)
    }
    if (await exists(newDir)) throw new ConflictError(`Hra „${trimmed}“ už existuje.`)
    await fs.rename(oldDir, newDir)
    await this.touchGame(newDir, file => { file.data.name = trimmed })
    const file = await this.readGameFile(newDir)
    const stat = await fs.stat(path.join(newDir, GAME_FILE))
    return this.metaFromGameFile(trimmed, file!, stat)
  }

  async deleteGame(name: string): Promise<void> {
    const dir = await this.requireGameDir(name)
    await removeIfExists(dir)
  }

  // ---------- postavy ----------

  /** Složka postav; starou složku `npcs` při prvním přístupu přejmenuje na `characters`. */
  private async characterDir(dir: string): Promise<string> {
    const target = path.join(dir, CHARACTER_DIR)
    const legacy = path.join(dir, LEGACY_CHARACTER_DIR)
    if (!(await exists(target)) && (await exists(legacy))) {
      await fs.rename(legacy, target)
    }
    return target
  }

  /** Postava z frontmatteru; staré soubory jen s `name` se rozdělí na jméno a příjmení. */
  private characterFromFrontmatter(data: Frontmatter, baseName: string, body: string): Character {
    const legacyName = stringOrNull(data.name) ?? baseName
    const split = splitName(legacyName)
    const hasFirstName = stringOrNull(data.firstName) !== null
    const firstName = stringOrNull(data.firstName) ?? split.firstName
    const lastName = typeof data.lastName === 'string' ? data.lastName.trim() : hasFirstName ? '' : split.lastName
    const name = fullName(firstName, lastName) || legacyName
    return {
      id: stringOrNull(data.id) ?? baseName,
      name,
      firstName: firstName || name,
      lastName,
      nickname: stringOrNull(data.nickname) ?? (firstName || name),
      image: stringOrNull(data.portrait),
      link: stringOrNull(data.link),
      sceneAddedAt: typeof data.sceneAddedAt === 'number' ? data.sceneAddedAt : null,
      player: data.player === true,
      notes: body.replace(/^\n+/, '').trimEnd(),
    }
  }

  private async readCharacters(dir: string): Promise<CharacterFile[]> {
    const charDir = await this.characterDir(dir)
    const files = await listFiles(charDir, '.md')
    const characters: CharacterFile[] = []
    for (const fileName of files) {
      const raw = await readTextIfExists(path.join(charDir, fileName))
      if (raw === null) continue
      const parsed = matter(raw)
      const data = parsed.data as Frontmatter
      const baseName = fileName.replace(/\.md$/i, '')
      characters.push({ fileName, data, body: parsed.content, character: this.characterFromFrontmatter(data, baseName, parsed.content) })
    }
    // Pořadí postav podle frontmatter `order`, jinak abecedně
    return characters.sort((a, b) => {
      const ao = typeof a.data.order === 'number' ? a.data.order : Number.MAX_SAFE_INTEGER
      const bo = typeof b.data.order === 'number' ? b.data.order : Number.MAX_SAFE_INTEGER
      return ao - bo || a.character.name.localeCompare(b.character.name, 'cs')
    })
  }

  private assertCharacterNameFree(existing: CharacterFile[], name: string, exceptId?: string): void {
    const key = nameKey(name)
    if (existing.some(c => c.character.id !== exceptId && nameKey(c.character.name) === key)) {
      throw new ConflictError(`Postava „${name}“ už existuje. Změň jméno nebo příjmení.`)
    }
  }

  private async writeCharacterFile(charDir: string, character: Character, extra: Frontmatter, order: number): Promise<void> {
    const data: Frontmatter = {
      ...extra,
      id: character.id,
      name: character.name,
      firstName: character.firstName,
      lastName: character.lastName,
      nickname: character.nickname,
      portrait: character.image,
      link: character.link,
      sceneAddedAt: character.sceneAddedAt,
      ...(character.player ? { player: true } : {}),
      order,
    }
    const body = character.notes.trim() ? `\n${character.notes.trimEnd()}\n` : ''
    await writeFileAtomic(path.join(charDir, `${safeFileName(character.name)}.md`), matter.stringify(body, data))
  }

  /** Smaže portrét ve vaultu, pokud ho nepoužívá jiná postava. */
  private async removePortraitIfUnused(dir: string, portrait: string, characters: CharacterFile[], exceptId: string): Promise<void> {
    if (isRemoteImage(portrait) || !portrait.startsWith(`${PORTRAIT_DIR}/`)) return
    const used = characters.some(c => c.character.id !== exceptId && c.character.image === portrait)
    if (!used) await removeIfExists(path.join(dir, portrait))
  }

  /** Po přejmenování postavy / změně nicku přepsat hlavičky mluvčího i seznamy postav (vč. AI postav) ve všech scénách. */
  private async renameSpeakerInScenes(dir: string, oldName: string, newName: string, nickname: string): Promise<void> {
    for (const scene of await this.readScenes(dir)) {
      const body = renameSpeaker(scene.body, oldName, newName, nickname)
      const inScene = scene.meta.characters.includes(oldName)
      const inAi = scene.meta.aiCharacters.includes(oldName)
      const inRemote = scene.meta.remoteCharacters.includes(oldName)
      if (body === null && !inScene && !inAi && !inRemote) continue
      const data: Frontmatter = { ...scene.data }
      if (inScene) data.characters = toCharacterLinks(scene.meta.characters.map(n => (n === oldName ? newName : n)))
      if (inAi) data.aiCharacters = toCharacterLinks(scene.meta.aiCharacters.map(n => (n === oldName ? newName : n)))
      if (inRemote) data.remoteCharacters = toCharacterLinks(scene.meta.remoteCharacters.map(n => (n === oldName ? newName : n)))
      await writeFileAtomic(path.join(dir, SCENE_DIR, scene.fileName), matter.stringify(body ?? scene.body, data))
    }
  }

  /** Po smazání postavy ji odebrat ze seznamů postav (vč. AI postav) scén. */
  private async removeCharacterFromScenes(dir: string, name: string): Promise<void> {
    for (const scene of await this.readScenes(dir)) {
      const inScene = scene.meta.characters.includes(name)
      const inAi = scene.meta.aiCharacters.includes(name)
      const inRemote = scene.meta.remoteCharacters.includes(name)
      if (!inScene && !inAi && !inRemote) continue
      const data: Frontmatter = { ...scene.data }
      if (inScene) data.characters = toCharacterLinks(scene.meta.characters.filter(n => n !== name))
      if (inAi) data.aiCharacters = toCharacterLinks(scene.meta.aiCharacters.filter(n => n !== name))
      if (inRemote) data.remoteCharacters = toCharacterLinks(scene.meta.remoteCharacters.filter(n => n !== name))
      await writeFileAtomic(path.join(dir, SCENE_DIR, scene.fileName), matter.stringify(scene.body, data))
    }
  }

  async createCharacter(gameName: string, input: CharacterInput): Promise<Character> {
    const dir = await this.requireGameDir(gameName)
    const charDir = await this.characterDir(dir)
    await ensureDir(charDir)
    const existing = await this.readCharacters(dir)
    const name = fullName(input.firstName, input.lastName)
    this.assertCharacterNameFree(existing, name)

    const order = existing.reduce((max, c) => Math.max(max, typeof c.data.order === 'number' ? c.data.order : -1), -1) + 1
    const character: Character = {
      id: `char-${Date.now()}`,
      name,
      firstName: input.firstName.trim(),
      lastName: input.lastName.trim(),
      nickname: input.nickname.trim(),
      image: input.image ?? null,
      link: input.link ?? null,
      sceneAddedAt: null,
      player: input.player ?? false,
      notes: input.notes ?? '',
    }
    await this.writeCharacterFile(charDir, character, {}, order)
    await this.touchGame(dir)
    return character
  }

  async updateCharacter(gameName: string, characterId: string, input: CharacterInput): Promise<Character> {
    const dir = await this.requireGameDir(gameName)
    const charDir = await this.characterDir(dir)
    const existing = await this.readCharacters(dir)
    const current = existing.find(c => c.character.id === characterId)
    if (!current) throw new NotFoundError(`Postava „${characterId}“ neexistuje.`)
    const previous = current.character
    const name = fullName(input.firstName, input.lastName)
    this.assertCharacterNameFree(existing, name, characterId)

    let image = input.image === undefined ? previous.image : input.image

    if (name !== previous.name) {
      await removeIfExists(path.join(charDir, current.fileName))
      // Portrét ve vaultu nese celé jméno → přejmenovat spolu s postavou
      if (previous.image && image === previous.image && previous.image.startsWith(`${PORTRAIT_DIR}/`) && (await exists(path.join(dir, previous.image)))) {
        const ext = path.extname(previous.image)
        const base = safeFileName(name)
        await this.removeSiblingsWithOtherExt(path.join(dir, PORTRAIT_DIR), base, ext)
        const target = `${PORTRAIT_DIR}/${base}${ext}`
        await fs.rename(path.join(dir, previous.image), path.join(dir, target))
        image = target
      }
    }
    if (previous.image && image !== previous.image) {
      await this.removePortraitIfUnused(dir, previous.image, existing, characterId)
    }

    const character: Character = {
      id: characterId,
      name,
      firstName: input.firstName.trim(),
      lastName: input.lastName.trim(),
      nickname: input.nickname.trim(),
      image,
      link: input.link === undefined ? previous.link : input.link,
      sceneAddedAt: previous.sceneAddedAt,
      player: input.player ?? previous.player,
      notes: input.notes ?? previous.notes,
    }
    const order = typeof current.data.order === 'number' ? current.data.order : existing.indexOf(current)
    await this.writeCharacterFile(charDir, character, current.data, order)

    if (name !== previous.name || character.nickname !== previous.nickname) {
      await this.renameSpeakerInScenes(dir, previous.name, name, character.nickname)
    }
    await this.touchGame(dir)
    return character
  }

  async deleteCharacter(gameName: string, characterId: string): Promise<void> {
    const dir = await this.requireGameDir(gameName)
    const charDir = await this.characterDir(dir)
    const existing = await this.readCharacters(dir)
    const current = existing.find(c => c.character.id === characterId)
    if (!current) throw new NotFoundError(`Postava „${characterId}“ neexistuje.`)
    await removeIfExists(path.join(charDir, current.fileName))
    if (current.character.image) await this.removePortraitIfUnused(dir, current.character.image, existing, characterId)
    await this.removeCharacterFromScenes(dir, current.character.name)
    await this.touchGame(dir)
  }

  // ---------- vypravěč ----------

  private narratorFromFrontmatter(data: Frontmatter, baseName: string, body: string): Narrator {
    const name = stringOrNull(data.name) ?? baseName
    // Text za značkou `<!-- ai-prompt -->` patřil zrušenému vestavěnému AI vypravěči – nečte se
    const { description } = splitByMarker(body, AI_PROMPT_MARKER, 'aiPrompt')
    return {
      id: stringOrNull(data.id) ?? baseName,
      name,
      description,
      image: stringOrNull(data.portrait),
    }
  }

  private async readNarrators(dir: string): Promise<NarratorFile[]> {
    const narratorDir = path.join(dir, NARRATOR_DIR)
    const files = await listFiles(narratorDir, '.md')
    const narrators: NarratorFile[] = []
    for (const fileName of files) {
      const raw = await readTextIfExists(path.join(narratorDir, fileName))
      if (raw === null) continue
      const parsed = matter(raw)
      const data = parsed.data as Frontmatter
      const baseName = fileName.replace(/\.md$/i, '')
      narrators.push({ fileName, data, body: parsed.content, narrator: this.narratorFromFrontmatter(data, baseName, parsed.content) })
    }
    return narrators.sort((a, b) => {
      const ao = typeof a.data.order === 'number' ? a.data.order : Number.MAX_SAFE_INTEGER
      const bo = typeof b.data.order === 'number' ? b.data.order : Number.MAX_SAFE_INTEGER
      return ao - bo || a.narrator.name.localeCompare(b.narrator.name, 'cs')
    })
  }

  private async writeNarratorFile(dir: string, fileName: string, narrator: Narrator, extra: Frontmatter, order: number): Promise<void> {
    const data: Frontmatter = {
      ...extra,
      id: narrator.id,
      name: narrator.name,
      portrait: narrator.image,
      order,
    }
    const body = narrator.description.trim() ? `\n${narrator.description.trimEnd()}\n` : ''
    await writeFileAtomic(path.join(dir, NARRATOR_DIR, fileName), matter.stringify(body, data))
  }

  /** Smaže portrét vypravěče ve vaultu, pokud ho nepoužívá jiný vypravěč. */
  private async removeNarratorPortraitIfUnused(dir: string, portrait: string, narrators: NarratorFile[], exceptId: string): Promise<void> {
    if (isRemoteImage(portrait) || !portrait.startsWith(`${PORTRAIT_DIR}/`)) return
    const used = narrators.some(n => n.narrator.id !== exceptId && n.narrator.image === portrait)
    if (!used) await removeIfExists(path.join(dir, portrait))
  }

  /**
   * Starší hry měly jediného vypravěče ve frontmatteru `game.md` (`dm: {name, portrait}`, portrét `portraits/_dm.*`).
   * Převede ho na soubor v `narrators/` a nastaví jako aktuálního. Vrací true, pokud se `game.md` změnil.
   */
  private async migrateLegacyNarrator(dir: string, file: GameFile): Promise<boolean> {
    if (!('dm' in file.data)) return false
    const dm = (typeof file.data.dm === 'object' && file.data.dm !== null ? file.data.dm : {}) as Frontmatter
    const name = stringOrNull(dm.name) ?? 'DM'
    let portrait = stringOrNull(dm.portrait)

    // Výchozí „DM“ bez portrétu nebyl nikdy nastaven → hra zůstane bez vypravěče
    if (name === 'DM' && !portrait) {
      await this.touchGame(dir, f => { delete f.data.dm })
      return true
    }

    const existing = await this.readNarrators(dir)
    const already = existing.find(n => nameKey(n.narrator.name) === nameKey(name))
    if (already) {
      await this.touchGame(dir, f => { delete f.data.dm })
      return true
    }

    if (portrait && !isRemoteImage(portrait)) {
      const source = path.join(dir, portrait)
      if (await exists(source)) {
        const target = `${NARRATOR_PORTRAIT_DIR}/${safeFileName(name)}${path.extname(portrait)}`
        await ensureDir(path.join(dir, NARRATOR_PORTRAIT_DIR))
        await fs.rename(source, path.join(dir, target))
        portrait = target
      } else {
        portrait = null
      }
    }
    const narrator: Narrator = { id: `narrator-${Date.now()}`, name, description: '', image: portrait }
    await this.writeNarratorFile(dir, `${safeFileName(name)}.md`, narrator, {}, existing.length)
    await this.touchGame(dir, f => { delete f.data.dm })
    return true
  }

  async updateNarrator(gameName: string, input: NarratorInput): Promise<Narrator> {
    const dir = await this.requireGameDir(gameName)
    await ensureDir(path.join(dir, NARRATOR_DIR))
    const file = (await this.readGameFile(dir)) ?? { data: {}, body: '' }
    const existing = await this.readNarrators(dir)
    const { file: current, narrator: previous } = this.pickNarrator(file, existing)
    const image = input.image === undefined ? previous.image : input.image
    if (current && previous.image && image !== previous.image) {
      await this.removeNarratorPortraitIfUnused(dir, previous.image, existing, previous.id)
    }
    const narrator: Narrator = {
      id: current ? previous.id : `narrator-${Date.now()}`,
      name: previous.name,
      description: input.description ?? previous.description,
      image,
    }
    const fileName = current?.fileName ?? `${safeFileName(narrator.name)}.md`
    const order = current && typeof current.data.order === 'number' ? current.data.order : 0
    // Soubor si ponechá své jméno (wikilinky ve scénách na něj odkazují)
    await this.writeNarratorFile(dir, fileName, { ...narrator, name: current?.narrator.name ?? narrator.name }, current?.data ?? {}, order)
    await this.touchGame(dir)
    return narrator
  }

  // ---------- setup (pozadí, pravidla) ----------

  async saveSetup(name: string, settings: GameSettings): Promise<GameSetup> {
    const dir = await this.requireGameDir(name)
    const narrators = await this.readNarrators(dir)
    const previousAlias = await this.narratorAlias(dir)
    await this.touchGame(dir, file => {
      file.data.background = settings.backgroundImage
      // Kampaň má jediného vypravěče – starý klíč vypravěče hry už nic neznamená
      delete file.data.narrator
      // Přepínač pravidel pro AI a ztmavení pozadí jsou dnes per scéna – staré klíče hry smazat
      delete file.data.rulesInAi
      delete file.data.brightBackground
      // Název vypravěče kampaně – prázdný (výchozí) se nezapisuje
      if (settings.narratorName.trim()) file.data.narratorName = settings.narratorName.trim()
      else delete file.data.narratorName
      // Knihovna písem prózy – prázdná se nezapisuje
      if (settings.proseFonts.length === 0) delete file.data.proseFonts
      else file.data.proseFonts = settings.proseFonts
      // Nastavení kampaně – zapisují se jen hodnoty odlišné od výchozích (prázdné se nezapisuje)
      const preferences = Object.fromEntries(
        Object.entries(settings.preferences).filter(([key, value]) => DEFAULT_CAMPAIGN_PREFERENCES[key as keyof CampaignPreferences] !== value),
      )
      if (Object.keys(preferences).length === 0) delete file.data.preferences
      else file.data.preferences = preferences
      // Poznámky hráče v těle zůstávají, mění se jen sekce pravidel
      file.body = joinGameBody(splitGameBody(file.body).notes, settings.rules)
    })
    // Změna názvu vypravěče kampaně → přepsat hlavičky vypravěčů ve všech scénách
    const alias = campaignNarratorName(settings.narratorName)
    if (alias !== previousAlias) {
      // Wikilinky vypravěče mohou mířit i na soubor pojmenovaný novým názvem (export z Postgresu)
      const names = [...narrators.map(n => n.narrator.name), alias]
      for (const scene of await this.readScenes(dir)) {
        const body = renameNarratorAlias(scene.body, names, previousAlias, alias)
        if (body !== null) await writeFileAtomic(path.join(dir, SCENE_DIR, scene.fileName), matter.stringify(body, scene.data))
      }
    }
    const characters = await this.readCharacters(dir)
    const file = await this.readGameFile(dir)
    return this.setupFromGameFile(file!, characters.map(c => c.character), narrators)
  }

  // ---------- obrázky ----------

  async saveAsset(name: string, asset: AssetInput): Promise<string> {
    const dir = await this.requireGameDir(name)
    const sound = asset.kind === 'narration' || asset.kind === 'ambient' || asset.kind === 'music'
    const ext = sound ? audioExtension(asset.filename, asset.mimeType) : imageExtension(asset.filename, asset.mimeType)
    let relPath: string

    switch (asset.kind) {
      case 'narration':
      case 'ambient':
      case 'music': {
        const original = safeFileName(path.basename(asset.filename, path.extname(asset.filename)), 'zvuk')
        relPath = await this.uniquePath(dir, SOUND_DIR, original, ext)
        break
      }
      case 'portrait': {
        const base = safeFileName(asset.ownerName ?? '', 'postava')
        relPath = `${PORTRAIT_DIR}/${base}${ext}`
        await this.removeSiblingsWithOtherExt(path.join(dir, PORTRAIT_DIR), base, ext)
        break
      }
      case 'scene': {
        // Obrázek scény nese její název
        const base = safeFileName(asset.ownerName ?? '', 'scena')
        relPath = `${BACKGROUND_DIR}/${base}${ext}`
        await this.removeSiblingsWithOtherExt(path.join(dir, BACKGROUND_DIR), base, ext)
        break
      }
      case 'narrator': {
        const base = safeFileName(asset.ownerName ?? '', 'vypravec')
        relPath = `${NARRATOR_PORTRAIT_DIR}/${base}${ext}`
        await this.removeSiblingsWithOtherExt(path.join(dir, NARRATOR_PORTRAIT_DIR), base, ext)
        break
      }
      case 'location': {
        const base = safeFileName(asset.ownerName ?? '', 'lokace')
        relPath = `${LOCATION_IMAGE_DIR}/${base}${ext}`
        await this.removeSiblingsWithOtherExt(path.join(dir, LOCATION_IMAGE_DIR), base, ext)
        break
      }
      case 'background': {
        const original = safeFileName(path.basename(asset.filename, path.extname(asset.filename)), 'pozadi')
        relPath = await this.uniquePath(dir, BACKGROUND_DIR, original, ext)
        break
      }
      case 'illustration': {
        const original = safeFileName(path.basename(asset.filename, path.extname(asset.filename)), 'obrazek')
        relPath = await this.uniquePath(dir, ILLUSTRATION_DIR, original, ext)
        break
      }
      case 'texture': {
        const original = safeFileName(path.basename(asset.filename, path.extname(asset.filename)), 'textura')
        relPath = await this.uniquePath(dir, TEXTURE_DIR, original, ext)
        break
      }
    }

    const target = path.join(dir, relPath)
    assertInside(dir, target)
    await writeFileAtomic(target, asset.data)
    await this.touchGame(dir)
    return relPath.replace(/\\/g, '/')
  }

  // Knihovna obrázků prózy je funkce databázového úložiště; vault slouží jen k exportu / importu
  async listProseImages(): Promise<ProseImage[]> {
    return []
  }

  async replaceProseImage(): Promise<string> {
    throw new ValidationError('Knihovna obrázků není v Obsidian vaultu podporována.')
  }

  async deleteProseImage(): Promise<number> {
    throw new ValidationError('Knihovna obrázků není v Obsidian vaultu podporována.')
  }

  // Soubory modulů jsou jen v databázi
  async saveModuleFile(): Promise<string> {
    throw new ValidationError('Soubory modulů nejsou v Obsidian vaultu podporovány.')
  }

  async deleteModuleFile(): Promise<void> {}

  async deleteModuleFiles(): Promise<void> {}

  // Knihovna zvuků také (zvuky se do vaultu jen exportují)
  async listProseSounds(): Promise<ProseSound[]> {
    return []
  }

  async setProseSoundKind(): Promise<void> {
    throw new ValidationError('Knihovna zvuků není v Obsidian vaultu podporována.')
  }

  async renameProseSound(): Promise<void> {
    throw new ValidationError('Knihovna zvuků není v Obsidian vaultu podporována.')
  }

  async replaceProseSound(): Promise<string> {
    throw new ValidationError('Knihovna zvuků není v Obsidian vaultu podporována.')
  }

  async deleteProseSound(): Promise<number> {
    throw new ValidationError('Knihovna zvuků není v Obsidian vaultu podporována.')
  }

  private async removeSiblingsWithOtherExt(folder: string, base: string, keepExt: string): Promise<void> {
    for (const file of await listFiles(folder)) {
      const fileBase = path.basename(file, path.extname(file))
      if (fileBase === base && path.extname(file).toLowerCase() !== keepExt) {
        await removeIfExists(path.join(folder, file))
      }
    }
  }

  private async uniquePath(dir: string, sub: string, base: string, ext: string): Promise<string> {
    let candidate = `${sub}/${base}${ext}`
    let counter = 2
    while (await exists(path.join(dir, candidate))) {
      candidate = `${sub}/${base} ${counter}${ext}`
      counter++
    }
    return candidate
  }

  // ---------- scény ----------

  private sceneFileName(order: number, title: string): string {
    return `${String(order).padStart(3, '0')} - ${safeFileName(title, 'scena')}.md`
  }

  private async readScenes(dir: string): Promise<SceneFile[]> {
    const sceneDir = path.join(dir, SCENE_DIR)
    const files = await listFiles(sceneDir, '.md')
    const scenes: SceneFile[] = []
    // Starší soubory scén bez klíče `characters` → všechny postavy hry
    let allCharacterNames: string[] | null = null
    // Starší vault měl jas pozadí u hry (`brightBackground` v game.md) – scény bez vlastního klíče ho převezmou
    let gameDarkBackground: boolean | null = null
    for (const [index, fileName] of files.entries()) {
      const raw = await readTextIfExists(path.join(sceneDir, fileName))
      if (raw === null) continue
      const parsed = matter(raw)
      const data = parsed.data as Frontmatter
      if (data.characters === undefined && allCharacterNames === null) {
        allCharacterNames = (await this.readCharacters(dir)).map(c => c.character.name)
      }
      if (typeof data.darkBackground !== 'boolean' && gameDarkBackground === null) {
        // Dřívější `brightBackground: false` = ztmavené pozadí
        gameDarkBackground = (await this.readGameFile(dir))?.data.brightBackground === false
      }
      const stat = await fs.stat(path.join(sceneDir, fileName))
      const baseName = fileName.replace(/\.md$/i, '')
      const orderFromName = parseInt(baseName, 10)
      const { description, summary, entries } = splitSceneBody(parsed.content)
      scenes.push({
        fileName,
        data,
        body: parsed.content,
        entriesBody: entries,
        meta: {
          id: stringOrNull(data.id) ?? baseName,
          title: stringOrNull(data.title) ?? baseName.replace(/^\d+\s*-\s*/, ''),
          order: typeof data.order === 'number' ? data.order : Number.isFinite(orderFromName) ? orderFromName : index + 1,
          description,
          summary,
          summaryStale: data.summaryStale === true,
          // Orientační počet replik (řádky `**Mluvčí**:`); přesně je parsuje až getSceneEntries
          entryCount: entries.trim() ? (entries.match(/^\*\*[^*\n]+\*\*:/gm)?.length ?? 1) : 0,
          image: stringOrNull(data.image),
          characters: data.characters === undefined ? (allCharacterNames ?? []) : parseCharacterLinks(data.characters),
          location: parseLink(data.location),
          storylineId: null,
          aiCharacters: parseCharacterLinks(data.aiCharacters),
          remoteCharacters: parseCharacterLinks(data.remoteCharacters),
          // Vault slouží jen k importu a exportu – mluvčí se dopočítají až v databázi
          speakers: [],
          aiPrompt: stringOrNull(data.aiPrompt) ?? '',
          darkBackground: typeof data.darkBackground === 'boolean' ? data.darkBackground : (gameDarkBackground ?? false),
          adult: data.adult === true,
          offStory: data.offStory === true,
          mode: SceneModeSchema.catch('play').parse(data.mode ?? 'play'),
          photoStory: data.photoStory === true,
          gallery: Array.isArray(data.gallery) ? data.gallery.map(stringOrNull).filter((ref): ref is string => ref !== null) : [],
          ...readProseAppearance(data),
          prosePrompts: legacyProsePrompts(data.prosePrompts),
          notes: parseCharacterLinks(data.notes),
          createdAt: toTimestamp(data.createdAt, stat.birthtimeMs),
          updatedAt: toTimestamp(data.updatedAt, stat.mtimeMs),
        },
      })
    }
    return scenes.sort((a, b) => a.meta.order - b.meta.order || a.fileName.localeCompare(b.fileName, 'cs'))
  }

  private async findScene(dir: string, sceneId: string): Promise<SceneFile | null> {
    const scenes = await this.readScenes(dir)
    return scenes.find(s => s.meta.id === sceneId) ?? null
  }

  private assertSceneTitleFree(existing: SceneFile[], title: string, exceptId?: string): void {
    const key = nameKey(title)
    if (existing.some(s => s.meta.id !== exceptId && nameKey(s.meta.title) === key)) {
      throw new ConflictError(`Scéna „${title}“ už existuje. Zvol jiný název.`)
    }
  }

  /** Jména postav scény: bez duplicit, jen existující postavy hry (kanonický zápis jména podle souboru). */
  private async normalizeSceneCharacters(dir: string, names: string[]): Promise<string[]> {
    const known = await this.readCharacters(dir)
    const result: string[] = []
    for (const raw of names) {
      const match = known.find(c => nameKey(c.character.name) === nameKey(raw))
      if (match && !result.includes(match.character.name)) result.push(match.character.name)
    }
    return result
  }

  private async writeSceneFile(dir: string, meta: SceneMeta, entriesBody: string, extra: Frontmatter): Promise<void> {
    const data: Frontmatter = {
      ...extra,
      id: meta.id,
      title: meta.title,
      order: meta.order,
      image: meta.image,
      characters: toCharacterLinks(meta.characters),
      location: meta.location ? `[[${meta.location}]]` : null,
      aiCharacters: toCharacterLinks(meta.aiCharacters),
      remoteCharacters: meta.remoteCharacters.length ? toCharacterLinks(meta.remoteCharacters) : null,
      aiPrompt: meta.aiPrompt.trim() ? meta.aiPrompt.trim() : null,
      // Výchozí hodnoty (původní jas) se do frontmatteru nezapisují
      darkBackground: meta.darkBackground ? true : null,
      adult: meta.adult ? true : null,
      offStory: meta.offStory ? true : null,
      // Próza: režim a vzhled (výchozí hraná scéna se nezapisuje; pozadí a písmo jen u prózy)
      mode: meta.mode === 'prose' ? 'prose' : null,
      photoStory: meta.photoStory ? true : null,
      gallery: meta.gallery.length ? meta.gallery : null,
      // Starší klíče (textura + barva písma) nahrazeny `proseBackground` / `proseFont`
      proseTexture: null,
      proseTextColor: null,
      proseBackground: meta.mode === 'prose' ? meta.proseBackground : null,
      proseFont: meta.mode === 'prose' ? meta.proseFont : null,
      prosePrompts: meta.prosePrompts.length ? meta.prosePrompts : null,
      summaryStale: meta.summaryStale ? true : null,
      notes: meta.notes.length ? toCharacterLinks(meta.notes) : null,
      createdAt: toIso(meta.createdAt),
      updatedAt: toIso(meta.updatedAt),
    }
    // Klíče odstraněného vestavěného AI vypravěče a vypravěč scény (dnes jediný vypravěč kampaně) ze starších souborů zmizí
    for (const key of ['ai', 'rulesInAi', 'aiReview', 'narrator']) delete data[key]
    const filePath = path.join(dir, SCENE_DIR, this.sceneFileName(meta.order, meta.title))
    await writeFileAtomic(filePath, matter.stringify(joinSceneBody(meta.description, meta.summary, entriesBody), data))
  }

  /** Smaže obrázek scény ve vaultu, pokud ho nepoužívá jiná scéna ani pozadí hry. */
  private async removeSceneImageIfUnused(dir: string, image: string, scenes: SceneFile[], exceptId: string): Promise<void> {
    if (isRemoteImage(image) || !image.startsWith(`${BACKGROUND_DIR}/`)) return
    const game = await this.readGameFile(dir)
    const used = scenes.some(s => s.meta.id !== exceptId && s.meta.image === image) || stringOrNull(game?.data.background) === image
    if (!used) await removeIfExists(path.join(dir, image))
  }

  async listScenes(name: string): Promise<SceneMeta[]> {
    const dir = await this.requireGameDir(name)
    return (await this.readScenes(dir)).map(s => s.meta)
  }

  /**
   * Přečísluje scény podle jejich pořadí v `ordered` na souvislou řadu 1..n. Přepíše jen soubory, kterým se změní
   * `order` nebo název souboru (prefix `001 - `); starý soubor smaže. Vrací scény s aktuálními metadaty.
   */
  private async renumberScenes(dir: string, ordered: SceneFile[]): Promise<SceneFile[]> {
    const result: SceneFile[] = []
    for (const [index, scene] of ordered.entries()) {
      const order = index + 1
      const fileName = this.sceneFileName(order, scene.meta.title)
      if (scene.meta.order === order && scene.fileName === fileName) {
        result.push(scene)
        continue
      }
      if (scene.fileName !== fileName) await removeIfExists(path.join(dir, SCENE_DIR, scene.fileName))
      const meta: SceneMeta = { ...scene.meta, order }
      await this.writeSceneFile(dir, meta, scene.entriesBody, scene.data)
      result.push({ ...scene, fileName, meta })
    }
    return result
  }

  /** Index v seřazeném seznamu, kam scénu vložit/přesunout: požadovaná pozice omezená na 1..max */
  private clampScenePosition(requested: number | undefined, max: number, fallback: number): number {
    if (requested === undefined) return fallback
    return Math.min(Math.max(1, Math.trunc(requested)), max)
  }

  /** Zapíše postavám čas přidání do scény (historie „naposledy použitých“ postav) */
  private async markAddedToScene(dir: string, names: readonly string[]): Promise<void> {
    if (names.length === 0) return
    const charDir = await this.characterDir(dir)
    const existing = await this.readCharacters(dir)
    const now = Date.now()
    for (const [index, file] of existing.entries()) {
      if (!names.includes(file.character.name)) continue
      const order = typeof file.data.order === 'number' ? file.data.order : index
      await this.writeCharacterFile(charDir, { ...file.character, sceneAddedAt: now }, file.data, order)
    }
  }

  async createScene(name: string, input: SceneInput): Promise<SceneMeta> {
    const dir = await this.requireGameDir(name)
    const scenes = await this.readScenes(dir)
    const title = input.title.trim()
    this.assertSceneTitleFree(scenes, title)
    // Pozice nové scény (1..n+1); bez `order` na konec
    const position = this.clampScenePosition(input.order, scenes.length + 1, scenes.length + 1)
    // Bez explicitního seznamu převzít postavy ze scény, za kterou se nová vkládá (na začátku z dosavadní první)
    const neighbor = position > 1 ? scenes[position - 2] : scenes[0]
    const characters = await this.normalizeSceneCharacters(dir, input.characters ?? neighbor?.meta.characters ?? [])
    // Postavy hrané AI se do nové scény přenáší ze sousední (stejně jako postavy), jen ty, které v nové scéně jsou
    const darkBackground = input.darkBackground ?? neighbor?.meta.darkBackground ?? false
    const mode = input.mode ?? 'play'
    const proseBackground = input.proseBackground ?? neighbor?.meta.proseBackground ?? DEFAULT_PROSE_BACKGROUND
    const proseFont = input.proseFont ?? neighbor?.meta.proseFont ?? PROSE_FONT_LIGHT
    const aiCharacters = (input.aiCharacters ?? neighbor?.meta.aiCharacters ?? []).filter(n => characters.includes(n))
    const now = Date.now()
    const meta: SceneMeta = {
      id: `scene-${now}`,
      title,
      order: position,
      description: input.description ?? '',
      summary: input.summary ?? '',
      summaryStale: false,
      entryCount: 0,
      storylineId: null,
      // Připnuté poznámkové listy se dědí ze sousední scény
      notes: await this.normalizeNoteRefs(dir, input.notes ?? neighbor?.meta.notes ?? []),
      image: input.image ?? null,
      characters,
      location: await this.normalizeLocationRef(dir, input.location ?? null),
      darkBackground,
      // Obsah pro dospělé je vlastnost konkrétní scény – nedědí se
      adult: input.adult ?? false,
      offStory: input.offStory ?? false,
      mode,
      photoStory: input.photoStory ?? false,
      gallery: input.gallery ?? [],
      proseBackground,
      proseFont,
      prosePrompts: input.prosePrompts ?? [],
      aiCharacters: await this.normalizeSceneCharacters(dir, aiCharacters),
      remoteCharacters: await this.normalizeSceneCharacters(dir, input.remoteCharacters ?? []),
      speakers: [],
      // Doplňující popis situace je specifický pro scénu – nedědí se
      aiPrompt: input.aiPrompt ?? '',
      createdAt: now,
      updatedAt: now,
    }
    const created: SceneFile = { fileName: this.sceneFileName(position, title), data: {}, body: '', entriesBody: '', meta }
    await this.writeSceneFile(dir, meta, '', {})
    // Převzetí postav do nové scény se počítá jako jejich přidání
    await this.markAddedToScene(dir, characters)
    // Následující scény posunout o jedna (a případné mezery v číslování srovnat)
    const ordered = [...scenes.slice(0, position - 1), created, ...scenes.slice(position - 1)]
    const renumbered = await this.renumberScenes(dir, ordered)
    await this.touchGame(dir)
    return renumbered[position - 1].meta
  }

  async updateScene(name: string, sceneId: string, input: SceneInput): Promise<SceneMeta> {
    const dir = await this.requireGameDir(name)
    const scenes = await this.readScenes(dir)
    const current = scenes.find(s => s.meta.id === sceneId)
    if (!current) throw new NotFoundError(`Scéna „${sceneId}“ neexistuje.`)
    const previous = current.meta
    const title = input.title.trim()
    this.assertSceneTitleFree(scenes, title, sceneId)

    let image = input.image === undefined ? previous.image : input.image

    if (title !== previous.title) {
      await removeIfExists(path.join(dir, SCENE_DIR, current.fileName))
      // Obrázek scény nese její název → přejmenovat spolu se scénou
      if (previous.image && image === previous.image && previous.image.startsWith(`${BACKGROUND_DIR}/`) && (await exists(path.join(dir, previous.image)))) {
        const ext = path.extname(previous.image)
        const base = safeFileName(title, 'scena')
        await this.removeSiblingsWithOtherExt(path.join(dir, BACKGROUND_DIR), base, ext)
        const target = `${BACKGROUND_DIR}/${base}${ext}`
        await fs.rename(path.join(dir, previous.image), path.join(dir, target))
        image = target
      }
    }
    if (previous.image && image !== previous.image) {
      await this.removeSceneImageIfUnused(dir, previous.image, scenes, sceneId)
    }

    const characters = input.characters ? await this.normalizeSceneCharacters(dir, input.characters) : previous.characters
    const aiCharacters = input.aiCharacters ? await this.normalizeSceneCharacters(dir, input.aiCharacters) : previous.aiCharacters
    const description = input.description ?? previous.description
    const summary = input.summary ?? previous.summary
    const meta: SceneMeta = {
      ...previous,
      title,
      description,
      summary,
      summaryStale: summary !== previous.summary ? false : description !== previous.description ? true : previous.summaryStale,
      image,
      characters,
      location: input.location === undefined ? previous.location : await this.normalizeLocationRef(dir, input.location),
      darkBackground: input.darkBackground ?? previous.darkBackground,
      adult: input.adult ?? previous.adult,
      offStory: input.offStory ?? previous.offStory,
      mode: input.mode ?? previous.mode,
      photoStory: input.photoStory ?? previous.photoStory,
      gallery: input.gallery ?? previous.gallery,
      proseBackground: input.proseBackground ?? previous.proseBackground,
      proseFont: input.proseFont ?? previous.proseFont,
      prosePrompts: input.prosePrompts ?? previous.prosePrompts,
      // AI může hrát jen postavy, které ve scéně jsou
      aiCharacters: aiCharacters.filter(n => characters.includes(n)),
      remoteCharacters: input.remoteCharacters ? await this.normalizeSceneCharacters(dir, input.remoteCharacters) : previous.remoteCharacters,
      aiPrompt: input.aiPrompt ?? previous.aiPrompt,
      notes: input.notes ? await this.normalizeNoteRefs(dir, input.notes) : previous.notes,
      updatedAt: Date.now(),
    }
    await this.writeSceneFile(dir, meta, current.entriesBody, current.data)
    await this.markAddedToScene(dir, characters.filter(n => !previous.characters.includes(n)))
    if (title !== previous.title) await this.renameSceneInSessions(dir, previous.title, title)

    // Přesun na jinou pozici: přeskládat seřazený seznam a přečíslovat (i ostatní scény)
    const updated: SceneFile = { ...current, fileName: this.sceneFileName(meta.order, title), meta }
    const currentIndex = scenes.indexOf(current)
    const targetIndex = this.clampScenePosition(input.order, scenes.length, currentIndex + 1) - 1
    const others = scenes.filter(s => s !== current)
    const ordered = [...others.slice(0, targetIndex), updated, ...others.slice(targetIndex)]
    const renumbered = await this.renumberScenes(dir, ordered)
    await this.touchGame(dir)
    return renumbered[targetIndex].meta
  }

  /** Mluvčí, které parser scén rozezná: postavy (celé jméno i nickname) a vypravěči (jméno) */
  private async sceneSpeakers(dir: string): Promise<{ characters: CharacterFile[]; narrators: NarratorFile[] }> {
    return { characters: await this.readCharacters(dir), narrators: await this.readNarrators(dir) }
  }

  async getSceneEntries(name: string, sceneId: string): Promise<StoryEntry[] | null> {
    const dir = await this.requireGameDir(name)
    const scene = await this.findScene(dir, sceneId)
    if (!scene) return null
    const { characters, narrators } = await this.sceneSpeakers(dir)
    // Ručně dopsané repliky mohou používat celé jméno i nickname
    return parseEntries(scene.entriesBody, {
      characters: characters.flatMap(c => [c.character.name, c.character.nickname]),
      narrators: narrators.map(n => n.narrator.name),
      narratorAlias: await this.narratorAlias(dir),
    })
  }

  async saveSceneEntries(name: string, sceneId: string, entries: StoryEntry[]): Promise<void> {
    const dir = await this.requireGameDir(name)
    const scene = await this.findScene(dir, sceneId)
    if (!scene) throw new NotFoundError(`Scéna „${sceneId}“ neexistuje.`)
    const characters = await this.readCharacters(dir)
    const nicknames = new Map(characters.map(c => [c.character.name, c.character.nickname]))

    const meta: SceneMeta = { ...scene.meta, summaryStale: true, entryCount: entries.length, updatedAt: Date.now() }
    await this.writeSceneFile(dir, meta, serializeEntries(entries, nicknames, await this.narratorAlias(dir)), scene.data)
    await this.touchGame(dir)
  }

  /** Vault drží prózu jen jako markdown (export) – zpět do editoru se nenačítá */
  async getSceneDocument(name: string, sceneId: string): Promise<ProseDoc | null> {
    const dir = await this.requireGameDir(name)
    if (!(await this.findScene(dir, sceneId))) throw new NotFoundError(`Scéna „${sceneId}“ neexistuje.`)
    return null
  }

  /** Zapíše prózu jako markdown do těla souboru scény (za značku entries); cesty obrázků už musí být vaultové */
  async saveSceneDocument(name: string, sceneId: string, doc: ProseDoc): Promise<void> {
    const dir = await this.requireGameDir(name)
    const scene = await this.findScene(dir, sceneId)
    if (!scene) throw new NotFoundError(`Scéna „${sceneId}“ neexistuje.`)
    const meta: SceneMeta = { ...scene.meta, summaryStale: true, updatedAt: Date.now() }
    await this.writeSceneFile(dir, meta, proseDocToMarkdown(doc), scene.data)
    await this.touchGame(dir)
  }

  async deleteScene(name: string, sceneId: string): Promise<void> {
    const dir = await this.requireGameDir(name)
    const scenes = await this.readScenes(dir)
    const scene = scenes.find(s => s.meta.id === sceneId)
    if (!scene) throw new NotFoundError(`Scéna „${sceneId}“ neexistuje.`)
    await removeIfExists(path.join(dir, SCENE_DIR, scene.fileName))
    if (scene.meta.image) await this.removeSceneImageIfUnused(dir, scene.meta.image, scenes, sceneId)
    await this.renameSceneInSessions(dir, scene.meta.title, null)
    // Následující scény posunout, aby číslování zůstalo souvislé
    await this.renumberScenes(dir, scenes.filter(s => s !== scene))
    await this.touchGame(dir)
  }

  // ---------- místa (locations) ----------

  private locationFromFrontmatter(data: Frontmatter, baseName: string, body: string, stat: { birthtimeMs: number; mtimeMs: number }): StoryLocation {
    // Tělo = stav místa; starší soubory mají za značkou `<!-- secrets -->` tajemství – to se už nečte
    const { description } = splitLocationBody(body)
    return {
      id: stringOrNull(data.id) ?? baseName,
      title: stringOrNull(data.title) ?? baseName,
      parentLocation: parseLink(data.parentLocation),
      image: stringOrNull(data.image),
      state: description,
      createdAt: toTimestamp(data.createdAt, stat.birthtimeMs),
      updatedAt: toTimestamp(data.updatedAt, stat.mtimeMs),
    }
  }

  private async readLocations(dir: string): Promise<LocationFile[]> {
    const locationDir = path.join(dir, LOCATION_DIR)
    const files = await listFiles(locationDir, '.md')
    const locations: LocationFile[] = []
    for (const fileName of files) {
      const raw = await readTextIfExists(path.join(locationDir, fileName))
      if (raw === null) continue
      const parsed = matter(raw)
      const stat = await fs.stat(path.join(locationDir, fileName))
      const baseName = fileName.replace(/\.md$/i, '')
      locations.push({ fileName, data: parsed.data as Frontmatter, location: this.locationFromFrontmatter(parsed.data as Frontmatter, baseName, parsed.content, stat) })
    }
    return locations.sort((a, b) => a.location.title.localeCompare(b.location.title, 'cs'))
  }

  private assertLocationTitleFree(existing: LocationFile[], title: string, exceptId?: string): void {
    const key = nameKey(title)
    if (existing.some(l => l.location.id !== exceptId && nameKey(l.location.title) === key)) {
      throw new ConflictError(`Místo „${title}“ už existuje. Zvol jiný název.`)
    }
  }

  private async writeLocationFile(dir: string, location: StoryLocation, extra: Frontmatter): Promise<void> {
    const data: Frontmatter = {
      ...extra,
      id: location.id,
      title: location.title,
      parentLocation: location.parentLocation ? `[[${location.parentLocation}]]` : null,
      image: location.image,
      createdAt: toIso(location.createdAt),
      updatedAt: toIso(location.updatedAt),
    }
    // Typ a stav ze starších souborů se nepřenášejí
    delete data.type
    delete data.status
    const body = location.state.trim() ? `\n${location.state.trimEnd()}\n` : ''
    await writeFileAtomic(path.join(dir, LOCATION_DIR, `${safeFileName(location.title)}.md`), matter.stringify(body, data))
  }

  /** Názvy lokací: jen existující (kanonický zápis), bez duplicit */
  private async normalizeLocationRefs(dir: string, titles: string[]): Promise<string[]> {
    const locations = await this.readLocations(dir)
    const result: string[] = []
    for (const title of titles) {
      const found = locations.find(l => nameKey(l.location.title) === nameKey(title))
      if (found && !result.includes(found.location.title)) result.push(found.location.title)
    }
    return result
  }

  /** Jedna lokace: jen existující (kanonický zápis), jinak null */
  private async normalizeLocationRef(dir: string, title: string | null): Promise<string | null> {
    if (!title) return null
    return (await this.normalizeLocationRefs(dir, [title]))[0] ?? null
  }

  /** Nadřazená lokace: musí existovat, nesmí být lokace sama a nesmí vytvořit cyklus */
  private resolveParentLocation(locations: LocationFile[], selfId: string | undefined, selfTitle: string, title: string | null): string | null {
    if (!title) return null
    const parent = locations.find(l => nameKey(l.location.title) === nameKey(title))
    if (!parent) return null
    if (parent.location.id === selfId || nameKey(parent.location.title) === nameKey(selfTitle)) {
      throw new ValidationError('Místo nemůže být nadřazené samo sobě.')
    }
    const seen = new Set<string>()
    let cursor: LocationFile | undefined = parent
    while (cursor?.location.parentLocation) {
      if (seen.has(cursor.location.id)) break
      seen.add(cursor.location.id)
      const next = locations.find(l => l.location.title === cursor!.location.parentLocation)
      if (next && next.location.id === selfId) {
        throw new ValidationError(`Místo „${parent.location.title}“ leží uvnitř tohoto místa – vznikl by cyklus.`)
      }
      cursor = next
    }
    return parent.location.title
  }

  /** Po přejmenování (newTitle) / smazání (null) lokace upravit nadřazenou lokaci v ostatních lokacích. */
  private async renameLocationInLocations(dir: string, oldTitle: string, newTitle: string | null): Promise<void> {
    for (const file of await this.readLocations(dir)) {
      if (file.location.parentLocation !== oldTitle) continue
      await this.writeLocationFile(dir, { ...file.location, parentLocation: newTitle }, file.data)
    }
  }

  /** Po přejmenování (newTitle) / smazání (null) lokace upravit vazbu ve všech scénách. */
  private async renameLocationInScenes(dir: string, oldTitle: string, newTitle: string | null): Promise<void> {
    for (const scene of await this.readScenes(dir)) {
      if (scene.meta.location !== oldTitle) continue
      await this.writeSceneFile(dir, { ...scene.meta, location: newTitle }, scene.entriesBody, scene.data)
    }
  }

  /** Přejmenování/smazání lokace promítnout do všech entit, které na ni odkazují */
  private async renameLocationEverywhere(dir: string, oldTitle: string, newTitle: string | null): Promise<void> {
    await this.renameLocationInLocations(dir, oldTitle, newTitle)
    await this.renameLocationInScenes(dir, oldTitle, newTitle)
  }

  /** Smaže obrázek lokace ve vaultu, pokud ho nepoužívá jiná lokace. */
  private async removeLocationImageIfUnused(dir: string, image: string, locations: LocationFile[], exceptId: string): Promise<void> {
    if (isRemoteImage(image) || !image.startsWith(`${LOCATION_IMAGE_DIR}/`)) return
    const used = locations.some(l => l.location.id !== exceptId && l.location.image === image)
    if (!used) await removeIfExists(path.join(dir, image))
  }

  async listLocations(name: string): Promise<StoryLocation[]> {
    const dir = await this.requireGameDir(name)
    return (await this.readLocations(dir)).map(l => l.location)
  }

  async createLocation(gameName: string, input: LocationInput): Promise<StoryLocation> {
    const dir = await this.requireGameDir(gameName)
    await ensureDir(path.join(dir, LOCATION_DIR))
    const existing = await this.readLocations(dir)
    const title = input.title.trim()
    this.assertLocationTitleFree(existing, title)
    const now = Date.now()
    const location: StoryLocation = {
      id: `location-${now}`,
      title,
      parentLocation: this.resolveParentLocation(existing, undefined, title, input.parentLocation ?? null),
      image: input.image ?? null,
      state: input.state ?? '',
      createdAt: now,
      updatedAt: now,
    }
    await this.writeLocationFile(dir, location, {})
    await this.touchGame(dir)
    return location
  }

  async updateLocation(gameName: string, locationId: string, input: LocationInput): Promise<StoryLocation> {
    const dir = await this.requireGameDir(gameName)
    const existing = await this.readLocations(dir)
    const current = existing.find(l => l.location.id === locationId)
    if (!current) throw new NotFoundError(`Místo „${locationId}“ neexistuje.`)
    const previous = current.location
    const title = input.title.trim()
    this.assertLocationTitleFree(existing, title, locationId)

    let image = input.image === undefined ? previous.image : input.image

    // Název = název souboru; id zůstává
    if (title !== previous.title) {
      await removeIfExists(path.join(dir, LOCATION_DIR, current.fileName))
      // Obrázek ve vaultu nese název → přejmenovat spolu s lokací
      if (previous.image && image === previous.image && previous.image.startsWith(`${LOCATION_IMAGE_DIR}/`) && (await exists(path.join(dir, previous.image)))) {
        const ext = path.extname(previous.image)
        const base = safeFileName(title, 'lokace')
        await this.removeSiblingsWithOtherExt(path.join(dir, LOCATION_IMAGE_DIR), base, ext)
        const target = `${LOCATION_IMAGE_DIR}/${base}${ext}`
        await fs.rename(path.join(dir, previous.image), path.join(dir, target))
        image = target
      }
    }
    if (previous.image && image !== previous.image) {
      await this.removeLocationImageIfUnused(dir, previous.image, existing, locationId)
    }

    const location: StoryLocation = {
      ...previous,
      title,
      parentLocation: input.parentLocation === undefined
        ? previous.parentLocation
        : this.resolveParentLocation(existing, locationId, title, input.parentLocation),
      image,
      state: input.state ?? previous.state,
      updatedAt: Date.now(),
    }
    await this.writeLocationFile(dir, location, current.data)
    if (title !== previous.title) await this.renameLocationEverywhere(dir, previous.title, title)
    await this.touchGame(dir)
    return location
  }

  async deleteLocation(gameName: string, locationId: string): Promise<void> {
    const dir = await this.requireGameDir(gameName)
    const existing = await this.readLocations(dir)
    const current = existing.find(l => l.location.id === locationId)
    if (!current) throw new NotFoundError(`Místo „${locationId}“ neexistuje.`)
    await removeIfExists(path.join(dir, LOCATION_DIR, current.fileName))
    if (current.location.image) await this.removeLocationImageIfUnused(dir, current.location.image, existing, locationId)
    // Podřízená místa zůstávají, jen ztratí rodiče; vazba ve scénách se odebere
    await this.renameLocationEverywhere(dir, current.location.title, null)
    await this.touchGame(dir)
  }

  // ---------- poznámkové listy (notes/*.md) ----------

  private async readNotes(dir: string): Promise<NoteFile[]> {
    const noteDir = path.join(dir, NOTE_DIR)
    const files = await listFiles(noteDir, '.md')
    const entries: NoteFile[] = []
    for (const fileName of files) {
      const raw = await readTextIfExists(path.join(noteDir, fileName))
      if (raw === null) continue
      const parsed = matter(raw)
      const data = parsed.data as Frontmatter
      const stat = await fs.stat(path.join(noteDir, fileName))
      const title = typeof data.title === 'string' && data.title.trim() ? data.title.trim() : fileName.replace(/\.md$/i, '')
      entries.push({
        fileName,
        data,
        body: parsed.content,
        note: {
          id: typeof data.id === 'string' && data.id ? data.id : `note-${title}`,
          title,
          createdAt: toTimestamp(data.createdAt, stat.birthtimeMs),
          updatedAt: toTimestamp(data.updatedAt, stat.mtimeMs),
        },
      })
    }
    return entries.sort((a, b) => a.note.title.localeCompare(b.note.title, 'cs'))
  }

  private assertNoteTitleFree(existing: NoteFile[], title: string, exceptId?: string): void {
    const key = nameKey(title)
    if (existing.some(n => n.note.id !== exceptId && nameKey(n.note.title) === key)) {
      throw new ConflictError(`Poznámkový list „${title}“ už existuje. Zvol jiný název.`)
    }
  }

  /** Názvy poznámkových listů: jen existující (kanonický zápis), bez duplicit */
  private async normalizeNoteRefs(dir: string, titles: string[]): Promise<string[]> {
    const notes = await this.readNotes(dir)
    const result: string[] = []
    for (const title of titles) {
      const found = notes.find(n => nameKey(n.note.title) === nameKey(title))
      if (found && !result.includes(found.note.title)) result.push(found.note.title)
    }
    return result
  }

  private async writeNoteFile(dir: string, note: Note, body: string, extra: Frontmatter): Promise<void> {
    const data: Frontmatter = {
      ...extra,
      id: note.id,
      title: note.title,
      createdAt: toIso(note.createdAt),
      updatedAt: toIso(note.updatedAt),
    }
    const content = body.trim() ? `\n${body.trimEnd()}\n` : ''
    await writeFileAtomic(path.join(dir, NOTE_DIR, `${safeFileName(note.title)}.md`), matter.stringify(content, data))
  }

  /** Po přejmenování (newTitle) / smazání (null) listu upravit `notes` ve všech scénách */
  private async renameNoteInScenes(dir: string, oldTitle: string, newTitle: string | null): Promise<void> {
    for (const scene of await this.readScenes(dir)) {
      if (!scene.meta.notes.includes(oldTitle)) continue
      await this.writeSceneFile(dir, { ...scene.meta, notes: replaceRef(scene.meta.notes, oldTitle, newTitle) }, scene.entriesBody, scene.data)
    }
  }

  async listNotes(name: string): Promise<Note[]> {
    const dir = await this.requireGameDir(name)
    return (await this.readNotes(dir)).map(n => n.note)
  }

  async createNote(gameName: string, input: NoteInput): Promise<Note> {
    const dir = await this.requireGameDir(gameName)
    await ensureDir(path.join(dir, NOTE_DIR))
    const existing = await this.readNotes(dir)
    const title = input.title.trim()
    this.assertNoteTitleFree(existing, title)
    const now = Date.now()
    const note: Note = { id: `note-${now}`, title, createdAt: now, updatedAt: now }
    await this.writeNoteFile(dir, note, '', {})
    await this.touchGame(dir)
    return note
  }

  async updateNote(gameName: string, noteId: string, input: NoteInput): Promise<Note> {
    const dir = await this.requireGameDir(gameName)
    const existing = await this.readNotes(dir)
    const current = existing.find(n => n.note.id === noteId)
    if (!current) throw new NotFoundError(`Poznámkový list „${noteId}“ neexistuje.`)
    const title = input.title.trim()
    this.assertNoteTitleFree(existing, title, noteId)
    // Název = název souboru; id zůstává
    if (title !== current.note.title) await removeIfExists(path.join(dir, NOTE_DIR, current.fileName))
    const note: Note = { ...current.note, title, updatedAt: Date.now() }
    await this.writeNoteFile(dir, note, current.body, current.data)
    if (title !== current.note.title) await this.renameNoteInScenes(dir, current.note.title, title)
    await this.touchGame(dir)
    return note
  }

  async deleteNote(gameName: string, noteId: string): Promise<void> {
    const dir = await this.requireGameDir(gameName)
    const current = (await this.readNotes(dir)).find(n => n.note.id === noteId)
    if (!current) throw new NotFoundError(`Poznámkový list „${noteId}“ neexistuje.`)
    await removeIfExists(path.join(dir, NOTE_DIR, current.fileName))
    await this.renameNoteInScenes(dir, current.note.title, null)
    await this.touchGame(dir)
  }

  /** Vault drží obsah listu jen jako markdown (export) – zpět do editoru se nenačítá */
  async getNoteDocument(name: string, noteId: string): Promise<ProseDoc | null> {
    const dir = await this.requireGameDir(name)
    if (!(await this.readNotes(dir)).some(n => n.note.id === noteId)) throw new NotFoundError(`Poznámkový list „${noteId}“ neexistuje.`)
    return null
  }

  /** Zapíše obsah listu jako markdown do těla souboru; cesty obrázků už musí být vaultové */
  async saveNoteDocument(name: string, noteId: string, doc: ProseDoc): Promise<void> {
    const dir = await this.requireGameDir(name)
    const current = (await this.readNotes(dir)).find(n => n.note.id === noteId)
    if (!current) throw new NotFoundError(`Poznámkový list „${noteId}“ neexistuje.`)
    await this.writeNoteFile(dir, { ...current.note, updatedAt: Date.now() }, proseDocToMarkdown(doc), current.data)
    await this.touchGame(dir)
  }

  // ---------- herní sezení (sessions.md) ----------

  private async readSessions(dir: string): Promise<GameSession[]> {
    const raw = await readTextIfExists(path.join(dir, SESSIONS_FILE))
    return raw === null ? [] : parseSessions(raw)
  }

  private async writeSessions(dir: string, sessions: GameSession[]): Promise<void> {
    await writeFileAtomic(path.join(dir, SESSIONS_FILE), serializeSessions(sessions))
  }

  async listSessions(name: string): Promise<GameSession[]> {
    const dir = await this.requireGameDir(name)
    return this.readSessions(dir)
  }

  async createSession(gameName: string, input: GameSessionInput): Promise<GameSession> {
    const dir = await this.requireGameDir(gameName)
    const existing = await this.readSessions(dir)
    // Id = začátek v ms; při kolizi (dvě sezení ve stejné ms) posunout o 1 ms
    let startedAt = input.startedAt
    while (existing.some(s => s.startedAt === startedAt)) startedAt++
    const session: GameSession = {
      id: sessionId(startedAt),
      startedAt,
      endedAt: Date.now(),
      durationSeconds: input.durationSeconds,
      ...(input.customDurationSeconds !== undefined ? { customDurationSeconds: input.customDurationSeconds } : {}),
      fun: input.fun,
      description: input.description?.trim() ?? '',
      adult: input.adult ?? false,
      scenes: await this.normalizeSessionScenes(dir, input.scenes ?? []),
    }
    await this.writeSessions(dir, [session, ...existing])
    await this.touchGame(dir)
    return session
  }

  async updateSession(gameName: string, id: string, input: GameSessionInput): Promise<GameSession> {
    const dir = await this.requireGameDir(gameName)
    const existing = await this.readSessions(dir)
    const current = existing.find(s => s.id === id)
    if (!current) throw new NotFoundError(`Sezení „${id}“ neexistuje.`)
    if (input.startedAt !== current.startedAt && existing.some(s => s.startedAt === input.startedAt)) {
      throw new ConflictError('Sezení se stejným začátkem už existuje.')
    }
    // Vlastní doba se bere jen ze vstupu – vynechání ji zruší
    const { customDurationSeconds: _dropped, ...rest } = current
    const session: GameSession = {
      ...rest,
      id: sessionId(input.startedAt),
      startedAt: input.startedAt,
      durationSeconds: input.durationSeconds,
      ...(input.customDurationSeconds !== undefined ? { customDurationSeconds: input.customDurationSeconds } : {}),
      fun: input.fun,
      description: input.description?.trim() ?? current.description,
      adult: input.adult ?? current.adult,
      scenes: input.scenes ? await this.normalizeSessionScenes(dir, input.scenes) : current.scenes,
    }
    await this.writeSessions(dir, existing.map(s => (s.id === id ? session : s)))
    await this.touchGame(dir)
    return session
  }

  /** Názvy připojených scén: jen existující scény, bez duplicit, v zadaném pořadí */
  private async normalizeSessionScenes(dir: string, titles: readonly string[]): Promise<string[]> {
    const known = new Set((await this.readScenes(dir)).map(s => s.meta.title))
    return [...new Set(titles.map(t => t.trim()))].filter(t => known.has(t))
  }

  /** Po přejmenování (newTitle) / smazání (null) scény upravit vazby v `sessions.md` */
  private async renameSceneInSessions(dir: string, oldTitle: string, newTitle: string | null): Promise<void> {
    const sessions = await this.readSessions(dir)
    if (!sessions.some(s => s.scenes.includes(oldTitle))) return
    await this.writeSessions(dir, sessions.map(s => (s.scenes.includes(oldTitle) ? { ...s, scenes: replaceRef(s.scenes, oldTitle, newTitle) } : s)))
  }

  async deleteSession(gameName: string, id: string): Promise<void> {
    const dir = await this.requireGameDir(gameName)
    const existing = await this.readSessions(dir)
    if (!existing.some(s => s.id === id)) throw new NotFoundError(`Sezení „${id}“ neexistuje.`)
    await this.writeSessions(dir, existing.filter(s => s.id !== id))
    await this.touchGame(dir)
  }

  /** Rozepsané sezení se do vaultu nezapisuje – drží se jen v paměti */
  private readonly sessionDrafts = new Map<string, SessionDraft>()
  async getSessionDraft(name: string): Promise<SessionDraft | null> {
    await this.requireGameDir(name)
    return this.sessionDrafts.get(name) ?? null
  }
  // Nastavení AI kampaně se do vaultu neukládá (vault je jen export) – drží se v paměti jako rozepsané sezení
  private readonly gameAi = new Map<string, GameAiConfig>()
  async getGameAi(name: string): Promise<GameAiConfig> {
    await this.requireGameDir(name)
    return this.gameAi.get(name) ?? defaultGameAiConfig()
  }
  async saveGameAi(name: string, config: GameAiConfig): Promise<GameAiConfig> {
    await this.requireGameDir(name)
    const problem = validateGameAiConfig(config)
    if (problem) throw new ValidationError(problem)
    this.gameAi.set(name, config)
    return config
  }

  async saveSessionDraft(name: string, draft: SessionDraft | null): Promise<void> {
    await this.requireGameDir(name)
    if (draft) this.sessionDrafts.set(name, draft)
    else this.sessionDrafts.delete(name)
  }

  /** Vault je jen cíl exportu / zdroj importu – log událostí nevede */
  async appendEvent(): Promise<void> {}
  async listEvents(): Promise<GameEvent[]> {
    return []
  }

  // Graf entit vault (v1) nepodporuje – čtení vrací prázdný graf, zápis selže
  async getGraph(): Promise<GraphSnapshot> {
    return { entities: [], links: [] }
  }
  async getGraphSecrets(): Promise<Record<string, string>> {
    return {}
  }
  async listGraphChanges(): Promise<GraphChange[]> {
    return []
  }
  private graphUnsupported(): Promise<GraphWriteResult> {
    return Promise.reject(new ValidationError('Graf entit Obsidian vault nepodporuje.'))
  }
  createGraphEntity = () => this.graphUnsupported()
  updateGraphEntity = () => this.graphUnsupported()
  deleteGraphEntity = () => this.graphUnsupported()
  mergeGraphEntities = () => this.graphUnsupported()
  setGraphLink = () => this.graphUnsupported()
  removeGraphLink = () => this.graphUnsupported()
  setScenesStoryline = () => this.graphUnsupported()
  setSceneLocation = () => this.graphUnsupported()
  revertGraphChange = () => this.graphUnsupported()
  revertGraphRun = () => this.graphUnsupported()
  restoreGraphChange = () => this.graphUnsupported()
}
