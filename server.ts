import 'dotenv/config';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ROOT_DIR = __dirname;
const PUBLIC_GIFTS_DIR = path.resolve(ROOT_DIR, 'public', 'gifts');
const DIST_DIR = path.resolve(ROOT_DIR, 'dist');
const DIST_GIFTS_DIR = path.resolve(DIST_DIR, 'gifts');
const TMP_UPLOAD_DIR = path.resolve(ROOT_DIR, '.tmp-uploads');
const GIFTS_JSON_PATH = path.resolve(ROOT_DIR, 'src', 'data', 'gifts.json');
const GIFTS_TS_PATH = path.resolve(ROOT_DIR, 'src', 'data', 'gifts.ts');
const VIDEOS_CODE_DIR = path.resolve(ROOT_DIR, 'src', 'data', 'videos');
const ADMIN_HASH_PATH = path.resolve(ROOT_DIR, '.favo-admin.hash.json');

const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
const MAX_CODE_EMBED_BYTES = 20 * 1024 * 1024;
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const PORT = Number(process.env.PORT) || 3000;
const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

const SAFE_GIFT_ID_RE = /^g[a-zA-Z0-9_-]{4,40}$/;

type VideoFormatMode = 'auto' | 'portrait-4-5';
type CompressionLevel = 'ultra' | 'balanced';

interface GiftItem {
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

interface StoredAdminHash {
  salt: string;
  hash: string;
  createdAt: number;
}

interface RateBucket {
  count: number;
  resetAt: number;
}

const loginAttempts = new Map<string, RateBucket>();

fs.mkdirSync(PUBLIC_GIFTS_DIR, { recursive: true });
fs.mkdirSync(TMP_UPLOAD_DIR, { recursive: true });
fs.mkdirSync(VIDEOS_CODE_DIR, { recursive: true });
fs.mkdirSync(path.dirname(GIFTS_JSON_PATH), { recursive: true });

if (!fs.existsSync(GIFTS_JSON_PATH)) {
  fs.writeFileSync(GIFTS_JSON_PATH, '[]\n', 'utf8');
}

function getEnvPasscode(): string {
  return (process.env.ADMIN_PASSCODE || '').trim();
}

function readStoredAdminHash(): StoredAdminHash | null {
  try {
    if (!fs.existsSync(ADMIN_HASH_PATH)) return null;
    const raw = JSON.parse(fs.readFileSync(ADMIN_HASH_PATH, 'utf8')) as Partial<StoredAdminHash>;
    if (typeof raw.salt === 'string' && typeof raw.hash === 'string') {
      return {
        salt: raw.salt,
        hash: raw.hash,
        createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : Date.now(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function hashPasscode(passcode: string): StoredAdminHash {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return { salt, hash, createdAt: Date.now() };
}

function verifyPasscode(candidate: string): boolean {
  const envPass = getEnvPasscode();
  if (envPass.length > 0) {
    const a = crypto.createHash('sha256').update(candidate).digest();
    const b = crypto.createHash('sha256').update(envPass).digest();
    return crypto.timingSafeEqual(a, b);
  }
  const stored = readStoredAdminHash();
  if (!stored) return false;
  const derived = crypto.scryptSync(candidate, stored.salt, 64);
  const expected = Buffer.from(stored.hash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function isAdminConfigured(): boolean {
  return getEnvPasscode().length > 0 || readStoredAdminHash() !== null;
}

function issueAuthToken(): string {
  const payload = Buffer.from(
    JSON.stringify({
      role: 'admin',
      exp: Date.now() + TOKEN_TTL_MS,
      nonce: crypto.randomBytes(8).toString('hex'),
    })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifyAuthToken(token: string | undefined): boolean {
  if (!token || !token.includes('.')) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length) return false;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return false;

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      role?: string;
      exp?: number;
    };
    return parsed.role === 'admin' && typeof parsed.exp === 'number' && parsed.exp > Date.now();
  } catch {
    return false;
  }
}

function extractBearerToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return undefined;
  return header.slice('Bearer '.length).trim();
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!verifyAuthToken(token)) {
    res.status(401).json({ error: 'يلزم تسجيل الدخول إلى لوحة الإدارة أولًا.' });
    return;
  }
  next();
}

function checkLoginRateLimit(ip: string): boolean {
  const now = Date.now();
  const windowMs = 5 * 60 * 1000;
  const bucket = loginAttempts.get(ip);
  if (!bucket || bucket.resetAt <= now) {
    loginAttempts.set(ip, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= 12) {
    return false;
  }
  bucket.count += 1;
  return true;
}

function readGiftsCatalog(): GiftItem[] {
  try {
    const raw = fs.readFileSync(GIFTS_JSON_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed as GiftItem[];
  } catch {
    return [];
  }
}

function atomicWriteFile(targetPath: string, content: string): void {
  const tmpPath = `${targetPath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, content, 'utf8');
  fs.renameSync(tmpPath, targetPath);
}

function resolveInside(baseDir: string, fileName: string): string | null {
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, fileName);
  if (!resolved.startsWith(normalizedBase + path.sep)) {
    return null;
  }
  return resolved;
}

function writeVideoCodeModule(
  safeId: string,
  mp4Path: string,
  meta?: { name: string; price: string; category: string; createdAt: number }
): {
  codePath: string;
  embeddedInCode: boolean;
  sha256: string;
} {
  const buf = fs.readFileSync(mp4Path);
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');

  if (buf.length > MAX_CODE_EMBED_BYTES) {
    return {
      codePath: `public/gifts/${safeId}.mp4`,
      embeddedInCode: false,
      sha256,
    };
  }

  const targetCodePath = resolveInside(VIDEOS_CODE_DIR, `${safeId}.ts`);
  if (!targetCodePath) {
    return {
      codePath: `public/gifts/${safeId}.mp4`,
      embeddedInCode: false,
      sha256,
    };
  }

  const base64 = buf.toString('base64');
  const metaLine = meta
    ? `export const GIFT_META = ${JSON.stringify({
        name: meta.name,
        price: meta.price,
        category: meta.category,
        createdAt: meta.createdAt,
      })};\n`
    : '';

  const moduleContent = `// Auto-generated permanent encoded video module for gift "${safeId}"
export const VIDEO_MIME = 'video/mp4';
export const VIDEO_SHA256 = '${sha256}';
${metaLine}export const VIDEO_BASE64 = '${base64}';
`;
  atomicWriteFile(targetCodePath, moduleContent);
  return {
    codePath: `src/data/videos/${safeId}.ts`,
    embeddedInCode: true,
    sha256,
  };
}

function extractMetaFromCodeFile(codeFilePath: string): {
  name?: string;
  price?: string;
  category?: string;
  createdAt?: number;
} {
  try {
    const head = fs.readFileSync(codeFilePath, 'utf8').slice(0, 1200);
    const match = head.match(/export const GIFT_META = (\{[^\n]+\});/);
    if (!match) return {};
    const parsed = JSON.parse(match[1]) as {
      name?: unknown;
      price?: unknown;
      category?: unknown;
      createdAt?: unknown;
    };
    return {
      name: typeof parsed.name === 'string' ? parsed.name : undefined,
      price: typeof parsed.price === 'string' ? parsed.price : undefined,
      category: typeof parsed.category === 'string' ? parsed.category : undefined,
      createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : undefined,
    };
  } catch {
    return {};
  }
}

function writeGiftsCatalog(gifts: GiftItem[]): void {
  const jsonContent = `${JSON.stringify(gifts, null, 2)}\n`;
  atomicWriteFile(GIFTS_JSON_PATH, jsonContent);

  const loaderEntries = gifts
    .filter((g) => g.embeddedInCode && SAFE_GIFT_ID_RE.test(g.id))
    .map((g) => `  ${JSON.stringify(g.id)}: () => import('./videos/${g.id}'),`)
    .join('\n');

  const loadersBlock = loaderEntries ? `{\n${loaderEntries}\n}` : `{}`;

  const tsContent = `export type VideoFormatMode = 'auto' | 'portrait-4-5';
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
export const EMBEDDED_GIFTS: GiftItem[] = ${JSON.stringify(gifts, null, 2)};

// Direct static code loaders for each compressed video module (bundled permanently on build).
export const VIDEO_CODE_LOADERS: Record<string, () => Promise<EmbeddedVideoCodeModule>> = ${loadersBlock};
`;
  atomicWriteFile(GIFTS_TS_PATH, tsContent);
}

async function syncExistingGiftsOnStartup(): Promise<void> {
  const existing = readGiftsCatalog();
  const byId = new Map<string, GiftItem>();
  let changed = false;

  // Keep only catalog entries that actually have a backing mp4 or code module
  for (const gift of existing) {
    if (!SAFE_GIFT_ID_RE.test(gift.id)) continue;
    const mp4Path = resolveInside(PUBLIC_GIFTS_DIR, `${gift.id}.mp4`);
    const codeFile = resolveInside(VIDEOS_CODE_DIR, `${gift.id}.ts`);
    const hasMp4 = Boolean(mp4Path && fs.existsSync(mp4Path));
    const hasCode = Boolean(codeFile && fs.existsSync(codeFile));

    if (!hasMp4 && !hasCode) {
      changed = true;
      continue;
    }

    const normalized: GiftItem = {
      ...gift,
      codePath: typeof gift.codePath === 'string' ? gift.codePath : '',
      embeddedInCode: Boolean(gift.embeddedInCode),
    };

    if (hasMp4 && mp4Path && (!normalized.embeddedInCode || !hasCode)) {
      const codeResult = writeVideoCodeModule(gift.id, mp4Path, {
        name: normalized.name,
        price: normalized.price,
        category: normalized.category,
        createdAt: normalized.createdAt || Date.now(),
      });
      normalized.codePath = codeResult.codePath;
      normalized.embeddedInCode = codeResult.embeddedInCode;
      normalized.sha256 = codeResult.sha256;
      changed = true;
    }

    byId.set(gift.id, normalized);
  }

  // Self-heal: recover any .mp4 files in public/gifts/ missing from gifts.json
  const diskMp4Files = fs
    .readdirSync(PUBLIC_GIFTS_DIR)
    .filter((f) => f.endsWith('.mp4'))
    .sort();

  let recoveredIndex = byId.size;
  for (const fileName of diskMp4Files) {
    const id = fileName.slice(0, -4);
    if (!SAFE_GIFT_ID_RE.test(id) || byId.has(id)) continue;

    const mp4Path = resolveInside(PUBLIC_GIFTS_DIR, fileName);
    if (!mp4Path) continue;

    const codeFile = resolveInside(VIDEOS_CODE_DIR, `${id}.ts`);
    const savedMeta = codeFile && fs.existsSync(codeFile) ? extractMetaFromCodeFile(codeFile) : {};
    const stats = fs.statSync(mp4Path);
    let width = 360;
    let height = 640;
    let durationSec = 0;

    try {
      const probed = await probeVideo(mp4Path);
      width = probed.width;
      height = probed.height;
      durationSec = probed.durationSec;
    } catch {
      // Keep safe defaults if probe fails
    }

    recoveredIndex += 1;
    const recoveredName = savedMeta.name || `هدية مميزة ${recoveredIndex}`;
    const recoveredPrice = savedMeta.price ?? '';
    const recoveredCategory = savedMeta.category || 'هدايا';
    const recoveredCreatedAt = savedMeta.createdAt || Math.round(stats.mtimeMs);

    const codeResult = writeVideoCodeModule(id, mp4Path, {
      name: recoveredName,
      price: recoveredPrice,
      category: recoveredCategory,
      createdAt: recoveredCreatedAt,
    });

    byId.set(id, {
      id,
      name: recoveredName,
      price: recoveredPrice,
      category: recoveredCategory,
      videoUrl: `/gifts/${fileName}`,
      codePath: codeResult.codePath,
      embeddedInCode: codeResult.embeddedInCode,
      sha256: codeResult.sha256,
      compressionLevel: 'ultra',
      originalSize: stats.size,
      compressedSize: stats.size,
      savingsPercent: 0,
      width,
      height,
      durationSec,
      formatMode: width === 640 && height === 800 ? 'portrait-4-5' : 'auto',
      createdAt: recoveredCreatedAt,
    });
    changed = true;
  }

  const finalList = Array.from(byId.values()).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  const currentTs = fs.existsSync(GIFTS_TS_PATH) ? fs.readFileSync(GIFTS_TS_PATH, 'utf8') : '';
  const tsMissingAny = finalList.some((g) => !currentTs.includes(g.id));

  if (changed || tsMissingAny || (finalList.length === 0 && existing.length > 0)) {
    writeGiftsCatalog(finalList);
  }
}

async function probeVideo(filePath: string): Promise<{
  width: number;
  height: number;
  durationSec: number;
}> {
  const { stdout } = await execFileAsync(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=width,height:format=duration',
      '-of',
      'json',
      filePath,
    ],
    { timeout: 30_000, maxBuffer: 2 * 1024 * 1024 }
  );

  const parsed = JSON.parse(stdout) as {
    streams?: Array<{ width?: number; height?: number }>;
    format?: { duration?: string };
  };
  const stream = parsed.streams?.[0];
  if (!stream || !stream.width || !stream.height) {
    throw new Error('الملف المرفوع لا يحتوي على مسار فيديو صالح.');
  }

  const rawDuration = parsed.format?.duration ? Number(parsed.format.duration) : 0;
  return {
    width: Number(stream.width),
    height: Number(stream.height),
    durationSec: Number.isFinite(rawDuration) ? Math.round(rawDuration * 10) / 10 : 0,
  };
}

async function compressAndFormatVideo(
  inputPath: string,
  outputPath: string,
  formatMode: VideoFormatMode,
  compressionLevel: CompressionLevel
): Promise<void> {
  const isUltra = compressionLevel === 'ultra';

  const videoFilter =
    formatMode === 'portrait-4-5'
      ? isUltra
        ? 'scale=360:450:force_original_aspect_ratio=decrease,pad=360:450:(ow-iw)/2:(oh-ih)/2:color=#050507,setsar=1'
        : 'scale=640:800:force_original_aspect_ratio=decrease,pad=640:800:(ow-iw)/2:(oh-ih)/2:color=#050507,setsar=1'
      : isUltra
        ? "scale=w='min(360,iw)':h='min(640,ih)':force_original_aspect_ratio=decrease,pad=ceil(iw/2)*2:ceil(ih/2)*2:color=#050507,setsar=1"
        : "scale=w='min(640,iw)':h='min(1136,ih)':force_original_aspect_ratio=decrease,pad=ceil(iw/2)*2:ceil(ih/2)*2:color=#050507,setsar=1";

  const args = [
    '-y',
    '-i',
    inputPath,
    '-map',
    '0:v:0',
    '-map',
    '0:a?',
    '-vf',
    videoFilter,
    '-r',
    isUltra ? '18' : '24',
    '-c:v',
    'libx264',
    '-preset',
    isUltra ? 'fast' : 'veryfast',
    '-crf',
    isUltra ? '35' : '30',
    '-maxrate',
    isUltra ? '250k' : '850k',
    '-bufsize',
    isUltra ? '500k' : '1700k',
    '-profile:v',
    'main',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    '-c:a',
    'aac',
    '-b:a',
    isUltra ? '48k' : '64k',
    '-ac',
    isUltra ? '1' : '2',
    outputPath,
  ];

  await execFileAsync('ffmpeg', args, {
    timeout: 5 * 60 * 1000,
    maxBuffer: 10 * 1024 * 1024,
  });
}

function buildStandaloneEmbeddedHtml(gifts: GiftItem[]): string {
  const embeddedEntries = gifts.map((g) => {
    let dataUri = '';
    const mp4Path = resolveInside(PUBLIC_GIFTS_DIR, `${g.id}.mp4`);
    if (mp4Path && fs.existsSync(mp4Path)) {
      const b64 = fs.readFileSync(mp4Path).toString('base64');
      dataUri = `data:video/mp4;base64,${b64}`;
    }
    return {
      id: g.id,
      name: g.name,
      price: g.price,
      category: g.category,
      dataUri,
    };
  });

  const safeJson = JSON.stringify(embeddedEntries).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta name="theme-color" content="#0b0b0e" />
<title>FAVO GIFTS STORE</title>
<style>
:root{--bg:#0b0b0e;--panel:#17161b;--gold:#d8b56b;--gold2:#f3d99a;--line:#39333a;--muted:#aaa39a}
*{box-sizing:border-box}
body{margin:0;background:radial-gradient(ellipse at 50% -20%,#302619,#111116 48%,#09090c);color:#f7f2e8;font-family:system-ui,sans-serif;min-height:100vh}
header{position:sticky;top:0;background:#0c0c0eee;border-bottom:1px solid #514027;z-index:3}
.wrap{width:min(1150px,calc(100% - 28px));margin:auto}
.top{display:flex;justify-content:space-between;align-items:center;padding:15px 0;gap:10px}
.brand{font-weight:950;color:var(--gold2);font-size:22px;letter-spacing:1px}
.sub{font-size:10px;letter-spacing:3px;color:#aaa}
input{width:100%;background:#101015;color:white;border:1px solid #4b444c;border-radius:10px;padding:12px;font:inherit}
.hero{margin:24px 0;padding:30px;border:1px solid #735a32;border-radius:22px;background:linear-gradient(115deg,#342919,#17151a 70%)}
.eyebrow{font-size:12px;color:var(--gold);letter-spacing:3px}
.hero h1{font-size:clamp(27px,5vw,44px);margin:10px 0}
.hero p{color:#d1c8ba;line-height:1.8;margin:0}
.head{display:flex;justify-content:space-between;align-items:center;margin:25px 0 13px}
.muted{color:var(--muted);font-size:13px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(205px,1fr));gap:15px;margin-bottom:35px}
.card{border:1px solid var(--line);border-radius:16px;overflow:hidden;background:linear-gradient(145deg,#211f24,#121217)}
.media{aspect-ratio:4/5;background:#050507}
.media video{width:100%;height:100%;object-fit:contain}
.info{padding:12px}
.price{color:var(--gold2);font-weight:800;margin-top:7px}
.empty{border:1px solid #66502d;padding:15px;border-radius:12px;color:#e6d4ac}
.hidden{display:none!important}
footer{text-align:center;color:#89837a;border-top:1px solid #302a25;padding:23px;font-size:12px}
@media(max-width:520px){.grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.media{aspect-ratio:3/4}.hero{padding:23px}.brand{font-size:18px}}
</style>
</head>
<body>
<header><div class="wrap top"><div><div class="brand">FAVO GIFTS</div><div class="sub">DIGITAL GIFT COLLECTION</div></div></div></header>
<main class="wrap">
<section class="hero"><div class="eyebrow">PREMIUM DIGITAL GIFTS</div><h1>اكتشف عالم الهدايا</h1><p>شاهد مجموعة الهدايا المتحركة مباشرة. جميع الفيديوهات مضغوطة ومدمجة بشكل دائم داخل كود الصفحة.</p></section>
<div class="head"><div><b style="font-size:21px">معرض الهدايا</b><div class="muted">فيديوهات MP4 مدمجة بالكود · مشاهدة مباشرة</div></div><span class="muted" id="count">0 هدية</span></div>
<input id="search" placeholder="ابحث عن هدية..." aria-label="بحث" style="margin-bottom:15px" />
<section id="gallery" class="grid"></section>
<div id="empty" class="empty hidden">لا توجد هدايا منشورة حتى الآن.</div>
</main>
<footer>FAVO GIFTS STORE · PREMIUM COLLECTION</footer>
<script>
const EMBEDDED_GIFTS = ${safeJson};
const $ = id => document.getElementById(id);
function el(tag, text, cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;}
function render(){
  const q = $('search').value.trim().toLowerCase();
  const shown = EMBEDDED_GIFTS.filter(g => [g.name, g.category].some(s => (s || '').toLowerCase().includes(q)));
  $('count').textContent = EMBEDDED_GIFTS.length + ' هدية';
  $('empty').classList.toggle('hidden', shown.length > 0);
  $('empty').textContent = q ? 'مفيش هدايا مطابقة للبحث.' : 'لا توجد هدايا منشورة حتى الآن.';
  $('gallery').replaceChildren(...shown.map(g => {
    const card = el('article', undefined, 'card');
    if (g.dataUri) {
      const media = el('div', undefined, 'media');
      const v = el('video');
      v.controls = true; v.playsInline = true; v.preload = 'metadata'; v.src = g.dataUri;
      media.append(v); card.append(media);
    }
    const info = el('div', undefined, 'info');
    info.append(el('b', g.name), el('div', g.category || 'هدايا', 'muted'));
    if (g.price !== null && g.price !== undefined && g.price !== '') {
      info.append(el('div', '$' + Number(g.price).toFixed(2), 'price'));
    }
    card.append(info);
    return card;
  }));
}
$('search').oninput = render;
render();
</script>
</body>
</html>`;
}

const uploadStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, TMP_UPLOAD_DIR);
  },
  filename: (_req, _file, cb) => {
    const safeTempName = `upload_${Date.now()}_${crypto.randomBytes(6).toString('hex')}.mp4`;
    cb(null, safeTempName);
  },
});

const upload = multer({
  storage: uploadStorage,
  limits: {
    fileSize: MAX_VIDEO_BYTES,
    files: 1,
    fields: 12,
  },
  fileFilter: (_req, file, cb) => {
    const lowerName = file.originalname.toLowerCase();
    const validExt =
      lowerName.endsWith('.mp4') ||
      lowerName.endsWith('.mov') ||
      lowerName.endsWith('.webm') ||
      lowerName.endsWith('.m4v');
    const validMime =
      file.mimetype === 'video/mp4' ||
      file.mimetype === 'video/quicktime' ||
      file.mimetype === 'video/webm' ||
      file.mimetype === 'video/x-m4v' ||
      file.mimetype === 'application/octet-stream';
    if (validExt || validMime) {
      cb(null, true);
    } else {
      cb(new Error('يرجى رفع ملف فيديو بصيغة MP4.'));
    }
  },
});

let writeLock: Promise<void> = Promise.resolve();
function withWriteLock<T>(task: () => Promise<T>): Promise<T> {
  const prev = writeLock;
  let release!: () => void;
  writeLock = new Promise<void>((resolve) => {
    release = resolve;
  });
  return prev.then(task).finally(release);
}

async function startServer(): Promise<void> {
  await syncExistingGiftsOnStartup();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(express.json({ limit: '1mb' }));

  app.use(
    '/gifts',
    express.static(PUBLIC_GIFTS_DIR, {
      immutable: true,
      maxAge: '365d',
      setHeaders: (res) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
      },
    })
  );

  app.get('/api/gifts', (_req, res) => {
    const gifts = readGiftsCatalog();
    res.json({ gifts });
  });

  app.get('/api/admin/status', (req, res) => {
    const configured = isAdminConfigured();
    const envManaged = getEnvPasscode().length > 0;
    const authenticated = verifyAuthToken(extractBearerToken(req));
    res.json({
      configured,
      needsSetup: !configured,
      envManaged,
      authenticated,
    });
  });

  app.post('/api/admin/setup', (req, res) => {
    if (isAdminConfigured()) {
      res.status(403).json({ error: 'تم إعداد كلمة مرور الإدارة مسبقًا.' });
      return;
    }

    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (passcode.length < 4 || passcode.length > 64) {
      res.status(400).json({ error: 'اختر كلمة مرور من 4 إلى 64 حرفًا.' });
      return;
    }

    const hashed = hashPasscode(passcode);
    atomicWriteFile(ADMIN_HASH_PATH, JSON.stringify(hashed, null, 2));
    const token = issueAuthToken();
    res.status(201).json({ token });
  });

  app.post('/api/admin/login', (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    if (!checkLoginRateLimit(ip)) {
      res.status(429).json({ error: 'محاولات كثيرة جدًا. انتظر قليلًا ثم حاول مجددًا.' });
      return;
    }

    if (!isAdminConfigured()) {
      res.status(400).json({ error: 'يرجى إعداد كلمة مرور الإدارة أولًا.' });
      return;
    }

    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (!passcode || !verifyPasscode(passcode)) {
      res.status(401).json({ error: 'كلمة المرور غير صحيحة.' });
      return;
    }

    const token = issueAuthToken();
    res.json({ token });
  });

  app.get('/api/gifts/:id/code', requireAdmin, (req, res) => {
    const id = req.params.id;
    if (!SAFE_GIFT_ID_RE.test(id)) {
      res.status(400).json({ error: 'معرّف الهدية غير صالح.' });
      return;
    }

    const gifts = readGiftsCatalog();
    const gift = gifts.find((g) => g.id === id);
    if (!gift) {
      res.status(404).json({ error: 'الهدية غير موجودة.' });
      return;
    }

    const codeFile = resolveInside(VIDEOS_CODE_DIR, `${id}.ts`);
    if (gift.embeddedInCode && codeFile && fs.existsSync(codeFile)) {
      const content = fs.readFileSync(codeFile, 'utf8');
      const snippet =
        content.length > 520
          ? `${content.slice(0, 520)}...'; // (${content.length.toLocaleString()} chars)`
          : content;
      res.json({
        codePath: gift.codePath,
        embeddedInCode: true,
        sha256: gift.sha256 || '',
        totalChars: content.length,
        snippet,
      });
      return;
    }

    res.json({
      codePath: gift.codePath || `public/gifts/${id}.mp4`,
      embeddedInCode: false,
      sha256: gift.sha256 || '',
      totalChars: 0,
      snippet: `// Stored in codebase at ${gift.videoUrl}\n${JSON.stringify(gift, null, 2)}`,
    });
  });

  app.patch('/api/gifts/:id', requireAdmin, async (req, res) => {
    const id = req.params.id;
    if (!SAFE_GIFT_ID_RE.test(id)) {
      res.status(400).json({ error: 'معرّف الهدية غير صالح.' });
      return;
    }

    const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const rawCategory = typeof req.body?.category === 'string' ? req.body.category.trim() : '';
    const rawPrice = typeof req.body?.price === 'string' ? req.body.price.trim() : '';

    if (!rawName || rawName.length > 100) {
      res.status(400).json({ error: 'اكتب اسم الهدية (بحد أقصى 100 حرف).' });
      return;
    }
    if (rawCategory.length > 60) {
      res.status(400).json({ error: 'التصنيف طويل جدًا (الحد الأقصى 60 حرفًا).' });
      return;
    }
    if (rawPrice !== '') {
      const parsed = Number(rawPrice);
      if (!Number.isFinite(parsed) || parsed < 0) {
        res.status(400).json({ error: 'راجع السعر المدخل.' });
        return;
      }
    }

    try {
      const updated = await withWriteLock(async () => {
        const current = readGiftsCatalog();
        const target = current.find((g) => g.id === id);
        if (!target) return null;

        const next = current.map((g) =>
          g.id === id ? { ...g, name: rawName, price: rawPrice, category: rawCategory } : g
        );

        const mp4Path = resolveInside(PUBLIC_GIFTS_DIR, `${id}.mp4`);
        if (mp4Path && fs.existsSync(mp4Path)) {
          writeVideoCodeModule(id, mp4Path, {
            name: rawName,
            price: rawPrice,
            category: rawCategory,
            createdAt: target.createdAt || Date.now(),
          });
        }

        writeGiftsCatalog(next);
        return next;
      });

      if (!updated) {
        res.status(404).json({ error: 'الهدية غير موجودة.' });
        return;
      }
      res.json({ gifts: updated });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'تعذر تحديث بيانات الهدية.';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/export-html', requireAdmin, (_req, res) => {
    const gifts = readGiftsCatalog();
    const html = buildStandaloneEmbeddedHtml(gifts);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="favo-gifts-store-embedded.html"');
    res.send(html);
  });

  app.post('/api/gifts/recompress', requireAdmin, async (_req, res) => {
    try {
      const result = await withWriteLock(async () => {
        const current = readGiftsCatalog();
        const updated: GiftItem[] = [];
        let optimizedCount = 0;

        for (const gift of current) {
          if (!SAFE_GIFT_ID_RE.test(gift.id)) {
            updated.push(gift);
            continue;
          }

          const publicPath = resolveInside(PUBLIC_GIFTS_DIR, `${gift.id}.mp4`);
          if (!publicPath || !fs.existsSync(publicPath)) {
            updated.push(gift);
            continue;
          }

          const tmpOut = path.resolve(TMP_UPLOAD_DIR, `recomp_${gift.id}.mp4`);
          try {
            await compressAndFormatVideo(publicPath, tmpOut, gift.formatMode || 'auto', 'ultra');
            const outStats = fs.statSync(tmpOut);
            const beforeSize = fs.statSync(publicPath).size;
            const originalBaseline = Math.max(gift.originalSize || beforeSize, beforeSize);

            if (outStats.size < beforeSize) {
              fs.renameSync(tmpOut, publicPath);
              if (fs.existsSync(DIST_DIR)) {
                fs.mkdirSync(DIST_GIFTS_DIR, { recursive: true });
                const distPath = resolveInside(DIST_GIFTS_DIR, `${gift.id}.mp4`);
                if (distPath) fs.copyFileSync(publicPath, distPath);
              }
              const meta = await probeVideo(publicPath);
              const codeResult = writeVideoCodeModule(gift.id, publicPath, {
                name: gift.name,
                price: gift.price,
                category: gift.category,
                createdAt: gift.createdAt || Date.now(),
              });
              const savingsPercent =
                originalBaseline > 0
                  ? Math.max(0, Math.round(((originalBaseline - outStats.size) / originalBaseline) * 100))
                  : 0;
              optimizedCount += 1;
              updated.push({
                ...gift,
                codePath: codeResult.codePath,
                embeddedInCode: codeResult.embeddedInCode,
                sha256: codeResult.sha256,
                compressionLevel: 'ultra',
                originalSize: originalBaseline,
                compressedSize: outStats.size,
                savingsPercent,
                width: meta.width,
                height: meta.height,
                durationSec: meta.durationSec,
              });
            } else {
              const codeResult = writeVideoCodeModule(gift.id, publicPath, {
                name: gift.name,
                price: gift.price,
                category: gift.category,
                createdAt: gift.createdAt || Date.now(),
              });
              updated.push({
                ...gift,
                codePath: codeResult.codePath,
                embeddedInCode: codeResult.embeddedInCode,
                sha256: codeResult.sha256,
                compressionLevel: 'ultra',
              });
            }
          } finally {
            fs.rmSync(tmpOut, { force: true });
          }
        }

        writeGiftsCatalog(updated);
        return { gifts: updated, optimizedCount };
      });

      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'تعذر إعادة ضغط الفيديوهات.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/gifts', requireAdmin, (req, res) => {
    upload.single('video')(req, res, async (uploadErr: unknown) => {
      if (uploadErr) {
        if (uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({ error: 'الحد الأقصى للفيديو 200 ميجابايت.' });
          return;
        }
        const message = uploadErr instanceof Error ? uploadErr.message : 'تعذر استقبال ملف الفيديو.';
        res.status(400).json({ error: message });
        return;
      }

      const uploadedFile = req.file;
      if (!uploadedFile) {
        res.status(400).json({ error: 'اختر فيديو MP4.' });
        return;
      }

      const safeId = `g${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      const targetFileName = `${safeId}.mp4`;
      const targetPublicPath = resolveInside(PUBLIC_GIFTS_DIR, targetFileName);

      if (!targetPublicPath) {
        fs.rmSync(uploadedFile.path, { force: true });
        res.status(400).json({ error: 'اسم ملف غير صالح.' });
        return;
      }

      try {
        const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
        const rawCategory = typeof req.body?.category === 'string' ? req.body.category.trim() : '';
        const rawPrice = typeof req.body?.price === 'string' ? req.body.price.trim() : '';
        const rawFormatMode =
          typeof req.body?.formatMode === 'string' ? req.body.formatMode.trim() : 'portrait-4-5';
        const rawCompression =
          typeof req.body?.compressionLevel === 'string'
            ? req.body.compressionLevel.trim()
            : 'ultra';

        const formatMode: VideoFormatMode = rawFormatMode === 'auto' ? 'auto' : 'portrait-4-5';
        const compressionLevel: CompressionLevel =
          rawCompression === 'balanced' ? 'balanced' : 'ultra';

        if (!rawName || rawName.length > 100) {
          res.status(400).json({ error: 'اكتب اسم الهدية (بحد أقصى 100 حرف).' });
          return;
        }

        if (rawCategory.length > 60) {
          res.status(400).json({ error: 'التصنيف طويل جدًا (الحد الأقصى 60 حرفًا).' });
          return;
        }

        if (rawPrice !== '') {
          const parsedPrice = Number(rawPrice);
          if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
            res.status(400).json({ error: 'راجع السعر المدخل.' });
            return;
          }
        }

        await probeVideo(uploadedFile.path);

        const originalSize = uploadedFile.size;
        const tmpOutputPath = path.resolve(TMP_UPLOAD_DIR, `out_${targetFileName}`);

        try {
          await compressAndFormatVideo(
            uploadedFile.path,
            tmpOutputPath,
            formatMode,
            compressionLevel
          );
          const outputMeta = await probeVideo(tmpOutputPath);
          const compressedStats = fs.statSync(tmpOutputPath);
          const compressedSize = compressedStats.size;

          fs.renameSync(tmpOutputPath, targetPublicPath);

          if (fs.existsSync(DIST_DIR)) {
            fs.mkdirSync(DIST_GIFTS_DIR, { recursive: true });
            const targetDistPath = resolveInside(DIST_GIFTS_DIR, targetFileName);
            if (targetDistPath) {
              fs.copyFileSync(targetPublicPath, targetDistPath);
            }
          }

          const createdAt = Date.now();
          const codeResult = writeVideoCodeModule(safeId, targetPublicPath, {
            name: rawName,
            price: rawPrice,
            category: rawCategory,
            createdAt,
          });

          const savingsPercent =
            originalSize > 0
              ? Math.max(0, Math.round(((originalSize - compressedSize) / originalSize) * 100))
              : 0;

          const record: GiftItem = {
            id: safeId,
            name: rawName,
            price: rawPrice,
            category: rawCategory,
            videoUrl: `/gifts/${targetFileName}`,
            codePath: codeResult.codePath,
            embeddedInCode: codeResult.embeddedInCode,
            sha256: codeResult.sha256,
            compressionLevel,
            originalSize,
            compressedSize,
            savingsPercent,
            width: outputMeta.width,
            height: outputMeta.height,
            durationSec: outputMeta.durationSec,
            formatMode,
            createdAt,
          };

          const updatedGifts = await withWriteLock(async () => {
            const current = readGiftsCatalog();
            const next = [record, ...current];
            writeGiftsCatalog(next);
            return next;
          });

          res.status(201).json({ gift: record, gifts: updatedGifts });
        } finally {
          fs.rmSync(tmpOutputPath, { force: true });
        }
      } catch (err) {
        fs.rmSync(targetPublicPath, { force: true });
        const codeFile = resolveInside(VIDEOS_CODE_DIR, `${safeId}.ts`);
        if (codeFile) fs.rmSync(codeFile, { force: true });
        const message =
          err instanceof Error ? err.message : 'تعذر ضغط أو حفظ الفيديو داخل الكود.';
        res.status(400).json({ error: message });
      } finally {
        fs.rmSync(uploadedFile.path, { force: true });
      }
    });
  });

  app.delete('/api/gifts/:id', requireAdmin, async (req, res) => {
    const id = req.params.id;
    if (!SAFE_GIFT_ID_RE.test(id)) {
      res.status(400).json({ error: 'معرّف الهدية غير صالح.' });
      return;
    }

    try {
      const result = await withWriteLock(async () => {
        const current = readGiftsCatalog();
        const existing = current.find((g) => g.id === id);
        if (!existing) return null;

        const next = current.filter((g) => g.id !== id);
        writeGiftsCatalog(next);
        return { existing, next };
      });

      if (!result) {
        res.status(404).json({ error: 'الهدية غير موجودة.' });
        return;
      }

      const fileName = `${id}.mp4`;
      const publicFile = resolveInside(PUBLIC_GIFTS_DIR, fileName);
      if (publicFile && fs.existsSync(publicFile)) {
        fs.rmSync(publicFile, { force: true });
      }

      const distFile = resolveInside(DIST_GIFTS_DIR, fileName);
      if (distFile && fs.existsSync(distFile)) {
        fs.rmSync(distFile, { force: true });
      }

      const codeFile = resolveInside(VIDEOS_CODE_DIR, `${id}.ts`);
      if (codeFile && fs.existsSync(codeFile)) {
        fs.rmSync(codeFile, { force: true });
      }

      res.json({ gifts: result.next });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'تعذر حذف الهدية.';
      res.status(500).json({ error: message });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(DIST_DIR));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FAVO GIFTS STORE server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
