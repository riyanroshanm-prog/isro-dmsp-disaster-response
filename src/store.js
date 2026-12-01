/**
 * Isolated State Store (Zustand-inspired pub/sub store).
 * Strictly separates high-frequency 3D WebGL render loops from React/DOM UI updates
 * and telemetry streams to prevent memory leaks and frame drops.
 */

export function createStore(initialState) {
  let state = { ...initialState };
  const listeners = new Set();
  const selectorListeners = new Map();

  function getState() {
    return state;
  }

  function setState(updater, meta = {}) {
    const partial = typeof updater === 'function' ? updater(state) : updater;
    if (!partial || typeof partial !== 'object') return;

    const prevState = state;
    state = { ...state, ...partial };

    for (const listener of listeners) {
      listener(state, prevState, meta);
    }

    for (const [entry, callback] of selectorListeners.entries()) {
      const nextSlice = entry.selector(state);
      if (!shallowEqual(entry.lastSlice, nextSlice)) {
        const prevSlice = entry.lastSlice;
        entry.lastSlice = nextSlice;
        callback(nextSlice, prevSlice, state);
      }
    }
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function subscribeSelector(selector, callback) {
    const entry = {
      selector,
      lastSlice: selector(state),
    };
    selectorListeners.set(entry, callback);
    return () => selectorListeners.delete(entry);
  }

  return {
    getState,
    setState,
    subscribe,
    subscribeSelector,
  };
}

function shallowEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!Object.is(a[i], b[i])) return false;
    }
    return true;
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, key) || !Object.is(a[key], b[key])) {
      return false;
    }
  }
  return true;
}

export const missionStore = createStore({
  scenarioId: 'assam-brahmaputra',
  renderMode: '3d', // '3d' | '2d-fallback'
  fallbackReason: null, // null | 'webgl-lost' | 'gpu-memory' | 'manual'
  performanceProfile: 'auto', // 'auto' | 'desktop' | 'mobile'
  effectiveProfile: 'desktop',
  pixelRatio: 1.5,

  // Playback & Temporal State
  isPlaying: true,
  missionProgress: 0.18, // 0..1 along UAV spline
  playbackSpeed: 1.0,
  floodSurgeMeters: 1.6, // dynamic water level offset

  // Layer Visibility
  layers: {
    optical: true,
    sar: true,
    hyperspectral: false,
    floodContours: true,
    uavPath: true,
    heatmap: true,
    rescueCorridors: true,
    gisFacilities: true,
    detections: true,
  },

  // Georeferencing & Calibration State
  bundleOptimizationEnabled: true,
  confidenceThreshold: 0.62,
  telemetry: {
    lat: 26.6524,
    lon: 93.1712,
    altM: 142.0,
    aglM: 118.0,
    pitchDeg: -52.0,
    rollDeg: 1.4,
    yawDeg: 68.0,
    speedMs: 14.2,
    hdop: 0.85,
    frameIndex: 108,
    inferenceMs: 11.4,
    inferenceEngine: 'TensorRT FP16 (Edge Orin)',
  },
  georefStats: {
    meanErrorM: 3.12,
    maxErrorM: 6.48,
    p95ErrorM: 5.21,
    constraintPass: true,
    totalProjected: 0,
  },

  // Live Detections & Multi-Agent Outputs
  detections: [], // Current frame + cumulative mission georeferenced records
  selectedDetectionId: null,
  agentStates: {
    perception: { status: 'ACTIVE', lastRun: '--', summary: 'Monitoring UAV optical/SAR stream' },
    geospatial: { status: 'ACTIVE', lastRun: '--', summary: 'Projecting 2D detections to WGS84 GeoJSON' },
    damage: { status: 'ACTIVE', lastRun: '--', summary: 'Computing flood inundation & road blockage delta' },
    action: { status: 'ACTIVE', lastRun: '--', summary: 'Optimizing rescue corridors & NDRF dispatch' },
  },
  agentLogs: [],
  damageSummary: {
    inundatedAreaKm2: 0,
    preDisasterKm2: 0,
    floodExpansionPct: 0,
    strandedPersons: 0,
    vehiclesAffected: 0,
    buildingsDamaged: 0,
    blockedRoads: 0,
  },
  actionPlan: {
    priorities: [],
    routes: [],
    allocations: [],
    narrative: '',
  },

  // Performance & Offline Edge Cache
  perf: {
    fps: 60,
    frameTimeMs: 16.6,
    drawCalls: 0,
    drsScale: 1.0,
  },
  offlineCache: {
    supported: typeof indexedDB !== 'undefined',
    lastSavedAt: null,
    cachedSnapshots: 0,
    edgeOfflineMode: false,
  },
});
