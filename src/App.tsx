import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Search,
  Settings,
  Upload,
} from 'lucide-react';
import { AdminModal } from './components/AdminModal';
import { GiftCard } from './components/GiftCard';
import { GiftLightbox } from './components/GiftLightbox';
import {
  buildWhatsAppUrl,
  FloatingWhatsAppButton,
  WHATSAPP_DISPLAY_NUMBER,
  WhatsAppIcon,
} from './components/WhatsAppButton';
import { EMBEDDED_GIFTS, type GiftItem, type StoreSection } from './data/gifts';
import { normalizeSection, STORE_SECTION_MAP, STORE_SECTIONS } from './data/sections';
import { fetchGifts } from './lib/api';

type ActiveSectionFilter = 'all' | StoreSection;
type SortMode = 'newest' | 'price-asc' | 'price-desc' | 'name';

const PAGE_BATCH_SIZE = 24;
const SHELF_PREVIEW_LIMIT = 8;

function isStudioDevClient(): boolean {
  if (!import.meta.env.DEV) return false;
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  if (!host || host.startsWith('ais-pre-')) return false;
  return host === 'localhost' || host === '127.0.0.1' || host.startsWith('ais-dev-');
}

export default function App() {
  const isDevClient = useMemo(() => isStudioDevClient(), []);
  const [serverAdminEnabled, setServerAdminEnabled] = useState<boolean>(isDevClient);
  const canAccessAdmin = isDevClient && serverAdminEnabled;

  const [gifts, setGifts] = useState<GiftItem[]>(EMBEDDED_GIFTS);
  const [activeSection, setActiveSection] = useState<ActiveSectionFilter>('all');
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('الكل');
  const [sortMode, setSortMode] = useState<SortMode>('newest');
  const [visibleCount, setVisibleCount] = useState<number>(PAGE_BATCH_SIZE);
  const [spotlightIndex, setSpotlightIndex] = useState(0);
  const [lightboxGift, setLightboxGift] = useState<GiftItem | null>(null);

  const [isAdminOpen, setIsAdminOpen] = useState(false);
  const [adminInitialSection, setAdminInitialSection] = useState<StoreSection>('gifts');
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(EMBEDDED_GIFTS.length === 0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);

  const refreshGifts = useCallback(async () => {
    try {
      setLoadError(null);
      const result = await fetchGifts();
      setGifts(result.gifts);
      setServerAdminEnabled(result.adminEnabled);
    } catch (err) {
      if (EMBEDDED_GIFTS.length === 0) {
        setLoadError(err instanceof Error ? err.message : 'تعذر تحميل المعرض.');
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshGifts();
  }, [refreshGifts]);

  const handleGiftsAdded = useCallback((added: GiftItem[]) => {
    if (added.length === 0) return;
    setGifts((prev) => {
      const existingIds = new Set(prev.map((g) => g.id));
      const fresh = added.filter((g) => !existingIds.has(g.id)).reverse();
      return [...fresh, ...prev];
    });
  }, []);

  const sectionCounts = useMemo(() => {
    const counts: Record<StoreSection, number> = { gifts: 0, frames: 0, vip: 0, ribbons: 0 };
    for (const item of gifts) {
      counts[normalizeSection(item.section)] += 1;
    }
    return counts;
  }, [gifts]);

  const spotlightItems = useMemo(() => gifts.slice(0, 8), [gifts]);

  useEffect(() => {
    if (spotlightIndex >= spotlightItems.length) {
      setSpotlightIndex(0);
    }
  }, [spotlightIndex, spotlightItems.length]);

  const activeSpotlight = spotlightItems[spotlightIndex] || null;

  const availableCategories = useMemo(() => {
    const unique = new Set<string>();
    for (const g of gifts) {
      if (activeSection !== 'all' && normalizeSection(g.section) !== activeSection) continue;
      const cat = (g.category || '').trim();
      if (cat) unique.add(cat);
    }
    return Array.from(unique);
  }, [gifts, activeSection]);

  useEffect(() => {
    if (selectedCategory !== 'الكل' && !availableCategories.includes(selectedCategory)) {
      setSelectedCategory('الكل');
    }
  }, [availableCategories, selectedCategory]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = gifts.filter((g) => {
      const sec = normalizeSection(g.section);
      if (activeSection !== 'all' && sec !== activeSection) return false;
      if (selectedCategory !== 'الكل' && (g.category || '').trim() !== selectedCategory) return false;
      if (!q) return true;
      const secLabel = STORE_SECTION_MAP[sec].label;
      return [g.name, g.category, secLabel].some((field) => (field || '').toLowerCase().includes(q));
    });

    const sorted = [...list];
    if (sortMode === 'price-asc') {
      sorted.sort((a, b) => (Number(a.price) || 0) - (Number(b.price) || 0));
    } else if (sortMode === 'price-desc') {
      sorted.sort((a, b) => (Number(b.price) || 0) - (Number(a.price) || 0));
    } else if (sortMode === 'name') {
      sorted.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    } else {
      sorted.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    }
    return sorted;
  }, [gifts, activeSection, selectedCategory, search, sortMode]);

  const itemsBySection = useMemo(() => {
    const grouped: Record<StoreSection, GiftItem[]> = {
      gifts: [],
      frames: [],
      vip: [],
      ribbons: [],
    };
    for (const item of filteredItems) {
      grouped[normalizeSection(item.section)].push(item);
    }
    return grouped;
  }, [filteredItems]);

  const openAdminForSection = (section: StoreSection = 'gifts') => {
    if (!canAccessAdmin) return;
    setAdminInitialSection(section);
    setIsAdminOpen(true);
  };

  const navigateToSection = (section: ActiveSectionFilter) => {
    setActiveSection(section);
    setSelectedCategory('الكل');
    setVisibleCount(PAGE_BATCH_SIZE);
    const catalogEl = document.getElementById('catalog');
    if (catalogEl) {
      catalogEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const isGroupedShelfView =
    activeSection === 'all' && !search.trim() && selectedCategory === 'الكل';

  useEffect(() => {
    setVisibleCount(PAGE_BATCH_SIZE);
  }, [activeSection, search, selectedCategory, sortMode]);

  useEffect(() => {
    if (isGroupedShelfView || visibleCount >= filteredItems.length) return;
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleCount((prev) => Math.min(filteredItems.length, prev + PAGE_BATCH_SIZE));
        }
      },
      { rootMargin: '500px 0px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [isGroupedShelfView, visibleCount, filteredItems.length]);

  return (
    <div className="min-h-screen flex flex-col">
      {/* 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-[#09090ce6] backdrop-blur-md border-b border-white/10">
        <div className="w-[min(1200px,calc(100%-32px))] mx-auto h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveSection('all');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="font-brand font-extrabold text-[#f3d99a] text-lg sm:text-xl tracking-[0.08em] whitespace-nowrap shrink-0"
          >
            FAVO GIFTS
          </a>

          <nav aria-label="أقسام المتجر" className="hidden md:flex items-center gap-7 text-sm font-semibold">
            <button
              type="button"
              onClick={() => navigateToSection('all')}
              className={`py-1 border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeSection === 'all'
                  ? 'text-[#f3d99a] border-[#d8b56b]'
                  : 'text-[#b5aea4] border-transparent hover:text-[#f7f2e8]'
              }`}
            >
              الكل
            </button>
            {STORE_SECTIONS.map((sec) => (
              <button
                key={sec.id}
                type="button"
                onClick={() => navigateToSection(sec.id)}
                className={`py-1 border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  activeSection === sec.id
                    ? 'text-[#f3d99a] border-[#d8b56b]'
                    : 'text-[#b5aea4] border-transparent hover:text-[#f7f2e8]'
                }`}
              >
                {sec.label}
              </button>
            ))}
          </nav>

          {canAccessAdmin ? (
            <button
              type="button"
              onClick={() =>
                openAdminForSection(activeSection === 'all' ? 'gifts' : activeSection)
              }
              className="gold-btn inline-flex items-center gap-2 px-4 py-2 rounded-[10px] font-extrabold text-xs sm:text-sm cursor-pointer whitespace-nowrap shrink-0"
            >
              <Settings className="w-4 h-4" />
              <span>لوحة الإدارة</span>
            </button>
          ) : (
            <a
              href="#catalog"
              className="text-xs sm:text-sm font-bold text-[#f3d99a] hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              تصفح المعرض
            </a>
          )}
        </div>
      </header>

      <main id="top" className="w-[min(1200px,calc(100%-32px))] mx-auto flex-1">
        {/* Editorial Asymmetric Hero + Featured Spotlight */}
        <section className="hero-frame my-7 sm:my-9 rounded-[22px] p-6 sm:p-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-7 flex flex-col justify-between gap-6">
            <div className="flex flex-col gap-3.5">
              <div className="text-xs font-semibold text-[#d8b56b] tracking-wide">
                معرض الهدايا والملحقات الرقمية الفاخرة
              </div>
              <h1 className="text-[clamp(2rem,4vw,3.25rem)] font-black text-[#f7f2e8] leading-[1.18] m-0 text-balance">
                مجموعة FAVO الرقمية الكاملة
              </h1>
              <p className="text-[#cfc6b8] text-[15px] sm:text-base leading-[1.8] max-w-xl m-0">
                استعرض أحدث الهدايا المتحركة، الإطارات الفاخرة، شارات VIP، وشرائط الدخول المصممة بدقة عالية وتُعرض مباشرة بأقصى سرعة وثبات.
              </p>
              <div className="pt-2 flex flex-wrap items-center gap-3">
                <a
                  href="#catalog"
                  className="gold-btn inline-flex items-center gap-2 px-5 py-2.5 rounded-[11px] font-extrabold text-sm whitespace-nowrap shrink-0"
                >
                  <span>استعراض الأقسام</span>
                  <ArrowDown className="w-4 h-4" />
                </a>
                <span className="text-xs text-[#a49d94] tabular-nums">
                  {gifts.length} عنصر متاح للمشاهدة الفورية
                </span>
              </div>
            </div>

            {/* 4-Column Unboxed Section Summary Strip */}
            <div className="pt-6 border-t border-white/10 grid grid-cols-2 sm:grid-cols-4 gap-4">
              {STORE_SECTIONS.map((sec) => (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => navigateToSection(sec.id)}
                  className="text-right group cursor-pointer focus-visible:outline-none"
                >
                  <div className="text-xl sm:text-2xl font-black text-[#f3d99a] tabular-nums leading-none">
                    {sectionCounts[sec.id]}
                  </div>
                  <div className="mt-1.5 text-sm font-bold text-[#f7f2e8] group-hover:text-[#f3d99a] transition-colors">
                    قسم {sec.label}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Spotlight Video Frame */}
          <div className="lg:col-span-5 flex flex-col justify-between rounded-2xl bg-[#0a0a0f] border border-white/10 overflow-hidden">
            {activeSpotlight ? (
              <>
                <div className="relative aspect-[4/5] lg:aspect-auto lg:h-[340px] w-full bg-[#050507] flex items-center justify-center">
                  <video
                    key={activeSpotlight.id}
                    controls
                    playsInline
                    preload="metadata"
                    src={activeSpotlight.videoUrl}
                    className="w-full h-full object-contain"
                  />
                  <button
                    type="button"
                    onClick={() => setLightboxGift(activeSpotlight)}
                    aria-label="عرض مكبر"
                    className="absolute top-3 left-3 w-9 h-9 rounded-lg bg-black/70 hover:bg-black/90 border border-white/15 text-[#f3d99a] flex items-center justify-center cursor-pointer"
                  >
                    <Maximize2 className="w-4 h-4" />
                  </button>
                </div>

                <div className="px-4 py-3 border-t border-white/10 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs text-[#a49d94] flex items-center gap-1.5">
                      <span className="text-[#d8b56b] font-semibold">
                        {STORE_SECTION_MAP[normalizeSection(activeSpotlight.section)].label}
                      </span>
                      {activeSpotlight.category ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">{activeSpotlight.category}</span>
                        </>
                      ) : null}
                    </div>
                    <div className="text-sm font-bold text-[#f7f2e8] truncate">
                      {activeSpotlight.name}
                    </div>
                  </div>

                  {spotlightItems.length > 1 ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setSpotlightIndex(
                            (prev) => (prev - 1 + spotlightItems.length) % spotlightItems.length
                          )
                        }
                        aria-label="السابق"
                        className="w-8 h-8 rounded-lg border border-white/15 bg-[#18171f] hover:bg-[#24222d] text-[#eee] flex items-center justify-center cursor-pointer"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                      <span className="text-xs text-[#a49d94] tabular-nums px-1">
                        {spotlightIndex + 1}/{spotlightItems.length}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setSpotlightIndex((prev) => (prev + 1) % spotlightItems.length)
                        }
                        aria-label="التالي"
                        className="w-8 h-8 rounded-lg border border-white/15 bg-[#18171f] hover:bg-[#24222d] text-[#eee] flex items-center justify-center cursor-pointer"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                    </div>
                  ) : null}
                </div>
              </>
            ) : (
              <div className="h-full min-h-[260px] p-8 flex flex-col items-center justify-center text-center gap-3">
                <div className="font-brand text-2xl font-bold text-[#f3d99a] tracking-widest">
                  FAVO GIFTS
                </div>
                <p className="text-sm text-[#a49d94] max-w-xs m-0 leading-relaxed">
                  {canAccessAdmin
                    ? 'ابدأ برفع الفيديوهات من لوحة الإدارة وتوزيعها على أقسام الهدايا والإطارات وVIP والشرائط.'
                    : 'معرض FAVO للهدايا والإطارات وشارات VIP والشرائط الرقمية الفاخرة.'}
                </p>
                {canAccessAdmin ? (
                  <button
                    type="button"
                    onClick={() => openAdminForSection('gifts')}
                    className="gold-btn mt-1 inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-extrabold cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>رفع أول عنصر</span>
                  </button>
                ) : null}
              </div>
            )}
          </div>
        </section>

        {/* Catalog Controls: Section Tabs + Search + Sort */}
        <section id="catalog" className="scroll-mt-20 pb-14">
          <div className="flex flex-col gap-4 pb-6 border-b border-white/10">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div
                role="tablist"
                aria-label="تصفية حسب القسم"
                className="flex items-center gap-1.5 overflow-x-auto pb-1 max-w-full"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeSection === 'all'}
                  onClick={() => setActiveSection('all')}
                  className={`px-4 py-2 rounded-xl text-sm font-bold border transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                    activeSection === 'all'
                      ? 'bg-[#2b2214] border-[#d8b56b] text-[#f3d99a]'
                      : 'bg-[#141318] border-white/10 text-[#b5aea4] hover:text-white hover:border-white/20'
                  }`}
                >
                  الكل · {gifts.length}
                </button>
                {STORE_SECTIONS.map((sec) => (
                  <button
                    key={sec.id}
                    type="button"
                    role="tab"
                    aria-selected={activeSection === sec.id}
                    onClick={() => setActiveSection(sec.id)}
                    className={`px-4 py-2 rounded-xl text-sm font-bold border transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                      activeSection === sec.id
                        ? 'bg-[#2b2214] border-[#d8b56b] text-[#f3d99a]'
                        : 'bg-[#141318] border-white/10 text-[#b5aea4] hover:text-white hover:border-white/20'
                    }`}
                  >
                    {sec.label} · {sectionCounts[sec.id]}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2.5 w-full sm:w-auto">
                <div className="relative flex-1 sm:w-64">
                  <Search
                    className="w-4 h-4 text-[#a49d94] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="ابحث بالاسم أو التصنيف..."
                    aria-label="بحث في المعرض"
                    className="w-full bg-[#121117] text-white placeholder:text-[#7e7870] border border-white/10 focus:border-[#d8b56b] focus:outline-none rounded-xl py-2.5 pr-10 pl-3.5 text-sm transition-colors"
                  />
                </div>

                <select
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as SortMode)}
                  aria-label="ترتيب العرض"
                  className="bg-[#121117] text-[#e6dfd4] border border-white/10 focus:border-[#d8b56b] focus:outline-none rounded-xl py-2.5 px-3 text-xs sm:text-sm font-semibold shrink-0 cursor-pointer"
                >
                  <option value="newest">الأحدث</option>
                  <option value="price-asc">السعر: الأقل</option>
                  <option value="price-desc">السعر: الأعلى</option>
                  <option value="name">الاسم أ–ي</option>
                </select>
              </div>
            </div>

            {availableCategories.length > 1 ? (
              <div className="flex items-center gap-2 overflow-x-auto pt-1">
                <span className="text-xs text-[#8e887f] whitespace-nowrap shrink-0">التصنيف:</span>
                <button
                  type="button"
                  onClick={() => setSelectedCategory('الكل')}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    selectedCategory === 'الكل'
                      ? 'bg-white/12 text-[#f3d99a]'
                      : 'text-[#a49d94] hover:text-white'
                  }`}
                >
                  الكل
                </button>
                {availableCategories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      selectedCategory === cat
                        ? 'bg-white/12 text-[#f3d99a]'
                        : 'text-[#a49d94] hover:text-white'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          {/* Catalog Content */}
          {isLoading ? (
            <div className="py-12 text-center text-sm text-[#a49d94]">جارٍ تحميل المعرض...</div>
          ) : loadError ? (
            <div className="mt-6 border border-[#66502d] bg-[#241d12]/70 p-4 rounded-xl text-[#e6d4ac] text-sm">
              {loadError}
            </div>
          ) : isGroupedShelfView ? (
            <div className="flex flex-col divide-y divide-white/10">
              {STORE_SECTIONS.map((sec) => {
                const secItems = itemsBySection[sec.id];
                return (
                  <section key={sec.id} id={`section-${sec.id}`} className="py-9 first:pt-8">
                    <div className="flex flex-wrap items-end justify-between gap-4 mb-5">
                      <div>
                        <h2 className="text-xl sm:text-2xl font-extrabold text-[#f7f2e8] m-0">
                          قسم {sec.label}
                        </h2>
                        <p className="text-sm text-[#a49d94] mt-1 mb-0">{sec.subtitle}</p>
                      </div>

                      <div className="flex items-center gap-4 text-xs">
                        <span className="text-[#a49d94] tabular-nums">
                          {secItems.length.toLocaleString()} عنصر
                        </span>
                        {secItems.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => setActiveSection(sec.id)}
                            className="text-[#f3d99a] hover:underline font-bold cursor-pointer whitespace-nowrap"
                          >
                            عرض القسم بالكامل
                          </button>
                        ) : canAccessAdmin ? (
                          <button
                            type="button"
                            onClick={() => openAdminForSection(sec.id)}
                            className="text-[#f3d99a] hover:underline font-bold cursor-pointer whitespace-nowrap"
                          >
                            إضافة إلى {sec.label}
                          </button>
                        ) : null}
                      </div>
                    </div>

                    {secItems.length > 0 ? (
                      <>
                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
                          {secItems.slice(0, SHELF_PREVIEW_LIMIT).map((gift) => (
                            <GiftCard
                              key={gift.id}
                              gift={gift}
                              onExpand={(item) => setLightboxGift(item)}
                            />
                          ))}
                        </div>
                        {secItems.length > SHELF_PREVIEW_LIMIT ? (
                          <div className="mt-5 flex justify-center">
                            <button
                              type="button"
                              onClick={() => setActiveSection(sec.id)}
                              className="px-5 py-2.5 rounded-xl border border-white/15 bg-[#15141b] hover:border-[#d8b56b] text-xs sm:text-sm font-bold text-[#f3d99a] transition-colors cursor-pointer"
                            >
                              عرض جميع عناصر قسم {sec.label} ({secItems.length.toLocaleString()})
                            </button>
                          </div>
                        ) : null}
                      </>
                    ) : (
                      <div className="py-6 px-5 rounded-xl border border-white/8 bg-[#121117]/70 flex flex-wrap items-center justify-between gap-3">
                        <span className="text-sm text-[#a49d94]">{sec.emptyText}</span>
                        {canAccessAdmin ? (
                          <button
                            type="button"
                            onClick={() => openAdminForSection(sec.id)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#735a32] bg-[#211a10] hover:bg-[#2c2315] text-[#f3d99a] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            <span>رفع في قسم {sec.label}</span>
                          </button>
                        ) : null}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          ) : (
            <div className="pt-8">
              <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
                <div>
                  <h2 className="text-xl sm:text-2xl font-extrabold text-[#f7f2e8] m-0">
                    {activeSection === 'all'
                      ? 'نتائج البحث'
                      : `قسم ${STORE_SECTION_MAP[activeSection].label}`}
                  </h2>
                  <p className="text-sm text-[#a49d94] mt-1 mb-0">
                    {activeSection === 'all'
                      ? `عرض العناصر المطابقة عبر جميع الأقسام`
                      : STORE_SECTION_MAP[activeSection].subtitle}
                  </p>
                </div>
                <span className="text-xs text-[#a49d94] tabular-nums">
                  {filteredItems.length.toLocaleString()} عنصر
                </span>
              </div>

              {filteredItems.length > 0 ? (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
                    {filteredItems.slice(0, visibleCount).map((gift) => (
                      <GiftCard
                        key={gift.id}
                        gift={gift}
                        onExpand={(item) => setLightboxGift(item)}
                      />
                    ))}
                  </div>
                  {visibleCount < filteredItems.length ? (
                    <div ref={loadMoreSentinelRef} className="mt-8 flex justify-center">
                      <button
                        type="button"
                        onClick={() =>
                          setVisibleCount((prev) =>
                            Math.min(filteredItems.length, prev + PAGE_BATCH_SIZE)
                          )
                        }
                        className="px-6 py-2.5 rounded-xl border border-white/15 bg-[#15141b] hover:border-[#d8b56b] text-sm font-bold text-[#f3d99a] transition-colors cursor-pointer"
                      >
                        عرض المزيد (المتبقي {(filteredItems.length - visibleCount).toLocaleString()})
                      </button>
                    </div>
                  ) : null}
                </>
              ) : (
                <div className="py-10 px-6 rounded-2xl border border-[#594628] bg-[#181511]/70 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                  <div className="text-[#e6d4ac] text-[15px]">
                    {search.trim() || selectedCategory !== 'الكل'
                      ? 'لا توجد عناصر مطابقة للبحث في هذا القسم.'
                      : activeSection !== 'all'
                        ? STORE_SECTION_MAP[activeSection].emptyText
                        : 'لا توجد عناصر منشورة حتى الآن.'}
                  </div>
                  {canAccessAdmin && activeSection !== 'all' && !search.trim() ? (
                    <button
                      type="button"
                      onClick={() => openAdminForSection(activeSection)}
                      className="gold-btn inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-[10px] text-sm font-extrabold cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Upload className="w-4 h-4" />
                      <span>إضافة إلى قسم {STORE_SECTION_MAP[activeSection].label}</span>
                    </button>
                  ) : null}
                </div>
              )}
            </div>
          )}
        </section>
      </main>

      <footer className="border-t border-white/10 py-7">
        <div className="w-[min(1200px,calc(100%-32px))] mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#89837a]">
          <div className="font-brand text-sm font-bold text-[#d8b56b] tracking-widest">
            FAVO GIFTS STORE
          </div>
          <div className="flex flex-wrap items-center justify-center gap-5">
            {STORE_SECTIONS.map((sec) => (
              <button
                key={sec.id}
                type="button"
                onClick={() => navigateToSection(sec.id)}
                className="hover:text-[#f3d99a] transition-colors cursor-pointer"
              >
                قسم {sec.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-4">
            <a
              href={buildWhatsAppUrl()}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-[#25D366] hover:text-[#4ade80] font-bold transition-colors"
            >
              <WhatsAppIcon className="w-4 h-4" />
              <span dir="ltr">{WHATSAPP_DISPLAY_NUMBER}</span>
            </a>
            <span aria-hidden="true">·</span>
            <span>جميع الحقوق محفوظة · FAVO GIFTS</span>
          </div>
        </div>
      </footer>

      <FloatingWhatsAppButton />

      {canAccessAdmin ? (
        <AdminModal
          isOpen={isAdminOpen}
          onClose={() => setIsAdminOpen(false)}
          gifts={gifts}
          initialUploadSection={adminInitialSection}
          adminToken={adminToken}
          onAuthChange={setAdminToken}
          onGiftsUpdated={setGifts}
          onGiftsAdded={handleGiftsAdded}
        />
      ) : null}

      <GiftLightbox
        gift={lightboxGift}
        items={filteredItems}
        onClose={() => setLightboxGift(null)}
        onSelect={(next) => setLightboxGift(next)}
      />
    </div>
  );
}
