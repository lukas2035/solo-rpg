import type { SceneMeta } from '@solo-rpg/shared'

/** Scéna potřebuje (nové) shrnutí: není mimo příběh a shrnutí je zastaralé, nebo má repliky a shrnutí žádné */
export const needsSummary = (s: SceneMeta): boolean => !s.offStory && (s.summaryStale || (s.entryCount > 0 && !s.summary.trim()))

/** Značky za názvem scény v seznamech: 🚫 = mimo příběh, 🔞 = obsah pro dospělé, ⚠️ = chybí / zastaralé shrnutí */
export const sceneBadges = (s: SceneMeta): string => `${s.offStory ? ' 🚫' : ''}${s.adult ? ' 🔞' : ''}${needsSummary(s) ? ' ⚠️' : ''}`
