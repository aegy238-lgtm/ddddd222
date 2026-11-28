import { memo } from 'react';
import type { GiftRecord } from '../lib/giftStore';

interface GiftCardProps {
  gift: GiftRecord;
  videoUrl: string;
}

export const GiftCard = memo(function GiftCard({ gift, videoUrl }: GiftCardProps) {
  const hasPrice = gift.price !== null && gift.price !== undefined && gift.price !== '';
  const formattedPrice = hasPrice ? `$${Number(gift.price).toFixed(2)}` : null;

  return (
    <article className="gift-card-surface rounded-2xl overflow-hidden flex flex-col transition-transform duration-200 hover:-translate-y-0.5">
      {videoUrl ? (
        <div className="aspect-[3/4] sm:aspect-[4/5] bg-[#050507] w-full overflow-hidden">
          <video
            controls
            playsInline
            preload="metadata"
            src={videoUrl}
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
