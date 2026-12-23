# Access Map, Credentials Inventory & Operations Runbook

> **Security rule:** This is a **public repository**. Never commit secret values, API keys, tokens, personal emails, local user paths, or private account IDs. All secret values live exclusively in Cloudflare Worker Secrets or the operator's private password/credential store.

---

## 1. Services & Dashboards Map

| Service | Resource / Identifier | Purpose | Where Managed |
|---|---|---|---|
| **GitHub** | `isaacweber613/techum-shabbos-calculator` (`master`) | Source code, PRs, issue tracker | GitHub Web / `gh` CLI |
| **Cloudflare Workers** | Worker `techum-shabbos-calculator` | Production app + API (`https://tchumshabbos.com`) | Cloudflare Dashboard -> Workers & Pages |
| **Cloudflare D1** | Database `techum-analytics` (binding `DB`, ID in `wrangler.jsonc`) | Analytics, geocode cache, tile index, corrections, quotas, feedback, snapshot registry | Cloudflare Dashboard -> Storage & Databases -> D1 |
| **Cloudflare R2** | Buckets `techum-buildings` / `techum-buildings-preview` (binding `BUILDINGS`) | Shared `0.02°` Overture building tiles (`tiles/v2/...`) & private feedback PNGs (`feedback/...`) | Cloudflare Dashboard -> R2 Object Storage |
| **Cloudflare Zero Trust Access** | App `Techum analytics` (`ACCESS_TEAM_DOMAIN` & `ACCESS_AUD` in `wrangler.jsonc`) | Protects `tchumshabbos.com/analytics*` and `/api/analytics*` with owner policy | Cloudflare Zero Trust Dashboard -> Access -> Applications |
| **DNS / Custom Domains** | `tchumshabbos.com` and `www.tchumshabbos.com` | Custom domains bound directly to the Worker (`workers_dev: false`) | Cloudflare DNS & Worker Domains & Routes |
| **Google Cloud Platform** | Project `tchum-shabbos-maps` | Browser API key restricted to **Maps JavaScript API** + **Maps Static API** and referrers `tchumshabbos.com`, `www.tchumshabbos.com`, `localhost:4173` | Google Cloud Console -> APIs & Services -> Credentials |
| **Overture Maps** | Public S3 PMTiles (`overturemaps-extras-us-west-2`) + `stac.overturemaps.org` | No-key public global building footprints | Public dataset (version pinned in `worker/overture.ts`) |
| **OSM Nominatim / Komoot Photon** | Public geocoding & autocomplete endpoints | Forward/reverse geocoding & address suggestions (identified via `GEOCODER_CONTACT`) | Public APIs (no API key) |
| **Telegram Bot API** | Operator notification bot | Sends alerts on daily Google quota exhaustion and new feedback reports | Telegram BotFather + Cloudflare Worker Secrets |

---

## 2. Environment Variables, Bindings & Secrets Inventory

### Secrets (Cloudflare Worker Secrets — NEVER in `wrangler.jsonc` or git)

| Secret Name | Required? | Purpose | How to Set / Rotate |
|---|---|---|---|
| `IP_HASH_SECRET` | **Required (prod)** | Random HMAC-SHA256 secret for monthly rotating `network_id` and rate-limit keys. Missing value returns `503` on `/api/event` in prod. | `npx wrangler secret put IP_HASH_SECRET` (paste high-entropy random string) |
| `GOOGLE_MAPS_BROWSER_KEY` | Optional (degrades to free Esri/OSM) | GCP browser key for Maps JS satellite basemap & Static Maps exports. Restricted by HTTP referrer + API scope in GCP. | Rotate in GCP `tchum-shabbos-maps`, then `npx wrangler secret put GOOGLE_MAPS_BROWSER_KEY` |
| `TELEGRAM_BOT_TOKEN` | Optional (alerts skipped if unset) | Telegram Bot API token used by `worker/telegram.ts`. | `npx wrangler secret put TELEGRAM_BOT_TOKEN` |
| `TELEGRAM_CHAT_ID` | Optional (alerts skipped if unset) | Destination chat ID for operator limit & feedback alerts. | `npx wrangler secret put TELEGRAM_CHAT_ID` |

### Non-Secret Configuration (`wrangler.jsonc` -> `vars`)

| Variable | Current Value | Purpose |
|---|---|---|
| `REQUIRE_ACCESS` | `"true"` | Enforces verified Access JWT on private endpoints. Keep `"true"` in production. |
| `RAW_RETENTION_DAYS` | `"365"` | Days to keep raw `events` rows before cron deletion. **Must match `about.html` disclosure if changed.** |
| `GEOCODE_CACHE_DAYS` | `"90"` | Days to cache Nominatim/Photon responses in D1 `geocode_cache`. |
| `GEOCODER_CONTACT` | `"https://tchumshabbos.com/about"` | Contact URL sent in Nominatim/Photon `User-Agent` (required by OSM usage policy). |
| `GOOGLE_MAPS_DAILY_CAP` | `"30"` | Max Google Maps JS loads per Pacific day before falling back to Esri/OSM. |
| `GOOGLE_STATIC_MAPS_DAILY_CAP` | `"30"` | Max Google Static Maps export images per Pacific day (1 export = 4 images). |
| `ACCESS_TEAM_DOMAIN` | *(in `wrangler.jsonc`)* | Cloudflare Zero Trust team domain for JWKS cert fetch (`cdn-cgi/access/certs`). |
| `ACCESS_AUD` | *(in `wrangler.jsonc`)* | Access application audience tag (`kid`). Update if the Access app is ever recreated. |
| `REGISTRY_WRITES` | *(unset -> disabled)* | Must be `"true"` (plus verified Access JWT) to allow `POST /api/registry` or `/withdraw`. |

### Worker Resource Bindings (`wrangler.jsonc`)

- `DB`: D1 `techum-analytics`
- `BUILDINGS`: R2 `techum-buildings` (preview: `techum-buildings-preview`)
- `ASSETS`: Static asset directory `./dist`
- Rate limiters: `EVENT_RATE_LIMITER` (60/60s), `GEOCODE_RATE_LIMITER` (20/60s), `BUILDINGS_RATE_LIMITER` (30/60s), `MAP_CONFIG_RATE_LIMITER` (10/60s), `FEEDBACK_RATE_LIMITER` (5/60s)

### Local Dev Server (`serve.mjs`) Environment Variables

- `PORT` (optional, default `4173`)
- `ANALYTICS_KEY` (optional; if set, requires `?key=...` on `GET /api/analytics` locally)

---

## 3. Local Development & Testing Runbook

### Option A: Fast Static Development (Recommended for UI & Engine Work)
```bash
npm install
node serve.mjs
# Open http://localhost:4173
```
Notes:
- `serve.mjs` serves files with `Cache-Control: no-cache` so edits appear immediately.
- `/api/buildings` proxies read-only to `https://tchumshabbos.com/api/buildings` (exercises real Overture footprints with zero local R2/D1 setup).
- Geocoding & autocomplete call public Nominatim and Photon directly when `location.hostname` is `localhost` or `127.0.0.1`.
- Analytics beacons write to gitignored `data/analytics-events.jsonl`; `/api/building-corrections` returns stub responses.
- Design previews `?design=1`..`10` work on `localhost` only.

### Option B: Full Cloudflare Worker Local Development
```bash
npm install
npx wrangler d1 migrations apply techum-analytics --local
npm run cf:dev
```
For local secrets when running `wrangler dev`, create a gitignored `.dev.vars` file (never commit it) with any optional test keys needed.

### Running Tests & Verification Checks
```bash
# Full suite (regenerates docs/agent-index/ + runs all 16 test suites)
npm test

# Individual high-signal suites
node tests/spec-golden.test.js              # 162 spec-traced checks + 5 pending
node tests/geometry.test.js                 # Canonical Gemara/SA shapes
node tests/geometry-edge-cases.test.js      # 111 threshold, grid-cell, overlap & buffer regressions
node tests/optimization-equivalence.test.js # SHA-256 parity across 7 workloads (add --compare-master for live diff)
node tests/app.test.js                      # Classification, settings, KML, UI contracts
node tests/woodbourne-benchmark.test.js     # 2023 Va'ad Woodbourne fixture
node bench/run-bench.js --runs=3            # 7-workload geometry engine performance benchmark

# Worker TypeScript & Cloudflare validation
npm run typecheck                           # wrangler types + tsc --noEmit
npm run agent:index:check                   # Confirm docs/agent-index/ is clean
npm run cf:dry-run                          # Build dist/ + dry-run deploy bundle
```

---

## 4. Build, Release & Deploy Pipeline

Production deploys directly via Wrangler CLI from clean `master` (there is no GitHub Actions auto-deploy workflow).

### Pre-Release Gate (Stop on Any Failure)
1. Ensure all changes are verified and `TECHUM-SPEC.md` has an appended rev note if any halachic behavior changed.
2. If any client JS or CSS changed, bump its `?v=YYYYMMDD-N` query string in `index.html` (and `guide.html` / `about.html` if touched).
3. Run:
   ```bash
   npm test
   npm run typecheck
   npm run cf:dry-run
   ```
4. Merge via PR into `master` and fast-forward local `master`.

### Deploy Steps
1. Verify Wrangler authentication:
   ```bash
   npx wrangler whoami
   ```
   *(If a stale `CLOUDFLARE_API_TOKEN` environment variable masks Wrangler's OAuth session, unset it for the current shell and retry.)*
2. If any new SQL files were added under `migrations/`, apply them **before** deploying Worker code:
   ```bash
   npx wrangler d1 migrations apply techum-analytics --remote
   ```
3. Deploy Worker + `dist/`:
   ```bash
   npm run cf:deploy
   ```
   *(Note: `cf:deploy` runs `npm run build` -> `prebuild` (`agent:index`) -> `scripts/build-static.mjs` -> `wrangler deploy`.)*
4. **Live Smoke Verification on `https://tchumshabbos.com`:**
   - Check `/` returns HTTP `200` with clean browser console and no failed network requests.
   - Run a calculation on a small/rural town (e.g., Woodbourne, NY or a saved snapshot) and verify boundary rendering and changed behavior.
   - Confirm `/analytics` and `/api/analytics` redirect (`302`) to Cloudflare Access when unauthenticated.
   - Confirm `www.tchumshabbos.com` redirects (`308`) to `https://tchumshabbos.com`.

### Updating the Pinned Overture Release
1. Update `OVERTURE_RELEASE` in `worker/overture.ts`.
2. Update `CACHE_VERSION` in `js/data.js` to match (prunes old browser IndexedDB entries automatically).
3. If existing shared R2 tiles should be refilled instead of mixing releases, increment `BUILDINGS_CACHE_VERSION` in `worker/buildings.ts`.
4. Bump `js/data.js?v=...` in `index.html`, run `npm test`, `npm run typecheck`, and deploy.

---

## 5. Rollback Procedure

### Instant Worker Rollback
```bash
npx wrangler deployments list
npx wrangler rollback <DEPLOYMENT_ID>
```
### Git Rollback
Revert the offending PR/commit on `master`, re-run `npm test && npm run typecheck`, and redeploy with `npm run cf:deploy`.

> **D1 Migration Caveat:** D1 SQL migrations (`migrations/0001..0009`) are forward-only. Keep schema changes additive (`ADD COLUMN` / `CREATE TABLE`) so a rolled-back Worker version continues functioning cleanly against the newer schema.

---

## 6. Common Failure Modes & Fixes

| Symptom | Root Cause | Fix |
|---|---|---|
| `wrangler deploy` fails with auth/permission error despite prior login | A stale `CLOUDFLARE_API_TOKEN` shell env var overrides Wrangler's OAuth credentials | Unset `CLOUDFLARE_API_TOKEN` in the current shell session and re-run `npx wrangler whoami` / `npm run cf:deploy` |
| Cold building fetches fail with HTTP 502 / Overture catalog 403 or 404 | Overture deleted the pinned release or STAC CDN rejected missing `User-Agent` | Verify `worker/overture.ts` sends `User-Agent` to STAC; update `OVERTURE_RELEASE` to current STAC `latest` and redeploy |
| Satellite map switches to Esri or exports use free map | Daily Pacific cap (`30`) reached on Google Maps JS or Static Maps, or `GOOGLE_MAPS_BROWSER_KEY` missing/restricted | Expected cost-protection behavior (check Telegram alert / `google_map_daily_usage` in D1); resets midnight `America/Los_Angeles`, or raise cap in `wrangler.jsonc` |
| Private endpoints return `403 Cloudflare Access authentication required` even after Access login | `ACCESS_AUD` or `ACCESS_TEAM_DOMAIN` in `wrangler.jsonc` does not match the Access application (e.g., after recreating the app) | Copy the current Application Audience (`aud` / `kid`) from Cloudflare Zero Trust Access into `wrangler.jsonc` and redeploy |
| A private page fails in the browser with `ERR_TOO_MANY_REDIRECTS` | The Worker rewrote `/page` to `/page.html` under `auto-trailing-slash` (happened to `/corrections`; fixed by PR `#60`, live 2026-12-23) | Fetch the extensionless asset path in `worker/index.ts` |
| Users see broken UI or old engine behavior after deploy | Browser cached an older JS/CSS asset because `?v=` tag was not incremented | Bump the `?v=YYYYMMDD-N` query string in `index.html` and redeploy |
| `npm run agent:index:check` fails | Tracked routes/pages/migrations/worker exports changed without regenerating `docs/agent-index/` | Run `npm run agent:index` and commit the updated files in `docs/agent-index/` |
| `npm run cf:deploy` fails on missing D1 table/column | New migration in `migrations/` was not applied remotely | Run `npx wrangler d1 migrations apply techum-analytics --remote` |
