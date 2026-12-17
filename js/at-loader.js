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

async function getFileSafe(dir, name) {
  if (!dir) return null;
  try {
    return await dir.getFileHandle(name);
  } catch {
    return null;
  }
}

export async function detectLocalAtSources(rootHandle) {
  if (!rootHandle) return null;

  const cacheDir = await getSubDirSafe(rootHandle, ['cache']);
  const atInfoFh = await getFileSafe(cacheDir, 'at_info_v1.json');
  const atPointFh = await getFileSafe(cacheDir, 'at_point_v1.json');
  if (atInfoFh || atPointFh) {
    const names = [];
    if (atInfoFh) names.push('cache/at_info_v1.json');
    if (atPointFh) names.push('cache/at_point_v1.json');
    return {
      type: 'cache',
      atInfoFh,
      atPointFh,
      label: names.join(' + '),
    };
  }

  let atDir = await getSubDirSafe(rootHandle, ['AT']);
  if (!atDir) atDir = await getSubDirSafe(rootHandle, ['result', 'AT']);
  if (atDir) {
    const xmlFh = (await getFileSafe(atDir, 'mvs.xml')) || (await getFileSafe(atDir, 'mvs_undistort.xml'));
    if (xmlFh) {
      return {
        type: 'xml',
        xmlFh,
        label: `AT/${xmlFh.name}`,
      };
    }
  }

  return null;
}

function cameraFromProjectionMatrix(m) {
  if (!Array.isArray(m) || m.length < 12) return null;
  const r00 = m[0], r01 = m[1], r02 = m[2], tx = m[3];
  const r10 = m[4], r11 = m[5], r12 = m[6], ty = m[7];
  const r20 = m[8], r21 = m[9], r22 = m[10], tz = m[11];

  const cx = -(r00 * tx + r10 * ty + r20 * tz);
  const cy = -(r01 * tx + r11 * ty + r21 * tz);
  const cz = -(r02 * tx + r12 * ty + r22 * tz);
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(cz)) return null;

  return {
    cx, cy, cz,
    rx: r00, ry: r01, rz: r02,
    ux: -r10, uy: -r11, uz: -r12,
    fx: r20, fy: r21, fz: r22,
  };
}

function computeBound(positions, cameras) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let found = false;

  if (positions && positions.length >= 3) {
    const step = Math.max(1, Math.floor(positions.length / 3 / 50000)) * 3;
    for (let i = 0; i < positions.length; i += step) {
      const x = positions[i], y = positions[i + 1], z = positions[i + 2];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      if (x < min[0]) min[0] = x;
      if (y < min[1]) min[1] = y;
      if (z < min[2]) min[2] = z;
      if (x > max[0]) max[0] = x;
      if (y > max[1]) max[1] = y;
      if (z > max[2]) max[2] = z;
      found = true;
    }
  }
  if (!found && cameras && cameras.length > 0) {
    for (const c of cameras) {
      if (c.cx < min[0]) min[0] = c.cx;
      if (c.cy < min[1]) min[1] = c.cy;
      if (c.cz < min[2]) min[2] = c.cz;
      if (c.cx > max[0]) max[0] = c.cx;
      if (c.cy > max[1]) max[1] = c.cy;
      if (c.cz > max[2]) max[2] = c.cz;
      found = true;
    }
  }
  return found ? { min, max } : null;
}

const yieldToUI = () => new Promise((resolve) => setTimeout(resolve, 0));

async function parseCacheAtData(source, onProgress) {
  const cameras = [];
  if (source.atInfoFh) {
    if (onProgress) onProgress(10);
    await yieldToUI();
    const file = await source.atInfoFh.getFile();
    const info = JSON.parse(await file.text());
    if (Array.isArray(info.image)) {
      for (const img of info.image) {
        const cam = cameraFromProjectionMatrix(img.projection_matrix);
        if (cam) cameras.push(cam);
      }
    }
  }

  let positions = new Float32Array(0);
  let colors = new Uint8Array(0);
  if (source.atPointFh) {
    if (onProgress) onProgress(30);
    await yieldToUI();
    const file = await source.atPointFh.getFile();
    const text = await file.text();
    if (onProgress) onProgress(65);
    await yieldToUI();
    const lines = text.split('\n');
    const maxPts = 400000;
    const stride = lines.length > maxPts ? Math.ceil(lines.length / maxPts) : 1;
    const est = Math.ceil(lines.length / stride);
    const posBuf = new Float32Array(est * 3);
    const colBuf = new Uint8Array(est * 4);
    let count = 0;

    for (let i = 0; i < lines.length; i += stride) {
      const line = lines[i].trim();
      if (!line) continue;
      try {
        const obj = JSON.parse(line);
        const p = obj.point;
        if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) continue;
        const pOff = count * 3;
        posBuf[pOff] = p.x;
        posBuf[pOff + 1] = p.y;
        posBuf[pOff + 2] = p.z;
        const rgb = obj.rgb ?? 0xcccccc;
        const cOff = count * 4;
        colBuf[cOff] = (rgb >> 16) & 255;
        colBuf[cOff + 1] = (rgb >> 8) & 255;
        colBuf[cOff + 2] = rgb & 255;
        colBuf[cOff + 3] = 255;
        count++;
      } catch {}
    }
    positions = posBuf.subarray(0, count * 3);
    colors = colBuf.subarray(0, count * 4);
  }

  if (onProgress) onProgress(100);
  return {
    cameras,
    positions,
    colors,
    pointCount: positions.length / 3,
    cameraCount: cameras.length,
    bound: computeBound(positions, cameras),
  };
}

function extractTagNumber(block, tag, fromIdx = 0) {
  const open = `<${tag}>`;
  const close = `</${tag}>`;
  const s = block.indexOf(open, fromIdx);
  if (s < 0) return NaN;
  const e = block.indexOf(close, s + open.length);
  if (e < 0) return NaN;
  return parseFloat(block.slice(s + open.length, e));
}

async function parseMvsXmlData(source, onProgress) {
  const file = await source.xmlFh.getFile();
  const totalSize = file.size || 1;
  const chunkSize = 2 * 1024 * 1024;
  const maxPoints = 300000;

  const cameras = [];
  const posArr = [];
  const colArr = [];
  let offset = 0;
  let carry = '';
  let inTiePoints = false;

  while (offset < totalSize) {
    const endOffset = Math.min(totalSize, offset + chunkSize);
    const chunkText = await file.slice(offset, endOffset).text();
    offset = endOffset;
    const text = carry + chunkText;
    const isLast = offset >= totalSize;
    let cursor = 0;

    if (!inTiePoints) {
      const tpSection = text.indexOf('<TiePoints', cursor);
      const poseLimit = tpSection >= 0 ? tpSection : text.length;

      while (cursor < poseLimit) {
        const pIdx = text.indexOf('<Pose>', cursor);
        if (pIdx < 0 || pIdx >= poseLimit) break;
        const pEnd = text.indexOf('</Pose>', pIdx);
        if (pEnd < 0 || pEnd >= poseLimit) {
          cursor = pIdx;
          break;
        }
        const blk = text.slice(pIdx, pEnd);
        const cStart = blk.indexOf('<Center>');
        const cx = extractTagNumber(blk, 'x', cStart >= 0 ? cStart : 0);
        const cy = extractTagNumber(blk, 'y', cStart >= 0 ? cStart : 0);
        const cz = extractTagNumber(blk, 'z', cStart >= 0 ? cStart : 0);
        const r00 = extractTagNumber(blk, 'M_00');
        const r01 = extractTagNumber(blk, 'M_01');
        const r02 = extractTagNumber(blk, 'M_02');
        const r10 = extractTagNumber(blk, 'M_10');
        const r11 = extractTagNumber(blk, 'M_11');
        const r12 = extractTagNumber(blk, 'M_12');
        const r20 = extractTagNumber(blk, 'M_20');
        const r21 = extractTagNumber(blk, 'M_21');
        const r22 = extractTagNumber(blk, 'M_22');
        if (Number.isFinite(cx) && Number.isFinite(r00)) {
          cameras.push({
            cx, cy, cz,
            rx: r00, ry: r01, rz: r02,
            ux: -r10, uy: -r11, uz: -r12,
            fx: r20, fy: r21, fz: r22,
          });
        }
        cursor = pEnd + 7;
      }

      if (tpSection >= 0) {
        inTiePoints = true;
        cursor = tpSection;
      }
    }

    if (inTiePoints) {
      while (posArr.length / 3 < maxPoints) {
        const tIdx = text.indexOf('<TiePoint', cursor);
        if (tIdx < 0) {
          cursor = Math.max(cursor, text.length - 32);
          break;
        }
        const posStart = text.indexOf('<Position>', tIdx);
        if (posStart < 0) {
          cursor = tIdx;
          break;
        }
        const posEnd = text.indexOf('</Position>', posStart);
        if (posEnd < 0) {
          cursor = tIdx;
          break;
        }
        const measOrEnd = text.indexOf('<Measurement', posEnd);
        const colEndCheck = text.indexOf('</Color>', posEnd);
        if (!isLast && colEndCheck < 0 && measOrEnd < 0 && text.length - posEnd < 512) {
          cursor = tIdx;
          break;
        }

        const pBlk = text.slice(posStart, posEnd);
        const x = extractTagNumber(pBlk, 'x');
        const y = extractTagNumber(pBlk, 'y');
        const z = extractTagNumber(pBlk, 'z');
        let nextCursor = posEnd + 11;

        if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
          posArr.push(x, y, z);
          const colStart = text.indexOf('<Color>', posEnd);
          if (colStart >= 0 && colStart < posEnd + 200) {
            const colEnd = text.indexOf('</Color>', colStart);
            if (colEnd > colStart) {
              const cBlk = text.slice(colStart, colEnd);
              const r = Math.max(0, Math.min(255, Math.round((extractTagNumber(cBlk, 'Red') || 0.7) * 255)));
              const g = Math.max(0, Math.min(255, Math.round((extractTagNumber(cBlk, 'Green') || 0.7) * 255)));
              const b = Math.max(0, Math.min(255, Math.round((extractTagNumber(cBlk, 'Blue') || 0.7) * 255)));
              colArr.push(r, g, b, 255);
              nextCursor = colEnd + 8;
            } else {
              colArr.push(190, 205, 230, 255);
            }
          } else {
            colArr.push(190, 205, 230, 255);
          }
        }
        cursor = nextCursor;
      }

      if (posArr.length / 3 >= maxPoints) {
        break;
      }
    }

    carry = text.slice(cursor);
    if (carry.length > 4096) {
      carry = carry.slice(-4096);
    }

    if (onProgress) {
      onProgress(Math.min(99, Math.floor((offset / totalSize) * 100)));
    }
    await yieldToUI();
  }

  if (onProgress) onProgress(100);
  const positions = new Float32Array(posArr);
  const colors = new Uint8Array(colArr);
  return {
    cameras,
    positions,
    colors,
    pointCount: positions.length / 3,
    cameraCount: cameras.length,
    bound: computeBound(positions, cameras),
  };
}

export async function loadLocalAtData(source, onProgress) {
  if (!source) return null;
  if (source.type === 'cache') return parseCacheAtData(source, onProgress);
  if (source.type === 'xml') return parseMvsXmlData(source, onProgress);
  return null;
}

function buildBoundingBox(pc, bound) {
  if (!bound) return new pc.BoundingBox(new pc.Vec3(0, 0, 0), new pc.Vec3(1e5, 1e5, 1e5));
  const cx = (bound.min[0] + bound.max[0]) * 0.5;
  const cy = (bound.min[1] + bound.max[1]) * 0.5;
  const cz = (bound.min[2] + bound.max[2]) * 0.5;
  const hx = Math.max(1, (bound.max[0] - bound.min[0]) * 0.5);
  const hy = Math.max(1, (bound.max[1] - bound.min[1]) * 0.5);
  const hz = Math.max(1, (bound.max[2] - bound.min[2]) * 0.5);
  return new pc.BoundingBox(new pc.Vec3(cx, cy, cz), new pc.Vec3(hx, hy, hz));
}

export function createPointCloudEntity(pc, app, positions, colors, bound, pointSizeScale = 1.0) {
  const count = positions.length / 3;
  if (!count) return null;

  const device = app.graphicsDevice;
  const format = new pc.VertexFormat(device, [
    { semantic: pc.SEMANTIC_POSITION, components: 3, type: pc.TYPE_FLOAT32 },
    { semantic: pc.SEMANTIC_COLOR, components: 4, type: pc.TYPE_UINT8, normalize: true },
  ]);

  const vb = new pc.VertexBuffer(device, format, count);
  const raw = vb.lock();
  const f32 = new Float32Array(raw);
  const u8 = new Uint8Array(raw);

  for (let i = 0; i < count; i++) {
    const fOff = i * 4;
    const pOff = i * 3;
    f32[fOff] = positions[pOff];
    f32[fOff + 1] = positions[pOff + 1];
    f32[fOff + 2] = positions[pOff + 2];
    const bOff = i * 16 + 12;
    const cOff = i * 4;
    u8[bOff] = colors[cOff];
    u8[bOff + 1] = colors[cOff + 1];
    u8[bOff + 2] = colors[cOff + 2];
    u8[bOff + 3] = 255;
  }
  vb.unlock();

  const mesh = new pc.Mesh(device);
  mesh.vertexBuffer = vb;
  mesh.primitive[0].type = pc.PRIMITIVE_POINTS;
  mesh.primitive[0].base = 0;
  mesh.primitive[0].count = count;
  mesh.primitive[0].indexed = false;
  mesh.aabb = buildBoundingBox(pc, bound);

  let baseDistFactor = 160;
  if (bound) {
    const diag = Math.hypot(
      bound.max[0] - bound.min[0],
      bound.max[1] - bound.min[1],
      bound.max[2] - bound.min[2]
    );
    baseDistFactor = Math.max(40, Math.min(480, diag * 0.45));
  }

  const mat = new pc.ShaderMaterial({
    uniqueName: 'atPointCloudAdaptive',
    attributes: {
      aPosition: pc.SEMANTIC_POSITION,
      aColor: pc.SEMANTIC_COLOR,
    },
    vertexGLSL: `
      attribute vec3 aPosition;
      attribute vec4 aColor;
      uniform mat4 matrix_model;
      uniform mat4 matrix_view;
      uniform mat4 matrix_projection;
      uniform float uPointScale;
      uniform float uMinSize;
      uniform float uMaxSize;
      varying vec3 vColor;
      void main(void) {
        vec4 viewPos = matrix_view * matrix_model * vec4(aPosition, 1.0);
        gl_Position = matrix_projection * viewPos;
        float dist = max(0.25, -viewPos.z);
        gl_PointSize = clamp(uPointScale / dist, uMinSize, uMaxSize);
        vColor = aColor.rgb;
      }
    `,
    fragmentGLSL: `
      varying vec3 vColor;
      void main(void) {
        vec2 d = gl_PointCoord - vec2(0.5);
        if (dot(d, d) > 0.25) discard;
        gl_FragColor = vec4(vColor, 1.0);
      }
    `,
  });
  mat.cull = pc.CULLFACE_NONE;

  const setPointSizeScale = (scale) => {
    const dpr = device.maxPixelRatio || 1;
    const s = Math.max(0.1, scale);
    mat.setParameter('uPointScale', baseDistFactor * s * dpr);
    mat.setParameter('uMinSize', Math.max(1.5, 2.0 * Math.sqrt(s) * dpr));
    mat.setParameter('uMaxSize', Math.min(48, 22.0 * s * dpr));
  };
  setPointSizeScale(pointSizeScale);
  mat.update();

  const mi = new pc.MeshInstance(mesh, mat);
  mi.cull = false;
  const entity = new pc.Entity('atPointCloud');
  entity.addComponent('render', {
    meshInstances: [mi],
    castShadows: false,
    receiveShadows: false,
  });
  return { entity, setPointSizeScale };
}

export function createCamerasEntity(pc, app, cameras, bound, sizeMultiplier = 1.0) {
  if (!cameras || !cameras.length) return null;

  let baseScale = 1.0;
  if (bound) {
    const dx = bound.max[0] - bound.min[0];
    const dy = bound.max[1] - bound.min[1];
    const dz = bound.max[2] - bound.min[2];
    const diag = Math.hypot(dx, dy, dz);
    baseScale = Math.max(0.15, Math.min(3.5, diag * 0.0045));
  }

  const maxCams = 6000;
  const stride = cameras.length > maxCams ? Math.ceil(cameras.length / maxCams) : 1;
  const used = Math.ceil(cameras.length / stride);
  const vertCount = used * 16;

  const device = app.graphicsDevice;
  const format = new pc.VertexFormat(device, [
    { semantic: pc.SEMANTIC_POSITION, components: 3, type: pc.TYPE_FLOAT32 },
  ]);
  const vb = new pc.VertexBuffer(device, format, vertCount, { usage: pc.BUFFER_DYNAMIC });

  const fillVertices = (mult) => {
    const scale = baseScale * Math.max(0.05, mult);
    const f32 = new Float32Array(vb.lock());
    const hw = scale * 0.55;
    const hh = scale * 0.38;
    const fd = scale * 0.9;
    let offset = 0;

    const pushSeg = (ax, ay, az, bx, by, bz) => {
      f32[offset++] = ax; f32[offset++] = ay; f32[offset++] = az;
      f32[offset++] = bx; f32[offset++] = by; f32[offset++] = bz;
    };

    for (let i = 0; i < cameras.length; i += stride) {
      const c = cameras[i];
      const bx = c.cx + c.fx * fd;
      const by = c.cy + c.fy * fd;
      const bz = c.cz + c.fz * fd;

      const p1x = bx - c.rx * hw + c.ux * hh;
      const p1y = by - c.ry * hw + c.uy * hh;
      const p1z = bz - c.rz * hw + c.uz * hh;

      const p2x = bx + c.rx * hw + c.ux * hh;
      const p2y = by + c.ry * hw + c.uy * hh;
      const p2z = bz + c.rz * hw + c.uz * hh;

      const p3x = bx + c.rx * hw - c.ux * hh;
      const p3y = by + c.ry * hw - c.uy * hh;
      const p3z = bz + c.rz * hw - c.uz * hh;

      const p4x = bx - c.rx * hw - c.ux * hh;
      const p4y = by - c.ry * hw - c.uy * hh;
      const p4z = bz - c.rz * hw - c.uz * hh;

      pushSeg(c.cx, c.cy, c.cz, p1x, p1y, p1z);
      pushSeg(c.cx, c.cy, c.cz, p2x, p2y, p2z);
      pushSeg(c.cx, c.cy, c.cz, p3x, p3y, p3z);
      pushSeg(c.cx, c.cy, c.cz, p4x, p4y, p4z);
      pushSeg(p1x, p1y, p1z, p2x, p2y, p2z);
      pushSeg(p2x, p2y, p2z, p3x, p3y, p3z);
      pushSeg(p3x, p3y, p3z, p4x, p4y, p4z);
      pushSeg(p4x, p4y, p4z, p1x, p1y, p1z);
    }
    vb.unlock();
    return offset / 3;
  };

  const count = fillVertices(sizeMultiplier);

  const mesh = new pc.Mesh(device);
  mesh.vertexBuffer = vb;
  mesh.primitive[0].type = pc.PRIMITIVE_LINES;
  mesh.primitive[0].base = 0;
  mesh.primitive[0].count = count;
  mesh.primitive[0].indexed = false;
  mesh.aabb = buildBoundingBox(pc, bound);

  const mat = new pc.StandardMaterial();
  mat.useLighting = false;
  mat.diffuse = new pc.Color(0, 0, 0);
  mat.emissive = new pc.Color(0.38, 0.58, 1.0);
  mat.update();

  const mi = new pc.MeshInstance(mesh, mat);
  mi.cull = false;
  const entity = new pc.Entity('atCameras');
  entity.addComponent('render', {
    meshInstances: [mi],
    castShadows: false,
    receiveShadows: false,
  });
  return { entity, setCameraSizeScale: fillVertices };
}
