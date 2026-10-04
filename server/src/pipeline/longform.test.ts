import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSilences, planCuts } from './longform.ts';

test('parseSilences pairs start/end, ignores a dangling start', () => {
  const out = 'frame:1\nlavfi.silence_start=1.5\nframe:2\nlavfi.silence_end=2.25\nlavfi.silence_start=9\n';
  assert.deepEqual(parseSilences(out), [{ start: 1.5, end: 2.25 }]);
});

test('planCuts: short audio is one chunk', () => {
  assert.deepEqual(planCuts([], 59), []);
});

test('planCuts: cuts in the middle of the longest silence in the window', () => {
  const s = [{ start: 20, end: 21 }, { start: 35, end: 35.4 }, { start: 50, end: 52 }, { start: 95, end: 96 }];
  assert.deepEqual(planCuts(s, 130), [51, 95.5]);
});

test('planCuts: no silence => hard cut every max seconds, all chunks <= max', () => {
  const cuts = planCuts([], 200);
  assert.deepEqual(cuts, [60, 120, 180]);
});

test('planCuts: never leaves a tiny last chunk', () => {
  assert.deepEqual(planCuts([{ start: 40, end: 41 }, { start: 60.8, end: 61 }], 61), [40.5]);
});
