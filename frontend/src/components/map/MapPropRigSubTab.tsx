import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Crosshair,
  Download,
  Flashlight,
  Layers,
  Shield,
  Sun,
  Trash2,
  Upload,
  Circle,
} from 'lucide-react';
import { readFileAsDataUrl } from '../../api/client';
import { base64ToUint8Array, GodotDirHandle } from '../../utils/godotFs';
import {
  buildGodotPropTscn,
  createDefaultRigProp,
  dataUrlToImage,
  exportMapFilesToGodotOrZip,
  generateContactShadowBase64,
  generateSobelNormalMap,
  imageToCanvas,
  MapExportEntry,
  Point2,
  renderFlashlightPreview,
  RigPropItem,
  sanitizeSlug,
} from '../../utils/mapStudioEngine';
import type { ToastKind } from '../lucian/LucianToastStack';

interface Props {
  propQueue: RigPropItem[];
  selectedPropId: string | null;
  godotDirHandle: GodotDirHandle | null;
  onSelectProp: (id: string) => void;
  onUpdateProp: (id: string, patch: Partial<RigPropItem>) => void;
  onAddProps: (items: RigPropItem[]) => void;
  onRemoveProp: (id: string) => void;
  onNotify: (kind: ToastKind, title: string, subtitle?: string) => void;
}

type RigMode = 'origin' | 'shadow' | 'collision' | 'occluder';

export default function MapPropRigSubTab({
  propQueue,
  selectedPropId,
  godotDirHandle,
  onSelectProp,
  onUpdateProp,
  onAddProps,
  onRemoveProp,
  onNotify,
}: Props) {
  const [floorSlug, setFloorSlug] = useState('floor1');
  const [mode, setMode] = useState<RigMode>('origin');
  const [flashlightMode, setFlashlightMode] = useState(false);
  const [showTscnPreview, setShowTscnPreview] = useState(false);
  const [copiedTscn, setCopiedTscn] = useState(false);
  const [busy, setBusy] = useState(false);

  const selected = useMemo(
    () => propQueue.find((p) => p.id === selectedPropId) || propQueue[0] || null,
    [propQueue, selectedPropId],
  );

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const normalPreviewRef = useRef<HTMLCanvasElement | null>(null);
  const diffuseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const normalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lightPosRef = useRef<Point2>({ x: 180, y: 120 });
  const dragStateRef = useRef<{
    type: 'none' | 'origin' | 'vertex';
    target?: 'collision' | 'occluder';
    index?: number;
  }>({ type: 'none' });
  const [diffuseSeq, setDiffuseSeq] = useState(0);
  const [renderTick, setRenderTick] = useState(0);

  const safeFloor = sanitizeSlug(floorSlug, 'floor1');

  // Hotkey [F] toggles 2D Flashlight Test Mode
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setFlashlightMode((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Load selected prop's diffuse canvas
  useEffect(() => {
    let cancelled = false;
    if (!selected) {
      diffuseCanvasRef.current = null;
      normalCanvasRef.current = null;
      return;
    }
    dataUrlToImage(selected.imageDataUrl)
      .then((img) => {
        if (cancelled) return;
        diffuseCanvasRef.current = imageToCanvas(img);
        setDiffuseSeq((s) => s + 1);
      })
      .catch(() => {
        if (!cancelled) onNotify('err', 'Không giải mã được ảnh Prop');
      });
    return () => {
      cancelled = true;
    };
  }, [selected?.id, selected?.imageDataUrl, onNotify]);

  // Rebuild Sobel normal map whenever diffuse image or normal settings change
  useEffect(() => {
    const diff = diffuseCanvasRef.current;
    if (!selected || !diff || !selected.normalEnabled) {
      normalCanvasRef.current = null;
      const np = normalPreviewRef.current;
      if (np) {
        np.width = 160;
        np.height = 120;
        const nctx = np.getContext('2d')!;
        nctx.fillStyle = '#18181b';
        nctx.fillRect(0, 0, 160, 120);
      }
      setRenderTick((t) => t + 1);
      return;
    }
    const norm = generateSobelNormalMap(diff, selected.normalStrength, selected.normalBlur);
    normalCanvasRef.current = norm;
    const np = normalPreviewRef.current;
    if (np) {
      np.width = norm.width;
      np.height = norm.height;
      np.getContext('2d')!.drawImage(norm, 0, 0);
    }
    setRenderTick((t) => t + 1);
  }, [
    diffuseSeq,
    selected?.id,
    selected?.normalEnabled,
    selected?.normalStrength,
    selected?.normalBlur,
  ]);

  // Compute padded stage geometry so shadow & flashlight shadows have breathing room
  const getStageGeometry = useCallback((prop: RigPropItem) => {
    const padX = Math.max(96, Math.round(prop.width * 0.45));
    const padTop = Math.max(72, Math.round(prop.height * 0.28));
    const padBottom = Math.max(110, Math.round(prop.height * 0.45));
    return {
      cw: prop.width + padX * 2,
      ch: prop.height + padTop + padBottom,
      propX: padX,
      propY: padTop,
    };
  }, []);

  const drawStage = useCallback(() => {
    const canvas = canvasRef.current;
    const diff = diffuseCanvasRef.current;
    if (!canvas || !selected || !diff) return;
    const { cw, ch, propX, propY } = getStageGeometry(selected);
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (flashlightMode) {
      renderFlashlightPreview(
        ctx,
        diff,
        selected.normalEnabled ? normalCanvasRef.current : null,
        propX,
        propY,
        lightPosRef.current,
        selected.occluderEnabled ? selected.occluderPoints : [],
        selected.shadowEnabled,
        {
          originX: selected.originX,
          originY: selected.originY,
          scaleX: selected.shadowScaleX,
          scaleY: selected.shadowScaleY,
          offsetX: selected.shadowOffsetX,
          offsetY: selected.shadowOffsetY,
          alpha: selected.shadowAlpha,
        },
      );
      return;
    }

    // Normal Rigging View on dark floor #262321 so contact shadow & edges pop cleanly
    ctx.fillStyle = '#262321';
    ctx.fillRect(0, 0, cw, ch);

    // Subtle floor tiles
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.lineWidth = 1;
    for (let x = 0; x < cw; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, ch);
      ctx.stroke();
    }
    for (let y = 0; y < ch; y += 48) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(cw, y);
      ctx.stroke();
    }

    // Contact shadow behind prop
    if (selected.shadowEnabled) {
      const sx = propX + selected.originX + selected.shadowOffsetX;
      const sy = propY + selected.originY + selected.shadowOffsetY;
      const rx = Math.max(8, 64 * selected.shadowScaleX);
      const ry = Math.max(4, 32 * selected.shadowScaleY);
      ctx.save();
      ctx.translate(sx, sy);
      ctx.scale(1, ry / rx);
      const sg = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
      sg.addColorStop(0, `rgba(0, 0, 0, ${selected.shadowAlpha})`);
      sg.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Image bounds guide
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.setLineDash([4, 4]);
    ctx.strokeRect(propX, propY, selected.width, selected.height);
    ctx.restore();

    // Diffuse sprite
    ctx.drawImage(diff, propX, propY);

    // Draw Collision polygon
    const drawPoly = (pts: Point2[], stroke: string, fill: string, showHandles: boolean) => {
      if (pts.length === 0) return;
      ctx.save();
      ctx.strokeStyle = stroke;
      ctx.fillStyle = fill;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(propX + pts[0].x, propY + pts[0].y);
      for (let i = 1; i < pts.length; i += 1) {
        ctx.lineTo(propX + pts[i].x, propY + pts[i].y);
      }
      if (pts.length >= 3) {
        ctx.closePath();
        ctx.fill();
      }
      ctx.stroke();
      if (showHandles) {
        pts.forEach((p, idx) => {
          ctx.fillStyle = idx === 0 ? '#ffffff' : stroke;
          ctx.strokeStyle = '#0b0b0d';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(propX + p.x, propY + p.y, idx === 0 ? 6 : 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        });
      }
      ctx.restore();
    };

    if (selected.collisionPoints.length > 0) {
      drawPoly(
        selected.collisionPoints,
        '#38bdf8',
        'rgba(56, 189, 248, 0.22)',
        mode === 'collision',
      );
    }

    if (selected.occluderEnabled && selected.occluderPoints.length > 0) {
      drawPoly(
        selected.occluderPoints,
        '#f59e0b',
        'rgba(245, 158, 11, 0.18)',
        mode === 'occluder',
      );
    }

    // Y-Sort horizontal green line + crosshair
    const oxW = propX + selected.originX;
    const oyW = propY + selected.originY;
    ctx.save();
    ctx.strokeStyle = '#22c55e';
    ctx.lineWidth = mode === 'origin' ? 2.5 : 1.5;
    ctx.setLineDash([8, 5]);
    ctx.beginPath();
    ctx.moveTo(0, oyW);
    ctx.lineTo(cw, oyW);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(oxW - 14, oyW);
    ctx.lineTo(oxW + 14, oyW);
    ctx.moveTo(oxW, oyW - 14);
    ctx.lineTo(oxW, oyW + 14);
    ctx.stroke();
    ctx.fillStyle = '#22c55e';
    ctx.beginPath();
    ctx.arc(oxW, oyW, mode === 'origin' ? 6 : 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = 'bold 11px monospace';
    ctx.fillText(`Y-Sort (${selected.originX}, ${selected.originY})`, oxW + 10, oyW - 8);
    ctx.restore();
  }, [flashlightMode, getStageGeometry, mode, selected]);

  useEffect(() => {
    drawStage();
  }, [drawStage, renderTick]);

  const eventToLocalProp = (e: React.PointerEvent<HTMLCanvasElement> | React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const cx = ((e.clientX - rect.left) / rect.width) * canvas.width;
    const cy = ((e.clientY - rect.top) / rect.height) * canvas.height;
    const { propX, propY } = getStageGeometry(selected!);
    return { canvasX: cx, canvasY: cy, x: cx - propX, y: cy - propY };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!selected || flashlightMode) return;
    if (e.button === 2) return; // Right-click handled by onContextMenu
    const pt = eventToLocalProp(e);

    if (mode === 'origin') {
      dragStateRef.current = { type: 'origin' };
      onUpdateProp(selected.id, {
        originX: Math.round(pt.x),
        originY: Math.round(pt.y),
      });
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    if (mode === 'collision' || mode === 'occluder') {
      const key = mode === 'collision' ? 'collisionPoints' : 'occluderPoints';
      const pts = selected[key];
      // Hit-test existing vertices to drag
      const hitIdx = pts.findIndex((p) => Math.hypot(p.x - pt.x, p.y - pt.y) <= 10);
      if (hitIdx >= 0) {
        dragStateRef.current = { type: 'vertex', target: mode, index: hitIdx };
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
      // Append vertex
      onUpdateProp(selected.id, {
        [key]: [...pts, { x: Math.round(pt.x), y: Math.round(pt.y) }],
      } as Partial<RigPropItem>);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!selected) return;
    const pt = eventToLocalProp(e);

    if (flashlightMode) {
      lightPosRef.current = { x: pt.canvasX, y: pt.canvasY };
      drawStage();
      return;
    }

    const ds = dragStateRef.current;
    if (ds.type === 'origin') {
      onUpdateProp(selected.id, {
        originX: Math.round(pt.x),
        originY: Math.round(pt.y),
      });
    } else if (ds.type === 'vertex' && ds.target && typeof ds.index === 'number') {
      const key = ds.target === 'collision' ? 'collisionPoints' : 'occluderPoints';
      const next = selected[key].map((p, i) =>
        i === ds.index ? { x: Math.round(pt.x), y: Math.round(pt.y) } : p,
      );
      onUpdateProp(selected.id, { [key]: next } as Partial<RigPropItem>);
    }
  };

  const handlePointerUp = () => {
    dragStateRef.current = { type: 'none' };
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!selected || flashlightMode) return;
    if (mode !== 'collision' && mode !== 'occluder') return;
    e.preventDefault();
    const pt = eventToLocalProp(e);
    const key = mode === 'collision' ? 'collisionPoints' : 'occluderPoints';
    const pts = selected[key];
    const hitIdx = pts.findIndex((p) => Math.hypot(p.x - pt.x, p.y - pt.y) <= 12);
    if (hitIdx >= 0) {
      onUpdateProp(selected.id, {
        [key]: pts.filter((_, i) => i !== hitIdx),
      } as Partial<RigPropItem>);
    }
  };

  const handleUploadProps = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const next: RigPropItem[] = [];
    for (const file of Array.from(files)) {
      if (!file.type.startsWith('image/')) continue;
      const url = await readFileAsDataUrl(file);
      const img = await dataUrlToImage(url);
      next.push(
        createDefaultRigProp(
          file.name.replace(/\.[^.]+$/, ''),
          url,
          img.naturalWidth,
          img.naturalHeight,
        ),
      );
    }
    if (next.length > 0) {
      onAddProps(next);
      onNotify('ok', `Đã thêm ${next.length} Prop vào hàng đợi Rig`);
    }
  };

  const buildEntriesForProps = async (items: RigPropItem[]): Promise<MapExportEntry[]> => {
    const entries: MapExportEntry[] = [
      {
        relativePath: 'assets/maps/common/contact_shadow.png',
        data: base64ToUint8Array(generateContactShadowBase64()),
      },
    ];

    for (const prop of items) {
      const slug = sanitizeSlug(prop.name, 'prop');
      entries.push({
        relativePath: `assets/maps/${safeFloor}/props/${slug}.png`,
        data: base64ToUint8Array(prop.imageDataUrl),
      });
      if (prop.normalEnabled) {
        const img = await dataUrlToImage(prop.imageDataUrl);
        const normCanvas = generateSobelNormalMap(
          imageToCanvas(img),
          prop.normalStrength,
          prop.normalBlur,
        );
        entries.push({
          relativePath: `assets/maps/${safeFloor}/props/${slug}_n.png`,
          data: base64ToUint8Array(normCanvas.toDataURL('image/png')),
        });
      }
      entries.push({
        relativePath: `scenes/props/${safeFloor}/${slug}.tscn`,
        data: buildGodotPropTscn(prop, safeFloor),
      });
    }
    return entries;
  };

  const handleExport = async (items: RigPropItem[], zipLabel: string) => {
    if (items.length === 0) return;
    setBusy(true);
    try {
      const entries = await buildEntriesForProps(items);
      const res = await exportMapFilesToGodotOrZip(entries, godotDirHandle, zipLabel);
      onNotify(
        'ok',
        `Đã xuất ${items.length} Prop Prefab → ${res.target}`,
        res.note || `Gồm contact_shadow.png + PNG + .tscn (${safeFloor})`,
      );
    } catch (e) {
      onNotify('err', 'Lỗi xuất Prefab Godot', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const tscnText = useMemo(
    () => (selected ? buildGodotPropTscn(selected, safeFloor) : ''),
    [selected, safeFloor],
  );

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Left Queue Sidebar */}
      <div className="lg:col-span-3 studio-panel p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 studio-accent-text" /> Hàng đợi Prop ({propQueue.length})
          </h3>
          <label className="studio-btn-secondary px-2 py-1 text-[11px] flex items-center gap-1 cursor-pointer">
            <Upload className="w-3 h-3" /> Thêm
            <input
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={async (e) => {
                await handleUploadProps(e.target.files);
                e.target.value = '';
              }}
            />
          </label>
        </div>

        <div className="space-y-1">
          <label className="studio-label block">Thư mục Tầng (Godot)</label>
          <input
            className="studio-input w-full px-2.5 py-1.5 text-xs font-mono"
            value={floorSlug}
            onChange={(e) => setFloorSlug(e.target.value)}
            placeholder="floor1"
          />
          <p className="text-[10px] font-mono studio-muted leading-tight">
            res://assets/maps/{safeFloor}/props/<br />
            res://scenes/props/{safeFloor}/
          </p>
        </div>

        <div className="max-h-[430px] overflow-y-auto space-y-1.5 pr-1">
          {propQueue.length === 0 ? (
            <div className="studio-card-soft p-3 text-[11px] studio-muted leading-relaxed">
              Chưa có Prop nào. Hãy cắt từ <strong>Tab con 2 (Cắt Prop Sheet)</strong>, gửi từ <strong>Tab Tách Nền</strong>, hoặc bấm <strong>Thêm</strong> PNG.
            </div>
          ) : (
            propQueue.map((item) => {
              const active = selected?.id === item.id;
              return (
                <div
                  key={item.id}
                  onClick={() => onSelectProp(item.id)}
                  className="studio-card-soft p-2 flex items-center gap-2 border cursor-pointer"
                  style={{ borderColor: active ? 'var(--ux-accent)' : 'transparent' }}
                >
                  <img
                    src={item.imageDataUrl}
                    alt={item.name}
                    className="w-10 h-10 object-contain rounded bg-black/40 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <input
                      className="studio-input w-full px-1.5 py-0.5 text-[11px] font-mono"
                      value={item.name}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => onUpdateProp(item.id, { name: e.target.value })}
                    />
                    <div className="text-[10px] font-mono studio-muted mt-0.5">
                      {item.width}×{item.height}px
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveProp(item.id);
                    }}
                    className="text-red-400 hover:text-red-300 p-1 cursor-pointer"
                    title="Xóa khỏi hàng đợi"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Center Rig Canvas */}
      <div className="lg:col-span-6 studio-panel p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'origin', label: 'Tâm Y-Sort (0,0)', icon: <Crosshair className="w-3.5 h-3.5" /> },
              { id: 'shadow', label: 'Bóng Bám Sàn', icon: <Circle className="w-3.5 h-3.5" /> },
              { id: 'collision', label: 'Va Chạm', icon: <Shield className="w-3.5 h-3.5" /> },
              { id: 'occluder', label: 'Chắn Sáng', icon: <Sun className="w-3.5 h-3.5" /> },
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                setFlashlightMode(false);
                setMode(m.id);
              }}
              className={`${!flashlightMode && mode === m.id ? 'studio-btn-primary' : 'studio-btn-secondary'} px-2.5 py-1.5 text-[11px] flex items-center gap-1`}
            >
              {m.icon} {m.label}
            </button>
          ))}
        </div>

        <div
          className="rounded-2xl border min-h-[430px] flex items-center justify-center p-2 overflow-auto"
          style={{ borderColor: 'var(--ux-border)', background: '#191716' }}
        >
          {selected ? (
            <canvas
              ref={canvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onContextMenu={handleContextMenu}
              style={{
                cursor: flashlightMode ? 'none' : mode === 'origin' ? 'move' : 'crosshair',
                touchAction: 'none',
              }}
              className="max-w-full max-h-[560px] w-auto h-auto rounded-lg shadow-2xl"
            />
          ) : (
            <p className="text-xs studio-muted">Chọn hoặc thêm một Prop để bắt đầu gắn Rig Godot 4.</p>
          )}
        </div>

        {selected && (
          <div className="text-[11px] studio-muted flex flex-wrap items-center justify-between gap-2">
            <span>
              {flashlightMode
                ? 'Di chuột để soi Đèn Pin dầu [F] — nhấn F lần nữa để về chế độ chỉnh sửa.'
                : mode === 'origin'
                  ? 'Kéo trực tiếp để đặt tâm chân đế Y-Sort.'
                  : mode === 'shadow'
                    ? 'Dùng các thanh trượt bên phải để căn elip ShadowSprite.'
                    : 'Click thêm đỉnh · Kéo đỉnh để sửa · Chuột phải đỉnh để xóa.'}
            </span>
            {mode === 'origin' && (
              <button
                type="button"
                onClick={() =>
                  onUpdateProp(selected.id, {
                    originX: Math.round(selected.width / 2),
                    originY: Math.max(0, selected.height - 2),
                  })
                }
                className="studio-btn-secondary px-2.5 py-1 text-[11px]"
              >
                Căn giữa đáy (Bottom-Center)
              </button>
            )}
          </div>
        )}

        {/* Export Controls */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            disabled={!selected || busy}
            onClick={() => selected && handleExport([selected], `${sanitizeSlug(selected.name)}_prefab.zip`)}
            className="studio-btn-primary px-3.5 py-2 text-xs flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" /> Xuất Prop hiện tại
          </button>
          <button
            type="button"
            disabled={propQueue.length === 0 || busy}
            onClick={() => handleExport(propQueue, `${safeFloor}_props_godot.zip`)}
            className="studio-btn-secondary px-3.5 py-2 text-xs flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" /> Xuất toàn bộ hàng đợi ({propQueue.length})
          </button>
          <button
            type="button"
            disabled={!selected}
            onClick={() => setShowTscnPreview((v) => !v)}
            className="studio-btn-secondary px-3 py-2 text-xs flex items-center gap-1.5 ml-auto"
          >
            <Code2 className="w-3.5 h-3.5" /> {showTscnPreview ? 'Ẩn .tscn' : 'Xem .tscn'}
          </button>
        </div>

        {showTscnPreview && selected && (
          <div className="studio-card-soft p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono font-bold studio-accent-text">
                {sanitizeSlug(selected.name)}.tscn
              </span>
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(tscnText);
                  setCopiedTscn(true);
                  window.setTimeout(() => setCopiedTscn(false), 1400);
                }}
                className="studio-btn-secondary px-2 py-1 text-[10.5px] flex items-center gap-1"
              >
                {copiedTscn ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copiedTscn ? 'Đã copy' : 'Copy'}
              </button>
            </div>
            <textarea
              readOnly
              rows={12}
              value={tscnText}
              className="studio-input w-full p-2 text-[10.5px] font-mono"
            />
          </div>
        )}
      </div>

      {/* Right Inspector Panel */}
      <div className="lg:col-span-3 space-y-3">
        {/* Flashlight Tester */}
        <div className="studio-panel p-4 space-y-2.5">
          <button
            type="button"
            disabled={!selected}
            onClick={() => setFlashlightMode((f) => !f)}
            className={`${flashlightMode ? 'studio-btn-primary' : 'studio-btn-secondary'} w-full py-2.5 text-xs flex items-center justify-center gap-1.5`}
          >
            <Flashlight className="w-4 h-4" />
            {flashlightMode ? 'Đang bật Đèn Pin [F]' : 'Test Ánh Sáng 2D (Đèn Pin [F])'}
          </button>
          <p className="text-[10.5px] studio-muted leading-snug">
            Chuyển nền về <code>#2d2926</code>, soi đèn dầu lên Normal Map và thử đổ bóng từ <code>LightOccluder2D</code>.
          </p>
        </div>

        {selected && (
          <>
            {/* Normal Map Sobel */}
            <div className="studio-panel p-4 space-y-2.5">
              <label className="flex items-center justify-between text-xs font-bold cursor-pointer">
                <span>Tự tạo Normal Map (_n.png)</span>
                <input
                  type="checkbox"
                  checked={selected.normalEnabled}
                  onChange={(e) => onUpdateProp(selected.id, { normalEnabled: e.target.checked })}
                />
              </label>
              {selected.normalEnabled && (
                <>
                  <div className="space-y-1 text-[11px] studio-muted">
                    <div className="flex justify-between">
                      <span>Độ nổi (Strength)</span>
                      <span className="font-mono">{selected.normalStrength.toFixed(1)}</span>
                    </div>
                    <input
                      type="range"
                      min={0.5}
                      max={5.0}
                      step={0.1}
                      value={selected.normalStrength}
                      onChange={(e) => onUpdateProp(selected.id, { normalStrength: Number(e.target.value) })}
                      className="w-full studio-range"
                    />
                    <div className="flex justify-between">
                      <span>Làm mịn (Blur)</span>
                      <span className="font-mono">{selected.normalBlur}px</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={3}
                      step={1}
                      value={selected.normalBlur}
                      onChange={(e) => onUpdateProp(selected.id, { normalBlur: Number(e.target.value) })}
                      className="w-full studio-range"
                    />
                  </div>
                  <div className="rounded-xl overflow-hidden border bg-black/40 flex items-center justify-center p-1.5" style={{ borderColor: 'var(--ux-border)' }}>
                    <canvas ref={normalPreviewRef} className="max-h-36 max-w-full w-auto h-auto rounded" />
                  </div>
                </>
              )}
            </div>

            {/* ShadowSprite */}
            <div className="studio-panel p-4 space-y-2 text-[11px]">
              <label className="flex items-center justify-between text-xs font-bold cursor-pointer">
                <span>Bóng Bám Sàn (ShadowSprite)</span>
                <input
                  type="checkbox"
                  checked={selected.shadowEnabled}
                  onChange={(e) => onUpdateProp(selected.id, { shadowEnabled: e.target.checked })}
                />
              </label>
              {selected.shadowEnabled && (
                <div className="space-y-1.5 studio-muted">
                  <div className="flex justify-between"><span>Rộng (scale_x)</span><span className="font-mono">{selected.shadowScaleX.toFixed(2)}</span></div>
                  <input type="range" min={0.2} max={4} step={0.05} value={selected.shadowScaleX} onChange={(e) => onUpdateProp(selected.id, { shadowScaleX: Number(e.target.value) })} className="w-full studio-range" />
                  <div className="flex justify-between"><span>Cao (scale_y)</span><span className="font-mono">{selected.shadowScaleY.toFixed(2)}</span></div>
                  <input type="range" min={0.15} max={3} step={0.05} value={selected.shadowScaleY} onChange={(e) => onUpdateProp(selected.id, { shadowScaleY: Number(e.target.value) })} className="w-full studio-range" />
                  <div className="flex justify-between"><span>Dịch Y (offset_y)</span><span className="font-mono">{selected.shadowOffsetY}px</span></div>
                  <input type="range" min={-80} max={80} step={1} value={selected.shadowOffsetY} onChange={(e) => onUpdateProp(selected.id, { shadowOffsetY: Number(e.target.value) })} className="w-full studio-range" />
                  <div className="flex justify-between"><span>Độ mờ (alpha)</span><span className="font-mono">{selected.shadowAlpha.toFixed(2)}</span></div>
                  <input type="range" min={0.05} max={0.95} step={0.05} value={selected.shadowAlpha} onChange={(e) => onUpdateProp(selected.id, { shadowAlpha: Number(e.target.value) })} className="w-full studio-range" />
                </div>
              )}
            </div>

            {/* Collision & Occluder */}
            <div className="studio-panel p-4 space-y-2.5 text-[11px]">
              <div className="text-xs font-bold">Va Chạm &amp; Chắn Sáng</div>
              <label className="flex items-center justify-between cursor-pointer">
                <span>group "nav_obstacles"</span>
                <input
                  type="checkbox"
                  checked={selected.collisionNavObstacle}
                  onChange={(e) => onUpdateProp(selected.id, { collisionNavObstacle: e.target.checked })}
                />
              </label>
              <div className="flex gap-1.5">
                <span className="studio-muted flex-1">Va chạm: {selected.collisionPoints.length} điểm</span>
                <button
                  type="button"
                  onClick={() => onUpdateProp(selected.id, { collisionPoints: [] })}
                  className="text-red-400 hover:text-red-300 cursor-pointer"
                >
                  Xóa
                </button>
              </div>
              <label className="flex items-center justify-between cursor-pointer pt-1">
                <span>LightOccluder2D</span>
                <input
                  type="checkbox"
                  checked={selected.occluderEnabled}
                  onChange={(e) => onUpdateProp(selected.id, { occluderEnabled: e.target.checked })}
                />
              </label>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  disabled={selected.collisionPoints.length < 3}
                  onClick={() =>
                    onUpdateProp(selected.id, {
                      occluderEnabled: true,
                      occluderPoints: selected.collisionPoints.map((p) => ({ ...p })),
                    })
                  }
                  className="studio-btn-secondary flex-1 py-1.5 text-[11px]"
                >
                  Copy từ đa giác Va Chạm
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateProp(selected.id, { occluderPoints: [] })}
                  className="studio-btn-secondary px-2 py-1.5 text-[11px] text-red-400"
                >
                  Xóa
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
