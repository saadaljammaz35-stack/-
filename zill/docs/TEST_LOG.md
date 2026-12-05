# Test log — ZILL V1.0

Sections 1–7 are the real output of the checks run for this delivery (2026-12-05), generated from the terminal
logs and result files and only formatted into Markdown. Section 8 is a written summary of problems found while
verifying. Re-run everything with the commands in each heading.

**Run environment**

```
date: 2026-12-05T17:43:32Z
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
Test Files  8 passed (8)
      Tests  118 passed (118)
   Duration  2.10s (tests 72%, import 22%, transform 6%, worker 1%)
```

118 tests, all passed. Integration tests call the real route handlers in-process with an in-memory Control
store and a non-Riyadh device time zone (`TZ=America/Los_Angeles`).

<details><summary><code>tests/integration/api.test.ts</code> — 24 tests</summary>

- ✓ GET /api/health > reports engine self-checks
- ✓ GET /api/solar > rejects invalid coordinates with 422
- ✓ GET /api/solar > returns position with conventions and local times
- ✓ POST /api/routes > plans and compares routes on demo data
- ✓ POST /api/routes > plans on the real OSM dataset (study area places)
- ✓ POST /api/routes > rate-limits with 429 and Retry-After
- ✓ POST /api/routes > reports far points as a planning status, not a crash
- ✓ POST /api/routes > validates input (422) and unknown places (422)
- ✓ POST /api/shadows > 400 on malformed JSON, 404 on unknown dataset, 413 on huge body
- ✓ POST /api/shadows > returns GeoJSON shadows for a daytime instant and caches it
- ✓ POST /api/shadows > returns no shadows at night
- ✓ Research Lab > runs a deterministic batch of ≥30 cases with honest metrics
- ✓ ZILL Control > a closure created in Control changes routing; reopening restores it; everything is audited
- ✓ ZILL Control > is read-only without a token or local mode
- ✓ ZILL Control > refuses cross-origin writes
- ✓ ZILL Control > rejects unknown edges and invalid windows
- ✓ ZILL Control > requires the bearer token when one is configured
- ✓ ZILL Control > service availability updates flow into the services API and alerts
- ✓ ZILL Control > shadow forecast is computed by the engines for each half hour
- ✓ datasets, layers, services > lists datasets with mode, source and limitations
- ✓ datasets, layers, services > serves GeoJSON layers and 422 for unknown layers
- ✓ datasets, layers, services > services with straight-line distance when a position is given
- ✓ weather > is reported unavailable (never invented) when disabled
- ✓ weather > parses the provider response and handles failures

</details>

<details><summary><code>tests/unit/adaptive.test.ts</code> — 16 tests</summary>

- ✓ ZILL Adaptive Engine > a 0% time limit keeps the recommendation as fast as the fastest route
- ✓ ZILL Adaptive Engine > a closure on the recommended route forces a re-plan that avoids the closed edge
- ✓ ZILL Adaptive Engine > adaptive mode reduces direct and continuous sun vs the fastest route, within the time limit
- ✓ ZILL Adaptive Engine > at night the engine does not pretend to optimise shade
- ✓ ZILL Adaptive Engine > can route through a rest point with a dwell stop
- ✓ ZILL Adaptive Engine > closing everything yields an explicit status, not a fabricated route
- ✓ ZILL Adaptive Engine > demo routes are labelled as simulated and carry the official-instructions warning
- ✓ ZILL Adaptive Engine > fastest and shortest modes recommend the matching route
- ✓ ZILL Adaptive Engine > is deterministic for identical inputs
- ✓ ZILL Adaptive Engine > rejects far-away and identical points with explicit statuses
- ✓ ZILL Adaptive Engine > shade mode never chooses more direct sun than adaptive mode
- ✓ ZILL Adaptive Engine > unknown exposure is reported and penalised, never counted as shade
- ✓ ZILL Adaptive Engine > walking speed changes the walking time (and the exposure evaluation)
- ✓ ZILL Adaptive Engine > wheelchair routing never uses steps; without it the stairs are used when faster
- ✓ score function > fastest/shortest weights are pure walking time
- ✓ score function > prefers distributed exposure over one long continuous stretch of equal total

</details>

<details><summary><code>tests/unit/exposure.test.ts</code> — 12 tests</summary>

- ✓ Continuous Exposure Analyzer > computes the longest run from the ORDER of pieces
- ✓ Continuous Exposure Analyzer > unknown is not a confirmed shaded break; night breaks a run
- ✓ Exposure Engine > fully covered path → 100% shaded
- ✓ Exposure Engine > fully exposed path → all direct sun, one continuous run
- ✓ Exposure Engine > mixed path: the part north of a tall building is shaded at noon
- ✓ Exposure Engine > night trip → no direct sun at all
- ✓ Exposure Engine > rest stop dwell under cover breaks the continuous-sun run
- ✓ Exposure Engine > shadows are re-evaluated along the trip, not frozen at departure
- ✓ Exposure Engine > state durations always sum to the walking time
- ✓ Exposure Engine > steps slow the walker down (speed factor)
- ✓ Exposure Engine > unknown heights are never counted as shade and produce an exposure range
- ✓ Exposure Engine > walking speed scales exposure time

</details>

<details><summary><code>tests/unit/geo-quality.test.ts</code> — 9 tests</summary>

- ✓ Data Quality Engine > counts height provenance without inventing confidence percentages
- ✓ Data Quality Engine > dataset version is a stable content hash
- ✓ Data Quality Engine > demo and real datasets declare their mode and limitations
- ✓ local metric projection > measures metric distances (1 arc-minute of latitude ≈ 1843 m at 21°N)
- ✓ local metric projection > round-trips coordinates to sub-millimetre precision
- ✓ local metric projection > true north maps to +y near the origin
- ✓ planar helpers > closest point on a polyline
- ✓ planar helpers > polyline length, interpolation and slicing
- ✓ planar helpers > segment vs polygon: inside / partial / outside

</details>

<details><summary><code>tests/unit/osm-parse.test.ts</code> — 8 tests</summary>

- ✓ OSM tag parsing > assembles multipolygon rings from member ways
- ✓ OSM tag parsing > excludes non-walkable ways
- ✓ OSM tag parsing > maps wheelchair and covered tags without guessing
- ✓ OSM tag parsing > parses heights with units and rejects garbage
- ✓ OSM tag parsing > parses levels and incline
- ✓ parseOverpass > keeps height provenance: reported, estimated from levels, unknown
- ✓ parseOverpass > reads covered status and services
- ✓ parseOverpass > splits ways at shared nodes and never connects crossing bridges

</details>

<details><summary><code>tests/unit/routing.test.ts</code> — 16 tests</summary>

- ✓ Graph routing > A* with an admissible heuristic returns the same cost as Dijkstra
- ✓ Graph routing > Yen's K-shortest returns distinct loopless paths in non-decreasing cost
- ✓ Graph routing > closed edges are never used
- ✓ Graph routing > does not connect a footbridge to the street it crosses (no shared node)
- ✓ Graph routing > every route edge follows the street network (no shortcut through buildings)
- ✓ Graph routing > respects pedestrian one-way edges
- ✓ Graph routing > returns null when no path exists
- ✓ Graph routing > shortest (distance) takes the stairs, fastest (time) avoids them
- ✓ Graph routing > snap-to-graph rejects points too far from the network
- ✓ Graph routing > virtual origin/destination on the same edge are connected directly
- ✓ MinHeap > pops in priority order
- ✓ Safety Engine > RESTRICTED edges are excluded, UNVERIFIED are allowed but reported
- ✓ Safety Engine > re-validation catches a route that uses an excluded edge
- ✓ Safety Engine > restriction activity follows its validity window and the trip horizon
- ✓ Safety Engine > unknown wheelchair status is never reported as accessible
- ✓ Safety Engine > wheelchair / avoid-steps excludes steps

</details>

<details><summary><code>tests/unit/shadows.test.ts</code> — 19 tests</summary>

- ✓ ray-cast classification > building without height: definite only within the 1-storey lower bound, then UNKNOWN, then sun
- ✓ ray-cast classification > canopy plate: the shade moves away from under the canopy as the sun lowers
- ✓ ray-cast classification > night → no direct sun
- ✓ ray-cast classification > real-data coverage edge: points whose sun ray leaves the imported area are UNKNOWN
- ✓ ray-cast classification > sun from the east: shadow points west
- ✓ ray-cast classification > sun from the south at 45°: 10 m shadow towards the north
- ✓ ray-cast classification > very low sun without a definite shadow is UNKNOWN (terrain not modelled)
- ✓ shadow length formula > 10 m building, sun at 45° → 10 m shadow
- ✓ shadow length formula > capped length is finite near the horizon
- ✓ shadow length formula > length changes with altitude as H / tan(α)
- ✓ shadow length formula > never yields NaN and handles horizon / night / zero height
- ✓ shadow polygons > 10×10×10 m building, sun 45° south: shadow area = footprint ⊕ 10 m segment = 200 m²
- ✓ shadow polygons > concave footprints are not filled by a convex hull
- ✓ shadow polygons > courtyard (polygon with hole) keeps the unshaded part of the hole
- ✓ shadow polygons > invalid (self-intersecting) footprints do not crash the engine
- ✓ shadow polygons > overlapping shadows are dissolved (no double counting)
- ✓ shadow polygons > polygon display layer agrees with the exact ray cast (demo district, several times)
- ✓ shadow polygons > real OSM dataset: polygons are finite and agree with the exact ray cast
- ✓ shadow polygons > returns nothing at night

</details>

<details><summary><code>tests/unit/solar.test.ts</code> — 14 tests</summary>

- ✓ Solar Engine directions (Makkah) > June solar noon: Makkah is south of the subsolar point, so the sun is NORTH of zenith
- ✓ Solar Engine directions (Makkah) > afternoon sun is in the west
- ✓ Solar Engine directions (Makkah) > morning sun is in the east
- ✓ Solar Engine directions (Makkah) > rejects invalid input
- ✓ Solar Engine directions (Makkah) > reports night correctly
- ✓ Solar Engine directions (Makkah) > shadow bearing is always azimuth + 180°
- ✓ Solar Engine directions (Makkah) > sunrise in Makkah on 5 Dec is between 06:30 and 07:00 local time
- ✓ Solar Engine directions (Makkah) > winter solar noon: sun due south at ~45°, shadow points north
- ✓ SunCalc adapter > converts radians to degrees and south-based to north-based
- ✓ SunCalc adapter > detects and normalises the SunCalc 1.x convention (radians, from south)
- ✓ SunCalc adapter > detects the installed SunCalc 2.x convention (degrees, from north)
- ✓ cross-validation against an independent NOAA implementation > agrees within 0.3° altitude / 0.5° azimuth over a year of samples
- ✓ device timezone independence > gives identical results for the same instant expressed in different offsets
- ✓ device timezone independence > runs under a non-Riyadh device timezone in this test suite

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

| Scenario | 390×844 | 768×1024 | 1440×900 | 1920×1080 |
|---|---|---|---|---|
| S01 home: hero, trip planner, live info cards, RTL Arabic by default | ✓ 1.6 s | ✓ 0.6 s | ✓ 0.6 s | ✓ 0.5 s |
| S02 data modes: demo banner, switch to real OSM dataset and back | ✓ 0.7 s | ✓ 0.8 s | ✓ 0.5 s | ✓ 0.6 s |
| S03 route comparison: candidates, one recommendation, comparison table, explanations | ✓ 0.9 s | ✓ 1.6 s | ✓ 1.7 s | ✓ 1.7 s |
| S04 selecting an alternative route updates the selection state | ✓ 0.9 s | ✓ 2.7 s | ✓ 2.0 s | ✓ 1.8 s |
| S05 navigation view: turn-by-turn steps for the chosen route | ✓ 0.9 s | ✓ 2.1 s | ✓ 2.3 s | ✓ 1.8 s |
| S06 exposure map: 13 layers and real shadow recomputation from the time slider | ✓ 1.9 s | ✓ 2.6 s | ✓ 2.0 s | ✓ 2.3 s |
| S07 exposure map at night reports no direct sun; layers and 3D toggle respond | ✓ 2.1 s | ✓ 4.4 s | ✓ 2.9 s | ✓ 3.6 s |
| S08 pick a trip origin directly on the map | ✓ 1.4 s | ✓ 1.0 s | ✓ 1.6 s | ✓ 1.4 s |
| S09 services: filter by type, sort by device location, route to a service | ✓ 0.8 s | ✓ 0.9 s | ✓ 0.8 s | ✓ 0.7 s |
| S10 settings: route mode, tolerance, English UI persisted across reloads | ✓ 0.8 s | ✓ 0.8 s | ✓ 0.8 s | ✓ 0.9 s |
| S11 dark theme toggles and persists | ✓ 0.6 s | ✓ 0.7 s | ✓ 0.6 s | ✓ 0.7 s |
| S12 ZILL Control: auth mode stated, KPIs, services, forecast chart, audit log | ✓ 1.2 s | ✓ 1.4 s | ✓ 1.3 s | ✓ 1.0 s |
| S13 ZILL Control: a closure is saved, shown, applied to routing, then removed | ✓ 2.9 s | ✓ 3.5 s | ✓ 2.7 s | ✓ 2.9 s |
| S14 ZILL Control: service availability change reaches the public services list | ✓ 1.9 s | ✓ 2.2 s | ✓ 1.8 s | ✓ 1.9 s |
| S15 Research Lab: batch run with summary, per-case table and CSV export | ✓ 0.6 s | ✓ 0.7 s | ✓ 0.6 s | ✓ 0.6 s |
| S16 Research Lab: JSON export is self-describing; results never cross datasets | ✓ 0.9 s | ✓ 0.9 s | ✓ 0.8 s | ✓ 0.9 s |
| S17 API: validation errors are structured and leak no internals | ✓ 0.1 s | ✓ 0.2 s | ✓ 0.1 s | ✓ 0.1 s |
| S18 security headers on pages and APIs | ✓ 0.1 s | ✓ 0.2 s | ✓ 0.1 s | ✓ 0.1 s |
| S19 accessibility basics: skip link, landmarks, names for every control | ✓ 0.9 s | ✓ 1.1 s | ✓ 1.0 s | ✓ 1.0 s |
| S20 status, about, welcome and the web app manifest | ✓ 0.8 s | ✓ 0.9 s | ✓ 0.8 s | ✓ 0.8 s |

Totals: expected 80, unexpected 0, flaky 0, skipped 0; wall time 105.4 s; started 2026-12-05T17:44:30.262Z.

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
