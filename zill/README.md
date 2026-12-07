# ظِلّ | ZILL — نحو رحلة أكثر ظلًا

**ZILL V1.0 — Intelligent Adaptive Solar Exposure Navigation System** (research prototype).

ظِلّ نموذج بحثي يقارن مسارات المشي حسب **التعرض المتوقع لأشعة الشمس المباشرة** على امتداد الرحلة، اعتمادًا
على موقع الشمس الفلكي وهندسة المباني والمظلات وشبكة المشاة، ويقترح مسارًا يقلل التعرض ضمن حد زمني يختاره
المستخدم. يتكوّن من ثلاثة أجزاء:

| الجزء | الوصف |
|---|---|
| **ZILL Adaptive Engine** | محركات الشمس والظلال والتوجيه والتعرض والسلامة والتوصية (`engines/`) |
| **ZILL Control** | لوحة المنظِّم: إغلاقات وقيود تؤثر فورًا في التوجيه، حالة الخدمات، توقع الظل، تنبيهات، سجل تدقيق (`/control`) |
| **ZILL Research Lab** | مقارنة الأسرع مع الموصى به على حالات حتمية، وتصدير CSV/JSON (`/research`) |

> **تنبيه:** هذا نموذج بحثي غير معتمد من أي جهة. لا يستخدم أي بيانات رسمية لإدارة الحشود أو التفويج، ولا يحل محل
> التعليمات الرسمية في الموقع. الأرقام «متوقعة/محسوبة» من نموذج، وليست قياسات ميدانية.

---

## التشغيل السريع (جهاز واحد) · Quick start (one machine)

المتطلبات: Node.js ‏22 أو أحدث، و npm. لا يلزم أي مفتاح API ولا خدمة مدفوعة ولا بطاقة بنكية.

```bash
cd zill
npm ci                 # installs the locked dependencies (also copies the MapLibre worker to public/vendor)
npm run dev            # http://localhost:3000  — development; ZILL Control writes allowed locally
```

تشغيل نسخة الإنتاج على الجهاز نفسه · Production build on the same machine:

```bash
npm run build
ZILL_CONTROL_LOCAL_MODE=true npm start     # http://localhost:3000 ; omit the variable → Control is read-only
```

- الوضع الافتراضي هو **البيئة التجريبية** (حي اصطناعي) مع شريط دائم «بيئة تجريبية — البيانات لا تمثل إرشادات ميدانية معتمدة».
- يمكن التبديل إلى **البيانات الحقيقية** (مقتطف OpenStreetMap لنطاق دراسة محدود جنوب المسجد الحرام) من الصفحة الرئيسية أو الإعدادات.
- الطقس من Open-Meteo (مجاني دون مفتاح). عند تعذّره يُعرض «غير متاح» مع رمز الخطأ، ولا تُختلق قيم.
- الخريطة الأساسية من OpenFreeMap. دون إنترنت تعمل الطبقات المحلية فوق خلفية بسيطة، وتظهر رسالة بذلك.

### الأوامر · Scripts

| Command | What it does |
|---|---|
| `npm run dev` / `build` / `start` | Next.js development server / production build / production server |
| `npm run typecheck` | `tsc --noEmit` (strict) |
| `npm run lint` | ESLint (Next.js + React Compiler rules) |
| `npm test` | Vitest: unit + integration, incl. server ↔ on-device API parity (151 tests) |
| `npm run test:e2e` | Playwright: 21 scenarios × 4 viewports (needs `npm run build` first) |
| `npm run build:device` | iOS app build: static export + on-device API worker in `out/` (run `npm run build` again before `npm start`) |
| `npm run serve:device` | Serves `out/` on `127.0.0.1:3220` the way the iOS shell does (no server API) |
| `npm run test:e2e:device` | Playwright: 9 scenarios of the app build × 2 sizes, no server, offline (needs `build:device`) |
| `npm run ios:sync` / `ios:open` | `build:device` + copy into the Xcode project / open it in Xcode (macOS) |
| `npm run data:validate` | Structural validation of every dataset |
| `npm run data:import -- [studyAreaId]` | Re-import an OSM study area via Overpass (`NODE_USE_ENV_PROXY=1` behind a proxy) |
| `npm run data:demo` | Regenerate the synthetic demo district |
| `npm run research:batch -- [datasetId] [YYYY-MM-DD] [maxCases]` | Reproducible research batch → `docs/results/` |
| `npm run bench -- [datasetId]` | Engine benchmark on this machine → `docs/results/benchmark_<date>.json` |

Screenshots: `ZILL_E2E_SCREENSHOTS=1 npm run test:e2e` writes `docs/screenshots/<viewport>/`.

### الإعدادات · Configuration

Copy `.env.example` to `.env.local`. Nothing is required for the demo. Highlights:

| Variable | Default | Meaning |
|---|---|---|
| `ZILL_CONTROL_TOKEN` | empty | ≥16 chars → Control writes require `Authorization: Bearer <token>` |
| `ZILL_CONTROL_LOCAL_MODE` | `false` | `true` → writes allowed **only on a loopback host** without a token (single-machine demo) |
| `ZILL_CONTROL_STORE` | `file` | `file` (`.data/control-state.json`) or `memory` |
| `ZILL_WEATHER_ENABLED` | `true` | `false` disables outbound weather requests |
| `NEXT_PUBLIC_BASEMAP_STYLE_LIGHT/DARK` | OpenFreeMap | Vector style URLs (no key) |

With neither a token nor local mode, ZILL Control is **read-only** (the page says so).

### تطبيق iPhone · iOS app

نسخة iOS تعمل فيها المحركات ولوحة التحكم والمختبر **داخل الجوال دون خادم**، ومعظمها دون إنترنت. يُبنى ملف IPA غير
موقّع تلقائيًا على GitHub Actions (‏Actions ← **ZILL iOS (unsigned IPA)** ← Artifacts)، ويُثبَّت بحساب Apple ID
مجاني عبر Sideloadly أو AltStore (يُجدَّد كل 7 أيام). التفاصيل والقيود: [`docs/IOS.md`](docs/IOS.md).

The iOS app runs the engines, ZILL Control and the Research Lab on the phone, without a server. An unsigned IPA is
built by GitHub Actions; install it with your own (free) Apple ID — see [`docs/IOS.md`](docs/IOS.md). It has not been
tested on a real iPhone.

---

## الصفحات · Pages

| Path | Page |
|---|---|
| `/` | Home: trip planner, data mode switch, weather, sun, data status |
| `/map` | «خريطة التعرض المتوقع للشمس»: 13 layers, time slider with live shadow recomputation, 3D, feature details, legend, pick-on-map |
| `/routes` | Route comparison: cards, exposure bars, comparison table, explanation, warnings, constraints applied |
| `/navigate` | Turn-by-turn steps for the chosen route, optional live position (after permission) |
| `/services` | Water, rest, shade, first aid, toilets; filter, sort by device location, route to a service |
| `/settings` | Route mode, time tolerance, walking speed, accessibility, language (AR / EN / Najdi), theme, dataset, privacy |
| `/control` | ZILL Control (organizer panel) |
| `/research` | ZILL Research Lab |
| `/status`, `/about`, `/welcome` | System health, method/sources/licences/privacy, first-run screen |

## الواجهات البرمجية · APIs

All handlers validate input with Zod and return `{ error: { code, message, details? } }` without stack traces
(400 malformed JSON, 422 schema, 404 unknown, 413 too large, 429 rate limited with `Retry-After`).

| Method & path | Purpose |
|---|---|
| `GET /api/health` | Engine self-checks, dataset checks, uptime (503 when degraded) |
| `GET /api/solar?lat&lng[&timeIso]` | Sun position (altitude, azimuth from north), sunrise/sunset, Asia/Riyadh local times |
| `POST /api/shadows` | Shadow polygons (definite + uncertain) for a dataset and instant |
| `POST /api/routes` | Plan and compare routes (status OK / NO_ROUTE / ORIGIN_TOO_FAR / …) |
| `GET /api/weather?lat&lng` | Open-Meteo snapshot or an explicit unavailable state |
| `GET /api/services?datasetId[&type][&lat&lng]` | Services with availability source |
| `GET /api/datasets`, `/api/datasets/{id}`, `/api/datasets/{id}/layers/{layer}` | Dataset list, metadata and quality, GeoJSON layers |
| `GET /api/control/state`, `GET /api/control/forecast` | Control state (restrictions, services, alerts, audit), shade forecast |
| `POST /api/control/restrictions`, `PATCH|DELETE /api/control/restrictions/{id}`, `PATCH /api/control/services/{id}` | Control writes (token or local mode) |
| `POST /api/research/run` | Research batch on one dataset |

---

## هيكل المشروع · Layout

```
app/            pages and route handlers (Next.js App Router)
components/     UI: layout, maps (MapLibre), route cards, charts, trip planner, primitives
engines/        solar · shadows · routing · exposure · safety · confidence · adaptive · research
lib/            core/ (endpoint table, services, datasets, control state — shared by server and app), server/
                (http, serve, rate limit, file control store, auth), device/ (on-device runtime, API worker,
                transport), constants, geo helpers, validation, i18n
services/       dataset registry, Open-Meteo client, OSM import
data/           demo/ (synthetic), real/ (OSM extract + raw Overpass response + import report), metadata/
scripts/        import, demo generation, validation, research batch, benchmark, vendor copy
tests/          unit/, integration/ (Vitest), e2e/ (Playwright; device.spec.ts for the app build)
ios/            Xcode project generated by Capacitor (iOS shell of the app build)
docs/           engineering notes, status, test log, demo scenario, data & licences, results, screenshots
```

## الوثائق · Documentation

- [`docs/ENGINEERING.md`](docs/ENGINEERING.md) — architecture, method, parameters, security, privacy, accessibility, performance
- [`docs/STATUS.md`](docs/STATUS.md) — feature status (IMPLEMENTED / TESTED / PARTIAL / BLOCKED / NOT IMPLEMENTED) and known limitations
- [`docs/TEST_LOG.md`](docs/TEST_LOG.md) — real output of every check run for this delivery
- [`docs/DEMO_SCENARIO.md`](docs/DEMO_SCENARIO.md) — step-by-step scenario for a live demonstration
- [`docs/DATA_AND_LICENSES.md`](docs/DATA_AND_LICENSES.md) — data sources, dates, completeness, licences and attribution
- [`docs/IOS.md`](docs/IOS.md) — the iOS app: how it works, where the IPA comes from, installation, limits
- `docs/results/` — research batches and benchmark (generated, reproducible)
- `docs/screenshots/` — screenshots captured by the e2e suite on the four viewports

## الترخيص والإسناد · Licence and attribution

The application code is not published under an open-source licence (`"license": "UNLICENSED"`). Map data
© OpenStreetMap contributors (ODbL 1.0); weather data by Open-Meteo (CC BY 4.0); basemap tiles by OpenFreeMap
(OpenMapTiles schema, © OpenStreetMap contributors). Third-party packages keep their own licences
(see `docs/DATA_AND_LICENSES.md`). The ZILL logo and brand assets were supplied by the project team. No official
or government logo is used.
