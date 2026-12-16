import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Brush,
  Check,
  Copy,
  Download,
  Eraser,
  Grid2x2,
  LayoutGrid,
  MapPin,
  Maximize2,
  Minus,
  Redo2,
  Scissors,
  Square,
  Trash2,
  Undo2,
  Upload,
  User,
  ZoomIn,
  ZoomOut,
  Sparkles,
  FileJson,
  Repeat,
} from 'lucide-react';
import { readFileAsDataUrl } from '../../api/client';
import { GodotDirHandle } from '../../utils/godotFs';
import {
  buildStep2TerrainPrompt,
  dataUrlToImage,
  detectSketchColors,
  exportMapFilesToGodotOrZip,
  LOGIC_PIN_META,
  LogicPin,
  LogicPinType,
  SketchColorPresence,
  sliceImageInto2048Tiles,
} from '../../utils/mapStudioEngine';
import type { ToastKind } from '../lucian/LucianToastStack';

interface Props {
  godotDirHandle: GodotDirHandle | null;
  incomingImage: { dataUrl: string; name: string; ts: number } | null;
  onNotify: (kind: ToastKind, title: string, subtitle?: string) => void;
}

type DrawTool = 'freehand' | 'line' | 'rect' | 'cell' | 'eraser' | 'pin';

const BRUSH_COLORS = [
  { hex: '#FF0000', label: 'Đỏ — Đường / Sàn / Cầu' },
  { hex: '#0044FF', label: 'Xanh — Rãnh dầu / Vực' },
  { hex: '#FFD000', label: 'Vàng — Móng tường' },
  { hex: '#000000', label: 'Đen — Biên chắn' },
];

export default function MapSketchSubTab({ godotDirHandle, incomingImage, onNotify }: Props) {
  const [mapName, setMapName] = useState('floor1_room1');
  const [floorSlug, setFloorSlug] = useState('floor1');
  const [baseImg, setBaseImg] = useState<HTMLImageElement | null>(null);
  const [canvasSize, setCanvasSize] = useState({ w: 2048, h: 2048 });

  const [zoom, setZoom] = useState(0.4);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [gridStep, setGridStep] = useState<0 | 64 | 128>(128);
  const [seamlessOffset, setSeamlessOffset] = useState(false);

  const [showGhost, setShowGhost] = useState(true);
  const [ghostW, setGhostW] = useState(64);
  const [ghostH, setGhostH] = useState(96);

  const [tool, setTool] = useState<DrawTool>('freehand');
  const [brushColor, setBrushColor] = useState('#FF0000');
  const [brushSize, setBrushSize] = useState(48);

  const [showPins, setShowPins] = useState(true);
  const [pinType, setPinType] = useState<LogicPinType>('Spawn');
  const [pinIdInput, setPinIdInput] = useState('player_spawn');
  const [pins, setPins] = useState<LogicPin[]>([]);

  const [undoStack, setUndoStack] = useState<string[]>([]);
  const [redoStack, setRedoStack] = useState<string[]>([]);
  const [strokeTick, setStrokeTick] = useState(0);

  const [promptOpen, setPromptOpen] = useState(false);
  const [detectedColors, setDetectedColors] = useState<SketchColorPresence>({
    red: true,
    blue: false,
    yellowOrBlack: false,
  });
  const [matRed, setMatRed] = useState('rusted steel grating walkways, cracked dark stone floor and bridges');
  const [matBlue, setMatBlue] = useState('sunken black oil trenches and stagnant industrial canals');
  const [matYellow, setMatYellow] = useState('low broken concrete wall foundations and structural border footings');
  const [generatedPrompt, setGeneratedPrompt] = useState('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cursorWorldRef = useRef<{ x: number; y: number } | null>(null);

  const drawingRef = useRef<{
    active: boolean;
    mode: DrawTool;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
  }>({ active: false, mode: 'freehand', startX: 0, startY: 0, lastX: 0, lastY: 0 });
  const panningRef = useRef<{ active: boolean; sx: number; sy: number; px: number; py: number }>({
    active: false,
    sx: 0,
    sy: 0,
    px: 0,
    py: 0,
  });
  const spaceHeldRef = useRef(false);
  const lastIncomingTsRef = useRef(0);
  const lastPaintedCellRef = useRef<string | null>(null);
  const cellEraseRef = useRef(false);

  const ensureStrokeCanvas = useCallback((w: number, h: number, preserve = false) => {
    const existing = strokeCanvasRef.current;
    if (existing && existing.width === w && existing.height === h && preserve) return existing;
    const next = document.createElement('canvas');
    next.width = w;
    next.height = h;
    if (existing && preserve) {
      next.getContext('2d')!.drawImage(existing, 0, 0, w, h);
    }
    strokeCanvasRef.current = next;
    return next;
  }, []);

  const fitZoomForSize = useCallback((w: number, h: number) => {
    const box = viewportRef.current?.getBoundingClientRect();
    const availW = Math.max(320, (box?.width || 780) - 48);
    const availH = Math.max(300, (box?.height || 540) - 48);
    const z = Math.min(availW / w, availH / h, 1);
    setZoom(Math.max(0.1, Number(z.toFixed(3))));
    setPan({ x: 0, y: 0 });
  }, []);

  const loadBaseImage = useCallback(
    async (dataUrl: string, name: string) => {
      try {
        const img = await dataUrlToImage(dataUrl);
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        setBaseImg(img);
        setCanvasSize({ w, h });
        if (name) setMapName(name.replace(/\.[^.]+$/, ''));
        ensureStrokeCanvas(w, h, false);
        setUndoStack([]);
        setRedoStack([]);
        setStrokeTick((t) => t + 1);
        fitZoomForSize(w, h);
        onNotify('ok', `Đã nạp Base Ground (${w}×${h})`, name);
      } catch (e) {
        onNotify('err', 'Không nạp được ảnh Base Ground', e instanceof Error ? e.message : String(e));
      }
    },
    [ensureStrokeCanvas, fitZoomForSize, onNotify],
  );

  useEffect(() => {
    if (!incomingImage || incomingImage.ts === lastIncomingTsRef.current) return;
    lastIncomingTsRef.current = incomingImage.ts;
    loadBaseImage(incomingImage.dataUrl, incomingImage.name);
  }, [incomingImage, loadBaseImage]);

  useEffect(() => {
    ensureStrokeCanvas(canvasSize.w, canvasSize.h, true);
  }, [canvasSize.w, canvasSize.h, ensureStrokeCanvas]);

  const redrawDisplay = useCallback(() => {
    const canvas = displayCanvasRef.current;
    if (!canvas) return;
    const { w, h } = canvasSize;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#18181b';
    ctx.fillRect(0, 0, w, h);

    // Base Ground (with optional 50% seamless offset wrap)
    if (baseImg) {
      if (seamlessOffset) {
        const hw = Math.floor(w / 2);
        const hh = Math.floor(h / 2);
        ctx.drawImage(baseImg, -hw, -hh, w, h);
        ctx.drawImage(baseImg, w - hw, -hh, w, h);
        ctx.drawImage(baseImg, -hw, h - hh, w, h);
        ctx.drawImage(baseImg, w - hw, h - hh, w, h);
        // Crosshair showing where original borders now meet
        ctx.save();
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
        ctx.lineWidth = Math.max(2, w / 512);
        ctx.setLineDash([12, 8]);
        ctx.beginPath();
        ctx.moveTo(w - hw, 0);
        ctx.lineTo(w - hw, h);
        ctx.moveTo(0, h - hh);
        ctx.lineTo(w, h - hh);
        ctx.stroke();
        ctx.restore();
      } else {
        ctx.drawImage(baseImg, 0, 0, w, h);
      }
    } else {
      ctx.fillStyle = '#242220';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.font = `bold ${Math.max(20, Math.round(w / 32))}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('Nạp ảnh Base Ground (kéo thả / Ctrl+V) hoặc vẽ phác thảo ngay', w / 2, h / 2);
    }

    // Color strokes layer
    const sc = strokeCanvasRef.current;
    if (sc && !seamlessOffset) {
      ctx.save();
      ctx.globalAlpha = 0.78;
      ctx.drawImage(sc, 0, 0, w, h);
      ctx.restore();
    }

    // Live shape preview for Line / Rect
    const dr = drawingRef.current;
    if (dr.active && !seamlessOffset && (dr.mode === 'line' || dr.mode === 'rect')) {
      ctx.save();
      ctx.strokeStyle = brushColor;
      ctx.lineWidth = brushSize;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.globalAlpha = 0.78;
      if (dr.mode === 'line') {
        ctx.beginPath();
        ctx.moveTo(dr.startX, dr.startY);
        ctx.lineTo(dr.lastX, dr.lastY);
        ctx.stroke();
      } else {
        ctx.fillStyle = brushColor;
        const rx = Math.min(dr.startX, dr.lastX);
        const ry = Math.min(dr.startY, dr.lastY);
        ctx.fillRect(rx, ry, Math.abs(dr.lastX - dr.startX), Math.abs(dr.lastY - dr.startY));
      }
      ctx.restore();
    }

    // Measurement Grid (overlay only — never exported)
    if (gridStep > 0) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
      ctx.lineWidth = Math.max(1, 1 / Math.max(0.25, zoom));
      ctx.beginPath();
      for (let x = 0; x <= w; x += gridStep) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
      }
      for (let y = 0; y <= h; y += gridStep) {
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Logic Pins (overlay only — never exported in sketch_for_ai.png)
    if (showPins) {
      const r = Math.max(10, 12 / Math.max(0.3, zoom));
      for (const pin of pins) {
        const meta = LOGIC_PIN_META[pin.type];
        ctx.save();
        ctx.fillStyle = meta.color;
        ctx.strokeStyle = '#0b0b0d';
        ctx.lineWidth = Math.max(2, r * 0.2);
        ctx.beginPath();
        ctx.arc(pin.x, pin.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.font = `bold ${Math.round(r * 1.05)}px monospace`;
        const text = `${pin.type}: ${pin.id}`;
        const tw = ctx.measureText(text).width;
        ctx.fillStyle = 'rgba(11,11,13,0.85)';
        ctx.fillRect(pin.x + r + 4, pin.y - r * 0.75, tw + 10, r * 1.5);
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, pin.x + r + 9, pin.y);
        ctx.restore();
      }
    }

    // Hovered grid cell highlight for 'cell' tool (overlay only — never exported)
    const cur = cursorWorldRef.current;
    if (tool === 'cell' && !seamlessOffset && cur) {
      const step = gridStep > 0 ? gridStep : 128;
      const cx = Math.floor(cur.x / step) * step;
      const cy = Math.floor(cur.y / step) * step;
      if (cx >= 0 && cy >= 0 && cx < w && cy < h) {
        ctx.save();
        ctx.globalAlpha = 0.28;
        ctx.fillStyle = brushColor;
        ctx.fillRect(cx, cy, step, step);
        ctx.globalAlpha = 0.95;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(2, 2 / Math.max(0.35, zoom));
        ctx.setLineDash([8, 5]);
        ctx.strokeRect(cx, cy, step, step);
        ctx.restore();
      }
    }

    // Player Ghost Silhouette following cursor (overlay only — never exported)
    if (showGhost && cur && !seamlessOffset) {
      const gx = cur.x - ghostW / 2;
      const gy = cur.y - ghostH;
      ctx.save();
      ctx.globalAlpha = 0.65;
      ctx.fillStyle = '#a78bfa';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(1.5, 2 / Math.max(0.35, zoom));
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(gx, gy, ghostW, ghostH);
      ctx.setLineDash([]);
      // Simple human silhouette
      const headR = ghostW * 0.22;
      ctx.beginPath();
      ctx.arc(cur.x, gy + headR * 1.25, headR, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.roundRect(cur.x - ghostW * 0.28, gy + headR * 2.4, ghostW * 0.56, ghostH * 0.42, 6);
      ctx.fill();
      ctx.fillRect(cur.x - ghostW * 0.22, gy + headR * 2.4 + ghostH * 0.4, ghostW * 0.16, ghostH * 0.28);
      ctx.fillRect(cur.x + ghostW * 0.06, gy + headR * 2.4 + ghostH * 0.4, ghostW * 0.16, ghostH * 0.28);
      ctx.font = `bold ${Math.max(12, Math.round(ghostW * 0.22))}px monospace`;
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center';
      ctx.fillText(`${ghostW}×${ghostH}px`, cur.x, gy - 6);
      ctx.restore();
    }
  }, [baseImg, brushColor, brushSize, canvasSize, ghostH, ghostW, gridStep, pins, seamlessOffset, showGhost, showPins, tool, zoom]);

  useEffect(() => {
    redrawDisplay();
  }, [redrawDisplay, strokeTick]);

  const pushStrokeUndo = useCallback(() => {
    const sc = strokeCanvasRef.current;
    if (!sc) return;
    // Save snapshot scaled cleanly for memory safety on 4K maps
    const snap = sc.toDataURL('image/png');
    setUndoStack((prev) => [...prev.slice(-14), snap]);
    setRedoStack([]);
  }, []);

  const restoreStrokeSnapshot = useCallback(async (dataUrl: string) => {
    const img = await dataUrlToImage(dataUrl);
    const sc = ensureStrokeCanvas(canvasSize.w, canvasSize.h, false);
    const sctx = sc.getContext('2d')!;
    sctx.clearRect(0, 0, sc.width, sc.height);
    sctx.drawImage(img, 0, 0, sc.width, sc.height);
    setStrokeTick((t) => t + 1);
  }, [canvasSize.h, canvasSize.w, ensureStrokeCanvas]);

  const handleUndo = useCallback(async () => {
    if (undoStack.length === 0 || !strokeCanvasRef.current) return;
    const currentSnap = strokeCanvasRef.current.toDataURL('image/png');
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((r) => [...r, currentSnap]);
    await restoreStrokeSnapshot(prev);
  }, [restoreStrokeSnapshot, undoStack]);

  const handleRedo = useCallback(async () => {
    if (redoStack.length === 0 || !strokeCanvasRef.current) return;
    const currentSnap = strokeCanvasRef.current.toDataURL('image/png');
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((s) => [...s, currentSnap]);
    await restoreStrokeSnapshot(next);
  }, [redoStack, restoreStrokeSnapshot]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'Space') spaceHeldRef.current = true;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') spaceHeldRef.current = false;
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [handleRedo, handleUndo]);

  const getWorldPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = displayCanvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const paintGridCell = (pt: { x: number; y: number }, erase: boolean) => {
    const step = gridStep > 0 ? gridStep : 128;
    const cx = Math.floor(pt.x / step) * step;
    const cy = Math.floor(pt.y / step) * step;
    if (cx < 0 || cy < 0 || cx >= canvasSize.w || cy >= canvasSize.h) return;
    const key = `${cx},${cy}`;
    if (lastPaintedCellRef.current === key) return;
    lastPaintedCellRef.current = key;
    const sc = ensureStrokeCanvas(canvasSize.w, canvasSize.h, true);
    const sctx = sc.getContext('2d')!;
    sctx.clearRect(cx, cy, step, step);
    if (!erase) {
      sctx.fillStyle = brushColor;
      sctx.fillRect(cx, cy, step, step);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button === 1 || spaceHeldRef.current) {
      e.preventDefault();
      panningRef.current = { active: true, sx: e.clientX, sy: e.clientY, px: pan.x, py: pan.y };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    if (seamlessOffset) return;

    const pt = getWorldPos(e);
    cursorWorldRef.current = pt;

    if (tool === 'cell' && (e.button === 0 || e.button === 2)) {
      const erase = e.button === 2 || e.altKey;
      cellEraseRef.current = erase;
      lastPaintedCellRef.current = null;
      pushStrokeUndo();
      drawingRef.current = {
        active: true,
        mode: 'cell',
        startX: pt.x,
        startY: pt.y,
        lastX: pt.x,
        lastY: pt.y,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      paintGridCell(pt, erase);
      redrawDisplay();
      return;
    }

    if (e.button !== 0) return;

    if (tool === 'pin') {
      const id = pinIdInput.trim() || `${LOGIC_PIN_META[pinType].defaultPrefix}_${pins.length + 1}`;
      setPins((prev) => [...prev, { id, type: pinType, x: Math.round(pt.x), y: Math.round(pt.y) }]);
      onNotify('ok', `Đã đặt ghim ${pinType}`, `${id} (${Math.round(pt.x)}, ${Math.round(pt.y)})`);
      return;
    }

    pushStrokeUndo();
    drawingRef.current = {
      active: true,
      mode: tool,
      startX: pt.x,
      startY: pt.y,
      lastX: pt.x,
      lastY: pt.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);

    if (tool === 'freehand' || tool === 'eraser') {
      const sc = ensureStrokeCanvas(canvasSize.w, canvasSize.h, true);
      const sctx = sc.getContext('2d')!;
      sctx.save();
      sctx.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
      sctx.fillStyle = brushColor;
      sctx.beginPath();
      sctx.arc(pt.x, pt.y, brushSize / 2, 0, Math.PI * 2);
      sctx.fill();
      sctx.restore();
      redrawDisplay();
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (panningRef.current.active) {
      setPan({
        x: panningRef.current.px + (e.clientX - panningRef.current.sx),
        y: panningRef.current.py + (e.clientY - panningRef.current.sy),
      });
      return;
    }
    const pt = getWorldPos(e);
    cursorWorldRef.current = pt;
    const dr = drawingRef.current;
    if (dr.active && !seamlessOffset) {
      if (dr.mode === 'cell') {
        paintGridCell(pt, cellEraseRef.current);
      } else if (dr.mode === 'freehand' || dr.mode === 'eraser') {
        const sc = ensureStrokeCanvas(canvasSize.w, canvasSize.h, true);
        const sctx = sc.getContext('2d')!;
        sctx.save();
        sctx.globalCompositeOperation = dr.mode === 'eraser' ? 'destination-out' : 'source-over';
        sctx.strokeStyle = brushColor;
        sctx.lineWidth = brushSize;
        sctx.lineCap = 'round';
        sctx.lineJoin = 'round';
        sctx.beginPath();
        sctx.moveTo(dr.lastX, dr.lastY);
        sctx.lineTo(pt.x, pt.y);
        sctx.stroke();
        sctx.restore();
      }
      dr.lastX = pt.x;
      dr.lastY = pt.y;
    }
    redrawDisplay();
  };

  const handlePointerUp = () => {
    if (panningRef.current.active) {
      panningRef.current.active = false;
      return;
    }
    const dr = drawingRef.current;
    if (!dr.active) return;
    dr.active = false;
    lastPaintedCellRef.current = null;

    if (dr.mode === 'line' || dr.mode === 'rect') {
      const sc = ensureStrokeCanvas(canvasSize.w, canvasSize.h, true);
      const sctx = sc.getContext('2d')!;
      sctx.save();
      sctx.strokeStyle = brushColor;
      sctx.fillStyle = brushColor;
      sctx.lineWidth = brushSize;
      sctx.lineCap = 'round';
      if (dr.mode === 'line') {
        sctx.beginPath();
        sctx.moveTo(dr.startX, dr.startY);
        sctx.lineTo(dr.lastX, dr.lastY);
        sctx.stroke();
      } else {
        const rx = Math.min(dr.startX, dr.lastX);
        const ry = Math.min(dr.startY, dr.lastY);
        sctx.fillRect(rx, ry, Math.abs(dr.lastX - dr.startX), Math.abs(dr.lastY - dr.startY));
      }
      sctx.restore();
    }
    setStrokeTick((t) => t + 1);
  };

  const handleExportSketchPng = () => {
    const { w, h } = canvasSize;
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const ctx = out.getContext('2d')!;
    if (baseImg) {
      ctx.drawImage(baseImg, 0, 0, w, h);
    } else {
      ctx.fillStyle = '#242220';
      ctx.fillRect(0, 0, w, h);
    }
    if (strokeCanvasRef.current) {
      ctx.drawImage(strokeCanvasRef.current, 0, 0, w, h);
    }
    // Strictly NO grid, NO Player Ghost, NO Logic Pins
    const url = out.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `${mapName || 'sketch'}_sketch_for_ai.png`;
    a.click();
    onNotify('ok', 'Đã tải sketch_for_ai.png', 'Chỉ gồm Base Ground + nét màu (đã ẩn lưới & ghim).');
  };

  const handleOpenStep2Prompt = () => {
    const sc = strokeCanvasRef.current;
    const detected = sc ? detectSketchColors(sc) : { red: false, blue: false, yellowOrBlack: false };
    setDetectedColors(detected);
    setGeneratedPrompt(
      buildStep2TerrainPrompt(detected, { red: matRed, blue: matBlue, yellowBlack: matYellow }),
    );
    setPromptOpen(true);
  };

  const handleRebuildPrompt = () => {
    setGeneratedPrompt(
      buildStep2TerrainPrompt(detectedColors, {
        red: matRed,
        blue: matBlue,
        yellowBlack: matYellow,
      }),
    );
  };

  const handleExportMarkers = async () => {
    const json = JSON.stringify(
      {
        map_name: mapName || 'room1',
        floor: floorSlug || 'floor1',
        width: canvasSize.w,
        height: canvasSize.h,
        markers: pins.map((p) => ({ id: p.id, type: p.type, x: p.x, y: p.y })),
      },
      null,
      2,
    );
    if (godotDirHandle) {
      try {
        const res = await exportMapFilesToGodotOrZip(
          [{ relativePath: `assets/maps/${floorSlug || 'floor1'}/${mapName || 'room1'}_markers.json`, data: json }],
          godotDirHandle,
          'room_markers.zip',
        );
        onNotify('ok', `Đã ghi room_markers.json → ${res.target}`, res.note);
        return;
      } catch (e) {
        onNotify('err', 'Lỗi ghi file Godot', e instanceof Error ? e.message : String(e));
      }
    }
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'room_markers.json';
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1200);
    onNotify('ok', 'Đã tải room_markers.json', `${pins.length} ghim logic`);
  };

  const handleSlice2048 = async () => {
    if (!baseImg) {
      onNotify('err', 'Chưa có ảnh bản đồ', 'Hãy nạp Base Ground hoặc ảnh địa hình tĩnh trước.');
      return;
    }
    setBusy(true);
    try {
      const entries = await sliceImageInto2048Tiles(baseImg, 2048);
      const res = await exportMapFilesToGodotOrZip(
        entries,
        godotDirHandle,
        `${mapName || 'map'}_tiles_2048.zip`,
      );
      onNotify('ok', `Đã cắt mảnh 2048×2048 → ${res.target}`, `${entries.length - 1} mảnh PNG + manifest`);
    } catch (e) {
      onNotify('err', 'Không cắt mảnh được', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Left Canvas Workspace */}
      <div className="lg:col-span-8 studio-panel p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <label className="studio-btn-secondary px-3 py-1.5 text-xs flex items-center gap-1.5 cursor-pointer">
              <Upload className="w-3.5 h-3.5" aria-hidden={true} /> Nạp Base Ground
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const url = await readFileAsDataUrl(f);
                  loadBaseImage(url, f.name);
                  e.target.value = '';
                }}
              />
            </label>
            <span className="studio-badge px-2.5 py-1 text-[11px] font-mono">
              {canvasSize.w}×{canvasSize.h}px
            </span>
            <button
              type="button"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              className="studio-btn-secondary p-1.5"
              title="Hoàn tác (Ctrl+Z)"
            >
              <Undo2 className="w-3.5 h-3.5" aria-hidden={true} />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              className="studio-btn-secondary p-1.5"
              title="Làm lại (Ctrl+Shift+Z)"
            >
              <Redo2 className="w-3.5 h-3.5" aria-hidden={true} />
            </button>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.1, Number((z - 0.1).toFixed(2))))}
              className="studio-btn-secondary p-1.5"
              aria-label="Thu nhỏ"
            >
              <ZoomOut className="w-3.5 h-3.5" aria-hidden={true} />
            </button>
            <span className="text-[11px] font-mono w-12 text-center">{Math.round(zoom * 100)}%</span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(3, Number((z + 0.1).toFixed(2))))}
              className="studio-btn-secondary p-1.5"
              aria-label="Phóng to"
            >
              <ZoomIn className="w-3.5 h-3.5" aria-hidden={true} />
            </button>
            <button
              type="button"
              onClick={() => fitZoomForSize(canvasSize.w, canvasSize.h)}
              className="studio-btn-secondary p-1.5"
              title="Vừa khung"
            >
              <Maximize2 className="w-3.5 h-3.5" aria-hidden={true} />
            </button>
          </div>
        </div>

        {/* Drawing Tool Bar */}
        <div className="studio-card-soft px-3 py-2 flex flex-wrap items-center gap-2 text-xs">
          {(
            [
              { id: 'freehand', label: 'Tự do', icon: <Brush className="w-3.5 h-3.5" /> },
              { id: 'line', label: 'Đường', icon: <Minus className="w-3.5 h-3.5" /> },
              { id: 'rect', label: 'Chữ nhật', icon: <Square className="w-3.5 h-3.5" /> },
              { id: 'cell', label: 'Tô ô', icon: <LayoutGrid className="w-3.5 h-3.5" /> },
              { id: 'eraser', label: 'Tẩy', icon: <Eraser className="w-3.5 h-3.5" /> },
              { id: 'pin', label: 'Ghim Logic', icon: <MapPin className="w-3.5 h-3.5" /> },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTool(t.id);
                if (t.id === 'cell' && gridStep === 0) setGridStep(128);
              }}
              className={`${tool === t.id ? 'studio-btn-primary' : 'studio-btn-secondary'} px-2.5 py-1.5 text-[11px] flex items-center gap-1`}
            >
              {t.icon} {t.label}
            </button>
          ))}
          <div className="flex items-center gap-1.5 ml-auto">
            {BRUSH_COLORS.map((c) => (
              <button
                key={c.hex}
                type="button"
                title={c.label}
                onClick={() => {
                  setBrushColor(c.hex);
                  if (tool === 'eraser' || tool === 'pin') setTool('freehand');
                }}
                className="w-6 h-6 rounded-md border-2 transition cursor-pointer"
                style={{
                  background: c.hex,
                  borderColor: brushColor === c.hex ? 'var(--ux-accent)' : 'rgba(255,255,255,0.2)',
                  transform: brushColor === c.hex ? 'scale(1.12)' : 'scale(1)',
                }}
              />
            ))}
          </div>
        </div>

        {/* Viewport */}
        <div
          ref={viewportRef}
          className="relative rounded-2xl overflow-hidden border flex items-center justify-center min-h-[460px] select-none"
          style={{
            background: '#111113',
            borderColor: 'var(--ux-border)',
          }}
          onWheel={(e) => {
            if (!e.ctrlKey && e.deltaY !== 0) {
              e.preventDefault();
              const delta = e.deltaY < 0 ? 1.12 : 0.89;
              setZoom((z) => Math.min(3, Math.max(0.1, Number((z * delta).toFixed(3)))));
            }
          }}
        >
          <canvas
            ref={displayCanvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onContextMenu={(e) => {
              if (tool === 'cell') e.preventDefault();
            }}
            onPointerLeave={() => {
              cursorWorldRef.current = null;
              redrawDisplay();
            }}
            style={{
              width: `${canvasSize.w * zoom}px`,
              height: `${canvasSize.h * zoom}px`,
              transform: `translate(${pan.x}px, ${pan.y}px)`,
              cursor: tool === 'pin' ? 'crosshair' : seamlessOffset ? 'grab' : 'crosshair',
              touchAction: 'none',
            }}
            className="shadow-2xl max-w-none"
          />
          {seamlessOffset && (
            <div className="absolute top-3 left-3 studio-badge px-2.5 py-1 text-[11px] font-semibold" style={{ color: '#facc15' }}>
              Đang kiểm tra Seamless Offset 50% (nét vẽ tạm ẩn)
            </div>
          )}
        </div>

        {/* Quick Export Bar */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={handleExportSketchPng}
            className="studio-btn-primary px-3.5 py-2 text-xs flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" aria-hidden={true} /> Tải ảnh Phác Thảo cho AI (sketch_for_ai.png)
          </button>
          <button
            type="button"
            onClick={handleOpenStep2Prompt}
            className="studio-btn-secondary px-3 py-2 text-xs flex items-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5" aria-hidden={true} /> Tạo Prompt Bước 2
          </button>
          <button
            type="button"
            onClick={handleExportMarkers}
            className="studio-btn-secondary px-3 py-2 text-xs flex items-center gap-1.5"
          >
            <FileJson className="w-3.5 h-3.5" aria-hidden={true} /> Xuất room_markers.json
          </button>
        </div>

        {/* Dynamic Step 2 Prompt Card */}
        {promptOpen && (
          <div className="studio-card-soft p-4 space-y-3 border" style={{ borderColor: 'var(--ux-accent)' }}>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold studio-accent-text">Prompt Bước 2 (Tự phát hiện màu đã vẽ)</h3>
              <button
                type="button"
                onClick={() => setPromptOpen(false)}
                className="text-[11px] studio-muted hover:text-white cursor-pointer"
              >
                Đóng
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px]">
              <div className="space-y-1">
                <label className="font-semibold flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-full bg-red-600 inline-block" /> Đỏ {detectedColors.red ? '(có vẽ)' : '(trống)'}
                </label>
                <input className="studio-input w-full px-2 py-1 text-[11px]" value={matRed} onChange={(e) => setMatRed(e.target.value)} />
              </div>
              <div className="space-y-1">
                <label className="font-semibold flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-full bg-blue-600 inline-block" /> Xanh {detectedColors.blue ? '(có vẽ)' : '(trống)'}
                </label>
                <input className="studio-input w-full px-2 py-1 text-[11px]" value={matBlue} onChange={(e) => setMatBlue(e.target.value)} />
              </div>
              <div className="space-y-1">
                <label className="font-semibold flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-full bg-yellow-400 inline-block" /> Vàng/Đen {detectedColors.yellowOrBlack ? '(có vẽ)' : '(trống)'}
                </label>
                <input className="studio-input w-full px-2 py-1 text-[11px]" value={matYellow} onChange={(e) => setMatYellow(e.target.value)} />
              </div>
            </div>
            <textarea
              readOnly
              rows={7}
              value={generatedPrompt}
              className="studio-input w-full p-2.5 text-[11px] font-mono leading-relaxed"
            />
            <div className="flex items-center gap-2">
              <button type="button" onClick={handleRebuildPrompt} className="studio-btn-secondary px-3 py-1.5 text-xs">
                Cập nhật Prompt
              </button>
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(generatedPrompt);
                  setCopied(true);
                  onNotify('ok', 'Đã copy Prompt Bước 2!');
                  window.setTimeout(() => setCopied(false), 1500);
                }}
                className="studio-btn-primary px-3 py-1.5 text-xs flex items-center gap-1"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Đã copy' : 'Copy Prompt'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Right Sidebar Controls */}
      <div className="lg:col-span-4 space-y-3">
        <div className="studio-panel p-4 space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider studio-muted">Cấu hình phòng &amp; Cọ</h3>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="studio-label block mb-1">Tầng (Folder)</label>
              <input className="studio-input w-full px-2.5 py-1.5 text-xs font-mono" value={floorSlug} onChange={(e) => setFloorSlug(e.target.value)} />
            </div>
            <div>
              <label className="studio-label block mb-1">Tên phòng</label>
              <input className="studio-input w-full px-2.5 py-1.5 text-xs font-mono" value={mapName} onChange={(e) => setMapName(e.target.value)} />
            </div>
          </div>
          <div className="space-y-1 text-[11px] studio-muted">
            <div className="flex justify-between">
              <span>Cỡ cọ</span>
              <span className="font-mono">{brushSize}px</span>
            </div>
            <input type="range" min={8} max={240} value={brushSize} onChange={(e) => setBrushSize(Number(e.target.value))} className="w-full studio-range" />
          </div>
          <button
            type="button"
            onClick={() => {
              const sc = strokeCanvasRef.current;
              if (!sc) return;
              pushStrokeUndo();
              sc.getContext('2d')!.clearRect(0, 0, sc.width, sc.height);
              setStrokeTick((t) => t + 1);
            }}
            className="studio-btn-secondary w-full py-1.5 text-xs flex items-center justify-center gap-1"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden={true} /> Xóa toàn bộ nét vẽ màu
          </button>
        </div>

        {/* Grid & Player Ghost */}
        <div className="studio-panel p-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-bold">
            <Grid2x2 className="w-3.5 h-3.5 studio-accent-text" /> Lưới đo &amp; Bóng Nhân Vật
          </div>
          <div className="flex gap-1.5">
            {([0, 64, 128] as const).map((step) => (
              <button
                key={step}
                type="button"
                onClick={() => setGridStep(step)}
                className={`${gridStep === step ? 'studio-btn-primary' : 'studio-btn-secondary'} flex-1 py-1.5 text-[11px]`}
              >
                {step === 0 ? 'Tắt' : `${step}px`}
              </button>
            ))}
          </div>
          <label className="flex items-center justify-between text-xs cursor-pointer">
            <span className="flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 studio-accent-text" /> Bóng Nhân Vật (Player Ghost)
            </span>
            <input type="checkbox" checked={showGhost} onChange={(e) => setShowGhost(e.target.checked)} />
          </label>
          {showGhost && (
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div>
                <span className="studio-muted block">Rộng (px)</span>
                <input type="number" min={16} max={512} className="studio-input w-full px-2 py-1 text-xs font-mono" value={ghostW} onChange={(e) => setGhostW(Math.max(16, Number(e.target.value) || 64))} />
              </div>
              <div>
                <span className="studio-muted block">Cao (px)</span>
                <input type="number" min={16} max={512} className="studio-input w-full px-2 py-1 text-xs font-mono" value={ghostH} onChange={(e) => setGhostH(Math.max(16, Number(e.target.value) || 96))} />
              </div>
            </div>
          )}
        </div>

        {/* Logic Pins */}
        <div className="studio-panel p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-bold">
              <MapPin className="w-3.5 h-3.5 studio-accent-text" /> Lớp Ghim Logic ({pins.length})
            </span>
            <label className="flex items-center gap-1 text-[11px] studio-muted cursor-pointer">
              <input type="checkbox" checked={showPins} onChange={(e) => setShowPins(e.target.checked)} /> Hiện
            </label>
          </div>
          <select
            className="studio-input w-full px-2.5 py-1.5 text-xs"
            value={pinType}
            onChange={(e) => {
              const t = e.target.value as LogicPinType;
              setPinType(t);
              setPinIdInput(LOGIC_PIN_META[t].defaultPrefix);
              setTool('pin');
            }}
          >
            {(Object.keys(LOGIC_PIN_META) as LogicPinType[]).map((k) => (
              <option key={k} value={k}>
                {LOGIC_PIN_META[k].label}
              </option>
            ))}
          </select>
          <div className="flex gap-1.5">
            <input
              className="studio-input flex-1 px-2.5 py-1.5 text-xs font-mono"
              placeholder="VD: from_floor0, to_room2"
              value={pinIdInput}
              onChange={(e) => setPinIdInput(e.target.value)}
            />
            <button type="button" onClick={() => setTool('pin')} className="studio-btn-secondary px-2.5 py-1.5 text-[11px]">
              Chọn đặt
            </button>
          </div>
          <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
            {pins.length === 0 ? (
              <p className="text-[11px] studio-muted">Chọn công cụ "Ghim Logic" rồi click lên bản đồ để đánh dấu.</p>
            ) : (
              pins.map((pin, idx) => (
                <div key={`${pin.id}-${idx}`} className="studio-card-soft px-2.5 py-1.5 flex items-center gap-2 text-[11px]">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ background: LOGIC_PIN_META[pin.type].color }}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-mono font-semibold truncate">{pin.id}</div>
                    <div className="text-[10px] studio-muted font-mono">
                      {pin.type} · ({pin.x}, {pin.y})
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPins((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-red-400 hover:text-red-300 cursor-pointer p-1"
                    title="Xóa ghim"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Large Map Utilities */}
        <div className="studio-panel p-4 space-y-2">
          <h3 className="text-xs font-bold">Tiện ích Map Lớn</h3>
          <button
            type="button"
            onClick={() => setSeamlessOffset((s) => !s)}
            disabled={!baseImg}
            className={`${seamlessOffset ? 'studio-btn-primary' : 'studio-btn-secondary'} w-full py-2 text-xs flex items-center justify-center gap-1.5`}
          >
            <Repeat className="w-3.5 h-3.5" /> {seamlessOffset ? 'Tắt Offset 50%' : 'Kiểm tra Seamless (Offset 50%)'}
          </button>
          <button
            type="button"
            onClick={handleSlice2048}
            disabled={!baseImg || busy}
            className="studio-btn-secondary w-full py-2 text-xs flex items-center justify-center gap-1.5"
          >
            <Scissors className="w-3.5 h-3.5" /> {busy ? 'Đang cắt mảnh...' : 'Cắt mảnh 2048×2048'}
          </button>
        </div>
      </div>
    </div>
  );
}
