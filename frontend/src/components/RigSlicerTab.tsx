import React, { useEffect, useRef, useState } from 'react';
import {
  Brush,
  Eraser,
  Lasso,
  Crosshair,
  Eye,
  EyeOff,
  Trash2,
  Wand2,
  Download,
  FolderOutput,
  Play,
  RotateCcw,
  Scissors,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  api,
  downloadBase64File,
  loadImageElement,
  stripDataUrl,
  toDataUrl,
} from '../api/client';

interface Props {
  sourceImage: string | null;
  assetName: string;
  godotDir: string;
}

type PresetId = 'enemy_6' | 'character_5';
type ToolId = 'brush' | 'eraser' | 'lasso' | 'pivot';

const PRESET_DEFS: Record<PresetId, { id: string; label: string; color: string }[]> = {
  enemy_6: [
    { id: 'head', label: 'head (Đầu)', color: '#f59e0b' },
    { id: 'torso', label: 'torso (Thân)', color: '#3b82f6' },
    { id: 'left_arm', label: 'left_arm (Tay trái)', color: '#10b981' },
    { id: 'right_arm', label: 'right_arm (Tay phải)', color: '#ef4444' },
    { id: 'left_leg', label: 'left_leg (Chân trái)', color: '#a855f7' },
    { id: 'right_leg', label: 'right_leg (Chân phải)', color: '#ec4899' },
    { id: 'weapon', label: 'weapon (Vũ khí 2 tay)', color: '#0ea5e9' },
  ],
  character_5: [
    { id: 'body', label: 'body (Thân + Đầu)', color: '#3b82f6' },
    { id: 'left_arm', label: 'left_arm (Tay trái)', color: '#10b981' },
    { id: 'right_arm', label: 'right_arm (Tay phải)', color: '#ef4444' },
    { id: 'left_leg', label: 'left_leg (Chân trái)', color: '#a855f7' },
    { id: 'right_leg', label: 'right_leg (Chân phải)', color: '#ec4899' },
  ],
};

function hexToRgbTuple(hex: string): [number, number, number] {
  const c = hex.replace('#', '');
  return [
    parseInt(c.slice(0, 2), 16),
    parseInt(c.slice(2, 4), 16),
    parseInt(c.slice(4, 6), 16),
  ];
}

interface SeverState {
  time: number;
  vx: number;
  vy: number;
  spin: number;
}

export default function RigSlicerTab({ sourceImage, assetName, godotDir }: Props) {
  const [preset, setPreset] = useState<PresetId>('enemy_6');
  const [activeLayer, setActiveLayer] = useState<string>('head');
  const [tool, setTool] = useState<ToolId>('brush');
  const [brushSize, setBrushSize] = useState(24);
  const [zoom, setZoom] = useState(1);

  const [visibleLayers, setVisibleLayers] = useState<Record<string, boolean>>({});
  const [pivots, setPivots] = useState<Record<string, [number, number]>>({});
  const [pixelCounts, setPixelCounts] = useState<Record<string, number>>({});
  const [imgSize, setImgSize] = useState<[number, number] | null>(null);
  const [maskVersion, setMaskVersion] = useState(0);

  const [sameCanvas, setSameCanvas] = useState(true);
  const [stumpBacking, setStumpBacking] = useState(true);
  const [generateTres, setGenerateTres] = useState(true);
  const [rigName, setRigName] = useState(assetName || 'gate_guard');
  const [exportDir, setExportDir] = useState(`${godotDir}\\rigs`);

  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Live animation & sever preview state
  const [isBreathing, setIsBreathing] = useState(true);
  const severedRef = useRef<Record<string, SeverState>>({});
  const [severedIds, setSeveredIds] = useState<string[]>([]);

  const baseImgRef = useRef<HTMLImageElement | null>(null);
  const maskCanvasesRef = useRef<Record<string, HTMLCanvasElement>>({});
  const partCanvasesRef = useRef<Record<string, HTMLCanvasElement>>({});
  const viewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const isDrawingRef = useRef(false);
  const lassoPtsRef = useRef<{ x: number; y: number }[]>([]);

  const layers = PRESET_DEFS[preset];

  useEffect(() => {
    setRigName(assetName || 'gate_guard');
  }, [assetName]);

  useEffect(() => {
    setExportDir(`${godotDir}\\rigs`);
  }, [godotDir]);

  // Reset layers on preset change
  useEffect(() => {
    const first = PRESET_DEFS[preset][0].id;
    setActiveLayer(first);
    const vis: Record<string, boolean> = {};
    PRESET_DEFS[preset].forEach((l) => {
      vis[l.id] = true;
    });
    setVisibleLayers(vis);
    severedRef.current = {};
    setSeveredIds([]);
    if (imgSize) initBlankMasks(imgSize[0], imgSize[1], preset);
    setMaskVersion((v) => v + 1);
  }, [preset]);

  const initBlankMasks = (w: number, h: number, p: PresetId) => {
    const next: Record<string, HTMLCanvasElement> = {};
    PRESET_DEFS[p].forEach((l) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      next[l.id] = c;
    });
    maskCanvasesRef.current = next;
  };

  // Load source image into ref and reset masks
  useEffect(() => {
    if (!sourceImage) {
      baseImgRef.current = null;
      setImgSize(null);
      return;
    }
    loadImageElement(sourceImage).then((el) => {
      baseImgRef.current = el;
      const w = el.naturalWidth;
      const h = el.naturalHeight;
      setImgSize([w, h]);
      initBlankMasks(w, h, preset);
      const vis: Record<string, boolean> = {};
      const piv: Record<string, [number, number]> = {};
      PRESET_DEFS[preset].forEach((l) => {
        vis[l.id] = true;
        piv[l.id] = [Math.round(w / 2), Math.round(h / 2)];
      });
      setVisibleLayers(vis);
      setPivots(piv);
      setPixelCounts({});
      severedRef.current = {};
      setSeveredIds([]);
      setMaskVersion((v) => v + 1);
    });
  }, [sourceImage]);

  const rebuildPartTexturesAndCounts = () => {
    const img = baseImgRef.current;
    if (!img || !imgSize) return;
    const [w, h] = imgSize;
    const counts: Record<string, number> = {};
    const parts: Record<string, HTMLCanvasElement> = {};

    layers.forEach((l) => {
      const mc = maskCanvasesRef.current[l.id];
      if (!mc) return;
      const pc = document.createElement('canvas');
      pc.width = w;
      pc.height = h;
      const pctx = pc.getContext('2d')!;
      pctx.drawImage(img, 0, 0);
      pctx.globalCompositeOperation = 'destination-in';
      pctx.drawImage(mc, 0, 0);
      pctx.globalCompositeOperation = 'source-over';
      parts[l.id] = pc;

      // Fast sampled pixel count to keep UI responsive on large canvases
      const step = Math.max(1, Math.floor(Math.max(w, h) / 256));
      const mdata = mc.getContext('2d')!.getImageData(0, 0, w, h).data;
      let count = 0;
      for (let y = 0; y < h; y += step) {
        for (let x = 0; x < w; x += step) {
          if (mdata[(y * w + x) * 4 + 3] > 20) count += step * step;
        }
      }
      counts[l.id] = count;
    });

    partCanvasesRef.current = parts;
    setPixelCounts(counts);
  };

  // Render main editing canvas
  const renderEditor = () => {
    const vc = viewCanvasRef.current;
    const img = baseImgRef.current;
    if (!vc || !img || !imgSize) return;
    const [w, h] = imgSize;
    if (vc.width !== w || vc.height !== h) {
      vc.width = w;
      vc.height = h;
    }
    const ctx = vc.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);
    ctx.globalAlpha = 0.88;
    ctx.drawImage(img, 0, 0);
    ctx.globalAlpha = 1;

    // Layer mask overlays
    layers.forEach((l) => {
      if (!visibleLayers[l.id]) return;
      const mc = maskCanvasesRef.current[l.id];
      if (!mc) return;
      ctx.save();
      ctx.globalAlpha = l.id === activeLayer ? 0.55 : 0.28;
      ctx.drawImage(mc, 0, 0);
      ctx.restore();
    });

    // Pivot markers
    layers.forEach((l) => {
      if (!visibleLayers[l.id]) return;
      const piv = pivots[l.id];
      if (!piv) return;
      const [px, py] = piv;
      const isAct = l.id === activeLayer;
      ctx.save();
      ctx.strokeStyle = isAct ? '#ffffff' : l.color;
      ctx.fillStyle = l.color;
      ctx.lineWidth = isAct ? 3 : 2;
      const r = isAct ? Math.max(8, Math.min(w, h) * 0.015) : Math.max(5, Math.min(w, h) * 0.01);
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(px - r * 1.8, py);
      ctx.lineTo(px + r * 1.8, py);
      ctx.moveTo(px, py - r * 1.8);
      ctx.lineTo(px, py + r * 1.8);
      ctx.stroke();
      ctx.restore();
    });

    // Lasso path preview
    const pts = lassoPtsRef.current;
    if (pts.length > 1) {
      ctx.save();
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      pts.slice(1).forEach((p) => ctx.lineTo(p.x, p.y));
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }
  };

  useEffect(() => {
    rebuildPartTexturesAndCounts();
    renderEditor();
  }, [maskVersion, visibleLayers, activeLayer, pivots, imgSize]);

  // Live animation & sever preview loop
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const pc = previewCanvasRef.current;
      if (pc && imgSize) {
        const [w, h] = imgSize;
        if (pc.width !== w || pc.height !== h) {
          pc.width = w;
          pc.height = h;
        }
        const ctx = pc.getContext('2d')!;
        ctx.clearRect(0, 0, w, h);

        const t = now / 1000;
        const breathe = isBreathing ? Math.sin(t * 2.2) : 0;

        // Draw back-to-front order
        const order =
          preset === 'enemy_6'
            ? ['left_leg', 'right_leg', 'torso', 'left_arm', 'right_arm', 'head', 'weapon']
            : ['left_leg', 'right_leg', 'body', 'left_arm', 'right_arm'];

        order.forEach((id) => {
          const partCanvas = partCanvasesRef.current[id];
          if (!partCanvas) return;
          const piv = pivots[id] || [w / 2, h / 2];
          const [px, py] = piv;
          ctx.save();

          const sev = severedRef.current[id];
          if (sev) {
            sev.time += dt;
            const tx = sev.vx * sev.time;
            const ty = sev.vy * sev.time + 0.5 * 1400 * sev.time * sev.time;
            const rot = sev.spin * sev.time;
            ctx.translate(px + tx, py + Math.min(ty, h * 0.9));
            ctx.rotate(rot);
            ctx.globalAlpha = Math.max(0.25, 1 - sev.time * 0.25);
            ctx.drawImage(partCanvas, -px, -py);
          } else {
            let dy = 0;
            let rot = 0;
            if (isBreathing) {
              if (id === 'torso' || id === 'body') dy = breathe * (h * 0.008);
              else if (id === 'head') {
                dy = breathe * (h * 0.012);
                rot = breathe * 0.025;
              } else if (id === 'left_arm') {
                dy = breathe * (h * 0.009);
                rot = breathe * 0.05;
              } else if (id === 'right_arm') {
                dy = breathe * (h * 0.009);
                rot = -breathe * 0.05;
              } else if (id === 'weapon') {
                dy = breathe * (h * 0.009);
                rot = -breathe * 0.04;
              }
            }
            ctx.translate(px, py + dy);
            ctx.rotate(rot);
            ctx.drawImage(partCanvas, -px, -py);
          }
          ctx.restore();
        });
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [imgSize, pivots, isBreathing, preset]);

  const handleAutoSegment = async () => {
    if (!sourceImage || !imgSize) return;
    setError(null);
    setBusyMsg('Đang tự động tách chi & gợi ý khớp xoay...');
    try {
      const res = await api.rigAutoSegment({
        image_base64: stripDataUrl(sourceImage),
        preset,
      });
      const [w, h] = res.canvas_size;
      const nextMasks: Record<string, HTMLCanvasElement> = {};
      await Promise.all(
        layers.map(async (l) => {
          const c = document.createElement('canvas');
          c.width = w;
          c.height = h;
          const b64 = res.masks[l.id];
          if (b64) {
            const el = await loadImageElement(toDataUrl(b64));
            c.getContext('2d')!.drawImage(el, 0, 0);
          }
          nextMasks[l.id] = c;
        }),
      );
      maskCanvasesRef.current = nextMasks;
      setPivots(res.pivots);
      setMaskVersion((v) => v + 1);
      setStatusMsg('Đã tự động tách xong! Hãy dùng Cọ / Tẩy / Lasso / Pivot để chỉnh tinh nếu cần.');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyMsg(null);
    }
  };

  const getCoords = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const vc = viewCanvasRef.current!;
    const rect = vc.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * vc.width,
      y: ((e.clientY - rect.top) / rect.height) * vc.height,
    };
  };

  const paintBrushAt = (x: number, y: number, mode: 'brush' | 'eraser') => {
    const mc = maskCanvasesRef.current[activeLayer];
    const def = layers.find((l) => l.id === activeLayer);
    if (!mc || !def) return;
    const ctx = mc.getContext('2d')!;
    if (mode === 'brush') {
      const [r, g, b] = hexToRgbTuple(def.color);
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.beginPath();
      ctx.arc(x, y, brushSize, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.beginPath();
      ctx.arc(x, y, brushSize, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
    }
    renderEditor();
  };

  const onMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!imgSize) return;
    const pt = getCoords(e);
    if (tool === 'pivot') {
      setPivots((prev) => ({
        ...prev,
        [activeLayer]: [Math.round(pt.x), Math.round(pt.y)],
      }));
      setStatusMsg(`Đã đặt Pivot khớp cho "${activeLayer}" tại (${Math.round(pt.x)}, ${Math.round(pt.y)})`);
      return;
    }
    if (tool === 'lasso') {
      isDrawingRef.current = true;
      lassoPtsRef.current = [pt];
      return;
    }
    isDrawingRef.current = true;
    paintBrushAt(pt.x, pt.y, tool);
  };

  const onMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || !imgSize) return;
    const pt = getCoords(e);
    if (tool === 'lasso') {
      lassoPtsRef.current.push(pt);
      renderEditor();
      return;
    }
    if (tool === 'brush' || tool === 'eraser') {
      paintBrushAt(pt.x, pt.y, tool);
    }
  };

  const onMouseUp = () => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    if (tool === 'lasso' && lassoPtsRef.current.length >= 3) {
      const mc = maskCanvasesRef.current[activeLayer];
      const def = layers.find((l) => l.id === activeLayer);
      if (mc && def) {
        const [r, g, b] = hexToRgbTuple(def.color);
        const ctx = mc.getContext('2d')!;
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.beginPath();
        ctx.moveTo(lassoPtsRef.current[0].x, lassoPtsRef.current[0].y);
        lassoPtsRef.current.slice(1).forEach((p) => ctx.lineTo(p.x, p.y));
        ctx.closePath();
        ctx.fill();
      }
      lassoPtsRef.current = [];
    }
    setMaskVersion((v) => v + 1);
  };

  const handleClearLayer = (id: string) => {
    const mc = maskCanvasesRef.current[id];
    if (!mc) return;
    mc.getContext('2d')!.clearRect(0, 0, mc.width, mc.height);
    setMaskVersion((v) => v + 1);
  };

  const handleSeverTest = (id: string) => {
    if (id === 'torso' || id === 'body') return;
    const dir = id.includes('left') ? -1 : id.includes('right') ? 1 : 0.6;
    severedRef.current[id] = {
      time: 0,
      vx: dir * 180 + (Math.random() - 0.5) * 60,
      vy: -260,
      spin: dir * 5.2,
    };
    setSeveredIds(Object.keys(severedRef.current));
  };

  const handleResetSever = () => {
    severedRef.current = {};
    setSeveredIds([]);
  };

  const handleExport = async (writeToGodot: boolean) => {
    if (!sourceImage) return;
    setError(null);
    setBusyMsg(writeToGodot ? 'Đang xuất sang Godot...' : 'Đang đóng gói ZIP...');
    try {
      const masksPayload: Record<string, string> = {};
      layers.forEach((l) => {
        const mc = maskCanvasesRef.current[l.id];
        if (mc) masksPayload[l.id] = stripDataUrl(mc.toDataURL('image/png'));
      });
      const res = await api.rigExport({
        image_base64: stripDataUrl(sourceImage),
        masks: masksPayload,
        pivots,
        rig_name: rigName,
        preset,
        same_canvas: sameCanvas,
        stump_backing: stumpBacking,
        generate_tres: generateTres,
        export_dir: writeToGodot ? exportDir : null,
      });
      if (writeToGodot && res.written_path) {
        setStatusMsg(`Đã xuất ${res.files.length} file vào: ${res.written_path}`);
      } else {
        downloadBase64File(res.zip_base64, res.zip_filename, 'application/zip');
        setStatusMsg(`Đã tải ZIP: ${res.zip_filename} (${res.files.length} file)`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyMsg(null);
    }
  };

  if (!sourceImage) {
    return (
      <div className="studio-panel rounded-lg p-12 text-center text-zinc-400 space-y-2">
        <Scissors className="w-10 h-10 mx-auto opacity-40" />
        <p className="text-sm font-medium text-zinc-200">Chưa có ảnh nhân vật / quái vật</p>
        <p className="text-xs">Hãy mở ảnh và tách nền ở <strong>Tab 2 (Tách Nền & Xóa Logo)</strong> rồi bấm <strong>"→ Tách Chi (Rig)"</strong>.</p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-3 h-full">
      {/* Left Photopea Toolbar */}
      <div className="xl:col-span-1 studio-panel rounded-lg p-2 flex xl:flex-col items-center gap-2">
        {(
          [
            { id: 'brush', label: 'Cọ', icon: Brush },
            { id: 'eraser', label: 'Tẩy', icon: Eraser },
            { id: 'lasso', label: 'Lasso', icon: Lasso },
            { id: 'pivot', label: 'Pivot', icon: Crosshair },
          ] as { id: ToolId; label: string; icon: React.ComponentType<{ className?: string }> }[]
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => setTool(id)}
            className={`w-full py-2 px-1 rounded flex flex-col items-center gap-1 text-[10px] font-medium border transition ${
              tool === id
                ? 'bg-[#b58938]/25 border-[#b58938] text-[#e5e0d8]'
                : 'bg-[#0f0f13] border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
            title={label}
          >
            <Icon className="w-4 h-4" />
            <span>{label}</span>
          </button>
        ))}

        <div className="w-full border-t border-[#2b2932] pt-2 px-1 space-y-1 text-center">
          <div className="text-[10px] text-zinc-400">Cỡ {brushSize}</div>
          <input
            type="range"
            min={4}
            max={90}
            value={brushSize}
            onChange={(e) => setBrushSize(Number(e.target.value))}
            className="w-full accent-[#b58938]"
          />
        </div>

        <div className="flex xl:flex-col gap-1 w-full pt-1">
          <button
            onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
            className="p-1.5 rounded bg-zinc-800 hover:bg-zinc-700 flex items-center justify-center"
            title="Phóng to"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
            className="p-1.5 rounded bg-zinc-800 hover:bg-zinc-700 flex items-center justify-center"
            title="Thu nhỏ"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Center Canvas */}
      <div className="xl:col-span-6 studio-panel rounded-lg p-3 flex flex-col gap-2 min-h-[540px]">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#2b2932]">
          <div className="flex items-center gap-2">
            <select
              className="studio-input px-2.5 py-1 text-xs"
              value={preset}
              onChange={(e) => setPreset(e.target.value as PresetId)}
            >
              <option value="enemy_6">Quái vật Combat (6 lớp + weapon)</option>
              <option value="character_5">Nhân vật / Đồng hành (5 lớp)</option>
            </select>
            <button
              onClick={handleAutoSegment}
              disabled={!!busyMsg}
              className="px-3 py-1.5 rounded bg-[#b58938] hover:bg-[#c99b44] text-[#0b0b0d] text-xs font-semibold flex items-center gap-1.5"
            >
              <Wand2 className="w-3.5 h-3.5" /> Tự động tách chi
            </button>
          </div>
          <div className="text-xs text-zinc-400 font-mono">
            {imgSize ? `${imgSize[0]}×${imgSize[1]}px` : ''} · {Math.round(zoom * 100)}%
          </div>
        </div>

        <div className="relative flex-1 checkerboard rounded-md overflow-auto flex items-center justify-center border border-[#2b2932] p-2">
          <canvas
            ref={viewCanvasRef}
            onMouseDown={onMouseDown}
            onMouseMove={onMouseMove}
            onMouseUp={onMouseUp}
            onMouseLeave={onMouseUp}
            style={{
              maxHeight: `${60 * zoom}vh`,
              width: 'auto',
              cursor:
                tool === 'pivot' ? 'crosshair' : tool === 'lasso' ? 'cell' : 'crosshair',
            }}
            className="block select-none"
          />
          {busyMsg && (
            <div className="absolute inset-0 bg-black/70 flex flex-col items-center justify-center gap-2">
              <div className="w-7 h-7 border-2 border-[#b58938] border-t-transparent rounded-full animate-spin" />
              <span className="text-xs">{busyMsg}</span>
            </div>
          )}
        </div>

        <div className="text-xs min-h-[18px]">
          {error && <span className="text-red-400">{error}</span>}
          {!error && statusMsg && <span className="text-emerald-400">{statusMsg}</span>}
        </div>
      </div>

      {/* Right Layers + Live Sever Preview + Export */}
      <div className="xl:col-span-5 space-y-3 overflow-y-auto">
        {/* Layers List */}
        <div className="studio-panel rounded-lg p-3 space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wider text-[#b58938]">
            Layers ({layers.length} lớp chi)
          </div>
          <div className="space-y-1">
            {layers.map((l) => {
              const isAct = l.id === activeLayer;
              const vis = visibleLayers[l.id] ?? true;
              const cnt = pixelCounts[l.id] || 0;
              return (
                <div
                  key={l.id}
                  onClick={() => setActiveLayer(l.id)}
                  className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded cursor-pointer border text-xs transition ${
                    isAct
                      ? 'bg-[#221f29] border-[#b58938]'
                      : 'bg-[#0f0f13] border-transparent hover:border-[#322f3a]'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setVisibleLayers((v) => ({ ...v, [l.id]: !vis }));
                      }}
                      className="text-zinc-400 hover:text-white"
                    >
                      {vis ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5 opacity-40" />}
                    </button>
                    <span className="w-3 h-3 rounded-sm shrink-0" style={{ backgroundColor: l.color }} />
                    <span className="truncate font-medium">{l.label}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[10px] font-mono text-zinc-500">
                      {cnt > 0 ? `~${Math.round(cnt / 1000)}k px` : 'trống'}
                    </span>
                    {l.id !== 'torso' && l.id !== 'body' && cnt > 0 && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSeverTest(l.id);
                        }}
                        className="px-1.5 py-0.5 rounded bg-red-950/70 hover:bg-red-800 text-[10px] text-red-200 border border-red-800/60"
                        title="Chặt thử chi này"
                      >
                        Chặt thử
                      </button>
                    )}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleClearLayer(l.id);
                      }}
                      className="text-zinc-500 hover:text-red-400"
                      title="Xóa lớp này"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Live Breathing & Sever Test */}
        <div className="studio-panel rounded-lg p-3 space-y-2">
          <div className="flex items-center justify-between">
            <div className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
              Preview Thở (sin) & Chi Rơi
            </div>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setIsBreathing((b) => !b)}
                className={`px-2 py-1 rounded text-[11px] flex items-center gap-1 border ${
                  isBreathing ? 'bg-emerald-950 border-emerald-600 text-emerald-200' : 'bg-zinc-800 border-transparent'
                }`}
              >
                <Play className="w-3 h-3" /> {isBreathing ? 'Đang thở' : 'Tắt thở'}
              </button>
              {severedIds.length > 0 && (
                <button
                  onClick={handleResetSever}
                  className="px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-[11px] flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" /> Ghép lại
                </button>
              )}
            </div>
          </div>
          <div className="checkerboard rounded h-44 flex items-center justify-center overflow-hidden border border-[#2b2932]">
            <canvas ref={previewCanvasRef} className="max-h-full w-auto block" />
          </div>
        </div>

        {/* Export Godot */}
        <div className="studio-panel rounded-lg p-3 space-y-2.5">
          <div className="text-xs font-semibold uppercase tracking-wider text-[#b58938]">
            Xuất Godot Modular Rig
          </div>
          <div className="grid grid-cols-1 gap-1.5 text-xs">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={sameCanvas}
                onChange={(e) => setSameCanvas(e.target.checked)}
                className="accent-[#b58938]"
              />
              Cùng kích thước Canvas (W×H) — khuyến nghị Giai đoạn 1
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={stumpBacking}
                onChange={(e) => setStumpBacking(e.target.checked)}
                className="accent-[#b58938]"
              />
              Tạo khớp cụt (Stump Backing tối màu) tránh hở lỗ
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={generateTres}
                onChange={(e) => setGenerateTres(e.target.checked)}
                className="accent-[#b58938]"
              />
              Sinh kèm file Godot Resource (<code>.tres</code>)
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] text-zinc-400 mb-0.5">Tên Rig (slug)</label>
              <input
                type="text"
                className="studio-input w-full px-2 py-1 text-xs font-mono"
                value={rigName}
                onChange={(e) => setRigName(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-[10px] text-zinc-400 mb-0.5">Thư mục xuất Godot</label>
              <input
                type="text"
                className="studio-input w-full px-2 py-1 text-[11px] font-mono"
                value={exportDir}
                onChange={(e) => setExportDir(e.target.value)}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => handleExport(false)}
              disabled={!!busyMsg}
              className="py-2 rounded bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold flex items-center justify-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" /> Tải ZIP
            </button>
            <button
              onClick={() => handleExport(true)}
              disabled={!!busyMsg}
              className="py-2 rounded bg-[#b58938] hover:bg-[#c99b44] text-[#0b0b0d] text-xs font-semibold flex items-center justify-center gap-1.5"
            >
              <FolderOutput className="w-3.5 h-3.5" /> Xuất sang Godot
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
