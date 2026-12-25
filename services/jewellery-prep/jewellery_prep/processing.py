"""Core image processing pipeline for Amazon-compliant jewellery product photos."""

from __future__ import annotations

import io
import logging
import math
import os
import tempfile
from pathlib import Path
from typing import Any, Callable, Optional

import numpy as np
from PIL import Image, ImageCms, ImageFilter, ImageOps
from scipy import ndimage
from skimage.color import lab2rgb, rgb2lab

from .models import (
    AMAZON_MAX_FILE_BYTES,
    AMAZON_MIN_QUALITY,
    DEFAULT_MODEL,
    SegmentationDiagnostics,
)

logger = logging.getLogger(__name__)

# Try registering HEIC/HEIF support at import time if pillow-heif is installed.
try:
    import pillow_heif

    pillow_heif.register_heif_opener()
    _HEIF_AVAILABLE = True
except ImportError:
    _HEIF_AVAILABLE = False

_SRGB_PROFILE_BYTES: Optional[bytes] = None
_WORKER_SESSION: Any = None
_WORKER_MODEL: Optional[str] = None

_STRUCT_8 = np.ones((3, 3), dtype=bool)
_STRUCT_4 = np.array(
    [[False, True, False], [True, True, True], [False, True, False]], dtype=bool
)


def get_srgb_icc_bytes() -> bytes:
    """Return cached canonical sRGB ICC profile bytes."""
    global _SRGB_PROFILE_BYTES
    if _SRGB_PROFILE_BYTES is None:
        profile = ImageCms.createProfile("sRGB")
        _SRGB_PROFILE_BYTES = ImageCms.ImageCmsProfile(profile).tobytes()
    return _SRGB_PROFILE_BYTES


def get_available_rembg_models() -> list[str]:
    """Return model names supported by the installed `rembg` package."""
    try:
        from rembg import sessions

        return list(sessions.sessions_names)
    except ImportError as exc:
        raise RuntimeError(
            "rembg is not installed. Install dependencies with: pip install -r requirements.txt"
        ) from exc


def validate_rembg_model(model_name: str) -> None:
    """Validate that `model_name` is recognized by the installed `rembg` version."""
    available = get_available_rembg_models()
    if model_name not in available:
        raise ValueError(
            f"Unsupported rembg model '{model_name}'. "
            f"Available models: {', '.join(sorted(available))}"
        )


def init_worker_session(model_name: str = DEFAULT_MODEL, intra_op_threads: int = 1) -> Any:
    """Create (and cache per process) a `rembg` ONNX Runtime session."""
    global _WORKER_SESSION, _WORKER_MODEL
    if _WORKER_SESSION is not None and _WORKER_MODEL == model_name:
        return _WORKER_SESSION

    import onnxruntime as ort
    from rembg import new_session

    sess_opts = ort.SessionOptions()
    sess_opts.intra_op_num_threads = max(1, intra_op_threads)
    sess_opts.inter_op_num_threads = 1
    sess_opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL

    logger.debug(
        "Loading rembg model '%s' in PID %d (intra_op_threads=%d)...",
        model_name,
        os.getpid(),
        sess_opts.intra_op_num_threads,
    )
    _WORKER_SESSION = new_session(model_name, sess_opts=sess_opts)
    _WORKER_MODEL = model_name
    return _WORKER_SESSION


def predict_alpha_mask(rgb_image: Image.Image, model_name: str) -> np.ndarray:
    """Run `rembg` background segmentation and return raw uint8 alpha mask `(H, W)`."""
    from rembg import remove

    session = init_worker_session(model_name=model_name)
    # Keep `post_process_mask=False` so rembg does not run morphological opening,
    # which would erode thin necklace chains, threads, and delicate clasps.
    mask_img = remove(
        rgb_image,
        session=session,
        only_mask=True,
        post_process_mask=False,
    )
    if not isinstance(mask_img, Image.Image):
        mask_img = Image.fromarray(np.asarray(mask_img))
    mask = np.asarray(mask_img.convert("L"), dtype=np.uint8)
    if mask.shape != (rgb_image.height, rgb_image.width):
        mask = np.asarray(
            mask_img.convert("L").resize(rgb_image.size, Image.Resampling.BILINEAR),
            dtype=np.uint8,
        )
    return mask


def _is_srgb_profile(icc_bytes: bytes) -> bool:
    """Return True if an embedded ICC profile already describes sRGB."""
    try:
        profile = ImageCms.ImageCmsProfile(io.BytesIO(icc_bytes))
        desc = (ImageCms.getProfileDescription(profile) or "").lower()
        name = (ImageCms.getProfileName(profile) or "").lower()
        return "srgb" in desc or "srgb" in name
    except (OSError, ImageCms.PyCMSError):
        return False


def load_image_as_srgb(path: Path) -> tuple[Image.Image, Optional[np.ndarray]]:
    """Open an image, fix EXIF orientation, and convert embedded color space to sRGB.

    Returns:
        `(rgb_image, existing_alpha)` where `existing_alpha` is a `uint8` array
        only when the input image already has substantial transparency (e.g., an
        already cut-out PNG), otherwise `None`.
    """
    ext = path.suffix.lower()
    if ext in {".heic", ".heif"} and not _HEIF_AVAILABLE:
        raise RuntimeError(
            f"Cannot read '{path.name}': HEIC/HEIF support requires 'pillow-heif'. "
            "Install it with: pip install pillow-heif"
        )

    with Image.open(path) as raw_img:
        icc_bytes: Optional[bytes] = raw_img.info.get("icc_profile")
        img = ImageOps.exif_transpose(raw_img)
        if icc_bytes is None:
            icc_bytes = img.info.get("icc_profile")

        existing_alpha: Optional[np.ndarray] = None
        has_alpha = img.mode in {"RGBA", "LA", "PA"} or (
            img.mode == "P" and "transparency" in img.info
        )
        if has_alpha:
            rgba = img.convert("RGBA")
            alpha_arr = np.asarray(rgba.getchannel("A"), dtype=np.uint8)
            transparent_frac = float((alpha_arr < 200).mean())
            opaque_frac = float((alpha_arr >= 50).mean())
            if transparent_frac >= 0.05 and opaque_frac >= 0.01:
                existing_alpha = alpha_arr.copy()
            rgb_img = rgba.convert("RGB")
        else:
            rgb_img = img.convert("RGB")

        if icc_bytes and not _is_srgb_profile(icc_bytes):
            try:
                src_profile = ImageCms.ImageCmsProfile(io.BytesIO(icc_bytes))
                dst_profile = ImageCms.createProfile("sRGB")
                converted = ImageCms.profileToProfile(
                    rgb_img,
                    src_profile,
                    dst_profile,
                    outputMode="RGB",
                    renderingIntent=ImageCms.Intent.PERCEPTUAL,
                )
                if converted is not None:
                    rgb_img = converted
                    logger.debug("Converted ICC profile to sRGB for %s", path.name)
            except (OSError, ImageCms.PyCMSError) as exc:
                logger.warning(
                    "Could not convert ICC profile for %s (%s); continuing as RGB.",
                    path.name,
                    exc,
                )

        # Ensure pixel buffers are materialized before closing the file handle.
        return rgb_img.copy(), existing_alpha


def _rgb_pixels_to_lab(rgb_u8: np.ndarray) -> np.ndarray:
    """Convert an `(N, 3)` uint8 RGB array to `(N, 3)` float32 CIE Lab."""
    if rgb_u8.size == 0:
        return np.empty((0, 3), dtype=np.float32)
    arr = (rgb_u8.astype(np.float32) / 255.0).reshape(-1, 1, 3)
    return rgb2lab(arr).reshape(-1, 3).astype(np.float32)


def _sample_median_lab(
    rgb_u8: np.ndarray, mask: np.ndarray, max_samples: int = 12000
) -> tuple[np.ndarray, np.ndarray]:
    """Return `(median_rgb_u8_f32, median_lab_f32)` from masked pixels."""
    coords = np.flatnonzero(mask)
    if coords.size == 0:
        return np.array([255.0, 255.0, 255.0], dtype=np.float32), np.array(
            [100.0, 0.0, 0.0], dtype=np.float32
        )
    if coords.size > max_samples:
        step = max(1, coords.size // max_samples)
        coords = coords[::step][:max_samples]
    flat_rgb = rgb_u8.reshape(-1, 3)[coords]
    med_rgb = np.median(flat_rgb, axis=0).astype(np.float32)
    med_lab = np.median(_rgb_pixels_to_lab(flat_rgb), axis=0).astype(np.float32)
    return med_rgb, med_lab


def _bbox_from_mask(mask: np.ndarray) -> Optional[tuple[int, int, int, int]]:
    """Return tight `(y0, x0, y1, x1)` inclusive-exclusive bounding box or None."""
    ys, xs = np.nonzero(mask)
    if ys.size == 0:
        return None
    return int(ys.min()), int(xs.min()), int(ys.max()) + 1, int(xs.max()) + 1


def _filter_stray_components(
    alpha: np.ndarray, scale: float
) -> tuple[np.ndarray, int, int]:
    """Keep main jewellery, connected thin chains, and nearby charms/pairs.

    Uses hysteresis thresholding (`core >= 0.50`, `candidate >= 0.10`) so thin
    necklace threads and chains attached to beads survive without keeping stray
    distant background specks.
    """
    candidate = alpha >= 0.10
    labeled, num_features = ndimage.label(candidate, structure=_STRUCT_8)
    if num_features == 0:
        return np.zeros_like(alpha), 0, 0

    areas = ndimage.sum(candidate, labeled, index=range(1, num_features + 1))
    areas = np.asarray(areas, dtype=np.float64)
    main_idx = int(np.argmax(areas)) + 1
    main_area = float(areas[main_idx - 1])

    slices = ndimage.find_objects(labeled)
    main_sl = slices[main_idx - 1]
    assert main_sl is not None
    proximity = max(24, int(round(64 * scale)))
    h, w = alpha.shape
    my0 = max(0, main_sl[0].start - proximity)
    my1 = min(h, main_sl[0].stop + proximity)
    mx0 = max(0, main_sl[1].start - proximity)
    mx1 = min(w, main_sl[1].stop + proximity)

    keep_mask = np.zeros(num_features + 1, dtype=bool)
    min_secondary_area = max(20.0, 0.004 * main_area)

    for label_id in range(1, num_features + 1):
        sl = slices[label_id - 1]
        if sl is None:
            continue
        if label_id == main_idx:
            keep_mask[label_id] = True
            continue

        comp_area = float(areas[label_id - 1])
        sub_label = labeled[sl] == label_id
        sub_alpha = alpha[sl][sub_label]
        comp_max_alpha = float(sub_alpha.max())
        comp_mean_alpha = float(sub_alpha.mean())

        overlaps_main_zone = (
            sl[0].start < my1
            and sl[0].stop > my0
            and sl[1].start < mx1
            and sl[1].stop > mx0
        )

        # Keep substantial secondary pieces (e.g., detached charm, earring pair)
        # or confident nearby fragments (e.g., chain segment broken by glare).
        if comp_area >= min_secondary_area and comp_max_alpha >= 0.45:
            keep_mask[label_id] = True
        elif (
            overlaps_main_zone
            and comp_area >= max(4.0, 6.0 * scale * scale)
            and comp_max_alpha >= 0.50
            and comp_mean_alpha >= 0.25
        ):
            keep_mask[label_id] = True

    kept_binary = keep_mask[labeled]
    kept_count = int(keep_mask[1:].sum())
    removed_count = int(num_features - kept_count)
    return np.where(kept_binary, alpha, 0.0), kept_count, removed_count


def _fill_tiny_pinholes_preserve_loops(
    rgb_u8: np.ndarray,
    alpha: np.ndarray,
    bg_lab_median: np.ndarray,
    scale: float,
) -> tuple[np.ndarray, int, int]:
    """Fill only tiny non-background pinhole artifacts; preserve loops and strand gaps."""
    fg_bin = alpha >= 0.22
    fg_area = int(fg_bin.sum())
    if fg_area == 0:
        return alpha, 0, 0

    inv = ~fg_bin
    hole_labels, num_holes = ndimage.label(inv, structure=_STRUCT_4)
    if num_holes == 0:
        return alpha, 0, 0

    # Any background component touching an image border is exterior, not a hole.
    border_labels: set[int] = set()
    border_labels.update(np.unique(hole_labels[0, :]).tolist())
    border_labels.update(np.unique(hole_labels[-1, :]).tolist())
    border_labels.update(np.unique(hole_labels[:, 0]).tolist())
    border_labels.update(np.unique(hole_labels[:, -1]).tolist())
    border_labels.discard(0)

    max_pinhole_area = max(12, min(int(round(180 * scale * scale)), int(0.0005 * fg_area)))
    micro_pinhole_area = max(4, int(round(9 * scale * scale)))
    slices = ndimage.find_objects(hole_labels)

    refined = alpha.copy()
    h, w = alpha.shape
    holes_preserved = 0
    holes_filled = 0

    for label_id in range(1, num_holes + 1):
        if label_id in border_labels:
            continue
        sl = slices[label_id - 1]
        if sl is None:
            continue
        comp_mask = hole_labels[sl] == label_id
        hole_area = int(comp_mask.sum())

        if hole_area > max_pinhole_area:
            # Necklace/bracelet interior loop or meaningful gap between strands.
            holes_preserved += 1
            continue

        should_fill = False
        if hole_area <= micro_pinhole_area:
            should_fill = True
        else:
            # Compare enclosed hole colour against exterior background. If it
            # matches the cloth/table/hand, keep the gap open!
            hole_rgb = rgb_u8[sl][comp_mask]
            hole_lab = np.median(_rgb_pixels_to_lab(hole_rgb), axis=0)
            delta_e = float(np.linalg.norm(hole_lab - bg_lab_median))
            if delta_e > 12.0:
                should_fill = True
            else:
                holes_preserved += 1

        if should_fill:
            # Fill softly using median alpha of the immediate surrounding rim.
            py0 = max(0, sl[0].start - 2)
            py1 = min(h, sl[0].stop + 2)
            px0 = max(0, sl[1].start - 2)
            px1 = min(w, sl[1].stop + 2)
            local_fg = fg_bin[py0:py1, px0:px1]
            local_alpha = refined[py0:py1, px0:px1]
            fill_val = (
                float(np.median(local_alpha[local_fg])) if local_fg.any() else 1.0
            )
            sub_refined = refined[sl]
            sub_refined[comp_mask] = max(fill_val, 0.85)
            holes_filled += 1

    return refined, holes_preserved, holes_filled


def _suppress_edge_halos(
    rgb_u8: np.ndarray,
    alpha: np.ndarray,
    bg_lab_median: np.ndarray,
    scale: float,
) -> np.ndarray:
    """Tighten background-colored edge fringe without eroding thin chains or crystal beads."""
    refined = alpha.copy()
    core = refined >= 0.75
    band = (refined > 0.01) & (refined < 0.35)

    if core.any() and band.any():
        bbox = _bbox_from_mask(refined >= 0.02)
        if bbox is not None:
            pad = max(8, int(round(12 * scale)))
            h, w = refined.shape
            y0 = max(0, bbox[0] - pad)
            y1 = min(h, bbox[2] + pad)
            x0 = max(0, bbox[1] - pad)
            x1 = min(w, bbox[3] + pad)

            sub_core = core[y0:y1, x0:x1]
            sub_band = band[y0:y1, x0:x1]
            sub_alpha = refined[y0:y1, x0:x1]

            if sub_core.any() and sub_band.any():
                dist_to_core = ndimage.distance_transform_edt(~sub_core)
                halo_radius = max(3.0, 6.0 * scale)
                near_band = sub_band & (dist_to_core <= halo_radius)
                if near_band.any():
                    band_rgb = rgb_u8[y0:y1, x0:x1][near_band]
                    band_lab = _rgb_pixels_to_lab(band_rgb)
                    delta_e = np.linalg.norm(band_lab - bg_lab_median, axis=1)
                    halo_pixels = delta_e < 14.0
                    if halo_pixels.any():
                        vals = sub_alpha[near_band]
                        vals[halo_pixels] = np.clip(
                            (vals[halo_pixels] - 0.14) / 0.86, 0.0, 1.0
                        )
                        sub_alpha[near_band] = vals

    refined[refined < 0.04] = 0.0
    refined[refined > 0.97] = 1.0
    return refined


def refine_jewellery_mask(
    rgb_u8: np.ndarray,
    raw_alpha_u8: np.ndarray,
    *,
    upscaled: bool = False,
    used_existing_alpha: bool = False,
) -> tuple[np.ndarray, SegmentationDiagnostics]:
    """Refine a raw segmentation alpha mask specifically for beaded jewellery.

    Preserves interior loops, inter-strand gaps, thin chains/threads, and natural
    translucency on glass/crystal beads while removing edge halos and stray dust.
    """
    h, w = raw_alpha_u8.shape
    scale = max(h, w) / 2000.0
    alpha = raw_alpha_u8.astype(np.float32) / 255.0

    # Sample exterior background before refining so hole & halo checks use true
    # surrounding cloth/table/hand colour.
    initial_fg = alpha >= 0.25
    bg_all = alpha < 0.05
    if initial_fg.any() and bg_all.any():
        ring_iters = max(6, int(round(20 * scale)))
        near_ring = ndimage.binary_dilation(initial_fg, iterations=ring_iters) & bg_all
        bg_sample_mask = near_ring if near_ring.sum() >= 100 else bg_all
    else:
        bg_sample_mask = bg_all

    _, bg_lab_median = _sample_median_lab(rgb_u8, bg_sample_mask)

    alpha, kept_components, stray_removed = _filter_stray_components(alpha, scale)
    if kept_components == 0:
        diag = SegmentationDiagnostics(
            source_width=w,
            source_height=h,
            mask_coverage_pct=0.0,
            bg_fg_contrast_delta_e=0.0,
            bg_luma_median=float(bg_lab_median[0]),
            fg_luma_median=0.0,
            dark_on_dark=False,
            poor_segmentation=True,
            translucent_fraction=0.0,
            holes_preserved_count=0,
            holes_filled_count=0,
            stray_components_removed=stray_removed,
            upscaled=upscaled,
            used_existing_alpha=used_existing_alpha,
            review_reasons=["EMPTY_SEGMENTATION_MASK"],
        )
        return alpha, diag

    alpha, holes_preserved, holes_filled = _fill_tiny_pinholes_preserve_loops(
        rgb_u8, alpha, bg_lab_median, scale
    )
    alpha = _suppress_edge_halos(rgb_u8, alpha, bg_lab_median, scale)

    # Diagnostics & edge-case detection (dark-on-dark, poor segmentation, translucency).
    fg_mask = alpha >= 0.25
    mask_coverage_pct = float(fg_mask.mean() * 100.0)
    confident_fg = alpha >= 0.65
    fg_sample_mask = confident_fg if confident_fg.sum() >= 50 else fg_mask
    _, fg_lab_median = _sample_median_lab(rgb_u8, fg_sample_mask)

    # Boundary-adjacent foreground contrast gives the sharpest dark-on-dark signal.
    edge_iters = max(2, int(round(5 * scale)))
    fg_edge_band = fg_sample_mask & ndimage.binary_dilation(
        alpha < 0.25, iterations=edge_iters
    )
    if fg_edge_band.sum() >= 40:
        _, fg_edge_lab = _sample_median_lab(rgb_u8, fg_edge_band)
        bg_fg_contrast_delta_e = float(np.linalg.norm(fg_edge_lab - bg_lab_median))
    else:
        bg_fg_contrast_delta_e = float(np.linalg.norm(fg_lab_median - bg_lab_median))

    bg_luma = float(bg_lab_median[0])
    fg_luma = float(fg_lab_median[0])

    # Translucency measured strictly on interior pixels so soft anti-aliased edges
    # around opaque beads are not mistaken for crystal/glass beads.
    erosion_iters = max(2, int(round(3 * scale)))
    interior = ndimage.binary_erosion(alpha > 0.08, iterations=erosion_iters)
    if interior.sum() >= 50:
        interior_alpha = alpha[interior]
        translucent_fraction = float(
            ((interior_alpha > 0.15) & (interior_alpha < 0.88)).mean()
        )
    else:
        translucent_fraction = 0.0

    # Check border contact (mask leaking onto cloth/table).
    border_touch = 0
    for strip in (fg_mask[0, :], fg_mask[-1, :], fg_mask[:, 0], fg_mask[:, -1]):
        if float(strip.mean()) >= 0.01:
            border_touch += 1

    nonzero_fg = alpha > 0.05
    uncertain_ratio = (
        float(((alpha[nonzero_fg] > 0.15) & (alpha[nonzero_fg] < 0.85)).mean())
        if nonzero_fg.any()
        else 0.0
    )

    dark_on_dark = (
        bg_luma < 32.0 and fg_luma < 32.0 and bg_fg_contrast_delta_e < 18.0
    )

    review_reasons: list[str] = []
    warnings: list[str] = []
    poor_segmentation = False

    if dark_on_dark:
        review_reasons.append("LOW_CONTRAST_DARK_ON_DARK")
    if mask_coverage_pct < 1.5 or mask_coverage_pct > 92.0:
        poor_segmentation = True
        review_reasons.append(f"ABNORMAL_MASK_COVERAGE({mask_coverage_pct:.1f}%)")
    if border_touch >= 3:
        poor_segmentation = True
        review_reasons.append("MASK_TOUCHES_MULTIPLE_BORDERS")
    if kept_components > 15:
        poor_segmentation = True
        review_reasons.append(f"FRAGMENTED_MASK({kept_components}_parts)")
    if uncertain_ratio > 0.45 and translucent_fraction < 0.20:
        poor_segmentation = True
        review_reasons.append(f"HIGH_MASK_UNCERTAINTY({uncertain_ratio:.2f})")

    if translucent_fraction > 0.08:
        warnings.append(f"TRANSLUCENT_BEADS_DETECTED({translucent_fraction:.0%})")
    if upscaled:
        warnings.append("UPSCALED_FROM_LOW_RES")
    if used_existing_alpha:
        warnings.append("USED_EXISTING_PNG_ALPHA")

    diag = SegmentationDiagnostics(
        source_width=w,
        source_height=h,
        mask_coverage_pct=mask_coverage_pct,
        bg_fg_contrast_delta_e=bg_fg_contrast_delta_e,
        bg_luma_median=bg_luma,
        fg_luma_median=fg_luma,
        dark_on_dark=dark_on_dark,
        poor_segmentation=poor_segmentation,
        translucent_fraction=translucent_fraction,
        holes_preserved_count=holes_preserved,
        holes_filled_count=holes_filled,
        stray_components_removed=stray_removed,
        upscaled=upscaled,
        used_existing_alpha=used_existing_alpha,
        warnings=warnings,
        review_reasons=review_reasons,
    )
    return alpha, diag


def decontaminate_foreground(rgb_u8: np.ndarray, alpha: np.ndarray) -> np.ndarray:
    """Estimate unmixed foreground RGB on semi-transparent edges and crystal beads.

    Pixels with `alpha >= 0.96` strictly retain their original camera RGB so solid
    bead colours are never altered.
    """
    orig_f32 = rgb_u8.astype(np.float32) / 255.0
    semi_mask = (alpha > 0.01) & (alpha < 0.96)
    if not semi_mask.any():
        return orig_f32

    bbox = _bbox_from_mask(alpha > 0.01)
    if bbox is None:
        return orig_f32

    h, w = alpha.shape
    pad = max(16, int(round(24 * max(h, w) / 2000.0)))
    y0 = max(0, bbox[0] - pad)
    y1 = min(h, bbox[2] + pad)
    x0 = max(0, bbox[1] - pad)
    x1 = min(w, bbox[3] + pad)

    crop_rgb = orig_f32[y0:y1, x0:x1]
    crop_alpha = alpha[y0:y1, x0:x1]
    crop_semi = (crop_alpha > 0.01) & (crop_alpha < 0.96)

    result = orig_f32.copy()
    try:
        from pymatting.foreground import estimate_foreground_ml

        ch, cw = crop_alpha.shape
        max_solver_dim = 1600
        if max(ch, cw) > max_solver_dim:
            factor = max_solver_dim / float(max(ch, cw))
            sh = max(32, int(round(ch * factor)))
            sw = max(32, int(round(cw * factor)))
            small_rgb = np.asarray(
                Image.fromarray(
                    np.clip(crop_rgb * 255.0, 0, 255).astype(np.uint8)
                ).resize((sw, sh), Image.Resampling.BILINEAR),
                dtype=np.float64,
            ) / 255.0
            small_alpha = np.asarray(
                Image.fromarray(crop_alpha.astype(np.float32), mode="F").resize(
                    (sw, sh), Image.Resampling.BILINEAR
                ),
                dtype=np.float64,
            )
            small_alpha = np.clip(small_alpha, 0.0, 1.0)
            est_small = estimate_foreground_ml(small_rgb, small_alpha).astype(np.float32)
            est_crop = np.stack(
                [
                    np.asarray(
                        Image.fromarray(est_small[:, :, c], mode="F").resize(
                            (cw, ch), Image.Resampling.BILINEAR
                        ),
                        dtype=np.float32,
                    )
                    for c in range(3)
                ],
                axis=2,
            )
        else:
            est_crop = estimate_foreground_ml(
                crop_rgb.astype(np.float64), crop_alpha.astype(np.float64)
            ).astype(np.float32)

        est_crop = np.clip(est_crop, 0.0, 1.0)
        # Smooth ramp from full decontamination at alpha <= 0.66 to zero at alpha >= 0.96.
        blend_w = np.clip((0.96 - crop_alpha) / 0.30, 0.0, 1.0)[:, :, None]
        blended = est_crop * blend_w + crop_rgb * (1.0 - blend_w)
        out_crop = result[y0:y1, x0:x1]
        out_crop[crop_semi] = blended[crop_semi]
    except Exception as exc:
        logger.debug("PyMatting decontamination fell back to local unmixing: %s", exc)
        bg_mask = alpha < 0.05
        bg_rgb = (
            np.median(orig_f32[bg_mask], axis=0).astype(np.float32)
            if bg_mask.any()
            else np.ones(3, dtype=np.float32)
        )
        safe_a = np.maximum(crop_alpha[crop_semi], 0.18)[:, None]
        unmixed = np.clip(
            (crop_rgb[crop_semi] - (1.0 - crop_alpha[crop_semi][:, None]) * bg_rgb)
            / safe_a,
            0.0,
            1.0,
        )
        blend_w = np.clip((0.96 - crop_alpha[crop_semi]) / 0.30, 0.0, 1.0)[:, None]
        out_crop = result[y0:y1, x0:x1]
        out_crop[crop_semi] = unmixed * blend_w + crop_rgb[crop_semi] * (1.0 - blend_w)

    return result


def apply_light_enhancement(fg_f32: np.ndarray, alpha: np.ndarray) -> np.ndarray:
    """Apply conservative, colour-safe enhancement strictly to foreground pixels.

    1. White balance uses only near-neutral specular highlights (max ±2% shift).
       Skipped automatically when no neutral highlights exist so coloured beads
       never shift hue.
    2. Gentle auto-contrast runs strictly on CIE Lab `L*`, keeping `a*`, `b*`
       chromaticity untouched.
    3. Subtle `UnsharpMask` applies only inside confident foreground pixels.
    """
    fg_mask = alpha > 0.05
    opaque = alpha >= 0.85
    if opaque.sum() < 100:
        return fg_f32

    enhanced = fg_f32.copy()

    # 1. Conservative neutral-highlight white balance.
    opaque_rgb = enhanced[opaque]
    c_max = opaque_rgb.max(axis=1)
    c_min = opaque_rgb.min(axis=1)
    sat = np.where(c_max > 1e-4, (c_max - c_min) / np.maximum(c_max, 1e-4), 0.0)
    neutral = (sat < 0.10) & (c_max >= 0.70) & (c_max <= 0.96)
    min_neutral = max(200, int(0.01 * opaque_rgb.shape[0]))
    if int(neutral.sum()) >= min_neutral:
        neutral_mean = opaque_rgb[neutral].mean(axis=0)
        target = float(neutral_mean.mean())
        gains = np.clip(target / np.maximum(neutral_mean, 1e-4), 0.95, 1.05)
        gains = 1.0 + (gains - 1.0) * 0.40  # Max ±2% effective channel shift
        enhanced[fg_mask] = np.clip(enhanced[fg_mask] * gains, 0.0, 1.0)

    # 2. Gentle luminance-only Lab auto-contrast (preserves bead hue & saturation).
    bbox = _bbox_from_mask(fg_mask)
    if bbox is None:
        return enhanced
    y0, x0, y1, x1 = bbox
    crop_rgb = np.clip(enhanced[y0:y1, x0:x1], 0.0, 1.0)
    crop_opaque = opaque[y0:y1, x0:x1]
    crop_fg = fg_mask[y0:y1, x0:x1]

    lab = rgb2lab(crop_rgb.astype(np.float64)).astype(np.float32)
    l_vals = lab[:, :, 0][crop_opaque]
    lo, mid, hi = np.percentile(l_vals, [0.5, 50.0, 99.5])
    # Only gently expand contrast when the foreground has genuine tonal span;
    # avoid crushing/brightening narrow mid-tone bead colours (causes returns).
    if hi - lo > 25.0:
        gain = min(1.15, 92.0 / (hi - lo))
        stretched = np.clip((lab[:, :, 0] - mid) * gain + mid, 0.0, 100.0)
        delta_l = np.clip((stretched - lab[:, :, 0]) * 0.35, -3.0, 3.0)
        lab[:, :, 0] = np.where(
            crop_fg, np.clip(lab[:, :, 0] + delta_l, 0.0, 100.0), lab[:, :, 0]
        )
        rgb_back = np.clip(lab2rgb(lab.astype(np.float64)), 0.0, 1.0).astype(np.float32)
        crop_out = enhanced[y0:y1, x0:x1]
        crop_out[crop_fg] = rgb_back[crop_fg]

    # 3. Slight foreground-only sharpening.
    crop_u8 = np.clip(np.rint(enhanced[y0:y1, x0:x1] * 255.0), 0, 255).astype(np.uint8)
    sharpened_u8 = np.asarray(
        Image.fromarray(crop_u8, mode="RGB").filter(
            ImageFilter.UnsharpMask(radius=0.8, percent=45, threshold=4)
        ),
        dtype=np.float32,
    ) / 255.0
    sharp_w = np.clip((alpha[y0:y1, x0:x1] - 0.50) / 0.35, 0.0, 1.0)[:, :, None]
    enhanced[y0:y1, x0:x1] = (
        sharpened_u8 * sharp_w + enhanced[y0:y1, x0:x1] * (1.0 - sharp_w)
    )
    return np.clip(enhanced, 0.0, 1.0)


def _resize_float_channel(channel: np.ndarray, size: tuple[int, int]) -> np.ndarray:
    """Resize a 2D float32 array with high-quality Lanczos resampling."""
    img = Image.fromarray(channel.astype(np.float32), mode="F")
    resized = img.resize(size, Image.Resampling.LANCZOS)
    return np.asarray(resized, dtype=np.float32)


def composite_and_center(
    fg_f32: np.ndarray,
    alpha: np.ndarray,
    canvas_size: int,
    fill_ratio: float,
    soft_shadow: bool,
    orig_rgb_u8: Optional[np.ndarray] = None,
    edge_fade_px: int = 0,
) -> tuple[np.ndarray, float, bool]:
    """Auto-crop, scale via premultiplied alpha, center on pure white, and return RGB uint8.

    Returns:
        `(canvas_rgb_u8, product_fill_pct, has_near_white_outer_edge)`
    """
    bbox = _bbox_from_mask(alpha >= 0.08)
    if bbox is None:
        bbox = _bbox_from_mask(alpha > 0.02)
    if bbox is None:
        raise ValueError("Cannot auto-crop: product mask is empty.")

    y0, x0, y1, x1 = bbox
    crop_fg = np.clip(fg_f32[y0:y1, x0:x1], 0.0, 1.0)
    crop_a = np.clip(alpha[y0:y1, x0:x1], 0.0, 1.0)
    crop_h, crop_w = crop_a.shape

    # Guarantee at least 85.1% target fill to stay safely above Amazon's 85%
    # threshold after integer rounding.
    min_target_px = int(math.ceil(canvas_size * 0.851))
    max_target_px = int(canvas_size * 0.96)
    target_longest = min(max(int(round(canvas_size * fill_ratio)), min_target_px), max_target_px)

    scale_factor = target_longest / float(max(crop_w, crop_h))
    new_w = max(1, min(canvas_size - 8, int(round(crop_w * scale_factor))))
    new_h = max(1, min(canvas_size - 8, int(round(crop_h * scale_factor))))

    # Premultiplied-alpha Lanczos resize prevents dark/coloured edge ringing.
    pm_r = np.clip(_resize_float_channel(crop_fg[:, :, 0] * crop_a, (new_w, new_h)), 0.0, 1.0)
    pm_g = np.clip(_resize_float_channel(crop_fg[:, :, 1] * crop_a, (new_w, new_h)), 0.0, 1.0)
    pm_b = np.clip(_resize_float_channel(crop_fg[:, :, 2] * crop_a, (new_w, new_h)), 0.0, 1.0)
    res_a = np.clip(_resize_float_channel(crop_a, (new_w, new_h)), 0.0, 1.0)
    pm_rgb = np.stack([pm_r, pm_g, pm_b], axis=2)

    # Ensure premultiplied invariant `pm <= a` after Lanczos overshoot.
    pm_rgb = np.minimum(pm_rgb, res_a[:, :, None])
    res_a[res_a < 0.008] = 0.0
    pm_rgb[res_a == 0.0] = 0.0

    paste_x = (canvas_size - new_w) // 2
    paste_y = (canvas_size - new_h) // 2

    canvas_pm = np.zeros((canvas_size, canvas_size, 3), dtype=np.float32)
    canvas_a = np.zeros((canvas_size, canvas_size), dtype=np.float32)
    canvas_pm[paste_y : paste_y + new_h, paste_x : paste_x + new_w] = pm_rgb
    canvas_a[paste_y : paste_y + new_h, paste_x : paste_x + new_w] = res_a

    # Start with exact pure white background (1.0, 1.0, 1.0).
    bg = np.ones((canvas_size, canvas_size, 3), dtype=np.float32)
    shadow_alpha = np.zeros((canvas_size, canvas_size), dtype=np.float32)
    fade_w = np.zeros((canvas_size, canvas_size), dtype=np.float32)

    if edge_fade_px > 0 and orig_rgb_u8 is not None:
        src_h, src_w = orig_rgb_u8.shape[:2]
        pad_src = int(math.ceil(edge_fade_px / max(scale_factor, 1e-4))) + 4
        sy0 = max(0, y0 - pad_src)
        sx0 = max(0, x0 - pad_src)
        sy1 = min(src_h, y1 + pad_src)
        sx1 = min(src_w, x1 + pad_src)

        c_y0 = paste_y - int(round((y0 - sy0) * scale_factor))
        c_x0 = paste_x - int(round((x0 - sx0) * scale_factor))
        c_y1 = paste_y + new_h + int(round((sy1 - y1) * scale_factor))
        c_x1 = paste_x + new_w + int(round((sx1 - x1) * scale_factor))

        target_w = max(1, c_x1 - c_x0)
        target_h = max(1, c_y1 - c_y0)
        orig_patch = Image.fromarray(orig_rgb_u8[sy0:sy1, sx0:sx1], mode="RGB").resize(
            (target_w, target_h), Image.Resampling.LANCZOS
        )
        orig_patch_f32 = np.asarray(orig_patch, dtype=np.float32) / 255.0

        canvas_orig = np.ones((canvas_size, canvas_size, 3), dtype=np.float32)
        dst_y0 = max(0, c_y0)
        dst_x0 = max(0, c_x0)
        dst_y1 = min(canvas_size, c_y1)
        dst_x1 = min(canvas_size, c_x1)
        if dst_y1 > dst_y0 and dst_x1 > dst_x0:
            src_slice_y0 = dst_y0 - c_y0
            src_slice_x0 = dst_x0 - c_x0
            src_slice_y1 = src_slice_y0 + (dst_y1 - dst_y0)
            src_slice_x1 = src_slice_x0 + (dst_x1 - dst_x0)
            canvas_orig[dst_y0:dst_y1, dst_x0:dst_x1] = orig_patch_f32[
                src_slice_y0:src_slice_y1, src_slice_x0:src_slice_x1
            ]

        dist = ndimage.distance_transform_edt(canvas_a < 0.12).astype(np.float32)
        t = np.clip(dist / float(edge_fade_px), 0.0, 1.0)
        fade_w = ((1.0 - t) ** 2).astype(np.float32)

        # Guarantee pure white (255, 255, 255) on all outer borders and corners.
        margin = max(12, int(round(canvas_size * 0.02)))
        fade_band = max(8, int(round(canvas_size * 0.02)))
        yy, xx = np.ogrid[:canvas_size, :canvas_size]
        edge_dist = np.minimum(
            np.minimum(yy, canvas_size - 1 - yy),
            np.minimum(xx, canvas_size - 1 - xx),
        )
        border_safe = np.clip((edge_dist - margin) / float(fade_band), 0.0, 1.0).astype(
            np.float32
        )
        fade_w = fade_w * border_safe
        fade_w[fade_w < 0.002] = 0.0

        # Neutralize colour cast and lift toward white so it reads as a soft studio surface.
        luma = (
            0.2126 * canvas_orig[:, :, 0]
            + 0.7152 * canvas_orig[:, :, 1]
            + 0.0722 * canvas_orig[:, :, 2]
        )[:, :, None]
        neutral = 0.75 * luma + 0.25 * canvas_orig
        toned = np.clip(0.55 + 0.45 * neutral, 0.0, 1.0)
        blend_amt = (fade_w * 0.65)[:, :, None]
        bg = bg * (1.0 - blend_amt) + toned * blend_amt

    if soft_shadow:
        sigma = max(4.0, canvas_size * 0.010)
        dy = max(2, int(round(canvas_size * 0.008)))
        shifted = np.zeros_like(canvas_a)
        if dy < canvas_size:
            shifted[dy:, :] = canvas_a[:-dy, :]
        blurred = ndimage.gaussian_filter(shifted, sigma=sigma).astype(np.float32)
        if blurred.max() > 1e-6:
            blurred = blurred / float(blurred.max())

        # Smoothly force shadow to exact 0 well before the outer edge so corner
        # and perimeter pixels stay pure RGB (255, 255, 255).
        margin = max(12, int(round(canvas_size * 0.025)))
        fade_width = max(12, int(round(canvas_size * 0.03)))
        yy, xx = np.ogrid[:canvas_size, :canvas_size]
        edge_dist = np.minimum(
            np.minimum(yy, canvas_size - 1 - yy),
            np.minimum(xx, canvas_size - 1 - xx),
        )
        fade = np.clip((edge_dist - margin) / float(fade_width), 0.0, 1.0).astype(
            np.float32
        )
        shadow_alpha = blurred * fade * 0.14
        shadow_alpha[shadow_alpha < 0.002] = 0.0
        bg = bg * (1.0 - shadow_alpha[:, :, None])

    # Composite premultiplied product directly over background.
    composited = np.clip(canvas_pm + (1.0 - canvas_a[:, :, None]) * bg, 0.0, 1.0)
    out_u8 = np.clip(np.rint(composited * 255.0), 0, 255).astype(np.uint8)

    # Guarantee exact (255, 255, 255) outside the product (and optional shadow/fade).
    pure_bg_mask = (canvas_a <= 0.008) & (shadow_alpha <= 0.002) & (fade_w <= 0.002)
    out_u8[pure_bg_mask] = 255

    # Detect if outermost product rim is nearly white (e.g., white pearls), which
    # can make a post-save white-threshold bounding-box check read slightly lower.
    has_near_white_edge = False
    visible = canvas_a >= 0.15
    vb = _bbox_from_mask(visible)
    if vb is not None:
        vy0, vx0, vy1, vx1 = vb
        border_rgb = np.concatenate(
            [
                out_u8[vy0, vx0:vx1][visible[vy0, vx0:vx1]],
                out_u8[vy1 - 1, vx0:vx1][visible[vy1 - 1, vx0:vx1]],
                out_u8[vy0:vy1, vx0][visible[vy0:vy1, vx0]],
                out_u8[vy0:vy1, vx1 - 1][visible[vy0:vy1, vx1 - 1]],
            ],
            axis=0,
        )
        if border_rgb.size > 0:
            has_near_white_edge = bool(
                np.mean(border_rgb.min(axis=1) >= 248) > 0.85
            )

    product_fill_pct = max(new_w, new_h) / float(canvas_size) * 100.0
    return out_u8, product_fill_pct, has_near_white_edge


def save_amazon_jpeg(rgb_u8: np.ndarray, output_path: Path, quality: int = 92) -> int:
    """Atomically write an sRGB JPEG keeping file size strictly under 10 MB."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    icc_bytes = get_srgb_icc_bytes()
    img = Image.fromarray(rgb_u8, mode="RGB")

    # Prefer 4:4:4 chroma subsampling (`subsampling=0`) to keep white margins
    # spotless and prevent colour bleeding on vivid beads.
    attempts: list[tuple[int, int]] = []
    for q in range(quality, AMAZON_MIN_QUALITY - 1, -1):
        attempts.append((q, 0))
    attempts.append((AMAZON_MIN_QUALITY, 2))

    last_size = 0
    for q, subsampling in attempts:
        tmp_fd, tmp_name = tempfile.mkstemp(
            dir=output_path.parent, prefix=".tmp_", suffix=".jpg"
        )
        os.close(tmp_fd)
        tmp_path = Path(tmp_name)
        try:
            img.save(
                tmp_path,
                format="JPEG",
                quality=q,
                subsampling=subsampling,
                optimize=True,
                icc_profile=icc_bytes,
            )
            last_size = tmp_path.stat().st_size
            if last_size < AMAZON_MAX_FILE_BYTES or (q, subsampling) == attempts[-1]:
                if (q, subsampling) != attempts[0]:
                    logger.warning(
                        "Adjusted JPEG encoding for %s to quality=%d, subsampling=%d "
                        "to fit under 10 MB (%d bytes).",
                        output_path.name,
                        q,
                        subsampling,
                        last_size,
                    )
                os.replace(tmp_path, output_path)
                return last_size
        finally:
            if tmp_path.exists():
                tmp_path.unlink(missing_ok=True)

    return last_size


def process_single_image(
    source_path: Path,
    output_path: Path,
    *,
    canvas_size: int = 2000,
    model_name: str = DEFAULT_MODEL,
    soft_shadow: bool = False,
    enhance: bool = False,
    quality: int = 92,
    fill_ratio: float = 0.86,
    edge_fade_px: int = 0,
    mask_predictor: Optional[Callable[[Image.Image], np.ndarray]] = None,
) -> SegmentationDiagnostics:
    """Run the full processing pipeline on a single product image and save JPEG."""
    rgb_img, existing_alpha = load_image_as_srgb(source_path)
    rgb_u8 = np.asarray(rgb_img, dtype=np.uint8)
    src_h, src_w = rgb_u8.shape[:2]

    if existing_alpha is not None:
        raw_alpha = existing_alpha
        used_existing_alpha = True
    elif mask_predictor is not None:
        raw_alpha = np.asarray(mask_predictor(rgb_img), dtype=np.uint8)
        used_existing_alpha = False
    else:
        raw_alpha = predict_alpha_mask(rgb_img, model_name=model_name)
        used_existing_alpha = False

    if raw_alpha.shape != (src_h, src_w):
        raise ValueError(
            f"Mask shape {raw_alpha.shape} does not match image shape {(src_h, src_w)}."
        )

    upscaled = max(src_w, src_h) < int(canvas_size * 0.85)
    refined_alpha, diag = refine_jewellery_mask(
        rgb_u8,
        raw_alpha,
        upscaled=upscaled,
        used_existing_alpha=used_existing_alpha,
    )

    if (refined_alpha >= 0.08).sum() == 0:
        raise ValueError(
            "Segmentation produced an empty product mask "
            f"(review reasons: {', '.join(diag.review_reasons) or 'none'})."
        )

    fg_f32 = decontaminate_foreground(rgb_u8, refined_alpha)
    if enhance:
        fg_f32 = apply_light_enhancement(fg_f32, refined_alpha)

    canvas_rgb_u8, product_fill_pct, has_near_white_edge = composite_and_center(
        fg_f32,
        refined_alpha,
        canvas_size=canvas_size,
        fill_ratio=fill_ratio,
        soft_shadow=soft_shadow,
        orig_rgb_u8=rgb_u8,
        edge_fade_px=edge_fade_px,
    )
    diag.product_fill_pct = product_fill_pct
    if has_near_white_edge:
        diag.warnings.append("NEAR_WHITE_PRODUCT_EDGE")

    save_amazon_jpeg(canvas_rgb_u8, output_path, quality=quality)
    return diag
