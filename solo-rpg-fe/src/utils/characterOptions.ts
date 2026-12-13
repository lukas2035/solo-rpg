/** Postava nabízená ve výběru postav */
export interface CharacterOption {
  /** Celé jméno = hodnota v seznamu vybraných */
  name: string
  firstName: string
  lastName: string
  /** Hlavní zobrazované jméno (pod portrétem) */
  nickname: string
  /** URL portrétu použitelná v <img> */
  image: string | null
  /** Čas (ms) posledního přidání do scény; null = nikdy */
  sceneAddedAt: number | null
  /** Postava hráče – po přidání do scény ji AI nehraje (ostatní postavy hraje AI, dokud to hráč nevypne) */
  player: boolean
}

/** Postavy od naposledy přidané do scény; nikdy nepřidané na konci v původním pořadí */
export function byRecentlyAdded(characters: readonly CharacterOption[]): CharacterOption[] {
  return characters
    .map((character, index) => ({ character, index }))
    .sort((a, b) => (b.character.sceneAddedAt ?? -1) - (a.character.sceneAddedAt ?? -1) || a.index - b.index)
    .map(item => item.character)
}
