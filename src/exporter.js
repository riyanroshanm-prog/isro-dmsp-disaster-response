/**
 * Standardized Export Engine.
 * Produces compliant GeoJSON FeatureCollections, sanitized CSV tables,
 * and human-readable Explainable Action Reports (SITREP).
 */

import { sanitizeCsvCell } from './security.js';

/**
 * Build an RFC 7946 GeoJSON FeatureCollection from georeferenced detections.
 */
export function buildGeoJsonExport(scenario, state, activeData) {
  const features = activeData.detections.map((det) => ({
    type: 'Feature',
    id: det.id,
    geometry: {
      type: 'Point',
      coordinates: [
        det.world_coordinates[1], // GeoJSON order: [longitude, latitude, altitude]
        det.world_coordinates[0],
        det.world_coordinates[2],
      ],
    },
    properties: {
      id: det.id,
      label: det.label,
      object_class: det.object_class,
      bounding_box: det.bounding_box,
      world_coordinates: det.world_coordinates,
      timestamp: det.timestamp,
      positional_error_estimate: det.positional_error_estimate,
      confidence: det.confidence,
      damage_state: det.damageState,
      flood_depth_m: det.floodDepthM,
      severity_score: det.severityScore,
    },
  }));

  // Include priority rescue corridors as LineString features
  for (const route of activeData.actionPlan.routes) {
    const origin = scenario.origin;
    const cosLat = Math.cos((origin.lat * Math.PI) / 180);
    const coords = route.points.map((pt) => [
      Number((origin.lon + pt.e / (111320 * cosLat)).toFixed(6)),
      Number((origin.lat + pt.n / 111320).toFixed(6)),
    ]);
    features.push({
      type: 'Feature',
      id: route.id,
      geometry: {
        type: 'LineString',
        coordinates: coords,
      },
      properties: {
        feature_role: 'rescue_corridor',
        resource_type: route.resourceType,
        priority_score: route.priorityScore,
      },
    });
  }

  return {
    type: 'FeatureCollection',
    metadata: {
      system: 'ISRO-DMSP Agentic AI Disaster Assessment & Response',
      scenario: scenario.name,
      sector: scenario.sector,
      generatedAt: new Date().toISOString(),
      meanPositionalErrorM: state.georefStats.meanErrorM,
      constraintPass10m: state.georefStats.constraintPass,
    },
    features,
  };
}

/**
 * Build a standardized CSV string with formula-injection protection.
 */
export function buildCsvExport(detections) {
  const header = [
    'id',
    'object_class',
    'label',
    'bounding_box',
    'world_coordinates',
    'latitude',
    'longitude',
    'altitude_m',
    'timestamp',
    'positional_error_estimate_m',
    'confidence',
    'damage_state',
    'flood_depth_m',
  ];

  const rows = detections.map((det) =>
    [
      det.id,
      det.object_class,
      det.label,
      JSON.stringify(det.bounding_box),
      JSON.stringify(det.world_coordinates),
      det.world_coordinates[0],
      det.world_coordinates[1],
      det.world_coordinates[2],
      det.timestamp,
      det.positional_error_estimate,
      det.confidence,
      det.damageState,
      det.floodDepthM,
    ]
      .map(sanitizeCsvCell)
      .join(',')
  );

  return [header.join(','), ...rows].join('\n');
}

/**
 * Build a human-readable Explainable Emergency Action Report (SITREP).
 */
export function buildExplainableReport(scenario, state, activeData) {
  const lines = [
    `ISRO DMSP — AGENTIC AI DISASTER SITUATION REPORT (SITREP)`,
    `==========================================================`,
    `Scenario:          ${scenario.name}`,
    `Sector Code:       ${scenario.sector}`,
    `EO/SAR Source:     ${scenario.satellitePass}`,
    `Generated UTC:     ${new Date().toISOString()}`,
    `Georef Accuracy:   Mean ${state.georefStats.meanErrorM} m | P95 ${state.georefStats.p95ErrorM} m | <=10m Constraint: ${state.georefStats.constraintPass ? 'PASS' : 'ALERT'}`,
    ``,
    `1. DAMAGE & INUNDATION SUMMARY`,
    `------------------------------`,
    `- Inundated Area:  ${activeData.damageSummary.inundatedAreaKm2} km2 (+${activeData.damageSummary.floodExpansionPct}% vs pre-disaster ${scenario.preDisasterAreaKm2} km2)`,
    `- Stranded People: ${activeData.damageSummary.strandedPersons}`,
    `- Vehicles Impact: ${activeData.damageSummary.vehiclesAffected}`,
    `- Damaged Structs: ${activeData.damageSummary.buildingsDamaged}`,
    `- Blocked Roads:   ${activeData.damageSummary.blockedRoads}/${activeData.roadAssessment.edges.length}`,
    ``,
    `2. PRIORITIZED RESCUE ALLOCATIONS & EXPLAINABLE RATIONALE`,
    `---------------------------------------------------------`,
  ];

  activeData.actionPlan.allocations.forEach((alloc, idx) => {
    lines.push(
      `#${idx + 1} [Priority ${alloc.priorityScore}/100] ${alloc.targetLabel} (${alloc.targetId})`,
      `   Assigned Unit: ${alloc.resourceName} | ETA: ${alloc.etaMin} min | Route: ${alloc.routeNodes.join(' -> ')} (${alloc.physicalMeters} m)`,
      `   Rationale:     ${alloc.rationale}`,
      ``
    );
  });

  lines.push(`3. EXECUTIVE NARRATIVE`, `----------------------`, activeData.actionPlan.narrative);
  return lines.join('\n');
}

/**
 * Trigger a browser download for a generated text/JSON/CSV file.
 */
export function triggerFileDownload(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
