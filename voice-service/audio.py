"""Pure audio helpers (no torch), shared by engine.py and unit-tested on their own."""
from __future__ import annotations

import librosa
import numpy as np


def match_length(wav: np.ndarray, n: int) -> np.ndarray:
    """Keep the output exactly as long as the input. Small drift is padded/trimmed; larger drift (V2 re-times speech)
    is time-stretched so no words are cut off when the server fits each chunk back to its source length."""
    wav = np.asarray(wav, dtype=np.float32)
    if n <= 0:
        return wav[:0]
    if abs(len(wav) - n) > 0.02 * n and len(wav) > 0:
        wav = librosa.effects.time_stretch(wav, rate=len(wav) / n)
    if len(wav) < n:
        wav = np.pad(wav, (0, n - len(wav)))
    wav = wav[:n]
    # The model can overshoot full scale; scale down rather than let the 16-bit WAV writer hard-clip it.
    peak = float(np.abs(wav).max()) if len(wav) else 0.0
    return wav * (0.98 / peak) if peak > 0.98 else wav
