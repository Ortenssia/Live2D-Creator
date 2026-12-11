import "dotenv/config";
import express from "express";
import type { Request, Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GoogleGenAI, Background, ThinkingLevel } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MODEL_NAME = "gemini-nano-banana-3";

function getBetaClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("MISSING_API_KEY");
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      apiVersion: "v1beta",
      timeout: 300_000,
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function stripDataUrlPrefix(input: string): { data: string; mimeType: string } {
  const match = input.match(/^data:([^;]+);base64,(.+)$/);
  if (match) {
    return { mimeType: match[1], data: match[2] };
  }
  return { mimeType: "image/png", data: input };
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isRetryable =
        msg.includes("429") ||
        msg.includes("503") ||
        msg.includes("UNAVAILABLE") ||
        msg.includes("RESOURCE_EXHAUSTED") ||
        msg.includes("ECONNRESET");
      if (!isRetryable || attempt === maxAttempts) {
        throw err;
      }
      const delayMs = 1500 * Math.pow(2, attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw === "MISSING_API_KEY") {
    return {
      status: 400,
      message: "未检测到 GEMINI_API_KEY，请在 Settings > Secrets 面板配置付费 API 密钥。",
    };
  }
  if (raw.includes("PERMISSION_DENIED") || raw.includes("API_KEY_INVALID") || raw.includes("403")) {
    return {
      status: 403,
      message: "API 密钥无效或权限不足，请在 Settings > Secrets 面板检查已绑定的付费密钥。",
    };
  }
  if (raw.includes("RESOURCE_EXHAUSTED") || raw.includes("429")) {
    return {
      status: 429,
      message: "请求触发配额限制 (429)。Nano Banana 3 需要已启用计费的付费 API 密钥，请稍后重试或检查 Secrets 中的密钥。",
    };
  }
  if (raw.includes("NOT_FOUND") || raw.includes("404")) {
    return {
      status: 404,
      message: `模型 ${MODEL_NAME} 返回 404，请确认当前密钥支持 Nano Banana 3 (v1beta)。`,
    };
  }
  return {
    status: 500,
    message: raw || "Nano Banana 3 拆分请求失败，请重试。",
  };
}

interface ExtractLayerBody {
  sourceImage: string;
  referenceImage?: string;
  layerName: string;
  instruction: string;
  aspectRatio?: string;
  imageSize?: "1K" | "2K";
  isCroppedFace?: boolean;
}

interface DecomposeGroupBody {
  sourceImage: string;
  referenceImage?: string;
  layers: Array<{ id: string; name: string; instruction: string }>;
  aspectRatio?: string;
  imageSize?: "1K" | "2K";
  isCroppedFace?: boolean;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "60mb" }));

  // Health check
  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ ok: true, model: MODEL_NAME });
  });

  // 1. Precision single-layer transparent RGBA extraction + occlusion inpainting
  app.post("/api/extract-layer", async (req: Request, res: Response) => {
    try {
      const body = req.body as ExtractLayerBody;
      if (!body.sourceImage || !body.layerName || !body.instruction) {
        res.status(400).json({ error: "缺少必要参数：sourceImage、layerName 或 instruction。" });
        return;
      }

      const ai = getBetaClient();
      const source = stripDataUrlPrefix(body.sourceImage);
      const aspectRatio = body.aspectRatio || (body.isCroppedFace ? "1:1" : "2:3");
      const imageSize = body.imageSize || "2K";

      const parts: Array<
        | { text: string }
        | { inlineData: { data: string; mimeType: string } }
      > = [
        {
          inlineData: {
            data: source.data,
            mimeType: source.mimeType,
          },
        },
      ];

      if (body.referenceImage) {
        const ref = stripDataUrlPrefix(body.referenceImage);
        parts.push({
          inlineData: {
            data: ref.data,
            mimeType: ref.mimeType,
          },
        });
      }

      const framingRule = body.isCroppedFace
        ? "CRITICAL ALIGNMENT: The first image is a tightly cropped 1:1 close-up of the character's head/face. Keep the EXACT same framing, scale, position, pixel coordinates, lineart thickness, and anime coloring style as the first image. Do NOT re-center, zoom, crop, or shift the isolated part."
        : "CRITICAL ALIGNMENT: Keep the EXACT same full-canvas framing, scale, pixel coordinates, silhouette, lineart, and anime cel-shading style as the first image. Do NOT re-center, resize, zoom, or shift the isolated part—it must align pixel-for-pixel when overlaid back onto the first image.";

      const refNote = body.referenceImage
        ? "The second image is the full original character illustration provided ONLY as a color/style/anatomy reference for inpainting occluded details."
        : "";

      const prompt = [
        `You are a senior Live2D Cubism PSD layer-splitting artist.`,
        `Task: Extract ONLY the single Live2D part named "${body.layerName}" from the first image onto a completely transparent RGBA background.`,
        `Target part specification: ${body.instruction}`,
        refNote,
        framingRule,
        `Requirements:`,
        `1. Everything outside the requested "${body.layerName}" part MUST be 100% transparent (alpha = 0). No white background, no drop shadows outside the part, no stray pixels.`,
        `2. If the specification asks to inpaint occluded areas (for example, bare skin under eyes/brows, shirt under a bow, or hair behind a ribbon/body), cleanly reconstruct the hidden region in the exact same anime art style so Live2D deformation never exposes holes.`,
        `3. Crisp, clean anti-aliased edges suitable for direct import into Live2D Cubism / Photoshop.`,
      ]
        .filter(Boolean)
        .join("\n");

      parts.push({ text: prompt });

      const response = await withRetry(() =>
        ai.models.generateContent({
          model: MODEL_NAME,
          contents: { parts },
          config: {
            thinkingConfig: {
              thinkingLevel: ThinkingLevel.HIGH,
            },
            imageConfig: {
              aspectRatio,
              imageSize,
              background: Background.TRANSPARENT,
            },
          },
        })
      );

      let imageDataUrl: string | null = null;
      const candidateParts = response.candidates?.[0]?.content?.parts ?? [];
      for (const part of candidateParts) {
        if (part.thought) continue;
        if (part.inlineData?.data) {
          const mime = part.inlineData.mimeType ?? "image/png";
          imageDataUrl = `data:${mime};base64,${part.inlineData.data}`;
          break;
        }
      }

      if (!imageDataUrl) {
        res.status(502).json({
          error: "Nano Banana 3 未返回图像数据，请调整提示词或重试。",
        });
        return;
      }

      res.json({ imageDataUrl });
    } catch (err: unknown) {
      console.error("[/api/extract-layer] error:", err);
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 2. Native multi-layer raster decomposition (3-6 layers in a single Nano Banana 3 call)
  app.post("/api/decompose-group", async (req: Request, res: Response) => {
    try {
      const body = req.body as DecomposeGroupBody;
      if (!body.sourceImage || !Array.isArray(body.layers) || body.layers.length < 2 || body.layers.length > 6) {
        res.status(400).json({
          error: "单次批量多图层拆分需要 2 至 6 个子图层。",
        });
        return;
      }

      const ai = getBetaClient();
      const source = stripDataUrlPrefix(body.sourceImage);
      const aspectRatio = body.aspectRatio || (body.isCroppedFace ? "1:1" : "2:3");
      const imageSize = body.imageSize || "2K";

      const parts: Array<
        | { text: string }
        | { inlineData: { data: string; mimeType: string } }
      > = [
        {
          inlineData: {
            data: source.data,
            mimeType: source.mimeType,
          },
        },
      ];

      if (body.referenceImage) {
        const ref = stripDataUrlPrefix(body.referenceImage);
        parts.push({
          inlineData: {
            data: ref.data,
            mimeType: ref.mimeType,
          },
        });
      }

      const layerListText = body.layers
        .map((layer, idx) => `Layer ${idx} (${layer.name}): ${layer.instruction}`)
        .join("\n");

      const prompt = [
        `Decompose the first image into exactly ${body.layers.length} separate full-canvas raster layers for Live2D PSD rigging, kept strictly at original pixel coordinates and scale.`,
        body.referenceImage
          ? "The second image is the full character illustration for color and anatomy reference only."
          : "",
        `Return exactly ${body.layers.length} image outputs in this exact bottom-to-top order:`,
        layerListText,
        `Rules:`,
        `- Every layer must maintain exact full-canvas registration (no shifting, scaling, or recentering).`,
        `- Layer 0 is the deepest base/inpainted layer; Layers 1..${body.layers.length - 1} must be clean transparent RGBA PNG layers containing ONLY their assigned part.`,
        `- Inpaint occluded regions cleanly where upper parts overlap lower parts so the layers deform cleanly in Live2D.`,
      ]
        .filter(Boolean)
        .join("\n");

      parts.push({ text: prompt });

      const response = await withRetry(() =>
        ai.models.generateContent({
          model: MODEL_NAME,
          contents: { parts },
          config: {
            thinkingConfig: {
              thinkingLevel: ThinkingLevel.HIGH,
            },
            imageConfig: {
              aspectRatio,
              imageSize,
            },
          },
        })
      );

      const images: string[] = [];
      const candidateParts = response.candidates?.[0]?.content?.parts ?? [];
      for (const part of candidateParts) {
        if (part.thought) continue;
        if (part.inlineData?.data) {
          const mime = part.inlineData.mimeType ?? "image/png";
          images.push(`data:${mime};base64,${part.inlineData.data}`);
        }
      }

      if (images.length === 0) {
        res.status(502).json({
          error: "批量多图层拆分未返回图像，请改用逐层精准拆分模式重试。",
        });
        return;
      }

      const results = body.layers.map((layer, idx) => ({
        id: layer.id,
        imageDataUrl: images[idx] ?? null,
      }));

      res.json({ results, returnedCount: images.length });
    } catch (err: unknown) {
      console.error("[/api/decompose-group] error:", err);
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Serve Vite middleware in dev, or built dist in prod
  const isProd = process.env.NODE_ENV === "production";
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, "index.html");
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send("Build artifacts not found. Run npm run build first.");
      }
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`[Live2D PSD Studio] server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
