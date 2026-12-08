# Read This Last (First 5 Minutes for the Next Agent)

If you are picking up **Techum Shabbos Calculator** cold, read this candid note before touching a single line of code. The engineering here is clean and dependency-light, which can lull you into moving too fast on the parts that are genuinely subtle.

---

## The 5 Most Fragile or Subtle Parts of This Codebase

### 1. Halachic Spec Discipline & Independent Golden Tests (`TECHUM-SPEC.md` + `tests/spec-golden.test.js`)
- **`TECHUM-SPEC.md` is not background reading — it is the authoritative contract.** Every halachic default traces to a primary source and a dated append-only revision note (currently rev. 18.2).
- Never "simplify" a halachic rule or silently resolve one of the `5` `pend(...)` questions in `tests/spec-golden.test.js` based on guesswork. That is literally why PR `#61` was split: non-default-changing fixes shipped (`#66`, `#73`), while default-changing opinions stayed off `master` pending a rav.
- In `tests/spec-golden.test.js`, thresholds are **intentionally hardcoded by hand from the spec** — never refactor them to read `G.AMOS`, or you destroy the test's ability to catch constant regressions.
- Remember that `2,000` amos, `70⅔` amos, `141⅓` amos, and `4×4` amos **all scale from one amah**, and changing the amah or dwelling set can change city topology in **either direction** (results do not nest).

### 2. Zero-Bundler Cache Busting & the `design-experience.js` Mutation Layer
- Client JS files are classic IIFE scripts loaded in strict order by `index.html` with manual `?v=YYYYMMDD-N` query strings. **If you edit `js/*.js` or `css/*.css` without bumping its `?v=` tag in `index.html`, returning browsers will run a broken mix of old and new scripts.**
- `js/analysis-worker.js` forwards `self.location.search` to `importScripts('geometry.js' + self.location.search)`. Make sure `main.js`'s `geometryAssetVersion()` still picks up `geometry.js`'s query string.
- `js/design-experience.js` runs a `MutationObserver` on `#results` and repackages raw DOM nodes emitted by `js/main.js` into `.simple-result-card`, moving `.data-limit`, `.home-ambiguity`, `.provisional-bow`, `.pin-confirmation`, and `.rav-caveat` nodes into specific slots. Renaming CSS classes or DOM structure in `main.js` without checking `design-experience.js` will silently break the answer card!

### 3. Three-Layer Overture Cache & Workers Free 50-Subrequest Limit
- Building data flows through **L1 IndexedDB (`js/data.js`, `CACHE_VERSION`) -> L2 R2 tiles (`worker/buildings.ts`, `BUILDINGS_CACHE_VERSION`, `0.02°` grid) -> L3 Overture PMTiles (`worker/overture.ts`, `OVERTURE_RELEASE`, `zoom 14`)**.
- Overture periodically **deletes old releases** from S3 (that already happened once to `2026-06-17.0`). `resolveOvertureRelease()` falls back to STAC `latest`, **only because it sends an explicit `User-Agent` header** (Cloudflare Worker `fetch()` sends none by default, causing a `403`). Never strip that `User-Agent`.
- Cloudflare Workers Free allows only **50 external subrequests per invocation**, which is why `MAX_OVERTURE_TILES = 36` and cold areas return HTTP `429` + `X-Building-Fill-Remaining` for the client to retry chunk by chunk. Do not raise `MAX_OVERTURE_TILES` casually or cold fills will crash with Worker subrequest limit errors.

### 4. Data-Frontier Completeness & Honest "Incomplete" Labeling
- Real metro areas (Monsey, Lakewood, Brooklyn) easily exceed 15,000–40,000 buildings. Never pretend a truncated fetch is an "inner/machmir bound" — a cut-off neighbor can flip a three-villages merge or city topology in **either direction** (`TECHUM-SPEC.md` rev. 18.1).
- Whenever the building cap (`maxBuildings`, default `40,000`) stops expansion, the UI, dashed pink line, audit block, and exported PNG caption must all state **Incomplete**. Check open PR `#71` before changing anything in `dataFrontier()` or `calculate()`.

### 5. Cloudflare Static Assets Routing + Access JWT Verification
- `wrangler.jsonc` sets `html_handling: "auto-trailing-slash"` and `run_worker_first: true`. Rewriting `/foo` to `/foo.html` before calling `env.ASSETS.fetch` creates an infinite `307` redirect loop (live bug on `/corrections` right now — see PR `#60`). Always fetch the extensionless path (`/feedback`, `/corrections`).
- Never trust `Cf-Access-Authenticated-User-Email` or other `Cf-Access-*` headers directly in the Worker; routes not covered by a Cloudflare Access app allow clients to forge them. Always use `accessEmail()` in `worker/access.ts`, which cryptographically verifies the RS256 Access JWT.

---

## Biggest Time-Wasting Pitfalls to Avoid

1. **Editing `dist/` or `docs/agent-index/` by hand:** Both are overwritten on `npm run build` / `npm test`. Always edit root source files (`index.html`, `js/`, `css/`, `worker/`, `scripts/build-static.mjs`) and run `npm run agent:index` if you add/rename routes, pages, migrations, or worker exports.
2. **Stale `CLOUDFLARE_API_TOKEN` blocking `wrangler deploy`:** If `npx wrangler whoami` or `npm run cf:deploy` fails with an auth error even though Wrangler OAuth is logged in, unset `CLOUDFLARE_API_TOKEN` in your shell and retry.
3. **Hidden browser pane freezing screenshots/zoom:** When automating Chrome verification, if the browser pane is hidden, `requestAnimationFrame` suspends and Leaflet zoom/screenshot calls time out even though JS evaluation still works. Keep the pane visible or verify geometry via DOM/SVG bounding boxes.
4. **Assuming `designtest/` is live or `serve.mjs` is production:** `designtest/` is excluded from `dist/` and 301-redirects to `/` in production (`tests/seo.test.js` enforces this). `serve.mjs` is local-only and proxies `/api/buildings` to production; test Worker routes with `npm run cf:dev` or unit tests.
5. **Forgetting `html2canvas` Leaflet SVG normalization:** Any change to Leaflet overlay rendering or screenshot capture (PNG, PDF, or feedback modal) must preserve `normalizedLeafletSvgViewBox` / `window.TechumNormalizeMapClone`, or exported boundaries will shift off the map.
6. **Touching `js/geometry.js` without testing determinism and ULP parity:** Always run `tests/spec-golden.test.js`, `tests/geometry.test.js`, `tests/geometry-edge-cases.test.js`, and `tests/optimization-equivalence.test.js`. Subtle iteration-order bugs (rev. 17) and replacing `Math.hypot` with squared distances on final boundary comparisons (1-ULP mismatch fixed in PR `#80`) can silently flip city joins.

---

## Your First 5 Minutes Checklist (Before Any Edit)

1. **Sync & orient:** Check `git status`, `git log -n 10 --oneline`, and open PRs (`gh pr list`) — especially `#60` and `#71` so you don't duplicate or collide with in-flight work.
2. **Run the baseline gate:**
   ```bash
   npm test
   npm run typecheck
   ```
   Confirm all 16 test suites (including `162` spec-golden checks, `111` geometry boundary checks, and SHA-256 equivalence digests) and TypeScript checks are green before making changes.
3. **If touching halachic logic or classification:** Read the relevant section of `TECHUM-SPEC.md` and `tests/spec-golden.test.js` *first*. Plan your append-only rev note and hand-computed golden test before editing `js/geometry.js`, `js/data.js`, or `js/settings.js`.
4. **If touching UI or Worker routes:** Search `docs/agent-index/` (`routes.md`, `modules.md`, `schema.md`) instead of grepping blindly; check `js/design-experience.js` if modifying `#results` or settings controls in `index.html`/`js/main.js`.
5. **Before shipping:** Bump `?v=` cache tags in `index.html` for any edited client asset, re-run `npm test && npm run typecheck && npm run cf:dry-run`, verify `git diff --check`, merge to `master`, deploy via `npm run cf:deploy`, and smoke-test live on `https://tchumshabbos.com`.
