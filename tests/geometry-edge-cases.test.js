'use strict';

/**
 * Explicit boundary regressions for the three halachic thresholds and the audit buffer.
 *
 * These are the cases a fast squared-distance engine gets wrong at the last ulp:
 *
 *   1. Diagonal footprints whose nearest corners are EXACTLY 70 2/3, 141 1/3 or 2000 amos
 *      apart. `Math.hypot(dx, dy)` and `Math.sqrt(dx*dx + dy*dy)` differ by one ulp in
 *      about 30% of inputs, and at the threshold that flips the join.
 *   2. A horizontal 33.92 m join whose left footprint ends exactly on a flat-grid cell
 *      boundary. With a cell size equal to the threshold the two footprints can land two
 *      cells apart and the sweep never compares them.
 *   3. Two squared city rectangles 5 mm apart. Bounding-box pruning without the existing
 *      1 cm `ringsOverlap` tolerance drops the join and moves the techum.
 *   4. A 100x10 m footprint with a 33.92 m audit buffer, whose contour used to vanish when
 *      the marching-squares point table was reallocated mid-assignment.
 *
 * Expected values in `tests/fixtures/geometry-edge-cases.json` were captured from
 * `master:js/geometry.js` (see the fixture's `masterCommit`), so "parity" here means
 * parity with the pre-optimization engine, bit for bit.
 *
 * Usage:
 *   node tests/geometry-edge-cases.test.js             # verify
 *   node tests/geometry-edge-cases.test.js --capture   # re-capture from master (git)
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const G = require('../js/geometry.js');

const FIXTURE_PATH = path.join(__dirname, 'fixtures', 'geometry-edge-cases.json');
const REPO_ROOT = path.join(__dirname, '..');
const CAPTURE = process.argv.includes('--capture');

function sha256(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return crypto.createHash('sha256').update(text).digest('hex');
}

function square(x, y, size) {
  return [{ x, y }, { x: x + size, y }, { x: x + size, y: y + size }, { x, y: y + size }];
}

// Offsets whose Math.hypot is exactly the threshold in double precision, spread across the
// quadrant. Several of these flip between `Math.hypot` and `Math.sqrt(dx*dx + dy*dy)`.
const DIAGONAL_GROUPS = [
  {
    label: "70 2/3 amos (ibur ha'ir)",
    thresholdM: (70 + 2 / 3) * 0.48,
    offsets: [
      [2.713599997, 33.811281771862504], [6.105599997, 33.36597141814747],
      [9.497599997000002, 32.563200000875], [12.889599997000001, 31.375541619505753],
      [19.673599997, 27.631790806208013], [23.065599997000003, 24.870554814446614],
      [29.849599997000002, 16.11110734925125], [32.223999997, 10.591516614410997],
    ],
  },
  {
    label: '141 1/3 amos (two-city merge)',
    thresholdM: (141 + 1 / 3) * 0.48,
    offsets: [
      [5.427199997, 67.62256354348423], [12.211199997, 66.73194283574597],
      [18.995199997001006, 65.12640000087471], [25.779199997000003, 62.751083237779056],
      [32.563199997001, 59.513894226099126], [39.347199997000004, 55.26358161028005],
      [52.91519999700001, 42.45288222579818], [64.447999997, 21.18303321969469],
    ],
  },
  {
    label: '2000 amos (techum)',
    thresholdM: 2000 * 0.48,
    offsets: [
      [76.799999997001, 956.9230690084029], [172.79999999700198, 944.3199457816382],
      [268.799999997, 921.600000000875], [364.799999997001, 887.9870269334953],
      [460.79999999699993, 842.1777484609557], [556.799999997, 782.031815211722],
      [748.7999999970001, 600.7483333347606], [911.999999997, 299.7599039322504],
    ],
  },
];

const GRID_KS = 64;

function buildFiveMmScene(engine) {
  const pitch = 1.0005;
  const townWidth = 2 * pitch + 1;
  const gapM = 0.005;
  const rect = (x, y, w, h) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
  const town = (ox, oy, id0) => {
    const out = [];
    for (let gx = 0; gx < 3; gx++) for (let gy = 0; gy < 3; gy++) {
      const ring = rect(ox + gx * pitch, oy + gy * pitch, 1, 1);
      out.push({ id: 'c:' + (id0 + gx * 3 + gy), included: true, joinOnly: false, ring, bbox: engine._internals.bboxOfRing(ring) });
    }
    return out;
  };
  return {
    gapM,
    buildings: [...town(0, 0, 0), ...town(townWidth + gapM, 0, 100)],
    settings: {
      amahM: 1e-5, karpef: true, minCityHouses: 6, overlapPolicy: 'join-no-redraw',
      largeHolePolicy: 'include-with-warning', bowPolicy: 'rema-majority',
      squaringAngleDeg: 0, pointRotationDeg: 0, cityQualificationOverrides: {}, concavityReviews: {},
    },
    pin: { x: 1.2, y: 1.2 },
  };
}

const AUDIT_RINGS = {
  '100x10m-with-33.92m-buffer': [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 10 }, { x: 0, y: 10 }],
  '10x10m-with-33.92m-buffer': square(0, 0, 10),
  'L-shape-with-33.92m-buffer': [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 5 }, { x: 12, y: 5 }, { x: 12, y: 12 }, { x: 0, y: 12 }],
};

/** Build the whole fixture from one engine (master for capture, branch for cross-check). */
function captureFixture(engine) {
  const diagonalCornerGaps = DIAGONAL_GROUPS.map((group) => ({
    label: group.label,
    thresholdM: group.thresholdM,
    cases: group.offsets.map(([dx, dy]) => {
      const distance = engine._internals.ringDist(square(0, 0, 10), square(10 + dx, 10 + dy, 10));
      return { dx, dy, ringDistM: distance, joined: distance <= group.thresholdM };
    }),
  }));

  let bitmap = '';
  for (let k = 1; k <= GRID_KS; k++) {
    const endX = k * diagonalCornerGaps[0].thresholdM;
    const buildings = [
      square(Math.max(0, endX - 10), 0, 10),
      square(endX + diagonalCornerGaps[0].thresholdM, 0, 10),
    ].map((ring) => ({ ring, bbox: engine._internals.bboxOfRing(ring), included: true }));
    const labels = engine._internals.clusterBuildings(buildings, diagonalCornerGaps[0].thresholdM);
    bitmap += labels[0] === labels[1] ? '1' : '0';
  }

  const scene = buildFiveMmScene(engine);
  const res = engine.runPipeline(scene.buildings, scene.settings, scene.pin);
  const round6 = (ring) => ring.map((point) => [Number(point.x.toFixed(6)), Number(point.y.toFixed(6))]);

  const auditBuffers = {};
  for (const [name, ring] of Object.entries(AUDIT_RINGS)) {
    const loops = engine.bufferRing(ring, 33.92);
    auditBuffers[name] = {
      ring: ring.map((point) => [point.x, point.y]),
      bufferM: 33.92,
      loopCount: loops.length,
      pointCounts: loops.map((loop) => loop.length),
      sha256: sha256(loops.map((loop) => loop.map((point) => [point.x, point.y]))),
    };
  }

  return {
    note: 'Captured from master:js/geometry.js. Distances are JS doubles printed with shortest round-trip precision; ' +
      'the tests compare them with Object.is, so a one-ulp change fails.',
    masterCommit: execFileSync('git', ['rev-parse', 'master'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim(),
    diagonalCornerGaps,
    horizontalGridCellJoins: {
      note: 'Two 10x10 m squares, the left one ending exactly at k*33.92 and the right one exactly 33.92 m further right. ' +
        'k = 1..64 crosses 64 flat-grid cell boundaries; "1" means one cluster (joined), "0" means two.',
      thresholdM: diagonalCornerGaps[0].thresholdM,
      bitmap,
      reciprocalVsDivisionMismatchKs: Array.from({ length: GRID_KS }, (_, index) => index + 1)
        .filter((k) => {
          const x = k * diagonalCornerGaps[0].thresholdM;
          return Math.floor(x * (1 / diagonalCornerGaps[0].thresholdM)) !== Math.floor(x / diagonalCornerGaps[0].thresholdM);
        }),
    },
    fiveMmCityRectangles: {
      note: 'Two 9-house towns whose squared city rectangles are 5 mm apart (0.005 m). The buildings are 5 mm apart at ' +
        'the closest edges, above the 141 1/3-amah merge for this scaled amah, so only the 1 cm ringsOverlap tolerance joins the rectangles.',
      amahM: scene.settings.amahM,
      overlapPolicy: scene.settings.overlapPolicy,
      gapM: scene.gapM,
      expected: {
        mode: res.mode,
        clusterCount: res.clusters.length,
        qualifiedCount: res.clusters.filter((cluster) => cluster.qualifiesAsCity).length,
        cityRegionCount: res.cityRegions.length,
        techumRegionCount: res.techumRegions.length,
        warningTypes: res.warnings.map((warning) => warning.type).sort(),
        cityRegions: res.cityRegions.map(round6),
        techumRegions: res.techumRegions.map(round6),
      },
    },
    auditBuffers,
  };
}

/** Pretty JSON with short primitive arrays kept on one line so the fixture stays readable. */
function formatFixture(value, indent = 0) {
  const pad = '  '.repeat(indent);
  const padInner = '  '.repeat(indent + 1);
  if (Array.isArray(value)) {
    if (value.every((item) => item === null || typeof item !== 'object')) {
      return '[' + value.map((item) => JSON.stringify(item)).join(', ') + ']';
    }
    return '[\n' + value.map((item) => padInner + formatFixture(item, indent + 1)).join(',\n') + '\n' + pad + ']';
  }
  if (value && typeof value === 'object') {
    return '{\n' + Object.keys(value)
      .map((key) => padInner + JSON.stringify(key) + ': ' + formatFixture(value[key], indent + 1))
      .join(',\n') + '\n' + pad + '}';
  }
  return JSON.stringify(value);
}

if (CAPTURE) {
  const source = execFileSync('git', ['show', 'master:js/geometry.js'], {
    cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  });
  const sandbox = { exports: {} };
  new Function('module', 'exports', source)(sandbox, sandbox.exports);
  const fixture = captureFixture(sandbox.exports);
  fs.writeFileSync(FIXTURE_PATH, formatFixture(fixture) + '\n');
  console.log(`Captured boundary fixtures from master into ${path.relative(REPO_ROOT, FIXTURE_PATH)}`);
  process.exit(0);
}

const FIXTURE = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8'));

// The capture and verification paths must describe the same cases.
assert.deepStrictEqual(captureFixture(G).diagonalCornerGaps.map((group) => group.cases.map((c) => [c.dx, c.dy])),
  FIXTURE.diagonalCornerGaps.map((group) => group.cases.map((c) => [c.dx, c.dy])),
  'fixture diagonal cases do not match this test file');

let passed = 0;
function ok(name, condition, detail) {
  assert.ok(condition, detail ? `${name}: ${detail}` : name);
  passed++;
  console.log(`  ok  ${name}`);
}

// ---------- 1. Diagonal gaps exactly at each threshold ----------
for (const [groupIndex, group] of FIXTURE.diagonalCornerGaps.entries()) {
  for (const testCase of group.cases) {
    const { dx, dy, ringDistM, joined } = testCase;
    const label = `${group.label} diagonal dx=${dx} dy=${dy}`;

    ok(`${label}: offset is exactly ${group.thresholdM} m in double precision`,
      Math.hypot(dx, dy) === group.thresholdM,
      `Math.hypot(dx, dy) = ${Math.hypot(dx, dy)}`);

    const a = square(0, 0, 10);
    const b = square(10 + dx, 10 + dy, 10);
    const distance = G._internals.ringDist(a, b);

    ok(`${label}: ringDist is bit-identical to master (${ringDistM})`,
      Object.is(distance, ringDistM),
      `got ${distance}`);

    ok(`${label}: ${ringDistM} <= ${group.thresholdM} is ${joined}`,
      (distance <= group.thresholdM) === joined,
      `got ${distance <= group.thresholdM}`);

    // The ibur (70 2/3) predicate is clusterBuildings itself, not just ringDist.
    if (groupIndex === 0) {
      const buildings = [a, b].map((ring) => ({ ring, bbox: G._internals.bboxOfRing(ring), included: true }));
      const labels = G._internals.clusterBuildings(buildings, group.thresholdM);
      const oneCluster = labels[0] === labels[1];
      ok(`${label}: clusterBuildings ${oneCluster ? 'joins' : 'keeps separate'} exactly like master`,
        oneCluster === joined, `labels ${labels.join(',')}`);
    }
  }
}

// ---------- 2. Horizontal 33.92 m joins across flat-grid cell boundaries ----------
{
  const group = FIXTURE.horizontalGridCellJoins;
  let bitmap = '';
  for (let k = 1; k <= group.bitmap.length; k++) {
    const endX = k * group.thresholdM;
    const buildings = [square(Math.max(0, endX - 10), 0, 10), square(endX + group.thresholdM, 0, 10)].map((ring) => ({
      ring, bbox: G._internals.bboxOfRing(ring), included: true,
    }));
    const labels = G._internals.clusterBuildings(buildings, group.thresholdM);
    bitmap += labels[0] === labels[1] ? '1' : '0';
  }
  ok(`horizontal 33.92 m joins across ${group.bitmap.length} grid-cell boundaries match master`,
    bitmap === group.bitmap, `expected ${group.bitmap} got ${bitmap}`);

  // Spell out the cell-boundary multiples where `Math.floor(x * (1 / cellSize))` disagreed
  // with the true cell index. The old grid could put these pairs two cells apart.
  for (const k of group.reciprocalVsDivisionMismatchKs) {
    const endX = k * group.thresholdM;
    const oldCell = Math.floor(endX * (1 / group.thresholdM));
    const trueCell = Math.floor(endX / group.thresholdM);
    ok(`k=${k} at x=${endX} really does straddle a cell boundary`,
      oldCell !== trueCell, `reciprocal cell ${oldCell}, true cell ${trueCell}`);
  }
}

// ---------- 3. Two city rectangles 5 mm apart ----------
{
  const expected = FIXTURE.fiveMmCityRectangles;
  const scene = buildFiveMmScene(G);
  const res = G.runPipeline(scene.buildings, scene.settings, scene.pin);
  const round6 = (ring) => ring.map((point) => [Number(point.x.toFixed(6)), Number(point.y.toFixed(6))]);
  const actual = {
    mode: res.mode,
    clusterCount: res.clusters.length,
    qualifiedCount: res.clusters.filter((cluster) => cluster.qualifiesAsCity).length,
    cityRegionCount: res.cityRegions.length,
    techumRegionCount: res.techumRegions.length,
    warningTypes: res.warnings.map((warning) => warning.type).sort(),
    cityRegions: res.cityRegions.map(round6),
    techumRegions: res.techumRegions.map(round6),
  };
  assert.deepStrictEqual(actual, expected.expected, '5 mm city-rectangle overlap must match master');
  passed++;
  console.log(`  ok  5 mm city rectangles (${expected.gapM} m): both cities join exactly like master ` +
    `(${actual.cityRegionCount} city regions, ${actual.techumRegionCount} techum regions)`);

  ok('ringsOverlap treats rectangles 5 mm apart as touching (1 cm tolerance)',
    G._internals.ringsOverlap(square(0, 0, 10), square(10.005, 0, 10)));
  ok('ringsOverlap still rejects rectangles 2 cm apart',
    !G._internals.ringsOverlap(square(0, 0, 10), square(10.02, 0, 10)));
}

// ---------- 4. Audit buffer contours ----------
for (const [name, expected] of Object.entries(FIXTURE.auditBuffers)) {
  const ring = expected.ring.map(([x, y]) => ({ x, y }));
  const loops = G.bufferRing(ring, expected.bufferM);
  ok(`${name}: ${expected.loopCount} loop(s) with ${expected.pointCounts.join('/')} points (master contour)`,
    loops.length === expected.loopCount &&
    loops.every((loop, index) => loop.length === expected.pointCounts[index]),
    `got ${loops.length} loop(s) with ${loops.map((loop) => loop.length).join('/')} points`);
  ok(`${name}: every contour vertex is bit-identical to master`,
    sha256(loops.map((loop) => loop.map((point) => [point.x, point.y]))) === expected.sha256);
}

console.log(`\n${passed} boundary parity checks passed (70 2/3, 141 1/3, 2000 amos, grid cells, 5 mm overlap, audit buffers)`);
