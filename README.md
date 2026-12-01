# Techum Shabbos Calculator

> ⚠ **DRAFT TOOL — not a psak halacha.** Techum measurement requires an expert (MB 399:7).
> Every output depends on the psak settings shown and on Overture map-data quality.
> Verify with a rav before relying on anything this tool draws.

## License

**PolyForm Noncommercial 1.0.0** — free to use, study, and share for noncommercial
purposes (personal use, learning, shuls, schools, charities, religious observance).
**Selling products built with this software is not allowed.** See [LICENSE](LICENSE).
Commercial licensing: contact the author.

Type an address → the app fetches the detected buildings around it from Overture Maps,
derives the halachic city (ibur ha'ir chaining at 70⅔ amos, city merges at 141⅓,
three-villages rule), squares it (ribua ha'ir: an existing rectangle keeps its direction, any other shape is squared to the compass), and draws the
2000-amos techum with square corners — all shitos configurable, all uncertainty flagged.

Halachic sources and every design decision: **[TECHUM-SPEC.md](TECHUM-SPEC.md)**.
Maintainer handover guide (architecture, codebase map, ADRs, ops runbook, roadmap): **[docs/bus-guide/README.md](docs/bus-guide/README.md)**.

## Run

```
node serve.mjs          # quick local server: http://localhost:4173
npm test                # geometry + classification/settings/export tests
```

Production uses Cloudflare Workers Static Assets + D1. See
**[CLOUDFLARE-DEPLOY.md](CLOUDFLARE-DEPLOY.md)** for deployment, database migration,
domain, private analytics, retention, and release steps.

Cloudflare-local development:

```bash
npm install
npx wrangler d1 migrations apply techum-analytics --local
npm run cf:dev
```

Data: Overture Buildings PMTiles (fused OSM + ML footprint sources), Nominatim (geocoding through an identified/cached production
proxy), Google Maps imagery (metered, with Esri World Imagery and place labels as the fallback), and OpenStreetMap tiles for the illustrated map.

## Using it

1. Enter an address (or click the map), confirm the pin, **Calculate techum**.
2. Layers: buildings (green dwelling / orange untagged / purple needs-review / gray
   non-dwelling), green city rectangle, dashed green karpef, **pink techum boundary**.
3. **Click any building** to force include/exclude it — recomputes instantly.
4. Psak profiles: Mishna Berurah/Ashkenazi (default), Chazon Ish, Mechaber/Sefardi —
   every setting individually overridable (profile shows "Custom").
5. Optional comparison line: draw the techum under a second amah simultaneously.
6. Export KML or KMZ (open in Google Earth for review), GeoJSON, PDF, or PNG — the data formats embed the full config
   **plus an audit block** (engine version, Overture release/timestamp, extent, counts, overrides,
   whether the search frontier closed, projection, orientation choice).
7. **Save/Load snapshot** — freezes the fetched buildings + settings + overrides to a JSON
   for a deterministic replay: the engine is pure, so same data + same settings = same
   lines, forever. (Map releases change over time; halachos don't.)
7a. **Building data cache (local + shared)** — raw Overture footprints are cached, never the
   computed techum lines (settings-dependent). **L1:** browser IndexedDB for the same pin.
   **L2 (production):** Worker `/api/buildings` unions ~2 km grid tiles from R2 so the
   second user in the same city skips upstream PMTiles ranges. Cold tiles fill once from
   an immutable named Overture release (falling back to Overture's latest release if the
   pinned one has been removed upstream); results name every release they include.
   Accepted shared corrections are applied from D1; public corrections remain pending
   until an authenticated reviewer accepts them.
8. The **amber dashed line** is the verified-dwellings-only scenario — it brackets the
   uncertainty from untagged buildings. It is a *scenario*, not a machmir line: changing
   which buildings count can move the city topology in either direction.

## Architecture

| File | What it does |
|---|---|
| `js/geometry.js` | The halachic engine (pure, no deps, node-testable): local true-north projection, fixed-point city merges, shape-aware ribua regions, applied bow/hole masks, three overlap approaches, karpef, and multi-region techum |
| `js/data.js` | Overture fetch/cache client, Nominatim geocode, the auditable dwelling-classification tag table |
| `worker/overture.ts` | Range-fetches and decodes the public Overture Buildings PMTiles archive |
| `js/settings.js` | Psak profiles (spec Part 2) + persistence |
| `js/main.js` | App flow, Leaflet rendering, auto-expanding fetch, per-building overrides |
| `js/kml.js` | KML/GeoJSON export with embedded config + disclaimer |
| `tests/geometry.test.js` | Golden tests: circle→square, rotated square keeps its direction, chain gaps under each amah, lone-house asymmetry, karpef, three villages, overlap machlokes, point mode |

## Known limits (v1)

- Building **use classifications are sparse**, especially on ML-detected footprints. These
  structures are included automatically; optional per-building corrections remain available.
- City-merge distance checks are exact but O(pairs) — metro-scale runs (>20k buildings)
  may be slow; the fetch cap (settings) is a **data limit, not a halachic cap**, and the
  app says so when hit.
- Bow/L endpoints on an irregular real city remain a rav-reviewed factual input. Before
  confirmation the app draws a labelled smaller no-fill result; afterward it applies the
  selected bow rule to the geometry.
- Eruv-enclosure-as-city defaults off: the engine measures from the buildings-derived city.
  Rav-validated *hukaf l'dira* city edges and zero-house residential joining perimeters are
  implemented advanced inputs. Ir muvla'at remains a destination/path-specific warning,
  not a fabricated universal extension polygon; eruv-techumin relocation is future scope.
