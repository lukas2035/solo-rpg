import type { SceneMeta } from '@solo-rpg/shared'

/**
 * Scéna je otevřená (neukončená): není mimo příběh, má text a nemá aktuální shrnutí – buď žádné, nebo zastaralé
 * (do scény se od shrnutí dopsalo). Ukončení = uložení shrnutí.
 */
export const isOpenScene = (s: SceneMeta): boolean => !s.offStory && (s.summaryStale || (s.entryCount > 0 && !s.summary.trim()))

/** Poslední scéna příběhu (bez scén mimo příběh) – ta, kterou hráč právě hraje; null = žádná */
export const lastStoryScene = (scenes: readonly SceneMeta[]): SceneMeta | null => {
  let last: SceneMeta | null = null
  for (const s of scenes) if (!s.offStory && (!last || s.order > last.order)) last = s
  return last
}

/** Otevřené scény kromě té, kterou hráč právě hraje (ty nejspíš zapomněl ukončit) */
export const forgottenOpenScenes = (scenes: readonly SceneMeta[]): SceneMeta[] => {
  const playing = lastStoryScene(scenes)
  return scenes.filter(s => s.id !== playing?.id && isOpenScene(s))
}

/**
 * Značky za názvem scény v seznamech: 🚫 = mimo příběh, 🔞 = obsah pro dospělé; otevřená scéna: ⏳ = právě hraná
 * (poslední), ⚠️ = starší neukončená. `playingId` = id poslední scény příběhu (`lastStoryScene`); `trackEnd` = předvolba
 * kampaně `trackSceneEnd` (vypnutá = bez značek otevřené scény).
 */
export const sceneBadges = (s: SceneMeta, playingId: string | null, trackEnd = true): string =>
  `${s.offStory ? ' 🚫' : ''}${s.adult ? ' 🔞' : ''}${trackEnd && isOpenScene(s) ? (s.id === playingId ? ' ⏳' : ' ⚠️') : ''}`
