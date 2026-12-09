import { defineManifest } from '@solo-rpg/module-sdk'
import { CharacterVoiceSchema, DEFAULT_SETTINGS, MODULE_ID, VOICE_USAGE, VoiceRecordingSchema, VoiceSettingsSchema, type VoiceSettings } from './shared/index.js'

export const manifest = defineManifest<VoiceSettings>({
  id: MODULE_ID,
  name: 'Namlouvání replik',
  description:
    'Hlasová AI namluví repliku hrané scény (🔊 po kliknutí na text). Nahrávka se uloží k replice, takže se znovu neplatí – značka ▶️ vpravo nahoře ji přehraje.',
  icon: '🔊',
  settings: { schema: VoiceSettingsSchema, defaults: DEFAULT_SETTINGS },
  data: {
    voices: { scope: 'entity', entityKinds: ['scene'], collection: true, schema: VoiceRecordingSchema, version: 1 },
    characterVoice: { scope: 'entity', entityKinds: ['character'], schema: CharacterVoiceSchema, version: 1, clientWritable: true },
  },
  aiUsages: [{ key: VOICE_USAGE, kind: 'speech', label: 'Namlouvání replik', hint: 'Hlasová AI, která čte repliky scény (postava může mít v dialogu postavy vlastní hlas).' }],
})
