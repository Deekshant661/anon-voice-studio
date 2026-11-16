import { dsp } from './dsp.ts';
import { elevenlabs } from './elevenlabs.ts';
import type { VoiceProvider } from './provider.ts';
import { seedvc } from './seedvc.ts';

// Order = order of the provider selector in the UI: free AI voice first, paid second, DSP fallback last.
const providers: Record<string, VoiceProvider> = { seedvc, elevenlabs, dsp };

export const providerIds = () => Object.keys(providers);

export function getProvider(id: string): VoiceProvider {
  const p = Object.hasOwn(providers, id) ? providers[id] : undefined;
  if (!p) throw new Error(`unknown provider: ${id} (have: ${providerIds().join(', ')})`);
  return p;
}
