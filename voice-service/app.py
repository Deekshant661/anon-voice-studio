"""anon-voice-studio voice service: Seed-VC behind HTTP (GPL-3.0, separate process from the Node server).

GET  /health   -> {"ok": true, "device": ..., "voices": n, ...}
GET  /voices   -> {"voices": [{id, name, description, register, dataset, speaker_id, license, source_url}, ...]}
POST /convert  multipart: audio (file), voice_id, optional diffusion_steps (1-100), pitch_shift (-12..12 semitones)
               -> audio/wav (mono 16-bit, 22.05 kHz), same duration as the input

Run: `uv run uvicorn app:app --host 127.0.0.1 --port 8000` (or `npm run voice` from the repo root).
Privacy: uploads go to a temp file that is deleted after each request; audio content is never logged.
"""
from __future__ import annotations

import io
import json
import logging
import os
import tempfile
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Protocol

import soundfile as sf
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import Response

HERE = Path(__file__).resolve().parent
VOICES_DIR = HERE / "voices"
MAX_UPLOAD_BYTES = int(os.environ.get("MAX_UPLOAD_MB", "200")) * 1024 * 1024
DEFAULT_STEPS = int(os.environ.get("DIFFUSION_STEPS", "15"))
OUT_SR = 22050
log = logging.getLogger("voice-service")

PUBLIC_FIELDS = ("id", "name", "description", "register", "accent", "dataset", "speaker_id", "license", "source_url")


class EngineLike(Protocol):
    device: Any
    v2: Any

    def convert(self, source_path: Path, voice: dict, voices_dir: Path, settings: Any, pitch_shift: float = 0.0) -> Any: ...


def load_voices(voices_dir: Path) -> list[dict]:
    data = json.loads((voices_dir / "voices.json").read_text(encoding="utf-8"))
    voices = data["voices"]
    for v in voices:
        if v.get("engine") != "v2" and not (voices_dir / v["file"]).is_file():
            raise RuntimeError(f"voice {v['id']}: reference clip {v['file']} is missing (run scripts/fetch_voices.py)")
    return voices


def _settings(steps: int):
    # Imported lazily so tests with a fake engine never import torch.
    try:
        from engine import Settings
        return Settings(diffusion_steps=steps)
    except ImportError:  # pragma: no cover
        return {"diffusion_steps": steps}


def create_app(engine: EngineLike | None = None, voices_dir: Path = VOICES_DIR, settings_factory=_settings) -> FastAPI:
    state: dict[str, Any] = {"engine": engine, "voices": load_voices(voices_dir), "error": None}

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        if state["engine"] is None:
            try:
                from engine import Engine
                state["engine"] = Engine()
                eng = state["engine"]
                log.info("models loaded on %s in %.1f s (anonymous voice: %s)", eng.device, eng.load_seconds,
                         "yes" if eng.v2 is not None else f"no ({eng.v2_error or 'disabled'})")
            except Exception as e:  # keep serving /health so the server can show a clear message
                state["error"] = f"{type(e).__name__}: {e}"[:300]
                log.exception("model load failed")
        yield

    app = FastAPI(title="anon-voice-studio voice service", lifespan=lifespan)

    def available() -> list[dict]:
        eng = state["engine"]
        return [v for v in state["voices"] if v.get("engine") != "v2" or (eng is not None and eng.v2 is not None)]

    @app.get("/health")
    def health():
        eng = state["engine"]
        body: dict[str, Any] = {"ok": eng is not None, "voices": len(available())}
        if eng is not None:
            body["device"] = str(eng.device)
            body["anonymousVoice"] = eng.v2 is not None
            body["diffusionSteps"] = DEFAULT_STEPS
        if state["error"]:
            body["error"] = state["error"]
        return body

    @app.get("/voices")
    def voices():
        return {"voices": [{k: v.get(k) for k in PUBLIC_FIELDS} for v in available()]}

    @app.post("/convert")
    def convert(
        audio: UploadFile = File(...),
        voice_id: str = Form(...),
        diffusion_steps: int | None = Form(None),
        pitch_shift: float = Form(0.0),
    ):
        eng = state["engine"]
        if eng is None:
            raise HTTPException(503, state["error"] or "models are still loading")
        voice = next((v for v in available() if v["id"] == voice_id), None)
        if voice is None:
            raise HTTPException(400, f"unknown voice: {voice_id[:40]}")
        steps = DEFAULT_STEPS if diffusion_steps is None else diffusion_steps
        if not 1 <= steps <= 100:
            raise HTTPException(422, "diffusion_steps must be between 1 and 100")
        if not -12 <= pitch_shift <= 12:
            raise HTTPException(422, "pitch_shift must be between -12 and 12 semitones")

        fd, tmp = tempfile.mkstemp(prefix="avs-vc-", suffix=Path(audio.filename or "in.wav").suffix[:8] or ".wav")
        try:
            size = 0
            with os.fdopen(fd, "wb") as f:
                while chunk := audio.file.read(1 << 20):
                    size += len(chunk)
                    if size > MAX_UPLOAD_BYTES:
                        raise HTTPException(413, "audio is too large")
                    f.write(chunk)
            if size == 0:
                raise HTTPException(422, "audio is empty")
            try:
                wav = eng.convert(Path(tmp), voice, voices_dir, settings_factory(steps), pitch_shift=pitch_shift)
            except ValueError as e:
                raise HTTPException(422, str(e)[:200]) from None
            except Exception as e:
                # Message only (no audio, no paths beyond the exception text); full trace stays in the service log.
                log.exception("conversion failed for voice %s", voice_id)
                status = 507 if "out of memory" in str(e).lower() else 500
                raise HTTPException(status, f"conversion failed: {type(e).__name__}: {str(e)[:200]}") from None
        finally:
            try:
                os.remove(tmp)
            except OSError:
                pass
        buf = io.BytesIO()
        sf.write(buf, wav, OUT_SR, subtype="PCM_16", format="WAV")
        return Response(buf.getvalue(), media_type="audio/wav")

    return app


logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
app = create_app() if os.environ.get("VOICE_SERVICE_NO_AUTOLOAD") != "1" else None  # uvicorn app:app
