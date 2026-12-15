import { useEffect, useState } from 'react';
import {
  Wand2,
  Eraser,
  Scissors,
  Grid2x2,
  Settings,
} from 'lucide-react';
import { api, HealthInfo } from './api/client';
import PromptStudio from './components/PromptStudio';
import CleanCutoutTab from './components/CleanCutoutTab';
import RigSlicerTab from './components/RigSlicerTab';
import SpriteSheetTab from './components/SpriteSheetTab';
import SettingsTab from './components/SettingsTab';

type TabId = 'prompt' | 'clean' | 'rig' | 'sheet' | 'settings';

const DEFAULT_GODOT_DIR = 'E:\\VetNut1000Nam_Godot\\assets';

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('clean');
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [godotDir, setGodotDir] = useState(
    () => localStorage.getItem('rift_godot_dir') || DEFAULT_GODOT_DIR,
  );
  const [geminiApiKey, setGeminiApiKey] = useState(
    () => localStorage.getItem('rift_gemini_key') || '',
  );

  // Shared active image state across Tab 2 -> Tab 3 / Tab 4
  const [originalImage, setOriginalImage] = useState<string | null>(null);
  const [currentImage, setCurrentImage] = useState<string | null>(null);
  const [assetName, setAssetName] = useState<string>('gate_guard');

  const fetchHealth = () => {
    api
      .health()
      .then((h) => {
        setHealth(h);
        if (!localStorage.getItem('rift_godot_dir') && h.default_godot_dir) {
          setGodotDir(h.default_godot_dir);
        }
      })
      .catch(() => setHealth(null));
  };

  useEffect(() => {
    fetchHealth();
  }, []);

  const handleLoadImage = (dataUrl: string, name: string) => {
    setOriginalImage(dataUrl);
    setCurrentImage(dataUrl);
    setAssetName(name || 'asset');
  };

  const tabs: { id: TabId; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'prompt', label: '1. Prompt Studio', icon: Wand2 },
    { id: 'clean', label: '2. Tách Nền & Xóa Logo', icon: Eraser },
    { id: 'rig', label: '3. Tách Lớp & Khớp Chi', icon: Scissors },
    { id: 'sheet', label: '4. Sprite Sheet & 8-Dir', icon: Grid2x2 },
    { id: 'settings', label: '5. Xuất Godot / Cài Đặt', icon: Settings },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#0b0b0e] text-[#e5e0d8]">
      {/* Header */}
      <header className="border-b border-[#2b2932] bg-[#111116] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded bg-[#b58938]/20 border border-[#b58938] flex items-center justify-center text-[#b58938] font-bold text-sm">
            R
          </div>
          <div>
            <h1 className="text-sm font-bold tracking-wide text-[#e5e0d8]">
              RIFT ASSET STUDIO
            </h1>
            <p className="text-[10px] text-zinc-400">
              Vết Nứt 1000 Năm · NB3 Pixel Craft · Local AI Cutout & Modular Rig
            </p>
          </div>
        </div>

        <nav className="flex flex-wrap items-center gap-1">
          {tabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 transition border ${
                activeTab === id
                  ? 'bg-[#b58938]/20 border-[#b58938] text-[#e5e0d8]'
                  : 'border-transparent text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/60'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-2 text-[11px]">
          <span
            className={`w-2 h-2 rounded-full ${
              health?.status === 'ok' ? 'bg-emerald-400' : 'bg-amber-400'
            }`}
          />
          <span className="text-zinc-300 font-medium">
            {health?.engine_mode === 'local'
              ? 'Local AI (FastAPI)'
              : health?.engine_mode === 'browser'
                ? 'Web AI (Browser)'
                : 'Đang kiểm tra...'}
          </span>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="flex-1 p-4 overflow-y-auto">
        {activeTab === 'prompt' && (
          <PromptStudio
            geminiApiKey={geminiApiKey}
            onSendImageToClean={(dataUrl, name) => {
              handleLoadImage(dataUrl, name);
              setActiveTab('clean');
            }}
          />
        )}
        {activeTab === 'clean' && (
          <CleanCutoutTab
            originalImage={originalImage}
            currentImage={currentImage}
            assetName={assetName}
            godotDir={godotDir}
            onImageLoaded={handleLoadImage}
            onImageUpdated={setCurrentImage}
            onSendToRig={() => setActiveTab('rig')}
            onSendToSheet={() => setActiveTab('sheet')}
          />
        )}
        {activeTab === 'rig' && (
          <RigSlicerTab
            sourceImage={currentImage}
            assetName={assetName}
            godotDir={godotDir}
          />
        )}
        {activeTab === 'sheet' && (
          <SpriteSheetTab
            sourceImage={currentImage}
            assetName={assetName}
            godotDir={godotDir}
            onImageLoaded={handleLoadImage}
          />
        )}
        {activeTab === 'settings' && (
          <SettingsTab
            health={health}
            godotDir={godotDir}
            geminiApiKey={geminiApiKey}
            onGodotDirChange={setGodotDir}
            onGeminiKeyChange={setGeminiApiKey}
            onRefreshHealth={fetchHealth}
          />
        )}
      </main>
    </div>
  );
}
