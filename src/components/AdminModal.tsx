import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Code2,
  Download,
  Film,
  Lock,
  LogOut,
  Minimize2,
  Pencil,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { CompressionLevel, GiftItem, VideoFormatMode } from '../data/gifts';
import {
  downloadStandaloneHtml,
  fetchAdminStatus,
  fetchGiftCodePreview,
  loginAdminPasscode,
  recompressAllGifts,
  removeGift,
  setupAdminPasscode,
  updateGiftMetadata,
  uploadAndEmbedGift,
  type AdminStatus,
  type GiftCodePreview,
} from '../lib/api';

interface AdminModalProps {
  isOpen: boolean;
  onClose: () => void;
  gifts: GiftItem[];
  adminToken: string | null;
  onAuthChange: (token: string | null) => void;
  onGiftsUpdated: (gifts: GiftItem[]) => void;
}

interface QueueEntry {
  uid: string;
  file: File;
  name: string;
  price: string;
  category: string;
  state: 'pending' | 'uploading' | 'processing' | 'done' | 'error';
  progress: number;
  error?: string;
  resultSize?: number;
  savingsPercent?: number;
  codePath?: string;
}

const MAX_FILE_BYTES = 200 * 1024 * 1024;

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function cleanNameFromFile(fileName: string): string {
  const withoutExt = fileName.replace(/\.[^/.]+$/, '');
  const normalized = withoutExt.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return (normalized || 'هدية').slice(0, 100);
}

function isSupportedVideoFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  return (
    lower.endsWith('.mp4') ||
    lower.endsWith('.mov') ||
    lower.endsWith('.webm') ||
    lower.endsWith('.m4v') ||
    file.type.startsWith('video/')
  );
}

export function AdminModal({
  isOpen,
  onClose,
  gifts,
  adminToken,
  onAuthChange,
  onGiftsUpdated,
}: AdminModalProps) {
  const [adminStatus, setAdminStatus] = useState<AdminStatus | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [authError, setAuthError] = useState('');
  const [isSubmittingAuth, setIsSubmittingAuth] = useState(false);

  const [defaultCategory, setDefaultCategory] = useState('');
  const [defaultPrice, setDefaultPrice] = useState('');
  const [formatMode, setFormatMode] = useState<VideoFormatMode>('portrait-4-5');
  const [compressionLevel, setCompressionLevel] = useState<CompressionLevel>('ultra');
  const [queue, setQueue] = useState<QueueEntry[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessingBatch, setIsProcessingBatch] = useState(false);
  const [status, setStatus] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [codePreviewId, setCodePreviewId] = useState<string | null>(null);
  const [codePreview, setCodePreview] = useState<GiftCodePreview | null>(null);
  const [loadingCodeId, setLoadingCodeId] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [isRecompressing, setIsRecompressing] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cancelBatchRef = useRef(false);

  useEffect(() => {
    if (!isOpen) {
      setConfirmDeleteId(null);
      setEditingId(null);
      setAuthError('');
      setCodePreviewId(null);
      setCodePreview(null);
      return;
    }

    let cancelled = false;
    setCheckingAuth(true);
    fetchAdminStatus(adminToken)
      .then((res) => {
        if (cancelled) return;
        setAdminStatus(res);
        if (adminToken && !res.authenticated) {
          onAuthChange(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setAuthError(err instanceof Error ? err.message : 'تعذر الاتصال بالخادم.');
        }
      })
      .finally(() => {
        if (!cancelled) setCheckingAuth(false);
      });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isProcessingBatch && !isRecompressing) {
        onClose();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      cancelled = true;
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, adminToken, onAuthChange, onClose, isProcessingBatch, isRecompressing]);

  const totalLibraryBytes = useMemo(
    () => gifts.reduce((acc, g) => acc + (g.compressedSize || 0), 0),
    [gifts]
  );

  const pendingCount = useMemo(
    () => queue.filter((q) => q.state === 'pending' || q.state === 'error').length,
    [queue]
  );

  const completedCount = useMemo(
    () => queue.filter((q) => q.state === 'done').length,
    [queue]
  );

  if (!isOpen) return null;

  const isAuthenticated = Boolean(adminToken && adminStatus?.authenticated);
  const isBusy = isProcessingBatch || isRecompressing;

  const addFilesToQueue = (filesList: FileList | File[]) => {
    const files = Array.from(filesList);
    if (files.length === 0) return;

    const accepted: QueueEntry[] = [];
    let skippedCount = 0;

    for (const file of files) {
      if (!isSupportedVideoFile(file) || file.size > MAX_FILE_BYTES) {
        skippedCount += 1;
        continue;
      }
      accepted.push({
        uid: `q_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        file,
        name: cleanNameFromFile(file.name),
        price: defaultPrice.trim(),
        category: defaultCategory.trim(),
        state: 'pending',
        progress: 0,
      });
    }

    if (accepted.length > 0) {
      setQueue((prev) => [...prev, ...accepted]);
      setStatus(
        skippedCount > 0
          ? `تمت إضافة ${accepted.length} فيديو للقائمة وتجاهل ${skippedCount} ملف غير مدعوم أو أكبر من 200 MB.`
          : `تمت إضافة ${accepted.length} فيديو جاهز للضغط والدمج بالكود.`
      );
    } else if (skippedCount > 0) {
      setStatus('يرجى اختيار فيديوهات MP4 صالحة بحجم أقل من 200 ميجابايت.');
    }
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = passcode.trim();
    if (!trimmed) {
      setAuthError('أدخل كلمة المرور.');
      return;
    }

    setIsSubmittingAuth(true);
    setAuthError('');
    try {
      const token = adminStatus?.needsSetup
        ? await setupAdminPasscode(trimmed)
        : await loginAdminPasscode(trimmed);
      onAuthChange(token);
      setAdminStatus({
        configured: true,
        needsSetup: false,
        envManaged: adminStatus?.envManaged ?? false,
        authenticated: true,
      });
      setPasscode('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'تعذر تسجيل الدخول.');
    } finally {
      setIsSubmittingAuth(false);
    }
  };

  const handleStartBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) {
      setStatus('يرجى تسجيل الدخول أولًا.');
      return;
    }

    const targets = queue.filter((item) => item.state === 'pending' || item.state === 'error');
    if (targets.length === 0) {
      setStatus('اختر فيديو واحد أو مجموعة فيديوهات أولًا.');
      return;
    }

    setIsProcessingBatch(true);
    cancelBatchRef.current = false;

    let succeeded = 0;
    let failed = 0;
    let totalBefore = 0;
    let totalAfter = 0;

    for (let index = 0; index < targets.length; index += 1) {
      if (cancelBatchRef.current) {
        setStatus(`تم إيقاف الدفعة بعد دمج ${succeeded} فيديو داخل الكود.`);
        break;
      }

      const item = targets[index];
      const finalName = item.name.trim() || cleanNameFromFile(item.file.name);
      const finalCategory = item.category.trim() || defaultCategory.trim();
      const finalPrice = item.price.trim() !== '' ? item.price.trim() : defaultPrice.trim();

      setQueue((prev) =>
        prev.map((q) =>
          q.uid === item.uid ? { ...q, state: 'uploading', progress: 0, error: undefined } : q
        )
      );
      setStatus(`معالجة الفيديو ${index + 1} من ${targets.length}: «${finalName}»...`);

      try {
        const result = await uploadAndEmbedGift(
          {
            name: finalName,
            price: finalPrice,
            category: finalCategory,
            formatMode,
            compressionLevel,
            file: item.file,
          },
          adminToken,
          (percent, phase) => {
            setQueue((prev) =>
              prev.map((q) =>
                q.uid === item.uid
                  ? {
                      ...q,
                      state: phase === 'processing' ? 'processing' : 'uploading',
                      progress: percent,
                    }
                  : q
              )
            );
          }
        );

        succeeded += 1;
        totalBefore += result.gift.originalSize;
        totalAfter += result.gift.compressedSize;
        onGiftsUpdated(result.gifts);

        setQueue((prev) =>
          prev.map((q) =>
            q.uid === item.uid
              ? {
                  ...q,
                  state: 'done',
                  progress: 100,
                  resultSize: result.gift.compressedSize,
                  savingsPercent: result.gift.savingsPercent,
                  codePath: result.gift.codePath,
                }
              : q
          )
        );
      } catch (err) {
        failed += 1;
        const message = err instanceof Error ? err.message : 'فشل ضغط الفيديو.';
        setQueue((prev) =>
          prev.map((q) =>
            q.uid === item.uid ? { ...q, state: 'error', error: message } : q
          )
        );
      }
    }

    if (!cancelBatchRef.current) {
      const savedPct =
        totalBefore > 0 ? Math.max(0, Math.round(((totalBefore - totalAfter) / totalBefore) * 100)) : 0;
      if (failed === 0) {
        setStatus(
          `تم ضغط وتشفير ودمج ${succeeded} فيديو داخل الكود بنجاح · الحجم الإجمالي انخفض من ${formatFileSize(
            totalBefore
          )} إلى ${formatFileSize(totalAfter)} (-${savedPct}%).`
        );
      } else {
        setStatus(
          `تم دمج ${succeeded} فيديو بنجاح وتعذر ${failed} فيديو · الحجم النهائي للمدمج ${formatFileSize(
            totalAfter
          )}.`
        );
      }
    }

    setIsProcessingBatch(false);
  };

  const handleRecompressAll = async () => {
    if (!adminToken || gifts.length === 0) return;
    setIsRecompressing(true);
    setStatus('جارٍ إعادة ضغط جميع الفيديوهات الموجودة بأقصى ضغط وتحديث الكود...');
    try {
      const res = await recompressAllGifts(adminToken);
      onGiftsUpdated(res.gifts);
      const nextTotal = res.gifts.reduce((acc, g) => acc + (g.compressedSize || 0), 0);
      setStatus(
        res.optimizedCount > 0
          ? `تم تقليص حجم ${res.optimizedCount} فيديو وتحديث الكود الدائم · إجمالي المكتبة الآن ${formatFileSize(
              nextTotal
            )}.`
          : `جميع الفيديوهات مضغوطة ومدمجة بالكود بالفعل (${formatFileSize(nextTotal)}).`
      );
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'تعذر إعادة الضغط.');
    } finally {
      setIsRecompressing(false);
    }
  };

  const handleConfirmDelete = async (id: string) => {
    if (!adminToken) return;
    setDeletingId(id);
    try {
      const updated = await removeGift(id, adminToken);
      onGiftsUpdated(updated);
      setConfirmDeleteId(null);
      if (codePreviewId === id) {
        setCodePreviewId(null);
        setCodePreview(null);
      }
      setStatus('تم حذف الهدية وملف الكود الخاص بها نهائيًا.');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'تعذر حذف الهدية.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleToggleCodePreview = async (id: string) => {
    if (!adminToken) return;
    if (codePreviewId === id) {
      setCodePreviewId(null);
      setCodePreview(null);
      return;
    }
    setLoadingCodeId(id);
    try {
      const preview = await fetchGiftCodePreview(id, adminToken);
      setCodePreviewId(id);
      setCodePreview(preview);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'تعذر عرض الكود.');
    } finally {
      setLoadingCodeId(null);
    }
  };

  const handleSaveEdit = async (id: string) => {
    if (!adminToken) return;
    const trimmed = editName.trim();
    if (!trimmed) {
      setStatus('اكتب اسم الهدية.');
      return;
    }
    setIsSavingEdit(true);
    try {
      const updated = await updateGiftMetadata(
        id,
        { name: trimmed, price: editPrice.trim(), category: editCategory.trim() },
        adminToken
      );
      onGiftsUpdated(updated);
      setEditingId(null);
      setStatus(`تم تحديث بيانات «${trimmed}» وحفظها داخل الكود.`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'تعذر تحديث الهدية.');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleExportHtml = async () => {
    if (!adminToken) return;
    setIsExporting(true);
    try {
      await downloadStandaloneHtml(adminToken);
      setStatus('تم تحميل نسخة HTML مستقلة تحتوي على جميع الفيديوهات مدمجة ككود دائم.');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'تعذر تصدير النسخة المدمجة.');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isBusy) onClose();
      }}
    >
      <div className="w-full max-w-[700px] max-h-[92vh] flex flex-col rounded-[17px] border border-[#735a32] bg-[#17161b] text-white shadow-2xl overflow-hidden">
        <div className="px-4 py-3.5 border-b border-[#39333a] flex items-center justify-between gap-3 shrink-0">
          <h2 id="admin-modal-title" className="text-[17px] font-bold text-[#f3d99a]">
            إدارة المتجر · الرفع المتعدد والدمج بالكود
          </h2>
          <div className="flex items-center gap-2 shrink-0">
            {isAuthenticated ? (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => {
                  onAuthChange(null);
                  setStatus('');
                }}
                className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#514a52] bg-[#242229] hover:bg-[#2f2c35] px-3 py-2 text-xs font-bold text-[#d1c8ba] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>خروج</span>
              </button>
            ) : null}
            <button
              type="button"
              disabled={isBusy}
              onClick={onClose}
              className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#514a52] bg-[#242229] hover:bg-[#2f2c35] px-3.5 py-2 text-sm font-bold text-[#eee] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              <X className="w-4 h-4" />
              <span>إغلاق</span>
            </button>
          </div>
        </div>

        <div className="p-4 flex flex-col gap-4 overflow-y-auto">
          {checkingAuth ? (
            <div className="py-8 text-center text-sm text-[#aaa39a]">
              جارٍ التحقق من صلاحيات الإدارة...
            </div>
          ) : !isAuthenticated ? (
            <form onSubmit={handleAuthSubmit} className="flex flex-col gap-3.5 py-2">
              <div className="p-3 rounded-[10px] bg-[#292116] border border-[#66502d] text-[#e8d6af] text-[13px] leading-[1.75]">
                {adminStatus?.needsSetup
                  ? 'لأن الهدايا تُضغط وتُحوَّل إلى كود دائم وتظهر لجميع الزوار في العرض الخارجي، أنشئ كلمة مرور للوحة الإدارة أولًا لحماية المتجر.'
                  : 'أدخل كلمة مرور الإدارة لرفع دفعات الفيديوهات أو إدارة الهدايا المحفوظة داخل الكود.'}
              </div>

              <div>
                <label htmlFor="admin-passcode" className="block text-[13px] text-[#d1c3a7] mb-1.5 font-semibold">
                  {adminStatus?.needsSetup ? 'تعيين كلمة مرور الإدارة (4 أحرف على الأقل)' : 'كلمة مرور الإدارة'}
                </label>
                <input
                  id="admin-passcode"
                  type="password"
                  autoComplete={adminStatus?.needsSetup ? 'new-password' : 'current-password'}
                  value={passcode}
                  onChange={(e) => {
                    setPasscode(e.target.value);
                    if (authError) setAuthError('');
                  }}
                  placeholder="••••••••"
                  className="w-full bg-[#101015] text-white placeholder:text-[#7c756d] border border-[#4b444c] focus:border-[#d8b56b] focus:outline-none rounded-[10px] px-3 py-2.5 text-[15px] transition-colors"
                />
              </div>

              {authError ? (
                <div className="text-[13px] text-[#fca5a5] font-semibold" role="alert">
                  {authError}
                </div>
              ) : null}

              <button
                type="submit"
                disabled={isSubmittingAuth}
                className="gold-btn w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-[11px] font-extrabold text-[15px] transition-all cursor-pointer disabled:opacity-65"
              >
                <Lock className="w-4 h-4" />
                <span>
                  {isSubmittingAuth
                    ? 'جارٍ التحقق...'
                    : adminStatus?.needsSetup
                      ? 'حفظ كلمة المرور والدخول'
                      : 'دخول لوحة الإدارة'}
                </span>
              </button>
            </form>
          ) : (
            <>
              <div className="p-3 rounded-[10px] bg-[#292116] border border-[#66502d] text-[#e8d6af] text-[12.5px] leading-[1.75]">
                اختر أو اسحب أي عدد من الفيديوهات دفعة واحدة. يتم ضغط كل فيديو إلى حجم بالغ الصغر وتشفيره/تحويله إلى كود برمجي دائم داخل المشروع ثم عرضه فورًا في المعرض الخارجي بدون أي قاعدة بيانات.
              </div>

              <form onSubmit={handleStartBatch} className="flex flex-col gap-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="batch-category" className="block text-[13px] text-[#d1c3a7] mb-1.5 font-semibold">
                      التصنيف الافتراضي للدفعة
                    </label>
                    <input
                      id="batch-category"
                      type="text"
                      maxLength={60}
                      value={defaultCategory}
                      onChange={(e) => setDefaultCategory(e.target.value)}
                      placeholder="مثال: ملكي"
                      disabled={isBusy}
                      className="w-full bg-[#101015] text-white placeholder:text-[#7c756d] border border-[#4b444c] focus:border-[#d8b56b] focus:outline-none rounded-[10px] px-3 py-2 text-sm transition-colors"
                    />
                  </div>

                  <div>
                    <label htmlFor="batch-price" className="block text-[13px] text-[#d1c3a7] mb-1.5 font-semibold">
                      السعر الافتراضي بالدولار (اختياري)
                    </label>
                    <input
                      id="batch-price"
                      type="number"
                      min="0"
                      step="0.01"
                      value={defaultPrice}
                      onChange={(e) => setDefaultPrice(e.target.value)}
                      placeholder="10"
                      disabled={isBusy}
                      className="w-full bg-[#101015] text-white placeholder:text-[#7c756d] border border-[#4b444c] focus:border-[#d8b56b] focus:outline-none rounded-[10px] px-3 py-2 text-sm tabular-nums transition-colors"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <span className="block text-[13px] text-[#d1c3a7] mb-1.5 font-semibold">
                      قوة الضغط وتقليل الحجم
                    </span>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setCompressionLevel('ultra')}
                        className={`px-2.5 py-2 rounded-[10px] text-xs font-bold border transition-colors cursor-pointer ${
                          compressionLevel === 'ultra'
                            ? 'bg-[#2b2316] border-[#947541] text-[#f3d99a]'
                            : 'bg-[#101015] border-[#4b444c] text-[#aaa39a] hover:text-white'
                        }`}
                      >
                        ضغط فائق (لا يُذكر)
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setCompressionLevel('balanced')}
                        className={`px-2.5 py-2 rounded-[10px] text-xs font-bold border transition-colors cursor-pointer ${
                          compressionLevel === 'balanced'
                            ? 'bg-[#2b2316] border-[#947541] text-[#f3d99a]'
                            : 'bg-[#101015] border-[#4b444c] text-[#aaa39a] hover:text-white'
                        }`}
                      >
                        متوازن (جودة أعلى)
                      </button>
                    </div>
                  </div>

                  <div>
                    <span className="block text-[13px] text-[#d1c3a7] mb-1.5 font-semibold">
                      تنسيق إطار الفيديو
                    </span>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setFormatMode('portrait-4-5')}
                        className={`px-2.5 py-2 rounded-[10px] text-xs font-bold border transition-colors cursor-pointer ${
                          formatMode === 'portrait-4-5'
                            ? 'bg-[#2b2316] border-[#947541] text-[#f3d99a]'
                            : 'bg-[#101015] border-[#4b444c] text-[#aaa39a] hover:text-white'
                        }`}
                      >
                        قالب المعرض (4:5)
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setFormatMode('auto')}
                        className={`px-2.5 py-2 rounded-[10px] text-xs font-bold border transition-colors cursor-pointer ${
                          formatMode === 'auto'
                            ? 'bg-[#2b2316] border-[#947541] text-[#f3d99a]'
                            : 'bg-[#101015] border-[#4b444c] text-[#aaa39a] hover:text-white'
                        }`}
                      >
                        الأبعاد الأصلية
                      </button>
                    </div>
                  </div>
                </div>

                <div>
                  <input
                    ref={fileInputRef}
                    id="gift-videos-multi"
                    type="file"
                    multiple
                    accept="video/mp4,.mp4,video/quicktime,video/webm,.m4v"
                    disabled={isBusy}
                    onChange={(e) => {
                      if (e.target.files) {
                        addFilesToQueue(e.target.files);
                      }
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      if (!isBusy) fileInputRef.current?.click();
                    }}
                    onKeyDown={(e) => {
                      if ((e.key === 'Enter' || e.key === ' ') && !isBusy) {
                        e.preventDefault();
                        fileInputRef.current?.click();
                      }
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (!isBusy) setIsDragging(true);
                    }}
                    onDragLeave={() => setIsDragging(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setIsDragging(false);
                      if (!isBusy && e.dataTransfer.files?.length) {
                        addFilesToQueue(e.dataTransfer.files);
                      }
                    }}
                    className={`rounded-xl border border-dashed p-5 text-center transition-colors cursor-pointer ${
                      isDragging
                        ? 'border-[#f3d99a] bg-[#2b2316]/60'
                        : 'border-[#66502d] bg-[#101015] hover:border-[#d8b56b]'
                    } ${isBusy ? 'opacity-60 pointer-events-none' : ''}`}
                  >
                    <Film className="w-6 h-6 text-[#f3d99a] mx-auto mb-2" />
                    <div className="text-sm font-bold text-[#f7f2e8]">
                      اضغط لاختيار عدد كبير من الفيديوهات أو اسحبها هنا
                    </div>
                    <div className="text-xs text-[#aaa39a] mt-1">
                      MP4 / MOV / WebM · يمكنك اختيار 10 أو 50 أو أكثر دفعة واحدة (حتى 200 MB للفيديو)
                    </div>
                  </div>
                </div>

                {queue.length > 0 ? (
                  <div className="rounded-xl border border-[#39333a] bg-[#111116] p-3 flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2 text-xs text-[#aaa39a]">
                      <span className="font-bold text-[#f3d99a] tabular-nums">
                        قائمة الرفع ({queue.length} فيديو · مكتمل {completedCount})
                      </span>
                      {!isProcessingBatch ? (
                        <button
                          type="button"
                          onClick={() => setQueue([])}
                          className="text-xs text-[#d1c8ba] hover:text-white cursor-pointer"
                        >
                          تفريغ القائمة
                        </button>
                      ) : null}
                    </div>

                    <div className="flex flex-col gap-2 max-h-56 overflow-y-auto pl-1">
                      {queue.map((item) => (
                        <div
                          key={item.uid}
                          className="p-2.5 rounded-lg bg-[#17161b] border border-[#39333a] flex flex-col gap-2"
                        >
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              maxLength={100}
                              value={item.name}
                              disabled={isProcessingBatch || item.state === 'done'}
                              onChange={(e) => {
                                const val = e.target.value;
                                setQueue((prev) =>
                                  prev.map((q) => (q.uid === item.uid ? { ...q, name: val } : q))
                                );
                              }}
                              aria-label="اسم الهدية"
                              className="flex-1 min-w-0 bg-[#101015] text-white border border-[#3f3941] focus:border-[#d8b56b] focus:outline-none rounded-md px-2.5 py-1.5 text-xs font-semibold"
                            />
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={item.price}
                              disabled={isProcessingBatch || item.state === 'done'}
                              onChange={(e) => {
                                const val = e.target.value;
                                setQueue((prev) =>
                                  prev.map((q) => (q.uid === item.uid ? { ...q, price: val } : q))
                                );
                              }}
                              placeholder="$"
                              aria-label="السعر"
                              className="w-16 bg-[#101015] text-white border border-[#3f3941] focus:border-[#d8b56b] focus:outline-none rounded-md px-2 py-1.5 text-xs tabular-nums"
                            />
                            {!isProcessingBatch && item.state !== 'done' ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setQueue((prev) => prev.filter((q) => q.uid !== item.uid))
                                }
                                aria-label="إزالة من القائمة"
                                className="p-1.5 rounded-md bg-[#242229] hover:bg-[#312e38] text-[#aaa39a] hover:text-white cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            ) : item.state === 'done' ? (
                              <CheckCircle2 className="w-4 h-4 text-[#d8b56b] shrink-0" />
                            ) : null}
                          </div>

                          <div className="flex items-center justify-between gap-2 text-[11px] text-[#aaa39a]">
                            <span className="truncate">{item.file.name}</span>
                            <span className="tabular-nums shrink-0">
                              {item.state === 'done' && item.resultSize != null ? (
                                <span className="text-[#f3d99a] font-semibold">
                                  {formatFileSize(item.file.size)} ← {formatFileSize(item.resultSize)}
                                  {item.savingsPercent ? ` (-${item.savingsPercent}%)` : ''} · مدمج ✓
                                </span>
                              ) : item.state === 'uploading' ? (
                                <span className="text-[#f3d99a]">جارٍ الرفع {item.progress}%</span>
                              ) : item.state === 'processing' ? (
                                <span className="text-[#f3d99a]">جارٍ الضغط والتشفير بالكود...</span>
                              ) : item.state === 'error' ? (
                                <span className="text-[#fca5a5]">{item.error || 'خطأ'}</span>
                              ) : (
                                <span>{formatFileSize(item.file.size)} · في الانتظار</span>
                              )}
                            </span>
                          </div>

                          {item.state === 'uploading' || item.state === 'processing' ? (
                            <div className="w-full bg-[#101015] rounded-full h-1.5 overflow-hidden">
                              <div
                                className="h-full bg-gradient-to-l from-[#f3d99a] to-[#b48a42] transition-all duration-200"
                                style={{
                                  width: item.state === 'processing' ? '100%' : `${item.progress}%`,
                                }}
                              />
                            </div>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div className="min-h-[20px] text-[13px] text-[#f3d99a] font-semibold leading-relaxed" role="status">
                  {status}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    disabled={isBusy || pendingCount === 0}
                    className="gold-btn flex-1 inline-flex items-center justify-center gap-2 py-3 px-4 rounded-[11px] font-extrabold text-[15px] transition-all cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
                  >
                    <Upload className="w-4 h-4" />
                    <span>
                      {isProcessingBatch
                        ? 'جارٍ ضغط وتشفير ودمج الفيديوهات...'
                        : pendingCount > 1
                          ? `ضغط وتشفير ودمج (${pendingCount}) فيديو داخل الكود`
                          : pendingCount === 1
                            ? 'ضغط وتشفير ودمج الفيديو داخل الكود'
                            : 'اختر الفيديوهات للبدء'}
                    </span>
                  </button>

                  {isProcessingBatch ? (
                    <button
                      type="button"
                      onClick={() => {
                        cancelBatchRef.current = true;
                      }}
                      className="inline-flex items-center gap-1.5 py-3 px-4 rounded-[11px] border border-[#b91c1c] bg-[#7f1d1d] hover:bg-[#991b1b] text-white text-sm font-bold cursor-pointer whitespace-nowrap"
                    >
                      <Square className="w-3.5 h-3.5" />
                      <span>إيقاف</span>
                    </button>
                  ) : null}
                </div>
              </form>

              <div className="pt-3 border-t border-[#39333a]">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-bold text-[15px] text-[#f7f2e8]">
                      الهدايا المدمجة بشكل دائم في الكود
                    </h3>
                    <span className="text-xs text-[#aaa39a] tabular-nums">
                      ({gifts.length} هدية · {formatFileSize(totalLibraryBytes)})
                    </span>
                  </div>

                  {gifts.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={handleRecompressAll}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#242229] hover:bg-[#312e38] border border-[#514a52] text-[#e8d6af] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                      >
                        <Minimize2 className="w-3.5 h-3.5" />
                        <span>{isRecompressing ? 'جارٍ الضغط...' : 'ضغط الكل لأصغر حجم'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={isExporting || isBusy}
                        onClick={handleExportHtml}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#242229] hover:bg-[#312e38] border border-[#735a32] text-[#f3d99a] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{isExporting ? 'جارٍ التصدير...' : 'تحميل HTML مدمج'}</span>
                      </button>
                    </div>
                  ) : null}
                </div>

                {gifts.length === 0 ? (
                  <p className="text-[13px] text-[#aaa39a] py-2">لا توجد هدايا منشورة.</p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {gifts.map((g) => {
                      const isConfirming = confirmDeleteId === g.id;
                      const isDeleting = deletingId === g.id;
                      const isEditing = editingId === g.id;
                      const isShowingCode = codePreviewId === g.id && codePreview;

                      return (
                        <div
                          key={g.id}
                          className="rounded-[10px] bg-[#111116] border border-[#39333a] overflow-hidden"
                        >
                          <div className="flex items-center justify-between gap-3 p-2.5">
                            <div className="min-w-0">
                              <div className="font-bold text-sm text-[#f7f2e8] truncate">{g.name}</div>
                              <div className="text-xs text-[#aaa39a] flex flex-wrap items-center gap-1.5">
                                <span>{g.category || 'هدايا'}</span>
                                {g.price !== '' && g.price != null ? (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="text-[#f3d99a] tabular-nums">
                                      ${Number(g.price).toFixed(2)}
                                    </span>
                                  </>
                                ) : null}
                                <span aria-hidden="true">·</span>
                                <span className="tabular-nums">
                                  {formatFileSize(g.compressedSize)}
                                  {g.savingsPercent > 0 ? ` (-${g.savingsPercent}%)` : ''}
                                </span>
                                {g.width && g.height ? (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="tabular-nums">
                                      {g.width}×{g.height}
                                    </span>
                                  </>
                                ) : null}
                                {g.embeddedInCode ? (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="text-[#d8b56b]">مدمج ككود دائم</span>
                                  </>
                                ) : null}
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {!isConfirming ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => {
                                      if (isEditing) {
                                        setEditingId(null);
                                      } else {
                                        setEditingId(g.id);
                                        setEditName(g.name);
                                        setEditPrice(g.price || '');
                                        setEditCategory(g.category || '');
                                      }
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#242229] hover:bg-[#312e38] border border-[#514a52] text-[#e8d6af] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                    <span>{isEditing ? 'إلغاء' : 'تعديل'}</span>
                                  </button>

                                  <button
                                    type="button"
                                    disabled={loadingCodeId === g.id || isBusy}
                                    onClick={() => handleToggleCodePreview(g.id)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#242229] hover:bg-[#312e38] border border-[#514a52] text-[#f3d99a] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                                  >
                                    <Code2 className="w-3.5 h-3.5" />
                                    <span>{codePreviewId === g.id ? 'إخفاء' : 'الكود'}</span>
                                  </button>
                                </>
                              ) : null}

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
                                  disabled={isBusy}
                                  onClick={() => setConfirmDeleteId(g.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#242229] hover:bg-[#312e38] border border-[#514a52] text-[#eee] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>حذف</span>
                                </button>
                              )}
                            </div>
                          </div>

                          {isEditing ? (
                            <div className="border-t border-[#39333a] bg-[#16151b] p-2.5 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                              <input
                                type="text"
                                maxLength={100}
                                value={editName}
                                onChange={(e) => setEditName(e.target.value)}
                                placeholder="اسم الهدية"
                                className="flex-1 bg-[#101015] text-white border border-[#4b444c] focus:border-[#d8b56b] focus:outline-none rounded-lg px-2.5 py-1.5 text-xs font-semibold"
                              />
                              <input
                                type="text"
                                maxLength={60}
                                value={editCategory}
                                onChange={(e) => setEditCategory(e.target.value)}
                                placeholder="التصنيف"
                                className="sm:w-28 bg-[#101015] text-white border border-[#4b444c] focus:border-[#d8b56b] focus:outline-none rounded-lg px-2.5 py-1.5 text-xs"
                              />
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={editPrice}
                                onChange={(e) => setEditPrice(e.target.value)}
                                placeholder="السعر $"
                                className="sm:w-20 bg-[#101015] text-white border border-[#4b444c] focus:border-[#d8b56b] focus:outline-none rounded-lg px-2.5 py-1.5 text-xs tabular-nums"
                              />
                              <button
                                type="button"
                                disabled={isSavingEdit}
                                onClick={() => handleSaveEdit(g.id)}
                                className="gold-btn px-3 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer whitespace-nowrap disabled:opacity-60"
                              >
                                {isSavingEdit ? 'جارٍ الحفظ...' : 'حفظ'}
                              </button>
                            </div>
                          ) : null}

                          {isShowingCode ? (
                            <div className="border-t border-[#39333a] bg-[#0a0a0e] p-2.5">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#aaa39a] mb-1.5" dir="ltr">
                                <span className="font-mono text-[#f3d99a] truncate">{codePreview.codePath}</span>
                                <span className="tabular-nums shrink-0">
                                  {codePreview.sha256 ? `SHA256: ${codePreview.sha256.slice(0, 12)}… · ` : ''}
                                  {codePreview.totalChars > 0
                                    ? `${codePreview.totalChars.toLocaleString()} chars`
                                    : ''}
                                </span>
                              </div>
                              <pre
                                dir="ltr"
                                className="m-0 p-2 rounded bg-[#14141a] text-[11px] leading-relaxed text-[#d1c8ba] font-mono overflow-x-auto whitespace-pre-wrap break-all max-h-36"
                              >
                                {codePreview.snippet}
                              </pre>
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
