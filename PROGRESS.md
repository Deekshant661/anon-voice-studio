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
- [ ] M2 Seed-VC: next, on Windows (WINDOWS_SETUP.md section 6)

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
