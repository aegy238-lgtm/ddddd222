import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Search, Settings, Upload } from 'lucide-react';
import { AdminModal } from './components/AdminModal';
import { GiftCard } from './components/GiftCard';
import {
  deleteGift,
  getAllGifts,
  saveGift,
  type GiftRecord,
} from './lib/giftStore';

export default function App() {
  const [gifts, setGifts] = useState<GiftRecord[]>([]);
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('الكل');
  const [isAdminOpen, setIsAdminOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const objectUrlsRef = useRef<Record<string, string>>({});

  const syncObjectUrls = useCallback((records: GiftRecord[]) => {
    const activeIds = new Set(records.map((r) => r.id));

    for (const id of Object.keys(objectUrlsRef.current)) {
      if (!activeIds.has(id)) {
        URL.revokeObjectURL(objectUrlsRef.current[id]);
        delete objectUrlsRef.current[id];
      }
    }

    for (const record of records) {
      if (!objectUrlsRef.current[record.id] && record.video instanceof Blob) {
        objectUrlsRef.current[record.id] = URL.createObjectURL(record.video);
      }
    }
  }, []);

  const refreshGifts = useCallback(async () => {
    try {
      setLoadError(null);
      const records = await getAllGifts();
      syncObjectUrls(records);
      setGifts(records);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'تعذر تحميل الهدايا.');
    } finally {
      setIsLoading(false);
    }
  }, [syncObjectUrls]);

  useEffect(() => {
    refreshGifts();
    return () => {
      for (const url of Object.values(objectUrlsRef.current)) {
        URL.revokeObjectURL(url);
      }
      objectUrlsRef.current = {};
    };
  }, [refreshGifts]);

  const categories = useMemo(() => {
    const unique = new Set<string>();
    for (const g of gifts) {
      const cat = (g.category || '').trim();
      if (cat) unique.add(cat);
    }
    return Array.from(unique);
  }, [gifts]);

  useEffect(() => {
    if (selectedCategory !== 'الكل' && !categories.includes(selectedCategory)) {
      setSelectedCategory('الكل');
    }
  }, [categories, selectedCategory]);

  const filteredGifts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return gifts.filter((g) => {
      const matchesCategory =
        selectedCategory === 'الكل' || (g.category || '').trim() === selectedCategory;
      if (!matchesCategory) return false;
      if (!q) return true;
      return [g.name, g.category].some((field) => (field || '').toLowerCase().includes(q));
    });
  }, [gifts, search, selectedCategory]);

  const handlePublishGift = useCallback(
    async (record: GiftRecord) => {
      await saveGift(record);
      await refreshGifts();
    },
    [refreshGifts]
  );

  const handleDeleteGift = useCallback(
    async (id: string) => {
      await deleteGift(id);
      if (objectUrlsRef.current[id]) {
        URL.revokeObjectURL(objectUrlsRef.current[id]);
        delete objectUrlsRef.current[id];
      }
      await refreshGifts();
    },
    [refreshGifts]
  );

  return (
    <div className="min-h-screen flex flex-col">
      <header className="sticky top-0 z-30 bg-[#0c0c0eee] backdrop-blur-md border-b border-[#514027]">
        <div className="w-[min(1150px,calc(100%-28px))] mx-auto py-3.5 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="font-brand font-extrabold text-[#f3d99a] text-[19px] sm:text-[22px] tracking-[1px] leading-tight whitespace-nowrap">
              FAVO GIFTS
            </div>
            <div className="text-[10px] tracking-[3px] text-[#aaa] mt-0.5 whitespace-nowrap">
              DIGITAL GIFT COLLECTION
            </div>
          </div>

          <button
            type="button"
            onClick={() => setIsAdminOpen(true)}
            className="gold-btn inline-flex items-center gap-2 px-4 py-2.5 rounded-[11px] font-extrabold text-sm transition-all cursor-pointer whitespace-nowrap shrink-0"
          >
            <Settings className="w-4 h-4" />
            <span>لوحة الإدارة</span>
          </button>
        </div>
      </header>

      <main className="w-[min(1150px,calc(100%-28px))] mx-auto flex-1">
        <section className="hero-surface my-6 p-6 sm:p-8 rounded-[22px]">
          <div className="text-[12px] text-[#d8b56b] tracking-[3px] font-semibold">
            PREMIUM DIGITAL GIFTS
          </div>
          <h1 className="text-[clamp(27px,5vw,44px)] font-black text-[#f7f2e8] my-2.5 leading-tight text-balance">
            اكتشف عالم الهدايا
          </h1>
          <p className="text-[#d1c8ba] leading-[1.8] text-[15px] sm:text-base max-w-2xl m-0">
            شاهد مجموعة الهدايا المتحركة مباشرة. يظهر آخر تحديث للمعرض تلقائيًا.
          </p>
        </section>

        <div className="flex items-center justify-between gap-4 mt-7 mb-3.5">
          <div>
            <h2 className="text-[21px] font-extrabold text-[#f7f2e8] leading-snug">
              معرض الهدايا
            </h2>
            <div className="text-[13px] text-[#aaa39a]">
              فيديوهات MP4 · مشاهدة مباشرة
            </div>
          </div>
          <span className="text-[13px] text-[#aaa39a] tabular-nums whitespace-nowrap shrink-0">
            {gifts.length} هدية
          </span>
        </div>

        <div className="flex flex-col gap-3 mb-4">
          <div className="relative">
            <Search
              className="w-4 h-4 text-[#aaa39a] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث عن هدية..."
              aria-label="بحث"
              className="w-full bg-[#101015] text-white placeholder:text-[#867f76] border border-[#4b444c] focus:border-[#d8b56b] focus:outline-none rounded-[10px] py-3 pr-10 pl-4 text-[15px] transition-colors"
            />
          </div>

          {categories.length > 0 ? (
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setSelectedCategory('الكل')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 border ${
                  selectedCategory === 'الكل'
                    ? 'bg-[#2b2316] border-[#947541] text-[#f3d99a]'
                    : 'bg-[#17161b] border-[#39333a] text-[#aaa39a] hover:text-[#f7f2e8]'
                }`}
              >
                الكل
              </button>
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 border ${
                    selectedCategory === cat
                      ? 'bg-[#2b2316] border-[#947541] text-[#f3d99a]'
                      : 'bg-[#17161b] border-[#39333a] text-[#aaa39a] hover:text-[#f7f2e8]'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {isLoading ? (
          <div className="border border-[#39333a] bg-[#17161b]/60 p-5 rounded-xl text-[#aaa39a] text-sm mb-9">
            جارٍ تحميل المعرض...
          </div>
        ) : loadError ? (
          <div className="border border-[#66502d] bg-[#292116]/60 p-4 rounded-xl text-[#e6d4ac] text-sm mb-9">
            {loadError}
          </div>
        ) : filteredGifts.length > 0 ? (
          <section className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4 mb-10">
            {filteredGifts.map((gift) => (
              <GiftCard
                key={gift.id}
                gift={gift}
                videoUrl={objectUrlsRef.current[gift.id] || ''}
              />
            ))}
          </section>
        ) : (
          <div className="border border-[#66502d] bg-[#1b1712]/70 p-5 rounded-xl text-[#e6d4ac] mb-10 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <span className="text-[15px]">
              {search.trim() || selectedCategory !== 'الكل'
                ? 'مفيش هدايا مطابقة للبحث.'
                : 'لا توجد هدايا منشورة حتى الآن.'}
            </span>
            {!search.trim() && selectedCategory === 'الكل' ? (
              <button
                type="button"
                onClick={() => setIsAdminOpen(true)}
                className="gold-btn inline-flex items-center justify-center gap-2 px-4 py-2 rounded-[10px] text-sm font-extrabold cursor-pointer whitespace-nowrap shrink-0"
              >
                <Upload className="w-4 h-4" />
                <span>إضافة أول هدية</span>
              </button>
            ) : null}
          </div>
        )}
      </main>

      <footer className="text-center text-[#89837a] border-t border-[#302a25] py-6 px-4 text-xs tracking-wider">
        FAVO GIFTS STORE · PREMIUM COLLECTION
      </footer>

      <AdminModal
        isOpen={isAdminOpen}
        onClose={() => setIsAdminOpen(false)}
        gifts={gifts}
        onPublish={handlePublishGift}
        onDelete={handleDeleteGift}
      />
    </div>
  );
}
