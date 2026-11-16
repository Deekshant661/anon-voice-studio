// Start the Seed-VC voice service (voice-service/, Python via uv) on any OS: `npm run voice`.
// - The Python env and model weights go to the per-user cache, not the repo (which may live in OneDrive/iCloud).
// - The ElevenLabs key is removed from the child's environment: the voice service never needs it.
// - Spawned without a shell (argument array), like every other binary in this project.
import { spawn } from 'node:child_process';
import { homedir, platform } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function cacheBase() {
  if (platform() === 'win32') return process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
  if (platform() === 'darwin') return join(homedir(), 'Library', 'Caches');
  return process.env.XDG_CACHE_HOME || join(homedir(), '.cache');
}

const port = (() => {
  try { return new URL(process.env.VOICE_SERVICE_URL || 'http://127.0.0.1:8000').port || '8000'; } catch { return '8000'; }
})();

const env = { ...process.env };
delete env.ELEVENLABS_API_KEY;
env.UV_PROJECT_ENVIRONMENT ||= join(cacheBase(), 'anon-voice-studio', 'venv');
env.MODEL_DIR ||= join(cacheBase(), 'anon-voice-studio', 'models');
env.PYTHONUNBUFFERED = '1';

const args = ['run', '--python', '3.10', 'uvicorn', 'app:app', '--host', '127.0.0.1', '--port', port];
console.log(`[voice] uv ${args.join(' ')}  (env: ${env.UV_PROJECT_ENVIRONMENT})`);
const child = spawn('uv', args, { cwd: join(root, 'voice-service'), env, stdio: 'inherit' });
child.on('error', (e) => {
  console.error(e.code === 'ENOENT' ? '[voice] uv is not installed or not on PATH (see WINDOWS_SETUP.md section 2).' : `[voice] ${e.message}`);
  process.exit(1);
});
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
