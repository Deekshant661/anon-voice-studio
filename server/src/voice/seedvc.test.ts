import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, mock, test } from 'node:test';
import { getProvider, providerIds } from './index.ts';
import { describeError, retry, seedvc } from './seedvc.ts';

retry.baseMs = 1;

process.env.VOICE_SERVICE_URL = 'http://voice.test:8000/';
const dir = mkdtempSync(join(tmpdir(), 'avs-svc-'));
const input = join(dir, 'in.wav');
writeFileSync(input, Buffer.from('RIFF-fake-input'));
after(() => rmSync(dir, { recursive: true, force: true }));

type Reply = { status: number; body?: BodyInit; headers?: Record<string, string> } | 'network';
let calls: { url: string; init: RequestInit }[] = [];
function replies(...rs: Reply[]) {
  calls = [];
  mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = rs[Math.min(calls.length - 1, rs.length - 1)];
    if (r === 'network') throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
    return new Response(r.body ?? null, { status: r.status, headers: r.headers });
  });
}
beforeEach(() => mock.restoreAll());
const wav = Buffer.from('RIFF....WAVEfmt converted');
const ok: Reply = { status: 200, body: wav, headers: { 'content-type': 'audio/wav' } };

test('registered first, as an anonymous (AI) provider', () => {
  assert.equal(providerIds()[0], 'seedvc');
  assert.equal(getProvider('seedvc').anonymous, true);
  assert.equal(getProvider('seedvc').creditsPerMinute, undefined, 'free: no credit estimate');
});

test('convert: posts multipart audio + voice_id to /convert and writes the WAV', async () => {
  replies(ok);
  const out = join(dir, 'ok.wav');
  await seedvc.convert(input, 'basalt', out);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://voice.test:8000/convert', 'trailing slash in VOICE_SERVICE_URL is tolerated');
  assert.equal(calls[0].init.method, 'POST');
  const form = calls[0].init.body as FormData;
  assert.ok(form.get('audio') instanceof Blob);
  assert.equal(await (form.get('audio') as Blob).text(), 'RIFF-fake-input');
  assert.equal(form.get('voice_id'), 'basalt');
  assert.equal(form.get('diffusion_steps'), null, 'service default unless SEEDVC_DIFFUSION_STEPS is set');
  assert.deepEqual(readFileSync(out), wav);
});

test('convert: SEEDVC_DIFFUSION_STEPS is forwarded', async () => {
  process.env.SEEDVC_DIFFUSION_STEPS = '10';
  try {
    replies(ok);
    await seedvc.convert(input, 'moss', join(dir, 'steps.wav'));
    assert.equal((calls[0].init.body as FormData).get('diffusion_steps'), '10');
  } finally { delete process.env.SEEDVC_DIFFUSION_STEPS; }
});

test('convert: retries while the service is starting (network error, 503), then succeeds', async () => {
  replies('network', { status: 503, body: JSON.stringify({ detail: 'models are still loading' }) }, ok);
  await seedvc.convert(input, 'basalt', join(dir, 'retry.wav'));
  assert.equal(calls.length, 3);
});

test('convert: service down gives a clear "start it" message after 4 attempts', async () => {
  replies('network');
  const err = (await seedvc.convert(input, 'basalt', join(dir, 'down.wav')).catch((e: Error) => e)) as Error;
  assert.equal(calls.length, 4);
  assert.match(err.message, /not reachable at http:\/\/voice\.test:8000.*npm run voice/);
});

test('convert: 4xx/500 are final (no retry) with the service detail', async () => {
  replies({ status: 500, body: JSON.stringify({ detail: 'conversion failed: RuntimeError: boom' }) });
  await assert.rejects(seedvc.convert(input, 'basalt', join(dir, 'x.wav')), /HTTP 500\): conversion failed: RuntimeError: boom/);
  assert.equal(calls.length, 1);
  replies({ status: 400, body: JSON.stringify({ detail: 'unknown voice: nope' }) });
  await assert.rejects(seedvc.convert(input, 'nope', join(dir, 'y.wav')), /That Seed-VC voice is not available/);
  assert.equal(calls.length, 1);
});

test('convert: rejects a non-audio response', async () => {
  replies({ status: 200, body: '<html>', headers: { 'content-type': 'text/html' } });
  await assert.rejects(seedvc.convert(input, 'basalt', join(dir, 'h.wav')), /instead of audio/);
});

test('listVoices: maps the service voices to {id, name, description}', async () => {
  replies({ status: 200, body: JSON.stringify({ voices: [
    { id: 'basalt', name: 'Basalt', description: 'Low and calm', license: 'CC BY 4.0', speaker_id: 'p226' },
    { id: 'anonymous', name: 'Anonymous', description: null },
  ] }), headers: { 'content-type': 'application/json' } });
  const v = await seedvc.listVoices();
  assert.deepEqual(v, [
    { id: 'basalt', name: 'Basalt', description: 'Low and calm' },
    { id: 'anonymous', name: 'Anonymous', description: '' },
  ]);
  assert.equal(calls[0].url, 'http://voice.test:8000/voices');
});

test('describeError: loading, out of memory, unknown status', () => {
  assert.match(describeError(503, JSON.stringify({ detail: 'models are still loading' })), /still loading.*Try again/);
  assert.match(describeError(507, '{}'), /out of GPU memory/);
  assert.equal(describeError(502, '<html>'), 'Seed-VC voice service error (HTTP 502).');
});
