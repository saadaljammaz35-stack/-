# Evaluation Protocol

**Principles:** report what was measured, including failures; never tune on test data; no invented numbers.

* **Splits.** Each benchmark has disjoint dev (calibration/reliability) and test manifests with fixed seeds
  (20261129) and per-file SHA-256 (`datasets/manifests`). The Arabic text lexicon was frozen at v1.1.0 before the
  test split was scored. The LFCC baseline is trained only on `aradf_train_lfcc` (300 + 300 clips).
* **Metrics.** ROC-AUC, EER, average precision, Brier, ECE (`ai/evaluation/metrics.py`, validated against
  scikit-learn); 95 % bootstrap CIs (1000 resamples). Abstentions are counted, not dropped silently.
* **Reproduce.** `bash scripts/run_research_lab.sh` (resumable; predictions checkpointed per item), then
  `python -m bayyinah_ai.evaluation.report` → `datasets/results/summary.{json,md}`.
* **Multimodal experiment (designed, run in progress).** 50 constructed cases (25 benign real voice + benign text,
  8 real voice + scam text, 8 synthetic voice + benign text, 9 synthetic voice + scam text; 16 degraded to 8 kHz
  phone-band Opus). Compared on the same cases: A audio-only, C language-only, D fusion, plus mean/max/single-source
  baselines, ablations (no correlation handling, no quality, no reliability) and a learned (logistic) fusion with
  cross-validation. Visual-only (B) is not applicable to voice-note cases and is evaluated on the video set instead.
  The original plan of 200 cases (50 per modality) was scaled down to what could be run on CPU here.
