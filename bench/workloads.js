'use strict';

/**
 * Deterministic synthetic workloads modeled after real Overture Maps building distributions
 * seen in Techum Shabbos Calculator (Woodbourne, Monsey, Lakewood, Brooklyn, Rockland County).
 *
 * Used by both `bench/run-bench.js` (performance measurement) and
 * `tests/optimization-equivalence.test.js` (exact before/after output verification).
 */

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function bboxOf(ring) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

function makeRectOrL(id, cx, cy, w, h, angle, verts = 4) {
  const c = Math.cos(angle), s = Math.sin(angle);
  const hw = w / 2, hh = h / 2;
  const pts = verts === 4
    ? [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]]
    : [[-hw, -hh], [hw, -hh], [hw, 0], [0, 0], [0, hh], [-hw, hh]];
  const ring = pts.map(([lx, ly]) => ({
    x: cx + lx * c - ly * s,
    y: cy + lx * s + ly * c,
  }));
  return { id: 'ovt:' + id, included: true, joinOnly: false, ring, bbox: bboxOf(ring) };
}

function makeStarPoly(id, cx, cy, w, h, angle, verts = 8) {
  const c = Math.cos(angle), s = Math.sin(angle);
  const hw = w / 2, hh = h / 2;
  const ring = [];
  for (let k = 0; k < verts; k++) {
    const a = (k / verts) * Math.PI * 2;
    const r = k % 2 === 0 ? 1 : 0.85;
    const lx = Math.cos(a) * hw * r, ly = Math.sin(a) * hh * r;
    ring.push({ x: cx + lx * c - ly * s, y: cy + lx * s + ly * c });
  }
  return { id: 'ovt:' + id, included: true, joinOnly: false, ring, bbox: bboxOf(ring) };
}

const DEFAULT_SETTINGS = {
  amahM: 0.48,
  karpef: true,
  minCityHouses: 6,
  overlapPolicy: 'no-join',
  largeHolePolicy: 'include-with-warning',
  bowPolicy: 'rema-majority',
  squaringAngleDeg: 0,
  pointRotationDeg: 0,
  cityQualificationOverrides: {},
  concavityReviews: {},
};

// 1. Brooklyn-scale dense urban grid: 40,000 buildings (maxBuildings cap), 13m spacing, 6-8 verts
function buildDenseUrban40k(seed = 7) {
  const rand = mulberry32(seed);
  const buildings = [];
  for (let i = 0; i < 40000; i++) {
    const gx = i % 200, gy = Math.floor(i / 200);
    const cx = gx * 13 + (rand() - 0.5) * 2;
    const cy = gy * 13 + (rand() - 0.5) * 2;
    buildings.push(makeStarPoly(i, cx, cy, 9, 8, (rand() - 0.5) * 0.2, rand() < 0.5 ? 8 : 6));
  }
  return {
    name: 'dense-urban-40k',
    label: 'Dense urban core (40k bldgs, 6-8v, 13m spacing)',
    buildings,
    settings: { ...DEFAULT_SETTINGS },
    pin: { x: 1300, y: 1300 },
  };
}

// 2. Monsey/Lakewood-style mixed metro: 40,000 buildings = dense core with bay + 30 satellite towns + scattered rural
function buildMixedMetro40k(seed = 42) {
  const rand = mulberry32(seed);
  const buildings = [];
  let id = 0;
  const totalHouses = 40000;
  const coreCount = Math.floor(totalHouses * 0.55);
  const side = Math.ceil(Math.sqrt(coreCount * 1.25));
  for (let gx = 0; gx < side && buildings.length < coreCount; gx++) {
    for (let gy = 0; gy < side && buildings.length < coreCount; gy++) {
      if (gx > side * 0.55 && gy > side * 0.55 && rand() < 0.92) continue;
      const cx = (gx - side / 2) * 20 + (rand() - 0.5) * 4;
      const cy = (gy - side / 2) * 20 + (rand() - 0.5) * 4;
      buildings.push(makeRectOrL(id++, cx, cy, 8 + rand() * 8, 7 + rand() * 7, (rand() - 0.5) * 0.4, rand() < 0.35 ? 6 : 4));
    }
  }
  const satCount = 30;
  const perSat = Math.floor((totalHouses - buildings.length) * 0.85 / satCount);
  const coreHalf = (side * 20) / 2;
  for (let s = 0; s < satCount; s++) {
    const theta = (s / satCount) * Math.PI * 2;
    const dist = coreHalf + 200 + (s % 4) * 520;
    const bx = Math.cos(theta) * dist, by = Math.sin(theta) * dist;
    const sSide = Math.ceil(Math.sqrt(perSat));
    for (let k = 0; k < perSat; k++) {
      const cx = bx + (k % sSide - sSide / 2) * 22 + (rand() - 0.5) * 3;
      const cy = by + (Math.floor(k / sSide) - sSide / 2) * 22 + (rand() - 0.5) * 3;
      buildings.push(makeRectOrL(id++, cx, cy, 9 + rand() * 5, 8 + rand() * 5, rand() * Math.PI, rand() < 0.3 ? 6 : 4));
    }
  }
  while (buildings.length < totalHouses) {
    const cx = (rand() - 0.5) * (coreHalf * 2 + 4500);
    const cy = (rand() - 0.5) * (coreHalf * 2 + 4500);
    buildings.push(makeRectOrL(id++, cx, cy, 8 + rand() * 6, 8 + rand() * 6, rand() * Math.PI, 4));
  }
  return {
    name: 'mixed-metro-40k',
    label: 'Mixed metro + 30 satellites (40k bldgs)',
    buildings,
    settings: { ...DEFAULT_SETTINGS },
    pin: { x: 0, y: 0 },
  };
}

// 3. Multi-town concave corridor (Rockland/Catskills): 2 large hollow C-cities + 150 towns (~16.6k bldgs)
// Exercises ibur, 141-merge, heavy three-villages, concavityWarnings, and pocketMask
function buildConcaveMultiTown(seed = 19) {
  const buildings = [];
  let rid = 0;
  for (let c = 0; c < 2; c++) {
    const ox = c * 2200;
    for (let gx = 0; gx < 100; gx++) {
      for (let gy = 0; gy < 100; gy++) {
        if (gx > 25 && gx < 80 && gy > 20 && gy < 80) continue;
        buildings.push(makeStarPoly(rid++, ox + gx * 20, gy * 20, 10, 8, 0.1, 6));
      }
    }
  }
  for (let t = 0; t < 150; t++) {
    const tx = (t % 15) * 380 - 600, ty = Math.floor(t / 15) * 380 - 600;
    for (let k = 0; k < 20; k++) {
      buildings.push(makeStarPoly(rid++, tx + (k % 5) * 16, ty + Math.floor(k / 5) * 16, 9, 8, 0.2, 6));
    }
  }
  return {
    name: 'concave-multitown-17k',
    label: 'Concave C-cities + 150 towns (16.6k bldgs, heavy 3-villages)',
    buildings,
    settings: { ...DEFAULT_SETTINGS },
    pin: { x: 100, y: 100 },
  };
}

// 4. Diagonal river-separated twin metros (overlapping bboxes, actual gap 980m > 960m techum)
// Exercises worst-case withinTechum / clusterGapExact
function buildDiagonalRiverCorridor(seed = 99) {
  const buildings = [];
  let id = 0;
  // Two diagonal cities (~6,000 houses each = ~12,200 total) separated by 980m perpendicular gap
  for (let s = 0; s < 3600; s += 18) {
    for (let w = -270; w <= 270; w += 18) {
      const x = s * 0.7071 - w * 0.7071;
      const y = s * 0.7071 + w * 0.7071;
      buildings.push(makeStarPoly(id++, x, y, 9, 8, 0.785, 8));
    }
  }
  for (let s = 0; s < 3600; s += 18) {
    for (let w = -270; w <= 270; w += 18) {
      const x = s * 0.7071 - (w + 1530) * 0.7071;
      const y = s * 0.7071 + (w + 1530) * 0.7071;
      buildings.push(makeStarPoly(id++, x, y, 9, 8, 0.785, 8));
    }
  }
  // 3rd nearby town so threeVillages runs
  for (let gx = 0; gx < 10; gx++) {
    for (let gy = 0; gy < 10; gy++) {
      buildings.push(makeStarPoly(id++, 2800 + gx * 18, 2800 + gy * 18, 9, 8, 0, 8));
    }
  }
  return {
    name: 'diagonal-river-12k',
    label: 'Twin diagonal cities across 980m river (12.5k bldgs)',
    buildings,
    settings: { ...DEFAULT_SETTINGS },
    pin: { x: 200, y: 200 },
  };
}

// 5. Suburban 100-town join-redraw (~12k bldgs, Chazon Ish / expansive overlap redraw + three-villages)
function buildSuburbanJoinRedraw(seed = 123) {
  const rand = mulberry32(seed);
  const buildings = [];
  let id = 0;
  for (let town = 0; town < 100; town++) {
    const tx = (town % 10 - 4.5) * 520 + (rand() - 0.5) * 140;
    const ty = (Math.floor(town / 10) - 4.5) * 520 + (rand() - 0.5) * 140;
    const count = 80 + Math.floor(rand() * 80);
    const s = Math.ceil(Math.sqrt(count));
    for (let k = 0; k < count; k++) {
      const cx = tx + (k % s - s / 2) * 19 + (rand() - 0.5) * 4;
      const cy = ty + (Math.floor(k / s) - s / 2) * 19 + (rand() - 0.5) * 4;
      buildings.push(makeRectOrL(id++, cx, cy, 9 + rand() * 5, 8 + rand() * 5, rand() * 0.5, rand() < 0.3 ? 6 : 4));
    }
  }
  return {
    name: 'suburban-join-redraw-12k',
    label: 'Suburban 100-town Chazon Ish join-redraw (12k bldgs)',
    buildings,
    settings: { ...DEFAULT_SETTINGS, amahM: 0.576, overlapPolicy: 'join-redraw' },
    pin: { x: 100, y: 100 },
  };
}

// 6. Medium town with large 4000-amah bow pocket & rotated reviewer angle (exercises pocketMask + rotation)
function buildLargeBowTown(seed = 55) {
  const rand = mulberry32(seed);
  const buildings = [];
  let id = 0;
  // U-shaped town: left arm (x in [0, 300], y in [0, 2600]), bottom bar (x in [0, 2600], y in [0, 300]),
  // right arm (x in [2300, 2600], y in [0, 2600]) -> leaves a >=2000m (4166 amos) bow mouth!
  const addStrip = (x0, x1, y0, y1) => {
    for (let x = x0; x <= x1; x += 22) {
      for (let y = y0; y <= y1; y += 22) {
        buildings.push(makeRectOrL(id++, x + (rand() - 0.5) * 3, y + (rand() - 0.5) * 3, 10, 8, (rand() - 0.5) * 0.3, rand() < 0.4 ? 6 : 4));
      }
    }
  };
  addStrip(0, 280, 0, 2600);
  addStrip(300, 2280, 0, 280);
  addStrip(2300, 2580, 0, 2600);
  // Add some narrow sheds (< 4 amos = 1.92m wide) to exercise belowMinDwellingSize mixed true/false
  for (let k = 0; k < 200; k++) {
    buildings.push(makeRectOrL(id++, 150 + k * 5, 150, 1.5, 6.0, 0.7, 4));
  }
  return {
    name: 'large-bow-town-5k',
    label: 'U-shaped >=4000-amah bow town + sheds (5.3k bldgs)',
    buildings,
    settings: { ...DEFAULT_SETTINGS },
    pin: { x: 150, y: 150 },
  };
}

function getAllWorkloads() {
  return [
    buildDenseUrban40k(),
    buildMixedMetro40k(),
    buildConcaveMultiTown(),
    buildDiagonalRiverCorridor(),
    buildSuburbanJoinRedraw(),
    buildLargeBowTown(),
  ];
}

module.exports = {
  DEFAULT_SETTINGS,
  buildDenseUrban40k,
  buildMixedMetro40k,
  buildConcaveMultiTown,
  buildDiagonalRiverCorridor,
  buildSuburbanJoinRedraw,
  buildLargeBowTown,
  getAllWorkloads,
};
