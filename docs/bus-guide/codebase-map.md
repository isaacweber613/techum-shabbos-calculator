# Codebase & Function Reference

> For fast automated symbol/route/schema lookups, search the generated files in `docs/agent-index/` (`routes.md`, `pages.md`, `modules.md`, `schema.md`). That index is regenerated automatically by `npm test` and `npm run build` from `git ls-files`.

## 1. Annotated Directory Tree

```text
.
├── index.html                  # Main calculator SPA (loads Leaflet + classic js/* scripts)
├── about.html                  # Methodology, privacy/retention disclosure, live-rendered TECHUM-SPEC.md
├── guide.html                  # Plain-language English intro to techum Shabbos
├── he/index.html               # Hebrew introduction & link to calculator (RTL)
├── analytics.html              # Private usage/performance dashboard (Cloudflare Access)
├── feedback.html               # Private feedback inbox w/ screenshots & Codex prompts (served at /analytics-feedback)
├── corrections.html            # Private pending building-corrections review queue (Cloudflare Access)
├── 404.html                    # Custom not-found page (noindex)
├── robots.txt / sitemap.xml    # Public SEO contract (tested by tests/seo.test.js)
├── _headers / _redirects       # Cloudflare Static Assets response headers & 301 canonical redirects
├── wrangler.jsonc              # Cloudflare Worker, Assets, D1, R2, Rate Limits, vars, cron config
├── tsconfig.json               # TypeScript strict check for worker/**/*.ts
├── package.json                # Scripts & Worker runtime deps (pmtiles, @mapbox/vector-tile, pbf)
├── serve.mjs                   # Zero-dependency local dev server (http://localhost:4173)
├── analytics.mjs               # Local JSONL analytics store & aggregator used by serve.mjs
├── TECHUM-SPEC.md              # HALACHIC SOURCE OF TRUTH (rev. 18.5, append-only)
├── HALACHA-AUDIT.md            # Spec-vs-implementation conformance audit (rev. 18)
├── RAV-REVIEW-PACKET.md        # Concise decision table & review workflow for a rav/mumcheh
├── CLOUDFLARE-DEPLOY.md        # Cloudflare account, Access, D1, R2, and release runbook
├── AGENTS.md / CLAUDE.md       # Agent rules and shipping workflow
├── TODO.md                     # Remaining benchmark parity & data-quality backlog
├── LICENSE                     # PolyForm Noncommercial 1.0.0
├── bench/
│   ├── baseline.md             # Recorded before/after benchmark suite results (16,349.7 ms -> 188.9 ms, 86.6x)
│   ├── run-bench.js            # CLI benchmark runner (`node bench/run-bench.js --runs=3`)
│   └── workloads.js            # 7 deterministic synthetic metro/suburban/bow/audit workloads
├── benchmarks/
│   └── woodbourne-vaad-2023.json # Fingerprinted Va'ad Le'Tchum Shabbos 2023 Woodbourne PDF vector fixture
├── css/
│   ├── style.css               # Base calculator layout, sidebar, map layers, legend
│   ├── design-experience.css   # Production Design 10 ("Clear Answer") polish, drawer, mobile map key
│   ├── feedback.css            # Feedback modal & screenshot annotation canvas styles
│   └── guide.css               # Guide & Hebrew page styling
├── designtest/                 # Local-only UI exploration prototypes (concepts 1–10); excluded from dist/
├── docs/
│   ├── agent-index/            # Auto-generated routes/pages/modules/schema/components index
│   └── bus-guide/              # This handover guide
├── js/
│   ├── geometry.js             # Pure halachic geometry engine (window.TechumGeo / CommonJS)
│   ├── data.js                 # Classification table, geocoding, L1 IndexedDB cache, chunked server client
│   ├── settings.js             # Psak profiles (MB, Chazon Ish, Mechaber) & localStorage persistence
│   ├── main.js                 # App orchestration, Leaflet rendering, audit UI, snapshots, exports
│   ├── design-experience.js    # Production Design 10 UI enhancer (quick settings, answer card, settings drawer)
│   ├── kml.js                  # KML, dependency-free KMZ (stored ZIP), GeoJSON export/import
│   ├── map-export.js           # Pure 2x2 Google Static Maps layout planner & SVG viewBox normalizer
│   ├── analysis-worker.js      # Web Worker shim calling TechumGeo.runPipeline off-thread
│   ├── feedback.js             # Console/error capture, viewport screenshot annotation modal, /api/feedback POST
│   └── track.js                # Fire-and-forget /api/event analytics beacons
├── migrations/                 # Sequential Cloudflare D1 SQL migrations (0001 through 0009)
├── scripts/
│   ├── build-static.mjs        # Copies explicit public files + css/js/he into dist/
│   └── generate-agent-index.mjs# Generates/checks docs/agent-index/*.md
├── tests/                      # 16 automated test files + fixtures/ (SHA-256 digests, boundary cases) + lib/
└── worker/                     # Cloudflare Worker TypeScript backend (10 modules)
```

---

## 2. Entry Points

### HTML Pages

| Route | Source File | Access | Purpose |
|---|---|---|---|
| `/` | `index.html` | Public | Main interactive calculator (always Design 10 in prod; `?design=1..10` on localhost only) |
| `/about` | `about.html` | Public | Methodology, privacy/retention disclosure, dynamically fetches & renders `/TECHUM-SPEC.md` |
| `/guide` | `guide.html` | Public | Plain-language English explainer + glossary |
| `/he/` | `he/index.html` | Public | Hebrew (RTL) explainer linking to calculator |
| `/analytics` | `analytics.html` | Access-protected | Private dashboard reading `GET /api/analytics` |
| `/analytics-feedback` | `feedback.html` | Access-protected | Private feedback inbox (`/feedback` 302-redirects here; Worker serves `/feedback` asset internally) |
| `/corrections` | `corrections.html` | Access-protected | Private pending building-corrections review UI |
| `/404.html` | `404.html` | Public | Custom 404 page |

### Worker HTTP & Cron Entry Points (`worker/index.ts`)

| Method & Path | Auth / Gate | Handler | Purpose |
|---|---|---|---|
| `POST /api/event` | Public (`EVENT_RATE_LIMITER` 60/min) | `recordEvent` | Records sanitized usage beacon to `events`, `daily_totals`, `visitors` |
| `GET /api/analytics` | Verified Access JWT (`REQUIRE_ACCESS=true`) | `analytics` | Local-day aggregated stats, top places, settings diffs, recent events, performance reports |
| `GET /api/geocode` | Public (`GEOCODE_RATE_LIMITER` 20/min + 1/sec D1 slot) | `geocode` | Cached Nominatim forward search (`?q=&lat=&lon=`) |
| `GET /api/reverse-geocode` | Public (`GEOCODE_RATE_LIMITER` + 1/sec D1 slot) | `reverseGeocode` | Cached Nominatim reverse lookup (`?lat=&lon=`) |
| `GET /api/autocomplete` | Public (`GEOCODE_RATE_LIMITER`) | `autocomplete` | Cached Komoot Photon suggestions (`?q=&lat=&lon=`, min 3 chars) |
| `GET /api/buildings` | Public (`BUILDINGS_RATE_LIMITER` 30/min); `?force=1` requires Access JWT | `handleBuildings` (`worker/buildings.ts`) | Unions `0.02°` R2 tiles (max 36), fills cold tiles from Overture PMTiles, applies accepted D1 corrections |
| `POST /api/building-corrections` | Public (`BUILDINGS_RATE_LIMITER`); Access JWT auto-accepts | `submitBuildingCorrection` (`worker/corrections.ts`) | Stores building include/exclude or manual roof polygon (`pending` for public, `accepted` for verified reviewer) |
| `GET /api/building-corrections` | Verified Access JWT | `listBuildingCorrections` | Lists pending corrections for `/corrections` UI |
| `PATCH /api/building-corrections/:id` | Verified Access JWT | `reviewBuildingCorrection` | Marks a pending correction `accepted` or `rejected` |
| `GET /api/map-config` | Same-site `Referer`, `MAP_CONFIG_RATE_LIMITER`, Pacific cap 30/day | `issueGoogleMapConfig` (`worker/map-config.ts`) | Issues `GOOGLE_MAPS_BROWSER_KEY` or returns 429 fallback signal |
| `POST /api/map-export-slot` | Same-site `Referer`, `MAP_CONFIG_RATE_LIMITER`, Pacific cap 30/day | `claimGoogleExportSlot` (`worker/map-config.ts`) | Reserves `?images=1..4` Static Maps quota slots before PNG/PDF export |
| `POST /api/feedback` | Public (`FEEDBACK_RATE_LIMITER` 5/min) | `submitFeedback` (`worker/feedback.ts`) | Stores report in D1 + optional PNG in R2 + sends Telegram alert |
| `GET /api/analytics-feedback` | Verified Access JWT | `listFeedback` | Lists up to 500 feedback reports with generated `codexPrompt` |
| `GET /api/analytics-feedback/:id/screenshot` | Verified Access JWT | `feedbackScreenshot` | Streams private R2 PNG with sandbox CSP |
| `PATCH /api/analytics-feedback/:id` | Verified Access JWT | `updateFeedbackStatus` | Updates status (`new`, `planned`, `done`, `archived`) |
| `GET /api/registry` | Public (300s cache) | `listRegistry` | Lists latest published revision per slug from `reviewed_snapshots` |
| `GET /api/registry/:slug` | Public (300s cache) | `getRegistry` | Fetches full published snapshot JSON + review metadata for `:slug` |
| `POST /api/registry` | `REGISTRY_WRITES="true"` + Verified Access JWT | `publishRegistry` | Validates (<=5 MB), SHA-256 hashes, publishes next immutable revision |
| `POST /api/registry/:id/withdraw` | `REGISTRY_WRITES="true"` + Verified Access JWT | `withdrawRegistry` | Marks revision `withdrawn` with required reason |
| `scheduled` cron `17 4 * * *` | Cloudflare Cron (04:17 UTC daily) | `default.scheduled` | Purges expired `events`, `geocode_cache`, throttle slots, and >90d Google usage/alert rows |

---

## 3. Module-by-Module Symbol Reference

### Client Modules (`js/`)

#### `js/geometry.js` (`window.TechumGeo` / CommonJS `module.exports`, ~3,218 lines)
Pure, zero-dependency halachic math engine (accelerated 86.6× in PR `#80` with exact master output parity). Runs both in the browser Web Worker and directly in Node tests.
- **`AMOS`**: Halachic constant table (`JOIN: 70⅔`, `JOIN2: 141⅓`, `KARPEF: 70⅔`, `TECHUM: 2000`, `BOW: 4000`, `MIL12: 24000`, `PERSON: 4`).
- **`makeProjection(lat0, lon0)`**: Returns `{ toXY(lat, lon), toLatLon(x, y), mPerDegLat }` using local true-north metric scaling with antimeridian `wrapLon`.
- **`runPipeline(buildings, settings, pin)`**: Master deterministic entry point. Executes rotation -> `clusterBuildings` -> `buildClusters` -> `annotateCityQualification` -> fixed-point `mergeCities` + `threeVillages` -> `deriveSquaring` + `concavityWarnings` (`pocketMask`) -> overlap policy (`no-join` / `join-no-redraw` / `join-redraw`) -> home selection -> `karpef` -> `2000`-amah techum + `12-mil` -> *ir muvla'at* detection. Returns `{ mode, eruvPointMode, calculationStatus, cityRegions, karpefRegions, techumRegions, mil12Regions, clusters, qualificationClusters, squaring, concavityRegions, concavityAudit, warnings, thresholds, engineTimings, ... }`.
- **`belowMinDwellingSize(ring, amahM)`**: True if `minimumWidth(ring) < 4 * amahM` (true narrowest width across all directions, spec rev. 18.2).
- **`bufferRing(ring, dist, cellM)`**: Marching-squares contour of `70⅔`-amah reach around a building (used for audit rings).
- **`unionOutline(regions)`**: Merges co-oriented overlapping rectangles (`rectUnionLoops`) into clean boundary loops (with holes) for **map display only**; underlying data and exports remain separate regions.
- **`dataFrontier(result, proj, loaded, pin)`**: Returns whether the loaded lat/lon bbox covers all required margins around candidate towns and the pin's building (spec rev. 18.1), plus the next target bbox if incomplete.
- **`partnerReach(result, proj, loaded)`**: After a finished line, the drawn techum plus 2000 amos if that is not loaded yet, so `calculate()` can check it once more for an outer village cut off by the loaded edge (spec rev. 18.5). Over the building limit or on a failed load the finished line stands.
- **`checkDestination(result, pointXY)`**: Tests whether a tapped point is inside the techum, city, or karpef, and computes distance to nearest edge.
- **`cornerAimAngleDeg(pinXY, targetXY)`**: Computes point-square rotation in `[-44, 45]` degrees aiming a diagonal corner toward `targetXY`.
- **`_internals`**: Exposes internal primitives (`bboxOfRing`, `ringDist`, `clusterBuildings`, `mergeCities`, `annotateCityQualification`, `concavityWarnings`, `deriveSquaring`, `minimumWidth`, `intersectPolygonSets`, etc.) for unit tests.

#### `js/data.js` (`window.TechumData`, ~471 lines)
- **`classify(tags)`**: Auditable *beis dirah* classifier mapping `tags.building` (and fallback `tags.overture_subtype` when `building === 'yes'`) to `{ klass: 'dwelling' | 'non' | 'review' | 'unknown', reason }`.
- **`computeDataConfidence(buildings)`**: Computes tag-auditability metrics (`grade: 'none'|'low'|'medium'|'high'`) with explicit caveat that it never measures map completeness.
- **`parseCoordinates(query)`**: Recognizes typed `"lat, lon"` pairs before geocoding.
- **`geocode(query, bias)` / `reverseGeocode(lat, lon)` / `autocomplete(query, bias)`**: Calls Worker `/api/*` endpoints in production and direct Nominatim/Photon on `localhost`.
- **`fetchBuildingsCached(bbox, { force, onProgress })`**: Splits wide bboxes into `<= 0.1°` (`5×5` tile) blocks via `splitServerBBox`, checks L1 IndexedDB (`techum-cache-v2`, `CACHE_VERSION = '2026-09-23.1#1'`), calls `/api/buildings` with chunked cold-fill retry handling (`X-Building-Fill-Remaining`), and merges blocks via `mergeServerResponses`.
- **`submitBuildingCorrection(correction)`**: Posts user override or drawn roof to `POST /api/building-corrections`.

#### `js/settings.js` (`window.TechumSettings`, ~137 lines)
- **`PROFILES`**: `mishna-berura` (default: 48 cm, karpef ON, `no-join`, `rema-majority`), `chazon-ish` (57.6 cm, karpef ON, `join-redraw`), `mechaber` (48 cm, karpef OFF, `no-join`, `mechaber-curve`).
- **`DEFAULTS`**: Full default settings (`maxBuildings: 40000`, `fetchRadiusM: 1200`, `includeUnknown: true`, `includeReview: true`, `minSizeFilter: true`, `shevisaMode: 'auto'`, `dataSourceVersion: 2`).
- **`normalize(saved)` / `load()` / `save(s)`**: Loads/saves `localStorage['techum-settings-v1']`, migrates legacy `overlapMerge` boolean and old 30k/60k building caps, resets `useValidatedPerimeter` on reload.
- **`applyProfile(s, key)` / `effectiveProfile(s)` / `diffFromDefaults(s)`**: Profile switching, `"custom"` detection, and privacy-safe analytics diffs.

#### `js/main.js` (~2,966 lines)
Central browser controller. Coordinates map initialization (`initMap`), Google Maps underlay with automatic Esri/OSM fallback (`preferGoogleMap`, `disableGoogleMap`), address search/geolocation (`submitAddressQuery`, `useMyLocation`), auto-expanding calculation loop (`calculate` -> `recompute` -> `runPipelineAsync` via `js/analysis-worker.js`), Leaflet rendering (`render`, `renderBuildings`, `renderAuditRings`, `renderAuditGuide`), interactive map modes (destination tap check, move-pin, aim-corner, building/perimeter drawing, bow-endpoint capture), snapshots (`saveSnapshot`, `loadSnapshot`, `applySnapshot`), reviewed-city registry browser (`browseRegistry`), and exports (`exportKML`, `exportKMZ`, `exportGeoJSON`, `exportPNG`, `exportPDF`).
- Exposes **`window.TechumApp`** bridge (`getResultMeta`, `setPointRotation`, `startAimCornerMode`, `startMovePinMode`, `toggleAuditMode`, `enableAuditMode`, `exportPNG`, `exportPDF`, `saveSnapshot`, `browseRegistryIfNeeded`) for `js/design-experience.js`.
- Exposes **`window.TechumLoadExportLibrary`** and **`window.TechumNormalizeMapClone`** for `js/feedback.js`.

#### `js/design-experience.js` (~365 lines)
Production Design 10 ("Clear Answer") progressive UI layer. On `DOMContentLoaded`, injects quick settings (`#simple-quick-settings`), map key (`#simple-map-key`), floating `#map-mode-bar`, and moves advanced `<details>` sections into a slide-over `#design-drawer`. Attaches a `MutationObserver` on `#results` that wraps raw panel output into `.simple-result-card` (with PNG/PDF/Snapshot/Audit action bar, point-mode rotation slider + 0°/45°/Aim-corner controls, collapsible Rav review checklist, and technical details).

#### `js/kml.js` (`window.TechumKML`, ~175 lines)
- **`buildKML(layers, configText)` / `buildGeoJSON(layers, metadata)`**: Preserves multi-region boundaries, audit measurement lines, mapped buildings, and full draft disclaimer + config audit block.
- **`buildKMZ(kmlText)`**: Dependency-free uncompressed ("stored") ZIP writer with CRC-32 containing `doc.kml`.
- **`parseGeoJSONFootprints(value)`**: Parses uploaded Polygon/MultiPolygon GeoJSON for manual buildings or validated perimeters.

#### `js/map-export.js` (`window.TechumMapExport` / CommonJS, ~110 lines)
- **`EXPORT_SQUARE_PX`**: `1228` px (`2 * (640 - 26)`), producing a fixed `2x2` Static Maps grid at `scale=2` (`2456x2456` px).
- **`staticMapPlan(options)`**: Calculates optimal zoom reduction, tile centers, and single bottom-left logo / bottom-right attribution strip crop so exports show one Google attribution line instead of four.
- **`normalizedLeafletSvgViewBox(viewBox)`**: Fixes Leaflet's equal-and-opposite CSS/viewBox offset bug in `html2canvas`.
- **`exportCaptionLines(...)`**: Formats place, shita, amah, incomplete warning, and draft disclaimer burned into PNG exports.

#### `js/analysis-worker.js`, `js/feedback.js`, `js/track.js`
- **`js/analysis-worker.js`**: Loads `geometry.js` with matching `?v=` cache-busting query string and handles `{ id, buildings, settings, pin } -> { id, result, workerMs }`.
- **`js/feedback.js`**: Hooks `console.warn`/`console.error` + `error`/`unhandledrejection` (last 40 entries), lazily loads `html2canvas` to capture the viewport behind the dialog, provides red freehand markup canvas, and submits `FormData` to `POST /api/feedback`.
- **`js/track.js`**: Generates `localStorage['techum-vid']`, sends initial `visit` beacon and exposes `window.TechumTrack.send(type, data)` via `navigator.sendBeacon('/api/event', ...)` with silent failure.

---

### Worker Modules (`worker/`)

| File | Key Exports & Responsibilities |
|---|---|
| `worker/index.ts` | Main Cloudflare Worker `fetch` & `scheduled` handler; routing, canonical redirect, security headers, analytics, Nominatim/Photon proxies, registry endpoints. |
| `worker/buildings.ts` | `handleBuildings`, `tilesForBBox`, `overtureFetchGroups`, `mergeBuildings`, `filterBuildingsToBBox`, `releasesForBuildings`. Manages `0.02°` R2 tiles (`BUILDINGS_CACHE_VERSION = 2`, max 36 tiles/request), global 1/sec cold-fill slot, and invocation-sized chunked fills. |
| `worker/overture.ts` | `OVERTURE_RELEASE` (`2026-09-23.1`), `OVERTURE_ZOOM` (`14`), `MAX_OVERTURE_TILES` (`36`), `resolveOvertureRelease`, `latestOvertureRelease`, `fetchOvertureBuildings`, `decodeOvertureTile`, `overtureFeatureToBuildings`, `preferLargestDuplicate`. |
| `worker/corrections.ts` | `validateCorrectionInput`, `submitBuildingCorrection`, `listBuildingCorrections`, `reviewBuildingCorrection`, `applyAcceptedCorrections`. |
| `worker/access.ts` | `accessToken`, `verifyAccessJwt`, `accessEmail`. RS256 Cloudflare Access JWT verification with cached team JWKS (`cdn-cgi/access/certs`). |
| `worker/map-config.ts` | `issueGoogleMapConfig`, `claimGoogleExportSlot`, `googleQuotaDay` (Pacific time), `isTrustedMapConfigRequest`, `alertGoogleLimitReached`. |
| `worker/feedback.ts` | `parseFeedbackForm`, `submitFeedback`, `listFeedback`, `updateFeedbackStatus`, `feedbackScreenshot`, `buildCodexFeedbackPrompt`, `feedbackTelegramMessage`. |
| `worker/registry.ts` | `MAX_SNAPSHOT_BYTES` (5 MB), `validateRegistrySubmission`, `sha256Hex`. |
| `worker/routing.ts` | `shouldRedirectToCanonical` (`http:` or `www.tchumshabbos.com` -> `https://tchumshabbos.com`, skipping local hosts/ports). |
| `worker/telegram.ts` | `sendTelegram` — non-throwing Telegram Bot API `sendMessage` helper (4,096 char limit). |

---

### Automated Test Suites (`tests/`)

All 16 test suites run via `npm test`:

| Test File | What It Verifies |
|---|---|
| `tests/spec-golden.test.js` | **162 spec-traced checks (+ 5 pending)** tied to exact `TECHUM-SPEC.md` line numbers with hand-computed constants |
| `tests/geometry.test.js` | Canonical Gemara/SA shapes (circle, rotated rectangle, trapezoid, ibur chains, 141⅓ merges, three villages, bow/hole masks, overlap policies, karpef, point mode, determinism, `dataFrontier`, `unionOutline`) |
| `tests/geometry-edge-cases.test.js` | **111 explicit boundary regressions** (`tests/fixtures/geometry-edge-cases.json`) covering `70⅔`, `141⅓`, and `2000` amos diagonals, 64 flat-grid cell boundaries, 5 mm city-rectangle overlap tolerance, and audit buffers |
| `tests/optimization-equivalence.test.js` | Exact output parity against `tests/fixtures/baseline-digests.json` (SHA-256 digests of all 7 benchmark workloads via `tests/lib/canonical-snapshot.js`); supports `--compare-master` live diff |
| `tests/woodbourne-benchmark.test.js` | Integrity, topology, and containment checks on the fingerprinted 2023 Va'ad Woodbourne PDF vector fixture |
| `tests/app.test.js` | `data.js` classification/subtypes/confidence/splitting/retries, `settings.js` profiles/migrations, `kml.js` KML/KMZ/GeoJSON, UI contracts in `index.html`/`main.js`/`design-experience.js` |
| `tests/map-export-layout.test.js` | `staticMapPlan` 2x2 tile layout, attribution box geometry, SVG viewBox normalization, export captions |
| `tests/projection-performance.test.js` | Local projection distortion bounds and 20,000-building metro performance ceiling |
| `tests/seo.test.js` | Canonical URLs, unique titles/descriptions, `noindex` on private pages, `robots.txt`, `sitemap.xml`, `_redirects`, `_headers`, `designtest/` exclusion from `dist/` |
| `tests/agent-index.test.mjs` | Verifies `scripts/generate-agent-index.mjs --check` passes and key routes/tables/symbols appear |
| `tests/access.test.ts` | RS256 Access JWT verification, expired/bad-audience rejection, key rotation refresh |
| `tests/buildings-cache.test.ts` | Tile math, `overtureFetchGroups` chunking, STAC fallback, release provenance, duplicate preference |
| `tests/corrections.test.ts` | Correction validation, public-pending vs reviewer-accepted flow, bbox application |
| `tests/feedback.test.ts` | Multipart form validation, screenshot limits, status updates, Codex prompt & Telegram formatting |
| `tests/map-config.test.ts` | Pacific-day quota boundaries, daily caps, same-site Referer check, Telegram alert deduplication |
| `tests/registry.test.ts` | Snapshot submission schema validation, size cap, and SHA-256 hashing |
