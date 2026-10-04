import { audioFilterArgs } from '../pipeline/commands.ts';
import { run } from '../pipeline/ffmpeg.ts';
import type { Voice, VoiceProvider } from './provider.ts';

// No rubberband in the local ffmpeg: pitch via asetrate+aresample, duration restored via atempo.
const pitch = (r: number) => `asetrate=44100*${r},aresample=44100,atempo=${(1 / r).toFixed(4)}`;

const PRESETS: Record<string, Voice & { filter: string }> = {
  deep: { id: 'deep', name: 'Deep', description: 'Lower pitch', filter: pitch(0.8) },
  higher: { id: 'higher', name: 'Higher', description: 'Raised pitch', filter: pitch(1.22) },
  radio: { id: 'radio', name: 'Radio', description: 'Band-limited, slightly crunchy', filter: `${pitch(0.9)},highpass=f=400,lowpass=f=3200,acrusher=bits=10:mix=0.25` },
  robotic: { id: 'robotic', name: 'Robotic', description: 'Metallic echo', filter: `${pitch(0.92)},afftfilt=real='hypot(re,im)*sin(0)':imag='hypot(re,im)*cos(0)':win_size=512:overlap=0.75,aecho=0.8:0.6:6:0.4` },
  muffled: { id: 'muffled', name: 'Muffled deep', description: 'Low pitch, softened highs', filter: `${pitch(0.85)},lowpass=f=2500` },
};

export const dsp: VoiceProvider = {
  id: 'dsp',
  anonymous: false,
  async listVoices() {
    return Object.values(PRESETS).map(({ id, name, description }) => ({ id, name, description: `${description} (light disguise - not anonymous)` }));
  },
  async convert(inputWav, voiceId, outWav) {
    const p = PRESETS[voiceId];
    if (!p) throw new Error(`unknown dsp voice: ${voiceId}`);
    await run('ffmpeg', audioFilterArgs(inputWav, outWav, p.filter));
  },
};
