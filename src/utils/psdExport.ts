import { writePsd } from 'ag-psd';
import type { Layer, Psd } from 'ag-psd';
import JSZip from 'jszip';
import type { LayerGroup, ParentAsset, SplitLayer } from '../types';
import { renderLayerForExport } from './imageProcessing';

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export interface PsdExportOptions {
  groups: LayerGroup[];
  layers: SplitLayer[];
  parents: ParentAsset[];
  originalImageUrl: string;
  canvasWidth: number;
  canvasHeight: number;
  includeUnfinishedParents: boolean;
  includeReferenceLayer: boolean;
  onProgress?: (current: number, total: number, label: string) => void;
}

/**
 * Exports a real Photoshop / Live2D Cubism compatible nested-folder `.psd` file.
 * Remember: Photoshop & ag-psd store `children` in bottom-to-top Z-order.
 */
export async function exportLive2DPsd(options: PsdExportOptions): Promise<{
  exportedLayerCount: number;
  filename: string;
}> {
  const {
    groups,
    layers,
    parents,
    originalImageUrl,
    canvasWidth,
    canvasHeight,
    includeUnfinishedParents,
    includeReferenceLayer,
    onProgress,
  } = options;

  const parentMap = new Map(parents.map((p) => [p.id, p]));

  // Estimate work items for progress
  const readyLayers = layers.filter((l) => l.imageUrl);
  const totalSteps =
    readyLayers.length +
    (includeUnfinishedParents ? groups.length : 0) +
    (includeReferenceLayer ? 1 : 0);
  let step = 0;

  // Build bottom-to-top group array for PSD format
  const psdChildren: Layer[] = [];
  let exportedLayerCount = 0;

  if (includeReferenceLayer && originalImageUrl) {
    step += 1;
    onProgress?.(step, Math.max(1, totalSteps), '写入原图参考层...');
    const { canvas } = await renderLayerForExport({
      src: originalImageUrl,
      canvasWidth,
      canvasHeight,
      fullCanvas: true,
    });
    psdChildren.push({
      name: 'REF_Original_Character',
      hidden: true,
      opacity: 1,
      left: 0,
      top: 0,
      canvas,
    });
    exportedLayerCount += 1;
  }

  // Reverse groups so bottom-most group (10_Hat_Back) is added first and top-most (01_Hat_Front) last
  const bottomToTopGroups = [...groups].reverse();

  for (const group of bottomToTopGroups) {
    const groupLayers = layers.filter((l) => l.groupId === group.id && Boolean(l.imageUrl));
    const folderChildren: Layer[] = [];

    if (groupLayers.length > 0) {
      // Reverse layers inside group for bottom-to-top order
      const bottomToTopLayers = [...groupLayers].reverse();
      for (const layer of bottomToTopLayers) {
        if (!layer.imageUrl) continue;
        step += 1;
        onProgress?.(step, Math.max(1, totalSteps), `写入 ${layer.name}...`);

        const { canvas, left, top } = await renderLayerForExport({
          src: layer.imageUrl,
          canvasWidth,
          canvasHeight,
          cropRegion: layer.cropRegion,
          removeWhiteBg: layer.removeWhiteBg,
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
    } else if (includeUnfinishedParents) {
      const parent = parentMap.get(group.parentAssetId);
      if (parent?.imageUrl) {
        step += 1;
        onProgress?.(step, Math.max(1, totalSteps), `回退写入父层 ${parent.shortName}...`);
        const { canvas, left, top } = await renderLayerForExport({
          src: parent.imageUrl,
          canvasWidth,
          canvasHeight,
          removeWhiteBg: parent.hasWhiteBg,
          matteThreshold: parent.matteThreshold,
          fullCanvas: true,
        });

        folderChildren.push({
          name: `${group.psdFolderName}_Parent_Fallback`,
          hidden: !group.visible,
          opacity: 1,
          left,
          top,
          canvas,
        });
        exportedLayerCount += 1;
      }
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
    throw new Error('当前没有可导出的图层，请先拆分至少一个图层或勾选包含未拆父层。');
  }

  onProgress?.(totalSteps, Math.max(1, totalSteps), '正在打包二进制 PSD 文件...');

  const psd: Psd = {
    width: canvasWidth,
    height: canvasHeight,
    channels: 4,
    bitsPerChannel: 8,
    children: psdChildren,
  };

  const arrayBuffer = writePsd(psd);
  const blob = new Blob([arrayBuffer], { type: 'application/octet-stream' });
  const filename = `Live2D_Character_${exportedLayerCount}Layers.psd`;
  triggerDownload(blob, filename);

  return { exportedLayerCount, filename };
}

/**
 * Exports all ready transparent layers as full-canvas RGBA PNGs organized in Z-order folders inside a ZIP.
 */
export async function exportLayersAsZip(options: {
  groups: LayerGroup[];
  layers: SplitLayer[];
  canvasWidth: number;
  canvasHeight: number;
  onProgress?: (current: number, total: number, label: string) => void;
}): Promise<{ exportedCount: number; filename: string }> {
  const { groups, layers, canvasWidth, canvasHeight, onProgress } = options;
  const readyLayers = layers.filter((l) => Boolean(l.imageUrl));
  if (readyLayers.length === 0) {
    throw new Error('还没有已生成的精细拆分图层，请先执行至少一次拆分。');
  }

  const zip = new JSZip();
  let index = 0;

  for (const group of groups) {
    const groupLayers = layers.filter((l) => l.groupId === group.id && Boolean(l.imageUrl));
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
        cropRegion: layer.cropRegion,
        removeWhiteBg: layer.removeWhiteBg,
        matteThreshold: layer.matteThreshold,
        fullCanvas: true,
      });

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/png')
      );
      if (blob) {
        const order = String(i + 1).padStart(2, '0');
        folder.file(`${order}_${layer.psdName}.png`, blob);
      }
    }
  }

  onProgress?.(readyLayers.length, readyLayers.length, '正在生成 ZIP 压缩包...');
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const filename = `Live2D_Layers_${readyLayers.length}PNGs.zip`;
  triggerDownload(zipBlob, filename);

  return { exportedCount: readyLayers.length, filename };
}

/**
 * Computes tight non-transparent bounding box with anti-aliasing padding (default 15px, matching generate_cache.py).
 */
function trimCanvasWithPadding(
  sourceCanvas: HTMLCanvasElement,
  padding = 15,
  alphaThreshold = 8
): { canvas: HTMLCanvasElement; x: number; y: number; width: number; height: number } | null {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  const ctx = sourceCanvas.getContext('2d');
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

  const out = document.createElement('canvas');
  out.width = cropW;
  out.height = cropH;
  const outCtx = out.getContext('2d');
  if (!outCtx) return null;
  outCtx.drawImage(sourceCanvas, x0, y0, cropW, cropH, 0, 0, cropW, cropH);

  return { canvas: out, x: x0, y: y0, width: cropW, height: cropH };
}

interface ElainaSemanticSpec {
  name: string;
  depth: number;
}

const ELAINA_SEMANTIC_MAP: Record<string, ElainaSemanticSpec> = {
  // 01_Hat_Front
  'hat-pendant': { name: 'hat_front_pendant', depth: 0.18 },
  'hat-ribbon': { name: 'hat_front_ribbons', depth: 0.19 },
  'hat-crown-front': { name: 'hat_front_crown', depth: 0.21 },

  // 02_Hair_Front (must contain "front hair" for is_front_hair parallax)
  'hair-ahoge': { name: 'front hair_ahoge', depth: 0.23 },
  'hair-bangs-center': { name: 'front hair_bangs_center', depth: 0.24 },
  'hair-braid-bows': { name: 'front hair_braid_bows', depth: 0.25 },
  'hair-braid-left': { name: 'front hair_braid_l', depth: 0.26 },
  'hair-lock-right': { name: 'front hair_lock_r', depth: 0.26 },
  'hair-side-left': { name: 'front hair_side_l', depth: 0.28 },
  'hair-side-right': { name: 'front hair_side_r', depth: 0.28 },

  // 03_Head_Face
  'face-brow-l': { name: 'eyebrow-l', depth: 0.34 },
  'face-brow-r': { name: 'eyebrow-r', depth: 0.34 },
  'face-lash-l': { name: 'eyelash-l', depth: 0.35 },
  'face-lash-r': { name: 'eyelash-r', depth: 0.35 },
  'face-highlight-l': { name: 'iris_highlight-l', depth: 0.36 },
  'face-highlight-r': { name: 'iris_highlight-r', depth: 0.36 },
  'face-iris-l': { name: 'irides-l', depth: 0.37 },
  'face-iris-r': { name: 'irides-r', depth: 0.37 },
  'face-sclera-l': { name: 'eyewhite-l', depth: 0.38 },
  'face-sclera-r': { name: 'eyewhite-r', depth: 0.38 },
  'face-mouth': { name: 'mouth', depth: 0.38 },
  'face-blush': { name: 'blush', depth: 0.39 },
  'face-nose': { name: 'nose', depth: 0.39 },
  'face-ears': { name: 'ears', depth: 0.43 },
  'face-base': { name: 'face', depth: 0.41 },

  // 04_Outfit_Accessories
  'acc-brooch': { name: 'topwear_brooch', depth: 0.48 },
  'outfit-shirt-collar': { name: 'topwear_shirt_collar', depth: 0.49 },
  'acc-bow': { name: 'topwear_ribbon_bow', depth: 0.5 },

  // 05_Outfit_Front
  'outfit-cloak-front': { name: 'topwear_robe_front', depth: 0.54 },
  'outfit-sleeve-front-l': { name: 'arm_sleeve_front_l', depth: 0.55 },
  'outfit-sleeve-front-r': { name: 'arm_sleeve_front_r', depth: 0.55 },
  'outfit-shirt': { name: 'topwear_shirt', depth: 0.57 },
  'outfit-skirt': { name: 'bottomwear_skirt', depth: 0.59 },

  // 06_Boots
  'boot-left': { name: 'footwear_boot_l', depth: 0.62 },
  'boot-right': { name: 'footwear_boot_r', depth: 0.62 },

  // 07_Body_Limbs
  'body-neck': { name: 'neck', depth: 0.52 },
  'body-torso': { name: 'body_torso', depth: 0.64 },
  'body-arm-l': { name: 'arm_hand_l', depth: 0.65 },
  'body-arm-r': { name: 'arm_hand_r', depth: 0.65 },
  'body-leg-l': { name: 'leg_l', depth: 0.67 },
  'body-leg-r': { name: 'leg_r', depth: 0.67 },

  // 08_Outfit_Back
  'outfit-sleeve-back-l': { name: 'arm_sleeve_back_l', depth: 0.78 },
  'outfit-sleeve-back-r': { name: 'arm_sleeve_back_r', depth: 0.78 },
  'outfit-cloak-back-lining': { name: 'topwear_robe_back_lining', depth: 0.81 },

  // 09_Hair_Back
  'hair-back-left': { name: 'back hair_l', depth: 0.86 },
  'hair-back-right': { name: 'back hair_r', depth: 0.86 },
  'hair-back-center': { name: 'back hair_center', depth: 0.9 },

  // 10_Hat_Back
  'hat-brim-back': { name: 'hat_back_brim', depth: 0.95 },
};

const MOUTH_VARIANT_KEYS: Record<string, string> = {
  'face-mouth': 'closed',
  'mouth-a': 'a',
  'mouth-i': 'i',
  'mouth-u': 'u',
  'mouth-e': 'e',
  'mouth-o': 'o',
  'mouth-smile': 'smile',
  'mouth-pout': 'pout',
};

const EYE_VARIANT_KEYS: Record<string, { variant: string; side: 'l' | 'r' }> = {
  'eye-jitome-l': { variant: 'jitome', side: 'l' },
  'eye-jitome-r': { variant: 'jitome', side: 'r' },
  'eye-starry-l': { variant: 'starry', side: 'l' },
  'eye-starry-r': { variant: 'starry', side: 'r' },
  'eye-avert-l': { variant: 'avert', side: 'l' },
  'eye-avert-r': { variant: 'avert', side: 'r' },
  'eye-closed-smug-l': { variant: 'closed_smug', side: 'l' },
  'eye-closed-smug-r': { variant: 'closed_smug', side: 'r' },
};

function sanitizeFileSlug(name: string): string {
  return name.replace(/\s+/g, '_').replace(/[^a-zA-Z0-9_-]/g, '');
}

/**
 * Exports an Elaina 2.5D companion-stage ready `*_cache_v3.zip` skin package:
 * - 15px padded tight-cropped RGBA PNGs with semantic names (face, eyebrow-l/r, irides-l/r, front hair_*, etc.)
 * - Bottom-to-top z_index + depth gradient for 2.5D head-turn parallax
 * - mouth_variants/ (8 lip-sync shapes) & eye_variants/ (4 expression pairs)
 * - model_layout.json + composited src_img.png preview thumbnail
 */
export async function exportElainaCacheV3Zip(options: {
  groups: LayerGroup[];
  layers: SplitLayer[];
  canvasWidth: number;
  canvasHeight: number;
  skinName?: string;
  onProgress?: (current: number, total: number, label: string) => void;
}): Promise<{ baseLayerCount: number; variantCount: number; filename: string }> {
  const { groups, layers, canvasWidth, canvasHeight, onProgress } = options;
  const skinSlug = sanitizeFileSlug(options.skinName?.trim() || 'Elaina_Witch') || 'Elaina_Witch';

  const variantGroupIds = new Set(['group-eye-variants', 'group-mouth-variants']);
  const baseGroupsBottomToTop = [...groups]
    .filter((g) => !variantGroupIds.has(g.id))
    .reverse();

  // Gather base layers in strict bottom-to-top Z-order
  const orderedBaseLayers: Array<{ layer: SplitLayer; group: LayerGroup }> = [];
  for (const group of baseGroupsBottomToTop) {
    const groupLayers = layers
      .filter((l) => l.groupId === group.id && Boolean(l.imageUrl))
      .reverse();
    for (const layer of groupLayers) {
      orderedBaseLayers.push({ layer, group });
    }
  }

  const mouthLayers = layers.filter((l) => Boolean(l.imageUrl) && Boolean(MOUTH_VARIANT_KEYS[l.id]));
  const eyeLayers = layers.filter((l) => Boolean(l.imageUrl) && Boolean(EYE_VARIANT_KEYS[l.id]));

  const totalSteps = orderedBaseLayers.length + mouthLayers.length + eyeLayers.length + 2;
  let step = 0;

  const zip = new JSZip();
  const rootFolder = zip.folder(`${skinSlug}_cache_v3`) ?? zip;
  const layersFolder = rootFolder.folder('layers') ?? rootFolder;
  const mouthFolder = rootFolder.folder('mouth_variants') ?? rootFolder;
  const eyeFolder = rootFolder.folder('eye_variants') ?? rootFolder;

  // Composite default idle preview for src_img.png while rendering base layers
  const previewCanvas = document.createElement('canvas');
  previewCanvas.width = canvasWidth;
  previewCanvas.height = canvasHeight;
  const previewCtx = previewCanvas.getContext('2d');

  const layoutLayers: Array<Record<string, unknown>> = [];
  let zIndex = 0;

  for (const { layer, group } of orderedBaseLayers) {
    if (!layer.imageUrl) continue;
    step += 1;
    onProgress?.(step, totalSteps, `裁切基础层 ${layer.name}...`);

    const { canvas: fullCanvas } = await renderLayerForExport({
      src: layer.imageUrl,
      canvasWidth,
      canvasHeight,
      cropRegion: layer.cropRegion,
      removeWhiteBg: layer.removeWhiteBg,
      matteThreshold: layer.matteThreshold,
      fullCanvas: true,
    });

    if (previewCtx && layer.visible && layer.id !== 'face-blush') {
      previewCtx.globalAlpha = Math.max(0, Math.min(1, layer.opacity / 100));
      previewCtx.drawImage(fullCanvas, 0, 0);
      previewCtx.globalAlpha = 1;
    }

    const trimmed = trimCanvasWithPadding(fullCanvas, 15, 8);
    if (!trimmed) continue;

    const spec = ELAINA_SEMANTIC_MAP[layer.id] ?? {
      name: layer.psdName || layer.id,
      depth: 0.5,
    };

    const fileBase = `${String(zIndex).padStart(2, '0')}_${sanitizeFileSlug(spec.name)}.png`;
    const relPath = `layers/${fileBase}`;

    const blob = await new Promise<Blob | null>((resolve) =>
      trimmed.canvas.toBlob(resolve, 'image/png')
    );
    if (blob) {
      layersFolder.file(fileBase, blob);
    }

    layoutLayers.push({
      name: spec.name,
      source_psd_name: layer.psdName,
      group: group.psdFolderName,
      file: relPath,
      z_index: zIndex,
      depth: spec.depth,
      depth_median: spec.depth,
      visible: layer.id === 'face-blush' ? false : layer.visible,
      opacity: Math.max(0, Math.min(1, layer.opacity / 100)),
      x: trimmed.x,
      y: trimmed.y,
      width: trimmed.width,
      height: trimmed.height,
      left: trimmed.x,
      top: trimmed.y,
    });
    zIndex += 1;
  }

  // Export 8 mouth variants (tight-cropped with 15px padding)
  const mouthVariantsMeta: Record<string, Record<string, unknown>> = {};
  for (const layer of mouthLayers) {
    if (!layer.imageUrl) continue;
    const key = MOUTH_VARIANT_KEYS[layer.id];
    step += 1;
    onProgress?.(step, totalSteps, `导出口型差分 ${key}...`);

    const { canvas: fullCanvas } = await renderLayerForExport({
      src: layer.imageUrl,
      canvasWidth,
      canvasHeight,
      cropRegion: layer.cropRegion,
      removeWhiteBg: layer.removeWhiteBg,
      matteThreshold: layer.matteThreshold,
      fullCanvas: true,
    });

    const trimmed = trimCanvasWithPadding(fullCanvas, 15, 8);
    if (!trimmed) continue;

    const fileName = `${key}.png`;
    const blob = await new Promise<Blob | null>((resolve) =>
      trimmed.canvas.toBlob(resolve, 'image/png')
    );
    if (blob) {
      mouthFolder.file(fileName, blob);
    }

    mouthVariantsMeta[key] = {
      file: `mouth_variants/${fileName}`,
      x: trimmed.x,
      y: trimmed.y,
      width: trimmed.width,
      height: trimmed.height,
    };
  }

  // Export 4 eye expression variant pairs (tight-cropped with 15px padding)
  const eyeVariantsMeta: Record<string, Record<string, Record<string, unknown>>> = {};
  for (const layer of eyeLayers) {
    if (!layer.imageUrl) continue;
    const info = EYE_VARIANT_KEYS[layer.id];
    step += 1;
    onProgress?.(step, totalSteps, `导出眼部差分 ${info.variant}_${info.side}...`);

    const { canvas: fullCanvas } = await renderLayerForExport({
      src: layer.imageUrl,
      canvasWidth,
      canvasHeight,
      cropRegion: layer.cropRegion,
      removeWhiteBg: layer.removeWhiteBg,
      matteThreshold: layer.matteThreshold,
      fullCanvas: true,
    });

    const trimmed = trimCanvasWithPadding(fullCanvas, 15, 8);
    if (!trimmed) continue;

    const fileName = `${info.variant}_${info.side}.png`;
    const blob = await new Promise<Blob | null>((resolve) =>
      trimmed.canvas.toBlob(resolve, 'image/png')
    );
    if (blob) {
      eyeFolder.file(fileName, blob);
    }

    if (!eyeVariantsMeta[info.variant]) {
      eyeVariantsMeta[info.variant] = {};
    }
    eyeVariantsMeta[info.variant][info.side] = {
      file: `eye_variants/${fileName}`,
      x: trimmed.x,
      y: trimmed.y,
      width: trimmed.width,
      height: trimmed.height,
    };
  }

  // Write src_img.png composite thumbnail
  step += 1;
  onProgress?.(step, totalSteps, '生成皮肤预览图 src_img.png...');
  const previewBlob = await new Promise<Blob | null>((resolve) =>
    previewCanvas.toBlob(resolve, 'image/png')
  );
  if (previewBlob) {
    rootFolder.file('src_img.png', previewBlob);
  }

  // Write model_layout.json
  const modelLayout = {
    version: 'cache_v3',
    skin_name: skinSlug,
    canvas_width: canvasWidth,
    canvas_height: canvasHeight,
    width: canvasWidth,
    height: canvasHeight,
    padding_px: 15,
    lr_convention: 'viewer_left_is_l',
    preview_image: 'src_img.png',
    layers: layoutLayers,
    mouth_variants: mouthVariantsMeta,
    eye_variants: eyeVariantsMeta,
  };
  rootFolder.file('model_layout.json', JSON.stringify(modelLayout, null, 2));

  step += 1;
  onProgress?.(step, totalSteps, '正在打包 Elaina 2.5D cache_v3 皮肤包...');
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const filename = `${skinSlug}_cache_v3.zip`;
  triggerDownload(zipBlob, filename);

  return {
    baseLayerCount: layoutLayers.length,
    variantCount: Object.keys(mouthVariantsMeta).length + eyeLayers.length,
    filename,
  };
}

