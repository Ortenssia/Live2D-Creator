import { writePsd } from "ag-psd";
import type { Layer, Psd } from "ag-psd";
import JSZip from "jszip";
import type {
  AvatarPackageMeta,
  AvatarRole,
  AvatarSide,
  DerivedBone,
  LayerGroup,
  SpatialValidationIssue,
  SplitLayer,
} from "../types";
import { slugify } from "../data/presets";
import { renderLayerForExport, trimCanvasWithPadding } from "./imageProcessing";

const FACIAL_ROLES = new Set<AvatarRole>([
  "eyebrow",
  "eyelash",
  "eyewhite",
  "iris",
  "iris_highlight",
  "nose",
  "mouth",
  "blush",
  "ear",
]);

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("PNG 编码失败"));
    }, "image/png");
  });
}

export interface MeasuredLayer {
  layer: SplitLayer;
  rect: [number, number, number, number];
  blob: Blob;
  side: AvatarSide;
}

export function deriveSkeletonBones(
  measured: Array<{ role: AvatarRole; visible: boolean; rect: [number, number, number, number] }>,
  canvasWidth: number,
  canvasHeight: number,
): DerivedBone[] {
  const cx = canvasWidth * 0.5;
  const visible = measured.filter((m) => m.visible);
  const byRole = (role: AvatarRole) => visible.filter((m) => m.role === role);

  const face = byRole("face").sort((a, b) => b.rect[2] * b.rect[3] - a.rect[2] * a.rect[3])[0];
  const neck = byRole("neck")[0];
  const topwear = byRole("topwear").concat(byRole("torso"))[0];
  const skirt = byRole("skirt")[0];
  const feet = byRole("footwear").concat(byRole("leg"));

  const maxY =
    feet.length > 0
      ? Math.max(...feet.map((l) => l.rect[1] + l.rect[3]))
      : canvasHeight * 0.96;

  const headX = face ? face.rect[0] + face.rect[2] * 0.5 : cx;
  const headY = face ? face.rect[1] + face.rect[3] * 0.85 : canvasHeight * 0.23;

  const neckX = neck ? neck.rect[0] + neck.rect[2] * 0.5 : headX;
  const neckY = neck ? neck.rect[1] + neck.rect[3] * 0.8 : headY + canvasHeight * 0.03;

  const torsoX = topwear ? topwear.rect[0] + topwear.rect[2] * 0.5 : neckX;
  const torsoY = topwear ? topwear.rect[1] + topwear.rect[3] * 0.55 : canvasHeight * 0.44;

  const waistY = skirt ? skirt.rect[1] + skirt.rect[3] * 0.12 : canvasHeight * 0.54;

  const shoulderOffset = face ? Math.max(face.rect[2] * 0.65, canvasWidth * 0.08) : canvasWidth * 0.1;
  const shoulderY = neckY + canvasHeight * 0.03;

  return [
    { id: "feet", parent: null, pivot: [Math.round(cx), Math.round(maxY)], kind: "root" },
    { id: "torso", parent: "feet", pivot: [Math.round(torsoX), Math.round(torsoY)], kind: "torso" },
    { id: "waist", parent: "torso", pivot: [Math.round(torsoX), Math.round(waistY)], kind: "waist" },
    { id: "neck", parent: "torso", pivot: [Math.round(neckX), Math.round(neckY)], kind: "neck" },
    { id: "head", parent: "neck", pivot: [Math.round(headX), Math.round(headY)], kind: "head" },
    // Character perspective: character's left shoulder is on viewer's RIGHT (+X)
    {
      id: "shoulder_l",
      parent: "torso",
      pivot: [Math.round(torsoX + shoulderOffset), Math.round(shoulderY)],
      kind: "arm_left",
    },
    {
      id: "shoulder_r",
      parent: "torso",
      pivot: [Math.round(torsoX - shoulderOffset), Math.round(shoulderY)],
      kind: "arm_right",
    },
  ];
}

export function validateAvatarRigMeasured(
  items: Array<{
    id: string;
    role: AvatarRole;
    bone: string;
    visible: boolean;
    rect: [number, number, number, number];
  }>,
): SpatialValidationIssue[] {
  const issues: SpatialValidationIssue[] = [];
  if (items.length === 0) {
    issues.push({ severity: "error", message: "至少需要 1 个已完成的图层才能导出装扮包。" });
    return issues;
  }

  const face = items
    .filter((i) => i.visible && i.role === "face")
    .sort((a, b) => b.rect[2] * b.rect[3] - a.rect[2] * a.rect[3])[0];

  if (!face) {
    issues.push({
      severity: "warning",
      message: "未找到可见的 face（裸脸底）图层，将使用画布默认比例推导头部枢轴。",
    });
    return issues;
  }

  const [fx, fy, fw, fh] = face.rect;
  const faceCy = fy + fh * 0.5;
  const faceBottom = fy + fh;

  for (const item of items.filter((i) => i.visible)) {
    const [lx, ly, lw, lh] = item.rect;
    const cx = lx + lw * 0.5;
    const cy = ly + lh * 0.5;

    if (FACIAL_ROLES.has(item.role)) {
      if (cy > faceBottom + fh * 0.65 || cy < fy - fh * 0.65) {
        issues.push({
          severity: "error",
          layerId: item.id,
          message: `五官图层「${item.id}」(${item.role}) 纵向位置 (y=${Math.round(cy)}) 超出脸部范围 [${Math.round(fy)}, ${Math.round(faceBottom)}]`,
        });
      }
      if (cx < fx - fw * 1.2 || cx > fx + fw + fw * 1.2) {
        issues.push({
          severity: "error",
          layerId: item.id,
          message: `五官图层「${item.id}」(${item.role}) 横向位置超出脸部范围`,
        });
      }
      if (lh > fh * 1.6) {
        issues.push({
          severity: "error",
          layerId: item.id,
          message: `五官图层「${item.id}」(${item.role}) 高度 (${Math.round(lh)}px) 异常超过脸高 1.6 倍`,
        });
      }
    }

    if (
      item.bone === "head" &&
      item.role !== "back_hair" &&
      item.role !== "front_hair" &&
      item.role !== "headwear" &&
      item.role !== "accessory" &&
      cy > faceBottom + fh * 0.85
    ) {
      issues.push({
        severity: "error",
        layerId: item.id,
        message: `绑定 head 骨骼的图层「${item.id}」位于脸部下方过远，请检查骨骼绑定`,
      });
    }

    if ((item.role === "footwear" || item.role === "leg") && cy < faceCy) {
      issues.push({
        severity: "error",
        layerId: item.id,
        message: `下肢图层「${item.id}」位于脸部中心上方，请检查角色分类`,
      });
    }

    if ((item.role === "skirt" || item.role === "cloak") && (item.bone === "head" || item.bone === "neck")) {
      issues.push({
        severity: "error",
        layerId: item.id,
        message: `服饰图层「${item.id}」(${item.role}) 不应绑定到 ${item.bone} 骨骼`,
      });
    }
  }

  return issues;
}

/**
 * Pure Elaina Avatar Package exporter: produces `<id>.elaina-avatar.zip`
 * containing `manifest.json` (no version tags) + `assets/{preview.png,layers/*.png,mouth/*.png,eye/*.png}`.
 */
export async function exportElainaAvatarZip(options: {
  meta: AvatarPackageMeta;
  groups: LayerGroup[];
  layers: SplitLayer[];
  originalImageUrl: string;
  canvasWidth: number;
  canvasHeight: number;
  onProgress?: (current: number, total: number, label: string) => void;
}): Promise<{
  filename: string;
  layerCount: number;
  variantCount: number;
  issues: SpatialValidationIssue[];
}> {
  const { meta, groups, layers, originalImageUrl, canvasWidth, canvasHeight, onProgress } = options;
  const avatarId = slugify(meta.id || meta.displayName, "custom_avatar");
  const displayName = meta.displayName.trim() || avatarId;

  // Order layers bottom-to-top (reverse of top-to-bottom UI tree)
  const groupOrder = new Map(groups.map((g, idx) => [g.id, idx]));
  const orderedTopToBottom = [...layers]
    .filter((l) => Boolean(l.imageUrl) && !l.isCoarseParent)
    .sort((a, b) => {
      const ga = groupOrder.get(a.groupId) ?? 999;
      const gb = groupOrder.get(b.groupId) ?? 999;
      if (ga !== gb) return ga - gb;
      return layers.indexOf(a) - layers.indexOf(b);
    });

  if (orderedTopToBottom.length === 0) {
    throw new Error("还没有已完成的图层，请先拆分或上传至少一个图层 PNG。");
  }

  const bottomToTop = [...orderedTopToBottom].reverse();
  const totalSteps = bottomToTop.length + 2;
  let step = 0;

  const zip = new JSZip();
  const measuredBase: MeasuredLayer[] = [];
  const mouthVariants: Record<string, string> = {};
  const eyeVariants: Record<string, { left?: string; right?: string }> = {};
  let blushLayerId: string | null = null;
  let variantCount = 0;

  // Render preview.png (either composite of base layers or original character image)
  step += 1;
  onProgress?.(step, totalSteps, "生成立绘预览 assets/preview.png...");
  const previewCanvas = document.createElement("canvas");
  previewCanvas.width = canvasWidth;
  previewCanvas.height = canvasHeight;
  const previewCtx = previewCanvas.getContext("2d");
  if (!previewCtx) throw new Error("无法创建预览画布");

  const usedIds = new Set<string>();
  const uniqueLayerId = (raw: string) => {
    let base = slugify(raw, "layer");
    let candidate = base;
    let n = 2;
    while (usedIds.has(candidate)) {
      candidate = `${base}_${n++}`;
    }
    usedIds.add(candidate);
    return candidate;
  };

  for (let i = 0; i < bottomToTop.length; i++) {
    const layer = bottomToTop[i];
    if (!layer.imageUrl) continue;
    step += 1;
    onProgress?.(step, totalSteps, `裁切与打包 ${layer.name}...`);

    const { canvas } = await renderLayerForExport({
      src: layer.imageUrl,
      canvasWidth,
      canvasHeight,
      cropRegion: layer.useLocalCrop ? layer.cropRegion : undefined,
      removeWhiteBg: layer.removeWhiteBg,
      matteMode: layer.matteMode || "white",
      matteThreshold: layer.matteThreshold,
      fullCanvas: true,
    });

    const trimmed = trimCanvasWithPadding(canvas, 12, 8);
    if (!trimmed) continue;

    const blob = await canvasToPngBlob(trimmed.canvas);

    // Handle mouth / eye expression variant layers
    if (layer.variantKind === "mouth" && layer.variantSlot) {
      const slot = slugify(layer.variantSlot, "a");
      const relPath = `assets/mouth/${slot}.png`;
      zip.file(relPath, blob);
      mouthVariants[slot] = relPath;
      variantCount += 1;
      continue;
    }

    if (layer.variantKind === "eye" && layer.variantSlot) {
      const preset = slugify(layer.variantSlot, "jitome");
      const sideKey: "left" | "right" = layer.side === "right" ? "right" : "left";
      const relPath = `assets/eye/${preset}_${sideKey}.png`;
      zip.file(relPath, blob);
      eyeVariants[preset] = { ...(eyeVariants[preset] || {}), [sideKey]: relPath };
      variantCount += 1;
      continue;
    }

    if (layer.visible) {
      previewCtx.save();
      previewCtx.globalAlpha = Math.max(0, Math.min(1, layer.opacity / 100));
      previewCtx.drawImage(canvas, 0, 0);
      previewCtx.restore();
    }

    measuredBase.push({
      layer,
      rect: [trimmed.x, trimmed.y, trimmed.width, trimmed.height],
      blob,
      side: layer.side,
    });
  }

  if (measuredBase.length === 0) {
    throw new Error("所有已选图层均为空白透明，请检查去白背景阈值或图层内容。");
  }

  // Optional character-perspective chirality auto-normalization:
  // In front-facing character perspective, character LEFT sits at viewer RIGHT (cx > face_cx).
  const faceMeasured = measuredBase
    .filter((m) => m.layer.visible && m.layer.role === "face")
    .sort((a, b) => b.rect[2] * b.rect[3] - a.rect[2] * a.rect[3])[0];
  const centerAxisX = faceMeasured
    ? faceMeasured.rect[0] + faceMeasured.rect[2] * 0.5
    : canvasWidth * 0.5;

  if (meta.autoFixChirality) {
    for (const item of measuredBase) {
      if (item.side === "left" || item.side === "right") {
        const cx = item.rect[0] + item.rect[2] * 0.5;
        if (Math.abs(cx - centerAxisX) > canvasWidth * 0.015) {
          item.side = cx >= centerAxisX ? "left" : "right";
        }
      }
    }
  }

  const manifestLayers = measuredBase.map((item, zIndex) => {
    const lid = uniqueLayerId(item.layer.id || item.layer.psdName);
    const filename = `assets/layers/${String(zIndex).padStart(2, "0")}_${lid}.png`;
    zip.file(filename, item.blob);

    if (item.layer.variantKind === "blush" || item.layer.role === "blush") {
      blushLayerId = lid;
    }

    // Keep shoulder bone consistent if chirality flipped
    let bone = item.layer.bone;
    if (meta.autoFixChirality && (bone === "shoulder_l" || bone === "shoulder_r")) {
      if (item.side === "left") bone = "shoulder_l";
      else if (item.side === "right") bone = "shoulder_r";
    }

    return {
      id: lid,
      filename,
      rect: item.rect,
      z_index: zIndex,
      depth: Number(Math.max(0, Math.min(1, item.layer.depth)).toFixed(3)),
      visible: item.layer.visible,
      opacity: Number(Math.max(0, Math.min(1, item.layer.opacity / 100)).toFixed(3)),
      blend_mode: item.layer.blendMode,
      role: item.layer.role,
      side: item.side,
      bone,
      hit_zone: item.layer.hitZone,
      deformer: item.layer.deformer,
    };
  });

  const issues = validateAvatarRigMeasured(
    manifestLayers.map((l) => ({
      id: l.id,
      role: l.role,
      bone: l.bone,
      visible: l.visible,
      rect: l.rect as [number, number, number, number],
    })),
  );
  const fatal = issues.filter((i) => i.severity === "error");
  if (fatal.length > 0) {
    throw new Error(`解剖结构校验未通过：\n${fatal.map((f) => `• ${f.message}`).join("\n")}`);
  }

  // Fallback preview to original illustration if composite is blank
  const trimmedPreview = trimCanvasWithPadding(previewCanvas, 16, 8);
  let previewBlob: Blob;
  if (trimmedPreview) {
    previewBlob = await canvasToPngBlob(previewCanvas);
  } else if (originalImageUrl) {
    const orig = await renderLayerForExport({
      src: originalImageUrl,
      canvasWidth,
      canvasHeight,
      fullCanvas: true,
    });
    previewBlob = await canvasToPngBlob(orig.canvas);
  } else {
    previewBlob = await canvasToPngBlob(previewCanvas);
  }
  zip.file("assets/preview.png", previewBlob);

  const bones = deriveSkeletonBones(
    manifestLayers.map((l) => ({
      role: l.role,
      visible: l.visible,
      rect: l.rect as [number, number, number, number],
    })),
    canvasWidth,
    canvasHeight,
  );

  // Only emit complete eye presets (both left and right present)
  const validEyePresets: Record<string, { left: string; right: string }> = {};
  for (const [preset, pair] of Object.entries(eyeVariants)) {
    if (pair.left && pair.right) {
      validEyePresets[preset] = { left: pair.left, right: pair.right };
    }
  }

  const manifest = {
    id: avatarId,
    name: avatarId,
    display_name: displayName,
    order: Math.max(0, Math.round(meta.order || 20)),
    backend: "layered_2d",
    lore: {
      summary: meta.summary.trim() || `${displayName}装扮`,
      prompt: meta.prompt.trim(),
      description: meta.summary.trim() || `${displayName}装扮`,
      scope: ["appearance"],
    },
    voice: {
      default_mood: meta.defaultMood || "Neutral",
      speed: 1.0,
      style_weight: 1.2,
      groups: {},
    },
    hit_zones: [],
    expression_overrides: {},
    canvas: {
      width: canvasWidth,
      height: canvasHeight,
    },
    preview: "assets/preview.png",
    rig: {
      bones,
      layers: manifestLayers,
    },
    variants: {
      mouth: Object.keys(mouthVariants).length > 0 ? mouthVariants : null,
      eye:
        Object.keys(validEyePresets).length > 0
          ? { mode: "composite", presets: validEyePresets }
          : null,
      blush: blushLayerId ? { layer_id: blushLayerId, max_opacity: 0.9 } : null,
      pose_groups: null,
    },
  };

  step += 1;
  onProgress?.(step, totalSteps, "写入 manifest.json 并压缩装扮包...");
  zip.file("manifest.json", JSON.stringify(manifest, null, 2));

  const zipBlob = await zip.generateAsync({
    type: "blob",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
  const filename = `${avatarId}.elaina-avatar.zip`;
  triggerDownload(zipBlob, filename);

  return {
    filename,
    layerCount: manifestLayers.length,
    variantCount,
    issues,
  };
}

export async function exportLive2DPsd(options: {
  groups: LayerGroup[];
  layers: SplitLayer[];
  originalImageUrl: string;
  canvasWidth: number;
  canvasHeight: number;
  includeReferenceLayer: boolean;
  avatarId: string;
  onProgress?: (current: number, total: number, label: string) => void;
}): Promise<{ exportedLayerCount: number; filename: string }> {
  const {
    groups,
    layers,
    originalImageUrl,
    canvasWidth,
    canvasHeight,
    includeReferenceLayer,
    avatarId,
    onProgress,
  } = options;

  const readyLayers = layers.filter((l) => Boolean(l.imageUrl) && !l.isCoarseParent);
  const totalSteps = readyLayers.length + (includeReferenceLayer && originalImageUrl ? 1 : 0);
  let step = 0;
  const psdChildren: Layer[] = [];
  let exportedLayerCount = 0;

  if (includeReferenceLayer && originalImageUrl) {
    step += 1;
    onProgress?.(step, Math.max(1, totalSteps), "写入原图参考层...");
    const { canvas } = await renderLayerForExport({
      src: originalImageUrl,
      canvasWidth,
      canvasHeight,
      fullCanvas: true,
    });
    psdChildren.push({
      name: "REF_Original",
      hidden: true,
      opacity: 1,
      left: 0,
      top: 0,
      canvas,
    });
    exportedLayerCount += 1;
  }

  for (const group of [...groups].reverse()) {
    if (group.isParentGroup) continue;
    const groupLayers = layers.filter(
      (l) => l.groupId === group.id && Boolean(l.imageUrl) && !l.isCoarseParent,
    );
    const folderChildren: Layer[] = [];
    for (const layer of [...groupLayers].reverse()) {
      if (!layer.imageUrl) continue;
      step += 1;
      onProgress?.(step, Math.max(1, totalSteps), `写入 ${layer.name}...`);
      const { canvas, left, top } = await renderLayerForExport({
        src: layer.imageUrl,
        canvasWidth,
        canvasHeight,
        cropRegion: layer.useLocalCrop ? layer.cropRegion : undefined,
        removeWhiteBg: layer.removeWhiteBg,
        matteMode: layer.matteMode || "white",
        matteThreshold: layer.matteThreshold,
        fullCanvas: false,
      });
      folderChildren.push({
        name: layer.psdName || layer.name,
        hidden: !layer.visible,
        opacity: Math.max(0, Math.min(1, layer.opacity / 100)),
        left,
        top,
        canvas,
      });
      exportedLayerCount += 1;
    }
    if (folderChildren.length > 0) {
      psdChildren.push({
        name: group.psdFolderName,
        opened: true,
        hidden: !group.visible,
        children: folderChildren,
      });
    }
  }

  if (psdChildren.length === 0) {
    throw new Error("当前没有可导出的图层。");
  }

  const psd: Psd = {
    width: canvasWidth,
    height: canvasHeight,
    channels: 4,
    bitsPerChannel: 8,
    children: psdChildren,
  };
  const buffer = writePsd(psd);
  const blob = new Blob([buffer], { type: "application/octet-stream" });
  const filename = `${slugify(avatarId, "avatar")}_${exportedLayerCount}Layers.psd`;
  triggerDownload(blob, filename);

  return { exportedLayerCount, filename };
}

export async function exportLayersAsZip(options: {
  groups: LayerGroup[];
  layers: SplitLayer[];
  canvasWidth: number;
  canvasHeight: number;
  avatarId: string;
  onProgress?: (current: number, total: number, label: string) => void;
}): Promise<{ exportedCount: number; filename: string }> {
  const { groups, layers, canvasWidth, canvasHeight, avatarId, onProgress } = options;
  const readyLayers = layers.filter((l) => Boolean(l.imageUrl) && !l.isCoarseParent);
  if (readyLayers.length === 0) {
    throw new Error("还没有已完成的图层。");
  }

  const zip = new JSZip();
  let index = 0;

  for (const group of groups) {
    if (group.isParentGroup) continue;
    const groupLayers = layers.filter(
      (l) => l.groupId === group.id && Boolean(l.imageUrl) && !l.isCoarseParent,
    );
    if (groupLayers.length === 0) continue;
    const folder = zip.folder(group.psdFolderName);
    if (!folder) continue;

    for (let i = 0; i < groupLayers.length; i++) {
      const layer = groupLayers[i];
      if (!layer.imageUrl) continue;
      index += 1;
      onProgress?.(index, readyLayers.length, `导出 PNG: ${layer.name}...`);
      const { canvas } = await renderLayerForExport({
        src: layer.imageUrl,
        canvasWidth,
        canvasHeight,
        cropRegion: layer.useLocalCrop ? layer.cropRegion : undefined,
        removeWhiteBg: layer.removeWhiteBg,
        matteMode: layer.matteMode || "white",
        matteThreshold: layer.matteThreshold,
        fullCanvas: true,
      });
      const blob = await canvasToPngBlob(canvas);
      folder.file(`${String(i + 1).padStart(2, "0")}_${slugify(layer.psdName || layer.id)}.png`, blob);
    }
  }

  const zipBlob = await zip.generateAsync({ type: "blob" });
  const filename = `${slugify(avatarId, "avatar")}_layers_${readyLayers.length}pngs.zip`;
  triggerDownload(zipBlob, filename);
  return { exportedCount: readyLayers.length, filename };
}
