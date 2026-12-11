import React, { useMemo, useRef, useState } from "react";
import {
  Sparkles,
  ImagePlus,
  Trash2,
  Loader2,
  ArrowRight,
  Wand2,
  Download,
  SlidersHorizontal,
  BookOpen,
  Package,
  X,
  Check,
  Dices,
  RotateCcw,
  Square,
  FolderHeart,
  Eye,
  Upload,
  UserRound,
  MessageSquareText,
} from "lucide-react";
import type {
  CharacterKit,
  CopilotMessage,
  CopilotStep,
  GeneratedCandidate,
  GenerateFormSnapshot,
  ImageResolutionOption,
  KitPreset,
  LabeledReferenceImage,
  LibraryAsset,
  WorkshopSettings,
} from "../types";
import { ensureDataUrl, findProviderForRoute, workshopTransport } from "../services/transport";
import { readFileAsDataUrl } from "../utils/imageProcessing";
import { inferModelCapabilities } from "../utils/modelCapabilities";
import {
  KIT_ROLE_META,
  composeKitPrompt,
  exportCharacterKitZip,
  extractIdentityTraitDefaults,
  importCharacterKitZip,
} from "../utils/characterKit";
import { ASSET_CATEGORY_META } from "./AssetLibraryWorkspace";

interface GenerateWorkspaceProps {
  settings: WorkshopSettings;
  formState: GenerateFormSnapshot;
  onFormChange: React.Dispatch<React.SetStateAction<GenerateFormSnapshot>>;
  candidates: GeneratedCandidate[];
  selectedCandidateId: string | null;
  onSelectCandidate: (id: string | null) => void;
  libraryAssets: LibraryAsset[];
  attachedAssetIds: string[];
  onAddCandidate: (candidate: GeneratedCandidate) => void;
  onDeleteCandidate: (id: string) => void;
  onUseAsSource: (imageDataUrl: string, autoPlan: boolean) => void;
  onToggleAttachAsset: (id: string) => void;
  onOpenLibrary: () => void;
  onOpenSettings: () => void;
  onOpenCopilot: () => void;
  onStartWorkflow: (title: string, initialText: string, steps?: CopilotStep[]) => string;
  onUpdateWorkflow: (id: string, updater: (prev: CopilotMessage) => CopilotMessage) => void;
}

const LIVE2D_SUFFIX =
  "【Live2D 拆层与输出规范】单人完整全身立绘，人物主体面向镜头（允许自然微倾头部与轻盈微动作），双臂与道具始终与躯干和面部保持清晰分离、绝不交叉遮挡胸口或脸部，完整露出头顶、双手、裙摆与鞋底并四周留白；纯白背景（#FFFFFF），无地面投影、背景光晕或杂物；轮廓与部件边界清晰利落，便于后续 Live2D 拆层。";

const LIVE2D_SAFE_POSES = [
  {
    id: "natural_stand",
    label: "自然微倾立姿",
    prompt:
      "自然放松的正面全身站姿，头部微微侧倾约 6 度，重心略偏一侧呈轻盈站姿，双臂自然微离躯干垂落舒展，手指放松微曲，不遮挡胸口与躯干轮廓。",
  },
  {
    id: "lift_skirt",
    label: "单手轻提裙角",
    prompt:
      "灵动优雅的正面站姿，一只手在体侧轻捏提起一侧裙摆外缘，另一只手自然微展平衡，头微侧倾，双脚微微错步，手臂与躯干保持清晰分离不遮挡胸口。",
  },
  {
    id: "hand_on_hip",
    label: "单手轻搭腰侧",
    prompt:
      "略带自信的微 S 型正面站姿，一只手轻扶腰侧外缘，另一只手臂自然垂落微离身体，头微扬带一点优雅气场，双臂完全不遮挡胸前衣物细节。",
  },
  {
    id: "gentle_wave",
    label: "体侧轻抬挥手",
    prompt:
      "轻快亲切的正面站姿，一侧前臂在身体外侧齐肩轻抬微微打招呼，另一侧手臂自然垂放微展，抬起的手臂位于肩外侧，绝不遮挡面部、头发主体与胸口。",
  },
  {
    id: "side_prop",
    label: "体侧轻握道具",
    prompt:
      "从容的正面旅行站姿，一侧手掌在躯干外侧自然轻握小物件（如书本边缘、花枝或提包带），另一只手自然微张，道具置于身体外侧不遮挡躯干与裙身。",
  },
  {
    id: "s_curve_shift",
    label: "优雅错步微倾",
    prompt:
      "柔和轻盈的错步站姿，一脚微微向前轻点地面，重心自然微移，双臂柔和舒展、手腕与指尖自然微翘，姿态灵动而非僵硬对称。",
  },
];

const FREE_ILLUSTRATION_POSES = [
  {
    id: "free_look_back",
    label: "回眸微转",
    prompt: "四分之三侧身回眸望向镜头，长发与裙摆随转身轻盈扬起，姿态自然舒展。",
  },
  {
    id: "free_seated",
    label: "优雅坐姿",
    prompt: "轻盈优雅的坐姿，双腿微微并拢斜放，双手轻搭在裙摆与膝侧，神态放松惬意。",
  },
  {
    id: "free_casting",
    label: "轻盈施法",
    prompt: "微微侧身抬手施展魔法，指尖萦绕极淡微光星尘，衣摆与发丝轻轻飘起，富有叙事动感。",
  },
  {
    id: "free_stroll",
    label: "漫步微步",
    prompt: "迎面轻快迈步前行的动态抓拍感，裙角与外套下摆自然摆动，一手轻扬、一手自然摆臂。",
  },
];

const EYE_STYLE_CHIPS = [
  {
    label: "原版灰紫蓝",
    value:
      "低饱和灰紫蓝（琉璃紫蓝）渐变虹膜、通透柔和的眼底微光、柔和杏仁眼型与淡灰褐细睫毛，严格贴合面部身份锚原色，禁止漂移为高饱和钴蓝/宝蓝或粗黑上眼线",
  },
  {
    label: "柔雾紫罗兰",
    value: "淡雅柔雾紫罗兰虹膜、清透玻璃感下缘高光、柔和淡色细睫毛，低饱和克制配色",
  },
  {
    label: "暖琥珀金瞳",
    value: "清澈通透的淡琥珀金瞳、柔和渐变虹膜与细密淡褐睫毛，保持原版柔和眼型",
  },
  {
    label: "绯红宝石瞳",
    value: "通透低饱和玫瑰绯红虹膜、清冷灵动高光、保持原版柔和杏仁眼型与细睫毛",
  },
  {
    label: "紫金异瞳",
    value: "左眼淡灰紫蓝、右眼柔和浅琥珀金的精致异瞳，低饱和通透渐变，保留原版柔和眼型",
  },
];

const HAIR_COLOR_CHIPS = [
  {
    label: "原版灰白淡紫",
    value: "柔和灰白色微带极淡冷银紫调，细碎轻盈的自然发丝层次与克制高光，非死白或偏金",
  },
  {
    label: "冷月银白",
    value: "清澈冷月银白色长发，带极淡冰蓝反光与细腻蓬松发丝层次",
  },
  {
    label: "浅熏衣草灰",
    value: "低饱和浅熏衣草紫灰发色，发尾微透淡紫光泽，发丝柔和轻盈",
  },
];

const ART_STYLE_CHIPS = [
  {
    label: "轻盈平涂细线",
    value:
      "精致日系轻盈平涂立绘画风，淡灰褐色细腻线稿、低对比柔和赛璐璐阴影与通透肤色，禁止粗黑外轮廓或重油腻厚涂",
  },
  {
    label: "透明水彩风",
    value: "日系轻小说彩插透明水彩质感，极细彩线稿、柔和边缘晕染与清透空气感阴影",
  },
  {
    label: "清晰动画赛璐璐",
    value: "高完成度日系剧场版动画赛璐璐画风，干净清晰细线稿、通透明快二分阴影、色彩柔和统一",
  },
];

const EXPRESSION_CHIPS = [
  { label: "温柔浅笑", value: "清澈温柔的浅笑，视线自然看向前方镜头，神态从容灵动。" },
  { label: "微微得意", value: "嘴角微扬带着一丝俏皮自得的浅笑，眉眼舒展，仿佛对自己的装扮很满意。" },
  { label: "好奇微歪头", value: "眼眸微亮带着轻盈好奇感，嘴角轻抿浅笑，眼神专注柔和。" },
  { label: "安静清冷", value: "沉静优雅的淡然微微笑意，眼神清澈沉稳，带有一丝旅人魔女的从容气质。" },
  { label: "元气开心", value: "明朗轻快的微笑，眉眼微弯、眼神清亮活泼，双颊带极淡自然红晕。" },
];

const ASPECT_OPTIONS = [
  { value: "2:3", label: "2:3 竖版全身（推荐 Live2D）" },
  { value: "3:4", label: "3:4 竖版立绘" },
  { value: "9:16", label: "9:16 修长全身" },
  { value: "1:1", label: "1:1 头像/半身" },
  { value: "3:2", label: "3:2 横版" },
];

export const GenerateWorkspace: React.FC<GenerateWorkspaceProps> = ({
  settings,
  formState,
  onFormChange,
  candidates,
  selectedCandidateId,
  onSelectCandidate,
  libraryAssets,
  attachedAssetIds,
  onAddCandidate,
  onDeleteCandidate,
  onUseAsSource,
  onToggleAttachAsset,
  onOpenLibrary,
  onOpenSettings,
  onOpenCopilot,
  onStartWorkflow,
  onUpdateWorkflow,
}) => {
  const {
    kit,
    enabledKitRefIds,
    eyeStyleText,
    hairColorText,
    artStyleText,
    bodyFrameText,
    poseMode,
    poseId,
    poseText,
    hairstyleId,
    hairstyleText,
    outfitId,
    outfitText,
    bottomFootwearText,
    enabledAccessoryIds,
    rolledAccessoryText,
    expressionText,
    prompt,
    manualFinalPrompt,
    appendLive2dSpec,
    aspectRatio,
    rollCount,
  } = formState;

  const patchForm = (patch: Partial<GenerateFormSnapshot>) => {
    onFormChange((prev) => ({ ...prev, ...patch }));
  };

  const [kitNotice, setKitNotice] = useState("");
  const [rollTheme, setRollTheme] = useState("");
  const [rollHair, setRollHair] = useState(true);
  const [rollOutfit, setRollOutfit] = useState(true);
  const [rollBottom, setRollBottom] = useState(true);
  const [rollAccessory, setRollAccessory] = useState(true);
  const [rollPose, setRollPose] = useState(true);
  const [rollExpression, setRollExpression] = useState(true);
  const [rollingPrompt, setRollingPrompt] = useState(false);

  const [drawProgress, setDrawProgress] = useState("");
  const cancelDrawRef = useRef(false);

  const [imageSize, setImageSize] = useState<ImageResolutionOption>("auto");
  const [extraReferences, setExtraReferences] = useState<
    Array<{ id: string; name: string; dataUrl: string }>
  >([]);
  const [generating, setGenerating] = useState(false);
  const [errorText, setErrorText] = useState("");
  const [leftWidth, setLeftWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem("atelier-gen-left-width"));
    return Number.isFinite(saved) && saved >= 300 && saved <= 660 ? saved : 440;
  });

  const [inspectRef, setInspectRef] = useState<{
    source: "kit" | "library" | "extra";
    id: string;
    label: string;
    roleLabel: string;
    dataUrl: string;
    instruction: string;
    dimensions?: string;
  } | null>(null);
  const [strippingMannequin, setStrippingMannequin] = useState(false);

  const refInputRef = useRef<HTMLInputElement | null>(null);
  const kitInputRef = useRef<HTMLInputElement | null>(null);
  const replaceKitRefInputRef = useRef<HTMLInputElement | null>(null);

  const activeProvider = findProviderForRoute(settings, settings.generateRoute);
  const modelCaps = useMemo(
    () => inferModelCapabilities(settings.generateRoute.model),
    [settings.generateRoute.model],
  );

  const selectedCandidate =
    candidates.find((c) => c.id === selectedCandidateId) || candidates[0] || null;

  const attachedAssets = useMemo(
    () => libraryAssets.filter((a) => attachedAssetIds.includes(a.id)),
    [libraryAssets, attachedAssetIds],
  );

  const autoComposedPrompt = useMemo(() => {
    return composeKitPrompt({
      kit,
      identityOverrides: {
        eyeStyle: eyeStyleText,
        hairColor: hairColorText,
        artStyle: artStyleText,
        bodyFrame: bodyFrameText,
      },
      poseText,
      expressionText,
      hairstyleId: "__custom__",
      customHairstyle: hairstyleText,
      outfitId: "__custom__",
      customOutfit: outfitText,
      bottomFootwearText,
      enabledAccessoryIds,
      extraAccessoryText: rolledAccessoryText,
      extraPrompt: prompt,
      live2dSuffix: poseMode === "live2d_safe" && appendLive2dSpec ? LIVE2D_SUFFIX : undefined,
    });
  }, [
    kit,
    eyeStyleText,
    hairColorText,
    artStyleText,
    bodyFrameText,
    poseMode,
    poseText,
    expressionText,
    hairstyleText,
    outfitText,
    bottomFootwearText,
    enabledAccessoryIds,
    rolledAccessoryText,
    prompt,
    appendLive2dSpec,
  ]);

  const effectiveFinalPrompt =
    manualFinalPrompt !== null ? manualFinalPrompt : autoComposedPrompt;

  const startResizeLeft = (event: React.MouseEvent) => {
    event.preventDefault();
    const startX = event.clientX;
    const initial = leftWidth;
    const onMove = (e: MouseEvent) => {
      const next = Math.max(300, Math.min(660, initial + (e.clientX - startX)));
      setLeftWidth(next);
      localStorage.setItem("atelier-gen-left-width", String(next));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
    };
    document.body.style.cursor = "col-resize";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const applyKitDefaults = (loaded: CharacterKit) => {
    const defaultHair =
      loaded.modules.hairstyles.find((h) => h.default) || loaded.modules.hairstyles[0];
    const defaultOutfit =
      loaded.modules.outfits.find((o) => o.default) || loaded.modules.outfits[0];
    const traits = extractIdentityTraitDefaults(loaded);
    patchForm({
      kit: loaded,
      enabledKitRefIds: loaded.references.filter((r) => r.default_enabled).map((r) => r.id),
      eyeStyleText: traits.eyeStyleText,
      hairColorText: traits.hairColorText,
      artStyleText: traits.artStyleText,
      bodyFrameText: traits.bodyFrameText,
      hairstyleId: defaultHair ? defaultHair.id : "__custom__",
      hairstyleText: defaultHair ? defaultHair.prompt : "",
      outfitId: defaultOutfit ? defaultOutfit.id : "__custom__",
      outfitText: defaultOutfit ? defaultOutfit.prompt : "",
      bottomFootwearText: "",
      enabledAccessoryIds: loaded.modules.accessories
        .filter((a) => a.default_enabled)
        .map((a) => a.id),
      rolledAccessoryText: "",
      manualFinalPrompt: null,
    });
  };

  const handleImportKitZip = async (file: File) => {
    setErrorText("");
    setKitNotice("");
    try {
      const { kit: loaded, convertedFromLegacy } = await importCharacterKitZip(file);
      applyKitDefaults(loaded);
      setKitNotice(
        convertedFromLegacy
          ? `已自动转换并持久化导入旧版设定包「${loaded.display_name}」（${loaded.references.length} 张参考图）`
          : `已持久化导入角色设定包「${loaded.display_name}」（${loaded.references.length} 张参考图）`,
      );
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    }
  };

  const handleExportKitZip = async () => {
    if (!kit) return;
    try {
      const filename = await exportCharacterKitZip(kit);
      setKitNotice(`已导出规范角色设定包 ${filename}`);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    }
  };

  const enableLinkedRefs = (refIds?: string[]) => {
    if (!refIds || refIds.length === 0) return;
    onFormChange((prev) => ({
      ...prev,
      enabledKitRefIds: Array.from(new Set([...prev.enabledKitRefIds, ...refIds])),
    }));
  };

  const applyPreset = (preset: KitPreset) => {
    if (!kit) return;
    const hMod = kit.modules.hairstyles.find((h) => h.id === preset.hairstyle_id);
    const oMod = kit.modules.outfits.find((o) => o.id === preset.outfit_id);
    patchForm({
      hairstyleId: hMod ? hMod.id : "__custom__",
      hairstyleText: hMod ? hMod.prompt : "",
      outfitId: oMod ? oMod.id : "__custom__",
      outfitText: oMod ? oMod.prompt : "",
      enabledAccessoryIds: preset.accessory_ids || [],
      rolledAccessoryText: "",
      enabledKitRefIds:
        preset.reference_ids && preset.reference_ids.length > 0
          ? preset.reference_ids
          : enabledKitRefIds,
      appendLive2dSpec:
        typeof preset.use_live2d_framing === "boolean"
          ? preset.use_live2d_framing
          : appendLive2dSpec,
      poseMode:
        preset.use_live2d_framing === false
          ? "free_illustration"
          : preset.use_live2d_framing === true
            ? "live2d_safe"
            : poseMode,
      bottomFootwearText: "",
      prompt: preset.custom_prompt || "",
      manualFinalPrompt: null,
    });
    setKitNotice(`已套用配方：${preset.label}`);
  };

  const handleAddExtraReferences = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const slice = Array.from(files).slice(0, 6);
    const loaded = await Promise.all(
      slice.map(async (file) => ({
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        name: file.name,
        dataUrl: await readFileAsDataUrl(file),
      })),
    );
    setExtraReferences((prev) => [...prev, ...loaded].slice(0, 6));
  };

  const totalRefCount =
    enabledKitRefIds.length + attachedAssets.length + extraReferences.length;

  const buildLabeledReferences = async (): Promise<LabeledReferenceImage[]> => {
    const out: LabeledReferenceImage[] = [];
    if (kit) {
      for (const ref of kit.references) {
        if (enabledKitRefIds.includes(ref.id)) {
          out.push({
            dataUrl: await ensureDataUrl(ref.dataUrl),
            label: ref.label,
            role: ref.role,
            instruction: ref.instruction,
          });
        }
      }
    }
    for (const asset of attachedAssets) {
      const catMeta = ASSET_CATEGORY_META[asset.category];
      out.push({
        dataUrl: await ensureDataUrl(asset.imageUrl),
        label: asset.name,
        role: catMeta.roleForGen,
        instruction: `${catMeta.instructionForGen}${asset.prompt ? ` Details: ${asset.prompt}` : ""}`,
      });
    }
    for (const extra of extraReferences) {
      out.push({
        dataUrl: await ensureDataUrl(extra.dataUrl),
        label: extra.name,
        role: "custom",
        instruction: "Additional user-supplied visual reference.",
      });
    }
    return out.slice(0, 6);
  };

  const handleRollPrompt = async (autoDrawAfter = false) => {
    setRollingPrompt(true);
    setErrorText("");
    const started = Date.now();
    const cardId = onStartWorkflow(
      `AI 创意词 Roll · ${settings.plannerRoute.model}`,
      rollTheme.trim() ? `主题方向：${rollTheme.trim()}` : "随机创意构思中...",
      [{ id: "roll", label: "生成协调的发型/服装/饰品方案", status: "running" }],
    );
    try {
      const idea = await workshopTransport.rollCharacterPrompt(
        {
          theme: rollTheme.trim() || undefined,
          characterContext: kit
            ? `${kit.display_name}：${kit.identity.prompt_zh.slice(0, 320)}`
            : undefined,
          poseMode,
          rollHair,
          rollOutfit,
          rollBottom,
          rollAccessory,
          rollPose,
          rollExpression,
        },
        settings,
      );

      const nextHair = rollHair && idea.hairstyle ? idea.hairstyle : hairstyleText;
      const nextOutfit = rollOutfit && idea.outfit ? idea.outfit : outfitText;
      const nextBottom = rollBottom && idea.bottomFootwear ? idea.bottomFootwear : bottomFootwearText;
      const nextAcc = rollAccessory && idea.accessory ? idea.accessory : rolledAccessoryText;
      const nextPose = rollPose && idea.pose ? idea.pose : poseText;
      const nextExpression = rollExpression && idea.expression ? idea.expression : expressionText;

      patchForm({
        ...(rollHair && idea.hairstyle ? { hairstyleId: "__custom__", hairstyleText: nextHair } : {}),
        ...(rollOutfit && idea.outfit ? { outfitId: "__custom__", outfitText: nextOutfit } : {}),
        ...(rollBottom && idea.bottomFootwear ? { bottomFootwearText: nextBottom } : {}),
        ...(rollAccessory && idea.accessory ? { rolledAccessoryText: nextAcc } : {}),
        ...(rollPose && idea.pose ? { poseId: "__custom__", poseText: nextPose } : {}),
        ...(rollExpression && idea.expression ? { expressionText: nextExpression } : {}),
        manualFinalPrompt: null,
      });

      const sec = Number(((Date.now() - started) / 1000).toFixed(1));
      setKitNotice(
        `🎲 AI Roll 主题：「${idea.title}」${idea.tags.length ? `（${idea.tags.join(" · ")}）` : ""}`,
      );
      onUpdateWorkflow(cardId, (m) => ({
        ...m,
        status: "done",
        durationSec: sec,
        text: `已构思主题「${idea.title}」`,
        steps: [{ id: "roll", label: idea.title, status: "done", detail: idea.tags.join(" · ") }],
      }));

      if (autoDrawAfter) {
        const composedNow = composeKitPrompt({
          kit,
          identityOverrides: {
            eyeStyle: eyeStyleText,
            hairColor: hairColorText,
            artStyle: artStyleText,
            bodyFrame: bodyFrameText,
          },
          poseText: nextPose,
          expressionText: nextExpression,
          hairstyleId: "__custom__",
          customHairstyle: nextHair,
          outfitId: "__custom__",
          customOutfit: nextOutfit,
          bottomFootwearText: nextBottom,
          enabledAccessoryIds,
          extraAccessoryText: nextAcc,
          extraPrompt: prompt,
          live2dSuffix: poseMode === "live2d_safe" && appendLive2dSpec ? LIVE2D_SUFFIX : undefined,
        });
        await runGenerateDraw(composedNow, rollCount);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorText(msg);
      onUpdateWorkflow(cardId, (m) => ({
        ...m,
        status: "error",
        text: `创意 Roll 失败：${msg}`,
        steps: [{ id: "roll", label: "Roll 失败", status: "error", detail: msg }],
      }));
    } finally {
      setRollingPrompt(false);
    }
  };

  const runGenerateDraw = async (promptToSend: string, count: number) => {
    if (!promptToSend.trim()) {
      setErrorText("请先导入角色设定包、点 AI Roll 或输入描述。");
      return;
    }
    cancelDrawRef.current = false;
    setGenerating(true);
    setErrorText("");
    const started = Date.now();
    const cardId = onStartWorkflow(
      count > 1 ? `立绘连抽 ×${count} · ${settings.generateRoute.model}` : `立绘生图 · ${settings.generateRoute.model}`,
      `随图参考 ${totalRefCount} 张 · 画幅 ${aspectRatio}`,
      [],
    );
    const stepLog: CopilotStep[] = [];
    let okCount = 0;

    try {
      const refs = await buildLabeledReferences();
      for (let i = 0; i < count; i++) {
        if (cancelDrawRef.current) break;
        const stepLabel = count > 1 ? `正在抽卡 ${i + 1} / ${count}...` : "正在生成立绘...";
        setDrawProgress(stepLabel);
        const oneStart = Date.now();
        const runStep: CopilotStep = {
          id: `draw_${i}`,
          label: `生成第 ${i + 1}/${count} 张立绘`,
          status: "running",
        };
        onUpdateWorkflow(cardId, (m) => ({ ...m, steps: [...stepLog, runStep] }));

        const res = await workshopTransport.generateImage(
          {
            prompt: promptToSend,
            referenceImages: refs,
            aspectRatio,
            imageSize,
          },
          settings,
        );
        const candidate: GeneratedCandidate = {
          id: `gen_${Date.now().toString(36)}_${i}`,
          imageDataUrl: res.imageDataUrl,
          prompt: promptToSend,
          aspectRatio,
          createdAt: Date.now(),
        };
        onAddCandidate(candidate);
        okCount += 1;
        stepLog.push({
          ...runStep,
          status: "done",
          detail: `${((Date.now() - oneStart) / 1000).toFixed(1)}s`,
        });
        onUpdateWorkflow(cardId, (m) => ({ ...m, steps: [...stepLog] }));
      }
      const totalSec = Number(((Date.now() - started) / 1000).toFixed(1));
      onUpdateWorkflow(cardId, (m) => ({
        ...m,
        status: "done",
        durationSec: totalSec,
        text: `已完成 ${okCount} 张立绘生成（自动保存到本地工作区）。`,
        steps: stepLog,
      }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorText(msg);
      onUpdateWorkflow(cardId, (m) => ({
        ...m,
        status: "error",
        text: `生图中断：${msg}`,
        steps: [...stepLog, { id: "err", label: "请求失败", status: "error", detail: msg }],
      }));
    } finally {
      setGenerating(false);
      setDrawProgress("");
    }
  };

  const handleDownloadCandidate = (candidate: GeneratedCandidate) => {
    const a = document.createElement("a");
    a.href = candidate.imageDataUrl;
    a.download = `atelier_character_${candidate.id}.png`;
    a.click();
  };

  const handleUpdateKitRef = (
    refId: string,
    patch: Partial<{ instruction: string; dataUrl: string; label: string }>,
  ) => {
    onFormChange((prev) => {
      if (!prev.kit) return prev;
      return {
        ...prev,
        kit: {
          ...prev.kit,
          references: prev.kit.references.map((r) => (r.id === refId ? { ...r, ...patch } : r)),
        },
      };
    });
    setInspectRef((curr) =>
      curr && curr.source === "kit" && curr.id === refId ? { ...curr, ...patch } : curr,
    );
  };

  const handleStripToMannequinAnchor = async (sourceDataUrl: string, sourceRefId?: string) => {
    setStrippingMannequin(true);
    setErrorText("");
    try {
      const cleanSrc = await ensureDataUrl(sourceDataUrl);
      const stripPrompt = [
        "Convert the character in this reference image into a completely hairless, clotheless, featureless neutral light-gray porcelain artist mannequin / Live2D base-body proportion silhouette.",
        "Preserve the EXACT head-to-body ratio, narrow shoulders, waist, hip curve, symmetrical standing A-pose, arm spread, hands, leg length, and feet.",
        "Completely REMOVE all clothing, robes, hats, ribbons, shoes, hair, and facial features — smooth neutral matte porcelain-gray doll silhouette with clean delicate anime lineart on a pure solid white (#FFFFFF) background.",
      ].join("\n");

      const res = await workshopTransport.generateImage(
        {
          prompt: stripPrompt,
          referenceImages: [
            {
              dataUrl: cleanSrc,
              label: "Source Character",
              role: "identity_body",
              instruction:
                "Match exact full-body proportions and standing pose, stripping all clothing and hair into a neutral smooth porcelain mannequin.",
            },
          ],
          aspectRatio: "2:3",
          imageSize,
        },
        settings,
      );

      if (kit) {
        const anchorId = "body_proportion_anchor";
        const newRef = {
          id: anchorId,
          file: "references/body_proportion_anchor.png",
          label: "全身素体比例锚（无衣无发）",
          role: "identity_body" as const,
          default_enabled: true,
          instruction:
            "Hairless, clotheless neutral porcelain mannequin proportion and symmetrical A-pose anchor ONLY. Strictly match head-to-body ratio, shoulders, waist, and leg proportions while dressing solely in the requested outfit and hairstyle.",
          dataUrl: res.imageDataUrl,
        };
        onFormChange((prev) => {
          if (!prev.kit) return prev;
          const withoutOld = prev.kit.references
            .filter((r) => r.id !== anchorId)
            .map((r) =>
              r.id === sourceRefId && r.role === "identity_body"
                ? { ...r, role: "canon_detail" as const, default_enabled: false }
                : r,
            );
          const filtered = sourceRefId
            ? prev.enabledKitRefIds.filter((id) => id !== sourceRefId)
            : prev.enabledKitRefIds;
          return {
            ...prev,
            kit: { ...prev.kit, references: [newRef, ...withoutOld] },
            enabledKitRefIds: Array.from(new Set([anchorId, ...filtered])),
          };
        });
        setInspectRef({
          source: "kit",
          id: anchorId,
          label: newRef.label,
          roleLabel: KIT_ROLE_META.identity_body.label,
          dataUrl: newRef.dataUrl,
          instruction: newRef.instruction,
        });
        setKitNotice("已生成无衣无发素体比例锚并设为默认比例参考");
      }
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setStrippingMannequin(false);
    }
  };

  return (
    <div className="flex-1 min-w-0 min-h-0 flex overflow-hidden">
      {/* Left Parchment Creation Pane */}
      <aside
        style={{ width: leftWidth }}
        className="shrink-0 h-full min-h-0 border-r border-[#C4A265]/45 parchment-surface text-[#2A2233] flex flex-col overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-[#C4A265]/35 bg-[#FBF8F2]/80 flex items-center justify-between gap-2">
          <div>
            <div className="text-[10px] tracking-[0.2em] uppercase text-[#9C7A3F] font-semibold">
              STAGE 01 · ILLUSTRATION FORGE
            </div>
            <div className="text-sm font-bold font-grimoire">立绘生图与创意抽卡</div>
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            className="flex items-center gap-1 rounded-lg border border-[#C4A265]/50 bg-[#EFE7D8]/75 px-2.5 py-1 text-[11px] text-[#5C4E46] hover:bg-[#EFE7D8] max-w-[195px]"
            title="点击切换生图接口与模型"
          >
            <SlidersHorizontal className="w-3 h-3 text-[#9C7A3F] shrink-0" />
            <span className="truncate">
              {activeProvider?.name || "未配置"} / {settings.generateRoute.model}
            </span>
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto atelier-scroll p-4 space-y-3.5 text-xs">
          {/* 1. Character Identity Kit Bar */}
          <div className="rounded-xl border border-[#C4A265]/50 bg-[#FBF8F2]/90 p-3 flex flex-col gap-2">
            <input
              ref={kitInputRef}
              type="file"
              accept=".zip"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void handleImportKitZip(f);
              }}
            />

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-bold text-[#2A2233]">
                <BookOpen className="w-3.5 h-3.5 text-[#9C7A3F]" />
                {kit ? `角色设定包：${kit.display_name}` : "角色设定包 (.elaina-kit.zip)"}
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => kitInputRef.current?.click()}
                  className="rounded-lg border border-[#C4A265]/60 bg-[#EFE7D8] px-2.5 py-1 text-[11px] font-semibold hover:bg-[#E5D9C3]"
                >
                  {kit ? "更换设定包" : "导入设定包 (.zip)"}
                </button>
                {kit && (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleExportKitZip()}
                      title="导出为规范的 .elaina-kit.zip"
                      className="p-1.5 rounded-lg border border-[#C4A265]/50 bg-[#FBF8F2] text-[#9C7A3F] hover:bg-[#EFE7D8]"
                    >
                      <Package className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        patchForm({ kit: null, enabledKitRefIds: [], manualFinalPrompt: null });
                        setKitNotice("");
                      }}
                      title="卸下设定包"
                      className="p-1.5 rounded-lg border border-[#9A3342]/30 text-[#9A3342] hover:bg-[#9A3342]/10"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </div>
            </div>

            {kitNotice && (
              <div className="text-[11px] text-[#3C5837] bg-[#4A6B44]/10 border border-[#4A6B44]/30 rounded-lg px-2.5 py-1.5">
                {kitNotice}
              </div>
            )}

            {kit && kit.presets.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {kit.presets.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyPreset(preset)}
                    className="rounded-lg border border-[#C4A265]/45 bg-[#EFE7D8]/70 hover:bg-[#C4A265]/22 px-2 py-1 text-[11px] font-medium text-[#3A2F46] transition-colors"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 2. AI Prompt Roll Agent */}
          <div className="rounded-xl border border-[#C4A265]/55 bg-gradient-to-br from-[#FBF8F2] to-[#F3E9D7] p-3 flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-[#2A2233] flex items-center gap-1.5">
                <Dices className="w-3.5 h-3.5 text-[#9C7A3F]" />
                AI 创意词 Agent · 提示词 Roll
              </span>
              <span className="text-[10px] text-[#6C5F58]">{settings.plannerRoute.model}</span>
            </div>

            <input
              type="text"
              value={rollTheme}
              onChange={(e) => setRollTheme(e.target.value)}
              placeholder="可选主题方向（如：星夜学院、哥特女仆、冬日咖啡馆，留空全随机）"
              className="rounded-lg border border-[#C4A265]/45 bg-white/85 px-2.5 py-1.5 text-xs"
            />

            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-[#4B3F46]">
              <span className="text-[10px] text-[#6C5F58]">Roll 维度：</span>
              {[
                { label: "发型", val: rollHair, set: setRollHair },
                { label: "上装", val: rollOutfit, set: setRollOutfit },
                { label: "下装鞋袜", val: rollBottom, set: setRollBottom },
                { label: "配饰", val: rollAccessory, set: setRollAccessory },
                { label: "姿势", val: rollPose, set: setRollPose },
                { label: "表情", val: rollExpression, set: setRollExpression },
              ].map((item) => (
                <label key={item.label} className="flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={item.val}
                    onChange={(e) => item.set(e.target.checked)}
                    className="accent-[#9C7A3F]"
                  />
                  {item.label}
                </label>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={() => void handleRollPrompt(false)}
                disabled={rollingPrompt || generating}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-[#C4A265]/70 bg-[#FBF8F2] px-2.5 py-1.5 text-xs font-semibold text-[#2A2233] hover:bg-[#EFE7D8] disabled:opacity-45"
              >
                {rollingPrompt ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#9C7A3F]" />
                ) : (
                  <Dices className="w-3.5 h-3.5 text-[#9C7A3F]" />
                )}
                Roll 提示词
              </button>
              <button
                type="button"
                onClick={() => void handleRollPrompt(true)}
                disabled={rollingPrompt || generating}
                className="flex items-center justify-center gap-1.5 rounded-lg bg-[#C4A265] text-[#1D1922] px-2.5 py-1.5 text-xs font-bold hover:bg-[#D4B476] disabled:opacity-45"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Roll 词并直接抽卡
              </button>
            </div>
          </div>

          {/* 3. Kit Reference Selector with Eye Lightbox */}
          {kit && (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-[#4B3F46]">
                  设定包参考图（已勾 {enabledKitRefIds.length} 张 · 点眼睛查看大图）
                </span>
                <span className="text-[10px] text-[#9C7A3F]">总随图 {totalRefCount} / 6</span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {kit.references.map((ref) => {
                  const checked = enabledKitRefIds.includes(ref.id);
                  const roleMeta = KIT_ROLE_META[ref.role];
                  return (
                    <div
                      key={ref.id}
                      onClick={() =>
                        onFormChange((prev) => ({
                          ...prev,
                          enabledKitRefIds: prev.enabledKitRefIds.includes(ref.id)
                            ? prev.enabledKitRefIds.filter((id) => id !== ref.id)
                            : [...prev.enabledKitRefIds, ref.id],
                        }))
                      }
                      title={`${ref.instruction}\n（点击卡片勾选/取消，点击右侧眼睛查看大图）`}
                      className={`relative flex items-center gap-2 rounded-xl border p-1.5 text-left cursor-pointer transition-all ${
                        checked
                          ? "border-[#9C7A3F] bg-[#C4A265]/16"
                          : "border-[#C4A265]/30 bg-[#FBF8F2]/60 opacity-70 hover:opacity-100"
                      }`}
                    >
                      <div className="w-10 h-11 shrink-0 rounded-lg bg-[#1D1922] overflow-hidden relative">
                        <img
                          src={ref.dataUrl}
                          alt={ref.label}
                          className="w-full h-full object-contain"
                        />
                        {checked && (
                          <div className="absolute top-0.5 right-0.5 w-3.5 h-3.5 rounded-full bg-[#2A2233] text-[#C4A265] flex items-center justify-center">
                            <Check className="w-2.5 h-2.5" />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1 pr-5">
                        <div className="text-[11px] font-bold truncate">{ref.label}</div>
                        <span
                          className={`inline-block mt-0.5 px-1.5 py-0.2 rounded text-[9px] font-semibold ${roleMeta.badgeClass}`}
                        >
                          {roleMeta.label}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setInspectRef({
                            source: "kit",
                            id: ref.id,
                            label: ref.label,
                            roleLabel: roleMeta.label,
                            dataUrl: ref.dataUrl,
                            instruction: ref.instruction,
                            dimensions:
                              ref.width && ref.height ? `${ref.width} × ${ref.height}` : undefined,
                          });
                        }}
                        title="查看大图与参考指令"
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-md bg-[#FBF8F2]/90 border border-[#C4A265]/40 text-[#5C4E46] hover:text-[#2A2233] hover:bg-[#EFE7D8]"
                      >
                        <Eye className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Attached Asset Library Items */}
          <div className="rounded-xl border border-[#C4A265]/38 bg-[#FBF8F2]/80 p-2.5 flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-[#4B3F46] flex items-center gap-1.5">
                <FolderHeart className="w-3.5 h-3.5 text-[#9C7A3F]" />
                素材库联动参考（{attachedAssets.length} 件）
              </span>
              <button
                type="button"
                onClick={onOpenLibrary}
                className="text-[11px] font-semibold text-[#9C7A3F] hover:underline"
              >
                打开素材库挑选 / 单独生成 →
              </button>
            </div>
            {attachedAssets.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {attachedAssets.map((asset) => (
                  <div
                    key={asset.id}
                    className="flex items-center gap-1.5 rounded-lg border border-[#C4A265]/50 bg-[#EFE7D8]/75 pl-1 pr-1.5 py-1"
                  >
                    <img
                      src={asset.imageUrl}
                      alt={asset.name}
                      onClick={() =>
                        setInspectRef({
                          source: "library",
                          id: asset.id,
                          label: asset.name,
                          roleLabel: ASSET_CATEGORY_META[asset.category].label,
                          dataUrl: asset.imageUrl,
                          instruction: ASSET_CATEGORY_META[asset.category].instructionForGen,
                        })
                      }
                      title="点击查看大图"
                      className="w-7 h-7 rounded object-contain bg-[#1D1922] cursor-zoom-in"
                    />
                    <div className="text-[10px]">
                      <div className="font-semibold max-w-[110px] truncate">{asset.name}</div>
                      <div className="text-[9px] text-[#6C5F58]">
                        {ASSET_CATEGORY_META[asset.category].label}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onToggleAttachAsset(asset.id)}
                      className="text-[#9A3342] hover:bg-[#9A3342]/10 rounded p-0.5"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-[10px] text-[#6C5F58]">
                在「3 · 创意素材库」单独生成的衣服、发型、头饰点「用作生图参考」后会挂在这里。
              </div>
            )}
          </div>

          {/* 4A. Fine-Grained Identity & Art Style Overrides (Eyes, Hair Color, Lineart, Frame) */}
          <details className="rounded-xl border border-[#C4A265]/45 bg-[#FBF8F2]/90 px-3 py-2.5">
            <summary className="cursor-pointer flex items-center justify-between text-[11px] font-bold text-[#2A2233]">
              <span>身份细节与画风微调（瞳色 · 发色 · 线稿画风 · 体型）</span>
              <span className="text-[10px] font-normal text-[#9C7A3F]">
                {[eyeStyleText, hairColorText, artStyleText, bodyFrameText].filter((s) => s.trim())
                  .length > 0
                  ? `已启用 ${
                      [eyeStyleText, hairColorText, artStyleText, bodyFrameText].filter((s) =>
                        s.trim(),
                      ).length
                    } 项精确约束`
                  : "跟随参考图默认"}
              </span>
            </summary>
            <div className="mt-2.5 flex flex-col gap-2.5">
              {kit && (
                <div className="flex items-center justify-between text-[10px] text-[#6C5F58]">
                  <span>高优先级约束，可压住高饱和蓝眼/粗黑线漂移，或自由改异瞳/换画风。</span>
                  <button
                    type="button"
                    onClick={() => {
                      const defaults = extractIdentityTraitDefaults(kit);
                      patchForm({
                        eyeStyleText: defaults.eyeStyleText,
                        hairColorText: defaults.hairColorText,
                        artStyleText: defaults.artStyleText,
                        bodyFrameText: defaults.bodyFrameText,
                        manualFinalPrompt: null,
                      });
                    }}
                    className="shrink-0 ml-2 flex items-center gap-0.5 text-[#9C7A3F] font-semibold hover:underline"
                  >
                    <RotateCcw className="w-2.5 h-2.5" />
                    还原设定包默认
                  </button>
                </div>
              )}

              {/* Eye color & iris */}
              <div className="flex flex-col gap-1">
                <label className="text-[11px] text-[#5C4E46] font-semibold">瞳色与眼型画风</label>
                <div className="flex flex-wrap gap-1">
                  {EYE_STYLE_CHIPS.map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() =>
                        patchForm({ eyeStyleText: chip.value, manualFinalPrompt: null })
                      }
                      className={`rounded-md border px-1.5 py-0.5 text-[10px] transition-colors ${
                        eyeStyleText === chip.value
                          ? "border-[#9C7A3F] bg-[#2A2233] text-[#F5E6C8]"
                          : "border-[#C4A265]/40 bg-[#EFE7D8]/70 text-[#4B3F46] hover:bg-[#C4A265]/20"
                      }`}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
                <textarea
                  rows={2}
                  value={eyeStyleText}
                  onChange={(e) =>
                    patchForm({ eyeStyleText: e.target.value, manualFinalPrompt: null })
                  }
                  placeholder="例如：低饱和灰紫蓝渐变虹膜、淡灰褐细睫毛（留空则仅靠参考图）"
                  className="rounded-lg border border-[#C4A265]/45 bg-white/85 p-2 text-[11px] leading-relaxed"
                />
              </div>

              {/* Hair color & texture */}
              <div className="flex flex-col gap-1">
                <label className="text-[11px] text-[#5C4E46] font-semibold">发色与光泽质感</label>
                <div className="flex flex-wrap gap-1">
                  {HAIR_COLOR_CHIPS.map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() =>
                        patchForm({ hairColorText: chip.value, manualFinalPrompt: null })
                      }
                      className={`rounded-md border px-1.5 py-0.5 text-[10px] transition-colors ${
                        hairColorText === chip.value
                          ? "border-[#9C7A3F] bg-[#2A2233] text-[#F5E6C8]"
                          : "border-[#C4A265]/40 bg-[#EFE7D8]/70 text-[#4B3F46] hover:bg-[#C4A265]/20"
                      }`}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={hairColorText}
                  onChange={(e) =>
                    patchForm({ hairColorText: e.target.value, manualFinalPrompt: null })
                  }
                  placeholder="例如：柔和灰白微带冷淡紫调、细碎轻盈发丝"
                  className="rounded-lg border border-[#C4A265]/45 bg-white/85 px-2.5 py-1.5 text-[11px]"
                />
              </div>

              {/* Art style & lineart */}
              <div className="flex flex-col gap-1">
                <label className="text-[11px] text-[#5C4E46] font-semibold">画风与线稿控制</label>
                <div className="flex flex-wrap gap-1">
                  {ART_STYLE_CHIPS.map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() =>
                        patchForm({ artStyleText: chip.value, manualFinalPrompt: null })
                      }
                      className={`rounded-md border px-1.5 py-0.5 text-[10px] transition-colors ${
                        artStyleText === chip.value
                          ? "border-[#9C7A3F] bg-[#2A2233] text-[#F5E6C8]"
                          : "border-[#C4A265]/40 bg-[#EFE7D8]/70 text-[#4B3F46] hover:bg-[#C4A265]/20"
                      }`}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
                <textarea
                  rows={2}
                  value={artStyleText}
                  onChange={(e) =>
                    patchForm({ artStyleText: e.target.value, manualFinalPrompt: null })
                  }
                  placeholder="例如：轻盈日系平涂、淡灰褐细线稿、低对比柔和阴影"
                  className="rounded-lg border border-[#C4A265]/45 bg-white/85 p-2 text-[11px] leading-relaxed"
                />
              </div>

              {/* Body frame hint */}
              <div className="flex flex-col gap-1">
                <label className="text-[11px] text-[#5C4E46] font-semibold">体型比例微调（可选）</label>
                <input
                  type="text"
                  value={bodyFrameText}
                  onChange={(e) =>
                    patchForm({ bodyFrameText: e.target.value, manualFinalPrompt: null })
                  }
                  placeholder="例如：娇小纤细少女头身比（约 5.5 头身），窄肩修长自然比例"
                  className="rounded-lg border border-[#C4A265]/45 bg-white/85 px-2.5 py-1.5 text-[11px]"
                />
              </div>
            </div>
          </details>

          {/* 4B. Pose & Action Controls (Live2D Safe Micro-Motion vs Free Illustration) */}
          <div className="rounded-xl border border-[#C4A265]/45 bg-[#FBF8F2]/90 p-3 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-[#2A2233]">姿势与手势动作</span>
              <div className="flex items-center gap-0.5 rounded-lg border border-[#C4A265]/45 bg-[#EFE7D8]/80 p-0.5 text-[10px]">
                <button
                  type="button"
                  onClick={() => {
                    const defPose = LIVE2D_SAFE_POSES[0];
                    patchForm({
                      poseMode: "live2d_safe",
                      appendLive2dSpec: true,
                      ...(FREE_ILLUSTRATION_POSES.some((p) => p.id === poseId)
                        ? { poseId: defPose.id, poseText: defPose.prompt }
                        : {}),
                      manualFinalPrompt: null,
                    });
                  }}
                  className={`px-2 py-0.5 rounded-md font-semibold transition-colors ${
                    poseMode === "live2d_safe"
                      ? "bg-[#2A2233] text-[#F5E6C8]"
                      : "text-[#5C4E46] hover:text-[#2A2233]"
                  }`}
                >
                  桌宠安全姿势
                </button>
                <button
                  type="button"
                  onClick={() => {
                    patchForm({
                      poseMode: "free_illustration",
                      appendLive2dSpec: false,
                      manualFinalPrompt: null,
                    });
                  }}
                  className={`px-2 py-0.5 rounded-md font-semibold transition-colors ${
                    poseMode === "free_illustration"
                      ? "bg-[#2A2233] text-[#F5E6C8]"
                      : "text-[#5C4E46] hover:text-[#2A2233]"
                  }`}
                >
                  自由插画
                </button>
              </div>
            </div>

            <div className="text-[10px] text-[#6C5F58] leading-snug">
              {poseMode === "live2d_safe"
                ? "保持双臂与躯干分离、不挡胸口和面部，适合自然微动态又可直接进 Live2D 拆层。"
                : "已解除 Live2D 站姿限制，可自由生成转身回眸、坐姿、施法等大动作插画。"}
            </div>

            <div className="flex flex-wrap gap-1">
              {(poseMode === "live2d_safe" ? LIVE2D_SAFE_POSES : FREE_ILLUSTRATION_POSES).map(
                (p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() =>
                      patchForm({ poseId: p.id, poseText: p.prompt, manualFinalPrompt: null })
                    }
                    className={`rounded-md border px-2 py-0.5 text-[10px] font-medium transition-colors ${
                      poseId === p.id
                        ? "border-[#9C7A3F] bg-[#C4A265]/25 text-[#2A2233] font-bold"
                        : "border-[#C4A265]/38 bg-[#EFE7D8]/65 text-[#4B3F46] hover:bg-[#C4A265]/18"
                    }`}
                  >
                    {p.label}
                  </button>
                ),
              )}
            </div>

            <textarea
              rows={2}
              value={poseText}
              onChange={(e) =>
                patchForm({ poseId: "__custom__", poseText: e.target.value, manualFinalPrompt: null })
              }
              placeholder="自由描述站姿、头倾角度、重心与左右手动作..."
              className="rounded-lg border border-[#C4A265]/45 bg-white/85 p-2 text-[11px] leading-relaxed"
            />
          </div>

          {/* 4C. Editable Fine-Grained Styling Modules */}
          <div className="rounded-xl border border-[#C4A265]/38 bg-[#FBF8F2]/85 p-3 flex flex-col gap-2.5">
            <div className="font-bold text-[#4B3F46]">造型与表情细项（逐项可手改或 Roll）</div>

            {/* Expression & Gaze */}
            <div className="flex flex-col gap-1">
              <label className="text-[11px] text-[#5C4E46] font-semibold">表情与视线</label>
              <div className="flex flex-wrap gap-1">
                {EXPRESSION_CHIPS.map((chip) => (
                  <button
                    key={chip.label}
                    type="button"
                    onClick={() =>
                      patchForm({ expressionText: chip.value, manualFinalPrompt: null })
                    }
                    className={`rounded-md border px-1.5 py-0.5 text-[10px] transition-colors ${
                      expressionText === chip.value
                        ? "border-[#9C7A3F] bg-[#2A2233] text-[#F5E6C8]"
                        : "border-[#C4A265]/38 bg-[#EFE7D8]/65 text-[#4B3F46] hover:bg-[#C4A265]/18"
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
              <textarea
                rows={2}
                value={expressionText}
                onChange={(e) =>
                  patchForm({ expressionText: e.target.value, manualFinalPrompt: null })
                }
                placeholder="例如：微微得意的浅笑、眼神微斜看向镜头、双颊淡红晕..."
                className="rounded-lg border border-[#C4A265]/45 bg-white/85 p-2 text-[11px] leading-relaxed"
              />
            </div>

            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] text-[#5C4E46] font-semibold">发型与刘海</label>
                {kit && kit.modules.hairstyles.length > 0 && (
                  <select
                    value={hairstyleId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      const mod = kit.modules.hairstyles.find((h) => h.id === nextId);
                      patchForm({
                        hairstyleId: nextId,
                        ...(mod ? { hairstyleText: mod.prompt } : {}),
                        manualFinalPrompt: null,
                      });
                      enableLinkedRefs(mod?.linked_refs);
                    }}
                    className="rounded-md border border-[#C4A265]/45 bg-white/85 px-2 py-0.5 text-[11px] max-w-[200px]"
                  >
                    {kit.modules.hairstyles.map((h) => (
                      <option key={h.id} value={h.id}>
                        模板：{h.label}
                      </option>
                    ))}
                    <option value="__custom__">自定义 / 已修改</option>
                  </select>
                )}
              </div>
              <textarea
                rows={2}
                value={hairstyleText}
                onChange={(e) =>
                  patchForm({
                    hairstyleId: "__custom__",
                    hairstyleText: e.target.value,
                    manualFinalPrompt: null,
                  })
                }
                placeholder="可自由编辑发型、编发、刘海与呆毛（留空则沿用身份参考图发型）"
                className="rounded-lg border border-[#C4A265]/45 bg-white/85 p-2 text-[11px] leading-relaxed"
              />
            </div>

            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] text-[#5C4E46] font-semibold">上装 / 外套 / 主装</label>
                {kit && kit.modules.outfits.length > 0 && (
                  <select
                    value={outfitId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      const mod = kit.modules.outfits.find((o) => o.id === nextId);
                      patchForm({
                        outfitId: nextId,
                        ...(mod ? { outfitText: mod.prompt } : {}),
                        manualFinalPrompt: null,
                      });
                      enableLinkedRefs(mod?.linked_refs);
                    }}
                    className="rounded-md border border-[#C4A265]/45 bg-white/85 px-2 py-0.5 text-[11px] max-w-[200px]"
                  >
                    {kit.modules.outfits.map((o) => (
                      <option key={o.id} value={o.id}>
                        模板：{o.label}
                      </option>
                    ))}
                    <option value="__custom__">自定义 / 已修改</option>
                  </select>
                )}
              </div>
              <textarea
                rows={3}
                value={outfitText}
                onChange={(e) =>
                  patchForm({
                    outfitId: "__custom__",
                    outfitText: e.target.value,
                    manualFinalPrompt: null,
                  })
                }
                placeholder="可填写整套连衣裙/长袍，或只写上衣与外套再配合下方下装混搭..."
                className="rounded-lg border border-[#C4A265]/45 bg-white/85 p-2 text-[11px] leading-relaxed"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-[11px] text-[#5C4E46] font-semibold">
                下装 / 裙裤与鞋袜（可单独混搭，留空则随主装）
              </label>
              <textarea
                rows={2}
                value={bottomFootwearText}
                onChange={(e) =>
                  patchForm({ bottomFootwearText: e.target.value, manualFinalPrompt: null })
                }
                placeholder="例如：深紫百褶短裙、过膝白袜配浅紫蝴蝶结玛丽珍鞋..."
                className="rounded-lg border border-[#C4A265]/45 bg-white/85 p-2 text-[11px] leading-relaxed"
              />
            </div>

            {kit && kit.modules.accessories.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1 border-t border-[#C4A265]/20">
                {kit.modules.accessories.map((acc) => {
                  const on = enabledAccessoryIds.includes(acc.id);
                  return (
                    <label
                      key={acc.id}
                      className="flex items-center gap-1.5 cursor-pointer text-[11px]"
                    >
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={(e) => {
                          if (e.target.checked) {
                            patchForm({
                              enabledAccessoryIds: [...enabledAccessoryIds, acc.id],
                              manualFinalPrompt: null,
                            });
                            enableLinkedRefs(acc.linked_refs);
                          } else {
                            patchForm({
                              enabledAccessoryIds: enabledAccessoryIds.filter((i) => i !== acc.id),
                              manualFinalPrompt: null,
                            });
                          }
                        }}
                        className="accent-[#9C7A3F]"
                      />
                      <span>{acc.label}</span>
                    </label>
                  );
                })}
              </div>
            )}

            <div className="flex flex-col gap-1">
              <label className="text-[11px] text-[#5C4E46] font-semibold">配饰与体侧道具</label>
              <input
                type="text"
                value={rolledAccessoryText}
                onChange={(e) =>
                  patchForm({ rolledAccessoryText: e.target.value, manualFinalPrompt: null })
                }
                placeholder="例如：星月发夹、淡紫缎带choker、手提小皮包或法杖..."
                className="rounded-lg border border-[#C4A265]/45 bg-white/85 px-2.5 py-1.5 text-[11px]"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-[11px] text-[#5C4E46] font-semibold">光影 / 镜头 / 额外补充</label>
              <textarea
                rows={2}
                value={prompt}
                onChange={(e) => patchForm({ prompt: e.target.value, manualFinalPrompt: null })}
                placeholder="例如：柔和漫射自然光、清透布料质感、轻微逆光发丝光泽..."
                className="rounded-lg border border-[#C4A265]/45 bg-white/85 p-2 text-[11px] leading-relaxed"
              />
            </div>

            {poseMode === "live2d_safe" && (
              <label className="flex items-start gap-2 cursor-pointer text-[11px] text-[#5C4E46]">
                <input
                  type="checkbox"
                  checked={appendLive2dSpec}
                  onChange={(e) =>
                    patchForm({ appendLive2dSpec: e.target.checked, manualFinalPrompt: null })
                  }
                  className="accent-[#9C7A3F] mt-0.5"
                />
                <span>自动追加 Live2D 拆层规范（双臂不挡胸/脸、完整全身、纯白底）</span>
              </label>
            )}
          </div>

          {/* 5. Directly Editable Final Sent Prompt */}
          <details className="rounded-xl border border-[#C4A265]/40 bg-[#EFE7D8]/60 px-3 py-2">
            <summary className="cursor-pointer text-[11px] font-bold text-[#4B3F46]">
              最终发送提示词（可直接全文改写 · {effectiveFinalPrompt.length} 字）
              {manualFinalPrompt !== null && (
                <span className="ml-1.5 text-[10px] text-[#9C7A3F]">· 已手动改写</span>
              )}
            </summary>
            <div className="mt-2 flex flex-col gap-1.5">
              <textarea
                rows={7}
                value={effectiveFinalPrompt}
                onChange={(e) => patchForm({ manualFinalPrompt: e.target.value })}
                className="w-full rounded-lg border border-[#C4A265]/45 bg-[#FBF8F2] p-2.5 text-[11px] leading-relaxed"
              />
              {manualFinalPrompt !== null && (
                <button
                  type="button"
                  onClick={() => patchForm({ manualFinalPrompt: null })}
                  className="self-end flex items-center gap-1 text-[10px] font-semibold text-[#9C7A3F] hover:underline"
                >
                  <RotateCcw className="w-3 h-3" />
                  恢复按上方模块自动拼装
                </button>
              )}
            </div>
          </details>

          {/* 6. Ad-hoc extra reference upload */}
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              void handleAddExtraReferences(e.dataTransfer.files);
            }}
            className="flex flex-col gap-1.5"
          >
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-semibold text-[#4B3F46]">临时参考图（可选拖入）</label>
              <span className="text-[10px] text-[#9C7A3F]">总随图上限 6 张</span>
            </div>
            <input
              ref={refInputRef}
              type="file"
              multiple
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                void handleAddExtraReferences(e.target.files);
                e.target.value = "";
              }}
            />
            <div className="grid grid-cols-5 gap-1.5">
              {extraReferences.map((ref) => (
                <div
                  key={ref.id}
                  className="relative aspect-square rounded-lg border border-[#C4A265]/45 bg-[#1D1922] overflow-hidden group"
                >
                  <img
                    src={ref.dataUrl}
                    alt={ref.name}
                    onClick={() =>
                      setInspectRef({
                        source: "extra",
                        id: ref.id,
                        label: ref.name,
                        roleLabel: "临时参考图",
                        dataUrl: ref.dataUrl,
                        instruction: "Additional user-supplied visual reference.",
                      })
                    }
                    title="点击查看大图"
                    className="w-full h-full object-contain cursor-zoom-in"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setExtraReferences((prev) => prev.filter((item) => item.id !== ref.id))
                    }
                    className="absolute top-0.5 right-0.5 p-0.5 rounded bg-black/75 text-white opacity-0 group-hover:opacity-100"
                  >
                    <Trash2 className="w-2.5 h-2.5" />
                  </button>
                </div>
              ))}
              {extraReferences.length < 6 && (
                <button
                  type="button"
                  onClick={() => refInputRef.current?.click()}
                  className="aspect-square rounded-lg border border-dashed border-[#C4A265]/55 bg-[#FBF8F2]/70 flex flex-col items-center justify-center text-[#6C5F58] hover:border-[#9C7A3F]"
                >
                  <ImagePlus className="w-3.5 h-3.5 text-[#9C7A3F]" />
                </button>
              )}
            </div>
          </div>

          {/* 7. Aspect Ratio, Size & Gacha Draw Controls */}
          <div className="grid grid-cols-3 gap-2">
            <select
              value={aspectRatio}
              onChange={(e) => patchForm({ aspectRatio: e.target.value })}
              className="rounded-xl border border-[#C4A265]/45 bg-[#FBF8F2] px-2 py-2 text-[11px]"
            >
              {ASPECT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <select
              value={imageSize}
              disabled={modelCaps.supportedSizes.length === 0}
              onChange={(e) => setImageSize(e.target.value as ImageResolutionOption)}
              className="rounded-xl border border-[#C4A265]/45 bg-[#FBF8F2] px-2 py-2 text-[11px] disabled:opacity-60"
            >
              <option value="auto">随模型默认</option>
              {modelCaps.supportedSizes.map((sz) => (
                <option key={sz} value={sz}>
                  {sz}
                </option>
              ))}
            </select>
            <select
              value={rollCount}
              onChange={(e) => patchForm({ rollCount: Number(e.target.value) as 1 | 2 | 4 })}
              className="rounded-xl border border-[#C4A265]/55 bg-[#FBF8F2] px-2 py-2 text-[11px] font-semibold"
            >
              <option value={1}>单抽 (1 张)</option>
              <option value={2}>双抽 (2 张)</option>
              <option value={4}>四连抽 (4 张)</option>
            </select>
          </div>

          {errorText && (
            <div className="rounded-xl border border-[#9A3342]/45 bg-[#9A3342]/10 px-3 py-2 text-[11px] text-[#9A3342] break-all">
              {errorText}
            </div>
          )}

          {generating ? (
            <div className="flex gap-2">
              <div className="flex-1 flex items-center justify-center gap-2 rounded-xl bg-[#2A2233] text-[#F5F0E8] px-4 py-3 text-xs font-bold">
                <Loader2 className="w-4 h-4 animate-spin text-[#C4A265]" />
                {drawProgress || "正在生成立绘..."}
              </div>
              <button
                type="button"
                onClick={() => {
                  cancelDrawRef.current = true;
                }}
                className="flex items-center gap-1 rounded-xl border border-[#9A3342]/50 bg-[#9A3342]/12 text-[#9A3342] px-3 py-3 text-xs font-bold hover:bg-[#9A3342]/20"
              >
                <Square className="w-3.5 h-3.5" />
                停止
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => void runGenerateDraw(effectiveFinalPrompt, rollCount)}
              disabled={!effectiveFinalPrompt.trim() || rollingPrompt}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#2A2233] text-[#F5F0E8] px-4 py-3 text-xs font-bold hover:bg-[#3B3048] disabled:opacity-45 transition-colors shadow-sm"
            >
              <Sparkles className="w-4 h-4 text-[#C4A265]" />
              {rollCount > 1 ? `🎲 连抽 ${rollCount} 张立绘` : "生成角色立绘"}
            </button>
          )}
        </div>
      </aside>

      {/* Draggable splitter */}
      <div
        role="separator"
        aria-orientation="vertical"
        title="左右拖动调整宽度（双击复位）"
        onMouseDown={startResizeLeft}
        onDoubleClick={() => {
          setLeftWidth(440);
          localStorage.setItem("atelier-gen-left-width", "440");
        }}
        className="w-1.5 shrink-0 cursor-col-resize bg-[#241E2B]/15 hover:bg-[#C4A265]/65 active:bg-[#C4A265] transition-colors"
      />

      {/* Right Full-Viewport Obsidian Stage */}
      <main className="flex-1 min-w-0 h-full bg-[#1D1922] text-[#F5F0E8] flex flex-col overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#C4A265]/25 bg-[#241E2B] flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="text-[#B6ACBC]">
            {selectedCandidate
              ? `当前预览候选图 · 画幅 ${selectedCandidate.aspectRatio} · 共 ${candidates.length} 张（自动本地持久化）`
              : "导入设定包、AI Roll 灵感或连抽立绘，挑中后一键送入拆层工作台"}
          </div>
          <div className="flex items-center gap-2">
            {selectedCandidate && (
              <>
                <button
                  type="button"
                  onClick={onOpenCopilot}
                  className="flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#C4A265]/70 bg-[#C4A265]/22 px-3 py-1.5 text-xs font-semibold text-[#F5E6C8] hover:bg-[#C4A265]/32"
                >
                  <MessageSquareText className="w-3.5 h-3.5 text-[#C4A265]" />
                  对话微调此图
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadCandidate(selectedCandidate)}
                  className="flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs hover:bg-white/10"
                >
                  <Download className="w-3.5 h-3.5 text-[#C4A265]" />
                  下载原图
                </button>
              </>
            )}
            <button
              type="button"
              disabled={!selectedCandidate}
              onClick={() => {
                if (selectedCandidate) onUseAsSource(selectedCandidate.imageDataUrl, false);
              }}
              className="flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#C4A265]/55 bg-[#2A2233] px-3 py-1.5 text-xs font-semibold text-[#F5E6C8] hover:bg-[#3A2F46] disabled:opacity-40"
            >
              <ArrowRight className="w-3.5 h-3.5 text-[#C4A265]" />
              送入拆层工作台
            </button>
            <button
              type="button"
              disabled={!selectedCandidate}
              onClick={() => {
                if (selectedCandidate) onUseAsSource(selectedCandidate.imageDataUrl, true);
              }}
              className="flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#C4A265] text-[#1D1922] px-3.5 py-1.5 text-xs font-bold hover:bg-[#D4B476] disabled:opacity-40"
            >
              <Sparkles className="w-3.5 h-3.5" />
              送入拆层并 AI 规划图层
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 p-6 flex items-center justify-center overflow-hidden">
          {selectedCandidate ? (
            <div className="h-full max-w-full rounded-2xl border border-[#C4A265]/40 checker-dark overflow-hidden shadow-2xl flex items-center justify-center">
              <img
                src={selectedCandidate.imageDataUrl}
                alt="Generated Character"
                className="max-h-full max-w-full object-contain"
              />
            </div>
          ) : (
            <div className="max-w-md text-center text-[#9A8FA3] flex flex-col items-center gap-3">
              <div className="w-14 h-14 rounded-full bg-[#C4A265]/12 border border-[#C4A265]/35 flex items-center justify-center">
                <Wand2 className="w-7 h-7 text-[#C4A265]" />
              </div>
              <div className="font-grimoire text-xl font-bold text-[#F5E6C8]">
                设定包 · 创意 Roll · 独立素材库 · 连抽一条龙
              </div>
              <p className="text-xs leading-relaxed">
                导入角色设定包、AI Roll 穿搭方案、从「3 · 创意素材库」挑选单品，所有候选立绘与拆层进度都会自动持久化到本地磁盘，刷新和重启不会丢失。
              </p>
            </div>
          )}
        </div>

        {candidates.length > 0 && (
          <div className="px-4 py-3 border-t border-[#C4A265]/25 bg-[#241E2B]/90 flex items-center gap-2.5 overflow-x-auto atelier-scroll">
            {candidates.map((c) => (
              <div key={c.id} className="relative group shrink-0">
                <button
                  type="button"
                  onClick={() => onSelectCandidate(c.id)}
                  className={`w-16 h-24 rounded-xl overflow-hidden border-2 transition-all bg-[#1D1922] block ${
                    selectedCandidate?.id === c.id
                      ? "border-[#C4A265] scale-[1.03]"
                      : "border-white/15 opacity-70 hover:opacity-100"
                  }`}
                >
                  <img src={c.imageDataUrl} alt="" className="w-full h-full object-contain" />
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteCandidate(c.id)}
                  title="删除此候选图"
                  className="absolute -top-1.5 -right-1.5 p-1 rounded-full bg-[#9A3342] text-white opacity-0 group-hover:opacity-100 transition-opacity"
                >
                  <Trash2 className="w-2.5 h-2.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </main>

      {/* Reference Image Lightbox Viewer & Editor Modal */}
      {inspectRef && (
        <div
          onClick={() => setInspectRef(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#14101A]/75 backdrop-blur-sm p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl max-h-[86vh] rounded-2xl border border-[#C4A265]/65 parchment-surface shadow-2xl overflow-hidden text-[#2A2233] flex flex-col"
          >
            <div className="flex items-center justify-between px-5 py-3 border-b border-[#C4A265]/35 bg-[#FBF8F2]/85">
              <div className="flex items-center gap-2 min-w-0">
                <span className="px-2 py-0.5 rounded-md bg-[#2A2233] text-[#F5E6C8] text-[10px] font-semibold shrink-0">
                  {inspectRef.roleLabel}
                </span>
                <h3 className="text-sm font-bold truncate">{inspectRef.label}</h3>
                {inspectRef.dimensions && (
                  <span className="text-[11px] text-[#6C5F58] font-mono shrink-0">
                    {inspectRef.dimensions}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <a
                  href={inspectRef.dataUrl}
                  download={`${inspectRef.id}.png`}
                  className="flex items-center gap-1 rounded-lg border border-[#C4A265]/50 bg-[#FBF8F2] px-2.5 py-1 text-[11px] hover:bg-[#EFE7D8]"
                >
                  <Download className="w-3 h-3 text-[#9C7A3F]" />
                  下载原图
                </a>
                <button
                  type="button"
                  onClick={() => setInspectRef(null)}
                  className="p-1.5 rounded-lg text-[#6C5F58] hover:bg-[#C4A265]/15"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[1fr_280px] overflow-hidden">
              <div className="checker-dark p-4 flex items-center justify-center overflow-auto">
                <img
                  src={inspectRef.dataUrl}
                  alt={inspectRef.label}
                  className="max-h-[62vh] max-w-full object-contain rounded-lg shadow-lg"
                />
              </div>

              <div className="p-4 border-l border-[#C4A265]/30 flex flex-col gap-3 text-xs overflow-y-auto atelier-scroll">
                <div className="flex flex-col gap-1">
                  <label className="font-bold text-[#4B3F46]">发给模型的用途与优先级指令</label>
                  <textarea
                    rows={6}
                    value={inspectRef.instruction}
                    readOnly={inspectRef.source !== "kit"}
                    onChange={(e) =>
                      handleUpdateKitRef(inspectRef.id, { instruction: e.target.value })
                    }
                    className="rounded-xl border border-[#C4A265]/45 bg-[#FBF8F2] p-2.5 text-[11px] leading-relaxed read-only:opacity-80"
                  />
                </div>

                {inspectRef.source === "kit" && (
                  <>
                    <input
                      ref={replaceKitRefInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        e.target.value = "";
                        if (!f) return;
                        const dataUrl = await readFileAsDataUrl(f);
                        handleUpdateKitRef(inspectRef.id, { dataUrl });
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => replaceKitRefInputRef.current?.click()}
                      className="flex items-center justify-center gap-1.5 rounded-xl border border-[#C4A265]/55 bg-[#FBF8F2] px-3 py-2 text-xs font-semibold hover:bg-[#EFE7D8]"
                    >
                      <Upload className="w-3.5 h-3.5 text-[#9C7A3F]" />
                      替换为本地参考图
                    </button>

                    <button
                      type="button"
                      disabled={strippingMannequin}
                      onClick={() =>
                        void handleStripToMannequinAnchor(inspectRef.dataUrl, inspectRef.id)
                      }
                      className="flex items-center justify-center gap-1.5 rounded-xl bg-[#2A2233] text-[#F5F0E8] px-3 py-2.5 text-xs font-semibold hover:bg-[#3B3048] disabled:opacity-45"
                    >
                      {strippingMannequin ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C4A265]" />
                      ) : (
                        <UserRound className="w-3.5 h-3.5 text-[#C4A265]" />
                      )}
                      {strippingMannequin ? "正在剥离衣发..." : "AI 剥离衣发 → 素体比例锚"}
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
