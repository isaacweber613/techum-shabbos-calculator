'use strict';

/**
 * Exact before/after equivalence test for the halachic geometry engine.
 *
 * The baseline is `master`'s `js/geometry.js`: the digests in
 * `tests/fixtures/baseline-digests.json` were captured from that file, not from an older
 * build of this branch. Every halachic output is compared:
 *
 *   - building pre-filter (`belowMinDwellingSize`) bit-exact digest
 *   - mode, calculationStatus, eruvPointMode, overlapPolicy, homeBuilding, homeClusterKey
 *   - squaring (method, angleDeg, rectangularity, reviewRequired) and the four thresholds
 *   - cityRegions, karpefRegions, techumRegions, mil12Regions (every vertex, 1e-7 m)
 *   - unionOutline(techumRegions) and unionOutline(cityRegions)
 *   - clusters (canonical key order: key, houseCount, memberCount, qualifiesAsCity,
 *     qualificationSource, every corner)
 *   - qualificationClusters keys
 *   - warnings (canonical form, including exact gapM / chordM / depthM / placement values)
 *   - concavityAudit (reviewKey, shapeKind, reviewStatus, appliedToBoundary, chord, depth)
 *   - 25 checkDestination probes per workload = 200 exact inside/edge-distance checks
 *   - dataFrontier bbox
 *
 * The 2.6 MB / 155,925-line JSON dump is gone: each workload now stores one SHA-256 per
 * independently diagnosable part plus the human-readable counts, so a regression names the
 * part that moved and the fixture stays reviewable.
 *
 * Usage:
 *   node tests/optimization-equivalence.test.js                    # verify against master's digests
 *   node tests/optimization-equivalence.test.js --compare-master   # live in-memory diff vs master
 *   node tests/optimization-equivalence.test.js --capture          # re-capture digests from master
 *
 * Both `--capture` and `--compare-master` read `master:js/geometry.js` from git, so the
 * baseline is always the current master engine rather than a stale local copy.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const G = require('../js/geometry.js');
const { buildCases, snapshot, digest } = require('./lib/canonical-snapshot.js');

const FIXTURE_PATH = path.join(__dirname, 'fixtures', 'baseline-digests.json');
const REPO_ROOT = path.join(__dirname, '..');
const CAPTURE = process.argv.includes('--capture');
const COMPARE_MASTER = process.argv.includes('--compare-master');

/** Load `master:js/geometry.js` through its UMD wrapper without touching the worktree. */
function loadMasterEngine() {
  const source = execFileSync('git', ['show', 'master:js/geometry.js'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const sandbox = { exports: {} };
  new Function('module', 'exports', source)(sandbox, sandbox.exports);
  return sandbox.exports;
}

function masterCommit() {
  return execFileSync('git', ['rev-parse', 'master'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
}

function diffPath(expected, actual, prefix = '') {
  if (expected === actual) return null;
  if (expected == null || actual == null) return `${prefix}: ${JSON.stringify(expected)} !== ${JSON.stringify(actual)}`;
  if (typeof expected !== 'object' || typeof actual !== 'object') {
    return `${prefix}: ${JSON.stringify(expected)} !== ${JSON.stringify(actual)}`;
  }
  if (Array.isArray(expected) !== Array.isArray(actual)) return `${prefix}: array/object mismatch`;
  if (Array.isArray(expected)) {
    if (expected.length !== actual.length) return `${prefix}.length: ${expected.length} !== ${actual.length}`;
    for (let i = 0; i < expected.length; i++) {
      const found = diffPath(expected[i], actual[i], `${prefix}[${i}]`);
      if (found) return found;
    }
    return null;
  }
  for (const key of Object.keys(expected)) {
    const found = diffPath(expected[key], actual[key], prefix ? `${prefix}.${key}` : key);
    if (found) return found;
  }
  return null;
}

const cases = buildCases();

if (CAPTURE) {
  const master = loadMasterEngine();
  const fixtures = {
    note: 'Captured from master:js/geometry.js by `node tests/optimization-equivalence.test.js --capture`. ' +
      'Each workload stores human-readable counts plus one SHA-256 per halachic output group; a mismatch names the group.',
    masterCommit: masterCommit(),
    workloads: {},
  };
  for (const testCase of cases) {
    process.stdout.write(`Capturing master baseline for ${testCase.name}... `);
    fixtures.workloads[testCase.name] = digest(snapshot(master, testCase));
    const entry = fixtures.workloads[testCase.name];
    console.log(`done (${entry.clusterCount} clusters, mode=${entry.mode}, ${entry.probeCount} probes)`);
  }
  fs.mkdirSync(path.dirname(FIXTURE_PATH), { recursive: true });
  fs.writeFileSync(FIXTURE_PATH, JSON.stringify(fixtures, null, 2) + '\n');
  console.log(`\nSaved compact baseline digests to ${path.relative(REPO_ROOT, FIXTURE_PATH)}`);
  process.exit(0);
}

if (COMPARE_MASTER) {
  const master = loadMasterEngine();
  let compared = 0;
  let probesChecked = 0;
  for (const testCase of cases) {
    process.stdout.write(`Comparing ${testCase.name} against master:js/geometry.js... `);
    const expected = snapshot(master, testCase);
    const actual = snapshot(G, testCase);
    const found = diffPath(expected, actual, testCase.name);
    assert.equal(found, null, `master parity failure: ${found}`);
    for (const probe of actual.probes) {
      assert.ok(probe.edgeDistanceM != null, `probe ${probe.dx},${probe.dy} on ${testCase.name} stored a null edgeDistanceM`);
    }
    compared++;
    probesChecked += actual.probes.length;
    console.log(`identical (${actual.clusters.length} clusters, ${actual.probes.length} probes)`);
  }
  console.log(`\nDIRECT MASTER PARITY: ${compared}/${compared} workloads and ${probesChecked} destination probes are bit-identical to master.`);
  process.exit(0);
}

const expected = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8'));
assert.ok(expected.workloads, 'baseline digest fixture is missing its workloads');
let verified = 0;
let probesVerified = 0;

for (const testCase of cases) {
  const actual = snapshot(G, testCase);
  const actualDigest = digest(actual);
  const baseline = expected.workloads[testCase.name];
  assert.ok(baseline, `missing baseline digest for ${testCase.name}`);

  // Guard the field names: a typo used to store `null` distances and silently pass.
  for (const probe of actual.probes) {
    assert.notEqual(probe.edgeDistanceM, null, `probe ${probe.dx},${probe.dy} on ${testCase.name} stored a null edgeDistanceM`);
    assert.ok(Number.isFinite(probe.edgeDistanceM) && probe.edgeDistanceM > 0, `probe ${probe.dx},${probe.dy} on ${testCase.name} has a non-positive edgeDistanceM`);
    assert.notEqual(probe.inside, null, `probe ${probe.dx},${probe.dy} on ${testCase.name} stored a null inside flag`);
  }

  const mismatch = diffPath(baseline, actualDigest);
  assert.equal(mismatch, null, `master baseline mismatch on ${testCase.name}: ${mismatch}`);

  verified++;
  probesVerified += actual.probes.length;
  console.log(
    `  ok  ${testCase.name} (${actualDigest.buildings} bldgs, ${actualDigest.clusterCount} clusters, ` +
    `${actualDigest.warningCount} warnings, ${actualDigest.probeCount} probes exact)`,
  );
}

console.log(
  `\n${verified} workloads and ${probesVerified} destination-distance probes match master exactly ` +
  `(baseline captured from ${expected.masterCommit ? expected.masterCommit.slice(0, 12) : 'master'}).`,
);
