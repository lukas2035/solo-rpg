import { describe, expect, it } from 'vitest'
import { DEFAULT_CAMPAIGN_PREFERENCES, DEFAULT_PROSE_BACKGROUND, PROSE_FONT_LIGHT } from '@solo-rpg/shared'
import type { Faction, GameDetail, LoreEntry, Quest, SceneMeta, StoryEntry, StoryLocation, StoryThread } from '@solo-rpg/shared'
// Výjimka §3.4 pravidlo 6: prompt skládá jádro, modul do něj jen přispívá
import { buildSceneReplyPrompt, type SceneReplyPromptInput } from '../../../solo-rpg-be/src/ai/sceneAi.js'
import { createNarratorPipeline, type NarratorContributor } from '../../../solo-rpg-be/src/narrative/narratorPipeline.js'
import { MODULE_ID, type CampaignPulse, type DirectorEvent, type NarrativeBrief } from '../shared/index.js'
import { directorContribution } from '../server/narratorHooks.js'

/**
 * Zlaté testy promptu AI vypravěče: přesný text zpráv pro AI nad pevnou kampaní. Hlídají, že přestavba (moduly,
 * hooky) prompt nezmění ani o bajt. Změna snapshotu = změna toho, co dostává AI – musí být záměrná.
 */

const NOW = Date.parse('2026-10-08T12:00:00Z')
const DAY = 86_400_000

const character = (id: string, name: string, notes = '') => ({ id, name, firstName: name.split(' ')[0], lastName: name.split(' ')[1] ?? '', nickname: name.split(' ')[0], image: null, link: null, sceneAddedAt: null, notes })
const scene = (p: Partial<SceneMeta> & { id: string; title: string; order: number }): SceneMeta => ({
  description: '', image: null, characters: [], location: null, narrator: 'Vypravěč', ai: true, aiCharacters: [], aiPrompt: '', aiMode: 'basic', rulesInAi: false, aiReview: 'panel', darkBackground: false, adult: false, mode: 'play', proseBackground: DEFAULT_PROSE_BACKGROUND, proseFont: PROSE_FONT_LIGHT, prosePrompts: [], summary: '', summaryStale: false, entryCount: 0, contextScenes: [], notes: [], createdAt: NOW - 3 * DAY, updatedAt: NOW - 3 * DAY, ...p,
})
const thread = (p: Partial<StoryThread> & { id: string; title: string }): StoryThread => ({
  type: 'threat', status: 'active', horizon: 'short-term', certainty: 'confirmed', revealCondition: '', clock: null,
  characters: [], scene: null, factions: [], locations: [], description: '', createdAt: NOW - 30 * DAY, updatedAt: NOW - 30 * DAY, ...p,
})
const quest = (p: Partial<Quest> & { id: string; title: string }): Quest => ({
  type: 'main', status: 'active', objectives: [], questGiver: null, parentQuest: null, rewards: [], characters: [], threads: [], factions: [], locations: [],
  description: '', outcome: '', notes: '', createdAt: NOW - 30 * DAY, updatedAt: NOW - 30 * DAY, ...p,
})
const faction = (p: Partial<Faction> & { id: string; title: string }): Faction => ({
  type: 'political', status: 'active', stance: 'neutral', leader: null, parentFaction: null, goals: [], characters: [], locations: [], relations: [],
  emblem: null, description: '', secrets: '', createdAt: NOW - 30 * DAY, updatedAt: NOW - 30 * DAY, ...p,
})
const location = (p: Partial<StoryLocation> & { id: string; title: string }): StoryLocation => ({
  type: 'city', status: 'visited', parentLocation: null, image: null, description: '', secrets: '', createdAt: NOW - 30 * DAY, updatedAt: NOW - 30 * DAY, ...p,
})
const lore = (p: Partial<LoreEntry> & { id: string; title: string }): LoreEntry => ({
  type: 'history', truth: 'confirmed', knowledge: 'known', characters: [], locations: [], factions: [], quests: [], threads: [], content: '', secrets: '',
  createdAt: NOW - 30 * DAY, updatedAt: NOW - 30 * DAY, ...p,
})
const entry = (id: string, characterName: string | null, text: string, extra: Partial<StoryEntry> = {}): StoryEntry => ({
  id, characterName, narratorName: characterName === null ? 'Vypravěč' : undefined, text, timestamp: NOW + Number(id), ...extra,
})

/** Kampaň: Klára (hráč) a Julia (AI) v noční Praze; Marek mimo scénu. Scéna „Noc“ je aktuální. */
function campaign(aiMode: SceneMeta['aiMode']): GameDetail {
  return {
    meta: { name: 'Zlatá kampaň', createdAt: NOW - 40 * DAY, updatedAt: NOW },
    setup: {
      characters: [
        character('chr_klara', 'Klára Nováková', 'Novinářka, pátrá po zmizelém bratrovi.'),
        character('chr_julia', 'Julia Kreuzová', 'Členka cechu, tají svou minulost.\nMluví úsečně.'),
        character('chr_marek', 'Marek Horák', 'Starý přítel Kláry.'),
      ],
      narrators: [{ id: 'nar_1', name: 'Vypravěč', description: '', aiPrompt: 'Piš temně a stručně, v přítomném čase.', image: null }],
      backgroundImage: null, rules: 'Hází se 2k6.', rulesSystem: 'dnd5e', pulseOverride: { tension: null, phase: null }, narratorName: 'Storyteller', proseFonts: [], preferences: DEFAULT_CAMPAIGN_PREFERENCES, modules: {},
    },
    scenes: [
      scene({ id: 'scn_1', title: 'Úvod', order: 1, summary: 'Klára přijela do Prahy a ubytovala se v penzionu.', characters: ['Klára Nováková'] }),
      scene({ id: 'scn_2', title: 'Kavárna', order: 2, summary: 'Klára se v kavárně setkala s Julií, která o bratrovi něco ví.', characters: ['Klára Nováková', 'Julia Kreuzová'] }),
      scene({
        id: 'scn_3', title: 'Noc', order: 3, aiMode, characters: ['Klára Nováková', 'Julia Kreuzová'], aiCharacters: ['Julia Kreuzová'], location: 'Praha',
        description: 'Půlnoc na Karlově mostě. Mlha, plynové lampy.', aiPrompt: 'Julia ví víc, než říká.', createdAt: NOW - DAY, updatedAt: NOW - DAY,
      }),
      scene({ id: 'scn_4', title: 'Později', order: 4, summary: 'Budoucnost – nesmí být v kontextu.' }),
    ],
    threads: [
      thread({ id: 'thr_zrada', title: 'Zrada v cechu', characters: ['Julia Kreuzová'], factions: ['Cech'], status: 'escalated', certainty: 'unresolved', revealCondition: 'až Klára najde dopis', clock: { current: 3, max: 4 }, description: 'Někdo z cechu donáší.' }),
      thread({ id: 'thr_bratr', title: 'Zmizelý bratr', characters: ['Klára Nováková'], type: 'mystery', horizon: 'long-term', description: 'Tomáš zmizel před měsícem.' }),
      thread({ id: 'thr_cizi', title: 'Nesouvisející nit', characters: ['Marek Horák'] }),
    ],
    quests: [quest({ id: 'qst_dopis', title: 'Najít dopis', characters: ['Klára Nováková'], description: 'Dopis od bratra.', objectives: [{ id: 'o1', title: 'Prohledat kavárnu', status: 'completed', optional: false }, { id: 'o2', title: 'Zeptat se Julie', status: 'active', optional: false }] })],
    factions: [faction({ id: 'fac_cech', title: 'Cech', characters: ['Julia Kreuzová'], locations: ['Praha'], description: 'Tajný spolek alchymistů.', secrets: 'Cech vede upír.' })],
    locations: [location({ id: 'loc_praha', title: 'Praha', description: 'Hlavní město, noční mlhy.' }), location({ id: 'loc_brno', title: 'Brno' })],
    lore: [lore({ id: 'lor_cech', title: 'Historie cechu', factions: ['Cech'], content: 'Cech založil Rudolf II.' })],
    notes: [],
  }
}

const ENTRIES: StoryEntry[] = [
  entry('1', null, 'Mlha se válí po kamenech mostu. Julia stojí u sochy a čeká.'),
  entry('2', 'Klára Nováková', 'Proč jsi mě sem vytáhla o půlnoci?'),
  entry('3', null, 'Ať Julia zmíní dopis.', { kind: 'prompt', narratorName: null }),
  entry('4', 'Julia Kreuzová', 'Protože tady nás nikdo neuslyší.\n\nA protože vím, kde je ten dopis.', { markdown: true, ai: true }),
]

const PULSE: CampaignPulse = {
  tension: 5, phase: 'rising', consequenceDebt: 0, beatsSinceTwist: 2, openThreads: 3, escalatedThreads: 1, openQuests: 1,
  overridden: { tension: false, phase: false }, signals: ['eskalovaná nit (+2)', 'hodiny 75 % (+1)'],
}

const EVENT: DirectorEvent = {
  id: 'evt_1', sceneId: 'scn_3', eventType: 'obstacle', obstacleKind: 'social', stakes: 'high',
  focus: { characters: ['Julia Kreuzová'], thread: 'Zrada v cechu', quest: null, faction: 'Cech', location: 'Praha' },
  status: 'active',
  beats: [{ briefId: 'brf_a', suggestionId: 'sug_a', beatKind: 'escalation', rollPhase: 'before', difficulty: 3, outcome: null, twist: false, createdAt: NOW - 1000 }],
  createdAt: NOW - 1000, resolvedAt: null,
}

const BRIEF: NarrativeBrief = {
  id: 'brf_b', sceneId: 'scn_3', seed: 42, mode: 'event', eventType: 'obstacle', obstacleKind: 'social', beatKind: 'consequence',
  difficulty: 3, difficultyLabel: 'DC 15 (střední)', rollPhase: 'after', stakes: 'high', twist: true,
  focus: EVENT.focus, outcome: 'partial', notes: 'ať Julia prozradí jméno donašeče jen napůl', eventId: 'evt_1', pulse: PULSE, createdAt: NOW,
}

interface Case {
  detail: GameDetail
  brief?: NarrativeBrief | null
  event?: DirectorEvent | null
}

/**
 * Čitelná podoba výstupu pro snapshot: zprávy pro AI + seznam položek kontextu. Režie přispívá do promptu stejnou
 * cestou jako za běhu – přes pipeline vypravěče (hook `beforeGenerate`).
 */
async function render({ detail, brief = null, event = null }: Case): Promise<string> {
  const scene = detail.scenes[2]
  const budget = { contextTokens: 12000, transcriptTokens: 8000 }
  const rejectedReasons = ['Julia by nikdy nekřičela.', 'Most není prázdný – jsou tam strážní.']
  const userPrompt = 'Ať Julia zmíní **Rudolfa**.'
  const director: NarratorContributor = { id: MODULE_ID, hooks: { beforeGenerate: async () => directorContribution({ detail, scene, active: true, contextSceneIds: [], brief, event, budget, now: NOW }) } }
  const additions = await createNarratorPipeline(async () => [director]).beforeGenerate({ game: detail.meta.name, detail, scene, entries: ENTRIES, userPrompt, rejectedReasons, budget })
  const input: SceneReplyPromptInput = {
    detail,
    scene,
    narrator: detail.setup.narrators[0],
    entries: ENTRIES,
    defaultPrompt: 'VÝCHOZÍ PROMPT VYPRAVĚČE\n\nPiš česky.',
    rulesPrompt: '## Kostky a pravidla\nHází se 2k6.',
    rejectedReasons,
    additions,
    userPrompt,
    budget,
  }
  const { messages } = buildSceneReplyPrompt(input)
  const body = messages.map(m => `═════ ${m.role.toUpperCase()} ═════\n${m.content}`).join('\n\n')
  return `${body}\n\n═════ KONTEXT (included) ═════\n${additions.included.map(i => `- ${i}`).join('\n') || '(nic)'}\n`
}

describe('zlaté testy promptu vypravěče (modul experimental-narrator)', () => {
  it('modul vypnutý ve scéně do promptu nepřispívá', () => {
    const detail = campaign('basic')
    expect(directorContribution({ detail, scene: detail.scenes[2], active: false, contextSceneIds: [], brief: BRIEF, event: EVENT, budget: { contextTokens: 12000 }, now: NOW })).toBeNull()
  })

  it('(b) modul zapnutý ve scéně, bez briefu', async () => {
    await expect(await render({ detail: campaign('advanced') })).toMatchFileSnapshot('./__snapshots__/narratorPrompt/b-advanced.md')
  })

  it('(c) modul zapnutý ve scéně, s briefem a probíhající událostí', async () => {
    await expect(await render({ detail: campaign('advanced'), brief: BRIEF, event: EVENT })).toMatchFileSnapshot('./__snapshots__/narratorPrompt/c-advanced-brief.md')
  })
})
