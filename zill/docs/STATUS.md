# ZILL V1.0 — feature status

Labels:
- **TESTED**: implemented and covered by automated tests that passed for this delivery (see `TEST_LOG.md`).
- **IMPLEMENTED**: in the code and used, but not covered by an automated test.
- **PARTIAL**: works with stated gaps.
- **BLOCKED**: implemented, but could not run in this environment for an external reason.
- **NOT IMPLEMENTED**: absent.

Test references: `U` = Vitest unit, `I` = Vitest integration (API), `S01…S21` = Playwright scenario (each on 390×844,
768×1024, 1440×900 and 1920×1080), `P` = server ↔ on-device API parity test (`tests/integration/device-api.test.ts`),
`D01…D09` = Playwright scenario of the iOS app build (no server; 390×844 and 768×1024), `CI` = GitHub Actions macOS
job (`.github/workflows/zill-ios.yml`).

## Engines

| Feature | Status | Evidence / notes |
|---|---|---|
| Solar position, sunrise/sunset, Asia/Riyadh times | TESTED | U solar (NOAA cross-check ≤ 0.3°/0.5°), I `/api/solar`, S17 |
| Shadow classification with height intervals (UNKNOWN never counted as shade) | TESTED | U shadows, U exposure |
| Shadow polygons (definite + possible), concave and courtyard footprints | TESTED | U shadows (incl. agreement with ray cast on real OSM data), S06 |
| Pedestrian routing: A*, Dijkstra, Yen K-shortest, time-dependent shade search | TESTED | U routing, U adaptive |
| Exposure metrics (direct / shaded / unknown / night, longest continuous run, exposure range) | TESTED | U exposure |
| Estimated direct-radiation dose (kJ/m²) | PARTIAL | Computed only when Open-Meteo hourly radiation is available; otherwise «غير متاح» |
| Safety: closures, restricted edges, steps, wheelchair, steep slopes, re-validation | TESTED | U routing (Safety Engine), I Control, S13 |
| Adaptive recommendation with time tolerance and generated explanations | TESTED | U adaptive, S03 |
| Rest-stop routing with dwell time | TESTED | U adaptive, U exposure |
| Data quality counts and content hash | TESTED | U geo-quality, `npm run data:validate` |
| Research batches, reduction % (null when baseline = 0, negatives kept) | TESTED | I research, S15, S16 |
| Terrain / mountain shadows | NOT IMPLEMENTED | Flat ground assumed; very low sun (< 3°) reported as UNKNOWN |

## Data

| Feature | Status | Evidence / notes |
|---|---|---|
| Synthetic demo district, clearly labelled | TESTED | U geo-quality, S02 |
| OSM study area (Makkah, ≈ 880 × 830 m) with source, date, licence, completeness | TESTED | Parser U osm-parse; import ran once on 2026-12-05; I datasets; S02 |
| OSM import tool (`npm run data:import`) | IMPLEMENTED | Ran successfully once (raw response kept); the network step is not part of the automated tests |
| Dataset validation (`npm run data:validate`) | IMPLEMENTED | Both datasets pass (1 warning: a place 62 m from the network) |
| Demo and real results never mixed | TESTED | S16, I research, `datasetMode` in every response |
| Official crowd-management / tafweej / closure feeds | NOT IMPLEMENTED | No such data is used, by design; no government API is invented |
| Field-measured shade or temperature data | NOT IMPLEMENTED | All exposure figures are model outputs |

## Application

| Feature | Status | Evidence / notes |
|---|---|---|
| Home: trip planner, data mode switch, info cards | TESTED | S01, S02 |
| Places map `/places` (the Map tab): only the dataset's places and service points as named pins; overlapping labels hidden; tap → card (name, type, service status and source from the data, start / go actions allowed by the place kind) | TESTED | S21 (four viewports, demo), D09 (app build, real data, keyboard), S19 (control names) |
| Exposure map `/map` («خريطة الظل» in the menu): 13 layers, colour + pattern encoding, legend, feature details | TESTED | S06, S07 (layer toggles, 3D) |
| Time slider with real shadow recomputation | TESTED | S06 (sun position and shadows change), S07 (night) |
| Pick origin/destination on the map | TESTED | S08 |
| Route comparison: cards, exposure bars, table, explanations, warnings, constraints | TESTED | S03, S04 |
| Navigation: step list, live position after permission | PARTIAL | Steps TESTED (S05). Live tracking shows the position and warns outside the data area; there is **no off-route detection or automatic re-routing**, and it was not tested with a moving device |
| Services: filter, sort by device location, route to a service | TESTED | S09 |
| Settings: route mode, tolerance, speed, accessibility, persistence | TESTED | S10 |
| Arabic RTL (default) and English | TESTED | S01, S10 |
| Najdi variant (UI text only; safety text in Fusha) | IMPLEMENTED | Selectable in settings; not covered by e2e |
| Other languages | NOT IMPLEMENTED | By rule: only after professional translation and review |
| Light / dark theme | TESTED | S11 |
| Responsive layout: floating tab bar (phone, tablet portrait), sidebar (desktop) | TESTED | All scenarios on four viewports |
| iOS-style look: system font, grouped cards, translucent bars, capsule buttons, iOS switches | IMPLEMENTED | Screenshots on four viewports and in WebKit. A web approximation (CSS blur), not the native Liquid Glass material. Reduced transparency / increased contrast / reduced motion variants are not covered by e2e |
| Desktop dashboard with map, comparison panel and time slider together | PARTIAL | `/routes` shows map and comparison side by side; the time slider is on `/map` |
| Installable PWA (manifest, icons) | PARTIAL | Manifest and icons TESTED (S20). No service worker: no offline mode; installation not tested on a device |
| Basemap (OpenFreeMap) | TESTED | Loads in the test browser (real-data screenshot); attribution shown |
| Offline basemap fallback | IMPLEMENTED | 9 s timeout or style error → plain background and a notice; not forced in tests |
| Status, about (sources, privacy, licences, disclaimer), welcome | TESTED | S20 |

## ZILL Control

| Feature | Status | Evidence / notes |
|---|---|---|
| Write protection: bearer token / loopback-only local mode / read-only | TESTED | I Control (read-only, token, cross-origin refusal), S12 (local mode) |
| Closures and restrictions with reason and validity period, applied to routing | TESTED | I Control, S13 (route plan shows 1 active restriction) |
| Reopen / delete restrictions | TESTED | I Control (reopen), S13 (delete) |
| Service availability with operator note, reflected in the public services page | TESTED | I Control, S14 |
| Network shade forecast (half-hourly) with chart and table view | TESTED | I Control, S12 |
| Alerts derived from real state (closures, data gaps, unavailable services) | TESTED | I Control, S13 |
| Audit log | TESTED | I Control, S13 |
| Individual operator accounts and roles | NOT IMPLEMENTED | One shared token; the audit actor is `token-holder` or `local-operator` |
| Supabase (optional backend) | NOT IMPLEMENTED | Control state is a local JSON file (or memory) |

## APIs, security, privacy, quality

| Feature | Status | Evidence / notes |
|---|---|---|
| Zod validation, structured errors, no stack traces | TESTED | I (all routes), S17 |
| Rate limiting with `Retry-After` | TESTED | I routes |
| Security headers (CSP, frame-ancestors, nosniff, no X-Powered-By) | TESTED | S18 |
| Location used only after permission, never stored on the server | IMPLEMENTED | Code review; sorting happens in the browser |
| Accessibility basics (names, alt text, skip link, landmarks, non-colour encoding) | TESTED | S19 on four pages × four viewports |
| Full WCAG 2.2 AA conformance | PARTIAL | No manual audit with screen readers or contrast tooling across all states |
| Live weather (Open-Meteo) | BLOCKED | Code path TESTED with recorded responses (I weather). From this sandbox Open-Meteo answers HTTP 429 (shared egress IP), so the app shows «غير متاح» with the error code, as designed |
| Typecheck, lint, unit/integration, e2e, build | TESTED | `TEST_LOG.md` |
| Public deployment | NOT IMPLEMENTED | No deployment was made, so no link is given. A public deployment must set `ZILL_CONTROL_TOKEN` (or leave Control read-only) |

## iOS app (on-device build, see `IOS.md`)

| Feature | Status | Evidence / notes |
|---|---|---|
| Same endpoint table for server and app; on-device answers equal the server's (27-request session incl. errors) | TESTED | P |
| Engines and both datasets inside the app (Web Worker), no server, no `/api/` request on the network | TESTED | D01–D03 (worker mode asserted) |
| Routes, navigation steps, exposure map shadows (demo and real data) on the device | TESTED | D02, D03 |
| Works offline (routing, shadows); weather shows «غير متاح» | TESTED | D07 |
| ZILL Control on the device: kept on this phone across restarts, applied to its routing | TESTED | D04, D05, P. Per-device only: no sync, no operator accounts, no authentication (it changes only this phone's routes) |
| Research Lab and CSV export on the device | TESTED | D06 |
| Opens on the real OSM study area (web build: demo district); an install that stored the old demo default moves to it once | TESTED | D01 (first launch); stored-state migration checked once by script |
| Honest copy for the app (privacy, sources, Control scope) | TESTED | D08 |
| Safe areas (notch, home indicator) | IMPLEMENTED | `viewport-fit=cover` + `env(safe-area-inset-*)`; not checked on a device |
| Unsigned IPA built on macOS | TESTED | CI job `ipa` (Xcode 26.6), every run; signing is done by the user with their own Apple ID |
| App launch in the iOS Simulator, on-device API starts in WKWebView (`/`, `/status`) | TESTED | CI job `simulator`, runs 1–4 (`TEST_LOG.md` §10) |
| Map page in the iOS Simulator | BLOCKED | WebKit's GPU process stops on GitHub's virtual Mac (Simulator Metal service lost; crash reports in `TEST_LOG.md` §10). The map is covered in WebKit (D03 waits for the WebGL canvas on demo and real data); unverified on a real iPhone |
| App-build scenarios in WebKit | TESTED | CI job `simulator` (Playwright WebKit, 390×844): 8/8 in runs 2–4 |
| Installation and use on a real iPhone | NOT TESTED | No device available; installation steps in `IOS.md` follow the tools' documented flow |
| App Store / TestFlight distribution | NOT IMPLEMENTED | Needs a paid Apple Developer membership; not used |

## Known limitations (summary)

1. Exposure is **modelled**, not measured: flat ground, OSM footprints and heights (38 % unknown in the study area),
   no trees except mapped canopies, no reflections or heat from surfaces.
2. The real dataset covers a small pilot area only (≈ 880 × 830 m). It is not field-verified.
3. No official data (closures, crowd management, tafweej). Restrictions exist only if an operator enters them.
4. The recommendation is the best of a finite set of candidates (up to 6 returned, typically 5–7 evaluated), not a
   proven optimum.
5. Research Lab numbers on the demo district describe engine behaviour on synthetic data; they are not evidence of
   field performance. Numbers on the OSM area are model outputs on incomplete data.
6. Rate limiting is in-memory per process and keyed by `X-Forwarded-For`, which is reliable only behind a proxy you
   control.
7. Shadow polygons on the real dataset take ≈ 0.4–0.6 s per new instant on this machine (cached afterwards).
8. The iOS app is unsigned: each user signs it with their own Apple ID; a free Apple ID install lasts 7 days.
   ZILL Control in the app is a per-phone demonstration, not a shared operator panel.
