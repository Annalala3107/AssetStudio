from __future__ import annotations

import base64
import io
import json
import os
import re
import zipfile
from typing import Any

import numpy as np
from PIL import Image
from scipy.ndimage import binary_dilation

PRESET_LAYERS: dict[str, list[str]] = {
    "enemy_6": ["head", "torso", "left_arm", "right_arm", "left_leg", "right_leg", "weapon"],
    "character_5": ["body", "left_arm", "right_arm", "left_leg", "right_leg"],
    "party_back_5": ["body", "left_arm", "right_arm", "left_leg", "right_leg"],
}

PART_COLORS: dict[str, tuple[int, int, int]] = {
    "head": (245, 158, 11),
    "torso": (59, 130, 246),
    "body": (59, 130, 246),
    "left_arm": (16, 185, 129),
    "right_arm": (239, 68, 68),
    "left_leg": (168, 85, 247),
    "right_leg": (236, 72, 153),
    "weapon": (14, 165, 233),
}


def _image_to_b64(img: Image.Image) -> str:
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _mask_to_rgba_png(mask: np.ndarray, rgb: tuple[int, int, int] = (255, 255, 255)) -> Image.Image:
    h, w = mask.shape
    out = np.zeros((h, w, 4), dtype=np.uint8)
    out[mask, 0] = rgb[0]
    out[mask, 1] = rgb[1]
    out[mask, 2] = rgb[2]
    out[mask, 3] = 255
    return Image.fromarray(out, mode="RGBA")


def _sanitize_name(name: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_\-]+", "_", name.strip()).strip("_")
    return cleaned or "unnamed_rig"


def _compute_pivot(mask: np.ndarray, part: str, fallback: tuple[int, int]) -> list[int]:
    ys, xs = np.where(mask)
    if len(ys) == 0:
        return [int(fallback[0]), int(fallback[1])]
    x0, x1 = int(xs.min()), int(xs.max())
    y0, y1 = int(ys.min()), int(ys.max())
    cx = (x0 + x1) // 2
    cy = (y0 + y1) // 2
    if part == "head":
        return [cx, int(y0 + (y1 - y0) * 0.88)]
    if part == "left_arm":
        return [int(x0 + (x1 - x0) * 0.78), int(y0 + (y1 - y0) * 0.16)]
    if part == "right_arm":
        return [int(x0 + (x1 - x0) * 0.22), int(y0 + (y1 - y0) * 0.16)]
    if part in ("left_leg", "right_leg"):
        return [cx, int(y0 + (y1 - y0) * 0.10)]
    if part in ("torso", "body"):
        return [cx, int(y0 + (y1 - y0) * 0.68)]
    if part == "weapon":
        return [cx, cy]
    return [cx, cy]


def auto_segment_limbs(image: Image.Image, preset: str = "enemy_6") -> dict[str, Any]:
    """Anatomically partition an RGBA character/enemy silhouette into editable layer masks + joint pivots."""
    if preset not in PRESET_LAYERS:
        raise ValueError(f"Unsupported preset '{preset}'. Choose from {list(PRESET_LAYERS.keys())}.")

    rgba = np.array(image.convert("RGBA"), dtype=np.uint8)
    h, w, _ = rgba.shape
    opaque = rgba[:, :, 3] > 15
    ys, xs = np.where(opaque)
    if len(ys) == 0:
        raise ValueError("Image is completely transparent — cannot auto-segment.")

    x0, x1 = int(xs.min()), int(xs.max())
    y0, y1 = int(ys.min()), int(ys.max())
    bw = max(1, x1 - x0)
    bh = max(1, y1 - y0)

    yy, xx = np.mgrid[0:h, 0:w]
    rx = (xx - x0) / float(bw)
    ry = (yy - y0) / float(bh)

    masks: dict[str, np.ndarray] = {}
    if preset == "enemy_6":
        head = opaque & (ry < 0.24) & (rx >= 0.28) & (rx <= 0.72)
        left_arm = opaque & (ry >= 0.20) & (ry <= 0.62) & (rx < 0.32)
        right_arm = opaque & (ry >= 0.20) & (ry <= 0.62) & (rx > 0.68)
        left_leg = opaque & (ry > 0.62) & (rx < 0.50)
        right_leg = opaque & (ry > 0.62) & (rx >= 0.50)
        assigned = head | left_arm | right_arm | left_leg | right_leg
        torso = opaque & (~assigned)
        weapon = np.zeros((h, w), dtype=bool)
        masks = {
            "head": head,
            "torso": torso,
            "left_arm": left_arm,
            "right_arm": right_arm,
            "left_leg": left_leg,
            "right_leg": right_leg,
            "weapon": weapon,
        }
    elif preset == "party_back_5":
        # Rear 3/4 party stance (Lognn/Ann): wider upper shoulders & rear weapon arm
        left_arm = opaque & (ry >= 0.16) & (ry <= 0.58) & (rx < 0.34)
        right_arm = opaque & (ry >= 0.16) & (ry <= 0.58) & (rx > 0.64)
        left_leg = opaque & (ry > 0.60) & (rx < 0.50)
        right_leg = opaque & (ry > 0.60) & (rx >= 0.50)
        assigned = left_arm | right_arm | left_leg | right_leg
        body = opaque & (~assigned)
        masks = {
            "body": body,
            "left_arm": left_arm,
            "right_arm": right_arm,
            "left_leg": left_leg,
            "right_leg": right_leg,
        }
    else:  # character_5
        left_arm = opaque & (ry >= 0.22) & (ry <= 0.62) & (rx < 0.30)
        right_arm = opaque & (ry >= 0.22) & (ry <= 0.62) & (rx > 0.70)
        left_leg = opaque & (ry > 0.62) & (rx < 0.50)
        right_leg = opaque & (ry > 0.62) & (rx >= 0.50)
        assigned = left_arm | right_arm | left_leg | right_leg
        body = opaque & (~assigned)
        masks = {
            "body": body,
            "left_arm": left_arm,
            "right_arm": right_arm,
            "left_leg": left_leg,
            "right_leg": right_leg,
        }

    cx = (x0 + x1) // 2
    cy = (y0 + y1) // 2
    masks_b64: dict[str, str] = {}
    pivots: dict[str, list[int]] = {}
    counts: dict[str, int] = {}

    for part in PRESET_LAYERS[preset]:
        m = masks[part]
        counts[part] = int(m.sum())
        masks_b64[part] = _image_to_b64(_mask_to_rgba_png(m, PART_COLORS.get(part, (255, 255, 255))))
        pivots[part] = _compute_pivot(m, part, (cx, cy))

    return {
        "preset": preset,
        "canvas_size": [w, h],
        "bbox": [x0, y0, x1 + 1, y1 + 1],
        "masks": masks_b64,
        "pivots": pivots,
        "pixel_counts": counts,
    }


def _escape_tres_str(val: str) -> str:
    return val.replace("\\", "\\\\").replace('"', '\\"').replace("\n", " ").strip()


def _generate_godot_tres(
    rig_name: str,
    preset: str,
    exported_parts: dict[str, Any],
    canvas_size: list[int],
    rig_meta: dict[str, Any] | None = None,
) -> str:
    meta = rig_meta or {}
    display_name = _escape_tres_str(str(meta.get("display_name") or rig_name.replace("_", " ").title()))
    dismember_mode = _escape_tres_str(str(meta.get("dismember_mode") or "SEVER"))
    idle_preset = _escape_tres_str(str(meta.get("idle_preset") or "heavy_breath"))
    gear_notes = _escape_tres_str(str(meta.get("gear_notes") or ""))
    palette = _escape_tres_str(str(meta.get("palette") or ""))
    res_base = f"res://assets/rigs/{rig_name}"
    lines: list[str] = []
    if preset == "enemy_6":
        lines.append('[gd_resource type="Resource" load_steps=2 format=3]')
        lines.append("")
        lines.append('[ext_resource type="Script" path="res://scripts/data/EnemyData.gd" id="1_script"]')
        lines.append("")
        lines.append("[resource]")
        lines.append('script = ExtResource("1_script")')
        lines.append(f'enemy_id = "{rig_name}"')
        lines.append(f'display_name = "{display_name}"')
        lines.append(f'dismember_mode = "{dismember_mode}"')
        lines.append(f'idle_preset = "{idle_preset}"')
        if gear_notes:
            lines.append(f'gear_notes = "{gear_notes}"')
        if palette:
            lines.append(f'palette = "{palette}"')
        lines.append(f"canvas_size = Vector2i({canvas_size[0]}, {canvas_size[1]})")
        lines.append(f'rig_layout_path = "{res_base}/rig_layout.json"')
        lines.append("parts = {")
        for part, info in exported_parts.items():
            px, py = info["pivot_full"]
            lines.append(f'    "{part}": {{ "texture": "{res_base}/{info["file"]}", "pivot": Vector2({px}, {py}), "armor_hp": 10, "flesh_hp": 25 }},')
        lines.append("}")
        lines.append("max_hp = 100")
        lines.append("sever_head_unlock_limbs = 4")
    else:
        lines.append('[gd_resource type="Resource" load_steps=2 format=3]')
        lines.append("")
        lines.append('[ext_resource type="Script" path="res://scripts/data/CharacterData.gd" id="1_script"]')
        lines.append("")
        lines.append("[resource]")
        lines.append('script = ExtResource("1_script")')
        lines.append(f'character_id = "{rig_name}"')
        lines.append(f'display_name = "{display_name}"')
        lines.append(f'dismember_mode = "{dismember_mode}"')
        lines.append(f'idle_preset = "{idle_preset}"')
        if gear_notes:
            lines.append(f'gear_notes = "{gear_notes}"')
        if palette:
            lines.append(f'palette = "{palette}"')
        lines.append(f"canvas_size = Vector2i({canvas_size[0]}, {canvas_size[1]})")
        lines.append(f'rig_layout_path = "{res_base}/rig_layout.json"')
        lines.append("parts = {")
        for part, info in exported_parts.items():
            px, py = info["pivot_full"]
            lines.append(f'    "{part}": {{ "texture": "{res_base}/{info["file"]}", "pivot": Vector2({px}, {py}), "hp": 35 }},')
        lines.append("}")
        lines.append("max_hp = 70")
        lines.append("max_sanity = 100")
    lines.append("")
    return "\n".join(lines)


def export_rig(
    base_image: Image.Image,
    layer_masks: dict[str, Image.Image],
    pivots: dict[str, list[int]],
    rig_name: str,
    preset: str = "enemy_6",
    same_canvas: bool = True,
    stump_backing: bool = True,
    generate_tres: bool = True,
    export_dir: str | None = None,
    rig_meta: dict[str, Any] | None = None,
    overlap_px: int = 8,
    stump_style: str = "dark_shadow",
) -> dict[str, Any]:
    """Slice base image by layer masks, apply optional stump backing, bundle PNGs + rig_layout.json + Godot .tres."""
    safe_name = _sanitize_name(rig_name)
    rgba = np.array(base_image.convert("RGBA"), dtype=np.uint8)
    h, w, _ = rgba.shape

    bool_masks: dict[str, np.ndarray] = {}
    for part, mask_img in layer_masks.items():
        m_arr = np.array(mask_img.convert("RGBA").resize((w, h), Image.Resampling.NEAREST), dtype=np.uint8)
        bool_masks[part] = m_arr[:, :, 3] > 20

    core_part = "torso" if "torso" in bool_masks else ("body" if "body" in bool_masks else None)
    limb_union = np.zeros((h, w), dtype=bool)
    for part, m in bool_masks.items():
        if part != core_part and np.any(m):
            limb_union |= m

    files_bytes: dict[str, bytes] = {}
    exported_parts: dict[str, Any] = {}

    for part, mask in bool_masks.items():
        if not np.any(mask):
            continue

        part_rgba = rgba.copy()
        if stump_backing and core_part is not None and part == core_part and np.any(limb_union):
            # Include dilated backing under severed joints so rotation/sever never leaves empty holes
            radius = max(1, min(20, int(overlap_px)))
            overlap_zone = binary_dilation(mask, iterations=radius) & limb_union
            backing_mask = overlap_zone & (rgba[:, :, 3] > 15) & (~mask)
            keep_mask = mask | backing_mask
            part_rgba[~keep_mask, 3] = 0
            if stump_style == "dried_blood":
                src_rgb = part_rgba[backing_mask, :3].astype(np.float32)
                part_rgba[backing_mask, 0] = np.clip(src_rgb[:, 0] * 0.42 + 44.0, 0, 255).astype(np.uint8)
                part_rgba[backing_mask, 1] = np.clip(src_rgb[:, 1] * 0.14, 0, 255).astype(np.uint8)
                part_rgba[backing_mask, 2] = np.clip(src_rgb[:, 2] * 0.14, 0, 255).astype(np.uint8)
            else:
                part_rgba[backing_mask, :3] = (part_rgba[backing_mask, :3].astype(np.float32) * 0.28).astype(np.uint8)
        else:
            part_rgba[~mask, 3] = 0

        ys, xs = np.where(part_rgba[:, :, 3] > 15)
        if len(ys) == 0:
            continue
        x0, y0 = int(xs.min()), int(ys.min())
        x1, y1 = int(xs.max()) + 1, int(ys.max()) + 1

        piv = pivots.get(part)
        if not piv or len(piv) != 2:
            piv = _compute_pivot(mask, part, (w // 2, h // 2))
        px, py = int(piv[0]), int(piv[1])

        if same_canvas:
            out_img = Image.fromarray(part_rgba, mode="RGBA")
            size_out = [w, h]
            pivot_local = [px, py]
        else:
            out_img = Image.fromarray(part_rgba[y0:y1, x0:x1], mode="RGBA")
            size_out = [x1 - x0, y1 - y0]
            pivot_local = [px - x0, py - y0]

        filename = f"{part}.png"
        buf = io.BytesIO()
        out_img.save(buf, format="PNG")
        files_bytes[filename] = buf.getvalue()
        exported_parts[part] = {
            "file": filename,
            "bbox": [x0, y0, x1, y1],
            "size": size_out,
            "pivot_full": [px, py],
            "pivot_local": pivot_local,
        }

    if not exported_parts:
        raise ValueError("No non-empty layers to export.")

    meta = rig_meta or {}
    layout = {
        "rig_name": safe_name,
        "preset": preset,
        "canvas_size": [w, h],
        "same_canvas": same_canvas,
        "stump_backing": stump_backing,
        "anchor_bottom_center": [w // 2, h],
        "metadata": {
            "display_name": str(meta.get("display_name") or safe_name.replace("_", " ").title()),
            "dismember_mode": str(meta.get("dismember_mode") or "SEVER"),
            "idle_preset": str(meta.get("idle_preset") or "heavy_breath"),
            "gear_notes": str(meta.get("gear_notes") or ""),
            "palette": str(meta.get("palette") or ""),
        },
        "parts": exported_parts,
    }
    files_bytes["rig_layout.json"] = json.dumps(layout, indent=2, ensure_ascii=False).encode("utf-8")

    if generate_tres:
        tres_text = _generate_godot_tres(safe_name, preset, exported_parts, [w, h], rig_meta=rig_meta)
        files_bytes[f"{safe_name}.tres"] = tres_text.encode("utf-8")

    file_entries: list[dict[str, Any]] = []
    for fname, data in files_bytes.items():
        if fname.endswith(".png"):
            file_entries.append({"name": fname, "content": base64.b64encode(data).decode("ascii"), "is_base64": True})
        else:
            file_entries.append({"name": fname, "content": data.decode("utf-8"), "is_base64": False})

    zip_buf = io.BytesIO()
    with zipfile.ZipFile(zip_buf, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
        for fname, data in files_bytes.items():
            zf.writestr(f"{safe_name}/{fname}", data)
    zip_b64 = base64.b64encode(zip_buf.getvalue()).decode("ascii")

    written_path: str | None = None
    if export_dir and export_dir.strip():
        target_dir = os.path.join(export_dir.strip(), safe_name)
        os.makedirs(target_dir, exist_ok=True)
        for fname, data in files_bytes.items():
            with open(os.path.join(target_dir, fname), "wb") as f:
                f.write(data)
        written_path = target_dir

    return {
        "rig_name": safe_name,
        "files": list(files_bytes.keys()),
        "file_entries": file_entries,
        "layout": layout,
        "written_path": written_path,
        "zip_base64": zip_b64,
        "zip_filename": f"{safe_name}_rig.zip",
    }
