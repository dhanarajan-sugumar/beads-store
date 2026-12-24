"""Command-line interface and multiprocessing batch runner."""

from __future__ import annotations

import argparse
import logging
import multiprocessing
import os
import sys
import time
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path
from typing import Callable, Optional

import numpy as np
from PIL import Image

from .models import (
    AMAZON_DEFAULT_FILL_RATIO,
    AMAZON_DEFAULT_QUALITY,
    AMAZON_DEFAULT_SIZE,
    AMAZON_MAX_DIMENSION,
    AMAZON_MAX_QUALITY,
    AMAZON_MIN_DIMENSION,
    AMAZON_MIN_FILL_RATIO,
    AMAZON_MIN_QUALITY,
    DEFAULT_MODEL,
    BatchItemResult,
    InputTask,
    ProcessingConfig,
)
from .processing import (
    init_worker_session,
    process_single_image,
    validate_rembg_model,
)
from .sku import build_input_tasks, discover_images
from .validation import (
    format_result_line,
    print_batch_summary,
    validate_output_image,
    write_report_csv,
)

logger = logging.getLogger(__name__)


def _default_workers() -> int:
    """Choose a memory-safe default worker count for ONNX Runtime sessions."""
    cpu_count = os.cpu_count() or 2
    return max(1, min(4, cpu_count // 2))


def _configure_logging(level_name: str) -> None:
    """Configure root logging with concise timestamps and level tags."""
    level = getattr(logging, level_name.upper(), logging.INFO)
    logging.basicConfig(
        level=level,
        format="%(asctime)s | %(levelname)-7s | %(message)s",
        datefmt="%H:%M:%S",
        stream=sys.stderr,
        force=True,
    )


def _worker_init(model_name: str, intra_op_threads: int, log_level: str) -> None:
    """Initialize logging and pre-load the `rembg` ONNX session once per worker."""
    _configure_logging(log_level)
    init_worker_session(model_name=model_name, intra_op_threads=intra_op_threads)


def _execute_task(
    task: InputTask,
    canvas_size: int,
    model_name: str,
    soft_shadow: bool,
    enhance: bool,
    quality: int,
    fill_ratio: float,
    mask_predictor: Optional[Callable[[Image.Image], np.ndarray]] = None,
) -> BatchItemResult:
    """Process and validate a single image task, catching all per-file exceptions."""
    t0 = time.perf_counter()
    try:
        diag = process_single_image(
            task.source_path,
            task.output_path,
            canvas_size=canvas_size,
            model_name=model_name,
            soft_shadow=soft_shadow,
            enhance=enhance,
            quality=quality,
            fill_ratio=fill_ratio,
            mask_predictor=mask_predictor,
        )
        val = validate_output_image(task.output_path)
        elapsed = time.perf_counter() - t0

        needs_review = bool(diag.review_reasons) or not val.passed
        if not val.passed:
            status = "FAIL"
        elif diag.review_reasons:
            status = "PASS_WITH_REVIEW"
        else:
            status = "PASS"

        return BatchItemResult(
            source_file=task.relative_path.as_posix(),
            sku=task.sku,
            image_type=task.image_type,
            output_file=task.output_path.name,
            status=status,
            needs_manual_review=needs_review,
            processing_time_s=elapsed,
            diagnostics=diag,
            validation=val,
        )
    except Exception as exc:
        elapsed = time.perf_counter() - t0
        logger.exception("Failed processing '%s': %s", task.source_path, exc)
        return BatchItemResult(
            source_file=task.relative_path.as_posix(),
            sku=task.sku,
            image_type=task.image_type,
            output_file=task.output_path.name,
            status="ERROR",
            needs_manual_review=True,
            processing_time_s=elapsed,
            error_message=f"{type(exc).__name__}: {exc}",
        )


def _positive_int(value: str) -> int:
    """Argparse validator requiring a positive integer."""
    parsed = int(value)
    if parsed < 1:
        raise argparse.ArgumentTypeError("Value must be >= 1.")
    return parsed


def _canvas_size(value: str) -> int:
    """Argparse validator for Amazon image dimensions (1000..10000)."""
    parsed = int(value)
    if not (AMAZON_MIN_DIMENSION <= parsed <= AMAZON_MAX_DIMENSION):
        raise argparse.ArgumentTypeError(
            f"Size must be between {AMAZON_MIN_DIMENSION} and {AMAZON_MAX_DIMENSION} px."
        )
    return parsed


def _jpeg_quality(value: str) -> int:
    """Argparse validator for Amazon JPEG quality (90..95)."""
    parsed = int(value)
    if not (AMAZON_MIN_QUALITY <= parsed <= AMAZON_MAX_QUALITY):
        raise argparse.ArgumentTypeError(
            f"Quality must be between {AMAZON_MIN_QUALITY} and {AMAZON_MAX_QUALITY}."
        )
    return parsed


def _fill_ratio(value: str) -> float:
    """Argparse validator for product frame fill ratio (0.85..0.96)."""
    parsed = float(value)
    if not (AMAZON_MIN_FILL_RATIO <= parsed <= 0.96):
        raise argparse.ArgumentTypeError(
            f"Fill ratio must be between {AMAZON_MIN_FILL_RATIO:.2f} and 0.96."
        )
    return parsed


def build_parser() -> argparse.ArgumentParser:
    """Build and return the CLI argument parser."""
    parser = argparse.ArgumentParser(
        prog="jewellery-prep",
        description=(
            "Batch-convert beaded jewellery photos into Amazon Marketplace "
            "compliant main and secondary JPEG images."
        ),
        formatter_class=argparse.ArgumentDefaultsHelpFormatter,
    )
    parser.add_argument(
        "--input",
        required=True,
        type=Path,
        help="Input directory containing product photos (scanned recursively).",
    )
    parser.add_argument(
        "--output",
        required=True,
        type=Path,
        help="Output directory for Amazon-compliant JPEG images and report.csv.",
    )
    parser.add_argument(
        "--size",
        type=_canvas_size,
        default=AMAZON_DEFAULT_SIZE,
        help="Square output canvas size in pixels (1000 to 10000).",
    )
    parser.add_argument(
        "--model",
        type=str,
        default=DEFAULT_MODEL,
        help="rembg segmentation model (e.g., isnet-general-use, u2net, birefnet-general).",
    )
    parser.add_argument(
        "--soft-shadow",
        action="store_true",
        help="Add a subtle contact drop shadow beneath the product (edges remain pure white).",
    )
    parser.add_argument(
        "--sku-map",
        type=Path,
        default=None,
        help="Optional CSV mapping file with columns: filename, sku, image_type.",
    )
    parser.add_argument(
        "--workers",
        type=_positive_int,
        default=_default_workers(),
        help="Number of worker processes for batch conversion.",
    )
    parser.add_argument(
        "--enhance",
        action="store_true",
        help=(
            "Enable conservative, colour-safe light enhancement "
            "(neutral-highlight WB, gentle Lab contrast, slight sharpening)."
        ),
    )
    parser.add_argument(
        "--quality",
        type=_jpeg_quality,
        default=AMAZON_DEFAULT_QUALITY,
        help="JPEG output quality (90 to 95).",
    )
    parser.add_argument(
        "--fill-ratio",
        type=_fill_ratio,
        default=AMAZON_DEFAULT_FILL_RATIO,
        help="Target longest-side product fill ratio on the square canvas (0.85 to 0.96).",
    )
    parser.add_argument(
        "--report",
        type=Path,
        default=None,
        help="Optional custom path for the CSV validation report (default: <output>/report.csv).",
    )
    parser.add_argument(
        "--log-level",
        choices=("DEBUG", "INFO", "WARNING", "ERROR"),
        default="INFO",
        help="Logging verbosity level.",
    )
    return parser


def run_batch(
    config: ProcessingConfig,
    *,
    mask_predictor: Optional[Callable[[Image.Image], np.ndarray]] = None,
) -> tuple[list[BatchItemResult], Path]:
    """Execute the full batch conversion pipeline and write `report.csv`."""
    report_path = (
        config.report_path
        if config.report_path is not None
        else config.output_dir.resolve() / "report.csv"
    )
    config.output_dir.mkdir(parents=True, exist_ok=True)

    image_paths = discover_images(config.input_dir, output_dir=config.output_dir)
    if not image_paths:
        logger.warning("No supported image files found in %s.", config.input_dir)
        write_report_csv([], report_path)
        return [], report_path

    tasks = build_input_tasks(
        image_paths,
        input_dir=config.input_dir,
        output_dir=config.output_dir,
        sku_map_path=config.sku_map_path,
    )
    logger.info(
        "Discovered %d image(s). Starting conversion (model=%s, size=%dx%d, workers=%d, soft_shadow=%s, enhance=%s).",
        len(tasks),
        config.model,
        config.size,
        config.size,
        config.workers,
        config.soft_shadow,
        config.enhance,
    )

    if mask_predictor is None:
        validate_rembg_model(config.model)

    results: list[BatchItemResult] = []
    use_pool = config.workers > 1 and len(tasks) > 1 and mask_predictor is None

    if not use_pool:
        if mask_predictor is None:
            init_worker_session(
                model_name=config.model,
                intra_op_threads=max(1, (os.cpu_count() or 2) - 1),
            )
        for task in tasks:
            res = _execute_task(
                task,
                canvas_size=config.size,
                model_name=config.model,
                soft_shadow=config.soft_shadow,
                enhance=config.enhance,
                quality=config.quality,
                fill_ratio=config.fill_ratio,
                mask_predictor=mask_predictor,
            )
            results.append(res)
            print(format_result_line(res), flush=True)
    else:
        effective_workers = min(config.workers, len(tasks))
        threads_per_worker = max(1, (os.cpu_count() or 2) // effective_workers)
        # Use `spawn` so ONNX Runtime threads never deadlock across a forked process.
        mp_ctx = multiprocessing.get_context("spawn")
        with ProcessPoolExecutor(
            max_workers=effective_workers,
            mp_context=mp_ctx,
            initializer=_worker_init,
            initargs=(config.model, threads_per_worker, config.log_level),
        ) as executor:
            future_to_task = {
                executor.submit(
                    _execute_task,
                    task,
                    config.size,
                    config.model,
                    config.soft_shadow,
                    config.enhance,
                    config.quality,
                    config.fill_ratio,
                    None,
                ): task
                for task in tasks
            }
            for future in as_completed(future_to_task):
                task = future_to_task[future]
                try:
                    res = future.result()
                except Exception as exc:
                    logger.exception(
                        "Worker process failed for '%s': %s", task.source_path, exc
                    )
                    res = BatchItemResult(
                        source_file=task.relative_path.as_posix(),
                        sku=task.sku,
                        image_type=task.image_type,
                        output_file=task.output_path.name,
                        status="ERROR",
                        needs_manual_review=True,
                        processing_time_s=0.0,
                        error_message=f"WorkerError: {exc}",
                    )
                results.append(res)
                print(format_result_line(res), flush=True)

        # Keep report.csv stably ordered by input relative path.
        results.sort(key=lambda r: r.source_file)

    write_report_csv(results, report_path)
    return results, report_path


def main(argv: Optional[list[str]] = None) -> int:
    """CLI entrypoint. Returns exit code 0 on success, 1 on failures/errors."""
    parser = build_parser()
    args = parser.parse_args(argv)
    _configure_logging(args.log_level)

    config = ProcessingConfig(
        input_dir=args.input,
        output_dir=args.output,
        size=args.size,
        model=args.model,
        soft_shadow=args.soft_shadow,
        enhance=args.enhance,
        quality=args.quality,
        fill_ratio=args.fill_ratio,
        workers=args.workers,
        sku_map_path=args.sku_map,
        report_path=args.report,
        log_level=args.log_level,
    )

    try:
        results, report_path = run_batch(config)
    except Exception as exc:
        logger.error("Fatal error: %s", exc)
        return 1

    print_batch_summary(results, report_path)
    has_failures = any(r.status in {"FAIL", "ERROR"} for r in results)
    return 1 if has_failures else 0
