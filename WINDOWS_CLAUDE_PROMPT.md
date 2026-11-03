# Prompt for Claude Code on the Windows laptop

## Before you paste it (do these yourself, about 10 minutes)
1. Install the tools in PowerShell, then close and reopen it:
   `winget install --id Git.Git -e` · `winget install --id OpenJS.NodeJS.LTS -e` · `winget install --id Gyan.FFmpeg -e` · `winget install --id astral-sh.uv -e`
2. Clone the repo: `git clone https://github.com/Deekshant661/anon-voice-studio.git`, then `cd anon-voice-studio`.
3. Create a **new** ElevenLabs API key (elevenlabs.io > Profile > API keys). Run `Copy-Item .env.example .env`, then `notepad .env` and paste the key after `ELEVENLABS_API_KEY=`. Don't paste the key into the Claude chat.
4. Start Claude Code inside the `anon-voice-studio` folder and paste everything below the line.

---

You're continuing an existing project on my Windows laptop. The previous work happened in another session that you can't see, so the repo docs are your only memory.

**What this app is:** a local web app that turns a voice recording from my phone into a 1080p YouTube-ready MP4 in which my voice is replaced by a different AI voice, so nobody can recognize me. I record on my phone, open the app from the phone over home Wi-Fi, pick a background (image, gameplay or black), preview a few AI voices, pick one, and download the video. Real anonymity comes from AI voice conversion; pitch/robot effects (DSP) are only a free fallback and must always be labeled "light disguise, not anonymous".

**Step 1: read before doing anything.** Read these files in full: `WINDOWS_SETUP.md` (start here: goal, status, setup, the M2 plan, gotchas), `PROGRESS.md`, `PLAN.md`, `CLAUDE.md`, `DESIGN.md`. Then summarize back to me in about 10 lines: where the project stands, and what you're about to do.

**Step 2: verify the app works on this Windows machine** (WINDOWS_SETUP.md section 5):
- Check the prerequisites: `node -v` (20+), ffmpeg on PATH with libx264, `uv --version`, and `nvidia-smi`. Tell me whether I have an NVIDIA GPU and how much VRAM.
- Check that `.env` exists and has the keys from `.env.example`. **Never print, log or commit the API key**; only report whether it's set.
- Run `npm install`, then `npm run check` (expect 19 passing tests). The code is meant to be cross-platform. If anything fails on Windows, find the root cause and fix it in the code so it works on every OS (use /investigate if the cause isn't obvious), and don't paper over it.
- Run `npm run dev`. Give me the exact URL to open on my phone (from `ipconfig`) and the firewall step if needed (WINDOWS_SETUP.md section 5).
- Then **stop and let me test on my phone** before you continue.

**Step 3: after I confirm, build M2, the Seed-VC voice service** (WINDOWS_SETUP.md section 6):
- First re-check Seed-VC's current README (https://github.com/Plachtaa/seed-vc) against the facts in section 6.2. Tell me if anything changed.
- Build `voice-service/` (FastAPI, model loaded once at startup, GPU if available), 6 openly licensed reference voices with licence info in `voices.json` (never a real, identifiable person), the `seedvc` provider in the Node server, and its tests. Optionally add V2 "anonymization only" as an extra voice.
- Keep everything cross-platform (Windows, macOS, Linux).
- Acceptance: a 20 s clip converts on GPU in under ~10 s, the CLI and the web UI work with Seed-VC, and all tests pass.

**How to work (my rules):**
- Work on a new branch `m2-seedvc` off `main`. At the end of the milestone, run `/review`, then `/qa` against the acceptance check (actually run it), then commit with a clear message, and update `PROGRESS.md`. Push only to `origin` (my private repo). Ask me before merging into `main`.
- Commits use my personal identity: `git config user.name "Deekshant Tilwani"` and `git config user.email "deekshant661@gmail.com"`.
- **ElevenLabs costs real credits** (1,000 per audio minute; free tier, about 8,400 left). Test it only with clips of 20 s or less, and never run a full-length recording through it without asking me.
- Ask me only about real decisions (GPU or cloud choice, keys, spending credits, M7). Otherwise make a sensible choice, note it in `PROGRESS.md`, and keep going.
- When you finish, update `PROGRESS.md` and `WINDOWS_SETUP.md` so the next session can pick up from the docs alone, push, and give me a short summary of what works, what doesn't, and what's next.
