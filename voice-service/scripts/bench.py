"""Benchmark: convert a clip with each voice and report time, real-time factor and peak GPU memory.

uv run python scripts/bench.py ../data/fixtures/speech20.wav [--steps 25] [--voices basalt,anonymous] [--out DIR]
"""
from __future__ import annotations

import argparse
import os
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(HERE))

import soundfile as sf  # noqa: E402
import torch  # noqa: E402

from app import load_voices  # noqa: E402
from engine import SR, Engine, Settings  # noqa: E402


LOG: Path | None = None


def log(msg: str) -> None:
    """Print and append to bench.log, synced to disk, so results survive a crash or power loss."""
    print(msg, flush=True)
    if LOG:
        with LOG.open("a", encoding="utf-8") as f:
            f.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')} {msg}\n")
            f.flush()
            os.fsync(f.fileno())


def main() -> None:
    global LOG
    ap = argparse.ArgumentParser()
    ap.add_argument("source")
    ap.add_argument("--steps", type=int, default=25)
    ap.add_argument("--voices", default="")
    ap.add_argument("--out", default=str(HERE.parent / "data" / "fixtures" / "bench"))
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    LOG = out / "bench.log"
    log(f"start: {a.source} steps={a.steps} voices={a.voices or 'all'}; loading models")

    eng = Engine()
    cuda = eng.device.type == "cuda"
    name = torch.cuda.get_device_name(0) if cuda else str(eng.device)
    log(f"device {name}; models loaded in {eng.load_seconds:.1f}s; anonymous voice: "
          f"{'yes' if eng.v2 is not None else 'no (' + str(eng.v2_error) + ')'}")
    if cuda:
        log(f"GPU memory after load: {torch.cuda.memory_allocated() / 2**20:.0f} MiB allocated, "
              f"{torch.cuda.memory_reserved() / 2**20:.0f} MiB reserved")
    dur = sf.info(a.source).duration
    voices = [v for v in load_voices(HERE / "voices") if not a.voices or v["id"] in a.voices.split(",")]
    for v in voices:
        if v.get("engine") == "v2" and eng.v2 is None:
            continue
        for run in ("cold", "warm"):
            if cuda:
                torch.cuda.reset_peak_memory_stats()
                torch.cuda.synchronize()
            log(f"{v['id']} {run}: converting")
            t = time.time()
            wav = eng.convert(Path(a.source), v, HERE / "voices", Settings(diffusion_steps=a.steps))
            if cuda:
                torch.cuda.synchronize()
            s = time.time() - t
            peak = f", peak {torch.cuda.max_memory_allocated() / 2**20:.0f} MiB" if cuda else ""
            log(f"{v['id']:10} {run}: {s:5.1f}s for {dur:.1f}s audio (RTF {s / dur:.2f}){peak}; out {len(wav) / SR:.2f}s")
        sf.write(out / f"{v['id']}_{a.steps}.wav", wav, SR, subtype="PCM_16")


if __name__ == "__main__":
    main()
