import type {
  ApiProviderConfig,
  AssetCategory,
  AvatarBoneId,
  AvatarHitZone,
  AvatarRole,
  AvatarSide,
  ImageResolutionOption,
  LabeledReferenceImage,
  LayerGroup,
  LibraryAsset,
  MatteMode,
  RemoteModelInfo,
  RolledPromptIdea,
  SplitLayer,
  TaskRoute,
  WorkshopSettings,
  WorkspaceSnapshot,
} from "../types";
import { DEFAULT_FACE_CROP, defaultSemanticsForRole, slugify } from "../data/presets";
import {
  GEMINI_CURATED_MODELS,
  PROVIDER_PRESETS,
  VERTEX_CURATED_MODELS,
  normalizeImageSizeForModel,
} from "../utils/modelCapabilities";

const SETTINGS_STORAGE_KEY = "grimoire-atelier-settings-v2";
const LEGACY_SETTINGS_KEY = "grimoire-atelier-settings-v1";

function createDefaultProviders(): ApiProviderConfig[] {
  return [
    {
      id: "google_aistudio",
      name: "Google AI Studio",
      protocol: "gemini",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      apiKey: "",
      cachedModels: [...GEMINI_CURATED_MODELS],
    },
    {
      id: "gcp_vertex",
      name: "GCP Vertex AI",
      protocol: "vertex_ai",
      baseUrl: "https://aiplatform.googleapis.com/v1/publishers/google",
      apiKey: "",
      cachedModels: [...VERTEX_CURATED_MODELS],
    },
  ];
}

export const DEFAULT_WORKSHOP_SETTINGS: WorkshopSettings = {
  providers: createDefaultProviders(),
  generateRoute: { providerId: "google_aistudio", model: "gemini-nano-banana-3" },
  splitRoute: { providerId: "google_aistudio", model: "gemini-nano-banana-3" },
  plannerRoute: { providerId: "google_aistudio", model: "gemini-2.5-flash" },
  transparentBg: true,
  useFiducialMarkers: false,
  imageSize: "2K",
};

export function findProviderForRoute(
  settings: WorkshopSettings,
  route: TaskRoute,
): ApiProviderConfig | undefined {
  return (
    settings.providers.find((p) => p.id === route.providerId) || settings.providers[0]
  );
}

/**
 * Resolve all providers participating in batch split extraction:
 * primary `splitRoute.providerId` first, followed by any user-enabled backup providers in `splitPoolProviderIds`.
 */
export function resolveSplitProvidersPool(settings: WorkshopSettings): ApiProviderConfig[] {
  const primary = findProviderForRoute(settings, settings.splitRoute);
  const out: ApiProviderConfig[] = [];
  const seen = new Set<string>();
  const push = (p?: ApiProviderConfig) => {
    if (!p || seen.has(p.id)) return;
    seen.add(p.id);
    out.push(p);
  };
  push(primary);
  for (const id of settings.splitPoolProviderIds || []) {
    const found = settings.providers.find((p) => p.id === id && p.apiKey.trim().length > 0);
    push(found);
  }
  return out;
}

export function normalizeLoadedSettings(parsed: any): WorkshopSettings | null {
  if (!parsed || !Array.isArray(parsed.providers) || parsed.providers.length === 0) {
    return null;
  }
  const providers: ApiProviderConfig[] = parsed.providers;
  const firstId = providers[0].id;
  const fixRoute = (r: any, fallbackModel: string): TaskRoute => ({
    providerId:
      r?.providerId && providers.some((p) => p.id === r.providerId)
        ? r.providerId
        : firstId,
    model: typeof r?.model === "string" && r.model.trim() ? r.model.trim() : fallbackModel,
  });
  const splitRoute = fixRoute(parsed.splitRoute, "gemini-2.5-flash-image");
  const generateRoute = fixRoute(parsed.generateRoute, splitRoute.model);
  const plannerRoute = fixRoute(parsed.plannerRoute, "gemini-2.5-flash");
  const validPool = Array.isArray(parsed.splitPoolProviderIds)
    ? parsed.splitPoolProviderIds
        .filter((id: unknown): id is string => typeof id === "string" && id !== splitRoute.providerId)
        .filter((id: string) => providers.some((p) => p.id === id))
    : [];
  return {
    providers,
    generateRoute,
    splitRoute,
    splitPoolProviderIds: validPool,
    plannerRoute,
    transparentBg: Boolean(parsed.transparentBg),
    useFiducialMarkers: Boolean(parsed.useFiducialMarkers),
    imageSize: normalizeImageSizeForModel(splitRoute.model, parsed.imageSize || "auto"),
  };
}

export function loadWorkshopSettings(): WorkshopSettings {
  try {
    const rawV2 = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (rawV2) {
      const normalized = normalizeLoadedSettings(JSON.parse(rawV2));
      if (normalized) return normalized;
    }

    // Smoothly migrate v1 single-provider config if present
    const rawV1 = localStorage.getItem(LEGACY_SETTINGS_KEY);
    if (rawV1) {
      const old = JSON.parse(rawV1);
      const baseUrl = String(old.apiBaseUrl || PROVIDER_PRESETS[0].baseUrl);
      const isVertex = baseUrl.includes("aiplatform.googleapis.com");
      const providers = createDefaultProviders();
      const targetIdx = isVertex ? 1 : 0;
      providers[targetIdx] = {
        ...providers[targetIdx],
        baseUrl,
        apiKey: typeof old.apiKey === "string" ? old.apiKey : "",
      };
      const pid = providers[targetIdx].id;
      const imgModel = old.imageModel || "gemini-2.5-flash-image";
      const planModel = old.plannerModel || "gemini-2.5-flash";
      return {
        providers,
        generateRoute: { providerId: pid, model: imgModel },
        splitRoute: { providerId: pid, model: imgModel },
        plannerRoute: { providerId: pid, model: planModel },
        transparentBg: Boolean(old.transparentBg),
        imageSize: normalizeImageSizeForModel(imgModel, old.imageSize || "auto"),
      };
    }
  } catch {
    // fallback to defaults
  }
  return { ...DEFAULT_WORKSHOP_SETTINGS, providers: createDefaultProviders() };
}

let diskSaveTimer: number | null = null;

export function saveWorkshopSettings(settings: WorkshopSettings, immediateDisk = false): void {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore quota errors
  }

  const flushToDisk = () => {
    void fetch("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(settings),
    }).catch(() => {
      // ignore when running static without local server
    });
  };

  if (diskSaveTimer !== null) {
    window.clearTimeout(diskSaveTimer);
    diskSaveTimer = null;
  }
  if (immediateDisk) {
    flushToDisk();
  } else {
    diskSaveTimer = window.setTimeout(flushToDisk, 250);
  }
}

export async function loadDiskWorkshopSettings(): Promise<WorkshopSettings | null> {
  try {
    const res = await fetch("/api/settings");
    if (!res.ok) return null;
    const data = await res.json();
    if (!data?.exists || !data?.settings) return null;
    const normalized = normalizeLoadedSettings(data.settings);
    if (normalized) {
      try {
        localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
      } catch {
        // ignore
      }
    }
    return normalized;
  } catch {
    return null;
  }
}

export interface HealthInfo {
  ok: boolean;
  hasEnvKey: boolean;
  canImportElainaConfig?: boolean;
  defaultBaseUrl?: string;
}

export interface GenerateImageRequest {
  prompt: string;
  referenceImages: Array<string | LabeledReferenceImage>;
  aspectRatio: string;
  imageSize?: ImageResolutionOption;
}

export interface ExtractLayerRequest {
  sourceImage: string;
  referenceImage?: string;
  layerName: string;
  instruction: string;
  aspectRatio?: string;
  imageSize?: ImageResolutionOption;
  isCroppedFace?: boolean;
  useFiducialMarkers?: boolean;
  transparentBgOverride?: boolean;
  backdropMode?: "transparent" | "chroma_green" | "white";
}

const VALID_ROLES = new Set<AvatarRole>([
  "face", "eyebrow", "eyelash", "eyewhite", "iris", "iris_highlight", "nose",
  "mouth", "blush", "ear", "front_hair", "back_hair", "headwear", "neck",
  "torso", "topwear", "cloak", "sleeve", "arm", "skirt", "leg", "footwear",
  "prop", "accessory",
]);

const VALID_BONES = new Set<AvatarBoneId>([
  "feet", "torso", "waist", "neck", "head", "shoulder_l", "shoulder_r",
]);

const VALID_SIDES = new Set<AvatarSide>(["left", "right", "center"]);

const VALID_HIT_ZONES = new Set<AvatarHitZone>([
  "head", "cheek", "chest", "skirt", "thigh", "hand", "foot", "none",
]);

function normalizePlannedPayload(raw: any): { groups: LayerGroup[]; layers: SplitLayer[] } {
  const rawGroups: any[] = Array.isArray(raw?.groups) ? raw.groups : [];
  const groups: LayerGroup[] = [];
  const layers: SplitLayer[] = [];
  const usedLayerIds = new Set<string>();
  const usedGroupIds = new Set<string>();

  rawGroups.forEach((rg, gIdx) => {
    let gid = slugify(String(rg?.id || `group_${gIdx + 1}`), `group_${gIdx + 1}`);
    while (usedGroupIds.has(gid)) gid = `${gid}_${gIdx + 1}`;
    usedGroupIds.add(gid);

    const isParentGroup =
      Boolean(rg?.isParentGroup) || /00_parent|粗父层|parent/i.test(`${rg?.id || ""} ${rg?.name || ""}`);
    const isFaceGroup =
      !isParentGroup &&
      (Boolean(rg?.useLocalCrop) || /face|head|五官|脸/.test(String(rg?.name || "")));
    groups.push({
      id: gid,
      name: String(rg?.name || `分组 ${gIdx + 1}`),
      psdFolderName: String(rg?.psdFolderName || `${String(gIdx + 1).padStart(2, "0")}_${gid}`),
      description: String(rg?.description || ""),
      visible: !isParentGroup,
      expanded: gIdx < 2,
      isParentGroup,
      useLocalCrop: isFaceGroup,
      cropRegion: isFaceGroup ? DEFAULT_FACE_CROP : undefined,
      aspectRatio: isFaceGroup ? "1:1" : "2:3",
    });

    const rawLayers: any[] = Array.isArray(rg?.layers) ? rg.layers : [];
    rawLayers.forEach((rl, lIdx) => {
      const role: AvatarRole = VALID_ROLES.has(rl?.role) ? rl.role : "accessory";
      const side: AvatarSide = VALID_SIDES.has(rl?.side) ? rl.side : "center";
      const defaults = defaultSemanticsForRole(role, side);
      const bone: AvatarBoneId = VALID_BONES.has(rl?.bone) ? rl.bone : defaults.bone;
      const hitZone: AvatarHitZone = VALID_HIT_ZONES.has(rl?.hit_zone)
        ? rl.hit_zone
        : defaults.hitZone;

      let lid = slugify(String(rl?.id || rl?.psdName || `${role}_${lIdx + 1}`), `${role}_${lIdx + 1}`);
      let suffix = 2;
      while (usedLayerIds.has(lid)) {
        lid = `${slugify(String(rl?.id || role), role)}_${suffix++}`;
      }
      usedLayerIds.add(lid);

      const isCoarseParent = isParentGroup || Boolean(rl?.isCoarseParent);
      const hasCustomCrop =
        rl?.cropRegion &&
        typeof rl.cropRegion.x === "number" &&
        typeof rl.cropRegion.y === "number" &&
        typeof rl.cropRegion.w === "number" &&
        typeof rl.cropRegion.h === "number";
      const layerUseLocalCrop = !isCoarseParent && (Boolean(rl?.useLocalCrop) || isFaceGroup || hasCustomCrop);
      const layerCropRegion = layerUseLocalCrop
        ? hasCustomCrop
          ? {
              x: Math.max(0, Math.min(0.95, rl.cropRegion.x)),
              y: Math.max(0, Math.min(0.95, rl.cropRegion.y)),
              w: Math.max(0.05, Math.min(1, rl.cropRegion.w)),
              h: Math.max(0.05, Math.min(1, rl.cropRegion.h)),
            }
          : DEFAULT_FACE_CROP
        : undefined;

      layers.push({
        id: lid,
        groupId: gid,
        name: String(rl?.name || lid),
        psdName: String(rl?.psdName || lid),
        prompt: String(
          rl?.prompt || `Extract ONLY the ${rl?.name || lid} layer with clean occlusion inpainting.`,
        ),
        status: "pending",
        imageUrl: null,
        visible: !isCoarseParent && role !== "blush",
        opacity: role === "blush" ? 45 : 100,
        removeWhiteBg: false,
        matteMode: "chroma_green",
        matteThreshold: 26,
        checkedForSplit: true,
        isCoarseParent,
        sourceLayerId:
          typeof rl?.sourceLayerId === "string" && rl.sourceLayerId.trim()
            ? slugify(rl.sourceLayerId, rl.sourceLayerId)
            : undefined,
        useLocalCrop: layerUseLocalCrop,
        cropRegion: layerCropRegion,
        aspectRatio: layerUseLocalCrop ? "1:1" : "2:3",
        role,
        side,
        bone,
        hitZone,
        depth: defaults.depth,
        blendMode: "normal",
        deformer: defaults.deformer,
        variantKind: role === "blush" ? "blush" : "none",
      });
    });
  });

  if (groups.length === 0 || layers.length === 0) {
    throw new Error("AI 规划结果为空，请检查原图清晰度或重试。");
  }
  return { groups, layers };
}

class WebWorkshopTransport {
  async checkHealth(): Promise<HealthInfo | null> {
    try {
      const res = await fetch("/api/health");
      if (!res.ok) return null;
      return (await res.json()) as HealthInfo;
    } catch {
      return null;
    }
  }

  async importElainaProviders(): Promise<ApiProviderConfig[]> {
    const res = await fetch("/api/import-elaina-providers");
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `读取伊蕾娜配置失败 (HTTP ${res.status})`);
    }
    const rawList: any[] = Array.isArray(data.providers) ? data.providers : [];
    return rawList.map((item, idx) => ({
      id: slugify(`elaina_${item.name || idx}`, `elaina_${idx}`),
      name: String(item.name || `Elaina 接口 ${idx + 1}`),
      protocol:
        item.protocol === "vertex_ai" || item.protocol === "openai_compat"
          ? item.protocol
          : "gemini",
      baseUrl: String(item.baseUrl || ""),
      apiKey: String(item.apiKey || ""),
      cachedModels:
        Array.isArray(item.cachedModels) && item.cachedModels.length > 0
          ? item.cachedModels
          : item.protocol === "vertex_ai"
            ? [...VERTEX_CURATED_MODELS]
            : [],
    }));
  }

  async listModels(
    provider: ApiProviderConfig,
  ): Promise<{ models: RemoteModelInfo[]; fallbackNote?: string }> {
    const res = await fetch("/api/list-models", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `拉取模型列表失败 (HTTP ${res.status})`);
    }
    return {
      models: Array.isArray(data.models) ? data.models : [],
      fallbackNote: typeof data.fallbackNote === "string" ? data.fallbackNote : undefined,
    };
  }

  async generateImage(
    req: GenerateImageRequest,
    settings: WorkshopSettings,
  ): Promise<{ imageDataUrl: string; autoMatteRecommended: boolean }> {
    const provider = findProviderForRoute(settings, settings.generateRoute);
    if (!provider) throw new Error("请先在「回路设定」中添加接口配置。");
    const effectiveSize = normalizeImageSizeForModel(
      settings.generateRoute.model,
      req.imageSize || settings.imageSize,
    );
    const res = await fetch("/api/generate-image", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider,
        model: settings.generateRoute.model,
        prompt: req.prompt,
        referenceImages: req.referenceImages,
        aspectRatio: req.aspectRatio,
        imageSize: effectiveSize,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `立绘生图失败 (HTTP ${res.status})`);
    }
    return {
      imageDataUrl: data.imageDataUrl,
      autoMatteRecommended: Boolean(data.autoMatteRecommended),
    };
  }

  async refineImage(
    req: {
      targetImage: string;
      identityReferences?: LabeledReferenceImage[];
      instruction: string;
      history?: Array<{ role: "user" | "assistant"; text: string }>;
      targetScope: "illustration" | "layer";
      aspectRatio?: string;
      useSplitRoute?: boolean;
    },
    settings: WorkshopSettings,
  ): Promise<{ imageDataUrl: string; autoMatteRecommended: boolean }> {
    const route = req.useSplitRoute ? settings.splitRoute : settings.generateRoute;
    const provider = findProviderForRoute(settings, route);
    if (!provider) throw new Error("请先在「回路设定」中添加接口配置。");
    const effectiveSize = normalizeImageSizeForModel(route.model, settings.imageSize);
    const res = await fetch("/api/refine-image", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider,
        model: route.model,
        targetImage: req.targetImage,
        identityReferences: req.identityReferences || [],
        instruction: req.instruction,
        history: req.history || [],
        targetScope: req.targetScope,
        aspectRatio: req.aspectRatio || "2:3",
        imageSize: effectiveSize,
        transparentBg: req.useSplitRoute ? settings.transparentBg : false,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `对话微调失败 (HTTP ${res.status})`);
    }
    return {
      imageDataUrl: data.imageDataUrl,
      autoMatteRecommended: Boolean(data.autoMatteRecommended),
    };
  }

  async planLayers(
    sourceImage: string,
    settings: WorkshopSettings,
    hint?: string,
  ): Promise<{ groups: LayerGroup[]; layers: SplitLayer[] }> {
    const provider = findProviderForRoute(settings, settings.plannerRoute);
    if (!provider) throw new Error("请先在「回路设定」中添加接口配置。");
    const res = await fetch("/api/plan-layers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider,
        model: settings.plannerRoute.model,
        sourceImage,
        hint,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `图层规划失败 (HTTP ${res.status})`);
    }
    return normalizePlannedPayload(data);
  }

  async extractLayer(
    req: ExtractLayerRequest,
    settings: WorkshopSettings,
    preferredProviderIndex = 0,
  ): Promise<{
    imageDataUrl: string;
    autoMatteRecommended: boolean;
    matteMode?: MatteMode;
    providerName?: string;
  }> {
    const pool = resolveSplitProvidersPool(settings);
    if (pool.length === 0) throw new Error("请先在「回路设定」中添加接口配置。");

    const effectiveSize = normalizeImageSizeForModel(
      settings.splitRoute.model,
      req.imageSize || settings.imageSize,
    );

    const startIdx = ((preferredProviderIndex % pool.length) + pool.length) % pool.length;
    let lastErr: Error | null = null;

    for (let offset = 0; offset < pool.length; offset++) {
      const provider = pool[(startIdx + offset) % pool.length];
      const res = await fetch("/api/extract-layer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          model: settings.splitRoute.model,
          transparentBg:
            typeof req.transparentBgOverride === "boolean"
              ? req.transparentBgOverride
              : settings.transparentBg,
          ...req,
          imageSize: effectiveSize,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        return {
          imageDataUrl: data.imageDataUrl,
          autoMatteRecommended: Boolean(data.autoMatteRecommended),
          matteMode: data.matteMode === "chroma_green" ? "chroma_green" : "white",
          providerName: provider.name,
        };
      }
      const errMsg = data.error || `拆层失败 (HTTP ${res.status})`;
      lastErr = new Error(`[${provider.name}] ${errMsg}`);
      const isRetryableFailover =
        res.status === 429 ||
        res.status === 503 ||
        res.status === 500 ||
        /429|503|RESOURCE_EXHAUSTED|quota|rate|限流|负载/i.test(errMsg);
      if (!isRetryableFailover || offset === pool.length - 1) {
        throw lastErr;
      }
    }
    throw lastErr || new Error("拆层失败");
  }

  async rollCharacterPrompt(
    options: {
      theme?: string;
      characterContext?: string;
      poseMode?: "live2d_safe" | "free_illustration";
      rollHair?: boolean;
      rollOutfit?: boolean;
      rollBottom?: boolean;
      rollAccessory?: boolean;
      rollPose?: boolean;
      rollExpression?: boolean;
    },
    settings: WorkshopSettings,
  ): Promise<RolledPromptIdea> {
    const provider = findProviderForRoute(settings, settings.plannerRoute);
    if (!provider) throw new Error("请先在「回路设定」中添加规划模型接口。");
    const res = await fetch("/api/roll-prompt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider,
        model: settings.plannerRoute.model,
        mode: "character_outfit",
        ...options,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `AI Roll 提示词失败 (HTTP ${res.status})`);
    }
    return {
      title: String(data.title || "灵感装扮"),
      hairstyle: String(data.hairstyle || ""),
      outfit: String(data.outfit || ""),
      bottomFootwear: String(data.bottomFootwear || ""),
      accessory: String(data.accessory || ""),
      pose: String(data.pose || ""),
      expression: String(data.expression || ""),
      tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
    };
  }

  async rollAssetPrompt(
    options: {
      assetCategory: AssetCategory;
      theme?: string;
      characterContext?: string;
    },
    settings: WorkshopSettings,
  ): Promise<{ title: string; prompt: string; tags: string[] }> {
    const provider = findProviderForRoute(settings, settings.plannerRoute);
    if (!provider) throw new Error("请先在「回路设定」中添加规划模型接口。");
    const res = await fetch("/api/roll-prompt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider,
        model: settings.plannerRoute.model,
        mode: "standalone_asset",
        ...options,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `AI Roll 素材灵感失败 (HTTP ${res.status})`);
    }
    return {
      title: String(data.title || "创意素材"),
      prompt: String(data.prompt || ""),
      tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
    };
  }

  async listLibraryAssets(): Promise<LibraryAsset[]> {
    try {
      const res = await fetch("/api/library");
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data.items) ? data.items : [];
    } catch {
      return [];
    }
  }

  async saveLibraryAsset(input: {
    name: string;
    category: AssetCategory;
    prompt: string;
    tags: string[];
    imageDataUrl: string;
  }): Promise<LibraryAsset> {
    const res = await fetch("/api/library", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `保存素材失败 (HTTP ${res.status})`);
    }
    return data.item as LibraryAsset;
  }

  async deleteLibraryAsset(id: string): Promise<void> {
    const res = await fetch(`/api/library/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      throw new Error(`删除素材失败 (HTTP ${res.status})`);
    }
  }
}

export const workshopTransport = new WebWorkshopTransport();

// ── Full Workspace Persistence (content-addressed blobs + workspace.json) ──

const uploadedBlobCache = new Map<string, string>();

export async function persistBlobUrl(urlOrData: string | null): Promise<string | null> {
  if (!urlOrData) return null;
  if (!urlOrData.startsWith("data:")) return urlOrData;
  const cached = uploadedBlobCache.get(urlOrData);
  if (cached) return cached;
  try {
    const res = await fetch("/api/workspace/blob", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dataUrl: urlOrData }),
    });
    if (!res.ok) return urlOrData;
    const data = await res.json();
    if (typeof data?.url === "string") {
      uploadedBlobCache.set(urlOrData, data.url);
      return data.url;
    }
    return urlOrData;
  } catch {
    return urlOrData;
  }
}

export async function ensureDataUrl(urlOrData: string): Promise<string> {
  if (urlOrData.startsWith("data:")) return urlOrData;
  const res = await fetch(urlOrData);
  const blob = await res.blob();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("读取本地工作区图片失败"));
    reader.readAsDataURL(blob);
  });
}

export async function saveWorkspaceSnapshot(snapshot: WorkspaceSnapshot): Promise<void> {
  try {
    const sourceImageUrl = await persistBlobUrl(snapshot.sourceImageUrl);
    const layers = await Promise.all(
      snapshot.layers.map(async (l) => ({
        ...l,
        status: l.status === "splitting" ? ("pending" as const) : l.status,
        imageUrl: await persistBlobUrl(l.imageUrl),
      })),
    );
    const candidates = await Promise.all(
      snapshot.candidates.map(async (c) => ({
        ...c,
        imageDataUrl: (await persistBlobUrl(c.imageDataUrl)) || c.imageDataUrl,
      })),
    );
    const kit = snapshot.generateForm.kit
      ? {
          ...snapshot.generateForm.kit,
          references: await Promise.all(
            snapshot.generateForm.kit.references.map(async (r) => ({
              ...r,
              dataUrl: (await persistBlobUrl(r.dataUrl)) || r.dataUrl,
            })),
          ),
        }
      : null;
    const copilotMessages = await Promise.all(
      snapshot.copilotMessages.slice(-60).map(async (m) => ({
        ...m,
        status: m.status === "running" ? ("done" as const) : m.status,
        imageUrl: (await persistBlobUrl(m.imageUrl || null)) || undefined,
      })),
    );

    const compact: WorkspaceSnapshot = {
      ...snapshot,
      sourceImageUrl,
      layers,
      candidates,
      generateForm: { ...snapshot.generateForm, kit },
      copilotMessages,
      savedAt: Date.now(),
    };

    await fetch("/api/workspace", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(compact),
    });
  } catch {
    // ignore transient offline errors
  }
}

export async function loadWorkspaceSnapshot(): Promise<WorkspaceSnapshot | null> {
  try {
    const res = await fetch("/api/workspace");
    if (!res.ok) return null;
    const data = await res.json();
    if (!data?.exists || !data?.workspace) return null;
    return data.workspace as WorkspaceSnapshot;
  } catch {
    return null;
  }
}

export async function clearWorkspaceSnapshot(): Promise<void> {
  try {
    await fetch("/api/workspace", { method: "DELETE" });
  } catch {
    // ignore
  }
}
