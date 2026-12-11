import { useCallback, useMemo, useRef, useState } from 'react';
import { FileOutput } from 'lucide-react';
import type {
  CanvasBackdrop,
  CropRegion,
  LayerGroup,
  ParentAsset,
  SplitEngineMode,
  SplitLayer,
  ViewMode,
} from './types';
import {
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  INITIAL_LAYER_GROUPS,
  INITIAL_PARENT_ASSETS,
  INITIAL_SPLIT_LAYERS,
  ORIGINAL_CHARACTER_URL,
} from './data/live2dPresets';
import {
  prepareSourceImageForApi,
  renderLayerForExport,
} from './utils/imageProcessing';
import { decomposeGroupApi, extractSingleLayerApi } from './services/splitApi';
import { LayerTreeSidebar } from './components/LayerTreeSidebar';
import { CanvasStage } from './components/CanvasStage';
import { InspectorPanel } from './components/InspectorPanel';
import { ExportModal } from './components/ExportModal';

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('文件读取失败'));
    reader.readAsDataURL(file);
  });
}

export default function App() {
  const [originalImageUrl, setOriginalImageUrl] = useState<string>(ORIGINAL_CHARACTER_URL);
  const [parents, setParents] = useState<ParentAsset[]>(INITIAL_PARENT_ASSETS);
  const [groups, setGroups] = useState<LayerGroup[]>(INITIAL_LAYER_GROUPS);
  const [layers, setLayers] = useState<SplitLayer[]>(INITIAL_SPLIT_LAYERS);

  // Default to selecting Head & Face group so user sees the 1:1 HD crop box immediately
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>('group-face');
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
  const [soloLayerId, setSoloLayerId] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<ViewMode>('composite');
  const [backdrop, setBackdrop] = useState<CanvasBackdrop>('checker-dark');
  const [showParentFallback, setShowParentFallback] = useState<boolean>(true);

  const [engineMode, setEngineMode] = useState<SplitEngineMode>('precise');
  const [imageSize, setImageSize] = useState<'1K' | '2K'>('2K');
  const [useReferenceImage, setUseReferenceImage] = useState<boolean>(true);

  const [isRunningBatch, setIsRunningBatch] = useState<boolean>(false);
  const [batchProgressText, setBatchProgressText] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'error' | 'info'; message: string } | null>(null);
  const [exportOpen, setExportOpen] = useState<boolean>(false);

  const abortRef = useRef<AbortController | null>(null);

  const selectedGroup = useMemo(
    () => groups.find((g) => g.id === selectedGroupId) ?? null,
    [groups, selectedGroupId]
  );

  const selectedLayer = useMemo(
    () => layers.find((l) => l.id === selectedLayerId) ?? null,
    [layers, selectedLayerId]
  );

  const showToast = useCallback((type: 'error' | 'info', message: string) => {
    setToast({ type, message });
  }, []);

  const updateLayer = useCallback((layerId: string, patch: Partial<SplitLayer>) => {
    setLayers((prev) => prev.map((l) => (l.id === layerId ? { ...l, ...patch } : l)));
  }, []);

  const handleSelectGroup = useCallback((groupId: string) => {
    setSelectedGroupId(groupId);
    setSelectedLayerId(null);
    setGroups((prev) =>
      prev.map((g) => (g.id === groupId ? { ...g, expanded: true } : g))
    );
  }, []);

  const handleSelectLayer = useCallback(
    (layerId: string) => {
      const target = layers.find((l) => l.id === layerId);
      setSelectedLayerId(layerId);
      if (target) {
        setSelectedGroupId(target.groupId);
      }
    },
    [layers]
  );

  const handleToggleGroupExpand = useCallback((groupId: string) => {
    setGroups((prev) =>
      prev.map((g) => (g.id === groupId ? { ...g, expanded: !g.expanded } : g))
    );
  }, []);

  const handleToggleGroupVisible = useCallback((groupId: string) => {
    setGroups((prev) =>
      prev.map((g) => (g.id === groupId ? { ...g, visible: !g.visible } : g))
    );
  }, []);

  const handleToggleLayerVisible = useCallback((layerId: string) => {
    setLayers((prev) =>
      prev.map((l) => (l.id === layerId ? { ...l, visible: !l.visible } : l))
    );
  }, []);

  const handleToggleSoloLayer = useCallback((layerId: string) => {
    setSoloLayerId((prev) => (prev === layerId ? null : layerId));
  }, []);

  const handleMoveLayerOrder = useCallback((layerId: string, direction: 'up' | 'down') => {
    setLayers((prev) => {
      const target = prev.find((l) => l.id === layerId);
      if (!target) return prev;
      const groupIndices: number[] = [];
      prev.forEach((l, idx) => {
        if (l.groupId === target.groupId) groupIndices.push(idx);
      });
      const pos = groupIndices.findIndex((i) => prev[i].id === layerId);
      const swapPos = direction === 'up' ? pos - 1 : pos + 1;
      if (swapPos < 0 || swapPos >= groupIndices.length) return prev;
      const next = [...prev];
      const idxA = groupIndices[pos];
      const idxB = groupIndices[swapPos];
      [next[idxA], next[idxB]] = [next[idxB], next[idxA]];
      return next;
    });
  }, []);

  const handleToggleLayerCheck = useCallback((layerId: string) => {
    setLayers((prev) =>
      prev.map((l) =>
        l.id === layerId ? { ...l, checkedForSplit: !l.checkedForSplit } : l
      )
    );
  }, []);

  const handleCheckAllInGroup = useCallback(
    (groupId: string, mode: 'all' | 'pending' | 'none') => {
      setLayers((prev) =>
        prev.map((l) => {
          if (l.groupId !== groupId) return l;
          if (mode === 'all') return { ...l, checkedForSplit: true };
          if (mode === 'none') return { ...l, checkedForSplit: false };
          return { ...l, checkedForSplit: l.status !== 'ready' || !l.imageUrl };
        })
      );
    },
    []
  );

  const handleUpdateGroupCrop = useCallback(
    (groupId: string, useLocalCrop: boolean, cropRegion?: CropRegion) => {
      setGroups((prev) =>
        prev.map((g) =>
          g.id === groupId
            ? {
                ...g,
                useLocalCrop,
                cropRegion: cropRegion ?? g.cropRegion,
                aspectRatio: useLocalCrop ? '1:1' : '2:3',
              }
            : g
        )
      );
      setLayers((prev) =>
        prev.map((l) =>
          l.groupId === groupId
            ? {
                ...l,
                cropRegion: useLocalCrop ? cropRegion : undefined,
              }
            : l
        )
      );
    },
    []
  );

  const handleAddCustomLayer = useCallback(
    (groupId: string, name: string, psdName: string, prompt: string) => {
      const group = groups.find((g) => g.id === groupId);
      if (!group) return;
      const newLayer: SplitLayer = {
        id: `custom-${Date.now()}`,
        groupId,
        name,
        psdName,
        parentAssetId: group.parentAssetId,
        prompt,
        status: 'pending',
        imageUrl: null,
        cropRegion: group.useLocalCrop ? group.cropRegion : undefined,
        visible: true,
        opacity: 100,
        removeWhiteBg: false,
        matteThreshold: 20,
        checkedForSplit: true,
        hint: '自定义',
      };
      setLayers((prev) => [...prev, newLayer]);
      setSelectedLayerId(newLayer.id);
      setSelectedGroupId(groupId);
    },
    [groups]
  );

  const handleQuickAddLayer = useCallback(
    (groupId: string) => {
      handleSelectGroup(groupId);
    },
    [handleSelectGroup]
  );

  const handleDeleteLayer = useCallback(
    (layerId: string) => {
      setLayers((prev) => prev.filter((l) => l.id !== layerId));
      if (selectedLayerId === layerId) setSelectedLayerId(null);
      if (soloLayerId === layerId) setSoloLayerId(null);
    },
    [selectedLayerId, soloLayerId]
  );

  const handleReplaceParentAsset = useCallback(async (parentId: string, file: File) => {
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setParents((prev) =>
        prev.map((p) => (p.id === parentId ? { ...p, imageUrl: dataUrl } : p))
      );
      showToast('info', `已更新父层素材：${file.name}`);
    } catch {
      showToast('error', '父层图片读取失败');
    }
  }, [showToast]);

  const handleReplaceOriginalImage = useCallback(async (file: File) => {
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setOriginalImageUrl(dataUrl);
      showToast('info', `已替换原始立绘参考：${file.name}`);
    } catch {
      showToast('error', '原图读取失败');
    }
  }, [showToast]);

  const handleUploadLayerPng = useCallback(
    async (layerId: string, file: File) => {
      try {
        const dataUrl = await readFileAsDataUrl(file);
        updateLayer(layerId, {
          imageUrl: dataUrl,
          status: 'ready',
          errorMessage: undefined,
        });
        showToast('info', `已手动导入图层图像：${file.name}`);
      } catch {
        showToast('error', '本地 PNG 读取失败');
      }
    },
    [updateLayer, showToast]
  );

  const handleDownloadLayerPng = useCallback(
    async (layerId: string) => {
      const layer = layers.find((l) => l.id === layerId);
      if (!layer?.imageUrl) return;
      try {
        const { canvas } = await renderLayerForExport({
          src: layer.imageUrl,
          canvasWidth: CANVAS_WIDTH,
          canvasHeight: CANVAS_HEIGHT,
          cropRegion: layer.cropRegion,
          removeWhiteBg: layer.removeWhiteBg,
          matteThreshold: layer.matteThreshold,
          fullCanvas: true,
        });
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, 'image/png')
        );
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${layer.psdName || layer.name}.png`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      } catch (err: unknown) {
        showToast('error', err instanceof Error ? err.message : '单层 PNG 导出失败');
      }
    },
    [layers, showToast]
  );

  // Core single-layer Nano Banana 3 extraction runner
  const runSingleExtraction = useCallback(
    async (layer: SplitLayer, group: LayerGroup, signal?: AbortSignal) => {
      const parent = parents.find((p) => p.id === layer.parentAssetId);
      if (!parent) {
        updateLayer(layer.id, {
          status: 'error',
          errorMessage: '未找到对应的父层素材',
        });
        return;
      }

      const cropRegion = group.useLocalCrop ? group.cropRegion : layer.cropRegion;
      const isCroppedFace = Boolean(cropRegion);
      const aspectRatio: '1:1' | '2:3' = isCroppedFace ? '1:1' : '2:3';

      updateLayer(layer.id, { status: 'generating', errorMessage: undefined });

      try {
        const sourceImage = await prepareSourceImageForApi(parent.imageUrl, {
          cropRegion,
          maxEdge: isCroppedFace ? 1024 : 1536,
        });

        let referenceImage: string | undefined;
        if (useReferenceImage && originalImageUrl) {
          referenceImage = await prepareSourceImageForApi(originalImageUrl, {
            cropRegion,
            maxEdge: isCroppedFace ? 1024 : 1280,
          });
        }

        const imageDataUrl = await extractSingleLayerApi(
          {
            sourceImage,
            referenceImage,
            layerName: `${layer.name} (${layer.psdName})`,
            instruction: layer.prompt,
            aspectRatio,
            imageSize,
            isCroppedFace,
          },
          signal
        );

        updateLayer(layer.id, {
          status: 'ready',
          imageUrl: imageDataUrl,
          cropRegion,
          errorMessage: undefined,
          visible: true,
        });
      } catch (err: unknown) {
        if (signal?.aborted) {
          updateLayer(layer.id, { status: layer.imageUrl ? 'ready' : 'pending' });
          return;
        }
        const msg = err instanceof Error ? err.message : '拆分失败';
        updateLayer(layer.id, {
          status: 'error',
          errorMessage: msg,
        });
        showToast('error', `${layer.name}：${msg}`);
      }
    },
    [parents, originalImageUrl, useReferenceImage, imageSize, updateLayer, showToast]
  );

  const handleExtractSingleLayer = useCallback(
    async (layerId: string) => {
      const layer = layers.find((l) => l.id === layerId);
      if (!layer) return;
      const group = groups.find((g) => g.id === layer.groupId);
      if (!group) return;
      setToast(null);
      await runSingleExtraction(layer, group);
    },
    [layers, groups, runSingleExtraction]
  );

  // Split all checked layers in a single group (supports Precise sequential or Batch 2-6 multi-layer)
  const runGroupSplit = useCallback(
    async (groupId: string, onlyPending = false, externalController?: AbortController) => {
      const group = groups.find((g) => g.id === groupId);
      if (!group) return;

      const targetLayers = layers.filter((l) => {
        if (l.groupId !== groupId) return false;
        if (onlyPending) return l.status !== 'ready' || !l.imageUrl;
        return l.checkedForSplit;
      });
      if (targetLayers.length === 0) return;

      const controller = externalController ?? new AbortController();
      if (!externalController) {
        abortRef.current = controller;
        setIsRunningBatch(true);
        setToast(null);
      }

      try {
        const parent = parents.find((p) => p.id === group.parentAssetId);
        if (!parent) throw new Error('未找到此分组关联的父层图片');

        const cropRegion = group.useLocalCrop ? group.cropRegion : undefined;
        const isCroppedFace = Boolean(cropRegion);
        const aspectRatio: '1:1' | '2:3' = isCroppedFace ? '1:1' : '2:3';

        if (engineMode === 'batch' && targetLayers.length >= 2) {
          // Chunk into groups of up to 6 layers for Nano Banana 3 native raster decomposition
          const sourceImage = await prepareSourceImageForApi(parent.imageUrl, {
            cropRegion,
            maxEdge: isCroppedFace ? 1024 : 1536,
          });
          const referenceImage =
            useReferenceImage && originalImageUrl
              ? await prepareSourceImageForApi(originalImageUrl, {
                  cropRegion,
                  maxEdge: isCroppedFace ? 1024 : 1280,
                })
              : undefined;

          // Reverse to bottom-to-top so Layer 0 is deepest base/inpainted layer
          const bottomToTop = [...targetLayers].reverse();

          for (let start = 0; start < bottomToTop.length; start += 6) {
            if (controller.signal.aborted) break;
            const chunk = bottomToTop.slice(start, start + 6);

            if (chunk.length === 1) {
              setBatchProgressText(`${group.name} · 正在拆分 ${chunk[0].name}...`);
              await runSingleExtraction(chunk[0], group, controller.signal);
              continue;
            }

            chunk.forEach((l) =>
              updateLayer(l.id, { status: 'generating', errorMessage: undefined })
            );
            setBatchProgressText(
              `${group.name} · 批量拆解 ${chunk.length} 个图层 (${start + 1}–${start + chunk.length}/${bottomToTop.length})...`
            );

            try {
              const results = await decomposeGroupApi(
                {
                  sourceImage,
                  referenceImage,
                  layers: chunk.map((l) => ({
                    id: l.id,
                    name: `${l.name} (${l.psdName})`,
                    instruction: l.prompt,
                  })),
                  aspectRatio,
                  imageSize,
                  isCroppedFace,
                },
                controller.signal
              );

              for (const item of results) {
                if (item.imageDataUrl) {
                  updateLayer(item.id, {
                    status: 'ready',
                    imageUrl: item.imageDataUrl,
                    cropRegion,
                    errorMessage: undefined,
                    visible: true,
                  });
                } else {
                  updateLayer(item.id, {
                    status: 'error',
                    errorMessage: '批量输出未包含此层，请单层重绘',
                  });
                }
              }
            } catch (err: unknown) {
              if (controller.signal.aborted) {
                chunk.forEach((l) =>
                  updateLayer(l.id, { status: l.imageUrl ? 'ready' : 'pending' })
                );
                break;
              }
              const msg = err instanceof Error ? err.message : '批量拆分失败';
              chunk.forEach((l) =>
                updateLayer(l.id, { status: 'error', errorMessage: msg })
              );
              showToast('error', `${group.name}：${msg}`);
            }
          }
        } else {
          // Precision per-layer transparent extraction
          for (let i = 0; i < targetLayers.length; i++) {
            if (controller.signal.aborted) break;
            const layer = targetLayers[i];
            setBatchProgressText(
              `${group.name} (${i + 1}/${targetLayers.length}) · ${layer.name}`
            );
            await runSingleExtraction(layer, group, controller.signal);
          }
        }
      } finally {
        if (!externalController) {
          setIsRunningBatch(false);
          setBatchProgressText(null);
          abortRef.current = null;
        }
      }
    },
    [
      groups,
      layers,
      parents,
      engineMode,
      imageSize,
      useReferenceImage,
      originalImageUrl,
      runSingleExtraction,
      updateLayer,
      showToast,
    ]
  );

  const handleSplitAllPending = useCallback(async () => {
    const controller = new AbortController();
    abortRef.current = controller;
    setIsRunningBatch(true);
    setToast(null);
    try {
      for (const group of groups) {
        if (controller.signal.aborted) break;
        const hasPending = layers.some(
          (l) => l.groupId === group.id && (l.status !== 'ready' || !l.imageUrl)
        );
        if (!hasPending) continue;
        await runGroupSplit(group.id, true, controller);
      }
      if (!controller.signal.aborted) {
        showToast('info', '全部待拆分组已执行完成，请在画布检视或导出 PSD。');
      }
    } finally {
      setIsRunningBatch(false);
      setBatchProgressText(null);
      abortRef.current = null;
    }
  }, [groups, layers, runGroupSplit, showToast]);

  const handleStopBatch = useCallback(() => {
    abortRef.current?.abort();
    setIsRunningBatch(false);
    setBatchProgressText(null);
    showToast('info', '已停止拆分队列，已完成图层均已保留。');
  }, [showToast]);

  return (
    <div className="w-screen h-screen bg-[#111215] text-[#ECEEF2] flex flex-col overflow-hidden">
      {/* Top Bar Contract: strict single-row, 3 zones separated by gap-8 */}
      <header className="h-13 shrink-0 px-5 bg-[#17191E] border-b border-[#262932] flex items-center justify-between gap-8">
        {/* Zone 1: Single text wordmark */}
        <div className="text-[15px] font-bold tracking-tight text-white whitespace-nowrap shrink-0">
          Live2D 拆层工坊
        </div>

        {/* Zone 2: Clean single-line view tabs */}
        <nav className="flex items-center gap-6 text-[13px] font-medium">
          {([
            ['composite', '合成视图'],
            ['compare', '原图对比'],
            ['grid', '拆分网格'],
            ['alpha', '透明通道'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setViewMode(key)}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                viewMode === key
                  ? 'text-white border-[#3B82F6]'
                  : 'text-[#8B93A7] border-transparent hover:text-[#DCE0EA]'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        {/* Zone 3: Single primary CTA */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => setExportOpen(true)}
            className="px-4 py-1.5 rounded-md bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <FileOutput className="w-3.5 h-3.5" />
            导出 PSD
          </button>
        </div>
      </header>

      {/* Subtle dismissible toast if an error/message occurs */}
      {toast && (
        <div
          className={`px-5 py-2 text-xs flex items-center justify-between border-b ${
            toast.type === 'error'
              ? 'bg-[#29171B] border-[#66222B] text-[#FCA5A5]'
              : 'bg-[#131F33] border-[#243B64] text-[#93C5FD]'
          }`}
        >
          <span className="truncate">{toast.message}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="ml-4 text-current opacity-80 hover:opacity-100 whitespace-nowrap"
          >
            关闭
          </button>
        </div>
      )}

      {/* Main 3-pane Studio Workbench */}
      <main className="flex-1 min-h-0 flex overflow-hidden">
        <LayerTreeSidebar
          groups={groups}
          layers={layers}
          parents={parents}
          originalImageUrl={originalImageUrl}
          selectedGroupId={selectedGroupId}
          selectedLayerId={selectedLayerId}
          soloLayerId={soloLayerId}
          showParentFallback={showParentFallback}
          onToggleParentFallback={() => setShowParentFallback((v) => !v)}
          onSelectGroup={handleSelectGroup}
          onSelectLayer={handleSelectLayer}
          onToggleGroupExpand={handleToggleGroupExpand}
          onToggleGroupVisible={handleToggleGroupVisible}
          onToggleLayerVisible={handleToggleLayerVisible}
          onToggleSoloLayer={handleToggleSoloLayer}
          onMoveLayerOrder={handleMoveLayerOrder}
          onReplaceParentAsset={handleReplaceParentAsset}
          onReplaceOriginalImage={handleReplaceOriginalImage}
          onQuickAddLayer={handleQuickAddLayer}
        />

        <CanvasStage
          canvasWidth={CANVAS_WIDTH}
          canvasHeight={CANVAS_HEIGHT}
          originalImageUrl={originalImageUrl}
          groups={groups}
          layers={layers}
          parents={parents}
          selectedGroupId={selectedGroupId}
          selectedLayerId={selectedLayerId}
          soloLayerId={soloLayerId}
          showParentFallback={showParentFallback}
          viewMode={viewMode}
          backdrop={backdrop}
          onBackdropChange={setBackdrop}
          onSelectLayer={handleSelectLayer}
          onToggleLayerVisible={handleToggleLayerVisible}
          onRegenerateLayer={handleExtractSingleLayer}
          onDownloadLayerPng={handleDownloadLayerPng}
          onClearSolo={() => setSoloLayerId(null)}
        />

        <InspectorPanel
          selectedGroup={selectedGroup}
          selectedLayer={selectedLayer}
          groups={groups}
          layers={layers}
          parents={parents}
          engineMode={engineMode}
          imageSize={imageSize}
          useReferenceImage={useReferenceImage}
          isRunningBatch={isRunningBatch}
          batchProgressText={batchProgressText}
          onEngineModeChange={setEngineMode}
          onImageSizeChange={setImageSize}
          onUseReferenceChange={setUseReferenceImage}
          onSplitGroup={(groupId) => runGroupSplit(groupId, false)}
          onSplitAllPending={handleSplitAllPending}
          onStopBatch={handleStopBatch}
          onExtractSingleLayer={handleExtractSingleLayer}
          onToggleLayerCheck={handleToggleLayerCheck}
          onCheckAllInGroup={handleCheckAllInGroup}
          onUpdateLayer={updateLayer}
          onDeleteLayer={handleDeleteLayer}
          onAddCustomLayer={handleAddCustomLayer}
          onUpdateGroupCrop={handleUpdateGroupCrop}
          onUploadLayerPng={handleUploadLayerPng}
          onDownloadLayerPng={handleDownloadLayerPng}
          onReplaceParentAsset={handleReplaceParentAsset}
        />
      </main>

      <ExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        groups={groups}
        layers={layers}
        parents={parents}
        originalImageUrl={originalImageUrl}
        canvasWidth={CANVAS_WIDTH}
        canvasHeight={CANVAS_HEIGHT}
      />
    </div>
  );
}
