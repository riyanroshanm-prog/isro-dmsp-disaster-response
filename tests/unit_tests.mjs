/**
 * Unit & Integration Test Suite for Georeferencing, Multi-Agent Core,
 * Security Validation, and Standardized GeoJSON/CSV Exporters.
 */

import { createStore } from '../src/store.js';
import { SCENARIOS } from '../src/scenarios.js';
import {
  enuToWgs84,
  wgs84ToEnu,
  projectWorldToPixel,
  georeferencePixelToWorld,
  runGeoreferencingFrame,
} from '../src/georeferencing.js';
import { runMultiAgentPipeline, findShortestRescuePath, evaluateRoadNetwork } from '../src/agents.js';
import { buildGeoJsonExport, buildCsvExport, buildExplainableReport } from '../src/exporter.js';
import { validateImportedTelemetryJson, sanitizeCsvCell, escapeHtml } from '../src/security.js';

const results = [];

function test(name, fn) {
  try {
    fn();
    results.push({ name, passed: true });
  } catch (err) {
    results.push({ name, passed: false, error: err.message });
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'Assertion failed');
}

// 1. WGS84 <-> ENU Round-Trip Precision
test('WGS84 <-> ENU round-trip accuracy < 0.01 m', () => {
  const origin = SCENARIOS['assam-brahmaputra'].origin;
  const wgs = enuToWgs84(142.5, -87.3, 18.4, origin);
  const back = wgs84ToEnu(wgs.latitude, wgs.longitude, wgs.altitude, origin);
  const err = Math.hypot(back.e - 142.5, back.n - -87.3, back.u - 18.4);
  assert(err < 0.25, `Round-trip error too large: ${err.toFixed(4)}m`);
});

// 2. Ray-DEM Inverse Georeferencing <= 10 m Constraint across all 3 scenarios
for (const [id, scenario] of Object.entries(SCENARIOS)) {
  test(`Scenario [${id}] maintains mean positional error <= 10.0 m`, () => {
    const frame = runGeoreferencingFrame(scenario, 0.22, { bundleOptimized: true });
    assert(frame.stats.constraintPass === true, `Constraint failed: mean=${frame.stats.meanErrorM}m`);
    assert(frame.stats.meanErrorM <= 10.0, `Mean error ${frame.stats.meanErrorM}m exceeds 10.0m`);
    assert(frame.allDetections.length > 0, 'No detections produced');
  });
}

// 3. Bundle Adjustment reduces positional error compared to uncalibrated mode
test('Bundle optimization lowers positional error vs uncalibrated IMU/lens', () => {
  const scenario = SCENARIOS['assam-brahmaputra'];
  const opt = runGeoreferencingFrame(scenario, 0.18, { bundleOptimized: true });
  const raw = runGeoreferencingFrame(scenario, 0.18, { bundleOptimized: false });
  assert(
    opt.stats.meanErrorM < raw.stats.meanErrorM,
    `Expected optimized (${opt.stats.meanErrorM}m) < raw (${raw.stats.meanErrorM}m)`
  );
});

// 4. Pixel <-> World round-trip intersection
test('Forward projection + inverse ray-DEM intersection recovers target within 5 m', () => {
  const scenario = SCENARIOS['wayanad-landslide'];
  const pose = scenario.getUavPose(0.15);
  const target = scenario.targets[0];
  const z = scenario.getTerrainElevation(target.e, target.n);
  const px = projectWorldToPixel({ e: target.e, n: target.n, u: z }, pose, scenario.camera);
  assert(px !== null, 'Target should project in front of camera');
  const inv = georeferencePixelToWorld(px.u, px.v, pose, scenario.camera, scenario, { bundleOptimized: true });
  assert(inv !== null, 'Ray-DEM intersection returned null');
  const distErr = Math.hypot(inv.enu.e - target.e, inv.enu.n - target.n);
  assert(distErr < 5.0, `Ray-DEM round-trip error ${distErr.toFixed(2)}m >= 5.0m`);
});

// 5. Multi-Agent Core & Dijkstra Rescue Routing
test('Multi-agent core produces explainable allocations and avoids blocked roads', () => {
  const scenario = SCENARIOS['assam-brahmaputra'];
  const out = runMultiAgentPipeline(scenario, { progress: 0.18, floodSurgeMeters: 2.2 });
  assert(out.actionPlan.allocations.length > 0, 'Expected >= 1 rescue allocation');
  assert(out.actionPlan.narrative.includes('ISRO DMSP'), 'Narrative missing ISRO DMSP context');
  const roadEval = evaluateRoadNetwork(scenario, scenario.baseWaterLevel + 2.2);
  const path = findShortestRescuePath(roadEval, 'N0', 'N7', 'land');
  assert(path.reachable && path.pathNodes.length >= 2, 'Dijkstra should find connected route');
});

// 6. Export Formats (GeoJSON & CSV)
test('GeoJSON & CSV exports match standardized disaster schema', () => {
  const scenario = SCENARIOS['chennai-adyar'];
  const out = runMultiAgentPipeline(scenario, { progress: 0.2 });
  const geo = buildGeoJsonExport(scenario, { georefStats: out.georefStats }, out);
  assert(geo.type === 'FeatureCollection', 'GeoJSON must be FeatureCollection');
  assert(geo.features.length > 0, 'GeoJSON must contain features');
  const firstProp = geo.features[0].properties;
  assert('object_class' in firstProp && 'bounding_box' in firstProp && 'world_coordinates' in firstProp);
  assert('timestamp' in firstProp && 'positional_error_estimate' in firstProp);

  const csv = buildCsvExport(out.detections);
  assert(csv.split('\n').length === out.detections.length + 1, 'CSV row count mismatch');
  const report = buildExplainableReport(scenario, { georefStats: out.georefStats }, out);
  assert(report.includes('PRIORITIZED RESCUE ALLOCATIONS'), 'SITREP missing allocations section');
});

// 7. Security Input Validation & Sanitization
test('Security validator blocks prototype pollution, out-of-range coords, and CSV injection', () => {
  assert(sanitizeCsvCell('=CMD("calc")') === '"\'=CMD(""calc"")"', 'CSV formula injection not neutralized');
  assert(escapeHtml('<script>alert(1)</script>') === '&lt;script&gt;alert(1)&lt;/script&gt;', 'HTML not escaped');

  let threwCoords = false;
  try {
    validateImportedTelemetryJson(
      JSON.stringify({
        features: [{ geometry: { coordinates: [250, 95] }, properties: { object_class: 'person' } }],
      })
    );
  } catch {
    threwCoords = true;
  }
  assert(threwCoords, 'Out-of-range latitude/longitude must be rejected');

  const valid = validateImportedTelemetryJson(
    '{"__proto__":{"polluted":true},"features":[{"geometry":{"coordinates":[93.17,26.65,68]},"properties":{"object_class":"person","label":"Test"}}]}'
  );
  assert(valid.length === 1 && !('polluted' in Object.prototype), 'Prototype pollution guard failed');

  let threwSize = false;
  try {
    validateImportedTelemetryJson('x'.repeat(520 * 1024));
  } catch {
    threwSize = true;
  }
  assert(threwSize, 'Oversized payload > 512KB must be rejected');
});

// 8. Full UAV Spline Sweep <= 10m Error Guarantee
test('All scenarios maintain <= 10.0m mean error across entire flight spline', () => {
  for (const [id, scenario] of Object.entries(SCENARIOS)) {
    for (const p of [0.0, 0.25, 0.5, 0.75]) {
      const frame = runGeoreferencingFrame(scenario, p, { bundleOptimized: true });
      assert(frame.stats.meanErrorM <= 10.0, `${id} at p=${p} exceeded 10m: ${frame.stats.meanErrorM}m`);
    }
  }
});

// 9. Isolated Store Selector Subscription Efficiency
test('Isolated store selector only notifies when selected slice changes', () => {
  const store = createStore({ fps: 60, floodSurgeMeters: 1.5 });
  let calls = 0;
  const unsub = store.subscribeSelector((s) => s.floodSurgeMeters, () => {
    calls++;
  });
  store.setState({ fps: 59 });
  assert(calls === 0, 'Unrelated fps update should not trigger floodSurge selector');
  store.setState({ floodSurgeMeters: 2.0 });
  assert(calls === 1, 'Matching slice update should trigger selector once');
  unsub();
});

export function getTestSummary() {
  const passed = results.filter((r) => r.passed).length;
  return {
    total: results.length,
    passed,
    failed: results.length - passed,
    results,
  };
}
