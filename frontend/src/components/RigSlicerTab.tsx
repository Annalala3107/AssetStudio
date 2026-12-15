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
  ArrowLeft,
} from 'lucide-react';
import {
  api,
  downloadBase64File,
  loadImageElement,
  stripDataUrl,
  toDataUrl,
} from '../api/client';
import { LucianStretchySwitch } from './lucian/LucianStretchySwitch';
import type { ToastKind } from './lucian/LucianToastStack';

interface Props {
  sourceImage: string | null;
  assetName: string;
  godotDir: string;
  onNotify: (kind: ToastKind, title: string, subtitle?: string) => void;
  onGoToClean: () => void;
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

export default function RigSlicerTab({ sourceImage, assetName, godotDir, onNotify, onGoToClean }: Props) {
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

    layers.forEach((l) => {
      if (!visibleLayers[l.id]) return;
      const mc = maskCanvasesRef.current[l.id];
      if (!mc) return;
      ctx.save();
      ctx.globalAlpha = l.id === activeLayer ? 0.55 : 0.28;
      ctx.drawImage(mc, 0, 0);
      ctx.restore();
    });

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
        const order =
          preset === 'enemy_6'
            ? ['left_leg', 'right_leg', 'torso', 'left_arm', 'right_arm', 'head', 'weapon']
            : ['left_leg', 'right_leg', 'body', 'left_arm', 'right_arm'];

        order.forEach((id) => {
          const partCanvas = partCanvasesRef.current[id];
          if (!partCanvas) return;
          const [px, py] = pivots[id] || [w / 2, h / 2];
          ctx.save();

          const sev = severedRef.current[id];
          if (sev) {
            sev.time += dt;
            const tx = sev.vx * sev.time;
            const ty = sev.vy * sev.time + 0.5 * 1400 * sev.time * sev.time;
            ctx.translate(px + tx, py + Math.min(ty, h * 0.9));
            ctx.rotate(sev.spin * sev.time);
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
    setBusyMsg('Đang tự động tách chi & đặt tâm xoay khớp...');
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
      onNotify('ok', 'Đã tự động tách chi!', 'Dùng Cọ / Tẩy / Lasso / Pivot để chỉnh tinh.');
    } catch (e) {
      onNotify('err', 'Lỗi tách chi', e instanceof Error ? e.message : String(e));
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
      onNotify('info', `Pivot "${activeLayer}"`, `(${Math.round(pt.x)}, ${Math.round(pt.y)})`);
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
        onNotify('ok', `Đã xuất ${res.files.length} file`, res.written_path);
      } else {
        downloadBase64File(res.zip_base64, res.zip_filename, 'application/zip');
        onNotify('ok', `Đã tải ${res.zip_filename}`, `${res.files.length} file trong gói ZIP`);
      }
    } catch (e) {
      onNotify('err', 'Lỗi xuất Rig', e instanceof Error ? e.message : String(e));
    } finally {
      setBusyMsg(null);
    }
  };

  if (!sourceImage) {
    return (
      <div className="studio-panel p-12 text-center space-y-4 max-w-lg mx-auto my-8">
        <div
          className="w-14 h-14 mx-auto rounded-2xl flex items-center justify-center"
          style={{ background: 'var(--ux-accent-soft)', color: 'var(--ux-accent)' }}
        >
          <Scissors className="w-7 h-7" />
        </div>
        <h2 className="text-base font-bold">Chưa có ảnh để tách lớp chi</h2>
        <p className="text-sm studio-muted">
          Hãy nạp ảnh và tách nền ở tab <strong>Tách Nền</strong> trước, sau đó chuyển sang đây để chia 6/5 lớp chi và xuất `.tres` cho Godot.
        </p>
        <button onClick={onGoToClean} className="studio-btn-primary px-4 py-2 text-xs inline-flex items-center gap-1.5">
          <ArrowLeft className="w-3.5 h-3.5" /> Mở tab Tách Nền
        </button>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
      {/* Left Photopea Toolbar */}
      <div className="xl:col-span-1 studio-panel p-2.5 flex xl:flex-col items-center gap-2">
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
            className={
              tool === id
                ? 'studio-btn-primary w-full py-2 px-1 flex flex-col items-center gap-1 text-[10px]'
                : 'studio-btn-secondary w-full py-2 px-1 flex flex-col items-center gap-1 text-[10px]'
            }
            title={label}
          >
            <Icon className="w-4 h-4" />
            <span>{label}</span>
          </button>
        ))}

        <div className="w-full xl:border-t pt-2 px-1 space-y-1 text-center" style={{ borderColor: 'var(--ux-line)' }}>
          <div className="text-[10px] studio-muted font-mono">Cỡ {brushSize}</div>
          <input
            type="range"
            min={4}
            max={90}
            value={brushSize}
            onChange={(e) => setBrushSize(Number(e.target.value))}
            className="w-full studio-range"
          />
        </div>

        <div className="flex xl:flex-col gap-1.5 w-full">
          <button
            onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
            className="studio-btn-secondary p-1.5 flex items-center justify-center"
            title="Phóng to"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
            className="studio-btn-secondary p-1.5 flex items-center justify-center"
            title="Thu nhỏ"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Center Canvas */}
      <div className="xl:col-span-6 studio-panel p-4 flex flex-col gap-3 min-h-[540px]">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b" style={{ borderColor: 'var(--ux-line)' }}>
          <div className="flex flex-wrap items-center gap-2">
            <select
              className="studio-input px-3 py-1.5 text-xs"
              value={preset}
              onChange={(e) => setPreset(e.target.value as PresetId)}
            >
              <option value="enemy_6">Quái Combat (6 lớp + weapon)</option>
              <option value="character_5">Nhân vật / Đồng hành (5 lớp)</option>
            </select>
            <button
              onClick={handleAutoSegment}
              disabled={!!busyMsg}
              className="studio-btn-primary px-3.5 py-1.5 text-xs flex items-center gap-1.5"
            >
              <Wand2 className="w-3.5 h-3.5" /> Tự động tách chi
            </button>
          </div>
          <span className="studio-badge px-2.5 py-0.5 text-[11px] font-mono">
            {imgSize ? `${imgSize[0]}×${imgSize[1]}px` : ''} · {Math.round(zoom * 100)}%
          </span>
        </div>

        <div
          className="relative flex-1 checkerboard rounded-2xl overflow-auto flex items-center justify-center border p-2"
          style={{ borderColor: 'var(--ux-line)' }}
        >
          <canvas
            ref={viewCanvasRef}
            onMouseDown={onMouseDown}
            onMouseMove={onMouseMove}
            onMouseUp={onMouseUp}
            onMouseLeave={onMouseUp}
            style={{ maxHeight: `${60 * zoom}vh`, width: 'auto', cursor: 'crosshair' }}
            className="block select-none"
          />
          {busyMsg && (
            <div className="absolute inset-0 bg-black/60 backdrop-blur-xs flex flex-col items-center justify-center gap-2 rounded-2xl">
              <div
                className="w-8 h-8 rounded-full border-3 border-t-transparent animate-spin"
                style={{ borderColor: 'var(--ux-accent)', borderTopColor: 'transparent' }}
              />
              <span className="text-xs text-white font-medium">{busyMsg}</span>
            </div>
          )}
        </div>
      </div>

      {/* Right Panel: Layers + Sever Preview + Export */}
      <div className="xl:col-span-5 space-y-3">
        <div className="studio-panel p-4 space-y-2.5">
          <div className="text-xs font-bold uppercase tracking-wider studio-accent-text">
            Layers ({layers.length} lớp chi)
          </div>
          <div className="space-y-1.5">
            {layers.map((l) => {
              const isAct = l.id === activeLayer;
              const vis = visibleLayers[l.id] ?? true;
              const cnt = pixelCounts[l.id] || 0;
              return (
                <div
                  key={l.id}
                  onClick={() => setActiveLayer(l.id)}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl cursor-pointer border text-xs transition"
                  style={{
                    background: isAct ? 'var(--ux-accent-soft)' : 'var(--ux-surface-2)',
                    borderColor: isAct ? 'var(--ux-accent)' : 'var(--ux-line)',
                  }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setVisibleLayers((v) => ({ ...v, [l.id]: !vis }));
                      }}
                      className="studio-muted hover:opacity-100 cursor-pointer"
                    >
                      {vis ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5 opacity-40" />}
                    </button>
                    <span className="w-3 h-3 rounded-sm shrink-0" style={{ backgroundColor: l.color }} />
                    <span className="truncate font-semibold">{l.label}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[10px] font-mono studio-muted">
                      {cnt > 0 ? `~${Math.round(cnt / 1000)}k` : 'trống'}
                    </span>
                    {l.id !== 'torso' && l.id !== 'body' && cnt > 0 && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSeverTest(l.id);
                        }}
                        className="px-2 py-0.5 rounded-full text-[10px] font-bold cursor-pointer border"
                        style={{
                          background: 'color-mix(in srgb, var(--ux-danger) 15%, transparent)',
                          borderColor: 'color-mix(in srgb, var(--ux-danger) 40%, transparent)',
                          color: 'var(--ux-danger)',
                        }}
                      >
                        Chặt thử
                      </button>
                    )}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleClearLayer(l.id);
                      }}
                      className="studio-muted hover:text-red-500 cursor-pointer"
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

        <div className="studio-panel p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-bold uppercase tracking-wider">Preview Thở &amp; Chi Rơi</div>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setIsBreathing((b) => !b)}
                className={
                  isBreathing
                    ? 'studio-btn-primary px-2.5 py-1 text-[11px] flex items-center gap-1'
                    : 'studio-btn-secondary px-2.5 py-1 text-[11px] flex items-center gap-1'
                }
              >
                <Play className="w-3 h-3" /> {isBreathing ? 'Đang thở' : 'Tắt thở'}
              </button>
              {severedIds.length > 0 && (
                <button
                  onClick={handleResetSever}
                  className="studio-btn-secondary px-2.5 py-1 text-[11px] flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" /> Ghép lại
                </button>
              )}
            </div>
          </div>
          <div className="checkerboard rounded-xl h-44 flex items-center justify-center overflow-hidden border" style={{ borderColor: 'var(--ux-line)' }}>
            <canvas ref={previewCanvasRef} className="max-h-full w-auto block" />
          </div>
        </div>

        <div className="studio-panel p-4 space-y-2.5">
          <div className="text-xs font-bold uppercase tracking-wider studio-accent-text">
            Xuất Godot Modular Rig
          </div>
          <LucianStretchySwitch
            checked={sameCanvas}
            onChange={setSameCanvas}
            label="Cùng kích thước Canvas (W×H)"
            hintOff="Cắt sát bbox từng chi"
            hintOn="Chuẩn lắp ghép GĐ 1"
          />
          <LucianStretchySwitch
            checked={stumpBacking}
            onChange={setStumpBacking}
            label="Tạo khớp cụt (Stump Backing)"
            hintOff="Không thêm nền tối"
            hintOn="Tránh hở lỗ khi xoay chi"
          />
          <LucianStretchySwitch
            checked={generateTres}
            onChange={setGenerateTres}
            label="Sinh kèm file .tres Godot"
            hintOff="Chỉ xuất PNG + JSON"
            hintOn="Sẵn sàng kéo thả Resource"
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
            <div>
              <label className="block text-[10px] studio-muted mb-1 font-semibold">Tên Rig (slug)</label>
              <input
                type="text"
                className="studio-input w-full px-2.5 py-1.5 text-xs font-mono"
                value={rigName}
                onChange={(e) => setRigName(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-[10px] studio-muted mb-1 font-semibold">Thư mục Godot (Local)</label>
              <input
                type="text"
                className="studio-input w-full px-2.5 py-1.5 text-[11px] font-mono"
                value={exportDir}
                onChange={(e) => setExportDir(e.target.value)}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              onClick={() => handleExport(false)}
              disabled={!!busyMsg}
              className="studio-btn-primary py-2.5 text-xs flex items-center justify-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" /> Tải ZIP
            </button>
            <button
              onClick={() => handleExport(true)}
              disabled={!!busyMsg}
              className="studio-btn-secondary py-2.5 text-xs flex items-center justify-center gap-1.5"
            >
              <FolderOutput className="w-3.5 h-3.5" /> Xuất sang Godot
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
