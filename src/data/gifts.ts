export type VideoFormatMode = 'auto' | 'portrait-4-5';
export type CompressionLevel = 'ultra' | 'balanced';
export type StoreSection = 'gifts' | 'frames' | 'vip' | 'ribbons';

export interface GiftItem {
  id: string;
  name: string;
  price: string;
  category: string;
  section?: StoreSection;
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
export const EMBEDDED_GIFTS: GiftItem[] = [
  {
    "id": "g1795897249211_abe8b35a",
    "name": "هدية FAVO 1",
    "price": "",
    "category": "هدايا مميزة",
    "videoUrl": "/gifts/g1795897249211_abe8b35a.mp4",
    "codePath": "src/data/videos/g1795897249211_abe8b35a.ts",
    "embeddedInCode": true,
    "sha256": "406b4207b21215343fe941041a2dce22d667a250bbd96381e19e42527570bd1f",
    "compressionLevel": "ultra",
    "originalSize": 418700,
    "compressedSize": 129518,
    "savingsPercent": 69,
    "width": 360,
    "height": 450,
    "durationSec": 6.9,
    "formatMode": "auto",
    "createdAt": 1795898169706
  },
  {
    "id": "g1795897719934_e130d25f",
    "name": "هدية FAVO 2",
    "price": "",
    "category": "هدايا مميزة",
    "videoUrl": "/gifts/g1795897719934_e130d25f.mp4",
    "codePath": "src/data/videos/g1795897719934_e130d25f.ts",
    "embeddedInCode": true,
    "sha256": "c4e6e3a0fc1d06fa411a7acdb055ecdeeaf7995b1f30adde677f7fd6800c42f0",
    "compressionLevel": "ultra",
    "originalSize": 1210814,
    "compressedSize": 440864,
    "savingsPercent": 64,
    "width": 296,
    "height": 640,
    "durationSec": 11.7,
    "formatMode": "auto",
    "createdAt": 1795898172579
  },
  {
    "id": "g1795897728052_80ea29aa",
    "name": "هدية FAVO 3",
    "price": "",
    "category": "هدايا مميزة",
    "videoUrl": "/gifts/g1795897728052_80ea29aa.mp4",
    "codePath": "src/data/videos/g1795897728052_80ea29aa.ts",
    "embeddedInCode": true,
    "sha256": "99dc39f3026f2207a88f5c4829f8f831671f534a8a91002654858d31a38cb3f9",
    "compressionLevel": "ultra",
    "originalSize": 402093,
    "compressedSize": 183407,
    "savingsPercent": 54,
    "width": 296,
    "height": 640,
    "durationSec": 8.2,
    "formatMode": "auto",
    "createdAt": 1795898173896
  },
  {
    "id": "g1795897734188_22267fc6",
    "name": "هدية FAVO 4",
    "price": "",
    "category": "هدايا مميزة",
    "videoUrl": "/gifts/g1795897734188_22267fc6.mp4",
    "codePath": "src/data/videos/g1795897734188_22267fc6.ts",
    "embeddedInCode": true,
    "sha256": "e58c8e3bf552ed48f20ce11616a97b5a5a69e7a86bb08b24e616716e719fda7a",
    "compressionLevel": "ultra",
    "originalSize": 279505,
    "compressedSize": 133956,
    "savingsPercent": 52,
    "width": 296,
    "height": 640,
    "durationSec": 5.2,
    "formatMode": "auto",
    "createdAt": 1795898175129
  },
  {
    "id": "g1795897747669_2ab1df1e",
    "name": "هدية FAVO 5",
    "price": "",
    "category": "هدايا مميزة",
    "videoUrl": "/gifts/g1795897747669_2ab1df1e.mp4",
    "codePath": "src/data/videos/g1795897747669_2ab1df1e.ts",
    "embeddedInCode": true,
    "sha256": "30dbfe97af76e83b4edc94d4d4521589ba08946775676a2fb078480165c65441",
    "compressionLevel": "ultra",
    "originalSize": 514605,
    "compressedSize": 260472,
    "savingsPercent": 49,
    "width": 296,
    "height": 640,
    "durationSec": 7,
    "formatMode": "auto",
    "createdAt": 1795898176978
  },
  {
    "id": "g1795897756221_654e434f",
    "name": "هدية FAVO 6",
    "price": "",
    "category": "هدايا مميزة",
    "videoUrl": "/gifts/g1795897756221_654e434f.mp4",
    "codePath": "src/data/videos/g1795897756221_654e434f.ts",
    "embeddedInCode": true,
    "sha256": "5fd08aa6dcb89e5a55f388264e0f5bb00447b2a3b1924219352a5dcd016c3ee7",
    "compressionLevel": "ultra",
    "originalSize": 368320,
    "compressedSize": 181394,
    "savingsPercent": 51,
    "width": 296,
    "height": 640,
    "durationSec": 6.9,
    "formatMode": "auto",
    "createdAt": 1795898178425
  },
  {
    "id": "g1795897766264_7eaf4123",
    "name": "هدية FAVO 7",
    "price": "",
    "category": "هدايا مميزة",
    "videoUrl": "/gifts/g1795897766264_7eaf4123.mp4",
    "codePath": "src/data/videos/g1795897766264_7eaf4123.ts",
    "embeddedInCode": true,
    "sha256": "019d63c6ab71bd636c26e443ce1b9b2de9532ca488232327c5d180cba37d13b4",
    "compressionLevel": "ultra",
    "originalSize": 518143,
    "compressedSize": 254426,
    "savingsPercent": 51,
    "width": 296,
    "height": 640,
    "durationSec": 7.1,
    "formatMode": "auto",
    "createdAt": 1795898179982
  },
  {
    "id": "g1795897771411_dc1d9f92",
    "name": "هدية FAVO 8",
    "price": "",
    "category": "هدايا مميزة",
    "videoUrl": "/gifts/g1795897771411_dc1d9f92.mp4",
    "codePath": "src/data/videos/g1795897771411_dc1d9f92.ts",
    "embeddedInCode": true,
    "sha256": "e56aabad0319b21defac24d0e67b8bf730d79c2aa99d7e41aab02914ef9a7a75",
    "compressionLevel": "ultra",
    "originalSize": 237898,
    "compressedSize": 123853,
    "savingsPercent": 48,
    "width": 360,
    "height": 638,
    "durationSec": 4.4,
    "formatMode": "auto",
    "createdAt": 1795898180896
  }
];

// Direct static code loaders for each compressed video module (bundled permanently on build).
export const VIDEO_CODE_LOADERS: Record<string, () => Promise<EmbeddedVideoCodeModule>> = {
  "g1795897249211_abe8b35a": () => import('./videos/g1795897249211_abe8b35a'),
  "g1795897719934_e130d25f": () => import('./videos/g1795897719934_e130d25f'),
  "g1795897728052_80ea29aa": () => import('./videos/g1795897728052_80ea29aa'),
  "g1795897734188_22267fc6": () => import('./videos/g1795897734188_22267fc6'),
  "g1795897747669_2ab1df1e": () => import('./videos/g1795897747669_2ab1df1e'),
  "g1795897756221_654e434f": () => import('./videos/g1795897756221_654e434f'),
  "g1795897766264_7eaf4123": () => import('./videos/g1795897766264_7eaf4123'),
  "g1795897771411_dc1d9f92": () => import('./videos/g1795897771411_dc1d9f92'),
};
