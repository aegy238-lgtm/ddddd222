import { memo, useEffect, useState } from 'react';
import { VIDEO_CODE_LOADERS, type GiftItem } from '../data/gifts';

interface GiftCardProps {
  gift: GiftItem;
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

export const GiftCard = memo(function GiftCard({ gift }: GiftCardProps) {
  const [videoSrc, setVideoSrc] = useState<string>(gift.videoUrl);
  const [triedCodeFallback, setTriedCodeFallback] = useState(false);

  useEffect(() => {
    setVideoSrc(gift.videoUrl);
    setTriedCodeFallback(false);
  }, [gift.id, gift.videoUrl]);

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
      // Leave current source as-is if fallback code module cannot load
    }
  };

  const hasPrice = gift.price !== null && gift.price !== undefined && gift.price !== '';
  const formattedPrice = hasPrice ? `$${Number(gift.price).toFixed(2)}` : null;

  return (
    <article className="gift-card-surface rounded-2xl overflow-hidden flex flex-col transition-transform duration-200 hover:-translate-y-0.5">
      {videoSrc ? (
        <div className="aspect-[3/4] sm:aspect-[4/5] bg-[#050507] w-full overflow-hidden">
          <video
            controls
            playsInline
            preload="metadata"
            src={videoSrc}
            onError={handleVideoError}
            className="w-full h-full object-contain"
          />
        </div>
      ) : null}

      <div className="p-3.5 flex flex-col gap-1 flex-1">
        <h3 className="font-bold text-[15px] text-[#f7f2e8] leading-snug truncate" title={gift.name}>
          {gift.name}
        </h3>
        <div className="text-[13px] text-[#aaa39a] truncate">
          {gift.category || 'هدايا'}
        </div>
        {formattedPrice ? (
          <div className="text-[#f3d99a] font-extrabold text-[15px] mt-1.5 tabular-nums" dir="ltr">
            <span className="inline-block w-full text-right">{formattedPrice}</span>
          </div>
        ) : null}
      </div>
    </article>
  );
});
