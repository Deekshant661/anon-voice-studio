// Regression: providers that don't preserve chunk length made 32-min output 0.72 s short;
// single-pass loudnorm landed at -15.3 LUFS instead of -14. Found by /investigate 2026-10-05.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { VoiceProvider } from '../voice/provider.ts';
import { probe, run } from './ffmpeg.ts';
import { convertLong } from './longform.ts';

// Drops 40 ms off every chunk, like a real model or atempo at EOF.
const lossy: VoiceProvider = {
  id: 'lossy', anonymous: true, listVoices: async () => [],
  convert: async (i, _v, o) => { await run('ffmpeg', ['-y', '-i', i, '-af', 'atrim=start=0.04', o]); },
};

test('convertLong keeps total length and hits -14 LUFS with a lossy provider', async () => {
  const w = mkdtempSync(join(tmpdir(), 'avs-reg-'));
  try {
    const src = join(w, 'src.wav'), out = join(w, 'out.wav');
    // 200 s of tone with 1 s gaps every 10 s => 4 chunks, quiet (-30 dB) so loudnorm must work.
    await run('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=f=180:d=200', '-af', "volume=0.03,volume=enable='gt(mod(t,10),9)':volume=0",
      '-ac', '1', '-ar', '44100', src]);
    await convertLong(lossy, 'x', src, w, out);
    assert.ok(Math.abs((await probe(out)).duration - 200) < 0.05, `duration ${(await probe(out)).duration}`);
    const stats = await run('ffmpeg', ['-i', out, '-af', 'ebur128=metadata=1,ametadata=mode=print:key=lavfi.r128.I:file=-', '-f', 'null', '-']);
    const integrated = Number([...stats.matchAll(/lavfi\.r128\.I=(-?[\d.]+)/g)].at(-1)![1]);
    assert.ok(Math.abs(integrated + 14) <= 0.5, `loudness ${integrated} LUFS`);
  } finally {
    rmSync(w, { recursive: true, force: true });
  }
});
