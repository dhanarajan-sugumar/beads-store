# Amazon Jewellery Image Prep CLI

Batch-converts phone photos of beaded necklaces and bracelets into **Amazon Marketplace compliant** main and secondary JPEG images.

## Features

- **Recursive multi-format input**: JPG/JPEG, PNG, HEIC/HEIF, WEBP (skips non-images, hidden files, and a nested output directory).
- **Phone photo accuracy**: Fixes EXIF orientation and converts embedded ICC profiles (e.g., iPhone Display P3) to sRGB before processing so bead colours stay faithful.
- **Jewellery-aware background removal (`rembg`)**:
  - Configurable model (`isnet-general-use` default, `u2net`, `birefnet-general`, etc.) loaded once per worker process.
  - Disables `rembg`'s destructive morphological opening so thin chains, cords, and clasps stay intact.
  - Uses hysteresis component filtering to keep connected chains and nearby charms while stripping stray lint/dust.
  - Fills only tiny non-background pinholes; **preserves** necklace/bracelet inner loops and inter-strand gaps.
  - Preserves soft intermediate alpha for translucent/reflective glass and crystal beads.
  - Applies PyMatting colour decontamination strictly on semi-transparent edges (`alpha < 0.96`), keeping opaque bead RGB completely untouched.
- **Amazon output spec**:
  - Square pure white RGB `(255, 255, 255)` background (optional subtle `--soft-shadow` that fades strictly to zero before canvas edges).
  - Auto-cropped and centered at ~86% longest-side fill (safely clearing Amazon's 85%+ requirement) using premultiplied-alpha Lanczos resampling.
  - JPEG with embedded **sRGB ICC profile**, quality 90–95 (default 92), 4:4:4 chroma subsampling (`subsampling=0`), strictly under 10 MB.
  - `<SKU>.MAIN.jpg`, `<SKU>.PT01.jpg`, `<SKU>.PT02.jpg`, ... from filenames or `--sku-map` CSV.
- **Optional colour-safe enhancement (`--enhance`)**: Neutral-highlight white balance (max ±2% shift, skipped when no neutral highlights exist), gentle CIE Lab `L*`-only auto-contrast, and subtle foreground-only sharpening.
- **Post-save validation & reporting**: Re-opens every saved JPEG from disk to check corner/edge pure white, fill %, dimensions, file size, and sRGB profile; writes full telemetry and manual-review flags (e.g., dark-on-dark low contrast, poor segmentation, translucent beads) to `report.csv`.

## Folder Structure

```text
amazon_jewellery_images/
├── main.py                  # Convenience CLI entrypoint
├── requirements.txt         # Python dependencies
├── sample_sku_map.csv       # Example CSV for --sku-map
├── README.md
├── jewellery_prep/
│   ├── __init__.py
│   ├── __main__.py          # Allows `python -m jewellery_prep`
│   ├── models.py            # Constants & dataclasses
│   ├── sku.py               # Recursive discovery, CSV mapping, naming/collisions
│   ├── processing.py        # EXIF/ICC, rembg, mask refinement, shadow, JPEG save
│   ├── validation.py        # Post-save compliance checks & CSV/console report
│   └── cli.py               # argparse CLI & spawn multiprocessing runner
└── tests/
    └── test_pipeline.py     # Unit & end-to-end offline tests
```

## Installation

Python 3.10+ recommended.

```bash
cd amazon_jewellery_images
python3 -m venv .venv
source .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install --upgrade pip
pip install -r requirements.txt
```

> **Note:** On first run, `rembg` automatically downloads the chosen ONNX model weights (e.g., `isnet-general-use` or `u2net`) and caches them locally.

## Usage Examples

### 1. Basic batch run (default `isnet-general-use`, 2000×2000 px)

```bash
python3 main.py --input ./raw_photos --output ./amazon_ready
```

### 2. Custom SKU mapping CSV with `u2net`, subtle soft shadow, and 4 workers

```bash
python3 main.py \
  --input ./raw_photos \
  --output ./amazon_ready \
  --model u2net \
  --size 2000 \
  --soft-shadow \
  --sku-map ./sample_sku_map.csv \
  --workers 4
```

### 3. Larger 2500×2500 zoom images with colour-safe light enhancement

```bash
python3 -m jewellery_prep \
  --input ./raw_photos \
  --output ./amazon_ready_hd \
  --size 2500 \
  --quality 94 \
  --enhance \
  --workers 4
```

## CLI Options

| Flag | Default | Description |
| --- | --- | --- |
| `--input` | required | Input directory scanned recursively |
| `--output` | required | Output directory for JPEGs and `report.csv` |
| `--size` | `2000` | Square output canvas size (1000–10000 px) |
| `--model` | `isnet-general-use` | `rembg` model name (`isnet-general-use`, `u2net`, etc.) |
| `--soft-shadow` | off | Add a subtle contact shadow (perimeter remains pure white) |
| `--enhance` | off | Enable conservative colour-safe WB, Lab contrast, and sharpening |
| `--sku-map` | none | CSV with columns: `filename,sku,image_type` |
| `--workers` | auto (1–4) | Multiprocessing worker count (`spawn` context for ONNX safety) |
| `--quality` | `92` | JPEG quality (90–95) |
| `--fill-ratio` | `0.86` | Target longest-side product fill ratio (0.85–0.96) |
| `--report` | `<output>/report.csv` | Override path for CSV report |
| `--log-level` | `INFO` | `DEBUG`, `INFO`, `WARNING`, or `ERROR` |

## Output Statuses in `report.csv`

- **`PASS`**: Passed all Amazon Marketplace checks with no manual-review flags.
- **`PASS_WITH_REVIEW`**: Passed hard JPEG compliance checks, but flagged for human inspection (e.g., `LOW_CONTRAST_DARK_ON_DARK`, `MASK_TOUCHES_MULTIPLE_BORDERS`, `FRAGMENTED_MASK`, `ABNORMAL_MASK_COVERAGE`).
- **`FAIL`**: Output JPEG failed one or more Amazon checks (border white, fill ≥ 85%, dimensions, < 10 MB, or sRGB ICC profile).
- **`ERROR`**: Image failed during loading/processing (batch continues cleanly).

## Running Tests

The test suite exercises mask refinement (loop/strand gap preservation, pinhole filling, thin chain retention, crystal translucency, dark-on-dark flagging), EXIF orientation, Display P3 → sRGB conversion, SKU mapping/collisions, post-save validation, and full CLI runs offline without downloading model weights:

```bash
python3 -m unittest discover -s tests -v
```
