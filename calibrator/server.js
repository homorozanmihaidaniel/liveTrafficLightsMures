// Server HTTP local + Colector live de semafoare pentru Târgu Mureș
// Pornire: npm run calibrator   ->   http://localhost:3333

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { TrafficCollector } = require('./lib/collector');

const PORT = Number(process.env.CALIBRATOR_PORT || process.env.PORT || 3333);
const HOST = process.env.CALIBRATOR_HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(body);
}

function readBodyJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 256 * 1024) {
        reject(new Error('Payload prea mare'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('JSON invalid'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(reqPath, res) {
  const cleanRel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
  const resolved = path.resolve(PUBLIC_DIR, cleanRel);
  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const ext = path.extname(resolved).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(resolved).pipe(res);
}

function getLanAddresses() {
  const nets = os.networkInterfaces();
  const addrs = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        addrs.push(net.address);
      }
    }
  }
  return addrs;
}

async function main() {
  const collector = new TrafficCollector(DATA_DIR);
  console.log('🚦 Inițializare Semafor Calibrator (Târgu Mureș)...');
  await collector.init();
  console.log(
    `✅ Încărcate ${collector.signals.length} semafoare (${collector.osmSignals.length} OSM + referințe/custom) și ${collector.stops.length} stații GTFS.`
  );
  if (collector.cityMeta.warnings?.length) {
    console.warn('⚠️ Avertismente:', collector.cityMeta.warnings.join(' | '));
  }

  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      res.end();
      return;
    }

    const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = parsedUrl.pathname;
    const windowHoursParam = Number(parsedUrl.searchParams.get('windowHours'));
    const windowHours = Number.isFinite(windowHoursParam) && windowHoursParam >= 0 ? windowHoursParam : 6;

    try {
      // API Routes
      if (pathname === '/api/state' && req.method === 'GET') {
        return sendJson(res, 200, collector.getSummaryState(windowHours));
      }

      if (pathname === '/api/export' && req.method === 'GET') {
        return sendJson(res, 200, collector.exportCalibrated(windowHours));
      }

      if (pathname === '/api/sync-bundle' && req.method === 'GET') {
        return sendJson(res, 200, collector.getSyncBundle(windowHours));
      }

      if (pathname === '/api/refresh-city-data' && req.method === 'POST') {
        const result = await collector.refreshCityData();
        return sendJson(res, 200, { ok: true, ...result });
      }

      if (pathname === '/api/intersections' && req.method === 'POST') {
        const body = await readBodyJson(req);
        const lat = Number(body.lat);
        const lon = Number(body.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
          return sendJson(res, 400, { error: 'Coordonate lat/lon invalide' });
        }
        const refCycleSec =
          body.refCycleSec !== undefined && body.refCycleSec !== '' && body.refCycleSec !== null
            ? Number(body.refCycleSec)
            : null;
        const created = collector.addCustomSignal({
          name: body.name,
          lat,
          lon,
          refCycleSec,
        });
        return sendJson(res, 201, { ok: true, signal: created });
      }

      const detailMatch = pathname.match(/^\/api\/intersections\/([^/]+)$/);
      if (detailMatch) {
        const sigId = decodeURIComponent(detailMatch[1]);
        if (req.method === 'GET') {
          const detail = collector.getSignalDetail(sigId, windowHours);
          if (!detail) return sendJson(res, 404, { error: 'Semafor inexistent' });
          return sendJson(res, 200, detail);
        }
        if (req.method === 'PATCH') {
          const body = await readBodyJson(req);
          const updated = collector.updateSignal(sigId, body);
          if (!updated) return sendJson(res, 404, { error: 'Semafor inexistent' });
          return sendJson(res, 200, { ok: true, signal: updated });
        }
        if (req.method === 'DELETE') {
          const ok = collector.deleteCustomSignal(sigId);
          if (!ok) return sendJson(res, 400, { error: 'Doar semafoarele adăugate manual pot fi șterse' });
          return sendJson(res, 200, { ok: true });
        }
      }

      const resetMatch = pathname.match(/^\/api\/intersections\/([^/]+)\/reset$/);
      if (resetMatch && req.method === 'POST') {
        const sigId = decodeURIComponent(resetMatch[1]);
        collector.resetSignalEvents(sigId);
        return sendJson(res, 200, { ok: true });
      }

      // Fișiere statice dashboard
      serveStatic(pathname, res);
    } catch (err) {
      sendJson(res, 500, { error: String(err?.message || err) });
    }
  });

  server.listen(PORT, HOST, () => {
    console.log('');
    console.log(`🌐 Dashboard Web deschis la:  http://localhost:${PORT}`);
    for (const ip of getLanAddresses()) {
      console.log(`📱 Acces rețea locală (LAN):  http://${ip}:${PORT}`);
    }
    console.log(`💾 Date salvate automat în:   ${DATA_DIR}`);
    console.log('🚌 Colectorul rulează continuu la 3s în fundal. Apasă Ctrl+C pentru oprire.');
    console.log('');
  });

  const shutdown = () => {
    console.log('\n🛑 Oprire colector și server...');
    collector.stopPolling();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('❌ Eroare fatală calibrator:', err);
  process.exit(1);
});
