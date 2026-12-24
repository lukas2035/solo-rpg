import fs from 'node:fs/promises'
import { AiError } from '@solo-rpg/module-sdk/server'

/** Prompty se čtou při každém běhu, ať je jde ladit bez restartu serveru */
export async function readPrompt(file: string): Promise<string> {
  const url = new URL(`./prompts/${file}`, import.meta.url)
  try {
    return await fs.readFile(url, 'utf8')
  } catch {
    throw new AiError(500, `Soubor s promptem modulu Gamebook nenalezen: ${url.pathname}`)
  }
}
