import React, { useState } from "react";
import {
  X,
  Package,
  FileArchive,
  Layers,
  Loader2,
  CheckCircle2,
  AlertTriangle,
} from "lucide-react";
import type { AvatarPackageMeta, LayerGroup, SplitLayer } from "../types";
import { slugify } from "../data/presets";
import {
  exportElainaAvatarZip,
  exportLayersAsZip,
  exportLive2DPsd,
} from "../utils/avatarExport";

interface ExportModalProps {
  open: boolean;
  groups: LayerGroup[];
  layers: SplitLayer[];
  sourceImageUrl: string;
  canvasWidth: number;
  canvasHeight: number;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

const MOOD_OPTIONS = ["Neutral", "Happy", "Sad", "Angry", "Scared", "Surprised", "Gentle", "Proud"];

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  groups,
  layers,
  sourceImageUrl,
  canvasWidth,
  canvasHeight,
  onClose,
  onNotify,
}) => {
  const [meta, setMeta] = useState<AvatarPackageMeta>({
    id: "custom_outfit",
    displayName: "自定义装扮",
    order: 20,
    summary: "",
    prompt: "",
    defaultMood: "Neutral",
    autoFixChirality: true,
  });
  const [includeRefInPsd, setIncludeRefInPsd] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [progressText, setProgressText] = useState("");
  const [errorText, setErrorText] = useState("");
  const [successText, setSuccessText] = useState("");

  if (!open) return null;

  const readyLayers = layers.filter((l) => Boolean(l.imageUrl));
  const hasFace = readyLayers.some((l) => l.visible && l.role === "face");
  const mouthVariantCount = readyLayers.filter((l) => l.variantKind === "mouth").length;
  const eyeVariantCount = readyLayers.filter((l) => l.variantKind === "eye").length;

  const runExport = async (kind: "avatar" | "psd" | "png") => {
    setExporting(true);
    setErrorText("");
    setSuccessText("");
    setProgressText("准备导出...");
    try {
      if (kind === "avatar") {
        const res = await exportElainaAvatarZip({
          meta,
          groups,
          layers,
          originalImageUrl: sourceImageUrl,
          canvasWidth,
          canvasHeight,
          onProgress: (cur, tot, label) => setProgressText(`(${cur}/${tot}) ${label}`),
        });
        const msg = `已导出 ${res.filename}（${res.layerCount} 常规图层${
          res.variantCount > 0 ? ` + ${res.variantCount} 差分` : ""
        }）`;
        setSuccessText(msg);
        onNotify(msg);
      } else if (kind === "psd") {
        const res = await exportLive2DPsd({
          groups,
          layers,
          originalImageUrl: sourceImageUrl,
          canvasWidth,
          canvasHeight,
          includeReferenceLayer: includeRefInPsd,
          avatarId: meta.id,
          onProgress: (cur, tot, label) => setProgressText(`(${cur}/${tot}) ${label}`),
        });
        const msg = `已导出 ${res.filename}（${res.exportedLayerCount} 层）`;
        setSuccessText(msg);
        onNotify(msg);
      } else {
        const res = await exportLayersAsZip({
          groups,
          layers,
          canvasWidth,
          canvasHeight,
          avatarId: meta.id,
          onProgress: (cur, tot, label) => setProgressText(`(${cur}/${tot}) ${label}`),
        });
        const msg = `已导出 ${res.filename}（${res.exportedCount} 张 PNG）`;
        setSuccessText(msg);
        onNotify(msg);
      }
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
      setProgressText("");
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#18131E]/65 backdrop-blur-sm p-4">
      <div className="w-full max-w-xl rounded-2xl border border-[#C4A265]/65 parchment-surface shadow-2xl overflow-hidden text-[#2A2233]">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#C4A265]/35 bg-[#FBF8F2]/80">
          <div>
            <div className="text-[10px] tracking-[0.22em] uppercase text-[#9C7A3F] font-semibold">
              AVATAR PACKAGE EXPORT · 封装装扮包
            </div>
            <h2 className="text-base font-bold font-grimoire tracking-wide">
              导出伊蕾娜装扮包与分层资产
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={exporting}
            className="p-1.5 rounded-lg text-[#6C5F58] hover:bg-[#C4A265]/15"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 flex flex-col gap-4 max-h-[76vh] overflow-y-auto atelier-scroll text-xs">
          {/* Readiness summary */}
          <div className="rounded-xl border border-[#C4A265]/40 bg-[#FBF8F2]/85 p-3 flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="font-bold">导出前状态核验</span>
              <span className="text-[11px] text-[#9C7A3F] font-semibold">
                {readyLayers.length} / {layers.length} 层已就绪
              </span>
            </div>
            <div className="flex flex-wrap gap-2 text-[11px] text-[#5C4E46]">
              <span className="inline-flex items-center gap-1">
                {hasFace ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#4A6B44]" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 text-[#B07A28]" />
                )}
                {hasFace ? "已包含 face 基准层" : "未检测到 face 层（将使用默认骨骼比例）"}
              </span>
              <span>· 口型差分 {mouthVariantCount} 张</span>
              <span>· 眼部差分 {eyeVariantCount} 张</span>
            </div>
          </div>

          {/* Metadata form */}
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label className="font-semibold text-[#4B3F46]">装扮唯一 ID（英文/数字）</label>
              <input
                type="text"
                value={meta.id}
                onChange={(e) => setMeta((m) => ({ ...m, id: slugify(e.target.value, "") }))}
                placeholder="winter_witch"
                className="rounded-xl border border-[#C4A265]/45 bg-[#FBF8F2] px-3 py-2 text-xs font-mono"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label className="font-semibold text-[#4B3F46]">衣橱显示名称</label>
              <input
                type="text"
                value={meta.displayName}
                onChange={(e) => setMeta((m) => ({ ...m, displayName: e.target.value }))}
                placeholder="冬日旅行装"
                className="rounded-xl border border-[#C4A265]/45 bg-[#FBF8F2] px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label className="font-semibold text-[#4B3F46]">简短简介 (lore.summary)</label>
              <input
                type="text"
                value={meta.summary}
                onChange={(e) => setMeta((m) => ({ ...m, summary: e.target.value }))}
                placeholder="例如：轻便的夏日旅行连衣裙"
                className="rounded-xl border border-[#C4A265]/45 bg-[#FBF8F2] px-3 py-2 text-xs"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label className="font-semibold text-[#4B3F46]">默认语音情绪</label>
              <select
                value={meta.defaultMood}
                onChange={(e) => setMeta((m) => ({ ...m, defaultMood: e.target.value }))}
                className="rounded-xl border border-[#C4A265]/45 bg-[#FBF8F2] px-3 py-2 text-xs"
              >
                {MOOD_OPTIONS.map((mood) => (
                  <option key={mood} value={mood}>
                    {mood}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <label className="font-semibold text-[#4B3F46]">服装人设提示词 (lore.prompt，可选)</label>
            <textarea
              rows={2}
              value={meta.prompt}
              onChange={(e) => setMeta((m) => ({ ...m, prompt: e.target.value }))}
              placeholder="描述这套服装的外观细节与穿搭氛围，将写入 manifest.json 的服装设定中。"
              className="rounded-xl border border-[#C4A265]/45 bg-[#FBF8F2] p-2.5 text-xs"
            />
          </div>

          <div className="flex items-center justify-between rounded-xl border border-[#C4A265]/30 bg-[#EFE7D8]/60 px-3 py-2">
            <label className="flex items-center gap-2 cursor-pointer text-[11px]">
              <input
                type="checkbox"
                checked={meta.autoFixChirality}
                onChange={(e) => setMeta((m) => ({ ...m, autoFixChirality: e.target.checked }))}
                className="accent-[#9C7A3F]"
              />
              按角色视角自动校准左右部件（避免左右反绑）
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer text-[11px]">
              <input
                type="checkbox"
                checked={includeRefInPsd}
                onChange={(e) => setIncludeRefInPsd(e.target.checked)}
                className="accent-[#9C7A3F]"
              />
              PSD 附带原图参考层
            </label>
          </div>

          {progressText && (
            <div className="flex items-center gap-2 rounded-xl border border-[#C4A265]/45 bg-[#C4A265]/12 px-3 py-2 text-xs text-[#6E5120]">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>{progressText}</span>
            </div>
          )}

          {errorText && (
            <div className="whitespace-pre-line rounded-xl border border-[#9A3342]/45 bg-[#9A3342]/10 px-3 py-2 text-xs text-[#9A3342]">
              {errorText}
            </div>
          )}

          {successText && (
            <div className="rounded-xl border border-[#4A6B44]/40 bg-[#4A6B44]/10 px-3 py-2 text-xs text-[#3C5837]">
              {successText} — 现在可直接前往伊蕾娜「魔女衣橱」点击「导入装扮包 (.zip)」穿戴。
            </div>
          )}

          {/* Export Buttons */}
          <div className="flex flex-col gap-2 pt-1">
            <button
              type="button"
              onClick={() => void runExport("avatar")}
              disabled={exporting || readyLayers.length === 0}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#2A2233] text-[#F5F0E8] px-4 py-3 text-xs font-bold hover:bg-[#3B3048] disabled:opacity-45 transition-colors shadow-sm"
            >
              <Package className="w-4 h-4 text-[#C4A265]" />
              导出伊蕾娜标准装扮包 (.elaina-avatar.zip)
            </button>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void runExport("psd")}
                disabled={exporting || readyLayers.length === 0}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-[#C4A265]/55 bg-[#FBF8F2] px-3 py-2.5 text-xs font-semibold hover:bg-[#EFE7D8] disabled:opacity-45"
              >
                <Layers className="w-3.5 h-3.5 text-[#9C7A3F]" />
                导出 Live2D 分层 PSD
              </button>
              <button
                type="button"
                onClick={() => void runExport("png")}
                disabled={exporting || readyLayers.length === 0}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-[#C4A265]/55 bg-[#FBF8F2] px-3 py-2.5 text-xs font-semibold hover:bg-[#EFE7D8] disabled:opacity-45"
              >
                <FileArchive className="w-3.5 h-3.5 text-[#9C7A3F]" />
                导出透明 PNG 压缩包
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
