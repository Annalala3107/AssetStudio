import { useCallback, useEffect, useRef, useState } from 'react';
import { Wand2, Eraser, Scissors, Grid2x2, Map as MapIcon, Settings, Upload, FolderOpen } from 'lucide-react';
import { api, HealthInfo, RigExtraMeta } from './api/client';
import { LucianPillTabs } from './components/lucian/LucianPillTabs';
import { LucianSkySwitch } from './components/lucian/LucianSkySwitch';
import { LucianToastStack, ToastItem, ToastKind } from './components/lucian/LucianToastStack';
import { extractImageFromClipboard, extractImageFromDataTransfer } from './utils/imageImport';
import {
  clearSavedGodotDirectory,
  ensureWritePermission,
  GodotDirHandle,
  isFsAccessSupported,
  loadSavedGodotDirectory,
  pickGodotDirectory,
} from './utils/godotFs';
import {
  clearAllWorkspace,
  loadWorkspaceKey,
  saveWorkspaceKey,
} from './utils/workspaceStore';
import PromptStudio from './components/PromptStudio';
import CleanCutoutTab from './components/CleanCutoutTab';
import RigSlicerTab from './components/RigSlicerTab';
import SpriteSheetTab from './components/SpriteSheetTab';
import MapStudioTab from './components/map/MapStudioTab';
import SettingsTab from './components/SettingsTab';

type TabId = 'prompt' | 'clean' | 'rig' | 'sheet' | 'map' | 'settings';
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
  const [globalDragging, setGlobalDragging] = useState(false);
  const dragCounterRef = useRef(0);

  // Shared active image state across Tab 2 -> Tab 3 / Tab 4
  const [originalImage, setOriginalImage] = useState<string | null>(null);
  const [currentImage, setCurrentImage] = useState<string | null>(null);
  const [assetName, setAssetName] = useState<string>('gate_guard');
  const [rigMeta, setRigMeta] = useState<RigExtraMeta>({
    display_name: '',
    dismember_mode: 'SEVER',
    idle_preset: 'heavy_breath',
    gear_notes: '',
    palette: '',
  });
  const [godotDirHandle, setGodotDirHandle] = useState<GodotDirHandle | null>(null);
  const [godotDirGranted, setGodotDirGranted] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [autoSavedAt, setAutoSavedAt] = useState<string | null>(null);
  const [incomingMapProp, setIncomingMapProp] = useState<{ dataUrl: string; name: string; ts: number } | null>(null);
  const [mapDropEvent, setMapDropEvent] = useState<{ dataUrl: string; name: string; ts: number } | null>(null);

  const fsSupported = isFsAccessSupported();

  const activeTabRef = useRef<TabId>(activeTab);
  activeTabRef.current = activeTab;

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

  // Hydrate saved session & Godot directory handle from IndexedDB on mount
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      loadWorkspaceKey<{
        activeTab: TabId;
        originalImage: string | null;
        currentImage: string | null;
        assetName: string;
        rigMeta?: RigExtraMeta;
      }>('session'),
      loadSavedGodotDirectory(),
    ]).then(([saved, savedDir]) => {
      if (cancelled) return;
      if (saved) {
        if (saved.activeTab) setActiveTab(saved.activeTab);
        if (saved.originalImage) setOriginalImage(saved.originalImage);
        if (saved.currentImage) setCurrentImage(saved.currentImage);
        if (saved.assetName) setAssetName(saved.assetName);
        if (saved.rigMeta) setRigMeta((prev) => ({ ...prev, ...saved.rigMeta }));
        if (saved.currentImage) {
          pushToast('info', 'Đã khôi phục phiên gần nhất', saved.assetName || 'Tiếp tục chỉnh sửa dở');
        }
      }
      if (savedDir) {
        setGodotDirHandle(savedDir.handle);
        setGodotDirGranted(savedDir.granted);
      }
      setHydrated(true);
    });
    return () => {
      cancelled = true;
    };
  }, [pushToast]);

  // Auto-save core session (debounced 350ms) ONLY after hydration finishes
  useEffect(() => {
    if (!hydrated) return;
    const t = window.setTimeout(() => {
      saveWorkspaceKey('session', { activeTab, originalImage, currentImage, assetName, rigMeta }).then(() => {
        const now = new Date();
        setAutoSavedAt(
          `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
        );
      });
    }, 350);
    return () => window.clearTimeout(t);
  }, [hydrated, activeTab, originalImage, currentImage, assetName, rigMeta]);

  const handleConnectGodotDir = useCallback(async (): Promise<GodotDirHandle | null> => {
    try {
      const handle = await pickGodotDirectory();
      setGodotDirHandle(handle);
      setGodotDirGranted(true);
      pushToast('ok', `Đã gắn thư mục Godot: ${handle.name}`, 'Xuất file sẽ ghi thẳng vào ổ cứng!');
      return handle;
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return null;
      pushToast('err', 'Không gắn được thư mục Godot', e instanceof Error ? e.message : String(e));
      return null;
    }
  }, [pushToast]);

  const handleEnsureGodotDir = useCallback(async (): Promise<GodotDirHandle | null> => {
    if (godotDirHandle) {
      const ok = await ensureWritePermission(godotDirHandle);
      if (ok) {
        setGodotDirGranted(true);
        return godotDirHandle;
      }
      setGodotDirGranted(false);
    }
    return handleConnectGodotDir();
  }, [godotDirHandle, handleConnectGodotDir]);

  const handleDisconnectGodotDir = useCallback(async () => {
    await clearSavedGodotDirectory();
    setGodotDirHandle(null);
    setGodotDirGranted(false);
    pushToast('info', 'Đã ngắt kết nối thư mục Godot');
  }, [pushToast]);

  const handleClearWorkspace = useCallback(async () => {
    await clearAllWorkspace();
    setOriginalImage(null);
    setCurrentImage(null);
    setAssetName('gate_guard');
    setRigMeta({
      display_name: '',
      dismember_mode: 'SEVER',
      idle_preset: 'heavy_breath',
      gear_notes: '',
      palette: '',
    });
    setGodotDirHandle(null);
    setGodotDirGranted(false);
    setAutoSavedAt(null);
    setActiveTab('clean');
    pushToast('ok', 'Đã xóa phiên lưu', 'Workspace đã làm mới sạch.');
  }, [pushToast]);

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

  const handleLoadImage = useCallback((dataUrl: string, name: string) => {
    setOriginalImage(dataUrl);
    setCurrentImage(dataUrl);
    setAssetName(name || 'asset');
  }, []);

  // Global Drag-and-Drop (local files + images dragged from other browser tabs) & Ctrl+V Paste
  useEffect(() => {
    const onDragEnter = (e: DragEvent) => {
      if (!e.dataTransfer) return;
      const types = Array.from(e.dataTransfer.types || []);
      const hasRelevant =
        types.includes('Files') || types.includes('text/html') || types.includes('text/uri-list');
      if (!hasRelevant) return;
      e.preventDefault();
      dragCounterRef.current += 1;
      setGlobalDragging(true);
    };

    const onDragOver = (e: DragEvent) => {
      if (!e.dataTransfer) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    };

    const onDragLeave = (e: DragEvent) => {
      e.preventDefault();
      dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
      if (dragCounterRef.current === 0) setGlobalDragging(false);
    };

    const onDrop = async (e: DragEvent) => {
      e.preventDefault();
      dragCounterRef.current = 0;
      setGlobalDragging(false);
      if (!e.dataTransfer) return;
      const result = await extractImageFromDataTransfer(e.dataTransfer);
      if (!result) return;
      if ('error' in result) {
        pushToast('err', 'Không kéo ảnh trực tiếp được', result.error);
        return;
      }
      if (activeTabRef.current === 'map') {
        setMapDropEvent({ dataUrl: result.dataUrl, name: result.name, ts: Date.now() });
        return;
      }
      handleLoadImage(result.dataUrl, result.name);
      if (activeTabRef.current === 'prompt' || activeTabRef.current === 'settings') {
        setActiveTab('clean');
      }
      pushToast('ok', 'Đã nạp ảnh từ kéo thả!', result.name);
    };

    const onPaste = async (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      const res = await extractImageFromClipboard(e);
      if (!res) return;
      e.preventDefault();
      if (activeTabRef.current === 'map') {
        setMapDropEvent({ dataUrl: res.dataUrl, name: res.name, ts: Date.now() });
        return;
      }
      handleLoadImage(res.dataUrl, res.name);
      if (activeTabRef.current === 'prompt' || activeTabRef.current === 'settings') {
        setActiveTab('clean');
      }
      pushToast('ok', 'Đã dán ảnh từ Clipboard (Ctrl+V)!', res.name);
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('paste', onPaste);
    };
  }, [handleLoadImage, pushToast]);

  const tabItems = [
    { id: 'prompt', label: 'Prompt', icon: <Wand2 className="w-3.5 h-3.5" aria-hidden={true} /> },
    { id: 'clean', label: 'Tách Nền', icon: <Eraser className="w-3.5 h-3.5" aria-hidden={true} /> },
    { id: 'rig', label: 'Tách Chi', icon: <Scissors className="w-3.5 h-3.5" aria-hidden={true} /> },
    { id: 'sheet', label: 'Sprite Sheet', icon: <Grid2x2 className="w-3.5 h-3.5" aria-hidden={true} /> },
    { id: 'map', label: 'Map Studio', icon: <MapIcon className="w-3.5 h-3.5" aria-hidden={true} /> },
    { id: 'settings', label: 'Cài Đặt', icon: <Settings className="w-3.5 h-3.5" aria-hidden={true} /> },
  ];

  return (
    <div
      className="min-h-screen flex flex-col overflow-x-hidden"
      style={{ background: 'var(--ux-page)', color: 'var(--ux-ink)' }}
    >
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
                aria-hidden="true"
              >
                R
              </div>
              <div className="min-w-0">
                <h1 className="text-sm font-bold tracking-tight truncate" style={{ color: 'var(--ux-ink)' }}>
                  Rift Asset Studio
                </h1>
                <p className="text-[11px] truncate studio-muted">
                  Kéo thả ảnh / Ctrl+V mọi lúc · Photopea Select · PNG
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 lg:hidden shrink-0">
              {fsSupported && (
                <button
                  type="button"
                  onClick={godotDirHandle && !godotDirGranted ? handleEnsureGodotDir : handleConnectGodotDir}
                  aria-label="Kết nối thư mục Godot"
                  className="studio-badge px-2 py-1 text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <FolderOpen className="w-3 h-3" aria-hidden={true} />
                  {godotDirHandle ? (godotDirGranted ? godotDirHandle.name : 'Cấp quyền') : 'Godot'}
                </button>
              )}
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

          {/* Desktop Right Status + Godot Folder + Sky Switch (#021) */}
          <div className="hidden lg:flex items-center gap-2 shrink-0">
            {currentImage && autoSavedAt && (
              <span
                className="studio-badge px-2.5 py-1 text-[10.5px] font-medium"
                style={{ color: 'var(--ux-mint)' }}
                title="Tự động lưu vào IndexedDB trình duyệt"
              >
                Lưu {autoSavedAt}
              </span>
            )}
            {fsSupported && (
              <button
                type="button"
                onClick={godotDirHandle && !godotDirGranted ? handleEnsureGodotDir : handleConnectGodotDir}
                title={
                  godotDirHandle
                    ? godotDirGranted
                      ? `Đang gắn "${godotDirHandle.name}" — bấm để đổi thư mục`
                      : `Bấm để cấp lại quyền ghi cho "${godotDirHandle.name}"`
                    : 'Chọn thư mục assets Godot để ghi thẳng từ trình duyệt'
                }
                className="studio-badge px-2.5 py-1.5 text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer hover:border-[var(--ux-accent)] transition"
              >
                <span
                  className="w-2 h-2 rounded-full"
                  style={{
                    background: godotDirHandle
                      ? godotDirGranted
                        ? 'var(--ux-mint)'
                        : 'var(--ux-warn)'
                      : 'var(--ux-ink-3)',
                  }}
                />
                <FolderOpen className="w-3.5 h-3.5" aria-hidden={true} />
                <span className="max-w-[110px] truncate">
                  {godotDirHandle
                    ? godotDirGranted
                      ? `Godot: ${godotDirHandle.name}`
                      : 'Cấp quyền Godot'
                    : 'Gắn Godot'}
                </span>
              </button>
            )}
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
            onSyncRigMeta={(meta) => {
              setRigMeta((prev) => ({ ...prev, ...meta }));
            }}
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
            godotDirHandle={godotDirHandle}
            onEnsureGodotDir={handleEnsureGodotDir}
            onNotify={pushToast}
            onImageLoaded={handleLoadImage}
            onImageUpdated={setCurrentImage}
            onAssetNameChange={setAssetName}
            onSendToRig={() => {
              setActiveTab('rig');
              pushToast('info', 'Đã mở Tách Chi (Rig)', 'Dùng L (Lasso) / W (Đũa thần) hoặc Tự động tách chi.');
            }}
            onSendToSheet={() => {
              setActiveTab('sheet');
              pushToast('info', 'Đã mở Sprite Sheet', 'Chọn lưới cột/hàng rồi cắt sheet.');
            }}
            onSendToMapRig={() => {
              if (!currentImage) return;
              setIncomingMapProp({ dataUrl: currentImage, name: assetName || 'prop', ts: Date.now() });
              setActiveTab('map');
            }}
          />
        )}
        {activeTab === 'rig' && (
          <RigSlicerTab
            sourceImage={currentImage}
            assetName={assetName}
            godotDir={godotDir}
            godotDirHandle={godotDirHandle}
            onEnsureGodotDir={handleEnsureGodotDir}
            rigMeta={rigMeta}
            onRigMetaChange={setRigMeta}
            onNotify={pushToast}
            onGoToClean={() => setActiveTab('clean')}
          />
        )}
        {activeTab === 'sheet' && (
          <SpriteSheetTab
            sourceImage={currentImage}
            assetName={assetName}
            godotDir={godotDir}
            godotDirHandle={godotDirHandle}
            onEnsureGodotDir={handleEnsureGodotDir}
            onNotify={pushToast}
            onImageLoaded={handleLoadImage}
          />
        )}
        {activeTab === 'map' && (
          <MapStudioTab
            godotDirHandle={godotDirHandle}
            incomingRigProp={incomingMapProp}
            incomingDropImage={mapDropEvent}
            onNotify={pushToast}
          />
        )}
        {activeTab === 'settings' && (
          <SettingsTab
            health={health}
            theme={theme}
            godotDir={godotDir}
            godotDirHandle={godotDirHandle}
            godotDirGranted={godotDirGranted}
            onConnectGodotDir={handleConnectGodotDir}
            onRegrantGodotDir={handleEnsureGodotDir}
            onDisconnectGodotDir={handleDisconnectGodotDir}
            geminiApiKey={geminiApiKey}
            onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            onGodotDirChange={setGodotDir}
            onGeminiKeyChange={setGeminiApiKey}
            onRefreshHealth={fetchHealth}
            onClearWorkspace={handleClearWorkspace}
            onNotify={pushToast}
          />
        )}
      </main>

      {/* Global Drag-and-Drop Overlay */}
      {globalDragging && (
        <div
          className="fixed inset-0 z-50 pointer-events-none flex items-center justify-center p-6 backdrop-blur-sm"
          style={{ background: 'color-mix(in srgb, var(--ux-page) 76%, transparent)' }}
        >
          <div
            className="rounded-3xl border-2 border-dashed px-10 py-12 text-center space-y-3 max-w-md shadow-2xl"
            style={{
              background: 'var(--ux-surface)',
              borderColor: 'var(--ux-accent)',
            }}
          >
            <div
              className="w-16 h-16 mx-auto rounded-2xl flex items-center justify-center"
              style={{ background: 'var(--ux-accent-soft)', color: 'var(--ux-accent)' }}
            >
              <Upload className="w-8 h-8" aria-hidden={true} />
            </div>
            <h2 className="text-lg font-bold">Thả ảnh vào đây để nạp ngay!</h2>
            <p className="text-xs studio-muted">
              Hỗ trợ kéo file từ máy tính hoặc ảnh từ tab trình duyệt khác (hoặc nhấn <strong>Ctrl+V</strong> để dán).
            </p>
          </div>
        </div>
      )}

      {/* Stacking Toasts (#070) */}
      <LucianToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
