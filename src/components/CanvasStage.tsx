import React, { useEffect, useRef, useState } from "react";
import {
  Grid2X2,
  Layers,
  SplitSquareHorizontal,
  ScanEye,
  ZoomIn,
  ZoomOut,
  Maximize2,
  ImagePlus,
  Bone,
  Contrast,
} from "lucide-react";
import type {
  CanvasBackground,
  CanvasViewMode,
  LayerGroup,
  SplitLayer,
} from "../types";
import { DEFAULT_FACE_CROP } from "../data/presets";
import { getProcessedDisplayUrl } from "../utils/imageProcessing";

interface CanvasStageProps {
  sourceImageUrl: string | null;
  canvasWidth: number;
  canvasHeight: number;
  groups: LayerGroup[];
  layers: SplitLayer[];
  selectedLayerId: string | null;
  onSelectLayer: (layerId: string) => void;
  onUploadSourceImage: (file: File) => void;
  onOpenGenerator: () => void;
}

export const CanvasStage: React.FC<CanvasStageProps> = ({
  sourceImageUrl,
  canvasWidth,
  canvasHeight,
  groups,
  layers,
  selectedLayerId,
  onSelectLayer,
  onUploadSourceImage,
  onOpenGenerator,
}) => {
  const [viewMode, setViewMode] = useState<CanvasViewMode>("composite");
  const [background, setBackground] = useState<CanvasBackground>("checker-dark");
  const [zoom, setZoom] = useState(1);
  const [compareSplit, setCompareSplit] = useState(50);
  const [showOverlayGuides, setShowOverlayGuides] = useState(false);
  const [displayUrls, setDisplayUrls] = useState<Record<string, string>>({});
  const dropInputRef = useRef<HTMLInputElement | null>(null);

  // Process white-bg matting asynchronously for visible ready layers
  useEffect(() => {
    let cancelled = false;
    const ready = layers.filter((l) => Boolean(l.imageUrl));
    Promise.all(
      ready.map(async (layer) => {
        const processed = await getProcessedDisplayUrl(
          layer.imageUrl!,
          layer.removeWhiteBg,
          layer.matteThreshold,
          layer.matteMode || "white",
        );
        return [layer.id, processed] as const;
      }),
    ).then((pairs) => {
      if (cancelled) return;
      const next: Record<string, string> = {};
      for (const [id, url] of pairs) next[id] = url;
      setDisplayUrls(next);
    });
    return () => {
      cancelled = true;
    };
  }, [layers]);

  const groupMap = new Map(groups.map((g, idx) => [g.id, { group: g, idx }]));
  const visibleReadyBottomToTop = [...layers]
    .filter((l) => {
      if (!l.imageUrl || !l.visible || l.isCoarseParent) return false;
      const g = groupMap.get(l.groupId)?.group;
      if (g && (!g.visible || g.isParentGroup)) return false;
      return l.variantKind === "none" || l.variantKind === "blush";
    })
    .sort((a, b) => {
      const ga = groupMap.get(a.groupId)?.idx ?? 999;
      const gb = groupMap.get(b.groupId)?.idx ?? 999;
      if (ga !== gb) return gb - ga;
      return layers.indexOf(b) - layers.indexOf(a);
    });

  const selectedLayer = layers.find((l) => l.id === selectedLayerId) ?? null;

  const bgClass =
    background === "checker-dark"
      ? "checker-dark"
      : background === "checker-light"
        ? "checker-light"
        : background === "parchment"
          ? "bg-[#EFE7D8]"
          : "bg-[#15121A]";

  const isLightBg = background === "checker-light" || background === "parchment";

  const renderCompositeLayers = () => {
    if (visibleReadyBottomToTop.length === 0 && sourceImageUrl) {
      return (
        <img
          src={sourceImageUrl}
          alt="Original Character"
          className="w-full h-full object-contain select-none pointer-events-none opacity-85"
        />
      );
    }
    return visibleReadyBottomToTop.map((layer) => {
      const src = displayUrls[layer.id] || layer.imageUrl!;
      const crop = layer.useLocalCrop ? layer.cropRegion : undefined;
      const style: React.CSSProperties = crop
        ? {
            left: `${crop.x * 100}%`,
            top: `${crop.y * 100}%`,
            width: `${crop.w * 100}%`,
            height: `${crop.h * 100}%`,
            opacity: layer.opacity / 100,
          }
        : {
            inset: 0,
            width: "100%",
            height: "100%",
            opacity: layer.opacity / 100,
          };

      return (
        <img
          key={layer.id}
          src={src}
          alt={layer.name}
          style={style}
          className="absolute object-fill select-none pointer-events-none"
        />
      );
    });
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file && file.type.startsWith("image/")) {
      onUploadSourceImage(file);
    }
  };

  return (
    <main
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
      className="flex-1 min-w-0 h-full flex flex-col bg-[#1D1922] text-[#F5F0E8] relative overflow-hidden"
    >
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[#C4A265]/25 bg-[#241E2B] text-xs">
        <div className="flex items-center gap-1 flex-wrap">
          {[
            { id: "composite", label: "合成预览", icon: Layers },
            { id: "compare", label: "原图对比", icon: SplitSquareHorizontal },
            { id: "diff", label: "差值质检", icon: Contrast },
            { id: "grid", label: "切片网格", icon: Grid2X2 },
            { id: "alpha", label: "单层 Alpha", icon: ScanEye },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setViewMode(id as CanvasViewMode)}
              className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 transition-colors ${
                viewMode === id
                  ? "bg-[#C4A265]/22 text-[#F5E6C8] border border-[#C4A265]/50 font-semibold"
                  : "text-[#B6ACBC] hover:bg-white/5 border border-transparent"
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setShowOverlayGuides((v) => !v)}
            className={`flex items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-[11px] border transition-colors ${
              showOverlayGuides
                ? "border-[#C4A265]/60 bg-[#C4A265]/20 text-[#F5E6C8]"
                : "border-white/10 text-[#B6ACBC] hover:bg-white/5"
            }`}
            title="显示面部 1:1 裁切框与默认骨架枢轴参考"
          >
            <Bone className="w-3 h-3 shrink-0" />
            参考框
          </button>

          <select
            value={background}
            onChange={(e) => setBackground(e.target.value as CanvasBackground)}
            className="rounded-lg border border-white/15 bg-[#1D1922] px-2 py-1 text-[11px] text-[#E6DFEA]"
          >
            <option value="checker-dark">深灰棋盘格</option>
            <option value="checker-light">浅灰棋盘格</option>
            <option value="obsidian">纯深色</option>
            <option value="parchment">羊皮纸底</option>
          </select>

          <div className="flex items-center gap-1 border-l border-white/10 pl-2 whitespace-nowrap">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.3, Number((z - 0.15).toFixed(2))))}
              className="p-1 rounded hover:bg-white/10"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="w-10 text-center text-[11px] tabular-nums">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.15).toFixed(2))))}
              className="p-1 rounded hover:bg-white/10"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              className="p-1 rounded hover:bg-white/10"
              title="复位缩放"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Viewport — reflects selected background color/checkerboard immediately */}
      <div className={`flex-1 overflow-auto atelier-scroll flex items-center justify-center p-6 transition-colors ${bgClass}`}>
        <input
          ref={dropInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) onUploadSourceImage(f);
          }}
          className="hidden"
        />

        {!sourceImageUrl && visibleReadyBottomToTop.length === 0 ? (
          <div
            onClick={() => dropInputRef.current?.click()}
            className={`max-w-md w-full rounded-2xl border-2 border-dashed p-10 text-center cursor-pointer transition-all ${
              isLightBg
                ? "border-[#9C7A3F]/55 bg-[#FBF8F2]/88 text-[#2A2233] hover:border-[#9C7A3F] hover:bg-[#FBF8F2]"
                : "border-[#C4A265]/45 bg-[#241E2B]/80 text-[#F5F0E8] hover:border-[#C4A265]/80 hover:bg-[#2A2233]/90"
            }`}
          >
            <div className="w-12 h-12 mx-auto rounded-full bg-[#C4A265]/18 border border-[#C4A265]/45 flex items-center justify-center mb-4">
              <ImagePlus className="w-6 h-6 text-[#9C7A3F]" />
            </div>
            <div
              className={`font-grimoire text-xl font-bold ${
                isLightBg ? "text-[#2A2233]" : "text-[#F5E6C8]"
              }`}
            >
              拖入或点击上传角色立绘
            </div>
            <p className={`text-xs mt-2 leading-relaxed ${isLightBg ? "text-[#5C4E46]" : "text-[#B6ACBC]"}`}>
              支持任意分辨率与服装风格（PNG / JPG / WebP）。也可以直接用 AI 多参考图生成新装扮立绘，或批量拖入手绘分层 PNG 打包。
            </p>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenGenerator();
              }}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#C4A265] text-[#1D1922] px-4 py-2 text-xs font-bold hover:bg-[#D4B476] transition-colors"
            >
              直接 AI 生成角色立绘 →
            </button>
          </div>
        ) : viewMode === "grid" ? (
          <div className="w-full h-full grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 content-start">
            {layers.map((layer) => (
              <div
                key={layer.id}
                onClick={() => onSelectLayer(layer.id)}
                className={`rounded-xl border overflow-hidden cursor-pointer transition-all ${
                  layer.id === selectedLayerId
                    ? "border-[#C4A265] ring-1 ring-[#C4A265]"
                    : "border-white/10 hover:border-[#C4A265]/50"
                }`}
              >
                <div className={`aspect-[2/3] relative ${bgClass} flex items-center justify-center`}>
                  {layer.imageUrl ? (
                    <img
                      src={displayUrls[layer.id] || layer.imageUrl}
                      alt={layer.name}
                      className="max-w-full max-h-full object-contain"
                    />
                  ) : (
                    <span className="text-[11px] text-[#8E8496]">待拆层</span>
                  )}
                </div>
                <div className="px-2.5 py-1.5 bg-[#241E2B] flex items-center justify-between text-[11px]">
                  <span className="truncate font-medium">{layer.name}</span>
                  <span className="text-[10px] text-[#C4A265] shrink-0">{layer.role}</span>
                </div>
              </div>
            ))}
          </div>
        ) : viewMode === "alpha" ? (
          <div className="flex flex-col items-center gap-3">
            {selectedLayer?.imageUrl ? (
              <>
                <div
                  style={{
                    aspectRatio: `${canvasWidth} / ${canvasHeight}`,
                    height: `${Math.round(620 * zoom)}px`,
                  }}
                  className={`relative rounded-xl border border-[#C4A265]/40 overflow-hidden shadow-2xl ${bgClass}`}
                >
                  <img
                    src={displayUrls[selectedLayer.id] || selectedLayer.imageUrl}
                    alt={selectedLayer.name}
                    className="w-full h-full object-contain"
                  />
                </div>
                <div className="text-xs text-[#C4A265]">
                  正在单独检视：{selectedLayer.name}（{selectedLayer.role} / {selectedLayer.bone}）
                </div>
              </>
            ) : (
              <div className="text-xs text-[#B6ACBC]">
                请在左侧选择一个已完成图像提取或上传的图层进行单层 Alpha 检视。
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3">
            <div
              style={{
                aspectRatio: `${canvasWidth} / ${canvasHeight}`,
                height: `${Math.round(640 * zoom)}px`,
              }}
              className={`relative rounded-xl border border-[#C4A265]/40 overflow-hidden shadow-2xl ${bgClass}`}
            >
              {viewMode === "compare" && sourceImageUrl ? (
                <>
                  {/* Base: composite */}
                  <div className="absolute inset-0">{renderCompositeLayers()}</div>
                  {/* Top clipped: original */}
                  <div
                    className="absolute inset-0 overflow-hidden border-r-2 border-[#C4A265]"
                    style={{ width: `${compareSplit}%` }}
                  >
                    <img
                      src={sourceImageUrl}
                      alt="Original"
                      style={{ width: `${(100 / Math.max(1, compareSplit)) * 100}%` }}
                      className="h-full max-w-none object-contain select-none pointer-events-none"
                    />
                  </div>
                </>
              ) : viewMode === "diff" && sourceImageUrl ? (
                <div className="absolute inset-0 bg-black">
                  <img
                    src={sourceImageUrl}
                    alt="Original Reference"
                    className="w-full h-full object-contain select-none pointer-events-none"
                  />
                  <div
                    className="absolute inset-0"
                    style={{ mixBlendMode: "difference" }}
                  >
                    {renderCompositeLayers()}
                  </div>
                </div>
              ) : (
                renderCompositeLayers()
              )}

              {/* Optional guides */}
              {showOverlayGuides && (
                <div className="absolute inset-0 pointer-events-none">
                  <div
                    style={{
                      left: `${DEFAULT_FACE_CROP.x * 100}%`,
                      top: `${DEFAULT_FACE_CROP.y * 100}%`,
                      width: `${DEFAULT_FACE_CROP.w * 100}%`,
                      height: `${DEFAULT_FACE_CROP.h * 100}%`,
                    }}
                    className="absolute border border-dashed border-[#C4A265] bg-[#C4A265]/8"
                  >
                    <span className="absolute -top-4 left-0 text-[10px] text-[#C4A265] bg-[#1D1922]/85 px-1 rounded">
                      1:1 面部局部裁切参考
                    </span>
                  </div>
                </div>
              )}
            </div>

            {viewMode === "compare" && (
              <div className="flex items-center gap-2 text-[11px] text-[#B6ACBC]">
                <span>原图</span>
                <input
                  type="range"
                  min={5}
                  max={95}
                  value={compareSplit}
                  onChange={(e) => setCompareSplit(Number(e.target.value))}
                  className="w-48 accent-[#C4A265]"
                />
                <span>合成 ({compareSplit}%)</span>
              </div>
            )}

            {viewMode === "diff" && (
              <div className="text-[11px] text-[#E8C984] bg-[#241E2B]/90 border border-[#C4A265]/40 px-3 py-1 rounded-full">
                差值热力图质检（mix-blend-mode: difference）：纯黑 = 与原图完全重合 · 发亮处 = 偏移、缺层、串色或多余噪点
              </div>
            )}

            <div className={`text-[11px] ${isLightBg ? "text-[#4B3F46] bg-[#FBF8F2]/80 px-2.5 py-0.5 rounded-full" : "text-[#9A8FA3]"}`}>
              画布尺寸：{canvasWidth} × {canvasHeight} px · 当前可见合成图层 {visibleReadyBottomToTop.length} 层
            </div>
          </div>
        )}
      </div>
    </main>
  );
};
