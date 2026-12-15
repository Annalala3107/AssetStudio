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

interface Props {
  originalImage: string | null;
  currentImage: string | null;
  assetName: string;
  godotDir: string;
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
  onImageLoaded,
  onImageUpdated,
  onSendToRig,
  onSendToSheet,
}: Props) {
  const [history, setHistory] = useState<string[]>([]);
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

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
  const [splitPos, setSplitPos] = useState(50);

  const [savePath, setSavePath] = useState(`${godotDir}\\enemies\\${assetName || 'asset'}.png`);
  const [imgSize, setImgSize] = useState<{ w: number; h: number } | null>(null);

  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const displayImgRef = useRef<HTMLImageElement | null>(null);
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
          const ctx = mc.getContext('2d');
          ctx?.clearRect(0, 0, mc.width, mc.height);
        }
      })
      .catch(() => {});
  }, [currentImage]);

  useEffect(() => {
    setSavePath(`${godotDir}\\enemies\\${assetName || 'asset'}.png`);
  }, [godotDir, assetName]);

  const pushHistoryAndApply = (nextDataUrl: string, label: string) => {
    if (currentImage) setHistory((prev) => [...prev.slice(-14), currentImage]);
    onImageUpdated(nextDataUrl);
    setStatusMsg(label);
    clearMaskCanvas();
  };

  const clearMaskCanvas = () => {
    const mc = maskCanvasRef.current;
    if (!mc) return;
    const ctx = mc.getContext('2d');
    ctx?.clearRect(0, 0, mc.width, mc.height);
  };

  const handleFile = async (file: File) => {
    const dataUrl = await readFileAsDataUrl(file);
    const baseName = file.name.replace(/\.[^.]+$/, '');
    setHistory([]);
    setError(null);
    setStatusMsg(`Đã tải: ${file.name}`);
    onImageLoaded(dataUrl, baseName);
  };

  const handleAiRemoveBg = async () => {
    if (!currentImage) return;
    setError(null);
    setBusyMsg(`Đang tách nền AI (${aiModel})... Lần đầu chạy sẽ tự tải model ~170MB.`);
    try {
      const res = await api.removeBgAi({
        image_base64: stripDataUrl(currentImage),
        model_name: aiModel,
        alpha_matting: alphaMatting,
        fg_threshold: fgThresh,
        bg_threshold: bgThresh,
        erode_size: 10,
      });
      pushHistoryAndApply(toDataUrl(res.image_base64), `Đã tách nền AI (${res.width}×${res.height})`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyMsg(null);
    }
  };

  const handleChroma = async () => {
    if (!currentImage) return;
    setError(null);
    setBusyMsg(`Đang tách nền Chroma ${chromaHex}...`);
    try {
      const res = await api.removeBgChroma({
        image_base64: stripDataUrl(currentImage),
        key_hex: chromaHex,
        tolerance,
        despill,
        border_flood: borderFlood,
      });
      pushHistoryAndApply(toDataUrl(res.image_base64), `Đã tách Chroma Key (${chromaHex})`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyMsg(null);
    }
  };

  const handleAutoGeminiStar = async () => {
    if (!currentImage) return;
    setError(null);
    setBusyMsg('Đang xóa ngôi sao Gemini góc dưới phải...');
    try {
      const res = await api.removeWatermark({
        image_base64: stripDataUrl(currentImage),
        mode: 'auto_gemini',
        corner: 'bottom-right',
        size_ratio: 0.085,
      });
      pushHistoryAndApply(toDataUrl(res.image_base64), 'Đã xóa logo ngôi sao Gemini góc dưới phải');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyMsg(null);
    }
  };

  const handleApplyMaskInpaint = async () => {
    if (!currentImage || !maskCanvasRef.current) return;
    setError(null);
    setBusyMsg('Đang xóa logo vùng khoanh đỏ...');
    try {
      const maskDataUrl = maskCanvasRef.current.toDataURL('image/png');
      const res = await api.removeWatermark({
        image_base64: stripDataUrl(currentImage),
        mode: 'mask_inpaint',
        mask_base64: stripDataUrl(maskDataUrl),
        iterations: 22,
      });
      pushHistoryAndApply(toDataUrl(res.image_base64), 'Đã xóa vùng logo được vẽ');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyMsg(null);
    }
  };

  const handleSaveToDisk = async () => {
    if (!currentImage) return;
    setError(null);
    setBusyMsg('Đang lưu file PNG...');
    try {
      const res = await api.saveToDisk({
        image_base64: stripDataUrl(currentImage),
        target_path: savePath,
      });
      setStatusMsg(`Đã lưu thành công: ${res.saved_path}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyMsg(null);
    }
  };

  const getCanvasCoords = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const mc = maskCanvasRef.current!;
    const rect = mc.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * mc.width;
    const y = ((e.clientY - rect.top) / rect.height) * mc.height;
    return { x, y };
  };

  const paintAt = (x: number, y: number) => {
    const mc = maskCanvasRef.current;
    if (!mc) return;
    const ctx = mc.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = 'rgba(239, 68, 68, 0.72)';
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
      setStatusMsg(`Đã chấm màu nền: ${hex}`);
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

  const stopDraw = () => {
    isDrawingRef.current = false;
  };

  const handleUndo = () => {
    if (history.length === 0) return;
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    onImageUpdated(prev);
    setStatusMsg('Đã hoàn tác 1 bước');
  };

  const handleReset = () => {
    if (!originalImage) return;
    setHistory((h) => (currentImage ? [...h, currentImage] : h));
    onImageUpdated(originalImage);
    clearMaskCanvas();
    setStatusMsg('Đã khôi phục ảnh gốc');
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 h-full">
      {/* Left Preview Canvas */}
      <div className="lg:col-span-8 studio-panel rounded-lg p-3 flex flex-col gap-2 min-h-[520px]">
        {/* Top canvas bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#2b2932]">
          <div className="flex items-center gap-2">
            <label className="cursor-pointer px-3 py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-xs font-medium flex items-center gap-1.5">
              <Upload className="w-3.5 h-3.5" /> Mở ảnh...
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFile(f);
                }}
              />
            </label>
            <button
              onClick={handleUndo}
              disabled={history.length === 0}
              className="px-2.5 py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-xs disabled:opacity-40 flex items-center gap-1"
            >
              <Undo2 className="w-3.5 h-3.5" /> Undo
            </button>
            <button
              onClick={handleReset}
              disabled={!originalImage}
              className="px-2.5 py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-xs disabled:opacity-40 flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Gốc
            </button>
            <button
              onClick={() => setSplitCompare((s) => !s)}
              disabled={!originalImage || !currentImage}
              className={`px-2.5 py-1.5 rounded text-xs flex items-center gap-1 border ${
                splitCompare
                  ? 'bg-[#b58938]/20 border-[#b58938] text-[#e5e0d8]'
                  : 'bg-zinc-800 border-transparent hover:bg-zinc-700'
              }`}
            >
              <SplitSquareHorizontal className="w-3.5 h-3.5" /> So sánh
            </button>
          </div>

          <div className="flex items-center gap-2 text-xs text-zinc-400">
            {imgSize && (
              <span className="font-mono">
                {imgSize.w}×{imgSize.h}px
              </span>
            )}
            {tool !== 'none' && (
              <span className="px-2 py-0.5 rounded bg-[#b58938]/20 text-[#b58938] font-medium">
                {tool === 'eyedropper' ? 'Chấm màu nền' : 'Cọ xóa Logo'}
              </span>
            )}
          </div>
        </div>

        {/* Viewport */}
        <div
          className="relative flex-1 checkerboard rounded-md overflow-hidden flex items-center justify-center border border-[#2b2932]"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files?.[0];
            if (f) handleFile(f);
          }}
        >
          {!currentImage ? (
            <div className="text-center text-zinc-400 p-8 space-y-2">
              <Upload className="w-10 h-10 mx-auto opacity-50" />
              <p className="text-sm font-medium">Kéo thả ảnh PNG / JPG / WEBP vào đây</p>
              <p className="text-xs text-zinc-500">Hỗ trợ ảnh nhân vật, quái vật, icon hoặc sprite sheet từ Google Flow / Gemini</p>
            </div>
          ) : (
            <div className="relative inline-block max-w-full max-h-[62vh]">
              <img
                ref={displayImgRef}
                src={currentImage}
                alt="Preview"
                className="max-w-full max-h-[62vh] block select-none"
                draggable={false}
              />
              {splitCompare && originalImage && (
                <div
                  className="absolute inset-0 overflow-hidden pointer-events-none"
                  style={{ clipPath: `inset(0 ${100 - splitPos}% 0 0)` }}
                >
                  <img
                    src={originalImage}
                    alt="Original"
                    className="w-full h-full object-contain block"
                    draggable={false}
                  />
                  <div
                    className="absolute top-0 bottom-0 w-0.5 bg-[#b58938]"
                    style={{ left: `${splitPos}%` }}
                  />
                </div>
              )}
              <canvas
                ref={maskCanvasRef}
                onMouseDown={handleCanvasMouseDown}
                onMouseMove={handleCanvasMouseMove}
                onMouseUp={stopDraw}
                onMouseLeave={stopDraw}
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
            <div className="absolute inset-0 bg-black/70 flex flex-col items-center justify-center gap-3 z-20">
              <div className="w-8 h-8 border-2 border-[#b58938] border-t-transparent rounded-full animate-spin" />
              <div className="text-sm text-[#e5e0d8] font-medium text-center px-6">{busyMsg}</div>
            </div>
          )}
        </div>

        {splitCompare && (
          <div className="flex items-center gap-3 text-xs text-zinc-400">
            <span>Trước</span>
            <input
              type="range"
              min={0}
              max={100}
              value={splitPos}
              onChange={(e) => setSplitPos(Number(e.target.value))}
              className="flex-1 accent-[#b58938]"
            />
            <span>Sau</span>
          </div>
        )}

        {/* Transfer & status bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="text-xs">
            {error && <span className="text-red-400">{error}</span>}
            {!error && statusMsg && <span className="text-emerald-400">{statusMsg}</span>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => currentImage && downloadBase64File(currentImage, `${assetName || 'cleaned'}.png`)}
              disabled={!currentImage}
              className="px-3 py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-xs font-medium disabled:opacity-40 flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" /> Tải PNG
            </button>
            <button
              onClick={onSendToRig}
              disabled={!currentImage}
              className="px-3 py-1.5 rounded bg-[#b58938] hover:bg-[#c99b44] text-[#0b0b0d] text-xs font-semibold disabled:opacity-40 flex items-center gap-1.5"
            >
              <Scissors className="w-3.5 h-3.5" /> → Tách Chi (Rig)
            </button>
            <button
              onClick={onSendToSheet}
              disabled={!currentImage}
              className="px-3 py-1.5 rounded bg-sky-700 hover:bg-sky-600 text-white text-xs font-semibold disabled:opacity-40 flex items-center gap-1.5"
            >
              <Grid2x2 className="w-3.5 h-3.5" /> → Sprite Sheet
            </button>
          </div>
        </div>
      </div>

      {/* Right Control Panels */}
      <div className="lg:col-span-4 space-y-3 overflow-y-auto">
        {/* AI Remove BG */}
        <div className="studio-panel rounded-lg p-3.5 space-y-2.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#b58938]">
            <Sparkles className="w-4 h-4" /> Tách Nền AI (Offline như Canva)
          </div>
          <select
            className="studio-input w-full px-2.5 py-1.5 text-xs"
            value={aiModel}
            onChange={(e) => setAiModel(e.target.value)}
          >
            <option value="isnet-general-use">IS-Net General (Sơn dầu Gothic, Ảnh chụp)</option>
            <option value="isnet-anime">IS-Net Anime (Vẽ nét / Sprite / Chibi)</option>
            <option value="u2net">U2-Net (Đa dụng ổn định)</option>
          </select>
          <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={alphaMatting}
              onChange={(e) => setAlphaMatting(e.target.checked)}
              className="accent-[#b58938]"
            />
            Bật Alpha Matting (mịn tóc / viền lông)
          </label>
          {alphaMatting && (
            <div className="grid grid-cols-2 gap-2 text-[11px] text-zinc-400">
              <div>
                FG ({fgThresh})
                <input
                  type="range"
                  min={180}
                  max={255}
                  value={fgThresh}
                  onChange={(e) => setFgThresh(Number(e.target.value))}
                  className="w-full accent-[#b58938]"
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
                  className="w-full accent-[#b58938]"
                />
              </div>
            </div>
          )}
          <button
            onClick={handleAiRemoveBg}
            disabled={!currentImage || !!busyMsg}
            className="w-full py-2 rounded bg-[#b58938] hover:bg-[#c99b44] text-[#0b0b0d] text-xs font-semibold disabled:opacity-40"
          >
            Tách Nền AI (1-Click)
          </button>
          <p className="text-[10px] text-zinc-500">
            Local dùng <code>rembg + onnxruntime</code>; trên Vercel tự chuyển sang AI trình duyệt (<code>@imgly/background-removal</code>). Lần đầu chạy sẽ tự tải model về cache.
          </p>
        </div>

        {/* Chroma Key */}
        <div className="studio-panel rounded-lg p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-zinc-200">
              <Pipette className="w-4 h-4 text-fuchsia-400" /> Chroma Key (Pixel / #FF00FF)
            </div>
            <button
              onClick={() => setTool(tool === 'eyedropper' ? 'none' : 'eyedropper')}
              className={`px-2 py-1 rounded text-[11px] border ${
                tool === 'eyedropper'
                  ? 'bg-fuchsia-900/50 border-fuchsia-400 text-white'
                  : 'bg-zinc-800 border-transparent hover:bg-zinc-700'
              }`}
            >
              Chấm màu
            </button>
          </div>
          <div className="flex items-center gap-2">
            {['#FF00FF', '#00FF00', '#0b0b0d', '#FFFFFF'].map((sw) => (
              <button
                key={sw}
                onClick={() => setChromaHex(sw)}
                className={`w-6 h-6 rounded border ${
                  chromaHex.toUpperCase() === sw.toUpperCase() ? 'border-[#b58938] ring-2 ring-[#b58938]/50' : 'border-white/25'
                }`}
                style={{ backgroundColor: sw }}
                title={sw}
              />
            ))}
            <input
              type="text"
              className="studio-input px-2 py-1 text-xs font-mono flex-1"
              value={chromaHex}
              onChange={(e) => setChromaHex(e.target.value)}
            />
          </div>
          <div className="space-y-1 text-[11px] text-zinc-400">
            <div className="flex justify-between">
              <span>Tolerance (Độ bắt màu)</span>
              <span className="font-mono">{tolerance}</span>
            </div>
            <input
              type="range"
              min={5}
              max={150}
              value={tolerance}
              onChange={(e) => setTolerance(Number(e.target.value))}
              className="w-full accent-fuchsia-500"
            />
            <div className="flex justify-between">
              <span>Despill (Khử ám viền)</span>
              <span className="font-mono">{despill.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={despill}
              onChange={(e) => setDespill(Number(e.target.value))}
              className="w-full accent-fuchsia-500"
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={borderFlood}
              onChange={(e) => setBorderFlood(e.target.checked)}
              className="accent-fuchsia-500"
            />
            Chỉ đục từ 4 biên (không thủng màu bên trong)
          </label>
          <button
            onClick={handleChroma}
            disabled={!currentImage || !!busyMsg}
            className="w-full py-2 rounded bg-fuchsia-700 hover:bg-fuchsia-600 text-white text-xs font-semibold disabled:opacity-40"
          >
            Tách Nền Chroma Key
          </button>
        </div>

        {/* Watermark Removal */}
        <div className="studio-panel rounded-lg p-3.5 space-y-2.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-200">
            <Eraser className="w-4 h-4 text-rose-400" /> Xóa Logo / Watermark
          </div>
          <button
            onClick={handleAutoGeminiStar}
            disabled={!currentImage || !!busyMsg}
            className="w-full py-2 rounded bg-rose-800/80 hover:bg-rose-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40"
          >
            <Star className="w-3.5 h-3.5" /> Xóa ngôi sao Gemini (Góc dưới phải)
          </button>
          <div className="border-t border-[#2b2932] pt-2 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <button
                onClick={() => setTool(tool === 'watermark_brush' ? 'none' : 'watermark_brush')}
                className={`px-2.5 py-1.5 rounded text-xs font-medium border flex-1 ${
                  tool === 'watermark_brush'
                    ? 'bg-rose-900/50 border-rose-400 text-white'
                    : 'bg-zinc-800 border-transparent hover:bg-zinc-700'
                }`}
              >
                {tool === 'watermark_brush' ? 'Đang bật cọ xóa đỏ' : 'Bật cọ xóa vùng tùy ý'}
              </button>
              <button
                onClick={clearMaskCanvas}
                className="px-2 py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-xs"
              >
                Xóa nét
              </button>
            </div>
            <div className="text-[11px] text-zinc-400 flex items-center gap-2">
              <span>Cỡ cọ ({brushSize}px)</span>
              <input
                type="range"
                min={6}
                max={80}
                value={brushSize}
                onChange={(e) => setBrushSize(Number(e.target.value))}
                className="flex-1 accent-rose-500"
              />
            </div>
            <button
              onClick={handleApplyMaskInpaint}
              disabled={!currentImage || !!busyMsg}
              className="w-full py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 border border-rose-700/60 text-xs font-medium disabled:opacity-40"
            >
              Xóa vùng khoanh đỏ (Inpaint)
            </button>
          </div>
        </div>

        {/* Save direct to Godot */}
        <div className="studio-panel rounded-lg p-3.5 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-300">
            <FolderOutput className="w-3.5 h-3.5 text-[#b58938]" /> Lưu thẳng vào thư mục Godot / Game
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
            className="w-full py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-xs font-medium disabled:opacity-40"
          >
            Lưu PNG ra ổ đĩa
          </button>
        </div>
      </div>
    </div>
  );
}
