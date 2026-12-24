/**
 * Převod odpovědi AI na text a varianty (docs/TASK_MODULE_GAMEBOOK.md §8.3) – tolerantní, protože modely formát
 * různě obměňují. Zaplacený text se neztrácí: chybějící varianty nejsou chyba, jen prázdný text.
 */
import { AiError, type ChatResult } from '@solo-rpg/module-sdk/server'
import { CHOICE_TEXT_MAX_LENGTH, MAX_CHOICES, type ChoiceCount, type Difficulty, type ParsedChoice, type TurnOutput } from '../shared/index.js'

const ENDING_MAX_LENGTH = 300
const DEFAULT_ENDING = 'Scéna dospěla ke konci.'

const SEPARATOR = /^[ \t]*[=*#_\- \t]*VARIANTY[=*#_:\- \t]*$/im
/** Celý řádek jen z oddělovačů, nebo značka bloku kódu */
const NOISE = /^(?:[\s=*_#\-–—]*|```.*)$/
const BULLET = /^(?:[-*•–—]|\d{1,2}[.):]|[A-Za-z][.):])\s+/
const ENDING = /^KONEC(?:\s+SC[ÉE]NY)?\s*(?:[:–—-]\s*(.*))?$/iu
const NO_ENDING = /^(?:ne|n[ií]c|žádn[ýáé]|zadn[yae]|nen[ií]|-+|–|—)?[.!]?$/iu

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** Pořadí rozhoduje: „středně těžká“ je střední, „velmi těžká“ skoro nemožná */
const DIFFICULTY_WORDS: [Difficulty, RegExp][] = [
  ['none', /\b(?:bez\s+(?:rizika|hodu)|zadn[ea]\s+(?:riziko|obtiznost)|none)\b/],
  ['extreme', /\b(?:nemozn\w*|extrem\w*|velmi\s+(?:tezk|obtizn)\w*)\b/],
  ['medium', /\b(?:stredn\w*|medium)\b/],
  ['hard', /\b(?:tezk\w*|obtizn\w*|hard)\b/],
  ['easy', /\b(?:snadn\w*|lehk\w*|easy)\b/],
]

function difficultyOf(tag: string): Difficulty | null {
  const text = plain(tag)
  return DIFFICULTY_WORDS.find(([, pattern]) => pattern.test(text))?.[0] ?? null
}

/** Celý text je jen označení obtížnosti („těžká“, „střední, 40 %“) – mimo hranaté závorky nestačí, že takové slovo obsahuje */
const LABEL = /^(?:(?:obtiznost|riziko)\s*:?\s*)?(?:(?:skoro|temer|velmi|stredne|hodne)\s+)?(?:bez\s+(?:rizika|hodu)|nemozn\w*|extrem\w*|stredn\w*|tezk\w*|obtizn[aeyi]|snadn\w*|lehk\w*)$/
const isDifficultyLabel = (text: string) => LABEL.test(plain(text).replace(/[\d%.,~\s]+/g, ' ').trim())

const PERCENT = String.raw`\d{1,3}\s*(?:%|procent\p{L}*)`
function withoutPercents(text: string): string {
  return text
    .replace(new RegExp(String.raw`\s*[([][^()[\]]*${PERCENT}[^()[\]]*[)\]]`, 'giu'), '')
    .replace(new RegExp(String.raw`(?:\s*[–—,:-])?\s*(?:šance\s+(?:na\s+úspěch\s+)?)?${PERCENT}(?:\s+(?:šance(?:\s+na\s+úspěch)?|na\s+úspěch))?`, 'giu'), '')
}

interface Line {
  text: string
  difficulty: Difficulty | null
  /** Odrážka nebo označení obtížnosti – řádek je určitě varianta */
  marked: boolean
}

/** Řádek → varianta: bez tučného písma, odrážky, označení obtížnosti a procent */
function choiceLine(raw: string): Line {
  let text = raw.replace(/\*\*|__|`/g, '').trim()
  let marked = false
  for (let i = 0; i < 3 && BULLET.test(text); i++) {
    text = text.replace(BULLET, '').trim()
    marked = true
  }
  let difficulty: Difficulty | null = null
  const lead = text.match(/^([[(])([^\])]+)[\])]\s*[:–—-]?\s*(.*)$/u)
  if (lead && (lead[1] === '[' || isDifficultyLabel(lead[2]))) {
    difficulty = difficultyOf(lead[2])
    text = lead[3]
    marked = true
  }
  if (!difficulty) {
    const tail = text.match(/^(.*\S)\s*[[(]([^\])]+)[\])]\s*[.!]?$/u)
    const head = text.match(/^([^:–—]{3,30}?)\s*(?::|\s[–—-])\s+(.+)$/u)
    if (tail && isDifficultyLabel(tail[2])) {
      difficulty = difficultyOf(tail[2])
      text = tail[1]
      marked = true
    } else if (head && isDifficultyLabel(head[1])) {
      difficulty = difficultyOf(head[1])
      text = head[2]
      marked = true
    }
  }
  text = withoutPercents(text).replace(/^[*_]+|[*_]+$/g, '').replace(/\s+/g, ' ').replace(/\s+([.,!?])/g, '$1').trim()
  return { text, difficulty, marked }
}

/** null = řádek není konec scény; `ending: null` = AI napsala, že konec není */
function endingLine(raw: string): { ending: string | null } | null {
  const line = raw.replace(/\*\*|__|`/g, '').replace(/^[\s#=>-]+/, '').replace(/[\s=]+$/, '')
  const match = line.match(ENDING)
  if (!match) return null
  if (match[1] === undefined) return { ending: DEFAULT_ENDING }
  const reason = withoutPercents(match[1]).trim()
  return { ending: NO_ENDING.test(reason) ? null : reason.slice(0, ENDING_MAX_LENGTH) }
}

function parseChoices(section: string): { choices: ParsedChoice[]; ending: string | null } {
  let ending: string | null = null
  const lines: { line: Line; indented: boolean }[] = []
  for (const raw of section.split('\n')) {
    if (NOISE.test(raw)) continue
    const end = endingLine(raw)
    if (end) {
      ending = end.ending ?? ending
      continue
    }
    lines.push({ line: choiceLine(raw), indented: /^\s{2,}/.test(raw) })
  }
  const anyMarked = lines.some(l => l.line.marked)
  const found: ParsedChoice[] = []
  for (const { line, indented } of lines) {
    if (line.marked || !anyMarked) {
      if (/[\p{L}\p{N}]/u.test(line.text)) found.push({ text: line.text, difficulty: line.difficulty ?? 'none' })
    } else if (indented && found.length) {
      // Zalomený řádek varianty; ostatní řádky bez odrážky jsou řeči kolem („Co uděláš?“)
      found[found.length - 1].text += ` ${line.text}`
    }
  }
  const seen = new Set<string>()
  const choices = found
    .map(c => ({ ...c, text: c.text.slice(0, CHOICE_TEXT_MAX_LENGTH).trim() }))
    .filter(c => {
      const key = plain(c.text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  return { choices, ending }
}

/** Bez oddělovače (nebo s koncem scény před ním): varianty s označenou obtížností a `KONEC:` na konci textu */
function splitTail(text: string): { story: string; tail: string } {
  const lines = text.split('\n')
  let cut = lines.length
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]
    if (NOISE.test(line)) continue
    const isEnding = /^[\s*_#=-]*KONEC(?:\s+SC[ÉE]NY)?[\s*_]*:/u.test(line)
    const isChoice = /^\s*(?:\*\*)?(?:(?:[-*•]|\d{1,2}[.)]|[A-Za-z][.)])\s+)?(?:\*\*)?\[/.test(line) && choiceLine(line).difficulty !== null
    if (!isEnding && !isChoice) break
    cut = i
  }
  return { story: lines.slice(0, cut).join('\n'), tail: lines.slice(cut).join('\n') }
}

/** Text příběhu bez obalu, který do prózy nepatří (blok kódu, oddělovací čáry na krajích, nadpis `=== TEXT ===`) */
function cleanStory(text: string): string {
  const lines = text.replace(/\r/g, '').split('\n')
  const isEdge = (line: string) => NOISE.test(line) || /^\s*={2,}.*={2,}\s*$/.test(line)
  while (lines.length && isEdge(lines[0])) lines.shift()
  while (lines.length && isEdge(lines[lines.length - 1])) lines.pop()
  return lines.join('\n').trim()
}

export function parseReply(result: Pick<ChatResult, 'content' | 'finishReason' | 'refusal'>, options: { task: 'turn' | 'choices'; choiceCount: ChoiceCount }): TurnOutput {
  const raw = result.content.replace(/\r/g, '')
  const separator = SEPARATOR.exec(raw)
  const before = separator ? raw.slice(0, separator.index) : raw
  const after = separator ? raw.slice(separator.index + separator[0].length) : ''
  const { story, tail } = splitTail(before)

  // Generátor variant smí oddělovač vynechat – pak je celá odpověď seznam
  const section = options.task === 'choices' && !separator ? raw : `${tail}\n${after}`
  const { choices: all, ending } = parseChoices(section)
  // Odpověď useknutá limitem: poslední varianta je nejspíš nedopsaná
  const complete = result.finishReason === 'length' && !ending && all.length > 1 ? all.slice(0, -1) : all
  const choices = complete.slice(0, options.choiceCount === 'auto' ? MAX_CHOICES : options.choiceCount)

  if (options.task === 'choices') {
    if (!choices.length) throw new AiError(502, 'AI nevrátila žádnou variantu.')
    return { text: '', choices, ending }
  }
  const text = cleanStory(story)
  if (!text) throw new AiError(502, result.refusal ? 'AI odmítla pokračování napsat.' : 'AI nevrátila žádný text příběhu.')
  return { text, choices, ending }
}
