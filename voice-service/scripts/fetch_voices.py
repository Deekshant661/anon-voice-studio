"""Build the reference voice clips in voices/ from the VCTK corpus (CC BY 4.0).

Reproducible: `uv run --group tools python scripts/fetch_voices.py [--fixtures]` (from voice-service/).
--fixtures also writes test speech (20 s and 5 min, speaker p254) to data/fixtures/ for benchmarks and seam tests.
Reads the Hugging Face parquet conversion of VCTK 0.92 with HTTP range requests, so only the row groups
that hold the chosen speakers are downloaded (not the 11 GB corpus). For each speaker it joins mic1
utterances (with short pauses) into one ~16 s clip, resamples to 22.05 kHz mono (Seed-VC V1's native rate)
and writes voices/<id>.flac. Speaker metadata (gender, accent, region) is read from the dataset itself and
checked against what we expect, then voices.json is (re)written with dataset/speaker/licence/source.

Licence: VCTK 0.92 is CC BY 4.0 (license_text.txt at https://datashare.ed.ac.uk/handle/10283/3443, checked
2026-11-07). Attribution: Yamagishi, Veaux, MacDonald (2019), CSTR VCTK Corpus v0.92, doi:10.7488/ds/2645.
"""
from __future__ import annotations

import io
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import netfix  # noqa: E402,F401  (FORCE_IPV4)
import librosa
import numpy as np
import pyarrow.parquet as pq
import soundfile as sf
from huggingface_hub import HfFileSystem

ROOT = Path(__file__).resolve().parent.parent
VOICES_DIR = ROOT / "voices"
SR = 22050
TARGET_S = 16.0  # Seed-VC uses at most 25 s of the reference; 1-30 s is supported.
GAP_S = 0.3
REPO = "datasets/sanchit-gandhi/vctk@~parquet/default/train"

# Friendly names: not the ElevenLabs ones (Slate, Oak, Fog, Drift, Wren, Ember).
# Register is checked by measured median F0 below (lower < 165 Hz <= higher).
VOICES = [
    {"id": "basalt", "name": "Basalt", "speaker": "p226", "register": "lower", "gender": "M",
     "description": "Low and calm, southern English"},
    {"id": "moss", "name": "Moss", "speaker": "p237", "register": "lower", "gender": "M",
     "description": "Low and steady, Scottish"},
    {"id": "harbor", "name": "Harbor", "speaker": "p311", "register": "lower", "gender": "M",
     "description": "Low-mid and plain, American"},
    {"id": "linnet", "name": "Linnet", "speaker": "p288", "register": "higher", "gender": "F",
     "description": "Higher and soft, Irish"},
    {"id": "willow", "name": "Willow", "speaker": "p234", "register": "higher", "gender": "F",
     "description": "Higher and clear, Scottish"},
    {"id": "juniper", "name": "Juniper", "speaker": "p335", "register": "higher", "gender": "F",
     "description": "Higher and bright, New Zealand"},
]

# Test-only source speech (never a voice): a speaker not used above. Written to the gitignored data/fixtures/.
FIXTURE_SPEAKER = "p254"
FIXTURES_DIR = ROOT.parent / "data" / "fixtures"

LICENSE = "CC BY 4.0"
DATASET = "CSTR VCTK Corpus v0.92 (Yamagishi, Veaux, MacDonald 2019, doi:10.7488/ds/2645)"
SOURCE = "https://datashare.ed.ac.uk/handle/10283/3443"
MIRROR = "https://huggingface.co/datasets/sanchit-gandhi/vctk"


def _retry(fn, what: str):
    """The Hub resets or rate-limits (429) anonymous range requests now and then: back off and retry."""
    for attempt in range(8):
        try:
            return fn()
        except Exception as e:  # noqa: BLE001 - network errors surface as several types
            if attempt == 7:
                raise
            wait = 75 if "429" in str(e) else 3 * (attempt + 1)
            print(f"  {what}: {type(e).__name__}, retrying in {wait}s")
            time.sleep(wait)


def collect(fs: HfFileSystem, wanted: set[str], per_speaker: dict[str, int] | None = None) -> dict[str, list[dict]]:
    """Rows are grouped by speaker, so each row group's min/max speaker_id (parquet footer statistics) tells which
    row groups to fetch: one footer read per shard, then only the matching row groups."""
    need = {s: (per_speaker or {}).get(s, 40) for s in wanted}
    found: dict[str, list[dict]] = {s: [] for s in wanted}
    files = sorted(_retry(lambda: fs.glob(f"{REPO}/*.parquet"), "list"))
    if not files:
        sys.exit("no parquet files found on the Hub (network or dataset moved?)")
    cols = ["speaker_id", "audio", "file", "text", "gender", "accent", "region"]
    for path in files:
        pf = _retry(lambda: pq.ParquetFile(fs.open(path, block_size=4 << 20)), f"open {Path(path).name}")
        idx = pf.schema_arrow.get_field_index("speaker_id")
        for rg in range(pf.num_row_groups):
            todo = {s for s in wanted if len(found[s]) < need[s]}
            if not todo:
                return found
            st = pf.metadata.row_group(rg).column(idx).statistics
            if st is not None and st.has_min_max:
                if not any(st.min <= s <= st.max for s in todo):
                    continue
            table = _retry(lambda: pf.read_row_group(rg, columns=cols), f"{Path(path).name} rg{rg}")
            hit = set()
            for row in table.to_pylist():
                if row["speaker_id"] in todo and "_mic1." in row["file"]:
                    found[row["speaker_id"]].append(row)
                    hit.add(row["speaker_id"])
            if hit:
                print(f"  {Path(path).name} rg{rg}: " + ", ".join(f"{s}={len(found[s])}" for s in sorted(hit)))
    return found


def build_clip(rows: list[dict], target_s: float = TARGET_S) -> tuple[np.ndarray, list[str]]:
    # Skip the shared elicitation paragraph (utterances 001-024); newspaper sentences are more natural.
    rows = sorted(rows, key=lambda r: r["file"])
    rows = [r for r in rows if int(Path(r["file"]).stem.split("_")[1]) > 24] or rows
    gap = np.zeros(int(GAP_S * SR), dtype=np.float32)
    parts: list[np.ndarray] = []
    used: list[str] = []
    total = 0.0
    for r in rows:
        wav, sr = sf.read(io.BytesIO(r["audio"]["bytes"]), dtype="float32")
        if wav.ndim > 1:
            wav = wav.mean(axis=1)
        wav = librosa.resample(wav, orig_sr=sr, target_sr=SR)
        wav, _ = librosa.effects.trim(wav, top_db=35)
        parts += [wav, gap]
        used.append(Path(r["file"]).stem)
        total += len(wav) / SR + GAP_S
        if total >= target_s:
            break
    clip = np.concatenate(parts[:-1])
    return (clip / max(1e-6, np.abs(clip).max()) * 0.89).astype(np.float32), used  # peak -1 dBFS


def median_f0(clip: np.ndarray) -> float:
    f0 = librosa.yin(clip, fmin=60, fmax=400, sr=SR)
    rms = librosa.feature.rms(y=clip, frame_length=2048, hop_length=512)[0][: len(f0)]
    voiced = f0[: len(rms)][rms > rms.max() * 0.1]
    return float(np.median(voiced))


def main() -> None:
    VOICES_DIR.mkdir(exist_ok=True)
    fs = HfFileSystem()
    print("reading VCTK parquet (range requests)...")
    fixtures = "--fixtures" in sys.argv
    found = collect(fs, {v["speaker"] for v in VOICES} | ({FIXTURE_SPEAKER} if fixtures else set()),
                    per_speaker={FIXTURE_SPEAKER: 400} if fixtures else {})
    if fixtures:
        FIXTURES_DIR.mkdir(parents=True, exist_ok=True)
        for name, secs in (("speech20.wav", 20.0), ("speech5min.wav", 300.0)):
            clip, _ = build_clip(found[FIXTURE_SPEAKER], target_s=secs)
            sf.write(FIXTURES_DIR / name, clip, SR, subtype="PCM_16")
            print(f"fixture {name}: {len(clip)/SR:.1f}s from {FIXTURE_SPEAKER}")
    entries = []
    for v in VOICES:
        rows = found[v["speaker"]]
        if not rows:
            sys.exit(f"speaker {v['speaker']} not found")
        meta = rows[0]
        if meta["gender"] != v["gender"]:
            sys.exit(f"{v['speaker']}: dataset says gender {meta['gender']}, expected {v['gender']}")
        clip, used = build_clip(rows)
        out = VOICES_DIR / f"{v['id']}.flac"
        sf.write(out, clip, SR)
        f0 = median_f0(clip)
        ok = (f0 < 165) == (v["register"] == "lower")
        print(f"{v['id']:8} {v['speaker']} {meta['gender']} {meta['accent']}/{meta['region']} "
              f"{len(clip)/SR:5.1f}s median F0 {f0:5.0f} Hz {'ok' if ok else 'REGISTER MISMATCH'}")
        entries.append({
            "id": v["id"], "name": v["name"], "description": v["description"], "register": v["register"],
            "file": out.name, "dataset": DATASET, "speaker_id": v["speaker"],
            "accent": f"{meta['accent']} ({meta['region']})".replace(" ()", ""),
            "license": LICENSE, "source_url": SOURCE, "mirror_url": MIRROR,
            "utterances": used,
        })
    entries.append({
        "id": "anonymous", "name": "Anonymous", "register": "neutral", "engine": "v2",
        "description": "An average voice with your accent smoothed out (Seed-VC V2, no reference speaker)",
        "file": None, "dataset": None, "speaker_id": None, "license": None, "source_url": None,
    })
    (VOICES_DIR / "voices.json").write_text(json.dumps({"voices": entries}, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {len(entries)} voices to {VOICES_DIR / 'voices.json'}")


if __name__ == "__main__":
    main()
