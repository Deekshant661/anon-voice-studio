import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { run } from '../pipeline/ffmpeg.ts';

const data = mkdtempSync(join(tmpdir(), 'avs-api-'));
process.env.DATA_DIR = data;
const { app } = await import('../app.ts');
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(() => { server.close(); rmSync(data, { recursive: true, force: true }); });

const file = (path: string, type: string) => new Blob([readFileSync(path)], { type });
async function waitJob(id: string) {
  for (;;) {
    const j = await (await fetch(`${base}/api/jobs/${id}`)).json();
    if (j.status === 'done' || j.status === 'error') return j;
    await new Promise((r) => setTimeout(r, 200));
  }
}

test('full flow over HTTP: upload -> previews -> render -> download -> delete', async () => {
  const audio = join(data, 'in.m4a');
  await run('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=f=200:d=25', audio]);

  // rejects a non-media upload
  const bad = new FormData();
  bad.append('audio', new Blob(['not audio']), 'x.mp3');
  assert.equal((await fetch(`${base}/api/projects`, { method: 'POST', body: bad })).status, 400);

  const form = new FormData();
  form.append('audio', file(audio, 'audio/mp4'), 'in.m4a');
  form.append('bgType', 'black');
  const created = await fetch(`${base}/api/projects`, { method: 'POST', body: form });
  assert.equal(created.status, 201);
  const { id } = await created.json();

  const voices = await (await fetch(`${base}/api/voices?provider=dsp`)).json();
  assert.equal(voices.anonymous, false);
  assert.ok(voices.voices.length >= 4);

  // cost shown before rendering: 25 s through ElevenLabs ~ 417 credits; DSP is free
  assert.deepEqual(await (await fetch(`${base}/api/projects/${id}/estimate?provider=elevenlabs`)).json(), { minutes: 0.4, credits: 417 });
  assert.equal((await (await fetch(`${base}/api/projects/${id}/estimate?provider=dsp`)).json()).credits, 0);

  const pv = await fetch(`${base}/api/projects/${id}/previews`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ provider: 'dsp', voiceIds: ['deep', 'higher', 'nope'] }),
  });
  const pj = await waitJob((await pv.json()).jobId);
  assert.equal(pj.status, 'done', pj.error);
  assert.deepEqual(Object.keys(pj.result.files).sort(), ['deep', 'higher']);
  assert.ok(pj.result.errors.nope);
  assert.equal((await fetch(`${base}/api/files/${id}/${pj.result.files.deep}`)).status, 200);

  const rv = await fetch(`${base}/api/projects/${id}/render`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ provider: 'dsp', voiceId: 'deep', roomTone: true }),
  });
  const rvBody = await rv.json();
  assert.deepEqual(rvBody.estimate, { minutes: 0.4, credits: 0 });
  const rj = await waitJob(rvBody.jobId);
  assert.equal(rj.status, 'done', rj.error);
  assert.ok(Math.abs(rj.result.seconds - 25) < 0.2);
  const dl = await fetch(`${base}/api/files/${id}/video.mp4?download=1`);
  assert.equal(dl.status, 200);
  assert.match(dl.headers.get('content-disposition') ?? '', /anon-voice-video\.mp4/);

  // "same as last time": a new project can reuse this project's background
  const again = new FormData();
  again.append('audio', file(audio, 'audio/mp4'), 'in.m4a');
  again.append('bgFrom', id);
  const reused = await fetch(`${base}/api/projects`, { method: 'POST', body: again });
  assert.equal(reused.status, 201);
  const bad2 = new FormData();
  bad2.append('audio', file(audio, 'audio/mp4'), 'in.m4a');
  bad2.append('bgFrom', '00000000-0000-0000-0000-000000000000');
  assert.equal((await fetch(`${base}/api/projects`, { method: 'POST', body: bad2 })).status, 404);

  // privacy: after a render without keepOriginals, no copy of the real voice remains
  assert.equal((await fetch(`${base}/api/files/${id}/original.wav`)).status, 404);
  assert.equal((await fetch(`${base}/api/projects/${id}/render`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ provider: 'dsp', voiceId: 'deep' }),
  })).status, 410);

  assert.equal((await fetch(`${base}/api/files/${id}/..%2Fproject.json`)).status, 400);
  assert.equal((await fetch(`${base}/api/projects/${id}`, { method: 'DELETE' })).status, 204);
  assert.equal((await fetch(`${base}/api/files/${id}/video.mp4`)).status, 404);
});
