import { useState } from 'react';
import { Check, Copy, Sparkles, Wand2, ArrowRight, AlertCircle } from 'lucide-react';
import { api, PromptRequest, PromptResponse, toDataUrl } from '../api/client';

interface Props {
  geminiApiKey: string;
  onSendImageToClean: (dataUrl: string, name: string) => void;
}

const GOTHIC_TYPES = [
  { id: 'enemy_modular_6', label: 'Quái Combat (6 lớp chi A-pose)' },
  { id: 'character_modular_5', label: 'Nhân vật / Đồng hành (5 lớp)' },
  { id: 'overworld_5dir', label: 'Overworld 5 hướng (1×5 -> 8-Dir)' },
  { id: 'portrait_1x1', label: 'Chân dung (Portrait 1:1)' },
  { id: 'item_icon_1x1', label: 'Icon Vật phẩm (nền đen #0b0b0d)' },
  { id: 'ui_9patch', label: 'Khung UI 9-Patch (Sắt rỉ / Da thuộc)' },
];

export default function PromptStudio({ geminiApiKey, onSendImageToClean }: Props) {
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
  const [error, setError] = useState<string | null>(null);

  const [generatingImg, setGeneratingImg] = useState(false);
  const [generatedPreview, setGeneratedPreview] = useState<string | null>(null);
  const [geminiModel, setGeminiModel] = useState('imagen-3.0-generate-002');

  const handleGeneratePrompt = async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await api.generatePrompt(req);
      setResult(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const handleGenerateViaGemini = async () => {
    if (!geminiApiKey.trim()) {
      setError('Chưa nhập Gemini API Key (mở Tab 5: Cài Đặt để lưu key vào trình duyệt).');
      return;
    }
    const activePrompt = result?.prompt ?? (await api.generatePrompt(req)).prompt;
    if (!result) {
      const fresh = await api.generatePrompt(req);
      setResult(fresh);
    }
    setError(null);
    setGeneratingImg(true);
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        geminiModel,
      )}:predict?key=${encodeURIComponent(geminiApiKey.trim())}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instances: [{ prompt: activePrompt }],
          parameters: {
            sampleCount: 1,
            aspectRatio: result?.aspect_ratio || '3:4',
          },
        }),
      });
      if (!res.ok) {
        const txt = await res.text();
        throw new Error(`Gemini API HTTP ${res.status}: ${txt.slice(0, 260)}`);
      }
      const data = await res.json();
      const b64 = data?.predictions?.[0]?.bytesBase64Encoded;
      if (!b64) throw new Error('Gemini không trả về ảnh (bytesBase64Encoded rỗng).');
      setGeneratedPreview(toDataUrl(b64));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setGeneratingImg(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 h-full">
      {/* Left Config */}
      <div className="lg:col-span-5 studio-panel rounded-lg p-4 space-y-4 overflow-y-auto">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wider text-[#b58938] mb-2">
            Chọn Quy Trình Prompt
          </h2>
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => setReq({ ...req, pipeline: 'vet_nut_gothic' })}
              className={`px-3 py-2 rounded-md text-xs font-medium border transition ${
                req.pipeline === 'vet_nut_gothic'
                  ? 'bg-[#b58938]/20 border-[#b58938] text-[#e5e0d8]'
                  : 'bg-[#0f0f13] border-[#2b2932] text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Vết Nứt 1000 Năm
              <div className="text-[10px] opacity-75">Gothic Oil & Ink</div>
            </button>
            <button
              onClick={() => setReq({ ...req, pipeline: 'nb3_pixel' })}
              className={`px-3 py-2 rounded-md text-xs font-medium border transition ${
                req.pipeline === 'nb3_pixel'
                  ? 'bg-[#b58938]/20 border-[#b58938] text-[#e5e0d8]'
                  : 'bg-[#0f0f13] border-[#2b2932] text-zinc-400 hover:text-zinc-200'
              }`}
            >
              NB3 Pixel Craft
              <div className="text-[10px] opacity-75">Sprite 2×4 / 8-Dir</div>
            </button>
          </div>
        </div>

        {req.pipeline === 'vet_nut_gothic' ? (
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Loại Asset</label>
            <select
              className="studio-input w-full px-3 py-2 text-sm"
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
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Archetype</label>
              <select
                className="studio-input w-full px-2.5 py-2 text-xs"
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
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Góc nhìn</label>
              <select
                className="studio-input w-full px-2.5 py-2 text-xs"
                value={req.perspective}
                onChange={(e) =>
                  setReq({ ...req, perspective: e.target.value as PromptRequest['perspective'] })
                }
              >
                <option value="iso8">iso8 (8 hướng)</option>
                <option value="topdown4">topdown4 (4 hướng)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Bước NB3</label>
              <select
                className="studio-input w-full px-2.5 py-2 text-xs"
                value={req.nb3_step}
                onChange={(e) =>
                  setReq({ ...req, nb3_step: e.target.value as PromptRequest['nb3_step'] })
                }
              >
                <option value="ref1_character">Bước 1: Tạo ref1 (1:1)</option>
                <option value="single_shot_2x4">Bước 2: Đóng khung 2×4 (8 frame)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Hướng (Direction)</label>
              <select
                className="studio-input w-full px-2.5 py-2 text-xs"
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
            <div className="col-span-2">
              <label className="block text-xs text-zinc-400 mb-1">Phong cách gốc (Starter)</label>
              <select
                className="studio-input w-full px-2.5 py-2 text-xs"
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

        <div>
          <label className="block text-xs text-zinc-400 mb-1">Mô tả nhân vật / quái vật / vật phẩm</label>
          <textarea
            rows={3}
            className="studio-input w-full px-3 py-2 text-sm resize-none"
            value={req.subject}
            onChange={(e) => setReq({ ...req, subject: e.target.value })}
            placeholder="Ví dụ: Lính Gác Cổng cầm rìu gỉ, mặc giáp sắt rỉ sét, đèn lồng trên vai..."
          />
        </div>

        <div>
          <label className="block text-xs text-zinc-400 mb-1">Trang bị / Vũ khí / Chi tiết phụ</label>
          <input
            type="text"
            className="studio-input w-full px-3 py-2 text-sm"
            value={req.gear}
            onChange={(e) => setReq({ ...req, gear: e.target.value })}
            placeholder="rìu chiến 2 tay, áo choàng rách..."
          />
        </div>

        <div>
          <label className="block text-xs text-zinc-400 mb-1">Bảng màu chủ đạo (Palette)</label>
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
          className="w-full py-2.5 rounded-md bg-[#b58938] hover:bg-[#c99b44] text-[#0b0b0d] font-semibold text-sm flex items-center justify-center gap-2 transition disabled:opacity-50"
        >
          <Wand2 className="w-4 h-4" />
          {loading ? 'Đang tạo prompt...' : 'Tạo Prompt Chuẩn Quy Trình'}
        </button>

        {error && (
          <div className="p-2.5 rounded bg-red-950/60 border border-red-800 text-red-200 text-xs flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* Right Output */}
      <div className="lg:col-span-7 studio-panel rounded-lg p-4 flex flex-col gap-4 overflow-y-auto">
        {!result ? (
          <div className="flex-1 flex flex-col items-center justify-center text-zinc-500 gap-2 py-12">
            <Sparkles className="w-10 h-10 opacity-40" />
            <p className="text-sm">Điền thông tin bên trái và bấm <strong className="text-zinc-300">Tạo Prompt Chuẩn Quy Trình</strong>.</p>
            <p className="text-xs">Copy sang Google Flow / Gemini Web / Nano Banana 3 miễn phí — hoặc tạo trực tiếp bằng API Key.</p>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-1 rounded text-xs font-mono bg-[#0d0d11] border border-[#322f3a] text-[#b58938]">
                  Tỉ lệ: {result.aspect_ratio}
                </span>
                <span className="px-2.5 py-1 rounded text-xs font-mono bg-[#0d0d11] border border-[#322f3a] flex items-center gap-1.5">
                  <span
                    className="w-3 h-3 rounded-sm border border-white/30 inline-block"
                    style={{ backgroundColor: result.bg_color }}
                  />
                  Nền: {result.bg_color}
                </span>
              </div>
              <button
                onClick={() => handleCopy(result.prompt)}
                className="px-3 py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-xs font-medium flex items-center gap-1.5 transition"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Đã Copy!' : 'Copy Prompt'}
              </button>
            </div>

            <div>
              <div className="text-xs font-semibold text-zinc-400 mb-1">PROMPT CHÍNH</div>
              <pre className="whitespace-pre-wrap text-xs leading-relaxed bg-[#0d0d11] border border-[#2b2932] rounded-md p-3 text-[#e5e0d8] font-mono select-all">
                {result.prompt}
              </pre>
            </div>

            <div>
              <div className="text-xs font-semibold text-zinc-400 mb-1">NEGATIVE / CẦN TRÁNH</div>
              <div className="text-xs bg-[#0d0d11] border border-[#2b2932] rounded-md p-2.5 text-zinc-400 font-mono">
                {result.negative_notes}
              </div>
            </div>

            <div className="bg-[#1b1815] border border-[#4a3728] rounded-md p-3">
              <div className="text-xs font-semibold text-[#b58938] mb-1.5">CHECKLIST QUY TRÌNH</div>
              <ul className="space-y-1 text-xs text-zinc-300 list-disc list-inside">
                {result.checklist.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>

            {/* Optional direct Gemini API generation */}
            <div className="border-t border-[#2b2932] pt-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-zinc-400">
                  Tạo ảnh trực tiếp qua Gemini API{' '}
                  <span className={geminiApiKey ? 'text-emerald-400' : 'text-amber-400'}>
                    ({geminiApiKey ? 'Đã có Key' : 'Chưa có Key — cấu hình ở Tab 5'})
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    className="studio-input px-2 py-1 text-[11px] font-mono w-48"
                    value={geminiModel}
                    onChange={(e) => setGeminiModel(e.target.value)}
                    title="Tên model Imagen/Gemini"
                  />
                  <button
                    onClick={handleGenerateViaGemini}
                    disabled={generatingImg || !geminiApiKey}
                    className="px-3 py-1.5 rounded bg-emerald-700 hover:bg-emerald-600 text-xs font-medium disabled:opacity-40 flex items-center gap-1.5 transition"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {generatingImg ? 'Đang tạo ảnh...' : 'Tạo ảnh ngay'}
                  </button>
                </div>
              </div>

              {generatedPreview && (
                <div className="flex items-center gap-4 bg-[#0d0d11] p-3 rounded-md border border-[#2b2932]">
                  <img
                    src={generatedPreview}
                    alt="Generated"
                    className="w-28 h-28 object-contain rounded border border-white/10 checkerboard"
                  />
                  <div className="space-y-2">
                    <div className="text-xs text-emerald-400 font-medium">Đã tạo ảnh thành công!</div>
                    <button
                      onClick={() => onSendImageToClean(generatedPreview, req.asset_type)}
                      className="px-3 py-1.5 rounded bg-[#b58938] hover:bg-[#c99b44] text-[#0b0b0d] font-semibold text-xs flex items-center gap-1.5"
                    >
                      Chuyển sang Tách Nền & Xóa Logo <ArrowRight className="w-3.5 h-3.5" />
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
