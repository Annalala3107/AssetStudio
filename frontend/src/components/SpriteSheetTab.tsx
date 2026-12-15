import { useEffect, useState } from 'react';
import {
  Upload,
  Play,
  Pause,
  Download,
  FolderOutput,
  Grid2x2,
} from 'lucide-react';
import {
  api,
  downloadBase64File,
  readFileAsDataUrl,
  SpriteSheetResponse,
  stripDataUrl,
  toDataUrl,
} from '../api/client';

interface Props {
  sourceImage: string | null;
  assetName: string;
  godotDir: string;
  onImageLoaded: (dataUrl: string, name: string) => void;
}

export default function SpriteSheetTab({
  sourceImage,
  assetName,
  godotDir,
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
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Playback state
  const [playing, setPlaying] = useState(true);
  const [fps, setFps] = useState(8);
  const [activeRow, setActiveRow] = useState(0);
  const [frameIdx, setFrameIdx] = useState(0);
  const [savePath, setSavePath] = useState(`${godotDir}\\overworld\\${assetName || 'sheet'}.png`);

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

  const applyPreset = (c: number, r: number, m: 'none' | '5to8' | '3to4') => {
    setCols(c);
    setRows(r);
    setMirrorMode(m);
  };

  const handleFile = async (file: File) => {
    const dataUrl = await readFileAsDataUrl(file);
    onImageLoaded(dataUrl, file.name.replace(/\.[^.]+$/, ''));
    setResult(null);
  };

  const handleProcess = async () => {
    if (!sourceImage) return;
    setError(null);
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
      setStatusMsg(
        `Đã cắt ${res.metadata.cols}×${res.metadata.rows} frame (${res.metadata.frame_width}×${res.metadata.frame_height}px/frame)`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async () => {
    if (!result) return;
    setError(null);
    try {
      const res = await api.saveToDisk({
        image_base64: result.sheet_base64,
        target_path: savePath,
      });
      setStatusMsg(`Đã lưu Sprite Sheet: ${res.saved_path}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleDownloadMeta = () => {
    if (!result) return;
    const blob = new Blob([JSON.stringify(result.metadata, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${assetName || 'sheet'}_meta.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const currentFrames = result?.frames[activeRow] || [];
  const currentFrameB64 = currentFrames[frameIdx % Math.max(1, currentFrames.length)];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 h-full">
      {/* Left Controls */}
      <div className="lg:col-span-4 studio-panel rounded-lg p-4 space-y-3 overflow-y-auto">
        <div className="flex items-center justify-between">
          <div className="text-sm font-semibold text-[#b58938] flex items-center gap-2">
            <Grid2x2 className="w-4 h-4" /> Cấu hình lưới & Mirror
          </div>
          <label className="cursor-pointer px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-xs flex items-center gap-1">
            <Upload className="w-3 h-3" /> Mở sheet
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
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button
            onClick={() => applyPreset(4, 2, 'none')}
            className="px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-[11px]"
          >
            2×4 (NB3 8-frame)
          </button>
          <button
            onClick={() => applyPreset(5, 1, '5to8')}
            className="px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-[11px]"
          >
            1×5 (5→8 Hướng)
          </button>
          <button
            onClick={() => applyPreset(4, 4, 'none')}
            className="px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-[11px]"
          >
            4×4 (Icons)
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Số cột (Cols)</label>
            <input
              type="number"
              min={1}
              max={32}
              value={cols}
              onChange={(e) => setCols(Math.max(1, Number(e.target.value)))}
              className="studio-input w-full px-2.5 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Số hàng (Rows)</label>
            <input
              type="number"
              min={1}
              max={32}
              value={rows}
              onChange={(e) => setRows(Math.max(1, Number(e.target.value)))}
              className="studio-input w-full px-2.5 py-1.5 text-sm"
            />
          </div>
        </div>

        <div className="space-y-2 border-t border-[#2b2932] pt-2">
          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={useChroma}
              onChange={(e) => setUseChroma(e.target.checked)}
              className="accent-fuchsia-500"
            />
            Tách nền Chroma trước khi cắt
          </label>
          {useChroma && (
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={chromaHex}
                onChange={(e) => setChromaHex(e.target.value)}
                className="studio-input px-2 py-1 text-xs font-mono w-24"
              />
              <span className="text-[11px] text-zinc-400">Tol: {tolerance}</span>
              <input
                type="range"
                min={5}
                max={120}
                value={tolerance}
                onChange={(e) => setTolerance(Number(e.target.value))}
                className="flex-1 accent-fuchsia-500"
              />
            </div>
          )}
          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={alignFoot}
              onChange={(e) => setAlignFoot(e.target.checked)}
              className="accent-[#b58938]"
            />
            Căn chỉnh đáy chân đồng đều (Foot Planting)
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Auto-Mirror</label>
            <select
              value={mirrorMode}
              onChange={(e) => setMirrorMode(e.target.value as 'none' | '5to8' | '3to4')}
              className="studio-input w-full px-2 py-1.5 text-xs"
            >
              <option value="none">Không lật</option>
              <option value="5to8">5-Dir → 8-Dir (S,SE,E,NE,N)</option>
              <option value="3to4">3-Dir → 4-Dir (S,E,N)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Cỡ cell (tuỳ chọn)</label>
            <input
              type="number"
              placeholder="Tự động"
              value={cellSize}
              onChange={(e) => setCellSize(e.target.value)}
              className="studio-input w-full px-2 py-1.5 text-xs"
            />
          </div>
        </div>

        <button
          onClick={handleProcess}
          disabled={!sourceImage || busy}
          className="w-full py-2.5 rounded bg-[#b58938] hover:bg-[#c99b44] text-[#0b0b0d] text-xs font-semibold disabled:opacity-40"
        >
          {busy ? 'Đang cắt & lắp ghép...' : 'Cắt Lưới & Lắp Sheet'}
        </button>

        {error && <div className="text-xs text-red-400">{error}</div>}
        {statusMsg && <div className="text-xs text-emerald-400">{statusMsg}</div>}

        {result && (
          <div className="border-t border-[#2b2932] pt-3 space-y-2">
            <input
              type="text"
              value={savePath}
              onChange={(e) => setSavePath(e.target.value)}
              className="studio-input w-full px-2 py-1.5 text-[11px] font-mono"
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => downloadBase64File(result.sheet_base64, `${assetName || 'sheet'}.png`)}
                className="py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-xs flex items-center justify-center gap-1"
              >
                <Download className="w-3.5 h-3.5" /> PNG Sheet
              </button>
              <button
                onClick={handleDownloadMeta}
                className="py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-xs flex items-center justify-center gap-1"
              >
                <Download className="w-3.5 h-3.5" /> JSON Meta
              </button>
            </div>
            <button
              onClick={handleSave}
              className="w-full py-2 rounded bg-sky-700 hover:bg-sky-600 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
            >
              <FolderOutput className="w-3.5 h-3.5" /> Lưu thẳng sang Godot
            </button>
          </div>
        )}
      </div>

      {/* Right Preview Area */}
      <div className="lg:col-span-8 space-y-4 overflow-y-auto">
        {/* Source Grid Overlay */}
        <div className="studio-panel rounded-lg p-3 space-y-2">
          <div className="text-xs font-semibold text-zinc-300">
            Ảnh gốc + Đường cắt lưới ({cols}×{rows})
          </div>
          <div className="checkerboard rounded border border-[#2b2932] p-2 flex items-center justify-center min-h-[200px]">
            {!sourceImage ? (
              <p className="text-xs text-zinc-500">Mở ảnh sprite sheet hoặc chuyển từ Tab 2</p>
            ) : (
              <div className="relative inline-block">
                <img src={sourceImage} alt="Source sheet" className="max-h-60 block" />
                <div
                  className="absolute inset-0 pointer-events-none grid"
                  style={{
                    gridTemplateColumns: `repeat(${cols}, 1fr)`,
                    gridTemplateRows: `repeat(${rows}, 1fr)`,
                  }}
                >
                  {Array.from({ length: cols * rows }).map((_, i) => (
                    <div key={i} className="border border-amber-400/60" />
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Animation Player */}
        {result && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="studio-panel rounded-lg p-3 space-y-2">
              <div className="flex items-center justify-between">
                <div className="text-xs font-semibold text-[#b58938]">
                  Xem Trước Hoạt Ảnh
                </div>
                <button
                  onClick={() => setPlaying((p) => !p)}
                  className="px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-xs flex items-center gap-1"
                >
                  {playing ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                  {playing ? 'Dừng' : 'Chạy'}
                </button>
              </div>
              <div className="checkerboard rounded h-44 flex items-center justify-center border border-[#2b2932]">
                {currentFrameB64 && (
                  <img
                    src={toDataUrl(currentFrameB64)}
                    alt="Anim frame"
                    className="h-36 object-contain"
                    style={{ imageRendering: result.metadata.frame_width <= 128 ? 'pixelated' : 'auto' }}
                  />
                )}
              </div>
              <div className="flex items-center gap-2 text-xs text-zinc-400">
                <span>FPS ({fps})</span>
                <input
                  type="range"
                  min={1}
                  max={24}
                  value={fps}
                  onChange={(e) => setFps(Number(e.target.value))}
                  className="flex-1 accent-[#b58938]"
                />
                <span className="font-mono">
                  {(frameIdx % Math.max(1, currentFrames.length)) + 1}/{currentFrames.length}
                </span>
              </div>
              {result.metadata.rows > 1 && (
                <div className="flex flex-wrap gap-1">
                  {result.metadata.directions.map((d, idx) => (
                    <button
                      key={`${d}-${idx}`}
                      onClick={() => {
                        setActiveRow(idx);
                        setFrameIdx(0);
                      }}
                      className={`px-2 py-0.5 rounded text-[11px] font-mono ${
                        activeRow === idx
                          ? 'bg-[#b58938] text-[#0b0b0d] font-bold'
                          : 'bg-zinc-800 text-zinc-300'
                      }`}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="studio-panel rounded-lg p-3 space-y-2">
              <div className="text-xs font-semibold text-zinc-300">
                Sheet Đã Lắp ({result.metadata.sheet_width}×{result.metadata.sheet_height}px)
              </div>
              <div className="checkerboard rounded h-52 overflow-auto p-2 border border-[#2b2932] flex items-center justify-center">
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
