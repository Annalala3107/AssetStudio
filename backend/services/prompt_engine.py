from __future__ import annotations

from typing import Any

GOTHIC_STYLE_SUFFIX = (
    "Dark oil-painted 2D gothic survival horror RPG art style (Fear & Hunger inspired), "
    "heavy hand-drawn black ink crosshatching, grim desaturated industrial gaslamp aesthetic, "
    "gritty textured shading, muted palette (#0b0b0d shadow black, #4a3728 rusted iron/wood, "
    "#e5e0d8 bone white, #8a1c1c dried blood, #b58938 tarnished brass), dim cold rim light."
)

NB3_ARCHETYPES: dict[str, dict[str, str]] = {
    "chibi_32": {
        "grid_2x4": "104x78 (4:3 2K)",
        "proportions": "~1.8-head ultra-cute chibi (~23-26 virtual pixel blocks tall, head ~11 blocks wide)",
        "face_budget": "Clean 1x2 vertical dark pixel eyes + tiny 1px cheek blush only. NO white sclera, NO eyebrows, NO mouth.",
    },
    "cozy_48": {
        "grid_2x4": "140x105 (4:3 2K)",
        "proportions": "~2.2-head cozy indie RPG (~34-37 virtual pixel blocks tall, head ~13 blocks wide)",
        "face_budget": "Clean 1x2 vertical dark pixel eyes (+ optional 1px blush). NO white sclera, NO thick eyebrows, NO cartoon mouth.",
    },
    "studio_64": {
        "grid_2x4": "180x135 (4:3 2K)",
        "proportions": "~2.7-head lush studio RPG (~54-59 virtual pixel blocks tall, head ~17-19 blocks wide)",
        "face_budget": "Expressive jewel 2x3 colored anime pixel eyes (dark top lash + colored iris + crisp 1px white specular catchlight) framed by cheek side-locks, soft colored closed 1px outline; ZERO cartoon mouth line, ZERO heavy eyebrows, NEVER simplify to 1x2 dot eyes.",
    },
    "heroic_128": {
        "grid_2x4": "256x144 (16:9 2K split h0+h1)",
        "proportions": "~3.7-head tall heroic HD tactical pixel (~86-90 virtual pixel blocks tall, head ~21 blocks wide)",
        "face_budget": "Clean HD pixel anime eyes, delicate eyebrows, and subtle composed mouth; crisp armor/garment folds.",
    },
}

DIR_DESCRIPTIONS: dict[str, str] = {
    "S": "facing straight down toward viewer (South front view)",
    "SE": "facing diagonal down-right (South-East 3/4 front view)",
    "E": "pure side profile facing right (East)",
    "NE": "back 3/4 view facing diagonal up-right (North-East) — BACK VIEW ONLY: back of hair & clothing, ZERO eyes or face",
    "N": "full back view facing straight away (North) — BACK VIEW ONLY: back of hair & clothing, ZERO eyes or face",
}


def generate_prompt(payload: dict[str, Any]) -> dict[str, Any]:
    pipeline = str(payload.get("pipeline", "vet_nut_gothic"))
    subject = str(payload.get("subject", "Gate Guard with rusted halberd and iron shoulder lantern")).strip()
    gear = str(payload.get("gear", "")).strip()
    palette = str(payload.get("palette", "")).strip()
    asset_type = str(payload.get("asset_type", "enemy_modular_6"))
    archetype = str(payload.get("archetype", "studio_64"))
    perspective = str(payload.get("perspective", "iso8"))
    direction = str(payload.get("direction", "SE"))
    nb3_step = str(payload.get("nb3_step", "ref1_character"))
    style_hint = str(payload.get("style_hint", "Western Fantasy")).strip()

    extra_parts = []
    if gear:
        extra_parts.append(f"Equipment / Weapons / Props: {gear}.")
    if palette:
        extra_parts.append(f"Signature palette: {palette}.")
    extra_block = " ".join(extra_parts)

    if pipeline == "nb3_pixel":
        arch = NB3_ARCHETYPES.get(archetype, NB3_ARCHETYPES["studio_64"])
        dir_text = DIR_DESCRIPTIONS.get(direction, DIR_DESCRIPTIONS["SE"])
        is_back = direction in ("N", "NE")
        back_rule = (
            "BACK VIEW ONLY — strictly back of hair, cloak, and outfit, ZERO eyes, ZERO face features."
            if is_back
            else arch["face_budget"]
        )
        cam_text = (
            "2:1 isometric 3/4 perspective" if perspective == "iso8" else "classic 3/4 top-down RPG perspective"
        )

        if nb3_step == "single_shot_2x4":
            aspect_ratio = "16:9" if archetype == "heroic_128" else "4:3"
            layout_desc = (
                "1x4 horizontal strip (half-cycle h0/h1)"
                if archetype == "heroic_128"
                else "2x4 grid (8 animation frames total, 2 rows x 4 columns)"
            )
            prompt = (
                f"Stamp the EXACT pixel-art character from Image 1 onto the CC0 2-Bone IK mannequin pose sheet in Image 2. "
                f"Output layout: {layout_desc}, grid density {arch['grid_2x4']}. "
                f"Subject: {subject}. {extra_block} "
                f"Camera & Direction: {cam_text}, {dir_text}. "
                f"Proportions: {arch['proportions']}. "
                f"Face rule: {back_rule} "
                f"Follow every limb pose and natural living-spine 2px walk bob of Image 2 faithfully; keep planted feet grounded on baseline. "
                f"1px closed dark colored outline, 3-4 flat shading tones per material, crisp hard-edged square virtual pixel blocks. "
                f"100% flat solid pure magenta (#FF00FF) background. ZERO ground shadow, ZERO anti-aliasing, ZERO blur, ZERO text, ZERO grid lines."
            ).strip()
            checklist = [
                f"Đính kèm Image 1 = ref1 nhân vật đã chốt, Image 2 = mannequin ref2 ({direction}).",
                f"Chọn tỉ lệ {aspect_ratio} — 2K (để đạt luật >= 10x pixel ảo).",
                "Pilot Gate: test 1 hướng chuẩn (SE cho iso8 / S cho topdown4) trước khi chạy hàng loạt.",
                "Sau khi tải ảnh về -> đưa vào Tab 2 (Chroma Key #FF00FF) -> Tab 4 (Sprite Sheet & Auto-Mirror).",
            ]
        else:
            aspect_ratio = "1:1"
            prompt = (
                f"Pure 2D retro pixel-art game character sprite ({style_hint}), crisp 1:1 hard-edged pixel blocks "
                f"on a 100% flat solid pure magenta (#FF00FF) background. ZERO anti-aliasing, ZERO blur, "
                f"ZERO gradients, ZERO drop shadow, ZERO background props, ZERO text or labels.\n\n"
                f"Character: {subject}. {extra_block}\n"
                f"Camera: {cam_text}, {dir_text}.\n"
                f"Proportions: {arch['proportions']}.\n"
                f"Face rule: {back_rule}\n"
                f"Pixel craft: 1px closed dark colored outline (never noisy dotted black), "
                f"3-4 flat shading tones per material, consistent top-left key light, instantly readable silhouette."
            ).strip()
            checklist = [
                "Nếu có starter card của nb3-pixel-character-craft, đính kèm làm Image 1 để giữ mật độ pixel chuẩn.",
                "Tỉ lệ 1:1 — 1K. Duyệt thiết kế ref1 xong mới qua bước tạo chu kỳ 2x4.",
                "Tắt/bật quy tắc Back-View tự động khi chọn hướng N hoặc NE.",
            ]

        return {
            "pipeline": pipeline,
            "prompt": prompt,
            "negative_notes": "anti-aliasing, blurry pixels, drop shadow, white halo, extra limbs, text, watermark, grid borders, cartoon mouth on chibi/cozy/studio_64",
            "aspect_ratio": aspect_ratio,
            "bg_color": "#FF00FF",
            "checklist": checklist,
        }

    # Pipeline 1: Vết Nứt 1000 Năm — Dark Gothic Oil/Ink
    bg_color = "#FF00FF"
    aspect_ratio = "3:4"
    checklist: list[str] = []

    if asset_type == "enemy_modular_6":
        aspect_ratio = "3:4"
        prompt = (
            f"Full-body front-facing 2D gothic RPG combat enemy illustration prepared for 6-layer modular limb slicing "
            f"(head, torso, left_arm, right_arm, left_leg, right_leg + weapon). "
            f"Clear A-pose silhouette: arms held slightly OUT and away from the torso, distinct gap between both legs, "
            f"clear neck separation beneath head, no overlapping cape covering the arms or legs. "
            f"Subject: {subject}. {extra_block} "
            f"Centered full figure from head to boots with generous margin on all four sides, strictly NO ground shadow, "
            f"NO ambient occlusion on background, NO text, NO numbers, NO UI frames, NO watermark. "
            f"Solid flat pure chroma key magenta background #FF00FF. {GOTHIC_STYLE_SUFFIX} Aspect ratio 3:4."
        )
        checklist = [
            "Đảm bảo A-pose: hai tay hơi dang khỏi thân, hai chân tách rõ để Tab 3 cắt 6 chi dễ nhất.",
            "Sau khi tạo ảnh: Tab 2 (Xóa ngôi sao Gemini + Tách nền #FF00FF hoặc AI IS-Net) -> Tab 3 (Auto-Segment & xuất 6 PNG cùng canvas + .tres).",
            "Nếu quái cầm vũ khí 2 tay, dùng cọ vẽ layer 'weapon' riêng trong Tab 3.",
        ]
    elif asset_type == "character_modular_5":
        aspect_ratio = "3:4"
        prompt = (
            f"Full-body 2D gothic survival horror RPG character stance prepared for 5-layer modular slicing "
            f"(body, left_arm, right_arm, left_leg, right_leg for injury and prosthetic limb swapping). "
            f"Clear separation between arms, torso, and both legs, visible shoulders and hips, no heavy cloak hiding joints. "
            f"Subject: {subject}. {extra_block} "
            f"3/4 rear-left or front-3/4 combat stance, full body visible with margin, NO ground shadow, NO text, NO watermark. "
            f"Solid flat pure chroma key magenta background #FF00FF. {GOTHIC_STYLE_SUFFIX} Aspect ratio 3:4."
        )
        checklist = [
            "Tách rõ khớp vai và hông để phục vụ hệ thống thương tật & chi giả của Lognn.",
            "Trong Tab 3 chọn preset 'Nhân vật / Đồng hành (5 lớp)'.",
        ]
    elif asset_type == "overworld_5dir":
        aspect_ratio = "21:9"
        prompt = (
            f"2D top-down 3/4 RPG character sprite sheet arranged in 1 horizontal row of 5 strictly isolated identical-scale "
            f"standing idle poses with wide magenta space between each pose (NO grid lines, NO ground shadows, NO text). "
            f"Left to right: (1) South front, (2) South-East 3/4 front, (3) East right side profile, "
            f"(4) North-East 3/4 back (ZERO eyes/face), (5) North full back (ZERO eyes/face). "
            f"Subject: {subject} (1:2.2 chibi-proportioned grim survivor). {extra_block} "
            f"Solid flat pure chroma key magenta background #FF00FF. {GOTHIC_STYLE_SUFFIX} Aspect ratio 21:9."
        )
        checklist = [
            "Tải ảnh về -> Tab 4 -> chọn lưới 1×5 -> bật Mirror '5-Dir → 8-Dir' để tự tạo đủ 8 hướng.",
        ]
    elif asset_type == "portrait_1x1":
        aspect_ratio = "1:1"
        prompt = (
            f"Close-up chest-up character portrait, centered facing slightly left, clean dark ink silhouette. "
            f"Subject: {subject}. {extra_block} "
            f"No background scenery, no text, no watermark. "
            f"Solid flat pure chroma key magenta background #FF00FF. {GOTHIC_STYLE_SUFFIX} Aspect ratio 1:1."
        )
        checklist = [
            "Tách nền bằng Tab 2 (Chroma Key #FF00FF hoặc AI IS-Net) rồi xuất về assets/portraits/.",
        ]
    elif asset_type == "item_icon_1x1":
        bg_color = "#0b0b0d"
        aspect_ratio = "1:1"
        prompt = (
            f"Single gothic survival horror RPG inventory icon, angled 45 degrees centered with clean margin. "
            f"Item: {subject}. {extra_block} "
            f"NO text, NO numbers, NO border frame, NO hands holding it, NO watermark. "
            f"Solid flat matte pitch black background #0b0b0d. {GOTHIC_STYLE_SUFFIX} Aspect ratio 1:1."
        )
        checklist = [
            "Quy ước Icon vật phẩm dùng nền đen #0b0b0d để giữ độ tương phản kim loại/máu khô.",
            "Có thể tách nền bằng AI (Tab 2) nếu cần dùng đè lên khung 9-Patch.",
        ]
    elif asset_type == "map_style_seed":
        bg_color = "#0b0b0d"
        aspect_ratio = "16:9"
        prompt = (
            f"2D top-down 3/4 grimdark oil-painted RPG environment mood & color style seed establishing the visual tone of a floor/biome. "
            f"Environment theme: {subject}. {extra_block} "
            f"Rich architectural atmosphere, cold gaslamp bounce lighting, subtle volumetric haze, wet stone/iron surface texture reference. "
            f"Strictly NO characters, NO monsters, NO UI overlays, NO HUD bars, NO text, NO labels, NO watermark. "
            f"{GOTHIC_STYLE_SUFFIX} Aspect ratio 16:9."
        )
        checklist = [
            "Dùng ảnh Style Seed làm tham chiếu màu (Style Reference) cho toàn bộ các bước sinh Base Ground, Terrain và Prop Sheet của cùng 1 tầng.",
            "Kiểm tra chắc chắn không lẫn nhân vật, chữ hoặc khung UI trong ảnh.",
        ]
    elif asset_type == "map_base_ground":
        bg_color = "#0b0b0d"
        aspect_ratio = "1:1"
        prompt = (
            f"Flat 90-degree orthographic top-down seamless tileable ground surface texture for a 2D gothic RPG floor. "
            f"Surface material: {subject}. {extra_block} "
            f"Uniform even neutral top-down lighting across the entire canvas so opposite edges tile cleanly without visible seams or vignette. "
            f"Strictly NO walls, NO standing props, NO obstacles, NO pillars, NO debris piles, NO characters, NO directional drop shadows, NO UI, NO text. "
            f"{GOTHIC_STYLE_SUFFIX} Aspect ratio 1:1."
        )
        checklist = [
            "Đưa ảnh vào Map Studio → Phác Thảo Map → bấm 'Kiểm tra Seamless (Offset 50%)' để soi đường nối.",
            "Sau khi ưng ý, dùng ảnh này làm nền vẽ nét màu Đỏ / Xanh dương / Vàng-Đen cho Bước 2.",
        ]
    elif asset_type == "map_static_terrain":
        bg_color = "#0b0b0d"
        aspect_ratio = "1:1"
        prompt = (
            f"Transform the attached color-coded floor sketch image into a finished flat top-down 2D gothic RPG static terrain map while preserving the EXACT spatial layout and proportions of every colored zone. "
            f"Theme & terrain details: {subject}. {extra_block} "
            f"Color-zone translation: RED (#FF0000) zones = walkable main pathways, cracked concrete/stone floor, rusted steel walkways and bridges; "
            f"BLUE (#0044FF) zones = sunken black oil trenches, stagnant dark canals, or deep chasm voids below floor level; "
            f"YELLOW (#FFD000) / BLACK (#000000) zones = low broken masonry wall foundations, curbs, and fixed structural border footings only. "
            f"STRICT NEGATIVE RULES: ZERO standing buildings, ZERO tall walls, ZERO vertical props, ZERO furniture, ZERO doors/crates/barrels, ZERO characters, ZERO directional cast shadows, ZERO colored guide lines remaining, ZERO text, ZERO UI. "
            f"{GOTHIC_STYLE_SUFFIX} Aspect ratio 1:1."
        )
        checklist = [
            "Xuất ảnh sketch_for_ai.png từ Map Studio → Phác Thảo Map (không chứa lưới, Player Ghost hay ghim Logic).",
            "Có thể dùng nút 'Tạo Prompt Bước 2' trong Phác Thảo Map để tự sinh prompt khớp đúng các màu đã vẽ.",
        ]
    elif asset_type == "map_prop_sheet":
        bg_color = "#FF00FF"
        aspect_ratio = "1:1"
        prompt = (
            f"Isolated modular 2D top-down 3/4 gothic RPG structures, architectural pieces, and obstacle props neatly arranged in a spaced sheet layout with wide separation and ZERO overlap between objects. "
            f"Props to include: {subject}. {extra_block} "
            f"Consistent top-left dim gaslamp lighting and matching grimdark oil-painted perspective matching the floor style seed. "
            f"100% flat solid pure chroma key magenta background (#FF00FF). "
            f"Strictly NO ground drop shadows, NO ambient occlusion bleeding onto background, NO magenta edge spill or pink halo, NO grid lines, NO boxes, NO text, NO labels, NO numbers, NO characters. "
            f"{GOTHIC_STYLE_SUFFIX} Aspect ratio 1:1."
        )
        checklist = [
            "Tải ảnh về → mở Map Studio → Cắt Prop Sheet (Tự Động) để đục nền #FF00FF, đồng bộ tông màu và tự đóng khung từng Prop.",
            "Chuyển toàn bộ Prop đã cắt sang Tab con 3 (Rig Prop) để gắn Y-Sort, Shadow, Collision, Occluder và Normal Map.",
        ]
    elif asset_type == "map_ground_decals":
        bg_color = "#FF00FF"
        aspect_ratio = "1:1"
        prompt = (
            f"Collection of flat 90-degree orthographic top-down ground decal overlays for a 2D gothic RPG floor (surface cracks, dark oil puddles, dried blood splatters, scattered rusted debris, soot scorch marks, torn scraps), neatly spaced with ZERO overlap on a flat sheet. "
            f"Decal theme: {subject}. {extra_block} "
            f"100% flat solid pure chroma key magenta background (#FF00FF). "
            f"Strictly flat ground-plane decals only: NO vertical objects, NO drop shadows cast onto magenta, NO magenta spill, NO grid borders, NO text, NO labels, NO watermark. "
            f"{GOTHIC_STYLE_SUFFIX} Aspect ratio 1:1."
        )
        checklist = [
            "Dùng Map Studio → Cắt Prop Sheet (Tự Động) → bấm 'Tải ZIP tất cả PNG (Decals)' để lấy trọn bộ decal không cần gắn Rig.",
        ]
    elif asset_type == "tile_seamless_ground":
        bg_color = "#0b0b0d"
        aspect_ratio = "1:1"
        prompt = (
            f"Flat 90-degree orthographic top-down seamless tileable floor texture (4-edge seamless wrap) for a 2D gothic RPG TileMapLayer. "
            f"Floor material: {subject}. {extra_block} "
            f"Balanced brick/plate texel density (~2 brick rows per 64px tile at final game scale) with heavy hand-drawn black ink outlines (#0b0b0d) matching Map 0 oil-painted comic-noir style. "
            f"Uniform even flat top-down lighting across the entire canvas with zero vignette so edges repeat cleanly without visible seams. "
            f"Strictly keep bold black ink outlines (do NOT omit ink linework). ZERO walls, ZERO props, ZERO debris piles, ZERO characters, ZERO directional cast shadows, ZERO text or UI. "
            f"{GOTHIC_STYLE_SUFFIX} Aspect ratio 1:1."
        )
        checklist = [
            "Đưa ảnh vào Map Studio → Tileset Studio → Công cụ 1 (Cắt Sàn Chống Lặp).",
            "Bật Bóng Nhân Vật 64×96px và chỉnh Source Scale sao cho 1 ô 64px chứa khoảng 2 hàng gạch trước khi cắt.",
        ]
    elif asset_type == "tile_seamless_terrain":
        bg_color = "#0b0b0d"
        aspect_ratio = "1:1"
        prompt = (
            f"Flat 90-degree orthographic top-down seamless tileable material texture (4-edge seamless wrap) designed for a 47-tile Blob Auto-Tile generator. "
            f"Material: {subject} (e.g., matte-gloss black industrial oil sludge, stagnant dark pit liquid, or cracked weathered cobblestone path). {extra_block} "
            f"Uniform even top-down lighting, subtle painterly texture density with heavy hand-drawn black ink crosshatching and crisp dark ink linework matching Map 0 style. "
            f"Strictly keep bold black ink outlines. ZERO outer border frame, ZERO drop shadows, ZERO walls, ZERO props, ZERO characters, ZERO text or grid lines. "
            f"{GOTHIC_STYLE_SUFFIX} Aspect ratio 1:1."
        )
        checklist = [
            "Đưa ảnh vào Map Studio → Tileset Studio → Công cụ 2 (Sinh Auto-Tile 47 Ô Nét Mực).",
            "Chọn đúng vai trò: Path (không Physics/Occlusion), Pit (Physics Layer 5, tắt Occlusion), hoặc Solid (bật cả 2).",
        ]
    elif asset_type == "tile_wall_oblique":
        bg_color = "#0b0b0d"
        aspect_ratio = "1:1"
        prompt = (
            f"2D gothic RPG modular wall tileset source texture clearly split into TWO equal horizontal bands (100% straight front-facing oblique view, 0-degree flat front, strictly NO isometric or angled perspective). "
            f"TOP HALF (50% height): flat top-down view of the thick broken stone/concrete wall top cap with heavy black ink outlines and weathered cracks. "
            f"BOTTOM HALF (50% height): flat straight-on vertical front wall face showing aged masonry bricks, rusted patches, iron stains, and vertical mortar seams — seamless horizontally left-to-right. "
            f"Wall material theme: {subject}. {extra_block} "
            f"Heavy hand-drawn black ink outlines and gritty crosshatching (Darkest Dungeon / Fear & Hunger / Map 0 oil-painted aesthetic). "
            f"Uniform even lighting, NO characters, NO doors/windows/props blocking the middle, NO text, NO UI, NO diagonal perspective. "
            f"{GOTHIC_STYLE_SUFFIX} Aspect ratio 1:1."
        )
        checklist = [
            "Đưa ảnh vào Map Studio → Tileset Studio → Công cụ 3 (Ghép Tường Mặt Đứng 2 Tầng) ở chế độ 1 ảnh gộp và kéo đường cắt giữa.",
            "Hoặc nạp riêng ảnh Nắp Tường (64px) và Mặt Tường Đứng (64px) để xuất bộ 8×2 ô chuẩn y_sort_origin = 20.",
        ]
    else:  # ui_9patch
        aspect_ratio = "1:1"
        prompt = (
            f"Single symmetrical ornate square 9-patch (NinePatchRect) RPG UI panel border frame made of rusted iron rivets, "
            f"dark tarnished brass corners, and cracked worn gothic leather. {subject}. {extra_block} "
            f"Flat straight-on orthographic front view, perfectly horizontal and vertical edges suitable for 9-slice scaling. "
            f"Empty hollow center and outer background both filled with solid flat pure chroma key magenta #FF00FF. "
            f"NO text, NO labels, NO icons inside frame, NO drop shadow. {GOTHIC_STYLE_SUFFIX} Aspect ratio 1:1."
        )
        checklist = [
            "Dùng Tab 2 Chroma Key #FF00FF để đục rỗng cả phần giữa và viền ngoài.",
            "Kéo vào Godot -> NinePatchRect -> đặt Patch Margin trái/phải/trên/dưới để bọc Hộp Lệnh & Thanh Máu.",
        ]

    return {
        "pipeline": pipeline,
        "prompt": prompt,
        "negative_notes": "text, watermark, logo, UI frame, drop shadow on ground, blurry soft focus, bright neon sci-fi colors, cropped feet or head, overlapping arms across chest",
        "aspect_ratio": aspect_ratio,
        "bg_color": bg_color,
        "checklist": checklist,
    }
