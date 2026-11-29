# AI Architecture

All models are open, downloaded from pinned revisions, checksum-verified and run **locally**
(`ai/models.yaml`, `scripts/models.py`). No external LLM is required; remote inference is off unless the
operator enables it *and* the user consents per analysis.

## Engines → signals
Each engine returns `signals` (score in [0,1] for one dimension, input quality, reliability, calibrated flag,
correlation group), `evidence` (codes with time ranges / text spans / regions) and `quality`.

* **Language Shield** — Unicode/Arabic normalisation with an offset map (evidence highlights the original text);
  lexicon v1.1.0 (MSA, Najdi, Hijazi, Gulf, English; frozen before evaluation) with logistic scoring and
  combination rules; mDeBERTa-v3 XNLI zero-shot intents (3-way softmax).
* **Link Shield** — skeleton/confusables, OSA-distance typosquatting against a brand list, punycode, shorteners,
  TLD risk, gov.sa rule; optional fetch with DNS pinning, private-range blocking on every redirect, size/time caps.
* **Voice Intelligence** — decode → Silero VAD → quality (SNR, clipping, bandwidth, bitrate) → 4 s windows (hop 2 s,
  ≤30) → XLS-R and AST spoof detectors → faster-whisper transcript → Language Shield with a time map.
* **Image** — safe decode, metadata/generator tags, Community-Forensics ViT on the full image and a 3×3 tile grid,
  YuNet faces → face-manipulation ViT, C2PA (verified / present-untrusted / invalid / absent / unavailable —
  absence is *not* evidence of fakery).
* **Vision (video)** — 8–24 sampled frames, synthetic + face models, temporal statistics, audio track through
  Voice Intelligence; lip-sync analysis is reported as unavailable.

## Fusion Engine v1 (`ai/fusion/engine.py`, config `ai/fusion/config.yaml`)
* effective weight `w = base × quality × reliability × availability` (a hypothesis to recalibrate).
* correlated signals (same group) are combined as `max + ρ(Σ − max)`, ρ = 0.25, so two views of the same evidence
  do not count twice.
* per dimension: weighted mean score, evidence mass `N = n0·ΣW`, uncertainty from mass `K/(K+N)` and conflict
  (`2σ`), 90 % Beta interval.
* decision indicator `R = 1 − (1 − F)(1 − c·A)` (c = 1 with a money request or identity claim, else 0.5);
  thresholds 0.35 / 0.65 marked *prior_uncalibrated*; abstains to *insufficient evidence* when uncertainty or
  coverage is inadequate; identity *denied/challenge failed* → high risk; *confirmed* never makes fraud safe.
* ablation switches and baselines (mean, max, single-source) for the research comparison.

See `MODEL_CARDS.md` (research) for each model and `EVALUATION_RESULTS.md` for measured performance.
