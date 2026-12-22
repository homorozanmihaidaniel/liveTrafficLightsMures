// Frontend dashboard pentru Semafor Calibrator (Târgu Mureș)

(function () {
  const state = {
    windowHours: 6,
    filter: 'all',
    search: '',
    selectedSignalId: null,
    selectedApproachId: null,
    showStops: false,
    addMode: false,
    signals: [],
    buses: [],
    stops: [],
    detail: null,
    errorPlotPoints: [],
    errorHoverIdx: null,
    modalMode: null, // 'add' | 'edit'
    modalLatLng: null,
  };

  // Elemente DOM
  const elLiveDot = document.getElementById('liveDot');
  const elStatusLine = document.getElementById('statusLine');
  const elWindowSelect = document.getElementById('windowSelect');
  const elSearchInput = document.getElementById('searchInput');
  const elFilterPills = document.getElementById('filterPills');
  const elStatsStrip = document.getElementById('statsStrip');
  const elSignalList = document.getElementById('signalList');
  const elTickerText = document.getElementById('tickerText');

  const elBtnToggleTheme = document.getElementById('btnToggleTheme');
  const elBtnToggleStops = document.getElementById('btnToggleStops');
  const elBtnAddMode = document.getElementById('btnAddMode');
  const elBtnCancelAdd = document.getElementById('btnCancelAdd');
  const elAddBanner = document.getElementById('addBanner');
  const elBtnRefreshOsm = document.getElementById('btnRefreshOsm');
  const elBtnExport = document.getElementById('btnExport');

  const elEmptyInspector = document.getElementById('emptyInspector');
  const elInspectorContent = document.getElementById('inspectorContent');
  const elInspBadges = document.getElementById('inspBadges');
  const elInspTitle = document.getElementById('inspTitle');
  const elInspCoords = document.getElementById('inspCoords');
  const elBtnEditSignal = document.getElementById('btnEditSignal');
  const elBtnResetSignal = document.getElementById('btnResetSignal');
  const elBtnDeleteSignal = document.getElementById('btnDeleteSignal');

  const elKpiCycle = document.getElementById('kpiCycle');
  const elKpiCycleSub = document.getElementById('kpiCycleSub');
  const elKpiConf = document.getElementById('kpiConf');
  const elKpiStatus = document.getElementById('kpiStatus');
  const elKpiEvents = document.getElementById('kpiEvents');
  const elKpiBreakdown = document.getElementById('kpiBreakdown');
  const elKpiCandidates = document.getElementById('kpiCandidates');
  const elKpiZScore = document.getElementById('kpiZScore');

  const elApproachSelect = document.getElementById('approachSelect');
  const elClockCanvas = document.getElementById('clockCanvas');
  const elSpectrumCanvas = document.getElementById('spectrumCanvas');
  const elErrorCanvas = document.getElementById('errorCanvas');
  const elErrorTrendBadge = document.getElementById('errorTrendBadge');
  const elErrorLegend = document.getElementById('errorLegend');
  const elErrorTooltip = document.getElementById('errorTooltip');
  const elApproachesList = document.getElementById('approachesList');
  const elEventsTable = document.getElementById('eventsTable');

  const elModal = document.getElementById('signalModal');
  const elModalTitle = document.getElementById('modalTitle');
  const elModalForm = document.getElementById('modalForm');
  const elModalName = document.getElementById('modalName');
  const elModalRefT = document.getElementById('modalRefT');
  const elModalCoordsText = document.getElementById('modalCoordsText');
  const elBtnModalCancel = document.getElementById('btnModalCancel');

  // Hartă Leaflet centrată pe Târgu Mureș (OpenStreetMap fără API key + mod dark CSS + fallback Esri)
  const mapEl = document.getElementById('map');
  mapEl.classList.add('dark-tiles');
  const map = L.map('map', { zoomControl: true }).setView([46.5445, 24.5625], 14);
  const osmBase = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 19,
  }).addTo(map);
  const esriFallback = L.tileLayer(
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    { attribution: '&copy; Esri, OpenStreetMap', maxZoom: 19 }
  );
  let osmErrCount = 0;
  osmBase.on('tileerror', () => {
    osmErrCount++;
    if (osmErrCount >= 4 && !map.hasLayer(esriFallback)) {
      map.removeLayer(osmBase);
      esriFallback.addTo(map);
    }
  });

  const roadLayer = L.layerGroup().addTo(map);
  const signalLayer = L.layerGroup().addTo(map);
  const busLayer = L.layerGroup().addTo(map);
  const stopsLayer = L.layerGroup();

  const signalMarkers = new Map();
  const roadApproachStore = new Map(); // key: `${sigId}_${appId}` -> { halo, core, meta }
  const busStore = new Map(); // vehicleId -> { marker, startLat, startLon, targetLat, targetLon, animStartMs, animDurMs, sigKey, data }
  let greenWaveLine = null;
  let stopsRendered = false;

  // Geometrii reale de drum pentru intersecțiile de referință (identice cu aplicația de telefon)
  const REF_ARM_GEOMS = {
    ref_int1: [
      {
        id: 'east',
        label: 'Est (Piața Petőfi / N. Iorga)',
        headingDeg: 290,
        headingTol: 55,
        coords: [[46.54621, 24.56471], [46.54625, 24.56420], [46.546417, 24.563583]],
      },
      {
        id: 'south',
        label: 'Sud (Piața Trandafirilor / Catedrală)',
        headingDeg: 30,
        headingTol: 60,
        coords: [[46.54573, 24.56338], [46.54594, 24.56367], [46.54615, 24.56379], [46.546417, 24.563583]],
      },
      {
        id: 'west',
        label: 'Vest (Str. Călărașilor)',
        headingDeg: 115,
        headingTol: 55,
        coords: [[46.546864, 24.56246], [46.546634, 24.562983], [46.546581, 24.563096], [46.546472, 24.563353], [46.546417, 24.563583]],
      },
      {
        id: 'north',
        label: 'Nord (Str. Revoluției)',
        headingDeg: 205,
        headingTol: 55,
        coords: [[46.54742, 24.56410], [46.54697, 24.56374], [46.54654, 24.56341], [46.546417, 24.563583]],
      },
    ],
    ref_int2: [
      {
        id: 'east',
        label: 'Est (Str. Nicolae Iorga)',
        headingDeg: 250,
        headingTol: 55,
        coords: [[46.54684, 24.56995], [46.54663, 24.56928], [46.546472, 24.568722]],
      },
      {
        id: 'south',
        label: 'Sud (Str. Al. Papiu Ilarian)',
        headingDeg: 345,
        headingTol: 55,
        coords: [[46.54565, 24.56938], [46.54614, 24.56898], [46.546472, 24.568722]],
      },
      {
        id: 'west',
        label: 'Vest (Str. Bernády György)',
        headingDeg: 70,
        headingTol: 55,
        coords: [[46.54616, 24.56775], [46.54628, 24.56824], [46.546472, 24.568722]],
      },
    ],
  };

  function angularDiffDeg(a, b) {
    let d = (((a - b) % 360) + 360) % 360;
    if (d > 180) d -= 360;
    return d;
  }

  function offsetLatLon(lat, lon, bearingDeg, distMeters) {
    const rad = (bearingDeg * Math.PI) / 180;
    const dLat = (Math.cos(rad) * distMeters) / 111320;
    const dLon = (Math.sin(rad) * distMeters) / (111320 * Math.cos((lat * Math.PI) / 180));
    return [lat + dLat, lon + dLon];
  }

  /**
   * Calculează coordonatele liniei de acces (56m înainte de semafor, decalată cu 3.6m pe sensul de mers
   * pe dreapta, astfel încât sensurile opuse să apară ca două benzi paralele curate).
   */
  function buildApproachCoords(sig, headingDeg) {
    const upstreamBearing = (headingDeg + 180) % 360;
    const rightSideBearing = (headingDeg + 90) % 360;
    // Deplasare laterală 3.6m spre dreapta (sensul legal de mers)
    const [stopLat, stopLon] = offsetLatLon(sig.lat, sig.lon, rightSideBearing, 3.6);
    const [endLat, endLon] = offsetLatLon(stopLat, stopLon, upstreamBearing, 6);
    const [startLat, startLon] = offsetLatLon(stopLat, stopLon, upstreamBearing, 58);
    return [
      [startLat, startLon],
      [endLat, endLon],
    ];
  }

  function computeLiveState(T, greenStartSec, greenDurationSec, nowMs) {
    if (!T || T <= 0 || greenStartSec === null || greenDurationSec === null) {
      return { state: 'LEARNING', remainingSec: null };
    }
    const cyclePos = (((nowMs / 1000) % T) + T) % T;
    const elapsed = (((cyclePos - greenStartSec) % T) + T) % T;
    const yellowSec = Math.min(4, Math.max(2, Math.round(greenDurationSec * 0.12)));
    if (elapsed < Math.max(1, greenDurationSec - yellowSec)) {
      return { state: 'GREEN', remainingSec: Math.ceil(greenDurationSec - yellowSec - elapsed) };
    }
    if (elapsed < greenDurationSec) {
      return { state: 'YELLOW', remainingSec: Math.ceil(greenDurationSec - elapsed) };
    }
    return { state: 'RED', remainingSec: Math.ceil(T - elapsed) };
  }

  function applyRoadStyle(entry, nowMs) {
    const { halo, core, meta } = entry;
    const live = computeLiveState(meta.bestT, meta.greenStartSec, meta.greenDurationSec, nowMs);
    const isSel = meta.sigId === state.selectedSignalId;

    if (live.state === 'GREEN') {
      halo.setStyle({ color: '#22c55e', weight: isSel ? 17 : 13, opacity: isSel ? 0.38 : 0.28, dashArray: null });
      core.setStyle({ color: '#22c55e', weight: isSel ? 7.5 : 5.5, opacity: 0.96, dashArray: null });
    } else if (live.state === 'YELLOW') {
      halo.setStyle({ color: '#f59e0b', weight: isSel ? 15 : 11, opacity: 0.30, dashArray: null });
      core.setStyle({ color: '#f59e0b', weight: isSel ? 6.5 : 5, opacity: 0.92, dashArray: null });
    } else if (live.state === 'RED') {
      halo.setStyle({ color: '#ef4444', weight: isSel ? 11 : 8, opacity: isSel ? 0.20 : 0.11, dashArray: null });
      core.setStyle({ color: '#ef4444', weight: isSel ? 5 : 4, opacity: isSel ? 0.72 : 0.48, dashArray: null });
    } else {
      halo.setStyle({ opacity: 0 });
      core.setStyle({ color: '#38bdf8', weight: isSel ? 4.5 : 3.2, opacity: 0.48, dashArray: '5 7' });
    }

    const stateRo =
      live.state === 'GREEN'
        ? `VERDE ~${live.remainingSec}s`
        : live.state === 'YELLOW'
          ? `GALBEN ~${live.remainingSec}s`
          : live.state === 'RED'
            ? `ROȘU ~${live.remainingSec}s`
            : 'Încă colectează';

    const tooltipKey = `${stateRo}|${meta.bestT}|${meta.greenDurationSec}|${meta.isDeduced}`;
    if (entry.lastTooltip !== tooltipKey) {
      entry.lastTooltip = tooltipKey;
      const deducedNote = meta.isDeduced ? ' · dedus (0 obs autobuze)' : '';
      const durInfo =
        meta.greenDurationSec !== null
          ? `<br/>Ciclu ${meta.bestT}s · Verde ${meta.greenDurationSec}s · Roșu ${meta.redDurationSec}s${deducedNote}`
          : `<br/>Observații: ${meta.totalObs}`;
      core.setTooltipContent(`<strong>${escapeHtml(meta.sigName)}</strong><br/>${escapeHtml(meta.label)}: <b>${stateRo}</b>${durInfo}`);
    }
  }

  function findUncoveredPhaseSlot(T, occupiedWindows) {
    if (!T || T <= 0 || occupiedWindows.length === 0) return null;
    const len = Math.max(1, Math.round(T));
    const covered = new Uint8Array(len);
    for (const w of occupiedWindows) {
      const s = Math.floor(w.start);
      const d = Math.max(1, Math.round(w.dur));
      for (let k = 0; k < d; k++) {
        covered[((s + k) % len + len) % len] = 1;
      }
    }

    // Căutăm cel mai lung interval continuu de 0 pe cercul [0..len)
    let bestStart = 0;
    let bestLen = 0;
    let curStart = 0;
    let curLen = 0;
    for (let i = 0; i < len * 2; i++) {
      if (covered[i % len] === 0) {
        if (curLen === 0) curStart = i % len;
        curLen++;
        if (curLen > bestLen && curLen <= len) {
          bestLen = curLen;
          bestStart = curStart;
        }
      } else {
        curLen = 0;
      }
    }
    if (bestLen < 6) return null;
    const greenDur = Math.min(bestLen, Math.max(8, Math.round(len * 0.28)));
    return {
      greenStartSec: bestStart,
      greenDurationSec: greenDur,
      redDurationSec: Math.max(0, len - greenDur),
    };
  }

  function upsertRoadSegment(seen, key, sig, coords, meta, nowMs) {
    seen.add(key);
    let entry = roadApproachStore.get(key);
    if (!entry) {
      const halo = L.polyline(coords, {
        color: '#ef4444',
        weight: 12,
        opacity: 0,
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false,
      }).addTo(roadLayer);
      const core = L.polyline(coords, {
        color: '#ef4444',
        weight: 4,
        opacity: 0.45,
        lineCap: 'round',
        lineJoin: 'round',
        interactive: true,
      })
        .bindTooltip('', { sticky: true })
        .addTo(roadLayer);
      core.on('click', () => {
        if (!state.addMode) selectSignal(sig.id, false);
      });
      entry = { halo, core, meta, lastTooltip: '' };
      roadApproachStore.set(key, entry);
    } else {
      entry.halo.setLatLngs(coords);
      entry.core.setLatLngs(coords);
      entry.meta = meta;
    }
    applyRoadStyle(entry, nowMs);
  }

  function renderMapApproachRoads() {
    const seen = new Set();
    const nowMs = Date.now();

    // Coridor Unda Verde între Intersecția 1 și Intersecția 2 (ca în aplicația de telefon)
    const ref1 = state.signals.find((s) => s.id === 'ref_int1');
    const ref2 = state.signals.find((s) => s.id === 'ref_int2');
    if (ref1 && ref2) {
      const lineCoords = [[ref2.lat, ref2.lon], [ref1.lat, ref1.lon]];
      if (!greenWaveLine) {
        greenWaveLine = L.polyline(lineCoords, {
          color: '#38bdf8',
          weight: 2.5,
          opacity: 0.35,
          dashArray: '6 8',
          interactive: false,
        }).addTo(roadLayer);
      } else {
        greenWaveLine.setLatLngs(lineCoords);
      }
    }

    for (const sig of state.signals) {
      const est = sig.estimate;
      const apps = est.topApproaches || [];
      const refGeoms = REF_ARM_GEOMS[sig.id];

      if (refGeoms) {
        // Pentru intersecțiile de referință, desenăm întotdeauna TOATE brațele reale (ca în app)
        const matchedAppByArm = new Map();
        for (const arm of refGeoms) {
          let bestApp = null;
          let bestScore = -1;
          for (const app of apps) {
            if (typeof app.headingDeg !== 'number' || !Number.isFinite(app.headingDeg)) continue;
            const diff = Math.abs(angularDiffDeg(app.headingDeg, arm.headingDeg));
            if (diff > arm.headingTol) continue;
            const score = (app.greenStartSec !== null ? 1000 : 0) + (app.counts?.total || 0) - diff * 0.05;
            if (score > bestScore) {
              bestScore = score;
              bestApp = app;
            }
          }
          if (bestApp) matchedAppByArm.set(arm.id, bestApp);
        }

        const occupied = [];
        for (const app of matchedAppByArm.values()) {
          if (app.greenStartSec !== null && app.greenDurationSec !== null) {
            occupied.push({ start: app.greenStartSec, dur: app.greenDurationSec });
          }
        }

        for (const arm of refGeoms) {
          const matched = matchedAppByArm.get(arm.id);
          let greenStartSec = matched?.greenStartSec ?? null;
          let greenDurationSec = matched?.greenDurationSec ?? null;
          let redDurationSec = matched?.redDurationSec ?? null;
          let isDeduced = false;

          if (greenStartSec === null && est.bestT && occupied.length > 0) {
            const slot = findUncoveredPhaseSlot(est.bestT, occupied);
            if (slot) {
              greenStartSec = slot.greenStartSec;
              greenDurationSec = slot.greenDurationSec;
              redDurationSec = slot.redDurationSec;
              occupied.push({ start: greenStartSec, dur: greenDurationSec });
              isDeduced = true;
            }
          }

          upsertRoadSegment(
            seen,
            `${sig.id}_${arm.id}`,
            sig,
            arm.coords,
            {
              sigId: sig.id,
              sigName: sig.name,
              label: arm.label,
              bestT: est.bestT,
              greenStartSec,
              greenDurationSec,
              redDurationSec,
              totalObs: matched?.counts?.total || 0,
              isDeduced,
            },
            nowMs
          );
        }
        continue;
      }

      for (const app of apps) {
        if (typeof app.headingDeg !== 'number' || !Number.isFinite(app.headingDeg)) continue;
        const coords = buildApproachCoords(sig, app.headingDeg);
        upsertRoadSegment(
          seen,
          `${sig.id}_${app.id}`,
          sig,
          coords,
          {
            sigId: sig.id,
            sigName: sig.name,
            label: app.label,
            bestT: est.bestT,
            greenStartSec: app.greenStartSec,
            greenDurationSec: app.greenDurationSec,
            redDurationSec: app.redDurationSec,
            totalObs: app.counts?.total || 0,
            isDeduced: false,
          },
          nowMs
        );
      }
    }

    for (const [key, entry] of roadApproachStore.entries()) {
      if (!seen.has(key)) {
        roadLayer.removeLayer(entry.halo);
        roadLayer.removeLayer(entry.core);
        roadApproachStore.delete(key);
      }
    }
  }

  function tickRoadSignals() {
    const nowMs = Date.now();
    for (const entry of roadApproachStore.values()) {
      if (entry.meta.bestT) {
        applyRoadStyle(entry, nowMs);
      }
    }
  }

  function statusColor(status) {
    if (status === 'calibrated') return '#22c55e';
    if (status === 'preliminary') return '#38bdf8';
    if (status === 'collecting') return '#f59e0b';
    return '#64748b';
  }

  function statusLabelRo(status) {
    if (status === 'calibrated') return 'Calibrat';
    if (status === 'preliminary') return 'Preliminar';
    if (status === 'collecting') return 'Colectează';
    return 'Fără date';
  }

  function formatUptime(sec) {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
  }

  function formatTime(ms) {
    return new Date(ms).toLocaleTimeString('ro-RO', { hour12: false });
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // Randare markere semafoare pe hartă
  function renderMapSignals() {
    const seen = new Set();
    for (const sig of state.signals) {
      seen.add(sig.id);
      const est = sig.estimate;
      const isSel = sig.id === state.selectedSignalId;
      const color = statusColor(est.status);
      const label = est.bestT ? `${est.bestT}s` : sig.source === 'reference' ? 'REF' : '';
      const width = label ? Math.max(30, label.length * 7 + 12) : 16;
      const height = label ? 22 : 16;

      const icon = L.divIcon({
        className: '',
        html: `<div class="sig-marker ${isSel ? 'selected' : ''}" style="width:${width}px;height:${height}px;background:${color};">${escapeHtml(label)}</div>`,
        iconSize: [width, height],
        iconAnchor: [width / 2, height / 2],
      });

      let marker = signalMarkers.get(sig.id);
      if (!marker) {
        marker = L.marker([sig.lat, sig.lon], { icon, zIndexOffset: isSel ? 900 : est.bestT ? 500 : 100 });
        marker.on('click', () => {
          if (state.addMode) return;
          selectSignal(sig.id, false);
        });
        marker.addTo(signalLayer);
        signalMarkers.set(sig.id, marker);
      } else {
        marker.setLatLng([sig.lat, sig.lon]);
        marker.setIcon(icon);
        marker.setZIndexOffset(isSel ? 900 : est.bestT ? 500 : 100);
      }
      marker.bindTooltip(
        `<strong>${escapeHtml(sig.name)}</strong><br/>` +
          (est.bestT
            ? `Ciclu estimat: <b>${est.bestT}s</b> (${est.confidence}%)`
            : `Evenimente: ${est.totalEvents}`),
        { direction: 'top', offset: [0, -10] }
      );
    }

    for (const [id, marker] of signalMarkers.entries()) {
      if (!seen.has(id)) {
        signalLayer.removeLayer(marker);
        signalMarkers.delete(id);
      }
    }
  }

  function getBusAccentColor(bus) {
    if (bus.busStatus === 'GREEN') return '#22c55e';
    if (bus.busStatus === 'RED') return '#ef4444';
    if (bus.busStatus === 'BUS_STOP') return '#f59e0b';
    return '#38bdf8';
  }

  function makeBusHtml(bus) {
    const cssRot = typeof bus.headingDeg === 'number' && Number.isFinite(bus.headingDeg) ? bus.headingDeg - 90 : 0;
    const accent = getBusAccentColor(bus);
    const bodyColor = bus.nearSignalName ? '#0284c7' : '#1d4ed8';
    const isMoving = (bus.speedKmh || 0) >= 4;
    const beam = isMoving
      ? '<polygon points="36,10 50,4 50,24 36,18" fill="#fef08a" fill-opacity="0.30"/>'
      : '';
    const route = escapeHtml(String(bus.route || '?').slice(0, 4));

    return (
      '<div class="bus-wrap">' +
        '<div class="bus-badge" style="border-color:' + accent + '">L' + route + '</div>' +
        '<svg class="bus-svg" width="38" height="20" viewBox="0 0 52 28" style="transform: rotate(' + cssRot.toFixed(1) + 'deg)">' +
          beam +
          '<rect x="2" y="4" width="38" height="20" rx="5" fill="' + bodyColor + '" stroke="' + accent + '" stroke-width="2"/>' +
          '<rect x="4" y="6" width="34" height="16" rx="4" fill="#0f172a"/>' +
          '<path d="M31,6.5 L36.5,7.5 Q38.5,14 36.5,20.5 L31,21.5 Z" fill="#1e293b" stroke="#38bdf8" stroke-width="0.7"/>' +
          '<rect x="7" y="7.5" width="24" height="13" rx="2.5" fill="#f1f5f9"/>' +
          '<rect x="20" y="9.5" width="8" height="9" rx="1.5" fill="#cbd5e1" stroke="#64748b" stroke-width="0.6"/>' +
          '<rect x="9" y="10" width="7" height="8" rx="1.2" fill="#cbd5e1" stroke="#64748b" stroke-width="0.6"/>' +
          '<circle cx="38" cy="8.5" r="1.4" fill="#fef08a"/>' +
          '<circle cx="38" cy="19.5" r="1.4" fill="#fef08a"/>' +
          '<circle cx="3.2" cy="8.5" r="1.4" fill="#ef4444"/>' +
          '<circle cx="3.2" cy="19.5" r="1.4" fill="#ef4444"/>' +
        '</svg>' +
      '</div>'
    );
  }

  function makeBusTooltipHtml(b) {
    const statusRo =
      b.busStatus === 'GREEN'
        ? `Trece pe VERDE (${escapeHtml(b.nearSignalName || '')})`
        : b.busStatus === 'RED'
          ? `Oprit la ROȘU (${escapeHtml(b.nearSignalName || '')})`
          : b.busStatus === 'BUS_STOP'
            ? `În stația ${escapeHtml(b.nearStopName || 'GTFS')} (ignorat)`
            : b.isStationary
              ? 'Staționar'
              : 'În circulație';
    return (
      `Autobuz <b>L${escapeHtml(b.route)}</b> (${escapeHtml(b.vehicleId)})<br/>` +
      `${Math.round(b.speedKmh || 0)} km/h · ${statusRo}`
    );
  }

  // Randare autobuze live cu SVG orientat + interpolare lină
  function renderMapBuses() {
    const now = Date.now();
    const seen = new Set();

    for (const b of state.buses) {
      seen.add(b.vehicleId);
      const existing = busStore.get(b.vehicleId);
      const sigKey = `${b.route}|${Math.round((b.headingDeg || 0) / 5)}|${b.busStatus}|${(b.speedKmh || 0) >= 4}`;

      if (!existing) {
        const icon = L.divIcon({
          className: '',
          html: makeBusHtml(b),
          iconSize: [44, 44],
          iconAnchor: [22, 22],
        });
        const marker = L.marker([b.lat, b.lon], {
          icon,
          zIndexOffset: b.nearSignalName ? 700 : 400,
          interactive: true,
        })
          .bindTooltip(makeBusTooltipHtml(b), { direction: 'top', offset: [0, -14] })
          .addTo(busLayer);

        busStore.set(b.vehicleId, {
          marker,
          data: b,
          startLat: b.prevLat || b.lat,
          startLon: b.prevLon || b.lon,
          targetLat: b.lat,
          targetLon: b.lon,
          animStartMs: now,
          animDurMs: 2800,
          sigKey,
        });
      } else {
        const curPos = existing.marker.getLatLng();
        const moved = Math.abs(existing.targetLat - b.lat) > 1e-6 || Math.abs(existing.targetLon - b.lon) > 1e-6;
        if (moved) {
          existing.startLat = curPos.lat;
          existing.startLon = curPos.lng;
          existing.targetLat = b.lat;
          existing.targetLon = b.lon;
          existing.animStartMs = now;
        }
        existing.data = b;
        existing.marker.setTooltipContent(makeBusTooltipHtml(b));

        if (sigKey !== existing.sigKey) {
          existing.sigKey = sigKey;
          existing.marker.setIcon(
            L.divIcon({
              className: '',
              html: makeBusHtml(b),
              iconSize: [44, 44],
              iconAnchor: [22, 22],
            })
          );
          existing.marker.setZIndexOffset(b.nearSignalName ? 700 : 400);
        }
      }
    }

    for (const [id, item] of busStore.entries()) {
      if (!seen.has(id)) {
        busLayer.removeLayer(item.marker);
        busStore.delete(id);
      }
    }
  }

  // Buclă fluidă ~30fps pentru deplasarea autobuzelor pe hartă
  function animateBusesLoop() {
    const now = Date.now();
    for (const item of busStore.values()) {
      const t = Math.min(1, Math.max(0, (now - item.animStartMs) / item.animDurMs));
      if (t < 1) {
        const lat = item.startLat + (item.targetLat - item.startLat) * t;
        const lon = item.startLon + (item.targetLon - item.startLon) * t;
        item.marker.setLatLng([lat, lon]);
      } else {
        item.marker.setLatLng([item.targetLat, item.targetLon]);
      }
    }
    window.requestAnimationFrame(animateBusesLoop);
  }
  window.requestAnimationFrame(animateBusesLoop);

  function renderStopsIfNeeded() {
    if (!state.showStops) {
      if (map.hasLayer(stopsLayer)) map.removeLayer(stopsLayer);
      return;
    }
    if (!stopsRendered && state.stops.length > 0) {
      stopsLayer.clearLayers();
      for (const s of state.stops) {
        const icon = L.divIcon({
          className: '',
          iconSize: [15, 15],
          iconAnchor: [7.5, 7.5],
          html: '<div class="stop-dot">S</div>',
        });
        L.marker([s.lat, s.lon], { icon, zIndexOffset: 200 })
          .bindTooltip(`Stație GTFS: ${escapeHtml(s.name)} (#${escapeHtml(s.id)})`)
          .addTo(stopsLayer);
      }
      stopsRendered = true;
    }
    if (!map.hasLayer(stopsLayer)) stopsLayer.addTo(map);
  }

  // Randare listă stânga
  function renderSignalList() {
    const q = state.search.trim().toLowerCase();
    const filtered = state.signals.filter((s) => {
      if (state.filter === 'active' && s.estimate.totalEvents === 0) return false;
      if (state.filter === 'calibrated' && s.estimate.status !== 'calibrated' && s.estimate.status !== 'preliminary') {
        return false;
      }
      if (state.filter === 'reference' && s.source !== 'reference' && !s.refCycleSec) return false;
      if (q && !s.name.toLowerCase().includes(q)) return false;
      return true;
    });

    // Sortăm: referință + calibrate + cele mai active primele
    filtered.sort((a, b) => {
      const score = (x) =>
        (x.estimate.status === 'calibrated' ? 3000 : x.estimate.status === 'preliminary' ? 2000 : 0) +
        (x.source === 'reference' ? 500 : 0) +
        x.estimate.confidence * 5 +
        x.estimate.totalEvents;
      const diff = score(b) - score(a);
      return diff !== 0 ? diff : a.name.localeCompare(b.name, 'ro');
    });

    elSignalList.innerHTML = filtered
      .map((sig) => {
        const est = sig.estimate;
        const selCls = sig.id === state.selectedSignalId ? 'selected' : '';
        const pillText = est.bestT ? `${est.bestT}s · ${est.confidence}%` : statusLabelRo(est.status);
        const refText = sig.refCycleSec ? `<span class="ref-tag">Ref ${sig.refCycleSec}s</span>` : '';
        return `
          <div class="signal-item ${selCls}" data-id="${escapeHtml(sig.id)}">
            <div class="sig-row-top">
              <div class="sig-name">${escapeHtml(sig.name)}</div>
              <span class="sig-cycle-pill status-${est.status}">${escapeHtml(pillText)}</span>
            </div>
            <div class="sig-row-meta">
              <span>▶ ${est.counts.queueRelease} · 🟢 ${est.counts.crossingGreen} · 🔴 ${est.counts.stoppedRed}</span>
              ${refText || `<span>${est.approachesCount} dir.</span>`}
            </div>
          </div>
        `;
      })
      .join('');

    for (const item of elSignalList.querySelectorAll('.signal-item')) {
      item.addEventListener('click', () => {
        selectSignal(item.dataset.id, true);
      });
    }
  }

  // Randare inspector dreapta
  function renderInspector() {
    if (!state.detail) {
      elEmptyInspector.classList.remove('hidden');
      elInspectorContent.classList.add('hidden');
      return;
    }

    elEmptyInspector.classList.add('hidden');
    elInspectorContent.classList.remove('hidden');

    const { signal, estimate, recentEvents } = state.detail;

    // Badges
    const badges = [];
    if (signal.source === 'reference') badges.push('<span class="badge badge-ref">Referință App</span>');
    else if (signal.source === 'custom') badges.push('<span class="badge badge-custom">Adăugat Manual</span>');
    else badges.push(`<span class="badge badge-osm">OSM · ${signal.osmNodeCount || 1} noduri</span>`);
    if (signal.isPedestrianOnly) badges.push('<span class="badge badge-custom">Trecere pietoni</span>');
    if (signal.refCycleSec) badges.push(`<span class="badge badge-ref">Ref: ${signal.refCycleSec}s</span>`);
    elInspBadges.innerHTML = badges.join('');

    elInspTitle.textContent = signal.name;
    elInspCoords.textContent = `${signal.lat.toFixed(5)}, ${signal.lon.toFixed(5)}${signal.refNote ? ' · ' + signal.refNote : ''}`;
    elBtnDeleteSignal.classList.toggle('hidden', signal.source !== 'custom');

    // KPI-uri
    elKpiCycle.textContent = estimate.bestT ? `${estimate.bestT}s` : '—';
    if (estimate.referenceComparison && estimate.bestT) {
      const err = estimate.referenceComparison.errorSec;
      const sign = err > 0 ? '+' : '';
      elKpiCycleSub.textContent = `față de ref ${estimate.referenceComparison.refCycleSec}s: ${sign}${err}s`;
    } else if (estimate.bestT) {
      const min = Math.floor(estimate.bestT / 60);
      const sec = estimate.bestT % 60;
      elKpiCycleSub.textContent = min > 0 ? `${min}m ${sec}s` : `${sec} secunde`;
    } else {
      elKpiCycleSub.textContent = 'necesită min. 6 evenimente';
    }

    elKpiConf.textContent = `${estimate.confidence}%`;
    elKpiConf.style.color = statusColor(estimate.status);
    elKpiStatus.textContent = statusLabelRo(estimate.status);

    elKpiEvents.textContent = String(estimate.totalEvents);
    elKpiBreakdown.textContent = `${estimate.counts.queueRelease} start · ${estimate.counts.crossingGreen} V · ${estimate.counts.stoppedRed} R`;

    if (estimate.topCandidates && estimate.topCandidates.length > 0) {
      elKpiCandidates.textContent = estimate.topCandidates.map((c) => `${c.T}s`).join(' / ');
      elKpiZScore.textContent = `Z-score vârf: ${estimate.peakZScore ?? '—'}`;
    } else {
      elKpiCandidates.textContent = '—';
      elKpiZScore.textContent = 'Z-score: —';
    }

    // Selector direcție pentru ceasul circular
    const apps = estimate.approaches || [];
    if (apps.length === 0) {
      elApproachSelect.innerHTML = '<option value="">Fără direcții</option>';
      state.selectedApproachId = null;
    } else {
      if (!apps.some((a) => a.id === state.selectedApproachId)) {
        state.selectedApproachId = apps[0].id;
      }
      elApproachSelect.innerHTML = apps
        .map(
          (a) =>
            `<option value="${escapeHtml(a.id)}" ${a.id === state.selectedApproachId ? 'selected' : ''}>${escapeHtml(a.label)} (${a.counts.total})</option>`
        )
        .join('');
    }

    // Lista direcții
    if (apps.length === 0) {
      elApproachesList.innerHTML =
        '<div style="color:var(--muted);font-size:11.5px;">Încă nu au trecut autobuze prin acest semafor în fereastra aleasă.</div>';
    } else {
      elApproachesList.innerHTML = apps
        .map((a) => {
          const liveTxt =
            a.live?.state && a.live.state !== 'UNKNOWN'
              ? `${a.live.state === 'GREEN' ? 'VERDE' : a.live.state === 'YELLOW' ? 'GALBEN' : 'ROȘU'} ~${a.live.remainingSec}s`
              : 'Încă învață';
          const routesTxt = a.routes?.length ? `Linii: ${a.routes.join(', ')}` : '';
          return `
            <div class="approach-card">
              <div class="approach-top">
                <span class="approach-dir">${escapeHtml(a.label)}</span>
                <span class="live-pill live-${a.live?.state || 'UNKNOWN'}">${escapeHtml(liveTxt)}</span>
              </div>
              <div class="approach-metrics">
                <span>Verde: <strong>${a.greenDurationSec !== null ? a.greenDurationSec + 's' : '—'}</strong></span>
                <span>Roșu: <strong>${a.redDurationSec !== null ? a.redDurationSec + 's' : '—'}</strong></span>
                <span>Așteptare max: <strong>${a.maxWaitSec !== null ? a.maxWaitSec + 's' : '—'}</strong></span>
                <span>Obs: <strong>${a.counts.total}</strong> (▶${a.counts.queueRelease} 🟢${a.counts.crossingGreen} 🔴${a.counts.stoppedRed})</span>
              </div>
              ${routesTxt ? `<div class="approach-metrics"><span>${escapeHtml(routesTxt)}</span></div>` : ''}
            </div>
          `;
        })
        .join('');
    }

    // Jurnal evenimente
    if (!recentEvents || recentEvents.length === 0) {
      elEventsTable.innerHTML = '<div style="color:var(--muted);font-size:11.5px;">Niciun eveniment înregistrat încă.</div>';
    } else {
      elEventsTable.innerHTML = recentEvents
        .slice(0, 25)
        .map((ev) => {
          const waitStr = ev.waitDurationSec
            ? ` · stat ${ev.waitDurationSec}s`
            : ev.waitSoFarSec
              ? ` · stă ${ev.waitSoFarSec}s`
              : '';
          return `
            <div class="ev-row">
              <span><strong>${formatTime(ev.tsMs)}</strong> · L${escapeHtml(ev.route)} · ${ev.headingDeg}° · ${ev.distMeters}m${escapeHtml(waitStr)}</span>
              <span class="ev-type ev-${ev.type}">${ev.type === 'QUEUE_RELEASE' ? 'START V' : ev.type === 'CROSSING_GREEN' ? 'VERDE' : 'ROȘU'}</span>
            </div>
          `;
        })
        .join('');
    }

    drawSpectrumCanvas(estimate, signal.refCycleSec);
    drawErrorCanvas(estimate, signal);
    drawClockCanvas();
  }

  function formatShortTime(ms) {
    return new Date(ms).toLocaleTimeString('ro-RO', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }

  function computeErrorTrend(history, hasRef) {
    if (!history || history.length < 3) {
      return { cls: 'trend-neutral', label: 'Se colectează...' };
    }
    const key = hasRef ? 'absRefErrorSec' : 'separationErrorPct';
    const unit = hasRef ? 's' : '%';
    const vals = history.map((p) => Number(p[key] ?? 0));
    const n = vals.length;
    const recentCount = n >= 8 ? 2 : 1;
    const baseStart = Math.max(0, n - recentCount - 4);
    const baseEnd = n - recentCount;

    const recentSlice = vals.slice(n - recentCount);
    const baseSlice = vals.slice(baseStart, baseEnd);
    const recentAvg = recentSlice.reduce((a, b) => a + b, 0) / recentSlice.length;
    const baseAvg = baseSlice.reduce((a, b) => a + b, 0) / Math.max(1, baseSlice.length);
    const delta = Math.round(recentAvg - baseAvg);
    const curr = Math.round(vals[n - 1]);

    if (delta <= -2) {
      return { cls: 'trend-down', label: `▼ Scade (${delta}${unit}) · ${curr}${unit}` };
    }
    if (delta >= 2) {
      return { cls: 'trend-up', label: `▲ Crește (+${delta}${unit}) · ${curr}${unit}` };
    }
    return { cls: 'trend-flat', label: `● Stabilă · ${curr}${unit}` };
  }

  function drawLineSeries(ctx, pts, color, lineWidth, dashed, fillStyle, baselineY) {
    if (pts.length === 0) return;
    ctx.save();
    if (dashed) ctx.setLineDash([4, 3]);
    ctx.beginPath();
    pts.forEach((p, idx) => {
      if (idx === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
    ctx.restore();

    if (fillStyle && pts.length >= 2) {
      ctx.save();
      ctx.beginPath();
      pts.forEach((p, idx) => {
        if (idx === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.lineTo(pts[pts.length - 1].x, baselineY);
      ctx.lineTo(pts[0].x, baselineY);
      ctx.closePath();
      ctx.fillStyle = fillStyle;
      ctx.fill();
      ctx.restore();
    }
  }

  // Grafic evoluție eroare în timp (pentru a vedea dacă eroarea scade sau crește)
  function drawErrorCanvas(estimate, signal) {
    const canvas = elErrorCanvas;
    const ctx = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    state.errorPlotPoints = [];
    elErrorTooltip.classList.add('hidden');

    if (estimate.errorHistory === undefined) {
      elErrorTrendBadge.className = 'trend-pill trend-neutral';
      elErrorTrendBadge.textContent = 'Repornește serverul';
      elErrorLegend.innerHTML = '';
      ctx.fillStyle = '#64748b';
      ctx.font = '11.5px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Repornește calibratorul (npm run calibrator) pentru date', W / 2, H / 2);
      return;
    }

    const history = estimate.errorHistory || [];
    const hasRef = Boolean(signal?.refCycleSec);
    const trend = computeErrorTrend(history, hasRef);
    elErrorTrendBadge.className = `trend-pill ${trend.cls}`;
    elErrorTrendBadge.textContent = trend.label;

    if (hasRef) {
      elErrorLegend.innerHTML = `
        <span><i class="ln-swatch ln-amber"></i> Eroare ciclu |T − ${signal.refCycleSec}s| (s)</span>
        <span><i class="ln-swatch ln-cyan"></i> Eroare fază V/R (%)</span>
      `;
    } else {
      elErrorLegend.innerHTML = `
        <span><i class="ln-swatch ln-amber"></i> Eroare separare (%)</span>
        <span><i class="ln-swatch ln-red"></i> Eroare fază V/R (%)</span>
      `;
    }

    if (history.length < 2) {
      ctx.fillStyle = '#64748b';
      ctx.font = '11.5px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Așteaptă mai multe evenimente pentru evoluția erorii', W / 2, H / 2);
      return;
    }

    const padL = 32;
    const padR = hasRef ? 30 : 12;
    const padT = 16;
    const padB = 22;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const baseY = padT + plotH;

    const primaryKey = hasRef ? 'absRefErrorSec' : 'separationErrorPct';
    const rawMax = Math.max(...history.map((p) => Number(p[primaryKey] ?? 0)));
    const maxPrimary = hasRef
      ? Math.max(10, Math.ceil(rawMax / 5) * 5)
      : Math.max(25, Math.min(100, Math.ceil(Math.max(rawMax, ...history.map((p) => p.phaseErrorPct)) / 10) * 10));

    // Grid orizontal + etichete axă Y
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = 1;
    ctx.font = '9.5px sans-serif';
    for (let i = 0; i <= 3; i++) {
      const frac = i / 3;
      const y = baseY - frac * plotH;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();

      const val = Math.round(frac * maxPrimary);
      ctx.fillStyle = '#94a3b8';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${val}${hasRef ? 's' : '%'}`, padL - 4, y);

      if (hasRef) {
        const pctVal = Math.round(frac * 100);
        ctx.fillStyle = 'rgba(56, 189, 248, 0.75)';
        ctx.textAlign = 'left';
        ctx.fillText(`${pctVal}%`, padL + plotW + 4, y);
      }
    }

    const n = history.length;
    const primaryPts = [];
    const secondaryPts = [];

    for (let i = 0; i < n; i++) {
      const pt = history[i];
      const x = padL + (i / (n - 1)) * plotW;
      const primVal = Number(pt[primaryKey] ?? 0);
      const secVal = Number(pt.phaseErrorPct ?? 0);
      const yPrim = baseY - Math.min(1, primVal / maxPrimary) * plotH;
      const ySec = hasRef
        ? baseY - Math.min(1, secVal / 100) * plotH
        : baseY - Math.min(1, secVal / maxPrimary) * plotH;

      primaryPts.push({ x, y: yPrim, data: pt });
      secondaryPts.push({ x, y: ySec, data: pt });
    }
    state.errorPlotPoints = primaryPts;

    // Curba secundară (eroare fază V/R %)
    drawLineSeries(
      ctx,
      secondaryPts,
      hasRef ? 'rgba(56, 189, 248, 0.85)' : '#f87171',
      1.6,
      hasRef,
      null,
      baseY
    );

    // Curba principală (eroare ciclu ref sau eroare separare)
    drawLineSeries(ctx, primaryPts, '#f59e0b', 2.2, false, 'rgba(245, 158, 11, 0.14)', baseY);

    // Puncte pe curba principală
    for (let i = 0; i < primaryPts.length; i++) {
      const p = primaryPts[i];
      const isLast = i === primaryPts.length - 1;
      const isHover = i === state.errorHoverIdx;
      ctx.fillStyle = isLast ? (trend.cls === 'trend-down' ? '#22c55e' : trend.cls === 'trend-up' ? '#ef4444' : '#f59e0b') : '#fbbf24';
      ctx.beginPath();
      ctx.arc(p.x, p.y, isHover ? 4.5 : isLast ? 3.8 : 2.3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Linie verticală & tooltip dacă utilizatorul plimbă mouse-ul peste grafic
    if (state.errorHoverIdx !== null && primaryPts[state.errorHoverIdx]) {
      const hp = primaryPts[state.errorHoverIdx];
      ctx.save();
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hp.x, padT);
      ctx.lineTo(hp.x, baseY);
      ctx.stroke();
      ctx.restore();

      const d = hp.data;
      const refLine =
        d.refErrorSec !== null
          ? `Eroare ref: <b>${d.refErrorSec > 0 ? '+' : ''}${d.refErrorSec}s</b> (|${d.absRefErrorSec}s|)<br/>`
          : '';
      elErrorTooltip.innerHTML =
        `<b>${formatShortTime(d.tsMs)}</b> · ${d.eventCount} obs · T=${d.bestT}s<br/>` +
        refLine +
        `Separare err: <b>${d.separationErrorPct}%</b> · Fază err: <b>${d.phaseErrorPct}%</b>`;
      elErrorTooltip.classList.remove('hidden');
    } else {
      // Etichetă valoare curentă pe ultimul punct
      const last = primaryPts[primaryPts.length - 1];
      const lastVal = Number(last.data[primaryKey] ?? 0);
      ctx.fillStyle = trend.cls === 'trend-down' ? '#4ade80' : trend.cls === 'trend-up' ? '#fca5a5' : '#fcd34d';
      ctx.font = 'bold 10px sans-serif';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`${lastVal}${hasRef ? 's' : '%'}`, last.x - 2, Math.max(padT + 10, last.y - 4));
    }

    // Etichete axă X (început, mijloc, final)
    ctx.fillStyle = '#94a3b8';
    ctx.font = '9.5px sans-serif';
    ctx.textBaseline = 'alphabetic';
    const labelIndices = n >= 3 ? [0, Math.floor((n - 1) / 2), n - 1] : [0, n - 1];
    for (const idx of labelIndices) {
      const p = primaryPts[idx];
      ctx.textAlign = idx === 0 ? 'left' : idx === n - 1 ? 'right' : 'center';
      ctx.fillText(`${formatShortTime(p.data.tsMs)} (#${p.data.eventCount})`, p.x, H - 5);
    }
  }

  // Grafic spectru periodicitate T=40..180s
  function drawSpectrumCanvas(estimate, refCycleSec) {
    const canvas = elSpectrumCanvas;
    const ctx = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    const spectrum = estimate.spectrum || [];
    if (spectrum.length === 0) {
      ctx.fillStyle = '#64748b';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Așteaptă min. 6 evenimente pentru spectrul de periodicitate', W / 2, H / 2);
      return;
    }

    const padL = 28;
    const padR = 10;
    const padT = 14;
    const padB = 22;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const minT = spectrum[0].T;
    const maxT = spectrum[spectrum.length - 1].T;
    const maxScore = Math.max(0.25, ...spectrum.map((s) => s.score));

    // Grid orizontal
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 3; i++) {
      const y = padT + (plotH * i) / 3;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(W - padR, y);
      ctx.stroke();
    }

    // Linie referință dacă există
    if (refCycleSec && refCycleSec >= minT && refCycleSec <= maxT) {
      const rx = padL + ((refCycleSec - minT) / (maxT - minT)) * plotW;
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = '#c084fc';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(rx, padT);
      ctx.lineTo(rx, padT + plotH);
      ctx.stroke();
      ctx.fillStyle = '#d8b4fe';
      ctx.font = '10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`ref ${refCycleSec}s`, rx, 10);
      ctx.restore();
    }

    // Aria + linia spectrului
    ctx.beginPath();
    spectrum.forEach((pt, idx) => {
      const x = padL + ((pt.T - minT) / (maxT - minT)) * plotW;
      const y = padT + plotH - (pt.score / maxScore) * plotH;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    ctx.lineTo(padL + plotW, padT + plotH);
    ctx.lineTo(padL, padT + plotH);
    ctx.closePath();
    ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
    ctx.fill();

    // Vârful câștigător
    if (estimate.bestT) {
      const bestPt = spectrum.find((s) => s.T === estimate.bestT);
      if (bestPt) {
        const bx = padL + ((bestPt.T - minT) / (maxT - minT)) * plotW;
        const by = padT + plotH - (bestPt.score / maxScore) * plotH;
        ctx.fillStyle = '#22c55e';
        ctx.beginPath();
        ctx.arc(bx, by, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#4ade80';
        ctx.font = 'bold 10.5px sans-serif';
        ctx.textAlign = bx > W - 55 ? 'right' : 'left';
        ctx.fillText(`${bestPt.T}s`, bx + (bx > W - 55 ? -6 : 6), Math.max(12, by + 3));
      }
    }

    // Etichete axa X
    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'center';
    for (let t = 40; t <= 180; t += 20) {
      const x = padL + ((t - minT) / (maxT - minT)) * plotW;
      ctx.fillText(`${t}s`, x, H - 6);
    }
  }

  // Ceas circular [0..T] cu puncte observate + ac live
  function drawClockCanvas() {
    const canvas = elClockCanvas;
    const ctx = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    const detail = state.detail;
    if (!detail || !detail.estimate?.bestT) {
      ctx.fillStyle = '#64748b';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Ceasul apare după estimarea ciclului T', W / 2, H / 2);
      return;
    }

    const T = detail.estimate.bestT;
    const app = (detail.estimate.approaches || []).find((a) => a.id === state.selectedApproachId);
    const cx = W / 2;
    const cy = H / 2 + 4;
    const rOuter = 88;
    const rTrack = 70;

    // Inel de bază ROȘU
    ctx.beginPath();
    ctx.arc(cx, cy, rTrack, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(239, 68, 68, 0.30)';
    ctx.lineWidth = 18;
    ctx.stroke();

    const secToAngle = (s) => -Math.PI / 2 + (s / T) * Math.PI * 2;

    // Arc VERDE + GALBEN estimat pentru direcția aleasă
    if (app && app.greenStartSec !== null && app.greenDurationSec !== null) {
      const yellowSec = Math.min(4, Math.max(2, Math.round(app.greenDurationSec * 0.12)));
      const a0 = secToAngle(app.greenStartSec);
      const aGreenEnd = secToAngle(app.greenStartSec + Math.max(1, app.greenDurationSec - yellowSec));
      const aYellowEnd = secToAngle(app.greenStartSec + app.greenDurationSec);

      ctx.beginPath();
      ctx.arc(cx, cy, rTrack, a0, aGreenEnd);
      ctx.strokeStyle = 'rgba(34, 197, 94, 0.72)';
      ctx.lineWidth = 18;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, rTrack, aGreenEnd, aYellowEnd);
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.85)';
      ctx.lineWidth = 18;
      ctx.stroke();
    }

    // Gradații secunde pe margine
    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let k = 0; k < 4; k++) {
      const sec = Math.round((T * k) / 4);
      const ang = secToAngle(sec);
      const lx = cx + Math.cos(ang) * (rOuter + 12);
      const ly = cy + Math.sin(ang) * (rOuter + 12);
      ctx.fillText(`${sec}s`, lx, ly);
    }

    // Punctele reale observate de la autobuze
    const pts = app?.circularPoints || [];
    for (const pt of pts) {
      const ang = secToAngle(pt.modSec);
      const rad = pt.type === 'STOPPED_RED' ? rTrack - 13 : pt.type === 'QUEUE_RELEASE' ? rTrack + 13 : rTrack;
      const px = cx + Math.cos(ang) * rad;
      const py = cy + Math.sin(ang) * rad;

      if (pt.type === 'QUEUE_RELEASE') {
        ctx.fillStyle = '#a3e635';
        ctx.beginPath();
        ctx.moveTo(px, py - 4.5);
        ctx.lineTo(px + 4, py + 3.5);
        ctx.lineTo(px - 4, py + 3.5);
        ctx.closePath();
        ctx.fill();
      } else if (pt.type === 'CROSSING_GREEN') {
        ctx.fillStyle = '#22c55e';
        ctx.beginPath();
        ctx.arc(px, py, 3.2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.arc(px, py, 3.0, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Ac de ceas LIVE
    const nowPosSec = (((Date.now() / 1000) % T) + T) % T;
    const handAng = secToAngle(nowPosSec);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(handAng) * (rTrack + 14), cy + Math.sin(handAng) * (rTrack + 14));
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(cx, cy, 4, 0, Math.PI * 2);
    ctx.fill();

    // Centru text: secunda curentă / T
    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText(`${Math.floor(nowPosSec)}s / ${T}s`, cx, cy - 18);
    if (app && app.greenDurationSec !== null) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '10.5px sans-serif';
      ctx.fillText(`V ${app.greenDurationSec}s · R ${app.redDurationSec}s`, cx, cy + 20);
    }
  }

  // Fetch stare globală
  async function fetchState() {
    try {
      const resp = await fetch(`/api/state?windowHours=${state.windowHours}`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();

      state.signals = data.signals || [];
      state.buses = data.buses || [];
      state.stops = data.stops || [];

      const st = data.status;
      elLiveDot.classList.toggle('error', Boolean(st.lastError));
      elStatusLine.textContent = st.lastError
        ? `Eroare feed: ${st.lastError}`
        : `LIVE · ${st.liveBusCount} autobuze · ${st.signalsCount} semafoare · ${st.stopsCount} stații GTFS · activ ${formatUptime(st.uptimeSec)}`;

      elStatsStrip.innerHTML = `
        <span>Cu date: <b>${st.activeWithEventsCount}</b></span>
        <span>Prelim: <b>${st.preliminaryCount}</b></span>
        <span>Calibrate: <b>${st.calibratedCount}</b></span>
        <span>Total obs: <b>${st.totalEvents}</b></span>
      `;

      if (data.recentEvents && data.recentEvents.length > 0) {
        const latest = data.recentEvents[0];
        const typeRo =
          latest.type === 'QUEUE_RELEASE'
            ? 'START VERDE'
            : latest.type === 'CROSSING_GREEN'
              ? 'TRECERE VERDE'
              : 'OPRIT ROȘU';
        const extra = latest.waitDurationSec ? ` (așteptat ${latest.waitDurationSec}s)` : '';
        elTickerText.textContent = `${formatTime(latest.tsMs)} · L${latest.route} · ${typeRo}${extra} la ${latest.signalName}`;
      }

      renderMapApproachRoads();
      renderMapSignals();
      renderMapBuses();
      renderStopsIfNeeded();
      renderSignalList();
    } catch (err) {
      elLiveDot.classList.add('error');
      elStatusLine.textContent = `Server local offline: ${err.message}`;
    }
  }

  async function fetchSelectedDetail() {
    if (!state.selectedSignalId) return;
    try {
      const resp = await fetch(
        `/api/intersections/${encodeURIComponent(state.selectedSignalId)}?windowHours=${state.windowHours}`
      );
      if (!resp.ok) return;
      state.detail = await resp.json();
      renderInspector();
    } catch {
      // Ignorăm erori tranzitorii
    }
  }

  function selectSignal(signalId, panMap) {
    state.selectedSignalId = signalId;
    state.errorHoverIdx = null;
    const sig = state.signals.find((s) => s.id === signalId);
    if (sig && panMap) {
      map.flyTo([sig.lat, sig.lon], Math.max(map.getZoom(), 16), { duration: 0.45 });
    }
    renderMapApproachRoads();
    renderMapSignals();
    renderSignalList();
    fetchSelectedDetail();
  }

  // Modal Adăugare / Editare
  function openModal(mode, latLng, existingSignal) {
    state.modalMode = mode;
    state.modalLatLng = latLng;
    elModalTitle.textContent = mode === 'add' ? 'Adaugă semafor nou pe hartă' : 'Editează semafor';
    elModalName.value = existingSignal ? existingSignal.name : '';
    elModalRefT.value = existingSignal?.refCycleSec ?? '';
    elModalCoordsText.textContent = latLng
      ? `Coordonate: ${latLng.lat.toFixed(6)}, ${latLng.lng.toFixed(6)}`
      : existingSignal
        ? `Coordonate: ${existingSignal.lat.toFixed(6)}, ${existingSignal.lon.toFixed(6)}`
        : '';
    elModal.classList.remove('hidden');
    elModalName.focus();
  }

  function closeModal() {
    elModal.classList.add('hidden');
    state.modalMode = null;
    state.modalLatLng = null;
  }

  function setAddMode(enabled) {
    state.addMode = enabled;
    elBtnAddMode.classList.toggle('active', enabled);
    elAddBanner.classList.toggle('hidden', !enabled);
    document.getElementById('map').style.cursor = enabled ? 'crosshair' : '';
  }

  // Event listeners
  map.on('click', (e) => {
    if (!state.addMode) return;
    setAddMode(false);
    openModal('add', e.latlng, null);
  });

  elWindowSelect.addEventListener('change', () => {
    state.windowHours = Number(elWindowSelect.value);
    fetchState();
    fetchSelectedDetail();
  });

  elSearchInput.addEventListener('input', () => {
    state.search = elSearchInput.value;
    renderSignalList();
  });

  for (const pill of elFilterPills.querySelectorAll('.pill')) {
    pill.addEventListener('click', () => {
      for (const p of elFilterPills.querySelectorAll('.pill')) p.classList.remove('active');
      pill.classList.add('active');
      state.filter = pill.dataset.filter;
      renderSignalList();
    });
  }

  elBtnToggleTheme.addEventListener('click', () => {
    const isDark = mapEl.classList.toggle('dark-tiles');
    elBtnToggleTheme.classList.toggle('active', !isDark);
  });

  elBtnToggleStops.addEventListener('click', () => {
    state.showStops = !state.showStops;
    elBtnToggleStops.classList.toggle('active', state.showStops);
    renderStopsIfNeeded();
  });

  elBtnAddMode.addEventListener('click', () => setAddMode(!state.addMode));
  elBtnCancelAdd.addEventListener('click', () => setAddMode(false));

  elBtnRefreshOsm.addEventListener('click', async () => {
    elBtnRefreshOsm.disabled = true;
    elBtnRefreshOsm.textContent = 'Se încarcă...';
    try {
      await fetch('/api/refresh-city-data', { method: 'POST' });
      stopsRendered = false;
      await fetchState();
    } finally {
      elBtnRefreshOsm.disabled = false;
      elBtnRefreshOsm.textContent = 'Reîncarcă OSM';
    }
  });

  elBtnExport.addEventListener('click', async () => {
    const resp = await fetch(`/api/export?windowHours=${state.windowHours}`);
    const data = await resp.json();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `semafoare-tgm-calibrate-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });

  elApproachSelect.addEventListener('change', () => {
    state.selectedApproachId = elApproachSelect.value;
    drawClockCanvas();
  });

  elErrorCanvas.addEventListener('mousemove', (e) => {
    if (!state.detail?.estimate || state.errorPlotPoints.length === 0) return;
    const rect = elErrorCanvas.getBoundingClientRect();
    const scaleX = elErrorCanvas.width / rect.width;
    const mx = (e.clientX - rect.left) * scaleX;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < state.errorPlotPoints.length; i++) {
      const d = Math.abs(state.errorPlotPoints[i].x - mx);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    if (state.errorHoverIdx !== bestIdx) {
      state.errorHoverIdx = bestIdx;
      drawErrorCanvas(state.detail.estimate, state.detail.signal);
    }
  });

  elErrorCanvas.addEventListener('mouseleave', () => {
    if (state.errorHoverIdx !== null) {
      state.errorHoverIdx = null;
      if (state.detail?.estimate) {
        drawErrorCanvas(state.detail.estimate, state.detail.signal);
      }
    }
  });

  elBtnEditSignal.addEventListener('click', () => {
    if (!state.detail?.signal) return;
    openModal('edit', null, state.detail.signal);
  });

  elBtnResetSignal.addEventListener('click', async () => {
    if (!state.selectedSignalId) return;
    if (!window.confirm('Ștergi toate evenimentele colectate pentru acest semafor?')) return;
    await fetch(`/api/intersections/${encodeURIComponent(state.selectedSignalId)}/reset`, {
      method: 'POST',
    });
    await fetchState();
    await fetchSelectedDetail();
  });

  elBtnDeleteSignal.addEventListener('click', async () => {
    if (!state.selectedSignalId) return;
    if (!window.confirm('Ștergi definitiv acest semafor custom?')) return;
    await fetch(`/api/intersections/${encodeURIComponent(state.selectedSignalId)}`, {
      method: 'DELETE',
    });
    state.selectedSignalId = null;
    state.detail = null;
    renderInspector();
    await fetchState();
  });

  elBtnModalCancel.addEventListener('click', closeModal);
  elModal.addEventListener('click', (e) => {
    if (e.target === elModal) closeModal();
  });

  elModalForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = elModalName.value.trim();
    const refCycleSec = elModalRefT.value.trim() ? Number(elModalRefT.value.trim()) : null;

    if (state.modalMode === 'add' && state.modalLatLng) {
      const resp = await fetch('/api/intersections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          lat: state.modalLatLng.lat,
          lon: state.modalLatLng.lng,
          refCycleSec,
        }),
      });
      const json = await resp.json();
      closeModal();
      await fetchState();
      if (json?.signal?.id) selectSignal(json.signal.id, true);
    } else if (state.modalMode === 'edit' && state.selectedSignalId) {
      await fetch(`/api/intersections/${encodeURIComponent(state.selectedSignalId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, refCycleSec }),
      });
      closeModal();
      await fetchState();
      await fetchSelectedDetail();
    }
  });

  // Pornire loop-uri
  fetchState();
  setInterval(fetchState, 3000);
  setInterval(fetchSelectedDetail, 5000);
  setInterval(() => {
    drawClockCanvas();
    tickRoadSignals();
  }, 250);
})();
