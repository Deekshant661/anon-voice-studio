import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { getJob, Queue, restore, subscribe, type Report } from '../jobs/queue.ts';
import { normalizeArgs, renderArgs, type BgType } from '../pipeline/commands.ts';
import { probe, run } from '../pipeline/ffmpeg.ts';
import { convertLong } from '../pipeline/longform.ts';
import { getProvider, providerIds } from '../voice/index.ts';

// Relative DATA_DIR is resolved from the repo root, not the cwd (npm workspaces run the server from server/).
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const DATA = resolve(ROOT, process.env.DATA_DIR ?? 'data');
const dirs = { uploads: join(DATA, 'uploads'), work: join(DATA, 'work'), outputs: join(DATA, 'outputs') };
for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
restore(dirs.work);

const MB = 1024 * 1024;
const DEFAULT_PROVIDER = process.env.DEFAULT_PROVIDER || 'elevenlabs';
const upload = multer({ dest: join(dirs.uploads, '_incoming'), limits: { fileSize: 2048 * MB, files: 2 } });
const renders = new Queue(1, dirs.work);
const previews = new Queue(1, dirs.work); // each preview job converts 2 voices at once => 2 total (plan: GPU limit 2)
const ID = /^[0-9a-f-]{36}$/;
const NAME = /^[\w.-]+$/;

interface Project { id: string; audio: string; background: string; bgType: BgType; duration: number }

const projectFile = (id: string) => join(dirs.work, id, 'project.json');
function loadProject(id: string): Project | undefined {
  if (!ID.test(id) || !existsSync(projectFile(id))) return undefined;
  return JSON.parse(readFileSync(projectFile(id), 'utf8'));
}
const fail = (res: Response, code: number, error: string) => { res.status(code).json({ error }); };

/** Remove every copy of the speaker's real voice: the upload, the preview source clip and the served original. */
function deleteOriginals(project: Project) {
  rmSync(project.audio, { force: true });
  rmSync(join(dirs.work, project.id, 'preview-src.wav'), { force: true });
  rmSync(join(dirs.outputs, project.id, 'original.wav'), { force: true });
}
const GONE = 'original recording was deleted; upload it again';

/** ffprobe-based validation: returns the probe or a reason it was rejected. */
async function check(path: string, want: 'audio' | 'image' | 'video') {
  try {
    const p = await probe(path);
    const types = new Set(p.streams.map((s) => s.codec_type));
    if (want === 'audio' && !types.has('audio')) return 'no audio stream';
    if (want !== 'audio' && !types.has('video')) return 'not an image or video';
    if (want === 'video' && !(p.duration > 0.5)) return 'video too short or unreadable';
    if (want === 'image' && p.duration > 0.5) return 'that looks like a video; choose the video tab';
    return p;
  } catch { return 'unreadable file'; }
}

export const api = Router();

api.post('/projects', upload.fields([{ name: 'audio', maxCount: 1 }, { name: 'background', maxCount: 1 }]), async (req: Request, res: Response) => {
  const files = (req.files ?? {}) as Record<string, Express.Multer.File[]>;
  const audio = files.audio?.[0];
  const bg = files.background?.[0];
  const bgType = String(req.body.bgType ?? 'black') as BgType | 'black';
  const cleanupTmp = () => { for (const f of [audio, bg]) if (f) rmSync(f.path, { force: true }); };
  try {
    if (!audio) return fail(res, 400, 'audio file required');
    if (audio.size > 500 * MB) return fail(res, 413, 'audio over 500 MB');
    if (!['image', 'video', 'black'].includes(bgType)) return fail(res, 400, 'bgType must be image, video or black');
    // "Same as last time": reuse a previous project's background instead of uploading it again.
    const from = req.body.bgFrom ? loadProject(String(req.body.bgFrom)) : undefined;
    if (req.body.bgFrom && (!from || !existsSync(from.background))) return fail(res, 404, 'previous background is gone; pick it again');
    if (bgType !== 'black' && !bg && !from) return fail(res, 400, 'background file required');
    const a = await check(audio.path, 'audio');
    if (typeof a === 'string') return fail(res, 400, `audio: ${a}`);
    if (bg && bgType !== 'black' && !from) {
      const b = await check(bg.path, bgType);
      if (typeof b === 'string') return fail(res, 400, `background: ${b}`);
    }
    const id = randomUUID();
    const up = join(dirs.uploads, id);
    mkdirSync(up, { recursive: true });
    mkdirSync(join(dirs.work, id), { recursive: true });
    const audioPath = join(up, `audio${extname(audio.originalname).replace(/[^\w.]/g, '').slice(0, 6)}`);
    renameSync(audio.path, audioPath);
    let bgPath = join(up, 'background.png');
    if (from) {
      bgPath = join(up, basename(from.background));
      copyFileSync(from.background, bgPath);
    } else if (bgType === 'black') {
      await run('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'color=c=black:s=1920x1080', '-frames:v', '1', bgPath]);
    } else {
      bgPath = join(up, `background${extname(bg!.originalname).replace(/[^\w.]/g, '').slice(0, 6)}`);
      renameSync(bg!.path, bgPath);
    }
    const finalType: BgType = from ? from.bgType : bgType === 'black' ? 'image' : bgType;
    const project: Project = { id, audio: audioPath, background: bgPath, bgType: finalType, duration: a.duration };
    writeFileSync(projectFile(id), JSON.stringify(project, null, 2));
    res.status(201).json({ id, duration: a.duration, bgType: project.bgType });
  } finally {
    cleanupTmp();
  }
});

api.get('/voices', async (req, res) => {
  const id = String(req.query.provider ?? DEFAULT_PROVIDER);
  try {
    const p = getProvider(id);
    res.json({ provider: p.id, anonymous: p.anonymous, voices: await p.listVoices() });
  } catch (e) { fail(res, 400, (e as Error).message); }
});

api.get('/providers', (_req, res) => {
  res.json({ default: DEFAULT_PROVIDER, providers: providerIds().map((id) => ({ id, anonymous: getProvider(id).anonymous, creditsPerMinute: getProvider(id).creditsPerMinute ?? 0 })) });
});

api.post('/projects/:id/previews', (req, res) => {
  const project = loadProject(req.params.id);
  if (!project) return fail(res, 404, 'project not found');
  if (!existsSync(project.audio)) return fail(res, 410, GONE);
  const { provider = DEFAULT_PROVIDER, voiceIds } = req.body ?? {};
  let p;
  try { p = getProvider(String(provider)); } catch (e) { return fail(res, 400, (e as Error).message); }
  if (!Array.isArray(voiceIds) || voiceIds.length === 0 || voiceIds.length > 8 || !voiceIds.every((v) => typeof v === 'string' && NAME.test(v))) {
    return fail(res, 400, 'voiceIds: 1-8 voice id strings');
  }
  const out = join(dirs.outputs, project.id);
  mkdirSync(out, { recursive: true });
  const job = previews.submit(project.id, 'previews', async (report: Report) => {
    report({ step: 'Preparing clip', progress: 5 });
    const src = join(dirs.work, project.id, 'preview-src.wav');
    await run('ffmpeg', normalizeArgs(project.audio, src, { cleanup: true, seconds: 20 }));
    copyFileSync(src, join(out, 'original.wav'));
    const files: Record<string, string> = {};
    const errors: Record<string, string> = {};
    let done = 0;
    const queue = [...voiceIds] as string[];
    const worker = async () => {
      for (let v = queue.shift(); v; v = queue.shift()) {
        const name = `preview-${p.id}-${v}.wav`;
        try { await p.convert(src, v, join(out, name)); files[v] = name; } catch (e) { errors[v] = (e as Error).message; }
        report({ step: `Converting previews ${++done}/${voiceIds.length}`, progress: 5 + (95 * done) / voiceIds.length });
      }
    };
    await Promise.all([worker(), worker()]); // ponytail: fixed 2-way parallelism per job, make it per-provider if a provider needs 1
    if (Object.keys(files).length === 0) throw new Error(`all previews failed: ${Object.values(errors)[0]}`);
    return { original: 'original.wav', files, errors };
  });
  res.status(202).json({ jobId: job.id });
});

/** Rough cost of a full render, shown before spending credits. Previews are excluded (20 s per voice). */
function estimate(project: Project, providerId: string) {
  const minutes = Math.round((project.duration / 60) * 10) / 10;
  const perMin = getProvider(providerId).creditsPerMinute;
  return { minutes, credits: perMin ? Math.ceil((project.duration / 60) * perMin) : 0 };
}

api.get('/projects/:id/estimate', (req, res) => {
  const project = loadProject(req.params.id);
  if (!project) return fail(res, 404, 'project not found');
  try { res.json(estimate(project, String(req.query.provider ?? DEFAULT_PROVIDER))); } catch (e) { fail(res, 400, (e as Error).message); }
});

api.post('/projects/:id/render', (req, res) => {
  const project = loadProject(req.params.id);
  if (!project) return fail(res, 404, 'project not found');
  if (!existsSync(project.audio)) return fail(res, 410, GONE);
  const { provider = DEFAULT_PROVIDER, voiceId, roomTone = false, cleanup = true, keepOriginals = false } = req.body ?? {};
  let p;
  try { p = getProvider(String(provider)); } catch (e) { return fail(res, 400, (e as Error).message); }
  if (typeof voiceId !== 'string' || !NAME.test(voiceId)) return fail(res, 400, 'voiceId required');
  const job = renders.submit(project.id, 'render', async (report: Report) => {
    const work = join(dirs.work, project.id, `render-${Date.now()}`);
    mkdirSync(work, { recursive: true });
    const out = join(dirs.outputs, project.id);
    mkdirSync(out, { recursive: true });
    try {
      report({ step: 'Preparing audio', progress: 2 });
      const clean = join(work, 'clean.wav');
      await run('ffmpeg', normalizeArgs(project.audio, clean, { cleanup: Boolean(cleanup) }));
      const voice = join(work, 'voice.wav');
      await convertLong(p, voiceId, clean, work, voice, {
        roomTone: Boolean(roomTone),
        onChunk: (d, t) => report({ step: `Converting voice ${d}/${t} chunks`, progress: 5 + (75 * d) / t }),
      });
      report({ step: 'Rendering video', progress: 80 });
      const seconds = (await probe(voice)).duration;
      const name = 'video.mp4';
      await run('ffmpeg', renderArgs(project.background, project.bgType, voice, join(out, name), seconds),
        (s) => report({ progress: 80 + Math.min(19, (19 * s) / seconds) }));
      if (!keepOriginals) deleteOriginals(project);
      return { file: name, seconds };
    } finally {
      rmSync(work, { recursive: true, force: true }); // clean.wav + chunks never outlive the job
    }
  });
  res.status(202).json({ jobId: job.id, estimate: estimate(project, p.id) });
});

api.get('/jobs/:jobId', (req, res) => {
  const j = getJob(req.params.jobId);
  if (!j) return fail(res, 404, 'job not found');
  res.json(j);
});

api.get('/jobs/:jobId/events', (req, res) => {
  const j = getJob(req.params.jobId);
  if (!j) return fail(res, 404, 'job not found');
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
  const send = (x: typeof j) => {
    res.write(`data: ${JSON.stringify(x)}\n\n`);
    if (x.status === 'done' || x.status === 'error') res.end();
  };
  send(j);
  const off = subscribe(j.id, send);
  req.on('close', off);
});

api.get('/files/:projectId/:name', (req, res) => {
  const { projectId, name } = req.params;
  if (!ID.test(projectId) || !NAME.test(name)) return fail(res, 400, 'bad path');
  const file = join(dirs.outputs, projectId, basename(name));
  if (!existsSync(file) || !statSync(file).isFile()) return fail(res, 404, 'not found');
  if (req.query.download) res.attachment(name === 'video.mp4' ? 'anon-voice-video.mp4' : name);
  res.sendFile(file);
});

/** Delete just the original upload (keeps the finished video). */
api.delete('/projects/:id/originals', (req, res) => {
  const project = loadProject(req.params.id);
  if (!project) return fail(res, 404, 'project not found');
  deleteOriginals(project);
  res.status(204).end();
});

api.delete('/projects/:id', (req, res) => {
  if (!ID.test(req.params.id)) return fail(res, 400, 'bad id');
  for (const d of Object.values(dirs)) rmSync(join(d, req.params.id), { recursive: true, force: true });
  res.status(204).end();
});
