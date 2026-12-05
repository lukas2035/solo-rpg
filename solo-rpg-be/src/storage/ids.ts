import type { EntityKind } from '@solo-rpg/shared'
import { customAlphabet } from 'nanoid'

/** Bez snadno zaměnitelných znaků (0/O, 1/l/I) – ID se objevují v promptech a lozích */
const alphabet = '23456789abcdefghjkmnpqrstuvwxyz'
const nano = customAlphabet(alphabet, 12)

export { ENTITY_KINDS, type EntityKind } from '@solo-rpg/shared'

const PREFIX: Record<EntityKind | 'game' | 'asset' | 'suggestion' | 'brief' | 'event', string> = {
  character: 'chr',
  narrator: 'nar',
  scene: 'scn',
  thread: 'thr',
  faction: 'fac',
  quest: 'qst',
  location: 'loc',
  lore: 'lor',
  session: 'ses',
  note: 'not',
  game: 'gam',
  asset: 'ast',
  suggestion: 'sug',
  brief: 'brf',
  event: 'evt',
}

/** Čitelný prefix + nanoid, např. `chr_v7k2mq9xw3tz` */
export function newId(kind: keyof typeof PREFIX): string {
  return `${PREFIX[kind]}_${nano()}`
}

/** Id s libovolným prefixem (`ctx.newId` modulů), např. `room_v7k2mq9xw3tz` */
export function newPrefixedId(prefix: string): string {
  return `${prefix}_${nano()}`
}
