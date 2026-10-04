import { join } from 'node:path';
import type { VoiceProvider } from '../voice/provider.ts';
import { finalizeArgs, fitArgs, joinArgs, loudnormMeasureArgs, silenceDetectArgs, sliceArgs, type Loudness } from './commands.ts';
import { probe, run } from './ffmpeg.ts';

export const XF = 0.03; // crossfade seconds
const MIN_TAIL = 5; // shortest last chunk, seconds

export interface Silence { start: number; end: number }

export function parseSilences(metadataOut: string): Silence[] {
  const out: Silence[] = [];
  let start: number | undefined;
  for (const m of metadataOut.matchAll(/lavfi\.silence_(start|end)=([\d.]+)/g)) {
    if (m[1] === 'start') start = Number(m[2]);
    else if (start !== undefined) { out.push({ start, end: Number(m[2]) }); start = undefined; }
  }
  return out;
}

/**
 * Chunk boundaries: cut at the middle of the longest silence whose midpoint lands in [min, max]
 * seconds after the previous cut. No silence in range => hard cut at max (only happens with
 * minute-long unbroken speech/music). Cuts stay >= MIN_TAIL from the end so no tiny last chunk.
 */
export function planCuts(silences: Silence[], total: number, min = 30, max = 60): number[] {
  const cuts: number[] = [];
  let last = 0;
  while (total - last > max) {
    const options = silences.filter((s) => { const mid = (s.start + s.end) / 2; return mid >= last + min && mid <= Math.min(last + max, total - MIN_TAIL); });
    const best = options.sort((a, b) => (b.end - b.start) - (a.end - a.start))[0];
    const cut = best ? (best.start + best.end) / 2 : Math.min(last + max, total - MIN_TAIL);
    cuts.push(cut);
    last = cut;
  }
  return cuts;
}

/** Convert a long clean WAV through `provider`, chunked at silences, joined with crossfades, loudness-normalized. */
export async function convertLong(
  provider: VoiceProvider, voiceId: string, cleanWav: string, workDir: string, outWav: string,
  opts: { roomTone?: boolean; onChunk?: (done: number, total: number) => void } = {},
): Promise<void> {
  const total = (await probe(cleanWav)).duration;
  const cuts = planCuts(parseSilences(await run('ffmpeg', silenceDetectArgs(cleanWav))), total);
  const bounds = [0, ...cuts, total];
  const converted: string[] = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    // Overlap neighbours by XF so the crossfade preserves total length.
    const start = Math.max(0, bounds[i] - (i > 0 ? XF / 2 : 0));
    const end = Math.min(total, bounds[i + 1] + (i < bounds.length - 2 ? XF / 2 : 0));
    const src = join(workDir, `chunk${i}.wav`);
    const raw = join(workDir, `raw${i}.wav`);
    const dst = join(workDir, `conv${i}.wav`);
    await run('ffmpeg', sliceArgs(cleanWav, src, start, end));
    await provider.convert(src, voiceId, raw);
    await run('ffmpeg', fitArgs(raw, dst, end - start)); // cuts sit mid-silence, so pad/trim is inaudible
    converted.push(dst);
    opts.onChunk?.(i + 1, bounds.length - 1);
  }
  const joined = join(workDir, 'joined.wav');
  await run('ffmpeg', joinArgs(converted, joined, XF));
  const stats = await run('ffmpeg', loudnormMeasureArgs(joined), undefined, true);
  const measured = JSON.parse(stats.slice(stats.lastIndexOf('{'), stats.lastIndexOf('}') + 1)) as Loudness;
  await run('ffmpeg', finalizeArgs(joined, outWav, measured, { roomTone: opts.roomTone }));
}
