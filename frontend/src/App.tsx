import { useCallback, useEffect, useState } from 'react';
import { Wand2, Eraser, Scissors, Grid2x2, Settings } from 'lucide-react';
import { api, HealthInfo } from './api/client';
import { LucianPillTabs } from './components/lucian/LucianPillTabs';
import { LucianSkySwitch } from './components/lucian/LucianSkySwitch';
import { LucianToastStack, ToastItem, ToastKind } from './components/lucian/LucianToastStack';
import PromptStudio from './components/PromptStudio';
import CleanCutoutTab from './components/CleanCutoutTab';
import RigSlicerTab from './components/RigSlicerTab';
import SpriteSheetTab from './components/SpriteSheetTab';
import SettingsTab from './components/SettingsTab';

type TabId = 'prompt' | 'clean' | 'rig' | 'sheet' | 'settings';
type ThemeMode = 'dark' | 'light';

const DEFAULT_GODOT_DIR = 'E:\\VetNut1000Nam_Godot\\assets';

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('clean');
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem('rift_theme');
    return saved === 'light' || saved === 'dark' ? saved : 'dark';
  });
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [godotDir, setGodotDir] = useState(
    () => localStorage.getItem('rift_godot_dir') || DEFAULT_GODOT_DIR,
  );
  const [geminiApiKey, setGeminiApiKey] = useState(
    () => localStorage.getItem('rift_gemini_key') || '',
  );
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  // Shared active image state across Tab 2 -> Tab 3 / Tab 4
  const [originalImage, setOriginalImage] = useState<string | null>(null);
  const [currentImage, setCurrentImage] = useState<string | null>(null);
  const [assetName, setAssetName] = useState<string>('gate_guard');

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('rift_theme', theme);
  }, [theme]);

  const pushToast = useCallback((kind: ToastKind, title: string, subtitle?: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [{ id, kind, title, subtitle }, ...prev.slice(0, 4)]);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const fetchHealth = useCallback(() => {
    api
      .health()
      .then((h) => {
        setHealth(h);
        if (!localStorage.getItem('rift_godot_dir') && h.default_godot_dir) {
          setGodotDir(h.default_godot_dir);
        }
      })
      .catch(() => setHealth(null));
  }, []);

  useEffect(() => {
    fetchHealth();
  }, [fetchHealth]);

  const handleLoadImage = (dataUrl: string, name: string) => {
    setOriginalImage(dataUrl);
    setCurrentImage(dataUrl);
    setAssetName(name || 'asset');
  };

  const tabItems = [
    { id: 'prompt', label: 'Prompt', icon: <Wand2 className="w-3.5 h-3.5" /> },
    { id: 'clean', label: 'Tách Nền', icon: <Eraser className="w-3.5 h-3.5" /> },
    { id: 'rig', label: 'Tách Chi', icon: <Scissors className="w-3.5 h-3.5" /> },
    { id: 'sheet', label: 'Sprite Sheet', icon: <Grid2x2 className="w-3.5 h-3.5" /> },
    { id: 'settings', label: 'Cài Đặt', icon: <Settings className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="min-h-screen flex flex-col overflow-x-hidden" style={{ background: 'var(--ux-page)', color: 'var(--ux-ink)' }}>
      {/* Clean Sticky Header */}
      <header className="studio-header sticky top-0 z-40 px-4 py-2.5">
        <div className="max-w-[1600px] mx-auto flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
          {/* Top row on mobile: Brand + right controls */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className="w-9 h-9 rounded-xl flex items-center justify-center font-extrabold text-sm shrink-0 shadow-sm"
                style={{
                  background: 'var(--ux-grad)',
                  color: '#fff',
                }}
              >
                R
              </div>
              <div className="min-w-0">
                <h1 className="text-sm font-bold tracking-tight truncate" style={{ color: 'var(--ux-ink)' }}>
                  Rift Asset Studio
                </h1>
                <p className="text-[11px] truncate studio-muted">
                  Tạo prompt · Tách nền AI · Rig 6/5 chi
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5 lg:hidden shrink-0">
              <span className="studio-badge px-2 py-1 text-[10px] font-semibold flex items-center gap-1.5">
                <span
                  className="w-1.5 h-1.5 rounded-full"
                  style={{ background: health?.status === 'ok' ? 'var(--ux-mint)' : 'var(--ux-warn)' }}
                />
                {health?.engine_mode === 'local' ? 'Local' : 'Web AI'}
              </span>
              <LucianSkySwitch
                compact
                isDark={theme === 'dark'}
                onToggle={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              />
            </div>
          </div>

          {/* Sliding Pill Tabs (#039) */}
          <div className="w-full lg:w-auto lg:min-w-[520px] min-w-0">
            <LucianPillTabs
              compact
              items={tabItems}
              activeId={activeTab}
              onChange={(id) => setActiveTab(id as TabId)}
              ariaLabel="Chuyển khu vực làm việc"
            />
          </div>

          {/* Desktop Right Status + Sky Switch (#021) */}
          <div className="hidden lg:flex items-center gap-3 shrink-0">
            <span className="studio-badge px-3 py-1.5 text-[11px] font-semibold flex items-center gap-1.5">
              <span
                className="w-2 h-2 rounded-full"
                style={{ background: health?.status === 'ok' ? 'var(--ux-mint)' : 'var(--ux-warn)' }}
              />
              {health?.engine_mode === 'local'
                ? 'Local AI (FastAPI)'
                : health?.engine_mode === 'browser'
                  ? 'Web AI (Browser)'
                  : 'Đang kiểm tra...'}
            </span>
            <LucianSkySwitch
              compact
              isDark={theme === 'dark'}
              onToggle={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            />
          </div>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="flex-1 w-full max-w-[1600px] mx-auto p-3 sm:p-4 lg:p-5">
        {activeTab === 'prompt' && (
          <PromptStudio
            geminiApiKey={geminiApiKey}
            onNotify={pushToast}
            onSendImageToClean={(dataUrl, name) => {
              handleLoadImage(dataUrl, name);
              setActiveTab('clean');
              pushToast('ok', 'Đã chuyển sang Tách Nền', `Ảnh "${name}" sẵn sàng xử lý.`);
            }}
          />
        )}
        {activeTab === 'clean' && (
          <CleanCutoutTab
            originalImage={originalImage}
            currentImage={currentImage}
            assetName={assetName}
            godotDir={godotDir}
            onNotify={pushToast}
            onImageLoaded={handleLoadImage}
            onImageUpdated={setCurrentImage}
            onSendToRig={() => {
              setActiveTab('rig');
              pushToast('info', 'Đã mở Tách Chi (Rig)', 'Bấm "Tự động tách chi" để chia lớp nhanh.');
            }}
            onSendToSheet={() => {
              setActiveTab('sheet');
              pushToast('info', 'Đã mở Sprite Sheet', 'Chọn lưới cột/hàng rồi cắt sheet.');
            }}
          />
        )}
        {activeTab === 'rig' && (
          <RigSlicerTab
            sourceImage={currentImage}
            assetName={assetName}
            godotDir={godotDir}
            onNotify={pushToast}
            onGoToClean={() => setActiveTab('clean')}
          />
        )}
        {activeTab === 'sheet' && (
          <SpriteSheetTab
            sourceImage={currentImage}
            assetName={assetName}
            godotDir={godotDir}
            onNotify={pushToast}
            onImageLoaded={handleLoadImage}
          />
        )}
        {activeTab === 'settings' && (
          <SettingsTab
            health={health}
            theme={theme}
            godotDir={godotDir}
            geminiApiKey={geminiApiKey}
            onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            onGodotDirChange={setGodotDir}
            onGeminiKeyChange={setGeminiApiKey}
            onRefreshHealth={fetchHealth}
            onNotify={pushToast}
          />
        )}
      </main>

      {/* Stacking Toasts (#070) */}
      <LucianToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
