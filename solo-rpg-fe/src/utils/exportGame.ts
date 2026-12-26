import type { Character, GameSettings, Narrator, Note, ProseDoc, SceneMeta, StoryEntry, StoryLocation } from '@solo-rpg/shared'
import { campaignNarratorName, locationPath, proseDocToMarkdown, sceneParticipants } from '@solo-rpg/shared'

/**
 * Export celé hry do jednoho čistě textového Markdown souboru – kontext pro externí AI chat (ChatGPT, Gemini…)
 * nebo pro čtení. Bez obrázků a odkazů na soubory; wikilinky se převádějí na prostý text.
 */

export interface GameExportData {
  gameName: string
  /** `narratorName` = jednotný název vypravěče kampaně – pod ním jde vypravěč do celého exportu */
  settings: Pick<GameSettings, 'rules'> & Partial<Pick<GameSettings, 'narratorName'>>
  /**
   * Sekce o kostkách a pravidlech z BE (`GET /api/games/:game/rules-prompt` – stejný text jako dostává AI).
   * Když chybí (BE nedostupné), použije se zkrácená záložní formulace přímo z kódu.
   */
  rulesPrompt?: string
  characters: Character[]
  /** Jediný vypravěč kampaně */
  narrator: Narrator
  scenes: SceneMeta[]
  /**
   * Id scén, které se mají exportovat. Když chybí, exportují se všechny. Při výběru se do souboru uvede,
   * že jde o výběr scén důležitých pro kontext, a vynechané scény se vyjmenují jen názvem.
   */
  selectedSceneIds?: string[]
  /** Záznamy jednotlivých scén podle id scény (surová podoba z API – mluvčí podle jména) */
  entriesByScene: Record<string, StoryEntry[]>
  /** Dokumenty scén v režimu prózy podle id scény (null = scéna zatím nemá text); hrané scény tu nejsou */
  proseByScene?: Record<string, ProseDoc | null>
  locations: StoryLocation[]
  /**
   * Poznámkové listy k přiložení: připnuté k exportovaným scénám; když některá exportovaná scéna nemá
   * připnutý žádný list, přikládají se všechny listy hry. `doc` = null → list zatím nemá obsah.
   */
  notes?: { note: Note; doc: ProseDoc | null; extra?: boolean }[]
  /** Některá exportovaná scéna nemá připnuté listy → přiloženy všechny (uvede se v textu) */
  notesIncludeAll?: boolean
}

/**
 * Výchozí výběr poznámkových listů pro export: listy připnuté k exportovaným scénám; když některá
 * exportovaná scéna nemá připnutý žádný list, přikládají se všechny listy hry (`includeAll`).
 */
export function defaultExportNotes<N extends Pick<Note, 'title'>>(
  exportedScenes: readonly Pick<SceneMeta, 'notes'>[],
  notes: readonly N[]
): { notes: N[]; includeAll: boolean } {
  const includeAll = exportedScenes.some(s => s.notes.length === 0)
  const pinnedTitles = new Set(exportedScenes.flatMap(s => s.notes))
  return { notes: notes.filter(n => includeAll || pinnedTitles.has(n.title)), includeAll }
}

/** Odstraní obrázky (`![alt](url)`, `![[soubor]]`, `<img>`) a wikilinky převede na text (`[[Cíl|alias]]` → alias) */
export function toPlainMarkdown(text: string): string {
  return text
    .replace(/!\[\[[^\]]*\]\]/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/<img\b[^>]*>/gi, '')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const list = (items: readonly string[]) => items.map(toPlainMarkdown).filter(Boolean).join(', ')

/** Řádek `- **Popisek:** hodnota`; prázdné hodnoty se vynechají */
function field(label: string, value: string | null | undefined): string | null {
  const v = value?.trim()
  return v ? `- **${label}:** ${toPlainMarkdown(v)}` : null
}

function fields(...rows: (string | null)[]): string {
  return rows.filter((r): r is string => r !== null).join('\n')
}

/** Delší markdown blok pod nadpisem; prázdný = nic */
function block(label: string | null, text: string): string {
  const body = toPlainMarkdown(text)
  if (!body) return ''
  return label ? `**${label}**\n\n${body}` : body
}

function section(parts: (string | null | undefined)[]): string {
  return parts.filter((p): p is string => Boolean(p && p.trim())).join('\n\n')
}

/** Text scény v režimu prózy jako čistý markdown – bez obrázků (export je jen textový) */
export function proseToPlainMarkdown(doc: ProseDoc | null | undefined): string {
  return doc ? toPlainMarkdown(proseDocToMarkdown(doc, () => null)) : ''
}

function entryLine(entry: StoryEntry, characters: readonly Character[], narratorName: string): string {
  // Prompty pro AI ani změny pozadí nejsou součást příběhu
  if (entry.kind) return ''
  // Vypravěč vystupuje vždy pod názvem vypravěče kampaně, ať text psal kterýkoli konkrétní vypravěč
  const speaker = entry.characterName
    ? (characters.find(c => c.name === entry.characterName)?.nickname ?? entry.characterName)
    : narratorName
  const text = toPlainMarkdown(entry.text)
  // Víceřádkový markdown začíná na novém řádku pod jménem mluvčího
  return `**${toPlainMarkdown(speaker)}:**${entry.markdown || text.includes('\n') ? '\n' : ' '}${text}`
}

/**
 * Obsah scény pro export: místo a postavy, popis, shrnutí a přepis replik (hraná scéna) nebo text (próza).
 * `entries` / `prose` = načtený obsah scény (u prózy se `entries` nepoužívá a naopak).
 */
export function sceneBodyMarkdown(
  scene: SceneMeta,
  content: { entries?: readonly StoryEntry[]; prose?: ProseDoc | null },
  characters: readonly Character[],
  narratorName: string
): string {
  const body = scene.mode === 'prose'
    ? (() => {
        const prose = proseToPlainMarkdown(content.prose)
        return prose ? `**Text**\n\n${prose}` : '_Scéna zatím nemá žádný text._'
      })()
    : (() => {
        const entries = content.entries ?? []
        const lines = entries.map(e => entryLine(e, characters, narratorName)).filter(Boolean)
        return lines.length ? `**Přepis**\n\n${lines.join('\n\n')}` : '_Scéna zatím nemá žádné záznamy._'
      })()
  const participants = sceneParticipants(scene).map(n => (scene.remoteCharacters.includes(n) ? `${n} (na dálku)` : n))
  return section([
    fields(field('Místo', scene.location), field('Postavy ve scéně', list(participants))),
    block(null, scene.description),
    block('Shrnutí scény', scene.summary),
    body,
  ])
}

export function buildGameMarkdown(data: GameExportData): string {
  const { gameName, settings, rulesPrompt, characters, narrator, scenes, selectedSceneIds, entriesByScene, proseByScene = {}, locations, notes = [], notesIncludeAll = false } = data
  const out: string[] = []
  const narratorName = campaignNarratorName(settings.narratorName)
  const h = (level: number, title: string) => out.push(`${'#'.repeat(level)} ${toPlainMarkdown(title)}`)

  const ordered = [...scenes].sort((a, b) => a.order - b.order)
  const selected = selectedSceneIds ? new Set(selectedSceneIds) : null
  // Výběr = jen část scén; soubor to musí říct, aby AI nečekala úplný příběh
  const isSelection = selected !== null && ordered.some(s => !selected.has(s.id))
  const exportedScenes = selected ? ordered.filter(s => selected.has(s.id)) : ordered
  const omittedScenes = selected ? ordered.filter(s => !selected.has(s.id)) : []

  h(1, gameName)
  out.push(
    isSelection
      ? 'Textový export sólové RPG hry (postavy, místa) s **výběrem scén**: obsahuje jen scény, ' +
          'které hráč označil jako důležité pro vytvoření kontextu k aktuálnímu řešenému tématu. Ostatní scény kampaně jsou ' +
          'v závěru vyjmenovány pouze názvem a jejich obsah v tomto souboru není. ' +
          'Slouží jako kontext o hře – obsahuje i tajemství a skutečnou pravdu kampaně, které postavy nemusí znát.'
      : 'Kompletní textový export sólové RPG hry (postavy, místa a přepis všech scén). ' +
          'Slouží jako kontext o hře – obsahuje i tajemství a skutečnou pravdu kampaně, které postavy nemusí znát.'
  )

  // ---------- kostky a pravidla (vždy, i bez konkrétního systému) ----------
  if (rulesPrompt?.trim()) {
    // Jeden zdroj pravdy: text z BE (rules-prompt.md + pravidla hry) – má vlastní nadpisy druhé úrovně
    out.push(toPlainMarkdown(rulesPrompt))
  } else {
    h(2, 'Kostky a pravidla')
    out.push(
      'Hráč při hře hází kostkami jako **orákulem** (oracle rolls): nechává náhodu rozhodnout o vývoji děje, zvratech a odpovědích ' +
        'na otázky, výsledek hodu zapíše přímo do textu (např. „d20: 17“, „procenta: 23 %“) a sám ho interpretuje. ' +
        'Hody a jejich výsledky v přepisu jsou fakta fikce, která už nastala. ' +
        (settings.rules.trim()
          ? 'Pod příběhem navíc běží tento pravidlový systém – hody a mechaniky v textu vykládej podle něj:'
          : 'Pod příběhem neběží žádný konkrétní pravidlový systém – hody ber jen jako orákulum.')
    )
    if (settings.rules.trim()) out.push(toPlainMarkdown(settings.rules))
  }

  // ---------- vypravěč ----------
  h(2, 'Vypravěč')
  out.push(
    `Vypravěč kampaně se jmenuje **${toPlainMarkdown(narratorName)}** – pod tímto jménem vystupuje v přepisu všech scén.`
  )
  if (narrator.description.trim()) out.push(toPlainMarkdown(narrator.description))

  // ---------- postavy ----------
  h(2, 'Postavy')
  if (!characters.length) out.push('_Žádné postavy._')
  for (const c of characters) {
    h(3, c.name === c.nickname ? c.name : `${c.name} („${c.nickname}“)`)
    out.push(toPlainMarkdown(c.notes) || '_Bez poznámek._')
  }

  // ---------- místa ----------
  if (locations.length) {
    h(2, 'Místa')
    const sorted = [...locations].sort((a, b) => locationPath(a, locations).length - locationPath(b, locations).length || a.title.localeCompare(b.title, 'cs'))
    for (const l of sorted) {
      h(3, l.title)
      const path = locationPath(l, locations)
      out.push(
        section([
          fields(field('Zařazení', path.length > 1 ? path.map(p => p.title).join(' › ') : null)),
          block(null, l.state),
        ])
      )
    }
  }

  // ---------- scény ----------
  h(2, isSelection ? 'Příběh – vybrané scény' : 'Příběh – scény')
  if (isSelection) {
    out.push(
      `Níže je ${exportedScenes.length} z ${ordered.length} scén kampaně – výběr scén považovaných za důležité pro kontext. ` +
        'Číslování scén odpovídá pořadí v celé kampani, takže mezery v číslech znamenají vynechané scény.'
    )
  }
  if (!exportedScenes.length) out.push('_Žádné scény._')
  exportedScenes.forEach(s => {
    // Číslo podle pořadí v celé kampani, aby seděl odkaz i při výběru
    h(3, `Scéna ${ordered.indexOf(s) + 1}: ${s.title}`)
    out.push(sceneBodyMarkdown(s, { entries: entriesByScene[s.id], prose: proseByScene[s.id] }, characters, narratorName))
  })

  if (omittedScenes.length) {
    h(2, 'Scény vynechané z tohoto exportu')
    out.push('Tyto scény kampaň obsahuje, ale do výběru pro kontext nebyly zahrnuty (uveden jen název a případné shrnutí):')
    out.push(
      omittedScenes
        .map(s => {
          const summary = toPlainMarkdown(s.summary)
          return `- Scéna ${ordered.indexOf(s) + 1}: ${toPlainMarkdown(s.title)}${summary ? ` – ${summary}` : ''}`
        })
        .join('\n')
    )
  }

  // ---------- průběžné poznámky ----------
  if (notes.length) {
    h(2, 'Průběžné poznámky')
    out.push(
      'Následují průběžné poznámky, které se využívaly v průběhu hraní těchto scén. ' +
        (notesIncludeAll
          ? 'Protože některé z exportovaných scén nemají přiřazený konkrétní poznámkový list, jsou přiloženy všechny poznámkové listy kampaně.'
          : 'Jsou to poznámkové listy připnuté k exportovaným scénám.') +
        (notes.some(n => n.extra) ? ' Hráč k nim navíc ručně přiložil další poznámkové listy, které považuje za užitečné pro kontext.' : '')
    )
    const sortedNotes = [...notes].sort((a, b) => a.note.title.localeCompare(b.note.title, 'cs'))
    for (const { note, doc, extra } of sortedNotes) {
      h(3, `Poznámky: ${note.title}`)
      const usedIn = exportedScenes.filter(s => s.notes.includes(note.title))
      out.push(
        section([
          usedIn.length ? field('Připnuto ke scénám', usedIn.map(s => `Scéna ${ordered.indexOf(s) + 1}: ${s.title}`).join(', ')) : null,
          extra ? '- **Přiloženo ručně hráčem** (list není připnutý k exportovaným scénám)' : null,
          proseToPlainMarkdown(doc) || '_List zatím nemá žádný obsah._',
        ])
      )
    }
  }

  return out.join('\n\n').trim() + '\n'
}

/** Bezpečný název souboru z názvu hry; při výběru scén s příponou `-vyber-scen` */
export function exportFileName(gameName: string, selection = false): string {
  const safe = gameName.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'hra'
  return `${safe}${selection ? '-vyber-scen' : ''}.md`
}

/** Stáhne text jako soubor přes dočasný odkaz (bez serveru) */
export function downloadTextFile(filename: string, text: string, mime = 'text/markdown'): void {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
