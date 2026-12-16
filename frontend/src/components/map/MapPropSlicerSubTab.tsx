import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Download,
  Merge,
  Pipette,
  PlusSquare,
  Scan,
  Trash2,
  Upload,
} from 'lucide-react';
import JSZip from 'jszip';
import { readFileAsDataUrl, stripDataUrl, toDataUrl } from '../../api/client';
import { browserRemoveBgChroma } from '../../engine/browserEngine';
import {
  applyMapColorGrading,
  createDefaultRigProp,
  cropCanvasRegion,
  dataUrlToImage,
  detectConnectedPropBoxes,
  imageToCanvas,
  MAP_COLOR_PRESET_LABELS,
  MapColorPreset,
  PropBox,
  RigPropItem,
  sanitizeSlug,
} from '../../utils/mapStudioEngine';
import type { ToastKind } from '../lucian/LucianToastStack';

interface Props {
  incomingImage: { dataUrl: string; name: string; ts: number } | null;
  onSendPropsToRig: (items: RigPropItem[]) => void;
  onNotify: (kind: ToastKind, title: string, subtitle?: string) => void;
}

export default function MapPropSlicerSubTab({ incomingImage, onSendPropsToRig, onNotify }: Props) {
  const [rawDataUrl, setRawDataUrl] = useState<string | null>(null);
  const [processedCanvas, setProcessedCanvas] = useState<HTMLCanvasElement | null>(null);
  const [sheetSize, setSheetSize] = useState({ w: 0, h: 0 });
  const [sheetName, setSheetName] = useState('floor1_props');

  const [tolerance, setTolerance] = useState(45);
  const [despill, setDespill] = useState(0.7);
  const [borderFlood, setBorderFlood] = useState(true);
  const [colorPreset, setColorPreset] = useState<MapColorPreset>('none');

  const [minNoisePx, setMinNoisePx] = useState(18);
  const [mergeDistPx, setMergeDistPx] = useState(12);
  const [boxes, setBoxes] = useState<PropBox[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [drawBoxMode, setDrawBoxMode] = useState(false);
  const [busy, setBusy] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragBoxRef = useRef<{ active: boolean; sx: number; sy: number; cx: number; cy: number }>({
    active: false,
    sx: 0,
    sy: 0,
    cx: 0,
    cy: 0,
  });
  const lastIncomingTsRef = useRef(0);

  const runAutoDetect = useCallback(
    (srcCanvas: HTMLCanvasElement, noise: number, mergeGap: number) => {
      const ctx = srcCanvas.getContext('2d');
      if (!ctx) return;
      const data = ctx.getImageData(0, 0, srcCanvas.width, srcCanvas.height);
      const found = detectConnectedPropBoxes(data, noise, mergeGap);
      setBoxes(found);
      setSelectedIds([]);
      return found;
    },
    [],
  );

  const processSheet = useCallback(
    async (dataUrl: string, name: string, runChroma: boolean, preset: MapColorPreset) => {
      setBusy(true);
      try {
        let workingUrl = dataUrl;
        if (runChroma) {
          const chromaRes = await browserRemoveBgChroma({
            image_base64: stripDataUrl(dataUrl),
            key_hex: '#FF00FF',
            tolerance,
            despill,
            border_flood: borderFlood,
          });
          workingUrl = toDataUrl(chromaRes.image_base64);
        }
        const img = await dataUrlToImage(workingUrl);
        const canvas = imageToCanvas(img);
        applyMapColorGrading(canvas, preset);
        setProcessedCanvas(canvas);
        setSheetSize({ w: canvas.width, h: canvas.height });
        setSheetName(sanitizeSlug(name.replace(/\.[^.]+$/, ''), 'props_sheet'));
        const found = runAutoDetect(canvas, minNoisePx, mergeDistPx) || [];
        onNotify('ok', `Đã xử lý & quét thấy ${found.length} Prop`, `${canvas.width}×${canvas.height}px`);
      } catch (e) {
        onNotify('err', 'Lỗi xử lý Prop Sheet', e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    },
    [borderFlood, despill, mergeDistPx, minNoisePx, onNotify, runAutoDetect, tolerance],
  );

  const handleLoadSheet = useCallback(
    async (dataUrl: string, name: string) => {
      setRawDataUrl(dataUrl);
      await processSheet(dataUrl, name, false, colorPreset);
    },
    [colorPreset, processSheet],
  );

  useEffect(() => {
    if (!incomingImage || incomingImage.ts === lastIncomingTsRef.current) return;
    lastIncomingTsRef.current = incomingImage.ts;
    handleLoadSheet(incomingImage.dataUrl, incomingImage.name);
  }, [incomingImage, handleLoadSheet]);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !processedCanvas) return;
    canvas.width = processedCanvas.width;
    canvas.height = processedCanvas.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(processedCanvas, 0, 0);

    const lineW = Math.max(2, Math.round(canvas.width / 420));
    const fontSize = Math.max(13, Math.round(canvas.width / 70));

    for (const box of boxes) {
      const selected = selectedIds.includes(box.id);
      ctx.save();
      ctx.strokeStyle = selected ? '#facc15' : '#a78bfa';
      ctx.fillStyle = selected ? 'rgba(250, 204, 21, 0.14)' : 'rgba(167, 139, 250, 0.08)';
      ctx.lineWidth = selected ? lineW * 1.6 : lineW;
      ctx.fillRect(box.x, box.y, box.w, box.h);
      ctx.strokeRect(box.x, box.y, box.w, box.h);

      ctx.font = `bold ${fontSize}px monospace`;
      const tw = ctx.measureText(box.name).width;
      const ly = Math.max(0, box.y - fontSize - 6);
      ctx.fillStyle = selected ? '#facc15' : '#a78bfa';
      ctx.fillRect(box.x, ly, tw + 10, fontSize + 6);
      ctx.fillStyle = '#0b0b0d';
      ctx.textBaseline = 'top';
      ctx.fillText(box.name, box.x + 5, ly + 3);
      ctx.restore();
    }

    const db = dragBoxRef.current;
    if (db.active) {
      ctx.save();
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = lineW * 1.4;
      ctx.setLineDash([8, 5]);
      ctx.strokeRect(
        Math.min(db.sx, db.cx),
        Math.min(db.sy, db.cy),
        Math.abs(db.cx - db.sx),
        Math.abs(db.cy - db.sy),
      );
      ctx.restore();
    }
  }, [boxes, processedCanvas, selectedIds]);

  useEffect(() => {
    redraw();
  }, [redraw]);

  const toCanvasCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current!;
    const r = c.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width) * c.width,
      y: ((e.clientY - r.top) / r.height) * c.height,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!processedCanvas) return;
    const pt = toCanvasCoords(e);

    if (drawBoxMode) {
      dragBoxRef.current = { active: true, sx: pt.x, sy: pt.y, cx: pt.x, cy: pt.y };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    // Pick smallest matching box containing click point
    const hits = boxes
      .filter((b) => pt.x >= b.x && pt.x <= b.x + b.w && pt.y >= b.y && pt.y <= b.y + b.h)
      .sort((a, b) => a.w * a.h - b.w * b.h);
    if (hits.length === 0) {
      setSelectedIds([]);
      return;
    }
    const picked = hits[0].id;
    if (e.shiftKey) {
      setSelectedIds((prev) =>
        prev.includes(picked) ? prev.filter((id) => id !== picked) : [...prev, picked],
      );
    } else {
      setSelectedIds([picked]);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragBoxRef.current.active) return;
    const pt = toCanvasCoords(e);
    dragBoxRef.current.cx = pt.x;
    dragBoxRef.current.cy = pt.y;
    redraw();
  };

  const handlePointerUp = () => {
    const db = dragBoxRef.current;
    if (!db.active) return;
    db.active = false;
    const x = Math.round(Math.min(db.sx, db.cx));
    const y = Math.round(Math.min(db.sy, db.cy));
    const w = Math.round(Math.abs(db.cx - db.sx));
    const h = Math.round(Math.abs(db.cy - db.sy));
    if (w >= 8 && h >= 8) {
      const next: PropBox = {
        id: `box-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: `prop_${String(boxes.length + 1).padStart(2, '0')}`,
        x,
        y,
        w,
        h,
      };
      setBoxes((prev) => [...prev, next]);
      setSelectedIds([next.id]);
      setDrawBoxMode(false);
    } else {
      redraw();
    }
  };

  const handleMergeSelected = () => {
    if (selectedIds.length < 2) return;
    const targets = boxes.filter((b) => selectedIds.includes(b.id));
    const x1 = Math.min(...targets.map((b) => b.x));
    const y1 = Math.min(...targets.map((b) => b.y));
    const x2 = Math.max(...targets.map((b) => b.x + b.w));
    const y2 = Math.max(...targets.map((b) => b.y + b.h));
    const merged: PropBox = {
      id: `box-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: targets[0].name,
      x: x1,
      y: y1,
      w: x2 - x1,
      h: y2 - y1,
    };
    setBoxes((prev) => [...prev.filter((b) => !selectedIds.includes(b.id)), merged]);
    setSelectedIds([merged.id]);
    onNotify('ok', `Đã gộp ${targets.length} khung thành "${merged.name}"`);
  };

  const handleDeleteSelected = () => {
    if (selectedIds.length === 0) return;
    setBoxes((prev) => prev.filter((b) => !selectedIds.includes(b.id)));
    setSelectedIds([]);
  };

  const handleSendAllToRig = () => {
    if (!processedCanvas || boxes.length === 0) {
      onNotify('err', 'Chưa có khung Prop nào để gửi');
      return;
    }
    const items: RigPropItem[] = boxes.map((box) => {
      const crop = cropCanvasRegion(processedCanvas, box, 1);
      return createDefaultRigProp(box.name, crop.dataUrl, crop.width, crop.height);
    });
    onSendPropsToRig(items);
  };

  const handleDownloadDecalsZip = async () => {
    if (!processedCanvas || boxes.length === 0) {
      onNotify('err', 'Chưa có khung Prop nào để xuất ZIP');
      return;
    }
    setBusy(true);
    try {
      const zip = new JSZip();
      for (const box of boxes) {
        const crop = cropCanvasRegion(processedCanvas, box, 1);
        const slug = sanitizeSlug(box.name, 'decal');
        const idx = crop.dataUrl.indexOf(',');
        const raw = crop.dataUrl.slice(idx + 1);
        zip.file(`${slug}.png`, raw, { base64: true });
      }
      const blob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${sheetName || 'decals'}_png.zip`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      onNotify('ok', `Đã tải ZIP ${boxes.length} PNG (Decals)`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      <div className="lg:col-span-8 studio-panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <label className="studio-btn-secondary px-3 py-1.5 text-xs flex items-center gap-1.5 cursor-pointer">
              <Upload className="w-3.5 h-3.5" /> Nạp Prop Sheet
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const url = await readFileAsDataUrl(f);
                  handleLoadSheet(url, f.name);
                  e.target.value = '';
                }}
              />
            </label>
            {sheetSize.w > 0 && (
              <span className="studio-badge px-2.5 py-1 text-[11px] font-mono">
                {sheetSize.w}×{sheetSize.h}px · {boxes.length} khung
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setDrawBoxMode((m) => !m)}
              disabled={!processedCanvas}
              className={`${drawBoxMode ? 'studio-btn-primary' : 'studio-btn-secondary'} px-2.5 py-1.5 text-[11px] flex items-center gap-1`}
            >
              <PlusSquare className="w-3.5 h-3.5" /> {drawBoxMode ? 'Kéo vẽ khung...' : 'Vẽ khung mới'}
            </button>
            <button
              type="button"
              onClick={handleMergeSelected}
              disabled={selectedIds.length < 2}
              className="studio-btn-secondary px-2.5 py-1.5 text-[11px] flex items-center gap-1"
              title="Giữ Shift + Click chọn nhiều khung để gộp"
            >
              <Merge className="w-3.5 h-3.5" /> Gộp ({selectedIds.length})
            </button>
            <button
              type="button"
              onClick={handleDeleteSelected}
              disabled={selectedIds.length === 0}
              className="studio-btn-secondary px-2.5 py-1.5 text-[11px] flex items-center gap-1 text-red-400"
            >
              <Trash2 className="w-3.5 h-3.5" /> Xóa
            </button>
          </div>
        </div>

        <div
          className="rounded-2xl border min-h-[450px] flex items-center justify-center p-3 overflow-auto"
          style={{
            borderColor: 'var(--ux-border)',
            background:
              'repeating-conic-gradient(#1f1f24 0% 25%, #16161a 0% 50%) 50% / 20px 20px',
          }}
        >
          {processedCanvas ? (
            <canvas
              ref={canvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              style={{ cursor: drawBoxMode ? 'crosshair' : 'pointer', touchAction: 'none' }}
              className="max-w-full max-h-[620px] w-auto h-auto rounded-lg shadow-2xl"
            />
          ) : (
            <div className="text-center space-y-2 p-8">
              <p className="text-sm font-semibold">Nạp ảnh Prop Sheet nền #FF00FF</p>
              <p className="text-xs studio-muted">
                Hỗ trợ kéo thả ảnh / Ctrl+V trực tiếp. Sau khi đục nền, hệ thống tự đóng khung từng vật thể liên thông.
              </p>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSendAllToRig}
            disabled={!processedCanvas || boxes.length === 0 || busy}
            className="studio-btn-primary px-4 py-2 text-xs flex items-center gap-1.5"
          >
            <ArrowRight className="w-3.5 h-3.5" /> Đưa tất cả sang bước Rig Prop ({boxes.length})
          </button>
          <button
            type="button"
            onClick={handleDownloadDecalsZip}
            disabled={!processedCanvas || boxes.length === 0 || busy}
            className="studio-btn-secondary px-3.5 py-2 text-xs flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" /> Tải ZIP tất cả PNG (Decals)
          </button>
          <span className="text-[11px] studio-muted ml-auto">
            Mẹo: giữ <strong>Shift + Click</strong> để chọn 2 khung rồi bấm <strong>Gộp</strong>.
          </span>
        </div>
      </div>

      {/* Right Controls */}
      <div className="lg:col-span-4 space-y-3">
        {/* Chroma Key */}
        <div className="studio-panel p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-bold">
            <Pipette className="w-3.5 h-3.5" style={{ color: '#d946ef' }} /> Tách nền Chroma Key (#FF00FF)
          </div>
          <div className="space-y-1 text-[11px] studio-muted">
            <div className="flex justify-between"><span>Tolerance</span><span className="font-mono">{tolerance}</span></div>
            <input type="range" min={10} max={120} value={tolerance} onChange={(e) => setTolerance(Number(e.target.value))} className="w-full studio-range" />
            <div className="flex justify-between"><span>Despill</span><span className="font-mono">{Math.round(despill * 100)}%</span></div>
            <input type="range" min={0} max={1} step={0.05} value={despill} onChange={(e) => setDespill(Number(e.target.value))} className="w-full studio-range" />
          </div>
          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input type="checkbox" checked={borderFlood} onChange={(e) => setBorderFlood(e.target.checked)} />
            Chỉ đục từ 4 biên (an toàn chi tiết bên trong)
          </label>
          <div className="space-y-1">
            <label className="studio-label block">Đồng bộ tông màu Grimdark</label>
            <select
              className="studio-input w-full px-2.5 py-2 text-xs"
              value={colorPreset}
              onChange={(e) => setColorPreset(e.target.value as MapColorPreset)}
            >
              {(Object.keys(MAP_COLOR_PRESET_LABELS) as MapColorPreset[]).map((k) => (
                <option key={k} value={k}>
                  {MAP_COLOR_PRESET_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            disabled={!rawDataUrl || busy}
            onClick={() => rawDataUrl && processSheet(rawDataUrl, sheetName, true, colorPreset)}
            className="studio-btn-primary w-full py-2 text-xs"
          >
            {busy ? 'Đang xử lý...' : 'Tách nền #FF00FF + Quét Prop'}
          </button>
        </div>

        {/* Connected-Components Settings */}
        <div className="studio-panel p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-bold">
            <Scan className="w-3.5 h-3.5 studio-accent-text" /> Cắt Tự Động Theo Vật Thể
          </div>
          <div className="space-y-1 text-[11px] studio-muted">
            <div className="flex justify-between"><span>Bỏ nhiễu nhỏ &lt;</span><span className="font-mono">{minNoisePx} px</span></div>
            <input type="range" min={4} max={80} value={minNoisePx} onChange={(e) => setMinNoisePx(Number(e.target.value))} className="w-full studio-range" />
            <div className="flex justify-between"><span>Gộp mảnh gần nhau &lt;</span><span className="font-mono">{mergeDistPx} px</span></div>
            <input type="range" min={0} max={80} value={mergeDistPx} onChange={(e) => setMergeDistPx(Number(e.target.value))} className="w-full studio-range" />
          </div>
          <button
            type="button"
            disabled={!processedCanvas || busy}
            onClick={() => {
              if (!processedCanvas) return;
              const found = runAutoDetect(processedCanvas, minNoisePx, mergeDistPx) || [];
              onNotify('ok', `Đã quét lại: ${found.length} khung Prop`);
            }}
            className="studio-btn-secondary w-full py-2 text-xs"
          >
            Quét lại khung tự động
          </button>
        </div>

        {/* Prop Rename List */}
        <div className="studio-panel p-4 space-y-2">
          <h3 className="text-xs font-bold">Danh sách Prop ({boxes.length})</h3>
          <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
            {boxes.length === 0 ? (
              <p className="text-[11px] studio-muted">Chưa có khung nào. Nạp ảnh rồi bấm "Tách nền #FF00FF + Quét Prop".</p>
            ) : (
              boxes.map((box) => {
                const selected = selectedIds.includes(box.id);
                return (
                  <div
                    key={box.id}
                    onClick={(e) => {
                      if (e.shiftKey) {
                        setSelectedIds((prev) =>
                          prev.includes(box.id) ? prev.filter((id) => id !== box.id) : [...prev, box.id],
                        );
                      } else {
                        setSelectedIds([box.id]);
                      }
                    }}
                    className="studio-card-soft px-2 py-1.5 flex items-center gap-2 border cursor-pointer"
                    style={{
                      borderColor: selected ? '#facc15' : 'transparent',
                    }}
                  >
                    <input
                      className="studio-input flex-1 px-2 py-1 text-[11px] font-mono"
                      value={box.name}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => {
                        const val = e.target.value;
                        setBoxes((prev) =>
                          prev.map((b) => (b.id === box.id ? { ...b, name: val } : b)),
                        );
                      }}
                    />
                    <span className="text-[10px] font-mono studio-muted shrink-0">
                      {box.w}×{box.h}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setBoxes((prev) => prev.filter((b) => b.id !== box.id));
                        setSelectedIds((prev) => prev.filter((id) => id !== box.id));
                      }}
                      className="text-red-400 hover:text-red-300 p-1 cursor-pointer"
                      title="Xóa khung"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
