# Current Status, In-Flight Work & Step-by-Step Plan

*Verified as of **2026-12-08** against `master` commit `dcbe94b`, GitHub PRs/issues for `isaacweber613/techum-shabbos-calculator`, `TECHUM-SPEC.md` (rev. 18.2), `HALACHA-AUDIT.md` (rev. 18), `RAV-REVIEW-PACKET.md`, and `TODO.md`.*

---

## 1. Verified Current State (Live & Working)

- **Latest commit on `master`:** `dcbe94b` (`Perf: 86.6x faster halachic geometry engine with exact master parity (#80)`).
- **Versions:** Package `1.5.6` · Engine `1.5.6 (2026-11-25)` · Spec `rev. 18.2`.
- **Production:** Live at `https://tchumshabbos.com` (Cloudflare Worker `techum-shabbos-calculator`, D1 migrations `0001`–`0009` applied, R2 bucket `techum-buildings`, Cloudflare Access active on `/analytics*` and `/api/analytics*`).
- **What is shipped and verified:**
  - Full end-to-end worldwide pipeline: Photon autocomplete + Nominatim geocode/reverse + coordinate parsing -> Overture Maps PMTiles via L1 IndexedDB & L2 R2 `0.02°` tile cache -> deterministic off-thread Web Worker engine (`js/geometry.js`) -> Leaflet map + answer card.
  - **Geometry engine performance (PR `#80`, 2026-12-08):** 86.6× faster across the 7-workload benchmark suite (`16,349.7 ms` -> `188.9 ms`, `-98.8%`; `dense-urban-40k` `6,957.6 ms` -> `36.0 ms`, `193.3×`) with exact output parity (`Math.hypot` kept on final distance paths behind margined squared prefilters, flat ibur grid with division indexing, 1 cm overlap-prune padding, SHA-256 baseline digests, and 111 boundary regression checks).
  - All executable halachic rules through spec rev. 18.2: 70⅔-amah ibur chaining, true-width 4×4-amah dwelling filter, 141⅓-amah two-city merges, SA HaRav 398:12 three-villages merges (all triples, deterministic), shape-aware ribua (`>=94%` rectangle, `<=1°` trapezoid, else true north), house-measured bow/hole masks with provisional no-fill and reviewer endpoints, three-valued overlap policy (`no-join`, `join-no-redraw`, `join-redraw`), post-ribua karpef, 4004×4004-amah rotatable open-field/eruv-techumin point square (`#76`), *ir muvla'at* detection, validated enclosures & zero-house joining perimeters, and clean single-outline `unionOutline` map rendering.
  - Design 10 ("Clear Answer") UI overhaul + audit mode + mobile map-key polish (PRs `#62`, `#76`–`#79`).
  - Exports: fixed `1228 px` (`2×2` Static Maps @ `2x` = `2456 px`, single Google attribution line) PNG & PDF (PRs `#69`, `#70`, `#72`), plus KML, KMZ, GeoJSON, and deterministic replay snapshots.
  - Operations: Pacific-day `30` map-load & `30` static-export caps (PRs `#63`, `#67`, `#68`), Telegram alerts on quota exhaustion & feedback reports (PR `#65`), private feedback inbox (`/analytics-feedback`) with screenshot markup, private analytics (`/analytics`), and 16 automated test suites including `162` spec-traced golden checks (+ `5` pending), `111` geometry boundary checks, and SHA-256 equivalence digests.

---

## 2. Open Pull Requests, Issues & Branches

### Open GitHub Issues
- **None** (0 open issues as of 2026-12-08).

### Open Pull Requests (3)

| PR | Branch | Status / Assessment |
|---|---|---|
| **#60** | `fix/corrections-redirect-loop` | **P1 live bug fix (ready to ship).** Fixes infinite `307` redirect loop on `https://tchumshabbos.com/corrections` caused by `worker/index.ts` rewriting `/corrections` to `/corrections.html` under `html_handling: "auto-trailing-slash"`. Change is minimal (fetch extensionless `/corrections`) with regression test in `tests/corrections.test.ts`. |
| **#71** | `claude/exact-loading-stop-rule` | **Active engineering PR (needs rebase onto `master` + review).** Currently targets stale branch `claude/spec-golden-conformance` (already merged via `#73`/`#75`). Implements exact loading proof (loads every chain of towns within 2,000 amos whole), 6×6 window packing, 30 req/min client pacing + `Retry-After: 60` wait, and dashed "not proven" fallback when the 40k cap stops proof on dense metros (Monsey, Lakewood). |
| **#61** | `claude/golden-spec-tests` | **Held research branch (do NOT merge wholesale).** Originally spanned spec revs. 19–27. All non-default-changing parts were already extracted and shipped to `master` via `#66` (rev. 18.1) and `#73`/`#75` (rev. 18.2). Remaining parts (revs. 20 and 22–25) alter halachic defaults based on non-posek research and must stay off `master` until a rav reviews and approves them. |

### Stale Branches
- Many already-merged `claude/*`, `neon/*`, `revert-73-monsey-count`, and local scratch branches remain on `origin`. Prune merged remote branches during routine repo hygiene (do **not** delete `fix/corrections-redirect-loop`, `claude/exact-loading-stop-rule`, or `claude/golden-spec-tests` while their PRs are open).

---

## 3. Confirmed Bugs, Design Gaps & Technical Debt

### Software Defects & Engineering Debt
1. **`/corrections` 307 redirect loop (Live P1):** `worker/index.ts` lines 525–529 rewrite `/corrections` to `/corrections.html`, looping forever under Cloudflare Static Assets `auto-trailing-slash`. Fixed by PR `#60`.
2. **Incomplete loading proof on multi-hop three-villages chains:** Current `dataFrontier` (rev. 18.1) can miss a distant outer village bridged by a long middle village that crosses the loaded bbox edge. Addressed by PR `#71`.
3. **Partial multi-group forced refresh (`force=1`):** In `js/data.js` (`fetchBuildingsFromServer`), `force` is dropped after the first `X-Building-Fill-Remaining` retry, so a multi-group cold refresh updates only the first group and caches a mixed old/new tile set. Needs refresh-generation tracking across client + Worker.
4. **Analytics drops history older than 365 days:** `worker/index.ts` reads only `events` (which the daily cron deletes after `RAW_RETENTION_DAYS = 365`), while permanent `daily_totals` rollups are written on every event but never queried. Needs a design choice to blend `daily_totals` for historical ranges.
5. **Bow-endpoint reviews are stored in pin-centered coordinates (`TECHUM-SPEC.md` rev. 17):** Moving the pin drops saved bow endpoints (falling back safely to provisional no-fill). Fix by storing endpoints in WGS84 lat/lon and reprojecting on run.
6. **On-map footprint-to-footprint gap diagnostic (`TODO.md`):** No tap diagnostic yet showing the exact nearest wall-to-wall gap when clicking a settlement edge so nearby roofs aren't visually confused with the straight ribua line.
7. **Reviewed-city registry writes disabled (`REGISTRY_WRITES` unset):** D1 table and API exist (`worker/registry.ts`), but production publishing stays off until an authorized rav review & sign-off workflow is active.

### Halachic & Benchmark Validation Work (`TODO.md`, `RAV-REVIEW-PACKET.md`, `TECHUM-SPEC.md` Part 7)
1. **Rav sign-off on `RAV-REVIEW-PACKET.md` (11 questions) & 5 pending golden checks in `tests/spec-golden.test.js`:**
   - Whether 12-mil ring starts from the city edge or beyond Rema karpef.
   - Classification of `tent`, `container`, `houseboat`, `static_caravan`, `cabin`, `allotment_house`, `beach_hut`, `hut`, `shelter`, `boathouse`, `trullo`, `presbytery`.
   - Whether Chazon Ish profile should default to `join-redraw` (Part 2 table says "available," `settings.js` currently sets `join-redraw`).
   - Narrow non-rectangular L/U/triangle footprints passing 4-amah width without containing a 4×4 square.
   - Strip beside a town's outermost houses (`pin-beside-town`).
   - Modern *beis dirah* matrix (offices, factories, hotels, schools, hospitals, airports).
2. **Published-map benchmarks:**
   - **Woodbourne, NY (Va'ad Le'Tchum Shabbos 2023):** Published PDF vector paths are fingerprinted in `benchmarks/woodbourne-vaad-2023.json`. Still needed: obtain the survey record / measurer notes, georeference the page vectors, and compare against a rav-reviewed calculator snapshot for true method parity.
   - **Belz / Woodridge map:** Digitize and compare R' Chaim Naeh vs. Chazon Ish boundaries at its four road checkpoints.
   - **Hunter, NY:** Standing deferred TODO — two-shita validation benchmark (R' Moshe vs. Chazon Ish).
   - **Rural Sullivan County Overture completeness spot-checks** against current satellite imagery.

---

## 4. Prioritized Step-by-Step Continuation Plan

### Phase 1 — Immediate Fixes (P0 / P1)
1. **Ship PR `#60` (`/corrections` redirect loop):** Rebase/verify `fix/corrections-redirect-loop` on current `master`, run `npm test && npm run typecheck && npm run cf:dry-run`, merge, deploy via `npm run cf:deploy`, and verify `https://tchumshabbos.com/corrections` returns `200` (when authenticated via Access) instead of looping.
2. **Rebase, review, and decide on PR `#71` (exact loading proof):**
   - Retarget `#71` base from `claude/spec-golden-conformance` to `master` and resolve conflicts with recent UI PRs (`#76`–`#79`).
   - Benchmark first-load and repeat times on Woodbourne, Monsey, Lakewood, New Square, and rural pins.
   - Verify the dashed "not proven" UX, 6×6 request packing, and 30 req/min pacing before merging and deploying.

### Phase 2 — High-Value Engineering Improvements
3. **Persist bow-endpoint reviews in WGS84 lat/lon** so moving the pin preserves reviewer-confirmed bow endpoints (add golden/app tests verifying pin movement retains applied bow geometry).
4. **Fix multi-group `force=1` refresh consistency** by adding a refresh token/timestamp so chunked refreshes update every tile in the requested bbox instead of stopping after the first group.
5. **Blend `daily_totals` into `/api/analytics`** for date ranges older than `RAW_RETENTION_DAYS` so multi-year usage history does not vanish after day 365.
6. **Add on-map footprint-to-footprint gap diagnostic** when tapping a settlement edge in audit mode (`TODO.md`).
7. **Prune merged remote branches** (`claude/*`, `neon/*`, `revert-73-monsey-count`) after confirming nothing unique remains unmerged.

### Phase 3 — Halachic Review & Benchmarks (Requires Rav / *Mumcheh* Input)
8. **Conduct rav review using `RAV-REVIEW-PACKET.md`:** Record written sign-off for priorities 1–4 first, then 5–11 and the 5 pending items in `tests/spec-golden.test.js`. For any approved change, append a dated rev note to `TECHUM-SPEC.md`, update `js/settings.js`/`js/data.js`/`js/geometry.js`, convert the corresponding `pend(...)` into `check(...)`, and decide what (if anything) to cherry-pick from PR `#61` before closing `#61`.
9. **Complete Woodbourne method-parity & Belz/Hunter benchmarks:** Georeference `benchmarks/woodbourne-vaad-2023.json`, document the Va'ad construction once verified with the survey record, and add Belz/Woodridge & Hunter cross-checks.
10. **Enable `REGISTRY_WRITES` once a rav review workflow is ready:** Publish initial rav-signed city snapshots via `POST /api/registry` and verify "Reviewed city library" replay in the settings drawer.

### Phase 4 — Ongoing Maintenance Cadence
- **Quarterly / on Overture release expiry:** Verify `OVERTURE_RELEASE` in `worker/overture.ts` is still published; bump `OVERTURE_RELEASE` + `CACHE_VERSION` (`js/data.js`) + `index.html` `?v=` tags when adopting a newer release.
- **Monitor Telegram alerts & `/analytics-feedback`:** Triage incoming user feedback reports (each includes a pre-built reproduction prompt in `/analytics-feedback`) and watch Google Maps daily quota hits (`GOOGLE_MAPS_DAILY_CAP` / `GOOGLE_STATIC_MAPS_DAILY_CAP`).
