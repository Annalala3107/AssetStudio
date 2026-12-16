import { useEffect, useState } from 'react';
import { Upload, Play, Pause, Download, FolderOutput, Grid2x2 } from 'lucide-react';
import {
  api,
  downloadBase64File,
  getEngineMode,
  readFileAsDataUrl,
  SpriteSheetResponse,
  stripDataUrl,
  toDataUrl,
} from '../api/client';
import {
  base64ToUint8Array,
  GodotDirHandle,
  isFsAccessSupported,
  writeFilesToGodotDir,
} from '../utils/godotFs';
import { LucianFileUpload } from './lucian/LucianFileUpload';
import { LucianStretchySwitch } from './lucian/LucianStretchySwitch';
import { loadWorkspaceKey, saveWorkspaceKey } from '../utils/workspaceStore';
import type { ToastKind } from './lucian/LucianToastStack';

interface Props {
  sourceImage: string | null;
  assetName: string;
  godotDir: string;
  godotDirHandle: GodotDirHandle | null;
  onEnsureGodotDir: () => Promise<GodotDirHandle | null>;
  onNotify: (kind: ToastKind, title: string, subtitle?: string) => void;
  onImageLoaded: (dataUrl: string, name: string) => void;
}

export default function SpriteSheetTab({
  sourceImage,
  assetName,
  godotDir,
  godotDirHandle,
  onEnsureGodotDir,
  onNotify,
  onImageLoaded,
}: Props) {
  const [cols, setCols] = useState(4);
  const [rows, setRows] = useState(2);
  const [useChroma, setUseChroma] = useState(true);
  const [chromaHex, setChromaHex] = useState('#FF00FF');
  const [tolerance, setTolerance] = useState(45);
  const [alignFoot, setAlignFoot] = useState(true);
  const [cellSize, setCellSize] = useState<string>('');
  const [mirrorMode, setMirrorMode] = useState<'none' | '5to8' | '3to4'>('none');

  const [result, setResult] = useState<SpriteSheetResponse | null>(null);
  const [busy, setBusy] = useState(false);

  const [playing, setPlaying] = useState(true);
  const [fps, setFps] = useState(8);
  const [activeRow, setActiveRow] = useState(0);
  const [frameIdx, setFrameIdx] = useState(0);
  const [savePath, setSavePath] = useState(`${godotDir}\\overworld\\${assetName || 'sheet'}.png`);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadWorkspaceKey<{
      cols: number;
      rows: number;
      useChroma: boolean;
      chromaHex: string;
      tolerance: number;
      alignFoot: boolean;
      cellSize: string;
      mirrorMode: 'none' | '5to8' | '3to4';
      fps: number;
    }>('sheet').then((saved) => {
      if (cancelled) return;
      if (saved) {
        if (typeof saved.cols === 'number') setCols(saved.cols);
        if (typeof saved.rows === 'number') setRows(saved.rows);
        if (typeof saved.useChroma === 'boolean') setUseChroma(saved.useChroma);
        if (saved.chromaHex) setChromaHex(saved.chromaHex);
        if (typeof saved.tolerance === 'number') setTolerance(saved.tolerance);
        if (typeof saved.alignFoot === 'boolean') setAlignFoot(saved.alignFoot);
        if (typeof saved.cellSize === 'string') setCellSize(saved.cellSize);
        if (saved.mirrorMode) setMirrorMode(saved.mirrorMode);
        if (typeof saved.fps === 'number') setFps(saved.fps);
      }
      setHydrated(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const t = window.setTimeout(() => {
      saveWorkspaceKey('sheet', {
        cols,
        rows,
        useChroma,
        chromaHex,
        tolerance,
        alignFoot,
        cellSize,
        mirrorMode,
        fps,
      });
    }, 350);
    return () => window.clearTimeout(t);
  }, [hydrated, cols, rows, useChroma, chromaHex, tolerance, alignFoot, cellSize, mirrorMode, fps]);

  useEffect(() => {
    setSavePath(`${godotDir}\\overworld\\${assetName || 'sheet'}.png`);
  }, [godotDir, assetName]);

  useEffect(() => {
    if (!result || !playing) return;
    const row = result.frames[activeRow];
    if (!row || row.length === 0) return;
    const iv = setInterval(() => {
      setFrameIdx((i) => (i + 1) % row.length);
    }, Math.max(40, Math.round(1000 / fps)));
    return () => clearInterval(iv);
  }, [result, playing, fps, activeRow]);

  const applyPreset = (c: number, r: number, m: 'none' | '5to8' | '3to4', label: string) => {
    setCols(c);
    setRows(r);
    setMirrorMode(m);
    onNotify('info', `Đã áp dụng preset ${label}`, `${c}×${r} · mirror=${m}`);
  };

  const handleFile = async (file: File) => {
    const dataUrl = await readFileAsDataUrl(file);
    onImageLoaded(dataUrl, file.name.replace(/\.[^.]+$/, ''));
    setResult(null);
    onNotify('ok', 'Đã nạp Sprite Sheet', file.name);
  };

  const handleProcess = async () => {
    if (!sourceImage) return;
    setBusy(true);
    try {
      const res = await api.sliceSpritesheet({
        image_base64: stripDataUrl(sourceImage),
        cols,
        rows,
        chroma_hex: useChroma ? chromaHex : null,
        tolerance,
        despill: 0.7,
        align_foot: alignFoot,
        cell_size: cellSize ? Number(cellSize) : null,
        mirror_mode: mirrorMode,
      });
      setResult(res);
      setActiveRow(0);
      setFrameIdx(0);
      setFps(res.metadata.recommended_fps);
      onNotify(
        'ok',
        `Đã lắp sheet ${res.metadata.cols}×${res.metadata.rows}`,
        `${res.metadata.frame_width}×${res.metadata.frame_height}px / frame`,
      );
    } catch (e) {
      onNotify('err', 'Lỗi cắt Sprite Sheet', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async () => {
    if (!result) return;
    try {
      const slug = (assetName || 'sheet').trim().replace(/[^a-zA-Z0-9_-]+/g, '_');
      if (godotDirHandle || (getEngineMode() === 'browser' && isFsAccessSupported())) {
        const dir = godotDirHandle ?? (await onEnsureGodotDir());
        if (!dir) return;
        const rel = await writeFilesToGodotDir(dir, ['overworld'], [
          { name: `${slug}.png`, data: base64ToUint8Array(result.sheet_base64) },
          { name: `${slug}_meta.json`, data: JSON.stringify(result.metadata, null, 2) },
        ]);
        onNotify('ok', `Đã ghi ${slug}.png + meta.json`, rel);
        return;
      }
      const res = await api.saveToDisk({
        image_base64: result.sheet_base64,
        target_path: savePath,
      });
      onNotify('ok', 'Đã lưu Sprite Sheet', res.saved_path);
    } catch (e) {
      onNotify('err', 'Không lưu được vào Godot', e instanceof Error ? e.message : String(e));
    }
  };

  const handleDownloadMeta = () => {
    if (!result) return;
    const blob = new Blob([JSON.stringify(result.metadata, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${assetName || 'sheet'}_meta.json`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('ok', 'Đã tải JSON Metadata');
  };

  const currentFrames = result?.frames[activeRow] || [];
  const currentFrameB64 = currentFrames[frameIdx % Math.max(1, currentFrames.length)];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Left Controls */}
      <div className="lg:col-span-4 studio-panel p-4 space-y-3.5">
        <div className="flex items-center justify-between">
          <div className="text-sm font-bold flex items-center gap-2">
            <Grid2x2 className="w-4 h-4 studio-accent-text" /> Lưới &amp; Auto-Mirror
          </div>
          <label className="studio-btn-secondary px-2.5 py-1 text-xs flex items-center gap-1 cursor-pointer">
            <Upload className="w-3 h-3" /> Mở sheet
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFile(f);
                e.target.value = '';
              }}
            />
          </label>
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button
            onClick={() => applyPreset(4, 2, 'none', '2×4')}
            className="studio-btn-secondary px-2.5 py-1 text-[11px]"
          >
            2×4 (NB3 8-frame)
          </button>
          <button
            onClick={() => applyPreset(5, 1, '5to8', '1×5')}
            className="studio-btn-secondary px-2.5 py-1 text-[11px]"
          >
            1×5 (5→8 Hướng)
          </button>
          <button
            onClick={() => applyPreset(4, 4, 'none', '4×4')}
            className="studio-btn-secondary px-2.5 py-1 text-[11px]"
          >
            4×4 (Icons)
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="studio-label block mb-1">Số cột (Cols)</label>
            <input
              type="number"
              min={1}
              max={32}
              value={cols}
              onChange={(e) => setCols(Math.max(1, Number(e.target.value)))}
              className="studio-input w-full px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="studio-label block mb-1">Số hàng (Rows)</label>
            <input
              type="number"
              min={1}
              max={32}
              value={rows}
              onChange={(e) => setRows(Math.max(1, Number(e.target.value)))}
              className="studio-input w-full px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div className="pt-2 border-t space-y-2" style={{ borderColor: 'var(--ux-line)' }}>
          <LucianStretchySwitch
            checked={useChroma}
            onChange={setUseChroma}
            label="Tách nền Chroma trước khi cắt"
            hintOff="Giữ nguyên nền ảnh"
            hintOn={`Tự lọc nền ${chromaHex}`}
          />
          {useChroma && (
            <div className="flex items-center gap-2 studio-card-soft p-2">
              <input
                type="text"
                value={chromaHex}
                onChange={(e) => setChromaHex(e.target.value)}
                className="studio-input px-2 py-1 text-xs font-mono w-24"
              />
              <span className="text-[11px] studio-muted">Tol {tolerance}</span>
              <input
                type="range"
                min={5}
                max={120}
                value={tolerance}
                onChange={(e) => setTolerance(Number(e.target.value))}
                className="flex-1 studio-range"
              />
            </div>
          )}
          <LucianStretchySwitch
            checked={alignFoot}
            onChange={setAlignFoot}
            label="Căn chỉnh đáy chân đồng đều"
            hintOff="Căn giữa ô"
            hintOn="Foot Planting chuẩn"
          />
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="studio-label block mb-1">Auto-Mirror</label>
            <select
              value={mirrorMode}
              onChange={(e) => setMirrorMode(e.target.value as 'none' | '5to8' | '3to4')}
              className="studio-input w-full px-2.5 py-2 text-xs"
            >
              <option value="none">Không lật</option>
              <option value="5to8">5-Dir → 8-Dir</option>
              <option value="3to4">3-Dir → 4-Dir</option>
            </select>
          </div>
          <div>
            <label className="studio-label block mb-1">Cỡ cell (tuỳ chọn)</label>
            <input
              type="number"
              placeholder="Tự động"
              value={cellSize}
              onChange={(e) => setCellSize(e.target.value)}
              className="studio-input w-full px-2.5 py-2 text-xs"
            />
          </div>
        </div>

        <button
          onClick={handleProcess}
          disabled={!sourceImage || busy}
          className="studio-btn-primary w-full py-2.5 text-xs"
        >
          {busy ? 'Đang cắt & lắp ghép...' : 'Cắt Lưới & Lắp Sheet'}
        </button>

        {result && (
          <div className="pt-3 border-t space-y-2" style={{ borderColor: 'var(--ux-line)' }}>
            <input
              type="text"
              value={savePath}
              onChange={(e) => setSavePath(e.target.value)}
              className="studio-input w-full px-2.5 py-1.5 text-[11px] font-mono"
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => downloadBase64File(result.sheet_base64, `${assetName || 'sheet'}.png`)}
                className="studio-btn-primary py-2 text-xs flex items-center justify-center gap-1"
              >
                <Download className="w-3.5 h-3.5" /> PNG Sheet
              </button>
              <button
                onClick={handleDownloadMeta}
                className="studio-btn-secondary py-2 text-xs flex items-center justify-center gap-1"
              >
                <Download className="w-3.5 h-3.5" /> JSON Meta
              </button>
            </div>
            <button
              onClick={handleSave}
              className="studio-btn-secondary w-full py-2 text-xs flex items-center justify-center gap-1.5"
            >
              <FolderOutput className="w-3.5 h-3.5" aria-hidden={true} />{' '}
              {godotDirHandle ? 'Ghi thẳng overworld/ Godot' : 'Lưu thẳng sang Godot'}
            </button>
          </div>
        )}
      </div>

      {/* Right Preview Area */}
      <div className="lg:col-span-8 space-y-4">
        <div className="studio-panel p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="text-xs font-bold uppercase tracking-wider">
              Ảnh gốc + Đường cắt lưới ({cols}×{rows})
            </div>
          </div>
          <div
            className="checkerboard rounded-2xl border p-3 flex items-center justify-center min-h-[260px]"
            style={{ borderColor: 'var(--ux-line)' }}
          >
            {!sourceImage ? (
              <LucianFileUpload
                onFileSelected={handleFile}
                title="Kéo thả Sprite Sheet vào đây"
                subtitle="hoặc chọn file PNG từ máy"
              />
            ) : (
              <div className="relative inline-block">
                <img src={sourceImage} alt="Source sheet" className="max-h-64 block rounded" />
                <div
                  className="absolute inset-0 pointer-events-none grid"
                  style={{
                    gridTemplateColumns: `repeat(${cols}, 1fr)`,
                    gridTemplateRows: `repeat(${rows}, 1fr)`,
                  }}
                >
                  {Array.from({ length: cols * rows }).map((_, i) => (
                    <div
                      key={i}
                      style={{ border: '1px solid color-mix(in srgb, var(--ux-accent) 75%, transparent)' }}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {result && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="studio-panel p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold uppercase tracking-wider studio-accent-text">
                  Xem trước hoạt ảnh
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => {
                      if (!currentFrameB64) return;
                      const dirName = result.metadata.directions[activeRow] || `row${activeRow}`;
                      const fi = (frameIdx % Math.max(1, currentFrames.length)) + 1;
                      downloadBase64File(
                        currentFrameB64,
                        `${assetName || 'sprite'}_${dirName}_f${fi}.png`,
                      );
                      onNotify('ok', 'Đã tải PNG Frame!', `${dirName} · frame ${fi}`);
                    }}
                    disabled={!currentFrameB64}
                    aria-label="Tải PNG Frame hiện tại"
                    className="studio-btn-secondary px-2.5 py-1 text-xs flex items-center gap-1"
                  >
                    <Download className="w-3 h-3" aria-hidden={true} /> PNG Frame
                  </button>
                  <button
                    onClick={() => setPlaying((p) => !p)}
                    aria-label={playing ? 'Tạm dừng hoạt ảnh' : 'Chạy hoạt ảnh'}
                    className="studio-btn-secondary px-2.5 py-1 text-xs flex items-center gap-1"
                  >
                    {playing ? <Pause className="w-3 h-3" aria-hidden={true} /> : <Play className="w-3 h-3" aria-hidden={true} />}
                    {playing ? 'Dừng' : 'Chạy'}
                  </button>
                </div>
              </div>
              <div
                className="checkerboard rounded-xl h-44 flex items-center justify-center border"
                style={{ borderColor: 'var(--ux-line)' }}
              >
                {currentFrameB64 && (
                  <img
                    src={toDataUrl(currentFrameB64)}
                    alt="Anim frame"
                    className="h-36 object-contain"
                    style={{ imageRendering: result.metadata.frame_width <= 128 ? 'pixelated' : 'auto' }}
                  />
                )}
              </div>
              <div className="flex items-center gap-2 text-xs studio-muted">
                <span>FPS ({fps})</span>
                <input
                  type="range"
                  min={1}
                  max={24}
                  value={fps}
                  onChange={(e) => setFps(Number(e.target.value))}
                  className="flex-1 studio-range"
                />
                <span className="font-mono font-semibold" style={{ color: 'var(--ux-ink)' }}>
                  {(frameIdx % Math.max(1, currentFrames.length)) + 1}/{currentFrames.length}
                </span>
              </div>
              {result.metadata.rows > 1 && (
                <div className="flex flex-wrap gap-1.5">
                  {result.metadata.directions.map((d, idx) => (
                    <button
                      key={`${d}-${idx}`}
                      onClick={() => {
                        setActiveRow(idx);
                        setFrameIdx(0);
                      }}
                      className={
                        activeRow === idx
                          ? 'studio-btn-primary px-2.5 py-0.5 text-[11px] font-mono'
                          : 'studio-btn-secondary px-2.5 py-0.5 text-[11px] font-mono'
                      }
                    >
                      {d}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="studio-panel p-4 space-y-2.5">
              <div className="text-xs font-bold uppercase tracking-wider">
                Sheet đã lắp ({result.metadata.sheet_width}×{result.metadata.sheet_height}px)
              </div>
              <div
                className="checkerboard rounded-xl h-52 overflow-auto p-2 border flex items-center justify-center"
                style={{ borderColor: 'var(--ux-line)' }}
              >
                <img
                  src={toDataUrl(result.sheet_base64)}
                  alt="Assembled sheet"
                  className="max-h-full max-w-full object-contain"
                  style={{ imageRendering: result.metadata.frame_width <= 128 ? 'pixelated' : 'auto' }}
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
