import React, { useMemo, useRef, useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Platform,
} from 'react-native';
import {
  Map as MapIcon,
  Bus,
  Crosshair,
  Layers,
  RefreshCw,
  AlertTriangle,
  Navigation,
} from 'lucide-react-native';
import { INTERSECTIONS } from '../data/intersections';
import { INTERSECTION_COORDS, NEARBY_BUS_STOPS } from '../data/busStops';

const NativeWebView =
  Platform.OS !== 'web' ? require('react-native-webview').WebView : null;

function buildMapHtml(initialCenter, stops) {
  const stopsJson = JSON.stringify(stops);
  const int1Coords = JSON.stringify(INTERSECTION_COORDS.int1);
  const int2Coords = JSON.stringify(INTERSECTION_COORDS.int2);

  return `<!DOCTYPE html>
<html lang="ro">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <style>
    html, body, #map {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      background: #0c111c;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      overflow: hidden;
    }
    .leaflet-control-attribution {
      font-size: 9px !important;
      background: rgba(15, 23, 42, 0.75) !important;
      color: #94a3b8 !important;
    }
    .leaflet-control-attribution a { color: #38bdf8 !important; }
    .leaflet-popup-content-wrapper {
      background: #131924;
      color: #f8fafc;
      border: 1px solid #334155;
      border-radius: 10px;
    }
    .leaflet-popup-tip { background: #131924; }
    .dark-tiles .leaflet-tile-pane {
      filter: invert(100%) hue-rotate(180deg) brightness(94%) contrast(90%);
    }

    .bus-wrap {
      position: relative;
      width: 44px;
      height: 44px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .bus-svg {
      transition: transform 0.25s linear;
      filter: drop-shadow(0 2px 3px rgba(0,0,0,0.65));
    }
    .bus-badge {
      position: absolute;
      top: -8px;
      left: 50%;
      transform: translateX(-50%);
      background: #0f172a;
      color: #ffffff;
      font-size: 10px;
      font-weight: 800;
      padding: 1px 5px;
      border-radius: 5px;
      border: 1.5px solid #38bdf8;
      white-space: nowrap;
      line-height: 12px;
      box-shadow: 0 1px 4px rgba(0,0,0,0.6);
      pointer-events: none;
    }

    .int-marker {
      position: relative;
      width: 18px;
      height: 18px;
      pointer-events: auto;
    }
    .int-center-dot {
      width: 14px;
      height: 14px;
      margin: 2px;
      border-radius: 50%;
      border: 2px solid #ffffff;
    }
    .int-float-box {
      position: absolute;
      left: 18px;
      top: -34px;
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      pointer-events: auto;
    }
    .int-pill {
      display: flex;
      align-items: center;
      gap: 5px;
      background: rgba(15, 23, 42, 0.94);
      border: 2px solid #22c55e;
      border-radius: 10px;
      padding: 3px 7px;
      color: #f8fafc;
      font-size: 11px;
      font-weight: 800;
      white-space: nowrap;
      box-shadow: 0 3px 10px rgba(0,0,0,0.55);
    }
    .int-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      flex-shrink: 0;
    }
    .int-sub {
      margin-top: 2px;
      background: rgba(15, 23, 42, 0.88);
      color: #cbd5e1;
      font-size: 9px;
      font-weight: 600;
      padding: 1px 5px;
      border-radius: 4px;
      white-space: nowrap;
    }

    .stop-dot {
      width: 16px;
      height: 16px;
      border-radius: 50%;
      background: #0f172a;
      border: 2px solid #f59e0b;
      color: #fbbf24;
      font-size: 9px;
      font-weight: 800;
      display: flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 1px 4px rgba(0,0,0,0.5);
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <script>
    (function () {
      const STOPS = ${stopsJson};
      const INT1 = ${int1Coords};
      const INT2 = ${int2Coords};

      const map = L.map('map', {
        zoomControl: true,
        attributionControl: true
      }).setView([${initialCenter.lat}, ${initialCenter.lon}], 16);

      const osmBase = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap contributors'
      });

      const esriStreets = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', {
        maxZoom: 19,
        attribution: '&copy; Esri, OpenStreetMap'
      });

      const esriSat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
        maxZoom: 19,
        attribution: '&copy; Esri'
      });

      // Dacă OSM returnează eroare pe un dispozitiv, comutăm automat pe Esri Streets (fără API key)
      let osmErrors = 0;
      osmBase.on('tileerror', function () {
        osmErrors++;
        if (osmErrors >= 3 && currentTheme !== 'sat') {
          map.removeLayer(osmBase);
          if (!map.hasLayer(esriStreets)) esriStreets.addTo(map);
        }
      });

      let currentTheme = 'dark';
      document.getElementById('map').classList.add('dark-tiles');
      osmBase.addTo(map);

      // Coridor Unda Verde (~400m)
      L.polyline([[INT2.lat, INT2.lon], [INT1.lat, INT1.lon]], {
        color: '#38bdf8',
        weight: 2.5,
        opacity: 0.35,
        dashArray: '6 8'
      }).addTo(map);

      // Segmentele reale ale drumurilor de acces pentru cele 2 intersectii
      const ARM_ROADS = {
        // INT 1 (4 faze): Piata Trandafirilor - Str. Revolutiei (Catedrala)
        int1: [
          // Faza 1: Est (dinspre INT 2)
          { phaseIndex: 0, coords: [[46.54621, 24.56471], [46.54625, 24.56420], [INT1.lat, INT1.lon]] },
          // Faza 2: Sud (Catedrala / Piata Trandafirilor Sud)
          { phaseIndex: 1, coords: [[46.54573, 24.56338], [46.54594, 24.56367], [46.54615, 24.56379], [INT1.lat, INT1.lon]] },
          // Faza 3: Vest (Piata Trandafirilor / Evidenta Populatiei)
          { phaseIndex: 2, coords: [[46.54690, 24.56246], [46.54681, 24.56277], [46.54654, 24.56341], [INT1.lat, INT1.lon]] },
          // Faza 4: Nord (Str. Revolutiei Nord)
          { phaseIndex: 3, coords: [[46.54742, 24.56410], [46.54697, 24.56374], [46.54654, 24.56341], [INT1.lat, INT1.lon]] }
        ],
        // INT 2 (3 faze): Bernady Gyorgy - Papiu Ilarian - N. Iorga (fara drum de plecare din Nord / parcare Petru Maior)
        int2: [
          // Faza 1: Est (Str. Nicolae Iorga)
          { phaseIndex: 0, coords: [[46.54684, 24.56995], [46.54663, 24.56928], [INT2.lat, INT2.lon]] },
          // Faza 2: Sud (Str. Al. Papiu Ilarian)
          { phaseIndex: 1, coords: [[46.54565, 24.56938], [46.54614, 24.56898], [INT2.lat, INT2.lon]] },
          // Faza 3: Vest (Str. Bernady Gyorgy)
          { phaseIndex: 2, coords: [[46.54616, 24.56775], [46.54628, 24.56824], [INT2.lat, INT2.lon]] }
        ]
      };

      function createRoadLayers(armList) {
        return armList.map(function (arm) {
          const halo = L.polyline(arm.coords, {
            color: '#ef4444',
            weight: 12,
            opacity: 0,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false
          }).addTo(map);
          const core = L.polyline(arm.coords, {
            color: '#ef4444',
            weight: 4,
            opacity: 0.35,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false
          }).addTo(map);
          return { phaseIndex: arm.phaseIndex, halo: halo, core: core };
        });
      }

      const roadLayers = {
        int1: createRoadLayers(ARM_ROADS.int1),
        int2: createRoadLayers(ARM_ROADS.int2)
      };

      function updateRoadSignals(intId, sig) {
        const layers = roadLayers[intId];
        if (!layers || !sig) return;
        const activeIdx = sig.activePhaseIndex;
        const state = sig.signalState;

        for (let i = 0; i < layers.length; i++) {
          const isTarget = layers[i].phaseIndex === activeIdx && state !== 'ALL_RED';
          if (isTarget && state === 'GREEN') {
            layers[i].halo.setStyle({ color: '#22c55e', weight: 15, opacity: 0.32 });
            layers[i].core.setStyle({ color: '#22c55e', weight: 7, opacity: 0.95 });
          } else if (isTarget && state === 'YELLOW') {
            layers[i].halo.setStyle({ color: '#f59e0b', weight: 13, opacity: 0.28 });
            layers[i].core.setStyle({ color: '#f59e0b', weight: 6, opacity: 0.92 });
          } else {
            layers[i].halo.setStyle({ opacity: 0 });
            layers[i].core.setStyle({ color: '#ef4444', weight: 4, opacity: 0.32 });
          }
        }
      }

      // Statii GTFS
      STOPS.forEach(function (st) {
        const icon = L.divIcon({
          className: '',
          iconSize: [16, 16],
          iconAnchor: [8, 8],
          html: '<div class="stop-dot">S</div>'
        });
        L.marker([st.lat, st.lon], { icon: icon, zIndexOffset: 200 })
          .bindPopup('<b>Stație: ' + st.name + '</b><br/>Cod GTFS: ' + st.id + '<br/>Distanță de intersecție: ' + st.distToInt + 'm')
          .addTo(map);
      });

      function sendToApp(payload) {
        const str = JSON.stringify(payload);
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(str);
        } else if (window.parent && window.parent !== window) {
          window.parent.postMessage(str, '*');
        }
      }

      // Markere intersectii live (punct fix in centru + eticheta lateral-sus ca sa nu acopere drumurile)
      function makeIntHtml(label, sig) {
        const state = sig ? sig.signalState : 'RED';
        const color = state === 'GREEN' ? '#22c55e' : state === 'YELLOW' ? '#f59e0b' : '#ef4444';
        const stateText = state === 'GREEN' ? 'VERDE' : state === 'YELLOW' ? 'GALBEN' : 'ROȘU';
        const rem = sig ? Math.ceil(sig.timeRemainingInState || 0) : 0;
        const phase = sig && sig.branchName ? sig.branchName : '';
        return (
          '<div class="int-marker">' +
            '<div class="int-center-dot" style="background:' + color + '; box-shadow:0 0 10px ' + color + '"></div>' +
            '<div class="int-float-box">' +
              '<div class="int-pill" style="border-color:' + color + '">' +
                '<span class="int-dot" style="background:' + color + '"></span>' +
                '<span>' + label + ': ' + stateText + ' ' + rem + 's</span>' +
              '</div>' +
              (phase ? '<div class="int-sub">' + phase + '</div>' : '') +
            '</div>' +
          '</div>'
        );
      }

      const int1Marker = L.marker([INT1.lat, INT1.lon], {
        zIndexOffset: 900,
        icon: L.divIcon({ className: '', iconSize: [18, 18], iconAnchor: [9, 9], html: makeIntHtml('INT 1', null) })
      }).addTo(map);
      int1Marker.on('click', function () {
        sendToApp({ type: 'SELECT_INTERSECTION', intId: 'int1' });
      });

      const int2Marker = L.marker([INT2.lat, INT2.lon], {
        zIndexOffset: 900,
        icon: L.divIcon({ className: '', iconSize: [18, 18], iconAnchor: [9, 9], html: makeIntHtml('INT 2', null) })
      }).addTo(map);
      int2Marker.on('click', function () {
        sendToApp({ type: 'SELECT_INTERSECTION', intId: 'int2' });
      });

      // Stocare autobuze cu interpolare lina
      const busStore = new Map();

      function getStatusColor(status) {
        if (status === 'CROSSING_GREEN' || status === 'QUEUE_RELEASE' || status === 'STOP_DEPARTURE') return '#22c55e';
        if (status === 'STOPPED_RED') return '#ef4444';
        if (status === 'IN_BUS_STOP') return '#f59e0b';
        return '#38bdf8';
      }

      function makeBusHtml(bus) {
        const cssRot = typeof bus.headingDeg === 'number' ? (bus.headingDeg - 90) : 0;
        const accent = getStatusColor(bus.status);
        const bodyColor = bus.nearIntId ? '#0284c7' : '#1d4ed8';
        const isMoving = (bus.speedKmh || 0) >= 4;
        const beam = isMoving
          ? '<polygon points="36,10 50,4 50,24 36,18" fill="#fef08a" fill-opacity="0.28"/>'
          : '';
        const route = String(bus.route || '?').slice(0, 4);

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

      function updateBuses(buses) {
        const now = Date.now();
        const activeIds = new Set();

        for (let i = 0; i < buses.length; i++) {
          const b = buses[i];
          activeIds.add(b.vehicleId);
          const existing = busStore.get(b.vehicleId);
          const popupHtml =
            '<b>Linia ' + b.route + ' (' + b.vehicleId + ')</b><br/>' +
            'Viteză: ' + Math.round(b.speedKmh || 0) + ' km/h<br/>' +
            (b.reasonRo ? b.reasonRo : 'În circulație în oraș');

          if (!existing) {
            const marker = L.marker([b.lat, b.lon], {
              zIndexOffset: b.nearIntId ? 750 : 450,
              icon: L.divIcon({
                className: '',
                iconSize: [44, 44],
                iconAnchor: [22, 22],
                html: makeBusHtml(b)
              })
            }).bindPopup(popupHtml).addTo(map);

            marker.on('click', function () {
              sendToApp({ type: 'SELECT_BUS', vehicleId: b.vehicleId });
            });

            busStore.set(b.vehicleId, {
              marker: marker,
              data: b,
              startLat: b.prevLat || b.lat,
              startLon: b.prevLon || b.lon,
              targetLat: b.lat,
              targetLon: b.lon,
              animStartMs: now,
              animDurMs: 2800,
              sigKey: (b.route || '') + '|' + Math.round((b.headingDeg || 0) / 5) + '|' + (b.status || '') + '|' + ((b.speedKmh || 0) >= 4)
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
            existing.marker.setPopupContent(popupHtml);

            const nextKey = (b.route || '') + '|' + Math.round((b.headingDeg || 0) / 5) + '|' + (b.status || '') + '|' + ((b.speedKmh || 0) >= 4);
            if (nextKey !== existing.sigKey) {
              existing.sigKey = nextKey;
              existing.marker.setIcon(L.divIcon({
                className: '',
                iconSize: [44, 44],
                iconAnchor: [22, 22],
                html: makeBusHtml(b)
              }));
              existing.marker.setZIndexOffset(b.nearIntId ? 750 : 450);
            }
          }
        }

        for (const [vid, item] of busStore.entries()) {
          if (!activeIds.has(vid)) {
            map.removeLayer(item.marker);
            busStore.delete(vid);
          }
        }
      }

      // Bucla de interpolare la ~30fps pentru miscare fluida pe harta
      function animateLoop() {
        const now = Date.now();
        busStore.forEach(function (item) {
          const t = Math.min(1, Math.max(0, (now - item.animStartMs) / item.animDurMs));
          if (t < 1) {
            const lat = item.startLat + (item.targetLat - item.startLat) * t;
            const lon = item.startLon + (item.targetLon - item.startLon) * t;
            item.marker.setLatLng([lat, lon]);
          } else {
            item.marker.setLatLng([item.targetLat, item.targetLon]);
          }
        });
        requestAnimationFrame(animateLoop);
      }
      requestAnimationFrame(animateLoop);

      function handleMessage(raw) {
        try {
          const msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
          if (!msg || !msg.type) return;

          if (msg.type === 'UPDATE_STATE') {
            if (msg.int1) {
              int1Marker.setIcon(L.divIcon({
                className: '',
                iconSize: [18, 18],
                iconAnchor: [9, 9],
                html: makeIntHtml('INT 1', msg.int1)
              }));
              updateRoadSignals('int1', msg.int1);
            }
            if (msg.int2) {
              int2Marker.setIcon(L.divIcon({
                className: '',
                iconSize: [18, 18],
                iconAnchor: [9, 9],
                html: makeIntHtml('INT 2', msg.int2)
              }));
              updateRoadSignals('int2', msg.int2);
            }
            if (Array.isArray(msg.buses)) {
              updateBuses(msg.buses);
            }
          } else if (msg.type === 'FOCUS') {
            if (msg.target === 'both') {
              map.fitBounds([[INT2.lat - 0.0012, INT2.lon - 0.0018], [INT1.lat + 0.0012, INT1.lon + 0.0018]]);
            } else if (msg.target === 'int1') {
              map.setView([INT1.lat, INT1.lon], 17, { animate: true });
            } else if (msg.target === 'int2') {
              map.setView([INT2.lat, INT2.lon], 17, { animate: true });
            } else if (msg.target === 'city') {
              map.setView([46.5445, 24.562], 13, { animate: true });
            }
          } else if (msg.type === 'THEME') {
            const mapEl = document.getElementById('map');
            map.removeLayer(osmBase);
            map.removeLayer(esriStreets);
            map.removeLayer(esriSat);
            if (msg.theme === 'streets') {
              mapEl.classList.remove('dark-tiles');
              (osmErrors >= 3 ? esriStreets : osmBase).addTo(map);
              currentTheme = 'streets';
            } else if (msg.theme === 'sat') {
              mapEl.classList.remove('dark-tiles');
              esriSat.addTo(map);
              currentTheme = 'sat';
            } else {
              mapEl.classList.add('dark-tiles');
              (osmErrors >= 3 ? esriStreets : osmBase).addTo(map);
              currentTheme = 'dark';
            }
          }
        } catch (e) {}
      }

      window.addEventListener('message', function (ev) { handleMessage(ev.data); });
      document.addEventListener('message', function (ev) { handleMessage(ev.data); });
      sendToApp({ type: 'MAP_READY' });
    })();
  </script>
</body>
</html>`;
}

export default function LiveMapView({
  sim,
  busSync,
  onSelectIntersection,
}) {
  const webViewRef = useRef(null);
  const iframeRef = useRef(null);

  const [mapReady, setMapReady] = useState(false);
  const [mapTheme, setMapTheme] = useState('dark');
  const [onlyCenterBuses, setOnlyCenterBuses] = useState(false);
  const [selectedBusId, setSelectedBusId] = useState(null);

  const mapHtml = useMemo(
    () =>
      buildMapHtml(
        {
          lat: (INTERSECTION_COORDS.int1.lat + INTERSECTION_COORDS.int2.lat) / 2,
          lon: (INTERSECTION_COORDS.int1.lon + INTERSECTION_COORDS.int2.lon) / 2,
        },
        NEARBY_BUS_STOPS
      ),
    []
  );

  const postToMap = useCallback((payload) => {
    const str = JSON.stringify(payload);
    if (Platform.OS === 'web') {
      iframeRef.current?.contentWindow?.postMessage(str, '*');
    } else {
      webViewRef.current?.postMessage(str);
    }
  }, []);

  const visibleBuses = useMemo(() => {
    const all = busSync?.allLiveBuses || [];
    if (!onlyCenterBuses) return all;
    return all.filter((b) => {
      const dLat = Math.abs(b.lat - 46.5464);
      const dLon = Math.abs(b.lon - 24.5661);
      return dLat <= 0.0055 && dLon <= 0.008;
    });
  }, [busSync?.allLiveBuses, onlyCenterBuses]);

  // Trimitem actualizări către hartă la fiecare 1s (sau imediat la fetch nou de autobuze)
  const lastSentSecRef = useRef(-1);
  useEffect(() => {
    if (!mapReady) return;
    const secKey = Math.floor((sim?.simTime || 0) * 1);
    const busFetchKey = busSync?.lastFetchMs || 0;
    const combinedKey = `${secKey}_${busFetchKey}_${onlyCenterBuses}`;
    if (lastSentSecRef.current === combinedKey) return;
    lastSentSecRef.current = combinedKey;

    postToMap({
      type: 'UPDATE_STATE',
      int1: {
        signalState: sim.int1State?.signalState,
        activePhaseIndex: sim.int1State?.activePhaseIndex,
        timeRemainingInState: sim.int1State?.timeRemainingInState,
        branchName: sim.int1State?.activePhase?.branchName,
      },
      int2: {
        signalState: sim.int2State?.signalState,
        activePhaseIndex: sim.int2State?.activePhaseIndex,
        timeRemainingInState: sim.int2State?.timeRemainingInState,
        branchName: sim.int2State?.activePhase?.branchName,
      },
      buses: visibleBuses,
    });
  }, [
    mapReady,
    sim?.simTime,
    sim?.int1State?.signalState,
    sim?.int1State?.activePhaseIndex,
    sim?.int1State?.timeRemainingInState,
    sim?.int1State?.activePhase?.branchName,
    sim?.int2State?.signalState,
    sim?.int2State?.activePhaseIndex,
    sim?.int2State?.timeRemainingInState,
    sim?.int2State?.activePhase?.branchName,
    busSync?.lastFetchMs,
    visibleBuses,
    onlyCenterBuses,
    postToMap,
  ]);

  // Ascultăm mesajele venite din hartă (iframe pe Web / WebView pe mobil)
  const handleMapEvent = useCallback(
    (raw) => {
      try {
        const msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (!msg || !msg.type) return;
        if (msg.type === 'MAP_READY') {
          setMapReady(true);
        } else if (msg.type === 'SELECT_BUS') {
          setSelectedBusId(msg.vehicleId);
        } else if (msg.type === 'SELECT_INTERSECTION' && onSelectIntersection) {
          onSelectIntersection(msg.intId);
        }
      } catch {}
    },
    [onSelectIntersection]
  );

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return undefined;
    const onMsg = (ev) => handleMapEvent(ev.data);
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [handleMapEvent]);

  const toggleTheme = () => {
    const next =
      mapTheme === 'dark' ? 'streets' : mapTheme === 'streets' ? 'sat' : 'dark';
    setMapTheme(next);
    postToMap({ type: 'THEME', theme: next });
  };

  const selectedBus = useMemo(() => {
    if (!selectedBusId) return null;
    return (busSync?.allLiveBuses || []).find((b) => b.vehicleId === selectedBusId) || null;
  }, [selectedBusId, busSync?.allLiveBuses]);

  const int1Color =
    sim.int1State?.signalState === 'GREEN'
      ? '#22c55e'
      : sim.int1State?.signalState === 'YELLOW'
      ? '#f59e0b'
      : '#ef4444';
  const int2Color =
    sim.int2State?.signalState === 'GREEN'
      ? '#22c55e'
      : sim.int2State?.signalState === 'YELLOW'
      ? '#f59e0b'
      : '#ef4444';

  return (
    <View style={styles.container}>
      {/* Bară rapidă de status și controale hartă */}
      <View style={styles.topPanel}>
        <View style={styles.topHeader}>
          <View style={styles.titleRow}>
            <MapIcon size={16} color="#38bdf8" style={{ marginRight: 6 }} />
            <Text style={styles.title}>Hartă Live Târgu Mureș</Text>
          </View>

          <View style={styles.topActions}>
            <TouchableOpacity
              style={styles.iconBtn}
              onPress={toggleTheme}
            >
              <Layers size={13} color="#38bdf8" style={{ marginRight: 4 }} />
              <Text style={styles.iconBtnText}>
                {mapTheme === 'dark' ? 'Străzi' : mapTheme === 'streets' ? 'Satelit' : 'Întunecat'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.refreshBtn}
              onPress={busSync?.forceRefreshNow}
            >
              <RefreshCw size={13} color={busSync?.isPolling ? '#64748b' : '#38bdf8'} />
            </TouchableOpacity>
          </View>
        </View>

        {/* Pastile stare cele 2 intersecții (click pentru a sări la desenul lor) */}
        <View style={styles.intStatusRow}>
          <TouchableOpacity
            style={[styles.intMiniCard, { borderColor: int1Color }]}
            onPress={() => onSelectIntersection?.('int1')}
          >
            <View style={[styles.miniDot, { backgroundColor: int1Color }]} />
            <Text style={styles.intMiniText} numberOfLines={1}>
              {INTERSECTIONS[0].shortName}: {sim.int1State?.activePhase?.branchName} (
              {Math.ceil(sim.int1State?.timeRemainingInState || 0)}s)
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.intMiniCard, { borderColor: int2Color }]}
            onPress={() => onSelectIntersection?.('int2')}
          >
            <View style={[styles.miniDot, { backgroundColor: int2Color }]} />
            <Text style={styles.intMiniText} numberOfLines={1}>
              {INTERSECTIONS[1].shortName}: {sim.int2State?.activePhase?.branchName} (
              {Math.ceil(sim.int2State?.timeRemainingInState || 0)}s)
            </Text>
          </TouchableOpacity>
        </View>

        {/* Controale focalizare & filtrare */}
        <View style={styles.controlsRow}>
          <TouchableOpacity
            style={styles.focusPill}
            onPress={() => postToMap({ type: 'FOCUS', target: 'both' })}
          >
            <Crosshair size={11} color="#38bdf8" style={{ marginRight: 4 }} />
            <Text style={styles.focusText}>Ambele</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.focusPill}
            onPress={() => postToMap({ type: 'FOCUS', target: 'int1' })}
          >
            <Text style={styles.focusText}>INT 1</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.focusPill}
            onPress={() => postToMap({ type: 'FOCUS', target: 'int2' })}
          >
            <Text style={styles.focusText}>INT 2</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.focusPill}
            onPress={() => postToMap({ type: 'FOCUS', target: 'city' })}
          >
            <Navigation size={11} color="#38bdf8" style={{ marginRight: 4 }} />
            <Text style={styles.focusText}>Oraș</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.focusPill, onlyCenterBuses && styles.focusPillActive]}
            onPress={() => setOnlyCenterBuses((v) => !v)}
          >
            <Bus size={11} color={onlyCenterBuses ? '#ffffff' : '#38bdf8'} style={{ marginRight: 4 }} />
            <Text style={[styles.focusText, onlyCenterBuses && styles.focusTextActive]}>
              {onlyCenterBuses ? `Centru (${visibleBuses.length})` : `Toate (${visibleBuses.length})`}
            </Text>
          </TouchableOpacity>
        </View>

        {busSync?.fetchError && (
          <View style={styles.warnRow}>
            <AlertTriangle size={12} color="#f59e0b" style={{ marginRight: 6 }} />
            <Text style={styles.warnText} numberOfLines={2}>
              {busSync.fetchError}
            </Text>
          </View>
        )}
      </View>

      {/* Harta reală OpenStreetMap / Leaflet */}
      <View style={styles.mapContainer}>
        {Platform.OS === 'web' ? (
          <iframe
            ref={iframeRef}
            title="Harta Live Autobuze Tg Mures"
            srcDoc={mapHtml}
            style={{ width: '100%', height: '100%', border: 'none' }}
          />
        ) : (
          NativeWebView && (
            <NativeWebView
              ref={webViewRef}
              source={{ html: mapHtml, baseUrl: 'https://semafor-tgmures.app/' }}
              userAgent="SemaforTgMuresApp/1.0 (Expo React Native)"
              style={styles.webview}
              originWhitelist={['*']}
              javaScriptEnabled
              domStorageEnabled
              onMessage={(ev) => handleMapEvent(ev.nativeEvent.data)}
            />
          )
        )}
      </View>

      {/* Card info autobuz selectat pe hartă */}
      {selectedBus && (
        <View style={styles.selectedBar}>
          <View style={styles.selectedRoutePill}>
            <Text style={styles.selectedRouteText}>L{selectedBus.route}</Text>
          </View>
          <View style={{ flex: 1, marginHorizontal: 10 }}>
            <Text style={styles.selectedTitle}>
              {selectedBus.vehicleId} • {Math.round(selectedBus.speedKmh || 0)} km/h
            </Text>
            <Text style={styles.selectedSub} numberOfLines={1}>
              {selectedBus.reasonRo || `Coordonate: ${selectedBus.lat.toFixed(5)}, ${selectedBus.lon.toFixed(5)}`}
            </Text>
          </View>
          <TouchableOpacity onPress={() => setSelectedBusId(null)}>
            <Text style={styles.closeText}>Închide</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0c111c',
  },
  topPanel: {
    backgroundColor: '#131924',
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#242c38',
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  title: {
    color: '#f8fafc',
    fontSize: 15,
    fontWeight: 'bold',
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  iconBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1e293b',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  iconBtnText: {
    color: '#e2e8f0',
    fontSize: 11,
    fontWeight: '600',
  },
  refreshBtn: {
    width: 30,
    height: 28,
    borderRadius: 7,
    backgroundColor: '#1e293b',
    borderWidth: 1,
    borderColor: '#334155',
    justifyContent: 'center',
    alignItems: 'center',
  },
  intStatusRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 8,
  },
  intMiniCard: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0f172a',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderWidth: 1,
  },
  miniDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 6,
  },
  intMiniText: {
    flex: 1,
    color: '#e2e8f0',
    fontSize: 11,
    fontWeight: '600',
  },
  controlsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  focusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1c2433',
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderWidth: 1,
    borderColor: '#334155',
  },
  focusPillActive: {
    backgroundColor: '#0284c7',
    borderColor: '#38bdf8',
  },
  focusText: {
    color: '#cbd5e1',
    fontSize: 11,
    fontWeight: '600',
  },
  focusTextActive: {
    color: '#ffffff',
    fontWeight: 'bold',
  },
  warnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 8,
    backgroundColor: 'rgba(245, 158, 11, 0.14)',
    borderRadius: 6,
    padding: 6,
    borderWidth: 1,
    borderColor: '#f59e0b',
  },
  warnText: {
    flex: 1,
    color: '#fde68a',
    fontSize: 10,
  },
  mapContainer: {
    flex: 1,
    minHeight: 420,
    backgroundColor: '#0c111c',
  },
  webview: {
    flex: 1,
    backgroundColor: '#0c111c',
  },
  selectedBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#131924',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: '#0284c7',
  },
  selectedRoutePill: {
    backgroundColor: '#1d4ed8',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 7,
  },
  selectedRouteText: {
    color: '#ffffff',
    fontWeight: 'bold',
    fontSize: 13,
  },
  selectedTitle: {
    color: '#f8fafc',
    fontSize: 13,
    fontWeight: 'bold',
  },
  selectedSub: {
    color: '#94a3b8',
    fontSize: 11,
    marginTop: 1,
  },
  closeText: {
    color: '#38bdf8',
    fontSize: 12,
    fontWeight: 'bold',
  },
});
