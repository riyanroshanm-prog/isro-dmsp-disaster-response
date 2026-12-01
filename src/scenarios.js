/**
 * ISRO Disaster Management Support Programme (DMSP) Operational Scenarios.
 * Defines terrain DEM heightfields, UAV flight trajectories, camera intrinsics,
 * GIS road networks, critical facilities, rescue units, and ground objects
 * in a local ENU coordinate frame (meters, +/- 400m sector).
 */

export const SCENARIOS = {
  'assam-brahmaputra': {
    id: 'assam-brahmaputra',
    name: 'Assam Brahmaputra Flood Corridor',
    sector: 'Bokakhat–Kaziranga Sector (ISRO-DMSP-ASM-04)',
    satellitePass: 'EOS-04 (RISAT-1A) C-Band SAR + Cartosat-3 EO',
    weatherNote: '88% Monsoon Cloud Cover — SAR Penetration Active',
    origin: { lat: 26.6524, lon: 93.1712, altM: 68.0 },
    extentMeters: 800,
    baseWaterLevel: 1.8,
    preDisasterAreaKm2: 0.095,
    camera: {
      width: 1920,
      height: 1080,
      focalLengthMm: 24.0,
      sensorWidthMm: 23.5,
      sensorHeightMm: 13.2,
      k1: -0.064,
      k2: 0.012,
      gimbalPitchDeg: -50.0,
    },
    getTerrainElevation(e, n) {
      // River channel meanders diagonally across the sector; northern/southern levees rise gently
      const riverCenterN = -40 + 95 * Math.sin(e / 150) + 0.18 * e;
      const distRiver = Math.abs(n - riverCenterN);
      const channel = 8.5 * (1 - Math.exp(-(distRiver * distRiver) / (2 * 85 * 85)));
      const hills =
        3.2 * Math.sin(e / 110 + 0.6) * Math.cos(n / 120 - 0.3) +
        4.5 * Math.exp(-((e + 220) ** 2 + (n - 210) ** 2) / (2 * 130 * 130)) +
        5.2 * Math.exp(-((e - 240) ** 2 + (n + 200) ** 2) / (2 * 140 * 140));
      return Math.max(0.2, channel + hills);
    },
    getUavPose(progress) {
      const t = progress * Math.PI * 2;
      const e = 215 * Math.sin(t);
      const n = 165 * Math.sin(t) * Math.cos(t) + 25 * Math.cos(t);
      const dt = 0.002;
      const t2 = (progress + dt) * Math.PI * 2;
      const e2 = 215 * Math.sin(t2);
      const n2 = 165 * Math.sin(t2) * Math.cos(t2) + 25 * Math.cos(t2);
      const headingRad = Math.atan2(e2 - e, n2 - n);
      const yawDeg = (headingRad * 180) / Math.PI;
      const groundZ = this.getTerrainElevation(e, n);
      const aglM = 112 + 8 * Math.sin(t * 2);
      return {
        e,
        n,
        u: groundZ + aglM,
        aglM,
        yawDeg,
        pitchDeg: 2.2 * Math.cos(t * 2),
        rollDeg: 4.5 * Math.sin(t * 2),
        gimbalPitchDeg: this.camera.gimbalPitchDeg,
        speedMs: 14.4,
      };
    },
    facilities: [
      { id: 'FAC-HOSP-1', type: 'hospital', name: 'Bokakhat District Hospital', e: -210, n: 215, capacity: 120 },
      { id: 'FAC-SHEL-1', type: 'shelter', name: 'Kaziranga Relief Camp A', e: 235, n: -185, capacity: 450 },
      { id: 'FAC-GRID-1', type: 'power', name: '33kV Riverbank Substation', e: -45, n: -135, capacity: 1 },
      { id: 'FAC-HELI-1', type: 'helipad', name: 'NDRF Staging Helipad', e: -255, n: 145, capacity: 2 },
    ],
    resources: [
      { id: 'RES-BOAT-1', name: 'NDRF Inflatable Boat Alpha', type: 'boat', speedKmh: 28, startNode: 'N0', capacity: 12 },
      { id: 'RES-BOAT-2', name: 'NDRF Rescue Craft Bravo', type: 'boat', speedKmh: 24, startNode: 'N7', capacity: 10 },
      { id: 'RES-HELI-1', name: 'IAF Mi-17 Airlift Unit', type: 'helicopter', speedKmh: 185, startNode: 'N0', capacity: 18 },
      { id: 'RES-MED-1', name: 'Mobile Trauma Ambulance 04', type: 'medical', speedKmh: 45, startNode: 'N1', capacity: 6 },
    ],
    roadGraph: {
      nodes: [
        { id: 'N0', label: 'Helipad Staging', e: -255, n: 145 },
        { id: 'N1', label: 'Bokakhat Hospital Jct', e: -210, n: 215 },
        { id: 'N2', label: 'NH-37 West Embankment', e: -120, n: 155 },
        { id: 'N3', label: 'Central Bridge North', e: -30, n: 90 },
        { id: 'N4', label: 'Flooded Causeway Mid', e: 15, n: -10 },
        { id: 'N5', label: 'Substation Spur', e: -45, n: -135 },
        { id: 'N6', label: 'East High-Ground Link', e: 135, n: 65 },
        { id: 'N7', label: 'Kaziranga Relief Camp', e: 235, n: -185 },
        { id: 'N8', label: 'South Hamlet Access', e: 110, n: -115 },
      ],
      edges: [
        ['N0', 'N1'], ['N0', 'N2'], ['N1', 'N2'], ['N2', 'N3'],
        ['N3', 'N4'], ['N3', 'N6'], ['N4', 'N5'], ['N4', 'N8'],
        ['N5', 'N8'], ['N6', 'N7'], ['N8', 'N7'], ['N2', 'N5'],
      ],
    },
    targets: [
      { id: 'DET-001', objectClass: 'building', label: 'Primary Health Sub-Center', e: -45, n: 15, w: 18, d: 14, h: 7, occupants: 14 },
      { id: 'DET-002', objectClass: 'person', label: 'Stranded Cluster Alpha (6)', e: -22, n: -18, w: 2.6, d: 2.6, h: 1.8, count: 6 },
      { id: 'DET-003', objectClass: 'vehicle', label: 'Submerged Relief Truck', e: 12, n: -6, w: 6.5, d: 2.8, h: 2.9 },
      { id: 'DET-004', objectClass: 'building', label: 'Riverside School Shelter', e: 75, n: -45, w: 24, d: 12, h: 8, occupants: 28 },
      { id: 'DET-005', objectClass: 'person', label: 'Rooftop Evacuees (9)', e: 78, n: -44, w: 3.2, d: 3.2, h: 1.8, count: 9 },
      { id: 'DET-006', objectClass: 'vehicle', label: 'Stranded Ambulance Unit', e: -105, n: 118, w: 5.2, d: 2.4, h: 2.5 },
      { id: 'DET-007', objectClass: 'building', label: '33kV Grid Control Room', e: -45, n: -135, w: 16, d: 16, h: 6, occupants: 2 },
      { id: 'DET-008', objectClass: 'person', label: 'Embankment Group (4)', e: 132, n: 52, w: 2.2, d: 2.2, h: 1.8, count: 4 },
      { id: 'DET-009', objectClass: 'building', label: 'Grain & Supply Depot', e: 155, n: 95, w: 22, d: 15, h: 9, occupants: 3 },
      { id: 'DET-010', objectClass: 'vehicle', label: 'Evacuation Bus B2', e: 118, n: -108, w: 9.5, d: 2.8, h: 3.1 },
      { id: 'DET-011', objectClass: 'person', label: 'Isolated Family (5)', e: -88, n: -58, w: 2.5, d: 2.5, h: 1.8, count: 5 },
      { id: 'DET-012', objectClass: 'building', label: 'Panchayat Community Hall', e: -175, n: 168, w: 20, d: 14, h: 7.5, occupants: 18 },
    ],
  },

  'wayanad-landslide': {
    id: 'wayanad-landslide',
    name: 'Wayanad Western Ghats Flash Flood',
    sector: 'Meppadi–Chooralmala Ridge (ISRO-DMSP-KER-09)',
    satellitePass: 'Cartosat-3 Stereo DEM + EOS-04 SAR',
    weatherNote: 'Dense Valley Fog & Debris Flow — Multi-Temporal Delta Active',
    origin: { lat: 11.5512, lon: 76.1318, altM: 840.0 },
    extentMeters: 800,
    baseWaterLevel: 9.2,
    preDisasterAreaKm2: 0.055,
    camera: {
      width: 1920,
      height: 1080,
      focalLengthMm: 28.0,
      sensorWidthMm: 23.5,
      sensorHeightMm: 13.2,
      k1: -0.052,
      k2: 0.009,
      gimbalPitchDeg: -54.0,
    },
    getTerrainElevation(e, n) {
      // Steep Western Ghats valley sloping down toward central gorge
      const gorge = Math.abs(e + 0.35 * n);
      const ridgeSlope = 18 * (1 - Math.exp(-(gorge * gorge) / (2 * 125 * 125)));
      const slopeGrad = 0.022 * n + 8.5;
      const knoll = 6.0 * Math.exp(-((e - 180) ** 2 + (n - 170) ** 2) / (2 * 110 * 110));
      return Math.max(0.5, ridgeSlope + slopeGrad + knoll);
    },
    getUavPose(progress) {
      const t = progress * Math.PI * 2;
      const e = 190 * Math.cos(t);
      const n = 190 * Math.sin(t) * 0.85;
      const dt = 0.002;
      const t2 = (progress + dt) * Math.PI * 2;
      const yawDeg = (Math.atan2(190 * Math.cos(t2) - e, 190 * Math.sin(t2) * 0.85 - n) * 180) / Math.PI;
      const groundZ = this.getTerrainElevation(e, n);
      const aglM = 128 + 10 * Math.sin(t * 3);
      return {
        e,
        n,
        u: groundZ + aglM,
        aglM,
        yawDeg,
        pitchDeg: 1.8 * Math.sin(t * 2),
        rollDeg: 5.2 * Math.cos(t),
        gimbalPitchDeg: this.camera.gimbalPitchDeg,
        speedMs: 12.8,
      };
    },
    facilities: [
      { id: 'FAC-HOSP-2', type: 'hospital', name: 'Meppadi Trauma Center', e: -230, n: -185, capacity: 85 },
      { id: 'FAC-SHEL-2', type: 'shelter', name: 'Vythiri High School Camp', e: 215, n: 190, capacity: 320 },
      { id: 'FAC-GRID-2', type: 'power', name: 'Micro-Hydro Feeder Node', e: 120, n: -160, capacity: 1 },
      { id: 'FAC-HELI-2', type: 'helipad', name: 'Estate Ridge LZ-1', e: -195, n: 180, capacity: 2 },
    ],
    resources: [
      { id: 'RES-BOAT-3', name: 'NDRF Swift-Water Raft 1', type: 'boat', speedKmh: 22, startNode: 'W0', capacity: 8 },
      { id: 'RES-HELI-2', name: 'ALH Dhruv Rescue Chopper', type: 'helicopter', speedKmh: 210, startNode: 'W1', capacity: 14 },
      { id: 'RES-MED-2', name: '4x4 Mountain Rescue Van', type: 'medical', speedKmh: 35, startNode: 'W0', capacity: 5 },
    ],
    roadGraph: {
      nodes: [
        { id: 'W0', label: 'Meppadi Base', e: -230, n: -185 },
        { id: 'W1', label: 'Estate Ridge LZ-1', e: -195, n: 180 },
        { id: 'W2', label: 'Gorge Crossing West', e: -75, n: -35 },
        { id: 'W3', label: 'Chooralmala Bridge', e: 10, n: 15 },
        { id: 'W4', label: 'East Slope Bypass', e: 120, n: -160 },
        { id: 'W5', label: 'Upper Estate Track', e: 135, n: 95 },
        { id: 'W6', label: 'Vythiri Relief Camp', e: 215, n: 190 },
      ],
      edges: [
        ['W0', 'W2'], ['W0', 'W4'], ['W1', 'W2'], ['W1', 'W5'],
        ['W2', 'W3'], ['W3', 'W5'], ['W4', 'W3'], ['W5', 'W6'], ['W4', 'W5'],
      ],
    },
    targets: [
      { id: 'DET-101', objectClass: 'building', label: 'Tea Estate Quarters A', e: -18, n: 22, w: 20, d: 12, h: 7, occupants: 22 },
      { id: 'DET-102', objectClass: 'person', label: 'Bridge Cutoff Group (8)', e: 24, n: -8, w: 3.0, d: 3.0, h: 1.8, count: 8 },
      { id: 'DET-103', objectClass: 'vehicle', label: 'Blocked Earthmover', e: -68, n: -32, w: 6.2, d: 3.0, h: 3.2 },
      { id: 'DET-104', objectClass: 'building', label: 'Checkpost & Clinic', e: 95, n: 55, w: 15, d: 11, h: 6, occupants: 11 },
      { id: 'DET-105', objectClass: 'person', label: 'Ridge Signalers (5)', e: -115, n: 85, w: 2.5, d: 2.5, h: 1.8, count: 5 },
      { id: 'DET-106', objectClass: 'vehicle', label: 'Stranded Jeep Convoy', e: 130, n: 90, w: 5.0, d: 2.3, h: 2.1 },
      { id: 'DET-107', objectClass: 'building', label: 'Micro-Hydro Station', e: 120, n: -160, w: 14, d: 14, h: 6, occupants: 2 },
      { id: 'DET-108', objectClass: 'person', label: 'Lower Gorge Survivors (4)', e: -10, n: -95, w: 2.4, d: 2.4, h: 1.8, count: 4 },
    ],
  },

  'chennai-adyar': {
    id: 'chennai-adyar',
    name: 'Chennai Adyar Urban Flood Basin',
    sector: 'Saidapet–Velachery Corridor (ISRO-DMSP-TN-02)',
    satellitePass: 'Resourcesat-2A LISS-IV + EOS-04 SAR',
    weatherNote: 'Cyclonic Surge — Urban Drainage & Substation Monitoring',
    origin: { lat: 13.0125, lon: 80.2238, altM: 8.0 },
    extentMeters: 800,
    baseWaterLevel: 2.1,
    preDisasterAreaKm2: 0.068,
    camera: {
      width: 1920,
      height: 1080,
      focalLengthMm: 24.0,
      sensorWidthMm: 23.5,
      sensorHeightMm: 13.2,
      k1: -0.061,
      k2: 0.011,
      gimbalPitchDeg: -48.0,
    },
    getTerrainElevation(e, n) {
      // Flat coastal urban basin with sunken river channel and elevated flyover/embankment zones
      const channelN = 20 * Math.sin(e / 120) - 25;
      const dist = Math.abs(n - channelN);
      const basin = 5.4 * (1 - Math.exp(-(dist * dist) / (2 * 95 * 95)));
      const urbanPads =
        2.1 * Math.exp(-((e + 160) ** 2 + (n - 160) ** 2) / (2 * 105 * 105)) +
        2.4 * Math.exp(-((e - 180) ** 2 + (n + 140) ** 2) / (2 * 115 * 115));
      return Math.max(0.15, basin + urbanPads);
    },
    getUavPose(progress) {
      const t = progress * Math.PI * 2;
      const e = 205 * Math.sin(t);
      const n = 150 * Math.cos(t);
      const dt = 0.002;
      const t2 = (progress + dt) * Math.PI * 2;
      const yawDeg = (Math.atan2(205 * Math.sin(t2) - e, 150 * Math.cos(t2) - n) * 180) / Math.PI;
      const groundZ = this.getTerrainElevation(e, n);
      const aglM = 105 + 6 * Math.cos(t * 2);
      return {
        e,
        n,
        u: groundZ + aglM,
        aglM,
        yawDeg,
        pitchDeg: 1.5 * Math.cos(t * 2),
        rollDeg: 3.8 * Math.sin(t),
        gimbalPitchDeg: this.camera.gimbalPitchDeg,
        speedMs: 15.0,
      };
    },
    facilities: [
      { id: 'FAC-HOSP-3', type: 'hospital', name: 'Guindy Multi-Specialty Hospital', e: -185, n: 195, capacity: 260 },
      { id: 'FAC-SHEL-3', type: 'shelter', name: 'Velachery Relief Hub', e: 210, n: -155, capacity: 600 },
      { id: 'FAC-GRID-3', type: 'power', name: 'Adyar 110kV GIS Grid', e: 65, n: -45, capacity: 1 },
      { id: 'FAC-HELI-3', type: 'helipad', name: 'Anna Univ Helipad LZ', e: -230, n: 110, capacity: 3 },
    ],
    resources: [
      { id: 'RES-BOAT-4', name: 'SDRF Urban Boat Team 1', type: 'boat', speedKmh: 26, startNode: 'C0', capacity: 10 },
      { id: 'RES-BOAT-5', name: 'NDRF Amphibious Craft 3', type: 'boat', speedKmh: 22, startNode: 'C6', capacity: 14 },
      { id: 'RES-MED-3', name: 'Emergency ICU Van TN-09', type: 'medical', speedKmh: 42, startNode: 'C1', capacity: 6 },
    ],
    roadGraph: {
      nodes: [
        { id: 'C0', label: 'Anna Univ Helipad', e: -230, n: 110 },
        { id: 'C1', label: 'Guindy Hospital Jct', e: -185, n: 195 },
        { id: 'C2', label: 'Saidapet Flyover North', e: -65, n: 95 },
        { id: 'C3', label: 'Adyar Causeway Central', e: 0, n: -25 },
        { id: 'C4', label: '110kV Grid Access', e: 65, n: -45 },
        { id: 'C5', label: 'Taramani Link Rd', e: 145, n: 85 },
        { id: 'C6', label: 'Velachery Relief Hub', e: 210, n: -155 },
      ],
      edges: [
        ['C0', 'C1'], ['C0', 'C2'], ['C1', 'C2'], ['C2', 'C3'],
        ['C2', 'C5'], ['C3', 'C4'], ['C4', 'C6'], ['C5', 'C6'], ['C3', 'C6'],
      ],
    },
    targets: [
      { id: 'DET-201', objectClass: 'building', label: 'Ground-Floor Clinic Block', e: -18, n: -10, w: 22, d: 15, h: 9, occupants: 19 },
      { id: 'DET-202', objectClass: 'person', label: 'Apartment Terrace (11)', e: 28, n: -38, w: 3.4, d: 3.4, h: 1.8, count: 11 },
      { id: 'DET-203', objectClass: 'vehicle', label: 'Stalled MTC Transit Bus', e: -58, n: 32, w: 10.5, d: 2.8, h: 3.2 },
      { id: 'DET-204', objectClass: 'building', label: '110kV Substation Bay', e: 65, n: -45, w: 20, d: 18, h: 8, occupants: 4 },
      { id: 'DET-205', objectClass: 'person', label: 'Flyover Ramp Evacuees (7)', e: -72, n: 85, w: 2.8, d: 2.8, h: 1.8, count: 7 },
      { id: 'DET-206', objectClass: 'vehicle', label: 'Water Tanker Truck', e: 138, n: 72, w: 7.0, d: 2.6, h: 3.0 },
      { id: 'DET-207', objectClass: 'building', label: 'Velachery Primary School', e: 115, n: -95, w: 25, d: 16, h: 10, occupants: 34 },
      { id: 'DET-208', objectClass: 'person', label: 'Submerged Lane Group (5)', e: 12, n: -72, w: 2.5, d: 2.5, h: 1.8, count: 5 },
    ],
  },
};
