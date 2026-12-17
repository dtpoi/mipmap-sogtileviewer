import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const args = process.argv.slice(2);
let tileRootDir = 'D:\\mipmap-desktop\\d6dd1c74-4801-4439-aa3a-0ca4ac583984\\shenchencarshow\\shenchencarshow-20261214\\result\\3D\\model-gs-sog-tile';
let port = 8765;

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--dir' && args[i + 1]) {
    tileRootDir = args[++i];
  } else if (args[i] === '--port' && args[i + 1]) {
    port = parseInt(args[++i], 10) || 8765;
  }
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function safeReadJson(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function getDirStats(dirPath) {
  let totalBytes = 0;
  let fileCount = 0;
  let latestMtimeMs = 0;
  try {
    const stack = [dirPath];
    while (stack.length > 0) {
      const current = stack.pop();
      const entries = fs.readdirSync(current, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          stack.push(full);
        } else if (entry.isFile()) {
          try {
            const st = fs.statSync(full);
            totalBytes += st.size;
            fileCount++;
            if (st.mtimeMs > latestMtimeMs) latestMtimeMs = st.mtimeMs;
          } catch {

          }
        }
      }
    }
  } catch {

  }
  return { totalBytes, fileCount, latestMtimeMs };
}

function findTilesJson(sogDir) {

  const candidates = [
    path.resolve(sogDir, '..', '..', 'task', 'tiles.json'),
    path.resolve(sogDir, '..', 'task', 'tiles.json'),
    path.resolve(sogDir, 'tiles.json'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      const data = safeReadJson(p);
      if (data && Array.isArray(data.tiles)) {
        return { path: p, data };
      }
    }
  }
  return null;
}

function checkTileStatus(tileName, sogDir, roiInfo) {
  const tileDir = path.join(sogDir, tileName);
  const base = {
    name: tileName,
    status: 'pending',
    chunksDone: 0,
    chunksTotal: 0,
    lodLevels: 0,
    bound: null,
    roi: roiInfo?.roi || null,
    maxMemoryGb: roiInfo?.max_memory ?? null,
    totalBytes: 0,
    fileCount: 0,
    lastModified: null,
    lodMetaUrl: null,
    splatCountLod0: 0,
  };

  if (!fs.existsSync(tileDir)) {
    return base;
  }

  const stats = getDirStats(tileDir);
  base.totalBytes = stats.totalBytes;
  base.fileCount = stats.fileCount;
  base.lastModified = stats.latestMtimeMs ? new Date(stats.latestMtimeMs).toISOString() : null;

  const lodMetaPath = path.join(tileDir, 'lod-meta.json');
  if (!fs.existsSync(lodMetaPath)) {
    base.status = 'exporting';
    return base;
  }

  const lodMeta = safeReadJson(lodMetaPath);
  if (!lodMeta || !Array.isArray(lodMeta.filenames)) {
    base.status = 'exporting';
    return base;
  }

  base.lodLevels = lodMeta.lodLevels || 0;
  base.chunksTotal = lodMeta.filenames.length;
  if (lodMeta.tree?.bound) {
    base.bound = lodMeta.tree.bound;
  }

  let lod0Count = 0;
  const countLeaves = (node) => {
    if (!node) return;
    if (node.lods && node.lods['0'] && typeof node.lods['0'].count === 'number') {
      lod0Count += node.lods['0'].count;
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) countLeaves(child);
    }
  };
  countLeaves(lodMeta.tree);
  base.splatCountLod0 = lod0Count;

  let chunksDone = 0;
  for (const relMeta of lodMeta.filenames) {
    const metaPath = path.join(tileDir, relMeta);
    const chunkMeta = safeReadJson(metaPath);
    if (!chunkMeta) continue;

    const chunkDir = path.dirname(metaPath);
    const requiredFiles = [];
    if (Array.isArray(chunkMeta.means?.files)) requiredFiles.push(...chunkMeta.means.files);
    if (Array.isArray(chunkMeta.quats?.files)) requiredFiles.push(...chunkMeta.quats.files);
    if (Array.isArray(chunkMeta.scales?.files)) requiredFiles.push(...chunkMeta.scales.files);
    if (Array.isArray(chunkMeta.sh0?.files)) requiredFiles.push(...chunkMeta.sh0.files);
    if (Array.isArray(chunkMeta.shN?.files)) requiredFiles.push(...chunkMeta.shN.files);

    let allWebpReady = requiredFiles.length > 0;
    for (const f of requiredFiles) {
      const fp = path.join(chunkDir, f);
      try {
        const st = fs.statSync(fp);
        if (st.size <= 0) {
          allWebpReady = false;
          break;
        }
      } catch {
        allWebpReady = false;
        break;
      }
    }
    if (allWebpReady) {
      chunksDone++;
    }
  }

  base.chunksDone = chunksDone;
  if (base.chunksTotal > 0 && chunksDone === base.chunksTotal) {
    base.status = 'ready';
    base.lodMetaUrl = `/tiles/${encodeURIComponent(tileName)}/lod-meta.json`;
  } else {
    base.status = 'exporting';
  }

  return base;
}

function scanAll() {
  const exists = fs.existsSync(tileRootDir);
  const tilesJsonInfo = exists ? findTilesJson(tileRootDir) : null;

  const tileMap = new Map();
  const orderedNames = [];

  if (tilesJsonInfo) {
    for (const t of tilesJsonInfo.data.tiles) {
      if (t.empty) continue;
      tileMap.set(t.name, t);
      orderedNames.push(t.name);
    }
  }

  if (exists) {
    try {
      const entries = fs.readdirSync(tileRootDir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory() && !tileMap.has(entry.name)) {
          tileMap.set(entry.name, { name: entry.name });
          orderedNames.push(entry.name);
        }
      }
    } catch {

    }
  }

  if (!tilesJsonInfo) {
    orderedNames.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }

  const plyDir = path.resolve(tileRootDir, '..', 'model-gs-ply');
  const plySet = new Set();
  let skyFilePath = null;
  if (fs.existsSync(plyDir)) {
    try {
      for (const entry of fs.readdirSync(plyDir, { withFileTypes: true })) {
        if (entry.isFile() && entry.name.toLowerCase() === 'sky.ply') {
          skyFilePath = path.join(plyDir, entry.name);
          continue;
        }
        const baseName = entry.name.replace(/\.ply$/i, '');
        plySet.add(baseName);
      }
    } catch {

    }
  }
  if (!skyFilePath && fs.existsSync(path.join(tileRootDir, 'sky.ply'))) {
    skyFilePath = path.join(tileRootDir, 'sky.ply');
  }

  const tiles = orderedNames.map((name) => {
    const info = checkTileStatus(name, tileRootDir, tileMap.get(name));
    info.hasPly = plySet.has(name);
    return info;
  });

  const summary = {
    total: tiles.length,
    ready: tiles.filter((t) => t.status === 'ready').length,
    exporting: tiles.filter((t) => t.status === 'exporting').length,
    pending: tiles.filter((t) => t.status === 'pending').length,
    totalBytes: tiles.reduce((acc, t) => acc + t.totalBytes, 0),
    totalSplatsLod0: tiles.reduce((acc, t) => acc + t.splatCountLod0, 0),
    plyCount: plySet.size,
  };

  return {
    dir: tileRootDir,
    dirExists: exists,
    tilesJsonPath: tilesJsonInfo?.path || null,
    skyUrl: skyFilePath ? '/sky.ply' : null,
    skyFilePath,
    updatedAt: new Date().toISOString(),
    summary,
    tiles,
  };
}

const sseClients = new Set();
let lastSnapshotStr = '';
let latestSnapshot = scanAll();
lastSnapshotStr = JSON.stringify({
  dir: latestSnapshot.dir,
  summary: latestSnapshot.summary,
  tiles: latestSnapshot.tiles.map((t) => [t.name, t.status, t.chunksDone, t.chunksTotal, t.totalBytes, t.hasPly]),
});

function broadcastIfChanged(force = false) {
  const snap = scanAll();
  const sig = JSON.stringify({
    dir: snap.dir,
    summary: snap.summary,
    tiles: snap.tiles.map((t) => [t.name, t.status, t.chunksDone, t.chunksTotal, t.totalBytes, t.hasPly]),
  });
  latestSnapshot = snap;
  if (force || sig !== lastSnapshotStr) {
    lastSnapshotStr = sig;
    const payload = `data: ${JSON.stringify(snap)}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(payload);
      } catch {
        sseClients.delete(res);
      }
    }
  }
}

setInterval(() => broadcastIfChanged(false), 2000);

function sendJson(res, statusCode, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-cache',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(body);
}

function serveFile(res, filePath, cacheControl = 'no-cache') {
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': st.size,
      'Cache-Control': cacheControl,
      'Access-Control-Allow-Origin': '*',
    });
    const stream = fs.createReadStream(filePath);
    stream.on('error', (streamErr) => {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Read Error: ' + streamErr.message);
      } else {
        res.destroy();
      }
    });
    stream.pipe(res);
  });
}

const server = http.createServer((req, res) => {
  const parsed = new URL(req.url, `http://127.0.0.1:${port}`);
  const pathname = decodeURIComponent(parsed.pathname);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    res.end();
    return;
  }

  if (pathname === '/api/status' && req.method === 'GET') {
    latestSnapshot = scanAll();
    sendJson(res, 200, latestSnapshot);
    return;
  }

  if (pathname === '/api/dir' && req.method === 'POST') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 65536) req.destroy();
    });
    req.on('end', () => {
      try {
        const data = JSON.parse(body);
        if (typeof data.dir === 'string' && data.dir.trim()) {
          tileRootDir = data.dir.trim();
          broadcastIfChanged(true);
          sendJson(res, 200, latestSnapshot);
        } else {
          sendJson(res, 400, { error: 'Invalid directory path' });
        }
      } catch {
        sendJson(res, 400, { error: 'Invalid JSON' });
      }
    });
    return;
  }

  if (pathname === '/api/events' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
    });
    res.write(`data: ${JSON.stringify(latestSnapshot)}\n\n`);
    sseClients.add(res);
    req.on('close', () => {
      sseClients.delete(res);
    });
    return;
  }

  if (pathname === '/sky.ply' && req.method === 'GET') {
    const snap = scanAll();
    if (!snap.skyFilePath) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    serveFile(res, snap.skyFilePath, 'no-cache');
    return;
  }

  if (pathname.startsWith('/tiles/')) {
    const relPath = pathname.slice('/tiles/'.length);
    const resolved = path.resolve(tileRootDir, relPath);
    const normalizedRoot = path.resolve(tileRootDir);
    if (!resolved.startsWith(normalizedRoot)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden');
      return;
    }
    const cache = resolved.endsWith('.webp') ? 'public, max-age=3600' : 'no-cache';
    serveFile(res, resolved, cache);
    return;
  }

  const publicDir = __dirname;
  const uiFile = pathname === '/' ? path.join(publicDir, 'index.html') : path.join(publicDir, pathname.replace(/^\/+/, ''));
  if (!path.resolve(uiFile).startsWith(path.resolve(publicDir))) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('Forbidden');
    return;
  }
  serveFile(res, uiFile, 'no-cache');
});

server.listen(port, '127.0.0.1', () => {
  console.log(`MipMap 3DGS SOG Live Viewer running at http://localhost:${port}`);
  console.log(`Watching directory: ${tileRootDir}`);
});
