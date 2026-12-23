# System Architecture & Diagrams

## 1. System Topology & Deployment

Production runs as a **single Cloudflare Worker** (`techum-shabbos-calculator`) attached to custom domains `tchumshabbos.com` and `www.tchumshabbos.com` (`workers_dev: false`, `preview_urls: false`, `run_worker_first: true`). Static HTML/CSS/JS assets are copied explicitly into `dist/` by `scripts/build-static.mjs` and bound to `env.ASSETS`.

```mermaid
flowchart TD
    User["Browser User (Layperson / Rav)"]

    subgraph Browser["Client App (Zero-Bundler Vanilla JS + Leaflet 1.9.4)"]
        UI["index.html + js/main.js + js/design-experience.js"]
        Settings["js/settings.js (localStorage)"]
        DataClient["js/data.js (L1 IndexedDB Cache)"]
        WebWorker["js/analysis-worker.js -> js/geometry.js (Pure Engine)"]
        Exports["js/kml.js + js/map-export.js + html2canvas / jsPDF"]
        FeedbackUI["js/feedback.js + js/track.js"]
    end

    subgraph CF["Cloudflare Edge (tchumshabbos.com)"]
        Access["Cloudflare Zero Trust Access (/analytics*, /api/analytics*)"]
        Worker["Cloudflare Worker (worker/index.ts)"]
        Assets["Static Assets Binding (dist/)"]
        D1[("D1 SQLite (techum-analytics)")]
        R2[("R2 Bucket (techum-buildings)")]
        RateLimit["Worker Rate Limiters (5 namespaces)"]
        Cron["Daily Cron (04:17 UTC Cleanup)"]
    end

    subgraph Upstreams["External Services & Public Datasets"]
        Overture["Overture Maps S3 PMTiles + STAC Catalog"]
        Nominatim["OSM Nominatim (Geocode / Reverse)"]
        Photon["Komoot Photon (Autocomplete)"]
        Google["Google Maps JS & Static Maps API (Metered)"]
        FreeMaps["Esri World Imagery / OSM Tiles (Free Fallback)"]
        Telegram["Telegram Bot API (Operator Alerts)"]
    end

    User --> UI
    UI <--> Settings
    UI <--> DataClient
    UI <--> WebWorker
    UI --> Exports
    UI --> FeedbackUI

    DataClient -->|"/api/buildings, /api/geocode, /api/autocomplete"| Worker
    UI -->|"/api/map-config, /api/map-export-slot, /api/registry"| Worker
    FeedbackUI -->|"/api/feedback, /api/event"| Worker
    User -->|"/analytics, /analytics-feedback, /corrections"| Access --> Worker

    UI -.->|"Direct map tiles / JS"| Google
    UI -.->|"Fallback imagery & street map"| FreeMaps

    Worker --> Assets
    Worker <--> D1
    Worker <--> R2
    Worker --> RateLimit
    Cron --> Worker

    Worker -->|"Range requests (cold tile fill)"| Overture
    Worker -->|"1 req/sec global gate + 90d cache"| Nominatim
    Worker -->|"Cached 90d"| Photon
    Worker -.->|"Non-blocking waitUntil"| Telegram
```

---

## 2. Core Calculation & Multi-Layer Cache Flow

The geometry engine (`js/geometry.js`) is **100% pure and deterministic**: raw building footprints are cached at L1 (browser IndexedDB) and L2 (Cloudflare R2 ~2.2 km grid tiles), while halachic boundaries are **always recomputed on the fly** in a Web Worker (`js/analysis-worker.js`) because boundaries depend on the active psak profile and overrides.

```mermaid
sequenceDiagram
    actor User
    participant Main as js/main.js
    participant Data as js/data.js (IndexedDB L1)
    participant Worker as Cloudflare Worker
    participant Store as D1 + R2 (L2)
    participant Ovt as Overture PMTiles (L3)
    participant Geo as analysis-worker.js / js/geometry.js

    User->>Main: Enter address (or drop pin / paste lat,lon)
    Main->>Data: autocomplete() / geocode()
    Data->>Worker: GET /api/autocomplete or /api/geocode
    Worker->>Store: Check geocode_cache (90d TTL)
    Worker-->>Main: Coordinates & display label
    Main->>Main: Place pin & start auto-expanding calculate()

    loop While dataFrontier() needs wider area, then one partnerReach() look past the line, and buildings < maxBuildings
        Main->>Data: fetchBuildingsCached(bbox) (split into <= 0.1 deg blocks)
        Data->>Data: Check L1 IndexedDB (CACHE_VERSION|bbox)
        alt L1 Cache Miss
            Data->>Worker: GET /api/buildings?south=&west=&north=&east=
            Worker->>Store: Load 0.02 deg tiles from D1 + R2
            opt Cold Tiles Present
                Worker->>Store: Reserve 1/sec building_fill_slots lock
                Worker->>Ovt: HEAD pinned release (or STAC latest) + PMTiles range GET
                Worker->>Store: Save tile JSON to R2 + metadata to D1
                Note over Data,Worker: If cold tiles exceed 36 z14 tiles, Worker returns 429 + X-Building-Fill-Remaining and client retries
            end
            Worker->>Store: Apply accepted rows from building_corrections
            Worker-->>Data: Raw buildings + releases + fetchedAt
            Data->>Data: Store in L1 IndexedDB
        end
        Main->>Main: Classify buildings (D.classify) + project to local true-north meters
        Main->>Geo: postMessage({ buildings, settings, pin })
        Geo-->>Main: runPipeline() result + timings
        Main->>Main: Check G.dataFrontier(result, proj, loadedBBox, pin), then G.partnerReach(result, proj, loadedBBox)
    end

    Main->>User: Render Leaflet layers (unionOutline) + Answer Card + Warnings
```

---

## 3. Halachic Geometry Engine Pipeline (`js/geometry.js`)

All geometry executes in a **local true-north metric plane** (`makeProjection(lat0, lon0)`: sinusoidal longitude scaling per latitude, antimeridian-safe `wrapLon`, `+x` = east, `+y` = true north). Every distance scales from `settings.amahM` (`AMOS`: `JOIN = 70⅔`, `JOIN2 = 141⅓`, `KARPEF = 70⅔`, `TECHUM = 2000`, `BOW = 4000`, `MIL12 = 24000`, `PERSON = 4`).

1. **Optional reviewer frame rotation** (`squaringAngleDeg` when nonzero) applied to footprints and pin.
2. **Ibur ha'ir clustering** (`clusterBuildings`): flat spatial grid (with `GridIndex` fallback) single-linkage Union-Find at `<= 70⅔ amos` measured footprint wall-to-wall (`ringDist` with squared-distance prefilters and exact `Math.hypot` boundary checks), including rav-validated `joinOnly` residential perimeters.
3. **City qualification** (`annotateCityQualification`): assigns stable `cluster:v3` keys (with legacy `v2` 80%-membership remap), marks clusters qualifying via reviewer attestation (`three-courtyards`, `fifty-residents`, `rav-attestation`) or the provisional 6-footprint proxy (`joinOnly` perimeters contribute 0 houses).
4. **Fixed-point city mergers**: alternates `mergeCities` (qualifying cities `<= 141⅓ amos` apart) and `threeVillages` (SA HaRav 398:12 — every qualifying triple where an actual middle city is `<= 2000 amos` from both outers and fits between them leaving `<= 141⅓ amos` residual gaps on each side, with no independent 4,000-amah outer cap) until no further merges occur.
5. **Shape-aware *ribua* & concavity masks** (`deriveSquaring`, `concavityWarnings`, `pocketMask`):
   - Preserves an existing high-confidence rectangle (convex-hull rectangularity `>= 94%`) or an exact 4-vertex trapezoid (parallel pair within `1°`); otherwise squares to true compass directions (or reviewer angle).
   - Detects open bow/L pockets (`>= 4000 amos` mouth measured to houses) and wholly enclosed voids (`>= 4000 x 4000 amos`). Unconfirmed bows produce a visibly provisional smaller no-fill mask (union of non-overlapping rectangular pieces grown back to houses); confirmed endpoints apply `rema-majority`, `mechaber-curve`, or `emergency-fill`.
6. **Three-valued overlapping-squares policy**:
   - `no-join` (default): separate cities stay separate; warning raised on overlap.
   - `join-no-redraw` (R' Shlomo Miller): overlapping cities form a multi-region stepped union without redrawing one enclosing rectangle.
   - `join-redraw` (expansive): order-independent fixed-point redraw of overlapping city rectangles.
7. **Membership, *karpef*, and 2,000-amah *techum***:
   - Priority: (1) physically containing dwelling/component inside city walls, (2) final profile-governed starting region (including Rema karpef when enabled; excluding unfilled bow/hole pockets with `pin-in-excluded-pocket` warning), (3) intersection of candidate regions if pin sits in empty overlap of multiple cities.
   - Falls back to `building` mode (lone non-city house walls, no karpef) or `point` mode (`4x4` amah rotatable square -> `4004x4004` amos techum, also forced by `shevisaMode = 'eruv-point'`).
   - Applies one post-ribua `70⅔`-amah *karpef* (if enabled for city mode), expands every final region by `2000 amos` with square corners, checks *ir muvla'at* candidates, and outputs multi-region arrays (`cityRegions`, `karpefRegions`, `techumRegions`, `mil12Regions`).

---

## 4. Data Model & Storage

### Cloudflare D1 (`techum-analytics`, SQLite — Migrations `0001`–`0009`)

| Table | Migration | Purpose & Retention |
|---|---|---|
| `events` | `0001` | Raw analytics beacons (`visit`, `search`, `calc`, `export`, `snapshot`) with `network_id` (keyed monthly HMAC, never raw IP). Purged after `RAW_RETENTION_DAYS` (365d) by cron. |
| `daily_totals` | `0001`–`0003` | Permanent UTC-day aggregate counters (`visits`, `searches`, `calcs`, `exports`, `snapshots`, `search_found`, `city_calcs`, `point_calcs`, `cache_hits`). Retained indefinitely. |
| `visitors` | `0001` | Anonymous `vid` (browser `localStorage` random hex) `first_seen`, `last_seen`, `country`. Retained indefinitely. |
| `geocode_cache` | `0001` | Cached upstream JSON responses keyed by `search:...`, `reverse:...`, and `photon:...`. Purged after `GEOCODE_CACHE_DAYS` (90d). |
| `geocode_slots` | `0001` | Global 1-request-per-second lock (`second INTEGER PRIMARY KEY`) for Nominatim cache misses. Purged >120s old. |
| `reviewed_snapshots` | `0004` | Immutable rav-reviewed city snapshots (`slug`, `revision`, `snapshot_json`, `snapshot_sha256`, reviewer metadata, `status` in `published`/`withdrawn`). |
| `building_tiles` | `0005` | Metadata index for shared R2 building tiles (`tile_key` = `v2/{i}/{j}`, `fetched_at`, `checked_at`, `building_count`, `bytes`, `r2_key`). |
| `building_fill_slots` | `0005` | Global 1-fill-per-second lock (`second INTEGER PRIMARY KEY`) for cold Overture PMTiles fetches. Purged >120s old. |
| `building_corrections` | `0006` | Shared building include/exclude overrides and reviewer-drawn footprints (`status`: `pending` / `accepted` / `rejected`), bbox-indexed. |
| `google_map_daily_usage` | `0007`, `0009` | Pacific-day (`America/Los_Angeles`) atomic counters `load_count` (Maps JS) and `static_count` (Static Maps export images). Purged >90d old. |
| `feedback_reports` | `0008` | User feedback submissions (`description`, `page_url`, optional `reporter_email`, R2 `screenshot_key`, JSON `diagnostics`, `status`: `new`/`planned`/`done`/`archived`). |
| `google_limit_alerts` | `0009` | Deduplication table ensuring at most one Telegram alert per limit kind (`map` / `static`) per Pacific day. Purged >90d old. |

### Cloudflare R2 (`techum-buildings` / preview: `techum-buildings-preview`)

| Key Pattern | Content |
|---|---|
| `tiles/v2/{i}/{j}.json` | JSON array of raw Overture `Building` objects (`{ id, tags, ringLatLon }`) for the `0.02° × 0.02°` grid cell `(i, j)`. Never stores computed boundaries. |
| `feedback/{YYYY-MM-DD}/{uuid}.png` | Private user-submitted annotated PNG screenshots (`Cache-Control: private, no-store`, max 4 MB). Served only behind Access via `/api/analytics-feedback/:id/screenshot` with sandbox CSP. |

### Client Browser Storage

| Store | Key / Schema | Purpose |
|---|---|---|
| **IndexedDB** (`techum-cache-v2`, store `overture`) | `${CACHE_VERSION}\|${south},${west},${north},${east}` (currently `2026-09-23.1#1\|...`) | L1 cache of raw Overture building payloads per fetched block. Keys from older `CACHE_VERSION` values are automatically pruned on DB open. |
| **`localStorage`** | `techum-settings-v1` | Persisted psak profile, amah, toggles, and calculation preferences (never stores validated perimeters; those live only in JSON snapshots). |
| **`localStorage`** | `techum-vid` | Anonymous 16-hex-char visitor ID for analytics beacons. |

---

## 5. Security & Trust Boundaries

1. **Cloudflare Access + Worker JWT Verification (`worker/access.ts`)**:
   - Cloudflare Zero Trust Access protects `/analytics*` and `/api/analytics*` at the edge.
   - **Defense in depth:** The Worker **never trusts raw `Cf-Access-*` headers** (a client could spoof them on uncovered paths). Instead, `worker/access.ts` extracts `Cf-Access-Jwt-Assertion` or the `CF_Authorization` cookie and cryptographically verifies its RS256 signature against `https://${ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`, checking `iss`, `aud` (`ACCESS_AUD`), `exp`, and `nbf`.
   - Verified identity gates: `/api/analytics`, `/api/analytics-feedback*`, `GET/PATCH /api/building-corrections*`, auto-accepting `POST /api/building-corrections` (unauthenticated visitors create `pending` rows), `/api/buildings?force=1` cache bypass, and registry writes (`POST /api/registry*`, which additionally require `REGISTRY_WRITES="true"`).
2. **Privacy & PII Boundaries**:
   - Raw client IPs are **never** written to D1. Rate-limit keys and analytics `network_id` values use a truncated HMAC-SHA256 with `IP_HASH_SECRET` and the current `YYYY-MM` month string so network IDs rotate monthly and expire with raw events.
   - Free-text reviewer notes (`cityQualificationOverrides`, `concavityReviews`) are stripped from analytics beacons; only counts are sent (`js/settings.js`).
   - Feedback screenshots are served with `Content-Security-Policy: default-src 'none'; sandbox` and `Cache-Control: private, no-store`.
3. **Abuse & Cost Controls**:
   - Five Worker Rate Limiters (`wrangler.jsonc`): events `60/min`, geocode/autocomplete `20/min`, buildings/corrections `30/min`, Google map config/export `10/min`, feedback `5/min`.
   - Global 1-request-per-second D1 locks for Nominatim (`geocode_slots`) and Overture cold fills (`building_fill_slots`).
   - Google Maps JS & Static Maps endpoints require a same-site `Referer` header (except localhost) and enforce atomic Pacific-day caps (`GOOGLE_MAPS_DAILY_CAP = 30`, `GOOGLE_STATIC_MAPS_DAILY_CAP = 30`), gracefully falling back to Esri/OSM tiles before Google bills or refuses.
4. **Transport & HTTP Headers**:
   - `worker/routing.ts` redirects `http://` and `www.tchumshabbos.com` to `https://tchumshabbos.com` (`308`).
   - Every Worker response receives `X-Content-Type-Options: nosniff`, `Strict-Transport-Security: max-age=31536000`, and `Content-Security-Policy: frame-ancestors 'self'`.
   - `_headers` sets `X-Robots-Tag: noindex, nofollow, noarchive` on private admin pages and `noindex, nofollow, nosnippet` on `/TECHUM-SPEC.md`.

---

## 6. External Service Integrations

| Service | Called By | Purpose & Failure Behavior |
|---|---|---|
| **Overture Maps S3 PMTiles & STAC Catalog** | `worker/overture.ts` | Byte-range vector-tile fetches (`zoom 14`) for global building footprints. Checks pinned `OVERTURE_RELEASE` (`2026-09-23.1`) via `HEAD`; on 403/404 falls back to STAC `latest` (requires explicit `User-Agent` header). |
| **OSM Nominatim** | `worker/index.ts` (prod) / `js/data.js` (localhost) | Forward & reverse geocoding. Identified via `GEOCODER_CONTACT`, cached 90 days in D1, globally throttled to 1 req/sec. |
| **Komoot Photon** | `worker/index.ts` (prod) / `js/data.js` (localhost) | Fast address autocomplete (8 raw -> 5 deduped results), cached 90 days in D1. |
| **Google Maps JS & Static Maps API** | Browser via `/api/map-config` & `/api/map-export-slot` | Primary satellite basemap and sharp 2x2 tile PNG/PDF exports. Metered at 30 loads/day and 30 export images/day (Pacific time); automatically falls back to Esri World Imagery + labels. |
| **Esri World Imagery + Labels & OSM Tiles** | Browser Leaflet layers (`js/main.js`) | Free satellite fallback and optional illustrated street basemap. |
| **unpkg / cdnjs CDNs** | `index.html` & `js/main.js` | Leaflet 1.9.4 (initial load, SRI-pinned), `html2canvas` & `jsPDF` (lazy-loaded on export or feedback capture, SRI-pinned). |
| **Telegram Bot API** | `worker/telegram.ts` | Non-blocking (`ctx.waitUntil`) alerts on first daily Google limit hit per kind and on every new feedback report. Silently degrades if secrets are unset. |
