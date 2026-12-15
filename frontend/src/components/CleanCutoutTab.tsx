import React, { useEffect, useRef, useState } from 'react';
import {
  Upload,
  Sparkles,
  Pipette,
  Eraser,
  Undo2,
  RotateCcw,
  Download,
  Scissors,
  Grid2x2,
  FolderOutput,
  SplitSquareHorizontal,
  Star,
} from 'lucide-react';
import {
  api,
  downloadBase64File,
  loadImageElement,
  readFileAsDataUrl,
  stripDataUrl,
  toDataUrl,
} from '../api/client';
import { LucianFileUpload } from './lucian/LucianFileUpload';
import { LucianCompareSlider } from './lucian/LucianCompareSlider';
import { LucianStretchySwitch } from './lucian/LucianStretchySwitch';
import type { ToastKind } from './lucian/LucianToastStack';

interface Props {
  originalImage: string | null;
  currentImage: string | null;
  assetName: string;
  godotDir: string;
  onNotify: (kind: ToastKind, title: string, subtitle?: string) => void;
  onImageLoaded: (original: string, name: string) => void;
  onImageUpdated: (next: string) => void;
  onSendToRig: () => void;
  onSendToSheet: () => void;
}

export default function CleanCutoutTab({
  originalImage,
  currentImage,
  assetName,
  godotDir,
  onNotify,
  onImageLoaded,
  onImageUpdated,
  onSendToRig,
  onSendToSheet,
}: Props) {
  const [history, setHistory] = useState<string[]>([]);
  const [busyMsg, setBusyMsg] = useState<string | null>(null);

  // AI settings
  const [aiModel, setAiModel] = useState('isnet-general-use');
  const [alphaMatting, setAlphaMatting] = useState(false);
  const [fgThresh, setFgThresh] = useState(240);
  const [bgThresh, setBgThresh] = useState(10);

  // Chroma settings
  const [chromaHex, setChromaHex] = useState('#FF00FF');
  const [tolerance, setTolerance] = useState(45);
  const [despill, setDespill] = useState(0.7);
  const [borderFlood, setBorderFlood] = useState(true);

  // Interactive canvas tools
  const [tool, setTool] = useState<'none' | 'eyedropper' | 'watermark_brush'>('none');
  const [brushSize, setBrushSize] = useState(28);
  const [splitCompare, setSplitCompare] = useState(false);

  const [savePath, setSavePath] = useState(`${godotDir}\\enemies\\${assetName || 'asset'}.png`);
  const [imgSize, setImgSize] = useState<{ w: number; h: number } | null>(null);

  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef(false);

  useEffect(() => {
    if (!currentImage) {
      setImgSize(null);
      return;
    }
    loadImageElement(currentImage)
      .then((el) => {
        setImgSize({ w: el.naturalWidth, h: el.naturalHeight });
        const mc = maskCanvasRef.current;
        if (mc) {
          mc.width = el.naturalWidth;
          mc.height = el.naturalHeight;
          mc.getContext('2d')?.clearRect(0, 0, mc.width, mc.height);
        }
      })
      .catch(() => {});
  }, [currentImage, splitCompare]);

  useEffect(() => {
    setSavePath(`${godotDir}\\enemies\\${assetName || 'asset'}.png`);
  }, [godotDir, assetName]);

  const clearMaskCanvas = () => {
    const mc = maskCanvasRef.current;
    if (!mc) return;
    mc.getContext('2d')?.clearRect(0, 0, mc.width, mc.height);
  };

  const pushHistoryAndApply = (nextDataUrl: string, title: string, subtitle?: string) => {
    if (currentImage) setHistory((prev) => [...prev.slice(-14), currentImage]);
    onImageUpdated(nextDataUrl);
    clearMaskCanvas();
    onNotify('ok', title, subtitle);
  };

  const handleFile = async (file: File) => {
    const dataUrl = await readFileAsDataUrl(file);
    const baseName = file.name.replace(/\.[^.]+$/, '');
    setHistory([]);
    setSplitCompare(false);
    onImageLoaded(dataUrl, baseName);
    onNotify('ok', 'Đã nạp ảnh', file.name);
  };

  const handleAiRemoveBg = async () => {
    if (!currentImage) return;
    setBusyMsg(`Đang tách nền AI (${aiModel})... Lần đầu chạy sẽ tự tải model về cache.`);
    try {
      const res = await api.removeBgAi({
        image_base64: stripDataUrl(currentImage),
        model_name: aiModel,
        alpha_matting: alphaMatting,
        fg_threshold: fgThresh,
        bg_threshold: bgThresh,
        erode_size: 10,
      });
      pushHistoryAndApply(toDataUrl(res.image_base64), 'Đã tách nền AI', `${res.width}×${res.height}px`);
    } catch (e) {
      onNotify('err', 'Lỗi tách nền AI', e instanceof Error ? e.message : String(e));
    } finally {
      setBusyMsg(null);
    }
  };

  const handleChroma = async () => {
    if (!currentImage) return;
    setBusyMsg(`Đang tách nền Chroma ${chromaHex}...`);
    try {
      const res = await api.removeBgChroma({
        image_base64: stripDataUrl(currentImage),
        key_hex: chromaHex,
        tolerance,
        despill,
        border_flood: borderFlood,
      });
      pushHistoryAndApply(toDataUrl(res.image_base64), 'Đã tách Chroma Key', `Màu nền ${chromaHex}`);
    } catch (e) {
      onNotify('err', 'Lỗi Chroma Key', e instanceof Error ? e.message : String(e));
    } finally {
      setBusyMsg(null);
    }
  };

  const handleAutoGeminiStar = async () => {
    if (!currentImage) return;
    setBusyMsg('Đang xóa ngôi sao Gemini góc dưới phải...');
    try {
      const res = await api.removeWatermark({
        image_base64: stripDataUrl(currentImage),
        mode: 'auto_gemini',
        corner: 'bottom-right',
        size_ratio: 0.085,
      });
      pushHistoryAndApply(toDataUrl(res.image_base64), 'Đã xóa logo Gemini', 'Góc dưới bên phải');
    } catch (e) {
      onNotify('err', 'Lỗi xóa logo Gemini', e instanceof Error ? e.message : String(e));
    } finally {
      setBusyMsg(null);
    }
  };

  const handleApplyMaskInpaint = async () => {
    if (!currentImage || !maskCanvasRef.current) return;
    setBusyMsg('Đang xóa logo vùng khoanh đỏ...');
    try {
      const maskDataUrl = maskCanvasRef.current.toDataURL('image/png');
      const res = await api.removeWatermark({
        image_base64: stripDataUrl(currentImage),
        mode: 'mask_inpaint',
        mask_base64: stripDataUrl(maskDataUrl),
        iterations: 22,
      });
      pushHistoryAndApply(toDataUrl(res.image_base64), 'Đã xóa vùng logo', 'Inpaint hoàn tất');
    } catch (e) {
      onNotify('err', 'Lỗi xóa vùng chọn', e instanceof Error ? e.message : String(e));
    } finally {
      setBusyMsg(null);
    }
  };

  const handleSaveToDisk = async () => {
    if (!currentImage) return;
    setBusyMsg('Đang lưu file PNG...');
    try {
      const res = await api.saveToDisk({
        image_base64: stripDataUrl(currentImage),
        target_path: savePath,
      });
      onNotify('ok', 'Đã lưu PNG ra ổ đĩa', res.saved_path);
    } catch (e) {
      onNotify('err', 'Không lưu được ổ đĩa', e instanceof Error ? e.message : String(e));
    } finally {
      setBusyMsg(null);
    }
  };

  const getCanvasCoords = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const mc = maskCanvasRef.current!;
    const rect = mc.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * mc.width,
      y: ((e.clientY - rect.top) / rect.height) * mc.height,
    };
  };

  const paintAt = (x: number, y: number) => {
    const mc = maskCanvasRef.current;
    if (!mc) return;
    const ctx = mc.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = 'rgba(217, 58, 85, 0.72)';
    ctx.beginPath();
    ctx.arc(x, y, brushSize, 0, Math.PI * 2);
    ctx.fill();
  };

  const handleCanvasMouseDown = async (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!currentImage) return;
    if (tool === 'eyedropper') {
      const { x, y } = getCanvasCoords(e);
      const el = await loadImageElement(currentImage);
      const tmp = document.createElement('canvas');
      tmp.width = el.naturalWidth;
      tmp.height = el.naturalHeight;
      const ctx = tmp.getContext('2d')!;
      ctx.drawImage(el, 0, 0);
      const px = ctx.getImageData(Math.floor(x), Math.floor(y), 1, 1).data;
      const hex = `#${[px[0], px[1], px[2]].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
      setChromaHex(hex);
      setTool('none');
      onNotify('info', 'Đã chấm màu nền', hex);
      return;
    }
    if (tool === 'watermark_brush') {
      isDrawingRef.current = true;
      const { x, y } = getCanvasCoords(e);
      paintAt(x, y);
    }
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || tool !== 'watermark_brush') return;
    const { x, y } = getCanvasCoords(e);
    paintAt(x, y);
  };

  const handleUndo = () => {
    if (history.length === 0) return;
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    onImageUpdated(prev);
    onNotify('info', 'Đã hoàn tác 1 bước');
  };

  const handleReset = () => {
    if (!originalImage) return;
    setHistory((h) => (currentImage ? [...h, currentImage] : h));
    onImageUpdated(originalImage);
    clearMaskCanvas();
    onNotify('info', 'Đã khôi phục ảnh gốc');
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Left Preview Canvas */}
      <div className="lg:col-span-8 studio-panel p-4 flex flex-col gap-3 min-h-[540px]">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b" style={{ borderColor: 'var(--ux-line)' }}>
          <div className="flex flex-wrap items-center gap-2">
            <label className="studio-btn-secondary px-3 py-1.5 text-xs flex items-center gap-1.5 cursor-pointer">
              <Upload className="w-3.5 h-3.5" /> Mở ảnh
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
            <button
              onClick={handleUndo}
              disabled={history.length === 0}
              className="studio-btn-secondary px-2.5 py-1.5 text-xs flex items-center gap-1"
            >
              <Undo2 className="w-3.5 h-3.5" /> Undo
            </button>
            <button
              onClick={handleReset}
              disabled={!originalImage}
              className="studio-btn-secondary px-2.5 py-1.5 text-xs flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Gốc
            </button>
            <button
              onClick={() => {
                setSplitCompare((s) => !s);
                setTool('none');
              }}
              disabled={!originalImage || !currentImage}
              className={
                splitCompare
                  ? 'studio-btn-primary px-3 py-1.5 text-xs flex items-center gap-1.5'
                  : 'studio-btn-secondary px-3 py-1.5 text-xs flex items-center gap-1.5'
              }
            >
              <SplitSquareHorizontal className="w-3.5 h-3.5" />
              {splitCompare ? 'Đang so sánh' : 'So sánh Trước/Sau'}
            </button>
          </div>

          <div className="flex items-center gap-2 text-xs studio-muted">
            {imgSize && (
              <span className="studio-badge px-2.5 py-0.5 font-mono text-[11px]">
                {imgSize.w}×{imgSize.h}px
              </span>
            )}
            {tool !== 'none' && (
              <span
                className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold"
                style={{ background: 'var(--ux-accent-soft)', color: 'var(--ux-accent)' }}
              >
                {tool === 'eyedropper' ? 'Bấm lên ảnh để chấm màu' : 'Tô đỏ vùng logo cần xóa'}
              </span>
            )}
          </div>
        </div>

        {/* Viewport */}
        <div
          className="relative flex-1 checkerboard rounded-2xl overflow-hidden flex items-center justify-center border p-3 min-h-[380px]"
          style={{ borderColor: 'var(--ux-line)' }}
        >
          {!currentImage ? (
            <LucianFileUpload onFileSelected={handleFile} />
          ) : splitCompare && originalImage ? (
            <div className="w-full h-[58vh] min-h-[340px]">
              <LucianCompareSlider
                beforeSrc={originalImage}
                afterSrc={currentImage}
                beforeLabel="Ảnh gốc"
                afterLabel="Đã xử lý"
              />
            </div>
          ) : (
            <div className="relative inline-block max-w-full max-h-[60vh]">
              <img
                src={currentImage}
                alt="Preview"
                className="max-w-full max-h-[60vh] block select-none rounded-lg"
                draggable={false}
              />
              <canvas
                ref={maskCanvasRef}
                onMouseDown={handleCanvasMouseDown}
                onMouseMove={handleCanvasMouseMove}
                onMouseUp={() => {
                  isDrawingRef.current = false;
                }}
                onMouseLeave={() => {
                  isDrawingRef.current = false;
                }}
                className={`absolute inset-0 w-full h-full ${
                  tool === 'eyedropper'
                    ? 'cursor-crosshair'
                    : tool === 'watermark_brush'
                      ? 'cursor-cell'
                      : 'pointer-events-none'
                }`}
              />
            </div>
          )}

          {busyMsg && (
            <div className="absolute inset-0 bg-black/60 backdrop-blur-xs flex flex-col items-center justify-center gap-3 z-20 rounded-2xl">
              <div
                className="w-9 h-9 rounded-full border-3 border-t-transparent animate-spin"
                style={{ borderColor: 'var(--ux-accent)', borderTopColor: 'transparent' }}
              />
              <div className="text-sm font-medium text-white text-center px-6">{busyMsg}</div>
            </div>
          )}
        </div>

        {/* Bottom Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <p className="text-xs studio-muted">
            Mẹo: Dùng <strong>So sánh Trước/Sau</strong> để kéo kiểm tra viền ảnh sau khi tách nền.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => currentImage && downloadBase64File(currentImage, `${assetName || 'cleaned'}.png`)}
              disabled={!currentImage}
              className="studio-btn-secondary px-3 py-2 text-xs flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" /> Tải PNG
            </button>
            <button
              onClick={onSendToRig}
              disabled={!currentImage}
              className="studio-btn-primary px-3.5 py-2 text-xs flex items-center gap-1.5"
            >
              <Scissors className="w-3.5 h-3.5" /> Chuyển sang Tách Chi
            </button>
            <button
              onClick={onSendToSheet}
              disabled={!currentImage}
              className="studio-btn-secondary px-3.5 py-2 text-xs flex items-center gap-1.5"
            >
              <Grid2x2 className="w-3.5 h-3.5" /> Sang Sprite Sheet
            </button>
          </div>
        </div>
      </div>

      {/* Right Sidebar Controls */}
      <div className="lg:col-span-4 space-y-3">
        {/* AI Remove BG */}
        <div className="studio-panel p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm font-bold">
            <Sparkles className="w-4 h-4 studio-accent-text" /> Tách Nền AI
          </div>
          <select
            className="studio-input w-full px-3 py-2 text-xs"
            value={aiModel}
            onChange={(e) => setAiModel(e.target.value)}
          >
            <option value="isnet-general-use">IS-Net General (Sơn dầu Gothic, Ảnh chụp)</option>
            <option value="isnet-anime">IS-Net Anime (Vẽ nét / Sprite / Chibi)</option>
            <option value="u2net">U2-Net (Đa dụng ổn định)</option>
          </select>

          <LucianStretchySwitch
            checked={alphaMatting}
            onChange={setAlphaMatting}
            label="Alpha Matting"
            hintOff="Nhanh & sắc nét"
            hintOn="Mịn tóc & viền lông"
          />

          {alphaMatting && (
            <div className="grid grid-cols-2 gap-3 text-[11px] studio-muted studio-card-soft p-2.5">
              <div>
                FG ({fgThresh})
                <input
                  type="range"
                  min={180}
                  max={255}
                  value={fgThresh}
                  onChange={(e) => setFgThresh(Number(e.target.value))}
                  className="w-full studio-range mt-1"
                />
              </div>
              <div>
                BG ({bgThresh})
                <input
                  type="range"
                  min={0}
                  max={60}
                  value={bgThresh}
                  onChange={(e) => setBgThresh(Number(e.target.value))}
                  className="w-full studio-range mt-1"
                />
              </div>
            </div>
          )}

          <button
            onClick={handleAiRemoveBg}
            disabled={!currentImage || !!busyMsg}
            className="studio-btn-primary w-full py-2.5 text-xs"
          >
            Tách Nền AI (1-Click)
          </button>
          <p className="text-[11px] studio-muted leading-snug">
            Local dùng <code>rembg</code>; trên Vercel tự chuyển sang AI trình duyệt. Lần đầu tải model về cache.
          </p>
        </div>

        {/* Chroma Key */}
        <div className="studio-panel p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold">
              <Pipette className="w-4 h-4" style={{ color: '#d946ef' }} /> Chroma Key
            </div>
            <button
              onClick={() => {
                setSplitCompare(false);
                setTool(tool === 'eyedropper' ? 'none' : 'eyedropper');
              }}
              className={
                tool === 'eyedropper'
                  ? 'studio-btn-primary px-2.5 py-1 text-[11px]'
                  : 'studio-btn-secondary px-2.5 py-1 text-[11px]'
              }
            >
              Chấm màu
            </button>
          </div>
          <div className="flex items-center gap-2">
            {['#FF00FF', '#00FF00', '#0b0b0d', '#FFFFFF'].map((sw) => (
              <button
                key={sw}
                onClick={() => setChromaHex(sw)}
                className="w-7 h-7 rounded-lg border transition hover:scale-105 cursor-pointer"
                style={{
                  backgroundColor: sw,
                  borderColor: chromaHex.toUpperCase() === sw.toUpperCase() ? 'var(--ux-accent)' : 'var(--ux-line-2)',
                  boxShadow:
                    chromaHex.toUpperCase() === sw.toUpperCase() ? '0 0 0 2px var(--ux-accent-soft)' : 'none',
                }}
                title={sw}
              />
            ))}
            <input
              type="text"
              className="studio-input px-2.5 py-1.5 text-xs font-mono flex-1"
              value={chromaHex}
              onChange={(e) => setChromaHex(e.target.value)}
            />
          </div>
          <div className="space-y-2 text-[11px] studio-muted">
            <div>
              <div className="flex justify-between mb-1">
                <span>Độ bắt màu (Tolerance)</span>
                <span className="font-mono font-semibold" style={{ color: 'var(--ux-ink)' }}>{tolerance}</span>
              </div>
              <input
                type="range"
                min={5}
                max={150}
                value={tolerance}
                onChange={(e) => setTolerance(Number(e.target.value))}
                className="w-full studio-range"
              />
            </div>
            <div>
              <div className="flex justify-between mb-1">
                <span>Khử ám viền (Despill)</span>
                <span className="font-mono font-semibold" style={{ color: 'var(--ux-ink)' }}>{despill.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={despill}
                onChange={(e) => setDespill(Number(e.target.value))}
                className="w-full studio-range"
              />
            </div>
          </div>

          <LucianStretchySwitch
            checked={borderFlood}
            onChange={setBorderFlood}
            label="Chỉ đục từ 4 biên"
            hintOff="Đục toàn ảnh"
            hintOn="Bảo vệ chi tiết bên trong"
          />

          <button
            onClick={handleChroma}
            disabled={!currentImage || !!busyMsg}
            className="studio-btn-secondary w-full py-2.5 text-xs font-semibold"
          >
            Tách Nền Chroma Key ({chromaHex})
          </button>
        </div>

        {/* Watermark Removal */}
        <div className="studio-panel p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm font-bold">
            <Eraser className="w-4 h-4" style={{ color: 'var(--ux-danger)' }} /> Xóa Logo / Watermark
          </div>
          <button
            onClick={handleAutoGeminiStar}
            disabled={!currentImage || !!busyMsg}
            className="studio-btn-secondary w-full py-2 text-xs font-semibold flex items-center justify-center gap-1.5"
          >
            <Star className="w-3.5 h-3.5" style={{ color: 'var(--ux-warn)' }} />
            Xóa ngôi sao Gemini (góc dưới phải)
          </button>
          <div className="pt-2 border-t space-y-2.5" style={{ borderColor: 'var(--ux-line)' }}>
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  setSplitCompare(false);
                  setTool(tool === 'watermark_brush' ? 'none' : 'watermark_brush');
                }}
                className={
                  tool === 'watermark_brush'
                    ? 'studio-btn-primary px-3 py-1.5 text-xs flex-1'
                    : 'studio-btn-secondary px-3 py-1.5 text-xs flex-1'
                }
              >
                {tool === 'watermark_brush' ? 'Đang bật cọ đỏ' : 'Bật cọ xóa logo'}
              </button>
              <button
                onClick={clearMaskCanvas}
                className="studio-btn-secondary px-2.5 py-1.5 text-xs"
              >
                Xóa nét
              </button>
            </div>
            <div className="text-[11px] studio-muted flex items-center gap-2">
              <span className="shrink-0">Cỡ {brushSize}px</span>
              <input
                type="range"
                min={6}
                max={80}
                value={brushSize}
                onChange={(e) => setBrushSize(Number(e.target.value))}
                className="flex-1 studio-range"
              />
            </div>
            <button
              onClick={handleApplyMaskInpaint}
              disabled={!currentImage || !!busyMsg}
              className="studio-btn-secondary w-full py-2 text-xs font-semibold"
            >
              Xóa vùng khoanh đỏ (Inpaint)
            </button>
          </div>
        </div>

        {/* Save direct to Godot (local mode) */}
        <div className="studio-panel p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold">
            <FolderOutput className="w-3.5 h-3.5 studio-accent-text" /> Lưu thẳng vào Godot (Local)
          </div>
          <input
            type="text"
            className="studio-input w-full px-2.5 py-1.5 text-[11px] font-mono"
            value={savePath}
            onChange={(e) => setSavePath(e.target.value)}
          />
          <button
            onClick={handleSaveToDisk}
            disabled={!currentImage || !!busyMsg}
            className="studio-btn-secondary w-full py-2 text-xs"
          >
            Lưu PNG ra ổ đĩa
          </button>
        </div>
      </div>
    </div>
  );
}
