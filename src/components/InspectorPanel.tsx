import React, { useState } from "react";
import {
  Wand2,
  Upload,
  Trash2,
  Sliders,
  Sparkles,
  Loader2,
  Info,
  SplitSquareHorizontal,
  Layers,
  Gauge,
  Eraser,
} from "lucide-react";
import type {
  AvatarBoneId,
  AvatarHitZone,
  AvatarRole,
  AvatarSide,
  BlendMode,
  CropRegion,
  SoftStripChannel,
  SplitLayer,
  VariantKind,
} from "../types";
import {
  BONE_OPTIONS,
  DEFAULT_FACE_CROP,
  EYE_VARIANT_PRESETS,
  HIT_ZONE_OPTIONS,
  MOUTH_VARIANT_SLOTS,
  ROLE_OPTIONS,
  SIDE_OPTIONS,
  SOFT_CHANNEL_OPTIONS,
  defaultSemanticsForRole,
} from "../data/presets";

const CROP_PRESETS: Array<{ label: string; region: CropRegion }> = [
  { label: "头部五官", region: { x: 0.32, y: 0.06, w: 0.36, h: 0.24 } },
  { label: "领口胸前", region: { x: 0.305, y: 0.20, w: 0.39, h: 0.26 } },
  { label: "腰部裙摆", region: { x: 0.26, y: 0.34, w: 0.48, h: 0.32 } },
  { label: "双腿与鞋", region: { x: 0.17, y: 0.50, w: 0.66, h: 0.44 } },
  { label: "脚部与鞋", region: { x: 0.25, y: 0.72, w: 0.42, h: 0.28 } },
];

interface InspectorPanelProps {
  width?: number;
  layer: SplitLayer | null;
  allLayers: SplitLayer[];
  hasSourceImage: boolean;
  busy: boolean;
  onUpdateLayer: (layerId: string, patch: Partial<SplitLayer>) => void;
  onExtractSingle: (layerId: string) => void;
  onExtractPaired: (layerId: string) => void;
  onAutoCalibrateOpacity?: (layerId: string) => Promise<void>;
  onCleanLayerArtifacts?: (layerId: string) => Promise<void>;
  onUploadLayerImage: (layerId: string, file: File) => void;
  onClearLayerImage: (layerId: string) => void;
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  width = 320,
  layer,
  allLayers,
  hasSourceImage,
  busy,
  onUpdateLayer,
  onExtractSingle,
  onExtractPaired,
  onAutoCalibrateOpacity,
  onCleanLayerArtifacts,
  onUploadLayerImage,
  onClearLayerImage,
}) => {
  const [localToolBusy, setLocalToolBusy] = useState<"opacity" | "clean" | null>(null);

  if (!layer) {
    return (
      <aside
        style={{ width }}
        className="shrink-0 h-full border-l border-[#C4A265]/45 parchment-surface p-6 flex flex-col items-center justify-center text-center text-[#6C5F58] gap-2"
      >
        <Sliders className="w-6 h-6 text-[#C4A265]" />
        <div className="text-xs font-bold text-[#2A2233]">图层属性与骨骼绑定</div>
        <p className="text-[11px] leading-relaxed">
          在左侧选择一个图层，即可编辑它的 AI 拆层提示词、去白背景阈值、语义角色（role）、骨骼绑定（bone）与软体布料参数（deformer）。
        </p>
      </aside>
    );
  }

  const oppositeSide: AvatarSide | null =
    layer.side === "left" ? "right" : layer.side === "right" ? "left" : null;
  const pairedSibling = oppositeSide
    ? allLayers.find((other) => {
        if (other.id === layer.id || other.side !== oppositeSide) return false;
        if (layer.variantKind === "eye") {
          return other.variantKind === "eye" && other.variantSlot === layer.variantSlot;
        }
        return (
          other.variantKind === layer.variantKind &&
          other.role === layer.role &&
          other.groupId === layer.groupId
        );
      }) ||
      allLayers.find((other) => {
        if (other.id === layer.id || other.side !== oppositeSide) return false;
        if (layer.variantKind === "eye") {
          return other.variantKind === "eye" && other.variantSlot === layer.variantSlot;
        }
        return other.variantKind === layer.variantKind && other.role === layer.role;
      })
    : undefined;
  const availableParents = allLayers.filter(
    (other) => other.id !== layer.id && Boolean(other.imageUrl),
  );

  const handleRoleChange = (nextRole: AvatarRole) => {
    const defaults = defaultSemanticsForRole(nextRole, layer.side);
    onUpdateLayer(layer.id, {
      role: nextRole,
      bone: defaults.bone,
      hitZone: defaults.hitZone,
      depth: defaults.depth,
      deformer: defaults.deformer,
    });
  };

  const handleSideChange = (nextSide: AvatarSide) => {
    const patch: Partial<SplitLayer> = { side: nextSide };
    if (layer.role === "arm" || layer.role === "sleeve" || layer.role === "prop") {
      patch.bone =
        nextSide === "left" ? "shoulder_l" : nextSide === "right" ? "shoulder_r" : "torso";
    }
    onUpdateLayer(layer.id, patch);
  };

  return (
    <aside
      style={{ width }}
      className="shrink-0 h-full border-l border-[#C4A265]/45 parchment-surface text-[#2A2233] flex flex-col overflow-hidden"
    >
      <div className="px-4 py-3 border-b border-[#C4A265]/35 bg-[#FBF8F2]/75">
        <div className="text-[10px] tracking-[0.18em] uppercase text-[#9C7A3F] font-semibold">
          LAYER INSPECTOR · 部件精修
        </div>
        <div className="flex items-center justify-between gap-2 mt-1">
          <input
            type="text"
            value={layer.name}
            onChange={(e) => onUpdateLayer(layer.id, { name: e.target.value })}
            className="flex-1 text-sm font-bold bg-transparent border-b border-transparent focus:border-[#C4A265] focus:outline-none"
          />
          <span className="text-[10px] text-[#6C5F58] font-mono">{layer.id}</span>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto atelier-scroll p-4 flex flex-col gap-4 text-xs">
        {/* Actions */}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => onExtractSingle(layer.id)}
            disabled={!hasSourceImage || busy || layer.status === "splitting"}
            className="flex-1 flex items-center justify-center gap-1.5 rounded-xl bg-[#2A2233] text-[#F5F0E8] px-3 py-2 text-xs font-semibold hover:bg-[#3B3048] disabled:opacity-45"
          >
            {layer.status === "splitting" ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C4A265]" />
            ) : (
              <Wand2 className="w-3.5 h-3.5 text-[#C4A265]" />
            )}
            {layer.imageUrl ? "重新 AI 拆层" : "AI 提取此层"}
          </button>

          <label className="flex items-center justify-center gap-1 rounded-xl border border-[#C4A265]/55 bg-[#FBF8F2] px-3 py-2 text-xs font-semibold cursor-pointer hover:bg-[#EFE7D8]">
            <Upload className="w-3.5 h-3.5 text-[#9C7A3F]" />
            导入 PNG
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

          {layer.imageUrl && (
            <button
              type="button"
              onClick={() => onClearLayerImage(layer.id)}
              title="清除当前层图像"
              className="p-2 rounded-xl border border-[#9A3342]/35 text-[#9A3342] hover:bg-[#9A3342]/10"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {pairedSibling && (
          <button
            type="button"
            onClick={() => onExtractPaired(layer.id)}
            disabled={
              !hasSourceImage ||
              busy ||
              layer.status === "splitting" ||
              pairedSibling.status === "splitting"
            }
            title="成对提取左右对称部件并沿鼻梁/中心低谷自动切分为左右两层，防大小不一、视线偏移和伪棋盘格"
            className="w-full flex items-center justify-center gap-1.5 rounded-xl border border-[#9C7A3F]/70 bg-[#C4A265]/18 text-[#2A2233] px-3 py-2 text-[11px] font-bold hover:bg-[#C4A265]/30 disabled:opacity-45 transition-colors"
          >
            <SplitSquareHorizontal className="w-3.5 h-3.5 text-[#7A5922] shrink-0" />
            <span className="truncate">
              成对提取 + 中线切分（{layer.name} + {pairedSibling.name}）
            </span>
          </button>
        )}

        {layer.errorMessage && (
          <div className="rounded-xl border border-[#9A3342]/40 bg-[#9A3342]/8 px-3 py-2 text-[11px] text-[#9A3342]">
            {layer.errorMessage}
          </div>
        )}

        {/* Hierarchical Parent Source Selector */}
        <div className="flex flex-col gap-1">
          <label className="text-[11px] font-semibold text-[#4B3F46] flex items-center gap-1">
            <Layers className="w-3 h-3 text-[#9C7A3F]" />
            拆层输入源（父层逐级剥离）
          </label>
          <select
            value={layer.sourceLayerId || ""}
            onChange={(e) =>
              onUpdateLayer(layer.id, { sourceLayerId: e.target.value || undefined })
            }
            className="rounded-xl border border-[#C4A265]/45 bg-[#FBF8F2] px-2.5 py-1.5 text-[11px]"
          >
            <option value="">原始完整立绘（默认）</option>
            {availableParents.map((p) => (
              <option key={p.id} value={p.id}>
                从父层剥离：{p.name} ({p.id})
              </option>
            ))}
          </select>
        </div>

        {/* AI Prompt + Custom 1:1 Crop Region */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <label className="font-semibold text-[#4B3F46] flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5 text-[#9C7A3F]" />
              拆层与补全提示词
            </label>
            <label className="flex items-center gap-1 text-[10px] text-[#6C5F58] cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(layer.useLocalCrop)}
                onChange={(e) =>
                  onUpdateLayer(layer.id, {
                    useLocalCrop: e.target.checked,
                    cropRegion: e.target.checked
                      ? layer.cropRegion || DEFAULT_FACE_CROP
                      : undefined,
                    aspectRatio: e.target.checked ? "1:1" : "2:3",
                  })
                }
                className="accent-[#9C7A3F]"
              />
              1:1 局部裁切回贴
            </label>
          </div>
          {layer.useLocalCrop && (
            <div className="rounded-xl border border-[#C4A265]/40 bg-[#EFE7D8]/55 p-2 flex flex-col gap-1.5">
              <div className="flex flex-wrap gap-1">
                {CROP_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() =>
                      onUpdateLayer(layer.id, { cropRegion: { ...preset.region } })
                    }
                    className="rounded-md border border-[#C4A265]/45 bg-[#FBF8F2] px-1.5 py-0.5 text-[10px] hover:bg-[#C4A265]/20"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-4 gap-1 text-[10px]">
                {(
                  [
                    ["x", "X%"],
                    ["y", "Y%"],
                    ["w", "宽%"],
                    ["h", "高%"],
                  ] as const
                ).map(([k, lbl]) => {
                  const cr = layer.cropRegion || DEFAULT_FACE_CROP;
                  return (
                    <label key={k} className="flex flex-col gap-0.5 text-[#6C5F58]">
                      <span>{lbl}</span>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step={1}
                        value={Math.round(cr[k] * 100)}
                        onChange={(e) => {
                          const v = Math.max(0, Math.min(100, Number(e.target.value) || 0)) / 100;
                          onUpdateLayer(layer.id, {
                            cropRegion: { ...cr, [k]: v },
                          });
                        }}
                        className="rounded-md border border-[#C4A265]/45 bg-white/90 px-1.5 py-0.5 text-[10px] font-mono text-[#2A2233]"
                      />
                    </label>
                  );
                })}
              </div>
            </div>
          )}
          <textarea
            value={layer.prompt}
            onChange={(e) => onUpdateLayer(layer.id, { prompt: e.target.value })}
            rows={4}
            className="w-full rounded-xl border border-[#C4A265]/45 bg-[#FBF8F2] p-2.5 text-[11px] leading-relaxed focus:outline-none focus:ring-1 focus:ring-[#9C7A3F]"
          />
        </div>

        {/* Matting & Display */}
        <div className="rounded-xl border border-[#C4A265]/35 bg-[#FBF8F2]/75 p-3 flex flex-col gap-2.5">
          <div className="text-[11px] font-bold text-[#4B3F46]">透明度与自动抠底</div>
          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-1.5 cursor-pointer text-[11px]">
              <input
                type="checkbox"
                checked={layer.removeWhiteBg}
                onChange={(e) => onUpdateLayer(layer.id, { removeWhiteBg: e.target.checked })}
                className="accent-[#9C7A3F]"
              />
              启用纯底抠图
            </label>
            <span className="text-[10px] text-[#6C5F58]">阈值：{layer.matteThreshold}</span>
          </div>
          {layer.removeWhiteBg && (
            <div className="flex items-center gap-1.5">
              <select
                value={layer.matteMode || "white"}
                onChange={(e) =>
                  onUpdateLayer(layer.id, {
                    matteMode: e.target.value as "white" | "chroma_green",
                  })
                }
                className="rounded-lg border border-[#C4A265]/45 bg-white/90 px-2 py-1 text-[11px] flex-1"
              >
                <option value="chroma_green">绿幕色度抠图 (#00FF00 · 护银发/白衣)</option>
                <option value="white">边缘保真去白底 (#FFFFFF)</option>
              </select>
            </div>
          )}
          {layer.removeWhiteBg && (
            <input
              type="range"
              min={6}
              max={75}
              value={layer.matteThreshold}
              onChange={(e) =>
                onUpdateLayer(layer.id, { matteThreshold: Number(e.target.value) })
              }
              className="w-full accent-[#9C7A3F]"
            />
          )}
          <div className="flex flex-col gap-1">
            <div className="flex justify-between text-[10px] text-[#6C5F58]">
              <span>不透明度</span>
              <span>{layer.opacity}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={layer.opacity}
              onChange={(e) => onUpdateLayer(layer.id, { opacity: Number(e.target.value) })}
              className="w-full accent-[#9C7A3F]"
            />
          </div>

          {layer.imageUrl && (onAutoCalibrateOpacity || onCleanLayerArtifacts) && (
            <div className="pt-2 border-t border-[#C4A265]/25 grid grid-cols-2 gap-1.5">
              {onAutoCalibrateOpacity && (
                <button
                  type="button"
                  disabled={!hasSourceImage || busy || localToolBusy !== null}
                  onClick={() => {
                    setLocalToolBusy("opacity");
                    void onAutoCalibrateOpacity(layer.id).finally(() => setLocalToolBusy(null));
                  }}
                  title="对照原画周围底色，自动解算最贴合原图的图层不透明度（适合腮红、光影等半透明层）"
                  className="flex items-center justify-center gap-1 rounded-lg border border-[#C4A265]/55 bg-white/90 px-2 py-1.5 text-[10px] font-semibold text-[#4B3F46] hover:bg-[#EFE7D8] disabled:opacity-45"
                >
                  {localToolBusy === "opacity" ? (
                    <Loader2 className="w-3 h-3 animate-spin text-[#9C7A3F]" />
                  ) : (
                    <Gauge className="w-3 h-3 text-[#9C7A3F]" />
                  )}
                  自动校准透明度
                </button>
              )}
              {onCleanLayerArtifacts && (
                <button
                  type="button"
                  disabled={busy || localToolBusy !== null}
                  onClick={() => {
                    setLocalToolBusy("clean");
                    void onCleanLayerArtifacts(layer.id).finally(() => setLocalToolBusy(null));
                  }}
                  title="基于连通域分析，一键清除孤立悬浮碎点与细长浮线残留，不损伤主体轮廓"
                  className="flex items-center justify-center gap-1 rounded-lg border border-[#C4A265]/55 bg-white/90 px-2 py-1.5 text-[10px] font-semibold text-[#4B3F46] hover:bg-[#EFE7D8] disabled:opacity-45"
                >
                  {localToolBusy === "clean" ? (
                    <Loader2 className="w-3 h-3 animate-spin text-[#9C7A3F]" />
                  ) : (
                    <Eraser className="w-3 h-3 text-[#9C7A3F]" />
                  )}
                  清理孤立浮线
                </button>
              )}
            </div>
          )}
        </div>

        {/* Rig Semantics */}
        <div className="rounded-xl border border-[#C4A265]/35 bg-[#FBF8F2]/75 p-3 flex flex-col gap-2.5">
          <div className="text-[11px] font-bold text-[#4B3F46]">伊蕾娜装扮骨骼与语义绑定</div>

          <div className="flex flex-col gap-1">
            <label className="text-[10px] text-[#6C5F58]">部件语义 (role)</label>
            <select
              value={layer.role}
              onChange={(e) => handleRoleChange(e.target.value as AvatarRole)}
              className="rounded-lg border border-[#C4A265]/45 bg-[#FBF8F2] px-2 py-1.5 text-xs"
            >
              {ROLE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col gap-1">
              <label className="text-[10px] text-[#6C5F58]">绑定骨骼 (bone)</label>
              <select
                value={layer.bone}
                onChange={(e) => onUpdateLayer(layer.id, { bone: e.target.value as AvatarBoneId })}
                className="rounded-lg border border-[#C4A265]/45 bg-[#FBF8F2] px-2 py-1.5 text-[11px]"
              >
                {BONE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[10px] text-[#6C5F58]">左右手性 (side)</label>
              <select
                value={layer.side}
                onChange={(e) => handleSideChange(e.target.value as AvatarSide)}
                className="rounded-lg border border-[#C4A265]/45 bg-[#FBF8F2] px-2 py-1.5 text-[11px]"
              >
                {SIDE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col gap-1">
              <label className="text-[10px] text-[#6C5F58]">互动区域 (hit_zone)</label>
              <select
                value={layer.hitZone}
                onChange={(e) =>
                  onUpdateLayer(layer.id, { hitZone: e.target.value as AvatarHitZone })
                }
                className="rounded-lg border border-[#C4A265]/45 bg-[#FBF8F2] px-2 py-1.5 text-[11px]"
              >
                {HIT_ZONE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[10px] text-[#6C5F58]">混合模式 (blend)</label>
              <select
                value={layer.blendMode}
                onChange={(e) =>
                  onUpdateLayer(layer.id, { blendMode: e.target.value as BlendMode })
                }
                className="rounded-lg border border-[#C4A265]/45 bg-[#FBF8F2] px-2 py-1.5 text-[11px]"
              >
                <option value="normal">正常 (normal)</option>
                <option value="multiply">正片叠底 (multiply)</option>
                <option value="screen">滤色 (screen)</option>
              </select>
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <div className="flex justify-between text-[10px] text-[#6C5F58]">
              <span>视差深度 (depth: 0 前景 ~ 1 后景)</span>
              <span>{layer.depth.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={layer.depth}
              onChange={(e) => onUpdateLayer(layer.id, { depth: Number(e.target.value) })}
              className="w-full accent-[#9C7A3F]"
            />
          </div>

          {/* Deformer */}
          <div className="pt-2 border-t border-[#C4A265]/25 flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <label className="text-[10px] font-semibold text-[#4B3F46]">软体飘动变形器</label>
              <select
                value={layer.deformer.type}
                onChange={(e) => {
                  if (e.target.value === "none") {
                    onUpdateLayer(layer.id, { deformer: { type: "none" } });
                  } else {
                    onUpdateLayer(layer.id, {
                      deformer: {
                        type: "soft_strip",
                        channel: "hair_front",
                        pin_top_v: 0.22,
                        sway_gain: 0.9,
                        flutter_gain: 0.7,
                      },
                    });
                  }
                }}
                className="rounded-lg border border-[#C4A265]/45 bg-[#FBF8F2] px-2 py-1 text-[11px]"
              >
                <option value="none">刚体 (none)</option>
                <option value="soft_strip">软体垂带 (soft_strip)</option>
              </select>
            </div>

            {layer.deformer.type === "soft_strip" && (
              <div className="flex flex-col gap-2 pl-2 border-l-2 border-[#C4A265]/40">
                <select
                  value={layer.deformer.channel}
                  onChange={(e) => {
                    if (layer.deformer.type !== "soft_strip") return;
                    onUpdateLayer(layer.id, {
                      deformer: {
                        ...layer.deformer,
                        channel: e.target.value as SoftStripChannel,
                      },
                    });
                  }}
                  className="rounded-lg border border-[#C4A265]/45 bg-[#FBF8F2] px-2 py-1 text-[11px]"
                >
                  {SOFT_CHANNEL_OPTIONS.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <div className="grid grid-cols-3 gap-1.5 text-[10px]">
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[#6C5F58]">锚定 {layer.deformer.pin_top_v.toFixed(2)}</span>
                    <input
                      type="range"
                      min={0}
                      max={0.9}
                      step={0.05}
                      value={layer.deformer.pin_top_v}
                      onChange={(e) => {
                        if (layer.deformer.type !== "soft_strip") return;
                        onUpdateLayer(layer.id, {
                          deformer: { ...layer.deformer, pin_top_v: Number(e.target.value) },
                        });
                      }}
                      className="accent-[#9C7A3F]"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[#6C5F58]">摆幅 {layer.deformer.sway_gain.toFixed(2)}</span>
                    <input
                      type="range"
                      min={0}
                      max={2.2}
                      step={0.05}
                      value={layer.deformer.sway_gain}
                      onChange={(e) => {
                        if (layer.deformer.type !== "soft_strip") return;
                        onUpdateLayer(layer.id, {
                          deformer: { ...layer.deformer, sway_gain: Number(e.target.value) },
                        });
                      }}
                      className="accent-[#9C7A3F]"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[#6C5F58]">颤动 {layer.deformer.flutter_gain.toFixed(2)}</span>
                    <input
                      type="range"
                      min={0}
                      max={2.2}
                      step={0.05}
                      value={layer.deformer.flutter_gain}
                      onChange={(e) => {
                        if (layer.deformer.type !== "soft_strip") return;
                        onUpdateLayer(layer.id, {
                          deformer: { ...layer.deformer, flutter_gain: Number(e.target.value) },
                        });
                      }}
                      className="accent-[#9C7A3F]"
                    />
                  </label>
                </div>
              </div>
            )}
          </div>

          {/* Expression Variant Binding */}
          <div className="pt-2 border-t border-[#C4A265]/25 flex flex-col gap-1.5">
            <label className="text-[10px] font-semibold text-[#4B3F46]">表情差分归属</label>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={layer.variantKind}
                onChange={(e) => {
                  const kind = e.target.value as VariantKind;
                  onUpdateLayer(layer.id, {
                    variantKind: kind,
                    variantSlot:
                      kind === "mouth" ? "a" : kind === "eye" ? "jitome" : undefined,
                  });
                }}
                className="rounded-lg border border-[#C4A265]/45 bg-[#FBF8F2] px-2 py-1 text-[11px]"
              >
                <option value="none">常规常驻图层</option>
                <option value="mouth">口型差分 (mouth)</option>
                <option value="eye">眼部差分 (eye)</option>
                <option value="blush">腮红绑定 (blush)</option>
              </select>

              {layer.variantKind === "mouth" && (
                <select
                  value={layer.variantSlot || "a"}
                  onChange={(e) => onUpdateLayer(layer.id, { variantSlot: e.target.value })}
                  className="rounded-lg border border-[#C4A265]/45 bg-[#FBF8F2] px-2 py-1 text-[11px]"
                >
                  {MOUTH_VARIANT_SLOTS.map((slot) => (
                    <option key={slot} value={slot}>
                      口型: {slot}
                    </option>
                  ))}
                </select>
              )}

              {layer.variantKind === "eye" && (
                <select
                  value={layer.variantSlot || "jitome"}
                  onChange={(e) => onUpdateLayer(layer.id, { variantSlot: e.target.value })}
                  className="rounded-lg border border-[#C4A265]/45 bg-[#FBF8F2] px-2 py-1 text-[11px]"
                >
                  {EYE_VARIANT_PRESETS.map((preset) => (
                    <option key={preset} value={preset}>
                      眼型: {preset}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-[#C4A265]/25 bg-[#EFE7D8]/60 px-3 py-2 text-[10px] text-[#6C5F58] flex gap-1.5">
          <Info className="w-3.5 h-3.5 text-[#9C7A3F] shrink-0 mt-0.5" />
          <span>
            左右手性统一采用角色自身视角：正面立绘中「角色左侧」位于画面右侧。导出装扮包时也会自动核对并修正左右标记。
          </span>
        </div>
      </div>
    </aside>
  );
};
