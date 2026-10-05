import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, mock, test } from 'node:test';
import { probe } from '../pipeline/ffmpeg.ts';
import { describeError, elevenlabs } from './elevenlabs.ts';

const KEY = 'sk_test_SECRET_do_not_leak';
process.env.ELEVENLABS_API_KEY = KEY;
const dir = mkdtempSync(join(tmpdir(), 'avs-el-'));
const input = join(dir, 'in.wav');
writeFileSync(input, Buffer.alloc(100));
after(() => rmSync(dir, { recursive: true, force: true }));

type Reply = { status: number; body?: BodyInit; headers?: Record<string, string> };
let calls: { url: string; init: RequestInit }[] = [];
function replies(...rs: Reply[]) {
  calls = [];
  mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = rs[Math.min(calls.length - 1, rs.length - 1)];
    return new Response(r.body ?? null, { status: r.status, headers: r.headers });
  });
}
beforeEach(() => mock.restoreAll());

const VOICE = 'nPczCjzI2devNBz1zQrb';
const pcm = Buffer.alloc(24000 * 2); // 1 s of 24 kHz mono s16le silence

test('convert: posts multipart to speech-to-speech, wraps pcm_24000 as a WAV', async () => {
  replies({ status: 200, body: pcm });
  const out = join(dir, 'ok.wav');
  await elevenlabs.convert(input, VOICE, out);
  const { url, init } = calls[0];
  assert.match(url, new RegExp(`/v1/speech-to-speech/${VOICE}\\?output_format=pcm_24000&enable_logging=false$`));
  assert.equal((init.headers as Record<string, string>)['xi-api-key'], KEY);
  const form = init.body as FormData;
  assert.ok(form.get('audio') instanceof Blob);
  assert.equal(form.get('model_id'), process.env.ELEVENLABS_MODEL_ID || 'eleven_multilingual_sts_v2');
  const p = await probe(out);
  assert.ok(Math.abs(p.duration - 1) < 0.01);
  assert.ok(!existsSync(`${out}.pcm`), 'temp pcm cleaned up');
});

test('convert: retries 429 and 5xx, then succeeds', async () => {
  replies({ status: 429, headers: { 'retry-after': '0.01' } }, { status: 503, headers: { 'retry-after': '0.01' } }, { status: 200, body: pcm });
  await elevenlabs.convert(input, VOICE, join(dir, 'retry.wav'));
  assert.equal(calls.length, 3);
});

test('convert: gives up after 4 attempts with a clear message', async () => {
  replies({ status: 500, headers: { 'retry-after': '0.01' } });
  await assert.rejects(elevenlabs.convert(input, VOICE, join(dir, 'x.wav')), /HTTP 500/);
  assert.equal(calls.length, 4);
});

test('convert: quota exhausted is final (no retry) and readable; key never leaks', async () => {
  replies({ status: 429, body: JSON.stringify({ detail: { status: 'quota_exceeded', message: `quota for ${KEY}` } }) });
  const err = await elevenlabs.convert(input, VOICE, join(dir, 'q.wav')).catch((e: Error) => e);
  assert.equal(calls.length, 1);
  assert.match((err as Error).message, /quota exceeded/);
  assert.ok(!(err as Error).message.includes(KEY));
});

test('convert: free-text API messages are scrubbed of the key', async () => {
  replies({ status: 400, body: JSON.stringify({ detail: { status: 'odd', message: `bad key ${KEY}` } }) });
  const err = await elevenlabs.convert(input, VOICE, join(dir, 's.wav')).catch((e: Error) => e);
  assert.equal((err as Error).message, 'ElevenLabs error: bad key [key]');
});

test('convert: rejects voices outside the curated stock set without calling the API', async () => {
  replies({ status: 200, body: pcm });
  await assert.rejects(elevenlabs.convert(input, 'someClonedVoice', join(dir, 'c.wav')), /Unknown ElevenLabs voice/);
  assert.equal(calls.length, 0);
});

test('listVoices: only curated voices that exist as premade on the account', async () => {
  replies({ status: 200, body: JSON.stringify({ voices: [
    { voice_id: VOICE, category: 'premade' },
    { voice_id: 'cgSgspJ2msm6clMCkdW9', category: 'cloned' }, // same id but not premade => excluded
    { voice_id: 'random', category: 'premade' }, // not curated => excluded
  ] }) });
  const v = await elevenlabs.listVoices();
  assert.deepEqual(v.map((x) => x.name), ['Slate']);
  assert.match(calls[0].url, /\/v2\/voices\?category=premade/);
});

test('describeError: maps known statuses and shapes', () => {
  assert.match(describeError(401, '{}'), /rejected the API key/);
  assert.match(describeError(403, JSON.stringify({ detail: { status: 'missing_permissions' } })), /lacks the Voice Changer permission/);
  assert.match(describeError(422, JSON.stringify({ detail: [{ msg: 'field required' }] })), /field required/);
  assert.match(describeError(400, JSON.stringify({ detail: { status: 'x', message: 'Output format is Pro only' } })), /Pro only/);
  assert.match(describeError(502, '<html>'), /HTTP 502/);
});

test('missing key gives a clear error', async () => {
  delete process.env.ELEVENLABS_API_KEY;
  try { await assert.rejects(elevenlabs.listVoices(), /ELEVENLABS_API_KEY is not set/); } finally { process.env.ELEVENLABS_API_KEY = KEY; }
});
