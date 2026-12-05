import { describe, expect, it } from 'vitest'
import { MonsterSchema, buildMonsterCatalog, parseMonsterFile } from '../shared/index.js'

describe('soubor s nestvůrami', () => {
  it('načte nestvůry, zdroj a značku zdědí ze souboru, XP dopočítá z CR', () => {
    const { monsters, problems } = parseMonsterFile({
      fileName: 'Monster Manual.json',
      content: {
        source: 'Monster Manual (2025)',
        tag: 'mm',
        monsters: [
          { name: 'Goblin Warrior', cr: '1/4', xp: 50, type: 'Fey (Goblinoid)', size: 'Small', ac: 15, hp: 10, page: 142, notes: '', extra: true },
          { name: 'Bugbear', cr: '1' },
          { name: 'Rat', cr: '0' },
          { name: 'Shrieker', cr: '0', xp: 0 },
        ],
      },
    })
    expect(problems).toEqual([])
    expect(monsters[0]).toEqual({
      key: 'Monster Manual (2025)/Goblin Warrior',
      name: 'Goblin Warrior',
      cr: '1/4',
      xp: 50,
      source: 'Monster Manual (2025)',
      tag: 'MM',
      type: 'Fey (Goblinoid)',
      size: 'Small',
      ac: 15,
      hp: 10,
      page: 142,
    })
    expect(monsters.map((m) => m.xp)).toEqual([50, 200, 10, 0])
    for (const monster of monsters) expect(MonsterSchema.parse(monster)).toEqual(monster)
  })

  it('bez source použije název souboru, bez tagu značku nemá', () => {
    const { monsters } = parseMonsterFile({ fileName: 'Moje nestvůry.json', content: { monsters: [{ name: 'Slizák', cr: 2 }] } })
    expect(monsters[0]).toMatchObject({ key: 'Moje nestvůry/Slizák', source: 'Moje nestvůry', tag: null, cr: '2', xp: 450 })
  })

  it('nestvůra může přepsat zdroj i značku', () => {
    const { monsters } = parseMonsterFile({
      fileName: 'mix.json',
      content: {
        source: 'Monster Manual (2025)',
        tag: 'MM',
        monsters: [
          { name: 'Strahd', cr: '15', source: 'Ravenloft: The Horrors Within', tag: 'r' },
          { name: 'Host', cr: '1', source: 'Vlastní' },
        ],
      },
    })
    expect(monsters.map((m) => [m.key, m.tag])).toEqual([
      ['Ravenloft: The Horrors Within/Strahd', 'R'],
      ['Vlastní/Host', null],
    ])
  })

  it('vadné položky přeskočí a nahlásí s pořadím, zbytek načte', () => {
    const { monsters, problems } = parseMonsterFile({
      fileName: 'vadny.json',
      content: {
        tag: 'PŘÍLIŠDLOUHÁ',
        monsters: [
          'text',
          { cr: '1' },
          { name: 'Bez CR' },
          { name: 'Špatné CR', cr: '3/4' },
          { name: 'Špatné XP', cr: '1', xp: -5 },
          { name: 'Dobrá', cr: '1/2' },
        ],
      },
    })
    expect(monsters.map((m) => m.name)).toEqual(['Dobrá'])
    expect(monsters[0].tag).toBeNull()
    expect(problems.map((p) => [p.file, p.item])).toEqual([
      ['vadny.json', null],
      ['vadny.json', 1],
      ['vadny.json', 2],
      ['vadny.json', 3],
      ['vadny.json', 4],
      ['vadny.json', 5],
    ])
  })

  it('soubor bez pole monsters je problém', () => {
    expect(parseMonsterFile({ fileName: 'x.json', content: [] }).problems).toHaveLength(1)
    expect(parseMonsterFile({ fileName: 'x.json', content: { monsters: {} } }).problems).toHaveLength(1)
  })
})

describe('katalog nestvůr ze všech souborů', () => {
  it('spojí soubory, duplicitu přeskočí a nahlásí stejnou značku u různých zdrojů', () => {
    const { monsters, problems } = buildMonsterCatalog([
      { fileName: 'MM.json', content: { source: 'Monster Manual', tag: 'MM', monsters: [{ name: 'Ooze', cr: '1/2' }, { name: 'Ooze', cr: '1/2' }] } },
      { fileName: 'Jiny.json', content: { source: 'Mordenkainen', tag: 'MM', monsters: [{ name: 'Ooze', cr: '1' }] } },
      { fileName: 'R.json', content: { source: 'Ravenloft', tag: 'R', monsters: [{ name: 'Vampire', cr: '13' }] } },
    ])
    expect(monsters.map((m) => m.key)).toEqual(['Monster Manual/Ooze', 'Mordenkainen/Ooze', 'Ravenloft/Vampire'])
    expect(problems).toHaveLength(2)
    expect(problems[0]).toMatchObject({ file: 'MM.json' })
    expect(problems[1]).toMatchObject({ file: null, item: null })
    expect(problems[1].message).toContain('MM')
  })
})
