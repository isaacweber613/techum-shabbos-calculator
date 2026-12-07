'use strict';

/**
 * Exact before/after equivalence test for the halachic geometry engine.
 *
 * Baseline fixture (`tests/fixtures/baseline-equivalence.json`) was captured from
 * the unmodified `js/geometry.js` before any optimization edits.
 *
 * Verifies that every halachic output and distance measurement matches the baseline:
 *   - mode, calculationStatus, eruvPointMode, overlapPolicy, homeBuilding
 *   - cityRegions, karpefRegions, techumRegions, mil12Regions (every vertex x, y)
 *   - unionOutline(techumRegions) and unionOutline(cityRegions)
 *   - squaring (method, angleDeg, rectangularity, reviewRequired)
 *   - clusters (sorted by key: key, houseCount, memberCount, qualifiesAsCity, corners)
 *   - qualificationClusters count & keys
 *   - warnings (sorted canonical representation including exact gapM / chordM / depthM / actualMiddleGapsM)
 *   - concavityAudit
 *   - belowMinDwellingSize bit-exact digest across all buildings
 *   - checkDestination(result, point) exact inside/edgeDistanceM/minDistanceM across probe points
 *   - dataFrontier exact bbox
 *
 * Usage:
 *   node tests/optimization-equivalence.test.js           # verify against baseline fixture
 *   node tests/optimization-equivalence.test.js --capture # regenerate baseline fixture (only on baseline commit)
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const G = require('../js/geometry.js');
const W = require('../bench/workloads.js');

const FIXTURE_PATH = path.join(__dirname, 'fixtures', 'baseline-equivalence.json');
const CAPTURE = process.argv.includes('--capture');

function round(v, digits = 9) {
  if (v == null || !Number.isFinite(v)) return v;
  const f = 10 ** digits;
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

function snapRing(ring) {
  return (ring || []).map((p) => [round(p.x, 7), round(p.y, 7)]);
}

function snapRegions(regions) {
  return (regions || []).map(snapRing);
}

function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function canonicalWarning(w) {
  const out = { type: w.type, text: w.text };
  if (w.round != null) out.round = w.round;
  if (w.shapeKind != null) out.shapeKind = w.shapeKind;
  if (w.reviewKey != null) out.reviewKey = w.reviewKey;
  if (w.reviewStatus != null) out.reviewStatus = w.reviewStatus;
  if (w.appliedToBoundary != null) out.appliedToBoundary = !!w.appliedToBoundary;
  if (w.mouthM != null) out.mouthM = round(w.mouthM, 6);
  if (w.depthM != null) out.depthM = round(w.depthM, 6);
  if (w.chordM != null) out.chordM = round(w.chordM, 6);
  if (w.middleComponentKeys) out.middleComponentKeys = [...w.middleComponentKeys].sort();
  if (w.outerComponentKeys) out.outerComponentKeys = w.outerComponentKeys.map((ks) => [...ks].sort());
  if (w.axis) out.axis = [round(w.axis.x, 8), round(w.axis.y, 8)];
  if (w.actualMiddleGapsM) {
    out.actualMiddleGapsM = {
      toFirstOuter: round(w.actualMiddleGapsM.toFirstOuter, 6),
      toSecondOuter: round(w.actualMiddleGapsM.toSecondOuter, 6),
    };
  }
  if (w.projectedPlacementM) {
    out.projectedPlacementM = {
      outerGap: round(w.projectedPlacementM.outerGap, 6),
      middleWidth: round(w.projectedPlacementM.middleWidth, 6),
      leftGap: round(w.projectedPlacementM.leftGap, 6),
      rightGap: round(w.projectedPlacementM.rightGap, 6),
      outerDistance: round(w.projectedPlacementM.outerDistance, 6),
    };
  }
  return out;
}

function buildTestCases() {
  const base = W.getAllWorkloads();
  // Add smaller targeted variants for reviewer angle, join-no-redraw, strict hole, and city overrides
  const bow = W.buildLargeBowTown();
  const rotatedBow = {
    name: 'large-bow-rotated-17deg',
    buildings: bow.buildings,
    settings: { ...bow.settings, squaringAngleDeg: 17 },
    pin: bow.pin,
  };
  const suburban = W.buildSuburbanJoinRedraw();
  const suburbanNoRedraw = {
    name: 'suburban-join-no-redraw-12k',
    buildings: suburban.buildings,
    settings: { ...suburban.settings, overlapPolicy: 'join-no-redraw' },
    pin: suburban.pin,
  };
  return [...base, rotatedBow, suburbanNoRedraw];
}

function evaluateCase(tc) {
  // 1. belowMinDwellingSize bit vector across every building
  const smallBits = tc.buildings.map((b) => (G.belowMinDwellingSize(b.ring, tc.settings.amahM) ? '1' : '0')).join('');
  const smallCount = smallBits.split('1').length - 1;

  // 2. Full halachic pipeline
  const res = G.runPipeline(tc.buildings, tc.settings, tc.pin);

  // 3. Sort clusters canonically by key so label numbering order cannot mask mismatches
  const clustersCanonical = res.clusters
    .map((c) => ({
      key: c.key,
      houseCount: c.houseCount,
      memberCount: c.members.length,
      qualifiesAsCity: c.qualifiesAsCity,
      qualificationSource: c.qualificationSource,
      corners: snapRing(c.corners),
    }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  const qualKeys = res.qualificationClusters.map((c) => c.key).sort();

  const warningsCanonical = res.warnings
    .map(canonicalWarning)
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

  // 4. Destination distance probes in a 3x3 grid around pin (±500m, ±1500m, ±2500m)
  const destProbes = [];
  for (const dx of [-2500, -1200, 0, 1200, 2500]) {
    for (const dy of [-2500, -1200, 0, 1200, 2500]) {
      const pt = { x: tc.pin.x + dx, y: tc.pin.y + dy };
      const chk = G.checkDestination(res, pt);
      destProbes.push({
        dx, dy,
        inside: chk ? chk.inside : null,
        distanceToEdgeM: chk && chk.distanceToEdgeM != null ? round(chk.distanceToEdgeM, 6) : null,
        distanceM: chk && chk.distanceM != null ? round(chk.distanceM, 6) : null,
      });
    }
  }

  // 5. dataFrontier check
  const proj = G.makeProjection(41.11, -74.06);
  const loadedBBox = { south: 41.09, west: -74.09, north: 41.13, east: -74.03 };
  const frontier = G.dataFrontier(res, proj, loadedBBox, tc.pin);
  const snappedFrontier = frontier
    ? { south: round(frontier.south, 7), west: round(frontier.west, 7), north: round(frontier.north, 7), east: round(frontier.east, 7) }
    : null;

  return {
    name: tc.name,
    buildingCount: tc.buildings.length,
    smallCount,
    smallBitsSha256: sha256(smallBits),
    mode: res.mode,
    calculationStatus: res.calculationStatus,
    eruvPointMode: res.eruvPointMode,
    overlapPolicy: res.overlapPolicy,
    homeBuilding: res.homeBuilding,
    homeClusterKey: res.homeCluster >= 0 ? res.clusters[res.homeCluster].key : null,
    squaring: {
      method: res.squaring.method,
      angleDeg: round(res.squaring.angleDeg, 7),
      rectangularity: round(res.squaring.rectangularity, 7),
      reviewRequired: res.squaring.reviewRequired,
    },
    thresholds: {
      joinM: round(res.thresholds.joinM, 9),
      t2: round(res.thresholds.t2, 9),
      techumM: round(res.thresholds.techumM, 9),
      karpefM: round(res.thresholds.karpefM, 9),
    },
    cityRegions: snapRegions(res.cityRegions),
    karpefRegions: snapRegions(res.karpefRegions),
    techumRegions: snapRegions(res.techumRegions),
    mil12Regions: snapRegions(res.mil12Regions),
    cityOutline: snapRegions(G.unionOutline(res.cityRegions)),
    techumOutline: snapRegions(G.unionOutline(res.techumRegions)),
    clusterCount: clustersCanonical.length,
    clustersSha256: sha256(JSON.stringify(clustersCanonical)),
    qualClusterCount: qualKeys.length,
    qualKeysSha256: sha256(JSON.stringify(qualKeys)),
    warningCount: warningsCanonical.length,
    warnings: warningsCanonical,
    concavityAuditCount: res.concavityAudit.length,
    concavityAudit: res.concavityAudit.map((a) => ({
      reviewKey: a.reviewKey,
      shapeKind: a.shapeKind,
      reviewStatus: a.reviewStatus,
      appliedToBoundary: a.appliedToBoundary,
      chordM: round(a.chordM, 6),
      depthM: round(a.depthM, 6),
      regionCorners: snapRing(a.regionCorners),
    })),
    destProbes,
    frontier: snappedFrontier,
  };
}

const cases = buildTestCases();

if (CAPTURE) {
  const snapshot = {};
  for (const tc of cases) {
    process.stdout.write(`Capturing baseline for ${tc.name}... `);
    snapshot[tc.name] = evaluateCase(tc);
    console.log(`done (${snapshot[tc.name].clusterCount} clusters, mode=${snapshot[tc.name].mode})`);
  }
  fs.mkdirSync(path.dirname(FIXTURE_PATH), { recursive: true });
  fs.writeFileSync(FIXTURE_PATH, JSON.stringify(snapshot, null, 2) + '\n');
  console.log(`\nSaved baseline equivalence fixture to ${FIXTURE_PATH}`);
  process.exit(0);
}

const expected = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8'));
let passed = 0;

for (const tc of cases) {
  const actual = evaluateCase(tc);
  const exp = expected[tc.name];
  assert.ok(exp, `missing baseline fixture for ${tc.name}`);
  assert.deepStrictEqual(actual, exp, `equivalence mismatch on ${tc.name}`);
  passed++;
  console.log(`  ok  ${tc.name} (${actual.buildingCount} bldgs, ${actual.clusterCount} clusters, ${actual.destProbes.length} distance probes exact)`);
}

console.log(`\n${passed} optimization equivalence suites passed (exact match with baseline)`);
