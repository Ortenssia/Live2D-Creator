import React, { useRef, useState } from 'react';
import {
  Play,
  Square,
  RefreshCw,
  Upload,
  Download,
  Trash2,
  Plus,
  Check,
  AlertCircle,
  Loader2,
  ScanFace,
  Wand2,
  RotateCcw,
} from 'lucide-react';
import type {
  CropRegion,
  LayerGroup,
  ParentAsset,
  SplitEngineMode,
  SplitLayer,
} from '../types';
import { DEFAULT_FACE_CROP } from '../data/live2dPresets';

interface InspectorPanelProps {
  selectedGroup: LayerGroup | null;
  selectedLayer: SplitLayer | null;
  groups: LayerGroup[];
  layers: SplitLayer[];
  parents: ParentAsset[];
  engineMode: SplitEngineMode;
  imageSize: '1K' | '2K';
  useReferenceImage: boolean;
  isRunningBatch: boolean;
  batchProgressText: string | null;
  onEngineModeChange: (mode: SplitEngineMode) => void;
  onImageSizeChange: (size: '1K' | '2K') => void;
  onUseReferenceChange: (v: boolean) => void;
  onSplitGroup: (groupId: string) => void;
  onSplitAllPending: () => void;
  onStopBatch: () => void;
  onExtractSingleLayer: (layerId: string) => void;
  onToggleLayerCheck: (layerId: string) => void;
  onCheckAllInGroup: (groupId: string, mode: 'all' | 'pending' | 'none') => void;
  onUpdateLayer: (layerId: string, patch: Partial<SplitLayer>) => void;
  onDeleteLayer: (layerId: string) => void;
  onAddCustomLayer: (groupId: string, name: string, psdName: string, prompt: string) => void;
  onUpdateGroupCrop: (groupId: string, useLocalCrop: boolean, cropRegion?: CropRegion) => void;
  onUploadLayerPng: (layerId: string, file: File) => void;
  onDownloadLayerPng: (layerId: string) => void;
  onReplaceParentAsset: (parentId: string, file: File) => void;
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  selectedGroup,
  selectedLayer,
  groups,
  layers,
  parents,
  engineMode,
  imageSize,
  useReferenceImage,
  isRunningBatch,
  batchProgressText,
  onEngineModeChange,
  onImageSizeChange,
  onUseReferenceChange,
  onSplitGroup,
  onSplitAllPending,
  onStopBatch,
  onExtractSingleLayer,
  onToggleLayerCheck,
  onCheckAllInGroup,
  onUpdateLayer,
  onDeleteLayer,
  onAddCustomLayer,
  onUpdateGroupCrop,
  onUploadLayerPng,
  onDownloadLayerPng,
  onReplaceParentAsset,
}) => {
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPsdName, setNewPsdName] = useState('');
  const [newPrompt, setNewPrompt] = useState('');
  const layerFileRef = useRef<HTMLInputElement | null>(null);
  const parentFileRef = useRef<HTMLInputElement | null>(null);

  const totalPendingCount = layers.filter((l) => l.status !== 'ready' || !l.imageUrl).length;

  // SINGLE LAYER INSPECTOR
  if (selectedLayer) {
    const parent = parents.find((p) => p.id === selectedLayer.parentAssetId);
    const group = groups.find((g) => g.id === selectedLayer.groupId);

    return (
      <aside className="w-[264px] xl:w-[320px] shrink-0 h-full bg-[#17191E] border-l border-[#262932] flex flex-col overflow-hidden">
        <input
          ref={layerFileRef}
          type="file"
          accept="image/png,image/webp"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onUploadLayerPng(selectedLayer.id, file);
            e.target.value = '';
          }}
        />

        {/* Header */}
        <div className="px-4 py-3.5 border-b border-[#262932] flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[11px] text-[#7E869A] truncate">
              {group ? `${group.orderLabel}. ${group.name}` : '单层属性'}
            </div>
            <h2 className="text-sm font-semibold text-[#ECEEF2] truncate mt-0.5">
              {selectedLayer.name}
            </h2>
          </div>
          <div className="text-xs shrink-0">
            {selectedLayer.status === 'ready' && selectedLayer.imageUrl ? (
              <span className="text-[#34D399] font-medium">已生成</span>
            ) : selectedLayer.status === 'generating' ? (
              <span className="text-[#60A5FA] font-medium">拆分中</span>
            ) : selectedLayer.status === 'error' ? (
              <span className="text-[#F87171] font-medium">失败</span>
            ) : (
              <span className="text-[#8B93A7]">待拆分</span>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
          {/* Preview box */}
          <div className="space-y-2">
            <div className="relative h-44 rounded-lg checkerboard-dark border border-[#2A2F3C] flex items-center justify-center overflow-hidden">
              {selectedLayer.imageUrl ? (
                <img
                  src={selectedLayer.imageUrl}
                  alt={selectedLayer.name}
                  referrerPolicy="no-referrer"
                  className="max-w-full max-h-full object-contain"
                />
              ) : selectedLayer.status === 'generating' ? (
                <div className="flex flex-col items-center gap-2 text-xs text-[#60A5FA]">
                  <Loader2 className="w-5 h-5 animate-spin" />
                  <span>正在调用 Nano Banana 3...</span>
                </div>
              ) : (
                <div className="text-xs text-[#6C7386] text-center px-4">
                  尚未提取此层透明素材，点击下方按钮即可从「{parent?.shortName ?? '父层'}」精准拆分
                </div>
              )}
            </div>

            {selectedLayer.errorMessage && (
              <div className="p-2.5 rounded-md bg-[#2E1A1E] border border-[#7F1D1D] text-xs text-[#FCA5A5] flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#F87171]" />
                <span className="leading-relaxed">{selectedLayer.errorMessage}</span>
              </div>
            )}
          </div>

          {/* Layer identity */}
          <div className="space-y-2.5">
            <div>
              <label className="block text-[11px] text-[#8B93A7] mb-1">中文图层名称</label>
              <input
                type="text"
                value={selectedLayer.name}
                onChange={(e) => onUpdateLayer(selectedLayer.id, { name: e.target.value })}
                className="w-full px-2.5 py-1.5 text-xs bg-[#111215] border border-[#2A2F3C] rounded-md text-[#ECEEF2] focus:outline-none focus:border-[#3B82F6]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#8B93A7] mb-1">PSD / Live2D 导出名</label>
              <input
                type="text"
                value={selectedLayer.psdName}
                onChange={(e) => onUpdateLayer(selectedLayer.id, { psdName: e.target.value })}
                className="w-full px-2.5 py-1.5 text-xs font-mono-tabular bg-[#111215] border border-[#2A2F3C] rounded-md text-[#ECEEF2] focus:outline-none focus:border-[#3B82F6]"
              />
            </div>
          </div>

          {/* Opacity & White matte cleanup */}
          <div className="space-y-3 pt-3 border-t border-[#262932]">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#9BA3B5]">不透明度</span>
              <span className="font-mono-tabular text-[#ECEEF2]">{selectedLayer.opacity}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={selectedLayer.opacity}
              onChange={(e) =>
                onUpdateLayer(selectedLayer.id, { opacity: Number(e.target.value) })
              }
              className="w-full accent-[#3B82F6] cursor-pointer"
            />

            <label className="flex items-center justify-between text-xs text-[#C5CAD6] cursor-pointer pt-1">
              <span>边缘去白底清理（保内部白色）</span>
              <input
                type="checkbox"
                checked={selectedLayer.removeWhiteBg}
                onChange={(e) =>
                  onUpdateLayer(selectedLayer.id, { removeWhiteBg: e.target.checked })
                }
                className="accent-[#3B82F6] w-3.5 h-3.5 cursor-pointer"
              />
            </label>

            {selectedLayer.removeWhiteBg && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-[#8B93A7]">
                  <span>白边容差</span>
                  <span className="font-mono-tabular">{selectedLayer.matteThreshold}</span>
                </div>
                <input
                  type="range"
                  min={8}
                  max={75}
                  value={selectedLayer.matteThreshold}
                  onChange={(e) =>
                    onUpdateLayer(selectedLayer.id, {
                      matteThreshold: Number(e.target.value),
                    })
                  }
                  className="w-full accent-[#3B82F6] cursor-pointer"
                />
              </div>
            )}
          </div>

          {/* Nano Banana 3 Extraction Prompt */}
          <div className="space-y-2.5 pt-3 border-t border-[#262932]">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-[#D5D9E2]">
                Nano Banana 3 拆分与补全指令
              </label>
              <span className="text-[11px] text-[#7E869A]">
                来源：{parent?.shortName ?? '父层'}
              </span>
            </div>
            <textarea
              rows={5}
              value={selectedLayer.prompt}
              onChange={(e) => onUpdateLayer(selectedLayer.id, { prompt: e.target.value })}
              className="w-full p-2.5 text-xs leading-relaxed bg-[#111215] border border-[#2A2F3C] rounded-md text-[#DCE0EA] focus:outline-none focus:border-[#3B82F6] resize-none"
            />
            {/* Quick prompt refinements */}
            <div className="flex flex-wrap gap-1.5">
              {[
                [
                  '+ 强化遮挡补全',
                  ' Seamlessly inpaint all occluded areas behind overlapping parts so Live2D deformation never exposes gaps.',
                ],
                [
                  '+ 清除边缘杂色',
                  ' Strictly remove any stray pixels, halo, or bleed from neighboring parts.',
                ],
                [
                  '+ 保留关节圆角',
                  ' Round off the hidden joint root cleanly with slight overlap margin for smooth rotation.',
                ],
              ].map(([label, snippet]) => (
                <button
                  key={label}
                  type="button"
                  onClick={() =>
                    onUpdateLayer(selectedLayer.id, {
                      prompt: selectedLayer.prompt.includes(snippet.trim())
                        ? selectedLayer.prompt
                        : `${selectedLayer.prompt}${snippet}`,
                    })
                  }
                  className="px-2 py-1 text-[11px] text-[#9BA3B5] hover:text-white bg-[#20232C] hover:bg-[#292E3B] rounded transition-colors"
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Resolution selector */}
            <div className="flex items-center justify-between pt-1">
              <span className="text-xs text-[#9BA3B5]">输出分辨率</span>
              <div className="flex items-center gap-1 p-0.5 bg-[#111215] rounded border border-[#262932]">
                {(['1K', '2K'] as const).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => onImageSizeChange(sz)}
                    className={`px-2.5 py-0.5 text-[11px] font-mono-tabular rounded transition-colors ${
                      imageSize === sz
                        ? 'bg-[#252935] text-white font-medium'
                        : 'text-[#8B93A7] hover:text-white'
                    }`}
                  >
                    {sz}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* File actions */}
          <div className="grid grid-cols-2 gap-2 pt-3 border-t border-[#262932]">
            <button
              type="button"
              onClick={() => layerFileRef.current?.click()}
              className="py-1.5 px-2.5 text-xs text-[#C5CAD6] hover:text-white bg-[#20232C] hover:bg-[#292E3B] rounded-md inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <Upload className="w-3.5 h-3.5" />
              替换 PNG
            </button>
            <button
              type="button"
              onClick={() => onDownloadLayerPng(selectedLayer.id)}
              disabled={!selectedLayer.imageUrl}
              className="py-1.5 px-2.5 text-xs text-[#C5CAD6] hover:text-white bg-[#20232C] hover:bg-[#292E3B] disabled:opacity-40 rounded-md inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              下载透明图
            </button>
          </div>

          <div className="flex items-center justify-between pt-1">
            {selectedLayer.imageUrl ? (
              <button
                type="button"
                onClick={() =>
                  onUpdateLayer(selectedLayer.id, {
                    imageUrl: null,
                    status: 'pending',
                    errorMessage: undefined,
                  })
                }
                className="text-xs text-[#8B93A7] hover:text-[#ECEEF2] inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" />
                清空此层图像
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              onClick={() => onDeleteLayer(selectedLayer.id)}
              className="text-xs text-[#F87171]/80 hover:text-[#F87171] inline-flex items-center gap-1"
            >
              <Trash2 className="w-3 h-3" />
              删除图层
            </button>
          </div>
        </div>

        {/* Sticky bottom CTA */}
        <div className="p-4 border-t border-[#262932] bg-[#14161B]">
          <button
            type="button"
            disabled={selectedLayer.status === 'generating' || isRunningBatch}
            onClick={() => onExtractSingleLayer(selectedLayer.id)}
            className="w-full py-2.5 px-4 rounded-md bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors"
          >
            {selectedLayer.status === 'generating' ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                正在调用 Nano Banana 3...
              </>
            ) : (
              <>
                <Wand2 className="w-4 h-4" />
                {selectedLayer.imageUrl ? '重新生成此透明图层' : '生成此透明图层'}
              </>
            )}
          </button>
        </div>
      </aside>
    );
  }

  // GROUP RECURSIVE SPLITTER INSPECTOR
  const activeGroup = selectedGroup ?? groups[0];
  const groupLayers = layers.filter((l) => l.groupId === activeGroup.id);
  const checkedLayers = groupLayers.filter((l) => l.checkedForSplit);
  const parent = parents.find((p) => p.id === activeGroup.parentAssetId);
  const canUseBatchMode = checkedLayers.length >= 2 && checkedLayers.length <= 6;

  return (
    <aside className="w-[264px] xl:w-[320px] shrink-0 h-full bg-[#17191E] border-l border-[#262932] flex flex-col overflow-hidden">
      <input
        ref={parentFileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file && parent) onReplaceParentAsset(parent.id, file);
          e.target.value = '';
        }}
      />

      {/* Group header */}
      <div className="px-4 py-3.5 border-b border-[#262932]">
        <div className="text-[11px] font-mono-tabular text-[#7E869A]">
          分组 {activeGroup.orderLabel} · {activeGroup.psdFolderName}
        </div>
        <h2 className="text-sm font-semibold text-[#ECEEF2] mt-0.5">{activeGroup.name}</h2>
        <p className="text-xs text-[#8B93A7] mt-1 leading-relaxed">{activeGroup.description}</p>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
        {/* Linked parent source */}
        {parent && (
          <div className="flex items-center gap-3 p-2.5 rounded-lg bg-[#121419] border border-[#262932]">
            <img
              src={parent.imageUrl}
              alt={parent.name}
              referrerPolicy="no-referrer"
              className="w-12 h-16 object-contain rounded bg-white shrink-0"
            />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium text-[#ECEEF2] truncate">{parent.name}</div>
              <div className="text-[11px] text-[#7E869A] mt-0.5 line-clamp-2 leading-snug">
                {parent.notes}
              </div>
            </div>
            <button
              type="button"
              onClick={() => parentFileRef.current?.click()}
              title="替换此父层图片"
              className="p-1.5 rounded text-[#8B93A7] hover:text-white hover:bg-[#252935] shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Nano Banana 3 settings */}
        <div className="space-y-3">
          <div className="text-xs font-medium text-[#D5D9E2]">Nano Banana 3 拆分引擎</div>

          <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#111215] rounded-md border border-[#262932]">
            <button
              type="button"
              onClick={() => onEngineModeChange('precise')}
              className={`py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                engineMode === 'precise'
                  ? 'bg-[#252935] text-white'
                  : 'text-[#8B93A7] hover:text-[#D5D9E2]'
              }`}
            >
              逐层精准透明
            </button>
            <button
              type="button"
              onClick={() => onEngineModeChange('batch')}
              className={`py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                engineMode === 'batch'
                  ? 'bg-[#252935] text-white'
                  : 'text-[#8B93A7] hover:text-[#D5D9E2]'
              }`}
            >
              单次多图 (2–6层)
            </button>
          </div>

          <p className="text-[11px] text-[#7E869A] leading-relaxed">
            {engineMode === 'precise'
              ? '对每个勾选零件单独请求原生透明 RGBA PNG 与遮挡补全，Live2D 五官/发丝精度最高。'
              : canUseBatchMode
              ? `单次调用原生多图层光栅分解，一次性拆出选中的 ${checkedLayers.length} 个对齐图层。`
              : '单次批量模式需勾选 2–6 个图层（超过 6 层将自动分批执行）。'}
          </p>

          <div className="flex items-center justify-between">
            <span className="text-xs text-[#9BA3B5]">目标清晰度</span>
            <div className="flex items-center gap-1 p-0.5 bg-[#111215] rounded border border-[#262932]">
              {(['1K', '2K'] as const).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => onImageSizeChange(sz)}
                  className={`px-2.5 py-0.5 text-[11px] font-mono-tabular rounded transition-colors ${
                    imageSize === sz
                      ? 'bg-[#252935] text-white font-medium'
                      : 'text-[#8B93A7] hover:text-white'
                  }`}
                >
                  {sz}
                </button>
              ))}
            </div>
          </div>

          <label className="flex items-center justify-between text-xs text-[#C5CAD6] cursor-pointer">
            <span>附带原图作色彩与遮挡参考</span>
            <input
              type="checkbox"
              checked={useReferenceImage}
              onChange={(e) => onUseReferenceChange(e.target.checked)}
              className="accent-[#3B82F6] w-3.5 h-3.5 cursor-pointer"
            />
          </label>
        </div>

        {/* Local 1:1 HD Crop settings (for Face or optional on any group) */}
        <div className="space-y-2.5 pt-3 border-t border-[#262932]">
          <label className="flex items-center justify-between text-xs text-[#D5D9E2] cursor-pointer">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <ScanFace className="w-3.5 h-3.5 text-[#60A5FA]" />
              局部 1:1 高清裁切拆分
            </span>
            <input
              type="checkbox"
              checked={Boolean(activeGroup.useLocalCrop)}
              onChange={(e) =>
                onUpdateGroupCrop(
                  activeGroup.id,
                  e.target.checked,
                  activeGroup.cropRegion ?? DEFAULT_FACE_CROP
                )
              }
              className="accent-[#3B82F6] w-3.5 h-3.5 cursor-pointer"
            />
          </label>

          {activeGroup.useLocalCrop && activeGroup.cropRegion && (
            <div className="space-y-2 pt-1 text-[11px] text-[#8B93A7]">
              <div className="flex items-center justify-between">
                <span>水平位置 X</span>
                <span className="font-mono-tabular">
                  {Math.round(activeGroup.cropRegion.x * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={70}
                value={Math.round(activeGroup.cropRegion.x * 100)}
                onChange={(e) => {
                  const nextX = Number(e.target.value) / 100;
                  onUpdateGroupCrop(activeGroup.id, true, {
                    ...activeGroup.cropRegion!,
                    x: Math.min(1 - activeGroup.cropRegion!.w, nextX),
                  });
                }}
                className="w-full accent-[#3B82F6] cursor-pointer"
              />

              <div className="flex items-center justify-between">
                <span>垂直位置 Y</span>
                <span className="font-mono-tabular">
                  {Math.round(activeGroup.cropRegion.y * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={75}
                value={Math.round(activeGroup.cropRegion.y * 100)}
                onChange={(e) => {
                  const nextY = Number(e.target.value) / 100;
                  onUpdateGroupCrop(activeGroup.id, true, {
                    ...activeGroup.cropRegion!,
                    y: Math.min(1 - activeGroup.cropRegion!.h, nextY),
                  });
                }}
                className="w-full accent-[#3B82F6] cursor-pointer"
              />

              <div className="flex items-center justify-between">
                <span>裁切框尺寸 (保持 1:1 像素比)</span>
                <span className="font-mono-tabular">
                  {Math.round(activeGroup.cropRegion.w * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={18}
                max={54}
                value={Math.round(activeGroup.cropRegion.w * 100)}
                onChange={(e) => {
                  const w = Number(e.target.value) / 100;
                  // 2:3 canvas => pixel-square height ratio is w * (2/3)
                  const h = Number((w * (2 / 3)).toFixed(4));
                  onUpdateGroupCrop(activeGroup.id, true, {
                    x: Math.min(1 - w, activeGroup.cropRegion!.x),
                    y: Math.min(1 - h, activeGroup.cropRegion!.y),
                    w,
                    h,
                  });
                }}
                className="w-full accent-[#3B82F6] cursor-pointer"
              />

              <button
                type="button"
                onClick={() => onUpdateGroupCrop(activeGroup.id, true, DEFAULT_FACE_CROP)}
                className="text-[11px] text-[#60A5FA] hover:underline"
              >
                重置为默认头部区域
              </button>
            </div>
          )}
        </div>

        {/* Sub-layers checklist */}
        <div className="space-y-2 pt-3 border-t border-[#262932]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#D5D9E2]">
              子图层清单 ({checkedLayers.length}/{groupLayers.length})
            </span>
            <div className="flex items-center gap-2 text-[11px] text-[#8B93A7]">
              <button
                type="button"
                onClick={() => onCheckAllInGroup(activeGroup.id, 'all')}
                className="hover:text-white"
              >
                全选
              </button>
              <button
                type="button"
                onClick={() => onCheckAllInGroup(activeGroup.id, 'pending')}
                className="hover:text-white"
              >
                仅待拆
              </button>
              <button
                type="button"
                onClick={() => onCheckAllInGroup(activeGroup.id, 'none')}
                className="hover:text-white"
              >
                清空
              </button>
            </div>
          </div>

          <div className="space-y-1">
            {groupLayers.map((layer) => (
              <div
                key={layer.id}
                className="flex items-center gap-2 px-2 py-1.5 rounded bg-[#13151A] border border-[#232732]"
              >
                <input
                  type="checkbox"
                  checked={layer.checkedForSplit}
                  onChange={() => onToggleLayerCheck(layer.id)}
                  className="accent-[#3B82F6] w-3.5 h-3.5 shrink-0 cursor-pointer"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-xs text-[#DCE0EA] truncate">{layer.name}</div>
                  {layer.errorMessage && (
                    <div className="text-[10px] text-[#F87171] truncate">
                      {layer.errorMessage}
                    </div>
                  )}
                </div>

                {layer.status === 'generating' ? (
                  <Loader2 className="w-3.5 h-3.5 text-[#60A5FA] animate-spin shrink-0" />
                ) : layer.status === 'ready' && layer.imageUrl ? (
                  <Check className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                ) : layer.status === 'error' ? (
                  <AlertCircle className="w-3.5 h-3.5 text-[#F87171] shrink-0" />
                ) : null}

                <button
                  type="button"
                  disabled={layer.status === 'generating' || isRunningBatch}
                  onClick={() => onExtractSingleLayer(layer.id)}
                  title="单独拆分此层"
                  className="p-1 text-[#8B93A7] hover:text-[#60A5FA] disabled:opacity-40 rounded"
                >
                  <RefreshCw className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>

          {/* Add custom sub-layer */}
          {!showAddForm ? (
            <button
              type="button"
              onClick={() => setShowAddForm(true)}
              className="w-full py-1.5 text-xs text-[#8B93A7] hover:text-white border border-dashed border-[#2E3342] hover:border-[#464E66] rounded-md inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              新增自定义 Live2D 子图层
            </button>
          ) : (
            <div className="p-2.5 rounded-md bg-[#121419] border border-[#2D3342] space-y-2">
              <input
                type="text"
                placeholder="图层中文名（如：左眼泪滴、张口口腔）"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="w-full px-2 py-1 text-xs bg-[#181B22] border border-[#2A2F3C] rounded text-white focus:outline-none focus:border-[#3B82F6]"
              />
              <input
                type="text"
                placeholder="PSD 英文名（可选，如 Tear_L）"
                value={newPsdName}
                onChange={(e) => setNewPsdName(e.target.value)}
                className="w-full px-2 py-1 text-xs font-mono-tabular bg-[#181B22] border border-[#2A2F3C] rounded text-white focus:outline-none focus:border-[#3B82F6]"
              />
              <textarea
                rows={2}
                placeholder="描述要提取的零件及遮挡补全要求..."
                value={newPrompt}
                onChange={(e) => setNewPrompt(e.target.value)}
                className="w-full px-2 py-1 text-xs bg-[#181B22] border border-[#2A2F3C] rounded text-white focus:outline-none focus:border-[#3B82F6] resize-none"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="px-2.5 py-1 text-xs text-[#8B93A7] hover:text-white"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!newName.trim()) return;
                    onAddCustomLayer(
                      activeGroup.id,
                      newName.trim(),
                      newPsdName.trim() || newName.trim().replace(/\s+/g, '_'),
                      newPrompt.trim() || `Extract ONLY ${newName.trim()} onto a clean transparent RGBA background.`
                    );
                    setNewName('');
                    setNewPsdName('');
                    setNewPrompt('');
                    setShowAddForm(false);
                  }}
                  className="px-3 py-1 text-xs bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded font-medium"
                >
                  添加
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Sticky bottom action footer */}
      <div className="p-4 border-t border-[#262932] bg-[#14161B] space-y-2">
        {batchProgressText && (
          <div className="text-[11px] text-[#93C5FD] flex items-center gap-2 pb-1">
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            <span className="truncate">{batchProgressText}</span>
          </div>
        )}

        {isRunningBatch ? (
          <button
            type="button"
            onClick={onStopBatch}
            className="w-full py-2.5 px-4 rounded-md bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
            停止当前拆分队列
          </button>
        ) : (
          <>
            <button
              type="button"
              disabled={checkedLayers.length === 0}
              onClick={() => onSplitGroup(activeGroup.id)}
              className="w-full py-2.5 px-4 rounded-md bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-45 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              拆分当前分组 ({checkedLayers.length} 层)
            </button>

            <button
              type="button"
              disabled={totalPendingCount === 0}
              onClick={onSplitAllPending}
              className="w-full py-2 px-4 rounded-md bg-[#20242F] hover:bg-[#2A303E] disabled:opacity-40 text-[#D5D9E2] text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors"
            >
              一键队列拆分全部待拆图层 ({totalPendingCount} 层)
            </button>
          </>
        )}
      </div>
    </aside>
  );
};
