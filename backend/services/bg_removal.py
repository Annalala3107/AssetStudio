from __future__ import annotations

import threading
from typing import Any

import numpy as np
from PIL import Image
from scipy.ndimage import binary_dilation, label

_SESSION_LOCK = threading.Lock()
_SESSION_CACHE: dict[str, Any] = {}

SUPPORTED_MODELS = ("isnet-general-use", "isnet-anime", "u2net")


def _get_rembg_session(model_name: str) -> Any:
    if model_name not in SUPPORTED_MODELS:
        raise ValueError(f"Unsupported model '{model_name}'. Choose from {SUPPORTED_MODELS}.")
    with _SESSION_LOCK:
        if model_name not in _SESSION_CACHE:
            from rembg import new_session

            _SESSION_CACHE[model_name] = new_session(model_name)
        return _SESSION_CACHE[model_name]


def remove_bg_ai(
    image: Image.Image,
    model_name: str = "isnet-general-use",
    alpha_matting: bool = False,
    fg_threshold: int = 240,
    bg_threshold: int = 10,
    erode_size: int = 10,
) -> Image.Image:
    """Remove image background offline using rembg ONNX models (lazy-loaded & cached)."""
    from rembg import remove

    session = _get_rembg_session(model_name)
    rgba = image.convert("RGBA")
    result = remove(
        rgba,
        session=session,
        alpha_matting=alpha_matting,
        alpha_matting_foreground_threshold=int(np.clip(fg_threshold, 1, 255)),
        alpha_matting_background_threshold=int(np.clip(bg_threshold, 0, 254)),
        alpha_matting_erode_size=int(np.clip(erode_size, 0, 40)),
    )
    if not isinstance(result, Image.Image):
        from io import BytesIO

        result = Image.open(BytesIO(result))
    return result.convert("RGBA")


def hex_to_rgb(key_hex: str) -> tuple[int, int, int]:
    cleaned = key_hex.strip().lstrip("#")
    if len(cleaned) == 3:
        cleaned = "".join(c * 2 for c in cleaned)
    if len(cleaned) != 6:
        raise ValueError(f"Invalid hex color: {key_hex}")
    return int(cleaned[0:2], 16), int(cleaned[2:4], 16), int(cleaned[4:6], 16)


def remove_bg_chroma(
    image: Image.Image,
    key_hex: str = "#FF00FF",
    tolerance: int = 45,
    despill: float = 0.7,
    border_flood: bool = True,
) -> Image.Image:
    """Remove flat chroma background (#FF00FF, #00FF00, #0b0b0d, etc.) with optional border flood-fill and edge despill."""
    rgba = np.array(image.convert("RGBA"), dtype=np.uint8)
    h, w, _ = rgba.shape
    kr, kg, kb = hex_to_rgb(key_hex)
    rgb_f = rgba[:, :, :3].astype(np.float32)
    key_vec = np.array([kr, kg, kb], dtype=np.float32)

    dist = np.linalg.norm(rgb_f - key_vec[None, None, :], axis=2)
    tol = float(max(0, tolerance))
    candidate = dist <= tol

    if border_flood:
        lbl, _ = label(candidate)
        border_labels = set()
        border_labels.update(np.unique(lbl[0, :]).tolist())
        border_labels.update(np.unique(lbl[-1, :]).tolist())
        border_labels.update(np.unique(lbl[:, 0]).tolist())
        border_labels.update(np.unique(lbl[:, -1]).tolist())
        border_labels.discard(0)
        if border_labels:
            bg_mask = np.isin(lbl, list(border_labels))
        else:
            bg_mask = np.zeros((h, w), dtype=bool)
    else:
        bg_mask = candidate

    out = rgba.copy()
    out[bg_mask, 3] = 0

    despill_f = float(np.clip(despill, 0.0, 1.0))
    if despill_f > 0.0 and np.any(bg_mask):
        # Soft feather on immediate 1px rim & spill removal on 2px rim
        fg_mask = ~bg_mask
        edge_1px = binary_dilation(bg_mask, iterations=1) & fg_mask
        edge_2px = binary_dilation(bg_mask, iterations=2) & fg_mask

        # Partial alpha ramp where color is still somewhat close to key
        soft_tol = tol + max(25.0, tol * 0.65)
        soft_zone = edge_1px & (dist < soft_tol)
        if np.any(soft_zone):
            ratio = np.clip((dist[soft_zone] - tol) / max(soft_tol - tol, 1.0), 0.0, 1.0)
            out[soft_zone, 3] = (out[soft_zone, 3].astype(np.float32) * (0.25 + 0.75 * ratio)).astype(np.uint8)

        # Channel-aware despill for magenta/green/blue keys
        if np.any(edge_2px):
            er = out[edge_2px, 0].astype(np.float32)
            eg = out[edge_2px, 1].astype(np.float32)
            eb = out[edge_2px, 2].astype(np.float32)
            if kr > 180 and kb > 180 and kg < 100:
                # Magenta key: clamp R and B excess above G
                target_r = np.minimum(er, eg + (er - eg) * (1.0 - despill_f * 0.75))
                target_b = np.minimum(eb, eg + (eb - eg) * (1.0 - despill_f * 0.75))
                excess = (er + eb) * 0.5 - eg
                spill_mask = excess > 15.0
                er = np.where(spill_mask, target_r, er)
                eb = np.where(spill_mask, target_b, eb)
                out[edge_2px, 0] = np.clip(er, 0, 255).astype(np.uint8)
                out[edge_2px, 2] = np.clip(eb, 0, 255).astype(np.uint8)
            elif kg > 180 and kr < 100 and kb < 100:
                # Green key: clamp G excess above max(R, B)
                limit = np.maximum(er, eb)
                target_g = np.minimum(eg, limit + (eg - limit) * (1.0 - despill_f * 0.8))
                spill_mask = eg > limit + 10.0
                eg = np.where(spill_mask, target_g, eg)
                out[edge_2px, 1] = np.clip(eg, 0, 255).astype(np.uint8)
            elif kb > 180 and kr < 100 and kg < 100:
                # Blue key
                limit = np.maximum(er, eg)
                target_b = np.minimum(eb, limit + (eb - limit) * (1.0 - despill_f * 0.8))
                spill_mask = eb > limit + 10.0
                eb = np.where(spill_mask, target_b, eb)
                out[edge_2px, 2] = np.clip(eb, 0, 255).astype(np.uint8)
            else:
                # Generic key color pull-away inside 1px rim
                out[edge_2px, 0] = np.clip(er * (1.0 - 0.15 * despill_f), 0, 255).astype(np.uint8)
                out[edge_2px, 1] = np.clip(eg * (1.0 - 0.15 * despill_f), 0, 255).astype(np.uint8)
                out[edge_2px, 2] = np.clip(eb * (1.0 - 0.15 * despill_f), 0, 255).astype(np.uint8)

    return Image.fromarray(out, mode="RGBA")
