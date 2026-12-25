/**
 * Client for the local Python Amazon Jewellery Prep API (`/api/jewellery-prep`).
 */

export interface JewelleryPrepOptions {
  sku?: string;
  imageType?: string;
  size?: number;
  model?: 'isnet-general-use' | 'u2net' | 'birefnet-general' | string;
  softShadow?: boolean;
  enhance?: boolean;
  quality?: number;
  fillRatio?: number;
  edgeFadePx?: number;
}

export interface JewelleryPrepValidation {
  passed: boolean;
  corners_edges_white: boolean;
  corner_min_rgb: number;
  edge_min_rgb: number;
  non_white_edge_pixels: number;
  fill_percentage: number;
  fill_valid: boolean;
  output_width: number;
  output_height: number;
  dimensions_valid: boolean;
  file_size_bytes: number;
  file_size_valid: boolean;
  color_profile_name: string;
  color_profile_srgb: boolean;
  failure_reasons: string[];
}

export interface JewelleryPrepDiagnostics {
  source_width: number;
  source_height: number;
  mask_coverage_pct: number;
  bg_fg_contrast_delta_e: number;
  dark_on_dark: boolean;
  poor_segmentation: boolean;
  translucent_fraction: number;
  holes_preserved_count: number;
  holes_filled_count: number;
  stray_components_removed: number;
  upscaled: boolean;
  warnings: string[];
  review_reasons: string[];
}

export interface JewelleryPrepResponse {
  filename: string;
  sku: string;
  image_type: string;
  status: 'PASS' | 'PASS_WITH_REVIEW' | 'FAIL';
  needs_manual_review: boolean;
  image_data_url: string;
  validation: JewelleryPrepValidation;
  diagnostics: JewelleryPrepDiagnostics;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read image file as data URL.'));
      }
    };
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.readAsDataURL(file);
  });
}

export function dataUrlToFile(dataUrl: string, filename: string): File {
  const [header, base64] = dataUrl.split(',');
  const mimeMatch = header.match(/data:([^;]+);/);
  const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new File([bytes], filename, { type: mime });
}

const PREP_API_BASE = (import.meta.env.VITE_JEWELLERY_PREP_URL || '').replace(/\/+$/, '');

export async function runLocalJewelleryPrep(
  file: File,
  options: JewelleryPrepOptions = {}
): Promise<JewelleryPrepResponse> {
  const imageBase64 = await readFileAsDataUrl(file);

  let res: Response;
  try {
    res = await fetch(`${PREP_API_BASE}/api/jewellery-prep`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        filename: file.name,
        image_base64: imageBase64,
        sku: options.sku || undefined,
        image_type: options.imageType || 'MAIN',
        size: options.size ?? 2000,
        model: options.model || 'isnet-general-use',
        soft_shadow: Boolean(options.softShadow),
        enhance: Boolean(options.enhance),
        quality: options.quality ?? 92,
        fill_ratio: options.fillRatio ?? 0.86,
        edge_fade_px: options.edgeFadePx ?? 0,
      }),
    });
  } catch {
    throw new Error(
      'Local Amazon Prep server is not reachable. Start it in another terminal with: cd amazon_jewellery_images && python3 server.py'
    );
  }

  if (!res.ok) {
    let detail = `Server returned HTTP ${res.status}.`;
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      detail =
        'Local Amazon Prep server is not running. Start it with: cd amazon_jewellery_images && python3 server.py';
    } else {
      try {
        const errJson = await res.json();
        if (errJson.detail) detail = String(errJson.detail);
      } catch {
        // Keep HTTP status message
      }
    }
    throw new Error(detail);
  }

  return (await res.json()) as JewelleryPrepResponse;
}
