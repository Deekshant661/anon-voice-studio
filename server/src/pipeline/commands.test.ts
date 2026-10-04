import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeArgs, renderArgs } from './commands.ts';

test('normalize: mono, 44.1k, metadata stripped, optional trim + cleanup', () => {
  const a = normalizeArgs('in.m4a', 'out.wav', { seconds: 20, cleanup: true });
  assert.deepEqual(a.slice(0, 5), ['-y', '-i', 'in.m4a', '-t', '20']);
  for (const pair of [['-ac', '1'], ['-ar', '44100'], ['-map_metadata', '-1']]) assert.equal(a[a.indexOf(pair[0]) + 1], pair[1]);
  assert.ok(a.includes('-af'));
  assert.ok(!normalizeArgs('i', 'o').includes('-af'));
  assert.equal(a.at(-1), 'out.wav');
});

test('render: user paths are discrete args (no shell), image vs video', () => {
  const evil = 'x.jpg; rm -rf ~';
  const img = renderArgs(evil, 'image', 'v.wav', 'o.mp4', 12.5);
  assert.equal(img[img.indexOf('-loop') + 3], evil);
  assert.ok(img.includes('stillimage') && img.includes('+faststart'));
  assert.equal(img[img.indexOf('-t') + 1], '12.500');
  const vid = renderArgs('g.mp4', 'video', 'v.wav', 'o.mp4', 12.5);
  assert.deepEqual(vid.slice(1, 5), ['-stream_loop', '-1', '-i', 'g.mp4']);
  assert.ok(vid.join(' ').includes('-map 0:v -map 1:a'));
});
