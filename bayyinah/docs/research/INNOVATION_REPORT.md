# Innovation Report

1. **Five separate measures instead of one "fake score"** — authenticity, fraud intent, identity verification,
   evidence coverage and uncertainty are computed and shown separately; a decision level is derived with explicit
   abstention ("insufficient evidence").
2. **Correlation-aware evidence fusion** — weights combine base importance, input quality and measured reliability;
   correlated signals are discounted; uncertainty comes from evidence mass and inter-signal conflict.
3. **Trust Circle challenge–response** — identity verification through people paired earlier in person; a one-time
   code appears only on the real contact's device and must be read out by the caller. A confirmation never
   overrides fraud indicators.
4. **Arabic-first fraud-intent analysis with traceable evidence** — dialect-aware lexicon with an offset map so every
   flagged phrase is highlighted in the user's original text; transcripts of voice notes are analysed the same way
   with timestamps.
5. **Honest measurement built in** — research lab with frozen lexicon, fixed seeds, bootstrap CIs and a public
   results page that shows failures as well as successes.
6. **Privacy-by-design** — content only in encrypted sidecars, automatic deletion of originals, admins without access
   to user content, links never opened on the device.

No patent has been filed and no official endorsement is claimed.
