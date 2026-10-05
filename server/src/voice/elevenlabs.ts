import { readFile, rm, writeFile } from 'node:fs/promises';
import { run } from '../pipeline/ffmpeg.ts';
import type { Voice, VoiceProvider } from './provider.ts';

// API reference (checked 2026-10-06): POST /v1/speech-to-speech/{voice_id}, multipart `audio` + `model_id`,
// query `output_format`. wav_44100/pcm_44100 are Pro-tier only (API says so on free), so we take raw pcm_24000
// (lossless, covers the voice band) and wrap it as WAV; voices from GET /v2/voices?category=premade. Auth header `xi-api-key`.
const API = 'https://api.elevenlabs.io';

// Stock premade voices only (never cloned/community/celebrity), varied registers, friendly names.
const CURATED: { id: string; name: string; description: string }[] = [
  { id: 'nPczCjzI2devNBz1zQrb', name: 'Slate', description: 'Low, deep and resonant' },
  { id: 'pqHfZKP75CvOlQylNhV4', name: 'Oak', description: 'Low, older and measured' },
  { id: 'JBFqnCBsd6RMkjVDRZzb', name: 'Fog', description: 'Low-mid, British storyteller' },
  { id: 'SAz9YHcvj6GT2YYXdXww', name: 'Drift', description: 'Mid, relaxed and neutral' },
  { id: 'Xb7hH8MSUJpSbSDYk0k2', name: 'Wren', description: 'High, clear British' },
  { id: 'cgSgspJ2msm6clMCkdW9', name: 'Ember', description: 'High, bright and playful' },
];
const ALLOWED = new Set(CURATED.map((v) => v.id));

/** Voice changer bills by input duration: ~1,000 credits per minute (published rate; the account counter had not
 *  moved right after test conversions, so this is unverified - see PROGRESS.md). */
export const CREDITS_PER_MINUTE = 1000;

const MESSAGES: Record<string, string> = {
  quota_exceeded: 'ElevenLabs quota exceeded: not enough credits left for this audio.',
  missing_permissions: 'This ElevenLabs API key lacks the Voice Changer permission.',
  invalid_api_key: 'ElevenLabs rejected the API key. Check ELEVENLABS_API_KEY in .env.',
  voice_not_found: 'That ElevenLabs voice is not available on this account.',
  payment_required: 'ElevenLabs needs a paid plan or payment for this request.',
  detected_unusual_activity: 'ElevenLabs blocked the request (unusual activity on a free account).',
};

/** Turn an ElevenLabs error body into one clear sentence. Never includes the key or a stack trace. */
export function describeError(status: number, body: string): string {
  let detail: unknown;
  try { detail = (JSON.parse(body) as { detail?: unknown }).detail; } catch { /* not JSON */ }
  if (detail && typeof detail === 'object' && !Array.isArray(detail)) {
    const d = detail as { status?: string; code?: string; message?: string };
    const code = d.status ?? d.code ?? '';
    if (MESSAGES[code]) return MESSAGES[code];
    if (d.message) return `ElevenLabs error: ${d.message.slice(0, 200)}`;
  }
  if (Array.isArray(detail)) return `ElevenLabs rejected the request: ${String((detail[0] as { msg?: string })?.msg ?? 'invalid input').slice(0, 200)}`;
  if (status === 401) return MESSAGES.invalid_api_key;
  if (status === 402) return MESSAGES.payment_required;
  if (status === 429) return 'ElevenLabs is rate-limiting requests; try again in a minute.';
  return `ElevenLabs request failed (HTTP ${status}).`;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** fetch with retry on 429/5xx/network errors: 4 attempts, 1s/2s/4s backoff, honouring Retry-After. */
async function call(path: string, init: RequestInit, retries = 3): Promise<Response> {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) throw new Error('ELEVENLABS_API_KEY is not set in .env.');
  for (let attempt = 0; ; attempt++) {
    let res: Response | undefined;
    try {
      res = await fetch(`${API}${path}`, { ...init, headers: { ...init.headers, 'xi-api-key': key }, signal: AbortSignal.timeout(180_000) });
    } catch {
      if (attempt >= retries) throw new Error('Could not reach ElevenLabs (network error or timeout).');
    }
    if (res) {
      if (res.ok) return res;
      const body = await res.text();
      const retryable = res.status === 429 || res.status >= 500;
      // A 429 for an exhausted quota is final; only back off on genuine rate limits.
      if (!retryable || attempt >= retries || /quota_exceeded/.test(body)) throw new Error(describeError(res.status, body).replaceAll(key, '[key]'));
      const after = Number(res.headers.get('retry-after'));
      await sleep(after > 0 ? Math.min(after, 30) * 1000 : 1000 * 2 ** attempt);
      continue;
    }
    await sleep(1000 * 2 ** attempt);
  }
}

export const elevenlabs: VoiceProvider = {
  id: 'elevenlabs',
  anonymous: true,
  creditsPerMinute: CREDITS_PER_MINUTE,
  async listVoices(): Promise<Voice[]> {
    const res = await call('/v2/voices?category=premade&page_size=100', {});
    const { voices = [] } = (await res.json()) as { voices?: { voice_id: string; category?: string }[] };
    const present = new Set(voices.filter((v) => v.category === 'premade').map((v) => v.voice_id));
    return CURATED.filter((v) => present.has(v.id));
  },
  async convert(inputWav, voiceId, outWav) {
    if (!ALLOWED.has(voiceId)) throw new Error('Unknown ElevenLabs voice for this app.');
    const form = new FormData();
    form.append('audio', new Blob([await readFile(inputWav)], { type: 'audio/wav' }), 'audio.wav');
    form.append('model_id', process.env.ELEVENLABS_MODEL_ID || 'eleven_multilingual_sts_v2');
    const res = await call(`/v1/speech-to-speech/${voiceId}?output_format=pcm_24000&enable_logging=false`, { method: 'POST', body: form });
    const raw = `${outWav}.pcm`;
    await writeFile(raw, Buffer.from(await res.arrayBuffer()));
    try {
      await run('ffmpeg', ['-y', '-f', 's16le', '-ar', '24000', '-ac', '1', '-i', raw, '-c:a', 'pcm_s16le', outWav]);
    } finally {
      await rm(raw, { force: true });
    }
  },
};
