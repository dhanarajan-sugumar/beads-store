"""Post-save Amazon Marketplace validation and CSV/console reporting."""

from __future__ import annotations

import csv
import io
import logging
from pathlib import Path

import numpy as np
from PIL import Image, ImageCms

from .models import (
    AMAZON_MAX_DIMENSION,
    AMAZON_MAX_FILE_BYTES,
    AMAZON_MIN_DIMENSION,
    AMAZON_MIN_FILL_RATIO,
    BatchItemResult,
    ValidationResult,
)

logger = logging.getLogger(__name__)

REPORT_COLUMNS: tuple[str, ...] = (
    "source_file",
    "sku",
    "image_type",
    "output_file",
    "status",
    "needs_manual_review",
    "review_reasons",
    "warnings",
    "failure_reasons",
    "error_message",
    "output_width",
    "output_height",
    "file_size_bytes",
    "file_size_kb",
    "fill_percentage",
    "product_fill_pct",
    "corners_edges_white",
    "corner_min_rgb",
    "edge_min_rgb",
    "non_white_edge_pixels",
    "color_profile",
    "color_profile_srgb",
    "source_width",
    "source_height",
    "mask_coverage_pct",
    "bg_fg_contrast_delta_e",
    "bg_luma_median",
    "fg_luma_median",
    "dark_on_dark",
    "poor_segmentation",
    "translucent_fraction",
    "holes_preserved",
    "holes_filled",
    "stray_components_removed",
    "processing_time_s",
)


def _inspect_icc_profile(img: Image.Image) -> tuple[str, bool]:
    """Extract the embedded ICC profile description and verify whether it is sRGB."""
    if img.mode != "RGB":
        return f"mode:{img.mode}", False
    icc_bytes = img.info.get("icc_profile")
    if not icc_bytes:
        return "MISSING", False
    try:
        profile = ImageCms.ImageCmsProfile(io.BytesIO(icc_bytes))
        desc = (ImageCms.getProfileDescription(profile) or "").strip()
        name = (ImageCms.getProfileName(profile) or "").strip()
        label = desc or name or "UNKNOWN_ICC"
        is_srgb = ("srgb" in desc.lower()) or ("srgb" in name.lower())
        return label, is_srgb
    except (OSError, ImageCms.PyCMSError):
        return "INVALID_ICC", False


def validate_output_image(
    output_path: Path,
    *,
    corner_patch_size: int = 10,
    edge_strip_px: int = 4,
    fill_white_threshold: int = 252,
) -> ValidationResult:
    """Re-open a saved output JPEG from disk and verify Amazon Marketplace specs."""
    if not output_path.exists():
        raise FileNotFoundError(f"Output file missing during validation: {output_path}")

    file_size_bytes = output_path.stat().st_size
    file_size_valid = 0 < file_size_bytes < AMAZON_MAX_FILE_BYTES

    with Image.open(output_path) as img:
        width, height = img.size
        profile_name, is_srgb = _inspect_icc_profile(img)
        rgb_arr = np.asarray(img.convert("RGB"), dtype=np.uint8)

    longest_side = max(width, height)
    dimensions_valid = (
        width == height
        and AMAZON_MIN_DIMENSION <= longest_side <= AMAZON_MAX_DIMENSION
    )

    cp = min(corner_patch_size, height // 4, width // 4)
    es = min(edge_strip_px, height // 4, width // 4)

    corners = [
        rgb_arr[:cp, :cp],
        rgb_arr[:cp, -cp:],
        rgb_arr[-cp:, :cp],
        rgb_arr[-cp:, -cp:],
    ]
    corner_min_rgb = int(min(patch.min() for patch in corners))

    edge_mask = np.zeros((height, width), dtype=bool)
    edge_mask[:es, :] = True
    edge_mask[-es:, :] = True
    edge_mask[:, :es] = True
    edge_mask[:, -es:] = True
    edge_pixels = rgb_arr[edge_mask]
    edge_min_rgb = int(edge_pixels.min())
    non_white_edge_pixels = int(np.any(edge_pixels < 255, axis=1).sum())
    corners_edges_white = corner_min_rgb == 255 and edge_min_rgb == 255

    non_white_fg = np.any(rgb_arr < fill_white_threshold, axis=2)
    ys, xs = np.nonzero(non_white_fg)
    if ys.size == 0:
        fill_percentage = 0.0
    else:
        bbox_h = int(ys.max()) - int(ys.min()) + 1
        bbox_w = int(xs.max()) - int(xs.min()) + 1
        fill_percentage = max(bbox_w, bbox_h) / float(longest_side) * 100.0
    fill_valid = fill_percentage >= (AMAZON_MIN_FILL_RATIO * 100.0)

    failure_reasons: list[str] = []
    if not corners_edges_white:
        failure_reasons.append(
            f"NON_WHITE_BORDER(corner_min={corner_min_rgb},"
            f"edge_min={edge_min_rgb},non_white_px={non_white_edge_pixels})"
        )
    if not fill_valid:
        failure_reasons.append(f"LOW_FILL({fill_percentage:.2f}%<85.00%)")
    if not dimensions_valid:
        failure_reasons.append(
            f"INVALID_DIMENSIONS({width}x{height})"
        )
    if not file_size_valid:
        failure_reasons.append(
            f"FILE_SIZE_OUT_OF_RANGE({file_size_bytes}B)"
        )
    if not is_srgb:
        failure_reasons.append(f"NON_SRGB_PROFILE({profile_name})")

    return ValidationResult(
        passed=len(failure_reasons) == 0,
        corners_edges_white=corners_edges_white,
        corner_min_rgb=corner_min_rgb,
        edge_min_rgb=edge_min_rgb,
        non_white_edge_pixels=non_white_edge_pixels,
        fill_percentage=fill_percentage,
        fill_valid=fill_valid,
        output_width=width,
        output_height=height,
        dimensions_valid=dimensions_valid,
        file_size_bytes=file_size_bytes,
        file_size_valid=file_size_valid,
        color_profile_name=profile_name,
        color_profile_srgb=is_srgb,
        failure_reasons=failure_reasons,
    )


def format_result_line(result: BatchItemResult) -> str:
    """Format a concise human-readable per-image pass/fail summary line."""
    if result.status == "ERROR":
        return f"[ERROR] {result.source_file} -> {result.error_message}"

    val = result.validation
    diag = result.diagnostics
    assert val is not None

    notes: list[str] = []
    if val.failure_reasons:
        notes.extend(val.failure_reasons)
    if diag and diag.review_reasons:
        notes.extend(f"REVIEW:{r}" for r in diag.review_reasons)
    if diag and diag.warnings:
        notes.extend(diag.warnings)

    details = (
        f"{val.output_width}x{val.output_height} | "
        f"{val.file_size_bytes / 1024.0:.0f} KB | "
        f"fill={val.fill_percentage:.1f}% | "
        f"white_border={'OK' if val.corners_edges_white else 'FAIL'} | "
        f"sRGB={'OK' if val.color_profile_srgb else 'FAIL'} | "
        f"{result.processing_time_s:.2f}s"
    )
    suffix = f" | {'; '.join(notes)}" if notes else ""
    return f"[{result.status}] {result.source_file} -> {result.output_file} ({details}){suffix}"


def write_report_csv(results: list[BatchItemResult], report_path: Path) -> None:
    """Write batch processing and validation results to `report.csv`."""
    report_path.parent.mkdir(parents=True, exist_ok=True)
    with report_path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=REPORT_COLUMNS)
        writer.writeheader()
        for item in results:
            writer.writerow(item.to_csv_row())
    logger.info("Wrote validation report to %s (%d row(s)).", report_path, len(results))


def print_batch_summary(results: list[BatchItemResult], report_path: Path) -> None:
    """Print an aggregate pass/review/fail/error summary to stdout."""
    total = len(results)
    passed = sum(1 for r in results if r.status == "PASS")
    review = sum(1 for r in results if r.status == "PASS_WITH_REVIEW")
    failed = sum(1 for r in results if r.status == "FAIL")
    errors = sum(1 for r in results if r.status == "ERROR")

    print("\n--- Batch Summary ---")
    print(f"Total images       : {total}")
    print(f"PASS               : {passed}")
    print(f"PASS (manual QA)   : {review}")
    print(f"FAIL (spec check)  : {failed}")
    print(f"ERROR (exception)  : {errors}")
    print(f"Report CSV         : {report_path}")
