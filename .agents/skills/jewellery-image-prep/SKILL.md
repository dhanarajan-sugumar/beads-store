---
name: jewellery-image-prep
description: >-
  Prepare, edit, and evaluate handmade bead jewellery photos for Madhis Handcrafts
  (4:5 storefront WebP) and marketplaces (Amazon, Flipkart, Meesho 1:1 pure-white sRGB JPEG).
  Use when editing jewellery photos with Nano Banana / image-generator, running local rembg
  cleanup, or evaluating output image quality and compliance.
---

# Madhis Handcrafts — Jewellery Image Prep & Evaluation

Use this skill whenever preparing, editing, or reviewing handmade bead jewellery photos (necklaces, bracelets, pendants) for **Madhis Handcrafts** or **Amazon / Flipkart / Meesho**.

---

## 1. Target Output Specifications

| Target | Aspect Ratio | Dimensions | Format & Max Size | Background | Mannequin / Bust? |
| :--- | :---: | :---: | :--- | :--- | :---: |
| **Amazon `MAIN` / Flipkart / Meesho** | **1:1 Square** | **2000 × 2000 px** *(min 1000 px)* | **sRGB JPEG** (`q=90–95`, `< 10 MB`) | **Pure White** `RGB (255,255,255)` | **NO** for Amazon `MAIN` (flat/product-only) |
| **Madhis Storefront (`web/`)** | **4:5 Portrait** | **1080 × 1350 px** *(max 1200 px)* | **WebP** (`< 200 KB`) | Clean `#FFFFFF` or warm ivory `#FAF5EC` | **Yes** (clean white bust allowed) |

---

## 2. Choose the Right Editing Method

### Method A: Generative Studio Edit (Nano Banana / `image-generator`)
**Use when:** The photo is on a **white mannequin/bust** against a light wall, has uneven room lighting, or needs studio cleanup that segmentation alone can't fix.

**Prompt Template (pass the original photo as reference):**
> Edit this handmade bead jewellery product photo into a clean e-commerce studio image.
>
> STRICT PRESERVATION RULES:
> - Keep the jewellery piece 100% faithful to the original: exact bead count, bead colours, crackle/glass translucency, gold spacer beads, pendant filigree/carving, and clasp shape. Do NOT invent, simplify, or alter any jewellery detail.
>
> STUDIO CLEANUP RULES:
> - Background: Pure seamless studio white `#FFFFFF` (RGB 255, 255, 255) with zero room clutter, props, text, or watermarks.
> - If a white display bust/mannequin is present: reconstruct a clean, symmetrical, smooth white bust neckline and shoulders with soft, even studio lighting and a subtle natural contact shadow underneath.
> - Framing: Center the subject with ~85%–88% vertical/horizontal frame fill and clean white margins on all 4 sides.

### Method B: Local Python Cutout (`amazon_jewellery_images`)
**Use when:** The jewellery is shot **flat on a table/cloth** (no mannequin) and you want **₹0 cost** with pixel-exact bead fidelity.

- **Recommended settings:**
  - `model`: **`birefnet-general`** (best edge fidelity for thin clasps & beads; `isnet-general-use` is faster fallback).
  - `edge_fade_px`: **`25` to `30` px** (retains a softened, neutralised surface transition around beads/clasps and fades smoothly to pure `#FFFFFF`).
  - `fill_ratio`: **`0.86`** (`>= 85%` Amazon minimum).
- **CLI example:**
  ```bash
  cd /Users/dhanarajan/antigravity-space/amazon_jewellery_images
  python3 main.py --input ./raw --output ./out --model birefnet-general --edge-fade 25 --size 2000
  ```

---

## 3. Mandatory Evaluation (Run Before Delivering)

Every produced image **must** pass both automated checks and visual QC:

### A. Run Automated Technical Eval
```bash
python3 .agents/skills/jewellery-image-prep/scripts/eval_image.py --input <path-to-output-image> --target amazon
```
Use `--target storefront` for 4:5 Madhis storefront WebP images.

### B. Visual Jewellery QC Checklist (Inspect the Output Image)
1. **Bead & Pendant Fidelity:** Compare side-by-side with the original — no hallucinated pendant patterns, missing spacer beads, or shifted bead colours (customers return items for colour mismatch).
2. **Inner Loops & Strands:** Spaces inside necklace loops and between double strands are clean white, not filled with grey/background blobs.
3. **Top Clasp / Thin Chains:** Clasps and jump rings are crisp and visible, not faded out.
4. **Mannequin Rim (if bust is present):** Neckline and shoulders are smooth and symmetrical, not jagged or eaten away.
5. **Translucent Beads:** Glass/crystal beads look naturally luminous against white without harsh dark fringes.
