# Anonymous Voice Video Studio

A local web app that turns a voice recording into a 1080p YouTube-ready MP4 in which your voice is replaced by a different AI voice (not just pitch-shifted).

**New machine or new session? Start with [WINDOWS_SETUP.md](WINDOWS_SETUP.md).** Status: [PROGRESS.md](PROGRESS.md). Spec: [PLAN.md](PLAN.md). Design: [DESIGN.md](DESIGN.md).

## Prerequisites
- Node.js 22.9+ and npm (the scripts use `--env-file-if-exists`)
- ffmpeg with libx264 on PATH (rubberband optional; DSP presets fall back to asetrate/atempo)
- For the Seed-VC voice service: [uv](https://docs.astral.sh/uv/) (it installs Python 3.10 itself), ideally an NVIDIA GPU (4 GB VRAM is enough)
- Optional: an ElevenLabs API key in `.env`

## Run
```
cp .env.example .env      # Windows: Copy-Item .env.example .env   (then add your key)
npm install
npm run check             # typecheck + lint + tests
git submodule update --init   # Seed-VC source (voice-service/seed-vc)
npm run dev:all           # server + web + Seed-VC voice service (or `npm run dev` without it)
```
`npm run dev:all` = `npm run dev` + `npm run voice`. The first `npm run voice` installs the Python env (~5 GB incl. CUDA PyTorch) and downloads the models (~1.5 GB) into your per-user cache, not the repo: `%LOCALAPPDATA%\anon-voice-studio` on Windows, `~/Library/Caches/anon-voice-studio` on macOS, `~/.cache/anon-voice-studio` on Linux. The web app is at http://localhost:5173, also on your LAN for your phone.
On your phone (same Wi-Fi): `http://<this computer's IP>:5173`. On Windows, allow Node.js through the firewall on Private networks.

CLI: `npm run cli -- --audio in.m4a --bg pic.jpg --provider dsp --voice deep --out out.mp4`

## Voice providers
| Provider | Anonymous? | Cost |
|---|---|---|
| `seedvc` (default in `.env.example`) | yes | free on your own GPU (`npm run voice`) |
| `elevenlabs` | yes | 1,000 credits per minute of audio |
| `dsp` | **no**: light disguise only | free |

## Seed-VC voice service (`voice-service/`)
FastAPI wrapper around [Seed-VC](https://github.com/Plachtaa/seed-vc) (submodule, pinned). Models load once at startup; device is auto-detected (CUDA, then Apple MPS, then CPU).
- `GET /health`, `GET /voices`, `POST /convert` (multipart `audio`, `voice_id`, optional `diffusion_steps`, `pitch_shift`) -> WAV of the same length.
- Voices: 6 reference speakers from the VCTK corpus (CC BY 4.0, see `voice-service/voices/voices.json` for speaker, accent, licence and source; rebuild with `uv run --group tools python scripts/fetch_voices.py`), plus **Anonymous** (Seed-VC V2 with no reference speaker: random timbre and an averaged accent and rhythm; on by default only with an NVIDIA GPU of 8 GB or more, since it needs about 4.7 GB of VRAM).
- Tests: `cd voice-service && uv run pytest` (fake engine, no GPU needed). Benchmark: `uv run python scripts/bench.py <clip.wav>`.
- Rented GPU: `voice-service/Dockerfile` (`docker run --gpus all -p 8000:8000 -v avs-models:/models ...`), then set `VOICE_SERVICE_URL`. It has no auth, so reach it through an SSH tunnel.
- If model downloads fail with "connection reset", set `FORCE_IPV4=1` in `.env` (some networks have a broken IPv6 route to huggingface.co).

## Licences
Seed-VC is GPL-3.0, so `voice-service/` (which imports it) is GPL-3.0 too. It runs as a separate process behind HTTP and is never imported or linked into the Node server or web app. Reference voices: CSTR VCTK Corpus v0.92, Yamagishi, Veaux & MacDonald (2019), doi:10.7488/ds/2645, CC BY 4.0.
