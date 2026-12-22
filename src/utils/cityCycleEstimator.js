// Estimator live pe telefon pentru toate celelalte semafoare din Târgu Mureș
// (fără desen custom — detecție din autobuze GPS + estimare ciclu T și faze Verde/Roșu).

import {
  haversineMeters,
  bearingDeg,
  pointToSegmentDistanceMeters,
} from './busTrafficInference.js';

const MIN_CANDIDATE_T = 40;
const MAX_CANDIDATE_T = 180;
const BUS_STOP_EXCLUSION_RADIUS_M = 24;
const SIGNAL_MONITOR_RADIUS_M = 110;
const CROSSING_RADIUS_M = 20;
const STOP_MIN_DIST_M = 9;
const STOP_MAX_DIST_M = 74;

export function angularDiffDeg(a, b) {
  let d = (((a - b) % 360) + 360) % 360;
  if (d > 180) d -= 360;
  return d;
}

export function circularMeanDeg(angles) {
  if (!angles || angles.length === 0) return null;
  let sx = 0;
  let sy = 0;
  for (const a of angles) {
    const r = (a * Math.PI) / 180;
    sx += Math.cos(r);
    sy += Math.sin(r);
  }
  return ((Math.atan2(sy, sx) * 180) / Math.PI + 360) % 360;
}

export function headingToCompassRo(deg) {
  const d = ((deg % 360) + 360) % 360;
  if (d >= 337.5 || d < 22.5) return `S → N (${Math.round(d)}°)`;
  if (d < 67.5) return `SV → NE (${Math.round(d)}°)`;
  if (d < 112.5) return `V → E (${Math.round(d)}°)`;
  if (d < 157.5) return `NV → SE (${Math.round(d)}°)`;
  if (d < 202.5) return `N → S (${Math.round(d)}°)`;
  if (d < 247.5) return `NE → SV (${Math.round(d)}°)`;
  if (d < 292.5) return `E → V (${Math.round(d)}°)`;
  return `SE → NV (${Math.round(d)}°)`;
}

export function computeLiveApproachState(T, greenStartSec, greenDurationSec, nowMs) {
  if (!T || T <= 0 || greenStartSec === null || greenDurationSec === null) {
    return { state: 'UNKNOWN', remainingSec: null, cyclePosSec: null };
  }
  const cyclePosSec = (((nowMs / 1000) % T) + T) % T;
  const elapsedFromGreen = (((cyclePosSec - greenStartSec) % T) + T) % T;
  const yellowSec = Math.min(4, Math.max(2, Math.round(greenDurationSec * 0.12)));

  if (elapsedFromGreen < Math.max(1, greenDurationSec - yellowSec)) {
    return {
      state: 'GREEN',
      remainingSec: Math.ceil(greenDurationSec - yellowSec - elapsedFromGreen),
      cyclePosSec: Math.floor(cyclePosSec),
    };
  }
  if (elapsedFromGreen < greenDurationSec) {
    return {
      state: 'YELLOW',
      remainingSec: Math.ceil(greenDurationSec - elapsedFromGreen),
      cyclePosSec: Math.floor(cyclePosSec),
    };
  }
  return {
    state: 'RED',
    remainingSec: Math.ceil(T - elapsedFromGreen),
    cyclePosSec: Math.floor(cyclePosSec),
  };
}

function clusterApproaches(events) {
  const clusters = [];
  for (const ev of events) {
    if (typeof ev.headingDeg !== 'number' || !Number.isFinite(ev.headingDeg)) continue;
    let bestCluster = null;
    let bestDiff = 34;
    for (const c of clusters) {
      const diff = Math.abs(angularDiffDeg(ev.headingDeg, c.headingDeg));
      if (diff <= bestDiff) {
        bestDiff = diff;
        bestCluster = c;
      }
    }
    if (bestCluster) {
      bestCluster.headings.push(ev.headingDeg);
      bestCluster.events.push(ev);
      bestCluster.headingDeg = circularMeanDeg(bestCluster.headings);
    } else {
      clusters.push({
        headings: [ev.headingDeg],
        headingDeg: ((ev.headingDeg % 360) + 360) % 360,
        events: [ev],
      });
    }
  }

  clusters.sort((a, b) => b.events.length - a.events.length);
  return clusters.map((c, idx) => {
    const heading = Math.round(c.headingDeg) % 360;
    let queueRelease = 0;
    let crossingGreen = 0;
    let stoppedRed = 0;
    const waits = [];
    const routesSet = new Set();

    for (const ev of c.events) {
      if (ev.route) routesSet.add(String(ev.route));
      if (ev.type === 'QUEUE_RELEASE') {
        queueRelease++;
        if (typeof ev.waitDurationSec === 'number' && ev.waitDurationSec >= 5 && ev.waitDurationSec <= 180) {
          waits.push(ev.waitDurationSec);
        }
      } else if (ev.type === 'CROSSING_GREEN') {
        crossingGreen++;
      } else if (ev.type === 'STOPPED_RED') {
        stoppedRed++;
        if (typeof ev.waitSoFarSec === 'number' && ev.waitSoFarSec >= 5 && ev.waitSoFarSec <= 180) {
          waits.push(ev.waitSoFarSec);
        }
      }
    }

    waits.sort((a, b) => a - b);
    const p85WaitSec = waits.length > 0 ? waits[Math.min(waits.length - 1, Math.floor(waits.length * 0.85))] : null;
    const maxWaitSec = waits.length > 0 ? waits[waits.length - 1] : null;

    return {
      id: `dir_${idx + 1}`,
      label: headingToCompassRo(heading),
      headingDeg: heading,
      routes: Array.from(routesSet).sort((a, b) => a.localeCompare(b, 'ro', { numeric: true })),
      counts: { total: c.events.length, queueRelease, crossingGreen, stoppedRed },
      p85WaitSec: p85WaitSec !== null ? Math.round(p85WaitSec) : null,
      maxWaitSec: maxWaitSec !== null ? Math.round(maxWaitSec) : null,
      events: c.events,
    };
  });
}

function buildGaussianKernel(sigma, half) {
  const kernel = [];
  let sum = 0;
  for (let k = -half; k <= half; k++) {
    const v = Math.exp(-0.5 * (k / sigma) * (k / sigma));
    kernel.push(v);
    sum += v;
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] /= sum;
  return kernel;
}

function findBestGreenWindow(events, T, nowMs, halfLifeSec, gStep = 2, p85WaitSec = null) {
  const gSigma = gStep === 1 ? 1.15 : 2.0;
  const gHalf = Math.max(2, Math.round(gSigma * 3));
  const gKernel = buildGaussianKernel(gSigma, gHalf);
  const oHalf = 6;
  const oKernel = buildGaussianKernel(2.2, oHalf);

  const greenHist = new Float64Array(T);
  const redHist = new Float64Array(T);
  const onsetHist = new Float64Array(T);

  let totalGreen = 0;
  let totalRed = 0;
  let totalOnset = 0;

  for (const ev of events) {
    const ageSec = Math.max(0, (nowMs - ev.tsMs) / 1000);
    const recency = halfLifeSec > 0 ? Math.pow(0.5, ageSec / halfLifeSec) : 1.0;
    const modPos = (((ev.tsMs / 1000) % T) + T) % T;
    const centerBin = Math.round(modPos) % T;

    if (ev.type === 'QUEUE_RELEASE') {
      const wG = 1.4 * recency;
      const wO = 1.0 * recency;
      for (let k = -gHalf; k <= gHalf; k++) greenHist[(centerBin + k + T) % T] += wG * gKernel[k + gHalf];
      for (let k = -oHalf; k <= oHalf; k++) onsetHist[(centerBin + k + T) % T] += wO * oKernel[k + oHalf];
      totalGreen += wG;
      totalOnset += wO;
    } else if (ev.type === 'CROSSING_GREEN') {
      const wG = 1.0 * recency;
      for (let k = -gHalf; k <= gHalf; k++) greenHist[(centerBin + k + T) % T] += wG * gKernel[k + gHalf];
      totalGreen += wG;
    } else if (ev.type === 'STOPPED_RED') {
      const wR = 1.0 * recency;
      for (let k = -gHalf; k <= gHalf; k++) redHist[(centerBin + k + T) % T] += wR * gKernel[k + gHalf];
      totalRed += wR;
    }
  }

  if (totalGreen < 0.05 && totalRed < 0.05) {
    return {
      score: 0,
      separation: 0,
      greenStartSec: 0,
      greenDurationSec: Math.round(T * 0.3),
      redDurationSec: T - Math.round(T * 0.3),
    };
  }

  const greenPref = new Float64Array(2 * T + 1);
  const redPref = new Float64Array(2 * T + 1);
  const onsetPref = new Float64Array(2 * T + 1);
  for (let i = 0; i < 2 * T; i++) {
    const idx = i % T;
    greenPref[i + 1] = greenPref[i] + greenHist[idx];
    redPref[i + 1] = redPref[i] + redHist[idx];
    onsetPref[i + 1] = onsetPref[i] + onsetHist[idx];
  }

  const minG = Math.max(8, Math.round(T * 0.1));
  const maxG = Math.min(T - 10, Math.round(T * 0.78));
  const onsetWin = Math.min(8, Math.max(4, Math.round(T * 0.08)));

  let bestScore = -Infinity;
  let bestSeparation = 0;
  let bestStart = 0;
  let bestG = Math.max(minG, Math.round(T * 0.3));

  for (let G = minG; G <= maxG; G += gStep) {
    const baseG = G / T;
    for (let s = 0; s < T; s++) {
      const greenIn = greenPref[s + G] - greenPref[s];
      const redIn = redPref[s + G] - redPref[s];
      const greenFrac = totalGreen > 0 ? greenIn / totalGreen : baseG;
      const redOutFrac = totalRed > 0 ? 1 - redIn / totalRed : 1 - baseG;

      let sep;
      if (totalGreen > 0 && totalRed > 0) sep = greenFrac + redOutFrac - 1;
      else if (totalGreen > 0) sep = 0.65 * (greenFrac - baseG);
      else sep = 0.65 * (redOutFrac - (1 - baseG));

      let onsetBonus = 0;
      if (totalOnset > 0) {
        const oStart = (s - 2 + T) % T;
        onsetBonus = 0.38 * ((onsetPref[oStart + onsetWin] - onsetPref[oStart]) / totalOnset - onsetWin / T);
      }

      let waitPenalty = 0;
      if (p85WaitSec !== null) {
        const impliedRed = T - G;
        if (impliedRed < p85WaitSec - 4) waitPenalty = 0.015 * (p85WaitSec - 4 - impliedRed);
      }

      const score = sep + onsetBonus - waitPenalty - (gStep === 1 ? 0.04 * (G / T) : 0);
      if (score > bestScore) {
        bestScore = score;
        bestSeparation = sep;
        bestStart = s;
        bestG = G;
      }
    }
  }

  return {
    score: Math.max(0, bestScore),
    separation: Math.max(0, bestSeparation),
    greenStartSec: bestStart,
    greenDurationSec: bestG,
    redDurationSec: Math.max(0, T - bestG),
  };
}

function pairwiseOnsetConsistency(approaches, T) {
  let num = 0;
  let den = 0;
  for (const app of approaches) {
    const onsets = app.events
      .filter((e) => e.type === 'QUEUE_RELEASE')
      .map((e) => e.tsMs / 1000)
      .sort((a, b) => a - b);
    if (onsets.length < 2) continue;
    const recent = onsets.slice(-20);
    for (let i = 0; i < recent.length; i++) {
      for (let j = i + 1; j < recent.length; j++) {
        const dt = recent[j] - recent[i];
        if (dt < 25 || dt > 5400) continue;
        const w = Math.exp(-dt / 2400);
        num += w * Math.cos((2 * Math.PI * dt) / T);
        den += w;
      }
    }
  }
  return den < 0.2 ? 0 : Math.max(0, num / den);
}

export function estimateCitySignalTimings(signal, allEvents = [], nowMs = Date.now(), windowHours = 6) {
  const filteredEvents =
    windowHours > 0
      ? allEvents.filter((e) => nowMs - e.tsMs <= windowHours * 3600 * 1000)
      : allEvents;

  const approaches = clusterApproaches(filteredEvents);
  const totalEvents = filteredEvents.length;

  let queueRelease = 0;
  let crossingGreen = 0;
  let stoppedRed = 0;
  for (const ev of filteredEvents) {
    if (ev.type === 'QUEUE_RELEASE') queueRelease++;
    else if (ev.type === 'CROSSING_GREEN') crossingGreen++;
    else if (ev.type === 'STOPPED_RED') stoppedRed++;
  }

  const activeApproaches = approaches.filter((a) => a.counts.total >= 3);
  if (totalEvents < 6 || activeApproaches.length === 0) {
    return {
      signalId: signal.id,
      status: totalEvents === 0 ? 'idle' : 'collecting',
      bestT: null,
      confidence: 0,
      totalEvents,
      counts: { queueRelease, crossingGreen, stoppedRed },
      approaches: approaches.map((a) => ({
        id: a.id,
        label: a.label,
        headingDeg: a.headingDeg,
        routes: a.routes,
        counts: a.counts,
        maxWaitSec: a.maxWaitSec,
        greenStartSec: null,
        greenDurationSec: null,
        redDurationSec: null,
        live: { state: 'UNKNOWN', remainingSec: null, cyclePosSec: null },
      })),
      computedAtMs: nowMs,
    };
  }

  const halfLifeSec = Math.min(windowHours * 0.75, 4) * 3600;
  const maxObservedP85Wait = activeApproaches.reduce(
    (m, a) => (a.p85WaitSec !== null && a.p85WaitSec > m ? a.p85WaitSec : m),
    0
  );

  // Pas de 2s pe mobil pentru rapiditate (~70 candidați), apoi rafinare ±2s la pas de 1s
  let coarseBest = { T: 90, score: -1 };
  const coarseScores = [];
  for (let T = MIN_CANDIDATE_T; T <= MAX_CANDIDATE_T; T += 2) {
    let weightedSum = 0;
    let weightTotal = 0;
    for (const app of activeApproaches) {
      const hasBoth = (app.counts.queueRelease + app.counts.crossingGreen) > 0 && app.counts.stoppedRed > 0;
      const appWeight = Math.sqrt(Math.min(app.counts.total, 60)) * (hasBoth ? 1.35 : 0.75);
      const res = findBestGreenWindow(app.events, T, nowMs, halfLifeSec, 2, app.p85WaitSec);
      weightedSum += res.score * appWeight;
      weightTotal += appWeight;
    }
    let score = weightTotal > 0 ? weightedSum / weightTotal : 0;
    score += 0.18 * pairwiseOnsetConsistency(activeApproaches, T);
    if (maxObservedP85Wait > 0 && T < maxObservedP85Wait + 10) {
      score -= 0.025 * (maxObservedP85Wait + 10 - T);
    }
    score = Math.max(0, score);
    coarseScores.push(score);
    if (score > coarseBest.score) coarseBest = { T, score };
  }

  let bestPeak = coarseBest;
  for (let T = Math.max(MIN_CANDIDATE_T, coarseBest.T - 1); T <= Math.min(MAX_CANDIDATE_T, coarseBest.T + 1); T++) {
    let weightedSum = 0;
    let weightTotal = 0;
    for (const app of activeApproaches) {
      const hasBoth = (app.counts.queueRelease + app.counts.crossingGreen) > 0 && app.counts.stoppedRed > 0;
      const appWeight = Math.sqrt(Math.min(app.counts.total, 60)) * (hasBoth ? 1.35 : 0.75);
      const res = findBestGreenWindow(app.events, T, nowMs, halfLifeSec, 2, app.p85WaitSec);
      weightedSum += res.score * appWeight;
      weightTotal += appWeight;
    }
    let score = weightTotal > 0 ? weightedSum / weightTotal : 0;
    score += 0.18 * pairwiseOnsetConsistency(activeApproaches, T);
    if (maxObservedP85Wait > 0 && T < maxObservedP85Wait + 10) {
      score -= 0.025 * (maxObservedP85Wait + 10 - T);
    }
    score = Math.max(0, score);
    if (score > bestPeak.score) bestPeak = { T, score };
  }

  const bestT = bestPeak.T;
  const sortedScores = [...coarseScores].sort((a, b) => a - b);
  const medianScore = sortedScores[Math.floor(sortedScores.length / 2)] || 0;
  const meanScore = sortedScores.reduce((a, b) => a + b, 0) / Math.max(1, sortedScores.length);
  const variance =
    sortedScores.reduce((acc, v) => acc + (v - meanScore) * (v - meanScore), 0) /
    Math.max(1, sortedScores.length);
  const zPeak = (bestPeak.score - medianScore) / Math.max(0.035, Math.sqrt(variance));

  const refinedApproaches = approaches.map((app) => {
    const win = findBestGreenWindow(app.events, bestT, nowMs, halfLifeSec, 1, app.p85WaitSec);
    const live =
      app.counts.total >= 3
        ? computeLiveApproachState(bestT, win.greenStartSec, win.greenDurationSec, nowMs)
        : { state: 'UNKNOWN', remainingSec: null, cyclePosSec: null };

    return {
      id: app.id,
      label: app.label,
      headingDeg: app.headingDeg,
      routes: app.routes,
      counts: app.counts,
      maxWaitSec: app.maxWaitSec,
      greenStartSec: app.counts.total >= 3 ? win.greenStartSec : null,
      greenDurationSec: app.counts.total >= 3 ? win.greenDurationSec : null,
      redDurationSec: app.counts.total >= 3 ? win.redDurationSec : null,
      live,
    };
  });

  const hasBalancedEvidence = stoppedRed >= 3 && queueRelease + crossingGreen >= 4;
  const effectiveSamples = queueRelease * 2.2 + crossingGreen * 1.0 + stoppedRed * 1.1;
  const sampleFactor = 1 - Math.exp(-effectiveSamples / 26);
  const peakFactor = Math.min(1, Math.max(0, (zPeak - 1.2) / 3.2));
  const sepFactor = Math.min(1, Math.max(0, bestPeak.score / 0.72));
  const confidence = Math.min(
    99,
    Math.max(
      0,
      Math.round(100 * sampleFactor * (0.52 * peakFactor + 0.48 * sepFactor) * (hasBalancedEvidence ? 1.0 : 0.62))
    )
  );

  let status = 'collecting';
  if (confidence >= 65 && totalEvents >= 18) status = 'calibrated';
  else if (confidence >= 30 && totalEvents >= 8) status = 'preliminary';

  return {
    signalId: signal.id,
    status,
    bestT,
    confidence,
    totalEvents,
    counts: { queueRelease, crossingGreen, stoppedRed },
    approaches: refinedApproaches,
    computedAtMs: nowMs,
  };
}

function findNearestStop(lat, lon, stops) {
  let best = null;
  let bestDist = BUS_STOP_EXCLUSION_RADIUS_M + 1;
  for (let i = 0; i < stops.length; i++) {
    const s = stops[i];
    if (Math.abs(s.lat - lat) > 0.00035 || Math.abs(s.lon - lon) > 0.0005) continue;
    const d = haversineMeters(lat, lon, s.lat, s.lon);
    if (d < bestDist) {
      bestDist = d;
      best = s;
    }
  }
  return best;
}

function findPriorHeading(history) {
  for (let i = history.length - 1; i >= 1; i--) {
    const a = history[i - 1];
    const b = history[i];
    const d = haversineMeters(a.lat, a.lon, b.lat, b.lon);
    const dt = (b.observedAtMs - a.observedAtMs) / 1000;
    if (d >= 4.5 && dt > 0 && dt <= 18) {
      return bearingDeg(a.lat, a.lon, b.lat, b.lon);
    }
  }
  return null;
}

function checkCooldown(cooldownMap, key, nowMs, minMs) {
  const prev = cooldownMap.get(key) || 0;
  if (nowMs - prev < minMs) return false;
  cooldownMap.set(key, nowMs);
  return true;
}

/**
 * Detectează evenimente (QUEUE_RELEASE, CROSSING_GREEN, STOPPED_RED) pentru un autobuz
 * față de toate celelalte semafoare din oraș.
 */
export function detectCityBusEventsForBus({
  vid,
  history,
  kin,
  signals,
  stops,
  stopEpisodeMap,
  cooldownMap,
}) {
  if (!history || history.length === 0) return [];
  const curr = history[history.length - 1];
  const prev = history.length >= 2 ? history[history.length - 2] : null;
  const nowMs = curr.observedAtMs;

  const inBusStop = Boolean(findNearestStop(curr.lat, curr.lon, stops));
  let stopEp = stopEpisodeMap.get(vid) || null;

  if (kin.isStationary && !inBusStop) {
    if (!stopEp) {
      stopEp = {
        sinceMs: Math.max(nowMs - 6000, history[Math.max(0, history.length - 3)].observedAtMs),
        anchorLat: curr.lat,
        anchorLon: curr.lon,
        priorHeadingDeg: findPriorHeading(history) ?? kin.headingDeg,
      };
      stopEpisodeMap.set(vid, stopEp);
    } else if (haversineMeters(stopEp.anchorLat, stopEp.anchorLon, curr.lat, curr.lon) > 8) {
      stopEp = {
        sinceMs: nowMs,
        anchorLat: curr.lat,
        anchorLon: curr.lon,
        priorHeadingDeg: findPriorHeading(history) ?? kin.headingDeg,
      };
      stopEpisodeMap.set(vid, stopEp);
    }
  } else if (inBusStop) {
    stopEpisodeMap.delete(vid);
    stopEp = null;
  }

  const releasedFromStop =
    stopEp &&
    kin.isMoving &&
    haversineMeters(stopEp.anchorLat, stopEp.anchorLon, curr.lat, curr.lon) >= 4.0;
  if (releasedFromStop) {
    stopEpisodeMap.delete(vid);
  }

  const emitted = [];
  for (let i = 0; i < signals.length; i++) {
    const sig = signals[i];
    if (Math.abs(sig.lat - curr.lat) > 0.0013 || Math.abs(sig.lon - curr.lon) > 0.0019) {
      continue;
    }

    const distMeters = haversineMeters(curr.lat, curr.lon, sig.lat, sig.lon);
    const prevDist = prev ? haversineMeters(prev.lat, prev.lon, sig.lat, sig.lon) : distMeters;
    const segDist =
      prev && curr.observedAtMs - prev.observedAtMs <= 14000
        ? pointToSegmentDistanceMeters(sig.lat, sig.lon, prev.lat, prev.lon, curr.lat, curr.lon)
        : distMeters;

    if (distMeters > SIGNAL_MONITOR_RADIUS_M && segDist > SIGNAL_MONITOR_RADIUS_M) continue;

    const isGettingCloser = prev ? distMeters < prevDist - 2.0 : false;

    if (releasedFromStop && isGettingCloser) {
      const anchorDist = haversineMeters(stopEp.anchorLat, stopEp.anchorLon, sig.lat, sig.lon);
      const waitDurationSec = Math.max(5, Math.round((nowMs - stopEp.sinceMs) / 1000));
      const bearingToSig = bearingDeg(stopEp.anchorLat, stopEp.anchorLon, sig.lat, sig.lon);
      const moveHeading = kin.headingDeg ?? stopEp.priorHeadingDeg;

      if (
        anchorDist >= STOP_MIN_DIST_M &&
        anchorDist <= STOP_MAX_DIST_M &&
        distMeters < anchorDist - 3.0 &&
        moveHeading !== null &&
        Math.abs(angularDiffDeg(moveHeading, bearingToSig)) <= 48 &&
        waitDurationSec <= 220
      ) {
        if (checkCooldown(cooldownMap, `QR_${sig.id}_${vid}`, nowMs, 26000)) {
          const queueLagSec = Math.min(4.5, Math.max(1.0, (anchorDist - 14) / 12 + 1.2));
          emitted.push({
            signalId: sig.id,
            type: 'QUEUE_RELEASE',
            tsMs: Math.round(nowMs - queueLagSec * 1000),
            route: curr.route,
            headingDeg: Math.round(moveHeading) % 360,
            waitDurationSec,
          });
        }
      }
    }

    if ((segDist <= CROSSING_RADIUS_M || distMeters <= CROSSING_RADIUS_M) && kin.isMoving) {
      const entryHeading =
        kin.headingDeg ?? (prev ? bearingDeg(prev.lat, prev.lon, curr.lat, curr.lon) : null);
      if (entryHeading !== null && checkCooldown(cooldownMap, `CG_${sig.id}_${vid}`, nowMs, 24000)) {
        emitted.push({
          signalId: sig.id,
          type: 'CROSSING_GREEN',
          tsMs: nowMs,
          route: curr.route,
          headingDeg: Math.round(entryHeading) % 360,
        });
      }
    }

    if (
      stopEp &&
      kin.isStationary &&
      !inBusStop &&
      distMeters >= STOP_MIN_DIST_M &&
      distMeters <= STOP_MAX_DIST_M
    ) {
      const bearingToSig = bearingDeg(curr.lat, curr.lon, sig.lat, sig.lon);
      const dir = stopEp.priorHeadingDeg ?? kin.headingDeg;
      if (
        dir !== null &&
        Math.abs(angularDiffDeg(dir, bearingToSig)) <= 45 &&
        checkCooldown(cooldownMap, `SR_${sig.id}_${vid}`, nowMs, 11000)
      ) {
        const waitSoFarSec = Math.max(5, Math.round((nowMs - stopEp.sinceMs) / 1000));
        emitted.push({
          signalId: sig.id,
          type: 'STOPPED_RED',
          tsMs: nowMs,
          route: curr.route,
          headingDeg: Math.round(dir) % 360,
          waitSoFarSec,
        });
      }
    }
  }

  return emitted;
}
