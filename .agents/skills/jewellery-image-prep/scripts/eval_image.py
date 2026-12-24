#!/usr/bin/env python3
"""Automated quality & compliance evaluator for Madhis Handcrafts jewellery images."""

from __future__ import annotations

import argparse
import io
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageCms


def _check_srgb(img: Image.Image) -> tuple[bool, str]:
    icc = img.info.get("icc_profile")
    if not icc:
        return True, "No embedded ICC (assumed sRGB)"
    try:
        prof = ImageCms.ImageCmsProfile(io.BytesIO(icc))
        desc = ImageCms.getProfileDescription(prof).strip()
        is_srgb = "srgb" in desc.lower()
        return is_srgb, desc or "Unknown ICC"
    except Exception as exc:
        return False, f"Unreadable ICC ({exc})"


def evaluate_image(image_path: Path, target: str) -> dict[str, object]:
    """Evaluate a jewellery output image against Amazon or Storefront rules."""
    if not image_path.exists():
        raise FileNotFoundError(f"Image not found: {image_path}")

    file_size_bytes = image_path.stat().st_size
    ext = image_path.suffix.lower()

    with Image.open(image_path) as raw:
        fmt = (raw.format or ext.lstrip(".")).upper()
        srgb_ok, profile_name = _check_srgb(raw)
        rgb = np.asarray(raw.convert("RGB"), dtype=np.uint8)

    h, w = rgb.shape[:2]
    aspect = w / float(h) if h else 0.0
    failures: list[str] = []
    warnings: list[str] = []

    if target == "amazon":
        if w != h:
            failures.append(f"Expected 1:1 square for Amazon, got {w}x{h}.")
        if max(w, h) < 1000:
            failures.append(f"Longest side {max(w, h)}px is below Amazon 1000px minimum.")
        elif max(w, h) < 2000:
            warnings.append(f"Resolution {w}x{h} works, but 2000x2000 is recommended for zoom.")
        if fmt != "JPEG":
            failures.append(f"Expected JPEG for Amazon, got {fmt}.")
        if file_size_bytes >= 10_000_000:
            failures.append(f"File size {file_size_bytes} bytes exceeds 10 MB limit.")
        if not srgb_ok:
            failures.append(f"Colour profile '{profile_name}' is not sRGB.")

        # Pure white corner & border check
        c = min(10, h // 10, w // 10)
        corners = np.concatenate(
            [
                rgb[:c, :c].reshape(-1, 3),
                rgb[:c, -c:].reshape(-1, 3),
                rgb[-c:, :c].reshape(-1, 3),
                rgb[-c:, -c:].reshape(-1, 3),
            ],
            axis=0,
        )
        corner_min = int(corners.min())
        edges = np.concatenate(
            [rgb[0, :], rgb[-1, :], rgb[:, 0], rgb[:, -1]],
            axis=0,
        )
        edge_min = int(edges.min())
        non_white_edges = int((edges.min(axis=1) < 250).sum())
        if corner_min < 250 or non_white_edges > 0:
            failures.append(
                f"Background borders not pure white (corner_min={corner_min}, "
                f"edge_min={edge_min}, non_white_edge_pixels={non_white_edges})."
            )

        # Product fill % (pixels darker than 248 on any channel)
        fg_mask = rgb.min(axis=2) < 248
        ys, xs = np.where(fg_mask)
        if ys.size == 0:
            fill_pct = 0.0
            failures.append("Image appears completely blank white.")
        else:
            box_w = int(xs.max() - xs.min() + 1)
            box_h = int(ys.max() - ys.min() + 1)
            fill_pct = max(box_w / float(w), box_h / float(h)) * 100.0
            if fill_pct < 85.0:
                failures.append(f"Product fill {fill_pct:.1f}% is below Amazon 85% minimum.")

        checks = {
            "dimensions": f"{w}x{h}",
            "format": fmt,
            "file_size_kb": round(file_size_bytes / 1024.0, 1),
            "color_profile": profile_name,
            "corner_min_rgb": corner_min,
            "non_white_edge_pixels": non_white_edges,
            "fill_percentage": round(fill_pct, 1),
        }
    else:
        # Storefront: 4:5 portrait, <= 1200px longest side, WebP <= 200 KB
        if abs(aspect - 0.8) > 0.03:
            failures.append(f"Expected 4:5 portrait (0.80), got {w}x{h} (ratio {aspect:.2f}).")
        if max(w, h) > 1200:
            warnings.append(f"Longest side {max(w, h)}px exceeds 1200px storefront target.")
        if fmt != "WEBP":
            warnings.append(f"Format is {fmt}; storefront prefers WebP.")
        if file_size_bytes > 200 * 1024:
            warnings.append(
                f"File size {file_size_bytes / 1024.0:.1f} KB exceeds 200 KB storefront target."
            )

        checks = {
            "dimensions": f"{w}x{h}",
            "aspect_ratio": round(aspect, 3),
            "format": fmt,
            "file_size_kb": round(file_size_bytes / 1024.0, 1),
            "color_profile": profile_name,
        }

    return {
        "file": str(image_path),
        "target": target,
        "status": "PASS" if not failures else "FAIL",
        "checks": checks,
        "failures": failures,
        "warnings": warnings,
    }


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Evaluate a jewellery product image for Amazon or Madhis Storefront compliance."
    )
    parser.add_argument("--input", required=True, help="Path to the output image file.")
    parser.add_argument(
        "--target",
        choices=["amazon", "storefront"],
        default="amazon",
        help="Compliance target profile (default: amazon).",
    )
    args = parser.parse_args()

    result = evaluate_image(Path(args.input), args.target)
    print(json.dumps(result, indent=2))
    return 0 if result["status"] == "PASS" else 1


if __name__ == "__main__":
    sys.exit(main())
