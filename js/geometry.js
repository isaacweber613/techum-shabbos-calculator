/*
 * Techum geometry engine — dependency-free, halachically load-bearing code.
 * Works entirely in a local projected plane (meters, +x = east, +y = true north).
 * Rules implemented per TECHUM-SPEC.md Part 1; every rule cites its source there.
 *
 * UMD-lite: usable as a classic <script> (window.TechumGeo) and via require() in node tests.
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.TechumGeo = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------- Halachic constants (in amos; scaled by settings.amahM) ----------
  const AMOS = {
    JOIN: 70 + 2 / 3,        // ibur ha'ir gap — SA OC 398:5-7
    JOIN2: 141 + 1 / 3,      // two-cities merge (2 x 70 2/3) — SA OC 398:5
    KARPEF: 70 + 2 / 3,      // Rema's single-city karpef — MB 398:36
    TECHUM: 2000,            // SA OC 397:1
    BOW: 4000,               // bow-endpoint limit — SA OC 398:3
    MIL12: 24000,            // 12 mil d'oraisa view — Rambam
    PERSON: 4,               // 4 amos of a person in a field
  };

  // ---------- Local projection (lat/lon <-> local meters, true-north aligned) ----------
  // Per-point longitude scaling (sinusoidal-style) keeps short distances accurate
  // everywhere; residual meridian-convergence skew over a metro-sized area is < ~10 m
  // and only affects the bounding box (a kula) — documented in spec Part 4.
  function makeProjection(lat0, lon0) {
    const rad = Math.PI / 180;
    const mPerDegLat =
      111132.92 - 559.82 * Math.cos(2 * lat0 * rad) + 1.175 * Math.cos(4 * lat0 * rad);
    const mPerDegLon = (lat) =>
      111412.84 * Math.cos(lat * rad) - 93.5 * Math.cos(3 * lat * rad);
    // Shortest longitude difference, so a pin near ±180° does not project its
    // neighbours across the antimeridian onto the far side of the planet. In-range
    // differences are returned unchanged (bit-identical to the unwrapped value).
    const wrapLon = (d) => {
      while (d >= 180) d -= 360;
      while (d < -180) d += 360;
      return d;
    };
    return {
      lat0, lon0, mPerDegLat,
      toXY(lat, lon) {
        return { x: wrapLon(lon - lon0) * mPerDegLon(lat), y: (lat - lat0) * mPerDegLat };
      },
      toLatLon(x, y) {
        const lat = lat0 + y / mPerDegLat;
        return { lat, lon: lon0 + x / mPerDegLon(lat) };
      },
    };
  }

  // ---------- Basic geometry ----------
  function bboxOfRing(ring) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of ring) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    return { minX, minY, maxX, maxY };
  }
  function bboxUnion(a, b) {
    return {
      minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY),
      maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY),
    };
  }
  function bboxGap(a, b) {
    const dx = Math.max(a.minX - b.maxX, b.minX - a.maxX, 0);
    const dy = Math.max(a.minY - b.maxY, b.minY - a.maxY, 0);
    return Math.hypot(dx, dy);
  }
  function expandRect(r, d) {
    return { minX: r.minX - d, minY: r.minY - d, maxX: r.maxX + d, maxY: r.maxY + d };
  }

  // Halachic boundary comparisons are exact by nature (70 2/3, 141 1/3, 2000 amos), so the
  // final Euclidean distance MUST reproduce the original engine bit for bit: `Math.hypot`
  // per point-to-segment projection, same short-circuit order. `Math.hypot(dx, dy)` and
  // `Math.sqrt(dx*dx + dy*dy)` differ by one ulp in ~30% of cases, and at a threshold that
  // flips thousands of exact-diagonal joins. Squared distances are therefore ONLY used as
  // a fast accept/reject prefilter with a margin; see `ringDistLeq`.
  function pointSegDistSq(px, py, ax, ay, bx, by) {
    const abx = bx - ax, aby = by - ay;
    const len2 = abx * abx + aby * aby;
    let t = len2 === 0 ? 0 : ((px - ax) * abx + (py - ay) * aby) / len2;
    if (t < 0) t = 0; else if (t > 1) t = 1;
    const dx = px - (ax + t * abx), dy = py - (ay + t * aby);
    return dx * dx + dy * dy;
  }
  function pointSegDist(p, a, b) {
    const abx = b.x - a.x, aby = b.y - a.y;
    const len2 = abx * abx + aby * aby;
    let t = len2 === 0 ? 0 : ((p.x - a.x) * abx + (p.y - a.y) * aby) / len2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p.x - (a.x + t * abx), p.y - (a.y + t * aby));
  }
  function segsIntersectXY(ax, ay, bx, by, cx, cy, dx, dy) {
    const c1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const c2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
    const o1 = c1 > 0 ? 1 : c1 < 0 ? -1 : 0;
    const o2 = c2 > 0 ? 1 : c2 < 0 ? -1 : 0;
    if (o1 === o2) return false;
    const c3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
    const c4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
    const o3 = c3 > 0 ? 1 : c3 < 0 ? -1 : 0;
    const o4 = c4 > 0 ? 1 : c4 < 0 ? -1 : 0;
    return o3 !== o4; // collinear touching handled by distance ~ 0 anyway
  }
  function segsIntersect(a, b, c, d) {
    return segsIntersectXY(a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y);
  }
  function segSegDistSq(ax, ay, bx, by, cx, cy, dx, dy) {
    if (segsIntersectXY(ax, ay, bx, by, cx, cy, dx, dy)) return 0;
    let best = pointSegDistSq(ax, ay, cx, cy, dx, dy);
    let d2 = pointSegDistSq(bx, by, cx, cy, dx, dy); if (d2 < best) best = d2;
    d2 = pointSegDistSq(cx, cy, ax, ay, bx, by); if (d2 < best) best = d2;
    d2 = pointSegDistSq(dx, dy, ax, ay, bx, by); if (d2 < best) best = d2;
    return best;
  }
  function segSegDist(a, b, c, d) {
    if (segsIntersect(a, b, c, d)) return 0;
    return Math.min(
      pointSegDist(a, c, d), pointSegDist(b, c, d),
      pointSegDist(c, a, b), pointSegDist(d, a, b)
    );
  }
  function pointInRingXY(px, py, ring) {
    let inside = false;
    const n = ring.length;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const a = ring[i], b = ring[j];
      if ((a.y > py) !== (b.y > py) &&
          px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x) {
        inside = !inside;
      }
    }
    return inside;
  }
  function pointInRing(p, ring) {
    return pointInRingXY(p.x, p.y, ring);
  }
  function pointInOrOnRing(p, ring) {
    return pointInRingXY(p.x, p.y, ring) || ringDistToPoint(p, ring) < 0.01;
  }
  function bboxesOverlap(a, b) {
    return a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY;
  }
  // Bounding-box prune for `ringsOverlap`. Two rings whose vertices sit within the
  // 0.01 m `pointInOrOnRing` tolerance still count as touching even when their bboxes
  // are apart, so the prune must be padded by that same tolerance.
  function bboxesOverlapWithin(a, b, tolerance) {
    return a.minX - tolerance <= b.maxX && b.minX - tolerance <= a.maxX &&
      a.minY - tolerance <= b.maxY && b.minY - tolerance <= a.maxY;
  }
  function ringsOverlap(r1, r2) {
    if (pointInOrOnRing(r1[0], r2) || pointInOrOnRing(r2[0], r1)) return true;
    const n1 = r1.length, n2 = r2.length;
    for (let i = 0; i < n1; i++) {
      const a = r1[i], b = r1[i + 1 === n1 ? 0 : i + 1];
      for (let j = 0; j < n2; j++) {
        const c = r2[j], d = r2[j + 1 === n2 ? 0 : j + 1];
        if (segsIntersectXY(a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y)) return true;
      }
    }
    return false;
  }
  function ringDistSq(r1, r2, checkContainment, earlyExitSq) {
    if (checkContainment && (pointInRingXY(r1[0].x, r1[0].y, r2) || pointInRingXY(r2[0].x, r2[0].y, r1))) return 0;
    const n1 = r1.length, n2 = r2.length;
    let best = Infinity;
    for (let i = 0; i < n1; i++) {
      const a = r1[i], b = r1[i + 1 === n1 ? 0 : i + 1];
      const ax = a.x, ay = a.y, bx = b.x, by = b.y;
      const e1MinX = ax < bx ? ax : bx, e1MaxX = ax > bx ? ax : bx;
      const e1MinY = ay < by ? ay : by, e1MaxY = ay > by ? ay : by;
      for (let j = 0; j < n2; j++) {
        const c = r2[j], d = r2[j + 1 === n2 ? 0 : j + 1];
        const cx = c.x, cy = c.y, dx = d.x, dy = d.y;
        const e2MinX = cx < dx ? cx : dx, e2MaxX = cx > dx ? cx : dx;
        let gx = e1MinX - e2MaxX;
        if (gx < 0) { const g2 = e2MinX - e1MaxX; gx = g2 > 0 ? g2 : 0; }
        const gx2 = gx * gx;
        if (gx2 >= best) continue;
        const e2MinY = cy < dy ? cy : dy, e2MaxY = cy > dy ? cy : dy;
        let gy = e1MinY - e2MaxY;
        if (gy < 0) { const g2 = e2MinY - e1MaxY; gy = g2 > 0 ? g2 : 0; }
        if (gx2 + gy * gy >= best) continue;
        const dd = segSegDistSq(ax, ay, bx, by, cx, cy, dx, dy);
        if (dd < best) {
          best = dd;
          if (best <= earlyExitSq) return best;
        }
      }
    }
    return best;
  }
  // Minimum edge-to-edge distance between two polygon rings (0 if touching/overlapping).
  // Kept identical to the original engine: `Math.hypot`, same order, same early exit.
  function ringDist(r1, r2) {
    if (pointInRing(r1[0], r2) || pointInRing(r2[0], r1)) return 0;
    let best = Infinity;
    for (let i = 0; i < r1.length; i++) {
      const a = r1[i], b = r1[(i + 1) % r1.length];
      for (let j = 0; j < r2.length; j++) {
        const c = r2[j], d = r2[(j + 1) % r2.length];
        const dd = segSegDist(a, b, c, d);
        if (dd < best) best = dd;
        if (best === 0) return 0;
      }
    }
    return best;
  }
  // Exact predicate `ringDist(r1, r2) <= threshold`. The squared-distance scan only
  // decides when the answer is clear by at least 1e-9 m; anything near the boundary
  // re-runs the original `ringDist` so FP rounding can never flip a join.
  function ringDistLeq(r1, r2, b1, b2, threshold, threshMinusSq, threshPlusSq) {
    const p0 = r1[0], q0 = r2[0];
    const vx = p0.x - q0.x, vy = p0.y - q0.y;
    if (vx * vx + vy * vy <= threshMinusSq) return true;
    const overlap = b1.minX <= b2.maxX && b2.minX <= b1.maxX && b1.minY <= b2.maxY && b2.minY <= b1.maxY;
    const d2 = ringDistSq(r1, r2, overlap, threshMinusSq);
    if (d2 <= threshMinusSq) return true;
    if (d2 > threshPlusSq) return false;
    return ringDist(r1, r2) <= threshold;
  }
  function ringDistToPoint(p, ring) {
    if (pointInRing(p, ring)) return 0;
    let best = Infinity;
    for (let i = 0; i < ring.length; i++) {
      const d = pointSegDist(p, ring[i], ring[(i + 1) % ring.length]);
      if (d < best) best = d;
    }
    return best;
  }

  // ---------- Ring buffer contour (audit/display aid — no psak math depends on it) ----------
  // Traces the closed curve of points exactly `dist` meters from a footprint ring
  // (interior counts as 0), by marching squares over the same ringDistToPoint field the
  // clustering uses. That keeps the audit semantics EXACT:
  //   - building B touches/enters buffer(A, 70⅔ amos)  ⇔  ringDist(A,B) ≤ 70⅔  ⇔ same chain;
  //   - buffer(A, 70⅔) touches buffer(B, 70⅔)          ⇔  ringDist(A,B) ≤ 141⅓ ⇔ city merge
  //     (each settlement contributes its own 70⅔ — SA 398:5).
  // Returns an array of closed loops [{x,y},...]; a simple footprint yields one loop.
  function bufferRing(ring, dist, cellM) {
    const cell = cellM || Math.max(1.25, dist / 20);
    const bb = bboxOfRing(ring);
    const x0 = bb.minX - dist - 2 * cell, y0 = bb.minY - dist - 2 * cell;
    const nx = Math.ceil((bb.maxX + dist + 2 * cell - x0) / cell) + 2;
    const ny = Math.ceil((bb.maxY + dist + 2 * cell - y0) / cell) + 2;
    const f = new Float64Array(nx * ny);
    const rn = ring.length;
    const rx = new Float64Array(rn), ry = new Float64Array(rn);
    const abx = new Float64Array(rn), aby = new Float64Array(rn), len2s = new Float64Array(rn);
    for (let k = 0; k < rn; k++) {
      const a = ring[k], b = ring[k + 1 === rn ? 0 : k + 1];
      rx[k] = a.x; ry[k] = a.y;
      const ex = b.x - a.x, ey = b.y - a.y;
      abx[k] = ex; aby[k] = ey;
      len2s[k] = ex * ex + ey * ey;
    }
    const skipBound = dist + 2 * cell;
    const skipBoundSq = skipBound * skipBound;
    const innerBound = dist - 2 * cell;
    const innerBoundSq = innerBound > 0 ? innerBound * innerBound : -1;
    const p0x = rx[0], p0y = ry[0];
    const bbMinX = bb.minX, bbMaxX = bb.maxX, bbMinY = bb.minY, bbMaxY = bb.maxY;
    for (let j = 0; j < ny; j++) {
      const py = y0 + j * cell;
      const dy = py < bbMinY ? bbMinY - py : (py > bbMaxY ? py - bbMaxY : 0);
      const dy2 = dy * dy;
      const inY = dy === 0;
      const py0d = py - p0y, py0d2 = py0d * py0d;
      const rowOff = j * nx;
      for (let i = 0; i < nx; i++) {
        const px = x0 + i * cell;
        const dx = px < bbMinX ? bbMinX - px : (px > bbMaxX ? px - bbMaxX : 0);
        const lb2 = dx * dx + dy2;
        if (lb2 > skipBoundSq) {
          // Far outside contour: all 4 neighbors are also > 0, so sign (+1) is exact
          f[rowOff + i] = 1;
          continue;
        }
        const px0d = px - p0x;
        if (px0d * px0d + py0d2 < innerBoundSq) {
          // Deep inside contour (within dist - 2*cell of ring vertex 0): all 4 neighbors are also < 0
          f[rowOff + i] = -1;
          continue;
        }
        // Check pointInRing only if point is inside ring's bbox
        let insideRing = false;
        if (inY && dx === 0) {
          for (let a = 0, b = rn - 1; a < rn; b = a++) {
            const ay = ry[a], by = ry[b];
            if ((ay > py) !== (by > py) &&
                px < ((rx[b] - rx[a]) * (py - ay)) / (by - ay) + rx[a]) {
              insideRing = !insideRing;
            }
          }
        }
        if (insideRing) {
          f[rowOff + i] = -dist;
        } else {
          let bestD = Infinity;
          for (let k = 0; k < rn; k++) {
            const ax = rx[k], ay = ry[k];
            const l2 = len2s[k];
            let t = l2 === 0 ? 0 : ((px - ax) * abx[k] + (py - ay) * aby[k]) / l2;
            if (t < 0) t = 0; else if (t > 1) t = 1;
            const d = Math.hypot(px - (ax + t * abx[k]), py - (ay + t * aby[k]));
            if (d < bestD) bestD = d;
          }
          f[rowOff + i] = bestD - dist;
        }
      }
    }
    // Flat edge-to-point-id tables and linked-list stitching: zero Map/Set/closure allocations.
    const totalNodes = nx * ny;
    const hIdx = new Int32Array(totalNodes);
    const vIdx = new Int32Array(totalNodes);
    hIdx.fill(-1);
    vIdx.fill(-1);
    const pts = [];
    let nextCap = 256;
    let nextPt = new Int32Array(nextCap);
    nextPt.fill(-1);
    // `nextPt[a] = b` must go through this helper: `getH`/`getV` may grow (reallocate)
    // `nextPt` while the right-hand id is being computed, and a direct indexed assignment
    // would then write into the discarded array and silently drop the contour link.
    function setNext(from, to) { nextPt[from] = to; }
    function growNextPt() {
      const grown = new Int32Array(nextCap * 2);
      grown.fill(-1);
      grown.set(nextPt);
      nextPt = grown;
      nextCap *= 2;
    }
    function getH(idx, pax, pay, pbx, pby, va, vb) {
      let id = hIdx[idx];
      if (id < 0) {
        id = pts.length;
        const t = va / (va - vb);
        pts.push({ x: pax + (pbx - pax) * t, y: pay + (pby - pay) * t });
        hIdx[idx] = id;
        if (id >= nextCap) growNextPt();
      }
      return id;
    }
    function getV(idx, pax, pay, pbx, pby, va, vb) {
      let id = vIdx[idx];
      if (id < 0) {
        id = pts.length;
        const t = va / (va - vb);
        pts.push({ x: pax + (pbx - pax) * t, y: pay + (pby - pay) * t });
        vIdx[idx] = id;
        if (id >= nextCap) growNextPt();
      }
      return id;
    }
    for (let j = 0; j < ny - 1; j++) {
      const py0 = y0 + j * cell, py1 = y0 + (j + 1) * cell;
      const r0 = j * nx, r1 = r0 + nx;
      for (let i = 0; i < nx - 1; i++) {
        const vA = f[r0 + i], vB = f[r0 + i + 1], vC = f[r1 + i + 1], vD = f[r1 + i];
        const code = (vA < 0 ? 1 : 0) | (vB < 0 ? 2 : 0) | (vC < 0 ? 4 : 0) | (vD < 0 ? 8 : 0);
        if (code === 0 || code === 15) continue;
        const px0 = x0 + i * cell, px1 = x0 + (i + 1) * cell;
        switch (code) {
          case 1: { const pAB = getH(r0 + i, px0, py0, px1, py0, vA, vB); const pDA = getV(r0 + i, px0, py0, px0, py1, vA, vD); setNext(pAB, pDA); break; }
          case 2: { const pBC = getV(r0 + i + 1, px1, py0, px1, py1, vB, vC); const pAB = getH(r0 + i, px0, py0, px1, py0, vA, vB); setNext(pBC, pAB); break; }
          case 4: { const pCD = getH(r1 + i, px0, py1, px1, py1, vD, vC); const pBC = getV(r0 + i + 1, px1, py0, px1, py1, vB, vC); setNext(pCD, pBC); break; }
          case 8: { const pDA = getV(r0 + i, px0, py0, px0, py1, vA, vD); const pCD = getH(r1 + i, px0, py1, px1, py1, vD, vC); setNext(pDA, pCD); break; }
          case 14: { const pDA = getV(r0 + i, px0, py0, px0, py1, vA, vD); const pAB = getH(r0 + i, px0, py0, px1, py0, vA, vB); setNext(pDA, pAB); break; }
          case 13: { const pAB = getH(r0 + i, px0, py0, px1, py0, vA, vB); const pBC = getV(r0 + i + 1, px1, py0, px1, py1, vB, vC); setNext(pAB, pBC); break; }
          case 11: { const pBC = getV(r0 + i + 1, px1, py0, px1, py1, vB, vC); const pCD = getH(r1 + i, px0, py1, px1, py1, vD, vC); setNext(pBC, pCD); break; }
          case 7: { const pCD = getH(r1 + i, px0, py1, px1, py1, vD, vC); const pDA = getV(r0 + i, px0, py0, px0, py1, vA, vD); setNext(pCD, pDA); break; }
          case 3: { const pBC = getV(r0 + i + 1, px1, py0, px1, py1, vB, vC); const pDA = getV(r0 + i, px0, py0, px0, py1, vA, vD); setNext(pBC, pDA); break; }
          case 12: { const pDA = getV(r0 + i, px0, py0, px0, py1, vA, vD); const pBC = getV(r0 + i + 1, px1, py0, px1, py1, vB, vC); setNext(pDA, pBC); break; }
          case 6: { const pCD = getH(r1 + i, px0, py1, px1, py1, vD, vC); const pAB = getH(r0 + i, px0, py0, px1, py0, vA, vB); setNext(pCD, pAB); break; }
          case 9: { const pAB = getH(r0 + i, px0, py0, px1, py0, vA, vB); const pCD = getH(r1 + i, px0, py1, px1, py1, vD, vC); setNext(pAB, pCD); break; }
          case 5: {
            const pAB = getH(r0 + i, px0, py0, px1, py0, vA, vB);
            const pBC = getV(r0 + i + 1, px1, py0, px1, py1, vB, vC);
            const pCD = getH(r1 + i, px0, py1, px1, py1, vD, vC);
            const pDA = getV(r0 + i, px0, py0, px0, py1, vA, vD);
            if ((vA + vB + vC + vD) < 0) { setNext(pAB, pBC); setNext(pCD, pDA); }
            else { setNext(pAB, pDA); setNext(pCD, pBC); }
            break;
          }
          case 10: {
            const pAB = getH(r0 + i, px0, py0, px1, py0, vA, vB);
            const pBC = getV(r0 + i + 1, px1, py0, px1, py1, vB, vC);
            const pCD = getH(r1 + i, px0, py1, px1, py1, vD, vC);
            const pDA = getV(r0 + i, px0, py0, px0, py1, vA, vD);
            if ((vA + vB + vC + vD) < 0) { setNext(pDA, pAB); setNext(pBC, pCD); }
            else { setNext(pBC, pAB); setNext(pDA, pCD); }
            break;
          }
        }
      }
    }
    const nPts = pts.length;
    const visited = new Uint8Array(nPts);
    const loops = [];
    for (let start = 0; start < nPts; start++) {
      if (visited[start] || nextPt[start] < 0) continue;
      const loop = [];
      let p = start;
      while (p >= 0 && !visited[p]) {
        visited[p] = 1;
        loop.push(pts[p]);
        p = nextPt[p];
      }
      if (p === start && loop.length >= 8) loops.push(loop);
    }
    return loops;
  }

  // ---------- Spatial grid index over building bboxes ----------
  function GridIndex(cellSize) {
    const cells = new Map();
    const key = (cx, cy) => cx + ':' + cy;
    return {
      insert(id, bbox) {
        const x0 = Math.floor(bbox.minX / cellSize), x1 = Math.floor(bbox.maxX / cellSize);
        const y0 = Math.floor(bbox.minY / cellSize), y1 = Math.floor(bbox.maxY / cellSize);
        for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
          const k = key(cx, cy);
          if (!cells.has(k)) cells.set(k, []);
          cells.get(k).push(id);
        }
      },
      query(bbox) {
        const out = new Set();
        const x0 = Math.floor(bbox.minX / cellSize), x1 = Math.floor(bbox.maxX / cellSize);
        const y0 = Math.floor(bbox.minY / cellSize), y1 = Math.floor(bbox.maxY / cellSize);
        for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
          const arr = cells.get(key(cx, cy));
          if (arr) for (const id of arr) out.add(id);
        }
        return out;
      },
    };
  }

  // ---------- Union-find ----------
  function UnionFind(n) {
    const parent = new Int32Array(n);
    const rank = new Uint8Array(n);
    for (let i = 0; i < n; i++) parent[i] = i;
    function find(i) {
      while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; }
      return i;
    }
    return {
      find,
      union(a, b) {
        const ra = find(a), rb = find(b);
        if (ra === rb) return;
        if (rank[ra] < rank[rb]) parent[ra] = rb;
        else { parent[rb] = ra; if (rank[ra] === rank[rb]) rank[ra]++; }
      },
    };
  }

  // ---------- Stage 1: ibur clustering (SA 398:5-7) ----------
  // buildings: [{ring, bbox, included}]; threshold in meters (70 2/3 amos).
  function clusterBuildings(buildings, threshold) {
    const n = buildings.length;
    const labels = new Array(n).fill(-1);
    if (n === 0) return labels;

    // The cell size must be strictly LARGER than the threshold. Two bboxes within
    // `threshold` then always land in the same cell or in 8-adjacent cells, even when a
    // coordinate sitting exactly on a cell edge rounds the index off by one. With
    // `cellSize === threshold`, `Math.floor(x * (1 / cellSize))` and `Math.floor(x /
    // cellSize)` disagree by a whole cell at some exact boundaries (x = 3392 m is cell 99
    // versus 100 for a 33.92 m cell), which can put a near pair two cells apart.
    const cellSize = Math.max(threshold, 25) * (1 + 1e-7);
    const threshMinus = Math.max(0, threshold - 1e-9);
    const threshPlus = threshold + 1e-9;
    const threshMinusSq = threshMinus * threshMinus;
    const threshPlusSq = threshPlus * threshPlus;
    // Bbox-gap prune bounds. The cheap squared screen keeps the common cases fast; only a
    // gap within 1e-6 m of the threshold pays for `Math.hypot(dx, dy) > threshold`, which
    // is the pre-optimization decision verbatim.
    const threshSureSq = Math.max(0, threshold - 1e-6) * Math.max(0, threshold - 1e-6);
    const threshScreenSq = (threshold + 1e-6) * (threshold + 1e-6);

    const parent = new Int32Array(n);
    const rank = new Uint8Array(n);
    const bMinX = new Float64Array(n);
    const bMinY = new Float64Array(n);
    const bMaxX = new Float64Array(n);
    const bMaxY = new Float64Array(n);
    const p0x = new Float64Array(n);
    const p0y = new Float64Array(n);
    const includedIdx = [];

    let gxMin = Infinity, gxMax = -Infinity, gyMin = Infinity, gyMax = -Infinity;
    for (let i = 0; i < n; i++) {
      parent[i] = i;
      const b = buildings[i];
      if (!b.included) continue;
      includedIdx.push(i);
      const bb = b.bbox;
      bMinX[i] = bb.minX; bMinY[i] = bb.minY;
      bMaxX[i] = bb.maxX; bMaxY[i] = bb.maxY;
      const p0 = b.ring[0];
      p0x[i] = p0.x; p0y[i] = p0.y;
      const x0 = Math.floor(bb.minX / cellSize), x1 = Math.floor(bb.maxX / cellSize);
      const y0 = Math.floor(bb.minY / cellSize), y1 = Math.floor(bb.maxY / cellSize);
      if (x0 < gxMin) gxMin = x0; if (x1 > gxMax) gxMax = x1;
      if (y0 < gyMin) gyMin = y0; if (y1 > gyMax) gyMax = y1;
    }

    const incCount = includedIdx.length;
    if (incCount === 0) return labels;

    const gridW = gxMax - gxMin + 1;
    const gridH = gyMax - gyMin + 1;
    const useFlatGrid = gridW > 0 && gridH > 0 && gridW * gridH <= 2000000;
    const seenStamp = new Int32Array(n);

    if (useFlatGrid) {
      const totalCells = gridW * gridH;
      const counts = new Int32Array(totalCells);
      let totalEntries = 0;
      for (let k = 0; k < incCount; k++) {
        const i = includedIdx[k];
        const x0 = Math.floor(bMinX[i] / cellSize) - gxMin;
        const x1 = Math.floor(bMaxX[i] / cellSize) - gxMin;
        const y0 = Math.floor(bMinY[i] / cellSize) - gyMin;
        const y1 = Math.floor(bMaxY[i] / cellSize) - gyMin;
        for (let cy = y0; cy <= y1; cy++) {
          const row = cy * gridW;
          for (let cx = x0; cx <= x1; cx++) {
            counts[row + cx]++;
            totalEntries++;
          }
        }
      }
      const offsets = new Int32Array(totalCells + 1);
      for (let c = 0; c < totalCells; c++) offsets[c + 1] = offsets[c] + counts[c];
      const cursor = offsets.subarray(0, totalCells).slice();
      const items = new Int32Array(totalEntries);
      for (let k = 0; k < incCount; k++) {
        const i = includedIdx[k];
        const x0 = Math.floor(bMinX[i] / cellSize) - gxMin;
        const x1 = Math.floor(bMaxX[i] / cellSize) - gxMin;
        const y0 = Math.floor(bMinY[i] / cellSize) - gyMin;
        const y1 = Math.floor(bMaxY[i] / cellSize) - gyMin;
        for (let cy = y0; cy <= y1; cy++) {
          const row = cy * gridW;
          for (let cx = x0; cx <= x1; cx++) {
            items[cursor[row + cx]++] = i;
          }
        }
      }

      // Cell-pair sweep with cell-root collapsing:
      // Because cellSize >= threshold and every building is inserted into all cells its bbox touches,
      // any pair (i, j) with bboxGap <= threshold appears either in the same cell or in two 8-adjacent
      // cells (covered by the 4 forward neighbor directions).
      // Pass 1: link within each cell and record whether every building in the cell shares one UF root.
      const cellRoot = new Int32Array(totalCells);
      cellRoot.fill(-1);
      for (let c = 0; c < totalCells; c++) {
        const s = offsets[c], e = offsets[c + 1];
        if (s === e) continue;
        if (e - s === 1) {
          cellRoot[c] = items[s];
          continue;
        }
        for (let p = s; p < e; p++) {
          const i = items[p];
          let ri = i;
          while (parent[ri] !== ri) { parent[ri] = parent[parent[ri]]; ri = parent[ri]; }
          const iMinX = bMinX[i], iMinY = bMinY[i], iMaxX = bMaxX[i], iMaxY = bMaxY[i];
          const ix0 = p0x[i], iy0 = p0y[i];
          const bi = buildings[i];
          for (let q = p + 1; q < e; q++) {
            const j = items[q];
            let rj = j;
            while (parent[rj] !== rj) { parent[rj] = parent[parent[rj]]; rj = parent[rj]; }
            if (rj === ri) continue;
            let dx = iMinX - bMaxX[j];
            if (dx < 0) { const dx2 = bMinX[j] - iMaxX; dx = dx2 > 0 ? dx2 : 0; }
            const dxSq = dx * dx;
            if (dxSq > threshScreenSq) continue;
            let dy = iMinY - bMaxY[j];
            if (dy < 0) { const dy2 = bMinY[j] - iMaxY; dy = dy2 > 0 ? dy2 : 0; }
            const gapSq = dxSq + dy * dy;
            if (gapSq > threshScreenSq) continue;
            if (gapSq > threshSureSq && Math.hypot(dx, dy) > threshold) continue;
            const vx = ix0 - p0x[j], vy = iy0 - p0y[j];
            let linked = vx * vx + vy * vy <= threshMinusSq;
            if (!linked) {
              const bj = buildings[j];
              linked = ringDistLeq(bi.ring, bj.ring, bi.bbox, bj.bbox, threshold, threshMinusSq, threshPlusSq);
            }
            if (linked) {
              if (rank[ri] < rank[rj]) { parent[ri] = rj; ri = rj; }
              else { parent[rj] = ri; if (rank[ri] === rank[rj]) rank[ri]++; }
            }
          }
        }
        // Check if all items in cell c now share a single root
        let r0 = items[s];
        while (parent[r0] !== r0) { parent[r0] = parent[parent[r0]]; r0 = parent[r0]; }
        let uniform = true;
        for (let p = s + 1; p < e; p++) {
          let rp = items[p];
          while (parent[rp] !== rp) { parent[rp] = parent[parent[rp]]; rp = parent[rp]; }
          if (rp !== r0) { uniform = false; break; }
        }
        if (uniform) cellRoot[c] = r0;
      }

      // Pass 2: link each non-empty cell with its 4 forward 8-neighbors:
      // (+1, 0), (-1, +1), (0, +1), (+1, +1).
      const linkCellPair = (c1, c2) => {
        const s2 = offsets[c2], e2 = offsets[c2 + 1];
        if (s2 === e2) return;
        const cr1 = cellRoot[c1], cr2 = cellRoot[c2];
        if (cr1 >= 0 && cr2 >= 0) {
          let r1 = cr1;
          while (parent[r1] !== r1) { parent[r1] = parent[parent[r1]]; r1 = parent[r1]; }
          cellRoot[c1] = r1;
          let r2 = cr2;
          while (parent[r2] !== r2) { parent[r2] = parent[parent[r2]]; r2 = parent[r2]; }
          cellRoot[c2] = r2;
          if (r1 === r2) return;
          // Both cells are single-component: linking ANY pair unites both entire cells immediately!
          const s1 = offsets[c1], e1 = offsets[c1 + 1];
          for (let p = s1; p < e1; p++) {
            const i = items[p];
            const iMinX = bMinX[i], iMinY = bMinY[i], iMaxX = bMaxX[i], iMaxY = bMaxY[i];
            const ix0 = p0x[i], iy0 = p0y[i];
            const bi = buildings[i];
            for (let q = s2; q < e2; q++) {
              const j = items[q];
              let dx = iMinX - bMaxX[j];
              if (dx < 0) { const dx2 = bMinX[j] - iMaxX; dx = dx2 > 0 ? dx2 : 0; }
              const dxSq = dx * dx;
              if (dxSq > threshScreenSq) continue;
              let dy = iMinY - bMaxY[j];
              if (dy < 0) { const dy2 = bMinY[j] - iMaxY; dy = dy2 > 0 ? dy2 : 0; }
              const gapSq = dxSq + dy * dy;
              if (gapSq > threshScreenSq) continue;
              if (gapSq > threshSureSq && Math.hypot(dx, dy) > threshold) continue;
              const vx = ix0 - p0x[j], vy = iy0 - p0y[j];
              let linked = vx * vx + vy * vy <= threshMinusSq;
              if (!linked) {
                const bj = buildings[j];
                linked = ringDistLeq(bi.ring, bj.ring, bi.bbox, bj.bbox, threshold, threshMinusSq, threshPlusSq);
              }
              if (linked) {
                let nr;
                if (rank[r1] < rank[r2]) { parent[r1] = r2; nr = r2; }
                else { parent[r2] = r1; if (rank[r1] === rank[r2]) rank[r1]++; nr = r1; }
                cellRoot[c1] = nr;
                cellRoot[c2] = nr;
                return;
              }
            }
          }
          return;
        }
        // Mixed-component cell(s): test pairs skipping already-united components
        const s1 = offsets[c1], e1 = offsets[c1 + 1];
        for (let p = s1; p < e1; p++) {
          const i = items[p];
          let ri = i;
          while (parent[ri] !== ri) { parent[ri] = parent[parent[ri]]; ri = parent[ri]; }
          const iMinX = bMinX[i], iMinY = bMinY[i], iMaxX = bMaxX[i], iMaxY = bMaxY[i];
          const ix0 = p0x[i], iy0 = p0y[i];
          const bi = buildings[i];
          for (let q = s2; q < e2; q++) {
            const j = items[q];
            let rj = j;
            while (parent[rj] !== rj) { parent[rj] = parent[parent[rj]]; rj = parent[rj]; }
            if (rj === ri) continue;
            let dx = iMinX - bMaxX[j];
            if (dx < 0) { const dx2 = bMinX[j] - iMaxX; dx = dx2 > 0 ? dx2 : 0; }
            const dxSq = dx * dx;
            if (dxSq > threshScreenSq) continue;
            let dy = iMinY - bMaxY[j];
            if (dy < 0) { const dy2 = bMinY[j] - iMaxY; dy = dy2 > 0 ? dy2 : 0; }
            const gapSq = dxSq + dy * dy;
            if (gapSq > threshScreenSq) continue;
            if (gapSq > threshSureSq && Math.hypot(dx, dy) > threshold) continue;
            const vx = ix0 - p0x[j], vy = iy0 - p0y[j];
            let linked = vx * vx + vy * vy <= threshMinusSq;
            if (!linked) {
              const bj = buildings[j];
              linked = ringDistLeq(bi.ring, bj.ring, bi.bbox, bj.bbox, threshold, threshMinusSq, threshPlusSq);
            }
            if (linked) {
              if (rank[ri] < rank[rj]) { parent[ri] = rj; ri = rj; }
              else { parent[rj] = ri; if (rank[ri] === rank[rj]) rank[ri]++; }
            }
          }
        }
      };

      for (let cy = 0; cy < gridH; cy++) {
        const row = cy * gridW;
        const hasNextY = cy + 1 < gridH;
        const nextRow = row + gridW;
        for (let cx = 0; cx < gridW; cx++) {
          const c = row + cx;
          if (offsets[c] === offsets[c + 1]) continue;
          if (cx + 1 < gridW) linkCellPair(c, c + 1);
          if (hasNextY) {
            if (cx > 0) linkCellPair(c, nextRow + cx - 1);
            linkCellPair(c, nextRow + cx);
            if (cx + 1 < gridW) linkCellPair(c, nextRow + cx + 1);
          }
        }
      }
    } else {
      // Sparse fallback for extreme coordinate extents (e.g., synthetic multi-hundred-km tests)
      const grid = new Map();
      const key = (cx, cy) => cx + ':' + cy;
      for (let k = 0; k < incCount; k++) {
        const i = includedIdx[k];
        const x0 = Math.floor(bMinX[i] / cellSize), x1 = Math.floor(bMaxX[i] / cellSize);
        const y0 = Math.floor(bMinY[i] / cellSize), y1 = Math.floor(bMaxY[i] / cellSize);
        for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
          const ck = key(cx, cy);
          let arr = grid.get(ck);
          if (!arr) { arr = []; grid.set(ck, arr); }
          arr.push(i);
        }
      }
      for (let k = 0; k < incCount; k++) {
        const i = includedIdx[k];
        const stamp = i + 1;
        let ri = i;
        while (parent[ri] !== ri) { parent[ri] = parent[parent[ri]]; ri = parent[ri]; }
        const iMinX = bMinX[i], iMinY = bMinY[i], iMaxX = bMaxX[i], iMaxY = bMaxY[i];
        const ix0 = p0x[i], iy0 = p0y[i];
        const bi = buildings[i];
        const x0 = Math.floor((iMinX - threshold) / cellSize), x1 = Math.floor((iMaxX + threshold) / cellSize);
        const y0 = Math.floor((iMinY - threshold) / cellSize), y1 = Math.floor((iMaxY + threshold) / cellSize);
        for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
          const arr = grid.get(key(cx, cy));
          if (!arr) continue;
          for (let m = 0; m < arr.length; m++) {
            const j = arr[m];
            if (j <= i || seenStamp[j] === stamp) continue;
            let rj = j;
            while (parent[rj] !== rj) { parent[rj] = parent[parent[rj]]; rj = parent[rj]; }
            if (rj === ri) continue;
            seenStamp[j] = stamp;
            let dx = iMinX - bMaxX[j];
            if (dx < 0) { const dx2 = bMinX[j] - iMaxX; dx = dx2 > 0 ? dx2 : 0; }
            const dxSq = dx * dx;
            if (dxSq > threshScreenSq) continue;
            let dy = iMinY - bMaxY[j];
            if (dy < 0) { const dy2 = bMinY[j] - iMaxY; dy = dy2 > 0 ? dy2 : 0; }
            const gapSq = dxSq + dy * dy;
            if (gapSq > threshScreenSq) continue;
            if (gapSq > threshSureSq && Math.hypot(dx, dy) > threshold) continue;
            const vx = ix0 - p0x[j], vy = iy0 - p0y[j];
            let linked = vx * vx + vy * vy <= threshMinusSq;
            if (!linked) {
              const bj = buildings[j];
              linked = ringDistLeq(bi.ring, bj.ring, bi.bbox, bj.bbox, threshold, threshMinusSq, threshPlusSq);
            }
            if (linked) {
              if (rank[ri] < rank[rj]) { parent[ri] = rj; ri = rj; }
              else { parent[rj] = ri; if (rank[ri] === rank[rj]) rank[ri]++; }
            }
          }
        }
      }
    }

    const labelMap = new Map();
    for (let k = 0; k < incCount; k++) {
      const i = includedIdx[k];
      let r = i;
      while (parent[r] !== r) { parent[r] = parent[parent[r]]; r = parent[r]; }
      let lab = labelMap.get(r);
      if (lab === undefined) { lab = labelMap.size; labelMap.set(r, lab); }
      labels[i] = lab;
    }
    return labels; // -1 = excluded
  }

  function buildClusters(buildings, labels) {
    const clusters = [];
    for (let i = 0; i < labels.length; i++) {
      const lab = labels[i];
      if (lab < 0) continue;
      let c = clusters[lab];
      const bb = buildings[i].bbox;
      if (!c) {
        c = { members: [i], bbox: { minX: bb.minX, minY: bb.minY, maxX: bb.maxX, maxY: bb.maxY } };
        clusters[lab] = c;
      } else {
        c.members.push(i);
        const cb = c.bbox;
        if (bb.minX < cb.minX) cb.minX = bb.minX;
        if (bb.minY < cb.minY) cb.minY = bb.minY;
        if (bb.maxX > cb.maxX) cb.maxX = bb.maxX;
        if (bb.maxY > cb.maxY) cb.maxY = bb.maxY;
      }
    }
    return clusters;
  }

  function stableClusterKey(memberIds, version) {
    let hash = 2166136261;
    for (let i = 0; i < memberIds.length; i++) {
      if (i > 0) {
        hash ^= 0x1f;
        hash = Math.imul(hash, 16777619) >>> 0;
      }
      const s = memberIds[i];
      for (let k = 0, len = s.length; k < len; k++) {
        const code = s.charCodeAt(k);
        hash ^= code;
        hash = Math.imul(hash, 16777619) >>> 0;
        if (code >= 0xD800 && code <= 0xDBFF && k + 1 < len) {
          const next = s.charCodeAt(k + 1);
          if (next >= 0xDC00 && next <= 0xDFFF) k++;
        }
      }
    }
    return `cluster:${version || 'v3'}:${memberIds.length}:${hash.toString(16).padStart(8, '0')}`;
  }

  // Legacy (v2) member ids embedded the footprint's projected bbox: `id@minX,minY,maxX,maxY`.
  // That bbox moves with the projection origin (the pin) and the reviewer squaring angle.
  const LEGACY_MEMBER_ID = /^(.*)@-?\d+\.\d{3},-?\d+\.\d{3},-?\d+\.\d{3},-?\d+\.\d{3}$/;
  function legacyMemberId(building) {
    const id = building.id == null ? 'missing-id' : String(building.id), box = building.bbox;
    return `${id}@${box.minX.toFixed(3)},${box.minY.toFixed(3)},${box.maxX.toFixed(3)},${box.maxY.toFixed(3)}`;
  }

  // buildings: the caller's unrotated footprints (ids and joinOnly flags).
  // frameBuildings: the same footprints in the working frame, used only to recognise a
  // legacy v2 key saved under the same projection origin and squaring angle.
  function annotateCityQualification(clusters, buildings, minCityHouses, overrides, frameBuildings) {
    const configured = overrides && typeof overrides === 'object' ? overrides : {};
    const overrideValues = Object.values(configured);
    const hasOverrides = overrideValues.length > 0;
    const framed = frameBuildings || buildings;
    // Member identity is the building's own stable id, independent of projection and
    // rotation. A missing or duplicated id cannot identify one footprint, so only those
    // fall back to the geometric legacy form (computed in the unrotated input frame).
    const seenIds = new Set();
    let dupIds = null;
    for (let c = 0; c < clusters.length; c++) {
      const members = clusters[c].members;
      for (let m = 0; m < members.length; m++) {
        const rawId = buildings[members[m]].id;
        if (rawId != null) {
          const sid = typeof rawId === 'string' ? rawId : String(rawId);
          if (seenIds.has(sid)) {
            if (!dupIds) dupIds = new Set();
            dupIds.add(sid);
          } else {
            seenIds.add(sid);
          }
        }
      }
    }
    const memberId = dupIds
      ? (i) => {
          const rawId = buildings[i].id;
          if (rawId != null) {
            const sid = typeof rawId === 'string' ? rawId : String(rawId);
            if (!dupIds.has(sid)) return sid;
          }
          return legacyMemberId(buildings[i]);
        }
      : (i) => {
          const rawId = buildings[i].id;
          return rawId != null ? (typeof rawId === 'string' ? rawId : String(rawId)) : legacyMemberId(buildings[i]);
        };
    for (let c = 0; c < clusters.length; c++) {
      const cluster = clusters[c];
      const members = cluster.members;
      const mlen = members.length;
      const memberIds = new Array(mlen);
      let houseCount = 0;
      for (let m = 0; m < mlen; m++) {
        const idx = members[m];
        memberIds[m] = memberId(idx);
        if (!buildings[idx].joinOnly) houseCount++;
      }
      memberIds.sort();
      cluster.memberIds = memberIds;
      cluster.key = stableClusterKey(memberIds);
      let record = null;
      let remapScore = null;
      if (hasOverrides) {
        record = configured[cluster.key];
        if (record == null) {
          const legacyIds = new Array(mlen);
          for (let m = 0; m < mlen; m++) legacyIds[m] = legacyMemberId(framed[members[m]]);
          legacyIds.sort();
          const legacyKey = stableClusterKey(legacyIds, 'v2');
          record = configured[legacyKey];
        }
        if (record == null) {
          const current = new Set(memberIds);
          const token = (value) => {
            const text = String(value);
            if (current.has(text)) return text;
            const legacy = LEGACY_MEMBER_ID.exec(text);
            return legacy ? legacy[1] : text;
          };
          for (let o = 0; o < overrideValues.length; o++) {
            const candidate = overrideValues[o];
            if (!candidate || typeof candidate !== 'object' || !Array.isArray(candidate.memberIds) || typeof candidate.decision !== 'boolean') continue;
            const old = new Set(candidate.memberIds.map(token));
            let shared = 0; for (const id of current) if (old.has(id)) shared++;
            const score = shared / Math.max(1, current.size + old.size - shared);
            if (score >= 0.8 && (remapScore == null || score > remapScore)) { record = candidate; remapScore = score; }
          }
        }
      }
      const decision = typeof record === 'boolean' ? record : record && typeof record.decision === 'boolean' ? record.decision : null;
      const basis = record && typeof record === 'object' && typeof record.basis === 'string'
        ? record.basis : null;
      const evidence = record && typeof record === 'object' && typeof record.evidence === 'string'
        ? record.evidence.trim().slice(0, 1000) : '';
      cluster.houseCount = houseCount;
      cluster.qualifiesAsCity = typeof decision === 'boolean'
        ? decision
        : houseCount >= minCityHouses;
      cluster.qualificationSource = typeof decision === 'boolean'
        ? (remapScore == null ? 'reviewer' : 'reviewer-remapped')
        : 'provisional-six-footprint-proxy';
      cluster.qualificationBasis = basis || (typeof decision === 'boolean' ? 'rav-attestation' : 'footprint-proxy');
      cluster.qualificationEvidence = evidence;
      cluster.qualificationProvisional = typeof decision !== 'boolean';
      cluster.qualificationRemapScore = remapScore;
      cluster.componentKeys = [cluster.key];
    }
  }

  // A city that is already rectangular keeps its own orientation, even when it is
  // diagonal to the world's directions (SA/MB OC 398:1).  These helpers find the
  // minimum-area rectangle around the settlement, then use a deliberately strict
  // fill-ratio test before calling the settlement "already rectangular".  Irregular
  // shapes fall back to the true-north/world-direction rectangle (SA OC 398:2-3).
  function monotoneChainFromSorted(sorted) {
    const n = sorted.length;
    if (n <= 1) return sorted.slice();
    // Deduplicate consecutive identical (x, y) without string/Map allocations
    const unique = [sorted[0]];
    for (let i = 1; i < n; i++) {
      const p = sorted[i], prev = unique[unique.length - 1];
      if (p.x !== prev.x || p.y !== prev.y) unique.push(p);
    }
    const ulen = unique.length;
    if (ulen <= 2) return unique;
    const lower = [];
    for (let i = 0; i < ulen; i++) {
      const p = unique[i];
      while (lower.length >= 2) {
        const o = lower[lower.length - 2], a = lower[lower.length - 1];
        if ((a.x - o.x) * (p.y - o.y) - (a.y - o.y) * (p.x - o.x) <= 0) lower.pop();
        else break;
      }
      lower.push(p);
    }
    const upper = [];
    for (let i = ulen - 1; i >= 0; i--) {
      const p = unique[i];
      while (upper.length >= 2) {
        const o = upper[upper.length - 2], a = upper[upper.length - 1];
        if ((a.x - o.x) * (p.y - o.y) - (a.y - o.y) * (p.x - o.x) <= 0) upper.pop();
        else break;
      }
      upper.push(p);
    }
    lower.pop(); upper.pop();
    for (let i = 0; i < upper.length; i++) lower.push(upper[i]);
    return lower;
  }

  // Build the 8-extreme Akl-Toussaint interior polygon edges (CCW) from extreme points.
  // Any point strictly inside every edge (by > 1e-7 * edgeLen) is strictly inside the
  // convex hull of actual input points and can never be a hull vertex.
  function buildOctagonFilter(extPts) {
    extPts.sort((a, b) => a.x - b.x || a.y - b.y);
    const oct = monotoneChainFromSorted(extPts);
    const m = oct.length;
    if (m < 3) return null;
    const ox = new Float64Array(m), oy = new Float64Array(m);
    const edx = new Float64Array(m), edy = new Float64Array(m), eps = new Float64Array(m);
    for (let k = 0; k < m; k++) {
      const a = oct[k], b = oct[k + 1 === m ? 0 : k + 1];
      ox[k] = a.x; oy[k] = a.y;
      const dx = b.x - a.x, dy = b.y - a.y;
      edx[k] = dx; edy[k] = dy;
      eps[k] = 1e-7 * Math.hypot(dx, dy);
    }
    return { m, ox, oy, edx, edy, eps };
  }

  function convexHull(points) {
    const n = points.length;
    if (n === 0) return [];
    if (n <= 32) {
      const copy = points.slice();
      copy.sort((a, b) => a.x - b.x || a.y - b.y);
      return monotoneChainFromSorted(copy);
    }
    let pMinX = points[0], pMaxX = points[0], pMinY = points[0], pMaxY = points[0];
    let pMinSum = points[0], pMaxSum = points[0], pMinDiff = points[0], pMaxDiff = points[0];
    let minSum = pMinSum.x + pMinSum.y, maxSum = minSum;
    let minDiff = pMinDiff.x - pMinDiff.y, maxDiff = minDiff;
    for (let i = 1; i < n; i++) {
      const p = points[i], x = p.x, y = p.y;
      if (x < pMinX.x) pMinX = p;
      if (x > pMaxX.x) pMaxX = p;
      if (y < pMinY.y) pMinY = p;
      if (y > pMaxY.y) pMaxY = p;
      const s = x + y;
      if (s < minSum) { minSum = s; pMinSum = p; }
      if (s > maxSum) { maxSum = s; pMaxSum = p; }
      const d = x - y;
      if (d < minDiff) { minDiff = d; pMinDiff = p; }
      if (d > maxDiff) { maxDiff = d; pMaxDiff = p; }
    }
    const oct = buildOctagonFilter([pMinX, pMaxX, pMinY, pMaxY, pMinSum, pMaxSum, pMinDiff, pMaxDiff]);
    if (!oct) {
      const copy = points.slice();
      copy.sort((a, b) => a.x - b.x || a.y - b.y);
      return monotoneChainFromSorted(copy);
    }
    const { m, ox, oy, edx, edy, eps } = oct;
    const kept = [];
    for (let i = 0; i < n; i++) {
      const p = points[i], x = p.x, y = p.y;
      let strictlyInside = true;
      for (let k = 0; k < m; k++) {
        if (edx[k] * (y - oy[k]) - edy[k] * (x - ox[k]) <= eps[k]) {
          strictlyInside = false;
          break;
        }
      }
      if (!strictlyInside) kept.push(p);
    }
    kept.sort((a, b) => a.x - b.x || a.y - b.y);
    return monotoneChainFromSorted(kept);
  }

  // Computes convexHull over all vertices of a cluster's member buildings without
  // allocating a giant flat array of every building vertex.
  function convexHullFromCluster(cluster, buildings) {
    const members = cluster.members;
    const mlen = members.length;
    if (mlen === 0) return [];
    if (mlen <= 8) {
      const pts = [];
      for (let i = 0; i < mlen; i++) {
        const ring = buildings[members[i]].ring;
        for (let k = 0; k < ring.length; k++) pts.push(ring[k]);
      }
      return convexHull(pts);
    }
    const firstP = buildings[members[0]].ring[0];
    let pMinX = firstP, pMaxX = firstP, pMinY = firstP, pMaxY = firstP;
    let pMinSum = firstP, pMaxSum = firstP, pMinDiff = firstP, pMaxDiff = firstP;
    let minSum = firstP.x + firstP.y, maxSum = minSum;
    let minDiff = firstP.x - firstP.y, maxDiff = minDiff;
    for (let i = 0; i < mlen; i++) {
      const ring = buildings[members[i]].ring;
      for (let k = 0, rlen = ring.length; k < rlen; k++) {
        const p = ring[k], x = p.x, y = p.y;
        if (x < pMinX.x) pMinX = p;
        if (x > pMaxX.x) pMaxX = p;
        if (y < pMinY.y) pMinY = p;
        if (y > pMaxY.y) pMaxY = p;
        const s = x + y;
        if (s < minSum) { minSum = s; pMinSum = p; }
        if (s > maxSum) { maxSum = s; pMaxSum = p; }
        const d = x - y;
        if (d < minDiff) { minDiff = d; pMinDiff = p; }
        if (d > maxDiff) { maxDiff = d; pMaxDiff = p; }
      }
    }
    const oct = buildOctagonFilter([pMinX, pMaxX, pMinY, pMaxY, pMinSum, pMaxSum, pMinDiff, pMaxDiff]);
    const kept = [];
    if (!oct) {
      for (let i = 0; i < mlen; i++) {
        const ring = buildings[members[i]].ring;
        for (let k = 0; k < ring.length; k++) kept.push(ring[k]);
      }
    } else {
      const { m, ox, oy, edx, edy, eps } = oct;
      for (let i = 0; i < mlen; i++) {
        const b = buildings[members[i]];
        // Fast reject entire building if all 4 bbox corners are strictly inside the octagon
        const bb = b.bbox;
        let boxInside = true;
        for (let k = 0; k < m; k++) {
          const ex = edx[k], ey = edy[k], okx = ox[k], oky = oy[k], ek = eps[k];
          // Minimum value of ex*(y - oky) - ey*(x - okx) over the bbox occurs at one corner
          const cx = ey >= 0 ? bb.maxX : bb.minX;
          const cy = ex >= 0 ? bb.minY : bb.maxY;
          if (ex * (cy - oky) - ey * (cx - okx) <= ek) { boxInside = false; break; }
        }
        if (boxInside) continue;
        const ring = b.ring;
        for (let r = 0, rlen = ring.length; r < rlen; r++) {
          const p = ring[r], x = p.x, y = p.y;
          let strictlyInside = true;
          for (let k = 0; k < m; k++) {
            if (edx[k] * (y - oy[k]) - edy[k] * (x - ox[k]) <= eps[k]) {
              strictlyInside = false;
              break;
            }
          }
          if (!strictlyInside) kept.push(p);
        }
      }
    }
    kept.sort((a, b) => a.x - b.x || a.y - b.y);
    return monotoneChainFromSorted(kept);
  }
  function ringArea(ring) {
    let twice = 0;
    const n = ring.length;
    for (let i = 0; i < n; i++) {
      const a = ring[i], b = ring[i + 1 === n ? 0 : i + 1];
      twice += a.x * b.y - b.x * a.y;
    }
    return Math.abs(twice) / 2;
  }
  function toOrientedFrame(p, angleRad) {
    const c = Math.cos(angleRad), s = Math.sin(angleRad);
    return { x: p.x * c + p.y * s, y: -p.x * s + p.y * c };
  }
  function fromOrientedFrame(p, angleRad) {
    const c = Math.cos(angleRad), s = Math.sin(angleRad);
    return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
  }
  function normalizeRectAngle(angleRad) {
    while (angleRad <= -Math.PI / 4) angleRad += Math.PI / 2;
    while (angleRad > Math.PI / 4) angleRad -= Math.PI / 2;
    return angleRad;
  }
  function rectCornersInFrame(rect, angleRad) {
    const c = Math.cos(angleRad), s = Math.sin(angleRad);
    const x0 = rect.minX, x1 = rect.maxX, y0 = rect.minY, y1 = rect.maxY;
    return [
      { x: x0 * c - y0 * s, y: x0 * s + y0 * c },
      { x: x1 * c - y0 * s, y: x1 * s + y0 * c },
      { x: x1 * c - y1 * s, y: x1 * s + y1 * c },
      { x: x0 * c - y1 * s, y: x0 * s + y1 * c },
    ];
  }
  function minimumAreaRect(points, precomputedHull) {
    const hull = precomputedHull || convexHull(points);
    const hlen = hull.length;
    if (hlen < 3) return null;
    let best = null;
    for (let i = 0; i < hlen; i++) {
      const a = hull[i], b = hull[i + 1 === hlen ? 0 : i + 1];
      const angleRad = normalizeRectAngle(Math.atan2(b.y - a.y, b.x - a.x));
      const c = Math.cos(angleRad), s = Math.sin(angleRad);
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (let k = 0; k < hlen; k++) {
        const p = hull[k];
        const rx = p.x * c + p.y * s, ry = -p.x * s + p.y * c;
        if (rx < minX) minX = rx; if (rx > maxX) maxX = rx;
        if (ry < minY) minY = ry; if (ry > maxY) maxY = ry;
      }
      const area = (maxX - minX) * (maxY - minY);
      if (!best || area < best.area) {
        best = { angleRad, rect: { minX, minY, maxX, maxY }, area, hull };
      }
    }
    return best;
  }
  function trapezoidAxis(points, precomputedHull) {
    const hull = precomputedHull || convexHull(points);
    if (hull.length !== 4) return null;
    const edgeAngle = (index) => Math.atan2(
      hull[(index + 1) % 4].y - hull[index].y,
      hull[(index + 1) % 4].x - hull[index].x);
    const parallelDelta = (a, b) => {
      let delta = Math.abs(a - b) % Math.PI;
      if (delta > Math.PI / 2) delta = Math.PI - delta;
      return delta;
    };
    const tolerance = Math.PI / 180; // engineering classifier; exact law has no numeric tolerance
    const pairs = [[0, 2], [1, 3]].filter(([a, b]) => parallelDelta(edgeAngle(a), edgeAngle(b)) <= tolerance);
    if (!pairs.length) return null;
    const pair = pairs.sort((left, right) => {
      const length = ([index]) => Math.hypot(
        hull[(index + 1) % 4].x - hull[index].x,
        hull[(index + 1) % 4].y - hull[index].y);
      return length(right) - length(left);
    })[0];
    return normalizeRectAngle(edgeAngle(pair[0]));
  }
  function deriveSquaring(points, options) {
    const opts = options || {};
    if (opts.reviewerAngleApplied) {
      const rect = opts.knownBBox ? { ...opts.knownBBox } : bboxOfRing(points);
      return { method: 'reviewer-angle', angleRad: 0, rect, rectangularity: null };
    }
    const hull = opts.hull || convexHull(points);
    const min = minimumAreaRect(points, hull);
    const hullArea = min ? ringArea(min.hull) : 0;
    const rectangularity = min && min.area > 0 ? hullArea / min.area : 0;
    // High confidence only: a chamfered/irregular town must not acquire a favorable
    // diagonal merely because its convex hull happens to have one long sloping edge.
    if (min && rectangularity >= 0.94) {
      return { method: 'preserved-rectangle', angleRad: min.angleRad, rect: min.rect, rectangularity };
    }
    const trapezoidAngle = trapezoidAxis(points, hull);
    if (trapezoidAngle != null) {
      const c = Math.cos(trapezoidAngle), s = Math.sin(trapezoidAngle);
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (let k = 0; k < hull.length; k++) {
        const p = hull[k];
        const rx = p.x * c + p.y * s, ry = -p.x * s + p.y * c;
        if (rx < minX) minX = rx; if (rx > maxX) maxX = rx;
        if (ry < minY) minY = ry; if (ry > maxY) maxY = ry;
      }
      return { method: 'trapezoid-extended', angleRad: trapezoidAngle, rect: { minX, minY, maxX, maxY }, rectangularity };
    }
    const rect = opts.knownBBox ? { ...opts.knownBBox } : (hull.length ? bboxOfRing(hull) : bboxOfRing(points));
    return { method: 'world-aligned', angleRad: 0, rect, rectangularity };
  }

  // Beis-dirah size test (SA OC 398:6; SA HaRav 398:10): under 4 amos wide is not a
  // dwelling even if very long. "Wide" is the footprint's narrowest width in any
  // direction (rotating calipers over the convex hull), so a narrow structure turned off
  // the compass is not mistaken for a wide one by its north-south/east-west box (spec rev. 18.2).
  function minimumWidth(ring) {
    if (!ring || ring.length < 3) return 0;
    const rn = ring.length;
    let hull = null;
    // Fast path: any strictly convex small polygon (common for 4-12 vertex Overture footprints)
    // is already its own convex hull, avoiding sorting and allocations.
    if (rn <= 12) {
      let sign = 0, convex = true;
      for (let i = 0; i < rn; i++) {
        const p0 = ring[i];
        const p1 = ring[i + 1 === rn ? 0 : i + 1];
        const p2 = ring[i + 2 >= rn ? i + 2 - rn : i + 2];
        const cr = (p1.x - p0.x) * (p2.y - p1.y) - (p1.y - p0.y) * (p2.x - p1.x);
        if (cr === 0) { convex = false; break; }
        const s = cr > 0 ? 1 : -1;
        if (sign === 0) sign = s;
        else if (s !== sign) { convex = false; break; }
      }
      if (convex && sign !== 0) hull = ring;
    }
    if (!hull) hull = convexHull(ring);
    const hlen = hull.length;
    if (hlen < 3) return 0;
    let best = Infinity;
    for (let i = 0; i < hlen; i++) {
      const a = hull[i], b = hull[i + 1 === hlen ? 0 : i + 1];
      const dx = b.x - a.x, dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (!len) continue;
      const nx = -dy / len, ny = dx / len;
      const ax = a.x, ay = a.y;
      let reach = 0;
      for (let k = 0; k < hlen; k++) {
        const p = hull[k];
        const d = Math.abs((p.x - ax) * nx + (p.y - ay) * ny);
        if (d > reach) reach = d;
      }
      if (reach < best) best = reach;
    }
    return best === Infinity ? 0 : best;
  }
  function belowMinDwellingSize(ring, amahM) {
    if (!ring || ring.length < 3) return true;
    const thresh = 4 * amahM;
    const n = ring.length;
    let pMinX = ring[0], pMaxX = ring[0], pMinY = ring[0], pMaxY = ring[0];
    for (let i = 1; i < n; i++) {
      const p = ring[i];
      if (p.x < pMinX.x) pMinX = p;
      if (p.x > pMaxX.x) pMaxX = p;
      if (p.y < pMinY.y) pMinY = p;
      if (p.y > pMaxY.y) pMaxY = p;
    }
    // Exact fast-reject: minimumWidth(ring) <= min(bboxW, bboxH) always.
    if (pMaxX.x - pMinX.x < thresh || pMaxY.y - pMinY.y < thresh) return true;
    // Exact fast-accept: any inscribed triangle ABC <= Conv(ring) has
    // minimumWidth(ring) >= minimumWidth(ABC) = 2 * Area(ABC) / maxEdge(ABC).
    // Test triangles (pMinX, pMaxX, pMaxY) and (pMinX, pMaxX, pMinY) in squared arithmetic
    // with a 1e-9 m safety margin so FP rounding can never falsely accept a boundary polygon.
    const safeSq = (thresh + 1e-9) * (thresh + 1e-9);
    const abx = pMaxX.x - pMinX.x, aby = pMaxX.y - pMinX.y;
    const ab2 = abx * abx + aby * aby;
    for (let k = 0; k < 2; k++) {
      const c = k === 0 ? pMaxY : pMinY;
      const acx = c.x - pMinX.x, acy = c.y - pMinX.y;
      const twiceArea = abx * acy - aby * acx;
      if (twiceArea === 0) continue;
      const bcx = c.x - pMaxX.x, bcy = c.y - pMaxX.y;
      let maxEdge2 = ab2;
      const ac2 = acx * acx + acy * acy;
      const bc2 = bcx * bcx + bcy * bcy;
      if (ac2 > maxEdge2) maxEdge2 = ac2;
      if (bc2 > maxEdge2) maxEdge2 = bc2;
      if (twiceArea * twiceArea >= safeSq * maxEdge2) return false;
    }
    return minimumWidth(ring) < thresh;
  }

  function rectIntersection(a, b) {
    const out = {
      minX: Math.max(a.minX, b.minX), maxX: Math.min(a.maxX, b.maxX),
      minY: Math.max(a.minY, b.minY), maxY: Math.min(a.maxY, b.maxY),
    };
    return out.minX < out.maxX && out.minY < out.maxY ? out : null;
  }

  // Subtract one axis-aligned review mask from a ribua. The non-overlapping pieces
  // are exact rectangles, so karpef and techum remain exact L-infinity expansions.
  function subtractRect(rect, mask) {
    const cut = rectIntersection(rect, mask);
    if (!cut) return [{ ...rect }];
    const pieces = [];
    if (rect.minX < cut.minX) pieces.push({ minX: rect.minX, maxX: cut.minX, minY: rect.minY, maxY: rect.maxY });
    if (cut.maxX < rect.maxX) pieces.push({ minX: cut.maxX, maxX: rect.maxX, minY: rect.minY, maxY: rect.maxY });
    if (rect.minY < cut.minY) pieces.push({ minX: cut.minX, maxX: cut.maxX, minY: rect.minY, maxY: cut.minY });
    if (cut.maxY < rect.maxY) pieces.push({ minX: cut.minX, maxX: cut.maxX, minY: cut.maxY, maxY: rect.maxY });
    return pieces.filter((p) => p.maxX > p.minX && p.maxY > p.minY);
  }

  function polygonSignedArea(ring) {
    let twice = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      twice += a.x * b.y - b.x * a.y;
    }
    return twice / 2;
  }

  // Sutherland-Hodgman clipping. Every ribua/techum candidate is convex, so this
  // gives the exact conservative common area when the pin lies only in the empty
  // overlap of unrelated no-join cities.
  function intersectConvexPolygons(subject, clip) {
    if (!subject || subject.length < 3 || !clip || clip.length < 3) return [];
    let output = subject.map((p) => ({ x: p.x, y: p.y }));
    const sign = polygonSignedArea(clip) >= 0 ? 1 : -1;
    const inside = (p, a, b) => sign * ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) >= -1e-8;
    const intersection = (s, e, a, b) => {
      const dx1 = e.x - s.x, dy1 = e.y - s.y, dx2 = b.x - a.x, dy2 = b.y - a.y;
      const den = dx1 * dy2 - dy1 * dx2;
      if (Math.abs(den) < 1e-12) return { x: e.x, y: e.y };
      const t = ((a.x - s.x) * dy2 - (a.y - s.y) * dx2) / den;
      return { x: s.x + t * dx1, y: s.y + t * dy1 };
    };
    for (let i = 0; i < clip.length && output.length; i++) {
      const a = clip[i], b = clip[(i + 1) % clip.length], input = output;
      output = [];
      let s = input[input.length - 1];
      for (const e of input) {
        const eInside = inside(e, a, b), sInside = inside(s, a, b);
        if (eInside) {
          if (!sInside) output.push(intersection(s, e, a, b));
          output.push(e);
        } else if (sInside) output.push(intersection(s, e, a, b));
        s = e;
      }
    }
    return output;
  }

  function intersectPolygonSets(sets) {
    if (!sets.length) return [];
    return sets.slice(1).reduce((subjects, clips) => subjects.flatMap((subject) =>
      clips.map((clip) => intersectConvexPolygons(subject, clip)).filter((ring) => ring.length >= 3)),
    sets[0]);
  }

  // ---------- Flat 2D BVH for exact dual-tree settlement distance queries ----------
  // Replaces coarse 960m grid scans (which degrade to O(|A|*|B|) across rivers/corridors)
  // with exact branch-and-bound distance queries that prune entire subtrees in microseconds.
  const BVH_LEAF_MAX = 16;
  function buildClusterBVH(cluster, buildings) {
    const members = cluster.members;
    const rawLen = members.length;
    const rawIdx = new Int32Array(rawLen);
    let m = 0;
    for (let k = 0; k < rawLen; k++) {
      const idx = members[k];
      if (buildings[idx].included) rawIdx[m++] = idx;
    }
    if (m === 0) return null;
    const srcMinX = new Float64Array(m), srcMinY = new Float64Array(m);
    const srcMaxX = new Float64Array(m), srcMaxY = new Float64Array(m);
    const srcCx = new Float64Array(m), srcCy = new Float64Array(m);
    const perm = new Int32Array(m);
    for (let k = 0; k < m; k++) {
      perm[k] = k;
      const bb = buildings[rawIdx[k]].bbox;
      srcMinX[k] = bb.minX; srcMinY[k] = bb.minY;
      srcMaxX[k] = bb.maxX; srcMaxY[k] = bb.maxY;
      srcCx[k] = (bb.minX + bb.maxX) * 0.5;
      srcCy[k] = (bb.minY + bb.maxY) * 0.5;
    }
    let cap = Math.max(1, 2 * Math.ceil(m / Math.max(1, BVH_LEAF_MAX >> 1)) + 4);
    let nodeMinX = new Float64Array(cap), nodeMinY = new Float64Array(cap);
    let nodeMaxX = new Float64Array(cap), nodeMaxY = new Float64Array(cap);
    let nodeLeft = new Int32Array(cap), nodeRight = new Int32Array(cap);
    let nodeCount = 0;

    function growNodes() {
      cap *= 2;
      const growF = (a) => { const n = new Float64Array(cap); n.set(a); return n; };
      const growI = (a) => { const n = new Int32Array(cap); n.set(a); return n; };
      nodeMinX = growF(nodeMinX); nodeMinY = growF(nodeMinY);
      nodeMaxX = growF(nodeMaxX); nodeMaxY = growF(nodeMaxY);
      nodeLeft = growI(nodeLeft); nodeRight = growI(nodeRight);
    }

    function build(start, end) {
      if (nodeCount >= cap) growNodes();
      const id = nodeCount++;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      let cx0 = Infinity, cy0 = Infinity, cx1 = -Infinity, cy1 = -Infinity;
      for (let k = start; k < end; k++) {
        const s = perm[k];
        if (srcMinX[s] < x0) x0 = srcMinX[s]; if (srcMaxX[s] > x1) x1 = srcMaxX[s];
        if (srcMinY[s] < y0) y0 = srcMinY[s]; if (srcMaxY[s] > y1) y1 = srcMaxY[s];
        if (srcCx[s] < cx0) cx0 = srcCx[s]; if (srcCx[s] > cx1) cx1 = srcCx[s];
        if (srcCy[s] < cy0) cy0 = srcCy[s]; if (srcCy[s] > cy1) cy1 = srcCy[s];
      }
      nodeMinX[id] = x0; nodeMinY[id] = y0; nodeMaxX[id] = x1; nodeMaxY[id] = y1;
      const count = end - start;
      if (count <= BVH_LEAF_MAX) {
        nodeLeft[id] = -(start + 1);
        nodeRight[id] = count;
        return id;
      }
      const splitX = (cx1 - cx0) >= (cy1 - cy0);
      const midVal = splitX ? (cx0 + cx1) * 0.5 : (cy0 + cy1) * 0.5;
      const axis = splitX ? srcCx : srcCy;
      let left = start, right = end - 1;
      while (left <= right) {
        while (left <= right && axis[perm[left]] < midVal) left++;
        while (left <= right && axis[perm[right]] >= midVal) right--;
        if (left < right) {
          const t = perm[left]; perm[left] = perm[right]; perm[right] = t;
          left++; right--;
        }
      }
      let mid = left;
      if (mid === start || mid === end) mid = start + (count >> 1);
      const lChild = build(start, mid);
      const rChild = build(mid, end);
      nodeLeft[id] = lChild;
      nodeRight[id] = rChild;
      return id;
    }

    build(0, m);
    // Pack leaf arrays in final tree order for sequential L1-cache scans
    const order = new Int32Array(m);
    const bMinX = new Float64Array(m), bMinY = new Float64Array(m);
    const bMaxX = new Float64Array(m), bMaxY = new Float64Array(m);
    const p0x = new Float64Array(m), p0y = new Float64Array(m);
    for (let k = 0; k < m; k++) {
      const s = perm[k];
      const idx = rawIdx[s];
      order[k] = idx;
      bMinX[k] = srcMinX[s]; bMinY[k] = srcMinY[s];
      bMaxX[k] = srcMaxX[s]; bMaxY[k] = srcMaxY[s];
      const p0 = buildings[idx].ring[0];
      p0x[k] = p0.x; p0y[k] = p0.y;
    }
    return {
      order,
      bMinX, bMinY, bMaxX, bMaxY, p0x, p0y,
      nodeMinX, nodeMinY, nodeMaxX, nodeMaxY, nodeLeft, nodeRight,
    };
  }

  function bvhNodeGapSq(a, na, b, nb) {
    let dx = a.nodeMinX[na] - b.nodeMaxX[nb];
    if (dx < 0) { const dx2 = b.nodeMinX[nb] - a.nodeMaxX[na]; dx = dx2 > 0 ? dx2 : 0; }
    let dy = a.nodeMinY[na] - b.nodeMaxY[nb];
    if (dy < 0) { const dy2 = b.nodeMinY[nb] - a.nodeMaxY[na]; dy = dy2 > 0 ? dy2 : 0; }
    return dx * dx + dy * dy;
  }

  function bvhNodeMaxDistSq(a, na, b, nb) {
    const dx1 = a.nodeMaxX[na] - b.nodeMinX[nb], dx2 = b.nodeMaxX[nb] - a.nodeMinX[na];
    const mdx = dx1 > dx2 ? dx1 : dx2;
    const dy1 = a.nodeMaxY[na] - b.nodeMinY[nb], dy2 = b.nodeMaxY[nb] - a.nodeMinY[na];
    const mdy = dy1 > dy2 ? dy1 : dy2;
    return mdx * mdx + mdy * mdy;
  }

  // Exact predicate: does any building in A lie within `threshold` of any building in B?
  function bvhWithinDist(bvhA, bvhB, buildings, threshold) {
    if (!bvhA || !bvhB) return false;
    const threshMinus = Math.max(0, threshold - 1e-9);
    const threshPlus = threshold + 1e-9;
    const threshMinusSq = threshMinus * threshMinus;
    const threshPlusSq = threshPlus * threshPlus;
    const threshSureSq = Math.max(0, threshold - 1e-6) * Math.max(0, threshold - 1e-6);
    const threshScreenSq = (threshold + 1e-6) * (threshold + 1e-6);

    const rootGapSq = bvhNodeGapSq(bvhA, 0, bvhB, 0);
    if (rootGapSq > threshPlusSq) return false;
    if (bvhNodeMaxDistSq(bvhA, 0, bvhB, 0) <= threshMinusSq) return true;

    const stackA = [0], stackB = [0];
    while (stackA.length) {
      const na = stackA.pop(), nb = stackB.pop();
      if (bvhNodeGapSq(bvhA, na, bvhB, nb) > threshPlusSq) continue;
      if (bvhNodeMaxDistSq(bvhA, na, bvhB, nb) <= threshMinusSq) return true;
      const la = bvhA.nodeLeft[na], lb = bvhB.nodeLeft[nb];
      if (la < 0 && lb < 0) {
        const sA = -(la + 1), eA = sA + bvhA.nodeRight[na];
        const sB = -(lb + 1), eB = sB + bvhB.nodeRight[nb];
        for (let ia = sA; ia < eA; ia++) {
          const iMinX = bvhA.bMinX[ia], iMinY = bvhA.bMinY[ia];
          const iMaxX = bvhA.bMaxX[ia], iMaxY = bvhA.bMaxY[ia];
          const ix0 = bvhA.p0x[ia], iy0 = bvhA.p0y[ia];
          const bi = buildings[bvhA.order[ia]];
          for (let ib = sB; ib < eB; ib++) {
            let dx = iMinX - bvhB.bMaxX[ib];
            if (dx < 0) { const dx2 = bvhB.bMinX[ib] - iMaxX; dx = dx2 > 0 ? dx2 : 0; }
            const dxSq = dx * dx;
            if (dxSq > threshScreenSq) continue;
            let dy = iMinY - bvhB.bMaxY[ib];
            if (dy < 0) { const dy2 = bvhB.bMinY[ib] - iMaxY; dy = dy2 > 0 ? dy2 : 0; }
            const gapSq = dxSq + dy * dy;
            if (gapSq > threshScreenSq) continue;
            if (gapSq > threshSureSq && Math.hypot(dx, dy) > threshold) continue;
            const vx = ix0 - bvhB.p0x[ib], vy = iy0 - bvhB.p0y[ib];
            if (vx * vx + vy * vy <= threshMinusSq) return true;
            const bj = buildings[bvhB.order[ib]];
            if (ringDistLeq(bi.ring, bj.ring, bi.bbox, bj.bbox, threshold, threshMinusSq, threshPlusSq)) return true;
          }
        }
        continue;
      }
      // Split whichever node is internal and has larger extent
      const spanA = la < 0 ? -1 : (bvhA.nodeMaxX[na] - bvhA.nodeMinX[na]) + (bvhA.nodeMaxY[na] - bvhA.nodeMinY[na]);
      const spanB = lb < 0 ? -1 : (bvhB.nodeMaxX[nb] - bvhB.nodeMinX[nb]) + (bvhB.nodeMaxY[nb] - bvhB.nodeMinY[nb]);
      if (spanA >= spanB) {
        const c1 = la, c2 = bvhA.nodeRight[na];
        const g1 = bvhNodeGapSq(bvhA, c1, bvhB, nb);
        const g2 = bvhNodeGapSq(bvhA, c2, bvhB, nb);
        // Push farther first so closer pops first
        if (g1 <= g2) {
          if (g2 <= threshPlusSq) { stackA.push(c2); stackB.push(nb); }
          if (g1 <= threshPlusSq) { stackA.push(c1); stackB.push(nb); }
        } else {
          if (g1 <= threshPlusSq) { stackA.push(c1); stackB.push(nb); }
          if (g2 <= threshPlusSq) { stackA.push(c2); stackB.push(nb); }
        }
      } else {
        const c1 = lb, c2 = bvhB.nodeRight[nb];
        const g1 = bvhNodeGapSq(bvhA, na, bvhB, c1);
        const g2 = bvhNodeGapSq(bvhA, na, bvhB, c2);
        if (g1 <= g2) {
          if (g2 <= threshPlusSq) { stackA.push(na); stackB.push(c2); }
          if (g1 <= threshPlusSq) { stackA.push(na); stackB.push(c1); }
        } else {
          if (g1 <= threshPlusSq) { stackA.push(na); stackB.push(c1); }
          if (g2 <= threshPlusSq) { stackA.push(na); stackB.push(c2); }
        }
      }
    }
    return false;
  }

  // Exact minimum building-to-building distance between two clusters via best-first
  // dual-tree branch-and-bound. Returns Infinity if > upperBound.
  function bvhMinDist(bvhA, bvhB, buildings, upperBound) {
    if (!bvhA || !bvhB) return Infinity;
    const hasCap = upperBound < Infinity;
    let bestSq = hasCap ? (upperBound + 1e-9) * (upperBound + 1e-9) : Infinity;
    let bestExact = Infinity;
    let bestI = -1, bestJ = -1;

    const rootGap = bvhNodeGapSq(bvhA, 0, bvhB, 0);
    if (rootGap > bestSq) return Infinity;

    // Tiny binary min-heap on parallel arrays (distSq, nodeA, nodeB)
    const hDist = [rootGap], hA = [0], hB = [0];
    function heapPush(d, a, b) {
      let i = hDist.length;
      hDist.push(d); hA.push(a); hB.push(b);
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (hDist[p] <= d) break;
        hDist[i] = hDist[p]; hA[i] = hA[p]; hB[i] = hB[p];
        i = p;
      }
      hDist[i] = d; hA[i] = a; hB[i] = b;
    }

    while (hDist.length) {
      const lb = hDist[0];
      if (lb > bestSq) break;
      const na = hA[0], nb = hB[0];
      const lastD = hDist.pop(), lastA = hA.pop(), lastB = hB.pop();
      const len = hDist.length;
      if (len > 0) {
        let i = 0;
        while (true) {
          let l = (i << 1) + 1, r = l + 1, sm = i;
          if (l < len && hDist[l] < lastD) sm = l;
          if (r < len && hDist[r] < (sm === i ? lastD : hDist[sm])) sm = r;
          if (sm === i) break;
          hDist[i] = hDist[sm]; hA[i] = hA[sm]; hB[i] = hB[sm];
          i = sm;
        }
        hDist[i] = lastD; hA[i] = lastA; hB[i] = lastB;
      }

      const la = bvhA.nodeLeft[na], lbNode = bvhB.nodeLeft[nb];
      if (la < 0 && lbNode < 0) {
        const sA = -(la + 1), eA = sA + bvhA.nodeRight[na];
        const sB = -(lbNode + 1), eB = sB + bvhB.nodeRight[nb];
        for (let ia = sA; ia < eA; ia++) {
          const iMinX = bvhA.bMinX[ia], iMinY = bvhA.bMinY[ia];
          const iMaxX = bvhA.bMaxX[ia], iMaxY = bvhA.bMaxY[ia];
          const idxI = bvhA.order[ia];
          const bi = buildings[idxI];
          for (let ib = sB; ib < eB; ib++) {
            let dx = iMinX - bvhB.bMaxX[ib];
            if (dx < 0) { const dx2 = bvhB.bMinX[ib] - iMaxX; dx = dx2 > 0 ? dx2 : 0; }
            const dxSq = dx * dx;
            if (dxSq > bestSq) continue;
            let dy = iMinY - bvhB.bMaxY[ib];
            if (dy < 0) { const dy2 = bvhB.bMinY[ib] - iMaxY; dy = dy2 > 0 ? dy2 : 0; }
            if (dxSq + dy * dy > bestSq) continue;
            const idxJ = bvhB.order[ib];
            const bj = buildings[idxJ];
            const overlap = iMinX <= bvhB.bMaxX[ib] && bvhB.bMinX[ib] <= iMaxX && iMinY <= bvhB.bMaxY[ib] && bvhB.bMinY[ib] <= iMaxY;
            const d2 = ringDistSq(bi.ring, bj.ring, overlap, 0);
            if (d2 < bestSq || (bestI < 0 && d2 <= bestSq)) {
              const d = d2 === 0 ? 0 : Math.sqrt(d2);
              // 1e-9 m tolerance on the cap: the returned gap is re-measured below with the
              // original `ringDist`, so a pair sitting exactly on `upperBound` must not be
              // dropped by the squared fast path's last-ulp rounding.
              if (d <= upperBound + 1e-9 && d < bestExact) {
                bestExact = d;
                bestI = idxI;
                bestJ = idxJ;
                const capD = d + 1e-9;
                bestSq = capD * capD;
                if (d === 0) return 0;
              }
            }
          }
        }
        continue;
      }

      const spanA = la < 0 ? -1 : (bvhA.nodeMaxX[na] - bvhA.nodeMinX[na]) + (bvhA.nodeMaxY[na] - bvhA.nodeMinY[na]);
      const spanB = lbNode < 0 ? -1 : (bvhB.nodeMaxX[nb] - bvhB.nodeMinX[nb]) + (bvhB.nodeMaxY[nb] - bvhB.nodeMinY[nb]);
      if (spanA >= spanB) {
        const c1 = la, c2 = bvhA.nodeRight[na];
        const g1 = bvhNodeGapSq(bvhA, c1, bvhB, nb);
        const g2 = bvhNodeGapSq(bvhA, c2, bvhB, nb);
        if (g1 <= bestSq) heapPush(g1, c1, nb);
        if (g2 <= bestSq) heapPush(g2, c2, nb);
      } else {
        const c1 = lbNode, c2 = bvhB.nodeRight[nb];
        const g1 = bvhNodeGapSq(bvhA, na, bvhB, c1);
        const g2 = bvhNodeGapSq(bvhA, na, bvhB, c2);
        if (g1 <= bestSq) heapPush(g1, na, c1);
        if (g2 <= bestSq) heapPush(g2, na, c2);
      }
    }
    return bestI < 0 ? Infinity : ringDist(buildings[bestI].ring, buildings[bestJ].ring);
  }

  // ---------- Stage 2: city-to-city 141 1/3 merge (SA 398:5; reviewed city status) ----------
  function mergeCities(clusters, buildings, t2, minCityHouses, bvhCache) {
    const notes = [];
    const qualifies = (cluster) => cluster.qualifiesAsCity == null
      ? cluster.members.length >= minCityHouses : cluster.qualifiesAsCity;
    const uf = UnionFind(clusters.length);
    const grid = GridIndex(Math.max(t2, 50));
    const bvhs = bvhCache || new WeakMap();
    const bvhFor = (cluster) => {
      let bvh = bvhs.get(cluster);
      if (bvh === undefined) {
        bvh = buildClusterBVH(cluster, buildings);
        bvhs.set(cluster, bvh);
      }
      return bvh;
    };
    // Compositional exact minimum distance: dist(A union B, X) = min(dist(A, X), dist(B, X)),
    // so merged clusters from previous rounds reuse their source BVHs without rebuilding.
    const clusterMinDist = (cA, cB, upperBound) => {
      if (bboxGap(cA.bbox, cB.bbox) > upperBound) return Infinity;
      if (cA._sources || cB._sources) {
        const listA = cA._sources || [cA];
        const listB = cB._sources || [cB];
        let best = Infinity;
        for (let i = 0; i < listA.length; i++) {
          const sa = listA[i];
          const cap = best < upperBound ? best : upperBound;
          if (bboxGap(sa.bbox, cB.bbox) > cap) continue;
          for (let j = 0; j < listB.length; j++) {
            const sb = listB[j];
            const cap2 = best < upperBound ? best : upperBound;
            if (bboxGap(sa.bbox, sb.bbox) > cap2) continue;
            const d = clusterMinDist(sa, sb, cap2);
            if (d < best) { best = d; if (best === 0) return 0; }
          }
        }
        return best;
      }
      return bvhMinDist(bvhFor(cA), bvhFor(cB), buildings, upperBound);
    };
    for (let index = 0; index < clusters.length; index++) {
      if (qualifies(clusters[index])) grid.insert(index, clusters[index].bbox);
    }

    // A merge never creates a new shorter building-to-building gap: the distance from
    // (A union B) to C is min(distance(A,C), distance(B,C)). Therefore the halachic
    // transitive merge is exactly the connected components of the original qualifying
    // cities under the fixed 141 1/3-amah threshold. Check each spatial candidate once.
    for (let a = 0; a < clusters.length; a++) {
      if (!qualifies(clusters[a])) continue;
      for (const b of grid.query(expandRect(clusters[a].bbox, t2))) {
        if (b <= a || !qualifies(clusters[b])) continue;
        if (uf.find(a) === uf.find(b)) continue;
        if (bboxGap(clusters[a].bbox, clusters[b].bbox) > t2) continue;
        const gap = clusterMinDist(clusters[a], clusters[b], t2);
        if (gap <= t2) {
          uf.union(a, b);
          notes.push({ type: 'city-merge', gapM: gap });
        }
      }
    }

    const groups = new Map();
    for (let index = 0; index < clusters.length; index++) {
      const cluster = clusters[index];
      const root = qualifies(cluster) ? uf.find(index) : index;
      let grp = groups.get(root);
      if (!grp) { grp = []; groups.set(root, grp); }
      grp.push(cluster);
    }
    const mergedClusters = [...groups.values()].map((group) => {
      if (group.length === 1) return group[0];
      const members = group.flatMap((cluster) => cluster.members);
      const componentKeys = group.flatMap((cluster) => cluster.componentKeys);
      return {
        members,
        houseCount: group.reduce((sum, cluster) => sum + (cluster.houseCount == null ? cluster.members.length : cluster.houseCount), 0),
        bbox: group.reduce((box, cluster) => bboxUnion(box, cluster.bbox), group[0].bbox),
        key: `merged:${componentKeys.slice().sort().join('|')}`,
        qualifiesAsCity: true,
        qualificationSource: 'merged-qualified-cities',
        componentKeys,
        _sources: group,
      };
    });
    clusters.splice(0, clusters.length, ...mergedClusters);
    return notes;
  }

  // ---------- Stage 3: three-villages rule (SA 398:6-8 / SA HaRav 398:12) ----------
  // Middle village B is notionally lowered onto the line between outer A and C.  The
  // canonical real-polygon construction preserves B's projection on the A->C axis: its
  // projected interval must fit between the outer support intervals and leave no more than
  // 141 1/3 amos on either side.  B's actual footprint must also be <= 2000 amos from each
  // outer village.  There is deliberately no 4000-amah cap on A-C (SA HaRav 398:12).
  //
  // Every qualifying triple is evaluated against the same set of actual settlements in a
  // pass, and all of them are united (union-find) before the next pass. Taking the first
  // qualifying triple made the result depend on input order whenever two middle villages
  // both fit between the same outers (rev. 17).
  function threeVillages(clusters, buildings, settings, gapCache) {
    const t2 = AMOS.JOIN2 * settings.amahM;
    const techum = AMOS.TECHUM * settings.amahM;
    const warnings = [];
    const cache = gapCache || { within: new WeakMap(), exact: new WeakMap(), bvhs: new WeakMap(), hulls: new WeakMap(), flatHulls: new WeakMap() };
    if (!cache.bvhs) cache.bvhs = new WeakMap();
    if (!cache.exact) cache.exact = new WeakMap();
    if (!cache.hulls) cache.hulls = new WeakMap();
    if (!cache.flatHulls) cache.flatHulls = new WeakMap();
    const clusterBVH = (cluster) => {
      let bvh = cache.bvhs.get(cluster);
      if (bvh === undefined) {
        bvh = buildClusterBVH(cluster, buildings);
        cache.bvhs.set(cluster, bvh);
      }
      return bvh;
    };
    const exactGap = (A, B) => {
      let row = cache.exact.get(A);
      if (!row) { row = new Map(); cache.exact.set(A, row); }
      const hit = row.get(B);
      if (hit !== undefined) return hit;
      let d;
      if (A._sources || B._sources) {
        // Compositional exact gap: dist(union A_i, union B_j) = min dist(A_i, B_j)
        // Reuses cached source BVHs and pairwise gaps without ever rebuilding giant merged BVHs.
        const listA = A._sources || [A];
        const listB = B._sources || [B];
        let best = Infinity;
        for (let i = 0; i < listA.length; i++) {
          const sa = listA[i];
          if (bboxGap(sa.bbox, B.bbox) >= best) continue;
          for (let j = 0; j < listB.length; j++) {
            const sb = listB[j];
            if (bboxGap(sa.bbox, sb.bbox) >= best) continue;
            const g = exactGap(sa, sb);
            if (g < best) { best = g; if (best === 0) break; }
          }
          if (best === 0) break;
        }
        d = best;
      } else {
        d = bvhMinDist(clusterBVH(A), clusterBVH(B), buildings, Infinity);
      }
      row.set(B, d);
      let back = cache.exact.get(B);
      if (!back) { back = new Map(); cache.exact.set(B, back); }
      back.set(A, d);
      return d;
    };
    const isNear = (A, B) => {
      let row = cache.within.get(A);
      if (!row) { row = new Map(); cache.within.set(A, row); }
      const hit = row.get(B);
      if (hit !== undefined) return hit;
      let near = false;
      if (bboxGap(A.bbox, B.bbox) <= techum) {
        if (A._sources || B._sources) {
          // Compositional exactness: near(union A_i, union B_j) <=> exists (i, j) near(A_i, B_j)
          const listA = A._sources || [A];
          const listB = B._sources || [B];
          outer: for (let i = 0; i < listA.length; i++) {
            const sa = listA[i];
            if (bboxGap(sa.bbox, B.bbox) > techum) continue;
            for (let j = 0; j < listB.length; j++) {
              const sb = listB[j];
              if (bboxGap(sa.bbox, sb.bbox) > techum) continue;
              if (isNear(sa, sb)) { near = true; break outer; }
            }
          }
        } else {
          near = bvhWithinDist(clusterBVH(A), clusterBVH(B), buildings, techum);
        }
      }
      row.set(B, near);
      let back = cache.within.get(B);
      if (!back) { back = new Map(); cache.within.set(B, back); }
      back.set(A, near);
      return near;
    };
    const getClusterHullLocal = (cluster) => {
      let hull = cache.hulls.get(cluster);
      if (!hull) {
        if (cluster._sources) {
          // Conv(union G_i) === Conv(union Conv(G_i))
          const pts = [];
          for (let i = 0; i < cluster._sources.length; i++) {
            const h = getClusterHullLocal(cluster._sources[i]);
            for (let k = 0; k < h.length; k++) pts.push(h[k]);
          }
          hull = convexHull(pts);
        } else {
          hull = convexHullFromCluster(cluster, buildings);
        }
        cache.hulls.set(cluster, hull);
      }
      return hull;
    };
    const clusterFlatHull = (cluster) => {
      let fh = cache.flatHulls.get(cluster);
      if (!fh) {
        const hull = getClusterHullLocal(cluster);
        const n = hull.length;
        const hx = new Float64Array(n), hy = new Float64Array(n);
        for (let k = 0; k < n; k++) { hx[k] = hull[k].x; hy[k] = hull[k].y; }
        fh = { n, hx, hy };
        cache.flatHulls.set(cluster, fh);
      }
      return fh;
    };
    const byKey = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
    let acted = true;
    while (acted) {
      acted = false;
      cache.round = (cache.round || 0) + 1;
      const candidates = [];
      for (let i = 0; i < clusters.length; i++) {
        const cl = clusters[i];
        const q = cl.qualifiesAsCity == null ? cl.members.length >= settings.minCityHouses : cl.qualifiesAsCity;
        if (q) candidates.push({ cl, i });
      }
      if (candidates.length < 3) break;
      const cityGrid = GridIndex(Math.max(techum, 100));
      for (let k = 0; k < candidates.length; k++) cityGrid.insert(candidates[k].i, candidates[k].cl.bbox);
      const outerSupports = new Map(); // numeric key (a * nClusters + c) -> { aMax, cMin }
      const nClusters = clusters.length;
      const found = [];
      for (let bi = 0; bi < candidates.length; bi++) {
        const b = candidates[bi].i, B = candidates[bi].cl;
        const nearby = [];
        for (const i of cityGrid.query(expandRect(B.bbox, techum))) {
          if (i === b) continue;
          if (isNear(clusters[i], B)) nearby.push(i);
        }
        if (nearby.length < 2) continue;
        // The outer pair is oriented by stable cluster key, never by input position.
        nearby.sort((x, y) => byKey(clusters[x].key, clusters[y].key) || x - y);
        const bDiag = Math.hypot(B.bbox.maxX - B.bbox.minX, B.bbox.maxY - B.bbox.minY);
        const outerGapLimit = 2 * t2 + bDiag + 1e-6;
        let bFH = null;
        for (let ai = 0; ai < nearby.length; ai++) {
          const a = nearby[ai], A = clusters[a];
          const acx = (A.bbox.minX + A.bbox.maxX) * 0.5, acy = (A.bbox.minY + A.bbox.maxY) * 0.5;
          const ahw = (A.bbox.maxX - A.bbox.minX) * 0.5, ahh = (A.bbox.maxY - A.bbox.minY) * 0.5;
          for (let ci = ai + 1; ci < nearby.length; ci++) {
            const c = nearby[ci], C = clusters[c];
            const ccx = (C.bbox.minX + C.bbox.maxX) * 0.5, ccy = (C.bbox.minY + C.bbox.maxY) * 0.5;
            const ux = ccx - acx, uy = ccy - acy;
            const ulen = Math.hypot(ux, uy) || 1;
            const nx = ux / ulen, ny = uy / ulen;
            const anx = nx < 0 ? -nx : nx, any = ny < 0 ? -ny : ny;
            const chw = (C.bbox.maxX - C.bbox.minX) * 0.5, chh = (C.bbox.maxY - C.bbox.minY) * 0.5;
            const outerGapLowerBound = (ccx * nx + ccy * ny - (chw * anx + chh * any)) -
              (acx * nx + acy * ny + (ahw * anx + ahh * any));
            if (outerGapLowerBound > outerGapLimit) continue;
            const pairKey = a * nClusters + c;
            let outer = outerSupports.get(pairKey);
            if (!outer) {
              const aFH = clusterFlatHull(A);
              let aMax = -Infinity;
              for (let k = 0; k < aFH.n; k++) {
                const pr = aFH.hx[k] * nx + aFH.hy[k] * ny;
                if (pr > aMax) aMax = pr;
              }
              const cFH = clusterFlatHull(C);
              let cMin = Infinity;
              for (let k = 0; k < cFH.n; k++) {
                const pr = cFH.hx[k] * nx + cFH.hy[k] * ny;
                if (pr < cMin) cMin = pr;
              }
              outer = { aMax, cMin };
              outerSupports.set(pairKey, outer);
            }
            const aMax = outer.aMax, cMin = outer.cMin;
            const outerGap = cMin - aMax;
            if (outerGap < 0 || outerGap > outerGapLimit) continue;
            if (!bFH) bFH = clusterFlatHull(B);
            let bMin = Infinity, bMax = -Infinity;
            for (let k = 0; k < bFH.n; k++) {
              const pr = bFH.hx[k] * nx + bFH.hy[k] * ny;
              if (pr < bMin) bMin = pr;
              if (pr > bMax) bMax = pr;
            }
            const bWidth = bMax - bMin;
            const leftGap = bMin - aMax;
            const rightGap = cMin - bMax;
            if (bWidth <= outerGap &&
                leftGap >= 0 && rightGap >= 0 && leftGap <= t2 && rightGap <= t2) {
              found.push({ a, b, c, nx, ny, outerGap, middleWidth: bWidth, leftGap, rightGap });
            }
          }
        }
      }
      if (!found.length) break;
      for (let fi = 0; fi < found.length; fi++) {
        const t = found[fi];
        t._sortKey = clusters[t.b].key + '|' + clusters[t.a].key + '|' + clusters[t.c].key;
      }
      found.sort((x, y) => byKey(x._sortKey, y._sortKey));
      const uf = UnionFind(clusters.length);
      for (let fi = 0; fi < found.length; fi++) {
        const t = found[fi];
        const A = clusters[t.a], B = clusters[t.b], C = clusters[t.c];
        uf.union(t.a, t.b); uf.union(t.b, t.c);
        warnings.push({
          type: 'three-villages',
          round: cache.round,
          text: 'Three-villages rule (SA HaRav 398:12) merged three settlements using the disclosed outer-center lowering axis; confirm the axis if an irregular outline makes another placement material.',
          middleComponentKeys: [...B.componentKeys],
          outerComponentKeys: [A.componentKeys, C.componentKeys].map((keys) => [...keys]),
          axis: { x: t.nx, y: t.ny },
          actualMiddleGapsM: {
            toFirstOuter: exactGap(A, B),
            toSecondOuter: exactGap(B, C),
          },
          projectedPlacementM: {
            outerGap: t.outerGap, middleWidth: t.middleWidth, leftGap: t.leftGap, rightGap: t.rightGap,
            outerDistance: exactGap(A, C),
          },
        });
      }
      const groups = new Map();
      for (let index = 0; index < clusters.length; index++) {
        const root = uf.find(index);
        let grp = groups.get(root);
        if (!grp) { grp = []; groups.set(root, grp); }
        grp.push(clusters[index]);
      }
      const untouched = [], merged = [];
      for (const group of groups.values()) {
        if (group.length === 1) { untouched.push(group[0]); continue; }
        group.sort((x, y) => byKey(x.key, y.key));
        const componentKeys = group.flatMap((cluster) => cluster.componentKeys);
        merged.push({
          members: group.flatMap((cluster) => cluster.members),
          houseCount: group.reduce((sum, cluster) => sum +
            (cluster.houseCount == null ? cluster.members.length : cluster.houseCount), 0),
          bbox: group.slice(1).reduce((box, cluster) => bboxUnion(box, cluster.bbox), { ...group[0].bbox }),
          key: `three:${componentKeys.slice().sort().join('|')}`,
          qualifiesAsCity: true,
          qualificationSource: 'three-villages',
          componentKeys,
          _sources: group,
        });
      }
      merged.sort((x, y) => byKey(x.key, y.key));
      clusters.splice(0, clusters.length, ...untouched, ...merged);
      acted = true;
    }
    return warnings;
  }

  // The area a no-fill pocket removes from the starting city. It is the union of the
  // pocket's own empty cells (never their bounding box, which can swallow houses that
  // reach into the pocket), merged into a few rectangles. Each rectangle then grows back
  // toward the houses: the empty cells stop JOIN short of every building, but an unfilled
  // bow is measured from its houses (SA 398:4). A side stops at the nearest building in its
  // span, so the city edge follows the outermost houses there.
  function pocketMask(cells, nx, cw, ch, rect, buildingBoxes, join) {
    const rows = new Map();
    for (let ci = 0; ci < cells.length; ci++) {
      const cell = cells[ci];
      const cx = cell % nx, cy = (cell / nx) | 0;
      let row = rows.get(cy);
      if (!row) { row = []; rows.set(cy, row); }
      row.push(cx);
    }
    const rects = [];
    let open = new Map();
    for (const cy of [...rows.keys()].sort((a, b) => a - b)) {
      const xs = rows.get(cy).sort((a, b) => a - b), runs = [];
      for (let k = 0; k < xs.length; k++) {
        const x = xs[k];
        const last = runs[runs.length - 1];
        if (last && x === last[1] + 1) last[1] = x; else runs.push([x, x]);
      }
      const next = new Map();
      for (let k = 0; k < runs.length; k++) {
        const x0 = runs[k][0], x1 = runs[k][1];
        const key = `${x0}:${x1}`, prev = open.get(key);
        if (prev && prev.maxCY === cy - 1) { prev.maxCY = cy; next.set(key, prev); open.delete(key); }
        else next.set(key, { x0, x1, minCY: cy, maxCY: cy });
      }
      for (const done of open.values()) rects.push(done);
      open = next;
    }
    for (const done of open.values()) rects.push(done);
    const reach = join + Math.max(cw, ch);
    const outRects = new Array(rects.length);
    for (let k = 0; k < rects.length; k++) {
      const { x0, x1, minCY, maxCY } = rects[k];
      outRects[k] = {
        minX: rect.minX + x0 * cw, maxX: rect.minX + (x1 + 1) * cw,
        minY: rect.minY + minCY * ch, maxY: rect.minY + (maxCY + 1) * ch,
      };
    }
    const isFlat = !Array.isArray(buildingBoxes);
    const nBoxes = buildingBoxes.length;
    if (nBoxes > 64 && outRects.length >= 2) {
      // Flat CSR grid over the city rect so each side growth only inspects buildings
      // in the narrow strip [side - reach, side] rather than scanning all city buildings.
      const gnx = nx;
      const gny = Math.max(1, Math.round((rect.maxY - rect.minY) / ch));
      const invCW = 1 / cw, invCH = 1 / ch;
      const rMinX = rect.minX, rMinY = rect.minY;
      const totalC = gnx * gny;
      const counts = new Int32Array(totalC);
      let bMinX, bMinY, bMaxX, bMaxY;
      if (isFlat) {
        bMinX = buildingBoxes.minX; bMinY = buildingBoxes.minY;
        bMaxX = buildingBoxes.maxX; bMaxY = buildingBoxes.maxY;
      } else {
        bMinX = new Float64Array(nBoxes); bMinY = new Float64Array(nBoxes);
        bMaxX = new Float64Array(nBoxes); bMaxY = new Float64Array(nBoxes);
        for (let i = 0; i < nBoxes; i++) {
          const b = buildingBoxes[i];
          bMinX[i] = b.minX; bMinY[i] = b.minY; bMaxX[i] = b.maxX; bMaxY[i] = b.maxY;
        }
      }
      let totalEnt = 0;
      for (let i = 0; i < nBoxes; i++) {
        let x0 = Math.floor((bMinX[i] - rMinX) * invCW);
        let x1 = Math.floor((bMaxX[i] - rMinX) * invCW);
        let y0 = Math.floor((bMinY[i] - rMinY) * invCH);
        let y1 = Math.floor((bMaxY[i] - rMinY) * invCH);
        if (x0 < 0) x0 = 0; if (x1 >= gnx) x1 = gnx - 1;
        if (y0 < 0) y0 = 0; if (y1 >= gny) y1 = gny - 1;
        for (let cy = y0; cy <= y1; cy++) {
          const row = cy * gnx;
          for (let cx = x0; cx <= x1; cx++) { counts[row + cx]++; totalEnt++; }
        }
      }
      const offsets = new Int32Array(totalC + 1);
      for (let c = 0; c < totalC; c++) offsets[c + 1] = offsets[c] + counts[c];
      const cur = offsets.subarray(0, totalC).slice();
      const items = new Int32Array(totalEnt);
      for (let i = 0; i < nBoxes; i++) {
        let x0 = Math.floor((bMinX[i] - rMinX) * invCW);
        let x1 = Math.floor((bMaxX[i] - rMinX) * invCW);
        let y0 = Math.floor((bMinY[i] - rMinY) * invCH);
        let y1 = Math.floor((bMaxY[i] - rMinY) * invCH);
        if (x0 < 0) x0 = 0; if (x1 >= gnx) x1 = gnx - 1;
        if (y0 < 0) y0 = 0; if (y1 >= gny) y1 = gny - 1;
        for (let cy = y0; cy <= y1; cy++) {
          const row = cy * gnx;
          for (let cx = x0; cx <= x1; cx++) items[cur[row + cx]++] = i;
        }
      }
      if (isFlat) {
      const fMinX = buildingBoxes.minX, fMinY = buildingBoxes.minY;
      const fMaxX = buildingBoxes.maxX, fMaxY = buildingBoxes.maxY;
      for (let k = 0; k < outRects.length; k++) {
        const r = outRects[k];
        let edge = Math.max(rect.minX, r.minX - reach);
        for (let i = 0; i < nBoxes; i++) {
          if (fMaxX[i] <= r.minX && fMinY[i] < r.maxY && r.minY < fMaxY[i] && fMaxX[i] > edge) edge = fMaxX[i];
        }
        r.minX = edge;
        edge = Math.min(rect.maxX, r.maxX + reach);
        for (let i = 0; i < nBoxes; i++) {
          if (fMinX[i] >= r.maxX && fMinY[i] < r.maxY && r.minY < fMaxY[i] && fMinX[i] < edge) edge = fMinX[i];
        }
        r.maxX = edge;
        edge = Math.max(rect.minY, r.minY - reach);
        for (let i = 0; i < nBoxes; i++) {
          if (fMaxY[i] <= r.minY && fMinX[i] < r.maxX && r.minX < fMaxX[i] && fMaxY[i] > edge) edge = fMaxY[i];
        }
        r.minY = edge;
        edge = Math.min(rect.maxY, r.maxY + reach);
        for (let i = 0; i < nBoxes; i++) {
          if (fMinY[i] >= r.maxY && fMinX[i] < r.maxX && r.minX < fMaxX[i] && fMinY[i] < edge) edge = fMinY[i];
        }
        r.maxY = edge;
      }
      return outRects;
    }
    for (let k = 0; k < outRects.length; k++) {
        const r = outRects[k];
        // Left growth: [max(rect.minX, r.minX - reach), r.minX] x [r.minY, r.maxY]
        let edge = Math.max(rect.minX, r.minX - reach);
        let gx0 = Math.floor((edge - rMinX) * invCW), gx1 = Math.floor((r.minX - rMinX) * invCW);
        let gy0 = Math.floor((r.minY - rMinY) * invCH), gy1 = Math.floor((r.maxY - rMinY) * invCH);
        if (gx0 < 0) gx0 = 0; if (gx1 >= gnx) gx1 = gnx - 1;
        if (gy0 < 0) gy0 = 0; if (gy1 >= gny) gy1 = gny - 1;
        for (let cy = gy0; cy <= gy1; cy++) {
          const row = cy * gnx;
          for (let cx = gx0; cx <= gx1; cx++) {
            const c = row + cx;
            for (let p = offsets[c], pe = offsets[c + 1]; p < pe; p++) {
              const i = items[p];
              if (bMaxX[i] <= r.minX && bMinY[i] < r.maxY && r.minY < bMaxY[i] && bMaxX[i] > edge) edge = bMaxX[i];
            }
          }
        }
        r.minX = edge;
        // Right growth: [r.maxX, min(rect.maxX, r.maxX + reach)] x [r.minY, r.maxY]
        edge = Math.min(rect.maxX, r.maxX + reach);
        gx0 = Math.floor((r.maxX - rMinX) * invCW); gx1 = Math.floor((edge - rMinX) * invCW);
        if (gx0 < 0) gx0 = 0; if (gx1 >= gnx) gx1 = gnx - 1;
        for (let cy = gy0; cy <= gy1; cy++) {
          const row = cy * gnx;
          for (let cx = gx0; cx <= gx1; cx++) {
            const c = row + cx;
            for (let p = offsets[c], pe = offsets[c + 1]; p < pe; p++) {
              const i = items[p];
              if (bMinX[i] >= r.maxX && bMinY[i] < r.maxY && r.minY < bMaxY[i] && bMinX[i] < edge) edge = bMinX[i];
            }
          }
        }
        r.maxX = edge;
        // Bottom growth: [r.minX, r.maxX] x [max(rect.minY, r.minY - reach), r.minY]
        edge = Math.max(rect.minY, r.minY - reach);
        gx0 = Math.floor((r.minX - rMinX) * invCW); gx1 = Math.floor((r.maxX - rMinX) * invCW);
        gy0 = Math.floor((edge - rMinY) * invCH); gy1 = Math.floor((r.minY - rMinY) * invCH);
        if (gx0 < 0) gx0 = 0; if (gx1 >= gnx) gx1 = gnx - 1;
        if (gy0 < 0) gy0 = 0; if (gy1 >= gny) gy1 = gny - 1;
        for (let cy = gy0; cy <= gy1; cy++) {
          const row = cy * gnx;
          for (let cx = gx0; cx <= gx1; cx++) {
            const c = row + cx;
            for (let p = offsets[c], pe = offsets[c + 1]; p < pe; p++) {
              const i = items[p];
              if (bMaxY[i] <= r.minY && bMinX[i] < r.maxX && r.minX < bMaxX[i] && bMaxY[i] > edge) edge = bMaxY[i];
            }
          }
        }
        r.minY = edge;
        // Top growth: [r.minX, r.maxX] x [r.maxY, min(rect.maxY, r.maxY + reach)]
        edge = Math.min(rect.maxY, r.maxY + reach);
        gy0 = Math.floor((r.maxY - rMinY) * invCH); gy1 = Math.floor((edge - rMinY) * invCH);
        if (gy0 < 0) gy0 = 0; if (gy1 >= gny) gy1 = gny - 1;
        for (let cy = gy0; cy <= gy1; cy++) {
          const row = cy * gnx;
          for (let cx = gx0; cx <= gx1; cx++) {
            const c = row + cx;
            for (let p = offsets[c], pe = offsets[c + 1]; p < pe; p++) {
              const i = items[p];
              if (bMinY[i] >= r.maxY && bMinX[i] < r.maxX && r.minX < bMaxX[i] && bMinY[i] < edge) edge = bMinY[i];
            }
          }
        }
        r.maxY = edge;
      }
      return outRects;
    }
    if (isFlat) {
      const fMinX = buildingBoxes.minX, fMinY = buildingBoxes.minY;
      const fMaxX = buildingBoxes.maxX, fMaxY = buildingBoxes.maxY;
      for (let k = 0; k < outRects.length; k++) {
        const r = outRects[k];
        let edge = Math.max(rect.minX, r.minX - reach);
        for (let i = 0; i < nBoxes; i++) {
          if (fMaxX[i] <= r.minX && fMinY[i] < r.maxY && r.minY < fMaxY[i] && fMaxX[i] > edge) edge = fMaxX[i];
        }
        r.minX = edge;
        edge = Math.min(rect.maxX, r.maxX + reach);
        for (let i = 0; i < nBoxes; i++) {
          if (fMinX[i] >= r.maxX && fMinY[i] < r.maxY && r.minY < fMaxY[i] && fMinX[i] < edge) edge = fMinX[i];
        }
        r.maxX = edge;
        edge = Math.max(rect.minY, r.minY - reach);
        for (let i = 0; i < nBoxes; i++) {
          if (fMaxY[i] <= r.minY && fMinX[i] < r.maxX && r.minX < fMaxX[i] && fMaxY[i] > edge) edge = fMaxY[i];
        }
        r.minY = edge;
        edge = Math.min(rect.maxY, r.maxY + reach);
        for (let i = 0; i < nBoxes; i++) {
          if (fMinY[i] >= r.maxY && fMinX[i] < r.maxX && r.minX < fMaxX[i] && fMinY[i] < edge) edge = fMinY[i];
        }
        r.maxY = edge;
      }
      return outRects;
    }
    for (let k = 0; k < outRects.length; k++) {
      const r = outRects[k];
      let edge = Math.max(rect.minX, r.minX - reach);
      for (let i = 0; i < nBoxes; i++) {
        const b = buildingBoxes[i];
        if (b.maxX <= r.minX && b.minY < r.maxY && r.minY < b.maxY && b.maxX > edge) edge = b.maxX;
      }
      r.minX = edge;
      edge = Math.min(rect.maxX, r.maxX + reach);
      for (let i = 0; i < nBoxes; i++) {
        const b = buildingBoxes[i];
        if (b.minX >= r.maxX && b.minY < r.maxY && r.minY < b.maxY && b.minX < edge) edge = b.minX;
      }
      r.maxX = edge;
      edge = Math.max(rect.minY, r.minY - reach);
      for (let i = 0; i < nBoxes; i++) {
        const b = buildingBoxes[i];
        if (b.maxY <= r.minY && b.minX < r.maxX && r.minX < b.maxX && b.maxY > edge) edge = b.maxY;
      }
      r.minY = edge;
      edge = Math.min(rect.maxY, r.maxY + reach);
      for (let i = 0; i < nBoxes; i++) {
        const b = buildingBoxes[i];
        if (b.minY >= r.maxY && b.minX < r.maxX && r.minX < b.maxX && b.minY < edge) edge = b.minY;
      }
      r.maxY = edge;
    }
    return outRects;
  }

  // ---------- Stage 4: bow / enclosed-hole review geometry ----------
  // Grid over the city rect; cells covered = within JOIN of a building bbox. Empty
  // connected regions touching the rect border whose span >= 4000 amos raise a warning
  // (SA 398:3: a bow with endpoints >= 4000 amos apart is NOT simply filled).
  function concavityWarnings(cluster, buildings, settings, precomputedBoxes) {
    const rect = cluster.bbox;
    const bow = AMOS.BOW * settings.amahM;
    const join = AMOS.JOIN * settings.amahM;
    const W = rect.maxX - rect.minX, H = rect.maxY - rect.minY;
    if (W < bow && H < bow) return []; // whole city smaller than 4000 amos — nothing to flag
    const nx = Math.min(96, Math.max(8, Math.ceil(W / join)));
    const ny = Math.min(96, Math.max(8, Math.ceil(H / join)));
    const cw = W / nx, ch = H / ny;
    const invCW = 1 / cw, invCH = 1 / ch;
    const totalCells = nx * ny;
    const covered = new Uint8Array(totalCells);
    const members = cluster.members;
    const rectMinX = rect.minX, rectMinY = rect.minY;
    const flat = precomputedBoxes && !Array.isArray(precomputedBoxes) ? precomputedBoxes : null;
    const boxes = precomputedBoxes && Array.isArray(precomputedBoxes) ? precomputedBoxes : null;
    const count = flat ? flat.length : (boxes ? boxes.length : members.length);
    if (flat) {
      const fMinX = flat.minX, fMinY = flat.minY, fMaxX = flat.maxX, fMaxY = flat.maxY;
      for (let k = 0; k < count; k++) {
        let x0 = Math.floor((fMinX[k] - join - rectMinX) * invCW);
        let x1 = Math.floor((fMaxX[k] + join - rectMinX) * invCW);
        let y0 = Math.floor((fMinY[k] - join - rectMinY) * invCH);
        let y1 = Math.floor((fMaxY[k] + join - rectMinY) * invCH);
        if (x0 < 0) x0 = 0; if (x1 >= nx) x1 = nx - 1;
        if (y0 < 0) y0 = 0; if (y1 >= ny) y1 = ny - 1;
        for (let cy = y0; cy <= y1; cy++) {
          const row = cy * nx;
          for (let cx = x0; cx <= x1; cx++) covered[row + cx] = 1;
        }
      }
    } else {
      for (let k = 0; k < count; k++) {
        const bb = boxes ? boxes[k] : buildings[members[k]].bbox;
        let x0 = Math.floor((bb.minX - join - rectMinX) * invCW);
        let x1 = Math.floor((bb.maxX + join - rectMinX) * invCW);
        let y0 = Math.floor((bb.minY - join - rectMinY) * invCH);
        let y1 = Math.floor((bb.maxY + join - rectMinY) * invCH);
        if (x0 < 0) x0 = 0; if (x1 >= nx) x1 = nx - 1;
        if (y0 < 0) y0 = 0; if (y1 >= ny) y1 = ny - 1;
        for (let cy = y0; cy <= y1; cy++) {
          const row = cy * nx;
          for (let cx = x0; cx <= x1; cx++) covered[row + cx] = 1;
        }
      }
    }
    const seen = new Uint8Array(totalCells);
    const warnings = [];
    let memberBoxes = flat || boxes;
    const maxGrowth = 2 * (join + Math.max(cw, ch));
    for (let start = 0; start < totalCells; start++) {
      if (covered[start] || seen[start]) continue;
      // BFS over the empty region
      const stack = [start];
      seen[start] = 1;
      let minCX = Infinity, maxCX = -Infinity, minCY = Infinity, maxCY = -Infinity, touchesBorder = false;
      const cells = [];
      while (stack.length) {
        const cell = stack.pop();
        cells.push(cell);
        const cx = cell % nx, cy = (cell / nx) | 0;
        if (cx === 0 || cy === 0 || cx === nx - 1 || cy === ny - 1) touchesBorder = true;
        if (cx < minCX) minCX = cx; if (cx > maxCX) maxCX = cx;
        if (cy < minCY) minCY = cy; if (cy > maxCY) maxCY = cy;
        if (cx > 0) { const nb = cell - 1; if (!covered[nb] && !seen[nb]) { seen[nb] = 1; stack.push(nb); } }
        if (cx + 1 < nx) { const nb = cell + 1; if (!covered[nb] && !seen[nb]) { seen[nb] = 1; stack.push(nb); } }
        if (cy > 0) { const nb = cell - nx; if (!covered[nb] && !seen[nb]) { seen[nb] = 1; stack.push(nb); } }
        if (cy + 1 < ny) { const nb = cell + nx; if (!covered[nb] && !seen[nb]) { seen[nb] = 1; stack.push(nb); } }
      }
      const cellSpanX = (maxCX - minCX + 1) * cw, cellSpanY = (maxCY - minCY + 1) * ch;
      const couldBeLarge = touchesBorder
        ? Math.max(cellSpanX, cellSpanY) + maxGrowth >= bow
        : cellSpanX + maxGrowth >= bow && cellSpanY + maxGrowth >= bow;
      if (!couldBeLarge) continue;
      if (!memberBoxes) {
        memberBoxes = new Array(members.length);
        for (let k = 0; k < members.length; k++) memberBoxes[k] = buildings[members[k]].bbox;
      }
      const maskRects = pocketMask(cells, nx, cw, ch, rect, memberBoxes, join);
      const extent = maskRects.reduce((box, r) => bboxUnion(box, r), maskRects[0]);
      const spanX = extent.maxX - extent.minX, spanY = extent.maxY - extent.minY;
      const isLargeBow = touchesBorder && Math.max(spanX, spanY) >= bow;
      const isLargeHole = !touchesBorder && spanX >= bow && spanY >= bow;
      if (isLargeBow || isLargeHole) {
        const region = {
          minX: rectMinX + minCX * cw, maxX: rectMinX + (maxCX + 1) * cw,
          minY: rectMinY + minCY * ch, maxY: rectMinY + (maxCY + 1) * ch,
        };
        const kind = isLargeHole ? 'hole' : 'bow';
        const reviewKey = `${kind}:${[region.minX, region.minY, region.maxX, region.maxY]
          .map((value) => Math.round(value / Math.max(1, join))).join(':')}`;
        const savedReview = settings.concavityReviews && settings.concavityReviews[reviewKey];
        const endpoints = savedReview && Array.isArray(savedReview.endpoints) &&
          savedReview.endpoints.length === 2 && savedReview.endpoints.every((p) =>
            p && Number.isFinite(p.x) && Number.isFinite(p.y))
          ? savedReview.endpoints.map((p) => ({ x: p.x, y: p.y }))
          : null;
        const mouthM = Math.max(spanX, spanY), depthM = Math.min(spanX, spanY);
        warnings.push({
          type: isLargeHole ? 'large-interior-hole' : 'large-concavity',
          shapeKind: kind,
          reviewKey,
          reviewerEndpoints: endpoints,
          reviewStatus: isLargeHole ? 'policy-applied' : endpoints ? 'endpoints-confirmed' : 'provisional-no-fill-needs-endpoints',
          mouthM,
          depthM,
          text: isLargeHole
            ? 'A wholly enclosed empty area is at least 4000 amos in both governing axes. The default includes it (Beit Yitzchok / R’ Shulem Weiss); the strict exclusion setting follows Zichron Yosef / R’ Pesach Falk.'
            : 'A material bow/L pocket reaches 4000 amos. Until a reviewer confirms its endpoints, the app uses a provisional no-fill boundary instead of silently granting the pocket.',
          region,
          maskRects,
        });
      }
    }
    return warnings;
  }

  // ---------- Full pipeline ----------
  // A result may contain several rectangular regions. This is required for the
  // R' Shlomo Miller overlap approach and for a no-fill bow/L pocket; flattening
  // those cases into one bounding rectangle would create an area no posek granted.
  function runPipeline(buildings, settings, pin) {
    const clock = () => typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    const engineStarted = clock(), stageTimings = {};
    let stageStarted = engineStarted;
    const markStage = (name) => { const ended = clock(); stageTimings[name] = ended - stageStarted; stageStarted = ended; };
    const warnings = [];
    const joinM = AMOS.JOIN * settings.amahM, t2 = AMOS.JOIN2 * settings.amahM;
    const techumM = AMOS.TECHUM * settings.amahM, karpefM = AMOS.KARPEF * settings.amahM;
    const overlapPolicy = settings.overlapPolicy || (settings.overlapMerge ? 'join-redraw' : 'no-join');
    const largeHolePolicy = settings.largeHolePolicy || 'include-with-warning';
    const bowPolicy = settings.bowPolicy || 'rema-majority';

    const angle = ((settings.squaringAngleDeg || 0) * Math.PI) / 180;
    const pointAngle = ((settings.pointRotationDeg || 0) * Math.PI) / 180;
    const rot = (p) => angle === 0 ? ({ x: p.x, y: p.y }) : ({
      x: p.x * Math.cos(-angle) - p.y * Math.sin(-angle),
      y: p.x * Math.sin(-angle) + p.y * Math.cos(-angle),
    });
    const unrot = (p) => angle === 0 ? ({ x: p.x, y: p.y }) : ({
      x: p.x * Math.cos(angle) - p.y * Math.sin(angle),
      y: p.x * Math.sin(angle) + p.y * Math.cos(angle),
    });
    const work = angle === 0 ? buildings : buildings.map((building) => {
      const ring = building.ring.map(rot); return { ...building, ring, bbox: bboxOfRing(ring) };
    });
    const workPin = rot(pin);
    markStage('rotation');

    const labels = clusterBuildings(work, joinM);
    markStage('iburClustering');
    const clusters = buildClusters(work, labels);
    markStage('clusterAssembly');
    annotateCityQualification(clusters, buildings, settings.minCityHouses, settings.cityQualificationOverrides, work);
    const qualificationAudit = clusters.map((cluster) => ({
      key: cluster.key, members: [...cluster.members], memberIds: [...cluster.memberIds], bbox: { ...cluster.bbox },
      houseCount: cluster.houseCount, qualifiesAsCity: cluster.qualifiesAsCity,
      qualificationSource: cluster.qualificationSource, qualificationRemapScore: cluster.qualificationRemapScore,
      qualificationBasis: cluster.qualificationBasis,
      qualificationEvidence: cluster.qualificationEvidence,
      qualificationProvisional: cluster.qualificationProvisional,
    }));
    markStage('cityQualification');

    // 141⅓ and three-village mergers are applied to a fixed point. A three-village
    // merger can create a settlement that now qualifies for another 141⅓ merger.
    let changed = true, cityMergeMs = 0, threeVillagesMs = 0;
    const sharedBvhs = new WeakMap();
    const sharedHulls = new WeakMap();
    const threeVillageGaps = { within: new WeakMap(), bvhs: sharedBvhs, hulls: sharedHulls, flatHulls: new WeakMap() };
    while (changed) {
      const before = clusters.map((cluster) => cluster.componentKeys.slice().sort().join('|')).sort().join('::');
      let substageStarted = clock();
      for (const note of mergeCities(clusters, work, t2, settings.minCityHouses, sharedBvhs)) {
        warnings.push({ type: 'city-merge', text: `Two settlements merged (gap ${note.gapM.toFixed(1)} m <= 141 1/3 amos).` });
      }
      cityMergeMs += clock() - substageStarted;
      substageStarted = clock();
      warnings.push(...threeVillages(clusters, work, settings, threeVillageGaps));
      threeVillagesMs += clock() - substageStarted;
      const after = clusters.map((cluster) => cluster.componentKeys.slice().sort().join('|')).sort().join('::');
      changed = before !== after;
    }
    stageTimings.cityMerges = cityMergeMs;
    stageTimings.threeVillages = threeVillagesMs;
    stageTimings.settlementMerges = cityMergeMs + threeVillagesMs;
    stageStarted = clock();

    const squaringCache = new Map();
    const getClusterHull = (cluster) => {
      let hull = sharedHulls.get(cluster);
      if (!hull) {
        if (cluster._sources) {
          const pts = [];
          for (let i = 0; i < cluster._sources.length; i++) {
            const h = getClusterHull(cluster._sources[i]);
            for (let k = 0; k < h.length; k++) pts.push(h[k]);
          }
          hull = convexHull(pts);
        } else {
          hull = convexHullFromCluster(cluster, work);
        }
        sharedHulls.set(cluster, hull);
      }
      return hull;
    };
    const getClusterSquaring = (cluster) => {
      let sq = squaringCache.get(cluster);
      if (!sq) {
        sq = angle !== 0
          ? { method: 'reviewer-angle', angleRad: 0, rect: { ...cluster.bbox }, rectangularity: null }
          : deriveSquaring(null, { reviewerAngleApplied: false, hull: getClusterHull(cluster), knownBBox: cluster.bbox });
        squaringCache.set(cluster, sq);
      }
      return sq;
    };
    const cityModels = [];
    for (let clusterIndex = 0; clusterIndex < clusters.length; clusterIndex++) {
      const cluster = clusters[clusterIndex];
      if (!cluster.qualifiesAsCity) continue;
      const sq = getClusterSquaring(cluster);
      const ring = rectCornersInFrame(sq.rect, sq.angleRad);
      cityModels.push({ cluster, clusterIndex, sq, ring, bbox: bboxOfRing(ring) });
    }

    const expandedModelRing = (model, distance) => rectCornersInFrame(expandRect(model.sq.rect, distance), model.sq.angleRad);
    const overlapClosure = (seedIndex, policy) => {
      const chosen = new Set([seedIndex]);
      if (policy === 'no-join') return { indices: [seedIndex], redraw: null };
      // join-no-redraw: rectangle overlap is symmetric, so this is a connected component.
      const queue = [seedIndex];
      for (let q = 0; q < queue.length; q++) {
        const current = cityModels[queue[q]];
        const cBox = current.bbox;
        for (let index = 0; index < cityModels.length; index++) {
          if (chosen.has(index)) continue;
          const candidate = cityModels[index];
          if (bboxesOverlapWithin(cBox, candidate.bbox, 0.01) && ringsOverlap(current.ring, candidate.ring)) {
            chosen.add(index);
            queue.push(index);
          }
        }
      }
      return { indices: [...chosen].sort((a, b) => a - b), redraw: null };
    };
    // Joint redraw of a set of city models (expansive approach, spec §1.5 step 6).
    // Conv(union P_i) === Conv(union Conv(P_i)), so merging per-city hulls gives the exact
    // same ribua without scanning tens of thousands of interior building vertices.
    const redrawCache = new Map();
    const redrawOf = (indices) => {
      if (indices.length === 1) return cityModels[indices[0]].sq;
      const rKey = indices.join(',');
      let cached = redrawCache.get(rKey);
      if (cached) return cached;
      if (angle !== 0) {
        let box = cityModels[indices[0]].cluster.bbox;
        for (let k = 1; k < indices.length; k++) box = bboxUnion(box, cityModels[indices[k]].cluster.bbox);
        cached = { method: 'reviewer-angle', angleRad: 0, rect: { ...box }, rectangularity: null };
      } else {
        const hullPts = [];
        let box = cityModels[indices[0]].cluster.bbox;
        for (let k = 0; k < indices.length; k++) {
          const cl = cityModels[indices[k]].cluster;
          if (k > 0) box = bboxUnion(box, cl.bbox);
          const h = getClusterHull(cl);
          for (let j = 0; j < h.length; j++) hullPts.push(h[j]);
        }
        cached = deriveSquaring(hullPts, { reviewerAngleApplied: false, knownBBox: box });
      }
      redrawCache.set(rKey, cached);
      return cached;
    };
    let closures;
    if (overlapPolicy !== 'no-join' && overlapPolicy !== 'join-no-redraw') {
      // join-redraw. A redraw grown from one seed is not symmetric: A+B's joint rectangle can reach C
      // while C's own rectangle reaches neither. Seed-by-seed closures therefore overlap,
      // and picking one depended on input order. Instead every group whose joint redraw
      // overlaps another city's rectangle is united with it (union-find), and the merged
      // groups are redrawn and retested in synchronous rounds until stable (rev. 17).
      const uf = UnionFind(cityModels.length);
      let acted = true;
      while (acted) {
        acted = false;
        const groups = new Map();
        for (let index = 0; index < cityModels.length; index++) {
          const root = uf.find(index);
          let g = groups.get(root);
          if (!g) { g = []; groups.set(root, g); }
          g.push(index);
        }
        const unions = [];
        for (const group of groups.values()) {
          const redraw = redrawOf(group);
          const redrawRing = rectCornersInFrame(redraw.rect, redraw.angleRad);
          const redrawBox = bboxOfRing(redrawRing);
          const inGroup = group.length === 1 ? null : new Set(group);
          const sole = group[0];
          for (let index = 0; index < cityModels.length; index++) {
            if (inGroup ? inGroup.has(index) : index === sole) continue;
            const candidate = cityModels[index];
            if (bboxesOverlapWithin(redrawBox, candidate.bbox, 0.01) && ringsOverlap(redrawRing, candidate.ring)) {
              unions.push([sole, index]);
            }
          }
        }
        for (let u = 0; u < unions.length; u++) {
          const a = unions[u][0], b = unions[u][1];
          if (uf.find(a) !== uf.find(b)) { uf.union(a, b); acted = true; }
        }
      }
      const groups = new Map();
      for (let index = 0; index < cityModels.length; index++) {
        const root = uf.find(index);
        let g = groups.get(root);
        if (!g) { g = []; groups.set(root, g); }
        g.push(index);
      }
      closures = [...groups.values()].map((indices) => ({ indices, redraw: redrawOf(indices) }));
    } else if (overlapPolicy === 'no-join') {
      closures = cityModels.map((_, index) => ({ indices: [index], redraw: null }));
    } else {
      const visited = new Uint8Array(cityModels.length);
      closures = [];
      for (let index = 0; index < cityModels.length; index++) {
        if (visited[index]) continue;
        const closure = overlapClosure(index, overlapPolicy);
        for (let k = 0; k < closure.indices.length; k++) visited[closure.indices[k]] = 1;
        closures.push(closure);
      }
    }
    markStage('overlapClosures');

    let homeBuilding = -1, homeBuildingArea = Infinity;
    const pinX = workPin.x, pinY = workPin.y;
    for (let index = 0; index < work.length; index++) {
      const building = work[index];
      if (!building.included || building.joinOnly) continue;
      const bb = building.bbox;
      if (pinX < bb.minX - 0.01 || pinX > bb.maxX + 0.01 || pinY < bb.minY - 0.01 || pinY > bb.maxY + 0.01) continue;
      if (!pointInOrOnRing(workPin, building.ring)) continue;
      const area = Math.abs(ringArea(building.ring));
      if (area < homeBuildingArea) { homeBuilding = index; homeBuildingArea = area; }
    }
    let physicalCityModel = -1;
    if (homeBuilding >= 0) {
      const hb = work[homeBuilding].bbox;
      for (let mi = 0; mi < cityModels.length; mi++) {
        if (!bboxesOverlap(hb, cityModels[mi].cluster.bbox)) continue;
        if (cityModels[mi].cluster.members.includes(homeBuilding)) { physicalCityModel = mi; break; }
      }
    }

    const closureStartingRings = (closure) => {
      if (closure.redraw) return [rectCornersInFrame(
        settings.karpef ? expandRect(closure.redraw.rect, karpefM) : closure.redraw.rect,
        closure.redraw.angleRad)];
      return closure.indices.map((index) => expandedModelRing(cityModels[index], settings.karpef ? karpefM : 0));
    };
    const eruvPointMode = settings.shevisaMode === 'eruv-point';
    let selectedClosures = eruvPointMode ? []
      : physicalCityModel >= 0
        ? closures.filter((closure) => closure.indices.includes(physicalCityModel)).slice(0, 1)
        : closures.filter((closure) => closureStartingRings(closure).some((ring) => pointInOrOnRing(workPin, ring)));

    const validatedPerimeter = !eruvPointMode && Array.isArray(settings.validatedCityPerimeter) && settings.validatedCityPerimeter.length >= 3
      ? settings.validatedCityPerimeter.map(rot) : null;
    const perimeterActive = !!(validatedPerimeter && pointInOrOnRing(workPin, validatedPerimeter));

    let squaring = null, cityPolygons = [], karpefPolygons = [], techumPolygons = [], mil12Polygons = [];
    let pointModeWorldFrame = false;
    const concavity = [];
    const regionDefToRing = (def, expansion) => rectCornersInFrame(expandRect(def.rect, expansion || 0), def.angleRad);
    const applyShapeRules = (defs, sourceCluster, sourceAngle, collected) => {
      if (!sourceCluster || !sourceCluster.members.length) return defs;
      const sourceRect = defs.length === 1 && defs[0].angleRad === sourceAngle ? defs[0].rect
        : bboxOfRing(defs.flatMap((def) => regionDefToRing(def, 0)).map((point) => toOrientedFrame(point, sourceAngle)));
      const bowM = AMOS.BOW * settings.amahM;
      // Fast exit before rotating member bboxes if the whole city is smaller than 4000 amos
      if (sourceRect.maxX - sourceRect.minX < bowM && sourceRect.maxY - sourceRect.minY < bowM) {
        return [{ rect: sourceRect, angleRad: sourceAngle }];
      }
      let memberBoxes = null;
      if (sourceAngle !== 0) {
        const c = Math.cos(sourceAngle), s = Math.sin(sourceAngle);
        const members = sourceCluster.members;
        const mlen = members.length;
        const mMinX = new Float64Array(mlen), mMinY = new Float64Array(mlen);
        const mMaxX = new Float64Array(mlen), mMaxY = new Float64Array(mlen);
        for (let k = 0; k < mlen; k++) {
          const ring = work[members[k]].ring;
          let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
          for (let j = 0, rlen = ring.length; j < rlen; j++) {
            const p = ring[j];
            const rx = p.x * c + p.y * s, ry = -p.x * s + p.y * c;
            if (rx < minX) minX = rx; if (rx > maxX) maxX = rx;
            if (ry < minY) minY = ry; if (ry > maxY) maxY = ry;
          }
          mMinX[k] = minX; mMinY[k] = minY; mMaxX[k] = maxX; mMaxY[k] = maxY;
        }
        memberBoxes = { minX: mMinX, minY: mMinY, maxX: mMaxX, maxY: mMaxY, length: mlen };
      }
      const found = concavityWarnings({ ...sourceCluster, bbox: sourceRect }, work, {
        ...settings, concavityReviews: {},
      }, memberBoxes);
      let pieces = [{ rect: sourceRect, angleRad: sourceAngle }];
      for (const warning of found) {
        const saved = settings.concavityReviews && settings.concavityReviews[warning.reviewKey];
        const endpoints = saved && Array.isArray(saved.endpoints) && saved.endpoints.length === 2
          ? saved.endpoints.map((point) => toOrientedFrame(rot(point), sourceAngle)) : null;
        warning.reviewerEndpoints = endpoints;
        let exclude = false;
        if (warning.shapeKind === 'hole') {
          exclude = largeHolePolicy === 'exclude';
          warning.reviewStatus = exclude ? 'strict-exclusion-applied' : 'included-with-warning';
          warning.text = exclude
            ? 'A wholly enclosed >=4000-by-4000-amah void is excluded under the selected Zichron Yosef / R’ Pesach Falk setting.'
            : warning.text;
        } else {
          const chordM = endpoints ? Math.hypot(endpoints[1].x - endpoints[0].x, endpoints[1].y - endpoints[0].y) : null;
          let depthM = warning.depthM;
          if (endpoints) {
            const [a, b] = endpoints, chord = Math.hypot(b.x - a.x, b.y - a.y) || 1;
            // Depth belongs to the detected empty bow/L pocket, not to the full
            // inhabited city behind its chord. Measuring every dwelling would
            // overstate the depth whenever the city extends far inland. The pocket is
            // measured to its houses (the mask grown back from the empty cells), not
            // to the empty cells, which stop 70⅔ amos plus a cell short (rev. 17).
            const pocketRects = warning.maskRects && warning.maskRects.length ? warning.maskRects : [warning.region];
            depthM = Math.max(...pocketRects.flatMap((r) => rectCornersInFrame(r, 0))
              .map((point) => Math.abs((b.x - a.x) * (a.y - point.y) - (a.x - point.x) * (b.y - a.y)) / chord));
          }
          const fillByRema = endpoints && (chordM < AMOS.BOW * settings.amahM || depthM < techumM);
          const fillByMechaber = endpoints && chordM < AMOS.BOW * settings.amahM;
          const fill = bowPolicy === 'emergency-fill' ? !!endpoints
            : bowPolicy === 'mechaber-curve' ? fillByMechaber : fillByRema;
          exclude = !fill;
          warning.chordM = chordM; warning.depthM = depthM;
          warning.reviewStatus = endpoints ? (fill ? 'reviewed-fill-applied' : 'reviewed-no-fill-applied')
            : 'provisional-no-fill-needs-endpoints';
          warning.text = endpoints
            ? `Reviewer endpoints applied: chord ${chordM.toFixed(1)} m; depth ${depthM.toFixed(1)} m. ${fill ? 'The pocket is filled under the selected bow rule.' : 'The >=4000-amah pocket remains unfilled.'}`
            : warning.text;
        }
        warning.appliedToBoundary = exclude;
        warning.frameAngleRad = sourceAngle;
        collected.push(warning);
        if (exclude) {
          for (const mask of warning.maskRects || [warning.region]) {
            pieces = pieces.flatMap((piece) => subtractRect(piece.rect, mask)
              .map((rect) => ({ rect, angleRad: sourceAngle })));
          }
        }
      }
      return pieces;
    };
    // Each town's final boundary (its squared regions after the bow/hole rules), built once. Its
    // bow/hole review notes are reported only for the towns the result uses.
    const buildClosureBoundary = (closure) => {
      const found = [];
      let defs;
      if (closure.redraw) {
        const members = closure.indices.flatMap((index) => cityModels[index].cluster.members);
        const combined = { members, bbox: closure.redraw.rect };
        defs = applyShapeRules([{ rect: closure.redraw.rect, angleRad: closure.redraw.angleRad }], combined, closure.redraw.angleRad, found);
      } else {
        defs = closure.indices.flatMap((index) => {
          const model = cityModels[index];
          return applyShapeRules([{ rect: model.sq.rect, angleRad: model.sq.angleRad }], model.cluster, model.sq.angleRad, found);
        });
      }
      return {
        defs,
        concavity: found,
        city: defs.map((def) => regionDefToRing(def, 0)),
        karpef: settings.karpef ? defs.map((def) => regionDefToRing(def, karpefM)) : [],
        techum: defs.map((def) => regionDefToRing(def, techumM + (settings.karpef ? karpefM : 0))),
        mil12: defs.map((def) => regionDefToRing(def, AMOS.MIL12 * settings.amahM + (settings.karpef ? karpefM : 0))),
      };
    };
    const boundaryCache = new Map();
    const boundaryOf = (closure) => {
      if (!boundaryCache.has(closure)) boundaryCache.set(closure, buildClosureBoundary(closure));
      return boundaryCache.get(closure);
    };
    // A pin outside every house is in a city only inside that city's FINAL starting area
    // (spec §1.10a). The full squared rectangle can contain the pin while an unfilled
    // bow/L pocket or an excluded hole removes that spot from the starting area; such a pin
    // rests outside the city (spec rev. 18.2). A pin in one of the city's own houses stays a
    // resident, and inside an active validated enclosure the enclosure itself is the person's city.
    const pocketRejected = [];
    if (physicalCityModel < 0 && !perimeterActive) {
      selectedClosures = selectedClosures.filter((closure) => {
        const boundary = boundaryOf(closure);
        if ((settings.karpef ? boundary.karpef : boundary.city).some((ring) => pointInOrOnRing(workPin, ring))) return true;
        pocketRejected.push(closure);
        return false;
      });
    }
    // §1.10a priority (1): when several starting areas hold a pin that is in none of their houses,
    // the town whose own 70⅔-amah component physically holds the pin governs. A component's
    // physical area is its footprints, each grown by half the 70⅔-amah gap (§1.4: buffer each
    // footprint by half the gap, union, dissolve), so a pin in the street between a town's houses
    // is in that town. Two towns' areas never overlap: footprints within 70⅔ amos of each other
    // are one component. This applies only inside the town's own squared walls (its final
    // starting area without the karpef): the strip up to half the gap beyond the outermost houses
    // can be open field, and whether a person there rests in that town when another town's area
    // also holds him is open (Part 7), so the common area of every candidate stays, with a note.
    let besideTown = false;
    if (physicalCityModel < 0 && !perimeterActive && selectedClosures.length > 1) {
      const half = joinM / 2;
      const pinBox = { minX: workPin.x, maxX: workPin.x, minY: workPin.y, maxY: workPin.y };
      const holding = selectedClosures.filter((closure) => closure.indices.some((index) =>
        cityModels[index].cluster.members.some((member) => bboxGap(pinBox, work[member].bbox) <= half &&
          ringDistToPoint(workPin, work[member].ring) <= half)));
      const walled = holding.filter((closure) => boundaryOf(closure).city.some((ring) => pointInOrOnRing(workPin, ring)));
      if (walled.length === 1) selectedClosures = walled;
      else if (holding.length) besideTown = true;
    }
    const mode = eruvPointMode ? 'point' : perimeterActive || selectedClosures.length ? 'city' : homeBuilding >= 0 ? 'building' : 'point';
    let home = !eruvPointMode && selectedClosures.length === 1 ? cityModels[selectedClosures[0].indices[0]].clusterIndex : -1;
    markStage('homeSelection');

    if (mode === 'city' && perimeterActive) {
      squaring = deriveSquaring(validatedPerimeter, { reviewerAngleApplied: angle !== 0 });
      const defs = [{ rect: squaring.rect, angleRad: squaring.angleRad }];
      cityPolygons = defs.map((def) => regionDefToRing(def, 0));
      karpefPolygons = settings.karpef ? defs.map((def) => regionDefToRing(def, karpefM)) : [];
      techumPolygons = defs.map((def) => regionDefToRing(def, techumM + (settings.karpef ? karpefM : 0)));
      mil12Polygons = defs.map((def) => regionDefToRing(def, AMOS.MIL12 * settings.amahM + (settings.karpef ? karpefM : 0)));
      warnings.push({ type: 'validated-perimeter', text: 'A reviewer-supplied validated enclosure is being used as the city edge. The app did not infer its hukaf-l\'dira status; confirm the supplied perimeter and ruling.' });
      // Another city wholly inside this techum is flagged as in ordinary city mode (§1.10a,
      // spec rev. 18.2). A city touching the validated enclosure belongs to the enclosed city itself.
      for (const model of cityModels) {
        if (ringsOverlap(model.ring, validatedPerimeter)) continue;
        if (techumPolygons.some((region) => model.ring.every((point) => pointInOrOnRing(point, region)))) {
          warnings.push({ type: 'ir-muvlaas', text: 'Another complete city lies inside this techum. Its route-specific ir muvla’at continuation is not represented by one universal permission polygon; check the destination with a rav.' });
        }
      }
    } else if (mode === 'city') {
      const boundaries = selectedClosures.map(boundaryOf);
      for (const boundary of boundaries) concavity.push(...boundary.concavity);
      // Several disjoint starting areas contain a pin that is in none of their houses.
      // Under every overlap policy the engine must not pick one by input order; the
      // conservative common area applies (spec §1.10a; rev. 17 extends it beyond no-join).
      if (boundaries.length > 1 && physicalCityModel < 0) {
        cityPolygons = intersectPolygonSets(boundaries.map((boundary) => boundary.city));
        karpefPolygons = settings.karpef ? intersectPolygonSets(boundaries.map((boundary) => boundary.karpef)) : [];
        techumPolygons = intersectPolygonSets(boundaries.map((boundary) => boundary.techum));
        mil12Polygons = intersectPolygonSets(boundaries.map((boundary) => boundary.mil12));
        warnings.push({ type: 'multiple-home-candidates', text: overlapPolicy === 'no-join'
          ? 'The pin lies only in the empty overlap of unrelated no-join city squares. The displayed boundary is the conservative common area of every candidate; a rav must identify the governing city for a larger result.'
          : 'The pin lies only in the empty overlap of separate city starting areas. The displayed boundary is the conservative common area of every candidate; a rav must identify the governing city for a larger result.' });
        if (besideTown) warnings.push({ type: 'pin-beside-town', text: 'The pin is within half of 70⅔ amos of a town’s house but outside that town’s squared walls (beside its outermost houses, or in a part of the square its boundary leaves out), and another town’s area also holds it. Whether a person standing there rests in the first town is an open question for rav review (spec Part 7, “The strip beside a town’s outermost houses”). The boundary shown is the common area of both towns; if he rests in the first town, its own larger boundary applies.' });
        squaring = { method: 'candidate-intersection', angleRad: 0, rectangularity: null };
      } else {
        const boundary = boundaries[0];
        cityPolygons = boundary.city; karpefPolygons = boundary.karpef;
        techumPolygons = boundary.techum; mil12Polygons = boundary.mil12;
        const primary = cityModels[selectedClosures[0].indices[0]];
        // A lone city under join-redraw was not redrawn with anything; report its own squaring.
        squaring = selectedClosures[0].redraw && selectedClosures[0].indices.length > 1
          ? { method: 'overlap-joint-redraw', angleRad: selectedClosures[0].redraw.angleRad, rectangularity: null }
          : primary.sq;
      }
      const selectedIndices = new Set(selectedClosures.flatMap((closure) => closure.indices));
      const techumBoxes = techumPolygons.map(bboxOfRing);
      cityModels.forEach((model, index) => {
        if (selectedIndices.has(index)) return;
        const mBox = model.bbox;
        const overlaps = selectedClosures.some((closure) => closure.indices.some((chosen) =>
          bboxesOverlapWithin(cityModels[chosen].bbox, mBox, 0.01) && ringsOverlap(cityModels[chosen].ring, model.ring)));
        if (overlaps && overlapPolicy === 'no-join') warnings.push({ type: 'overlap-detected', text: 'Another city’s ribua overlaps this one. The selected no-join default keeps the cities separate; the two joining alternatives are available in rav settings.' });
        const swallowed = techumPolygons.some((region, ri) =>
          bboxesOverlapWithin(mBox, techumBoxes[ri], 0.01) && model.ring.every((point) => pointInOrOnRing(point, region)));
        if (swallowed) warnings.push({ type: 'ir-muvlaas', text: 'Another complete city lies inside this techum. Its route-specific ir muvla’at continuation is not represented by one universal permission polygon; check the destination with a rav.' });
      });
      if (overlapPolicy === 'join-no-redraw' && selectedClosures.some((closure) => closure.indices.length > 1)) warnings.push({ type: 'overlap-merge-no-redraw', text: 'Overlapping city rectangles join without a new encompassing redraw (R’ Shlomo Miller). The green and pink results remain stepped unions of the original rectangles.' });
      if (overlapPolicy === 'join-redraw' && selectedClosures.some((closure) => closure.indices.length > 1)) warnings.push({ type: 'overlap-merge-redraw', text: 'Overlapping city rectangles join and were repeatedly redrawn to a fixed point under the selected expansive approach.' });
    } else if (mode === 'building') {
      squaring = deriveSquaring(work[homeBuilding].ring, { reviewerAngleApplied: angle !== 0 });
      const def = { rect: squaring.rect, angleRad: squaring.angleRad };
      cityPolygons = [regionDefToRing(def, 0)]; techumPolygons = [regionDefToRing(def, techumM)];
      mil12Polygons = [regionDefToRing(def, AMOS.MIL12 * settings.amahM)];
      warnings.push({ type: 'building-mode', text: 'No qualifying city joins this footprint. The techum is measured from the mapped building walls; confirm the footprint and dwelling status.' });
    } else {
      // The open-field square follows only pointRotationDeg. It is built around the
      // caller's (unrotated) pin and bypasses the reviewer city-squaring angle (rev. 17).
      pointModeWorldFrame = true;
      const half = 2 * settings.amahM;
      const base = { minX: pin.x - half, maxX: pin.x + half, minY: pin.y - half, maxY: pin.y + half };
      const rotateAroundPin = (ring) => pointAngle === 0 ? ring : ring.map((point) => {
        const dx = point.x - pin.x, dy = point.y - pin.y;
        return { x: pin.x + dx * Math.cos(pointAngle) - dy * Math.sin(pointAngle),
          y: pin.y + dx * Math.sin(pointAngle) + dy * Math.cos(pointAngle) };
      });
      cityPolygons = [rotateAroundPin(rectCornersInFrame(base, 0))];
      techumPolygons = [rotateAroundPin(rectCornersInFrame(expandRect(base, techumM), 0))];
      mil12Polygons = [rotateAroundPin(rectCornersInFrame(expandRect(base, AMOS.MIL12 * settings.amahM), 0))];
      squaring = { method: pointAngle === 0 ? 'world-aligned-point' : 'reviewer-angle-point', angleRad: pointAngle, rectangularity: null };
      warnings.push({
        type: 'point-mode',
        text: eruvPointMode
          ? 'Eruv techumin mode (4-amah point shevisa): measured as a 4-amah square around the pin plus 2,000 amos on every side. Orienting the square requires rabbinic guidance; if a rotated diagonal reaches a town, that town does not count as 4 amos (Peninei Halakha Shabbos 30:12).'
          : 'No city starting area contains this point — treated as open-field shevisa: a 4-amah square plus 2000 amos on every side.',
      });
    }
    // A person outside every city (point or lone-building shevisa) can also have a whole
    // city swallowed by his reach (SA 408:1; spec §1.10a, rev. 18.2). Flag it; never draw an extension.
    if (mode === 'point' || mode === 'building') {
      const inTechumFrame = (point) => (pointModeWorldFrame ? unrot(point) : point);
      for (const model of cityModels) {
        const ring = model.ring.map(inTechumFrame);
        if (techumPolygons.some((region) => ring.every((point) => pointInOrOnRing(point, region)))) {
          warnings.push({ type: 'ir-muvlaas', text: 'A complete city lies inside this techum. Its route-specific ir muvla’at continuation is not represented by one universal permission polygon; check the destination with a rav.' });
        }
      }
    }
    // A city passed over because the pin rests in its unfilled pocket keeps its bow/hole
    // review visible: confirming endpoints that fill the pocket would make the pin a resident.
    if (pocketRejected.length) {
      for (const closure of pocketRejected) concavity.push(...boundaryOf(closure).concavity);
      warnings.push({ type: 'pin-in-excluded-pocket', text: 'The pin is inside a city’s squared rectangle but in an unfilled bow/L pocket or an excluded hole, which is not part of that city’s starting area, so it is measured as resting outside that city. If a reviewer fills the pocket or includes the hole, the pin becomes a resident.' });
    }
    warnings.push(...concavity);
    markStage('boundaryAndWarnings');

    const outward = (polygons) => pointModeWorldFrame
      ? polygons.map((ring) => ring.map((point) => ({ x: point.x, y: point.y })))
      : polygons.map((ring) => ring.map(unrot));
    const cityRegions = outward(cityPolygons), karpefRegions = outward(karpefPolygons);
    const techumRegions = outward(techumPolygons), mil12Regions = outward(mil12Polygons);
    const concavityAudit = concavity.map((warning) => ({
      reviewKey: warning.reviewKey,
      shapeKind: warning.shapeKind,
      regionCorners: rectCornersInFrame(warning.region, warning.frameAngleRad || 0).map(unrot),
      reviewerEndpoints: warning.reviewerEndpoints
        ? warning.reviewerEndpoints.map((point) => fromOrientedFrame(point, warning.frameAngleRad || 0)).map(unrot) : null,
      reviewStatus: warning.reviewStatus,
      appliedToBoundary: !!warning.appliedToBoundary,
      chordM: warning.chordM == null ? null : warning.chordM,
      depthM: warning.depthM,
    }));
    const provisional = concavity.some((warning) => warning.shapeKind === 'bow' && !warning.reviewerEndpoints);
    const rectToCorners = (rect, localAngle) => rectCornersInFrame(rect, localAngle || 0).map(unrot);
    const serializedClusters = clusters.map((cluster) => {
      const clusterSq = cluster.qualifiesAsCity ? getClusterSquaring(cluster) : null;
      return { members: [...cluster.members], houseCount: cluster.houseCount,
        corners: clusterSq ? rectToCorners(clusterSq.rect, clusterSq.angleRad) : rectToCorners(cluster.bbox),
        key: cluster.key, qualifiesAsCity: cluster.qualifiesAsCity,
        qualificationSource: cluster.qualificationSource, qualificationRemapScore: cluster.qualificationRemapScore,
        qualificationBasis: cluster.qualificationBasis,
        qualificationEvidence: cluster.qualificationEvidence,
        qualificationProvisional: cluster.qualificationProvisional,
        componentKeys: cluster.componentKeys };
    });
    if (mode === 'city' && selectedClosures.length === 1 && home >= 0 && selectedClosures[0].indices.length > 1) {
      const joinedModels = selectedClosures[0].indices.map((index) => cityModels[index]);
      serializedClusters[home] = {
        ...serializedClusters[home],
        members: [...new Set(joinedModels.flatMap((model) => model.cluster.members))],
        // A component of validated join perimeters only has 0 houses; 0 must not fall back to
        // its member count (spec rev. 18.2).
        houseCount: joinedModels.reduce((sum, model) => sum +
          (model.cluster.houseCount == null ? model.cluster.members.length : model.cluster.houseCount), 0),
        overlapJoinedClusterIndices: joinedModels.map((model) => model.clusterIndex),
      };
    }
    const result = {
      mode,
      eruvPointMode,
      calculationStatus: provisional ? 'provisional-no-fill' : 'complete-default',
      validatedPerimeterActive: perimeterActive,
      labels, homeCluster: home, homeCandidates: selectedClosures.map((closure) => closure.indices.map((index) => cityModels[index].clusterIndex)),
      homeBuilding, overlapPolicy,
      clusters: serializedClusters,
      qualificationClusters: qualificationAudit.map((cluster) => ({
        key: cluster.key, members: cluster.members, memberIds: cluster.memberIds, houseCount: cluster.houseCount,
        corners: rectToCorners(cluster.bbox), qualifiesAsCity: cluster.qualifiesAsCity,
        qualificationSource: cluster.qualificationSource, qualificationRemapScore: cluster.qualificationRemapScore,
        qualificationBasis: cluster.qualificationBasis,
        qualificationEvidence: cluster.qualificationEvidence,
        qualificationProvisional: cluster.qualificationProvisional,
      })),
      cityRegions, karpefRegions, techumRegions, mil12Regions,
      // Compatibility aliases for callers that predate multi-region boundaries.
      cityCorners: cityRegions[0] || null, karpefCorners: karpefRegions[0] || null,
      techumCorners: techumRegions[0] || null, mil12Corners: mil12Regions[0] || null,
      squaring: {
        method: squaring.method,
        angleDeg: mode === 'point' ? (settings.pointRotationDeg || 0)
          : (settings.squaringAngleDeg || 0) + (squaring.angleRad || 0) * 180 / Math.PI,
        rectangularity: squaring.rectangularity,
        reviewRequired: concavity.length > 0 || selectedClosures.length > 1,
      },
      concavityRegions: concavityAudit.map((audit) => audit.regionCorners), concavityAudit,
      warnings, thresholds: { joinM, t2, techumM, karpefM },
    };
    markStage('resultSerialization');
    result.engineTimings = { ...stageTimings, total: clock() - engineStarted };
    return result;
  }

  // ---------- One outline for a union of regions (map display only; spec rev. 18.2) ----------
  // A multi-region result stays separate regions in the data and every export (§1.5), but a map
  // that strokes every piece shows dozens of overlapping edges inside the permitted area, where
  // the area has no edge. Rectangles that share one direction are merged into the loops that bound
  // their union, holes included (draw them with the even-odd fill rule). Any other region is
  // returned unchanged. No area is added or removed.
  function rectUnionLoops(rects) {
    const snap = (v) => Math.round(v * 1e6) / 1e6; // a micrometre: frame round-off, not geometry
    const boxes = rects.map((r) => ({ minX: snap(r.minX), maxX: snap(r.maxX), minY: snap(r.minY), maxY: snap(r.maxY) }))
      .filter((r) => r.maxX > r.minX && r.maxY > r.minY);
    const xs = [...new Set(boxes.flatMap((r) => [r.minX, r.maxX]))].sort((a, b) => a - b);
    const ys = [...new Set(boxes.flatMap((r) => [r.minY, r.maxY]))].sort((a, b) => a - b);
    const nx = xs.length - 1, ny = ys.length - 1;
    if (nx < 1 || ny < 1) return [];
    const xi = new Map(xs.map((v, i) => [v, i])), yi = new Map(ys.map((v, i) => [v, i]));
    const covered = new Uint8Array(nx * ny);
    for (const r of boxes) {
      const x0 = xi.get(r.minX), x1 = xi.get(r.maxX);
      for (let j = yi.get(r.minY); j < yi.get(r.maxY); j++) covered.fill(1, j * nx + x0, j * nx + x1);
    }
    const at = (i, j) => i >= 0 && j >= 0 && i < nx && j < ny && covered[j * nx + i] === 1;
    // Boundary edges keep the covered cell on their left: outer loops run counter-clockwise.
    const edges = [], from = new Map();
    const add = (i0, j0, i1, j1) => {
      const edge = { i0, j0, i1, j1, used: false }, key = i0 + ',' + j0;
      edges.push(edge);
      if (!from.has(key)) from.set(key, []);
      from.get(key).push(edge);
    };
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      if (!at(i, j)) continue;
      if (!at(i, j - 1)) add(i, j, i + 1, j);
      if (!at(i + 1, j)) add(i + 1, j, i + 1, j + 1);
      if (!at(i, j + 1)) add(i + 1, j + 1, i, j + 1);
      if (!at(i - 1, j)) add(i, j + 1, i, j);
    }
    const loops = [];
    for (const start of edges) {
      if (start.used) continue;
      const loop = [];
      let edge = start;
      while (edge && !edge.used) {
        edge.used = true;
        loop.push([edge.i0, edge.j0]);
        const dx = edge.i1 - edge.i0, dy = edge.j1 - edge.j0;
        // Where two cells meet only at a corner, turn left so each keeps its own loop.
        const turn = (e) => dx * (e.j1 - e.j0) - dy * (e.i1 - e.i0); // > 0: a left turn
        const next = (from.get(edge.i1 + ',' + edge.j1) || []).filter((e) => !e.used)
          .sort((a, b) => turn(b) - turn(a));
        edge = next[0] || null;
      }
      // Drop the corners where a straight side merely passes a grid line.
      const points = loop.filter((p, k) => {
        const a = loop[(k + loop.length - 1) % loop.length], b = loop[(k + 1) % loop.length];
        return (p[0] - a[0]) * (b[1] - p[1]) !== (p[1] - a[1]) * (b[0] - p[0]);
      });
      if (points.length >= 4) loops.push(points.map(([i, j]) => ({ x: xs[i], y: ys[j] })));
    }
    return loops;
  }
  function unionOutline(regions) {
    const groups = new Map(), loops = [];
    for (const ring of regions || []) {
      if (!Array.isArray(ring) || ring.length < 3) continue;
      const angle = normalizeRectAngle(Math.atan2(ring[1].y - ring[0].y, ring[1].x - ring[0].x));
      const framed = ring.map((point) => toOrientedFrame(point, angle)), box = bboxOfRing(framed);
      const near = (a, b) => Math.abs(a - b) <= 1e-6;
      const isRect = ring.length === 4 && framed.every((p) =>
        (near(p.x, box.minX) || near(p.x, box.maxX)) && (near(p.y, box.minY) || near(p.y, box.maxY)));
      if (!isRect) { loops.push(ring); continue; }
      const key = angle.toFixed(9);
      if (!groups.has(key)) groups.set(key, { angle, rects: [] });
      groups.get(key).rects.push(box);
    }
    for (const { angle, rects } of groups.values()) {
      for (const loop of rectUnionLoops(rects)) loops.push(loop.map((point) => fromOrientedFrame(point, angle)));
    }
    return loops;
  }

  // ---------- How much map data a result needs (spec rev. 18.1) ----------
  // The engine applies its rules only to the buildings it is given, so the app widens the loaded
  // area until a result needs nothing outside it. With a margin of 141⅓ amos plus 60 m of
  // footprint error, the loaded area must hold:
  //   1. the whole techum of every town whose squared area could hold the pin: the three-villages
  //      rule reaches 2000 amos (SA HaRav 398:12), and a swallowed city lies inside the techum;
  //   2. in full, every town within 2000 amos of a settlement the three-villages rule joined to
  //      such a town in a later round (after an earlier join): with the rest of that neighbour,
  //      an earlier round could join it to the settlement first and the later join could fail,
  //      so a partly loaded neighbour can make the town too large;
  //   3. the houses joined to the pin's building, while too few are loaded to make a city.
  //   4. under a rule that joins overlapping squared areas, in full, every town that reaches into
  //      the drawn techum (1b below).
  // This is not a proof that nothing outside can change the result. A middle village that runs
  // out of the loaded area can reach an outer village farther out, and that join is then missed,
  // so the town comes out smaller (spec rev. 18.1, open). Loading every possible partner whole,
  // two 2000-amah steps out, finds those joins but needs more than the 40,000-building data limit
  // around New Square and Monsey; proving every chain means loading every town linked by
  // 2000-amah steps, which around Monsey passed 132,116 buildings and 28 km without ending.
  // `loaded` is a {south, west, north, east} box in degrees; `pin` is in the result's local
  // meters. Returns the box to add, or null when the result needs nothing more. There is no
  // limit on the number of widenings: the caller's building-count data limit is the only stop.
  function dataFrontier(result, proj, loaded, pin) {
    if (!result || !Array.isArray(result.clusters)) return null;
    const { t2, techumM, karpefM } = result.thresholds;
    const margin = t2 + 60;
    const dLat = margin / proj.mPerDegLat;
    const dLon = margin / (proj.mPerDegLat * Math.cos((proj.lat0 * Math.PI) / 180));
    const toDegrees = (box) => {
      const corners = [[box.minX, box.minY], [box.maxX, box.minY], [box.maxX, box.maxY], [box.minX, box.maxY]]
        .map(([x, y]) => proj.toLatLon(x, y));
      return { south: Math.min(...corners.map((p) => p.lat)), north: Math.max(...corners.map((p) => p.lat)),
        west: Math.min(...corners.map((p) => p.lon)), east: Math.max(...corners.map((p) => p.lon)) };
    };
    const grow = (box, k) => ({ south: box.south - k * dLat, north: box.north + k * dLat,
      west: box.west - k * dLon, east: box.east + k * dLon });
    const holds = (box) => box.south >= loaded.south && box.north <= loaded.north &&
      box.west >= loaded.west && box.east <= loaded.east;
    let want = null;
    const need = (localBox) => {
      const box = toDegrees(localBox);
      if (holds(grow(box, 1))) return;
      const wider = grow(box, 3);
      want = want ? { south: Math.min(want.south, wider.south), north: Math.max(want.north, wider.north),
        west: Math.min(want.west, wider.west), east: Math.max(want.east, wider.east) } : wider;
    };
    const boxOf = (corners) => bboxOfRing(corners);
    // 1. The home town, every candidate of a shared overlap, and, for a pin left outside every
    //    town, each town whose squared box with the karpef holds it (its unfilled pocket held the pin).
    const towns = new Set(result.homeCluster >= 0 ? [result.homeCluster] : []);
    for (const group of result.homeCandidates || []) for (const index of group) towns.add(index);
    if (result.mode !== 'city' && !result.eruvPointMode && pin) {
      result.clusters.forEach((cluster, index) => {
        if (cluster.qualifiesAsCity && pointInOrOnRing(pin, rectCornersInFrame(expandRect(boxOf(cluster.corners), karpefM), 0))) towns.add(index);
      });
    }
    // The houses joined to the pin's building, while too few of them are loaded to make a city: a
    // town cut by the edge of the loaded area can look like a few lone houses.
    if (result.homeBuilding >= 0 && !result.eruvPointMode) {
      const own = result.clusters.find((cluster) => !cluster.qualifiesAsCity && cluster.members.includes(result.homeBuilding));
      if (own) need(boxOf(own.corners));
    }
    if (!towns.size) return want;
    const townKeys = new Set();
    for (const index of towns) {
      const cluster = result.clusters[index];
      need(expandRect(boxOf(cluster.corners), karpefM + techumM));
      for (const key of cluster.componentKeys || [cluster.key]) townKeys.add(key);
    }
    for (const ring of result.techumRegions || []) need(boxOf(ring));
    // 1b. Under a rule that joins overlapping squared areas, every town that reaches into the drawn
    //     techum, in full: cut off by the edge of the loaded area, its squared area comes out too
    //     small and can miss an overlap that joins it to the home town (spec §1.5 step 6, rev. 18.5).
    if (result.overlapPolicy && result.overlapPolicy !== 'no-join') {
      const reach = (result.techumRegions || []).map((ring) => boxOf(ring));
      result.clusters.forEach((cluster, index) => {
        if (!cluster.qualifiesAsCity || towns.has(index)) return;
        const box = boxOf(cluster.corners);
        if (reach.some((area) => bboxGap(area, box) <= 0)) need(box);
      });
    }
    // 2. Towns within 2000 amos of a settlement joined to one of those towns by three villages
    //    in a later round.
    const partnerKeys = new Set();
    for (const warning of result.warnings || []) {
      if (warning.type !== 'three-villages' || !(warning.round > 1)) continue;
      const keys = [...(warning.middleComponentKeys || []), ...(warning.outerComponentKeys || []).flat()];
      if (keys.some((key) => townKeys.has(key))) keys.forEach((key) => partnerKeys.add(key));
    }
    if (partnerKeys.size) {
      const partners = (result.qualificationClusters || []).filter((cluster) => partnerKeys.has(cluster.key))
        .map((cluster) => boxOf(cluster.corners));
      for (const cluster of result.clusters) {
        if (!cluster.qualifiesAsCity) continue;
        const box = boxOf(cluster.corners);
        if (partners.some((partner) => bboxGap(partner, box) <= techumM)) need(box);
      }
    }
    return want;
  }

  // One look past a finished line (spec rev. 18.5). A village within 2000 amos of the home town can
  // join it by the three-villages rule (§1.4), but `dataFrontier` holds only the part of it inside
  // the home town's techum. Cut off by the edge of the loaded area it can fail that test, and the
  // town comes out too small. Returns the drawn techum with 2000 amos more on every side, or null
  // when that is loaded or there is no single home town. This is a check, not a requirement: the
  // caller keeps the finished result when the wider area cannot be loaded.
  function partnerReach(result, proj, loaded) {
    if (!result || result.mode !== 'city' || !(result.homeCluster >= 0)) return null;
    let box = null;
    for (const ring of result.techumRegions || []) box = box ? bboxUnion(box, bboxOfRing(ring)) : bboxOfRing(ring);
    if (!box) return null;
    box = expandRect(box, result.thresholds.techumM);
    const corners = [[box.minX, box.minY], [box.maxX, box.minY], [box.maxX, box.maxY], [box.minX, box.maxY]]
      .map(([x, y]) => proj.toLatLon(x, y));
    const want = { south: Math.min(...corners.map((p) => p.lat)), north: Math.max(...corners.map((p) => p.lat)),
      west: Math.min(...corners.map((p) => p.lon)), east: Math.max(...corners.map((p) => p.lon)) };
    return want.south >= loaded.south && want.north <= loaded.north &&
      want.west >= loaded.west && want.east <= loaded.east ? null : want;
  }

  // Checks whether a local-meter destination lies inside the draft techum and its distance
  // to the outer techum edge (ignoring internal seams between stepped regions).
  function checkDestination(result, pointXY) {
    if (!result || !pointXY) return null;
    const techumRegions = (result.techumRegions && result.techumRegions.length)
      ? result.techumRegions : (result.techumCorners ? [result.techumCorners] : []);
    if (!techumRegions.length) return null;
    const cityRegions = (result.cityRegions && result.cityRegions.length)
      ? result.cityRegions : (result.cityCorners ? [result.cityCorners] : []);
    const karpefRegions = result.karpefRegions || [];
    const inCity = cityRegions.some((ring) => pointInOrOnRing(pointXY, ring));
    const inKarpef = !inCity && karpefRegions.some((ring) => pointInOrOnRing(pointXY, ring));
    const inside = techumRegions.some((ring) => pointInOrOnRing(pointXY, ring));
    const outlineLoops = techumRegions.length > 1 ? unionOutline(techumRegions) : techumRegions;
    let edgeDistanceM = Infinity;
    for (const loop of outlineLoops) {
      for (let i = 0; i < loop.length; i++) {
        const d = pointSegDist(pointXY, loop[i], loop[(i + 1) % loop.length]);
        if (d < edgeDistanceM) edgeDistanceM = d;
      }
    }
    return { inside, inCity, inKarpef, edgeDistanceM };
  }

  // Rotation angle in [-44, 45] degrees that aims one corner of the 4-amah point square
  // from pinXY directly toward targetXY.
  function cornerAimAngleDeg(pinXY, targetXY) {
    const dx = targetXY.x - pinXY.x, dy = targetXY.y - pinXY.y;
    if (Math.hypot(dx, dy) < 1e-6) return 0;
    const targetDeg = Math.atan2(dy, dx) * 180 / Math.PI;
    let deg = Math.round(((targetDeg % 90) + 90) % 90 - 45);
    if (deg === -45) deg = 45;
    return deg;
  }

  return {
    AMOS, makeProjection, runPipeline, bufferRing, belowMinDwellingSize, dataFrontier, partnerReach, unionOutline,
    checkDestination, cornerAimAngleDeg,
    // exported for tests
    _internals: {
      bboxOfRing, bboxGap, expandRect, ringDist,
      ringDistToPoint, clusterBuildings, buildClusters, mergeCities, GridIndex,
      pointInRing, segSegDist, annotateCityQualification, concavityWarnings,
      ringsOverlap,
      convexHull, minimumAreaRect, deriveSquaring, toOrientedFrame, fromOrientedFrame,
      intersectConvexPolygons, intersectPolygonSets, minimumWidth,
    },
  };
});
