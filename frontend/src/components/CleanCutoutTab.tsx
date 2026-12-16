import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Upload,
  Sparkles,
  Pipette,
  Eraser,
  Undo2,
  Redo2,
  RotateCcw,
  Download,
  Scissors,
  Grid2x2,
  FolderOutput,
  SplitSquareHorizontal,
  Star,
  Wand2,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Keyboard,
  Trash2,
  Crop,
  Map as MapIcon,
  X,
} from 'lucide-react';
import {
  api,
  downloadBase64File,
  getEngineMode,
  loadImageElement,
  readFileAsDataUrl,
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
import { LucianCompareSlider } from './lucian/LucianCompareSlider';
import { LucianStretchySwitch } from './lucian/LucianStretchySwitch';
import { LucianPillTabs } from './lucian/LucianPillTabs';
import { BatchPipelinePanel } from './BatchPipelinePanel';
import { PhotopeaLassoMenu, LassoMode } from './PhotopeaLassoMenu';
import {
  applyColorFilterToCanvas,
  COLOR_PRESETS,
  ColorLockConfig,
} from '../utils/godotExportHelpers';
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
  originalImage: string | null;
  currentImage: string | null;
  assetName: string;
  godotDir: string;
  godotDirHandle: GodotDirHandle | null;
  onEnsureGodotDir: () => Promise<GodotDirHandle | null>;
  onNotify: (kind: ToastKind, title: string, subtitle?: string) => void;
  onImageLoaded: (original: string, name: string) => void;
  onImageUpdated: (next: string) => void;
  onAssetNameChange: (name: string) => void;
  onSendToRig: () => void;
  onSendToSheet: () => void;
  onSendToMapRig: () => void;
}

type CleanTool = 'none' | 'lasso_free' | 'lasso_poly' | 'lasso_magnetic' | 'wand' | 'brush' | 'eyedropper';

const LASSO_CYCLE: LassoMode[] = ['lasso_free', 'lasso_poly', 'lasso_magnetic'];

export default function CleanCutoutTab({
  originalImage,
  currentImage,
  assetName,
  godotDir,
  godotDirHandle,
  onEnsureGodotDir,
  onNotify,
  onImageLoaded,
  onImageUpdated,
  onAssetNameChange,
  onSendToRig,
  onSendToSheet,
  onSendToMapRig,
}: Props) {
  const [history, setHistory] = useState<string[]>([]);
  const [future, setFuture] = useState<string[]>([]);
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

  // Photopea tools & viewport navigation
  const [tool, setTool] = useState<CleanTool>('lasso_magnetic');
  const [lassoMode, setLassoMode] = useState<LassoMode>('lasso_magnetic');
  const [selectOp, setSelectOp] = useState<'add' | 'subtract'>('add');
  const [wandTol, setWandTol] = useState(32);
  const [brushSize, setBrushSize] = useState(28);
  const [splitCompare, setSplitCompare] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Point2D>({ x: 0, y: 0 });
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [hasSelection, setHasSelection] = useState(false);

  const [saveSubfolder, setSaveSubfolder] = useState('enemies');
  const [savePath, setSavePath] = useState(`${godotDir}\\enemies\\${assetName || 'asset'}.png`);
  const [imgSize, setImgSize] = useState<{ w: number; h: number } | null>(null);
  const [subMode, setSubMode] = useState<'single' | 'batch'>('single');
  const [colorCfg, setColorCfg] = useState<ColorLockConfig>(() => {
    try {
      const saved = localStorage.getItem('rift_color_preset');
      if (saved) return JSON.parse(saved) as ColorLockConfig;
    } catch {
      // ignore
    }
    return COLOR_PRESETS.none;
  });
  const [previewColorFilter, setPreviewColorFilter] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const origSigRef = useRef<string>('');
  origSigRef.current = imageSignature(originalImage);

  // Hydrate CleanCutoutTab settings & Undo history (matching current original image signature)
  useEffect(() => {
    let cancelled = false;
    loadWorkspaceKey<{
      sourceSig: string;
      history: string[];
      aiModel: string;
      alphaMatting: boolean;
      fgThresh: number;
      bgThresh: number;
      chromaHex: string;
      tolerance: number;
      despill: number;
      borderFlood: boolean;
      wandTol: number;
      brushSize: number;
      lassoMode: LassoMode;
    }>('clean').then((saved) => {
      if (cancelled) return;
      if (saved) {
        if (saved.aiModel) setAiModel(saved.aiModel);
        if (typeof saved.alphaMatting === 'boolean') setAlphaMatting(saved.alphaMatting);
        if (typeof saved.fgThresh === 'number') setFgThresh(saved.fgThresh);
        if (typeof saved.bgThresh === 'number') setBgThresh(saved.bgThresh);
        if (saved.chromaHex) setChromaHex(saved.chromaHex);
        if (typeof saved.tolerance === 'number') setTolerance(saved.tolerance);
        if (typeof saved.despill === 'number') setDespill(saved.despill);
        if (typeof saved.borderFlood === 'boolean') setBorderFlood(saved.borderFlood);
        if (typeof saved.wandTol === 'number') setWandTol(saved.wandTol);
        if (typeof saved.brushSize === 'number') setBrushSize(saved.brushSize);
        if (saved.lassoMode) setLassoMode(saved.lassoMode);
        if (saved.sourceSig && saved.sourceSig === origSigRef.current && Array.isArray(saved.history)) {
          setHistory(saved.history.slice(-6));
        }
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
      saveWorkspaceKey('clean', {
        sourceSig: origSigRef.current,
        history: history.slice(-6),
        aiModel,
        alphaMatting,
        fgThresh,
        bgThresh,
        chromaHex,
        tolerance,
        despill,
        borderFlood,
        wandTol,
        brushSize,
        lassoMode,
      });
    }, 450);
    return () => window.clearTimeout(t);
  }, [
    hydrated,
    originalImage,
    history,
    aiModel,
    alphaMatting,
    fgThresh,
    bgThresh,
    chromaHex,
    tolerance,
    despill,
    borderFlood,
    wandTol,
    brushSize,
    lassoMode,
  ]);

  const selCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const workImgDataRef = useRef<ImageData | null>(null);
  const edgeGradRef = useRef<Float32Array | null>(null);

  const isDrawingRef = useRef(false);
  const panDragRef = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null);
  const polyPtsRef = useRef<Point2D[]>([]);
  const hoverPtRef = useRef<Point2D | null>(null);

  useEffect(() => {
    setSavePath(`${godotDir}\\${saveSubfolder}\\${assetName || 'asset'}.png`);
  }, [godotDir, saveSubfolder, assetName]);

  const checkSelectionNonEmpty = useCallback(() => {
    const sc = selCanvasRef.current;
    if (!sc || sc.width === 0 || sc.height === 0) {
      setHasSelection(false);
      return;
    }
    const step = Math.max(1, Math.floor(Math.max(sc.width, sc.height) / 160));
    const d = sc.getContext('2d')!.getImageData(0, 0, sc.width, sc.height).data;
    for (let y = 0; y < sc.height; y += step) {
      for (let x = 0; x < sc.width; x += step) {
        if (d[(y * sc.width + x) * 4 + 3] > 20) {
          setHasSelection(true);
          return;
        }
      }
    }
    setHasSelection(false);
  }, []);

  const drawOverlay = useCallback(() => {
    const oc = overlayCanvasRef.current;
    const sc = selCanvasRef.current;
    if (!oc || !sc) return;
    const w = oc.width;
    const h = oc.height;
    const ctx = oc.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);

    // Draw committed selection mask highlight
    ctx.save();
    ctx.globalAlpha = 0.55;
    ctx.drawImage(sc, 0, 0);
    ctx.restore();

    // Draw active polygon / magnetic lasso preview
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

      // Draw anchor dots for poly/magnetic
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
  }, [tool]);

  // Load ImageData + Sobel gradient map when image changes
  useEffect(() => {
    if (!currentImage) {
      setImgSize(null);
      workImgDataRef.current = null;
      edgeGradRef.current = null;
      setHasSelection(false);
      return;
    }
    loadImageElement(currentImage)
      .then((el) => {
        const w = el.naturalWidth;
        const h = el.naturalHeight;
        setImgSize({ w, h });
        const tmp = document.createElement('canvas');
        tmp.width = w;
        tmp.height = h;
        const tctx = tmp.getContext('2d')!;
        tctx.drawImage(el, 0, 0);
        const idata = tctx.getImageData(0, 0, w, h);
        workImgDataRef.current = idata;
        edgeGradRef.current = computeEdgeGradientMap(idata);

        if (!selCanvasRef.current) selCanvasRef.current = document.createElement('canvas');
        selCanvasRef.current.width = w;
        selCanvasRef.current.height = h;
        selCanvasRef.current.getContext('2d')!.clearRect(0, 0, w, h);
        polyPtsRef.current = [];
        hoverPtRef.current = null;
        setHasSelection(false);

        const oc = overlayCanvasRef.current;
        if (oc) {
          oc.width = w;
          oc.height = h;
          oc.getContext('2d')!.clearRect(0, 0, w, h);
        }
      })
      .catch(() => {});
  }, [currentImage, splitCompare]);

  const clearSelection = useCallback(() => {
    polyPtsRef.current = [];
    hoverPtRef.current = null;
    const sc = selCanvasRef.current;
    if (sc) sc.getContext('2d')!.clearRect(0, 0, sc.width, sc.height);
    setHasSelection(false);
    drawOverlay();
  }, [drawOverlay]);

  const commitPolygon = useCallback(
    (subtractOverride = false) => {
      const sc = selCanvasRef.current;
      const pts = polyPtsRef.current;
      if (!sc || pts.length < 3) {
        polyPtsRef.current = [];
        drawOverlay();
        return;
      }
      const mode = subtractOverride ? 'subtract' : selectOp;
      const ctx = sc.getContext('2d')!;
      rasterizePolygonToCanvas(ctx, pts, mode, 'rgb(217, 58, 85)');
      polyPtsRef.current = [];
      hoverPtRef.current = null;
      checkSelectionNonEmpty();
      drawOverlay();
    },
    [checkSelectionNonEmpty, drawOverlay, selectOp],
  );

  const pushHistoryAndApply = useCallback(
    (nextDataUrl: string, title: string, subtitle?: string) => {
      if (currentImage) setHistory((prev) => [...prev.slice(-19), currentImage]);
      setFuture([]);
      onImageUpdated(nextDataUrl);
      clearSelection();
      onNotify('ok', title, subtitle);
    },
    [clearSelection, currentImage, onImageUpdated, onNotify],
  );

  const handleUndo = useCallback(() => {
    if (history.length === 0 || !currentImage) return;
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    setFuture((f) => [currentImage, ...f.slice(0, 19)]);
    onImageUpdated(prev);
    onNotify('info', 'Đã hoàn tác (Ctrl+Z)');
  }, [currentImage, history, onImageUpdated, onNotify]);

  const handleRedo = useCallback(() => {
    if (future.length === 0 || !currentImage) return;
    const next = future[0];
    setFuture((f) => f.slice(1));
    setHistory((h) => [...h.slice(-19), currentImage]);
    onImageUpdated(next);
    onNotify('info', 'Đã làm lại (Ctrl+Shift+Z)');
  }, [currentImage, future, onImageUpdated, onNotify]);

  const handleDeleteSelection = useCallback(async () => {
    if (!currentImage || !selCanvasRef.current || !imgSize) return;
    const el = await loadImageElement(currentImage);
    const c = document.createElement('canvas');
    c.width = imgSize.w;
    c.height = imgSize.h;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(el, 0, 0);
    ctx.globalCompositeOperation = 'destination-out';
    ctx.drawImage(selCanvasRef.current, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    pushHistoryAndApply(c.toDataURL('image/png'), 'Đã xóa vùng chọn', 'Đục trong suốt PNG');
  }, [currentImage, imgSize, pushHistoryAndApply]);

  const handleKeepSelectionOnly = useCallback(async () => {
    if (!currentImage || !selCanvasRef.current || !imgSize) return;
    const el = await loadImageElement(currentImage);
    const c = document.createElement('canvas');
    c.width = imgSize.w;
    c.height = imgSize.h;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(el, 0, 0);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(selCanvasRef.current, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    pushHistoryAndApply(c.toDataURL('image/png'), 'Đã giữ lại vùng chọn', 'Phần ngoài đã xóa trong suốt');
  }, [currentImage, imgSize, pushHistoryAndApply]);

  const handleApplyMaskInpaint = useCallback(async () => {
    if (!currentImage || !selCanvasRef.current) return;
    setBusyMsg('Đang xóa logo / vật thể trong vùng chọn...');
    try {
      const maskDataUrl = selCanvasRef.current.toDataURL('image/png');
      const res = await api.removeWatermark({
        image_base64: stripDataUrl(currentImage),
        mode: 'mask_inpaint',
        mask_base64: stripDataUrl(maskDataUrl),
        iterations: 22,
      });
      pushHistoryAndApply(toDataUrl(res.image_base64), 'Đã xóa logo vùng chọn', 'Inpaint hoàn tất');
    } catch (e) {
      onNotify('err', 'Lỗi xóa vùng chọn', e instanceof Error ? e.message : String(e));
    } finally {
      setBusyMsg(null);
    }
  }, [currentImage, onNotify, pushHistoryAndApply]);

  // Keyboard shortcuts (Photopea-style)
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
      if (key === 'l') {
        setSplitCompare(false);
        setLassoMode((prev) => {
          const isAlreadyLasso = LASSO_CYCLE.includes(tool as LassoMode);
          const next = isAlreadyLasso ? LASSO_CYCLE[(LASSO_CYCLE.indexOf(prev) + 1) % LASSO_CYCLE.length] : prev;
          setTool(next);
          const label =
            next === 'lasso_free'
              ? 'Chọn vùng tự do'
              : next === 'lasso_poly'
                ? 'Chọn vùng theo nét'
                : 'Chọn vùng nhanh (Nam châm)';
          onNotify('info', label, 'Nhấn L lần nữa để xoay vòng kiểu chọn');
          return next;
        });
      } else if (key === 'w') {
        setSplitCompare(false);
        setTool('wand');
      } else if (key === 'b') {
        setSplitCompare(false);
        setTool('brush');
      } else if (key === 'i') {
        setSplitCompare(false);
        setTool('eyedropper');
      } else if (e.key === '[') {
        setBrushSize((s) => Math.max(4, s - 4));
      } else if (e.key === ']') {
        setBrushSize((s) => Math.min(100, s + 4));
      } else if (e.key === '0') {
        setZoom(1);
        setPan({ x: 0, y: 0 });
      } else if (e.key === 'Enter' && polyPtsRef.current.length >= 3) {
        e.preventDefault();
        commitPolygon(e.altKey);
      } else if (e.key === 'Backspace' && polyPtsRef.current.length > 0) {
        e.preventDefault();
        polyPtsRef.current.pop();
        drawOverlay();
      } else if (e.key === 'Escape') {
        if (polyPtsRef.current.length > 0 || hasSelection) {
          clearSelection();
        }
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && hasSelection && polyPtsRef.current.length === 0) {
        e.preventDefault();
        handleDeleteSelection();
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
  }, [
    clearSelection,
    commitPolygon,
    drawOverlay,
    handleDeleteSelection,
    handleRedo,
    handleUndo,
    hasSelection,
    onNotify,
    spaceHeld,
    tool,
  ]);

  const handleFile = async (file: File) => {
    const dataUrl = await readFileAsDataUrl(file);
    const baseName = file.name.replace(/\.[^.]+$/, '');
    setHistory([]);
    setFuture([]);
    setSplitCompare(false);
    setZoom(1);
    setPan({ x: 0, y: 0 });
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

  const handleSaveToDisk = async () => {
    if (!currentImage) return;
    setBusyMsg('Đang lưu file PNG vào Godot...');
    try {
      const filename = `${(assetName || 'asset').trim().replace(/[^a-zA-Z0-9_-]+/g, '_')}.png`;
      if (godotDirHandle || (getEngineMode() === 'browser' && isFsAccessSupported())) {
        const dir = godotDirHandle ?? (await onEnsureGodotDir());
        if (!dir) return;
        const rel = await writeFilesToGodotDir(dir, [saveSubfolder], [
          { name: filename, data: base64ToUint8Array(currentImage) },
        ]);
        onNotify('ok', `Đã ghi thẳng ${filename}`, rel);
        return;
      }
      const res = await api.saveToDisk({
        image_base64: stripDataUrl(currentImage),
        target_path: savePath,
      });
      onNotify('ok', 'Đã lưu PNG ra ổ đĩa', res.saved_path);
    } catch (e) {
      onNotify('err', 'Không lưu được vào Godot', e instanceof Error ? e.message : String(e));
    } finally {
      setBusyMsg(null);
    }
  };

  const getCanvasCoords = (e: React.MouseEvent<HTMLCanvasElement>): Point2D => {
    const oc = overlayCanvasRef.current!;
    const rect = oc.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * oc.width,
      y: ((e.clientY - rect.top) / rect.height) * oc.height,
    };
  };

  const maybeSnapPoint = (pt: Point2D): Point2D => {
    if (tool === 'lasso_magnetic' && edgeGradRef.current && imgSize) {
      return snapToStrongestEdge(edgeGradRef.current, imgSize.w, imgSize.h, pt.x, pt.y, 12);
    }
    return pt;
  };

  const paintBrushAt = (x: number, y: number, subtract: boolean) => {
    const sc = selCanvasRef.current;
    if (!sc) return;
    const ctx = sc.getContext('2d')!;
    ctx.save();
    ctx.globalCompositeOperation = subtract ? 'destination-out' : 'source-over';
    ctx.fillStyle = subtract ? '#000' : 'rgb(217, 58, 85)';
    ctx.beginPath();
    ctx.arc(x, y, brushSize, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    drawOverlay();
  };

  const handleCanvasMouseDown = async (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!currentImage || !imgSize) return;
    if (spaceHeld || e.button === 1) {
      e.preventDefault();
      panDragRef.current = { sx: e.clientX, sy: e.clientY, ox: pan.x, oy: pan.y };
      return;
    }

    const rawPt = getCanvasCoords(e);
    const pt = maybeSnapPoint(rawPt);
    const subtract = e.altKey || selectOp === 'subtract';

    if (tool === 'eyedropper') {
      const idata = workImgDataRef.current;
      if (idata) {
        const ix = Math.max(0, Math.min(imgSize.w - 1, Math.floor(rawPt.x)));
        const iy = Math.max(0, Math.min(imgSize.h - 1, Math.floor(rawPt.y)));
        const o = (iy * imgSize.w + ix) * 4;
        const hex = `#${[idata.data[o], idata.data[o + 1], idata.data[o + 2]]
          .map((v) => v.toString(16).padStart(2, '0'))
          .join('')
          .toUpperCase()}`;
        setChromaHex(hex);
        setTool('none');
        onNotify('info', 'Đã chấm màu nền', hex);
      }
      return;
    }

    if (tool === 'wand') {
      const idata = workImgDataRef.current;
      const sc = selCanvasRef.current;
      if (!idata || !sc) return;
      const mask = magicWandMask(idata, rawPt.x, rawPt.y, wandTol);
      applyMaskArrayToCanvas(
        sc.getContext('2d')!,
        mask,
        imgSize.w,
        imgSize.h,
        subtract ? 'subtract' : 'add',
        [217, 58, 85],
      );
      checkSelectionNonEmpty();
      drawOverlay();
      return;
    }

    if (tool === 'brush') {
      isDrawingRef.current = true;
      paintBrushAt(rawPt.x, rawPt.y, subtract);
      return;
    }

    if (tool === 'lasso_free') {
      isDrawingRef.current = true;
      polyPtsRef.current = [rawPt];
      drawOverlay();
      return;
    }

    if (tool === 'lasso_poly' || tool === 'lasso_magnetic') {
      // Snap-close if clicking near first vertex
      const pts = polyPtsRef.current;
      if (pts.length >= 3 && Math.hypot(pt.x - pts[0].x, pt.y - pts[0].y) < Math.max(10, imgSize.w * 0.015)) {
        commitPolygon(subtract);
        return;
      }
      polyPtsRef.current.push(pt);
      isDrawingRef.current = tool === 'lasso_magnetic';
      drawOverlay();
    }
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (panDragRef.current) {
      setPan({
        x: panDragRef.current.ox + (e.clientX - panDragRef.current.sx),
        y: panDragRef.current.oy + (e.clientY - panDragRef.current.sy),
      });
      return;
    }
    if (!imgSize) return;
    const rawPt = getCanvasCoords(e);
    const pt = maybeSnapPoint(rawPt);
    hoverPtRef.current = pt;

    if (tool === 'lasso_poly' || tool === 'lasso_magnetic') {
      if (isDrawingRef.current && tool === 'lasso_magnetic') {
        const last = polyPtsRef.current[polyPtsRef.current.length - 1];
        if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 8) {
          polyPtsRef.current.push(pt);
        }
      }
      drawOverlay();
      return;
    }
    if (!isDrawingRef.current) return;
    if (tool === 'brush') {
      paintBrushAt(rawPt.x, rawPt.y, e.altKey || selectOp === 'subtract');
    } else if (tool === 'lasso_free') {
      polyPtsRef.current.push(rawPt);
      drawOverlay();
    }
  };

  const handleCanvasMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (panDragRef.current) {
      panDragRef.current = null;
      return;
    }
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    if (tool === 'brush') {
      checkSelectionNonEmpty();
    } else if (tool === 'lasso_free') {
      commitPolygon(e.altKey);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!currentImage || splitCompare) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    setZoom((z) => Math.max(0.35, Math.min(4, Number((z * delta).toFixed(2)))));
  };

  const handleReset = () => {
    if (!originalImage) return;
    pushHistoryAndApply(originalImage, 'Đã khôi phục ảnh gốc');
  };

  const handleApplyColorLock = async () => {
    if (!currentImage || !imgSize) return;
    setBusyMsg('Đang áp dụng Grimdark Color Lock...');
    try {
      const el = await loadImageElement(currentImage);
      const src = document.createElement('canvas');
      src.width = el.naturalWidth;
      src.height = el.naturalHeight;
      src.getContext('2d')!.drawImage(el, 0, 0);
      const out = applyColorFilterToCanvas(src, colorCfg);
      setPreviewColorFilter(false);
      pushHistoryAndApply(out.toDataURL('image/png'), 'Đã đồng bộ tông màu!', `Sáng ${colorCfg.brightness} · Tương phản ${colorCfg.contrast}`);
    } catch (e) {
      onNotify('err', 'Lỗi áp dụng màu', e instanceof Error ? e.message : String(e));
    } finally {
      setBusyMsg(null);
    }
  };

  const handleSaveColorPreset = () => {
    localStorage.setItem('rift_color_preset', JSON.stringify(colorCfg));
    onNotify('ok', 'Đã lưu Preset màu dự án!', 'Dùng chung ngay cả trong chế độ Batch.');
  };

  return (
    <div className="space-y-4">
      <div className="max-w-md">
        <LucianPillTabs
          compact
          ariaLabel="Chọn chế độ chỉnh 1 ảnh hoặc xử lý hàng loạt"
          activeId={subMode}
          onChange={(id) => setSubMode(id as 'single' | 'batch')}
          items={[
            { id: 'single', label: 'Chỉnh 1 ảnh' },
            { id: 'batch', label: 'Xử lý hàng loạt (Batch)' },
          ]}
        />
      </div>

      {subMode === 'batch' ? (
        <BatchPipelinePanel
          colorConfig={colorCfg}
          godotDirHandle={godotDirHandle}
          onEnsureGodotDir={onEnsureGodotDir}
          onNotify={onNotify}
        />
      ) : (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Left Photopea Tool Strip + Preview Viewport */}
      <div className="lg:col-span-8 flex flex-col sm:flex-row gap-3">
        {/* Compact Photopea Tool Rail */}
        <div className="studio-panel p-2 flex sm:flex-col items-center gap-1.5 sm:w-[76px] shrink-0">
          <PhotopeaLassoMenu
            activeMode={lassoMode}
            isToolActive={LASSO_CYCLE.includes(tool as LassoMode)}
            onSelectMode={(m) => {
              setSplitCompare(false);
              setLassoMode(m);
              setTool(m);
              polyPtsRef.current = [];
              drawOverlay();
            }}
          />
          <button
            type="button"
            aria-label="Đũa thần chọn vùng đồng màu (W)"
            aria-pressed={tool === 'wand'}
            title="Đũa thần (W)"
            onClick={() => {
              setSplitCompare(false);
              setTool('wand');
            }}
            className={`${tool === 'wand' ? 'studio-btn-primary' : 'studio-btn-secondary'} w-full min-h-[44px] py-2 px-1 flex flex-col items-center justify-center gap-0.5 text-[10px]`}
          >
            <Wand2 className="w-4 h-4" aria-hidden={true} />
            <span>Đũa thần</span>
          </button>
          <button
            type="button"
            aria-label="Cọ chọn vùng xóa logo (B)"
            aria-pressed={tool === 'brush'}
            title="Cọ xóa logo (B)"
            onClick={() => {
              setSplitCompare(false);
              setTool('brush');
            }}
            className={`${tool === 'brush' ? 'studio-btn-primary' : 'studio-btn-secondary'} w-full min-h-[44px] py-2 px-1 flex flex-col items-center justify-center gap-0.5 text-[10px]`}
          >
            <Eraser className="w-4 h-4" aria-hidden={true} />
            <span>Cọ chọn</span>
          </button>
          <button
            type="button"
            aria-label="Chấm màu nền Chroma Key (I)"
            aria-pressed={tool === 'eyedropper'}
            title="Chấm màu (I)"
            onClick={() => {
              setSplitCompare(false);
              setTool('eyedropper');
            }}
            className={`${tool === 'eyedropper' ? 'studio-btn-primary' : 'studio-btn-secondary'} w-full min-h-[44px] py-2 px-1 flex flex-col items-center justify-center gap-0.5 text-[10px]`}
          >
            <Pipette className="w-4 h-4" aria-hidden={true} />
            <span>Chấm màu</span>
          </button>

          <div className="hidden sm:block w-full border-t my-1" style={{ borderColor: 'var(--ux-line)' }} />

          <div className="flex sm:flex-col gap-1 w-full">
            <button
              type="button"
              aria-label="Chế độ cộng thêm vùng chọn"
              aria-pressed={selectOp === 'add'}
              onClick={() => setSelectOp('add')}
              className={`${selectOp === 'add' ? 'studio-btn-primary' : 'studio-btn-secondary'} flex-1 py-1.5 text-[10px] font-bold`}
            >
              + Thêm
            </button>
            <button
              type="button"
              aria-label="Chế độ trừ vùng chọn (hoặc giữ Alt)"
              aria-pressed={selectOp === 'subtract'}
              onClick={() => setSelectOp('subtract')}
              className={`${selectOp === 'subtract' ? 'studio-btn-primary' : 'studio-btn-secondary'} flex-1 py-1.5 text-[10px] font-bold`}
            >
              − Trừ
            </button>
          </div>
        </div>

        {/* Center Preview Card */}
        <div className="studio-panel p-3.5 flex-1 min-w-0 flex flex-col gap-2.5 min-h-[540px]">
          {/* Top Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b" style={{ borderColor: 'var(--ux-line)' }}>
            <div className="flex flex-wrap items-center gap-1.5">
              <label className="studio-btn-secondary px-2.5 py-1.5 text-xs flex items-center gap-1.5 cursor-pointer">
                <Upload className="w-3.5 h-3.5" aria-hidden={true} /> Mở ảnh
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
                aria-label="Hoàn tác (Ctrl+Z)"
                title="Undo (Ctrl+Z)"
                className="studio-btn-secondary px-2 py-1.5 text-xs flex items-center gap-1"
              >
                <Undo2 className="w-3.5 h-3.5" aria-hidden={true} />
              </button>
              <button
                onClick={handleRedo}
                disabled={future.length === 0}
                aria-label="Làm lại (Ctrl+Shift+Z)"
                title="Redo (Ctrl+Shift+Z)"
                className="studio-btn-secondary px-2 py-1.5 text-xs flex items-center gap-1"
              >
                <Redo2 className="w-3.5 h-3.5" aria-hidden={true} />
              </button>
              <button
                onClick={handleReset}
                disabled={!originalImage}
                aria-label="Khôi phục ảnh gốc"
                className="studio-btn-secondary px-2.5 py-1.5 text-xs flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden={true} /> Gốc
              </button>
              <button
                onClick={() => {
                  setSplitCompare((s) => !s);
                  setTool('none');
                }}
                disabled={!originalImage || !currentImage}
                className={`${splitCompare ? 'studio-btn-primary' : 'studio-btn-secondary'} px-2.5 py-1.5 text-xs flex items-center gap-1.5`}
              >
                <SplitSquareHorizontal className="w-3.5 h-3.5" aria-hidden={true} />
                {splitCompare ? 'Đang so sánh' : 'Trước/Sau'}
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
              <span className="text-[11px] font-mono w-11 text-center">{Math.round(zoom * 100)}%</span>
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
                title="Fit (phím 0)"
                className="studio-btn-secondary p-1.5"
              >
                <Maximize2 className="w-3.5 h-3.5" aria-hidden={true} />
              </button>
              <button
                onClick={() => setShowShortcuts((s) => !s)}
                aria-label="Hiện bảng phím tắt"
                aria-expanded={showShortcuts}
                className="studio-btn-secondary p-1.5"
                title="Phím tắt"
              >
                <Keyboard className="w-3.5 h-3.5" aria-hidden={true} />
              </button>
            </div>
          </div>

          {showShortcuts && (
            <div className="studio-card-soft p-2.5 text-[11px] grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-1">
              <span><kbd className="font-mono font-bold">L</kbd> Đổi 3 kiểu Lasso</span>
              <span><kbd className="font-mono font-bold">W</kbd> Đũa thần</span>
              <span><kbd className="font-mono font-bold">B</kbd> Cọ chọn · <kbd className="font-mono font-bold">[ / ]</kbd> Cỡ</span>
              <span><kbd className="font-mono font-bold">I</kbd> Chấm màu</span>
              <span><kbd className="font-mono font-bold">Space</kbd> / Cuộn: Pan &amp; Zoom</span>
              <span><kbd className="font-mono font-bold">Alt</kbd> Trừ vùng · <kbd className="font-mono font-bold">Del</kbd> Xóa</span>
              <span><kbd className="font-mono font-bold">Enter</kbd> Khép nét</span>
              <span><kbd className="font-mono font-bold">Esc</kbd> Bỏ chọn</span>
              <span><kbd className="font-mono font-bold">Ctrl+V</kbd> Dán ảnh</span>
            </div>
          )}

          {/* Contextual tool bar for Wand / Brush */}
          {(tool === 'wand' || tool === 'brush') && (
            <div className="studio-card-soft px-3 py-1.5 flex flex-wrap items-center gap-3 text-[11px]">
              {tool === 'wand' ? (
                <>
                  <span className="font-semibold">Đũa thần — Tolerance: {wandTol}</span>
                  <input
                    type="range"
                    min={4}
                    max={120}
                    value={wandTol}
                    onChange={(e) => setWandTol(Number(e.target.value))}
                    className="flex-1 max-w-[200px] studio-range"
                  />
                </>
              ) : (
                <>
                  <span className="font-semibold">Cỡ cọ: {brushSize}px</span>
                  <input
                    type="range"
                    min={4}
                    max={100}
                    value={brushSize}
                    onChange={(e) => setBrushSize(Number(e.target.value))}
                    className="flex-1 max-w-[200px] studio-range"
                  />
                </>
              )}
              <span className="studio-muted ml-auto">
                {imgSize ? `${imgSize.w}×${imgSize.h}px` : ''}
              </span>
            </div>
          )}

          {/* Canvas Viewport */}
          <div
            onWheel={handleWheel}
            className="relative flex-1 checkerboard rounded-2xl overflow-hidden flex items-center justify-center border min-h-[380px]"
            style={{ borderColor: 'var(--ux-line)' }}
          >
            {!currentImage ? (
              <LucianFileUpload onFileSelected={handleFile} />
            ) : splitCompare && originalImage ? (
              <div className="w-full h-[58vh] min-h-[340px] p-3">
                <LucianCompareSlider
                  beforeSrc={originalImage}
                  afterSrc={currentImage}
                  beforeLabel="Ảnh gốc"
                  afterLabel="Đã xử lý"
                />
              </div>
            ) : (
              <div
                className="relative inline-block"
                style={{
                  transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                  transformOrigin: 'center center',
                }}
              >
                <img
                  src={currentImage}
                  alt="Preview"
                  className="max-w-full max-h-[58vh] block select-none rounded"
                  style={
                    previewColorFilter
                      ? {
                          filter: `brightness(${1 + colorCfg.brightness / 100}) contrast(${1 + colorCfg.contrast / 100}) saturate(${Math.max(0, 1 + colorCfg.saturation / 100)})`,
                        }
                      : undefined
                  }
                  draggable={false}
                />
                <canvas
                  ref={overlayCanvasRef}
                  onMouseDown={handleCanvasMouseDown}
                  onMouseMove={handleCanvasMouseMove}
                  onMouseUp={handleCanvasMouseUp}
                  onMouseLeave={() => {
                    panDragRef.current = null;
                    if (tool === 'brush') isDrawingRef.current = false;
                  }}
                  onDoubleClick={(e) => {
                    if (tool === 'lasso_poly' || tool === 'lasso_magnetic') {
                      commitPolygon(e.altKey);
                    }
                  }}
                  className={`absolute inset-0 w-full h-full ${
                    spaceHeld
                      ? 'cursor-grab active:cursor-grabbing'
                      : tool === 'none'
                        ? 'pointer-events-none'
                        : 'cursor-crosshair'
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

          {/* Selection Action Bar (appears when region selected) */}
          {hasSelection && !splitCompare && (
            <div
              className="rounded-xl p-2 flex flex-wrap items-center justify-between gap-2 border"
              style={{
                background: 'var(--ux-accent-soft)',
                borderColor: 'color-mix(in srgb, var(--ux-accent) 40%, transparent)',
              }}
            >
              <span className="text-xs font-bold studio-accent-text px-1">
                Đang có vùng chọn:
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  onClick={handleDeleteSelection}
                  className="studio-btn-secondary px-2.5 py-1 text-xs flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden={true} /> Xóa vùng chọn (Del)
                </button>
                <button
                  onClick={handleKeepSelectionOnly}
                  className="studio-btn-secondary px-2.5 py-1 text-xs flex items-center gap-1"
                >
                  <Crop className="w-3.5 h-3.5" aria-hidden={true} /> Giữ vùng chọn
                </button>
                <button
                  onClick={handleApplyMaskInpaint}
                  className="studio-btn-primary px-2.5 py-1 text-xs flex items-center gap-1"
                >
                  <Eraser className="w-3.5 h-3.5" aria-hidden={true} /> Xóa logo (Inpaint)
                </button>
                <button
                  onClick={clearSelection}
                  aria-label="Bỏ vùng chọn (Esc)"
                  className="studio-btn-secondary px-2 py-1 text-xs flex items-center gap-1"
                >
                  <X className="w-3.5 h-3.5" aria-hidden={true} /> Bỏ chọn
                </button>
              </div>
            </div>
          )}

          {/* Bottom Export & Transfer Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={assetName}
                onChange={(e) => onAssetNameChange(e.target.value)}
                aria-label="Tên file PNG khi tải"
                className="studio-input px-2.5 py-1.5 text-xs font-mono w-36"
                placeholder="ten_file"
              />
              <span className="text-xs studio-muted font-mono">.png</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => currentImage && downloadBase64File(currentImage, `${assetName || 'cleaned'}.png`)}
                disabled={!currentImage}
                className="studio-btn-primary px-3.5 py-2 text-xs flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" aria-hidden={true} /> Tải PNG
              </button>
              <button
                onClick={onSendToRig}
                disabled={!currentImage}
                className="studio-btn-secondary px-3 py-2 text-xs flex items-center gap-1.5"
              >
                <Scissors className="w-3.5 h-3.5" aria-hidden={true} /> Sang Tách Chi
              </button>
              <button
                onClick={onSendToSheet}
                disabled={!currentImage}
                className="studio-btn-secondary px-3 py-2 text-xs flex items-center gap-1.5"
              >
                <Grid2x2 className="w-3.5 h-3.5" aria-hidden={true} /> Sprite Sheet
              </button>
              <button
                onClick={onSendToMapRig}
                disabled={!currentImage}
                className="studio-btn-secondary px-3 py-2 text-xs flex items-center gap-1.5"
              >
                <MapIcon className="w-3.5 h-3.5" aria-hidden={true} /> Gửi sang Map Studio (Rig Prop)
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Right Sidebar Controls */}
      <div className="lg:col-span-4 space-y-3">
        {/* AI Remove BG */}
        <div className="studio-panel p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm font-bold">
            <Sparkles className="w-4 h-4 studio-accent-text" aria-hidden={true} /> Tách Nền AI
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
            Local dùng <code>rembg</code>; trên Vercel tự chạy AI trình duyệt.
          </p>
        </div>

        {/* Chroma Key */}
        <div className="studio-panel p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold">
              <Pipette className="w-4 h-4" style={{ color: '#d946ef' }} aria-hidden={true} /> Chroma Key
            </div>
            <button
              onClick={() => {
                setSplitCompare(false);
                setTool(tool === 'eyedropper' ? 'none' : 'eyedropper');
              }}
              className={`${tool === 'eyedropper' ? 'studio-btn-primary' : 'studio-btn-secondary'} px-2.5 py-1 text-[11px]`}
            >
              Chấm màu (I)
            </button>
          </div>
          <div className="flex items-center gap-2">
            {['#FF00FF', '#00FF00', '#0b0b0d', '#FFFFFF'].map((sw) => (
              <button
                key={sw}
                onClick={() => setChromaHex(sw)}
                aria-label={`Chọn màu ${sw}`}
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
        <div className="studio-panel p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-sm font-bold">
            <Eraser className="w-4 h-4" style={{ color: 'var(--ux-danger)' }} aria-hidden={true} /> Xóa Logo Nhanh
          </div>
          <button
            onClick={handleAutoGeminiStar}
            disabled={!currentImage || !!busyMsg}
            className="studio-btn-secondary w-full py-2 text-xs font-semibold flex items-center justify-center gap-1.5"
          >
            <Star className="w-3.5 h-3.5" style={{ color: 'var(--ux-warn)' }} aria-hidden={true} />
            Xóa ngôi sao Gemini (góc dưới phải)
          </button>
          <p className="text-[11px] studio-muted leading-snug">
            Muốn xóa logo ở chỗ khác? Dùng công cụ <strong>Chọn vùng (L)</strong> / <strong>Đũa thần (W)</strong> / <strong>Cọ chọn (B)</strong> rồi bấm <strong>Xóa logo (Inpaint)</strong> ngay dưới ảnh.
          </p>
        </div>

        {/* Grimdark Color Lock */}
        <div className="studio-panel p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="text-sm font-bold studio-accent-text">Grimdark Color Lock</div>
            <button
              type="button"
              onClick={handleSaveColorPreset}
              className="studio-btn-secondary px-2 py-1 text-[10.5px]"
            >
              Lưu Preset
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => {
                setColorCfg(COLOR_PRESETS.grimdark_ash);
                setPreviewColorFilter(true);
              }}
              className="studio-btn-secondary px-2 py-1 text-[10.5px]"
            >
              Grimdark Ash
            </button>
            <button
              type="button"
              onClick={() => {
                setColorCfg(COLOR_PRESETS.blood_iron);
                setPreviewColorFilter(true);
              }}
              className="studio-btn-secondary px-2 py-1 text-[10.5px]"
            >
              Blood &amp; Iron
            </button>
            <button
              type="button"
              onClick={() => {
                setColorCfg(COLOR_PRESETS.none);
                setPreviewColorFilter(false);
              }}
              className="studio-btn-secondary px-2 py-1 text-[10.5px]"
            >
              Reset
            </button>
          </div>
          <div className="space-y-1.5 text-[11px] studio-muted">
            <div className="flex justify-between"><span>Brightness</span><span className="font-mono">{colorCfg.brightness}</span></div>
            <input type="range" min={-50} max={50} value={colorCfg.brightness} onChange={(e) => { setColorCfg({ ...colorCfg, brightness: Number(e.target.value) }); setPreviewColorFilter(true); }} className="w-full studio-range" />
            <div className="flex justify-between"><span>Contrast</span><span className="font-mono">{colorCfg.contrast}</span></div>
            <input type="range" min={-50} max={50} value={colorCfg.contrast} onChange={(e) => { setColorCfg({ ...colorCfg, contrast: Number(e.target.value) }); setPreviewColorFilter(true); }} className="w-full studio-range" />
            <div className="flex justify-between"><span>Saturation</span><span className="font-mono">{colorCfg.saturation}</span></div>
            <input type="range" min={-100} max={50} value={colorCfg.saturation} onChange={(e) => { setColorCfg({ ...colorCfg, saturation: Number(e.target.value) }); setPreviewColorFilter(true); }} className="w-full studio-range" />
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span>Tint ({colorCfg.tintStrength}%)</span>
              <input type="color" value={colorCfg.tintHex} onChange={(e) => { setColorCfg({ ...colorCfg, tintHex: e.target.value }); setPreviewColorFilter(true); }} className="w-6 h-5 rounded cursor-pointer border-0 bg-transparent" />
            </div>
            <input type="range" min={0} max={45} value={colorCfg.tintStrength} onChange={(e) => { setColorCfg({ ...colorCfg, tintStrength: Number(e.target.value) }); setPreviewColorFilter(true); }} className="w-full studio-range" />
          </div>
          <button
            onClick={handleApplyColorLock}
            disabled={!currentImage || !!busyMsg}
            className="studio-btn-secondary w-full py-2 text-xs font-semibold"
          >
            Áp dụng màu vào ảnh
          </button>
        </div>

        {/* Save direct to Godot (Browser FS Access or Local FastAPI) */}
        <div className="studio-panel p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold">
              <FolderOutput className="w-3.5 h-3.5 studio-accent-text" aria-hidden={true} /> Lưu thẳng vào Godot
            </div>
            {godotDirHandle && (
              <span className="text-[10px] font-mono" style={{ color: 'var(--ux-mint)' }}>
                {godotDirHandle.name}/
              </span>
            )}
          </div>
          <select
            className="studio-input w-full px-2.5 py-1.5 text-xs"
            value={saveSubfolder}
            onChange={(e) => setSaveSubfolder(e.target.value)}
            aria-label="Thư mục con trong Godot assets"
          >
            <option value="enemies">enemies/ (Quái vật)</option>
            <option value="portraits">portraits/ (Chân dung)</option>
            <option value="items">items/ (Icon vật phẩm)</option>
            <option value="ui">ui/ (Khung 9-Patch / HUD)</option>
            <option value="battle_back">battle_back/ (Lưng đội hình)</option>
            <option value="overworld">overworld/ (Sprite map)</option>
          </select>
          <input
            type="text"
            className="studio-input w-full px-2.5 py-1.5 text-[11px] font-mono"
            value={savePath}
            onChange={(e) => setSavePath(e.target.value)}
            title="Đường dẫn dùng khi chạy server local start.bat"
          />
          <button
            onClick={handleSaveToDisk}
            disabled={!currentImage || !!busyMsg}
            className="studio-btn-primary w-full py-2 text-xs"
          >
            {godotDirHandle ? `Ghi vào ${saveSubfolder}/` : 'Lưu PNG vào Godot'}
          </button>
        </div>
      </div>
    </div>
      )}
    </div>
  );
}
