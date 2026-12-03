import { APPROACH_PHASE_RULES, INTERSECTION_COORDS, NEARBY_BUS_STOPS } from '../data/busStops.js';

const EARTH_RADIUS_M = 6371000;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export const BUS_STATUS = {
  CROSSING_GREEN: 'CROSSING_GREEN',
  QUEUE_RELEASE: 'QUEUE_RELEASE',
  STOP_DEPARTURE: 'STOP_DEPARTURE',
  APPROACHING_GREEN: 'APPROACHING_GREEN',
  STOPPED_RED: 'STOPPED_RED',
  IN_BUS_STOP: 'IN_BUS_STOP',
  EXITING: 'EXITING',
  UNMAPPED_CORRIDOR: 'UNMAPPED_CORRIDOR',
};

export function haversineMeters(lat1, lon1, lat2, lon2) {
  const p1 = lat1 * DEG_TO_RAD;
  const p2 = lat2 * DEG_TO_RAD;
  const dp = (lat2 - lat1) * DEG_TO_RAD;
  const dl = (lon2 - lon1) * DEG_TO_RAD;
  const a =
    Math.sin(dp / 2) * Math.sin(dp / 2) +
    Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function bearingDeg(lat1, lon1, lat2, lon2) {
  const p1 = lat1 * DEG_TO_RAD;
  const p2 = lat2 * DEG_TO_RAD;
  const dl = (lon2 - lon1) * DEG_TO_RAD;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return ((Math.atan2(y, x) * RAD_TO_DEG) + 360) % 360;
}

export function isAngleInRange(angleDeg, startDeg, endDeg) {
  const a = ((angleDeg % 360) + 360) % 360;
  const s = ((startDeg % 360) + 360) % 360;
  const e = ((endDeg % 360) + 360) % 360;
  if (s <= e) {
    return a >= s && a <= e;
  }
  return a >= s || a <= e;
}

export function circularDiffSec(a, b, T) {
  if (!T || T <= 0) return 0;
  let d = ((a - b) % T + T) % T;
  if (d > T / 2) d -= T;
  return d;
}

/**
 * Distanța minimă în metri de la un punct P la segmentul AB (proiecție locală plană).
 */
export function pointToSegmentDistanceMeters(pLat, pLon, aLat, aLon, bLat, bLon) {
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
    return Math.hypot(ax, ay);
  }
  const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.hypot(cx, cy);
}

/**
 * Calculează viteza (km/h) și direcția (grade) din istoricul recent de poziții GPS,
 * funcționând atât pentru autobuzele 'thoreb' (cu telemetrie) cât și pentru 'legacy' (doar lat/lon).
 */
export function computeKinematics(history) {
  if (!history || history.length === 0) {
    return { speedKmh: 0, headingDeg: null, stepMoveMeters: 0, dtSec: 0, isMoving: false, isStationary: false };
  }

  const curr = history[history.length - 1];
  const prev = history.length >= 2 ? history[history.length - 2] : null;

  let stepMoveMeters = 0;
  let dtSec = 0;
  let calcSpeedKmh = 0;
  let calcHeading = null;

  if (prev) {
    stepMoveMeters = haversineMeters(prev.lat, prev.lon, curr.lat, curr.lon);
    dtSec = Math.max(0.5, (curr.observedAtMs - prev.observedAtMs) / 1000);
    if (dtSec <= 20) {
      calcSpeedKmh = (stepMoveMeters / dtSec) * 3.6;
      if (stepMoveMeters >= 2.5) {
        calcHeading = bearingDeg(prev.lat, prev.lon, curr.lat, curr.lon);
      }
    }
  }

  // Pentru 'thoreb' avem viteză/direcție direct din GPS, dar le combinăm inteligent cu deplasarea reală
  const hasNativeSpeed = typeof curr.speed === 'number' && Number.isFinite(curr.speed) && curr.speed >= 0;
  const hasNativeDir = typeof curr.direction === 'number' && Number.isFinite(curr.direction);

  // Dacă GPS-ul a rămas înghețat între 2 poll-uri, nu folosim viteza veche dacă poziția nu s-a schimbat pe > 8s
  const speedKmh = hasNativeSpeed
    ? (prev && stepMoveMeters < 1.5 && dtSec >= 6 ? Math.min(curr.speed, calcSpeedKmh) : curr.speed)
    : calcSpeedKmh;

  const headingDeg = calcHeading !== null ? calcHeading : (hasNativeDir ? curr.direction : null);

  // Verificăm staționarea pe o fereastră de cel puțin 5.5 secunde (elimină jitter-ul GPS de 1-2m)
  let isStationary = false;
  if (history.length >= 2) {
    const windowFixes = history.filter((f) => curr.observedAtMs - f.observedAtMs <= 14000);
    if (windowFixes.length >= 2) {
      const oldest = windowFixes[0];
      const windowSpanSec = (curr.observedAtMs - oldest.observedAtMs) / 1000;
      let maxDisplacement = 0;
      for (let i = 0; i < windowFixes.length; i++) {
        const d = haversineMeters(windowFixes[i].lat, windowFixes[i].lon, curr.lat, curr.lon);
        if (d > maxDisplacement) maxDisplacement = d;
      }
      if (windowSpanSec >= 5.5 && maxDisplacement <= 4.5 && speedKmh < 3.8) {
        isStationary = true;
      }
    }
  }

  const isMoving = speedKmh >= 7.5 || (dtSec > 0 && dtSec <= 7 && stepMoveMeters >= 6.0);

  return {
    speedKmh: Math.round(speedKmh * 10) / 10,
    headingDeg,
    stepMoveMeters: Math.round(stepMoveMeters * 10) / 10,
    dtSec,
    isMoving,
    isStationary,
  };
}

function findMatchingPhaseRule(intId, approachAzimuth, headingDeg) {
  const rules = APPROACH_PHASE_RULES[intId] || [];
  for (const rule of rules) {
    if (isAngleInRange(approachAzimuth, rule.azimuthStart, rule.azimuthEnd)) {
      if (headingDeg === null || isAngleInRange(headingDeg, rule.headingStart, rule.headingEnd)) {
        return rule;
      }
    }
  }
  return null;
}

function findNearestStop(lat, lon, intId) {
  let nearest = null;
  let bestDist = Infinity;
  for (const stop of NEARBY_BUS_STOPS) {
    if (stop.intId !== intId) continue;
    const d = haversineMeters(lat, lon, stop.lat, stop.lon);
    if (d < bestDist) {
      bestDist = d;
      nearest = { ...stop, distMeters: d };
    }
  }
  return nearest;
}

function wasRecentlyStationary(history, currentObservedMs, minHoldSec = 5.0) {
  // Căutăm în istoric înainte de ultimul pas (fără ultimul fix) o perioadă staționară
  if (history.length < 3) return null;
  const prior = history.slice(0, -1);
  const recentPrior = prior.filter((f) => currentObservedMs - f.observedAtMs <= 24000);
  if (recentPrior.length < 2) return null;

  const anchor = recentPrior[recentPrior.length - 1];
  const oldest = recentPrior[0];
  const spanSec = (anchor.observedAtMs - oldest.observedAtMs) / 1000;
  if (spanSec < minHoldSec) return null;

  let maxDisp = 0;
  for (const f of recentPrior) {
    const d = haversineMeters(f.lat, f.lon, anchor.lat, anchor.lon);
    if (d > maxDisp) maxDisp = d;
  }
  if (maxDisp <= 4.8) {
    return anchor;
  }
  return null;
}

function wasRecentlyInStop(history, stop, currentObservedMs) {
  if (!stop || history.length < 2) return false;
  const prior = history.slice(0, -1);
  return prior.some(
    (f) =>
      currentObservedMs - f.observedAtMs <= 24000 &&
      haversineMeters(f.lat, f.lon, stop.lat, stop.lon) <= stop.dwellRadiusMeters
  );
}

/**
 * Analizează un autobuz (cu istoricul său GPS) raportat la o intersecție ('int1' sau 'int2').
 * Returnează null dacă autobuzul e mai departe de maxRadiusMeters (implicit 220m).
 */
export function analyzeBusForIntersection(history, intId, maxRadiusMeters = 220) {
  if (!history || history.length === 0) return null;
  const center = INTERSECTION_COORDS[intId];
  if (!center) return null;

  const curr = history[history.length - 1];
  const prev = history.length >= 2 ? history[history.length - 2] : null;

  const distMeters = haversineMeters(curr.lat, curr.lon, center.lat, center.lon);
  const prevDistMeters = prev ? haversineMeters(prev.lat, prev.lon, center.lat, center.lon) : distMeters;

  // Verificăm și distanța minimă a segmentului prev->curr față de centru (pentru autobuze rapide)
  const segMinDist =
    prev && curr.observedAtMs - prev.observedAtMs <= 12000
      ? pointToSegmentDistanceMeters(center.lat, center.lon, prev.lat, prev.lon, curr.lat, curr.lon)
      : distMeters;

  if (distMeters > maxRadiusMeters && segMinDist > maxRadiusMeters) {
    return null;
  }

  const kin = computeKinematics(history);
  const nearestStop = findNearestStop(curr.lat, curr.lon, intId);
  const inBusStop = nearestStop && nearestStop.distMeters <= nearestStop.dwellRadiusMeters;

  // Punctul de intrare (de unde vine autobuzul înainte să ajungă în centru)
  let entryPoint = prev || curr;
  for (let i = history.length - 1; i >= 0; i--) {
    const d = haversineMeters(history[i].lat, history[i].lon, center.lat, center.lon);
    if (d >= 26 && d <= 120) {
      entryPoint = history[i];
      if (d >= 35) break;
    }
  }

  const fallbackHeadingDeg =
    kin.headingDeg !== null
      ? kin.headingDeg
      : findPriorMovingHeading(history) ?? bearingDeg(curr.lat, curr.lon, center.lat, center.lon);

  const currAzimuth = bearingDeg(center.lat, center.lon, curr.lat, curr.lon);
  const entryAzimuth = bearingDeg(center.lat, center.lon, entryPoint.lat, entryPoint.lon);

  const isGettingCloser = prev ? distMeters < prevDistMeters - 2.5 : false;
  const isMovingAway = prev ? distMeters > prevDistMeters + 2.5 : false;

  // 1. CAZUL START DUPĂ ROȘU (QUEUE_RELEASE - cea mai mare precizie: prinde chiar secunda de start verde!):
  //    Autobuzul a stat pe loc 12m..78m în amonte (în afara unei stații) și acum accelerează spre intersecție!
  if (kin.isMoving && isGettingCloser) {
    const stoppedAnchor = wasRecentlyStationary(history, curr.observedAtMs, 5.0);
    if (stoppedAnchor) {
      const anchorDist = haversineMeters(stoppedAnchor.lat, stoppedAnchor.lon, center.lat, center.lon);
      const anchorNearestStop = findNearestStop(stoppedAnchor.lat, stoppedAnchor.lon, intId);
      const anchorInStop =
        anchorNearestStop && anchorNearestStop.distMeters <= anchorNearestStop.dwellRadiusMeters;
      if (!anchorInStop && anchorDist >= 12 && anchorDist <= 80 && distMeters < anchorDist - 3.5) {
        const anchorAzimuth = bearingDeg(center.lat, center.lon, stoppedAnchor.lat, stoppedAnchor.lon);
        const rule = findMatchingPhaseRule(intId, anchorAzimuth, kin.headingDeg);
        if (rule) {
          return buildBusAnalysis(curr, prev, intId, distMeters, { ...kin, displayHeadingDeg: fallbackHeadingDeg }, nearestStop, {
            status: BUS_STATUS.QUEUE_RELEASE,
            phaseIndex: rule.phaseIndex,
            armId: rule.armId,
            inferenceType: 'QUEUE_RELEASE',
            reasonRo: `A plecat de pe loc (${Math.round(anchorDist)}m → ${Math.round(distMeters)}m) • ${rule.label} → START VERDE`,
          });
        }
      }
    }
  }

  // 2. CAZUL 100% VERDE: Autobuzul trece chiar prin centrul intersecției!
  if ((segMinDist <= 22 || distMeters <= 22) && kin.isMoving) {
    const entryHeading =
      kin.headingDeg !== null
        ? kin.headingDeg
        : bearingDeg(entryPoint.lat, entryPoint.lon, curr.lat, curr.lon);
    const rule = findMatchingPhaseRule(intId, entryAzimuth, entryHeading);

    if (!rule) {
      return buildBusAnalysis(curr, prev, intId, distMeters, { ...kin, displayHeadingDeg: fallbackHeadingDeg }, nearestStop, {
        status: BUS_STATUS.UNMAPPED_CORRIDOR,
        phaseIndex: null,
        armId: null,
        inferenceType: null,
        reasonRo: 'Traversează pe coridor secundar (fără fază dedicată)',
      });
    }

    return buildBusAnalysis(curr, prev, intId, distMeters, { ...kin, displayHeadingDeg: fallbackHeadingDeg }, nearestStop, {
      status: BUS_STATUS.CROSSING_GREEN,
      phaseIndex: rule.phaseIndex,
      armId: rule.armId,
      inferenceType: 'CROSSING_GREEN',
      reasonRo: `Trece prin intersecție (${Math.round(segMinDist)}m) • ${rule.label} → 100% VERDE`,
    });
  }

  // 3. CAZUL STAȚIE AMONTE (ex. 569 Nicolae Iorga la 46.7m Est de INT1):
  //    Dacă autobuzul a fost în stația amonte și tocmai pleacă spre centrul intersecției (< 38m) -> VERDE!
  const upstreamStop = NEARBY_BUS_STOPS.find((s) => s.intId === intId && s.role === 'upstream');
  if (upstreamStop && kin.isMoving && isGettingCloser && distMeters >= 20 && distMeters <= 38) {
    const cameFromUpstreamStop = wasRecentlyInStop(history, upstreamStop, curr.observedAtMs);
    const rule = findMatchingPhaseRule(intId, currAzimuth, kin.headingDeg);
    if (cameFromUpstreamStop && rule && rule.phaseIndex === upstreamStop.phaseIndex) {
      return buildBusAnalysis(curr, prev, intId, distMeters, { ...kin, displayHeadingDeg: fallbackHeadingDeg }, nearestStop, {
        status: BUS_STATUS.STOP_DEPARTURE,
        phaseIndex: rule.phaseIndex,
        armId: rule.armId,
        inferenceType: 'STOP_DEPARTURE',
        reasonRo: `A plecat din stația ${upstreamStop.name} spre semafor → VERDE`,
      });
    }
  }

  // 4. CAZUL STAȚIE DE AUTOBUZ:
  //    - Dacă staționează în stație (sau aproape de ea) -> IGNORAT (nu e roșu!)
  //    - Dacă se apropie de stația amonte 569 dinspre Est (> 45m de intersecție) -> intră în stație, NU e dovadă de verde!
  if (inBusStop) {
    return buildBusAnalysis(curr, prev, intId, distMeters, { ...kin, displayHeadingDeg: fallbackHeadingDeg }, nearestStop, {
      status: BUS_STATUS.IN_BUS_STOP,
      phaseIndex: null,
      armId: null,
      inferenceType: null,
      reasonRo: `În stația ${nearestStop.name} (${Math.round(nearestStop.distMeters)}m) • ignorat`,
    });
  }

  if (
    upstreamStop &&
    distMeters > 42 &&
    distMeters <= 95 &&
    isGettingCloser &&
    isAngleInRange(currAzimuth, 25, 120) &&
    haversineMeters(curr.lat, curr.lon, upstreamStop.lat, upstreamStop.lon) <= 45
  ) {
    return buildBusAnalysis(curr, prev, intId, distMeters, { ...kin, displayHeadingDeg: fallbackHeadingDeg }, nearestStop, {
      status: BUS_STATUS.IN_BUS_STOP,
      phaseIndex: upstreamStop.phaseIndex,
      armId: 'east',
      inferenceType: null,
      reasonRo: `Se apropie de stația ${upstreamStop.name} (poate opri la roșu/stație)`,
    });
  }

  // 5. CAZUL IEȘIRE DIN INTERSECȚIE (după semafor):
  if (isMovingAway && distMeters > 22) {
    return buildBusAnalysis(curr, prev, intId, distMeters, { ...kin, displayHeadingDeg: fallbackHeadingDeg }, nearestStop, {
      status: BUS_STATUS.EXITING,
      phaseIndex: null,
      armId: null,
      inferenceType: null,
      reasonRo: `Ieșire din intersecție (${Math.round(distMeters)}m)`,
    });
  }

  // 6. CAZUL OPRIT LA ROȘU (STOPPED_RED):
  //    Staționar între 10m și 78m (în afara oricărei stații de autobuz!).
  if (distMeters >= 10 && distMeters <= 78 && kin.isStationary) {
    // Dacă avem direcția dinainte să oprească, o folosim pentru validare strictă
    const priorMovingHeading = findPriorMovingHeading(history);
    const rule = findMatchingPhaseRule(intId, currAzimuth, priorMovingHeading);
    if (rule) {
      return buildBusAnalysis(curr, prev, intId, distMeters, { ...kin, displayHeadingDeg: fallbackHeadingDeg }, nearestStop, {
        status: BUS_STATUS.STOPPED_RED,
        phaseIndex: rule.phaseIndex,
        armId: rule.armId,
        inferenceType: priorMovingHeading !== null ? 'STOPPED_RED' : 'STOPPED_RED_SOFT',
        reasonRo: `Oprit la ${Math.round(distMeters)}m de centru • ${rule.label} → ROȘU`,
      });
    }
  }

  // 7. CAZUL SE APROPIE RAPID DE INTERSECȚIE (22m..115m, fără stație):
  if (distMeters > 22 && distMeters <= 115 && kin.isMoving && isGettingCloser && kin.speedKmh >= 14) {
    const rule = findMatchingPhaseRule(intId, currAzimuth, kin.headingDeg);
    if (rule) {
      return buildBusAnalysis(curr, prev, intId, distMeters, { ...kin, displayHeadingDeg: fallbackHeadingDeg }, nearestStop, {
        status: BUS_STATUS.APPROACHING_GREEN,
        phaseIndex: rule.phaseIndex,
        armId: rule.armId,
        inferenceType: 'APPROACHING_GREEN',
        reasonRo: `Se apropie cu ${Math.round(kin.speedKmh)} km/h (${Math.round(distMeters)}m) • ${rule.label}`,
      });
    }
  }

  // Altfel, doar monitorizăm prezența în rază fără a trage concluzii greșite
  const fallbackRule = findMatchingPhaseRule(intId, currAzimuth, kin.headingDeg);
  return buildBusAnalysis(curr, prev, intId, distMeters, { ...kin, displayHeadingDeg: fallbackHeadingDeg }, nearestStop, {
    status: fallbackRule ? BUS_STATUS.APPROACHING_GREEN : BUS_STATUS.UNMAPPED_CORRIDOR,
    phaseIndex: fallbackRule ? fallbackRule.phaseIndex : null,
    armId: fallbackRule ? fallbackRule.armId : null,
    inferenceType: null,
    reasonRo: kin.isStationary
      ? `Staționar la ${Math.round(distMeters)}m`
      : `În zonă (${Math.round(distMeters)}m, ${Math.round(kin.speedKmh)} km/h)`,
  });
}

function findPriorMovingHeading(history) {
  for (let i = history.length - 1; i >= 1; i--) {
    const a = history[i - 1];
    const b = history[i];
    const d = haversineMeters(a.lat, a.lon, b.lat, b.lon);
    const dt = (b.observedAtMs - a.observedAtMs) / 1000;
    if (d >= 4.5 && dt > 0 && dt <= 15) {
      return bearingDeg(a.lat, a.lon, b.lat, b.lon);
    }
  }
  return null;
}

function buildBusAnalysis(curr, prev, intId, distMeters, kin, nearestStop, extra) {
  return {
    vehicleId: curr.vehicleId,
    route: curr.route,
    intId,
    lat: curr.lat,
    lon: curr.lon,
    prevLat: prev ? prev.lat : curr.lat,
    prevLon: prev ? prev.lon : curr.lon,
    prevObservedAtMs: prev ? prev.observedAtMs : curr.observedAtMs,
    distanceMeters: Math.round(distMeters),
    speedKmh: kin.speedKmh,
    headingDeg: kin.headingDeg,
    displayHeadingDeg: kin.displayHeadingDeg ?? kin.headingDeg,
    positionSource: curr.positionSource,
    observedAtMs: curr.observedAtMs,
    nearestStop: nearestStop
      ? { id: nearestStop.id, name: nearestStop.name, distMeters: Math.round(nearestStop.distMeters) }
      : null,
    ...extra,
  };
}

export const SVG_PROJECTIONS = {
  int1: {
    lat0: INTERSECTION_COORDS.int1.lat,
    lon0: INTERSECTION_COORDS.int1.lon,
    cx: 425,
    cy: 405,
    scale: 8.5,
    rotDeg: 46,
  },
  int2: {
    lat0: INTERSECTION_COORDS.int2.lat,
    lon0: INTERSECTION_COORDS.int2.lon,
    cx: 485,
    cy: 465,
    scale: 5.8,
    rotDeg: -35,
  },
};

/**
 * Proiectează coordonate geografice (lat, lon) în coordonatele SVG (0..1000) ale intersecției.
 */
export function projectGeoToSvg(lat, lon, intId) {
  const proj = SVG_PROJECTIONS[intId];
  if (!proj) return null;

  const xGeo = (lon - proj.lon0) * 111320 * Math.cos(proj.lat0 * DEG_TO_RAD);
  const yGeo = (lat - proj.lat0) * 111320;
  const rad = proj.rotDeg * DEG_TO_RAD;

  const rx = xGeo * Math.cos(rad) - -yGeo * Math.sin(rad);
  const ry = xGeo * Math.sin(rad) + -yGeo * Math.cos(rad);

  return {
    x: proj.cx + proj.scale * rx,
    y: proj.cy + proj.scale * ry,
  };
}

/**
 * Convertește direcția geografică (0° = Nord, 90° = Est) în unghi SVG (0° = Dreapta/+X).
 */
export function geoHeadingToSvgAngle(headingDeg, intId) {
  const proj = SVG_PROJECTIONS[intId];
  if (!proj || headingDeg === null || !Number.isFinite(headingDeg)) return 0;
  return headingDeg + proj.rotDeg - 90;
}

// ============================================================================
// ESTIMATOR BAYESIAN CIRCULAR PE CICLUL SEMAFORULUI [0 .. T-1]
// ============================================================================

export function computePhaseWindows(phaseDurations, yellowDuration) {
  let acc = 0;
  return phaseDurations.map((greenDur, idx) => {
    const start = acc;
    const greenEnd = start + greenDur;
    const phaseEnd = greenEnd + yellowDuration;
    acc = phaseEnd;
    return {
      phaseIndex: idx,
      start,
      greenEnd,
      phaseEnd,
      greenDur,
    };
  });
}

export function createCycleEstimator(intId, phaseDurations, yellowDuration) {
  const T = Math.max(
    1,
    Math.round(phaseDurations.reduce((acc, g) => acc + g + yellowDuration, 0))
  );
  return {
    intId,
    T,
    phaseDurations: [...phaseDurations],
    yellowDuration,
    windows: computePhaseWindows(phaseDurations, yellowDuration),
    scores: new Float64Array(T),
    lastUpdateMs: Date.now(),
    lastBusEventAt: {}, // key: `${vehicleId}_${type}` -> timestampMs
    eventCount: 0,
    lastEventSummary: null,
  };
}

function isInCircularInterval(c, start, end, T) {
  const s = ((start % T) + T) % T;
  const e = ((end % T) + T) % T;
  if (s <= e) return c >= s && c < e;
  return c >= s || c < e;
}

/**
 * Actualizează histograma de probabilitate a decalajului de fază pe baza unei observații de autobuz.
 * Returnează true dacă observația a fost acceptată (nu a fost filtrată de cooldown).
 */
export function recordBusObservation(estimator, analysis) {
  if (!estimator || !analysis || !analysis.inferenceType || analysis.phaseIndex === null) {
    return false;
  }

  const nowMs = analysis.observedAtMs || Date.now();
  const cooldownKey = `${analysis.vehicleId}_${analysis.inferenceType}_${analysis.phaseIndex}`;
  const cooldownMsMap = {
    QUEUE_RELEASE: 25000,
    STOP_DEPARTURE: 25000,
    CROSSING_GREEN: 4500,
    APPROACHING_GREEN: 7000,
    STOPPED_RED: 8000,
    STOPPED_RED_SOFT: 8000,
  };
  const minCooldown = cooldownMsMap[analysis.inferenceType] ?? 6000;
  const prevEventMs = estimator.lastBusEventAt[cooldownKey] || 0;
  if (nowMs - prevEventMs < minCooldown) {
    return false;
  }
  estimator.lastBusEventAt[cooldownKey] = nowMs;

  // 1. Degradare exponențială blândă (half-life = 10 minute)
  const dtSec = Math.max(0, (nowMs - estimator.lastUpdateMs) / 1000);
  if (dtSec > 0) {
    const decay = Math.pow(0.5, dtSec / 600);
    for (let i = 0; i < estimator.T; i++) {
      estimator.scores[i] *= decay;
    }
  }
  estimator.lastUpdateMs = nowMs;

  const T = estimator.T;
  const win = estimator.windows[analysis.phaseIndex];
  if (!win) return false;

  const obsSecModT = ((nowMs / 1000) % T + T) % T;
  const type = analysis.inferenceType;

  for (let o = 0; o < T; o++) {
    // Dacă offset-ul ciclului este o (anchorSec % T === o), atunci la obsSec suntem la secunda c:
    const c = ((obsSecModT - o) % T + T) % T;

    if (type === 'QUEUE_RELEASE') {
      // Semaforul tocmai s-a făcut verde (~2.5s în fază)
      const target = (win.start + Math.min(3, win.greenDur * 0.25)) % T;
      const d = circularDiffSec(c, target, T);
      const gauss = Math.exp(-0.5 * (d / 4.5) * (d / 4.5));
      const inWindow = isInCircularInterval(c, win.start - 2, win.greenEnd + 2, T);
      estimator.scores[o] += 4.2 * gauss + (inWindow ? 0.6 : -1.4);
    } else if (type === 'STOP_DEPARTURE') {
      const inGreen = isInCircularInterval(c, win.start, win.greenEnd, T);
      if (inGreen) {
        const mid = win.start + win.greenDur * 0.4;
        const d = Math.abs(circularDiffSec(c, mid, T));
        estimator.scores[o] += 2.0 - 0.3 * (d / Math.max(1, win.greenDur / 2));
      } else {
        estimator.scores[o] -= 1.4;
      }
    } else if (type === 'CROSSING_GREEN') {
      const inGreenOrEarlyYellow = isInCircularInterval(c, win.start, win.greenEnd + 2, T);
      if (inGreenOrEarlyYellow) {
        const mid = win.start + win.greenDur * 0.5;
        const d = Math.abs(circularDiffSec(c, mid, T));
        estimator.scores[o] += 2.6 - 0.35 * (d / Math.max(1, win.greenDur / 2));
      } else {
        estimator.scores[o] -= 2.4;
      }
    } else if (type === 'APPROACHING_GREEN') {
      const inGreenOrPre = isInCircularInterval(c, win.start - 3, win.greenEnd, T);
      estimator.scores[o] += inGreenOrPre ? 0.42 : -0.12;
    } else if (type === 'STOPPED_RED' || type === 'STOPPED_RED_SOFT') {
      const weight = type === 'STOPPED_RED' ? 0.9 : 0.45;
      const deepInGreen = isInCircularInterval(
        c,
        win.start + Math.min(4, win.greenDur * 0.2),
        win.greenEnd - 1,
        T
      );
      const inRed = !isInCircularInterval(c, win.start, win.greenEnd + 2, T);
      if (deepInGreen) {
        estimator.scores[o] -= weight;
      } else if (inRed) {
        estimator.scores[o] += weight * 0.45;
      }
    }
  }

  estimator.eventCount += 1;
  estimator.lastEventSummary = {
    vehicleId: analysis.vehicleId,
    route: analysis.route,
    phaseIndex: analysis.phaseIndex,
    type,
    reasonRo: analysis.reasonRo,
    observedAtMs: nowMs,
  };

  return true;
}

/**
 * Calculează cel mai probabil decalaj de ciclu (și încrederea 0..100%) din histogramă.
 */
export function getBestOffsetEstimate(estimator, nowMs, currentAnchorMs = null) {
  if (!estimator || estimator.T <= 0) {
    return { confidence: 0, bestOffsetSec: 0, bestAnchorMs: nowMs, eventCount: 0, deltaFromCurrentSec: 0 };
  }

  const T = estimator.T;
  const scores = estimator.scores;

  let maxScore = -Infinity;
  let sum = 0;
  for (let i = 0; i < T; i++) {
    const v = scores[i];
    if (v > maxScore) maxScore = v;
    sum += v;
  }
  const meanScore = sum / T;
  const contrast = maxScore - meanScore;

  if (estimator.eventCount === 0 || contrast <= 0.15) {
    return {
      confidence: 0,
      bestOffsetSec: 0,
      bestAnchorMs: currentAnchorMs ?? nowMs,
      eventCount: estimator.eventCount,
      deltaFromCurrentSec: 0,
    };
  }

  // Colectăm toate offset-urile din platoul de vârf (în limita a 0.15 sub maxScore)
  const topOffsets = [];
  for (let i = 0; i < T; i++) {
    if (maxScore - scores[i] <= 0.15) {
      topOffsets.push(i);
    }
  }

  // Dacă ancora curentă este deja pe platoul de vârf, o păstrăm ca să nu introducem salturi inutile
  let bestOffsetSec = topOffsets[0];
  if (currentAnchorMs !== null && Number.isFinite(currentAnchorMs)) {
    const currentOffset = ((Math.round(currentAnchorMs / 1000) % T) + T) % T;
    if (maxScore - scores[currentOffset] <= 0.2) {
      bestOffsetSec = currentOffset;
    } else {
      bestOffsetSec = circularMeanOffsets(topOffsets, T);
    }
  } else {
    bestOffsetSec = circularMeanOffsets(topOffsets, T);
  }

  const confidence = Math.min(99, Math.max(0, Math.round(100 * (1 - Math.exp(-contrast / 3.2)))));

  // Convertim bestOffsetSec în timestamp ms ancorat în apropierea lui nowMs
  const nowSec = nowMs / 1000;
  const curCyclePos = ((nowSec - bestOffsetSec) % T + T) % T;
  const bestAnchorMs = nowMs - curCyclePos * 1000;

  let deltaFromCurrentSec = 0;
  if (currentAnchorMs !== null && Number.isFinite(currentAnchorMs)) {
    const curOffset = ((currentAnchorMs / 1000) % T + T) % T;
    // Dacă ancora crește cu +d, timpul ciclului scade cu -d; afișăm diferența de fază (newCycle - oldCycle)
    deltaFromCurrentSec = Math.round(circularDiffSec(curOffset, bestOffsetSec, T));
  }

  return {
    confidence,
    bestOffsetSec: Math.round(bestOffsetSec),
    bestAnchorMs,
    eventCount: estimator.eventCount,
    deltaFromCurrentSec,
    lastEventSummary: estimator.lastEventSummary,
  };
}

function circularMeanOffsets(offsets, T) {
  if (!offsets || offsets.length === 0) return 0;
  let sinSum = 0;
  let cosSum = 0;
  for (const o of offsets) {
    const rad = (o / T) * Math.PI * 2;
    sinSum += Math.sin(rad);
    cosSum += Math.cos(rad);
  }
  const angle = Math.atan2(sinSum, cosSum);
  const frac = ((angle / (Math.PI * 2)) + 1) % 1;
  return Math.round(frac * T) % T;
}
