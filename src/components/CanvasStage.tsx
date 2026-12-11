import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ZoomIn,
  ZoomOut,
  Maximize2,
  ScanFace,
  Eye,
  EyeOff,
  RefreshCw,
  Download,
  Loader2,
  Layers,
} from 'lucide-react';
import type {
  CanvasBackdrop,
  CropRegion,
  LayerGroup,
  ParentAsset,
  SplitLayer,
  ViewMode,
} from '../types';
import { getProcessedDisplayUrl } from '../utils/imageProcessing';

interface CanvasStageProps {
  canvasWidth: number;
  canvasHeight: number;
  originalImageUrl: string;
  groups: LayerGroup[];
  layers: SplitLayer[];
  parents: ParentAsset[];
  selectedGroupId: string | null;
  selectedLayerId: string | null;
  soloLayerId: string | null;
  showParentFallback: boolean;
  viewMode: ViewMode;
  backdrop: CanvasBackdrop;
  onBackdropChange: (backdrop: CanvasBackdrop) => void;
  onSelectLayer: (layerId: string) => void;
  onToggleLayerVisible: (layerId: string) => void;
  onRegenerateLayer: (layerId: string) => void;
  onDownloadLayerPng: (layerId: string) => void;
  onClearSolo: () => void;
}

interface RenderableItem {
  id: string;
  name: string;
  src: string;
  opacity: number;
  cropRegion?: CropRegion;
  removeWhiteBg: boolean;
  matteThreshold: number;
  isParentFallback?: boolean;
}

const ProcessedLayerImage: React.FC<{
  item: RenderableItem;
  alphaHighlight: boolean;
}> = ({ item, alphaHighlight }) => {
  const [displayUrl, setDisplayUrl] = useState<string>(item.src);

  useEffect(() => {
    let active = true;
    if (!item.removeWhiteBg) {
      setDisplayUrl(item.src);
      return;
    }
    getProcessedDisplayUrl(item.src, true, item.matteThreshold)
      .then((url) => {
        if (active) setDisplayUrl(url);
      })
      .catch(() => {
        if (active) setDisplayUrl(item.src);
      });
    return () => {
      active = false;
    };
  }, [item.src, item.removeWhiteBg, item.matteThreshold]);

  const placementStyle: React.CSSProperties = item.cropRegion
    ? {
        position: 'absolute',
        left: `${item.cropRegion.x * 100}%`,
        top: `${item.cropRegion.y * 100}%`,
        width: `${item.cropRegion.w * 100}%`,
        height: `${item.cropRegion.h * 100}%`,
        opacity: item.opacity / 100,
      }
    : {
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        opacity: item.opacity / 100,
      };

  return (
    <img
      src={displayUrl}
      alt={item.name}
      referrerPolicy="no-referrer"
      draggable={false}
      style={{
        ...placementStyle,
        filter: alphaHighlight
          ? 'drop-shadow(0 0 1px rgba(59,130,246,0.95)) contrast(1.08)'
          : undefined,
      }}
      className="object-fill pointer-events-none select-none"
    />
  );
};

export const CanvasStage: React.FC<CanvasStageProps> = ({
  canvasWidth,
  canvasHeight,
  originalImageUrl,
  groups,
  layers,
  parents,
  selectedGroupId,
  selectedLayerId,
  soloLayerId,
  showParentFallback,
  viewMode,
  backdrop,
  onBackdropChange,
  onSelectLayer,
  onToggleLayerVisible,
  onRegenerateLayer,
  onDownloadLayerPng,
  onClearSolo,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [zoom, setZoom] = useState<number>(0.34);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number }>({
    x: 0,
    y: 0,
    panX: 0,
    panY: 0,
  });
  const [onionOpacity, setOnionOpacity] = useState<number>(0);
  const [showCropGuide, setShowCropGuide] = useState<boolean>(false);
  const [compareSplit, setCompareSplit] = useState<number>(50);
  const [isDraggingCompare, setIsDraggingCompare] = useState(false);

  const fitCanvas = () => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const availW = Math.max(200, rect.width - 64);
    const availH = Math.max(200, rect.height - 96);
    const nextZoom = Math.min(availW / canvasWidth, availH / canvasHeight, 1);
    setZoom(Number(nextZoom.toFixed(3)));
    setPan({ x: 0, y: 0 });
  };

  const focusHeadCrop = () => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const targetZoom = Math.min(1.15, (rect.height - 110) / (canvasHeight * 0.28));
    setZoom(Number(targetZoom.toFixed(3)));
    // Center around y = 0.19 (head region) -> shift canvas down from center (0.5 - 0.19 = +0.31 * H)
    setPan({ x: 0, y: Math.round(canvasHeight * 0.31 * targetZoom) });
  };

  useEffect(() => {
    fitCanvas();
    const onResize = () => fitCanvas();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [canvasWidth, canvasHeight]);

  // Build bottom-to-top render list matching Live2D Z-order
  const renderStack = useMemo<RenderableItem[]>(() => {
    const parentMap = new Map(parents.map((p) => [p.id, p]));

    if (soloLayerId) {
      const solo = layers.find((l) => l.id === soloLayerId);
      if (solo?.imageUrl) {
        return [
          {
            id: solo.id,
            name: solo.name,
            src: solo.imageUrl,
            opacity: solo.opacity,
            cropRegion: solo.cropRegion,
            removeWhiteBg: solo.removeWhiteBg,
            matteThreshold: solo.matteThreshold,
          },
        ];
      }
      return [];
    }

    const items: RenderableItem[] = [];
    const seenFallbackParents = new Set<string>();

    // Render bottom-to-top so 01_Hat_Front ends up visually on top
    const bottomToTopGroups = [...groups].reverse();

    for (const group of bottomToTopGroups) {
      if (!group.visible) continue;
      const groupReadyLayers = layers.filter(
        (l) => l.groupId === group.id && l.visible && Boolean(l.imageUrl)
      );

      if (groupReadyLayers.length > 0) {
        const bottomToTopLayers = [...groupReadyLayers].reverse();
        for (const layer of bottomToTopLayers) {
          if (!layer.imageUrl) continue;
          items.push({
            id: layer.id,
            name: layer.name,
            src: layer.imageUrl,
            opacity: layer.opacity,
            cropRegion: layer.cropRegion,
            removeWhiteBg: layer.removeWhiteBg,
            matteThreshold: layer.matteThreshold,
          });
        }
      } else if (showParentFallback) {
        // Avoid duplicating the same parent fallback across groups sharing one parent (e.g. hat-front/hat-back or outfit-front/outfit-back)
        if (seenFallbackParents.has(group.parentAssetId)) continue;
        // Skip duplicate fallback if another group sharing this parent already has fine layers? Keep simple: show at its primary visual slot
        const parent = parentMap.get(group.parentAssetId);
        if (!parent) continue;
        seenFallbackParents.add(group.parentAssetId);
        items.push({
          id: `fallback-${parent.id}`,
          name: parent.name,
          src: parent.imageUrl,
          opacity: 100,
          removeWhiteBg: parent.hasWhiteBg,
          matteThreshold: parent.matteThreshold,
          isParentFallback: true,
        });
      }
    }

    // Reorder fallback parents if all groups are still unsplit so natural initial stack looks right:
    // back-hair -> body -> boots -> outfit -> face -> front-hair -> hat
    const allFallback = items.length > 0 && items.every((it) => it.isParentFallback);
    if (allFallback) {
      const zOrder = [
        'fallback-parent-back-hair',
        'fallback-parent-body',
        'fallback-parent-boots',
        'fallback-parent-outfit',
        'fallback-parent-face',
        'fallback-parent-front-hair',
        'fallback-parent-hat',
      ];
      items.sort((a, b) => zOrder.indexOf(a.id) - zOrder.indexOf(b.id));
    }

    return items;
  }, [groups, layers, parents, soloLayerId, showParentFallback]);

  const activeCropRegion = useMemo<CropRegion | undefined>(() => {
    if (selectedLayerId) {
      const layer = layers.find((l) => l.id === selectedLayerId);
      if (layer?.cropRegion) return layer.cropRegion;
    }
    if (selectedGroupId) {
      const group = groups.find((g) => g.id === selectedGroupId);
      if (group?.useLocalCrop && group.cropRegion) return group.cropRegion;
    }
    return undefined;
  }, [groups, layers, selectedGroupId, selectedLayerId]);

  const backdropClass = useMemo(() => {
    switch (backdrop) {
      case 'checker-dark':
        return 'checkerboard-dark';
      case 'checker-light':
        return 'checkerboard-light';
      case 'solid-dark':
        return 'bg-[#15171C]';
      case 'solid-white':
        return 'bg-white';
    }
  }, [backdrop]);

  const handleWheel = (e: React.WheelEvent) => {
    if (viewMode === 'grid') return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    setZoom((z) => Number(Math.max(0.12, Math.min(3.5, z * factor)).toFixed(3)));
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    if (viewMode === 'grid' || isDraggingCompare) return;
    if (e.button !== 0) return;
    setIsDragging(true);
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (isDragging) {
      const dx = e.clientX - dragStartRef.current.x;
      const dy = e.clientY - dragStartRef.current.y;
      setPan({ x: dragStartRef.current.panX + dx, y: dragStartRef.current.panY + dy });
    }
  };

  const handleMouseUp = () => {
    setIsDragging(false);
    setIsDraggingCompare(false);
  };

  // Grid contact-sheet view
  if (viewMode === 'grid') {
    const filteredLayers = selectedGroupId
      ? layers.filter((l) => l.groupId === selectedGroupId)
      : layers;
    const selectedGroup = groups.find((g) => g.id === selectedGroupId);

    return (
      <div className="flex-1 h-full bg-[#111215] flex flex-col overflow-hidden">
        <div className="px-6 py-3.5 border-b border-[#262932] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-[#ECEEF2]">
              {selectedGroup ? `${selectedGroup.orderLabel}. ${selectedGroup.name} · 拆层检视网格` : '全部图层检视网格'}
            </h2>
            <p className="text-xs text-[#8B93A7] mt-0.5">
              透明棋盘底逐层检视边缘抠图质量与遮挡补全效果，可一键重绘单层或下载透明 PNG
            </p>
          </div>
          <div className="text-xs font-mono-tabular text-[#8B93A7]">
            已生成 {filteredLayers.filter((l) => l.imageUrl).length} / {filteredLayers.length}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {filteredLayers.map((layer) => {
              const isSelected = selectedLayerId === layer.id;
              return (
                <div
                  key={layer.id}
                  onClick={() => onSelectLayer(layer.id)}
                  className={`rounded-lg border transition-colors overflow-hidden cursor-pointer flex flex-col ${
                    isSelected
                      ? 'border-[#3B82F6] bg-[#1B2130]'
                      : 'border-[#262932] bg-[#17191E] hover:border-[#3A4152]'
                  }`}
                >
                  <div className={`relative aspect-[2/3] max-h-56 w-full ${backdropClass} flex items-center justify-center overflow-hidden`}>
                    {layer.imageUrl ? (
                      <img
                        src={layer.imageUrl}
                        alt={layer.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-contain"
                      />
                    ) : layer.status === 'generating' ? (
                      <div className="flex flex-col items-center gap-2 text-xs text-[#60A5FA]">
                        <Loader2 className="w-5 h-5 animate-spin" />
                        <span>Nano Banana 3 拆分中...</span>
                      </div>
                    ) : (
                      <div className="flex flex-col items-center gap-1.5 text-xs text-[#6C7386] px-4 text-center">
                        <Layers className="w-5 h-5 opacity-50" />
                        <span>尚未拆分</span>
                      </div>
                    )}
                  </div>

                  <div className="p-3 border-t border-[#262932] flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[#ECEEF2] truncate">{layer.name}</div>
                      <div className="text-[11px] font-mono-tabular text-[#7E869A] truncate">
                        {layer.psdName}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleLayerVisible(layer.id);
                        }}
                        title={layer.visible ? '隐藏图层' : '显示图层'}
                        className="p-1.5 rounded text-[#8B93A7] hover:text-white hover:bg-[#252935]"
                      >
                        {layer.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRegenerateLayer(layer.id);
                        }}
                        disabled={layer.status === 'generating'}
                        title="用 Nano Banana 3 生成或重绘此层"
                        className="p-1.5 rounded text-[#8B93A7] hover:text-[#60A5FA] hover:bg-[#252935] disabled:opacity-40"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </button>
                      {layer.imageUrl && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDownloadLayerPng(layer.id);
                          }}
                          title="下载此层透明 PNG"
                          className="p-1.5 rounded text-[#8B93A7] hover:text-white hover:bg-[#252935]"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      onWheel={handleWheel}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
      className={`flex-1 h-full relative bg-[#111215] overflow-hidden flex items-center justify-center ${
        isDragging ? 'cursor-grabbing' : 'cursor-grab'
      }`}
    >
      {/* Solo indicator banner */}
      {soloLayerId && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-3 px-3.5 py-1.5 rounded-md bg-[#1B2233] border border-[#3B82F6]/50 text-xs text-[#DCE8FF] shadow-lg">
          <span>
            正在独显图层：{layers.find((l) => l.id === soloLayerId)?.name ?? ''}
          </span>
          <button
            type="button"
            onClick={onClearSolo}
            className="text-[#60A5FA] hover:text-white font-medium underline underline-offset-2"
          >
            恢复合成
          </button>
        </div>
      )}

      {/* Artboard transform container */}
      <div
        style={{
          width: canvasWidth,
          height: canvasHeight,
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          transformOrigin: 'center center',
        }}
        className={`relative shrink-0 shadow-[0_20px_60px_rgba(0,0,0,0.65)] ring-1 ring-[#2B303D] ${backdropClass}`}
      >
        {/* Composite or Alpha layer stack */}
        <div className="absolute inset-0">
          {renderStack.map((item) => (
            <ProcessedLayerImage
              key={item.id}
              item={item}
              alphaHighlight={viewMode === 'alpha'}
            />
          ))}
        </div>

        {/* Alpha mode tint overlay */}
        {viewMode === 'alpha' && (
          <div className="absolute inset-0 pointer-events-none border-4 border-[#3B82F6]/40" />
        )}

        {/* Compare curtain overlay */}
        {viewMode === 'compare' && (
          <>
            <div
              className="absolute inset-0 overflow-hidden pointer-events-none"
              style={{ clipPath: `inset(0 ${100 - compareSplit}% 0 0)` }}
            >
              <img
                src={originalImageUrl}
                alt="原始立绘"
                referrerPolicy="no-referrer"
                className="w-full h-full object-fill select-none"
              />
            </div>

            {/* Draggable curtain handle */}
            <div
              style={{ left: `${compareSplit}%` }}
              onMouseDown={(e) => {
                e.stopPropagation();
                setIsDraggingCompare(true);
                const artboard = e.currentTarget.parentElement;
                if (!artboard) return;
                const rect = artboard.getBoundingClientRect();
                const onMove = (ev: MouseEvent) => {
                  const pct = ((ev.clientX - rect.left) / rect.width) * 100;
                  setCompareSplit(Math.max(2, Math.min(98, pct)));
                };
                const onUp = () => {
                  setIsDraggingCompare(false);
                  window.removeEventListener('mousemove', onMove);
                  window.removeEventListener('mouseup', onUp);
                };
                window.addEventListener('mousemove', onMove);
                window.addEventListener('mouseup', onUp);
              }}
              className="absolute top-0 bottom-0 -translate-x-1/2 w-10 cursor-ew-resize z-20 flex items-center justify-center"
            >
              <div className="w-[3px] h-full bg-[#3B82F6] shadow-[0_0_12px_rgba(59,130,246,0.9)]" />
              <div
                style={{ transform: `scale(${1 / Math.max(0.28, zoom)})` }}
                className="absolute top-1/2 -translate-y-1/2 px-2.5 py-1 rounded bg-[#17191E] border border-[#3B82F6] text-[11px] font-medium text-white whitespace-nowrap shadow-md"
              >
                原图 ⇄ 拆层
              </div>
            </div>
          </>
        )}

        {/* Onion-skin reference overlay */}
        {onionOpacity > 0 && viewMode !== 'compare' && (
          <img
            src={originalImageUrl}
            alt="原图对齐参考"
            referrerPolicy="no-referrer"
            style={{ opacity: onionOpacity / 100 }}
            className="absolute inset-0 w-full h-full object-fill pointer-events-none select-none mix-blend-normal"
          />
        )}

        {/* Visual 1:1 HD Crop region guide (toggleable so character stays unobstructed by default) */}
        {showCropGuide && activeCropRegion && (
          <div
            style={{
              left: `${activeCropRegion.x * 100}%`,
              top: `${activeCropRegion.y * 100}%`,
              width: `${activeCropRegion.w * 100}%`,
              height: `${activeCropRegion.h * 100}%`,
            }}
            className="absolute pointer-events-none border-[4px] border-dashed border-[#3B82F6] bg-[#3B82F6]/5"
          >
            <div
              style={{
                transform: `scale(${1 / Math.max(0.28, zoom)})`,
                transformOrigin: 'top left',
              }}
              className="absolute -top-7 left-0 px-2 py-0.5 bg-[#2563EB] text-white text-[11px] font-mono-tabular whitespace-nowrap rounded"
            >
              1:1 高清裁切区 · {Math.round(activeCropRegion.w * canvasWidth)}×
              {Math.round(activeCropRegion.h * canvasHeight)}px
            </div>
          </div>
        )}
      </div>

      {/* Bottom floating stage toolbar */}
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 max-w-[calc(100%-20px)] flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1.5 px-3 py-1.5 rounded-lg bg-[#17191E]/95 border border-[#2B303D] shadow-xl text-xs text-[#C5CAD6]"
      >
        {/* Backdrop switcher */}
        <div className="flex items-center gap-0.5 pr-2 border-r border-[#2B303D]">
          {([
            ['checker-dark', '深棋盘'],
            ['checker-light', '浅棋盘'],
            ['solid-dark', '深灰'],
            ['solid-white', '纯白'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => onBackdropChange(key)}
              className={`px-1.5 py-1 rounded text-[11px] transition-colors whitespace-nowrap ${
                backdrop === key
                  ? 'bg-[#282D3A] text-white font-medium'
                  : 'text-[#8B93A7] hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Zoom controls */}
        <div className="flex items-center gap-1 pr-2 border-r border-[#2B303D]">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.15, Number((z * 0.85).toFixed(3))))}
            title="缩小"
            className="p-1 text-[#8B93A7] hover:text-white rounded hover:bg-[#252935]"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="w-10 text-center font-mono-tabular text-[11px] text-[#ECEEF2]">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(3.5, Number((z * 1.18).toFixed(3))))}
            title="放大"
            className="p-1 text-[#8B93A7] hover:text-white rounded hover:bg-[#252935]"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={fitCanvas}
            title="适应画布"
            className="px-1.5 py-1 rounded text-[11px] text-[#9BA3B5] hover:text-white hover:bg-[#252935] inline-flex items-center gap-1 whitespace-nowrap"
          >
            <Maximize2 className="w-3 h-3" />
            适应
          </button>
          <button
            type="button"
            onClick={focusHeadCrop}
            title="聚焦头部五官区域"
            className="px-1.5 py-1 rounded text-[11px] text-[#9BA3B5] hover:text-white hover:bg-[#252935] inline-flex items-center gap-1 whitespace-nowrap"
          >
            <ScanFace className="w-3 h-3" />
            头部
          </button>
          {activeCropRegion && (
            <button
              type="button"
              onClick={() => setShowCropGuide((v) => !v)}
              className={`px-1.5 py-1 rounded text-[11px] transition-colors whitespace-nowrap ${
                showCropGuide
                  ? 'bg-[#2563EB] text-white'
                  : 'text-[#9BA3B5] hover:text-white hover:bg-[#252935]'
              }`}
            >
              裁切框
            </button>
          )}
        </div>

        {/* Onion-skin reference slider */}
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-[#8B93A7] whitespace-nowrap">原图叠加</span>
          <input
            type="range"
            min={0}
            max={60}
            step={5}
            value={onionOpacity}
            onChange={(e) => setOnionOpacity(Number(e.target.value))}
            className="w-14 accent-[#3B82F6] cursor-pointer"
          />
          <span className="w-7 text-right font-mono-tabular text-[11px] text-[#9BA3B5]">
            {onionOpacity}%
          </span>
        </div>
      </div>
    </div>
  );
};
