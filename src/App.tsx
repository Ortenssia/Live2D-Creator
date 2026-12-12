import React, { useEffect, useRef, useState } from "react";
import {
  Download,
  Settings,
  Sparkles,
  Play,
  Square,
  Loader2,
  Layers,
  Wand2,
  FolderHeart,
  MessageSquareText,
  RotateCcw,
} from "lucide-react";
import type {
  CopilotMessage,
  CopilotStep,
  GeneratedCandidate,
  GenerateFormSnapshot,
  LayerGroup,
  LibraryAsset,
  SplitLayer,
  WorkshopSettings,
} from "./types";
import {
  buildEyeVariantPairedPrompt,
  createExpressionVariantGroups,
  createStandardTemplate,
  defaultSemanticsForRole,
  slugify,
} from "./data/presets";
import { importElainaAvatarZip } from "./utils/avatarExport";
import {
  clearWorkspaceSnapshot,
  loadDiskWorkshopSettings,
  loadWorkshopSettings,
  loadWorkspaceSnapshot,
  resolveSplitProvidersPool,
  saveWorkshopSettings,
  saveWorkspaceSnapshot,
  workshopTransport,
  type HealthInfo,
} from "./services/transport";
import {
  alignAndStripFiducialMarkers,
  alignLayerByEdgeCorrelation,
  detectFakeCheckerboard,
  inspectOpaqueBackdrop,
  loadImage,
  prepareSourceImageForApi,
  prepareSourceImageWithFiducials,
  preserveVisibleOriginalPixels,
  readFileAsDataUrl,
  renderParentLayerAsSource,
  splitPairedImageAtMidline,
} from "./utils/imageProcessing";
import { calibrateOverlayOpacity, cleanIsolatedLayerArtifacts } from "./utils/qaInspection";
import { LayerTreeSidebar } from "./components/LayerTreeSidebar";
import { CanvasStage } from "./components/CanvasStage";
import { InspectorPanel } from "./components/InspectorPanel";
import { SettingsModal } from "./components/SettingsModal";
import { ExportModal } from "./components/ExportModal";
import { GenerateWorkspace } from "./components/GenerateWorkspace";
import { AssetLibraryWorkspace } from "./components/AssetLibraryWorkspace";
import { AtelierCopilotDrawer } from "./components/AtelierCopilotDrawer";

const INITIAL_GENERATE_FORM: GenerateFormSnapshot = {
  kit: null,
  enabledKitRefIds: [],
  eyeStyleText: "",
  hairColorText: "",
  artStyleText: "",
  bodyFrameText: "",
  poseMode: "live2d_safe",
  poseId: "natural_stand",
  poseText:
    "自然放松的正面全身站姿，头部微微侧倾约 6 度，重心略偏一侧呈轻盈站姿，双臂自然微离躯干垂落舒展，手指放松微曲，不遮挡胸口与躯干轮廓。",
  hairstyleId: "__custom__",
  hairstyleText: "",
  outfitId: "__custom__",
  outfitText: "",
  bottomFootwearText: "",
  enabledAccessoryIds: [],
  rolledAccessoryText: "",
  expressionText: "清澈温柔的浅笑，视线自然看向前方镜头，神态从容灵动。",
  prompt: "",
  manualFinalPrompt: null,
  appendLive2dSpec: true,
  aspectRatio: "2:3",
  rollCount: 1,
};

export function App() {
  const [settings, setSettings] = useState<WorkshopSettings>(() => loadWorkshopSettings());
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [activeTab, setActiveTab] = useState<"generate" | "split" | "library">("generate");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [copilotOpen, setCopilotOpen] = useState(false);

  const [candidates, setCandidates] = useState<GeneratedCandidate[]>([]);
  const [selectedCandidateId, setSelectedCandidateId] = useState<string | null>(null);
  const [generateForm, setGenerateForm] = useState<GenerateFormSnapshot>(INITIAL_GENERATE_FORM);

  const [libraryAssets, setLibraryAssets] = useState<LibraryAsset[]>([]);
  const [attachedAssetIds, setAttachedAssetIds] = useState<string[]>([]);

  const [sourceImageUrl, setSourceImageUrl] = useState<string | null>(null);
  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number }>({
    width: 1664,
    height: 2496,
  });
  const [groups, setGroups] = useState<LayerGroup[]>([]);
  const [layers, setLayers] = useState<SplitLayer[]>([]);
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);

  const [copilotMessages, setCopilotMessages] = useState<CopilotMessage[]>([]);
  const [planning, setPlanning] = useState(false);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchProgress, setBatchProgress] = useState("");
  const [batchConcurrency, setBatchConcurrency] = useState<number>(() => {
    const saved = Number(localStorage.getItem("atelier-batch-concurrency"));
    return [1, 2, 4, 6, 8].includes(saved) ? saved : 4;
  });
  const [notice, setNotice] = useState<string | null>(null);
  const [workspaceHydrated, setWorkspaceHydrated] = useState(false);

  const cancelRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);

  const [leftPaneWidth, setLeftPaneWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem("atelier-split-left-width"));
    return Number.isFinite(saved) && saved >= 220 && saved <= 520 ? saved : 290;
  });
  const [rightPaneWidth, setRightPaneWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem("atelier-split-right-width"));
    return Number.isFinite(saved) && saved >= 240 && saved <= 540 ? saved : 310;
  });

  const showNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((curr) => (curr === msg ? null : curr));
    }, 4500);
  };

  // Copilot workflow card helpers (Gemini-style collapsible thinking/step cards)
  const startWorkflowCard = (title: string, initialText: string, steps?: CopilotStep[]): string => {
    const id = `wf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setCopilotMessages((prev) => [
      ...prev,
      {
        id,
        role: "workflow",
        title,
        text: initialText,
        status: "running",
        startedAt: Date.now(),
        steps: steps || [],
        createdAt: Date.now(),
      },
    ]);
    return id;
  };

  const updateWorkflowCard = (
    id: string,
    updater: (prev: CopilotMessage) => CopilotMessage,
  ) => {
    setCopilotMessages((prev) => prev.map((m) => (m.id === id ? updater(m) : m)));
  };

  // Hydrate settings, library, and full persisted workspace on boot
  useEffect(() => {
    workshopTransport.checkHealth().then((info) => setHealth(info));

    loadDiskWorkshopSettings().then((diskSettings) => {
      if (diskSettings) {
        setSettings(diskSettings);
      } else {
        setSettings((curr) => {
          if (curr.providers.some((p) => p.apiKey.trim())) {
            saveWorkshopSettings(curr, true);
          }
          return curr;
        });
      }
    });

    workshopTransport.listLibraryAssets().then((items) => setLibraryAssets(items));

    loadWorkspaceSnapshot()
      .then((snap) => {
        if (snap) {
          setActiveTab(snap.activeTab || "generate");
          setSourceImageUrl(snap.sourceImageUrl || null);
          if (snap.canvasSize?.width && snap.canvasSize?.height) {
            setCanvasSize(snap.canvasSize);
          }
          setGroups(Array.isArray(snap.groups) ? snap.groups : []);
          setLayers(Array.isArray(snap.layers) ? snap.layers : []);
          setSelectedLayerId(snap.selectedLayerId || null);
          setCandidates(Array.isArray(snap.candidates) ? snap.candidates : []);
          setSelectedCandidateId(snap.selectedCandidateId || null);
          setAttachedAssetIds(Array.isArray(snap.attachedAssetIds) ? snap.attachedAssetIds : []);
          if (snap.generateForm) {
            setGenerateForm({ ...INITIAL_GENERATE_FORM, ...snap.generateForm });
          }
          setCopilotMessages(Array.isArray(snap.copilotMessages) ? snap.copilotMessages : []);
        }
      })
      .finally(() => setWorkspaceHydrated(true));
  }, []);

  // Auto-persist workspace snapshot to local disk (debounced 450ms)
  useEffect(() => {
    if (!workspaceHydrated) return;
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      void saveWorkspaceSnapshot({
        activeTab,
        sourceImageUrl,
        canvasSize,
        groups,
        layers,
        selectedLayerId,
        candidates,
        selectedCandidateId,
        attachedAssetIds,
        generateForm,
        copilotMessages,
        savedAt: Date.now(),
      });
    }, 450);
    return () => {
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    };
  }, [
    workspaceHydrated,
    activeTab,
    sourceImageUrl,
    canvasSize,
    groups,
    layers,
    selectedLayerId,
    candidates,
    selectedCandidateId,
    attachedAssetIds,
    generateForm,
    copilotMessages,
  ]);

  const handleSettingsChange = (
    updater: React.SetStateAction<WorkshopSettings>,
    immediateDisk = false,
  ) => {
    setSettings((prev) => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      saveWorkshopSettings(next, immediateDisk);
      return next;
    });
  };

  const handleResetProject = async () => {
    if (!window.confirm("确定清空当前项目画布、候选立绘与拆层记录？（接口配置与创意素材库不受影响）")) {
      return;
    }
    setSourceImageUrl(null);
    setGroups([]);
    setLayers([]);
    setSelectedLayerId(null);
    setCandidates([]);
    setSelectedCandidateId(null);
    setCopilotMessages([]);
    setGenerateForm(INITIAL_GENERATE_FORM);
    await clearWorkspaceSnapshot();
    showNotice("已重置当前工作区项目");
  };

  const startPaneResize = (side: "left" | "right", event: React.MouseEvent) => {
    event.preventDefault();
    const startX = event.clientX;
    const initial = side === "left" ? leftPaneWidth : rightPaneWidth;
    const onMove = (e: MouseEvent) => {
      const delta = e.clientX - startX;
      if (side === "left") {
        const next = Math.max(220, Math.min(520, initial + delta));
        setLeftPaneWidth(next);
        localStorage.setItem("atelier-split-left-width", String(next));
      } else {
        const next = Math.max(240, Math.min(540, initial - delta));
        setRightPaneWidth(next);
        localStorage.setItem("atelier-split-right-width", String(next));
      }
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

  const handleUploadSourceImage = async (file: File) => {
    try {
      const dataUrl = await readFileAsDataUrl(file);
      await applySourceDataUrl(dataUrl, false);
    } catch (err) {
      showNotice(`原图加载失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const applySourceDataUrl = async (dataUrl: string, autoPlan: boolean) => {
    const img = await loadImage(dataUrl);
    setSourceImageUrl(dataUrl);
    setCanvasSize({
      width: img.naturalWidth || 1664,
      height: img.naturalHeight || 2496,
    });
    setActiveTab("split");
    showNotice(`已载入立绘原图（${img.naturalWidth} × ${img.naturalHeight}）`);
    if (autoPlan) {
      await runPlanLayersForUrl(dataUrl);
    }
  };

  const runPlanLayersForUrl = async (targetUrl: string) => {
    setPlanning(true);
    setCopilotOpen(true);
    const started = Date.now();
    const cardId = startWorkflowCard(
      `AI 看图规划图层 · ${settings.plannerRoute.model}`,
      "正在分析角色服装结构、发型层次与五官区域...",
      [{ id: "s1", label: "读取立绘并调用视觉模型分析部件", status: "running" }],
    );
    try {
      const prepared = await prepareSourceImageForApi(targetUrl, { maxEdge: 1280 });
      const planned = await workshopTransport.planLayers(prepared, settings);
      setGroups(planned.groups);
      setLayers(planned.layers);
      setSelectedLayerId(planned.layers[0]?.id ?? null);
      const sec = Number(((Date.now() - started) / 1000).toFixed(1));
      updateWorkflowCard(cardId, (m) => ({
        ...m,
        status: "done",
        durationSec: sec,
        text: `已按当前立绘自动规划 ${planned.groups.length} 个分组、${planned.layers.length} 个图层。`,
        steps: [
          { id: "s1", label: "视觉结构分析完成", status: "done", detail: `${sec}s` },
          ...planned.groups.map((g) => ({
            id: g.id,
            label: g.name,
            status: "done" as const,
            detail: `${planned.layers.filter((l) => l.groupId === g.id).length} 层`,
          })),
        ],
      }));
      showNotice(`AI 已规划 ${planned.groups.length} 个分组、${planned.layers.length} 个图层`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      updateWorkflowCard(cardId, (m) => ({
        ...m,
        status: "error",
        text: `图层规划失败：${msg}`,
        steps: [{ id: "s1", label: "规划中断", status: "error", detail: msg }],
      }));
      showNotice(`AI 图层规划失败：${msg}`);
    } finally {
      setPlanning(false);
    }
  };

  const handlePlanLayers = async () => {
    if (!sourceImageUrl) return;
    await runPlanLayersForUrl(sourceImageUrl);
  };

  const handleBatchImportPngs = async (files: FileList) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    try {
      const groupId = groups[0]?.id || `group_imported_${Date.now()}`;
      if (groups.length === 0) {
        setGroups([
          {
            id: groupId,
            name: "导入的分层 PNG",
            psdFolderName: "01_Imported_Layers",
            description: "批量导入的透明图层，可在右侧调整语义角色与骨骼绑定。",
            visible: true,
            expanded: true,
          },
        ]);
      }

      const loaded = await Promise.all(
        list.map(async (file, idx) => {
          const dataUrl = await readFileAsDataUrl(file);
          const stem = file.name.replace(/\.[^.]+$/, "");
          const defaults = defaultSemanticsForRole("accessory", "center");
          return {
            id: slugify(`${stem}_${idx + 1}`, `layer_${Date.now()}_${idx}`),
            groupId,
            name: stem,
            psdName: stem,
            prompt: `Extract ONLY ${stem}.`,
            status: "done" as const,
            imageUrl: dataUrl,
            visible: true,
            opacity: 100,
            removeWhiteBg: false,
            matteThreshold: 22,
            checkedForSplit: false,
            role: "accessory" as const,
            side: "center" as const,
            bone: defaults.bone,
            hitZone: defaults.hitZone,
            depth: defaults.depth,
            blendMode: "normal" as const,
            deformer: defaults.deformer,
            variantKind: "none" as const,
          };
        }),
      );

      if (!sourceImageUrl && loaded[0]?.imageUrl) {
        const img = await loadImage(loaded[0].imageUrl);
        setCanvasSize({
          width: img.naturalWidth || 1664,
          height: img.naturalHeight || 2496,
        });
      }

      setLayers((prev) => [...prev, ...loaded]);
      setSelectedLayerId(loaded[0]?.id ?? null);
      showNotice(`已批量导入 ${loaded.length} 张 PNG 图层`);
    } catch (err) {
      showNotice(`批量导入 PNG 失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleLoadTemplate = () => {
    const tpl = createStandardTemplate();
    setGroups(tpl.groups);
    setLayers(tpl.layers);
    setSelectedLayerId(tpl.layers[0]?.id ?? null);
    showNotice(`已载入标准基础模板（${tpl.layers.length} 个预设图层，可自由增删）`);
  };

  const handleAddGroup = () => {
    const num = groups.length + 1;
    const id = `group_custom_${Date.now()}`;
    setGroups((prev) => [
      ...prev,
      {
        id,
        name: `自定义分组 ${num}`,
        psdFolderName: `${String(num).padStart(2, "0")}_Custom`,
        description: "",
        visible: true,
        expanded: true,
      },
    ]);
  };

  const handleDeleteGroup = (groupId: string) => {
    setGroups((prev) => prev.filter((g) => g.id !== groupId));
    setLayers((prev) => prev.filter((l) => l.groupId !== groupId));
    if (layers.find((l) => l.id === selectedLayerId)?.groupId === groupId) {
      setSelectedLayerId(null);
    }
  };

  const handleMoveGroup = (groupId: string, dir: -1 | 1) => {
    setGroups((prev) => {
      const idx = prev.findIndex((g) => g.id === groupId);
      const nextIdx = idx + dir;
      if (idx < 0 || nextIdx < 0 || nextIdx >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, item);
      return copy;
    });
  };

  const handleAddLayer = (groupId: string) => {
    const defaults = defaultSemanticsForRole("accessory", "center");
    const id = slugify(`part_${Date.now().toString(36)}`, "part");
    setLayers((prev) => [
      ...prev,
      {
        id,
        groupId,
        name: "新部件图层",
        psdName: `Part_${layers.length + 1}`,
        prompt: "Extract ONLY this specific accessory/garment part with clean edges.",
        status: "pending",
        imageUrl: null,
        visible: true,
        opacity: 100,
        removeWhiteBg: true,
        matteThreshold: 22,
        checkedForSplit: true,
        role: "accessory",
        side: "center",
        bone: defaults.bone,
        hitZone: defaults.hitZone,
        depth: defaults.depth,
        blendMode: "normal",
        deformer: defaults.deformer,
        variantKind: "none",
      },
    ]);
    setGroups((prev) => prev.map((g) => (g.id === groupId ? { ...g, expanded: true } : g)));
    setSelectedLayerId(id);
  };

  const handleUpdateLayer = (layerId: string, patch: Partial<SplitLayer>) => {
    setLayers((prev) => prev.map((l) => (l.id === layerId ? { ...l, ...patch } : l)));
  };

  const handleDeleteLayer = (layerId: string) => {
    setLayers((prev) => prev.filter((l) => l.id !== layerId));
    if (selectedLayerId === layerId) setSelectedLayerId(null);
  };

  const handleMoveLayer = (layerId: string, dir: -1 | 1) => {
    setLayers((prev) => {
      const target = prev.find((l) => l.id === layerId);
      if (!target) return prev;
      const groupIndices = prev
        .map((l, idx) => (l.groupId === target.groupId ? idx : -1))
        .filter((idx) => idx >= 0);
      const pos = groupIndices.indexOf(prev.indexOf(target));
      const nextPos = pos + dir;
      if (pos < 0 || nextPos < 0 || nextPos >= groupIndices.length) return prev;
      const copy = [...prev];
      [copy[groupIndices[pos]], copy[groupIndices[nextPos]]] = [
        copy[groupIndices[nextPos]],
        copy[groupIndices[pos]],
      ];
      return copy;
    });
  };

  const [preferredHeadCrop, setPreferredHeadCrop] = useState<SplitLayer["cropRegion"]>(undefined);

  const handleImportAvatarZip = async (file: File) => {
    try {
      const imported = await importElainaAvatarZip(file);
      setSourceImageUrl(imported.sourceImageUrl);
      setCanvasSize({ width: imported.canvasWidth, height: imported.canvasHeight });
      setGroups(imported.groups);
      setLayers(imported.layers);
      setSelectedLayerId(imported.layers[0]?.id ?? null);
      setPreferredHeadCrop(imported.headCropRegion);
      showNotice(
        `已导入装扮包「${imported.meta.displayName}」（${imported.layers.length} 层，${imported.canvasWidth}×${imported.canvasHeight}）`,
      );
    } catch (err) {
      showNotice(`装扮包导入失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleAddExpressionVariants = () => {
    const faceLayer = layers.find((l) => l.role === "face" && l.useLocalCrop && l.cropRegion);
    const headCrop = preferredHeadCrop || faceLayer?.cropRegion;
    const pack = createExpressionVariantGroups(headCrop);

    setGroups((prev) => {
      const existing = new Set(prev.map((g) => g.id));
      const toAdd = pack.groups.filter((g) => !existing.has(g.id));
      if (toAdd.length === 0) return prev;
      const faceIdx = prev.findIndex((g) => g.id.includes("face") || g.name.includes("五官"));
      if (faceIdx >= 0) {
        const copy = [...prev];
        copy.splice(faceIdx + 1, 0, ...toAdd);
        return copy;
      }
      return [...prev, ...toAdd];
    });

    setLayers((prev) => {
      const existingIds = new Set(prev.map((l) => l.id));
      const newVariants = pack.layers.filter((l) => !existingIds.has(l.id));
      // Uncheck already-done base layers so user can click Batch Split once to generate ONLY the new variants
      const baseUnchecked = prev.map((l) =>
        l.imageUrl && l.variantKind === "none" ? { ...l, checkedForSplit: false } : l,
      );
      return [...baseUnchecked, ...newVariants];
    });
    setSelectedLayerId(pack.layers[0]?.id ?? null);
    showNotice("已添加 8 个说话口型 + 4 组对称眼部表情差分（已自动勾选差分层，点击「批量拆层」即可自动成对生成）");
  };

  const handleUploadLayerImage = async (layerId: string, file: File) => {
    try {
      const dataUrl = await readFileAsDataUrl(file);
      handleUpdateLayer(layerId, {
        imageUrl: dataUrl,
        status: "done",
        errorMessage: undefined,
        removeWhiteBg: false,
      });
      showNotice(`已导入本地 PNG 到图层「${layers.find((l) => l.id === layerId)?.name ?? layerId}」`);
    } catch (err) {
      showNotice(`图层导入失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const resolveSourceUrlForLayer = async (layer: SplitLayer): Promise<string> => {
    if (layer.sourceLayerId) {
      const parent = layers.find((l) => l.id === layer.sourceLayerId && l.imageUrl);
      if (parent?.imageUrl) {
        return renderParentLayerAsSource({
          parentImageUrl: parent.imageUrl,
          canvasWidth: canvasSize.width,
          canvasHeight: canvasSize.height,
          parentCropRegion: parent.useLocalCrop ? parent.cropRegion : undefined,
          removeWhiteBg: parent.removeWhiteBg,
          matteMode: parent.matteMode || "white",
          matteThreshold: parent.matteThreshold,
        });
      }
    }
    return sourceImageUrl!;
  };

  const runGuidedLayerExtraction = async (options: {
    baseSourceUrl: string;
    layerName: string;
    instruction: string;
    useLocalCrop: boolean;
    cropRegion?: SplitLayer["cropRegion"];
    aspectRatio?: string;
    providerSlot: number;
    skipPixelLock?: boolean;
  }) => {
    const useFiducials = Boolean(settings.useFiducialMarkers);
    const cropRegion = options.useLocalCrop ? options.cropRegion : undefined;
    const maxEdge = options.useLocalCrop ? 1024 : 1536;

    const prepared = useFiducials
      ? await prepareSourceImageWithFiducials(options.baseSourceUrl, { cropRegion, maxEdge })
      : {
          dataUrl: await prepareSourceImageForApi(options.baseSourceUrl, { cropRegion, maxEdge }),
          geometry: null,
        };

    let bestDataUrl: string | null = null;
    let bestSummary = "";
    let bestFiducialCount = -1;
    let autoMatteRecommended = !settings.transparentBg;
    let resolvedMatteMode: "white" | "chroma_green" = settings.transparentBg ? "white" : "chroma_green";
    let forceChromaFallback = false;

    const maxAttempts = useFiducials ? 3 : 2;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const useTransparent = forceChromaFallback ? false : settings.transparentBg;
      const result = await workshopTransport.extractLayer(
        {
          sourceImage: prepared.dataUrl,
          layerName: options.layerName,
          instruction: options.instruction,
          aspectRatio: options.aspectRatio || (options.useLocalCrop ? "1:1" : "2:3"),
          imageSize: settings.imageSize,
          isCroppedFace: options.useLocalCrop,
          useFiducialMarkers: useFiducials,
          transparentBgOverride: useTransparent,
          backdropMode: useTransparent ? "transparent" : "chroma_green",
        },
        settings,
        options.providerSlot + attempt,
      );

      let detectedOpaqueMatte: "white" | "chroma_green" | null = null;
      if (useTransparent) {
        const chk = await detectFakeCheckerboard(result.imageDataUrl);
        if (chk.isFakeCheckerboard) {
          forceChromaFallback = true;
          continue;
        }
        const opaqueCheck = await inspectOpaqueBackdrop(result.imageDataUrl);
        if (opaqueCheck.isSolidOpaqueBorder) {
          if (opaqueCheck.detectedMatteMode) {
            detectedOpaqueMatte = opaqueCheck.detectedMatteMode;
          } else {
            forceChromaFallback = true;
            continue;
          }
        }
      }

      autoMatteRecommended =
        forceChromaFallback || Boolean(detectedOpaqueMatte) || result.autoMatteRecommended;
      resolvedMatteMode = forceChromaFallback
        ? "chroma_green"
        : detectedOpaqueMatte || result.matteMode || (useTransparent ? "white" : "chroma_green");

      const matteBeforeAlign = autoMatteRecommended
        ? { mode: resolvedMatteMode, threshold: 26 }
        : undefined;

      if (useFiducials && prepared.geometry) {
        const aligned = await alignAndStripFiducialMarkers(result.imageDataUrl, prepared.geometry);
        if (aligned.detectedCount > bestFiducialCount) {
          bestFiducialCount = aligned.detectedCount;
          bestDataUrl = options.skipPixelLock
            ? aligned.alignedDataUrl
            : await preserveVisibleOriginalPixels(
                aligned.alignedDataUrl,
                options.baseSourceUrl,
                { cropRegion },
              );
          bestSummary = aligned.summary;
        }
        if (aligned.detectedCount >= 2) break;
      } else {
        // Default clean path: translation-only edge cross-correlation on matted foreground + guarded pixel-lock
        const aligned = await alignLayerByEdgeCorrelation(
          result.imageDataUrl,
          options.baseSourceUrl,
          { cropRegion, matteBeforeAlign },
        );
        bestDataUrl = options.skipPixelLock
          ? aligned.alignedDataUrl
          : await preserveVisibleOriginalPixels(
              aligned.alignedDataUrl,
              options.baseSourceUrl,
              { cropRegion },
            );
        const driftMag = Math.hypot(aligned.shiftXPx, aligned.shiftYPx);
        const driftWarn =
          driftMag >= 24 ? ` · ⚠检测到较大位移(${Math.round(driftMag)}px)，建议差值质检复核` : "";
        bestSummary = options.skipPixelLock
          ? `${aligned.summary} · 补全保洁${driftWarn}`
          : `${aligned.summary} · 原画无损保真${driftWarn}`;
        break;
      }
    }

    if (!bestDataUrl) {
      throw new Error("拆层未返回有效图像");
    }
    return {
      alignedDataUrl: bestDataUrl,
      summary: bestSummary,
      autoMatteRecommended,
      matteMode: resolvedMatteMode,
      usedChromaFallback: forceChromaFallback,
    };
  };

  const extractLayerById = async (
    layerId: string,
    standalone = false,
    providerSlot = 0,
  ): Promise<void> => {
    const layer = layers.find((l) => l.id === layerId);
    if (!layer || !sourceImageUrl) return;

    const started = Date.now();
    handleUpdateLayer(layerId, { status: "splitting", errorMessage: undefined });
    let cardId: string | null = null;
    if (standalone) {
      setCopilotOpen(true);
      cardId = startWorkflowCard(
        `提取单层 · ${layer.name}`,
        `调用 ${settings.splitRoute.model} 进行部件分离与遮挡补全...`,
        [{ id: layer.id, label: layer.name, status: "running" }],
      );
    }
    try {
      const effectiveSource = await resolveSourceUrlForLayer(layer);
      const { alignedDataUrl, summary, autoMatteRecommended, matteMode, usedChromaFallback } =
        await runGuidedLayerExtraction({
          baseSourceUrl: effectiveSource,
          layerName: layer.name,
          instruction: layer.prompt,
          useLocalCrop: Boolean(layer.useLocalCrop),
          cropRegion: layer.cropRegion,
          aspectRatio: layer.aspectRatio,
          providerSlot,
          skipPixelLock:
            Boolean(layer.isCoarseParent) ||
            layer.variantKind === "mouth" ||
            layer.variantKind === "eye" ||
            ["face", "back_hair", "front_hair", "neck", "torso", "topwear", "leg"].includes(layer.role),
        });

      let nextOpacity = layer.opacity;
      let calibrationNote = "";
      if (layer.role === "blush" || layer.variantKind === "blush") {
        try {
          const cal = await calibrateOverlayOpacity({
            layerImageUrl: alignedDataUrl,
            sourceImageUrl,
            cropRegion: layer.useLocalCrop ? layer.cropRegion : undefined,
            currentOpacity: layer.opacity,
          });
          if (cal.changed) {
            nextOpacity = cal.recommendedOpacity;
            calibrationNote = ` · ${cal.summary}`;
          }
        } catch {
          // Keep default opacity if calibration cannot sample surrounding skin
        }
      }

      handleUpdateLayer(layerId, {
        imageUrl: alignedDataUrl,
        status: "done",
        errorMessage: undefined,
        opacity: nextOpacity,
        removeWhiteBg: autoMatteRecommended,
        matteMode,
      });
      const sec = Number(((Date.now() - started) / 1000).toFixed(1));
      const fallbackNote = usedChromaFallback ? " · 已自动切换绿幕色度抠图" : "";
      if (cardId) {
        updateWorkflowCard(cardId, (m) => ({
          ...m,
          status: "done",
          durationSec: sec,
          text: `已完成「${layer.name}」提取（${sec}s · ${summary}${calibrationNote}${fallbackNote}）。`,
          steps: [
            {
              id: layer.id,
              label: layer.name,
              status: "done",
              detail: `${sec}s · ${summary}${calibrationNote}${fallbackNote}`,
            },
          ],
        }));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      handleUpdateLayer(layerId, { status: "error", errorMessage: msg });
      if (cardId) {
        updateWorkflowCard(cardId, (m) => ({
          ...m,
          status: "error",
          text: `提取失败：${msg}`,
          steps: [{ id: layer.id, label: layer.name, status: "error", detail: msg }],
        }));
      }
      throw err;
    }
  };

  const extractPairedLayersById = async (
    layerId: string,
    standalone = true,
    providerSlot = 0,
  ): Promise<void> => {
    const layer = layers.find((l) => l.id === layerId);
    if (!layer || !sourceImageUrl) return;
    const oppositeSide =
      layer.side === "left" ? "right" : layer.side === "right" ? "left" : null;
    if (!oppositeSide) return;
    const sibling =
      layers.find((l) => {
        if (l.id === layer.id || l.side !== oppositeSide) return false;
        if (layer.variantKind === "eye") {
          return l.variantKind === "eye" && l.variantSlot === layer.variantSlot;
        }
        return (
          l.variantKind === layer.variantKind &&
          l.role === layer.role &&
          l.groupId === layer.groupId
        );
      }) ||
      layers.find((l) => {
        if (l.id === layer.id || l.side !== oppositeSide) return false;
        if (layer.variantKind === "eye") {
          return l.variantKind === "eye" && l.variantSlot === layer.variantSlot;
        }
        return l.variantKind === layer.variantKind && l.role === layer.role;
      });
    if (!sibling) return;

    const leftCharLayer = layer.side === "left" ? layer : sibling;
    const rightCharLayer = layer.side === "right" ? layer : sibling;
    const started = Date.now();

    handleUpdateLayer(leftCharLayer.id, { status: "splitting", errorMessage: undefined });
    handleUpdateLayer(rightCharLayer.id, { status: "splitting", errorMessage: undefined });
    let cardId: string | null = null;
    if (standalone) {
      setCopilotOpen(true);
      cardId = startWorkflowCard(
        `成对提取 + 中线切分 · ${leftCharLayer.name} + ${rightCharLayer.name}`,
        `一次成对提取左右对称部件并自动沿中线低谷切分...`,
        [{ id: "pair", label: `${leftCharLayer.name} + ${rightCharLayer.name}`, status: "running" }],
      );
    }

    try {
      const effectiveSource = await resolveSourceUrlForLayer(layer);
      const buildPairedPrompt = (): string => {
        if (layer.variantKind === "eye" && layer.variantSlot) {
          return buildEyeVariantPairedPrompt(layer.variantSlot);
        }
        const pairTitle = `${leftCharLayer.name} AND ${rightCharLayer.name}`;
        switch (layer.role) {
          case "eyelash":
            return `Extract BOTH the LEFT and RIGHT complete upper/lower eyelashes and thin upper eyelid creases TOGETHER (${pairTitle}). Smoothly complete any lash arc under overlapping bangs. Remove irises, pupils, sclera, highlights, eyebrows, skin, blush, nose, mouth, and hair.`;
          case "iris":
            return `Extract BOTH the LEFT and RIGHT colored irises and pupils TOGETHER (${pairTitle}), gently completing the top iris edge behind the upper lash. Remove eyelashes, sclera, eyebrows, skin, blush, nose, mouth, and hair.`;
          case "eyewhite":
            return `Extract BOTH the LEFT and RIGHT almond sclera / eye-white shapes TOGETHER (${pairTitle}) with subtle top lid shadow behind where the irises sit. Remove eyelashes, irises, pupils, highlights, eyebrows, skin, blush, nose, mouth, and hair.`;
          case "iris_highlight":
            return `Extract ONLY BOTH the LEFT and RIGHT bright white eye catchlights / specular highlights TOGETHER (${pairTitle}). Remove irises, pupils, sclera, eyelashes, eyebrows, skin, and hair.`;
          case "eyebrow":
            return `Extract BOTH the LEFT and RIGHT thin anime eyebrows TOGETHER (${pairTitle}), completing any tiny segment occluded by front bangs. Remove hair, eyelashes, eyes, skin, nose, and mouth.`;
          case "leg":
            return `Extract BOTH the LEFT and RIGHT legs TOGETHER (${pairTitle}) from upper thighs under the skirt hem to ankles, reconstructing occluded thigh tops cleanly. Remove skirt, belt, shoes, hands, torso, and hair.`;
          case "footwear":
            return `Extract BOTH the LEFT and RIGHT shoes/footwear TOGETHER (${pairTitle}) in exact original pixel positions. Remove legs/tights above the shoe openings and skirt.`;
          default:
            return `Extract BOTH the LEFT and RIGHT "${layer.role}" parts TOGETHER (${pairTitle}) keeping 100% matching scale, tilt, and original pixel positions. Remove all unrelated body parts, hair, clothes, and background.`;
        }
      };
      const pairedInstruction = buildPairedPrompt();

      const { alignedDataUrl, summary: alignSummary, autoMatteRecommended, matteMode, usedChromaFallback } =
        await runGuidedLayerExtraction({
          baseSourceUrl: effectiveSource,
          layerName: `${leftCharLayer.name}与${rightCharLayer.name}（成对）`,
          instruction: pairedInstruction,
          useLocalCrop: Boolean(layer.useLocalCrop),
          cropRegion: layer.cropRegion,
          aspectRatio: layer.aspectRatio,
          providerSlot,
          skipPixelLock: layer.variantKind !== "none",
        });

      const split = await splitPairedImageAtMidline(alignedDataUrl, {
        matteBeforeSplit: autoMatteRecommended ? { mode: matteMode, threshold: 26 } : undefined,
      });
      // Remember character-perspective chirality:
      // viewer-LEFT half = character's RIGHT side (`rightCharLayer`)
      // viewer-RIGHT half = character's LEFT side (`leftCharLayer`)
      handleUpdateLayer(rightCharLayer.id, {
        imageUrl: split.viewerLeftDataUrl,
        status: "done",
        errorMessage: undefined,
        removeWhiteBg: autoMatteRecommended,
        matteMode,
        useLocalCrop: layer.useLocalCrop,
        cropRegion: layer.cropRegion,
      });
      handleUpdateLayer(leftCharLayer.id, {
        imageUrl: split.viewerRightDataUrl,
        status: "done",
        errorMessage: undefined,
        removeWhiteBg: autoMatteRecommended,
        matteMode,
        useLocalCrop: layer.useLocalCrop,
        cropRegion: layer.cropRegion,
      });

      const sec = Number(((Date.now() - started) / 1000).toFixed(1));
      const fallbackNote = usedChromaFallback ? " · 已切换绿幕色度抠图" : "";
      const summary = `已完成成对提取并沿 x=${Math.round(split.splitXNorm * 100)}% 中线切分（${sec}s · ${alignSummary}${fallbackNote}）。`;
      if (cardId) {
        updateWorkflowCard(cardId, (m) => ({
          ...m,
          status: "done",
          durationSec: sec,
          text: summary,
          steps: [
            {
              id: "pair",
              label: `${leftCharLayer.name} + ${rightCharLayer.name}`,
              status: "done",
              detail: `${sec}s · 中线 ${Math.round(split.splitXNorm * 100)}% · ${alignSummary}`,
            },
          ],
        }));
      }
      if (standalone) {
        showNotice(`成对提取并切分完成：${leftCharLayer.name} & ${rightCharLayer.name}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      handleUpdateLayer(leftCharLayer.id, { status: "error", errorMessage: msg });
      handleUpdateLayer(rightCharLayer.id, { status: "error", errorMessage: msg });
      if (cardId) {
        updateWorkflowCard(cardId, (m) => ({
          ...m,
          status: "error",
          text: `成对提取失败：${msg}`,
          steps: [{ id: "pair", label: "成对提取失败", status: "error", detail: msg }],
        }));
      }
      if (standalone) {
        showNotice(`成对提取失败：${msg}`);
      }
      throw err;
    }
  };

  const runBatchLayers = async (rawTargetLayers: SplitLayer[]) => {
    if (!sourceImageUrl || rawTargetLayers.length === 0) return;

    // Two-stage parent checkpoint gate:
    // If any pending Stage 1 coarse parent layers are checked alongside Stage 2 fine layers,
    // extract ONLY the Stage 1 parents first and pause so the user can inspect them before burning Stage 2 calls.
    const pendingParents = rawTargetLayers.filter((l) => l.isCoarseParent && !l.imageUrl);
    const hasFineTargets = rawTargetLayers.some((l) => !l.isCoarseParent);
    const isStage1Gate = pendingParents.length > 0 && hasFineTargets;
    const baseTargets = isStage1Gate ? pendingParents : rawTargetLayers;

    // Collapse checked symmetric eye-variant pairs (left + right sharing variantSlot) into single paired jobs
    type BatchJob = { id: string; label: string; kind: "single" | "paired"; primaryLayerId: string };
    const jobs: BatchJob[] = [];
    const consumedIds = new Set<string>();
    for (const l of baseTargets) {
      if (consumedIds.has(l.id)) continue;
      if (l.variantKind === "eye" && l.variantSlot && (l.side === "left" || l.side === "right")) {
        const oppSide = l.side === "left" ? "right" : "left";
        const mate = baseTargets.find(
          (o) =>
            !consumedIds.has(o.id) &&
            o.id !== l.id &&
            o.variantKind === "eye" &&
            o.variantSlot === l.variantSlot &&
            o.side === oppSide,
        );
        if (mate) {
          consumedIds.add(l.id);
          consumedIds.add(mate.id);
          jobs.push({
            id: `pair_${l.variantSlot}`,
            label: `${l.name} + ${mate.name}（成对）`,
            kind: "paired",
            primaryLayerId: l.id,
          });
          continue;
        }
      }
      consumedIds.add(l.id);
      jobs.push({ id: l.id, label: l.name, kind: "single", primaryLayerId: l.id });
    }

    cancelRef.current = false;
    setBatchRunning(true);
    setCopilotOpen(true);
    const started = Date.now();
    const workersCount = Math.max(1, Math.min(batchConcurrency, jobs.length));
    const poolSize = resolveSplitProvidersPool(settings).length;
    const cardId = startWorkflowCard(
      isStage1Gate
        ? `阶段一 · 粗父层拆解（${jobs.length} 层 · 断点验收）`
        : `批量拆层 · 共 ${jobs.length} 项任务（${workersCount} 路并发${poolSize > 1 ? ` · ${poolSize} 账号轮询` : ""}）`,
      `模型：${settings.splitRoute.model}${settings.useFiducialMarkers ? " · 角标锁位" : " · 边缘纯平移对齐"}`,
      [],
    );

    let nextIndex = 0;
    let finished = 0;
    let succeeded = 0;
    const stepById = new Map<string, CopilotStep>();
    const activeNames = new Set<string>();

    const syncCard = () => {
      const steps = jobs
        .map((j) => stepById.get(j.id))
        .filter((s): s is CopilotStep => Boolean(s));
      const runningPreview = Array.from(activeNames).slice(0, 2).join("、");
      setBatchProgress(`${finished}/${jobs.length} (${workersCount}路)`);
      updateWorkflowCard(cardId, (m) => ({
        ...m,
        text:
          activeNames.size > 0
            ? `已完成 ${finished}/${jobs.length} · 并行拆分中（${activeNames.size} 路）：${runningPreview}${activeNames.size > 2 ? " 等" : ""}`
            : `已完成 ${finished}/${jobs.length}`,
        steps,
      }));
    };

    const worker = async () => {
      while (!cancelRef.current) {
        const idx = nextIndex++;
        if (idx >= jobs.length) break;
        const job = jobs[idx];
        const jobStart = Date.now();
        activeNames.add(job.label);
        stepById.set(job.id, {
          id: job.id,
          label: `(${idx + 1}/${jobs.length}) ${job.label}`,
          status: "running",
        });
        syncCard();

        try {
          if (job.kind === "paired") {
            await extractPairedLayersById(job.primaryLayerId, false, idx);
          } else {
            await extractLayerById(job.primaryLayerId, false, idx);
          }
          succeeded += 1;
          stepById.set(job.id, {
            id: job.id,
            label: `(${idx + 1}/${jobs.length}) ${job.label}`,
            status: "done",
            detail: `${((Date.now() - jobStart) / 1000).toFixed(1)}s`,
          });
        } catch (err) {
          stepById.set(job.id, {
            id: job.id,
            label: `(${idx + 1}/${jobs.length}) ${job.label}`,
            status: "error",
            detail: err instanceof Error ? err.message.slice(0, 60) : "失败",
          });
        } finally {
          activeNames.delete(job.label);
          finished += 1;
          syncCard();
        }
      }
    };

    await Promise.all(Array.from({ length: workersCount }, () => worker()));

    setBatchRunning(false);
    setBatchProgress("");
    const totalSec = Number(((Date.now() - started) / 1000).toFixed(1));
    const finalSteps = jobs
      .map((j) => stepById.get(j.id))
      .filter((s): s is CopilotStep => Boolean(s));
    const summary = cancelRef.current
      ? `已手动停止（成功 ${succeeded}/${jobs.length} 项，${totalSec}s）`
      : isStage1Gate
        ? `阶段一粗父层已完成（${succeeded}/${jobs.length} 层，${totalSec}s）。请在左侧「00_Parents」单层 Alpha 检视无遮挡父层确认干净后，再次点击「批量拆层」放行阶段二细层！`
        : `批量拆层结束（成功 ${succeeded}/${jobs.length} 项，${workersCount} 路并发共 ${totalSec}s）`;
    updateWorkflowCard(cardId, (m) => ({
      ...m,
      status: succeeded > 0 ? "done" : "error",
      durationSec: totalSec,
      text: summary,
      steps: finalSteps,
    }));
    showNotice(summary);
  };

  const selectedLayer = layers.find((l) => l.id === selectedLayerId) ?? null;
  const selectedCandidate =
    candidates.find((c) => c.id === selectedCandidateId) || candidates[0] || null;
  const checkedPendingCount = layers.filter((l) => l.checkedForSplit && !l.imageUrl).length;
  const hasRunningWorkflow =
    planning || batchRunning || copilotMessages.some((m) => m.status === "running");

  const copilotTarget =
    activeTab === "generate"
      ? {
          label: selectedCandidate ? `候选立绘 (${selectedCandidate.aspectRatio})` : "当前候选立绘",
          imageUrl: selectedCandidate?.imageDataUrl || null,
          scope: "illustration" as const,
          useSplitRoute: false,
        }
      : {
          label: selectedLayer?.imageUrl ? `图层 · ${selectedLayer.name}` : "当前立绘原图",
          imageUrl: selectedLayer?.imageUrl || sourceImageUrl,
          scope: selectedLayer?.imageUrl ? ("layer" as const) : ("illustration" as const),
          useSplitRoute: Boolean(selectedLayer?.imageUrl),
        };

  const identityFaceRefs = generateForm.kit
    ? generateForm.kit.references
        .filter((r) => r.role === "identity_face")
        .map((r) => ({
          dataUrl: r.dataUrl,
          label: r.label,
          role: r.role,
          instruction: r.instruction,
        }))
    : [];

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[#EFE7D8] text-[#2A2233]">
      {/* Grimoire Atelier Header */}
      <header className="h-13 shrink-0 px-4 flex items-center justify-between gap-3 border-b border-[#C4A265]/55 parchment-surface shadow-[0_1px_0_rgba(255,253,246,0.75)]">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-xl bg-[#2A2233] border border-[#C4A265]/65 flex items-center justify-center shadow-sm">
            <Sparkles className="w-4 h-4 text-[#C4A265]" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-bold font-grimoire tracking-wide">魔导工坊</h1>
              <span className="text-[10px] tracking-[0.2em] uppercase text-[#9C7A3F] font-semibold">
                GRIMOIRE ATELIER
              </span>
            </div>
            <div className="text-[10px] text-[#6C5F58]">
              独立跨平台立绘创作、Live2D 拆层与伊蕾娜装扮包工坊（已开启本地持久化）
            </div>
          </div>
        </div>

        {/* Center: Clean 3-Stage Switcher */}
        <div className="flex items-center gap-1 rounded-xl border border-[#C4A265]/45 bg-[#EFE7D8]/80 p-1">
          <button
            type="button"
            onClick={() => setActiveTab("generate")}
            className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1 text-xs font-semibold transition-all ${
              activeTab === "generate"
                ? "bg-[#2A2233] text-[#F5F0E8] shadow-sm"
                : "text-[#5C4E46] hover:text-[#2A2233]"
            }`}
          >
            <Wand2 className="w-3.5 h-3.5 text-[#C4A265]" />
            1 · 立绘生图
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("split")}
            className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1 text-xs font-semibold transition-all ${
              activeTab === "split"
                ? "bg-[#2A2233] text-[#F5F0E8] shadow-sm"
                : "text-[#5C4E46] hover:text-[#2A2233]"
            }`}
          >
            <Layers className="w-3.5 h-3.5 text-[#C4A265]" />
            2 · 拆层与绑定
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("library")}
            className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1 text-xs font-semibold transition-all ${
              activeTab === "library"
                ? "bg-[#2A2233] text-[#F5F0E8] shadow-sm"
                : "text-[#5C4E46] hover:text-[#2A2233]"
            }`}
          >
            <FolderHeart className="w-3.5 h-3.5 text-[#C4A265]" />
            3 · 创意素材库
            {libraryAssets.length > 0 && (
              <span className="ml-0.5 text-[10px] opacity-80">({libraryAssets.length})</span>
            )}
          </button>
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-1.5">
          {activeTab === "split" &&
            (batchRunning ? (
              <div className="flex items-center gap-2 rounded-xl border border-[#C4A265]/55 bg-[#FBF8F2] px-2.5 py-1.5 text-xs">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#9C7A3F]" />
                <span className="text-[#4B3F46] max-w-[130px] truncate">{batchProgress}</span>
                <button
                  type="button"
                  onClick={() => {
                    cancelRef.current = true;
                  }}
                  className="flex items-center gap-1 rounded-lg bg-[#9A3342]/12 text-[#9A3342] px-2 py-0.5 text-[11px] font-semibold hover:bg-[#9A3342]/20"
                >
                  <Square className="w-3 h-3" />
                  停止
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-1">
                <select
                  value={batchConcurrency}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    setBatchConcurrency(n);
                    localStorage.setItem("atelier-batch-concurrency", String(n));
                  }}
                  title="批量拆层并发数"
                  className="rounded-xl border border-[#C4A265]/45 bg-[#FBF8F2] px-1.5 py-1.5 text-[11px] font-semibold text-[#5C4E46]"
                >
                  <option value={1}>1路</option>
                  <option value={2}>2路</option>
                  <option value={4}>4路</option>
                  <option value={6}>6路</option>
                  <option value={8}>8路</option>
                </select>
                <button
                  type="button"
                  disabled={!sourceImageUrl || checkedPendingCount === 0}
                  onClick={() =>
                    void runBatchLayers(layers.filter((l) => l.checkedForSplit && !l.imageUrl))
                  }
                  className="flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#C4A265]/55 bg-[#FBF8F2] px-2.5 py-1.5 text-xs font-semibold hover:bg-[#EFE7D8] disabled:opacity-40"
                >
                  <Play className="w-3.5 h-3.5 text-[#9C7A3F]" />
                  批量拆层 ({checkedPendingCount})
                </button>
              </div>
            ))}

          {/* Unified Gemini-style Copilot & Workflow Toggle */}
          <button
            type="button"
            onClick={() => setCopilotOpen((v) => !v)}
            className={`flex items-center gap-1.5 whitespace-nowrap rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition-all ${
              copilotOpen
                ? "border-[#9C7A3F] bg-[#2A2233] text-[#F5E6C8]"
                : hasRunningWorkflow
                  ? "border-[#C4A265] bg-[#C4A265]/22 text-[#4B3512]"
                  : "border-[#C4A265]/55 bg-[#FBF8F2] text-[#2A2233] hover:bg-[#EFE7D8]"
            }`}
            title="展开/收起 Gemini 风格流程进展与对话微调助手"
          >
            {hasRunningWorkflow ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C4A265]" />
            ) : (
              <MessageSquareText className="w-3.5 h-3.5 text-[#C4A265]" />
            )}
            魔导助手
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="flex items-center gap-1 whitespace-nowrap rounded-xl border border-[#C4A265]/50 bg-[#FBF8F2] px-2.5 py-1.5 text-xs font-semibold hover:bg-[#EFE7D8]"
          >
            <Settings className="w-3.5 h-3.5 text-[#9C7A3F]" />
            回路
          </button>

          <button
            type="button"
            onClick={() => void handleResetProject()}
            title="新建空白项目（清空当前画布与候选图，不影响密钥与素材库）"
            className="p-1.5 rounded-xl border border-[#C4A265]/45 bg-[#FBF8F2] text-[#6C5F58] hover:text-[#9A3342] hover:bg-[#EFE7D8]"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setExportOpen(true)}
            disabled={layers.every((l) => !l.imageUrl)}
            className="flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#2A2233] text-[#F5F0E8] px-3 py-1.5 text-xs font-semibold hover:bg-[#3B3048] disabled:opacity-45 shadow-sm"
          >
            <Download className="w-3.5 h-3.5 text-[#C4A265]" />
            导出
          </button>
        </div>
      </header>

      {/* Main Content Row: Active Stage + Docked Gemini-style Copilot Drawer */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {activeTab === "generate" ? (
          <GenerateWorkspace
            settings={settings}
            formState={generateForm}
            onFormChange={setGenerateForm}
            candidates={candidates}
            selectedCandidateId={selectedCandidateId}
            onSelectCandidate={setSelectedCandidateId}
            libraryAssets={libraryAssets}
            attachedAssetIds={attachedAssetIds}
            onAddCandidate={(c) => {
              setCandidates((prev) => [c, ...prev]);
              setSelectedCandidateId(c.id);
            }}
            onDeleteCandidate={(id) =>
              setCandidates((prev) => prev.filter((item) => item.id !== id))
            }
            onUseAsSource={(dataUrl, autoPlan) => void applySourceDataUrl(dataUrl, autoPlan)}
            onToggleAttachAsset={(id) =>
              setAttachedAssetIds((prev) =>
                prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
              )
            }
            onOpenLibrary={() => setActiveTab("library")}
            onOpenSettings={() => setSettingsOpen(true)}
            onOpenCopilot={() => setCopilotOpen(true)}
            onStartWorkflow={startWorkflowCard}
            onUpdateWorkflow={updateWorkflowCard}
          />
        ) : activeTab === "library" ? (
          <AssetLibraryWorkspace
            settings={settings}
            assets={libraryAssets}
            attachedAssetIds={attachedAssetIds}
            characterContextHint={
              generateForm.kit
                ? `${generateForm.kit.display_name}：${generateForm.kit.identity.prompt_zh.slice(0, 260)}`
                : undefined
            }
            onAssetCreated={(asset) => setLibraryAssets((prev) => [asset, ...prev])}
            onAssetDeleted={(id) => {
              setLibraryAssets((prev) => prev.filter((a) => a.id !== id));
              setAttachedAssetIds((prev) => prev.filter((x) => x !== id));
            }}
            onToggleAttachAsset={(id) =>
              setAttachedAssetIds((prev) =>
                prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
              )
            }
            onJumpToGenerate={() => setActiveTab("generate")}
            onNotify={showNotice}
          />
        ) : (
          <div className="flex-1 min-w-0 min-h-0 flex overflow-hidden">
            <LayerTreeSidebar
              width={leftPaneWidth}
              sourceImageUrl={sourceImageUrl}
              groups={groups}
              layers={layers}
              selectedLayerId={selectedLayerId}
              planning={planning}
              busy={batchRunning}
              onUploadSourceImage={(f) => void handleUploadSourceImage(f)}
              onBatchImportPngs={(files) => void handleBatchImportPngs(files)}
              onImportAvatarZip={(f) => void handleImportAvatarZip(f)}
              onAddExpressionVariants={handleAddExpressionVariants}
              onPlanLayers={() => void handlePlanLayers()}
              onLoadTemplate={handleLoadTemplate}
              onAddGroup={handleAddGroup}
              onDeleteGroup={handleDeleteGroup}
              onMoveGroup={handleMoveGroup}
              onToggleGroupExpand={(gid) =>
                setGroups((prev) =>
                  prev.map((g) => (g.id === gid ? { ...g, expanded: !g.expanded } : g)),
                )
              }
              onExpandAllGroups={(expanded) =>
                setGroups((prev) => prev.map((g) => ({ ...g, expanded })))
              }
              onToggleGroupVisible={(gid) =>
                setGroups((prev) =>
                  prev.map((g) => (g.id === gid ? { ...g, visible: !g.visible } : g)),
                )
              }
              onAddLayer={handleAddLayer}
              onSelectLayer={setSelectedLayerId}
              onToggleLayerVisible={(lid) =>
                setLayers((prev) =>
                  prev.map((l) => (l.id === lid ? { ...l, visible: !l.visible } : l)),
                )
              }
              onToggleLayerChecked={(lid) =>
                setLayers((prev) =>
                  prev.map((l) =>
                    l.id === lid ? { ...l, checkedForSplit: !l.checkedForSplit } : l,
                  ),
                )
              }
              onDeleteLayer={handleDeleteLayer}
              onMoveLayer={handleMoveLayer}
              onUploadLayerImage={(lid, f) => void handleUploadLayerImage(lid, f)}
              onSplitGroup={(gid) =>
                void runBatchLayers(
                  layers.filter((l) => l.groupId === gid && l.checkedForSplit),
                )
              }
            />

            <div
              role="separator"
              aria-orientation="vertical"
              title="左右拖动调整图层栏宽度（双击复位）"
              onMouseDown={(e) => startPaneResize("left", e)}
              onDoubleClick={() => {
                setLeftPaneWidth(290);
                localStorage.setItem("atelier-split-left-width", "290");
              }}
              className="w-1.5 shrink-0 cursor-col-resize bg-[#241E2B]/15 hover:bg-[#C4A265]/65 active:bg-[#C4A265] transition-colors"
            />

            <CanvasStage
              sourceImageUrl={sourceImageUrl}
              canvasWidth={canvasSize.width}
              canvasHeight={canvasSize.height}
              groups={groups}
              layers={layers}
              selectedLayerId={selectedLayerId}
              busy={batchRunning}
              onSelectLayer={setSelectedLayerId}
              onExtractLayer={(lid) => {
                void extractLayerById(lid, true)
                  .then(() => showNotice("已按质检定位完成定向重拆"))
                  .catch((err) =>
                    showNotice(`定向重拆失败：${err instanceof Error ? err.message : String(err)}`),
                  );
              }}
              onUploadSourceImage={(f) => void handleUploadSourceImage(f)}
              onOpenGenerator={() => setActiveTab("generate")}
            />

            <div
              role="separator"
              aria-orientation="vertical"
              title="左右拖动调整属性栏宽度（双击复位）"
              onMouseDown={(e) => startPaneResize("right", e)}
              onDoubleClick={() => {
                setRightPaneWidth(310);
                localStorage.setItem("atelier-split-right-width", "310");
              }}
              className="w-1.5 shrink-0 cursor-col-resize bg-[#241E2B]/15 hover:bg-[#C4A265]/65 active:bg-[#C4A265] transition-colors"
            />

            <InspectorPanel
              width={rightPaneWidth}
              layer={selectedLayer}
              allLayers={layers}
              hasSourceImage={Boolean(sourceImageUrl)}
              busy={batchRunning}
              onUpdateLayer={handleUpdateLayer}
              onExtractSingle={(lid) => {
                void extractLayerById(lid, true)
                  .then(() => showNotice("图层提取完成"))
                  .catch((err) =>
                    showNotice(`提取失败：${err instanceof Error ? err.message : String(err)}`),
                  );
              }}
              onExtractPaired={(lid) => void extractPairedLayersById(lid)}
              onAutoCalibrateOpacity={async (lid) => {
                const target = layers.find((l) => l.id === lid);
                if (!target?.imageUrl || !sourceImageUrl) return;
                try {
                  const res = await calibrateOverlayOpacity({
                    layerImageUrl: target.imageUrl,
                    sourceImageUrl,
                    cropRegion: target.useLocalCrop ? target.cropRegion : undefined,
                    currentOpacity: target.opacity,
                  });
                  if (res.changed) {
                    handleUpdateLayer(lid, { opacity: res.recommendedOpacity });
                  }
                  showNotice(res.summary);
                } catch (err) {
                  showNotice(`校准失败：${err instanceof Error ? err.message : String(err)}`);
                }
              }}
              onCleanLayerArtifacts={async (lid) => {
                const target = layers.find((l) => l.id === lid);
                if (!target?.imageUrl) return;
                try {
                  const res = await cleanIsolatedLayerArtifacts(target.imageUrl);
                  if (res.removedComponents > 0) {
                    handleUpdateLayer(lid, { imageUrl: res.cleanedDataUrl });
                    showNotice(
                      `已清理 ${res.removedComponents} 处孤立噪点/浮线（共 ${res.removedPixels} px）`,
                    );
                  } else {
                    showNotice("当前图层非常干净，未发现孤立噪点或悬浮细线");
                  }
                } catch (err) {
                  showNotice(`清理失败：${err instanceof Error ? err.message : String(err)}`);
                }
              }}
              onUploadLayerImage={(lid, f) => void handleUploadLayerImage(lid, f)}
              onClearLayerImage={(lid) =>
                handleUpdateLayer(lid, { imageUrl: null, status: "pending", errorMessage: undefined })
              }
            />
          </div>
        )}

        {/* Unified Docked Gemini-Style Copilot & Workflow Drawer */}
        <AtelierCopilotDrawer
          open={copilotOpen}
          messages={copilotMessages}
          targetLabel={copilotTarget.label}
          targetImageUrl={copilotTarget.imageUrl}
          targetScope={copilotTarget.scope}
          useSplitRoute={copilotTarget.useSplitRoute}
          identityReferences={identityFaceRefs}
          settings={settings}
          onAppendMessage={(m) => setCopilotMessages((prev) => [...prev, m])}
          onClearMessages={() => setCopilotMessages([])}
          onApplyRefinedImage={(imgUrl, autoMatte) => {
            if (activeTab === "generate") {
              const refined: GeneratedCandidate = {
                id: `ref_${Date.now().toString(36)}`,
                imageDataUrl: imgUrl,
                prompt: selectedCandidate?.prompt || "",
                aspectRatio: selectedCandidate?.aspectRatio || generateForm.aspectRatio,
                createdAt: Date.now(),
              };
              setCandidates((prev) => [refined, ...prev]);
              setSelectedCandidateId(refined.id);
              showNotice("已将微调版本设为当前预览立绘");
            } else if (selectedLayer?.imageUrl) {
              handleUpdateLayer(selectedLayer.id, {
                imageUrl: imgUrl,
                status: "done",
                removeWhiteBg: autoMatte,
              });
              showNotice(`已将微调结果应用到图层「${selectedLayer.name}」`);
            } else {
              void applySourceDataUrl(imgUrl, false);
              showNotice("已将微调结果更新为当前立绘原图");
            }
          }}
          onClose={() => setCopilotOpen(false)}
        />
      </div>

      {/* Floating Toast */}
      {notice && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 rounded-xl border border-[#C4A265]/65 bg-[#2A2233]/95 text-[#F5F0E8] px-4 py-2 text-xs shadow-xl">
          {notice}
        </div>
      )}

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        health={health}
        onClose={() => {
          saveWorkshopSettings(settings, true);
          setSettingsOpen(false);
        }}
        onChange={handleSettingsChange}
      />

      <ExportModal
        open={exportOpen}
        groups={groups}
        layers={layers}
        sourceImageUrl={sourceImageUrl || ""}
        canvasWidth={canvasSize.width}
        canvasHeight={canvasSize.height}
        onClose={() => setExportOpen(false)}
        onNotify={showNotice}
      />
    </div>
  );
}

export default App;
