'use strict';

/**
 * Repeatable benchmark harness for the Techum Shabbos halachic geometry engine & pre-filter.
 *
 * Usage:
 *   node bench/run-bench.js            # default 3 timed runs per workload (1 warmup)
 *   node bench/run-bench.js --runs=5   # custom run count
 *   node bench/run-bench.js --json     # emit machine-readable JSON summary
 */

const { performance } = require('node:perf_hooks');
const G = require('../js/geometry.js');
const { getAllWorkloads } = require('./workloads.js');

const args = process.argv.slice(2);
const runsArg = args.find((a) => a.startsWith('--runs='));
const RUNS = runsArg ? Math.max(1, Number(runsArg.split('=')[1]) || 3) : 3;
const JSON_OUT = args.includes('--json');

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function benchWorkload(w) {
  // Warmup
  let warmSmall = 0;
  for (let i = 0; i < w.buildings.length; i++) {
    if (G.belowMinDwellingSize(w.buildings[i].ring, w.settings.amahM)) warmSmall++;
  }
  const warmRes = G.runPipeline(w.buildings, w.settings, w.pin);

  const prefilterSamples = [];
  const pipelineSamples = [];
  const combinedSamples = [];
  const stageSamples = {};

  for (let r = 0; r < RUNS; r++) {
    const t0 = performance.now();
    let tooSmall = 0;
    for (let i = 0; i < w.buildings.length; i++) {
      if (G.belowMinDwellingSize(w.buildings[i].ring, w.settings.amahM)) tooSmall++;
    }
    const t1 = performance.now();
    const res = G.runPipeline(w.buildings, w.settings, w.pin);
    const t2 = performance.now();

    if (tooSmall !== warmSmall) throw new Error('non-deterministic size filter');
    prefilterSamples.push(t1 - t0);
    pipelineSamples.push(t2 - t1);
    combinedSamples.push(t2 - t0);
    for (const [k, v] of Object.entries(res.engineTimings || {})) {
      if (!stageSamples[k]) stageSamples[k] = [];
      stageSamples[k].push(v);
    }
  }

  const stages = {};
  for (const [k, arr] of Object.entries(stageSamples)) {
    stages[k] = Number(median(arr).toFixed(2));
  }

  return {
    name: w.name,
    label: w.label,
    buildings: w.buildings.length,
    clusters: warmRes.clusters.length,
    mode: warmRes.mode,
    tooSmall: warmSmall,
    prefilterMs: Number(median(prefilterSamples).toFixed(2)),
    pipelineMs: Number(median(pipelineSamples).toFixed(2)),
    combinedMs: Number(median(combinedSamples).toFixed(2)),
    stages,
  };
}

function benchAuditBuffers(denseBuildings) {
  const sample = denseBuildings.slice(0, 200);
  // Warmup
  for (const b of sample) G.bufferRing(b.ring, 33.92);
  const times = [];
  for (let r = 0; r < RUNS; r++) {
    const t0 = performance.now();
    let totalPts = 0;
    for (const b of sample) {
      const loops = G.bufferRing(b.ring, 33.92);
      for (const l of loops) totalPts += l.length;
    }
    times.push(performance.now() - t0);
    if (totalPts === 0) throw new Error('empty bufferRing output');
  }
  return {
    name: 'audit-buffer-200',
    label: 'Audit 70⅔-amah bufferRing (200 buildings)',
    buildings: sample.length,
    combinedMs: Number(median(times).toFixed(2)),
  };
}

const workloads = getAllWorkloads();
const results = workloads.map(benchWorkload);
const auditBuffer = benchAuditBuffers(workloads[0].buildings);

const suiteTotalMs = Number(
  (results.reduce((s, r) => s + r.combinedMs, 0) + auditBuffer.combinedMs).toFixed(2),
);

const output = {
  node: process.version,
  runsPerWorkload: RUNS,
  workloads: results,
  auditBuffer,
  suiteTotalMs,
};

if (JSON_OUT) {
  console.log(JSON.stringify(output, null, 2));
} else {
  console.log(`Techum Halachic Engine Benchmark (Node ${process.version}, median of ${RUNS} runs after 1 warmup)\n`);
  for (const r of results) {
    console.log(
      `${r.name.padEnd(26)} | ${String(r.buildings).padStart(6)} bldgs | prefilter ${r.prefilterMs.toFixed(1).padStart(6)} ms | pipeline ${r.pipelineMs.toFixed(1).padStart(7)} ms | combined ${r.combinedMs.toFixed(1).padStart(7)} ms`,
    );
    const topStages = Object.entries(r.stages)
      .filter(([k]) => k !== 'total' && k !== 'settlementMerges')
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([k, v]) => `${k}=${v.toFixed(1)}ms`)
      .join(', ');
    console.log(`${''.padEnd(26)}   top stages: ${topStages}`);
  }
  console.log(
    `${auditBuffer.name.padEnd(26)} | ${String(auditBuffer.buildings).padStart(6)} bldgs | combined ${auditBuffer.combinedMs.toFixed(1).padStart(7)} ms`,
  );
  console.log(`\nSUITE TOTAL (all 6 workloads + audit buffers): ${suiteTotalMs.toFixed(1)} ms`);
}
