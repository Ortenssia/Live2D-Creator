import React, { useState } from 'react';
import { X, FileArchive, FileOutput, Loader2, CheckCircle2, AlertCircle, Sparkles } from 'lucide-react';
import type { LayerGroup, ParentAsset, SplitLayer } from '../types';
import { exportElainaCacheV3Zip, exportLayersAsZip, exportLive2DPsd } from '../utils/psdExport';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  groups: LayerGroup[];
  layers: SplitLayer[];
  parents: ParentAsset[];
  originalImageUrl: string;
  canvasWidth: number;
  canvasHeight: number;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  onClose,
  groups,
  layers,
  parents,
  originalImageUrl,
  canvasWidth,
  canvasHeight,
}) => {
  const [includeUnfinishedParents, setIncludeUnfinishedParents] = useState(true);
  const [includeReferenceLayer, setIncludeReferenceLayer] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [progressText, setProgressText] = useState<string | null>(null);
  const [resultMessage, setResultMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (!open) return null;

  const readyLayers = layers.filter((l) => Boolean(l.imageUrl));
  const groupsWithReady = groups.filter((g) =>
    layers.some((l) => l.groupId === g.id && Boolean(l.imageUrl))
  );

  const handleExportPsd = async () => {
    setExporting(true);
    setErrorMessage(null);
    setResultMessage(null);
    try {
      const res = await exportLive2DPsd({
        groups,
        layers,
        parents,
        originalImageUrl,
        canvasWidth,
        canvasHeight,
        includeUnfinishedParents,
        includeReferenceLayer,
        onProgress: (curr, total, label) => {
          setProgressText(`${curr}/${total} · ${label}`);
        },
      });
      setResultMessage(`已导出 ${res.filename}（共包含 ${res.exportedLayerCount} 个图层，可直接导入 Photoshop / Live2D Cubism）`);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'PSD 导出失败');
    } finally {
      setExporting(false);
      setProgressText(null);
    }
  };

  const handleExportZip = async () => {
    setExporting(true);
    setErrorMessage(null);
    setResultMessage(null);
    try {
      const res = await exportLayersAsZip({
        groups,
        layers,
        canvasWidth,
        canvasHeight,
        onProgress: (curr, total, label) => {
          setProgressText(`${curr}/${total} · ${label}`);
        },
      });
      setResultMessage(`已导出 ${res.filename}（共 ${res.exportedCount} 张全画布透明 PNG）`);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'PNG 压缩包导出失败');
    } finally {
      setExporting(false);
      setProgressText(null);
    }
  };

  const handleExportElaina = async () => {
    setExporting(true);
    setErrorMessage(null);
    setResultMessage(null);
    try {
      const res = await exportElainaCacheV3Zip({
        groups,
        layers,
        canvasWidth,
        canvasHeight,
        skinName: 'Elaina_Witch',
        onProgress: (curr, total, label) => {
          setProgressText(`${curr}/${total} · ${label}`);
        },
      });
      setResultMessage(
        `已导出 ${res.filename}（含 ${res.baseLayerCount} 个语义命名紧裁层 + ${res.variantCount} 个口型/眼部差分 + model_layout.json + src_img.png）`
      );
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Elaina 皮肤包导出失败');
    } finally {
      setExporting(false);
      setProgressText(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
      onClick={exporting ? undefined : onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-xl bg-[#181B22] border border-[#2B303D] shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-[#262932] flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">导出 Live2D 分层 PSD</h3>
          <button
            type="button"
            disabled={exporting}
            onClick={onClose}
            className="p-1 text-[#8B93A7] hover:text-white rounded disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Summary metrics */}
          <div className="grid grid-cols-3 gap-3 py-3 px-3.5 rounded-lg bg-[#121419] border border-[#242833] text-center">
            <div>
              <div className="text-[11px] text-[#7E869A]">画布尺寸</div>
              <div className="text-xs font-mono-tabular font-semibold text-[#ECEEF2] mt-1">
                {canvasWidth}×{canvasHeight}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#7E869A]">精细子图层</div>
              <div className="text-xs font-mono-tabular font-semibold text-[#ECEEF2] mt-1">
                {readyLayers.length} / {layers.length}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#7E869A]">已拆分组</div>
              <div className="text-xs font-mono-tabular font-semibold text-[#ECEEF2] mt-1">
                {groupsWithReady.length} / {groups.length}
              </div>
            </div>
          </div>

          {/* Options */}
          <div className="space-y-3 text-xs text-[#C5CAD6]">
            <label className="flex items-start justify-between gap-3 cursor-pointer">
              <div>
                <div className="font-medium text-[#ECEEF2]">未拆分组自动回退写入父层</div>
                <div className="text-[11px] text-[#7E869A] mt-0.5">
                  尚未细分的分组将自动使用去白底后的父层占位，确保随时导出都是完整人物
                </div>
              </div>
              <input
                type="checkbox"
                checked={includeUnfinishedParents}
                onChange={(e) => setIncludeUnfinishedParents(e.target.checked)}
                className="accent-[#3B82F6] w-4 h-4 mt-0.5 shrink-0 cursor-pointer"
              />
            </label>

            <label className="flex items-start justify-between gap-3 cursor-pointer">
              <div>
                <div className="font-medium text-[#ECEEF2]">底部附带原图参考层（默认隐藏）</div>
                <div className="text-[11px] text-[#7E869A] mt-0.5">
                  在最底层写入 REF_Original_Character 方便在 Live2D Cubism 中核对坐标
                </div>
              </div>
              <input
                type="checkbox"
                checked={includeReferenceLayer}
                onChange={(e) => setIncludeReferenceLayer(e.target.checked)}
                className="accent-[#3B82F6] w-4 h-4 mt-0.5 shrink-0 cursor-pointer"
              />
            </label>
          </div>

          {progressText && (
            <div className="p-2.5 rounded-md bg-[#131C2E] border border-[#263C6B] text-xs text-[#93C5FD] flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span className="truncate">{progressText}</span>
            </div>
          )}

          {resultMessage && (
            <div className="p-2.5 rounded-md bg-[#12261F] border border-[#1E5641] text-xs text-[#6EE7B7] flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="leading-relaxed">{resultMessage}</span>
            </div>
          )}

          {errorMessage && (
            <div className="p-2.5 rounded-md bg-[#2E1A1E] border border-[#7F1D1D] text-xs text-[#FCA5A5] flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="leading-relaxed">{errorMessage}</span>
            </div>
          )}

          <div className="flex flex-col gap-2 pt-2">
            <button
              type="button"
              disabled={exporting}
              onClick={handleExportPsd}
              className="w-full py-2.5 px-4 rounded-md bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <FileOutput className="w-4 h-4" />
              导出标准分组 .PSD 文件
            </button>
            <button
              type="button"
              disabled={exporting || readyLayers.length === 0}
              onClick={handleExportElaina}
              className="w-full py-2.5 px-4 rounded-md bg-[#0F766E] hover:bg-[#0D9488] disabled:opacity-40 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <Sparkles className="w-4 h-4" />
              导出 Elaina 2.5D 皮肤包 (cache_v3 + model_layout.json)
            </button>
            <button
              type="button"
              disabled={exporting || readyLayers.length === 0}
              onClick={handleExportZip}
              className="w-full py-2 px-4 rounded-md bg-[#222632] hover:bg-[#2C3140] disabled:opacity-40 text-[#D5D9E2] text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors"
            >
              <FileArchive className="w-4 h-4" />
              导出全部精细透明 PNG 压缩包 (.ZIP)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
