import { z } from 'zod'

export const MODULE_ID = 'entry-voice'
/** Klíč hlasového použití AI */
export const VOICE_USAGE = 'voice'

/** Nejdelší text, který se pošle k namluvení najednou (ElevenLabs má limit znaků na požadavek) */
export const MAX_SPEECH_CHARS = 5000

export const VoiceSettingsSchema = z.object({
  /** Ukazovat u namluvených replik značku ▶️ (přepíná zaškrtávátko u psaní scény) */
  showBadges: z.boolean(),
})
export type VoiceSettings = z.infer<typeof VoiceSettingsSchema>
export const DEFAULT_SETTINGS: VoiceSettings = { showBadges: true }

/** Nahrávka jedné repliky – položka kolekce `voices` u scény, id položky = id repliky */
export const VoiceRecordingSchema = z.object({
  /** Odkaz na soubor kampaně `assets/<id><ext>` */
  ref: z.string().min(1),
  /** Otisk textu repliky v době namluvení (`textHash`) – jiný = text se od namluvení změnil */
  textHash: z.string().min(1),
  createdAt: z.number(),
})
export type VoiceRecording = z.infer<typeof VoiceRecordingSchema>

/** GET /scenes/:scene – nahrávky scény podle id repliky */
export type SceneVoices = Record<string, VoiceRecording>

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
