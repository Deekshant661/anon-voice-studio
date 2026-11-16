# PROGRESS

Plan amendments approved 2026-10-05 (see the end of PLAN.md discussion; summary under Decisions).

## Decisions
- Provider order (user): dsp + elevenlabs first; seedvc last. Default provider: elevenlabs (dsp when no key).
- Local ffmpeg lacks rubberband: DSP presets use asetrate+aresample+atempo. "Deep + formant" preset dropped (needs rubberband).
- ElevenLabs: `POST /v1/speech-to-speech/{voice_id}`, `model_id=eleven_multilingual_sts_v2`, `output_format=wav_44100`, `enable_logging=false`.
- Seed-VC has no Python API: vendor as submodule, load the model once in app.py. Default model V1 `seed-uvit-whisper-small-wavenet` (22.05 kHz). V2 `anonymization_only` is offered as an extra voice; embedding blending skipped.
- Tests: node:test + tsx. Lint: oxlint.

## Milestones
- [x] M0 Setup: `npm run dev` starts both; `/health` returns `{"ok":true}` directly and through the Vite proxy.
- [x] M1 CLI proof (dsp): QA 2026-10-05 - length within 0.03 s, decodes clean, 'deep' pitch ratio measured 0.80, webm+gameplay path OK. Render uses `-t` not `-shortest` (x264 lookahead overshoot ~1.5 s).
- [x] M6 ElevenLabs (branch m6-elevenlabs, stacked on m4-server-api): QA 2026-10-06 against the real API - one 20 s clip converted with Ember, Slate and Fog: each 20.016 s out (6 ms of PCM padding), ~6 s per clip, pitch proxy distinct per voice. 19 unit/integration tests, HTTP layer mocked for the provider.
  - Account is **free tier (10,000 credits)**. `wav_44100` / `pcm_44100` output are Pro-only (API says so), so the provider takes raw `pcm_24000` (lossless) and wraps it as WAV. `enable_logging=false` (zero retention) was accepted.
  - Voices: 6 stock premade voices only (Slate=Brian, Oak=Bill, Fog=George, Drift=River, Wren=Alice, Ember=Jessica), filtered to what the account lists as premade. Anything else is rejected before any API call.
  - Retries: 429/5xx/network, 4 attempts, 1/2/4 s backoff or Retry-After; quota_exceeded is final. Errors map to one sentence and the key is scrubbed from any message.
  - Cost: `GET /api/projects/:id/estimate?provider=` and the render response return `{minutes, credits}` at ~1,000 credits/min (published rate). **Verified** later the same day: 94.9 s converted in total -> 1,583 credits used (the counter just lags by a few minutes).
- [x] M3 Long audio: QA 2026-10-05 on a 32-min speech fixture (44 chunks): length +0.012 s, -14.0 LUFS, peak -2.0 dBFS, 6.5 min on this Mac with dsp. /investigate fixed chunk length drift (fit each chunk) and loudnorm linear->dynamic fallback (alimiter pre-limit). **Listening for seams/dropped words: pending user.**
- [x] M4 Server API + jobs: QA 2026-10-05 against a live server with curl - validation (bad bgType, image-as-video, text-as-audio), 5 previews over SSE, render with progress -> 1080p h264/aac at exact length, download header, originals + preview clip deleted after render (410 on reuse), path traversal 400, delete wipes all, job state survives restart. Review caught a privacy bug: the 20 s original-voice clip outlived the render (fixed + test). Preview parallelism is 2 conversions total.
- [x] M5 Web UI (branch m5-web-ui): QA 2026-10-06 by driving the real app in a headless browser at 390x844 (plus desktop 1280).
  - Design (/design-consultation, direction set by the user, no questions): dark warm "paper at night" neutrals, one lamp-amber accent, Instrument Serif headings, Source Sans 3 UI, JetBrains Mono numbers, 56 px primary buttons pinned to the bottom on phones. Full system in DESIGN.md.
  - /design-html: built as React components in web/src, not a standalone HTML file. Skipped Pretext and contenteditable (a form-style app; CSS handles the text, no new dependency).
  - Flow verified end to end through **real ElevenLabs**: upload m4a + gameplay -> 3 previews (Slate/Oak/Fog) + Original card -> pick and play -> cost note "about 146 credits" -> render -> 1080p MP4, exactly 8.737 s, -14.1 LUFS, download filename anon-voice-video.mp4, original deleted. Also DSP + still image (warning shown in steps 2 and 3, "free"), keep-originals + Delete originals, and "Same as last time" (choose file + 1 tap -> step 3 with the saved voice and background, via the server reusing the last project's background).
  - Previews cost credits, so you pick which voices to preview (3 by default) and the button shows the cost.
  - Bugs found and fixed while driving it: (1) the shortcut showed stale prefs after a render in the same session; (2) relative DATA_DIR resolved to server/data (npm runs from server/), now resolved from the repo root.
  - `npm run dev` serves on the LAN (vite --host); checked http://192.168.225.6:5173 from this Mac. **On your phone: same Wi-Fi, open http://<this Mac's IP>:5173.**
  - oxlint: 2 react(refs) warnings in App.tsx are false positives (handlers that touch the audio ref only on click).
- [~] M2 Seed-VC (branch m2-seedvc, pushed, **not merged: waiting for the owner to listen and OK the merge**): built and checked 2026-11-16 on the Windows laptop (RTX 3050 Laptop, 4 GB VRAM, 16 GB RAM).
  - Speed: 22.6 s clip in **7.7 s at 15 diffusion steps** (11.7 s at 25), peak 1.5 GB VRAM, models load in ~10 s once downloaded. Default is therefore 15 steps (`DIFFUSION_STEPS` / `SEEDVC_DIFFUSION_STEPS`). **Owner still has to judge 15 vs 25 by ear** (`data/fixtures/bench/*_15.wav` vs `*_25.wav`).
  - CLI: `--provider seedvc --voice linnet` on the 20 s clip -> 1080p h264/aac MP4, 22.600 s, 17 s wall time.
  - Long audio: 5 min fixture, 8 chunks, 194 s wall time, output 301.767 s vs 301.744 s source. Envelope compared with the source in 30 s windows: constant 0.05 s lag, no dropouts, loud sample jumps spread evenly (not clustered at the 7 joins). **Listening for seams: pending owner** (`data/fixtures/bench/cli_basalt_5min.mp4`).
  - Web UI driven in a headless browser: Seed-VC listed, 3 previews (Basalt/Moss/Harbor) in ~25 s, pick Moss, render -> 1080p MP4 22.600 s, no console errors, original deleted.
  - Tests: 28 node tests (9 new for `seedvc.ts`, HTTP mocked), 14 pytest tests for the service with a fake engine.
  - Voices: 6 from VCTK 0.92 (CC BY 4.0), register checked by measured median F0. See `voice-service/voices/voices.json`.
  - "Anonymous" (Seed-VC V2) works but peaks at **4.7 GB VRAM**: on this 4 GB card it took 128-168 s for the 20 s clip. So V2 now defaults to on only for GPUs of 7 GB or more (`ENABLE_V2=1` forces it).
  - Decisions: lean V1 loader in `engine.py` instead of seed-vc's `seed_vc_wrapper.py` (that loads the singing model and two vocoders too); venv and model weights live in `%LOCALAPPDATA%\anon-voice-studio\` because the repo is in OneDrive; `FORCE_IPV4=1` in `.env` because IPv6 to huggingface.co is broken on this network; model output is scaled down when it overshoots full scale (it was hard-clipping a few samples).
  - Review 2026-11-16 (3 reviewers: Python service, Node provider, adversarial; a shortened gstack /review). Fixed: real-voice temp uploads now live in one temp dir that is wiped at service start; the Node server deletes `render-*` work dirs left by a crash; error responses carry the exception type only (text can hold local paths); the voice service refuses any request with an `Origin` header (no web page can drive it); 600 s cap per clip and decoding inside the GPU lock; `torch.load(weights_only=True)` for the speaker model; network errors are retried only on connection refused (a dropped connection no longer reruns a long conversion); README said Node 20+ but the scripts need 22.9+. Re-verified after the fixes: 29 node tests, 15 pytest, engine load + convert, CLI render through the live service, 403 on an Origin request, 0 temp files left.
  - Known and not fixed: Hugging Face model downloads are not pinned to a revision, and seed-vc's own loaders use plain `torch.load` (trusting the Plachta/Seed-VC, funasr/campplus, openai/whisper-small and nvidia/bigvgan repos); the web UI does not cancel a stale `/voices` request when you switch provider quickly; killing `npm run voice` on Windows was not checked for an orphaned Python process.
  - Not done: Dockerfile is untested; nobody has listened to any output yet.
  - `.env` now has `DEFAULT_PROVIDER=seedvc`.

- [x] M7 Extras (branch m7-extras), scope cut by the owner 2026-11-16 to **batch mode only** (title card and thumbnail dropped: YouTube offers frames itself; subtitles not wanted).
  - Batch: pick several recordings in step 1; previews use the first one; the chosen voice, background and options apply to all; videos render one after another, each with its own status and Download link. Web-only change (web/src/App.tsx): every recording becomes its own project, later ones copy the background from the first (`bgFrom`), a failed upload deletes the ones already uploaded, and a failed render does not stop the rest.
  - QA in a headless browser: 2 recordings (22.6 s + 8 s) + still image, Seed-VC, 3 previews, Harbor -> "Render 2 videos" -> both 1080p MP4s at 22.600 s and 8.000 s with the image, originals deleted, no console errors. 29 node tests pass.
  - Not built: retry for a single failed recording in a batch (start over instead). The cost hint sums all recordings, so ElevenLabs shows the total credits before rendering.
  - Also: the recording picker now accepts aac, amr, 3gp, ogg, opus, flac and mp4 (owner could not pick a phone recording).
- Owner confirmed 2026-11-16: phone test works end to end with a still picture; 15 vs 25 diffusion steps sound the same, so 15 stays.

## Status 2026-11-16
- M2 is functionally working on `m2-seedvc` (see above). Next: owner listens, then /review + /qa, then ask the owner about merging into main.
- The laptop switched off without warning on 2026-11-15 during a benchmark (also once on 2026-11-10 before any GPU work). Cause unknown. `scripts/bench.py` now appends every step to `data/fixtures/bench/bench.log`, synced to disk.
- RAM is the practical limit: with Chrome and several VS Code windows open there is under 2 GB free and Claude Code kills background jobs. Close them before running the voice service.
- Owner has not yet done the phone test (WINDOWS_SETUP.md section 5).

## Status 2026-11-03
- Code moved to a private personal repo: https://github.com/Deekshant661/anon-voice-studio (commits authored as deekshant661@gmail.com). `main` = all milestones through M5 + M6.
- Next work happens on the owner's **Windows laptop**: see **WINDOWS_SETUP.md** (setup, phone access, M2 Seed-VC plan, gotchas).
- Credits: ElevenLabs free tier, 1,583 of 10,000 used.

## Blockers / next
- Milestone branches were stacked; on 2026-11-03 main was fast-forwarded to m5-web-ui (owner's choice). Going forward: one branch per milestone off main, push to origin, merge only with the owner's OK.

## Listening checklist
| Provider | Voice | Changed? | Natural? | Notes |
|---|---|---|---|---|
| dsp | deep, higher, radio, robotic, muffled | pitch measured, ears pending | - | listen to out-*.mp4 from `npm run cli` |
