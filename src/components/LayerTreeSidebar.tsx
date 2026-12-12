import React, { useRef } from "react";
import {
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  FolderPlus,
  ImagePlus,
  Layers,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  ArrowUp,
  ArrowDown,
  CheckCircle2,
  AlertCircle,
  PackageOpen,
  SmilePlus,
} from "lucide-react";
import type { LayerGroup, SplitLayer } from "../types";

interface LayerTreeSidebarProps {
  width?: number;
  sourceImageUrl: string | null;
  groups: LayerGroup[];
  layers: SplitLayer[];
  selectedLayerId: string | null;
  planning: boolean;
  busy: boolean;
  onUploadSourceImage: (file: File) => void;
  onBatchImportPngs: (files: FileList) => void;
  onImportAvatarZip?: (file: File) => void;
  onAddExpressionVariants?: () => void;
  onPlanLayers: () => void;
  onLoadTemplate: () => void;
  onAddGroup: () => void;
  onDeleteGroup: (groupId: string) => void;
  onMoveGroup: (groupId: string, dir: -1 | 1) => void;
  onToggleGroupExpand: (groupId: string) => void;
  onExpandAllGroups?: (expanded: boolean) => void;
  onToggleGroupVisible: (groupId: string) => void;
  onAddLayer: (groupId: string) => void;
  onSelectLayer: (layerId: string) => void;
  onToggleLayerVisible: (layerId: string) => void;
  onToggleLayerChecked: (layerId: string) => void;
  onDeleteLayer: (layerId: string) => void;
  onMoveLayer: (layerId: string, dir: -1 | 1) => void;
  onUploadLayerImage: (layerId: string, file: File) => void;
  onSplitGroup: (groupId: string) => void;
}

export const LayerTreeSidebar: React.FC<LayerTreeSidebarProps> = ({
  width = 300,
  sourceImageUrl,
  groups,
  layers,
  selectedLayerId,
  planning,
  busy,
  onUploadSourceImage,
  onBatchImportPngs,
  onImportAvatarZip,
  onAddExpressionVariants,
  onPlanLayers,
  onLoadTemplate,
  onAddGroup,
  onDeleteGroup,
  onMoveGroup,
  onToggleGroupExpand,
  onExpandAllGroups,
  onToggleGroupVisible,
  onAddLayer,
  onSelectLayer,
  onToggleLayerVisible,
  onToggleLayerChecked,
  onDeleteLayer,
  onMoveLayer,
  onUploadLayerImage,
  onSplitGroup,
}) => {
  const sourceInputRef = useRef<HTMLInputElement | null>(null);
  const batchPngInputRef = useRef<HTMLInputElement | null>(null);
  const avatarZipInputRef = useRef<HTMLInputElement | null>(null);
  const doneCount = layers.filter((l) => Boolean(l.imageUrl)).length;

  return (
    <aside
      style={{ width }}
      className="shrink-0 h-full min-h-0 flex flex-col border-r border-[#C4A265]/45 parchment-surface text-[#2A2233]"
    >
      {/* Source illustration & planning controls */}
      <div className="p-3 border-b border-[#C4A265]/35 flex flex-col gap-2 bg-[#FBF8F2]/65">
        <input
          ref={sourceInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) onUploadSourceImage(f);
          }}
          className="hidden"
        />
        <input
          ref={batchPngInputRef}
          type="file"
          multiple
          accept="image/png,image/webp"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onBatchImportPngs(e.target.files);
            }
            e.target.value = "";
          }}
          className="hidden"
        />
        <input
          ref={avatarZipInputRef}
          type="file"
          accept=".zip,application/zip"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f && onImportAvatarZip) onImportAvatarZip(f);
          }}
          className="hidden"
        />

        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => sourceInputRef.current?.click()}
            className="flex-1 flex items-center justify-center gap-1.5 rounded-xl border border-[#C4A265]/55 bg-[#FBF8F2] px-2.5 py-2 text-xs font-semibold hover:bg-[#EFE7D8] transition-colors"
          >
            <ImagePlus className="w-3.5 h-3.5 text-[#9C7A3F]" />
            {sourceImageUrl ? "更换原图" : "上传立绘原图"}
          </button>
          <button
            type="button"
            onClick={() => batchPngInputRef.current?.click()}
            disabled={busy}
            title="一次多选导入多张已拆好的透明 PNG 到图层树"
            className="flex items-center justify-center gap-1 rounded-xl border border-[#C4A265]/50 bg-[#FBF8F2] px-2 py-2 text-[11px] font-semibold hover:bg-[#EFE7D8]"
          >
            <Upload className="w-3.5 h-3.5 text-[#9C7A3F]" />
            PNG
          </button>
          {onImportAvatarZip && (
            <button
              type="button"
              onClick={() => avatarZipInputRef.current?.click()}
              disabled={busy}
              title="导入已有 .elaina-avatar.zip 装扮包继续精修或补齐表情差分"
              className="flex items-center justify-center gap-1 rounded-xl border border-[#C4A265]/50 bg-[#FBF8F2] px-2 py-2 text-[11px] font-semibold hover:bg-[#EFE7D8]"
            >
              <PackageOpen className="w-3.5 h-3.5 text-[#9C7A3F]" />
              导入包
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onPlanLayers}
          disabled={!sourceImageUrl || planning || busy}
          title="调用视觉模型分析当前立绘并动态生成专属拆层方案"
          className="w-full flex items-center justify-center gap-1.5 rounded-xl bg-[#2A2233] text-[#F5F0E8] px-2.5 py-2 text-xs font-semibold hover:bg-[#3B3048] disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
        >
          {planning ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C4A265]" />
          ) : (
            <Sparkles className="w-3.5 h-3.5 text-[#C4A265]" />
          )}
          {planning ? "AI 规划图层中..." : "AI 看图自动规划图层"}
        </button>

        <div className="flex items-center justify-between gap-1.5">
          <button
            type="button"
            onClick={onLoadTemplate}
            disabled={busy}
            className="flex-1 rounded-lg border border-[#C4A265]/40 bg-[#FBF8F2]/70 px-2 py-1.5 text-[11px] text-[#5C4E46] hover:bg-[#EFE7D8] disabled:opacity-45"
          >
            标准模板
          </button>
          {onAddExpressionVariants && (
            <button
              type="button"
              onClick={onAddExpressionVariants}
              disabled={busy}
              title="一键添加 8 个说话口型 + 4 组对称眼部表情差分分组（默认仅勾选差分层以便批量生成）"
              className="flex items-center justify-center gap-1 rounded-lg border border-[#9C7A3F]/55 bg-[#C4A265]/18 px-2 py-1.5 text-[11px] font-semibold text-[#2A2233] hover:bg-[#C4A265]/30 disabled:opacity-45"
            >
              <SmilePlus className="w-3 h-3 text-[#7A5922]" />
              补齐表情差分
            </button>
          )}
          <button
            type="button"
            onClick={onAddGroup}
            disabled={busy}
            className="flex items-center gap-1 rounded-lg border border-[#C4A265]/40 bg-[#FBF8F2]/70 px-2.5 py-1.5 text-[11px] font-medium text-[#5C4E46] hover:bg-[#EFE7D8]"
          >
            <FolderPlus className="w-3.5 h-3.5 text-[#9C7A3F]" />
            新增分组
          </button>
        </div>

        <div className="flex items-center justify-between text-[10px] text-[#6C5F58] px-0.5">
          <span className="flex items-center gap-1">
            <Layers className="w-3 h-3 text-[#9C7A3F]" />
            图层树（上层在前 · 下层在后）
          </span>
          <div className="flex items-center gap-2">
            {onExpandAllGroups && groups.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const anyCollapsed = groups.some((g) => !g.expanded);
                  onExpandAllGroups(anyCollapsed);
                }}
                className="text-[10px] text-[#9C7A3F] hover:underline"
              >
                {groups.some((g) => !g.expanded) ? "全部展开" : "全部折叠"}
              </button>
            )}
            <span className="font-semibold text-[#9C7A3F]">
              {doneCount} / {layers.length} 就绪
            </span>
          </div>
        </div>
      </div>

      {/* Group & Layer Tree — block flow + space-y-2 prevents flex-shrink squishing */}
      <div className="flex-1 min-h-0 overflow-y-auto atelier-scroll p-2 space-y-2">
        {groups.length === 0 ? (
          <div className="flex flex-col items-center justify-center text-center py-12 px-4 gap-2 text-[#6C5F58]">
            <Layers className="w-7 h-7 text-[#C4A265]/60" />
            <div className="text-xs font-semibold text-[#2A2233]">尚无图层方案</div>
            <p className="text-[11px] leading-relaxed">
              上传立绘后点击「AI 看图规划」自动按服饰拆解，或点击「载入标准基础模板」手动增删部件。
            </p>
          </div>
        ) : (
          groups.map((group, gIdx) => {
            const groupLayers = layers.filter((l) => l.groupId === group.id);
            const groupDone = groupLayers.filter((l) => Boolean(l.imageUrl)).length;

            return (
              <div
                key={group.id}
                className="shrink-0 rounded-xl border border-[#C4A265]/38 bg-[#FBF8F2]/80 overflow-hidden shadow-[0_1px_2px_rgba(42,34,51,0.04)]"
              >
                {/* Group Header */}
                <div className="flex items-center gap-1 px-2 py-2 bg-[#EFE7D8]/65 border-b border-[#C4A265]/25">
                  <button
                    type="button"
                    onClick={() => onToggleGroupExpand(group.id)}
                    className="p-0.5 text-[#6C5F58] hover:text-[#2A2233]"
                  >
                    {group.expanded ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleGroupVisible(group.id)}
                    className="p-0.5 text-[#6C5F58] hover:text-[#2A2233]"
                    title="显示/隐藏整组"
                  >
                    {group.visible ? (
                      <Eye className="w-3.5 h-3.5 text-[#9C7A3F]" />
                    ) : (
                      <EyeOff className="w-3.5 h-3.5 opacity-45" />
                    )}
                  </button>

                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-bold truncate">{group.name}</div>
                    <div className="text-[10px] text-[#6C5F58] truncate">
                      {groupDone}/{groupLayers.length} 层 · {group.psdFolderName}
                    </div>
                  </div>

                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => onMoveGroup(group.id, -1)}
                      disabled={gIdx === 0}
                      title="上移分组（Z 轴靠前）"
                      className="p-1 rounded hover:bg-[#C4A265]/20 disabled:opacity-25"
                    >
                      <ArrowUp className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onMoveGroup(group.id, 1)}
                      disabled={gIdx === groups.length - 1}
                      title="下移分组（Z 轴靠后）"
                      className="p-1 rounded hover:bg-[#C4A265]/20 disabled:opacity-25"
                    >
                      <ArrowDown className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onSplitGroup(group.id)}
                      disabled={!sourceImageUrl || busy || groupLayers.length === 0}
                      title="拆分本组已勾选图层"
                      className="p-1 rounded text-[#9C7A3F] hover:bg-[#C4A265]/20 disabled:opacity-30"
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onAddLayer(group.id)}
                      title="在此分组添加图层"
                      className="p-1 rounded hover:bg-[#C4A265]/20 text-[#4A6B44]"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteGroup(group.id)}
                      title="删除此分组"
                      className="p-1 rounded hover:bg-[#9A3342]/15 text-[#9A3342]/80"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                {/* Layers in group */}
                {group.expanded && (
                  <div className="divide-y divide-[#C4A265]/18">
                    {groupLayers.length === 0 ? (
                      <div className="px-3 py-2 text-[11px] text-[#6C5F58] italic">
                        空分组，点击右上角 + 添加图层
                      </div>
                    ) : (
                      groupLayers.map((layer, lIdx) => {
                        const selected = layer.id === selectedLayerId;
                        return (
                          <div
                            key={layer.id}
                            onClick={() => onSelectLayer(layer.id)}
                            className={`group/row flex items-center gap-1.5 px-2 py-1.5 cursor-pointer transition-colors ${
                              selected
                                ? "bg-[#C4A265]/28 border-l-[3px] border-l-[#9C7A3F]"
                                : "hover:bg-[#EFE7D8]/60"
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={layer.checkedForSplit}
                              onClick={(e) => e.stopPropagation()}
                              onChange={() => {
                                onToggleLayerChecked(layer.id);
                                onSelectLayer(layer.id);
                              }}
                              title="加入批量拆层（同时选中检视该层）"
                              className="accent-[#9C7A3F] shrink-0 cursor-pointer"
                            />
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleLayerVisible(layer.id);
                              }}
                              className="p-0.5 text-[#6C5F58] hover:text-[#2A2233] shrink-0"
                            >
                              {layer.visible ? (
                                <Eye className="w-3 h-3 text-[#9C7A3F]" />
                              ) : (
                                <EyeOff className="w-3 h-3 opacity-35" />
                              )}
                            </button>

                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-1">
                                <span className="text-[11px] font-medium truncate">
                                  {layer.name}
                                </span>
                                {layer.status === "splitting" && (
                                  <Loader2 className="w-3 h-3 animate-spin text-[#9C7A3F] shrink-0" />
                                )}
                                {layer.status === "done" && layer.imageUrl && (
                                  <CheckCircle2 className="w-3 h-3 text-[#4A6B44] shrink-0" />
                                )}
                                {layer.status === "error" && (
                                  <AlertCircle className="w-3 h-3 text-[#9A3342] shrink-0" />
                                )}
                              </div>
                              <div className="flex items-center gap-1 text-[9px] text-[#6C5F58]">
                                <span className="px-1 py-0.2 rounded bg-[#EFE7D8] border border-[#C4A265]/30">
                                  {layer.role}
                                </span>
                                <span>{layer.bone}</span>
                                {layer.side !== "center" && (
                                  <span className="text-[#9C7A3F] font-semibold">{layer.side}</span>
                                )}
                                {layer.variantKind !== "none" && (
                                  <span className="text-[#4A6B44] font-semibold">
                                    · {layer.variantKind}
                                    {layer.variantSlot ? `:${layer.variantSlot}` : ""}
                                  </span>
                                )}
                              </div>
                            </div>

                            <div
                              className="hidden group-hover/row:flex items-center gap-0.5 shrink-0"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <label
                                title="直接上传本地 PNG 到此层"
                                className="p-1 rounded hover:bg-[#C4A265]/25 cursor-pointer text-[#6C5F58]"
                              >
                                <Upload className="w-3 h-3" />
                                <input
                                  type="file"
                                  accept="image/png,image/webp"
                                  className="hidden"
                                  onChange={(e) => {
                                    const f = e.target.files?.[0];
                                    e.target.value = "";
                                    if (f) onUploadLayerImage(layer.id, f);
                                  }}
                                />
                              </label>
                              <button
                                type="button"
                                onClick={() => onMoveLayer(layer.id, -1)}
                                disabled={lIdx === 0}
                                className="p-0.5 rounded hover:bg-[#C4A265]/25 disabled:opacity-25"
                              >
                                <ArrowUp className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onMoveLayer(layer.id, 1)}
                                disabled={lIdx === groupLayers.length - 1}
                                className="p-0.5 rounded hover:bg-[#C4A265]/25 disabled:opacity-25"
                              >
                                <ArrowDown className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteLayer(layer.id)}
                                className="p-0.5 rounded hover:bg-[#9A3342]/15 text-[#9A3342]"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
