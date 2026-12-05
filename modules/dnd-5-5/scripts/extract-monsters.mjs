// Vytáhne nestvůry ze stat bloků v markdown exportu knihy do JSON pro modul D&D 5.5 (formát v docs/TASK_MODULE_DND.md §5).
//   node modules/dnd-5-5/scripts/extract-monsters.mjs <kniha.md> <source> <tag> <výstup.json>
// Výstup patří do DATA_DIR/modules/dnd-5-5/monsters/ (mimo repo) – obsah knih se necommituje.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'

const [input, source, tag, output] = process.argv.slice(2)
if (!input || !source || !tag || !output) {
  console.error('Použití: node extract-monsters.mjs <kniha.md> <source> <tag> <výstup.json>')
  process.exit(1)
}

const lines = readFileSync(input, 'utf8').split(/\r?\n/)
const monsters = []
const problems = []

const clean = text => text.replace(/\*+/g, '').replace(/\s+/g, ' ').trim()
const number = text => Number(text.replace(/,/g, ''))

for (let i = 0; i < lines.length; i++) {
  const heading = /^>\s*#{2,4}\s+(.+?)\s*$/.exec(lines[i])
  if (!heading) continue
  // Stat blok = souvislý blok řádků začínajících „>“; jméno je jeho první nadpis a hned pod ním „*velikost typ, přesvědčení*“
  const meta = /^>\s*\*(.+)\*\s*$/.exec(lines[i + 1] ?? '')
  if (!meta) continue
  const block = []
  for (let j = i; j < lines.length && lines[j].startsWith('>'); j++) block.push(lines[j])
  const field = name => {
    const line = block.find(l => new RegExp(`^>\\s*-\\s*\\*\\*${name}\\*\\*`).test(l))
    return line ? clean(line.replace(/^>\s*-\s*/, '').replace(new RegExp(`^\\*\\*${name}\\*\\*`), '')) : undefined
  }
  const challenge = field('Challenge')
  if (challenge === undefined) continue

  const name = clean(heading[1])
  const cr = /^(\d+(?:\/\d+)?)/.exec(challenge)?.[1]
  const xpMatch = /XP\s+([\d,]+)/.exec(challenge)
  const lair = /or\s+([\d,]+)\s+in lair/.exec(challenge)
  if (!cr) {
    problems.push(`${name}: přeskočeno, CR „${challenge}“ (řádek ${i + 1})`)
    continue
  }
  const notes = []
  // Kniha u CR 0 vynechává XP jen u neškodných tvorů (ostatní CR 0 mají „XP 10“) → výslovně 0 XP
  if (!xpMatch && cr !== '0') {
    problems.push(`${name}: chybí XP u CR ${cr} (řádek ${i + 1})`)
    continue
  }
  if (!xpMatch) {
    notes.push('XP v knize neuvedeno')
    problems.push(`${name}: CR 0 bez XP v knize → xp 0`)
  }
  const sizeType = clean(meta[1]).split(',')[0].trim()
  const sizeMatch = /^((?:Tiny|Small|Medium|Large|Huge|Gargantuan)(?: or (?:Tiny|Small|Medium|Large|Huge|Gargantuan))?)\s+(.+)$/.exec(sizeType)
  const ac = number(/^(\d+)/.exec(field('Armor Class') ?? '')?.[1] ?? 'NaN')
  const hp = number(/^(\d+)/.exec(field('Hit Points') ?? '')?.[1] ?? 'NaN')

  const monster = { name, cr, xp: xpMatch ? number(xpMatch[1]) : 0 }
  if (sizeMatch) {
    monster.type = sizeMatch[2]
    monster.size = sizeMatch[1]
  } else {
    monster.type = sizeType
  }
  if (Number.isFinite(ac)) monster.ac = ac
  if (Number.isFinite(hp)) monster.hp = hp
  if (lair) notes.push(`V doupěti ${number(lair[1])} XP`)
  if (notes.length > 0) monster.notes = notes.join('; ')

  const duplicate = monsters.find(m => m.name === name)
  if (duplicate) {
    const same = JSON.stringify(duplicate) === JSON.stringify(monster)
    problems.push(`${name}: ${same ? 'stejný stat blok podruhé, vynecháno' : 'jiný stat blok se stejným jménem, vynecháno'} (řádek ${i + 1})`)
    continue
  }
  monsters.push(monster)
}

mkdirSync(path.dirname(output), { recursive: true })
writeFileSync(output, JSON.stringify({ source, tag, monsters }, null, 2) + '\n', 'utf8')
console.log(`${path.basename(output)}: ${monsters.length} nestvůr`)
for (const p of problems) console.log(`  ! ${p}`)
