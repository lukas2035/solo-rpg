import fs from 'node:fs/promises'
import path from 'node:path'
import matter from 'gray-matter'
import { isRemoteImage, type GameDetail } from '@solo-rpg/shared'
import { ObsidianVaultProvider } from '../vault/ObsidianVaultProvider.js'
import { ConflictError } from '../vault/StorageProvider.js'
import type { PostgresProvider } from './PostgresProvider.js'
import type { EntityKind } from './ids.js'
import { EMPTY_GRAPH_FIELDS } from './kinds.js'

export interface ImportReport {
  game: string
  entities: number
  links: number
  entries: number
  assets: number
  /** Obrázky, které se nepodařilo načíst z vaultu (cesta → důvod) */
  missingAssets: string[]
}

export interface ImportOptions {
  /** Existující hru v Postgresu smazat a nahrát znovu (jinak 409) */
  replace?: boolean
  log?: (message: string) => void
}

/**
 * Import hry z Obsidian vaultu (v1 formát) do Postgresu. Čte přes v1 `ObsidianVaultProvider`, takže parsování
 * markdownu zůstává na jednom místě; zapisuje přes importní metody `PostgresProvider` (zachová časy vzniku).
 * Vazby podle jmen se překládají na id; neznámé cíle se vypustí (stejně jako v1 při normalizaci).
 */
export class VaultImporter {
  constructor(
    private readonly vaultPath: string,
    private readonly target: PostgresProvider,
  ) {}

  async listGames(): Promise<string[]> {
    const reader = new ObsidianVaultProvider(this.vaultPath)
    return (await reader.listGames()).map(g => g.name)
  }

  async importGame(gameName: string, options: ImportOptions = {}): Promise<ImportReport> {
    const log = options.log ?? (() => undefined)
    const reader = new ObsidianVaultProvider(this.vaultPath)
    const detail = await reader.getGame(gameName)
    if (!detail) throw new Error(`Hra „${gameName}“ ve vaultu „${this.vaultPath}“ neexistuje.`)
    const gameDir = path.join(this.vaultPath, gameName)

    if (await this.target.getGameRow(detail.meta.name)) {
      if (!options.replace) throw new ConflictError(`Hra „${detail.meta.name}“ už v databázi existuje (použij --replace).`)
      log(`Mažu existující hru „${detail.meta.name}“…`)
      await this.target.deleteGame(detail.meta.name)
    }

    const report: ImportReport = { game: detail.meta.name, entities: 0, links: 0, entries: 0, assets: 0, missingAssets: [] }
    const gameNotes = await readGameNotes(gameDir)

    // Obrázky: každý lokální soubor jednou (více entit může sdílet cestu)
    const imageCache = new Map<string, { columns: { imageAssetId: string | null; imageUrl: string | null }; path: string | null }>()
    const importImage = async (ref: string | null, kind: string) => {
      if (!ref) return { columns: { imageAssetId: null, imageUrl: null }, path: null }
      if (isRemoteImage(ref)) return { columns: { imageAssetId: null, imageUrl: ref }, path: ref }
      const cached = imageCache.get(ref)
      if (cached) return cached
      let result = { columns: { imageAssetId: null as string | null, imageUrl: null as string | null }, path: null as string | null }
      try {
        const data = await fs.readFile(path.join(gameDir, ref))
        result = await this.target.importAsset(gameId, kind, path.basename(ref), data)
        report.assets++
      } catch {
        report.missingAssets.push(ref)
      }
      imageCache.set(ref, result)
      return result
    }
    const image = async (ref: string | null, kind: string) => (await importImage(ref, kind)).columns
    /** Odkaz na obrázek uvnitř JSON polí (pozadí prózy) – veřejná cesta assetu nebo URL */
    const imageRef = async (ref: string | null, kind: string) => (await importImage(ref, kind)).path

    const gameId = await this.target.importGame({
      name: detail.meta.name,
      notes: gameNotes,
      rules: detail.setup.rules,
      background: { imageAssetId: null, imageUrl: null },
      createdAt: detail.meta.createdAt,
      updatedAt: detail.meta.updatedAt,
    })
    log(`Hra „${detail.meta.name}“ → ${gameId}`)

    // Jména → id per druh (klíč = jméno tak, jak ho v1 zapisuje; v1 už jména normalizovalo na kanonický tvar)
    const ids: Record<EntityKind, Map<string, string>> = {
      character: new Map(),
      narrator: new Map(),
      scene: new Map(),
      location: new Map(),
      session: new Map(),
      note: new Map(),
      storyline: new Map(),
      other: new Map(),
    }
    const add = async <K extends EntityKind>(kind: K, name: string, data: Parameters<PostgresProvider['importEntity']>[2]): Promise<string> => {
      const id = await this.target.importEntity(gameId, kind, data as never)
      ids[kind].set(name, id)
      report.entities++
      return id
    }
    const resolve = (kind: EntityKind, names: readonly string[]): string[] => {
      const out: string[] = []
      for (const n of names) {
        const id = ids[kind].get(n)
        if (id && !out.includes(id)) out.push(id)
      }
      return out
    }
    const links = async (from: string, kind: string, toIds: readonly string[], data?: readonly unknown[]) => {
      if (toIds.length === 0) return
      await this.target.importLinks(gameId, from, kind, toIds, data)
      report.links += toIds.length
    }

    // ---- entity (bez vazeb) ----
    const now = Date.now()
    for (const [i, c] of detail.setup.characters.entries()) {
      await add('character', c.name, {
        name: c.name,
        fields: { firstName: c.firstName, lastName: c.lastName, nickname: c.nickname, link: c.link, sceneAddedAt: c.sceneAddedAt, player: c.player, ...EMPTY_GRAPH_FIELDS },
        notes: c.notes,
        sortOrder: i,
        image: await image(c.image, 'portrait'),
        createdAt: now,
        updatedAt: now,
      })
    }
    // Jediný vypravěč kampaně (jméno = název vypravěče kampaně)
    const narrator = detail.setup.narrator
    await add('narrator', narrator.name, {
      name: narrator.name,
      fields: { description: narrator.description },
      image: await image(narrator.image, 'narrator'),
      createdAt: now,
      updatedAt: now,
    })
    for (const l of detail.locations) {
      await add('location', l.title, {
        name: l.title,
        fields: { ...EMPTY_GRAPH_FIELDS },
        aiState: l.state,
        image: await image(l.image, 'location'),
        createdAt: l.createdAt,
        updatedAt: l.updatedAt,
      })
    }
    for (const s of [...detail.scenes].sort((a, b) => a.order - b.order)) {
      // Galerie fotopříběhu: obrázky, které ve vaultu chybí, vynechat
      const gallery: string[] = []
      for (const ref of s.gallery) {
        const imported = await imageRef(ref, 'illustration')
        if (imported && !gallery.includes(imported)) gallery.push(imported)
      }
      await add('scene', s.title, {
        name: s.title,
        fields: {
          description: s.description,
          aiPrompt: s.aiPrompt,
          darkBackground: s.darkBackground,
          adult: s.adult,
          offStory: s.offStory,
          mode: s.mode,
          photoStory: s.photoStory,
          gallery,
          proseBackground: { ...s.proseBackground, image: await imageRef(s.proseBackground.image, 'texture') },
          proseFont: s.proseFont,
          prosePrompts: s.prosePrompts,
          summary: s.summary,
          summaryStale: s.summaryStale,
        },
        sortOrder: s.order,
        image: await image(s.image, 'scene'),
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
      })
    }
    // Poznámkové listy: vault drží obsah jen jako markdown, do Postgresu se přenese jen název (a připnutí ke scénám)
    for (const n of detail.notes) {
      await add('note', n.title, { name: n.title, fields: {}, createdAt: n.createdAt, updatedAt: n.updatedAt })
    }
    const sessions = await reader.listSessions(gameName)
    for (const s of sessions) {
      await add('session', s.id, {
        name: String(s.startedAt),
        fields: { startedAt: s.startedAt, endedAt: s.endedAt, durationSeconds: s.durationSeconds, customDurationSeconds: s.customDurationSeconds, fun: s.fun, description: s.description, adult: s.adult },
        createdAt: s.startedAt,
        updatedAt: s.endedAt,
      })
    }

    // ---- vazby ----
    for (const l of detail.locations) {
      await links(ids.location.get(l.title)!, 'parent', resolve('location', l.parentLocation ? [l.parentLocation] : []))
    }
    for (const s of detail.scenes) {
      const id = ids.scene.get(s.title)!
      const chars = resolve('character', s.characters)
      await links(id, 'characters', chars)
      await links(id, 'aiCharacters', resolve('character', s.aiCharacters).filter(c => chars.includes(c)))
      await links(id, 'remoteCharacters', resolve('character', s.remoteCharacters))
      await links(id, 'location', resolve('location', s.location ? [s.location] : []))
      await links(id, 'notes', resolve('note', s.notes))
    }
    for (const s of sessions) {
      await links(ids.session.get(s.id)!, 'scenes', resolve('scene', s.scenes))
    }

    // ---- repliky scén ----
    for (const s of detail.scenes) {
      const entries = await reader.getSceneEntries(gameName, s.id)
      if (!entries || entries.length === 0) continue
      // Změny pozadí odkazují na soubory ve vaultu → naimportovat jako assety; nenalezené vynechat
      const imported: typeof entries = []
      for (const entry of entries) {
        if (entry.kind !== 'background') { imported.push(entry); continue }
        const ref = await imageRef(entry.text, 'scene')
        if (ref) imported.push({ ...entry, text: ref })
      }
      await this.target.saveSceneEntries(detail.meta.name, ids.scene.get(s.title)!, imported)
      report.entries += imported.length
    }

    // ---- setup (pozadí, pravidla) ----
    await this.target.saveSetup(detail.meta.name, {
      backgroundImage: await backgroundRef(detail, image, this.target, detail.meta.name),
      rules: detail.setup.rules,
      narratorName: detail.setup.narratorName,
      proseFonts: detail.setup.proseFonts,
      preferences: detail.setup.preferences,
    })
    log(`Hotovo: ${report.entities} entit, ${report.links} vazeb, ${report.entries} replik, ${report.assets} obrázků${report.missingAssets.length ? `, chybí ${report.missingAssets.length} obrázků` : ''}`)
    return report
  }
}

/** Pozadí hry: lokální soubor → asset a jeho veřejná cesta, kterou `saveSetup` přeloží na sloupec */
async function backgroundRef(
  detail: GameDetail,
  image: (ref: string | null, kind: string) => Promise<{ imageAssetId: string | null; imageUrl: string | null }>,
  target: PostgresProvider,
  gameName: string,
): Promise<string | null> {
  const ref = detail.setup.backgroundImage
  if (!ref) return null
  if (isRemoteImage(ref)) return ref
  const columns = await image(ref, 'background')
  if (!columns.imageAssetId) return null
  const file = await target.getAssetFile(gameName, columns.imageAssetId)
  return file
}

/** Poznámky hráče = tělo `game.md` před značkou `<!-- rules -->` (v1 API je nevrací) */
async function readGameNotes(gameDir: string): Promise<string> {
  try {
    const raw = await fs.readFile(path.join(gameDir, 'game.md'), 'utf8')
    const body = matter(raw).content
    const idx = body.search(/<!--\s*rules\s*-->/)
    return (idx >= 0 ? body.slice(0, idx) : body).replace(/^\n+/, '').trimEnd()
  } catch {
    return ''
  }
}
