from __future__ import annotations

import base64
import io
from typing import Any

import numpy as np
from PIL import Image, ImageOps

from .bg_removal import remove_bg_chroma


def _image_to_b64(img: Image.Image) -> str:
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _fit_cell(
    cell: Image.Image,
    target_w: int,
    target_h: int,
    align_foot: bool,
    foot_pad: int = 2,
    pixel_clean: bool = False,
    alpha_threshold: int = 128,
) -> Image.Image:
    rgba = np.array(cell.convert("RGBA"), dtype=np.uint8)
    if pixel_clean:
        thresh = int(np.clip(alpha_threshold, 1, 254))
        rgba[:, :, 3] = np.where(rgba[:, :, 3] >= thresh, 255, 0).astype(np.uint8)
        cell = Image.fromarray(rgba, mode="RGBA")
    ys, xs = np.where(rgba[:, :, 3] > 15)
    canvas = Image.new("RGBA", (target_w, target_h), (0, 0, 0, 0))
    if len(ys) == 0:
        return canvas

    x0, y0 = int(xs.min()), int(ys.min())
    x1, y1 = int(xs.max()) + 1, int(ys.max()) + 1
    cropped = cell.crop((x0, y0, x1, y1))
    cw, ch = cropped.size

    # Scale down cleanly only if cropped content exceeds cell size (preserve crisp pixel art when fitting)
    if cw > target_w or ch > target_h:
        scale = min(target_w / float(cw), target_h / float(ch))
        new_w = max(1, int(round(cw * scale)))
        new_h = max(1, int(round(ch * scale)))
        resample = (
            Image.Resampling.NEAREST
            if pixel_clean or max(target_w, target_h) <= 128
            else Image.Resampling.LANCZOS
        )
        cropped = cropped.resize((new_w, new_h), resample)
        cw, ch = cropped.size

    dx = (target_w - cw) // 2
    if align_foot:
        dy = max(0, target_h - ch - foot_pad)
    else:
        dy = (target_h - ch) // 2
    canvas.paste(cropped, (dx, dy), cropped)
    return canvas


def slice_and_assemble(
    image: Image.Image,
    cols: int,
    rows: int,
    chroma_hex: str | None = None,
    tolerance: int = 45,
    despill: float = 0.7,
    align_foot: bool = True,
    cell_size: int | None = None,
    mirror_mode: str = "none",
    pixel_clean: bool = False,
    alpha_threshold: int = 128,
) -> dict[str, Any]:
    """Slice a sprite sheet grid, optionally key background, align feet, and auto-mirror 5->8 or 3->4 directions."""
    cols = max(1, int(cols))
    rows = max(1, int(rows))

    work = image.convert("RGBA")
    if chroma_hex:
        work = remove_bg_chroma(work, key_hex=chroma_hex, tolerance=tolerance, despill=despill, border_flood=True)

    sw, sh = work.size
    raw_cw = max(1, sw // cols)
    raw_ch = max(1, sh // rows)
    out_cw = int(cell_size) if cell_size and cell_size > 0 else raw_cw
    out_ch = int(cell_size) if cell_size and cell_size > 0 else raw_ch

    # Extract grid cells row by row
    grid_rows: list[list[Image.Image]] = []
    for r in range(rows):
        row_frames: list[Image.Image] = []
        for c in range(cols):
            box = (c * raw_cw, r * raw_ch, (c + 1) * raw_cw if c < cols - 1 else sw, (r + 1) * raw_ch if r < rows - 1 else sh)
            cell = work.crop(box)
            row_frames.append(
                _fit_cell(
                    cell,
                    out_cw,
                    out_ch,
                    align_foot=align_foot,
                    pixel_clean=pixel_clean,
                    alpha_threshold=alpha_threshold,
                )
            )
        grid_rows.append(row_frames)

    directions: list[str] = []
    final_rows: list[list[Image.Image]] = grid_rows

    if mirror_mode == "5to8":
        if rows == 5:
            # 5 rows (S, SE, E, NE, N) -> append mirrored NW<-NE, W<-E, SW<-SE rows
            directions = ["S", "SE", "E", "NE", "N", "NW", "W", "SW"]
            final_rows = grid_rows + [
                [ImageOps.mirror(f) for f in grid_rows[3]],
                [ImageOps.mirror(f) for f in grid_rows[2]],
                [ImageOps.mirror(f) for f in grid_rows[1]],
            ]
        elif cols == 5 and rows >= 1:
            # 5 columns (S, SE, E, NE, N) -> arrange as 8 columns per row
            directions = ["S", "SE", "E", "NE", "N", "NW", "W", "SW"]
            final_rows = []
            for row in grid_rows:
                final_rows.append(
                    row + [ImageOps.mirror(row[3]), ImageOps.mirror(row[2]), ImageOps.mirror(row[1])]
                )
        else:
            directions = [f"row_{i}" for i in range(rows)]
    elif mirror_mode == "3to4":
        if rows == 3:
            # 3 rows (S, E, N) -> append W<-E
            directions = ["S", "E", "N", "W"]
            final_rows = grid_rows + [[ImageOps.mirror(f) for f in grid_rows[1]]]
        elif cols == 3 and rows >= 1:
            directions = ["S", "E", "N", "W"]
            final_rows = [row + [ImageOps.mirror(row[1])] for row in grid_rows]
        else:
            directions = [f"row_{i}" for i in range(rows)]
    else:
        directions = [f"row_{i}" for i in range(len(final_rows))]

    out_rows = len(final_rows)
    out_cols = len(final_rows[0]) if out_rows > 0 else 0
    sheet = Image.new("RGBA", (out_cols * out_cw, out_rows * out_ch), (0, 0, 0, 0))
    frames_b64: list[list[str]] = []
    for r, row in enumerate(final_rows):
        row_b64: list[str] = []
        for c, frame in enumerate(row):
            sheet.paste(frame, (c * out_cw, r * out_ch), frame)
            row_b64.append(_image_to_b64(frame))
        frames_b64.append(row_b64)

    recommended_fps = 10 if out_cols >= 8 else (8 if out_cols >= 4 else 4)
    return {
        "sheet_base64": _image_to_b64(sheet),
        "frames": frames_b64,
        "metadata": {
            "cols": out_cols,
            "rows": out_rows,
            "frame_width": out_cw,
            "frame_height": out_ch,
            "sheet_width": sheet.width,
            "sheet_height": sheet.height,
            "directions": directions,
            "mirror_mode": mirror_mode,
            "foot_aligned": align_foot,
            "recommended_fps": recommended_fps,
        },
    }
