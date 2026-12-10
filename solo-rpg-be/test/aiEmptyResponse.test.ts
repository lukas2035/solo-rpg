import { afterEach, describe, expect, it, vi } from 'vitest'
import { veniceChatCompletion } from '../src/ai/venice.js'

const options = { apiKey: 'k', model: 'deepseek', maxTokens: 4000, temperature: 0.7 }
const reply = (finishReason: string) =>
  new Response(JSON.stringify({
    choices: [{ message: { role: 'assistant', content: '' }, finish_reason: finishReason }],
    usage: { prompt_tokens: 12383, completion_tokens: 4000, completion_tokens_details: { reasoning_tokens: 4000 } },
  }), { status: 200 })

describe('prázdná odpověď AI', () => {
  afterEach(() => vi.restoreAllMocks())

  it('useknutí limitem řekne, že tokeny spotřebovalo uvažování', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(reply('length'))
    await expect(veniceChatCompletion([{ role: 'user', content: 'x' }], options))
      .rejects.toThrow('vyčerpal limit 4000 tokenů, z toho 4000 na uvažování')
  })

  it('jiná prázdná odpověď zůstane obecná', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(reply('stop'))
    await expect(veniceChatCompletion([{ role: 'user', content: 'x' }], options)).rejects.toThrow(/^Venice AI vrátil prázdnou odpověď\.$/)
  })
})
