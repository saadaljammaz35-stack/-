_Generated 2026-11-29T20:00:45Z by `python -m bayyinah_ai.evaluation.report` — status: **complete**._

### ARA-DF — T1 test (Egyptian Arabic)
Bona fide vs. synthetic speech · n = 120 (60 positive) · licence: ARA-DF terms (research)

| System | n | AUC | 95% CI | EER | 95% CI | AP | abstained |
|---|---|---|---|---|---|---|---|
| XLS-R deepfake-audio classifier | 120 | 0.8253 | [0.7539, 0.889] | 0.2667 | [0.1764, 0.3382] | 0.8334 | 0 |
| AST trained on ASVspoof5 | 120 | 0.4778 | [0.3748, 0.5786] | 0.5167 | [0.4306, 0.608] | 0.635 | 0 |
| LFCC + logistic-regression baseline (trained here) | 120 | 0.8028 | [0.7203, 0.8785] | 0.2667 | [0.1698, 0.3621] | 0.7976 | 0 |

### ARA-DF — T2 test
Bona fide vs. synthetic speech · n = 100 (50 positive) · licence: ARA-DF terms (research)

| System | n | AUC | 95% CI | EER | 95% CI | AP | abstained |
|---|---|---|---|---|---|---|---|
| XLS-R deepfake-audio classifier | 100 | 0.5596 | [0.4492, 0.6764] | 0.46 | [0.3636, 0.5715] | 0.6418 | 0 |
| AST trained on ASVspoof5 | 100 | 0.5556 | [0.4865, 0.6222] | 0.4651 | [0.4238, 0.5039] | 0.7949 | 0 |
| LFCC + logistic-regression baseline (trained here) | 100 | 0.646 | [0.5347, 0.7541] | 0.4 | [0.2885, 0.5102] | 0.6994 | 0 |

### BRSpeech-DF (Portuguese, out of domain)
Bona fide vs. synthetic speech · n = 80 (40 positive) · licence: CC BY-NC 4.0

| System | n | AUC | 95% CI | EER | 95% CI | AP | abstained |
|---|---|---|---|---|---|---|---|
| XLS-R deepfake-audio classifier | 80 | 0.4047 | [0.2702, 0.5479] | 0.55 | [0.4318, 0.683] | 0.4189 | 0 |
| AST trained on ASVspoof5 | 80 | 0.4625 | [0.4146, 0.5] | 0.5195 | [0.5, 0.5467] | 0.8241 | 0 |
| LFCC + logistic-regression baseline (trained here) | 80 | 0.2938 | [0.1772, 0.4256] | 0.7 | [0.5952, 0.8085] | 0.3835 | 0 |

### ArFraud v1 — test (Arabic messages written by the team)
Fraud vs. benign message · n = 50 (25 positive) · licence: CC BY 4.0 (written by the BAYYINAH team)

> Only 50 messages, written by the same team — an early signal, not evidence of field performance.

| System | n | AUC | 95% CI | EER | 95% CI | AP | abstained |
|---|---|---|---|---|---|---|---|
| Language Shield rules v1.1 | 50 | 0.7936 | [0.6855, 0.8933] | 0.2855 | [0.1666, 0.384] | 0.9269 | 0 |
| mDeBERTa XNLI (zero-shot) | 50 | 0.7168 | [0.5668, 0.84] | 0.32 | [0.2083, 0.4815] | 0.8219 | 0 |

### SMS Spam Collection (English, external)
Spam vs. ham (a rough proxy for fraud) · n = 300 (150 positive) · licence: CC BY 4.0 (UCI SMS Spam Collection)

> Spam is not the same as fraud; not used while developing the rules.

| System | n | AUC | 95% CI | EER | 95% CI | AP | abstained |
|---|---|---|---|---|---|---|---|
| Language Shield rules v1.1 | 300 | 0.5915 | [0.5581, 0.6288] | 0.4487 | [0.4251, 0.4682] | 0.9475 | 0 |
| mDeBERTa XNLI (zero-shot) | 300 | 0.7089 | [0.6668, 0.7534] | 0.3507 | [0.3103, 0.3836] | 0.8834 | 0 |

### Face-swap images
Original vs. manipulated image · n = 120 (60 positive) · licence: see datasets/manifests/faceswap_images.json

| System | n | AUC | 95% CI | EER | 95% CI | AP | abstained |
|---|---|---|---|---|---|---|---|
| Community Forensics ViT | 120 | 0.9783 | [0.9543, 0.9953] | 0.0833 | [0.0339, 0.1379] | 0.9768 | 0 |
| Deepfake face ViT | 120 | 0.6233 | [0.5266, 0.7163] | 0.3667 | [0.2968, 0.4808] | 0.6113 | 0 |

### Clips constructed from face-swap images
Original vs. manipulated clip · n = 50 (25 positive) · licence: derived from the face-swap image set

| System | n | AUC | 95% CI | EER | 95% CI | AP | abstained |
|---|---|---|---|---|---|---|---|
| Community Forensics ViT | 50 | 0.9936 | [0.9756, 1.0] | 0.04 | [0.0, 0.12] | 0.9941 | 0 |
| Deepfake face ViT | 50 | 0.6128 | [0.4464, 0.7635] | 0.4 | [0.2632, 0.5714] | 0.603 | 0 |

### Multimodal experiment (50 cases)
Fraud case vs. benign case · n = 50 (25 positive) · licence: constructed (see datasets/manifests/multimodal_v1.json)

> Label = scam text OR scam speech OR synthetic voice, so fusion is favoured over single modalities by construction; the informative comparisons are the mean/max baselines, the learned combiner and the ablations.

| System | n | AUC | 95% CI | EER | 95% CI | AP | abstained |
|---|---|---|---|---|---|---|---|
| A — audio only (spoof detectors + transcript) | 50 | 0.7656 | [0.6154, 0.8905] | 0.32 | [0.1739, 0.4401] | 0.745 | 0 |
| A1 — synthetic-voice detectors only | 48 | 0.6826 | [0.5122, 0.833] | 0.3913 | [0.2361, 0.5185] | 0.6374 | 2 |
| C — message text only | 50 | 0.8216 | [0.686, 0.9391] | 0.24 | [0.0967, 0.4286] | 0.882 | 0 |
| D — BAYYINAH fusion v1 | 50 | 0.8656 | [0.7532, 0.9584] | 0.24 | [0.1153, 0.3704] | 0.8935 | 0 |
| Baseline: mean of all signals | 50 | 0.8336 | [0.7142, 0.9432] | 0.24 | [0.1333, 0.3794] | 0.874 | 0 |
| Baseline: max of all signals | 50 | 0.6016 | [0.5064, 0.6989] | 0.4419 | [0.375, 0.4966] | 0.4971 | 0 |
| D without quality weighting | 50 | 0.84 | [0.7183, 0.9416] | 0.32 | [0.15, 0.4286] | 0.8782 | 0 |
| D without reliability weighting | 50 | 0.8352 | [0.7163, 0.9416] | 0.28 | [0.15, 0.4138] | 0.8782 | 0 |
| D without correlation handling | 50 | 0.8608 | [0.7471, 0.9568] | 0.24 | [0.1154, 0.3705] | 0.8914 | 0 |
| D without request context | 50 | 0.7824 | [0.6394, 0.9039] | 0.28 | [0.1613, 0.4286] | 0.7538 | 0 |
| Learned fusion (logistic regression, 5-fold CV) | 50 | 0.8016 | [0.6634, 0.9228] | 0.28 | [0.1471, 0.4] | 0.8652 | 0 |
