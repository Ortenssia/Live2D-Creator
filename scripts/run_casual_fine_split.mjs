import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

// ── Minimal Pure-Node PNG Codec (8-bit RGB / RGBA, all 5 PNG filters) ──
const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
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
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}
function decodePng(buf) {
  if (!buf.subarray(0, 8).equals(PNG_SIG)) throw new Error("Invalid PNG signature");
  let pos = 8, width = 0, height = 0, bitDepth = 0, colorType = 0;
  const idat = [];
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
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
  }
  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) {
    throw new Error(`Unsupported PNG format: bitDepth=${bitDepth}, colorType=${colorType}`);
  }
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idat));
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
  if (bpp === 4) rgba.set(recon);
  else {
    for (let i = 0, j = 0; i < recon.length; i += 3, j += 4) {
      rgba[j] = recon[i]; rgba[j + 1] = recon[i + 1]; rgba[j + 2] = recon[i + 2]; rgba[j + 3] = 255;
    }
  }
  return { width, height, data: rgba };
}
function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const out = y * (stride + 1);
    raw[out] = 0;
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), out + 1);
  }
  return Buffer.concat([
    PNG_SIG,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
}

function cropRgba(img, region) {
  const sx = Math.max(0, Math.round(region.x * img.width));
  const sy = Math.max(0, Math.round(region.y * img.height));
  const cw = Math.max(1, Math.min(img.width - sx, Math.round(region.w * img.width)));
  const ch = Math.max(1, Math.min(img.height - sy, Math.round(region.h * img.height)));
  const out = new Uint8Array(cw * ch * 4);
  for (let y = 0; y < ch; y++) {
    const srcOff = ((sy + y) * img.width + sx) * 4;
    out.set(img.data.subarray(srcOff, srcOff + cw * 4), y * cw * 4);
  }
  return { width: cw, height: ch, data: out };
}

function compositeOverWhite(img) {
  const out = new Uint8Array(img.width * img.height * 4);
  for (let i = 0; i < img.data.length; i += 4) {
    const a = img.data[i + 3] / 255;
    out[i] = Math.round(img.data[i] * a + 255 * (1 - a));
    out[i + 1] = Math.round(img.data[i + 1] * a + 255 * (1 - a));
    out[i + 2] = Math.round(img.data[i + 2] * a + 255 * (1 - a));
    out[i + 3] = 255;
  }
  return { width: img.width, height: img.height, data: out };
}

function resizeRgba(img, targetW, targetH) {
  if (img.width === targetW && img.height === targetH) return img;
  const out = new Uint8Array(targetW * targetH * 4);
  for (let y = 0; y < targetH; y++) {
    const sy = ((y + 0.5) * img.height) / targetH - 0.5;
    const y0 = Math.max(0, Math.floor(sy));
    const y1 = Math.min(img.height - 1, y0 + 1);
    const fy = Math.max(0, sy - y0);
    for (let x = 0; x < targetW; x++) {
      const sx = ((x + 0.5) * img.width) / targetW - 0.5;
      const x0 = Math.max(0, Math.floor(sx));
      const x1 = Math.min(img.width - 1, x0 + 1);
      const fx = Math.max(0, sx - x0);
      const i00 = (y0 * img.width + x0) * 4;
      const i10 = (y0 * img.width + x1) * 4;
      const i01 = (y1 * img.width + x0) * 4;
      const i11 = (y1 * img.width + x1) * 4;
      const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
      const dst = (y * targetW + x) * 4;
      for (let c = 0; c < 4; c++) {
        out[dst + c] = Math.round(
          img.data[i00 + c] * w00 + img.data[i10 + c] * w10 + img.data[i01 + c] * w01 + img.data[i11 + c] * w11,
        );
      }
    }
  }
  return { width: targetW, height: targetH, data: out };
}

function shiftRgba(img, dx, dy) {
  if (dx === 0 && dy === 0) return img;
  const out = new Uint8Array(img.width * img.height * 4);
  for (let y = 0; y < img.height; y++) {
    const ny = y + dy;
    if (ny < 0 || ny >= img.height) continue;
    for (let x = 0; x < img.width; x++) {
      const nx = x + dx;
      if (nx < 0 || nx >= img.width) continue;
      const src = (y * img.width + x) * 4;
      const dst = (ny * img.width + nx) * 4;
      out[dst] = img.data[src];
      out[dst + 1] = img.data[src + 1];
      out[dst + 2] = img.data[src + 2];
      out[dst + 3] = img.data[src + 3];
    }
  }
  return { width: img.width, height: img.height, data: out };
}

function computeSobelGrid(rgba, w, h, maskedByAlpha) {
  const gray = new Float32Array(w * h);
  for (let i = 0, p = 0; i < w * h; i++, p += 4) {
    const a = rgba[p + 3] / 255;
    gray[i] = (0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]) * a + 255 * (1 - a);
  }
  const grad = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (maskedByAlpha && rgba[i * 4 + 3] < 40) continue;
      const gx =
        -gray[i - w - 1] + gray[i - w + 1] - 2 * gray[i - 1] + 2 * gray[i + 1] - gray[i + w - 1] + gray[i + w + 1];
      const gy =
        -gray[i - w - 1] - 2 * gray[i - w] - gray[i - w + 1] + gray[i + w - 1] + 2 * gray[i + w] + gray[i + w + 1];
      grad[i] = Math.min(255, Math.hypot(gx, gy) * 0.25);
    }
  }
  return grad;
}

function alignLayerByEdgeCorrelation(layerImg, refImg) {
  const W = layerImg.width, H = layerImg.height;
  const maxDim = 256;
  const scale = Math.min(1, maxDim / Math.max(W, H));
  const gw = Math.max(48, Math.round(W * scale));
  const gh = Math.max(48, Math.round(H * scale));
  const lSmall = resizeRgba(layerImg, gw, gh);
  const rSmall = resizeRgba(refImg, gw, gh);
  const lGrad = computeSobelGrid(lSmall.data, gw, gh, true);
  const rGrad = computeSobelGrid(rSmall.data, gw, gh, false);

  const points = [];
  for (let y = 2; y < gh - 2; y++) {
    for (let x = 2; x < gw - 2; x++) {
      const i = y * gw + x;
      if (lGrad[i] > 14 && lSmall.data[i * 4 + 3] > 60) {
        points.push({ x, y, v: lGrad[i], r: lSmall.data[i * 4], g: lSmall.data[i * 4 + 1], b: lSmall.data[i * 4 + 2] });
      }
    }
  }
  if (points.length < 30) {
    return { img: layerImg, dx: 0, dy: 0, note: "边缘样本较少，保留原位" };
  }

  let lNormSq = 0;
  for (const pt of points) lNormSq += pt.v * pt.v;
  const lNorm = Math.sqrt(lNormSq) || 1;
  const maxShift = Math.max(6, Math.round(Math.min(gw, gh) * 0.065));
  const maxShiftSq = maxShift * maxShift;

  const evalOffset = (dx, dy) => {
    let dot = 0, rNormSq = 0, colorMatch = 0;
    for (const pt of points) {
      const rx = pt.x + dx, ry = pt.y + dy;
      if (rx < 1 || rx >= gw - 1 || ry < 1 || ry >= gh - 1) continue;
      const ri = ry * gw + rx;
      const rg = rGrad[ri];
      const p4 = ri * 4;
      const cDist = Math.abs(pt.r - rSmall.data[p4]) + Math.abs(pt.g - rSmall.data[p4 + 1]) + Math.abs(pt.b - rSmall.data[p4 + 2]);
      const cWeight = cDist < 65 ? 1.0 : cDist < 140 ? 0.35 : 0.0;
      dot += pt.v * rg * cWeight;
      rNormSq += rg * rg;
      if (cDist < 75) colorMatch++;
    }
    const ncc = dot / (lNorm * (Math.sqrt(rNormSq) || 1));
    const matchFrac = colorMatch / points.length;
    const distPenalty = 1 - 0.08 * ((dx * dx + dy * dy) / maxShiftSq);
    return ncc * (0.45 + 0.55 * matchFrac) * distPenalty;
  };

  const zeroScore = evalOffset(0, 0);
  let bestDx = 0, bestDy = 0, bestScore = zeroScore;
  for (let dy = -maxShift; dy <= maxShift; dy += 2) {
    for (let dx = -maxShift; dx <= maxShift; dx += 2) {
      const s = evalOffset(dx, dy);
      if (s > bestScore) { bestScore = s; bestDx = dx; bestDy = dy; }
    }
  }
  const cDx = bestDx, cDy = bestDy;
  for (let dy = cDy - 2; dy <= cDy + 2; dy++) {
    for (let dx = cDx - 2; dx <= cDx + 2; dx++) {
      if (Math.abs(dx) > maxShift || Math.abs(dy) > maxShift) continue;
      const s = evalOffset(dx, dy);
      if (s > bestScore) { bestScore = s; bestDx = dx; bestDy = dy; }
    }
  }

  const ratio = zeroScore > 0 ? bestScore / zeroScore : 99;
  const fullDx = Math.round(bestDx / scale);
  const fullDy = Math.round(bestDy / scale);
  if (ratio < 1.12 || (Math.abs(fullDx) <= 1 && Math.abs(fullDy) <= 1)) {
    return { img: layerImg, dx: 0, dy: 0, note: `已像素级对齐 (dx=0, dy=0, gain=${ratio.toFixed(3)})` };
  }
  return {
    img: shiftRgba(layerImg, fullDx, fullDy),
    dx: fullDx,
    dy: fullDy,
    note: `边缘互相关对齐 dx=${fullDx}px, dy=${fullDy}px (gain=${ratio.toFixed(3)})`,
  };
}

function splitPairedLeftRight(img) {
  const { width: w, height: h, data } = img;
  const colMass = new Float32Array(w);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const a = data[(y * w + x) * 4 + 3];
      if (a > 24) colMass[x] += a / 255;
    }
  }
  const startX = Math.floor(w * 0.35), endX = Math.ceil(w * 0.65);
  let splitX = Math.floor(w * 0.5), minMass = Infinity;
  for (let x = startX; x <= endX; x++) {
    let win = 0;
    for (let k = -2; k <= 2; k++) win += colMass[Math.max(0, Math.min(w - 1, x + k))];
    if (win < minMass) { minMass = win; splitX = x; }
  }
  const leftHalf = new Uint8Array(w * h * 4);  // viewer left = character RIGHT
  const rightHalf = new Uint8Array(w * h * 4); // viewer right = character LEFT
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (x < splitX) {
        leftHalf[i] = data[i]; leftHalf[i + 1] = data[i + 1]; leftHalf[i + 2] = data[i + 2]; leftHalf[i + 3] = data[i + 3];
      } else {
        rightHalf[i] = data[i]; rightHalf[i + 1] = data[i + 1]; rightHalf[i + 2] = data[i + 2]; rightHalf[i + 3] = data[i + 3];
      }
    }
  }
  return {
    charRightImg: { width: w, height: h, data: leftHalf },
    charLeftImg: { width: w, height: h, data: rightHalf },
    splitX,
  };
}

function hollowShoeOpening(shoeImg, masterImg, legsImg, cropRegion) {
  const W = shoeImg.width, H = shoeImg.height;
  const out = new Uint8Array(shoeImg.data);
  const mask = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const ny = cropRegion.y + (y / (H - 1)) * cropRegion.h;
    const my = Math.min(masterImg.height - 1, Math.round(ny * (masterImg.height - 1)));
    const ly = Math.min(legsImg.height - 1, Math.round(ny * (legsImg.height - 1)));
    for (let x = 0; x < W; x++) {
      const si = (y * W + x) * 4;
      if (shoeImg.data[si + 3] < 10) continue;
      const nx = cropRegion.x + (x / (W - 1)) * cropRegion.w;
      const mx = Math.min(masterImg.width - 1, Math.round(nx * (masterImg.width - 1)));
      const lx = Math.min(legsImg.width - 1, Math.round(nx * (legsImg.width - 1)));
      const mi = (my * masterImg.width + mx) * 4;
      const li = (ly * legsImg.width + lx) * 4;
      if (masterImg.data[mi + 3] < 40 || legsImg.data[li + 3] < 120) continue;
      const dLegs = (Math.abs(masterImg.data[mi] - legsImg.data[li]) + Math.abs(masterImg.data[mi + 1] - legsImg.data[li + 1]) + Math.abs(masterImg.data[mi + 2] - legsImg.data[li + 2])) / 3;
      const dShoes = (Math.abs(masterImg.data[mi] - shoeImg.data[si]) + Math.abs(masterImg.data[mi + 1] - shoeImg.data[si + 1]) + Math.abs(masterImg.data[mi + 2] - shoeImg.data[si + 2])) / 3;
      const mLuma = 0.299 * masterImg.data[mi] + 0.587 * masterImg.data[mi + 1] + 0.114 * masterImg.data[mi + 2];
      const sLuma = 0.299 * shoeImg.data[si] + 0.587 * shoeImg.data[si + 1] + 0.114 * shoeImg.data[si + 2];
      const isGold = (masterImg.data[mi] - masterImg.data[mi + 2]) > 35 && mLuma > 100;
      if (!isGold && mLuma > 78 && sLuma < 88 && dLegs < 34 && dShoes > dLegs + 18) {
        mask[y * W + x] = 1.0;
      }
    }
  }
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += mask[(y + dy) * W + (x + dx)];
      const keep = 1.0 - sum / 9;
      if (keep < 0.999) {
        const si = (y * W + x) * 4;
        out[si + 3] = Math.round(out[si + 3] * keep);
      }
    }
  }
  return { width: W, height: H, data: out };
}

// ── API Client (uses local dev server on port 3000) ──
const SERVER_URL = "http://127.0.0.1:3000/api/extract-layer";
const MODEL = "gemini-nano-banana-3";
const OUT_DIR = "public/assets/casual_demo";
const MASTER_PATH = "public/assets/aistudio/casual_reference_master_e61a5723.png";

const HEAD_CROP = { x: 0.30, y: 0.05, w: 0.38, h: 0.2533 };
const HAND_R_CROP = { x: 0.23, y: 0.16, w: 0.21, h: 0.14 };
const HAND_L_CROP = { x: 0.51, y: 0.44, w: 0.21, h: 0.14 };
const BLOUSE_NECK_CROP = { x: 0.35, y: 0.17, w: 0.27, h: 0.18 };
const SHOES_CROP = { x: 0.34, y: 0.79, w: 0.27, h: 0.18 };
const BACK_RIBBON_CROP = { x: 0.54, y: 0.25, w: 0.21, h: 0.14 };

function pngBufToDataUrl(buf) {
  return `data:image/png;base64,${buf.toString("base64")}`;
}
function imgToWhiteDataUrl(img) {
  const w = compositeOverWhite(img);
  return { whiteImg: w, dataUrl: pngBufToDataUrl(encodePng(w.width, w.height, w.data)) };
}

async function callSplitApi({ sourceDataUrl, name, layerName, instruction, aspectRatio, isCroppedFace }) {
  const targetName = layerName || name;
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(SERVER_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: { protocol: "gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta", apiKey: "" },
          model: MODEL,
          transparentBg: true,
          backdropMode: "transparent",
          sourceImage: sourceDataUrl,
          layerName: targetName,
          instruction,
          aspectRatio,
          imageSize: "1K",
          isCroppedFace,
          useFiducialMarkers: false,
        }),
      });
      const text = await res.text();
      if (!text) throw new Error(`Empty body (HTTP ${res.status})`);
      const data = JSON.parse(text);
      if (!res.ok || !data.imageDataUrl) {
        throw new Error(`HTTP ${res.status} ${JSON.stringify(data).slice(0, 300)}`);
      }
      const b64 = data.imageDataUrl.replace(/^data:image\/\w+;base64,/, "");
      return decodePng(Buffer.from(b64, "base64"));
    } catch (err) {
      lastErr = err;
      if (attempt < 3) {
        console.warn(`[RETRY ${attempt}/3] ${targetName}: ${err.message}`);
        await new Promise((r) => setTimeout(r, 2500 * attempt));
      }
    }
  }
  throw new Error(`API failed for ${targetName}: ${lastErr?.message || lastErr}`);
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

async function main() {
  const masterImg = decodePng(fs.readFileSync(MASTER_PATH));
  const loadPng = (name) => decodePng(fs.readFileSync(path.join(OUT_DIR, `${name}.png`)));

  const headRefImg = loadPng("crop_head_reference");
  const parentFaceImg = loadPng("parent_face_clean");
  const faceSkinImg = loadPng("face_base_skin");
  const bangsImg = loadPng("hair_bangs_front");
  const frontBraidImg = loadPng("hair_braid_front_l");
  const cardiganImg = loadPng("outfit_cardigan");
  const blouseImg = loadPng("outfit_blouse");
  const skirtImg = loadPng("outfit_plaid_skirt");
  const legsImg = loadPng("body_legs_tights");
  const loafersImg = loadPng("footwear_loafers");
  const backHairImg = loadPng("hair_back_full");

  const srcParentFace = imgToWhiteDataUrl(parentFaceImg);
  const srcFaceSkin = imgToWhiteDataUrl(faceSkinImg);
  const srcBangs = imgToWhiteDataUrl(bangsImg);
  const srcFrontBraid = imgToWhiteDataUrl(frontBraidImg);
  const srcCardigan = imgToWhiteDataUrl(cardiganImg);
  const srcBlouse = imgToWhiteDataUrl(blouseImg);
  const srcSkirt = imgToWhiteDataUrl(skirtImg);
  const srcLegs = imgToWhiteDataUrl(legsImg);
  const srcBackHair = imgToWhiteDataUrl(backHairImg);

  const srcHeadRef = imgToWhiteDataUrl(headRefImg);
  const srcFrontBraidNeck = imgToWhiteDataUrl(cropRgba(frontBraidImg, BLOUSE_NECK_CROP));
  const srcBlouseNeck = imgToWhiteDataUrl(cropRgba(blouseImg, BLOUSE_NECK_CROP));
  const srcShoesCrop = imgToWhiteDataUrl(cropRgba(masterImg, SHOES_CROP));
  const srcBackRibbonCrop = imgToWhiteDataUrl(cropRgba(backHairImg, BACK_RIBBON_CROP));

  const fineSpecs = [
    // ── 01 Front Hair & Hair Accessories (6 new specs) ──
    {
      id: "acc_hairpin_l",
      name: "左侧小金发卡",
      sourceDataUrl: srcHeadRef.dataUrl,
      refImg: srcHeadRef.whiteImg,
      aspectRatio: "1:1",
      isCroppedFace: true,
      instruction:
        "Extract ONLY the tiny golden metallic rectangular hairpin clip tucked near the right side of the hair (viewer's right temple). Keep its exact position, tiny size, and gold shading. Completely remove ALL hair, face, eyes, neck, clothes, and everything else so ONLY the tiny gold hairpin remains on a fully transparent background.",
    },
    {
      id: "acc_braid_bow_l",
      name: "胸前黄色蝴蝶结发饰",
      sourceDataUrl: srcFrontBraidNeck.dataUrl,
      refImg: srcFrontBraidNeck.whiteImg,
      aspectRatio: "1:1",
      isCroppedFace: true,
      instruction:
        "Extract ONLY the small golden-yellow butterfly ribbon clip tied onto the silver-lavender chest braid. Keep its exact position, shape, and warm golden-yellow shading. Completely remove ALL silver hair strands above and below the bow so ONLY the yellow butterfly clip remains.",
    },
    {
      id: "hair_bangs_center",
      name: "前发中刘海",
      sourceDataUrl: srcBangs.dataUrl,
      refImg: srcBangs.whiteImg,
      aspectRatio: "2:3",
      isCroppedFace: false,
      instruction:
        "Extract ONLY the central forehead bangs (the silver-lavender fringe strands falling across the forehead between the eyes and temples, plus the crown hairline). Completely remove the long face-framing side cheek locks on BOTH viewer's left and viewer's right sides, and remove the tiny gold hairpin on the right.",
    },
    {
      id: "hair_side_l",
      name: "角色左鬓角与侧垂发",
      sourceDataUrl: srcBangs.dataUrl,
      refImg: srcBangs.whiteImg,
      aspectRatio: "2:3",
      isCroppedFace: false,
      instruction:
        "Extract ONLY the character's LEFT (viewer's RIGHT) side-swept cheek lock and ear-side temple hair strands falling down the right side of the face. Smoothly extend the top root slightly upward where it meets the hairline. Completely remove the central forehead bangs, the viewer's left side lock, and the tiny gold hairpin.",
    },
    {
      id: "hair_side_r",
      name: "角色右鬓角与侧垂发",
      sourceDataUrl: srcBangs.dataUrl,
      refImg: srcBangs.whiteImg,
      aspectRatio: "2:3",
      isCroppedFace: false,
      instruction:
        "Extract ONLY the character's RIGHT (viewer's LEFT) face-framing cheek lock and temple side hair strands curling down the left side of the face. Smoothly extend the top root slightly upward where it meets the hairline. Completely remove the central forehead bangs, the viewer's right side lock, and the tiny gold hairpin.",
    },
    {
      id: "hair_braid_front_l_clean",
      name: "胸前侧编发（纯发束）",
      sourceDataUrl: srcFrontBraid.dataUrl,
      refImg: srcFrontBraid.whiteImg,
      aspectRatio: "2:3",
      isCroppedFace: false,
      instruction:
        "Extract ONLY the silver-lavender braided hair strand and loose tapered hair tip hanging down over the chest (viewer's right). Completely remove the golden-yellow butterfly bow clip and smoothly inpaint the braided silver hair underneath where the bow sat so the braid is continuous.",
    },

    // ── 02 Face Fine Details (6 new specs, 1 paired -> 7 files) ──
    {
      id: "eye_highlights_pair",
      isPaired: true,
      leftId: "eye_highlight_l",
      rightId: "eye_highlight_r",
      name: "双眼眼神高光（成对）",
      sourceDataUrl: srcParentFace.dataUrl,
      refImg: srcParentFace.whiteImg,
      aspectRatio: "1:1",
      isCroppedFace: true,
      instruction:
        "Extract ONLY the crisp pure-white circular and crescent specular light highlights / catchlights inside BOTH anime eyes. Keep their EXACT tiny pixel positions and shapes. Completely remove the violet-blue irises, pupils, eyelashes, sclera, eyebrows, face skin, and everything else.",
    },
    {
      id: "face_nose",
      name: "鼻尖与鼻影",
      sourceDataUrl: srcParentFace.dataUrl,
      refImg: srcParentFace.whiteImg,
      aspectRatio: "1:1",
      isCroppedFace: true,
      instruction:
        "Extract ONLY the tiny delicate anime nose dot / soft vertical nose highlight-shadow in the center of the face. Keep its exact position and subtle line weight. Completely remove the mouth, lips, eyes, eyebrows, cheek blush, ears, head skin, and neck.",
    },
    {
      id: "face_mouth",
      name: "嘴巴（独立层）",
      sourceDataUrl: srcParentFace.dataUrl,
      refImg: srcParentFace.whiteImg,
      aspectRatio: "1:1",
      isCroppedFace: true,
      instruction:
        "Extract ONLY the small gentle closed anime mouth line and subtle lower lip shadow. Keep its exact position and color. Completely remove the nose, eyes, eyebrows, cheek blush, ears, face skin, and neck.",
    },
    {
      id: "face_blush",
      name: "双颊柔和腮红",
      sourceDataUrl: srcParentFace.dataUrl,
      refImg: srcParentFace.whiteImg,
      aspectRatio: "1:1",
      isCroppedFace: true,
      instruction:
        "Extract ONLY the soft, airbrushed warm rosy-peach cheek blush patches on both cheeks beneath the eyes on a clean transparent background. Feather the outer edges gently to full transparency. Completely remove all skin outline, eyes, eyelashes, eyebrows, nose, mouth, ears, and neck.",
    },
    {
      id: "face_head_skin",
      name: "纯面部底肤（无耳无颈）",
      sourceDataUrl: srcFaceSkin.dataUrl,
      refImg: srcFaceSkin.whiteImg,
      aspectRatio: "1:1",
      isCroppedFace: true,
      instruction:
        "Extract ONLY the smooth pale oval head, forehead, temples, cheeks, and chin silhouette with clean anime jawline. Completely remove BOTH ears on the left and right sides AND completely remove the neck below the chin/jawline so ONLY the clean head/face skin oval remains.",
    },
    {
      id: "face_ears",
      name: "左右双耳",
      sourceDataUrl: srcFaceSkin.dataUrl,
      refImg: srcFaceSkin.whiteImg,
      aspectRatio: "1:1",
      isCroppedFace: true,
      instruction:
        "Extract ONLY the character's left and right pale anime ears at their exact original positions on both sides of the head. Completely remove the main oval face/forehead/cheek skin and completely remove the neck.",
    },
    {
      id: "body_neck",
      name: "独立脖颈与颈影",
      sourceDataUrl: srcFaceSkin.dataUrl,
      refImg: srcFaceSkin.whiteImg,
      aspectRatio: "1:1",
      isCroppedFace: true,
      instruction:
        "Extract ONLY the pale anime neck cylinder with the soft chin cast-shadow at the top, smoothly rounding/extending the top of the neck slightly upward behind where the chin overlaps so head tilt never leaves a gap, and stopping cleanly at the bottom edge of the neck. Completely remove the head, cheeks, jawline, forehead, and ears.",
    },

    // ── 03 Outfit & Accessories (8 new specs) ──
    {
      id: "acc_necklace",
      name: "银链与浅蓝圆吊坠",
      sourceDataUrl: srcBlouseNeck.dataUrl,
      refImg: srcBlouseNeck.whiteImg,
      aspectRatio: "1:1",
      isCroppedFace: true,
      instruction:
        "Extract ONLY the delicate thin silver necklace chain and small pale-blue round gemstone pendant hanging on the upper chest. Keep its exact position and crisp metallic detail. Completely remove the white ruffled blouse, collar, pleats, and buttons.",
    },
    {
      id: "outfit_blouse_collar",
      name: "衬衫荷叶边立领",
      sourceDataUrl: srcBlouseNeck.dataUrl,
      refImg: srcBlouseNeck.whiteImg,
      aspectRatio: "1:1",
      isCroppedFace: true,
      instruction:
        "Extract ONLY the white ruffled high-neck stand collar ring at the top of the blouse. Remove the silver necklace chain/pendant cleanly and inpaint the tiny collar section behind the chain. Completely remove the lower blouse torso below the collar seam.",
    },
    {
      id: "outfit_blouse_body",
      name: "白衬衫衣身主体",
      sourceDataUrl: srcBlouse.dataUrl,
      refImg: srcBlouse.whiteImg,
      aspectRatio: "2:3",
      isCroppedFace: false,
      instruction:
        "Extract ONLY the white pleated/buttoned blouse torso body below the high-neck collar. Completely remove the thin silver necklace chain and round pendant (smoothly inpainting the clean white blouse fabric and pleats underneath) and remove the top ruffled stand collar ring.",
    },
    {
      id: "outfit_cardigan_torso",
      name: "开衫衣身与三颗金扣",
      sourceDataUrl: srcCardigan.dataUrl,
      refImg: srcCardigan.whiteImg,
      aspectRatio: "2:3",
      isCroppedFace: false,
      instruction:
        "Extract ONLY the dark charcoal-navy cropped knitted cardigan torso panels (both left and right front body panels, ribbed bottom hem, collar/lapel edge, and the 3 round gold buttons). Completely remove BOTH the raised viewer-left sleeve and the lowered viewer-right sleeve cleanly along the shoulder armhole seams.",
    },
    {
      id: "outfit_sleeve_r",
      name: "开衫右袖与袖口（抬起）",
      sourceDataUrl: srcCardigan.dataUrl,
      refImg: srcCardigan.whiteImg,
      aspectRatio: "2:3",
      isCroppedFace: false,
      instruction:
        "Extract ONLY the character's RIGHT (viewer's LEFT) raised dark charcoal-navy knitted cardigan bishop sleeve and ribbed wrist cuff, rounding the shoulder cap smoothly so the arm can rotate cleanly without gaps. Completely remove the cardigan torso, gold buttons, and the lowered viewer-right sleeve.",
    },
    {
      id: "outfit_sleeve_l",
      name: "开衫左袖与袖口（垂落）",
      sourceDataUrl: srcCardigan.dataUrl,
      refImg: srcCardigan.whiteImg,
      aspectRatio: "2:3",
      isCroppedFace: false,
      instruction:
        "Extract ONLY the character's LEFT (viewer's RIGHT) lowered dark charcoal-navy knitted cardigan bishop sleeve and ribbed wrist cuff, rounding the shoulder cap smoothly so the arm can swing cleanly without gaps. Completely remove the cardigan torso, gold buttons, and the raised viewer-left sleeve.",
    },
    {
      id: "acc_skirt_strap",
      name: "裙侧垂坠黑皮带与金扣",
      sourceDataUrl: srcSkirt.dataUrl,
      refImg: srcSkirt.whiteImg,
      aspectRatio: "2:3",
      isCroppedFace: false,
      instruction:
        "Extract ONLY the hanging matte-black vertical belt strap with its rectangular gold buckle and triangular gold end-tip dangling down the right side of the skirt (viewer's right). Completely remove the plaid pleated skirt fabric and the 4 gold waist buttons.",
    },
    {
      id: "outfit_skirt_body",
      name: "格纹百褶短裙主体",
      sourceDataUrl: srcSkirt.dataUrl,
      refImg: srcSkirt.whiteImg,
      aspectRatio: "2:3",
      isCroppedFace: false,
      instruction:
        "Extract ONLY the dark charcoal-brown plaid pleated mini-skirt and its 4 round gold waist buttons. Completely remove the dangling vertical black belt strap, rectangular gold buckle, and triangular tip on the viewer's right, seamlessly inpainting the continuous plaid pleats underneath where the strap hung.",
    },

    // ── 04 Independent L/R Legs & Shoes (true crossed-leg anatomy!) ──
    {
      id: "shoe_l",
      name: "角色左脚乐福鞋（前景左下）",
      sourceDataUrl: srcShoesCrop.dataUrl,
      refImg: srcShoesCrop.whiteImg,
      aspectRatio: "1:1",
      isCroppedFace: true,
      postHollowShoe: false,
      instruction:
        "Extract ONLY the FOREGROUND black leather horsebit loafer shoe (viewer's LEFT, lower front) with its gold horsebit buckle, leather vamp, tongue, sole, and outer side walls wrapping around the front/sides of the foot. CRITICAL: Completely remove the tights-covered ankle/instep AND do NOT draw any thin curved arch, wire, or back-heel collar line across the top open ankle area—leave the top ankle opening cleanly open and fully transparent! Completely remove the rear viewer-right shoe.",
    },
    {
      id: "shoe_r",
      name: "角色右脚乐福鞋（后景右上）",
      sourceDataUrl: srcShoesCrop.dataUrl,
      refImg: srcShoesCrop.whiteImg,
      aspectRatio: "1:1",
      isCroppedFace: true,
      postHollowShoe: false,
      instruction:
        "Extract ONLY the BACKGROUND black leather horsebit loafer shoe (viewer's RIGHT, higher rear) with its gold horsebit buckle, leather vamp, tongue, heel, sole, and outer side walls, smoothly completing the small left side edge of the leather vamp/buckle that was slightly tucked behind the foreground ankle. CRITICAL: Completely remove the tights-covered ankles/insteps AND do NOT draw any thin curved arch, wire, or back-heel collar line across the top open ankle area—leave the top ankle opening cleanly open and fully transparent! Completely remove the foreground viewer-left shoe.",
    },
    {
      id: "leg_l",
      name: "角色左腿黑丝（前景交叉腿）",
      sourceDataUrl: srcLegs.dataUrl,
      refImg: srcLegs.whiteImg,
      aspectRatio: "2:3",
      isCroppedFace: false,
      instruction:
        "Extract ONLY the character's FOREGROUND LEFT leg in smooth sheer dark charcoal-brown tights: this single continuous leg starts from the viewer's RIGHT hip/thigh (with the waistband/pelvis top), crosses smoothly IN FRONT through the center knee and front shin all the way down to the LOWER FOREGROUND foot on the viewer's left. Completely remove the background viewer-left thigh behind it AND completely remove the higher background foot peeking out on the viewer's right. Keep the sheer tights texture 100% smooth and uniform with ZERO vertical gray seam lines.",
    },
    {
      id: "leg_r",
      name: "角色右腿黑丝（后景支撑腿）",
      sourceDataUrl: srcLegs.dataUrl,
      refImg: srcLegs.whiteImg,
      aspectRatio: "2:3",
      isCroppedFace: false,
      instruction:
        "Extract ONLY the character's BACKGROUND RIGHT leg in smooth sheer dark charcoal-brown tights: this single continuous leg starts from the viewer's LEFT hip/thigh (with its hip top), passes smoothly BEHIND the foreground leg, and continues cleanly down to the HIGHER BACKGROUND foot peeking out on the viewer's right. Seamlessly inpaint the occluded lower-shin/ankle segment behind where the foreground leg crossed so it forms one natural, smooth, unbroken anime leg from viewer-left thigh down to viewer-right rear foot. Completely remove the foreground leg (viewer-right thigh, front knee, front shin, and lower viewer-left foot).",
    },

    // ── 05 Back Hair Segmented (4 new specs) ──
    {
      id: "acc_back_ribbon_l",
      name: "后编发深蓝丝带蝴蝶结",
      sourceDataUrl: srcBackRibbonCrop.dataUrl,
      refImg: srcBackRibbonCrop.whiteImg,
      aspectRatio: "1:1",
      isCroppedFace: true,
      instruction:
        "Extract ONLY the dark navy-blue ribbon bow tied near the bottom of the back braid. Keep its exact position, ribbon loops, and hanging tails. Completely remove ALL silver-lavender hair and braid strands.",
    },
    {
      id: "hair_back_braid_l",
      name: "后发左侧长编发",
      sourceDataUrl: srcBackHair.dataUrl,
      refImg: srcBackHair.whiteImg,
      aspectRatio: "2:3",
      isCroppedFace: false,
      instruction:
        "Extract ONLY the long braided silver-lavender hair plait hanging down on the viewer's right side of the back hair (extending from the upper shoulder down to its loose curled tip). Remove the dark blue ribbon bow and smoothly inpaint the silver hair tie area underneath. Completely remove all other unbraided flowing back hair sheets.",
    },
    {
      id: "hair_back_r",
      name: "后发右侧发束（视角左）",
      sourceDataUrl: srcBackHair.dataUrl,
      refImg: srcBackHair.whiteImg,
      aspectRatio: "2:3",
      isCroppedFace: false,
      instruction:
        "Extract ONLY the viewer's LEFT (character's RIGHT) flowing silver-lavender back hair mass and curling outer hair tips hanging behind the raised right arm and right shoulder (left of the vertical spine centerline). Completely remove the right-side flowing hair (viewer's right), the back braid, and the blue ribbon.",
    },
    {
      id: "hair_back_l",
      name: "后发中后与左侧主披发",
      sourceDataUrl: srcBackHair.dataUrl,
      refImg: srcBackHair.whiteImg,
      aspectRatio: "2:3",
      isCroppedFace: false,
      instruction:
        "Extract ONLY the central backdrop and viewer's RIGHT (character's LEFT) flowing silver-lavender long back hair mass and curling lower tips behind the head, torso, and left arm. Completely remove the separate back braid and dark blue ribbon bow (smoothly inpainting flowing unbraided hair behind them), and remove the viewer's left outer wing locks behind the raised arm.",
    },
  ];

  console.log(`=== Fine-Grained Commercial Split (${fineSpecs.length} specs, concurrency=6) ===`);
  const promptMap = {};

  await runPool(
    fineSpecs.map((spec) => async () => {
      if (spec.isPaired) {
        promptMap[spec.leftId] = spec.instruction;
        promptMap[spec.rightId] = spec.instruction;
        const pL = path.join(OUT_DIR, `${spec.leftId}.png`);
        const pR = path.join(OUT_DIR, `${spec.rightId}.png`);
        if (fs.existsSync(pL) && fs.existsSync(pR)) {
          console.log(`[RESUME PAIR] ${spec.id}`);
          return;
        }
        console.log(`[START PAIR] ${spec.id}`);
        const t0 = Date.now();
        const raw = await callSplitApi(spec);
        const aligned = alignLayerByEdgeCorrelation(raw, spec.refImg);
        const { charLeftImg, charRightImg, splitX } = splitPairedLeftRight(aligned.img);
        fs.writeFileSync(pL, encodePng(charLeftImg.width, charLeftImg.height, charLeftImg.data));
        fs.writeFileSync(pR, encodePng(charRightImg.width, charRightImg.height, charRightImg.data));
        console.log(`[DONE PAIR] ${spec.id} (${((Date.now() - t0) / 1000).toFixed(1)}s, splitX=${Math.round((splitX / raw.width) * 100)}%, ${aligned.note})`);
        return;
      }

      promptMap[spec.id] = spec.instruction;
      const outPath = path.join(OUT_DIR, `${spec.id}.png`);
      if (fs.existsSync(outPath)) {
        console.log(`[RESUME] ${spec.id}`);
        return;
      }
      console.log(`[START] ${spec.id}`);
      const t0 = Date.now();
      let img = await callSplitApi(spec);
      const aligned = alignLayerByEdgeCorrelation(img, spec.refImg);
      img = aligned.img;
      if (spec.postHollowShoe) {
        img = hollowShoeOpening(img, masterImg, legsImg, SHOES_CROP);
      }
      fs.writeFileSync(outPath, encodePng(img.width, img.height, img.data));
      console.log(`[DONE] ${spec.id} (${((Date.now() - t0) / 1000).toFixed(1)}s): ${aligned.note}`);
    }),
    6,
  );

  // ── Sync upgraded 40-visible-layer commercial Live2D workspace.json ──
  const wsPath = ".atelier-workspace/workspace.json";
  const prevWs = fs.existsSync(wsPath) ? JSON.parse(fs.readFileSync(wsPath, "utf8")) : {};
  const prevPromptById = new Map((prevWs.layers || []).map((l) => [l.id, l.prompt]));
  const ver = Date.now();

  const soft = (kind, anchorY, sway, drag) => ({ type: "soft_body", preset: kind, anchorY, sway, drag });
  const makeLayer = (cfg) => ({
    id: cfg.id,
    groupId: cfg.groupId,
    name: cfg.name,
    psdName: cfg.psdName,
    prompt: cfg.prompt || promptMap[cfg.id] || prevPromptById.get(cfg.id) || "",
    status: "done",
    imageUrl: `/assets/casual_demo/${cfg.id}.png?v=${ver}`,
    visible: cfg.visible ?? !cfg.isCoarseParent,
    opacity: cfg.opacity ?? 100,
    removeWhiteBg: false,
    matteMode: "white",
    matteThreshold: 22,
    checkedForSplit: false,
    isCoarseParent: Boolean(cfg.isCoarseParent),
    sourceLayerId: cfg.sourceLayerId,
    useLocalCrop: Boolean(cfg.useLocalCrop),
    cropRegion: cfg.useLocalCrop ? (cfg.cropRegion || HEAD_CROP) : undefined,
    aspectRatio: cfg.useLocalCrop ? "1:1" : "2:3",
    role: cfg.role,
    side: cfg.side || "center",
    bone: cfg.bone,
    hitZone: cfg.hitZone || "none",
    depth: cfg.depth,
    blendMode: cfg.blendMode || "normal",
    deformer: cfg.deformer || { type: "none" },
    variantKind: cfg.variantKind || "none",
  });

  const groups = [
    { id: "group-parents", name: "00 · 粗父层 (Stage 1 母版)", psdFolderName: "00_Parents", description: "阶段 1 去遮挡母版（不参与合成与导出）", visible: false, expanded: false, isParentGroup: true },
    { id: "group-front-hair", name: "01 · 前发与发饰 (7层)", psdFolderName: "01_Front_Hair", description: "呆毛、金发卡、黄蝴蝶结、中刘海、左右鬓角、纯侧编发独立分束。", visible: true, expanded: true },
    { id: "group-face", name: "02 · 面部五官与皮肤 (15层)", psdFolderName: "02_Face", description: "1:1 高清精拆：眉、眼神高光、睫毛、虹膜、眼白、鼻、嘴、腮红、纯脸皮、双耳。", visible: true, expanded: true, useLocalCrop: true, cropRegion: HEAD_CROP, aspectRatio: "1:1" },
    { id: "group-outfit", name: "03 · 上装、配饰与裙装 (8层)", psdFolderName: "03_Outfit", description: "银吊坠项链、开衫左右独立袖子与衣身、衬衫荷叶领与衣身、裙侧垂坠皮带与格纹裙主体。", visible: true, expanded: true },
    { id: "group-limbs", name: "04 · 脖颈、四肢与鞋履 (7层)", psdFolderName: "04_Limbs_Footwear", description: "独立脖颈、左右手 (1:1 高清)、左右乐福鞋 (1:1 镂空)、左右独立黑丝腿。", visible: true, expanded: true },
    { id: "group-back-hair", name: "05 · 后发与后编发 (4层)", psdFolderName: "05_Back_Hair", description: "后编发深蓝丝带、长后编发、后发右侧束、后发中左侧主披发。", visible: true, expanded: true },
  ];

  const layers = [
    // 00 Parents (3)
    makeLayer({ id: "parent_face_clean", groupId: "group-parents", name: "父层·无刘海裸头与五官", psdName: "Parent_Face_Clean", isCoarseParent: true, useLocalCrop: true, role: "face", bone: "head", hitZone: "head", depth: 0.35 }),
    makeLayer({ id: "parent_upper_outfit", groupId: "group-parents", name: "父层·无遮挡完整上衣", psdName: "Parent_Upper_Outfit", isCoarseParent: true, role: "topwear", bone: "torso", hitZone: "chest", depth: 0.50 }),
    makeLayer({ id: "parent_lower_legs", groupId: "group-parents", name: "父层·无裙遮挡黑丝双腿与鞋", psdName: "Parent_Lower_Legs", isCoarseParent: true, role: "leg", bone: "feet", hitZone: "thigh", depth: 0.65 }),

    // 01 Front Hair & Accessories (7)
    makeLayer({ id: "hair_ahoge", groupId: "group-front-hair", name: "头顶呆毛", psdName: "Hair_Ahoge", role: "front_hair", bone: "head", hitZone: "head", depth: 0.20, deformer: soft("hair_front", 0.78, 1.15, 0.9) }),
    makeLayer({ id: "acc_hairpin_l", groupId: "group-front-hair", name: "左侧小金发卡", psdName: "Acc_Hairpin_L", useLocalCrop: true, cropRegion: HEAD_CROP, role: "accessory", side: "left", bone: "head", hitZone: "head", depth: 0.21 }),
    makeLayer({ id: "acc_braid_bow_l", groupId: "group-front-hair", name: "胸前黄色蝴蝶结发饰", psdName: "Acc_Braid_Bow_L", useLocalCrop: true, cropRegion: BLOUSE_NECK_CROP, role: "accessory", side: "left", bone: "head", hitZone: "chest", depth: 0.22, deformer: soft("ribbon", 0.2, 1.1, 0.85) }),
    makeLayer({ id: "hair_bangs_center", groupId: "group-front-hair", name: "前发中刘海", psdName: "Hair_Bangs_Center", role: "front_hair", bone: "head", hitZone: "head", depth: 0.23, deformer: soft("hair_front", 0.18, 0.85, 0.7) }),
    makeLayer({ id: "hair_side_l", groupId: "group-front-hair", name: "角色左鬓角与侧垂发", psdName: "Hair_Side_L", role: "front_hair", side: "left", bone: "head", hitZone: "head", depth: 0.24, deformer: soft("hair_front", 0.16, 1.0, 0.78) }),
    makeLayer({ id: "hair_side_r", groupId: "group-front-hair", name: "角色右鬓角与侧垂发", psdName: "Hair_Side_R", role: "front_hair", side: "right", bone: "head", hitZone: "head", depth: 0.24, deformer: soft("hair_front", 0.16, 1.0, 0.78) }),
    makeLayer({ id: "hair_braid_front_l_clean", groupId: "group-front-hair", name: "胸前侧编发（纯发束）", psdName: "Hair_Braid_Front_L", role: "front_hair", side: "left", bone: "head", hitZone: "chest", depth: 0.26, deformer: soft("ribbon", 0.15, 1.05, 0.85) }),

    // 02 Face (14)
    makeLayer({ id: "eyebrow_l", groupId: "group-face", name: "角色左眉", psdName: "Eyebrow_L", useLocalCrop: true, sourceLayerId: "parent_face_clean", role: "eyebrow", side: "left", bone: "head", hitZone: "head", depth: 0.27 }),
    makeLayer({ id: "eyebrow_r", groupId: "group-face", name: "角色右眉", psdName: "Eyebrow_R", useLocalCrop: true, sourceLayerId: "parent_face_clean", role: "eyebrow", side: "right", bone: "head", hitZone: "head", depth: 0.27 }),
    makeLayer({ id: "eye_highlight_l", groupId: "group-face", name: "左眼神高光", psdName: "Eye_Highlight_L", useLocalCrop: true, sourceLayerId: "parent_face_clean", role: "iris_highlight", side: "left", bone: "head", hitZone: "head", depth: 0.28 }),
    makeLayer({ id: "eye_highlight_r", groupId: "group-face", name: "右眼神高光", psdName: "Eye_Highlight_R", useLocalCrop: true, sourceLayerId: "parent_face_clean", role: "iris_highlight", side: "right", bone: "head", hitZone: "head", depth: 0.28 }),
    makeLayer({ id: "eyelash_l", groupId: "group-face", name: "角色左眼睫毛", psdName: "Eyelash_L", useLocalCrop: true, sourceLayerId: "parent_face_clean", role: "eyelash", side: "left", bone: "head", hitZone: "head", depth: 0.29 }),
    makeLayer({ id: "eyelash_r", groupId: "group-face", name: "角色右眼睫毛", psdName: "Eyelash_R", useLocalCrop: true, sourceLayerId: "parent_face_clean", role: "eyelash", side: "right", bone: "head", hitZone: "head", depth: 0.29 }),
    makeLayer({ id: "iris_l", groupId: "group-face", name: "角色左瞳孔虹膜", psdName: "Iris_L", useLocalCrop: true, sourceLayerId: "parent_face_clean", role: "iris", side: "left", bone: "head", hitZone: "head", depth: 0.30 }),
    makeLayer({ id: "iris_r", groupId: "group-face", name: "角色右瞳孔虹膜", psdName: "Iris_R", useLocalCrop: true, sourceLayerId: "parent_face_clean", role: "iris", side: "right", bone: "head", hitZone: "head", depth: 0.30 }),
    makeLayer({ id: "sclera_l", groupId: "group-face", name: "角色左眼白", psdName: "Sclera_L", useLocalCrop: true, sourceLayerId: "parent_face_clean", role: "eyewhite", side: "left", bone: "head", hitZone: "head", depth: 0.31 }),
    makeLayer({ id: "sclera_r", groupId: "group-face", name: "角色右眼白", psdName: "Sclera_R", useLocalCrop: true, sourceLayerId: "parent_face_clean", role: "eyewhite", side: "right", bone: "head", hitZone: "head", depth: 0.31 }),
    makeLayer({ id: "face_nose", groupId: "group-face", name: "鼻尖与鼻影", psdName: "Face_Nose", useLocalCrop: true, sourceLayerId: "parent_face_clean", role: "nose", bone: "head", hitZone: "cheek", depth: 0.32 }),
    makeLayer({ id: "face_mouth", groupId: "group-face", name: "嘴巴（独立层）", psdName: "Face_Mouth", useLocalCrop: true, sourceLayerId: "parent_face_clean", role: "mouth", bone: "head", hitZone: "cheek", depth: 0.33 }),
    makeLayer({ id: "face_blush", groupId: "group-face", name: "双颊柔和腮红", psdName: "Face_Blush", opacity: 35, useLocalCrop: true, sourceLayerId: "parent_face_clean", role: "blush", bone: "head", hitZone: "cheek", depth: 0.34, variantKind: "blush" }),
    makeLayer({ id: "face_head_skin", groupId: "group-face", name: "纯面部底肤（无耳无颈）", psdName: "Face_Head_Skin", useLocalCrop: true, sourceLayerId: "parent_face_clean", role: "face", bone: "head", hitZone: "cheek", depth: 0.35 }),
    makeLayer({ id: "face_ears", groupId: "group-face", name: "左右双耳", psdName: "Face_Ears", useLocalCrop: true, sourceLayerId: "parent_face_clean", role: "ear", bone: "head", hitZone: "head", depth: 0.36 }),

    // 03 Outfit & Accessories (8)
    makeLayer({ id: "acc_necklace", groupId: "group-outfit", name: "银链与浅蓝圆吊坠", psdName: "Acc_Necklace", useLocalCrop: true, cropRegion: BLOUSE_NECK_CROP, sourceLayerId: "parent_upper_outfit", role: "accessory", bone: "torso", hitZone: "chest", depth: 0.42, deformer: soft("ribbon", 0.12, 0.9, 0.8) }),
    makeLayer({ id: "outfit_sleeve_r", groupId: "group-outfit", name: "开衫右袖与袖口（抬起）", psdName: "Outfit_Sleeve_R", sourceLayerId: "parent_upper_outfit", role: "sleeve", side: "right", bone: "shoulder_r", hitZone: "hand", depth: 0.43 }),
    makeLayer({ id: "outfit_sleeve_l", groupId: "group-outfit", name: "开衫左袖与袖口（垂落）", psdName: "Outfit_Sleeve_L", sourceLayerId: "parent_upper_outfit", role: "sleeve", side: "left", bone: "shoulder_l", hitZone: "hand", depth: 0.44 }),
    makeLayer({ id: "outfit_cardigan_torso", groupId: "group-outfit", name: "开衫衣身与三颗金扣", psdName: "Outfit_Cardigan_Torso", sourceLayerId: "parent_upper_outfit", role: "cloak", bone: "torso", hitZone: "chest", depth: 0.45, deformer: soft("cloak", 0.25, 0.55, 0.4) }),
    makeLayer({ id: "outfit_blouse_collar", groupId: "group-outfit", name: "衬衫荷叶边立领", psdName: "Outfit_Blouse_Collar", useLocalCrop: true, cropRegion: BLOUSE_NECK_CROP, sourceLayerId: "parent_upper_outfit", role: "topwear", bone: "neck", hitZone: "chest", depth: 0.47 }),
    makeLayer({ id: "outfit_blouse_body", groupId: "group-outfit", name: "白衬衫衣身主体", psdName: "Outfit_Blouse_Body", sourceLayerId: "parent_upper_outfit", role: "topwear", bone: "torso", hitZone: "chest", depth: 0.49 }),
    makeLayer({ id: "acc_skirt_strap", groupId: "group-outfit", name: "裙侧垂坠黑皮带与金扣", psdName: "Acc_Skirt_Strap", role: "accessory", side: "left", bone: "waist", hitZone: "skirt", depth: 0.52, deformer: soft("ribbon", 0.08, 1.15, 0.85) }),
    makeLayer({ id: "outfit_skirt_body", groupId: "group-outfit", name: "格纹百褶短裙主体", psdName: "Outfit_Skirt_Body", role: "skirt", bone: "waist", hitZone: "skirt", depth: 0.54, deformer: soft("skirt", 0.12, 0.95, 0.75) }),

    // 04 Neck, Limbs & Footwear (7) — neck tucks behind blouse collar; wrists tuck behind cardigan cuffs!
    makeLayer({ id: "body_neck", groupId: "group-limbs", name: "独立脖颈与颈影", psdName: "Body_Neck", useLocalCrop: true, cropRegion: HEAD_CROP, sourceLayerId: "parent_face_clean", role: "neck", bone: "neck", hitZone: "cheek", depth: 0.50 }),
    makeLayer({ id: "body_hand_r", groupId: "group-limbs", name: "角色右手（抬起）", psdName: "Hand_R", useLocalCrop: true, cropRegion: HAND_R_CROP, role: "arm", side: "right", bone: "shoulder_r", hitZone: "hand", depth: 0.55 }),
    makeLayer({ id: "body_hand_l", groupId: "group-limbs", name: "角色左手（垂落）", psdName: "Hand_L", useLocalCrop: true, cropRegion: HAND_L_CROP, role: "arm", side: "left", bone: "shoulder_l", hitZone: "hand", depth: 0.56 }),
    makeLayer({ id: "shoe_l", groupId: "group-limbs", name: "角色左脚乐福鞋（前景左下）", psdName: "Shoe_L", useLocalCrop: true, cropRegion: SHOES_CROP, sourceLayerId: "parent_lower_legs", role: "footwear", side: "left", bone: "feet", hitZone: "foot", depth: 0.60 }),
    makeLayer({ id: "leg_l", groupId: "group-limbs", name: "角色左腿黑丝（前景交叉腿）", psdName: "Leg_L", sourceLayerId: "parent_lower_legs", role: "leg", side: "left", bone: "feet", hitZone: "thigh", depth: 0.62 }),
    makeLayer({ id: "shoe_r", groupId: "group-limbs", name: "角色右脚乐福鞋（后景右上）", psdName: "Shoe_R", useLocalCrop: true, cropRegion: SHOES_CROP, sourceLayerId: "parent_lower_legs", role: "footwear", side: "right", bone: "feet", hitZone: "foot", depth: 0.64 }),
    makeLayer({ id: "leg_r", groupId: "group-limbs", name: "角色右腿黑丝（后景支撑腿）", psdName: "Leg_R", sourceLayerId: "parent_lower_legs", role: "leg", side: "right", bone: "feet", hitZone: "thigh", depth: 0.66 }),

    // 05 Back Hair (4)
    makeLayer({ id: "acc_back_ribbon_l", groupId: "group-back-hair", name: "后编发深蓝丝带蝴蝶结", psdName: "Acc_Back_Ribbon_L", useLocalCrop: true, cropRegion: BACK_RIBBON_CROP, role: "accessory", side: "left", bone: "head", hitZone: "none", depth: 0.78, deformer: soft("ribbon", 0.25, 1.1, 0.85) }),
    makeLayer({ id: "hair_back_braid_l", groupId: "group-back-hair", name: "后发左侧长编发", psdName: "Hair_Back_Braid_L", role: "back_hair", side: "left", bone: "head", hitZone: "none", depth: 0.80, deformer: soft("hair_back", 0.12, 1.15, 0.85) }),
    makeLayer({ id: "hair_back_r", groupId: "group-back-hair", name: "后发右侧发束（视角左）", psdName: "Hair_Back_R", role: "back_hair", side: "right", bone: "head", hitZone: "none", depth: 0.83, deformer: soft("hair_back", 0.18, 1.15, 0.85) }),
    makeLayer({ id: "hair_back_l", groupId: "group-back-hair", name: "后发中后与左侧主披发", psdName: "Hair_Back_L", role: "back_hair", side: "left", bone: "head", hitZone: "none", depth: 0.86, deformer: soft("hair_back", 0.18, 1.15, 0.85) }),
  ];

  const snapshot = {
    ...prevWs,
    activeTab: "split",
    sourceImageUrl: "/assets/aistudio/casual_reference_master_e61a5723.png",
    canvasSize: { width: masterImg.width, height: masterImg.height },
    groups,
    layers,
    selectedLayerId: "hair_bangs_center",
    savedAt: ver,
  };
  fs.writeFileSync(wsPath, JSON.stringify(snapshot, null, 2));
  console.log(`=== FINE SPLIT DONE! Visible layers: ${layers.filter((l) => !l.isCoarseParent).length} (Total: ${layers.length}) ===`);
}

main().catch((err) => {
  console.error("FATAL:", err);
  process.exit(1);
});
