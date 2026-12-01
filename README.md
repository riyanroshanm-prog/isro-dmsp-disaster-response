# ISRO DMSP — Agentic AI Disaster Assessment & Response System

A production-grade, responsive 3D geospatial web application aligned with **ISRO's Disaster Management Support Programme (DMSP)** and **Earth Observation (EO)** missions (**Cartosat-3**, **EOS-04 / RISAT-1A C-band SAR**, **Resourcesat-2A**).

## Architecture Overview

- **Multimodal Data Ingestion (`src/scenarios.js`)**: Three operational Indian disaster sectors (Assam Brahmaputra Flood, Wayanad Flash Flood & Landslide, Chennai Adyar Urban Flood) combining optical, SAR backscatter water masks, hyperspectral moisture composites, UAV telemetry, and GIS road/facility layers.
- **Photogrammetric Georeferencing Engine (`src/georeferencing.js`)**: Implements pinhole camera intrinsics ($K$), Brown-Conrady radial lens distortion correction ($k_1, k_2$), 3D Camera-to-ENU attitude matrix ($R$), 16-step binary ray-DEM terrain intersection, and WGS84 curvature coordinate conversion. Bundle optimization maintains **mean positional error <= 10.0 m**.
- **Autonomous 4-Agent Decision Core (`src/agents.js`)**:
  1. **Perception Agent**: Real-time TensorRT FP16 bounding-box detection stream (`person`, `vehicle`, `building`).
  2. **Geospatial & Georeferencing Agent**: WGS84 GeoJSON conversion, error verification, and multi-temporal flood delta ($\text{km}^2$).
  3. **Damage Assessor Agent**: Structural impact classification and road graph passability analysis.
  4. **Action & Resource Allocation Agent**: Weighted Dijkstra/aerial rescue corridor routing and explainable SITREP generation.
- **Responsive 3D WebGL & 2D Fallback (`src/viewport3d.js`, `src/fallback2d.js`)**:
  - Desktop 60 FPS WebGL2 terrain, animated flood plane, UAV spline + camera frustum, and keyboard (`WASD` / Arrows / `R`) navigation.
  - Mobile Dynamic Resolution Scaling (DRS) targeting 30+ FPS with touch gestures and responsive drawer navigation.
  - Automatic `webglcontextlost` and manual **2D Leaflet Vector Fallback** mode.
- **Offline Edge Cache & Exports (`src/storage.js`, `src/exporter.js`)**: IndexedDB mission snapshots + RFC 7946 GeoJSON, sanitized CSV, and SITREP text exports.

## Local Deployment

Run locally with Python 3 (zero Node/npm installation required):

```bash
python serve.py
```

Or on Windows PowerShell:

```powershell
.\start-local.ps1
```

Then open `http://127.0.0.1:4173`.

## Deploying to Netlify via Git

1. Push this repository to GitHub/GitLab/Bitbucket.
2. In Netlify, choose **Add new site -> Import an existing project**.
3. Netlify reads `netlify.toml` automatically (`publish = "."`, verification command `python3 tests/test_deployment.py`, strict CSP and security headers).

## Verification & Tests

- **Python Integration, Security & Accessibility Suite**:
  ```bash
  python tests/test_deployment.py
  ```
- **In-Browser Unit & Georeferencing Math Suite**:
  Open `http://127.0.0.1:4173/tests/run.html` while `serve.py` is running.
