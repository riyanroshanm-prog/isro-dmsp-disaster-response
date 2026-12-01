/**
 * Lightweight 2D Canvas / Leaflet Vector Fallback Map.
 * Activates automatically on WebGL context loss, mobile GPU limits, or manual toggle
 * while staying synchronized with the exact same GeoJSON, GIS layers, and telemetry store.
 */

import { enuToWgs84 } from './georeferencing.js';

export class Fallback2DMap {
  constructor(container, callbacks = {}) {
    this.container = container;
    this.onSelectDetection = callbacks.onSelectDetection || (() => {});
    this.map = null;
    this.layerGroup = null;
    this.scenario = null;
  }

  mount(scenario, state, activeData) {
    this.container.replaceChildren();
    const mapDiv = document.createElement('div');
    mapDiv.className = 'leaflet-fallback-host';
    mapDiv.style.width = '100%';
    mapDiv.style.height = '100%';
    this.container.appendChild(mapDiv);

    const L = window.L;
    if (!L) {
      this._renderPureCanvasFallback(mapDiv, scenario, state, activeData);
      return;
    }

    this.map = L.map(mapDiv, {
      center: [scenario.origin.lat, scenario.origin.lon],
      zoom: 16,
      zoomControl: false,
      attributionControl: false,
    });
    L.control.zoom({ position: 'bottomleft' }).addTo(this.map);

    // Offline-safe DEM + SAR/Hyperspectral GridLayer (works with zero external tile servers)
    const DemLayer = L.GridLayer.extend({
      createTile: (coords) => {
        const tile = document.createElement('canvas');
        const size = 256;
        tile.width = size;
        tile.height = size;
        const ctx = tile.getContext('2d');
        ctx.fillStyle = '#0a1424';
        ctx.fillRect(0, 0, size, size);
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
        ctx.lineWidth = 1;
        for (let g = 0; g <= size; g += 64) {
          ctx.beginPath();
          ctx.moveTo(g, 0);
          ctx.lineTo(g, size);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(0, g);
          ctx.lineTo(size, g);
          ctx.stroke();
        }
        ctx.fillStyle = 'rgba(148, 163, 184, 0.35)';
        ctx.font = '10px monospace';
        ctx.fillText(`ISRO 2D VECTOR ${coords.z}/${coords.x}/${coords.y}`, 8, 18);
        return tile;
      },
    });
    new DemLayer().addTo(this.map);

    this.layerGroup = L.layerGroup().addTo(this.map);
    this.update(scenario, state, activeData);
  }

  update(scenario, state, activeData) {
    if (!activeData) return;
    const L = window.L;
    if (!L) {
      const host = this.container.querySelector('.leaflet-fallback-host');
      if (host) this._renderPureCanvasFallback(host, scenario, state, activeData);
      return;
    }
    if (!this.map || !this.layerGroup) return;

    if (this.scenario?.id !== scenario.id) {
      this.scenario = scenario;
      this.map.setView([scenario.origin.lat, scenario.origin.lon], 16);
    }

    this.layerGroup.clearLayers();

    // 1. SAR / Hyperspectral / Flood Contours DEM Overlay
    const showOverlay = state.layers.floodContours || state.layers.sar || state.layers.hyperspectral;
    if (showOverlay) {
      for (let e = -320; e <= 320; e += 80) {
        for (let n = -320; n <= 320; n += 80) {
          const z = scenario.getTerrainElevation(e, n);
          const depth = activeData.waterElevation - z;
          if (state.layers.floodContours && depth > 0.1) {
            const wgs = enuToWgs84(e, n, z, scenario.origin);
            L.circle([wgs.latitude, wgs.longitude], {
              radius: 44,
              color: 'transparent',
              fillColor: state.layers.hyperspectral ? '#a855f7' : '#0ea5e9',
              fillOpacity: Math.min(0.48, 0.15 + depth * 0.08),
            }).addTo(this.layerGroup);
          } else if (state.layers.hyperspectral && z > activeData.waterElevation) {
            const wgs = enuToWgs84(e, n, z, scenario.origin);
            L.circle([wgs.latitude, wgs.longitude], {
              radius: 38,
              color: 'transparent',
              fillColor: '#10b981',
              fillOpacity: 0.1,
            }).addTo(this.layerGroup);
          }
        }
      }
    }

    // 2. Road Network
    for (const edge of activeData.roadAssessment.edges) {
      const a = enuToWgs84(edge.fromNode.e, edge.fromNode.n, 0, scenario.origin);
      const b = enuToWgs84(edge.toNode.e, edge.toNode.n, 0, scenario.origin);
      const color = edge.status === 'BLOCKED' ? '#ef4444' : edge.status === 'WATERLOGGED' ? '#f59e0b' : '#64748b';
      L.polyline(
        [
          [a.latitude, a.longitude],
          [b.latitude, b.longitude],
        ],
        { color, weight: edge.status === 'BLOCKED' ? 4 : 2.5, opacity: 0.85 }
      ).addTo(this.layerGroup);
    }

    // 3. Critical GIS Facilities
    if (state.layers.gisFacilities) {
      for (const fac of scenario.facilities) {
        const wgs = enuToWgs84(fac.e, fac.n, 0, scenario.origin);
        const col =
          fac.type === 'hospital'
            ? '#ef4444'
            : fac.type === 'shelter'
              ? '#10b981'
              : fac.type === 'power'
                ? '#f59e0b'
                : '#a855f7';
        L.circleMarker([wgs.latitude, wgs.longitude], {
          radius: 7,
          color: '#ffffff',
          weight: 1.5,
          fillColor: col,
          fillOpacity: 0.9,
        })
          .bindTooltip(`${fac.name} [${fac.type.toUpperCase()}]`)
          .addTo(this.layerGroup);
      }
    }

    // 4. Rescue Corridors
    if (state.layers.rescueCorridors) {
      for (const route of activeData.actionPlan.routes) {
        const latlngs = route.points.map((pt) => {
          const w = enuToWgs84(pt.e, pt.n, 0, scenario.origin);
          return [w.latitude, w.longitude];
        });
        L.polyline(latlngs, {
          color: route.resourceType === 'helicopter' ? '#c084fc' : '#10b981',
          weight: 4,
          dashArray: '8 6',
        }).addTo(this.layerGroup);
      }
    }

    // 5. Georeferenced Detections & Density Heatmap
    for (const det of activeData.detections) {
      const [lat, lon] = det.world_coordinates;
      if (state.layers.heatmap && det.object_class === 'person') {
        L.circle([lat, lon], {
          radius: 36,
          color: 'transparent',
          fillColor: '#ff2e63',
          fillOpacity: 0.18,
        }).addTo(this.layerGroup);
      }
      if (!state.layers.detections) continue;
      const color =
        det.object_class === 'person'
          ? '#ff2e63'
          : det.object_class === 'vehicle'
            ? '#fbbf24'
            : '#38bdf8';
      const marker = L.circleMarker([lat, lon], {
        radius: det.id === state.selectedDetectionId ? 10 : 7,
        color: '#0f172a',
        weight: 2,
        fillColor: color,
        fillOpacity: 0.92,
      }).addTo(this.layerGroup);
      marker.bindTooltip(`${det.label} (${det.object_class}, err ${det.positional_error_estimate}m)`);
      marker.on('click', () => this.onSelectDetection(det.id));
    }

    // 6. UAV Flight Path & Live Position Marker
    if (state.layers.uavPath) {
      const pathLatLngs = [];
      for (let i = 0; i <= 48; i++) {
        const p = scenario.getUavPose(i / 48);
        const w = enuToWgs84(p.e, p.n, p.u, scenario.origin);
        pathLatLngs.push([w.latitude, w.longitude]);
      }
      L.polyline(pathLatLngs, { color: '#38bdf8', weight: 1.5, opacity: 0.55, dashArray: '4 4' }).addTo(this.layerGroup);

      const pose = activeData.telemetry?.enuPose;
      if (pose) {
        const uavWgs = enuToWgs84(pose.e, pose.n, pose.u, scenario.origin);
        L.circleMarker([uavWgs.latitude, uavWgs.longitude], {
          radius: 8,
          color: '#ffffff',
          weight: 2,
          fillColor: '#38bdf8',
          fillOpacity: 1,
        })
          .bindTooltip(`UAV AGL ${activeData.telemetry.aglM}m`)
          .addTo(this.layerGroup);
      }
    }
  }

  _renderPureCanvasFallback(host, scenario, state, activeData) {
    host.replaceChildren();
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(400, host.clientWidth || 640);
    canvas.height = Math.max(300, host.clientHeight || 420);
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    host.appendChild(canvas);

    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = '#0a1424';
    ctx.fillRect(0, 0, w, h);

    const toPx = (e, n) => ({
      x: w * 0.5 + (e / scenario.extentMeters) * w * 0.85,
      y: h * 0.5 - (n / scenario.extentMeters) * h * 0.85,
    });

    if (state.layers.floodContours) {
      for (let e = -320; e <= 320; e += 40) {
        for (let n = -320; n <= 320; n += 40) {
          const depth = activeData.waterElevation - scenario.getTerrainElevation(e, n);
          if (depth > 0.1) {
            const p = toPx(e, n);
            ctx.fillStyle = `rgba(14, 165, 233, ${Math.min(0.45, 0.14 + depth * 0.08)})`;
            ctx.beginPath();
            ctx.arc(p.x, p.y, 18, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }

    for (const edge of activeData.roadAssessment.edges) {
      const a = toPx(edge.fromNode.e, edge.fromNode.n);
      const b = toPx(edge.toNode.e, edge.toNode.n);
      ctx.strokeStyle = edge.status === 'BLOCKED' ? '#ef4444' : edge.status === 'WATERLOGGED' ? '#f59e0b' : '#64748b';
      ctx.lineWidth = edge.status === 'BLOCKED' ? 3 : 1.5;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    for (const det of activeData.detections) {
      const p = toPx(det.enu.e, det.enu.n);
      ctx.fillStyle = det.object_class === 'person' ? '#ff2e63' : det.object_class === 'vehicle' ? '#fbbf24' : '#38bdf8';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '12px monospace';
    ctx.fillText(`2D Canvas Fallback: ${scenario.name} (${activeData.detections.length} detections)`, 14, 24);
  }

  dispose() {
    if (this.map) {
      this.map.remove();
      this.map = null;
    }
  }
}
