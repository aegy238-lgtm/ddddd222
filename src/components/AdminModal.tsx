import { useEffect, useRef, useState } from 'react';
import { Code2, Download, Lock, LogOut, Trash2, Upload, X } from 'lucide-react';
import type { GiftItem, VideoFormatMode } from '../data/gifts';
import {
  downloadStandaloneHtml,
  fetchAdminStatus,
  fetchGiftCodePreview,
  loginAdminPasscode,
  removeGift,
  setupAdminPasscode,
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

const MAX_FILE_BYTES = 200 * 1024 * 1024;

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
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

  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [category, setCategory] = useState('');
  const [formatMode, setFormatMode] = useState<VideoFormatMode>('portrait-4-5');
  const [file, setFile] = useState<File | null>(null);
  const [status, setStatus] = useState('');
  const [isPublishing, setIsPublishing] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [uploadPhase, setUploadPhase] = useState<'idle' | 'uploading' | 'processing'>('idle');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [codePreviewId, setCodePreviewId] = useState<string | null>(null);
  const [codePreview, setCodePreview] = useState<GiftCodePreview | null>(null);
  const [loadingCodeId, setLoadingCodeId] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setConfirmDeleteId(null);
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
      if (e.key === 'Escape' && !isPublishing) {
        onClose();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      cancelled = true;
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, adminToken, onAuthChange, onClose, isPublishing]);

  if (!isOpen) return null;

  const isAuthenticated = Boolean(adminToken && adminStatus?.authenticated);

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

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) {
      setStatus('يرجى تسجيل الدخول أولًا.');
      return;
    }

    if (
      !file ||
      (!file.name.toLowerCase().endsWith('.mp4') &&
        !file.name.toLowerCase().endsWith('.mov') &&
        !file.name.toLowerCase().endsWith('.webm') &&
        file.type !== 'video/mp4')
    ) {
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

    setIsPublishing(true);
    setUploadPercent(0);
    setUploadPhase('uploading');
    setStatus('جارٍ رفع الفيديو...');

    try {
      const result = await uploadAndEmbedGift(
        {
          name: trimmedName,
          price: numericPrice,
          category: category.trim(),
          formatMode,
          file,
        },
        adminToken,
        (percent, phase) => {
          setUploadPercent(percent);
          setUploadPhase(phase);
          if (phase === 'processing') {
            setStatus('جارٍ ضغط الفيديو وتنسيقه وتحويله إلى كود برمجي دائم...');
          } else {
            setStatus(`جارٍ رفع الفيديو... ${percent}%`);
          }
        }
      );

      onGiftsUpdated(result.gifts);
      setName('');
      setPrice('');
      setCategory('');
      setFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }

      const savedText =
        result.gift.savingsPercent > 0
          ? `تقليل الحجم من ${formatFileSize(result.gift.originalSize)} إلى ${formatFileSize(
              result.gift.compressedSize
            )} (-${result.gift.savingsPercent}%)`
          : `الحجم النهائي ${formatFileSize(result.gift.compressedSize)}`;

      setStatus(
        `تم نشر «${result.gift.name}» وحفظه ككود دائم في ${result.gift.codePath} (${result.gift.width}×${result.gift.height}) · ${savedText}.`
      );
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'تعذر نشر الهدية.');
    } finally {
      setIsPublishing(false);
      setUploadPhase('idle');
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
        if (e.target === e.currentTarget && !isPublishing) onClose();
      }}
    >
      <div className="w-full max-w-[650px] max-h-[90vh] flex flex-col rounded-[17px] border border-[#735a32] bg-[#17161b] text-white shadow-2xl overflow-hidden">
        <div className="px-4 py-3.5 border-b border-[#39333a] flex items-center justify-between gap-3 shrink-0">
          <h2 id="admin-modal-title" className="text-[17px] font-bold text-[#f3d99a]">
            إدارة المتجر
          </h2>
          <div className="flex items-center gap-2 shrink-0">
            {isAuthenticated ? (
              <button
                type="button"
                disabled={isPublishing}
                onClick={() => {
                  onAuthChange(null);
                  setStatus('');
                }}
                className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#514a52] bg-[#242229] hover:bg-[#2f2c35] px-3 py-2 text-xs font-bold text-[#d1c8ba] transition-colors cursor-pointer whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>خروج</span>
              </button>
            ) : null}
            <button
              type="button"
              disabled={isPublishing}
              onClick={onClose}
              className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#514a52] bg-[#242229] hover:bg-[#2f2c35] px-3.5 py-2 text-sm font-bold text-[#eee] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              <X className="w-4 h-4" />
              <span>إغلاق</span>
            </button>
          </div>
        </div>

        <div className="p-4 flex flex-col gap-3.5 overflow-y-auto">
          {checkingAuth ? (
            <div className="py-8 text-center text-sm text-[#aaa39a]">
              جارٍ التحقق من صلاحيات الإدارة...
            </div>
          ) : !isAuthenticated ? (
            <form onSubmit={handleAuthSubmit} className="flex flex-col gap-3.5 py-2">
              <div className="p-3 rounded-[10px] bg-[#292116] border border-[#66502d] text-[#e8d6af] text-[13px] leading-[1.75]">
                {adminStatus?.needsSetup
                  ? 'لأن الهدايا تُحوَّل إلى كود دائم وتظهر لجميع الزوار في العرض الخارجي، أنشئ كلمة مرور للوحة الإدارة أولًا لحماية المتجر.'
                  : 'أدخل كلمة مرور الإدارة لرفع فيديوهات جديدة أو إدارة الهدايا المحفوظة داخل الكود.'}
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
                أي فيديو ترفعه هنا يتم ضغطه تلقائيًا وتنسيقه ثم تحويله إلى ملف كود برمجي دائم داخل المشروع (<span dir="ltr" className="font-mono text-[#f3d99a]">src/data/videos/</span> و<span dir="ltr" className="font-mono text-[#f3d99a]">src/data/gifts.ts</span>) ليظهر مباشرة في العرض الخارجي ويبقى مدمجًا عند النشر على الرابط بدون أي قاعدة بيانات.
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
                    disabled={isPublishing}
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
                      disabled={isPublishing}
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
                      disabled={isPublishing}
                      className="w-full bg-[#101015] text-white placeholder:text-[#7c756d] border border-[#4b444c] focus:border-[#d8b56b] focus:outline-none rounded-[10px] px-3 py-2.5 text-[15px] transition-colors"
                    />
                  </div>
                </div>

                <div>
                  <span className="block text-[13px] text-[#d1c3a7] mb-1.5 font-semibold">
                    تنسيق شكل الفيديو عند الضغط
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={isPublishing}
                      onClick={() => setFormatMode('portrait-4-5')}
                      className={`px-3 py-2 rounded-[10px] text-xs font-bold border transition-colors cursor-pointer ${
                        formatMode === 'portrait-4-5'
                          ? 'bg-[#2b2316] border-[#947541] text-[#f3d99a]'
                          : 'bg-[#101015] border-[#4b444c] text-[#aaa39a] hover:text-white'
                      }`}
                    >
                      قالب المعرض الموحّد (4:5 · 640×800)
                    </button>
                    <button
                      type="button"
                      disabled={isPublishing}
                      onClick={() => setFormatMode('auto')}
                      className={`px-3 py-2 rounded-[10px] text-xs font-bold border transition-colors cursor-pointer ${
                        formatMode === 'auto'
                          ? 'bg-[#2b2316] border-[#947541] text-[#f3d99a]'
                          : 'bg-[#101015] border-[#4b444c] text-[#aaa39a] hover:text-white'
                      }`}
                    >
                      الأبعاد الأصلية المضغوطة
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="gift-video" className="block text-[13px] text-[#d1c3a7] mb-1.5 font-semibold">
                    فيديو MP4 (حتى 200 MB · يُضغط ويُحوَّل لكود دائم)
                  </label>
                  <input
                    ref={fileInputRef}
                    id="gift-video"
                    type="file"
                    accept="video/mp4,.mp4,video/quicktime,video/webm"
                    disabled={isPublishing}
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

                {isPublishing ? (
                  <div className="w-full bg-[#101015] border border-[#39333a] rounded-full h-2 overflow-hidden">
                    <div
                      className={`h-full bg-gradient-to-l from-[#f3d99a] to-[#b48a42] transition-all duration-200 ${
                        uploadPhase === 'processing' ? 'w-full opacity-80' : ''
                      }`}
                      style={
                        uploadPhase === 'uploading' ? { width: `${uploadPercent}%` } : undefined
                      }
                    />
                  </div>
                ) : null}

                <div className="min-h-[20px] text-[13px] text-[#f3d99a] font-semibold leading-relaxed" role="status">
                  {status}
                </div>

                <button
                  type="submit"
                  disabled={isPublishing}
                  className="gold-btn w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-[11px] font-extrabold text-[15px] transition-all cursor-pointer disabled:opacity-65 disabled:cursor-wait"
                >
                  <Upload className="w-4 h-4" />
                  <span>
                    {uploadPhase === 'processing'
                      ? 'جارٍ الضغط والتحويل لكود دائم...'
                      : isPublishing
                        ? `جارٍ الرفع (${uploadPercent}%)...`
                        : 'نشر الهدية وحفظها داخل الكود'}
                  </span>
                </button>
              </form>

              <div className="pt-3 border-t border-[#39333a]">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                  <div className="flex items-center gap-2">
                    <h3 className="font-bold text-[15px] text-[#f7f2e8]">
                      الهدايا المحفوظة بشكل دائم داخل الكود
                    </h3>
                    <span className="text-xs text-[#aaa39a] tabular-nums">({gifts.length})</span>
                  </div>

                  {gifts.length > 0 ? (
                    <button
                      type="button"
                      disabled={isExporting}
                      onClick={handleExportHtml}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#242229] hover:bg-[#312e38] border border-[#735a32] text-[#f3d99a] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{isExporting ? 'جارٍ التصدير...' : 'تحميل نسخة HTML مدمجة'}</span>
                    </button>
                  ) : null}
                </div>

                {gifts.length === 0 ? (
                  <p className="text-[13px] text-[#aaa39a] py-2">لا توجد هدايا منشورة.</p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {gifts.map((g) => {
                      const isConfirming = confirmDeleteId === g.id;
                      const isDeleting = deletingId === g.id;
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
                                <button
                                  type="button"
                                  disabled={loadingCodeId === g.id}
                                  onClick={() => handleToggleCodePreview(g.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#242229] hover:bg-[#312e38] border border-[#514a52] text-[#f3d99a] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  <Code2 className="w-3.5 h-3.5" />
                                  <span>{codePreviewId === g.id ? 'إخفاء الكود' : 'عرض الكود'}</span>
                                </button>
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
                                  onClick={() => setConfirmDeleteId(g.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#242229] hover:bg-[#312e38] border border-[#514a52] text-[#eee] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>حذف</span>
                                </button>
                              )}
                            </div>
                          </div>

                          {isShowingCode ? (
                            <div className="border-t border-[#39333a] bg-[#0a0a0e] p-2.5">
                              <div className="flex items-center justify-between text-[11px] text-[#aaa39a] mb-1.5" dir="ltr">
                                <span className="font-mono text-[#f3d99a] truncate">{codePreview.codePath}</span>
                                {codePreview.totalChars > 0 ? (
                                  <span className="tabular-nums shrink-0">
                                    {codePreview.totalChars.toLocaleString()} chars
                                  </span>
                                ) : null}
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
