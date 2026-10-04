import { spawn } from 'node:child_process';

/** Run ffmpeg/ffprobe with an argument array. onProgress gets out_time in seconds (needs `-progress pipe:1`). */
/** Resolves with stdout, or the stderr tail when `stderr` is set (for filters that report there, e.g. loudnorm). */
export function run(bin: 'ffmpeg' | 'ffprobe', args: string[], onProgress?: (seconds: number) => void, stderr = false): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, ['-hide_banner', ...args]);
    let out = '';
    let err = '';
    p.stdout.on('data', (d: Buffer) => {
      const s = d.toString();
      out += s;
      if (onProgress) for (const m of s.matchAll(/out_time_us=(\d+)/g)) onProgress(Number(m[1]) / 1e6);
    });
    p.stderr.on('data', (d: Buffer) => { err = (err + d.toString()).slice(-4000); });
    p.on('error', reject);
    p.on('close', (code) => code === 0 ? resolve(stderr ? err : out) : reject(new Error(`${bin} exited ${code}: ${err.trim().split('\n').slice(-3).join(' | ')}`)));
  });
}

export async function probe(file: string): Promise<{ duration: number; streams: { codec_type: string; codec_name: string; width?: number; height?: number }[]; format: { tags?: Record<string, string> } }> {
  const json = JSON.parse(await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]));
  return { duration: Number(json.format.duration), streams: json.streams, format: json.format };
}
