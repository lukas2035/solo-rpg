import type { Character } from '@solo-rpg/shared'
import { ConflictError, NotFoundError, ValidationError, type ModuleServerContext } from '@solo-rpg/module-sdk/server'
import {
  XpGrantRequestSchema,
  addXp,
  splitXp,
  type DndSettings,
  type Sheet,
  type XpChangeResult,
  type XpGrantRequest,
  type XpLogEntry,
} from '../shared/index.js'

const SHEET = 'sheet'
const LOG = 'xp-log'

interface Recipient {
  character: Character
  sheet: Sheet
}

/**
 * Přidání a vrácení XP (docs/TASK_MODULE_DND.md §7). Úložiště modulů nemá transakce – zapisuje se v pořadí
 * „listy postav, pak historie“. Smazané postavy se tiše přeskočí.
 */
export class XpService {
  constructor(private readonly ctx: ModuleServerContext) {}

  private async requireXpMode(game: string): Promise<void> {
    const settings = await this.ctx.settings<DndSettings>(game)
    if (settings.leveling !== 'xp') throw new ValidationError('V režimu milestone se XP nepřidávají ani nevracejí.')
  }

  /** Postavy kampaně v jejím pořadí */
  private async characters(game: string): Promise<Map<string, Character>> {
    const detail = await this.ctx.storage.getGame(game)
    if (!detail) throw new NotFoundError(`Hra „${game}“ neexistuje.`)
    return new Map(detail.setup.characters.map((c) => [c.id, c]))
  }

  async grant(game: string, input: XpGrantRequest): Promise<XpChangeResult> {
    const request = XpGrantRequestSchema.parse(input)
    await this.requireXpMode(game)
    const characters = await this.characters(game)
    const sheets = await this.ctx.data.byEntity<Sheet>(game, SHEET)

    let recipients: Recipient[]
    let amount: number
    if (request.target === 'party') {
      recipients = [...characters.values()].flatMap((character) => {
        const sheet = sheets[character.id]
        return sheet?.active ? [{ character, sheet }] : []
      })
      if (recipients.length === 0) throw new ValidationError('V družině není žádná aktivní postava.')
      amount = splitXp(request.total, recipients.length).each
      if (amount === 0) {
        throw new ValidationError(`${request.total} XP nejde rozdělit mezi ${recipients.length} aktivní postavy – každá by dostala 0.`)
      }
    } else {
      const character = characters.get(request.target.characterId)
      const sheet = sheets[request.target.characterId]
      if (!character || !sheet) throw new NotFoundError('Postava není v družině modulu D&D 5.5.')
      recipients = [{ character, sheet }]
      amount = request.total
    }

    const changed: Record<string, Sheet> = {}
    for (const { character, sheet } of recipients) {
      const next = { ...sheet, xp: addXp(sheet.xp, amount) }
      await this.ctx.data.set(game, SHEET, next, character.id)
      changed[character.id] = next
    }

    const entry: XpLogEntry = {
      createdAt: Date.now(),
      kind: request.kind,
      total: request.total,
      grants: recipients.map(({ character }) => ({ characterId: character.id, characterName: character.nickname, amount })),
      note: request.note.trim(),
      revertedAt: null,
    }
    const id = this.ctx.newId('xp')
    await this.ctx.data.set(game, `${LOG}/${id}`, entry)
    return { sheets: changed, entry: { id, data: entry } }
  }

  /** Odečte přesně to, co záznam přidal (XP neklesne pod 0), a označí ho jako vrácený */
  async revert(game: string, logId: string): Promise<XpChangeResult> {
    await this.requireXpMode(game)
    const key = `${LOG}/${logId}`
    const entry = await this.ctx.data.get<XpLogEntry>(game, key)
    if (!entry) throw new NotFoundError('Záznam historie XP neexistuje.')
    if (entry.revertedAt !== null) throw new ConflictError('Tento záznam už byl vrácen.')

    const sheets = await this.ctx.data.byEntity<Sheet>(game, SHEET)
    const changed: Record<string, Sheet> = {}
    for (const grant of entry.grants) {
      const sheet = changed[grant.characterId] ?? sheets[grant.characterId]
      if (!sheet) continue
      const next = { ...sheet, xp: addXp(sheet.xp, -grant.amount) }
      await this.ctx.data.set(game, SHEET, next, grant.characterId)
      changed[grant.characterId] = next
    }

    const reverted: XpLogEntry = { ...entry, revertedAt: Date.now() }
    await this.ctx.data.set(game, key, reverted)
    return { sheets: changed, entry: { id: logId, data: reverted } }
  }
}
