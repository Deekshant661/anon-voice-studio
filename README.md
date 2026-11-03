# Anonymous Voice Video Studio

A local web app that turns a voice recording into a 1080p YouTube-ready MP4 in which your voice is replaced by a different AI voice (not just pitch-shifted).

**New machine or new session? Start with [WINDOWS_SETUP.md](WINDOWS_SETUP.md).** Status: [PROGRESS.md](PROGRESS.md). Spec: [PLAN.md](PLAN.md). Design: [DESIGN.md](DESIGN.md).

## Prerequisites
- Node.js 20+ and npm
- ffmpeg with libx264 on PATH (rubberband optional; DSP presets fall back to asetrate/atempo)
- For the Seed-VC voice service (M2, not built yet): Python 3.10 via `uv`, ideally an NVIDIA GPU
- Optional: an ElevenLabs API key in `.env`

## Run
```
cp .env.example .env      # Windows: Copy-Item .env.example .env   (then add your key)
npm install
npm run check             # typecheck + lint + tests
npm run dev               # http://localhost:5173, also on your LAN for your phone
```
On your phone (same Wi-Fi): `http://<this computer's IP>:5173`. On Windows, allow Node.js through the firewall on Private networks.

CLI: `npm run cli -- --audio in.m4a --bg pic.jpg --provider dsp --voice deep --out out.mp4`

## Voice providers
| Provider | Anonymous? | Cost |
|---|---|---|
| `elevenlabs` (default) | yes | 1,000 credits per minute of audio |
| `seedvc` | yes | free on your own GPU (not built yet) |
| `dsp` | **no**: light disguise only | free |

## Licences
Seed-VC (when added) is GPL-3.0. It runs as a separate process behind HTTP and is not linked into this app.
