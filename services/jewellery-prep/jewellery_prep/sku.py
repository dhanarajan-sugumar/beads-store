"""Recursive image discovery, SKU mapping CSV loading, and Amazon filename generation."""

from __future__ import annotations

import csv
import logging
import re
from collections import defaultdict
from pathlib import Path
from typing import Optional

from .models import SUPPORTED_EXTENSIONS, InputTask, SkuMapEntry

logger = logging.getLogger(__name__)

_EXPLICIT_TYPE_RE = re.compile(
    r"^(?P<sku>.+?)[._-](?P<img_type>MAIN|PT\d{1,2})$", re.IGNORECASE
)
_NUMERIC_SUFFIX_RE = re.compile(r"^(?P<sku>.+?)[_-](?P<idx>\d{1,2})$")
_VALID_IMAGE_TYPE_RE = re.compile(r"^(MAIN|PT\d{2})$")
_INVALID_SKU_CHARS_RE = re.compile(r"[^A-Za-z0-9._-]+")
_MULTI_DASH_RE = re.compile(r"-{2,}")


def sanitize_sku(raw_sku: str) -> str:
    """Sanitize a SKU string for safe cross-platform Amazon image filenames."""
    cleaned = raw_sku.strip().replace(" ", "-").replace("/", "-").replace("\\", "-")
    cleaned = _INVALID_SKU_CHARS_RE.sub("-", cleaned)
    cleaned = _MULTI_DASH_RE.sub("-", cleaned)
    cleaned = cleaned.strip(".-_")
    return cleaned if cleaned else "UNKNOWN"


def normalize_image_type(raw_type: str) -> str:
    """Normalize an image type label to Amazon's `MAIN` or `PT01`..`PT99` convention."""
    token = raw_type.strip().upper()
    if token in {"MAIN", "0", "00", "PRIMARY"}:
        return "MAIN"
    if token.startswith("PT") and token[2:].isdigit():
        num = int(token[2:])
        if 1 <= num <= 99:
            return f"PT{num:02d}"
    if token.isdigit():
        num = int(token)
        if 1 <= num <= 99:
            return f"PT{num:02d}"
    raise ValueError(
        f"Invalid image_type '{raw_type}'. Expected 'MAIN', 'PT01'..'PT99', or numeric index 0..99."
    )


def discover_images(input_dir: Path, output_dir: Optional[Path] = None) -> list[Path]:
    """Recursively find supported image files inside `input_dir`.

    Hidden metadata files (e.g., `.DS_Store`, `._*`), non-image files, and any
    files inside `output_dir` (when nested under `input_dir`) are skipped.
    """
    resolved_input = input_dir.resolve()
    if not resolved_input.exists():
        raise FileNotFoundError(f"Input directory does not exist: {input_dir}")
    if not resolved_input.is_dir():
        raise NotADirectoryError(f"Input path is not a directory: {input_dir}")

    resolved_output: Optional[Path] = None
    if output_dir is not None:
        candidate = output_dir.resolve()
        if candidate == resolved_input or resolved_input in candidate.parents:
            resolved_output = candidate
            logger.info(
                "Output directory (%s) is inside input directory; skipping it during scan.",
                resolved_output,
            )

    discovered: list[Path] = []
    skipped_non_image = 0

    for path in sorted(resolved_input.rglob("*")):
        if not path.is_file():
            continue
        if resolved_output is not None and (
            resolved_output == path.parent or resolved_output in path.parents
        ):
            continue
        if path.name.startswith("."):
            continue
        if path.suffix.lower() in SUPPORTED_EXTENSIONS:
            discovered.append(path)
        else:
            skipped_non_image += 1

    if skipped_non_image:
        logger.debug("Skipped %d non-image file(s) in %s.", skipped_non_image, input_dir)

    return discovered


def load_sku_map(
    csv_path: Path,
) -> tuple[dict[str, SkuMapEntry], dict[str, SkuMapEntry], set[str]]:
    """Load `--sku-map` CSV (`filename,sku,image_type`).

    Returns:
        `(by_rel_path, by_basename, ambiguous_basenames)` where all keys are
        lowercased POSIX strings.
    """
    if not csv_path.exists():
        raise FileNotFoundError(f"SKU map CSV not found: {csv_path}")

    by_rel_path: dict[str, SkuMapEntry] = {}
    by_basename: dict[str, SkuMapEntry] = {}
    ambiguous_basenames: set[str] = set()

    with csv_path.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        if reader.fieldnames is None:
            raise ValueError(f"SKU map CSV is empty or missing headers: {csv_path}")

        field_lookup = {name.strip().lower(): name for name in reader.fieldnames}
        required = ("filename", "sku", "image_type")
        missing = [col for col in required if col not in field_lookup]
        if missing:
            raise ValueError(
                f"SKU map CSV missing required column(s): {', '.join(missing)}. "
                f"Found: {reader.fieldnames}"
            )

        for row_idx, row in enumerate(reader, start=2):
            raw_filename = (row.get(field_lookup["filename"]) or "").strip()
            raw_sku = (row.get(field_lookup["sku"]) or "").strip()
            raw_type = (row.get(field_lookup["image_type"]) or "MAIN").strip()

            if not raw_filename and not raw_sku:
                continue
            if not raw_filename or not raw_sku:
                raise ValueError(
                    f"SKU map CSV row {row_idx} is missing 'filename' or 'sku'."
                )

            norm_rel = raw_filename.replace("\\", "/").lstrip("./").lower()
            base_name = Path(norm_rel).name.lower()
            entry = SkuMapEntry(
                filename=raw_filename,
                sku=sanitize_sku(raw_sku),
                image_type=normalize_image_type(raw_type or "MAIN"),
            )

            by_rel_path[norm_rel] = entry
            if base_name in by_basename and by_basename[base_name] != entry:
                ambiguous_basenames.add(base_name)
            else:
                by_basename[base_name] = entry

    if ambiguous_basenames:
        logger.warning(
            "SKU map contains duplicate basenames across subfolders (%d). "
            "Use relative paths in 'filename' column for exact matching.",
            len(ambiguous_basenames),
        )

    return by_rel_path, by_basename, ambiguous_basenames


def parse_sku_from_filename(
    relative_path: Path, sibling_prefixes: set[str]
) -> tuple[str, Optional[str]]:
    """Infer `(sku, image_type)` from an input filename.

    Explicit suffixes (`SKU.MAIN.jpg`, `SKU_PT01.png`, `SKU-main.heic`) are
    honored immediately. Trailing numeric suffixes like `SKU_1.jpg` / `SKU_2.jpg`
    are only treated as image indices when multiple files share the same base
    prefix, preventing accidental mangling of SKUs such as `BRACELET_01`.
    """
    stem = relative_path.stem.strip()

    explicit = _EXPLICIT_TYPE_RE.match(stem)
    if explicit:
        sku = sanitize_sku(explicit.group("sku"))
        img_type = normalize_image_type(explicit.group("img_type"))
        return sku, img_type

    numeric = _NUMERIC_SUFFIX_RE.match(stem)
    if numeric:
        prefix = sanitize_sku(numeric.group("sku"))
        if prefix.lower() in sibling_prefixes:
            idx = int(numeric.group("idx"))
            if idx == 1:
                return prefix, "MAIN"
            if 2 <= idx <= 99:
                return prefix, f"PT{idx - 1:02d}"
            return prefix, None

    return sanitize_sku(stem), None


def _next_available_image_type(used_types: set[str]) -> str:
    """Return `MAIN` if unused, otherwise the first free `PT01`..`PT99` slot."""
    if "MAIN" not in used_types:
        return "MAIN"
    for idx in range(1, 100):
        candidate = f"PT{idx:02d}"
        if candidate not in used_types:
            return candidate
    raise ValueError("Exceeded 100 images (MAIN + PT01..PT99) for a single SKU.")


def build_input_tasks(
    image_paths: list[Path],
    input_dir: Path,
    output_dir: Path,
    sku_map_path: Optional[Path] = None,
) -> list[InputTask]:
    """Map discovered input images to collision-free Amazon output tasks."""
    resolved_input = input_dir.resolve()
    resolved_output = output_dir.resolve()

    by_rel_path: dict[str, SkuMapEntry] = {}
    by_basename: dict[str, SkuMapEntry] = {}
    ambiguous_basenames: set[str] = set()
    if sku_map_path is not None:
        by_rel_path, by_basename, ambiguous_basenames = load_sku_map(sku_map_path)

    rel_paths = [p.resolve().relative_to(resolved_input) for p in image_paths]

    # Identify prefixes shared by multiple files with trailing numeric indices
    # so `NECK100_1.jpg` & `NECK100_2.jpg` group under SKU `NECK100`.
    prefix_counts: dict[str, int] = defaultdict(int)
    for rel in rel_paths:
        match = _NUMERIC_SUFFIX_RE.match(rel.stem.strip())
        if match and not _EXPLICIT_TYPE_RE.match(rel.stem.strip()):
            prefix_counts[sanitize_sku(match.group("sku")).lower()] += 1
    sibling_prefixes = {k for k, count in prefix_counts.items() if count > 1}

    used_by_sku: dict[str, set[str]] = defaultdict(set)
    tasks: list[InputTask] = []

    for src_path, rel_path in zip(image_paths, rel_paths):
        rel_key = rel_path.as_posix().lower()
        base_key = rel_path.name.lower()

        entry: Optional[SkuMapEntry] = by_rel_path.get(rel_key)
        if entry is None and base_key not in ambiguous_basenames:
            entry = by_basename.get(base_key)
        elif entry is None and base_key in ambiguous_basenames:
            logger.warning(
                "Ambiguous SKU map match for '%s'; falling back to filename parsing.",
                rel_path.as_posix(),
            )

        if entry is not None:
            sku = entry.sku
            desired_type: Optional[str] = entry.image_type
        else:
            sku, desired_type = parse_sku_from_filename(rel_path, sibling_prefixes)

        sku_key = sku.lower()
        if desired_type is not None and desired_type not in used_by_sku[sku_key]:
            image_type = desired_type
        else:
            if desired_type is not None and desired_type in used_by_sku[sku_key]:
                image_type = _next_available_image_type(used_by_sku[sku_key])
                logger.warning(
                    "Collision on %s.%s for '%s'; reassigned to %s.%s.",
                    sku,
                    desired_type,
                    rel_path.as_posix(),
                    sku,
                    image_type,
                )
            else:
                image_type = _next_available_image_type(used_by_sku[sku_key])

        if not _VALID_IMAGE_TYPE_RE.match(image_type):
            raise ValueError(f"Generated invalid image_type '{image_type}' for {src_path}")

        used_by_sku[sku_key].add(image_type)
        output_filename = f"{sku}.{image_type}.jpg"
        output_path = resolved_output / output_filename

        tasks.append(
            InputTask(
                source_path=src_path,
                relative_path=rel_path,
                sku=sku,
                image_type=image_type,
                output_path=output_path,
            )
        )

    return tasks
