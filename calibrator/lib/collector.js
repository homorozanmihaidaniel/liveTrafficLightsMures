// Colector live în fundal (rulează pe laptop în Node.js, fără CORS):
// - Interoghează https://live.transportlocal.ro/journeys.json la 3 secunde
// - Detectează evenimente QUEUE_RELEASE, CROSSING_GREEN și STOPPED_RED la TOATE semafoarele din oraș
// - Exclude automat staționările în stațiile reale GTFS
// - Persistă toate evenimentele în calibrator/data/events.ndjson

const fs = require('fs');
const path = require('path');
const {
  haversineMeters,
  bearingDeg,
  angularDiffDeg,
  pointToSegmentMetrics,
} = require('./geo');
const {
  loadOrFetchCityData,
  mergeSignals,
  readJsonSafe,
  writeJsonSafe,
} = require('./osmAndGtfs');
const { estimateIntersectionTimings } = require('./cycleDiscovery');

const LIVE_BUSES_URL = 'https://live.transportlocal.ro/journeys.json';
const POLL_INTERVAL_MS = 3000;
const FETCH_TIMEOUT_MS = 8000;
const MAX_HISTORY_PER_BUS = 18;
const STALE_BUS_MS = 120000;
const RETENTION_MS = 7 * 24 * 3600 * 1000; // Păstrăm în memorie ultimele 7 zile

const BUS_STOP_EXCLUSION_RADIUS_M = 24;
const SIGNAL_MONITOR_RADIUS_M = 110;
const CROSSING_RADIUS_M = 20;
const STOP_MIN_DIST_M = 9;
const STOP_MAX_DIST_M = 74;

class TrafficCollector {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.eventsFilePath = path.join(dataDir, 'events.ndjson');
    this.customSignalsPath = path.join(dataDir, 'custom-signals.json');
    this.overridesPath = path.join(dataDir, 'signal-overrides.json');

    this.signals = [];
    this.osmSignals = [];
    this.customSignals = [];
    this.overrides = {};
    this.stops = [];
    this.cityMeta = { warnings: [] };

    // Istoric rolling per autobuz
    this.busHistory = new Map();
    // Episod curent de staționare per autobuz: { sinceMs, anchorLat, anchorLon, lastRedEmitBySig: Map }
    this.busStopEpisode = new Map();
    // Cooldown evenimente per cheie
    this.eventCooldowns = new Map();
    // Ultimele autobuze live (pentru hartă)
    this.liveBuses = [];

    // Evenimente stocate în memorie grupate per signalId
    this.eventsBySignal = new Map();
    this.recentGlobalEvents = [];
    // Cache estimări per `${signalId}_${windowHours}`
    this.estimateCache = new Map();

    // Statistici funcționare
    this.startedAtMs = Date.now();
    this.pollCount = 0;
    this.lastPollMs = null;
    this.lastPollLatencyMs = null;
    this.lastError = null;
    this.isPolling = false;
    this.timer = null;
  }

  async init() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const city = await loadOrFetchCityData(this.dataDir, false);
    this.signals = city.signals;
    this.osmSignals = city.osmSignals;
    this.customSignals = city.customSignals;
    this.overrides = city.overrides;
    this.stops = city.stops;
    this.cityMeta = city.meta;

    this.loadEventsFromDisk();
    this.startPolling();
  }

  async refreshCityData() {
    const city = await loadOrFetchCityData(this.dataDir, true);
    this.signals = city.signals;
    this.osmSignals = city.osmSignals;
    this.customSignals = city.customSignals;
    this.overrides = city.overrides;
    this.stops = city.stops;
    this.cityMeta = city.meta;
    this.estimateCache.clear();
    return {
      signalsCount: this.signals.length,
      stopsCount: this.stops.length,
      warnings: this.cityMeta.warnings,
    };
  }

  loadEventsFromDisk() {
    this.eventsBySignal.clear();
    this.recentGlobalEvents = [];
    if (!fs.existsSync(this.eventsFilePath)) return;

    const cutoffMs = Date.now() - RETENTION_MS;
    const raw = fs.readFileSync(this.eventsFilePath, 'utf8');
    const lines = raw.split(/\r?\n/);

    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const ev = JSON.parse(line);
        if (!ev || !ev.signalId || typeof ev.tsMs !== 'number') continue;
        if (ev.tsMs < cutoffMs) continue;
        let arr = this.eventsBySignal.get(ev.signalId);
        if (!arr) {
          arr = [];
          this.eventsBySignal.set(ev.signalId, arr);
        }
        arr.push(ev);
      } catch {
        // Ignorăm linii corupte parțiale
      }
    }

    // Construim lista recentGlobalEvents (ultimele 40 evenimente din oraș)
    const all = [];
    for (const arr of this.eventsBySignal.values()) {
      for (let i = Math.max(0, arr.length - 10); i < arr.length; i++) {
        all.push(arr[i]);
      }
    }
    all.sort((a, b) => b.tsMs - a.tsMs);
    this.recentGlobalEvents = all.slice(0, 40);
  }

  appendEvent(ev) {
    let arr = this.eventsBySignal.get(ev.signalId);
    if (!arr) {
      arr = [];
      this.eventsBySignal.set(ev.signalId, arr);
    }
    arr.push(ev);
    if (arr.length > 4000) {
      arr.shift();
    }

    this.recentGlobalEvents.unshift(ev);
    if (this.recentGlobalEvents.length > 40) {
      this.recentGlobalEvents.pop();
    }

    // Invalidăm cache-ul pentru această intersecție
    for (const key of this.estimateCache.keys()) {
      if (key.startsWith(`${ev.signalId}_`)) {
        this.estimateCache.delete(key);
      }
    }

    // Persistăm imediat în NDJSON
    try {
      fs.appendFileSync(this.eventsFilePath, `${JSON.stringify(ev)}\n`, 'utf8');
    } catch (err) {
      this.lastError = `Eroare scriere disc: ${err.message}`;
    }
  }

  startPolling() {
    if (this.timer) clearInterval(this.timer);
    this.pollOnce();
    this.timer = setInterval(() => this.pollOnce(), POLL_INTERVAL_MS);
  }

  stopPolling() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  findNearestBusStop(lat, lon) {
    let nearest = null;
    let bestDist = BUS_STOP_EXCLUSION_RADIUS_M + 1;
    // Filtru rapid bounding box (~0.0003 deg ~ 33m)
    for (let i = 0; i < this.stops.length; i++) {
      const s = this.stops[i];
      if (Math.abs(s.lat - lat) > 0.00035 || Math.abs(s.lon - lon) > 0.0005) continue;
      const d = haversineMeters(lat, lon, s.lat, s.lon);
      if (d < bestDist) {
        bestDist = d;
        nearest = { ...s, distMeters: d };
      }
    }
    return nearest;
  }

  computeKinematics(history) {
    const curr = history[history.length - 1];
    const prev = history.length >= 2 ? history[history.length - 2] : null;

    let stepMoveMeters = 0;
    let dtSec = 0;
    let calcSpeedKmh = 0;
    let calcHeading = null;

    if (prev) {
      stepMoveMeters = haversineMeters(prev.lat, prev.lon, curr.lat, curr.lon);
      dtSec = Math.max(0.5, (curr.tsMs - prev.tsMs) / 1000);
      if (dtSec <= 25) {
        calcSpeedKmh = (stepMoveMeters / dtSec) * 3.6;
        if (stepMoveMeters >= 2.8) {
          calcHeading = bearingDeg(prev.lat, prev.lon, curr.lat, curr.lon);
        }
      }
    }

    const hasNativeSpeed = typeof curr.speed === 'number' && Number.isFinite(curr.speed) && curr.speed >= 0;
    const hasNativeDir = typeof curr.direction === 'number' && Number.isFinite(curr.direction);

    const speedKmh = hasNativeSpeed
      ? prev && stepMoveMeters < 1.5 && dtSec >= 6
        ? Math.min(curr.speed, calcSpeedKmh)
        : curr.speed
      : calcSpeedKmh;

    const headingDeg = calcHeading !== null ? calcHeading : hasNativeDir ? curr.direction : null;

    // Staționare confirmată pe o fereastră de cel puțin 5.5 secunde
    let isStationary = false;
    const windowFixes = history.filter((f) => curr.tsMs - f.tsMs <= 15000);
    if (windowFixes.length >= 2) {
      const oldest = windowFixes[0];
      const spanSec = (curr.tsMs - oldest.tsMs) / 1000;
      let maxDisp = 0;
      for (let i = 0; i < windowFixes.length; i++) {
        const d = haversineMeters(windowFixes[i].lat, windowFixes[i].lon, curr.lat, curr.lon);
        if (d > maxDisp) maxDisp = d;
      }
      if (spanSec >= 5.5 && maxDisp <= 4.8 && speedKmh < 3.8) {
        isStationary = true;
      }
    }

    const isMoving = speedKmh >= 7.5 || (dtSec > 0 && dtSec <= 8 && stepMoveMeters >= 6.0);

    return {
      speedKmh: Math.round(speedKmh * 10) / 10,
      headingDeg,
      stepMoveMeters,
      dtSec,
      isMoving,
      isStationary,
    };
  }

  findPriorMovingHeading(history) {
    for (let i = history.length - 1; i >= 1; i--) {
      const a = history[i - 1];
      const b = history[i];
      const d = haversineMeters(a.lat, a.lon, b.lat, b.lon);
      const dt = (b.tsMs - a.tsMs) / 1000;
      if (d >= 4.5 && dt > 0 && dt <= 18) {
        return bearingDeg(a.lat, a.lon, b.lat, b.lon);
      }
    }
    return null;
  }

  checkCooldown(key, nowMs, minMs) {
    const prev = this.eventCooldowns.get(key) || 0;
    if (nowMs - prev < minMs) return false;
    this.eventCooldowns.set(key, nowMs);
    return true;
  }

  analyzeBusAgainstAllSignals(vid, history, kin) {
    const curr = history[history.length - 1];
    const prev = history.length >= 2 ? history[history.length - 2] : null;
    const nowMs = curr.tsMs;

    const nearStop = this.findNearestBusStop(curr.lat, curr.lon);
    const inBusStop = Boolean(nearStop && nearStop.distMeters <= BUS_STOP_EXCLUSION_RADIUS_M);

    // Urmărim episoadele de staționare (în afara stațiilor de autobuz!)
    let stopEp = this.busStopEpisode.get(vid) || null;
    if (kin.isStationary && !inBusStop) {
      if (!stopEp) {
        stopEp = {
          sinceMs: Math.max(nowMs - 6000, history[Math.max(0, history.length - 3)].tsMs),
          anchorLat: curr.lat,
          anchorLon: curr.lon,
          priorHeadingDeg: this.findPriorMovingHeading(history) ?? kin.headingDeg,
        };
        this.busStopEpisode.set(vid, stopEp);
      } else if (haversineMeters(stopEp.anchorLat, stopEp.anchorLon, curr.lat, curr.lon) > 8) {
        // S-a mutat mai mult de 8m, resetăm episodul
        stopEp = {
          sinceMs: nowMs,
          anchorLat: curr.lat,
          anchorLon: curr.lon,
          priorHeadingDeg: this.findPriorMovingHeading(history) ?? kin.headingDeg,
        };
        this.busStopEpisode.set(vid, stopEp);
      }
    } else if (inBusStop) {
      // Dacă intră într-o stație, anulăm episodul ca să nu fie confundat cu plecare de la roșu
      this.busStopEpisode.delete(vid);
      stopEp = null;
    }

    const releasedFromStop = stopEp && kin.isMoving && haversineMeters(stopEp.anchorLat, stopEp.anchorLon, curr.lat, curr.lon) >= 4.0;
    if (releasedFromStop) {
      // Consumăm episodul o singură dată (după ce îl evaluăm față de semafoarele din față)
      this.busStopEpisode.delete(vid);
    }

    let liveBusStatus = inBusStop ? 'BUS_STOP' : kin.isStationary ? 'STATIONARY' : 'MOVING';
    let nearSignalName = null;

    // Verificăm doar semafoarele aflate în bounding box local (±0.0012° lat, ±0.0018° lon ~ 130m)
    for (let i = 0; i < this.signals.length; i++) {
      const sig = this.signals[i];
      if (Math.abs(sig.lat - curr.lat) > 0.0013 || Math.abs(sig.lon - curr.lon) > 0.0019) {
        continue;
      }

      const distMeters = haversineMeters(curr.lat, curr.lon, sig.lat, sig.lon);
      const seg =
        prev && curr.tsMs - prev.tsMs <= 14000
          ? pointToSegmentMetrics(sig.lat, sig.lon, prev.lat, prev.lon, curr.lat, curr.lon)
          : { distMeters, t: 1 };

      if (distMeters > SIGNAL_MONITOR_RADIUS_M && seg.distMeters > SIGNAL_MONITOR_RADIUS_M) {
        continue;
      }

      const prevDist = prev ? haversineMeters(prev.lat, prev.lon, sig.lat, sig.lon) : distMeters;
      const isGettingCloser = prev ? distMeters < prevDist - 2.0 : false;

      // 1. QUEUE_RELEASE: A stat la roșu (în afara stației) și tocmai a plecat spre semafor!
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
          liveBusStatus = 'GREEN';
          nearSignalName = sig.name;
          const cdKey = `QR_${sig.id}_${vid}`;
          if (this.checkCooldown(cdKey, nowMs, 26000)) {
            // Compensăm timpul de reacție + propagare undă de plecare din coadă (~1.5..4.5s)
            const queueLagSec = Math.min(4.5, Math.max(1.0, (anchorDist - 14) / 12 + 1.2));
            const onsetTsMs = Math.round(nowMs - queueLagSec * 1000);
            this.appendEvent({
              signalId: sig.id,
              signalName: sig.name,
              type: 'QUEUE_RELEASE',
              tsMs: onsetTsMs,
              observedAtMs: nowMs,
              vehicleId: vid,
              route: curr.route,
              headingDeg: Math.round(moveHeading) % 360,
              distMeters: Math.round(anchorDist),
              speedKmh: kin.speedKmh,
              waitDurationSec,
            });
          }
        }
      }

      // 2. CROSSING_GREEN: Autobuzul trece efectiv prin centrul intersecției cu viteză
      if ((seg.distMeters <= CROSSING_RADIUS_M || distMeters <= CROSSING_RADIUS_M) && kin.isMoving) {
        const entryHeading =
          kin.headingDeg ??
          (prev ? bearingDeg(prev.lat, prev.lon, curr.lat, curr.lon) : null);
        if (entryHeading !== null) {
          liveBusStatus = 'GREEN';
          nearSignalName = sig.name;
          const cdKey = `CG_${sig.id}_${vid}`;
          if (this.checkCooldown(cdKey, nowMs, 24000)) {
            const crossTsMs = prev
              ? Math.round(prev.tsMs + seg.t * (curr.tsMs - prev.tsMs))
              : nowMs;
            this.appendEvent({
              signalId: sig.id,
              signalName: sig.name,
              type: 'CROSSING_GREEN',
              tsMs: crossTsMs,
              observedAtMs: nowMs,
              vehicleId: vid,
              route: curr.route,
              headingDeg: Math.round(entryHeading) % 360,
              distMeters: Math.round(Math.min(distMeters, seg.distMeters)),
              speedKmh: kin.speedKmh,
            });
          }
        }
      }

      // 3. STOPPED_RED: Autobuzul staționează în amonte de semafor (în afara oricărei stații GTFS)
      if (stopEp && kin.isStationary && !inBusStop && distMeters >= STOP_MIN_DIST_M && distMeters <= STOP_MAX_DIST_M) {
        const bearingToSig = bearingDeg(curr.lat, curr.lon, sig.lat, sig.lon);
        const dir = stopEp.priorHeadingDeg ?? kin.headingDeg;
        // Verificăm că era orientat SPRE acest semafor (nu pleacă din el sau pe sensul opus!)
        if (dir !== null && Math.abs(angularDiffDeg(dir, bearingToSig)) <= 45) {
          liveBusStatus = 'RED';
          nearSignalName = sig.name;
          const cdKey = `SR_${sig.id}_${vid}`;
          if (this.checkCooldown(cdKey, nowMs, 11000)) {
            const waitSoFarSec = Math.max(5, Math.round((nowMs - stopEp.sinceMs) / 1000));
            this.appendEvent({
              signalId: sig.id,
              signalName: sig.name,
              type: 'STOPPED_RED',
              tsMs: nowMs,
              observedAtMs: nowMs,
              vehicleId: vid,
              route: curr.route,
              headingDeg: Math.round(dir) % 360,
              distMeters: Math.round(distMeters),
              speedKmh: kin.speedKmh,
              waitSoFarSec,
            });
          }
        }
      }
    }

    return {
      busStatus: liveBusStatus,
      nearSignalName,
      nearStopName: inBusStop ? nearStop.name : null,
      displayHeadingDeg: kin.headingDeg ?? this.findPriorMovingHeading(history),
    };
  }

  async pollOnce() {
    if (this.isPolling) return;
    this.isPolling = true;
    const t0 = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
      const resp = await fetch(`${LIVE_BUSES_URL}?t=${t0}`, {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'SemaforCalibratorTgMures/1.0',
        },
        signal: controller.signal,
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      const journeys = Array.isArray(json?.journeys) ? json.journeys : [];
      const nowMs = Date.now();

      const seenIds = new Set();
      const busesForMap = [];

      for (const j of journeys) {
        if (!j?.vehicle_id || typeof j.lat !== 'number' || typeof j.lon !== 'number') continue;
        const vid = String(j.vehicle_id);
        seenIds.add(vid);

        // Folosim gps_timestamp real dacă e prezent și rezonabil (±60s față de ceasul local)
        let fixTsMs = nowMs;
        if (j.gps_timestamp) {
          const parsed = Date.parse(j.gps_timestamp);
          if (Number.isFinite(parsed) && Math.abs(nowMs - parsed) <= 60000) {
            fixTsMs = parsed;
          }
        }

        const fix = {
          vehicleId: vid,
          route: String(j.route || '?'),
          lat: j.lat,
          lon: j.lon,
          speed: typeof j.speed === 'number' ? j.speed : null,
          direction: typeof j.direction === 'number' ? j.direction : null,
          positionSource: j.position_source || 'unknown',
          tsMs: fixTsMs,
          polledAtMs: nowMs,
        };

        const arr = this.busHistory.get(vid) || [];
        const last = arr[arr.length - 1];

        // Dacă GPS-ul a rămas identic (același gps_timestamp), actualizăm doar timpul de observare dacă nu s-a mișcat
        const isDuplicateGpsTs = last && j.gps_timestamp && last.tsMs === fix.tsMs && last.lat === fix.lat && last.lon === fix.lon;
        if (!isDuplicateGpsTs) {
          arr.push(fix);
          if (arr.length > MAX_HISTORY_PER_BUS) arr.shift();
          this.busHistory.set(vid, arr);
        } else {
          // Chiar dacă gps_timestamp nu s-a schimbat, un autobuz oprit trebuie să poată acumula timp de staționare
          last.polledAtMs = nowMs;
          if (nowMs - last.tsMs >= 6000 && (fix.speed === 0 || fix.speed === null)) {
            arr.push({ ...fix, tsMs: nowMs });
            if (arr.length > MAX_HISTORY_PER_BUS) arr.shift();
          }
        }

        const kin = this.computeKinematics(arr);
        const busMeta = this.analyzeBusAgainstAllSignals(vid, arr, kin);
        const prevFix = arr.length >= 2 ? arr[arr.length - 2] : fix;

        busesForMap.push({
          vehicleId: vid,
          route: fix.route,
          lat: fix.lat,
          lon: fix.lon,
          prevLat: prevFix.lat,
          prevLon: prevFix.lon,
          speedKmh: kin.speedKmh,
          headingDeg: busMeta.displayHeadingDeg,
          isStationary: kin.isStationary,
          busStatus: busMeta.busStatus,
          nearSignalName: busMeta.nearSignalName,
          nearStopName: busMeta.nearStopName,
          positionSource: fix.positionSource,
        });
      }

      // Curățăm autobuzele dispărute
      for (const [vid, arr] of this.busHistory.entries()) {
        if (!seenIds.has(vid)) {
          const last = arr[arr.length - 1];
          if (!last || nowMs - (last.polledAtMs || last.tsMs) > STALE_BUS_MS) {
            this.busHistory.delete(vid);
            this.busStopEpisode.delete(vid);
          }
        }
      }

      this.liveBuses = busesForMap;
      this.pollCount++;
      this.lastPollMs = nowMs;
      this.lastPollLatencyMs = nowMs - t0;
      this.lastError = null;
    } catch (err) {
      this.lastError = err?.name === 'AbortError' ? 'Timeout live.transportlocal.ro' : String(err?.message || err);
    } finally {
      clearTimeout(timeout);
      this.isPolling = false;
    }
  }

  getEstimate(signal, windowHours = 6, includeDetails = false) {
    const nowMs = Date.now();
    const cacheKey = `${signal.id}_${windowHours}_${includeDetails ? 'full' : 'sum'}`;
    const cached = this.estimateCache.get(cacheKey);
    // Refolosim estimarea din cache până la 15s dacă nu au apărut evenimente noi
    if (cached && nowMs - cached.computedAtMs < 15000) {
      return cached;
    }
    const events = this.eventsBySignal.get(signal.id) || [];
    const est = estimateIntersectionTimings(signal, events, {
      nowMs,
      windowHours,
      includeDetails,
    });
    this.estimateCache.set(cacheKey, est);
    return est;
  }

  getSummaryState(windowHours = 6) {
    const signalsSummary = this.signals.map((sig) => {
      const est = this.getEstimate(sig, windowHours, false);
      return {
        ...sig,
        estimate: {
          status: est.status,
          bestT: est.bestT,
          confidence: est.confidence,
          totalEvents: est.totalEvents,
          counts: est.counts,
          approachesCount: est.approaches.length,
          topApproaches: est.approaches.slice(0, 6).map((a) => ({
            id: a.id,
            label: a.label,
            headingDeg: a.headingDeg,
            greenStartSec: a.greenStartSec,
            greenDurationSec: a.greenDurationSec,
            redDurationSec: a.redDurationSec,
            counts: a.counts,
            live: a.live,
          })),
          referenceComparison: est.referenceComparison,
        },
      };
    });

    let calibratedCount = 0;
    let preliminaryCount = 0;
    let activeWithEventsCount = 0;
    let totalEventsAll = 0;
    for (const s of signalsSummary) {
      totalEventsAll += s.estimate.totalEvents;
      if (s.estimate.totalEvents > 0) activeWithEventsCount++;
      if (s.estimate.status === 'calibrated') calibratedCount++;
      else if (s.estimate.status === 'preliminary') preliminaryCount++;
    }

    return {
      status: {
        startedAtMs: this.startedAtMs,
        uptimeSec: Math.round((Date.now() - this.startedAtMs) / 1000),
        pollCount: this.pollCount,
        lastPollMs: this.lastPollMs,
        lastPollLatencyMs: this.lastPollLatencyMs,
        lastError: this.lastError,
        liveBusCount: this.liveBuses.length,
        signalsCount: this.signals.length,
        stopsCount: this.stops.length,
        totalEvents: totalEventsAll,
        activeWithEventsCount,
        preliminaryCount,
        calibratedCount,
        warnings: this.cityMeta.warnings || [],
      },
      signals: signalsSummary,
      buses: this.liveBuses,
      stops: this.stops,
      recentEvents: this.recentGlobalEvents.slice(0, 20),
    };
  }

  getSignalDetail(signalId, windowHours = 6) {
    const sig = this.signals.find((s) => s.id === signalId);
    if (!sig) return null;
    const est = this.getEstimate(sig, windowHours, true);
    const events = this.eventsBySignal.get(signalId) || [];
    return {
      signal: sig,
      estimate: est,
      recentEvents: events.slice(-40).reverse(),
    };
  }

  addCustomSignal({ name, lat, lon, refCycleSec = null }) {
    const id = `custom_${Date.now()}`;
    const entry = {
      id,
      name: (name || `Semafor custom (${lat.toFixed(4)}, ${lon.toFixed(4)})`).trim(),
      streets: [],
      lat: Number(lat.toFixed(6)),
      lon: Number(lon.toFixed(6)),
      osmNodeIds: [],
      osmNodeCount: 0,
      isPedestrianOnly: false,
      source: 'custom',
      refCycleSec: typeof refCycleSec === 'number' && Number.isFinite(refCycleSec) ? Math.round(refCycleSec) : null,
      refNote: null,
    };
    this.customSignals.push(entry);
    writeJsonSafe(this.customSignalsPath, this.customSignals);
    this.signals = mergeSignals(this.osmSignals, this.customSignals, this.overrides);
    return entry;
  }

  updateSignal(signalId, patch) {
    const sig = this.signals.find((s) => s.id === signalId);
    if (!sig) return null;
    const prev = this.overrides[signalId] || {};
    const next = { ...prev };
    if (typeof patch.name === 'string' && patch.name.trim()) {
      next.name = patch.name.trim();
    }
    if (patch.refCycleSec === null || patch.refCycleSec === '') {
      next.refCycleSec = null;
    } else if (typeof patch.refCycleSec === 'number' && Number.isFinite(patch.refCycleSec)) {
      next.refCycleSec = Math.round(patch.refCycleSec);
    }
    this.overrides[signalId] = next;
    writeJsonSafe(this.overridesPath, this.overrides);
    this.signals = mergeSignals(this.osmSignals, this.customSignals, this.overrides);
    for (const key of this.estimateCache.keys()) {
      if (key.startsWith(`${signalId}_`)) this.estimateCache.delete(key);
    }
    return this.signals.find((s) => s.id === signalId);
  }

  deleteCustomSignal(signalId) {
    const before = this.customSignals.length;
    this.customSignals = this.customSignals.filter((s) => s.id !== signalId);
    if (this.customSignals.length === before) return false;
    writeJsonSafe(this.customSignalsPath, this.customSignals);
    this.signals = mergeSignals(this.osmSignals, this.customSignals, this.overrides);
    this.eventsBySignal.delete(signalId);
    return true;
  }

  resetSignalEvents(signalId) {
    this.eventsBySignal.delete(signalId);
    this.recentGlobalEvents = this.recentGlobalEvents.filter((e) => e.signalId !== signalId);
    for (const key of this.estimateCache.keys()) {
      if (key.startsWith(`${signalId}_`)) this.estimateCache.delete(key);
    }
    // Rescriem NDJSON fără evenimentele acestei intersecții
    if (fs.existsSync(this.eventsFilePath)) {
      const kept = [];
      for (const arr of this.eventsBySignal.values()) {
        for (const ev of arr) kept.push(JSON.stringify(ev));
      }
      const tmp = `${this.eventsFilePath}.tmp`;
      fs.writeFileSync(tmp, kept.length > 0 ? `${kept.join('\n')}\n` : '', 'utf8');
      fs.renameSync(tmp, this.eventsFilePath);
    }
    return true;
  }

  exportCalibrated(windowHours = 6) {
    const items = [];
    for (const sig of this.signals) {
      const est = this.getEstimate(sig, windowHours, false);
      if (!est.bestT) continue;
      items.push({
        id: sig.id,
        name: sig.name,
        lat: sig.lat,
        lon: sig.lon,
        source: sig.source,
        refCycleSec: sig.refCycleSec,
        estimatedCycleSec: est.bestT,
        confidence: est.confidence,
        status: est.status,
        totalEvents: est.totalEvents,
        approaches: est.approaches
          .filter((a) => a.greenDurationSec !== null)
          .map((a) => ({
            label: a.label,
            headingDeg: a.headingDeg,
            routes: a.routes,
            greenStartSec: a.greenStartSec,
            greenDurationSec: a.greenDurationSec,
            redDurationSec: a.redDurationSec,
            maxWaitSec: a.maxWaitSec,
          })),
      });
    }
    items.sort((a, b) => b.confidence - a.confidence);
    return {
      city: 'Târgu Mureș',
      exportedAt: new Date().toISOString(),
      windowHours,
      totalSignalsMonitored: this.signals.length,
      estimatedSignals: items,
    };
  }

  getSyncBundle(windowHours = 6) {
    const nowMs = Date.now();
    const cutoffMs = windowHours > 0 ? nowMs - windowHours * 3600 * 1000 : 0;
    const eventsBySignal = {};
    let totalEvents = 0;
    let signalsWithEvents = 0;

    for (const sig of this.signals) {
      if (sig.source === 'reference') continue;
      const arr = this.eventsBySignal.get(sig.id) || [];
      const filtered = (cutoffMs > 0 ? arr.filter((e) => e.tsMs >= cutoffMs) : arr).slice(-250);
      if (filtered.length === 0) continue;
      eventsBySignal[sig.id] = filtered.map((ev) => ({
        tsMs: ev.tsMs,
        type: ev.type,
        route: ev.route,
        headingDeg: ev.headingDeg,
        ...(typeof ev.waitDurationSec === 'number' ? { waitDurationSec: ev.waitDurationSec } : {}),
        ...(typeof ev.waitSoFarSec === 'number' ? { waitSoFarSec: ev.waitSoFarSec } : {}),
      }));
      totalEvents += filtered.length;
      signalsWithEvents++;
    }

    return {
      version: 1,
      city: 'Târgu Mureș',
      exportedAtMs: nowMs,
      windowHours,
      signalsWithEvents,
      totalEvents,
      eventsBySignal,
    };
  }
}

module.exports = { TrafficCollector, readJsonSafe };
