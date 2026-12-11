import React, { useMemo, useRef, useState } from "react";
import {
  Dices,
  Sparkles,
  Upload,
  Trash2,
  Loader2,
  Check,
  ArrowUpRight,
  Download,
  FolderHeart,
  ImagePlus,
} from "lucide-react";
import type {
  AssetCategory,
  ImageResolutionOption,
  LibraryAsset,
  WorkshopSettings,
} from "../types";
import { findProviderForRoute, workshopTransport } from "../services/transport";
import { readFileAsDataUrl } from "../utils/imageProcessing";
import { inferModelCapabilities } from "../utils/modelCapabilities";

export const ASSET_CATEGORY_META: Record<
  AssetCategory,
  { label: string; framingPrompt: string; roleForGen: "style" | "canon_detail" | "identity_hair" | "palette"; instructionForGen: string }
> = {
  outfit: {
    label: "独立服装设计",
    framingPrompt:
      "Standalone anime costume design sheet of ONLY the garment outfit (displayed neatly on an invisible mannequin / flat-lay front view, NO character face or head), clean anime cel-shading lineart, pure solid white (#FFFFFF) background, crisp fabric folds and accessories clearly visible.",
    roleForGen: "style",
    instructionForGen:
      "Standalone outfit design reference. Dress the character in this exact outfit (silhouette, colors, trims, footwear), while STRICTLY preserving the character's original facial identity and hair color.",
  },
  hairstyle: {
    label: "独立发型参考",
    framingPrompt:
      "Standalone anime hairstyle design reference sheet showing ONLY the hair silhouette (front and side detail on a blank faceless mannequin head silhouette, no facial features), clean cel-shading lineart, pure solid white (#FFFFFF) background.",
    roleForGen: "identity_hair",
    instructionForGen:
      "Hairstyle shape and styling reference ONLY. Apply this hairstyle structure while preserving the character's original hair color and facial identity.",
  },
  accessory: {
    label: "头饰与配饰",
    framingPrompt:
      "Isolated anime fashion accessory / hair ornament / brooch / hat design concept art, centered front view, crisp clean cel-shading lineart, intricate ornament detail, pure solid white (#FFFFFF) background, no person.",
    roleForGen: "canon_detail",
    instructionForGen:
      "Authoritative accessory / ornament geometry reference. Wear this exact accessory cleanly on the character without changing the face.",
  },
  prop: {
    label: "手持道具",
    framingPrompt:
      "Isolated anime fantasy/daily handheld prop concept art (e.g. wand, umbrella, handbag, book, lantern), centered clean orthographic view, anime cel-shading, pure solid white (#FFFFFF) background, no hands or character.",
    roleForGen: "canon_detail",
    instructionForGen: "Handheld prop geometry & color reference to pair with the character.",
  },
  style: {
    label: "风格与配色板",
    framingPrompt:
      "Clean anime costume aesthetic moodboard and color-palette swatch sheet with fabric texture motifs, harmonious muted tones, clean layout on light neutral background.",
    roleForGen: "palette",
    instructionForGen:
      "Color palette and fabric aesthetic moodboard ONLY. Never alter facial identity.",
  },
};

interface AssetLibraryWorkspaceProps {
  settings: WorkshopSettings;
  assets: LibraryAsset[];
  attachedAssetIds: string[];
  characterContextHint?: string;
  onAssetCreated: (asset: LibraryAsset) => void;
  onAssetDeleted: (id: string) => void;
  onToggleAttachAsset: (id: string) => void;
  onJumpToGenerate: () => void;
  onNotify: (msg: string) => void;
}

export const AssetLibraryWorkspace: React.FC<AssetLibraryWorkspaceProps> = ({
  settings,
  assets,
  attachedAssetIds,
  characterContextHint,
  onAssetCreated,
  onAssetDeleted,
  onToggleAttachAsset,
  onJumpToGenerate,
  onNotify,
}) => {
  const [filterCategory, setFilterCategory] = useState<AssetCategory | "all">("all");
  const [category, setCategory] = useState<AssetCategory>("outfit");
  const [assetName, setAssetName] = useState("");
  const [themeHint, setThemeHint] = useState("");
  const [prompt, setPrompt] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [aspectRatio, setAspectRatio] = useState("1:1");
  const [imageSize, setImageSize] = useState<ImageResolutionOption>("auto");
  const [refImage, setRefImage] = useState<string | null>(null);
  const [rolling, setRolling] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [errorText, setErrorText] = useState("");
  const [leftWidth, setLeftWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem("atelier-lib-left-width"));
    return Number.isFinite(saved) && saved >= 290 && saved <= 560 ? saved : 380;
  });

  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const refUploadRef = useRef<HTMLInputElement | null>(null);

  const activeProvider = findProviderForRoute(settings, settings.generateRoute);
  const modelCaps = useMemo(
    () => inferModelCapabilities(settings.generateRoute.model),
    [settings.generateRoute.model],
  );

  const filteredAssets = useMemo(
    () =>
      filterCategory === "all"
        ? assets
        : assets.filter((a) => a.category === filterCategory),
    [assets, filterCategory],
  );

  const startResizeLeft = (event: React.MouseEvent) => {
    event.preventDefault();
    const startX = event.clientX;
    const initial = leftWidth;
    const onMove = (e: MouseEvent) => {
      const next = Math.max(290, Math.min(560, initial + (e.clientX - startX)));
      setLeftWidth(next);
      localStorage.setItem("atelier-lib-left-width", String(next));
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

  const handleRollIdea = async () => {
    setRolling(true);
    setErrorText("");
    try {
      const idea = await workshopTransport.rollAssetPrompt(
        {
          assetCategory: category,
          theme: themeHint.trim() || undefined,
          characterContext: characterContextHint,
        },
        settings,
      );
      setAssetName(idea.title);
      setPrompt(idea.prompt);
      setTagsText(idea.tags.join(", "));
      onNotify(`AI 已 Roll 素材灵感：「${idea.title}」`);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setRolling(false);
    }
  };

  const handleGenerateAsset = async () => {
    if (!prompt.trim()) {
      setErrorText("请先输入素材描述，或点上方「AI Roll 素材灵感」。");
      return;
    }
    setGenerating(true);
    setErrorText("");
    try {
      const meta = ASSET_CATEGORY_META[category];
      const fullPrompt = `${prompt.trim()}\n\n${meta.framingPrompt}`;
      const res = await workshopTransport.generateImage(
        {
          prompt: fullPrompt,
          referenceImages: refImage ? [refImage] : [],
          aspectRatio,
          imageSize,
        },
        settings,
      );
      const saved = await workshopTransport.saveLibraryAsset({
        name: assetName.trim() || `${meta.label} ${new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}`,
        category,
        prompt: prompt.trim(),
        tags: tagsText
          .split(/[,，\s]+/)
          .map((t) => t.trim())
          .filter(Boolean),
        imageDataUrl: res.imageDataUrl,
      });
      onAssetCreated(saved);
      onNotify(`已生成并收藏至素材库：「${saved.name}」`);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  };

  const handleUploadLocalAssets = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setErrorText("");
    try {
      let count = 0;
      for (const file of Array.from(files)) {
        const dataUrl = await readFileAsDataUrl(file);
        const saved = await workshopTransport.saveLibraryAsset({
          name: file.name.replace(/\.[^.]+$/, ""),
          category,
          prompt: "",
          tags: ["本地导入"],
          imageDataUrl: dataUrl,
        });
        onAssetCreated(saved);
        count += 1;
      }
      onNotify(`已导入 ${count} 件本地素材到「${ASSET_CATEGORY_META[category].label}」`);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await workshopTransport.deleteLibraryAsset(id);
      onAssetDeleted(id);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="flex-1 min-h-0 flex overflow-hidden">
      {/* Left: Standalone Asset Forge */}
      <aside
        style={{ width: leftWidth }}
        className="shrink-0 h-full border-r border-[#C4A265]/45 parchment-surface text-[#2A2233] flex flex-col overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-[#C4A265]/35 bg-[#FBF8F2]/80 flex items-center justify-between gap-2">
          <div>
            <div className="text-[10px] tracking-[0.2em] uppercase text-[#9C7A3F] font-semibold">
              STAGE 03 · ASSET ATELIER
            </div>
            <div className="text-sm font-bold font-grimoire">独立部件素材生成与收藏</div>
          </div>
          <span className="text-[10px] text-[#6C5F58] truncate max-w-[140px]">
            {activeProvider?.name || "未配置"}
          </span>
        </div>

        <div className="flex-1 overflow-y-auto atelier-scroll p-4 flex flex-col gap-3.5 text-xs">
          {/* Category selector */}
          <div className="flex flex-col gap-1.5">
            <label className="font-bold text-[#4B3F46]">素材品类</label>
            <div className="grid grid-cols-2 gap-1.5">
              {(Object.keys(ASSET_CATEGORY_META) as AssetCategory[]).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    setCategory(cat);
                    setAspectRatio(cat === "outfit" ? "2:3" : "1:1");
                  }}
                  className={`rounded-xl border px-2.5 py-2 text-left text-xs transition-all ${
                    category === cat
                      ? "border-[#9C7A3F] bg-[#2A2233] text-[#F5F0E8] font-semibold"
                      : "border-[#C4A265]/40 bg-[#FBF8F2]/80 text-[#4B3F46] hover:bg-[#EFE7D8]"
                  }`}
                >
                  {ASSET_CATEGORY_META[cat].label}
                </button>
              ))}
            </div>
          </div>

          {/* AI Prompt Roll for standalone asset */}
          <div className="rounded-xl border border-[#C4A265]/45 bg-[#FBF8F2]/90 p-3 flex flex-col gap-2">
            <div className="font-bold text-[#4B3F46] flex items-center gap-1.5">
              <Dices className="w-3.5 h-3.5 text-[#9C7A3F]" />
              AI Roll 素材灵感
            </div>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={themeHint}
                onChange={(e) => setThemeHint(e.target.value)}
                placeholder="可选主题词（如：星夜、哥特、冬日、和风，留空随机）"
                className="flex-1 rounded-lg border border-[#C4A265]/45 bg-white/85 px-2.5 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={() => void handleRollIdea()}
                disabled={rolling}
                className="shrink-0 flex items-center gap-1 rounded-lg bg-[#C4A265]/22 border border-[#C4A265]/65 px-3 py-1.5 text-xs font-bold text-[#4B3512] hover:bg-[#C4A265]/32 disabled:opacity-50"
              >
                {rolling ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Dices className="w-3.5 h-3.5" />
                )}
                Roll
              </button>
            </div>
          </div>

          {/* Asset Name & Prompt */}
          <div className="flex flex-col gap-1.5">
            <label className="font-semibold text-[#4B3F46]">素材名称</label>
            <input
              type="text"
              value={assetName}
              onChange={(e) => setAssetName(e.target.value)}
              placeholder={`例如：星夜学院灰紫斗篷装`}
              className="rounded-xl border border-[#C4A265]/45 bg-[#FBF8F2] px-3 py-2 text-xs"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="font-semibold text-[#4B3F46]">素材视觉描述（可自由修改）</label>
            <textarea
              rows={5}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="描述想单独生成的服装版型、配色、面料、饰品细节或发型轮廓..."
              className="rounded-xl border border-[#C4A265]/45 bg-[#FBF8F2] p-2.5 text-xs leading-relaxed"
            />
          </div>

          {/* Optional style/shape ref for asset generation */}
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[#C4A265]/30 bg-[#EFE7D8]/55 px-3 py-2">
            <input
              ref={refUploadRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) setRefImage(await readFileAsDataUrl(f));
              }}
            />
            <div className="flex items-center gap-2 min-w-0">
              {refImage ? (
                <img src={refImage} alt="" className="w-9 h-9 rounded-lg object-cover bg-[#1D1922]" />
              ) : (
                <ImagePlus className="w-4 h-4 text-[#9C7A3F] shrink-0" />
              )}
              <span className="text-[11px] text-[#5C4E46] truncate">
                {refImage ? "已附加草图/参考图" : "可选：附加草图或参考图"}
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => refUploadRef.current?.click()}
                className="rounded-lg border border-[#C4A265]/50 bg-[#FBF8F2] px-2 py-1 text-[11px] hover:bg-[#EFE7D8]"
              >
                {refImage ? "更换" : "选择"}
              </button>
              {refImage && (
                <button
                  type="button"
                  onClick={() => setRefImage(null)}
                  className="p-1 text-[#9A3342]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <select
              value={aspectRatio}
              onChange={(e) => setAspectRatio(e.target.value)}
              className="rounded-xl border border-[#C4A265]/45 bg-[#FBF8F2] px-2.5 py-2 text-xs"
            >
              <option value="1:1">1:1 方形单品</option>
              <option value="2:3">2:3 竖版整套服装</option>
              <option value="3:4">3:4 竖版设定</option>
              <option value="3:2">3:2 横版多视角</option>
            </select>
            <select
              value={imageSize}
              disabled={modelCaps.supportedSizes.length === 0}
              onChange={(e) => setImageSize(e.target.value as ImageResolutionOption)}
              className="rounded-xl border border-[#C4A265]/45 bg-[#FBF8F2] px-2.5 py-2 text-xs disabled:opacity-60"
            >
              <option value="auto">分辨率：随模型默认</option>
              {modelCaps.supportedSizes.map((sz) => (
                <option key={sz} value={sz}>
                  {sz}
                </option>
              ))}
            </select>
          </div>

          {errorText && (
            <div className="rounded-xl border border-[#9A3342]/45 bg-[#9A3342]/10 px-3 py-2 text-[11px] text-[#9A3342] break-all">
              {errorText}
            </div>
          )}

          <button
            type="button"
            onClick={() => void handleGenerateAsset()}
            disabled={generating || !prompt.trim()}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#2A2233] text-[#F5F0E8] px-4 py-3 text-xs font-bold hover:bg-[#3B3048] disabled:opacity-45"
          >
            {generating ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#C4A265]" />
            ) : (
              <Sparkles className="w-4 h-4 text-[#C4A265]" />
            )}
            {generating ? "正在生成独立素材..." : `生成并收藏「${ASSET_CATEGORY_META[category].label}」`}
          </button>

          <div className="pt-2 border-t border-[#C4A265]/30">
            <input
              ref={uploadInputRef}
              type="file"
              multiple
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                void handleUploadLocalAssets(e.target.files);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => uploadInputRef.current?.click()}
              className="w-full flex items-center justify-center gap-1.5 rounded-xl border border-[#C4A265]/55 bg-[#FBF8F2] px-3 py-2 text-xs font-semibold hover:bg-[#EFE7D8]"
            >
              <Upload className="w-3.5 h-3.5 text-[#9C7A3F]" />
              直接上传本地图片到「{ASSET_CATEGORY_META[category].label}」
            </button>
          </div>
        </div>
      </aside>

      {/* Splitter */}
      <div
        role="separator"
        aria-orientation="vertical"
        title="左右拖动调整宽度（双击复位）"
        onMouseDown={startResizeLeft}
        onDoubleClick={() => {
          setLeftWidth(380);
          localStorage.setItem("atelier-lib-left-width", "380");
        }}
        className="w-1.5 shrink-0 cursor-col-resize bg-[#241E2B]/15 hover:bg-[#C4A265]/65 active:bg-[#C4A265] transition-colors"
      />

      {/* Right: Persistent Asset Gallery */}
      <main className="flex-1 min-w-0 h-full bg-[#1D1922] text-[#F5F0E8] flex flex-col overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#C4A265]/25 bg-[#241E2B] flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1 flex-wrap">
            <button
              type="button"
              onClick={() => setFilterCategory("all")}
              className={`rounded-lg px-2.5 py-1 whitespace-nowrap transition-colors ${
                filterCategory === "all"
                  ? "bg-[#C4A265]/22 text-[#F5E6C8] border border-[#C4A265]/50 font-semibold"
                  : "text-[#B6ACBC] hover:bg-white/5 border border-transparent"
              }`}
            >
              全部 ({assets.length})
            </button>
            {(Object.keys(ASSET_CATEGORY_META) as AssetCategory[]).map((cat) => {
              const cnt = assets.filter((a) => a.category === cat).length;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setFilterCategory(cat)}
                  className={`rounded-lg px-2.5 py-1 whitespace-nowrap transition-colors ${
                    filterCategory === cat
                      ? "bg-[#C4A265]/22 text-[#F5E6C8] border border-[#C4A265]/50 font-semibold"
                      : "text-[#B6ACBC] hover:bg-white/5 border border-transparent"
                  }`}
                >
                  {ASSET_CATEGORY_META[cat].label} ({cnt})
                </button>
              );
            })}
          </div>

          {attachedAssetIds.length > 0 && (
            <button
              type="button"
              onClick={onJumpToGenerate}
              className="flex items-center gap-1.5 rounded-lg bg-[#C4A265] text-[#1D1922] px-3 py-1.5 text-xs font-bold hover:bg-[#D4B476] whitespace-nowrap"
            >
              已选中 {attachedAssetIds.length} 件素材 · 去立绘生图穿搭
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto atelier-scroll p-5">
          {filteredAssets.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center text-[#9A8FA3] gap-3 max-w-md mx-auto">
              <div className="w-14 h-14 rounded-full bg-[#C4A265]/12 border border-[#C4A265]/35 flex items-center justify-center">
                <FolderHeart className="w-7 h-7 text-[#C4A265]" />
              </div>
              <div className="font-grimoire text-xl font-bold text-[#F5E6C8]">
                你的本地服装与饰品素材库
              </div>
              <p className="text-xs leading-relaxed">
                在这里单独生成或上传衣服、发型、头饰、道具设计图（自动保存在本地磁盘）。挑中任意几件点「用作生图参考」，就能直接带到「1 · 立绘生图」里给角色试穿组合。
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
              {filteredAssets.map((asset) => {
                const attached = attachedAssetIds.includes(asset.id);
                const catMeta = ASSET_CATEGORY_META[asset.category];
                return (
                  <div
                    key={asset.id}
                    className={`rounded-2xl border overflow-hidden bg-[#241E2B] flex flex-col transition-all ${
                      attached
                        ? "border-[#C4A265] ring-1 ring-[#C4A265]"
                        : "border-white/10 hover:border-[#C4A265]/45"
                    }`}
                  >
                    <div className="aspect-[4/5] checker-dark relative flex items-center justify-center overflow-hidden">
                      <img
                        src={asset.imageUrl}
                        alt={asset.name}
                        className="max-w-full max-h-full object-contain"
                      />
                      <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-[#1D1922]/85 text-[#F5E6C8] border border-[#C4A265]/40">
                        {catMeta.label}
                      </span>
                      <div className="absolute top-2 right-2 flex gap-1">
                        <a
                          href={asset.imageUrl}
                          download={`${asset.name}.png`}
                          className="p-1.5 rounded-lg bg-black/65 text-white hover:bg-black/85"
                          title="下载原图"
                        >
                          <Download className="w-3 h-3" />
                        </a>
                        <button
                          type="button"
                          onClick={() => void handleDelete(asset.id)}
                          className="p-1.5 rounded-lg bg-black/65 text-[#F2A6B0] hover:bg-[#9A3342] hover:text-white"
                          title="删除素材"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    <div className="p-3 flex flex-col gap-2 flex-1">
                      <div className="text-xs font-bold truncate" title={asset.name}>
                        {asset.name}
                      </div>
                      {asset.prompt && (
                        <p className="text-[10px] text-[#B6ACBC] line-clamp-2 leading-relaxed">
                          {asset.prompt}
                        </p>
                      )}
                      <button
                        type="button"
                        onClick={() => onToggleAttachAsset(asset.id)}
                        className={`mt-auto w-full flex items-center justify-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                          attached
                            ? "bg-[#C4A265] text-[#1D1922]"
                            : "border border-[#C4A265]/45 bg-[#2A2233] text-[#F5E6C8] hover:bg-[#3A2F46]"
                        }`}
                      >
                        {attached ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            已加入生图参考
                          </>
                        ) : (
                          "用作生图参考"
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
