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
const MAX_UPLOAD_SIDE_PX = 2500;

/**
 * Fire-and-forget health check to wake a scaled-to-zero Cloud Run container
 * while the user is selecting an image.
 */
export async function warmupJewelleryPrep(): Promise<void> {
  try {
    await fetch(`${PREP_API_BASE}/api/jewellery-prep/health`, { method: 'GET' });
  } catch {
    // Ignore warm-up errors; actual prep call surfaces actionable errors.
  }
}

async function prepareUploadDataUrl(file: File): Promise<string> {
  // Skip canvas downscaling for HEIC/HEIF (browser Image decoding varies) and small files
  if (/\.(heic|heif)$/i.test(file.name)) {
    return readFileAsDataUrl(file);
  }

  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image decode failed'));
        el.src = objectUrl;
      });

      const longestSide = Math.max(img.naturalWidth, img.naturalHeight);
      if (longestSide <= MAX_UPLOAD_SIDE_PX) {
        return readFileAsDataUrl(file);
      }

      const scale = MAX_UPLOAD_SIDE_PX / longestSide;
      const targetW = Math.round(img.naturalWidth * scale);
      const targetH = Math.round(img.naturalHeight * scale);
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return readFileAsDataUrl(file);
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, targetW, targetH);
      return canvas.toDataURL('image/jpeg', 0.94);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return readFileAsDataUrl(file);
  }
}

export async function runLocalJewelleryPrep(
  file: File,
  options: JewelleryPrepOptions = {}
): Promise<JewelleryPrepResponse> {
  const imageBase64 = await prepareUploadDataUrl(file);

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
      PREP_API_BASE
        ? `Jewellery Prep service (${PREP_API_BASE}) is unreachable or timed out. Please try again in a few seconds.`
        : 'Local Amazon Prep server is not reachable. Start it in another terminal with: cd amazon_jewellery_images && python3 server.py'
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
