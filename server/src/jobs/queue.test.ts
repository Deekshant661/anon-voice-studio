import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { restore } from './queue.ts';

const root = mkdtempSync(join(tmpdir(), 'avs-queue-'));
after(() => rmSync(root, { recursive: true, force: true }));

test('restore: removes render work dirs left by a crash, keeps everything else', () => {
  const stale = join(root, 'project-1', 'render-1700000000000');
  mkdirSync(stale, { recursive: true });
  writeFileSync(join(stale, 'clean.wav'), 'real voice');
  writeFileSync(join(root, 'project-1', 'preview.wav'), 'kept');
  restore(root);
  assert.equal(existsSync(stale), false);
  assert.equal(existsSync(join(root, 'project-1', 'preview.wav')), true);
});
