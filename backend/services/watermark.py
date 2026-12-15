from __future__ import annotations

import numpy as np
from PIL import Image
from scipy.ndimage import binary_dilation, gaussian_filter, label


def _harmonic_inpaint_rgb(arr_rgb: np.ndarray, mask: np.ndarray, iterations: int = 18) -> np.ndarray:
    """Fill masked RGB pixels smoothly via iterative masked Gaussian diffusion."""
    if not np.any(mask):
        return arr_rgb.copy()

    out = arr_rgb.astype(np.float32).copy()
    valid = (~mask).astype(np.float32)

    # Seed masked pixels with weighted neighborhood mean first to speed convergence
    num = gaussian_filter(out * valid[:, :, None], sigma=(6.0, 6.0, 0.0))
    den = gaussian_filter(valid, sigma=6.0)
    seed = np.where(den[:, :, None] > 1e-4, num / np.maximum(den[:, :, None], 1e-4), out)
    out[mask] = seed[mask]

    # Iterative multi-scale smoothing strictly inside the masked region
    iters = max(4, min(60, int(iterations)))
    for i in range(iters):
        sigma = 3.2 if i < iters // 2 else 1.4
        blurred = gaussian_filter(out, sigma=(sigma, sigma, 0.0))
        out[mask] = blurred[mask]

    # Soft feather on 1px outer seam so there is no hard cut
    seam = binary_dilation(mask, iterations=1) & (~mask)
    if np.any(seam):
        seam_blur = gaussian_filter(out, sigma=(1.0, 1.0, 0.0))
        out[seam] = out[seam] * 0.55 + seam_blur[seam] * 0.45

    return np.clip(out, 0, 255).astype(np.uint8)


def remove_gemini_corner_star(
    image: Image.Image,
    corner: str = "bottom-right",
    size_ratio: float = 0.085,
) -> Image.Image:
    """Detect and cleanly erase the translucent 4-point Gemini star watermark in a corner."""
    rgba = np.array(image.convert("RGBA"), dtype=np.uint8)
    h, w, _ = rgba.shape
    patch_size = int(np.clip(round(min(h, w) * float(size_ratio)), 40, 120))
    pad = max(12, patch_size // 4)
    region_size = min(patch_size + pad, min(h, w))

    if corner == "bottom-left":
        y0, y1 = max(0, h - region_size), h
        x0, x1 = 0, min(w, region_size)
    elif corner == "top-right":
        y0, y1 = 0, min(h, region_size)
        x0, x1 = max(0, w - region_size), w
    elif corner == "top-left":
        y0, y1 = 0, min(h, region_size)
        x0, x1 = 0, min(w, region_size)
    else:  # bottom-right
        y0, y1 = max(0, h - region_size), h
        x0, x1 = max(0, w - region_size), w

    roi = rgba[y0:y1, x0:x1].copy()
    roi_rgb = roi[:, :, :3].astype(np.float32)
    roi_a = roi[:, :, 3]
    rh, rw = roi_rgb.shape[:2]

    # Estimate local background brightness from blurred ROI median/low-pass
    luma = roi_rgb.mean(axis=2)
    smooth_bg = gaussian_filter(luma, sigma=max(8.0, min(rh, rw) * 0.16))
    border_vals = np.concatenate([
        luma[:6, :].ravel(),
        luma[-6:, :].ravel(),
        luma[:, :6].ravel(),
        luma[:, -6:].ravel(),
    ])
    local_bg = np.minimum(smooth_bg, float(np.median(border_vals)) + 18.0)

    # Detect bright star-like anomaly relative to local background (handles both light and dark scenes)
    diff = luma - smooth_bg
    diff_global = luma - local_bg
    score = np.maximum(diff, diff_global * 0.65)
    anomaly = (score > 14.0) & (roi_a > 10)

    # Prefer the largest centered connected component inside the corner patch (not touching extreme outer edge noise)
    lbl, n = label(anomaly)
    mask = np.zeros((rh, rw), dtype=bool)
    if n > 0:
        best_label = 0
        best_score = 0.0
        cy, cx = rh * 0.52, rw * 0.52
        for k in range(1, n + 1):
            comp = lbl == k
            area = int(comp.sum())
            if area < 12:
                continue
            ys, xs = np.where(comp)
            dist_center = float(np.hypot(ys.mean() - cy, xs.mean() - cx))
            weight = area / (1.0 + dist_center * 0.08)
            if weight > best_score:
                best_score = weight
                best_label = k
        if best_label > 0:
            mask = binary_dilation(lbl == best_label, iterations=3)

    # Fallback: if anomaly detector finds nothing obvious, gently target the inner diamond star footprint
    if not np.any(mask):
        yy, xx = np.mgrid[0:rh, 0:rw]
        cy, cx = rh * 0.54, rw * 0.54
        r = min(rh, rw) * 0.28
        diamond = (np.abs(yy - cy) + np.abs(xx - cx)) <= r
        mask = diamond & (roi_a > 10)

    # Inverse-blend hint where scene is dark/flat + harmonic diffusion fill
    restored_rgb = _harmonic_inpaint_rgb(roi[:, :, :3], mask, iterations=20)
    rgba[y0:y1, x0:x1, :3] = restored_rgb
    return Image.fromarray(rgba, mode="RGBA")


def inpaint_mask(image: Image.Image, mask_image: Image.Image, iterations: int = 18) -> Image.Image:
    """Inpaint user-drawn watermark/logo mask region (alpha > 10 or red > 128)."""
    rgba = np.array(image.convert("RGBA"), dtype=np.uint8)
    h, w, _ = rgba.shape
    mask_rgba = np.array(mask_image.convert("RGBA").resize((w, h), Image.Resampling.NEAREST), dtype=np.uint8)

    # Accept either opaque alpha mask or painted red/white mask on dark canvas
    mask = (mask_rgba[:, :, 3] > 20) & (
        (mask_rgba[:, :, 0] > 120) | (mask_rgba[:, :, 1] > 120) | (mask_rgba[:, :, 2] > 120)
    )
    if not np.any(mask):
        mask = mask_rgba[:, :, 3] > 10

    if not np.any(mask):
        return Image.fromarray(rgba, mode="RGBA")

    # Slight dilation catches anti-aliased edges around logos
    mask = binary_dilation(mask, iterations=2)
    out = rgba.copy()
    out[:, :, :3] = _harmonic_inpaint_rgb(rgba[:, :, :3], mask, iterations=iterations)
    return Image.fromarray(out, mode="RGBA")
