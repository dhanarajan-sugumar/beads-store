"""Unit and offline end-to-end tests for the Amazon jewellery image pipeline."""

from __future__ import annotations

import csv
import io
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image, ImageCms, ImageDraw

from jewellery_prep.cli import run_batch
from jewellery_prep.models import ProcessingConfig
from jewellery_prep.processing import (
    apply_light_enhancement,
    load_image_as_srgb,
    process_single_image,
    refine_jewellery_mask,
)
from jewellery_prep.sku import build_input_tasks, discover_images
from jewellery_prep.validation import validate_output_image


def _make_beaded_necklace_scene(
    size: tuple[int, int] = (1000, 1000),
    bg_color: tuple[int, int, int] = (45, 70, 110),
    bead_color: tuple[int, int, int] = (200, 60, 50),
    *,
    include_thin_chain: bool = False,
    include_pinhole: bool = False,
    include_translucent_region: bool = False,
    include_stray_dust: bool = False,
    include_bg_gap_pinhole: bool = False,
) -> tuple[np.ndarray, np.ndarray]:
    """Synthesize an RGB photo and matching alpha mask of a beaded necklace loop."""
    h, w = size
    bg = np.full((h, w, 3), bg_color, dtype=np.uint8)
    rgb_img = Image.fromarray(bg, mode="RGB")
    mask_img = Image.new("L", (w, h), 0)
    rgb_draw = ImageDraw.Draw(rgb_img)
    mask_draw = ImageDraw.Draw(mask_img)

    cx, cy = w // 2, h // 2
    radius = int(min(w, h) * 0.28)
    bead_r = int(min(w, h) * 0.042)
    num_beads = 18

    # Draw connecting necklace cord/thread so beads form a real closed loop.
    cord_bbox = (cx - radius, cy - radius, cx + radius, cy + radius)
    if include_thin_chain:
        # Thicker silk/gold cord on lower loop, thin 3px chain exposed across top.
        rgb_draw.ellipse(cord_bbox, outline=(215, 185, 95), width=3)
        mask_draw.ellipse(cord_bbox, outline=145, width=3)
    else:
        rgb_draw.ellipse(cord_bbox, outline=(195, 165, 85), width=4)
        mask_draw.ellipse(cord_bbox, outline=255, width=4)

    for i in range(num_beads):
        angle = 2.0 * np.pi * i / num_beads
        if include_thin_chain and 1.15 * np.pi < angle < 1.85 * np.pi:
            # Leave thin metallic chain exposed at the top of the necklace.
            continue
        bx = int(cx + radius * np.cos(angle))
        by = int(cy + radius * np.sin(angle))
        box = (bx - bead_r, by - bead_r, bx + bead_r, by + bead_r)
        if include_translucent_region and i % 3 == 0:
            # Blend crystal bead with cloth background & soft intermediate alpha.
            tint = tuple(int(0.55 * 225 + 0.45 * bg_color[c]) for c in range(3))
            rgb_draw.ellipse(box, fill=tint)
            mask_draw.ellipse(box, fill=145)
        else:
            rgb_draw.ellipse(box, fill=bead_color)
            mask_draw.ellipse(box, fill=255)

    if include_pinhole:
        # Punch a tiny bright specular pinhole inside the rightmost bead.
        px = cx + radius
        py = cy
        rgb_draw.ellipse((px - 3, py - 3, px + 3, py + 3), fill=(252, 252, 252))
        mask_draw.ellipse((px - 3, py - 3, px + 3, py + 3), fill=0)

    if include_bg_gap_pinhole:
        # Punch a small enclosed gap (radius 4 => ~50 px) showing exact bg color.
        gx = cx - radius
        gy = cy
        rgb_draw.ellipse((gx - 4, gy - 4, gx + 4, gy + 4), fill=bg_color)
        mask_draw.ellipse((gx - 4, gy - 4, gx + 4, gy + 4), fill=0)

    if include_stray_dust:
        # Add a tiny distant background speck far from the necklace.
        rgb_draw.ellipse((20, 20, 28, 28), fill=(190, 190, 190))
        mask_draw.ellipse((20, 20, 28, 28), fill=200)

    return np.asarray(rgb_img, dtype=np.uint8), np.asarray(mask_img, dtype=np.uint8)


class TestSkuAndDiscovery(unittest.TestCase):
    def test_recursive_discovery_skips_non_images_and_nested_output(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            inp = root / "photos"
            out = inp / "out"
            sub = inp / "bracelets"
            sub.mkdir(parents=True)
            out.mkdir(parents=True)

            (inp / "SKU1.jpg").write_bytes(b"fake")
            (sub / "SKU2.WEBP").write_bytes(b"fake")
            (sub / "notes.txt").write_text("skip me")
            (sub / ".DS_Store").write_bytes(b"skip")
            (out / "SKU1.MAIN.jpg").write_bytes(b"already processed")

            found = discover_images(inp, output_dir=out)
            names = sorted(p.name for p in found)
            self.assertEqual(names, ["SKU1.jpg", "SKU2.WEBP"])

    def test_sku_map_and_collision_resolution(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            inp = root / "in"
            out = root / "out"
            sub = inp / "sub"
            sub.mkdir(parents=True)
            out.mkdir(parents=True)

            f1 = inp / "neck_a.jpg"
            f2 = sub / "neck_b.png"
            f3 = inp / "BRACELET_01.jpg"
            f4 = inp / "CHARM_1.jpg"
            f5 = inp / "CHARM_2.jpg"
            for f in (f1, f2, f3, f4, f5):
                f.write_bytes(b"img")

            csv_path = root / "map.csv"
            csv_path.write_text(
                "filename,sku,image_type\n"
                "neck_a.jpg,NECK-100,MAIN\n"
                "sub/neck_b.png,NECK-100,MAIN\n",  # intentional collision -> PT01
                encoding="utf-8-sig",
            )

            tasks = build_input_tasks(
                [f3, f4, f5, f1, f2],
                input_dir=inp,
                output_dir=out,
                sku_map_path=csv_path,
            )
            by_name = {t.source_path.name: t.output_path.name for t in tasks}
            self.assertEqual(by_name["neck_a.jpg"], "NECK-100.MAIN.jpg")
            self.assertEqual(by_name["neck_b.png"], "NECK-100.PT01.jpg")
            # Single file with _01 keeps full SKU rather than stripping _01.
            self.assertEqual(by_name["BRACELET_01.jpg"], "BRACELET_01.MAIN.jpg")
            # Sibling numbered files group under same SKU.
            self.assertEqual(by_name["CHARM_1.jpg"], "CHARM.MAIN.jpg")
            self.assertEqual(by_name["CHARM_2.jpg"], "CHARM.PT01.jpg")


class TestMaskRefinementAndEdgeCases(unittest.TestCase):
    def test_preserves_inner_loop_and_bg_gap_while_filling_specular_pinhole(self) -> None:
        rgb, raw_mask = _make_beaded_necklace_scene(
            include_pinhole=True,
            include_bg_gap_pinhole=True,
            include_stray_dust=True,
        )
        refined, diag = refine_jewellery_mask(rgb, raw_mask)

        # Center loop must stay completely transparent!
        self.assertEqual(float(refined[500, 500]), 0.0)
        self.assertGreaterEqual(diag.holes_preserved_count, 2)
        # Bright specular pinhole inside rightmost bead (x=780, y=500) filled.
        self.assertGreater(float(refined[500, 780]), 0.80)
        self.assertGreaterEqual(diag.holes_filled_count, 1)
        # Small enclosed gap matching exact background color (x=220, y=500) preserved.
        self.assertLess(float(refined[500, 220]), 0.15)
        # Distant stray dust speck (x=24, y=24) removed.
        self.assertEqual(float(refined[24, 24]), 0.0)
        self.assertGreaterEqual(diag.stray_components_removed, 1)

    def test_preserves_thin_chain_pixels(self) -> None:
        rgb, raw_mask = _make_beaded_necklace_scene(include_thin_chain=True)
        refined, _ = refine_jewellery_mask(rgb, raw_mask)
        # Top center of necklace arc is at (x=500, y=220).
        chain_strip = refined[215:226, 495:505]
        self.assertGreater(float(chain_strip.max()), 0.45)

    def test_preserves_translucent_crystal_bead_alpha(self) -> None:
        rgb, raw_mask = _make_beaded_necklace_scene(include_translucent_region=True)
        refined, diag = refine_jewellery_mask(rgb, raw_mask)
        # Rightmost bead (i=0) is translucent with raw alpha 145 (~0.57).
        center_alpha = float(refined[500, 780])
        self.assertGreater(center_alpha, 0.35)
        self.assertLess(center_alpha, 0.78)
        self.assertGreater(diag.translucent_fraction, 0.08)
        self.assertTrue(any("TRANSLUCENT" in w for w in diag.warnings))

    def test_flags_dark_beads_on_dark_background(self) -> None:
        rgb, raw_mask = _make_beaded_necklace_scene(
            bg_color=(22, 22, 26),
            bead_color=(38, 36, 40),
        )
        _, diag = refine_jewellery_mask(rgb, raw_mask)
        self.assertTrue(diag.dark_on_dark)
        self.assertIn("LOW_CONTRAST_DARK_ON_DARK", diag.review_reasons)

    def test_enhancement_keeps_bead_hue_stable(self) -> None:
        rgb, raw_mask = _make_beaded_necklace_scene(bead_color=(22, 145, 130))
        alpha = raw_mask.astype(np.float32) / 255.0
        fg = rgb.astype(np.float32) / 255.0
        enhanced = apply_light_enhancement(fg, alpha)
        solid = alpha >= 0.95
        mean_diff = float(np.abs(enhanced[solid] - fg[solid]).mean() * 255.0)
        # Must remain extremely faithful to original turquoise bead colour.
        self.assertLess(mean_diff, 10.0)


class TestImageIOAndEndToEnd(unittest.TestCase):
    def test_exif_orientation_transposed(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "rotated.jpg"
            img = Image.new("RGB", (400, 200), (100, 120, 140))
            exif = img.getexif()
            exif[274] = 6  # Rotate 90 CW on display -> upright size is (200, 400).
            img.save(path, format="JPEG", exif=exif.tobytes())

            loaded, existing_alpha = load_image_as_srgb(path)
            self.assertIsNone(existing_alpha)
            self.assertEqual(loaded.size, (200, 400))

    def test_end_to_end_pipeline_and_soft_shadow_validation(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = root / "neck.png"
            out_plain = root / "NECK.MAIN.jpg"
            out_shadow = root / "NECK.PT01.jpg"

            rgb, raw_mask = _make_beaded_necklace_scene(
                size=(1200, 1000),
                include_thin_chain=True,
                include_translucent_region=True,
            )
            # Save source as RGB (no alpha) so predictor hook runs.
            Image.fromarray(rgb, mode="RGB").save(src)

            def fake_predictor(_img: Image.Image) -> np.ndarray:
                return raw_mask

            diag_plain = process_single_image(
                src,
                out_plain,
                canvas_size=2000,
                soft_shadow=False,
                enhance=True,
                quality=92,
                fill_ratio=0.86,
                mask_predictor=fake_predictor,
            )
            val_plain = validate_output_image(out_plain)
            self.assertTrue(val_plain.passed, msg=f"Failed: {val_plain.failure_reasons}")
            self.assertTrue(val_plain.corners_edges_white)
            self.assertTrue(val_plain.color_profile_srgb)
            self.assertGreaterEqual(val_plain.fill_percentage, 85.0)
            self.assertEqual((val_plain.output_width, val_plain.output_height), (2000, 2000))
            self.assertGreaterEqual(diag_plain.holes_preserved_count, 1)
            self.assertNotIn("NEAR_WHITE_PRODUCT_EDGE", diag_plain.warnings)

            # Verify center of the necklace loop is still pure white in saved JPEG!
            saved = np.asarray(Image.open(out_plain), dtype=np.uint8)
            self.assertTrue(np.all(saved[1000, 1000] == 255))

            process_single_image(
                src,
                out_shadow,
                canvas_size=2000,
                soft_shadow=True,
                quality=92,
                fill_ratio=0.86,
                mask_predictor=fake_predictor,
            )
            val_shadow = validate_output_image(out_shadow)
            self.assertTrue(val_shadow.passed, msg=f"Failed: {val_shadow.failure_reasons}")
            self.assertTrue(val_shadow.corners_edges_white)

    def test_batch_continues_past_corrupt_file_and_writes_report(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            inp = root / "in"
            out = root / "out"
            inp.mkdir()

            good_rgb, good_mask = _make_beaded_necklace_scene(size=(1000, 1000))
            dark_rgb, dark_mask = _make_beaded_necklace_scene(
                size=(1000, 1000),
                bg_color=(20, 20, 25),
                bead_color=(36, 34, 40),
            )
            Image.fromarray(good_rgb, mode="RGB").save(inp / "GOOD1.jpg")
            Image.fromarray(dark_rgb, mode="RGB").save(inp / "DARK1.jpg")
            (inp / "CORRUPT1.jpg").write_bytes(b"not a real jpeg")

            masks = {"GOOD1": good_mask, "DARK1": dark_mask}

            def lookup_predictor(img: Image.Image) -> np.ndarray:
                corner_mean = float(np.asarray(img)[:10, :10].mean())
                return masks["DARK1"] if corner_mean < 40 else masks["GOOD1"]

            cfg = ProcessingConfig(
                input_dir=inp,
                output_dir=out,
                size=1200,
                workers=1,
            )
            results, report_path = run_batch(cfg, mask_predictor=lookup_predictor)
            self.assertTrue(report_path.exists())
            by_sku = {r.sku: r for r in results}

            self.assertEqual(by_sku["GOOD1"].status, "PASS")
            self.assertEqual(by_sku["DARK1"].status, "PASS_WITH_REVIEW")
            self.assertTrue(by_sku["DARK1"].needs_manual_review)
            self.assertEqual(by_sku["CORRUPT1"].status, "ERROR")

            with report_path.open("r", encoding="utf-8", newline="") as handle:
                rows = list(csv.DictReader(handle))
            self.assertEqual(len(rows), 3)

    def test_existing_rgba_png_and_srgb_icc(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = root / "cutout.png"
            out = root / "CUTOUT.MAIN.jpg"

            rgb, mask = _make_beaded_necklace_scene(size=(1000, 1000))
            rgba = np.dstack([rgb, mask])
            # Attach an sRGB ICC profile to verify clean round-trip.
            icc = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
            Image.fromarray(rgba, mode="RGBA").save(src, icc_profile=icc)

            diag = process_single_image(src, out, canvas_size=1200)
            self.assertTrue(diag.used_existing_alpha)
            val = validate_output_image(out)
            self.assertTrue(val.passed, msg=f"Failed: {val.failure_reasons}")


if __name__ == "__main__":
    unittest.main()
