import { useEffect, useState } from 'react';
import { Check, Copy, Sparkles, Wand2, ArrowRight, Palette } from 'lucide-react';
import { api, PromptRequest, PromptResponse, RigExtraMeta, toDataUrl } from '../api/client';
import { loadWorkspaceKey, saveWorkspaceKey } from '../utils/workspaceStore';
import { LucianPillTabs } from './lucian/LucianPillTabs';
import type { ToastKind } from './lucian/LucianToastStack';

interface Props {
  geminiApiKey: string;
  onNotify: (kind: ToastKind, title: string, subtitle?: string) => void;
  onSyncRigMeta: (meta: Partial<RigExtraMeta>) => void;
  onSendImageToClean: (dataUrl: string, name: string) => void;
}

const GOTHIC_TYPES = [
  { id: 'enemy_modular_6', label: 'Quái Combat (6 lớp chi A-pose)' },
  { id: 'character_modular_5', label: 'Nhân vật / Đồng hành (5 lớp)' },
  { id: 'overworld_5dir', label: 'Overworld 5 hướng (1×5 → 8-Dir)' },
  { id: 'portrait_1x1', label: 'Chân dung (Portrait 1:1)' },
  { id: 'item_icon_1x1', label: 'Icon Vật phẩm (nền đen #0b0b0d)' },
  { id: 'ui_9patch', label: 'Khung UI 9-Patch (Sắt rỉ / Da thuộc)' },
  { id: 'map_style_seed', label: 'Map: Style Seed (Khóa tông màu Tầng)' },
  { id: 'map_base_ground', label: 'Map: Mặt Sàn Trơn (Base Ground 90°)' },
  { id: 'map_static_terrain', label: 'Map: Địa Hình Tĩnh từ Phác Thảo (Bước 2)' },
  { id: 'map_prop_sheet', label: 'Map: Prop Sheet Công Trình & Vật Cản (#FF00FF)' },
  { id: 'map_ground_decals', label: 'Map: Decal Mặt Đất 90° (#FF00FF)' },
  { id: 'tile_seamless_ground', label: 'Tile: Sàn Gạch / Thép Liền Mạch (Seamless 90°)' },
  { id: 'tile_seamless_terrain', label: 'Tile: Vật Liệu Rãnh Dầu / Đường Lát (Seamless 90°)' },
  { id: 'tile_wall_oblique', label: 'Tile: Nắp Tường & Mặt Tường Đứng (Front-Facing Oblique)' },
];

export default function PromptStudio({ geminiApiKey, onNotify, onSyncRigMeta, onSendImageToClean }: Props) {
  const [req, setReq] = useState<PromptRequest>({
    pipeline: 'vet_nut_gothic',
    asset_type: 'enemy_modular_6',
    subject: 'Gate Guard wearing dented rusted iron armor, shoulder lantern, grim gaunt silhouette',
    gear: 'heavy rusted halberd held slightly away from torso, tarnished brass lantern on shoulder',
    palette: '#0b0b0d, #4a3728, #e5e0d8, #8a1c1c, #b58938',
    archetype: 'studio_64',
    perspective: 'iso8',
    direction: 'SE',
    nb3_step: 'ref1_character',
    style_hint: 'Western Fantasy',
  });
  const [result, setResult] = useState<PromptResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  const [generatingImg, setGeneratingImg] = useState(false);
  const [generatedPreview, setGeneratedPreview] = useState<string | null>(null);
  const [geminiModel, setGeminiModel] = useState('imagen-3.0-generate-002');
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadWorkspaceKey<{ req: PromptRequest; result: PromptResponse | null }>('prompt').then(
      (saved) => {
        if (cancelled) return;
        if (saved) {
          if (saved.req) setReq(saved.req);
          if (saved.result) setResult(saved.result);
        }
        setHydrated(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const t = window.setTimeout(() => {
      saveWorkspaceKey('prompt', { req, result });
    }, 350);
    return () => window.clearTimeout(t);
  }, [hydrated, req, result]);

  const pushMetaToRig = (silent = false) => {
    const shortName = req.subject.trim().split(/[,.;(]/)[0]?.trim().slice(0, 40) || '';
    onSyncRigMeta({
      display_name: shortName,
      gear_notes: req.gear.trim(),
      palette: req.palette.trim(),
    });
    if (!silent) {
      onNotify('ok', 'Đã nối metadata sang Tab Tách Chi!', shortName || 'Sẵn sàng xuất .tres');
    }
  };

  const handleGeneratePrompt = async () => {
    setLoading(true);
    try {
      const res = await api.generatePrompt(req);
      setResult(res);
      pushMetaToRig(true);
      onNotify('ok', 'Đã tạo Prompt chuẩn', `${res.aspect_ratio} · nền ${res.bg_color}`);
    } catch (e) {
      onNotify('err', 'Không tạo được prompt', e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      onNotify('ok', 'Đã copy Prompt!', 'Dán vào Google Flow / Gemini Web để tạo ảnh.');
      setTimeout(() => setCopied(false), 1600);
    } catch {
      onNotify('err', 'Không copy được', 'Hãy bôi đen khung prompt và nhấn Ctrl+C.');
    }
  };

  const handleGenerateViaGemini = async () => {
    if (!geminiApiKey.trim()) {
      onNotify('err', 'Chưa có Gemini API Key', 'Mở tab Cài Đặt để nhập key trước.');
      return;
    }
    const fresh = result ?? (await api.generatePrompt(req));
    if (!result) setResult(fresh);
    setGeneratingImg(true);
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        geminiModel,
      )}:predict?key=${encodeURIComponent(geminiApiKey.trim())}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instances: [{ prompt: fresh.prompt }],
          parameters: {
            sampleCount: 1,
            aspectRatio: fresh.aspect_ratio || '3:4',
          },
        }),
      });
      if (!res.ok) {
        const txt = await res.text();
        throw new Error(`Gemini API HTTP ${res.status}: ${txt.slice(0, 220)}`);
      }
      const data = await res.json();
      const b64 = data?.predictions?.[0]?.bytesBase64Encoded;
      if (!b64) throw new Error('Gemini không trả về dữ liệu ảnh.');
      setGeneratedPreview(toDataUrl(b64));
      onNotify('ok', 'Đã tạo ảnh từ Gemini!', 'Bấm chuyển sang tab Tách Nền để xử lý.');
    } catch (e) {
      onNotify('err', 'Lỗi gọi Gemini API', e instanceof Error ? e.message : String(e));
    } finally {
      setGeneratingImg(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Left Config */}
      <div className="lg:col-span-5 studio-panel p-5 space-y-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold flex items-center gap-2">
              <Palette className="w-4 h-4 studio-accent-text" />
              Quy trình tạo Prompt
            </h2>
            <span className="studio-badge px-2.5 py-0.5 text-[11px] font-semibold">Chuẩn #FF00FF</span>
          </div>
          <LucianPillTabs
            compact
            ariaLabel="Chọn quy trình prompt"
            activeId={req.pipeline}
            onChange={(id) =>
              setReq({ ...req, pipeline: id as PromptRequest['pipeline'] })
            }
            items={[
              { id: 'vet_nut_gothic', label: 'Vết Nứt 1000 Năm' },
              { id: 'nb3_pixel', label: 'NB3 Pixel Craft' },
            ]}
          />
        </div>

        {req.pipeline === 'vet_nut_gothic' ? (
          <div className="space-y-1.5">
            <label className="studio-label block">Loại Asset</label>
            <select
              className="studio-input w-full px-3 py-2.5 text-sm"
              value={req.asset_type}
              onChange={(e) => setReq({ ...req, asset_type: e.target.value })}
            >
              {GOTHIC_TYPES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="studio-label block">Archetype</label>
              <select
                className="studio-input w-full px-3 py-2 text-xs"
                value={req.archetype}
                onChange={(e) =>
                  setReq({ ...req, archetype: e.target.value as PromptRequest['archetype'] })
                }
              >
                <option value="chibi_32">chibi_32 (32×32)</option>
                <option value="cozy_48">cozy_48 (48×48)</option>
                <option value="studio_64">studio_64 (64×64 ⭐)</option>
                <option value="heroic_128">heroic_128 (128×128)</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="studio-label block">Góc nhìn</label>
              <select
                className="studio-input w-full px-3 py-2 text-xs"
                value={req.perspective}
                onChange={(e) =>
                  setReq({ ...req, perspective: e.target.value as PromptRequest['perspective'] })
                }
              >
                <option value="iso8">iso8 (8 hướng)</option>
                <option value="topdown4">topdown4 (4 hướng)</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="studio-label block">Bước NB3</label>
              <select
                className="studio-input w-full px-3 py-2 text-xs"
                value={req.nb3_step}
                onChange={(e) =>
                  setReq({ ...req, nb3_step: e.target.value as PromptRequest['nb3_step'] })
                }
              >
                <option value="ref1_character">Bước 1: Tạo ref1 (1:1)</option>
                <option value="single_shot_2x4">Bước 2: Đóng khung 2×4 (8 frame)</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="studio-label block">Hướng (Direction)</label>
              <select
                className="studio-input w-full px-3 py-2 text-xs"
                value={req.direction}
                onChange={(e) =>
                  setReq({ ...req, direction: e.target.value as PromptRequest['direction'] })
                }
              >
                <option value="S">S (Mặt trước)</option>
                <option value="SE">SE (Chéo trước phải ⭐)</option>
                <option value="E">E (Ngang phải)</option>
                <option value="NE">NE (Chéo sau — không mắt)</option>
                <option value="N">N (Lưng — không mắt)</option>
              </select>
            </div>
            <div className="sm:col-span-2 space-y-1">
              <label className="studio-label block">Phong cách gốc (Starter)</label>
              <select
                className="studio-input w-full px-3 py-2 text-xs"
                value={req.style_hint}
                onChange={(e) => setReq({ ...req, style_hint: e.target.value })}
              >
                <option value="Western Fantasy">Western Fantasy</option>
                <option value="Japanese Urban">Japanese Urban</option>
                <option value="Eastern Xianxia">Eastern Xianxia</option>
              </select>
            </div>
          </div>
        )}

        <div className="space-y-1.5">
          <label className="studio-label block">Mô tả nhân vật / quái vật / vật phẩm</label>
          <textarea
            rows={3}
            className="studio-input w-full px-3 py-2.5 text-sm resize-none leading-relaxed"
            value={req.subject}
            onChange={(e) => setReq({ ...req, subject: e.target.value })}
            placeholder="Ví dụ: Lính Gác Cổng cầm rìu gỉ, mặc giáp sắt rỉ sét, đèn lồng trên vai..."
          />
        </div>

        <div className="space-y-1.5">
          <label className="studio-label block">Trang bị / Vũ khí / Chi tiết phụ</label>
          <input
            type="text"
            className="studio-input w-full px-3 py-2.5 text-sm"
            value={req.gear}
            onChange={(e) => setReq({ ...req, gear: e.target.value })}
            placeholder="rìu chiến 2 tay, áo choàng rách..."
          />
        </div>

        <div className="space-y-1.5">
          <label className="studio-label block">Bảng màu chủ đạo (Palette)</label>
          <input
            type="text"
            className="studio-input w-full px-3 py-2 text-xs font-mono"
            value={req.palette}
            onChange={(e) => setReq({ ...req, palette: e.target.value })}
          />
        </div>

        <button
          onClick={handleGeneratePrompt}
          disabled={loading}
          className="studio-btn-primary w-full py-3 text-sm flex items-center justify-center gap-2"
        >
          <Wand2 className="w-4 h-4" />
          {loading ? 'Đang tạo prompt...' : 'Tạo Prompt Chuẩn Quy Trình'}
        </button>
      </div>

      {/* Right Output */}
      <div className="lg:col-span-7 studio-panel p-5 flex flex-col gap-4">
        {!result ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center gap-3 py-14">
            <div
              className="w-14 h-14 rounded-2xl flex items-center justify-center"
              style={{ background: 'var(--ux-accent-soft)', color: 'var(--ux-accent)' }}
            >
              <Sparkles className="w-7 h-7" />
            </div>
            <p className="text-base font-bold">Sẵn sàng tạo prompt chất lượng studio</p>
            <p className="text-sm studio-muted max-w-md">
              Điền mô tả bên trái rồi bấm <strong>Tạo Prompt Chuẩn Quy Trình</strong>. Copy thẳng sang Google Flow / Gemini Web miễn phí hoặc tạo trực tiếp bằng API Key.
            </p>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="studio-badge px-3 py-1 text-xs font-mono font-semibold">
                  Tỉ lệ: {result.aspect_ratio}
                </span>
                <span className="studio-badge px-3 py-1 text-xs font-mono font-semibold flex items-center gap-1.5">
                  <span
                    className="w-3 h-3 rounded-sm border"
                    style={{ backgroundColor: result.bg_color, borderColor: 'var(--ux-line-2)' }}
                  />
                  Nền: {result.bg_color}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => pushMetaToRig(false)}
                  className="studio-btn-secondary px-3 py-1.5 text-xs flex items-center gap-1.5"
                >
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden={true} /> Nối sang Tách Chi
                </button>
                <button
                  onClick={() => handleCopy(result.prompt)}
                  className="studio-btn-secondary px-3.5 py-1.5 text-xs flex items-center gap-1.5"
                >
                  {copied ? <Check className="w-3.5 h-3.5" style={{ color: 'var(--ux-mint)' }} /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? 'Đã copy!' : 'Copy Prompt'}
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="studio-label uppercase tracking-wider text-[11px]">Prompt chính</div>
              <pre
                className="studio-card-soft whitespace-pre-wrap text-xs sm:text-[13px] leading-relaxed p-4 font-mono select-all"
                style={{ color: 'var(--ux-ink)' }}
              >
                {result.prompt}
              </pre>
            </div>

            <div className="space-y-1.5">
              <div className="studio-label uppercase tracking-wider text-[11px]">Negative / Cần tránh</div>
              <div className="studio-card-soft text-xs p-3 font-mono studio-muted">
                {result.negative_notes}
              </div>
            </div>

            <div
              className="rounded-2xl p-4 border space-y-2"
              style={{
                background: 'var(--ux-accent-soft)',
                borderColor: 'color-mix(in srgb, var(--ux-accent) 30%, transparent)',
              }}
            >
              <div className="text-xs font-bold studio-accent-text uppercase tracking-wider">
                Checklist quy trình
              </div>
              <ul className="space-y-1.5 text-xs leading-relaxed list-disc list-inside" style={{ color: 'var(--ux-ink)' }}>
                {result.checklist.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>

            {/* Optional direct Gemini API generation */}
            <div className="pt-3 border-t space-y-3" style={{ borderColor: 'var(--ux-line)' }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs studio-muted">
                  Tạo ảnh trực tiếp qua Gemini API{' '}
                  <strong style={{ color: geminiApiKey ? 'var(--ux-mint)' : 'var(--ux-warn)' }}>
                    ({geminiApiKey ? 'Đã có Key' : 'Chưa có Key'})
                  </strong>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    className="studio-input px-2.5 py-1.5 text-[11px] font-mono w-44"
                    value={geminiModel}
                    onChange={(e) => setGeminiModel(e.target.value)}
                    title="Tên model Imagen/Gemini"
                  />
                  <button
                    onClick={handleGenerateViaGemini}
                    disabled={generatingImg || !geminiApiKey}
                    className="studio-btn-primary px-3.5 py-1.5 text-xs flex items-center gap-1.5"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {generatingImg ? 'Đang tạo...' : 'Tạo ảnh ngay'}
                  </button>
                </div>
              </div>

              {generatedPreview && (
                <div className="studio-card-soft flex flex-wrap items-center gap-4 p-3.5">
                  <img
                    src={generatedPreview}
                    alt="Ảnh vừa tạo"
                    className="w-24 h-24 object-contain rounded-xl checkerboard border"
                    style={{ borderColor: 'var(--ux-line)' }}
                  />
                  <div className="space-y-2">
                    <div className="text-xs font-bold" style={{ color: 'var(--ux-mint)' }}>
                      Đã tạo ảnh thành công!
                    </div>
                    <button
                      onClick={() => onSendImageToClean(generatedPreview, req.asset_type)}
                      className="studio-btn-primary px-3.5 py-2 text-xs flex items-center gap-1.5"
                    >
                      Chuyển sang Tách Nền <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
