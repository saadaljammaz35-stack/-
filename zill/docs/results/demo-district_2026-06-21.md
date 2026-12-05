# Research batch — demo-district — 2026-06-21

> SIMULATED DATA — shows engine behaviour on a synthetic district; not evidence of field performance.

- Dataset: `demo-district` (demo), version `da5fe3e568b3dfd9`
- Generated: 2026-12-05T14:07:38.368Z on Node v22.23.5
- Preferences: mode `adaptive`, max time increase 20%
- Cases: 48 (OK 48, NO_ROUTE 0, ERROR 0); closure cases 8
- Reduction % = (baseline direct sun − recommended direct sun) / baseline × 100; not computable when baseline = 0 (n computable = 46)

| Metric | Value |
|---|---|
| Recommendation differs from fastest | 40 / 48 |
| Mean direct-sun reduction | 37.6% |
| Median direct-sun reduction | 26.0% |
| Range | 0.0% … 95.5% |
| Cases with reduction / increase / unchanged | 40 / 0 / 6 |
| Mean walking-time increase | 2.8% (max 13.9%) |
| Mean longest-continuous-sun reduction | 40.5% |
| Mean unknown-exposure share | 4.1% |
| Closure cases avoided | 8 / 8 |
| Mean / max calculation time per case | 3.4 ms / 8.8 ms |

Files: `demo-district_2026-06-21.csv`, `demo-district_2026-06-21.json`. Re-run with `npm run research:batch -- demo-district 2026-06-21 40`.
