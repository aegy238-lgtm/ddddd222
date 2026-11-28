import type { CompressionLevel, GiftItem, StoreSection, VideoFormatMode } from '../data/gifts';

export interface AdminStatus {
  adminEnabled: boolean;
  configured: boolean;
  needsSetup: boolean;
  envManaged: boolean;
  authenticated: boolean;
}

export interface GiftCodePreview {
  codePath: string;
  embeddedInCode: boolean;
  sha256: string;
  totalChars: number;
  snippet: string;
}

export async function fetchGifts(): Promise<{ gifts: GiftItem[]; adminEnabled: boolean }> {
  const res = await fetch('/api/gifts', { cache: 'no-store' });
  const data = (await res.json().catch(() => ({}))) as {
    gifts?: GiftItem[];
    adminEnabled?: boolean;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'تعذر تحميل المعرض.');
  }
  return {
    gifts: Array.isArray(data.gifts) ? data.gifts : [],
    adminEnabled: Boolean(data.adminEnabled),
  };
}

export async function fetchAdminStatus(token: string | null): Promise<AdminStatus> {
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch('/api/admin/status', { headers, cache: 'no-store' });
  if (!res.ok) {
    throw new Error('تعذر التحقق من حالة لوحة الإدارة.');
  }
  return (await res.json()) as AdminStatus;
}

export async function setupAdminPasscode(passcode: string): Promise<string> {
  const res = await fetch('/api/admin/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode }),
  });
  const data = (await res.json().catch(() => ({}))) as { token?: string; error?: string };
  if (!res.ok || !data.token) {
    throw new Error(data.error || 'تعذر حفظ كلمة مرور الإدارة.');
  }
  return data.token;
}

export async function loginAdminPasscode(passcode: string): Promise<string> {
  const res = await fetch('/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode }),
  });
  const data = (await res.json().catch(() => ({}))) as { token?: string; error?: string };
  if (!res.ok || !data.token) {
    throw new Error(data.error || 'كلمة المرور غير صحيحة.');
  }
  return data.token;
}

export async function fetchGiftCodePreview(id: string, token: string): Promise<GiftCodePreview> {
  const res = await fetch(`/api/gifts/${encodeURIComponent(id)}/code`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  const data = (await res.json().catch(() => ({}))) as Partial<GiftCodePreview> & { error?: string };
  if (!res.ok || typeof data.snippet !== 'string') {
    throw new Error(data.error || 'تعذر قراءة كود الفيديو.');
  }
  return {
    codePath: data.codePath || '',
    embeddedInCode: Boolean(data.embeddedInCode),
    sha256: data.sha256 || '',
    totalChars: Number(data.totalChars) || 0,
    snippet: data.snippet,
  };
}

export async function recompressAllGifts(
  token: string
): Promise<{ gifts: GiftItem[]; optimizedCount: number }> {
  const res = await fetch('/api/gifts/recompress', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await res.json().catch(() => ({}))) as {
    gifts?: GiftItem[];
    optimizedCount?: number;
    error?: string;
  };
  if (!res.ok || !Array.isArray(data.gifts)) {
    throw new Error(data.error || 'تعذر إعادة ضغط الفيديوهات.');
  }
  return {
    gifts: data.gifts,
    optimizedCount: Number(data.optimizedCount) || 0,
  };
}

export async function downloadStandaloneHtml(token: string): Promise<void> {
  const res = await fetch('/api/export-html', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error('تعذر تصدير النسخة المدمجة.');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'favo-gifts-store-embedded.html';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export interface UploadGiftInput {
  name: string;
  price: string;
  category: string;
  section: StoreSection;
  formatMode: VideoFormatMode;
  compressionLevel: CompressionLevel;
  file: File;
}

export interface UploadGiftResult {
  gift: GiftItem;
  gifts: GiftItem[];
}

export interface BatchGiftItemInput {
  name: string;
  price: string;
  category: string;
  section: StoreSection;
  file: File;
}

export interface BatchUploadResult {
  added: GiftItem[];
  failed: Array<{ index: number; fileName: string; error: string }>;
  totalCount: number;
}

export function uploadAndEmbedGiftBatch(
  items: BatchGiftItemInput[],
  options: {
    section: StoreSection;
    category: string;
    price: string;
    formatMode: VideoFormatMode;
    compressionLevel: CompressionLevel;
  },
  token: string,
  onProgress?: (percent: number, phase: 'uploading' | 'processing') => void,
  signal?: AbortSignal
): Promise<BatchUploadResult> {
  return new Promise((resolve, reject) => {
    const formData = new FormData();
    formData.append('section', options.section);
    formData.append('category', options.category);
    formData.append('price', options.price);
    formData.append('formatMode', options.formatMode);
    formData.append('compressionLevel', options.compressionLevel);

    const meta = items.map((item) => ({
      name: item.name,
      price: item.price,
      category: item.category,
      section: item.section,
    }));
    formData.append('meta', JSON.stringify(meta));

    for (const item of items) {
      formData.append('videos', item.file);
    }

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/gifts/batch');
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    const onAbort = () => {
      xhr.abort();
      reject(new Error('تم إيقاف الرفع.'));
    };

    if (signal) {
      if (signal.aborted) {
        reject(new Error('تم إيقاف الرفع.'));
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
    };

    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      const percent = Math.min(100, Math.round((event.loaded / event.total) * 100));
      onProgress?.(percent, percent >= 100 ? 'processing' : 'uploading');
    };

    xhr.upload.onload = () => {
      onProgress?.(100, 'processing');
    };

    xhr.onload = () => {
      cleanup();
      let data: Partial<BatchUploadResult> & { error?: string } = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        // Ignore parse failure
      }
      if (xhr.status >= 200 && xhr.status < 300 && Array.isArray(data.added)) {
        resolve({
          added: data.added,
          failed: Array.isArray(data.failed) ? data.failed : [],
          totalCount: Number(data.totalCount) || data.added.length,
        });
      } else {
        reject(new Error(data.error || 'تعذر رفع الدفعة.'));
      }
    };

    xhr.onerror = () => {
      cleanup();
      reject(new Error('تعذر الاتصال بالخادم أثناء رفع الدفعة.'));
    };

    xhr.send(formData);
  });
}

export function uploadAndEmbedGift(
  input: UploadGiftInput,
  token: string,
  onProgress?: (percent: number, phase: 'uploading' | 'processing') => void
): Promise<UploadGiftResult> {
  return new Promise((resolve, reject) => {
    const formData = new FormData();
    formData.append('name', input.name);
    formData.append('price', input.price);
    formData.append('category', input.category);
    formData.append('section', input.section);
    formData.append('formatMode', input.formatMode);
    formData.append('compressionLevel', input.compressionLevel);
    formData.append('video', input.file);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/gifts');
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      const percent = Math.min(100, Math.round((event.loaded / event.total) * 100));
      onProgress?.(percent, percent >= 100 ? 'processing' : 'uploading');
    };

    xhr.upload.onload = () => {
      onProgress?.(100, 'processing');
    };

    xhr.onload = () => {
      let data: { gift?: GiftItem; gifts?: GiftItem[]; error?: string } = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        // Ignore parse failure
      }
      if (xhr.status >= 200 && xhr.status < 300 && data.gift && Array.isArray(data.gifts)) {
        resolve({ gift: data.gift, gifts: data.gifts });
      } else {
        reject(new Error(data.error || 'تعذر رفع وضغط الفيديو.'));
      }
    };

    xhr.onerror = () => {
      reject(new Error('تعذر الاتصال بالخادم أثناء رفع الفيديو.'));
    };

    xhr.send(formData);
  });
}

export async function removeGift(id: string, token: string): Promise<GiftItem[]> {
  const res = await fetch(`/api/gifts/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  const data = (await res.json().catch(() => ({}))) as { gifts?: GiftItem[]; error?: string };
  if (!res.ok || !Array.isArray(data.gifts)) {
    throw new Error(data.error || 'تعذر حذف العنصر.');
  }
  return data.gifts;
}

export async function updateGiftMetadata(
  id: string,
  payload: { name: string; price: string; category: string; section: StoreSection },
  token: string
): Promise<GiftItem[]> {
  const res = await fetch(`/api/gifts/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as { gifts?: GiftItem[]; error?: string };
  if (!res.ok || !Array.isArray(data.gifts)) {
    throw new Error(data.error || 'تعذر تحديث البيانات.');
  }
  return data.gifts;
}

export type BulkRenamePayload =
  | {
      mode: 'pattern';
      baseName: string;
      scope: 'all' | StoreSection;
      useNumbering: boolean;
      startNumber: number;
      separator?: string;
    }
  | {
      mode: 'map';
      updates: Array<{ id: string; name: string }>;
    };

export async function bulkRenameGifts(
  payload: BulkRenamePayload,
  token: string
): Promise<{ gifts: GiftItem[]; updatedCount: number }> {
  const res = await fetch('/api/gifts/bulk-rename', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    gifts?: GiftItem[];
    updatedCount?: number;
    error?: string;
  };
  if (!res.ok || !Array.isArray(data.gifts)) {
    throw new Error(data.error || 'تعذر إعادة تسمية الملفات.');
  }
  return {
    gifts: data.gifts,
    updatedCount: Number(data.updatedCount) || 0,
  };
}
