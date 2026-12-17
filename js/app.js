import { applyI18nToDOM, onLangChange, t, toggleLang } from './i18n.js';
import { createCamerasEntity, createPointCloudEntity, detectLocalAtSources, loadLocalAtData } from './at-loader.js';

applyI18nToDOM();
document.getElementById('btn-lang')?.addEventListener('click', toggleLang);
document.getElementById('btn-welcome-lang')?.addEventListener('click', toggleLang);

const banner = document.getElementById('engine-banner');
const toastWrap = document.getElementById('toast-wrap');

function showToast(msg, duration = 3500) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  toastWrap.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s';
    setTimeout(() => el.remove(), 250);
  }, duration);
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = bytes;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i >= 2 ? 1 : 0)} ${units[i]}`;
}

function formatCount(n) {
  if (!n) return '0';
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return String(n);
}

async function loadPlayCanvas() {
  const urls = [
    '../vendor/playcanvas/playcanvas.min.mjs',
    'https://cdn.jsdelivr.net/npm/playcanvas@2.24.4/build/playcanvas.min.mjs',
    'https://unpkg.com/playcanvas@2.24.4/build/playcanvas.min.mjs'
  ];
  let lastErr;
  for (const url of urls) {
    try {
      const host = new URL(url, import.meta.url).hostname;
      banner.textContent = t('engineLoadingHost', { host });
      const mod = await import(url);
      return mod;
    } catch (err) {
      lastErr = err;
      console.warn('Failed to load PlayCanvas from', url, err);
    }
  }
  throw lastErr || new Error('Failed to load PlayCanvas');
}

let pc;
try {
  pc = await loadPlayCanvas();
  banner.style.display = 'none';
} catch (err) {
  banner.style.borderColor = '#ef4444';
  banner.style.color = '#fecaca';
  banner.textContent = t('engineLoadFail', { err: err.message });
  throw err;
}

const canvas = document.getElementById('app-canvas');
const app = new pc.Application(canvas, {
  graphicsDeviceOptions: {
    antialias: false,
    alpha: false,
    powerPreference: 'high-performance',
  },
});
app.setCanvasFillMode(pc.FILLMODE_FILL_WINDOW);
app.setCanvasResolution(pc.RESOLUTION_AUTO);
app.graphicsDevice.maxPixelRatio = Math.min(2, window.devicePixelRatio || 1);
app.resizeCanvas();
window.addEventListener('resize', () => app.resizeCanvas());
app.start();

const cameraEntity = new pc.Entity('camera');
cameraEntity.addComponent('camera', {
  clearColor: new pc.Color(0, 0, 0, 1),
  fov: 55,
  nearClip: 0.05,
  farClip: 25000,
});
app.root.addChild(cameraEntity);

const sceneRoot = new pc.Entity('sceneRoot');
app.root.addChild(sceneRoot);

if (app.scene.gsplat) {
  if ('enableIds' in app.scene.gsplat) app.scene.gsplat.enableIds = true;
  app.scene.gsplat.splatBudget = 6000000;
  app.scene.gsplat.lodUpdateDistance = 0.25;
  app.scene.gsplat.lodUpdateAngle = 15;
  app.scene.gsplat.lodBehindPenalty = 4;
}
let gpuPicker = null;
try {
  gpuPicker = new pc.Picker(app, 1, 1, true);
} catch (err) {
  console.warn('GPU Picker init skipped:', err);
}

function addScaled(vec, dir, s) {
  vec.x += dir.x * s;
  vec.y += dir.y * s;
  vec.z += dir.z * s;
  return vec;
}

let coordMode = 'zup';
function applyCoordMode(mode) {
  coordMode = mode;
  if (mode === 'zup') {
    sceneRoot.setEulerAngles(-90, 0, 0);
  } else if (mode === 'yup') {
    sceneRoot.setEulerAngles(0, 0, 0);
  } else if (mode === 'zup_flip') {
    sceneRoot.setEulerAngles(90, 0, 0);
  } else if (mode === 'flip180') {
    sceneRoot.setEulerAngles(180, 0, 0);
  }
}
applyCoordMode('zup');

function rawPointToWorld(pt) {
  const v = new pc.Vec3(pt[0], pt[1], pt[2]);
  const mat = sceneRoot.getWorldTransform();
  const out = new pc.Vec3();
  mat.transformPoint(v, out);
  return out;
}

function rawBoundToWorldAABB(bound) {
  const min = bound.min;
  const max = bound.max;
  const corners = [
    [min[0], min[1], min[2]],
    [max[0], min[1], min[2]],
    [min[0], max[1], min[2]],
    [max[0], max[1], min[2]],
    [min[0], min[1], max[2]],
    [max[0], min[1], max[2]],
    [min[0], max[1], max[2]],
    [max[0], max[1], max[2]],
  ];
  const wMin = new pc.Vec3(Infinity, Infinity, Infinity);
  const wMax = new pc.Vec3(-Infinity, -Infinity, -Infinity);
  for (const c of corners) {
    const w = rawPointToWorld(c);
    wMin.min(w);
    wMax.max(w);
  }
  return { min: wMin, max: wMax };
}

const camState = {
  target: new pc.Vec3(0, 0, 0),
  distance: 150,
  yaw: 35,
  pitch: -30,
  smoothTarget: new pc.Vec3(0, 0, 0),
  smoothDistance: 150,
  smoothYaw: 35,
  smoothPitch: -30,
  dragging: false,
  dragMode: 'orbit',
  lastX: 0,
  lastY: 0,
  codes: new Set(),
  moveSpeedScale: 1.0,
  focusMarkerPos: null,
  focusMarkerTimer: 0,
};

function updateCameraImmediate() {
  camState.smoothTarget.copy(camState.target);
  camState.smoothDistance = camState.distance;
  camState.smoothYaw = camState.yaw;
  camState.smoothPitch = camState.pitch;
}

function spawnPickRipple(clientX, clientY) {
  const el = document.createElement('div');
  el.className = 'pick-ripple';
  el.style.left = clientX + 'px';
  el.style.top = clientY + 'px';
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 600);
}

function rayIntersectAABB(ox, oy, oz, dx, dy, dz, min, max) {
  let tmin = -Infinity;
  let tmax = Infinity;

  if (Math.abs(dx) < 1e-8) {
    if (ox < min[0] || ox > max[0]) return null;
  } else {
    const inv = 1 / dx;
    let t1 = (min[0] - ox) * inv;
    let t2 = (max[0] - ox) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  if (Math.abs(dy) < 1e-8) {
    if (oy < min[1] || oy > max[1]) return null;
  } else {
    const inv = 1 / dy;
    let t1 = (min[1] - oy) * inv;
    let t2 = (max[1] - oy) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  if (Math.abs(dz) < 1e-8) {
    if (oz < min[2] || oz > max[2]) return null;
  } else {
    const inv = 1 / dz;
    let t1 = (min[2] - oz) * inv;
    let t2 = (max[2] - oz) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  if (tmax < 0) return null;
  return [Math.max(0, tmin), tmax];
}

async function decodeCoarseSogPoints(lodMetaUrl, meta) {
  if (!meta || !Array.isArray(meta.filenames) || !meta.filenames.length) return null;

  let chosen = meta.filenames[0];
  let maxLod = -1;
  for (const f of meta.filenames) {
    const m = /^(\d+)_/.exec(f);
    const lod = m ? parseInt(m[1], 10) : 0;
    if (lod > maxLod) {
      maxLod = lod;
      chosen = f;
    }
  }
  const baseUrl = lodMetaUrl.slice(0, lodMetaUrl.lastIndexOf('/') + 1);
  const chunkMetaUrl = baseUrl + chosen;
  const chunkRes = await fetch(chunkMetaUrl);
  if (!chunkRes.ok) return null;
  const chunkMeta = await chunkRes.json();
  const chunkDirUrl = chunkMetaUrl.slice(0, chunkMetaUrl.lastIndexOf('/') + 1);

  const mins = chunkMeta.means?.mins;
  const maxs = chunkMeta.means?.maxs;
  const meanFiles = chunkMeta.means?.files;
  const sh0Files = chunkMeta.sh0?.files;
  if (!mins || !maxs || !meanFiles || meanFiles.length < 2) return null;

  async function loadImagePixels(url) {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    const bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    return ctx.getImageData(0, 0, c.width, c.height).data;
  }

  const [lowData, highData, sh0Data] = await Promise.all([
    loadImagePixels(chunkDirUrl + meanFiles[0]),
    loadImagePixels(chunkDirUrl + meanFiles[1]),
    sh0Files?.[0] ? loadImagePixels(chunkDirUrl + sh0Files[0]) : Promise.resolve(null),
  ]);
  if (!lowData || !highData) return null;

  const count = Math.min(chunkMeta.count || (lowData.length / 4), lowData.length / 4);
  const pts = [];
  const dx = maxs[0] - mins[0];
  const dy = maxs[1] - mins[1];
  const dz = maxs[2] - mins[2];
  const inv65535 = 1 / 65535;
  const unlog = (v) => Math.sign(v) * (Math.exp(Math.abs(v)) - 1);

  for (let i = 0; i < count; i++) {
    const o = i * 4;

    if (sh0Data && sh0Data[o + 3] < 45) continue;

    const qx = lowData[o] + (highData[o] << 8);
    const qy = lowData[o + 1] + (highData[o + 1] << 8);
    const qz = lowData[o + 2] + (highData[o + 2] << 8);

    const lx = mins[0] + qx * inv65535 * dx;
    const ly = mins[1] + qy * inv65535 * dy;
    const lz = mins[2] + qz * inv65535 * dz;

    pts.push(unlog(lx), unlog(ly), unlog(lz));
  }
  return new Float32Array(pts);
}

async function pickWorldPoint(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  const sx = clientX - rect.left;
  const sy = clientY - rect.top;
  const worldOrigin = cameraEntity.getPosition().clone();

  if (gpuPicker && typeof gpuPicker.getWorldPointAsync === 'function') {
    try {
      const scale = 0.5;
      const pw = Math.max(1, Math.floor(rect.width * scale));
      const ph = Math.max(1, Math.floor(rect.height * scale));
      gpuPicker.resize(pw, ph);
      const worldLayer = app.scene.layers.getLayerByName('World');
      gpuPicker.prepare(cameraEntity.camera, app.scene, worldLayer ? [worldLayer] : undefined);
      const px = Math.max(0, Math.min(pw - 1, Math.floor(sx * scale)));
      const py = Math.max(0, Math.min(ph - 1, Math.floor(sy * scale)));
      const wp = await gpuPicker.getWorldPointAsync(px, py);
      if (wp && Number.isFinite(wp.x) && Number.isFinite(wp.y) && Number.isFinite(wp.z)) {
        const dist = wp.distance(worldOrigin);
        if (dist > 0.2 && dist < 40000) {
          return { point: wp.clone(), hitDist: dist, exact: true };
        }
      }
    } catch (err) {
      console.warn('GPU depth pick fallback to splat cloud:', err);
    }
  }

  const nearPt = new pc.Vec3();
  const farPt = new pc.Vec3();
  cameraEntity.camera.screenToWorld(sx, sy, cameraEntity.camera.nearClip, nearPt);
  cameraEntity.camera.screenToWorld(sx, sy, cameraEntity.camera.nearClip + 100, farPt);
  const worldDir = new pc.Vec3().sub2(farPt, nearPt).normalize();

  const worldMat = sceneRoot.getWorldTransform();
  const invMat = worldMat.clone().invert();
  const localOrigin = new pc.Vec3();
  const localEnd = new pc.Vec3();
  invMat.transformPoint(worldOrigin, localOrigin);
  invMat.transformPoint(new pc.Vec3(worldOrigin.x + worldDir.x, worldOrigin.y + worldDir.y, worldOrigin.z + worldDir.z), localEnd);
  const localDir = new pc.Vec3().sub2(localEnd, localOrigin).normalize();

  const camPos = worldOrigin;
  const camFwd = cameraEntity.forward;
  const screenTmp = new pc.Vec3();
  const worldTmp = new pc.Vec3();
  const localTmp = new pc.Vec3();
  const pickRadiusPx = 14;
  const pickRadiusSq = pickRadiusPx * pickRadiusPx;

  const candidates = [];
  for (const entry of loadedTiles.values()) {
    if (!entry.pickPoints || entry.status !== 'loaded') continue;

    if (entry.bound) {
      const hit = rayIntersectAABB(
        localOrigin.x, localOrigin.y, localOrigin.z,
        localDir.x, localDir.y, localDir.z,
        entry.bound.min, entry.bound.max
      );
      if (!hit) continue;
    }
    const pts = entry.pickPoints;
    for (let i = 0; i < pts.length; i += 3) {
      localTmp.set(pts[i], pts[i + 1], pts[i + 2]);
      worldMat.transformPoint(localTmp, worldTmp);

      const vx = worldTmp.x - camPos.x;
      const vy = worldTmp.y - camPos.y;
      const vz = worldTmp.z - camPos.z;
      const depth = vx * camFwd.x + vy * camFwd.y + vz * camFwd.z;
      if (depth <= 0.2) continue;

      cameraEntity.camera.worldToScreen(worldTmp, screenTmp);
      const dx = screenTmp.x - sx;
      const dy = screenTmp.y - sy;
      const d2 = dx * dx + dy * dy;
      if (d2 <= pickRadiusSq) {
        candidates.push({ depth, x: worldTmp.x, y: worldTmp.y, z: worldTmp.z });
      }
    }
  }

  if (candidates.length === 0 && atState.loaded && atState.positions && atState.pointEntity?.enabled) {
    const pts = atState.positions;
    const step = Math.max(1, Math.floor(pts.length / 3 / 80000)) * 3;
    for (let i = 0; i < pts.length; i += step) {
      localTmp.set(pts[i], pts[i + 1], pts[i + 2]);
      worldMat.transformPoint(localTmp, worldTmp);
      const vx = worldTmp.x - camPos.x;
      const vy = worldTmp.y - camPos.y;
      const vz = worldTmp.z - camPos.z;
      const depth = vx * camFwd.x + vy * camFwd.y + vz * camFwd.z;
      if (depth <= 0.2) continue;
      cameraEntity.camera.worldToScreen(worldTmp, screenTmp);
      const dx = screenTmp.x - sx;
      const dy = screenTmp.y - sy;
      if (dx * dx + dy * dy <= pickRadiusSq) {
        candidates.push({ depth, x: worldTmp.x, y: worldTmp.y, z: worldTmp.z });
      }
    }
  }

  if (candidates.length > 0) {

    candidates.sort((a, b) => a.depth - b.depth);
    const pickIdx = Math.min(candidates.length - 1, Math.floor(candidates.length * 0.08));
    const best = candidates[pickIdx];
    const pt = new pc.Vec3(best.x, best.y, best.z);
    return { point: pt, hitDist: pt.distance(worldOrigin), exact: true };
  }

  return null;
}

canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
  if (document.activeElement && document.activeElement !== document.body) {
    document.activeElement.blur();
  }
  canvas.setPointerCapture(e.pointerId);
  camState.dragging = true;
  camState.lastX = e.clientX;
  camState.lastY = e.clientY;
  camState.dragMode = (e.button === 2 || e.button === 1 || e.shiftKey) ? 'pan' : 'orbit';
});
canvas.addEventListener('pointermove', (e) => {
  if (!camState.dragging) return;
  const dx = e.clientX - camState.lastX;
  const dy = e.clientY - camState.lastY;
  camState.lastX = e.clientX;
  camState.lastY = e.clientY;

  if (camState.dragMode === 'orbit') {
    camState.yaw -= dx * 0.28;
    camState.pitch = Math.max(-89, Math.min(89, camState.pitch - dy * 0.28));
  } else {
    const panSpeed = Math.max(0.05, camState.distance * 0.0014);
    addScaled(camState.target, cameraEntity.right, -dx * panSpeed);
    addScaled(camState.target, cameraEntity.up, dy * panSpeed);
  }
});
canvas.addEventListener('pointerup', (e) => {
  camState.dragging = false;
  try { canvas.releasePointerCapture(e.pointerId); } catch {}
});
canvas.addEventListener('dblclick', async (e) => {
  const picked = await pickWorldPoint(e.clientX, e.clientY);
  if (!picked) {
    showToast(t('toastPickMiss'), 1500);
    return;
  }
  camState.target.copy(picked.point);
  camState.distance = Math.max(1.5, Math.min(camState.distance, picked.hitDist * 0.78));
  camState.focusMarkerPos = picked.point.clone();
  camState.focusMarkerTimer = 1.4;
  spawnPickRipple(e.clientX, e.clientY);
});
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const factor = Math.pow(1.0015, e.deltaY);
  camState.distance = Math.max(0.5, Math.min(20000, camState.distance * factor));
}, { passive: false });

window.addEventListener('keydown', (e) => {
  if (document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
  const code = e.code;
  camState.codes.add(code);
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
    e.preventDefault();
  }
  if (code === 'KeyF') {
    fitToLoadedBounds();
  }
});
window.addEventListener('keyup', (e) => {
  camState.codes.delete(e.code);
});
window.addEventListener('blur', () => {
  camState.codes.clear();
  camState.dragging = false;
});

function focusOnWorldAABB(aabb) {
  const center = new pc.Vec3().add2(aabb.min, aabb.max).mulScalar(0.5);
  const size = new pc.Vec3().sub2(aabb.max, aabb.min);
  const radius = Math.max(5, size.length() * 0.5);
  camState.target.copy(center);
  camState.distance = radius * 1.9;
}

let currentSnapshot = null;
let activeFilter = 'all';
let showBounds3D = true;
let hasInitialFit = false;
let lodBaseDistance = 15;
let lodMultiplier = 3.0;
let forceLod0 = false;
let splatBudgetMillions = 6;

const loadedTiles = new Map();

const skyControlRow = document.getElementById('sky-control-row');
const chkSky = document.getElementById('chk-sky');
const skyState = {
  url: null,
  fileHandle: null,
  entity: null,
  asset: null,
  loading: false,
  loaded: false,
};

function clearSky() {
  if (skyState.entity) {
    skyState.entity.destroy();
    skyState.entity = null;
  }
  if (skyState.asset) {
    app.assets.remove(skyState.asset);
    skyState.asset.unload();
    skyState.asset = null;
  }
  skyState.url = null;
  skyState.fileHandle = null;
  skyState.loading = false;
  skyState.loaded = false;
  skyControlRow.style.display = 'none';
}

function loadSky(skyUrl) {
  if (!skyUrl || skyState.loading || (skyState.loaded && skyState.url === skyUrl)) return;
  if (skyState.entity || skyState.asset) {
    const keepHandle = skyState.fileHandle;
    clearSky();
    skyState.fileHandle = keepHandle;
  }
  skyState.url = skyUrl;
  skyState.loading = true;
  skyControlRow.style.display = 'flex';

  const asset = new pc.Asset('gsplat_sky_ply', 'gsplat', {
    url: skyUrl,
    filename: 'sky.ply',
  });
  skyState.asset = asset;

  asset.on('load', () => {
    if (skyState.asset !== asset) {
      app.assets.remove(asset);
      asset.unload();
      return;
    }
    const entity = new pc.Entity('sky_ply');
    entity.addComponent('gsplat', {
      asset: asset,
      unified: true,
    });
    entity.enabled = chkSky.checked;
    sceneRoot.addChild(entity);
    skyState.entity = entity;
    skyState.loading = false;
    skyState.loaded = true;
    showToast(t('toastSkyLoaded'), 2500);
  });

  asset.on('error', (err) => {
    console.warn('Failed to load sky.ply:', err);
    if (skyState.asset === asset) {
      skyState.loading = false;
      skyState.loaded = false;
      skyState.asset = null;
    }
  });

  app.assets.add(asset);
  app.assets.load(asset);
}

chkSky.addEventListener('change', () => {
  if (skyState.entity) skyState.entity.enabled = chkSky.checked;
});

const atPromptModal = document.getElementById('at-prompt-modal');
const atSourceLabel = document.getElementById('at-source-label');
const atControlsRow = document.getElementById('at-controls-row');
const atSlidersWrap = document.getElementById('at-sliders-wrap');
const chkAtPoints = document.getElementById('chk-at-points');
const chkAtCameras = document.getElementById('chk-at-cameras');
const btnAtLoadManual = document.getElementById('btn-at-load-manual');
const rngAtPointSize = document.getElementById('rng-at-point-size');
const valAtPointSize = document.getElementById('val-at-point-size');
const rngAtCamSize = document.getElementById('rng-at-cam-size');
const valAtCamSize = document.getElementById('val-at-cam-size');

const atState = {
  source: null,
  loaded: false,
  loading: false,
  promptedForDir: null,
  pointEntity: null,
  cameraEntity: null,
  setPointSizeScale: null,
  setCameraSizeScale: null,
  pointSizeScale: 1.0,
  camSizeScale: 1.0,
  positions: null,
  bound: null,
};

function clearAtScene() {
  if (atState.pointEntity) {
    atState.pointEntity.destroy();
    atState.pointEntity = null;
  }
  if (atState.cameraEntity) {
    atState.cameraEntity.destroy();
    atState.cameraEntity = null;
  }
  atState.loaded = false;
  atState.loading = false;
  atState.setPointSizeScale = null;
  atState.setCameraSizeScale = null;
  atState.positions = null;
  atState.bound = null;
  atState.source = null;
  atControlsRow.style.display = 'none';
  atSlidersWrap.style.display = 'none';
  atPromptModal.classList.remove('show');
}

async function loadAtPreview() {
  if (!atState.source || atState.loading || atState.loaded) return;
  atState.loading = true;
  atPromptModal.classList.remove('show');
  btnAtLoadManual.disabled = true;
  banner.style.display = 'block';
  banner.style.borderColor = '';
  banner.style.color = '';
  banner.textContent = t('atLoading', { pct: 0 });

  try {
    const data = await loadLocalAtData(atState.source, (pct) => {
      banner.textContent = t('atLoading', { pct });
    });
    if (!data) throw new Error('Empty AT data');

    if (data.pointCount > 0) {
      const pcRes = createPointCloudEntity(pc, app, data.positions, data.colors, data.bound, atState.pointSizeScale);
      if (pcRes) {
        atState.pointEntity = pcRes.entity;
        atState.setPointSizeScale = pcRes.setPointSizeScale;
        atState.pointEntity.enabled = chkAtPoints.checked;
        sceneRoot.addChild(atState.pointEntity);
      }
      atState.positions = data.positions;
    }
    if (data.cameraCount > 0) {
      const camRes = createCamerasEntity(pc, app, data.cameras, data.bound, atState.camSizeScale);
      if (camRes) {
        atState.cameraEntity = camRes.entity;
        atState.setCameraSizeScale = camRes.setCameraSizeScale;
        atState.cameraEntity.enabled = chkAtCameras.checked;
        sceneRoot.addChild(atState.cameraEntity);
      }
    }
    atState.bound = data.bound;
    atState.loaded = true;
    btnAtLoadManual.style.display = 'none';
    atSlidersWrap.style.display = 'block';
    showToast(t('atLoadedToast', { points: formatCount(data.pointCount), cameras: data.cameraCount }));

    if (!hasInitialFit && atState.bound) {
      hasInitialFit = true;
      fitToLoadedBounds();
      updateCameraImmediate();
    }
  } catch (err) {
    console.error('AT load error:', err);
    showToast(t('atLoadFail', { err: err?.message || err }), 4500);
  } finally {
    atState.loading = false;
    btnAtLoadManual.disabled = false;
    banner.style.display = 'none';
  }
}

document.getElementById('btn-at-confirm').addEventListener('click', loadAtPreview);
document.getElementById('btn-at-cancel').addEventListener('click', () => {
  atPromptModal.classList.remove('show');
});
btnAtLoadManual.addEventListener('click', loadAtPreview);
chkAtPoints.addEventListener('change', () => {
  if (atState.pointEntity) atState.pointEntity.enabled = chkAtPoints.checked;
});
chkAtCameras.addEventListener('change', () => {
  if (atState.cameraEntity) atState.cameraEntity.enabled = chkAtCameras.checked;
});
rngAtPointSize.addEventListener('input', () => {
  atState.pointSizeScale = parseFloat(rngAtPointSize.value);
  valAtPointSize.textContent = atState.pointSizeScale.toFixed(1) + 'x';
  if (atState.setPointSizeScale) atState.setPointSizeScale(atState.pointSizeScale);
});
rngAtCamSize.addEventListener('input', () => {
  atState.camSizeScale = parseFloat(rngAtCamSize.value);
  valAtCamSize.textContent = atState.camSizeScale.toFixed(1) + 'x';
  if (atState.setCameraSizeScale) atState.setCameraSizeScale(atState.camSizeScale);
});

function loadTile(tile) {
  if (!tile || tile.status !== 'ready' || !tile.lodMetaUrl) return;
  if (loadedTiles.has(tile.name)) return;

  const entry = {
    name: tile.name,
    entity: null,
    asset: null,
    status: 'loading',
    bound: tile.bound,
    lodTree: null,
    pickPoints: null,
  };
  loadedTiles.set(tile.name, entry);
  renderTileList();
  drawMinimap();

  fetch(tile.lodMetaUrl)
    .then((r) => (r.ok ? r.json() : null))
    .then(async (meta) => {
      if (!meta || !loadedTiles.has(tile.name)) return;
      if (meta.tree) entry.lodTree = meta.tree;
      const pts = await decodeCoarseSogPoints(tile.lodMetaUrl, meta);
      if (pts && loadedTiles.has(tile.name)) {
        entry.pickPoints = pts;
      }
    })
    .catch(() => {});

  const asset = new pc.Asset(`gsplat_${tile.name}`, 'gsplat', {
    url: tile.lodMetaUrl,
  });
  entry.asset = asset;

  asset.on('load', () => {
    if (!loadedTiles.has(tile.name)) {

      app.assets.remove(asset);
      asset.unload();
      return;
    }
    const entity = new pc.Entity(tile.name);
    entity.addComponent('gsplat', {
      asset: asset,
      unified: true,
      lodBaseDistance: lodBaseDistance,
      lodMultiplier: lodMultiplier,
      lodRangeMin: 0,
      lodRangeMax: forceLod0 ? 0 : 99,
    });
    sceneRoot.addChild(entity);
    entry.entity = entity;
    entry.status = 'loaded';

    updateHudCounts();
    renderTileList();
    drawMinimap();

    if (!hasInitialFit) {
      hasInitialFit = true;
      fitToLoadedBounds();
      updateCameraImmediate();
    }
  });

  asset.on('error', (err) => {
    console.error('Failed to load tile', tile.name, err);
    entry.status = 'error';
    loadedTiles.delete(tile.name);
    showToast(t('toastLoadFail', { name: tile.name, err }));
    renderTileList();
    drawMinimap();
  });

  app.assets.add(asset);
  app.assets.load(asset);
}

function unloadTile(tileName) {
  const entry = loadedTiles.get(tileName);
  if (!entry) return;
  loadedTiles.delete(tileName);
  if (entry.entity) {
    entry.entity.destroy();
  }
  if (entry.asset) {
    app.assets.remove(entry.asset);
    entry.asset.unload();
  }
  updateHudCounts();
  renderTileList();
  drawMinimap();
}

function clearAllLoadedTiles() {
  for (const name of Array.from(loadedTiles.keys())) {
    unloadTile(name);
  }
  hasInitialFit = false;
}

function fitToLoadedBounds() {
  const wMin = new pc.Vec3(Infinity, Infinity, Infinity);
  const wMax = new pc.Vec3(-Infinity, -Infinity, -Infinity);
  let found = false;

  for (const [name, entry] of loadedTiles.entries()) {
    if (entry.bound) {
      const aabb = rawBoundToWorldAABB(entry.bound);
      wMin.min(aabb.min);
      wMax.max(aabb.max);
      found = true;
    }
  }

  if (!found && atState.bound) {
    const aabb = rawBoundToWorldAABB(atState.bound);
    wMin.min(aabb.min);
    wMax.max(aabb.max);
    found = true;
  }

  if (!found && currentSnapshot) {
    for (const t of currentSnapshot.tiles) {
      if (t.bound) {
        const aabb = rawBoundToWorldAABB(t.bound);
        wMin.min(aabb.min);
        wMax.max(aabb.max);
        found = true;
      } else if (t.roi?.boundary?.length >= 4) {
        const xs = t.roi.boundary.map((p) => p[0]);
        const ys = t.roi.boundary.map((p) => p[1]);
        const aabb = rawBoundToWorldAABB({
          min: [Math.min(...xs), Math.min(...ys), t.roi.min_z ?? 0],
          max: [Math.max(...xs), Math.max(...ys), t.roi.max_z ?? 50],
        });
        wMin.min(aabb.min);
        wMax.max(aabb.max);
        found = true;
      }
    }
  }
  if (found) {
    focusOnWorldAABB({ min: wMin, max: wMax });
  }
}

function focusTile(tile) {
  if (tile.bound) {
    focusOnWorldAABB(rawBoundToWorldAABB(tile.bound));
  } else if (tile.roi?.boundary?.length >= 4) {
    const xs = tile.roi.boundary.map((p) => p[0]);
    const ys = tile.roi.boundary.map((p) => p[1]);
    focusOnWorldAABB(rawBoundToWorldAABB({
      min: [Math.min(...xs), Math.min(...ys), tile.roi.min_z ?? 0],
      max: [Math.max(...xs), Math.max(...ys), tile.roi.max_z ?? 50],
    }));
  }
}

let fpsFrames = 0;
let fpsTime = 0;
const hudFps = document.getElementById('hud-fps');

function drawBoxLines(aabb, color) {
  const { min, max } = aabb;
  const p000 = new pc.Vec3(min.x, min.y, min.z);
  const p100 = new pc.Vec3(max.x, min.y, min.z);
  const p110 = new pc.Vec3(max.x, max.y, min.z);
  const p010 = new pc.Vec3(min.x, max.y, min.z);
  const p001 = new pc.Vec3(min.x, min.y, max.z);
  const p101 = new pc.Vec3(max.x, min.y, max.z);
  const p111 = new pc.Vec3(max.x, max.y, max.z);
  const p011 = new pc.Vec3(min.x, max.y, max.z);
  const pts = [
    p000, p100, p100, p110, p110, p010, p010, p000,
    p001, p101, p101, p111, p111, p011, p011, p001,
    p000, p001, p100, p101, p110, p111, p010, p011,
  ];
  app.drawLines(pts, color);
}

const colorLoaded = new pc.Color(0.13, 0.77, 0.37, 0.85);
const colorReady = new pc.Color(0.02, 0.71, 0.83, 0.65);
const colorExporting = new pc.Color(0.96, 0.62, 0.04, 0.85);
const colorPending = new pc.Color(0.35, 0.42, 0.52, 0.25);

app.on('update', (dt) => {

  fpsFrames++;
  fpsTime += dt;
  if (fpsTime >= 0.5) {
    hudFps.textContent = String(Math.round(fpsFrames / fpsTime));
    fpsFrames = 0;
    fpsTime = 0;
  }

  const codes = camState.codes;
  const boost = (codes.has('ShiftLeft') || codes.has('ShiftRight')) ? 3.0
    : (codes.has('AltLeft') || codes.has('AltRight')) ? 0.25 : 1.0;
  const moveSpeed = Math.max(2.0, camState.distance * 0.55) * camState.moveSpeedScale * boost * dt;

  if (codes.has('KeyW') || codes.has('ArrowUp')) {
    addScaled(camState.target, cameraEntity.forward, moveSpeed);
  }
  if (codes.has('KeyS') || codes.has('ArrowDown')) {
    addScaled(camState.target, cameraEntity.forward, -moveSpeed);
  }
  if (codes.has('KeyA') || codes.has('ArrowLeft')) {
    addScaled(camState.target, cameraEntity.right, -moveSpeed);
  }
  if (codes.has('KeyD') || codes.has('ArrowRight')) {
    addScaled(camState.target, cameraEntity.right, moveSpeed);
  }
  if (codes.has('KeyE') || codes.has('Space')) {
    camState.target.y += moveSpeed;
  }
  if (codes.has('KeyQ') || codes.has('KeyC')) {
    camState.target.y -= moveSpeed;
  }

  if (camState.focusMarkerTimer > 0 && camState.focusMarkerPos) {
    camState.focusMarkerTimer = Math.max(0, camState.focusMarkerTimer - dt);
    const p = camState.focusMarkerPos;
    const s = Math.max(0.5, camState.smoothDistance * 0.035);
    const alpha = Math.min(1, camState.focusMarkerTimer);
    const markerColor = new pc.Color(0.31, 0.49, 1.0, alpha);
    app.drawLines([
      new pc.Vec3(p.x - s, p.y, p.z), new pc.Vec3(p.x + s, p.y, p.z),
      new pc.Vec3(p.x, p.y - s, p.z), new pc.Vec3(p.x, p.y + s, p.z),
      new pc.Vec3(p.x, p.y, p.z - s), new pc.Vec3(p.x, p.y, p.z + s),
    ], markerColor);
  }

  const t = Math.min(1, dt * 12);
  camState.smoothTarget.lerp(camState.smoothTarget, camState.target, t);
  camState.smoothDistance += (camState.distance - camState.smoothDistance) * t;
  camState.smoothYaw += (camState.yaw - camState.smoothYaw) * t;
  camState.smoothPitch += (camState.pitch - camState.smoothPitch) * t;

  const radYaw = camState.smoothYaw * pc.math.DEG_TO_RAD;
  const radPitch = camState.smoothPitch * pc.math.DEG_TO_RAD;
  const cosPitch = Math.cos(radPitch);
  const offset = new pc.Vec3(
    Math.sin(radYaw) * cosPitch * camState.smoothDistance,
    -Math.sin(radPitch) * camState.smoothDistance,
    Math.cos(radYaw) * cosPitch * camState.smoothDistance
  );

  cameraEntity.setPosition(
    camState.smoothTarget.x + offset.x,
    camState.smoothTarget.y + offset.y,
    camState.smoothTarget.z + offset.z
  );
  cameraEntity.lookAt(camState.smoothTarget);

  if (showBounds3D && currentSnapshot) {
    for (const tile of currentSnapshot.tiles) {
      let bound = tile.bound;
      if (!bound && tile.roi?.boundary?.length >= 4) {
        const xs = tile.roi.boundary.map((p) => p[0]);
        const ys = tile.roi.boundary.map((p) => p[1]);
        bound = {
          min: [Math.min(...xs), Math.min(...ys), tile.roi.min_z ?? 0],
          max: [Math.max(...xs), Math.max(...ys), tile.roi.max_z ?? 10],
        };
      }
      if (!bound) continue;
      const aabb = rawBoundToWorldAABB(bound);
      let color = colorPending;
      if (loadedTiles.has(tile.name)) color = colorLoaded;
      else if (tile.status === 'ready') color = colorReady;
      else if (tile.status === 'exporting') color = colorExporting;
      drawBoxLines(aabb, color);
    }
  }
});

const minimapCanvas = document.getElementById('minimap');
const minimapCtx = minimapCanvas.getContext('2d');
const minimapTip = document.getElementById('minimap-tip');
let minimapRects = [];

function drawMinimap() {
  const dpr = window.devicePixelRatio || 1;
  const w = minimapCanvas.clientWidth;
  const h = minimapCanvas.clientHeight;
  if (!w || !h) return;
  minimapCanvas.width = Math.round(w * dpr);
  minimapCanvas.height = Math.round(h * dpr);
  minimapCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  minimapCtx.clearRect(0, 0, w, h);
  minimapRects = [];

  if (!currentSnapshot || !currentSnapshot.tiles.length) return;

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  const items = [];
  for (const tile of currentSnapshot.tiles) {
    let x0, y0, x1, y1;
    if (tile.roi?.boundary?.length >= 4) {
      const xs = tile.roi.boundary.map((p) => p[0]);
      const ys = tile.roi.boundary.map((p) => p[1]);
      x0 = Math.min(...xs); x1 = Math.max(...xs);
      y0 = Math.min(...ys); y1 = Math.max(...ys);
    } else if (tile.bound) {
      x0 = tile.bound.min[0]; x1 = tile.bound.max[0];
      y0 = tile.bound.min[1]; y1 = tile.bound.max[1];
    } else {
      continue;
    }
    minX = Math.min(minX, x0); maxX = Math.max(maxX, x1);
    minY = Math.min(minY, y0); maxY = Math.max(maxY, y1);
    items.push({ tile, x0, y0, x1, y1 });
  }
  if (!items.length) return;

  const pad = 10;
  const spanX = Math.max(1e-3, maxX - minX);
  const spanY = Math.max(1e-3, maxY - minY);
  const scale = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanY);
  const offX = (w - spanX * scale) * 0.5;
  const offY = (h - spanY * scale) * 0.5;

  for (const it of items) {
    const rx = offX + (it.x0 - minX) * scale;
    const ry = h - (offY + (it.y1 - minY) * scale);
    const rw = Math.max(2, (it.x1 - it.x0) * scale);
    const rh = Math.max(2, (it.y1 - it.y0) * scale);

    const isLoaded = loadedTiles.has(it.tile.name);
    let fill = 'rgba(51, 65, 85, 0.45)';
    let stroke = 'rgba(148, 163, 184, 0.25)';
    if (isLoaded) {
      fill = 'rgba(34, 197, 94, 0.65)';
      stroke = '#4ade80';
    } else if (it.tile.status === 'ready') {
      fill = 'rgba(6, 182, 212, 0.55)';
      stroke = '#22d3ee';
    } else if (it.tile.status === 'exporting') {
      fill = 'rgba(245, 158, 11, 0.65)';
      stroke = '#fbbf24';
    }

    minimapCtx.fillStyle = fill;
    minimapCtx.strokeStyle = stroke;
    minimapCtx.lineWidth = 1;
    minimapCtx.fillRect(rx, ry, rw, rh);
    minimapCtx.strokeRect(rx, ry, rw, rh);

    minimapRects.push({ rx, ry, rw, rh, tile: it.tile });
  }
}

function hitTestMinimap(mx, my) {
  for (let i = minimapRects.length - 1; i >= 0; i--) {
    const r = minimapRects[i];
    if (mx >= r.rx && mx <= r.rx + r.rw && my >= r.ry && my <= r.ry + r.rh) {
      return r.tile;
    }
  }
  return null;
}

minimapCanvas.addEventListener('mousemove', (e) => {
  const rect = minimapCanvas.getBoundingClientRect();
  const mx = e.clientX - rect.left;
  const my = e.clientY - rect.top;
  const tile = hitTestMinimap(mx, my);
  if (tile) {
    const statusText = loadedTiles.has(tile.name)
      ? t('statusLoaded')
      : tile.status === 'ready'
        ? t('statusReady')
        : tile.status === 'exporting'
          ? t('statusExporting', { done: tile.chunksDone, total: tile.chunksTotal })
          : t('statusPending');
    minimapTip.textContent = `${tile.name} · ${statusText}`;
    minimapTip.style.display = 'block';
    minimapTip.style.left = Math.min(rect.width - 120, mx + 10) + 'px';
    minimapTip.style.top = Math.max(4, my - 24) + 'px';
  } else {
    minimapTip.style.display = 'none';
  }
});
minimapCanvas.addEventListener('mouseleave', () => {
  minimapTip.style.display = 'none';
});
minimapCanvas.addEventListener('click', (e) => {
  const rect = minimapCanvas.getBoundingClientRect();
  const tile = hitTestMinimap(e.clientX - rect.left, e.clientY - rect.top);
  if (!tile) return;
  if (tile.status === 'ready' && !loadedTiles.has(tile.name)) {
    loadTile(tile);
  }
  focusTile(tile);
});

const dirInput = document.getElementById('dir-input');
const liveDot = document.getElementById('live-dot');
const tileListEl = document.getElementById('tile-list');
const chkAutoload = document.getElementById('chk-autoload');

function updateHudCounts() {
  const count = Array.from(loadedTiles.values()).filter((e) => e.status === 'loaded').length;
  document.getElementById('hud-loaded').textContent = String(count);
  document.getElementById('loaded-count-label').textContent = t('loadedCount', { n: count });
}

function renderTileList() {
  if (!currentSnapshot) return;
  const filtered = currentSnapshot.tiles.filter((t) => {
    if (activeFilter === 'all') return true;
    return t.status === activeFilter;
  });

  tileListEl.innerHTML = '';
  for (const tile of filtered) {
    const loadedEntry = loadedTiles.get(tile.name);
    const isLoaded = Boolean(loadedEntry);

    const row = document.createElement('div');
    row.className = 'tile-item';

    const badge = document.createElement('span');
    badge.className = 'tile-badge ' + (
      isLoaded ? 'badge-ready-loaded' :
      tile.status === 'ready' ? 'badge-ready' :
      tile.status === 'exporting' ? 'badge-exporting' : 'badge-pending'
    );

    const info = document.createElement('div');
    info.className = 'tile-info';

    const nameEl = document.createElement('div');
    nameEl.className = 'tile-name';
    nameEl.textContent = tile.name;

    const subEl = document.createElement('div');
    subEl.className = 'tile-sub';
    if (tile.status === 'ready') {
      subEl.textContent = t('tileSubReady', {
        lod: tile.lodLevels,
        size: formatBytes(tile.totalBytes),
        splats: formatCount(tile.splatCountLod0),
      });
    } else if (tile.status === 'exporting') {
      subEl.textContent = t('tileSubExporting', {
        done: tile.chunksDone,
        total: tile.chunksTotal,
        size: formatBytes(tile.totalBytes),
      });
    } else {
      subEl.textContent = tile.hasPly ? t('tileSubPlyDone') : t('tileSubPending');
    }

    info.appendChild(nameEl);
    info.appendChild(subEl);

    const actions = document.createElement('div');
    actions.className = 'tile-actions';

    if (tile.status === 'ready') {
      const toggleBtn = document.createElement('button');
      toggleBtn.className = 'mini-btn';
      toggleBtn.textContent = isLoaded
        ? (loadedEntry.status === 'loading' ? t('btnLoading') : t('btnUnload'))
        : t('btnLoad');
      toggleBtn.onclick = () => {
        if (loadedTiles.has(tile.name)) unloadTile(tile.name);
        else loadTile(tile);
      };
      actions.appendChild(toggleBtn);
    }

    const focusBtn = document.createElement('button');
    focusBtn.className = 'mini-btn';
    focusBtn.textContent = t('btnFocus');
    focusBtn.onclick = () => focusTile(tile);
    actions.appendChild(focusBtn);

    row.appendChild(badge);
    row.appendChild(info);
    row.appendChild(actions);
    tileListEl.appendChild(row);
  }
}

const knownReadySet = new Set();

function applySnapshot(snap) {
  const isDirChanged = currentSnapshot && currentSnapshot.dir !== snap.dir;
  if (isDirChanged) {
    clearAllLoadedTiles();
    clearSky();
    knownReadySet.clear();
  }
  currentSnapshot = snap;

  if (snap.skyUrl && !skyState.loaded && !skyState.loading) {
    loadSky(snap.skyUrl);
  }

  if (document.activeElement !== dirInput) {
    dirInput.value = snap.dir || '';
  }

  const { total, ready, exporting, totalBytes, totalSplatsLod0, plyCount } = snap.summary;
  const pctReady = total > 0 ? (ready / total) * 100 : 0;
  const pctExport = total > 0 ? (exporting / total) * 100 : 0;

  document.getElementById('pct-text').textContent = `${pctReady.toFixed(1)}%`;
  document.getElementById('bar-ready').style.width = `${pctReady}%`;
  document.getElementById('bar-exporting').style.width = `${pctExport}%`;
  document.getElementById('stat-ready').textContent = `${ready} / ${total}`;
  document.getElementById('stat-size').textContent = formatBytes(totalBytes);
  document.getElementById('stat-splats').textContent = formatCount(totalSplatsLod0);
  document.getElementById('ply-badge').textContent = plyCount ? `PLY: ${plyCount}/${total}` : '';

  for (const tile of snap.tiles) {
    if (tile.status === 'ready') {
      const isNew = !knownReadySet.has(tile.name);
      if (isNew) {
        knownReadySet.add(tile.name);
        if (chkAutoload.checked && !loadedTiles.has(tile.name)) {
          if (!isDirChanged && loadedTiles.size > 0) {
            showToast(t('toastAutoLoad', { name: tile.name }));
          }
          loadTile(tile);
        }
      }
    }
  }

  updateHudCounts();
  renderTileList();
  drawMinimap();
}

let eventSource = null;
let localScanTimer = null;
let localRootHandle = null;
let localSogDirHandle = null;
let localDisplayName = '';

const welcomeModal = document.getElementById('welcome-modal');
const localDirLabel = document.getElementById('local-dir-label');

const LOCAL_MIME = {
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
};

function getMimeByPath(p) {
  const idx = p.lastIndexOf('.');
  const ext = idx >= 0 ? p.slice(idx).toLowerCase() : '';
  return LOCAL_MIME[ext] || 'application/octet-stream';
}

async function ensureServiceWorker() {
  if (!('serviceWorker' in navigator)) {
    throw new Error(t('swUnsupported'));
  }
  await navigator.serviceWorker.register('./sw.js', { scope: './' });
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) {
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 2000);
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
    });
  }
}

async function getSubDirSafe(parent, names) {
  let cur = parent;
  for (const name of names) {
    try {
      cur = await cur.getDirectoryHandle(name);
    } catch {
      return null;
    }
  }
  return cur;
}

async function readJsonFromHandle(dirHandle, relParts) {
  try {
    let cur = dirHandle;
    for (let i = 0; i < relParts.length - 1; i++) {
      cur = await cur.getDirectoryHandle(relParts[i]);
    }
    const fh = await cur.getFileHandle(relParts[relParts.length - 1]);
    const file = await fh.getFile();
    return JSON.parse(await file.text());
  } catch {
    return null;
  }
}

async function getFileFromRelativePath(baseDir, relPath) {
  const parts = relPath.split('/').filter(Boolean);
  let cur = baseDir;
  for (let i = 0; i < parts.length - 1; i++) {
    cur = await cur.getDirectoryHandle(parts[i]);
  }
  const fh = await cur.getFileHandle(parts[parts.length - 1]);
  return await fh.getFile();
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', async (ev) => {
    const msg = ev.data;
    const port = ev.ports && ev.ports[0];
    if (!msg || msg.type !== 'READ_LOCAL_TILE' || !port) return;
    if (msg.relPath === '__sky__/sky.ply') {
      if (!skyState.fileHandle) {
        port.postMessage({ ok: false, status: 404, error: 'sky.ply not found' });
        return;
      }
      try {
        const file = await skyState.fileHandle.getFile();
        port.postMessage({ ok: true, file, mime: 'application/octet-stream' });
      } catch {
        port.postMessage({ ok: false, status: 404, error: 'Not Found' });
      }
      return;
    }
    if (!localSogDirHandle) {
      port.postMessage({ ok: false, status: 404, error: 'No local folder selected' });
      return;
    }
    try {
      const file = await getFileFromRelativePath(localSogDirHandle, msg.relPath);
      port.postMessage({ ok: true, file, mime: getMimeByPath(msg.relPath) });
    } catch {
      port.postMessage({ ok: false, status: 404, error: 'Not Found' });
    }
  });
}

async function resolveMipMapHandles(rootHandle) {

  let sog = await getSubDirSafe(rootHandle, ['3D', 'model-gs-sog-tile']);
  if (sog) {
    const taskDir = await getSubDirSafe(rootHandle, ['task']);
    const plyDir = await getSubDirSafe(rootHandle, ['3D', 'model-gs-ply']);
    return { sogDir: sog, taskDir, plyDir, label: `${rootHandle.name}/3D/model-gs-sog-tile` };
  }

  const resultDir = await getSubDirSafe(rootHandle, ['result']);
  if (resultDir) {
    sog = await getSubDirSafe(resultDir, ['3D', 'model-gs-sog-tile']);
    const taskDir = await getSubDirSafe(resultDir, ['task']);
    const plyDir = await getSubDirSafe(resultDir, ['3D', 'model-gs-ply']);
    return { sogDir: sog, taskDir, plyDir, label: `${rootHandle.name}/result/3D/model-gs-sog-tile` };
  }

  const directSog = await getSubDirSafe(rootHandle, ['model-gs-sog-tile']);
  if (directSog) {
    const plyDir = await getSubDirSafe(rootHandle, ['model-gs-ply']);
    return { sogDir: directSog, taskDir: null, plyDir, label: `${rootHandle.name}/model-gs-sog-tile` };
  }
  return { sogDir: rootHandle, taskDir: null, plyDir: null, label: rootHandle.name };
}

async function getDirStatsHandle(dirHandle) {
  let totalBytes = 0;
  let fileCount = 0;
  let latestMtimeMs = 0;
  async function walk(dh) {
    for await (const [, handle] of dh.entries()) {
      if (handle.kind === 'directory') {
        await walk(handle);
      } else if (handle.kind === 'file') {
        try {
          const f = await handle.getFile();
          totalBytes += f.size;
          fileCount++;
          if (f.lastModified > latestMtimeMs) latestMtimeMs = f.lastModified;
        } catch {}
      }
    }
  }
  try { await walk(dirHandle); } catch {}
  return { totalBytes, fileCount, latestMtimeMs };
}

async function checkLocalTileStatus(tileName, sogDir, roiInfo) {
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
  if (!sogDir) return base;

  let tileHandle;
  try {
    tileHandle = await sogDir.getDirectoryHandle(tileName);
  } catch {
    return base;
  }

  const stats = await getDirStatsHandle(tileHandle);
  base.totalBytes = stats.totalBytes;
  base.fileCount = stats.fileCount;
  base.lastModified = stats.latestMtimeMs ? new Date(stats.latestMtimeMs).toISOString() : null;

  const lodMeta = await readJsonFromHandle(tileHandle, ['lod-meta.json']);
  if (!lodMeta || !Array.isArray(lodMeta.filenames)) {
    base.status = 'exporting';
    return base;
  }

  base.lodLevels = lodMeta.lodLevels || 0;
  base.chunksTotal = lodMeta.filenames.length;
  if (lodMeta.tree?.bound) base.bound = lodMeta.tree.bound;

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
    const parts = relMeta.split('/').filter(Boolean);
    const chunkMeta = await readJsonFromHandle(tileHandle, parts);
    if (!chunkMeta) continue;

    const chunkDirParts = parts.slice(0, -1);
    const chunkDirHandle = chunkDirParts.length ? await getSubDirSafe(tileHandle, chunkDirParts) : tileHandle;
    if (!chunkDirHandle) continue;

    const requiredFiles = [];
    if (Array.isArray(chunkMeta.means?.files)) requiredFiles.push(...chunkMeta.means.files);
    if (Array.isArray(chunkMeta.quats?.files)) requiredFiles.push(...chunkMeta.quats.files);
    if (Array.isArray(chunkMeta.scales?.files)) requiredFiles.push(...chunkMeta.scales.files);
    if (Array.isArray(chunkMeta.sh0?.files)) requiredFiles.push(...chunkMeta.sh0.files);
    if (Array.isArray(chunkMeta.shN?.files)) requiredFiles.push(...chunkMeta.shN.files);

    let allReady = requiredFiles.length > 0;
    for (const fName of requiredFiles) {
      try {
        const fh = await chunkDirHandle.getFileHandle(fName);
        const f = await fh.getFile();
        if (f.size <= 0) { allReady = false; break; }
      } catch {
        allReady = false;
        break;
      }
    }
    if (allReady) chunksDone++;
  }

  base.chunksDone = chunksDone;
  if (base.chunksTotal > 0 && chunksDone === base.chunksTotal) {
    base.status = 'ready';
    base.lodMetaUrl = `/__local_tiles__/${encodeURIComponent(tileName)}/lod-meta.json`;
  } else {
    base.status = 'exporting';
  }
  return base;
}

let isLocalScanning = false;
async function scanLocalDirectory() {
  if (!localRootHandle || isLocalScanning) return;
  isLocalScanning = true;
  try {
    const { sogDir, taskDir, plyDir, label } = await resolveMipMapHandles(localRootHandle);
    localSogDirHandle = sogDir;
    localDisplayName = label;
    localDirLabel.textContent = label;
    localDirLabel.title = label;

    const tilesJson = taskDir ? await readJsonFromHandle(taskDir, ['tiles.json']) : null;
    const tileMap = new Map();
    const orderedNames = [];

    if (tilesJson && Array.isArray(tilesJson.tiles)) {
      for (const t of tilesJson.tiles) {
        if (t.empty) continue;
        tileMap.set(t.name, t);
        orderedNames.push(t.name);
      }
    }

    if (sogDir) {
      try {
        for await (const [name, handle] of sogDir.entries()) {
          if (handle.kind === 'directory' && !tileMap.has(name)) {
            tileMap.set(name, { name });
            orderedNames.push(name);
          }
        }
      } catch {}
    }

    if (!tilesJson) {
      orderedNames.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    }

    const plySet = new Set();
    let foundSkyHandle = null;
    if (plyDir) {
      try {
        for await (const [name, handle] of plyDir.entries()) {
          if (handle.kind === 'file' && name.toLowerCase() === 'sky.ply') {
            foundSkyHandle = handle;
            continue;
          }
          plySet.add(name.replace(/\.ply$/i, ''));
        }
      } catch {}
    }
    if (!foundSkyHandle && sogDir) {
      try { foundSkyHandle = await sogDir.getFileHandle('sky.ply'); } catch {}
    }
    if (!foundSkyHandle && localRootHandle) {
      try { foundSkyHandle = await localRootHandle.getFileHandle('sky.ply'); } catch {}
    }
    if (foundSkyHandle) {
      skyState.fileHandle = foundSkyHandle;
    }

    const tiles = [];
    for (const name of orderedNames) {
      const info = await checkLocalTileStatus(name, sogDir, tileMap.get(name));
      info.hasPly = plySet.has(name);
      tiles.push(info);
    }

    const snap = {
      dir: 'local://' + label,
      dirExists: Boolean(sogDir),
      tilesJsonPath: tilesJson ? 'task/tiles.json' : null,
      skyUrl: foundSkyHandle ? '/__local_tiles__/__sky__/sky.ply' : null,
      updatedAt: new Date().toISOString(),
      summary: {
        total: tiles.length,
        ready: tiles.filter((t) => t.status === 'ready').length,
        exporting: tiles.filter((t) => t.status === 'exporting').length,
        pending: tiles.filter((t) => t.status === 'pending').length,
        totalBytes: tiles.reduce((acc, t) => acc + t.totalBytes, 0),
        totalSplatsLod0: tiles.reduce((acc, t) => acc + t.splatCountLod0, 0),
        plyCount: plySet.size,
      },
      tiles,
    };
    liveDot.classList.remove('offline');
    applySnapshot(snap);

    if (!atState.source) {
      const detected = await detectLocalAtSources(localRootHandle);
      if (detected) {
        atState.source = detected;
        atControlsRow.style.display = 'block';
        btnAtLoadManual.style.display = atState.loaded ? 'none' : 'inline-block';
      }
    }
    if (
      snap.summary.ready === 0 &&
      snap.summary.exporting === 0 &&
      atState.source &&
      !atState.loaded &&
      !atState.loading &&
      atState.promptedForDir !== snap.dir
    ) {
      atState.promptedForDir = snap.dir;
      atSourceLabel.textContent = atState.source.label;
      atPromptModal.classList.add('show');
    }
  } catch (err) {
    console.error('Local directory scan error:', err);
  } finally {
    isLocalScanning = false;
  }
}

async function pickLocalFolder() {
  if (typeof window.showDirectoryPicker !== 'function') {
    showToast(t('toastNoFsApi'), 5000);
    return;
  }
  try {
    const handle = await window.showDirectoryPicker({ mode: 'read' });
    await ensureServiceWorker();

    if (eventSource) {
      eventSource.close();
      eventSource = null;
    }
    if (localScanTimer) {
      clearInterval(localScanTimer);
      localScanTimer = null;
    }

    clearAtScene();
    clearSky();
    atState.promptedForDir = null;
    localRootHandle = handle;
    document.body.classList.add('local-fs-active');
    welcomeModal.classList.remove('show');
    showToast(t('toastOpenedLocal', { name: handle.name }));

    await scanLocalDirectory();
    localScanTimer = setInterval(scanLocalDirectory, 2500);
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    console.error(err);
    showToast(t('toastOpenFail', { err: err?.message || err }), 4500);
  }
}

document.getElementById('btn-pick-folder').addEventListener('click', pickLocalFolder);
document.getElementById('btn-welcome-pick').addEventListener('click', pickLocalFolder);

function connectSSE() {
  eventSource = new EventSource('/api/events');
  eventSource.onopen = () => {
    liveDot.classList.remove('offline');
  };
  eventSource.onmessage = (ev) => {
    try {
      const snap = JSON.parse(ev.data);
      applySnapshot(snap);
    } catch (err) {
      console.error('Failed to parse SSE data', err);
    }
  };
  eventSource.onerror = () => {
    liveDot.classList.add('offline');
  };
}

(async function initDataSource() {
  try {
    const res = await fetch('/api/status', { cache: 'no-store' });
    const ct = res.headers.get('content-type') || '';
    if (res.ok && ct.includes('application/json')) {
      const snap = await res.json();
      applySnapshot(snap);
      connectSSE();
      return;
    }
  } catch {

  }
  document.body.classList.add('static-mode');
  liveDot.classList.add('offline');
  if (typeof window.showDirectoryPicker !== 'function') {
    document.getElementById('welcome-note').textContent = t('welcomeUnsupported');
  }
  welcomeModal.classList.add('show');

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
  }
})();

document.getElementById('btn-set-dir').addEventListener('click', async () => {
  const dir = dirInput.value.trim();
  if (!dir) return;
  const res = await fetch('/api/dir', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dir }),
  });
  if (res.ok) {
    const snap = await res.json();
    applySnapshot(snap);
    showToast(snap.dirExists ? t('toastSwitchedDir') : t('toastDirMissing'));
  }
});

document.getElementById('coord-select').addEventListener('change', (e) => {
  applyCoordMode(e.target.value);
  fitToLoadedBounds();
});

document.getElementById('btn-fit').addEventListener('click', () => fitToLoadedBounds());

const btnBounds = document.getElementById('btn-bounds');
btnBounds.addEventListener('click', () => {
  showBounds3D = !showBounds3D;
  btnBounds.classList.toggle('active', showBounds3D);
});

document.getElementById('btn-toggle-sidebar').addEventListener('click', () => {
  document.body.classList.toggle('sidebar-collapsed');
});

(() => {
  const resizer = document.getElementById('sidebar-resizer');
  const STORAGE_KEY = 'mipmap_sog_sidebar_w';
  const DEFAULT_W = 340;
  const MIN_W = 260;

  function setSidebarWidth(w) {
    const maxW = Math.max(MIN_W, Math.min(760, window.innerWidth - 260));
    const clamped = Math.round(Math.max(MIN_W, Math.min(maxW, w)));
    document.documentElement.style.setProperty('--sidebar-w', clamped + 'px');
    drawMinimap();
    return clamped;
  }

  const saved = parseInt(localStorage.getItem(STORAGE_KEY) || '', 10);
  if (Number.isFinite(saved) && saved >= MIN_W) {
    setSidebarWidth(saved);
  }

  let dragging = false;
  resizer.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    dragging = true;
    document.body.classList.add('resizing-sidebar');
    resizer.setPointerCapture(e.pointerId);
  });
  resizer.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const newW = window.innerWidth - e.clientX - 12;
    const clamped = setSidebarWidth(newW);
    localStorage.setItem(STORAGE_KEY, String(clamped));
  });
  resizer.addEventListener('pointerup', (e) => {
    if (!dragging) return;
    dragging = false;
    document.body.classList.remove('resizing-sidebar');
    try { resizer.releasePointerCapture(e.pointerId); } catch {}
  });
  resizer.addEventListener('dblclick', () => {
    const w = setSidebarWidth(DEFAULT_W);
    localStorage.setItem(STORAGE_KEY, String(w));
  });
  window.addEventListener('resize', () => {
    const cur = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--sidebar-w'), 10) || DEFAULT_W;
    setSidebarWidth(cur);
  });
})();

document.getElementById('btn-load-all').addEventListener('click', () => {
  if (!currentSnapshot) return;
  for (const t of currentSnapshot.tiles) {
    if (t.status === 'ready' && !loadedTiles.has(t.name)) {
      loadTile(t);
    }
  }
});

const chkHidpi = document.getElementById('chk-hidpi');
chkHidpi.addEventListener('change', () => {
  app.graphicsDevice.maxPixelRatio = chkHidpi.checked ? Math.min(2, window.devicePixelRatio || 1) : 1;
  app.resizeCanvas();
  if (atState.setPointSizeScale) atState.setPointSizeScale(atState.pointSizeScale);
});

const rngBudget = document.getElementById('rng-budget');
const valBudget = document.getElementById('val-budget');
function applySplatBudget() {
  const unlimited = forceLod0 || splatBudgetMillions >= 21;
  if (app.scene.gsplat) {
    app.scene.gsplat.splatBudget = unlimited ? 0 : splatBudgetMillions * 1000000;
  }
  valBudget.textContent = unlimited ? t('budgetUnlimited') : `${splatBudgetMillions}M`;
}
rngBudget.addEventListener('input', () => {
  splatBudgetMillions = parseInt(rngBudget.value, 10);
  applySplatBudget();
});

const chkForceLod0 = document.getElementById('chk-force-lod0');
chkForceLod0.addEventListener('change', () => {
  forceLod0 = chkForceLod0.checked;
  for (const entry of loadedTiles.values()) {
    if (entry.entity?.gsplat) {
      entry.entity.gsplat.lodRangeMax = forceLod0 ? 0 : 99;
    }
  }
  applySplatBudget();
});

const rngLodDist = document.getElementById('rng-lod-dist');
const valLodDist = document.getElementById('val-lod-dist');
rngLodDist.addEventListener('input', () => {
  lodBaseDistance = parseFloat(rngLodDist.value);
  valLodDist.textContent = String(lodBaseDistance);
  for (const entry of loadedTiles.values()) {
    if (entry.entity?.gsplat) {
      entry.entity.gsplat.lodBaseDistance = lodBaseDistance;
    }
  }
});

const rngLodMult = document.getElementById('rng-lod-mult');
const valLodMult = document.getElementById('val-lod-mult');
rngLodMult.addEventListener('input', () => {
  lodMultiplier = parseFloat(rngLodMult.value);
  valLodMult.textContent = lodMultiplier.toFixed(1);
  for (const entry of loadedTiles.values()) {
    if (entry.entity?.gsplat) {
      entry.entity.gsplat.lodMultiplier = lodMultiplier;
    }
  }
});

const rngMoveSpeed = document.getElementById('rng-move-speed');
const valMoveSpeed = document.getElementById('val-move-speed');
rngMoveSpeed.addEventListener('input', () => {
  camState.moveSpeedScale = parseFloat(rngMoveSpeed.value);
  valMoveSpeed.textContent = camState.moveSpeedScale.toFixed(1) + 'x';
});

for (const tab of document.querySelectorAll('.filter-tab')) {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.filter-tab').forEach((el) => el.classList.remove('active'));
    tab.classList.add('active');
    activeFilter = tab.dataset.filter;
    renderTileList();
  });
}

onLangChange(() => {
  updateHudCounts();
  renderTileList();
  drawMinimap();
  applySplatBudget();
  if (!localDisplayName) {
    localDirLabel.textContent = t('noLocalDir');
  }
  if (typeof window.showDirectoryPicker !== 'function') {
    document.getElementById('welcome-note').textContent = t('welcomeUnsupported');
  }
});

(() => {
  const topbar = document.getElementById('topbar');
  const syncTopbarHeight = () => {
    if (!topbar) return;
    document.documentElement.style.setProperty('--topbar-h', Math.ceil(topbar.offsetHeight) + 'px');
  };
  syncTopbarHeight();
  if (typeof ResizeObserver !== 'undefined' && topbar) {
    new ResizeObserver(syncTopbarHeight).observe(topbar);
  }
  window.addEventListener('resize', syncTopbarHeight);
  if (window.innerWidth <= 860) {
    document.body.classList.add('sidebar-collapsed');
  }
})();
