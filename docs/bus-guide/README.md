# Techum Shabbos Calculator — If I Get Hit By A Bus (Master Index)

> **Draft decision-support tool — NOT a *psak halacha*.**
> Techum measurement requires a qualified expert (*mumcheh*, Mishna Berurah 399:7). **`TECHUM-SPEC.md` is the halachic source of truth.** Never change a halachic default without an append-only dated revision note in `TECHUM-SPEC.md` and matching golden-test coverage.

## Executive Summary

**Techum Shabbos Calculator** (`תחום שבת`) is a worldwide, address-agnostic web application that drafts the 2,000-amah Shabbos walking boundary (*techum Shabbos*) from real building footprints:

1. **Geocode / pin** an address (or drop a pin / paste coordinates).
2. **Fetch Overture Maps building footprints** through a shared multi-layer cache (Browser IndexedDB -> Cloudflare R2 tiles -> Overture public PMTiles).
3. **Derive the halachic city** in a pure, deterministic, dependency-free geometry engine (`js/geometry.js`): dwelling classification, 4x4-amah size filter, *ibur ha'ir* 70 2/3-amah chaining, city qualification, 141 1/3-amah two-city merges, SA HaRav 398:12 three-villages merges, bow/L and enclosed-hole masks, shape-aware *ribua* (squaring), three-valued overlapping-squares policy, profile-governed *karpef*, and square-cornered 2,000-amah techum expansion.
4. **Inspect & export** via Leaflet interactive layers, per-building overrides, audit rings, deterministic replay snapshots, KML/KMZ/GeoJSON, and fixed-square PNG/PDF review sheets.

### Key Project Facts

| Attribute | Value |
|---|---|
| **Live production URL** | `https://tchumshabbos.com` (`www.tchumshabbos.com` 308-redirects to apex) |
| **Repository** | `isaacweber613/techum-shabbos-calculator` (public, default branch `master`) |
| **License** | PolyForm Noncommercial 1.0.0 (`LICENSE`) — free for noncommercial/religious use; commercial product sales prohibited |
| **Current version** | Package `1.5.7` · Engine `1.5.7 (2026-12-23)` · Spec `rev. 18.5` |
| **Primary users** | Laypeople (locked MB/Ashkenazi defaults + draft warnings) and rabbanim/*mumchim* (full shita drawer, audit layers, per-building overrides, snapshots, GIS/PDF exports) |
| **Frontend stack** | Zero-bundler vanilla HTML/CSS/JS (classic scripts `window.Techum*`), Leaflet 1.9.4, Web Worker (`js/analysis-worker.js`), lazy-loaded `html2canvas` + `jsPDF` |
| **Backend stack** | Single Cloudflare Worker (`worker/index.ts`, TypeScript), Static Assets (`dist/`), Cloudflare D1 (`techum-analytics`, migrations 0001–0009), Cloudflare R2 (`techum-buildings`), Cloudflare Access JWT verification |
| **External data & APIs** | Overture Maps Buildings PMTiles + STAC catalog, Nominatim (geocode/reverse), Komoot Photon (autocomplete), Google Maps JS + Static Maps (metered, 30/day Pacific cap each), Esri World Imagery + OSM tiles (free fallback), Telegram Bot API (operator alerts) |

---

## Quick-Start Commands

| Task | Command | Notes |
|---|---|---|
| **Install dependencies** | `npm install` | Installs `pmtiles`, `@mapbox/vector-tile`, `pbf`, `typescript`, `wrangler` |
| **Run static local dev** | `node serve.mjs` | Serves `http://localhost:4173`; proxies `/api/buildings` to production; writes local analytics to `data/analytics-events.jsonl` |
| **Apply local D1 migrations** | `npx wrangler d1 migrations apply techum-analytics --local` | Required once before `npm run cf:dev` |
| **Run full Worker locally** | `npm run cf:dev` | Builds `dist/` and starts `wrangler dev --local` |
| **Run full test suite** | `npm test` | Regenerates `docs/agent-index/` and runs all 16 Node/TS test files (including `tests/geometry.test.js`, `tests/geometry-edge-cases.test.js`, `tests/spec-golden.test.js`, and `tests/optimization-equivalence.test.js`) |
| **Benchmark geometry engine** | `node bench/run-bench.js --runs=3` | Measures the 7-workload halachic geometry & audit-buffer benchmark suite (`bench/baseline.md`) |
| **Check agent index freshness** | `npm run agent:index:check` | Verifies `docs/agent-index/*.md` matches `git ls-files` |
| **Typecheck Worker** | `npm run typecheck` | Runs `wrangler types worker-configuration.d.ts && tsc --noEmit` |
| **Build static assets** | `npm run build` | Regenerates agent index (`prebuild`) and copies explicit public files into `dist/` |
| **Dry-run Cloudflare deploy** | `npm run cf:dry-run` | Builds `dist/` and runs `wrangler deploy --dry-run` |
| **Deploy to production** | `npm run cf:deploy` | Deploys Worker + `dist/` to `https://tchumshabbos.com` |
| **Apply remote D1 migrations** | `npx wrangler d1 migrations apply techum-analytics --remote` | Run before `npm run cf:deploy` whenever adding files to `migrations/` |

---

## Guide Navigation (`docs/bus-guide/`)

Load only the file relevant to your current task:

| File | Contents |
|---|---|
| **[architecture.md](architecture.md)** | System topology & calculation sequence Mermaid diagrams, 7-stage halachic pipeline, D1/R2/IndexedDB schemas, security & trust boundaries, external integrations |
| **[codebase-map.md](codebase-map.md)** | Full annotated directory tree, all HTML pages and HTTP/cron entry points, module-by-module symbol & function reference |
| **[decisions.md](decisions.md)** | Architectural Decision Records (ADRs), halachic & engineering invariants ("NEVER break these"), and subtle traps |
| **[access-and-ops.md](access-and-ops.md)** | Services & dashboards map, env vars/secrets inventory (names only, never values), local dev/test runbook, deploy/rollback steps, common failure fixes |
| **[roadmap.md](roadmap.md)** | Verified state as of 2026-12-23, how PRs `#60`, `#71` and `#61` ended, known bugs & tech debt, prioritized step-by-step continuation plan |
| **[READ-THIS-LAST.md](READ-THIS-LAST.md)** | Candid orientation: the 5 most fragile parts of the codebase, biggest time-wasting pitfalls, and a "first 5 minutes" pre-edit checklist |

## Existing Authoritative Project Docs

| File | Role |
|---|---|
| [`TECHUM-SPEC.md`](../../TECHUM-SPEC.md) | **Halachic source of truth** — primary sources, psak profiles, rev. 1–18.2 append-only changelog, accuracy register, open halachic questions |
| [`AGENTS.md`](../../AGENTS.md) | Concise active rules, architecture table, shipping gate, and gotchas for coding agents (`CLAUDE.md` imports it via `@AGENTS.md`) |
| [`HALACHA-AUDIT.md`](../../HALACHA-AUDIT.md) | Spec-vs-implementation conformance audit (rev. 18) and remaining review conditions |
| [`RAV-REVIEW-PACKET.md`](../../RAV-REVIEW-PACKET.md) | Fast decision sheet and review workflow for a rav/*mumcheh* |
| [`CLOUDFLARE-DEPLOY.md`](../../CLOUDFLARE-DEPLOY.md) | Cloudflare Workers, D1, R2, custom domain, Zero Trust Access, and data-retention setup |
| [`TODO.md`](../../TODO.md) | Confirmed completed work vs. remaining Va'ad benchmark parity and data-quality work |
| [`docs/agent-index/`](../agent-index/) | Auto-generated static maps of `routes.md`, `pages.md`, `modules.md`, `schema.md`, and `components.md` (search, do not load wholesale) |
