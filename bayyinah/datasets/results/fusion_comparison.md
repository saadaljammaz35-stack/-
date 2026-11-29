### Multimodal experiment — 50 cases (25 should-verify)

> Labels are an OR of modality labels, so fusion is favoured by construction over single modalities.

| System | n | AUC | 95% CI | EER | AP | abstained |
|---|---|---|---|---|---|---|
| A — audio only (spoof detectors + transcript) | 50 | 0.7656 | [0.6154, 0.8905] | 0.32 | 0.745 | 0 |
| A1 — synthetic-voice detectors only | 48 | 0.6826 | [0.5122, 0.833] | 0.3913 | 0.6374 | 2 |
| C — message text only | 50 | 0.8216 | [0.686, 0.9391] | 0.24 | 0.882 | 0 |
| D — BAYYINAH fusion v1 | 50 | 0.8656 | [0.7532, 0.9584] | 0.24 | 0.8935 | 0 |
| Baseline: mean of all signals | 50 | 0.8336 | [0.7142, 0.9432] | 0.24 | 0.874 | 0 |
| Baseline: max of all signals | 50 | 0.6016 | [0.5064, 0.6989] | 0.4419 | 0.4971 | 0 |
| D without quality weighting | 50 | 0.84 | [0.7183, 0.9416] | 0.32 | 0.8782 | 0 |
| D without reliability weighting | 50 | 0.8352 | [0.7163, 0.9416] | 0.28 | 0.8782 | 0 |
| D without correlation handling | 50 | 0.8608 | [0.7471, 0.9568] | 0.24 | 0.8914 | 0 |
| D without request context | 50 | 0.7824 | [0.6394, 0.9039] | 0.28 | 0.7538 | 0 |
| Learned fusion (logistic regression, 5-fold CV) | 50 | 0.8016 | [0.6634, 0.9228] | 0.28 | 0.8652 | 0 |

**Paired AUC differences (D − other, 95% bootstrap CI):** A: 0.1 [-0.0017, 0.2174]; A1: 0.1576 [0.0449, 0.2874]; C: 0.044 [-0.0385, 0.1433]; mean: 0.032 [-0.0191, 0.0912]; max: 0.264 [0.1392, 0.3849]; learned: 0.064 [-0.0164, 0.1659]

**Fusion decisions (uncalibrated prior thresholds):** 25/25 should-verify cases flagged (high risk or needs verification); 5/25 benign cases cleared as low risk; 20 benign cases flagged; 0 abstentions.
