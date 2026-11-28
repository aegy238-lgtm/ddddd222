import { memo, useEffect, useRef, useState } from 'react';
import { Maximize2, Play } from 'lucide-react';
import { VIDEO_CODE_LOADERS, type GiftItem } from '../data/gifts';
import { normalizeSection, STORE_SECTION_MAP } from '../data/sections';

interface GiftCardProps {
  gift: GiftItem;
  onExpand?: (gift: GiftItem) => void;
}

function base64ToBlobUrl(base64: string, mime: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mime });
  return URL.createObjectURL(blob);
}

export const GiftCard = memo(function GiftCard({ gift, onExpand }: GiftCardProps) {
  const cardRef = useRef<HTMLElement | null>(null);
  const [isNearViewport, setIsNearViewport] = useState(false);
  const [videoSrc, setVideoSrc] = useState<string>(gift.videoUrl);
  const [triedCodeFallback, setTriedCodeFallback] = useState(false);

  useEffect(() => {
    setVideoSrc(gift.videoUrl);
    setTriedCodeFallback(false);
  }, [gift.id, gift.videoUrl]);

  useEffect(() => {
    const node = cardRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setIsNearViewport(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setIsNearViewport(true);
            observer.disconnect();
            break;
          }
        }
      },
      { rootMargin: '320px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    return () => {
      if (videoSrc.startsWith('blob:')) {
        URL.revokeObjectURL(videoSrc);
      }
    };
  }, [videoSrc]);

  const handleVideoError = async () => {
    if (triedCodeFallback) return;
    setTriedCodeFallback(true);
    const loader = VIDEO_CODE_LOADERS[gift.id];
    if (!loader) return;
    try {
      const mod = await loader();
      if (mod?.VIDEO_BASE64) {
        const blobUrl = base64ToBlobUrl(mod.VIDEO_BASE64, mod.VIDEO_MIME || 'video/mp4');
        setVideoSrc(blobUrl);
      }
    } catch {
      // Leave current source if code fallback fails
    }
  };

  const sectionMeta = STORE_SECTION_MAP[normalizeSection(gift.section)];
  const hasPrice = gift.price !== null && gift.price !== undefined && gift.price !== '';
  const formattedPrice = hasPrice ? `$${Number(gift.price).toFixed(2)}` : null;

  return (
    <article
      ref={cardRef}
      className="catalog-card group rounded-2xl overflow-hidden flex flex-col hover:-translate-y-0.5"
    >
      <div className="relative aspect-[3/4] sm:aspect-[4/5] bg-[#050507] w-full overflow-hidden">
        {isNearViewport && videoSrc ? (
          <video
            controls
            playsInline
            preload="metadata"
            src={videoSrc}
            onError={handleVideoError}
            className="w-full h-full object-contain"
          />
        ) : (
          <button
            type="button"
            onClick={() => setIsNearViewport(true)}
            aria-label={`تشغيل ${gift.name}`}
            className="w-full h-full flex items-center justify-center bg-[#07070b] text-[#d8b56b]/70 hover:text-[#f3d99a] cursor-pointer"
          >
            <Play className="w-8 h-8" />
          </button>
        )}

        {onExpand ? (
          <button
            type="button"
            onClick={() => onExpand(gift)}
            aria-label={`معاينة مكبرة لـ ${gift.name}`}
            title="معاينة مكبرة"
            className="absolute top-2.5 left-2.5 w-9 h-9 rounded-lg bg-black/70 hover:bg-black/90 border border-white/15 text-[#f3d99a] flex items-center justify-center opacity-85 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
        ) : null}
      </div>

      <div className="p-4 flex flex-col gap-1.5 flex-1">
        <div className="text-[12px] text-[#a49d94] flex items-center gap-1.5 truncate">
          <span className="text-[#d8b56b] font-semibold">{sectionMeta.shortLabel}</span>
          {gift.category ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="truncate">{gift.category}</span>
            </>
          ) : null}
        </div>

        <h3
          className="font-bold text-[15px] sm:text-[16px] text-[#f7f2e8] leading-snug truncate"
          title={gift.name}
        >
          {gift.name}
        </h3>

        <div className="mt-auto pt-2 flex items-center justify-between gap-2 text-[14px]">
          {formattedPrice ? (
            <span className="text-[#f3d99a] font-extrabold tabular-nums" dir="ltr">
              {formattedPrice}
            </span>
          ) : (
            <span className="text-xs text-[#8e887f]">عرض مباشر</span>
          )}
          {gift.durationSec > 0 ? (
            <span className="text-[12px] text-[#8e887f] tabular-nums" dir="ltr">
              {gift.durationSec.toFixed(1)}s
            </span>
          ) : null}
        </div>
      </div>
    </article>
  );
});
