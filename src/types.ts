export type AvatarRole =
  | "face"
  | "eyebrow"
  | "eyelash"
  | "eyewhite"
  | "iris"
  | "iris_highlight"
  | "nose"
  | "mouth"
  | "blush"
  | "ear"
  | "front_hair"
  | "back_hair"
  | "headwear"
  | "neck"
  | "torso"
  | "topwear"
  | "cloak"
  | "sleeve"
  | "arm"
  | "skirt"
  | "leg"
  | "footwear"
  | "prop"
  | "accessory";

export type AvatarSide = "left" | "right" | "center";

export type AvatarBoneId =
  | "feet"
  | "torso"
  | "waist"
  | "neck"
  | "head"
  | "shoulder_l"
  | "shoulder_r";

export type AvatarHitZone =
  | "head"
  | "cheek"
  | "chest"
  | "skirt"
  | "thigh"
  | "hand"
  | "foot"
  | "none";

export type BlendMode = "normal" | "multiply" | "screen";

export type SoftStripChannel =
  | "hair_front"
  | "hair_back"
  | "skirt"
  | "cloak"
  | "sleeve"
  | "ribbon"
  | "headwear";

export type AvatarDeformer =
  | { type: "none" }
  | {
      type: "soft_strip";
      channel: SoftStripChannel;
      pin_top_v: number;
      sway_gain: number;
      flutter_gain: number;
    };

export type VariantKind = "none" | "mouth" | "eye" | "blush";
export type MatteMode = "white" | "chroma_green";

export interface CropRegion {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LayerGroup {
  id: string;
  name: string;
  psdFolderName: string;
  description: string;
  visible: boolean;
  expanded: boolean;
  /** True for Stage 1 coarse parent group (hidden from composite/export, feeds Stage 2 child layers). */
  isParentGroup?: boolean;
  useLocalCrop?: boolean;
  cropRegion?: CropRegion;
  aspectRatio?: string;
}

export type LayerStatus = "pending" | "splitting" | "done" | "error";

export interface SplitLayer {
  id: string;
  groupId: string;
  name: string;
  psdName: string;
  prompt: string;
  status: LayerStatus;
  imageUrl: string | null;
  errorMessage?: string;
  visible: boolean;
  opacity: number;
  removeWhiteBg: boolean;
  /** Keying color when removeWhiteBg is enabled ("chroma_green" protects silver hair/white shirts). */
  matteMode?: MatteMode;
  matteThreshold: number;
  checkedForSplit: boolean;
  /** True for Stage 1 coarse parent layers (de-occluded source for Stage 2 fine children). */
  isCoarseParent?: boolean;
  useLocalCrop?: boolean;
  cropRegion?: CropRegion;
  aspectRatio?: string;
  /** Optional parent layer ID for hierarchical peeling (uses parent's extracted image instead of full source). */
  sourceLayerId?: string;
  role: AvatarRole;
  side: AvatarSide;
  bone: AvatarBoneId;
  hitZone: AvatarHitZone;
  depth: number;
  blendMode: BlendMode;
  deformer: AvatarDeformer;
  variantKind: VariantKind;
  variantSlot?: string;
}

export type CanvasViewMode = "composite" | "compare" | "diff" | "grid" | "alpha";
export type CanvasBackground = "checker-dark" | "checker-light" | "obsidian" | "parchment";

export type ImageResolutionOption = "auto" | "512px" | "1K" | "2K" | "4K";

export type ProviderProtocol = "gemini" | "vertex_ai" | "openai_compat";

export interface RemoteModelInfo {
  id: string;
  displayName?: string;
  description?: string;
  supportedMethods?: string[];
}

export interface ApiProviderConfig {
  id: string;
  name: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  apiKey: string;
  cachedModels?: RemoteModelInfo[];
}

export interface TaskRoute {
  providerId: string;
  model: string;
}

export interface WorkshopSettings {
  providers: ApiProviderConfig[];
  generateRoute: TaskRoute;
  splitRoute: TaskRoute;
  /** Optional extra provider IDs that share batch split load via round-robin + 429 failover. */
  splitPoolProviderIds?: string[];
  plannerRoute: TaskRoute;
  transparentBg: boolean;
  /** Optional 4-corner neon calibration squares (default OFF; enable only if a layer zooms/drifts). */
  useFiducialMarkers?: boolean;
  imageSize: ImageResolutionOption;
}

export interface GeneratedCandidate {
  id: string;
  imageDataUrl: string;
  prompt: string;
  aspectRatio: string;
  createdAt: number;
}

export interface AvatarPackageMeta {
  id: string;
  displayName: string;
  order: number;
  summary: string;
  prompt: string;
  defaultMood: string;
  autoFixChirality: boolean;
}

export interface SpatialValidationIssue {
  severity: "error" | "warning";
  layerId?: string;
  message: string;
}

export interface DerivedBone {
  id: AvatarBoneId;
  parent: AvatarBoneId | null;
  pivot: [number, number];
  kind: string;
}

export type KitReferenceRole =
  | "identity_face"
  | "identity_body"
  | "identity_hair"
  | "canon_detail"
  | "style"
  | "palette";

export interface KitReference {
  id: string;
  file: string;
  label: string;
  role: KitReferenceRole;
  default_enabled: boolean;
  instruction: string;
  width?: number;
  height?: number;
  /** Runtime loaded data URL in browser memory (stripped on kit.json serialization). */
  dataUrl: string;
}

export interface KitPromptModule {
  id: string;
  label: string;
  prompt: string;
  default?: boolean;
  linked_refs?: string[];
}

export interface KitAccessoryModule {
  id: string;
  label: string;
  prompt: string;
  default_enabled: boolean;
  linked_refs?: string[];
}

export interface KitPreset {
  id: string;
  label: string;
  hairstyle_id?: string | null;
  outfit_id?: string | null;
  accessory_ids?: string[];
  reference_ids?: string[];
  custom_prompt?: string;
  use_live2d_framing?: boolean;
}

export type PoseMode = "live2d_safe" | "free_illustration";

export interface CharacterKit {
  id: string;
  display_name: string;
  series?: string;
  notes?: string;
  identity: {
    prompt_zh: string;
    prompt_en?: string;
    negative?: string;
    editable_traits?: string[];
    proportions_hint?: string;
    traits?: {
      eyes?: string;
      hair_color?: string;
      art_style?: string;
      body_frame?: string;
    };
  };
  references: KitReference[];
  modules: {
    hairstyles: KitPromptModule[];
    outfits: KitPromptModule[];
    accessories: KitAccessoryModule[];
  };
  presets: KitPreset[];
}

export interface LabeledReferenceImage {
  dataUrl: string;
  label?: string;
  role?: KitReferenceRole | "custom";
  instruction?: string;
}

export type AssetCategory = "outfit" | "hairstyle" | "accessory" | "prop" | "style";

export interface LibraryAsset {
  id: string;
  name: string;
  category: AssetCategory;
  prompt: string;
  tags: string[];
  imageUrl: string;
  createdAt: number;
}

export interface RolledPromptIdea {
  title: string;
  hairstyle: string;
  outfit: string;
  bottomFootwear: string;
  accessory: string;
  pose: string;
  expression: string;
  tags: string[];
}

export interface CopilotStep {
  id: string;
  label: string;
  status: "running" | "done" | "error";
  detail?: string;
}

export interface CopilotMessage {
  id: string;
  role: "user" | "assistant" | "workflow";
  title?: string;
  text: string;
  status?: "running" | "done" | "error";
  startedAt?: number;
  durationSec?: number;
  steps?: CopilotStep[];
  imageUrl?: string;
  targetScope?: "illustration" | "layer";
  version?: number;
  createdAt: number;
}

export interface GenerateFormSnapshot {
  kit: CharacterKit | null;
  enabledKitRefIds: string[];
  // Fine-grained identity & rendering overrides (empty = follow kit/reference default)
  eyeStyleText: string;
  hairColorText: string;
  artStyleText: string;
  bodyFrameText: string;
  // Pose & Action controls
  poseMode: PoseMode;
  poseId: string;
  poseText: string;
  // Styling modules
  hairstyleId: string;
  hairstyleText: string;
  outfitId: string;
  outfitText: string;
  bottomFootwearText: string;
  enabledAccessoryIds: string[];
  rolledAccessoryText: string;
  expressionText: string;
  prompt: string;
  manualFinalPrompt: string | null;
  appendLive2dSpec: boolean;
  aspectRatio: string;
  rollCount: 1 | 2 | 4;
}

export interface WorkspaceSnapshot {
  activeTab: "generate" | "split" | "library";
  sourceImageUrl: string | null;
  canvasSize: { width: number; height: number };
  groups: LayerGroup[];
  layers: SplitLayer[];
  selectedLayerId: string | null;
  candidates: GeneratedCandidate[];
  selectedCandidateId: string | null;
  attachedAssetIds: string[];
  generateForm: GenerateFormSnapshot;
  copilotMessages: CopilotMessage[];
  savedAt: number;
}
