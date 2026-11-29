# Product Specification — بَيِّنة | BAYYINAH

**Slogan:** الحقيقة قبل الثقة — *Truth Before Trust*

## Problem
AI can now imitate voices, faces and writing styles. Fraud reaches people as voice notes, calls, videos,
images, text messages and links — often claiming to be a relative, a bank or a government body, and asking
for money or credentials. People need a way to *check before they trust*, in Arabic first.

## What BAYYINAH does
A multimodal defense system that analyses suspicious content and returns an explainable decision aid:

| Input | Engine | What it looks for |
|---|---|---|
| Text / chat | Language Shield | urgency, money requests, impersonation, credential requests, prize/investment lures, protective notices (rules + zero-shot NLI) |
| Link | Link Shield | look-alike domains, punycode/confusables, shorteners, suspicious TLDs, gov.sa impersonation; optional SSRF-safe fetch (off by default) |
| Voice note / recording | Voice Intelligence | synthetic-speech detectors per 4 s window + quality + transcription → Language Shield on the transcript |
| Image | Image engine | AI-generation detector (full image + tiles), face manipulation, metadata, C2PA provenance |
| Video | Vision engine | frame sampling, synthetic-frame + face models, temporal consistency, audio track |
| Any case | Fusion Engine | five separate measures + decision level with abstention |
| Identity claim | Trust Circle | challenge–response with a person added in advance, in person |

## The five measures (never merged into one number)
1. **Media authenticity risk** · 2. **Fraud intent risk** · 3. **Identity verification status** ·
4. **Evidence coverage** · 5. **Analysis uncertainty**.
Decision levels: *low risk* (never shown as "safe"), *needs verification*, *high risk*, *insufficient evidence*,
*analysis unavailable*.

## Surfaces
Public website (AR/EN), web app, admin console, Android/iOS app (Flutter), REST API, research lab, competition (demo) mode.

## Non-goals (by design)
No face identification of unknown people · no listening to phone/WhatsApp/FaceTime calls · no access to bank
accounts or transfers · no automatic opening of user links · no claims of certainty, patents or official endorsement.
