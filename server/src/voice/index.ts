import { dsp } from './dsp.ts';
import type { VoiceProvider } from './provider.ts';

const providers: Record<string, VoiceProvider> = { dsp };

export const providerIds = () => Object.keys(providers);

export function getProvider(id: string): VoiceProvider {
  const p = Object.hasOwn(providers, id) ? providers[id] : undefined;
  if (!p) throw new Error(`unknown provider: ${id} (have: ${providerIds().join(', ')})`);
  return p;
}
