import { useEffect, useState } from 'react';
import {
  Upload,
  Play,
  Pause,
  Download,
  FolderOutput,
  Grid2x2,
  ChevronLeft,
  ChevronRight,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  Layers,
  RotateCcw,
} from 'lucide-react';
import {
  api,
  downloadBase64File,
  getEngineMode,
  loadImageElement,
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
import { buildGodotSpriteFramesTres } from '../utils/godotExportHelpers';
import { LucianFileUpload } from './lucian/LucianFileUpload';
import { LucianStretchySwitch } from './lucian/LucianStretchySwitch';
import { LucianPillTabs } from './lucian/LucianPillTabs';
import { NinePatchPanel } from './NinePatchPanel';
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
  const [subMode, setSubMode] = useState<'sheet' | 'ninepatch'>('sheet');
  const [cols, setCols] = useState(4);
  const [rows, setRows] = useState(2);
  const [useChroma, setUseChroma] = useState(true);
  const [chromaHex, setChromaHex] = useState('#FF00FF');
  const [tolerance, setTolerance] = useState(45);
  const [alignFoot, setAlignFoot] = useState(true);
  const [pixelClean, setPixelClean] = useState(false);
  const [alphaThreshold, setAlphaThreshold] = useState(128);
  const [cellSize, setCellSize] = useState<string>('');
  const [mirrorMode, setMirrorMode] = useState<'none' | '5to8' | '3to4'>('none');

  const [result, setResult] = useState<SpriteSheetResponse | null>(null);
  const [busy, setBusy] = useState(false);

  const [playing, setPlaying] = useState(true);
  const [onionSkin, setOnionSkin] = useState(false);
  const [fps, setFps] = useState(8);
  const [activeRow, setActiveRow] = useState(0);
  const [frameIdx, setFrameIdx] = useState(0);
  const [frameOffsets, setFrameOffsets] = useState<Record<string, { dx: number; dy: number }>>({});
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
      pixelClean?: boolean;
      alphaThreshold?: number;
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
        if (typeof saved.pixelClean === 'boolean') setPixelClean(saved.pixelClean);
        if (typeof saved.alphaThreshold === 'number') setAlphaThreshold(saved.alphaThreshold);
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
        pixelClean,
        alphaThreshold,
        cellSize,
        mirrorMode,
        fps,
      });
    }, 350);
    return () => window.clearTimeout(t);
  }, [
    hydrated,
    cols,
    rows,
    useChroma,
    chromaHex,
    tolerance,
    alignFoot,
    pixelClean,
    alphaThreshold,
    cellSize,
    mirrorMode,
    fps,
  ]);

  useEffect(() => {
    setSavePath(`${godotDir}\\overworld\\${assetName || 'sheet'}.png`);
  }, [godotDir, assetName]);

  useEffect(() => {
    if (!result || !playing || subMode !== 'sheet') return;
    const row = result.frames[activeRow];
    if (!row || row.length === 0) return;
    const iv = setInterval(() => {
      setFrameIdx((i) => (i + 1) % row.length);
    }, Math.max(40, Math.round(1000 / fps)));
    return () => clearInterval(iv);
  }, [result, playing, fps, activeRow, subMode]);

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
    setFrameOffsets({});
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
        pixel_clean: pixelClean,
        alpha_threshold: alphaThreshold,
      });
      setResult(res);
      setFrameOffsets({});
      setActiveRow(0);
      setFrameIdx(0);
      setFps(res.metadata.recommended_fps);
      onNotify(
        'ok',
        `Đã lắp sheet ${res.metadata.cols}×${res.metadata.rows}`,
        `${res.metadata.frame_width}×${res.metadata.frame_height}px${pixelClean ? ' · Pixel Clean' : ''}`,
      );
    } catch (e) {
      onNotify('err', 'Lỗi cắt Sprite Sheet', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const buildFinalSheetBase64 = async (): Promise<string> => {
    if (!result) return '';
    const hasOffsets = Object.values(frameOffsets).some((o) => o.dx !== 0 || o.dy !== 0);
    if (!hasOffsets) return result.sheet_base64;

    const { cols: outCols, rows: outRows, frame_width: fw, frame_height: fh } = result.metadata;
    const canvas = document.createElement('canvas');
    canvas.width = outCols * fw;
    canvas.height = outRows * fh;
    const ctx = canvas.getContext('2d')!;
    if (pixelClean || fw <= 128) ctx.imageSmoothingEnabled = false;

    for (let r = 0; r < outRows; r += 1) {
      for (let c = 0; c < outCols; c += 1) {
        const b64 = result.frames[r]?.[c];
        if (!b64) continue;
        const off = frameOffsets[`${r}_${c}`] || { dx: 0, dy: 0 };
        const el = await loadImageElement(toDataUrl(b64));
        ctx.drawImage(el, c * fw + off.dx, r * fh + off.dy);
      }
    }
    return stripDataUrl(canvas.toDataURL('image/png'));
  };

  const handleDownloadSheetPng = async () => {
    if (!result) return;
    const finalB64 = await buildFinalSheetBase64();
    downloadBase64File(finalB64, `${assetName || 'sheet'}.png`);
    onNotify('ok', `Đã tải ${assetName || 'sheet'}.png`, 'Đã áp dụng các chỉnh lệch ±1px.');
  };

  const handleDownloadSpriteFramesTres = () => {
    if (!result) return;
    const slug = (assetName || 'sheet').trim().replace(/[^a-zA-Z0-9_-]+/g, '_');
    const tres = buildGodotSpriteFramesTres(slug, result.metadata, fps);
    const blob = new Blob([tres], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}_frames.tres`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('ok', `Đã tải ${slug}_frames.tres`, 'Kéo thẳng vào AnimatedSprite2D trong Godot!');
  };

  const handleSave = async () => {
    if (!result) return;
    try {
      const finalB64 = await buildFinalSheetBase64();
      const slug = (assetName || 'sheet').trim().replace(/[^a-zA-Z0-9_-]+/g, '_');
      if (godotDirHandle || (getEngineMode() === 'browser' && isFsAccessSupported())) {
        const dir = godotDirHandle ?? (await onEnsureGodotDir());
        if (!dir) return;
        const tres = buildGodotSpriteFramesTres(slug, result.metadata, fps);
        const rel = await writeFilesToGodotDir(dir, ['overworld'], [
          { name: `${slug}.png`, data: base64ToUint8Array(finalB64) },
          { name: `${slug}_meta.json`, data: JSON.stringify(result.metadata, null, 2) },
          { name: `${slug}_frames.tres`, data: tres },
        ]);
        onNotify('ok', `Đã ghi PNG + meta + SpriteFrames.tres`, rel);
        return;
      }
      const res = await api.saveToDisk({
        image_base64: finalB64,
        target_path: savePath,
      });
      onNotify('ok', 'Đã lưu Sprite Sheet', res.saved_path);
    } catch (e) {
      onNotify('err', 'Không lưu được vào Godot', e instanceof Error ? e.message : String(e));
    }
  };

  const handleDownloadMeta = () => {
    if (!result) return;
    const blob = new Blob([JSON.stringify({ ...result.metadata, frame_offsets: frameOffsets }, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${assetName || 'sheet'}_meta.json`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('ok', 'Đã tải JSON Metadata');
  };

  const currentFrames = result?.frames[activeRow] || [];
  const safeFrameIdx = currentFrames.length > 0 ? frameIdx % currentFrames.length : 0;
  const prevFrameIdx = currentFrames.length > 0 ? (safeFrameIdx - 1 + currentFrames.length) % currentFrames.length : 0;
  const currentFrameB64 = currentFrames[safeFrameIdx];
  const prevFrameB64 = currentFrames[prevFrameIdx];
  const curKey = `${activeRow}_${safeFrameIdx}`;
  const curOffset = frameOffsets[curKey] || { dx: 0, dy: 0 };

  const nudgeCurrent = (ddx: number, ddy: number) => {
    setPlaying(false);
    setFrameOffsets((prev) => {
      const old = prev[curKey] || { dx: 0, dy: 0 };
      return { ...prev, [curKey]: { dx: old.dx + ddx, dy: old.dy + ddy } };
    });
  };

  return (
    <div className="space-y-4">
      <div className="max-w-md">
        <LucianPillTabs
          compact
          ariaLabel="Chọn chế độ Sprite Sheet hoặc Khung UI 9-Patch"
          activeId={subMode}
          onChange={(id) => setSubMode(id as 'sheet' | 'ninepatch')}
          items={[
            { id: 'sheet', label: 'Sprite Sheet & 8-Dir' },
            { id: 'ninepatch', label: 'Khung UI 9-Patch' },
          ]}
        />
      </div>

      {subMode === 'ninepatch' ? (
        <NinePatchPanel
          sourceImage={sourceImage}
          assetName={assetName}
          godotDirHandle={godotDirHandle}
          onEnsureGodotDir={onEnsureGodotDir}
          onImageLoaded={onImageLoaded}
          onNotify={onNotify}
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left Controls */}
          <div className="lg:col-span-4 studio-panel p-4 space-y-3.5">
            <div className="flex items-center justify-between">
              <div className="text-sm font-bold flex items-center gap-2">
                <Grid2x2 className="w-4 h-4 studio-accent-text" aria-hidden={true} /> Lưới &amp; Auto-Mirror
              </div>
              <label className="studio-btn-secondary px-2.5 py-1 text-xs flex items-center gap-1 cursor-pointer">
                <Upload className="w-3 h-3" aria-hidden={true} /> Mở sheet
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
              <LucianStretchySwitch
                checked={pixelClean}
                onChange={setPixelClean}
                label="Làm sạch Pixel (Khử AA)"
                hintOff="Giữ nguyên alpha mềm"
                hintOn={`Nearest + Alpha ≥ ${alphaThreshold}`}
              />
              {pixelClean && (
                <div className="studio-card-soft px-2.5 py-1.5 text-[11px] studio-muted flex items-center gap-2">
                  <span>Ngưỡng α ({alphaThreshold})</span>
                  <input
                    type="range"
                    min={32}
                    max={224}
                    value={alphaThreshold}
                    onChange={(e) => setAlphaThreshold(Number(e.target.value))}
                    className="flex-1 studio-range"
                  />
                </div>
              )}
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
                <label className="studio-label block mb-1">Cỡ cell (Pixel Snap)</label>
                <input
                  type="number"
                  placeholder="Tự động (32/48/64)"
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
                    onClick={handleDownloadSheetPng}
                    className="studio-btn-primary py-2 text-xs flex items-center justify-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden={true} /> PNG Sheet
                  </button>
                  <button
                    onClick={handleDownloadSpriteFramesTres}
                    className="studio-btn-secondary py-2 text-xs flex items-center justify-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden={true} /> Frames .tres
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={handleDownloadMeta}
                    className="studio-btn-secondary py-2 text-xs flex items-center justify-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden={true} /> JSON Meta
                  </button>
                  <button
                    onClick={handleSave}
                    className="studio-btn-secondary py-2 text-xs flex items-center justify-center gap-1"
                  >
                    <FolderOutput className="w-3.5 h-3.5" aria-hidden={true} />{' '}
                    {godotDirHandle ? 'Ghi Godot' : 'Lưu Godot'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Right Preview Area */}
          <div className="lg:col-span-8 space-y-4">
            <div className="studio-panel p-4 space-y-2.5">
              <div className="text-xs font-bold uppercase tracking-wider">
                Ảnh gốc + Đường cắt lưới ({cols}×{rows})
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
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="text-xs font-bold uppercase tracking-wider studio-accent-text">
                      Xem trước &amp; Nudge ±1px
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => setOnionSkin((o) => !o)}
                        className={`${onionSkin ? 'studio-btn-primary' : 'studio-btn-secondary'} px-2 py-1 text-[10.5px] flex items-center gap-1`}
                        title="Hiện bóng mờ frame trước để căn bước chân"
                      >
                        <Layers className="w-3 h-3" aria-hidden={true} /> Onion
                      </button>
                      <button
                        onClick={() => {
                          if (!currentFrameB64) return;
                          const dirName = result.metadata.directions[activeRow] || `row${activeRow}`;
                          downloadBase64File(currentFrameB64, `${assetName || 'sprite'}_${dirName}_f${safeFrameIdx + 1}.png`);
                          onNotify('ok', 'Đã tải PNG Frame!', `${dirName} · frame ${safeFrameIdx + 1}`);
                        }}
                        disabled={!currentFrameB64}
                        aria-label="Tải PNG Frame hiện tại"
                        className="studio-btn-secondary px-2 py-1 text-[10.5px] flex items-center gap-1"
                      >
                        <Download className="w-3 h-3" aria-hidden={true} /> PNG
                      </button>
                      <button
                        onClick={() => setPlaying((p) => !p)}
                        className="studio-btn-secondary px-2 py-1 text-[10.5px] flex items-center gap-1"
                      >
                        {playing ? <Pause className="w-3 h-3" aria-hidden={true} /> : <Play className="w-3 h-3" aria-hidden={true} />}
                        {playing ? 'Dừng' : 'Chạy'}
                      </button>
                    </div>
                  </div>

                  {/* Viewport with Onion Skin */}
                  <div
                    className="relative checkerboard rounded-xl h-44 flex items-center justify-center border overflow-hidden"
                    style={{ borderColor: 'var(--ux-line)' }}
                  >
                    {onionSkin && prevFrameB64 && currentFrames.length > 1 && (
                      <img
                        src={toDataUrl(prevFrameB64)}
                        alt="Onion skin"
                        className="absolute h-36 object-contain pointer-events-none"
                        style={{
                          opacity: 0.3,
                          filter: 'sepia(1) hue-rotate(170deg) saturate(2.5)',
                          transform: `translate(${(frameOffsets[`${activeRow}_${prevFrameIdx}`]?.dx || 0) * 2}px, ${(frameOffsets[`${activeRow}_${prevFrameIdx}`]?.dy || 0) * 2}px)`,
                          imageRendering: result.metadata.frame_width <= 128 ? 'pixelated' : 'auto',
                        }}
                      />
                    )}
                    {currentFrameB64 && (
                      <img
                        src={toDataUrl(currentFrameB64)}
                        alt="Anim frame"
                        className="relative h-36 object-contain"
                        style={{
                          transform: `translate(${curOffset.dx * 2}px, ${curOffset.dy * 2}px)`,
                          imageRendering: result.metadata.frame_width <= 128 ? 'pixelated' : 'auto',
                        }}
                      />
                    )}
                  </div>

                  {/* Step & Nudge Controls */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => {
                          setPlaying(false);
                          setFrameIdx((i) => (i - 1 + currentFrames.length) % Math.max(1, currentFrames.length));
                        }}
                        aria-label="Frame trước"
                        className="studio-btn-secondary p-1"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" aria-hidden={true} />
                      </button>
                      <span className="font-mono font-bold px-1">
                        {safeFrameIdx + 1}/{currentFrames.length}
                      </span>
                      <button
                        onClick={() => {
                          setPlaying(false);
                          setFrameIdx((i) => (i + 1) % Math.max(1, currentFrames.length));
                        }}
                        aria-label="Frame tiếp"
                        className="studio-btn-secondary p-1"
                      >
                        <ChevronRight className="w-3.5 h-3.5" aria-hidden={true} />
                      </button>
                    </div>

                    <div className="flex items-center gap-1">
                      <button onClick={() => nudgeCurrent(-1, 0)} aria-label="Đẩy trái 1px" className="studio-btn-secondary p-1"><ArrowLeft className="w-3 h-3" /></button>
                      <button onClick={() => nudgeCurrent(0, -1)} aria-label="Đẩy lên 1px" className="studio-btn-secondary p-1"><ArrowUp className="w-3 h-3" /></button>
                      <button onClick={() => nudgeCurrent(0, 1)} aria-label="Đẩy xuống 1px" className="studio-btn-secondary p-1"><ArrowDown className="w-3 h-3" /></button>
                      <button onClick={() => nudgeCurrent(1, 0)} aria-label="Đẩy phải 1px" className="studio-btn-secondary p-1"><ArrowRight className="w-3 h-3" /></button>
                      <span className="font-mono studio-muted pl-1">
                        ({curOffset.dx},{curOffset.dy})
                      </span>
                      {(curOffset.dx !== 0 || curOffset.dy !== 0) && (
                        <button
                          onClick={() => setFrameOffsets((prev) => ({ ...prev, [curKey]: { dx: 0, dy: 0 } }))}
                          aria-label="Reset độ lệch frame"
                          className="studio-btn-secondary p-1"
                        >
                          <RotateCcw className="w-3 h-3" />
                        </button>
                      )}
                    </div>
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
                          className={`${activeRow === idx ? 'studio-btn-primary' : 'studio-btn-secondary'} px-2.5 py-0.5 text-[11px] font-mono`}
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
                    className="checkerboard rounded-xl h-56 overflow-auto p-2 border flex items-center justify-center"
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
      )}
    </div>
  );
}
