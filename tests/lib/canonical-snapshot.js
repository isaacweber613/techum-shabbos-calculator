'use strict';

/**
 * Canonical, digest-friendly snapshot of everything the halachic geometry engine
 * returns. Shared by `tests/optimization-equivalence.test.js` (verification) and its
 * `--capture` mode (baseline capture from `master`), so the two can never drift.
 *
 * The snapshot deliberately keeps exact coordinates (rounded only to the 1e-7 m the
 * engine itself reports) and hashes the large arrays, so a mismatch names the exact
 * part that changed without checking a multi-megabyte JSON file into the repo.
 */

const crypto = require('node:crypto');
const W = require('../../bench/workloads.js');

const PROBE_OFFSETS = [-2500, -1200, 0, 1200, 2500];

function round(value, digits = 9) {
  if (value == null || !Number.isFinite(value)) return value;
  const factor = 10 ** digits;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function snapRing(ring) {
  return (ring || []).map((point) => [round(point.x, 7), round(point.y, 7)]);
}

function snapRegions(regions) {
  return (regions || []).map(snapRing);
}

function sha256(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return crypto.createHash('sha256').update(text).digest('hex');
}

function canonicalWarning(warning) {
  const out = { type: warning.type, text: warning.text };
  if (warning.round != null) out.round = warning.round;
  if (warning.shapeKind != null) out.shapeKind = warning.shapeKind;
  if (warning.reviewKey != null) out.reviewKey = warning.reviewKey;
  if (warning.reviewStatus != null) out.reviewStatus = warning.reviewStatus;
  if (warning.appliedToBoundary != null) out.appliedToBoundary = !!warning.appliedToBoundary;
  if (warning.mouthM != null) out.mouthM = round(warning.mouthM, 6);
  if (warning.depthM != null) out.depthM = round(warning.depthM, 6);
  if (warning.chordM != null) out.chordM = round(warning.chordM, 6);
  if (warning.gapM != null) out.gapM = round(warning.gapM, 6);
  if (warning.middleComponentKeys) out.middleComponentKeys = [...warning.middleComponentKeys].sort();
  if (warning.outerComponentKeys) out.outerComponentKeys = warning.outerComponentKeys.map((keys) => [...keys].sort());
  if (warning.axis) out.axis = [round(warning.axis.x, 8), round(warning.axis.y, 8)];
  if (warning.actualMiddleGapsM) {
    out.actualMiddleGapsM = {
      toFirstOuter: round(warning.actualMiddleGapsM.toFirstOuter, 6),
      toSecondOuter: round(warning.actualMiddleGapsM.toSecondOuter, 6),
    };
  }
  if (warning.projectedPlacementM) {
    out.projectedPlacementM = {
      outerGap: round(warning.projectedPlacementM.outerGap, 6),
      middleWidth: round(warning.projectedPlacementM.middleWidth, 6),
      leftGap: round(warning.projectedPlacementM.leftGap, 6),
      rightGap: round(warning.projectedPlacementM.rightGap, 6),
      outerDistance: round(warning.projectedPlacementM.outerDistance, 6),
    };
  }
  return out;
}

/** Workloads + reviewer-angle and join-no-redraw variants. */
function buildCases() {
  const base = W.getAllWorkloads();
  const bow = W.buildLargeBowTown();
  const rotatedBow = {
    name: 'large-bow-rotated-17deg',
    buildings: bow.buildings,
    settings: { ...bow.settings, squaringAngleDeg: 17 },
    pin: bow.pin,
  };
  const suburban = W.buildSuburbanJoinRedraw();
  const noRedraw = {
    name: 'suburban-join-no-redraw-12k',
    buildings: suburban.buildings,
    settings: { ...suburban.settings, overlapPolicy: 'join-no-redraw' },
    pin: suburban.pin,
  };
  return [...base, rotatedBow, noRedraw];
}

/**
 * Run one workload through `engine` and return a canonical snapshot object.
 * `engine` is the module exported by `js/geometry.js` (branch or master).
 */
function snapshot(engine, testCase) {
  const { buildings, settings, pin } = testCase;

  const smallBits = buildings
    .map((building) => (engine.belowMinDwellingSize(building.ring, settings.amahM) ? '1' : '0'))
    .join('');

  const res = engine.runPipeline(buildings, settings, pin);

  const clusters = res.clusters
    .map((cluster) => ({
      key: cluster.key,
      houseCount: cluster.houseCount,
      memberCount: cluster.members.length,
      qualifiesAsCity: cluster.qualifiesAsCity,
      qualificationSource: cluster.qualificationSource,
      corners: snapRing(cluster.corners),
    }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  const warnings = res.warnings
    .map(canonicalWarning)
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

  const audit = res.concavityAudit.map((entry) => ({
    reviewKey: entry.reviewKey,
    shapeKind: entry.shapeKind,
    reviewStatus: entry.reviewStatus,
    appliedToBoundary: entry.appliedToBoundary,
    chordM: round(entry.chordM, 6),
    depthM: round(entry.depthM, 6),
    regionCorners: snapRing(entry.regionCorners),
  }));

  // Destination probes: the exact inside/outside and edge distance at 25 points around
  // the pin. `edgeDistanceM` is the engine's field name — a wrong name silently stores
  // and compares `null`, which is exactly the bug this assertion guards.
  const probes = [];
  for (const dx of PROBE_OFFSETS) {
    for (const dy of PROBE_OFFSETS) {
      const check = engine.checkDestination(res, { x: pin.x + dx, y: pin.y + dy });
      probes.push({
        dx,
        dy,
        inside: check ? check.inside : null,
        inCity: check ? check.inCity : null,
        inKarpef: check ? check.inKarpef : null,
        edgeDistanceM: check && check.edgeDistanceM != null ? round(check.edgeDistanceM, 6) : null,
      });
    }
  }

  const projection = engine.makeProjection(41.11, -74.06);
  const loadedBBox = { south: 41.09, west: -74.09, north: 41.13, east: -74.03 };
  const frontier = engine.dataFrontier(res, projection, loadedBBox, pin);

  return {
    name: testCase.name,
    buildingCount: buildings.length,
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
    cityOutline: snapRegions(engine.unionOutline(res.cityRegions)),
    techumOutline: snapRegions(engine.unionOutline(res.techumRegions)),
    clusters,
    qualificationKeys: res.qualificationClusters.map((cluster) => cluster.key).sort(),
    warnings,
    concavityAudit: audit,
    probes,
    frontier: frontier
      ? { south: round(frontier.south, 7), west: round(frontier.west, 7), north: round(frontier.north, 7), east: round(frontier.east, 7) }
      : null,
  };
}

/** Compact per-workload record: counts + one digest per independently diagnosable part. */
function digest(snapshotObject) {
  return {
    buildings: snapshotObject.buildingCount,
    mode: snapshotObject.mode,
    calculationStatus: snapshotObject.calculationStatus,
    overlapPolicy: snapshotObject.overlapPolicy,
    clusterCount: snapshotObject.clusters.length,
    qualifiedCount: snapshotObject.qualificationKeys.length,
    warningCount: snapshotObject.warnings.length,
    auditCount: snapshotObject.concavityAudit.length,
    probeCount: snapshotObject.probes.length,
    probeEdgeDistanceMinM: round(Math.min(...snapshotObject.probes.map((probe) => probe.edgeDistanceM)), 6),
    probeEdgeDistanceMaxM: round(Math.max(...snapshotObject.probes.map((probe) => probe.edgeDistanceM)), 6),
    sha256: {
      smallBits: snapshotObject.smallBitsSha256,
      squaring: sha256(snapshotObject.squaring),
      thresholds: sha256(snapshotObject.thresholds),
      cityRegions: sha256(snapshotObject.cityRegions),
      karpefRegions: sha256(snapshotObject.karpefRegions),
      techumRegions: sha256(snapshotObject.techumRegions),
      mil12Regions: sha256(snapshotObject.mil12Regions),
      outlines: sha256({ city: snapshotObject.cityOutline, techum: snapshotObject.techumOutline }),
      clusters: sha256(snapshotObject.clusters),
      qualificationKeys: sha256(snapshotObject.qualificationKeys),
      warnings: sha256(snapshotObject.warnings),
      concavityAudit: sha256(snapshotObject.concavityAudit),
      probes: sha256(snapshotObject.probes),
      frontier: sha256(snapshotObject.frontier),
    },
  };
}

module.exports = { buildCases, snapshot, digest, sha256, round, snapRing, snapRegions };
