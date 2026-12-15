import { useState } from 'react';
import { CheckCircle2, AlertTriangle, RefreshCw, Key, FolderCog } from 'lucide-react';
import { HealthInfo } from '../api/client';

interface Props {
  health: HealthInfo | null;
  godotDir: string;
  geminiApiKey: string;
  onGodotDirChange: (v: string) => void;
  onGeminiKeyChange: (v: string) => void;
  onRefreshHealth: () => void;
}

export default function SettingsTab({
  health,
  godotDir,
  geminiApiKey,
  onGodotDirChange,
  onGeminiKeyChange,
  onRefreshHealth,
}: Props) {
  const [savedNotice, setSavedNotice] = useState(false);

  const handleSaveLocal = () => {
    localStorage.setItem('rift_godot_dir', godotDir);
    localStorage.setItem('rift_gemini_key', geminiApiKey);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 1800);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 max-w-5xl mx-auto">
      <div className="studio-panel rounded-lg p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-[#b58938]">
            Trạng thái Backend Local
          </h2>
          <button
            onClick={onRefreshHealth}
            className="px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-xs flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Kiểm tra lại
          </button>
        </div>

        <div className="space-y-2 text-xs">
          <div className="flex items-center justify-between bg-[#0d0d11] p-2.5 rounded border border-[#2b2932]">
            <span>Chế độ Engine hiện tại</span>
            {health?.engine_mode === 'local' ? (
              <span className="text-emerald-400 flex items-center gap-1 font-medium">
                <CheckCircle2 className="w-4 h-4" /> Local AI (FastAPI)
              </span>
            ) : (
              <span className="text-emerald-400 flex items-center gap-1 font-medium">
                <CheckCircle2 className="w-4 h-4" /> Web AI (Browser / Vercel)
              </span>
            )}
          </div>
          <div className="flex items-center justify-between bg-[#0d0d11] p-2.5 rounded border border-[#2b2932]">
            <span>AI Remove BG</span>
            {health?.engine_mode === 'local' ? (
              <span className="text-emerald-400 font-medium">rembg + onnxruntime (Local)</span>
            ) : (
              <span className="text-emerald-400 font-medium">@imgly/background-removal (WASM)</span>
            )}
          </div>
          <div className="flex items-center justify-between bg-[#0d0d11] p-2.5 rounded border border-[#2b2932]">
            <span>Xuất thẳng ổ đĩa Godot</span>
            {health?.engine_mode === 'local' ? (
              <span className={health?.godot_dir_exists ? 'text-emerald-400 font-mono' : 'text-amber-400 font-mono'}>
                {health?.godot_dir_exists ? 'Tìm thấy' : 'Chưa thấy'}
              </span>
            ) : (
              <span className="text-zinc-400 font-medium flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400" /> Dùng Tải PNG / ZIP
              </span>
            )}
          </div>
        </div>

        <div className="space-y-3 pt-2 border-t border-[#2b2932]">
          <div>
            <label className="text-xs text-zinc-300 flex items-center gap-1.5 mb-1">
              <FolderCog className="w-3.5 h-3.5 text-[#b58938]" /> Đường dẫn xuất Godot Assets
            </label>
            <input
              type="text"
              value={godotDir}
              onChange={(e) => onGodotDirChange(e.target.value)}
              className="studio-input w-full px-3 py-2 text-xs font-mono"
            />
          </div>
          <div>
            <label className="text-xs text-zinc-300 flex items-center gap-1.5 mb-1">
              <Key className="w-3.5 h-3.5 text-[#b58938]" /> Gemini API Key (tuỳ chọn — lưu cục bộ ở trình duyệt)
            </label>
            <input
              type="password"
              value={geminiApiKey}
              onChange={(e) => onGeminiKeyChange(e.target.value)}
              placeholder="AIza..."
              className="studio-input w-full px-3 py-2 text-xs font-mono"
            />
          </div>
          <button
            onClick={handleSaveLocal}
            className="px-4 py-2 rounded bg-[#b58938] hover:bg-[#c99b44] text-[#0b0b0d] text-xs font-semibold"
          >
            {savedNotice ? 'Đã lưu cài đặt!' : 'Lưu Cài Đặt'}
          </button>
        </div>
      </div>

      <div className="studio-panel rounded-lg p-5 space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-[#b58938]">
          Quy trình 4 Giai đoạn (*Vết Nứt 1000 Năm*)
        </h2>
        <div className="space-y-2.5 text-xs text-zinc-300 leading-relaxed">
          <div className="p-2.5 rounded bg-[#0d0d11] border border-[#2b2932]">
            <strong className="text-[#e5e0d8]">GĐ 1 — Prompt & Tách 6/5 Chi (Modular Limbs):</strong>
            <br />Dùng Tab 1 tạo prompt A-pose trên nền <code>#FF00FF</code> → Tab 2 tách nền AI/Chroma + xóa logo Gemini → Tab 3 tự tách chi, chỉnh pivot và xuất 6 PNG cùng kích thước canvas + <code>rig_layout.json</code> + <code>.tres</code>.
          </div>
          <div className="p-2.5 rounded bg-[#0d0d11] border border-[#2b2932]">
            <strong className="text-[#e5e0d8]">GĐ 2 — Khóa Vòng lặp Combat:</strong>
            <br />Kiểm tra pivot và khớp cụt trực tiếp bằng nút <em>Chặt thử</em> trong Tab 3 để chắc chắn khi chi rụng không lộ lỗ trống trên thân.
          </div>
          <div className="p-2.5 rounded bg-[#0d0d11] border border-[#2b2932]">
            <strong className="text-[#e5e0d8]">GĐ 3 — Sprite Sheet & UI 9-Patch:</strong>
            <br />Tab 1 có preset <em>Khung UI 9-Patch</em> và <em>NB3 Pixel Craft</em>; Tab 4 tự căn đáy chân và auto-mirror <code>5→8</code> hướng cho Overworld.
          </div>
          <div className="p-2.5 rounded bg-[#0d0d11] border border-[#2b2932]">
            <strong className="text-[#e5e0d8]">Bảo mật & Offline:</strong>
            <br />Tách nền AI (<code>rembg</code>) chạy 100% cục bộ trên máy, không gửi ảnh lên server ngoài. Gemini API Key chỉ lưu trong <code>localStorage</code> của trình duyệt.
          </div>
        </div>
      </div>
    </div>
  );
}
