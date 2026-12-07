# ZILL — engineering notes

This document describes what the code does, its parameters and its limits. It is a technical reference for the
team, not the competition write-up or a scientific report.

## 1. Architecture

```
Pages (Next.js client, MapLibre, Zustand + localStorage)
   │  apiFetch('/api/…')   (lib/client/api-transport.ts)
   ├──────────── web build ─────────────┐         ┌──────────── iOS app build ───────────────┐
   ▼                                    │         ▼                                          │
Route handlers app/api/**/route.ts      │   lib/device/transport.ts → postMessage            │
  serve(): rate limit · body limit ·    │   API Web Worker (out/device/zill-api-worker.js)   │
  write auth · security headers         │   handleDeviceRequest() (lib/device/runtime.ts)    │
   │                                    │         │                                          │
   └──────────────► lib/core/endpoints.ts  (one endpoint table: Zod validation, structured errors)
                          │
                          ▼
                    lib/core/services.ts  (dataset cache, shadow cache, control state, weather)
                     │ dataset source: data/*.json via fs (server) · bundled JSON (app)
                     │ control store: .data/control-state.json or memory (server) · localStorage (app)
                          ▼
engines/  solar → shadows → routing → exposure → safety → adaptive  (+ confidence, research)
```

- One process, one machine: `next start` serves the pages and the APIs. Datasets are loaded from local JSON and
  prepared once per process (projection, R-tree of obstacles, routing graph).
- Control state lives in `.data/control-state.json` (or memory). Nothing about a user is stored on the server.
- Client state (trip, preferences, language, theme, selected dataset) is in `localStorage`
  (`zill.preferences.v1`); the last route plan is kept in `sessionStorage`.
- **iOS app build** (`ZILL_TARGET=device`, `npm run build:device`): static export (`output: 'export'`, no route
  handlers) plus an esbuild bundle of the API worker with both datasets inlined. The page sends `/api/…` requests
  to the worker (or, if a worker cannot start, runs the same runtime on the page). The same `ENDPOINTS` table and
  engines answer, so the parity test can compare the two builds request by request. ZILL Control state is kept in
  `localStorage` (`zill.device.control.v1`) with the auth mode `device` and the audit actor `device-operator`.
  CSP comes from a `<meta>` tag (`'self' capacitor://localhost`, Open-Meteo for weather). Capacitor's iOS asset
  handler serves `index.html` for any path without an extension; the home page then replaces the URL so a deep
  route opens correctly. Details: `docs/IOS.md`.

## 2. Engines

### 2.1 Solar engine (`engines/solar`)
- SunCalc 2.x through an adapter that detects the library's convention (degrees from north vs radians from south)
  and normalises to **altitude in degrees** and **azimuth in degrees clockwise from true north**.
- Cross-checked against an independent NOAA implementation (`engines/solar/noaa.ts`): unit test requires agreement
  within 0.3° altitude / 0.5° azimuth over a year in Makkah.
- All local times use `Asia/Riyadh` (UTC+03:00, no DST); results do not depend on the device time zone (tests run
  under `America/Los_Angeles`).

### 2.2 Shadow engine (`engines/shadows`)
- Footprints are projected to a local metric plane (`lib/projections/local.ts`, azimuthal approximation around the
  dataset origin; sub-millimetre round trip).
- Obstacles: buildings are **prisms** with a height interval `[zLow, zHigh]`; canopies are **plates** at a height
  interval. Unknown building heights use 3–60 m, unknown canopy heights 2.5–12 m.
- **Point classification (exact, used for routing):** a ray from the ground point toward the sun is tested against
  every obstacle whose box it can reach (R-tree query + slab test). Result per point:
  `SHADED` (definite at the lower height bound), `UNKNOWN` (shaded only for some heights in the interval, outside
  data coverage, or sun below 3°), `DIRECT_SUN`, or `NO_DIRECT_SUN_AT_NIGHT`. Unknown is never counted as shade.
- **Polygons (display layer):** each footprint is swept along the shadow direction (Minkowski sum with a segment;
  convex hull for convex holeless footprints, exact parallelogram union otherwise), then dissolved. Two layers are
  produced: definite shadow and "possible" shadow (unknown heights). The union snaps to 1 cm, unions spatially
  sorted halves recursively and, if a pair still fails in polygon-clipping, keeps both parts undissolved, so shade
  is never dropped. A unit test checks that polygons and the exact ray cast agree on random points (demo: < 0.2 %
  disagreement; real OSM data: < 0.5 %, only near boundaries).
- Shadow length = H / tan(altitude), capped at 1 500 m; flat ground; no terrain.

### 2.3 Routing (`engines/routing`)
- Graph from path edges (pedestrian one-way respected, steps marked, footbridges never connected to the street
  they cross). Origin/destination are snapped to the nearest allowed edge (≤ 75 m) as virtual nodes.
- Candidate generation: A* by walking time, Dijkstra by distance, Yen's K-shortest (K = 6), time-dependent
  shade-aware searches with sun penalties λ ∈ {0.5, 1, 2, 4, 8} plus one search that penalises long continuous sun,
  and optional rest-stop candidates via nearby water/rest/shade points. The time-dependent search evaluates each edge
  at the time the walker would reach it (30 s buckets).
- Walking speed: user value (presets 0.7 / 1.2 / 1.5 m/s), Tobler slope factor where an incline is known, 0.6× on
  steps. These are simulation settings, not medical advice.

### 2.4 Exposure engine (`engines/exposure`)
- Each candidate is re-evaluated exactly: samples every 4 m along the route, each classified at the time the
  walker reaches it (sun position cached per 10 s), covered paths counted as shaded.
- Metrics: walking time, distance, direct-sun / shaded / unknown / night seconds and metres, longest continuous
  direct-sun run (computed from the order of pieces; unknown does not break a run, night and covered rests do),
  exposure range (best/worst case over unknown heights), estimated direct-radiation dose in kJ/m² when Open-Meteo
  hourly direct radiation is available (otherwise `null`, shown as «غير متاح»).

### 2.5 Safety engine (`engines/safety`)
- Builds an edge policy from Control restrictions, the trip time window and access needs: CLOSED and RESTRICTED
  edges are excluded; UNVERIFIED edges are allowed but reported; wheelchair / avoid-steps exclude steps; steep
  slopes (> 8 %) can be avoided. A restriction counts as active if its validity window overlaps
  `[departure, departure + 2 h]` (conservative).
- Every candidate is re-validated against the policy after generation; a route that touches an excluded edge is
  dropped. Unknown wheelchair suitability is never reported as accessible.

### 2.6 Adaptive recommendation (`engines/adaptive`)
- Candidates whose walking time exceeds `fastest × (1 + tolerance)` (default tolerance 20 %) are not eligible.
- Score (seconds-equivalent) = walking time + w₁·direct sun + w₂·longest continuous sun + w₃·unknown (+ 0.25 ×
  seconds on edges of unknown wheelchair suitability when the wheelchair option is on).
  Weights: adaptive (1.5, 1, 0.75), shade (3, 0.5, 1.5); fastest/shortest modes use pure time/distance.
- Up to six distinct routes are returned with roles (fastest, shortest, shade, adaptive, alternatives) and an explanation
  computed from the numbers (e.g. «يقلل التعرض المباشر للشمس بنحو 80 ثانية (14%) مقارنة بالأسرع»). At night the
  engine says it is not optimising shade. The recommendation is the best of a finite candidate set, not a proven
  optimum, and the UI says so.

### 2.7 Data quality / confidence (`engines/confidence`)
- Counts height provenance (SOURCE_REPORTED / ESTIMATED / UNKNOWN / SIMULATED), network attribute coverage, and a
  stable content hash (`datasetVersion`). No confidence percentage is invented; the UI shows the counts.

### 2.8 Research engine (`engines/research`)
- Deterministic cases: every origin→destination pair × local times 07:00–17:00 (2 h steps) × speeds 1.2 / 0.7 m/s,
  thinned evenly to the requested count, plus closure cases (every 5th case closes an edge of its fastest route).
- Reduction % = (baseline direct sun − recommended direct sun) / baseline × 100; **null («غير قابل للحساب») when the
  baseline is 0**; negative values are kept and shown in red.

## 3. Parameters (`lib/constants/engine.ts`)

| Parameter | Value | Note |
|---|---|---|
| Walking speeds | 0.7 / 1.2 / 1.5 m/s (range 0.3–2.5) | settings only |
| Steps speed factor | 0.6 | assumption |
| Max shadow length | 1 500 m | avoids Infinity near the horizon |
| Low-sun UNKNOWN threshold | 3° | terrain not modelled |
| Unknown building height | 3–60 m | interval, never a point guess |
| Unknown canopy height | 2.5–12 m | |
| Outside-coverage obstacle height | 60 m (real data) | rays leaving the imported area become UNKNOWN |
| Sample spacing | 4 m | exact evaluation |
| Solar cache bucket | 10 s | |
| Max snap distance | 75 m | |
| Yen K | 6 | |
| Shade penalties λ | 0.5, 1, 2, 4, 8 | |
| Closure horizon | 2 h | |
| Default time tolerance | 20 % | user adjustable 0–60 % |
| Metres per storey | 3 m | only to estimate height from `building:levels` |

## 4. Performance (this machine, `npm run bench`, 2026-12-05)

Intel Xeon @ 2.10 GHz, 4 vCPU, Node v22.23.5. Shadows: 25 instants (06:00–18:00 every 30 min, 21 June);
routing: 40 research cases.

| Dataset | Prepare | Shadows median / p95 / max | planRoutes median / p95 / max |
|---|---|---|---|
| demo-district (44 buildings, 51 edges) | 7.8 ms | 3.2 / 11.8 / 34.8 ms | 4.3 / 11.0 / 27.0 ms |
| makkah-haram-south (1 046 buildings, 535 edges) | 18.7 ms | 426.8 / 494.1 / 640.5 ms | 24.7 / 65.7 / 78.9 ms |

Two optimisations made during this delivery (results unchanged, verified case-by-case on both datasets):
an exact ray/box slab test before each obstacle test (real-data planning p95 2.0 s → 66 ms) and the robust
divide-and-conquer union (real-data shadow p95 was 14 s because polygon-clipping failed on the bulk union).
The shadow API caches results per dataset version and 1-minute instant (300 entries).

## 5. Security

- **ZILL Control writes** require either a server-side bearer token (`ZILL_CONTROL_TOKEN`, ≥ 16 chars, compared in
  constant time via SHA-256 digests) or local mode (`ZILL_CONTROL_LOCAL_MODE=true`, or `next dev`), which accepts
  writes only when the request's host is a loopback address. Never enable local mode on an internet-facing server:
  the Host header is client-supplied. Without either, Control is read-only and the UI says so. Cross-origin writes are refused.
  The token is typed by the operator and kept only in `sessionStorage`; it is never in the bundle.
- **Validation:** Zod on every input; 32 KiB body limit; structured errors without stack traces.
- **Rate limiting:** per client and route family (routes 40/min, shadows 60/min, reads 240/min, weather 30/min,
  control 60/min, research 6/min) in memory. The client key comes from `X-Forwarded-For` / `X-Real-IP`, which is
  only trustworthy behind a proxy you control.
- **Headers:** CSP (`default-src 'self'`, map/tiles origins whitelisted, `frame-ancestors 'none'`,
  `object-src 'none'`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`,
  `Permissions-Policy` (geolocation self only), COOP, no `X-Powered-By`. `script-src` still needs
  `'unsafe-inline'` for Next.js inline bootstrap scripts (nonces are not configured).
- **Secrets:** none in the repository; `.env*` ignored except `.env.example`; no API keys are needed.

## 6. Privacy

- No account, no name, ID, passport, medical or campaign data is requested.
- Device location is requested only after a user action (“use my location”, “track me”) and never sent to the
  server: services are sorted in the browser; route planning sends only the chosen points.
- No location history is stored. No analytics, no third-party scripts. Basemap tiles are loaded from OpenFreeMap
  (their server sees tile requests, as with any web map).

## 7. Accessibility

- RTL Arabic by default (`lang`/`dir` switched for English); the system font (San Francisco / SF Arabic on Apple
  devices through `-apple-system`, IBM Plex Sans Arabic elsewhere); skip link, landmarks, visible focus,
  keyboard-operable controls, `aria-live` status for shadow recomputation.
- Visual design follows current iOS conventions in web form (`app/globals.css`, `components/ui/primitives.tsx`,
  `components/layout/`): grouped backgrounds and inset cards, a large title per page, a floating translucent tab
  bar and navigation bar (CSS `backdrop-filter`, an approximation: the native Liquid Glass material is not
  available inside a web view), capsule buttons, iOS-style switches and segmented controls, press feedback on
  touch-down. `prefers-reduced-transparency` makes the bars solid, `prefers-contrast: more` adds solid edges, and
  `prefers-reduced-motion` removes the motion. These three media queries are not covered by the e2e suite.
- Exposure is never encoded by colour alone: solid = shaded, sun dots = direct sun, hatching = unknown,
  dots = night, on the map (dashed / dotted lines, sun icons) and in every bar and chart; legends everywhere;
  the forecast chart has a table view.
- The e2e suite checks that every visible control has an accessible name and images have `alt` on four pages and
  four viewports. A full WCAG 2.2 AA audit with assistive technologies has **not** been performed.

## 8. Internationalisation

- `locales/ar.ts` (source of truth for keys), `locales/en.ts`, `locales/ar-najdi.ts` (light Najdi overrides for
  friendly UI text only; safety and legal text stays in Fusha). Other languages are not shipped until translated
  and reviewed (`locales/README.md`).
