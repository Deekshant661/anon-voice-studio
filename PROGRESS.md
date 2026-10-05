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
  - Cost: `GET /api/projects/:id/estimate?provider=` and the render response return `{minutes, credits}` at ~1,000 credits/min (published rate). **Unverified:** the account counter still read 0 right after 3 x 20 s, so recheck before relying on it.
- [x] M3 Long audio: QA 2026-10-05 on a 32-min speech fixture (44 chunks): length +0.012 s, -14.0 LUFS, peak -2.0 dBFS, 6.5 min on this Mac with dsp. /investigate fixed chunk length drift (fit each chunk) and loudnorm linear->dynamic fallback (alimiter pre-limit). **Listening for seams/dropped words: pending user.**
- [x] M4 Server API + jobs: QA 2026-10-05 against a live server with curl - validation (bad bgType, image-as-video, text-as-audio), 5 previews over SSE, render with progress -> 1080p h264/aac at exact length, download header, originals + preview clip deleted after render (410 on reuse), path traversal 400, delete wipes all, job state survives restart. Review caught a privacy bug: the 20 s original-voice clip outlived the render (fixed + test). Preview parallelism is 2 conversions total.
- [ ] M5 Web UI
- [ ] M2 Seed-VC

## Blockers / next
- Milestones are stacked branches (m1-cli -> m3-long-audio -> ...); nothing merged to main (global rule: never merge).

## Listening checklist
| Provider | Voice | Changed? | Natural? | Notes |
|---|---|---|---|---|
| dsp | deep, higher, radio, robotic, muffled | pitch measured, ears pending | - | listen to out-*.mp4 from `npm run cli` |
