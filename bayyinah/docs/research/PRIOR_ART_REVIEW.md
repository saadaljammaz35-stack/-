# Prior Art Review (orientation — verify each item before formal submission)

| Category | Examples (publicly known) | Gap BAYYINAH targets |
|---|---|---|
| Synthetic-speech detection research | ASVspoof challenges (2015–2024), wav2vec2/XLS-R and AST-based detectors | poor cross-dataset/Arabic generalisation (our measurements confirm) |
| Image/video deepfake detection | FaceForensics++, DFDC, Community Forensics (CVPR 2025) | single-modality scores without fraud context |
| Content provenance | C2PA / Content Credentials | most real media carries no manifest; absence ≠ fake |
| Commercial detection APIs | enterprise voice/video deepfake detection services | usually English-first, B2B, opaque scores |
| Caller-ID / spam apps | number-reputation and spam-call apps | do not analyse content or AI manipulation |
| Bank fraud systems | transaction-monitoring inside banks | act after the transfer request; not user-facing explanations |

**Positioning:** BAYYINAH combines *media authenticity* with *fraud intent* and *independent identity
verification*, keeps them as separate measures, abstains when evidence is insufficient, and is Arabic-first with
privacy-by-design. This review is a starting point, not a novelty or patentability opinion.
