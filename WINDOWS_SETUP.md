# Windows setup and handoff

This file lets you, or a fresh Claude Code session, continue the project on the Windows laptop with no memory of the original chat. Read it top to bottom once. Then read `PROGRESS.md` (what's done, with evidence), `PLAN.md` (the original spec) and `CLAUDE.md` (rules for agents).

> **Starting a new Claude Code session on Windows?** Paste this as your first message:
> The full prompt is in `WINDOWS_CLAUDE_PROMPT.md` (copy everything below its line).

---

## 0. What this app is for (the owner's goal)

The owner wants to post videos to YouTube **without anyone recognizing their voice**. The routine they're aiming for:

1. Record a voice note on the phone.
2. Open this app from the phone, over home Wi-Fi, on the laptop running it.
3. Pick a background: a still image, a looping gameplay clip, or a black screen.
4. Hear 20-second previews of the recording in a few different AI voices, and pick one.
5. The app re-speaks the **whole** recording in that voice and renders a 1080p MP4.
6. Download it and upload it to YouTube by hand.

After the first time, "Same as last time" makes this **choose a file plus one tap**.

**Key principles (from PLAN.md):**
- **Real anonymity means AI voice conversion**: the same words re-spoken in a different voice. Pitch and robot effects keep your accent and rhythm and can be partly reversed, so they're only a free fallback, always labeled "light disguise, not anonymous".
- Runs **locally**: no accounts, no cloud hosting, no auto-upload to YouTube.
- **Privacy:** the original recording is deleted after rendering (unless you choose to keep it), no audio is logged, and all metadata is stripped from outputs.
- **Legal:** AI target voices come only from stock/library voices or openly licensed datasets, never a real, identifiable person.
- **Cost:** prefer free (Seed-VC on your own GPU); ElevenLabs is the paid, high-quality option.

**Plan of record:** M0 scaffold, M1 CLI, M2 Seed-VC, M3 long audio, M4 server, M5 web UI, M6 ElevenLabs, M7 extras. The full spec is in `PLAN.md`. Built in this order so far: M0, M1, M3, M4, M6, M5. **M2 is next**, then M7 only if the owner asks.

---

## 1. Where the project stands (as of 2026-11-03)

| Milestone | Status |
|---|---|
| M0 Scaffold | done |
| M1 CLI with DSP effects | done |
| M3 Long audio (silence chunking, crossfade, -14 LUFS) | done, tested on a 32-min file |
| M4 Server API + job queue | done |
| M6 ElevenLabs provider | done, tested against the real API |
| M5 Web UI (phone-first) | done, tested in a headless browser. **Not yet tried on a real phone.** |
| **M2 Seed-VC voice service** | **built and working on branch `m2-seedvc` (2026-11-16), not merged.** Left: owner listens, `/review`, `/qa`. See section 6.6 |
| M7 Extras | **batch mode built** on branch `m7-extras` (2026-11-16); title card, thumbnail and subtitles dropped by the owner |

`main` contains everything. The `m1-cli` ... `m5-web-ui` branches are the milestone history and can be ignored.

**Why Seed-VC matters:** the ElevenLabs account is on the **free tier: 10,000 credits, about 8,400 left**. Voice conversion costs **1,000 credits per minute of audio** (verified against the account), so roughly 8 minutes of video in total. Seed-VC is free to run on your own GPU.

**Licence check before monetizing:** confirm on ElevenLabs' pricing page whether the free plan allows commercial use or requires attribution. Not verified here.

---

## 2. Install the prerequisites (Windows 10/11)

Open **PowerShell** (not as admin unless a step says so).

```powershell
# Git, Node 22 LTS, ffmpeg (full build), uv (Python manager)
winget install --id Git.Git -e
winget install --id OpenJS.NodeJS.LTS -e
winget install --id Gyan.FFmpeg -e
winget install --id astral-sh.uv -e
```

Close and reopen PowerShell so PATH updates, then check:

```powershell
git --version
node -v            # must be v20 or newer
ffmpeg -version | Select-Object -First 1
ffmpeg -hide_banner -encoders | Select-String libx264      # must print a line
ffmpeg -hide_banner -filters  | Select-String "rubberband|loudnorm|afftdn"
uv --version
nvidia-smi         # prints your NVIDIA GPU + driver if you have one; needed for fast Seed-VC
```

- If `libx264` is missing, the ffmpeg you got is not the full build. Reinstall `Gyan.FFmpeg` (not `Gyan.FFmpeg.Essentials`).
- `rubberband` is optional on every OS: the DSP presets use `asetrate`/`atempo`.
- If `nvidia-smi` is "not recognized", the laptop has no NVIDIA GPU or no driver. Seed-VC will still run on CPU, just slowly (section 6).

---

## 3. Get the code

```powershell
cd $HOME
gh auth login            # optional; or let Git Credential Manager prompt you in the browser
git clone https://github.com/Deekshant661/anon-voice-studio.git
cd anon-voice-studio
git config user.name  "Deekshant Tilwani"
git config user.email "deekshant661@gmail.com"     # personal email, not the work one
```

The repo is **private** on your personal account `Deekshant661`. Only push to this remote.

---

## 4. Create `.env` (secrets never go in git)

```powershell
Copy-Item .env.example .env
notepad .env
```

Fill in:

| Key | Value |
|---|---|
| `ELEVENLABS_API_KEY` | Your key from elevenlabs.io > Profile > API keys. Creating a **new** key for this PC is simplest; the old one lives only on the work Mac. Never paste it into a chat, commit it, or print it in a terminal. |
| `ELEVENLABS_MODEL_ID` | `eleven_multilingual_sts_v2` (leave as is) |
| `DEFAULT_PROVIDER` | `elevenlabs` (switch to `seedvc` once M2 works) |
| `DATA_DIR` | `./data` (relative paths resolve from the repo root) |
| `VOICE_SERVICE_URL` | `http://localhost:8000` (where the Seed-VC service will listen) |

`.env` and `data/` are gitignored. Check with `git status` before every commit: neither should ever appear.

---

## 5. Verify the existing app on this machine

```powershell
npm install
npm run check      # typecheck + oxlint + tests; expect 19 passing tests (2 known oxlint warnings, see section 8)
npm run dev        # server on :3001, web on :5173
```

Open http://localhost:5173.

**On your phone (same Wi-Fi):**
1. Find the PC's address with `ipconfig`: the "IPv4 Address" under your Wi-Fi adapter, e.g. `192.168.1.23`.
2. Open `http://192.168.1.23:5173` on the phone.
3. If it won't load, Windows Firewall is blocking it. When Windows asks about Node.js, allow it on **Private networks**. Or, in an admin PowerShell:
   `New-NetFirewallRule -DisplayName "anon-voice-studio dev" -Direction Inbound -Protocol TCP -LocalPort 5173 -Action Allow -Profile Private`
   Your Wi-Fi network must be set to **Private** (Settings > Network > Wi-Fi > your network).

**First real test (free):** record 20-30 s on the phone, upload it, choose Black screen, choose **Simple effects** (DSP), preview, render, download. Then repeat once with **ElevenLabs** (a 30 s clip costs about 500 credits: previews about 3 x 20 s plus the render). Listen for seams or dropped words, and note the result in `PROGRESS.md` under "Listening checklist".

CLI alternative, no UI:
`npm run cli -- --audio C:\path\in.m4a --bg C:\path\pic.jpg --provider dsp --voice deep --out out.mp4`

---

## 6. Next job: M2, the Seed-VC voice service

### 6.1 What to build

```
voice-service/
  app.py            FastAPI: GET /health, GET /voices, POST /convert (multipart: audio, voice_id, optional diffusion_steps, pitch_shift) -> WAV
  pyproject.toml    uv project pinned to Python 3.10
  seed-vc/          git submodule: https://github.com/Plachtaa/seed-vc (pin a commit)
  voices/           6 reference clips (10-30 s each) + voices.json
  Dockerfile        CUDA base image, for running on a rented GPU later
server/src/voice/seedvc.ts   VoiceProvider that calls VOICE_SERVICE_URL; register it in server/src/voice/index.ts
```

### 6.2 Facts already verified (2026-10-05) against the Seed-VC README; re-check, it changes

- **There is no Python API**, only CLI scripts (`inference.py` for V1, `inference_v2.py` for V2) plus Gradio apps. Calling the CLI per request would reload the model every time. So `app.py` must **import the same model-loading and inference functions `inference.py` uses, load once at startup, and keep the model in memory**. Read `inference.py` to find them.
- **Model:** use V1 `seed-uvit-whisper-small-wavenet` (22,050 Hz, 98M params, meant for offline speech conversion). Others: V1 44.1 kHz (singing), V2 `hubert-bsqvae-small`.
- **V1 parameter names:** `diffusion_steps` (default 25; 4-10 = faster), `length_adjust` (1.0), `inference_cfg_rate` (0.7), `f0_condition` (False for speech), `auto_f0_adjust`, `semi_tone_shift`, `fp16` (True). Map the API's `pitch_shift` to `semi_tone_shift`.
- **V2 has `anonymization_only`**: it converts to a non-specific voice with no reference clip. If it fits in GPU memory, offer it as a 7th voice, "Anonymous (V2)". That replaces the "blended voices" idea in PLAN.md section 5.
- Reference clips: 1-30 s. Python 3.10 recommended. Windows is supported.
- Device: auto-detect in order `cuda` (NVIDIA), `mps` (Apple Silicon), `cpu`, so the service runs on any OS.
- **Licence: Seed-VC is GPL-3.0.** Fine for personal use. Keep it as a separate process behind HTTP (never import it into the Node server) and note this in the README.

### 6.3 Target voices: legal rules (non-negotiable)

- Never a real, identifiable person's voice: no celebrities, streamers or friends.
- Use only openly licensed speech datasets. Candidates: **LibriTTS-R** and **VCTK**, both published under **CC BY 4.0**. Verify the licence on the dataset page at download time.
- In `voices/voices.json`, record for each voice: `id`, friendly `name`, `description`, `dataset`, `speaker_id`, `license`, `source_url`.
- 6 voices: 3 lower-register and 3 higher-register, varied accents. Use friendly names, but don't reuse the ElevenLabs names (Slate, Oak, Fog, Drift, Wren, Ember).

### 6.4 Setup sketch (adjust to what the README says)

```powershell
cd voice-service
git submodule add https://github.com/Plachtaa/seed-vc seed-vc
uv init --python 3.10
uv add fastapi uvicorn python-multipart
# install seed-vc's own requirements into this env; for CUDA, install the torch build matching `nvidia-smi`'s CUDA version
# (see pytorch.org "Get Started" for the right index URL), e.g.:
#   uv pip install torch torchaudio --index-url https://download.pytorch.org/whl/cu121
uv run uvicorn app:app --host 127.0.0.1 --port 8000
```

### 6.5 Acceptance check (from PLAN.md)

- A 20 s clip converts on GPU in **under ~10 s**. On CPU it only needs to finish; record the time.
- `npm run cli -- --audio in.m4a --bg pic.jpg --provider seedvc --voice <id>` produces a correct MP4.
- The web UI shows Seed-VC in the provider selector, and previews and render work.
- Unit tests for `seedvc.ts` with the HTTP layer mocked (copy the pattern in `server/src/voice/elevenlabs.test.ts`).
- Then set `DEFAULT_PROVIDER=seedvc` in `.env`.

### 6.6 What was built (2026-11-16) and how to run it

Results are in PROGRESS.md under M2. To run it on this laptop:

```powershell
git submodule update --init          # once, fetches voice-service/seed-vc
npm run dev:all                      # server :3001 + web :5173 + voice service :8000
npm run voice                        # or the voice service alone
```

- First start downloads about 1.8 GB of models into `%LOCALAPPDATA%\anon-voice-studio\models`; the Python env is in `...\anon-voice-studio\venv`. Neither is in the repo (it lives in OneDrive).
- Check it: `http://127.0.0.1:8000/health` should say `"device":"cuda"`.
- Benchmark: from `voice-service/`, `uv run python scripts/bench.py ..\data\fixtures\speech20.wav --steps 15 --voices basalt,linnet`. Every step is appended to `data\fixtures\bench\bench.log`. Set `UV_PROJECT_ENVIRONMENT` and `MODEL_DIR` to the two folders above first (`npm run voice` does this for you).
- Test audio: `uv run --group tools python scripts/fetch_voices.py --fixtures` rebuilds the voices and writes `data/fixtures/speech20.wav` and `speech5min.wav`.
- Differences from 6.2: seed-vc now ships a Python class (`seed_vc_wrapper.py`), but it also loads the 44 kHz singing model, so `engine.py` loads only the V1 speech path. V2 needs a reference clip path even in anonymization mode (any clip; it is ignored). Seed-VC imports `descript-audio-codec` and `matplotlib`, which its inference path needs.

---

## 7. How to work (the owner's rules for this project)

1. One branch per milestone (e.g. `m2-seedvc`), branched from `main`.
2. At the end of each milestone: run `/review`, then `/qa` against that milestone's acceptance check (actually run it, don't assume), then commit with a clear message, then update `PROGRESS.md`.
3. If something breaks and the cause isn't obvious, use `/investigate`. Don't guess.
4. Push only to `origin` (the private personal repo). Merging into `main` needs the owner's OK.
5. **Cost rule:** test ElevenLabs only with clips of 20 s or less. Never run a full-length recording through ElevenLabs without asking first.
6. Ask the owner only for real decisions: keys, GPU/cloud choice, M7.

---

## 8. Gotchas already paid for (don't rediscover them)

- **`-shortest` makes videos ~1.5 s too long** with x264. Render cuts at the exact voice duration with `-t` instead (`renderArgs` in `server/src/pipeline/commands.ts`).
- **Voice providers don't preserve length.** Each converted chunk is padded or trimmed back to its source length (`fitArgs`). Without this a 32-min file came out 0.72 s short.
- **Single-pass `loudnorm` misses the target** (-15 LUFS), and linear 2-pass silently falls back to dynamic when speech peaks leave no headroom. The fix is an `alimiter` before both passes. Now lands at -14.0 LUFS.
- **ElevenLabs free tier:** `wav_44100` / `pcm_44100` output is Pro-only. The provider requests `pcm_24000` and wraps it as WAV. The account credit counter lags a few minutes.
- `DATA_DIR` resolves from the repo root (npm workspaces run the server from `server/`).
- The test script's glob is quoted so Node expands it (works in Windows `cmd`).
- oxlint shows 2 `react(refs)` warnings in `web/src/App.tsx`. They're false positives: the handlers touch the audio ref only on click.
- Tests generate their own fixtures with ffmpeg (`-f lavfi -i sine=...`), so they run on any OS. For manual tests, use a real phone recording.
- **This laptop (RTX 3050, 4 GB VRAM, 16 GB RAM):** Seed-VC V1 uses 1.5 GB VRAM and is fast. V2 ("Anonymous") needs 4.7 GB, spills into shared memory and takes over 2 minutes per 20 s, so it is off by default below 7 GB.
- **Free RAM before starting the voice service:** aim for 5 GB. Chrome and extra VS Code windows take it all, and Claude Code then kills background jobs.
- **huggingface.co over IPv6 is broken on this network** (connection reset). `FORCE_IPV4=1` in `.env` fixes it. Large downloads also drop midway; rerunning resumes them.
- **New PowerShell calls don't see winget-installed tools** (ffmpeg, uv, bun) until PATH is re-read from the registry, or a new terminal is opened.
- **The web UI selects `DEFAULT_PROVIDER` at step 2.** When testing with a browser, make sure ElevenLabs is not the selected provider before pressing "Generate previews", or it spends credits.
- gstack on this machine has no `/investigate`; use `superpowers:systematic-debugging`. `/browse` uses gstack's headless browser on Windows.
- The laptop has switched off without warning twice (2026-11-10, 2026-11-15). Keep it plugged in for long renders and commit before heavy GPU runs.

---

## 9. Other open items

- [ ] Owner: test on a real phone (section 5) and listen to a long render for seams.
- [ ] Owner: decide on a paid ElevenLabs plan vs relying on Seed-VC, and check the licence.
- [ ] M2 Seed-VC: owner listens to `data/fixtures/bench/` (15 vs 25 steps, 5-min seams), then `/review`, `/qa`, then ask about merging `m2-seedvc` into `main`.
- [ ] M2: build and run the Dockerfile once (untested).
- [ ] Clear old test outputs from `data/` whenever you like (they're gitignored).
- [ ] M7 extras: only after the owner confirms M5 works for them.
