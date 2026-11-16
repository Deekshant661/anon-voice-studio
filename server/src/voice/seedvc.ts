import { readFile, writeFile } from 'node:fs/promises';
import type { Voice, VoiceProvider } from './provider.ts';

// Seed-VC runs in voice-service/ (Python, GPL-3.0) as a separate process; this provider only speaks HTTP to it:
// GET /voices -> { voices: [{ id, name, description, ... }] }, POST /convert (multipart audio + voice_id) -> audio/wav.
const baseUrl = () => (process.env.VOICE_SERVICE_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');
const START_HINT = 'Start it with `npm run voice` (or `npm run dev:all`).';

/** Retry backoff base (tests shrink it). */
export const retry = { baseMs: 1000 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One readable sentence for a failed voice-service call. */
export function describeError(status: number, body: string): string {
  let detail = '';
  try { detail = String((JSON.parse(body) as { detail?: unknown }).detail ?? ''); } catch { /* not JSON */ }
  detail = detail.slice(0, 200);
  if (status === 503) return `The Seed-VC voice service is still loading its models${detail ? ` (${detail})` : ''}. Try again in a minute.`;
  if (status === 507) return 'Seed-VC ran out of GPU memory. Close other GPU apps or lower diffusion steps.';
  if (status === 400 && /unknown voice/.test(detail)) return 'That Seed-VC voice is not available.';
  return `Seed-VC voice service error (HTTP ${status})${detail ? `: ${detail}` : '.'}`;
}

/** fetch with retry while the service is starting (connection refused / 502 / 503): 4 attempts, 1s/2s/4s backoff.
 *  A connection that drops mid-request is not retried: that would rerun a conversion that can take minutes. */
async function call(path: string, init: RequestInit, timeoutMs: number, retries = 3): Promise<Response> {
  const url = `${baseUrl()}${path}`;
  for (let attempt = 0; ; attempt++) {
    let res: Response | undefined;
    try {
      res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      if ((e as Error).name === 'TimeoutError') throw new Error(`Seed-VC took longer than ${timeoutMs < 60_000 ? `${timeoutMs / 1000} s` : `${Math.round(timeoutMs / 60_000)} min`} and was stopped.`);
      const cause = (e as { cause?: { code?: string; errors?: { code?: string }[] } }).cause;
      const refused = (cause?.code ?? cause?.errors?.[0]?.code) === 'ECONNREFUSED';
      if (!refused) throw new Error('The connection to the Seed-VC voice service dropped. Check that it is still running, then try again.');
      if (attempt >= retries) throw new Error(`The Seed-VC voice service is not reachable at ${baseUrl()}. ${START_HINT}`);
    }
    if (res) {
      if (res.ok) return res;
      const body = await res.text();
      if (!(res.status === 502 || res.status === 503) || attempt >= retries) throw new Error(describeError(res.status, body));
    }
    await sleep(retry.baseMs * 2 ** attempt);
  }
}

export const seedvc: VoiceProvider = {
  id: 'seedvc',
  anonymous: true,
  async listVoices(): Promise<Voice[]> {
    const res = await call('/voices', {}, 15_000);
    const { voices = [] } = (await res.json()) as { voices?: { id: string; name: string; description?: string }[] };
    return voices.map((v) => ({ id: v.id, name: v.name, description: v.description ?? '' }));
  },
  async convert(inputWav, voiceId, outWav) {
    const form = new FormData();
    form.append('audio', new Blob([await readFile(inputWav)], { type: 'audio/wav' }), 'audio.wav');
    form.append('voice_id', voiceId);
    const steps = process.env.SEEDVC_DIFFUSION_STEPS;
    if (steps) form.append('diffusion_steps', steps);
    // Long chunks on CPU can take many minutes; GPU is seconds.
    const res = await call('/convert', { method: 'POST', body: form }, 30 * 60_000);
    const type = res.headers.get('content-type') ?? '';
    if (!type.startsWith('audio/')) throw new Error(`Seed-VC returned ${type || 'no content type'} instead of audio.`);
    await writeFile(outWav, Buffer.from(await res.arrayBuffer()));
  },
};
