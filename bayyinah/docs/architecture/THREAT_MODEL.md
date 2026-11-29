# Threat Model (STRIDE, summary)

| Threat | Example | Mitigation |
|---|---|---|
| Spoofing | credential stuffing; stolen TOTP code reused | rate limits + lockout; Argon2id; TOTP replay guard; admin MFA |
| Spoofing (social) | scammer asks the victim to "verify" with a number from the scam message | Trust Circle only reaches contacts paired earlier *in person*; challenge code shown only on the contact's device |
| Tampering | modified uploads, malformed media to exploit decoders | type sniffing, ffmpeg hardening, resource limits, isolated executor process |
| Repudiation | admin denies changing roles | immutable audit log with actor, request id, IP prefix |
| Information disclosure | IDOR on analyses; admin reading user content; logs leaking texts | owner-scoped 404s; admin sees counts only; encrypted sidecars; log redaction |
| Information disclosure (SSRF) | link analysis used to reach internal services | fetch off by default; DNS pinning; private ranges blocked per redirect |
| Denial of service | huge or long media, zip-bomb-like inputs | byte/duration/pixel caps, timeouts, RSS ceiling, bounded retries, queue |
| Elevation of privilege | self-granting admin | no HTTP path grants the first admin; role changes audited; admin cannot remove own admin role |
| Model evasion | adversarial audio/compression to fool detectors | multiple engines + fusion + abstention; voice evidence weighted by *measured* reliability; identity verification as an independent channel |
| Over-trust | users treat "low risk" as "safe" | low risk never green/"safe"; explicit uncertainty and coverage; recommended independent verification |
