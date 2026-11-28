import 'dotenv/config';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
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

const IS_DEV_RUNTIME = process.env.NODE_ENV === 'development';
const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
const MAX_CODE_EMBED_BYTES = 20 * 1024 * 1024;
const INSTANT_PASSTHROUGH_BYTES = 10 * 1024 * 1024;
const MAX_BATCH_FILES = 50;
const FFMPEG_CONCURRENCY = Math.max(2, Math.min(os.cpus().length || 2, 6));
const INSTANT_CONCURRENCY = Math.max(6, Math.min((os.cpus().length || 2) * 3, 16));
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const PORT = Number(process.env.PORT) || 3000;
const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

const SAFE_GIFT_ID_RE = /^g[a-zA-Z0-9_-]{4,40}$/;

type VideoFormatMode = 'auto' | 'portrait-4-5';
type CompressionLevel = 'instant' | 'ultra' | 'balanced';
type StoreSection = 'gifts' | 'frames' | 'vip' | 'ribbons';

interface GiftItem {
  id: string;
  name: string;
  price: string;
  category: string;
  section: StoreSection;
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

function normalizeSection(value: unknown): StoreSection {
  if (value === 'frames' || value === 'vip' || value === 'ribbons' || value === 'gifts') {
    return value;
  }
  return 'gifts';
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

function isStudioDevRequest(req: Request): boolean {
  if (!IS_DEV_RUNTIME) return false;
  const rawForwarded = req.headers['x-forwarded-host'];
  const forwardedHost =
    typeof rawForwarded === 'string' ? rawForwarded.split(',')[0].trim().toLowerCase() : '';
  const rawHost = (forwardedHost || req.headers.host || '').split(':')[0].trim().toLowerCase();
  if (!rawHost || rawHost.startsWith('ais-pre-')) return false;
  return rawHost === 'localhost' || rawHost === '127.0.0.1' || rawHost.startsWith('ais-dev-');
}

function requireStudioDev(req: Request, res: Response, next: NextFunction): void {
  if (!isStudioDevRequest(req)) {
    res.status(403).json({ error: 'لوحة الإدارة متاحة في وضع التطوير فقط.' });
    return;
  }
  next();
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!isStudioDevRequest(req)) {
    res.status(403).json({ error: 'لوحة الإدارة متاحة في وضع التطوير فقط.' });
    return;
  }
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

let cachedGifts: GiftItem[] | null = null;

function readGiftsCatalog(): GiftItem[] {
  if (cachedGifts !== null) return cachedGifts;
  try {
    const raw = fs.readFileSync(GIFTS_JSON_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      cachedGifts = [];
      return cachedGifts;
    }
    cachedGifts = (parsed as Array<Partial<GiftItem>>).map((item) => ({
      ...(item as GiftItem),
      section: normalizeSection(item.section),
      codePath: typeof item.codePath === 'string' ? item.codePath : '',
      embeddedInCode: Boolean(item.embeddedInCode),
    }));
    return cachedGifts;
  } catch {
    cachedGifts = [];
    return cachedGifts;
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
  meta?: {
    name: string;
    price: string;
    category: string;
    section: StoreSection;
    createdAt: number;
  }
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
        section: normalizeSection(meta.section),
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

function updateVideoCodeModuleMeta(
  safeId: string,
  meta: {
    name: string;
    price: string;
    category: string;
    section: StoreSection;
    createdAt: number;
  }
): void {
  const targetCodePath = resolveInside(VIDEOS_CODE_DIR, `${safeId}.ts`);
  if (!targetCodePath || !fs.existsSync(targetCodePath)) {
    const mp4Path = resolveInside(PUBLIC_GIFTS_DIR, `${safeId}.mp4`);
    if (mp4Path && fs.existsSync(mp4Path)) {
      writeVideoCodeModule(safeId, mp4Path, meta);
    }
    return;
  }

  const metaLine = `export const GIFT_META = ${JSON.stringify({
    name: meta.name,
    price: meta.price,
    category: meta.category,
    section: normalizeSection(meta.section),
    createdAt: meta.createdAt,
  })};`;

  const existing = fs.readFileSync(targetCodePath, 'utf8');
  let nextContent: string;
  if (/^export const GIFT_META = \{[^\n]+\};/m.test(existing)) {
    nextContent = existing.replace(/^export const GIFT_META = \{[^\n]+\};/m, metaLine);
  } else if (existing.includes('export const VIDEO_BASE64 =')) {
    nextContent = existing.replace(
      'export const VIDEO_BASE64 =',
      `${metaLine}\nexport const VIDEO_BASE64 =`
    );
  } else {
    const mp4Path = resolveInside(PUBLIC_GIFTS_DIR, `${safeId}.mp4`);
    if (mp4Path && fs.existsSync(mp4Path)) {
      writeVideoCodeModule(safeId, mp4Path, meta);
    }
    return;
  }

  atomicWriteFile(targetCodePath, nextContent);
}

function extractMetaFromCodeFile(codeFilePath: string): {
  name?: string;
  price?: string;
  category?: string;
  section?: StoreSection;
  createdAt?: number;
} {
  try {
    const head = fs.readFileSync(codeFilePath, 'utf8').slice(0, 1400);
    const match = head.match(/export const GIFT_META = (\{[^\n]+\});/);
    if (!match) return {};
    const parsed = JSON.parse(match[1]) as {
      name?: unknown;
      price?: unknown;
      category?: unknown;
      section?: unknown;
      createdAt?: unknown;
    };
    return {
      name: typeof parsed.name === 'string' ? parsed.name : undefined,
      price: typeof parsed.price === 'string' ? parsed.price : undefined,
      category: typeof parsed.category === 'string' ? parsed.category : undefined,
      section: normalizeSection(parsed.section),
      createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : undefined,
    };
  } catch {
    return {};
  }
}

function writeGiftsCatalog(gifts: GiftItem[]): void {
  const normalizedGifts = gifts.map((g) => ({
    ...g,
    section: normalizeSection(g.section),
  }));

  cachedGifts = normalizedGifts;

  const jsonContent = `${JSON.stringify(normalizedGifts, null, 2)}\n`;
  atomicWriteFile(GIFTS_JSON_PATH, jsonContent);

  const loaderEntries = normalizedGifts
    .filter((g) => g.embeddedInCode && SAFE_GIFT_ID_RE.test(g.id))
    .map((g) => `  ${JSON.stringify(g.id)}: () => import('./videos/${g.id}'),`)
    .join('\n');

  const loadersBlock = loaderEntries ? `{\n${loaderEntries}\n}` : `{}`;

  const tsContent = `export type VideoFormatMode = 'auto' | 'portrait-4-5';
export type CompressionLevel = 'instant' | 'ultra' | 'balanced';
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
export const EMBEDDED_GIFTS: GiftItem[] = ${JSON.stringify(normalizedGifts, null, 2)};

// Direct static code loaders for each compressed video module (bundled permanently on build).
export const VIDEO_CODE_LOADERS: Record<string, () => Promise<EmbeddedVideoCodeModule>> = ${loadersBlock};
`;
  atomicWriteFile(GIFTS_TS_PATH, tsContent);
}

async function syncExistingGiftsOnStartup(): Promise<void> {
  const rawExisting = (() => {
    try {
      const parsed = JSON.parse(fs.readFileSync(GIFTS_JSON_PATH, 'utf8'));
      return Array.isArray(parsed) ? (parsed as Array<Partial<GiftItem>>) : [];
    } catch {
      return [];
    }
  })();

  const byId = new Map<string, GiftItem>();
  let changed = false;

  for (const gift of rawExisting) {
    if (typeof gift.id !== 'string' || !SAFE_GIFT_ID_RE.test(gift.id)) continue;
    const mp4Path = resolveInside(PUBLIC_GIFTS_DIR, `${gift.id}.mp4`);
    const codeFile = resolveInside(VIDEOS_CODE_DIR, `${gift.id}.ts`);
    const hasMp4 = Boolean(mp4Path && fs.existsSync(mp4Path));
    const hasCode = Boolean(codeFile && fs.existsSync(codeFile));

    if (!hasMp4 && !hasCode) {
      changed = true;
      continue;
    }

    const section = normalizeSection(gift.section);
    if (gift.section !== section) changed = true;

    const normalized: GiftItem = {
      ...(gift as GiftItem),
      section,
      codePath: typeof gift.codePath === 'string' ? gift.codePath : '',
      embeddedInCode: Boolean(gift.embeddedInCode),
    };

    if (hasMp4 && mp4Path && (!normalized.embeddedInCode || !hasCode)) {
      const codeResult = writeVideoCodeModule(gift.id, mp4Path, {
        name: normalized.name,
        price: normalized.price,
        category: normalized.category,
        section: normalized.section,
        createdAt: normalized.createdAt || Date.now(),
      });
      normalized.codePath = codeResult.codePath;
      normalized.embeddedInCode = codeResult.embeddedInCode;
      normalized.sha256 = codeResult.sha256;
      changed = true;
    }

    byId.set(gift.id, normalized);
  }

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
      // Keep safe defaults
    }

    recoveredIndex += 1;
    const recoveredName = savedMeta.name || `هدية FAVO ${recoveredIndex}`;
    const recoveredPrice = savedMeta.price ?? '';
    const recoveredCategory = savedMeta.category || 'هدايا مميزة';
    const recoveredSection = normalizeSection(savedMeta.section);
    const recoveredCreatedAt = savedMeta.createdAt || Math.round(stats.mtimeMs);

    const codeResult = writeVideoCodeModule(id, mp4Path, {
      name: recoveredName,
      price: recoveredPrice,
      category: recoveredCategory,
      section: recoveredSection,
      createdAt: recoveredCreatedAt,
    });

    byId.set(id, {
      id,
      name: recoveredName,
      price: recoveredPrice,
      category: recoveredCategory,
      section: recoveredSection,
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

  if (changed || tsMissingAny || (finalList.length === 0 && rawExisting.length > 0)) {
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
  compressionLevel: CompressionLevel,
  threadsPerJob = 2
): Promise<void> {
  const isUltra = compressionLevel === 'ultra' || compressionLevel === 'instant';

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
    '-threads',
    String(threadsPerJob),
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
    isUltra ? 'ultrafast' : 'superfast',
    '-crf',
    isUltra ? '34' : '29',
    '-maxrate',
    isUltra ? '280k' : '850k',
    '-bufsize',
    isUltra ? '560k' : '1700k',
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

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workerCount = Math.max(1, Math.min(limit, items.length));

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const idx = cursor;
        cursor += 1;
        if (idx >= items.length) break;
        results[idx] = await worker(items[idx], idx);
      }
    })
  );

  return results;
}

function normalizeCompressionLevel(raw: unknown): CompressionLevel {
  if (raw === 'instant' || raw === 'balanced' || raw === 'ultra') {
    return raw;
  }
  return 'instant';
}

const VALID_MP4_BRANDS = new Set([
  'isom',
  'iso2',
  'iso3',
  'iso4',
  'iso5',
  'iso6',
  'mp41',
  'mp42',
  'avc1',
  'M4V ',
  'M4VH',
  'M4VP',
  'qt  ',
  'MSNV',
  'dash',
  '3gp4',
  '3gp5',
  '3gp6',
]);

function isValidMp4Header(filePath: string): boolean {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const header = Buffer.alloc(32);
    const bytesRead = fs.readSync(fd, header, 0, 32, 0);
    if (bytesRead < 12) return false;
    const boxType = header.subarray(4, 8).toString('ascii');
    if (boxType !== 'ftyp') return false;
    const majorBrand = header.subarray(8, 12).toString('ascii');
    return VALID_MP4_BRANDS.has(majorBrand) || /^[a-zA-Z0-9 ]{4}$/.test(majorBrand);
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close error
      }
    }
  }
}

function moveFileFast(src: string, dst: string): void {
  try {
    fs.renameSync(src, dst);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'EXDEV') {
      fs.copyFileSync(src, dst);
      fs.rmSync(src, { force: true });
    } else {
      throw err;
    }
  }
}

async function processUploadedGiftFile(params: {
  uploadedFile: Express.Multer.File;
  name: string;
  price: string;
  category: string;
  section: StoreSection;
  formatMode: VideoFormatMode;
  compressionLevel: CompressionLevel;
}): Promise<GiftItem> {
  const { uploadedFile, name, price, category, section, formatMode, compressionLevel } = params;

  const safeId = `g${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const targetFileName = `${safeId}.mp4`;
  const targetPublicPath = resolveInside(PUBLIC_GIFTS_DIR, targetFileName);

  if (!targetPublicPath) {
    throw new Error('اسم ملف غير صالح.');
  }

  const tmpOutputPath = path.resolve(TMP_UPLOAD_DIR, `out_${targetFileName}`);

  try {
    const originalSize = uploadedFile.size;
    const lowerOriginal = uploadedFile.originalname.toLowerCase();
    const isMp4Input =
      lowerOriginal.endsWith('.mp4') ||
      uploadedFile.mimetype === 'video/mp4';

    const canInstantPassthrough =
      compressionLevel === 'instant' &&
      isMp4Input &&
      originalSize > 0 &&
      originalSize <= INSTANT_PASSTHROUGH_BYTES &&
      isValidMp4Header(uploadedFile.path);

    let finalWidth = 360;
    let finalHeight = 450;
    let finalDuration = 0;

    if (canInstantPassthrough) {
      // Zero-spawn instant path (~1ms): direct atomic move + permanent code embedding
      moveFileFast(uploadedFile.path, targetPublicPath);
    } else {
      const inputMeta = await probeVideo(uploadedFile.path);
      finalWidth = inputMeta.width;
      finalHeight = inputMeta.height;
      finalDuration = inputMeta.durationSec;

      await compressAndFormatVideo(
        uploadedFile.path,
        tmpOutputPath,
        formatMode,
        compressionLevel,
        2
      );
      moveFileFast(tmpOutputPath, targetPublicPath);
      if (formatMode === 'portrait-4-5') {
        finalWidth = compressionLevel === 'balanced' ? 640 : 360;
        finalHeight = compressionLevel === 'balanced' ? 800 : 450;
      }
    }

    const compressedSize = fs.statSync(targetPublicPath).size;

    if (fs.existsSync(DIST_DIR)) {
      fs.mkdirSync(DIST_GIFTS_DIR, { recursive: true });
      const targetDistPath = resolveInside(DIST_GIFTS_DIR, targetFileName);
      if (targetDistPath) {
        fs.copyFileSync(targetPublicPath, targetDistPath);
      }
    }

    const createdAt = Date.now();
    const codeResult = writeVideoCodeModule(safeId, targetPublicPath, {
      name,
      price,
      category,
      section,
      createdAt,
    });

    const savingsPercent =
      originalSize > 0
        ? Math.max(0, Math.round(((originalSize - compressedSize) / originalSize) * 100))
        : 0;

    return {
      id: safeId,
      name,
      price,
      category,
      section,
      videoUrl: `/gifts/${targetFileName}`,
      codePath: codeResult.codePath,
      embeddedInCode: codeResult.embeddedInCode,
      sha256: codeResult.sha256,
      compressionLevel,
      originalSize,
      compressedSize,
      savingsPercent,
      width: finalWidth,
      height: finalHeight,
      durationSec: finalDuration,
      formatMode,
      createdAt,
    };
  } catch (err) {
    fs.rmSync(targetPublicPath, { force: true });
    const codeFile = resolveInside(VIDEOS_CODE_DIR, `${safeId}.ts`);
    if (codeFile) fs.rmSync(codeFile, { force: true });
    throw err;
  } finally {
    fs.rmSync(tmpOutputPath, { force: true });
    fs.rmSync(uploadedFile.path, { force: true });
  }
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
      section: normalizeSection(g.section),
      dataUri,
    };
  });

  const safeJson = JSON.stringify(embeddedEntries).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta name="theme-color" content="#09090c" />
<title>FAVO GIFTS STORE</title>
<style>
:root{--bg:#09090c;--panel:#15141a;--gold:#d8b56b;--gold2:#f3d99a;--line:#2d2a33;--muted:#a49d94}
*{box-sizing:border-box}
body{margin:0;background:radial-gradient(ellipse at 50% -20%,#2c2317,#0f0f14 48%,#09090c);color:#f7f2e8;font-family:system-ui,sans-serif;min-height:100vh}
header{position:sticky;top:0;background:#09090cee;backdrop-filter:blur(10px);border-bottom:1px solid #3c3120;z-index:3}
.wrap{width:min(1180px,calc(100% - 28px));margin:auto}
.top{display:flex;justify-content:space-between;align-items:center;padding:15px 0;gap:14px}
.brand{font-weight:900;color:var(--gold2);font-size:21px;letter-spacing:1.5px}
.tabs{display:flex;gap:8px;flex-wrap:wrap;margin:16px 0}
.tab{background:#16151c;color:#c9c1b6;border:1px solid var(--line);padding:9px 15px;border-radius:10px;font:inherit;font-size:13px;font-weight:700;cursor:pointer}
.tab.active{background:#2b2316;border-color:#947541;color:var(--gold2)}
input{width:100%;background:#101015;color:white;border:1px solid #3b3640;border-radius:10px;padding:12px;font:inherit}
.hero{margin:24px 0;padding:30px;border:1px solid #594628;border-radius:20px;background:linear-gradient(115deg,#2a2115,#141319 70%)}
.hero h1{font-size:clamp(26px,4.5vw,42px);margin:0 0 10px}
.hero p{color:#cdc4b6;line-height:1.8;margin:0}
.head{display:flex;justify-content:space-between;align-items:center;margin:20px 0 12px}
.muted{color:var(--muted);font-size:13px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(215px,1fr));gap:16px;margin-bottom:35px}
.card{border:1px solid var(--line);border-radius:16px;overflow:hidden;background:#15141a}
.media{aspect-ratio:4/5;background:#050507}
.media video{width:100%;height:100%;object-fit:contain}
.info{padding:13px}
.price{color:var(--gold2);font-weight:800;margin-top:7px}
.empty{border:1px solid #594628;padding:16px;border-radius:12px;color:#e6d4ac}
.hidden{display:none!important}
footer{text-align:center;color:#89837a;border-top:1px solid #26221e;padding:24px;font-size:12px}
.wa-fab{position:fixed;bottom:18px;left:18px;z-index:20;display:inline-flex;align-items:center;gap:8px;background:#25D366;color:#072612;text-decoration:none;font-weight:800;font-size:13px;padding:11px 16px;border-radius:999px;box-shadow:0 10px 28px rgba(37,211,102,.35)}
@media(max-width:520px){.grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.media{aspect-ratio:3/4}.hero{padding:22px}.brand{font-size:18px}}
</style>
</head>
<body>
<header><div class="wrap top"><div class="brand">FAVO GIFTS</div></div></header>
<main class="wrap">
<section class="hero"><h1>مجموعة FAVO الرقمية</h1><p>استعرض أقسام الهدايا، الإطارات، VIP، والشرائط مباشرة. جميع الفيديوهات مضغوطة ومدمجة بشكل دائم داخل كود الصفحة.</p></section>
<div class="tabs" id="tabs"></div>
<div class="head"><b style="font-size:20px" id="secTitle">جميع الأقسام</b><span class="muted" id="count">0 عنصر</span></div>
<input id="search" placeholder="ابحث عن هدية أو إطار أو VIP أو شريط..." aria-label="بحث" style="margin-bottom:16px" />
<section id="gallery" class="grid"></section>
<div id="empty" class="empty hidden">لا توجد عناصر في هذا القسم حتى الآن.</div>
</main>
<footer>FAVO GIFTS STORE · PREMIUM COLLECTION · واتساب: <a href="https://wa.me/201027633072" target="_blank" rel="noopener noreferrer" style="color:#25D366;text-decoration:none;font-weight:700" dir="ltr">01027633072</a></footer>
<a class="wa-fab" href="https://wa.me/201027633072" target="_blank" rel="noopener noreferrer" aria-label="تواصل واتساب 01027633072">واتساب · <span dir="ltr">01027633072</span></a>
<script>
const EMBEDDED_GIFTS = ${safeJson};
const LABELS = { all: 'الكل', gifts: 'الهدايا', frames: 'الإطارات', vip: 'VIP', ribbons: 'الشرائط' };
let activeSection = 'all';
const $ = id => document.getElementById(id);
function el(tag, text, cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;}
function renderTabs(){
  $('tabs').replaceChildren(...Object.keys(LABELS).map(key => {
    const b = el('button', LABELS[key], 'tab' + (activeSection === key ? ' active' : ''));
    b.onclick = () => { activeSection = key; renderTabs(); render(); };
    return b;
  }));
}
function render(){
  const q = $('search').value.trim().toLowerCase();
  const shown = EMBEDDED_GIFTS.filter(g => {
    if (activeSection !== 'all' && (g.section || 'gifts') !== activeSection) return false;
    if (!q) return true;
    return [g.name, g.category, LABELS[g.section || 'gifts']].some(s => (s || '').toLowerCase().includes(q));
  });
  $('secTitle').textContent = activeSection === 'all' ? 'جميع الأقسام' : 'قسم ' + LABELS[activeSection];
  $('count').textContent = shown.length + ' عنصر';
  $('empty').classList.toggle('hidden', shown.length > 0);
  $('gallery').replaceChildren(...shown.map(g => {
    const card = el('article', undefined, 'card');
    if (g.dataUri) {
      const media = el('div', undefined, 'media');
      const v = el('video');
      v.controls = true; v.playsInline = true; v.preload = 'metadata'; v.src = g.dataUri;
      media.append(v); card.append(media);
    }
    const info = el('div', undefined, 'info');
    info.append(el('b', g.name), el('div', (LABELS[g.section || 'gifts'] || 'الهدايا') + (g.category ? ' · ' + g.category : ''), 'muted'));
    if (g.price !== null && g.price !== undefined && g.price !== '') {
      info.append(el('div', '$' + Number(g.price).toFixed(2), 'price'));
    }
    card.append(info);
    return card;
  }));
}
$('search').oninput = render;
renderTabs();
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

const videoFileFilter: multer.Options['fileFilter'] = (_req, file, cb) => {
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
};

const upload = multer({
  storage: uploadStorage,
  limits: {
    fileSize: MAX_VIDEO_BYTES,
    files: 1,
    fields: 14,
  },
  fileFilter: videoFileFilter,
});

const uploadBatch = multer({
  storage: uploadStorage,
  limits: {
    fileSize: MAX_VIDEO_BYTES,
    files: MAX_BATCH_FILES,
    fields: 20,
    fieldSize: 2 * 1024 * 1024,
  },
  fileFilter: videoFileFilter,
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

  app.get('/api/gifts', (req, res) => {
    const gifts = readGiftsCatalog();
    res.json({ gifts, adminEnabled: isStudioDevRequest(req) });
  });

  app.get('/api/admin/status', (req, res) => {
    const adminEnabled = isStudioDevRequest(req);
    if (!adminEnabled) {
      res.json({
        adminEnabled: false,
        configured: true,
        needsSetup: false,
        envManaged: false,
        authenticated: false,
      });
      return;
    }
    const configured = isAdminConfigured();
    const envManaged = getEnvPasscode().length > 0;
    const authenticated = verifyAuthToken(extractBearerToken(req));
    res.json({
      adminEnabled: true,
      configured,
      needsSetup: !configured,
      envManaged,
      authenticated,
    });
  });

  app.post('/api/admin/setup', requireStudioDev, (req, res) => {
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

  app.post('/api/admin/login', requireStudioDev, (req, res) => {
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
      res.status(400).json({ error: 'معرّف العنصر غير صالح.' });
      return;
    }

    const gifts = readGiftsCatalog();
    const gift = gifts.find((g) => g.id === id);
    if (!gift) {
      res.status(404).json({ error: 'العنصر غير موجود.' });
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
      res.status(400).json({ error: 'معرّف العنصر غير صالح.' });
      return;
    }

    const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const rawCategory = typeof req.body?.category === 'string' ? req.body.category.trim() : '';
    const rawPrice = typeof req.body?.price === 'string' ? req.body.price.trim() : '';
    const section = normalizeSection(req.body?.section);

    if (!rawName || rawName.length > 100) {
      res.status(400).json({ error: 'اكتب الاسم (بحد أقصى 100 حرف).' });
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
          g.id === id
            ? { ...g, name: rawName, price: rawPrice, category: rawCategory, section }
            : g
        );

        updateVideoCodeModuleMeta(id, {
          name: rawName,
          price: rawPrice,
          category: rawCategory,
          section,
          createdAt: target.createdAt || Date.now(),
        });

        writeGiftsCatalog(next);
        return next;
      });

      if (!updated) {
        res.status(404).json({ error: 'العنصر غير موجود.' });
        return;
      }
      res.json({ gifts: updated });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'تعذر تحديث البيانات.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/gifts/bulk-rename', requireAdmin, async (req, res) => {
    const mode = req.body?.mode === 'map' ? 'map' : 'pattern';

    try {
      if (mode === 'map') {
        const rawUpdates = req.body?.updates;
        if (!Array.isArray(rawUpdates) || rawUpdates.length === 0) {
          res.status(400).json({ error: 'لا توجد تعديلات لحفظها.' });
          return;
        }

        const renameMap = new Map<string, string>();
        for (const entry of rawUpdates) {
          const id = typeof entry?.id === 'string' ? entry.id.trim() : '';
          const name = typeof entry?.name === 'string' ? entry.name.trim() : '';
          if (!SAFE_GIFT_ID_RE.test(id)) continue;
          if (!name || name.length > 100) {
            res.status(400).json({ error: 'تأكد من أن كل اسم غير فارغ وبحد أقصى 100 حرف.' });
            return;
          }
          renameMap.set(id, name);
        }

        if (renameMap.size === 0) {
          res.status(400).json({ error: 'لا توجد عناصر صالحة لتعديل أسمائها.' });
          return;
        }

        const result = await withWriteLock(async () => {
          const current = readGiftsCatalog();
          let updatedCount = 0;
          const next = current.map((g) => {
            const nextName = renameMap.get(g.id);
            if (!nextName || nextName === g.name) return g;
            updatedCount += 1;
            updateVideoCodeModuleMeta(g.id, {
              name: nextName,
              price: g.price,
              category: g.category,
              section: normalizeSection(g.section),
              createdAt: g.createdAt || Date.now(),
            });
            return { ...g, name: nextName };
          });

          if (updatedCount > 0) {
            writeGiftsCatalog(next);
          }
          return { gifts: next, updatedCount };
        });

        res.json(result);
        return;
      }

      // Pattern auto-naming mode
      const baseName = typeof req.body?.baseName === 'string' ? req.body.baseName.trim() : '';
      if (!baseName || baseName.length > 80) {
        res.status(400).json({ error: 'اكتب الاسم الأساسي (من 1 إلى 80 حرفًا).' });
        return;
      }

      const rawScope = typeof req.body?.scope === 'string' ? req.body.scope : 'all';
      const scope: 'all' | StoreSection =
        rawScope === 'all' ? 'all' : normalizeSection(rawScope);
      const useNumbering = req.body?.useNumbering !== false;
      const rawStart = Number(req.body?.startNumber);
      const startNumber =
        Number.isFinite(rawStart) && rawStart >= 1 && rawStart <= 999_999
          ? Math.floor(rawStart)
          : 1;
      const rawSep = typeof req.body?.separator === 'string' ? req.body.separator : ' ';
      const separator = rawSep.slice(0, 5);

      const result = await withWriteLock(async () => {
        const current = readGiftsCatalog();
        let counter = startNumber;
        let updatedCount = 0;

        const next = current.map((g) => {
          const itemSection = normalizeSection(g.section);
          if (scope !== 'all' && itemSection !== scope) {
            return g;
          }

          const newName = (useNumbering ? `${baseName}${separator}${counter}` : baseName).slice(
            0,
            100
          );
          counter += 1;

          if (newName === g.name) return g;
          updatedCount += 1;
          updateVideoCodeModuleMeta(g.id, {
            name: newName,
            price: g.price,
            category: g.category,
            section: itemSection,
            createdAt: g.createdAt || Date.now(),
          });
          return { ...g, name: newName };
        });

        if (updatedCount > 0) {
          writeGiftsCatalog(next);
        }
        return { gifts: next, updatedCount };
      });

      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'تعذر إعادة تسمية الملفات.';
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
                section: normalizeSection(gift.section),
                createdAt: gift.createdAt || Date.now(),
              });
              const savingsPercent =
                originalBaseline > 0
                  ? Math.max(0, Math.round(((originalBaseline - outStats.size) / originalBaseline) * 100))
                  : 0;
              optimizedCount += 1;
              updated.push({
                ...gift,
                section: normalizeSection(gift.section),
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
                section: normalizeSection(gift.section),
                createdAt: gift.createdAt || Date.now(),
              });
              updated.push({
                ...gift,
                section: normalizeSection(gift.section),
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

  app.post('/api/gifts/batch', requireAdmin, (req, res) => {
    uploadBatch.array('videos', MAX_BATCH_FILES)(req, res, async (uploadErr: unknown) => {
      if (uploadErr) {
        if (uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({ error: 'الحد الأقصى للفيديو الواحد 200 ميجابايت.' });
          return;
        }
        const message = uploadErr instanceof Error ? uploadErr.message : 'تعذر استقبال الفيديوهات.';
        res.status(400).json({ error: message });
        return;
      }

      const files = Array.isArray(req.files) ? (req.files as Express.Multer.File[]) : [];
      if (files.length === 0) {
        res.status(400).json({ error: 'اختر فيديو واحدًا على الأقل.' });
        return;
      }

      const rawFormatMode =
        typeof req.body?.formatMode === 'string' ? req.body.formatMode.trim() : 'portrait-4-5';
      const formatMode: VideoFormatMode = rawFormatMode === 'auto' ? 'auto' : 'portrait-4-5';
      const compressionLevel = normalizeCompressionLevel(req.body?.compressionLevel);
      const fallbackSection = normalizeSection(req.body?.section);
      const fallbackCategory =
        typeof req.body?.category === 'string' ? req.body.category.trim().slice(0, 60) : '';
      const fallbackPrice =
        typeof req.body?.price === 'string' ? req.body.price.trim() : '';

      let parsedMeta: Array<{
        name?: unknown;
        price?: unknown;
        category?: unknown;
        section?: unknown;
      }> = [];

      if (typeof req.body?.meta === 'string' && req.body.meta.trim()) {
        try {
          const parsed = JSON.parse(req.body.meta);
          if (Array.isArray(parsed)) parsedMeta = parsed;
        } catch {
          // Fallback to filename metadata
        }
      }

      const concurrency =
        compressionLevel === 'instant' ? INSTANT_CONCURRENCY : FFMPEG_CONCURRENCY;

      const outcomeList = await runWithConcurrency(files, concurrency, async (file, index) => {
        const meta = parsedMeta[index] || {};
        const fallbackName = file.originalname
          .replace(/\.[^/.]+$/, '')
          .replace(/[_-]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 100) || 'عنصر';

        const name =
          typeof meta.name === 'string' && meta.name.trim()
            ? meta.name.trim().slice(0, 100)
            : fallbackName;
        const category =
          typeof meta.category === 'string'
            ? meta.category.trim().slice(0, 60)
            : fallbackCategory;
        const rawPrice =
          typeof meta.price === 'string' ? meta.price.trim() : fallbackPrice;

        if (rawPrice !== '') {
          const parsedPrice = Number(rawPrice);
          if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
            fs.rmSync(file.path, { force: true });
            return {
              ok: false as const,
              index,
              fileName: file.originalname,
              error: 'راجع السعر المدخل.',
            };
          }
        }

        const section =
          meta.section !== undefined ? normalizeSection(meta.section) : fallbackSection;

        try {
          const gift = await processUploadedGiftFile({
            uploadedFile: file,
            name,
            price: rawPrice,
            category,
            section,
            formatMode,
            compressionLevel,
          });
          return { ok: true as const, index, gift };
        } catch (err) {
          const message = err instanceof Error ? err.message : 'تعذر معالجة الفيديو.';
          return { ok: false as const, index, fileName: file.originalname, error: message };
        }
      });

      const added: GiftItem[] = [];
      const failed: Array<{ index: number; fileName: string; error: string }> = [];

      for (const item of outcomeList) {
        if (item.ok) {
          added.push(item.gift);
        } else {
          failed.push({ index: item.index, fileName: item.fileName, error: item.error });
        }
      }

      let totalCount = readGiftsCatalog().length;
      if (added.length > 0) {
        totalCount = await withWriteLock(async () => {
          const current = readGiftsCatalog();
          const next = [...added.slice().reverse(), ...current];
          writeGiftsCatalog(next);
          return next.length;
        });
      }

      res.status(201).json({
        added,
        failed,
        totalCount,
      });
    });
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

      const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const rawCategory = typeof req.body?.category === 'string' ? req.body.category.trim() : '';
      const rawPrice = typeof req.body?.price === 'string' ? req.body.price.trim() : '';
      const section = normalizeSection(req.body?.section);
      const rawFormatMode =
        typeof req.body?.formatMode === 'string' ? req.body.formatMode.trim() : 'portrait-4-5';
      const formatMode: VideoFormatMode = rawFormatMode === 'auto' ? 'auto' : 'portrait-4-5';
      const compressionLevel = normalizeCompressionLevel(req.body?.compressionLevel);

      if (!rawName || rawName.length > 100) {
        fs.rmSync(uploadedFile.path, { force: true });
        res.status(400).json({ error: 'اكتب الاسم (بحد أقصى 100 حرف).' });
        return;
      }

      if (rawCategory.length > 60) {
        fs.rmSync(uploadedFile.path, { force: true });
        res.status(400).json({ error: 'التصنيف طويل جدًا (الحد الأقصى 60 حرفًا).' });
        return;
      }

      if (rawPrice !== '') {
        const parsedPrice = Number(rawPrice);
        if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
          fs.rmSync(uploadedFile.path, { force: true });
          res.status(400).json({ error: 'راجع السعر المدخل.' });
          return;
        }
      }

      try {
        const record = await processUploadedGiftFile({
          uploadedFile,
          name: rawName,
          price: rawPrice,
          category: rawCategory,
          section,
          formatMode,
          compressionLevel,
        });

        const updatedGifts = await withWriteLock(async () => {
          const current = readGiftsCatalog();
          const next = [record, ...current];
          writeGiftsCatalog(next);
          return next;
        });

        res.status(201).json({ gift: record, gifts: updatedGifts });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'تعذر ضغط أو حفظ الفيديو داخل الكود.';
        res.status(400).json({ error: message });
      }
    });
  });

  app.delete('/api/gifts/:id', requireAdmin, async (req, res) => {
    const id = req.params.id;
    if (!SAFE_GIFT_ID_RE.test(id)) {
      res.status(400).json({ error: 'معرّف العنصر غير صالح.' });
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
        res.status(404).json({ error: 'العنصر غير موجود.' });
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
      const message = err instanceof Error ? err.message : 'تعذر حذف العنصر.';
      res.status(500).json({ error: message });
    }
  });

  const isProd = !IS_DEV_RUNTIME;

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
