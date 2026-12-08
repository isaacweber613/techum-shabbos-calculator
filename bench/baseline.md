# Baseline Performance Analysis — Halachic Geometry Engine & Pre-Filter Pipeline

**Branch:** `bold/3x-weak-spot`
**Baseline commit:** `c05205b` (`Docs: add If I Get Hit By A Bus handover guide`)
**Runtime:** Node `v24.22.1` (Windows x64)

## Why This Is the Single Biggest Measurable Weak Spot

We evaluated every measurable dimension of Techum Shabbos Calculator before choosing our target:

| Candidate area | Measured baseline | User impact |
|---|---|---|
| **Halachic geometry engine + dwelling size pre-filter (`js/geometry.js`, `js/main.js`)** | **1.8 s – 7.0 s per single pass on desktop** (`16,349.7 ms` across 6 representative workloads + audit buffers); **~3–4× slower on mobile** | Hits **every user on every calculation** (2–4 expansion passes per address search), **every setting/shita change**, **every building click override**, and forced `js/main.js` to **disable** the verified-only and comparison-amah scenarios above 10,000 buildings (`COMPARISON_SCENARIO_MAX_BUILDINGS = 10000`). Explicitly flagged in `AGENTS.md` ("Metro-scale (>20k buildings) merge passes can be slow") and `js/main.js` ("can monopolize the main thread for minutes"). |
| Static client bundle (`index.html` + all `js/*` + `css/*`) | 426.4 KB raw / **118.6 KB gzipped** | Loads once in ~50–100 ms and is browser-cached; not a material bottleneck. |
| Build & test suite (`npm test && npm run typecheck`) | ~14 s total (`npm run build` < 1 s) | Already fast; dev-only. |
| Worker `/api/buildings` latency | Governed by R2 I/O & upstream Overture S3 range GETs + Workers Free 50-subrequest limit | Network/upstream-bound on cold fills; already L1 IndexedDB + L2 R2 cached. |

The halachic geometry engine and its per-building pre-filter (`belowMinDwellingSize` + `runPipeline` + `bufferRing`) is unambiguously the #1 user-facing bottleneck in the repository.

## Root Causes Identified in the Baseline Code

1. **`clusterBuildings` (`iburClustering` — up to 5.75 s on 40k dense buildings):**
   - Evaluates exact $O(V_1 \cdot V_2)$ `ringDist` (with `Math.hypot` per segment pair) on **every** spatial neighbor pair `(i, j)` without checking `uf.find(i) === uf.find(j)` first. In dense neighborhoods (~15–40 neighbors within 70⅔ amos), >95% of checks are redundant because the buildings are already in the same component.
   - Uses a string-keyed `GridIndex` (`cx + ':' + cy` in a `Map`) allocating a fresh `Set` and `expandRect` object per building query.
   - Computes full `Math.hypot` segment distances instead of squared distances with vertex-pair fast-accept and early exit.
2. **`threeVillages` & `mergeCities` (`threeVillages` — up to 964 ms on multi-town/river corridors):**
   - `withinTechum(X, Y)` builds a `GridIndex` with `cellSize = 960 m` (1 techum), so a 3×3 query spans ~2.9 km × 2.9 km and degrades to $O(|A| \cdot |B|)$ whenever two large cities' bounding boxes come within 2,000 amos (e.g., across a river or highway).
   - `mergeCities` calls `clusterGapIndexed` without skipping pairs already united in `uf`, and scans all `source.members` without filtering against `target.bbox`.
3. **`convexHull` / `deriveSquaring` / `minimumWidth` (`overlapClosures` up to 829 ms + `prefilter` up to 501 ms):**
   - `convexHull(points)` deduplicates by allocating template strings `` `${p.x},${p.y}` `` in a `Map` for every vertex (up to 320,000 strings per city, and **twice** per irregular city because `trapezoidAxis` recomputes `convexHull` from scratch!).
   - `belowMinDwellingSize` -> `minimumWidth` runs `convexHull` (with string `Map` allocation) on all 40,000 individual footprints on the main thread during every `recompute()` and again during `render()` without caching per-building width.
   - `overlapClosures` (`join-redraw` / `join-no-redraw`) scans all city pairs without bbox pruning and recomputes `deriveSquaring` on all member vertices repeatedly.
4. **`annotateCityQualification` (`cityQualification` — up to 146 ms):**
   - Unconditionally constructs `legacyKey` (formatting `id@minX,minY,maxX,maxY` for all 40,000 buildings, sorting, joining, hashing) and allocates `new Set(memberIds)` even when `cityQualificationOverrides` is empty `{}`.
   - `stableClusterKey` concatenates megabyte strings with `.join('\u001f')` and iterates via UTF-16 `for..of`.
5. **`applyShapeRules` / `concavityWarnings` / `pocketMask` (`boundaryAndWarnings` — up to 99 ms):**
   - `applyShapeRules` clones and transforms **every building in `work`** (all 40,000) through `toOrientedFrame` even when `sourceAngle === 0` or when `sourceCluster` only contains a small subset of buildings.
   - `pocketMask` scans all `buildingBoxes` 4 times per empty grid rectangle.
6. **`bufferRing` (audit rings — 158.5 ms for 200 buildings):**
   - Allocates `{x, y}` objects and calls `Math.hypot` at every marching-squares grid node.

## Bold Target

- **Minimum requirement:** ≥3× faster (≥70% runtime cut)
- **Bold goal:** **≥10× faster** across the benchmark suite total (≤1,635 ms total vs. 16,349.7 ms baseline) and ≥10× faster on the metro-scale workloads, with **exact equivalence** on every halachic polygon, distance probe, cluster key, and warning.

## Baseline Measurements (Unmodified `c05205b`)

Exact measurement command:

```bash
node bench/run-bench.js --runs=3
```

Median of 3 runs (after 1 warmup) on Node `v24.22.1`:

| Workload | Buildings | Pre-filter (`belowMinDwellingSize`) | Pipeline (`runPipeline`) | Combined | Top Baseline Stages |
|---|---:|---:|---:|---:|---|
| `dense-urban-40k` | 40,000 | 501.3 ms | 6,456.3 ms | **6,957.6 ms** | `iburClustering=5753.8ms`, `overlapClosures=829.2ms`, `cityQualification=145.9ms` |
| `mixed-metro-40k` | 40,000 | 387.9 ms | 2,771.8 ms | **3,159.7 ms** | `iburClustering=1536.9ms`, `overlapClosures=592.0ms`, `threeVillages=429.1ms` |
| `concave-multitown-17k` | 16,628 | 71.0 ms | 1,925.8 ms | **1,999.6 ms** | `threeVillages=964.4ms`, `iburClustering=697.6ms`, `overlapClosures=193.2ms` |
| `diagonal-river-12k` | 12,500 | 66.3 ms | 1,977.7 ms | **2,044.0 ms** | `iburClustering=1053.2ms`, `threeVillages=775.7ms`, `overlapClosures=103.0ms` |
| `suburban-join-redraw-12k` | 11,952 | 97.1 ms | 1,755.7 ms | **1,843.2 ms** | `overlapClosures=598.8ms`, `threeVillages=555.1ms`, `iburClustering=480.4ms` |
| `large-bow-town-5k` | 4,477 | 35.3 ms | 153.4 ms | **187.2 ms** | `iburClustering=105.4ms`, `overlapClosures=32.4ms`, `cityQualification=7.0ms` |
| `audit-buffer-200` | 200 | — | — | **158.5 ms** | `bufferRing` marching squares × 200 |
| **SUITE TOTAL** | — | — | — | **16,349.7 ms** | — |

## Equivalence Verification Command

Baseline exact outputs (all polygon regions, `unionOutline`, cluster keys/counts/corners, warnings with exact gap/chord/depth distances, `belowMinDwellingSize` bit digest, 25 `checkDestination` distance probes per workload, and `dataFrontier`) are captured from unmodified `master` into compact per-workload SHA-256 digests in `tests/fixtures/baseline-digests.json` (~13 KB instead of the old 2.6 MB / 155,925-line dump). Explicit boundary regressions live in `tests/fixtures/geometry-edge-cases.json` (~9 KB):

```bash
node tests/optimization-equivalence.test.js                  # verify against master's digests
node tests/optimization-equivalence.test.js --compare-master # live in-memory diff against master:js/geometry.js
node tests/geometry-edge-cases.test.js                       # 70 2/3 / 141 1/3 / 2000 amos, grid cells, 5 mm overlap, buffers
```

## Final After Results (Optimized `js/geometry.js`)

Exact measurement command:

```bash
node bench/run-bench.js --runs=3
```

Median of 3 runs (after 1 warmup) on Node `v24.22.1`, re-measured after the exact-arithmetic parity pass (`Math.hypot` in the final distance path, master-identical bbox-gap prune, exact audit contours). Run-to-run variance on this machine is about ±5%; the suite total stays under 200 ms.

| Workload | Buildings | Before (ms) | After (ms) | Speedup | Reduction |
|---|---:|---:|---:|---:|---:|
| `dense-urban-40k` | 40,000 | 6,957.6 | 36.0 | **193.3×** | -99.5% |
| `mixed-metro-40k` | 40,000 | 3,159.7 | 52.6 | **60.1×** | -98.3% |
| `concave-multitown-17k` | 16,628 | 1,999.6 | 31.4 | **63.7×** | -98.4% |
| `diagonal-river-12k` | 12,500 | 2,044.0 | 7.5 | **272.5×** | -99.6% |
| `suburban-join-redraw-12k` | 11,952 | 1,843.2 | 38.0 | **48.5×** | -97.9% |
| `large-bow-town-5k` | 4,477 | 187.2 | 2.7 | **69.3×** | -98.6% |
| `audit-buffer-200` | 200 | 158.5 | 20.6 | **7.7×** | -87.0% |
| **SUITE TOTAL** | — | **16,349.7** | **188.9** | **86.6×** | **-98.8%** |
