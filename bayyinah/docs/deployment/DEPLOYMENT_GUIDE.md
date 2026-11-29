# Deployment Guide

## Requirements
Linux x86-64, Docker 24+ with Compose v2, 4+ CPU cores, 8–16 GB RAM, ~15 GB disk for models + media. GPU optional.

## Steps
```bash
cp .env.example .env            # fill POSTGRES_PASSWORD, BAYYINAH_SECRET_KEY, BAYYINAH_STORAGE_ENCRYPTION_KEY, domains
python scripts/models.py download && python scripts/models.py verify   # into ./var/models (checksums pinned)
docker compose up -d --build    # postgres, redis, migrate, api, worker, web (3000), admin (3001)
docker compose exec api python -m bayyinah_api.cli grant-role you@example.org admin   # after registering normally
```
Put a TLS reverse proxy (e.g. Caddy/Nginx) in front: `bayyinah.example.org → web:3000`,
`admin.bayyinah.example.org → admin:3001` (restrict by IP/VPN if possible). The API stays internal.
The API refuses to start in production with dev secrets, insecure cookies, exposed docs, wildcard CORS or no Redis.

## Local development (no Docker)
```bash
python -m venv .venv && .venv/bin/pip install -e ".[dev]"
alembic -c alembic.ini upgrade head
uvicorn bayyinah_api.main:app --port 8000 & python -m bayyinah_worker.main &
pnpm install && pnpm --filter @bayyinah/web dev   # http://localhost:3000
```

## Mobile builds
* CI (`.github/workflows/bayyinah-mobile.yml`) produces `bayyinah-android-apk` (release, debug-key signed — for
  testing) and `bayyinah-ios-unsigned-ipa` artifacts on each push.
* **Android release:** create an upload keystore, configure `android/key.properties` (never commit it), then
  `flutter build appbundle --dart-define=BAYYINAH_API_URL=https://api.example.org`.
* **iOS:** on macOS with Xcode, open `ios/Runner.xcworkspace` → Signing & Capabilities → select your Apple Developer
  team and bundle id → `flutter build ipa --dart-define=BAYYINAH_API_URL=https://api.example.org`. The unsigned CI
  IPA can also be re-signed with your certificate and provisioning profile. Nothing has been published to the stores.

## Operations
Backups: `pg_dump` + the storage volume (already encrypted). Retention is enforced by the worker sweeper.
Monitor: `/api/v1/health`, admin console (worker heartbeat, error rate, latency), JSON logs.

## Free public demo on Hugging Face Spaces (no secrets needed)
1. Create a free account at huggingface.co → **New Space** → name `bayyinah` → SDK **Docker** (blank) → hardware
   **CPU basic (free)** → Public → Create.
2. In the Space: **Files → Add file → Create a new file**, name it `Dockerfile`, paste
   [`deploy/huggingface/Dockerfile`](../../deploy/huggingface/Dockerfile), commit.
3. Wait for the build (≈15–30 min: it downloads the source from GitHub, builds the website, installs pinned Python
   packages and downloads/verifies the models). When the Space shows **Running**, the website and API are at
   `https://<username>-bayyinah.hf.space` (API under `/api/v1`).
4. In the mobile app: sign-in screen → **Server settings** → enter that address → **Test connection** → Save.

Everything (PostgreSQL, Redis, API, worker, website) runs in one container via `deploy/huggingface/start.sh`
in production mode. Free Spaces have no persistent disk: accounts and analyses are wiped when the Space restarts or
sleeps, and content is processed on Hugging Face's servers — suitable for demos and judging, not for real users' data.
To update, push to the branch and use **Settings → Factory rebuild** in the Space.
