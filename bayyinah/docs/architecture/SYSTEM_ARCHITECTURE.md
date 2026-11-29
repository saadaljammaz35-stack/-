# System Architecture

```
 Browser (apps/web :3000)   Admin (apps/admin :3001)   Mobile (apps/mobile, Flutter)
          │ same-origin /api/v1 rewrite │                         │ Bearer token
          └──────────────┬──────────────┴─────────────────────────┘
                         ▼
              FastAPI API (services/api)  ── Redis (rate limits)
                │   │            │
                │   │            └── Encrypted object storage (local volume or S3, AES-256-GCM "BYN1")
                │   └── PostgreSQL 16 (26 tables, Alembic) ── job queue (FOR UPDATE SKIP LOCKED)
                ▼
          Worker (services/worker) → isolated executor process (timeouts, RSS ceiling, cancellation)
                └── engines (ai/*) + model runtime (services/inference, local open models, CPU by default)
```

* **Modular monolith API**: routers `auth`, `analyses`, `trust`, `privacy`, `admin`, `demo`, `system`; services layer;
  standard error envelope; request ids; JSON logs with redaction.
* **Upload path**: raw-body upload → magic-byte sniffing + blocked signatures → ffprobe (protocol whitelist, `prlimit`,
  timeouts, codec allow-lists, truncation check) → encrypted at rest with a per-file key → job enqueued.
* **Processing**: `analyze_media` job per input → engine output (signals + evidence + quality) → result stored as a
  redacted DB row + encrypted full sidecar → `fuse_case` job → case summary (five measures, decision).
* **Retention**: originals deleted `original_retention_hours` (24 h) after processing; results after 90 days;
  a sweeper in the worker enforces both.
* **Clients** poll `GET /analyses/{id}` for progress (`jobs[].progress/stage`) and read `/evidence` when done.
* **Ops**: operator CLI (`python -m bayyinah_api.cli`) for staff roles, model registry sync; admin console
  (MFA-only) shows counts, model status/latency, audit log, security events, research runs — never user content.

Stack: Python 3.13, FastAPI 0.165, SQLAlchemy 2.1, PostgreSQL 16, Redis 7, PyTorch 2.15 (CPU), transformers 5.24,
faster-whisper 1.2, OpenCV 5.1; Next.js 16.4.6, React 19.3.1, Tailwind 4.3.5; Flutter 3.50.1 / Dart 3.14.
