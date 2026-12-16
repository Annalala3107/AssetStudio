import type { SpriteSheetResponse } from '../api/client';

export interface ColorLockConfig {
  brightness: number; // -50 .. +50
  contrast: number; // -50 .. +50
  saturation: number; // -100 .. +50
  tintHex: string;
  tintStrength: number; // 0 .. 45 (%)
}

export const COLOR_PRESETS: Record<'none' | 'grimdark_ash' | 'blood_iron', ColorLockConfig> = {
  none: {
    brightness: 0,
    contrast: 0,
    saturation: 0,
    tintHex: '#4a3728',
    tintStrength: 0,
  },
  grimdark_ash: {
    brightness: -6,
    contrast: 14,
    saturation: -24,
    tintHex: '#3d352e',
    tintStrength: 14,
  },
  blood_iron: {
    brightness: -10,
    contrast: 22,
    saturation: -15,
    tintHex: '#5c1c1c',
    tintStrength: 12,
  },
};

function mapDirToGodotAnimName(dir: string): string {
  const d = dir.toUpperCase();
  if (d === 'S') return 'walk_down';
  if (d === 'N') return 'walk_up';
  if (d === 'E') return 'walk_right';
  if (d === 'W') return 'walk_left';
  if (d === 'SE') return 'walk_se';
  if (d === 'SW') return 'walk_sw';
  if (d === 'NE') return 'walk_ne';
  if (d === 'NW') return 'walk_nw';
  return dir.toLowerCase();
}

export function buildGodotSpriteFramesTres(
  sheetSlug: string,
  meta: SpriteSheetResponse['metadata'],
  fps: number,
  resFolder = 'res://assets/overworld',
): string {
  const safeSlug = sheetSlug.trim().replace(/[^a-zA-Z0-9_-]+/g, '_') || 'sprite_sheet';
  const fw = meta.frame_width;
  const fh = meta.frame_height;
  const rows = meta.rows;
  const cols = meta.cols;

  const subResources: string[] = [];
  const animBlocks: string[] = [];

  for (let r = 0; r < rows; r += 1) {
    const dirName = meta.directions[r] || `row_${r}`;
    const animName = mapDirToGodotAnimName(dirName);
    const frameRefs: string[] = [];

    for (let c = 0; c < cols; c += 1) {
      const id = `AtlasTexture_${r}_${c}`;
      subResources.push(
        `[sub_resource type="AtlasTexture" id="${id}"]`,
        `atlas = ExtResource("1_atlas")`,
        `region = Rect2(${c * fw}, ${r * fh}, ${fw}, ${fh})`,
        '',
      );
      frameRefs.push(
        `{\n"duration": 1.0,\n"texture": SubResource("${id}")\n}`,
      );
    }

    animBlocks.push(
      `{\n"frames": [${frameRefs.join(', ')}],\n"loop": true,\n"name": &"${animName}",\n"speed": ${Number(fps).toFixed(1)}\n}`,
    );
  }

  const totalSteps = 1 + rows * cols + 1;
  return [
    `[gd_resource type="SpriteFrames" load_steps=${totalSteps} format=3]`,
    '',
    `[ext_resource type="Texture2D" path="${resFolder}/${safeSlug}.png" id="1_atlas"]`,
    '',
    ...subResources,
    '[resource]',
    `animations = [${animBlocks.join(', ')}]`,
    '',
  ].join('\n');
}

export function buildGodotStyleBoxNinePatchTres(
  textureSlug: string,
  margins: { left: number; top: number; right: number; bottom: number },
  resFolder = 'res://assets/ui',
): string {
  const safeSlug = textureSlug.trim().replace(/[^a-zA-Z0-9_-]+/g, '_') || 'ui_frame';
  return [
    '[gd_resource type="StyleBoxTexture" load_steps=2 format=3]',
    '',
    `[ext_resource type="Texture2D" path="${resFolder}/${safeSlug}.png" id="1_tex"]`,
    '',
    '[resource]',
    'texture = ExtResource("1_tex")',
    `texture_margin_left = ${Math.max(0, Math.round(margins.left))}.0`,
    `texture_margin_top = ${Math.max(0, Math.round(margins.top))}.0`,
    `texture_margin_right = ${Math.max(0, Math.round(margins.right))}.0`,
    `texture_margin_bottom = ${Math.max(0, Math.round(margins.bottom))}.0`,
    `content_margin_left = ${Math.max(4, Math.round(margins.left * 0.8))}.0`,
    `content_margin_top = ${Math.max(4, Math.round(margins.top * 0.8))}.0`,
    `content_margin_right = ${Math.max(4, Math.round(margins.right * 0.8))}.0`,
    `content_margin_bottom = ${Math.max(4, Math.round(margins.bottom * 0.8))}.0`,
    '',
  ].join('\n');
}

function hexToRgb(hex: string): [number, number, number] {
  const c = hex.trim().replace(/^#/, '');
  const full = c.length === 3 ? c.split('').map((ch) => ch + ch).join('') : c;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return [74, 55, 40];
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

export function applyColorFilterToCanvas(
  src: HTMLCanvasElement,
  cfg: ColorLockConfig,
): HTMLCanvasElement {
  const w = src.width;
  const h = src.height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d')!;
  ctx.drawImage(src, 0, 0);

  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;
  const brightShift = (cfg.brightness / 100) * 255;
  const contrastFactor = Math.max(0.1, 1 + cfg.contrast / 100);
  const satFactor = Math.max(0, 1 + cfg.saturation / 100);
  const tintMix = Math.max(0, Math.min(0.6, cfg.tintStrength / 100));
  const [tr, tg, tb] = hexToRgb(cfg.tintHex);

  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    let r = d[i];
    let g = d[i + 1];
    let b = d[i + 2];

    // Brightness + Contrast
    r = (r + brightShift - 128) * contrastFactor + 128;
    g = (g + brightShift - 128) * contrastFactor + 128;
    b = (b + brightShift - 128) * contrastFactor + 128;

    // Saturation
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    r = luma + (r - luma) * satFactor;
    g = luma + (g - luma) * satFactor;
    b = luma + (b - luma) * satFactor;

    // Palette Tint blend
    if (tintMix > 0) {
      r = r * (1 - tintMix) + tr * tintMix;
      g = g * (1 - tintMix) + tg * tintMix;
      b = b * (1 - tintMix) + tb * tintMix;
    }

    d[i] = Math.max(0, Math.min(255, Math.round(r)));
    d[i + 1] = Math.max(0, Math.min(255, Math.round(g)));
    d[i + 2] = Math.max(0, Math.min(255, Math.round(b)));
  }

  ctx.putImageData(imgData, 0, 0);
  return out;
}

export function autoTrimAndCenterCanvas(
  src: HTMLCanvasElement,
  targetSize: number | null,
  pixelArt = false,
): HTMLCanvasElement {
  const w = src.width;
  const h = src.height;
  const data = src.getContext('2d')!.getImageData(0, 0, w, h).data;

  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (data[(y * w + x) * 4 + 3] > 15) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }

  if (x1 < 0) return src;
  const cw = x1 - x0 + 1;
  const ch = y1 - y0 + 1;

  if (!targetSize || targetSize <= 0) {
    const trimmed = document.createElement('canvas');
    trimmed.width = cw;
    trimmed.height = ch;
    trimmed.getContext('2d')!.drawImage(src, x0, y0, cw, ch, 0, 0, cw, ch);
    return trimmed;
  }

  const pad = Math.max(2, Math.round(targetSize * 0.04));
  const maxInner = Math.max(1, targetSize - pad * 2);
  const scale = Math.min(maxInner / cw, maxInner / ch);
  const dw = Math.max(1, Math.round(cw * scale));
  const dh = Math.max(1, Math.round(ch * scale));

  const out = document.createElement('canvas');
  out.width = targetSize;
  out.height = targetSize;
  const octx = out.getContext('2d')!;
  if (pixelArt) octx.imageSmoothingEnabled = false;
  octx.drawImage(
    src,
    x0,
    y0,
    cw,
    ch,
    Math.floor((targetSize - dw) / 2),
    Math.floor((targetSize - dh) / 2),
    dw,
    dh,
  );
  return out;
}
