import { sessionDurationSeconds, type Character, type GameSession, type ProseDoc, type SceneMeta, type StoryEntry } from '@solo-rpg/shared'
import { sceneBodyMarkdown, toPlainMarkdown } from './exportGame'

export function formatSessionDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600)
  const m = Math.round((seconds % 3600) / 60)
  return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`
}

export const formatSessionFun = (fun: number) => fun.toLocaleString('cs-CZ', { maximumFractionDigits: 1 })

export const formatSessionDate = (ms: number) =>
  new Date(ms).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' })

/** Plný obsah scén připojených k sezením – přikládá se do exportu jako podklad pro rozbor hodnocení */
export interface SessionScenesAppendix {
  /** Všechny scény hry (kvůli číslování podle pořadí v kampani) */
  allScenes: SceneMeta[]
  characters: Character[]
  /** Jednotný název vypravěče kampaně */
  narratorName: string
  entriesByScene: Record<string, StoryEntry[]>
  proseByScene: Record<string, ProseDoc | null>
}

/** Názvy scén připojených k sezením (bez duplicit, v pořadí výskytu) */
export function sessionSceneTitles(sessions: readonly GameSession[]): string[] {
  return [...new Set(sessions.flatMap(s => s.scenes))]
}

/**
 * Markdown export vybraných herních sezení (schránka / soubor). Obsahuje souhrn a u každého sezení
 * začátek, konec, dobu (vč. naměřené, pokud byla ručně upravena), hodnocení, připojené scény a popis.
 * S `appendix` se na konec přidá plný text připojených scén i s vysvětlením pro AI, proč tam jsou.
 */
export function buildSessionsMarkdown(gameName: string, sessions: GameSession[], totalCount: number, appendix?: SessionScenesAppendix): string {
  const sorted = [...sessions].sort((a, b) => b.startedAt - a.startedAt)
  const total = sorted.reduce((sum, s) => sum + sessionDurationSeconds(s), 0)
  const avg = sorted.length ? sorted.reduce((sum, s) => sum + s.fun, 0) / sorted.length : 0
  const isSelection = sorted.length < totalCount
  const orderedScenes = appendix ? [...appendix.allScenes].sort((a, b) => a.order - b.order) : []
  const linkedTitles = new Set(sessionSceneTitles(sorted))
  const attached = orderedScenes.filter(s => linkedTitles.has(s.title))

  const out: string[] = [`# Herní sezení – ${gameName}`, '']
  out.push(
    isSelection
      ? `Výběr ${sorted.length} z ${totalCount} sezení · ${formatSessionDuration(total)} · průměrná zábavnost ${formatSessionFun(Math.round(avg * 10) / 10)}/10`
      : `Celkem: ${sorted.length} sezení · ${formatSessionDuration(total)} · průměrná zábavnost ${formatSessionFun(Math.round(avg * 10) / 10)}/10`
  )
  out.push('')
  if (attached.length) {
    out.push(
      'Záznamy sólové RPG hry: hráč po každém herním sezení zapsal, jak dlouho hrál, jak moc ho to bavilo (0–10) a co bavilo či nebavilo. ' +
        'Na konci souboru jsou navíc přiloženy plné texty scén, kterých se sezení týkala – viz sekce „Připojené scény – podklad pro rozbor sezení“, ' +
        'kde je vysvětleno, k čemu slouží.',
      ''
    )
  }

  for (const s of sorted) {
    const duration = sessionDurationSeconds(s)
    out.push(`## ${formatSessionDate(s.startedAt)} · ${formatSessionDuration(duration)} · ${formatSessionFun(s.fun)}/10${s.adult ? ' · 🔞' : ''}`)
    out.push(`- Začátek: ${formatSessionDate(s.startedAt)}`)
    out.push(`- Uloženo: ${formatSessionDate(s.endedAt)}`)
    if (s.customDurationSeconds !== undefined) {
      out.push(`- Doba: ${formatSessionDuration(duration)} (vlastní nastavená doba)`)
      out.push(`- Naměřeno stopkami: ${formatSessionDuration(s.durationSeconds)}`)
    } else {
      out.push(`- Doba: ${formatSessionDuration(duration)}`)
    }
    out.push(`- Zábavnost: ${formatSessionFun(s.fun)}/10`)
    if (s.adult) out.push('- Obsah pro dospělé: ano 🔞')
    if (s.scenes.length) out.push(`- Scény: ${s.scenes.map(t => sceneLabel(t, orderedScenes)).join(', ')}`)
    const description = s.description.trim()
    if (description) out.push('', description)
    out.push('')
  }

  if (appendix && attached.length) {
    out.push('# Připojené scény – podklad pro rozbor sezení', '')
    out.push(
      'Tato část není součástí hodnocení – obsahuje plný text scén, které hráč připojil k sezením výše (u každého sezení je v odrážce ' +
        '„Scény“ uvedeno, kterých scén se týkalo). Scény jsou přiloženy proto, aby AI mohla porovnat hráčův popis a hodnocení zábavnosti ' +
        's tím, co se ve scénách skutečně dělo, a rozpoznala konkrétní důvody, proč hráč sezení popsal a ohodnotil právě takto ' +
        '(co ho bavilo a co ne – tempo, napětí, opakování, chování vypravěče či AI, postavy, rozhodnutí, atmosféra…).',
      '',
      '**Úkol pro AI:** na základě sezení a těchto scén hráči konkrétně poraď, co příště dělat lépe – ve vedení a stavbě scén, ' +
        'v pokynech pro AI vypravěče, ve vlastním hraní i v nastavení hry. Odkazuj se na konkrétní místa ve scénách a odděl, ' +
        'co fungovalo (a stojí za zopakování), od toho, co zábavu kazilo.',
      ''
    )
    for (const scene of attached) {
      const usedIn = sorted.filter(s => s.scenes.includes(scene.title)).map(s => `${formatSessionDate(s.startedAt)} (${formatSessionFun(s.fun)}/10)`)
      out.push(`## Scéna ${orderedScenes.indexOf(scene) + 1}: ${toPlainMarkdown(scene.title)}${scene.adult ? ' · 🔞' : ''}`, '')
      out.push(`- **Připojeno k sezením:** ${usedIn.join(', ')}`, '')
      out.push(
        sceneBodyMarkdown(scene, { entries: appendix.entriesByScene[scene.id], prose: appendix.proseByScene[scene.id] }, appendix.characters, appendix.narratorName),
        ''
      )
    }
  }

  return out.join('\n').replace(/\n+$/, '\n')
}

/** Název scény do exportu; známá scéna dostane číslo podle pořadí v kampani */
function sceneLabel(title: string, orderedScenes: readonly SceneMeta[]): string {
  const index = orderedScenes.findIndex(s => s.title === title)
  return index >= 0 ? `Scéna ${index + 1}: ${toPlainMarkdown(title)}` : toPlainMarkdown(title)
}

export function sessionsExportFileName(gameName: string, selection = false): string {
  const safe = gameName.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'hra'
  return `${safe}-sezeni${selection ? '-vyber' : ''}.md`
}
