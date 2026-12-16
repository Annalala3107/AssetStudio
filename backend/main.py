from __future__ import annotations

import base64
import io
import os
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image
from pydantic import BaseModel, Field

from services.bg_removal import SUPPORTED_MODELS, remove_bg_ai, remove_bg_chroma
from services.prompt_engine import generate_prompt
from services.rig_slicer import auto_segment_limbs, export_rig
from services.spritesheet import slice_and_assemble
from services.watermark import inpaint_mask, remove_gemini_corner_star

DEFAULT_GODOT_DIR = r"E:\VetNut1000Nam_Godot\assets"
DEFAULT_EXPORTS_DIR = r"E:\Tools\AssetStudio\exports"
ALLOWED_SAVE_ROOTS = (
    os.path.normcase(os.path.abspath(r"E:\VetNut1000Nam_Godot")),
    os.path.normcase(os.path.abspath(r"E:\Game")),
    os.path.normcase(os.path.abspath(r"E:\Tools\AssetStudio")),
)

FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"

app = FastAPI(title="Rift Asset Studio API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _decode_image(b64_str: str) -> Image.Image:
    if not b64_str:
        raise HTTPException(status_code=400, detail="Missing image data.")
    raw = b64_str.split(",", 1)[1] if b64_str.startswith("data:") and "," in b64_str else b64_str
    try:
        data = base64.b64decode(raw)
        return Image.open(io.BytesIO(data)).convert("RGBA")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid image data: {exc}") from exc


def _encode_image(img: Image.Image) -> str:
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _check_safe_path(target_path: str) -> str:
    abs_target = os.path.abspath(target_path)
    norm_target = os.path.normcase(abs_target)
    if not any(norm_target == root or norm_target.startswith(root + os.sep) for root in ALLOWED_SAVE_ROOTS):
        raise HTTPException(
            status_code=403,
            detail=f"Export path must be inside E:\\VetNut1000Nam_Godot, E:\\Game, or E:\\Tools\\AssetStudio. Got: {abs_target}",
        )
    return abs_target


# ---------- Schemas ----------

class PromptRequest(BaseModel):
    pipeline: str = "vet_nut_gothic"
    asset_type: str = "enemy_modular_6"
    subject: str = "Gate Guard with rusted halberd and iron shoulder lantern"
    gear: str = ""
    palette: str = ""
    archetype: str = "studio_64"
    perspective: str = "iso8"
    direction: str = "SE"
    nb3_step: str = "ref1_character"
    style_hint: str = "Western Fantasy"


class RemoveBgAiRequest(BaseModel):
    image_base64: str
    model_name: str = "isnet-general-use"
    alpha_matting: bool = False
    fg_threshold: int = 240
    bg_threshold: int = 10
    erode_size: int = 10


class RemoveBgChromaRequest(BaseModel):
    image_base64: str
    key_hex: str = "#FF00FF"
    tolerance: int = 45
    despill: float = 0.7
    border_flood: bool = True


class RemoveWatermarkRequest(BaseModel):
    image_base64: str
    mode: str = "auto_gemini"
    corner: str = "bottom-right"
    size_ratio: float = 0.085
    mask_base64: str | None = None
    iterations: int = 18


class CropResizeRequest(BaseModel):
    image_base64: str
    crop_x: int | None = None
    crop_y: int | None = None
    crop_w: int | None = None
    crop_h: int | None = None
    target_w: int | None = None
    target_h: int | None = None
    pad_square: bool = False
    pixel_art: bool = False


class SaveToDiskRequest(BaseModel):
    image_base64: str
    target_path: str


class RigAutoSegmentRequest(BaseModel):
    image_base64: str
    preset: str = "enemy_6"


class RigExportRequest(BaseModel):
    image_base64: str
    masks: dict[str, str] = Field(default_factory=dict)
    pivots: dict[str, list[int]] = Field(default_factory=dict)
    rig_name: str = "enemy_rig"
    preset: str = "enemy_6"
    same_canvas: bool = True
    stump_backing: bool = True
    generate_tres: bool = True
    export_dir: str | None = None
    rig_meta: dict[str, Any] | None = None
    overlap_px: int = 8
    stump_style: str = "dark_shadow"


class SpriteSheetSliceRequest(BaseModel):
    image_base64: str
    cols: int = 4
    rows: int = 2
    chroma_hex: str | None = None
    tolerance: int = 45
    despill: float = 0.7
    align_foot: bool = True
    cell_size: int | None = None
    mirror_mode: str = "none"
    pixel_clean: bool = False
    alpha_threshold: int = 128


# ---------- Endpoints ----------

@app.get("/api/health")
def health() -> dict[str, Any]:
    rembg_available = False
    try:
        import rembg  # noqa: F401
        import onnxruntime  # noqa: F401
        rembg_available = True
    except Exception:
        rembg_available = False
    return {
        "status": "ok",
        "rembg_available": rembg_available,
        "supported_ai_models": list(SUPPORTED_MODELS),
        "default_godot_dir": DEFAULT_GODOT_DIR,
        "default_exports_dir": DEFAULT_EXPORTS_DIR,
        "godot_dir_exists": os.path.isdir(DEFAULT_GODOT_DIR),
    }


@app.post("/api/prompt/generate")
def api_generate_prompt(req: PromptRequest) -> dict[str, Any]:
    return generate_prompt(req.model_dump())


@app.post("/api/image/remove-bg-ai")
def api_remove_bg_ai(req: RemoveBgAiRequest) -> dict[str, Any]:
    img = _decode_image(req.image_base64)
    try:
        out = remove_bg_ai(
            img,
            model_name=req.model_name,
            alpha_matting=req.alpha_matting,
            fg_threshold=req.fg_threshold,
            bg_threshold=req.bg_threshold,
            erode_size=req.erode_size,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"AI background removal failed: {exc}") from exc
    return {"image_base64": _encode_image(out), "width": out.width, "height": out.height}


@app.post("/api/image/remove-bg-chroma")
def api_remove_bg_chroma(req: RemoveBgChromaRequest) -> dict[str, Any]:
    img = _decode_image(req.image_base64)
    try:
        out = remove_bg_chroma(
            img,
            key_hex=req.key_hex,
            tolerance=req.tolerance,
            despill=req.despill,
            border_flood=req.border_flood,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"image_base64": _encode_image(out), "width": out.width, "height": out.height}


@app.post("/api/image/remove-watermark")
def api_remove_watermark(req: RemoveWatermarkRequest) -> dict[str, Any]:
    img = _decode_image(req.image_base64)
    if req.mode == "auto_gemini":
        out = remove_gemini_corner_star(img, corner=req.corner, size_ratio=req.size_ratio)
    elif req.mode == "mask_inpaint":
        if not req.mask_base64:
            raise HTTPException(status_code=400, detail="mask_base64 is required for mask_inpaint mode.")
        mask_img = _decode_image(req.mask_base64)
        out = inpaint_mask(img, mask_img, iterations=req.iterations)
    else:
        raise HTTPException(status_code=400, detail=f"Unsupported watermark mode: {req.mode}")
    return {"image_base64": _encode_image(out), "width": out.width, "height": out.height}


@app.post("/api/image/crop-resize")
def api_crop_resize(req: CropResizeRequest) -> dict[str, Any]:
    img = _decode_image(req.image_base64)
    if req.crop_w and req.crop_h and req.crop_x is not None and req.crop_y is not None:
        x0 = max(0, req.crop_x)
        y0 = max(0, req.crop_y)
        x1 = min(img.width, x0 + req.crop_w)
        y1 = min(img.height, y0 + req.crop_h)
        if x1 > x0 and y1 > y0:
            img = img.crop((x0, y0, x1, y1))

    if req.pad_square and img.width != img.height:
        side = max(img.width, img.height)
        sq = Image.new("RGBA", (side, side), (0, 0, 0, 0))
        sq.paste(img, ((side - img.width) // 2, (side - img.height) // 2), img)
        img = sq

    if req.target_w and req.target_h and req.target_w > 0 and req.target_h > 0:
        resample = Image.Resampling.NEAREST if req.pixel_art else Image.Resampling.LANCZOS
        img = img.resize((req.target_w, req.target_h), resample)

    return {"image_base64": _encode_image(img), "width": img.width, "height": img.height}


@app.post("/api/image/save-to-disk")
def api_save_to_disk(req: SaveToDiskRequest) -> dict[str, Any]:
    img = _decode_image(req.image_base64)
    safe_path = _check_safe_path(req.target_path)
    os.makedirs(os.path.dirname(safe_path), exist_ok=True)
    img.save(safe_path, format="PNG")
    return {"saved_path": safe_path, "width": img.width, "height": img.height}


@app.post("/api/rig/auto-segment")
def api_rig_auto_segment(req: RigAutoSegmentRequest) -> dict[str, Any]:
    img = _decode_image(req.image_base64)
    try:
        return auto_segment_limbs(img, preset=req.preset)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/rig/export")
def api_rig_export(req: RigExportRequest) -> dict[str, Any]:
    img = _decode_image(req.image_base64)
    decoded_masks: dict[str, Image.Image] = {}
    for part, m_b64 in req.masks.items():
        if m_b64:
            decoded_masks[part] = _decode_image(m_b64)

    safe_export_dir: str | None = None
    if req.export_dir and req.export_dir.strip():
        safe_export_dir = _check_safe_path(req.export_dir.strip())

    try:
        return export_rig(
            base_image=img,
            layer_masks=decoded_masks,
            pivots=req.pivots,
            rig_name=req.rig_name,
            preset=req.preset,
            same_canvas=req.same_canvas,
            stump_backing=req.stump_backing,
            generate_tres=req.generate_tres,
            export_dir=safe_export_dir,
            rig_meta=req.rig_meta,
            overlap_px=req.overlap_px,
            stump_style=req.stump_style,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/spritesheet/slice")
def api_spritesheet_slice(req: SpriteSheetSliceRequest) -> dict[str, Any]:
    img = _decode_image(req.image_base64)
    try:
        return slice_and_assemble(
            image=img,
            cols=req.cols,
            rows=req.rows,
            chroma_hex=req.chroma_hex or None,
            tolerance=req.tolerance,
            despill=req.despill,
            align_foot=req.align_foot,
            cell_size=req.cell_size,
            mirror_mode=req.mirror_mode,
            pixel_clean=req.pixel_clean,
            alpha_threshold=req.alpha_threshold,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


# ---------- Static Frontend ----------

if FRONTEND_DIST.is_dir():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API route not found.")
        candidate = FRONTEND_DIST / full_path
        if full_path and candidate.is_file():
            return FileResponse(str(candidate))
        return FileResponse(str(FRONTEND_DIST / "index.html"))
