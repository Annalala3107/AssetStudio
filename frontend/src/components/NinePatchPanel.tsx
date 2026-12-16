import { useEffect, useState } from 'react';
import { Copy, Download, FolderOutput, Frame } from 'lucide-react';
import {
  getEngineMode,
  loadImageElement,
  readFileAsDataUrl,
} from '../api/client';
import {
  base64ToUint8Array,
  GodotDirHandle,
  isFsAccessSupported,
  writeFilesToGodotDir,
} from '../utils/godotFs';
import { buildGodotStyleBoxNinePatchTres } from '../utils/godotExportHelpers';
import { LucianFileUpload } from './lucian/LucianFileUpload';
import type { ToastKind } from './lucian/LucianToastStack';

interface Props {
  sourceImage: string | null;
  assetName: string;
  godotDirHandle: GodotDirHandle | null;
  onEnsureGodotDir: () => Promise<GodotDirHandle | null>;
  onImageLoaded: (dataUrl: string, name: string) => void;
  onNotify: (kind: ToastKind, title: string, subtitle?: string) => void;
}

export function NinePatchPanel({
  sourceImage,
  assetName,
  godotDirHandle,
  onEnsureGodotDir,
  onImageLoaded,
  onNotify,
}: Props) {
  const [imgSize, setImgSize] = useState<{ w: number; h: number } | null>(null);
  const [margins, setMargins] = useState({ left: 24, top: 24, right: 24, bottom: 24 });
  const [slug, setSlug] = useState(assetName || 'ui_panel_rusted');

  useEffect(() => {
    setSlug(assetName || 'ui_panel_rusted');
  }, [assetName]);

  useEffect(() => {
    if (!sourceImage) {
      setImgSize(null);
      return;
    }
    loadImageElement(sourceImage)
      .then((el) => {
        const w = el.naturalWidth;
        const h = el.naturalHeight;
        setImgSize({ w, h });
        const defM = Math.max(8, Math.round(Math.min(w, h) * 0.16));
        setMargins({ left: defM, top: defM, right: defM, bottom: defM });
      })
      .catch(() => {});
  }, [sourceImage]);

  const handleFile = async (f: File) => {
    const dataUrl = await readFileAsDataUrl(f);
    onImageLoaded(dataUrl, f.name.replace(/\.[^.]+$/, ''));
    onNotify('ok', 'Đã nạp khung UI 9-Patch', f.name);
  };

  const handleCopyMargins = async () => {
    const text = `patch_margin_left = ${margins.left}\npatch_margin_top = ${margins.top}\npatch_margin_right = ${margins.right}\npatch_margin_bottom = ${margins.bottom}`;
    try {
      await navigator.clipboard.writeText(text);
      onNotify('ok', 'Đã copy thông số patch_margin!', 'Dán thẳng vào NinePatchRect trong Godot.');
    } catch {
      onNotify('err', 'Không copy được clipboard');
    }
  };

  const handleDownloadTres = () => {
    const tres = buildGodotStyleBoxNinePatchTres(slug, margins);
    const blob = new Blob([tres], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}_stylebox.tres`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('ok', `Đã tải ${slug}_stylebox.tres`);
  };

  const handleSaveToGodot = async () => {
    if (!sourceImage) return;
    if (!godotDirHandle && !(getEngineMode() === 'browser' && isFsAccessSupported())) {
      onNotify('err', 'Hãy gắn thư mục Godot (Chrome/Edge) ở Header trước!');
      return;
    }
    const dir = godotDirHandle ?? (await onEnsureGodotDir());
    if (!dir) return;
    try {
      const safeSlug = slug.trim().replace(/[^a-zA-Z0-9_-]+/g, '_') || 'ui_frame';
      const tres = buildGodotStyleBoxNinePatchTres(safeSlug, margins);
      const rel = await writeFilesToGodotDir(dir, ['ui'], [
        { name: `${safeSlug}.png`, data: base64ToUint8Array(sourceImage) },
        { name: `${safeSlug}_stylebox.tres`, data: tres },
      ]);
      onNotify('ok', `Đã ghi ${safeSlug}.png + .tres`, rel);
    } catch (e) {
      onNotify('err', 'Không ghi được vào Godot', e instanceof Error ? e.message : String(e));
    }
  };

  const maxW = Math.max(10, Math.floor((imgSize?.w || 256) * 0.48));
  const maxH = Math.max(10, Math.floor((imgSize?.h || 256) * 0.48));

  const pctLeft = imgSize ? (margins.left / imgSize.w) * 100 : 15;
  const pctRight = imgSize ? (margins.right / imgSize.w) * 100 : 15;
  const pctTop = imgSize ? (margins.top / imgSize.h) * 100 : 15;
  const pctBottom = imgSize ? (margins.bottom / imgSize.h) * 100 : 15;

  const boxStyle: React.CSSProperties | undefined = sourceImage
    ? {
        borderStyle: 'solid',
        borderTopWidth: `${Math.min(28, margins.top)}px`,
        borderRightWidth: `${Math.min(28, margins.right)}px`,
        borderBottomWidth: `${Math.min(28, margins.bottom)}px`,
        borderLeftWidth: `${Math.min(28, margins.left)}px`,
        borderImageSource: `url("${sourceImage}")`,
        borderImageSlice: `${margins.top} ${margins.right} ${margins.bottom} ${margins.left} fill`,
        borderImageRepeat: 'stretch',
      }
    : undefined;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      <div className="lg:col-span-4 studio-panel p-4 space-y-3.5">
        <div className="text-sm font-bold flex items-center gap-2">
          <Frame className="w-4 h-4 studio-accent-text" aria-hidden={true} /> Cắt khung UI 9-Patch (Godot)
        </div>

        <div className="space-y-1">
          <label className="studio-label block">Tên file UI (slug)</label>
          <input
            type="text"
            className="studio-input w-full px-3 py-1.5 text-xs font-mono"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
          />
        </div>

        <div className="space-y-2.5 text-xs studio-muted">
          {(
            [
              { key: 'left', label: 'Trái (Left)', max: maxW },
              { key: 'right', label: 'Phải (Right)', max: maxW },
              { key: 'top', label: 'Trên (Top)', max: maxH },
              { key: 'bottom', label: 'Dưới (Bottom)', max: maxH },
            ] as const
          ).map(({ key, label, max }) => (
            <div key={key}>
              <div className="flex justify-between mb-1">
                <span>{label}</span>
                <span className="font-mono font-bold" style={{ color: 'var(--ux-ink)' }}>
                  {margins[key]}px
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={max}
                value={margins[key]}
                onChange={(e) => setMargins({ ...margins, [key]: Number(e.target.value) })}
                className="w-full studio-range"
              />
            </div>
          ))}
        </div>

        <div className="space-y-2 pt-2 border-t" style={{ borderColor: 'var(--ux-line)' }}>
          <button
            onClick={handleCopyMargins}
            disabled={!sourceImage}
            className="studio-btn-secondary w-full py-2 text-xs flex items-center justify-center gap-1.5"
          >
            <Copy className="w-3.5 h-3.5" aria-hidden={true} /> Copy patch_margin Godot
          </button>
          <button
            onClick={handleDownloadTres}
            disabled={!sourceImage}
            className="studio-btn-secondary w-full py-2 text-xs flex items-center justify-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" aria-hidden={true} /> Tải StyleBoxTexture.tres
          </button>
          <button
            onClick={handleSaveToGodot}
            disabled={!sourceImage}
            className="studio-btn-primary w-full py-2.5 text-xs flex items-center justify-center gap-1.5"
          >
            <FolderOutput className="w-3.5 h-3.5" aria-hidden={true} /> Ghi PNG + .tres vào ui/ Godot
          </button>
        </div>
      </div>

      <div className="lg:col-span-8 space-y-4">
        <div className="studio-panel p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="text-xs font-bold uppercase tracking-wider">4 Đường cắt biên 9-Slice</div>
            {imgSize && (
              <span className="studio-badge px-2.5 py-0.5 text-[11px] font-mono">
                {imgSize.w}×{imgSize.h}px
              </span>
            )}
          </div>
          <div
            className="checkerboard rounded-2xl border p-4 flex items-center justify-center min-h-[260px]"
            style={{ borderColor: 'var(--ux-line)' }}
          >
            {!sourceImage ? (
              <LucianFileUpload
                onFileSelected={handleFile}
                title="Kéo thả khung viền UI (PNG) vào đây"
                subtitle="hoặc chọn khung sắt rỉ / da thuộc vẽ tay"
              />
            ) : (
              <div className="relative inline-block">
                <img src={sourceImage} alt="9-Patch source" className="max-h-72 block" />
                <div
                  className="absolute top-0 bottom-0 border-l-2 border-dashed border-amber-400 pointer-events-none"
                  style={{ left: `${pctLeft}%` }}
                />
                <div
                  className="absolute top-0 bottom-0 border-r-2 border-dashed border-amber-400 pointer-events-none"
                  style={{ right: `${pctRight}%` }}
                />
                <div
                  className="absolute left-0 right-0 border-t-2 border-dashed border-rose-400 pointer-events-none"
                  style={{ top: `${pctTop}%` }}
                />
                <div
                  className="absolute left-0 right-0 border-b-2 border-dashed border-rose-400 pointer-events-none"
                  style={{ bottom: `${pctBottom}%` }}
                />
              </div>
            )}
          </div>
        </div>

        {sourceImage && (
          <div className="studio-panel p-4 space-y-3">
            <div className="text-xs font-bold uppercase tracking-wider studio-accent-text">
              Xem thử co giãn 3 tỷ lệ thực tế
            </div>
            <div className="flex flex-wrap items-start gap-4 checkerboard p-4 rounded-xl border" style={{ borderColor: 'var(--ux-line)' }}>
              <div
                style={{ ...boxStyle, width: 300, height: 86 }}
                className="flex items-center justify-center text-xs font-bold text-white drop-shadow"
              >
                Hộp Lệnh Combat (300×86)
              </div>
              <div
                style={{ ...boxStyle, width: 150, height: 190 }}
                className="flex items-center justify-center text-center text-xs font-bold text-white drop-shadow p-2"
              >
                Bảng Đội Hình (150×190)
              </div>
              <div
                style={{ ...boxStyle, width: 132, height: 52 }}
                className="flex items-center justify-center text-[11px] font-bold text-white drop-shadow"
              >
                Nút nhỏ
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
