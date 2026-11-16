import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface Job {
  id: string; projectId: string; kind: 'previews' | 'render';
  status: 'queued' | 'running' | 'done' | 'error';
  progress: number; step: string; error?: string; result?: Record<string, unknown>;
  createdAt: string;
}
export type Report = (patch: Partial<Pick<Job, 'progress' | 'step'>>) => void;

const jobs = new Map<string, Job>();
const listeners = new Map<string, Set<(j: Job) => void>>();

function save(job: Job, workRoot: string) {
  const dir = join(workRoot, job.projectId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `job-${job.id}.json`), JSON.stringify(job, null, 2));
  for (const fn of listeners.get(job.id) ?? []) fn(job);
}

/** Load finished/failed jobs from disk after a restart; anything that was mid-run is marked failed. */
export function restore(workRoot: string) {
  mkdirSync(workRoot, { recursive: true });
  for (const p of readdirSync(workRoot)) {
    let files: string[] = [];
    let entries: string[] = [];
    try { entries = readdirSync(join(workRoot, p)); } catch { continue; }
    // A render interrupted by a crash leaves its work dir (cleaned audio + chunks of the real voice) behind.
    for (const d of entries.filter((f) => f.startsWith('render-'))) rmSync(join(workRoot, p, d), { recursive: true, force: true });
    files = entries.filter((f) => /^job-.*\.json$/.test(f));
    for (const f of files) {
      const j = JSON.parse(readFileSync(join(workRoot, p, f), 'utf8')) as Job;
      if (j.status === 'queued' || j.status === 'running') Object.assign(j, { status: 'error', error: 'server restarted' });
      jobs.set(j.id, j);
    }
  }
}

/** FIFO queue with a fixed concurrency (renders: 1, previews: 2). */
export class Queue {
  private running = 0;
  private waiting: (() => void)[] = [];
  constructor(private concurrency: number, private workRoot: string) {}

  submit(projectId: string, kind: Job['kind'], work: (report: Report) => Promise<Job['result']>): Job {
    const job: Job = { id: randomUUID(), projectId, kind, status: 'queued', progress: 0, step: 'Queued', createdAt: new Date().toISOString() };
    jobs.set(job.id, job);
    save(job, this.workRoot);
    const start = async () => {
      this.running++;
      Object.assign(job, { status: 'running' });
      save(job, this.workRoot);
      try {
        const result = await work((patch) => { Object.assign(job, patch); save(job, this.workRoot); });
        Object.assign(job, { status: 'done', progress: 100, step: 'Done', result });
      } catch (e) {
        Object.assign(job, { status: 'error', error: (e as Error).message });
      }
      save(job, this.workRoot);
      this.running--;
      this.waiting.shift()?.();
    };
    if (this.running < this.concurrency) void start(); else this.waiting.push(() => void start());
    return job;
  }
}

export const getJob = (id: string) => jobs.get(id);

export function subscribe(id: string, fn: (j: Job) => void): () => void {
  if (!listeners.has(id)) listeners.set(id, new Set());
  listeners.get(id)!.add(fn);
  return () => listeners.get(id)?.delete(fn);
}
