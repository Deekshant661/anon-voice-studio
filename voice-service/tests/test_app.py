"""HTTP contract of the voice service with a fake engine (no torch, no GPU, no weights)."""
from __future__ import annotations

import io
import json
import os
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

os.environ["VOICE_SERVICE_NO_AUTOLOAD"] = "1"
from fastapi.testclient import TestClient  # noqa: E402

import app as service  # noqa: E402
from audio import match_length  # noqa: E402

SR = 22050


class FakeEngine:
    device = "cpu"

    def __init__(self, v2=True, fail: Exception | None = None):
        self.v2 = object() if v2 else None
        self.fail = fail
        self.calls: list[tuple] = []

    def convert(self, source_path, voice, voices_dir, settings, pitch_shift=0.0):
        assert Path(source_path).is_file()
        self.calls.append((voice["id"], settings, pitch_shift, Path(source_path)))
        if self.fail:
            raise self.fail
        data, sr = sf.read(source_path)
        return np.zeros(int(len(data) / sr * SR), dtype=np.float32)


@pytest.fixture()
def voices_dir(tmp_path: Path) -> Path:
    sf.write(tmp_path / "basalt.flac", np.zeros(SR, dtype=np.float32), SR)
    (tmp_path / "voices.json").write_text(json.dumps({"voices": [
        {"id": "basalt", "name": "Basalt", "description": "Low", "register": "lower", "file": "basalt.flac",
         "dataset": "VCTK", "speaker_id": "p226", "license": "CC BY 4.0", "source_url": "https://x", "utterances": ["a"]},
        {"id": "anonymous", "name": "Anonymous", "description": "Avg", "engine": "v2", "file": None},
    ]}))
    return tmp_path


def wav_bytes(seconds=1.0, sr=44100) -> bytes:
    buf = io.BytesIO()
    sf.write(buf, np.zeros(int(seconds * sr), dtype=np.float32), sr, format="WAV")
    return buf.getvalue()


def client(voices_dir, engine) -> TestClient:
    return TestClient(service.create_app(engine=engine, voices_dir=voices_dir, settings_factory=lambda s: {"steps": s}))


def test_health_and_voices_list_public_fields(voices_dir):
    with client(voices_dir, FakeEngine()) as c:
        h = c.get("/health").json()
        assert h["ok"] is True and h["voices"] == 2 and h["anonymousVoice"] is True
        v = c.get("/voices").json()["voices"]
        assert [x["id"] for x in v] == ["basalt", "anonymous"]
        assert v[0]["license"] == "CC BY 4.0" and v[0]["speaker_id"] == "p226"
        assert "file" not in v[0] and "utterances" not in v[0]


def test_anonymous_voice_hidden_when_v2_unavailable(voices_dir):
    with client(voices_dir, FakeEngine(v2=False)) as c:
        assert [x["id"] for x in c.get("/voices").json()["voices"]] == ["basalt"]
        r = c.post("/convert", files={"audio": ("a.wav", wav_bytes())}, data={"voice_id": "anonymous"})
        assert r.status_code == 400


def test_convert_returns_wav_and_deletes_the_upload(voices_dir):
    eng = FakeEngine()
    with client(voices_dir, eng) as c:
        r = c.post("/convert", files={"audio": ("a.wav", wav_bytes(2.0))},
                   data={"voice_id": "basalt", "diffusion_steps": "10", "pitch_shift": "-2"})
    assert r.status_code == 200 and r.headers["content-type"] == "audio/wav"
    data, sr = sf.read(io.BytesIO(r.content))
    assert sr == SR and abs(len(data) / sr - 2.0) < 0.01
    voice_id, settings, pitch, tmp = eng.calls[0]
    assert (voice_id, settings, pitch) == ("basalt", {"steps": 10}, -2.0)
    assert not tmp.exists(), "temp upload must be deleted"


def test_default_steps_used_when_not_given(voices_dir):
    eng = FakeEngine()
    with client(voices_dir, eng) as c:
        assert c.post("/convert", files={"audio": ("a.wav", wav_bytes())}, data={"voice_id": "basalt"}).status_code == 200
    assert eng.calls[0][1] == {"steps": service.DEFAULT_STEPS}


@pytest.mark.parametrize("data,status", [
    ({"voice_id": "nope"}, 400),
    ({"voice_id": "basalt", "diffusion_steps": "0"}, 422),
    ({"voice_id": "basalt", "pitch_shift": "13"}, 422),
    ({}, 422),
])
def test_validation(voices_dir, data, status):
    with client(voices_dir, FakeEngine()) as c:
        assert c.post("/convert", files={"audio": ("a.wav", wav_bytes())}, data=data).status_code == status


def test_empty_audio_rejected(voices_dir):
    with client(voices_dir, FakeEngine()) as c:
        assert c.post("/convert", files={"audio": ("a.wav", b"")}, data={"voice_id": "basalt"}).status_code == 422


def test_engine_errors_map_to_status_and_still_clean_up(voices_dir):
    eng = FakeEngine(fail=RuntimeError("CUDA out of memory. Tried to allocate"))
    with client(voices_dir, eng) as c:
        r = c.post("/convert", files={"audio": ("a.wav", wav_bytes())}, data={"voice_id": "basalt"})
    # Type only: exception text can hold local paths, so it stays in the service log.
    assert r.status_code == 507 and r.json()["detail"] == "conversion failed: RuntimeError"
    assert not eng.calls[0][3].exists()
    eng = FakeEngine(fail=ValueError("audio is shorter than 0.1 s"))
    with client(voices_dir, eng) as c:
        assert c.post("/convert", files={"audio": ("a.wav", wav_bytes())}, data={"voice_id": "basalt"}).status_code == 422


def test_missing_reference_clip_fails_fast(voices_dir):
    (voices_dir / "basalt.flac").unlink()
    with pytest.raises(RuntimeError, match="reference clip"):
        service.create_app(engine=FakeEngine(), voices_dir=voices_dir)


def test_shipped_voices_json_is_complete():
    """Every shipped reference voice records dataset, speaker, licence and source; 3 lower + 3 higher."""
    voices = json.loads((Path(service.__file__).parent / "voices" / "voices.json").read_text())["voices"]
    ref = [v for v in voices if v.get("engine") != "v2"]
    assert len(ref) == 6
    assert sorted(v["register"] for v in ref) == ["higher"] * 3 + ["lower"] * 3
    for v in ref:
        for k in ("id", "name", "description", "dataset", "speaker_id", "license", "source_url", "file"):
            assert v.get(k), f"{v.get('id')}: missing {k}"
        assert v["license"] == "CC BY 4.0"
        assert (Path(service.__file__).parent / "voices" / v["file"]).is_file()
    banned = {"slate", "oak", "fog", "drift", "wren", "ember"}  # ElevenLabs names in this app
    assert not banned & {v["name"].lower() for v in voices}


def test_match_length_pads_trims_and_stretches():
    n = SR * 2
    assert len(match_length(np.ones(n - 100, dtype=np.float32), n)) == n          # pad
    assert len(match_length(np.ones(n + 100, dtype=np.float32), n)) == n          # trim
    t = np.linspace(0, 2.6, int(SR * 2.6), dtype=np.float32)
    long = np.sin(2 * np.pi * 220 * t).astype(np.float32)                        # 30 % too long
    out = match_length(long, n)
    assert len(out) == n
    assert np.abs(out[-SR // 10:]).max() > 0.1, "stretched, not cut: the end is still there"


def test_match_length_scales_down_overshoot_instead_of_clipping():
    out = match_length(np.array([0.5, -2.0, 1.0], dtype=np.float32), 3)
    assert abs(float(np.abs(out).max()) - 0.98) < 1e-6 and abs(out[0] / out[1] + 0.25) < 1e-6


def test_browser_requests_are_refused(voices_dir):
    r = client(voices_dir, FakeEngine()).get("/voices", headers={"Origin": "http://evil.example"})
    assert r.status_code == 403
