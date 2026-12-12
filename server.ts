import "dotenv/config";
import express from "express";
import type { Request, Response } from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const DEFAULT_BASE_URL =
  process.env.ATELIER_API_BASE_URL ||
  "https://generativelanguage.googleapis.com/v1beta";

type ProviderProtocol = "gemini" | "vertex_ai" | "openai_compat";

interface RequestProvider {
  id?: string;
  name?: string;
  protocol?: ProviderProtocol;
  baseUrl?: string;
  apiKey?: string;
}

const VERTEX_CURATED_MODELS = [
  { id: "gemini-3.1-flash-image-preview", displayName: "Gemini 3.1 Flash Image (Preview)" },
  { id: "gemini-3-pro-image-preview", displayName: "Gemini 3 Pro Image (Preview)" },
  { id: "gemini-2.5-flash-image", displayName: "Gemini 2.5 Flash Image" },
  { id: "imagen-3.0-generate-002", displayName: "Imagen 3 Generate" },
  { id: "gemini-2.5-pro", displayName: "Gemini 2.5 Pro" },
  { id: "gemini-2.5-flash", displayName: "Gemini 2.5 Flash" },
  { id: "gemini-2.5-flash-lite", displayName: "Gemini 2.5 Flash Lite" },
];

// ── Vertex AI Service Account JWT -> OAuth2 Token Cache ─────────────────

interface CachedToken {
  token: string;
  expiresAtMs: number;
}
const vertexTokenCache = new Map<string, CachedToken>();

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === "string" ? Buffer.from(input, "utf8") : input;
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function stripQuotes(raw: string): string {
  const t = raw.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1);
  }
  return t;
}

function looksLikeJsonFilePath(raw: string): boolean {
  const t = stripQuotes(raw);
  return !t.includes("\n") && !t.includes("\r") && !t.startsWith("{") && t.toLowerCase().endsWith(".json");
}

async function mintVertexServiceAccountToken(rawCredential: string): Promise<string> {
  let content = rawCredential.trim();
  if (looksLikeJsonFilePath(content)) {
    const filePath = stripQuotes(content);
    const stat = fs.statSync(filePath);
    if (stat.size > 256 * 1024) {
      throw new Error("Service Account JSON 文件超过 256 KiB 上限");
    }
    content = fs.readFileSync(filePath, "utf8");
  }
  const sa = JSON.parse(content) as {
    client_email?: string;
    private_key?: string;
    token_uri?: string;
  };
  if (!sa.client_email || !sa.private_key) {
    throw new Error("Service Account JSON 缺少 client_email 或 private_key 字段");
  }
  const tokenUri = sa.token_uri || "https://oauth2.googleapis.com/token";
  const cacheKey = crypto
    .createHash("sha256")
    .update(`${sa.client_email}\0${tokenUri}\0${sa.private_key}`)
    .digest("hex");

  const cached = vertexTokenCache.get(cacheKey);
  if (cached && cached.expiresAtMs - Date.now() > 300_000) {
    return cached.token;
  }

  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/cloud-platform",
      aud: tokenUri,
      iat: now,
      exp: now + 3600,
    }),
  );
  const signingInput = `${header}.${claim}`;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(signingInput);
  signer.end();
  const signature = base64UrlEncode(signer.sign(sa.private_key));
  const assertion = `${signingInput}.${signature}`;

  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion,
  });

  const resp = await fetch(tokenUri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  const text = await resp.text();
  if (!resp.ok) {
    throw new Error(`GCP Service Account 换取 OAuth Token 失败 (HTTP ${resp.status}): ${text.slice(0, 260)}`);
  }
  const json = JSON.parse(text) as { access_token?: string; expires_in?: number };
  if (!json.access_token) {
    throw new Error("GCP OAuth 响应缺少 access_token");
  }
  vertexTokenCache.set(cacheKey, {
    token: json.access_token,
    expiresAtMs: Date.now() + (json.expires_in ?? 3600) * 1000,
  });
  return json.access_token;
}

function normalizeProviderBaseUrl(protocol: ProviderProtocol, rawUrl: string): string {
  let url = (rawUrl || DEFAULT_BASE_URL).trim().replace(/\/+$/, "");
  if (protocol === "gemini") {
    try {
      const parsed = new URL(url);
      if (!parsed.pathname || parsed.pathname === "/") {
        return `${url}/v1beta`;
      }
    } catch {
      // keep raw
    }
    return url;
  }
  if (protocol === "vertex_ai") {
    url = url.replace(/\/models$/, "");
    try {
      const parsed = new URL(url);
      const p = parsed.pathname.replace(/\/+$/, "");
      if (!p) return `${url}/v1/publishers/google`;
      if (p === "/v1" || p === "/v1beta1") return `${url}/publishers/google`;
      if (p.includes("/locations/") && !p.includes("/publishers/")) {
        return `${url}/publishers/google`;
      }
    } catch {
      // keep raw
    }
    return url;
  }
  // openai_compat
  try {
    const parsed = new URL(url);
    if (!parsed.pathname || parsed.pathname === "/") {
      return `${url}/v1`;
    }
  } catch {
    // keep raw
  }
  return url;
}

async function resolveAuthHeaders(
  protocol: ProviderProtocol,
  rawKey: string,
): Promise<Record<string, string>> {
  const key = (rawKey || process.env.ATELIER_API_KEY || process.env.GEMINI_API_KEY || "").trim();
  if (!key) {
    throw new Error("MISSING_API_KEY");
  }
  if (protocol === "gemini") {
    // CRITICAL: Never send Authorization: Bearer to Google AI Studio API keys!
    return { "x-goog-api-key": key };
  }
  if (protocol === "vertex_ai") {
    if (key.startsWith("{") || looksLikeJsonFilePath(key)) {
      const token = await mintVertexServiceAccountToken(key);
      return { Authorization: `Bearer ${token}` };
    }
    if (/^bearer\s+/i.test(key)) {
      return { Authorization: `Bearer ${key.replace(/^bearer\s+/i, "").trim()}` };
    }
    if (key.startsWith("ya29.")) {
      return { Authorization: `Bearer ${key}` };
    }
    // Vertex AI Express API Key (AQ.Ab8...)
    return { "x-goog-api-key": key };
  }
  return { Authorization: `Bearer ${key}` };
}

function resolveProvider(reqProvider?: RequestProvider): {
  protocol: ProviderProtocol;
  baseUrl: string;
  apiKey: string;
} {
  const protocol: ProviderProtocol =
    reqProvider?.protocol === "vertex_ai" || reqProvider?.protocol === "openai_compat"
      ? reqProvider.protocol
      : "gemini";
  const baseUrl = normalizeProviderBaseUrl(protocol, reqProvider?.baseUrl || DEFAULT_BASE_URL);
  const apiKey = (reqProvider?.apiKey || "").trim();
  return { protocol, baseUrl, apiKey };
}

function stripDataUrlPrefix(input: string): { data: string; mimeType: string } {
  const match = input.match(/^data:([^;]+);base64,(.+)$/);
  if (match) return { mimeType: match[1], data: match[2] };
  return { mimeType: "image/png", data: input };
}

function cleanModelName(model: string): string {
  return model
    .trim()
    .replace(/^publishers\/google\/models\//, "")
    .replace(/^models\//, "");
}

async function fetchJsonWithRetry(
  url: string,
  init: RequestInit,
  allowRetry = true,
): Promise<any> {
  const attempts = allowRetry ? 3 : 1;
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 300_000);
      const response = await fetch(url, { ...init, signal: controller.signal });
      clearTimeout(timeout);

      const text = await response.text();
      if (!response.ok) {
        const retryable = allowRetry && (response.status === 429 || response.status === 503);
        const err = new Error(`HTTP ${response.status}: ${text.slice(0, 420)}`);
        if (!retryable || attempt === attempts) throw err;
        await new Promise((r) => setTimeout(r, 1500 * Math.pow(2, attempt - 1)));
        continue;
      }
      return JSON.parse(text);
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const retryable =
        allowRetry && (msg.includes("429") || msg.includes("503") || msg.includes("ECONNRESET"));
      if (!retryable || attempt === attempts) throw err;
      await new Promise((r) => setTimeout(r, 1500 * Math.pow(2, attempt - 1)));
    }
  }
  throw lastError;
}

function formatError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw === "MISSING_API_KEY") {
    return {
      status: 400,
      message: "未配置 API Key / 凭证，请在「回路设定」中为当前接口填入密钥。",
    };
  }
  if (raw.includes("HTTP 401") || raw.includes("HTTP 403") || raw.includes("UNAUTHENTICATED")) {
    return {
      status: 401,
      message: `API 鉴权失败，请检查所选接口类型（Gemini / GCP Vertex / OpenAI）与密钥是否匹配：${raw}`,
    };
  }
  if (raw.includes("HTTP 404") || raw.includes("NOT_FOUND")) {
    return {
      status: 404,
      message: `模型或接口路径不存在 (404)，请核对 Base URL 与模型名：${raw}`,
    };
  }
  if (raw.includes("HTTP 429") || raw.includes("RESOURCE_EXHAUSTED")) {
    return { status: 429, message: "接口触发速率或配额限制 (429)，请稍后重试。" };
  }
  return { status: 500, message: raw || "请求失败，请检查网络与接口配置。" };
}

function mapAspectRatioToOpenAiSize(aspectRatio?: string): string {
  switch (aspectRatio) {
    case "1:1":
      return "1024x1024";
    case "3:2":
    case "16:9":
      return "1536x1024";
    case "2:3":
    case "3:4":
    case "9:16":
    default:
      return "1024x1536";
  }
}

/**
 * Lightweight parser to read the `providers:` section from sibling `../Config/setting.yaml`
 * only when the user explicitly clicks "从伊蕾娜导入接口". Zero extra dependencies.
 */
function parseElainaSettingProviders(yamlText: string): Array<{
  name: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  apiKey: string;
  cachedModels: Array<{ id: string }>;
}> {
  const lines = yamlText.split(/\r?\n/);
  const result: Array<{
    name: string;
    protocol: ProviderProtocol;
    baseUrl: string;
    apiKey: string;
    cachedModels: Array<{ id: string }>;
  }> = [];

  let providersIndent: number | null = null;
  let currentName: string | null = null;
  let inEnabledModels = false;
  let current: {
    api_type?: string;
    base_url?: string;
    api_key?: string;
    enabled_models: string[];
  } = { enabled_models: [] };

  const flush = () => {
    if (!currentName) return;
    if (current.base_url || current.api_key) {
      const t = (current.api_type || "").toLowerCase();
      let protocol: ProviderProtocol = "openai_compat";
      if (t === "vertex_ai" || (current.base_url || "").includes("aiplatform.googleapis.com")) {
        protocol = "vertex_ai";
      } else if (
        t === "gemini" ||
        (current.base_url || "").includes("generativelanguage.googleapis.com")
      ) {
        protocol = "gemini";
      }
      if (t !== "anthropic" && t !== "ollama") {
        result.push({
          name: currentName,
          protocol,
          baseUrl: current.base_url || "",
          apiKey: current.api_key || "",
          cachedModels: current.enabled_models.map((id) => ({ id })),
        });
      }
    }
    currentName = null;
    inEnabledModels = false;
    current = { enabled_models: [] };
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const indent = rawLine.length - rawLine.trimStart().length;

    if (providersIndent === null) {
      if (trimmed === "providers:") {
        providersIndent = indent;
      }
      continue;
    }

    if (indent <= providersIndent) {
      flush();
      providersIndent = null;
      continue;
    }

    const nameIndent = providersIndent + 2;
    const fieldIndent = providersIndent + 4;

    if (indent === nameIndent && trimmed.endsWith(":") && !trimmed.includes(": ")) {
      flush();
      currentName = stripQuotes(trimmed.slice(0, -1));
      continue;
    }

    if (!currentName) continue;

    if (inEnabledModels && trimmed.startsWith("- ")) {
      const modelVal = stripQuotes(trimmed.slice(2).trim());
      if (modelVal) current.enabled_models.push(modelVal);
      continue;
    }

    if (indent === fieldIndent) {
      inEnabledModels = false;
      if (trimmed === "enabled_models:") {
        inEnabledModels = true;
        continue;
      }
      const m = trimmed.match(/^(api_type|base_url|api_key)\s*:\s*(.*)$/);
      if (m) {
        const key = m[1] as "api_type" | "base_url" | "api_key";
        const val = stripQuotes(m[2].replace(/\s+#.*$/, "").trim());
        current[key] = val;
      }
    }
  }
  if (providersIndent !== null) flush();
  return result;
}

const SAFETY_SETTINGS_OFF = [
  { category: "HARM_CATEGORY_HARASSMENT", threshold: "OFF" },
  { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "OFF" },
  { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "OFF" },
  { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "OFF" },
  { category: "HARM_CATEGORY_CIVIC_INTEGRITY", threshold: "OFF" },
];

interface ReferenceImagePayload {
  dataUrl: string;
  label?: string;
  role?: string;
  instruction?: string;
}

function normalizeRefInput(
  raw: string | ReferenceImagePayload,
): ReferenceImagePayload {
  if (typeof raw === "string") return { dataUrl: raw };
  return raw;
}

async function generateImageWithProvider(options: {
  provider: { protocol: ProviderProtocol; baseUrl: string; apiKey: string };
  model: string;
  prompt: string;
  references: Array<string | ReferenceImagePayload>;
  aspectRatio?: string;
  imageSize?: string;
  transparentBg?: boolean;
  thinkingLevel?: "LOW" | "MEDIUM" | "HIGH";
}): Promise<{ imageDataUrl: string; autoMatteRecommended: boolean }> {
  const { provider, prompt, aspectRatio, imageSize, transparentBg, thinkingLevel } = options;
  const normalizedRefs = options.references
    .map(normalizeRefInput)
    .filter((r) => Boolean(r.dataUrl));
  const authHeaders = await resolveAuthHeaders(provider.protocol, provider.apiKey);
  const model = cleanModelName(options.model);
  const effectiveSize = imageSize && imageSize !== "auto" ? imageSize : undefined;

  if (provider.protocol === "openai_compat") {
    const size = mapAspectRatioToOpenAiSize(aspectRatio);
    let data: any;

    const refIndexNotes = normalizedRefs
      .slice(0, 6)
      .map((ref, idx) => {
        if (!ref.role && !ref.instruction && !ref.label) return null;
        return `- Reference Image #${idx + 1}${ref.label ? ` (${ref.label})` : ""}${
          ref.role ? ` [role=${ref.role}]` : ""
        }: ${ref.instruction || "Visual reference"}`;
      })
      .filter(Boolean);
    const enrichedPrompt =
      refIndexNotes.length > 0
        ? `[Reference Image Priority Guide]\n${refIndexNotes.join("\n")}\n\n${prompt}`
        : prompt;

    if (normalizedRefs.length > 0) {
      // Try /images/edits with FormData multipart first, fallback to /images/generations on 404/405/501
      const form = new FormData();
      form.append("model", model);
      form.append("prompt", enrichedPrompt);
      form.append("size", size);
      form.append("n", "1");
      normalizedRefs.slice(0, 6).forEach((ref, idx) => {
        const parsed = stripDataUrlPrefix(ref.dataUrl);
        const bytes = Buffer.from(parsed.data, "base64");
        const blob = new Blob([bytes], { type: parsed.mimeType });
        form.append(normalizedRefs.length > 1 ? "image[]" : "image", blob, `ref_${idx}.png`);
      });

      const editsUrl = `${provider.baseUrl}/images/edits`;
      const resp = await fetch(editsUrl, {
        method: "POST",
        headers: authHeaders,
        body: form,
      });
      if (resp.ok) {
        data = await resp.json();
      } else if (resp.status !== 404 && resp.status !== 405 && resp.status !== 501) {
        const text = await resp.text();
        throw new Error(`HTTP ${resp.status}: ${text.slice(0, 320)}`);
      }
    }

    if (!data) {
      const genUrl = `${provider.baseUrl}/images/generations`;
      data = await fetchJsonWithRetry(
        genUrl,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify({ model, prompt, size, n: 1 }),
        },
        false,
      );
    }

    const item = data?.data?.[0];
    if (item?.b64_json) {
      return {
        imageDataUrl: `data:image/png;base64,${item.b64_json}`,
        autoMatteRecommended: !transparentBg,
      };
    }
    if (item?.url) {
      const imgResp = await fetch(item.url);
      const arr = Buffer.from(await imgResp.arrayBuffer());
      const mime = imgResp.headers.get("content-type") || "image/png";
      return {
        imageDataUrl: `data:${mime};base64,${arr.toString("base64")}`,
        autoMatteRecommended: !transparentBg,
      };
    }
    throw new Error("OpenAI 兼容接口未返回 data[].b64_json 或 data[].url");
  }

  // Gemini / Vertex AI native
  const isImagen = model.toLowerCase().includes("imagen");
  if (isImagen) {
    const url = `${provider.baseUrl}/models/${encodeURIComponent(model)}:predict`;
    const parameters: Record<string, unknown> = { sampleCount: 1 };
    if (aspectRatio) parameters.aspectRatio = aspectRatio;
    const data = await fetchJsonWithRetry(
      url,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          instances: [{ prompt }],
          parameters,
        }),
      },
      false,
    );
    const pred = data?.predictions?.[0];
    const b64 = pred?.bytesBase64Encoded || pred?.image?.bytesBase64Encoded;
    if (!b64) {
      throw new Error("Imagen 未返回图像数据，请调整提示词或重试。");
    }
    return {
      imageDataUrl: `data:${pred?.mimeType || "image/png"};base64,${b64}`,
      autoMatteRecommended: true,
    };
  }

  const url = `${provider.baseUrl}/models/${encodeURIComponent(model)}:generateContent`;
  const parts: Array<Record<string, unknown>> = [];
  normalizedRefs.slice(0, 6).forEach((ref, idx) => {
    if (ref.role || ref.instruction || ref.label) {
      const header = `[Reference Image #${idx + 1}${ref.label ? ` · ${ref.label}` : ""}${
        ref.role ? ` · role=${ref.role}` : ""
      }] ${ref.instruction || ""}`.trim();
      parts.push({ text: header });
    }
    const parsed = stripDataUrlPrefix(ref.dataUrl);
    parts.push({ inlineData: { mimeType: parsed.mimeType, data: parsed.data } });
  });
  parts.push({ text: prompt });

  const supportsNativeTransparent = model.toLowerCase().includes("nano-banana");
  const effectiveTransparent = Boolean(transparentBg && supportsNativeTransparent);

  const imageConfig: Record<string, unknown> = {};
  if (aspectRatio) imageConfig.aspectRatio = aspectRatio;
  if (effectiveSize) imageConfig.imageSize = effectiveSize;
  if (effectiveTransparent) imageConfig.background = "TRANSPARENT";

  const generationConfig: Record<string, unknown> = {
    responseModalities: ["TEXT", "IMAGE"],
  };
  if (Object.keys(imageConfig).length > 0) {
    generationConfig.imageConfig = imageConfig;
  }
  const supportsThinkingLevel = /nano-banana-3|gemini-3/i.test(model);
  if (thinkingLevel && supportsThinkingLevel) {
    generationConfig.thinkingConfig = { thinkingLevel };
  }

  const requestHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    ...(provider.protocol === "gemini" ? { "User-Agent": "aistudio-build" } : {}),
    ...authHeaders,
  };

  let data: any;
  try {
    data = await fetchJsonWithRetry(
      url,
      {
        method: "POST",
        headers: requestHeaders,
        body: JSON.stringify({
          contents: [{ role: "user", parts }],
          generationConfig,
          safetySettings: SAFETY_SETTINGS_OFF,
        }),
      },
      false,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Graceful fallback if a custom Gemini proxy rejects thinkingConfig with HTTP 400
    if (generationConfig.thinkingConfig && /HTTP 400|thinkingConfig|thinkingLevel/i.test(msg)) {
      const fallbackConfig = { ...generationConfig };
      delete fallbackConfig.thinkingConfig;
      data = await fetchJsonWithRetry(
        url,
        {
          method: "POST",
          headers: requestHeaders,
          body: JSON.stringify({
            contents: [{ role: "user", parts }],
            generationConfig: fallbackConfig,
            safetySettings: SAFETY_SETTINGS_OFF,
          }),
        },
        false,
      );
    } else {
      throw err;
    }
  }

  for (const part of data?.candidates?.[0]?.content?.parts ?? []) {
    if (part.thought) continue;
    if (part.inlineData?.data) {
      const mime = part.inlineData.mimeType || "image/png";
      return {
        imageDataUrl: `data:${mime};base64,${part.inlineData.data}`,
        autoMatteRecommended: !effectiveTransparent,
      };
    }
  }
  throw new Error("模型未返回图像数据，请确认所选模型具备图像生成能力或调整提示词。");
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "64mb" }));

  const settingsFilePath = path.resolve(__dirname, ".atelier-settings.json");
  const libraryDir = path.resolve(__dirname, ".atelier-library");
  const libraryIndexPath = path.join(libraryDir, "index.json");
  const workspaceDir = path.resolve(__dirname, ".atelier-workspace");
  const workspaceBlobsDir = path.join(workspaceDir, "blobs");
  const workspaceStatePath = path.join(workspaceDir, "workspace.json");

  const readLibraryIndex = (): Array<{
    id: string;
    name: string;
    category: string;
    prompt: string;
    tags: string[];
    filename: string;
    createdAt: number;
  }> => {
    try {
      if (!fs.existsSync(libraryIndexPath)) return [];
      const parsed = JSON.parse(fs.readFileSync(libraryIndexPath, "utf8"));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  const writeLibraryIndex = (items: unknown[]) => {
    fs.mkdirSync(libraryDir, { recursive: true });
    const tmp = `${libraryIndexPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(items, null, 2), "utf8");
    fs.renameSync(tmp, libraryIndexPath);
  };

  app.get("/api/health", (_req: Request, res: Response) => {
    const elainaSettingPath = path.resolve(__dirname, "..", "Config", "setting.yaml");
    res.json({
      ok: true,
      hasEnvKey: Boolean(process.env.ATELIER_API_KEY || process.env.GEMINI_API_KEY),
      canImportElainaConfig: fs.existsSync(elainaSettingPath),
      defaultBaseUrl: DEFAULT_BASE_URL,
    });
  });

  // Persistent local disk storage for Workshop settings & providers (gitignored)
  app.get("/api/settings", (_req: Request, res: Response) => {
    try {
      if (!fs.existsSync(settingsFilePath)) {
        res.json({ exists: false, settings: null });
        return;
      }
      const raw = fs.readFileSync(settingsFilePath, "utf8");
      res.json({ exists: true, settings: JSON.parse(raw) });
    } catch (err) {
      res.status(500).json({ error: `读取工坊配置失败：${err instanceof Error ? err.message : String(err)}` });
    }
  });

  app.put("/api/settings", (req: Request, res: Response) => {
    try {
      const payload = req.body;
      if (!payload || !Array.isArray(payload.providers)) {
        res.status(400).json({ error: "无效的配置格式" });
        return;
      }
      const tmpPath = `${settingsFilePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), "utf8");
      fs.renameSync(tmpPath, settingsFilePath);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: `写入工坊配置失败：${err instanceof Error ? err.message : String(err)}` });
    }
  });

  // Persistent local Asset Library API (standalone outfits, hairstyles, accessories, props, style sheets)
  app.get("/api/library/files/:filename", (req: Request, res: Response) => {
    const safeName = path.basename(String(req.params.filename || ""));
    if (!safeName || safeName.includes("..")) {
      res.status(400).end();
      return;
    }
    const target = path.join(libraryDir, safeName);
    if (!fs.existsSync(target)) {
      res.status(404).end();
      return;
    }
    res.sendFile(target);
  });

  app.get("/api/library", (_req: Request, res: Response) => {
    const items = readLibraryIndex().map((item) => ({
      id: item.id,
      name: item.name,
      category: item.category,
      prompt: item.prompt,
      tags: Array.isArray(item.tags) ? item.tags : [],
      imageUrl: `/api/library/files/${encodeURIComponent(item.filename)}`,
      createdAt: item.createdAt,
    }));
    res.json({ items });
  });

  app.post("/api/library", (req: Request, res: Response) => {
    try {
      const { name, category, prompt, tags, imageDataUrl } = req.body || {};
      if (!imageDataUrl || typeof imageDataUrl !== "string") {
        res.status(400).json({ error: "缺少素材图像数据 imageDataUrl" });
        return;
      }
      const validCategories = new Set(["outfit", "hairstyle", "accessory", "prop", "style"]);
      const cleanCategory = validCategories.has(category) ? category : "outfit";
      const parsed = stripDataUrlPrefix(imageDataUrl);
      const ext = parsed.mimeType.includes("webp")
        ? "webp"
        : parsed.mimeType.includes("jpeg") || parsed.mimeType.includes("jpg")
          ? "jpg"
          : "png";
      const id = `asset_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
      const filename = `${id}.${ext}`;
      fs.mkdirSync(libraryDir, { recursive: true });
      fs.writeFileSync(path.join(libraryDir, filename), Buffer.from(parsed.data, "base64"));

      const record = {
        id,
        name: String(name || "未命名素材").trim(),
        category: cleanCategory,
        prompt: String(prompt || "").trim(),
        tags: Array.isArray(tags) ? tags.map((t: unknown) => String(t).trim()).filter(Boolean) : [],
        filename,
        createdAt: Date.now(),
      };
      const items = readLibraryIndex();
      items.unshift(record);
      writeLibraryIndex(items);

      res.json({
        item: {
          id: record.id,
          name: record.name,
          category: record.category,
          prompt: record.prompt,
          tags: record.tags,
          imageUrl: `/api/library/files/${encodeURIComponent(record.filename)}`,
          createdAt: record.createdAt,
        },
      });
    } catch (err) {
      res.status(500).json({ error: `保存素材失败：${err instanceof Error ? err.message : String(err)}` });
    }
  });

  app.delete("/api/library/:id", (req: Request, res: Response) => {
    try {
      const id = String(req.params.id || "");
      const items = readLibraryIndex();
      const target = items.find((i) => i.id === id);
      if (target) {
        const fp = path.join(libraryDir, path.basename(target.filename));
        if (fs.existsSync(fp)) fs.unlinkSync(fp);
      }
      writeLibraryIndex(items.filter((i) => i.id !== id));
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: `删除素材失败：${err instanceof Error ? err.message : String(err)}` });
    }
  });

  // Persistent Workspace Snapshot + Content-Addressed Image Blobs (survives F5 & server restart)
  app.get("/api/workspace/blobs/:filename", (req: Request, res: Response) => {
    const safeName = path.basename(String(req.params.filename || ""));
    if (!safeName || safeName.includes("..")) {
      res.status(400).end();
      return;
    }
    const target = path.join(workspaceBlobsDir, safeName);
    if (!fs.existsSync(target)) {
      res.status(404).end();
      return;
    }
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.sendFile(target);
  });

  app.post("/api/workspace/blob", (req: Request, res: Response) => {
    try {
      const { dataUrl } = req.body || {};
      if (!dataUrl || typeof dataUrl !== "string") {
        res.status(400).json({ error: "缺少 dataUrl" });
        return;
      }
      const parsed = stripDataUrlPrefix(dataUrl);
      const buf = Buffer.from(parsed.data, "base64");
      const hash = crypto.createHash("sha256").update(buf).digest("hex").slice(0, 24);
      const ext = parsed.mimeType.includes("webp")
        ? "webp"
        : parsed.mimeType.includes("jpeg") || parsed.mimeType.includes("jpg")
          ? "jpg"
          : "png";
      const filename = `${hash}.${ext}`;
      fs.mkdirSync(workspaceBlobsDir, { recursive: true });
      const target = path.join(workspaceBlobsDir, filename);
      if (!fs.existsSync(target)) {
        fs.writeFileSync(target, buf);
      }
      res.json({ url: `/api/workspace/blobs/${filename}` });
    } catch (err) {
      res.status(500).json({ error: `保存工作区图片失败：${err instanceof Error ? err.message : String(err)}` });
    }
  });

  app.get("/api/workspace", (_req: Request, res: Response) => {
    try {
      if (!fs.existsSync(workspaceStatePath)) {
        res.json({ exists: false, workspace: null });
        return;
      }
      const raw = fs.readFileSync(workspaceStatePath, "utf8");
      res.json({ exists: true, workspace: JSON.parse(raw) });
    } catch (err) {
      res.status(500).json({ error: `读取工作区状态失败：${err instanceof Error ? err.message : String(err)}` });
    }
  });

  app.put("/api/workspace", (req: Request, res: Response) => {
    try {
      const payload = req.body;
      if (!payload || typeof payload !== "object") {
        res.status(400).json({ error: "无效的工作区快照" });
        return;
      }
      fs.mkdirSync(workspaceDir, { recursive: true });
      const tmp = `${workspaceStatePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), "utf8");
      fs.renameSync(tmp, workspaceStatePath);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: `保存工作区状态失败：${err instanceof Error ? err.message : String(err)}` });
    }
  });

  app.delete("/api/workspace", (_req: Request, res: Response) => {
    try {
      if (fs.existsSync(workspaceStatePath)) fs.unlinkSync(workspaceStatePath);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: `清空工作区失败：${err instanceof Error ? err.message : String(err)}` });
    }
  });

  // Creative Prompt Roll Agent (rolls character outfit/hair/accessory ideas OR standalone asset ideas)
  app.post("/api/roll-prompt", async (req: Request, res: Response) => {
    try {
      const {
        provider: reqProvider,
        model,
        mode,
        theme,
        characterContext,
        assetCategory,
        poseMode,
        rollHair,
        rollOutfit,
        rollBottom,
        rollAccessory,
        rollPose,
        rollExpression,
      } = req.body || {};

      const provider = resolveProvider(reqProvider);
      const authHeaders = await resolveAuthHeaders(provider.protocol, provider.apiKey);
      const targetModel = cleanModelName(model || "gemini-2.5-flash");

      const isAssetMode = mode === "standalone_asset";
      const isFreePose = poseMode === "free_illustration";
      const sysPrompt = isAssetMode
        ? [
            "You are a creative anime fashion & Live2D asset designer.",
            `Design ONE fresh, high-taste standalone ${assetCategory || "outfit"} concept for an anime character asset library.`,
            theme ? `Theme / vibe direction requested by user: ${theme}` : "Surprise the user with an inventive, cohesive, tasteful theme.",
            characterContext ? `Character aesthetic harmony hint: ${characterContext}` : "",
            "Write vivid, concrete visual details (silhouette, fabrics, trim, color harmony, small ornaments) suitable for clean isolated anime concept art on pure white background.",
            'Return STRICT JSON ONLY (no markdown fences) matching: {"title":"简短中文标题(4-10字)","prompt":"完整的中文画面描述(60-140字)","tags":["标签1","标签2","标签3"]}',
          ]
            .filter(Boolean)
            .join("\n")
        : [
            "You are a senior anime character fashion director & Live2D prompt designer.",
            "Roll ONE fresh, stylish, non-templated outfit, pose & expression combination in Chinese.",
            characterContext
              ? `Keep strict harmony with this character's immutable identity (NEVER change their hair color, eye color, or body frame unless user explicitly asks): ${characterContext}`
              : "",
            theme
              ? `User's requested theme/keywords: ${theme}`
              : "Invent a fresh, surprising, well-coordinated fashion concept (e.g. starlight academy, winter café, travel steampunk, summer resort, classic lolita, autumn trench, midnight mage, cozy knitwear, shrine festival, greenhouse botanist, astronomical observatory, etc.).",
            `Requested fields to roll: hairstyle=${rollHair !== false}, outfit=${rollOutfit !== false}, bottomFootwear=${rollBottom !== false}, accessory=${rollAccessory !== false}, pose=${rollPose !== false}, expression=${rollExpression !== false}.`,
            "Rules:",
            isFreePose
              ? "- Pose mode is FREE ILLUSTRATION: you may invent expressive, lively full-body poses (turning back, seated, casting magic, dynamic gesture, walking step)."
              : "- Pose mode is LIVE2D SAFE: invent a lively, natural standing pose with subtle asymmetry (slight head tilt ±5-10°, gentle S-curve weight shift, one hand lifting skirt edge / resting near waist / waving slightly at side / holding a small prop at side), STRICTLY keeping both arms separated from the torso and NEVER crossing arms in front of chest or blocking the face.",
            "- Split upper garment/coat (outfit) cleanly from skirt/trousers/socks/shoes (bottomFootwear) so the user can mix-and-match.",
            "- Avoid generic stiff A-pose clichés and avoid tangled chains or cluttered handheld objects blocking the chest.",
            "- If a field is false (locked by user), return an empty string for that field.",
            "- Output concise, rich Chinese descriptions ready to drop straight into an image generator.",
            'Return STRICT JSON ONLY (no markdown fences) matching: {"title":"简短主题名","hairstyle":"发型与刘海描述或空字符串","outfit":"上装/外套/内搭描述或空字符串","bottomFootwear":"下装/裙裤与鞋袜描述或空字符串","accessory":"头饰/胸针/体侧配饰描述或空字符串","pose":"自然站姿与手势动作描述或空字符串","expression":"眼神、视线与微表情描述或空字符串","tags":["风格标签1","标签2"]}',
          ]
            .filter(Boolean)
            .join("\n");

      let rawText = "";
      if (provider.protocol === "openai_compat") {
        const url = `${provider.baseUrl}/chat/completions`;
        const data = await fetchJsonWithRetry(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify({
            model: targetModel,
            temperature: 0.95,
            response_format: { type: "json_object" },
            messages: [{ role: "user", content: sysPrompt }],
          }),
        });
        rawText = String(data?.choices?.[0]?.message?.content || "").trim();
      } else {
        const url = `${provider.baseUrl}/models/${encodeURIComponent(targetModel)}:generateContent`;
        const data = await fetchJsonWithRetry(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: sysPrompt }] }],
            generationConfig: {
              responseMimeType: "application/json",
              temperature: 0.95,
            },
            safetySettings: SAFETY_SETTINGS_OFF,
          }),
        });
        rawText = (data?.candidates?.[0]?.content?.parts ?? [])
          .filter((p: any) => !p.thought && typeof p.text === "string")
          .map((p: any) => p.text)
          .join("\n")
          .trim();
      }

      const cleaned = rawText
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/, "")
        .trim();
      const parsed = JSON.parse(cleaned);
      res.json(parsed);
    } catch (err) {
      console.error("[/api/roll-prompt] error:", err);
      const formatted = formatError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Optional one-click import of already-configured providers from sibling ../Config/setting.yaml
  app.get("/api/import-elaina-providers", (_req: Request, res: Response) => {
    try {
      const settingPath = path.resolve(__dirname, "..", "Config", "setting.yaml");
      if (!fs.existsSync(settingPath)) {
        res.json({ providers: [], message: "未在工作区检测到 Config/setting.yaml" });
        return;
      }
      const raw = fs.readFileSync(settingPath, "utf8");
      const providers = parseElainaSettingProviders(raw);
      res.json({ providers });
    } catch (err) {
      res.status(500).json({ error: `读取伊蕾娜配置失败：${err instanceof Error ? err.message : String(err)}` });
    }
  });

  // 0. List available models for a specific provider (Gemini / GCP Vertex / OpenAI-compat)
  app.post("/api/list-models", async (req: Request, res: Response) => {
    try {
      const provider = resolveProvider(req.body?.provider);
      const authHeaders = await resolveAuthHeaders(provider.protocol, provider.apiKey);

      const url =
        provider.protocol === "openai_compat"
          ? `${provider.baseUrl}/models`
          : `${provider.baseUrl}/models?pageSize=200`;

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 20_000);
      const response = await fetch(url, {
        method: "GET",
        headers: authHeaders,
        signal: controller.signal,
      });
      clearTimeout(timeout);

      const text = await response.text();
      if (!response.ok) {
        // GCP Vertex AI publisher endpoints (especially Express mode) frequently return 403/404 on GET /models.
        if (
          provider.protocol === "vertex_ai" &&
          (response.status === 403 || response.status === 404)
        ) {
          res.json({
            models: VERTEX_CURATED_MODELS,
            fallbackNote:
              "GCP Vertex AI 发布商端点不公开 /models 枚举，已加载官方常用模型列表（仍可手动输入任意模型 ID）。",
          });
          return;
        }
        throw new Error(`HTTP ${response.status}: ${text.slice(0, 320)}`);
      }

      const payload = JSON.parse(text);
      const models: Array<{
        id: string;
        displayName?: string;
        description?: string;
        supportedMethods?: string[];
      }> = [];

      if (Array.isArray(payload?.models)) {
        for (const m of payload.models) {
          const rawName = String(m?.name || m?.id || "").trim();
          if (!rawName) continue;
          const id = cleanModelName(rawName);
          const methods: string[] = Array.isArray(m?.supportedGenerationMethods)
            ? m.supportedGenerationMethods
            : [];
          if (methods.length > 0 && !methods.includes("generateContent") && !id.includes("imagen")) {
            continue;
          }
          models.push({
            id,
            displayName: typeof m?.displayName === "string" ? m.displayName : undefined,
            description: typeof m?.description === "string" ? m.description : undefined,
            supportedMethods: methods,
          });
        }
      } else if (Array.isArray(payload?.data)) {
        for (const m of payload.data) {
          const id = cleanModelName(String(m?.id || ""));
          if (!id) continue;
          models.push({ id, displayName: m?.name || undefined });
        }
      }

      res.json({ models });
    } catch (err) {
      console.error("[/api/list-models] error:", err);
      const formatted = formatError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 1. End-to-End Character Illustration Generation (0..6 reference images)
  app.post("/api/generate-image", async (req: Request, res: Response) => {
    try {
      const { provider: reqProvider, model, prompt, referenceImages, aspectRatio, imageSize } =
        req.body || {};
      if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
        res.status(400).json({ error: "请输入生图描述提示词。" });
        return;
      }
      if (!model || typeof model !== "string") {
        res.status(400).json({ error: "请先在「回路设定」中选择立绘生图模型。" });
        return;
      }
      const provider = resolveProvider(reqProvider);
      const refs: Array<string | ReferenceImagePayload> = Array.isArray(referenceImages)
        ? referenceImages
        : [];
      const result = await generateImageWithProvider({
        provider,
        model,
        prompt: prompt.trim(),
        references: refs,
        aspectRatio: aspectRatio || "2:3",
        imageSize,
        transparentBg: false,
      });
      res.json(result);
    } catch (err) {
      console.error("[/api/generate-image] error:", err);
      const formatted = formatError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 1B. Conversational Iterative Image Refinement (fixes minor flaws while preserving everything else)
  app.post("/api/refine-image", async (req: Request, res: Response) => {
    try {
      const {
        provider: reqProvider,
        model,
        targetImage,
        identityReferences,
        instruction,
        history,
        targetScope,
        aspectRatio,
        imageSize,
        transparentBg,
      } = req.body || {};

      if (!targetImage || typeof targetImage !== "string") {
        res.status(400).json({ error: "缺少待微调的目标图片 targetImage。" });
        return;
      }
      if (!instruction || typeof instruction !== "string" || !instruction.trim()) {
        res.status(400).json({ error: "请输入具体的微调修改指令。" });
        return;
      }

      const provider = resolveProvider(reqProvider);
      const refs: ReferenceImagePayload[] = [
        {
          dataUrl: targetImage,
          label: "Current Target Image",
          role: "identity_body",
          instruction:
            "PRIMARY EDIT BASE: Keep the EXACT same framing, pose, composition, scale, pixel alignment, lineart style, and all unmentioned regions identical to this image. Modify ONLY what the user's refinement instruction explicitly requests.",
        },
      ];

      if (Array.isArray(identityReferences)) {
        for (const extra of identityReferences.slice(0, 3)) {
          const norm = normalizeRefInput(extra);
          if (norm.dataUrl) refs.push(norm);
        }
      }

      const historyText =
        Array.isArray(history) && history.length > 0
          ? `Previous refinement turns:\n${history
              .slice(-6)
              .map((h: any) => `- ${h.role === "user" ? "User" : "Result"}: ${String(h.text || "")}`)
              .join("\n")}`
          : "";

      const scopeRule =
        targetScope === "layer"
          ? "Target is an isolated Live2D split layer. Maintain exact full-canvas pixel registration and clean transparent/white edges; do not re-center or zoom."
          : "Target is a full character illustration for Live2D rigging. Keep exact pose, framing, silhouette, facial identity, and clean white/transparent background; only apply the user's targeted fix.";

      const refinePrompt = [
        "You are a precision anime illustration & Live2D retouching artist.",
        scopeRule,
        historyText,
        `Current User Refinement Request: ${instruction.trim()}`,
        "Strict Rules:",
        "1. Apply ONLY the requested fix/tweak cleanly and naturally in the exact same art style.",
        "2. Do NOT alter unmentioned parts, pose, camera framing, or character facial identity.",
        "3. Output clean, artifact-free lineart and shading ready for Live2D.",
      ]
        .filter(Boolean)
        .join("\n\n");

      const result = await generateImageWithProvider({
        provider,
        model: model || "gemini-2.5-flash-image",
        prompt: refinePrompt,
        references: refs,
        aspectRatio: aspectRatio || "2:3",
        imageSize,
        transparentBg: Boolean(transparentBg),
        thinkingLevel: "HIGH",
      });
      res.json(result);
    } catch (err) {
      console.error("[/api/refine-image] error:", err);
      const formatted = formatError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 2. Vision Auto-Planner (supports Gemini, GCP Vertex AI, and OpenAI-compatible vision models)
  app.post("/api/plan-layers", async (req: Request, res: Response) => {
    try {
      const { provider: reqProvider, model, sourceImage, hint } = req.body || {};
      if (!sourceImage) {
        res.status(400).json({ error: "缺少立绘原图 sourceImage。" });
        return;
      }
      const provider = resolveProvider(reqProvider);
      const authHeaders = await resolveAuthHeaders(provider.protocol, provider.apiKey);
      const targetModel = cleanModelName(model || "gemini-2.5-flash");
      const source = stripDataUrlPrefix(sourceImage);

      const plannerPrompt = [
        "You are a senior 2D Live2D Cubism rigging technical artist planning a FINE-GRAINED COMMERCIAL TWO-STAGE hierarchical PSD layer split (typically 32–46 visible riggable layers plus 4–6 hidden Stage-1 coarse parents) for the Live2D Atelier Rig engine.",
        "Inspect the character illustration carefully and plan ONLY parts that actually exist in THIS outfit (never invent hats, cloaks, or props not drawn), while splitting EVERY independently movable or physics-driven part cleanly.",
        hint ? `Additional user note: ${hint}` : "",
        "Two-Stage Architecture & Commercial Granularity Rules:",
        "1. First group MUST be `00_Parents` (`isParentGroup: true`, hidden in final composite) containing 4-6 clean coarse parent layers extracted from the full art so Stage 2 fine layers have zero cross-layer occlusion:",
        "   - `parent_front_hair` (front bangs, ahoge, side locks)",
        "   - `parent_head_face` (complete head & face with ALL front bangs/hat removed and eyebrows/forehead cleanly reconstructed)",
        "   - `parent_outfit` (all upper clothing with hair overlap cleanly removed & inpainted)",
        "   - `parent_lower_body` (skirt/pants/legs/footwear cleanly separated from upper overlap)",
        "   - `parent_back_hair` (complete back hair & braids behind torso)",
        "   - add `parent_headwear` ONLY if wearing a hat/headpiece.",
        "2. Mandatory Fine-Grained Live2D Separation (NEVER merge movable sub-parts into one flat chunk):",
        "   - Front Hair & Hair Accessories: ALWAYS split ahoge (`hair_ahoge`), center bangs (`hair_bangs_center`), character-left side lock (`hair_side_l`), character-right side lock (`hair_side_r`), plus any front braids (`hair_braid_front_*`) and hairpins/ribbons/bows (`acc_hairpin_*`, `acc_braid_bow_*`) as SEPARATE layers for independent XYZ hair physics.",
        "   - Face & Eyes (ALL 1:1 tight head crop from `parent_head_face`): ALWAYS split eye highlights (`eye_highlight_l/r`), eyelashes (`eyelash_l/r`), irises (`iris_l/r`), sclera (`sclera_l/r`), eyebrows (`eyebrow_l/r`), nose (`face_nose`), mouth (`face_mouth`), cheek blush (`face_blush`), bare face/forehead skin (`face_head_skin`), ears (`face_ears`), and independent neck (`body_neck`) so head XYZ rotation and blinking work cleanly.",
        "   - Outfit & Accessories: ALWAYS separate outer jacket/cardigan torso (`outfit_*_torso`) from BOTH sleeves (`outfit_sleeve_l`, `outfit_sleeve_r`) so arms swing independently; separate necklaces/pendants/ties/bows/brooches (`acc_necklace`, `acc_bow`) and collars (`outfit_collar`) from shirt body (`outfit_blouse_body`); separate hanging skirt straps/belts/ribbons (`acc_skirt_strap`) from skirt body (`outfit_skirt_body`).",
        "   - Limbs & Footwear: ALWAYS split left & right hands (`body_hand_l`, `body_hand_r` with tight 1:1 local crops), independent character-left & character-right legs (`leg_l`, `leg_r`), and independent left & right shoes/boots (`shoe_l`, `shoe_r`).",
        "   - Back Hair: Split into movable zones (e.g. `hair_back_l`, `hair_back_r` or `hair_back_center` + any back braid `hair_back_braid_*` and back ribbon `acc_back_ribbon_*`).",
        "3. Wrap-Around Socket & Sandwich Occlusion Rule (PREVENTS floating heel-rim arcs, cuff gaps, and neck clipping):",
        "   - Whenever a garment or footwear wraps around a limb or neck (loafers/shoes around ankles, sleeve cuffs around wrists, high collars around necks, hats around head), ALWAYS place the inner limb/neck cleanly behind the front collar/cuff in Z-order.",
        "   - For shoes/loafers/boots with visible ankle openings, either split into front exterior (`shoe_l`, `shoe_r` ABOVE the leg) + optional rear lining (`shoe_l_back` BELOW the leg when deep heel interior is visible), OR explicitly instruct `shoe_l`/`shoe_r` prompts: 'leave the top ankle opening cleanly open and fully transparent—do NOT draw any thin curved back-heel arch, wire, or dark inner cavity across the ankle.'",
        "4. Crossed-Limb & Screen-Space Spatial Anchor Rule (PREVENTS swapped thighs/shins and vertical seam lines on crossed legs/arms):",
        "   - NEVER rely solely on 'character left/right' for arms, hands, legs, or shoes. ALWAYS state BOTH viewer-screen side AND exact start→end trajectory + foreground/background depth in the prompt! Example for crossed legs: Foreground leg (`leg_l`): 'starts at viewer-right thigh, crosses IN FRONT through center knee/shin down to viewer-left lower foot'; Background leg (`leg_r`): 'starts at viewer-left thigh, passes BEHIND foreground knee/shin down to viewer-right higher foot, seamlessly inpainting the occluded shin.'",
        "   - Order crossed-limb layers strictly by true visual depth (e.g. foreground `shoe_l` → foreground `leg_l` → background `shoe_r` → background `leg_r`).",
        "5. Tight 1:1 Local Crop Rule: Set `useLocalCrop: true` and a tight square-ratio `cropRegion` (`{x, y, w, h}` with `w/h ≈ 1.5` on 2:3 portraits) for ALL small sub-10% parts: facial parts (`x:0.30, y:0.05, w:0.38, h:0.2533`), hands, hairpins/bows, neck collar/pendant, and shoes.",
        "6. Every layer MUST specify: id (lowercase ASCII slug), name (concise Chinese), psdName (English PascalCase), role ([face, eyebrow, eyelash, eyewhite, iris, iris_highlight, nose, mouth, blush, ear, front_hair, back_hair, headwear, neck, torso, topwear, cloak, sleeve, arm, skirt, leg, footwear, prop, accessory]), side (character-perspective left/right/center; viewer right = character left), bone ([feet, torso, waist, neck, head, shoulder_l, shoulder_r]), hit_zone ([head, cheek, chest, skirt, thigh, hand, foot, none]), optional `isCoarseParent`, optional `sourceLayerId`, optional `useLocalCrop` & `cropRegion`, and a concise positive-first English `prompt` (Extract ONLY ...; remove ...; seamlessly inpaint occluded areas).",
        "7. Return STRICT JSON ONLY (no markdown fences) matching:",
        `{"groups":[{"id":"parents","name":"00 · 粗父层 (Stage 1)","psdFolderName":"00_Parents","isParentGroup":true,"layers":[{"id":"parent_head_face","name":"无刘海头部五官父层","psdName":"Parent_Head_Face","role":"face","side":"center","bone":"head","hit_zone":"head","isCoarseParent":true,"prompt":"..."}]},{"id":"face","name":"02 · 面部五官","psdFolderName":"02_Face","useLocalCrop":true,"layers":[{"id":"eye_highlight_l","name":"左眼神高光","psdName":"Eye_Highlight_L","role":"iris_highlight","side":"left","bone":"head","hit_zone":"cheek","sourceLayerId":"parent_head_face","useLocalCrop":true,"cropRegion":{"x":0.30,"y":0.05,"w":0.38,"h":0.2533},"prompt":"..."}]}]}`,
      ]
        .filter(Boolean)
        .join("\n");

      let rawText = "";
      if (provider.protocol === "openai_compat") {
        const url = `${provider.baseUrl}/chat/completions`;
        const data = await fetchJsonWithRetry(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify({
            model: targetModel,
            temperature: 0.2,
            response_format: { type: "json_object" },
            messages: [
              {
                role: "user",
                content: [
                  { type: "text", text: plannerPrompt },
                  {
                    type: "image_url",
                    image_url: { url: `data:${source.mimeType};base64,${source.data}` },
                  },
                ],
              },
            ],
          }),
        });
        rawText = String(data?.choices?.[0]?.message?.content || "").trim();
      } else {
        const url = `${provider.baseUrl}/models/${encodeURIComponent(targetModel)}:generateContent`;
        const data = await fetchJsonWithRetry(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify({
            contents: [
              {
                role: "user",
                parts: [
                  { inlineData: { mimeType: source.mimeType, data: source.data } },
                  { text: plannerPrompt },
                ],
              },
            ],
            generationConfig: {
              responseMimeType: "application/json",
              temperature: 0.2,
            },
            safetySettings: SAFETY_SETTINGS_OFF,
          }),
        });
        rawText = (data?.candidates?.[0]?.content?.parts ?? [])
          .filter((p: any) => !p.thought && typeof p.text === "string")
          .map((p: any) => p.text)
          .join("\n")
          .trim();
      }

      const cleaned = rawText
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/, "")
        .trim();
      const parsed = JSON.parse(cleaned);
      if (!parsed || !Array.isArray(parsed.groups)) {
        res.status(502).json({ error: "规划模型未返回合法的 groups JSON 结构。" });
        return;
      }
      res.json(parsed);
    } catch (err) {
      console.error("[/api/plan-layers] error:", err);
      const formatted = formatError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 3. Single-layer extraction + occlusion inpainting
  app.post("/api/extract-layer", async (req: Request, res: Response) => {
    try {
      const {
        provider: reqProvider,
        model,
        transparentBg,
        backdropMode,
        sourceImage,
        referenceImage,
        layerName,
        instruction,
        aspectRatio,
        imageSize,
        isCroppedFace,
        useFiducialMarkers,
      } = req.body || {};

      if (!sourceImage || !layerName || !instruction) {
        res.status(400).json({ error: "缺少必要参数：sourceImage、layerName 或 instruction。" });
        return;
      }

      const provider = resolveProvider(reqProvider);
      const targetModel = model || "gemini-nano-banana-3";
      const modelSupportsNativeTransparent = targetModel.toLowerCase().includes("nano-banana");
      const effectiveBackdrop: "transparent" | "chroma_green" | "white" =
        transparentBg && modelSupportsNativeTransparent
          ? "transparent"
          : backdropMode === "white"
            ? "white"
            : "chroma_green";

      // Concise 5-part positive-first Live2D PSD extraction prompt (avoids verbose negative triggers)
      const bgLine =
        effectiveBackdrop === "transparent"
          ? "Background: pure alpha=0 transparent RGBA outside the kept part, clean anti-aliased edges."
          : effectiveBackdrop === "chroma_green"
            ? "Background: flat solid pure chroma-key green (#00FF00) outside the kept part, zero shadows or gradients."
            : "Background: flat solid pure white (#FFFFFF) outside the kept part, crisp anti-aliased edges.";

      const fiducialLine = useFiducialMarkers
        ? "Keep the 4 small solid neon corner calibration squares untouched in the 4 corners."
        : "";

      const prompt = [
        "Role: Live2D Cubism PSD layer-separation artist.",
        `Extract ONLY the single layer "${layerName}" from Image 1.`,
        instruction,
        "Seamlessly inpaint only small occluded areas behind overlapping parts while keeping all visible pixels, lineart, tiny accessory proportions, and shading identical to Image 1 (zero floating wire rims, zero stray dust specks, zero seam lines).",
        `Lock exact framing, scale, aspect ratio, and (x, y) pixel coordinates of Image 1 (no zoom, recenter, or shift). ${bgLine}`,
        fiducialLine,
      ]
        .filter(Boolean)
        .join("\n");

      const refs = !isCroppedFace && referenceImage ? [sourceImage, referenceImage] : [sourceImage];
      const result = await generateImageWithProvider({
        provider,
        model: targetModel,
        prompt,
        references: refs,
        aspectRatio: aspectRatio || (isCroppedFace ? "1:1" : "2:3"),
        imageSize,
        transparentBg: effectiveBackdrop === "transparent",
        thinkingLevel: "HIGH",
      });
      res.json({
        ...result,
        matteMode: effectiveBackdrop === "chroma_green" ? "chroma_green" : "white",
      });
    } catch (err) {
      console.error("[/api/extract-layer] error:", err);
      const formatted = formatError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  const isProd = process.env.NODE_ENV === "production" || process.argv.includes("--prod");
  if (isProd) {
    const distDir = path.resolve(__dirname, "dist");
    if (fs.existsSync(distDir)) {
      app.use(
        express.static(distDir, {
          setHeaders: (res, filePath) => {
            if (filePath.endsWith(".html")) {
              res.setHeader("Cache-Control", "no-store");
            }
          },
        }),
      );
      app.get("*", (_req: Request, res: Response) => {
        res.setHeader("Cache-Control", "no-store");
        res.sendFile(path.join(distDir, "index.html"));
      });
    }
  } else {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`[Grimoire Atelier] listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("[Grimoire Atelier] startup failed:", err);
  process.exit(1);
});
