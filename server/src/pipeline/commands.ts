// Pure ffmpeg argument builders. Every one returns an array for spawn(); never a shell string.

export const CLEANUP_FILTER = 'highpass=f=80,afftdn=nf=-25,loudnorm=I=-16:TP=-1.5:LRA=11';

export function normalizeArgs(input: string, out: string, opts: { cleanup?: boolean; rate?: number; seconds?: number } = {}): string[] {
  const args = ['-y', '-i', input];
  if (opts.seconds) args.push('-t', String(opts.seconds));
  args.push('-vn', '-ac', '1', '-ar', String(opts.rate ?? 44100));
  if (opts.cleanup) args.push('-af', CLEANUP_FILTER);
  args.push('-map_metadata', '-1', '-c:a', 'pcm_s16le', out);
  return args;
}

export function audioFilterArgs(input: string, out: string, filter: string): string[] {
  return ['-y', '-i', input, '-af', filter, '-ac', '1', '-ar', '44100', '-map_metadata', '-1', '-c:a', 'pcm_s16le', out];
}

export type BgType = 'image' | 'video';

// Output is cut with -t (the voice duration), not -shortest: x264 lookahead makes -shortest overshoot by ~1.5 s.
export function renderArgs(bg: string, bgType: BgType, voice: string, out: string, seconds: number): string[] {
  const tail = ['-c:a', 'aac', '-b:a', '192k', '-t', seconds.toFixed(3), '-movflags', '+faststart', '-map_metadata', '-1', '-fflags', '+bitexact', '-progress', 'pipe:1', '-nostats', out];
  if (bgType === 'image') {
    return ['-y', '-loop', '1', '-i', bg, '-i', voice, '-map', '0:v', '-map', '1:a',
      '-vf', 'scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,format=yuv420p',
      '-r', '30', '-c:v', 'libx264', '-tune', 'stillimage', '-preset', 'medium', '-crf', '20', ...tail];
  }
  return ['-y', '-stream_loop', '-1', '-i', bg, '-i', voice, '-map', '0:v', '-map', '1:a',
    '-vf', 'scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,fps=30,format=yuv420p',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '21', ...tail];
}

export function silenceDetectArgs(input: string, noiseDb = -35, minSilence = 0.3): string[] {
  return ['-i', input, '-af', `silencedetect=noise=${noiseDb}dB:d=${minSilence},ametadata=mode=print:file=-`, '-f', 'null', '-'];
}

export function sliceArgs(input: string, out: string, start: number, end: number): string[] {
  return ['-y', '-i', input, '-ss', start.toFixed(3), '-to', end.toFixed(3), '-c:a', 'pcm_s16le', '-map_metadata', '-1', out];
}

/** Join chunks that overlap by `xf` seconds in the source, crossfading each seam. */
export function joinArgs(inputs: string[], out: string, xf: number): string[] {
  const args = ['-y', ...inputs.flatMap((f) => ['-i', f])];
  if (inputs.length === 1) return [...args, '-c:a', 'pcm_s16le', '-map_metadata', '-1', out];
  let graph = '';
  let prev = '[0:a]';
  for (let i = 1; i < inputs.length; i++) {
    const label = i === inputs.length - 1 ? '[out]' : `[x${i}]`;
    graph += `${prev}[${i}:a]acrossfade=d=${xf}:c1=tri:c2=tri${label};`;
    prev = label;
  }
  return [...args, '-filter_complex', graph.slice(0, -1), '-map', '[out]', '-c:a', 'pcm_s16le', '-map_metadata', '-1', out];
}

/** Pad with silence or trim so a converted chunk is exactly `seconds` long (providers don't preserve length). */
export function fitArgs(input: string, out: string, seconds: number): string[] {
  return ['-y', '-i', input, '-af', 'apad', '-t', seconds.toFixed(6), '-c:a', 'pcm_s16le', '-map_metadata', '-1', out];
}

// Speech peaks sit near 0 dBTP, so linear loudnorm can't add gain and silently falls back to dynamic
// (measured -15.0 LUFS). Limiting peaks to -8 dBFS first leaves headroom for the linear pass.
const PRE = 'alimiter=limit=0.4:level=false';
const LOUDNORM = 'loudnorm=I=-14:TP=-1.5:LRA=11';

/** Pass 1 of 2-pass loudnorm: prints measured stats as JSON on stderr. */
export function loudnormMeasureArgs(input: string): string[] {
  return ['-i', input, '-af', `${PRE},${LOUDNORM}:print_format=json`, '-f', 'null', '-'];
}

export interface Loudness { input_i: string; input_tp: string; input_lra: string; input_thresh: string; target_offset: string }

/**
 * Final voice track: pass 2 of loudnorm (linear, to -14 LUFS for YouTube), optional pink-noise room tone at -45 dB.
 * Single-pass (dynamic) loudnorm undershoots on speech with pauses (-15.3 measured), hence 2 passes.
 */
export function finalizeArgs(input: string, out: string, m: Loudness, opts: { roomTone?: boolean } = {}): string[] {
  const norm = `${PRE},${LOUDNORM}:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}` +
    `:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true,aresample=44100`;
  const graph = opts.roomTone
    ? `[0:a]${norm}[v];anoisesrc=color=pink:amplitude=0.0056:sample_rate=44100[n];[v][n]amix=inputs=2:duration=first:normalize=0[out]`
    : `[0:a]${norm}[out]`;
  return ['-y', '-i', input, '-filter_complex', graph, '-map', '[out]', '-ac', '1', '-c:a', 'pcm_s16le', '-map_metadata', '-1', out];
}
