/**
 * Sestavovač kontextu „Předchozí scény“ (docs/TASK_MODULE_GAMEBOOK.md §8.2) – čistá funkce, bez úložiště a bez AI.
 * Explicitní shrnutí scény 🔞 se nikdy nedostane do běžné scény; tam jde jen její neutrální shrnutí.
 */
import { estimateTokens, type BuiltContext } from '@solo-rpg/module-sdk/server'
import type { GameDetail, SceneMeta } from '@solo-rpg/shared'
import { summaryHash, type NeutralSummary } from '../shared/index.js'

/** Posledních `count` scén příběhu před scénou, od nejnovější; prázdné scény bez shrnutí se nepočítají */
export function previousScenes(detail: Pick<GameDetail, 'scenes'>, scene: SceneMeta, count: number): SceneMeta[] {
  return detail.scenes
    .filter(s => s.id !== scene.id && s.order < scene.order && !s.offStory && (s.entryCount > 0 || s.summary.trim()))
    .sort((a, b) => b.order - a.order)
    .slice(0, count)
}

/** Neutrální shrnutí odpovídající současnému shrnutí scény; null = chybí nebo je zastaralé */
export const currentNeutral = (scene: SceneMeta, neutral: NeutralSummary | null | undefined): string | null =>
  neutral && neutral.text.trim() && neutral.sourceHash === summaryHash(scene.summary) ? neutral.text.trim() : null

export interface PreviousScenesInput {
  detail: Pick<GameDetail, 'scenes'>
  scene: SceneMeta
  count: number
  /** Neutrální shrnutí scén 🔞 (id scény → data) */
  neutral: Record<string, NeutralSummary>
  budgetTokens: number
}

const titles = (scenes: SceneMeta[]) => scenes.map(s => s.title).join(', ')

export function buildPreviousScenes({ detail, scene, count, neutral, budgetTokens }: PreviousScenesInput): BuiltContext {
  const candidates = previousScenes(detail, scene, count)
  const missing = candidates.filter(s => !s.summary.trim())
  const stale = candidates.filter(s => s.summary.trim() && s.summaryStale)
  const withheld: SceneMeta[] = []

  const items: { scene: SceneMeta; title: string; text: string }[] = []
  for (const s of candidates) {
    if (!s.summary.trim()) continue
    const text = s.adult && !scene.adult ? currentNeutral(s, neutral[s.id]) : s.summary.trim()
    if (text) items.push({ scene: s, title: `Předchozí scéna: ${s.title}`, text })
    else withheld.push(s)
  }

  let used = 0
  let fits = 0
  for (const item of items) {
    used += estimateTokens(item.title) + estimateTokens(item.text)
    if (used > budgetTokens) break
    fits++
  }

  const warnings: string[] = []
  if (missing.length) warnings.push(`Bez shrnutí, AI o nich neví: ${titles(missing)}.`)
  if (stale.length) warnings.push(`Zastaralé shrnutí (scéna se od něj změnila): ${titles(stale)}.`)
  if (withheld.length) warnings.push(`Scéna 🔞 bez aktuálního neutrálního shrnutí, do běžné scény se neposílá: ${titles(withheld)}.`)
  if (fits < items.length) warnings.push(`Do rozpočtu kontextu se nevešlo: ${titles(items.slice(fits).map(i => i.scene))}.`)

  const kept = items.slice(0, fits).reverse()
  return {
    sections: kept.map(i => ({ id: i.scene.id, title: i.title, markdown: i.text })),
    sources: kept.map(i => ({ kind: 'scene-summary', entityId: i.scene.id, label: `scéna: ${i.scene.title}` })),
    warnings,
  }
}
