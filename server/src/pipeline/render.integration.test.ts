import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { dsp } from '../voice/dsp.ts';
import { normalizeArgs, renderArgs } from './commands.ts';
import { probe, run } from './ffmpeg.ts';

test('30 s fixture audio + image -> 1080p h264/aac MP4, right length, no metadata', async () => {
  const w = mkdtempSync(join(tmpdir(), 'avs-test-'));
  try {
    const src = join(w, 'src.m4a'), img = join(w, 'bg.png'), clean = join(w, 'clean.wav'), voice = join(w, 'voice.wav'), out = join(w, 'out.mp4');
    await run('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=30', '-metadata', 'title=SECRET', src]);
    await run('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'color=c=blue:s=640x480', '-frames:v', '1', img]);
    await run('ffmpeg', normalizeArgs(src, clean));
    await dsp.convert(clean, 'deep', voice);
    await run('ffmpeg', renderArgs(img, 'image', voice, out, (await probe(voice)).duration));
    const p = await probe(out);
    assert.ok(Math.abs(p.duration - 30) <= 0.2, `duration ${p.duration}`);
    const v = p.streams.find((s) => s.codec_type === 'video')!;
    assert.deepEqual([v.codec_name, v.width, v.height], ['h264', 1920, 1080]);
    assert.equal(p.streams.find((s) => s.codec_type === 'audio')?.codec_name, 'aac');
    const tags = Object.keys(p.format.tags ?? {});
    assert.ok(!tags.includes('title') && !tags.includes('encoder'), `tags: ${tags}`);
  } finally {
    rmSync(w, { recursive: true, force: true });
  }
});
