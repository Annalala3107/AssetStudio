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
  Stamp,
  Swords,
  Bone,
  Upload,
} from 'lucide-react';
import {
  api,
  downloadBase64File,
  getEngineMode,
  loadImageElement,
  readFileAsDataUrl,
  RigExtraMeta,
  RigPresetId,
  stripDataUrl,
  StumpStyle,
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

type ToolId =
  | 'brush'
  | 'eraser'
  | 'clone'
  | 'lasso_free'
  | 'lasso_poly'
  | 'lasso_magnetic'
  | 'wand'
  | 'pivot';

type AnimMode = 'idle' | 'telegraph';

const LASSO_CYCLE: LassoMode[] = ['lasso_free', 'lasso_poly', 'lasso_magnetic'];

const PRESET_DEFS: Record<RigPresetId, { id: string; label: string; color: string }[]> = {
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
  party_back_5: [
    { id: 'body', label: 'body (Lưng + Đầu)', color: '#3b82f6' },
    { id: 'left_arm', label: 'left_arm (Tay trái)', color: '#10b981' },
    { id: 'right_arm', label: 'right_arm (Tay phải/Vũ khí)', color: '#ef4444' },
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

function dilateSeparable(src: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  const r = Math.max(0, Math.min(20, Math.round(radius)));
  if (r === 0) return src;
  const horiz = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    let cnt = 0;
    for (let x = 0; x < Math.min(w, r); x += 1) cnt += src[row + x];
    for (let x = 0; x < w; x += 1) {
      if (x + r < w) cnt += src[row + x + r];
      if (x - r - 1 >= 0) cnt -= src[row + x - r - 1];
      if (cnt > 0) horiz[row + x] = 1;
    }
  }
  const out = new Uint8Array(w * h);
  for (let x = 0; x < w; x += 1) {
    let cnt = 0;
    for (let y = 0; y < Math.min(h, r); y += 1) cnt += horiz[y * w + x];
    for (let y = 0; y < h; y += 1) {
      if (y + r < h) cnt += horiz[(y + r) * w + x];
      if (y - r - 1 >= 0) cnt -= horiz[(y - r - 1) * w + x];
      if (cnt > 0) out[y * w + x] = 1;
    }
  }
  return out;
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
  patchData?: ImageData;
}

interface ProstheticCfg {
  limb: 'left_arm' | 'right_arm' | 'left_leg' | 'right_leg';
  scale: number;
  opacity: number;
  offsetX: number;
  offsetY: number;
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
  const [preset, setPreset] = useState<RigPresetId>('enemy_6');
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
  const [patchVersion, setPatchVersion] = useState(0);
  const [hasPatch, setHasPatch] = useState(false);

  const [undoCount, setUndoCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);

  const [sameCanvas, setSameCanvas] = useState(true);
  const [stumpBacking, setStumpBacking] = useState(true);
  const [overlapPx, setOverlapPx] = useState(8);
  const [stumpStyle, setStumpStyle] = useState<StumpStyle>('dark_shadow');
  const [generateTres, setGenerateTres] = useState(true);
  const [rigName, setRigName] = useState(assetName || 'gate_guard');
  const [godotSubfolder, setGodotSubfolder] = useState('rigs');
  const [exportDir, setExportDir] = useState(`${godotDir}\\rigs`);
  const [busyMsg, setBusyMsg] = useState<string | null>(null);

  // Hierarchical Animation Preview states
  const [animMode, setAnimMode] = useState<AnimMode>('idle');
  const [isBreathing, setIsBreathing] = useState(true);
  const [showSkeleton, setShowSkeleton] = useState(false);
  const [crippledLimbs, setCrippledLimbs] = useState<Record<string, boolean>>({});
  const severedRef = useRef<Record<string, SeverState>>({});
  const [severedIds, setSeveredIds] = useState<string[]>([]);

  // Prosthetic Overlay Tester (Lognn)
  const [showProsthetic, setShowProsthetic] = useState(false);
  const [prostheticSrc, setProstheticSrc] = useState<string | null>(null);
  const prostheticImgRef = useRef<HTMLImageElement | null>(null);
  const [prostheticCfg, setProstheticCfg] = useState<ProstheticCfg>({
    limb: 'left_arm',
    scale: 1,
    opacity: 0.9,
    offsetX: 0,
    offsetY: 0,
  });

  const baseImgRef = useRef<HTMLImageElement | null>(null);
  const baseImgDataRef = useRef<ImageData | null>(null);
  const patchCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const compositedBaseRef = useRef<HTMLCanvasElement | null>(null);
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
  const cloneSrcRef = useRef<Point2D | null>(null);
  const cloneOffsetRef = useRef<Point2D | null>(null);
  const hydratedRigRef = useRef(false);
  const skipNextPresetResetRef = useRef(false);

  const layers = PRESET_DEFS[preset];

  useEffect(() => {
    setRigName(assetName || 'gate_guard');
  }, [assetName]);

  useEffect(() => {
    setExportDir(`${godotDir}\\rigs`);
  }, [godotDir]);

  useEffect(() => {
    if (!prostheticSrc) {
      prostheticImgRef.current = null;
      return;
    }
    loadImageElement(prostheticSrc)
      .then((el) => {
        prostheticImgRef.current = el;
      })
      .catch(() => {
        prostheticImgRef.current = null;
      });
  }, [prostheticSrc]);

  const initBlankMasks = (w: number, h: number, p: RigPresetId) => {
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
    setCrippledLimbs({});
    if (imgSize) initBlankMasks(imgSize[0], imgSize[1], preset);
    setMaskVersion((v) => v + 1);
  }, [preset]);

  useEffect(() => {
    if (!sourceImage) {
      baseImgRef.current = null;
      baseImgDataRef.current = null;
      patchCanvasRef.current = null;
      compositedBaseRef.current = null;
      edgeGradRef.current = null;
      setImgSize(null);
      setHasPatch(false);
      hydratedRigRef.current = false;
      return;
    }
    let cancelled = false;
    const sig = imageSignature(sourceImage);

    Promise.all([
      loadImageElement(sourceImage),
      loadWorkspaceKey<{
        sourceSig: string;
        preset: RigPresetId;
        activeLayer: string;
        rigName: string;
        sameCanvas: boolean;
        stumpBacking: boolean;
        overlapPx?: number;
        stumpStyle?: StumpStyle;
        generateTres: boolean;
        visibleLayers: Record<string, boolean>;
        pivots: Record<string, [number, number]>;
        masks: Record<string, string>;
        patchDataUrl?: string;
      }>('rig'),
    ]).then(async ([el, saved]) => {
      if (cancelled) return;
      baseImgRef.current = el;
      const w = el.naturalWidth;
      const h = el.naturalHeight;
      setImgSize([w, h]);
      setZoom(1);
      setPan({ x: 0, y: 0 });

      const pc = document.createElement('canvas');
      pc.width = w;
      pc.height = h;
      patchCanvasRef.current = pc;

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
        if (saved.patchDataUrl) {
          try {
            const pEl = await loadImageElement(saved.patchDataUrl);
            pc.getContext('2d')!.drawImage(pEl, 0, 0, w, h);
            setHasPatch(true);
          } catch {
            setHasPatch(false);
          }
        } else {
          setHasPatch(false);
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
                // ignore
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
        if (typeof saved.overlapPx === 'number') setOverlapPx(saved.overlapPx);
        if (saved.stumpStyle) setStumpStyle(saved.stumpStyle);
        if (typeof saved.generateTres === 'boolean') setGenerateTres(saved.generateTres);
        if (saved.visibleLayers) setVisibleLayers(saved.visibleLayers);
        if (saved.pivots) setPivots(saved.pivots);
        severedRef.current = {};
        setSeveredIds([]);
        setCrippledLimbs({});
        hydratedRigRef.current = true;
        setPatchVersion((v) => v + 1);
        setMaskVersion((v) => v + 1);
        return;
      }

      setHasPatch(false);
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
      setCrippledLimbs({});
      hydratedRigRef.current = true;
      setPatchVersion((v) => v + 1);
      setMaskVersion((v) => v + 1);
    });

    return () => {
      cancelled = true;
    };
  }, [sourceImage]);

  // Auto-save full rig masks, patch layer, pivots & options to IndexedDB (debounced 500ms)
  useEffect(() => {
    if (!hydratedRigRef.current || !sourceImage || !imgSize) return;
    const t = window.setTimeout(() => {
      const masksOut: Record<string, string> = {};
      PRESET_DEFS[preset].forEach((l) => {
        const mc = maskCanvasesRef.current[l.id];
        if (mc) masksOut[l.id] = mc.toDataURL('image/png');
      });
      const patchDataUrl = hasPatch && patchCanvasRef.current ? patchCanvasRef.current.toDataURL('image/png') : undefined;
      saveWorkspaceKey('rig', {
        sourceSig: imageSignature(sourceImage),
        preset,
        activeLayer,
        rigName,
        sameCanvas,
        stumpBacking,
        overlapPx,
        stumpStyle,
        generateTres,
        visibleLayers,
        pivots,
        masks: masksOut,
        patchDataUrl,
      });
    }, 500);
    return () => window.clearTimeout(t);
  }, [
    sourceImage,
    imgSize,
    maskVersion,
    patchVersion,
    hasPatch,
    pivots,
    visibleLayers,
    activeLayer,
    preset,
    sameCanvas,
    stumpBacking,
    overlapPx,
    stumpStyle,
    generateTres,
    rigName,
  ]);

  const getCompositedBaseCanvas = useCallback((): HTMLCanvasElement | null => {
    const img = baseImgRef.current;
    if (!img || !imgSize) return null;
    const [w, h] = imgSize;
    const c = compositedBaseRef.current ?? document.createElement('canvas');
    compositedBaseRef.current = c;
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0);
    if (patchCanvasRef.current) {
      ctx.drawImage(patchCanvasRef.current, 0, 0);
    }
    return c;
  }, [imgSize]);

  const pushSnapshot = useCallback((layerId: string, includePatch = false) => {
    const mc = maskCanvasesRef.current[layerId];
    if (!mc) return;
    const snap: MaskSnapshot = {
      layerId,
      data: mc.getContext('2d')!.getImageData(0, 0, mc.width, mc.height),
    };
    if (includePatch && patchCanvasRef.current) {
      snap.patchData = patchCanvasRef.current
        .getContext('2d')!
        .getImageData(0, 0, patchCanvasRef.current.width, patchCanvasRef.current.height);
    }
    undoStackRef.current = [...undoStackRef.current.slice(-14), snap];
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
    const redoSnap: MaskSnapshot = {
      layerId: last.layerId,
      data: ctx.getImageData(0, 0, mc.width, mc.height),
    };
    ctx.putImageData(last.data, 0, 0);
    if (last.patchData && patchCanvasRef.current) {
      const pctx = patchCanvasRef.current.getContext('2d')!;
      redoSnap.patchData = pctx.getImageData(
        0,
        0,
        patchCanvasRef.current.width,
        patchCanvasRef.current.height,
      );
      pctx.putImageData(last.patchData, 0, 0);
      setPatchVersion((v) => v + 1);
    }
    redoStackRef.current.push(redoSnap);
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
    const undoSnap: MaskSnapshot = {
      layerId: next.layerId,
      data: ctx.getImageData(0, 0, mc.width, mc.height),
    };
    ctx.putImageData(next.data, 0, 0);
    if (next.patchData && patchCanvasRef.current) {
      const pctx = patchCanvasRef.current.getContext('2d')!;
      undoSnap.patchData = pctx.getImageData(
        0,
        0,
        patchCanvasRef.current.width,
        patchCanvasRef.current.height,
      );
      pctx.putImageData(next.patchData, 0, 0);
      setPatchVersion((v) => v + 1);
    }
    undoStackRef.current.push(undoSnap);
    setUndoCount(undoStackRef.current.length);
    setRedoCount(redoStackRef.current.length);
    setMaskVersion((v) => v + 1);
    onNotify('info', `Redo lớp "${next.layerId}"`);
  }, [onNotify]);

  // Rebuild per-part textures INCLUDING live Clone Stamp patches AND live stump backing overlap!
  const rebuildPartTexturesAndCounts = useCallback(() => {
    const base = getCompositedBaseCanvas();
    if (!base || !imgSize) return;
    const [w, h] = imgSize;
    const baseData = base.getContext('2d')!.getImageData(0, 0, w, h).data;
    const counts: Record<string, number> = {};
    const parts: Record<string, HTMLCanvasElement> = {};

    const coreId = preset === 'enemy_6' ? 'torso' : 'body';
    const boolMasks: Record<string, Uint8Array> = {};
    const limbUnion = new Uint8Array(w * h);

    layers.forEach((l) => {
      const mc = maskCanvasesRef.current[l.id];
      if (!mc) return;
      const md = mc.getContext('2d')!.getImageData(0, 0, w, h).data;
      const bm = new Uint8Array(w * h);
      let cnt = 0;
      for (let i = 0; i < w * h; i += 1) {
        if (md[i * 4 + 3] > 20) {
          bm[i] = 1;
          cnt += 1;
          if (l.id !== coreId) limbUnion[i] = 1;
        }
      }
      boolMasks[l.id] = bm;
      counts[l.id] = cnt;
    });

    layers.forEach((l) => {
      const bm = boolMasks[l.id];
      if (!bm) return;
      const pc = document.createElement('canvas');
      pc.width = w;
      pc.height = h;
      const pctx = pc.getContext('2d')!;
      if (l.id === coreId && stumpBacking && overlapPx > 0) {
        const dilated = dilateSeparable(bm, w, h, overlapPx);
        const out = pctx.createImageData(w, h);
        const blood = stumpStyle === 'dried_blood';
        for (let i = 0; i < w * h; i += 1) {
          const o = i * 4;
          const a = baseData[o + 3];
          if (a <= 15) continue;
          const inCore = bm[i] === 1;
          const inBack = !inCore && dilated[i] === 1 && limbUnion[i] === 1;
          if (!inCore && !inBack) continue;
          if (inBack && blood) {
            out.data[o] = Math.min(255, Math.round(baseData[o] * 0.42 + 44));
            out.data[o + 1] = Math.round(baseData[o + 1] * 0.14);
            out.data[o + 2] = Math.round(baseData[o + 2] * 0.14);
          } else if (inBack) {
            out.data[o] = Math.round(baseData[o] * 0.28);
            out.data[o + 1] = Math.round(baseData[o + 1] * 0.28);
            out.data[o + 2] = Math.round(baseData[o + 2] * 0.28);
          } else {
            out.data[o] = baseData[o];
            out.data[o + 1] = baseData[o + 1];
            out.data[o + 2] = baseData[o + 2];
          }
          out.data[o + 3] = a;
        }
        pctx.putImageData(out, 0, 0);
      } else {
        const mc = maskCanvasesRef.current[l.id];
        if (mc) {
          pctx.drawImage(base, 0, 0);
          pctx.globalCompositeOperation = 'destination-in';
          pctx.drawImage(mc, 0, 0);
          pctx.globalCompositeOperation = 'source-over';
        }
      }
      parts[l.id] = pc;
    });

    partCanvasesRef.current = parts;
    setPixelCounts(counts);
  }, [getCompositedBaseCanvas, imgSize, layers, overlapPx, preset, stumpBacking, stumpStyle]);

  const renderEditor = useCallback(() => {
    const vc = viewCanvasRef.current;
    const base = getCompositedBaseCanvas();
    if (!vc || !base || !imgSize) return;
    const [w, h] = imgSize;
    if (vc.width !== w || vc.height !== h) {
      vc.width = w;
      vc.height = h;
    }
    const ctx = vc.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);
    ctx.globalAlpha = 0.88;
    ctx.drawImage(base, 0, 0);
    ctx.globalAlpha = 1;

    layers.forEach((l) => {
      if (!visibleLayers[l.id]) return;
      const mc = maskCanvasesRef.current[l.id];
      if (!mc) return;
      ctx.save();
      ctx.globalAlpha = l.id === activeLayer ? 0.52 : 0.26;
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

    // Clone Stamp source crosshair marker
    if (tool === 'clone' && cloneSrcRef.current) {
      const s = cloneSrcRef.current;
      const r = Math.max(10, Math.min(w, h) * 0.02);
      ctx.save();
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
      ctx.moveTo(s.x - r * 1.5, s.y);
      ctx.lineTo(s.x + r * 1.5, s.y);
      ctx.moveTo(s.x, s.y - r * 1.5);
      ctx.lineTo(s.x, s.y + r * 1.5);
      ctx.stroke();
      ctx.restore();
    }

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
  }, [activeLayer, getCompositedBaseCanvas, imgSize, layers, pivots, tool, visibleLayers]);

  useEffect(() => {
    rebuildPartTexturesAndCounts();
    renderEditor();
  }, [
    maskVersion,
    patchVersion,
    visibleLayers,
    activeLayer,
    pivots,
    imgSize,
    stumpBacking,
    overlapPx,
    stumpStyle,
    rebuildPartTexturesAndCounts,
    renderEditor,
  ]);

  // Hierarchical Godot-style Animation Preview (Idle / Telegraph / Cripple / Skeleton / Prosthetic)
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
        const coreId = preset === 'enemy_6' ? 'torso' : 'body';
        const corePiv = pivots[coreId] || [w / 2, h / 2];

        // Compute parent core motion
        let coreDx = 0;
        let coreDy = 0;
        let coreRot = 0;
        let headRot = 0;
        let lArmRot = 0;
        let rArmRot = 0;

        if (animMode === 'telegraph') {
          const cycle = (t * 0.9) % 1;
          if (cycle < 0.52) {
            // Windup telegraph
            const k = cycle / 0.52;
            const e = 1 - Math.pow(1 - k, 3);
            coreDx = -w * 0.03 * e;
            coreDy = -h * 0.015 * e;
            coreRot = -0.1 * e;
            rArmRot = -0.86 * e;
            lArmRot = 0.25 * e;
            headRot = -0.05 * e;
          } else if (cycle < 0.68) {
            // Strike lunge
            const k = (cycle - 0.52) / 0.16;
            coreDx = -w * 0.03 + w * 0.095 * k;
            coreDy = -h * 0.015 + h * 0.028 * k;
            coreRot = -0.1 + 0.24 * k;
            rArmRot = -0.86 + 1.5 * k;
            lArmRot = 0.25 - 0.48 * k;
            headRot = 0.08 * k;
          } else {
            // Recover
            const k = (cycle - 0.68) / 0.32;
            const e = 1 - k;
            coreDx = w * 0.065 * e;
            coreDy = h * 0.013 * e;
            coreRot = 0.14 * e;
            rArmRot = 0.64 * e;
            lArmRot = -0.23 * e;
            headRot = 0.08 * e;
          }
        } else if (isBreathing) {
          const presetIdle = rigMeta.idle_preset || 'heavy_breath';
          const freq = presetIdle === 'twitch' ? 4.5 : presetIdle === 'calm' ? 1.6 : 2.3;
          const b = Math.sin(t * freq);
          const jitter = presetIdle === 'twitch' ? Math.sin(t * 21) * 0.018 : 0;
          coreDy = b * (h * (presetIdle === 'calm' ? 0.005 : 0.01));
          coreRot = presetIdle === 'lantern_sway' ? b * 0.03 : jitter;
          headRot = b * 0.028 + jitter;
          lArmRot = b * 0.055;
          rArmRot = -b * (presetIdle === 'lantern_sway' ? 0.09 : 0.055);
        }

        const applyCoreTransform = () => {
          ctx.translate(corePiv[0] + coreDx, corePiv[1] + coreDy);
          ctx.rotate(coreRot);
          ctx.translate(-corePiv[0], -corePiv[1]);
        };

        const drawSevered = (id: string) => {
          const partCanvas = partCanvasesRef.current[id];
          const sev = severedRef.current[id];
          if (!partCanvas || !sev) return;
          const [px, py] = pivots[id] || corePiv;
          sev.time += dt;
          const tx = sev.vx * sev.time;
          const ty = sev.vy * sev.time + 0.5 * 1400 * sev.time * sev.time;
          ctx.save();
          ctx.translate(px + tx, py + Math.min(ty, h * 0.9));
          ctx.rotate(sev.spin * sev.time);
          ctx.globalAlpha = Math.max(0.22, 1 - sev.time * 0.25);
          ctx.drawImage(partCanvas, -px, -py);
          ctx.restore();
        };

        const drawProstheticIfTarget = (limbId: string, px: number, py: number) => {
          const pImg = prostheticImgRef.current;
          if (!pImg || prostheticCfg.limb !== limbId) return;
          ctx.save();
          ctx.globalAlpha = prostheticCfg.opacity;
          const dw = pImg.naturalWidth * prostheticCfg.scale * (h / Math.max(pImg.naturalHeight * 3.2, 1));
          const dh = pImg.naturalHeight * prostheticCfg.scale * (h / Math.max(pImg.naturalHeight * 3.2, 1));
          ctx.drawImage(
            pImg,
            px - dw / 2 + prostheticCfg.offsetX,
            py + prostheticCfg.offsetY,
            dw,
            dh,
          );
          ctx.restore();
        };

        const drawLimb = (
          id: string,
          localRot: number,
          inheritCore: boolean,
          inheritRightArm = false,
        ) => {
          if (severedRef.current[id]) {
            drawSevered(id);
            return;
          }
          if (inheritRightArm && severedRef.current.right_arm) return;
          const partCanvas = partCanvasesRef.current[id];
          const [px, py] = pivots[id] || corePiv;
          const isCrippled = Boolean(crippledLimbs[id]);
          const droop = isCrippled ? (id.includes('left') ? -0.18 : 0.18) : 0;

          ctx.save();
          if (inheritCore) applyCoreTransform();
          if (inheritRightArm) {
            const rp = pivots.right_arm || corePiv;
            const rCrip = crippledLimbs.right_arm ? 0.18 : 0;
            ctx.translate(rp[0], rp[1]);
            ctx.rotate(rArmRot + rCrip);
            ctx.translate(-rp[0], -rp[1]);
          }
          ctx.translate(px, py);
          ctx.rotate(localRot + droop);
          if (isCrippled) ctx.filter = 'brightness(0.5) saturate(0.45)';
          if (partCanvas) ctx.drawImage(partCanvas, -px, -py);
          ctx.filter = 'none';
          drawProstheticIfTarget(id, 0, 0);
          ctx.restore();
        };

        // 1. Grounded legs (do NOT inherit torso lunge vertically so hip separation bugs show immediately!)
        drawLimb('left_leg', 0, false);
        drawLimb('right_leg', 0, false);

        // 2. Core torso / body
        const coreCanvas = partCanvasesRef.current[coreId];
        if (coreCanvas) {
          ctx.save();
          applyCoreTransform();
          ctx.drawImage(coreCanvas, 0, 0);
          ctx.restore();
        }

        // 3. Children inheriting Core transform
        drawLimb('left_arm', lArmRot, true);
        drawLimb('right_arm', rArmRot, true);
        if (preset === 'enemy_6') {
          drawLimb('head', headRot, true);
          drawLimb('weapon', 0, true, true);
        }

        // 4. Skeleton Overlay
        if (showSkeleton) {
          const toCoreWorld = (pt: [number, number]): [number, number] => {
            const lx = pt[0] - corePiv[0];
            const ly = pt[1] - corePiv[1];
            const c = Math.cos(coreRot);
            const s = Math.sin(coreRot);
            return [corePiv[0] + coreDx + lx * c - ly * s, corePiv[1] + coreDy + lx * s + ly * c];
          };
          const wc = [corePiv[0] + coreDx, corePiv[1] + coreDy] as [number, number];
          ctx.save();
          ctx.lineWidth = Math.max(2, Math.min(w, h) * 0.005);
          const boneTo = (target: [number, number], color: string) => {
            ctx.strokeStyle = color;
            ctx.beginPath();
            ctx.moveTo(wc[0], wc[1]);
            ctx.lineTo(target[0], target[1]);
            ctx.stroke();
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(target[0], target[1], Math.max(4, Math.min(w, h) * 0.011), 0, Math.PI * 2);
            ctx.fill();
          };
          if (pivots.left_leg) boneTo(pivots.left_leg, '#a855f7');
          if (pivots.right_leg) boneTo(pivots.right_leg, '#ec4899');
          if (pivots.left_arm) boneTo(toCoreWorld(pivots.left_arm), '#10b981');
          if (pivots.right_arm) {
            const raW = toCoreWorld(pivots.right_arm);
            boneTo(raW, '#ef4444');
            if (preset === 'enemy_6' && pivots.weapon) {
              const wp = toCoreWorld(pivots.weapon);
              ctx.strokeStyle = '#0ea5e9';
              ctx.beginPath();
              ctx.moveTo(raW[0], raW[1]);
              ctx.lineTo(wp[0], wp[1]);
              ctx.stroke();
            }
          }
          if (preset === 'enemy_6' && pivots.head) boneTo(toCoreWorld(pivots.head), '#f59e0b');
          ctx.fillStyle = '#fde047';
          ctx.beginPath();
          ctx.arc(wc[0], wc[1], Math.max(5, Math.min(w, h) * 0.014), 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [imgSize, pivots, isBreathing, animMode, preset, showSkeleton, crippledLimbs, rigMeta.idle_preset, prostheticCfg]);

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
      else if (key === 's') {
        setTool('clone');
        onNotify('info', 'Clone Stamp (S)', 'Alt+Click lên ảnh để lấy mẫu vùng tô vá.');
      } else if (key === 'w') setTool('wand');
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
      const base = getCompositedBaseCanvas();
      const res = await api.rigAutoSegment({
        image_base64: stripDataUrl(base ? base.toDataURL('image/png') : sourceImage),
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
      onNotify('ok', 'Đã tự động tách chi!', 'Dùng L / W / B / S (Clone Stamp) để chỉnh tinh.');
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

  const stampCloneAt = (x: number, y: number) => {
    const img = baseImgRef.current;
    const pc = patchCanvasRef.current;
    const mc = maskCanvasesRef.current[activeLayer];
    const def = layers.find((l) => l.id === activeLayer);
    const off = cloneOffsetRef.current;
    if (!img || !pc || !mc || !def || !off || !imgSize) return;
    const sx = x + off.x;
    const sy = y + off.y;
    const pctx = pc.getContext('2d')!;
    pctx.save();
    pctx.beginPath();
    pctx.arc(x, y, brushSize, 0, Math.PI * 2);
    pctx.clip();
    pctx.drawImage(
      img,
      sx - brushSize,
      sy - brushSize,
      brushSize * 2,
      brushSize * 2,
      x - brushSize,
      y - brushSize,
      brushSize * 2,
      brushSize * 2,
    );
    pctx.restore();

    // Paint cloned region into active layer mask too
    const [r, g, b] = hexToRgbTuple(def.color);
    const mctx = mc.getContext('2d')!;
    mctx.globalCompositeOperation = 'source-over';
    mctx.fillStyle = `rgb(${r},${g},${b})`;
    mctx.beginPath();
    mctx.arc(x, y, brushSize, 0, Math.PI * 2);
    mctx.fill();
    setHasPatch(true);
    renderEditor();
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

    if (tool === 'clone') {
      if (e.altKey) {
        cloneSrcRef.current = rawPt;
        cloneOffsetRef.current = null;
        renderEditor();
        onNotify('info', 'Đã lấy mẫu Clone Stamp', `(${Math.round(rawPt.x)}, ${Math.round(rawPt.y)})`);
        return;
      }
      if (!cloneSrcRef.current) {
        onNotify('err', 'Chưa lấy mẫu màu', 'Giữ Alt + Click lên vùng áo/da muốn copy trước!');
        return;
      }
      cloneOffsetRef.current = {
        x: cloneSrcRef.current.x - rawPt.x,
        y: cloneSrcRef.current.y - rawPt.y,
      };
      pushSnapshot(activeLayer, true);
      isDrawingRef.current = true;
      stampCloneAt(rawPt.x, rawPt.y);
      return;
    }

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
    if (tool === 'clone') {
      stampCloneAt(rawPt.x, rawPt.y);
    } else if (tool === 'lasso_free') {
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
    if (tool === 'clone') {
      setPatchVersion((v) => v + 1);
      setMaskVersion((v) => v + 1);
      return;
    }
    if (tool === 'brush' || tool === 'eraser') {
      setMaskVersion((v) => v + 1);
    }
  };

  const handleClearPatch = () => {
    if (!patchCanvasRef.current) return;
    patchCanvasRef.current.getContext('2d')!.clearRect(0, 0, patchCanvasRef.current.width, patchCanvasRef.current.height);
    setHasPatch(false);
    setPatchVersion((v) => v + 1);
    onNotify('info', 'Đã xóa các nét vá Clone Stamp');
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
    setCrippledLimbs({});
  };

  const handleExport = async (writeToGodot: boolean) => {
    if (!sourceImage) return;
    setBusyMsg(writeToGodot ? 'Đang xuất sang Godot...' : 'Đang đóng gói ZIP...');
    try {
      const base = getCompositedBaseCanvas();
      const baseDataUrl = base ? base.toDataURL('image/png') : sourceImage;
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
        image_base64: stripDataUrl(baseDataUrl),
        masks: masksPayload,
        pivots,
        rig_name: rigName,
        preset,
        same_canvas: sameCanvas,
        stump_backing: stumpBacking,
        generate_tres: generateTres,
        export_dir: writeToGodot && !useBrowserFs ? exportDir : null,
        rig_meta: rigMeta,
        overlap_px: overlapPx,
        stump_style: stumpStyle,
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
            { id: 'clone', label: 'Vá khớp', title: 'Clone Stamp (S) — Alt+Click lấy mẫu', icon: Stamp },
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

        {(tool === 'brush' || tool === 'eraser' || tool === 'clone') && (
          <div className="w-full px-1 space-y-1 text-center">
            <div className="text-[10px] studio-muted font-mono">Cỡ {brushSize}</div>
            <input
              type="range"
              min={4}
              max={90}
              value={brushSize}
              onChange={(e) => setBrushSize(Number(e.target.value))}
              className="w-full studio-range"
            />
            {tool === 'clone' && hasPatch && (
              <button
                type="button"
                onClick={handleClearPatch}
                className="studio-btn-secondary w-full py-0.5 text-[9.5px]"
              >
                Xóa vá
              </button>
            )}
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
              onChange={(e) => setPreset(e.target.value as RigPresetId)}
            >
              <option value="enemy_6">Quái Combat (6 lớp + weapon)</option>
              <option value="party_back_5">Đội Hình Quay Lưng (5 lớp — Lognn/Ann)</option>
              <option value="character_5">Nhân vật Chính diện (5 lớp)</option>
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
            <span><kbd className="font-mono font-bold">S</kbd> Clone Stamp (Alt+Click lấy mẫu)</span>
            <span><kbd className="font-mono font-bold">P</kbd> Đặt Pivot khớp</span>
            <span><kbd className="font-mono font-bold">Space</kbd> / Cuộn: Pan &amp; Zoom</span>
            <span><kbd className="font-mono font-bold">Enter</kbd> Khép nét · <kbd className="font-mono font-bold">Bksp</kbd> Lùi</span>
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
              if (tool === 'brush' || tool === 'eraser' || tool === 'clone') isDrawingRef.current = false;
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

      {/* Right Panel: Layers + Hierarchical Test Preview + Prosthetic + Export */}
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
              const isLimb = l.id !== 'torso' && l.id !== 'body';
              const isCrip = Boolean(crippledLimbs[l.id]);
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
                  <div className="flex items-center gap-1 shrink-0">
                    <span className="text-[10px] font-mono studio-muted hidden sm:inline">
                      {cnt > 0 ? `${Math.round(cnt / 1000)}k` : 'trống'}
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
                    {isLimb && cnt > 0 && (
                      <>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setCrippledLimbs((prev) => ({ ...prev, [l.id]: !prev[l.id] }));
                          }}
                          className="px-1.5 py-0.5 rounded-full text-[10px] font-bold cursor-pointer border"
                          style={{
                            background: isCrip ? 'var(--ux-warn)' : 'var(--ux-surface)',
                            borderColor: 'var(--ux-line-2)',
                            color: isCrip ? '#0b0b0d' : 'var(--ux-ink-2)',
                          }}
                          title="Phế chi (tối màu + rũ khớp 10°)"
                        >
                          Phế
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSeverTest(l.id);
                          }}
                          className="px-1.5 py-0.5 rounded-full text-[10px] font-bold cursor-pointer border"
                          style={{
                            background: 'color-mix(in srgb, var(--ux-danger) 15%, transparent)',
                            borderColor: 'color-mix(in srgb, var(--ux-danger) 40%, transparent)',
                            color: 'var(--ux-danger)',
                          }}
                          title="Chặt đứt chi rơi xuống"
                        >
                          Chặt
                        </button>
                      </>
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

        {/* Hierarchical Preview + Telegraph / Cripple / Skeleton / Prosthetic */}
        <div className="studio-panel p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="text-xs font-bold uppercase tracking-wider">Test Chuyển Động (Godot Rig)</div>
            <div className="flex flex-wrap items-center gap-1">
              <button
                onClick={() => {
                  setAnimMode('idle');
                  setIsBreathing((b) => (animMode === 'idle' ? !b : true));
                }}
                className={`${animMode === 'idle' && isBreathing ? 'studio-btn-primary' : 'studio-btn-secondary'} px-2 py-1 text-[10.5px] flex items-center gap-1`}
              >
                <Play className="w-3 h-3" aria-hidden={true} /> Thở
              </button>
              <button
                onClick={() => setAnimMode((m) => (m === 'telegraph' ? 'idle' : 'telegraph'))}
                className={`${animMode === 'telegraph' ? 'studio-btn-primary' : 'studio-btn-secondary'} px-2 py-1 text-[10.5px] flex items-center gap-1`}
                title="Kiểm tra vung tay/vũ khí có bị hở hông/vai không"
              >
                <Swords className="w-3 h-3" aria-hidden={true} /> Báo đòn
              </button>
              <button
                onClick={() => setShowSkeleton((s) => !s)}
                className={`${showSkeleton ? 'studio-btn-primary' : 'studio-btn-secondary'} px-2 py-1 text-[10.5px] flex items-center gap-1`}
                title="Hiện lưới xương nối từ tâm thân ra các khớp"
              >
                <Bone className="w-3 h-3" aria-hidden={true} /> Xương
              </button>
              {(severedIds.length > 0 || Object.values(crippledLimbs).some(Boolean)) && (
                <button
                  onClick={handleResetSever}
                  className="studio-btn-secondary px-2 py-1 text-[10.5px] flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" aria-hidden={true} /> Hồi
                </button>
              )}
            </div>
          </div>
          <div className="checkerboard rounded-xl h-44 flex items-center justify-center overflow-hidden border" style={{ borderColor: 'var(--ux-line)' }}>
            <canvas ref={previewCanvasRef} className="max-h-full w-auto block" />
          </div>

          {/* Collapsible Prosthetic Tester (Lognn) */}
          <div className="studio-card-soft p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowProsthetic((s) => !s)}
                className="text-[11px] font-bold studio-accent-text cursor-pointer"
              >
                {showProsthetic ? '▾' : '▸'} Thử Chi Giả (Lognn / Prosthetic Overlay)
              </button>
              <label className="studio-btn-secondary px-2 py-0.5 text-[10.5px] flex items-center gap-1 cursor-pointer">
                <Upload className="w-3 h-3" aria-hidden={true} /> Nạp PNG chi giả
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      setProstheticSrc(await readFileAsDataUrl(f));
                      setShowProsthetic(true);
                      onNotify('ok', 'Đã gắn mẫu chi giả', f.name);
                    }
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
            {showProsthetic && (
              <div className="grid grid-cols-2 gap-2 text-[10.5px] studio-muted">
                <div>
                  Gắn vào khớp
                  <select
                    className="studio-input w-full px-2 py-1 text-[11px] mt-0.5"
                    value={prostheticCfg.limb}
                    onChange={(e) =>
                      setProstheticCfg({
                        ...prostheticCfg,
                        limb: e.target.value as ProstheticCfg['limb'],
                      })
                    }
                  >
                    <option value="left_arm">left_arm (Tay trái)</option>
                    <option value="right_arm">right_arm (Tay phải)</option>
                    <option value="left_leg">left_leg (Chân trái)</option>
                    <option value="right_leg">right_leg (Chân phải)</option>
                  </select>
                </div>
                <div>
                  Tỷ lệ ({prostheticCfg.scale.toFixed(2)})
                  <input
                    type="range"
                    min={0.3}
                    max={2}
                    step={0.05}
                    value={prostheticCfg.scale}
                    onChange={(e) => setProstheticCfg({ ...prostheticCfg, scale: Number(e.target.value) })}
                    className="w-full studio-range mt-1.5"
                  />
                </div>
                <div>
                  Lệch X ({prostheticCfg.offsetX}px)
                  <input
                    type="range"
                    min={-80}
                    max={80}
                    value={prostheticCfg.offsetX}
                    onChange={(e) => setProstheticCfg({ ...prostheticCfg, offsetX: Number(e.target.value) })}
                    className="w-full studio-range"
                  />
                </div>
                <div>
                  Lệch Y ({prostheticCfg.offsetY}px) · Mờ {Math.round(prostheticCfg.opacity * 100)}%
                  <input
                    type="range"
                    min={-80}
                    max={80}
                    value={prostheticCfg.offsetY}
                    onChange={(e) => setProstheticCfg({ ...prostheticCfg, offsetY: Number(e.target.value) })}
                    className="w-full studio-range"
                  />
                </div>
                {prostheticSrc && (
                  <button
                    type="button"
                    onClick={() => setProstheticSrc(null)}
                    className="col-span-2 studio-btn-secondary py-1 text-[10.5px]"
                  >
                    Gỡ ảnh mẫu chi giả
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Export Panel */}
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
            label="Bù khớp / Overlap (Khớp cụt)"
            hintOff="Không mở rộng torso"
            hintOn={`Nới biên ${overlapPx}px chống thủng thân`}
          />
          {stumpBacking && (
            <div className="studio-card-soft p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] studio-muted">
              <div>
                Độ ăn sâu ({overlapPx}px)
                <input
                  type="range"
                  min={0}
                  max={16}
                  value={overlapPx}
                  onChange={(e) => setOverlapPx(Number(e.target.value))}
                  className="w-full studio-range mt-1"
                />
              </div>
              <div>
                Kiểu khớp cụt
                <select
                  className="studio-input w-full px-2 py-1 text-[11px] mt-0.5"
                  value={stumpStyle}
                  onChange={(e) => setStumpStyle(e.target.value as StumpStyle)}
                >
                  <option value="dark_shadow">Bóng tối hốc khớp</option>
                  <option value="dried_blood">Vết máu khô sẫm</option>
                </select>
              </div>
            </div>
          )}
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
