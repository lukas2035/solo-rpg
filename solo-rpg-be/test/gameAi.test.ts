import { describe, expect, it } from 'vitest'
import { AI_USAGES, GameAiConfigSchema, aiKindOf, defaultGameAiConfig, upgradeGameAiConfig, usagesOfAi, validateGameAiConfig, type GameAi, type GameAiConfig } from '@solo-rpg/shared'
import type { Config } from '../src/config.js'
import { missingKeyMessage, requireGameAi, resolveGameAi } from '../src/ai/gameAi.js'
import { summaryUsage } from '../src/ai/sceneSummary.js'
import { parseModelList } from '../src/ai/models.js'
import { AiError } from '../src/ai/types.js'

/** Klíč jen pro Venice – OpenRouter (výchozí korektor) ho nemá */
const config = { ai: { providers: { openrouter: { apiKey: null }, mistral: { apiKey: null }, venice: { apiKey: 'venice-key' } } } } as unknown as Config

describe('výchozí nastavení AI kampaně', () => {
  it('běžné scény a korekce na AI s restrikcemi, 🔞 scény na necenzurované AI; korekce vypnutá', () => {
    const ai = defaultGameAiConfig()
    expect(ai.ais).toEqual([
      { id: 'uncensored', name: 'Necenzurovaná AI', uncensored: true, provider: 'venice', model: 'deepseek-v4-1-flash-1017-uncensored' },
      { id: 'restricted', name: 'AI s restrikcemi', uncensored: false, provider: 'openrouter', model: 'openai/gpt-6.2-sol' },
      { id: 'image-prompt', name: 'AI pro prompty obrázků', uncensored: false, provider: 'openrouter', model: 'openai/gpt-6-luna' },
      { id: 'speech', name: 'Ženská hlasová AI', kind: 'speech', uncensored: false, provider: 'elevenlabs', model: 'eleven_v4', voice: { id: 'cgSgspJ2msm6clMCkdW9', name: 'Jessica - Playful, Bright, Warm' } },
      { id: 'speech-male', name: 'Mužská hlasová AI', kind: 'speech', uncensored: false, provider: 'elevenlabs', model: 'eleven_v4', voice: { id: 'iP95p4xoKVk53GoZ742B', name: 'Chris - Charming, Down-to-Earth' } },
    ])
    expect(ai.seededAis).toEqual(['speech', 'speech-male'])
    expect(ai.usage).toEqual({
      narrator: 'restricted', 'narrator-adult': 'uncensored',
      summary: 'restricted', 'summary-adult': 'uncensored',
      prose: 'restricted', 'prose-adult': 'uncensored',
      correction: 'restricted', 'image-prompt': 'image-prompt',
    })
    expect(ai.correctionEnabled).toBe(false)
    expect(GameAiConfigSchema.safeParse(ai).success).toBe(true)
    expect(validateGameAiConfig(ai)).toBeNull()
    // Každé volání vrací nový objekt – úprava jedné kampaně neovlivní výchozí hodnoty
    ai.ais[0].name = 'Změněná'
    expect(defaultGameAiConfig().ais[0].name).toBe('Necenzurovaná AI')
  })
})

describe('validateGameAiConfig', () => {
  const base = (): GameAiConfig => defaultGameAiConfig()

  it('AI, která se používá, nejde smazat; nepoužitou ano', () => {
    const withoutRestricted = { ...base(), ais: base().ais.filter(a => a.id !== 'restricted') }
    expect(validateGameAiConfig(withoutRestricted)).toContain('nejde smazat')
    expect(usagesOfAi(base(), 'restricted')).toEqual(['narrator', 'summary', 'prose', 'correction'])
    expect(usagesOfAi(base(), 'uncensored')).toEqual(['narrator-adult', 'summary-adult', 'prose-adult'])

    const extra = { ...base(), ais: [...base().ais, { id: 'x', name: 'Zkušební', uncensored: false, provider: 'mistral' as const, model: 'm' }] }
    expect(validateGameAiConfig(extra)).toBeNull()
    expect(usagesOfAi(extra, 'x')).toEqual([])
  })

  it('duplicitní jméno (bez ohledu na velikost písmen) a duplicitní id odmítne', () => {
    const sameName = { ...base(), ais: [...base().ais, { id: 'x', name: ' necenzurovaná ai ', uncensored: true, provider: 'venice' as const, model: 'm' }] }
    expect(validateGameAiConfig(sameName)).toContain('už existuje')
    const sameId = { ...base(), ais: [...base().ais, { id: 'restricted', name: 'Jiná', uncensored: false, provider: 'mistral' as const, model: 'm' }] }
    expect(validateGameAiConfig(sameId)).toContain('stejné id')
  })

  it('schéma vyžaduje aspoň jednu AI, neprázdný model a přiřazení každého použití', () => {
    expect(GameAiConfigSchema.safeParse({ ...base(), ais: [] }).success).toBe(false)
    expect(GameAiConfigSchema.safeParse({ ...base(), ais: [{ ...base().ais[0], model: '  ' }, base().ais[1]] }).success).toBe(false)
    const { correction: _omitted, ...partialUsage } = base().usage
    expect(GameAiConfigSchema.safeParse({ ...base(), usage: partialUsage }).success).toBe(false)
    expect(AI_USAGES).toEqual(['narrator', 'narrator-adult', 'summary', 'summary-adult', 'prose', 'prose-adult', 'correction', 'image-prompt'])
  })

  it('uložené nastavení z doby před shrnutím 🔞 scén: nové použití převezme AI, která dosud shrnovala všechno', () => {
    const { 'summary-adult': _added, ...oldUsage } = base().usage
    const old = { ...base(), usage: { ...oldUsage, summary: 'uncensored' } }
    expect(GameAiConfigSchema.safeParse(old).success).toBe(false)
    const upgraded = GameAiConfigSchema.parse(upgradeGameAiConfig(old))
    expect(upgraded.usage).toMatchObject({ summary: 'uncensored', 'summary-adult': 'uncensored' })
    // Aktuální nastavení a nesmyslná data nechává být
    expect(upgradeGameAiConfig(base())).toEqual(base())
    expect(upgradeGameAiConfig(null)).toBeNull()
    expect(upgradeGameAiConfig({ ais: [] })).toEqual({ ais: [] })
  })

  it('uložené nastavení z doby jediné AI pro prózu a moduly: rozdělí ji na běžné a 🔞 scény', () => {
    const { 'narrator-adult': _n, 'prose-adult': _p, ...single } = base().usage
    const upgrade = (usage: object) => {
      const upgraded = GameAiConfigSchema.parse(upgradeGameAiConfig({ ...base(), usage: { ...single, ...usage } }))
      expect(validateGameAiConfig(upgraded)).toBeNull()
      expect(upgradeGameAiConfig(upgraded)).toBe(upgraded)
      return upgraded.usage
    }
    const split = { narrator: 'restricted', 'narrator-adult': 'uncensored', prose: 'restricted', 'prose-adult': 'uncensored', summary: 'restricted', 'summary-adult': 'uncensored' }
    // Ať byla dosud pro všechno necenzurovaná, nebo s restrikcemi, výsledek je stejný
    expect(upgrade({ narrator: 'uncensored', prose: 'uncensored' })).toMatchObject(split)
    expect(upgrade({ narrator: 'restricted', prose: 'restricted' })).toMatchObject(split)
    expect(upgrade({ narrator: 'restricted', prose: 'uncensored' })).toMatchObject(split)
    // Vlastní volba AI pro běžné scény zůstane
    expect(upgrade({ prose: 'image-prompt' })).toMatchObject({ prose: 'image-prompt', 'prose-adult': 'uncensored' })
  })

  it('už rozdělené nastavení nechá být, i když hráč zvolil necenzurovanou AI i pro běžné scény', () => {
    const own = { ...base(), usage: { ...base().usage, prose: 'uncensored', narrator: 'uncensored' } }
    expect(upgradeGameAiConfig(own)).toBe(own)
  })

  it('uložené nastavení z doby před prompty obrázků: přidá výchozí AI pro prompty obrázků, existující se stejným jménem použije', () => {
    const { 'image-prompt': _added, ...oldUsage } = base().usage
    const old = { ...base(), ais: base().ais.filter(a => a.id !== 'image-prompt'), usage: oldUsage }
    const upgraded = GameAiConfigSchema.parse(upgradeGameAiConfig(old))
    expect(upgraded.ais.map(a => a.id)).toEqual(['uncensored', 'restricted', 'speech', 'speech-male', 'image-prompt'])
    expect(upgraded.usage['image-prompt']).toBe('image-prompt')
    expect(validateGameAiConfig(upgraded)).toBeNull()

    const own = { ...old, ais: [...old.ais, { id: 'mine', name: 'AI pro prompty obrázků', uncensored: false, provider: 'mistral' as const, model: 'm' }] }
    const reused = GameAiConfigSchema.parse(upgradeGameAiConfig(own))
    expect(reused.ais).toHaveLength(5)
    expect(reused.usage['image-prompt']).toBe('mine')
  })

  it('uložené nastavení z doby před výchozími hlasovými AI: doplní je jednou, smazaná se nevrátí', () => {
    const { seededAis: _flag, ...old } = { ...base(), ais: base().ais.filter(a => a.provider !== 'elevenlabs') }
    const upgraded = GameAiConfigSchema.parse(upgradeGameAiConfig(old))
    expect(upgraded.ais.slice(-2)).toMatchObject([
      { id: 'speech', name: 'Ženská hlasová AI', kind: 'speech', provider: 'elevenlabs', model: 'eleven_v4', voice: { id: 'cgSgspJ2msm6clMCkdW9' } },
      { id: 'speech-male', name: 'Mužská hlasová AI', kind: 'speech', provider: 'elevenlabs', model: 'eleven_v4', voice: { id: 'iP95p4xoKVk53GoZ742B' } },
    ])
    expect(upgraded.seededAis).toEqual(['speech', 'speech-male'])
    expect(validateGameAiConfig(upgraded)).toBeNull()
    // Hráč ji smazal → zůstane smazaná
    const deleted = { ...upgraded, ais: upgraded.ais.filter(a => a.id !== 'speech') }
    expect(upgradeGameAiConfig(deleted)).toBe(deleted)
    // AI se stejným jménem už má → nepřidá druhou, jen si poznamená, že doplnění proběhlo
    const own = { ...old, ais: [...old.ais, { id: 'mine', name: 'mužská hlasová ai', kind: 'speech' as const, uncensored: true, provider: 'elevenlabs' as const, model: 'm', voice: { id: 'v', name: 'Petr' } }] }
    const kept = GameAiConfigSchema.parse(upgradeGameAiConfig(own))
    expect(kept.ais.filter(a => a.provider === 'elevenlabs').map(a => a.id)).toEqual(['mine', 'speech'])
    expect(kept.seededAis).toEqual(['speech', 'speech-male'])
  })

  it('kampaň s dřívější výchozí „Hlasovou AI“: přejmenuje ji na ženskou a jednou doplní mužskou', () => {
    const female = { ...base().ais.find(a => a.id === 'speech')!, name: 'Hlasová AI' }
    const old = { ...base(), ais: [...base().ais.filter(a => a.provider !== 'elevenlabs'), female], seededAis: ['speech'] }
    const upgraded = GameAiConfigSchema.parse(upgradeGameAiConfig(old))
    expect(upgraded.ais.filter(a => a.provider === 'elevenlabs').map(a => [a.id, a.name])).toEqual([
      ['speech', 'Ženská hlasová AI'],
      ['speech-male', 'Mužská hlasová AI'],
    ])
    expect(upgraded.seededAis).toEqual(['speech', 'speech-male'])
    // Jméno, které hráč změnil, zůstane
    const custom = { ...upgraded, ais: upgraded.ais.map(a => (a.id === 'speech' ? { ...a, name: 'Vypravěčka' } : a)) }
    expect(upgradeGameAiConfig(custom)).toBe(custom)
  })

  it('uložené nastavení z doby výběru kontextových scén v jádru: použití `context` zahodí', () => {
    const old = { ...base(), usage: { ...base().usage, context: 'restricted' } }
    const upgraded = GameAiConfigSchema.parse(upgradeGameAiConfig(old))
    expect(upgraded.usage).toEqual(base().usage)
  })

  it('hlasová AI: potřebuje hlasového providera a hlas, textová AI hlasového providera mít nesmí', () => {
    const speech: GameAi = { id: 'voice', name: 'Vypravěčka', kind: 'speech', uncensored: true, provider: 'elevenlabs', model: 'eleven_v4', voice: { id: 'v1', name: 'Eva' } }
    const withAi = (ai: GameAi) => ({ ...base(), ais: [...base().ais, ai] })
    expect(validateGameAiConfig(withAi(speech))).toBeNull()
    expect(GameAiConfigSchema.safeParse(withAi(speech)).success).toBe(true)
    expect(validateGameAiConfig(withAi({ ...speech, voice: undefined }))).toContain('nemá vybraný hlas')
    expect(validateGameAiConfig(withAi({ ...speech, provider: 'venice' }))).toContain('potřebuje providera pro převod textu na řeč')
    // AI bez `kind` (uložená před hlasovými AI) je textová
    expect(validateGameAiConfig(withAi({ ...speech, kind: undefined }))).toContain('Textová AI')
    expect(aiKindOf({})).toBe('text')
  })

  it('hlasovou AI nejde přiřadit použití jádra (všechna generují text); použití modulu ano – druh zná jen manifest', () => {
    const speech: GameAi = { id: 'voice', name: 'Vypravěčka', kind: 'speech', uncensored: false, provider: 'elevenlabs', model: 'm', voice: { id: 'v1', name: 'Eva' } }
    const ais = [...base().ais, speech]
    expect(validateGameAiConfig({ ...base(), ais, usage: { ...base().usage, prose: 'voice' } })).toContain('Hlasovou AI nejde přiřadit')
    expect(validateGameAiConfig({ ...base(), ais, moduleUsage: { 'gen:voice': 'voice' } })).toBeNull()
  })

  it('shrnutí si AI vybírá podle příznaku scény: 🔞 scéna → summary-adult, běžná → summary', () => {
    expect(summaryUsage({ adult: true })).toBe('summary-adult')
    expect(summaryUsage({ adult: false })).toBe('summary')
    expect(resolveGameAi(config, base(), summaryUsage({ adult: true })).name).toBe('Necenzurovaná AI')
    expect(resolveGameAi(config, base(), summaryUsage({ adult: false })).name).toBe('AI s restrikcemi')
  })
})

describe('resolveGameAi', () => {
  it('pro použití vrátí providera, model a klíč přiřazené AI', () => {
    expect(resolveGameAi(config, defaultGameAiConfig(), 'narrator-adult')).toEqual({ name: 'Necenzurovaná AI', provider: 'venice', model: 'deepseek-v4-1-flash-1017-uncensored', apiKey: 'venice-key' })
    expect(resolveGameAi(config, defaultGameAiConfig(), 'correction')).toEqual({ name: 'AI s restrikcemi', provider: 'openrouter', model: 'openai/gpt-6.2-sol', apiKey: null })
  })

  it('přiřazení na neexistující AI spadne na první textovou AI v seznamu', () => {
    const broken = { ...defaultGameAiConfig(), usage: { ...defaultGameAiConfig().usage, summary: 'smazaná' } }
    expect(resolveGameAi(config, broken, 'summary').name).toBe('Necenzurovaná AI')
    const voice: GameAi = { id: 'voice', name: 'Hlas', kind: 'speech', uncensored: false, provider: 'elevenlabs', model: 'm', voice: { id: 'v', name: 'Eva' } }
    expect(resolveGameAi(config, { ...broken, ais: [voice, ...broken.ais] }, 'summary').name).toBe('Necenzurovaná AI')
  })

  it('requireGameAi bez klíče providera vyhodí 503 se jménem AI a názvem proměnné', () => {
    expect(requireGameAi(config, defaultGameAiConfig(), 'prose-adult').apiKey).toBe('venice-key')
    const attempt = () => requireGameAi(config, defaultGameAiConfig(), 'correction')
    expect(attempt).toThrow(AiError)
    try {
      attempt()
    } catch (error) {
      expect((error as AiError).status).toBe(503)
      expect((error as AiError).message).toBe(missingKeyMessage(resolveGameAi(config, defaultGameAiConfig(), 'correction')))
      expect((error as AiError).message).toContain('AI s restrikcemi')
      expect((error as AiError).message).toContain('OPENROUTER_API_KEY')
    }
  })
})

describe('parseModelList', () => {
  it('čte formát OpenRouteru, Mistralu i Venice, vynechá modely bez chatu a duplicity, řadí podle id', () => {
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
