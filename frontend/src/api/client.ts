import {
  browserGeneratePrompt,
  browserRemoveBgAi,
  browserRemoveBgChroma,
  browserRemoveWatermark,
  browserRigAutoSegment,
  browserRigExport,
  browserSliceSpritesheet,
} from '../engine/browserEngine';

export type EngineMode = 'local' | 'browser';

export interface HealthInfo {
  status: string;
  rembg_available: boolean;
  supported_ai_models: string[];
  default_godot_dir: string;
  default_exports_dir: string;
  godot_dir_exists: boolean;
  engine_mode: EngineMode;
}

export interface PromptRequest {
  pipeline: 'vet_nut_gothic' | 'nb3_pixel';
  asset_type: string;
  subject: string;
  gear: string;
  palette: string;
  archetype: 'chibi_32' | 'cozy_48' | 'studio_64' | 'heroic_128';
  perspective: 'iso8' | 'topdown4';
  direction: 'S' | 'SE' | 'E' | 'NE' | 'N';
  nb3_step: 'ref1_character' | 'single_shot_2x4';
  style_hint: string;
}

export interface PromptResponse {
  pipeline: string;
  prompt: string;
  negative_notes: string;
  aspect_ratio: string;
  bg_color: string;
  checklist: string[];
}

export interface ImageResponse {
  image_base64: string;
  width: number;
  height: number;
}

export type RigPresetId = 'enemy_6' | 'character_5' | 'party_back_5';
export type StumpStyle = 'dark_shadow' | 'dried_blood';

export interface AutoSegmentResponse {
  preset: RigPresetId;
  canvas_size: [number, number];
  bbox: [number, number, number, number];
  masks: Record<string, string>;
  pivots: Record<string, [number, number]>;
  pixel_counts: Record<string, number>;
}

export interface RigExtraMeta {
  display_name?: string;
  dismember_mode?: 'SEVER' | 'CRIPPLE' | 'ARMOR_BREAK';
  idle_preset?: 'heavy_breath' | 'lantern_sway' | 'twitch' | 'calm';
  gear_notes?: string;
  palette?: string;
}

export interface RigExportFileEntry {
  name: string;
  content: string;
  is_base64: boolean;
}

export interface RigExportResponse {
  rig_name: string;
  files: string[];
  file_entries?: RigExportFileEntry[];
  layout: Record<string, unknown>;
  written_path: string | null;
  zip_base64: string;
  zip_filename: string;
}

export interface SpriteSheetResponse {
  sheet_base64: string;
  frames: string[][];
  metadata: {
    cols: number;
    rows: number;
    frame_width: number;
    frame_height: number;
    sheet_width: number;
    sheet_height: number;
    directions: string[];
    mirror_mode: string;
    foot_aligned: boolean;
    recommended_fps: number;
  };
}

const API_BASE = '';
let engineMode: EngineMode = 'browser';

export function getEngineMode(): EngineMode {
  return engineMode;
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const err = await res.json();
      detail = err.detail || detail;
    } catch {
      // ignore parse failure
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: async (): Promise<HealthInfo> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
      const res = await fetch(`${API_BASE}/api/health`, { signal: controller.signal });
      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('application/json')) {
        const data = (await res.json()) as Omit<HealthInfo, 'engine_mode'>;
        if (data.status === 'ok') {
          engineMode = 'local';
          return { ...data, engine_mode: 'local' };
        }
      }
    } catch {
      // Fall back to pure browser engine (e.g. hosted on Vercel)
    } finally {
      clearTimeout(timer);
    }
    engineMode = 'browser';
    return {
      status: 'ok',
      rembg_available: true,
      supported_ai_models: ['imgly-browser-ai'],
      default_godot_dir: 'E:\\VetNut1000Nam_Godot\\assets',
      default_exports_dir: '',
      godot_dir_exists: false,
      engine_mode: 'browser',
    };
  },

  generatePrompt: async (req: PromptRequest) => {
    if (engineMode === 'local') return postJson<PromptResponse>('/api/prompt/generate', req);
    return browserGeneratePrompt(req);
  },

  removeBgAi: async (payload: {
    image_base64: string;
    model_name: string;
    alpha_matting: boolean;
    fg_threshold: number;
    bg_threshold: number;
    erode_size: number;
  }) => {
    if (engineMode === 'local') return postJson<ImageResponse>('/api/image/remove-bg-ai', payload);
    return browserRemoveBgAi(payload.image_base64);
  },

  removeBgChroma: async (payload: {
    image_base64: string;
    key_hex: string;
    tolerance: number;
    despill: number;
    border_flood: boolean;
  }) => {
    if (engineMode === 'local') return postJson<ImageResponse>('/api/image/remove-bg-chroma', payload);
    return browserRemoveBgChroma(payload);
  },

  removeWatermark: async (payload: {
    image_base64: string;
    mode: 'auto_gemini' | 'mask_inpaint';
    corner?: string;
    size_ratio?: number;
    mask_base64?: string | null;
    iterations?: number;
  }) => {
    if (engineMode === 'local') return postJson<ImageResponse>('/api/image/remove-watermark', payload);
    return browserRemoveWatermark(payload);
  },

  cropResize: (payload: {
    image_base64: string;
    crop_x?: number;
    crop_y?: number;
    crop_w?: number;
    crop_h?: number;
    target_w?: number;
    target_h?: number;
    pad_square?: boolean;
    pixel_art?: boolean;
  }) => postJson<ImageResponse>('/api/image/crop-resize', payload),

  saveToDisk: async (payload: { image_base64: string; target_path: string }) => {
    if (engineMode === 'browser') {
      throw new Error(
        'Lưu thẳng vào ổ đĩa chỉ hỗ trợ khi chạy local (start.bat). Trên Vercel hãy dùng nút Tải PNG / Tải ZIP!',
      );
    }
    return postJson<{ saved_path: string; width: number; height: number }>(
      '/api/image/save-to-disk',
      payload,
    );
  },

  rigAutoSegment: async (payload: { image_base64: string; preset: RigPresetId }) => {
    if (engineMode === 'local') return postJson<AutoSegmentResponse>('/api/rig/auto-segment', payload);
    return browserRigAutoSegment(payload);
  },

  rigExport: async (payload: {
    image_base64: string;
    masks: Record<string, string>;
    pivots: Record<string, [number, number]>;
    rig_name: string;
    preset: RigPresetId;
    same_canvas: boolean;
    stump_backing: boolean;
    generate_tres: boolean;
    export_dir: string | null;
    rig_meta?: RigExtraMeta;
    overlap_px?: number;
    stump_style?: StumpStyle;
  }) => {
    if (engineMode === 'local') return postJson<RigExportResponse>('/api/rig/export', payload);
    if (payload.export_dir) {
      throw new Error(
        'Xuất thẳng bằng đường dẫn đĩa chỉ hỗ trợ khi chạy local (start.bat). Trên Vercel hãy bấm Gắn thư mục Godot hoặc Tải ZIP!',
      );
    }
    return browserRigExport(payload);
  },

  sliceSpritesheet: async (payload: {
    image_base64: string;
    cols: number;
    rows: number;
    chroma_hex: string | null;
    tolerance: number;
    despill: number;
    align_foot: boolean;
    cell_size: number | null;
    mirror_mode: 'none' | '5to8' | '3to4';
    pixel_clean?: boolean;
    alpha_threshold?: number;
  }) => {
    if (engineMode === 'local') return postJson<SpriteSheetResponse>('/api/spritesheet/slice', payload);
    return browserSliceSpritesheet(payload);
  },
};

export function toDataUrl(b64: string): string {
  if (b64.startsWith('data:')) return b64;
  return `data:image/png;base64,${b64}`;
}

export function stripDataUrl(src: string): string {
  const idx = src.indexOf(',');
  return src.startsWith('data:') && idx >= 0 ? src.slice(idx + 1) : src;
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image'));
    img.src = src;
  });
}

export function downloadBase64File(b64: string, filename: string, mime = 'image/png'): void {
  const raw = stripDataUrl(b64);
  const bin = atob(raw);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
