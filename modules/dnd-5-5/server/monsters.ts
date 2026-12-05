import fs from 'node:fs/promises'
import path from 'node:path'
import { buildMonsterCatalog, MAX_TAG_LENGTH, type MonsterFileInput, type MonsterProblem, type MonstersResponse } from '../shared/index.js'

const README = `Soubory s nestvůrami pro modul D&D 5.5
======================================

Modul načte VŠECHNY soubory *.json v této složce. Jeden soubor = jeden zdroj (kniha).
Po změně souborů stačí v panelu Encounter kliknout na „Načíst znovu“.

Formát:
{
  "source": "Monster Manual (2025)",
  "tag": "MM",
  "monsters": [
    { "name": "Goblin Warrior", "cr": "1/4", "xp": 50, "type": "Fey (Goblinoid)", "size": "Small",
      "ac": 15, "hp": 10, "page": 142, "notes": "" }
  ]
}

- source: plný název zdroje; chybí-li, použije se název souboru.
- tag: krátká značka zdroje (1–${MAX_TAG_LENGTH} znaků, zobrazuje se velkými písmeny); chybí-li, zobrazí se plný název.
- Nestvůra může zdroj přepsat vlastním "source" + "tag" (soubor míchající víc zdrojů).
- Povinné: name, cr ("0", "1/8", "1/4", "1/2", "1" … "30").
- xp je volitelné – chybí-li, dopočítá se z CR (CR 0 = 10 XP; nestvůra za 0 XP musí mít "xp": 0).
- Ostatní pole jsou volitelná a jen pro zobrazení; neznámá pole se ignorují.
- Vadná položka se přeskočí a nahlásí, zbytek souboru se načte.
`

interface Cache {
  signature: string
  response: MonstersResponse
}

/** Nestvůry ze souborů ve složce modulu (docs/TASK_MODULE_DND.md §5); cache podle času změny a velikosti souborů */
export class MonsterLibrary {
  readonly folder: string
  private cache: Cache | null = null

  constructor(dataDir: string) {
    this.folder = path.join(dataDir, 'monsters')
  }

  private async prepareFolder(): Promise<void> {
    await fs.mkdir(this.folder, { recursive: true })
    await fs.writeFile(path.join(this.folder, 'README.txt'), README, { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error
    })
  }

  async load(force = false): Promise<MonstersResponse> {
    await this.prepareFolder()
    const names = (await fs.readdir(this.folder, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.json'))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b))

    const stats = await Promise.all(
      names.map(async (name) => {
        const stat = await fs.stat(path.join(this.folder, name)).catch(() => null)
        return `${name}:${stat?.mtimeMs ?? 0}:${stat?.size ?? 0}`
      }),
    )
    const signature = stats.join('|')
    if (!force && this.cache?.signature === signature) return this.cache.response

    const inputs: MonsterFileInput[] = []
    const readProblems: MonsterProblem[] = []
    for (const fileName of names) {
      try {
        const raw = await fs.readFile(path.join(this.folder, fileName), 'utf8')
        inputs.push({ fileName, content: JSON.parse(raw.replace(/^\uFEFF/, '')) as unknown })
      } catch (error) {
        const reason = error instanceof SyntaxError ? `neplatný JSON (${error.message})` : 'soubor nejde přečíst'
        readProblems.push({ file: fileName, item: null, message: `Soubor se nenačetl: ${reason}.` })
      }
    }
    const catalog = buildMonsterCatalog(inputs)
    const response: MonstersResponse = {
      folder: this.folder,
      files: names,
      monsters: catalog.monsters,
      problems: [...readProblems, ...catalog.problems],
    }
    this.cache = { signature, response }
    return response
  }
}
