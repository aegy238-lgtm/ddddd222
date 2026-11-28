export type VideoFormatMode = 'auto' | 'portrait-4-5';
export type CompressionLevel = 'ultra' | 'balanced';

export interface GiftItem {
  id: string;
  name: string;
  price: string;
  category: string;
  videoUrl: string;
  codePath: string;
  embeddedInCode: boolean;
  sha256?: string;
  compressionLevel?: CompressionLevel;
  originalSize: number;
  compressedSize: number;
  savingsPercent: number;
  width: number;
  height: number;
  durationSec: number;
  formatMode: VideoFormatMode;
  createdAt: number;
}

export interface EmbeddedVideoCodeModule {
  VIDEO_MIME: string;
  VIDEO_SHA256?: string;
  VIDEO_BASE64: string;
}

// Auto-maintained inside the codebase when gifts are published or removed via Admin Panel.
export const EMBEDDED_GIFTS: GiftItem[] = [];

// Direct static code loaders for each compressed video module (bundled permanently on build).
export const VIDEO_CODE_LOADERS: Record<string, () => Promise<EmbeddedVideoCodeModule>> = {};
