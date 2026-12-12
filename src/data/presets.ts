import type {
  AvatarBoneId,
  AvatarDeformer,
  AvatarHitZone,
  AvatarRole,
  AvatarSide,
  CropRegion,
  LayerGroup,
  SoftStripChannel,
  SplitLayer,
} from "../types";

export const DEFAULT_FACE_CROP: CropRegion = {
  x: 0.32,
  y: 0.06,
  w: 0.36,
  h: 0.24,
};

export const ROLE_OPTIONS: Array<{ value: AvatarRole; label: string }> = [
  { value: "face", label: "脸部底色 (face)" },
  { value: "eyebrow", label: "眉毛 (eyebrow)" },
  { value: "eyelash", label: "睫毛/眼眶 (eyelash)" },
  { value: "eyewhite", label: "眼白 (eyewhite)" },
  { value: "iris", label: "虹膜/瞳孔 (iris)" },
  { value: "iris_highlight", label: "瞳孔高光 (iris_highlight)" },
  { value: "nose", label: "鼻子 (nose)" },
  { value: "mouth", label: "嘴巴 (mouth)" },
  { value: "blush", label: "腮红 (blush)" },
  { value: "ear", label: "耳朵 (ear)" },
  { value: "front_hair", label: "前发/鬓角 (front_hair)" },
  { value: "back_hair", label: "后发 (back_hair)" },
  { value: "headwear", label: "头饰/帽子 (headwear)" },
  { value: "neck", label: "颈部 (neck)" },
  { value: "torso", label: "躯干素体 (torso)" },
  { value: "topwear", label: "上装/领口 (topwear)" },
  { value: "cloak", label: "外套/披风 (cloak)" },
  { value: "sleeve", label: "衣袖 (sleeve)" },
  { value: "arm", label: "手臂/手 (arm)" },
  { value: "skirt", label: "裙摆/下装 (skirt)" },
  { value: "leg", label: "腿部 (leg)" },
  { value: "footwear", label: "鞋袜/靴子 (footwear)" },
  { value: "prop", label: "手持道具 (prop)" },
  { value: "accessory", label: "饰品/胸针 (accessory)" },
];

export const BONE_OPTIONS: Array<{ value: AvatarBoneId; label: string }> = [
  { value: "head", label: "头部 (head)" },
  { value: "neck", label: "颈部 (neck)" },
  { value: "torso", label: "躯干 (torso)" },
  { value: "waist", label: "腰臀 (waist)" },
  { value: "shoulder_l", label: "角色左肩 (shoulder_l)" },
  { value: "shoulder_r", label: "角色右肩 (shoulder_r)" },
  { value: "feet", label: "双足根骨 (feet)" },
];

export const SIDE_OPTIONS: Array<{ value: AvatarSide; label: string }> = [
  { value: "center", label: "居中 (center)" },
  { value: "left", label: "角色左侧 (left · 画面偏右)" },
  { value: "right", label: "角色右侧 (right · 画面偏左)" },
];

export const HIT_ZONE_OPTIONS: Array<{ value: AvatarHitZone; label: string }> = [
  { value: "none", label: "无互动区 (none)" },
  { value: "head", label: "头部 (head)" },
  { value: "cheek", label: "脸颊 (cheek)" },
  { value: "chest", label: "胸口/领口 (chest)" },
  { value: "skirt", label: "裙摆 (skirt)" },
  { value: "thigh", label: "腿部 (thigh)" },
  { value: "hand", label: "手臂/手 (hand)" },
  { value: "foot", label: "足部 (foot)" },
];

export const SOFT_CHANNEL_OPTIONS: Array<{ value: SoftStripChannel; label: string }> = [
  { value: "hair_front", label: "前发物理 (hair_front)" },
  { value: "hair_back", label: "后发物理 (hair_back)" },
  { value: "skirt", label: "裙摆物理 (skirt)" },
  { value: "cloak", label: "外套/披风物理 (cloak)" },
  { value: "sleeve", label: "衣袖物理 (sleeve)" },
  { value: "ribbon", label: "丝带/领结物理 (ribbon)" },
  { value: "headwear", label: "帽饰物理 (headwear)" },
];

export const MOUTH_VARIANT_SLOTS = ["a", "i", "u", "e", "o", "smile", "pout", "closed"];
export const EYE_VARIANT_PRESETS = ["jitome", "starry", "avert", "closed_smug"];

export function buildEyeVariantPairedPrompt(slot: string): string {
  switch (slot) {
    case "jitome":
      return [
        "Locate BOTH eyes on the character's face in Image 1 at their EXACT original pixel positions and head tilt.",
        "Replace BOTH eyes TOGETHER with a deadpan half-lidded anime 'jitome' (ジト目) expression: flat straight horizontal thick dark-brown upper eyelashes lowering over the upper third of both irises, keeping the exact same ash-violet-blue iris color, soft sclera, and delicate anime lineart.",
        "Keep BOTH left and right eyes 100% symmetric in height, width, and gaze direction.",
        "Erase all face skin, forehead, eyebrows, nose, mouth, blush, hair, and background so ONLY the two complete jitome eyes remain.",
      ].join("\n");
    case "starry":
      return [
        "Locate BOTH eyes on the character's face in Image 1 at their EXACT original pixel positions and head tilt.",
        "Replace BOTH eyes TOGETHER with sparkling excited starry anime eyes: keep the exact same ash-violet-blue iris color, crisp dark-brown upper/lower eyelashes, and soft sclera, and add bright luminous white 4-point star catchlights with tiny shimmering sparkles inside BOTH pupils.",
        "Keep BOTH left and right eyes 100% symmetric in size, sparkle placement, and gaze direction.",
        "Erase all face skin, forehead, eyebrows, nose, mouth, blush, hair, and background so ONLY the two complete starry eyes remain.",
      ].join("\n");
    case "avert":
      return [
        "Locate BOTH eyes on the character's face in Image 1 at their EXACT original pixel positions and head tilt.",
        "Replace BOTH eyes TOGETHER with a shy averted-gaze anime eye expression: keep the exact same upper/lower dark-brown eyelashes, sclera shape, and ash-violet-blue iris color, but shift BOTH irises gently to the viewer's left side looking slightly away in a bashful glance.",
        "Keep BOTH left and right eyes 100% consistent in gaze direction, size, and anime lineart.",
        "Erase all face skin, forehead, eyebrows, nose, mouth, blush, hair, and background so ONLY the two complete averted-gaze eyes remain.",
      ].join("\n");
    case "closed_smug":
      return [
        "Locate BOTH eyes on the character's face in Image 1 at their EXACT original pixel positions and head tilt.",
        "Replace BOTH eyes TOGETHER with gently closed confident smiling/smug anime eye arcs: smooth graceful upward-curved dark-brown closed eyelash lines with tiny outer lash flicks and delicate upper eyelid crease lines (zero open sclera or iris visible).",
        "Keep BOTH left and right closed eye arcs 100% symmetric in thickness, curvature, and head tilt.",
        "Erase all face skin, forehead, eyebrows, nose, mouth, blush, hair, and background so ONLY the two complete closed smiling eye arcs remain.",
      ].join("\n");
    default:
      return [
        `Locate BOTH eyes on the character's face in Image 1 at their EXACT original pixel positions and replace BOTH eyes TOGETHER with the "${slot}" anime eye expression matching the original art style and head tilt.`,
        "Erase all face skin, eyebrows, nose, mouth, blush, hair, and background so ONLY both complete eyes remain.",
      ].join("\n");
  }
}

export function createExpressionVariantGroups(
  headCropRegion: CropRegion = DEFAULT_FACE_CROP,
): { groups: LayerGroup[]; layers: SplitLayer[] } {
  const groups: LayerGroup[] = [
    {
      id: "group-variants-mouth",
      name: "02B · 口型差分 (8 口型)",
      psdFolderName: "02B_Mouth_Variants",
      description: "桌宠说话口型与情绪嘴型差分（默认隐藏，导出自动打包到 assets/mouth/*.png）。",
      visible: false,
      expanded: true,
      useLocalCrop: true,
      cropRegion: headCropRegion,
      aspectRatio: "1:1",
    },
    {
      id: "group-variants-eye",
      name: "02C · 眼部表情差分 (4 组对称)",
      psdFolderName: "02C_Eye_Variants",
      description: "半眯眼/星星眼/移开视线/闭眼得意，支持成对提取并沿鼻梁中线自动切分（导出到 assets/eye/*.png）。",
      visible: false,
      expanded: true,
      useLocalCrop: true,
      cropRegion: headCropRegion,
      aspectRatio: "1:1",
    },
  ];

  const mouthSpecs: Array<{ slot: string; name: string; desc: string }> = [
    {
      slot: "a",
      name: "口型·A (张口)",
      desc: "a cute medium-open oval anime vowel 'A' speaking mouth with soft coral-pink interior, subtle lighter tongue tint, and delicate thin warm-brown lineart matching the original style",
    },
    {
      slot: "i",
      name: "口型·I (扁微笑)",
      desc: "a gentle anime vowel 'I' speaking mouth with a slightly wide narrow horizontal opening showing a clean hint of white upper teeth and delicate thin warm-brown lineart",
    },
    {
      slot: "u",
      name: "口型·U (小圆口)",
      desc: "a tiny rounded oval anime vowel 'U' speaking mouth with a small soft coral-pink interior and delicate thin warm-brown lineart",
    },
    {
      slot: "e",
      name: "口型·E (半开)",
      desc: "a soft medium-wide semi-open anime vowel 'E' speaking mouth with soft coral-pink interior and delicate thin warm-brown lineart",
    },
    {
      slot: "o",
      name: "口型·O (竖圆口)",
      desc: "a cute vertical-oval rounded anime vowel 'O' speaking mouth with soft coral-pink interior and delicate thin warm-brown lineart",
    },
    {
      slot: "smile",
      name: "口型·微笑",
      desc: "a delicate gentle closed anime smile line with a subtle graceful upward curve matching the character's refined elegant personality and thin warm-brown lineart",
    },
    {
      slot: "pout",
      name: "口型·嘟嘴",
      desc: "a subtle cute pouting/sulking closed anime mouth with a tiny slightly downward-curved thin warm-brown line matching the original style",
    },
    {
      slot: "closed",
      name: "口型·默认闭嘴",
      desc: "the exact original understated closed neutral mouth line at the same pixel coordinate, preserving its crisp thin warm-brown stroke",
    },
  ];

  const layers: SplitLayer[] = [];

  for (const spec of mouthSpecs) {
    layers.push(
      makeLayer({
        id: `mouth_${spec.slot}`,
        groupId: "group-variants-mouth",
        name: spec.name,
        psdName: `Mouth_${spec.slot}`,
        role: "mouth",
        side: "center",
        depth: 0.38,
        visible: false,
        removeWhiteBg: false,
        matteMode: "chroma_green",
        variantKind: "mouth",
        variantSlot: spec.slot,
        useLocalCrop: true,
        cropRegion: headCropRegion,
        aspectRatio: "1:1",
        prompt: `Locate the EXACT pixel position of the existing small mouth on the lower face in Image 1. Replace ONLY that mouth with ${spec.desc}, keeping the EXACT SAME facial coordinate and proportional size. Erase all face skin, eyes, eyebrows, nose, blush, ears, hair, and background completely.`,
      }),
    );
  }

  const eyeSpecs: Array<{ slot: string; zh: string }> = [
    { slot: "jitome", zh: "半眯眼" },
    { slot: "starry", zh: "星星眼" },
    { slot: "avert", zh: "移开视线" },
    { slot: "closed_smug", zh: "闭眼得意" },
  ];

  for (const spec of eyeSpecs) {
    const pairedPrompt = buildEyeVariantPairedPrompt(spec.slot);
    layers.push(
      makeLayer({
        id: `eye_${spec.slot}_l`,
        groupId: "group-variants-eye",
        name: `${spec.zh}·左眼`,
        psdName: `Eye_${spec.slot}_L`,
        role: "eyelash",
        side: "left",
        depth: 0.35,
        visible: false,
        removeWhiteBg: false,
        matteMode: "chroma_green",
        variantKind: "eye",
        variantSlot: spec.slot,
        useLocalCrop: true,
        cropRegion: headCropRegion,
        aspectRatio: "1:1",
        prompt: pairedPrompt,
      }),
      makeLayer({
        id: `eye_${spec.slot}_r`,
        groupId: "group-variants-eye",
        name: `${spec.zh}·右眼`,
        psdName: `Eye_${spec.slot}_R`,
        role: "eyelash",
        side: "right",
        depth: 0.35,
        visible: false,
        removeWhiteBg: false,
        matteMode: "chroma_green",
        variantKind: "eye",
        variantSlot: spec.slot,
        useLocalCrop: true,
        cropRegion: headCropRegion,
        aspectRatio: "1:1",
        prompt: pairedPrompt,
      }),
    );
  }

  return { groups, layers };
}

export function defaultSemanticsForRole(
  role: AvatarRole,
  side: AvatarSide = "center",
): {
  bone: AvatarBoneId;
  hitZone: AvatarHitZone;
  depth: number;
  deformer: AvatarDeformer;
} {
  switch (role) {
    case "headwear":
      return {
        bone: "head",
        hitZone: "head",
        depth: 0.2,
        deformer: { type: "soft_strip", channel: "headwear", pin_top_v: 0.45, sway_gain: 0.4, flutter_gain: 0.35 },
      };
    case "front_hair":
      return {
        bone: "head",
        hitZone: "head",
        depth: 0.26,
        deformer: { type: "soft_strip", channel: "hair_front", pin_top_v: 0.22, sway_gain: 0.9, flutter_gain: 0.7 },
      };
    case "back_hair":
      return {
        bone: "head",
        hitZone: "head",
        depth: 0.84,
        deformer: { type: "soft_strip", channel: "hair_back", pin_top_v: 0.25, sway_gain: 1.15, flutter_gain: 0.85 },
      };
    case "eyebrow":
    case "eyelash":
    case "eyewhite":
    case "iris":
    case "iris_highlight":
    case "nose":
    case "mouth":
    case "blush":
    case "face":
    case "ear":
      return { bone: "head", hitZone: "cheek", depth: 0.38, deformer: { type: "none" } };
    case "neck":
      return { bone: "neck", hitZone: "chest", depth: 0.52, deformer: { type: "none" } };
    case "topwear":
    case "torso":
      return { bone: "torso", hitZone: "chest", depth: 0.56, deformer: { type: "none" } };
    case "accessory":
      return {
        bone: "torso",
        hitZone: "chest",
        depth: 0.49,
        deformer: { type: "soft_strip", channel: "ribbon", pin_top_v: 0.35, sway_gain: 0.65, flutter_gain: 0.55 },
      };
    case "cloak":
      return {
        bone: "torso",
        hitZone: "chest",
        depth: 0.58,
        deformer: { type: "soft_strip", channel: "cloak", pin_top_v: 0.2, sway_gain: 1.05, flutter_gain: 0.8 },
      };
    case "sleeve":
      return {
        bone: side === "left" ? "shoulder_l" : side === "right" ? "shoulder_r" : "torso",
        hitZone: "hand",
        depth: 0.55,
        deformer: { type: "soft_strip", channel: "sleeve", pin_top_v: 0.25, sway_gain: 0.85, flutter_gain: 0.65 },
      };
    case "arm":
    case "prop":
      return {
        bone: side === "left" ? "shoulder_l" : side === "right" ? "shoulder_r" : "torso",
        hitZone: "hand",
        depth: 0.65,
        deformer: { type: "none" },
      };
    case "skirt":
      return {
        bone: "waist",
        hitZone: "skirt",
        depth: 0.6,
        deformer: { type: "soft_strip", channel: "skirt", pin_top_v: 0.18, sway_gain: 1.0, flutter_gain: 0.85 },
      };
    case "leg":
      return { bone: "feet", hitZone: "thigh", depth: 0.67, deformer: { type: "none" } };
    case "footwear":
      return { bone: "feet", hitZone: "foot", depth: 0.63, deformer: { type: "none" } };
  }
}

export function slugify(input: string, fallback = "layer"): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^[^a-z0-9]+/, "")
    .replace(/_+/g, "_")
    .replace(/_+$/, "");
  return cleaned || fallback;
}

function makeLayer(
  partial: Pick<SplitLayer, "id" | "groupId" | "name" | "psdName" | "role" | "side" | "prompt"> &
    Partial<SplitLayer>,
): SplitLayer {
  const defaults = defaultSemanticsForRole(partial.role, partial.side);
  return {
    status: "pending",
    imageUrl: null,
    visible: true,
    opacity: 100,
    removeWhiteBg: true,
    matteThreshold: 22,
    checkedForSplit: true,
    bone: defaults.bone,
    hitZone: defaults.hitZone,
    depth: defaults.depth,
    blendMode: "normal",
    deformer: defaults.deformer,
    variantKind: "none",
    ...partial,
  };
}

/**
 * Garment-neutral standard layered avatar template (zero bundled PNGs, zero forced cloak/hat).
 * Users can freely add/remove groups (e.g., headwear, cloak, props) or replace via AI Visual Auto-Planner.
 */
export function createStandardTemplate(): { groups: LayerGroup[]; layers: SplitLayer[] } {
  const groups: LayerGroup[] = [
    {
      id: "group-parents",
      name: "阶段一 · 粗父层（仅作拆层输入源）",
      psdFolderName: "00_Parents",
      description: "先拆出 6 个互不遮挡的干净粗父层并检视确认，阶段二细层将自动挂载对应父层递归拆分（不参与最终合成与导出）。",
      visible: false,
      expanded: true,
      isParentGroup: true,
    },
    {
      id: "group-front-hair",
      name: "前发与鬓角",
      psdFolderName: "01_Hair_Front",
      description: "刘海、呆毛与左右侧发，绑定头部并附带前发物理。",
      visible: true,
      expanded: true,
    },
    {
      id: "group-face",
      name: "头部与五官",
      psdFolderName: "02_Head_Face",
      description: "眉、睫毛、眼白、虹膜、高光、鼻、嘴、腮红与补全后的裸脸底。",
      visible: true,
      expanded: true,
      useLocalCrop: true,
      cropRegion: DEFAULT_FACE_CROP,
      aspectRatio: "1:1",
    },
    {
      id: "group-outfit",
      name: "上装、下装与饰品",
      psdFolderName: "03_Outfit",
      description: "依据当前服饰按需调整：可增删领结、外套、衣袖或裙摆图层。",
      visible: true,
      expanded: false,
    },
    {
      id: "group-body",
      name: "素体、四肢与鞋袜",
      psdFolderName: "04_Body_Limbs",
      description: "颈部、躯干、左右手臂、左右双腿与鞋袜。",
      visible: true,
      expanded: false,
    },
    {
      id: "group-back-hair",
      name: "后发大底",
      psdFolderName: "05_Hair_Back",
      description: "位于躯干与衣物后方的完整后发，需补全颈肩遮挡区域。",
      visible: true,
      expanded: false,
    },
  ];

  const layers: SplitLayer[] = [
    // Stage 1: Clean De-Occluded Coarse Parent Layers
    makeLayer({
      id: "parent_front_hair",
      groupId: "group-parents",
      name: "父层·前发整体",
      psdName: "Parent_Front_Hair",
      role: "front_hair",
      side: "center",
      visible: false,
      isCoarseParent: true,
      prompt: "Extract ONLY the complete front hair group (forehead bangs, ahoge, and left/right side hair locks). Remove head, face, eyes, clothing, and back hair.",
    }),
    makeLayer({
      id: "parent_head_face",
      groupId: "group-parents",
      name: "父层·无刘海头部五官",
      psdName: "Parent_Head_Face",
      role: "face",
      side: "center",
      visible: false,
      isCoarseParent: true,
      prompt: "Extract ONLY the complete head and face WITH ALL facial features intact (eyebrows, eyelashes, eyes, nose, mouth, ears) while COMPLETELY REMOVING all front bangs, side hair, hat, and back hair. Seamlessly reconstruct the forehead skin and eyebrow arcs behind the bangs.",
    }),
    makeLayer({
      id: "parent_outfit",
      groupId: "group-parents",
      name: "父层·完整服饰",
      psdName: "Parent_Outfit",
      role: "topwear",
      side: "center",
      visible: false,
      isCoarseParent: true,
      prompt: "Extract ONLY the complete clothing ensemble (jacket/cardigan, blouse/collar, skirt, ribbons/accessories) while removing all hair strands, head, hands, and legs. Cleanly inpaint hair-occluded collar and shoulder cloth.",
    }),
    makeLayer({
      id: "parent_body",
      groupId: "group-parents",
      name: "父层·素体四肢",
      psdName: "Parent_Body",
      role: "torso",
      side: "center",
      visible: false,
      isCoarseParent: true,
      prompt: "Extract ONLY the neck, arms/hands, and legs cleanly separated from clothing and hair. Reconstruct upper thighs slightly under the skirt hem and neck cleanly under the collar.",
    }),
    makeLayer({
      id: "parent_back_hair",
      groupId: "group-parents",
      name: "父层·后发整体",
      psdName: "Parent_Back_Hair",
      role: "back_hair",
      side: "center",
      visible: false,
      isCoarseParent: true,
      prompt: "Extract ONLY the complete back hair and braids behind the head, neck, and shoulders. Cleanly inpaint back hair strands occluded by the body and remove all front bangs, face, and clothes.",
    }),
    makeLayer({
      id: "parent_shoes",
      groupId: "group-parents",
      name: "父层·双鞋/靴子",
      psdName: "Parent_Shoes",
      role: "footwear",
      side: "center",
      visible: false,
      isCoarseParent: true,
      prompt: "Extract ONLY both shoes/boots with clean hollow ankle openings. Remove legs, socks above the shoe collar, skirt/cloak hems, and background.",
    }),

    // Front Hair
    makeLayer({
      id: "front_hair_bangs",
      groupId: "group-front-hair",
      name: "前发刘海",
      psdName: "Hair_Front_Bangs",
      role: "front_hair",
      side: "center",
      depth: 0.24,
      sourceLayerId: "parent_front_hair",
      prompt: "Extract ONLY the forehead front bangs and ahoge strands above the eyes. Exclude outer side locks, face, and back hair.",
    }),
    makeLayer({
      id: "front_hair_side_l",
      groupId: "group-front-hair",
      name: "角色左侧鬓发",
      psdName: "Hair_Side_L",
      role: "front_hair",
      side: "left",
      depth: 0.27,
      sourceLayerId: "parent_front_hair",
      prompt: "Extract ONLY the character's LEFT side hair lock (on the viewer's RIGHT side of the face). Remove bangs, face, and back hair.",
    }),
    makeLayer({
      id: "front_hair_side_r",
      groupId: "group-front-hair",
      name: "角色右侧鬓发",
      psdName: "Hair_Side_R",
      role: "front_hair",
      side: "right",
      depth: 0.27,
      sourceLayerId: "parent_front_hair",
      prompt: "Extract ONLY the character's RIGHT side hair lock (on the viewer's LEFT side of the face). Remove bangs, face, and back hair.",
    }),

    // Face
    makeLayer({
      id: "eyebrow_l",
      groupId: "group-face",
      name: "角色左眉",
      psdName: "Eyebrow_L",
      role: "eyebrow",
      side: "left",
      depth: 0.34,
      sourceLayerId: "parent_head_face",
      useLocalCrop: true,
      cropRegion: DEFAULT_FACE_CROP,
      aspectRatio: "1:1",
      prompt: "Extract ONLY the character's LEFT eyebrow (viewer's right side). Remove hair, eyes, and skin.",
    }),
    makeLayer({
      id: "eyebrow_r",
      groupId: "group-face",
      name: "角色右眉",
      psdName: "Eyebrow_R",
      role: "eyebrow",
      side: "right",
      depth: 0.34,
      sourceLayerId: "parent_head_face",
      useLocalCrop: true,
      cropRegion: DEFAULT_FACE_CROP,
      aspectRatio: "1:1",
      prompt: "Extract ONLY the character's RIGHT eyebrow (viewer's left side). Remove hair, eyes, and skin.",
    }),
    makeLayer({
      id: "eyelash_l",
      groupId: "group-face",
      name: "角色左睫毛",
      psdName: "Eyelash_L",
      role: "eyelash",
      side: "left",
      depth: 0.35,
      sourceLayerId: "parent_head_face",
      useLocalCrop: true,
      cropRegion: DEFAULT_FACE_CROP,
      aspectRatio: "1:1",
      prompt: "Extract ONLY the character's LEFT upper & lower eyelashes and eyelid line (viewer's right eye). Remove iris, sclera, and skin.",
    }),
    makeLayer({
      id: "eyelash_r",
      groupId: "group-face",
      name: "角色右睫毛",
      psdName: "Eyelash_R",
      role: "eyelash",
      side: "right",
      depth: 0.35,
      sourceLayerId: "parent_head_face",
      useLocalCrop: true,
      cropRegion: DEFAULT_FACE_CROP,
      aspectRatio: "1:1",
      prompt: "Extract ONLY the character's RIGHT upper & lower eyelashes and eyelid line (viewer's left eye). Remove iris, sclera, and skin.",
    }),
    makeLayer({
      id: "iris_l",
      groupId: "group-face",
      name: "角色左瞳孔",
      psdName: "Iris_L",
      role: "iris",
      side: "left",
      depth: 0.37,
      sourceLayerId: "parent_head_face",
      useLocalCrop: true,
      cropRegion: DEFAULT_FACE_CROP,
      aspectRatio: "1:1",
      prompt: "Extract ONLY the character's LEFT colored iris & pupil including eye highlights (viewer's right eye). Inpaint the top iris edge behind the upper lash.",
    }),
    makeLayer({
      id: "iris_r",
      groupId: "group-face",
      name: "角色右瞳孔",
      psdName: "Iris_R",
      role: "iris",
      side: "right",
      depth: 0.37,
      sourceLayerId: "parent_head_face",
      useLocalCrop: true,
      cropRegion: DEFAULT_FACE_CROP,
      aspectRatio: "1:1",
      prompt: "Extract ONLY the character's RIGHT colored iris & pupil including eye highlights (viewer's left eye). Inpaint the top iris edge behind the upper lash.",
    }),
    makeLayer({
      id: "eyewhite_l",
      groupId: "group-face",
      name: "角色左眼白",
      psdName: "Eyewhite_L",
      role: "eyewhite",
      side: "left",
      depth: 0.38,
      sourceLayerId: "parent_head_face",
      useLocalCrop: true,
      cropRegion: DEFAULT_FACE_CROP,
      aspectRatio: "1:1",
      prompt: "Extract ONLY the character's LEFT sclera/eye white shape (viewer's right eye), cleanly filled as an intact almond shape behind the iris.",
    }),
    makeLayer({
      id: "eyewhite_r",
      groupId: "group-face",
      name: "角色右眼白",
      psdName: "Eyewhite_R",
      role: "eyewhite",
      side: "right",
      depth: 0.38,
      sourceLayerId: "parent_head_face",
      useLocalCrop: true,
      cropRegion: DEFAULT_FACE_CROP,
      aspectRatio: "1:1",
      prompt: "Extract ONLY the character's RIGHT sclera/eye white shape (viewer's left eye), cleanly filled as an intact almond shape behind the iris.",
    }),
    makeLayer({
      id: "mouth",
      groupId: "group-face",
      name: "默认嘴巴",
      psdName: "Mouth_Base",
      role: "mouth",
      side: "center",
      depth: 0.38,
      sourceLayerId: "parent_head_face",
      useLocalCrop: true,
      cropRegion: DEFAULT_FACE_CROP,
      aspectRatio: "1:1",
      prompt: "Extract ONLY the character's mouth line and lip shading. Remove all surrounding skin.",
    }),
    makeLayer({
      id: "nose",
      groupId: "group-face",
      name: "鼻尖",
      psdName: "Nose",
      role: "nose",
      side: "center",
      depth: 0.39,
      sourceLayerId: "parent_head_face",
      useLocalCrop: true,
      cropRegion: DEFAULT_FACE_CROP,
      aspectRatio: "1:1",
      prompt: "Extract ONLY the small anime nose line and subtle nose shadow.",
    }),
    makeLayer({
      id: "blush",
      groupId: "group-face",
      name: "腮红",
      psdName: "Blush",
      role: "blush",
      side: "center",
      depth: 0.39,
      visible: false,
      opacity: 60,
      sourceLayerId: "parent_head_face",
      variantKind: "blush",
      useLocalCrop: true,
      cropRegion: DEFAULT_FACE_CROP,
      aspectRatio: "1:1",
      prompt: "Extract ONLY the soft pink cheek blush strokes on both cheeks.",
    }),
    makeLayer({
      id: "face",
      groupId: "group-face",
      name: "裸脸底",
      psdName: "Face_Base",
      role: "face",
      side: "center",
      depth: 0.41,
      sourceLayerId: "parent_head_face",
      useLocalCrop: true,
      cropRegion: DEFAULT_FACE_CROP,
      aspectRatio: "1:1",
      prompt: "Extract ONLY the bare face skin and jawline silhouette stopping cleanly at the chin (NO neck below chin). Completely remove eyebrows, eyelashes, eyes, nose, mouth, blush, and hair, seamlessly inpainting smooth matching skin.",
    }),

    // Outfit
    makeLayer({
      id: "topwear_main",
      groupId: "group-outfit",
      name: "上装主体",
      psdName: "Outfit_Topwear",
      role: "topwear",
      side: "center",
      depth: 0.55,
      sourceLayerId: "parent_outfit",
      prompt: "Extract ONLY the main upper-body garment (shirt/blouse/dress bodice/collar). Remove arms, hair overlap, and skirt, cleanly inpainting hair-occluded collar/shoulder details.",
    }),
    makeLayer({
      id: "skirt_main",
      groupId: "group-outfit",
      name: "下装/裙摆",
      psdName: "Outfit_Skirt",
      role: "skirt",
      side: "center",
      depth: 0.59,
      sourceLayerId: "parent_outfit",
      prompt: "Extract ONLY the skirt or lower-body garment. Remove legs, upper bodice, and overhanging hair.",
    }),

    // Body & Limbs
    makeLayer({
      id: "neck",
      groupId: "group-body",
      name: "颈部",
      psdName: "Body_Neck",
      role: "neck",
      side: "center",
      depth: 0.52,
      sourceLayerId: "parent_body",
      prompt: "Extract ONLY the neck and upper collarbone skin, extending slightly upward under the chin and downward under the collar so head tilt never exposes a gap.",
    }),
    makeLayer({
      id: "arm_l",
      groupId: "group-body",
      name: "角色左臂",
      psdName: "Arm_L",
      role: "arm",
      side: "left",
      depth: 0.65,
      sourceLayerId: "parent_body",
      prompt: "Extract ONLY the character's LEFT arm and hand (viewer's right side) including its sleeve if fused, with rounded shoulder joint padding.",
    }),
    makeLayer({
      id: "arm_r",
      groupId: "group-body",
      name: "角色右臂",
      psdName: "Arm_R",
      role: "arm",
      side: "right",
      depth: 0.65,
      sourceLayerId: "parent_body",
      prompt: "Extract ONLY the character's RIGHT arm and hand (viewer's left side) including its sleeve if fused, with rounded shoulder joint padding.",
    }),
    makeLayer({
      id: "leg_l",
      groupId: "group-body",
      name: "角色左腿",
      psdName: "Leg_L",
      role: "leg",
      side: "left",
      depth: 0.67,
      sourceLayerId: "parent_body",
      prompt: "Extract ONLY the character's LEFT leg (viewer's right leg), extending slightly upward under the skirt hem.",
    }),
    makeLayer({
      id: "leg_r",
      groupId: "group-body",
      name: "角色右腿",
      psdName: "Leg_R",
      role: "leg",
      side: "right",
      depth: 0.67,
      sourceLayerId: "parent_body",
      prompt: "Extract ONLY the character's RIGHT leg (viewer's left leg), extending slightly upward under the skirt hem.",
    }),
    makeLayer({
      id: "footwear_l",
      groupId: "group-body",
      name: "角色左鞋",
      psdName: "Footwear_L",
      role: "footwear",
      side: "left",
      depth: 0.63,
      useLocalCrop: true,
      cropRegion: { x: 0.29, y: 0.72, w: 0.42, h: 0.28 },
      aspectRatio: "1:1",
      sourceLayerId: "parent_shoes",
      prompt: "Extract ONLY the character's LEFT shoe/boot (viewer's right foot) with hollow ankle opening.",
    }),
    makeLayer({
      id: "footwear_r",
      groupId: "group-body",
      name: "角色右鞋",
      psdName: "Footwear_R",
      role: "footwear",
      side: "right",
      depth: 0.63,
      useLocalCrop: true,
      cropRegion: { x: 0.29, y: 0.72, w: 0.42, h: 0.28 },
      aspectRatio: "1:1",
      sourceLayerId: "parent_shoes",
      prompt: "Extract ONLY the character's RIGHT shoe/boot (viewer's left foot) with hollow ankle opening.",
    }),

    // Back Hair
    makeLayer({
      id: "back_hair",
      groupId: "group-back-hair",
      name: "后发主体",
      psdName: "Hair_Back",
      role: "back_hair",
      side: "center",
      depth: 0.84,
      sourceLayerId: "parent_back_hair",
      prompt: "Extract ONLY the back hair mass behind the head, neck, and shoulders. Cleanly inpaint the hair region behind the neck and body while removing all front bangs, face, and clothing.",
    }),
  ];

  return { groups, layers };
}
