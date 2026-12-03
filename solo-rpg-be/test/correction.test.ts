import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultGameAiConfig, type GameAi, type GameAiConfig } from '@solo-rpg/shared'
import type { Config } from '../src/config.js'
import { checkCorrection, correctBlocks, correctText, unwrapCorrection } from '../src/ai/correction.js'
import { setAiRequestRecorder, type AiRequestRecord } from '../src/ai/usage.js'

const ORIGINAL = 'Doris se pomalu otočila ke dveřím a zadržela dech. Na chodbě se ozvaly kroky, které se blížily k její komnatě.'
const reply = (content: string, extra: { finishReason?: string | null; refusal?: string | null } = {}) => ({ content, finishReason: extra.finishReason ?? 'stop', refusal: extra.refusal ?? null })

describe('checkCorrection', () => {
  it('opravený text podobné délky projde, i když je zabalený v bloku kódu', () => {
    const corrected = ORIGINAL.replace('zadržela', 'zatajila')
    expect(checkCorrection(ORIGINAL, reply(corrected))).toBeNull()
    expect(checkCorrection(ORIGINAL, reply(`\`\`\`\n${corrected}\n\`\`\``))).toBeNull()
    expect(unwrapCorrection(`\`\`\`markdown\n${corrected}\n\`\`\`\n`)).toBe(corrected)
  })

  it('odmítnutí pozná podle pole refusal, obsahového filtru i typického začátku odpovědi', () => {
    expect(checkCorrection(ORIGINAL, reply('', { refusal: 'Nelze.' }))).toContain('odmítl')
    expect(checkCorrection(ORIGINAL, reply('…', { finishReason: 'content_filter' }))).toContain('filtr')
    expect(checkCorrection(ORIGINAL, reply('I’m sorry, but I can’t help with that request because it involves explicit sexual content.'))).toContain('odmítnutí')
    expect(checkCorrection(ORIGINAL, reply('Omlouvám se, ale s úpravou tohoto textu vám nemohu pomoci, protože obsahuje explicitní obsah.'))).toContain('odmítnutí')
    // Text, který sám začíná omluvou, není odmítnutí
    const apology = 'Omlouvám se, řekla Doris tiše a sklopila oči k zemi, protože věděla, že udělala chybu.'
    expect(checkCorrection(apology, reply(apology))).toBeNull()
  })

  it('zamítne useknutou, prázdnou a výrazně kratší nebo delší odpověď', () => {
    expect(checkCorrection(ORIGINAL, reply(ORIGINAL.slice(0, 60), { finishReason: 'length' }))).toContain('useknutá')
    expect(checkCorrection(ORIGINAL, reply('   '))).toContain('prázdný')
    const long = ORIGINAL.repeat(6)
    expect(checkCorrection(long, reply(long.slice(0, long.length / 2)))).toContain('jinou délku')
    expect(checkCorrection(long, reply(`${long}\n\nProvedené změny:\n${'- oprava skloňování\n'.repeat(20)}`))).toContain('jinou délku')
    // Krátký text: oprava jednoho slova smí délku změnit výrazně
    expect(checkCorrection('Šla domu.', reply('Šla domů.'))).toBeNull()
  })
})

describe('correctText', () => {
  let dir: string
  let records: AiRequestRecord[]
  const makeConfig = (): Config =>
    ({
      ai: {
        maxTokens: 1000,
        debug: false,
        correctionPromptPath: path.join(dir, 'correction-prompt.md'),
        providers: { openrouter: { apiKey: 'or-key' }, mistral: { apiKey: null }, venice: { apiKey: null } },
      },
    }) as unknown as Config
  /** Nastavení AI kampaně se zapnutou korekcí; `corrector` přepíše výchozí „AI s restrikcemi“ (GPT přes OpenRouter) */
  const ai = (overrides: Partial<GameAiConfig> = {}, corrector: Partial<GameAi> = {}): GameAiConfig => {
    const base = defaultGameAiConfig()
    return { ...base, correctionEnabled: true, ais: base.ais.map(a => (a.id === base.usage.correction ? { ...a, ...corrector } : a)), ...overrides }
  }

  /** Odpověď OpenRouteru na chat completion */
  const mockFetch = (body: unknown, status = 200) => vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(body), { status }))
  const completion = (content: string, extra: object = {}) => ({ choices: [{ message: { content, ...extra }, finish_reason: 'stop' }], usage: { prompt_tokens: 50, completion_tokens: 40, cost: 0.0005 } })

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'solo-rpg-corr-'))
    await writeFile(path.join(dir, 'correction-prompt.md'), 'Oprav text.')
    records = []
    setAiRequestRecorder(r => records.push(r))
  })
  afterEach(async () => {
    setAiRequestRecorder(null)
    vi.restoreAllMocks()
    await rm(dir, { recursive: true, force: true })
  })

  it('vypnutá korekce nic nevolá a vrátí původní text', async () => {
    const fetchSpy = mockFetch(completion('x'))
    expect(await correctText(makeConfig(), ai({ correctionEnabled: false }), ORIGINAL)).toEqual({ text: ORIGINAL, corrected: false })
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(records).toEqual([])
  })

  it('pošle text korektorovi se systémovým promptem a vrátí opravený text; do historie jde jako účel correction', async () => {
    const corrected = ORIGINAL.replace('zadržela', 'zatajila')
    const fetchSpy = mockFetch(completion(corrected))
    expect(await correctText(makeConfig(), ai(), ORIGINAL, { game: 'Hra', scene: 'Scéna' })).toEqual({ text: corrected, corrected: true })
    const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body)) as { model: string; messages: { role: string; content: string }[] }
    expect(body.model).toBe('openai/gpt-6.2-sol')
    expect(body.messages).toEqual([{ role: 'system', content: 'Oprav text.' }, { role: 'user', content: ORIGINAL }])
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({ provider: 'openrouter', model: 'openai/gpt-6.2-sol', status: 'ok', responseText: null, meta: { purpose: 'correction', game: 'Hra', scene: 'Scéna' }, usage: { promptTokens: 50, completionTokens: 40, costUsd: 0.0005 } })
  })

  it('odmítnutí korektora: použije se původní text a celá odpověď zůstane v historii jako rejected', async () => {
    const refusal = 'I’m sorry, but I can’t assist with editing this text because it contains explicit sexual content.'
    mockFetch(completion(refusal))
    expect(await correctText(makeConfig(), ai(), ORIGINAL)).toEqual({ text: ORIGINAL, corrected: false })
    expect(records[0]).toMatchObject({ status: 'rejected', responseText: refusal })
    expect(records[0].error).toContain('odmítnutí')
  })

  it('vlastní kontrola (např. jiní mluvčí) odpověď zamítne stejně', async () => {
    const corrected = ORIGINAL.replace('zadržela', 'zatajila')
    mockFetch(completion(corrected))
    const result = await correctText(makeConfig(), ai(), ORIGINAL, { validate: () => 'Korektor změnil mluvčí.' })
    expect(result).toEqual({ text: ORIGINAL, corrected: false })
    expect(records[0]).toMatchObject({ status: 'rejected', error: 'Korektor změnil mluvčí.', responseText: corrected })
  })

  it('chyba providera: původní text a celé tělo chybové odpovědi v historii', async () => {
    mockFetch({ error: { message: 'Provider returned error', metadata: { raw: 'policy violation', provider_name: 'OpenAI' } } }, 403)
    expect(await correctText(makeConfig(), ai(), ORIGINAL)).toEqual({ text: ORIGINAL, corrected: false })
    expect(records[0]).toMatchObject({ status: 'error' })
    expect(records[0].error).toContain('policy violation')
    expect(records[0].responseText).toContain('"policy violation"')
  })

  it('chybějící klíč korektora: nic se neposílá, v historii je důvod', async () => {
    const fetchSpy = mockFetch(completion('x'))
    expect(await correctText(makeConfig(), ai({}, { provider: 'mistral', model: 'mistral-large' }), ORIGINAL)).toEqual({ text: ORIGINAL, corrected: false })
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(records[0]).toMatchObject({ provider: 'mistral', model: 'mistral-large', status: 'error' })
    expect(records[0].error).toContain('MISTRAL_API_KEY')
    expect(records[0].error).toContain('AI s restrikcemi')
  })
})

describe('correctBlocks', () => {
  let dir: string
  const makeConfig = (maxTokens = 1000): Config =>
    ({
      ai: {
        maxTokens,
        debug: false,
        correctionPromptPath: path.join(dir, 'correction-prompt.md'),
        correctionModePromptPaths: {
          language: path.join(dir, 'correction-prompt.md'),
          narrative: path.join(dir, 'correction-narrative-prompt.md'),
          rewrite: path.join(dir, 'correction-rewrite-prompt.md'),
        },
        providers: { openrouter: { apiKey: 'or-key' }, mistral: { apiKey: null }, venice: { apiKey: null } },
      },
    }) as unknown as Config
  /** Ruční korekce nezávisí na zapnutí automatické korekce */
  const ai = (corrector: Partial<GameAi> = {}): GameAiConfig => {
    const base = defaultGameAiConfig()
    return { ...base, correctionEnabled: false, ais: base.ais.map(a => (a.id === base.usage.correction ? { ...a, ...corrector } : a)) }
  }
  const completion = (content: string) => ({ choices: [{ message: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 50, completion_tokens: 40 } })
  /** Korektor, který v každém požadavku nahradí slova podle mapy (nebo vrátí `override`) */
  const mockCorrector = (fix: (text: string) => string) =>
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { messages: { role: string; content: string }[] }
      return new Response(JSON.stringify(completion(fix(body.messages[body.messages.length - 1].content))), { status: 200 })
    })

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'solo-rpg-corr-'))
    await writeFile(path.join(dir, 'correction-prompt.md'), 'Oprav text.')
    setAiRequestRecorder(() => {})
  })
  afterEach(async () => {
    setAiRequestRecorder(null)
    vi.restoreAllMocks()
    await rm(dir, { recursive: true, force: true })
  })

  it('pošle bloky v jedné dávce s mluvčími a vrátí opravené; nezměněné bloky zůstanou přesně původní', async () => {
    const fetchSpy = mockCorrector(text => text.replace('domu', 'domů').replace('pivo', 'meč'))
    const blocks = [
      { text: 'Šla domu.', label: 'Klára' },
      { text: '  Vytasil pivo a zaútočil.\n\nPak utekl.  ' },
      { text: '---' },
      { text: 'Všechno je v pořádku.', label: 'Vypravěč' },
    ]
    const result = await correctBlocks(makeConfig(), ai(), blocks)
    expect(result).toEqual({ blocks: ['Šla domů.', 'Vytasil meč a zaútočil.\n\nPak utekl.', '---', 'Všechno je v pořádku.'], failed: 0, errors: [] })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body)) as { messages: { content: string }[] }
    expect(body.messages[1].content).toBe('**Klára**: Šla domu.\n\nVytasil pivo a zaútočil.\n\nPak utekl.\n\n**Vypravěč**: Všechno je v pořádku.')
  })

  it('když korektor sloučí odstavce, zkusí bloky jednotlivě', async () => {
    const fetchSpy = mockCorrector(text => text.replace(/\n\n/g, ' ').replace('domu', 'domů'))
    const result = await correctBlocks(makeConfig(), ai(), [{ text: 'Šla domu.' }, { text: 'Byla unavená.' }])
    expect(result).toEqual({ blocks: ['Šla domů.', 'Byla unavená.'], failed: 0, errors: [] })
    expect(fetchSpy).toHaveBeenCalledTimes(3)
  })

  it('dlouhý text rozdělí do více dávek; selhání dávky nechá původní text a nahlásí ho', async () => {
    const paragraph = 'Doris se pomalu otočila ke dveřím a zadržela dech. '.repeat(10).trim()
    let call = 0
    const fetchSpy = mockCorrector(text => (++call === 1 ? 'Omlouvám se, ale s tímto textem vám nemohu pomoci.' : text.replace(/Doris/g, 'Dorys')))
    const blocks = Array.from({ length: 6 }, () => ({ text: paragraph }))
    const result = await correctBlocks(makeConfig(), ai(), blocks)
    expect(fetchSpy.mock.calls.length).toBeGreaterThan(1)
    expect(result.failed).toBeGreaterThan(0)
    expect(result.errors[0]).toContain('odmítnutí')
    expect(result.blocks.filter(b => b === paragraph)).toHaveLength(result.failed)
    expect(result.blocks.filter(b => b.startsWith('Dorys'))).toHaveLength(6 - result.failed)
  })

  it('bez klíče korektora vyhodí chybu a nic neposílá', async () => {
    const fetchSpy = mockCorrector(text => text)
    await expect(correctBlocks(makeConfig(), ai({ provider: 'mistral', model: 'mistral-large' }), [{ text: 'Text.' }])).rejects.toThrow('MISTRAL_API_KEY')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('druh korekce určuje prompt korektora; prázdný prompt vyhodí chybu a nic neposílá', async () => {
    await writeFile(path.join(dir, 'correction-narrative-prompt.md'), 'Oprav i děj.')
    await writeFile(path.join(dir, 'correction-rewrite-prompt.md'), '  \n')
    const fetchSpy = mockCorrector(text => text.replace('domu', 'domů'))
    expect((await correctBlocks(makeConfig(), ai(), [{ text: 'Šla domu.' }], { mode: 'narrative' })).blocks).toEqual(['Šla domů.'])
    const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body)) as { messages: { role: string; content: string }[] }
    expect(body.messages).toEqual([{ role: 'system', content: 'Oprav i děj.' }, { role: 'user', content: 'Šla domu.' }])
    await expect(correctBlocks(makeConfig(), ai(), [{ text: 'Šla domu.' }], { mode: 'rewrite' })).rejects.toThrow('prázdný')
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('narativní korekce ve více dávkách pošle celou scénu jako kontext; jazyková ne', async () => {
    await writeFile(path.join(dir, 'correction-narrative-prompt.md'), 'Oprav i děj.')
    const paragraph = 'Doris se pomalu otočila ke dveřím a zadržela dech. '.repeat(10).trim()
    const blocks = Array.from({ length: 6 }, (_, i) => ({ text: `${i}. ${paragraph}` }))
    const fetchSpy = mockCorrector(text => text)
    await correctBlocks(makeConfig(), ai(), blocks, { mode: 'narrative' })
    expect(fetchSpy.mock.calls.length).toBeGreaterThan(1)
    for (const call of fetchSpy.mock.calls) {
      const { messages } = JSON.parse(String(call[1]?.body)) as { messages: { role: string; content: string }[] }
      expect(messages.map(m => m.role)).toEqual(['system', 'user', 'assistant', 'user'])
      expect(messages[1].content).toContain('0. Doris')
      expect(messages[1].content).toContain('5. Doris')
    }
    fetchSpy.mockClear()
    await correctBlocks(makeConfig(), ai(), blocks)
    for (const call of fetchSpy.mock.calls) {
      expect((JSON.parse(String(call[1]?.body)) as { messages: unknown[] }).messages).toHaveLength(2)
    }
  })
})
