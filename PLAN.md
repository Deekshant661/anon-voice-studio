# PLAN.md — Anonymous Voice Video Studio

> **For Claude Code:** This is the full build plan. Read it all before writing code. Work milestone by milestone, verify each acceptance check before moving on, and keep a running `PROGRESS.md`. Ask the user only when a decision below is marked **[USER DECISION]**; otherwise make a sensible choice, note it in `PROGRESS.md`, and keep going. The user prefers autonomous, high-output execution with minimal interruption.

---

## 1. Goal

A local web app that turns a raw voice recording into a YouTube-ready video in which the speaker's voice is **not recognizable**.

**User flow:**
1. Upload a voice recording (m4a / mp3 / wav / webm, from phone or PC).
2. Choose a background: a **still image** or a **gameplay video** (looped).
3. The app generates **~20-second previews in 4–6 different voices**.
4. The user listens and picks one.
5. The app converts the **full recording** into that voice.
6. The app renders a **1080p MP4** (background + converted voice).
7. The user downloads it and posts it to YouTube.

**Why voice conversion, not effects:** pitch/formant/robot effects keep the speaker's accent, rhythm, and habits and can be partly reversed. The core of this app is **AI voice conversion** (re-speaking the same words in a different voice). Simple DSP effects are included only as a free, no-GPU fallback, and the UI must label them "light disguise — not anonymous."

### Non-goals for v1
- No accounts, auth, or cloud hosting (runs locally).
- No direct YouTube upload (manual upload is fine).
- No subtitles, thumbnails, or title cards (see Milestone 7, optional).
- Nothing related to the user's separate future "Jarvis" project.

---

## 2. Architecture

```
┌──────────────────┐     HTTP      ┌──────────────────────┐     HTTP      ┌──────────────────────────┐
│ web/ (React+Vite)│ ───────────▶  │ server/ (Node+Express)│ ───────────▶ │ voice-service/ (Python)  │
│ upload, previews │ ◀───────────  │ jobs, ffmpeg, files   │ ◀─────────── │ FastAPI + Seed-VC        │
└──────────────────┘   SSE/poll    └──────────────────────┘               └──────────────────────────┘
                                          │
                                          ▼
                                   ffmpeg (system binary)
```

- **web/** — React + Vite + TypeScript. Plain CSS or Tailwind. Mobile-friendly, because the user often records on their phone.
- **server/** — Node.js + Express + TypeScript. Handles uploads (multer), the job queue (in-memory is fine for v1), ffmpeg orchestration, and serving the downloads.
- **voice-service/** — Python 3.10+ FastAPI wrapping the voice conversion engine. Runs on the user's machine if it has a GPU, or on a rented GPU (RunPod / Vast.ai / Modal) with `VOICE_SERVICE_URL` pointed at it.
- **Storage:** local `data/` folder. No database needed in v1; job state lives in JSON files.

### Voice engine: pluggable providers
Define one interface in `server/src/voice/provider.ts`:

```ts
interface VoiceProvider {
  id: string;                       // "seedvc" | "elevenlabs" | "dsp"
  listVoices(): Promise<Voice[]>;   // { id, name, description, sampleUrl? }
  convert(inputWav: string, voiceId: string, outWav: string): Promise<void>;
}
```

Implement three providers, in this order:

| Provider | Cost | Quality / anonymity | Needs |
|---|---|---|---|
| `dsp` | Free | Low — light disguise only | ffmpeg with rubberband |
| `seedvc` (**default**) | Free (GPU time) | High | voice-service + GPU (CPU works but is slow) |
| `elevenlabs` | Paid per minute | High | `ELEVENLABS_API_KEY` (Speech-to-Speech / Voice Changer API) |

**[USER DECISION]** Default provider. The plan assumes `seedvc`. If the user has no GPU access yet, build `dsp` + `elevenlabs` first and add `seedvc` afterward.

---

## 3. Repo layout

```
anon-voice-studio/
├── PLAN.md                  # this file
├── PROGRESS.md              # Claude Code keeps this updated
├── CLAUDE.md                # short project rules for future sessions (see §10)
├── .env.example
├── web/                     # React + Vite
├── server/                  # Express API + ffmpeg pipeline
│   └── src/
│       ├── routes/
│       ├── pipeline/        # normalize, chunk, render
│       ├── voice/           # provider.ts, dsp.ts, seedvc.ts, elevenlabs.ts
│       └── jobs/
├── voice-service/           # FastAPI + Seed-VC
│   ├── app.py
│   ├── requirements.txt
│   └── voices/              # target reference clips + voices.json
├── scripts/
│   └── cli.ts               # end-to-end CLI (Milestone 1)
└── data/                    # gitignored: uploads/, work/, outputs/
```

---

## 4. Processing pipeline

All intermediate audio is **mono, 44.1 kHz (or the model's native rate), 16-bit WAV**.

1. **Normalize the input.**
   `ffmpeg -i input -ac 1 -ar 44100 -map_metadata -1 work/clean.wav`
2. **Light cleanup** (optional toggle, on by default): high-pass, light noise reduction, loudness normalization.
   `-af "highpass=f=80,afftdn=nf=-25,loudnorm=I=-16:TP=-1.5:LRA=11"`
3. **Previews:** cut the first ~20 s (`-t 20`), then convert it with each candidate voice in parallel (limit concurrency to 2 on a GPU).
4. **Full conversion:**
   - Split long audio at silences into ~30–60 s chunks (use `silencedetect`; never cut mid-word).
   - Convert each chunk, then concatenate the results with a 20–50 ms crossfade.
   - Run `loudnorm` again on the result (target −14 LUFS for YouTube).
5. **Optional room tone:** mix a very quiet noise bed under the voice (−45 dB) so the AI voice sounds less sterile. This is a toggle.
6. **Render the video** (1920×1080, 30 fps, H.264 + AAC, `-movflags +faststart`, `-map_metadata -1`).

   **Still image:**
   ```
   ffmpeg -loop 1 -i bg.jpg -i voice.wav \
     -vf "scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,format=yuv420p" \
     -r 30 -c:v libx264 -tune stillimage -preset medium -crf 20 \
     -c:a aac -b:a 192k -shortest -movflags +faststart -map_metadata -1 out.mp4
   ```

   **Gameplay (looped, its audio discarded):**
   ```
   ffmpeg -stream_loop -1 -i gameplay.mp4 -i voice.wav \
     -map 0:v -map 1:a \
     -vf "scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,fps=30,format=yuv420p" \
     -c:v libx264 -preset medium -crf 21 \
     -c:a aac -b:a 192k -shortest -movflags +faststart -map_metadata -1 out.mp4
   ```

7. **Privacy cleanup:** after a successful render, delete the original upload and `clean.wav` unless the user ticks "keep originals." Never log audio content. Strip metadata from every output (`-map_metadata -1`).

### DSP provider presets (fallback only)
Use the ffmpeg `rubberband` filter (verify that `ffmpeg -filters | grep rubberband` returns a result; if not, fall back to `asetrate` + `atempo`). Ship about 5 presets, for example: Deep (pitch 0.80), Higher (1.22), Deep + formant shift, Radio (bandpass + light distortion), Robotic (`afftfilt` / `aecho` combo). Label them all "not anonymous."

---

## 5. Seed-VC voice service

- Repo: `https://github.com/Plachtaa/seed-vc` (zero-shot voice conversion, no per-voice training needed). **Read its README first** and use its current inference API and recommended settings; don't assume argument names.
- `voice-service/app.py` (FastAPI):
  - `GET /health`
  - `GET /voices` → reads `voices/voices.json`
  - `POST /convert` (multipart: `audio`, `voice_id`, optional `diffusion_steps`, `pitch_shift`) → returns a WAV
- Load the model once at startup and keep it in memory. Auto-detect `cuda` / `mps` / `cpu`.
- Provide a `Dockerfile` (CUDA base image) so the service can run on a rented GPU, plus a `README` section with one-command run instructions.

### Target voice library (important: legal and ethical)
- **Never** use a real, identifiable person's voice without permission. That rules out celebrities, streamers, and anyone else.
- Source reference clips (10–30 s each) only from **openly licensed speech datasets** such as LibriTTS-R or VCTK. Record each clip's dataset, speaker ID, and **license** in `voices.json`, and only use datasets whose license allows this use.
- Better for anonymity: create a few **blended voices** by averaging speaker embeddings, or by using different speakers per preset, so the output voice belongs to no single real person. If Seed-VC doesn't support blending directly, skip it in v1 and note it in `PROGRESS.md`.
- Ship 6 voices to start: 3 lower-register and 3 higher-register, with different accents and timbres. Give them friendly names ("Ember", "Slate", and so on).

---

## 6. Server API (Express)

```
POST /api/projects                 multipart: audio, background (image|video), bgType
GET  /api/voices?provider=seedvc   list voices
POST /api/projects/:id/previews    body: { provider, voiceIds[] }  → starts preview job
POST /api/projects/:id/render      body: { provider, voiceId, roomTone, cleanup }
GET  /api/jobs/:jobId              status, progress %, current step, error
GET  /api/jobs/:jobId/events       SSE progress stream (optional; polling is fine)
GET  /api/files/:projectId/:name   serve preview WAVs and the final MP4
DELETE /api/projects/:id           wipe all files
```

- Upload limits: audio up to 500 MB, background video up to 2 GB. Validate files with `ffprobe` and reject anything that isn't audio or video.
- Run ffmpeg with `child_process.spawn` (never a shell string with user input), and parse `-progress pipe:1` for percentages.
- Jobs: a simple in-memory queue with concurrency 1 for renders and 2 for previews. Persist job JSON to `data/work/<id>/job.json` so a restart can show the final state.

---

## 7. Frontend (React + Vite)

One page, three steps:

1. **Upload:** drop zone for the recording; background picker (image or video tab) with a thumbnail preview; a "Use a black screen" quick option (generate a 1920×1080 black PNG).
2. **Pick a voice:** the provider selector (DSP shows the "light disguise" warning), then **"Generate previews."** Show cards with a play button, the voice name, and a short description. One tap selects a card. Include an "Original (for comparison)" card that plays the raw clip; it is never selectable for rendering.
3. **Render and download:** toggles for room tone and cleanup, a progress bar with step labels ("Converting voice 3/12 chunks…", "Rendering video…"), then a video player, a **Download MP4** button, and a "Delete originals" button.

Extras:
- Remember the last-used voice and background in `localStorage` with a "Same as last time" shortcut, so regular posting takes two taps.
- It must work well on a phone browser over the local network (`vite --host`).

---

## 8. Milestones and acceptance checks

**M0: Setup**
- Monorepo scaffolded, `.env.example`, README with prerequisites (Node 20+, Python 3.10+, ffmpeg with libx264 and rubberband).
- ✅ `npm run dev` starts web and server; `/health` responds.

**M1: CLI proof (do this first, before any UI)**
- `scripts/cli.ts --audio in.m4a --bg pic.jpg --provider dsp --voice deep` → `out.mp4`.
- ✅ The output plays, video length equals audio length (±0.2 s), and the voice is audibly changed.

**M2: Seed-VC service**
- FastAPI service, 6 licensed reference voices, `/convert` working.
- ✅ A 20 s clip converts on GPU in under ~10 s (on CPU it just needs to complete); the CLI works with `--provider seedvc`.

**M3: Long audio**
- Silence-based chunking, crossfade join, loudness normalization.
- ✅ A 15-minute recording converts with no audible seams, no dropped words, and the right total length.

**M4: Server API + jobs**
- All endpoints from §6, progress reporting, file cleanup.
- ✅ The full flow works via curl/HTTP tests.

**M5: Web UI**
- The three-step flow from §7.
- ✅ The user can go from upload to downloaded MP4 on their phone browser without touching the terminal.

**M6: ElevenLabs provider (optional)**
- Use the Speech-to-Speech / Voice Changer endpoint from the **current** ElevenLabs docs, with voices listed from their API.
- ✅ Same acceptance as M2, with the provider switchable in the UI.

**M7: Nice-to-haves (only after the user confirms M5 works)**
- Auto subtitles (Whisper → SRT → burn-in toggle), a simple title card for the first 3 s, a thumbnail generator from the background image, and a batch mode for several recordings.

---

## 9. Quality and testing

- Unit tests: the ffmpeg command builders (pure functions that return argument arrays) and the chunk/silence splitting logic.
- Integration test: a 30 s fixture audio file + fixture image → MP4. Assert duration, resolution, codecs, and that no metadata is present (via `ffprobe`).
- Add an `npm run check` that runs the linter, type checks, and tests.
- A manual listening checklist goes in `PROGRESS.md` for each provider.

---

## 10. Instructions for Claude Code (how to work)

1. **Start in plan mode.** Read this file, then propose any changes to the plan before coding. Keep changes minimal unless something is wrong or outdated (model APIs change, so verify Seed-VC and ElevenLabs details against their current docs).
2. **Create `CLAUDE.md`** with the short version of these rules: the stack, the commands, "voice conversion is the anonymity feature; DSP is a labeled fallback," "only openly licensed target voices," and "spawn ffmpeg with argument arrays, never shell strings."
3. **Work milestone by milestone.** Commit after each one with a clear message, and update `PROGRESS.md` (what was done, decisions made, what's next, any blockers).
4. **Verify by running things.** Generate small fixture files (a sine tone or a short TTS sample) and actually run ffmpeg and the tests. Don't just assume the code works.
5. **Use subagents where they help:** one to read the Seed-VC repo and summarize its inference API, one to write tests while the main session builds features.
6. **Use the skills and plugins the user has installed.** At the start, check which skills, plugins, and MCP servers are available in this Claude Code setup. A frontend/design skill, if present, should be used for the web UI (M5). Nothing external such as Google Drive or Notion is required for this project.
7. **Stop and ask the user only for:** the default provider [USER DECISION], GPU access details (local vs. which cloud), API keys, and confirmation before M7.

---

## 11. Prerequisites checklist (for the user)

- [ ] Node.js 20+ and npm
- [ ] Python 3.10+
- [ ] ffmpeg with libx264 and rubberband (`ffmpeg -filters | grep rubberband`)
- [ ] A GPU for Seed-VC: an NVIDIA card locally, or a RunPod / Vast.ai / Modal account
- [ ] (Optional) An ElevenLabs API key
- [ ] A few test recordings, a background image, and a gameplay clip that you have the rights to use on YouTube
