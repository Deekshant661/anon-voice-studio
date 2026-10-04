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
