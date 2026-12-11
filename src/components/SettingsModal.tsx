import React, { useMemo, useRef, useState } from "react";
import {
  X,
  KeyRound,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Plus,
  Trash2,
  Download,
  Upload,
  Sparkles,
  FileJson,
  Eye,
  EyeOff,
  Pencil,
} from "lucide-react";
import type {
  ApiProviderConfig,
  ImageResolutionOption,
  ProviderProtocol,
  TaskRoute,
  WorkshopSettings,
} from "../types";
import { workshopTransport, type HealthInfo } from "../services/transport";
import {
  PROVIDER_PRESETS,
  VERTEX_CURATED_MODELS,
  createProviderFromPreset,
  inferModelCapabilities,
  normalizeImageSizeForModel,
  sortModelsForRole,
} from "../utils/modelCapabilities";

interface SettingsModalProps {
  open: boolean;
  settings: WorkshopSettings;
  health: HealthInfo | null;
  onClose: () => void;
  onChange: (
    updater: React.SetStateAction<WorkshopSettings>,
    immediateDisk?: boolean,
  ) => void;
}

const SIZE_LABELS: Record<Exclude<ImageResolutionOption, "auto">, string> = {
  "512px": "512px 极速预览",
  "1K": "1K 标准",
  "2K": "2K 高清",
  "4K": "4K 超清",
};

const PROTOCOL_LABELS: Record<ProviderProtocol, string> = {
  gemini: "Google AI Studio (Gemini API)",
  vertex_ai: "Google Cloud Vertex AI (GCP)",
  openai_compat: "OpenAI 兼容接口 / 中转站",
};

const DEFAULT_BASE_URLS: Record<ProviderProtocol, string> = {
  gemini: "https://generativelanguage.googleapis.com/v1beta",
  vertex_ai: "https://aiplatform.googleapis.com/v1/publishers/google",
  openai_compat: "https://api.openai.com/v1",
};

const KNOWN_DEFAULT_URLS = new Set<string>([
  ...Object.values(DEFAULT_BASE_URLS),
  ...PROVIDER_PRESETS.map((p) => p.baseUrl),
]);

function keyFingerprint(rawKey: string): string {
  const k = rawKey.trim();
  if (!k) return "未填密钥";
  if (k.startsWith("{")) {
    try {
      const parsed = JSON.parse(k);
      if (typeof parsed.client_email === "string") {
        return `SA:${parsed.client_email.split("@")[0].slice(0, 12)}`;
      }
    } catch {
      // fallback
    }
    return "SA JSON";
  }
  if (k.toLowerCase().endsWith(".json")) {
    const parts = k.replace(/\\/g, "/").split("/");
    return parts[parts.length - 1] || "SA.json";
  }
  if (k.length <= 10) return `${k.slice(0, 3)}…${k.slice(-2)}`;
  return `${k.slice(0, 4)}…${k.slice(-4)}`;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  health,
  onClose,
  onChange,
}) => {
  const [activeProviderId, setActiveProviderId] = useState<string>(
    settings.providers[0]?.id ?? "",
  );
  const [addingNew, setAddingNew] = useState(false);
  const [showKeyText, setShowKeyText] = useState(false);
  const [manualModelRoute, setManualModelRoute] = useState<Record<string, boolean>>({});
  const [fetchingModels, setFetchingModels] = useState(false);
  const [importingElaina, setImportingElaina] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{ kind: "ok" | "error"; text: string } | null>(
    null,
  );
  const importJsonRef = useRef<HTMLInputElement | null>(null);
  const saFileRef = useRef<HTMLInputElement | null>(null);

  const draft = settings;
  const setDraft = (
    updater: React.SetStateAction<WorkshopSettings>,
    immediateDisk = false,
  ) => {
    onChange(updater, immediateDisk);
  };

  React.useEffect(() => {
    if (open) {
      setActiveProviderId((curr) =>
        settings.providers.some((p) => p.id === curr)
          ? curr
          : settings.providers[0]?.id ?? "",
      );
      setAddingNew(false);
      setShowKeyText(false);
      setStatusBanner(null);
    }
  }, [open]);

  const activeProvider = useMemo(
    () => draft.providers.find((p) => p.id === activeProviderId) || draft.providers[0],
    [draft.providers, activeProviderId],
  );

  const splitModelCaps = useMemo(
    () => inferModelCapabilities(draft.splitRoute.model),
    [draft.splitRoute.model],
  );

  if (!open) return null;

  const updateProvider = (id: string, patch: Partial<ApiProviderConfig>) => {
    setDraft((prev) => ({
      ...prev,
      providers: prev.providers.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }));
  };

  const handleProtocolChange = (provider: ApiProviderConfig, nextProtocol: ProviderProtocol) => {
    const patch: Partial<ApiProviderConfig> = { protocol: nextProtocol };
    // Auto-switch Base URL when current URL is empty or still another protocol's default
    if (!provider.baseUrl.trim() || KNOWN_DEFAULT_URLS.has(provider.baseUrl.trim())) {
      patch.baseUrl = DEFAULT_BASE_URLS[nextProtocol];
    }
    if (nextProtocol === "vertex_ai" && (!provider.cachedModels || provider.cachedModels.length === 0)) {
      patch.cachedModels = [...VERTEX_CURATED_MODELS];
    }
    updateProvider(provider.id, patch);
  };

  const handleCreateFromPreset = (presetKey: string) => {
    const preset = PROVIDER_PRESETS.find((p) => p.key === presetKey) || PROVIDER_PRESETS[0];
    const sameProtoCount = draft.providers.filter((p) => p.protocol === preset.protocol).length;
    const created = createProviderFromPreset(
      preset,
      sameProtoCount > 0 ? `#${sameProtoCount + 1}` : "",
    );
    setDraft((prev) => ({ ...prev, providers: [...prev.providers, created] }));
    setActiveProviderId(created.id);
    setAddingNew(false);
    setShowKeyText(false);
    setStatusBanner({
      kind: "ok",
      text: `已新增「${created.name}」。建议把「接口名称」改成好区分的备注（如：付费主号 / 备用号），填入密钥后即可拉取模型。`,
    });
  };

  const handleDeleteProvider = (id: string) => {
    if (draft.providers.length <= 1) return;
    const remaining = draft.providers.filter((p) => p.id !== id);
    const fallbackId = remaining[0].id;
    const fix = (r: TaskRoute): TaskRoute =>
      r.providerId === id ? { ...r, providerId: fallbackId } : r;
    setDraft((prev) => ({
      ...prev,
      providers: remaining,
      generateRoute: fix(prev.generateRoute),
      splitRoute: fix(prev.splitRoute),
      plannerRoute: fix(prev.plannerRoute),
    }));
    if (activeProviderId === id) setActiveProviderId(fallbackId);
  };

  const handleFetchModels = async () => {
    if (!activeProvider) return;
    setFetchingModels(true);
    setStatusBanner(null);
    try {
      const { models, fallbackNote } = await workshopTransport.listModels(activeProvider);
      updateProvider(activeProvider.id, { cachedModels: models });
      if (fallbackNote) {
        setStatusBanner({ kind: "ok", text: fallbackNote });
      } else if (models.length === 0) {
        setStatusBanner({ kind: "error", text: "接口返回模型列表为空，请检查 Base URL。" });
      } else {
        setStatusBanner({
          kind: "ok",
          text: `「${activeProvider.name}」已拉取 ${models.length} 个模型。`,
        });
      }
    } catch (err) {
      setStatusBanner({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setFetchingModels(false);
    }
  };

  const handleImportFromElaina = async () => {
    setImportingElaina(true);
    setStatusBanner(null);
    try {
      const imported = await workshopTransport.importElainaProviders();
      if (imported.length === 0) {
        setStatusBanner({
          kind: "error",
          text: "未在 Config/setting.yaml 中检测到可导入的接口。",
        });
        return;
      }
      setDraft((prev) => {
        const merged = [...prev.providers];
        for (const item of imported) {
          const idx = merged.findIndex(
            (p) => p.id === item.id || (p.name === item.name && p.protocol === item.protocol),
          );
          if (idx >= 0) {
            merged[idx] = {
              ...merged[idx],
              ...item,
              cachedModels:
                item.cachedModels && item.cachedModels.length > 0
                  ? item.cachedModels
                  : merged[idx].cachedModels,
            };
          } else {
            merged.push(item);
          }
        }
        return { ...prev, providers: merged };
      });
      setActiveProviderId(imported[0].id);
      setStatusBanner({
        kind: "ok",
        text: `已从伊蕾娜配置导入 ${imported.length} 个接口（${imported.map((i) => i.name).join("、")}）。`,
      });
    } catch (err) {
      setStatusBanner({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setImportingElaina(false);
    }
  };

  const handleImportProvidersJson = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text());
      const list: any[] = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.providers)
          ? parsed.providers
          : [];
      if (list.length === 0) throw new Error("JSON 中未找到 providers 数组");
      const valid: ApiProviderConfig[] = list
        .filter((p) => p && typeof p.baseUrl === "string")
        .map((p, idx) => ({
          id: String(p.id || `imported_${Date.now()}_${idx}`),
          name: String(p.name || `导入接口 ${idx + 1}`),
          protocol:
            p.protocol === "vertex_ai" || p.protocol === "openai_compat" ? p.protocol : "gemini",
          baseUrl: String(p.baseUrl),
          apiKey: String(p.apiKey || ""),
          cachedModels: Array.isArray(p.cachedModels) ? p.cachedModels : [],
        }));
      setDraft((prev) => ({ ...prev, providers: [...prev.providers, ...valid] }));
      if (valid[0]) setActiveProviderId(valid[0].id);
      setStatusBanner({ kind: "ok", text: `已批量导入 ${valid.length} 个接口配置。` });
    } catch (err) {
      setStatusBanner({
        kind: "error",
        text: `导入 JSON 失败：${err instanceof Error ? err.message : String(err)}`,
      });
    }
  };

  const handleExportProvidersJson = () => {
    const blob = new Blob([JSON.stringify({ providers: draft.providers }, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "grimoire-atelier-providers.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const renderRouteSelector = (
    routeKey: string,
    title: string,
    subtitle: string,
    role: "image" | "planner",
    route: TaskRoute,
    onChange: (next: TaskRoute) => void,
  ) => {
    const provider =
      draft.providers.find((p) => p.id === route.providerId) || draft.providers[0];
    const sortedModels = sortModelsForRole(provider?.cachedModels || [], role);
    const hasMatch = sortedModels.some((m) => m.id === route.model);
    const useManualInput = sortedModels.length === 0 || Boolean(manualModelRoute[routeKey]);

    return (
      <div className="rounded-xl border border-[#C4A265]/35 bg-[#FBF8F2]/80 p-3 flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="font-bold text-[#2A2233]">{title}</span>
          <span className="text-[10px] text-[#6C5F58]">{subtitle}</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {/* Provider picker with masked key fingerprint so duplicate APIs are unmistakable */}
          <select
            value={provider?.id || ""}
            onChange={(e) => {
              const nextProv = draft.providers.find((p) => p.id === e.target.value);
              const firstModel =
                sortModelsForRole(nextProv?.cachedModels || [], role)[0]?.id || route.model;
              onChange({ providerId: e.target.value, model: firstModel });
            }}
            className="rounded-lg border border-[#C4A265]/45 bg-white/85 px-2.5 py-1.5 text-xs"
          >
            {draft.providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {keyFingerprint(p.apiKey)}
              </option>
            ))}
          </select>

          {/* Clean single model control: dropdown OR manual input */}
          <div className="flex gap-1.5 items-center">
            {useManualInput ? (
              <input
                type="text"
                value={route.model}
                onChange={(e) => onChange({ ...route, model: e.target.value })}
                placeholder="输入模型 ID"
                className="flex-1 min-w-0 rounded-lg border border-[#C4A265]/45 bg-white/85 px-2.5 py-1.5 text-xs font-mono"
              />
            ) : (
              <select
                value={hasMatch ? route.model : "__custom__"}
                onChange={(e) => {
                  if (e.target.value === "__custom__") {
                    setManualModelRoute((prev) => ({ ...prev, [routeKey]: true }));
                  } else {
                    onChange({ ...route, model: e.target.value });
                  }
                }}
                className="flex-1 min-w-0 rounded-lg border border-[#C4A265]/45 bg-white/85 px-2.5 py-1.5 text-xs"
              >
                {!hasMatch && (
                  <option value="__custom__">{route.model || "手动输入模型..."}</option>
                )}
                {sortedModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id}
                  </option>
                ))}
                <option value="__custom__">✎ 手动输入其他模型...</option>
              </select>
            )}
            {sortedModels.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  setManualModelRoute((prev) => ({ ...prev, [routeKey]: !prev[routeKey] }))
                }
                title={useManualInput ? "切换回已拉取下拉列表" : "切换为手动输入模型名"}
                className="shrink-0 p-1.5 rounded-lg border border-[#C4A265]/45 bg-[#EFE7D8]/70 text-[#6C5F58] hover:text-[#2A2233]"
              >
                <Pencil className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#18131E]/65 backdrop-blur-sm p-4">
      <div className="w-full max-w-2xl rounded-2xl border border-[#C4A265]/65 parchment-surface shadow-2xl overflow-hidden text-[#2A2233]">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#C4A265]/35 bg-[#FBF8F2]/85">
          <div>
            <div className="text-[10px] tracking-[0.22em] uppercase text-[#9C7A3F] font-semibold">
              ARCANA CIRCUITS · 多回路与模型配置
            </div>
            <h2 className="text-base font-bold font-grimoire tracking-wide">
              接口管理（Gemini / GCP Vertex AI / OpenAI 兼容）
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#6C5F58] hover:bg-[#C4A265]/15"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 flex flex-col gap-4 max-h-[78vh] overflow-y-auto atelier-scroll text-xs">
          {/* Provider bar + inline "+ 新增接口" */}
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-[#4B3F46]">已配置接口（点击切换编辑）</span>
              <div className="flex flex-wrap items-center gap-1.5">
                {health?.canImportElainaConfig && (
                  <button
                    type="button"
                    onClick={() => void handleImportFromElaina()}
                    disabled={importingElaina}
                    className="flex items-center gap-1 rounded-lg border border-[#C4A265]/60 bg-[#C4A265]/14 px-2.5 py-1 text-[11px] font-semibold text-[#6E5120] hover:bg-[#C4A265]/24"
                  >
                    <Sparkles className="w-3 h-3" />
                    {importingElaina ? "导入中..." : "从伊蕾娜导入接口"}
                  </button>
                )}
                <input
                  ref={importJsonRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) void handleImportProvidersJson(f);
                  }}
                />
                <button
                  type="button"
                  onClick={() => importJsonRef.current?.click()}
                  className="flex items-center gap-1 rounded-lg border border-[#C4A265]/45 bg-[#FBF8F2] px-2 py-1 text-[11px] hover:bg-[#EFE7D8]"
                >
                  <Upload className="w-3 h-3 text-[#9C7A3F]" />
                  导入 JSON
                </button>
                <button
                  type="button"
                  onClick={handleExportProvidersJson}
                  className="flex items-center gap-1 rounded-lg border border-[#C4A265]/45 bg-[#FBF8F2] px-2 py-1 text-[11px] hover:bg-[#EFE7D8]"
                >
                  <Download className="w-3 h-3 text-[#9C7A3F]" />
                  导出 JSON
                </button>
              </div>
            </div>

            {/* Provider pills showing name + masked key fingerprint + inline "+ 新增接口" */}
            <div className="flex flex-wrap items-center gap-1.5">
              {draft.providers.map((p) => {
                const isSelected = p.id === activeProvider?.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setActiveProviderId(p.id);
                      setAddingNew(false);
                      setShowKeyText(false);
                      setStatusBanner(null);
                    }}
                    className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs transition-all ${
                      isSelected
                        ? "border-[#9C7A3F] bg-[#2A2233] text-[#F5F0E8] font-semibold"
                        : "border-[#C4A265]/45 bg-[#FBF8F2] text-[#4B3F46] hover:bg-[#EFE7D8]"
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        p.apiKey.trim() ? "bg-[#65A35A]" : "bg-[#C4A265]/50"
                      }`}
                    />
                    <span>{p.name}</span>
                    <span
                      className={`text-[10px] font-mono ${
                        isSelected ? "text-[#C4A265]" : "text-[#8A7B70]"
                      }`}
                    >
                      {keyFingerprint(p.apiKey)}
                    </span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setAddingNew((v) => !v)}
                className={`flex items-center gap-1 rounded-xl border border-dashed px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                  addingNew
                    ? "border-[#9C7A3F] bg-[#C4A265]/20 text-[#2A2233]"
                    : "border-[#C4A265]/70 bg-[#FBF8F2]/60 text-[#7A5926] hover:bg-[#EFE7D8]"
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                新增接口
              </button>
            </div>

            {/* On-demand quick template picker: ONLY visible when user clicks "+ 新增接口" */}
            {addingNew && (
              <div className="rounded-xl border border-[#C4A265]/60 bg-[#FBF8F2] p-3 flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-[#4B3F46]">
                    选择要新增的接口模板（会自动填充默认地址）
                  </span>
                  <button
                    type="button"
                    onClick={() => setAddingNew(false)}
                    className="text-[11px] text-[#6C5F58] hover:text-[#2A2233]"
                  >
                    收起
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {PROVIDER_PRESETS.map((preset) => (
                    <button
                      key={preset.key}
                      type="button"
                      onClick={() => handleCreateFromPreset(preset.key)}
                      className="rounded-lg border border-[#C4A265]/40 bg-[#EFE7D8]/50 hover:bg-[#C4A265]/18 px-3 py-2 text-left transition-colors"
                    >
                      <div className="font-semibold text-xs text-[#2A2233]">{preset.label}</div>
                      <div className="text-[10px] text-[#6C5F58] truncate mt-0.5">
                        {preset.keyHint}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Active Provider Editor */}
          {activeProvider && (
            <div className="rounded-xl border border-[#C4A265]/45 bg-[#FBF8F2]/85 p-3.5 flex flex-col gap-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-semibold text-[#4B3F46]">
                    接口名称（自定义备注，方便区分多账号）
                  </label>
                  <input
                    type="text"
                    value={activeProvider.name}
                    onChange={(e) => updateProvider(activeProvider.id, { name: e.target.value })}
                    placeholder="例如：Google 付费主号 / 备用号"
                    className="rounded-lg border border-[#C4A265]/45 bg-white/85 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-semibold text-[#4B3F46]">协议类型</label>
                  <div className="flex gap-1.5">
                    <select
                      value={activeProvider.protocol}
                      onChange={(e) =>
                        handleProtocolChange(activeProvider, e.target.value as ProviderProtocol)
                      }
                      className="flex-1 rounded-lg border border-[#C4A265]/45 bg-white/85 px-2 py-1.5 text-xs"
                    >
                      {(Object.keys(PROTOCOL_LABELS) as ProviderProtocol[]).map((proto) => (
                        <option key={proto} value={proto}>
                          {PROTOCOL_LABELS[proto]}
                        </option>
                      ))}
                    </select>
                    {draft.providers.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleDeleteProvider(activeProvider.id)}
                        title="删除此接口"
                        className="p-1.5 rounded-lg border border-[#9A3342]/35 text-[#9A3342] hover:bg-[#9A3342]/10"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-semibold text-[#4B3F46]">API Base URL</label>
                  {activeProvider.protocol === "vertex_ai" && (
                    <div className="flex gap-2 text-[10px]">
                      <button
                        type="button"
                        onClick={() =>
                          updateProvider(activeProvider.id, {
                            baseUrl: "https://aiplatform.googleapis.com/v1/publishers/google",
                          })
                        }
                        className="text-[#9C7A3F] hover:underline"
                      >
                        填入 Express 端点
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateProvider(activeProvider.id, {
                            baseUrl:
                              "https://us-central1-aiplatform.googleapis.com/v1/projects/YOUR_PROJECT_ID/locations/us-central1/publishers/google",
                          })
                        }
                        className="text-[#9C7A3F] hover:underline"
                      >
                        填入项目端点模板
                      </button>
                    </div>
                  )}
                </div>
                <input
                  type="text"
                  value={activeProvider.baseUrl}
                  onChange={(e) => updateProvider(activeProvider.id, { baseUrl: e.target.value })}
                  className="rounded-lg border border-[#C4A265]/45 bg-white/85 px-2.5 py-1.5 text-xs font-mono"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-semibold text-[#4B3F46] flex items-center gap-1">
                    <KeyRound className="w-3.5 h-3.5 text-[#9C7A3F]" />
                    {activeProvider.protocol === "vertex_ai"
                      ? "API Key / OAuth Token / GCP Service Account JSON"
                      : "API Key"}
                    {activeProvider.apiKey.trim() && (
                      <span className="ml-1 font-mono text-[10px] text-[#9C7A3F]">
                        ({keyFingerprint(activeProvider.apiKey)})
                      </span>
                    )}
                  </label>
                  {activeProvider.protocol === "vertex_ai" && (
                    <>
                      <input
                        ref={saFileRef}
                        type="file"
                        accept="application/json,.json"
                        className="hidden"
                        onChange={async (e) => {
                          const f = e.target.files?.[0];
                          e.target.value = "";
                          if (!f) return;
                          const txt = await f.text();
                          updateProvider(activeProvider.id, { apiKey: txt.trim() });
                          setStatusBanner({
                            kind: "ok",
                            text: `已载入服务账号 JSON（${f.name}）。`,
                          });
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => saFileRef.current?.click()}
                        className="flex items-center gap-1 text-[10px] font-semibold text-[#9C7A3F] hover:underline"
                      >
                        <FileJson className="w-3 h-3" />
                        导入 GCP .json 密钥文件
                      </button>
                    </>
                  )}
                </div>

                <div className="flex gap-1.5">
                  <div className="relative flex-1">
                    <input
                      type={showKeyText ? "text" : "password"}
                      value={activeProvider.apiKey}
                      onChange={(e) => updateProvider(activeProvider.id, { apiKey: e.target.value })}
                      placeholder={
                        activeProvider.protocol === "vertex_ai"
                          ? "粘贴 AQ... Express 密钥、ya29... Token 或服务账号 JSON"
                          : activeProvider.protocol === "gemini"
                            ? "粘贴 AIza... Gemini API Key"
                            : "粘贴 sk-... Bearer API Key"
                      }
                      className="w-full rounded-lg border border-[#C4A265]/45 bg-white/85 pl-2.5 pr-8 py-1.5 text-xs font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKeyText((v) => !v)}
                      title={showKeyText ? "隐藏密钥" : "显示密钥以便核对"}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[#6C5F58] hover:text-[#2A2233]"
                    >
                      {showKeyText ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleFetchModels()}
                    disabled={fetchingModels}
                    className="shrink-0 flex items-center gap-1.5 rounded-lg border border-[#C4A265]/60 bg-[#EFE7D8] px-3 py-1.5 text-xs font-semibold hover:bg-[#E5D9C3] disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 text-[#9C7A3F] ${fetchingModels ? "animate-spin" : ""}`}
                    />
                    {fetchingModels ? "拉取中..." : "拉取模型列表"}
                  </button>
                </div>
              </div>

              {statusBanner && (
                <div
                  className={`flex items-start gap-1.5 text-[11px] px-2.5 py-2 rounded-lg border ${
                    statusBanner.kind === "ok"
                      ? "border-[#4A6B44]/35 bg-[#4A6B44]/10 text-[#3C5837]"
                      : "border-[#9A3342]/35 bg-[#9A3342]/10 text-[#9A3342]"
                  }`}
                >
                  {statusBanner.kind === "ok" ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  )}
                  <span className="break-all">{statusBanner.text}</span>
                </div>
              )}
            </div>
          )}

          {/* Independent Task Route Assignments */}
          <div className="flex flex-col gap-2.5">
            <div className="font-bold text-[#4B3F46]">任务路由分配（可混搭不同接口与模型）</div>
            {renderRouteSelector(
              "generate",
              "1. 立绘生图（一条龙创作）",
              "支持多参考图生成全身立绘",
              "image",
              draft.generateRoute,
              (next) => setDraft((prev) => ({ ...prev, generateRoute: next })),
            )}
            {renderRouteSelector(
              "split",
              "2. 图像拆层（精细部件提取）",
              "建议使用具备修图/透明输出能力的模型",
              "image",
              draft.splitRoute,
              (next) =>
                setDraft((prev) => ({
                  ...prev,
                  splitRoute: next,
                  splitPoolProviderIds: (prev.splitPoolProviderIds || []).filter(
                    (id) => id !== next.providerId,
                  ),
                  imageSize: normalizeImageSizeForModel(next.model, prev.imageSize),
                  transparentBg: inferModelCapabilities(next.model).supportsNativeTransparent
                    ? prev.transparentBg
                    : false,
                })),
            )}
            {draft.providers.filter(
              (p) => p.id !== draft.splitRoute.providerId && p.apiKey.trim().length > 0,
            ).length > 0 && (
              <div className="rounded-xl border border-[#C4A265]/40 bg-[#EFE7D8]/55 px-3 py-2 flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-[#4B3F46]">
                    多账号拆层并发池（轮询分摊 + 429 自动故障切换）
                  </span>
                  <span className="text-[10px] text-[#9C7A3F]">
                    共 {1 + (draft.splitPoolProviderIds?.length || 0)} 个账号参与拆层
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {draft.providers
                    .filter(
                      (p) => p.id !== draft.splitRoute.providerId && p.apiKey.trim().length > 0,
                    )
                    .map((p) => {
                      const checked = (draft.splitPoolProviderIds || []).includes(p.id);
                      return (
                        <label
                          key={p.id}
                          className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] cursor-pointer transition-colors ${
                            checked
                              ? "border-[#9C7A3F] bg-[#C4A265]/22 text-[#2A2233] font-semibold"
                              : "border-[#C4A265]/35 bg-[#FBF8F2]/80 text-[#5C4E46] hover:bg-[#EFE7D8]"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const on = e.target.checked;
                              setDraft((prev) => {
                                const cur = prev.splitPoolProviderIds || [];
                                return {
                                  ...prev,
                                  splitPoolProviderIds: on
                                    ? Array.from(new Set([...cur, p.id]))
                                    : cur.filter((id) => id !== p.id),
                                };
                              });
                            }}
                            className="accent-[#9C7A3F]"
                          />
                          <span>{p.name}</span>
                        </label>
                      );
                    })}
                </div>
                <div className="text-[10px] text-[#6C5F58]">
                  勾选同模型的备用账号后，可在顶栏直接开 6路 / 8路并发（每个账号均匀分摊，遇 429 自动切换）。
                </div>
              </div>
            )}
            {renderRouteSelector(
              "planner",
              "3. 视觉图层规划（AI 看图分部件）",
              "Gemini / GCP / GPT / Qwen 视觉模型均可",
              "planner",
              draft.plannerRoute,
              (next) => setDraft((prev) => ({ ...prev, plannerRoute: next })),
            )}
          </div>

          {/* Model-aware resolution & transparency */}
          <div className="rounded-xl border border-[#C4A265]/35 bg-[#FBF8F2]/75 p-3 flex flex-col gap-2.5">
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-semibold text-[#4B3F46]">拆层 / 生图分辨率</label>
                <span className="text-[10px] text-[#9C7A3F]">随拆层模型自动适配</span>
              </div>
              <select
                value={draft.imageSize}
                disabled={splitModelCaps.supportedSizes.length === 0}
                onChange={(e) =>
                  setDraft((s) => ({
                    ...s,
                    imageSize: e.target.value as ImageResolutionOption,
                  }))
                }
                className="rounded-lg border border-[#C4A265]/45 bg-[#FBF8F2] px-2.5 py-1.5 text-xs disabled:opacity-60"
              >
                <option value="auto">随模型默认（不强制指定 imageSize）</option>
                {splitModelCaps.supportedSizes.map((sz) => (
                  <option key={sz} value={sz}>
                    {SIZE_LABELS[sz]}
                  </option>
                ))}
              </select>
              <span className="text-[10px] text-[#6C5F58]">{splitModelCaps.sizeHint}</span>
            </div>

            <label className="flex items-start gap-2 cursor-pointer pt-2 border-t border-[#C4A265]/20">
              <input
                type="checkbox"
                checked={draft.transparentBg}
                onChange={(e) => setDraft((s) => ({ ...s, transparentBg: e.target.checked }))}
                className="accent-[#9C7A3F] mt-0.5"
              />
              <div>
                <div className="font-semibold text-[#2A2233]">
                  拆层请求原生透明底（Alpha）
                  {!splitModelCaps.supportsNativeTransparent && (
                    <span className="ml-1.5 text-[10px] font-normal text-[#9C7A3F]">
                      · 当前模型建议关闭，改用纯绿幕色度抠图（保护银发/白衣）
                    </span>
                  )}
                </div>
                <div className="text-[10px] text-[#6C5F58]">
                  推荐使用 `gemini-nano-banana-3`（原生透明 2K + 高深度思考）；常规模型关闭后自动使用纯绿幕 `#00FF00` 色度抠图与去绿边。
                </div>
              </div>
            </label>

            <label className="flex items-start gap-2 cursor-pointer pt-2 border-t border-[#C4A265]/20">
              <input
                type="checkbox"
                checked={Boolean(draft.useFiducialMarkers)}
                onChange={(e) =>
                  setDraft((s) => ({ ...s, useFiducialMarkers: e.target.checked }))
                }
                className="accent-[#9C7A3F] mt-0.5"
              />
              <div>
                <div className="font-semibold text-[#2A2233]">
                  启用四角霓虹校准方块（可选兜底，默认关闭）
                </div>
                <div className="text-[10px] text-[#6C5F58]">
                  默认使用无干扰的「边缘互相关纯平移微调 + 1:1 紧裁」锁位，避免角标分散注意力或重采样发软；仅在个别大件发生严重缩放跑偏时开启。
                </div>
              </div>
            </label>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 px-5 py-3 border-t border-[#C4A265]/35 bg-[#FBF8F2]/85">
          <span className="text-[11px] text-[#4A6B44] flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5" />
            所有修改已实时自动保存到本地，刷新页面不会丢失
          </span>
          <button
            type="button"
            onClick={() => {
              onChange(
                {
                  ...draft,
                  imageSize: normalizeImageSizeForModel(draft.splitRoute.model, draft.imageSize),
                },
                true,
              );
              onClose();
            }}
            className="rounded-xl bg-[#2A2233] text-[#F5F0E8] px-5 py-2 text-xs font-semibold hover:bg-[#3A2F46]"
          >
            完成
          </button>
        </div>
      </div>
    </div>
  );
};
