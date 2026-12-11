export interface CropRegion {
  /** Normalized 0..1 coordinates on the full canvas */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ParentAsset {
  id: string;
  name: string;
  shortName: string;
  imageUrl: string;
  /** Whether the initial imported image has an opaque white background that should be matted cleanly */
  hasWhiteBg: boolean;
  /** Default white matte threshold (0-100) */
  matteThreshold: number;
  notes: string;
}

export type LayerStatus = 'pending' | 'generating' | 'ready' | 'error';

export interface SplitLayer {
  id: string;
  groupId: string;
  name: string;
  psdName: string;
  parentAssetId: string;
  prompt: string;
  status: LayerStatus;
  /** Resulting RGBA PNG data URL or local asset path */
  imageUrl: string | null;
  /** If generated from a local high-res crop (e.g., Head & Face), stores normalized crop placement */
  cropRegion?: CropRegion;
  visible: boolean;
  opacity: number; // 0..100
  /** Apply client-side edge-preserving white backdrop cleanup */
  removeWhiteBg: boolean;
  matteThreshold: number; // 10..90
  /** Whether this layer is selected for batch splitting inside its group */
  checkedForSplit: boolean;
  errorMessage?: string;
  /** Optional hint badge text like 遮挡补全 or 局部高清 */
  hint?: string;
}

export interface LayerGroup {
  id: string;
  orderLabel: string;
  name: string;
  psdFolderName: string;
  parentAssetId: string;
  description: string;
  visible: boolean;
  expanded: boolean;
  /** Optional default normalized crop box (e.g. 1:1 close-up for Head & Face) */
  useLocalCrop?: boolean;
  cropRegion?: CropRegion;
  aspectRatio: '2:3' | '1:1';
}

export type SplitEngineMode = 'precise' | 'batch';
export type ViewMode = 'composite' | 'compare' | 'grid' | 'alpha';
export type CanvasBackdrop = 'checker-dark' | 'checker-light' | 'solid-dark' | 'solid-white';
