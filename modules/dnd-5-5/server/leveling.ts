import type { ModuleServerContext } from '@solo-rpg/module-sdk/server'
import { DndSettingsSchema, clampXpToLevel, type Sheet } from '../shared/index.js'

/**
 * Přepnutí milestone → XP (docs/TASK_MODULE_DND.md §9.7): postavám, jejichž XP jsou pod minimem jejich úrovně,
 * se XP zvednou na minimum. Vrátí počet upravených listů.
 */
export async function onLevelingChanged(ctx: ModuleServerContext, game: string, previous: unknown, next: unknown): Promise<number> {
  const before = DndSettingsSchema.safeParse(previous)
  const after = DndSettingsSchema.safeParse(next)
  if (!before.success || !after.success) return 0
  if (before.data.leveling !== 'milestone' || after.data.leveling !== 'xp') return 0

  const sheets = await ctx.data.byEntity<Sheet>(game, 'sheet')
  let changed = 0
  for (const [characterId, sheet] of Object.entries(sheets)) {
    const xp = clampXpToLevel(sheet.level, sheet.xp)
    if (xp === sheet.xp) continue
    await ctx.data.set(game, 'sheet', { ...sheet, xp }, characterId)
    changed++
  }
  return changed
}
