/**
 * Three.js WebGL2 3D Disaster Viewport.
 * Renders continuous DEM terrain, SAR/Hyperspectral/Optical textures,
 * animated 3D flood inundation plane, UAV flight spline & camera frustum,
 * extruded building footprints, pulsing stranded-person beacons, animated rescue
 * corridors, mouse hover tooltips, keyboard camera navigation, Dynamic
 * Resolution Scaling (DRS), and WebGL context loss fallback.
 */

import * as THREE from '../vendor/three/three.module.min.js';
import { OrbitControls } from '../vendor/three/OrbitControls.js';

const WORLD_SCALE = 0.1; // 10 meters = 1 Three.js scene unit

export class Viewport3D {
  constructor(container, callbacks = {}) {
    this.container = container;
    this.onSelectDetection = callbacks.onSelectDetection || (() => {});
    this.onPerfSample = callbacks.onPerfSample || (() => {});
    this.onContextLost = callbacks.onContextLost || (() => {});

    this.disposed = false;
    this.scenario = null;
    this.layers = {};
    this.effectiveProfile = 'desktop';
    this.drsScale = 1.0;

    // Performance tracking
    this.frameCount = 0;
    this.fpsWindowStart = performance.now();
    this.lastFrameTime = performance.now();
    this.avgFrameMs = 16.6;

    // Navigation & picking state
    this.keysPressed = new Set();
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.pickables = [];
    this.detectionNodes = new Map();
    this.beacons = [];
    this.corridorRunners = [];
    this.rotors = [];
    this.lastStructuralKey = '';
    this.lastDetectionsKey = '';

    this._initScene();
    this._bindEvents();
    this._startLoop();
  }

  _initScene() {
    const width = Math.max(320, this.container.clientWidth || 800);
    const height = Math.max(240, this.container.clientHeight || 520);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x070d18);
    this.scene.fog = new THREE.FogExp2(0x070d18, 0.0062);

    this.camera = new THREE.PerspectiveCamera(48, width / height, 0.5, 360);
    this.camera.position.set(42, 34, 48);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.tooltipEl = document.createElement('div');
    this.tooltipEl.className = 'viewport-tooltip';
    this.tooltipEl.hidden = true;
    this.tooltipEl.setAttribute('role', 'status');

    this.container.replaceChildren();
    this.container.appendChild(this.renderer.domElement);
    this.container.appendChild(this.tooltipEl);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.maxPolarAngle = Math.PI * 0.46;
    this.controls.minDistance = 12;
    this.controls.maxDistance = 135;
    this.controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };

    // Lighting
    this.ambientLight = new THREE.AmbientLight(0x94a3b8, 0.72);
    this.scene.add(this.ambientLight);

    this.hemiLight = new THREE.HemisphereLight(0xbae6fd, 0x0f172a, 0.55);
    this.scene.add(this.hemiLight);

    this.dirLight = new THREE.DirectionalLight(0xf8fafc, 1.35);
    this.dirLight.position.set(40, 58, 28);
    this.dirLight.castShadow = true;
    this.dirLight.shadow.mapSize.set(1024, 1024);
    this.dirLight.shadow.camera.near = 10;
    this.dirLight.shadow.camera.far = 160;
    const d = 50;
    this.dirLight.shadow.camera.left = -d;
    this.dirLight.shadow.camera.right = d;
    this.dirLight.shadow.camera.top = d;
    this.dirLight.shadow.camera.bottom = -d;
    this.scene.add(this.dirLight);

    // Subtle reference grid
    this.gridHelper = new THREE.GridHelper(84, 24, 0x1e3a5f, 0x0f2036);
    this.gridHelper.position.y = -0.05;
    this.scene.add(this.gridHelper);

    // Layer Groups
    this.terrainGroup = new THREE.Group();
    this.waterGroup = new THREE.Group();
    this.roadGroup = new THREE.Group();
    this.facilityGroup = new THREE.Group();
    this.detectionGroup = new THREE.Group();
    this.corridorGroup = new THREE.Group();
    this.heatmapGroup = new THREE.Group();
    this.uavGroup = new THREE.Group();

    this.scene.add(
      this.terrainGroup,
      this.waterGroup,
      this.roadGroup,
      this.facilityGroup,
      this.detectionGroup,
      this.corridorGroup,
      this.heatmapGroup,
      this.uavGroup
    );

    this._buildUavModel();
  }

  _buildUavModel() {
    this.uavCraft = new THREE.Group();

    const body = new THREE.Mesh(
      new THREE.BoxGeometry(1.4, 0.45, 2.1),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.5, roughness: 0.3 })
    );
    this.uavCraft.add(body);

    const pod = new THREE.Mesh(
      new THREE.SphereGeometry(0.32, 12, 12),
      new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0284c7, emissiveIntensity: 0.7 })
    );
    pod.position.set(0, -0.35, 0.4);
    this.uavCraft.add(pod);

    const armOffsets = [
      [-1.1, 0.1, -1.0],
      [1.1, 0.1, -1.0],
      [-1.1, 0.1, 1.0],
      [1.1, 0.1, 1.0],
    ];
    const armMat = new THREE.MeshStandardMaterial({ color: 0x475569 });
    const rotorMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.75 });
    this.rotors = [];

    for (const [ax, ay, az] of armOffsets) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 0.18), armMat);
      arm.position.set(ax * 0.6, ay, az * 0.6);
      this.uavCraft.add(arm);

      const rotor = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.58, 0.04, 12), rotorMat);
      rotor.position.set(ax, ay + 0.12, az);
      this.uavCraft.add(rotor);
      this.rotors.push(rotor);
    }

    const frustumGeo = new THREE.ConeGeometry(4.2, 11.5, 4, 1, true);
    frustumGeo.translate(0, -5.75, 0);
    frustumGeo.rotateY(Math.PI / 4);
    const frustumMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      wireframe: true,
      transparent: true,
      opacity: 0.42,
    });
    this.frustumCone = new THREE.Mesh(frustumGeo, frustumMat);
    this.uavCraft.add(this.frustumCone);

    this.uavGroup.add(this.uavCraft);
  }

  _bindEvents() {
    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);

    if (typeof ResizeObserver !== 'undefined') {
      this._resizeObserver = new ResizeObserver(() => this.resize());
      this._resizeObserver.observe(this.container);
    }

    this._onContextLostEvent = (event) => {
      event.preventDefault();
      this.onContextLost('webgl-lost');
    };
    this.renderer.domElement.addEventListener('webglcontextlost', this._onContextLostEvent, false);

    this._onPointerMove = (event) => {
      if (this.effectiveProfile === 'mobile' && event.pointerType === 'touch') return;
      const rect = this.renderer.domElement.getBoundingClientRect();
      this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hits = this.raycaster.intersectObjects(this.pickables, false);
      if (hits.length > 0 && hits[0].object.userData?.tooltipText) {
        this.renderer.domElement.style.cursor = 'pointer';
        this.tooltipEl.textContent = hits[0].object.userData.tooltipText;
        this.tooltipEl.style.left = `${Math.min(rect.width - 210, Math.max(8, event.clientX - rect.left + 12))}px`;
        this.tooltipEl.style.top = `${Math.max(8, event.clientY - rect.top - 32)}px`;
        this.tooltipEl.hidden = false;
      } else {
        this.renderer.domElement.style.cursor = 'grab';
        this.tooltipEl.hidden = true;
      }
    };

    this._onPointerLeave = () => {
      this.tooltipEl.hidden = true;
    };

    this._onPointerDown = (event) => {
      const rect = this.renderer.domElement.getBoundingClientRect();
      this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hits = this.raycaster.intersectObjects(this.pickables, false);
      if (hits.length > 0 && hits[0].object.userData?.detectionId) {
        this.onSelectDetection(hits[0].object.userData.detectionId);
      }
    };

    this.renderer.domElement.addEventListener('pointermove', this._onPointerMove);
    this.renderer.domElement.addEventListener('pointerleave', this._onPointerLeave);
    this.renderer.domElement.addEventListener('pointerdown', this._onPointerDown);

    this._onKeyDown = (e) => {
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
      this.keysPressed.add(e.key.toLowerCase());
    };
    this._onKeyUp = (e) => {
      this.keysPressed.delete(e.key.toLowerCase());
    };
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
  }

  setPerformanceProfile(profile) {
    this.effectiveProfile = profile;
    if (profile === 'mobile') {
      this.drsScale = 0.85;
      this.dirLight.castShadow = false;
      this.camera.far = 210; // Reduced draw distance for mobile GPUs
      this.scene.fog.density = 0.0095;
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.15) * this.drsScale);
    } else {
      this.drsScale = 1.0;
      this.dirLight.castShadow = true;
      this.camera.far = 360;
      this.scene.fog.density = 0.0062;
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    }
    this.camera.updateProjectionMatrix();
  }

  resize() {
    if (this.disposed || !this.renderer) return;
    const w = Math.max(280, this.container.clientWidth);
    const h = Math.max(220, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  resetCamera() {
    this.camera.position.set(42, 34, 48);
    this.controls.target.set(0, 1.5, 0);
    this.controls.update();
  }

  /**
   * Rebuild static scenario geometry (DEM terrain, UAV spline path, critical facilities).
   */
  loadScenario(scenario, layers) {
    this.scenario = scenario;
    this.layers = { ...layers };
    this.lastStructuralKey = '';
    this.lastDetectionsKey = '';

    this._clearGroup(this.terrainGroup);
    this._clearGroup(this.waterGroup);
    this._clearGroup(this.facilityGroup);
    this._clearGroup(this.detectionGroup);
    this.detectionNodes.clear();

    // 1. DEM Terrain Mesh (80x80 scene units)
    const segs = this.effectiveProfile === 'mobile' ? 48 : 72;
    const planeGeo = new THREE.PlaneGeometry(80, 80, segs, segs);
    planeGeo.rotateX(-Math.PI / 2);

    const pos = planeGeo.attributes.position;
    const colors = new Float32Array(pos.count * 3);

    for (let i = 0; i < pos.count; i++) {
      const sx = pos.getX(i);
      const sz = pos.getZ(i);
      const e = sx / WORLD_SCALE;
      const n = -sz / WORLD_SCALE;
      const elev = scenario.getTerrainElevation(e, n);
      pos.setY(i, elev * WORLD_SCALE * 1.8);

      const t = Math.min(1, elev / 20);
      colors[i * 3] = 0.08 + t * 0.14;
      colors[i * 3 + 1] = 0.16 + t * 0.22;
      colors[i * 3 + 2] = 0.14 + t * 0.12;
    }

    planeGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    planeGeo.computeVertexNormals();

    this.terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.08,
    });
    this.terrainMesh = new THREE.Mesh(planeGeo, this.terrainMat);
    this.terrainMesh.receiveShadow = true;
    this.terrainGroup.add(this.terrainMesh);

    // 2. Dynamic Flood Water Plane
    const waterGeo = new THREE.PlaneGeometry(80, 80, 32, 32);
    waterGeo.rotateX(-Math.PI / 2);
    this.waterMat = new THREE.MeshPhysicalMaterial({
      color: 0x0ea5e9,
      emissive: 0x0369a1,
      emissiveIntensity: 0.28,
      transparent: true,
      opacity: 0.62,
      roughness: 0.18,
      metalness: 0.12,
    });
    this.waterMesh = new THREE.Mesh(waterGeo, this.waterMat);
    this.waterGroup.add(this.waterMesh);

    // 3. UAV Spline Path Ribbon
    if (this.uavPathLine) {
      this.uavGroup.remove(this.uavPathLine);
      this.uavPathLine.geometry.dispose();
    }
    const pts = [];
    for (let i = 0; i <= 80; i++) {
      const p = scenario.getUavPose(i / 80);
      pts.push(new THREE.Vector3(p.e * WORLD_SCALE, p.u * WORLD_SCALE, -p.n * WORLD_SCALE));
    }
    const curve = new THREE.CatmullRomCurve3(pts, true);
    const tubeGeo = new THREE.TubeGeometry(curve, 96, 0.12, 6, true);
    const tubeMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.72 });
    this.uavPathLine = new THREE.Mesh(tubeGeo, tubeMat);
    this.uavGroup.add(this.uavPathLine);

    // 4. Critical GIS Facilities (distinct geometry + hover tooltip metadata)
    this.facilityPickables = [];
    for (const fac of scenario.facilities) {
      const fz = scenario.getTerrainElevation(fac.e, fac.n) * WORLD_SCALE * 1.8;
      const color =
        fac.type === 'hospital'
          ? 0xef4444
          : fac.type === 'shelter'
            ? 0x10b981
            : fac.type === 'power'
              ? 0xf59e0b
              : 0xa855f7;
      const geo =
        fac.type === 'power'
          ? new THREE.BoxGeometry(1.1, 2.0, 1.1)
          : fac.type === 'helipad'
            ? new THREE.CylinderGeometry(0.95, 0.95, 0.35, 16)
            : new THREE.CylinderGeometry(0.45, 0.7, 2.2, 8);
      const mesh = new THREE.Mesh(
        geo,
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.35 })
      );
      const yOffset = fac.type === 'helipad' ? 0.2 : 1.05;
      mesh.position.set(fac.e * WORLD_SCALE, fz + yOffset, -fac.n * WORLD_SCALE);
      mesh.userData = {
        tooltipText: `${fac.name} [${fac.type.toUpperCase()}] • Cap: ${fac.capacity}`,
      };
      this.facilityGroup.add(mesh);
      this.facilityPickables.push(mesh);
    }

    this._applyTerrainMode(layers);
  }

  _applyTerrainMode(layers) {
    if (!this.terrainMesh || !this.scenario) return;
    const pos = this.terrainMesh.geometry.attributes.position;
    const col = this.terrainMesh.geometry.attributes.color;
    const sar = layers.sar;
    const hyper = layers.hyperspectral;
    const optical = layers.optical;

    for (let i = 0; i < pos.count; i++) {
      const e = pos.getX(i) / WORLD_SCALE;
      const n = -pos.getZ(i) / WORLD_SCALE;
      const elev = this.scenario.getTerrainElevation(e, n);
      const t = Math.min(1, elev / 20);

      if (sar && !optical && !hyper) {
        const speckle = 0.04 * Math.sin(e * 0.4) * Math.cos(n * 0.4);
        const lum = Math.max(0.05, Math.min(0.85, 0.15 + t * 0.55 + speckle));
        col.setXYZ(i, lum * 0.85, lum * 0.95, lum * 1.05);
      } else if (hyper) {
        col.setXYZ(i, 0.14 + (1 - t) * 0.42, 0.12 + t * 0.46, 0.32 + (1 - t) * 0.25);
      } else {
        const sarBoost = sar ? 0.08 : 0;
        col.setXYZ(i, 0.09 + t * 0.18 + sarBoost, 0.2 + t * 0.28 + sarBoost, 0.16 + t * 0.14 + sarBoost * 1.4);
      }
    }
    col.needsUpdate = true;
  }

  /**
   * Smoothly interpolate UAV craft & camera frustum at 60 FPS without triggering pipeline rebuilds.
   */
  setLiveUavPose(pose) {
    if (!pose || !this.uavCraft) return;
    this.uavCraft.position.set(pose.e * WORLD_SCALE, pose.u * WORLD_SCALE, -pose.n * WORLD_SCALE);
    this.uavCraft.rotation.set(0, -(pose.yawDeg * Math.PI) / 180, 0);
    this.frustumCone.rotation.x = ((90 + pose.gimbalPitchDeg) * Math.PI) / 180;
  }

  /**
   * Update dynamic mission state cleanly, only rebuilding geometries when signatures change.
   */
  updateMissionState(state, activeData) {
    if (!this.scenario || !activeData) return;

    const prevModeKey = `${this.layers.optical}-${this.layers.sar}-${this.layers.hyperspectral}`;
    const nextModeKey = `${state.layers.optical}-${state.layers.sar}-${state.layers.hyperspectral}`;
    this.layers = { ...state.layers };
    if (prevModeKey !== nextModeKey) {
      this._applyTerrainMode(state.layers);
    }

    this.uavPathLine.visible = state.layers.uavPath;
    this.facilityGroup.visible = state.layers.gisFacilities;
    this.detectionGroup.visible = state.layers.detections;
    this.corridorGroup.visible = state.layers.rescueCorridors;
    this.heatmapGroup.visible = state.layers.heatmap;
    this.waterGroup.visible = state.layers.floodContours;

    if (this.waterMesh) {
      this.waterMesh.position.y = activeData.waterElevation * WORLD_SCALE * 1.8;
    }

    this.setLiveUavPose(activeData.telemetry?.enuPose);

    const structuralKey = [
      this.scenario.id,
      activeData.waterElevation.toFixed(2),
      activeData.roadAssessment.edges.map((e) => e.status).join(','),
      activeData.actionPlan.routes.map((r) => `${r.id}:${r.points.length}`).join(','),
    ].join('|');

    if (structuralKey !== this.lastStructuralKey) {
      this.lastStructuralKey = structuralKey;
      this._rebuildRoadsAndCorridors(activeData);
    }

    this._syncDetectionsAndHeatmap(state, activeData);
    this._refreshPickables(state.layers.gisFacilities);
  }

  _rebuildRoadsAndCorridors(activeData) {
    this._clearGroup(this.roadGroup);
    this._clearGroup(this.corridorGroup);
    this.corridorRunners = [];

    for (const edge of activeData.roadAssessment.edges) {
      const z1 = this.scenario.getTerrainElevation(edge.fromNode.e, edge.fromNode.n) * WORLD_SCALE * 1.8 + 0.14;
      const z2 = this.scenario.getTerrainElevation(edge.toNode.e, edge.toNode.n) * WORLD_SCALE * 1.8 + 0.14;
      const pts = [
        new THREE.Vector3(edge.fromNode.e * WORLD_SCALE, z1, -edge.fromNode.n * WORLD_SCALE),
        new THREE.Vector3(edge.toNode.e * WORLD_SCALE, z2, -edge.toNode.n * WORLD_SCALE),
      ];
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const color =
        edge.status === 'BLOCKED' ? 0xef4444 : edge.status === 'WATERLOGGED' ? 0xf59e0b : 0x64748b;
      this.roadGroup.add(new THREE.Line(geo, new THREE.LineBasicMaterial({ color })));
    }

    for (const route of activeData.actionPlan.routes) {
      if (route.points.length < 2) continue;
      const vecs = route.points.map((pt) => {
        const z = this.scenario.getTerrainElevation(pt.e, pt.n) * WORLD_SCALE * 1.8;
        const y = Math.max(z, activeData.waterElevation * WORLD_SCALE * 1.8) + (route.resourceType === 'helicopter' ? 2.4 : 0.35);
        return new THREE.Vector3(pt.e * WORLD_SCALE, y, -pt.n * WORLD_SCALE);
      });
      const curve = new THREE.CatmullRomCurve3(vecs);
      const col = route.resourceType === 'helicopter' ? 0xc084fc : 0x10b981;
      const tube = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 28, 0.17, 6, false),
        new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.85 })
      );
      this.corridorGroup.add(tube);

      const runner = new THREE.Mesh(
        new THREE.SphereGeometry(0.32, 10, 10),
        new THREE.MeshBasicMaterial({ color: 0xffffff })
      );
      this.corridorGroup.add(runner);
      this.corridorRunners.push({
        mesh: runner,
        curve,
        offset: this.corridorRunners.length * 0.25,
      });
    }
  }

  _syncDetectionsAndHeatmap(state, activeData) {
    const detSetKey = [
      this.scenario.id,
      activeData.detections.map((d) => `${d.id}:${d.damageState}`).join(','),
    ].join('|');

    if (detSetKey !== this.lastDetectionsKey) {
      this.lastDetectionsKey = detSetKey;
      this._clearGroup(this.detectionGroup);
      this._clearGroup(this.heatmapGroup);
      this.detectionNodes.clear();
      this.beacons = [];

      for (const det of activeData.detections) {
        this._createDetectionMesh(det, activeData.waterElevation);
      }
    }

    // Update positions, selection highlights, and tooltips in-place without GPU reallocation
    for (const det of activeData.detections) {
      const node = this.detectionNodes.get(det.id);
      if (!node) continue;
      const gx = det.enu.e * WORLD_SCALE;
      const gz = -det.enu.n * WORLD_SCALE;
      const gy = det.groundElevationM * WORLD_SCALE * 1.8;
      const isSelected = det.id === state.selectedDetectionId;

      node.mesh.position.x = gx;
      node.mesh.position.z = gz;
      node.mesh.position.y = gy + node.yOffset;
      node.mesh.material.emissive.setHex(isSelected ? 0xffffff : node.baseColor);
      node.mesh.material.emissiveIntensity = isSelected ? 0.75 : node.baseEmissive;
      node.mesh.userData.tooltipText = `${det.label} (${det.object_class}) • ${det.damageState} • Err ${det.positional_error_estimate}m`;

      if (node.ring) {
        const ringY = Math.max(gy, activeData.waterElevation * WORLD_SCALE * 1.8) + 0.08;
        node.ring.position.set(gx, ringY, gz);
      }
      if (node.heat) {
        const heatY = Math.max(gy, activeData.waterElevation * WORLD_SCALE * 1.8) + 0.06;
        node.heat.position.set(gx, heatY, gz);
      }
    }
  }

  _createDetectionMesh(det, waterElevation) {
    const gx = det.enu.e * WORLD_SCALE;
    const gz = -det.enu.n * WORLD_SCALE;
    const gy = det.groundElevationM * WORLD_SCALE * 1.8;

    if (det.object_class === 'building') {
      const bw = Math.max(1.0, det.dimensions.w * WORLD_SCALE);
      const bd = Math.max(1.0, det.dimensions.d * WORLD_SCALE);
      const bh = Math.max(0.8, det.dimensions.h * WORLD_SCALE * 1.4);
      const col =
        det.damageState === 'SEVERE_INUNDATION'
          ? 0xef4444
          : det.damageState === 'MODERATE_FLOOD'
            ? 0xf59e0b
            : 0x38bdf8;
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(bw, bh, bd),
        new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.15, roughness: 0.45 })
      );
      mesh.position.set(gx, gy + bh * 0.5, gz);
      mesh.castShadow = true;
      mesh.userData = { detectionId: det.id, tooltipText: det.label };
      this.detectionGroup.add(mesh);
      this.detectionNodes.set(det.id, { mesh, yOffset: bh * 0.5, baseColor: col, baseEmissive: 0.15 });
      return;
    }

    if (det.object_class === 'vehicle') {
      const col = det.damageState === 'SUBMERGED' ? 0xf97316 : 0xfacc15;
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.95, 0.45, 0.55),
        new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.2 })
      );
      mesh.position.set(gx, gy + 0.3, gz);
      mesh.userData = { detectionId: det.id, tooltipText: det.label };
      this.detectionGroup.add(mesh);
      this.detectionNodes.set(det.id, { mesh, yOffset: 0.3, baseColor: col, baseEmissive: 0.2 });
      return;
    }

    const col = det.damageState === 'CRITICAL_STRANDED' ? 0xff2e63 : 0xf43f5e;
    const beacon = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.35, 1.8, 8),
      new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.65 })
    );
    beacon.position.set(gx, gy + 0.9, gz);
    beacon.userData = { detectionId: det.id, tooltipText: det.label };
    this.detectionGroup.add(beacon);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.45, 0.72, 20),
      new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide, transparent: true, opacity: 0.8 })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(gx, Math.max(gy, waterElevation * WORLD_SCALE * 1.8) + 0.08, gz);
    this.detectionGroup.add(ring);
    this.beacons.push(ring);

    const heat = new THREE.Mesh(
      new THREE.CircleGeometry(2.8, 18),
      new THREE.MeshBasicMaterial({ color: 0xff2e63, transparent: true, opacity: 0.18, depthWrite: false })
    );
    heat.rotation.x = -Math.PI / 2;
    heat.position.set(gx, Math.max(gy, waterElevation * WORLD_SCALE * 1.8) + 0.06, gz);
    this.heatmapGroup.add(heat);

    this.detectionNodes.set(det.id, {
      mesh: beacon,
      ring,
      heat,
      yOffset: 0.9,
      baseColor: col,
      baseEmissive: 0.65,
    });
  }

  _refreshPickables(includeFacilities) {
    this.pickables = [...Array.from(this.detectionNodes.values()).map((n) => n.mesh)];
    if (includeFacilities && this.facilityPickables) {
      this.pickables.push(...this.facilityPickables);
    }
  }

  _clearGroup(group) {
    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
      if (child.geometry) child.geometry.dispose();
      if (child.material) {
        if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
        else child.material.dispose();
      }
    }
  }

  _handleKeyboardNavigation(dt) {
    if (this.keysPressed.size === 0) return;
    const speed = 22 * dt;
    const forward = new THREE.Vector3();
    this.camera.getWorldDirection(forward);
    forward.y = 0;
    forward.normalize();
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();

    const move = new THREE.Vector3();
    if (this.keysPressed.has('w') || this.keysPressed.has('arrowup')) move.add(forward);
    if (this.keysPressed.has('s') || this.keysPressed.has('arrowdown')) move.sub(forward);
    if (this.keysPressed.has('d') || this.keysPressed.has('arrowright')) move.add(right);
    if (this.keysPressed.has('a') || this.keysPressed.has('arrowleft')) move.sub(right);

    if (move.lengthSq() > 0) {
      move.normalize().multiplyScalar(speed);
      this.camera.position.add(move);
      this.controls.target.add(move);
    }
  }

  _startLoop() {
    const tick = (now) => {
      if (this.disposed) return;
      this._rafId = requestAnimationFrame(tick);

      const dtMs = Math.min(100, now - this.lastFrameTime);
      this.lastFrameTime = now;
      const dt = dtMs / 1000;

      this._handleKeyboardNavigation(dt);
      this.controls.update();

      for (const r of this.rotors) r.rotation.y += dt * 28;
      const pulse = 1 + 0.25 * Math.sin(now * 0.006);
      for (const b of this.beacons) b.scale.set(pulse, pulse, 1);

      for (const runner of this.corridorRunners) {
        const u = (now * 0.00022 + runner.offset) % 1;
        runner.curve.getPointAt(u, runner.mesh.position);
      }

      if (this.waterMesh) {
        this.waterMesh.material.opacity = 0.58 + 0.05 * Math.sin(now * 0.002);
      }

      this.renderer.render(this.scene, this.camera);

      this.frameCount++;
      this.avgFrameMs = this.avgFrameMs * 0.92 + dtMs * 0.08;
      if (now - this.fpsWindowStart >= 650) {
        const fps = Math.round((this.frameCount * 1000) / (now - this.fpsWindowStart));
        this.frameCount = 0;
        this.fpsWindowStart = now;

        if (this.effectiveProfile === 'mobile' && this.avgFrameMs > 28 && this.drsScale > 0.65) {
          this.drsScale = Math.max(0.65, Number((this.drsScale - 0.1).toFixed(2)));
          this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.2) * this.drsScale);
        }

        this.onPerfSample({
          fps,
          frameTimeMs: Number(this.avgFrameMs.toFixed(1)),
          drawCalls: this.renderer.info.render.calls,
          drsScale: this.drsScale,
        });
      }
    };
    this._rafId = requestAnimationFrame(tick);
  }

  simulateContextLoss() {
    this.onContextLost('webgl-lost');
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this._rafId);
    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    if (this._resizeObserver) this._resizeObserver.disconnect();
    if (this.renderer?.domElement) {
      this.renderer.domElement.removeEventListener('webglcontextlost', this._onContextLostEvent);
      this.renderer.domElement.removeEventListener('pointermove', this._onPointerMove);
      this.renderer.domElement.removeEventListener('pointerleave', this._onPointerLeave);
      this.renderer.domElement.removeEventListener('pointerdown', this._onPointerDown);
      this.renderer.dispose();
    }
    this.tooltipEl?.remove();
  }
}
