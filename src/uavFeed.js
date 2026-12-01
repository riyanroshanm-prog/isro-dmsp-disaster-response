/**
 * UAV Live Video & Annotated Inference HUD Renderer.
 * Renders a synchronized aerial perspective matching the UAV's live GNSS/IMU pose,
 * floodwater contours, SAR/Optical look modes, and TensorRT 2D bounding boxes.
 */

import { projectWorldToPixel } from './georeferencing.js';

export class UavFeedRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.lastDrawTime = 0;
  }

  render(scenario, state, activeData) {
    if (!this.canvas || !this.ctx || !activeData) return;

    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const { pose } = activeData.telemetry ? { pose: activeData.telemetry.enuPose } : { pose: null };
    if (!pose) return;

    const sarMode = state.layers.sar && !state.layers.optical;
    const hyperMode = state.layers.hyperspectral;
    const waterElev = activeData.waterElevation;

    // Background sky/horizon gradient
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    if (sarMode) {
      bg.addColorStop(0, '#07111a');
      bg.addColorStop(1, '#0d1f2d');
    } else if (hyperMode) {
      bg.addColorStop(0, '#140c24');
      bg.addColorStop(1, '#0f292f');
    } else {
      bg.addColorStop(0, '#10212b');
      bg.addColorStop(1, '#1b3129');
    }
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Project a coarse terrain & water grid onto the camera view for visual depth
    const scaleX = w / scenario.camera.width;
    const scaleY = h / scenario.camera.height;
    const gridStep = 55;

    for (let e = -330; e <= 330; e += gridStep) {
      ctx.beginPath();
      let started = false;
      for (let n = -330; n <= 330; n += gridStep) {
        const z = scenario.getTerrainElevation(e, n);
        const p = projectWorldToPixel({ e, n, u: Math.max(z, waterElev) }, pose, scenario.camera);
        if (!p || p.u < -80 || p.u > scenario.camera.width + 80 || p.v < -80 || p.v > scenario.camera.height + 80) {
          started = false;
          continue;
        }
        const sx = p.u * scaleX;
        const sy = p.v * scaleY;
        if (!started) {
          ctx.moveTo(sx, sy);
          started = true;
        } else {
          ctx.lineTo(sx, sy);
        }
      }
      ctx.strokeStyle = sarMode
        ? 'rgba(56, 189, 248, 0.16)'
        : hyperMode
          ? 'rgba(192, 132, 252, 0.18)'
          : 'rgba(148, 163, 184, 0.14)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Draw flood water patches visible in FOV
    for (let e = -280; e <= 280; e += 45) {
      for (let n = -280; n <= 280; n += 45) {
        const z = scenario.getTerrainElevation(e, n);
        if (waterElev > z + 0.1) {
          const p = projectWorldToPixel({ e, n, u: waterElev }, pose, scenario.camera);
          if (p && p.u >= 0 && p.u <= scenario.camera.width && p.v >= 0 && p.v <= scenario.camera.height) {
            const radius = Math.max(8, (26 / Math.max(30, p.depthM)) * 18);
            ctx.fillStyle = sarMode
              ? 'rgba(14, 165, 233, 0.24)'
              : 'rgba(6, 182, 212, 0.22)';
            ctx.beginPath();
            ctx.arc(p.u * scaleX, p.v * scaleY, radius, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }

    // Draw road segments in FOV
    for (const edge of activeData.roadAssessment.edges) {
      const p1 = projectWorldToPixel(
        { e: edge.fromNode.e, n: edge.fromNode.n, u: scenario.getTerrainElevation(edge.fromNode.e, edge.fromNode.n) + 0.5 },
        pose,
        scenario.camera
      );
      const p2 = projectWorldToPixel(
        { e: edge.toNode.e, n: edge.toNode.n, u: scenario.getTerrainElevation(edge.toNode.e, edge.toNode.n) + 0.5 },
        pose,
        scenario.camera
      );
      if (p1 && p2) {
        ctx.beginPath();
        ctx.moveTo(p1.u * scaleX, p1.v * scaleY);
        ctx.lineTo(p2.u * scaleX, p2.v * scaleY);
        ctx.strokeStyle =
          edge.status === 'BLOCKED'
            ? 'rgba(239, 68, 68, 0.7)'
            : edge.status === 'WATERLOGGED'
              ? 'rgba(245, 158, 11, 0.65)'
              : 'rgba(148, 163, 184, 0.45)';
        ctx.lineWidth = edge.status === 'BLOCKED' ? 2.5 : 1.5;
        ctx.stroke();
      }
    }

    // Draw 2D TensorRT Detection Bounding Boxes
    const visible = activeData.visibleDetections || [];
    for (const det of visible) {
      const [xMin, yMin, xMax, yMax] = det.bounding_box;
      const bx = xMin * scaleX;
      const by = yMin * scaleY;
      const bw = Math.max(12, (xMax - xMin) * scaleX);
      const bh = Math.max(12, (yMax - yMin) * scaleY);

      const color =
        det.object_class === 'person'
          ? '#ff4d6d'
          : det.object_class === 'vehicle'
            ? '#fbbf24'
            : '#38bdf8';

      ctx.strokeStyle = color;
      ctx.lineWidth = det.id === state.selectedDetectionId ? 3 : 1.8;
      ctx.strokeRect(bx, by, bw, bh);

      // Corner brackets for aerospace HUD look
      const cLen = Math.min(8, bw * 0.3, bh * 0.3);
      ctx.beginPath();
      ctx.moveTo(bx, by + cLen);
      ctx.lineTo(bx, by);
      ctx.lineTo(bx + cLen, by);
      ctx.moveTo(bx + bw - cLen, by);
      ctx.lineTo(bx + bw, by);
      ctx.lineTo(bx + bw, by + cLen);
      ctx.stroke();

      // Label tag
      const tag = `${det.object_class.toUpperCase()} ${Math.round(det.confidence * 100)}% (${det.positional_error_estimate}m)`;
      ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      const tw = ctx.measureText(tag).width + 8;
      const ty = Math.max(14, by - 2);
      ctx.fillStyle = 'rgba(8, 15, 28, 0.85)';
      ctx.fillRect(bx, ty - 12, tw, 13);
      ctx.fillStyle = color;
      ctx.fillText(tag, bx + 4, ty - 2);
    }

    // Draw central gimbal reticle & HUD overlay
    const cx = w / 2;
    const cy = h / 2;
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - 16, cy);
    ctx.lineTo(cx - 6, cy);
    ctx.moveTo(cx + 6, cy);
    ctx.lineTo(cx + 16, cy);
    ctx.moveTo(cx, cy - 16);
    ctx.lineTo(cx, cy - 6);
    ctx.moveTo(cx, cy + 6);
    ctx.lineTo(cx, cy + 16);
    ctx.stroke();

    // Top-left & bottom-left HUD readouts
    ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = 'rgba(226, 232, 240, 0.9)';
    const modeLabel = sarMode ? 'EOS-04 SAR' : hyperMode ? 'HYPERSPECTRAL' : 'EO OPTICAL 1080p';
    ctx.fillText(`${modeLabel} | FOV ${visible.length} OBJ | ${activeData.telemetry.inferenceMs}ms`, 10, 16);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
    ctx.fillText(
      `AGL ${activeData.telemetry.aglM}m | YAW ${activeData.telemetry.yawDeg}° | PITCH ${activeData.telemetry.pitchDeg}°`,
      10,
      h - 10
    );
  }
}
