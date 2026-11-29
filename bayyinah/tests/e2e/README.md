# End-to-end tests (Playwright)

They run against a real, running stack:

```bash
# 1. backend (from bayyinah/)
uvicorn bayyinah_api.main:app --port 8000 &
python -m bayyinah_worker.main &
# 2. web
pnpm --filter @bayyinah/web build && pnpm --filter @bayyinah/web start &
# 3. tests
pnpm e2e
```

`@playwright/test` is pinned to 1.63.0 to match the browsers preinstalled in the
development container; elsewhere run `npx playwright install chromium` once.

**Rate limits:** the suite registers several accounts from 127.0.0.1. Start the API for E2E with a higher
sign-up limit, e.g. `BAYYINAH_RL_REGISTER_PER_HOUR_IP=1000 uvicorn bayyinah_api.main:app --port 8000`;
with the production default (10/hour/IP) later sign-ups correctly receive HTTP 429.
