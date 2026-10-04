# Anonymous Voice Video Studio

Turns a voice recording into a 1080p MP4 with a converted, unrecognizable voice.

## Prerequisites
- Node.js 20+ and npm
- ffmpeg with libx264 (rubberband optional; without it DSP presets use asetrate/atempo)
- Python 3.10 via `uv` (only for the Seed-VC voice service)
- Optional: `ELEVENLABS_API_KEY`

## Run
```
cp .env.example .env
npm install
npm run dev        # http://localhost:5173 (also on your LAN for phone use)
```
