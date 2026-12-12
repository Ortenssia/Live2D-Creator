import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

// ── Minimal Pure-Node PNG Codec (8-bit RGB / RGBA, all 5 PNG filters) ──

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([lenBuf, body, crcBuf]);
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export function decodePng(buf) {
  if (!buf.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error("Invalid PNG signature");
  }
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.subarray(pos + 4, pos + 8).toString("ascii");
    const data = buf.subarray(pos + 8, pos + 8 + len);
    pos += 12 + len;
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === "IDAT") {
      idatChunks.push(data);
    } else if (type === "IEND") {
      break;
    }
  }
  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) {
    throw new Error(`Unsupported PNG format: bitDepth=${bitDepth}, colorType=${colorType}`);
  }
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const recon = new Uint8Array(height * stride);

  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    for (let x = 0; x < stride; x++) {
      const f = raw[rowIn + x];
      const a = x >= bpp ? recon[rowOut + x - bpp] : 0;
      const b = y > 0 ? recon[rowOut - stride + x] : 0;
      const c = x >= bpp && y > 0 ? recon[rowOut - stride + x - bpp] : 0;
      let val = f;
      if (filter === 1) val = (f + a) & 0xff;
      else if (filter === 2) val = (f + b) & 0xff;
      else if (filter === 3) val = (f + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) val = (f + paeth(a, b, c)) & 0xff;
      recon[rowOut + x] = val;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  if (bpp === 4) {
    rgba.set(recon);
  } else {
    for (let i = 0, j = 0; i < recon.length; i += 3, j += 4) {
      rgba[j] = recon[i];
      rgba[j + 1] = recon[i + 1];
      rgba[j + 2] = recon[i + 2];
      rgba[j + 3] = 255;
    }
  }
  return { width, height, data: rgba };
}

export function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8-bit
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const out = y * (stride + 1);
    raw[out] = 0; // filter None
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), out + 1);
  }
  const compressed = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    PNG_SIG,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", compressed),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
}

function cropRgba(img, region) {
  const sx = Math.max(0, Math.round(region.x * img.width));
  const sy = Math.max(0, Math.round(region.y * img.height));
  const sw = Math.max(1, Math.min(img.width - sx, Math.round(region.w * img.width)));
  const sh = Math.max(1, Math.min(img.height - sy, Math.round(region.h * img.height)));
  const out = new Uint8Array(sw * sh * 4);
  for (let y = 0; y < sh; y++) {
    const srcStart = ((sy + y) * img.width + sx) * 4;
    out.set(img.data.subarray(srcStart, srcStart + sw * 4), y * sw * 4);
  }
  return { width: sw, height: sh, data: out };
}

function resizeBilinear(img, targetW, targetH) {
  if (img.width === targetW && img.height === targetH) return img;
  const out = new Uint8Array(targetW * targetH * 4);
  const scaleX = img.width / targetW;
  const scaleY = img.height / targetH;
  for (let y = 0; y < targetH; y++) {
    const sy = Math.min(img.height - 1, Math.max(0, (y + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(img.height - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < targetW; x++) {
      const sx = Math.min(img.width - 1, Math.max(0, (x + 0.5) * scaleX - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(img.width - 1, x0 + 1);
      const fx = sx - x0;
      const p00 = (y0 * img.width + x0) * 4;
      const p10 = (y0 * img.width + x1) * 4;
      const p01 = (y1 * img.width + x0) * 4;
      const p11 = (y1 * img.width + x1) * 4;
      const dst = (y * targetW + x) * 4;
      for (let c = 0; c < 4; c++) {
        const top = img.data[p00 + c] * (1 - fx) + img.data[p10 + c] * fx;
        const bot = img.data[p01 + c] * (1 - fx) + img.data[p11 + c] * fx;
        out[dst + c] = Math.round(top * (1 - fy) + bot * fy);
      }
    }
  }
  return { width: targetW, height: targetH, data: out };
}

function computeSobelEdges(img) {
  const { width: w, height: h, data } = img;
  const luma = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    const a = data[p + 3] / 255;
    // Composite over white for reference comparison
    const r = data[p] * a + 255 * (1 - a);
    const g = data[p + 1] * a + 255 * (1 - a);
    const b = data[p + 2] * a + 255 * (1 - a);
    luma[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }
  const edge = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      const gx =
        -luma[idx - w - 1] + luma[idx - w + 1] -
        2 * luma[idx - 1] + 2 * luma[idx + 1] -
        luma[idx + w - 1] + luma[idx + w + 1];
      const gy =
        -luma[idx - w - 1] - 2 * luma[idx - w] - luma[idx - w + 1] +
        luma[idx + w - 1] + 2 * luma[idx + w] + luma[idx + w + 1];
      edge[idx] = Math.hypot(gx, gy);
    }
  }
  return edge;
}

function alignBySobelEdgeCorrelation(layerImg, refImg) {
  const targetH = 256;
  const targetW = Math.max(64, Math.round((layerImg.width / layerImg.height) * targetH));
  const lSmall = resizeBilinear(layerImg, targetW, targetH);
  const rSmall = resizeBilinear(refImg, targetW, targetH);
  const lEdge = computeSobelEdges(lSmall);
  const rEdge = computeSobelEdges(rSmall);

  // Foreground mask (alpha > 30) with RGB color for color-gated NCC
  const mask = [];
  let layerEnergy = 0;
  for (let y = 2; y < targetH - 2; y++) {
    for (let x = 2; x < targetW - 2; x++) {
      const idx = y * targetW + x;
      const p = idx * 4;
      if (lSmall.data[p + 3] > 30 && lEdge[idx] > 18) {
        const val = lEdge[idx];
        layerEnergy += val * val;
        mask.push({ x, y, val, r: lSmall.data[p], g: lSmall.data[p + 1], b: lSmall.data[p + 2] });
      }
    }
  }
  if (mask.length < 30 || layerEnergy <= 1) {
    return { img: layerImg, dxPx: 0, dyPx: 0, applied: false, summary: "边缘样本较少，保留原位" };
  }

  const layerNorm = Math.sqrt(layerEnergy);
  const maxShiftX = Math.max(8, Math.min(22, Math.round(targetW * 0.075)));
  const maxShiftY = Math.max(8, Math.min(24, Math.round(targetH * 0.075)));
  const scoreAt = (dx, dy) => {
    let score = 0;
    let refEnergy = 0;
    for (let i = 0; i < mask.length; i++) {
      const m = mask[i];
      const nx = m.x + dx;
      const ny = m.y + dy;
      if (nx >= 1 && nx < targetW - 1 && ny >= 1 && ny < targetH - 1) {
        const rIdx = ny * targetW + nx;
        const re = rEdge[rIdx];
        refEnergy += re * re;
        const rp = rIdx * 4;
        const dr = m.r - rSmall.data[rp];
        const dg = m.g - rSmall.data[rp + 1];
        const db = m.b - rSmall.data[rp + 2];
        const colorWeight = 1 / (1 + (dr * dr + dg * dg + db * db) / 2200);
        score += m.val * re * colorWeight;
      }
    }
    const ncc = score / (layerNorm * Math.sqrt(refEnergy + 100));
    return ncc / (1 + 0.0045 * Math.hypot(dx, dy));
  };

  const zeroScore = scoreAt(0, 0);
  let bestScore = zeroScore;
  let bestDx = 0;
  let bestDy = 0;

  for (let dy = -maxShiftY; dy <= maxShiftY; dy += 2) {
    for (let dx = -maxShiftX; dx <= maxShiftX; dx += 2) {
      if (dx === 0 && dy === 0) continue;
      const score = scoreAt(dx, dy);
      if (score > bestScore) {
        bestScore = score;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }

  for (const [cx, cy, rad] of [[bestDx, bestDy, 2], [0, 0, 4]]) {
    for (let dy = Math.max(-maxShiftY, cy - rad); dy <= Math.min(maxShiftY, cy + rad); dy++) {
      for (let dx = Math.max(-maxShiftX, cx - rad); dx <= Math.min(maxShiftX, cx + rad); dx++) {
        if (dx === 0 && dy === 0) continue;
        const score = scoreAt(dx, dy);
        if (score > bestScore) {
          bestScore = score;
          bestDx = dx;
          bestDy = dy;
        }
      }
    }
  }

  const ratio = zeroScore > 0 ? bestScore / zeroScore : 1;
  if ((bestDx === 0 && bestDy === 0) || ratio < 1.08) {
    return {
      img: layerImg,
      dxPx: 0,
      dyPx: 0,
      applied: false,
      gainRatio: Number(ratio.toFixed(3)),
      summary: `已像素级对齐 (dx=0, dy=0, 相关性增益 ${ratio.toFixed(3)})`,
    };
  }

  const fullDx = Math.round((bestDx / targetW) * layerImg.width);
  const fullDy = Math.round((bestDy / targetH) * layerImg.height);
  const shifted = new Uint8Array(layerImg.width * layerImg.height * 4);
  for (let y = 0; y < layerImg.height; y++) {
    const ny = y + fullDy;
    if (ny < 0 || ny >= layerImg.height) continue;
    for (let x = 0; x < layerImg.width; x++) {
      const nx = x + fullDx;
      if (nx < 0 || nx >= layerImg.width) continue;
      const src = (y * layerImg.width + x) * 4;
      const dst = (ny * layerImg.width + nx) * 4;
      shifted[dst] = layerImg.data[src];
      shifted[dst + 1] = layerImg.data[src + 1];
      shifted[dst + 2] = layerImg.data[src + 2];
      shifted[dst + 3] = layerImg.data[src + 3];
    }
  }
  return {
    img: { width: layerImg.width, height: layerImg.height, data: shifted },
    dxPx: fullDx,
    dyPx: fullDy,
    applied: true,
    gainRatio: Number(ratio.toFixed(3)),
    summary: `Sobel 边缘纯平移校正 (dx=${fullDx}px, dy=${fullDy}px, 增益 ${ratio.toFixed(3)})`,
  };
}

function preserveVisibleOriginalPixels(layerImg, refImg) {
  const refMatched = resizeBilinear(refImg, layerImg.width, layerImg.height);
  const out = new Uint8Array(layerImg.data);
  let lockedCount = 0;
  let inpaintedCount = 0;
  for (let p = 0; p < out.length; p += 4) {
    const a = out[p + 3];
    if (a <= 24) continue;
    const ra = refMatched.data[p + 3];
    if (ra <= 220) {
      inpaintedCount++;
      continue;
    }
    const lr = out[p], lg = out[p + 1], lb = out[p + 2];
    const rr = refMatched.data[p], rg = refMatched.data[p + 1], rb = refMatched.data[p + 2];
    const maxCh = Math.max(Math.abs(lr - rr), Math.abs(lg - rg), Math.abs(lb - rb));
    const chromaShift = Math.max(
      Math.abs(lr - lb - (rr - rb)),
      Math.abs(lr - lg - (rr - rg)),
      Math.abs(lg - lb - (rg - rb)),
    );
    if (maxCh <= 8 && chromaShift <= 6) {
      out[p] = rr;
      out[p + 1] = rg;
      out[p + 2] = rb;
      lockedCount++;
    } else if (maxCh < 14 && chromaShift <= 10) {
      const t = Math.min((14 - maxCh) / 6, (10 - chromaShift) / 4);
      out[p] = Math.round(lr * (1 - t) + rr * t);
      out[p + 1] = Math.round(lg * (1 - t) + rg * t);
      out[p + 2] = Math.round(lb * (1 - t) + rb * t);
      lockedCount++;
    } else {
      inpaintedCount++;
    }
  }
  const totalFg = Math.max(1, lockedCount + inpaintedCount);
  return {
    img: { width: layerImg.width, height: layerImg.height, data: out },
    lockedRatio: Number(((lockedCount / totalFg) * 100).toFixed(1)),
    inpaintedRatio: Number(((inpaintedCount / totalFg) * 100).toFixed(1)),
  };
}

function splitAtMidlineValley(img, minNorm = 0.34, maxNorm = 0.66) {
  const { width: w, height: h, data } = img;
  const colCounts = new Int32Array(w);
  for (let x = 0; x < w; x++) {
    let c = 0;
    for (let y = 0; y < h; y++) {
      if (data[(y * w + x) * 4 + 3] > 30) c++;
    }
    colCounts[x] = c;
  }
  const startX = Math.max(1, Math.floor(w * minNorm));
  const endX = Math.min(w - 2, Math.ceil(w * maxNorm));
  let bestX = Math.round(w * 0.5);
  let bestScore = Number.POSITIVE_INFINITY;
  for (let x = startX; x <= endX; x++) {
    const centerBias = Math.abs(x / w - 0.5) * 4;
    const score = colCounts[x] + centerBias;
    if (score < bestScore) {
      bestScore = score;
      bestX = x;
    }
  }
  const leftData = new Uint8Array(w * h * 4);
  const rightData = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      if (x < bestX) {
        leftData[p] = data[p];
        leftData[p + 1] = data[p + 1];
        leftData[p + 2] = data[p + 2];
        leftData[p + 3] = data[p + 3];
      } else {
        rightData[p] = data[p];
        rightData[p + 1] = data[p + 1];
        rightData[p + 2] = data[p + 2];
        rightData[p + 3] = data[p + 3];
      }
    }
  }
  return {
    splitXNorm: Number((bestX / w).toFixed(3)),
    viewerLeft: { width: w, height: h, data: leftData },
    viewerRight: { width: w, height: h, data: rightData },
  };
}

function measureAlphaStats(img) {
  let transparent = 0;
  let opaque = 0;
  let semi = 0;
  let borderTransparent = 0;
  let borderTotal = 0;
  const { width: w, height: h, data } = img;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const a = data[(y * w + x) * 4 + 3];
      if (a <= 10) transparent++;
      else if (a >= 245) opaque++;
      else semi++;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) {
        borderTotal++;
        if (a <= 10) borderTransparent++;
      }
    }
  }
  const total = w * h;
  return {
    width: w,
    height: h,
    fgPercent: Number((((opaque + semi) / total) * 100).toFixed(2)),
    borderTransparentPercent: Number(((borderTransparent / Math.max(1, borderTotal)) * 100).toFixed(1)),
  };
}

// ── Main Dissection Configuration ──

const MASTER_PATH = "public/assets/aistudio/casual_reference_master_e61a5723.png";
const OUT_DIR = "public/assets/casual_demo";
const MODEL = "gemini-nano-banana-3";
// Exact 1:1 squares on 1024x1536
const HEAD_CROP = { x: 0.30, y: 0.05, w: 0.38, h: 0.2533 };
const HAND_R_CROP = { x: 0.23, y: 0.16, w: 0.21, h: 0.14 }; // 215x215px centered on raised right hand + cuff
const HAND_L_CROP = { x: 0.51, y: 0.44, w: 0.21, h: 0.14 }; // 215x215px centered on lowered left hand + cuff

function buildFullServerPrompt(layerName, instruction) {
  return [
    "Role: Live2D Cubism PSD layer-separation artist.",
    `Extract ONLY the single layer "${layerName}" from Image 1.`,
    instruction,
    "Seamlessly inpaint only small occluded areas behind overlapping parts while keeping all visible pixels, lineart, and shading identical to Image 1.",
    "Lock exact framing, scale, aspect ratio, and (x, y) pixel coordinates of Image 1 (no zoom, recenter, or shift). Background: pure alpha=0 transparent RGBA outside the kept part, clean anti-aliased edges.",
  ].join("\n");
}

async function callExtractApi({ sourceDataUrl, layerName, instruction, aspectRatio, isCroppedFace }) {
  const maxAttempts = 3;
  let lastErr;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const startedAt = Date.now();
    try {
      const resp = await fetch("http://localhost:3000/api/extract-layer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: {
            protocol: "gemini",
            baseUrl: "https://generativelanguage.googleapis.com/v1beta",
            apiKey: "",
          },
          model: MODEL,
          transparentBg: true,
          backdropMode: "transparent",
          sourceImage: sourceDataUrl,
          layerName,
          instruction,
          aspectRatio,
          imageSize: "1K",
          isCroppedFace,
          useFiducialMarkers: false,
        }),
      });
      const text = await resp.text();
      const elapsedSec = Number(((Date.now() - startedAt) / 1000).toFixed(2));
      if (!resp.ok) {
        throw new Error(`[${layerName}] HTTP ${resp.status}: ${text.slice(0, 300)}`);
      }
      const json = JSON.parse(text);
      const m = json.imageDataUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (!m) throw new Error(`[${layerName}] Invalid data URL`);
      const pngBuf = Buffer.from(m[2], "base64");
      return { pngBuf, elapsedSec, autoMatteRecommended: json.autoMatteRecommended, matteMode: json.matteMode };
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts) {
        console.warn(`[RETRY ${attempt}/${maxAttempts}] ${layerName}:`, err.message);
        await new Promise((r) => setTimeout(r, 2000 * attempt));
      }
    }
  }
  throw lastErr;
}

function pngBufToDataUrl(buf) {
  return `data:image/png;base64,${buf.toString("base64")}`;
}

async function runPool(tasks, concurrency = 6) {
  const results = new Array(tasks.length);
  let next = 0;
  async function worker() {
    while (next < tasks.length) {
      const idx = next++;
      results[idx] = await tasks[idx]();
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker()));
  return results;
}

const mode = process.argv[2] || "all";

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const masterBuf = fs.readFileSync(MASTER_PATH);
  const masterImg = decodePng(masterBuf);
  const headCropImg = cropRgba(masterImg, HEAD_CROP);
  const headCropBuf = encodePng(headCropImg.width, headCropImg.height, headCropImg.data);
  fs.writeFileSync(path.join(OUT_DIR, "crop_head_reference.png"), headCropBuf);

  if (mode === "crop-check") {
    console.log("Master:", masterImg.width, "x", masterImg.height);
    console.log("Head crop saved:", headCropImg.width, "x", headCropImg.height);
    return;
  }

  const trace = {
    projectTitle: "常服银发少女（伊蕾娜风）Live2D 两阶段逐级拆层实战记录",
    createdAt: new Date().toISOString(),
    sourceAsset: "/assets/aistudio/casual_reference_master_e61a5723.png",
    sourceResolution: { width: masterImg.width, height: masterImg.height, aspectRatio: "2:3" },
    headCropRegion: HEAD_CROP,
    model: MODEL,
    pipelineConfig: {
      transparentBg: true,
      nativeRgba: true,
      thinkingLevel: "HIGH",
      imageSize: "1K",
      useFiducialMarkers: false,
      alignmentMethod: "Sobel 边缘纯平移互相关（无缩放/无畸变）",
      pixelLockMethod: "可见区域原画 RGB 无损回填（色差 ≤ 22 锁原画，≥ 42 保留补全）",
      pairedSplitMethod: "左右对称部件成对提取 + Alpha 中线低谷自动切分（角色自身视角左右手性）",
    },
    stages: [],
    layers: {},
  };

  // Reuse already-verified hair_back_full if test_back_hair.png exists
  const existingBackHairPath = path.join(OUT_DIR, "test_back_hair.png");
  const backHairInstruction =
    "Extract ONLY the long flowing silver-lavender BACK HAIR behind the head, neck, shoulders, arms, and torso, PLUS the long lower back braid tied with the dark blue ribbon on the viewer right. Smoothly inpaint the missing back hair strands behind the neck, shoulders, raised arm, and torso so it forms one continuous backdrop sheet. Remove front bangs, ahoge, face-framing cheek locks, front yellow-bow braid, face, skin, eyes, cardigan, blouse, hands, plaid skirt, legs, and shoes.";

  const stage1Specs = [
    {
      id: "parent_face_clean",
      stage: 1,
      isCoarseParent: true,
      skipPixelLock: true,
      name: "父层·无刘海裸头与五官",
      sourceLabel: "原图 1:1 头部高清裁切",
      sourceDataUrl: pngBufToDataUrl(headCropBuf),
      refImg: headCropImg,
      aspectRatio: "1:1",
      isCroppedFace: true,
      cropRegion: HEAD_CROP,
      instruction:
        "Extract ONLY the character's COMPLETE BARE HEAD, smooth pale forehead, cheeks, chin, both ears, eyebrows, violet-blue anime eyes, tiny nose, gentle closed mouth, soft cheek blush, and ONLY the short upper neck stopping cleanly right at the top of the white ruffled blouse collar (do NOT paint collarbone or chest below the collar). Completely remove ALL overlapping silver front bangs, ahoge, cheek hair locks, gold hair clip, braids, back hair, white blouse collar, necklace, and cardigan—smoothly painting clean uniform pale forehead and scalp skin underneath where hair used to sit.",
    },
    {
      id: "parent_upper_outfit",
      stage: 1,
      isCoarseParent: true,
      name: "父层·无遮挡完整上衣（开衫+衬衫+吊坠）",
      sourceLabel: "完整原图 (2:3)",
      sourceDataUrl: pngBufToDataUrl(masterBuf),
      refImg: masterImg,
      aspectRatio: "2:3",
      isCroppedFace: false,
      instruction:
        "Extract ONLY the complete upper outfit: the dark charcoal-navy cropped knitted cardigan (with its 3 round gold buttons and both full cuffed bishop sleeves in their exact original pose—right sleeve raised, left sleeve lowered), the white ruffled high-neck blouse underneath, and the thin silver necklace with small round pendant. Smoothly inpaint the small collar, lapel, and shoulder areas occluded by the front chest yellow-bow braid and the raised fingers on the viewer's left, leaving clean hollow openings at the neck collar and both wrist cuffs. Remove head, face, neck skin, all hair, both bare hands, plaid skirt, strap, legs, and shoes.",
    },
    {
      id: "parent_lower_legs",
      stage: 1,
      isCoarseParent: true,
      name: "父层·无裙遮挡完整黑丝双腿与乐福鞋",
      sourceLabel: "完整原图 (2:3)",
      sourceDataUrl: pngBufToDataUrl(masterBuf),
      refImg: masterImg,
      aspectRatio: "2:3",
      isCroppedFace: false,
      instruction:
        "Extract ONLY both legs wearing sheer dark charcoal-brown tights AND both black leather loafers with gold horsebit hardware. Smoothly reconstruct and extend the upper thighs slightly upward (about 5% canvas height above the skirt hem) in matching sheer dark tights shading so the plaid skirt can sway cleanly without gaps. Remove the plaid pleated skirt, hanging black strap, cardigan, blouse, hands, head, and all hair.",
    },
    {
      id: "outfit_plaid_skirt",
      stage: 1,
      isCoarseParent: false,
      name: "格纹百褶短裙与垂坠皮带",
      sourceLabel: "完整原图 (2:3)",
      sourceDataUrl: pngBufToDataUrl(masterBuf),
      refImg: masterImg,
      aspectRatio: "2:3",
      isCroppedFace: false,
      instruction:
        "Extract ONLY the dark charcoal-plum plaid pleated mini skirt, including its 4 round gold double-breasted waist buttons and the long dark hanging strap with gold rectangular buckle and triangular gold tip on the viewer's right. Cleanly complete the top waistband edge where slightly overlapped by the cardigan hem. Remove cardigan, white blouse, sleeves, hands, legs/tights, shoes, head, and all hair.",
    },
    {
      id: "hair_back_full",
      stage: 1,
      isCoarseParent: false,
      skipPixelLock: true,
      name: "后发主体与蓝丝带后编发",
      sourceLabel: "完整原图 (2:3)",
      sourceDataUrl: pngBufToDataUrl(masterBuf),
      refImg: masterImg,
      aspectRatio: "2:3",
      isCroppedFace: false,
      instruction: backHairInstruction,
    },
    {
      id: "hair_bangs_front",
      stage: 1,
      isCoarseParent: false,
      skipPixelLock: true,
      name: "前发主刘海、鬓角与发卡",
      sourceLabel: "完整原图 (2:3)",
      sourceDataUrl: pngBufToDataUrl(masterBuf),
      refImg: masterImg,
      aspectRatio: "2:3",
      isCroppedFace: false,
      instruction:
        "Extract ONLY the foreground silver-lavender front bangs across the forehead, the face-framing side cheek hair locks on both sides of the face, and the tiny gold hair clip on the viewer's right temple, keeping their EXACT original (x, y) vertical and horizontal coordinates at the very top of the head (do NOT shift downward or recenter). Remove the tall curved top ahoge cowlick above the crown, the slender front chest braid with yellow bow below the chin, face, eyes, skin, ears, neck, back hair behind shoulders, blue-ribbon back braid, cardigan, blouse, hands, skirt, legs, and shoes.",
    },
    {
      id: "hair_ahoge",
      stage: 1,
      isCoarseParent: false,
      skipPixelLock: true,
      name: "头顶呆毛",
      sourceLabel: "完整原图 (2:3)",
      sourceDataUrl: pngBufToDataUrl(masterBuf),
      refImg: masterImg,
      aspectRatio: "2:3",
      isCroppedFace: false,
      instruction:
        "Extract ONLY the single tall curved silver-lavender ahoge cowlick strand arching above the top of the head, tapering cleanly into a small root point. Remove all other bangs, side hair, back hair, face, clothes, and body.",
    },
  ];

  const WORKSPACE_DIR = ".atelier-workspace";
  const WORKSPACE_STATE_PATH = path.join(WORKSPACE_DIR, "workspace.json");

  function syncWorkspaceSnapshot() {
    fs.mkdirSync(WORKSPACE_DIR, { recursive: true });
    const hasFile = (id) => fs.existsSync(path.join(OUT_DIR, `${id}.png`));
    const urlFor = (id) => (hasFile(id) ? `/assets/casual_demo/${id}.png` : null);
    const statusFor = (id) => (hasFile(id) ? "done" : "pending");

    const groups = [
      {
        id: "group-parents",
        name: "00 · 粗父层 (Stage 1 去遮挡母版)",
        psdFolderName: "00_Parents",
        description: "阶段 1 生成的无遮挡母版（不参与合成与导出），作为阶段 2 细拆底图。",
        visible: false,
        expanded: false,
        isParentGroup: true,
      },
      {
        id: "group-front-hair",
        name: "01 · 前发与侧编发",
        psdFolderName: "01_Front_Hair",
        description: "头顶呆毛、前发主刘海鬓角、胸前黄蝴蝶结侧编发。",
        visible: true,
        expanded: true,
      },
      {
        id: "group-face",
        name: "02 · 面部五官 (1:1 高清裁切)",
        psdFolderName: "02_Face",
        description: "基于 parent_face_clean 1:1 局部高清裁切拆出的五官与底肤。",
        visible: true,
        expanded: true,
        useLocalCrop: true,
        cropRegion: HEAD_CROP,
        aspectRatio: "1:1",
      },
      {
        id: "group-outfit",
        name: "03 · 上装、短裙与双手",
        psdFolderName: "03_Outfit_Hands",
        description: "抬起右手、深灰蓝针织开衫、白褶皱立领衬衫、格纹百褶裙、垂落左手。",
        visible: true,
        expanded: true,
      },
      {
        id: "group-lower-body",
        name: "04 · 双腿与乐福鞋",
        psdFolderName: "04_Lower_Body",
        description: "黑色马衔扣乐福鞋与完整黑丝双腿。",
        visible: true,
        expanded: true,
      },
      {
        id: "group-back-hair",
        name: "05 · 后发主体",
        psdFolderName: "05_Back_Hair",
        description: "背后银紫长发与蓝丝带后编发。",
        visible: true,
        expanded: true,
      },
    ];

    const makeWsLayer = (cfg) => ({
      id: cfg.id,
      groupId: cfg.groupId,
      name: cfg.name,
      psdName: cfg.psdName,
      prompt: cfg.prompt || "",
      status: statusFor(cfg.id),
      imageUrl: urlFor(cfg.id),
      visible: cfg.visible ?? !cfg.isCoarseParent,
      opacity: 100,
      removeWhiteBg: false,
      matteMode: "white",
      matteThreshold: 22,
      checkedForSplit: !hasFile(cfg.id),
      isCoarseParent: Boolean(cfg.isCoarseParent),
      useLocalCrop: Boolean(cfg.useLocalCrop),
      cropRegion: cfg.useLocalCrop ? (cfg.cropRegion || HEAD_CROP) : undefined,
      aspectRatio: cfg.useLocalCrop ? "1:1" : "2:3",
      sourceLayerId: cfg.sourceLayerId,
      role: cfg.role,
      side: cfg.side || "center",
      bone: cfg.bone,
      hitZone: cfg.hitZone || "none",
      depth: cfg.depth,
      blendMode: "normal",
      deformer: cfg.deformer || { type: "none" },
      variantKind: "none",
    });

    const soft = (channel, pin_top_v, sway_gain, flutter_gain) => ({
      type: "soft_strip",
      channel,
      pin_top_v,
      sway_gain,
      flutter_gain,
    });

    const layers = [
      // 00 Parents
      makeWsLayer({ id: "parent_face_clean", groupId: "group-parents", name: "父层·无刘海裸头与五官", psdName: "Parent_Face_Clean", isCoarseParent: true, useLocalCrop: true, role: "face", bone: "head", hitZone: "head", depth: 0.35, prompt: stage1Specs[0].instruction }),
      makeWsLayer({ id: "parent_upper_outfit", groupId: "group-parents", name: "父层·无遮挡完整上衣", psdName: "Parent_Upper_Outfit", isCoarseParent: true, role: "topwear", bone: "torso", hitZone: "chest", depth: 0.5, prompt: stage1Specs[1].instruction }),
      makeWsLayer({ id: "parent_lower_legs", groupId: "group-parents", name: "父层·无裙遮挡黑丝双腿与鞋", psdName: "Parent_Lower_Legs", isCoarseParent: true, role: "leg", bone: "feet", hitZone: "thigh", depth: 0.65, prompt: stage1Specs[2].instruction }),

      // 01 Front Hair
      makeWsLayer({ id: "hair_ahoge", groupId: "group-front-hair", name: "头顶呆毛", psdName: "Hair_Ahoge", role: "front_hair", bone: "head", hitZone: "head", depth: 0.22, deformer: soft("hair_front", 0.78, 1.15, 0.9), prompt: stage1Specs.find((s) => s.id === "hair_ahoge")?.instruction }),
      makeWsLayer({ id: "hair_bangs_front", groupId: "group-front-hair", name: "前发主刘海、鬓角与发卡", psdName: "Hair_Bangs_Front", role: "front_hair", bone: "head", hitZone: "head", depth: 0.25, deformer: soft("hair_front", 0.22, 0.9, 0.7), prompt: stage1Specs.find((s) => s.id === "hair_bangs_front")?.instruction }),
      makeWsLayer({ id: "hair_braid_front_l", groupId: "group-front-hair", name: "胸前侧编发与黄色蝴蝶结", psdName: "Hair_Braid_Front_L", role: "front_hair", side: "left", bone: "head", hitZone: "chest", depth: 0.27, deformer: soft("ribbon", 0.18, 1.05, 0.85) }),

      // 02 Face Features (1:1 crop, top-to-bottom above face skin)
      makeWsLayer({ id: "eyebrow_l", groupId: "group-face", name: "角色左眉", psdName: "Eyebrow_L", useLocalCrop: true, sourceLayerId: "parent_face_clean", role: "eyebrow", side: "left", bone: "head", hitZone: "head", depth: 0.29 }),
      makeWsLayer({ id: "eyebrow_r", groupId: "group-face", name: "角色右眉", psdName: "Eyebrow_R", useLocalCrop: true, sourceLayerId: "parent_face_clean", role: "eyebrow", side: "right", bone: "head", hitZone: "head", depth: 0.29 }),
      makeWsLayer({ id: "eyelash_l", groupId: "group-face", name: "角色左眼睫毛", psdName: "Eyelash_L", useLocalCrop: true, sourceLayerId: "parent_face_clean", role: "eyelash", side: "left", bone: "head", hitZone: "head", depth: 0.30 }),
      makeWsLayer({ id: "eyelash_r", groupId: "group-face", name: "角色右眼睫毛", psdName: "Eyelash_R", useLocalCrop: true, sourceLayerId: "parent_face_clean", role: "eyelash", side: "right", bone: "head", hitZone: "head", depth: 0.30 }),
      makeWsLayer({ id: "iris_l", groupId: "group-face", name: "角色左瞳孔虹膜", psdName: "Iris_L", useLocalCrop: true, sourceLayerId: "parent_face_clean", role: "iris", side: "left", bone: "head", hitZone: "head", depth: 0.31 }),
      makeWsLayer({ id: "iris_r", groupId: "group-face", name: "角色右瞳孔虹膜", psdName: "Iris_R", useLocalCrop: true, sourceLayerId: "parent_face_clean", role: "iris", side: "right", bone: "head", hitZone: "head", depth: 0.31 }),
      makeWsLayer({ id: "sclera_l", groupId: "group-face", name: "角色左眼白", psdName: "Sclera_L", useLocalCrop: true, sourceLayerId: "parent_face_clean", role: "eyewhite", side: "left", bone: "head", hitZone: "head", depth: 0.32 }),
      makeWsLayer({ id: "sclera_r", groupId: "group-face", name: "角色右眼白", psdName: "Sclera_R", useLocalCrop: true, sourceLayerId: "parent_face_clean", role: "eyewhite", side: "right", bone: "head", hitZone: "head", depth: 0.32 }),
      makeWsLayer({ id: "face_mouth_nose", groupId: "group-face", name: "嘴巴与鼻尖", psdName: "Mouth_Nose", useLocalCrop: true, sourceLayerId: "parent_face_clean", role: "mouth", bone: "head", hitZone: "cheek", depth: 0.33 }),

      // 03 Outfit (high-neck ruffled collar wraps in front of neck; cuffs wrap cleanly over both wrists)
      makeWsLayer({ id: "outfit_cardigan", groupId: "group-outfit", name: "深灰蓝针织开衫与金扣", psdName: "Outfit_Cardigan", sourceLayerId: "parent_upper_outfit", role: "cloak", bone: "torso", hitZone: "chest", depth: 0.45, deformer: soft("cloak", 0.25, 0.55, 0.4) }),
      makeWsLayer({ id: "outfit_blouse", groupId: "group-outfit", name: "白色褶皱立领衬衫与银吊坠", psdName: "Outfit_Blouse", sourceLayerId: "parent_upper_outfit", role: "topwear", bone: "torso", hitZone: "chest", depth: 0.49 }),
      makeWsLayer({ id: "outfit_plaid_skirt", groupId: "group-outfit", name: "格纹百褶短裙与垂坠皮带", psdName: "Outfit_Plaid_Skirt", role: "skirt", bone: "waist", hitZone: "skirt", depth: 0.54, deformer: soft("skirt", 0.12, 0.95, 0.75), prompt: stage1Specs[3].instruction }),

      // 04 Face Base Skin, Hands, Legs & Shoes (neck tucks inside high-neck blouse collar; wrists tuck inside cuffs)
      makeWsLayer({ id: "face_base_skin", groupId: "group-lower-body", name: "面部纯底肤色、双耳与脖颈", psdName: "Face_Base_Skin", useLocalCrop: true, sourceLayerId: "parent_face_clean", role: "face", bone: "head", hitZone: "cheek", depth: 0.36 }),
      makeWsLayer({ id: "body_hand_r", groupId: "group-lower-body", name: "角色右手（抬起）", psdName: "Hand_R", useLocalCrop: true, cropRegion: HAND_R_CROP, role: "arm", side: "right", bone: "shoulder_r", hitZone: "hand", depth: 0.55 }),
      makeWsLayer({ id: "body_hand_l", groupId: "group-lower-body", name: "角色左手（垂落）", psdName: "Hand_L", useLocalCrop: true, cropRegion: HAND_L_CROP, role: "arm", side: "left", bone: "shoulder_l", hitZone: "hand", depth: 0.56 }),
      makeWsLayer({ id: "footwear_loafers", groupId: "group-lower-body", name: "黑色马衔扣乐福鞋", psdName: "Footwear_Loafers", sourceLayerId: "parent_lower_legs", role: "footwear", bone: "feet", hitZone: "foot", depth: 0.62 }),
      makeWsLayer({ id: "body_legs_tights", groupId: "group-lower-body", name: "黑丝双腿主体", psdName: "Body_Legs_Tights", sourceLayerId: "parent_lower_legs", role: "leg", bone: "feet", hitZone: "thigh", depth: 0.66 }),

      // 05 Back Hair
      makeWsLayer({ id: "hair_back_full", groupId: "group-back-hair", name: "后发主体与蓝丝带后编发", psdName: "Hair_Back_Full", role: "back_hair", bone: "head", hitZone: "head", depth: 0.85, deformer: soft("hair_back", 0.22, 1.15, 0.85), prompt: backHairInstruction }),
    ];

    // Attach detailed prompts from trace if available
    for (const l of layers) {
      if (!l.prompt && trace.layers[l.id]?.instruction) {
        l.prompt = trace.layers[l.id].instruction;
      }
    }

    const snapshot = {
      activeTab: "split",
      sourceImageUrl: "/assets/aistudio/casual_reference_master_e61a5723.png",
      canvasSize: { width: masterImg.width, height: masterImg.height },
      groups,
      layers,
      selectedLayerId: "hair_bangs_front",
      candidates: [],
      selectedCandidateId: null,
      attachedAssetIds: [],
      generateForm: {
        kit: null,
        enabledKitRefIds: [],
        eyeStyleText: "",
        hairColorText: "",
        artStyleText: "",
        bodyFrameText: "",
        poseMode: "live2d_safe",
        poseId: "natural_stand",
        poseText: "",
        hairstyleId: "__custom__",
        hairstyleText: "",
        outfitId: "__custom__",
        outfitText: "",
        bottomFootwearText: "",
        enabledAccessoryIds: [],
        rolledAccessoryText: "",
        expressionText: "",
        prompt: "",
        manualFinalPrompt: null,
        appendLive2dSpec: true,
        aspectRatio: "2:3",
        rollCount: 1,
      },
      copilotMessages: [],
      savedAt: Date.now(),
    };

    const tmpPath = `${WORKSPACE_STATE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2), "utf8");
    fs.renameSync(tmpPath, WORKSPACE_STATE_PATH);
  }

  console.log("=== Running Stage 1 (resume-aware, 6 parallel nano-banana-3 calls) ===");
  const stage1Outputs = {};

  await runPool(
    stage1Specs.map((spec) => async () => {
      const outPath = path.join(OUT_DIR, `${spec.id}.png`);
      if (fs.existsSync(outPath)) {
        const finalBuf = fs.readFileSync(outPath);
        const decoded = decodePng(finalBuf);
        const stats = measureAlphaStats(decoded);
        stage1Outputs[spec.id] = { buf: finalBuf, img: decoded };
        trace.layers[spec.id] = {
          id: spec.id,
          stage: 1,
          isCoarseParent: spec.isCoarseParent,
          name: spec.name,
          file: `/assets/casual_demo/${spec.id}.png`,
          sourceLabel: spec.sourceLabel,
          aspectRatio: spec.aspectRatio,
          useLocalCrop: Boolean(spec.cropRegion),
          cropRegion: spec.cropRegion,
          instruction: spec.instruction,
          fullPrompt: buildFullServerPrompt(spec.name, spec.instruction),
          elapsedSec: 0,
          resumedFromCache: true,
          alphaStats: stats,
        };
        console.log(`[RESUME S1] ${spec.id} reused from disk (${stats.width}x${stats.height}, fg=${stats.fgPercent}%)`);
        return;
      }

      console.log("[START S1]", spec.id);
      const res = await callExtractApi({
        sourceDataUrl: spec.sourceDataUrl,
        layerName: spec.name,
        instruction: spec.instruction,
        aspectRatio: spec.aspectRatio,
        isCroppedFace: spec.isCroppedFace,
      });
      const decoded = decodePng(res.pngBuf);
      const aligned = alignBySobelEdgeCorrelation(decoded, spec.refImg);
      const locked =
        spec.skipPixelLock || spec.isCoarseParent
          ? { img: aligned.img, lockedRatio: 0, inpaintedRatio: 100 }
          : preserveVisibleOriginalPixels(aligned.img, spec.refImg);
      const finalBuf = encodePng(locked.img.width, locked.img.height, locked.img.data);
      fs.writeFileSync(outPath, finalBuf);
      const stats = measureAlphaStats(locked.img);
      stage1Outputs[spec.id] = { buf: finalBuf, img: locked.img };
      trace.layers[spec.id] = {
        id: spec.id,
        stage: 1,
        isCoarseParent: spec.isCoarseParent,
        name: spec.name,
        file: `/assets/casual_demo/${spec.id}.png`,
        sourceLabel: spec.sourceLabel,
        aspectRatio: spec.aspectRatio,
        useLocalCrop: Boolean(spec.cropRegion),
        cropRegion: spec.cropRegion,
        instruction: spec.instruction,
        fullPrompt: buildFullServerPrompt(spec.name, spec.instruction),
        elapsedSec: res.elapsedSec,
        alphaStats: stats,
        alignment: { dxPx: aligned.dxPx, dyPx: aligned.dyPx, summary: aligned.summary },
        pixelLock: { lockedPercent: locked.lockedRatio, inpaintedPercent: locked.inpaintedRatio },
      };
      syncWorkspaceSnapshot();
      console.log(`[DONE S1] ${spec.id} (${res.elapsedSec}s): ${aligned.summary} | lock=${locked.lockedRatio}%`);
    }),
    6,
  );

  // Sync Stage 1 + already-existing Stage 2 layers right away
  syncWorkspaceSnapshot();

  // Prepare Stage 2 parent sources composited cleanly over solid white (matching browser renderParentLayerAsSource!)
  function compositeOverWhite(img) {
    const out = new Uint8Array(img.width * img.height * 4);
    for (let p = 0; p < out.length; p += 4) {
      const a = img.data[p + 3] / 255;
      out[p] = Math.round(img.data[p] * a + 255 * (1 - a));
      out[p + 1] = Math.round(img.data[p + 1] * a + 255 * (1 - a));
      out[p + 2] = Math.round(img.data[p + 2] * a + 255 * (1 - a));
      out[p + 3] = 255;
    }
    return { width: img.width, height: img.height, data: out };
  }

  const faceParentWhite = compositeOverWhite(stage1Outputs.parent_face_clean.img);
  const faceParentDataUrl = pngBufToDataUrl(encodePng(faceParentWhite.width, faceParentWhite.height, faceParentWhite.data));

  const upperParentWhite = compositeOverWhite(stage1Outputs.parent_upper_outfit.img);
  const upperParentDataUrl = pngBufToDataUrl(encodePng(upperParentWhite.width, upperParentWhite.height, upperParentWhite.data));

  const legsParentWhite = compositeOverWhite(stage1Outputs.parent_lower_legs.img);
  const legsParentDataUrl = pngBufToDataUrl(encodePng(legsParentWhite.width, legsParentWhite.height, legsParentWhite.data));

  const stage2Specs = [
    // Face fine peeling (1:1 from parent_face_clean!)
    {
      id: "face_base_skin",
      skipPixelLock: true,
      name: "面部纯底肤色、双耳与脖颈",
      sourceLayerId: "parent_face_clean",
      sourceLabel: "Stage 1 父层 · parent_face_clean (1:1 无刘海裸头)",
      sourceDataUrl: faceParentDataUrl,
      refImg: faceParentWhite,
      aspectRatio: "1:1",
      isCroppedFace: true,
      cropRegion: HEAD_CROP,
      instruction:
        "Extract ONLY the smooth bare anime head, forehead, cheeks, chin, both ears, soft cheek blush, and ONLY the short upper neck ending cleanly where the white ruffled blouse collar starts (do NOT paint chest or shoulders below the neck). Completely REMOVE both eyebrows, both eyes (eyelashes, irises, pupils, sclera, highlights), nose, and mouth—smoothly painting clean uniform anime skin across the eye sockets and mouth area.",
    },
    {
      id: "face_eyebrows_pair",
      name: "左右眉毛（成对提取）",
      pairedSplit: { viewerLeftId: "eyebrow_r", viewerLeftName: "角色右眉", viewerRightId: "eyebrow_l", viewerRightName: "角色左眉" },
      sourceLayerId: "parent_face_clean",
      sourceLabel: "Stage 1 父层 · parent_face_clean (1:1 无刘海裸头)",
      sourceDataUrl: faceParentDataUrl,
      refImg: faceParentWhite,
      aspectRatio: "1:1",
      isCroppedFace: true,
      cropRegion: HEAD_CROP,
      instruction:
        "Extract ONLY BOTH the LEFT and RIGHT thin delicate anime eyebrows TOGETHER in exact original pixel positions. Remove all eyes, eyelashes, irises, sclera, skin, ears, blush, nose, mouth, and neck.",
    },
    {
      id: "face_eyelashes_pair",
      name: "左右眼眶与睫毛（成对提取）",
      pairedSplit: { viewerLeftId: "eyelash_r", viewerLeftName: "角色右眼睫毛", viewerRightId: "eyelash_l", viewerRightName: "角色左眼睫毛" },
      sourceLayerId: "parent_face_clean",
      sourceLabel: "Stage 1 父层 · parent_face_clean (1:1 无刘海裸头)",
      sourceDataUrl: faceParentDataUrl,
      refImg: faceParentWhite,
      aspectRatio: "1:1",
      isCroppedFace: true,
      cropRegion: HEAD_CROP,
      instruction:
        "Extract ONLY BOTH the LEFT and RIGHT complete upper eyelashes, thin lower lash lines, and fine double-eyelid crease lines TOGETHER. Remove irises, pupils, eye whites/sclera, catchlights, eyebrows, skin, ears, nose, mouth, and neck.",
    },
    {
      id: "face_irises_pair",
      skipPixelLock: true,
      name: "左右虹膜瞳孔与高光（成对提取）",
      pairedSplit: { viewerLeftId: "iris_r", viewerLeftName: "角色右瞳孔虹膜", viewerRightId: "iris_l", viewerRightName: "角色左瞳孔虹膜" },
      sourceLayerId: "parent_face_clean",
      sourceLabel: "Stage 1 父层 · parent_face_clean (1:1 无刘海裸头)",
      sourceDataUrl: faceParentDataUrl,
      refImg: faceParentWhite,
      aspectRatio: "1:1",
      isCroppedFace: true,
      cropRegion: HEAD_CROP,
      instruction:
        "Extract ONLY BOTH the LEFT and RIGHT complete violet-blue anime irises, dark pupils, and bright white catchlight highlights TOGETHER in their EXACT original pixel positions, gently completing the top iris edge behind the upper eyelash. Remove eyelashes, eyelid creases, sclera/eye-whites, eyebrows, skin, ears, nose, and mouth.",
    },
    {
      id: "face_sclera_pair",
      skipPixelLock: true,
      name: "左右眼白（成对提取）",
      pairedSplit: { viewerLeftId: "sclera_r", viewerLeftName: "角色右眼白", viewerRightId: "sclera_l", viewerRightName: "角色左眼白" },
      sourceLayerId: "parent_face_clean",
      sourceLabel: "Stage 1 父层 · parent_face_clean (1:1 无刘海裸头)",
      sourceDataUrl: faceParentDataUrl,
      refImg: faceParentWhite,
      aspectRatio: "1:1",
      isCroppedFace: true,
      cropRegion: HEAD_CROP,
      instruction:
        "Extract ONLY BOTH the LEFT and RIGHT complete almond-shaped eye-white / sclera shapes TOGETHER in their EXACT original pixel positions, smoothly filling clean soft off-white with subtle top lid shadow behind where the irises sit. Remove irises, pupils, highlights, eyelashes, eyebrows, skin, ears, nose, and mouth.",
    },
    {
      id: "face_mouth_nose",
      name: "嘴巴与鼻尖",
      sourceLayerId: "parent_face_clean",
      sourceLabel: "Stage 1 父层 · parent_face_clean (1:1 无刘海裸头)",
      sourceDataUrl: faceParentDataUrl,
      refImg: faceParentWhite,
      aspectRatio: "1:1",
      isCroppedFace: true,
      cropRegion: HEAD_CROP,
      instruction:
        "Extract ONLY the delicate small closed mouth line AND the tiny nose dot/shadow in their exact original pixel positions. Remove all skin, cheeks, blush, eyes, eyebrows, ears, and neck.",
    },

    // Upper outfit fine peeling (2:3 from parent_upper_outfit!)
    {
      id: "outfit_cardigan",
      name: "深灰蓝针织开衫与金扣",
      sourceLayerId: "parent_upper_outfit",
      sourceLabel: "Stage 1 父层 · parent_upper_outfit (无前发与手指遮挡)",
      sourceDataUrl: upperParentDataUrl,
      refImg: upperParentWhite,
      aspectRatio: "2:3",
      isCroppedFace: false,
      instruction:
        "Extract ONLY the dark charcoal-navy cropped knitted cardigan, including its 3 round gold buttons, ribbed front placket, ribbed hem, and both full puffy cuffed sleeves. Completely remove the white ruffled high-neck blouse and silver pendant necklace inside the open front, leaving pure transparent space inside the open chest V-area and collar.",
    },
    {
      id: "outfit_blouse",
      name: "白色褶皱立领衬衫与银吊坠",
      sourceLayerId: "parent_upper_outfit",
      sourceLabel: "Stage 1 父层 · parent_upper_outfit (无前发与手指遮挡)",
      sourceDataUrl: upperParentDataUrl,
      refImg: upperParentWhite,
      aspectRatio: "2:3",
      isCroppedFace: false,
      instruction:
        "Extract ONLY the white ruffled high-neck blouse and the thin silver necklace with small round pendant. Smoothly extend the left and right sides of the white blouse torso slightly outward (about 3% width behind where the cardigan lapels sat) so chest breathing never exposes gaps. Completely remove the dark charcoal-navy cardigan, gold cardigan buttons, and both dark cardigan sleeves.",
    },

    // Lower body fine peeling (2:3 from parent_lower_legs!)
    {
      id: "body_legs_tights",
      skipPixelLock: true,
      name: "黑丝双腿主体",
      sourceLayerId: "parent_lower_legs",
      sourceLabel: "完整原图 (2:3) — 去格纹裙与去鞋精拆",
      sourceDataUrl: pngBufToDataUrl(masterBuf),
      refImg: masterImg,
      aspectRatio: "2:3",
      isCroppedFace: false,
      instruction:
        "Extract ONLY both legs wearing completely smooth, solid, unpatterned sheer dark charcoal-brown pantyhose/tights from a clean hip/pelvis top band all the way down through the thighs, knees, calves, ankles, and dark tights-covered feet/toes. CRITICAL: Completely remove the plaid pleated skirt, belt strap, gold buttons, and EVERY trace of plaid/checkered grid squares or pleat shadows on the upper thighs and hips—paint 100% smooth, uniform, unpatterned sheer dark charcoal-brown nylon across the hips and upper thighs seamlessly matching the smooth anime shading of the lower thighs and knees. Keep the EXACT same rich dark charcoal-brown sheer tights color continuously across the ankles and insteps/feet (NEVER turn the insteps into pale bare skin or light gray). Completely remove both black leather loafers, gold buckles, cardigan, blouse, hands, head, and all hair.",
    },
    {
      id: "footwear_loafers",
      name: "黑色马衔扣乐福鞋",
      sourceLayerId: "parent_lower_legs",
      sourceLabel: "Stage 1 父层 · parent_lower_legs (无裙子遮挡)",
      sourceDataUrl: legsParentDataUrl,
      refImg: legsParentWhite,
      aspectRatio: "2:3",
      isCroppedFace: false,
      instruction:
        "Extract ONLY both black leather loafers with gold horsebit buckles in exact original pixel positions, with clean hollow ankle openings. Completely remove the legs and sheer dark tights above the shoe openings.",
    },

    // Independent foreground accents & individual 1:1 high-res cropped hands (from master!)
    {
      id: "hair_braid_front_l",
      name: "胸前侧编发与黄色蝴蝶结",
      sourceLabel: "完整原图 (2:3)",
      sourceDataUrl: pngBufToDataUrl(masterBuf),
      refImg: masterImg,
      aspectRatio: "2:3",
      isCroppedFace: false,
      instruction:
        "Extract ONLY the slender silver-lavender front chest braid with its small yellow bow and loose curly tail resting over the viewer's right shoulder/collarbone. Remove the bangs, ahoge, side cheek locks, back hair, blue-ribbon back braid, face, skin, cardigan, blouse, skirt, hands, legs, and shoes.",
    },
    {
      id: "body_hand_r",
      skipPixelLock: true,
      name: "角色右手（抬起）",
      sourceLabel: "原图 1:1 右手高清裁切",
      sourceDataUrl: pngBufToDataUrl(encodePng(cropRgba(masterImg, HAND_R_CROP).width, cropRgba(masterImg, HAND_R_CROP).height, compositeOverWhite(cropRgba(masterImg, HAND_R_CROP)).data)),
      refImg: compositeOverWhite(cropRgba(masterImg, HAND_R_CROP)),
      aspectRatio: "1:1",
      isCroppedFace: true,
      cropRegion: HAND_R_CROP,
      instruction:
        "Extract ONLY the single raised pale anime right hand with all 5 delicate fingers and a tiny 2% wrist stub tucked into the cuff, keeping EVERY finger tip, knuckle, angle, and (x, y) pixel coordinate 100% IDENTICAL to Image 1 (do NOT shift, rotate, scale, or redraw the fingers). Strictly remove the dark charcoal knitted cardigan cuff/sleeve, silver hair strands, white blouse, and background.",
    },
    {
      id: "body_hand_l",
      skipPixelLock: true,
      name: "角色左手（垂落）",
      sourceLabel: "原图 1:1 左手高清裁切",
      sourceDataUrl: pngBufToDataUrl(encodePng(cropRgba(masterImg, HAND_L_CROP).width, cropRgba(masterImg, HAND_L_CROP).height, compositeOverWhite(cropRgba(masterImg, HAND_L_CROP)).data)),
      refImg: compositeOverWhite(cropRgba(masterImg, HAND_L_CROP)),
      aspectRatio: "1:1",
      isCroppedFace: true,
      cropRegion: HAND_L_CROP,
      instruction:
        "Extract ONLY the single lowered pale anime left hand with all delicate fingers and a tiny 2% wrist stub tucked into the cuff, keeping EVERY finger tip, angle, and (x, y) pixel coordinate 100% IDENTICAL to Image 1 (do NOT shift, rotate, scale, or redraw the fingers). Strictly remove the dark charcoal cardigan cuff/sleeve, plaid pleated skirt, hanging strap, and background.",
    },
  ];

  console.log(`=== Running Stage 2 (resume-aware, ${stage2Specs.length} specs, concurrency=6) ===`);
  await runPool(
    stage2Specs.map((spec) => async () => {
      if (spec.pairedSplit) {
        const leftPath = path.join(OUT_DIR, `${spec.pairedSplit.viewerLeftId}.png`);
        const rightPath = path.join(OUT_DIR, `${spec.pairedSplit.viewerRightId}.png`);
        if (fs.existsSync(leftPath) && fs.existsSync(rightPath)) {
          const leftImg = decodePng(fs.readFileSync(leftPath));
          const rightImg = decodePng(fs.readFileSync(rightPath));
          const commonMeta = {
            stage: 2,
            sourceLayerId: spec.sourceLayerId,
            sourceLabel: spec.sourceLabel,
            aspectRatio: spec.aspectRatio,
            useLocalCrop: Boolean(spec.cropRegion),
            cropRegion: spec.cropRegion,
            instruction: spec.instruction,
            fullPrompt: buildFullServerPrompt(spec.name, spec.instruction),
            elapsedSec: 0,
            resumedFromCache: true,
          };
          trace.layers[spec.pairedSplit.viewerLeftId] = {
            ...commonMeta,
            id: spec.pairedSplit.viewerLeftId,
            name: spec.pairedSplit.viewerLeftName,
            file: `/assets/casual_demo/${spec.pairedSplit.viewerLeftId}.png`,
            alphaStats: measureAlphaStats(leftImg),
          };
          trace.layers[spec.pairedSplit.viewerRightId] = {
            ...commonMeta,
            id: spec.pairedSplit.viewerRightId,
            name: spec.pairedSplit.viewerRightName,
            file: `/assets/casual_demo/${spec.pairedSplit.viewerRightId}.png`,
            alphaStats: measureAlphaStats(rightImg),
          };
          console.log(`[RESUME S2 PAIR] ${spec.id} reused from disk`);
          return;
        }
      } else {
        const outPath = path.join(OUT_DIR, `${spec.id}.png`);
        if (fs.existsSync(outPath)) {
          const decoded = decodePng(fs.readFileSync(outPath));
          trace.layers[spec.id] = {
            id: spec.id,
            stage: 2,
            sourceLayerId: spec.sourceLayerId,
            name: spec.name,
            file: `/assets/casual_demo/${spec.id}.png`,
            sourceLabel: spec.sourceLabel,
            aspectRatio: spec.aspectRatio,
            useLocalCrop: Boolean(spec.cropRegion),
            cropRegion: spec.cropRegion,
            instruction: spec.instruction,
            fullPrompt: buildFullServerPrompt(spec.name, spec.instruction),
            elapsedSec: 0,
            resumedFromCache: true,
            alphaStats: measureAlphaStats(decoded),
          };
          console.log(`[RESUME S2] ${spec.id} reused from disk`);
          return;
        }
      }

      console.log("[START S2]", spec.id);
      const res = await callExtractApi({
        sourceDataUrl: spec.sourceDataUrl,
        layerName: spec.name,
        instruction: spec.instruction,
        aspectRatio: spec.aspectRatio,
        isCroppedFace: spec.isCroppedFace,
      });
      const decoded = decodePng(res.pngBuf);
      const aligned = alignBySobelEdgeCorrelation(decoded, spec.refImg);
      const locked = spec.skipPixelLock
        ? { img: aligned.img, lockedRatio: 0, inpaintedRatio: 100 }
        : preserveVisibleOriginalPixels(aligned.img, spec.refImg);

      if (spec.pairedSplit) {
        const split = splitAtMidlineValley(locked.img);
        const leftBuf = encodePng(split.viewerLeft.width, split.viewerLeft.height, split.viewerLeft.data);
        const rightBuf = encodePng(split.viewerRight.width, split.viewerRight.height, split.viewerRight.data);
        fs.writeFileSync(path.join(OUT_DIR, `${spec.pairedSplit.viewerLeftId}.png`), leftBuf);
        fs.writeFileSync(path.join(OUT_DIR, `${spec.pairedSplit.viewerRightId}.png`), rightBuf);

        const commonMeta = {
          stage: 2,
          sourceLayerId: spec.sourceLayerId,
          sourceLabel: spec.sourceLabel,
          aspectRatio: spec.aspectRatio,
          useLocalCrop: Boolean(spec.cropRegion),
          cropRegion: spec.cropRegion,
          instruction: spec.instruction,
          fullPrompt: buildFullServerPrompt(spec.name, spec.instruction),
          elapsedSec: res.elapsedSec,
          alignment: { dxPx: aligned.dxPx, dyPx: aligned.dyPx, summary: aligned.summary },
          pixelLock: { lockedPercent: locked.lockedRatio, inpaintedPercent: locked.inpaintedRatio },
          pairedSplit: {
            pairName: spec.name,
            splitXNorm: split.splitXNorm,
            note: `成对提取后沿 x=${Math.round(split.splitXNorm * 100)}% 中线低谷自动切分（画面左半=角色右侧，画面右半=角色左侧）`,
          },
        };

        trace.layers[spec.pairedSplit.viewerLeftId] = {
          ...commonMeta,
          id: spec.pairedSplit.viewerLeftId,
          name: spec.pairedSplit.viewerLeftName,
          file: `/assets/casual_demo/${spec.pairedSplit.viewerLeftId}.png`,
          alphaStats: measureAlphaStats(split.viewerLeft),
        };
        trace.layers[spec.pairedSplit.viewerRightId] = {
          ...commonMeta,
          id: spec.pairedSplit.viewerRightId,
          name: spec.pairedSplit.viewerRightName,
          file: `/assets/casual_demo/${spec.pairedSplit.viewerRightId}.png`,
          alphaStats: measureAlphaStats(split.viewerRight),
        };
        syncWorkspaceSnapshot();
        console.log(
          `[DONE S2 PAIR] ${spec.id} -> ${spec.pairedSplit.viewerLeftId} + ${spec.pairedSplit.viewerRightId} (${res.elapsedSec}s, splitX=${Math.round(split.splitXNorm * 100)}%)`,
        );
      } else {
        const finalBuf = encodePng(locked.img.width, locked.img.height, locked.img.data);
        fs.writeFileSync(path.join(OUT_DIR, `${spec.id}.png`), finalBuf);
        const stats = measureAlphaStats(locked.img);
        trace.layers[spec.id] = {
          id: spec.id,
          stage: 2,
          sourceLayerId: spec.sourceLayerId,
          name: spec.name,
          file: `/assets/casual_demo/${spec.id}.png`,
          sourceLabel: spec.sourceLabel,
          aspectRatio: spec.aspectRatio,
          useLocalCrop: Boolean(spec.cropRegion),
          cropRegion: spec.cropRegion,
          instruction: spec.instruction,
          fullPrompt: buildFullServerPrompt(spec.name, spec.instruction),
          elapsedSec: res.elapsedSec,
          alphaStats: stats,
          alignment: { dxPx: aligned.dxPx, dyPx: aligned.dyPx, summary: aligned.summary },
          pixelLock: { lockedPercent: locked.lockedRatio, inpaintedPercent: locked.inpaintedRatio },
        };
        syncWorkspaceSnapshot();
        console.log(`[DONE S2] ${spec.id} (${res.elapsedSec}s): ${aligned.summary} | lock=${locked.lockedRatio}%`);
      }
    }),
    6,
  );

  trace.stages = [
    {
      stage: 0,
      title: "阶段 0 · 原图体检、头部 1:1 高清裁切框标定与两阶段拆层规划",
      summary:
        "原图分辨率 1024×1536 (2:3)，采用全流程 gemini-nano-banana-3 原生 RGBA 透明底管线；面部五官锁定 1:1 局部高清裁切框 {x:30%, y:5%, w:38%, h:25.33%}（389×389px），避免全身缩图导致睫毛/瞳孔发糊。",
    },
    {
      stage: 1,
      title: "阶段 1 · 粗父层去遮挡剥离 + 独立外层（7 次 nano-banana-3 调用）",
      summary:
        "先生成 3 个无遮挡父层（parent_face_clean 无刘海裸头、parent_upper_outfit 无前发与手指遮挡上衣、parent_lower_legs 无裙遮挡完整黑丝双腿与鞋），并同步拆出后发、格纹百褶裙、前发主刘海与呆毛。",
    },
    {
      stage: 2,
      title: "阶段 2 · 从 Stage 1 父层逐级细拆 + 左右成对提取中线切分（12 次调用 → 17 个终层）",
      summary:
        "面部 10 层全部从 parent_face_clean 1:1 高清剥离（眉毛/睫毛/虹膜/眼白均成对提取后沿中线 Alpha 低谷切分，杜绝大小眼与视线偏移）；开衫与衬衫从 parent_upper_outfit 剥离；双腿与乐福鞋从 parent_lower_legs 剥离；每层均经 Sobel 边缘纯平移对齐 + 可见像素原画无损回填。",
    },
  ];

  // Clean up temp test file
  if (fs.existsSync(existingBackHairPath)) {
    fs.unlinkSync(existingBackHairPath);
  }

  fs.writeFileSync(path.join(OUT_DIR, "pipeline_trace.json"), JSON.stringify(trace, null, 2), "utf8");
  syncWorkspaceSnapshot();
  console.log("=== ALL DONE! Total layers recorded:", Object.keys(trace.layers).length, "===");
}

main().catch((err) => {
  console.error("FATAL:", err);
  process.exit(1);
});
