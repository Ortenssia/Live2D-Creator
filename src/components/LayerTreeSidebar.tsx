import React, { useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Folder,
  FolderOpen,
  Image as ImageIcon,
  Layers,
  Loader2,
  Plus,
  Upload,
  AlertCircle,
  Check,
  Crosshair,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';
import type { LayerGroup, ParentAsset, SplitLayer } from '../types';

interface LayerTreeSidebarProps {
  groups: LayerGroup[];
  layers: SplitLayer[];
  parents: ParentAsset[];
  originalImageUrl: string;
  selectedGroupId: string | null;
  selectedLayerId: string | null;
  soloLayerId: string | null;
  showParentFallback: boolean;
  onToggleParentFallback: () => void;
  onSelectGroup: (groupId: string) => void;
  onSelectLayer: (layerId: string) => void;
  onToggleGroupExpand: (groupId: string) => void;
  onToggleGroupVisible: (groupId: string) => void;
  onToggleLayerVisible: (layerId: string) => void;
  onToggleSoloLayer: (layerId: string) => void;
  onMoveLayerOrder: (layerId: string, direction: 'up' | 'down') => void;
  onReplaceParentAsset: (parentId: string, file: File) => void;
  onReplaceOriginalImage: (file: File) => void;
  onQuickAddLayer: (groupId: string) => void;
}

export const LayerTreeSidebar: React.FC<LayerTreeSidebarProps> = ({
  groups,
  layers,
  parents,
  originalImageUrl,
  selectedGroupId,
  selectedLayerId,
  soloLayerId,
  showParentFallback,
  onToggleParentFallback,
  onSelectGroup,
  onSelectLayer,
  onToggleGroupExpand,
  onToggleGroupVisible,
  onToggleLayerVisible,
  onToggleSoloLayer,
  onMoveLayerOrder,
  onReplaceParentAsset,
  onReplaceOriginalImage,
  onQuickAddLayer,
}) => {
  const [filter, setFilter] = useState<'all' | 'ready' | 'pending'>('all');
  const [parentsOpen, setParentsOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingUploadTarget, setPendingUploadTarget] = useState<string | null>(null);

  const stats = useMemo(() => {
    const total = layers.length;
    const ready = layers.filter((l) => l.status === 'ready' && l.imageUrl).length;
    const generating = layers.filter((l) => l.status === 'generating').length;
    return { total, ready, generating };
  }, [layers]);

  const handleUploadTrigger = (targetId: string) => {
    setPendingUploadTarget(targetId);
    fileInputRef.current?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !pendingUploadTarget) return;
    if (pendingUploadTarget === '__original__') {
      onReplaceOriginalImage(file);
    } else {
      onReplaceParentAsset(pendingUploadTarget, file);
    }
    e.target.value = '';
    setPendingUploadTarget(null);
  };

  return (
    <aside className="w-[236px] xl:w-[276px] shrink-0 h-full bg-[#17191E] border-r border-[#262932] flex flex-col select-none">
      {/* Hidden upload input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={handleFileChange}
      />

      {/* Header & progress summary */}
      <div className="px-4 pt-3.5 pb-3 border-b border-[#262932] space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-[#ECEEF2]">
            <Layers className="w-4 h-4 text-[#8B93A7]" />
            <span>Live2D 图层树</span>
          </div>
          <span className="text-xs font-mono-tabular text-[#8B93A7]">
            {stats.ready} / {stats.total} 层
          </span>
        </div>

        {/* Clean thin progress bar */}
        <div className="h-1.5 w-full bg-[#242731] rounded-full overflow-hidden">
          <div
            className="h-full bg-[#3B82F6] transition-all duration-300"
            style={{ width: `${stats.total > 0 ? (stats.ready / stats.total) * 100 : 0}%` }}
          />
        </div>

        {/* Filter segmented control */}
        <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#111215] rounded-md border border-[#262932]">
          {([
            ['all', '全部'],
            ['ready', '已生成'],
            ['pending', '待拆分'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                filter === key
                  ? 'bg-[#252935] text-white'
                  : 'text-[#8B93A7] hover:text-[#D5D9E2]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Parent fallback preview toggle */}
        <label className="flex items-center justify-between text-xs text-[#9BA3B5] cursor-pointer pt-0.5">
          <span>未拆分组显示父层预览</span>
          <input
            type="checkbox"
            checked={showParentFallback}
            onChange={onToggleParentFallback}
            className="accent-[#3B82F6] w-3.5 h-3.5 rounded cursor-pointer"
          />
        </label>
      </div>

      {/* Layer Tree list */}
      <div className="flex-1 overflow-y-auto px-2 py-2 space-y-1">
        {groups.map((group) => {
          const allGroupLayers = layers.filter((l) => l.groupId === group.id);
          const readyCount = allGroupLayers.filter((l) => l.status === 'ready' && l.imageUrl).length;
          const generatingCount = allGroupLayers.filter((l) => l.status === 'generating').length;

          const visibleGroupLayers = allGroupLayers.filter((l) => {
            if (filter === 'ready') return l.status === 'ready' && Boolean(l.imageUrl);
            if (filter === 'pending') return l.status !== 'ready' || !l.imageUrl;
            return true;
          });

          if (filter !== 'all' && visibleGroupLayers.length === 0) {
            return null;
          }

          const isGroupSelected = selectedGroupId === group.id && !selectedLayerId;

          return (
            <div key={group.id} className="space-y-0.5">
              {/* Group row */}
              <div
                onClick={() => onSelectGroup(group.id)}
                className={`group flex items-center gap-1.5 px-2 py-1.5 rounded-md cursor-pointer transition-colors ${
                  isGroupSelected
                    ? 'bg-[#24324B] text-white'
                    : 'text-[#D5D9E2] hover:bg-[#20232C]'
                }`}
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleGroupExpand(group.id);
                  }}
                  className="p-0.5 text-[#7E869A] hover:text-white shrink-0"
                  aria-label="展开或折叠分组"
                >
                  {group.expanded ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                </button>

                {group.expanded ? (
                  <FolderOpen className="w-3.5 h-3.5 text-[#7AA6F8] shrink-0" />
                ) : (
                  <Folder className="w-3.5 h-3.5 text-[#7E869A] shrink-0" />
                )}

                <span className="text-[11px] font-mono-tabular text-[#7E869A] shrink-0">
                  {group.orderLabel}
                </span>

                <span className="text-xs font-medium truncate flex-1">{group.name}</span>

                {generatingCount > 0 ? (
                  <Loader2 className="w-3.5 h-3.5 text-[#60A5FA] animate-spin shrink-0" />
                ) : (
                  <span
                    className={`text-[11px] font-mono-tabular shrink-0 ${
                      readyCount === allGroupLayers.length && allGroupLayers.length > 0
                        ? 'text-[#34D399]'
                        : 'text-[#7E869A]'
                    }`}
                  >
                    {readyCount}/{allGroupLayers.length}
                  </span>
                )}

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onQuickAddLayer(group.id);
                  }}
                  title="在此分组新增子图层"
                  className="opacity-0 group-hover:opacity-100 p-0.5 text-[#8B93A7] hover:text-white transition-opacity shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleGroupVisible(group.id);
                  }}
                  title={group.visible ? '隐藏分组' : '显示分组'}
                  className={`p-0.5 transition-colors shrink-0 ${
                    group.visible
                      ? 'text-[#8B93A7] hover:text-white'
                      : 'text-[#4B5162] hover:text-[#8B93A7]'
                  }`}
                >
                  {group.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                </button>
              </div>

              {/* Child layers */}
              {group.expanded && (
                <div className="pl-4 space-y-0.5">
                  {visibleGroupLayers.map((layer, idx) => {
                    const isSelected = selectedLayerId === layer.id;
                    const isSolo = soloLayerId === layer.id;
                    const isReady = layer.status === 'ready' && Boolean(layer.imageUrl);

                    return (
                      <div
                        key={layer.id}
                        onClick={() => onSelectLayer(layer.id)}
                        className={`group/layer flex items-center gap-2 px-2 py-1.5 rounded-md cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-[#24324B] text-white'
                            : 'text-[#C5CAD6] hover:bg-[#1E212A]'
                        }`}
                      >
                        {/* Thumbnail */}
                        <div className="w-6 h-6 rounded checkerboard-sm border border-[#2D3240] overflow-hidden shrink-0 flex items-center justify-center">
                          {layer.imageUrl ? (
                            <img
                              src={layer.imageUrl}
                              alt={layer.name}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-contain"
                            />
                          ) : layer.status === 'generating' ? (
                            <Loader2 className="w-3 h-3 text-[#60A5FA] animate-spin" />
                          ) : layer.status === 'error' ? (
                            <AlertCircle className="w-3 h-3 text-[#F87171]" />
                          ) : (
                            <span className="w-1.5 h-1.5 rounded-full bg-[#3A3F4E]" />
                          )}
                        </div>

                        {/* Layer name & quiet status */}
                        <div className="min-w-0 flex-1">
                          <div className="text-xs leading-tight truncate">{layer.name}</div>
                          <div className="text-[10px] text-[#7E869A] flex items-center gap-1.5 truncate mt-0.5">
                            {layer.status === 'generating' && (
                              <span className="text-[#60A5FA]">拆分中</span>
                            )}
                            {isReady && (
                              <span className="text-[#34D399] inline-flex items-center gap-0.5">
                                <Check className="w-2.5 h-2.5" />
                                已生成
                              </span>
                            )}
                            {layer.status === 'error' && (
                              <span className="text-[#F87171]">失败</span>
                            )}
                            {layer.status === 'pending' && <span>待拆分</span>}
                            {layer.hint && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{layer.hint}</span>
                              </>
                            )}
                          </div>
                        </div>

                        {/* Hover reorder + solo + visibility */}
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onMoveLayerOrder(layer.id, 'up');
                            }}
                            disabled={idx === 0}
                            title="上移一层"
                            className="opacity-0 group-hover/layer:opacity-100 disabled:opacity-0 p-0.5 text-[#7E869A] hover:text-white transition-opacity"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onMoveLayerOrder(layer.id, 'down');
                            }}
                            disabled={idx === visibleGroupLayers.length - 1}
                            title="下移一层"
                            className="opacity-0 group-hover/layer:opacity-100 disabled:opacity-0 p-0.5 text-[#7E869A] hover:text-white transition-opacity"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleSoloLayer(layer.id);
                            }}
                            title={isSolo ? '取消独显' : '仅显示此层'}
                            className={`p-0.5 transition-colors ${
                              isSolo
                                ? 'text-[#60A5FA]'
                                : 'opacity-0 group-hover/layer:opacity-100 text-[#7E869A] hover:text-white'
                            }`}
                          >
                            <Crosshair className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleLayerVisible(layer.id);
                            }}
                            title={layer.visible ? '隐藏图层' : '显示图层'}
                            className={`p-0.5 transition-colors ${
                              layer.visible
                                ? 'text-[#8B93A7] hover:text-white'
                                : 'text-[#4B5162] hover:text-[#8B93A7]'
                            }`}
                          >
                            {layer.visible ? (
                              <Eye className="w-3.5 h-3.5" />
                            ) : (
                              <EyeOff className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Collapsible imported parent assets shelf */}
      <div className="border-t border-[#262932] bg-[#14161B]">
        <button
          type="button"
          onClick={() => setParentsOpen((prev) => !prev)}
          className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-medium text-[#C5CAD6] hover:text-white transition-colors"
        >
          <span className="flex items-center gap-2">
            <ImageIcon className="w-3.5 h-3.5 text-[#8B93A7]" />
            <span>已导入父层与原图 ({parents.length + 1})</span>
          </span>
          {parentsOpen ? (
            <ChevronDown className="w-3.5 h-3.5 text-[#7E869A]" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-[#7E869A]" />
          )}
        </button>

        {parentsOpen && (
          <div className="max-h-56 overflow-y-auto px-3 pb-3 space-y-1.5">
            {/* Original character */}
            <div className="flex items-center gap-2.5 p-1.5 rounded bg-[#1B1E26] border border-[#272B36]">
              <img
                src={originalImageUrl}
                alt="原始立绘"
                referrerPolicy="no-referrer"
                className="w-8 h-10 object-contain rounded bg-white shrink-0"
              />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium text-[#ECEEF2] truncate">原始立绘参考</div>
                <div className="text-[10px] text-[#7E869A] font-mono-tabular">1024 × 1536 · 2:3</div>
              </div>
              <button
                type="button"
                onClick={() => handleUploadTrigger('__original__')}
                title="替换原图"
                className="p-1.5 text-[#8B93A7] hover:text-white hover:bg-[#272B36] rounded transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
              </button>
            </div>

            {parents.map((parent) => (
              <div
                key={parent.id}
                className="flex items-center gap-2.5 p-1.5 rounded bg-[#181B22] border border-[#242833]"
              >
                <img
                  src={parent.imageUrl}
                  alt={parent.name}
                  referrerPolicy="no-referrer"
                  className="w-8 h-10 object-contain rounded bg-white shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-xs text-[#D5D9E2] truncate">{parent.name}</div>
                  <div className="text-[10px] text-[#7E869A] truncate">1664 × 2496</div>
                </div>
                <button
                  type="button"
                  onClick={() => handleUploadTrigger(parent.id)}
                  title={`替换 ${parent.shortName}`}
                  className="p-1.5 text-[#8B93A7] hover:text-white hover:bg-[#272B36] rounded transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
};
