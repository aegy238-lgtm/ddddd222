import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { VIDEO_CODE_LOADERS, type GiftItem } from '../data/gifts';
import { normalizeSection, STORE_SECTION_MAP } from '../data/sections';
import { buildWhatsAppUrl, WhatsAppIcon } from './WhatsAppButton';

interface GiftLightboxProps {
  gift: GiftItem | null;
  items: GiftItem[];
  onClose: () => void;
  onSelect: (gift: GiftItem) => void;
}

function base64ToBlobUrl(base64: string, mime: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return URL.createObjectURL(new Blob([bytes], { type: mime }));
}

export function GiftLightbox({ gift, items, onClose, onSelect }: GiftLightboxProps) {
  const [videoSrc, setVideoSrc] = useState<string>('');
  const [triedFallback, setTriedFallback] = useState(false);

  const currentIndex = gift ? items.findIndex((i) => i.id === gift.id) : -1;
  const hasMultiple = items.length > 1 && currentIndex >= 0;

  useEffect(() => {
    if (!gift) return;
    setVideoSrc(gift.videoUrl);
    setTriedFallback(false);
  }, [gift]);

  useEffect(() => {
    return () => {
      if (videoSrc.startsWith('blob:')) {
        URL.revokeObjectURL(videoSrc);
      }
    };
  }, [videoSrc]);

  useEffect(() => {
    if (!gift) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowRight' && hasMultiple) {
        const prevIdx = (currentIndex - 1 + items.length) % items.length;
        onSelect(items[prevIdx]);
      } else if (e.key === 'ArrowLeft' && hasMultiple) {
        const nextIdx = (currentIndex + 1) % items.length;
        onSelect(items[nextIdx]);
      }
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [gift, hasMultiple, currentIndex, items, onClose, onSelect]);

  if (!gift) return null;

  const sectionMeta = STORE_SECTION_MAP[normalizeSection(gift.section)];
  const hasPrice = gift.price !== null && gift.price !== undefined && gift.price !== '';

  const handleError = async () => {
    if (triedFallback) return;
    setTriedFallback(true);
    const loader = VIDEO_CODE_LOADERS[gift.id];
    if (!loader) return;
    try {
      const mod = await loader();
      if (mod?.VIDEO_BASE64) {
        setVideoSrc(base64ToBlobUrl(mod.VIDEO_BASE64, mod.VIDEO_MIME || 'video/mp4'));
      }
    } catch {
      // Ignore fallback error
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lightbox-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[540px] rounded-2xl border border-[#735a32] bg-[#141318] overflow-hidden shadow-2xl flex flex-col max-h-[92vh]">
        <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 id="lightbox-title" className="text-base font-bold text-[#f7f2e8] truncate">
              {gift.name}
            </h2>
            <div className="text-xs text-[#a49d94] flex items-center gap-1.5">
              <span className="text-[#d8b56b] font-semibold">{sectionMeta.label}</span>
              {gift.category ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{gift.category}</span>
                </>
              ) : null}
              {gift.durationSec > 0 ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums" dir="ltr">
                    {gift.durationSec.toFixed(1)}s
                  </span>
                </>
              ) : null}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق المعاينة"
            className="w-9 h-9 rounded-lg border border-white/15 bg-[#1f1e26] hover:bg-[#2b2933] text-[#eee] flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="bg-[#050507] aspect-[4/5] max-h-[68vh] w-full flex items-center justify-center">
          {videoSrc ? (
            <video
              key={gift.id}
              controls
              autoPlay
              loop
              playsInline
              src={videoSrc}
              onError={handleError}
              className="w-full h-full object-contain"
            />
          ) : null}
        </div>

        <div className="px-4 py-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="text-base font-extrabold text-[#f3d99a] tabular-nums" dir="ltr">
              {hasPrice ? `$${Number(gift.price).toFixed(2)}` : 'FAVO COLLECTION'}
            </div>
            <a
              href={buildWhatsAppUrl(`مرحباً، أود الاستفسار عن (${sectionMeta.label}): ${gift.name}`)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#25D366] hover:bg-[#1ebe5d] text-[#072612] text-xs font-extrabold transition-colors whitespace-nowrap"
            >
              <WhatsAppIcon className="w-3.5 h-3.5" />
              <span>تواصل واتساب</span>
            </a>
          </div>

          {hasMultiple ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const prevIdx = (currentIndex - 1 + items.length) % items.length;
                  onSelect(items[prevIdx]);
                }}
                aria-label="العنصر السابق"
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-white/15 bg-[#1f1e26] hover:bg-[#2b2933] text-xs font-bold text-[#eee] cursor-pointer whitespace-nowrap"
              >
                <ChevronRight className="w-4 h-4" />
                <span>السابق</span>
              </button>
              <span className="text-xs text-[#a49d94] tabular-nums px-1">
                {currentIndex + 1} / {items.length}
              </span>
              <button
                type="button"
                onClick={() => {
                  const nextIdx = (currentIndex + 1) % items.length;
                  onSelect(items[nextIdx]);
                }}
                aria-label="العنصر التالي"
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-white/15 bg-[#1f1e26] hover:bg-[#2b2933] text-xs font-bold text-[#eee] cursor-pointer whitespace-nowrap"
              >
                <span>التالي</span>
                <ChevronLeft className="w-4 h-4" />
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
