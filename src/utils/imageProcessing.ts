import type { CropRegion, MatteMode } from "../types";

const imageElementCache = new Map<string, Promise<HTMLImageElement>>();

export function loadImage(src: string): Promise<HTMLImageElement> {
  const cached = imageElementCache.get(src);
  if (cached) return cached;

  const promise = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => {
      imageElementCache.delete(src);
      reject(new Error(`图像加载失败: ${src.slice(0, 64)}`));
    };
    img.src = src;
  });

  if (!src.startsWith("data:")) {
    imageElementCache.set(src, promise);
  }
  return promise;
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(`无法读取文件 ${file.name}`));
    reader.readAsDataURL(file);
  });
}

/**
 * Edge-preserving flood-fill white background remover with soft fringe decontamination.
 * Protects interior whites (sclera, white shirt, silver hair highlights, lace).
 */
export function removeWhiteBackgroundOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  threshold = 22,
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

  for (let i = 0; i < total; i++) {
    if (isBg[i]) data[i * 4 + 3] = 0;
  }

  const softRange = Math.max(18, threshold * 1.4);
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      if (isBg[idx]) continue;
      if (!isBg[idx - 1] && !isBg[idx + 1] && !isBg[idx - width] && !isBg[idx + width]) continue;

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
 * Edge-preserving chroma-key green screen (#00FF00) remover with green spill suppression.
 * Safely protects silver/white hair, white blouses, lace, and eye sclera without nibbling edges.
 */
export function removeChromaGreenBackgroundOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  threshold = 28,
): void {
  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;
  const total = width * height;
  const visited = new Uint8Array(total);
  const isBg = new Uint8Array(total);

  // Higher threshold = slightly more aggressive keying; default 28 matches pure & mildly shaded #00FF00
  const minGreenDominance = Math.max(22, 76 - Math.min(54, threshold));
  const minGreenLevel = Math.max(70, 145 - Math.min(70, threshold));

  const greenExcess = (idx: number): number => {
    const p = idx * 4;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    return g - Math.max(r, b);
  };

  const isKeyGreen = (idx: number): boolean => {
    const p = idx * 4;
    if (data[p + 3] < 16) return true;
    const g = data[p + 1];
    return g >= minGreenLevel && greenExcess(idx) >= minGreenDominance;
  };

  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const enqueue = (idx: number) => {
    if (visited[idx]) return;
    visited[idx] = 1;
    if (isKeyGreen(idx)) {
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

  // Only clear enclosed holes that are unmistakably pure neon chroma-key green (#00FF00),
  // protecting natural anime emerald eyes, jade gems, and green ribbons from accidental holes.
  const strictInteriorDom = Math.max(125, minGreenDominance + 65);
  for (let i = 0; i < total; i++) {
    if (!isBg[i]) {
      const p = i * 4;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      if (data[p + 3] >= 16 && g >= 200 && r <= 75 && b <= 75 && g - Math.max(r, b) >= strictInteriorDom) {
        isBg[i] = 1;
      }
    }
  }

  for (let i = 0; i < total; i++) {
    if (isBg[i]) data[i * 4 + 3] = 0;
  }

  // Two-ring anti-aliased fringe ramp + green bounce-light despill along keyed edges
  const ring1 = new Uint8Array(total);
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      if (isBg[idx]) continue;
      if (isBg[idx - 1] || isBg[idx + 1] || isBg[idx - width] || isBg[idx + width]) {
        ring1[idx] = 1;
      }
    }
  }

  const spillRange = Math.max(24, minGreenDominance * 1.15);
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      if (isBg[idx]) continue;
      const p = idx * 4;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      const maxRB = r > b ? r : b;
      const excess = g - maxRB;

      if (ring1[idx]) {
        if (excess > 6) {
          const factor = Math.max(0, Math.min(1, 1 - excess / spillRange));
          data[p + 3] = Math.round(data[p + 3] * factor);
          data[p + 1] = maxRB; // remove immediate green fringe spill cleanly
        }
      } else if (
        excess > 12 &&
        (ring1[idx - 1] || ring1[idx + 1] || ring1[idx - width] || ring1[idx + width])
      ) {
        // Second-ring soft bounce-light despill without eroding alpha
        data[p + 1] = Math.round(maxRB + excess * 0.25);
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
}

export function applyBackdropMatteOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  matteMode: MatteMode = "white",
  threshold = 22,
): void {
  if (matteMode === "chroma_green") {
    removeChromaGreenBackgroundOnCanvas(ctx, width, height, threshold);
  } else {
    removeWhiteBackgroundOnCanvas(ctx, width, height, threshold);
  }
}

export async function prepareSourceImageForApi(
  src: string,
  options?: { cropRegion?: CropRegion; maxEdge?: number },
): Promise<string> {
  const img = await loadImage(src);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法初始化 2D 画布上下文");

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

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
    return canvas.toDataURL("image/png");
  }

  const maxEdge = options?.maxEdge ?? 1536;
  const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}

export interface FiducialGeometry {
  tl: { x: number; y: number };
  tr: { x: number; y: number };
  bl: { x: number; y: number };
  br: { x: number; y: number };
  padNormX: number;
  padNormY: number;
  sizeNormX: number;
  sizeNormY: number;
}

export interface FiducialAlignResult {
  alignedDataUrl: string;
  detectedCount: number;
  reprojected: boolean;
  scaleX: number;
  scaleY: number;
  shiftXPx: number;
  shiftYPx: number;
  summary: string;
}

function stampFiducialSquaresOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): FiducialGeometry {
  const minDim = Math.min(width, height);
  const pad = Math.max(8, Math.round(minDim * 0.015));
  const sz = Math.max(18, Math.round(minDim * 0.025));

  const corners: Array<{ color: string; x: number; y: number }> = [
    { color: "#FF1428", x: pad, y: pad }, // TL Red
    { color: "#14E628", x: width - pad - sz, y: pad }, // TR Green
    { color: "#1450FF", x: pad, y: height - pad - sz }, // BL Blue
    { color: "#FF14E6", x: width - pad - sz, y: height - pad - sz }, // BR Magenta
  ];

  ctx.save();
  for (const c of corners) {
    ctx.fillStyle = c.color;
    ctx.fillRect(c.x, c.y, sz, sz);
  }
  ctx.restore();

  return {
    tl: { x: (pad + sz * 0.5) / width, y: (pad + sz * 0.5) / height },
    tr: { x: (width - pad - sz * 0.5) / width, y: (pad + sz * 0.5) / height },
    bl: { x: (pad + sz * 0.5) / width, y: (height - pad - sz * 0.5) / height },
    br: { x: (width - pad - sz * 0.5) / width, y: (height - pad - sz * 0.5) / height },
    padNormX: pad / width,
    padNormY: pad / height,
    sizeNormX: sz / width,
    sizeNormY: sz / height,
  };
}

/**
 * Prepare a source image for `/api/extract-layer` with 4 distinct neon corner
 * fiducial calibration squares stamped in the corners to lock spatial coordinates.
 */
export async function prepareSourceImageWithFiducials(
  src: string,
  options?: { cropRegion?: CropRegion; maxEdge?: number },
): Promise<{ dataUrl: string; geometry: FiducialGeometry }> {
  const baseUrl = await prepareSourceImageForApi(src, options);
  const img = await loadImage(baseUrl);
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建锚点画布");
  ctx.drawImage(img, 0, 0);
  const geometry = stampFiducialSquaresOnCanvas(ctx, canvas.width, canvas.height);
  return { dataUrl: canvas.toDataURL("image/png"), geometry };
}

/**
 * Detect the 4 neon corner fiducial squares on an extracted layer image,
 * erase them cleanly, and mathematically re-project the layer back to exact
 * 1:1 canvas alignment (canceling any model zoom or pixel drift).
 */
export async function alignAndStripFiducialMarkers(
  imageDataUrl: string,
  expected: FiducialGeometry,
): Promise<FiducialAlignResult> {
  const img = await loadImage(imageDataUrl);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = w;
  srcCanvas.height = h;
  const sctx = srcCanvas.getContext("2d");
  if (!sctx) {
    return {
      alignedDataUrl: imageDataUrl,
      detectedCount: 0,
      reprojected: false,
      scaleX: 1,
      scaleY: 1,
      shiftXPx: 0,
      shiftYPx: 0,
      summary: "跳过角标对齐",
    };
  }
  sctx.drawImage(img, 0, 0);
  const imgData = sctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  type CornerKey = "tl" | "tr" | "bl" | "br";
  // Search outer 22% corner bands with strict vivid-neon predicates so warm skin/blush/lineart
  // can never be mistaken for a corner calibration square.
  const bandX = Math.floor(w * 0.22);
  const bandY = Math.floor(h * 0.22);
  const detectors: Array<{
    key: CornerKey;
    x0: number;
    x1: number;
    y0: number;
    y1: number;
    match: (r: number, g: number, b: number, a: number) => boolean;
  }> = [
    {
      key: "tl",
      x0: 0,
      x1: bandX,
      y0: 0,
      y1: bandY,
      match: (r, g, b, a) => a > 90 && r >= 185 && g <= 95 && b <= 110 && r - g >= 110 && r - b >= 95,
    },
    {
      key: "tr",
      x0: w - bandX,
      x1: w,
      y0: 0,
      y1: bandY,
      match: (r, g, b, a) => a > 90 && g >= 170 && r <= 105 && b <= 115 && g - r >= 90 && g - b >= 85,
    },
    {
      key: "bl",
      x0: 0,
      x1: bandX,
      y0: h - bandY,
      y1: h,
      match: (r, g, b, a) => a > 90 && b >= 180 && r <= 100 && g <= 135 && b - r >= 95 && b - g >= 65,
    },
    {
      key: "br",
      x0: w - bandX,
      x1: w,
      y0: h - bandY,
      y1: h,
      match: (r, g, b, a) => a > 90 && r >= 175 && b >= 165 && g <= 105 && r - g >= 95 && b - g >= 85,
    },
  ];

  const found: Array<{
    key: CornerKey;
    dx: number;
    dy: number;
    ex: number;
    ey: number;
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  }> = [];

  for (const det of detectors) {
    let sumX = 0;
    let sumY = 0;
    let count = 0;
    let minX = w;
    let minY = h;
    let maxX = 0;
    let maxY = 0;

    for (let y = det.y0; y < det.y1; y++) {
      const row = y * w;
      for (let x = det.x0; x < det.x1; x++) {
        const p = (row + x) * 4;
        if (det.match(data[p], data[p + 1], data[p + 2], data[p + 3])) {
          sumX += x;
          sumY += y;
          count++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (count >= 25) {
      const cx = sumX / count;
      const cy = sumY / count;
      // Clamp erasure bounds to a tight local square around the marker centroid so a single stray
      // pixel can NEVER expand the erased rectangle into the character's face or body.
      const maxHalfX = Math.max(24, Math.round((expected.sizeNormX * 1.15 + 0.015) * w));
      const maxHalfY = Math.max(24, Math.round((expected.sizeNormY * 1.15 + 0.015) * h));
      const target = expected[det.key];
      found.push({
        key: det.key,
        dx: cx / w,
        dy: cy / h,
        ex: target.x,
        ey: target.y,
        minX: Math.max(minX, Math.floor(cx - maxHalfX)),
        minY: Math.max(minY, Math.floor(cy - maxHalfY)),
        maxX: Math.min(maxX, Math.ceil(cx + maxHalfX)),
        maxY: Math.min(maxY, Math.ceil(cy + maxHalfY)),
      });
    }
  }

  // Erase detected marker bounding boxes (+ generous margin for anti-aliased neon halo)
  const padPx = Math.max(10, Math.round(Math.min(w, h) * 0.012));
  for (const f of found) {
    const x0 = Math.max(0, f.minX - padPx);
    const y0 = Math.max(0, f.minY - padPx);
    const x1 = Math.min(w, f.maxX + padPx + 1);
    const y1 = Math.min(h, f.maxY + padPx + 1);
    for (let y = y0; y < y1; y++) {
      const row = y * w;
      for (let x = x0; x < x1; x++) {
        data[(row + x) * 4 + 3] = 0;
      }
    }
  }

  // Also clear any leftover faint neon pixels inside the 4 extreme expected corner squares
  const clearCornerMarginX = Math.ceil((expected.padNormX + expected.sizeNormX + 0.015) * w);
  const clearCornerMarginY = Math.ceil((expected.padNormY + expected.sizeNormY + 0.015) * h);
  const cornerRects = [
    [0, 0, clearCornerMarginX, clearCornerMarginY],
    [w - clearCornerMarginX, 0, w, clearCornerMarginY],
    [0, h - clearCornerMarginY, clearCornerMarginX, h],
    [w - clearCornerMarginX, h - clearCornerMarginY, w, h],
  ];
  for (const [rx0, ry0, rx1, ry1] of cornerRects) {
    for (let y = Math.max(0, ry0); y < Math.min(h, ry1); y++) {
      const row = y * w;
      for (let x = Math.max(0, rx0); x < Math.min(w, rx1); x++) {
        const p = (row + x) * 4;
        const r = data[p];
        const g = data[p + 1];
        const b = data[p + 2];
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        // Only wipe vivid neon remnants, never touching soft silver hair if any reached a corner
        if (maxC - minC >= 45 && maxC >= 110) {
          data[p + 3] = 0;
        }
      }
    }
  }
  sctx.putImageData(imgData, 0, 0);

  // Solve least-squares 1D linear transform (target = scale * detected + offset)
  const fit1D = (pairs: Array<[number, number]>): { scale: number; offset: number } | null => {
    if (pairs.length < 2) return null;
    const minD = Math.min(...pairs.map((p) => p[0]));
    const maxD = Math.max(...pairs.map((p) => p[0]));
    if (maxD - minD < 0.35) return null;
    const n = pairs.length;
    const meanD = pairs.reduce((acc, p) => acc + p[0], 0) / n;
    const meanE = pairs.reduce((acc, p) => acc + p[1], 0) / n;
    let num = 0;
    let den = 0;
    for (const [d, e] of pairs) {
      num += (d - meanD) * (e - meanE);
      den += (d - meanD) * (d - meanD);
    }
    if (den < 1e-6) return null;
    const scale = num / den;
    const offset = meanE - scale * meanD;
    return { scale, offset };
  };

  let scaleX = 1;
  let offsetX = 0;
  let scaleY = 1;
  let offsetY = 0;
  let reprojected = false;

  if (found.length >= 2) {
    const fx = fit1D(found.map((f) => [f.dx, f.ex]));
    const fy = fit1D(found.map((f) => [f.dy, f.ey]));

    if (fx && fy) {
      scaleX = fx.scale;
      offsetX = fx.offset;
      scaleY = fy.scale;
      offsetY = fy.offset;
    } else if (fx) {
      scaleX = fx.scale;
      offsetX = fx.offset;
      scaleY = fx.scale;
      offsetY = found.reduce((acc, f) => acc + (f.ey - scaleY * f.dy), 0) / found.length;
    } else if (fy) {
      scaleY = fy.scale;
      offsetY = fy.offset;
      scaleX = fy.scale;
      offsetX = found.reduce((acc, f) => acc + (f.ex - scaleX * f.dx), 0) / found.length;
    }

    if (scaleX >= 0.55 && scaleX <= 1.85 && scaleY >= 0.55 && scaleY <= 1.85) {
      const shiftXPx = Math.round(((scaleX * 0.5 + offsetX) - 0.5) * w);
      const shiftYPx = Math.round(((scaleY * 0.5 + offsetY) - 0.5) * h);
      const negligibleDrift =
        Math.abs(scaleX - 1) < 0.015 &&
        Math.abs(scaleY - 1) < 0.015 &&
        Math.abs(shiftXPx) <= 3 &&
        Math.abs(shiftYPx) <= 3;

      // Avoid full-canvas resampling interpolation blur when the model already held exact 1:1 framing
      if (negligibleDrift) {
        return {
          alignedDataUrl: srcCanvas.toDataURL("image/png"),
          detectedCount: found.length,
          reprojected: false,
          scaleX,
          scaleY,
          shiftXPx,
          shiftYPx,
          summary: `${found.length}/4 角标直出锁定 (免重采样, 偏差 ${shiftXPx >= 0 ? "+" : ""}${shiftXPx},${shiftYPx >= 0 ? "+" : ""}${shiftYPx}px)`,
        };
      }

      const outCanvas = document.createElement("canvas");
      outCanvas.width = w;
      outCanvas.height = h;
      const octx = outCanvas.getContext("2d");
      if (octx) {
        octx.imageSmoothingEnabled = true;
        octx.imageSmoothingQuality = "high";
        octx.clearRect(0, 0, w, h);
        octx.drawImage(srcCanvas, offsetX * w, offsetY * h, scaleX * w, scaleY * h);
        reprojected = true;
        return {
          alignedDataUrl: outCanvas.toDataURL("image/png"),
          detectedCount: found.length,
          reprojected,
          scaleX,
          scaleY,
          shiftXPx,
          shiftYPx,
          summary: `${found.length}/4 角标锁位 (缩放 ${scaleX.toFixed(2)}×${scaleY.toFixed(2)}, 校正 ${shiftXPx >= 0 ? "+" : ""}${shiftXPx},${shiftYPx >= 0 ? "+" : ""}${shiftYPx}px)`,
        };
      }
    }
  }

  return {
    alignedDataUrl: srcCanvas.toDataURL("image/png"),
    detectedCount: found.length,
    reprojected: false,
    scaleX: 1,
    scaleY: 1,
    shiftXPx: 0,
    shiftYPx: 0,
    summary:
      found.length >= 2
        ? `检测到 ${found.length}/4 角标但比例异常，保留原尺寸`
        : `仅检测到 ${found.length}/4 角标（可能发生缩放跑偏）`,
  };
}

/**
 * Lightweight edge-gradient cross-correlation template matcher for translation-only micro-alignment.
 * Replaces neon fiducial squares for small 1-12px drifts with ZERO scaling or resampling blur.
 */
export async function alignLayerByEdgeCorrelation(
  layerDataUrl: string,
  referenceSourceUrl: string,
  options?: {
    cropRegion?: CropRegion;
    maxShiftRatio?: number;
    matteBeforeAlign?: { mode: MatteMode; threshold?: number };
  },
): Promise<{
  alignedDataUrl: string;
  shiftXPx: number;
  shiftYPx: number;
  improved: boolean;
  summary: string;
}> {
  const [layerImg, refImg] = await Promise.all([
    loadImage(layerDataUrl),
    loadImage(referenceSourceUrl),
  ]);
  const lw = layerImg.naturalWidth;
  const lh = layerImg.naturalHeight;
  const aspect = lw / Math.max(1, lh);
  const sampleMax = 256;
  const sw = aspect >= 1 ? sampleMax : Math.max(64, Math.round(sampleMax * aspect));
  const sh = aspect >= 1 ? Math.max(64, Math.round(sampleMax / aspect)) : sampleMax;

  const extractEdges = (
    img: HTMLImageElement,
    crop?: CropRegion,
    matte?: { mode: MatteMode; threshold?: number },
  ): { edges: Float32Array; mask: Uint8Array; rgba: Uint8ClampedArray } => {
    const c = document.createElement("canvas");
    c.width = sw;
    c.height = sh;
    const ctx = c.getContext("2d")!;
    if (crop) {
      ctx.drawImage(
        img,
        Math.round(crop.x * img.naturalWidth),
        Math.round(crop.y * img.naturalHeight),
        Math.max(1, Math.round(crop.w * img.naturalWidth)),
        Math.max(1, Math.round(crop.h * img.naturalHeight)),
        0,
        0,
        sw,
        sh,
      );
    } else {
      ctx.drawImage(img, 0, 0, sw, sh);
    }
    if (matte) {
      applyBackdropMatteOnCanvas(ctx, sw, sh, matte.mode, matte.threshold ?? 26);
    }
    const d = ctx.getImageData(0, 0, sw, sh).data;
    const lum = new Float32Array(sw * sh);
    const mask = new Uint8Array(sw * sh);
    for (let i = 0; i < sw * sh; i++) {
      const p = i * 4;
      const a = d[p + 3];
      mask[i] = a > 40 ? 1 : 0;
      lum[i] = a > 10 ? 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2] : 255;
    }
    const edges = new Float32Array(sw * sh);
    for (let y = 1; y < sh - 1; y++) {
      const row = y * sw;
      for (let x = 1; x < sw - 1; x++) {
        const idx = row + x;
        const gx = lum[idx + 1] - lum[idx - 1];
        const gy = lum[idx + sw] - lum[idx - sw];
        edges[idx] = Math.hypot(gx, gy);
      }
    }
    return { edges, mask, rgba: d };
  };

  const layerSample = extractEdges(layerImg, undefined, options?.matteBeforeAlign);
  const refSample = extractEdges(refImg, options?.cropRegion);

  // Collect active edge pixels on the extracted layer so search stays fast (<15ms)
  const pts: Array<{ x: number; y: number; e: number; r: number; g: number; b: number }> = [];
  let layerEnergy = 0;
  for (let y = 2; y < sh - 2; y++) {
    const row = y * sw;
    for (let x = 2; x < sw - 2; x++) {
      const idx = row + x;
      if (layerSample.mask[idx] && layerSample.edges[idx] > 18) {
        const p = idx * 4;
        const e = layerSample.edges[idx];
        layerEnergy += e * e;
        pts.push({
          x,
          y,
          e,
          r: layerSample.rgba[p],
          g: layerSample.rgba[p + 1],
          b: layerSample.rgba[p + 2],
        });
      }
    }
  }
  if (pts.length < 25 || layerEnergy <= 1) {
    return {
      alignedDataUrl: layerDataUrl,
      shiftXPx: 0,
      shiftYPx: 0,
      improved: false,
      summary: "原位直出（无角标干扰）",
    };
  }

  const layerNorm = Math.sqrt(layerEnergy);
  const maxSearchX = Math.max(6, Math.min(22, Math.round((options?.maxShiftRatio ?? 0.075) * sw)));
  const maxSearchY = Math.max(6, Math.min(24, Math.round((options?.maxShiftRatio ?? 0.075) * sh)));
  const scoreShift = (dx: number, dy: number): number => {
    let sum = 0;
    let refEnergy = 0;
    for (let i = 0; i < pts.length; i++) {
      const pt = pts[i];
      const nx = pt.x + dx;
      const ny = pt.y + dy;
      if (nx >= 1 && nx < sw - 1 && ny >= 1 && ny < sh - 1) {
        const rIdx = ny * sw + nx;
        const re = refSample.edges[rIdx];
        refEnergy += re * re;
        const rp = rIdx * 4;
        const dr = pt.r - refSample.rgba[rp];
        const dg = pt.g - refSample.rgba[rp + 1];
        const db = pt.b - refSample.rgba[rp + 2];
        // Color-consistency gate prevents pale hair / white fabric from snapping onto dark eyes or dark clothing
        const colorWeight = 1 / (1 + (dr * dr + dg * dg + db * db) / 2200);
        sum += pt.e * re * colorWeight;
      }
    }
    const ncc = sum / (layerNorm * Math.sqrt(refEnergy + 100));
    const distPenalty = 1 / (1 + 0.0045 * Math.hypot(dx, dy));
    return ncc * distPenalty;
  };

  const zeroScore = scoreShift(0, 0);
  let bestScore = zeroScore;
  let bestDx = 0;
  let bestDy = 0;

  // Stage 1: Coarse scan (step 2) across full ±7.5% canvas range to catch larger drifts (e.g. bangs shifted down)
  for (let dy = -maxSearchY; dy <= maxSearchY; dy += 2) {
    for (let dx = -maxSearchX; dx <= maxSearchX; dx += 2) {
      if (dx === 0 && dy === 0) continue;
      const sc = scoreShift(dx, dy);
      if (sc > bestScore) {
        bestScore = sc;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }

  // Stage 2: Fine pixel refinement around coarse peak AND ±4px micro-neighborhood around (0, 0)
  const refineCenters: Array<[number, number, number]> = [
    [bestDx, bestDy, 2],
    [0, 0, 4],
  ];
  for (const [cx, cy, rad] of refineCenters) {
    for (let dy = Math.max(-maxSearchY, cy - rad); dy <= Math.min(maxSearchY, cy + rad); dy++) {
      for (let dx = Math.max(-maxSearchX, cx - rad); dx <= Math.min(maxSearchX, cx + rad); dx++) {
        if (dx === 0 && dy === 0) continue;
        const sc = scoreShift(dx, dy);
        if (sc > bestScore) {
          bestScore = sc;
          bestDx = dx;
          bestDy = dy;
        }
      }
    }
  }

  // Only translate if regularized correlation genuinely improves by >= 8% over (0, 0)
  if ((bestDx === 0 && bestDy === 0) || bestScore < zeroScore * 1.08) {
    return {
      alignedDataUrl: layerDataUrl,
      shiftXPx: 0,
      shiftYPx: 0,
      improved: false,
      summary: "边缘对齐通过（0px 偏移，免重采样）",
    };
  }

  const shiftXPx = Math.round((bestDx / sw) * lw);
  const shiftYPx = Math.round((bestDy / sh) * lh);
  const out = document.createElement("canvas");
  out.width = lw;
  out.height = lh;
  const octx = out.getContext("2d");
  if (!octx) {
    return {
      alignedDataUrl: layerDataUrl,
      shiftXPx: 0,
      shiftYPx: 0,
      improved: false,
      summary: "原位直出",
    };
  }
  octx.clearRect(0, 0, lw, lh);
  octx.drawImage(layerImg, shiftXPx, shiftYPx);
  return {
    alignedDataUrl: out.toDataURL("image/png"),
    shiftXPx,
    shiftYPx,
    improved: true,
    summary: `边缘纯平移微调 (${shiftXPx >= 0 ? "+" : ""}${shiftXPx},${shiftYPx >= 0 ? "+" : ""}${shiftYPx}px，无缩放模糊)`,
  };
}

/**
 * Detect whether an image returned under `transparentBg: true` actually painted
 * an opaque gray-and-white fake checkerboard pattern instead of real alpha=0 transparency.
 */
export async function detectFakeCheckerboard(
  imageDataUrl: string,
): Promise<{ isFakeCheckerboard: boolean; opaqueRatio: number }> {
  const img = await loadImage(imageDataUrl);
  const w = Math.min(320, img.naturalWidth);
  const h = Math.min(320, img.naturalHeight);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return { isFakeCheckerboard: false, opaqueRatio: 1 };
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;

  let total = 0;
  let opaque = 0;
  let neutralGray = 0;
  let neutralWhite = 0;
  let transitions = 0;

  // Classify pixels into 0=other, 1=neutral-gray tile, 2=neutral-white tile
  const grid = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    const a = data[p + 3];
    total++;
    if (a > 220) {
      opaque++;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const lum = (r + g + b) / 3;
      if (maxC - minC <= 12) {
        if (lum >= 165 && lum <= 236) {
          neutralGray++;
          grid[i] = 1;
        } else if (lum > 236) {
          neutralWhite++;
          grid[i] = 2;
        }
      }
    }
  }

  const opaqueRatio = opaque / Math.max(1, total);
  if (opaqueRatio < 0.72) {
    return { isFakeCheckerboard: false, opaqueRatio };
  }

  const grayRatio = neutralGray / Math.max(1, total);
  const whiteRatio = neutralWhite / Math.max(1, total);
  if (grayRatio < 0.16 || whiteRatio < 0.16) {
    return { isFakeCheckerboard: false, opaqueRatio };
  }

  // Count alternating gray <-> white transitions along rows and columns
  for (let y = 0; y < h; y += 2) {
    let last = 0;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const v = grid[row + x];
      if (v > 0) {
        if (last > 0 && v !== last) transitions++;
        last = v;
      }
    }
  }
  const avgTransitionsPerRow = transitions / Math.max(1, h / 2);
  return {
    isFakeCheckerboard: avgTransitionsPerRow >= 4.0,
    opaqueRatio,
  };
}

/**
 * Checks whether an image returned under `transparentBg: true` actually failed to emit an alpha channel
 * and instead returned a solid opaque white / chroma-green / flat backdrop.
 */
export async function inspectOpaqueBackdrop(imageDataUrl: string): Promise<{
  isSolidOpaqueBorder: boolean;
  detectedMatteMode: MatteMode | null;
  borderOpaqueRatio: number;
}> {
  const img = await loadImage(imageDataUrl);
  const w = Math.min(256, img.naturalWidth);
  const h = Math.min(256, img.naturalHeight);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return { isSolidOpaqueBorder: false, detectedMatteMode: null, borderOpaqueRatio: 0 };
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;

  let borderTotal = 0;
  let borderOpaque = 0;
  let borderWhite = 0;
  let borderGreen = 0;

  const samplePixel = (x: number, y: number) => {
    const p = (y * w + x) * 4;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const a = data[p + 3];
    borderTotal++;
    if (a > 220) {
      borderOpaque++;
      const minC = Math.min(r, g, b);
      const maxC = Math.max(r, g, b);
      if (minC >= 225 && maxC - minC <= 24) {
        borderWhite++;
      } else if (g >= 140 && g - Math.max(r, b) >= 48) {
        borderGreen++;
      }
    }
  };

  for (let x = 0; x < w; x += 2) {
    samplePixel(x, 0);
    samplePixel(x, h - 1);
  }
  for (let y = 1; y < h - 1; y += 2) {
    samplePixel(0, y);
    samplePixel(w - 1, y);
  }

  const borderOpaqueRatio = borderOpaque / Math.max(1, borderTotal);
  if (borderOpaqueRatio < 0.92) {
    return { isSolidOpaqueBorder: false, detectedMatteMode: null, borderOpaqueRatio };
  }
  const whiteRatio = borderWhite / Math.max(1, borderOpaque);
  const greenRatio = borderGreen / Math.max(1, borderOpaque);
  const detectedMatteMode: MatteMode | null =
    greenRatio >= 0.72 ? "chroma_green" : whiteRatio >= 0.72 ? "white" : null;
  return { isSolidOpaqueBorder: true, detectedMatteMode, borderOpaqueRatio };
}

/**
 * Color-similarity-gated lossless original pixel lock:
 * Restores crisp original RGB pixels from the reference source wherever the extracted layer
 * matches the original visible region (dist <= 22 => 100% original RGB; 22..42 => smooth blend),
 * while leaving newly inpainted occluded areas and newly drawn expression variants 100% intact.
 */
export async function preserveVisibleOriginalPixels(
  layerDataUrl: string,
  referenceSourceUrl: string,
  options?: { cropRegion?: CropRegion },
): Promise<string> {
  const [layerImg, refImg] = await Promise.all([
    loadImage(layerDataUrl),
    loadImage(referenceSourceUrl),
  ]);
  const w = layerImg.naturalWidth;
  const h = layerImg.naturalHeight;

  const layerCanvas = document.createElement("canvas");
  layerCanvas.width = w;
  layerCanvas.height = h;
  const lctx = layerCanvas.getContext("2d");
  if (!lctx) return layerDataUrl;
  lctx.drawImage(layerImg, 0, 0);

  const refCanvas = document.createElement("canvas");
  refCanvas.width = w;
  refCanvas.height = h;
  const rctx = refCanvas.getContext("2d");
  if (!rctx) return layerDataUrl;
  rctx.imageSmoothingEnabled = true;
  rctx.imageSmoothingQuality = "high";
  if (options?.cropRegion) {
    const cr = options.cropRegion;
    rctx.drawImage(
      refImg,
      Math.round(cr.x * refImg.naturalWidth),
      Math.round(cr.y * refImg.naturalHeight),
      Math.max(1, Math.round(cr.w * refImg.naturalWidth)),
      Math.max(1, Math.round(cr.h * refImg.naturalHeight)),
      0,
      0,
      w,
      h,
    );
  } else {
    rctx.drawImage(refImg, 0, 0, w, h);
  }

  const lImgData = lctx.getImageData(0, 0, w, h);
  const rData = rctx.getImageData(0, 0, w, h).data;
  const lData = lImgData.data;

  const total = w * h;
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    if (lData[p + 3] <= 24 || rData[p + 3] <= 220) continue;
    const lr = lData[p];
    const lg = lData[p + 1];
    const lb = lData[p + 2];
    const rr = rData[p];
    const rg = rData[p + 1];
    const rb = rData[p + 2];
    const maxCh = Math.max(Math.abs(lr - rr), Math.abs(lg - rg), Math.abs(lb - rb));
    // Chromaticity shift guard: prevents pale skin (#FCEBE6) from ghosting with silver hair (#ECEAF4) or white fabric
    const chromaShift = Math.max(
      Math.abs(lr - lb - (rr - rb)),
      Math.abs(lr - lg - (rr - rg)),
      Math.abs(lg - lb - (rg - rb)),
    );
    if (maxCh <= 8 && chromaShift <= 6) {
      lData[p] = rr;
      lData[p + 1] = rg;
      lData[p + 2] = rb;
    } else if (maxCh < 14 && chromaShift <= 10) {
      const t = Math.min((14 - maxCh) / 6, (10 - chromaShift) / 4);
      lData[p] = Math.round(lr * (1 - t) + rr * t);
      lData[p + 1] = Math.round(lg * (1 - t) + rg * t);
      lData[p + 2] = Math.round(lb * (1 - t) + rb * t);
    }
  }

  lctx.putImageData(lImgData, 0, 0);
  return layerCanvas.toDataURL("image/png");
}

/**
 * Samples the 4 corners of a source illustration so Difference QA mode matches its backdrop color
 * (canceling white or solid backgrounds cleanly to pure black).
 */
export async function sampleSourceBackdropColor(src: string): Promise<string> {
  const img = await loadImage(src);
  const w = Math.min(64, img.naturalWidth);
  const h = Math.min(64, img.naturalHeight);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  if (!ctx) return "#000000";
  ctx.drawImage(img, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const corners = [
    [1, 1],
    [w - 2, 1],
    [1, h - 2],
    [w - 2, h - 2],
  ];
  let opaqueCount = 0;
  let sr = 0;
  let sg = 0;
  let sb = 0;
  for (const [cx, cy] of corners) {
    const p = (Math.max(0, cy) * w + Math.max(0, cx)) * 4;
    if (d[p + 3] > 200) {
      opaqueCount++;
      sr += d[p];
      sg += d[p + 1];
      sb += d[p + 2];
    }
  }
  if (opaqueCount < 3) return "#000000";
  return `rgb(${Math.round(sr / opaqueCount)}, ${Math.round(sg / opaqueCount)}, ${Math.round(sb / opaqueCount)})`;
}

/**
 * Split a paired symmetric extraction (both eyes/eyelashes/brows/irises/legs generated together)
 * cleanly into viewer-LEFT (character right) and viewer-RIGHT (character left) transparent PNGs
 * along the lowest-density vertical midline valley (nose bridge / center gap).
 */
export async function splitPairedImageAtMidline(
  imageDataUrl: string,
  options?: {
    splitXNorm?: number;
    searchRange?: [number, number];
    matteBeforeSplit?: { mode: MatteMode; threshold?: number };
  },
): Promise<{
  viewerLeftDataUrl: string;
  viewerRightDataUrl: string;
  splitXNorm: number;
}> {
  const img = await loadImage(imageDataUrl);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = w;
  srcCanvas.height = h;
  const sctx = srcCanvas.getContext("2d");
  if (!sctx) throw new Error("无法创建对称切分画布");
  sctx.drawImage(img, 0, 0);

  let data: Uint8ClampedArray;
  if (options?.matteBeforeSplit) {
    const analysisCanvas = document.createElement("canvas");
    analysisCanvas.width = w;
    analysisCanvas.height = h;
    const actx = analysisCanvas.getContext("2d")!;
    actx.drawImage(srcCanvas, 0, 0);
    applyBackdropMatteOnCanvas(
      actx,
      w,
      h,
      options.matteBeforeSplit.mode,
      options.matteBeforeSplit.threshold ?? 26,
    );
    data = actx.getImageData(0, 0, w, h).data;
  } else {
    data = sctx.getImageData(0, 0, w, h).data;
  }

  let splitX = Math.round((options?.splitXNorm ?? 0.5) * w);
  if (typeof options?.splitXNorm !== "number") {
    const [r0, r1] = options?.searchRange ?? [0.36, 0.64];
    const xStart = Math.max(1, Math.floor(r0 * w));
    const xEnd = Math.min(w - 2, Math.ceil(r1 * w));

    // Find bounding x-center of all non-transparent pixels first, then search valley around it
    let sumX = 0;
    let totalA = 0;
    for (let y = 0; y < h; y += 2) {
      const row = y * w;
      for (let x = 0; x < w; x += 2) {
        const a = data[(row + x) * 4 + 3];
        if (a > 30) {
          sumX += x * a;
          totalA += a;
        }
      }
    }
    const centerBias = totalA > 0 ? sumX / totalA : w * 0.5;

    let bestScore = Number.POSITIVE_INFINITY;
    for (let x = xStart; x <= xEnd; x++) {
      let colDensity = 0;
      for (let y = 0; y < h; y += 2) {
        colDensity += data[(y * w + x) * 4 + 3];
      }
      // Slight gentle preference toward the centroid so empty wide valleys pick the exact center
      const distPenalty = Math.abs(x - centerBias) * 4.0;
      const score = colDensity + distPenalty;
      if (score < bestScore) {
        bestScore = score;
        splitX = x;
      }
    }
  }

  const leftCanvas = document.createElement("canvas");
  leftCanvas.width = w;
  leftCanvas.height = h;
  const lctx = leftCanvas.getContext("2d")!;
  lctx.drawImage(srcCanvas, 0, 0, splitX, h, 0, 0, splitX, h);

  const rightCanvas = document.createElement("canvas");
  rightCanvas.width = w;
  rightCanvas.height = h;
  const rctx = rightCanvas.getContext("2d")!;
  rctx.drawImage(srcCanvas, splitX, 0, w - splitX, h, splitX, 0, w - splitX, h);

  return {
    viewerLeftDataUrl: leftCanvas.toDataURL("image/png"),
    viewerRightDataUrl: rightCanvas.toDataURL("image/png"),
    splitXNorm: splitX / w,
  };
}

/**
 * Resolve a parent layer image onto a full-canvas PNG data URL so child layers
 * can hierarchically peel from it at exact full-canvas coordinates.
 */
export async function renderParentLayerAsSource(options: {
  parentImageUrl: string;
  canvasWidth: number;
  canvasHeight: number;
  parentCropRegion?: CropRegion;
  removeWhiteBg?: boolean;
  matteMode?: MatteMode;
  matteThreshold?: number;
}): Promise<string> {
  const img = await loadImage(options.parentImageUrl);
  const canvas = document.createElement("canvas");
  canvas.width = options.canvasWidth;
  canvas.height = options.canvasHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建父层画布");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (options.parentCropRegion) {
    const cr = options.parentCropRegion;
    ctx.drawImage(
      img,
      Math.round(cr.x * canvas.width),
      Math.round(cr.y * canvas.height),
      Math.max(1, Math.round(cr.w * canvas.width)),
      Math.max(1, Math.round(cr.h * canvas.height)),
    );
  } else {
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  }

  if (options.removeWhiteBg) {
    applyBackdropMatteOnCanvas(
      ctx,
      canvas.width,
      canvas.height,
      options.matteMode || "white",
      options.matteThreshold ?? 22,
    );
  }
  return canvas.toDataURL("image/png");
}

const processedUrlCache = new Map<string, string>();

export async function getProcessedDisplayUrl(
  src: string,
  removeWhiteBg: boolean,
  matteThreshold: number,
  matteMode: MatteMode = "white",
): Promise<string> {
  if (!removeWhiteBg) return src;
  const cacheKey = `${src.slice(0, 96)}::${src.length}::${matteMode}::${matteThreshold}`;
  const cached = processedUrlCache.get(cacheKey);
  if (cached) return cached;

  const img = await loadImage(src);
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) return src;

  ctx.drawImage(img, 0, 0);
  applyBackdropMatteOnCanvas(ctx, canvas.width, canvas.height, matteMode, matteThreshold);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) return src;
  const url = URL.createObjectURL(blob);
  processedUrlCache.set(cacheKey, url);
  return url;
}

export async function renderLayerForExport(options: {
  src: string;
  canvasWidth: number;
  canvasHeight: number;
  cropRegion?: CropRegion;
  removeWhiteBg?: boolean;
  matteMode?: MatteMode;
  matteThreshold?: number;
  fullCanvas?: boolean;
}): Promise<{ canvas: HTMLCanvasElement; left: number; top: number }> {
  const img = await loadImage(options.src);

  if (options.cropRegion && !options.fullCanvas) {
    const left = Math.round(options.cropRegion.x * options.canvasWidth);
    const top = Math.round(options.cropRegion.y * options.canvasHeight);
    const width = Math.max(1, Math.round(options.cropRegion.w * options.canvasWidth));
    const height = Math.max(1, Math.round(options.cropRegion.h * options.canvasHeight));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("无法创建导出画布");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, width, height);
    if (options.removeWhiteBg) {
      applyBackdropMatteOnCanvas(
        ctx,
        width,
        height,
        options.matteMode || "white",
        options.matteThreshold ?? 22,
      );
    }
    return { canvas, left, top };
  }

  const canvas = document.createElement("canvas");
  canvas.width = options.canvasWidth;
  canvas.height = options.canvasHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建导出画布");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  if (options.cropRegion) {
    const left = Math.round(options.cropRegion.x * options.canvasWidth);
    const top = Math.round(options.cropRegion.y * options.canvasHeight);
    const width = Math.max(1, Math.round(options.cropRegion.w * options.canvasWidth));
    const height = Math.max(1, Math.round(options.cropRegion.h * options.canvasHeight));

    if (options.removeWhiteBg) {
      const tmp = document.createElement("canvas");
      tmp.width = width;
      tmp.height = height;
      const tctx = tmp.getContext("2d");
      if (tctx) {
        tctx.drawImage(img, 0, 0, width, height);
        applyBackdropMatteOnCanvas(
          tctx,
          width,
          height,
          options.matteMode || "white",
          options.matteThreshold ?? 22,
        );
        ctx.drawImage(tmp, left, top);
      }
    } else {
      ctx.drawImage(img, left, top, width, height);
    }
  } else {
    ctx.drawImage(img, 0, 0, options.canvasWidth, options.canvasHeight);
    if (options.removeWhiteBg) {
      applyBackdropMatteOnCanvas(
        ctx,
        options.canvasWidth,
        options.canvasHeight,
        options.matteMode || "white",
        options.matteThreshold ?? 22,
      );
    }
  }

  return { canvas, left: 0, top: 0 };
}

export function trimCanvasWithPadding(
  sourceCanvas: HTMLCanvasElement,
  padding = 12,
  alphaThreshold = 8,
): { canvas: HTMLCanvasElement; x: number; y: number; width: number; height: number } | null {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  const ctx = sourceCanvas.getContext("2d");
  if (!ctx) return null;
  const { data } = ctx.getImageData(0, 0, w, h);

  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < h; y++) {
    const rowOffset = y * w * 4;
    for (let x = 0; x < w; x++) {
      if (data[rowOffset + x * 4 + 3] > alphaThreshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;

  const x0 = Math.max(0, minX - padding);
  const y0 = Math.max(0, minY - padding);
  const x1 = Math.min(w - 1, maxX + padding);
  const y1 = Math.min(h - 1, maxY + padding);
  const cropW = x1 - x0 + 1;
  const cropH = y1 - y0 + 1;

  const out = document.createElement("canvas");
  out.width = cropW;
  out.height = cropH;
  const outCtx = out.getContext("2d");
  if (!outCtx) return null;
  outCtx.drawImage(sourceCanvas, x0, y0, cropW, cropH, 0, 0, cropW, cropH);

  return { canvas: out, x: x0, y: y0, width: cropW, height: cropH };
}
