const assert = require('node:assert/strict');
const D = require('../js/data.js').TechumData;
const S = require('../js/settings.js').TechumSettings;
const K = require('../js/kml.js').TechumKML;
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (e) { console.error('FAIL  ' + name + ' — ' + e.message); process.exitCode = 1; }
}

test('classification table separates dwelling/non/review/unknown', () => {
  assert.equal(D.classify({ building: 'house' }).klass, 'dwelling');
  assert.equal(D.classify({ building: 'warehouse' }).klass, 'non');
  assert.equal(D.classify({ building: 'hotel' }).klass, 'review');
  for (const building of ['office', 'industrial', 'commercial', 'factory']) {
    assert.equal(D.classify({ building }).klass, 'review', `${building} needs factual beis-dirah review`);
  }
  assert.equal(D.classify({ building: 'retail' }).klass, 'non');
  for (const building of ['church', 'chapel', 'cathedral', 'mosque', 'temple', 'fire_station']) {
    assert.equal(D.classify({ building }).klass, 'review', `${building} may have a resident dirah (SA 398:6)`);
  }
  assert.equal(D.classify({ building: '<img onerror=alert(1)>' }).klass, 'unknown');
});

test('unlabeled Overture subtypes follow the equivalent class', () => {
  const sub = (overture_subtype) => D.classify({ building: 'yes', overture_subtype }).klass;
  assert.equal(sub('outbuilding'), 'non', 'sheds/garages are not a beis dirah');
  assert.equal(sub('residential'), 'dwelling');
  assert.equal(sub('agricultural'), 'review', 'may be a farmhouse');
  assert.equal(sub('industrial'), 'review');
  assert.equal(sub('military'), 'unknown', 'barracks can be dwellings');
  assert.equal(sub('constructor'), 'unknown', 'unmapped/prototype keys stay unknown');
  assert.equal(D.classify({ building: 'house', overture_subtype: 'outbuilding' }).klass, 'dwelling',
    'an explicit class wins over the broad subtype');
});

test('data confidence is deterministic and does not claim map completeness', () => {
  const report = D.computeDataConfidence([
    { tags: { building: 'house' }, ringLatLon: [{}, {}, {}] },
    { tags: { building: 'hotel' }, ringLatLon: [{}, {}, {}] },
    { tags: { building: 'yes' }, ringLatLon: [{}, {}, {}] },
    { tags: { building: 'warehouse' }, ringLatLon: [] },
  ]);
  assert.equal(report.total, 4);
  assert.deepEqual(report.counts, { dwelling: 1, non: 1, review: 1, unknown: 1, invalidGeometry: 1 });
  assert.equal(report.taggedRate, 0.75);
  assert.equal(report.needsReview, 3);
  assert.match(report.limitations[0], /not whether every real building/i);
});

test('Photon autocomplete labels are readable and deduplicated', () => {
  assert.equal(D._internals.photonLabel({
    housenumber: '10', street: 'Downing Street', city: 'London', state: 'London',
    postcode: 'SW1A 2AA', country: 'United Kingdom',
  }), '10 Downing Street, London, SW1A 2AA, United Kingdom');
  assert.deepEqual(D._internals.dedupeAutocompleteResults([
    { lat: 1, lon: 2, label: '437 State Highway 42, Woodbourne, New York' },
    { lat: 1.0001, lon: 2.0001, label: '  437 State Highway 42,  Woodbourne, New York  ' },
    { lat: 3, lon: 4, label: 'Woodbourne, New York' },
  ]).map((result) => result.label), [
    '437 State Highway 42, Woodbourne, New York',
    'Woodbourne, New York',
  ]);
});

test('address entry requires choosing an autocomplete suggestion and location fills the address', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const main = fs.readFileSync(path.join(__dirname, '..', 'js', 'main.js'), 'utf8');
  assert.doesNotMatch(html, /id=["']btn-search["']/);
  assert.doesNotMatch(main, /function onSearch\s*\(/);
  assert.match(main, /Choose one of the suggested addresses before continuing/);
  assert.match(main, /const result = await D\.reverseGeocode\(lat, lon\)/);
  assert.match(main, /document\.getElementById\('address'\)\.value = label/);
  assert.match(main, /scheduleAutomaticCalculation\(\)/);
  assert.match(main, /function reviewPinPlacementCandidate\(\)/);
  assert.doesNotMatch(main, /function snapPinToFootprint\(\)/);
  assert.match(main, /The calculator has <b>not moved it<\/b>/);
  assert.match(main, /id="btn-use-mapped-pin"/);
  assert.match(main, /id="btn-keep-exact-pin"/);
  assert.equal(typeof D.reverseGeocode, 'function');
});

test('accuracy uncertainty is prominent and review work is impact-ranked', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'js', 'main.js'), 'utf8');
  const experience = fs.readFileSync(path.join(__dirname, '..', 'js', 'design-experience.js'), 'utf8');
  assert.match(main, /City status needs rav review/);
  assert.match(main, /Building classification can move this boundary/);
  assert.match(main, /Review required before relying/);
  assert.match(main, /highest boundary impact first/);
  assert.match(main, /items\.slice\(0, 20\)/);
  assert.match(main, /starting place.*outer edge.*home city.*nearby/);
  assert.match(experience, /blockingAlerts\.forEach\(\(node\) => card\.append\(node\)\)/);
  assert.match(experience, /Rav review checklist/);
  assert.match(experience, /btn-inspect-map/);
  assert.match(experience, /Squared city \+ 2,000 amos/);
});

test('calm map defaults keep only the home audit label and collapse the mobile key', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'js', 'main.js'), 'utf8');
  const experience = fs.readFileSync(path.join(__dirname, '..', 'js', 'design-experience.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'css', 'design-experience.css'), 'utf8');
  assert.match(main, /if \(isHome\) L\.marker/);
  assert.match(experience, /class="map-key-toggle"/);
  assert.match(experience, /mapKey\.classList\.toggle\('open'\)/);
  assert.match(css, /#simple-map-key\.open \.map-key-items/);
});

test('simplified design directions calculate automatically and keep advanced controls progressive', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const main = fs.readFileSync(path.join(__dirname, '..', 'js', 'main.js'), 'utf8');
  const experience = fs.readFileSync(path.join(__dirname, '..', 'js', 'design-experience.js'), 'utf8');
  assert.match(html, /\(\?:\[1-9\]\|10\)/);
  assert.match(html, /: '10';/);
  assert.match(main, /const isSimplifiedDirection = \/\^\(9\|10\)\$\//);
  assert.match(main, /scheduleAutomaticCalculation\(\)/);
  assert.match(main, /params\.has\('draftLat'\) && params\.has\('draftLon'\)/);
  assert.match(main, /layers\.Satellite = originalMapLayer/);
  assert.match(main, /layers\['Street map'\] = illustratedMapLayer/);
  assert.match(main, /showDestinationCheck\(e\.latlng\)/);
  assert.match(experience, /quickSettings\.id = 'simple-quick-settings'/);
  assert.match(experience, /simple-settings-summary/);
  assert.match(experience, /quick-shevisa-mode/);
  assert.match(experience, /result-point-angle/);
  assert.match(experience, /mapKey\.id = 'simple-map-key'/);
  assert.match(experience, /Starting place/);
  assert.match(experience, /simple-review-notes/);
  assert.match(experience, /Calculation details/);
  assert.match(experience, /document\.body\.append\(drawer\)/);
  assert.match(experience, /const design = isDesignPreview \? requestedDesign : '10'/);
  assert.match(experience, /if \(node\.tagName !== 'FOOTER'\) movable\.push\(node\)/);
  assert.match(experience, /Review controls/);
});

test('reference pink and green palette is shared by map, UI, PNG, and PDF exports', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'js', 'main.js'), 'utf8');
  const experience = fs.readFileSync(path.join(__dirname, '..', 'js', 'design-experience.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const baseCss = fs.readFileSync(path.join(__dirname, '..', 'css', 'style.css'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'css', 'design-experience.css'), 'utf8');
  assert.match(main, /pink: '#F0A1B7'/);
  assert.match(main, /green: '#C8DF97'/);
  assert.match(main, /fillColor: MAP_PALETTE\.pink/);
  assert.match(main, /fillColor: MAP_PALETTE\.green/);
  assert.match(main, /pdf\.setFillColor\(240, 161, 183\)/);
  assert.match(main, /pdf\.setFillColor\(200, 223, 151\)/);
  assert.match(experience, /Pink area = the current draft/);
  assert.match(html, /<strong>Pink:<\/strong>/);
  assert.match(html, /<strong>Pale green dashed:<\/strong>/);
  assert.match(baseCss, /\.ln\.techum \{ border-color: #a94364/);
  assert.match(css, /--dx-pink:\s*#f0a1b7/);
  assert.match(css, /--dx-green:\s*#c8df97/);
});

test('reverse geocoding is proxied and validated by the Worker', () => {
  const worker = fs.readFileSync(path.join(__dirname, '..', 'worker', 'index.ts'), 'utf8');
  const data = fs.readFileSync(path.join(__dirname, '..', 'js', 'data.js'), 'utf8');
  assert.match(worker, /async function reverseGeocode\(request: Request, env: Env\)/);
  assert.match(worker, /url\.pathname === '\/api\/reverse-geocode'/);
  assert.match(worker, /reverse:\$\{lat\.toFixed\(5\)\},\$\{lon\.toFixed\(5\)\}/);
  assert.match(data, /'\/api\/reverse-geocode\?' \+ params\.toString\(\)/);
});

test('agent performance reports stay out of the public calculator UI', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'js', 'main.js'), 'utf8');
  const analytics = fs.readFileSync(path.join(__dirname, '..', 'analytics.html'), 'utf8');
  assert.doesNotMatch(main, /Copy agent report|btn-copy-performance|paste it into an agent task/);
  assert.match(analytics, /Calculation performance reports/);
  assert.match(analytics, /Copy report/);
});

test('ordinary users get one automatic Overture result with optional corrections', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const main = fs.readFileSync(path.join(__dirname, '..', 'js', 'main.js'), 'utf8');
  assert.doesNotMatch(html, /Compare Overture GeoJSON|btn-import-overture/);
  assert.match(html, /Two-click rectangle/);
  assert.match(main, /Automatic building map ready/);
  assert.match(main, /submitBuildingCorrection/);
  assert.equal(S.DEFAULTS.showVerifiedOnly, false);
});

test('automatic result keeps messages, exposes a retry, and keeps the audit toggle reachable', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const main = fs.readFileSync(path.join(__dirname, '..', 'js', 'main.js'), 'utf8');
  const design = fs.readFileSync(path.join(__dirname, '..', 'js', 'design-experience.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'css', 'design-experience.css'), 'utf8');
  assert.match(html, /id="btn-retry"/);
  assert.match(main, /setRetryVisible\(!succeeded\)/);
  assert.match(main, /btn-retry'\)\.addEventListener\('click', \(\) => calculate\(false\)\)/);
  assert.doesNotMatch(css, /body\.has-result #status\s*\{[^}]*display:\s*none/s);
  assert.match(css, /body\.has-result #status\s*\{[^}]*display:\s*block/s);
  assert.match(design, /mapDisplayDetails\.prepend\(methodCallout\)/);
  assert.match(design, /location\.hostname === 'localhost'/);
});

test('a forced map-data refresh drops force after the first fill retry', () => {
  const data = fs.readFileSync(path.join(__dirname, '..', 'js', 'data.js'), 'utf8');
  assert.match(data, /activeForce = force/);
  assert.match(data, /if \(activeForce\) \{ activeForce = false; params\.delete\('force'\); \}/);
});

test('analytics drops the empty address-search views and reports every export format and mode', () => {
  const analytics = fs.readFileSync(path.join(__dirname, '..', 'analytics.html'), 'utf8');
  assert.doesNotMatch(analytics, /Address searches|Top address searches/);
  assert.match(analytics, /Exports \(all formats\)/);
  assert.match(analytics, /agg\.modes\.building/);
  const worker = fs.readFileSync(path.join(__dirname, '..', 'worker', 'index.ts'), 'utf8');
  assert.match(worker, /strftime\('%Y-%m-%d', \(t \/ 1000\) - \(\?1 \* 60\)/);
  assert.match(worker, /json_extract\(payload, '\$\.mode'\) = 'building'/);
});

test('audit map and city-status controls use the correct merge stage', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'js', 'main.js'), 'utf8');
  assert.match(main, /const settlementClusters = res\.clusters/);
  assert.match(main, /const qualificationClusters = res\.qualificationClusters/);
  assert.match(main, /visibleSettlements\.slice\(0, 40\)/);
  assert.match(main, /qualificationClusters\.forEach/);
  assert.match(main, /Use provisional six-footprint proxy/);
  assert.match(main, /Qualifies: 3 courtyards × 2 houses/);
  assert.match(main, /Qualifies: at least 50 residents/);
  assert.match(main, /qualification evidence/);
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /Six mapped footprints are only a provisional fallback/);
  assert.doesNotMatch(html, /City threshold: 6 houses/);
  for (const asset of ['style.css', 'geometry.js', 'data.js', 'settings.js', 'map-export.js', 'main.js']) {
    assert.match(html, new RegExp(asset.replace('.', '\\.') + '\\?v=(?:202607(?:14-(?:2|3)|15-[1-6]|20-1)|2026100[56]-[12]|20261023-[12]|20261109-[12]|20261110-[12]|20261125-[6-8]|2026112[67]-[1-9]|20261207-[1-9]|202612(?:2[3-9]|3[01])-[1-9])'));
  }
});

test('Google Maps is preferred with a metered same-site config and original-map fallback', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'js', 'main.js'), 'utf8');
  const worker = fs.readFileSync(path.join(__dirname, '..', 'worker', 'index.ts'), 'utf8');
  const config = fs.readFileSync(path.join(__dirname, '..', 'worker', 'map-config.ts'), 'utf8');
  assert.match(main, /fetch\('\/api\/map-config'/);
  assert.match(main, /maps\.googleapis\.com\/maps\/api\/js/);
  assert.match(main, /gm_authFailure/);
  assert.match(main, /disableGoogleMap/);
  assert.match(main, /switchBaseLayer\(originalMapLayer\)/);
  assert.match(main, /if \(!userSelectedBaseLayer\) switchBaseLayer\(googleBaseLayer\)/);
  assert.match(main, /prepareGoogleExportUnderlay/);
  assert.doesNotMatch(main, /restoreLayer === googleBaseLayer/);
  assert.match(main, /maps\.googleapis\.com\/maps\/api\/staticmap/);
  assert.match(main, /crossOrigin = 'anonymous'/);
  assert.match(main, /The map or calculation changed during export/);
  assert.match(main, /mapExportInProgress/);
  assert.match(main, /waitForBaseLayerReady\(originalMapLayer\)/);
  assert.match(main, /fallbackBasemap = 'original satellite map'/);
  assert.match(main, /calculated boundaries are unchanged/i);
  assert.match(main, /leaflet-tile-loaded/);
  assert.match(main, /originalBaseLayer === googleBaseLayer/);
  assert.match(main, /app\.inert = true/);
  assert.match(main, /activeBaseLayer !== original\.baseLayer/);
  assert.match(main, /state\.result !== original\.result/);
  assert.doesNotMatch(main, /exportLock = lockMapExportState\(\);[\s\S]{0,120}map\.invalidateSize\(\)/);
  assert.match(main, /normalizeLeafletExportSvg/);
  assert.match(main, /onclone: normalizeLeafletExportSvg/);
  assert.match(main, /leaflet-overlay-pane > svg\.leaflet-zoom-animated/);
  assert.doesNotMatch(main, /\/api\/map-export-tile/);
  assert.match(worker, /issueGoogleMapConfig/);
  assert.match(config, /DEFAULT_GOOGLE_MAPS_DAILY_CAP = 30;/);
  assert.match(config, /ON CONFLICT\(usage_date\) DO UPDATE/);
  assert.match(config, /MAP_CONFIG_RATE_LIMITER\.limit/);
});

test('settings profile and non-default analytics stay deterministic', () => {
  const ci = S.applyProfile({ ...S.DEFAULTS }, 'chazon-ish');
  assert.equal(S.effectiveProfile(ci), 'chazon-ish');
  assert.equal(ci.overlapPolicy, 'join-redraw');
  ci.karpef = false;
  assert.equal(S.effectiveProfile(ci), 'custom');
  assert.equal(S.diffFromDefaults(ci).karpef, false);
});

test('snapshot replay preserves legacy overlap choices and explicit modern policies', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'js', 'main.js'), 'utf8');
  const source = main.slice(main.indexOf('  function applySnapshot('), main.indexOf('  async function browseRegistry('));
  for (const [saved, expected] of [
    [{ overlapMerge: true }, 'join-redraw'],
    [{ overlapMerge: false }, 'no-join'],
    [{ overlapMerge: true, overlapPolicy: 'join-no-redraw' }, 'join-no-redraw'],
  ]) {
    let persisted;
    let computed;
    const context = {
      state: {}, settings: {}, S: { ...S, save: (value) => { persisted = value; } },
      G: { makeProjection: () => ({}) }, map: { setView() {} },
      setPin() {}, prepareBuildings() {}, setStatus() {}, track() {},
      clearTimeout() {}, automaticCalculationTimer: null, cancelCalculation() {}, cancelMapMode() {}, refreshSettingsInputs() {},
      saveSettings: () => context.S.save(context.settings),
      document: { getElementById: () => ({ value: '' }) },
      recompute: () => { computed = context.settings; },
    };
    const apply = vm.runInNewContext(`(${source})`, context);
    apply({ format: 'techum-snapshot', version: '1.1.0 (2026-07-10)',
      pin: { lat: 41, lon: -74 }, rawBuildings: [],
      settings: { ...saved, maxBuildings: 30000, showVerifiedOnly: true },
    });
    assert.equal(computed.overlapPolicy, expected);
    assert.equal(persisted.overlapPolicy, expected);
    assert.equal(Object.hasOwn(persisted, 'overlapMerge'), false);
    assert.equal(persisted.maxBuildings, 30000, 'snapshot replay must retain unrelated settings');
    assert.equal(persisted.showVerifiedOnly, true);
  }
});

test('the public overlap default is one choice while rav mode preserves all three sourced approaches', () => {
  assert.equal(S.DEFAULTS.overlapPolicy, 'no-join');
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /value="no-join"/);
  assert.match(html, /value="join-no-redraw"/);
  assert.match(html, /value="join-redraw"/);
});

test('multi-region ribua and techum survive KML and GeoJSON export', () => {
  const square = (west, south, east, north) => [
    { lat: south, lon: west }, { lat: south, lon: east },
    { lat: north, lon: east }, { lat: north, lon: west },
  ];
  const layers = {
    cityRegions: [square(-74, 41, -73.9, 41.1), square(-73.95, 41.05, -73.85, 41.15)],
    techumRegions: [square(-74.1, 40.9, -73.8, 41.2), square(-74.05, 40.95, -73.75, 41.25)],
  };
  const kml = K.buildKML(layers, 'three-valued overlap');
  assert.match(kml, /City starting area \(ribua ha’ir\) — region 2 of 2/);
  assert.match(kml, /TECHUM boundary \(2000 amos\) — region 2 of 2/);
  const geojson = K.buildGeoJSON(layers, {});
  assert.equal(geojson.features.filter((feature) => feature.properties.layer === 'city-ribua').length, 2);
  assert.equal(geojson.features.filter((feature) => feature.properties.layer === 'techum').length, 2);
});

test('KML escapes dynamic description and names', () => {
  const kml = K.buildKML({
    pin: { lat: 1, lon: 2 },
    city: [{ lat: 1, lon: 2 }, { lat: 1, lon: 3 }, { lat: 2, lon: 3 }],
  }, '<script>alert(1)</script>&');
  assert.ok(!kml.includes('<script>'));
  assert.ok(kml.includes('&lt;script&gt;alert(1)&lt;/script&gt;&amp;'));
});

test('validated enclosures can be drawn easily but remain inactive by default', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const mainJs = fs.readFileSync(path.join(__dirname, '..', 'js', 'main.js'), 'utf8');
  assert.match(html, /id="btn-draw-perimeter"/);
  assert.match(mainJs, /startDrawing\('enclosure'\)/);
  assert.match(mainJs, /settings\.useValidatedPerimeter = false/);
});

test('rav-validated residential perimeters are separate zero-house joining inputs', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const mainJs = fs.readFileSync(path.join(__dirname, '..', 'js', 'main.js'), 'utf8');
  assert.match(html, /id="btn-draw-join-perimeter"/);
  assert.match(mainJs, /startDrawing\('join-perimeter'\)/);
  assert.match(mainJs, /joinOnly: true/);
});

test('KML can carry advanced audit footprints and measurement lines', () => {
  const triangle = [{ lat: 1, lon: 2 }, { lat: 1, lon: 3 }, { lat: 2, lon: 3 }];
  const kml = K.buildKML({
    buildings: [triangle], settlements: [triangle],
    auditLines: [{ name: '70 2/3 amah gap', description: '<review>', path: triangle.slice(0, 2) }],
  }, 'audit');
  assert.match(kml, /Mapped building 1/);
  assert.match(kml, /Derived settlement 1/);
  assert.match(kml, /70 2\/3 amah gap/);
  assert.ok(kml.includes('&lt;review&gt;'));
});

test('GeoJSON audit export is closed, structured, and review-labelled', () => {
  const triangle = [{ lat: 1, lon: 2 }, { lat: 1, lon: 3 }, { lat: 2, lon: 3 }];
  const geojson = K.buildGeoJSON({
    pin: triangle[0], techum: triangle, buildings: [triangle],
    auditLines: [{ name: 'join', kind: 'threshold', path: triangle.slice(0, 2) }],
  }, { engineVersion: 'test' });
  assert.equal(geojson.properties.draft, true);
  assert.equal(geojson.properties.engineVersion, 'test');
  assert.deepEqual(geojson.features[1].geometry.coordinates[0][0],
    geojson.features[1].geometry.coordinates[0].at(-1));
  assert.ok(geojson.features.some((f) => f.properties.layer === 'audit-measurement'));
});

test('KMZ export is a valid single-file ZIP containing doc.kml', () => {
  const bytes = K.buildKMZ('<?xml version="1.0"?><kml/>');
  assert.equal(Buffer.from(bytes).readUInt32LE(0), 0x04034b50);
  assert.equal(Buffer.from(bytes).readUInt32LE(bytes.length - 22), 0x06054b50);
  assert.ok(Buffer.from(bytes).includes(Buffer.from('doc.kml')));
});

test('manual footprint import accepts Polygon and MultiPolygon without polygon holes', () => {
  const footprints = K.parseGeoJSONFootprints({ type: 'FeatureCollection', features: [
    { type: 'Feature', geometry: { type: 'Polygon', coordinates: [
      [[2, 1], [3, 1], [3, 2], [2, 1]], [[2.1, 1.1], [2.2, 1.1], [2.1, 1.2], [2.1, 1.1]],
    ] } },
    { type: 'Feature', geometry: { type: 'MultiPolygon', coordinates: [
      [[[4, 3], [5, 3], [5, 4], [4, 3]]], [[[6, 5], [7, 5], [7, 6], [6, 5]]],
    ] } },
  ] });
  assert.equal(footprints.length, 3);
  assert.deepEqual(footprints[0][0], { lat: 1, lon: 2 });
  assert.equal(footprints[0].length, 3, 'closing coordinate is removed');
});

test('wide expansion areas are split into Worker-sized requests and merged by id', () => {
  const small = { south: 41.70, west: -74.60, north: 41.72, east: -74.57 };
  assert.deepEqual(D._internals.splitServerBBox(small), [small], 'ordinary areas stay one exact request');
  const wide = { south: 40.55, west: -74.08, north: 40.79, east: -73.83 };
  const parts = D._internals.splitServerBBox(wide);
  assert.ok(parts.length > 1);
  const area = (b) => (b.north - b.south) * (b.east - b.west);
  assert.ok(Math.abs(parts.reduce((sum, b) => sum + area(b), 0) - area(wide)) < 1e-9, 'parts tile the area exactly');
  for (const part of parts) {
    assert.ok(part.north > part.south && part.east > part.west);
    assert.ok(part.south >= wide.south && part.north <= wide.north && part.west >= wide.west && part.east <= wide.east);
  }
  const ring = [{ lat: 1, lon: 1 }, { lat: 1, lon: 2 }, { lat: 2, lon: 1 }];
  const merged = D._internals.mergeServerResponses([
    { buildings: [{ id: 'a', ringLatLon: ring }, { id: 'b', ringLatLon: ring }], fetchedAt: '2026-10-02T00:00:00Z',
      checkedAt: '2026-10-02T00:00:00Z', fromCache: true, source: 'local-overture', release: '2026-06-17.0',
      correctionsApplied: 1, correctionIds: ['c1'] },
    { buildings: [{ id: 'b', ringLatLon: ring }, { id: 'c', ringLatLon: ring }], fetchedAt: '2026-10-01T00:00:00Z',
      checkedAt: '2026-10-03T00:00:00Z', fromCache: false, source: 'overture-tiles', release: '2026-06-17.0 + 2026-09-23.1',
      correctionsApplied: 2, correctionIds: ['c1', 'c2'] },
  ]);
  assert.deepEqual(merged.buildings.map((b) => b.id), ['a', 'b', 'c']);
  assert.equal(merged.fetchedAt, '2026-10-01T00:00:00Z');
  assert.equal(merged.fromCache, false);
  assert.equal(merged.source, 'overture-tiles');
  assert.equal(merged.release, '2026-06-17.0 + 2026-09-23.1');
  assert.equal(merged.correctionsApplied, 2, 'a correction overlapping two blocks is counted once');
});

test('only brief Worker fill contention is retried automatically', () => {
  assert.ok(D._internals.retryDelayMs(429, '1', 0) >= 1000);
  assert.equal(D._internals.retryDelayMs(429, '60', 0), null, 'per-network rate limits surface to the user');
  assert.equal(D._internals.retryDelayMs(429, '1', 3), null, 'retries are bounded');
  assert.equal(D._internals.retryDelayMs(502, '1', 0), null);
});

test('snapshots record and restore the shared-correction count used in the audit', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'js', 'main.js'), 'utf8');
  assert.match(main, /correctionsApplied: state\.correctionsApplied \|\| 0/);
  assert.match(main, /state\.correctionsApplied = Number\(snap\.correctionsApplied\) \|\| 0/);
});

test('a failed wider expansion pass keeps the completed pass, flagged as incomplete (spec rev. 18.1)', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'js', 'main.js'), 'utf8');
  assert.match(main, /if \(iteration > 0 && state\.result\) \{[\s\S]{0,400}state\.dataCapHit = true;\s*state\.dataCapReason = 'failed';/);
  assert.doesNotMatch(main, /the boundary is an inner bound/);
});

test('background engine loads the same geometry.js build as the page', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'analysis-worker.js'), 'utf8');
  const imported = [];
  const self = { location: { search: '?v=page-build' } };
  vm.runInNewContext(source, { self, importScripts: (url) => imported.push(url), performance: { now: () => 0 } });
  assert.deepEqual(imported, ['geometry.js?v=page-build']);
  const main = fs.readFileSync(path.join(__dirname, '..', 'js', 'main.js'), 'utf8');
  assert.match(main, /new Worker\('js\/analysis-worker\.js' \+ geometryAssetVersion\(\)\)/);
  assert.match(main, /querySelector\('script\[src\*="js\/geometry\.js"\]'\)/);
});

test('a failed re-analysis clears the old boundary instead of leaving it looking current', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'js', 'main.js'), 'utf8');
  assert.match(main, /if \(skipRender\) throw error;[\s\S]{0,120}state\.result = null;\s*render\(\);\s*setStatus\('Recalculation failed: /);
});

test('analytics non-defaults never carry reviewer records, only their counts', () => {
  const stored = S.normalize(JSON.parse(JSON.stringify(S.DEFAULTS)));
  assert.deepEqual(S.diffFromDefaults(stored), {}, 'JSON-roundtripped empty review objects are not reported');
  stored.cityQualificationOverrides = { 'cluster:v2:7:abc': { decision: true, basis: 'rav-attestation',
    evidence: 'Private note from the rav', memberIds: ['w1@0,0,1,1'] } };
  const diff = S.diffFromDefaults(stored);
  assert.deepEqual(diff, { cityQualificationOverridesCount: 1 });
  assert.doesNotMatch(JSON.stringify(diff), /Private note|w1@/);
});

test('settings save failures are reported and a stored perimeter flag is not restored', () => {
  const saved = globalThis.localStorage;
  try {
    globalThis.localStorage = { setItem() { throw new Error('quota'); },
      getItem: () => JSON.stringify({ useValidatedPerimeter: true, dataSourceVersion: 2 }) };
    assert.equal(S.save({}), false);
    assert.equal(S.load().useValidatedPerimeter, false, 'the perimeter itself is never persisted');
  } finally { globalThis.localStorage = saved; }
  const main = fs.readFileSync(path.join(__dirname, '..', 'js', 'main.js'), 'utf8');
  assert.match(main, /settingsSaveFailed = !S\.save\(settings\)/);
  assert.doesNotMatch(main, /[^!]S\.save\(settings\)/, 'every save goes through saveSettings()');
  assert.match(main, /\$\('use-perimeter'\)\.checked = !!settings\.useValidatedPerimeter && !!state\.validatedPerimeter/);
});

test('browser building cache keys are versioned with the pinned Overture release', () => {
  const overture = fs.readFileSync(path.join(__dirname, '..', 'worker', 'overture.ts'), 'utf8');
  const release = overture.match(/OVERTURE_RELEASE = '([^']+)'/)[1];
  assert.ok(D._internals.CACHE_VERSION.startsWith(release + '#'),
    'bump CACHE_VERSION in js/data.js when worker/overture.ts adopts a new release');
  const bbox = { south: 41.7, west: -74.6, north: 41.72, east: -74.57 };
  assert.equal(D._internals.cacheKey(bbox), `${D._internals.CACHE_VERSION}|${D._internals.bboxKey(bbox)}`);
});

test('PDF summary, recalculation, and race guards follow the current result', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'js', 'main.js'), 'utf8');
  assert.doesNotMatch(main, /getElementById\('results'\)\.innerText/, 'collapsed review notes must reach the PDF');
  assert.match(main, /'CALCULATION SUMMARY\\n' \+ resultSummaryText/);
  assert.match(main, /const onChange = \(\) => \{ saveSettings\(\); if \(state\.result\) recompute\(\); \}/);
  assert.match(main, /state\.manualBuildings = \[\]; if \(state\.result\) \{ prepareBuildings\(\); recompute\(\); \}/);
  assert.match(main, /if \(!state\.pin \|\| !state\.proj\) return null;/);
  const calc = main.slice(main.indexOf('  async function calculate('), main.indexOf('  function renderPerformanceReport('));
  assert.ok(calc.indexOf('state.proj = proj') > calc.indexOf('D.fetchBuildingsCached'), 'frame switches only after a fetch succeeds');
  assert.match(calc, /const startPin = state\.pin;/);
  assert.match(calc, /await nextPaint\(\);\s*if \(isStale\(\)\) return;\s*const renderStarted/);
  assert.match(main, /function invalidateCalculationForMovedPin\(\) \{\s*latestAnalysisId\+\+;/);
  assert.match(main, /if \(state\.validatedPerimeter\) \{\s*L\.polygon/);
  const geojson = main.slice(main.indexOf('  function exportGeoJSON('), main.indexOf('  function exportKMZ('));
  assert.doesNotMatch(geojson, /L\.polygon/, 'export must not draw map layers');
  const kml = main.slice(main.indexOf('  function buildKmlText('), main.indexOf('  function exportKML('));
  assert.match(kml, /if \(canRunComparisonAmah\(\)\)/);
  assert.match(main, /K\.buildKMZ\(buildKmlText\(res\)\)/, 'KMZ carries the same layers as KML');
});

test('snapshot and registry loads refresh settings, label, and in-flight work', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'js', 'main.js'), 'utf8');
  const apply = main.slice(main.indexOf('  function applySnapshot('), main.indexOf('  async function browseRegistry('));
  assert.match(apply, /cancelCalculation\(\);/);
  assert.match(apply, /refreshSettingsInputs\(\);/);
  assert.match(apply, /document\.getElementById\('address'\)\.value = label/);
  assert.match(main, /if \(!detail\.ok\) throw new Error/);
  const experience = fs.readFileSync(path.join(__dirname, '..', 'js', 'design-experience.js'), 'utf8');
  assert.match(experience, /addEventListener\('techum:settings-refreshed', updateSettingsSummary\)/);
});

test('map draw modes stay reachable and the drawer manages focus', () => {
  const experience = fs.readFileSync(path.join(__dirname, '..', 'js', 'design-experience.js'), 'utf8');
  assert.match(experience, /mapModeBar\.id = 'map-mode-bar'/);
  assert.match(experience, /\['btn-finish-building', 'btn-cancel-map-mode'\]/);
  assert.match(experience, /disableClickPropagation\(mapModeBar\)/);
  assert.match(experience, /classList\.contains\('map-mode-active'\) && document\.body\.classList\.contains\('design-settings-open'\)/);
  assert.match(experience, /getElementById\('design-drawer-close'\)\?\.focus\(\)/);
  const main = fs.readFileSync(path.join(__dirname, '..', 'js', 'main.js'), 'utf8');
  assert.match(main, /select\.dataset\.clusterKey = cluster\.key/);
  assert.match(main, /target\.focus\(\{ preventScroll: true \}\)/);
});

test('export libraries load lazily with subresource integrity and PNGs carry a caption', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const main = fs.readFileSync(path.join(__dirname, '..', 'js', 'main.js'), 'utf8');
  assert.doesNotMatch(html, /html2canvas|jspdf/, 'not loaded on every page view');
  assert.match(main, /html2canvas@1\.4\.1\/dist\/html2canvas\.min\.js[\s\S]{0,120}integrity: 'sha384-/);
  assert.match(main, /jspdf@2\.5\.2\/dist\/jspdf\.umd\.min\.js[\s\S]{0,120}integrity: 'sha384-/);
  assert.match(main, /script\.crossOrigin = 'anonymous'/);
  assert.match(main, /captureMapCanvas\(\{ caption: true \}\)/);
  assert.match(main, /\.leaflet-control-zoom, \.leaflet-control-layers/);
  const lines = require('../js/map-export.js').exportCaptionLines({ label: 'Woodbourne, NY', profileLabel: 'Chazon Ish', amahCm: 57.6 });
  assert.equal(lines[0], 'Woodbourne, NY');
  assert.match(lines[1], /Chazon Ish · amah 22\.68 in \(57\.6 cm\)/);
  assert.match(lines[2], /DRAFT .* not a psak/);
  assert.match(html, /<main id="app">/);
  assert.match(html, /rel="icon"/);
});

test('public guides name Overture as the footprint source', () => {
  for (const file of ['guide.html', path.join('he', 'index.html')]) {
    const html = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    assert.doesNotMatch(html, /footprints from OpenStreetMap|מ־OpenStreetMap/);
    assert.match(html, /Overture Maps/);
  }
});

// Spec rev. 18.1: load all the map data a result needs; say so when the data limit stops it.
test('the loader widens until dataFrontier asks for nothing, with only the building-count limit, and an incomplete result says so', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'js', 'main.js'), 'utf8');
  const experience = fs.readFileSync(path.join(__dirname, '..', 'js', 'design-experience.js'), 'utf8');
  assert.doesNotMatch(main, /maxExpandIterations|neededExpansion/);
  assert.equal('maxExpandIterations' in S.DEFAULTS, false);
  assert.match(main, /const needed = G\.dataFrontier\(state\.result, state\.proj, bbox, state\.proj\.toXY\(state\.pin\.lat, state\.pin\.lon\)\);/);
  assert.match(main, /if \(!needed && !further\) break;/);
  assert.match(main, /Incomplete — stopped after \$\{state\.rawBuildings\.length\} buildings/);
  assert.match(main, /\.\.\.\(state\.dataCapHit \? \{ dashArray: '10 7' \} : \{\}\)/);
  assert.match(main, /INCOMPLETE: the map data ran out/);
  // The data-limit note is first in the answer, before every other note.
  const panel = main.slice(main.indexOf('    const lines = [];'));
  assert.ok(panel.indexOf('data-limit') >= 0 && panel.indexOf('data-limit') < panel.indexOf('Provisional smaller boundary'));
  assert.match(experience, /incomplete\s*\?\s*'This result is incomplete'/);
  assert.match(experience, /Pink dashed area = an incomplete draft\. Do not rely on it\./);
});

test('extra lines are checked with dataFrontier and labelled incomplete when the loaded data does not cover them', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'js', 'main.js'), 'utf8');
  assert.match(main, /const res2Incomplete = scenarioIncomplete\(res2\)/);
  assert.match(main, /const resVIncomplete = scenarioIncomplete\(resV\)/);
  assert.match(main, /G\.dataFrontier\(scenario, state\.proj, state\.fetchBBox/);
  assert.match(main, /Comparison line incomplete/);
  assert.match(main, /Verified-dwellings line incomplete/);
  assert.match(main, /INCOMPLETE: needs map data that was not loaded/);
});

test('an exported PNG of an incomplete result says so in its caption; a complete one keeps its three lines', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'js', 'main.js'), 'utf8');
  const mapExport = require('../js/map-export.js');
  const plain = mapExport.exportCaptionLines({ label: 'Town', profileLabel: 'Mishna Berurah', amahCm: 48 });
  const cut = mapExport.exportCaptionLines({ label: 'Town', profileLabel: 'Mishna Berurah', amahCm: 48, incomplete: true });
  assert.equal(plain.length, 3);
  assert.equal(plain.some((line) => /INCOMPLETE/.test(line)), false);
  assert.equal(cut.length, 4);
  assert.match(cut[2], /^INCOMPLETE/);
  assert.match(main, /incomplete: state\.dataCapHit/);
});

// A re-analysis of the loaded buildings (a changed setting or profile) runs main.js recompute
// with the engine and calculate stubbed.
const pendingTests = [];
{
  const main = fs.readFileSync(path.join(__dirname, '..', 'js', 'main.js'), 'utf8');
  const source = main.slice(main.indexOf('  async function recompute(skipRender) {'), main.indexOf('  function cornersToLatLngs(corners) {'));
  const replay = async ({ more, fromSnapshot = false, dataCapHit = false, fetchBBox = { south: 0, west: 0, north: 1, east: 1 } }) => {
    const calls = { calculate: 0, render: 0 };
    const ctx = {
      state: { pin: { lat: 41, lon: -74 }, proj: { toXY: () => ({ x: 0, y: 0 }) }, buildings: [], fetchBBox,
        fromSnapshot, dataCapHit, dataCapReason: dataCapHit ? 'buildings' : null, result: null },
      latestAnalysisId: 0, isIncluded: () => true, geometrySettings: () => ({}),
      runPipelineAsync: async () => ({ mode: 'city' }), G: { dataFrontier: () => more },
      calculate: () => { calls.calculate++; }, render: () => { calls.render++; }, setRetryVisible: () => {}, setStatus: () => {},
    };
    await vm.runInNewContext(`(${source.trim()})()`, ctx);
    return { ...calls, dataCapHit: ctx.state.dataCapHit, reason: ctx.state.dataCapReason };
  };
  const wider = { south: -1, west: -1, north: 2, east: 2 };
  const name = 'after a changed setting needs more map data, a live result searches again, a snapshot is marked incomplete without refetching, a result already at the data limit stays marked, one needing nothing more is complete, and a snapshot with no recorded area is marked incomplete';
  pendingTests.push(Promise.all([replay({ more: wider }), replay({ more: wider, fromSnapshot: true }),
    replay({ more: wider, dataCapHit: true }), replay({ more: null, dataCapHit: true }), replay({ more: null, fromSnapshot: true, fetchBBox: null })])
    .then(([live, snapshot, capped, complete, unknown]) => {
      assert.deepEqual([live.calculate, live.render], [1, 0]);
      assert.deepEqual([snapshot.calculate, snapshot.render, snapshot.dataCapHit, snapshot.reason], [0, 1, true, 'snapshot']);
      assert.deepEqual([capped.calculate, capped.render, capped.dataCapHit], [0, 1, true]);
      assert.deepEqual([complete.calculate, complete.render, complete.dataCapHit], [0, 1, false]);
      assert.deepEqual([unknown.calculate, unknown.render, unknown.dataCapHit, unknown.reason], [0, 1, true, 'snapshot-area-unknown']);
      passed++; console.log('  ok  ' + name);
    })
    .catch((e) => { console.error('FAIL  ' + name + ' — ' + e.message); process.exitCode = 1; }));
}

// The whole widening loop, main.js calculate, with the map data and the engine stubbed. `wants` is
// what dataFrontier asks for after each pass and `past` what partnerReach asks for; `loads` is the
// building count of each load, or 'fail'.
{
  const main = fs.readFileSync(path.join(__dirname, '..', 'js', 'main.js'), 'utf8');
  const source = main.slice(main.indexOf('  async function calculate(forceFresh) {'), main.indexOf('  function renderPerformanceReport(perf) {'));
  const union = main.slice(main.indexOf('  function bboxUnionDeg(a, b) {'), main.indexOf('  async function calculate(forceFresh) {'));
  const run = async ({ loads, wants = [], past = [] }) => {
    const out = { fetches: 0, status: '' };
    const area = (n) => ({ south: -n, west: -n, north: n, east: n });
    const ctx = {
      state: { pin: { lat: 41, lon: -74 }, rawBuildings: [], result: null }, activeCalculationId: 0,
      settings: { fetchRadiusM: 1200, maxBuildings: 40000 }, isSimplifiedDirection: true, performance, setInterval, clearInterval,
      document: { getElementById: () => ({ getAttribute: () => 'false', hidden: false }) },
      D: { fetchBuildingsCached: async () => {
        const n = loads[out.fetches++];
        if (n === 'fail') throw new Error('map data busy');
        return { buildings: Array.from({ length: n }, () => 0) };
      } },
      G: { makeProjection: () => ({ toXY: () => ({ x: 0, y: 0 }) }), dataFrontier: () => wants.shift() || null, partnerReach: () => past.shift() || null },
      S: { effectiveProfile: () => 'mishna-berura', diffFromDefaults: () => ({}) }, bboxAround: () => area(1),
      nextPaint: async () => {}, setStatus: (text) => { out.status = text; }, techumBounds: () => null, map: {},
      recompute: async () => { ctx.state.result = { mode: 'city', from: ctx.state.rawBuildings.length }; },
    };
    for (const name of ['setRetryVisible', 'finishCalculationProgress', 'setCalculationStage', 'prepareBuildings',
      'reviewPinPlacementCandidate', 'render', 'renderPerformanceReport', 'track']) ctx[name] = () => {};
    await vm.runInNewContext(`${union}\n(${source.trim().replace(/\n    \/\/ Overture releases are immutable[\s\S]*$/, '\n  }')})()`, ctx);
    return { fetches: out.fetches, from: ctx.state.result.from, incomplete: ctx.state.dataCapHit, status: out.status };
  };
  const a = { south: -2, west: -2, north: 2, east: 2 };
  const name = 'after a finished line the loader looks past it once more: a wider load replaces the result; one over the building limit or one that fails keeps the finished line, not marked incomplete; a line that is not finished is still marked incomplete';
  pendingTests.push(Promise.all([
    run({ loads: [900, 1200], past: [a] }), run({ loads: [900, 40001], past: [a] }), run({ loads: [900, 'fail'], past: [a] }),
    run({ loads: [900, 1200, 40001], past: [a], wants: [null, a] }), run({ loads: [900, 40001], wants: [a] }), run({ loads: [900, 'fail'], wants: [a] }),
  ]).then(([wider, tooBig, failed, grew, unfinished, unfinishedFailed]) => {
    assert.deepEqual(wider, { fetches: 2, from: 1200, incomplete: false, status: '' });
    assert.deepEqual(tooBig, { fetches: 2, from: 900, incomplete: false, status: '' });
    assert.deepEqual([failed.from, failed.incomplete], [900, false]);
    assert.match(failed.status, /^Done — .*Could not load the wider area the city may extend into \(map data busy\)/);
    assert.deepEqual([grew.fetches, grew.from, grew.incomplete], [3, 1200, true], 'a town that grew and needs more is not finished');
    assert.deepEqual([unfinished.from, unfinished.incomplete], [900, true]);
    assert.deepEqual([unfinishedFailed.from, unfinishedFailed.incomplete], [900, true]);
    passed++; console.log('  ok  ' + name);
  }).catch((e) => { console.error('FAIL  ' + name + ' — ' + e.message); process.exitCode = 1; }));
}

test('typed coordinates go to that point, not to a street named after the numbers', () => {
  const point = D.parseCoordinates('39.5, -117.0');
  assert.deepEqual([point.lat, point.lon], [39.5, -117]);
  assert.deepEqual([D.parseCoordinates('41.117991 -74.059432').lon], [-74.059432]);
  for (const text of ['117 Main Street', '95, 20', '12, 200', 'Monsey']) assert.equal(D.parseCoordinates(text), null, text);
});

pendingTests.push((async () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'js', 'main.js'), 'utf8');
  const src = main.slice(main.indexOf('  function nextPaint() {'), main.indexOf('  // A finished run hides the strip'));
  const listeners = new Set();
  const document = { hidden: true, addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn) };
  let frame = null;
  const nextPaint = vm.runInNewContext(`(${src.trim()})`, { document, setTimeout, Promise, requestAnimationFrame: (fn) => { frame = fn; } });
  const inTime = (promise) => Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Error('still waiting for a frame')), 1000))]);
  await inTime(nextPaint()); // already hidden: does not ask for a frame
  assert.equal(frame, null);
  document.hidden = false;
  const hiddenWhileWaiting = nextPaint();
  assert.equal(typeof frame, 'function', 'a visible tab waits for its frame');
  document.hidden = true;
  for (const fn of [...listeners]) fn();
  await inTime(hiddenWhileWaiting);
  assert.equal(listeners.size, 0);
  document.hidden = false;
  const visible = nextPaint();
  frame();
  await inTime(visible);
  assert.equal(listeners.size, 0);
  passed++; console.log('  ok  a calculation goes on in a hidden tab, which draws no frames');
})().catch((e) => { console.error('FAIL  a calculation goes on in a hidden tab — ' + e.message); process.exitCode = 1; }));

Promise.all(pendingTests).then(() => console.log(`\n${passed} app tests passed`));
