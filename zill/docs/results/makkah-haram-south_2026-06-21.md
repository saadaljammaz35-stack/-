# Research batch — makkah-haram-south — 2026-06-21

> OpenStreetMap data with incomplete heights; modelled exposure, not field-measured.

- Dataset: `makkah-haram-south` (real), version `a89b3c878ea2aa84`
- Generated: 2026-12-05T14:07:40.779Z on Node v22.23.5
- Preferences: mode `adaptive`, max time increase 20%
- Cases: 48 (OK 48, NO_ROUTE 0, ERROR 0); closure cases 8
- Reduction % = (baseline direct sun − recommended direct sun) / baseline × 100; not computable when baseline = 0 (n computable = 44)

| Metric | Value |
|---|---|
| Recommendation differs from fastest | 14 / 48 |
| Mean direct-sun reduction | 10.2% |
| Median direct-sun reduction | 0.0% |
| Range | -6.6% … 63.1% |
| Cases with reduction / increase / unchanged | 12 / 2 / 30 |
| Mean walking-time increase | 2.1% (max 13.0%) |
| Mean longest-continuous-sun reduction | 13.5% |
| Mean unknown-exposure share | 4.0% |
| Closure cases avoided | 8 / 8 |
| Mean / max calculation time per case | 29.5 ms / 70.9 ms |

Files: `makkah-haram-south_2026-06-21.csv`, `makkah-haram-south_2026-06-21.json`. Re-run with `npm run research:batch -- makkah-haram-south 2026-06-21 40`.
