import type {
  ApiProviderConfig,
  ImageResolutionOption,
  ProviderProtocol,
  RemoteModelInfo,
} from "../types";

export interface ProviderPreset {
  key: string;
  label: string;
  name: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  keyHint: string;
  defaultImageModel: string;
  defaultPlannerModel: string;
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    key: "google_aistudio",
    label: "Google AI Studio (Gemini API)",
    name: "Google AI Studio",
    protocol: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    keyHint: "AIza... 开头的 Gemini API Key",
    defaultImageModel: "gemini-nano-banana-3",
    defaultPlannerModel: "gemini-2.5-flash",
  },
  {
    key: "gcp_vertex_express",
    label: "Google Cloud Vertex AI (Express 密钥)",
    name: "GCP Vertex Express",
    protocol: "vertex_ai",
    baseUrl: "https://aiplatform.googleapis.com/v1/publishers/google",
    keyHint: "AQ.Ab8... 开头的 Vertex AI Express API Key",
    defaultImageModel: "gemini-2.5-flash-image",
    defaultPlannerModel: "gemini-2.5-flash",
  },
  {
    key: "gcp_vertex_project",
    label: "Google Cloud Vertex AI (项目 + 服务账号 JSON / OAuth)",
    name: "GCP Vertex Project",
    protocol: "vertex_ai",
    baseUrl: "https://us-central1-aiplatform.googleapis.com/v1/projects/YOUR_PROJECT_ID/locations/us-central1/publishers/google",
    keyHint: "粘贴 Service Account JSON 内容、本地 .json 路径，或 ya29... OAuth Token",
    defaultImageModel: "gemini-2.5-flash-image",
    defaultPlannerModel: "gemini-2.5-flash",
  },
  {
    key: "openai_compat",
    label: "OpenAI 兼容接口 / 第三方中转站",
    name: "OpenAI 兼容中转",
    protocol: "openai_compat",
    baseUrl: "https://api.openai.com/v1",
    keyHint: "sk-... 兼容 Bearer API Key",
    defaultImageModel: "gpt-image-1",
    defaultPlannerModel: "gpt-4o",
  },
];

export const GEMINI_CURATED_MODELS: RemoteModelInfo[] = [
  { id: "gemini-nano-banana-3", displayName: "Gemini Nano Banana 3 (原生透明 2K · 推荐拆层)" },
  { id: "gemini-3.1-flash-image-preview", displayName: "Gemini 3.1 Flash Image (Preview · 绿幕抠底)" },
  { id: "gemini-3-pro-image-preview", displayName: "Gemini 3 Pro Image (Preview · 绿幕抠底)" },
  { id: "gemini-2.5-flash-image", displayName: "Gemini 2.5 Flash Image (绿幕抠底)" },
  { id: "gemini-2.5-pro", displayName: "Gemini 2.5 Pro (视觉规划)" },
  { id: "gemini-2.5-flash", displayName: "Gemini 2.5 Flash (视觉规划)" },
];

export const VERTEX_CURATED_MODELS: RemoteModelInfo[] = [
  { id: "gemini-nano-banana-3", displayName: "Gemini Nano Banana 3 (原生透明 2K · 推荐拆层)" },
  { id: "gemini-3.1-flash-image-preview", displayName: "Gemini 3.1 Flash Image (Preview)" },
  { id: "gemini-3-pro-image-preview", displayName: "Gemini 3 Pro Image (Preview)" },
  { id: "gemini-2.5-flash-image", displayName: "Gemini 2.5 Flash Image" },
  { id: "imagen-3.0-generate-002", displayName: "Imagen 3 Generate" },
  { id: "gemini-2.5-pro", displayName: "Gemini 2.5 Pro" },
  { id: "gemini-2.5-flash", displayName: "Gemini 2.5 Flash" },
  { id: "gemini-2.5-flash-lite", displayName: "Gemini 2.5 Flash Lite" },
];

export function createProviderFromPreset(preset: ProviderPreset, suffix = ""): ApiProviderConfig {
  return {
    id: `${preset.key}${suffix ? `_${suffix}` : ""}_${Date.now().toString(36)}`,
    name: suffix ? `${preset.name} ${suffix}` : preset.name,
    protocol: preset.protocol,
    baseUrl: preset.baseUrl,
    apiKey: "",
    cachedModels:
      preset.protocol === "vertex_ai"
        ? [...VERTEX_CURATED_MODELS]
        : preset.protocol === "gemini"
          ? [...GEMINI_CURATED_MODELS]
          : [],
  };
}

export interface ModelCapabilities {
  isLikelyImageModel: boolean;
  isLikelyPlannerModel: boolean;
  /** Empty means the model uses its own fixed/default resolution and should NOT receive imageSize. */
  supportedSizes: Array<Exclude<ImageResolutionOption, "auto">>;
  sizeHint: string;
  supportsNativeTransparent: boolean;
}

export function inferModelCapabilities(modelId: string): ModelCapabilities {
  const id = modelId.trim().toLowerCase().replace(/^models\//, "");

  const isNanoBanana = id.includes("nano-banana");
  const isImageNamed =
    isNanoBanana ||
    id.includes("image") ||
    id.includes("imagen") ||
    id.includes("dall-e") ||
    id.includes("flux") ||
    id.includes("seedream");

  const isNonPlannerSpecialized =
    id.includes("embedding") ||
    id.includes("aqa") ||
    id.includes("tts") ||
    id.includes("veo") ||
    id.includes("lyria") ||
    id.includes("whisper") ||
    id.includes("computer-use") ||
    id.includes("robotics") ||
    id.includes("deep-research") ||
    id.includes("-live") ||
    id.includes("native-audio") ||
    id.includes("moderation") ||
    id.includes("rerank");

  const isLikelyPlannerModel =
    !isNonPlannerSpecialized &&
    !id.includes("imagen") &&
    !id.includes("-image") &&
    !id.includes("gpt-image") &&
    !id.includes("dall-e") &&
    !isNanoBanana &&
    (id.includes("gemini") ||
      id.includes("claude") ||
      id.includes("gpt") ||
      id.includes("qwen") ||
      id.includes("deepseek") ||
      id.includes("glm"));

  if (isNanoBanana) {
    return {
      isLikelyImageModel: true,
      isLikelyPlannerModel: false,
      supportedSizes: ["1K", "2K"],
      sizeHint: "支持 1K / 2K 及原生透明背景输出",
      supportsNativeTransparent: true,
    };
  }

  if (id.includes("gemini-3.1-flash-image")) {
    return {
      isLikelyImageModel: true,
      isLikelyPlannerModel: false,
      supportedSizes: ["512px", "1K", "2K", "4K"],
      sizeHint: "支持 512px / 1K / 2K / 4K（留「随模型默认」则由服务端决定）",
      supportsNativeTransparent: false,
    };
  }

  if (id.includes("gemini-3") && id.includes("image")) {
    return {
      isLikelyImageModel: true,
      isLikelyPlannerModel: false,
      supportedSizes: ["1K", "2K", "4K"],
      sizeHint: "支持 1K / 2K / 4K 输出档位",
      supportsNativeTransparent: false,
    };
  }

  if (id.includes("gemini-2.5-flash-image") || id.includes("gemini-2.0-flash-preview-image")) {
    return {
      isLikelyImageModel: true,
      isLikelyPlannerModel: false,
      supportedSizes: [],
      sizeHint: "该模型由服务端自动决定输出分辨率（不支持手动指定 imageSize）",
      supportsNativeTransparent: false,
    };
  }

  if (id.includes("imagen")) {
    return {
      isLikelyImageModel: true,
      isLikelyPlannerModel: false,
      supportedSizes: ["1K", "2K"],
      sizeHint: "Imagen 支持按画幅比例输出（默认 1K / 部分版本支持 2K）",
      supportsNativeTransparent: false,
    };
  }

  if (isImageNamed) {
    return {
      isLikelyImageModel: true,
      isLikelyPlannerModel: false,
      supportedSizes: ["1K", "2K", "4K"],
      sizeHint: "建议保持「随模型默认」，仅在明确支持时手动指定档位",
      supportsNativeTransparent: false,
    };
  }

  return {
    isLikelyImageModel: false,
    isLikelyPlannerModel,
    supportedSizes: [],
    sizeHint: "分辨率由所选模型默认决定",
    supportsNativeTransparent: false,
  };
}

export function normalizeImageSizeForModel(
  modelId: string,
  currentSize: ImageResolutionOption,
): ImageResolutionOption {
  const caps = inferModelCapabilities(modelId);
  if (currentSize === "auto") return "auto";
  if (caps.supportedSizes.includes(currentSize)) return currentSize;
  return "auto";
}

export function sortModelsForRole(
  models: RemoteModelInfo[],
  role: "image" | "planner",
): RemoteModelInfo[] {
  const rank = (idRaw: string): number => {
    const id = idRaw.toLowerCase();
    const caps = inferModelCapabilities(id);
    if (role === "image") {
      if (id.includes("nano-banana")) return 0;
      if (id.includes("gemini-3") && id.includes("image")) return 1;
      if (id.includes("gemini-2.5-flash-image")) return 2;
      if (caps.isLikelyImageModel) return 3;
      return 9;
    }
    if (!caps.isLikelyPlannerModel) return 9;
    if (id === "gemini-2.5-flash" || id === "gemini-2.5-pro") return 0;
    if (id.includes("gemini-3") && (id.includes("flash") || id.includes("pro"))) return 1;
    if (id.includes("gemini-2.5") || id.includes("gpt-4o") || id.includes("claude")) return 2;
    return 3;
  };

  return [...models].sort((a, b) => {
    const ra = rank(a.id);
    const rb = rank(b.id);
    if (ra !== rb) return ra - rb;
    return a.id.localeCompare(b.id);
  });
}
