export interface Point2D {
  x: number;
  y: number;
}

/**
 * Compute Sobel edge gradient magnitude per pixel with alpha border boost
 * so Magnetic Lasso snaps crisply to both color edges and transparent silhouettes.
 */
export function computeEdgeGradientMap(imgData: ImageData): Float32Array {
  const { width: w, height: h, data } = imgData;
  const n = w * h;
  const luma = new Float32Array(n);
  const alpha = new Float32Array(n);

  for (let i = 0; i < n; i += 1) {
    const o = i * 4;
    const a = data[o + 3] / 255;
    alpha[i] = a;
    luma[i] = (0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2]) * a;
  }

  const grad = new Float32Array(n);
  for (let y = 1; y < h - 1; y += 1) {
    const r0 = (y - 1) * w;
    const r1 = y * w;
    const r2 = (y + 1) * w;
    for (let x = 1; x < w - 1; x += 1) {
      const gx =
        -luma[r0 + x - 1] +
        luma[r0 + x + 1] -
        2 * luma[r1 + x - 1] +
        2 * luma[r1 + x + 1] -
        luma[r2 + x - 1] +
        luma[r2 + x + 1];
      const gy =
        -luma[r0 + x - 1] -
        2 * luma[r0 + x] -
        luma[r0 + x + 1] +
        luma[r2 + x - 1] +
        2 * luma[r2 + x] +
        luma[r2 + x + 1];

      const agx =
        -alpha[r0 + x - 1] +
        alpha[r0 + x + 1] -
        2 * alpha[r1 + x - 1] +
        2 * alpha[r1 + x + 1] -
        alpha[r2 + x - 1] +
        alpha[r2 + x + 1];
      const agy =
        -alpha[r0 + x - 1] -
        2 * alpha[r0 + x] -
        alpha[r0 + x + 1] +
        alpha[r2 + x - 1] +
        2 * alpha[r2 + x] +
        alpha[r2 + x + 1];

      const lumaMag = Math.hypot(gx, gy);
      const alphaMag = Math.hypot(agx, agy) * 260;
      grad[r1 + x] = lumaMag + alphaMag;
    }
  }
  return grad;
}

/**
 * Snap cursor point to the strongest gradient edge inside `radius`, gently weighted toward proximity.
 */
export function snapToStrongestEdge(
  grad: Float32Array,
  w: number,
  h: number,
  cx: number,
  cy: number,
  radius = 12,
): Point2D {
  const ix = Math.round(cx);
  const iy = Math.round(cy);
  const x0 = Math.max(1, ix - radius);
  const x1 = Math.min(w - 2, ix + radius);
  const y0 = Math.max(1, iy - radius);
  const y1 = Math.min(h - 2, iy + radius);

  let bestX = Math.max(0, Math.min(w - 1, ix));
  let bestY = Math.max(0, Math.min(h - 1, iy));
  let bestScore = 24; // minimum threshold so flat areas stay at cursor

  for (let y = y0; y <= y1; y += 1) {
    const dy = y - cy;
    const row = y * w;
    for (let x = x0; x <= x1; x += 1) {
      const dx = x - cx;
      const dist = Math.hypot(dx, dy);
      if (dist > radius) continue;
      const g = grad[row + x];
      const score = g * (1 - 0.35 * (dist / radius));
      if (score > bestScore) {
        bestScore = score;
        bestX = x;
        bestY = y;
      }
    }
  }
  return { x: bestX, y: bestY };
}

/**
 * Iterative typed-array BFS Magic Wand flood-fill comparing RGBA distance to seed pixel.
 */
export function magicWandMask(
  imgData: ImageData,
  startX: number,
  startY: number,
  tolerance: number,
): Uint8Array {
  const { width: w, height: h, data } = imgData;
  const n = w * h;
  const mask = new Uint8Array(n);
  const sx = Math.max(0, Math.min(w - 1, Math.round(startX)));
  const sy = Math.max(0, Math.min(h - 1, Math.round(startY)));
  const seedIdx = sy * w + sx;
  const so = seedIdx * 4;
  const sr = data[so];
  const sg = data[so + 1];
  const sb = data[so + 2];
  const sa = data[so + 3];
  const tolSq = Math.pow(Math.max(0, tolerance) * 1.45, 2);

  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;

  visited[seedIdx] = 1;
  mask[seedIdx] = 1;
  queue[tail] = seedIdx;
  tail += 1;

  while (head < tail) {
    const idx = queue[head];
    head += 1;
    const x = idx % w;
    const y = (idx - x) / w;

    const tryPush = (ni: number) => {
      if (visited[ni]) return;
      visited[ni] = 1;
      const o = ni * 4;
      const dr = data[o] - sr;
      const dg = data[o + 1] - sg;
      const db = data[o + 2] - sb;
      const da = data[o + 3] - sa;
      if (dr * dr + dg * dg + db * db + da * da <= tolSq) {
        mask[ni] = 1;
        queue[tail] = ni;
        tail += 1;
      }
    };

    if (x > 0) tryPush(idx - 1);
    if (x < w - 1) tryPush(idx + 1);
    if (y > 0) tryPush(idx - w);
    if (y < h - 1) tryPush(idx + w);
  }
  return mask;
}

export function rasterizePolygonToCanvas(
  ctx: CanvasRenderingContext2D,
  points: Point2D[],
  mode: 'add' | 'subtract',
  fillStyle: string,
): void {
  if (points.length < 3) return;
  ctx.save();
  ctx.globalCompositeOperation = mode === 'subtract' ? 'destination-out' : 'source-over';
  ctx.fillStyle = mode === 'subtract' ? '#000' : fillStyle;
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i += 1) {
    ctx.lineTo(points[i].x, points[i].y);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function applyMaskArrayToCanvas(
  ctx: CanvasRenderingContext2D,
  mask: Uint8Array,
  w: number,
  h: number,
  mode: 'add' | 'subtract',
  rgb: [number, number, number],
): void {
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;
  const n = w * h;
  if (mode === 'subtract') {
    for (let i = 0; i < n; i += 1) {
      if (mask[i]) d[i * 4 + 3] = 0;
    }
  } else {
    const [r, g, b] = rgb;
    for (let i = 0; i < n; i += 1) {
      if (mask[i]) {
        const o = i * 4;
        d[o] = r;
        d[o + 1] = g;
        d[o + 2] = b;
        d[o + 3] = 255;
      }
    }
  }
  ctx.putImageData(imgData, 0, 0);
}
