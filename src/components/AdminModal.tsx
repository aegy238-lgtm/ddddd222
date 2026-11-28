import { useEffect, useRef, useState } from 'react';
import { Trash2, Upload, X } from 'lucide-react';
import type { GiftRecord } from '../lib/giftStore';

interface AdminModalProps {
  isOpen: boolean;
  onClose: () => void;
  gifts: GiftRecord[];
  onPublish: (record: GiftRecord) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

const MAX_FILE_BYTES = 200 * 1024 * 1024;

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AdminModal({
  isOpen,
  onClose,
  gifts,
  onPublish,
  onDelete,
}: AdminModalProps) {
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [category, setCategory] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [status, setStatus] = useState('');
  const [isPublishing, setIsPublishing] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setConfirmDeleteId(null);
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!file || (!file.name.toLowerCase().endsWith('.mp4') && file.type !== 'video/mp4')) {
      setStatus('اختر فيديو MP4.');
      return;
    }

    if (file.size > MAX_FILE_BYTES) {
      setStatus('الحد الأقصى للفيديو 200 ميجابايت.');
      return;
    }

    const trimmedName = name.trim();
    const numericPrice = price.trim();
    const isValidPrice =
      numericPrice === '' || (!Number.isNaN(Number(numericPrice)) && Number(numericPrice) >= 0);

    if (!trimmedName || !isValidPrice) {
      setStatus('اكتب اسم الهدية وراجع السعر إن أضفته.');
      return;
    }

    const record: GiftRecord = {
      id: `g${Date.now()}`,
      name: trimmedName,
      price: numericPrice,
      category: category.trim(),
      video: file,
      createdAt: Date.now(),
    };

    setStatus('جارٍ حفظ الهدية...');
    setIsPublishing(true);

    try {
      await onPublish(record);
      setName('');
      setPrice('');
      setCategory('');
      setFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      setStatus(`تم نشر «${record.name}».`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'تعذر حفظ الهدية.');
    } finally {
      setIsPublishing(false);
    }
  };

  const handleConfirmDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await onDelete(id);
      setConfirmDeleteId(null);
      setStatus('تم حذف الهدية.');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'تعذر حذف الهدية.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[600px] max-h-[90vh] flex flex-col rounded-[17px] border border-[#735a32] bg-[#17161b] text-white shadow-2xl overflow-hidden">
        <div className="px-4 py-3.5 border-b border-[#39333a] flex items-center justify-between gap-3 shrink-0">
          <h2 id="admin-modal-title" className="text-[17px] font-bold text-[#f3d99a]">
            إدارة المتجر
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#514a52] bg-[#242229] hover:bg-[#2f2c35] px-3.5 py-2 text-sm font-bold text-[#eee] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <X className="w-4 h-4" />
            <span>إغلاق</span>
          </button>
        </div>

        <div className="p-4 flex flex-col gap-3.5 overflow-y-auto">
          <div className="p-3 rounded-[10px] bg-[#292116] border border-[#66502d] text-[#e8d6af] text-[12.5px] leading-[1.75]">
            ارفع فيديو MP4 واكتب بياناته ثم اضغط «نشر الهدية». سيتم حفظ الفيديو وبيانات الهدية في هذا الجهاز مباشرة وتحديث المعرض فورًا — من غير خادم ولا كلمة سر.
          </div>

          <form onSubmit={handlePublish} className="flex flex-col gap-3">
            <div>
              <label htmlFor="gift-name" className="block text-[13px] text-[#d1c3a7] mb-1.5 font-semibold">
                اسم الهدية
              </label>
              <input
                id="gift-name"
                type="text"
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="مثال: التاج الملكي"
                className="w-full bg-[#101015] text-white placeholder:text-[#7c756d] border border-[#4b444c] focus:border-[#d8b56b] focus:outline-none rounded-[10px] px-3 py-2.5 text-[15px] transition-colors"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="gift-price" className="block text-[13px] text-[#d1c3a7] mb-1.5 font-semibold">
                  السعر بالدولار (اختياري)
                </label>
                <input
                  id="gift-price"
                  type="number"
                  min="0"
                  step="0.01"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  placeholder="10"
                  className="w-full bg-[#101015] text-white placeholder:text-[#7c756d] border border-[#4b444c] focus:border-[#d8b56b] focus:outline-none rounded-[10px] px-3 py-2.5 text-[15px] tabular-nums transition-colors"
                />
              </div>

              <div>
                <label htmlFor="gift-category" className="block text-[13px] text-[#d1c3a7] mb-1.5 font-semibold">
                  التصنيف
                </label>
                <input
                  id="gift-category"
                  type="text"
                  maxLength={60}
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  placeholder="ملكي"
                  className="w-full bg-[#101015] text-white placeholder:text-[#7c756d] border border-[#4b444c] focus:border-[#d8b56b] focus:outline-none rounded-[10px] px-3 py-2.5 text-[15px] transition-colors"
                />
              </div>
            </div>

            <div>
              <label htmlFor="gift-video" className="block text-[13px] text-[#d1c3a7] mb-1.5 font-semibold">
                فيديو MP4 (حتى 200 MB)
              </label>
              <input
                ref={fileInputRef}
                id="gift-video"
                type="file"
                accept="video/mp4,.mp4"
                onChange={(e) => {
                  const selected = e.target.files?.[0] || null;
                  setFile(selected);
                  if (status) setStatus('');
                }}
                className="w-full bg-[#101015] text-[#e6dfd4] border border-[#4b444c] focus:border-[#d8b56b] focus:outline-none rounded-[10px] px-3 py-2.5 text-sm file:ml-3 file:rounded-lg file:border file:border-[#735a32] file:bg-[#242229] file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-[#f3d99a] file:cursor-pointer"
              />
              {file ? (
                <div className="mt-1.5 text-xs text-[#aaa39a] flex items-center justify-between gap-2">
                  <span className="truncate">{file.name}</span>
                  <span className="tabular-nums shrink-0">{formatFileSize(file.size)}</span>
                </div>
              ) : null}
            </div>

            <div className="min-h-[20px] text-[13px] text-[#f3d99a] font-semibold" role="status">
              {status}
            </div>

            <button
              type="submit"
              disabled={isPublishing}
              className="gold-btn w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-[11px] font-extrabold text-[15px] transition-all cursor-pointer disabled:opacity-65 disabled:cursor-wait"
            >
              <Upload className="w-4 h-4" />
              <span>{isPublishing ? 'جارٍ النشر...' : 'نشر الهدية الآن'}</span>
            </button>
          </form>

          <div className="pt-2 border-t border-[#39333a]">
            <div className="flex items-center justify-between mb-2.5">
              <h3 className="font-bold text-[15px] text-[#f7f2e8]">الهدايا المنشورة</h3>
              <span className="text-xs text-[#aaa39a] tabular-nums">{gifts.length} هدية</span>
            </div>

            {gifts.length === 0 ? (
              <p className="text-[13px] text-[#aaa39a] py-2">لا توجد هدايا منشورة.</p>
            ) : (
              <div className="flex flex-col gap-2">
                {gifts.map((g) => {
                  const isConfirming = confirmDeleteId === g.id;
                  const isDeleting = deletingId === g.id;

                  return (
                    <div
                      key={g.id}
                      className="flex items-center justify-between gap-3 p-2.5 rounded-[10px] bg-[#111116] border border-[#39333a]"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-sm text-[#f7f2e8] truncate">{g.name}</div>
                        <div className="text-xs text-[#aaa39a] flex items-center gap-1.5 truncate">
                          <span>{g.category || 'هدايا'}</span>
                          {g.price !== '' && g.price != null ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[#f3d99a] tabular-nums">
                                ${Number(g.price).toFixed(2)}
                              </span>
                            </>
                          ) : null}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {isConfirming ? (
                          <>
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => handleConfirmDelete(g.id)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#7f1d1d] hover:bg-[#991b1b] border border-[#b91c1c] text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                            >
                              {isDeleting ? 'جارٍ الحذف...' : 'تأكيد الحذف'}
                            </button>
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#242229] hover:bg-[#312e38] border border-[#514a52] text-[#eee] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                            >
                              إلغاء
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(g.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#242229] hover:bg-[#312e38] border border-[#514a52] text-[#eee] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>حذف</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
