import { CheckCircle2, AlertTriangle, RefreshCw, Key, FolderCog, FolderOpen, Sparkles, Trash2 } from 'lucide-react';
import { HealthInfo } from '../api/client';
import { GodotDirHandle, isFsAccessSupported } from '../utils/godotFs';
import { LucianSkySwitch } from './lucian/LucianSkySwitch';
import type { ToastKind } from './lucian/LucianToastStack';

interface Props {
  health: HealthInfo | null;
  theme: 'dark' | 'light';
  godotDir: string;
  godotDirHandle: GodotDirHandle | null;
  godotDirGranted: boolean;
  onConnectGodotDir: () => void;
  onRegrantGodotDir: () => void;
  onDisconnectGodotDir: () => void;
  geminiApiKey: string;
  onToggleTheme: () => void;
  onGodotDirChange: (v: string) => void;
  onGeminiKeyChange: (v: string) => void;
  onRefreshHealth: () => void;
  onClearWorkspace: () => void;
  onNotify: (kind: ToastKind, title: string, subtitle?: string) => void;
}

export default function SettingsTab({
  health,
  theme,
  godotDir,
  godotDirHandle,
  godotDirGranted,
  onConnectGodotDir,
  onRegrantGodotDir,
  onDisconnectGodotDir,
  geminiApiKey,
  onToggleTheme,
  onGodotDirChange,
  onGeminiKeyChange,
  onRefreshHealth,
  onClearWorkspace,
  onNotify,
}: Props) {
  const fsSupported = isFsAccessSupported();
  const handleSaveLocal = () => {
    localStorage.setItem('rift_godot_dir', godotDir);
    localStorage.setItem('rift_gemini_key', geminiApiKey);
    onNotify('ok', 'Đã lưu cài đặt', 'Cấu hình lưu riêng trên trình duyệt của bạn.');
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 max-w-5xl mx-auto">
      <div className="studio-panel p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold uppercase tracking-wider studio-accent-text">
            Trạng thái Engine &amp; Cài đặt
          </h2>
          <button
            onClick={() => {
              onRefreshHealth();
              onNotify('info', 'Đang kiểm tra lại kết nối Engine...');
            }}
            className="studio-btn-secondary px-2.5 py-1.5 text-xs flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Kiểm tra lại
          </button>
        </div>

        <div className="space-y-2 text-xs">
          <div className="studio-card-soft flex items-center justify-between p-3">
            <span className="font-medium">Chế độ Engine hiện tại</span>
            <span className="flex items-center gap-1.5 font-bold" style={{ color: 'var(--ux-mint)' }}>
              <CheckCircle2 className="w-4 h-4" />
              {health?.engine_mode === 'local' ? 'Local AI (FastAPI)' : 'Web AI (Browser / Vercel)'}
            </span>
          </div>
          <div className="studio-card-soft flex items-center justify-between p-3">
            <span className="font-medium">AI Remove BG</span>
            <span className="font-semibold" style={{ color: 'var(--ux-mint)' }}>
              {health?.engine_mode === 'local'
                ? 'rembg + onnxruntime (Offline)'
                : '@imgly/background-removal (WASM)'}
            </span>
          </div>
          <div className="studio-card-soft flex items-center justify-between p-3">
            <span className="font-medium">Xuất thẳng ổ đĩa Godot</span>
            {health?.engine_mode === 'local' ? (
              <span
                className="font-mono font-semibold"
                style={{ color: health?.godot_dir_exists ? 'var(--ux-mint)' : 'var(--ux-warn)' }}
              >
                {health?.godot_dir_exists ? 'Tìm thấy' : 'Chưa thấy'}
              </span>
            ) : (
              <span className="font-semibold flex items-center gap-1 studio-muted">
                <AlertTriangle className="w-3.5 h-3.5" style={{ color: 'var(--ux-warn)' }} />
                Dùng Tải PNG / ZIP
              </span>
            )}
          </div>
        </div>

        <div className="pt-3 border-t space-y-3" style={{ borderColor: 'var(--ux-line)' }}>
          <div>
            <label className="studio-label flex items-center gap-1.5 mb-1">
              <FolderCog className="w-3.5 h-3.5 studio-accent-text" /> Đường dẫn xuất Godot Assets (Local)
            </label>
            <input
              type="text"
              value={godotDir}
              onChange={(e) => onGodotDirChange(e.target.value)}
              className="studio-input w-full px-3 py-2 text-xs font-mono"
            />
          </div>
          <div>
            <label className="studio-label flex items-center gap-1.5 mb-1">
              <Key className="w-3.5 h-3.5 studio-accent-text" /> Gemini API Key (tuỳ chọn · lưu localStorage)
            </label>
            <input
              type="password"
              value={geminiApiKey}
              onChange={(e) => onGeminiKeyChange(e.target.value)}
              placeholder="AIza..."
              className="studio-input w-full px-3 py-2 text-xs font-mono"
            />
          </div>
          <button onClick={handleSaveLocal} className="studio-btn-primary px-5 py-2.5 text-xs">
            Lưu Cài Đặt
          </button>
        </div>
      </div>

      <div className="space-y-4">
        <div className="studio-panel p-5 flex flex-col items-center text-center gap-2">
          <div className="text-xs font-bold uppercase tracking-wider studio-accent-text flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5" /> Chuyển đổi giao diện Sáng / Tối
          </div>
          <LucianSkySwitch isDark={theme === 'dark'} onToggle={onToggleTheme} />
        </div>

        <div className="studio-panel p-5 space-y-3">
          <div className="text-xs font-bold uppercase tracking-wider studio-accent-text flex items-center gap-1.5">
            <FolderOpen className="w-3.5 h-3.5" aria-hidden={true} /> Ghi thẳng vào thư mục Godot (Không cần giải nén)
          </div>
          {fsSupported ? (
            <>
              <div className="studio-card-soft p-3 text-xs flex items-center justify-between gap-2">
                <span>Thư mục đã gắn</span>
                {godotDirHandle ? (
                  <span
                    className="font-mono font-bold"
                    style={{ color: godotDirGranted ? 'var(--ux-mint)' : 'var(--ux-warn)' }}
                  >
                    {godotDirHandle.name} ({godotDirGranted ? 'Đã cấp quyền' : 'Cần cấp lại'})
                  </span>
                ) : (
                  <span className="studio-muted">Chưa chọn</span>
                )}
              </div>
              <p className="text-xs studio-muted leading-relaxed">
                Chọn thư mục <code>E:\VetNut1000Nam_Godot\assets</code> một lần — mọi nút <strong>Xuất Godot / Lưu PNG</strong> ngay trên Vercel (Chrome/Edge) sẽ ghi thẳng PNG, <code>rig_layout.json</code> và <code>.tres</code> vào đúng thư mục con.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={onConnectGodotDir}
                  className="studio-btn-primary px-4 py-2 text-xs flex items-center gap-1.5"
                >
                  <FolderOpen className="w-3.5 h-3.5" aria-hidden={true} />
                  {godotDirHandle ? 'Đổi thư mục Godot' : 'Chọn thư mục assets Godot'}
                </button>
                {godotDirHandle && !godotDirGranted && (
                  <button
                    onClick={onRegrantGodotDir}
                    className="studio-btn-secondary px-3.5 py-2 text-xs font-semibold"
                  >
                    Cấp lại quyền ghi
                  </button>
                )}
                {godotDirHandle && (
                  <button
                    onClick={onDisconnectGodotDir}
                    className="studio-btn-secondary px-3.5 py-2 text-xs"
                  >
                    Ngắt kết nối
                  </button>
                )}
              </div>
            </>
          ) : (
            <p className="text-xs studio-muted leading-relaxed">
              Trình duyệt hiện tại không hỗ trợ <code>showDirectoryPicker</code>. Hãy mở bằng Chrome / Edge hoặc dùng nút Tải ZIP / PNG.
            </p>
          )}
        </div>

        <div className="studio-panel p-5 space-y-3">
          <div className="text-xs font-bold uppercase tracking-wider studio-accent-text">
            Bộ nhớ phiên làm việc (Tự động lưu)
          </div>
          <p className="text-xs studio-muted leading-relaxed">
            Mọi ảnh đang chỉnh, lịch sử Undo, 6/5 lớp mặt nạ chi, vị trí Pivot, prompt và thông số Sprite Sheet đều được lưu tự động bằng <strong>IndexedDB</strong> ngay trên trình duyệt của bạn — F5 hay tắt mở lại vẫn giữ nguyên hiện trường.
          </p>
          <button
            onClick={() => {
              if (window.confirm('Xóa toàn bộ phiên làm việc đang lưu (ảnh, lớp chi, prompt)?')) {
                onClearWorkspace();
              }
            }}
            className="studio-btn-secondary px-4 py-2 text-xs font-semibold flex items-center gap-1.5"
            style={{ color: 'var(--ux-danger)' }}
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden={true} /> Xóa phiên lưu (Làm mới trắng)
          </button>
        </div>

        <div className="studio-panel p-5 space-y-2.5">
          <h2 className="text-sm font-bold uppercase tracking-wider studio-accent-text">
            Quy trình 4 Giai đoạn (Vết Nứt 1000 Năm)
          </h2>
          <div className="space-y-2 text-xs leading-relaxed studio-muted">
            <div className="studio-card-soft p-3">
              <strong style={{ color: 'var(--ux-ink)' }}>GĐ 1 — Prompt &amp; Tách 6/5 Chi:</strong>{' '}
              Tạo prompt A-pose nền <code>#FF00FF</code> → Tách nền &amp; xóa logo Gemini → Chia 6 PNG cùng canvas + <code>rig_layout.json</code> + <code>.tres</code>.
            </div>
            <div className="studio-card-soft p-3">
              <strong style={{ color: 'var(--ux-ink)' }}>GĐ 2 — Kiểm tra Pivot &amp; Khớp cụt:</strong>{' '}
              Dùng nút <em>Chặt thử</em> trong tab Tách Chi để xem chi xoay rơi ngay trước khi đưa vào Godot.
            </div>
            <div className="studio-card-soft p-3">
              <strong style={{ color: 'var(--ux-ink)' }}>GĐ 3 — Sprite Sheet &amp; UI 9-Patch:</strong>{' '}
              Hỗ trợ preset <em>Khung UI 9-Patch</em>, <em>NB3 Pixel Craft</em> và Mirror <code>5→8</code> hướng cho Overworld.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
