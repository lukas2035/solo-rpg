import type { SceneMeta } from '@solo-rpg/shared'

/** Scéna potřebuje (nové) shrnutí: je zastaralé, nebo má repliky a shrnutí žádné */
export const needsSummary = (s: SceneMeta): boolean => s.summaryStale || (s.entryCount > 0 && !s.summary.trim())

/** Značky za názvem scény v seznamech: 🔞 = obsah pro dospělé, ⚠️ = chybí / zastaralé shrnutí */
export const sceneBadges = (s: SceneMeta): string => `${s.adult ? ' 🔞' : ''}${needsSummary(s) ? ' ⚠️' : ''}`
