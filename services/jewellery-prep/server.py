#!/usr/bin/env python3
"""Lightweight FastAPI server exposing the jewellery_prep pipeline for the Admin UI."""

from __future__ import annotations

import base64
import gc
import logging
import os
import tempfile
import threading
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from jewellery_prep.models import (
    AMAZON_DEFAULT_FILL_RATIO,
    AMAZON_DEFAULT_QUALITY,
    AMAZON_DEFAULT_SIZE,
    AMAZON_MAX_DIMENSION,
    AMAZON_MAX_QUALITY,
    AMAZON_MIN_DIMENSION,
    AMAZON_MIN_FILL_RATIO,
    AMAZON_MIN_QUALITY,
    DEFAULT_MODEL,
)
from jewellery_prep.processing import (
    get_available_rembg_models,
    init_worker_session,
    process_single_image,
    validate_rembg_model,
)
from jewellery_prep.sku import normalize_image_type, sanitize_sku
from jewellery_prep.validation import validate_output_image

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)-7s | %(message)s",
    datefmt="%H:%M:%S",
)
logger = logging.getLogger("jewellery_prep.server")

app = FastAPI(
    title="Amazon Jewellery Image Prep API",
    version="1.0.0",
    description="Local background-removal and Amazon Marketplace compliance endpoint.",
)

_DEFAULT_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
]
_EXTRA_ORIGINS = [
    origin.strip()
    for origin in os.environ.get("ALLOWED_ORIGINS", "").split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_DEFAULT_ORIGINS + _EXTRA_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Guard ONNX session inference across concurrent FastAPI worker threads.
_INFERENCE_LOCK = threading.Lock()


class PrepImageRequest(BaseModel):
    """JSON payload for single-image processing from the Admin UI."""

    filename: str = Field(..., min_length=1)
    image_base64: str = Field(..., min_length=1)
    sku: Optional[str] = None
    image_type: str = "MAIN"
    size: int = Field(default=AMAZON_DEFAULT_SIZE, ge=AMAZON_MIN_DIMENSION, le=AMAZON_MAX_DIMENSION)
    model: str = DEFAULT_MODEL
    soft_shadow: bool = False
    enhance: bool = False
    quality: int = Field(default=AMAZON_DEFAULT_QUALITY, ge=AMAZON_MIN_QUALITY, le=AMAZON_MAX_QUALITY)
    fill_ratio: float = Field(default=AMAZON_DEFAULT_FILL_RATIO, ge=AMAZON_MIN_FILL_RATIO, le=0.96)
    edge_fade_px: int = Field(default=0, ge=0, le=60)


def _decode_base64_image(payload: str) -> bytes:
    """Decode either a raw base64 string or a `data:image/...;base64,...` data URL."""
    raw = payload.strip()
    if raw.startswith("data:") and "," in raw:
        raw = raw.split(",", 1)[1]
    try:
        return base64.b64decode(raw, validate=True)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid base64 image data: {exc}") from exc


@app.get("/api/jewellery-prep/health")
def health_check() -> dict[str, object]:
    """Report server readiness and supported rembg model names."""
    return {
        "status": "ok",
        "default_model": DEFAULT_MODEL,
        "models": sorted(get_available_rembg_models()),
    }


@app.post("/api/jewellery-prep")
def prep_jewellery_image(req: PrepImageRequest) -> dict[str, object]:
    """Process an uploaded jewellery photo into an Amazon-compliant sRGB JPEG."""
    try:
        validate_rembg_model(req.model)
        norm_type = normalize_image_type(req.image_type)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    raw_bytes = _decode_base64_image(req.image_base64)
    src_ext = Path(req.filename).suffix.lower() or ".jpg"
    raw_sku = req.sku.strip() if req.sku and req.sku.strip() else Path(req.filename).stem
    sku = sanitize_sku(raw_sku)
    out_filename = f"{sku}.{norm_type}.jpg"

    with tempfile.TemporaryDirectory(prefix="jewellery_prep_") as tmp_dir:
        tmp_path = Path(tmp_dir)
        in_path = tmp_path / f"input{src_ext}"
        out_path = tmp_path / out_filename
        in_path.write_bytes(raw_bytes)

        try:
            with _INFERENCE_LOCK:
                init_worker_session(
                    req.model,
                    intra_op_threads=min(2, max(1, os.cpu_count() or 2)),
                )
                diag = process_single_image(
                    in_path,
                    out_path,
                    canvas_size=req.size,
                    model_name=req.model,
                    soft_shadow=req.soft_shadow,
                    enhance=req.enhance,
                    quality=req.quality,
                    fill_ratio=req.fill_ratio,
                    edge_fade_px=req.edge_fade_px,
                )
            val = validate_output_image(out_path)
            out_bytes = out_path.read_bytes()
        except Exception as exc:
            logger.exception("Processing failed for %s: %s", req.filename, exc)
            raise HTTPException(status_code=422, detail=f"{type(exc).__name__}: {exc}") from exc
        finally:
            gc.collect()

    encoded_jpeg = base64.b64encode(out_bytes).decode("ascii")
    needs_review = bool(diag.review_reasons) or not val.passed
    if not val.passed:
        status = "FAIL"
    elif diag.review_reasons:
        status = "PASS_WITH_REVIEW"
    else:
        status = "PASS"

    return {
        "filename": out_filename,
        "sku": sku,
        "image_type": norm_type,
        "status": status,
        "needs_manual_review": needs_review,
        "image_data_url": f"data:image/jpeg;base64,{encoded_jpeg}",
        "validation": {
            "passed": val.passed,
            "corners_edges_white": val.corners_edges_white,
            "corner_min_rgb": val.corner_min_rgb,
            "edge_min_rgb": val.edge_min_rgb,
            "non_white_edge_pixels": val.non_white_edge_pixels,
            "fill_percentage": round(val.fill_percentage, 2),
            "fill_valid": val.fill_valid,
            "output_width": val.output_width,
            "output_height": val.output_height,
            "dimensions_valid": val.dimensions_valid,
            "file_size_bytes": val.file_size_bytes,
            "file_size_valid": val.file_size_valid,
            "color_profile_name": val.color_profile_name,
            "color_profile_srgb": val.color_profile_srgb,
            "failure_reasons": val.failure_reasons,
        },
        "diagnostics": {
            "source_width": diag.source_width,
            "source_height": diag.source_height,
            "mask_coverage_pct": round(diag.mask_coverage_pct, 2),
            "bg_fg_contrast_delta_e": round(diag.bg_fg_contrast_delta_e, 2),
            "dark_on_dark": diag.dark_on_dark,
            "poor_segmentation": diag.poor_segmentation,
            "translucent_fraction": round(diag.translucent_fraction, 3),
            "holes_preserved_count": diag.holes_preserved_count,
            "holes_filled_count": diag.holes_filled_count,
            "stray_components_removed": diag.stray_components_removed,
            "upscaled": diag.upscaled,
            "warnings": diag.warnings,
            "review_reasons": diag.review_reasons,
        },
    }


if __name__ == "__main__":
    import uvicorn

    port = int(os.environ.get("PORT", os.environ.get("JEWELLERY_PREP_PORT", "8765")))
    host = os.environ.get("HOST", "127.0.0.1")
    uvicorn.run(app, host=host, port=port, log_level="info")
