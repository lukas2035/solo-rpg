import { defineManifest } from '@solo-rpg/module-sdk'
import { CharacterVoiceSchema, DEFAULT_SETTINGS, MODULE_ID, ProseVoiceSchema, VOICE_USAGE, VoiceCastSchema, VoiceRecordingSchema, VoiceSettingsSchema, type VoiceSettings } from './shared/index.js'

export const manifest = defineManifest<VoiceSettings>({
  id: MODULE_ID,
  name: 'Namlouvání replik',
  description:
    'Hlasová AI namluví repliku hrané scény (🔊 po kliknutí na text) nebo odstavce prózy (🔊 Namlouvání v liště prózy). Nahrávka se uloží k replice / odstavci, takže se znovu neplatí – značka ▶️ ji přehraje.',
  icon: '🔊',
  settings: { schema: VoiceSettingsSchema, defaults: DEFAULT_SETTINGS },
  data: {
    voices: { scope: 'entity', entityKinds: ['scene'], collection: true, schema: VoiceRecordingSchema, version: 1 },
    proseVoice: { scope: 'entity', entityKinds: ['scene'], schema: ProseVoiceSchema, version: 1 },
    characterVoice: { scope: 'entity', entityKinds: ['character'], schema: CharacterVoiceSchema, version: 1, clientWritable: true },
    altVoices: { scope: 'entity', entityKinds: ['scene'], collection: true, schema: VoiceRecordingSchema, version: 1 },
    characterAltVoice: { scope: 'entity', entityKinds: ['character'], schema: CharacterVoiceSchema, version: 1, clientWritable: true },
    voiceCast: { scope: 'entity', entityKinds: ['scene'], schema: VoiceCastSchema, version: 1, clientWritable: true },
  },
  aiUsages: [{ key: VOICE_USAGE, kind: 'speech', label: 'Namlouvání replik', hint: 'Hlasová AI, která čte repliky scény (postava může mít v dialogu postavy vlastní hlas).' }],
})
