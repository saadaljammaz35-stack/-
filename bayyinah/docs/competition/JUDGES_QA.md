# Judges Q&A

**Is it accurate?** We report measured AUC/EER with confidence intervals, including where models fail (voice
detectors on Arabic). Accuracy claims beyond those numbers would be unjustified.

**Why not one "fake percentage"?** Authenticity, fraud intent and identity are different questions; merging them hides
uncertainty. We show five measures and abstain when coverage is low.

**Can it protect live calls?** No. Mobile OSes do not allow apps to listen to cellular/WhatsApp/FaceTime calls, and we
do not use covert recording. Users check recordings or messages; Trust Circle verifies identity during the call.

**What if the scammer also controls the relative's number?** Trust Circle does not use phone numbers: contacts are paired
in person in advance, and the code appears in the relative's authenticated app session.

**Privacy?** Content is encrypted, originals deleted after 24 h, admins see counts only, links are never opened on the
device, third-party lookups are off by default.

**Does it depend on an external LLM or paid API?** No. All models are open and run locally on CPU.

**What is novel?** The separation of measures with abstention, correlation-aware fusion, and the Trust Circle
challenge–response, combined in an Arabic-first product (see INNOVATION_REPORT.md). No patent is claimed.

**What's next?** Larger Arabic evaluation (with consented real-world samples), calibrated thresholds, signed mobile
releases, partnerships for awareness programmes (see ROADMAP.md).
