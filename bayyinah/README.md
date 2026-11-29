# بَيِّنة | BAYYINAH — Multimodal AI Fraud & Deepfake Defense System

**الحقيقة قبل الثقة — Truth Before Trust**

BAYYINAH analyses suspicious text, links, voice notes, images and videos, and returns an explainable decision aid
with **five separate measures** (media authenticity risk, fraud intent risk, identity verification status, evidence
coverage, analysis uncertainty). **Trust Circle** verifies a caller's identity through a one-time code shown only on the
device of a relative paired in advance. Arabic-first, privacy-by-design, open models running locally.

> A decision aid, not a verdict. No patent, official endorsement or app-store publication is claimed.

## Repository layout
| Path | What |
|---|---|
| `apps/web` | Next.js public website (AR/EN, RTL) + user web app |
| `apps/admin` | Admin console (MFA-only; counts and states, never user content) |
| `apps/mobile` | Flutter Android/iOS app |
| `services/api` | FastAPI API (auth, analyses, trust, privacy, admin, demo, research) + operator CLI |
| `services/worker` | Job worker with an isolated executor process |
| `services/inference` | Model catalog/runtime (pinned revisions, checksums, reliability, calibration) |
| `ai/` | Engines: text, link, audio, image, video, provenance, fusion; evaluation + training |
| `packages/` | Shared UI, localization (531 keys AR/EN), contracts, security helpers |
| `infrastructure/` | Alembic migrations, Dockerfiles |
| `datasets/` | Manifests (no media), author-written Arabic text set, prediction results |
| `docs/` | 23 engineering, research, competition and deployment documents |
| `tests/` | unit, integration, security (pytest), E2E (Playwright) |

## Quick start
```bash
cp .env.example .env                                   # set secrets (see docs/deployment/DEPLOYMENT_GUIDE.md)
python scripts/models.py download && python scripts/models.py verify
docker compose up -d --build                           # web :3000, admin :3001, API internal :8000
docker compose exec api python -m bayyinah_api.cli grant-role you@example.org admin
```
Development without Docker, mobile builds and signing: [`docs/deployment/DEPLOYMENT_GUIDE.md`](docs/deployment/DEPLOYMENT_GUIDE.md).

## Test results (actually run on 2026-11-29)
| Suite | Command | Result |
|---|---|---|
| Backend unit + integration + security (pytest) | `.venv/bin/python -m pytest -q` | **195 passed**, 0 failed (94 s) |
| Browser E2E (Playwright, desktop + phone) | `npx playwright test --config tests/e2e/playwright.config.ts` | **12 passed**, 0 failed (one clean run) |
| Mobile (Flutter) | `flutter analyze && flutter test` | analyze: no issues · **8 passed** (locally and on GitHub CI) |
| Mobile builds (GitHub Actions) | `.github/workflows/bayyinah-mobile.yml` | APK ✅ (arm64/armv7, debug-key signed) · unsigned IPA ✅ (arm64, iOS 15+) |
| Web + admin | `next build`, `tsc --noEmit` | both build; typecheck clean |
| Localization parity | `node packages/localization/src/parity.test.mjs` | 531 keys AR = EN |
| Docker | `docker compose config` | valid (7 services) — images not built here |
| Research lab | `bash scripts/run_research_lab.sh` → `python -m bayyinah_ai.evaluation.report` | 8 benchmarks with CIs, incl. the 50-case fusion comparison (A/C/D, baselines, ablations, learned) |

## Completed
- API with auth (Argon2id, sessions + CSRF, Bearer for mobile, TOTP MFA with replay guard), RBAC, rate limits,
  idempotency, encrypted storage, retention sweeper, immutable audit log, privacy export/deletion, operator CLI.
- Engines: Language Shield (rules v1.1.0 + mDeBERTa XNLI), Link Shield (static + optional SSRF-safe fetch),
  Voice Intelligence (VAD, quality, XLS-R + AST, faster-whisper, transcript analysis), Image (CF-ViT + tiles, faces,
  metadata, C2PA), Vision (frames, faces, temporal, audio track), Fusion v1 with abstention.
- Trust Circle (in-person invite codes, challenge–response, attempt limits, expiry).
- Web app + public site (AR/EN, RTL, dark mode, accessibility basics), competition mode with recorded results labelled.
- Admin console (overview, users & roles, models, privacy requests, reports, audit, security events, research runs).
- Flutter mobile app; CI builds an Android APK and an **unsigned** iOS IPA (IPA verified: arm64, iOS 15+).
- Research lab: manifests with licences/hashes, resumable runner, metrics with bootstrap CIs, LFCC baseline,
  real results for audio (3 sets), text (2 sets), images and constructed video clips; `docs/research/EVALUATION_RESULTS.md`.
- Docker Compose (validated with `docker compose config`), `.env.example`, GitHub Actions for mobile, 23 docs.

## Not completed / limitations
- Decision thresholds are uncalibrated priors: in the 50-case experiment 20 of 25 benign cases were flagged
  (needs verification / high risk); calibration on a larger dev set is pending.
- Planned 200-case competition experiment scaled down to 50 multimodal cases (CPU-only environment).
- Thresholds and reliability are priors, not yet calibrated on a large dev set.
- Mobile: no in-app recording or OS share-sheet yet; iOS build unsigned (needs your Apple Developer team);
  Android APK is debug-key signed (testing only). Nothing published to App Store / Google Play.
- Docker images were not built in this environment (compose config validated only); no external pen-test;
  CSP still uses `'unsafe-inline'` for Next.js bootstrap scripts; lip-sync analysis not implemented.
- The app cannot listen to phone, WhatsApp or FaceTime calls (by design and by OS restrictions).

## Hardware
CPU-only works (4+ cores, 8–16 GB RAM, ~15 GB disk for models). A voice note takes seconds to tens of seconds on CPU;
a GPU is optional.
