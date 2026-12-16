import JSZip from 'jszip';
import { base64ToUint8Array, GodotDirHandle, writeFilesToGodotDir } from './godotFs';

export type MapColorPreset =
  | 'none'
  | 'floor1_oil_rust'
  | 'floor2_crimson_flesh'
  | 'floor3_cold_metal';

export type LogicPinType = 'Spawn' | 'Transition' | 'OneWayGate' | 'LootPoint';

export interface LogicPin {
  id: string;
  type: LogicPinType;
  x: number;
  y: number;
}

export interface PropBox {
  id: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Point2 {
  x: number;
  y: number;
}

export interface RigPropItem {
  id: string;
  name: string;
  imageDataUrl: string;
  width: number;
  height: number;
  originX: number;
  originY: number;
  shadowEnabled: boolean;
  shadowScaleX: number;
  shadowScaleY: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
  shadowAlpha: number;
  collisionPoints: Point2[];
  collisionNavObstacle: boolean;
  occluderEnabled: boolean;
  occluderPoints: Point2[];
  normalEnabled: boolean;
  normalStrength: number;
  normalBlur: number;
}

export interface MapExportEntry {
  relativePath: string;
  data: Uint8Array<ArrayBuffer> | string;
}

export const MAP_COLOR_PRESET_LABELS: Record<MapColorPreset, string> = {
  none: 'Giữ nguyên',
  floor1_oil_rust: 'Tầng 1 — Đèn Dầu & Sắt Rỉ',
  floor2_crimson_flesh: 'Tầng 2 — Đỏ Thẫm Xác Thịt',
  floor3_cold_metal: 'Tầng 3 — Kim Loại Lạnh',
};

export const LOGIC_PIN_META: Record<
  LogicPinType,
  { label: string; color: string; defaultPrefix: string }
> = {
  Spawn: { label: 'Spawn (Điểm xuất phát)', color: '#22c55e', defaultPrefix: 'player_spawn' },
  Transition: { label: 'Transition (Chuyển cảnh)', color: '#a855f7', defaultPrefix: 'to_room2' },
  OneWayGate: { label: 'OneWayGate (Cửa 1 chiều)', color: '#f97316', defaultPrefix: 'gate_1' },
  LootPoint: { label: 'LootPoint (Điểm đồ)', color: '#facc15', defaultPrefix: 'loot_1' },
};

export function sanitizeSlug(raw: string, fallback = 'prop_item'): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || fallback;
}

export function toPascalCase(slug: string): string {
  const parts = sanitizeSlug(slug)
    .split('_')
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1));
  const res = parts.join('');
  return /^[0-9]/.test(res) ? `Prop${res}` : res || 'PropItem';
}

export function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function fmtNum(v: number): string {
  const r = round1(v);
  return Object.is(r, -0) ? '0' : String(r);
}

function fmtNum2(v: number): string {
  const r = round2(v);
  return Object.is(r, -0) ? '0' : String(r);
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

export function createDefaultRigProp(
  name: string,
  imageDataUrl: string,
  width: number,
  height: number,
): RigPropItem {
  const id = `prop-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const slug = sanitizeSlug(name, 'prop');
  return {
    id,
    name: slug,
    imageDataUrl,
    width,
    height,
    originX: Math.round(width / 2),
    originY: Math.max(0, height - 4),
    shadowEnabled: true,
    shadowScaleX: round1(Math.max(0.4, (width / 128) * 0.95)),
    shadowScaleY: round1(Math.max(0.35, Math.min(2.0, (width / 128) * 0.55))),
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    shadowAlpha: 0.45,
    collisionPoints: [],
    collisionNavObstacle: true,
    occluderEnabled: true,
    occluderPoints: [],
    normalEnabled: true,
    normalStrength: 2.0,
    normalBlur: 1,
  };
}

// ---------- 1. Grimdark Color Grading ----------

export function applyMapColorGrading(canvas: HTMLCanvasElement, preset: MapColorPreset): void {
  if (preset === 'none') return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;

  // Preset parameters
  let satMul = 1;
  let contrast = 1;
  let bright = 0;
  let tintR = 0;
  let tintG = 0;
  let tintB = 0;
  let tintStrength = 0;
  let shadowR = 0;
  let shadowG = 0;
  let shadowB = 0;
  let shadowStrength = 0;

  if (preset === 'floor1_oil_rust') {
    satMul = 0.8;
    contrast = 1.08;
    bright = -8;
    tintR = 74;
    tintG = 55;
    tintB = 40;
    tintStrength = 0.22;
    shadowR = 11;
    shadowG = 11;
    shadowB = 13;
    shadowStrength = 0.18;
  } else if (preset === 'floor2_crimson_flesh') {
    satMul = 0.86;
    contrast = 1.1;
    bright = -6;
    tintR = 112;
    tintG = 28;
    tintB = 28;
    tintStrength = 0.2;
    shadowR = 45;
    shadowG = 10;
    shadowB = 12;
    shadowStrength = 0.22;
  } else if (preset === 'floor3_cold_metal') {
    satMul = 0.68;
    contrast = 1.12;
    bright = -5;
    tintR = 42;
    tintG = 58;
    tintB = 78;
    tintStrength = 0.24;
    shadowR = 15;
    shadowG = 23;
    shadowB = 34;
    shadowStrength = 0.2;
  }

  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    let r = d[i];
    let g = d[i + 1];
    let b = d[i + 2];

    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    r = lum + (r - lum) * satMul;
    g = lum + (g - lum) * satMul;
    b = lum + (b - lum) * satMul;

    r = (r - 128) * contrast + 128 + bright;
    g = (g - 128) * contrast + 128 + bright;
    b = (b - 128) * contrast + 128 + bright;

    // Warm/cool/crimson midtone blend
    r = r * (1 - tintStrength) + tintR * tintStrength;
    g = g * (1 - tintStrength) + tintG * tintStrength;
    b = b * (1 - tintStrength) + tintB * tintStrength;

    // Shadow lift/crush
    const shadowMask = Math.max(0, 1 - lum / 160) * shadowStrength;
    r = r * (1 - shadowMask) + shadowR * shadowMask;
    g = g * (1 - shadowMask) + shadowG * shadowMask;
    b = b * (1 - shadowMask) + shadowB * shadowMask;

    d[i] = clampByte(r);
    d[i + 1] = clampByte(g);
    d[i + 2] = clampByte(b);
  }
  ctx.putImageData(imgData, 0, 0);
}

// ---------- 2. Connected-Components Bounding Box Auto-Slicer ----------

export function detectConnectedPropBoxes(
  imageData: ImageData,
  minNoisePx = 12,
  mergeDistPx = 10,
): PropBox[] {
  const w = imageData.width;
  const h = imageData.height;
  const d = imageData.data;
  const total = w * h;
  if (total === 0) return [];

  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  const rawBoxes: { x1: number; y1: number; x2: number; y2: number }[] = [];

  for (let start = 0; start < total; start += 1) {
    if (visited[start] || d[start * 4 + 3] <= 20) continue;
    visited[start] = 1;
    let head = 0;
    let tail = 0;
    queue[tail] = start;
    tail += 1;

    let minX = start % w;
    let maxX = minX;
    let minY = (start / w) | 0;
    let maxY = minY;
    let count = 0;

    while (head < tail) {
      const idx = queue[head];
      head += 1;
      count += 1;
      const px = idx % w;
      const py = (idx / w) | 0;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;

      const xStart = px > 0 ? px - 1 : 0;
      const xEnd = px + 1 < w ? px + 1 : w - 1;
      const yStart = py > 0 ? py - 1 : 0;
      const yEnd = py + 1 < h ? py + 1 : h - 1;

      for (let ny = yStart; ny <= yEnd; ny += 1) {
        const row = ny * w;
        for (let nx = xStart; nx <= xEnd; nx += 1) {
          const nIdx = row + nx;
          if (!visited[nIdx] && d[nIdx * 4 + 3] > 20) {
            visited[nIdx] = 1;
            queue[tail] = nIdx;
            tail += 1;
          }
        }
      }
    }

    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    if (Math.max(bw, bh) >= minNoisePx && count >= Math.max(4, minNoisePx)) {
      rawBoxes.push({ x1: minX, y1: minY, x2: maxX + 1, y2: maxY + 1 });
    }
  }

  // Iteratively merge boxes whose gap is <= mergeDistPx
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < rawBoxes.length; i += 1) {
      const a = rawBoxes[i];
      for (let j = i + 1; j < rawBoxes.length; j += 1) {
        const b = rawBoxes[j];
        const gapX = Math.max(0, Math.max(a.x1, b.x1) - Math.min(a.x2, b.x2));
        const gapY = Math.max(0, Math.max(a.y1, b.y1) - Math.min(a.y2, b.y2));
        if (gapX <= mergeDistPx && gapY <= mergeDistPx) {
          a.x1 = Math.min(a.x1, b.x1);
          a.y1 = Math.min(a.y1, b.y1);
          a.x2 = Math.max(a.x2, b.x2);
          a.y2 = Math.max(a.y2, b.y2);
          rawBoxes.splice(j, 1);
          merged = true;
          break;
        }
      }
      if (merged) break;
    }
  }

  // Sort reading order (band by 48px rows)
  rawBoxes.sort((a, b) => {
    const rowDiff = Math.floor(a.y1 / 48) - Math.floor(b.y1 / 48);
    if (rowDiff !== 0) return rowDiff;
    return a.x1 - b.x1;
  });

  const stamp = Date.now();
  return rawBoxes.map((b, idx) => ({
    id: `box-${stamp}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    name: `prop_${String(idx + 1).padStart(2, '0')}`,
    x: b.x1,
    y: b.y1,
    w: b.x2 - b.x1,
    h: b.y2 - b.y1,
  }));
}

export function cropCanvasRegion(
  sourceCanvas: HTMLCanvasElement,
  box: PropBox,
  pad = 1,
): { dataUrl: string; width: number; height: number } {
  const sx = Math.max(0, Math.floor(box.x));
  const sy = Math.max(0, Math.floor(box.y));
  const sw = Math.max(1, Math.min(sourceCanvas.width - sx, Math.ceil(box.w)));
  const sh = Math.max(1, Math.min(sourceCanvas.height - sy, Math.ceil(box.h)));

  // Auto-trim alpha inside box
  const tmp = document.createElement('canvas');
  tmp.width = sw;
  tmp.height = sh;
  const tctx = tmp.getContext('2d')!;
  tctx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
  const data = tctx.getImageData(0, 0, sw, sh).data;

  let minX = sw;
  let minY = sh;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < sh; y += 1) {
    for (let x = 0; x < sw; x += 1) {
      if (data[(y * sw + x) * 4 + 3] > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return { dataUrl: tmp.toDataURL('image/png'), width: sw, height: sh };
  }

  const tx1 = Math.max(0, minX - pad);
  const ty1 = Math.max(0, minY - pad);
  const tx2 = Math.min(sw, maxX + 1 + pad);
  const ty2 = Math.min(sh, maxY + 1 + pad);
  const outW = Math.max(1, tx2 - tx1);
  const outH = Math.max(1, ty2 - ty1);

  const out = document.createElement('canvas');
  out.width = outW;
  out.height = outH;
  out.getContext('2d')!.drawImage(tmp, tx1, ty1, outW, outH, 0, 0, outW, outH);
  return { dataUrl: out.toDataURL('image/png'), width: outW, height: outH };
}

// ---------- 3. Sobel Normal Map Generator ----------

function boxBlurGray(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  if (radius <= 0) return src;
  const r = Math.min(3, Math.round(radius));
  const horiz = new Float32Array(w * h);
  const out = new Float32Array(w * h);

  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      let sum = 0;
      let cnt = 0;
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(w - 1, x + r);
      for (let kx = x0; kx <= x1; kx += 1) {
        sum += src[row + kx];
        cnt += 1;
      }
      horiz[row + x] = sum / cnt;
    }
  }

  for (let y = 0; y < h; y += 1) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(h - 1, y + r);
    for (let x = 0; x < w; x += 1) {
      let sum = 0;
      let cnt = 0;
      for (let ky = y0; ky <= y1; ky += 1) {
        sum += horiz[ky * w + x];
        cnt += 1;
      }
      out[y * w + x] = sum / cnt;
    }
  }
  return out;
}

export function generateSobelNormalMap(
  srcCanvas: HTMLCanvasElement,
  strength = 2.0,
  blurPx = 1,
): HTMLCanvasElement {
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const sctx = srcCanvas.getContext('2d')!;
  const octx = out.getContext('2d')!;
  const srcData = sctx.getImageData(0, 0, w, h);
  const sd = srcData.data;

  const rawGray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i += 1) {
    const o = i * 4;
    const a = sd[o + 3] / 255;
    rawGray[i] = ((0.299 * sd[o] + 0.587 * sd[o + 1] + 0.114 * sd[o + 2]) / 255) * a;
  }

  const heightMap = blurPx > 0 ? boxBlurGray(rawGray, w, h, blurPx) : rawGray;
  const dst = octx.createImageData(w, h);
  const dd = dst.data;

  const sample = (x: number, y: number) => {
    const cx = x < 0 ? 0 : x >= w ? w - 1 : x;
    const cy = y < 0 ? 0 : y >= h ? h - 1 : y;
    return heightMap[cy * w + cx];
  };

  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      const alpha = sd[o + 3];
      if (alpha === 0) {
        dd[o] = 128;
        dd[o + 1] = 128;
        dd[o + 2] = 255;
        dd[o + 3] = 0;
        continue;
      }

      const tl = sample(x - 1, y - 1);
      const tc = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const ml = sample(x - 1, y);
      const mr = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const bc = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      // Sobel gradient
      const gx = tr + 2 * mr + br - (tl + 2 * ml + bl);
      const gy = bl + 2 * bc + br - (tl + 2 * tc + tr);

      // Godot 2D tangent-space (+X right, +Y down/screen)
      const nx = -gx * strength;
      const ny = -gy * strength;
      const nz = 1.0;
      const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + nz * nz);

      dd[o] = clampByte((nx * invLen * 0.5 + 0.5) * 255);
      dd[o + 1] = clampByte((ny * invLen * 0.5 + 0.5) * 255);
      dd[o + 2] = clampByte((nz * invLen * 0.5 + 0.5) * 255);
      dd[o + 3] = 255;
    }
  }

  octx.putImageData(dst, 0, 0);
  return out;
}

// ---------- 4. 2D Flashlight [F] Real-time Preview ----------

export function renderFlashlightPreview(
  ctx: CanvasRenderingContext2D,
  diffuseCanvas: HTMLCanvasElement,
  normalCanvas: HTMLCanvasElement | null,
  propX: number,
  propY: number,
  lightPos: Point2,
  occluderPoints: Point2[],
  shadowEnabled: boolean,
  shadowParams: {
    originX: number;
    originY: number;
    scaleX: number;
    scaleY: number;
    offsetX: number;
    offsetY: number;
    alpha: number;
  },
): void {
  const cw = ctx.canvas.width;
  const ch = ctx.canvas.height;
  const pw = diffuseCanvas.width;
  const ph = diffuseCanvas.height;

  // Dark grimdark floor
  ctx.fillStyle = '#2d2926';
  ctx.fillRect(0, 0, cw, ch);

  // Subtle floor grid texture under oil lamp
  const radius = Math.max(220, Math.max(pw, ph) * 2.1);
  const bgGlow = ctx.createRadialGradient(
    lightPos.x,
    lightPos.y,
    8,
    lightPos.x,
    lightPos.y,
    radius,
  );
  bgGlow.addColorStop(0, 'rgba(255, 206, 132, 0.42)');
  bgGlow.addColorStop(0.45, 'rgba(181, 137, 56, 0.16)');
  bgGlow.addColorStop(1, 'rgba(11, 11, 13, 0.55)');
  ctx.fillStyle = bgGlow;
  ctx.fillRect(0, 0, cw, ch);

  // Contact shadow ellipse
  if (shadowEnabled) {
    const sx = propX + shadowParams.originX + shadowParams.offsetX;
    const sy = propY + shadowParams.originY + shadowParams.offsetY;
    const rx = Math.max(6, 64 * shadowParams.scaleX);
    const ry = Math.max(4, 32 * shadowParams.scaleY);
    ctx.save();
    ctx.translate(sx, sy);
    ctx.scale(1, ry / rx);
    const sg = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    sg.addColorStop(0, `rgba(0, 0, 0, ${shadowParams.alpha})`);
    sg.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Real-time 2D shadow volumes cast from LightOccluder2D polygon
  if (occluderPoints.length >= 3) {
    const extDist = Math.max(cw, ch) * 3;
    ctx.save();
    ctx.fillStyle = 'rgba(5, 4, 4, 0.72)';
    const worldPts = occluderPoints.map((p) => ({ x: propX + p.x, y: propY + p.y }));
    for (let i = 0; i < worldPts.length; i += 1) {
      const a = worldPts[i];
      const b = worldPts[(i + 1) % worldPts.length];
      const dxA = a.x - lightPos.x;
      const dyA = a.y - lightPos.y;
      const dxB = b.x - lightPos.x;
      const dyB = b.y - lightPos.y;
      const lenA = Math.hypot(dxA, dyA) || 1;
      const lenB = Math.hypot(dxB, dyB) || 1;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.lineTo(b.x + (dxB / lenB) * extDist, b.y + (dyB / lenB) * extDist);
      ctx.lineTo(a.x + (dxA / lenA) * extDist, a.y + (dyA / lenA) * extDist);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  // Normal-mapped prop lighting pass (capped buffer size for smooth 60fps cursor)
  const dCtx = diffuseCanvas.getContext('2d');
  if (!dCtx) return;
  const maxDim = 512;
  const scale = Math.min(1, maxDim / Math.max(pw, ph));
  const bw = Math.max(1, Math.round(pw * scale));
  const bh = Math.max(1, Math.round(ph * scale));

  const bufDiff = document.createElement('canvas');
  bufDiff.width = bw;
  bufDiff.height = bh;
  const bdCtx = bufDiff.getContext('2d')!;
  bdCtx.drawImage(diffuseCanvas, 0, 0, bw, bh);
  const diffImg = bdCtx.getImageData(0, 0, bw, bh);
  const dd = diffImg.data;

  let nd: Uint8ClampedArray | null = null;
  if (normalCanvas) {
    const bufNorm = document.createElement('canvas');
    bufNorm.width = bw;
    bufNorm.height = bh;
    const bnCtx = bufNorm.getContext('2d')!;
    bnCtx.drawImage(normalCanvas, 0, 0, bw, bh);
    nd = bnCtx.getImageData(0, 0, bw, bh).data;
  }

  const lightZ = Math.max(60, Math.min(160, Math.max(pw, ph) * 0.35));
  for (let y = 0; y < bh; y += 1) {
    const wy = propY + y / scale;
    for (let x = 0; x < bw; x += 1) {
      const o = (y * bw + x) * 4;
      if (dd[o + 3] === 0) continue;
      const wx = propX + x / scale;
      const lx = lightPos.x - wx;
      const ly = lightPos.y - wy;
      const dist2 = lx * lx + ly * ly;
      const dist = Math.sqrt(dist2 + lightZ * lightZ);
      const lnx = lx / dist;
      const lny = ly / dist;
      const lnz = lightZ / dist;

      let ndotl = 1;
      if (nd) {
        const nx = (nd[o] / 255) * 2 - 1;
        const ny = (nd[o + 1] / 255) * 2 - 1;
        const nz = (nd[o + 2] / 255) * 2 - 1;
        ndotl = Math.max(0, nx * lnx + ny * lny + nz * lnz);
      }

      const normDist = Math.sqrt(dist2) / radius;
      const atten = Math.max(0, 1 - normDist * normDist);
      const lightAmt = atten * ndotl * 1.45;
      const ambient = 0.22;

      dd[o] = clampByte(dd[o] * (ambient + lightAmt * 1.0));
      dd[o + 1] = clampByte(dd[o + 1] * (ambient + lightAmt * 0.84));
      dd[o + 2] = clampByte(dd[o + 2] * (ambient + lightAmt * 0.56));
    }
  }
  bdCtx.putImageData(diffImg, 0, 0);
  ctx.drawImage(bufDiff, propX, propY, pw, ph);

  // Lamp marker dot
  ctx.save();
  ctx.fillStyle = '#ffd28a';
  ctx.beginPath();
  ctx.arc(lightPos.x, lightPos.y, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 210, 138, 0.45)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(lightPos.x, lightPos.y, 14, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

// ---------- 5. Shared Contact Shadow PNG (128x64) ----------

export function generateContactShadowBase64(): string {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.save();
  ctx.translate(64, 32);
  ctx.scale(1, 0.5);
  const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 60);
  g.addColorStop(0, 'rgba(0, 0, 0, 1)');
  g.addColorStop(0.55, 'rgba(0, 0, 0, 0.55)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, 60, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  return c.toDataURL('image/png');
}

// ---------- 6. Large Map Helpers (Step 2 Prompt & 2048 Tile Slicer) ----------

export interface SketchColorPresence {
  red: boolean;
  blue: boolean;
  yellowOrBlack: boolean;
}

export function detectSketchColors(strokeCanvas: HTMLCanvasElement): SketchColorPresence {
  const ctx = strokeCanvas.getContext('2d');
  if (!ctx) return { red: false, blue: false, yellowOrBlack: false };
  const sampleW = Math.min(256, strokeCanvas.width);
  const sampleH = Math.min(256, strokeCanvas.height);
  const tmp = document.createElement('canvas');
  tmp.width = sampleW;
  tmp.height = sampleH;
  tmp.getContext('2d')!.drawImage(strokeCanvas, 0, 0, sampleW, sampleH);
  const d = tmp.getContext('2d')!.getImageData(0, 0, sampleW, sampleH).data;

  let red = false;
  let blue = false;
  let yellowOrBlack = false;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 40) continue;
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    if (r > 180 && g < 80 && b < 80) red = true;
    else if (b > 150 && r < 90 && g < 120) blue = true;
    else if ((r > 180 && g > 150 && b < 90) || (r < 60 && g < 60 && b < 60)) {
      yellowOrBlack = true;
    }
    if (red && blue && yellowOrBlack) break;
  }
  return { red, blue, yellowOrBlack };
}

export function buildStep2TerrainPrompt(
  presence: SketchColorPresence,
  materials: { red: string; blue: string; yellowBlack: string },
  palette = '#0b0b0d, #4a3728, #e5e0d8, #8a1c1c, #b58938',
): string {
  const rules: string[] = [];
  if (presence.red) {
    rules.push(`- RED (#FF0000) painted zones -> ${materials.red.trim() || 'cracked concrete/stone walkways, rusted steel grating floor and bridges'}`);
  }
  if (presence.blue) {
    rules.push(`- BLUE (#0044FF) painted zones -> ${materials.blue.trim() || 'sunken black oil trenches, stagnant dark canals, or deep abyss chasm below floor level'}`);
  }
  if (presence.yellowOrBlack) {
    rules.push(`- YELLOW (#FFD000) / BLACK (#000000) painted zones -> ${materials.yellowBlack.trim() || 'low broken concrete wall foundations, curbs, and fixed structural border footings only'}`);
  }
  if (rules.length === 0) {
    rules.push(`- Follow the subtle ground guide regions strictly using ${materials.red.trim() || 'gritty cracked stone and rusted steel walkways'}.`);
  }

  return (
    `Transform the attached Base Ground + color-coded sketch image into a finished flat 2D top-down gothic survival horror RPG static terrain layer. ` +
    `Keep the EXACT layout, scale, and silhouettes of every painted zone while seamlessly blending edges into the base ground texture.\n\n` +
    `COLOR-ZONE CONVERSION:\n${rules.join('\n')}\n\n` +
    `STRICT NEGATIVE RULES:\n` +
    `- ZERO standing buildings, ZERO tall walls, ZERO vertical props, ZERO furniture, ZERO barrels/crates/doors.\n` +
    `- ZERO characters, ZERO monsters, ZERO directional cast shadows.\n` +
    `- Completely REMOVE all flat red/blue/yellow/black sketch markings after converting them into terrain textures.\n` +
    `- ZERO text, ZERO labels, ZERO grid lines, ZERO UI.\n\n` +
    `Art style: Dark oil-painted 2D gothic survival horror RPG (Fear & Hunger inspired), heavy black ink crosshatching, muted desaturated industrial gaslamp aesthetic, palette ${palette}, even top-down lighting.`
  );
}

export async function sliceImageInto2048Tiles(
  source: HTMLImageElement | HTMLCanvasElement,
  tileSize = 2048,
): Promise<MapExportEntry[]> {
  const w = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
  const h = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
  const cols = Math.max(1, Math.ceil(w / tileSize));
  const rows = Math.max(1, Math.ceil(h / tileSize));
  const entries: MapExportEntry[] = [];

  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const sx = c * tileSize;
      const sy = r * tileSize;
      const sw = Math.min(tileSize, w - sx);
      const sh = Math.min(tileSize, h - sy);
      const tile = document.createElement('canvas');
      tile.width = sw;
      tile.height = sh;
      tile.getContext('2d')!.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
      const b64 = tile.toDataURL('image/png');
      entries.push({
        relativePath: `assets/maps/tiles/tile_${r}_${c}.png`,
        data: base64ToUint8Array(b64),
      });
    }
  }

  entries.push({
    relativePath: 'assets/maps/tiles/tiles_manifest.json',
    data: JSON.stringify({ source_width: w, source_height: h, tile_size: tileSize, rows, cols }, null, 2),
  });
  return entries;
}

// ---------- 7. Godot 4 .tscn Prefab Generator (Exact Part 3 Math) ----------

export function buildGodotPropTscn(prop: RigPropItem, floorSlug = 'floor1'): string {
  const safeFloor = sanitizeSlug(floorSlug, 'floor1');
  const slug = sanitizeSlug(prop.name, 'prop');
  const pascal = toPascalCase(slug);
  const ox = prop.originX;
  const oy = prop.originY;

  const hasCollision = prop.collisionPoints.length >= 3;
  const hasOccluder = prop.occluderEnabled && prop.occluderPoints.length >= 3;
  const hasNormal = prop.normalEnabled;
  const hasShadow = prop.shadowEnabled;

  const extLines: string[] = [];
  let shadowId = '';
  if (hasShadow) {
    shadowId = '1_shadow';
    extLines.push(`[ext_resource type="Texture2D" path="res://assets/maps/common/contact_shadow.png" id="${shadowId}"]`);
  }
  const diffuseId = '2_diffuse';
  extLines.push(`[ext_resource type="Texture2D" path="res://assets/maps/${safeFloor}/props/${slug}.png" id="${diffuseId}"]`);
  let normalId = '';
  if (hasNormal) {
    normalId = '3_normal';
    extLines.push(`[ext_resource type="Texture2D" path="res://assets/maps/${safeFloor}/props/${slug}_n.png" id="${normalId}"]`);
  }

  const subBlocks: string[] = [];
  if (hasNormal) {
    subBlocks.push(
      `[sub_resource type="CanvasTexture" id="CanvasTexture_1"]\n` +
        `diffuse_texture = ExtResource("${diffuseId}")\n` +
        `normal_texture = ExtResource("${normalId}")`,
    );
  }
  if (hasOccluder) {
    const occCoords = prop.occluderPoints
      .map((p) => `${fmtNum(p.x - ox)}, ${fmtNum(p.y - oy)}`)
      .join(', ');
    subBlocks.push(
      `[sub_resource type="OccluderPolygon2D" id="OccluderPolygon2D_1"]\n` +
        `polygon = PackedVector2Array(${occCoords})`,
    );
  }

  const loadSteps = extLines.length + subBlocks.length;
  const nodeBlocks: string[] = [`[node name="${pascal}" type="Node2D"]`];

  if (hasShadow) {
    nodeBlocks.push(
      `[node name="ShadowSprite" type="Sprite2D" parent="."]\n` +
        `modulate = Color(0, 0, 0, ${fmtNum2(prop.shadowAlpha)})\n` +
        `z_index = -1\n` +
        `position = Vector2(${fmtNum(prop.shadowOffsetX)}, ${fmtNum(prop.shadowOffsetY)})\n` +
        `scale = Vector2(${fmtNum2(prop.shadowScaleX)}, ${fmtNum2(prop.shadowScaleY)})\n` +
        `texture = ExtResource("${shadowId}")`,
    );
  }

  const visualTexRef = hasNormal
    ? `SubResource("CanvasTexture_1")`
    : `ExtResource("${diffuseId}")`;
  nodeBlocks.push(
    `[node name="Visual" type="Sprite2D" parent="."]\n` +
      `texture = ${visualTexRef}\n` +
      `centered = false\n` +
      `offset = Vector2(${fmtNum(-ox)}, ${fmtNum(-oy)})`,
  );

  if (hasCollision) {
    const groupAttr = prop.collisionNavObstacle ? ` groups=["nav_obstacles"]` : '';
    const colCoords = prop.collisionPoints
      .map((p) => `${fmtNum(p.x - ox)}, ${fmtNum(p.y - oy)}`)
      .join(', ');
    nodeBlocks.push(
      `[node name="Collision" type="StaticBody2D" parent="."${groupAttr}]`,
    );
    nodeBlocks.push(
      `[node name="CollisionPolygon2D" type="CollisionPolygon2D" parent="Collision"]\n` +
        `polygon = PackedVector2Array(${colCoords})`,
    );
  }

  if (hasOccluder) {
    nodeBlocks.push(
      `[node name="LightOccluder2D" type="LightOccluder2D" parent="."]\n` +
        `occluder = SubResource("OccluderPolygon2D_1")`,
    );
  }

  return `[gd_scene load_steps=${loadSteps} format=3]\n\n${extLines.join('\n')}\n\n${subBlocks.length ? `${subBlocks.join('\n\n')}\n\n` : ''}${nodeBlocks.join('\n\n')}\n`;
}

// ---------- 8. Root-Aware Godot FS / ZIP Exporter ----------

export async function exportMapFilesToGodotOrZip(
  entries: MapExportEntry[],
  godotDirHandle: GodotDirHandle | null,
  zipFileName: string,
): Promise<{ mode: 'godot' | 'zip'; target: string; note?: string }> {
  if (godotDirHandle) {
    const attachedAssetsOnly = godotDirHandle.name.toLowerCase() === 'assets';
    const grouped = new Map<string, { name: string; data: Uint8Array<ArrayBuffer> | string }[]>();
    let movedScenes = false;

    for (const entry of entries) {
      const clean = entry.relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
      let mapped = clean;
      if (attachedAssetsOnly) {
        if (clean.startsWith('assets/')) {
          mapped = clean.slice('assets/'.length);
        } else if (clean.startsWith('scenes/')) {
          mapped = `_scenes_move_to_project_root/${clean}`;
          movedScenes = true;
        }
      }
      const parts = mapped.split('/').filter(Boolean);
      const fileName = parts.pop()!;
      const folderKey = parts.join('/');
      if (!grouped.has(folderKey)) grouped.set(folderKey, []);
      grouped.get(folderKey)!.push({ name: fileName, data: entry.data });
    }

    for (const [folderKey, files] of grouped.entries()) {
      await writeFilesToGodotDir(
        godotDirHandle,
        folderKey ? folderKey.split('/') : [],
        files,
      );
    }

    return {
      mode: 'godot',
      target: `${godotDirHandle.name}/ (${entries.length} file)`,
      note: movedScenes
        ? 'Bạn đang gắn thư mục "assets" nên file .tscn nằm tạm trong assets/_scenes_move_to_project_root/scenes/. Hãy gắn thẳng thư mục gốc E:\\VetNut1000Nam_Godot lần sau để ghi đúng chỗ!'
        : undefined,
    };
  }

  const zip = new JSZip();
  for (const entry of entries) {
    const clean = entry.relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
    zip.file(clean, entry.data);
  }
  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = zipFileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  return { mode: 'zip', target: zipFileName };
}

export async function dataUrlToImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không thể giải mã ảnh.'));
    img.src = src;
  });
}

export function imageToCanvas(img: HTMLImageElement): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth || img.width;
  c.height = img.naturalHeight || img.height;
  c.getContext('2d')!.drawImage(img, 0, 0);
  return c;
}
