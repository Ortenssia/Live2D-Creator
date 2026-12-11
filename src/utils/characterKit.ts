import JSZip from "jszip";
import type {
  CharacterKit,
  KitAccessoryModule,
  KitPreset,
  KitPromptModule,
  KitReference,
  KitReferenceRole,
} from "../types";
import { slugify } from "../data/presets";

export const KIT_ROLE_META: Record<KitReferenceRole, { label: string; badgeClass: string }> = {
  identity_face: {
    label: "面部身份锚",
    badgeClass: "bg-[#2A2233] text-[#F5E6C8]",
  },
  identity_body: {
    label: "全身比例锚",
    badgeClass: "bg-[#3A2F46] text-[#F5E6C8]",
  },
  identity_hair: {
    label: "经典发型锚",
    badgeClass: "bg-[#5A4868] text-[#F5E6C8]",
  },
  canon_detail: {
    label: "细节准则",
    badgeClass: "bg-[#9C7A3F]/20 text-[#6E5120]",
  },
  style: {
    label: "服装风格参考",
    badgeClass: "bg-[#4A6B44]/18 text-[#385433]",
  },
  palette: {
    label: "配色卡",
    badgeClass: "bg-[#38487E]/18 text-[#2B3766]",
  },
};

const VALID_ROLES = new Set<KitReferenceRole>([
  "identity_face",
  "identity_body",
  "identity_hair",
  "canon_detail",
  "style",
  "palette",
]);

function mimeFromExt(path: string): string {
  const low = path.toLowerCase();
  if (low.endsWith(".webp")) return "image/webp";
  if (low.endsWith(".jpg") || low.endsWith(".jpeg")) return "image/jpeg";
  return "image/png";
}

function uint8ToDataUrl(bytes: Uint8Array, mime: string): string {
  const chunk = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

async function urlOrDataUrlToBytes(urlOrData: string): Promise<{ bytes: Uint8Array; ext: string }> {
  let dataUrl = urlOrData;
  if (!dataUrl.startsWith("data:")) {
    const resp = await fetch(dataUrl);
    const blob = await resp.blob();
    dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("读取参考图失败"));
      reader.readAsDataURL(blob);
    });
  }
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) {
    throw new Error("无效的图片 DataURL");
  }
  const mime = match[1].toLowerCase();
  const ext = mime.includes("webp")
    ? ".webp"
    : mime.includes("jpeg") || mime.includes("jpg")
      ? ".jpg"
      : ".png";
  const bin = atob(match[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, ext };
}

function stripSingleFolderPrefix(zip: JSZip): Map<string, JSZip.JSZipObject> {
  const files = Object.entries(zip.files).filter(
    ([name, entry]) =>
      !entry.dir &&
      !name.startsWith("__MACOSX/") &&
      !name.endsWith("/.DS_Store") &&
      name !== ".DS_Store",
  );
  const hasRootManifest = files.some(
    ([name]) => name === "kit.json" || name === "character_profile.json",
  );
  const map = new Map<string, JSZip.JSZipObject>();
  if (hasRootManifest) {
    for (const [name, entry] of files) map.set(name.replace(/\\/g, "/"), entry);
    return map;
  }

  const prefixes = new Set(
    files
      .map(([name]) => name.replace(/\\/g, "/"))
      .filter((n) => n.includes("/"))
      .map((n) => n.split("/", 1)[0]),
  );
  if (prefixes.size === 1) {
    const prefix = `${Array.from(prefixes)[0]}/`;
    for (const [name, entry] of files) {
      const clean = name.replace(/\\/g, "/");
      if (clean.startsWith(prefix)) {
        map.set(clean.slice(prefix.length), entry);
      }
    }
    return map;
  }

  for (const [name, entry] of files) map.set(name.replace(/\\/g, "/"), entry);
  return map;
}

function parseBulletVariants(text: string, prefix: string): KitPromptModule[] {
  const items: KitPromptModule[] = [];
  let idx = 1;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("-")) continue;
    const body = line.replace(/^-+\s*/, "");
    const m = body.match(/^([^：:]+)[：:]\s*(.+)$/);
    if (!m) continue;
    const label = m[1].trim();
    const prompt = m[2].trim();
    if (!label || !prompt) continue;
    items.push({ id: `${prefix}_${idx++}`, label, prompt });
  }
  return items;
}

function inferLegacyRefMeta(
  relPath: string,
  purpose: string,
): { role: KitReferenceRole; label: string; defaultEnabled: boolean; instruction: string } {
  const low = relPath.toLowerCase();
  const stem = relPath.split("/").pop()?.replace(/\.[^.]+$/, "") || "ref";
  if (low.includes("face_anchor") || (low.includes("face") && low.includes("identity"))) {
    return {
      role: "identity_face",
      label: "面部身份锚",
      defaultEnabled: true,
      instruction:
        "Primary facial identity anchor. Preserve eye shape, eye spacing, iris color, hair hue, nose, mouth, and jawline strictly from this image.",
    };
  }
  if (low.includes("front") && low.includes("identity")) {
    return {
      role: "identity_body",
      label: "正面全身比例锚",
      defaultEnabled: true,
      instruction:
        "Primary full-body silhouette and rendering style anchor. Preserve petite frame, head-to-body ratio, and cel-shaded illustration quality.",
    };
  }
  if (low.includes("hair_anchor") || (low.includes("hair") && low.includes("identity"))) {
    return {
      role: "identity_hair",
      label: "经典发型结构锚",
      defaultEnabled: false,
      instruction:
        "Reference for default hairstyle structure, bangs, ahoge, and hair shading. Follow user hairstyle text if a different hairstyle is requested.",
    };
  }
  if (low.includes("badge") || low.includes("brooch") || low.includes("emblem")) {
    return {
      role: "canon_detail",
      label: "徽章实物几何准则",
      defaultEnabled: false,
      instruction:
        "Authoritative geometry reference for the emblem/brooch ONLY when worn. Override emblem shapes from any other reference.",
    };
  }
  if (low.includes("anime") && low.includes("face")) {
    return {
      role: "canon_detail",
      label: "原作五官发型补充",
      defaultEnabled: false,
      instruction:
        "Supplementary canon face and hair detail reference. Do not override the primary face anchor rendering style.",
    };
  }
  if (low.includes("anime") || low.includes("canon")) {
    return {
      role: "canon_detail",
      label: "原作经典造型参考",
      defaultEnabled: false,
      instruction:
        "Canon costume geometry reference for classic outfit silhouette, hat brim, trim, and footwear.",
    };
  }
  if (low.includes("style") || low.includes("modern") || low.includes("sheet")) {
    return {
      role: "style",
      label: "服装风格参考",
      defaultEnabled: false,
      instruction:
        "Clothing aesthetic, fabric, and color-palette reference ONLY. NEVER copy or alter facial identity from this image.",
    };
  }
  return {
    role: "canon_detail",
    label: stem.replace(/_/g, " "),
    defaultEnabled: false,
    instruction: purpose || "Supplementary visual reference.",
  };
}

/**
 * Import either a canonical `<id>.elaina-kit.zip` (`kit.json` + `references/`)
 * OR automatically convert a legacy multi-txt character kit (such as `Elaina_Character_Kit_v1.zip`).
 */
export async function importCharacterKitZip(
  file: File,
): Promise<{ kit: CharacterKit; convertedFromLegacy: boolean }> {
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const entries = stripSingleFolderPrefix(zip);

  const readText = async (rel: string): Promise<string> => {
    const entry = entries.get(rel);
    if (!entry) return "";
    return (await entry.async("string")).trim();
  };

  // Path 1: Canonical kit.json
  if (entries.has("kit.json")) {
    const raw = JSON.parse(await readText("kit.json"));
    if (!raw?.id || !raw?.display_name || !raw?.identity?.prompt_zh) {
      throw new Error("kit.json 缺少必需字段（id / display_name / identity.prompt_zh）");
    }
    const references: KitReference[] = [];
    for (const ref of Array.isArray(raw.references) ? raw.references : []) {
      const rel = String(ref.file || "").replace(/\\/g, "/");
      const entry = entries.get(rel);
      if (!entry) continue;
      const bytes = await entry.async("uint8array");
      references.push({
        id: slugify(String(ref.id || rel), "ref"),
        file: rel,
        label: String(ref.label || ref.id || rel),
        role: VALID_ROLES.has(ref.role) ? ref.role : "canon_detail",
        default_enabled: Boolean(ref.default_enabled),
        instruction: String(ref.instruction || "Visual reference."),
        width: typeof ref.width === "number" ? ref.width : undefined,
        height: typeof ref.height === "number" ? ref.height : undefined,
        dataUrl: uint8ToDataUrl(bytes, mimeFromExt(rel)),
      });
    }
    if (references.length === 0) {
      throw new Error("kit.json 未关联到任何有效参考图文件");
    }
    const kit: CharacterKit = {
      id: slugify(String(raw.id), "character"),
      display_name: String(raw.display_name),
      series: typeof raw.series === "string" ? raw.series : undefined,
      notes: typeof raw.notes === "string" ? raw.notes : undefined,
      identity: {
        prompt_zh: String(raw.identity.prompt_zh),
        prompt_en: typeof raw.identity.prompt_en === "string" ? raw.identity.prompt_en : undefined,
        negative: typeof raw.identity.negative === "string" ? raw.identity.negative : undefined,
        editable_traits: Array.isArray(raw.identity.editable_traits)
          ? raw.identity.editable_traits.map(String)
          : undefined,
        proportions_hint:
          typeof raw.identity.proportions_hint === "string"
            ? raw.identity.proportions_hint
            : undefined,
        traits:
          raw.identity.traits && typeof raw.identity.traits === "object"
            ? {
                eyes:
                  typeof raw.identity.traits.eyes === "string"
                    ? raw.identity.traits.eyes
                    : undefined,
                hair_color:
                  typeof raw.identity.traits.hair_color === "string"
                    ? raw.identity.traits.hair_color
                    : undefined,
                art_style:
                  typeof raw.identity.traits.art_style === "string"
                    ? raw.identity.traits.art_style
                    : undefined,
                body_frame:
                  typeof raw.identity.traits.body_frame === "string"
                    ? raw.identity.traits.body_frame
                    : undefined,
              }
            : undefined,
      },
      references,
      modules: {
        hairstyles: Array.isArray(raw.modules?.hairstyles) ? raw.modules.hairstyles : [],
        outfits: Array.isArray(raw.modules?.outfits) ? raw.modules.outfits : [],
        accessories: Array.isArray(raw.modules?.accessories) ? raw.modules.accessories : [],
      },
      presets: Array.isArray(raw.presets) ? raw.presets : [],
    };
    return { kit, convertedFromLegacy: false };
  }

  // Path 2: Legacy multi-txt Character Kit auto-conversion
  if (!entries.has("character_profile.json") && !entries.has("references/manifest.json")) {
    throw new Error("无法识别的角色设定包：压缩包内未找到 kit.json 或 character_profile.json");
  }

  const profileRaw = await readText("character_profile.json");
  const profile = profileRaw ? JSON.parse(profileRaw) : {};
  const charName = String(profile.name || file.name.split("_")[0] || "character");
  const charId = slugify(charName, "character");
  const displayName = charId === "elaina" ? "伊蕾娜" : charName;

  let rawRefs: any[] = Array.isArray(profile.references) ? profile.references : [];
  if (rawRefs.length === 0 && entries.has("references/manifest.json")) {
    const parsed = JSON.parse(await readText("references/manifest.json"));
    if (Array.isArray(parsed)) rawRefs = parsed;
  }

  const references: KitReference[] = [];
  const usedIds = new Set<string>();
  for (const r of rawRefs) {
    const origRel = String(r.file || "").replace(/\\/g, "/");
    const entry = entries.get(origRel);
    if (!entry) continue;
    const ext = origRel.match(/\.(png|jpg|jpeg|webp)$/i)?.[0]?.toLowerCase() || ".png";
    const meta = inferLegacyRefMeta(origRel, String(r.purpose || ""));
    let rid = slugify(origRel.split("/").pop()?.replace(/\.[^.]+$/, "") || "ref", "ref");
    let n = 2;
    while (usedIds.has(rid)) rid = `${rid}_${n++}`;
    usedIds.add(rid);

    const bytes = await entry.async("uint8array");
    references.push({
      id: rid,
      file: `references/${rid}${ext}`,
      label: meta.label,
      role: meta.role,
      default_enabled: meta.defaultEnabled,
      instruction: meta.instruction,
      width: typeof r.width === "number" ? r.width : undefined,
      height: typeof r.height === "number" ? r.height : undefined,
      dataUrl: uint8ToDataUrl(bytes, mimeFromExt(origRel)),
    });
  }

  const findRefs = (...keywords: string[]) =>
    references.filter((r) => keywords.some((k) => r.id.includes(k))).map((r) => r.id);

  const hairRefs = findRefs("hair_anchor");
  const badgeRefs = findRefs("badge", "brooch");
  const canonRefs = findRefs("anime_fullbody", "classic_front");
  const styleRefs = findRefs("modern_urban", "style");

  const identityZh = (await readText("prompts/01_identity_zh.txt")) || `${displayName} 固定角色身份。`;
  const identityEn = await readText("prompts/02_identity_en.txt");
  const negative = await readText("prompts/08_negative.txt");

  const hairstyles: KitPromptModule[] = [];
  const classicHair = await readText("prompts/03_classic_hair.txt");
  if (classicHair) {
    hairstyles.push({
      id: "classic_long",
      label: "经典长发（左辫粉结 · 右金环）",
      prompt: classicHair,
      default: true,
      linked_refs: hairRefs.length ? hairRefs : undefined,
    });
  }
  hairstyles.push(...parseBulletVariants(await readText("prompts/10_hair_variants.txt"), "hair"));

  const outfits: KitPromptModule[] = [];
  const classicOutfit = await readText("prompts/05_classic_outfit.txt");
  if (classicOutfit) {
    outfits.push({
      id: "classic_witch",
      label: "经典魔女旅人服",
      prompt: classicOutfit,
      default: true,
      linked_refs: canonRefs.length ? canonRefs : undefined,
    });
  }
  const modernOutfit = await readText("prompts/06_modern_outfit.txt");
  if (modernOutfit) {
    outfits.push({
      id: "modern_urban",
      label: "现代都市私服",
      prompt: modernOutfit,
      linked_refs: styleRefs.length ? styleRefs : undefined,
    });
  }
  outfits.push(...parseBulletVariants(await readText("prompts/11_outfit_variants.txt"), "outfit"));

  const accessories: KitAccessoryModule[] = [];
  const badgeText = await readText("prompts/04_witch_badge.txt");
  if (badgeText) {
    accessories.push({
      id: "witch_badge",
      label: "魔女六芒星胸针徽章",
      prompt: badgeText,
      default_enabled: false,
      linked_refs: badgeRefs.length ? badgeRefs : undefined,
    });
  }

  const defaultIdentityRefs = references.filter((r) => r.default_enabled).map((r) => r.id);
  const presets: KitPreset[] = [];
  if (classicOutfit) {
    presets.push({
      id: "classic_live2d",
      label: "经典魔女 Live2D 立绘",
      hairstyle_id: hairstyles[0]?.id ?? null,
      outfit_id: "classic_witch",
      accessory_ids: accessories.length ? ["witch_badge"] : [],
      reference_ids: Array.from(
        new Set([...defaultIdentityRefs, ...hairRefs, ...canonRefs, ...badgeRefs]),
      ),
      use_live2d_framing: true,
    });
  }
  if (modernOutfit) {
    presets.push({
      id: "modern_urban_live2d",
      label: "现代都市私服 Live2D",
      hairstyle_id: hairstyles[0]?.id ?? null,
      outfit_id: "modern_urban",
      accessory_ids: [],
      reference_ids: Array.from(new Set([...defaultIdentityRefs, ...styleRefs])),
      use_live2d_framing: true,
    });
  }
  const shortHair = hairstyles.find((h) => h.label.includes("短发"));
  if (shortHair && modernOutfit) {
    presets.push({
      id: "short_hair_urban",
      label: "齐肩短发 · 现代都市",
      hairstyle_id: shortHair.id,
      outfit_id: "modern_urban",
      accessory_ids: [],
      reference_ids: Array.from(new Set([...defaultIdentityRefs, ...styleRefs])),
      use_live2d_framing: true,
    });
  }
  const lolita = outfits.find((o) => o.label.includes("洛丽塔"));
  if (lolita) {
    presets.push({
      id: "classic_lolita",
      label: "古典洛丽塔洋装",
      hairstyle_id: hairstyles[0]?.id ?? null,
      outfit_id: lolita.id,
      accessory_ids: [],
      reference_ids: defaultIdentityRefs,
      use_live2d_framing: true,
    });
  }

  const kit: CharacterKit = {
    id: charId,
    display_name: displayName,
    series: typeof profile.series === "string" ? profile.series : undefined,
    identity: {
      prompt_zh: identityZh,
      prompt_en: identityEn || undefined,
      negative: negative || undefined,
      editable_traits: Array.isArray(profile.editable) ? profile.editable.map(String) : undefined,
      proportions_hint: profile.drawing_targets?.head_to_body_ratio
        ? String(profile.drawing_targets.head_to_body_ratio)
        : undefined,
    },
    references,
    modules: { hairstyles, outfits, accessories },
    presets,
  };

  return { kit, convertedFromLegacy: true };
}

/**
 * Export a canonical `<id>.elaina-kit.zip` containing `kit.json` + `references/*`.
 */
export async function exportCharacterKitZip(kit: CharacterKit): Promise<string> {
  const zip = new JSZip();
  const cleanRefs = await Promise.all(
    kit.references.map(async (ref) => {
      const { bytes, ext } = await urlOrDataUrlToBytes(ref.dataUrl);
      const rel = `references/${slugify(ref.id, "ref")}${ext}`;
      zip.file(rel, bytes);
      return {
        id: slugify(ref.id, "ref"),
        file: rel,
        label: ref.label,
        role: ref.role,
        default_enabled: ref.default_enabled,
        instruction: ref.instruction,
        ...(ref.width ? { width: ref.width } : {}),
        ...(ref.height ? { height: ref.height } : {}),
      };
    }),
  );

  const manifest = {
    id: slugify(kit.id || kit.display_name, "character"),
    display_name: kit.display_name,
    ...(kit.series ? { series: kit.series } : {}),
    ...(kit.notes ? { notes: kit.notes } : {}),
    identity: kit.identity,
    references: cleanRefs,
    modules: kit.modules,
    presets: kit.presets,
  };

  zip.file("kit.json", JSON.stringify(manifest, null, 2));
  const blob = await zip.generateAsync({
    type: "blob",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
  const filename = `${manifest.id}.elaina-kit.zip`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return filename;
}

export function extractIdentityTraitDefaults(kit: CharacterKit): {
  eyeStyleText: string;
  hairColorText: string;
  artStyleText: string;
  bodyFrameText: string;
} {
  const traits = kit.identity.traits;
  if (traits) {
    return {
      eyeStyleText: traits.eyes?.trim() || "",
      hairColorText: traits.hair_color?.trim() || "",
      artStyleText: traits.art_style?.trim() || "",
      bodyFrameText: traits.body_frame?.trim() || kit.identity.proportions_hint?.trim() || "",
    };
  }
  const zh = kit.identity.prompt_zh || "";
  const isElaina = /伊蕾娜|Elaina|灰紫蓝|琉璃紫蓝/i.test(`${kit.id} ${kit.display_name} ${zh}`);
  if (isElaina) {
    return {
      eyeStyleText:
        "低饱和灰紫蓝（琉璃紫蓝）渐变虹膜、通透柔和的眼底微光、柔和杏仁眼型与淡灰褐细睫毛，严格贴合面部身份锚原色，禁止漂移为高饱和钴蓝/宝蓝或粗黑上眼线",
      hairColorText:
        "柔和灰白色微带极淡冷银紫调，细碎轻盈的自然发丝层次与克制高光，非死白或偏金",
      artStyleText:
        "精致日系轻盈平涂立绘画风，淡灰褐色细腻线稿、低对比柔和赛璐璐阴影与通透肤色，禁止粗黑外轮廓或重油腻厚涂",
      bodyFrameText: kit.identity.proportions_hint?.trim() || "",
    };
  }
  return {
    eyeStyleText: "",
    hairColorText: "",
    artStyleText: "",
    bodyFrameText: kit.identity.proportions_hint?.trim() || "",
  };
}

export function composeKitPrompt(options: {
  kit: CharacterKit | null;
  identityOverrides?: {
    eyeStyle?: string;
    hairColor?: string;
    artStyle?: string;
    bodyFrame?: string;
  };
  poseText?: string;
  expressionText?: string;
  hairstyleId: string;
  customHairstyle: string;
  outfitId: string;
  customOutfit: string;
  bottomFootwearText?: string;
  enabledAccessoryIds: string[];
  extraAccessoryText?: string;
  extraPrompt: string;
  live2dSuffix?: string;
}): string {
  const {
    kit,
    identityOverrides,
    poseText,
    expressionText,
    hairstyleId,
    customHairstyle,
    outfitId,
    customOutfit,
    bottomFootwearText,
    enabledAccessoryIds,
    extraAccessoryText,
    extraPrompt,
    live2dSuffix,
  } = options;

  const sections: string[] = [];
  if (kit?.identity.prompt_zh?.trim()) {
    sections.push(kit.identity.prompt_zh.trim());
  }

  const overrideLines = [
    identityOverrides?.eyeStyle?.trim() ? `- 瞳色与眼型：${identityOverrides.eyeStyle.trim()}` : "",
    identityOverrides?.hairColor?.trim() ? `- 发色与质感：${identityOverrides.hairColor.trim()}` : "",
    identityOverrides?.artStyle?.trim() ? `- 画风与线稿：${identityOverrides.artStyle.trim()}` : "",
    identityOverrides?.bodyFrame?.trim() ? `- 体型与比例：${identityOverrides.bodyFrame.trim()}` : "",
  ].filter(Boolean);
  if (overrideLines.length > 0) {
    sections.push(`【身份细节与画风精确约束（最高优先级，覆盖通用先验）】\n${overrideLines.join("\n")}`);
  }

  if (poseText?.trim()) {
    sections.push(`【姿势与手势动作】${poseText.trim()}`);
  }

  if (expressionText?.trim()) {
    sections.push(`【表情与视线】${expressionText.trim()}`);
  }

  if (hairstyleId === "__custom__" || !kit) {
    if (customHairstyle.trim()) sections.push(`【发型与刘海】${customHairstyle.trim()}`);
  } else {
    const hair = kit.modules.hairstyles.find((h) => h.id === hairstyleId);
    if (hair) sections.push(hair.prompt.trim());
  }

  if (outfitId === "__custom__" || !kit) {
    if (customOutfit.trim()) sections.push(`【上装与主装】${customOutfit.trim()}`);
  } else {
    const outfit = kit.modules.outfits.find((o) => o.id === outfitId);
    if (outfit) sections.push(outfit.prompt.trim());
  }

  if (bottomFootwearText?.trim()) {
    sections.push(`【下装与鞋袜】${bottomFootwearText.trim()}`);
  }

  if (kit) {
    for (const acc of kit.modules.accessories) {
      if (enabledAccessoryIds.includes(acc.id)) {
        sections.push(acc.prompt.trim());
      }
    }
  }

  if (extraAccessoryText?.trim()) {
    sections.push(`【配饰与道具】${extraAccessoryText.trim()}`);
  }

  if (extraPrompt.trim()) {
    sections.push(`【补充细节】${extraPrompt.trim()}`);
  }

  if (live2dSuffix) {
    sections.push(live2dSuffix.trim());
  }

  if (kit?.identity.negative?.trim()) {
    sections.push(kit.identity.negative.trim());
  }

  return sections.filter(Boolean).join("\n\n");
}
