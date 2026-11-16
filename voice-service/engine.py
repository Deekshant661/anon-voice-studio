"""Seed-VC inference, loaded once and kept in memory.

This module imports Seed-VC (GPL-3.0), so it and the whole voice-service/ process are GPL-3.0. The Node server
only talks to it over HTTP and never imports it.

Seed-VC has no stable Python API: `seed_vc_wrapper.SeedVCWrapper` exists but also loads the 44.1 kHz singing model,
a second BigVGAN and RMVPE (too much for a 4 GB GPU). So this file follows the V1 path of
`seed_vc_wrapper.py` / `inference.py` at the pinned commit, loading only what speech conversion needs:
  V1 `seed-uvit-whisper-small-wavenet` (22.05 kHz) + Whisper-small encoder + CAMPPlus + BigVGAN 22 kHz.
V2 (`modules.v2.vc_wrapper.VoiceConversionWrapper`) is optional and backs the "anonymous" voice
(anonymization_only + convert_style: random timbre and averaged accent/rhythm, no reference speaker).
"""
from __future__ import annotations

import contextlib
import os
import sys
import threading
import time
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from audio import match_length

HERE = Path(__file__).resolve().parent
SEEDVC_DIR = HERE / "seed-vc"
SR = 22050  # V1 small and V2 both run at 22.05 kHz
MAX_SECONDS = int(os.environ.get("MAX_AUDIO_SECONDS", "600"))  # the Node server sends chunks of about a minute


def default_model_dir() -> Path:
    """Weights live in the per-user cache, outside the repo (which may sit in a synced folder like OneDrive)."""
    if os.environ.get("MODEL_DIR"):
        return Path(os.environ["MODEL_DIR"]).expanduser().resolve()
    if sys.platform == "win32":
        base = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local"))
    elif sys.platform == "darwin":
        base = Path.home() / "Library" / "Caches"
    else:
        base = Path(os.environ.get("XDG_CACHE_HOME", Path.home() / ".cache"))
    return base / "anon-voice-studio" / "models"


MODEL_DIR = default_model_dir()
# Must be set before transformers / huggingface_hub are imported anywhere.
os.environ.setdefault("HF_HOME", str(MODEL_DIR / "hf"))
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")

import netfix  # noqa: E402,F401  (FORCE_IPV4)
import librosa  # noqa: E402
import torch  # noqa: E402
import torchaudio  # noqa: E402
import yaml  # noqa: E402

sys.path.insert(0, str(SEEDVC_DIR))
import hf_utils  # noqa: E402
from huggingface_hub import hf_hub_download  # noqa: E402


def _load_from_hf(repo_id, model_filename="pytorch_model.bin", config_filename=None):
    """Same contract as seed-vc's hf_utils.load_custom_model_from_hf, but caches in MODEL_DIR, not ./checkpoints."""
    cache = str(MODEL_DIR / "checkpoints")
    model_path = hf_hub_download(repo_id=repo_id, filename=model_filename, cache_dir=cache)
    if config_filename is None:
        return model_path
    return model_path, hf_hub_download(repo_id=repo_id, filename=config_filename, cache_dir=cache)


# Patch before any seed-vc module does `from hf_utils import load_custom_model_from_hf`.
hf_utils.load_custom_model_from_hf = _load_from_hf

from modules.audio import mel_spectrogram  # noqa: E402
from modules.bigvgan import bigvgan  # noqa: E402
from modules.campplus.DTDNN import CAMPPlus  # noqa: E402
from modules.commons import build_model, load_checkpoint, recursive_munch  # noqa: E402
from transformers import AutoFeatureExtractor, WhisperModel  # noqa: E402


def pick_device() -> torch.device:
    forced = os.environ.get("DEVICE")
    if forced:
        return torch.device(forced)
    if torch.cuda.is_available():
        return torch.device("cuda")
    if torch.backends.mps.is_available():
        return torch.device("mps")
    return torch.device("cpu")


@dataclass
class Settings:
    diffusion_steps: int = 25
    inference_cfg_rate: float = 0.7
    length_adjust: float = 1.0


@dataclass
class _Ref:
    mel: torch.Tensor
    style: torch.Tensor
    prompt: torch.Tensor


class Engine:
    """Holds the loaded models. convert() is serialised with a lock: one conversion on the GPU at a time."""

    def __init__(self, device: torch.device | None = None, enable_v2: bool | None = None):
        self.device = device or pick_device()
        self.fp16 = self.device.type == "cuda"
        self.lock = threading.Lock()
        self._refs: dict[str, _Ref] = {}
        t0 = time.time()
        self._load_v1()
        if enable_v2 is None:
            # V2 peaks at ~4.7 GB of VRAM: on a 4 GB card it spills into shared memory and runs ~7x slower than real time.
            big_gpu = self.device.type == "cuda" and torch.cuda.get_device_properties(self.device).total_memory >= 7 * 2**30
            enable_v2 = os.environ.get("ENABLE_V2", "1" if big_gpu else "0") == "1"
        self.v2 = None
        self.v2_error: str | None = None
        if enable_v2:
            try:
                self._load_v2()
            except Exception as e:  # e.g. out of GPU memory: keep serving V1 voices
                self.v2 = None
                self.v2_error = f"{type(e).__name__}: {e}"[:300]
                if self.device.type == "cuda":
                    torch.cuda.empty_cache()
        self.load_seconds = time.time() - t0

    # ---------- loading ----------
    def _load_v1(self) -> None:
        ckpt, cfg_path = _load_from_hf(
            "Plachta/Seed-VC",
            "DiT_seed_v2_uvit_whisper_small_wavenet_bigvgan_pruned.pth",
            "config_dit_mel_seed_uvit_whisper_small_wavenet.yml",
        )
        with open(cfg_path, encoding="utf-8") as f:
            config = yaml.safe_load(f)
        params = recursive_munch(config["model_params"])
        model = build_model(params, stage="DiT")
        model, _, _, _ = load_checkpoint(model, None, ckpt, load_only_params=True, ignore_modules=[], is_distributed=False)
        for key in model:
            model[key].eval()
            model[key].to(self.device)
        model.cfm.estimator.setup_caches(max_batch_size=1, max_seq_length=8192)
        self.model = model
        sp = config["preprocess_params"]["spect_params"]
        self.hop = sp["hop_length"]
        assert config["preprocess_params"]["sr"] == SR
        mel_args = dict(n_fft=sp["n_fft"], win_size=sp["win_length"], hop_size=sp["hop_length"], num_mels=sp["n_mels"],
                        sampling_rate=SR, fmin=0, fmax=None, center=False)
        self.to_mel = lambda x: mel_spectrogram(x, **mel_args)

        whisper_name = getattr(params.speech_tokenizer, "whisper_name", "openai/whisper-small")
        wdtype = torch.float16 if self.fp16 else torch.float32
        self.whisper = WhisperModel.from_pretrained(whisper_name, torch_dtype=wdtype).to(self.device)
        del self.whisper.decoder
        self.whisper_fe = AutoFeatureExtractor.from_pretrained(whisper_name)

        campplus_path = _load_from_hf("funasr/campplus", "campplus_cn_common.bin", config_filename=None)
        self.campplus = CAMPPlus(feat_dim=80, embedding_size=192)
        self.campplus.load_state_dict(torch.load(campplus_path, map_location="cpu", weights_only=True))
        self.campplus.eval().to(self.device)

        self.vocoder = bigvgan.BigVGAN.from_pretrained("nvidia/bigvgan_v2_22khz_80band_256x", use_cuda_kernel=False)
        self.vocoder.remove_weight_norm()
        self.vocoder = self.vocoder.eval().to(self.device)

    def _load_v2(self) -> None:
        from hydra.utils import instantiate
        from omegaconf import DictConfig

        with open(SEEDVC_DIR / "configs" / "v2" / "vc_wrapper.yaml", encoding="utf-8") as f:
            cfg = DictConfig(yaml.safe_load(f))
        cwd = os.getcwd()
        try:
            os.chdir(SEEDVC_DIR)  # the V2 config references some files relative to the seed-vc checkout
            wrapper = instantiate(cfg)
        finally:
            os.chdir(cwd)
        wrapper.load_checkpoints()
        wrapper.to(self.device)
        wrapper.eval()
        dtype = torch.float16 if self.fp16 else torch.float32
        wrapper.setup_ar_caches(max_batch_size=1, max_seq_len=4096, dtype=dtype, device=self.device)
        self.v2 = wrapper

    # ---------- helpers ----------
    def _autocast(self):
        if self.fp16:
            return torch.autocast(device_type="cuda", dtype=torch.float16)
        return contextlib.nullcontext()

    def _whisper_features(self, audio_16k: torch.Tensor) -> torch.Tensor:
        """Whisper encoder features (from seed_vc_wrapper._process_whisper_features), 30 s windows with 5 s overlap."""
        def encode(chunk: torch.Tensor) -> torch.Tensor:
            inputs = self.whisper_fe([chunk.squeeze(0).cpu().numpy()], return_tensors="pt",
                                     return_attention_mask=True, sampling_rate=16000)
            feats = self.whisper._mask_input_features(inputs.input_features, attention_mask=inputs.attention_mask).to(self.device)
            out = self.whisper.encoder(feats.to(self.whisper.encoder.dtype), head_mask=None, output_attentions=False,
                                       output_hidden_states=False, return_dict=True)
            return out.last_hidden_state.to(torch.float32)[:, : chunk.size(-1) // 320 + 1]

        if audio_16k.size(-1) <= 16000 * 30:
            return encode(audio_16k)
        overlap = 5
        parts, buffer, pos = [], None, 0
        while pos < audio_16k.size(-1):
            if buffer is None:
                chunk = audio_16k[:, pos: pos + 16000 * 30]
            else:
                chunk = torch.cat([buffer, audio_16k[:, pos: pos + 16000 * (30 - overlap)]], dim=-1)
            feats = encode(chunk)
            parts.append(feats if pos == 0 else feats[:, 50 * overlap:])
            buffer = chunk[:, -16000 * overlap:]
            pos += 30 * 16000 if pos == 0 else chunk.size(-1) - 16000 * overlap
        return torch.cat(parts, dim=1)

    def _reference(self, voice_id: str, ref_path: Path) -> _Ref:
        """Reference-voice features depend only on the clip, so compute them once per voice."""
        if voice_id in self._refs:
            return self._refs[voice_id]
        ref = librosa.load(str(ref_path), sr=SR)[0][: SR * 25]
        ref_t = torch.tensor(ref).unsqueeze(0).float().to(self.device)
        ref_16k = torchaudio.functional.resample(ref_t, SR, 16000)
        s_ori = self._whisper_features(ref_16k)
        mel = self.to_mel(ref_t)
        fbank = torchaudio.compliance.kaldi.fbank(ref_16k, num_mel_bins=80, dither=0, sample_frequency=16000)
        fbank = fbank - fbank.mean(dim=0, keepdim=True)
        style = self.campplus(fbank.unsqueeze(0))
        prompt = self.model.length_regulator(s_ori, ylens=torch.LongTensor([mel.size(2)]).to(self.device),
                                             n_quantizers=3, f0=None)[0]
        self._refs[voice_id] = r = _Ref(mel=mel, style=style, prompt=prompt)
        return r

    @staticmethod
    def _crossfade(a: np.ndarray, b: np.ndarray, overlap: int) -> np.ndarray:
        fade_out = np.cos(np.linspace(0, np.pi / 2, overlap)) ** 2
        fade_in = np.cos(np.linspace(np.pi / 2, 0, overlap)) ** 2
        n = min(overlap, len(b))
        b = b.copy()
        b[:n] = b[:n] * fade_in[:n] + a[-overlap:][:n] * fade_out[:n]
        return b

    # ---------- conversion ----------
    @torch.inference_mode()
    def _convert_v1(self, source: np.ndarray, voice_id: str, ref_path: Path, s: Settings) -> np.ndarray:
        ref = self._reference(voice_id, ref_path)
        src = torch.tensor(source).unsqueeze(0).float().to(self.device)
        src_16k = torchaudio.functional.resample(src, SR, 16000)
        s_alt = self._whisper_features(src_16k)
        mel = self.to_mel(src)
        target_len = torch.LongTensor([int(mel.size(2) * s.length_adjust)]).to(self.device)
        cond = self.model.length_regulator(s_alt, ylens=target_len, n_quantizers=3, f0=None)[0]

        overlap_frames = 16
        overlap_wave = overlap_frames * self.hop
        max_window = SR // self.hop * 30 - ref.mel.size(2)  # 30 s context = reference prompt + source window
        out: list[np.ndarray] = []
        prev = None
        done = 0
        while done < cond.size(1):
            chunk = cond[:, done: done + max_window]
            last = done + max_window >= cond.size(1)
            cat = torch.cat([ref.prompt, chunk], dim=1)
            with self._autocast():
                vc = self.model.cfm.inference(cat, torch.LongTensor([cat.size(1)]).to(self.device), ref.mel, ref.style,
                                              None, s.diffusion_steps, inference_cfg_rate=s.inference_cfg_rate)
                vc = vc[:, :, ref.mel.size(-1):]
            wave = self.vocoder(vc.float())[0][0].float().cpu().numpy()
            if last:
                out.append(wave if prev is None else self._crossfade(prev, wave, overlap_wave))
                break
            body = wave[:-overlap_wave]
            out.append(body if prev is None else self._crossfade(prev, body, overlap_wave))
            prev = wave[-overlap_wave:]
            done += vc.size(2) - overlap_frames
        return np.concatenate(out)

    def _convert_v2(self, source_path: Path, any_ref: Path, s: Settings) -> np.ndarray:
        assert self.v2 is not None
        dtype = torch.float16 if self.fp16 else torch.float32
        full = None
        # The generator only returns the full audio through its yields when stream_output=True.
        for _, full_audio in self.v2.convert_voice_with_streaming(
            source_audio_path=str(source_path), target_audio_path=str(any_ref),
            diffusion_steps=s.diffusion_steps, length_adjust=s.length_adjust,
            intelligebility_cfg_rate=0.7, similarity_cfg_rate=0.7, top_p=0.9, temperature=1.0,
            repetition_penalty=1.0, convert_style=True, anonymization_only=True,
            device=self.device, dtype=dtype, stream_output=True,
        ):
            if full_audio is not None:
                full = full_audio
        if full is None:
            raise RuntimeError("V2 conversion produced no audio")
        sr, wav = full
        return librosa.resample(np.asarray(wav, dtype=np.float32), orig_sr=sr, target_sr=SR) if sr != SR else wav

    def convert(self, source_path: Path, voice: dict, voices_dir: Path, settings: Settings,
                pitch_shift: float = 0.0) -> np.ndarray:
        """Convert `source_path` to `voice`; returns mono float32 at SR with the same duration as the input."""
        if librosa.get_duration(path=str(source_path)) > MAX_SECONDS:
            raise ValueError(f"audio is longer than {MAX_SECONDS} s; send it in chunks")
        with self.lock:  # decode inside the lock so queued requests don't each hold a decoded clip in RAM
            source = librosa.load(str(source_path), sr=SR, mono=True)[0]
            if source.size < SR // 10:
                raise ValueError("audio is shorter than 0.1 s")
            if voice.get("engine") == "v2":
                if self.v2 is None:
                    raise RuntimeError(f"the anonymous voice is unavailable on this machine ({self.v2_error or 'V2 disabled'})")
                any_ref = next(voices_dir.glob("*.flac"))
                wav = self._convert_v2(source_path, any_ref, settings)
            else:
                wav = self._convert_v1(source, voice["id"], voices_dir / voice["file"], settings)
        if pitch_shift:
            wav = librosa.effects.pitch_shift(wav, sr=SR, n_steps=float(pitch_shift))
        return match_length(wav, len(source))

