// Utilitare geometrice și statistice circulare pentru calibratorul de semafoare

const EARTH_RADIUS_M = 6371000;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

function haversineMeters(lat1, lon1, lat2, lon2) {
  const p1 = lat1 * DEG_TO_RAD;
  const p2 = lat2 * DEG_TO_RAD;
  const dp = (lat2 - lat1) * DEG_TO_RAD;
  const dl = (lon2 - lon1) * DEG_TO_RAD;
  const a =
    Math.sin(dp / 2) * Math.sin(dp / 2) +
    Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function bearingDeg(lat1, lon1, lat2, lon2) {
  const p1 = lat1 * DEG_TO_RAD;
  const p2 = lat2 * DEG_TO_RAD;
  const dl = (lon2 - lon1) * DEG_TO_RAD;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return ((Math.atan2(y, x) * RAD_TO_DEG) + 360) % 360;
}

function angularDiffDeg(a, b) {
  let d = (((a - b) % 360) + 360) % 360;
  if (d > 180) d -= 360;
  return d;
}

function circularDiffSec(a, b, T) {
  if (!T || T <= 0) return 0;
  let d = (((a - b) % T) + T) % T;
  if (d > T / 2) d -= T;
  return d;
}

/**
 * Returnează distanța minimă de la punctul P la segmentul AB și parametrul t în [0, 1]
 * unde se atinge cel mai apropiat punct (pentru interpolare temporală la trecere).
 */
function pointToSegmentMetrics(pLat, pLon, aLat, aLon, bLat, bLon) {
  const latScale = 111320;
  const lonScale = 111320 * Math.cos(pLat * DEG_TO_RAD);

  const ax = (aLon - pLon) * lonScale;
  const ay = (aLat - pLat) * latScale;
  const bx = (bLon - pLon) * lonScale;
  const by = (bLat - pLat) * latScale;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) {
    return { distMeters: Math.hypot(ax, ay), t: 0 };
  }
  const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return { distMeters: Math.hypot(cx, cy), t };
}

function headingToCompassRo(headingDeg) {
  if (headingDeg === null || !Number.isFinite(headingDeg)) return 'Necunoscută';
  const norm = ((headingDeg % 360) + 360) % 360;
  // headingDeg = direcția ÎNCOTRO merge autobuzul; „dinspre X spre Y” e cel mai intuitiv
  const dirs = [
    { from: 'Sud', to: 'Nord', short: 'S → N' },
    { from: 'SV', to: 'NE', short: 'SV → NE' },
    { from: 'Vest', to: 'Est', short: 'V → E' },
    { from: 'NV', to: 'SE', short: 'NV → SE' },
    { from: 'Nord', to: 'Sud', short: 'N → S' },
    { from: 'NE', to: 'SV', short: 'NE → SV' },
    { from: 'Est', to: 'Vest', short: 'E → V' },
    { from: 'SE', to: 'NV', short: 'SE → NV' },
  ];
  const idx = Math.round(norm / 45) % 8;
  return `${dirs[idx].short} (${Math.round(norm)}°)`;
}

function circularMeanDeg(angles) {
  if (!angles || angles.length === 0) return 0;
  let s = 0;
  let c = 0;
  for (const deg of angles) {
    const rad = deg * DEG_TO_RAD;
    s += Math.sin(rad);
    c += Math.cos(rad);
  }
  return ((Math.atan2(s, c) * RAD_TO_DEG) + 360) % 360;
}

module.exports = {
  haversineMeters,
  bearingDeg,
  angularDiffDeg,
  circularDiffSec,
  pointToSegmentMetrics,
  headingToCompassRo,
  circularMeanDeg,
};
