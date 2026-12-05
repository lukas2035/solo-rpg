import type { BeatKind, DirectorEvent, EventType, ObstacleKind, PacingPhase, RollOutcome, RulesSystem, Stakes } from '../shared/index.js'

/** České popisky výčtů Directoru (sdílené panelem Režie, souhrnem v nastavení AI scény a nastavením modulu) */

/** Systémy pravidel pro překlad obtížnosti v režii */
export const RULES_SYSTEM_OPTIONS: { value: RulesSystem; label: string }[] = [
  { value: 'none', label: 'žádný / jiný – v režii zůstane jen obtížnost 1–5' },
  { value: 'dnd5e', label: 'D&D 5e – obtížnost jako DC 10 / 13 / 15 / 18 / 20' },
  { value: 'vtm5e', label: 'Vampire: The Masquerade 5e – Difficulty 2–6' },
  { value: 'fate', label: 'Fate – žebřík +1 (Average) … +5 (Superb)' },
]

export const PHASE_LABEL: Record<PacingPhase, string> = { calm: 'klid', rising: 'stoupá', peak: 'vrchol', aftermath: 'dozvuky' }
export const EVENT_LABEL: Record<EventType, string> = { obstacle: 'překážka', neutral: 'neutrální událost', opportunity: 'příležitost', reward: 'odměna' }
export const OBSTACLE_LABEL: Record<ObstacleKind, string> = {
  check: 'zkouška dovednosti',
  social: 'sociální střet',
  encounter: 'střet / boj',
  hazard: 'nebezpečí prostředí',
  dilemma: 'dilema (volba bez hodu)',
}
export const BEAT_LABEL: Record<BeatKind, string> = { escalation: 'eskalace', consequence: 'následek', resolution: 'rozuzlení', reveal: 'odhalení / zvrat' }
export const BEAT_SHORT: Record<BeatKind, string> = { escalation: 'eskalace', consequence: 'následek', resolution: 'rozuzlení', reveal: 'zvrat' }
export const STAKES_LABEL: Record<Stakes, string> = { low: 'nízké', medium: 'střední', high: 'vysoké' }
export const OUTCOME_LABEL: Record<RollOutcome, string> = { success: 'úspěch', partial: 'částečný úspěch', fail: 'neúspěch' }

/** Název události: typ + případná podoba překážky */
export function eventTitle(event: DirectorEvent): string {
  return `${EVENT_LABEL[event.eventType]}${event.obstacleKind ? ` – ${OBSTACLE_LABEL[event.obstacleKind]}` : ''}`
}
