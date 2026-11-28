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
  Save,
  Square,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { CompressionLevel, GiftItem, StoreSection, VideoFormatMode } from '../data/gifts';
import { normalizeSection, STORE_SECTION_MAP, STORE_SECTIONS } from '../data/sections';
import {
  bulkRenameGifts,
  downloadStandaloneHtml,
  fetchAdminStatus,
  fetchGiftCodePreview,
  loginAdminPasscode,
  recompressAllGifts,
  removeGift,
  setupAdminPasscode,
  updateGiftMetadata,
  uploadAndEmbedGiftBatch,
  type AdminStatus,
  type GiftCodePreview,
} from '../lib/api';

interface AdminModalProps {
  isOpen: boolean;
  onClose: () => void;
  gifts: GiftItem[];
  initialUploadSection?: StoreSection;
  adminToken: string | null;
  onAuthChange: (token: string | null) => void;
  onGiftsUpdated: (gifts: GiftItem[]) => void;
  onGiftsAdded: (added: GiftItem[]) => void;
}

interface QueueEntry {
  uid: string;
  file: File;
  name: string;
  price: string;
  category: string;
  section: StoreSection;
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
  return (normalized || 'عنصر').slice(0, 100);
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
  initialUploadSection = 'gifts',
  adminToken,
  onAuthChange,
  onGiftsUpdated,
  onGiftsAdded,
}: AdminModalProps) {
  const [adminStatus, setAdminStatus] = useState<AdminStatus | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [authError, setAuthError] = useState('');
  const [isSubmittingAuth, setIsSubmittingAuth] = useState(false);

  const [uploadSection, setUploadSection] = useState<StoreSection>(initialUploadSection);
  const [defaultCategory, setDefaultCategory] = useState('');
  const [defaultPrice, setDefaultPrice] = useState('');
  const [formatMode, setFormatMode] = useState<VideoFormatMode>('portrait-4-5');
  const [compressionLevel, setCompressionLevel] = useState<CompressionLevel>('instant');
  const [queue, setQueue] = useState<QueueEntry[]>([]);
  const [visibleQueueLimit, setVisibleQueueLimit] = useState(40);
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessingBatch, setIsProcessingBatch] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{
    total: number;
    completed: number;
    failed: number;
    startedAt: number;
  } | null>(null);
  const [status, setStatus] = useState('');

  const [adminSectionFilter, setAdminSectionFilter] = useState<'all' | StoreSection>('all');
  const [visiblePublishedLimit, setVisiblePublishedLimit] = useState(30);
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
  const [editSection, setEditSection] = useState<StoreSection>('gifts');
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Queue & Published Bulk Rename state
  const [queueBaseName, setQueueBaseName] = useState('');
  const [queueUseNumbering, setQueueUseNumbering] = useState(true);
  const [isBulkRenameOpen, setIsBulkRenameOpen] = useState(false);
  const [bulkRenameTab, setBulkRenameTab] = useState<'pattern' | 'quick'>('quick');
  const [bulkBaseName, setBulkBaseName] = useState('');
  const [bulkScope, setBulkScope] = useState<'all' | StoreSection>('all');
  const [bulkUseNumbering, setBulkUseNumbering] = useState(true);
  const [bulkStartNumber, setBulkStartNumber] = useState('1');
  const [quickDraftNames, setQuickDraftNames] = useState<Record<string, string>>({});
  const [isBulkRenaming, setIsBulkRenaming] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cancelBatchRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (isOpen) {
      setUploadSection(initialUploadSection);
    }
  }, [isOpen, initialUploadSection]);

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

  const sectionCounts = useMemo(() => {
    const counts: Record<StoreSection, number> = { gifts: 0, frames: 0, vip: 0, ribbons: 0 };
    for (const g of gifts) {
      counts[normalizeSection(g.section)] += 1;
    }
    return counts;
  }, [gifts]);

  const filteredPublished = useMemo(() => {
    if (adminSectionFilter === 'all') return gifts;
    return gifts.filter((g) => normalizeSection(g.section) === adminSectionFilter);
  }, [gifts, adminSectionFilter]);

  const pendingCount = useMemo(
    () => queue.filter((q) => q.state === 'pending' || q.state === 'error').length,
    [queue]
  );

  const completedCount = useMemo(
    () => queue.filter((q) => q.state === 'done').length,
    [queue]
  );

  const quickChangedCount = useMemo(() => {
    let count = 0;
    for (const g of gifts) {
      const draft = quickDraftNames[g.id];
      if (draft !== undefined && draft.trim() !== '' && draft.trim() !== g.name) {
        count += 1;
      }
    }
    return count;
  }, [gifts, quickDraftNames]);

  const bulkPatternTargetCount = useMemo(() => {
    if (bulkScope === 'all') return gifts.length;
    return gifts.filter((g) => normalizeSection(g.section) === bulkScope).length;
  }, [gifts, bulkScope]);

  if (!isOpen) return null;

  const isAuthenticated = Boolean(adminToken && adminStatus?.authenticated);
  const isBusy = isProcessingBatch || isRecompressing || isBulkRenaming;

  const applyQueueBaseName = () => {
    const trimmed = queueBaseName.trim();
    if (!trimmed) return;
    let counter = 1;
    setQueue((prev) =>
      prev.map((item) => {
        if (item.state === 'done') return item;
        const nextName = (queueUseNumbering ? `${trimmed} ${counter}` : trimmed).slice(0, 100);
        counter += 1;
        return { ...item, name: nextName };
      })
    );
    setStatus(
      queueUseNumbering
        ? `تم تعيين الاسم «${trimmed} 1..${counter - 1}» لعناصر قائمة الرفع.`
        : `تم تعيين الاسم «${trimmed}» لعناصر قائمة الرفع.`
    );
  };

  const handleApplyPatternRename = async () => {
    if (!adminToken) return;
    const trimmed = bulkBaseName.trim();
    if (!trimmed) {
      setStatus('اكتب الاسم الأساسي أولًا.');
      return;
    }
    const startNum = Math.max(1, Math.floor(Number(bulkStartNumber) || 1));
    setIsBulkRenaming(true);
    try {
      const res = await bulkRenameGifts(
        {
          mode: 'pattern',
          baseName: trimmed,
          scope: bulkScope,
          useNumbering: bulkUseNumbering,
          startNumber: startNum,
          separator: ' ',
        },
        adminToken
      );
      onGiftsUpdated(res.gifts);
      setQuickDraftNames({});
      setStatus(
        res.updatedCount > 0
          ? `تم تعيين الأسماء وتحديث ${res.updatedCount.toLocaleString()} ملف وحفظها داخل الكود.`
          : 'الأسماء مطابقة بالفعل ولم يتم تغيير أي ملف.'
      );
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'تعذر إعادة تسمية الملفات.');
    } finally {
      setIsBulkRenaming(false);
    }
  };

  const handleSaveQuickNames = async () => {
    if (!adminToken) return;
    const updates: Array<{ id: string; name: string }> = [];
    for (const g of gifts) {
      const draft = quickDraftNames[g.id];
      if (draft === undefined) continue;
      const trimmed = draft.trim();
      if (!trimmed) {
        setStatus(`لا يمكن ترك اسم الملف «${g.name}» فارغًا.`);
        return;
      }
      if (trimmed !== g.name) {
        updates.push({ id: g.id, name: trimmed });
      }
    }
    if (updates.length === 0) {
      setStatus('لم تقم بتعديل أي اسم بعد.');
      return;
    }

    setIsBulkRenaming(true);
    try {
      const res = await bulkRenameGifts({ mode: 'map', updates }, adminToken);
      onGiftsUpdated(res.gifts);
      setQuickDraftNames({});
      setStatus(`تم حفظ الأسماء الجديدة لـ ${res.updatedCount.toLocaleString()} ملف داخل الكود.`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'تعذر حفظ الأسماء.');
    } finally {
      setIsBulkRenaming(false);
    }
  };

  const handleBatchSectionChange = (nextSection: StoreSection) => {
    setUploadSection(nextSection);
    // Sync pending queue items to the newly chosen section
    setQueue((prev) =>
      prev.map((item) => (item.state === 'pending' ? { ...item, section: nextSection } : item))
    );
  };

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
        section: uploadSection,
        state: 'pending',
        progress: 0,
      });
    }

    if (accepted.length > 0) {
      setQueue((prev) => [...prev, ...accepted]);
      const secLabel = STORE_SECTION_MAP[uploadSection].label;
      setStatus(
        skippedCount > 0
          ? `تمت إضافة ${accepted.length} فيديو لقسم «${secLabel}» وتجاهل ${skippedCount} ملف غير مدعوم أو أكبر من 200 MB.`
          : `تمت إضافة ${accepted.length} فيديو لقسم «${secLabel}» جاهزة للضغط والدمج بالكود.`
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
        adminEnabled: true,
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
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const startedAt = Date.now();
    setBatchProgress({
      total: targets.length,
      completed: 0,
      failed: 0,
      startedAt,
    });

    // Pack files into proxy-safe micro-batches (max 8 files or 8 MB per HTTP request)
    // so Cloud Run / proxies never buffer-stall or hit request size limits,
    // and progress updates smoothly every second.
    const MAX_FILES_PER_CHUNK = 8;
    const MAX_BYTES_PER_CHUNK = 8 * 1024 * 1024;
    const chunks: QueueEntry[][] = [];
    let currentChunk: QueueEntry[] = [];
    let currentChunkBytes = 0;

    for (const item of targets) {
      if (
        currentChunk.length >= MAX_FILES_PER_CHUNK ||
        (currentChunk.length > 0 && currentChunkBytes + item.file.size > MAX_BYTES_PER_CHUNK)
      ) {
        chunks.push(currentChunk);
        currentChunk = [];
        currentChunkBytes = 0;
      }
      currentChunk.push(item);
      currentChunkBytes += item.file.size;
    }
    if (currentChunk.length > 0) {
      chunks.push(currentChunk);
    }

    let succeeded = 0;
    let failed = 0;
    let totalBefore = 0;
    let totalAfter = 0;
    let chunkCursor = 0;
    const CONCURRENT_CHUNKS = Math.min(2, chunks.length);
    const chunkProgressMap = new Map<number, number>();

    setStatus(
      `جارٍ الرفع السريع لـ ${targets.length.toLocaleString()} فيديو (${chunks.length} دفعة سريعة)...`
    );

    const updateLiveOverallProgress = () => {
      let inFlightEquivalent = 0;
      for (const [idx, pct] of chunkProgressMap.entries()) {
        inFlightEquivalent += (chunks[idx].length * pct) / 100;
      }
      const effectiveDone = Math.min(
        targets.length,
        Math.max(succeeded + failed, Math.floor(succeeded + failed + inFlightEquivalent * 0.85))
      );
      setBatchProgress({
        total: targets.length,
        completed: effectiveDone,
        failed,
        startedAt,
      });
    };

    const runChunkWorker = async () => {
      while (true) {
        if (cancelBatchRef.current) break;
        const myIndex = chunkCursor;
        chunkCursor += 1;
        if (myIndex >= chunks.length) break;

        const chunk = chunks[myIndex];
        const chunkUidSet = new Set(chunk.map((c) => c.uid));
        chunkProgressMap.set(myIndex, 2);

        setQueue((prev) =>
          prev.map((q) =>
            chunkUidSet.has(q.uid)
              ? { ...q, state: 'uploading', progress: 2, error: undefined }
              : q
          )
        );

        const batchItems = chunk.map((item) => ({
          name: item.name.trim() || cleanNameFromFile(item.file.name),
          price: item.price.trim() !== '' ? item.price.trim() : defaultPrice.trim(),
          category: item.category.trim() || defaultCategory.trim(),
          section: item.section || uploadSection,
          file: item.file,
        }));

        try {
          const result = await uploadAndEmbedGiftBatch(
            batchItems,
            {
              section: uploadSection,
              category: defaultCategory.trim(),
              price: defaultPrice.trim(),
              formatMode,
              compressionLevel,
            },
            adminToken,
            (percent, phase) => {
              chunkProgressMap.set(myIndex, percent);
              updateLiveOverallProgress();
              setQueue((prev) =>
                prev.map((q) =>
                  chunkUidSet.has(q.uid) && q.state !== 'done'
                    ? {
                        ...q,
                        state: phase === 'processing' ? 'processing' : 'uploading',
                        progress: percent,
                      }
                    : q
                )
              );
            },
            controller.signal
          );

          chunkProgressMap.delete(myIndex);

          const failedByIndex = new Map<number, string>();
          for (const f of result.failed) {
            failedByIndex.set(f.index, f.error);
          }

          let addedPointer = 0;
          const resultByUid = new Map<
            string,
            { ok: true; size: number; savings: number; codePath: string } | { ok: false; error: string }
          >();

          for (let i = 0; i < chunk.length; i += 1) {
            const entry = chunk[i];
            if (failedByIndex.has(i)) {
              failed += 1;
              resultByUid.set(entry.uid, {
                ok: false,
                error: failedByIndex.get(i) || 'تعذر معالجة الفيديو.',
              });
            } else {
              const gift = result.added[addedPointer];
              addedPointer += 1;
              if (gift) {
                succeeded += 1;
                totalBefore += gift.originalSize;
                totalAfter += gift.compressedSize;
                resultByUid.set(entry.uid, {
                  ok: true,
                  size: gift.compressedSize,
                  savings: gift.savingsPercent,
                  codePath: gift.codePath,
                });
              } else {
                failed += 1;
                resultByUid.set(entry.uid, { ok: false, error: 'تعذر حفظ الفيديو.' });
              }
            }
          }

          if (result.added.length > 0) {
            onGiftsAdded(result.added);
          }

          setQueue((prev) =>
            prev.map((q) => {
              const res = resultByUid.get(q.uid);
              if (!res) return q;
              if (res.ok) {
                return {
                  ...q,
                  state: 'done',
                  progress: 100,
                  resultSize: res.size,
                  savingsPercent: res.savings,
                  codePath: res.codePath,
                };
              }
              return { ...q, state: 'error', error: res.error };
            })
          );

          setBatchProgress({
            total: targets.length,
            completed: succeeded + failed,
            failed,
            startedAt,
          });

          const elapsedSec = Math.max(0.2, (Date.now() - startedAt) / 1000);
          const rate = (succeeded / elapsedSec).toFixed(1);
          setStatus(
            `تم دمج ${succeeded.toLocaleString()} من ${targets.length.toLocaleString()} فيديو (${rate} فيديو/ثانية)...`
          );
        } catch (err) {
          chunkProgressMap.delete(myIndex);
          if (cancelBatchRef.current) break;
          const message = err instanceof Error ? err.message : 'فشل رفع الدفعة.';
          failed += chunk.length;
          setQueue((prev) =>
            prev.map((q) =>
              chunkUidSet.has(q.uid) ? { ...q, state: 'error', error: message } : q
            )
          );
          setBatchProgress({
            total: targets.length,
            completed: succeeded + failed,
            failed,
            startedAt,
          });
        }
      }
    };

    await Promise.all(Array.from({ length: CONCURRENT_CHUNKS }, () => runChunkWorker()));

    abortControllerRef.current = null;

    if (cancelBatchRef.current) {
      setStatus(`تم إيقاف الدفعة بعد دمج ${succeeded.toLocaleString()} فيديو داخل الكود.`);
    } else {
      const elapsedSec = Math.max(0.1, (Date.now() - startedAt) / 1000);
      const savedPct =
        totalBefore > 0
          ? Math.max(0, Math.round(((totalBefore - totalAfter) / totalBefore) * 100))
          : 0;
      if (failed === 0) {
        setStatus(
          `تم دمج ${succeeded.toLocaleString()} فيديو داخل الكود في ${elapsedSec.toFixed(1)} ثانية · الحجم ${formatFileSize(
            totalAfter
          )}${savedPct > 0 ? ` (-${savedPct}%)` : ''}.`
        );
      } else {
        setStatus(
          `تم دمج ${succeeded.toLocaleString()} فيديو بنجاح وتعذر ${failed.toLocaleString()} فيديو في ${elapsedSec.toFixed(1)} ثانية.`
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
      setStatus('تم حذف العنصر وملف الكود الخاص به نهائيًا.');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'تعذر حذف العنصر.');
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
      setStatus('اكتب الاسم.');
      return;
    }
    setIsSavingEdit(true);
    try {
      const updated = await updateGiftMetadata(
        id,
        {
          name: trimmed,
          price: editPrice.trim(),
          category: editCategory.trim(),
          section: editSection,
        },
        adminToken
      );
      onGiftsUpdated(updated);
      setEditingId(null);
      setStatus(
        `تم تحديث «${trimmed}» في قسم «${STORE_SECTION_MAP[editSection].label}» وحفظه داخل الكود.`
      );
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'تعذر تحديث البيانات.');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleExportHtml = async () => {
    if (!adminToken) return;
    setIsExporting(true);
    try {
      await downloadStandaloneHtml(adminToken);
      setStatus('تم تحميل نسخة HTML مستقلة تحتوي على جميع الأقسام والفيديوهات مدمجة ككود دائم.');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'تعذر تصدير النسخة المدمجة.');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-3"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isBusy) onClose();
      }}
    >
      <div className="w-full max-w-[740px] max-h-[92vh] flex flex-col rounded-[18px] border border-[#735a32] bg-[#141318] text-white shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-3 shrink-0">
          <h2 id="admin-modal-title" className="text-[17px] font-bold text-[#f3d99a]">
            لوحة الإدارة · إدارة الأقسام والرفع بالكود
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
                className="inline-flex items-center gap-1.5 rounded-[10px] border border-white/15 bg-[#1f1e26] hover:bg-[#2a2833] px-3 py-2 text-xs font-bold text-[#d1c8ba] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>خروج</span>
              </button>
            ) : null}
            <button
              type="button"
              disabled={isBusy}
              onClick={onClose}
              className="inline-flex items-center gap-1.5 rounded-[10px] border border-white/15 bg-[#1f1e26] hover:bg-[#2a2833] px-3.5 py-2 text-sm font-bold text-[#eee] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              <X className="w-4 h-4" />
              <span>إغلاق</span>
            </button>
          </div>
        </div>

        <div className="p-5 flex flex-col gap-5 overflow-y-auto">
          {checkingAuth ? (
            <div className="py-10 text-center text-sm text-[#a49d94]">
              جارٍ التحقق من صلاحيات الإدارة...
            </div>
          ) : !isAuthenticated ? (
            <form onSubmit={handleAuthSubmit} className="flex flex-col gap-3.5 py-2">
              <div className="p-3.5 rounded-xl bg-[#241d12] border border-[#66502d] text-[#e8d6af] text-[13px] leading-[1.75]">
                {adminStatus?.needsSetup
                  ? 'لأن الفيديوهات تُضغط وتُدمج بشكل دائم داخل الكود وتظهر لجميع الزوار، أنشئ كلمة مرور للوحة الإدارة أولًا.'
                  : 'أدخل كلمة مرور الإدارة لرفع الفيديوهات وتوزيعها على أقسام المتجر.'}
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
                  className="w-full bg-[#0d0d12] text-white placeholder:text-[#7c756d] border border-white/15 focus:border-[#d8b56b] focus:outline-none rounded-[10px] px-3.5 py-2.5 text-[15px] transition-colors"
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
                className="gold-btn w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-[11px] font-extrabold text-[15px] cursor-pointer disabled:opacity-65"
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
              <form onSubmit={handleStartBatch} className="flex flex-col gap-4">
                <div>
                  <span className="block text-[13px] text-[#f3d99a] mb-2 font-bold">
                    1. حدد القسم الذي ستظهر فيه الفيديوهات
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {STORE_SECTIONS.map((sec) => {
                      const active = uploadSection === sec.id;
                      return (
                        <button
                          key={sec.id}
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleBatchSectionChange(sec.id)}
                          className={`px-3 py-2.5 rounded-xl text-sm font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                            active
                              ? 'bg-[#2b2214] border-[#d8b56b] text-[#f3d99a]'
                              : 'bg-[#0e0e13] border-white/10 text-[#b8b0a6] hover:border-white/25 hover:text-white'
                          }`}
                        >
                          {sec.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="batch-category" className="block text-[13px] text-[#d1c3a7] mb-1.5 font-semibold">
                      التصنيف الفرعي (اختياري)
                    </label>
                    <input
                      id="batch-category"
                      type="text"
                      maxLength={60}
                      value={defaultCategory}
                      onChange={(e) => setDefaultCategory(e.target.value)}
                      placeholder="مثال: ملكي · ذهبي · حصري"
                      disabled={isBusy}
                      className="w-full bg-[#0d0d12] text-white placeholder:text-[#746e66] border border-white/15 focus:border-[#d8b56b] focus:outline-none rounded-[10px] px-3 py-2 text-sm transition-colors"
                    />
                  </div>

                  <div>
                    <label htmlFor="batch-price" className="block text-[13px] text-[#d1c3a7] mb-1.5 font-semibold">
                      السعر بالدولار (اختياري)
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
                      className="w-full bg-[#0d0d12] text-white placeholder:text-[#746e66] border border-white/15 focus:border-[#d8b56b] focus:outline-none rounded-[10px] px-3 py-2 text-sm tabular-nums transition-colors"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <span className="block text-[13px] text-[#d1c3a7] mb-1.5 font-semibold">
                      سرعة الرفع والضغط
                    </span>
                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setCompressionLevel('instant')}
                        className={`px-2 py-2 rounded-[10px] text-[11px] font-bold border transition-colors cursor-pointer ${
                          compressionLevel === 'instant'
                            ? 'bg-[#2b2214] border-[#947541] text-[#f3d99a]'
                            : 'bg-[#0d0d12] border-white/15 text-[#a49d94] hover:text-white'
                        }`}
                      >
                        توربو فوري
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setCompressionLevel('ultra')}
                        className={`px-2 py-2 rounded-[10px] text-[11px] font-bold border transition-colors cursor-pointer ${
                          compressionLevel === 'ultra'
                            ? 'bg-[#2b2214] border-[#947541] text-[#f3d99a]'
                            : 'bg-[#0d0d12] border-white/15 text-[#a49d94] hover:text-white'
                        }`}
                      >
                        ضغط فائق
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setCompressionLevel('balanced')}
                        className={`px-2 py-2 rounded-[10px] text-[11px] font-bold border transition-colors cursor-pointer ${
                          compressionLevel === 'balanced'
                            ? 'bg-[#2b2214] border-[#947541] text-[#f3d99a]'
                            : 'bg-[#0d0d12] border-white/15 text-[#a49d94] hover:text-white'
                        }`}
                      >
                        جودة أعلى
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
                            ? 'bg-[#2b2214] border-[#947541] text-[#f3d99a]'
                            : 'bg-[#0d0d12] border-white/15 text-[#a49d94] hover:text-white'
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
                            ? 'bg-[#2b2214] border-[#947541] text-[#f3d99a]'
                            : 'bg-[#0d0d12] border-white/15 text-[#a49d94] hover:text-white'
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
                        ? 'border-[#f3d99a] bg-[#2b2214]/60'
                        : 'border-[#66502d] bg-[#0d0d12] hover:border-[#d8b56b]'
                    } ${isBusy ? 'opacity-60 pointer-events-none' : ''}`}
                  >
                    <Film className="w-6 h-6 text-[#f3d99a] mx-auto mb-2" />
                    <div className="text-sm font-bold text-[#f7f2e8]">
                      اختر أو اسحب الفيديوهات لإضافتها إلى قسم «{STORE_SECTION_MAP[uploadSection].label}»
                    </div>
                    <div className="text-xs text-[#a49d94] mt-1">
                      MP4 / MOV / WebM · رفع متعدد مع ضغط فائق ودمج دائم داخل الكود
                    </div>
                  </div>
                </div>

                {queue.length > 0 ? (
                  <div className="rounded-xl border border-white/10 bg-[#0e0e13] p-3 flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2 text-xs text-[#a49d94]">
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

                    {!isProcessingBatch && pendingCount > 0 ? (
                      <div className="flex flex-wrap items-center gap-2 p-2 rounded-lg bg-[#14131a] border border-white/10">
                        <input
                          type="text"
                          maxLength={80}
                          value={queueBaseName}
                          onChange={(e) => setQueueBaseName(e.target.value)}
                          placeholder="تسمية القائمة كلها (مثال: إطار ذهبي)"
                          className="flex-1 min-w-[160px] bg-[#0d0d12] text-white placeholder:text-[#746e66] border border-white/15 focus:border-[#d8b56b] focus:outline-none rounded-md px-2.5 py-1.5 text-xs"
                        />
                        <label className="inline-flex items-center gap-1.5 text-[11px] text-[#d1c8ba] cursor-pointer select-none whitespace-nowrap">
                          <input
                            type="checkbox"
                            checked={queueUseNumbering}
                            onChange={(e) => setQueueUseNumbering(e.target.checked)}
                            className="accent-[#d8b56b]"
                          />
                          <span>ترقيم (1، 2..)</span>
                        </label>
                        <button
                          type="button"
                          disabled={!queueBaseName.trim()}
                          onClick={applyQueueBaseName}
                          className="px-2.5 py-1.5 rounded-md bg-[#2b2214] hover:bg-[#3a2e1b] border border-[#947541] text-[#f3d99a] text-xs font-bold cursor-pointer whitespace-nowrap disabled:opacity-45"
                        >
                          تطبيق على القائمة
                        </button>
                      </div>
                    ) : null}

                    <div className="flex flex-col gap-2 max-h-56 overflow-y-auto pl-1">
                      {queue.slice(0, visibleQueueLimit).map((item) => (
                        <div
                          key={item.uid}
                          className="p-2.5 rounded-lg bg-[#16151c] border border-white/10 flex flex-col gap-2"
                        >
                          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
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
                              aria-label="الاسم"
                              className="flex-1 min-w-[140px] bg-[#0d0d12] text-white border border-white/15 focus:border-[#d8b56b] focus:outline-none rounded-md px-2.5 py-1.5 text-xs font-semibold"
                            />
                            <select
                              value={item.section}
                              disabled={isProcessingBatch || item.state === 'done'}
                              onChange={(e) => {
                                const val = normalizeSection(e.target.value);
                                setQueue((prev) =>
                                  prev.map((q) => (q.uid === item.uid ? { ...q, section: val } : q))
                                );
                              }}
                              aria-label="القسم"
                              className="bg-[#0d0d12] text-[#f3d99a] border border-white/15 focus:border-[#d8b56b] focus:outline-none rounded-md px-2 py-1.5 text-xs font-bold"
                            >
                              {STORE_SECTIONS.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.label}
                                </option>
                              ))}
                            </select>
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
                              className="w-16 bg-[#0d0d12] text-white border border-white/15 focus:border-[#d8b56b] focus:outline-none rounded-md px-2 py-1.5 text-xs tabular-nums"
                            />
                            {!isProcessingBatch && item.state !== 'done' ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setQueue((prev) => prev.filter((q) => q.uid !== item.uid))
                                }
                                aria-label="إزالة من القائمة"
                                className="p-1.5 rounded-md bg-[#22212a] hover:bg-[#312e38] text-[#a49d94] hover:text-white cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            ) : item.state === 'done' ? (
                              <CheckCircle2 className="w-4 h-4 text-[#d8b56b] shrink-0" />
                            ) : null}
                          </div>

                          <div className="flex items-center justify-between gap-2 text-[11px] text-[#a49d94]">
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
                                <span className="text-[#f3d99a]">جارٍ المعالجة والدمج...</span>
                              ) : item.state === 'error' ? (
                                <span className="text-[#fca5a5]">{item.error || 'خطأ'}</span>
                              ) : (
                                <span>{formatFileSize(item.file.size)} · جاهز</span>
                              )}
                            </span>
                          </div>

                          {item.state === 'uploading' || item.state === 'processing' ? (
                            <div className="w-full bg-[#0d0d12] rounded-full h-1.5 overflow-hidden">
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

                      {queue.length > visibleQueueLimit ? (
                        <button
                          type="button"
                          onClick={() => setVisibleQueueLimit((prev) => prev + 40)}
                          className="w-full py-2 rounded-lg border border-white/15 bg-[#16151c] hover:bg-[#22202b] text-xs font-bold text-[#f3d99a] cursor-pointer"
                        >
                          عرض 40 إضافية (المتبقي {(queue.length - visibleQueueLimit).toLocaleString()} في القائمة)
                        </button>
                      ) : null}
                    </div>
                  </div>
                ) : null}

                {batchProgress && isProcessingBatch ? (
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between text-xs text-[#f3d99a] tabular-nums">
                      <span>
                        التقدم الإجمالي: {batchProgress.completed.toLocaleString()} / {batchProgress.total.toLocaleString()}
                      </span>
                      <span>
                        {Math.min(
                          100,
                          Math.round((batchProgress.completed / Math.max(1, batchProgress.total)) * 100)
                        )}
                        %
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-[#0d0d12] border border-white/10 overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-l from-[#f3d99a] to-[#b48a42] transition-all duration-200"
                        style={{
                          width: `${Math.min(
                            100,
                            Math.round((batchProgress.completed / Math.max(1, batchProgress.total)) * 100)
                          )}%`,
                        }}
                      />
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
                    className="gold-btn flex-1 inline-flex items-center justify-center gap-2 py-3 px-4 rounded-[11px] font-extrabold text-[15px] cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
                  >
                    <Upload className="w-4 h-4" />
                    <span>
                      {isProcessingBatch
                        ? 'جارٍ الرفع والدمج السريع...'
                        : pendingCount > 1
                          ? `رفع ودمج فوري (${pendingCount.toLocaleString()}) فيديو`
                          : pendingCount === 1
                            ? 'رفع ودمج الفيديو داخل الكود'
                            : 'اختر الفيديوهات للبدء'}
                    </span>
                  </button>

                  {isProcessingBatch ? (
                    <button
                      type="button"
                      onClick={() => {
                        cancelBatchRef.current = true;
                        abortControllerRef.current?.abort();
                      }}
                      className="inline-flex items-center gap-1.5 py-3 px-4 rounded-[11px] border border-[#b91c1c] bg-[#7f1d1d] hover:bg-[#991b1b] text-white text-sm font-bold cursor-pointer whitespace-nowrap"
                    >
                      <Square className="w-3.5 h-3.5" />
                      <span>إيقاف</span>
                    </button>
                  ) : null}
                </div>
              </form>

              <div className="pt-4 border-t border-white/10 flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-bold text-[15px] text-[#f7f2e8]">
                      العناصر المدمجة في الكود
                    </h3>
                    <span className="text-xs text-[#a49d94] tabular-nums">
                      ({gifts.length} عنصر · {formatFileSize(totalLibraryBytes)})
                    </span>
                  </div>

                  {gifts.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setIsBulkRenameOpen((prev) => !prev);
                          setEditingId(null);
                        }}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-bold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                          isBulkRenameOpen
                            ? 'bg-[#2b2214] border-[#d8b56b] text-[#f3d99a]'
                            : 'bg-[#1f1e26] hover:bg-[#2a2833] border-[#735a32] text-[#f3d99a]'
                        }`}
                      >
                        <Tag className="w-3.5 h-3.5" />
                        <span>{isBulkRenameOpen ? 'إغلاق التسمية' : 'تعيين أسماء الملفات'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={handleRecompressAll}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1f1e26] hover:bg-[#2a2833] border border-white/15 text-[#e8d6af] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                      >
                        <Minimize2 className="w-3.5 h-3.5" />
                        <span>{isRecompressing ? 'جارٍ الضغط...' : 'ضغط الكل لأصغر حجم'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={isExporting || isBusy}
                        onClick={handleExportHtml}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1f1e26] hover:bg-[#2a2833] border border-[#735a32] text-[#f3d99a] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{isExporting ? 'جارٍ التصدير...' : 'تحميل HTML مدمج'}</span>
                      </button>
                    </div>
                  ) : null}
                </div>

                {isBulkRenameOpen && gifts.length > 0 ? (
                  <div className="rounded-xl border border-[#735a32] bg-[#191612] p-3.5 flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-bold text-[#f3d99a]">
                        تعيين أسماء الملفات المرفوعة وحفظها في الكود
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setBulkRenameTab('quick')}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                            bulkRenameTab === 'quick'
                              ? 'bg-[#2b2214] border-[#d8b56b] text-[#f3d99a]'
                              : 'bg-[#101015] border-white/10 text-[#a49d94] hover:text-white'
                          }`}
                        >
                          اسم مختلف لكل ملف
                        </button>
                        <button
                          type="button"
                          onClick={() => setBulkRenameTab('pattern')}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                            bulkRenameTab === 'pattern'
                              ? 'bg-[#2b2214] border-[#d8b56b] text-[#f3d99a]'
                              : 'bg-[#101015] border-white/10 text-[#a49d94] hover:text-white'
                          }`}
                        >
                          تسمية تلقائية للكل
                        </button>
                      </div>
                    </div>

                    {bulkRenameTab === 'quick' ? (
                      <div className="flex flex-wrap items-center justify-between gap-2.5">
                        <p className="text-xs text-[#cfc6b8] m-0">
                          اكتب الاسم الجديد مباشرة داخل خانة كل ملف بالأسفل ثم اضغط حفظ لتحديث جميع الملفات دفعة واحدة.
                        </p>
                        <div className="flex items-center gap-2 shrink-0">
                          {quickChangedCount > 0 ? (
                            <button
                              type="button"
                              disabled={isBulkRenaming}
                              onClick={() => setQuickDraftNames({})}
                              className="px-2.5 py-1.5 rounded-lg border border-white/15 bg-[#1f1e26] hover:bg-[#2a2833] text-xs font-bold text-[#d1c8ba] cursor-pointer"
                            >
                              تراجع
                            </button>
                          ) : null}
                          <button
                            type="button"
                            disabled={isBulkRenaming || quickChangedCount === 0}
                            onClick={handleSaveQuickNames}
                            className="gold-btn inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer disabled:opacity-50"
                          >
                            <Save className="w-3.5 h-3.5" />
                            <span>
                              {isBulkRenaming
                                ? 'جارٍ الحفظ...'
                                : quickChangedCount > 0
                                  ? `حفظ جميع الأسماء (${quickChangedCount})`
                                  : 'حفظ جميع الأسماء'}
                            </span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-2.5">
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                          <input
                            type="text"
                            maxLength={80}
                            value={bulkBaseName}
                            disabled={isBulkRenaming}
                            onChange={(e) => setBulkBaseName(e.target.value)}
                            placeholder="اكتب الاسم الأساسي (مثال: هدية ملكية)"
                            className="sm:col-span-5 bg-[#0d0d12] text-white placeholder:text-[#746e66] border border-white/15 focus:border-[#d8b56b] focus:outline-none rounded-lg px-3 py-2 text-xs font-semibold"
                          />
                          <select
                            value={bulkScope}
                            disabled={isBulkRenaming}
                            onChange={(e) =>
                              setBulkScope(
                                e.target.value === 'all' ? 'all' : normalizeSection(e.target.value)
                              )
                            }
                            aria-label="نطاق التسمية"
                            className="sm:col-span-4 bg-[#0d0d12] text-[#f3d99a] border border-white/15 focus:border-[#d8b56b] focus:outline-none rounded-lg px-2.5 py-2 text-xs font-bold"
                          >
                            <option value="all">جميع الملفات ({gifts.length})</option>
                            {STORE_SECTIONS.map((s) => (
                              <option key={s.id} value={s.id}>
                                قسم {s.label} ({sectionCounts[s.id]})
                              </option>
                            ))}
                          </select>
                          <div className="sm:col-span-3 flex items-center gap-2 bg-[#0d0d12] border border-white/15 rounded-lg px-2.5 py-1.5">
                            <label className="inline-flex items-center gap-1.5 text-[11px] text-[#d1c8ba] cursor-pointer select-none whitespace-nowrap">
                              <input
                                type="checkbox"
                                checked={bulkUseNumbering}
                                disabled={isBulkRenaming}
                                onChange={(e) => setBulkUseNumbering(e.target.checked)}
                                className="accent-[#d8b56b]"
                              />
                              <span>ترقيم من</span>
                            </label>
                            <input
                              type="number"
                              min="1"
                              max="999999"
                              value={bulkStartNumber}
                              disabled={!bulkUseNumbering || isBulkRenaming}
                              onChange={(e) => setBulkStartNumber(e.target.value)}
                              aria-label="بداية الترقيم"
                              className="w-14 bg-[#16151c] text-white border border-white/15 rounded px-1.5 py-0.5 text-xs tabular-nums disabled:opacity-40"
                            />
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-[11px] text-[#a49d94]">
                            {bulkBaseName.trim() ? (
                              <>
                                معاينة:{' '}
                                <span className="text-[#f3d99a] font-semibold">
                                  {bulkUseNumbering
                                    ? `${bulkBaseName.trim()} ${Math.max(1, Math.floor(Number(bulkStartNumber) || 1))} · ${bulkBaseName.trim()} ${Math.max(1, Math.floor(Number(bulkStartNumber) || 1)) + 1} · ${bulkBaseName.trim()} ${Math.max(1, Math.floor(Number(bulkStartNumber) || 1)) + 2}`
                                    : bulkBaseName.trim()}
                                </span>
                              </>
                            ) : (
                              'سيتم تطبيق الاسم على كل الملفات داخل النطاق المختار فورًا.'
                            )}
                          </div>
                          <button
                            type="button"
                            disabled={
                              isBulkRenaming ||
                              !bulkBaseName.trim() ||
                              bulkPatternTargetCount === 0
                            }
                            onClick={handleApplyPatternRename}
                            className="gold-btn inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer whitespace-nowrap disabled:opacity-50"
                          >
                            <Save className="w-3.5 h-3.5" />
                            <span>
                              {isBulkRenaming
                                ? 'جارٍ التسمية...'
                                : `تطبيق على ${bulkPatternTargetCount.toLocaleString()} ملف`}
                            </span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : null}

                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  <button
                    type="button"
                    onClick={() => setAdminSectionFilter('all')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                      adminSectionFilter === 'all'
                        ? 'bg-[#2b2214] border-[#947541] text-[#f3d99a]'
                        : 'bg-[#0e0e13] border-white/10 text-[#a49d94] hover:text-white'
                    }`}
                  >
                    الكل ({gifts.length})
                  </button>
                  {STORE_SECTIONS.map((sec) => (
                    <button
                      key={sec.id}
                      type="button"
                      onClick={() => setAdminSectionFilter(sec.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                        adminSectionFilter === sec.id
                          ? 'bg-[#2b2214] border-[#947541] text-[#f3d99a]'
                          : 'bg-[#0e0e13] border-white/10 text-[#a49d94] hover:text-white'
                      }`}
                    >
                      {sec.label} ({sectionCounts[sec.id]})
                    </button>
                  ))}
                </div>

                {filteredPublished.length === 0 ? (
                  <p className="text-[13px] text-[#a49d94] py-2">
                    لا توجد عناصر في هذا القسم حتى الآن.
                  </p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {filteredPublished.slice(0, visiblePublishedLimit).map((g, idx) => {
                      const isConfirming = confirmDeleteId === g.id;
                      const isDeleting = deletingId === g.id;
                      const isEditing = editingId === g.id;
                      const isShowingCode = codePreviewId === g.id && codePreview;
                      const secLabel = STORE_SECTION_MAP[normalizeSection(g.section)].label;
                      const isQuickRenameMode = isBulkRenameOpen && bulkRenameTab === 'quick';
                      const quickValue = quickDraftNames[g.id] ?? g.name;
                      const quickDirty =
                        quickDraftNames[g.id] !== undefined &&
                        quickDraftNames[g.id].trim() !== g.name;

                      return (
                        <div
                          key={g.id}
                          className={`rounded-[10px] bg-[#0e0e13] border overflow-hidden ${
                            quickDirty ? 'border-[#d8b56b]' : 'border-white/10'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-3 p-2.5">
                            <div className="min-w-0 flex-1">
                              {isQuickRenameMode ? (
                                <div className="flex items-center gap-2 mb-1">
                                  <span className="text-[11px] text-[#8e887f] tabular-nums w-6 shrink-0">
                                    #{idx + 1}
                                  </span>
                                  <input
                                    type="text"
                                    maxLength={100}
                                    value={quickValue}
                                    disabled={isBulkRenaming}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setQuickDraftNames((prev) => ({ ...prev, [g.id]: val }));
                                    }}
                                    aria-label={`اسم الملف ${idx + 1}`}
                                    className="w-full bg-[#15141b] text-white border border-white/15 focus:border-[#d8b56b] focus:outline-none rounded-md px-2.5 py-1 text-sm font-bold"
                                  />
                                </div>
                              ) : (
                                <div className="font-bold text-sm text-[#f7f2e8] truncate">{g.name}</div>
                              )}
                              <div className="text-xs text-[#a49d94] flex flex-wrap items-center gap-1.5">
                                <span className="text-[#d8b56b] font-semibold">{secLabel}</span>
                                {g.category ? (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>{g.category}</span>
                                  </>
                                ) : null}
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
                                        setEditSection(normalizeSection(g.section));
                                      }
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1f1e26] hover:bg-[#2a2833] border border-white/15 text-[#e8d6af] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                    <span>{isEditing ? 'إلغاء' : 'تعديل'}</span>
                                  </button>

                                  <button
                                    type="button"
                                    disabled={loadingCodeId === g.id || isBusy}
                                    onClick={() => handleToggleCodePreview(g.id)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1f1e26] hover:bg-[#2a2833] border border-white/15 text-[#f3d99a] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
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
                                    className="px-2.5 py-1.5 rounded-lg bg-[#1f1e26] hover:bg-[#2a2833] border border-white/15 text-[#eee] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                                  >
                                    إلغاء
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => setConfirmDeleteId(g.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1f1e26] hover:bg-[#2a2833] border border-white/15 text-[#eee] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>حذف</span>
                                </button>
                              )}
                            </div>
                          </div>

                          {isEditing ? (
                            <div className="border-t border-white/10 bg-[#15141b] p-2.5 flex flex-wrap sm:flex-nowrap items-stretch sm:items-center gap-2">
                              <input
                                type="text"
                                maxLength={100}
                                value={editName}
                                onChange={(e) => setEditName(e.target.value)}
                                placeholder="الاسم"
                                className="flex-1 min-w-[130px] bg-[#0d0d12] text-white border border-white/15 focus:border-[#d8b56b] focus:outline-none rounded-lg px-2.5 py-1.5 text-xs font-semibold"
                              />
                              <select
                                value={editSection}
                                onChange={(e) => setEditSection(normalizeSection(e.target.value))}
                                aria-label="القسم"
                                className="bg-[#0d0d12] text-[#f3d99a] border border-white/15 focus:border-[#d8b56b] focus:outline-none rounded-lg px-2.5 py-1.5 text-xs font-bold"
                              >
                                {STORE_SECTIONS.map((s) => (
                                  <option key={s.id} value={s.id}>
                                    {s.label}
                                  </option>
                                ))}
                              </select>
                              <input
                                type="text"
                                maxLength={60}
                                value={editCategory}
                                onChange={(e) => setEditCategory(e.target.value)}
                                placeholder="التصنيف"
                                className="sm:w-28 bg-[#0d0d12] text-white border border-white/15 focus:border-[#d8b56b] focus:outline-none rounded-lg px-2.5 py-1.5 text-xs"
                              />
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={editPrice}
                                onChange={(e) => setEditPrice(e.target.value)}
                                placeholder="$"
                                className="sm:w-20 bg-[#0d0d12] text-white border border-white/15 focus:border-[#d8b56b] focus:outline-none rounded-lg px-2.5 py-1.5 text-xs tabular-nums"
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
                            <div className="border-t border-white/10 bg-[#09090d] p-2.5">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#a49d94] mb-1.5" dir="ltr">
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
                    {filteredPublished.length > visiblePublishedLimit ? (
                      <button
                        type="button"
                        onClick={() => setVisiblePublishedLimit((prev) => prev + 40)}
                        className="w-full py-2.5 rounded-lg border border-white/15 bg-[#16151c] hover:bg-[#22202b] text-xs font-bold text-[#f3d99a] cursor-pointer"
                      >
                        عرض 40 عنصر إضافي (المتبقي {(filteredPublished.length - visiblePublishedLimit).toLocaleString()})
                      </button>
                    ) : null}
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
