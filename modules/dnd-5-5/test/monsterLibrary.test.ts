import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { MonsterLibrary } from '../server/monsters.js'

let dataDir: string
let folder: string
let library: MonsterLibrary

beforeAll(async () => {
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'solo-rpg-dnd-monsters-'))
  folder = path.join(dataDir, 'monsters')
  library = new MonsterLibrary(dataDir)
})

afterAll(async () => {
  await fs.rm(dataDir, { recursive: true, force: true })
})

const write = (name: string, content: unknown) =>
  fs.writeFile(path.join(folder, name), typeof content === 'string' ? content : JSON.stringify(content), 'utf8')

describe('knihovna nestvůr na serveru', () => {
  it('při prvním použití založí složku s README.txt a vrátí prázdný katalog s cestou', async () => {
    const response = await library.load()
    expect(response).toEqual({ folder, files: [], monsters: [], problems: [] })
    expect(await fs.readFile(path.join(folder, 'README.txt'), 'utf8')).toContain('"monsters"')
  })

  it('README.txt, který hráč upravil, nepřepíše', async () => {
    await fs.writeFile(path.join(folder, 'README.txt'), 'moje poznámky', 'utf8')
    await library.load(true)
    expect(await fs.readFile(path.join(folder, 'README.txt'), 'utf8')).toBe('moje poznámky')
  })

  it('načte všechny soubory *.json; vadný soubor i položku nahlásí a zbytek načte', async () => {
    await write('Monster Manual.json', { source: 'Monster Manual (2025)', tag: 'MM', monsters: [{ name: 'Goblin Warrior', cr: '1/4' }, { name: 'Bez CR' }] })
    await write('Ravenloft.json', '\uFEFF' + JSON.stringify({ tag: 'R', monsters: [{ name: 'Vampire Spawn', cr: '5' }] }))
    await write('Rozbitý.json', '{ "monsters": [')
    await write('poznamka.txt', 'ignoruj')

    const response = await library.load()
    expect(response.files).toEqual(['Monster Manual.json', 'Ravenloft.json', 'Rozbitý.json'])
    expect(response.monsters.map(m => `${m.tag}:${m.name}:${m.xp}`).sort()).toEqual(['MM:Goblin Warrior:50', 'R:Vampire Spawn:1800'])
    expect(response.problems).toEqual(expect.arrayContaining([
      expect.objectContaining({ file: 'Monster Manual.json', item: 2 }),
      expect.objectContaining({ file: 'Rozbitý.json', item: null, message: expect.stringContaining('neplatný JSON') }),
    ]))
  })

  it('bez změny souborů vrací cache; po změně souboru načte znovu', async () => {
    const first = await library.load()
    expect(await library.load()).toBe(first)

    await write('Monster Manual.json', { source: 'Monster Manual (2025)', tag: 'MM', monsters: [{ name: 'Bugbear Warrior', cr: '1' }, { name: 'Goblin Boss', cr: '1', xp: 200 }] })
    const future = new Date(Date.now() + 5000)
    await fs.utimes(path.join(folder, 'Monster Manual.json'), future, future)
    const second = await library.load()
    expect(second).not.toBe(first)
    expect(second.monsters.filter(m => m.tag === 'MM').map(m => m.name).sort()).toEqual(['Bugbear Warrior', 'Goblin Boss'])

    expect(await library.load(true)).not.toBe(second)
  })
})
