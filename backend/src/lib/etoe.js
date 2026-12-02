// Client for Kyra-EtoE, the measurement service on the Jetson (FastAPI, `uvicorn src.height.api.controller:app`,
// port 5055). It measures from one upright full-body photo:
//   - height:  A4-sheet calibrated pixel scale (src/height/config/height_calibration.json)
//   - skin:    Monk Skin Tone (MST) category 1-10, with ITA and a confidence
//   - fit:     HMR / SMPL body measurements, scaled to the measured height
// Its /analyze takes a multipart upload (field "image") and answers
//   { height_cm, height_source, height_reliable, skin_tone: { mst_category, confidence, ita_degrees },
//     fit: { input_height_cm, measurements: { name: cm, ... } } | null, warnings: [...] }
//
// The mirror uses these in place of the sidecar's height, and the MST category for skin depth, while the
// sidecar still provides the undertone, the cut-out for the try-on and the face. Kyra-EtoE is optional:
// when it is off or unreachable the visit carries on with the sidecar's readings.

export class EtoeError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = 'EtoeError';
    this.status = status;
  }
}

// MST 1-10 -> the backend's skin depth words (palette.js depthGroup: fair/light -> light, tan/deep -> deep).
export function depthFromMst(category) {
  const n = Number(category);
  if (!Number.isFinite(n) || n < 1 || n > 10) {
    return null;
  }
  if (n <= 2) return 'fair';
  if (n <= 4) return 'light';
  if (n <= 6) return 'medium';
  if (n <= 8) return 'tan';
  return 'deep';
}

const finite = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/**
 * Turns Kyra-EtoE's /analyze answer into the shape the mirror keeps in the visitor profile (profile.kyraEtoe).
 * Measurements may be plain numbers or { value, unit } objects; anything else is dropped.
 */
export function normalizeEtoe(raw) {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const skin = raw.skin_tone && typeof raw.skin_tone === 'object' ? raw.skin_tone : null;
  const mstCategory = skin ? finite(Number(skin.mst_category)) : null;
  const measurements = {};
  const source = raw.fit && typeof raw.fit === 'object' && raw.fit.measurements && typeof raw.fit.measurements === 'object'
    ? raw.fit.measurements
    : {};
  for (const [name, value] of Object.entries(source)) {
    const number = finite(typeof value === 'object' && value !== null ? Number(value.value) : Number(value));
    if (number !== null && number > 0) {
      measurements[name] = Math.round(number * 10) / 10;
    }
  }
  const heightCm = finite(Number(raw.height_cm));
  return {
    heightCm: heightCm && heightCm > 0 ? Math.round(heightCm * 10) / 10 : null,
    heightSource: typeof raw.height_source === 'string' ? raw.height_source : null,
    heightReliable: raw.height_reliable !== false,
    mst: mstCategory
      ? {
          category: mstCategory,
          confidence: finite(Number(skin.confidence)),
          itaDegrees: finite(Number(skin.ita_degrees)),
          depth: depthFromMst(mstCategory)
        }
      : null,
    fit: Object.keys(measurements).length
      ? { inputHeightCm: finite(Number(raw.fit.input_height_cm)), measurements }
      : null,
    warnings: Array.isArray(raw.warnings) ? raw.warnings.map(String).slice(0, 10) : []
  };
}

export function createEtoe({ url, enabled = true, timeoutMs = 60_000, fetchImpl = (...args) => globalThis.fetch(...args), log }) {
  const base = String(url || '').replace(/\/$/, '');
  const active = Boolean(enabled && base);

  async function call(pathname, init = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(`${base}${pathname}`, { ...init, signal: controller.signal });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new EtoeError(json?.detail || `Kyra-EtoE ${pathname} failed with ${response.status}`, response.status);
      }
      return json;
    } catch (error) {
      if (error instanceof EtoeError) {
        throw error;
      }
      const message = error?.name === 'AbortError' ? `Kyra-EtoE ${pathname} timed out after ${timeoutMs} ms` : `Kyra-EtoE unreachable: ${error.message}`;
      throw new EtoeError(message);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    enabled: active,
    url: base,

    async health() {
      if (!active) {
        return null;
      }
      return call('/health');
    },

    /** One photo (Buffer + mime type) -> normalizeEtoe(...) of Kyra-EtoE's /analyze. */
    async analyze(buffer, mimeType = 'image/jpeg') {
      if (!active) {
        return null;
      }
      const form = new FormData();
      const extension = mimeType === 'image/png' ? 'png' : 'jpg';
      form.append('image', new Blob([buffer], { type: mimeType }), `capture.${extension}`);
      const started = Date.now();
      const raw = await call('/analyze', { method: 'POST', body: form });
      log?.info({ ms: Date.now() - started, heightCm: raw?.height_cm ?? null, mst: raw?.skin_tone?.mst_category ?? null, fit: Boolean(raw?.fit) }, 'Kyra-EtoE measured the photo');
      return normalizeEtoe(raw);
    }
  };
}
