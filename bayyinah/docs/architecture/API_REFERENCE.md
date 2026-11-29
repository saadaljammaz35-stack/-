# API Reference

Generated from the running FastAPI app by `scripts/gen_docs.py` — 57 paths. Machine-readable spec: [`openapi.json`](openapi.json). Base path `/api/v1`.

**Auth:** web uses an httpOnly session cookie + double-submit CSRF (`X-CSRF-Token`); mobile uses `Authorization: Bearer`. Every error is `{"error": {"code", "message", "request_id", "details"}}`. Unsafe creates accept `Idempotency-Key`. Other users' resources always answer 404 (no existence oracle).

## admin

| Method | Path | Summary |
|---|---|---|
| `GET` | `/api/v1/admin/overview` | Overview |
| `GET` | `/api/v1/admin/users` | Users |
| `POST` | `/api/v1/admin/users/{user_id}/roles` | Change Role |
| `POST` | `/api/v1/admin/users/{user_id}/status` | Change Status |
| `GET` | `/api/v1/admin/models` | Models |
| `POST` | `/api/v1/admin/models/sync` | Models Sync |
| `GET` | `/api/v1/admin/privacy-requests` | Privacy Requests |
| `GET` | `/api/v1/admin/feedback` | List Feedback |
| `PATCH` | `/api/v1/admin/feedback/{fb_id}` | Update Feedback |
| `GET` | `/api/v1/admin/contact-messages` | Contact Messages |
| `PATCH` | `/api/v1/admin/contact-messages/{msg_id}` | Update Contact |
| `GET` | `/api/v1/admin/audit-logs` | Audit Logs |
| `GET` | `/api/v1/admin/security-events` | Security Events |
| `GET` | `/api/v1/admin/research` | Research |

## analyses

| Method | Path | Summary |
|---|---|---|
| `POST` | `/api/v1/analyses` | Create Analysis |
| `GET` | `/api/v1/analyses` | List Analyses |
| `GET` | `/api/v1/analyses/{case_id}` | Get Analysis |
| `DELETE` | `/api/v1/analyses/{case_id}` | Delete Analysis |
| `POST` | `/api/v1/analyses/{case_id}/upload` | Upload |
| `POST` | `/api/v1/analyses/{case_id}/content` | Add Content |
| `DELETE` | `/api/v1/analyses/{case_id}/media/{media_id}` | Delete Media Original |
| `POST` | `/api/v1/analyses/{case_id}/start` | Start |
| `POST` | `/api/v1/analyses/{case_id}/cancel` | Cancel |
| `GET` | `/api/v1/analyses/{case_id}/evidence` | Evidence |
| `GET` | `/api/v1/analyses/{case_id}/report` | Report |
| `GET` | `/api/v1/analyses/{case_id}/artifacts/{result_id}/{name}` | Artifact |

## auth

| Method | Path | Summary |
|---|---|---|
| `POST` | `/api/v1/auth/register` | Register |
| `POST` | `/api/v1/auth/login` | Login |
| `POST` | `/api/v1/auth/logout` | Logout |
| `POST` | `/api/v1/auth/logout-all` | Logout All |
| `GET` | `/api/v1/auth/session` | Session Info |
| `GET` | `/api/v1/auth/me` | Me |
| `PATCH` | `/api/v1/auth/me` | Update Me |
| `POST` | `/api/v1/auth/password` | Change Password |
| `POST` | `/api/v1/auth/guardian-consent` | Guardian Consent |
| `POST` | `/api/v1/auth/mfa/setup` | Mfa Setup |
| `POST` | `/api/v1/auth/mfa/enable` | Mfa Enable |
| `POST` | `/api/v1/auth/mfa/verify` | Mfa Verify |

## competition-mode

| Method | Path | Summary |
|---|---|---|
| `GET` | `/api/v1/demo/cases` | Cases |
| `POST` | `/api/v1/demo/cases/{case_id}/run` | Run |
| `GET` | `/api/v1/demo/recorded/{case_id}` | Recorded |

## jobs

| Method | Path | Summary |
|---|---|---|
| `GET` | `/api/v1/jobs/{job_id}` | Get Job |

## system

| Method | Path | Summary |
|---|---|---|
| `GET` | `/api/v1/health` | Health |
| `GET` | `/api/v1/readiness` | Readiness |
| `GET` | `/api/v1/models/status` | Models Status |
| `GET` | `/api/v1/research/summary` | Research Summary |
| `POST` | `/api/v1/privacy/export` | Privacy Export |
| `GET` | `/api/v1/privacy/export/{req_id}/download` | Privacy Export Download |
| `GET` | `/api/v1/privacy/requests` | Privacy Requests |
| `POST` | `/api/v1/privacy/delete` | Privacy Delete |
| `POST` | `/api/v1/feedback` | Feedback |
| `POST` | `/api/v1/contact` | Contact |

## trust-circle

| Method | Path | Summary |
|---|---|---|
| `GET` | `/api/v1/trust/contacts` | Contacts |
| `POST` | `/api/v1/trust/contacts` | Create Contact |
| `POST` | `/api/v1/trust/contacts/redeem` | Redeem |
| `DELETE` | `/api/v1/trust/contacts/{contact_id}` | Revoke |
| `GET` | `/api/v1/trust/requests` | Requests |
| `POST` | `/api/v1/trust/requests` | Create Request |
| `POST` | `/api/v1/trust/requests/{request_id}/respond` | Respond |
| `POST` | `/api/v1/trust/requests/{request_id}/challenge` | Challenge |
| `POST` | `/api/v1/trust/requests/{request_id}/no-code` | No Code |
| `POST` | `/api/v1/trust/requests/{request_id}/cancel` | Cancel |
