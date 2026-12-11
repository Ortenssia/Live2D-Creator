import React, { useEffect, useRef, useState } from "react";
import {
  X,
  Send,
  Loader2,
  Check,
  Sparkles,
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  AlertCircle,
  Trash2,
} from "lucide-react";
import type {
  CopilotMessage,
  LabeledReferenceImage,
  WorkshopSettings,
} from "../types";
import { ensureDataUrl, findProviderForRoute, workshopTransport } from "../services/transport";

interface AtelierCopilotDrawerProps {
  open: boolean;
  messages: CopilotMessage[];
  targetLabel: string;
  targetImageUrl: string | null;
  targetScope: "illustration" | "layer";
  useSplitRoute: boolean;
  identityReferences: LabeledReferenceImage[];
  settings: WorkshopSettings;
  onAppendMessage: (msg: CopilotMessage) => void;
  onClearMessages: () => void;
  onApplyRefinedImage: (imageDataUrl: string, autoMatteRecommended: boolean) => void;
  onClose: () => void;
}

const QUICK_CHIPS = [
  "去掉多余的背包或杂物，自然补全被遮挡的衣服",
  "修整双手手指细节，保持五指自然清晰",
  "清理边缘杂色与溢色，让轮廓更利落",
  "让表情更柔和自然，其余部位严格保持不变",
];

function LiveTimer({ startedAt }: { startedAt: number }) {
  const [sec, setSec] = useState(() => Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
  useEffect(() => {
    const t = window.setInterval(
      () => setSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000))),
      500,
    );
    return () => window.clearInterval(t);
  }, [startedAt]);
  return <span className="font-mono text-[10px] text-[#9C7A3F]">{sec}s</span>;
}

export const AtelierCopilotDrawer: React.FC<AtelierCopilotDrawerProps> = ({
  open,
  messages,
  targetLabel,
  targetImageUrl,
  targetScope,
  useSplitRoute,
  identityReferences,
  settings,
  onAppendMessage,
  onClearMessages,
  onApplyRefinedImage,
  onClose,
}) => {
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [overrideTargetImage, setOverrideTargetImage] = useState<string | null>(null);
  const [collapsedCards, setCollapsedCards] = useState<Record<string, boolean>>({});
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setOverrideTargetImage(null);
  }, [targetImageUrl]);

  useEffect(() => {
    if (open) {
      scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
    }
  }, [open, messages.length, sending]);

  if (!open) return null;

  const workingImage = overrideTargetImage || targetImageUrl;
  const route = useSplitRoute ? settings.splitRoute : settings.generateRoute;
  const provider = findProviderForRoute(settings, route);

  const handleSend = async (customText?: string) => {
    const text = (customText ?? input).trim();
    if (!text || !workingImage || sending) return;

    const userMsg: CopilotMessage = {
      id: `u_${Date.now()}`,
      role: "user",
      text,
      createdAt: Date.now(),
    };
    onAppendMessage(userMsg);
    if (!customText) setInput("");
    setSending(true);

    const startedAt = Date.now();
    try {
      const targetDataUrl = await ensureDataUrl(workingImage);
      const idRefs = await Promise.all(
        identityReferences.slice(0, 2).map(async (r) => ({
          ...r,
          dataUrl: await ensureDataUrl(r.dataUrl),
        })),
      );
      const history = messages
        .filter((m) => (m.role === "user" || m.role === "assistant") && m.status !== "error")
        .slice(-6)
        .map((m) => ({
          role: m.role === "user" ? ("user" as const) : ("assistant" as const),
          text: m.text,
        }));

      const res = await workshopTransport.refineImage(
        {
          targetImage: targetDataUrl,
          identityReferences: idRefs,
          instruction: text,
          history,
          targetScope,
          useSplitRoute,
        },
        settings,
      );

      const nextVer =
        messages.filter((m) => m.role === "assistant" && Boolean(m.imageUrl)).length + 1;
      const dur = Number(((Date.now() - startedAt) / 1000).toFixed(1));
      setOverrideTargetImage(res.imageDataUrl);
      onAppendMessage({
        id: `a_${Date.now()}`,
        role: "assistant",
        title: `精修结果 V${nextVer} · ${targetLabel}`,
        text: `已完成微调（${dur}s）。可以直接点「采纳此版」应用，或继续对话追改。`,
        status: "done",
        durationSec: dur,
        imageUrl: res.imageDataUrl,
        targetScope,
        version: nextVer,
        createdAt: Date.now(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onAppendMessage({
        id: `e_${Date.now()}`,
        role: "assistant",
        title: "微调失败",
        text: msg,
        status: "error",
        createdAt: Date.now(),
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <aside className="w-[400px] max-w-[92vw] shrink-0 h-full min-h-0 border-l border-[#C4A265]/55 parchment-surface shadow-xl flex flex-col text-[#2A2233]">
      {/* Header */}
      <div className="px-4 py-3 border-b border-[#C4A265]/35 bg-[#FBF8F2]/90 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-[#9C7A3F]" />
            <span className="text-sm font-bold font-grimoire tracking-wide">魔导助手 · 流程与微调</span>
          </div>
          <div className="text-[10px] text-[#6C5F58] truncate mt-0.5">
            目标：{targetLabel} · {provider?.name || "未配置"} / {route.model}
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {messages.length > 0 && (
            <button
              type="button"
              onClick={onClearMessages}
              title="清空对话与流程记录"
              className="p-1.5 rounded-lg text-[#6C5F58] hover:bg-[#C4A265]/15"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#6C5F58] hover:bg-[#C4A265]/15"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Conversational Stream (Gemini-style workflow cards + refinement dialogue) */}
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto atelier-scroll p-3.5 space-y-3 text-xs">
        {messages.length === 0 ? (
          <div className="space-y-3 py-4">
            <div className="rounded-2xl border border-[#C4A265]/35 bg-[#FBF8F2]/90 p-3.5 text-[11px] text-[#5C4E46] leading-relaxed">
              <div className="font-bold text-[#2A2233] mb-1">✦ 实时工作流与对话精修合一</div>
              每一次 AI 规划、批量拆层、连抽生图都会像 Gemini 对话步骤一样自动记录在这里；对当前立绘或图层有任何瑕疵，也可以直接打字让我局部微调。
            </div>

            {workingImage && (
              <div className="space-y-1.5">
                <div className="text-[10px] font-semibold text-[#6C5F58] px-1">快捷微调指令：</div>
                {QUICK_CHIPS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    disabled={sending}
                    onClick={() => void handleSend(chip)}
                    className="w-full text-left rounded-xl border border-[#C4A265]/40 bg-[#FBF8F2]/85 hover:bg-[#EFE7D8] px-3 py-2 text-[11px] text-[#3A2F46] transition-colors"
                  >
                    <Sparkles className="w-3 h-3 inline mr-1.5 text-[#9C7A3F]" />
                    {chip}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          messages.map((msg) => {
            // 1. User message bubble
            if (msg.role === "user") {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[86%] rounded-2xl rounded-tr-sm bg-[#2A2233] text-[#F5F0E8] px-3.5 py-2 text-xs leading-relaxed shadow-xs">
                    {msg.text}
                  </div>
                </div>
              );
            }

            // 2. Gemini-style collapsible Workflow Step Card
            if (msg.role === "workflow") {
              const isCollapsed = Boolean(collapsedCards[msg.id]);
              return (
                <div
                  key={msg.id}
                  className="rounded-2xl border border-[#C4A265]/42 bg-[#FBF8F2]/95 overflow-hidden shadow-xs"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedCards((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                    }
                    className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-[#EFE7D8]/50 transition-colors"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {msg.status === "running" ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#9C7A3F] shrink-0" />
                      ) : msg.status === "error" ? (
                        <AlertCircle className="w-3.5 h-3.5 text-[#9A3342] shrink-0" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#4A6B44] shrink-0" />
                      )}
                      <span className="font-bold text-[#2A2233] truncate">
                        {msg.title || "工作流执行"}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {msg.status === "running" && msg.startedAt ? (
                        <LiveTimer startedAt={msg.startedAt} />
                      ) : typeof msg.durationSec === "number" ? (
                        <span className="font-mono text-[10px] text-[#6C5F58]">
                          {msg.durationSec}s
                        </span>
                      ) : null}
                      {isCollapsed ? (
                        <ChevronRight className="w-3.5 h-3.5 text-[#6C5F58]" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-[#6C5F58]" />
                      )}
                    </div>
                  </button>

                  {!isCollapsed && (
                    <div className="px-3 pb-2.5 pt-0.5 border-t border-[#C4A265]/20 space-y-1.5">
                      {msg.text && (
                        <div
                          className={`text-[11px] leading-relaxed ${
                            msg.status === "error" ? "text-[#9A3342]" : "text-[#5C4E46]"
                          }`}
                        >
                          {msg.text}
                        </div>
                      )}
                      {msg.steps && msg.steps.length > 0 && (
                        <div className="space-y-1 max-h-40 overflow-y-auto atelier-scroll pr-1">
                          {msg.steps.map((step) => (
                            <div
                              key={step.id}
                              className="flex items-start gap-1.5 text-[11px] text-[#4B3F46]"
                            >
                              {step.status === "running" ? (
                                <Loader2 className="w-3 h-3 animate-spin text-[#9C7A3F] mt-0.5 shrink-0" />
                              ) : step.status === "error" ? (
                                <AlertCircle className="w-3 h-3 text-[#9A3342] mt-0.5 shrink-0" />
                              ) : (
                                <Check className="w-3 h-3 text-[#4A6B44] mt-0.5 shrink-0" />
                              )}
                              <div className="min-w-0 flex-1">
                                <span className="font-medium">{step.label}</span>
                                {step.detail && (
                                  <span className="ml-1.5 text-[10px] text-[#7A6B62]">
                                    {step.detail}
                                  </span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            }

            // 3. Assistant refinement reply + preview card
            return (
              <div key={msg.id} className="flex flex-col items-start gap-1.5">
                <div
                  className={`max-w-[92%] rounded-2xl rounded-tl-sm px-3.5 py-2 text-xs leading-relaxed ${
                    msg.status === "error"
                      ? "bg-[#9A3342]/10 border border-[#9A3342]/35 text-[#9A3342]"
                      : "bg-[#FBF8F2] border border-[#C4A265]/42 text-[#2A2233]"
                  }`}
                >
                  {msg.title && <div className="font-bold text-[11px] mb-0.5">{msg.title}</div>}
                  <div>{msg.text}</div>
                </div>

                {msg.imageUrl && (
                  <div className="w-[86%] rounded-2xl border border-[#C4A265]/55 bg-[#1D1922] overflow-hidden shadow-md">
                    <div className="checker-dark p-2 flex items-center justify-center max-h-64">
                      <img
                        src={msg.imageUrl}
                        alt={msg.title || "Refined"}
                        className="max-h-60 max-w-full object-contain"
                      />
                    </div>
                    <div className="px-3 py-2 bg-[#241E2B] flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-[#C4A265] font-semibold">
                        {msg.version ? `微调版本 V${msg.version}` : "生成结果"}
                      </span>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => setOverrideTargetImage(msg.imageUrl!)}
                          className="rounded-md border border-white/15 px-2 py-1 text-[10px] text-[#E6DFEA] hover:bg-white/10"
                        >
                          以此继续改
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onApplyRefinedImage(
                              msg.imageUrl!,
                              useSplitRoute ? !settings.transparentBg : false,
                            )
                          }
                          className="flex items-center gap-1 rounded-md bg-[#C4A265] text-[#1D1922] px-2.5 py-1 text-[10px] font-bold hover:bg-[#D4B476]"
                        >
                          <Check className="w-3 h-3" />
                          采纳此版
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}

        {sending && (
          <div className="rounded-2xl border border-[#C4A265]/45 bg-[#FBF8F2]/90 px-3.5 py-2.5 flex items-center gap-2 text-xs text-[#9C7A3F]">
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            <span>正在按你的微调指令重绘细节...</span>
          </div>
        )}
      </div>

      {/* Bottom Chat Composer */}
      <div className="p-3 border-t border-[#C4A265]/35 bg-[#FBF8F2]/90 flex flex-col gap-2">
        {workingImage && (
          <div className="flex items-center gap-2 px-1 text-[10px] text-[#6C5F58]">
            <img
              src={workingImage}
              alt=""
              className="w-6 h-8 rounded border border-[#C4A265]/40 object-contain bg-[#1D1922] shrink-0"
            />
            <span className="truncate">
              微调目标：<strong className="text-[#2A2233]">{targetLabel}</strong>
            </span>
          </div>
        )}
        <div className="flex gap-2 items-end">
          <textarea
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            disabled={!workingImage || sending}
            placeholder={
              workingImage
                ? "直接说哪里有瑕疵想改（Enter 发送）..."
                : "先生成或上传一张立绘即可开始对话微调"
            }
            className="flex-1 rounded-xl border border-[#C4A265]/50 bg-white/90 px-3 py-2 text-xs leading-relaxed focus:outline-none focus:ring-1 focus:ring-[#9C7A3F] resize-none"
          />
          <button
            type="button"
            disabled={!workingImage || !input.trim() || sending}
            onClick={() => void handleSend()}
            className="shrink-0 h-10 px-3.5 rounded-xl bg-[#2A2233] text-[#F5F0E8] hover:bg-[#3B3048] disabled:opacity-40 flex items-center justify-center gap-1 text-xs font-semibold"
          >
            {sending ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Send className="w-3.5 h-3.5 text-[#C4A265]" />
            )}
            发送
          </button>
        </div>
      </div>
    </aside>
  );
};
