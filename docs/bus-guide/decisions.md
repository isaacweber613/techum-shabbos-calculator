# Key Decisions & Invariants ("Why It's Built This Way")

## 1. Architectural & Halachic Decision Records (ADRs)

### ADR-01: `TECHUM-SPEC.md` Is the Append-Only Halachic Source of Truth; Draft Tool Only
- **Decision:** Every halachic rule, threshold, source citation, and default change is recorded in `TECHUM-SPEC.md` using append-only dated revision notes (currently rev. 18.2). The application permanently displays a "Draft — decision support, not a psak" banner and stamps every export with the active configuration and disclaimer.
- **Why:** Mishna Berurah 399:7 requires techum measurement by an expert (*mumcheh*). GIS error is meters; halachic-model error is hundreds of meters. Silent or undocumented default drift could mislead a layperson or a rav reviewing a map.
- **Rejected alternative:** Presenting one "answer" without exposing shitos, or overwriting prior spec sections when defaults evolve.

### ADR-02: Pure, Dependency-Free Geometry Engine + Cache Raw Inputs, Never Computed Boundaries
- **Decision:** `js/geometry.js` has zero runtime dependencies, runs identically in Node and a browser Web Worker (`js/analysis-worker.js`), and is purely functional (`same buildings + same settings + same pin = bit-equivalent output` regardless of input order). Both L1 (IndexedDB) and L2 (Cloudflare R2) cache **raw Overture building footprints** only — never computed techum polygons.
- **Why:** Fetching footprints is slow and settings-independent; recomputing boundaries is fast (~sub-second to a few seconds) and depends on dozens of psak/override combinations. Caching raw footprints makes switching profiles, amah lengths, or per-building overrides instantaneous and preserves auditability.
- **Snapshots & Registry:** Deterministic replay for a rav is handled separately via JSON snapshots (freezing buildings + pin + settings + overrides) and the immutable D1 `reviewed_snapshots` registry (a *psak* registry, not a compute cache).

### ADR-03: Default Profile (Mishna Berurah / Ashkenazi) & Configurable Shitos
- **Decision (spec Part 2, rev. 2–18.2):** Default to widely recognized Ashkenazi practice while exposing every disputed rule as an explicit setting:
  - **Amah:** R' Chaim Naeh `48 cm` (`2000 amos = 960 m`); one amah drives every threshold (no mixing shitos).
  - **Single-city karpef:** ON in MB/Ashkenazi (`+70⅔ amos` once post-ribua, Rema / MB 398:36), OFF in Mechaber/Sefardi. Karpef never feeds backward into city merges.
  - **Ribua orientation (corrected in rev. 10):** Preserve an existing high-confidence rectangle (convex-hull rectangularity `>= 94%`) or exact 4-vertex trapezoid (parallel pair `<= 1°`) in its own direction (SA OC 398:1); square irregular shapes to true compass north (SA OC 398:2–3). `94%` and `1°` are disclosed engineering classifiers, not halachic *shiurim*.
  - **Overlapping city rectangles (corrected in rev. 12–13):** Three-valued enum — `no-join` default (R' Elyashiv / R' N. Karelitz / R' Belsky) + warning; `join-no-redraw` (R' Shlomo Miller stepped union); `join-redraw` (expansive recursive redraw).
  - **City qualification (rev. 14):** Six footprints is labelled a **provisional automatic proxy** for SA 398:10 / MB 398:38 (3 courtyards × 2 permanent houses, or 50 residents). Reviewer overrides store structured basis + evidence keyed by stable building IDs (`cluster:v3`, rev. 17).
  - **Three villages (rev. 14 & 17):** Follows SA HaRav 398:12 verbatim — inclusive `<= 2000 amos` middle-to-outer distances, projected fit with `<= 141⅓` residual gaps, **no separate 4,000-amah outer-span cap**, evaluating all qualifying triples simultaneously for input-order determinism.
  - **Bow/L pockets & enclosed holes (rev. 13, 16, 17):** Unconfirmed `>= 4000`-amah pockets render a visibly provisional smaller no-fill mask measured back to the houses (never silently granted by an encompassing rectangle). Confirmed endpoints apply `rema-majority`, `mechaber-curve`, or `emergency-fill`. Wholly enclosed `>= 4000 × 4000`-amah voids default to include-with-warning (strict exclusion selectable).
  - **Eruv-enclosure-as-city (rev. 5 & 12):** Defaults OFF because map data cannot prove *hukaf l'dirah* facts; explicit rav-supplied perimeters (`useValidatedPerimeter`) and zero-house `joinOnly` residential yards are supported opt-in inputs.

### ADR-04: Overture Maps PMTiles Over Raw OSM Overpass
- **Decision (rev. 9, PR #15 & #64):** Replace OSM Overpass with the public Overture Maps Buildings PMTiles archive (which fuses OSM footprints with Microsoft/Google ML roofs), served through Worker `/api/buildings` into shared `0.02°` R2 tiles. Pin `OVERTURE_RELEASE` (`2026-09-23.1`) for reproducibility, with automatic fallback to Overture's STAC `latest` release (sending an explicit `User-Agent` header) if Overture deletes the pinned archive. Every footprint keeps `tags.overture_release`.
- **Why:** Rural areas (e.g., Sullivan County / Catskills) had severe OSM footprint gaps where Overture supplied dozens of missing roofs. Byte-range PMTiles requests avoid Overpass rate limits and timeouts while R2 sharing makes repeat lookups instant across users.

### ADR-05: Automatic Inclusion of Unknown-Use Buildings + Scenario Brackets
- **Decision (rev. 3 & 9):** Automatically include unknown-use (`building=yes`) and review-category structures (hotels, schools, offices, factories, houses of worship, fire stations) so the app works immediately without forcing laypeople to classify hundreds of roofs. Offer an optional **verified-dwellings-only** amber dashed line and **second-amah** comparison line, explicitly labelled as **scenarios** rather than *machmir*/*meikil* bounds.
- **Why:** Overture ML footprints rarely carry use classes. Furthermore, changing the amah or building set can change 4×4-amah qualification or 70⅔-amah topology in either direction — results do **not** strictly nest.

### ADR-06: Multi-Region Boundaries as First-Class Output + Display-Only `unionOutline`
- **Decision (rev. 13 & 18.2):** Stepped unions (`join-no-redraw`) and unfilled bow/hole masks produce multiple non-overlapping rectangular regions (`cityRegions`, `karpefRegions`, `techumRegions`). These regions stay separate in engine results, snapshots, and KML/KMZ/GeoJSON exports — never flattened to a bounding box. On the Leaflet map only, `G.unionOutline()` merges co-oriented pieces into one clean outline (with holes) so internal seams do not clutter the view.

### ADR-07: Zero-Bundler Classic Browser Scripts + Explicit Static Build
- **Decision:** Keep all client JS as classic IIFE scripts (`js/*.js`) with manual `?v=YYYYMMDD-N` cache-busting query strings in `index.html`, copied into `dist/` by a 16-line script (`scripts/build-static.mjs`).
- **Why:** Zero build toolchain complexity, instant `node serve.mjs` iteration, direct `require()` of `js/geometry.js` and `js/map-export.js` in Node tests, and strict control over which files ship publicly (excluding `designtest/`, `tests/`, `worker/`, `data/`).

### ADR-08: Single Cloudflare Worker + Verified Access JWTs + Metered Google Maps
- **Decision:** Host static assets and all APIs on one Cloudflare Worker (`run_worker_first: true`), verify Cloudflare Access RS256 JWTs inside the Worker (`worker/access.ts`), enforce daily Pacific-time caps (`30` Maps JS loads, `30` Static Maps export images) in D1 before Google bills, use fixed `1228 px` (`2x2` tiles @ `scale=2`) square exports with a single attribution strip (`js/map-export.js`), and send non-blocking Telegram alerts on limit hits and new feedback.
- **Why:** Keeps hosting essentially free, prevents surprise Google Maps bills, prevents Access header spoofing on uncovered routes, and eliminates multi-origin CORS/deployment drift.

### ADR-09: Spec-Traced Golden Tests With Independent Hand-Computed Constants
- **Decision (rev. 18.2, PR #73/#75):** `tests/spec-golden.test.js` ties every assertion to a `TECHUM-SPEC.md` line number and hardcodes expected metric values directly from the spec rather than reading `G.AMOS` back from the engine. Unsettled halachic questions are recorded via `pend(...)` and never encoded as silent rulings.
- **Why:** Prevents circular tests where an accidental change to an engine constant would update both implementation and test expectations simultaneously.

### ADR-10: PolyForm Noncommercial 1.0.0 License
- **Decision (commit `fadcf22`):** Switched from MIT to PolyForm Noncommercial 1.0.0 so individuals, shuls, schools, charities, and communities can freely use, study, and share the software while prohibiting commercial product sales without author permission.

---

## 2. Hard Invariants ("NEVER Break These")

### Halachic & Spec Invariants
1. **Never change a halachic default silently.** Any default change requires a dated, append-only revision note in `TECHUM-SPEC.md`, an `ENGINE_VERSION` bump in `js/main.js`, and golden-test coverage.
2. **Never present output as *psak*.** Keep the permanent draft banner on all pages and the disclaimer/config audit block in all KML, KMZ, GeoJSON, PNG, and PDF exports.
3. **Never mix shitos.** One `amahCm` value must drive all thresholds (`4`, `70⅔`, `141⅓`, `2000`, `4000`, `24000` amos).
4. **Never feed *karpef* backward into mergers.** All 70⅔ chains, 141⅓ merges, three-villages merges, bow/hole masks, and overlap policies finish *before* applying one outer post-ribua karpef.
5. **Never flatten multi-region results into a single bounding rectangle.** Doing so grants unpermitted area inside unfilled bows, excluded holes, or stepped `join-no-redraw` unions.
6. **Never encode unsettled halachic questions as defaults without a posek.** Keep them as `pend(...)` in `tests/spec-golden.test.js` and documented in `TECHUM-SPEC.md` Part 7.
7. **Never read spec thresholds back from `G.AMOS` inside `tests/spec-golden.test.js`.** Hand-computed expectations must catch constant regressions.
8. **Never call unknown-use inclusion "conservative" or amah comparison lines "machmir/meikil bands."** Always call them *scenarios*.

### Engineering & Security Invariants
9. **Determinism:** `TechumGeo.runPipeline(buildings, settings, pin)` must return identical geometry regardless of building array order.
10. **Never trust raw `Cf-Access-*` headers.** Always verify the signed JWT via `worker/access.ts` (`accessEmail`).
11. **Never store raw IP addresses in D1** and never include reviewer free-text notes in `/api/event` analytics payloads.
12. **Never auto-accept unauthenticated building corrections or enable `REGISTRY_WRITES` without Access.**
13. **Always bump `?v=` query strings in `index.html`** (and matching assets) when editing client JS/CSS so users never execute mixed stale scripts — note `js/analysis-worker.js` forwards `geometry.js`'s query string automatically.
14. **Keep `CACHE_VERSION` (`js/data.js`) aligned with `OVERTURE_RELEASE` (`worker/overture.ts`)** (and bump `BUILDINGS_CACHE_VERSION` in `worker/buildings.ts` if existing R2 tiles must be invalidated).
15. **Never ship `designtest/` into `dist/`** (`tests/seo.test.js` enforces this) and never commit stale `docs/agent-index/` files (`npm run agent:index:check`).

---

## 3. Subtle Traps & Non-Obvious Constraints

- **Cloudflare Workers Free 50-subrequest cap:** Drives `MAX_OVERTURE_TILES = 36` in `worker/overture.ts` (leaving budget for release `HEAD`/STAC + PMTiles header/directory reads). Larger cold areas split via `overtureFetchGroups()` and return HTTP `429` with `X-Building-Fill-Remaining`, which `js/data.js` automatically retries.
- **Overture STAC CDN requires `User-Agent`:** Cloudflare Worker `fetch()` sends no `User-Agent` by default, causing Overture's STAC catalog to return `403` when the pinned release expires. `worker/overture.ts` sets `User-Agent: TechumShabbosCalculator/1.0` explicitly.
- **MultiPolygon footprint explosion:** `worker/overture.ts` splits each outer ring of a `MultiPolygon` into its own pseudo-building (`ovt:<id>:<index>`), which can slightly inflate raw footprint counts near the provisional 6-footprint proxy.
- **1 cm ring tolerance vs. exact distance limits (spec rev. 18.2):** Threshold comparisons (`70⅔`, `141⅓`, `2000`, `4000`, `4`-amah width) are exact (equality on the spec's side). Point-on-ring checks use a 1 cm engineering tolerance (`pointInOrOnRing`, swallowed city corners, overlapping city rects).
- **Exact `Math.hypot` parity & grid/overlap margins in optimized `js/geometry.js` (PR `#80`):** `Math.hypot(dx, dy)` and `Math.sqrt(dx*dx + dy*dy)` differ by 1 ULP on ~30% of inputs, which flips diagonal pairs sitting right on the `70⅔`-amah boundary. Squared distances may be used **only** as fast accept/reject prefilters with a boundary margin (`1e-9 m` for segments, `1e-6 m` for bbox gaps), leaving `Math.hypot` on the final comparison path. Likewise, flat ibur grid cells must be strictly larger than the threshold using division indexing (not reciprocal multiplication), and city-rectangle overlap pruning must stay padded by the 1 cm `ringsOverlap` tolerance.
- **Leaflet SVG offset bug in `html2canvas`:** Leaflet applies equal-and-opposite CSS transforms and SVG `viewBox` origins. `html2canvas` misapplies them, shifting boundaries in PNG/PDF/feedback screenshots unless `normalizedLeafletSvgViewBox` / `window.TechumNormalizeMapClone` runs in `onclone`.
- **`design-experience.js` wraps `#results` via `MutationObserver`:** `js/main.js` writes raw `.stat`, `.warn`, `.note`, `.pin-confirmation` elements into `#results`; `js/design-experience.js` observes child mutations and repackages them into `.simple-result-card`. Changes to result DOM classes in `main.js` must stay compatible with `simplifyResults()` in `design-experience.js`.
- **Bow-endpoint reviews are pin-centered (known gap, rev. 17):** Saved bow endpoints are stored in local projected coordinates relative to the pin; moving the pin drops them and safely falls back to the provisional no-fill mask.
- **Cloudflare Static Assets `auto-trailing-slash` + `run_worker_first`:** Rewriting `/foo` to `/foo.html` before calling `env.ASSETS.fetch` causes a 307 redirect loop back to `/foo`. Always pass the extensionless canonical path (as `/analytics-feedback` does for `/feedback`; `/corrections` currently has this bug — see PR #60).
