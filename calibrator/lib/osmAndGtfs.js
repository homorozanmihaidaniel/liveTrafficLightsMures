// Încărcător automat pentru:
// 1. Toate stațiile de autobuz din GTFS (https://live.transportlocal.ro/gtfs.zip)
// 2. Toate semafoarele din Târgu Mureș din OpenStreetMap (Overpass API) + intersecțiile de referință int1 & int2

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { haversineMeters } = require('./geo');

const GTFS_URL = 'https://live.transportlocal.ro/gtfs.zip';
const OVERPASS_MIRRORS = [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

// Bounding box complet pentru Târgu Mureș + Sângeorgiu / Livezeni / Corunca (zona deservită de Transport Local)
const TGM_BBOX = {
  south: 46.50,
  west: 24.50,
  north: 46.60,
  east: 24.64,
};

// Cele 2 intersecții de referință din aplicația mobilă (pentru validare directă!)
const REFERENCE_INTERSECTIONS = [
  {
    id: 'ref_int1',
    name: 'Intersecția 1: Piața Trandafirilor × Str. Revoluției',
    lat: 46.546417,
    lon: 24.563583,
    refCycleSec: 140,
    refNote: 'Referință din schiță: 4 faze × (30s verde + 5s galben) = 140s',
    source: 'reference',
  },
  {
    id: 'ref_int2',
    name: 'Intersecția 2: Bernády György × Papiu Ilarian × N. Iorga',
    lat: 46.546472,
    lon: 24.568722,
    refCycleSec: 90,
    refNote: 'Referință din schiță: 15s + 15s + 45s verde + 3×5s galben = 90s',
    source: 'reference',
  },
];

/**
 * Extractor ZIP minimal fără dependențe externe (citește un fișier specific din arhiva GTFS).
 */
function extractFileFromZipBuffer(buf, targetFileName) {
  // Căutăm End of Central Directory (signature 0x06054b50) de la finalul bufferului
  let eocdOffset = -1;
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Arhivă ZIP invalidă (EOCD lipsă)');
  }

  const cdEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  let pos = cdOffset;
  for (let i = 0; i < cdEntries; i++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error('Header Central Directory invalid în ZIP');
    }
    const compressionMethod = buf.readUInt16LE(pos + 10);
    const compressedSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    const fileName = buf.toString('utf8', pos + 46, pos + 46 + nameLen);

    if (fileName === targetFileName || fileName.endsWith(`/${targetFileName}`)) {
      if (buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
        throw new Error('Local file header invalid în ZIP');
      }
      const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
      const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const slice = buf.subarray(dataStart, dataStart + compressedSize);

      if (compressionMethod === 0) {
        return slice.toString('utf8');
      }
      if (compressionMethod === 8) {
        return zlib.inflateRawSync(slice).toString('utf8');
      }
      throw new Error(`Metodă compresie ZIP nesuportată: ${compressionMethod}`);
    }

    pos += 46 + nameLen + extraLen + commentLen;
  }

  throw new Error(`Fișierul ${targetFileName} nu a fost găsit în arhiva GTFS`);
}

function parseCsvLine(line) {
  const result = [];
  let curr = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        curr += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        curr += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      result.push(curr);
      curr = '';
    } else {
      curr += ch;
    }
  }
  result.push(curr);
  return result;
}

function parseStopsTxt(text) {
  const clean = text.replace(/^\uFEFF/, '');
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const headers = parseCsvLine(lines[0]).map((h) => h.trim());
  const idxId = headers.indexOf('stop_id');
  const idxName = headers.indexOf('stop_name');
  const idxLat = headers.indexOf('stop_lat');
  const idxLon = headers.indexOf('stop_lon');

  const stops = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    const lat = Number.parseFloat(cols[idxLat]);
    const lon = Number.parseFloat(cols[idxLon]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    stops.push({
      id: (cols[idxId] || String(i)).trim(),
      name: (cols[idxName] || 'Stație').trim(),
      lat,
      lon,
    });
  }
  return stops;
}

async function fetchGtfsStops() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const resp = await fetch(GTFS_URL, {
      headers: { 'User-Agent': 'SemaforCalibratorTgMures/1.0' },
      signal: controller.signal,
    });
    if (!resp.ok) throw new Error(`GTFS HTTP ${resp.status}`);
    const arrBuf = await resp.arrayBuffer();
    const stopsTxt = extractFileFromZipBuffer(Buffer.from(arrBuf), 'stops.txt');
    const stops = parseStopsTxt(stopsTxt);
    return stops;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Grupează nodurile OSM `highway=traffic_signals` apropiate (<= 44m) într-o singură intersecție semaforizată.
 */
function clusterOsmSignals(nodes, ways) {
  // Mapăm fiecare nodeId -> nume străzi din ways
  const nodeStreets = new Map();
  for (const w of ways) {
    const streetName = w.tags?.name;
    if (!streetName || !Array.isArray(w.nodes)) continue;
    for (const nid of w.nodes) {
      let set = nodeStreets.get(nid);
      if (!set) {
        set = new Set();
        nodeStreets.set(nid, set);
      }
      set.add(streetName.trim());
    }
  }

  // Union-Find / BFS clustering pe distanță <= 44m
  const CLUSTER_RADIUS_M = 44;
  const visited = new Array(nodes.length).fill(false);
  const clusters = [];

  for (let i = 0; i < nodes.length; i++) {
    if (visited[i]) continue;
    const queue = [i];
    visited[i] = true;
    const members = [];

    while (queue.length > 0) {
      const currIdx = queue.shift();
      const curr = nodes[currIdx];
      members.push(curr);

      for (let j = 0; j < nodes.length; j++) {
        if (visited[j]) continue;
        const d = haversineMeters(curr.lat, curr.lon, nodes[j].lat, nodes[j].lon);
        if (d <= CLUSTER_RADIUS_M) {
          visited[j] = true;
          queue.push(j);
        }
      }
    }

    const lat = members.reduce((s, m) => s + m.lat, 0) / members.length;
    const lon = members.reduce((s, m) => s + m.lon, 0) / members.length;
    const streetSet = new Set();
    let isPedestrianOnly = true;

    for (const m of members) {
      const streets = nodeStreets.get(m.id);
      if (streets) {
        for (const st of streets) streetSet.add(st);
      }
      const crossingTag = m.tags?.crossing || m.tags?.traffic_signals;
      if (crossingTag !== 'pedestrian_crossing' && m.tags?.highway === 'traffic_signals') {
        if (members.length > 1 || streetSet.size > 1 || crossingTag !== 'crossing') {
          isPedestrianOnly = false;
        }
      }
    }
    if (streetSet.size >= 2 || members.length >= 2) {
      isPedestrianOnly = false;
    }

    const streetList = Array.from(streetSet).sort((a, b) => a.localeCompare(b, 'ro'));
    const osmIds = members.map((m) => m.id).sort((a, b) => a - b);
    const stableId = `osm_${osmIds[0]}`;

    let displayName;
    if (streetList.length >= 2) {
      displayName = streetList.slice(0, 3).join(' × ');
    } else if (streetList.length === 1) {
      displayName = isPedestrianOnly
        ? `Trecere semaforizată — ${streetList[0]}`
        : `Semafor — ${streetList[0]}`;
    } else {
      displayName = `Semafor #${osmIds[0]}`;
    }

    clusters.push({
      id: stableId,
      name: displayName,
      streets: streetList,
      lat: Number(lat.toFixed(6)),
      lon: Number(lon.toFixed(6)),
      osmNodeIds: osmIds,
      osmNodeCount: members.length,
      isPedestrianOnly,
      source: 'osm',
      refCycleSec: null,
      refNote: null,
    });
  }

  return clusters;
}

async function fetchOsmSignals() {
  const q = `[out:json][timeout:25];(node["highway"="traffic_signals"](${TGM_BBOX.south},${TGM_BBOX.west},${TGM_BBOX.north},${TGM_BBOX.east});)->.sig;.sig out body;way(bn.sig)["highway"]["name"];out body;`;

  let lastErr = null;
  for (let i = 0; i < OVERPASS_MIRRORS.length; i++) {
    const url = OVERPASS_MIRRORS[i];
    if (i > 0) {
      await new Promise((r) => setTimeout(r, 1200));
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 28000);
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          Accept: 'application/json',
          'User-Agent': 'SemaforCalibratorTgMures/1.0 (local laptop research)',
        },
        body: `data=${encodeURIComponent(q)}`,
        signal: controller.signal,
      });
      const text = await resp.text();
      if (!resp.ok || !text.trim().startsWith('{')) {
        lastErr = new Error(`${url} -> HTTP ${resp.status}`);
        continue;
      }
      const json = JSON.parse(text);
      const nodes = (json.elements || []).filter((e) => e.type === 'node');
      const ways = (json.elements || []).filter((e) => e.type === 'way');
      if (nodes.length === 0) {
        lastErr = new Error(`${url} a returnat 0 semafoare`);
        continue;
      }
      return clusterOsmSignals(nodes, ways);
    } catch (err) {
      lastErr = err;
    } finally {
      clearTimeout(timeout);
    }
  }
  throw lastErr || new Error('Toate serverele Overpass sunt indisponibile momentan');
}

/**
 * Combină semafoarele OSM, cele 2 intersecții de referință (evitând duplicatele <= 50m)
 * și semafoarele custom / modificările utilizatorului.
 */
function mergeSignals(osmSignals, customSignals = [], overrides = {}) {
  const result = [];
  const usedOsmIds = new Set();

  // 1. Adăugăm mai întâi cele 2 intersecții de referință și absorbim eventualul cluster OSM suprapus
  for (const ref of REFERENCE_INTERSECTIONS) {
    let bestMatch = null;
    let bestDist = 55;
    for (const osm of osmSignals) {
      const d = haversineMeters(ref.lat, ref.lon, osm.lat, osm.lon);
      if (d < bestDist) {
        bestDist = d;
        bestMatch = osm;
      }
    }
    if (bestMatch) {
      usedOsmIds.add(bestMatch.id);
    }
    const ov = overrides[ref.id] || {};
    result.push({
      id: ref.id,
      name: ov.name || ref.name,
      streets: bestMatch?.streets || [],
      lat: ref.lat,
      lon: ref.lon,
      osmNodeIds: bestMatch?.osmNodeIds || [],
      osmNodeCount: bestMatch?.osmNodeCount || 0,
      isPedestrianOnly: false,
      source: 'reference',
      refCycleSec: ov.refCycleSec !== undefined ? ov.refCycleSec : ref.refCycleSec,
      refNote: ref.refNote,
    });
  }

  // 2. Adăugăm toate celelalte semafoare OSM din oraș
  for (const osm of osmSignals) {
    if (usedOsmIds.has(osm.id)) continue;
    const ov = overrides[osm.id] || {};
    if (ov.hidden) continue;
    result.push({
      ...osm,
      name: ov.name || osm.name,
      refCycleSec: ov.refCycleSec !== undefined ? ov.refCycleSec : osm.refCycleSec,
    });
  }

  // 3. Adăugăm semafoarele custom create manual de utilizator pe hartă
  for (const custom of customSignals) {
    const ov = overrides[custom.id] || {};
    result.push({
      ...custom,
      name: ov.name || custom.name,
      refCycleSec: ov.refCycleSec !== undefined ? ov.refCycleSec : custom.refCycleSec ?? null,
      source: 'custom',
    });
  }

  return result;
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonSafe(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

async function loadOrFetchCityData(dataDir, forceRefresh = false) {
  fs.mkdirSync(dataDir, { recursive: true });
  const stopsPath = path.join(dataDir, 'gtfs-stops.json');
  const osmPath = path.join(dataDir, 'osm-signals.json');
  const customPath = path.join(dataDir, 'custom-signals.json');
  const overridesPath = path.join(dataDir, 'signal-overrides.json');

  const meta = {
    stopsFromCache: false,
    osmFromCache: false,
    warnings: [],
  };

  // 1. Stații GTFS
  let stops = !forceRefresh ? readJsonSafe(stopsPath, null) : null;
  if (Array.isArray(stops) && stops.length > 0) {
    meta.stopsFromCache = true;
  } else {
    try {
      stops = await fetchGtfsStops();
      writeJsonSafe(stopsPath, stops);
    } catch (err) {
      meta.warnings.push(`GTFS stații: ${err.message}`);
      stops = readJsonSafe(stopsPath, []);
    }
  }

  // 2. Semafoare OSM
  let osmSignals = !forceRefresh ? readJsonSafe(osmPath, null) : null;
  if (Array.isArray(osmSignals) && osmSignals.length > 0) {
    meta.osmFromCache = true;
  } else {
    try {
      osmSignals = await fetchOsmSignals();
      writeJsonSafe(osmPath, osmSignals);
    } catch (err) {
      meta.warnings.push(`OSM semafoare: ${err.message}`);
      osmSignals = readJsonSafe(osmPath, []);
    }
  }

  const customSignals = readJsonSafe(customPath, []);
  const overrides = readJsonSafe(overridesPath, {});
  const signals = mergeSignals(osmSignals, customSignals, overrides);

  return { signals, osmSignals, customSignals, overrides, stops, meta };
}

module.exports = {
  GTFS_URL,
  REFERENCE_INTERSECTIONS,
  fetchGtfsStops,
  fetchOsmSignals,
  mergeSignals,
  loadOrFetchCityData,
  readJsonSafe,
  writeJsonSafe,
};
