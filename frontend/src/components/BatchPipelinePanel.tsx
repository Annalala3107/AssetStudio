import { useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  Upload,
  Play,
  Square,
  Download,
  FolderOutput,
  Trash2,
  CheckCircle2,
  AlertCircle,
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
  applyColorFilterToCanvas,
  autoTrimAndCenterCanvas,
  ColorLockConfig,
} from '../utils/godotExportHelpers';
import {
  base64ToUint8Array,
  GodotDirHandle,
  isFsAccessSupported,
  writeFilesToGodotDir,
} from '../utils/godotFs';
import { LucianStretchySwitch } from './lucian/LucianStretchySwitch';
import type { ToastKind } from './lucian/LucianToastStack';

interface BatchItem {
  id: string;
  name: string;
  originalUrl: string;
  resultUrl?: string;
  status: 'pending' | 'processing' | 'done' | 'error';
  errorMsg?: string;
}

interface Props {
  colorConfig: ColorLockConfig;
  godotDirHandle: GodotDirHandle | null;
  onEnsureGodotDir: () => Promise<GodotDirHandle | null>;
  onNotify: (kind: ToastKind, title: string, subtitle?: string) => void;
}

export function BatchPipelinePanel({
  colorConfig,
  godotDirHandle,
  onEnsureGodotDir,
  onNotify,
}: Props) {
  const [items, setItems] = useState<BatchItem[]>([]);
  const [running, setRunning] = useState(false);
  const [progressText, setProgressText] = useState('');
  const cancelRef = useRef(false);

  const [removeGemini, setRemoveGemini] = useState(true);
  const [bgMode, setBgMode] = useState<'none' | 'chroma_magenta' | 'chroma_black' | 'ai'>('chroma_black');
  const [chromaTol, setChromaTol] = useState(38);
  const [applyColorLock, setApplyColorLock] = useState(true);
  const [autoTrim, setAutoTrim] = useState(true);
  const [targetSize, setTargetSize] = useState<string>('128');
  const [pixelNearest, setPixelNearest] = useState(false);
  const [targetSubfolder, setTargetSubfolder] = useState('items');

  const handleAddFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const added: BatchItem[] = [];
    for (const f of Array.from(fileList)) {
      if (!f.type.startsWith('image/')) continue;
      const dataUrl = await readFileAsDataUrl(f);
      added.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: f.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_') || 'item',
        originalUrl: dataUrl,
        status: 'pending',
      });
    }
    setItems((prev) => [...prev, ...added]);
    onNotify('ok', `Đã thêm ${added.length} ảnh vào hàng đợi`);
  };

  const runBatch = async () => {
    if (items.length === 0 || running) return;
    cancelRef.current = false;
    setRunning(true);
    let doneCount = 0;

    for (let i = 0; i < items.length; i += 1) {
      if (cancelRef.current) {
        onNotify('info', `Đã dừng Batch tại ảnh ${i}/${items.length}`);
        break;
      }
      const cur = items[i];
      setProgressText(`Đang xử lý ${i + 1}/${items.length}: ${cur.name}`);
      setItems((prev) =>
        prev.map((it) => (it.id === cur.id ? { ...it, status: 'processing', errorMsg: undefined } : it)),
      );

      try {
        let b64 = stripDataUrl(cur.originalUrl);

        if (removeGemini) {
          const wm = await api.removeWatermark({
            image_base64: b64,
            mode: 'auto_gemini',
            corner: 'bottom-right',
            size_ratio: 0.085,
          });
          b64 = wm.image_base64;
        }

        if (bgMode === 'chroma_magenta' || bgMode === 'chroma_black') {
          const ch = await api.removeBgChroma({
            image_base64: b64,
            key_hex: bgMode === 'chroma_magenta' ? '#FF00FF' : '#0b0b0d',
            tolerance: chromaTol,
            despill: 0.7,
            border_flood: true,
          });
          b64 = ch.image_base64;
        } else if (bgMode === 'ai') {
          const ai = await api.removeBgAi({
            image_base64: b64,
            model_name: 'isnet-general-use',
            alpha_matting: false,
            fg_threshold: 240,
            bg_threshold: 10,
            erode_size: 10,
          });
          b64 = ai.image_base64;
        }

        // Convert to canvas for Color Lock & Auto-Trim / Resize
        const el = await loadImageElement(toDataUrl(b64));
        let canvas = document.createElement('canvas');
        canvas.width = el.naturalWidth;
        canvas.height = el.naturalHeight;
        canvas.getContext('2d')!.drawImage(el, 0, 0);

        if (applyColorLock) {
          canvas = applyColorFilterToCanvas(canvas, colorConfig);
        }

        if (autoTrim || targetSize !== 'keep') {
          const sz = targetSize === 'keep' ? null : Number(targetSize);
          canvas = autoTrimAndCenterCanvas(canvas, sz, pixelNearest);
        }

        const finalUrl = canvas.toDataURL('image/png');
        // Explicitly release temporary canvas memory
        canvas.width = 0;
        canvas.height = 0;

        doneCount += 1;
        setItems((prev) =>
          prev.map((it) => (it.id === cur.id ? { ...it, status: 'done', resultUrl: finalUrl } : it)),
        );
      } catch (e) {
        setItems((prev) =>
          prev.map((it) =>
            it.id === cur.id
              ? { ...it, status: 'error', errorMsg: e instanceof Error ? e.message : String(e) }
              : it,
          ),
        );
      }
    }

    setRunning(false);
    setProgressText('');
    if (!cancelRef.current) {
      onNotify('ok', `Hoàn tất Batch ${doneCount}/${items.length} ảnh!`);
    }
  };

  const handleDownloadZip = async () => {
    const doneItems = items.filter((it) => it.resultUrl);
    if (doneItems.length === 0) return;
    const zip = new JSZip();
    doneItems.forEach((it) => {
      zip.file(`${it.name}.png`, stripDataUrl(it.resultUrl!), { base64: true });
    });
    const b64 = await zip.generateAsync({ type: 'base64' });
    downloadBase64File(b64, `batch_${targetSubfolder}.zip`, 'application/zip');
    onNotify('ok', `Đã tải batch_${targetSubfolder}.zip`, `${doneItems.length} file PNG`);
  };

  const handleWriteGodot = async () => {
    const doneItems = items.filter((it) => it.resultUrl);
    if (doneItems.length === 0) return;
    if (!godotDirHandle && !(getEngineMode() === 'browser' && isFsAccessSupported())) {
      onNotify('err', 'Hãy gắn thư mục Godot (Chrome/Edge) ở Header trước!');
      return;
    }
    const dir = godotDirHandle ?? (await onEnsureGodotDir());
    if (!dir) return;
    try {
      const rel = await writeFilesToGodotDir(
        dir,
        [targetSubfolder],
        doneItems.map((it) => ({
          name: `${it.name}.png`,
          data: base64ToUint8Array(it.resultUrl!),
        })),
      );
      onNotify('ok', `Đã ghi ${doneItems.length} PNG vào Godot!`, rel);
    } catch (e) {
      onNotify('err', 'Không ghi được vào Godot', e instanceof Error ? e.message : String(e));
    }
  };

  const doneCount = items.filter((it) => it.resultUrl).length;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Left Config */}
      <div className="lg:col-span-4 studio-panel p-4 space-y-3.5">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold studio-accent-text">Batch Pipeline (Tuần tự)</h3>
          <label className="studio-btn-primary px-3 py-1.5 text-xs flex items-center gap-1.5 cursor-pointer">
            <Upload className="w-3.5 h-3.5" aria-hidden={true} /> Chọn nhiều ảnh
            <input
              type="file"
              multiple
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                handleAddFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </label>
        </div>

        <LucianStretchySwitch
          checked={removeGemini}
          onChange={setRemoveGemini}
          label="1. Xóa ngôi sao Gemini"
          hintOff="Bỏ qua bước xóa logo"
          hintOn="Quét góc dưới bên phải"
        />

        <div className="space-y-1.5">
          <label className="studio-label block">2. Tách nền</label>
          <select
            className="studio-input w-full px-3 py-2 text-xs"
            value={bgMode}
            onChange={(e) => setBgMode(e.target.value as typeof bgMode)}
          >
            <option value="none">Không tách nền</option>
            <option value="chroma_black">Chroma Key nền đen (#0b0b0d — Icon)</option>
            <option value="chroma_magenta">Chroma Key hồng (#FF00FF — Quái/NPC)</option>
            <option value="ai">AI Remove BG (chạy tuần tự 1 ảnh/lần)</option>
          </select>
          {(bgMode === 'chroma_black' || bgMode === 'chroma_magenta') && (
            <div className="text-[11px] studio-muted flex items-center gap-2">
              <span>Tol {chromaTol}</span>
              <input
                type="range"
                min={10}
                max={120}
                value={chromaTol}
                onChange={(e) => setChromaTol(Number(e.target.value))}
                className="flex-1 studio-range"
              />
            </div>
          )}
        </div>

        <LucianStretchySwitch
          checked={applyColorLock}
          onChange={setApplyColorLock}
          label="3. Grimdark Color Lock"
          hintOff="Giữ nguyên màu gốc"
          hintOn={`Sáng ${colorConfig.brightness} / Tương phản ${colorConfig.contrast}`}
        />

        <LucianStretchySwitch
          checked={autoTrim}
          onChange={setAutoTrim}
          label="4. Cắt sát viền (Auto-Trim)"
          hintOff="Giữ khung gốc"
          hintOn="Tự căn giữa vật thể"
        />

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="studio-label block mb-1">Cỡ chuẩn</label>
            <select
              className="studio-input w-full px-2.5 py-1.5 text-xs"
              value={targetSize}
              onChange={(e) => setTargetSize(e.target.value)}
            >
              <option value="keep">Giữ nguyên</option>
              <option value="64">64×64</option>
              <option value="128">128×128</option>
              <option value="256">256×256</option>
              <option value="512">512×512</option>
            </select>
          </div>
          <div>
            <label className="studio-label block mb-1">Thư mục Godot</label>
            <select
              className="studio-input w-full px-2.5 py-1.5 text-xs"
              value={targetSubfolder}
              onChange={(e) => setTargetSubfolder(e.target.value)}
            >
              <option value="items">items/</option>
              <option value="enemies">enemies/</option>
              <option value="portraits">portraits/</option>
              <option value="ui">ui/</option>
            </select>
          </div>
        </div>

        <LucianStretchySwitch
          checked={pixelNearest}
          onChange={setPixelNearest}
          label="Scale Nearest-Neighbor (Pixel)"
          hintOff="Lọc mịn LANCZOS/Bilinear"
          hintOn="Giữ pixel sắc nét"
        />

        <div className="flex gap-2 pt-1">
          {!running ? (
            <button
              onClick={runBatch}
              disabled={items.length === 0}
              className="studio-btn-primary flex-1 py-2.5 text-xs flex items-center justify-center gap-1.5"
            >
              <Play className="w-3.5 h-3.5" aria-hidden={true} /> Chạy Batch ({items.length})
            </button>
          ) : (
            <button
              onClick={() => {
                cancelRef.current = true;
              }}
              className="studio-btn-secondary flex-1 py-2.5 text-xs flex items-center justify-center gap-1.5"
              style={{ color: 'var(--ux-danger)' }}
            >
              <Square className="w-3.5 h-3.5" aria-hidden={true} /> Dừng
            </button>
          )}
          <button
            onClick={() => setItems([])}
            disabled={running || items.length === 0}
            aria-label="Xóa danh sách Batch"
            className="studio-btn-secondary px-3 py-2.5"
          >
            <Trash2 className="w-4 h-4" aria-hidden={true} />
          </button>
        </div>

        {progressText && (
          <div className="text-xs font-mono studio-accent-text">{progressText}</div>
        )}

        {doneCount > 0 && (
          <div className="grid grid-cols-2 gap-2 pt-2 border-t" style={{ borderColor: 'var(--ux-line)' }}>
            <button
              onClick={handleDownloadZip}
              className="studio-btn-secondary py-2 text-xs flex items-center justify-center gap-1"
            >
              <Download className="w-3.5 h-3.5" aria-hidden={true} /> Tải ZIP ({doneCount})
            </button>
            <button
              onClick={handleWriteGodot}
              className="studio-btn-primary py-2 text-xs flex items-center justify-center gap-1"
            >
              <FolderOutput className="w-3.5 h-3.5" aria-hidden={true} /> Ghi Godot
            </button>
          </div>
        )}
      </div>

      {/* Right Queue Grid */}
      <div className="lg:col-span-8 studio-panel p-4 space-y-3">
        <div className="text-xs font-bold uppercase tracking-wider">
          Hàng đợi ({items.length} ảnh · hoàn tất {doneCount})
        </div>
        {items.length === 0 ? (
          <div className="checkerboard rounded-2xl border p-10 text-center text-xs studio-muted" style={{ borderColor: 'var(--ux-line)' }}>
            Bấm <strong>Chọn nhiều ảnh</strong> bên trái (10–20 icon, vật phẩm hoặc đạo cụ map). Web sẽ chạy tuần tự từng ảnh để không bị tràn RAM.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
            {items.map((it) => (
              <div key={it.id} className="studio-card-soft p-2.5 space-y-1.5">
                <div className="checkerboard rounded-lg h-24 flex items-center justify-center overflow-hidden border" style={{ borderColor: 'var(--ux-line)' }}>
                  <img
                    src={it.resultUrl || it.originalUrl}
                    alt={it.name}
                    className="max-h-full max-w-full object-contain"
                  />
                </div>
                <div className="flex items-center justify-between gap-1 text-[11px]">
                  <span className="truncate font-mono">{it.name}</span>
                  {it.status === 'done' && (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ux-mint)' }} />
                  )}
                  {it.status === 'error' && (
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ux-danger)' }} />
                  )}
                </div>
                {it.resultUrl && (
                  <button
                    onClick={() => downloadBase64File(it.resultUrl!, `${it.name}.png`)}
                    className="studio-btn-secondary w-full py-1 text-[10px] flex items-center justify-center gap-1"
                  >
                    <Download className="w-3 h-3" aria-hidden={true} /> PNG
                  </button>
                )}
                {it.errorMsg && (
                  <div className="text-[10px] truncate" style={{ color: 'var(--ux-danger)' }} title={it.errorMsg}>
                    {it.errorMsg}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
