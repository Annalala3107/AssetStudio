import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Brush,
  Eraser,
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
  Maximize2,
  Undo2,
  Redo2,
  ArrowLeft,
  Keyboard,
  Sparkles,
} from 'lucide-react';
import {
  api,
  downloadBase64File,
  getEngineMode,
  loadImageElement,
  RigExtraMeta,
  stripDataUrl,
  toDataUrl,
} from '../api/client';
import {
  base64ToUint8Array,
  GodotDirHandle,
  isFsAccessSupported,
  writeFilesToGodotDir,
} from '../utils/godotFs';
import { LucianStretchySwitch } from './lucian/LucianStretchySwitch';
import { PhotopeaLassoMenu, LassoMode } from './PhotopeaLassoMenu';
import {
  applyMaskArrayToCanvas,
  computeEdgeGradientMap,
  magicWandMask,
  Point2D,
  rasterizePolygonToCanvas,
  snapToStrongestEdge,
} from '../utils/selectionMath';
import {
  imageSignature,
  loadWorkspaceKey,
  saveWorkspaceKey,
} from '../utils/workspaceStore';
import type { ToastKind } from './lucian/LucianToastStack';

interface Props {
  sourceImage: string | null;
  assetName: string;
  godotDir: string;
  godotDirHandle: GodotDirHandle | null;
  onEnsureGodotDir: () => Promise<GodotDirHandle | null>;
  rigMeta: RigExtraMeta;
  onRigMetaChange: (next: RigExtraMeta) => void;
  onNotify: (kind: ToastKind, title: string, subtitle?: string) => void;
  onGoToClean: () => void;
}

type PresetId = 'enemy_6' | 'character_5';
type ToolId = 'brush' | 'eraser' | 'lasso_free' | 'lasso_poly' | 'lasso_magnetic' | 'wand' | 'pivot';

const LASSO_CYCLE: LassoMode[] = ['lasso_free', 'lasso_poly', 'lasso_magnetic'];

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

interface MaskSnapshot {
  layerId: string;
  data: ImageData;
}

export default function RigSlicerTab({
  sourceImage,
  assetName,
  godotDir,
  godotDirHandle,
  onEnsureGodotDir,
  rigMeta,
  onRigMetaChange,
  onNotify,
  onGoToClean,
}: Props) {
  const [preset, setPreset] = useState<PresetId>('enemy_6');
  const [activeLayer, setActiveLayer] = useState<string>('head');
  const [tool, setTool] = useState<ToolId>('lasso_magnetic');
  const [lassoMode, setLassoMode] = useState<LassoMode>('lasso_magnetic');
  const [selectOp, setSelectOp] = useState<'add' | 'subtract'>('add');
  const [wandTol, setWandTol] = useState(32);
  const [brushSize, setBrushSize] = useState(24);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Point2D>({ x: 0, y: 0 });
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);

  const [visibleLayers, setVisibleLayers] = useState<Record<string, boolean>>({});
  const [pivots, setPivots] = useState<Record<string, [number, number]>>({});
  const [pixelCounts, setPixelCounts] = useState<Record<string, number>>({});
  const [imgSize, setImgSize] = useState<[number, number] | null>(null);
  const [maskVersion, setMaskVersion] = useState(0);

  const [undoCount, setUndoCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);

  const [sameCanvas, setSameCanvas] = useState(true);
  const [stumpBacking, setStumpBacking] = useState(true);
  const [generateTres, setGenerateTres] = useState(true);
  const [rigName, setRigName] = useState(assetName || 'gate_guard');
  const [godotSubfolder, setGodotSubfolder] = useState('rigs');
  const [exportDir, setExportDir] = useState(`${godotDir}\\rigs`);
  const [busyMsg, setBusyMsg] = useState<string | null>(null);

  const [isBreathing, setIsBreathing] = useState(true);
  const severedRef = useRef<Record<string, SeverState>>({});
  const [severedIds, setSeveredIds] = useState<string[]>([]);

  const baseImgRef = useRef<HTMLImageElement | null>(null);
  const baseImgDataRef = useRef<ImageData | null>(null);
  const edgeGradRef = useRef<Float32Array | null>(null);
  const maskCanvasesRef = useRef<Record<string, HTMLCanvasElement>>({});
  const partCanvasesRef = useRef<Record<string, HTMLCanvasElement>>({});
  const viewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const undoStackRef = useRef<MaskSnapshot[]>([]);
  const redoStackRef = useRef<MaskSnapshot[]>([]);

  const isDrawingRef = useRef(false);
  const panDragRef = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null);
  const polyPtsRef = useRef<Point2D[]>([]);
  const hoverPtRef = useRef<Point2D | null>(null);
  const hydratedRigRef = useRef(false);
  const skipNextPresetResetRef = useRef(false);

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
    undoStackRef.current = [];
    redoStackRef.current = [];
    setUndoCount(0);
    setRedoCount(0);
  };

  useEffect(() => {
    if (skipNextPresetResetRef.current) {
      skipNextPresetResetRef.current = false;
      return;
    }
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
      baseImgDataRef.current = null;
      edgeGradRef.current = null;
      setImgSize(null);
      hydratedRigRef.current = false;
      return;
    }
    let cancelled = false;
    const sig = imageSignature(sourceImage);

    Promise.all([
      loadImageElement(sourceImage),
      loadWorkspaceKey<{
        sourceSig: string;
        preset: PresetId;
        activeLayer: string;
        rigName: string;
        sameCanvas: boolean;
        stumpBacking: boolean;
        generateTres: boolean;
        visibleLayers: Record<string, boolean>;
        pivots: Record<string, [number, number]>;
        masks: Record<string, string>;
      }>('rig'),
    ]).then(async ([el, saved]) => {
      if (cancelled) return;
      baseImgRef.current = el;
      const w = el.naturalWidth;
      const h = el.naturalHeight;
      setImgSize([w, h]);
      setZoom(1);
      setPan({ x: 0, y: 0 });

      const tmp = document.createElement('canvas');
      tmp.width = w;
      tmp.height = h;
      const tctx = tmp.getContext('2d')!;
      tctx.drawImage(el, 0, 0);
      const idata = tctx.getImageData(0, 0, w, h);
      baseImgDataRef.current = idata;
      edgeGradRef.current = computeEdgeGradientMap(idata);

      if (saved && saved.sourceSig === sig && saved.preset in PRESET_DEFS) {
        const savedPreset = saved.preset;
        if (savedPreset !== preset) {
          skipNextPresetResetRef.current = true;
          setPreset(savedPreset);
        }
        const nextMasks: Record<string, HTMLCanvasElement> = {};
        await Promise.all(
          PRESET_DEFS[savedPreset].map(async (l) => {
            const c = document.createElement('canvas');
            c.width = w;
            c.height = h;
            const mUrl = saved.masks?.[l.id];
            if (mUrl) {
              try {
                const mEl = await loadImageElement(mUrl);
                c.getContext('2d')!.drawImage(mEl, 0, 0, w, h);
              } catch {
                // ignore broken mask entry
              }
            }
            nextMasks[l.id] = c;
          }),
        );
        if (cancelled) return;
        maskCanvasesRef.current = nextMasks;
        undoStackRef.current = [];
        redoStackRef.current = [];
        setUndoCount(0);
        setRedoCount(0);
        if (saved.activeLayer) setActiveLayer(saved.activeLayer);
        if (saved.rigName) setRigName(saved.rigName);
        if (typeof saved.sameCanvas === 'boolean') setSameCanvas(saved.sameCanvas);
        if (typeof saved.stumpBacking === 'boolean') setStumpBacking(saved.stumpBacking);
        if (typeof saved.generateTres === 'boolean') setGenerateTres(saved.generateTres);
        if (saved.visibleLayers) setVisibleLayers(saved.visibleLayers);
        if (saved.pivots) setPivots(saved.pivots);
        severedRef.current = {};
        setSeveredIds([]);
        hydratedRigRef.current = true;
        setMaskVersion((v) => v + 1);
        return;
      }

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
      hydratedRigRef.current = true;
      setMaskVersion((v) => v + 1);
    });

    return () => {
      cancelled = true;
    };
  }, [sourceImage]);

  // Auto-save full rig masks, pivots & options to IndexedDB (debounced 500ms)
  useEffect(() => {
    if (!hydratedRigRef.current || !sourceImage || !imgSize) return;
    const t = window.setTimeout(() => {
      const masksOut: Record<string, string> = {};
      PRESET_DEFS[preset].forEach((l) => {
        const mc = maskCanvasesRef.current[l.id];
        if (mc) masksOut[l.id] = mc.toDataURL('image/png');
      });
      saveWorkspaceKey('rig', {
        sourceSig: imageSignature(sourceImage),
        preset,
        activeLayer,
        rigName,
        sameCanvas,
        stumpBacking,
        generateTres,
        visibleLayers,
        pivots,
        masks: masksOut,
      });
    }, 500);
    return () => window.clearTimeout(t);
  }, [
    sourceImage,
    imgSize,
    maskVersion,
    pivots,
    visibleLayers,
    activeLayer,
    preset,
    sameCanvas,
    stumpBacking,
    generateTres,
    rigName,
  ]);

  const pushSnapshot = useCallback((layerId: string) => {
    const mc = maskCanvasesRef.current[layerId];
    if (!mc) return;
    const snap = mc.getContext('2d')!.getImageData(0, 0, mc.width, mc.height);
    undoStackRef.current = [...undoStackRef.current.slice(-14), { layerId, data: snap }];
    redoStackRef.current = [];
    setUndoCount(undoStackRef.current.length);
    setRedoCount(0);
  }, []);

  const handleUndo = useCallback(() => {
    const last = undoStackRef.current.pop();
    if (!last) return;
    const mc = maskCanvasesRef.current[last.layerId];
    if (!mc) return;
    const ctx = mc.getContext('2d')!;
    const cur = ctx.getImageData(0, 0, mc.width, mc.height);
    redoStackRef.current.push({ layerId: last.layerId, data: cur });
    ctx.putImageData(last.data, 0, 0);
    setUndoCount(undoStackRef.current.length);
    setRedoCount(redoStackRef.current.length);
    setMaskVersion((v) => v + 1);
    onNotify('info', `Undo lớp "${last.layerId}"`);
  }, [onNotify]);

  const handleRedo = useCallback(() => {
    const next = redoStackRef.current.pop();
    if (!next) return;
    const mc = maskCanvasesRef.current[next.layerId];
    if (!mc) return;
    const ctx = mc.getContext('2d')!;
    const cur = ctx.getImageData(0, 0, mc.width, mc.height);
    undoStackRef.current.push({ layerId: next.layerId, data: cur });
    ctx.putImageData(next.data, 0, 0);
    setUndoCount(undoStackRef.current.length);
    setRedoCount(redoStackRef.current.length);
    setMaskVersion((v) => v + 1);
    onNotify('info', `Redo lớp "${next.layerId}"`);
  }, [onNotify]);

  const rebuildPartTexturesAndCounts = useCallback(() => {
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
  }, [imgSize, layers]);

  const renderEditor = useCallback(() => {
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

    // Active Lasso / Poly / Magnetic path preview
    const pts = polyPtsRef.current;
    if (pts.length > 0) {
      ctx.save();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(2, Math.min(w, h) * 0.003);
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i].x, pts[i].y);
      if (hoverPtRef.current) ctx.lineTo(hoverPtRef.current.x, hoverPtRef.current.y);
      ctx.stroke();

      ctx.strokeStyle = '#6A57F2';
      ctx.lineDashOffset = 7;
      ctx.stroke();
      ctx.setLineDash([]);

      if (tool === 'lasso_poly' || tool === 'lasso_magnetic') {
        const r = Math.max(3, Math.min(w, h) * 0.005);
        pts.forEach((p, idx) => {
          ctx.fillStyle = idx === 0 ? '#2FD8A8' : '#ffffff';
          ctx.strokeStyle = '#16151B';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(p.x, p.y, idx === 0 ? r * 1.4 : r, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        });
      }
      ctx.restore();
    }
  }, [activeLayer, imgSize, layers, pivots, tool, visibleLayers]);

  useEffect(() => {
    rebuildPartTexturesAndCounts();
    renderEditor();
  }, [maskVersion, visibleLayers, activeLayer, pivots, imgSize, rebuildPartTexturesAndCounts, renderEditor]);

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

  const commitPolygon = useCallback(
    (subtractOverride = false) => {
      const pts = polyPtsRef.current;
      const mc = maskCanvasesRef.current[activeLayer];
      const def = layers.find((l) => l.id === activeLayer);
      if (!mc || !def || pts.length < 3) {
        polyPtsRef.current = [];
        hoverPtRef.current = null;
        renderEditor();
        return;
      }
      pushSnapshot(activeLayer);
      const mode = subtractOverride || selectOp === 'subtract' ? 'subtract' : 'add';
      const [r, g, b] = hexToRgbTuple(def.color);
      rasterizePolygonToCanvas(mc.getContext('2d')!, pts, mode, `rgb(${r},${g},${b})`);
      polyPtsRef.current = [];
      hoverPtRef.current = null;
      setMaskVersion((v) => v + 1);
    },
    [activeLayer, layers, pushSnapshot, renderEditor, selectOp],
  );

  // Photopea Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');
      if (inInput) return;

      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && key === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (e.code === 'Space' && !spaceHeld) {
        e.preventDefault();
        setSpaceHeld(true);
        return;
      }
      if (key === 'b') setTool('brush');
      else if (key === 'e') setTool('eraser');
      else if (key === 'w') setTool('wand');
      else if (key === 'p') setTool('pivot');
      else if (key === 'l') {
        setLassoMode((prev) => {
          const isAlready = LASSO_CYCLE.includes(tool as LassoMode);
          const next = isAlready ? LASSO_CYCLE[(LASSO_CYCLE.indexOf(prev) + 1) % LASSO_CYCLE.length] : prev;
          setTool(next);
          polyPtsRef.current = [];
          const label =
            next === 'lasso_free'
              ? 'Chọn vùng tự do'
              : next === 'lasso_poly'
                ? 'Chọn vùng theo nét'
                : 'Chọn vùng nhanh (Nam châm)';
          onNotify('info', label, 'Nhấn L lần nữa để đổi kiểu chọn');
          return next;
        });
      } else if (e.key === '[') setBrushSize((s) => Math.max(4, s - 4));
      else if (e.key === ']') setBrushSize((s) => Math.min(100, s + 4));
      else if (e.key === '0') {
        setZoom(1);
        setPan({ x: 0, y: 0 });
      } else if (e.key === 'Enter' && polyPtsRef.current.length >= 3) {
        e.preventDefault();
        commitPolygon(e.altKey);
      } else if (e.key === 'Backspace' && polyPtsRef.current.length > 0) {
        e.preventDefault();
        polyPtsRef.current.pop();
        renderEditor();
      } else if (e.key === 'Escape' && polyPtsRef.current.length > 0) {
        polyPtsRef.current = [];
        hoverPtRef.current = null;
        renderEditor();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceHeld(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [commitPolygon, handleRedo, handleUndo, onNotify, renderEditor, spaceHeld, tool]);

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
      undoStackRef.current = [];
      redoStackRef.current = [];
      setUndoCount(0);
      setRedoCount(0);
      setMaskVersion((v) => v + 1);
      onNotify('ok', 'Đã tự động tách chi!', 'Dùng L (3 kiểu Lasso) / W (Đũa thần) / B (Cọ) để sửa tinh.');
    } catch (e) {
      onNotify('err', 'Lỗi tách chi', e instanceof Error ? e.message : String(e));
    } finally {
      setBusyMsg(null);
    }
  };

  const getCoords = (e: React.MouseEvent<HTMLCanvasElement>): Point2D => {
    const vc = viewCanvasRef.current!;
    const rect = vc.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * vc.width,
      y: ((e.clientY - rect.top) / rect.height) * vc.height,
    };
  };

  const maybeSnapPoint = (pt: Point2D): Point2D => {
    if (tool === 'lasso_magnetic' && edgeGradRef.current && imgSize) {
      return snapToStrongestEdge(edgeGradRef.current, imgSize[0], imgSize[1], pt.x, pt.y, 12);
    }
    return pt;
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
    if (spaceHeld || e.button === 1) {
      e.preventDefault();
      panDragRef.current = { sx: e.clientX, sy: e.clientY, ox: pan.x, oy: pan.y };
      return;
    }

    const rawPt = getCoords(e);
    const pt = maybeSnapPoint(rawPt);
    const subtract = e.altKey || selectOp === 'subtract';

    if (tool === 'pivot') {
      setPivots((prev) => ({
        ...prev,
        [activeLayer]: [Math.round(rawPt.x), Math.round(rawPt.y)],
      }));
      onNotify('info', `Pivot "${activeLayer}"`, `(${Math.round(rawPt.x)}, ${Math.round(rawPt.y)})`);
      return;
    }

    if (tool === 'wand') {
      const idata = baseImgDataRef.current;
      const mc = maskCanvasesRef.current[activeLayer];
      const def = layers.find((l) => l.id === activeLayer);
      if (!idata || !mc || !def) return;
      pushSnapshot(activeLayer);
      const mask = magicWandMask(idata, rawPt.x, rawPt.y, wandTol);
      applyMaskArrayToCanvas(
        mc.getContext('2d')!,
        mask,
        imgSize[0],
        imgSize[1],
        subtract ? 'subtract' : 'add',
        hexToRgbTuple(def.color),
      );
      setMaskVersion((v) => v + 1);
      return;
    }

    if (tool === 'lasso_poly' || tool === 'lasso_magnetic') {
      const pts = polyPtsRef.current;
      if (pts.length >= 3 && Math.hypot(pt.x - pts[0].x, pt.y - pts[0].y) < Math.max(10, imgSize[0] * 0.015)) {
        commitPolygon(subtract);
        return;
      }
      polyPtsRef.current.push(pt);
      isDrawingRef.current = tool === 'lasso_magnetic';
      renderEditor();
      return;
    }

    if (tool === 'lasso_free') {
      isDrawingRef.current = true;
      polyPtsRef.current = [rawPt];
      renderEditor();
      return;
    }

    // Brush or Eraser
    pushSnapshot(activeLayer);
    isDrawingRef.current = true;
    paintBrushAt(rawPt.x, rawPt.y, tool);
  };

  const onMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (panDragRef.current) {
      setPan({
        x: panDragRef.current.ox + (e.clientX - panDragRef.current.sx),
        y: panDragRef.current.oy + (e.clientY - panDragRef.current.sy),
      });
      return;
    }
    if (!imgSize) return;
    const rawPt = getCoords(e);
    const pt = maybeSnapPoint(rawPt);
    hoverPtRef.current = pt;

    if (tool === 'lasso_poly' || tool === 'lasso_magnetic') {
      if (isDrawingRef.current && tool === 'lasso_magnetic') {
        const last = polyPtsRef.current[polyPtsRef.current.length - 1];
        if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 8) {
          polyPtsRef.current.push(pt);
        }
      }
      renderEditor();
      return;
    }
    if (!isDrawingRef.current) return;
    if (tool === 'lasso_free') {
      polyPtsRef.current.push(rawPt);
      renderEditor();
    } else if (tool === 'brush' || tool === 'eraser') {
      paintBrushAt(rawPt.x, rawPt.y, tool);
    }
  };

  const onMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (panDragRef.current) {
      panDragRef.current = null;
      return;
    }
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    if (tool === 'lasso_free') {
      commitPolygon(e.altKey);
      return;
    }
    if (tool === 'brush' || tool === 'eraser') {
      setMaskVersion((v) => v + 1);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    setZoom((z) => Math.max(0.35, Math.min(4, Number((z * delta).toFixed(2)))));
  };

  const handleClearLayer = (id: string) => {
    const mc = maskCanvasesRef.current[id];
    if (!mc) return;
    pushSnapshot(id);
    mc.getContext('2d')!.clearRect(0, 0, mc.width, mc.height);
    setMaskVersion((v) => v + 1);
  };

  const handleDownloadSingleLayerPng = (id: string) => {
    const pc = partCanvasesRef.current[id];
    if (!pc || !imgSize) return;
    const [w, h] = imgSize;
    if (sameCanvas) {
      downloadBase64File(pc.toDataURL('image/png'), `${rigName || 'rig'}_${id}.png`);
      onNotify('ok', `Đã tải ${id}.png`, `Cùng kích thước canvas ${w}×${h}px`);
      return;
    }
    // Crop tightly to bbox
    const d = pc.getContext('2d')!.getImageData(0, 0, w, h).data;
    let x0 = w;
    let y0 = h;
    let x1 = -1;
    let y1 = -1;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (d[(y * w + x) * 4 + 3] > 15) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    if (x1 < 0) {
      onNotify('err', `Lớp "${id}" đang trống`);
      return;
    }
    const crop = document.createElement('canvas');
    crop.width = x1 - x0 + 1;
    crop.height = y1 - y0 + 1;
    crop.getContext('2d')!.drawImage(pc, x0, y0, crop.width, crop.height, 0, 0, crop.width, crop.height);
    downloadBase64File(crop.toDataURL('image/png'), `${rigName || 'rig'}_${id}.png`);
    onNotify('ok', `Đã tải ${id}.png`, `Cắt sát ${crop.width}×${crop.height}px`);
  };

  const handleDownloadAllPngs = () => {
    let downloaded = 0;
    layers.forEach((l) => {
      if ((pixelCounts[l.id] || 0) > 0) {
        setTimeout(() => handleDownloadSingleLayerPng(l.id), downloaded * 180);
        downloaded += 1;
      }
    });
    if (downloaded === 0) onNotify('err', 'Chưa có lớp chi nào có dữ liệu!');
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

      const useBrowserFs =
        writeToGodot && (Boolean(godotDirHandle) || (getEngineMode() === 'browser' && isFsAccessSupported()));

      let activeHandle: GodotDirHandle | null = null;
      if (useBrowserFs) {
        activeHandle = godotDirHandle ?? (await onEnsureGodotDir());
        if (!activeHandle) {
          setBusyMsg(null);
          return;
        }
      }

      const res = await api.rigExport({
        image_base64: stripDataUrl(sourceImage),
        masks: masksPayload,
        pivots,
        rig_name: rigName,
        preset,
        same_canvas: sameCanvas,
        stump_backing: stumpBacking,
        generate_tres: generateTres,
        export_dir: writeToGodot && !useBrowserFs ? exportDir : null,
        rig_meta: rigMeta,
      });

      if (writeToGodot && useBrowserFs && activeHandle && res.file_entries) {
        const filesToWrite = res.file_entries.map((entry) => ({
          name: entry.name,
          data: entry.is_base64 ? base64ToUint8Array(entry.content) : entry.content,
        }));
        const writtenRel = await writeFilesToGodotDir(
          activeHandle,
          [godotSubfolder, res.rig_name],
          filesToWrite,
        );
        onNotify('ok', `Đã ghi thẳng ${res.files.length} file vào Godot!`, writtenRel);
      } else if (writeToGodot && res.written_path) {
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
          <Scissors className="w-7 h-7" aria-hidden={true} />
        </div>
        <h2 className="text-base font-bold">Chưa có ảnh để tách lớp chi</h2>
        <p className="text-sm studio-muted">
          Kéo thả ảnh hoặc bấm <strong>Ctrl+V</strong> ở bất kỳ đâu, hoặc mở tab <strong>Tách Nền</strong> trước khi chia 6/5 lớp chi.
        </p>
        <button onClick={onGoToClean} className="studio-btn-primary px-4 py-2 text-xs inline-flex items-center gap-1.5">
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden={true} /> Mở tab Tách Nền
        </button>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5">
      {/* Left Photopea Toolbar */}
      <div className="xl:col-span-1 studio-panel p-2 flex xl:flex-col items-center gap-1.5 flex-wrap">
        <PhotopeaLassoMenu
          activeMode={lassoMode}
          isToolActive={LASSO_CYCLE.includes(tool as LassoMode)}
          onSelectMode={(m) => {
            setLassoMode(m);
            setTool(m);
            polyPtsRef.current = [];
            renderEditor();
          }}
        />
        {(
          [
            { id: 'wand', label: 'Đũa thần', title: 'Đũa thần chọn nhanh (W)', icon: Sparkles },
            { id: 'brush', label: 'Cọ', title: 'Cọ tô thêm lớp (B)', icon: Brush },
            { id: 'eraser', label: 'Tẩy', title: 'Cọ tẩy khỏi lớp (E)', icon: Eraser },
            { id: 'pivot', label: 'Pivot', title: 'Đặt tâm xoay khớp (P)', icon: Crosshair },
          ] as { id: ToolId; label: string; title: string; icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }> }[]
        ).map(({ id, label, title, icon: Icon }) => (
          <button
            key={id}
            type="button"
            aria-label={title}
            aria-pressed={tool === id}
            onClick={() => setTool(id)}
            className={`${
              tool === id ? 'studio-btn-primary' : 'studio-btn-secondary'
            } flex-1 xl:flex-none xl:w-full min-h-[44px] py-2 px-1 flex flex-col items-center justify-center gap-0.5 text-[10px]`}
            title={title}
          >
            <Icon className="w-4 h-4" aria-hidden={true} />
            <span>{label}</span>
          </button>
        ))}

        <div className="flex xl:flex-col gap-1 w-full xl:border-t xl:pt-1.5" style={{ borderColor: 'var(--ux-line)' }}>
          <button
            type="button"
            aria-pressed={selectOp === 'add'}
            onClick={() => setSelectOp('add')}
            className={`${selectOp === 'add' ? 'studio-btn-primary' : 'studio-btn-secondary'} flex-1 py-1 text-[10px] font-bold`}
          >
            + Thêm
          </button>
          <button
            type="button"
            aria-pressed={selectOp === 'subtract'}
            onClick={() => setSelectOp('subtract')}
            className={`${selectOp === 'subtract' ? 'studio-btn-primary' : 'studio-btn-secondary'} flex-1 py-1 text-[10px] font-bold`}
          >
            − Trừ
          </button>
        </div>

        {(tool === 'brush' || tool === 'eraser') && (
          <div className="w-full px-1 space-y-0.5 text-center">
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
        )}

        {tool === 'wand' && (
          <div className="w-full px-1 space-y-0.5 text-center">
            <div className="text-[10px] studio-muted font-mono">Tol {wandTol}</div>
            <input
              type="range"
              min={4}
              max={120}
              value={wandTol}
              onChange={(e) => setWandTol(Number(e.target.value))}
              className="w-full studio-range"
            />
          </div>
        )}
      </div>

      {/* Center Canvas */}
      <div className="xl:col-span-6 studio-panel p-3.5 flex flex-col gap-2.5 min-h-[540px]">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b" style={{ borderColor: 'var(--ux-line)' }}>
          <div className="flex flex-wrap items-center gap-1.5">
            <select
              className="studio-input px-2.5 py-1.5 text-xs"
              value={preset}
              onChange={(e) => setPreset(e.target.value as PresetId)}
            >
              <option value="enemy_6">Quái Combat (6 lớp + weapon)</option>
              <option value="character_5">Nhân vật / Đồng hành (5 lớp)</option>
            </select>
            <button
              onClick={handleAutoSegment}
              disabled={!!busyMsg}
              className="studio-btn-primary px-3 py-1.5 text-xs flex items-center gap-1.5"
            >
              <Wand2 className="w-3.5 h-3.5" aria-hidden={true} /> Tự động tách chi
            </button>
            <button
              onClick={handleUndo}
              disabled={undoCount === 0}
              aria-label="Hoàn tác (Ctrl+Z)"
              className="studio-btn-secondary p-1.5"
              title="Undo (Ctrl+Z)"
            >
              <Undo2 className="w-3.5 h-3.5" aria-hidden={true} />
            </button>
            <button
              onClick={handleRedo}
              disabled={redoCount === 0}
              aria-label="Làm lại (Ctrl+Shift+Z)"
              className="studio-btn-secondary p-1.5"
              title="Redo (Ctrl+Shift+Z)"
            >
              <Redo2 className="w-3.5 h-3.5" aria-hidden={true} />
            </button>
          </div>

          <div className="flex items-center gap-1">
            <button
              onClick={() => setZoom((z) => Math.max(0.35, Number((z - 0.25).toFixed(2))))}
              aria-label="Thu nhỏ"
              className="studio-btn-secondary p-1.5"
            >
              <ZoomOut className="w-3.5 h-3.5" aria-hidden={true} />
            </button>
            <span className="text-[11px] font-mono w-10 text-center">{Math.round(zoom * 100)}%</span>
            <button
              onClick={() => setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}
              aria-label="Phóng to"
              className="studio-btn-secondary p-1.5"
            >
              <ZoomIn className="w-3.5 h-3.5" aria-hidden={true} />
            </button>
            <button
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              aria-label="Vừa khung hình (0)"
              className="studio-btn-secondary p-1.5"
            >
              <Maximize2 className="w-3.5 h-3.5" aria-hidden={true} />
            </button>
            <button
              onClick={() => setShowShortcuts((s) => !s)}
              aria-label="Hiện bảng phím tắt"
              aria-expanded={showShortcuts}
              className="studio-btn-secondary p-1.5"
            >
              <Keyboard className="w-3.5 h-3.5" aria-hidden={true} />
            </button>
          </div>
        </div>

        {showShortcuts && (
          <div className="studio-card-soft p-2.5 text-[11px] grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-1">
            <span><kbd className="font-mono font-bold">L</kbd> Xoay vòng 3 Lasso</span>
            <span><kbd className="font-mono font-bold">W</kbd> Đũa thần</span>
            <span><kbd className="font-mono font-bold">B / E</kbd> Cọ / Tẩy</span>
            <span><kbd className="font-mono font-bold">P</kbd> Đặt Pivot khớp</span>
            <span><kbd className="font-mono font-bold">Space</kbd> / Cuộn: Pan &amp; Zoom</span>
            <span><kbd className="font-mono font-bold">Alt</kbd> Trừ khỏi lớp</span>
            <span><kbd className="font-mono font-bold">Enter</kbd> Khép nét · <kbd className="font-mono font-bold">Bksp</kbd> Lùi điểm</span>
            <span><kbd className="font-mono font-bold">[ / ]</kbd> Cỡ cọ · <kbd className="font-mono font-bold">0</kbd> Fit</span>
            <span><kbd className="font-mono font-bold">Ctrl+Z/Y</kbd> Undo / Redo</span>
          </div>
        )}

        <div
          onWheel={handleWheel}
          className="relative flex-1 checkerboard rounded-2xl overflow-hidden flex items-center justify-center border p-2"
          style={{ borderColor: 'var(--ux-line)' }}
        >
          <canvas
            ref={viewCanvasRef}
            onMouseDown={onMouseDown}
            onMouseMove={onMouseMove}
            onMouseUp={onMouseUp}
            onMouseLeave={() => {
              panDragRef.current = null;
              if (tool === 'brush' || tool === 'eraser') isDrawingRef.current = false;
            }}
            onDoubleClick={(e) => {
              if (tool === 'lasso_poly' || tool === 'lasso_magnetic') {
                commitPolygon(e.altKey);
              }
            }}
            style={{
              maxHeight: '60vh',
              width: 'auto',
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: 'center center',
              cursor: spaceHeld ? 'grab' : 'crosshair',
            }}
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
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-bold uppercase tracking-wider studio-accent-text">
              Layers ({layers.length} lớp chi)
            </div>
            <button
              onClick={handleDownloadAllPngs}
              className="studio-btn-secondary px-2 py-1 text-[10.5px] flex items-center gap-1"
              title="Tải từng file PNG rời không cần giải nén"
            >
              <Download className="w-3 h-3" aria-hidden={true} /> Tải hết PNG rời
            </button>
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
                  className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl cursor-pointer border text-xs transition"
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
                      aria-label={vis ? `Ẩn lớp ${l.id}` : `Hiện lớp ${l.id}`}
                      className="studio-muted hover:opacity-100 cursor-pointer"
                    >
                      {vis ? <Eye className="w-3.5 h-3.5" aria-hidden={true} /> : <EyeOff className="w-3.5 h-3.5 opacity-40" aria-hidden={true} />}
                    </button>
                    <span className="w-3 h-3 rounded-sm shrink-0" style={{ backgroundColor: l.color }} />
                    <span className="truncate font-semibold">{l.label}</span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-[10px] font-mono studio-muted">
                      {cnt > 0 ? `~${Math.round(cnt / 1000)}k` : 'trống'}
                    </span>
                    {cnt > 0 && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDownloadSingleLayerPng(l.id);
                        }}
                        aria-label={`Tải ${l.id}.png`}
                        title={`Tải ${l.id}.png`}
                        className="studio-btn-secondary p-1"
                      >
                        <Download className="w-3 h-3" aria-hidden={true} />
                      </button>
                    )}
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
                      aria-label={`Xóa lớp ${l.id}`}
                      className="studio-muted hover:text-red-500 cursor-pointer p-0.5"
                      title="Xóa lớp này"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden={true} />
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
                className={`${isBreathing ? 'studio-btn-primary' : 'studio-btn-secondary'} px-2.5 py-1 text-[11px] flex items-center gap-1`}
              >
                <Play className="w-3 h-3" aria-hidden={true} /> {isBreathing ? 'Đang thở' : 'Tắt thở'}
              </button>
              {severedIds.length > 0 && (
                <button
                  onClick={handleResetSever}
                  className="studio-btn-secondary px-2.5 py-1 text-[11px] flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" aria-hidden={true} /> Ghép lại
                </button>
              )}
            </div>
          </div>
          <div className="checkerboard rounded-xl h-40 flex items-center justify-center overflow-hidden border" style={{ borderColor: 'var(--ux-line)' }}>
            <canvas ref={previewCanvasRef} className="max-h-full w-auto block" />
          </div>
        </div>

        <div className="studio-panel p-4 space-y-2.5">
          <div className="text-xs font-bold uppercase tracking-wider studio-accent-text">
            Xuất PNG &amp; Godot Modular Rig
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
              <label className="block text-[10px] studio-muted mb-1 font-semibold">Thư mục con Godot</label>
              <input
                type="text"
                className="studio-input w-full px-2.5 py-1.5 text-[11px] font-mono"
                value={godotSubfolder}
                onChange={(e) => setGodotSubfolder(e.target.value)}
                placeholder="rigs hoặc combat/enemies"
              />
            </div>
          </div>

          <div className="studio-card-soft p-2.5 space-y-2">
            <div className="text-[10.5px] font-bold uppercase tracking-wider studio-accent-text">
              Dữ liệu Godot (nối từ Prompt)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] studio-muted mb-0.5">Tên hiển thị</label>
                <input
                  type="text"
                  className="studio-input w-full px-2 py-1 text-xs"
                  value={rigMeta.display_name || ''}
                  onChange={(e) => onRigMetaChange({ ...rigMeta, display_name: e.target.value })}
                  placeholder="Lính Gác Cổng"
                />
              </div>
              <div>
                <label className="block text-[10px] studio-muted mb-0.5">Chế độ chi</label>
                <select
                  className="studio-input w-full px-2 py-1 text-xs"
                  value={rigMeta.dismember_mode || 'SEVER'}
                  onChange={(e) =>
                    onRigMetaChange({
                      ...rigMeta,
                      dismember_mode: e.target.value as RigExtraMeta['dismember_mode'],
                    })
                  }
                >
                  <option value="SEVER">SEVER (Chặt đứt rơi)</option>
                  <option value="CRIPPLE">CRIPPLE (Phế chi rũ góc)</option>
                  <option value="ARMOR_BREAK">ARMOR_BREAK (Vỡ giáp)</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] studio-muted mb-0.5">Kiểu thở Idle</label>
                <select
                  className="studio-input w-full px-2 py-1 text-xs"
                  value={rigMeta.idle_preset || 'heavy_breath'}
                  onChange={(e) =>
                    onRigMetaChange({
                      ...rigMeta,
                      idle_preset: e.target.value as RigExtraMeta['idle_preset'],
                    })
                  }
                >
                  <option value="heavy_breath">heavy_breath (Thở nặng)</option>
                  <option value="lantern_sway">lantern_sway (Đèn lồng đung đưa)</option>
                  <option value="twitch">twitch (Co giật quái dị)</option>
                  <option value="calm">calm (Nhịp thở êm)</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] studio-muted mb-0.5">Đường dẫn đĩa (Local)</label>
                <input
                  type="text"
                  className="studio-input w-full px-2 py-1 text-[10.5px] font-mono"
                  value={exportDir}
                  onChange={(e) => setExportDir(e.target.value)}
                />
              </div>
            </div>
          </div>

          <button
            onClick={() => handleDownloadSingleLayerPng(activeLayer)}
            disabled={!!busyMsg || (pixelCounts[activeLayer] || 0) === 0}
            className="studio-btn-secondary w-full py-2 text-xs font-semibold flex items-center justify-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" aria-hidden={true} /> Tải PNG lớp đang chọn ({activeLayer})
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => handleExport(false)}
              disabled={!!busyMsg}
              className="studio-btn-secondary py-2.5 text-xs flex items-center justify-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" aria-hidden={true} /> Tải ZIP trọn bộ
            </button>
            <button
              onClick={() => handleExport(true)}
              disabled={!!busyMsg}
              className="studio-btn-primary py-2.5 text-xs flex items-center justify-center gap-1.5"
            >
              <FolderOutput className="w-3.5 h-3.5" aria-hidden={true} />{' '}
              {godotDirHandle ? 'Ghi thẳng Godot' : 'Xuất Godot'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
