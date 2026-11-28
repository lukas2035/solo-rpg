import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Config } from '../src/config.js'
import { parseModelList } from '../src/ai/models.js'
import { AI_SETTINGS_FILE, AiSettingsStore } from '../src/ai/settings.js'

/** Config jako po `loadConfig()` s AI_PROVIDER=mistral a klíčem jen pro Mistral */
const makeConfig = (): Config =>
  ({
    ai: {
      provider: 'mistral',
      apiKey: 'mistral-key',
      model: 'mistral-env',
      correction: { enabled: false, provider: 'openrouter', model: 'openai/gpt-6.2-sol' },
      providers: {
        openrouter: { apiKey: null, model: 'or-env', defaultModel: 'or-env' },
        mistral: { apiKey: 'mistral-key', model: 'mistral-env', defaultModel: 'mistral-env' },
        venice: { apiKey: null, model: 'venice-env', defaultModel: 'venice-env' },
      },
    },
  }) as unknown as Config

describe('AiSettingsStore', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(path.join(os.tmpdir(), 'solo-rpg-ai-')) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  const saved = async () => JSON.parse(await readFile(path.join(dir, AI_SETTINGS_FILE), 'utf8')) as unknown

  it('bez souboru platí .env; klíče se neprozrazují, jen zda jsou vyplněné', async () => {
    const config = makeConfig()
    const settings = (await AiSettingsStore.load(config, dir)).get()
    expect(settings.activeProvider).toBe('mistral')
    expect(settings.providers.map(p => [p.id, p.model, p.hasApiKey])).toEqual([['openrouter', 'or-env', false], ['mistral', 'mistral-env', true], ['venice', 'venice-env', false]])
    expect(JSON.stringify(settings)).not.toContain('mistral-key')
  })

  it('změna modelu a providera se propíše do config.ai, uloží se a přežije nové načtení', async () => {
    const config = makeConfig()
    const store = await AiSettingsStore.load(config, dir)
    await store.update({ models: { mistral: ' mistral-nový ' } })
    expect(config.ai).toMatchObject({ provider: 'mistral', model: 'mistral-nový', apiKey: 'mistral-key' })

    await store.update({ activeProvider: 'openrouter', models: { openrouter: 'x/y' } })
    expect(config.ai).toMatchObject({ provider: 'openrouter', model: 'x/y', apiKey: null })
    expect(await saved()).toEqual({ activeProvider: 'openrouter', models: { mistral: 'mistral-nový', openrouter: 'x/y' } })

    const reloaded = makeConfig()
    await AiSettingsStore.load(reloaded, dir)
    expect(reloaded.ai).toMatchObject({ provider: 'openrouter', model: 'x/y' })
    expect(reloaded.ai.providers.mistral.model).toBe('mistral-nový')
  })

  it('prázdný nebo výchozí model a provider z .env se neukládají – dál platí .env', async () => {
    const config = makeConfig()
    const store = await AiSettingsStore.load(config, dir)
    await store.update({ activeProvider: 'openrouter', models: { mistral: 'jiný', openrouter: 'x/y' } })
    await store.update({ activeProvider: 'mistral', models: { mistral: '', openrouter: 'or-env' } })
    expect(config.ai).toMatchObject({ provider: 'mistral', model: 'mistral-env' })
    expect(config.ai.providers.openrouter.model).toBe('or-env')
    expect(await saved()).toEqual({})
  })

  it('korekce: výchozí vypnutá s GPT přes OpenRouter; zapnutí a změna modelu se uloží, prázdný model vrátí výchozí', async () => {
    const config = makeConfig()
    const store = await AiSettingsStore.load(config, dir)
    expect(store.get().correction).toEqual({ enabled: false, provider: 'openrouter', model: 'openai/gpt-6.2-sol' })
    expect(config.ai.correction).toEqual({ enabled: false, provider: 'openrouter', model: 'openai/gpt-6.2-sol' })

    await store.update({ correction: { enabled: true } })
    expect(config.ai.correction).toEqual({ enabled: true, provider: 'openrouter', model: 'openai/gpt-6.2-sol' })
    expect(await saved()).toEqual({ correction: { enabled: true } })

    await store.update({ correction: { provider: 'mistral', model: ' mistral-large ' } })
    expect(config.ai.correction).toEqual({ enabled: true, provider: 'mistral', model: 'mistral-large' })
    const reloaded = makeConfig()
    await AiSettingsStore.load(reloaded, dir)
    expect(reloaded.ai.correction).toEqual({ enabled: true, provider: 'mistral', model: 'mistral-large' })

    // Jiná změna nastavení korekci nezruší; návrat k výchozím hodnotám ji ze souboru odstraní
    await store.update({ models: { mistral: 'jiný' } })
    expect(config.ai.correction.enabled).toBe(true)
    await store.update({ correction: { enabled: false, provider: 'openrouter', model: '' }, models: { mistral: '' } })
    expect(config.ai.correction).toEqual({ enabled: false, provider: 'openrouter', model: 'openai/gpt-6.2-sol' })
    expect(await saved()).toEqual({})
  })

  it('poškozený soubor se ignoruje', async () => {
    await writeFile(path.join(dir, AI_SETTINGS_FILE), '{ "activeProvider": "neznámý"')
    const config = makeConfig()
    await AiSettingsStore.load(config, dir)
    expect(config.ai).toMatchObject({ provider: 'mistral', model: 'mistral-env' })
  })
})

describe('parseModelList', () => {
  it('čte formát OpenRouteru i Mistralu, vynechá modely bez chatu a duplicity, řadí podle id', () => {
    const models = parseModelList({
      data: [
        { id: 'b/model', name: 'B Model', context_length: 128000 },
        { id: 'a-chat', max_context_length: 32000, capabilities: { completion_chat: true } },
        { id: 'a-embed', capabilities: { completion_chat: false } },
        { id: 'b/model', name: 'B Model', context_length: 128000 },
        { name: 'bez id' },
        { id: 'v-text', type: 'text', context_length: 64000, model_spec: { name: 'Venice Text' } },
        { id: 'v-image', type: 'image' },
      ],
    })
    expect(models).toEqual([
      { id: 'a-chat', name: 'a-chat', contextLength: 32000 },
      { id: 'b/model', name: 'B Model', contextLength: 128000 },
      { id: 'v-text', name: 'Venice Text', contextLength: 64000 },
    ])
    expect(parseModelList(null)).toEqual([])
  })
})
