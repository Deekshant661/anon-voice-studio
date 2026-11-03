# anon-voice-studio

Local web app: voice recording -> AI voice conversion -> 1080p MP4. Full spec: PLAN.md. Status: PROGRESS.md.
**Start here on a new machine/session: WINDOWS_SETUP.md** (setup, how to work, M2 plan, known gotchas).

## Stack
- `web/` React + Vite + TS (proxies `/api` to the server; `vite --host` for phone access)
- `server/` Node + Express 5 + TS, run with `tsx` (no build step)
- `voice-service/` Python 3.10 (uv) FastAPI + Seed-VC (GPL-3.0, kept behind HTTP)
- ffmpeg system binary on PATH (any OS). DSP uses asetrate/atempo so it works without rubberband.
- Cross-platform (Windows/macOS/Linux): build paths with node:path, temp dirs with os.tmpdir(), spawn binaries without a shell, keep npm scripts shell-agnostic (quote globs).

## Commands
- `npm run dev` - server :3001 + web :5173
- `npm run cli -- --audio in.m4a --bg pic.jpg --provider dsp --voice deep --out out.mp4`
- `npm run check` - typecheck + oxlint + tests (node:test)

## Rules
- Voice conversion is the anonymity feature. DSP is a fallback and must be labeled "light disguise - not anonymous" everywhere.
- Target voices: only openly licensed datasets (record dataset, speaker, license in voices.json) or provider library voices. Never a real identifiable person.
- Spawn ffmpeg with argument arrays (`spawn`), never shell strings. Command builders are pure functions returning arrays, and they are unit tested.
- Strip metadata (`-map_metadata -1`) on every output. Never log audio content.
- Provider order (user decision): dsp + elevenlabs first, seedvc last (seedvc = next, on Windows).
- ElevenLabs testing: clips of 20 s or less only; never a full-length recording without asking. Never print/log/commit the API key.
- Workflow: branch per milestone, /review then /qa against the acceptance check, commit, update PROGRESS.md. Push only to origin (private personal repo); merge to main only with the owner's OK.

## Design System
Always read DESIGN.md before making any visual or UI decisions.
All font choices, colors, spacing, and aesthetic direction are defined there.
Do not deviate without explicit user approval.
In QA mode, flag any code that does not match DESIGN.md.
