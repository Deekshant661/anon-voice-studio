import { dsp } from './dsp.ts';
import type { VoiceProvider } from './provider.ts';

const providers: Record<string, VoiceProvider> = { dsp };

export function getProvider(id: string): VoiceProvider {
  const p = providers[id];
  if (!p) throw new Error(`unknown provider: ${id} (have: ${Object.keys(providers).join(', ')})`);
  return p;
}
