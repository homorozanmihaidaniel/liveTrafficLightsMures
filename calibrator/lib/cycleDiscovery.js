// Estimator orb de ciclu (T) și durate Verde/Roșu pentru orice semafor din oraș,
// exclusiv din evenimentele GPS ale autobuzelor (QUEUE_RELEASE, CROSSING_GREEN, STOPPED_RED).

const { angularDiffDeg, circularDiffSec, circularMeanDeg, headingToCompassRo } = require('./geo');

const MIN_CANDIDATE_T = 40;
const MAX_CANDIDATE_T = 180;

/**
 * Grupează automat evenimentele unei intersecții în direcții de intrare (approaches)
 * pe baza direcției de deplasare (headingDeg) în clustere de ±34°.
 */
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

  // Sortăm descrescător după numărul de observații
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
    const medianWaitSec = waits.length > 0 ? waits[Math.floor(waits.length / 2)] : null;

    return {
      id: `dir_${idx + 1}`,
      label: headingToCompassRo(heading),
      headingDeg: heading,
      routes: Array.from(routesSet).sort((a, b) => a.localeCompare(b, 'ro', { numeric: true })),
      counts: {
        total: c.events.length,
        queueRelease,
        crossingGreen,
        stoppedRed,
      },
      p85WaitSec: p85WaitSec !== null ? Math.round(p85WaitSec) : null,
      maxWaitSec: maxWaitSec !== null ? Math.round(maxWaitSec) : null,
      medianWaitSec: medianWaitSec !== null ? Math.round(medianWaitSec) : null,
      events: c.events,
    };
  });
}

function buildSmoothedHistograms(events, T, nowMs, halfLifeSec, gSigma = 2.0) {
  const greenHist = new Float64Array(T);
  const redHist = new Float64Array(T);
  const onsetHist = new Float64Array(T);

  let totalGreen = 0;
  let totalRed = 0;
  let totalOnset = 0;

  // Kernel Gaussian precomputat
  const gHalf = Math.max(2, Math.round(gSigma * 3));
  const gKernel = [];
  let gSum = 0;
  for (let k = -gHalf; k <= gHalf; k++) {
    const v = Math.exp(-0.5 * (k / gSigma) * (k / gSigma));
    gKernel.push(v);
    gSum += v;
  }
  for (let i = 0; i < gKernel.length; i++) gKernel[i] /= gSum;

  const oSigma = 2.2;
  const oHalf = 6;
  const oKernel = [];
  let oSum = 0;
  for (let k = -oHalf; k <= oHalf; k++) {
    const v = Math.exp(-0.5 * (k / oSigma) * (k / oSigma));
    oKernel.push(v);
    oSum += v;
  }
  for (let i = 0; i < oKernel.length; i++) oKernel[i] /= oSum;

  for (const ev of events) {
    const ageSec = Math.max(0, (nowMs - ev.tsMs) / 1000);
    const recency = halfLifeSec > 0 ? Math.pow(0.5, ageSec / halfLifeSec) : 1.0;
    const modPos = (((ev.tsMs / 1000) % T) + T) % T;
    const centerBin = Math.round(modPos) % T;

    if (ev.type === 'QUEUE_RELEASE') {
      const wG = 1.4 * recency;
      const wO = 1.0 * recency;
      for (let k = -gHalf; k <= gHalf; k++) {
        const bin = (centerBin + k + T) % T;
        greenHist[bin] += wG * gKernel[k + gHalf];
      }
      for (let k = -oHalf; k <= oHalf; k++) {
        const bin = (centerBin + k + T) % T;
        onsetHist[bin] += wO * oKernel[k + oHalf];
      }
      totalGreen += wG;
      totalOnset += wO;
    } else if (ev.type === 'CROSSING_GREEN') {
      const wG = 1.0 * recency;
      for (let k = -gHalf; k <= gHalf; k++) {
        const bin = (centerBin + k + T) % T;
        greenHist[bin] += wG * gKernel[k + gHalf];
      }
      totalGreen += wG;
    } else if (ev.type === 'STOPPED_RED') {
      const wR = 1.0 * recency;
      for (let k = -gHalf; k <= gHalf; k++) {
        const bin = (centerBin + k + T) % T;
        redHist[bin] += wR * gKernel[k + gHalf];
      }
      totalRed += wR;
    }
  }

  return { greenHist, redHist, onsetHist, totalGreen, totalRed, totalOnset };
}

/**
 * Caută fereastra optimă de VERDE [start, start + greenDur) modulo T pentru o direcție.
 * Returnează scorul Youden's J (0 = aleator, 1 = separare perfectă) + parametrii ferestrei.
 */
function findBestGreenWindow(events, T, nowMs, halfLifeSec, gStep = 2, p85WaitSec = null) {
  const sigma = gStep === 1 ? 1.15 : 2.0;
  const { greenHist, redHist, onsetHist, totalGreen, totalRed, totalOnset } =
    buildSmoothedHistograms(events, T, nowMs, halfLifeSec, sigma);

  if (totalGreen < 0.05 && totalRed < 0.05) {
    return { score: 0, separation: 0, greenStartSec: 0, greenDurationSec: Math.round(T * 0.3), redDurationSec: T - Math.round(T * 0.3) };
  }

  // Sume prefix pe tablou dublat [0..2T] pentru evaluare O(1) a oricărui arc circular
  const greenPref = new Float64Array(2 * T + 1);
  const redPref = new Float64Array(2 * T + 1);
  const onsetPref = new Float64Array(2 * T + 1);

  for (let i = 0; i < 2 * T; i++) {
    const idx = i % T;
    greenPref[i + 1] = greenPref[i] + greenHist[idx];
    redPref[i + 1] = redPref[i] + redHist[idx];
    onsetPref[i + 1] = onsetPref[i] + onsetHist[idx];
  }

  const minG = Math.max(8, Math.round(T * 0.10));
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

      // Separare Youden J: 0 la zgomot uniform, +1 la separare perfectă
      let sep;
      if (totalGreen > 0 && totalRed > 0) {
        sep = greenFrac + redOutFrac - 1;
      } else if (totalGreen > 0) {
        sep = 0.65 * (greenFrac - baseG);
      } else {
        sep = 0.65 * (redOutFrac - (1 - baseG));
      }

      let onsetBonus = 0;
      if (totalOnset > 0) {
        const oStart = (s - 2 + T) % T;
        const onsetNearStart = onsetPref[oStart + onsetWin] - onsetPref[oStart];
        onsetBonus = 0.38 * (onsetNearStart / totalOnset - onsetWin / T);
      }

      // Mică penalizare dacă fereastra de roșu (T - G) este imposibil de mică față de așteptarea reală măsurată
      let waitPenalty = 0;
      if (p85WaitSec !== null) {
        const impliedRed = T - G;
        if (impliedRed < p85WaitSec - 4) {
          waitPenalty = 0.015 * (p85WaitSec - 4 - impliedRed);
        }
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

/**
 * Consistență perechi de QUEUE_RELEASE (diferențele de timp între plecări pe verde
 * din aceeași oră tind să fie multipli de T).
 */
function pairwiseOnsetConsistency(approaches, T) {
  let num = 0;
  let den = 0;
  for (const app of approaches) {
    const onsets = app.events
      .filter((e) => e.type === 'QUEUE_RELEASE')
      .map((e) => e.tsMs / 1000)
      .sort((a, b) => a - b);

    if (onsets.length < 2) continue;
    const recentOnsets = onsets.slice(-25);
    for (let i = 0; i < recentOnsets.length; i++) {
      for (let j = i + 1; j < recentOnsets.length; j++) {
        const dt = recentOnsets[j] - recentOnsets[i];
        // Ignorăm perechi din același ciclu (< 25s) sau prea îndepărtate (> 90 min, posibil alt program orar)
        if (dt < 25 || dt > 5400) continue;
        const weight = Math.exp(-dt / 2400);
        num += weight * Math.cos((2 * Math.PI * dt) / T);
        den += weight;
      }
    }
  }
  if (den < 0.2) return 0;
  return Math.max(0, num / den);
}

/**
 * Calculează starea estimată LIVE la timestamp-ul nowMs pentru o direcție,
 * pe baza ciclului T aliniat la epoch (t mod T).
 */
function computeLiveApproachState(T, greenStartSec, greenDurationSec, nowMs) {
  if (!T || T <= 0) {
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

/**
 * Estimează complet ciclul T, duratele de verde/roșu pe fiecare direcție și spectrul de scoruri
 * pentru o intersecție oarecare.
 */
function estimateIntersectionTimings(signal, allEvents, options = {}) {
  const nowMs = options.nowMs || Date.now();
  const windowHours = typeof options.windowHours === 'number' ? options.windowHours : 6;
  const includeDetails = options.includeDetails !== false;

  const filteredEvents =
    windowHours > 0
      ? allEvents.filter((e) => nowMs - e.tsMs <= windowHours * 3600 * 1000)
      : allEvents;

  const approaches = clusterApproaches(filteredEvents);
  const totalEvents = filteredEvents.length;

  let totalQueueRelease = 0;
  let totalCrossingGreen = 0;
  let totalStoppedRed = 0;
  for (const ev of filteredEvents) {
    if (ev.type === 'QUEUE_RELEASE') totalQueueRelease++;
    else if (ev.type === 'CROSSING_GREEN') totalCrossingGreen++;
    else if (ev.type === 'STOPPED_RED') totalStoppedRed++;
  }

  const activeApproaches = approaches.filter((a) => a.counts.total >= 3);

  // Dacă avem prea puține observații pentru estimare periodică
  if (totalEvents < 6 || activeApproaches.length === 0) {
    return {
      signalId: signal.id,
      status: totalEvents === 0 ? 'idle' : 'collecting',
      bestT: null,
      confidence: 0,
      totalEvents,
      counts: {
        queueRelease: totalQueueRelease,
        crossingGreen: totalCrossingGreen,
        stoppedRed: totalStoppedRed,
      },
      topCandidates: [],
      spectrum: [],
      approaches: approaches.map((a) => ({
        id: a.id,
        label: a.label,
        headingDeg: a.headingDeg,
        routes: a.routes,
        counts: a.counts,
        p85WaitSec: a.p85WaitSec,
        maxWaitSec: a.maxWaitSec,
        medianWaitSec: a.medianWaitSec,
        greenStartSec: null,
        greenDurationSec: null,
        redDurationSec: null,
        separation: 0,
        live: { state: 'UNKNOWN', remainingSec: null, cyclePosSec: null },
        circularPoints: [],
      })),
      referenceComparison: signal.refCycleSec
        ? { refCycleSec: signal.refCycleSec, errorSec: null }
        : null,
      errorMetrics: null,
      errorHistory: [],
      computedAtMs: nowMs,
    };
  }

  const halfLifeSec = windowHours > 0 ? Math.min(windowHours * 0.75, 4) * 3600 : 4 * 3600;
  const maxObservedP85Wait = activeApproaches.reduce(
    (m, a) => (a.p85WaitSec !== null && a.p85WaitSec > m ? a.p85WaitSec : m),
    0
  );

  // Evaluăm spectrul pentru T = 40..180s
  const spectrum = [];
  for (let T = MIN_CANDIDATE_T; T <= MAX_CANDIDATE_T; T++) {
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

    // Bonus moderat din consistența perechilor QUEUE_RELEASE
    const onsetPair = pairwiseOnsetConsistency(activeApproaches, T);
    score += 0.18 * onsetPair;

    // Penalizare fizică dacă T < așteptarea observată pe roșu + minim 10s verde
    if (maxObservedP85Wait > 0 && T < maxObservedP85Wait + 10) {
      score -= 0.025 * (maxObservedP85Wait + 10 - T);
    }

    spectrum.push({ T, score: Math.max(0, Number(score.toFixed(4))) });
  }

  // Găsim vârful maxim și top 3 vârfuri distincte (separate la >= 6s)
  const sortedByScore = [...spectrum].sort((a, b) => b.score - a.score);
  const topCandidates = [];
  for (const item of sortedByScore) {
    if (topCandidates.every((c) => Math.abs(c.T - item.T) >= 6)) {
      topCandidates.push(item);
      if (topCandidates.length >= 3) break;
    }
  }

  const bestPeak = topCandidates[0] || { T: 90, score: 0 };
  const bestT = bestPeak.T;

  // Statistici pe spectru pentru a măsura cât de clar iese vârful în evidență
  const scoresOnly = spectrum.map((s) => s.score).sort((a, b) => a - b);
  const medianScore = scoresOnly[Math.floor(scoresOnly.length / 2)] || 0;
  const meanScore = scoresOnly.reduce((a, b) => a + b, 0) / scoresOnly.length;
  const variance =
    scoresOnly.reduce((acc, v) => acc + (v - meanScore) * (v - meanScore), 0) / scoresOnly.length;
  const stdScore = Math.sqrt(variance);
  const zPeak = (bestPeak.score - medianScore) / Math.max(0.035, stdScore);

  // Rafinăm fiecare direcție la pas fin de 1 secundă pentru bestT
  let phaseWrongTotal = 0;
  let phaseEvaluatedTotal = 0;
  let sepWeightedSum = 0;
  let sepWeightTotal = 0;

  const refinedApproaches = approaches.map((app) => {
    const win = findBestGreenWindow(app.events, bestT, nowMs, halfLifeSec, 1, app.p85WaitSec);
    const live =
      app.counts.total >= 3
        ? computeLiveApproachState(bestT, win.greenStartSec, win.greenDurationSec, nowMs)
        : { state: 'UNKNOWN', remainingSec: null, cyclePosSec: null };

    if (app.counts.total >= 3) {
      sepWeightedSum += win.separation * app.counts.total;
      sepWeightTotal += app.counts.total;

      for (const ev of app.events) {
        const modSec = (((ev.tsMs / 1000) % bestT) + bestT) % bestT;
        const elapsed = (((modSec - win.greenStartSec) % bestT) + bestT) % bestT;
        const predictedGreen = elapsed < win.greenDurationSec;
        const observedGreen = ev.type !== 'STOPPED_RED';
        if (predictedGreen !== observedGreen) phaseWrongTotal++;
        phaseEvaluatedTotal++;
      }
    }

    const circularPoints = includeDetails
      ? app.events.slice(-180).map((ev) => ({
          modSec: Number(((((ev.tsMs / 1000) % bestT) + bestT) % bestT).toFixed(1)),
          type: ev.type,
          route: ev.route,
          vehicleId: ev.vehicleId,
          tsMs: ev.tsMs,
          waitDurationSec: ev.waitDurationSec ?? ev.waitSoFarSec ?? null,
        }))
      : [];

    return {
      id: app.id,
      label: app.label,
      headingDeg: app.headingDeg,
      routes: app.routes,
      counts: app.counts,
      p85WaitSec: app.p85WaitSec,
      maxWaitSec: app.maxWaitSec,
      medianWaitSec: app.medianWaitSec,
      greenStartSec: app.counts.total >= 3 ? win.greenStartSec : null,
      greenDurationSec: app.counts.total >= 3 ? win.greenDurationSec : null,
      redDurationSec: app.counts.total >= 3 ? win.redDurationSec : null,
      separation: Number(win.separation.toFixed(3)),
      live,
      circularPoints,
    };
  });

  // Calcul încredere globală (0..99%)
  const hasBalancedEvidence =
    totalStoppedRed >= 3 && totalQueueRelease + totalCrossingGreen >= 4;
  const effectiveSamples =
    totalQueueRelease * 2.2 + totalCrossingGreen * 1.0 + totalStoppedRed * 1.1;
  const sampleFactor = 1 - Math.exp(-effectiveSamples / 26);
  const peakFactor = Math.min(1, Math.max(0, (zPeak - 1.2) / 3.2));
  const sepFactor = Math.min(1, Math.max(0, bestPeak.score / 0.72));
  const balanceMultiplier = hasBalancedEvidence ? 1.0 : 0.62;

  const rawConfidence =
    100 * sampleFactor * (0.52 * peakFactor + 0.48 * sepFactor) * balanceMultiplier;
  const confidence = Math.min(99, Math.max(0, Math.round(rawConfidence)));

  let status = 'collecting';
  if (confidence >= 65 && totalEvents >= 18) {
    status = 'calibrated';
  } else if (confidence >= 30 && totalEvents >= 8) {
    status = 'preliminary';
  }

  const avgSeparation = sepWeightTotal > 0 ? sepWeightedSum / sepWeightTotal : 0;
  const phaseErrorPct =
    phaseEvaluatedTotal > 0 ? Math.round((100 * phaseWrongTotal) / phaseEvaluatedTotal) : 0;
  const separationErrorPct = Math.min(100, Math.max(0, Math.round(100 * (1 - avgSeparation))));
  const refErrorSec = signal.refCycleSec ? bestT - signal.refCycleSec : null;
  const absRefErrorSec = refErrorSec !== null ? Math.abs(refErrorSec) : null;

  const errorMetrics = {
    phaseErrorPct,
    separationErrorPct,
    absRefErrorSec,
    refErrorSec,
  };

  const result = {
    signalId: signal.id,
    status,
    bestT,
    confidence,
    peakZScore: Number(zPeak.toFixed(2)),
    totalEvents,
    counts: {
      queueRelease: totalQueueRelease,
      crossingGreen: totalCrossingGreen,
      stoppedRed: totalStoppedRed,
    },
    topCandidates,
    spectrum: includeDetails ? spectrum : [],
    approaches: refinedApproaches,
    referenceComparison: signal.refCycleSec
      ? {
          refCycleSec: signal.refCycleSec,
          errorSec: refErrorSec,
        }
      : null,
    errorMetrics,
    computedAtMs: nowMs,
  };

  if (includeDetails) {
    result.errorHistory = computeErrorHistory(signal, filteredEvents, result);
  }

  return result;
}

/**
 * Calculează seria cronologică a erorilor pe măsură ce s-au acumulat evenimentele
 * în fereastra curentă, pentru a vedea dacă eroarea scade sau crește în timp.
 */
function computeErrorHistory(signal, filteredEvents, latestEstimate) {
  if (!filteredEvents || filteredEvents.length < 6) return [];

  const sorted = [...filteredEvents].sort((a, b) => a.tsMs - b.tsMs);
  const n = sorted.length;
  const maxCheckpoints = 15;
  const counts = [];

  if (n <= 6 + maxCheckpoints) {
    for (let k = 6; k < n; k++) counts.push(k);
  } else {
    const step = (n - 1 - 6) / (maxCheckpoints - 1);
    for (let i = 0; i < maxCheckpoints - 1; i++) {
      const k = Math.round(6 + i * step);
      if (k < n && (counts.length === 0 || counts[counts.length - 1] !== k)) {
        counts.push(k);
      }
    }
  }

  const history = [];
  for (const k of counts) {
    const sub = sorted.slice(0, k);
    const est = estimateIntersectionTimings(signal, sub, {
      nowMs: sub[sub.length - 1].tsMs,
      windowHours: 0,
      includeDetails: false,
    });
    if (!est.bestT || !est.errorMetrics) continue;
    history.push({
      tsMs: sub[sub.length - 1].tsMs,
      eventCount: k,
      bestT: est.bestT,
      confidence: est.confidence,
      ...est.errorMetrics,
    });
  }

  if (latestEstimate && latestEstimate.bestT && latestEstimate.errorMetrics) {
    history.push({
      tsMs: sorted[n - 1].tsMs,
      eventCount: n,
      bestT: latestEstimate.bestT,
      confidence: latestEstimate.confidence,
      ...latestEstimate.errorMetrics,
    });
  }

  return history;
}

module.exports = {
  MIN_CANDIDATE_T,
  MAX_CANDIDATE_T,
  clusterApproaches,
  estimateIntersectionTimings,
  computeErrorHistory,
  computeLiveApproachState,
  circularDiffSec,
};
