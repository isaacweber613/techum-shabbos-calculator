# Techum Shabbos Calculator — agent context

Standalone project. Nothing to do with fleet ticket management; never put this project's files or config in any other repo.

## What this is

A techum Shabbos (תחום שבת) calculator: address -> Overture building footprints -> halachic city derivation (ibur ha'ir chaining at 70⅔ amos, 141⅓ city merges, three-villages rule) -> ribua (shape-aware squared rectangle) -> 2000-amos techum with square corners. Browser app plus one Cloudflare Worker (D1 + R2); `npm run build` copies static files to `dist/`.

- **Run locally:** `node serve.mjs` -> `http://localhost:4173` (`.claude/launch.json`: `tchum-calculator`).
- **Tests:** `npm test` (includes `tests/geometry.test.js` canonical Gemara shapes and `tests/spec-golden.test.js` spec-linked golden tests). Add a golden test for any new halachic rule.
- **Generated agent index:** Search (do not load wholesale) `docs/agent-index/`. Regenerates on `npm test` and build/deploy; check freshness with `npm run agent:index:check`.
- **Handover guide:** Cold-start architecture, codebase map, ADRs, ops runbook, and roadmap live in [`docs/bus-guide/README.md`](docs/bus-guide/README.md).
- **Secrets and quotas:** `GOOGLE_MAPS_BROWSER_KEY` (GCP project `tchum-shabbos-maps`, restricted to Maps JS + Static Maps and `tchumshabbos.com`/`www`/`localhost:4173`), `IP_HASH_SECRET`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`. Daily Pacific-time caps: `GOOGLE_MAPS_DAILY_CAP = 30`, `GOOGLE_STATIC_MAPS_DAILY_CAP = 30` (`/api/map-export-slot?images=N`), falling back to the free map before Google refuses. Exports (`js/map-export.js`) are fixed 1228 px squares (2x2 Static Maps tiles at 2x / 2456 px, PDF JPEG 0.85). `worker/telegram.ts` sends non-blocking alerts once per limit kind per Pacific day (`google_limit_alerts`) and on feedback reports.

## Source of truth

**`TECHUM-SPEC.md` is the halachic source of truth.** Append dated rev notes whenever a halachic default changes — never overwrite past notes. The app is decision-support for a rav (MB 399:7 requires a mumcheh); keep the permanent draft banner and never present output as psak.

## Architecture

| File | Role |
|---|---|
| `js/geometry.js` | Pure halachic engine (no deps, node-testable): projection, clustering, merges, ribua, karpef, techum, concavity warnings |
| `js/data.js` | Overture client + IndexedDB cache, Nominatim geocode, dwelling-classification tag table |
| `worker/overture.ts` | Public Overture PMTiles range fetch + vector-tile decoding |
| `js/settings.js` | Psak profiles (MB/Ashkenazi default, Chazon Ish, Mechaber/Sefardi) + persistence |
| `js/main.js` | App flow, Leaflet render, auto-expanding fetch, per-building overrides, snapshots |
| `js/kml.js` | KML/KMZ/GeoJSON export with embedded config + audit block |
| `js/map-export.js`, `js/analysis-worker.js`, `js/feedback.js`, `js/track.js`, `js/design-experience.js` | PNG/PDF export, off-thread engine, feedback dialog, analytics, production layout (design 10) |
| `worker/index.ts` & `worker/*.ts` | API routes: buildings cache, shared corrections, feedback inbox, reviewed-city registry, Access check, Google Maps config, analytics |

## Key decisions (sources in `TECHUM-SPEC.md`)

- **Default profile (Mishna Berurah/Ashkenazi):** R' Chaim Naeh 48 cm amah, karpef ON (Rema/MB 398:36), shape-aware/compass squaring, overlapping-rects **no-join** (R' Elyashiv / R' N. Karelitz / R' Belsky) + warning (R' S. Miller join-without-redraw and expansive redraw as advanced options), provisional 6-footprint city proxy (rav review records actual basis).
- **Determinism and caching:** Pure engine — cache raw Overture input in IndexedDB, always recompute boundaries. Overture releases are immutable (`tags.overture_release`); `worker/overture.ts` pins a preferred release and falls back to STAC `latest` if Overture deletes an old archive. Bump `OVERTURE_RELEASE` (and `BUILDINGS_CACHE_VERSION` to refill) when updating.
- **Snapshots and registry:** Snapshots (JSON: buildings + pin + settings + overrides) replay verbatim with no live re-fetch. `worker/registry.ts` ("Browse reviewed cities") is a rav-approved psak registry, not a cache.
- **Uncertainty lines:** Amah comparison lines are "scenarios" (not machmir/meikil — results don't nest). Verified-dwellings-only amber line brackets untagged-building uncertainty; neither line is authoritative.
- **Product directives:** Works for any city (published maps like Hunter NY / Borehamwood / Chicago are validation benchmarks only). Serve both laypeople (locked defaults, flags) and rabbanim (full config). Prefer automatic behavior over extra buttons (include use-unknown structures automatically). For blocking halachic questions, research mehalachim, pick the best-supported default, and expose alternatives as settings. Ask plain-text questions (no popup widgets).
- **Open halachic questions (full list in spec Part 7):** Eruv as city boundary (default off), bow-rule endpoint designation (default no-fill >=4000 amos until designated), modern beis-dirah cases, courtyard model vs footprint count, karpef-after-ibur split, ribua filled corners. Deferred TODO: Hunter, NY two-shita validation benchmark.

## Shipping

Production is `https://tchumshabbos.com` (single Cloudflare Worker via root `wrangler.jsonc`; do not create alternate deployments unless asked).

1. Run `npm test`, `npm run typecheck`, and `npm run cf:dry-run`. Stop on failure.
2. Commit intended changes (including existing in-repo changes belonging to this repo unless excluded), push branch, open/update PR, merge into `master` on green checks, and fast-forward local `master`.
3. Deploy with `npm run cf:deploy` (if a stale `CLOUDFLARE_API_TOKEN` env var masks Wrangler's OAuth login, unset it for the process and retry).
4. Verify live on `https://tchumshabbos.com` (console, network, changed behavior, and a small/rural or cached-snapshot smoke test) and report commit SHA, PR result, Wrangler deployment ID, and verification results.

## Gotchas

- Overture building use classes are sparse; use-unknown structures are included automatically with optional share-reviewable corrections.
- Metro-scale (>20k buildings) merge passes can be slow.
- MultiPolygon footprints explode into pseudo-buildings per outer ring (slightly inflates footprint counts near the 6-count proxy).
- If the Browser pane is hidden, `requestAnimationFrame` suspends and screenshot/zoom calls time out even though JS eval works; verify via DOM/SVG bbox reads instead.
