import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  UploadCloud,
  Download,
  RotateCcw,
  CheckCircle2,
  Sliders,
  Sparkles,
  ShoppingBag,
  Info,
  AlertTriangle,
  Layers,
  Image as ImageIcon,
  Key,
  Eye,
  EyeOff,
  Flame,
} from 'lucide-react';
import {
  calculateFittedDimensions,
  getSanitizedBaseFilename,
  EXPORT_PRESETS,
  STUDIO_BACKGROUNDS,
} from '@/utils/photoStudio';
import {
  runLocalJewelleryPrep,
  warmupJewelleryPrep,
  type JewelleryPrepResponse,
} from '@/utils/jewelleryPrepApi';

const LOCAL_STORAGE_KEY_NAME = 'photoroom_api_key';

type StudioEngine = 'local' | 'photoroom';

export const PhotoStudio: React.FC = () => {
  // Engine selection: default to Local Amazon Prep (free, offline, Python rembg)
  const [engine, setEngine] = useState<StudioEngine>('local');
  const [localSku, setLocalSku] = useState<string>('');
  const [localModel, setLocalModel] = useState<string>('isnet-general-use');
  const [localSize, setLocalSize] = useState<number>(2000);
  const [localSoftShadow, setLocalSoftShadow] = useState<boolean>(false);
  const [localEnhance, setLocalEnhance] = useState<boolean>(false);
  const [localEdgeFadePx, setLocalEdgeFadePx] = useState<number>(0);
  const [localResult, setLocalResult] = useState<JewelleryPrepResponse | null>(null);

  // PhotoRoom API configuration state
  const [apiKey, setApiKey] = useState<string>(() => {
    return localStorage.getItem(LOCAL_STORAGE_KEY_NAME) || '';
  });
  const [showApiKey, setShowApiKey] = useState(false);
  const [isSandbox, setIsSandbox] = useState(true); // Default to Sandbox to protect the 10 credits!

  // Image and File states
  const [rawFile, setRawFile] = useState<File | null>(null);
  const [originalImageUrl, setOriginalImageUrl] = useState<string | null>(null);
  const [cutoutImgElement, setCutoutImgElement] = useState<HTMLImageElement | null>(null);
  const [cutoutBlob, setCutoutBlob] = useState<Blob | null>(null);

  // Processing state
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingStage, setProcessingStage] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [exportSuccessNotice, setExportSuccessNotice] = useState<string | null>(null);

  // Compositor Controls
  const [fillRatioPercent, setFillRatioPercent] = useState<number>(85); // 85% Amazon standard
  const [selectedBgId, setSelectedBgId] = useState<string>('white');
  const [previewAspect, setPreviewAspect] = useState<'square' | 'portrait'>('square');
  const [isExporting, setIsExporting] = useState<string | null>(null);

  // Drag and drop state
  const [isDragging, setIsDragging] = useState(false);

  // Preview canvas
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Save API key to local storage when changed
  const handleApiKeyChange = (val: string) => {
    setApiKey(val);
    if (val.trim()) {
      localStorage.setItem(LOCAL_STORAGE_KEY_NAME, val.trim());
    } else {
      localStorage.removeItem(LOCAL_STORAGE_KEY_NAME);
    }
  };

  // Warm up Cloud Run container silently when Photo Studio opens in local/cloud prep mode
  useEffect(() => {
    if (engine === 'local') {
      void warmupJewelleryPrep();
    }
  }, [engine]);

  // Clean up Object URLs on unmount
  useEffect(() => {
    return () => {
      if (originalImageUrl) {
        URL.revokeObjectURL(originalImageUrl);
      }
    };
  }, [originalImageUrl]);

  const runLocalPrep = useCallback(
    async (file: File) => {
      setIsProcessing(true);
      setProcessingStage(
        `Removing background (${localModel}) & validating Amazon Marketplace compliance...`
      );
      setErrorMessage(null);
      setExportSuccessNotice(null);

      try {
        const result = await runLocalJewelleryPrep(file, {
          sku: localSku.trim() || undefined,
          size: localSize,
          model: localModel,
          softShadow: localSoftShadow,
          enhance: localEnhance,
          edgeFadePx: localEdgeFadePx,
        });
        setLocalResult(result);
        setExportSuccessNotice(
          `Generated ${result.filename} (${result.validation.output_width}×${result.validation.output_height}, ${(result.validation.file_size_bytes / 1024).toFixed(0)} KB, fill ${result.validation.fill_percentage.toFixed(1)}%).`
        );
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Local Amazon Prep failed.';
        setErrorMessage(msg);
      } finally {
        setIsProcessing(false);
      }
    },
    [localSku, localSize, localModel, localSoftShadow, localEnhance, localEdgeFadePx]
  );

  /**
   * Handles raw photo selection
   */
  const handleSelectFile = useCallback((file: File) => {
    const isHeic = /\.(heic|heif)$/i.test(file.name);
    if (!file.type.startsWith('image/') && !isHeic) {
      setErrorMessage('Please select a valid image file (JPG, PNG, WebP, or HEIC).');
      return;
    }

    setRawFile(file);
    setErrorMessage(null);
    setExportSuccessNotice(null);
    setCutoutImgElement(null);
    setCutoutBlob(null);
    setLocalResult(null);

    if (originalImageUrl) {
      URL.revokeObjectURL(originalImageUrl);
    }

    const objUrl = URL.createObjectURL(file);
    setOriginalImageUrl(objUrl);

    if (engine === 'local') {
      void runLocalPrep(file);
    }
  }, [originalImageUrl, engine, runLocalPrep]);

  const handleDrop = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleSelectFile(e.dataTransfer.files[0]);
    }
  }, [handleSelectFile]);

  const handleDragOver = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
  }, []);

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      handleSelectFile(e.target.files[0]);
    }
  };

  /**
   * Calls the PhotoRoom backend proxy (/api/photoroom)
   */
  const handleRunPhotoRoom = async () => {
    if (!rawFile) return;

    if (!apiKey.trim()) {
      setErrorMessage('Please enter your PhotoRoom API key above before running.');
      return;
    }

    setIsProcessing(true);
    setProcessingStage(
      isSandbox
        ? 'Sending to PhotoRoom API (Sandbox Mode — Free test)...'
        : 'Sending to PhotoRoom API (Production Mode — Consuming 1 credit)...'
    );
    setErrorMessage(null);
    setExportSuccessNotice(null);

    try {
      const formData = new FormData();
      formData.append('image_file', rawFile);
      formData.append('sandbox', isSandbox ? 'true' : 'false');
      formData.append('apiKey', apiKey.trim());

      const res = await fetch('/api/photoroom', {
        method: 'POST',
        headers: {
          'x-api-key': apiKey.trim(),
        },
        body: formData,
      });

      if (!res.ok) {
        let errMessage = 'Failed to process image with PhotoRoom.';
        try {
          const errJson = await res.json();
          if (errJson.error) {
            errMessage = errJson.error;
          }
        } catch {
          const errText = await res.text();
          if (errText) errMessage = errText;
        }
        throw new Error(errMessage);
      }

      const blob = await res.blob();
      setCutoutBlob(blob);

      const cutoutUrl = URL.createObjectURL(blob);
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        setCutoutImgElement(img);
        setIsProcessing(false);
      };
      img.onerror = () => {
        setIsProcessing(false);
        setErrorMessage('Failed to decode the image returned from PhotoRoom.');
      };
      img.src = cutoutUrl;
    } catch (err) {
      setIsProcessing(false);
      const msg = err instanceof Error ? err.message : 'PhotoRoom processing failed.';
      setErrorMessage(msg);
    }
  };

  /**
   * Redraw the live preview canvas
   */
  const renderPreview = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !cutoutImgElement) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const isSquare = previewAspect === 'square';
    const targetWidth = isSquare ? 1000 : 800;
    const targetHeight = isSquare ? 1000 : 1000;

    canvas.width = targetWidth;
    canvas.height = targetHeight;

    // 1. Draw Background
    const bgConfig = STUDIO_BACKGROUNDS.find((b) => b.id === selectedBgId);
    if (bgConfig && bgConfig.hex !== 'transparent') {
      ctx.fillStyle = bgConfig.hex;
      ctx.fillRect(0, 0, targetWidth, targetHeight);
    } else {
      ctx.clearRect(0, 0, targetWidth, targetHeight);
    }

    // 2. Compute placement to fit complete image on canvas without cropping
    const fillRatio = fillRatioPercent / 100;
    const placement = calculateFittedDimensions(
      cutoutImgElement.naturalWidth,
      cutoutImgElement.naturalHeight,
      targetWidth,
      targetHeight,
      fillRatio
    );

    // 3. Draw image with high quality smoothing
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      cutoutImgElement,
      0,
      0,
      cutoutImgElement.naturalWidth,
      cutoutImgElement.naturalHeight,
      placement.renderX,
      placement.renderY,
      placement.renderWidth,
      placement.renderHeight
    );
  }, [cutoutImgElement, fillRatioPercent, selectedBgId, previewAspect]);

  useEffect(() => {
    renderPreview();
  }, [renderPreview]);

  /**
   * Export high-resolution files (2000x2000 JPEG or 1080x1350 WebP)
   */
  const exportPresetImage = async (presetType: 'marketplace' | 'storefront') => {
    if (!cutoutImgElement) return;

    const preset = EXPORT_PRESETS[presetType];
    setIsExporting(preset.id);
    setExportSuccessNotice(null);

    try {
      const exportCanvas = document.createElement('canvas');
      exportCanvas.width = preset.width;
      exportCanvas.height = preset.height;
      const ctx = exportCanvas.getContext('2d');
      if (!ctx) throw new Error('Could not initialize canvas context.');

      // Background selection
      const bgHex =
        presetType === 'marketplace'
          ? '#FFFFFF'
          : STUDIO_BACKGROUNDS.find((b) => b.id === selectedBgId)?.hex || '#FAF5EC';

      if (bgHex !== 'transparent') {
        ctx.fillStyle = bgHex;
        ctx.fillRect(0, 0, preset.width, preset.height);
      } else {
        ctx.clearRect(0, 0, preset.width, preset.height);
      }

      // Compute placement
      const fillRatio = fillRatioPercent / 100;
      const placement = calculateFittedDimensions(
        cutoutImgElement.naturalWidth,
        cutoutImgElement.naturalHeight,
        preset.width,
        preset.height,
        fillRatio
      );

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(
        cutoutImgElement,
        0,
        0,
        cutoutImgElement.naturalWidth,
        cutoutImgElement.naturalHeight,
        placement.renderX,
        placement.renderY,
        placement.renderWidth,
        placement.renderHeight
      );

      exportCanvas.toBlob(
        (blob) => {
          if (!blob) {
            setIsExporting(null);
            setErrorMessage('Export failed: Canvas toBlob returned null.');
            return;
          }

          const baseName = getSanitizedBaseFilename(rawFile?.name || 'jewellery-piece');
          const filename = `${baseName}-${preset.suffix}.${preset.extension}`;

          const downloadUrl = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = downloadUrl;
          a.download = filename;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(downloadUrl);

          setIsExporting(null);
          setExportSuccessNotice(`Successfully exported ${filename} (${preset.width}×${preset.height}px)!`);
        },
        preset.format,
        preset.defaultQuality
      );
    } catch (err) {
      setIsExporting(null);
      const msg = err instanceof Error ? err.message : 'Export failed.';
      setErrorMessage(msg);
    }
  };

  /**
   * 1-Click Download of raw transparent cutout PNG
   */
  const downloadTransparentCutout = () => {
    if (!cutoutBlob) return;
    const baseName = getSanitizedBaseFilename(rawFile?.name || 'jewellery-piece');
    const filename = `${baseName}-photoroom-cutout.png`;
    const url = URL.createObjectURL(cutoutBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setExportSuccessNotice(`Downloaded ${filename} (Transparent PNG)!`);
  };

  const handleDownloadLocalResult = () => {
    if (!localResult) return;
    const link = document.createElement('a');
    link.href = localResult.image_data_url;
    link.download = localResult.filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setExportSuccessNotice(`Downloaded ${localResult.filename} for Amazon!`);
  };

  const handleDownloadLocalMadhisStorefront = async () => {
    if (!localResult) return;
    const preset = EXPORT_PRESETS.storefront;
    setIsExporting(preset.id);
    setExportSuccessNotice(null);

    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to load processed image for storefront export.'));
        el.src = localResult.image_data_url;
      });

      const exportCanvas = document.createElement('canvas');
      exportCanvas.width = preset.width;
      exportCanvas.height = preset.height;
      const ctx = exportCanvas.getContext('2d');
      if (!ctx) throw new Error('Could not initialize canvas context.');

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, preset.width, preset.height);

      const scale = Math.min(preset.width / img.naturalWidth, preset.height / img.naturalHeight);
      const drawW = Math.round(img.naturalWidth * scale);
      const drawH = Math.round(img.naturalHeight * scale);
      const drawX = Math.round((preset.width - drawW) / 2);
      const drawY = Math.round((preset.height - drawH) / 2);

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, drawX, drawY, drawW, drawH);

      const blob = await new Promise<Blob | null>((resolve) =>
        exportCanvas.toBlob(resolve, preset.format, preset.defaultQuality)
      );
      if (!blob) throw new Error('Storefront WebP export failed.');

      const filename = `${localResult.sku}-${preset.suffix}.${preset.extension}`;
      const downloadUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = downloadUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(downloadUrl);

      setExportSuccessNotice(
        `Downloaded ${filename} for Madhis Handcrafts (${preset.width}×${preset.height}px WebP)!`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Storefront export failed.');
    } finally {
      setIsExporting(null);
    }
  };

  const handleReset = () => {
    if (originalImageUrl) {
      URL.revokeObjectURL(originalImageUrl);
    }
    setRawFile(null);
    setOriginalImageUrl(null);
    setCutoutImgElement(null);
    setCutoutBlob(null);
    setLocalResult(null);
    setErrorMessage(null);
    setExportSuccessNotice(null);
    setFillRatioPercent(85);
    setSelectedBgId('white');
  };

  return (
    <div className="space-y-6">
      {/* Top Banner */}
      <div className="bg-white px-5 py-4 rounded-2xl shadow-xs border border-gray-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg sm:text-xl font-serif font-bold text-gray-900">
              Marketplace Photo Studio
            </h2>
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-100 text-amber-900 border border-amber-200">
              Beta
            </span>
          </div>
          <p className="text-xs text-gray-600 mt-0.5">
            Isolate necklaces &amp; bracelets onto pure white for Amazon, Flipkart, Meesho, and Madhis Handcrafts.
          </p>
        </div>

        {rawFile && (
          <button
            type="button"
            onClick={handleReset}
            className="self-start sm:self-auto min-h-[38px] px-3.5 py-1.5 rounded-xl border border-gray-300 text-gray-700 hover:bg-gray-50 text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-2xs shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Process Another Photo</span>
          </button>
        )}
      </div>

      {/* ENGINE SWITCHER & CONFIGURATION */}
      <div className="bg-white p-4 sm:p-5 rounded-2xl shadow-xs border border-gray-200 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-3">
          <div className="flex items-center gap-2 bg-stone-100 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setEngine('local')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                engine === 'local'
                  ? 'bg-white text-stone-900 shadow-2xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              Local Amazon Prep (Free • Offline)
            </button>
            <button
              type="button"
              onClick={() => setEngine('photoroom')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                engine === 'photoroom'
                  ? 'bg-white text-stone-900 shadow-2xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              PhotoRoom Cloud API
            </button>
          </div>

          <span className="text-[11px] text-stone-500">
            {engine === 'local'
              ? 'Runs locally via Python rembg — unlimited photos, 0 API credits'
              : 'Uses PhotoRoom Cloud API key'}
          </span>
        </div>

        {engine === 'local' ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                SKU (optional)
              </label>
              <input
                type="text"
                value={localSku}
                onChange={(e) => setLocalSku(e.target.value)}
                placeholder="e.g. NL-104 (auto from filename)"
                className="w-full min-h-[38px] px-3 py-1.5 rounded-xl border border-gray-300 text-xs outline-none focus:border-purple-600"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                Segmentation Model
              </label>
              <select
                value={localModel}
                onChange={(e) => setLocalModel(e.target.value)}
                className="w-full min-h-[38px] px-3 py-1.5 rounded-xl border border-gray-300 text-xs bg-white outline-none focus:border-purple-600"
              >
                <option value="isnet-general-use">isnet-general-use (Recommended)</option>
                <option value="birefnet-general-lite">birefnet-general-lite (High Detail • Fast)</option>
                <option value="u2net">u2net</option>
                <option value="birefnet-general">birefnet-general (Slow on Cloud)</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                Canvas Size
              </label>
              <select
                value={localSize}
                onChange={(e) => setLocalSize(Number(e.target.value))}
                className="w-full min-h-[38px] px-3 py-1.5 rounded-xl border border-gray-300 text-xs bg-white outline-none focus:border-purple-600"
              >
                <option value={2000}>2000 × 2000 px (Amazon Zoom)</option>
                <option value={2500}>2500 × 2500 px (HD Zoom)</option>
                <option value={1500}>1500 × 1500 px</option>
                <option value={1000}>1000 × 1000 px (Minimum)</option>
              </select>
            </div>

            <label className="inline-flex items-center gap-2 min-h-[38px] px-3 py-1.5 rounded-xl border border-stone-200 bg-stone-50 cursor-pointer text-xs font-medium text-stone-800">
              <input
                type="checkbox"
                checked={localSoftShadow}
                onChange={(e) => setLocalSoftShadow(e.target.checked)}
                className="w-4 h-4 accent-purple-600 rounded"
              />
              <span>Soft Contact Shadow</span>
            </label>

            <label className="inline-flex items-center gap-2 min-h-[38px] px-3 py-1.5 rounded-xl border border-stone-200 bg-stone-50 cursor-pointer text-xs font-medium text-stone-800">
              <input
                type="checkbox"
                checked={localEnhance}
                onChange={(e) => setLocalEnhance(e.target.checked)}
                className="w-4 h-4 accent-purple-600 rounded"
              />
              <span>Colour-Safe Enhance</span>
            </label>

            {/* Natural Edge Fade / Surface Blend Slider */}
            <div className="sm:col-span-2 lg:col-span-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-gray-100">
              <div className="flex-1 space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <label
                    htmlFor="local-edge-fade-slider"
                    className="font-semibold text-stone-700"
                  >
                    Natural Edge Fade / Surface Blend
                  </label>
                  <span className="font-mono text-[11px] font-bold text-purple-700 bg-purple-50 px-2 py-0.5 rounded-md">
                    {localEdgeFadePx === 0 ? '0 px (Pure Cutout)' : `${localEdgeFadePx} px`}
                  </span>
                </div>
                <input
                  id="local-edge-fade-slider"
                  type="range"
                  min={0}
                  max={50}
                  step={5}
                  value={localEdgeFadePx}
                  onChange={(e) => setLocalEdgeFadePx(Number(e.target.value))}
                  className="w-full accent-purple-600 cursor-pointer"
                />
                <p className="text-[11px] text-stone-500">
                  Retains a softened, neutralised surface transition around beads &amp; clasps and fades smoothly to pure #FFFFFF.
                </p>
              </div>

              {rawFile && (
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => void runLocalPrep(rawFile)}
                  className="min-h-[38px] px-4 py-2 rounded-xl bg-stone-900 hover:bg-stone-800 disabled:opacity-50 text-white text-xs font-semibold shrink-0 transition-colors"
                >
                  Re-process Photo
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Key className="w-4 h-4 text-purple-600" />
                <h3 className="font-semibold text-sm text-gray-900">
                  PhotoRoom API Configuration
                </h3>
              </div>

              {/* Sandbox Toggle */}
              <label className="inline-flex items-center gap-2.5 cursor-pointer select-none bg-stone-50 px-3 py-1.5 rounded-xl border border-stone-200">
                <input
                  type="checkbox"
                  checked={isSandbox}
                  onChange={(e) => setIsSandbox(e.target.checked)}
                  className="w-4 h-4 accent-purple-600 rounded cursor-pointer"
                />
                <span className="text-xs font-semibold text-stone-800 flex items-center gap-1.5">
                  <span>Sandbox Mode (Free Testing • Watermarked)</span>
                  {isSandbox ? (
                    <span className="text-[10px] font-bold uppercase bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full">
                      0 Credits Consumed
                    </span>
                  ) : (
                    <span className="text-[10px] font-bold uppercase bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full flex items-center gap-1">
                      <Flame className="w-3 h-3 text-amber-600" />
                      Consumes 1 Credit
                    </span>
                  )}
                </span>
              </label>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              <div className="relative flex-1">
                <input
                  type={showApiKey ? 'text' : 'password'}
                  value={apiKey}
                  onChange={(e) => handleApiKeyChange(e.target.value)}
                  placeholder="Paste your PhotoRoom API key (e.g. 5a1b...)"
                  className="w-full min-h-[42px] pl-3.5 pr-10 py-2 rounded-xl border border-gray-300 focus:border-purple-600 focus:ring-2 focus:ring-purple-600/20 text-xs font-mono outline-none transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowApiKey(!showApiKey)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                  aria-label={showApiKey ? 'Hide API key' : 'Show API key'}
                >
                  {showApiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              <a
                href="https://app.photoroom.com/api-dashboard"
                target="_blank"
                rel="noopener noreferrer"
                className="px-3.5 py-2.5 rounded-xl border border-gray-200 text-gray-700 hover:bg-gray-50 text-xs font-semibold text-center transition-colors shrink-0"
              >
                Get Key from PhotoRoom Dashboard ↗
              </a>
            </div>
          </div>
        )}
      </div>

      {/* Error Notice */}
      {errorMessage && (
        <div
          role="alert"
          className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-900 text-sm flex items-start gap-3"
        >
          <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="font-semibold text-xs uppercase tracking-wide">Processing Alert</p>
            <p className="text-xs text-red-700 mt-0.5">{errorMessage}</p>
          </div>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="text-xs font-bold text-red-600 hover:text-red-800"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Success Notice */}
      {exportSuccessNotice && (
        <div
          role="status"
          className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm flex items-start gap-3 animate-in fade-in"
        >
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="font-semibold text-xs uppercase tracking-wide">Export Complete</p>
            <p className="text-xs text-emerald-700 mt-0.5">{exportSuccessNotice}</p>
          </div>
          <button
            type="button"
            onClick={() => setExportSuccessNotice(null)}
            className="text-xs font-bold text-emerald-600 hover:text-emerald-800"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* STEP 1: Upload Zone (Visible if no file selected) */}
      {!rawFile && (
        <div
          onDrop={handleDrop}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          className={`border-2 border-dashed rounded-2xl p-8 sm:p-14 text-center transition-all bg-white shadow-xs ${
            isDragging
              ? 'border-purple-600 bg-purple-50/40 ring-4 ring-purple-100'
              : 'border-stone-300 hover:border-stone-400'
          }`}
        >
          <div className="max-w-md mx-auto space-y-4">
            <div className="w-16 h-16 rounded-2xl bg-stone-100 text-stone-600 flex items-center justify-center mx-auto shadow-2xs">
              <UploadCloud className="w-8 h-8 stroke-[1.75]" />
            </div>

            <div>
              <h3 className="font-serif font-bold text-lg text-stone-900">
                Upload Raw Jewellery Photo
              </h3>
              <p className="text-xs text-stone-500 mt-1">
                Drag and drop your necklace or bracelet photo, or click below. Supports JPG, PNG, WebP up to 30MB.
              </p>
            </div>

            <div>
              <label
                htmlFor="studio-file-upload"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#42232D] text-white hover:bg-[#5A303E] text-xs font-semibold cursor-pointer shadow-sm transition-all hover:scale-[1.02] active:scale-[0.98]"
              >
                <ImageIcon className="w-4 h-4" />
                <span>Select Jewellery Photo</span>
              </label>
              <input
                id="studio-file-upload"
                type="file"
                accept="image/jpeg,image/png,image/webp,.heic,.heif"
                onChange={handleFileInputChange}
                className="sr-only"
              />
            </div>

            {/* Quick Specs Callout */}
            <div className="pt-4 grid grid-cols-1 sm:grid-cols-3 gap-2 text-left">
              {engine === 'local' ? (
                <>
                  <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200">
                    <p className="text-[10px] font-bold uppercase text-stone-500">Free &amp; Offline</p>
                    <p className="text-xs text-stone-700 mt-0.5">Runs locally with unlimited photos &amp; ₹0 API cost.</p>
                  </div>
                  <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200">
                    <p className="text-[10px] font-bold uppercase text-stone-500">Jewellery-Aware</p>
                    <p className="text-xs text-stone-700 mt-0.5">Preserves inner loops, clasps &amp; translucent beads.</p>
                  </div>
                  <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200">
                    <p className="text-[10px] font-bold uppercase text-stone-500">Amazon Validated</p>
                    <p className="text-xs text-stone-700 mt-0.5">Pure #FFFFFF borders, sRGB, ≥85% fill check.</p>
                  </div>
                </>
              ) : (
                <>
                  <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200">
                    <p className="text-[10px] font-bold uppercase text-stone-500">PhotoRoom Cloud AI</p>
                    <p className="text-xs text-stone-700 mt-0.5">High-fidelity edge detection for jewellery.</p>
                  </div>
                  <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200">
                    <p className="text-[10px] font-bold uppercase text-stone-500">Free Sandbox Mode</p>
                    <p className="text-xs text-stone-700 mt-0.5">Test 1000s of images free with watermark.</p>
                  </div>
                  <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200">
                    <p className="text-[10px] font-bold uppercase text-stone-500">Marketplace Ready</p>
                    <p className="text-xs text-stone-700 mt-0.5">2000×2000 Amazon JPEG + 1080×1350 Madhis WebP.</p>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* STEP 2A: Local Amazon Prep Output & Validation Report */}
      {engine === 'local' && rawFile && !isProcessing && (
        <div className="bg-white p-5 sm:p-6 rounded-2xl shadow-xs border border-gray-200 space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
            {/* Original Photo */}
            <div className="space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider text-stone-500">
                Original Upload ({rawFile.name})
              </p>
              <div className="aspect-square rounded-xl overflow-hidden border border-stone-200 bg-stone-50 flex items-center justify-center">
                {originalImageUrl && (
                  <img
                    src={originalImageUrl}
                    alt="Original jewellery upload"
                    className="w-full h-full object-contain"
                  />
                )}
              </div>
            </div>

            {/* Amazon Output */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold uppercase tracking-wider text-stone-500">
                  Amazon Output {localResult ? `(${localResult.filename})` : ''}
                </p>
                {localResult && (
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase ${
                      localResult.status === 'PASS'
                        ? 'bg-emerald-100 text-emerald-800'
                        : localResult.status === 'PASS_WITH_REVIEW'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-red-100 text-red-800'
                    }`}
                  >
                    {localResult.status}
                  </span>
                )}
              </div>

              <div className="aspect-square rounded-xl overflow-hidden border border-stone-200 bg-white flex items-center justify-center">
                {localResult ? (
                  <img
                    src={localResult.image_data_url}
                    alt="Amazon compliant jewellery output"
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <p className="text-xs text-stone-400 px-4 text-center">
                    Click &ldquo;Process Photo&rdquo; below to generate the pure-white Amazon output.
                  </p>
                )}
              </div>
            </div>
          </div>

          {localResult && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 p-3.5 rounded-xl bg-stone-50 border border-stone-200 text-xs">
              <div>
                <p className="text-[10px] uppercase text-stone-500 font-bold">Dimensions</p>
                <p className="font-semibold text-stone-900">
                  {localResult.validation.output_width} × {localResult.validation.output_height}
                </p>
              </div>
              <div>
                <p className="text-[10px] uppercase text-stone-500 font-bold">File Size</p>
                <p className="font-semibold text-stone-900">
                  {(localResult.validation.file_size_bytes / 1024).toFixed(0)} KB
                </p>
              </div>
              <div>
                <p className="text-[10px] uppercase text-stone-500 font-bold">Product Fill</p>
                <p className="font-semibold text-stone-900">
                  {localResult.validation.fill_percentage.toFixed(1)}%
                </p>
              </div>
              <div>
                <p className="text-[10px] uppercase text-stone-500 font-bold">White Border</p>
                <p className="font-semibold text-stone-900">
                  {localResult.validation.corners_edges_white ? 'Pure (255,255,255)' : 'Failed'}
                </p>
              </div>
              <div>
                <p className="text-[10px] uppercase text-stone-500 font-bold">Colour Profile</p>
                <p className="font-semibold text-stone-900">
                  {localResult.validation.color_profile_srgb ? 'sRGB OK' : 'Non-sRGB'}
                </p>
              </div>
            </div>
          )}

          {localResult && localResult.diagnostics.review_reasons.length > 0 && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
              <strong>Manual Review Flag:</strong>{' '}
              {localResult.diagnostics.review_reasons.join(', ')}
            </div>
          )}

          {localResult && localResult.diagnostics.warnings.length > 0 && (
            <div className="px-3.5 py-2 rounded-xl bg-stone-50 border border-stone-200 text-xs text-stone-700">
              {localResult.diagnostics.warnings
                .map((w) => {
                  const translucentMatch = w.match(/^TRANSLUCENT_BEADS_DETECTED\((\d+%)\)$/);
                  if (translucentMatch) {
                    return `Translucent beads detected (${translucentMatch[1]}) — natural glass transparency preserved`;
                  }
                  if (w === 'UPSCALED_FROM_LOW_RES') {
                    return 'Source photo was smaller than target canvas and was upscaled';
                  }
                  if (w === 'NEAR_WHITE_PRODUCT_EDGE') {
                    return 'Light-coloured outer beads sit close to pure white';
                  }
                  return w;
                })
                .join(' • ')}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
            {!localResult && (
              <button
                type="button"
                onClick={() => void runLocalPrep(rawFile)}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-xs font-semibold flex items-center gap-2 transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Process Photo Now</span>
              </button>
            )}

            {localResult && (
              <>
                <button
                  type="button"
                  onClick={handleDownloadLocalResult}
                  className="min-h-[42px] px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold flex items-center gap-2 shadow-sm transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>Download for Amazon ({localResult.filename})</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownloadLocalMadhisStorefront()}
                  disabled={isExporting === EXPORT_PRESETS.storefront.id}
                  className="min-h-[42px] px-5 py-2.5 rounded-xl bg-stone-900 hover:bg-stone-800 disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-2 shadow-sm transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>
                    {isExporting === EXPORT_PRESETS.storefront.id
                      ? 'Exporting WebP...'
                      : 'Download for Madhis Handcrafts (4:5 WebP)'}
                  </span>
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* STEP 2B: Raw Photo Preview & Trigger PhotoRoom Button (PhotoRoom engine only) */}
      {engine === 'photoroom' && rawFile && !cutoutImgElement && !isProcessing && (
        <div className="bg-white p-6 rounded-2xl shadow-xs border border-gray-200 space-y-6">
          <div className="flex flex-col sm:flex-row items-center gap-6">
            <div className="w-48 h-48 rounded-xl overflow-hidden border border-stone-200 bg-stone-50 shrink-0 flex items-center justify-center shadow-xs">
              {originalImageUrl && (
                <img
                  src={originalImageUrl}
                  alt="Raw uploaded jewellery"
                  className="w-full h-full object-contain"
                />
              )}
            </div>

            <div className="space-y-3 flex-1 text-center sm:text-left">
              <div>
                <h3 className="font-serif font-bold text-lg text-gray-900">{rawFile.name}</h3>
                <p className="text-xs text-stone-500 mt-0.5">
                  {(rawFile.size / 1024).toFixed(1)} KB • Ready for PhotoRoom background removal
                </p>
              </div>

              <div className="p-3 bg-stone-50 border border-stone-200 rounded-xl text-xs text-stone-700 space-y-1">
                <p className="font-semibold text-stone-800">
                  Mode:{' '}
                  {isSandbox ? (
                    <span className="text-emerald-700 font-bold">
                      Sandbox (FREE test • Will contain PhotoRoom watermark • 0 credits consumed)
                    </span>
                  ) : (
                    <span className="text-amber-800 font-bold">
                      Production (Watermark-free • Consumes 1 of your 10 credits)
                    </span>
                  )}
                </p>
                <p className="text-[11px] text-stone-500">
                  You can change this anytime using the Sandbox checkbox in the configuration panel above.
                </p>
              </div>

              <button
                type="button"
                onClick={handleRunPhotoRoom}
                className="w-full sm:w-auto min-h-[44px] px-6 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-semibold text-xs flex items-center justify-center gap-2 shadow-sm transition-all hover:scale-[1.01] active:scale-[0.99]"
              >
                <Sparkles className="w-4 h-4" />
                <span>Process with PhotoRoom API Now</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STEP 3: Processing Spinner */}
      {isProcessing && (
        <div className="bg-white p-12 rounded-2xl shadow-xs border border-gray-200 text-center space-y-4">
          <div className="w-12 h-12 mx-auto rounded-full border-4 border-purple-200 border-t-purple-600 animate-spin" />
          <h3 className="font-serif font-bold text-lg text-gray-900">
            {engine === 'local'
              ? 'Local Python AI is isolating your jewellery...'
              : 'PhotoRoom Cloud AI is isolating your jewellery...'}
          </h3>
          <p className="text-xs text-gray-600 max-w-md mx-auto">{processingStage}</p>
        </div>
      )}

      {/* STEP 4: Live Canvas Compositor & 1-Click Exports */}
      {!isProcessing && cutoutImgElement && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Canvas Preview (7 cols) */}
          <div className="lg:col-span-7 space-y-4">
            <div className="bg-white p-4 sm:p-5 rounded-2xl shadow-xs border border-gray-200 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-stone-600 flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-stone-500" />
                  Live Output Preview
                </span>

                {/* Aspect ratio preview switch */}
                <div className="flex items-center gap-1 bg-stone-100 p-1 rounded-lg text-xs">
                  <button
                    type="button"
                    onClick={() => setPreviewAspect('square')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all ${
                      previewAspect === 'square'
                        ? 'bg-white text-stone-900 shadow-2xs'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    1:1 Square (Marketplaces)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewAspect('portrait')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all ${
                      previewAspect === 'portrait'
                        ? 'bg-white text-stone-900 shadow-2xs'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    4:5 Portrait (Storefront)
                  </button>
                </div>
              </div>

              {/* Canvas Container */}
              <div className="relative rounded-xl border border-stone-200 overflow-hidden bg-stone-50 flex items-center justify-center p-3 min-h-[360px] sm:min-h-[460px]">
                <div
                  className="w-full max-w-[420px] aspect-square rounded-lg shadow-sm border border-stone-200 overflow-hidden flex items-center justify-center"
                  style={{
                    backgroundColor: selectedBgId === 'transparent' ? '#F4F4F5' : '#FFFFFF',
                    backgroundImage:
                      selectedBgId === 'transparent'
                        ? 'linear-gradient(45deg, #E4E4E7 25%, transparent 25%), linear-gradient(-45deg, #E4E4E7 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #E4E4E7 75%), linear-gradient(-45deg, transparent 75%, #E4E4E7 75%)'
                        : undefined,
                    backgroundSize: '16px 16px',
                    backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0px',
                  }}
                >
                  <canvas
                    ref={canvasRef}
                    className="w-full h-full object-contain"
                    aria-label="Jewellery preview canvas"
                  />
                </div>

                {/* Fill Badge overlay */}
                <div className="absolute bottom-4 left-4 bg-black/75 backdrop-blur-xs text-white text-[11px] font-mono px-2.5 py-1 rounded-md shadow-sm">
                  Frame Fill: {fillRatioPercent}%
                </div>
              </div>

              {/* Photo details */}
              <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-stone-600 border-t border-gray-100">
                <div>
                  <p className="font-semibold text-stone-800">{rawFile?.name}</p>
                  <p className="text-[11px] text-stone-500">
                    Isolated Cutout: {cutoutImgElement.naturalWidth} × {cutoutImgElement.naturalHeight}px
                    {isSandbox ? ' • Sandbox (Watermarked)' : ' • Production (Watermark-free)'}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={downloadTransparentCutout}
                  className="text-xs font-semibold text-purple-700 hover:text-purple-900 underline flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Transparent PNG</span>
                </button>
              </div>
            </div>
          </div>

          {/* Right Column: Controls & 1-Click Export Actions (5 cols) */}
          <div className="lg:col-span-5 space-y-5">
            {/* Control Panel: Scale & Background */}
            <div className="bg-white p-5 rounded-2xl shadow-xs border border-gray-200 space-y-5">
              <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                <h3 className="font-serif font-bold text-base text-gray-900 flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-stone-600" />
                  Framing & Canvas Sizing
                </h3>
                <span className="text-xs text-stone-400">Live Fit</span>
              </div>

              {/* 1. Scale / Padding Slider */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label htmlFor="fill-slider" className="text-xs font-bold uppercase tracking-wider text-gray-700">
                    Subject Scale (Frame Fill)
                  </label>
                  <span className="text-xs font-mono font-bold text-purple-900 bg-purple-50 px-2 py-0.5 rounded-md border border-purple-200">
                    {fillRatioPercent}%
                  </span>
                </div>

                <input
                  id="fill-slider"
                  type="range"
                  min="70"
                  max="98"
                  step="1"
                  value={fillRatioPercent}
                  onChange={(e) => setFillRatioPercent(Number(e.target.value))}
                  className="w-full accent-purple-600 cursor-pointer"
                />

                <div className="flex items-center justify-between text-[11px] text-gray-500">
                  <span>70% (Spacious)</span>
                  <span className="font-semibold text-emerald-700 flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                    85% Marketplace Fit
                  </span>
                  <span>98% (Edge-to-Edge)</span>
                </div>

                <p className="text-[11px] text-stone-500 leading-relaxed bg-stone-50 p-2.5 rounded-lg border border-stone-200 mt-2">
                  <Info className="w-3.5 h-3.5 text-stone-600 inline mr-1 -mt-0.5" />
                  Scales and centers the jewellery on the canvas with zero cropping, complying with Amazon & Flipkart's 80–85% frame rule.
                </p>
              </div>

              {/* 2. Background Selector */}
              <div className="space-y-2 pt-2 border-t border-gray-100">
                <label className="block text-xs font-bold uppercase tracking-wider text-gray-700">
                  Canvas Background
                </label>

                <div className="grid grid-cols-2 gap-2">
                  {STUDIO_BACKGROUNDS.map((bg) => {
                    const isSelected = selectedBgId === bg.id;
                    return (
                      <button
                        key={bg.id}
                        type="button"
                        onClick={() => setSelectedBgId(bg.id)}
                        className={`p-2.5 rounded-xl border text-left transition-all relative flex flex-col justify-between min-h-[64px] ${
                          isSelected
                            ? 'border-purple-600 ring-2 ring-purple-500/20 bg-purple-50/20'
                            : 'border-stone-200 hover:border-stone-300 bg-white'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <span
                            className="w-4 h-4 rounded-full border border-stone-300 shrink-0 shadow-2xs"
                            style={{
                              backgroundColor: bg.hex === 'transparent' ? '#FFFFFF' : bg.hex,
                              backgroundImage:
                                bg.hex === 'transparent'
                                  ? 'linear-gradient(45deg, #ccc 25%, transparent 25%), linear-gradient(-45deg, #ccc 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #ccc 75%), linear-gradient(-45deg, transparent 75%, #ccc 75%)'
                                  : undefined,
                              backgroundSize: '6px 6px',
                            }}
                          />
                          <span className="text-xs font-semibold text-stone-900 truncate">
                            {bg.label}
                          </span>
                        </div>
                        <span className="text-[10px] text-stone-500 truncate mt-1">
                          {bg.badge}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* 1-Click Export Actions */}
            <div className="bg-white p-5 rounded-2xl shadow-xs border border-gray-200 space-y-3">
              <h3 className="font-serif font-bold text-base text-gray-900 flex items-center gap-2 border-b border-gray-100 pb-3">
                <Download className="w-4 h-4 text-emerald-600" />
                1-Click Marketplace Exports
              </h3>

              {/* Action 1: Amazon / Flipkart / Meesho */}
              <div className="space-y-1.5">
                <button
                  type="button"
                  disabled={isExporting !== null}
                  onClick={() => exportPresetImage('marketplace')}
                  className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-sans font-semibold text-xs flex items-center justify-between gap-3 shadow-sm transition-all hover:scale-[1.01] active:scale-[0.99] disabled:opacity-50"
                >
                  <div className="flex items-center gap-2.5 text-left">
                    <ShoppingBag className="w-5 h-5 shrink-0" />
                    <div>
                      <p className="font-bold">Download for Amazon / Flipkart / Meesho</p>
                      <p className="text-[11px] text-amber-100 font-normal">
                        1:1 Square (2000 × 2000 px) • Pure White #FFFFFF JPEG
                      </p>
                    </div>
                  </div>
                  <Download className="w-4 h-4 shrink-0" />
                </button>
                <p className="text-[11px] text-stone-500 px-1">
                  Guaranteed 80–85% frame fill on pure white background complying with marketplace ingestion bots.
                </p>
              </div>

              {/* Action 2: Madhis Handcrafts Storefront */}
              <div className="space-y-1.5 pt-3 border-t border-gray-100">
                <button
                  type="button"
                  disabled={isExporting !== null}
                  onClick={() => exportPresetImage('storefront')}
                  className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-[#42232D] hover:bg-[#5A303E] text-white font-sans font-semibold text-xs flex items-center justify-between gap-3 shadow-sm transition-all hover:scale-[1.01] active:scale-[0.99] disabled:opacity-50"
                >
                  <div className="flex items-center gap-2.5 text-left">
                    <Sparkles className="w-5 h-5 shrink-0 text-amber-300" />
                    <div>
                      <p className="font-bold">Download for Madhis Handcrafts</p>
                      <p className="text-[11px] text-[#E5D3DA] font-normal">
                        4:5 Portrait (1080 × 1350 px) • High-Res WebP
                      </p>
                    </div>
                  </div>
                  <Download className="w-4 h-4 shrink-0" />
                </button>
                <p className="text-[11px] text-stone-500 px-1">
                  Optimized for luxury boutique aesthetic on Instagram, Pinterest, and website catalogue cards.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
