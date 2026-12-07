# Test log — ZILL V1.0

Sections 1–7 and 9 are the real output of the checks run for this delivery, generated from the terminal logs and
result files and only formatted into Markdown. Sections 1, 2, 5 and 9 were re-run on 2026-12-07 after the
places map (the Map tab, S21 and D09) was added; sections 3, 4, 6 and 7 are from 2026-12-05 (the later changes
touched only the interface, not the engines or data). Section 8 is a written summary of problems found while verifying. Re-run
everything with the commands in each heading.

**Run environment**

```
date: 2026-12-07T17:12:00Z (re-run of sections 1, 2, 5, 9; sections 3, 4, 6, 7: 2026-12-05T18:37:14Z)
node: v22.23.5 · npm: 10.9.9 · Intel(R) Xeon(R) Processor @ 2.10GHz · 4 vCPU
```

## 1. Static checks

### `npm run typecheck`
```
exit 0 (no errors)
```

### `npm run lint`
```
exit 0 (no problems)
```

### `npm audit --omit=dev`
```
found 0 vulnerabilities
```

## 2. Unit and integration tests — `npm test` (Vitest)

```
Test Files  9 passed (9)
Tests  151 passed (151)
Duration  2.73s (tests 83%, import 12%, transform 5%)
```

151 tests, all passed (0 failed). Integration tests call the real route handlers in-process with an in-memory Control
store and a non-Riyadh device time zone (`TZ=America/Los_Angeles`). `tests/integration/device-api.test.ts` runs one scripted
session against the server route handlers and the same session against the on-device runtime of the iOS app, and
compares every answer.

<details><summary><code>tests/integration/api.test.ts</code> — 24 tests</summary>

- ✓ GET /api/health > reports engine self-checks
- ✓ GET /api/solar > returns position with conventions and local times
- ✓ GET /api/solar > rejects invalid coordinates with 422
- ✓ POST /api/shadows > returns GeoJSON shadows for a daytime instant and caches it
- ✓ POST /api/shadows > returns no shadows at night
- ✓ POST /api/shadows > 400 on malformed JSON, 404 on unknown dataset, 413 on huge body
- ✓ POST /api/routes > plans and compares routes on demo data
- ✓ POST /api/routes > plans on the real OSM dataset (study area places)
- ✓ POST /api/routes > reports far points as a planning status, not a crash
- ✓ POST /api/routes > validates input (422) and unknown places (422)
- ✓ POST /api/routes > rate-limits with 429 and Retry-After
- ✓ datasets, layers, services > lists datasets with mode, source and limitations
- ✓ datasets, layers, services > serves GeoJSON layers and 422 for unknown layers
- ✓ datasets, layers, services > services with straight-line distance when a position is given
- ✓ weather > is reported unavailable (never invented) when disabled
- ✓ weather > parses the provider response and handles failures
- ✓ ZILL Control > is read-only without a token or local mode
- ✓ ZILL Control > requires the bearer token when one is configured
- ✓ ZILL Control > refuses cross-origin writes
- ✓ ZILL Control > a closure created in Control changes routing; reopening restores it; everything is audited
- ✓ ZILL Control > rejects unknown edges and invalid windows
- ✓ ZILL Control > service availability updates flow into the services API and alerts
- ✓ ZILL Control > shadow forecast is computed by the engines for each half hour
- ✓ Research Lab > runs a deterministic batch of ≥30 cases with honest metrics

</details>

<details><summary><code>tests/integration/device-api.test.ts</code> — 33 tests</summary>

- ✓ on-device API (iOS build) > bundles exactly the datasets the server reads from data/
- ✓ on-device API (iOS build) > answers every request of a scripted session with the server’s status codes
- ✓ on-device API (iOS build) > step 0 (GET /api/health) returns the same body
- ✓ on-device API (iOS build) > step 1 (GET /api/datasets) returns the same body
- ✓ on-device API (iOS build) > step 2 (GET /api/datasets/demo-district) returns the same body
- ✓ on-device API (iOS build) > step 3 (GET /api/datasets/makkah-haram-south) returns the same body
- ✓ on-device API (iOS build) > step 4 (GET /api/datasets/demo-district/layers/network) returns the same body
- ✓ on-device API (iOS build) > step 5 (GET /api/datasets/makkah-haram-south/layers/buildings) returns the same body
- ✓ on-device API (iOS build) > step 6 (GET /api/solar?lat=21.4225&lng=39.8262&time=2026-06-21T09:00:00Z) returns the same body
- ✓ on-device API (iOS build) > step 7 (POST /api/shadows) returns the same body
- ✓ on-device API (iOS build) > step 8 (POST /api/shadows) returns the same body
- ✓ on-device API (iOS build) > step 9 (POST /api/routes) returns the same body
- ✓ on-device API (iOS build) > step 10 (GET /api/services?datasetId=demo-district&type=water&lat=21.4225&lng=39.8262) returns the same body
- ✓ on-device API (iOS build) > step 11 (GET /api/control/forecast?datasetId=demo-district&date=2026-06-21) returns the same body
- ✓ on-device API (iOS build) > step 12 (POST /api/control/restrictions) returns the same body
- ✓ on-device API (iOS build) > step 13 (GET /api/control/state?datasetId=demo-district) returns the same body
- ✓ on-device API (iOS build) > step 14 (POST /api/routes) returns the same body
- ✓ on-device API (iOS build) > step 15 (PATCH /api/control/restrictions/{id}) returns the same body
- ✓ on-device API (iOS build) > step 16 (PATCH /api/control/services/w1) returns the same body
- ✓ on-device API (iOS build) > step 17 (GET /api/services?datasetId=demo-district) returns the same body
- ✓ on-device API (iOS build) > step 18 (DELETE /api/control/restrictions/{id}) returns the same body
- ✓ on-device API (iOS build) > step 19 (POST /api/research/run) returns the same body
- ✓ on-device API (iOS build) > step 20 (POST /api/routes) returns the same body
- ✓ on-device API (iOS build) > step 21 (POST /api/routes) returns the same body
- ✓ on-device API (iOS build) > step 22 (GET /api/datasets/unknown-dataset) returns the same body
- ✓ on-device API (iOS build) > step 23 (GET /api/solar?lat=999&lng=0) returns the same body
- ✓ on-device API (iOS build) > step 24 (POST /api/routes) returns the same body
- ✓ on-device API (iOS build) > step 25 (PATCH /api/control/restrictions/not-a-uuid) returns the same body
- ✓ on-device API (iOS build) > step 26 (DELETE /api/control/restrictions/00000000-0000-4000-8000-000000000000) returns the same body
- ✓ on-device API (iOS build) > applies a closure created on the device to route planning, like the server
- ✓ on-device API (iOS build) > records the device actor and hands every Control change to the host for storage
- ✓ on-device API (iOS build) > reports that the engines run on the device
- ✓ on-device API (iOS build) > refuses unknown paths and wrong methods

</details>

<details><summary><code>tests/unit/adaptive.test.ts</code> — 16 tests</summary>

- ✓ ZILL Adaptive Engine > adaptive mode reduces direct and continuous sun vs the fastest route, within the time limit
- ✓ ZILL Adaptive Engine > fastest and shortest modes recommend the matching route
- ✓ ZILL Adaptive Engine > shade mode never chooses more direct sun than adaptive mode
- ✓ ZILL Adaptive Engine > a 0% time limit keeps the recommendation as fast as the fastest route
- ✓ ZILL Adaptive Engine > a closure on the recommended route forces a re-plan that avoids the closed edge
- ✓ ZILL Adaptive Engine > closing everything yields an explicit status, not a fabricated route
- ✓ ZILL Adaptive Engine > wheelchair routing never uses steps; without it the stairs are used when faster
- ✓ ZILL Adaptive Engine > walking speed changes the walking time (and the exposure evaluation)
- ✓ ZILL Adaptive Engine > at night the engine does not pretend to optimise shade
- ✓ ZILL Adaptive Engine > unknown exposure is reported and penalised, never counted as shade
- ✓ ZILL Adaptive Engine > rejects far-away and identical points with explicit statuses
- ✓ ZILL Adaptive Engine > is deterministic for identical inputs
- ✓ ZILL Adaptive Engine > demo routes are labelled as simulated and carry the official-instructions warning
- ✓ ZILL Adaptive Engine > can route through a rest point with a dwell stop
- ✓ score function > prefers distributed exposure over one long continuous stretch of equal total
- ✓ score function > fastest/shortest weights are pure walking time

</details>

<details><summary><code>tests/unit/exposure.test.ts</code> — 12 tests</summary>

- ✓ Exposure Engine > fully covered path → 100% shaded
- ✓ Exposure Engine > fully exposed path → all direct sun, one continuous run
- ✓ Exposure Engine > mixed path: the part north of a tall building is shaded at noon
- ✓ Exposure Engine > state durations always sum to the walking time
- ✓ Exposure Engine > unknown heights are never counted as shade and produce an exposure range
- ✓ Exposure Engine > night trip → no direct sun at all
- ✓ Exposure Engine > walking speed scales exposure time
- ✓ Exposure Engine > steps slow the walker down (speed factor)
- ✓ Exposure Engine > shadows are re-evaluated along the trip, not frozen at departure
- ✓ Exposure Engine > rest stop dwell under cover breaks the continuous-sun run
- ✓ Continuous Exposure Analyzer > computes the longest run from the ORDER of pieces
- ✓ Continuous Exposure Analyzer > unknown is not a confirmed shaded break; night breaks a run

</details>

<details><summary><code>tests/unit/geo-quality.test.ts</code> — 9 tests</summary>

- ✓ local metric projection > round-trips coordinates to sub-millimetre precision
- ✓ local metric projection > measures metric distances (1 arc-minute of latitude ≈ 1843 m at 21°N)
- ✓ local metric projection > true north maps to +y near the origin
- ✓ planar helpers > polyline length, interpolation and slicing
- ✓ planar helpers > closest point on a polyline
- ✓ planar helpers > segment vs polygon: inside / partial / outside
- ✓ Data Quality Engine > counts height provenance without inventing confidence percentages
- ✓ Data Quality Engine > dataset version is a stable content hash
- ✓ Data Quality Engine > demo and real datasets declare their mode and limitations

</details>

<details><summary><code>tests/unit/osm-parse.test.ts</code> — 8 tests</summary>

- ✓ OSM tag parsing > parses heights with units and rejects garbage
- ✓ OSM tag parsing > parses levels and incline
- ✓ OSM tag parsing > maps wheelchair and covered tags without guessing
- ✓ OSM tag parsing > excludes non-walkable ways
- ✓ OSM tag parsing > assembles multipolygon rings from member ways
- ✓ parseOverpass > keeps height provenance: reported, estimated from levels, unknown
- ✓ parseOverpass > splits ways at shared nodes and never connects crossing bridges
- ✓ parseOverpass > reads covered status and services

</details>

<details><summary><code>tests/unit/routing.test.ts</code> — 16 tests</summary>

- ✓ MinHeap > pops in priority order
- ✓ Graph routing > shortest (distance) takes the stairs, fastest (time) avoids them
- ✓ Graph routing > A* with an admissible heuristic returns the same cost as Dijkstra
- ✓ Graph routing > closed edges are never used
- ✓ Graph routing > returns null when no path exists
- ✓ Graph routing > respects pedestrian one-way edges
- ✓ Graph routing > Yen's K-shortest returns distinct loopless paths in non-decreasing cost
- ✓ Graph routing > snap-to-graph rejects points too far from the network
- ✓ Graph routing > virtual origin/destination on the same edge are connected directly
- ✓ Graph routing > does not connect a footbridge to the street it crosses (no shared node)
- ✓ Graph routing > every route edge follows the street network (no shortcut through buildings)
- ✓ Safety Engine > wheelchair / avoid-steps excludes steps
- ✓ Safety Engine > restriction activity follows its validity window and the trip horizon
- ✓ Safety Engine > RESTRICTED edges are excluded, UNVERIFIED are allowed but reported
- ✓ Safety Engine > re-validation catches a route that uses an excluded edge
- ✓ Safety Engine > unknown wheelchair status is never reported as accessible

</details>

<details><summary><code>tests/unit/shadows.test.ts</code> — 19 tests</summary>

- ✓ shadow length formula > 10 m building, sun at 45° → 10 m shadow
- ✓ shadow length formula > length changes with altitude as H / tan(α)
- ✓ shadow length formula > never yields NaN and handles horizon / night / zero height
- ✓ shadow length formula > capped length is finite near the horizon
- ✓ ray-cast classification > sun from the south at 45°: 10 m shadow towards the north
- ✓ ray-cast classification > sun from the east: shadow points west
- ✓ ray-cast classification > night → no direct sun
- ✓ ray-cast classification > building without height: definite only within the 1-storey lower bound, then UNKNOWN, then sun
- ✓ ray-cast classification > canopy plate: the shade moves away from under the canopy as the sun lowers
- ✓ ray-cast classification > real-data coverage edge: points whose sun ray leaves the imported area are UNKNOWN
- ✓ ray-cast classification > very low sun without a definite shadow is UNKNOWN (terrain not modelled)
- ✓ shadow polygons > 10×10×10 m building, sun 45° south: shadow area = footprint ⊕ 10 m segment = 200 m²
- ✓ shadow polygons > overlapping shadows are dissolved (no double counting)
- ✓ shadow polygons > concave footprints are not filled by a convex hull
- ✓ shadow polygons > courtyard (polygon with hole) keeps the unshaded part of the hole
- ✓ shadow polygons > invalid (self-intersecting) footprints do not crash the engine
- ✓ shadow polygons > returns nothing at night
- ✓ shadow polygons > polygon display layer agrees with the exact ray cast (demo district, several times)
- ✓ shadow polygons > real OSM dataset: polygons are finite and agree with the exact ray cast

</details>

<details><summary><code>tests/unit/solar.test.ts</code> — 14 tests</summary>

- ✓ SunCalc adapter > detects the installed SunCalc 2.x convention (degrees, from north)
- ✓ SunCalc adapter > detects and normalises the SunCalc 1.x convention (radians, from south)
- ✓ SunCalc adapter > converts radians to degrees and south-based to north-based
- ✓ Solar Engine directions (Makkah) > morning sun is in the east
- ✓ Solar Engine directions (Makkah) > afternoon sun is in the west
- ✓ Solar Engine directions (Makkah) > winter solar noon: sun due south at ~45°, shadow points north
- ✓ Solar Engine directions (Makkah) > June solar noon: Makkah is south of the subsolar point, so the sun is NORTH of zenith
- ✓ Solar Engine directions (Makkah) > shadow bearing is always azimuth + 180°
- ✓ Solar Engine directions (Makkah) > reports night correctly
- ✓ Solar Engine directions (Makkah) > sunrise in Makkah on 5 Dec is between 06:30 and 07:00 local time
- ✓ Solar Engine directions (Makkah) > rejects invalid input
- ✓ device timezone independence > runs under a non-Riyadh device timezone in this test suite
- ✓ device timezone independence > gives identical results for the same instant expressed in different offsets
- ✓ cross-validation against an independent NOAA implementation > agrees within 0.3° altitude / 0.5° azimuth over a year of samples

</details>

## 3. Dataset validation — `npm run data:validate`

```
✓ demo/demo-district.json  [demo] id=demo-district  errors=0 warnings=0
✓ real/makkah-haram-south.json  [real] id=makkah-haram-south  errors=0 warnings=1
    warning place osm-node-6159271844 is 62 m from the network
```

## 4. Production build — `npm run build`

```
✓ Compiled successfully · TypeScript checked · 26/26 static pages generated
Route (app)
┌ ○ /
├ ○ /_not-found
├ ○ /about
├ ƒ /api/control/forecast
├ ƒ /api/control/restrictions
├ ƒ /api/control/restrictions/[id]
├ ƒ /api/control/services/[id]
├ ƒ /api/control/state
├ ƒ /api/datasets
├ ƒ /api/datasets/[id]
├ ƒ /api/datasets/[id]/layers/[layer]
├ ƒ /api/health
├ ƒ /api/research/run
├ ƒ /api/routes
├ ƒ /api/services
├ ƒ /api/shadows
├ ƒ /api/solar
├ ƒ /api/weather
├ ○ /control
├ ○ /manifest.webmanifest
├ ○ /map
├ ○ /navigate
├ ○ /preferences
├ ○ /research
├ ○ /routes
├ ○ /services
├ ○ /settings
├ ○ /status
└ ○ /welcome


○  (Static)   prerendered as static content
ƒ  (Dynamic)  server-rendered on demand
```

## 5. End-to-end — `npm run test:e2e` (Playwright, Chromium, production server)

Server: `next start` with `ZILL_CONTROL_LOCAL_MODE=true`, `ZILL_CONTROL_STORE=memory`,
`ZILL_DISABLE_RATE_LIMIT=true`. Each test fails on any uncaught page error or console error from the app itself.
Departure for route scenarios is fixed (21 June 2026, 10:30 Makkah time) so results do not depend on the hour of the
run.

| Scenario | mobile-390 | tablet-768 | desktop-1440 | desktop-1920 |
|---|---|---|---|---|
| S01 home: hero, trip planner, live info cards, RTL Arabic by default | ✓ 1.4 s | ✓ 0.8 s | ✓ 0.8 s | ✓ 0.6 s |
| S02 data modes: demo banner, switch to real OSM dataset and back | ✓ 0.8 s | ✓ 0.7 s | ✓ 0.7 s | ✓ 0.6 s |
| S03 route comparison: candidates, one recommendation, comparison table, explanations | ✓ 1.4 s | ✓ 1.3 s | ✓ 1.0 s | ✓ 1.8 s |
| S04 selecting an alternative route updates the selection state | ✓ 2.2 s | ✓ 2.9 s | ✓ 1.2 s | ✓ 1.9 s |
| S05 navigation view: turn-by-turn steps for the chosen route | ✓ 2.0 s | ✓ 2.0 s | ✓ 2.0 s | ✓ 2.0 s |
| S06 exposure map: 13 layers and real shadow recomputation from the time slider | ✓ 1.7 s | ✓ 2.9 s | ✓ 2.0 s | ✓ 1.9 s |
| S07 exposure map at night reports no direct sun; layers and 3D toggle respond | ✓ 2.5 s | ✓ 4.0 s | ✓ 2.8 s | ✓ 2.8 s |
| S08 pick a trip origin directly on the map | ✓ 1.7 s | ✓ 2.0 s | ✓ 1.9 s | ✓ 1.7 s |
| S09 services: filter by type, sort by device location, route to a service | ✓ 0.8 s | ✓ 1.0 s | ✓ 0.9 s | ✓ 0.9 s |
| S10 settings: route mode, tolerance, English UI persisted across reloads | ✓ 0.9 s | ✓ 1.0 s | ✓ 0.9 s | ✓ 0.9 s |
| S11 dark theme toggles and persists | ✓ 0.6 s | ✓ 0.8 s | ✓ 0.7 s | ✓ 0.7 s |
| S12 ZILL Control: auth mode stated, KPIs, services, forecast chart, audit log | ✓ 1.3 s | ✓ 1.3 s | ✓ 1.4 s | ✓ 1.4 s |
| S13 ZILL Control: a closure is saved, shown, applied to routing, then removed | ✓ 3.2 s | ✓ 3.7 s | ✓ 3.2 s | ✓ 3.4 s |
| S14 ZILL Control: service availability change reaches the public services list | ✓ 2.2 s | ✓ 2.2 s | ✓ 2.1 s | ✓ 2.7 s |
| S15 Research Lab: batch run with summary, per-case table and CSV export | ✓ 0.9 s | ✓ 0.8 s | ✓ 0.7 s | ✓ 0.8 s |
| S16 Research Lab: JSON export is self-describing; results never cross datasets | ✓ 1.1 s | ✓ 1.1 s | ✓ 1.0 s | ✓ 1.0 s |
| S17 API: validation errors are structured and leak no internals | ✓ 0.2 s | ✓ 0.2 s | ✓ 0.1 s | ✓ 0.1 s |
| S18 security headers on pages and APIs | ✓ 0.1 s | ✓ 0.1 s | ✓ 0.1 s | ✓ 0.1 s |
| S19 accessibility basics: skip link, landmarks, names for every control | ✓ 1.4 s | ✓ 1.2 s | ✓ 1.2 s | ✓ 1.4 s |
| S20 status, about, welcome and the web app manifest | ✓ 1.0 s | ✓ 0.9 s | ✓ 0.9 s | ✓ 0.9 s |
| S21 places map (the Map tab): only place and service pins; a pin opens a card that sets the trip | ✓ 3.1 s | ✓ 3.9 s | ✓ 3.1 s | ✓ 3.6 s |

Totals: expected 84, unexpected 0, flaky 0, skipped 0; wall time 129.5 s; started 2026-12-07T17:08:14.763Z.

Screenshots of these runs: `docs/screenshots/<viewport>/` (generated with `ZILL_E2E_SCREENSHOTS=1`).

## 6. Research batches — `npm run research:batch -- <dataset> 2026-06-21 40`

These are **model outputs**. The demo district is synthetic; its numbers show engine behaviour only. The OSM
numbers are computed on incomplete data (38 % unknown building heights) and are not field measurements.

### demo-district (SIMULATED)
- Cases: 48 (OK 48, NO_ROUTE 0, ERROR 0); closure cases 8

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

### makkah-haram-south (OpenStreetMap)
- Cases: 48 (OK 48, NO_ROUTE 0, ERROR 0); closure cases 8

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

Full per-case results: `docs/results/*.csv|json`.

## 7. Benchmark — `npm run bench`

Intel(R) Xeon(R) Processor @ 2.10GHz · 4 vCPU · Node v22.23.5 · generated 2026-12-05T14:07:30.352Z

| Dataset | Buildings / edges | Prepare | Shadows median / p95 / max (n) | planRoutes median / p95 / max (n) |
|---|---|---|---|---|
| demo-district (demo) | 44 / 51 | 7.75 ms | 3.21 / 11.76 / 34.81 ms (25) | 4.27 / 11.02 / 27.04 ms (40) |
| makkah-haram-south (real) | 1046 / 535 | 18.71 ms | 426.75 / 494.08 / 640.52 ms (25) | 24.71 / 65.67 / 78.86 ms (40) |

## 8. Issues found and fixed during verification

| Issue | Found by | Fix |
|---|---|---|
| Real-data shadow computation took up to 14 s (polygon-clipping sweep-line failure, then a quadratic fallback) | benchmark | 1 cm snapping, spatial sort, divide-and-conquer union; undissolved fallback so shade is never dropped |
| The new union treated single polygons as multipolygons (NaN coordinates) | unit tests (4 failures) | Normalise inputs to MultiPolygon; regression test on the real OSM dataset added |
| Real-data route planning p95 2.0 s (diagonal ray query boxes) | profiling | Exact ray/box slab test before each obstacle; 96 research cases re-run, identical results |
| 20 React Compiler lint errors (setState in effects, refs read during render) | ESLint | Derived state, a mount-snapshot hook for browser-only values, async-only state updates |
| Status page fetched twice on refresh | review | Nonce-driven effect |
| API answers 422 (not 400) for schema errors, as documented | e2e S17 | Test aligned with the documented contract |
| Route scenarios depended on the time of day of the run | screenshot review | Fixed departure in the e2e helper |
| Live weather unavailable: Open-Meteo HTTP 429 from this sandbox's shared IP | manual check | Not fixable here; the app shows «غير متاح» with the error code (see STATUS.md, BLOCKED) |
| iOS app: Turbopack copied the API worker source as a media file instead of bundling it, so the app quietly ran the API on the page | device e2e D01 (asserts worker mode) | Worker bundled with esbuild into `out/device/zill-api-worker.js` by `scripts/build-device.mjs` |
| iOS app: `node:crypto` reachable from the worker bundle | esbuild | Dataset hashing moved to `engines/confidence/metadata.ts` (used by scripts only) |
| iOS app: React hydration error #418 on hard loads of `/status`, `/map`, `/control` (the iOS asset handler serves `index.html` for every route) | device e2e | Shell renders the `/` state until hydrated; the home page replaces the URL with the requested route |
| Web build carried the device-only code and both datasets | bundle inspection | Turbopack alias to a stub transport for the web build |
| Capacitor CLI 8.3.8 critical advisory; `tar` advisories | `npm audit` | Capacitor 8.6.3; `tar` override 8.1.3 → 0 vulnerabilities |
| Turbopack "dynamic filesystem access" warnings after the dataset refactor | build output | Static `data/` path in the file-system dataset source |
| Redesign: the menu sheet was clipped to the navigation bar (a `backdrop-filter` makes an element the containing block of its fixed children) | screenshot review | Sheet rendered into `<body>` through a React portal |
| Redesign: on a phone-height map, the map buttons covered part of the OpenStreetMap attribution | iOS-build screenshot (D03) | Zoom and map tools in opposite top corners; map panel limited to 48 % of the height |
| Redesign: the navigation bar's fade also faded the data-mode notice | iOS-build screenshot (D01) | Fade limited to the last 10 px below the notice |

## 9. iOS app (on-device build)

The iOS app is the same interface with the engines and both datasets inside the app (see `docs/IOS.md`).

### `npm run build:device`

```
✓ Generating static pages using 3 workers (14/14)
Route (app)
┌ ○ /
├ ○ /_not-found
├ ○ /about
├ ○ /control
├ ○ /map
├ ○ /navigate
├ ○ /preferences
├ ○ /research
├ ○ /routes
├ ○ /services
├ ○ /settings
├ ○ /status
└ ○ /welcome

○  (Static)  prerendered as static content

[zill] device build OK: out/ 15.0 MB; API worker 1.4 MB with both datasets; no Route Handlers.
```

The script also checks that `out/` has no `api/` folder, that the worker contains both dataset ids and no
`node:` import, that the CSP meta tag is present, and that MapLibre's worker has a `.js` copy (see §10).

### `npm run test:e2e:device` (Playwright, Chromium)

`out/` is served by `scripts/serve-device.mjs`, which answers like Capacitor's iOS asset handler (a path without
a file extension gets `index.html`). No `/api/…` route exists on the network; D01–D03 and D09 assert that the page made
no `/api/` request, and D01 asserts that the engines ran in the Web Worker. Chromium stands in for the iOS
WebKit view here.

| Scenario | iphone-390 | ipad-768 |
|---|---|---|
| D01 starts without a server on the real data: home, data modes and status report on-device engines | ✓ 1.3 s | ✓ 1.4 s |
| D02 plans and compares routes on the device, then shows turn-by-turn steps | ✓ 2.2 s | ✓ 3.5 s |
| D03 exposure map: shadows are computed on the device for demo and real data | ✓ 5.4 s | ✓ 6.9 s |
| D04 ZILL Control on the device: closure kept on this phone across restarts and applied to routing | ✓ 4.6 s | ✓ 5.1 s |
| D05 service availability set on the device reaches the services list | ✓ 3.4 s | ✓ 3.6 s |
| D06 Research Lab runs on the device and exports CSV | ✓ 1.2 s | ✓ 1.5 s |
| D07 works offline: routing and shadows keep working without any network | ✓ 2.9 s | ✓ 2.8 s |
| D08 honest copy for the app build: about, privacy and Control scope | ✓ 0.8 s | ✓ 0.9 s |
| D09 places map (the Map tab) on the device: real places and services as pins, chosen by keyboard | ✓ 1.8 s | ✓ 3.1 s |

Totals: expected 18, unexpected 0, flaky 0, skipped 0; wall time 53.7 s; started 2026-12-07T17:10:44.471Z.

### `npx cap sync ios`

```
✔ Copying web assets from out to ios/App/App/public in 46.34ms
✔ Creating capacitor.config.json in ios/App/App in 1.10ms
✔ copy ios in 72.36ms
✔ Updating iOS plugins in 4.73ms
[info] All Capacitor plugins have a Package.swift file and will be included in Package.swift
[info] Writing Package.swift
✔ update ios in 44.09ms
[info] Sync finished in 0.138s
```

## 10. iOS build on GitHub Actions (macOS) — `.github/workflows/zill-ios.yml`

Runs on GitHub's hosted macOS runners for every push that touches `zill/`. Job `ipa`: `npm ci`, `npm test`,
`build:device`, `cap sync ios`, `xcodebuild` (Release, `iphoneos`, code signing off), packaging of
`ZILL-unsigned.ipa`. Job `simulator`: Debug build for the iOS Simulator, launch, app log check for
`[zill] on-device API ready (worker)` and absence of JavaScript errors, a screenshot; then D01–D08 in Playwright
WebKit. Results are taken from the check-run annotations of each run.

**Run 1 — commit `a424fdb`** (run 47555023664)

| Job | Result | Details (annotations) |
|---|---|---|
| Build unsigned IPA | ✓ success, 2 min 5 s | Xcode 26.6 (17F113); `ZILL-unsigned.ipa` 7.3 MB, `app.zill.research` v1.0, iOS 15.0+, sha256 `67e8e9534d9d7e6bd1c845cd2d7a8874bdaba4d77b06a81c1deda6a5676e78fa` |
| Run in iOS Simulator and WebKit | ✗ failure, 3 min 40 s | Simulator (iPhone 17 Pro, iOS 26.5) ✓: app log `⚡️  Loading app at capacitor://localhost...`, `⚡️  WebView loaded`, `⚡️  [info] - [zill] on-device API ready (worker)`, no JavaScript error. WebKit: 6 passed, 2 failed (D04, D07) |

The two WebKit failures were errors that WebKit reports when a test's own `page.goto`/`reload` cancels loads still
in flight (Next.js prefetches, MapLibre's worker script, basemap style): «… due to access control checks» and
MapLibre's «Worker failed to load». They did not occur in D02/D03, where the same pages load to the end. Changes
after run 1:

- The test fixture records exactly those WebKit messages, only within 3 s of a top-level navigation, as test notes
  instead of failures. Every other error still fails the test.
- Review of the failure showed a real risk for the app: MapLibre's worker is an ES module named `.mjs`, and the iOS
  asset handler types files by extension (`UTType`, then a fixed table without `mjs`). A module worker served as
  `application/octet-stream` would not start, and the map would show no layers. The app build now ships and loads
  a `.js` copy, and the Simulator check also starts the app on `/map` and waits for `[zill] map ready (layers
  rendered)` (logged on MapLibre's first `idle` event, which needs the worker).

**Run 2 — commit `1a33fe9`** (run 47556071864)

| Job | Result | Details (annotations) |
|---|---|---|
| Build unsigned IPA | ✓ success | `ZILL-unsigned.ipa` 7.5 MB, `app.zill.research` v1.0, iOS 15.0+, sha256 `9ee3765e22d1640bbfa9b3b427b38b37830975f04d691a1dfe94939ab87c3d17` |
| Run in iOS Simulator and WebKit | ✗ failure | WebKit: **8 passed**. Simulator `/`: on-device API ready ✓. Simulator `/map`: `TypeError: undefined is not an object (evaluating 'a.getStyle().layers')` and no `map ready` within 120 s |

Cause: the map's layer-visibility effect read `map.getStyle().layers` while a new style was still loading (MapLibre
returns `undefined` from `getStyle()` until the style has loaded), which can happen after a theme switch or the
offline fallback. The error stopped the map page. It did not occur in the Chromium or WebKit runs (different
timing), but the code was wrong on every platform. Fix: optional access; the effect runs again when ZILL layers are
installed on the new style. The app build also logs `Error` objects passed to `console.error` as text (they reach
the native log as `{}` otherwise).

**Run 3 — commit `f8a633f`** (run 47558255292): IPA ✓ (8.2 MB). WebKit **8 passed**. Simulator: boot took 6 min 35 s
(data migration); `/` printed nothing within 120 s; on `/map` the app log shows `WebView process terminated` three
times after `on-device API ready (worker)`. Logs alone did not tell why, so the check was extended (crash reports,
WebKit log, a launch on `/status`, one retry).

**Run 4 — commit `27304ae`** (run 47560183038)

| Job | Result | Details |
|---|---|---|
| Build unsigned IPA | ✓ success | `ZILL-unsigned.ipa` 7.5 MB, sha256 `9d251d75d56de9210ee1e7a877420b3ace404af7d8c1b49ef6979c4c750de10d` |
| Simulator `/` | ✓ | `Loading app at capacitor://localhost...`, `WebView loaded`, `[zill] on-device API ready (worker)` |
| Simulator `/status` | ✓ | same three lines, no JavaScript error |
| Simulator `/map` | ✗ not testable on this runner | Crash reports `com.apple.WebKit.GPU-*.ips` (3): `EXC_CRASH (SIGABRT)`, termination namespace `METAL`: «Connection to SimMetalHost … XPC service was lost: XPC_ERROR_CONNECTION_INTERRUPTED»; host model `VirtualMac2,1`. WebGL in the Simulator goes through SimMetalHost, which is lost on this virtual Mac; WebKit's GPU process stops and the page restarts. No JavaScript error was logged |
| WebKit (Playwright, same runner, host Metal) | ✓ 8 passed | D03 creates the MapLibre map (WebGL canvas) on demo and real data and computes shadows, with no page or console error; D02/D07 open map pages too |

Conclusion: the map page could not be exercised in the iOS Simulator on GitHub's virtual macOS runners; it is
covered by the WebKit scenarios, and **on a real iPhone it is unverified**. From run 5 the check records this case
as a warning (only when the SimMetalHost crash report is present and no JavaScript error was logged).


**Run 5 — commit `81edd72`** (run 47561849084; app opens on the real data): **both jobs ✓**

| Job | Result | Details |
|---|---|---|
| Build unsigned IPA | ✓ success | `ZILL-unsigned.ipa` 7.5 MB, `app.zill.research` v1.0, iOS 15.0+, sha256 `1dc0ffdfa79798feb6010c403f2eefab056a24ef47ac26d33eb342e2634ebcae` |
| Simulator `/`, `/status` (iPhone 17 Pro, iOS 26.5) | ✓ | `[zill] on-device API ready (worker)` seen, no JavaScript error |
| Simulator `/map` | ⚠ not testable on this runner | SimMetalHost lost again (warning annotation); no JavaScript error logged |
| WebKit (Playwright) | ✓ 8 passed | D01 now checks that the first launch shows the real data |

**Run 6 — commit `9cc52f1`** (run 47849305933; iOS-style redesign): **both jobs ✓** (Simulator job on attempt 3)

| Job | Result | Details |
|---|---|---|
| Build unsigned IPA | ✓ success | Xcode 26.6 (17F113); `ZILL-unsigned.ipa` 7.5 MB, `app.zill.research` v1.0, iOS 15.0+, sha256 `55ee50d7a72928306000565a291ab2166b43a221bd8efebf018f3051365397ae` |
| Run in iOS Simulator and WebKit, attempts 1–2 | — cancelled | «The job was not acquired by Runner of type hosted even after multiple attempts» (GitHub's macOS arm64 capacity); no step ran |
| Simulator `/`, `/status` (iPhone 17 Pro, iOS 26.5), attempt 3 | ✓ | `[zill] on-device API ready (worker)` seen, no JavaScript error. The screenshot shows the new interface in the system font (SF Arabic) |
| Simulator `/map` | ⚠ not testable on this runner | SimMetalHost lost again (warning annotation); no JavaScript error logged |
| WebKit (Playwright) | ✓ 8 passed | Same scenarios on the redesigned interface |

Seen in the WebKit screenshots, not caused by the redesign (run 5 shows the same): with the Arabic locale, the
`/map` date field is drawn as «2106//2026» in Playwright's macOS WebKit. iOS draws date fields with its own control;
how it looks on a real iPhone is unverified.

**Run 7 — commit `9c30666`** (run 47875266172; places map as the Map tab): **both jobs ✓** (IPA job on attempt 2)

| Job | Result | Details |
|---|---|---|
| Build unsigned IPA, attempt 1 | — cancelled | «The job was not acquired by Runner of type hosted even after multiple attempts» (GitHub's macOS arm64 capacity); no step ran |
| Build unsigned IPA, attempt 2 | ✓ success | Xcode 26.6 (17F113); `ZILL-unsigned.ipa` 7.9 MB, contains `public/places/`; sha256 `df372fa93e3adb47952e32f7d7d70dd122272953876cd60553ff87fe90779955` |
| Simulator `/`, `/status` (iPhone 17 Pro, iOS 26.5) | ✓ | `[zill] on-device API ready (worker)` seen, no JavaScript error |
| Simulator `/map` | ⚠ not testable on this runner | SimMetalHost lost again (warning annotation); no JavaScript error logged |
| WebKit (Playwright) | ✓ 9 passed | D01–D09; D09 opens the Map tab on the real data, chooses a gate pin with the keyboard and sets it as the start |
