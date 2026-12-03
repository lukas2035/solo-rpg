import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultGameAiConfig, previousSceneWithSummary, type SceneMeta } from '@solo-rpg/shared'
import type { Config } from '../src/config.js'
import type { StorageProvider } from '../src/vault/StorageProvider.js'
import { cleanImagePrompt, generateImagePrompt } from '../src/ai/imagePrompt.js'
import { setAiRequestRecorder, type AiRequestRecord } from '../src/ai/usage.js'

type Body = { model: string; messages: { role: string; content: string }[] }

const scene = (order: number, summary: string): SceneMeta =>
  ({ id: `s${order}`, order, title: `Scéna ${order}`, summary, adult: false }) as unknown as SceneMeta

describe('previousSceneWithSummary', () => {
  it('vrátí nejbližší předchozí scénu se shrnutím, prázdné přeskočí', () => {
    const scenes = [scene(1, 'První.'), scene(2, 'Druhá.'), scene(3, '  '), scene(4, '')]
    expect(previousSceneWithSummary(scenes, scenes[3])?.id).toBe('s2')
    expect(previousSceneWithSummary(scenes, scenes[1])?.id).toBe('s1')
    expect(previousSceneWithSummary(scenes, scenes[0])).toBeNull()
  })
})

describe('cleanImagePrompt', () => {
  it('odstraní blok kódu a uvozovky kolem promptu', () => {
    expect(cleanImagePrompt('```\nA knight in rain\n```')).toBe('A knight in rain')
    expect(cleanImagePrompt('"A knight in rain --ar 16:9"')).toBe('A knight in rain --ar 16:9')
    expect(cleanImagePrompt('  A knight  ')).toBe('A knight')
  })
})

describe('generateImagePrompt', () => {
  let dir: string
  let records: AiRequestRecord[]
  const scenes = [scene(1, 'Klára v rudém plášti utekla z hořící vesnice.'), scene(2, ''), scene(3, '')]
  const storage = {
    getGame: async () => ({ scenes }),
    getGameAi: async () => defaultGameAiConfig(),
  } as unknown as StorageProvider
  const config = (): Config =>
    ({
      ai: {
        maxTokens: 2000,
        debug: false,
        imagePromptPath: path.join(dir, 'image-prompt.md'),
        providers: { openrouter: { apiKey: 'or-key' }, mistral: { apiKey: null }, venice: { apiKey: null } },
      },
    }) as unknown as Config
  const mockAi = (content: string) =>
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200 }),
    )

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'solo-rpg-image-'))
    await writeFile(path.join(dir, 'image-prompt.md'), 'Napiš prompt pro Midjourney.')
    records = []
    setAiRequestRecorder(r => records.push(r))
  })
  afterEach(async () => {
    setAiRequestRecorder(null)
    vi.restoreAllMocks()
    await rm(dir, { recursive: true, force: true })
  })

  it('pošle zadání a shrnutí nejbližší předchozí scény se shrnutím modelu AI pro prompty obrázků', async () => {
    const spy = mockAi('```\nA woman in a red cloak fleeing a burning village at night\n```')
    const res = await generateImagePrompt(storage, config(), 'Hra', 's3', { request: 'Klára v lese', includeCurrentSummary: true, includePreviousSummary: true })
    expect(res.prompt).toBe('A woman in a red cloak fleeing a burning village at night')
    const body = JSON.parse(String(spy.mock.calls[0][1]?.body)) as Body
    expect(body.model).toBe('openai/gpt-6-luna')
    expect(body.messages[0].content).toBe('Napiš prompt pro Midjourney.')
    const user = body.messages[1].content
    expect(user).toContain('## Zadání obrázku\nKlára v lese')
    expect(user).toContain('## Shrnutí předchozí scény „Scéna 1“\nKlára v rudém plášti')
    // Aktuální scéna shrnutí nemá → sekce chybí
    expect(user).not.toContain('aktuální scény')
    expect(records[0].meta).toMatchObject({ purpose: 'image-prompt', game: 'Hra', scene: 'Scéna 3' })
  })

  it('bez zaškrtnutých shrnutí pošle jen zadání; prázdná odpověď je chyba', async () => {
    const spy = mockAi('```\n\n```')
    await expect(
      generateImagePrompt(storage, config(), 'Hra', 's3', { request: 'Hrad', includeCurrentSummary: false, includePreviousSummary: false }),
    ).rejects.toThrow('prázdný')
    const body = JSON.parse(String(spy.mock.calls[0][1]?.body)) as Body
    expect(body.messages[1].content).toBe('## Zadání obrázku\nHrad')
  })
})
