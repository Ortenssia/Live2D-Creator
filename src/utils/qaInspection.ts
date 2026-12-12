import type { CropRegion, LayerGroup, SplitLayer } from "../types";
import { loadImage } from "./imageProcessing";

export interface QaHotspot {
  id: string;
  index: number;
  /** Normalized bounding box on the full canvas [0..1] */
  bbox: CropRegion;
  /** Peak amplified pixel error (0..255) */
  peakError: number;
  /** Mean RGB+Alpha error inside the hotspot (0..255) */
  meanError: number;
  severity: "warning" | "error";
  regionLabel: string;
  likelyCause: string;
  /** Most likely visible layer(s) responsible for this area, top-most first */
  suspectLayers: Array<{ id: string; name: string; coverage: number }>;
}

export interface CompositeQaReport {
  fidelityScore: number; // 0..100
  meanActiveError: number;
  heatmapDataUrl: string;
  hotspots: QaHotspot[];
  checkedLayerCount: number;
  durationMs: number;
}

function classifyCanvasRegion(cx: number, cy: number): string {
  if (cy < 0.14) return "头顶与前发";
  if (cy < 0.27) {
    if (cx > 0.34 && cx < 0.66) return "面部五官";
    return "侧发与鬓角";
  }
  if (cy < 0.42) {
    if (cx < 0.36) return "右侧肩袖/抬手";
    if (cx > 0.64) return "左侧肩袖";
    return "领口与上装";
  }
  if (cy < 0.62) {
    if (cx < 0.32 || cx > 0.68) return "袖口与手部";
    return "腰部与裙摆";
  }
  if (cy < 0.80) return "腿部与丝袜";
  return "脚踝与鞋履";
}

function drawLayerToCtx(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  w: number,
  h: number,
  layer: SplitLayer,
) {
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, layer.opacity / 100));
  ctx.globalCompositeOperation =
    layer.blendMode === "multiply"
      ? "multiply"
      : layer.blendMode === "screen"
        ? "screen"
        : "source-over";
  const crop = layer.useLocalCrop ? layer.cropRegion : undefined;
  if (crop) {
    ctx.drawImage(
      img,
      crop.x * w,
      crop.y * h,
      crop.w * w,
      crop.h * h,
    );
  } else {
    ctx.drawImage(img, 0, 0, w, h);
  }
  ctx.restore();
}

/**
 * Runs a fast (<200ms) local pixel-level QA scan comparing the current visible composite
 * against the original source illustration:
 * 1. Produces an amplified thermal diff heatmap (gain 1x..6x) so micro-defects pop out immediately.
 * 2. Clusters anomalous error regions into clickable hotspots and attributes them to suspect layers.
 */
export async function runCompositeQaScan(options: {
  sourceImageUrl: string;
  canvasWidth: number;
  canvasHeight: number;
  groups: LayerGroup[];
  layers: SplitLayer[];
  displayUrls: Record<string, string>;
  gain?: number;
}): Promise<CompositeQaReport> {
  const t0 = performance.now();
  const gain = options.gain ?? 3.5;

  const maxH = 540;
  const scale = Math.min(1, maxH / Math.max(1, options.canvasHeight));
  const w = Math.max(64, Math.round(options.canvasWidth * scale));
  const h = Math.max(64, Math.round(options.canvasHeight * scale));

  const groupMap = new Map(options.groups.map((g, idx) => [g.id, { group: g, idx }]));
  const visibleBottomToTop = [...options.layers]
    .filter((l) => {
      if (!l.imageUrl || !l.visible || l.isCoarseParent) return false;
      const g = groupMap.get(l.groupId)?.group;
      if (g && (!g.visible || g.isParentGroup)) return false;
      return l.variantKind === "none" || l.variantKind === "blush";
    })
    .sort((a, b) => {
      const ga = groupMap.get(a.groupId)?.idx ?? 999;
      const gb = groupMap.get(b.groupId)?.idx ?? 999;
      if (ga !== gb) return gb - ga;
      return options.layers.indexOf(b) - options.layers.indexOf(a);
    });

  const [srcImg, loadedLayers] = await Promise.all([
    loadImage(options.sourceImageUrl),
    Promise.all(
      visibleBottomToTop.map(async (layer) => {
        const url = options.displayUrls[layer.id] || layer.imageUrl!;
        try {
          const img = await loadImage(url);
          return { layer, img };
        } catch {
          return null;
        }
      }),
    ),
  ]);

  const readyLayers = loadedLayers.filter(
    (entry): entry is { layer: SplitLayer; img: HTMLImageElement } => entry !== null,
  );

  // Render original source
  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = w;
  srcCanvas.height = h;
  const sctx = srcCanvas.getContext("2d")!;
  sctx.imageSmoothingEnabled = true;
  sctx.imageSmoothingQuality = "high";
  sctx.drawImage(srcImg, 0, 0, w, h);
  const srcData = sctx.getImageData(0, 0, w, h).data;

  // Detect whether source has opaque flat backdrop (sample 4 corners)
  const cornerIdx = [
    (1 * w + 1) * 4,
    (1 * w + (w - 2)) * 4,
    ((h - 2) * w + 1) * 4,
    ((h - 2) * w + (w - 2)) * 4,
  ];
  let opaqueCorners = 0;
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  for (const ci of cornerIdx) {
    if (srcData[ci + 3] > 220) {
      opaqueCorners++;
      bgR += srcData[ci];
      bgG += srcData[ci + 1];
      bgB += srcData[ci + 2];
    }
  }
  const hasOpaqueBackdrop = opaqueCorners >= 3;
  if (hasOpaqueBackdrop) {
    bgR = Math.round(bgR / opaqueCorners);
    bgG = Math.round(bgG / opaqueCorners);
    bgB = Math.round(bgB / opaqueCorners);
  }

  // Render composite
  const compCanvas = document.createElement("canvas");
  compCanvas.width = w;
  compCanvas.height = h;
  const cctx = compCanvas.getContext("2d")!;
  cctx.imageSmoothingEnabled = true;
  cctx.imageSmoothingQuality = "high";
  if (hasOpaqueBackdrop) {
    cctx.fillStyle = `rgb(${bgR},${bgG},${bgB})`;
    cctx.fillRect(0, 0, w, h);
  }
  for (const { layer, img } of readyLayers) {
    drawLayerToCtx(cctx, img, w, h, layer);
  }
  const compData = cctx.getImageData(0, 0, w, h).data;

  // Compute per-pixel error & thermal heatmap
  const heatCanvas = document.createElement("canvas");
  heatCanvas.width = w;
  heatCanvas.height = h;
  const hctx = heatCanvas.getContext("2d")!;
  const heatImg = hctx.createImageData(w, h);
  const hd = heatImg.data;

  const pixelErr = new Float32Array(w * h);
  let activePixels = 0;
  let sumErr = 0;

  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    const sa = srcData[p + 3] / 255;
    const ca = compData[p + 3] / 255;

    let isBg = false;
    if (!hasOpaqueBackdrop && sa < 0.04 && ca < 0.04) {
      isBg = true;
    } else if (hasOpaqueBackdrop) {
      const sBgDist =
        Math.abs(srcData[p] - bgR) + Math.abs(srcData[p + 1] - bgG) + Math.abs(srcData[p + 2] - bgB);
      const cBgDist =
        Math.abs(compData[p] - bgR) +
        Math.abs(compData[p + 1] - bgG) +
        Math.abs(compData[p + 2] - bgB);
      if (sBgDist < 12 && cBgDist < 12) isBg = true;
    }

    if (isBg) {
      hd[p] = 15;
      hd[p + 1] = 12;
      hd[p + 2] = 20;
      hd[p + 3] = 255;
      continue;
    }

    const dr = Math.abs(srcData[p] * sa - compData[p] * ca);
    const dg = Math.abs(srcData[p + 1] * sa - compData[p + 1] * ca);
    const db = Math.abs(srcData[p + 2] * sa - compData[p + 2] * ca);
    const da = Math.abs(sa - ca) * 140;
    const err = Math.min(255, (dr + dg + db) / 3 + da * 0.35);

    pixelErr[i] = err;
    activePixels++;
    sumErr += err;

    // Thermal palette: obsidian -> amber -> fiery orange -> crimson/white hot
    const v = Math.min(1, (err * gain) / 255);
    if (v < 0.06) {
      // Faint silhouette hint so user keeps spatial orientation
      const base = Math.round(18 + (srcData[p] * 0.05 + srcData[p + 1] * 0.05 + srcData[p + 2] * 0.05));
      hd[p] = base;
      hd[p + 1] = Math.round(base * 0.9);
      hd[p + 2] = Math.round(base * 1.15);
    } else if (v < 0.45) {
      const t = (v - 0.06) / 0.39;
      hd[p] = Math.round(40 + t * 185);
      hd[p + 1] = Math.round(24 + t * 105);
      hd[p + 2] = Math.round(20 + t * 15);
    } else if (v < 0.8) {
      const t = (v - 0.45) / 0.35;
      hd[p] = Math.round(225 + t * 30);
      hd[p + 1] = Math.round(129 + t * 90);
      hd[p + 2] = Math.round(35 + t * 30);
    } else {
      const t = (v - 0.8) / 0.2;
      hd[p] = 255;
      hd[p + 1] = Math.round(219 + t * 36);
      hd[p + 2] = Math.round(65 + t * 180);
    }
    hd[p + 3] = 255;
  }

  hctx.putImageData(heatImg, 0, 0);

  // Grid-based hotspot detection (each cell ~18x18 px on 540px analysis canvas)
  const cellSize = Math.max(12, Math.round(Math.min(w, h) / 22));
  const cols = Math.ceil(w / cellSize);
  const rows = Math.ceil(h / cellSize);
  const cellMean = new Float32Array(cols * rows);
  const cellPeak = new Float32Array(cols * rows);
  const cellHot = new Uint8Array(cols * rows);

  for (let gy = 0; gy < rows; gy++) {
    const y0 = gy * cellSize;
    const y1 = Math.min(h, y0 + cellSize);
    for (let gx = 0; gx < cols; gx++) {
      const x0 = gx * cellSize;
      const x1 = Math.min(w, x0 + cellSize);
      let s = 0;
      let peak = 0;
      let highPx = 0;
      let n = 0;
      for (let y = y0; y < y1; y++) {
        const rowOff = y * w;
        for (let x = x0; x < x1; x++) {
          const e = pixelErr[rowOff + x];
          s += e;
          if (e > peak) peak = e;
          if (e >= 28) highPx++;
          n++;
        }
      }
      const mean = s / Math.max(1, n);
      const ci = gy * cols + gx;
      cellMean[ci] = mean;
      cellPeak[ci] = peak;
      // Trigger only when meaningful localized mismatch occurs (not 1px anti-aliasing rim)
      if ((mean >= 18 && highPx >= Math.max(6, n * 0.14)) || (mean >= 12 && peak >= 68 && highPx >= Math.max(10, n * 0.18))) {
        cellHot[ci] = 1;
      }
    }
  }

  // Connected-component clustering of hot cells (8-connected)
  const visited = new Uint8Array(cols * rows);
  const rawClusters: Array<{
    minGx: number;
    maxGx: number;
    minGy: number;
    maxGy: number;
    meanErr: number;
    peakErr: number;
    cellCount: number;
  }> = [];

  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const start = gy * cols + gx;
      if (!cellHot[start] || visited[start]) continue;
      const q: number[] = [start];
      visited[start] = 1;
      let minGx = gx;
      let maxGx = gx;
      let minGy = gy;
      let maxGy = gy;
      let sumMean = 0;
      let maxPeak = 0;
      let count = 0;

      while (q.length > 0) {
        const cur = q.pop()!;
        const cx = cur % cols;
        const cy = (cur - cx) / cols;
        if (cx < minGx) minGx = cx;
        if (cx > maxGx) maxGx = cx;
        if (cy < minGy) minGy = cy;
        if (cy > maxGy) maxGy = cy;
        sumMean += cellMean[cur];
        if (cellPeak[cur] > maxPeak) maxPeak = cellPeak[cur];
        count++;

        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) continue;
            const ni = ny * cols + nx;
            if (cellHot[ni] && !visited[ni]) {
              visited[ni] = 1;
              q.push(ni);
            }
          }
        }
      }

      rawClusters.push({
        minGx,
        maxGx,
        minGy,
        maxGy,
        meanErr: sumMean / Math.max(1, count),
        peakErr: maxPeak,
        cellCount: count,
      });
    }
  }

  // Sort most severe hotspots first and keep top 8
  rawClusters.sort((a, b) => b.meanErr * Math.sqrt(b.cellCount) - a.meanErr * Math.sqrt(a.cellCount));
  const topClusters = rawClusters.slice(0, 8);

  // Attribute each cluster to suspect visible layers by measuring layer alpha coverage inside the cluster box
  const probeCanvas = document.createElement("canvas");
  probeCanvas.width = w;
  probeCanvas.height = h;
  const pctx = probeCanvas.getContext("2d")!;

  // Pre-render coarse alpha grid per layer only if we actually found hotspots
  const layerAlphaBuffers: Array<{ layer: SplitLayer; alpha: Uint8Array; zOrder: number }> = [];
  if (topClusters.length > 0) {
    // Downsample probe by 2x for ultra-fast attribution
    const pw = Math.max(32, Math.round(w / 2));
    const ph = Math.max(32, Math.round(h / 2));
    probeCanvas.width = pw;
    probeCanvas.height = ph;
    for (let i = 0; i < readyLayers.length; i++) {
      const { layer, img } = readyLayers[i];
      pctx.clearRect(0, 0, pw, ph);
      drawLayerToCtx(pctx, img, pw, ph, { ...layer, opacity: 100, blendMode: "normal" });
      const d = pctx.getImageData(0, 0, pw, ph).data;
      const alpha = new Uint8Array(pw * ph);
      for (let k = 0; k < pw * ph; k++) alpha[k] = d[k * 4 + 3];
      layerAlphaBuffers.push({ layer, alpha, zOrder: i });
    }
  }

  const hotspots: QaHotspot[] = topClusters.map((cl, idx) => {
    const padPx = Math.round(cellSize * 0.35);
    const x0 = Math.max(0, cl.minGx * cellSize - padPx);
    const y0 = Math.max(0, cl.minGy * cellSize - padPx);
    const x1 = Math.min(w, (cl.maxGx + 1) * cellSize + padPx);
    const y1 = Math.min(h, (cl.maxGy + 1) * cellSize + padPx);
    const bbox: CropRegion = {
      x: x0 / w,
      y: y0 / h,
      w: Math.max(0.03, (x1 - x0) / w),
      h: Math.max(0.03, (y1 - y0) / h),
    };

    // Measure which layers occupy pixels inside this hotspot (prioritizing upper layers)
    const pw = probeCanvas.width;
    const ph = probeCanvas.height;
    const px0 = Math.max(0, Math.floor(bbox.x * pw));
    const py0 = Math.max(0, Math.floor(bbox.y * ph));
    const px1 = Math.min(pw, Math.ceil((bbox.x + bbox.w) * pw));
    const py1 = Math.min(ph, Math.ceil((bbox.y + bbox.h) * ph));
    const boxArea = Math.max(1, (px1 - px0) * (py1 - py0));

    const scored = layerAlphaBuffers
      .map((entry) => {
        let hits = 0;
        for (let py = py0; py < py1; py++) {
          const r = py * pw;
          for (let px = px0; px < px1; px++) {
            if (entry.alpha[r + px] > 28) hits++;
          }
        }
        const coverage = hits / boxArea;
        // Weight slightly toward top-most layers and tight local-crop layers
        const zBoost = 1 + (entry.zOrder / Math.max(1, layerAlphaBuffers.length)) * 0.45;
        const cropBoost = entry.layer.useLocalCrop ? 1.15 : 1.0;
        return {
          id: entry.layer.id,
          name: entry.layer.name,
          role: entry.layer.role,
          coverage,
          score: coverage * zBoost * cropBoost,
        };
      })
      .filter((s) => s.coverage >= 0.05)
      .sort((a, b) => b.score - a.score);

    const cx = bbox.x + bbox.w * 0.5;
    const cy = bbox.y + bbox.h * 0.5;
    const regionLabel = classifyCanvasRegion(cx, cy);
    const topRole = scored[0]?.role;

    let likelyCause = "疑似图层偏移、边缘残留或遮挡错层";
    if (scored.length === 0) {
      likelyCause = "疑似此处缺少图层或被隐藏";
    } else if (topRole === "blush") {
      likelyCause = "疑似腮红/半透明层浓度偏高，可点击自动校准透明度";
    } else if (topRole === "footwear") {
      likelyCause = "疑似鞋口内腔未镂空、悬浮弧线或鞋扣缺口";
    } else if (topRole === "leg") {
      likelyCause = "疑似交叉腿部接缝灰线或前后层级反序";
    } else if (topRole === "accessory" || topRole === "iris_highlight") {
      likelyCause = "疑似小配件位置微偏或尺寸缩放";
    }

    return {
      id: `qa-hot-${idx + 1}`,
      index: idx + 1,
      bbox,
      peakError: Math.round(cl.peakErr),
      meanError: Math.round(cl.meanErr),
      severity: cl.meanErr >= 32 || cl.peakErr >= 115 ? "error" : "warning",
      regionLabel,
      likelyCause,
      suspectLayers: scored.slice(0, 3).map(({ id, name, coverage }) => ({
        id,
        name,
        coverage: Math.round(coverage * 100),
      })),
    };
  });

  const meanActiveError = activePixels > 0 ? sumErr / activePixels : 0;
  // Map mean error cleanly to an intuitive 0..100 fidelity percentage
  const fidelityScore = Math.max(
    0,
    Math.min(100, Number((100 - meanActiveError * 1.15).toFixed(1))),
  );

  return {
    fidelityScore,
    meanActiveError: Number(meanActiveError.toFixed(1)),
    heatmapDataUrl: heatCanvas.toDataURL("image/png"),
    hotspots,
    checkedLayerCount: readyLayers.length,
    durationMs: Math.round(performance.now() - t0),
  };
}

/**
 * Computes the optimal opacity (10..100%) for a semi-transparent overlay layer (e.g. cheek blush,
 * soft shadow, highlight) by comparing the layer against the original illustration's actual tint
 * relative to the immediately surrounding skin/base color.
 */
export async function calibrateOverlayOpacity(options: {
  layerImageUrl: string;
  sourceImageUrl: string;
  cropRegion?: CropRegion;
  currentOpacity: number;
}): Promise<{
  recommendedOpacity: number;
  changed: boolean;
  summary: string;
}> {
  const [layerImg, srcImg] = await Promise.all([
    loadImage(options.layerImageUrl),
    loadImage(options.sourceImageUrl),
  ]);
  const size = 256;
  const aspect = layerImg.naturalWidth / Math.max(1, layerImg.naturalHeight);
  const w = aspect >= 1 ? size : Math.max(64, Math.round(size * aspect));
  const h = aspect >= 1 ? Math.max(64, Math.round(size / aspect)) : size;

  const lCanvas = document.createElement("canvas");
  lCanvas.width = w;
  lCanvas.height = h;
  const lctx = lCanvas.getContext("2d")!;
  lctx.drawImage(layerImg, 0, 0, w, h);
  const ld = lctx.getImageData(0, 0, w, h).data;

  const sCanvas = document.createElement("canvas");
  sCanvas.width = w;
  sCanvas.height = h;
  const sctx = sCanvas.getContext("2d")!;
  if (options.cropRegion) {
    const cr = options.cropRegion;
    sctx.drawImage(
      srcImg,
      Math.round(cr.x * srcImg.naturalWidth),
      Math.round(cr.y * srcImg.naturalHeight),
      Math.max(1, Math.round(cr.w * srcImg.naturalWidth)),
      Math.max(1, Math.round(cr.h * srcImg.naturalHeight)),
      0,
      0,
      w,
      h,
    );
  } else {
    sctx.drawImage(srcImg, 0, 0, w, h);
  }
  const sd = sctx.getImageData(0, 0, w, h).data;

  // Estimate surrounding base/skin color from pixels right outside the overlay alpha footprint
  let minX = w;
  let maxX = 0;
  let minY = h;
  let maxY = 0;
  let activeCount = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (ld[(y * w + x) * 4 + 3] > 28) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        activeCount++;
      }
    }
  }
  if (activeCount < 25) {
    return {
      recommendedOpacity: options.currentOpacity,
      changed: false,
      summary: "有效半透明像素较少，保持原不透明度",
    };
  }

  // Sample neutral ring pixels outside the overlay (within expanded bbox) for base skin tone
  const pad = Math.max(8, Math.round(Math.min(w, h) * 0.06));
  let baseR = 0;
  let baseG = 0;
  let baseB = 0;
  let baseN = 0;
  for (let y = Math.max(0, minY - pad); y < Math.min(h, maxY + pad); y++) {
    for (let x = Math.max(0, minX - pad); x < Math.min(w, maxX + pad); x++) {
      const p = (y * w + x) * 4;
      if (ld[p + 3] < 8 && sd[p + 3] > 220) {
        // Focus on warm bright skin pixels (avoid dark eyes/hair/lines)
        const lum = 0.299 * sd[p] + 0.587 * sd[p + 1] + 0.114 * sd[p + 2];
        if (lum >= 175 && sd[p] >= sd[p + 2] - 8) {
          baseR += sd[p];
          baseG += sd[p + 1];
          baseB += sd[p + 2];
          baseN++;
        }
      }
    }
  }
  if (baseN < 20) {
    return {
      recommendedOpacity: options.currentOpacity,
      changed: false,
      summary: "周围参考肤色样本不足，保持原不透明度",
    };
  }
  baseR /= baseN;
  baseG /= baseN;
  baseB /= baseN;

  // Least-squares fit for scalar k in [0.15, 1.0]:
  // comp(k) = base + k * a * (layer - base) ≈ src  =>  minimize ||k * a*(layer-base) - (src-base)||^2
  let num = 0;
  let den = 0;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const p = (y * w + x) * 4;
      const a = ld[p + 3] / 255;
      if (a < 0.12 || sd[p + 3] < 220) continue;
      // Skip pixels where source is dark (eyes/hair overlapping blush)
      const sLum = 0.299 * sd[p] + 0.587 * sd[p + 1] + 0.114 * sd[p + 2];
      if (sLum < 150) continue;

      const dlr = (ld[p] - baseR) * a;
      const dlg = (ld[p + 1] - baseG) * a;
      const dlb = (ld[p + 2] - baseB) * a;

      const dsr = sd[p] - baseR;
      const dsg = sd[p + 1] - baseG;
      const dsb = sd[p + 2] - baseB;

      num += dlr * dsr + dlg * dsg + dlb * dsb;
      den += dlr * dlr + dlg * dlg + dlb * dlb;
    }
  }

  if (den < 120) {
    return {
      recommendedOpacity: options.currentOpacity,
      changed: false,
      summary: "色差对比信号偏弱，保持原不透明度",
    };
  }

  const rawK = Math.max(0.18, Math.min(1.0, num / den));
  const recommendedOpacity = Math.round(rawK * 100);
  const changed = Math.abs(recommendedOpacity - options.currentOpacity) >= 4;
  return {
    recommendedOpacity,
    changed,
    summary: changed
      ? `自动光度校准：不透明度 ${options.currentOpacity}% → ${recommendedOpacity}%`
      : `不透明度已贴合原画 (${recommendedOpacity}%)`,
  };
}

/**
 * Removes tiny detached floating dust specks and stray 1-2px floating wire fragments from a layer PNG
 * using 8-connected alpha component analysis, while preserving intentional secondary parts (e.g. twin ears/eyes).
 */
export async function cleanIsolatedLayerArtifacts(imageDataUrl: string): Promise<{
  cleanedDataUrl: string;
  removedComponents: number;
  removedPixels: number;
}> {
  const img = await loadImage(imageDataUrl);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(img, 0, 0);
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  const total = w * h;
  const labels = new Int32Array(total);
  const compPixels: number[][] = [];
  const compBbox: Array<{ minX: number; maxX: number; minY: number; maxY: number }> = [];
  const stack = new Int32Array(total);

  let nextLabel = 0;
  for (let i = 0; i < total; i++) {
    if (labels[i] !== 0 || data[i * 4 + 3] < 16) continue;
    nextLabel++;
    const pixels: number[] = [];
    let minX = w;
    let maxX = 0;
    let minY = h;
    let maxY = 0;

    let sp = 0;
    stack[sp++] = i;
    labels[i] = nextLabel;

    while (sp > 0) {
      const cur = stack[--sp];
      pixels.push(cur);
      const cx = cur % w;
      const cy = (cur - cx) / w;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;

      for (let dy = -1; dy <= 1; dy++) {
        const ny = cy + dy;
        if (ny < 0 || ny >= h) continue;
        const rowOff = ny * w;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = cx + dx;
          if (nx < 0 || nx >= w) continue;
          const ni = rowOff + nx;
          if (labels[ni] === 0 && data[ni * 4 + 3] >= 16) {
            labels[ni] = nextLabel;
            stack[sp++] = ni;
          }
        }
      }
    }

    compPixels.push(pixels);
    compBbox.push({ minX, maxX, minY, maxY });
  }

  if (compPixels.length <= 1) {
    return { cleanedDataUrl: imageDataUrl, removedComponents: 0, removedPixels: 0 };
  }

  let largestSize = 0;
  for (const pxList of compPixels) {
    if (pxList.length > largestSize) largestSize = pxList.length;
  }

  // Remove only tiny isolated specks (< 0.45% of largest component and < 180px)
  // OR ultra-thin hollow floating hairline arcs (low fill ratio inside bbox + small area)
  const tinyLimit = Math.min(180, Math.max(14, Math.round(largestSize * 0.0045)));
  let removedComponents = 0;
  let removedPixels = 0;

  for (let c = 0; c < compPixels.length; c++) {
    const pxList = compPixels[c];
    if (pxList.length === largestSize) continue;
    const bb = compBbox[c];
    const bw = bb.maxX - bb.minX + 1;
    const bh = bb.maxY - bb.minY + 1;
    const fillRatio = pxList.length / Math.max(1, bw * bh);

    const isTinySpeck = pxList.length <= tinyLimit;
    const isThinFloatingWire =
      pxList.length <= Math.max(420, Math.round(largestSize * 0.015)) &&
      Math.max(bw, bh) >= 18 &&
      fillRatio < 0.14;

    if (isTinySpeck || isThinFloatingWire) {
      removedComponents++;
      removedPixels += pxList.length;
      for (const idx of pxList) {
        data[idx * 4 + 3] = 0;
      }
    }
  }

  if (removedComponents === 0) {
    return { cleanedDataUrl: imageDataUrl, removedComponents: 0, removedPixels: 0 };
  }

  ctx.putImageData(imgData, 0, 0);
  return {
    cleanedDataUrl: canvas.toDataURL("image/png"),
    removedComponents,
    removedPixels,
  };
}
