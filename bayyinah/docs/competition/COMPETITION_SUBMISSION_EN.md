# BAYYINAH | بَيِّنة — Truth Before Trust
### Multimodal AI Fraud & Deepfake Defense System

**Problem.** AI imitates voices, faces and writing. Fraud arrives as voice notes, videos, images, messages and links
impersonating relatives, banks or authorities, asking for money or credentials.

**Solution.** A working platform (website, web app, Android/iOS app, admin console, REST API) with independent engines —
Language Shield, Link Shield, Voice Intelligence, Image, Vision, Provenance (C2PA) — and a Fusion Engine that reports
**five separate measures** (media authenticity risk, fraud intent risk, identity verification status, evidence coverage,
analysis uncertainty) and abstains when evidence is insufficient. **Trust Circle** verifies a caller's identity through a
one-time code shown only on the device of a relative paired earlier in person.

**Differentiators.** Arabic-first with dialects; traceable evidence (phrases highlighted in the original text, timed
audio segments); privacy by design (encryption, automatic deletion of originals, admins cannot see content); open models
running locally.

**Measured results (small samples; see confidence intervals in EVALUATION_RESULTS.md):**
Arabic fraud-intent rules AUC 0.79 (95 % CI 0.69–0.89, 50 test messages); face-swap image detection AUC 0.978;
off-the-shelf synthetic-speech detectors generalise poorly to Arabic (AUC 0.48–0.83 by dataset) — which is why
BAYYINAH fuses evidence and adds independent verification rather than trusting a single detector.

**Status.** Working and tested (195 backend tests, 12 browser end-to-end tests, 8 mobile tests). Not published to app
stores; no patent or official endorsement is claimed.
