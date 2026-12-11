export interface ExtractLayerRequest {
  sourceImage: string;
  referenceImage?: string;
  layerName: string;
  instruction: string;
  aspectRatio: '2:3' | '1:1';
  imageSize: '1K' | '2K';
  isCroppedFace?: boolean;
}

export interface DecomposeGroupRequest {
  sourceImage: string;
  referenceImage?: string;
  layers: Array<{ id: string; name: string; instruction: string }>;
  aspectRatio: '2:3' | '1:1';
  imageSize: '1K' | '2K';
  isCroppedFace?: boolean;
}

export async function extractSingleLayerApi(
  payload: ExtractLayerRequest,
  signal?: AbortSignal
): Promise<string> {
  const res = await fetch('/api/extract-layer', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });

  const data = (await res.json().catch(() => ({}))) as {
    imageDataUrl?: string;
    error?: string;
  };

  if (!res.ok || !data.imageDataUrl) {
    throw new Error(data.error || `拆分失败 (HTTP ${res.status})`);
  }

  return data.imageDataUrl;
}

export async function decomposeGroupApi(
  payload: DecomposeGroupRequest,
  signal?: AbortSignal
): Promise<Array<{ id: string; imageDataUrl: string | null }>> {
  const res = await fetch('/api/decompose-group', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });

  const data = (await res.json().catch(() => ({}))) as {
    results?: Array<{ id: string; imageDataUrl: string | null }>;
    error?: string;
  };

  if (!res.ok || !data.results) {
    throw new Error(data.error || `批量多图层拆分失败 (HTTP ${res.status})`);
  }

  return data.results;
}
