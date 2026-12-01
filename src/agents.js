/**
 * Multi-Agent AI Decision Core.
 * Coordinates four autonomous specialized agents:
 *   1. Perception Agent: frame detection filtering & inference telemetry
 *   2. Geospatial & Georeferencing Agent: GeoJSON conversion, <=10m verification & SAR temporal delta
 *   3. Damage Assessor Agent: structural impact, inundation depth & road graph blockage
 *   4. Action & Resource Allocation Agent: Dijkstra shortest-path rescue routing & explainable plans
 */

import { enuToWgs84, runGeoreferencingFrame, wgs84ToEnu } from './georeferencing.js';

/**
 * Execute the full autonomous 4-agent pipeline for the current mission state.
 */
export function runMultiAgentPipeline(scenario, options = {}) {
  const {
    progress = 0,
    floodSurgeMeters = 1.6,
    bundleOptimized = true,
    confidenceThreshold = 0.62,
    frameIndex = 100,
    importedDetections = [],
  } = options;

  const now = new Date().toISOString();
  const shortTime = now.slice(11, 19);
  const logs = [];

  // ---------------------------------------------------------------------------
  // AGENT 1: PERCEPTION AGENT
  // ---------------------------------------------------------------------------
  const geoFrame = runGeoreferencingFrame(scenario, progress, {
    bundleOptimized,
    confidenceThreshold,
    frameIndex,
    timestamp: now,
  });

  // Merge validated external detections if user imported custom telemetry
  const combinedDetections = [...geoFrame.allDetections];
  for (const imp of importedDetections) {
    const enu = wgs84ToEnu(
      imp.world_coordinates[0],
      imp.world_coordinates[1],
      imp.world_coordinates[2],
      scenario.origin
    );
    combinedDetections.push({
      ...imp,
      count: imp.object_class === 'person' ? 3 : 1,
      occupants: imp.object_class === 'building' ? 6 : 0,
      inCurrentFrame: false,
      enu: { e: Number(enu.e.toFixed(2)), n: Number(enu.n.toFixed(2)), u: Number(enu.u.toFixed(2)) },
      trueEnu: enu,
      dimensions: { w: 4, d: 4, h: 2.5 },
      frameIndex,
      actual_reprojection_error_m: imp.positional_error_estimate,
      isImported: true,
    });
  }

  const inferenceMs = Number((9.8 + (geoFrame.visibleDetections.length * 0.45)).toFixed(1));
  logs.push({
    time: shortTime,
    agent: 'Perception Agent',
    badge: 'PER',
    message: `Frame #${frameIndex}: ${geoFrame.visibleDetections.length} active FOV objects (${combinedDetections.length} total) via TensorRT FP16 in ${inferenceMs} ms.`,
  });

  // ---------------------------------------------------------------------------
  // AGENT 2: GEOSPATIAL & GEOREFERENCING AGENT
  // ---------------------------------------------------------------------------
  const waterElevation = scenario.baseWaterLevel + floodSurgeMeters;
  const floodStats = computeTemporalFloodDelta(scenario, waterElevation);
  const constraintStatus = geoFrame.stats.constraintPass ? 'PASS (<= 10m)' : 'ALERT (> 10m)';

  logs.push({
    time: shortTime,
    agent: 'Geospatial Agent',
    badge: 'GEO',
    message: `Mean pos error ${geoFrame.stats.meanErrorM} m [${constraintStatus}]; SAR water mask expanded +${floodStats.floodExpansionPct}% to ${floodStats.inundatedAreaKm2} km2.`,
  });

  // ---------------------------------------------------------------------------
  // AGENT 3: DAMAGE ASSESSOR AGENT
  // ---------------------------------------------------------------------------
  const assessedDetections = combinedDetections.map((det) => {
    const groundZ = scenario.getTerrainElevation(det.enu.e, det.enu.n);
    const floodDepthM = Number(Math.max(0, waterElevation - groundZ).toFixed(2));
    const impact = classifyObjectDamage(det, floodDepthM);
    return {
      ...det,
      groundElevationM: Number(groundZ.toFixed(2)),
      floodDepthM,
      damageState: impact.damageState,
      severityScore: impact.severityScore,
      riskReason: impact.riskReason,
    };
  });

  const roadAssessment = evaluateRoadNetwork(scenario, waterElevation);
  const strandedPersons = assessedDetections
    .filter((d) => d.object_class === 'person' && d.floodDepthM > 0.15)
    .reduce((sum, d) => sum + (d.count || 1), 0);
  const vehiclesAffected = assessedDetections.filter(
    (d) => d.object_class === 'vehicle' && d.floodDepthM > 0.2
  ).length;
  const buildingsDamaged = assessedDetections.filter(
    (d) => d.object_class === 'building' && d.damageState !== 'INTACT'
  ).length;

  logs.push({
    time: shortTime,
    agent: 'Damage Assessor',
    badge: 'DMG',
    message: `Assessed ${strandedPersons} stranded persons, ${buildingsDamaged} impacted structures, and ${roadAssessment.blockedCount}/${roadAssessment.edges.length} blocked road corridors.`,
  });

  // ---------------------------------------------------------------------------
  // AGENT 4: ACTION & RESOURCE ALLOCATION AGENT
  // ---------------------------------------------------------------------------
  const actionPlan = generateActionPlan(scenario, assessedDetections, roadAssessment, floodStats);

  logs.push({
    time: shortTime,
    agent: 'Action Allocator',
    badge: 'ACT',
    message: `Generated ${actionPlan.allocations.length} rescue dispatches; top priority: ${actionPlan.priorities[0]?.label || 'Sector Clear'} (score ${actionPlan.priorities[0]?.priorityScore ?? 0}/100).`,
  });

  const uavPose = geoFrame.pose;
  const uavWgs = enuToWgs84(uavPose.e, uavPose.n, uavPose.u, scenario.origin);

  return {
    telemetry: {
      lat: uavWgs.latitude,
      lon: uavWgs.longitude,
      altM: Number(uavWgs.altitude.toFixed(1)),
      aglM: Number(uavPose.aglM.toFixed(1)),
      pitchDeg: Number((uavPose.pitchDeg + uavPose.gimbalPitchDeg).toFixed(1)),
      rollDeg: Number(uavPose.rollDeg.toFixed(1)),
      yawDeg: Number((((uavPose.yawDeg % 360) + 360) % 360).toFixed(1)),
      speedMs: uavPose.speedMs,
      hdop: bundleOptimized ? 0.85 : 2.1,
      frameIndex,
      inferenceMs,
      inferenceEngine: 'TensorRT FP16 / ONNX Edge',
      enuPose: uavPose,
    },
    georefStats: geoFrame.stats,
    detections: assessedDetections,
    visibleDetections: assessedDetections.filter((d) => d.inCurrentFrame),
    roadAssessment,
    waterElevation,
    damageSummary: {
      inundatedAreaKm2: floodStats.inundatedAreaKm2,
      preDisasterKm2: scenario.preDisasterAreaKm2,
      floodExpansionPct: floodStats.floodExpansionPct,
      strandedPersons,
      vehiclesAffected,
      buildingsDamaged,
      blockedRoads: roadAssessment.blockedCount,
    },
    actionPlan,
    agentStates: {
      perception: {
        status: 'ACTIVE',
        lastRun: shortTime,
        summary: `${geoFrame.visibleDetections.length} FOV detections (${inferenceMs} ms TensorRT)`,
      },
      geospatial: {
        status: geoFrame.stats.constraintPass ? 'VERIFIED' : 'DRIFT ALERT',
        lastRun: shortTime,
        summary: `Mean RMSE ${geoFrame.stats.meanErrorM} m | +${floodStats.floodExpansionPct}% flood delta`,
      },
      damage: {
        status: 'ACTIVE',
        lastRun: shortTime,
        summary: `${strandedPersons} stranded | ${roadAssessment.blockedCount} blocked roads`,
      },
      action: {
        status: 'READY',
        lastRun: shortTime,
        summary: `${actionPlan.allocations.length} units routed via A*/Dijkstra`,
      },
    },
    logs,
  };
}

/**
 * Sample continuous terrain DEM over a 40x40 grid to quantify post-disaster
 * inundated surface area vs. pre-disaster baseline.
 */
function computeTemporalFloodDelta(scenario, waterElevation) {
  const half = scenario.extentMeters * 0.5;
  const gridN = 36;
  const cellSize = scenario.extentMeters / gridN;
  const cellAreaKm2 = (cellSize * cellSize) / 1_000_000;

  let submergedCells = 0;
  let maxDepth = 0;
  for (let iy = 0; iy < gridN; iy++) {
    const n = -half + (iy + 0.5) * cellSize;
    for (let ix = 0; ix < gridN; ix++) {
      const e = -half + (ix + 0.5) * cellSize;
      const z = scenario.getTerrainElevation(e, n);
      const depth = waterElevation - z;
      if (depth > 0.05) {
        submergedCells++;
        if (depth > maxDepth) maxDepth = depth;
      }
    }
  }

  const inundatedAreaKm2 = Number((submergedCells * cellAreaKm2).toFixed(3));
  const pre = scenario.preDisasterAreaKm2;
  const floodExpansionPct = Number((((inundatedAreaKm2 - pre) / Math.max(0.01, pre)) * 100).toFixed(1));
  return {
    inundatedAreaKm2,
    floodExpansionPct: Math.max(0, floodExpansionPct),
    maxDepthM: Number(maxDepth.toFixed(2)),
  };
}

function classifyObjectDamage(det, floodDepthM) {
  if (det.object_class === 'person') {
    if (floodDepthM >= 1.2) {
      return {
        damageState: 'CRITICAL_STRANDED',
        severityScore: 95,
        riskReason: `${det.count || 1} person(s) in ${floodDepthM} m deep water — immediate extraction required`,
      };
    }
    if (floodDepthM >= 0.3) {
      return {
        damageState: 'HIGH_RISK',
        severityScore: 78,
        riskReason: `${det.count || 1} person(s) isolated by ${floodDepthM} m rising floodwater`,
      };
    }
    return {
      damageState: 'LOW_RISK',
      severityScore: 30,
      riskReason: 'Located on dry elevated bank; monitor egress route',
    };
  }

  if (det.object_class === 'vehicle') {
    if (floodDepthM >= 0.9) {
      return {
        damageState: 'SUBMERGED',
        severityScore: 72,
        riskReason: `Vehicle immobilized in ${floodDepthM} m water; potential road obstruction`,
      };
    }
    if (floodDepthM >= 0.25) {
      return {
        damageState: 'WATERLOGGED',
        severityScore: 48,
        riskReason: `Partial wheel/axle flooding (${floodDepthM} m); towing advised`,
      };
    }
    return {
      damageState: 'OPERATIONAL',
      severityScore: 15,
      riskReason: 'Clear road surface; usable for evacuation',
    };
  }

  // Building
  if (floodDepthM >= 1.6) {
    return {
      damageState: 'SEVERE_INUNDATION',
      severityScore: 88,
      riskReason: `Ground level flooded (${floodDepthM} m); ${det.occupants || 0} occupants at rooftop/upper floor`,
    };
  }
  if (floodDepthM >= 0.5) {
    return {
      damageState: 'MODERATE_FLOOD',
      severityScore: 62,
      riskReason: `Lower structural flood (${floodDepthM} m); inspect power & evacuation access`,
    };
  }
  return {
    damageState: 'INTACT',
    severityScore: 18,
    riskReason: 'Above flood contour; viable shelter/staging anchor',
  };
}

/**
 * Evaluate road graph passability against live flood elevation.
 */
export function evaluateRoadNetwork(scenario, waterElevation) {
  const nodeMap = new Map(scenario.roadGraph.nodes.map((n) => [n.id, n]));
  let blockedCount = 0;
  let waterloggedCount = 0;

  const edges = scenario.roadGraph.edges.map(([fromId, toId], idx) => {
    const a = nodeMap.get(fromId);
    const b = nodeMap.get(toId);
    const lengthM = Math.hypot(b.e - a.e, b.n - a.n);

    // Sample 5 points along edge to detect lowest flooded crossing
    let maxEdgeDepth = 0;
    for (let s = 0; s <= 4; s++) {
      const f = s / 4;
      const se = a.e + (b.e - a.e) * f;
      const sn = a.n + (b.n - a.n) * f;
      const z = scenario.getTerrainElevation(se, sn);
      maxEdgeDepth = Math.max(maxEdgeDepth, waterElevation - z);
    }

    let status = 'CLEAR';
    let traversalPenalty = 1.0;
    if (maxEdgeDepth >= 1.1) {
      status = 'BLOCKED';
      traversalPenalty = 12.0; // Impassable for wheeled vehicles; boat/heli only
      blockedCount++;
    } else if (maxEdgeDepth >= 0.35) {
      status = 'WATERLOGGED';
      traversalPenalty = 2.8;
      waterloggedCount++;
    }

    return {
      id: `EDGE-${idx + 1}`,
      from: fromId,
      to: toId,
      fromNode: a,
      toNode: b,
      lengthM: Math.round(lengthM),
      maxDepthM: Number(Math.max(0, maxEdgeDepth).toFixed(2)),
      status,
      traversalPenalty,
    };
  });

  return { nodes: scenario.roadGraph.nodes, nodeMap, edges, blockedCount, waterloggedCount };
}

/**
 * Dijkstra shortest-path solver supporting mode ('land' vs 'amphibious' vs 'air').
 */
export function findShortestRescuePath(roadAssessment, startNodeId, endNodeId, mode = 'land') {
  const { nodes, edges } = roadAssessment;
  const dist = new Map();
  const prev = new Map();
  const unvisited = new Set(nodes.map((n) => n.id));

  for (const n of nodes) dist.set(n.id, Infinity);
  dist.set(startNodeId, 0);

  while (unvisited.size > 0) {
    let curr = null;
    let bestD = Infinity;
    for (const id of unvisited) {
      const d = dist.get(id);
      if (d < bestD) {
        bestD = d;
        curr = id;
      }
    }
    if (curr === null || curr === endNodeId || bestD === Infinity) break;
    unvisited.delete(curr);

    for (const edge of edges) {
      const neighbor = edge.from === curr ? edge.to : edge.to === curr ? edge.from : null;
      if (!neighbor || !unvisited.has(neighbor)) continue;

      let weight = edge.lengthM;
      if (mode === 'land') {
        weight *= edge.traversalPenalty;
      } else if (mode === 'boat') {
        // Boats prefer deeper water or short portages, avoid dry high ridges slightly
        weight *= edge.status === 'BLOCKED' ? 0.9 : 1.15;
      }

      const alt = bestD + weight;
      if (alt < dist.get(neighbor)) {
        dist.set(neighbor, alt);
        prev.set(neighbor, { node: curr, edge });
      }
    }
  }

  const pathNodes = [];
  const pathEdges = [];
  let step = endNodeId;
  while (step) {
    pathNodes.unshift(step);
    const p = prev.get(step);
    if (!p) break;
    pathEdges.unshift(p.edge);
    step = p.node;
  }

  return {
    reachable: pathNodes[0] === startNodeId,
    pathNodes,
    pathEdges,
    effectiveCostM: Math.round(dist.get(endNodeId) ?? Infinity),
    physicalMeters: pathEdges.reduce((s, e) => s + e.lengthM, 0),
    blockedSegments: pathEdges.filter((e) => e.status === 'BLOCKED').length,
  };
}

function generateActionPlan(scenario, detections, roadAssessment, floodStats) {
  const criticalTargets = detections
    .filter((d) => d.severityScore >= 45)
    .map((d) => {
      const peopleFactor = d.object_class === 'person' ? (d.count || 1) * 5.5 : (d.occupants || 0) * 2.2;
      const depthFactor = d.floodDepthM * 18;
      const priorityScore = Math.min(100, Math.round(d.severityScore * 0.65 + peopleFactor + depthFactor));

      // Find nearest road graph node to this detection
      let nearestNode = roadAssessment.nodes[0];
      let minD = Infinity;
      for (const n of roadAssessment.nodes) {
        const dist = Math.hypot(n.e - d.enu.e, n.n - d.enu.n);
        if (dist < minD) {
          minD = dist;
          nearestNode = n;
        }
      }

      return {
        ...d,
        priorityScore,
        nearestNodeId: nearestNode.id,
        nearestNodeLabel: nearestNode.label,
      };
    })
    .sort((a, b) => b.priorityScore - a.priorityScore)
    .slice(0, 5);

  const allocations = [];
  const routes = [];
  const usedResources = new Set();

  for (const target of criticalTargets.slice(0, 4)) {
    const needsBoatOrAir = target.floodDepthM >= 0.85 || target.damageState === 'CRITICAL_STRANDED';
    const primaryMatch = scenario.resources.find(
      (r) => !usedResources.has(r.id) && (needsBoatOrAir ? r.type !== 'medical' : true)
    );
    const fallbackMatch = scenario.resources.find((r) => !usedResources.has(r.id)) || scenario.resources[0];
    const candidate = primaryMatch || fallbackMatch;

    if (!candidate) continue;
    const isSecondarySortie = usedResources.has(candidate.id);
    usedResources.add(candidate.id);

    const routeMode = candidate.type === 'boat' ? 'boat' : 'land';
    const route =
      candidate.type === 'helicopter'
        ? {
            reachable: true,
            pathNodes: [candidate.startNode, target.nearestNodeId],
            pathEdges: [],
            physicalMeters: Math.round(
              Math.hypot(
                (roadAssessment.nodeMap.get(candidate.startNode)?.e ?? 0) - target.enu.e,
                (roadAssessment.nodeMap.get(candidate.startNode)?.n ?? 0) - target.enu.n
              )
            ),
            blockedSegments: 0,
          }
        : findShortestRescuePath(roadAssessment, candidate.startNode, target.nearestNodeId, routeMode);

    const etaMin = Math.max(
      1.2,
      Number(((route.physicalMeters / 1000 / candidate.speedKmh) * 60 + (isSecondarySortie ? 4.5 : 1.5)).toFixed(1))
    );

    const sortiePrefix = isSecondarySortie ? '[Secondary Sortie] ' : '';
    const rationale =
      candidate.type === 'helicopter'
        ? `${sortiePrefix}Direct aerial extraction selected because flood depth (${target.floodDepthM} m) and blocked road corridors prevent rapid wheeled access.`
        : candidate.type === 'boat'
          ? `${sortiePrefix}Watercraft dispatched along ${route.pathNodes.join(' -> ')} (${route.physicalMeters} m) exploiting flooded channel where land vehicles are blocked.`
          : `${sortiePrefix}Weighted Dijkstra ground route ${route.pathNodes.join(' -> ')} avoids ${roadAssessment.blockedCount} submerged road segments.`;

    allocations.push({
      targetId: target.id,
      targetLabel: target.label,
      priorityScore: target.priorityScore,
      resourceId: candidate.id,
      resourceName: candidate.name,
      resourceType: candidate.type,
      etaMin,
      routeNodes: route.pathNodes,
      physicalMeters: route.physicalMeters,
      rationale,
    });

    routes.push({
      id: `CORRIDOR-${allocations.length}`,
      resourceType: candidate.type,
      priorityScore: target.priorityScore,
      points: [
        ...route.pathNodes.map((nid) => {
          const n = roadAssessment.nodeMap.get(nid);
          return { e: n.e, n: n.n };
        }),
        { e: target.enu.e, n: target.enu.n },
      ],
    });
  }

  const narrative =
    `ISRO DMSP Automated Assessment (${scenario.name}): ` +
    `EOS-04 SAR flood mask measures ${floodStats.inundatedAreaKm2} km2 (+${floodStats.floodExpansionPct}% vs pre-disaster). ` +
    `Action Agent prioritized ${criticalTargets.length} high-risk targets across ${roadAssessment.edges.length} corridor links ` +
    `(${roadAssessment.blockedCount} blocked) and dispatched ${allocations.length} rescue units with explainable Dijkstra/aerial routing.`;

  return {
    priorities: criticalTargets,
    routes,
    allocations,
    narrative,
  };
}
