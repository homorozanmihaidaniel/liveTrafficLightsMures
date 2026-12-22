import { useState, useEffect, useRef, useCallback } from 'react';
import { AppState, Platform } from 'react-native';
import { LIVE_BUSES_URL } from '../data/busStops';
import { CITY_SIGNALS, CITY_GTFS_STOPS } from '../data/citySignals';
import { Storage } from '../utils/storage';
import {
  BUS_STATUS,
  analyzeBusForIntersection,
  computeKinematics,
  createCycleEstimator,
  recordBusObservation,
  getBestOffsetEstimate,
} from '../utils/busTrafficInference';
import {
  detectCityBusEventsForBus,
  estimateCitySignalTimings,
} from '../utils/cityCycleEstimator';

const POLL_INTERVAL_MS = 3000;
const FETCH_TIMEOUT_MS = 8000;
const MAX_HISTORY_PER_BUS = 10;
const STALE_BUS_MS = 120000;
const MAX_RECENT_EVENTS = 10;

const HIGH_CERTAINTY_TYPES = new Set(['CROSSING_GREEN', 'QUEUE_RELEASE', 'STOP_DEPARTURE']);

const EMPTY_ESTIMATE = {
  key: '',
  confidence: 0,
  eventCount: 0,
  deltaFromCurrentSec: 0,
  bestAnchorMs: null,
  lastEventSummary: null,
};

export function useBusTrafficSync(sim) {
  const [autoSyncEnabled, setAutoSyncEnabledState] = useState(true);
  const [isPolling, setIsPolling] = useState(false);
  const [totalLiveBuses, setTotalLiveBuses] = useState(0);
  const [lastFetchMs, setLastFetchMs] = useState(null);
  const [fetchError, setFetchError] = useState(null);

  const [nearbyInt1, setNearbyInt1] = useState([]);
  const [nearbyInt2, setNearbyInt2] = useState([]);
  const [allLiveBuses, setAllLiveBuses] = useState([]);
  const [estimateInt1State, setEstimateInt1State] = useState(EMPTY_ESTIMATE);
  const [estimateInt2State, setEstimateInt2State] = useState(EMPTY_ESTIMATE);
  const [recentEvents, setRecentEvents] = useState([]);
  const [lastAutoApplyInfo, setLastAutoApplyInfo] = useState({ int1: null, int2: null });
  const [citySignals, setCitySignals] = useState(() =>
    CITY_SIGNALS.map((sig) => ({
      ...sig,
      estimate: estimateCitySignalTimings(sig, [], Date.now()),
    }))
  );
  const [calibratorUrl, setCalibratorUrlState] = useState(() =>
    Platform.OS === 'web' ? 'http://localhost:3333' : ''
  );
  const [lastSyncInfo, setLastSyncInfo] = useState(null);
  const [syncStatus, setSyncStatus] = useState({
    loading: false,
    error: null,
    message: null,
  });

  const phaseKey1 = `${sim.int1Phases.join(',')}_${sim.int1Yellow}`;
  const phaseKey2 = `${sim.int2Phases.join(',')}_${sim.int2Yellow}`;

  // Ref-uri actualizate în efecte ca loop-ul de 3s să nu se repornească la 60fps
  const simRef = useRef(sim);
  const autoSyncRef = useRef(autoSyncEnabled);

  useEffect(() => {
    simRef.current = sim;
  }, [sim]);

  useEffect(() => {
    autoSyncRef.current = autoSyncEnabled;
  }, [autoSyncEnabled]);

  const historyMapRef = useRef(new Map());
  const estimatorInt1Ref = useRef({ key: '', est: null });
  const estimatorInt2Ref = useRef({ key: '', est: null });
  const lastAutoApplyMsRef = useRef({ int1: 0, int2: 0 });
  const redStreakMapRef = useRef(new Map());
  const isFetchingRef = useRef(false);
  const cityStopEpisodeRef = useRef(new Map());
  const cityCooldownRef = useRef(new Map());
  const cityEventsBySignalRef = useRef(new Map());
  const cityEstimatesRef = useRef(new Map());
  const cityDirtyRef = useRef(false);
  const lastCitySaveMsRef = useRef(0);

  const buildCitySignalsSnapshot = useCallback((nowMs, dirtySet = null) => {
    let anyChanged = false;
    const nextList = CITY_SIGNALS.map((sig) => {
      const evs = cityEventsBySignalRef.current.get(sig.id) || [];
      const prevEst = cityEstimatesRef.current.get(sig.id);
      const shouldRecompute =
        !prevEst ||
        (dirtySet && dirtySet.has(sig.id)) ||
        (evs.length >= 6 && nowMs - prevEst.computedAtMs >= 20000);

      let est = prevEst;
      if (shouldRecompute) {
        est = estimateCitySignalTimings(sig, evs, nowMs);
        cityEstimatesRef.current.set(sig.id, est);
        anyChanged = true;
      }
      return { ...sig, estimate: est };
    });
    return { nextList, anyChanged };
  }, []);

  // Încărcăm preferința de auto-sync și evenimentele salvate pentru semafoarele din oraș
  useEffect(() => {
    let mounted = true;
    Storage.getItem(Storage.KEYS.BUS_AUTO_SYNC, true).then((saved) => {
      if (mounted && typeof saved === 'boolean') {
        setAutoSyncEnabledState(saved);
      }
    });
    Storage.getItem(Storage.KEYS.CALIBRATOR_URL, null).then((savedUrl) => {
      if (mounted && typeof savedUrl === 'string' && savedUrl.trim()) {
        setCalibratorUrlState(savedUrl.trim());
      }
    });
    Storage.getItem(Storage.KEYS.LAST_CALIBRATOR_SYNC, null).then((savedSync) => {
      if (mounted && savedSync && typeof savedSync === 'object') {
        setLastSyncInfo(savedSync);
      }
    });
    Storage.getItem(Storage.KEYS.CITY_SIGNAL_EVENTS, null).then((savedMap) => {
      if (!mounted || !savedMap || typeof savedMap !== 'object') return;
      const nowMs = Date.now();
      const cutoff = nowMs - 6 * 3600 * 1000;
      const map = cityEventsBySignalRef.current;
      for (const [sigId, arr] of Object.entries(savedMap)) {
        if (!Array.isArray(arr)) continue;
        const fresh = arr.filter((e) => e && typeof e.tsMs === 'number' && e.tsMs >= cutoff).slice(-250);
        if (fresh.length > 0) map.set(sigId, fresh);
      }
      const { nextList } = buildCitySignalsSnapshot(nowMs, new Set(map.keys()));
      setCitySignals(nextList);
    });
    return () => {
      mounted = false;
    };
  }, [buildCitySignalsSnapshot]);

  const setAutoSyncEnabled = useCallback((val) => {
    setAutoSyncEnabledState(val);
    Storage.setItem(Storage.KEYS.BUS_AUTO_SYNC, val);
  }, []);

  const ensureEstimator = useCallback((intId) => {
    const s = simRef.current;
    if (intId === 'int1') {
      const key = `${s.int1Phases.join(',')}_${s.int1Yellow}`;
      if (!estimatorInt1Ref.current.est || estimatorInt1Ref.current.key !== key) {
        estimatorInt1Ref.current = {
          key,
          est: createCycleEstimator('int1', s.int1Phases, s.int1Yellow),
        };
      }
      return estimatorInt1Ref.current;
    }

    const key = `${s.int2Phases.join(',')}_${s.int2Yellow}`;
    if (!estimatorInt2Ref.current.est || estimatorInt2Ref.current.key !== key) {
      estimatorInt2Ref.current = {
        key,
        est: createCycleEstimator('int2', s.int2Phases, s.int2Yellow),
      };
    }
    return estimatorInt2Ref.current;
  }, []);

  const processIntersection = useCallback(
    (intId, analyses, estimatorBundle, currentState, currentAnchorMs, nowMs) => {
      const estimator = estimatorBundle.est;
      let triggeredHighCertainty = null;
      let triggeredRedStop = null;
      const newLogs = [];
      const activeRedKeys = new Set();

      for (const a of analyses) {
        if (!a.inferenceType || a.phaseIndex === null) continue;
        const isRedType =
          a.inferenceType === 'STOPPED_RED' || a.inferenceType === 'STOPPED_RED_SOFT';
        const redKey = `${intId}_${a.vehicleId}`;

        if (isRedType && a.distanceMeters <= 65) {
          activeRedKeys.add(redKey);
        }

        const accepted = recordBusObservation(estimator, a);
        if (accepted) {
          if (HIGH_CERTAINTY_TYPES.has(a.inferenceType)) {
            triggeredHighCertainty = a;
            redStreakMapRef.current.delete(redKey);
          } else if (isRedType && a.distanceMeters <= 65) {
            const count = (redStreakMapRef.current.get(redKey) || 0) + 1;
            redStreakMapRef.current.set(redKey, count);
            if (count >= 2) {
              triggeredRedStop = a;
            }
          }
          if (a.inferenceType !== 'APPROACHING_GREEN') {
            newLogs.push({
              id: `${intId}_${a.vehicleId}_${nowMs}_${a.inferenceType}`,
              intId,
              vehicleId: a.vehicleId,
              route: a.route,
              phaseIndex: a.phaseIndex,
              type: a.inferenceType,
              reasonRo: a.reasonRo,
              timeStr: new Date(nowMs).toLocaleTimeString('ro-RO', { hour12: false }),
            });
          }
        }
      }

      // Resetăm streak-ul pentru autobuzele care nu mai staționează la roșu
      for (const key of redStreakMapRef.current.keys()) {
        if (key.startsWith(`${intId}_`) && !activeRedKeys.has(key)) {
          redStreakMapRef.current.delete(key);
        }
      }

      const est = getBestOffsetEstimate(estimator, nowMs, currentAnchorMs);

      let contradiction = false;
      let redContradiction = false;
      if (triggeredHighCertainty && currentState) {
        const currentlyOpenForBus =
          (currentState.signalState === 'GREEN' || currentState.signalState === 'YELLOW') &&
          currentState.activePhaseIndex === triggeredHighCertainty.phaseIndex;
        if (!currentlyOpenForBus) {
          contradiction = true;
        }
      } else if (triggeredRedStop && currentState) {
        // Dacă un autobuz stă pe loc >= 2 cicluri de detecție (~14s) în afara stației
        // iar aplicația arată încă VERDE (>= 4s rămase) pentru direcția lui -> contradicție ROȘU
        const appShowsDeepGreen =
          currentState.signalState === 'GREEN' &&
          currentState.activePhaseIndex === triggeredRedStop.phaseIndex &&
          (currentState.timeRemainingInState || 0) >= 4;
        if (appShowsDeepGreen) {
          redContradiction = true;
        }
      }

      const s = simRef.current;
      if (autoSyncRef.current && s.isRealTime && est.bestAnchorMs) {
        const msSinceApply = nowMs - lastAutoApplyMsRef.current[intId];
        const shouldSnapContradiction =
          contradiction && est.confidence >= 50 && msSinceApply >= 3000;
        const shouldSnapRed =
          redContradiction && est.confidence >= 12 && msSinceApply >= 12000;
        const shouldRefine =
          est.confidence >= 66 && Math.abs(est.deltaFromCurrentSec) >= 3 && msSinceApply >= 8000;

        if (shouldSnapContradiction || shouldSnapRed || shouldRefine) {
          lastAutoApplyMsRef.current[intId] = nowMs;
          const activeTrigger = triggeredHighCertainty || (shouldSnapRed ? triggeredRedStop : null);
          const label = activeTrigger
            ? `Autobuz L${activeTrigger.route}`
            : 'Trafic Autobuze';
          s.applyBusAnchor(intId, est.bestAnchorMs, label);
          setLastAutoApplyInfo((prev) => ({
            ...prev,
            [intId]: {
              timeStr: new Date(nowMs).toLocaleTimeString('ro-RO', { hour12: false }),
              reasonRo:
                activeTrigger?.reasonRo ||
                est.lastEventSummary?.reasonRo ||
                'Recalibrat din fluxul autobuzelor',
              deltaSec: est.deltaFromCurrentSec,
              confidence: est.confidence,
            },
          }));
        }
      }

      return {
        estimate: { ...est, key: estimatorBundle.key, contradiction: contradiction || redContradiction },
        newLogs,
      };
    },
    []
  );

  const fetchAndProcess = useCallback(async () => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    setIsPolling(true);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
      const resp = await fetch(`${LIVE_BUSES_URL}?t=${Date.now()}`, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });

      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }

      const json = await resp.json();
      const journeys = Array.isArray(json?.journeys) ? json.journeys : [];
      const nowMs = Date.now();

      const histMap = historyMapRef.current;
      const seenIds = new Set();

      for (const j of journeys) {
        if (!j?.vehicle_id || typeof j.lat !== 'number' || typeof j.lon !== 'number') continue;
        const vid = String(j.vehicle_id);
        seenIds.add(vid);

        const fix = {
          vehicleId: vid,
          route: String(j.route || '?'),
          lat: j.lat,
          lon: j.lon,
          speed: typeof j.speed === 'number' ? j.speed : null,
          direction: typeof j.direction === 'number' ? j.direction : null,
          positionSource: j.position_source || 'unknown',
          observedAtMs: nowMs,
        };

        const arr = histMap.get(vid) || [];
        arr.push(fix);
        if (arr.length > MAX_HISTORY_PER_BUS) {
          arr.shift();
        }
        histMap.set(vid, arr);
      }

      for (const [vid, arr] of histMap.entries()) {
        if (!seenIds.has(vid)) {
          const lastFix = arr[arr.length - 1];
          if (!lastFix || nowMs - lastFix.observedAtMs > STALE_BUS_MS) {
            histMap.delete(vid);
            cityStopEpisodeRef.current.delete(vid);
          }
        }
      }

      const list1 = [];
      const list2 = [];
      const nearMap1 = new Map();
      const nearMap2 = new Map();
      for (const arr of histMap.values()) {
        const a1 = analyzeBusForIntersection(arr, 'int1', 220);
        if (a1) {
          list1.push(a1);
          nearMap1.set(a1.vehicleId, a1);
        }
        const a2 = analyzeBusForIntersection(arr, 'int2', 220);
        if (a2) {
          list2.push(a2);
          nearMap2.set(a2.vehicleId, a2);
        }
      }

      // Construim lista completă a tuturor autobuzelor din oraș și colectăm evenimente pentru toate semafoarele
      const allBuses = [];
      const dirtyCitySignals = new Set();
      const cutoffCityMs = nowMs - 6 * 3600 * 1000;

      for (const arr of histMap.values()) {
        if (!arr || arr.length === 0) continue;
        const curr = arr[arr.length - 1];
        const prev = arr.length >= 2 ? arr[arr.length - 2] : curr;
        const kin = computeKinematics(arr);

        const cityEvents = detectCityBusEventsForBus({
          vid: curr.vehicleId,
          history: arr,
          kin,
          signals: CITY_SIGNALS,
          stops: CITY_GTFS_STOPS,
          stopEpisodeMap: cityStopEpisodeRef.current,
          cooldownMap: cityCooldownRef.current,
        });
        for (const cev of cityEvents) {
          let list = cityEventsBySignalRef.current.get(cev.signalId);
          if (!list) {
            list = [];
            cityEventsBySignalRef.current.set(cev.signalId, list);
          }
          list.push(cev);
          if (list.length > 250) list.shift();
          dirtyCitySignals.add(cev.signalId);
          cityDirtyRef.current = true;
        }

        const a1 = nearMap1.get(curr.vehicleId);
        const a2 = nearMap2.get(curr.vehicleId);
        const priorityAnalysis =
          a1 && a2
            ? a1.distanceMeters <= a2.distanceMeters
              ? a1
              : a2
            : a1 || a2 || null;

        allBuses.push({
          vehicleId: curr.vehicleId,
          route: curr.route,
          lat: curr.lat,
          lon: curr.lon,
          prevLat: prev.lat,
          prevLon: prev.lon,
          observedAtMs: curr.observedAtMs,
          prevObservedAtMs: prev.observedAtMs,
          speedKmh: kin.speedKmh,
          headingDeg: kin.headingDeg,
          positionSource: curr.positionSource,
          status: priorityAnalysis?.status || null,
          nearIntId: priorityAnalysis?.intId || null,
          reasonRo: priorityAnalysis?.reasonRo || null,
        });
      }

      const sortByPriority = (a, b) => {
        const prio = (st) =>
          st === BUS_STATUS.CROSSING_GREEN
            ? 0
            : st === BUS_STATUS.QUEUE_RELEASE
            ? 1
            : st === BUS_STATUS.STOP_DEPARTURE
            ? 2
            : st === BUS_STATUS.STOPPED_RED
            ? 3
            : st === BUS_STATUS.APPROACHING_GREEN
            ? 4
            : 5;
        const dp = prio(a.status) - prio(b.status);
        return dp !== 0 ? dp : a.distanceMeters - b.distanceMeters;
      };

      list1.sort(sortByPriority);
      list2.sort(sortByPriority);

      const s = simRef.current;
      const estBundle1 = ensureEstimator('int1');
      const estBundle2 = ensureEstimator('int2');

      const res1 = processIntersection(
        'int1',
        list1,
        estBundle1,
        s.int1State,
        s.anchorInt1,
        nowMs
      );
      const res2 = processIntersection(
        'int2',
        list2,
        estBundle2,
        s.int2State,
        s.anchorInt2,
        nowMs
      );

      setNearbyInt1(list1);
      setNearbyInt2(list2);
      setAllLiveBuses(allBuses);
      setEstimateInt1State(res1.estimate);
      setEstimateInt2State(res2.estimate);
      setTotalLiveBuses(journeys.length);
      setLastFetchMs(nowMs);
      setFetchError(null);

      const citySnap = buildCitySignalsSnapshot(nowMs, dirtyCitySignals);
      if (citySnap.anyChanged) {
        setCitySignals(citySnap.nextList);
      }

      if (cityDirtyRef.current && nowMs - lastCitySaveMsRef.current >= 20000) {
        lastCitySaveMsRef.current = nowMs;
        cityDirtyRef.current = false;
        const obj = {};
        for (const [sigId, evArr] of cityEventsBySignalRef.current.entries()) {
          const fresh = evArr.filter((e) => e.tsMs >= cutoffCityMs).slice(-250);
          if (fresh.length > 0) obj[sigId] = fresh;
        }
        Storage.setItem(Storage.KEYS.CITY_SIGNAL_EVENTS, obj);
      }

      const combinedLogs = [...res1.newLogs, ...res2.newLogs];
      if (combinedLogs.length > 0) {
        setRecentEvents((prev) => [...combinedLogs, ...prev].slice(0, MAX_RECENT_EVENTS));
      }
    } catch (err) {
      const msg = String(err?.message || err || 'Eroare rețea');
      if (Platform.OS === 'web' && (msg.includes('Failed to fetch') || msg.includes('NetworkError'))) {
        setFetchError(
          'Browserul blochează CORS spre live.transportlocal.ro (pe telefon Android/iOS funcționează direct).'
        );
      } else if (err?.name === 'AbortError') {
        setFetchError('Serverul live.transportlocal.ro nu a răspuns la timp.');
      } else {
        setFetchError(`Eroare preluare autobuze: ${msg}`);
      }
    } finally {
      clearTimeout(timer);
      isFetchingRef.current = false;
      setIsPolling(false);
    }
  }, [ensureEstimator, processIntersection, buildCitySignalsSnapshot]);

  useEffect(() => {
    let intervalId = null;
    let isActive = true;

    const startPolling = () => {
      if (intervalId) clearInterval(intervalId);
      fetchAndProcess();
      intervalId = setInterval(() => {
        if (isActive) fetchAndProcess();
      }, POLL_INTERVAL_MS);
    };

    const stopPolling = () => {
      if (intervalId) {
        clearInterval(intervalId);
        intervalId = null;
      }
    };

    startPolling();

    const appSub = AppState.addEventListener('change', (nextState) => {
      isActive = nextState === 'active';
      if (isActive) startPolling();
      else stopPolling();
    });

    const onVisibility = () => {
      if (typeof document !== 'undefined') {
        isActive = !document.hidden;
        if (isActive) startPolling();
        else stopPolling();
      }
    };
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }

    return () => {
      stopPolling();
      appSub.remove();
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
    };
  }, [fetchAndProcess]);

  const estimateInt1 = estimateInt1State.key === phaseKey1 ? estimateInt1State : EMPTY_ESTIMATE;
  const estimateInt2 = estimateInt2State.key === phaseKey2 ? estimateInt2State : EMPTY_ESTIMATE;

  const applyManualBusEstimate = useCallback(
    (intId) => {
      const s = simRef.current;
      const est = intId === 'int1' ? estimateInt1 : estimateInt2;
      if (!est?.bestAnchorMs || est.confidence <= 0) return;
      lastAutoApplyMsRef.current[intId] = Date.now();
      s.applyBusAnchor(intId, est.bestAnchorMs, 'Autobuze GPS');
      setLastAutoApplyInfo((prev) => ({
        ...prev,
        [intId]: {
          timeStr: new Date().toLocaleTimeString('ro-RO', { hour12: false }),
          reasonRo: est.lastEventSummary?.reasonRo || 'Aplicat manual din estimarea autobuzelor',
          deltaSec: est.deltaFromCurrentSec,
          confidence: est.confidence,
        },
      }));
    },
    [estimateInt1, estimateInt2]
  );

  const resetBusEstimator = useCallback((intId) => {
    const s = simRef.current;
    if (intId === 'int1') {
      const key = `${s.int1Phases.join(',')}_${s.int1Yellow}`;
      estimatorInt1Ref.current = {
        key,
        est: createCycleEstimator('int1', s.int1Phases, s.int1Yellow),
      };
      setEstimateInt1State({ ...EMPTY_ESTIMATE, key });
    } else {
      const key = `${s.int2Phases.join(',')}_${s.int2Yellow}`;
      estimatorInt2Ref.current = {
        key,
        est: createCycleEstimator('int2', s.int2Phases, s.int2Yellow),
      };
      setEstimateInt2State({ ...EMPTY_ESTIMATE, key });
    }
    setRecentEvents((prev) => prev.filter((e) => e.intId !== intId));
  }, []);

  const resetCitySignal = useCallback(
    (signalId) => {
      cityEventsBySignalRef.current.delete(signalId);
      cityEstimatesRef.current.delete(signalId);
      const nowMs = Date.now();
      const { nextList } = buildCitySignalsSnapshot(nowMs, new Set([signalId]));
      setCitySignals(nextList);

      const obj = {};
      for (const [id, evArr] of cityEventsBySignalRef.current.entries()) {
        if (evArr.length > 0) obj[id] = evArr;
      }
      Storage.setItem(Storage.KEYS.CITY_SIGNAL_EVENTS, obj);
    },
    [buildCitySignalsSnapshot]
  );

  const setCalibratorUrl = useCallback((url) => {
    setCalibratorUrlState(url);
    Storage.setItem(Storage.KEYS.CALIBRATOR_URL, url);
  }, []);

  const mergeImportedBundle = useCallback(
    (bundle) => {
      if (!bundle || typeof bundle !== 'object' || !bundle.eventsBySignal) {
        throw new Error('Format JSON invalid (lipsește eventsBySignal).');
      }
      const nowMs = Date.now();
      const cutoff = nowMs - 6 * 3600 * 1000;
      const validIds = new Set(CITY_SIGNALS.map((s) => s.id));
      const dirty = new Set();
      let importedEvents = 0;

      for (const [sigId, incomingArr] of Object.entries(bundle.eventsBySignal)) {
        if (!validIds.has(sigId) || !Array.isArray(incomingArr)) continue;
        const existing = cityEventsBySignalRef.current.get(sigId) || [];
        const seen = new Set(
          existing.map((e) => `${e.tsMs}|${e.type}|${e.headingDeg}|${e.route || ''}`)
        );
        const merged = existing.filter((e) => e && typeof e.tsMs === 'number' && e.tsMs >= cutoff);

        for (const ev of incomingArr) {
          if (!ev || typeof ev.tsMs !== 'number' || ev.tsMs < cutoff) continue;
          const key = `${ev.tsMs}|${ev.type}|${ev.headingDeg}|${ev.route || ''}`;
          if (seen.has(key)) continue;
          seen.add(key);
          merged.push(ev);
          importedEvents++;
        }

        merged.sort((a, b) => a.tsMs - b.tsMs);
        const trimmed = merged.slice(-250);
        if (trimmed.length > 0) {
          cityEventsBySignalRef.current.set(sigId, trimmed);
          dirty.add(sigId);
        }
      }

      const { nextList } = buildCitySignalsSnapshot(nowMs, dirty);
      setCitySignals(nextList);

      const obj = {};
      let activeSignalsCount = 0;
      let totalStoredEvents = 0;
      for (const [id, evArr] of cityEventsBySignalRef.current.entries()) {
        if (evArr.length > 0) {
          obj[id] = evArr;
          activeSignalsCount++;
          totalStoredEvents += evArr.length;
        }
      }
      Storage.setItem(Storage.KEYS.CITY_SIGNAL_EVENTS, obj);

      const info = {
        timeStr: new Date(nowMs).toLocaleTimeString('ro-RO', { hour12: false }),
        signalsCount: activeSignalsCount,
        totalEvents: totalStoredEvents,
        addedEvents: importedEvents,
      };
      setLastSyncInfo(info);
      Storage.setItem(Storage.KEYS.LAST_CALIBRATOR_SYNC, info);
      return info;
    },
    [buildCitySignalsSnapshot]
  );

  const syncFromLocalCalibrator = useCallback(
    async (overrideUrl) => {
      const rawUrl = String(overrideUrl ?? calibratorUrl ?? '').trim();
      if (!rawUrl) {
        setSyncStatus({
          loading: false,
          error: 'Introdu adresa IP a laptopului (ex. http://192.168.1.50:3333).',
          message: null,
        });
        return false;
      }

      let base = rawUrl.replace(/\/+$/, '');
      if (!/^https?:\/\//i.test(base)) {
        base = `http://${base}`;
      }
      setCalibratorUrl(base);
      setSyncStatus({ loading: true, error: null, message: null });

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);

      try {
        const resp = await fetch(`${base}/api/sync-bundle?windowHours=6`, {
          method: 'GET',
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!resp.ok) {
          throw new Error(`Serverul a răspuns HTTP ${resp.status}`);
        }
        const json = await resp.json();
        const info = mergeImportedBundle(json);
        setSyncStatus({
          loading: false,
          error: null,
          message: `Încărcate ${info.signalsCount} semafoare (${info.totalEvents} obs, +${info.addedEvents} noi).`,
        });
        return true;
      } catch (err) {
        const msg =
          err?.name === 'AbortError'
            ? 'Timeout: nu mă pot conecta la calibrator. Verifică Wi-Fi și portul 3333.'
            : `Conexiune eșuată: ${err?.message || err}`;
        setSyncStatus({ loading: false, error: msg, message: null });
        return false;
      } finally {
        clearTimeout(timer);
      }
    },
    [calibratorUrl, setCalibratorUrl, mergeImportedBundle]
  );

  const importLocalBundleJson = useCallback(
    (jsonText) => {
      try {
        const parsed = JSON.parse(String(jsonText || '').trim());
        const info = mergeImportedBundle(parsed);
        setSyncStatus({
          loading: false,
          error: null,
          message: `Import JSON reușit: ${info.signalsCount} semafoare (${info.totalEvents} obs).`,
        });
        return true;
      } catch (err) {
        setSyncStatus({
          loading: false,
          error: `JSON invalid: ${err?.message || err}`,
          message: null,
        });
        return false;
      }
    },
    [mergeImportedBundle]
  );

  return {
    autoSyncEnabled,
    setAutoSyncEnabled,
    isPolling,
    totalLiveBuses,
    lastFetchMs,
    fetchError,
    nearbyInt1,
    nearbyInt2,
    allLiveBuses,
    estimateInt1,
    estimateInt2,
    recentEvents,
    lastAutoApplyInfo,
    citySignals,
    calibratorUrl,
    setCalibratorUrl,
    lastSyncInfo,
    syncStatus,
    forceRefreshNow: fetchAndProcess,
    applyManualBusEstimate,
    resetBusEstimator,
    resetCitySignal,
    syncFromLocalCalibrator,
    importLocalBundleJson,
  };
}
