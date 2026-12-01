/**
 * Application Bootstrap & Reactive Orchestrator.
 * Connects the isolated state store, 4-agent pipeline, 3D WebGL viewport,
 * 2D Leaflet fallback, UAV HUD, IndexedDB edge cache, and accessible UI.
 */

import { missionStore } from './store.js';
import { SCENARIOS } from './scenarios.js';
import { runMultiAgentPipeline } from './agents.js';
import { Viewport3D } from './viewport3d.js';
import { Fallback2DMap } from './fallback2d.js';
import { UavFeedRenderer } from './uavFeed.js';
import {
  saveMissionSnapshot,
  loadMissionSnapshot,
  getCacheSummary,
} from './storage.js';
import {
  buildGeoJsonExport,
  buildCsvExport,
  buildExplainableReport,
  triggerFileDownload,
} from './exporter.js';
import { validateImportedTelemetryJson, validateFiniteNumber } from './security.js';

let viewport3d = null;
let fallback2d = null;
let uavFeed = null;
let activePipelineOutput = null;
let importedDetections = [];
let activeTab = 'agents';
let lastPlayTick = performance.now();
let lastAgentUpdate = 0;
let lastModalTrigger = null;

// DOM References
const dom = {
  scenarioSelect: document.getElementById('scenario-select'),
  sectorSubtitle: document.getElementById('sector-subtitle'),
  pillError: document.getElementById('pill-error'),
  pillFps: document.getElementById('pill-fps'),
  pillMode: document.getElementById('pill-mode'),
  viewportHost: document.getElementById('viewport-host'),
  uavCanvas: document.getElementById('uav-feed-canvas'),
  uavTelemetryHud: document.getElementById('uav-telemetry-hud'),
  pipFrameBadge: document.getElementById('pip-frame-badge'),
  sliderFlood: document.getElementById('slider-flood'),
  valFlood: document.getElementById('val-flood'),
  sliderConf: document.getElementById('slider-conf'),
  valConf: document.getElementById('val-conf'),
  sliderProgress: document.getElementById('slider-progress'),
  valProgress: document.getElementById('val-progress'),
  chkBundle: document.getElementById('chk-bundle'),
  selectProfile: document.getElementById('select-profile'),
  btnPlayPause: document.getElementById('btn-play-pause'),
  btnResetCam: document.getElementById('btn-reset-cam'),
  btnToggle2D: document.getElementById('btn-toggle-2d'),
  btnSimLoss: document.getElementById('btn-sim-webgl-loss'),
  btnImport: document.getElementById('btn-import-telemetry'),
  btnCacheSave: document.getElementById('btn-cache-save'),
  btnCacheLoad: document.getElementById('btn-cache-load'),
  cacheStatus: document.getElementById('cache-status'),
  btnExportModal: document.getElementById('btn-export-modal'),
  btnHelpModal: document.getElementById('btn-help-modal'),
  modalBackdrop: document.getElementById('modal-backdrop'),
  modalTitle: document.getElementById('modal-title'),
  modalBody: document.getElementById('modal-body'),
  btnModalClose: document.getElementById('btn-modal-close'),
  kpiArea: document.getElementById('kpi-area'),
  kpiStranded: document.getElementById('kpi-stranded'),
  kpiBuildings: document.getElementById('kpi-buildings'),
  kpiRoads: document.getElementById('kpi-roads'),
  panelAgents: document.getElementById('tab-panel-agents'),
  panelActions: document.getElementById('tab-panel-actions'),
  panelDetections: document.getElementById('tab-panel-detections'),
  panelMath: document.getElementById('tab-panel-math'),
};

function detectEffectiveProfile(preference) {
  if (preference === 'desktop' || preference === 'mobile') return preference;
  const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  return window.innerWidth <= 900 || isTouch ? 'mobile' : 'desktop';
}

function init() {
  uavFeed = new UavFeedRenderer(dom.uavCanvas);

  const initialProfile = detectEffectiveProfile(missionStore.getState().performanceProfile);
  missionStore.setState({ effectiveProfile: initialProfile });

  mountRenderer('3d');
  bindUiEvents();
  refreshPipeline(true);
  updateCacheBadge();
  requestAnimationFrame(simulationLoop);
}

function mountRenderer(mode, reason = null) {
  const state = missionStore.getState();
  const scenario = SCENARIOS[state.scenarioId];

  if (viewport3d) {
    viewport3d.dispose();
    viewport3d = null;
  }
  if (fallback2d) {
    fallback2d.dispose();
    fallback2d = null;
  }

  if (mode === '3d') {
    try {
      viewport3d = new Viewport3D(dom.viewportHost, {
        onSelectDetection: (detId) => selectDetection(detId),
        onPerfSample: (perf) => {
          missionStore.setState({ perf });
          const currentProfile = missionStore.getState().effectiveProfile;
          dom.pillFps.textContent =
            currentProfile === 'mobile'
              ? `${perf.fps} FPS (DRS ${perf.drsScale}x)`
              : `${perf.fps} FPS`;
        },
        onContextLost: (lossReason) => {
          mountRenderer('2d-fallback', lossReason);
        },
      });
      viewport3d.setPerformanceProfile(state.effectiveProfile);
      viewport3d.loadScenario(scenario, state.layers);
      if (activePipelineOutput) {
        viewport3d.updateMissionState(state, activePipelineOutput);
      }
      missionStore.setState({ renderMode: '3d', fallbackReason: null });
      dom.pillMode.textContent = '3D WEBGL';
      dom.btnToggle2D.textContent = 'Switch to 2D Leaflet Fallback';
      return;
    } catch {
      reason = 'webgl-unavailable';
    }
  }

  // Graceful 2D Leaflet + Canvas Fallback
  fallback2d = new Fallback2DMap(dom.viewportHost, {
    onSelectDetection: (detId) => selectDetection(detId),
  });
  const data = activePipelineOutput || runMultiAgentPipeline(scenario, state);
  fallback2d.mount(scenario, state, data);
  missionStore.setState({ renderMode: '2d-fallback', fallbackReason: reason || 'manual' });
  dom.pillMode.textContent = reason === 'webgl-lost' ? '2D FALLBACK (RECOVERED)' : '2D LEAFLET FALLBACK';
  dom.btnToggle2D.textContent = 'Restore 3D WebGL Viewport';
}

function refreshPipeline(forceLogs = false) {
  const state = missionStore.getState();
  const scenario = SCENARIOS[state.scenarioId];
  const frameIndex = Math.round(state.missionProgress * 600) + 1;

  const output = runMultiAgentPipeline(scenario, {
    progress: state.missionProgress,
    floodSurgeMeters: state.floodSurgeMeters,
    bundleOptimized: state.bundleOptimizationEnabled,
    confidenceThreshold: state.confidenceThreshold,
    frameIndex,
    importedDetections,
  });

  activePipelineOutput = output;

  const prevLogs = state.agentLogs;
  const nextLogs = forceLogs || prevLogs.length === 0 ? output.logs : [...output.logs, ...prevLogs].slice(0, 12);

  missionStore.setState({
    telemetry: output.telemetry,
    georefStats: output.georefStats,
    detections: output.detections,
    agentStates: output.agentStates,
    damageSummary: output.damageSummary,
    actionPlan: output.actionPlan,
    agentLogs: nextLogs,
  });

  // Update visualizers
  if (viewport3d) viewport3d.updateMissionState(missionStore.getState(), output);
  if (fallback2d) fallback2d.update(scenario, missionStore.getState(), output);
  if (uavFeed) uavFeed.render(scenario, missionStore.getState(), output);

  syncUiWithOutput(scenario, missionStore.getState(), output);
}

function syncUiWithOutput(scenario, state, output) {
  dom.sectorSubtitle.textContent = `${scenario.sector} — ${scenario.satellitePass}`;
  dom.uavTelemetryHud.textContent =
    `GNSS ${output.telemetry.lat}°N, ${output.telemetry.lon}°E | ` +
    `AGL ${output.telemetry.aglM}m | PITCH ${output.telemetry.pitchDeg}° | YAW ${output.telemetry.yawDeg}°`;
  dom.pipFrameBadge.textContent = `FRM #${output.telemetry.frameIndex}`;

  const err = output.georefStats.meanErrorM;
  dom.pillError.textContent = `RMSE ${err}m ${output.georefStats.constraintPass ? '<=10m PASS' : '>10m ALERT'}`;
  dom.pillError.className = `pill ${output.georefStats.constraintPass ? 'pill-pass' : 'pill-warn'}`;

  dom.kpiArea.textContent = `${output.damageSummary.inundatedAreaKm2} km²`;
  dom.kpiStranded.textContent = String(output.damageSummary.strandedPersons);
  dom.kpiBuildings.textContent = String(output.damageSummary.buildingsDamaged);
  dom.kpiRoads.textContent = `${output.damageSummary.blockedRoads}/${output.roadAssessment.edges.length}`;

  renderActiveTab(scenario, state, output);
}

function renderActiveTab(scenario, state, output) {
  if (activeTab === 'agents') {
    dom.panelAgents.replaceChildren();
    const agentsMeta = [
      ['Perception Agent', state.agentStates.perception],
      ['Geospatial & Georef Agent', state.agentStates.geospatial],
      ['Damage Assessor Agent', state.agentStates.damage],
      ['Action & Resource Allocator', state.agentStates.action],
    ];
    for (const [name, info] of agentsMeta) {
      const card = el('div', 'agent-card');
      const head = el('div', 'agent-head');
      head.append(el('span', '', name), el('span', 'agent-status', info.status));
      card.append(head, el('div', 'muted', info.summary));
      dom.panelAgents.appendChild(card);
    }

    const logTitle = el('h3', 'section-title', 'Autonomous Agent Bus');
    logTitle.style.marginTop = '10px';
    dom.panelAgents.appendChild(logTitle);
    const logList = el('div', 'log-list');
    for (const item of state.agentLogs.slice(0, 8)) {
      logList.appendChild(el('div', 'log-entry', `[${item.time}] [${item.badge}] ${item.message}`));
    }
    dom.panelAgents.appendChild(logList);
  } else if (activeTab === 'actions') {
    dom.panelActions.replaceChildren();
    dom.panelActions.appendChild(el('div', 'section-card', output.actionPlan.narrative));
    const listWrap = el('div', 'toggle-list');
    listWrap.style.marginTop = '8px';
    for (const alloc of output.actionPlan.allocations) {
      const card = el('div', 'alloc-card');
      const head = el('div', 'agent-head');
      head.append(
        el('span', '', `${alloc.targetLabel}`),
        el('span', 'pill pill-warn', `PRI ${alloc.priorityScore}/100`)
      );
      card.append(
        head,
        el('div', 'mono muted', `Unit: ${alloc.resourceName} | ETA ${alloc.etaMin}m | ${alloc.physicalMeters}m`),
        el('div', 'muted', `Route: ${alloc.routeNodes.join(' -> ')}`),
        el('div', '', alloc.rationale)
      );
      listWrap.appendChild(card);
    }
    dom.panelActions.appendChild(listWrap);
  } else if (activeTab === 'detections') {
    dom.panelDetections.replaceChildren();
    const list = el('div', 'toggle-list');
    for (const det of output.detections) {
      const btn = el('button', `det-card${det.id === state.selectedDetectionId ? ' selected' : ''}`);
      btn.type = 'button';
      const head = el('div', 'agent-head');
      head.append(
        el('span', '', `${det.id} • ${det.label}`),
        el('span', 'mono muted', `${det.object_class.toUpperCase()} (${Math.round(det.confidence * 100)}%)`)
      );
      btn.append(
        head,
        el('div', 'mono muted', `WGS84: [${det.world_coordinates.join(', ')}] | Err: ${det.positional_error_estimate}m`),
        el('div', 'muted', `${det.damageState} — ${det.riskReason}`)
      );
      btn.addEventListener('click', () => selectDetection(det.id));
      list.appendChild(btn);
    }
    dom.panelDetections.appendChild(list);
  } else if (activeTab === 'math') {
    dom.panelMath.replaceChildren();
    const card = el('div', 'section-card');
    card.append(
      el('h3', 'section-title', 'Photogrammetric Georeferencing Verification'),
      el('p', 'muted', `Camera: ${scenario.camera.width}x${scenario.camera.height}, f=${scenario.camera.focalLengthMm}mm, k1=${scenario.camera.k1}, k2=${scenario.camera.k2}`),
      el('p', 'mono', `Mean Positional Error: ${output.georefStats.meanErrorM} m`),
      el('p', 'mono', `P95 Error:             ${output.georefStats.p95ErrorM} m`),
      el('p', 'mono', `Max Error:             ${output.georefStats.maxErrorM} m`),
      el('p', 'mono', `Constraint (<=10.0m):  ${output.georefStats.constraintPass ? 'PASS' : 'FAIL (Enable Bundle Opt)'}`),
      el('p', 'muted', 'Pipeline: Pinhole K^-1 -> Brown-Conrady Lens Undistortion -> Rz*Ry*Rx Camera-to-ENU -> 16-step Binary Ray-DEM Intersection -> WGS84 Curvature Projection.')
    );
    dom.panelMath.appendChild(card);
  }
}

function activateTab(tabKey) {
  activeTab = tabKey;
  document.querySelectorAll('.tab-btn').forEach((b) => {
    const selected = b.dataset.tab === tabKey;
    b.setAttribute('aria-selected', String(selected));
    b.setAttribute('tabindex', selected ? '0' : '-1');
  });
  dom.panelAgents.hidden = tabKey !== 'agents';
  dom.panelActions.hidden = tabKey !== 'actions';
  dom.panelDetections.hidden = tabKey !== 'detections';
  dom.panelMath.hidden = tabKey !== 'math';
  if (activePipelineOutput) {
    renderActiveTab(SCENARIOS[missionStore.getState().scenarioId], missionStore.getState(), activePipelineOutput);
  }
}

function selectDetection(detId) {
  missionStore.setState({ selectedDetectionId: detId });
  if (activeTab !== 'detections') {
    activateTab('detections');
  }
  if (activePipelineOutput) {
    const state = missionStore.getState();
    const scenario = SCENARIOS[state.scenarioId];
    if (viewport3d) viewport3d.updateMissionState(state, activePipelineOutput);
    if (uavFeed) uavFeed.render(scenario, state, activePipelineOutput);
    renderActiveTab(scenario, state, activePipelineOutput);
  }
}

function simulationLoop(now) {
  const dt = Math.min(0.1, (now - lastPlayTick) / 1000);
  lastPlayTick = now;

  const state = missionStore.getState();
  if (state.isPlaying) {
    const nextProgress = (state.missionProgress + dt * 0.025 * state.playbackSpeed) % 1;
    missionStore.setState({ missionProgress: nextProgress });
    dom.sliderProgress.value = nextProgress.toFixed(3);
    dom.valProgress.textContent = `${Math.round(nextProgress * 100)}%`;

    if (viewport3d) {
      const scenario = SCENARIOS[state.scenarioId];
      viewport3d.setLiveUavPose(scenario.getUavPose(nextProgress));
    }

    if (now - lastAgentUpdate > 95) {
      lastAgentUpdate = now;
      refreshPipeline(false);
    }
  }
  requestAnimationFrame(simulationLoop);
}

function bindUiEvents() {
  dom.scenarioSelect.addEventListener('change', (e) => {
    const scenarioId = e.target.value;
    if (!SCENARIOS[scenarioId]) return;
    importedDetections = [];
    missionStore.setState({ scenarioId, selectedDetectionId: null, agentLogs: [] });
    if (viewport3d) viewport3d.loadScenario(SCENARIOS[scenarioId], missionStore.getState().layers);
    refreshPipeline(true);
  });

  document.querySelectorAll('input[data-layer]').forEach((input) => {
    input.addEventListener('change', (e) => {
      const key = e.target.dataset.layer;
      const nextLayers = { ...missionStore.getState().layers, [key]: e.target.checked };
      missionStore.setState({ layers: nextLayers });
      refreshPipeline(false);
    });
  });

  dom.sliderFlood.addEventListener('input', (e) => {
    const v = validateFiniteNumber(e.target.value, 0, 4.0, 1.6);
    dom.valFlood.textContent = `+${v.toFixed(1)} m`;
    missionStore.setState({ floodSurgeMeters: v });
    refreshPipeline(false);
  });

  dom.sliderConf.addEventListener('input', (e) => {
    const v = validateFiniteNumber(e.target.value, 0.45, 0.9, 0.62);
    dom.valConf.textContent = `${Math.round(v * 100)}%`;
    missionStore.setState({ confidenceThreshold: v });
    refreshPipeline(false);
  });

  dom.chkBundle.addEventListener('change', (e) => {
    missionStore.setState({ bundleOptimizationEnabled: e.target.checked });
    refreshPipeline(true);
  });

  dom.selectProfile.addEventListener('change', (e) => {
    const pref = e.target.value;
    const eff = detectEffectiveProfile(pref);
    missionStore.setState({ performanceProfile: pref, effectiveProfile: eff });
    if (viewport3d) viewport3d.setPerformanceProfile(eff);
  });

  dom.btnPlayPause.addEventListener('click', () => {
    const playing = !missionStore.getState().isPlaying;
    missionStore.setState({ isPlaying: playing });
    dom.btnPlayPause.textContent = playing ? 'Pause Mission' : 'Resume Mission';
    dom.btnPlayPause.setAttribute('aria-pressed', String(playing));
  });

  dom.sliderProgress.addEventListener('input', (e) => {
    const p = validateFiniteNumber(e.target.value, 0, 1, 0);
    missionStore.setState({ missionProgress: p });
    dom.valProgress.textContent = `${Math.round(p * 100)}%`;
    refreshPipeline(false);
  });

  dom.btnResetCam.addEventListener('click', () => viewport3d?.resetCamera());

  dom.btnToggle2D.addEventListener('click', () => {
    const curr = missionStore.getState().renderMode;
    mountRenderer(curr === '3d' ? '2d-fallback' : '3d', 'manual');
  });

  dom.btnSimLoss.addEventListener('click', () => {
    if (viewport3d) {
      viewport3d.simulateContextLoss();
    } else {
      mountRenderer('2d-fallback', 'webgl-lost');
    }
  });

  dom.btnCacheSave.addEventListener('click', async () => {
    try {
      const res = await saveMissionSnapshot(missionStore.getState());
      dom.cacheStatus.textContent = `Saved (${res.count} snapshots @ ${res.savedAt.slice(11, 19)})`;
    } catch (err) {
      dom.cacheStatus.textContent = `Cache error: ${err.message}`;
    }
  });

  dom.btnCacheLoad.addEventListener('click', async () => {
    try {
      const snap = await loadMissionSnapshot(missionStore.getState().scenarioId);
      if (!snap) {
        dom.cacheStatus.textContent = 'No cached snapshot for this scenario.';
        return;
      }
      missionStore.setState({
        missionProgress: snap.missionProgress,
        floodSurgeMeters: snap.floodSurgeMeters,
        bundleOptimizationEnabled: snap.bundleOptimizationEnabled,
      });
      dom.sliderFlood.value = snap.floodSurgeMeters;
      dom.valFlood.textContent = `+${snap.floodSurgeMeters.toFixed(1)} m`;
      dom.sliderProgress.value = snap.missionProgress;
      dom.valProgress.textContent = `${Math.round(snap.missionProgress * 100)}%`;
      refreshPipeline(true);
      dom.cacheStatus.textContent = `Restored snapshot from ${snap.savedAt.slice(11, 19)}`;
    } catch (err) {
      dom.cacheStatus.textContent = `Restore error: ${err.message}`;
    }
  });

  // Right Pane Tabs (Click + WAI-ARIA Arrow Keys)
  const tabButtons = Array.from(document.querySelectorAll('.tab-btn'));
  tabButtons.forEach((btn, idx) => {
    btn.addEventListener('click', () => activateTab(btn.dataset.tab));
    btn.addEventListener('keydown', (e) => {
      let targetIdx = null;
      if (e.key === 'ArrowRight') targetIdx = (idx + 1) % tabButtons.length;
      else if (e.key === 'ArrowLeft') targetIdx = (idx - 1 + tabButtons.length) % tabButtons.length;
      else if (e.key === 'Home') targetIdx = 0;
      else if (e.key === 'End') targetIdx = tabButtons.length - 1;
      if (targetIdx !== null) {
        e.preventDefault();
        const nextBtn = tabButtons[targetIdx];
        activateTab(nextBtn.dataset.tab);
        nextBtn.focus();
      }
    });
  });

  // Mobile Panel Switcher
  document.querySelectorAll('[data-mobile-panel]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.mobilePanel;
      document.querySelectorAll('[data-mobile-panel]').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      document.getElementById('main-viewport').setAttribute('data-mobile-hidden', String(target !== 'viewport'));
      document.getElementById('pane-controls').setAttribute('data-mobile-hidden', String(target !== 'controls'));
      document.getElementById('pane-agents').setAttribute('data-mobile-hidden', String(target !== 'agents'));
      if (target === 'viewport') setTimeout(() => viewport3d?.resize(), 50);
    });
  });

  // Modals
  dom.btnExportModal.addEventListener('click', openExportModal);
  dom.btnImport.addEventListener('click', openImportModal);
  dom.btnHelpModal.addEventListener('click', openHelpModal);
  dom.btnModalClose.addEventListener('click', closeModal);
  dom.modalBackdrop.addEventListener('click', (e) => {
    if (e.target === dom.modalBackdrop) closeModal();
  });

  window.addEventListener('keydown', (e) => {
    if (!dom.modalBackdrop.hidden) {
      if (e.key === 'Escape') {
        closeModal();
        return;
      }
      if (e.key === 'Tab') {
        const focusables = Array.from(
          dom.modalBackdrop.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
        ).filter((node) => !node.disabled);
        if (focusables.length > 0) {
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      }
      return;
    }
    if (e.key.toLowerCase() === 'r' && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
      viewport3d?.resetCamera();
    }
  });
}

function openExportModal() {
  lastModalTrigger = document.activeElement;
  const state = missionStore.getState();
  const scenario = SCENARIOS[state.scenarioId];
  const geojsonStr = JSON.stringify(buildGeoJsonExport(scenario, state, activePipelineOutput), null, 2);
  const csvStr = buildCsvExport(activePipelineOutput.detections);
  const reportStr = buildExplainableReport(scenario, state, activePipelineOutput);

  dom.modalTitle.textContent = 'Georeferenced Exports & Explainable SITREP';
  dom.modalBody.replaceChildren();

  const btnRow = el('div', 'header-controls');
  const dlGeo = el('button', 'btn btn-primary', 'Download GeoJSON');
  const dlCsv = el('button', 'btn btn-primary', 'Download CSV');
  const dlRep = el('button', 'btn', 'Download SITREP (.txt)');

  dlGeo.addEventListener('click', () => triggerFileDownload(`${scenario.id}-detections.geojson`, geojsonStr, 'application/geo+json'));
  dlCsv.addEventListener('click', () => triggerFileDownload(`${scenario.id}-detections.csv`, csvStr, 'text/csv'));
  dlRep.addEventListener('click', () => triggerFileDownload(`${scenario.id}-sitrep.txt`, reportStr, 'text/plain'));
  btnRow.append(dlGeo, dlCsv, dlRep);

  const preview = el('pre', 'code-preview', `${reportStr}\n\n--- GeoJSON Preview ---\n${geojsonStr.slice(0, 1600)}...`);
  dom.modalBody.append(btnRow, preview);
  dom.modalBackdrop.hidden = false;
  dom.btnModalClose.focus();
}

function openImportModal() {
  lastModalTrigger = document.activeElement;
  const scenario = SCENARIOS[missionStore.getState().scenarioId];
  dom.modalTitle.textContent = 'Import Validated UAV Telemetry / GeoJSON';
  dom.modalBody.replaceChildren();

  const sample = JSON.stringify(
    {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [scenario.origin.lon + 0.0008, scenario.origin.lat + 0.0005, 12] },
          properties: {
            id: 'EXT-001',
            object_class: 'person',
            label: 'External SAR Beacon (3)',
            confidence: 0.91,
            bounding_box: [820, 480, 865, 530],
            positional_error_estimate: 3.4,
          },
        },
      ],
    },
    null,
    2
  );

  const hint = el('p', 'muted', 'All imported records undergo strict schema, size (<=512KB), prototype-pollution, and WGS84 coordinate bounds validation.');
  const textarea = el('textarea', 'import-textarea');
  textarea.value = sample;
  textarea.setAttribute('aria-label', 'GeoJSON or Telemetry JSON Input');

  const statusMsg = el('p', 'mono muted', '');
  const applyBtn = el('button', 'btn btn-primary', 'Validate & Merge Into Multi-Agent Core');
  applyBtn.addEventListener('click', () => {
    try {
      const validated = validateImportedTelemetryJson(textarea.value);
      importedDetections = validated;
      refreshPipeline(true);
      statusMsg.textContent = `Validated & merged ${validated.length} record(s).`;
      statusMsg.style.color = 'var(--accent-emerald)';
    } catch (err) {
      statusMsg.textContent = `Validation rejected: ${err.message}`;
      statusMsg.style.color = 'var(--accent-rose)';
    }
  });

  dom.modalBody.append(hint, textarea, applyBtn, statusMsg);
  dom.modalBackdrop.hidden = false;
  textarea.focus();
}

function openHelpModal() {
  lastModalTrigger = document.activeElement;
  dom.modalTitle.textContent = 'System Guide & Keyboard Accessibility';
  dom.modalBody.replaceChildren();
  const guide = el(
    'div',
    'code-preview',
    [
      'KEYBOARD NAVIGATION:',
      '  W / A / S / D or Arrow Keys : Pan/Navigate 3D terrain camera',
      '  R                           : Reset camera view',
      '  Tab / Shift+Tab             : Navigate interactive controls',
      '  Escape                      : Close modal dialogs',
      '',
      'SYSTEM ARCHITECTURE:',
      '  1. Perception Agent -> TensorRT FP16 bounding boxes on UAV HUD',
      '  2. Geospatial Agent -> Camera Intrinsics + Ray-DEM <= 10m RMSE',
      '  3. Damage Assessor  -> Flood depth & road blockage graph',
      '  4. Action Allocator -> Weighted Dijkstra/aerial rescue dispatch',
      '',
      'STABILITY & EDGE:',
      '  - Automatic or manual fallback to 2D Leaflet vector map',
      '  - IndexedDB local snapshot cache for disconnected operation',
      '  - Dynamic Resolution Scaling (DRS) for mobile 30+ FPS',
    ].join('\n')
  );
  dom.modalBody.appendChild(guide);
  dom.modalBackdrop.hidden = false;
  dom.btnModalClose.focus();
}

function closeModal() {
  dom.modalBackdrop.hidden = true;
  if (lastModalTrigger && typeof lastModalTrigger.focus === 'function') {
    lastModalTrigger.focus();
  }
  lastModalTrigger = null;
}

async function updateCacheBadge() {
  const summary = await getCacheSummary();
  if (!summary.supported) {
    dom.cacheStatus.textContent = 'IndexedDB: Unavailable';
  } else if (summary.lastSavedAt) {
    dom.cacheStatus.textContent = `IndexedDB: ${summary.cachedSnapshots} cached (${summary.lastSavedAt.slice(11, 19)})`;
  } else {
    dom.cacheStatus.textContent = 'IndexedDB: Ready (0 snapshots)';
  }
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

init();
