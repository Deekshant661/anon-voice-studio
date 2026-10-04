// End-to-end: npm run cli -- --audio in.m4a --bg pic.jpg --provider dsp --voice deep [--bg-type image|video] [--out out.mp4]
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { normalizeArgs, renderArgs, type BgType } from '../server/src/pipeline/commands.ts';
import { probe, run } from '../server/src/pipeline/ffmpeg.ts';
import { convertLong } from '../server/src/pipeline/longform.ts';
import { getProvider } from '../server/src/voice/index.ts';

const { values: a } = parseArgs({ options: {
  audio: { type: 'string' }, bg: { type: 'string' }, 'bg-type': { type: 'string' },
  provider: { type: 'string', default: 'dsp' }, 'room-tone': { type: 'boolean', default: false }, voice: { type: 'string' }, out: { type: 'string', default: 'out.mp4' },
} });
if (!a.audio || !a.bg || !a.voice) throw new Error('need --audio, --bg, --voice');
const bgType = (a['bg-type'] ?? (/\.(mp4|mov|mkv|webm)$/i.test(a.bg) ? 'video' : 'image')) as BgType;
if (bgType !== 'image' && bgType !== 'video') throw new Error('--bg-type must be image or video');

const work = mkdtempSync(join(tmpdir(), 'avs-'));
try {
  const clean = join(work, 'clean.wav');
  const voice = join(work, 'voice.wav');
  console.log('normalizing…');
  await run('ffmpeg', normalizeArgs(a.audio, clean, { cleanup: true }));
  console.log(`converting (${a.provider}/${a.voice})…`);
  await convertLong(getProvider(a.provider!), a.voice, clean, work, voice, {
    roomTone: a['room-tone'], onChunk: (d, t) => console.log(`  chunk ${d}/${t}`),
  });
  console.log('rendering…');
  await run('ffmpeg', renderArgs(a.bg, bgType, voice, a.out!, (await probe(voice)).duration));
  console.log(`done: ${a.out}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
