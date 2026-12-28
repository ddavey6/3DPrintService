import { parseBambuScreenshotOcrText, type ParsedScreenshotOcrResult } from '@cv3dp/core';

export interface ScreenshotPreprocessResult {
  canvas: HTMLCanvasElement;
  previewDataUrl: string;
  detectedDarkMode: boolean;
  inverted: boolean;
}

/**
 * Prepares a Bambu Studio screenshot for Tesseract.js:
 * - Upscales up to 2x (capped at 2800px longest edge) for crisp glyph recognition.
 * - Detects dark-mode UIs (mean luminance < 115) and inverts to black-on-white.
 * - Applies high-contrast grayscale stretching.
 */
export async function preprocessScreenshotForOcr(
  fileOrBlob: Blob,
  forceInvert?: boolean | 'auto',
): Promise<ScreenshotPreprocessResult> {
  const bitmapUrl = URL.createObjectURL(fileOrBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode screenshot image.'));
      el.src = bitmapUrl;
    });

    const maxEdge = 2800;
    const rawMax = Math.max(img.naturalWidth, img.naturalHeight, 1);
    const scale = rawMax < 1400 ? 2 : rawMax > maxEdge ? maxEdge / rawMax : 1;
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context is unavailable.');

    ctx.drawImage(img, 0, 0, width, height);
    const imageData = ctx.getImageData(0, 0, width, height);
    const data = imageData.data;

    let lumSum = 0;
    const pixelCount = width * height;
    for (let i = 0; i < data.length; i += 4) {
      lumSum += 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!;
    }
    const avgLum = lumSum / Math.max(1, pixelCount);
    const detectedDarkMode = avgLum < 115;
    const shouldInvert = forceInvert === 'auto' || forceInvert === undefined ? detectedDarkMode : forceInvert;

    for (let i = 0; i < data.length; i += 4) {
      let lum = 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!;
      if (shouldInvert) lum = 255 - lum;
      // Gentle S-curve contrast boost for sharp slicer digits
      const stretched = Math.max(0, Math.min(255, (lum - 128) * 1.45 + 128));
      data[i] = stretched;
      data[i + 1] = stretched;
      data[i + 2] = stretched;
      data[i + 3] = 255;
    }

    ctx.putImageData(imageData, 0, 0);
    return {
      canvas,
      previewDataUrl: canvas.toDataURL('image/png'),
      detectedDarkMode,
      inverted: shouldInvert,
    };
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

export async function runScreenshotOcr(
  fileOrBlob: Blob,
  options?: {
    invertMode?: 'auto' | boolean;
    onProgress?: (label: string, progress: number) => void;
  },
): Promise<{
  parsed: ParsedScreenshotOcrResult;
  preprocessed: ScreenshotPreprocessResult;
}> {
  options?.onProgress?.('Preparing image contrast...', 0.1);
  const preprocessed = await preprocessScreenshotForOcr(fileOrBlob, options?.invertMode ?? 'auto');

  options?.onProgress?.('Loading local OCR engine...', 0.25);
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng', 1, {
    logger: (m) => {
      if (m.status === 'recognizing text' && typeof m.progress === 'number') {
        options?.onProgress?.('Reading slicing summary...', 0.35 + m.progress * 0.6);
      }
    },
  });

  try {
    const result = await worker.recognize(preprocessed.canvas);
    const text = result.data?.text ?? '';
    const confidence = typeof result.data?.confidence === 'number' ? result.data.confidence : null;
    const parsed = parseBambuScreenshotOcrText(text, confidence);
    options?.onProgress?.('Done', 1);
    return { parsed, preprocessed };
  } finally {
    await worker.terminate();
  }
}
