export interface GiftRecord {
  id: string;
  name: string;
  price: string;
  category: string;
  video: Blob;
  createdAt?: number;
}

const DB_NAME = 'favo-gifts';
const DB_VERSION = 1;
const STORE_NAME = 'gifts';

let dbInstance: IDBDatabase | null = null;
let memoryFallback: GiftRecord[] | null = null;

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('التخزين المحلي غير متاح في هذا المتصفح.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const database = req.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('تعذر فتح التخزين المحلي.'));
  });
}

export async function initGiftStore(): Promise<'indexeddb' | 'memory'> {
  if (dbInstance) return 'indexeddb';
  if (memoryFallback) return 'memory';
  try {
    dbInstance = await openDB();
    return 'indexeddb';
  } catch {
    memoryFallback = [];
    return 'memory';
  }
}

export async function getAllGifts(): Promise<GiftRecord[]> {
  await initGiftStore();
  if (dbInstance) {
    return new Promise((resolve, reject) => {
      const tx = dbInstance!.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const items = (req.result || []) as GiftRecord[];
        // Keep newest items first while preserving older items inserted without createdAt
        items.sort((a, b) => {
          const timeA = a.createdAt ?? Number(a.id.replace(/\D/g, '')) ?? 0;
          const timeB = b.createdAt ?? Number(b.id.replace(/\D/g, '')) ?? 0;
          return timeB - timeA;
        });
        resolve(items);
      };
      req.onerror = () => reject(req.error || new Error('تعذر قراءة الهدايا المحفوظة.'));
    });
  }
  return [...(memoryFallback || [])].reverse();
}

export async function saveGift(record: GiftRecord): Promise<void> {
  await initGiftStore();
  if (dbInstance) {
    return new Promise((resolve, reject) => {
      const tx = dbInstance!.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('تعذر حفظ الهدية في الجهاز.'));
    });
  }
  memoryFallback = [...(memoryFallback || []), record];
}

export async function deleteGift(id: string): Promise<void> {
  await initGiftStore();
  if (dbInstance) {
    return new Promise((resolve, reject) => {
      const tx = dbInstance!.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('تعذر حذف الهدية.'));
    });
  }
  memoryFallback = (memoryFallback || []).filter((g) => g.id !== id);
}
