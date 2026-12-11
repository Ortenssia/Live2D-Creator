import type { CropRegion } from '../types';

const imageElementCache = new Map<string, Promise<HTMLImageElement>>();

export function loadImage(src: string): Promise<HTMLImageElement> {
  const cached = imageElementCache.get(src);
  if (cached) return cached;

  const promise = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => {
      imageElementCache.delete(src);
      reject(new Error(`图像加载失败: ${src.slice(0, 80)}`));
    };
    img.src = src;
  });

  // Don't cache giant data URLs forever if many regenerations happen
  if (!src.startsWith('data:')) {
    imageElementCache.set(src, promise);
  }
  return promise;
}

/**
 * Edge-preserving flood-fill white background remover with soft fringe decontamination.
 * Only removes white pixels connected to the canvas border, protecting interior whites
 * (like sclera, white shirt, silver hair highlights, and white skirt lace).
 */
export function removeWhiteBackgroundOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  threshold = 24
): void {
  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;
  const total = width * height;
  const visited = new Uint8Array(total);
  const isBg = new Uint8Array(total);

  const minLuma = 255 - Math.max(4, Math.min(95, threshold));
  const maxChroma = 26;

  const isNearWhite = (idx: number): boolean => {
    const p = idx * 4;
    const a = data[p + 3];
    if (a < 16) return true;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
    const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
    return minC >= minLuma && maxC - minC <= maxChroma;
  };

  // BFS queue using typed Int32Array for high performance on 1664x2496 images
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const enqueue = (idx: number) => {
    if (visited[idx]) return;
    visited[idx] = 1;
    if (isNearWhite(idx)) {
      isBg[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < width; x++) {
    enqueue(x);
    enqueue((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y++) {
    enqueue(y * width);
    enqueue(y * width + (width - 1));
  }

  while (head < tail) {
    const curr = queue[head++];
    const cx = curr % width;
    const cy = (curr - cx) / width;

    if (cx > 0) enqueue(curr - 1);
    if (cx < width - 1) enqueue(curr + 1);
    if (cy > 0) enqueue(curr - width);
    if (cy < height - 1) enqueue(curr + width);
  }

  // Clear confirmed background pixels
  for (let i = 0; i < total; i++) {
    if (isBg[i]) {
      data[i * 4 + 3] = 0;
    }
  }

  // Soft 1-pixel edge anti-aliasing & white halo decontamination
  const softRange = Math.max(18, threshold * 1.4);
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      if (isBg[idx]) continue;

      const touchesBg =
        isBg[idx - 1] ||
        isBg[idx + 1] ||
        isBg[idx - width] ||
        isBg[idx + width];

      if (!touchesBg) continue;

      const p = idx * 4;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
      const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
      const whiteness = 255 - minC;

      if (maxC - minC <= 32 && whiteness < softRange) {
        const factor = Math.max(0, Math.min(1, whiteness / softRange));
        data[p + 3] = Math.round(data[p + 3] * factor);
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
}

/**
 * Prepares an image (full canvas or local crop) as a PNG data URL for sending to Nano Banana 3.
 */
export async function prepareSourceImageForApi(
  src: string,
  options?: {
    cropRegion?: CropRegion;
    maxEdge?: number;
  }
): Promise<string> {
  const img = await loadImage(src);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法初始化 2D 画布上下文');

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  if (options?.cropRegion) {
    const { x, y, w, h } = options.cropRegion;
    const sx = Math.round(x * img.naturalWidth);
    const sy = Math.round(y * img.naturalHeight);
    const sw = Math.max(1, Math.round(w * img.naturalWidth));
    const sh = Math.max(1, Math.round(h * img.naturalHeight));

    const targetEdge = options.maxEdge ?? 1024;
    const aspect = sw / sh;
    if (aspect >= 1) {
      canvas.width = targetEdge;
      canvas.height = Math.max(1, Math.round(targetEdge / aspect));
    } else {
      canvas.height = targetEdge;
      canvas.width = Math.max(1, Math.round(targetEdge * aspect));
    }

    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  }

  const maxEdge = options?.maxEdge ?? 1536;
  const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}

/**
 * Renders any image (parent or split layer) onto an offscreen canvas with optional white-bg cleanup
 * and returns a cached or fresh object URL/data URL for smooth display.
 */
const processedUrlCache = new Map<string, string>();

export async function getProcessedDisplayUrl(
  src: string,
  removeWhiteBg: boolean,
  matteThreshold: number
): Promise<string> {
  if (!removeWhiteBg) return src;
  const cacheKey = `${src.slice(0, 120)}::${src.length}::${matteThreshold}`;
  const cached = processedUrlCache.get(cacheKey);
  if (cached) return cached;

  const img = await loadImage(src);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return src;

  ctx.drawImage(img, 0, 0);
  removeWhiteBackgroundOnCanvas(ctx, canvas.width, canvas.height, matteThreshold);

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/png')
  );
  if (!blob) return src;

  const url = URL.createObjectURL(blob);
  processedUrlCache.set(cacheKey, url);
  return url;
}

/**
 * Renders a layer directly into a tightly placed canvas for PSD export or full-canvas PNG export.
 */
export async function renderLayerForExport(options: {
  src: string;
  canvasWidth: number;
  canvasHeight: number;
  cropRegion?: CropRegion;
  removeWhiteBg?: boolean;
  matteThreshold?: number;
  fullCanvas?: boolean;
}): Promise<{ canvas: HTMLCanvasElement; left: number; top: number }> {
  const img = await loadImage(options.src);

  if (options.cropRegion && !options.fullCanvas) {
    const left = Math.round(options.cropRegion.x * options.canvasWidth);
    const top = Math.round(options.cropRegion.y * options.canvasHeight);
    const width = Math.max(1, Math.round(options.cropRegion.w * options.canvasWidth));
    const height = Math.max(1, Math.round(options.cropRegion.h * options.canvasHeight));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法创建导出画布');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);
    if (options.removeWhiteBg) {
      removeWhiteBackgroundOnCanvas(ctx, width, height, options.matteThreshold ?? 22);
    }
    return { canvas, left, top };
  }

  const canvas = document.createElement('canvas');
  canvas.width = options.canvasWidth;
  canvas.height = options.canvasHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建导出画布');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  if (options.cropRegion) {
    const left = Math.round(options.cropRegion.x * options.canvasWidth);
    const top = Math.round(options.cropRegion.y * options.canvasHeight);
    const width = Math.max(1, Math.round(options.cropRegion.w * options.canvasWidth));
    const height = Math.max(1, Math.round(options.cropRegion.h * options.canvasHeight));

    // Process matte on a temp canvas if needed before pasting
    if (options.removeWhiteBg) {
      const tmp = document.createElement('canvas');
      tmp.width = width;
      tmp.height = height;
      const tctx = tmp.getContext('2d');
      if (tctx) {
        tctx.drawImage(img, 0, 0, width, height);
        removeWhiteBackgroundOnCanvas(tctx, width, height, options.matteThreshold ?? 22);
        ctx.drawImage(tmp, left, top);
      }
    } else {
      ctx.drawImage(img, left, top, width, height);
    }
  } else {
    ctx.drawImage(img, 0, 0, options.canvasWidth, options.canvasHeight);
    if (options.removeWhiteBg) {
      removeWhiteBackgroundOnCanvas(
        ctx,
        options.canvasWidth,
        options.canvasHeight,
        options.matteThreshold ?? 22
      );
    }
  }

  return { canvas, left: 0, top: 0 };
}
