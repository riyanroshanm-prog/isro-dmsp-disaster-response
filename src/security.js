/**
 * Security & Input Validation Utilities.
 * Enforces strict schema validation, coordinate bounds checking,
 * prototype-pollution protection, and safe text/CSV escaping.
 */

const ALLOWED_CLASSES = new Set(['person', 'vehicle', 'building']);

/**
 * Escape untrusted text before inserting into any HTML/report context.
 */
export function escapeHtml(value) {
  const str = String(value ?? '');
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Neutralize CSV formula injection (=, +, -, @, tab, CR) and quote fields safely.
 */
export function sanitizeCsvCell(value) {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  const escaped = str.replaceAll('"', '""');
  return `"${escaped}"`;
}

/**
 * Clamp and validate a finite numeric input within [min, max].
 */
export function validateFiniteNumber(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

/**
 * Validate and sanitize an uploaded JSON/GeoJSON telemetry detection payload.
 * Rejects oversized payloads, prototype pollution keys, and out-of-range coordinates.
 */
export function validateImportedTelemetryJson(rawText) {
  if (typeof rawText !== 'string' || rawText.length === 0) {
    throw new Error('Empty telemetry payload.');
  }
  if (rawText.length > 512 * 1024) {
    throw new Error('Payload exceeds 512 KB safety limit.');
  }

  let parsed;
  try {
    parsed = JSON.parse(rawText, (key, val) => {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        return undefined;
      }
      return val;
    });
  } catch {
    throw new Error('Invalid JSON syntax in telemetry payload.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Telemetry payload must be a JSON object.');
  }

  const features = Array.isArray(parsed.features)
    ? parsed.features
    : Array.isArray(parsed.detections)
      ? parsed.detections
      : null;

  if (!features || features.length === 0) {
    throw new Error('Payload must contain a non-empty "features" or "detections" array.');
  }

  if (features.length > 200) {
    throw new Error('Payload exceeds maximum 200 detection records per import.');
  }

  const validated = [];
  for (let i = 0; i < features.length; i++) {
    const item = features[i];
    if (!item || typeof item !== 'object') continue;

    const props = item.properties && typeof item.properties === 'object' ? item.properties : item;
    const rawClass = String(props.object_class || props.class || 'person').toLowerCase().trim();
    const objectClass = ALLOWED_CLASSES.has(rawClass) ? rawClass : 'person';

    const coords =
      item.geometry && Array.isArray(item.geometry.coordinates)
        ? [item.geometry.coordinates[1], item.geometry.coordinates[0], item.geometry.coordinates[2] ?? 0]
        : Array.isArray(props.world_coordinates)
          ? props.world_coordinates
          : null;

    if (!coords || coords.length < 2) {
      throw new Error(`Record #${i + 1} missing valid world_coordinates or GeoJSON coordinates.`);
    }

    const lat = Number(coords[0]);
    const lon = Number(coords[1]);
    const alt = validateFiniteNumber(coords[2] ?? 0, -500, 9000, 0);

    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      throw new Error(`Record #${i + 1} has out-of-range latitude.`);
    }
    if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
      throw new Error(`Record #${i + 1} has out-of-range longitude.`);
    }

    const bboxRaw = Array.isArray(props.bounding_box) ? props.bounding_box : [100, 100, 180, 180];
    const bbox = [0, 1, 2, 3].map((k) => validateFiniteNumber(bboxRaw[k], 0, 4096, 0));

    validated.push({
      id: sanitizeId(props.id || `IMP-${String(i + 1).padStart(3, '0')}`),
      object_class: objectClass,
      label: String(props.label || `Imported ${objectClass} #${i + 1}`).slice(0, 64),
      confidence: validateFiniteNumber(props.confidence ?? 0.85, 0, 1, 0.85),
      bounding_box: bbox,
      world_coordinates: [Number(lat.toFixed(6)), Number(lon.toFixed(6)), Number(alt.toFixed(2))],
      positional_error_estimate: validateFiniteNumber(props.positional_error_estimate ?? 4.2, 0.1, 100, 4.2),
      timestamp: typeof props.timestamp === 'string' ? props.timestamp.slice(0, 32) : new Date().toISOString(),
    });
  }

  return validated;
}

function sanitizeId(raw) {
  return String(raw).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'IMP-000';
}
