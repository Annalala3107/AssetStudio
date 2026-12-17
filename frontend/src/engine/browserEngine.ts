import JSZip from 'jszip';
import type {
  AutoSegmentResponse,
  ImageResponse,
  PromptRequest,
  PromptResponse,
  RigExportFileEntry,
  RigExportResponse,
  RigExtraMeta,
  RigPresetId,
  SpriteSheetResponse,
  StumpStyle,
} from '../api/client';

const GOTHIC_STYLE_SUFFIX =
  'Dark oil-painted 2D gothic survival horror RPG art style (Fear & Hunger inspired), ' +
  'heavy hand-drawn black ink crosshatching, grim desaturated industrial gaslamp aesthetic, ' +
  'gritty textured shading, muted palette (#0b0b0d shadow black, #4a3728 rusted iron/wood, ' +
  '#e5e0d8 bone white, #8a1c1c dried blood, #b58938 tarnished brass), dim cold rim light.';

const NB3_ARCHETYPES: Record<
  string,
  { grid_2x4: string; proportions: string; face_budget: string }
> = {
  chibi_32: {
    grid_2x4: '104x78 (4:3 2K)',
    proportions: '~1.8-head ultra-cute chibi (~23-26 virtual pixel blocks tall, head ~11 blocks wide)',
    face_budget: 'Clean 1x2 vertical dark pixel eyes + tiny 1px cheek blush only. NO white sclera, NO eyebrows, NO mouth.',
  },
  cozy_48: {
    grid_2x4: '140x105 (4:3 2K)',
    proportions: '~2.2-head cozy indie RPG (~34-37 virtual pixel blocks tall, head ~13 blocks wide)',
    face_budget: 'Clean 1x2 vertical dark pixel eyes (+ optional 1px blush). NO white sclera, NO thick eyebrows, NO cartoon mouth.',
  },
  studio_64: {
    grid_2x4: '180x135 (4:3 2K)',
    proportions: '~2.7-head lush studio RPG (~54-59 virtual pixel blocks tall, head ~17-19 blocks wide)',
    face_budget:
      'Expressive jewel 2x3 colored anime pixel eyes (dark top lash + colored iris + crisp 1px white specular catchlight) framed by cheek side-locks, soft colored closed 1px outline; ZERO cartoon mouth line, ZERO heavy eyebrows, NEVER simplify to 1x2 dot eyes.',
  },
  heroic_128: {
    grid_2x4: '256x144 (16:9 2K split h0+h1)',
    proportions: '~3.7-head tall heroic HD tactical pixel (~86-90 virtual pixel blocks tall, head ~21 blocks wide)',
    face_budget: 'Clean HD pixel anime eyes, delicate eyebrows, and subtle composed mouth; crisp armor/garment folds.',
  },
};

const DIR_DESCRIPTIONS: Record<string, string> = {
  S: 'facing straight down toward viewer (South front view)',
  SE: 'facing diagonal down-right (South-East 3/4 front view)',
  E: 'pure side profile facing right (East)',
  NE: 'back 3/4 view facing diagonal up-right (North-East) — BACK VIEW ONLY: back of hair & clothing, ZERO eyes or face',
  N: 'full back view facing straight away (North) — BACK VIEW ONLY: back of hair & clothing, ZERO eyes or face',
};

const PRESET_LAYERS: Record<RigPresetId, string[]> = {
  enemy_6: ['head', 'torso', 'left_arm', 'right_arm', 'left_leg', 'right_leg', 'weapon'],
  character_5: ['body', 'left_arm', 'right_arm', 'left_leg', 'right_leg'],
  party_back_5: ['body', 'left_arm', 'right_arm', 'left_leg', 'right_leg'],
};

const PART_COLORS: Record<string, [number, number, number]> = {
  head: [245, 158, 11],
  torso: [59, 130, 246],
  body: [59, 130, 246],
  left_arm: [16, 185, 129],
  right_arm: [239, 68, 68],
  left_leg: [168, 85, 247],
  right_leg: [236, 72, 153],
  weapon: [14, 165, 233],
};

function stripDataUrlLocal(src: string): string {
  const idx = src.indexOf(',');
  return src.startsWith('data:') && idx >= 0 ? src.slice(idx + 1) : src;
}

function loadImgFromB64(b64: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không thể giải mã ảnh.'));
    img.src = b64.startsWith('data:') ? b64 : `data:image/png;base64,${b64}`;
  });
}

function canvasToB64(canvas: HTMLCanvasElement): string {
  return stripDataUrlLocal(canvas.toDataURL('image/png'));
}

function b64ToBlob(b64: string): Blob {
  const raw = stripDataUrlLocal(b64);
  const bin = atob(raw);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Blob([bytes], { type: 'image/png' });
}

function blobToB64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(stripDataUrlLocal(String(reader.result)));
    reader.onerror = () => reject(new Error('Không thể chuyển Blob sang base64.'));
    reader.readAsDataURL(blob);
  });
}

function hexToRgb(keyHex: string): [number, number, number] {
  let cleaned = keyHex.trim().replace(/^#/, '');
  if (cleaned.length === 3) {
    cleaned = cleaned
      .split('')
      .map((c) => c + c)
      .join('');
  }
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    throw new Error(`Mã màu không hợp lệ: ${keyHex}`);
  }
  return [
    parseInt(cleaned.slice(0, 2), 16),
    parseInt(cleaned.slice(2, 4), 16),
    parseInt(cleaned.slice(4, 6), 16),
  ];
}

function sanitizeName(name: string): string {
  return name.trim().replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'unnamed_rig';
}

function titleCase(slug: string): string {
  return slug
    .split('_')
    .filter(Boolean)
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join(' ');
}

// ---------- 1. Prompt Generation ----------

export function browserGeneratePrompt(req: PromptRequest): PromptResponse {
  const subject = (req.subject || 'Gate Guard with rusted halberd and iron shoulder lantern').trim();
  const extraParts: string[] = [];
  if (req.gear.trim()) extraParts.push(`Equipment / Weapons / Props: ${req.gear.trim()}.`);
  if (req.palette.trim()) extraParts.push(`Signature palette: ${req.palette.trim()}.`);
  const extraBlock = extraParts.join(' ');

  if (req.pipeline === 'nb3_pixel') {
    const arch = NB3_ARCHETYPES[req.archetype] || NB3_ARCHETYPES.studio_64;
    const dirText = DIR_DESCRIPTIONS[req.direction] || DIR_DESCRIPTIONS.SE;
    const isBack = req.direction === 'N' || req.direction === 'NE';
    const backRule = isBack
      ? 'BACK VIEW ONLY — strictly back of hair, cloak, and outfit, ZERO eyes, ZERO face features.'
      : arch.face_budget;
    const camText =
      req.perspective === 'iso8'
        ? '2:1 isometric 3/4 perspective'
        : 'classic 3/4 top-down RPG perspective';

    if (req.nb3_step === 'single_shot_2x4') {
      const aspectRatio = req.archetype === 'heroic_128' ? '16:9' : '4:3';
      const layoutDesc =
        req.archetype === 'heroic_128'
          ? '1x4 horizontal strip (half-cycle h0/h1)'
          : '2x4 grid (8 animation frames total, 2 rows x 4 columns)';
      return {
        pipeline: req.pipeline,
        prompt:
          `Stamp the EXACT pixel-art character from Image 1 onto the CC0 2-Bone IK mannequin pose sheet in Image 2. ` +
          `Output layout: ${layoutDesc}, grid density ${arch.grid_2x4}. ` +
          `Subject: ${subject}. ${extraBlock} ` +
          `Camera & Direction: ${camText}, ${dirText}. ` +
          `Proportions: ${arch.proportions}. Face rule: ${backRule} ` +
          `Follow every limb pose and natural living-spine 2px walk bob of Image 2 faithfully; keep planted feet grounded on baseline. ` +
          `1px closed dark colored outline, 3-4 flat shading tones per material, crisp hard-edged square virtual pixel blocks. ` +
          `100% flat solid pure magenta (#FF00FF) background. ZERO ground shadow, ZERO anti-aliasing, ZERO blur, ZERO text, ZERO grid lines.`,
        negative_notes:
          'anti-aliasing, blurry pixels, drop shadow, white halo, extra limbs, text, watermark, grid borders, cartoon mouth on chibi/cozy/studio_64',
        aspect_ratio: aspectRatio,
        bg_color: '#FF00FF',
        checklist: [
          `Đính kèm Image 1 = ref1 nhân vật đã chốt, Image 2 = mannequin ref2 (${req.direction}).`,
          `Chọn tỉ lệ ${aspectRatio} — 2K (để đạt luật >= 10x pixel ảo).`,
          'Pilot Gate: test 1 hướng chuẩn (SE cho iso8 / S cho topdown4) trước khi chạy hàng loạt.',
          'Sau khi tải ảnh về -> đưa vào Tab 2 (Chroma Key #FF00FF) -> Tab 4 (Sprite Sheet & Auto-Mirror).',
        ],
      };
    }

    return {
      pipeline: req.pipeline,
      prompt:
        `Pure 2D retro pixel-art game character sprite (${req.style_hint || 'Western Fantasy'}), crisp 1:1 hard-edged pixel blocks ` +
        `on a 100% flat solid pure magenta (#FF00FF) background. ZERO anti-aliasing, ZERO blur, ` +
        `ZERO gradients, ZERO drop shadow, ZERO background props, ZERO text or labels.\n\n` +
        `Character: ${subject}. ${extraBlock}\n` +
        `Camera: ${camText}, ${dirText}.\n` +
        `Proportions: ${arch.proportions}.\n` +
        `Face rule: ${backRule}\n` +
        `Pixel craft: 1px closed dark colored outline (never noisy dotted black), 3-4 flat shading tones per material, consistent top-left key light, instantly readable silhouette.`,
      negative_notes:
        'anti-aliasing, blurry pixels, drop shadow, white halo, extra limbs, text, watermark, grid borders, cartoon mouth on chibi/cozy/studio_64',
      aspect_ratio: '1:1',
      bg_color: '#FF00FF',
      checklist: [
        'Nếu có starter card của nb3-pixel-character-craft, đính kèm làm Image 1 để giữ mật độ pixel chuẩn.',
        'Tỉ lệ 1:1 — 1K. Duyệt thiết kế ref1 xong mới qua bước tạo chu kỳ 2x4.',
        'Tắt/bật quy tắc Back-View tự động khi chọn hướng N hoặc NE.',
      ],
    };
  }

  let bgColor = '#FF00FF';
  let aspectRatio = '3:4';
  let prompt = '';
  let checklist: string[] = [];

  if (req.asset_type === 'enemy_modular_6') {
    prompt =
      `Full-body front-facing 2D gothic RPG combat enemy illustration prepared for 6-layer modular limb slicing ` +
      `(head, torso, left_arm, right_arm, left_leg, right_leg + weapon). ` +
      `Clear A-pose silhouette: arms held slightly OUT and away from the torso, distinct gap between both legs, ` +
      `clear neck separation beneath head, no overlapping cape covering the arms or legs. ` +
      `Subject: ${subject}. ${extraBlock} ` +
      `Centered full figure from head to boots with generous margin on all four sides, strictly NO ground shadow, ` +
      `NO ambient occlusion on background, NO text, NO numbers, NO UI frames, NO watermark. ` +
      `Solid flat pure chroma key magenta background #FF00FF. ${GOTHIC_STYLE_SUFFIX} Aspect ratio 3:4.`;
    checklist = [
      'Đảm bảo A-pose: hai tay hơi dang khỏi thân, hai chân tách rõ để Tab 3 cắt 6 chi dễ nhất.',
      'Sau khi tạo ảnh: Tab 2 (Xóa ngôi sao Gemini + Tách nền #FF00FF hoặc AI) -> Tab 3 (Auto-Segment & xuất 6 PNG cùng canvas + .tres).',
      'Nếu quái cầm vũ khí 2 tay, dùng cọ vẽ layer "weapon" riêng trong Tab 3.',
    ];
  } else if (req.asset_type === 'character_modular_5') {
    prompt =
      `Full-body 2D gothic survival horror RPG character stance prepared for 5-layer modular slicing ` +
      `(body, left_arm, right_arm, left_leg, right_leg for injury and prosthetic limb swapping). ` +
      `Clear separation between arms, torso, and both legs, visible shoulders and hips, no heavy cloak hiding joints. ` +
      `Subject: ${subject}. ${extraBlock} ` +
      `3/4 rear-left or front-3/4 combat stance, full body visible with margin, NO ground shadow, NO text, NO watermark. ` +
      `Solid flat pure chroma key magenta background #FF00FF. ${GOTHIC_STYLE_SUFFIX} Aspect ratio 3:4.`;
    checklist = [
      'Tách rõ khớp vai và hông để phục vụ hệ thống thương tật & chi giả của Lognn.',
      'Trong Tab 3 chọn preset "Nhân vật / Đồng hành (5 lớp)".',
    ];
  } else if (req.asset_type === 'overworld_5dir') {
    aspectRatio = '21:9';
    prompt =
      `2D top-down 3/4 RPG character sprite sheet arranged in 1 horizontal row of 5 strictly isolated identical-scale ` +
      `standing idle poses with wide magenta space between each pose (NO grid lines, NO ground shadows, NO text). ` +
      `Left to right: (1) South front, (2) South-East 3/4 front, (3) East right side profile, ` +
      `(4) North-East 3/4 back (ZERO eyes/face), (5) North full back (ZERO eyes/face). ` +
      `Subject: ${subject} (1:2.2 chibi-proportioned grim survivor). ${extraBlock} ` +
      `Solid flat pure chroma key magenta background #FF00FF. ${GOTHIC_STYLE_SUFFIX} Aspect ratio 21:9.`;
    checklist = ['Tải ảnh về -> Tab 4 -> chọn lưới 1×5 -> bật Mirror "5-Dir → 8-Dir" để tự tạo đủ 8 hướng.'];
  } else if (req.asset_type === 'portrait_1x1') {
    aspectRatio = '1:1';
    prompt =
      `Close-up chest-up character portrait, centered facing slightly left, clean dark ink silhouette. ` +
      `Subject: ${subject}. ${extraBlock} No background scenery, no text, no watermark. ` +
      `Solid flat pure chroma key magenta background #FF00FF. ${GOTHIC_STYLE_SUFFIX} Aspect ratio 1:1.`;
    checklist = ['Tách nền bằng Tab 2 (Chroma Key #FF00FF hoặc AI) rồi xuất về assets/portraits/.'];
  } else if (req.asset_type === 'item_icon_1x1') {
    bgColor = '#0b0b0d';
    aspectRatio = '1:1';
    prompt =
      `Single gothic survival horror RPG inventory icon, angled 45 degrees centered with clean margin. ` +
      `Item: ${subject}. ${extraBlock} NO text, NO numbers, NO border frame, NO hands holding it, NO watermark. ` +
      `Solid flat matte pitch black background #0b0b0d. ${GOTHIC_STYLE_SUFFIX} Aspect ratio 1:1.`;
    checklist = [
      'Quy ước Icon vật phẩm dùng nền đen #0b0b0d để giữ độ tương phản kim loại/máu khô.',
      'Có thể tách nền bằng AI (Tab 2) nếu cần dùng đè lên khung 9-Patch.',
    ];
  } else if (req.asset_type === 'map_style_seed') {
    bgColor = '#0b0b0d';
    aspectRatio = '16:9';
    prompt =
      `2D top-down 3/4 grimdark oil-painted RPG environment mood & color style seed establishing the visual tone of a floor/biome. ` +
      `Environment theme: ${subject}. ${extraBlock} ` +
      `Rich architectural atmosphere, cold gaslamp bounce lighting, subtle volumetric haze, wet stone/iron surface texture reference. ` +
      `Strictly NO characters, NO monsters, NO UI overlays, NO HUD bars, NO text, NO labels, NO watermark. ` +
      `${GOTHIC_STYLE_SUFFIX} Aspect ratio 16:9.`;
    checklist = [
      'Dùng ảnh Style Seed làm tham chiếu màu (Style Reference) cho toàn bộ các bước sinh Base Ground, Terrain và Prop Sheet của cùng 1 tầng.',
      'Kiểm tra chắc chắn không lẫn nhân vật, chữ hoặc khung UI trong ảnh.',
    ];
  } else if (req.asset_type === 'map_base_ground') {
    bgColor = '#0b0b0d';
    aspectRatio = '1:1';
    prompt =
      `Flat 90-degree orthographic top-down seamless tileable ground surface texture for a 2D gothic RPG floor. ` +
      `Surface material: ${subject}. ${extraBlock} ` +
      `Uniform even neutral top-down lighting across the entire canvas so opposite edges tile cleanly without visible seams or vignette. ` +
      `Strictly NO walls, NO standing props, NO obstacles, NO pillars, NO debris piles, NO characters, NO directional drop shadows, NO UI, NO text. ` +
      `${GOTHIC_STYLE_SUFFIX} Aspect ratio 1:1.`;
    checklist = [
      'Đưa ảnh vào Map Studio → Phác Thảo Map → bấm "Kiểm tra Seamless (Offset 50%)" để soi đường nối.',
      'Sau khi ưng ý, dùng ảnh này làm nền vẽ nét màu Đỏ / Xanh dương / Vàng-Đen cho Bước 2.',
    ];
  } else if (req.asset_type === 'map_static_terrain') {
    bgColor = '#0b0b0d';
    aspectRatio = '1:1';
    prompt =
      `Transform the attached color-coded floor sketch image into a finished flat top-down 2D gothic RPG static terrain map while preserving the EXACT spatial layout and proportions of every colored zone. ` +
      `Theme & terrain details: ${subject}. ${extraBlock} ` +
      `Color-zone translation: RED (#FF0000) zones = walkable main pathways, cracked concrete/stone floor, rusted steel walkways and bridges; ` +
      `BLUE (#0044FF) zones = sunken black oil trenches, stagnant dark canals, or deep chasm voids below floor level; ` +
      `YELLOW (#FFD000) / BLACK (#000000) zones = low broken masonry wall foundations, curbs, and fixed structural border footings only. ` +
      `STRICT NEGATIVE RULES: ZERO standing buildings, ZERO tall walls, ZERO vertical props, ZERO furniture, ZERO doors/crates/barrels, ZERO characters, ZERO directional cast shadows, ZERO colored guide lines remaining, ZERO text, ZERO UI. ` +
      `${GOTHIC_STYLE_SUFFIX} Aspect ratio 1:1.`;
    checklist = [
      'Xuất ảnh sketch_for_ai.png từ Map Studio → Phác Thảo Map (không chứa lưới, Player Ghost hay ghim Logic).',
      'Có thể dùng nút "Tạo Prompt Bước 2" trong Phác Thảo Map để tự sinh prompt khớp đúng các màu đã vẽ.',
    ];
  } else if (req.asset_type === 'map_prop_sheet') {
    bgColor = '#FF00FF';
    aspectRatio = '1:1';
    prompt =
      `Isolated modular 2D top-down 3/4 gothic RPG structures, architectural pieces, and obstacle props neatly arranged in a spaced sheet layout with wide separation and ZERO overlap between objects. ` +
      `Props to include: ${subject}. ${extraBlock} ` +
      `Consistent top-left dim gaslamp lighting and matching grimdark oil-painted perspective matching the floor style seed. ` +
      `100% flat solid pure chroma key magenta background (#FF00FF). ` +
      `Strictly NO ground drop shadows, NO ambient occlusion bleeding onto background, NO magenta edge spill or pink halo, NO grid lines, NO boxes, NO text, NO labels, NO numbers, NO characters. ` +
      `${GOTHIC_STYLE_SUFFIX} Aspect ratio 1:1.`;
    checklist = [
      'Tải ảnh về → mở Map Studio → Cắt Prop Sheet (Tự Động) để đục nền #FF00FF, đồng bộ tông màu và tự đóng khung từng Prop.',
      'Chuyển toàn bộ Prop đã cắt sang Tab con 3 (Rig Prop) để gắn Y-Sort, Shadow, Collision, Occluder và Normal Map.',
    ];
  } else if (req.asset_type === 'map_ground_decals') {
    bgColor = '#FF00FF';
    aspectRatio = '1:1';
    prompt =
      `Collection of flat 90-degree orthographic top-down ground decal overlays for a 2D gothic RPG floor (surface cracks, dark oil puddles, dried blood splatters, scattered rusted debris, soot scorch marks, torn scraps), neatly spaced with ZERO overlap on a flat sheet. ` +
      `Decal theme: ${subject}. ${extraBlock} ` +
      `100% flat solid pure chroma key magenta background (#FF00FF). ` +
      `Strictly flat ground-plane decals only: NO vertical objects, NO drop shadows cast onto magenta, NO magenta spill, NO grid borders, NO text, NO labels, NO watermark. ` +
      `${GOTHIC_STYLE_SUFFIX} Aspect ratio 1:1.`;
    checklist = [
      'Dùng Map Studio → Cắt Prop Sheet (Tự Động) → bấm "Tải ZIP tất cả PNG (Decals)" để lấy trọn bộ decal không cần gắn Rig.',
    ];
  } else if (req.asset_type === 'tile_seamless_ground') {
    bgColor = '#0b0b0d';
    aspectRatio = '1:1';
    prompt =
      `Flat 90-degree orthographic top-down seamless tileable floor texture (4-edge seamless wrap) for a 2D gothic RPG TileMapLayer. ` +
      `Floor material: ${subject}. ${extraBlock} ` +
      `Balanced brick/plate texel density (~2 brick rows per 64px tile at final game scale) with heavy hand-drawn black ink outlines (#0b0b0d) matching Map 0 oil-painted comic-noir style. ` +
      `Uniform even flat top-down lighting across the entire canvas with zero vignette so edges repeat cleanly without visible seams. ` +
      `Strictly keep bold black ink outlines (do NOT omit ink linework). ZERO walls, ZERO props, ZERO debris piles, ZERO characters, ZERO directional cast shadows, ZERO text or UI. ` +
      `${GOTHIC_STYLE_SUFFIX} Aspect ratio 1:1.`;
    checklist = [
      'Đưa ảnh vào Map Studio → Tileset Studio → Công cụ 1 (Cắt Sàn Chống Lặp).',
      'Bật Bóng Nhân Vật 64×96px và chỉnh Source Scale sao cho 1 ô 64px chứa khoảng 2 hàng gạch trước khi cắt.',
    ];
  } else if (req.asset_type === 'tile_seamless_terrain') {
    bgColor = '#0b0b0d';
    aspectRatio = '1:1';
    prompt =
      `Flat 90-degree orthographic top-down seamless tileable material texture (4-edge seamless wrap) designed for a 47-tile Blob Auto-Tile generator. ` +
      `Material: ${subject} (e.g., matte-gloss black industrial oil sludge, stagnant dark pit liquid, or cracked weathered cobblestone path). ${extraBlock} ` +
      `Uniform even top-down lighting, subtle painterly texture density with heavy hand-drawn black ink crosshatching and crisp dark ink linework matching Map 0 style. ` +
      `Strictly keep bold black ink outlines. ZERO outer border frame, ZERO drop shadows, ZERO walls, ZERO props, ZERO characters, ZERO text or grid lines. ` +
      `${GOTHIC_STYLE_SUFFIX} Aspect ratio 1:1.`;
    checklist = [
      'Đưa ảnh vào Map Studio → Tileset Studio → Công cụ 2 (Sinh Auto-Tile 47 Ô Nét Mực).',
      'Chọn đúng vai trò: Path (không Physics/Occlusion), Pit (Physics Layer 5, tắt Occlusion), hoặc Solid (bật cả 2).',
    ];
  } else if (req.asset_type === 'tile_wall_oblique') {
    bgColor = '#0b0b0d';
    aspectRatio = '1:1';
    prompt =
      `2D gothic RPG modular wall tileset source texture clearly split into TWO equal horizontal bands (100% straight front-facing oblique view, 0-degree flat front, strictly NO isometric or angled perspective). ` +
      `TOP HALF (50% height): flat top-down view of the thick broken stone/concrete wall top cap with heavy black ink outlines and weathered cracks. ` +
      `BOTTOM HALF (50% height): flat straight-on vertical front wall face showing aged masonry bricks, rusted patches, iron stains, and vertical mortar seams — seamless horizontally left-to-right. ` +
      `Wall material theme: ${subject}. ${extraBlock} ` +
      `Heavy hand-drawn black ink outlines and gritty crosshatching (Darkest Dungeon / Fear & Hunger / Map 0 oil-painted aesthetic). ` +
      `Uniform even lighting, NO characters, NO doors/windows/props blocking the middle, NO text, NO UI, NO diagonal perspective. ` +
      `${GOTHIC_STYLE_SUFFIX} Aspect ratio 1:1.`;
    checklist = [
      'Đưa ảnh vào Map Studio → Tileset Studio → Công cụ 3 (Ghép Tường Mặt Đứng 2 Tầng) ở chế độ 1 ảnh gộp và kéo đường cắt giữa.',
      'Hoặc nạp riêng ảnh Nắp Tường (64px) và Mặt Tường Đứng (64px) để xuất bộ 8×2 ô chuẩn y_sort_origin = 20.',
    ];
  } else {
    aspectRatio = '1:1';
    prompt =
      `Single symmetrical ornate square 9-patch (NinePatchRect) RPG UI panel border frame made of rusted iron rivets, ` +
      `dark tarnished brass corners, and cracked worn gothic leather. ${subject}. ${extraBlock} ` +
      `Flat straight-on orthographic front view, perfectly horizontal and vertical edges suitable for 9-slice scaling. ` +
      `Empty hollow center and outer background both filled with solid flat pure chroma key magenta #FF00FF. ` +
      `NO text, NO labels, NO icons inside frame, NO drop shadow. ${GOTHIC_STYLE_SUFFIX} Aspect ratio 1:1.`;
    checklist = [
      'Dùng Tab 2 Chroma Key #FF00FF để đục rỗng cả phần giữa và viền ngoài.',
      'Kéo vào Godot -> NinePatchRect -> đặt Patch Margin trái/phải/trên/dưới để bọc Hộp Lệnh & Thanh Máu.',
    ];
  }

  return {
    pipeline: req.pipeline,
    prompt,
    negative_notes:
      'text, watermark, logo, UI frame, drop shadow on ground, blurry soft focus, bright neon sci-fi colors, cropped feet or head, overlapping arms across chest',
    aspect_ratio: aspectRatio,
    bg_color: bgColor,
    checklist,
  };
}

// ---------- 2. Browser AI Background Removal ----------

export async function browserRemoveBgAi(image_base64: string): Promise<ImageResponse> {
  const { removeBackground } = await import('@imgly/background-removal');
  const inputBlob = b64ToBlob(image_base64);
  const resultBlob = await removeBackground(inputBlob, {
    output: { format: 'image/png' },
  });
  const outB64 = await blobToB64(resultBlob);
  const el = await loadImgFromB64(outB64);
  return { image_base64: outB64, width: el.naturalWidth, height: el.naturalHeight };
}

// ---------- 3. Chroma Key Background Removal ----------

export async function browserRemoveBgChroma(payload: {
  image_base64: string;
  key_hex: string;
  tolerance: number;
  despill: number;
  border_flood: boolean;
}): Promise<ImageResponse> {
  const img = await loadImgFromB64(payload.image_base64);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0);

  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;
  const [kr, kg, kb] = hexToRgb(payload.key_hex);
  const tol = Math.max(0, payload.tolerance);
  const n = w * h;

  const dist = new Float32Array(n);
  const candidate = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    const o = i * 4;
    const dr = d[o] - kr;
    const dg = d[o + 1] - kg;
    const db = d[o + 2] - kb;
    const dd = Math.sqrt(dr * dr + dg * dg + db * db);
    dist[i] = dd;
    if (dd <= tol) candidate[i] = 1;
  }

  let bgMask: Uint8Array;
  if (payload.border_flood) {
    bgMask = new Uint8Array(n);
    const queue = new Int32Array(n);
    let head = 0;
    let tail = 0;
    const push = (idx: number) => {
      if (candidate[idx] && !bgMask[idx]) {
        bgMask[idx] = 1;
        queue[tail] = idx;
        tail += 1;
      }
    };
    for (let x = 0; x < w; x += 1) {
      push(x);
      push((h - 1) * w + x);
    }
    for (let y = 0; y < h; y += 1) {
      push(y * w);
      push(y * w + (w - 1));
    }
    while (head < tail) {
      const idx = queue[head];
      head += 1;
      const x = idx % w;
      const y = (idx - x) / w;
      if (x > 0) push(idx - 1);
      if (x < w - 1) push(idx + 1);
      if (y > 0) push(idx - w);
      if (y < h - 1) push(idx + w);
    }
  } else {
    bgMask = candidate;
  }

  for (let i = 0; i < n; i += 1) {
    if (bgMask[i]) d[i * 4 + 3] = 0;
  }

  const despillF = Math.min(1, Math.max(0, payload.despill));
  if (despillF > 0) {
    const softTol = tol + Math.max(25, tol * 0.65);
    const isNearBg = (idx: number, radius: number): boolean => {
      const x = idx % w;
      const y = (idx - x) / w;
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(h - 1, y + radius);
      for (let yy = y0; yy <= y1; yy += 1) {
        const rowOff = yy * w;
        for (let xx = x0; xx <= x1; xx += 1) {
          if (bgMask[rowOff + xx]) return true;
        }
      }
      return false;
    };

    const isMagenta = kr > 180 && kb > 180 && kg < 100;
    const isGreen = kg > 180 && kr < 100 && kb < 100;
    const isBlue = kb > 180 && kr < 100 && kg < 100;

    for (let i = 0; i < n; i += 1) {
      if (bgMask[i]) continue;
      if (!isNearBg(i, 2)) continue;
      const o = i * 4;
      if (isNearBg(i, 1) && dist[i] < softTol) {
        const ratio = Math.min(1, Math.max(0, (dist[i] - tol) / Math.max(softTol - tol, 1)));
        d[o + 3] = Math.round(d[o + 3] * (0.25 + 0.75 * ratio));
      }
      let r = d[o];
      let g = d[o + 1];
      let b = d[o + 2];
      if (isMagenta) {
        if ((r + b) * 0.5 - g > 15) {
          r = Math.min(r, g + (r - g) * (1 - despillF * 0.75));
          b = Math.min(b, g + (b - g) * (1 - despillF * 0.75));
        }
      } else if (isGreen) {
        const lim = Math.max(r, b);
        if (g > lim + 10) g = Math.min(g, lim + (g - lim) * (1 - despillF * 0.8));
      } else if (isBlue) {
        const lim = Math.max(r, g);
        if (b > lim + 10) b = Math.min(b, lim + (b - lim) * (1 - despillF * 0.8));
      } else {
        const k = 1 - 0.15 * despillF;
        r *= k;
        g *= k;
        b *= k;
      }
      d[o] = Math.max(0, Math.min(255, Math.round(r)));
      d[o + 1] = Math.max(0, Math.min(255, Math.round(g)));
      d[o + 2] = Math.max(0, Math.min(255, Math.round(b)));
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return { image_base64: canvasToB64(canvas), width: w, height: h };
}

// ---------- 4. Watermark Removal (Iterative Diffusion Inpaint) ----------

function diffuseInpaintRegion(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  mask: Uint8Array,
  iterations: number,
): void {
  const n = w * h;
  const rBuf = new Float32Array(n);
  const gBuf = new Float32Array(n);
  const bBuf = new Float32Array(n);
  const rNext = new Float32Array(n);
  const gNext = new Float32Array(n);
  const bNext = new Float32Array(n);

  let validR = 0;
  let validG = 0;
  let validB = 0;
  let validCnt = 0;

  for (let i = 0; i < n; i += 1) {
    const o = i * 4;
    rBuf[i] = data[o];
    gBuf[i] = data[o + 1];
    bBuf[i] = data[o + 2];
    if (!mask[i] && data[o + 3] > 10) {
      validR += data[o];
      validG += data[o + 1];
      validB += data[o + 2];
      validCnt += 1;
    }
  }

  // Seed masked pixels with mean of surrounding valid pixels
  const mr = validCnt > 0 ? validR / validCnt : 0;
  const mg = validCnt > 0 ? validG / validCnt : 0;
  const mb = validCnt > 0 ? validB / validCnt : 0;
  for (let i = 0; i < n; i += 1) {
    if (mask[i]) {
      rBuf[i] = mr;
      gBuf[i] = mg;
      bBuf[i] = mb;
    }
  }

  const iters = Math.max(8, Math.min(60, iterations));
  for (let it = 0; it < iters; it += 1) {
    rNext.set(rBuf);
    gNext.set(gBuf);
    bNext.set(bBuf);
    for (let y = 1; y < h - 1; y += 1) {
      const row = y * w;
      for (let x = 1; x < w - 1; x += 1) {
        const idx = row + x;
        if (!mask[idx]) continue;
        rNext[idx] = (rBuf[idx - 1] + rBuf[idx + 1] + rBuf[idx - w] + rBuf[idx + w]) * 0.25;
        gNext[idx] = (gBuf[idx - 1] + gBuf[idx + 1] + gBuf[idx - w] + gBuf[idx + w]) * 0.25;
        bNext[idx] = (bBuf[idx - 1] + bBuf[idx + 1] + bBuf[idx - w] + bBuf[idx + w]) * 0.25;
      }
    }
    rBuf.set(rNext);
    gBuf.set(gNext);
    bBuf.set(bNext);
  }

  for (let i = 0; i < n; i += 1) {
    if (mask[i]) {
      const o = i * 4;
      data[o] = Math.round(Math.max(0, Math.min(255, rBuf[i])));
      data[o + 1] = Math.round(Math.max(0, Math.min(255, gBuf[i])));
      data[o + 2] = Math.round(Math.max(0, Math.min(255, bBuf[i])));
    }
  }
}

export async function browserRemoveWatermark(payload: {
  image_base64: string;
  mode: 'auto_gemini' | 'mask_inpaint';
  corner?: string;
  size_ratio?: number;
  mask_base64?: string | null;
  iterations?: number;
}): Promise<ImageResponse> {
  const img = await loadImgFromB64(payload.image_base64);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0);

  if (payload.mode === 'mask_inpaint') {
    if (!payload.mask_base64) throw new Error('Chưa có vùng mặt nạ đỏ để xóa.');
    const maskEl = await loadImgFromB64(payload.mask_base64);
    const mc = document.createElement('canvas');
    mc.width = w;
    mc.height = h;
    const mctx = mc.getContext('2d')!;
    mctx.drawImage(maskEl, 0, 0, w, h);
    const mdata = mctx.getImageData(0, 0, w, h).data;
    const rawMask = new Uint8Array(w * h);
    let any = false;
    for (let i = 0; i < w * h; i += 1) {
      const o = i * 4;
      if (mdata[o + 3] > 20 && (mdata[o] > 120 || mdata[o + 1] > 120 || mdata[o + 2] > 120)) {
        rawMask[i] = 1;
        any = true;
      }
    }
    if (any) {
      const imgData = ctx.getImageData(0, 0, w, h);
      diffuseInpaintRegion(imgData.data, w, h, rawMask, Math.max(24, payload.iterations || 24));
      ctx.putImageData(imgData, 0, 0);
    }
    return { image_base64: canvasToB64(canvas), width: w, height: h };
  }

  // auto_gemini corner star
  const ratio = payload.size_ratio ?? 0.085;
  const patchSize = Math.max(40, Math.min(120, Math.round(Math.min(w, h) * ratio)));
  const region = Math.min(patchSize + Math.max(12, Math.floor(patchSize / 4)), Math.min(w, h));
  const x0 = Math.max(0, w - region);
  const y0 = Math.max(0, h - region);
  const rw = w - x0;
  const rh = h - y0;

  const roiData = ctx.getImageData(x0, y0, rw, rh);
  const d = roiData.data;
  const luma = new Float32Array(rw * rh);
  const border: number[] = [];
  for (let y = 0; y < rh; y += 1) {
    for (let x = 0; x < rw; x += 1) {
      const idx = y * rw + x;
      const o = idx * 4;
      const l = (d[o] + d[o + 1] + d[o + 2]) / 3;
      luma[idx] = l;
      if (x < 6 || y < 6 || x >= rw - 6 || y >= rh - 6) border.push(l);
    }
  }
  border.sort((a, b) => a - b);
  const medianBg = border[Math.floor(border.length / 2)] || 0;

  const mask = new Uint8Array(rw * rh);
  let count = 0;
  for (let i = 0; i < rw * rh; i += 1) {
    if (d[i * 4 + 3] > 10 && luma[i] - medianBg > 16) {
      mask[i] = 1;
      count += 1;
    }
  }
  // Fallback inner diamond star footprint
  if (count < 16) {
    const cy = rh * 0.54;
    const cx = rw * 0.54;
    const rad = Math.min(rh, rw) * 0.28;
    for (let y = 0; y < rh; y += 1) {
      for (let x = 0; x < rw; x += 1) {
        if (Math.abs(y - cy) + Math.abs(x - cx) <= rad) {
          mask[y * rw + x] = 1;
        }
      }
    }
  } else {
    // Dilate 2px
    const dil = new Uint8Array(mask);
    for (let y = 1; y < rh - 1; y += 1) {
      for (let x = 1; x < rw - 1; x += 1) {
        const i = y * rw + x;
        if (mask[i]) {
          dil[i - 1] = 1;
          dil[i + 1] = 1;
          dil[i - rw] = 1;
          dil[i + rw] = 1;
        }
      }
    }
    mask.set(dil);
  }

  diffuseInpaintRegion(d, rw, rh, mask, 28);
  ctx.putImageData(roiData, x0, y0);
  return { image_base64: canvasToB64(canvas), width: w, height: h };
}

// ---------- 5. Rig Auto-Segment & Export (JSZip) ----------

function computePivotFromMask(
  mask: Uint8Array,
  w: number,
  h: number,
  part: string,
  fallback: [number, number],
): [number, number] {
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      if (mask[row + x]) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return fallback;
  const cx = Math.floor((x0 + x1) / 2);
  const cy = Math.floor((y0 + y1) / 2);
  if (part === 'head') return [cx, Math.floor(y0 + (y1 - y0) * 0.88)];
  if (part === 'left_arm') return [Math.floor(x0 + (x1 - x0) * 0.78), Math.floor(y0 + (y1 - y0) * 0.16)];
  if (part === 'right_arm') return [Math.floor(x0 + (x1 - x0) * 0.22), Math.floor(y0 + (y1 - y0) * 0.16)];
  if (part === 'left_leg' || part === 'right_leg') return [cx, Math.floor(y0 + (y1 - y0) * 0.1)];
  if (part === 'torso' || part === 'body') return [cx, Math.floor(y0 + (y1 - y0) * 0.68)];
  return [cx, cy];
}

export async function browserRigAutoSegment(payload: {
  image_base64: string;
  preset: RigPresetId;
}): Promise<AutoSegmentResponse> {
  const img = await loadImgFromB64(payload.image_base64);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, w, h).data;

  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (data[(y * w + x) * 4 + 3] > 15) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) throw new Error('Ảnh hoàn toàn trong suốt — không thể tự động tách chi.');

  const bw = Math.max(1, x1 - x0);
  const bh = Math.max(1, y1 - y0);
  const parts = PRESET_LAYERS[payload.preset];
  const masks: Record<string, Uint8Array> = {};
  parts.forEach((p) => {
    masks[p] = new Uint8Array(w * h);
  });

  for (let y = y0; y <= y1; y += 1) {
    const ry = (y - y0) / bh;
    const row = y * w;
    for (let x = x0; x <= x1; x += 1) {
      const idx = row + x;
      if (data[idx * 4 + 3] <= 15) continue;
      const rx = (x - x0) / bw;
      if (payload.preset === 'enemy_6') {
        if (ry < 0.24 && rx >= 0.28 && rx <= 0.72) masks.head[idx] = 1;
        else if (ry >= 0.2 && ry <= 0.62 && rx < 0.32) masks.left_arm[idx] = 1;
        else if (ry >= 0.2 && ry <= 0.62 && rx > 0.68) masks.right_arm[idx] = 1;
        else if (ry > 0.62 && rx < 0.5) masks.left_leg[idx] = 1;
        else if (ry > 0.62 && rx >= 0.5) masks.right_leg[idx] = 1;
        else masks.torso[idx] = 1;
      } else if (payload.preset === 'party_back_5') {
        if (ry >= 0.16 && ry <= 0.58 && rx < 0.34) masks.left_arm[idx] = 1;
        else if (ry >= 0.16 && ry <= 0.58 && rx > 0.64) masks.right_arm[idx] = 1;
        else if (ry > 0.6 && rx < 0.5) masks.left_leg[idx] = 1;
        else if (ry > 0.6 && rx >= 0.5) masks.right_leg[idx] = 1;
        else masks.body[idx] = 1;
      } else {
        if (ry >= 0.22 && ry <= 0.62 && rx < 0.3) masks.left_arm[idx] = 1;
        else if (ry >= 0.22 && ry <= 0.62 && rx > 0.7) masks.right_arm[idx] = 1;
        else if (ry > 0.62 && rx < 0.5) masks.left_leg[idx] = 1;
        else if (ry > 0.62 && rx >= 0.5) masks.right_leg[idx] = 1;
        else masks.body[idx] = 1;
      }
    }
  }

  const cx = Math.floor((x0 + x1) / 2);
  const cy = Math.floor((y0 + y1) / 2);
  const masksB64: Record<string, string> = {};
  const pivots: Record<string, [number, number]> = {};
  const pixelCounts: Record<string, number> = {};

  parts.forEach((p) => {
    const m = masks[p];
    const [r, g, b] = PART_COLORS[p] || [255, 255, 255];
    const mc = document.createElement('canvas');
    mc.width = w;
    mc.height = h;
    const mctx = mc.getContext('2d')!;
    const out = mctx.createImageData(w, h);
    let cnt = 0;
    for (let i = 0; i < w * h; i += 1) {
      if (m[i]) {
        const o = i * 4;
        out.data[o] = r;
        out.data[o + 1] = g;
        out.data[o + 2] = b;
        out.data[o + 3] = 255;
        cnt += 1;
      }
    }
    mctx.putImageData(out, 0, 0);
    masksB64[p] = canvasToB64(mc);
    pivots[p] = computePivotFromMask(m, w, h, p, [cx, cy]);
    pixelCounts[p] = cnt;
  });

  return {
    preset: payload.preset,
    canvas_size: [w, h],
    bbox: [x0, y0, x1 + 1, y1 + 1],
    masks: masksB64,
    pivots,
    pixel_counts: pixelCounts,
  };
}

function escapeTres(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ').trim();
}

function dilateMaskSeparable(src: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  const r = Math.max(0, Math.min(20, Math.round(radius)));
  if (r === 0) return src;
  const horiz = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    let count = 0;
    for (let x = 0; x < Math.min(w, r); x += 1) count += src[row + x];
    for (let x = 0; x < w; x += 1) {
      if (x + r < w) count += src[row + x + r];
      if (x - r - 1 >= 0) count -= src[row + x - r - 1];
      if (count > 0) horiz[row + x] = 1;
    }
  }
  const out = new Uint8Array(w * h);
  for (let x = 0; x < w; x += 1) {
    let count = 0;
    for (let y = 0; y < Math.min(h, r); y += 1) count += horiz[y * w + x];
    for (let y = 0; y < h; y += 1) {
      if (y + r < h) count += horiz[(y + r) * w + x];
      if (y - r - 1 >= 0) count -= horiz[(y - r - 1) * w + x];
      if (count > 0) out[y * w + x] = 1;
    }
  }
  return out;
}

function generateGodotTres(
  rigName: string,
  preset: RigPresetId,
  parts: Record<string, { file: string; pivot_full: [number, number] }>,
  canvasSize: [number, number],
  rigMeta?: RigExtraMeta,
): string {
  const displayName = escapeTres(rigMeta?.display_name || titleCase(rigName));
  const dismemberMode = escapeTres(rigMeta?.dismember_mode || 'SEVER');
  const idlePreset = escapeTres(rigMeta?.idle_preset || 'heavy_breath');
  const gearNotes = escapeTres(rigMeta?.gear_notes || '');
  const palette = escapeTres(rigMeta?.palette || '');
  const resBase = `res://assets/rigs/${rigName}`;
  const lines: string[] = [];
  if (preset === 'enemy_6') {
    lines.push('[gd_resource type="Resource" load_steps=2 format=3]', '');
    lines.push('[ext_resource type="Script" path="res://scripts/data/EnemyData.gd" id="1_script"]', '');
    lines.push('[resource]');
    lines.push('script = ExtResource("1_script")');
    lines.push(`enemy_id = "${rigName}"`);
    lines.push(`display_name = "${displayName}"`);
    lines.push(`dismember_mode = "${dismemberMode}"`);
    lines.push(`idle_preset = "${idlePreset}"`);
    if (gearNotes) lines.push(`gear_notes = "${gearNotes}"`);
    if (palette) lines.push(`palette = "${palette}"`);
    lines.push(`canvas_size = Vector2i(${canvasSize[0]}, ${canvasSize[1]})`);
    lines.push(`rig_layout_path = "${resBase}/rig_layout.json"`);
    lines.push('parts = {');
    Object.entries(parts).forEach(([part, info]) => {
      const [px, py] = info.pivot_full;
      lines.push(
        `    "${part}": { "texture": "${resBase}/${info.file}", "pivot": Vector2(${px}, ${py}), "armor_hp": 10, "flesh_hp": 25 },`,
      );
    });
    lines.push('}');
    lines.push('max_hp = 100');
    lines.push('sever_head_unlock_limbs = 4', '');
  } else {
    lines.push('[gd_resource type="Resource" load_steps=2 format=3]', '');
    lines.push('[ext_resource type="Script" path="res://scripts/data/CharacterData.gd" id="1_script"]', '');
    lines.push('[resource]');
    lines.push('script = ExtResource("1_script")');
    lines.push(`character_id = "${rigName}"`);
    lines.push(`display_name = "${displayName}"`);
    lines.push(`dismember_mode = "${dismemberMode}"`);
    lines.push(`idle_preset = "${idlePreset}"`);
    if (gearNotes) lines.push(`gear_notes = "${gearNotes}"`);
    if (palette) lines.push(`palette = "${palette}"`);
    lines.push(`canvas_size = Vector2i(${canvasSize[0]}, ${canvasSize[1]})`);
    lines.push(`rig_layout_path = "${resBase}/rig_layout.json"`);
    lines.push('parts = {');
    Object.entries(parts).forEach(([part, info]) => {
      const [px, py] = info.pivot_full;
      lines.push(
        `    "${part}": { "texture": "${resBase}/${info.file}", "pivot": Vector2(${px}, ${py}), "hp": 35 },`,
      );
    });
    lines.push('}');
    lines.push('max_hp = 70');
    lines.push('max_sanity = 100', '');
  }
  return lines.join('\n');
}

export async function browserRigExport(payload: {
  image_base64: string;
  masks: Record<string, string>;
  pivots: Record<string, [number, number]>;
  rig_name: string;
  preset: RigPresetId;
  same_canvas: boolean;
  stump_backing: boolean;
  generate_tres: boolean;
  rig_meta?: RigExtraMeta;
  overlap_px?: number;
  stump_style?: StumpStyle;
}): Promise<RigExportResponse> {
  const safeName = sanitizeName(payload.rig_name);
  const img = await loadImgFromB64(payload.image_base64);
  const w = img.naturalWidth;
  const h = img.naturalHeight;

  const baseCanvas = document.createElement('canvas');
  baseCanvas.width = w;
  baseCanvas.height = h;
  const bctx = baseCanvas.getContext('2d')!;
  bctx.drawImage(img, 0, 0);
  const baseData = bctx.getImageData(0, 0, w, h).data;

  const boolMasks: Record<string, Uint8Array> = {};
  for (const [part, mB64] of Object.entries(payload.masks)) {
    if (!mB64) continue;
    const mel = await loadImgFromB64(mB64);
    const mc = document.createElement('canvas');
    mc.width = w;
    mc.height = h;
    const mctx = mc.getContext('2d')!;
    mctx.drawImage(mel, 0, 0, w, h);
    const md = mctx.getImageData(0, 0, w, h).data;
    const bm = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i += 1) {
      if (md[i * 4 + 3] > 20) bm[i] = 1;
    }
    boolMasks[part] = bm;
  }

  const corePart = 'torso' in boolMasks ? 'torso' : 'body' in boolMasks ? 'body' : null;
  const limbUnion = new Uint8Array(w * h);
  Object.entries(boolMasks).forEach(([part, bm]) => {
    if (part !== corePart) {
      for (let i = 0; i < w * h; i += 1) {
        if (bm[i]) limbUnion[i] = 1;
      }
    }
  });

  const zip = new JSZip();
  const folder = zip.folder(safeName)!;
  const files: string[] = [];
  const fileEntries: RigExportFileEntry[] = [];
  const exportedParts: Record<
    string,
    { file: string; bbox: number[]; size: number[]; pivot_full: [number, number]; pivot_local: number[] }
  > = {};

  for (const [part, bm] of Object.entries(boolMasks)) {
    let any = false;
    for (let i = 0; i < w * h; i += 1) {
      if (bm[i]) {
        any = true;
        break;
      }
    }
    if (!any) continue;

    const partCanvas = document.createElement('canvas');
    partCanvas.width = w;
    partCanvas.height = h;
    const pctx = partCanvas.getContext('2d')!;
    const out = pctx.createImageData(w, h);
    let x0 = w;
    let y0 = h;
    let x1 = -1;
    let y1 = -1;

    const applyStump = payload.stump_backing && corePart === part;
    const dilatedCore = applyStump
      ? dilateMaskSeparable(bm, w, h, payload.overlap_px ?? 8)
      : null;
    const bloodStyle = payload.stump_style === 'dried_blood';
    for (let y = 0; y < h; y += 1) {
      const row = y * w;
      for (let x = 0; x < w; x += 1) {
        const i = row + x;
        const o = i * 4;
        const a = baseData[o + 3];
        if (a <= 15) continue;

        let keep = bm[i] === 1;
        let isBacking = false;
        if (!keep && dilatedCore && limbUnion[i] && dilatedCore[i]) {
          keep = true;
          isBacking = true;
        }
        if (!keep) continue;

        if (isBacking && bloodStyle) {
          out.data[o] = Math.min(255, Math.round(baseData[o] * 0.42 + 44));
          out.data[o + 1] = Math.round(baseData[o + 1] * 0.14);
          out.data[o + 2] = Math.round(baseData[o + 2] * 0.14);
        } else if (isBacking) {
          out.data[o] = Math.round(baseData[o] * 0.28);
          out.data[o + 1] = Math.round(baseData[o + 1] * 0.28);
          out.data[o + 2] = Math.round(baseData[o + 2] * 0.28);
        } else {
          out.data[o] = baseData[o];
          out.data[o + 1] = baseData[o + 1];
          out.data[o + 2] = baseData[o + 2];
        }
        out.data[o + 3] = a;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
    if (x1 < 0) continue;
    pctx.putImageData(out, 0, 0);

    const piv = payload.pivots[part] || computePivotFromMask(bm, w, h, part, [Math.floor(w / 2), Math.floor(h / 2)]);
    let finalCanvas = partCanvas;
    let sizeOut = [w, h];
    let pivotLocal = [piv[0], piv[1]];

    if (!payload.same_canvas) {
      const cw = x1 - x0 + 1;
      const ch = y1 - y0 + 1;
      const crop = document.createElement('canvas');
      crop.width = cw;
      crop.height = ch;
      crop.getContext('2d')!.drawImage(partCanvas, x0, y0, cw, ch, 0, 0, cw, ch);
      finalCanvas = crop;
      sizeOut = [cw, ch];
      pivotLocal = [piv[0] - x0, piv[1] - y0];
    }

    const file = `${part}.png`;
    const partB64 = canvasToB64(finalCanvas);
    folder.file(file, partB64, { base64: true });
    files.push(file);
    fileEntries.push({ name: file, content: partB64, is_base64: true });
    exportedParts[part] = {
      file,
      bbox: [x0, y0, x1 + 1, y1 + 1],
      size: sizeOut,
      pivot_full: piv,
      pivot_local: pivotLocal,
    };
  }

  if (files.length === 0) throw new Error('Không có lớp chi nào có pixel để xuất.');

  const layout = {
    rig_name: safeName,
    preset: payload.preset,
    canvas_size: [w, h],
    same_canvas: payload.same_canvas,
    stump_backing: payload.stump_backing,
    anchor_bottom_center: [Math.floor(w / 2), h],
    metadata: {
      display_name: payload.rig_meta?.display_name || titleCase(safeName),
      dismember_mode: payload.rig_meta?.dismember_mode || 'SEVER',
      idle_preset: payload.rig_meta?.idle_preset || 'heavy_breath',
      gear_notes: payload.rig_meta?.gear_notes || '',
      palette: payload.rig_meta?.palette || '',
    },
    parts: exportedParts,
  };
  const layoutText = JSON.stringify(layout, null, 2);
  folder.file('rig_layout.json', layoutText);
  files.push('rig_layout.json');
  fileEntries.push({ name: 'rig_layout.json', content: layoutText, is_base64: false });

  if (payload.generate_tres) {
    const tresName = `${safeName}.tres`;
    const tresText = generateGodotTres(safeName, payload.preset, exportedParts, [w, h], payload.rig_meta);
    folder.file(tresName, tresText);
    files.push(tresName);
    fileEntries.push({ name: tresName, content: tresText, is_base64: false });
  }

  const zipBase64 = await zip.generateAsync({ type: 'base64' });
  return {
    rig_name: safeName,
    files,
    file_entries: fileEntries,
    layout,
    written_path: null,
    zip_base64: zipBase64,
    zip_filename: `${safeName}_rig.zip`,
  };
}

// ---------- 6. Sprite Sheet Slicer & Auto-Mirror ----------

function flipCanvasHorizontal(src: HTMLCanvasElement): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = src.width;
  out.height = src.height;
  const ctx = out.getContext('2d')!;
  ctx.translate(src.width, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(src, 0, 0);
  return out;
}

function fitCellCanvas(
  src: HTMLCanvasElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  targetW: number,
  targetH: number,
  alignFoot: boolean,
  footPad = 2,
  pixelClean = false,
  alphaThreshold = 128,
): HTMLCanvasElement {
  const tmp = document.createElement('canvas');
  tmp.width = sw;
  tmp.height = sh;
  const tctx = tmp.getContext('2d')!;
  tctx.drawImage(src, sx, sy, sw, sh, 0, 0, sw, sh);
  const idata = tctx.getImageData(0, 0, sw, sh);
  const d = idata.data;
  if (pixelClean) {
    const th = Math.max(1, Math.min(254, Math.round(alphaThreshold)));
    for (let i = 0; i < d.length; i += 4) {
      d[i + 3] = d[i + 3] >= th ? 255 : 0;
    }
    tctx.putImageData(idata, 0, 0);
  }

  let x0 = sw;
  let y0 = sh;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < sh; y += 1) {
    for (let x = 0; x < sw; x += 1) {
      if (d[(y * sw + x) * 4 + 3] > 15) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }

  const out = document.createElement('canvas');
  out.width = targetW;
  out.height = targetH;
  if (x1 < 0) return out;

  let cw = x1 - x0 + 1;
  let ch = y1 - y0 + 1;
  let dw = cw;
  let dh = ch;
  if (cw > targetW || ch > targetH) {
    const scale = Math.min(targetW / cw, targetH / ch);
    dw = Math.max(1, Math.round(cw * scale));
    dh = Math.max(1, Math.round(ch * scale));
  }
  const dx = Math.floor((targetW - dw) / 2);
  const dy = alignFoot ? Math.max(0, targetH - dh - footPad) : Math.floor((targetH - dh) / 2);
  const octx = out.getContext('2d')!;
  if (pixelClean || Math.max(targetW, targetH) <= 128) octx.imageSmoothingEnabled = false;
  octx.drawImage(tmp, x0, y0, cw, ch, dx, dy, dw, dh);
  return out;
}

export async function browserSliceSpritesheet(payload: {
  image_base64: string;
  cols: number;
  rows: number;
  chroma_hex: string | null;
  tolerance: number;
  despill: number;
  align_foot: boolean;
  cell_size: number | null;
  mirror_mode: 'none' | '5to8' | '3to4';
  pixel_clean?: boolean;
  alpha_threshold?: number;
}): Promise<SpriteSheetResponse> {
  let workB64 = payload.image_base64;
  if (payload.chroma_hex) {
    const keyed = await browserRemoveBgChroma({
      image_base64: workB64,
      key_hex: payload.chroma_hex,
      tolerance: payload.tolerance,
      despill: payload.despill,
      border_flood: true,
    });
    workB64 = keyed.image_base64;
  }

  const img = await loadImgFromB64(workB64);
  const cols = Math.max(1, payload.cols);
  const rows = Math.max(1, payload.rows);
  const sw = img.naturalWidth;
  const sh = img.naturalHeight;
  const rawCw = Math.max(1, Math.floor(sw / cols));
  const rawCh = Math.max(1, Math.floor(sh / rows));
  const outCw = payload.cell_size && payload.cell_size > 0 ? payload.cell_size : rawCw;
  const outCh = payload.cell_size && payload.cell_size > 0 ? payload.cell_size : rawCh;

  const workCanvas = document.createElement('canvas');
  workCanvas.width = sw;
  workCanvas.height = sh;
  workCanvas.getContext('2d')!.drawImage(img, 0, 0);

  const gridRows: HTMLCanvasElement[][] = [];
  for (let r = 0; r < rows; r += 1) {
    const rowArr: HTMLCanvasElement[] = [];
    for (let c = 0; c < cols; c += 1) {
      const cw = c < cols - 1 ? rawCw : sw - c * rawCw;
      const ch = r < rows - 1 ? rawCh : sh - r * rawCh;
      rowArr.push(
        fitCellCanvas(
          workCanvas,
          c * rawCw,
          r * rawCh,
          cw,
          ch,
          outCw,
          outCh,
          payload.align_foot,
          2,
          Boolean(payload.pixel_clean),
          payload.alpha_threshold ?? 128,
        ),
      );
    }
    gridRows.push(rowArr);
  }

  let finalRows = gridRows;
  let directions = gridRows.map((_, i) => `row_${i}`);

  if (payload.mirror_mode === '5to8') {
    if (rows === 5) {
      directions = ['S', 'SE', 'E', 'NE', 'N', 'NW', 'W', 'SW'];
      finalRows = [
        ...gridRows,
        gridRows[3].map(flipCanvasHorizontal),
        gridRows[2].map(flipCanvasHorizontal),
        gridRows[1].map(flipCanvasHorizontal),
      ];
    } else if (cols === 5 && rows >= 1) {
      directions = ['S', 'SE', 'E', 'NE', 'N', 'NW', 'W', 'SW'];
      finalRows = gridRows.map((row) => [
        ...row,
        flipCanvasHorizontal(row[3]),
        flipCanvasHorizontal(row[2]),
        flipCanvasHorizontal(row[1]),
      ]);
    }
  } else if (payload.mirror_mode === '3to4') {
    if (rows === 3) {
      directions = ['S', 'E', 'N', 'W'];
      finalRows = [...gridRows, gridRows[1].map(flipCanvasHorizontal)];
    } else if (cols === 3 && rows >= 1) {
      directions = ['S', 'E', 'N', 'W'];
      finalRows = gridRows.map((row) => [...row, flipCanvasHorizontal(row[1])]);
    }
  }

  const outRows = finalRows.length;
  const outCols = finalRows[0]?.length || 0;
  const sheet = document.createElement('canvas');
  sheet.width = outCols * outCw;
  sheet.height = outRows * outCh;
  const sctx = sheet.getContext('2d')!;
  const frames: string[][] = [];

  for (let r = 0; r < outRows; r += 1) {
    const rowB64: string[] = [];
    for (let c = 0; c < outCols; c += 1) {
      sctx.drawImage(finalRows[r][c], c * outCw, r * outCh);
      rowB64.push(canvasToB64(finalRows[r][c]));
    }
    frames.push(rowB64);
  }

  const recommendedFps = outCols >= 8 ? 10 : outCols >= 4 ? 8 : 4;
  return {
    sheet_base64: canvasToB64(sheet),
    frames,
    metadata: {
      cols: outCols,
      rows: outRows,
      frame_width: outCw,
      frame_height: outCh,
      sheet_width: sheet.width,
      sheet_height: sheet.height,
      directions,
      mirror_mode: payload.mirror_mode,
      foot_aligned: payload.align_foot,
      recommended_fps: recommendedFps,
    },
  };
}
