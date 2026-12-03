import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultGameAiConfig, type GameAiConfig } from '@solo-rpg/shared'
import type { Config } from '../src/config.js'
import { correctRewrite, rewriteMaxTokens, splitByMarkers, splitBySpeakers } from '../src/ai/correctionRewrite.js'
import { setAiRequestRecorder, type AiRequestRecord } from '../src/ai/usage.js'

type Body = { messages: { role: string; content: string }[]; max_tokens: number; reasoning?: { effort: string } }

describe('splitByMarkers / splitBySpeakers', () => {
  it('rozdělí odpověď podle značek a zamítne chybějící nebo přeházené značky', () => {
    expect(splitByMarkers('A\n\nB\n\n⟦ZACHOVAT 1⟧\n\nC', 2)).toEqual(['A\n\nB', 'C'])
    expect(splitByMarkers('A B C', 2)).toContain('značky')
    expect(splitByMarkers('A\n⟦ZACHOVAT 2⟧\nB\n⟦ZACHOVAT 1⟧\nC', 3)).toContain('značky')
    expect(splitByMarkers('⟦ZACHOVAT 1⟧\n\nC', 2)).toContain('prázdný')
  })

  it('rozdělí repliky podle mluvčích; odstavce v replice smí měnit, mluvčí ne', () => {
    const text = '**Doris**: Šla domů.\n\nA pak spala.\n\n**Vypravěč**: Noc byla tichá.'
    expect(splitBySpeakers(text, ['Doris', 'Vypravěč'])).toEqual(['Šla domů.\n\nA pak spala.', 'Noc byla tichá.'])
    expect(splitBySpeakers(text, ['Vypravěč', 'Doris'])).toContain('mluvčí')
    expect(splitBySpeakers('**Doris**: A.\n\n**Karel**: B.\n\n**Vypravěč**: C.', ['Doris', 'Vypravěč'])).toContain('jiného mluvčího')
  })

  it('limit odpovědi roste s délkou textu, ale neklesne pod nastavení', () => {
    expect(rewriteMaxTokens(100, 10000)).toBe(10000)
    expect(rewriteMaxTokens(15000, 10000)).toBe(13600)
  })
})

describe('correctRewrite', () => {
  let dir: string
  let records: AiRequestRecord[]
  const makeConfig = (reasoning: string | null = null): Config =>
    ({
      ai: {
        maxTokens: 10000,
        debug: false,
        correctionRewriteReasoningEffort: reasoning,
        correctionModePromptPaths: {
          language: path.join(dir, 'language.md'),
          narrative: path.join(dir, 'narrative.md'),
          rewrite: path.join(dir, 'rewrite.md'),
        },
        providers: { openrouter: { apiKey: 'or-key' }, mistral: { apiKey: null }, venice: { apiKey: null } },
      },
    }) as unknown as Config
  const ai = (): GameAiConfig => ({ ...defaultGameAiConfig(), correctionEnabled: false })
  const completion = (content: string) => ({ choices: [{ message: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 50, completion_tokens: 40, cost: 0.01 } })
  const ok = (content: string) => new Response(JSON.stringify(completion(content)), { status: 200 })
  /** Korektor upravující poslední zprávu požadavku */
  const mockCorrector = (fix: (text: string, body: Body) => string | Response) =>
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Body
      const out = fix(body.messages[body.messages.length - 1].content, body)
      return typeof out === 'string' ? ok(out) : out
    })
  const bodyOf = (spy: ReturnType<typeof mockCorrector>, call = 0) => JSON.parse(String(spy.mock.calls[call][1]?.body)) as Body
  const noSleep = vi.fn(async () => {})

  /** Scéna podobná testovacímu příběhu: 113 odstavců, ~15 000 znaků, s obrázkem uprostřed */
  const story = () =>
    Array.from({ length: 113 }, (_, i) => ({
      text: `Odstavec ${i}: Doris se pomalu otočila ke dveřím, zadržela dech a poslouchala kroky na chodbě, které se blížily.`,
      segment: i < 60 ? 0 : 1,
    }))

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'solo-rpg-rewrite-'))
    await writeFile(path.join(dir, 'rewrite.md'), 'Literárně uprav text.')
    records = []
    noSleep.mockClear()
    setAiRequestRecorder(r => records.push(r))
  })
  afterEach(async () => {
    setAiRequestRecorder(null)
    vi.restoreAllMocks()
    await rm(dir, { recursive: true, force: true })
  })

  it('celý příběh jde jedním požadavkem; sloučené odstavce nevadí a vrátí se jako úseky', async () => {
    // Korektor sloučí všechny odstavce každého úseku do jednoho
    const spy = mockCorrector(text => text.split(/\n\n(?=⟦)|(?<=⟧)\n\n/).map(part => (part.startsWith('⟦') ? part : part.replace(/\n\n/g, ' '))).join('\n\n'))
    const blocks = story()
    const result = await correctRewrite(makeConfig(), ai(), blocks, { sleep: noSleep })
    expect(spy).toHaveBeenCalledTimes(1)
    const body = bodyOf(spy)
    expect(body.messages).toHaveLength(2)
    expect(body.messages[0].content).toContain('⟦ZACHOVAT n⟧')
    expect(body.max_tokens).toBe(rewriteMaxTokens(body.messages[1].content.length, 10000))
    expect(body.reasoning).toBeUndefined()
    expect(result.failed).toBe(0)
    expect(result.blocks).toEqual(blocks.map(b => b.text))
    expect(result.groups).toHaveLength(2)
    expect(result.groups![0]).toMatchObject({ from: 0, to: 59 })
    expect(result.groups![1]).toMatchObject({ from: 60, to: 112 })
    expect(result.groups![0].text.split('\n\n')).toHaveLength(1)
  })

  it('jediný úsek jde bez značek; nezměněný text nevrátí žádnou skupinu; reasoning jen když je nastavený', async () => {
    const spy = mockCorrector(text => text)
    const blocks = [{ text: 'Šla domů.', segment: 0 }, { text: 'Spala.', segment: 0 }]
    const result = await correctRewrite(makeConfig('low'), ai(), blocks, { sleep: noSleep })
    expect(bodyOf(spy).messages[0].content).toBe('Literárně uprav text.')
    expect(bodyOf(spy).reasoning).toEqual({ effort: 'low' })
    expect(result).toEqual({ blocks: ['Šla domů.', 'Spala.'], groups: [], failed: 0, errors: [] })
  })

  it('rozbité značky = úsek zůstane původní, bez dalších požadavků po odstavcích', async () => {
    const spy = mockCorrector(text => text.replace(/⟦ZACHOVAT \d+⟧/g, ''))
    const result = await correctRewrite(makeConfig(), ai(), story(), { sleep: noSleep })
    expect(spy).toHaveBeenCalledTimes(1)
    expect(result.failed).toBe(113)
    expect(result.groups).toEqual([])
    expect(result.errors[0]).toContain('značky')
    expect(records[0].status).toBe('rejected')
  })

  it('repliky hry: smí měnit odstavce uvnitř repliky, vrací je v blocks', async () => {
    mockCorrector(text => text.replace('Šla domu.', 'Šla domů.\n\nZa ní se zavřely dveře.'))
    const blocks = [{ text: 'Šla domu.', label: 'Doris' }, { text: '…', label: 'Doris' }, { text: 'Noc byla tichá.', label: 'Vypravěč' }]
    const result = await correctRewrite(makeConfig(), ai(), blocks, { sleep: noSleep })
    expect(result).toEqual({ blocks: ['Šla domů.\n\nZa ní se zavřely dveře.', '…', 'Noc byla tichá.'], failed: 0, errors: [] })
  })

  it('HTTP 429 zopakuje podle Retry-After, pak uspěje', async () => {
    let call = 0
    const spy = mockCorrector(text =>
      ++call === 1 ? new Response(JSON.stringify({ error: { message: 'Rate limited' } }), { status: 429, headers: { 'Retry-After': '7' } }) : text.replace('Šla', 'Kráčela'),
    )
    const result = await correctRewrite(makeConfig(), ai(), [{ text: 'Šla domů.', segment: 0 }], { sleep: noSleep })
    expect(spy).toHaveBeenCalledTimes(2)
    expect(noSleep).toHaveBeenCalledWith(7000)
    expect(result.groups).toEqual([{ from: 0, to: 0, text: 'Kráčela domů.' }])
  })

  it('HTTP 402 revizi zastaví: žádné opakování, zbytek scény selže s jasnou zprávou', async () => {
    const spy = mockCorrector(() => new Response(JSON.stringify({ error: { message: 'in_flight_budget_exhausted' } }), { status: 402 }))
    // Dvě dávky (scéna přes limit jednoho požadavku)
    const long = 'Doris se pomalu otočila ke dveřím a zadržela dech. '.repeat(300)
    const blocks = [{ text: long, segment: 0 }, { text: long, segment: 1 }, { text: long, segment: 2 }]
    const result = await correctRewrite(makeConfig(), ai(), blocks, { sleep: noSleep })
    expect(spy).toHaveBeenCalledTimes(1)
    expect(noSleep).not.toHaveBeenCalled()
    expect(result.failed).toBe(3)
    expect(result.errors[0]).toContain('HTTP 402')
  })

  it('dlouhá scéna jde po dávkách postupně, s celou scénou jako kontextem', async () => {
    const spy = mockCorrector(text => text)
    const long = 'Doris se pomalu otočila ke dveřím a zadržela dech. '.repeat(300)
    await correctRewrite(makeConfig(), ai(), [{ text: long, segment: 0 }, { text: long, segment: 1 }, { text: long, segment: 2 }], { sleep: noSleep })
    expect(spy).toHaveBeenCalledTimes(3)
    expect(bodyOf(spy).messages).toHaveLength(4)
  })
})
