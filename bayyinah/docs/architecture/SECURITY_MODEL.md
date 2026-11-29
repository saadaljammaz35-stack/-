# Security Model

| Area | Control (implemented and tested) |
|---|---|
| Passwords | Argon2id; policy (≥10 chars, not containing the email); lockout after 5 failures for 15 min |
| Sessions | opaque random tokens, only SHA-256 stored; web: httpOnly `SameSite=Lax` cookie + double-submit CSRF; mobile: Bearer; idle + absolute expiry; password change revokes other sessions |
| MFA | TOTP (RFC 6238), secret AES-GCM-wrapped; **replay guard** (a code's time-step is accepted once); required for every admin endpoint |
| Authorisation | RBAC (user, admin, researcher, privacy_officer); owner-scoped queries — foreign ids return 404; no default admin (operator CLI grants roles, audited) |
| Admin privacy | admin endpoints return counts/states only; no access to user files, texts or results |
| Abuse | Redis fixed-window rate limits (login, register, analyses, uploads, verification); idempotency keys |
| Uploads | size/duration/pixel limits, magic-byte sniffing, blocked signatures, ffmpeg `-protocol_whitelist file,pipe`, `prlimit` (AS/CPU/FSIZE/NOFILE), timeouts, codec allow-lists, truncation checks |
| Storage | AES-256-GCM chunked encryption with per-file DEKs; S3 SSE; content only in encrypted sidecars |
| Links | never opened on the client; server fetch disabled by default; when enabled: DNS pinning, private/loopback/link-local blocked on every redirect, caps |
| Logging | JSON logs with key redaction; request ids; no content in logs |
| Audit | append-only `audit_logs` (DB trigger blocks UPDATE/DELETE) |
| Web | CSP without third-party origins, `frame-ancestors 'none'`, XFO DENY, nosniff, Permissions-Policy, HSTS in production |
| Config | production refuses dev secrets, insecure cookies, exposed docs, wildcard CORS, missing Redis |
| Trust Circle | invite codes and challenge codes stored as HMACs, single-use, expiring, attempt-limited |
| Mobile | token in Keychain/Keystore; Android cleartext only to emulator/loopback; iOS ATS local-networking only |

Known gaps: CSP still needs `'unsafe-inline'` for Next.js bootstrap scripts (nonce migration planned); no
external penetration test has been performed.
