/**
 * IndexedDB Offline & Edge Cache Manager.
 * Enables persistent local mission snapshots, georeferenced GeoJSON records,
 * and action plans for disconnected / edge UAV ground stations.
 */

const DB_NAME = 'isro_dmsp_edge_cache';
const DB_VERSION = 1;
const STORE_SNAPSHOTS = 'mission_snapshots';

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable in this environment'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_SNAPSHOTS)) {
        const store = db.createObjectStore(STORE_SNAPSHOTS, { keyPath: 'id' });
        store.createIndex('scenarioId', 'scenarioId', { unique: false });
        store.createIndex('savedAt', 'savedAt', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open IndexedDB'));
  });
}

export async function saveMissionSnapshot(state) {
  const db = await openDatabase();
  const payload = {
    id: `snapshot_${state.scenarioId}`,
    scenarioId: state.scenarioId,
    savedAt: new Date().toISOString(),
    missionProgress: state.missionProgress,
    floodSurgeMeters: state.floodSurgeMeters,
    bundleOptimizationEnabled: state.bundleOptimizationEnabled,
    georefStats: state.georefStats,
    damageSummary: state.damageSummary,
    detections: state.detections,
    actionPlan: state.actionPlan,
    layers: state.layers,
  };

  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SNAPSHOTS, 'readwrite');
    tx.objectStore(STORE_SNAPSHOTS).put(payload);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  const count = await countSnapshots(db);
  db.close();
  return { savedAt: payload.savedAt, count };
}

export async function loadMissionSnapshot(scenarioId) {
  const db = await openDatabase();
  const result = await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SNAPSHOTS, 'readonly');
    const req = tx.objectStore(STORE_SNAPSHOTS).get(`snapshot_${scenarioId}`);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return result;
}

export async function getCacheSummary() {
  try {
    const db = await openDatabase();
    const items = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_SNAPSHOTS, 'readonly');
      const req = tx.objectStore(STORE_SNAPSHOTS).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    const latest = items.sort((a, b) => (b.savedAt || '').localeCompare(a.savedAt || ''))[0];
    return {
      supported: true,
      cachedSnapshots: items.length,
      lastSavedAt: latest ? latest.savedAt : null,
    };
  } catch {
    return {
      supported: false,
      cachedSnapshots: 0,
      lastSavedAt: null,
    };
  }
}

export async function clearCacheSnapshots() {
  const db = await openDatabase();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SNAPSHOTS, 'readwrite');
    tx.objectStore(STORE_SNAPSHOTS).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

function countSnapshots(db) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SNAPSHOTS, 'readonly');
    const req = tx.objectStore(STORE_SNAPSHOTS).count();
    req.onsuccess = () => resolve(req.result || 0);
    req.onerror = () => reject(req.error);
  });
}
