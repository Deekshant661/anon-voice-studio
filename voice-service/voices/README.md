# Reference voices

The six reference clips here are derived from the **CSTR VCTK Corpus v0.92**:

> Yamagishi, Junichi; Veaux, Christophe; MacDonald, Kirsten (2019). *CSTR VCTK Corpus: English Multi-speaker Corpus
> for CSTR Voice Cloning Toolkit (version 0.92)*. University of Edinburgh, CSTR. https://doi.org/10.7488/ds/2645

Licence: **Creative Commons Attribution 4.0 International (CC BY 4.0)**, https://creativecommons.org/licenses/by/4.0/
(checked 2026-11-07 against `license_text.txt` at https://datashare.ed.ac.uk/handle/10283/3443).

**Changes made:** for each speaker, several `mic1` utterances (listed per voice in `voices.json`) were silence-trimmed,
joined with 0.3 s pauses into one 17-20 s clip, mixed to mono, resampled to 22.05 kHz and peak-normalised to -1 dBFS.
Built by `scripts/fetch_voices.py` from the Hugging Face parquet mirror `sanchit-gandhi/vctk`.

VCTK speakers are anonymous volunteers identified only by ID (p226, p237, ...); no voice here belongs to a public
figure. The friendly names (Basalt, Moss, ...) are this app's labels, not the speakers' names.

The **Anonymous** voice has no clip: Seed-VC V2 converts to a random, non-specific voice.
