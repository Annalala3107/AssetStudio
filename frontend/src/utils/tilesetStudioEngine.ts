import { applyMapColorGrading, MapColorPreset, sanitizeSlug } from './mapStudioEngine';

// ---------- 1. Blob 47 Canonical Bitmask & 8x6 Atlas Mapping ----------

export const BIT_N = 1;
export const BIT_NE = 2;
export const BIT_E = 4;
export const BIT_SE = 8;
export const BIT_S = 16;
export const BIT_SW = 32;
export const BIT_W = 64;
export const BIT_NW = 128;

export interface Blob47Cell {
  index: number;
  mask: number;
  col: number;
  row: number;
}

export type TerrainRole = 'path' | 'pit' | 'solid';

export function normalizeBlobMask(raw: number): number {
  const n = (raw & BIT_N) !== 0;
  const e = (raw & BIT_E) !== 0;
  const s = (raw & BIT_S) !== 0;
  const w = (raw & BIT_W) !== 0;
  let m = 0;
  if (n) m |= BIT_N;
  if (e) m |= BIT_E;
  if (s) m |= BIT_S;
  if (w) m |= BIT_W;
  if (n && e && (raw & BIT_NE) !== 0) m |= BIT_NE;
  if (e && s && (raw & BIT_SE) !== 0) m |= BIT_SE;
  if (s && w && (raw & BIT_SW) !== 0) m |= BIT_SW;
  if (w && n && (raw & BIT_NW) !== 0) m |= BIT_NW;
  return m;
}

function buildCanonicalBlob47(): Blob47Cell[] {
  const seen = new Set<number>();
  const masks: number[] = [];
  for (let raw = 0; raw < 256; raw += 1) {
    const canon = normalizeBlobMask(raw);
    if (!seen.has(canon)) {
      seen.add(canon);
      masks.push(canon);
    }
  }
  masks.sort((a, b) => a - b);
  return masks.map((mask, index) => ({
    index,
    mask,
    col: index % 8,
    row: Math.floor(index / 8),
  }));
}

export const BLOB47_CELLS: Blob47Cell[] = buildCanonicalBlob47();

export const MASK_TO_BLOB47: Map<number, Blob47Cell> = new Map(
  BLOB47_CELLS.map((cell) => [cell.mask, cell]),
);

// Deterministic periodic edge noise: strictly 0 at t=0 and t=64 so adjacent tile corners ALWAYS meet.
export function edgeNoise(t: number, roughness: number, seed: number): number {
  if (roughness <= 0 || t <= 0 || t >= 64) return 0;
  const u = (Math.PI * t) / 64;
  const s = seed * 1.371;
  const w =
    0.55 * Math.sin(u + 0.0) * Math.sin(2 * u + s * 0.7) +
    0.3 * Math.sin(3 * u) * Math.cos(s * 1.13) +
    0.15 * Math.sin(4 * u) * Math.sin(s * 1.91);
  return w * roughness;
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function hash2D(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >> 13)) * 1274126177) | 0;
  return ((h ^ (h >> 16)) >>> 0) / 4294967295;
}

function imageToTiledBuffer(
  src: HTMLImageElement | HTMLCanvasElement,
  scale = 1,
): HTMLCanvasElement {
  const sw = src instanceof HTMLImageElement ? src.naturalWidth : src.width;
  const sh = src instanceof HTMLImageElement ? src.naturalHeight : src.height;
  const tw = Math.max(16, Math.round(sw * scale));
  const th = Math.max(16, Math.round(sh * scale));
  const c = document.createElement('canvas');
  c.width = tw;
  c.height = th;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(src, 0, 0, tw, th);
  return c;
}

function fillTiledPattern(
  ctx: CanvasRenderingContext2D,
  tileBuf: HTMLCanvasElement,
  outW: number,
  outH: number,
  offsetX = 0,
  offsetY = 0,
): void {
  const tw = tileBuf.width;
  const th = tileBuf.height;
  const startX = -(((offsetX % tw) + tw) % tw);
  const startY = -(((offsetY % th) + th) % th);
  for (let y = startY; y < outH; y += th) {
    for (let x = startX; x < outW; x += tw) {
      ctx.drawImage(tileBuf, x, y);
    }
  }
}

// ---------- 2. Tool 1: Ground Scatter Slicer (64x64) ----------

export interface GroundScatterOptions {
  source: HTMLImageElement | HTMLCanvasElement;
  sourceScale: number; // 0.25 .. 2.0
  gridDim: 4 | 8; // 4x4 (256x256) or 8x8 (512x512)
  variationEnabled: boolean;
  colorPreset: MapColorPreset;
  seed?: number;
}

export function generateGroundScatterAtlas(opts: GroundScatterOptions): HTMLCanvasElement {
  const size = opts.gridDim * 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const seed = opts.seed ?? 17;

  const scaled = imageToTiledBuffer(opts.source, Math.max(0.25, Math.min(2.0, opts.sourceScale)));
  fillTiledPattern(ctx, scaled, size, size, 0, 0);

  if (opts.variationEnabled) {
    const imgData = ctx.getImageData(0, 0, size, size);
    const d = imgData.data;
    for (let gy = 0; gy < opts.gridDim; gy += 1) {
      for (let gx = 0; gx < opts.gridDim; gx += 1) {
        // Brightness variation ±6% per cell
        const brightShift = (hash2D(gx, gy, seed) * 2 - 1) * 0.06;
        const mul = 1 + brightShift;
        const mossBias = hash2D(gx + 31, gy + 17, seed + 5) > 0.65 ? 1 : 0;

        for (let py = 0; py < 64; py += 1) {
          const y = gy * 64 + py;
          // Fade subtle dust/moss toward cell border so scatter tiles still stitch softly
          const edgeDistY = Math.min(py, 63 - py) / 12;
          for (let px = 0; px < 64; px += 1) {
            const x = gx * 64 + px;
            const o = (y * size + x) * 4;
            const edgeDist = Math.min(1, edgeDistY, Math.min(px, 63 - px) / 12);
            const grain = (hash2D(x, y, seed + 99) - 0.5) * 14 * edgeDist;
            let r = d[o] * mul + grain;
            let g = d[o + 1] * mul + grain;
            let b = d[o + 2] * mul + grain;
            if (mossBias && edgeDist > 0.3) {
              const patch = hash2D(x >> 2, y >> 2, seed + 203);
              if (patch > 0.72) {
                const amt = (patch - 0.72) * 0.45 * edgeDist;
                r = r * (1 - amt) + 64 * amt;
                g = g * (1 - amt) + 72 * amt;
                b = b * (1 - amt) + 52 * amt;
              }
            }
            d[o] = clampByte(r);
            d[o + 1] = clampByte(g);
            d[o + 2] = clampByte(b);
          }
        }
      }
    }
    ctx.putImageData(imgData, 0, 0);
  }

  applyMapColorGrading(canvas, opts.colorPreset);
  return canvas;
}

// ---------- 3. Tool 2: Organic Inked Blob 47 Terrain Generator ----------

export interface Blob47Options {
  source: HTMLImageElement | HTMLCanvasElement;
  edgeRoughness: number; // 0 .. 10
  insetMargin: number; // 2 .. 12
  inkOutlinePx: number; // 0 .. 5 (default 3)
  rimShadow: number; // 0 .. 1
  seed: number;
  colorPreset: MapColorPreset;
}

function evalBlob47SignedDist(
  px: number,
  py: number,
  mask: number,
  inset: number,
  roughness: number,
  seed: number,
): number {
  const hasN = (mask & BIT_N) !== 0;
  const hasNE = (mask & BIT_NE) !== 0;
  const hasE = (mask & BIT_E) !== 0;
  const hasSE = (mask & BIT_SE) !== 0;
  const hasS = (mask & BIT_S) !== 0;
  const hasSW = (mask & BIT_SW) !== 0;
  const hasW = (mask & BIT_W) !== 0;
  const hasNW = (mask & BIT_NW) !== 0;

  let d = 999;

  // Exposed cardinal edges with periodic edgeNoise (0 at corners t=0, t=64)
  if (!hasN) d = Math.min(d, py - (inset + edgeNoise(px, roughness, seed + 11)));
  if (!hasS) d = Math.min(d, 64 - inset - edgeNoise(px, roughness, seed + 23) - py);
  if (!hasW) d = Math.min(d, px - (inset + edgeNoise(py, roughness, seed + 37)));
  if (!hasE) d = Math.min(d, 64 - inset - edgeNoise(py, roughness, seed + 53) - px);

  // Outer rounded corner fillets (only when both adjacent cardinals are exposed)
  const rOut = Math.min(12, Math.max(4, inset * 0.8 + 4));
  if (!hasN && !hasW && px < inset + rOut && py < inset + rOut) {
    d = Math.min(d, rOut - Math.hypot(inset + rOut - px, inset + rOut - py));
  }
  if (!hasN && !hasE && px > 64 - inset - rOut && py < inset + rOut) {
    d = Math.min(d, rOut - Math.hypot(px - (64 - inset - rOut), inset + rOut - py));
  }
  if (!hasS && !hasE && px > 64 - inset - rOut && py > 64 - inset - rOut) {
    d = Math.min(d, rOut - Math.hypot(px - (64 - inset - rOut), py - (64 - inset - rOut)));
  }
  if (!hasS && !hasW && px < inset + rOut && py > 64 - inset - rOut) {
    d = Math.min(d, rOut - Math.hypot(inset + rOut - px, py - (64 - inset - rOut)));
  }

  // Concave inner corner cutouts (hits exactly 0 at neighbor exposed-edge endpoints)
  if (hasN && hasE && !hasNE) d = Math.min(d, Math.hypot(px - 64, py) - inset);
  if (hasE && hasS && !hasSE) d = Math.min(d, Math.hypot(px - 64, py - 64) - inset);
  if (hasS && hasW && !hasSW) d = Math.min(d, Math.hypot(px, py - 64) - inset);
  if (hasW && hasN && !hasNW) d = Math.min(d, Math.hypot(px, py) - inset);

  return d;
}

export function generateBlob47Atlas(opts: Blob47Options): HTMLCanvasElement {
  const atlasW = 8 * 64; // 512
  const atlasH = 6 * 64; // 384
  const canvas = document.createElement('canvas');
  canvas.width = atlasW;
  canvas.height = atlasH;
  const ctx = canvas.getContext('2d')!;

  // Prepare seamless source buffer scaled nicely for 64px tiles (at least 128px repeating chunk)
  const srcW = opts.source instanceof HTMLImageElement ? opts.source.naturalWidth : opts.source.width;
  const fitSize = Math.max(64, Math.min(256, Math.round(srcW / 2) || 128));
  const scaled = imageToTiledBuffer(opts.source, fitSize / Math.max(1, srcW));
  const matCanvas = document.createElement('canvas');
  matCanvas.width = atlasW;
  matCanvas.height = atlasH;
  const matCtx = matCanvas.getContext('2d')!;
  fillTiledPattern(matCtx, scaled, atlasW, atlasH, 0, 0);
  // Ensure material buffer has identical color grading across all tiles
  applyMapColorGrading(matCanvas, opts.colorPreset);
  const matData = matCtx.getImageData(0, 0, atlasW, atlasH).data;

  const outImg = ctx.createImageData(atlasW, atlasH);
  const dd = outImg.data;
  const inset = Math.max(2, Math.min(12, opts.insetMargin));
  const rough = Math.max(0, Math.min(10, opts.edgeRoughness));
  const ink = Math.max(0, Math.min(5, opts.inkOutlinePx));
  const rim = Math.max(0, Math.min(1, opts.rimShadow));

  // Ink color #0b0b0d (11, 11, 13)
  const inkR = 11;
  const inkG = 11;
  const inkB = 13;

  for (const cell of BLOB47_CELLS) {
    const ox = cell.col * 64;
    const oy = cell.row * 64;
    for (let y = 0; y < 64; y += 1) {
      const py = y + 0.5;
      for (let x = 0; x < 64; x += 1) {
        const px = x + 0.5;
        const d = evalBlob47SignedDist(px, py, cell.mask, inset, rough, opts.seed);
        if (d < -0.5) continue;

        const outIdx = ((oy + y) * atlasW + (ox + x)) * 4;
        // Soft 1px AA coverage at outer edge
        const alpha = d >= 0.5 ? 255 : Math.round((d + 0.5) * 255);

        if (d < ink) {
          // Bold Map 0 hand-drawn ink outline
          dd[outIdx] = inkR;
          dd[outIdx + 1] = inkG;
          dd[outIdx + 2] = inkB;
          dd[outIdx + 3] = alpha;
          continue;
        }

        // Seamless source pixel lookup
        let r = matData[outIdx];
        let g = matData[outIdx + 1];
        let b = matData[outIdx + 2];

        // Inner bevel / rim shadow just inside the ink border
        const innerDist = d - ink;
        if (rim > 0 && innerDist < 11) {
          const factor = 1 - Math.pow(1 - innerDist / 11, 1.8) * rim * 0.62;
          r *= factor;
          g *= factor;
          b *= factor;
        }

        dd[outIdx] = clampByte(r);
        dd[outIdx + 1] = clampByte(g);
        dd[outIdx + 2] = clampByte(b);
        dd[outIdx + 3] = alpha;
      }
    }
  }

  ctx.putImageData(outImg, 0, 0);
  return canvas;
}

// ---------- 4. Tool 3: Wall 64x128 Oblique Builder (8x2 = 512x128) ----------

export interface WallObliqueOptions {
  topCapSource: HTMLImageElement | HTMLCanvasElement;
  frontFaceSource: HTMLImageElement | HTMLCanvasElement;
  inkOutlinePx: number;
  colorPreset: MapColorPreset;
}

export function extractWallSplitParts(
  combined: HTMLImageElement | HTMLCanvasElement,
  splitRatio: number,
): { topCanvas: HTMLCanvasElement; frontCanvas: HTMLCanvasElement } {
  const w = combined instanceof HTMLImageElement ? combined.naturalWidth : combined.width;
  const h = combined instanceof HTMLImageElement ? combined.naturalHeight : combined.height;
  const r = Math.max(0.15, Math.min(0.85, splitRatio));
  const topH = Math.max(8, Math.round(h * r));
  const frontH = Math.max(8, h - topH);

  const topCanvas = document.createElement('canvas');
  topCanvas.width = w;
  topCanvas.height = topH;
  topCanvas.getContext('2d')!.drawImage(combined, 0, 0, w, topH, 0, 0, w, topH);

  const frontCanvas = document.createElement('canvas');
  frontCanvas.width = w;
  frontCanvas.height = frontH;
  frontCanvas.getContext('2d')!.drawImage(combined, 0, topH, w, frontH, 0, 0, w, frontH);

  return { topCanvas, frontCanvas };
}

function drawInkEdge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  edges: { top?: boolean; right?: boolean; bottom?: boolean; left?: boolean },
  thick: number,
): void {
  if (thick <= 0) return;
  ctx.fillStyle = '#0b0b0d';
  if (edges.top) ctx.fillRect(x, y, 64, thick);
  if (edges.bottom) ctx.fillRect(x, y + 64 - thick, 64, thick);
  if (edges.left) ctx.fillRect(x, y, thick, 64);
  if (edges.right) ctx.fillRect(x + 64 - thick, y, thick, 64);
}

function drawCrackOverlay(ctx: CanvasRenderingContext2D, ox: number, oy: number, seed: number): void {
  ctx.save();
  ctx.strokeStyle = 'rgba(11, 11, 13, 0.88)';
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  const sx = ox + 12 + (seed % 32);
  ctx.moveTo(sx, oy + 6);
  ctx.lineTo(sx + ((seed & 1) ? 7 : -6), oy + 22);
  ctx.lineTo(sx + ((seed & 2) ? -4 : 9), oy + 38);
  ctx.lineTo(sx + 2, oy + 54);
  ctx.stroke();
  ctx.restore();
}

export function generateWallObliqueAtlas(opts: WallObliqueOptions): HTMLCanvasElement {
  const atlasW = 8 * 64; // 512
  const atlasH = 2 * 64; // 128
  const canvas = document.createElement('canvas');
  canvas.width = atlasW;
  canvas.height = atlasH;
  const ctx = canvas.getContext('2d')!;
  const ink = Math.max(0, Math.min(5, Math.round(opts.inkOutlinePx)));

  // Normalize top & front strips to 64px tile height while keeping aspect for horizontal tiling
  const topW = opts.topCapSource instanceof HTMLImageElement ? opts.topCapSource.naturalWidth : opts.topCapSource.width;
  const topH = opts.topCapSource instanceof HTMLImageElement ? opts.topCapSource.naturalHeight : opts.topCapSource.height;
  const topBuf = imageToTiledBuffer(opts.topCapSource, 64 / Math.max(1, topH));
  if (topW < 8) {
    topBuf.width = 64;
  }

  const frontH = opts.frontFaceSource instanceof HTMLImageElement ? opts.frontFaceSource.naturalHeight : opts.frontFaceSource.height;
  const frontBuf = imageToTiledBuffer(opts.frontFaceSource, 64 / Math.max(1, frontH));

  // Row 0: 8 Top Cap variants
  // 0: N Left, 1: N Mid, 2: N Right, 3: V Left, 4: V Right, 5: South Cap (y_sort_origin=28), 6: Outer Corner, 7: Inner Corner
  const topConfigs: { top?: boolean; right?: boolean; bottom?: boolean; left?: boolean; shade?: number; notch?: boolean }[] = [
    { top: true, left: true },
    { top: true },
    { top: true, right: true },
    { left: true, right: true },
    { left: true, right: true, shade: 0.14 },
    { bottom: true, top: true, shade: 0.08 },
    { top: true, left: true, right: true, shade: 0.1 },
    { notch: true, top: true, left: true, shade: 0.18 },
  ];

  topConfigs.forEach((cfg, col) => {
    const ox = col * 64;
    ctx.save();
    ctx.beginPath();
    ctx.rect(ox, 0, 64, 64);
    ctx.clip();
    const sx = (col * 48) % Math.max(1, topBuf.width);
    for (let dx = -sx; dx < 64; dx += topBuf.width) {
      ctx.drawImage(topBuf, ox + dx, 0);
    }
    if (cfg.shade) {
      ctx.fillStyle = `rgba(11, 11, 13, ${cfg.shade})`;
      ctx.fillRect(ox, 0, 64, 64);
    }
    if (cfg.notch) {
      ctx.fillStyle = 'rgba(11, 11, 13, 0.52)';
      ctx.fillRect(ox + 38, 38, 26, 26);
    }
    drawInkEdge(ctx, ox, 0, cfg, ink);
    // Soft inner bevel along bottom edge of top cap
    const grad = ctx.createLinearGradient(0, 50, 0, 64);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(11,11,13,0.45)');
    ctx.fillStyle = grad;
    ctx.fillRect(ox, 50, 64, 14);
    ctx.restore();
  });

  // Row 1: 8 Front Face variants (y_sort_origin = 20, top 65% collision -32..10, 100% occlusion)
  for (let col = 0; col < 8; col += 1) {
    const ox = col * 64;
    const oy = 64;
    ctx.save();
    ctx.beginPath();
    ctx.rect(ox, oy, 64, 64);
    ctx.clip();
    const sx = (col * 52) % Math.max(1, frontBuf.width);
    for (let dx = -sx; dx < 64; dx += frontBuf.width) {
      ctx.drawImage(frontBuf, ox + dx, oy);
    }

    // Subtle per-tile tonal variation so walls feel hand-built
    if (col === 3) {
      ctx.fillStyle = 'rgba(74, 55, 40, 0.14)';
      ctx.fillRect(ox, oy, 64, 64);
    } else if (col === 5 || col === 7) {
      ctx.fillStyle = 'rgba(11, 11, 13, 0.2)';
      ctx.fillRect(ox, oy, 64, 64);
    }

    if (col === 4 || col === 5) {
      drawCrackOverlay(ctx, ox, oy, col * 19 + 7);
    }
    if (col === 6) {
      // Pillar / seam reinforcement
      ctx.fillStyle = 'rgba(11, 11, 13, 0.35)';
      ctx.fillRect(ox, oy, 10, 64);
      ctx.fillRect(ox + 54, oy, 10, 64);
      drawInkEdge(ctx, ox, oy, { left: true, right: true }, ink);
    }

    // Top wall lip shadow + floor contact shadow gradient
    const topLip = ctx.createLinearGradient(0, oy, 0, oy + 12);
    topLip.addColorStop(0, 'rgba(11, 11, 13, 0.58)');
    topLip.addColorStop(1, 'rgba(11, 11, 13, 0)');
    ctx.fillStyle = topLip;
    ctx.fillRect(ox, oy, 64, 12);

    const floorShade = ctx.createLinearGradient(0, oy + 40, 0, oy + 64);
    floorShade.addColorStop(0, 'rgba(11, 11, 13, 0)');
    floorShade.addColorStop(1, col === 7 ? 'rgba(11, 11, 13, 0.72)' : 'rgba(11, 11, 13, 0.52)');
    ctx.fillStyle = floorShade;
    ctx.fillRect(ox, oy + 40, 64, 24);

    drawInkEdge(ctx, ox, oy, {
      top: true,
      bottom: true,
      left: col === 0 || col === 6,
      right: col === 2 || col === 6,
    }, ink);
    ctx.restore();
  }

  applyMapColorGrading(canvas, opts.colorPreset);
  return canvas;
}

// ---------- 5. Godot 4.7 Exporters (.tres, .gdshader, .tscn) ----------

export interface Godot47TileSetOptions {
  floorSlug: string;
  setName: string;
  terrainName: string;
  terrainRole: TerrainRole;
  floorGridDim: 4 | 8;
  includeFloor: boolean;
  includeTerrain: boolean;
  includeWalls: boolean;
  normalEnabled: boolean;
}

function peeringLinesForMask(mask: number): string[] {
  const lines: string[] = [];
  if ((mask & BIT_N) !== 0) lines.push('top_side = 0');
  if ((mask & BIT_NE) !== 0) lines.push('top_right_corner = 0');
  if ((mask & BIT_E) !== 0) lines.push('right_side = 0');
  if ((mask & BIT_SE) !== 0) lines.push('bottom_right_corner = 0');
  if ((mask & BIT_S) !== 0) lines.push('bottom_side = 0');
  if ((mask & BIT_SW) !== 0) lines.push('bottom_left_corner = 0');
  if ((mask & BIT_W) !== 0) lines.push('left_side = 0');
  if ((mask & BIT_NW) !== 0) lines.push('top_left_corner = 0');
  return lines;
}

export function buildGodot47TileSetTres(opts: Godot47TileSetOptions): string {
  const floor = sanitizeSlug(opts.floorSlug, 'floor1');
  const set = sanitizeSlug(opts.setName, 'f1_slums');
  const terrainSlug = sanitizeSlug(opts.terrainName, 'oil_trench');
  const basePath = `res://assets/maps/${floor}/tilesets`;

  const extLines: string[] = [];
  const subBlocks: string[] = [];
  const sourceRefs: string[] = [];

  let extSeq = 1;
  const pushExt = (path: string, idSuffix: string) => {
    const id = `${extSeq}_${idSuffix}`;
    extSeq += 1;
    extLines.push(`[ext_resource type="Texture2D" path="${path}" id="${id}"]`);
    return id;
  };

  let floorTexRef = '';
  if (opts.includeFloor) {
    const diffId = pushExt(`${basePath}/${set}_floor.png`, 'floor');
    if (opts.normalEnabled) {
      const normId = pushExt(`${basePath}/${set}_floor_n.png`, 'floor_n');
      subBlocks.push(
        `[sub_resource type="CanvasTexture" id="CanvasTexture_floor"]\n` +
          `diffuse_texture = ExtResource("${diffId}")\n` +
          `normal_texture = ExtResource("${normId}")`,
      );
      floorTexRef = 'SubResource("CanvasTexture_floor")';
    } else {
      floorTexRef = `ExtResource("${diffId}")`;
    }
  }

  let terrainTexRef = '';
  if (opts.includeTerrain) {
    const diffId = pushExt(`${basePath}/${set}_terrain_${terrainSlug}.png`, 'terrain');
    if (opts.normalEnabled) {
      const normId = pushExt(`${basePath}/${set}_terrain_${terrainSlug}_n.png`, 'terrain_n');
      subBlocks.push(
        `[sub_resource type="CanvasTexture" id="CanvasTexture_terrain"]\n` +
          `diffuse_texture = ExtResource("${diffId}")\n` +
          `normal_texture = ExtResource("${normId}")`,
      );
      terrainTexRef = 'SubResource("CanvasTexture_terrain")';
    } else {
      terrainTexRef = `ExtResource("${diffId}")`;
    }
  }

  let wallsTexRef = '';
  if (opts.includeWalls) {
    const diffId = pushExt(`${basePath}/${set}_walls.png`, 'walls');
    if (opts.normalEnabled) {
      const normId = pushExt(`${basePath}/${set}_walls_n.png`, 'walls_n');
      subBlocks.push(
        `[sub_resource type="CanvasTexture" id="CanvasTexture_walls"]\n` +
          `diffuse_texture = ExtResource("${diffId}")\n` +
          `normal_texture = ExtResource("${normId}")`,
      );
      wallsTexRef = 'SubResource("CanvasTexture_walls")';
    } else {
      wallsTexRef = `ExtResource("${diffId}")`;
    }
  }

  const needsFullOccluder =
    opts.includeWalls || (opts.includeTerrain && opts.terrainRole === 'solid');
  if (needsFullOccluder) {
    subBlocks.push(
      `[sub_resource type="OccluderPolygon2D" id="OccluderPolygon2D_full"]\n` +
        `polygon = PackedVector2Array(-32, -32, 32, -32, 32, 32, -32, 32)`,
    );
  }

  if (opts.includeFloor) {
    const tileLines: string[] = [];
    for (let r = 0; r < opts.floorGridDim; r += 1) {
      for (let c = 0; c < opts.floorGridDim; c += 1) {
        tileLines.push(`${c}:${r}/0 = 0`);
        tileLines.push(`${c}:${r}/0/probability = 1.0`);
      }
    }
    subBlocks.push(
      `[sub_resource type="TileSetAtlasSource" id="TileSetAtlasSource_floor"]\n` +
        `resource_name = "FloorScatter"\n` +
        `texture = ${floorTexRef}\n` +
        `texture_region_size = Vector2i(64, 64)\n` +
        tileLines.join('\n'),
    );
    sourceRefs.push('SubResource("TileSetAtlasSource_floor")');
  }

  if (opts.includeTerrain) {
    const tileLines: string[] = [];
    for (const cell of BLOB47_CELLS) {
      const key = `${cell.col}:${cell.row}/0`;
      tileLines.push(`${key} = 0`);
      tileLines.push(`${key}/terrain_set = 0`);
      tileLines.push(`${key}/terrain = 0`);
      for (const p of peeringLinesForMask(cell.mask)) {
        tileLines.push(`${key}/terrains_peering_bit/${p}`);
      }
      if (opts.terrainRole === 'solid') {
        tileLines.push(`${key}/occlusion_layer_0/polygon_0/polygon = SubResource("OccluderPolygon2D_full")`);
        tileLines.push(`${key}/physics_layer_0/polygon_0/points = PackedVector2Array(-32, -32, 32, -32, 32, 32, -32, 32)`);
      } else if (opts.terrainRole === 'pit') {
        tileLines.push(`${key}/physics_layer_0/polygon_0/points = PackedVector2Array(-32, -32, 32, -32, 32, 32, -32, 32)`);
      }
    }
    subBlocks.push(
      `[sub_resource type="TileSetAtlasSource" id="TileSetAtlasSource_terrain"]\n` +
        `resource_name = "AutoTile47"\n` +
        `texture = ${terrainTexRef}\n` +
        `texture_region_size = Vector2i(64, 64)\n` +
        tileLines.join('\n'),
    );
    sourceRefs.push('SubResource("TileSetAtlasSource_terrain")');
  }

  if (opts.includeWalls) {
    const tileLines: string[] = [];
    // Row 0: Top Caps (100% Physics + 100% Occlusion; col 5 South Cap y_sort_origin = 28)
    for (let c = 0; c < 8; c += 1) {
      const key = `${c}:0/0`;
      tileLines.push(`${key} = 0`);
      if (c === 5) tileLines.push(`${key}/y_sort_origin = 28`);
      tileLines.push(`${key}/occlusion_layer_0/polygon_0/polygon = SubResource("OccluderPolygon2D_full")`);
      tileLines.push(`${key}/physics_layer_0/polygon_0/points = PackedVector2Array(-32, -32, 32, -32, 32, 32, -32, 32)`);
    }
    // Row 1: Front Faces (65% top Physics -32..10, 100% Occlusion, y_sort_origin = 20)
    for (let c = 0; c < 8; c += 1) {
      const key = `${c}:1/0`;
      tileLines.push(`${key} = 0`);
      tileLines.push(`${key}/y_sort_origin = 20`);
      tileLines.push(`${key}/occlusion_layer_0/polygon_0/polygon = SubResource("OccluderPolygon2D_full")`);
      tileLines.push(`${key}/physics_layer_0/polygon_0/points = PackedVector2Array(-32, -32, 32, -32, 32, 10, -32, 10)`);
    }
    subBlocks.push(
      `[sub_resource type="TileSetAtlasSource" id="TileSetAtlasSource_walls"]\n` +
        `resource_name = "WallsOblique"\n` +
        `texture = ${wallsTexRef}\n` +
        `texture_region_size = Vector2i(64, 64)\n` +
        tileLines.join('\n'),
    );
    sourceRefs.push('SubResource("TileSetAtlasSource_walls")');
  }

  const terrainColor =
    opts.terrainRole === 'pit'
      ? 'Color(0.18, 0.24, 0.42, 1)'
      : opts.terrainRole === 'solid'
        ? 'Color(0.42, 0.32, 0.22, 1)'
        : 'Color(0.54, 0.11, 0.11, 1)';

  const resLines: string[] = [
    'tile_size = Vector2i(64, 64)',
    'occlusion_layer_0/light_mask = 1',
    'physics_layer_0/collision_layer = 16',
    'physics_layer_0/collision_mask = 0',
  ];
  if (opts.includeTerrain) {
    resLines.push('terrain_set_0/mode = 0');
    resLines.push(`terrain_set_0/terrain_0/name = "${terrainSlug}"`);
    resLines.push(`terrain_set_0/terrain_0/color = ${terrainColor}`);
  }
  sourceRefs.forEach((ref, i) => {
    resLines.push(`sources/${i} = ${ref}`);
  });

  const loadSteps = extLines.length + subBlocks.length;
  return (
    `[gd_resource type="TileSet" load_steps=${loadSteps} format=3]\n\n` +
    `${extLines.join('\n')}\n\n` +
    `${subBlocks.join('\n\n')}\n\n` +
    `[resource]\n` +
    `${resLines.join('\n')}\n`
  );
}

export function buildWorldGrungeShader(): string {
  return `shader_type canvas_item;

uniform sampler2D grunge_noise : repeat_enable, filter_linear;
uniform float noise_scale : hint_range(128.0, 4096.0) = 1024.0;
uniform float stain_strength : hint_range(0.0, 0.8) = 0.35;
uniform vec3 stain_tint : source_color = vec3(0.18, 0.14, 0.11);

varying vec2 world_pos;

void vertex() {
    world_pos = (MODEL_MATRIX * vec4(VERTEX, 0.0, 1.0)).xy;
}

void fragment() {
    vec4 base_tex = texture(TEXTURE, UV);
    float n1 = texture(grunge_noise, world_pos / noise_scale).r;
    float n2 = texture(grunge_noise, world_pos / (noise_scale * 0.37) + vec2(0.41, 0.19)).r;
    float grime = smoothstep(0.28, 0.78, n1 * 0.65 + n2 * 0.35);

    vec3 darkened = mix(base_tex.rgb, base_tex.rgb * stain_tint, grime * stain_strength);
    COLOR = vec4(darkened, base_tex.a);
}
`;
}

export function buildRoomTemplateTscn(
  floorSlug: string,
  setName: string,
  roomName: string,
  includeShader: boolean,
): string {
  const floor = sanitizeSlug(floorSlug, 'floor1');
  const set = sanitizeSlug(setName, 'f1_slums');
  const room = sanitizeSlug(roomName, 'room1');
  const rootName = room
    .split('_')
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join('') || 'RoomTemplate';

  const extLines = [
    `[ext_resource type="TileSet" path="res://assets/maps/${floor}/tilesets/${set}_tileset.tres" id="1_tileset"]`,
  ];
  const subBlocks: string[] = [];
  let floorMatLine = '';
  if (includeShader) {
    extLines.push(`[ext_resource type="Shader" path="res://shaders/world_grunge.gdshader" id="2_grunge"]`);
    subBlocks.push(
      `[sub_resource type="FastNoiseLite" id="FastNoiseLite_grunge"]\n` +
        `noise_type = 0\n` +
        `frequency = 0.012`,
    );
    subBlocks.push(
      `[sub_resource type="NoiseTexture2D" id="NoiseTexture2D_grunge"]\n` +
        `width = 512\n` +
        `height = 512\n` +
        `seamless = true\n` +
        `noise = SubResource("FastNoiseLite_grunge")`,
    );
    subBlocks.push(
      `[sub_resource type="ShaderMaterial" id="ShaderMaterial_grunge"]\n` +
        `shader = ExtResource("2_grunge")\n` +
        `shader_parameter/grunge_noise = SubResource("NoiseTexture2D_grunge")`,
    );
    floorMatLine = `\nmaterial = SubResource("ShaderMaterial_grunge")`;
  }

  const loadSteps = extLines.length + subBlocks.length;
  return (
    `[gd_scene load_steps=${loadSteps} format=3]\n\n` +
    `${extLines.join('\n')}\n\n` +
    `${subBlocks.length ? `${subBlocks.join('\n\n')}\n\n` : ''}` +
    `[node name="${rootName}" type="Node2D"]\n\n` +
    `[node name="FloorLayer" type="TileMapLayer" parent="."]${floorMatLine}\n` +
    `z_index = -10\n` +
    `tile_set = ExtResource("1_tileset")\n\n` +
    `[node name="PitLayer" type="TileMapLayer" parent="."]${floorMatLine}\n` +
    `z_index = -8\n` +
    `tile_set = ExtResource("1_tileset")\n\n` +
    `[node name="PathLayer" type="TileMapLayer" parent="."]${floorMatLine}\n` +
    `z_index = -6\n` +
    `tile_set = ExtResource("1_tileset")\n\n` +
    `[node name="DecalLayer" type="TileMapLayer" parent="."]${floorMatLine}\n` +
    `z_index = -4\n` +
    `tile_set = ExtResource("1_tileset")\n\n` +
    `[node name="WallLayer" type="TileMapLayer" parent="."]\n` +
    `y_sort_enabled = true\n` +
    `tile_set = ExtResource("1_tileset")\n\n` +
    `[node name="OverheadLayer" type="TileMapLayer" parent="."]\n` +
    `z_index = 20\n` +
    `tile_set = ExtResource("1_tileset")\n`
  );
}
