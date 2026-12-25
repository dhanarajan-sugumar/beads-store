"""Shared constants and immutable data models for the jewellery image pipeline."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

SUPPORTED_EXTENSIONS: frozenset[str] = frozenset(
    {".jpg", ".jpeg", ".png", ".heic", ".heif", ".webp"}
)

AMAZON_MIN_DIMENSION: int = 1000
AMAZON_MAX_DIMENSION: int = 10000
AMAZON_DEFAULT_SIZE: int = 2000
AMAZON_MIN_FILL_RATIO: float = 0.85
AMAZON_DEFAULT_FILL_RATIO: float = 0.86
AMAZON_MAX_FILE_BYTES: int = 10_000_000  # Strict 10 MB decimal ceiling
AMAZON_MIN_QUALITY: int = 90
AMAZON_MAX_QUALITY: int = 95
AMAZON_DEFAULT_QUALITY: int = 92

DEFAULT_MODEL: str = "isnet-general-use"
PURE_WHITE_RGB: tuple[int, int, int] = (255, 255, 255)


@dataclass(frozen=True)
class ProcessingConfig:
    """Configuration options controlling a batch conversion run."""

    input_dir: Path
    output_dir: Path
    size: int = AMAZON_DEFAULT_SIZE
    model: str = DEFAULT_MODEL
    soft_shadow: bool = False
    enhance: bool = False
    quality: int = AMAZON_DEFAULT_QUALITY
    fill_ratio: float = AMAZON_DEFAULT_FILL_RATIO
    workers: int = 1
    sku_map_path: Optional[Path] = None
    report_path: Optional[Path] = None
    log_level: str = "INFO"


@dataclass(frozen=True)
class SkuMapEntry:
    """Single row parsed from a `--sku-map` CSV file."""

    filename: str
    sku: str
    image_type: str


@dataclass(frozen=True)
class InputTask:
    """Resolved input-to-output conversion task for a single product image."""

    source_path: Path
    relative_path: Path
    sku: str
    image_type: str
    output_path: Path


@dataclass
class SegmentationDiagnostics:
    """Quality and edge-case telemetry collected during image processing."""

    source_width: int
    source_height: int
    mask_coverage_pct: float
    bg_fg_contrast_delta_e: float
    bg_luma_median: float
    fg_luma_median: float
    dark_on_dark: bool
    poor_segmentation: bool
    translucent_fraction: float
    holes_preserved_count: int
    holes_filled_count: int
    stray_components_removed: int
    upscaled: bool
    product_fill_pct: float = 0.0
    used_existing_alpha: bool = False
    warnings: list[str] = field(default_factory=list)
    review_reasons: list[str] = field(default_factory=list)


@dataclass
class ValidationResult:
    """Amazon Marketplace compliance validation results read back from disk."""

    passed: bool
    corners_edges_white: bool
    corner_min_rgb: int
    edge_min_rgb: int
    non_white_edge_pixels: int
    fill_percentage: float
    fill_valid: bool
    output_width: int
    output_height: int
    dimensions_valid: bool
    file_size_bytes: int
    file_size_valid: bool
    color_profile_name: str
    color_profile_srgb: bool
    failure_reasons: list[str] = field(default_factory=list)


@dataclass
class BatchItemResult:
    """Complete per-image outcome written to stdout and `report.csv`."""

    source_file: str
    sku: str
    image_type: str
    output_file: str
    status: str  # PASS | PASS_WITH_REVIEW | FAIL | ERROR
    needs_manual_review: bool
    processing_time_s: float
    error_message: str = ""
    diagnostics: Optional[SegmentationDiagnostics] = None
    validation: Optional[ValidationResult] = None

    def to_csv_row(self) -> dict[str, object]:
        """Serialize this result to a flat CSV-ready dictionary."""
        diag = self.diagnostics
        val = self.validation
        return {
            "source_file": self.source_file,
            "sku": self.sku,
            "image_type": self.image_type,
            "output_file": self.output_file,
            "status": self.status,
            "needs_manual_review": self.needs_manual_review,
            "review_reasons": "; ".join(diag.review_reasons) if diag else "",
            "warnings": "; ".join(diag.warnings) if diag else "",
            "failure_reasons": "; ".join(val.failure_reasons) if val else "",
            "error_message": self.error_message,
            "output_width": val.output_width if val else "",
            "output_height": val.output_height if val else "",
            "file_size_bytes": val.file_size_bytes if val else "",
            "file_size_kb": round(val.file_size_bytes / 1024.0, 1) if val else "",
            "fill_percentage": round(val.fill_percentage, 2) if val else "",
            "product_fill_pct": round(diag.product_fill_pct, 2) if diag else "",
            "corners_edges_white": val.corners_edges_white if val else "",
            "corner_min_rgb": val.corner_min_rgb if val else "",
            "edge_min_rgb": val.edge_min_rgb if val else "",
            "non_white_edge_pixels": val.non_white_edge_pixels if val else "",
            "color_profile": val.color_profile_name if val else "",
            "color_profile_srgb": val.color_profile_srgb if val else "",
            "source_width": diag.source_width if diag else "",
            "source_height": diag.source_height if diag else "",
            "mask_coverage_pct": round(diag.mask_coverage_pct, 2) if diag else "",
            "bg_fg_contrast_delta_e": (
                round(diag.bg_fg_contrast_delta_e, 2) if diag else ""
            ),
            "bg_luma_median": round(diag.bg_luma_median, 2) if diag else "",
            "fg_luma_median": round(diag.fg_luma_median, 2) if diag else "",
            "dark_on_dark": diag.dark_on_dark if diag else "",
            "poor_segmentation": diag.poor_segmentation if diag else "",
            "translucent_fraction": (
                round(diag.translucent_fraction, 3) if diag else ""
            ),
            "holes_preserved": diag.holes_preserved_count if diag else "",
            "holes_filled": diag.holes_filled_count if diag else "",
            "stray_components_removed": diag.stray_components_removed if diag else "",
            "processing_time_s": round(self.processing_time_s, 3),
        }
