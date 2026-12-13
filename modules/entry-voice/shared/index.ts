import { z } from 'zod'

export const MODULE_ID = 'entry-voice'
/** Klíč hlasového použití AI */
export const VOICE_USAGE = 'voice'

/** Hlas postavy (data `characterVoice` u postavy): id hlasové AI kampaně; bez záznamu = výchozí hlas modulu */
export const CharacterVoiceSchema = z.object({ ai: z.string().min(1).max(64) })
export type CharacterVoice = z.infer<typeof CharacterVoiceSchema>

/**
 * Hlasy postav ve scéně (data `voiceCast` u scény): id postav, které se v této scéně čtou svým alternativním hlasem
 * (data `characterAltVoice` u postavy, stejný tvar jako `characterVoice`). Bez záznamu = všechny hlavním hlasem.
 */
export const VoiceCastSchema = z.object({ alt: z.array(z.string().min(1).max(64)).max(200) })
export type VoiceCast = z.infer<typeof VoiceCastSchema>

/** Postava s alternativním hlasem – nabídka panelu 🎭 Hlasy (`GET /alt-voices`) */
export interface AltVoiceOption {
  characterId: string
  name: string
  /** Popis hlavního hlasu („Mužská hlasová AI – Chris“; null = výchozí hlas) */
  voice: string | null
  /** Popis alternativního hlasu */
  altVoice: string
}

/** Hlasová AI kampaně pro výběr hlasu postavy (`GET /speech-ais`) */
export interface SpeechAiOption {
  id: string
  name: string
  /** Jméno hlasu u providera */
  voice: string
}

/** Nejdelší text, který se pošle k namluvení najednou (ElevenLabs má limit znaků na požadavek) */
export const MAX_SPEECH_CHARS = 5000

export const VoiceSettingsSchema = z.object({
  /** Ukazovat u namluvených replik značku ▶️ (přepíná zaškrtávátko u psaní scény) */
  showBadges: z.boolean(),
  /** Nové repliky od AI rovnou namluvit (i repliku přepsanou AI, pokud už nahrávku měla) */
  autoAi: z.boolean().default(false),
  /** Nové repliky napsané hráčem rovnou namluvit */
  autoPlayer: z.boolean().default(false),
  /** Automaticky namluvené repliky hned přehrát (v pořadí odeslání) */
  autoPlay: z.boolean().default(true),
})
export type VoiceSettings = z.infer<typeof VoiceSettingsSchema>
export const DEFAULT_SETTINGS: VoiceSettings = { showBadges: true, autoAi: false, autoPlayer: false, autoPlay: true }

/** Namlouvání prózy zapnuté u scény (data `proseVoice` u scény): jen tehdy mají odstavce scény id a jdou namluvit */
export const ProseVoiceSchema = z.object({ enabledAt: z.number() })
export type ProseVoice = z.infer<typeof ProseVoiceSchema>

/**
 * Úsek prózy „Mluvčí: text“ – mluvčí je jméno před první dvojtečkou, pokud je mezi `speakers` (jména postav nebo
 * vypravěče, tak jak je vkládají zkratky Alt+číslo). Jinak celý text bez mluvčího.
 */
export function splitSpeaker(text: string, speakers: readonly string[]): { speaker: string | null; text: string } {
  const match = /^\s*([^:\n]{1,100}):[ \t]*/.exec(text)
  const name = match?.[1].trim()
  if (!match || !name || !speakers.includes(name)) return { speaker: null, text }
  return { speaker: name, text: text.slice(match[0].length) }
}

/** Nahrávka jedné repliky – položka kolekce `voices` u scény, id položky = id repliky */
export const VoiceRecordingSchema = z.object({
  /** Odkaz na soubor kampaně `assets/<id><ext>` */
  ref: z.string().min(1),
  /** Otisk textu repliky v době namluvení (`textHash`) – jiný = text se od namluvení změnil */
  textHash: z.string().min(1),
  createdAt: z.number(),
})
export type VoiceRecording = z.infer<typeof VoiceRecordingSchema>

/**
 * Nahrávka, kterou scéna používá: u repliky postavy přepnuté v této scéně na alternativní hlas je to nahrávka
 * z kolekce `altVoices` (`alt: true`), jinak z `voices`. Druhá varianta zůstává uložená, jen se nepoužívá.
 */
export type SceneRecording = VoiceRecording & { alt?: true }

/** GET /scenes/:scene – nahrávky scény podle id repliky (u prózy podle id odstavce) */
export type SceneVoices = Record<string, SceneRecording>

/** Otisk textu (FNV-1a 32 bit) – stejný na serveru i v prohlížeči */
export function textHash(text: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/** Text repliky pro hlasovou AI: bez markdownu, wikilinků a obrázků, jen to, co se má číst nahlas */
export function speechText(markdown: string): string {
  return markdown
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`+/g, '')
    .replace(/^[ \t]{0,3}(#{1,6}|>|[-*+]|\d+\.)[ \t]+/gm, '')
    .replace(/(\*\*|__|\*|_|~~)(?=\S)([\s\S]*?\S)\1/g, '$2')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
