import React, { useMemo, useRef, useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Platform,
  TextInput,
  FlatList,
  Modal,
  ScrollView,
} from 'react-native';
import {
  Map as MapIcon,
  Bus,
  Crosshair,
  Layers,
  RefreshCw,
  AlertTriangle,
  Navigation,
  List,
  Search,
  RotateCcw,
  X,
  MapPin,
  Download,
  CheckCircle2,
} from 'lucide-react-native';
import { INTERSECTIONS } from '../data/intersections';
import { INTERSECTION_COORDS, NEARBY_BUS_STOPS } from '../data/busStops';
import { CITY_SIGNALS } from '../data/citySignals';
import { computeLiveApproachState } from '../utils/cityCycleEstimator';

const NativeWebView =
  Platform.OS !== 'web' ? require('react-native-webview').WebView : null;

function buildMapHtml(initialCenter, stops, initialCitySignals) {
  const stopsJson = JSON.stringify(stops);
  const int1Coords = JSON.stringify(INTERSECTION_COORDS.int1);
  const int2Coords = JSON.stringify(INTERSECTION_COORDS.int2);
  const citySignalsJson = JSON.stringify(initialCitySignals);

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

    .city-sig-marker {
      display: flex;
      align-items: center;
      justify-content: center;
      border-radius: 99px;
      font-weight: 800;
      font-size: 9.5px;
      color: #0b1120;
      border: 2px solid #ffffff;
      box-shadow: 0 2px 6px rgba(0,0,0,0.55);
    }
    .city-sig-marker.selected {
      transform: scale(1.25);
      box-shadow: 0 0 0 4px rgba(56,189,248,0.45), 0 3px 10px rgba(0,0,0,0.65);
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
      const INITIAL_CITY_SIGNALS = ${citySignalsJson};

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

      // Celelalte semafoare din oraș (fără desen custom — doar markere + linii drepte simple când au date)
      const cityRoadLayer = L.layerGroup().addTo(map);
      const citySignalLayer = L.layerGroup().addTo(map);
      const cityMarkers = new Map();
      const cityRoadEntries = new Map();
      let selectedCitySignalId = null;

      function cityStatusColor(status) {
        if (status === 'calibrated') return '#22c55e';
        if (status === 'preliminary') return '#38bdf8';
        if (status === 'collecting') return '#f59e0b';
        return '#64748b';
      }

      function offsetLatLon(lat, lon, bearingDeg, distMeters) {
        const rad = (bearingDeg * Math.PI) / 180;
        const dLat = (Math.cos(rad) * distMeters) / 111320;
        const dLon = (Math.sin(rad) * distMeters) / (111320 * Math.cos((lat * Math.PI) / 180));
        return [lat + dLat, lon + dLon];
      }

      function buildSimpleApproachCoords(sig, headingDeg) {
        const upstream = (headingDeg + 180) % 360;
        const rightSide = (headingDeg + 90) % 360;
        const stop = offsetLatLon(sig.lat, sig.lon, rightSide, 3.2);
        const endPt = offsetLatLon(stop[0], stop[1], upstream, 5);
        const startPt = offsetLatLon(stop[0], stop[1], upstream, 45);
        return [startPt, endPt];
      }

      function computeCityLiveState(T, greenStartSec, greenDurationSec, nowMs) {
        if (!T || T <= 0 || greenStartSec === null || greenDurationSec === null) return 'LEARNING';
        const cyclePos = (((nowMs / 1000) % T) + T) % T;
        const elapsed = (((cyclePos - greenStartSec) % T) + T) % T;
        const yellowSec = Math.min(4, Math.max(2, Math.round(greenDurationSec * 0.12)));
        if (elapsed < Math.max(1, greenDurationSec - yellowSec)) return 'GREEN';
        if (elapsed < greenDurationSec) return 'YELLOW';
        return 'RED';
      }

      function applyCityRoadStyle(entry, nowMs) {
        const meta = entry.meta;
        const st = computeCityLiveState(meta.bestT, meta.greenStartSec, meta.greenDurationSec, nowMs);
        if (st === 'GREEN') {
          entry.core.setStyle({ color: '#22c55e', weight: 4.5, opacity: 0.9, dashArray: null });
        } else if (st === 'YELLOW') {
          entry.core.setStyle({ color: '#f59e0b', weight: 4, opacity: 0.85, dashArray: null });
        } else if (st === 'RED') {
          entry.core.setStyle({ color: '#ef4444', weight: 3.5, opacity: 0.55, dashArray: null });
        } else {
          entry.core.setStyle({ color: '#38bdf8', weight: 2.5, opacity: 0.45, dashArray: '4 6' });
        }
      }

      function updateCitySignals(signals) {
        if (!Array.isArray(signals)) return;
        const seenRoads = new Set();
        const nowMs = Date.now();

        for (let i = 0; i < signals.length; i++) {
          const sig = signals[i];
          const est = sig.estimate || {};
          const status = est.status || 'idle';
          const color = cityStatusColor(status);
          const label = est.bestT ? (est.bestT + 's') : '';
          const isSel = sig.id === selectedCitySignalId;
          const w = label ? Math.max(28, label.length * 7 + 10) : 13;
          const h = label ? 19 : 13;
          const html = '<div class="city-sig-marker ' + (isSel ? 'selected' : '') + '" style="width:' + w + 'px;height:' + h + 'px;background:' + color + '">' + label + '</div>';

          let marker = cityMarkers.get(sig.id);
          if (!marker) {
            marker = L.marker([sig.lat, sig.lon], {
              zIndexOffset: isSel ? 720 : est.bestT ? 420 : 120,
              icon: L.divIcon({ className: '', iconSize: [w, h], iconAnchor: [w / 2, h / 2], html: html })
            }).addTo(citySignalLayer);
            marker.on('click', (function (id) {
              return function () {
                selectedCitySignalId = id;
                sendToApp({ type: 'SELECT_CITY_SIGNAL', signalId: id });
              };
            })(sig.id));
            cityMarkers.set(sig.id, marker);
          } else {
            marker.setIcon(L.divIcon({ className: '', iconSize: [w, h], iconAnchor: [w / 2, h / 2], html: html }));
            marker.setZIndexOffset(isSel ? 720 : est.bestT ? 420 : 120);
          }

          const apps = est.approaches || [];
          for (let j = 0; j < apps.length; j++) {
            const app = apps[j];
            if (typeof app.headingDeg !== 'number') continue;
            const rKey = sig.id + '_' + app.id;
            seenRoads.add(rKey);
            const coords = buildSimpleApproachCoords(sig, app.headingDeg);
            const meta = {
              bestT: est.bestT,
              greenStartSec: app.greenStartSec,
              greenDurationSec: app.greenDurationSec
            };
            let entry = cityRoadEntries.get(rKey);
            if (!entry) {
              const core = L.polyline(coords, {
                color: '#38bdf8',
                weight: 3,
                opacity: 0.45,
                lineCap: 'round',
                interactive: false
              }).addTo(cityRoadLayer);
              entry = { core: core, meta: meta };
              cityRoadEntries.set(rKey, entry);
            } else {
              entry.core.setLatLngs(coords);
              entry.meta = meta;
            }
            applyCityRoadStyle(entry, nowMs);
          }
        }

        cityRoadEntries.forEach(function (entry, rKey) {
          if (!seenRoads.has(rKey)) {
            cityRoadLayer.removeLayer(entry.core);
            cityRoadEntries.delete(rKey);
          }
        });
      }

      updateCitySignals(INITIAL_CITY_SIGNALS);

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
        cityRoadEntries.forEach(function (entry) {
          if (entry.meta.bestT) applyCityRoadStyle(entry, now);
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
            if (msg.selectedCitySignalId !== undefined) {
              selectedCitySignalId = msg.selectedCitySignalId;
            }
            if (Array.isArray(msg.citySignals)) {
              updateCitySignals(msg.citySignals);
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
            } else if (msg.target === 'signal' && typeof msg.lat === 'number' && typeof msg.lon === 'number') {
              selectedCitySignalId = msg.signalId || null;
              map.setView([msg.lat, msg.lon], 17, { animate: true });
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
  const [selectedCitySignalId, setSelectedCitySignalId] = useState(null);
  const [showSignalsList, setShowSignalsList] = useState(false);
  const [signalSearch, setSignalSearch] = useState('');
  const [signalFilter, setSignalFilter] = useState('all'); // 'all' | 'active' | 'calibrated'
  const [liveNowMs, setLiveNowMs] = useState(() => Date.now());
  const [syncModalVisible, setSyncModalVisible] = useState(false);
  const [urlDraft, setUrlDraft] = useState('');
  const [jsonPasteDraft, setJsonPasteDraft] = useState('');

  const mapHtml = useMemo(
    () =>
      buildMapHtml(
        {
          lat: (INTERSECTION_COORDS.int1.lat + INTERSECTION_COORDS.int2.lat) / 2,
          lon: (INTERSECTION_COORDS.int1.lon + INTERSECTION_COORDS.int2.lon) / 2,
        },
        NEARBY_BUS_STOPS,
        CITY_SIGNALS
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

  // Actualizare 1s pentru countdown-ul cardului semaforului selectat din oraș
  useEffect(() => {
    if (!selectedCitySignalId) return undefined;
    const id = setInterval(() => setLiveNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [selectedCitySignalId]);

  const citySignalsList = useMemo(
    () => busSync?.citySignals || CITY_SIGNALS,
    [busSync?.citySignals]
  );

  // Trimitem semafoarele din oraș către hartă doar când se schimbă estimările sau selecția
  const lastCityPayloadRef = useRef({ signals: null, selId: null, ready: false });
  useEffect(() => {
    if (!mapReady) return;
    const prev = lastCityPayloadRef.current;
    if (
      prev.ready &&
      prev.signals === citySignalsList &&
      prev.selId === selectedCitySignalId
    ) {
      return;
    }
    lastCityPayloadRef.current = {
      ready: true,
      signals: citySignalsList,
      selId: selectedCitySignalId,
    };
    postToMap({
      type: 'UPDATE_STATE',
      selectedCitySignalId,
      citySignals: citySignalsList,
    });
  }, [mapReady, citySignalsList, selectedCitySignalId, postToMap]);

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
          setSelectedCitySignalId(null);
          setSelectedBusId(msg.vehicleId);
        } else if (msg.type === 'SELECT_CITY_SIGNAL') {
          setSelectedBusId(null);
          setSelectedCitySignalId(msg.signalId);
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

  const selectedCitySignal = useMemo(() => {
    if (!selectedCitySignalId) return null;
    return citySignalsList.find((s) => s.id === selectedCitySignalId) || null;
  }, [selectedCitySignalId, citySignalsList]);

  const filteredCitySignals = useMemo(() => {
    const q = signalSearch.trim().toLowerCase();
    const list = citySignalsList.filter((s) => {
      const est = s.estimate || {};
      if (signalFilter === 'active' && (est.totalEvents || 0) === 0) return false;
      if (signalFilter === 'calibrated' && est.status !== 'calibrated' && est.status !== 'preliminary') {
        return false;
      }
      if (q && !s.name.toLowerCase().includes(q)) return false;
      return true;
    });
    return list.sort((a, b) => {
      const score = (x) =>
        (x.estimate?.status === 'calibrated' ? 3000 : x.estimate?.status === 'preliminary' ? 2000 : 0) +
        (x.estimate?.confidence || 0) * 5 +
        (x.estimate?.totalEvents || 0);
      const diff = score(b) - score(a);
      return diff !== 0 ? diff : a.name.localeCompare(b.name, 'ro');
    });
  }, [citySignalsList, signalSearch, signalFilter]);

  const focusCitySignalOnMap = (sig) => {
    setSelectedBusId(null);
    setSelectedCitySignalId(sig.id);
    setShowSignalsList(false);
    postToMap({
      type: 'FOCUS',
      target: 'signal',
      signalId: sig.id,
      lat: sig.lat,
      lon: sig.lon,
    });
  };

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
              style={styles.syncLocalBtn}
              onPress={() => {
                setUrlDraft(busSync?.calibratorUrl || '');
                setSyncModalVisible(true);
              }}
            >
              <Download size={12} color="#38bdf8" style={{ marginRight: 4 }} />
              <Text style={styles.syncLocalBtnText}>Încarcă local</Text>
            </TouchableOpacity>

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

          <TouchableOpacity
            style={[styles.focusPill, showSignalsList && styles.focusPillActive]}
            onPress={() => setShowSignalsList((v) => !v)}
          >
            <List size={11} color={showSignalsList ? '#ffffff' : '#38bdf8'} style={{ marginRight: 4 }} />
            <Text style={[styles.focusText, showSignalsList && styles.focusTextActive]}>
              {showSignalsList ? 'Hartă' : `Semafoare (${citySignalsList.length})`}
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

      {/* Listă căutabilă cu toate celelalte semafoare (fără desen custom) */}
      {showSignalsList && (
        <View style={styles.listPanel}>
          <View style={styles.searchWrap}>
            <Search size={14} color="#94a3b8" style={{ marginRight: 7 }} />
            <TextInput
              style={styles.searchInput}
              placeholder="Caută stradă sau intersecție..."
              placeholderTextColor="#64748b"
              value={signalSearch}
              onChangeText={setSignalSearch}
            />
            {signalSearch.length > 0 && (
              <TouchableOpacity onPress={() => setSignalSearch('')}>
                <X size={14} color="#94a3b8" />
              </TouchableOpacity>
            )}
          </View>

          <View style={styles.filterRow}>
            {[
              { id: 'all', label: `Toate (${citySignalsList.length})` },
              {
                id: 'active',
                label: `Cu date (${citySignalsList.filter((s) => (s.estimate?.totalEvents || 0) > 0).length})`,
              },
              {
                id: 'calibrated',
                label: `Calibrate (${citySignalsList.filter((s) => s.estimate?.bestT).length})`,
              },
            ].map((f) => (
              <TouchableOpacity
                key={f.id}
                style={[styles.filterChip, signalFilter === f.id && styles.filterChipActive]}
                onPress={() => setSignalFilter(f.id)}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    signalFilter === f.id && styles.filterChipTextActive,
                  ]}
                >
                  {f.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <FlatList
            data={filteredCitySignals}
            keyExtractor={(item) => item.id}
            contentContainerStyle={{ paddingBottom: 16 }}
            renderItem={({ item }) => {
              const est = item.estimate || {};
              const statusColor =
                est.status === 'calibrated'
                  ? '#22c55e'
                  : est.status === 'preliminary'
                  ? '#38bdf8'
                  : est.status === 'collecting'
                  ? '#f59e0b'
                  : '#64748b';
              const pillLabel = est.bestT
                ? `${est.bestT}s • ${est.confidence}%`
                : est.totalEvents > 0
                ? `${est.totalEvents} obs`
                : 'Fără date';
              return (
                <TouchableOpacity
                  style={[
                    styles.signalRow,
                    selectedCitySignalId === item.id && styles.signalRowSelected,
                  ]}
                  onPress={() => focusCitySignalOnMap(item)}
                >
                  <View style={{ flex: 1, paddingRight: 8 }}>
                    <Text style={styles.signalRowName} numberOfLines={2}>
                      {item.name}
                    </Text>
                    <Text style={styles.signalRowSub}>
                      {item.isPedestrianOnly ? 'Trecere pietoni • ' : ''}
                      ▶ {est.counts?.queueRelease || 0} · 🟢 {est.counts?.crossingGreen || 0} · 🔴{' '}
                      {est.counts?.stoppedRed || 0}
                    </Text>
                  </View>
                  <View style={[styles.signalRowBadge, { borderColor: statusColor }]}>
                    <Text style={[styles.signalRowBadgeText, { color: statusColor }]}>
                      {pillLabel}
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            }}
          />
        </View>
      )}

      {/* Harta reală OpenStreetMap / Leaflet */}
      <View style={[styles.mapContainer, showSignalsList && styles.hiddenContainer]}>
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

      {/* Card info semafor din oraș selectat pe hartă (fără desen custom) */}
      {selectedCitySignal && !showSignalsList && (
        <View style={styles.cityCard}>
          <View style={styles.cityCardHead}>
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text style={styles.cityCardTitle} numberOfLines={2}>
                {selectedCitySignal.name}
              </Text>
              <Text style={styles.cityCardSub}>
                {selectedCitySignal.isPedestrianOnly ? 'Trecere pietoni • ' : ''}
                {selectedCitySignal.lat.toFixed(5)}, {selectedCitySignal.lon.toFixed(5)}
              </Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {(selectedCitySignal.estimate?.totalEvents || 0) > 0 && (
                <TouchableOpacity
                  style={styles.citySmallBtn}
                  onPress={() => busSync?.resetCitySignal?.(selectedCitySignal.id)}
                >
                  <RotateCcw size={12} color="#94a3b8" />
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={styles.citySmallBtn}
                onPress={() => setSelectedCitySignalId(null)}
              >
                <X size={14} color="#38bdf8" />
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.cityKpiRow}>
            <View style={styles.cityKpi}>
              <Text style={styles.cityKpiLabel}>Ciclu estimat</Text>
              <Text style={styles.cityKpiVal}>
                {selectedCitySignal.estimate?.bestT
                  ? `${selectedCitySignal.estimate.bestT}s`
                  : '—'}
              </Text>
            </View>
            <View style={styles.cityKpi}>
              <Text style={styles.cityKpiLabel}>Încredere</Text>
              <Text style={[styles.cityKpiVal, { color: '#38bdf8' }]}>
                {selectedCitySignal.estimate?.confidence || 0}%
              </Text>
            </View>
            <View style={styles.cityKpi}>
              <Text style={styles.cityKpiLabel}>Observații</Text>
              <Text style={styles.cityKpiVal}>
                {selectedCitySignal.estimate?.totalEvents || 0}
              </Text>
            </View>
          </View>

          {selectedCitySignal.estimate?.approaches?.length > 0 ? (
            <View style={styles.cityAppList}>
              {selectedCitySignal.estimate.approaches.slice(0, 4).map((app) => {
                const live = selectedCitySignal.estimate?.bestT
                  ? computeLiveApproachState(
                      selectedCitySignal.estimate.bestT,
                      app.greenStartSec,
                      app.greenDurationSec,
                      liveNowMs
                    )
                  : { state: 'UNKNOWN', remainingSec: null };
                const stColor =
                  live.state === 'GREEN'
                    ? '#22c55e'
                    : live.state === 'YELLOW'
                    ? '#f59e0b'
                    : live.state === 'RED'
                    ? '#ef4444'
                    : '#94a3b8';
                const stLabel =
                  live.state === 'GREEN'
                    ? `VERDE ~${live.remainingSec}s`
                    : live.state === 'YELLOW'
                    ? `GALBEN ~${live.remainingSec}s`
                    : live.state === 'RED'
                    ? `ROȘU ~${live.remainingSec}s`
                    : 'Colectează';
                return (
                  <View key={app.id} style={styles.cityAppRow}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                      <MapPin size={11} color="#94a3b8" style={{ marginRight: 5 }} />
                      <Text style={styles.cityAppDir} numberOfLines={1}>
                        {app.label} ({app.counts?.total || 0})
                      </Text>
                    </View>
                    {app.greenDurationSec !== null && (
                      <Text style={styles.cityAppDur}>
                        V {app.greenDurationSec}s · R {app.redDurationSec}s
                      </Text>
                    )}
                    <Text style={[styles.cityAppState, { color: stColor }]}>{stLabel}</Text>
                  </View>
                );
              })}
            </View>
          ) : (
            <Text style={styles.cityEmptyHint}>
              Se colectează automat treceri ale autobuzelor prin acest semafor (minim 6 evenimente pentru estimarea ciclului T).
            </Text>
          )}
        </View>
      )}

      {/* Card info autobuz selectat pe hartă */}
      {selectedBus && !showSignalsList && (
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

      {/* Modal Încărcare Locală din Calibrator (Wi-Fi LAN sau JSON) */}
      <Modal
        visible={syncModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setSyncModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHead}>
              <Text style={styles.modalTitle}>Încărcare locală date antrenate</Text>
              <TouchableOpacity onPress={() => setSyncModalVisible(false)}>
                <X size={18} color="#94a3b8" />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 420 }}>
              {busSync?.lastSyncInfo && (
                <View style={styles.syncInfoBanner}>
                  <CheckCircle2 size={13} color="#22c55e" style={{ marginRight: 6 }} />
                  <Text style={styles.syncInfoText}>
                    Ultima încărcare ({busSync.lastSyncInfo.timeStr}): {busSync.lastSyncInfo.signalsCount} semafoare,{' '}
                    {busSync.lastSyncInfo.totalEvents} observații.
                  </Text>
                </View>
              )}

              <Text style={styles.modalSectionTitle}>1. Prin Wi-Fi de la laptop (npm run calibrator)</Text>
              <Text style={styles.modalHint}>
                Introdu adresa afișată în terminalul calibratorului (ex. http://192.168.1.50:3333):
              </Text>
              <TextInput
                style={styles.modalInput}
                value={urlDraft}
                onChangeText={setUrlDraft}
                placeholder="http://192.168.1.50:3333"
                placeholderTextColor="#64748b"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
              />
              <TouchableOpacity
                style={[styles.modalPrimaryBtn, busSync?.syncStatus?.loading && { opacity: 0.6 }]}
                disabled={Boolean(busSync?.syncStatus?.loading)}
                onPress={() => busSync?.syncFromLocalCalibrator?.(urlDraft)}
              >
                <Download size={14} color="#ffffff" style={{ marginRight: 6 }} />
                <Text style={styles.modalPrimaryBtnText}>
                  {busSync?.syncStatus?.loading ? 'Se încarcă...' : 'Încarcă din Calibrator'}
                </Text>
              </TouchableOpacity>

              {busSync?.syncStatus?.error && (
                <View style={styles.syncErrBox}>
                  <Text style={styles.syncErrText}>{busSync.syncStatus.error}</Text>
                </View>
              )}
              {busSync?.syncStatus?.message && (
                <View style={styles.syncOkBox}>
                  <Text style={styles.syncOkText}>{busSync.syncStatus.message}</Text>
                </View>
              )}

              <Text style={[styles.modalSectionTitle, { marginTop: 14 }]}>
                2. Sau lipește JSON din /api/sync-bundle
              </Text>
              <Text style={styles.modalHint}>
                Dacă nu ești pe același Wi-Fi, poți deschide /api/sync-bundle pe laptop și lipi conținutul aici:
              </Text>
              <TextInput
                style={[styles.modalInput, styles.modalTextArea]}
                value={jsonPasteDraft}
                onChangeText={setJsonPasteDraft}
                placeholder='{"eventsBySignal": {...}}'
                placeholderTextColor="#64748b"
                multiline
                autoCapitalize="none"
                autoCorrect={false}
              />
              <TouchableOpacity
                style={styles.modalSecondaryBtn}
                onPress={() => {
                  if (busSync?.importLocalBundleJson?.(jsonPasteDraft)) {
                    setJsonPasteDraft('');
                  }
                }}
              >
                <Text style={styles.modalSecondaryBtnText}>Importă JSON lipit</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>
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
  hiddenContainer: {
    display: 'none',
  },
  listPanel: {
    flex: 1,
    backgroundColor: '#0c111c',
    paddingHorizontal: 12,
    paddingTop: 10,
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#131924',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginBottom: 8,
  },
  searchInput: {
    flex: 1,
    color: '#f8fafc',
    fontSize: 13,
    padding: 0,
  },
  filterRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 8,
  },
  filterChip: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#131924',
    borderWidth: 1,
    borderColor: '#242c38',
  },
  filterChipActive: {
    backgroundColor: 'rgba(56, 189, 248, 0.16)',
    borderColor: '#38bdf8',
  },
  filterChipText: {
    color: '#94a3b8',
    fontSize: 11,
    fontWeight: '600',
  },
  filterChipTextActive: {
    color: '#38bdf8',
    fontWeight: 'bold',
  },
  signalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#131924',
    borderWidth: 1,
    borderColor: '#242c38',
    borderRadius: 10,
    padding: 10,
    marginBottom: 7,
  },
  signalRowSelected: {
    borderColor: '#38bdf8',
    backgroundColor: '#102235',
  },
  signalRowName: {
    color: '#f8fafc',
    fontSize: 12.5,
    fontWeight: '700',
  },
  signalRowSub: {
    color: '#94a3b8',
    fontSize: 11,
    marginTop: 3,
  },
  signalRowBadge: {
    borderWidth: 1,
    borderRadius: 99,
    paddingHorizontal: 8,
    paddingVertical: 4,
    backgroundColor: '#0f172a',
  },
  signalRowBadgeText: {
    fontSize: 10.5,
    fontWeight: 'bold',
  },
  cityCard: {
    backgroundColor: '#131924',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: '#38bdf8',
  },
  cityCardHead: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  cityCardTitle: {
    color: '#f8fafc',
    fontSize: 13.5,
    fontWeight: 'bold',
  },
  cityCardSub: {
    color: '#94a3b8',
    fontSize: 10.5,
    marginTop: 2,
  },
  citySmallBtn: {
    backgroundColor: '#1e293b',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 7,
    padding: 6,
  },
  cityKpiRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
  },
  cityKpi: {
    flex: 1,
    backgroundColor: '#0f172a',
    borderWidth: 1,
    borderColor: '#242c38',
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  cityKpiLabel: {
    color: '#94a3b8',
    fontSize: 10,
  },
  cityKpiVal: {
    color: '#f8fafc',
    fontSize: 14,
    fontWeight: 'bold',
    marginTop: 1,
  },
  cityAppList: {
    marginTop: 8,
    gap: 4,
  },
  cityAppRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#0f172a',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 5,
    gap: 6,
  },
  cityAppDir: {
    color: '#e2e8f0',
    fontSize: 11,
    fontWeight: '600',
  },
  cityAppDur: {
    color: '#94a3b8',
    fontSize: 10.5,
  },
  cityAppState: {
    fontSize: 11,
    fontWeight: 'bold',
  },
  cityEmptyHint: {
    color: '#94a3b8',
    fontSize: 11,
    marginTop: 8,
    lineHeight: 15,
  },
  syncLocalBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(2, 132, 199, 0.22)',
    borderWidth: 1,
    borderColor: '#38bdf8',
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  syncLocalBtnText: {
    color: '#7dd3fc',
    fontSize: 11,
    fontWeight: '700',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
    justifyContent: 'center',
    padding: 16,
  },
  modalCard: {
    backgroundColor: '#131924',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#334155',
    padding: 16,
  },
  modalHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  modalTitle: {
    color: '#f8fafc',
    fontSize: 15,
    fontWeight: 'bold',
  },
  modalSectionTitle: {
    color: '#38bdf8',
    fontSize: 12.5,
    fontWeight: 'bold',
    marginBottom: 4,
  },
  modalHint: {
    color: '#94a3b8',
    fontSize: 11,
    lineHeight: 15,
    marginBottom: 8,
  },
  modalInput: {
    backgroundColor: '#0f172a',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 8,
    color: '#f8fafc',
    fontSize: 13,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 8,
  },
  modalTextArea: {
    minHeight: 70,
    textAlignVertical: 'top',
    fontSize: 11,
  },
  modalPrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0284c7',
    borderRadius: 8,
    paddingVertical: 10,
  },
  modalPrimaryBtnText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: 'bold',
  },
  modalSecondaryBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#1e293b',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 8,
    paddingVertical: 9,
  },
  modalSecondaryBtnText: {
    color: '#e2e8f0',
    fontSize: 12.5,
    fontWeight: '600',
  },
  syncInfoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(34, 197, 94, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(34, 197, 94, 0.4)',
    borderRadius: 8,
    padding: 8,
    marginBottom: 10,
  },
  syncInfoText: {
    flex: 1,
    color: '#bbf7d0',
    fontSize: 11,
  },
  syncErrBox: {
    marginTop: 8,
    backgroundColor: 'rgba(239, 68, 68, 0.16)',
    borderWidth: 1,
    borderColor: '#ef4444',
    borderRadius: 7,
    padding: 8,
  },
  syncErrText: {
    color: '#fca5a5',
    fontSize: 11,
  },
  syncOkBox: {
    marginTop: 8,
    backgroundColor: 'rgba(34, 197, 94, 0.16)',
    borderWidth: 1,
    borderColor: '#22c55e',
    borderRadius: 7,
    padding: 8,
  },
  syncOkText: {
    color: '#86efac',
    fontSize: 11,
    fontWeight: '600',
  },
});
