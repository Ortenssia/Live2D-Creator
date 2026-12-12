import React, { useCallback, useEffect, useRef, useState } from "react";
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
  AlertTriangle,
  CheckCircle2,
  Crosshair,
  RefreshCw,
  Wand2,
} from "lucide-react";
import type {
  CanvasBackground,
  CanvasViewMode,
  LayerGroup,
  SplitLayer,
} from "../types";
import { DEFAULT_FACE_CROP } from "../data/presets";
import { getProcessedDisplayUrl, sampleSourceBackdropColor } from "../utils/imageProcessing";
import { runCompositeQaScan, type CompositeQaReport } from "../utils/qaInspection";

interface CanvasStageProps {
  sourceImageUrl: string | null;
  canvasWidth: number;
  canvasHeight: number;
  groups: LayerGroup[];
  layers: SplitLayer[];
  selectedLayerId: string | null;
  busy?: boolean;
  onSelectLayer: (layerId: string) => void;
  onExtractLayer?: (layerId: string) => void;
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
  busy = false,
  onSelectLayer,
  onExtractLayer,
  onUploadSourceImage,
  onOpenGenerator,
}) => {
  const [viewMode, setViewMode] = useState<CanvasViewMode>("composite");
  const [background, setBackground] = useState<CanvasBackground>("checker-dark");
  const [zoom, setZoom] = useState(1);
  const [compareSplit, setCompareSplit] = useState(50);
  const [showOverlayGuides, setShowOverlayGuides] = useState(false);
  const [displayUrls, setDisplayUrls] = useState<Record<string, string>>({});
  const [diffBackdropColor, setDiffBackdropColor] = useState<string>("#000000");
  const [qaGain, setQaGain] = useState<1 | 3.5 | 6>(3.5);
  const [qaShowBoxes, setQaShowBoxes] = useState(true);
  const [qaUseThermal, setQaUseThermal] = useState(true);
  const [qaLoading, setQaLoading] = useState(false);
  const [qaReport, setQaReport] = useState<CompositeQaReport | null>(null);
  const [activeHotspotId, setActiveHotspotId] = useState<string | null>(null);
  const dropInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!sourceImageUrl) {
      setDiffBackdropColor("#000000");
      return;
    }
    sampleSourceBackdropColor(sourceImageUrl)
      .then((color) => {
        if (!cancelled) setDiffBackdropColor(color);
      })
      .catch(() => {
        if (!cancelled) setDiffBackdropColor("#000000");
      });
    return () => {
      cancelled = true;
    };
  }, [sourceImageUrl]);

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

  const executeQaScan = useCallback(async () => {
    if (!sourceImageUrl) {
      setQaReport(null);
      return;
    }
    setQaLoading(true);
    try {
      const report = await runCompositeQaScan({
        sourceImageUrl,
        canvasWidth,
        canvasHeight,
        groups,
        layers,
        displayUrls,
        gain: qaGain,
      });
      setQaReport(report);
    } catch {
      setQaReport(null);
    } finally {
      setQaLoading(false);
    }
  }, [sourceImageUrl, canvasWidth, canvasHeight, groups, layers, displayUrls, qaGain]);

  useEffect(() => {
    if (viewMode !== "diff" || !sourceImageUrl) return;
    const timer = window.setTimeout(() => {
      void executeQaScan();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [viewMode, sourceImageUrl, executeQaScan]);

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
      <div className={`flex-1 overflow-auto atelier-scroll flex p-6 transition-colors ${bgClass}`}>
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
            className={`m-auto max-w-md w-full rounded-2xl border-2 border-dashed p-10 text-center cursor-pointer transition-all ${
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
          <div className="m-auto flex flex-col items-center gap-2.5">
            {selectedLayer?.imageUrl ? (
              <>
                <div className="text-xs font-medium text-[#F5E6C8] bg-[#2A2233]/90 border border-[#C4A265]/40 rounded-lg px-3 py-1">
                  正在单层 Alpha 检视：<span className="text-[#C4A265] font-semibold">{selectedLayer.name}</span>
                  <span className="text-[#B6ACBC] ml-1.5">（{selectedLayer.role} / {selectedLayer.bone}）</span>
                </div>
                <div
                  style={{
                    aspectRatio: `${canvasWidth} / ${canvasHeight}`,
                    height: `${Math.round(620 * zoom)}px`,
                  }}
                  className={`relative rounded-xl border border-[#C4A265]/40 overflow-hidden shadow-2xl ${bgClass}`}
                >
                  {selectedLayer.useLocalCrop && selectedLayer.cropRegion ? (
                    <img
                      src={displayUrls[selectedLayer.id] || selectedLayer.imageUrl}
                      alt={selectedLayer.name}
                      style={{
                        left: `${selectedLayer.cropRegion.x * 100}%`,
                        top: `${selectedLayer.cropRegion.y * 100}%`,
                        width: `${selectedLayer.cropRegion.w * 100}%`,
                        height: `${selectedLayer.cropRegion.h * 100}%`,
                      }}
                      className="absolute object-fill select-none pointer-events-none"
                    />
                  ) : (
                    <img
                      src={displayUrls[selectedLayer.id] || selectedLayer.imageUrl}
                      alt={selectedLayer.name}
                      className="w-full h-full object-fill select-none pointer-events-none"
                    />
                  )}
                </div>
              </>
            ) : (
              <div className="text-xs text-[#B6ACBC]">
                请在左侧选择一个已完成图像提取或上传的图层进行单层 Alpha 检视。
              </div>
            )}
          </div>
        ) : (
          <div className="m-auto flex flex-col items-center gap-3">
            <div
              style={{
                aspectRatio: `${canvasWidth} / ${canvasHeight}`,
                height: `${Math.round(640 * zoom)}px`,
              }}
              className={`relative rounded-xl border border-[#C4A265]/40 overflow-hidden shadow-2xl ${bgClass}`}
            >
              {viewMode === "compare" && sourceImageUrl ? (
                <>
                  {/* Right side: composite clipped strictly to [compareSplit%, 100%] */}
                  <div
                    className="absolute inset-0"
                    style={{ clipPath: `inset(0 0 0 ${compareSplit}%)` }}
                  >
                    {renderCompositeLayers()}
                  </div>
                  {/* Left side: original clipped strictly to [0%, compareSplit%] */}
                  <div
                    className="absolute inset-0"
                    style={{ clipPath: `inset(0 ${100 - compareSplit}% 0 0)` }}
                  >
                    <img
                      src={sourceImageUrl}
                      alt="Original"
                      className="w-full h-full object-fill select-none pointer-events-none"
                    />
                  </div>
                  {/* Crisp golden divider overlay with zero layout shift */}
                  <div
                    className="absolute top-0 bottom-0 w-0.5 bg-[#C4A265] pointer-events-none shadow-[0_0_8px_rgba(0,0,0,0.65)]"
                    style={{ left: `${compareSplit}%`, transform: "translateX(-50%)" }}
                  />
                </>
              ) : viewMode === "diff" && sourceImageUrl ? (
                <div
                  className="absolute inset-0"
                  style={{ backgroundColor: diffBackdropColor }}
                >
                  {qaUseThermal && qaReport?.heatmapDataUrl ? (
                    <img
                      src={qaReport.heatmapDataUrl}
                      alt="Thermal Diff QA"
                      className="w-full h-full object-fill select-none pointer-events-none"
                    />
                  ) : (
                    <>
                      <img
                        src={sourceImageUrl}
                        alt="Original Reference"
                        className="w-full h-full object-fill select-none pointer-events-none"
                      />
                      <div
                        className="absolute inset-0"
                        style={{
                          backgroundColor: diffBackdropColor,
                          mixBlendMode: "difference",
                        }}
                      >
                        {renderCompositeLayers()}
                      </div>
                    </>
                  )}

                  {/* Interactive clickable QA hotspot overlays */}
                  {qaShowBoxes &&
                    qaReport?.hotspots.map((spot) => {
                      const isSelected = activeHotspotId === spot.id;
                      const isErr = spot.severity === "error";
                      return (
                        <button
                          key={spot.id}
                          type="button"
                          onClick={() => {
                            setActiveHotspotId(spot.id);
                            if (spot.suspectLayers[0]) {
                              onSelectLayer(spot.suspectLayers[0].id);
                            }
                          }}
                          title={`#${spot.index} ${spot.regionLabel} · ${spot.likelyCause}`}
                          style={{
                            left: `${spot.bbox.x * 100}%`,
                            top: `${spot.bbox.y * 100}%`,
                            width: `${spot.bbox.w * 100}%`,
                            height: `${spot.bbox.h * 100}%`,
                          }}
                          className={`absolute rounded-md border-2 transition-all cursor-pointer ${
                            isSelected
                              ? "border-[#FFE28A] bg-[#FFE28A]/18 ring-2 ring-[#FFE28A]/55 z-20"
                              : isErr
                                ? "border-[#FF5B6B] bg-[#FF5B6B]/12 hover:bg-[#FF5B6B]/22 z-10"
                                : "border-[#F5B952] bg-[#F5B952]/10 hover:bg-[#F5B952]/20 z-10"
                          }`}
                        >
                          <span
                            className={`absolute -top-4 left-0 px-1 py-0.2 rounded text-[9px] font-bold leading-tight shadow ${
                              isSelected
                                ? "bg-[#FFE28A] text-[#1D1922]"
                                : isErr
                                  ? "bg-[#FF5B6B] text-white"
                                  : "bg-[#F5B952] text-[#1D1922]"
                            }`}
                          >
                            #{spot.index}
                          </span>
                        </button>
                      );
                    })}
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

            {viewMode === "diff" && sourceImageUrl && (
              <div className="w-full max-w-2xl rounded-xl border border-[#C4A265]/35 bg-[#241E2B]/95 p-3 flex flex-col gap-2.5 text-[11px] shadow-xl">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    {qaReport ? (
                      <>
                        <span
                          className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 font-bold ${
                            qaReport.fidelityScore >= 95
                              ? "bg-emerald-500/18 text-emerald-300 border border-emerald-400/40"
                              : qaReport.fidelityScore >= 88
                                ? "bg-[#C4A265]/20 text-[#F5E6C8] border border-[#C4A265]/45"
                                : "bg-rose-500/20 text-rose-300 border border-rose-400/45"
                          }`}
                        >
                          {qaReport.hotspots.length === 0 ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : (
                            <AlertTriangle className="w-3.5 h-3.5" />
                          )}
                          原画还原度 {qaReport.fidelityScore}%
                        </span>
                        <span className="text-[#C8BFC9]">
                          {qaReport.hotspots.length === 0
                            ? "未检出明显异常热点"
                            : `检出 ${qaReport.hotspots.length} 处局部差异热点`}
                        </span>
                      </>
                    ) : (
                      <span className="text-[#B6ACBC]">正在扫描全图合成差值...</span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    <div className="flex items-center rounded-lg border border-white/15 overflow-hidden text-[10px]">
                      {([1, 3.5, 6] as const).map((g) => (
                        <button
                          key={g}
                          type="button"
                          onClick={() => setQaGain(g)}
                          className={`px-2 py-0.5 transition-colors ${
                            qaGain === g
                              ? "bg-[#C4A265] text-[#1D1922] font-bold"
                              : "text-[#B6ACBC] hover:bg-white/5"
                          }`}
                        >
                          {g}×
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => setQaUseThermal((v) => !v)}
                      className="rounded-lg border border-white/15 px-2 py-0.5 text-[10px] text-[#E6DFEA] hover:bg-white/10"
                    >
                      {qaUseThermal ? "热力增强" : "原始差值"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setQaShowBoxes((v) => !v)}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10px] ${
                        qaShowBoxes
                          ? "border-[#C4A265]/55 bg-[#C4A265]/18 text-[#F5E6C8]"
                          : "border-white/15 text-[#B6ACBC]"
                      }`}
                    >
                      <Crosshair className="w-3 h-3" />
                      定位框
                    </button>
                    <button
                      type="button"
                      onClick={() => void executeQaScan()}
                      disabled={qaLoading}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2 py-0.5 text-[10px] text-[#E6DFEA] hover:bg-white/10 disabled:opacity-45"
                    >
                      <RefreshCw className={`w-3 h-3 ${qaLoading ? "animate-spin" : ""}`} />
                      重扫
                    </button>
                  </div>
                </div>

                {qaReport && qaReport.hotspots.length === 0 && (
                  <div className="rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-200">
                    全图 {qaReport.checkedLayerCount} 层合成与原画高度重合，未发现悬浮黑边、错位或明显色差区域，可直接导出 PSD / 立绘包。
                  </div>
                )}

                {qaReport && qaReport.hotspots.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto atelier-scroll pr-1">
                    {qaReport.hotspots.map((spot) => {
                      const primary = spot.suspectLayers[0];
                      const isActive = activeHotspotId === spot.id;
                      return (
                        <div
                          key={spot.id}
                          onClick={() => {
                            setActiveHotspotId(spot.id);
                            if (primary) onSelectLayer(primary.id);
                          }}
                          className={`rounded-lg border px-2.5 py-1.5 cursor-pointer transition-colors flex flex-col gap-1 ${
                            isActive
                              ? "border-[#FFE28A] bg-[#FFE28A]/12"
                              : spot.severity === "error"
                                ? "border-[#FF5B6B]/45 bg-[#FF5B6B]/8 hover:bg-[#FF5B6B]/14"
                                : "border-[#C4A265]/35 bg-white/4 hover:bg-white/8"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="font-semibold text-[#F5E6C8] truncate">
                              #{spot.index} {spot.regionLabel}
                            </span>
                            <span className="text-[10px] text-[#B6ACBC] shrink-0">
                              峰值差 {spot.peakError}
                            </span>
                          </div>
                          <div className="text-[10px] text-[#B6ACBC] leading-snug">
                            {spot.likelyCause}
                          </div>
                          {spot.suspectLayers.length > 0 && (
                            <div className="flex items-center justify-between gap-1.5 pt-0.5">
                              <div className="flex flex-wrap gap-1 min-w-0">
                                {spot.suspectLayers.slice(0, 2).map((sl) => (
                                  <button
                                    key={sl.id}
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setActiveHotspotId(spot.id);
                                      onSelectLayer(sl.id);
                                    }}
                                    className="rounded bg-[#1D1922] border border-[#C4A265]/40 px-1.5 py-0.5 text-[10px] text-[#E8C984] hover:border-[#FFE28A] truncate max-w-[130px]"
                                  >
                                    {sl.name}
                                  </button>
                                ))}
                              </div>
                              {primary && onExtractLayer && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onSelectLayer(primary.id);
                                    onExtractLayer(primary.id);
                                  }}
                                  className="inline-flex items-center gap-1 rounded bg-[#C4A265] text-[#1D1922] px-1.5 py-0.5 text-[10px] font-bold hover:bg-[#D8BA7E] disabled:opacity-45 shrink-0"
                                >
                                  <Wand2 className="w-2.5 h-2.5" />
                                  重拆
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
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
