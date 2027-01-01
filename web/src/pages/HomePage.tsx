import React, { useState, useMemo, useRef, useEffect } from 'react';
import { AlertCircle, Sparkles, ChevronLeft, ChevronRight } from 'lucide-react';
import { env } from '@/config/env';
import { useProducts } from '@/hooks/useProducts';
import { ProductGrid } from '@/components/catalogue/ProductGrid';
import { CategoryFilter, FilterCategory } from '@/components/catalogue/CategoryFilter';
import { SearchSortBar } from '@/components/catalogue/SearchSortBar';
import { filterProducts, sortProducts, SortOption } from '@/utils/searchSort';
import { getPrimaryImage } from '@/utils/productImages';
import { formatInrPrice } from '@/utils/formatters';
import { BeadShimmerBackground } from '@/components/common/BeadShimmerBackground';
import type { Product } from '@/types/database';

interface HomePageProps {
  onAddToCart?: (product: Product) => void;
}

const FAQ_ITEMS = [
  {
    question: 'How do I place an order?',
    answer:
      'Add your favourite pieces to the bag, enter your name, WhatsApp number, and delivery address, and tap "Confirm & Order via WhatsApp". Your order is saved and sent to us as a single neat message — we reply to confirm before you pay.',
  },
  {
    question: 'How much is delivery, and how long does it take?',
    answer:
      'Delivery charge and dispatch time depend on your location, so we confirm both on WhatsApp when you order — always before payment, never after.',
  },
  {
    question: 'Can I request a custom colour or length?',
    answer:
      'Yes — bespoke orders are welcome. Tell us the colours you want (a photo of your saree or outfit helps) and we will suggest bead combinations and confirm the price first.',
  },
  {
    question: 'How do I care for handmade beaded jewellery?',
    answer:
      'Keep pieces dry and away from perfume, hairspray, and water. Wipe gently with a soft dry cloth after wearing, and store flat or hanging so the strand keeps its natural drape.',
  },
  {
    question: 'What if my piece arrives damaged?',
    answer:
      'Message us on WhatsApp with a photo as soon as your parcel arrives and we will sort out a replacement or repair with you directly.',
  },
];

export const HomePage: React.FC<HomePageProps> = ({ onAddToCart }) => {
  const isEnvConfigured = Boolean(env.supabaseUrl && env.supabasePublishableKey);
  const { products, loading, error, refetch } = useProducts();
  const [selectedCategory, setSelectedCategory] = useState<FilterCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('featured');
  const [heroSlideIdx, setHeroSlideIdx] = useState(0);
  const [isHeroPaused, setIsHeroPaused] = useState(false);
  const heroScrollRef = useRef<HTMLDivElement | null>(null);

  // Compute item counts for each category pill
  const counts = useMemo(() => {
    return {
      all: products.length,
      necklace: products.filter((p) => p.category === 'necklace').length,
      bracelet: products.filter((p) => p.category === 'bracelet').length,
      other: products.filter((p) => p.category !== 'necklace' && p.category !== 'bracelet').length,
      under150: products.filter((p) => p.price_inr <= 150).length,
    };
  }, [products]);

  // Dynamic price stats & featured real product photos for Hero / Category tiles
  const showcaseStats = useMemo(() => {
    const necklaces = products.filter((p) => p.category === 'necklace');
    const bracelets = products.filter((p) => p.category === 'bracelet');

    const minPrice = products.length ? Math.min(...products.map((p) => p.price_inr)) : 49;
    const maxNecklacePrice = necklaces.length
      ? Math.max(...necklaces.map((p) => p.price_inr))
      : 549;
    const minNecklacePrice = necklaces.length
      ? Math.min(...necklaces.map((p) => p.price_inr))
      : 149;
    const minBraceletPrice = bracelets.length
      ? Math.min(...bracelets.map((p) => p.price_inr))
      : 49;
    const maxBraceletPrice = bracelets.length
      ? Math.max(...bracelets.map((p) => p.price_inr))
      : 249;

    const preferredHeroSkus = ['NL-933', 'NL-158'];
    const preferredSlides = preferredHeroSkus
      .map((sku) => necklaces.find((p) => p.sku === sku && Boolean(getPrimaryImage(p))))
      .filter((p): p is Product => Boolean(p));

    const fallbackSlides = necklaces
      .filter((p) => Boolean(getPrimaryImage(p)) && !preferredSlides.some((s) => s.id === p.id))
      .slice(0, Math.max(0, 2 - preferredSlides.length));

    const heroProducts = [...preferredSlides, ...fallbackSlides].slice(0, 2);
    const heroSlides = heroProducts.map((p) => ({
      id: p.id,
      image: getPrimaryImage(p) || '/og-image.png',
      name: p.name,
      sku: p.sku,
      price: p.price_inr,
    }));

    const heroNecklace = heroProducts[0];
    const secondaryNecklaceWithImg =
      necklaces.find((p) => p.id !== heroNecklace?.id && Boolean(getPrimaryImage(p))) ||
      heroNecklace;
    const braceletWithImg = bracelets.find((p) => Boolean(getPrimaryImage(p)));

    return {
      minPrice,
      maxNecklacePrice,
      minNecklacePrice,
      minBraceletPrice,
      maxBraceletPrice,
      heroSlides,
      heroImage: heroNecklace ? getPrimaryImage(heroNecklace) : null,
      heroAlt: heroNecklace?.name || 'Handcrafted beaded necklace by Madhis Handcrafts',
      storyImage: secondaryNecklaceWithImg ? getPrimaryImage(secondaryNecklaceWithImg) : null,
      braceletImage: braceletWithImg ? getPrimaryImage(braceletWithImg) : null,
    };
  }, [products]);

  // Filter and sort products
  const filteredProducts = useMemo(() => {
    const filtered = filterProducts(products, searchQuery, selectedCategory);
    return sortProducts(filtered, sortBy);
  }, [products, searchQuery, selectedCategory, sortBy]);

  const handleResetFilters = () => {
    setSearchQuery('');
    setSelectedCategory('all');
  };

  const jumpToCategory = (category: FilterCategory) => {
    setSelectedCategory(category);
    const shopEl = document.getElementById('shop');
    if (shopEl) {
      shopEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const scrollToHeroSlide = (index: number) => {
    const container = heroScrollRef.current;
    if (!container) return;
    const clamped = Math.max(0, Math.min(index, showcaseStats.heroSlides.length - 1));
    setHeroSlideIdx(clamped);
    container.scrollTo({
      left: clamped * container.clientWidth,
      behavior: 'smooth',
    });
  };

  const handleHeroScroll = () => {
    const container = heroScrollRef.current;
    if (!container || container.clientWidth === 0) return;
    const idx = Math.round(container.scrollLeft / container.clientWidth);
    if (idx !== heroSlideIdx) {
      setHeroSlideIdx(idx);
    }
  };

  // Auto-scroll hero mannequin images unless paused on hover/focus
  useEffect(() => {
    const totalSlides = showcaseStats.heroSlides.length;
    if (totalSlides <= 1 || isHeroPaused) return;

    const timer = window.setInterval(() => {
      setHeroSlideIdx((prev) => {
        const nextIdx = (prev + 1) % totalSlides;
        const container = heroScrollRef.current;
        if (container) {
          container.scrollTo({
            left: nextIdx * container.clientWidth,
            behavior: 'smooth',
          });
        }
        return nextIdx;
      });
    }, 3500);

    return () => window.clearInterval(timer);
  }, [showcaseStats.heroSlides.length, isHeroPaused]);

  return (
    <div className="relative">
      <BeadShimmerBackground />
      <div className="relative z-10 space-y-12 sm:space-y-16">
      {/* Configuration check notice if env is missing */}
      {!isEnvConfigured && (
        <div
          role="alert"
          className="rounded-xl border border-amber-300 bg-amber-50/80 p-4 text-amber-900 flex items-start gap-3"
        >
          <AlertCircle className="w-5 h-5 text-amber-600 mt-0.5 shrink-0" />
          <div className="text-sm font-sans">
            <p className="font-semibold">Supabase Environment Variables Missing</p>
            <p className="mt-1">
              Please copy <code className="bg-amber-100 px-1 py-0.5 rounded text-xs">.env.example</code> to{' '}
              <code className="bg-amber-100 px-1 py-0.5 rounded text-xs">.env.local</code> in the{' '}
              <code className="bg-amber-100 px-1 py-0.5 rounded text-xs">web/</code> directory and set your Supabase URL and Publishable Key.
            </p>
          </div>
        </div>
      )}

      {/* HERO SECTION */}
      <section aria-label="Introduction" className="pt-4 sm:pt-6 lg:pt-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          <div className="lg:col-span-7 space-y-5">
            <p className="text-[11px] font-sans font-semibold uppercase tracking-[0.26em] text-[#9E5E66]">
              Handmade in small batches
            </p>
            <h1 className="font-display text-4xl sm:text-5xl lg:text-[58px] text-[#232024] leading-[1.08]">
              Each piece,
              <br />
              <span className="font-serif italic text-[#9E5E66]">made by hand.</span>
            </h1>
            <p className="text-base sm:text-lg text-[#6E6367] max-w-xl leading-relaxed">
              Beaded necklaces with temple pendants and charm bracelets in colours for every saree, kurti, and celebration — strung one bead at a time.
            </p>
            <p className="text-sm sm:text-base text-[#232024]">
              Handmade pieces from{' '}
              <strong className="text-[#232024] text-lg sm:text-xl font-semibold">
                {formatInrPrice(showcaseStats.minPrice)}
              </strong>{' '}
              <span className="text-[#6E6367]">
                · necklaces up to {formatInrPrice(showcaseStats.maxNecklacePrice)}
              </span>
            </p>

            <div className="flex flex-wrap gap-3 pt-1">
              <button
                type="button"
                onClick={() => jumpToCategory('necklace')}
                className="min-h-[44px] px-6 py-2.5 rounded-full bg-[#232024] hover:bg-[#353037] text-[#FBF5F4] border border-[#C0848A]/60 text-sm font-sans font-medium tracking-wide shadow-xs transition-all hover:scale-[1.01] active:scale-[0.99]"
              >
                Shop necklaces
              </button>
              <button
                type="button"
                onClick={() => jumpToCategory('bracelet')}
                className="min-h-[44px] px-6 py-2.5 rounded-full border border-[#C0848A] bg-white/75 hover:bg-[#F4EAE8] text-[#232024] text-sm font-sans font-medium tracking-wide transition-colors"
              >
                Shop bracelets
              </button>
            </div>

            <ul className="flex flex-wrap gap-2.5 pt-2">
              <li className="px-3.5 py-1.5 rounded-full bg-[#F4EAE8] border border-[#E8D5D3] text-xs font-sans text-[#232024]">
                <strong className="text-[#9E5E66]">{products.length > 0 ? products.length : 31}</strong> handmade designs
              </li>
              <li className="px-3.5 py-1.5 rounded-full bg-[#F4EAE8] border border-[#E8D5D3] text-xs font-sans text-[#232024]">
                <strong className="text-[#9E5E66]">Temple</strong> pendant collection
              </li>
              <li className="px-3.5 py-1.5 rounded-full bg-[#F4EAE8] border border-[#E8D5D3] text-xs font-sans text-[#232024]">
                <strong className="text-[#9E5E66]">Bespoke</strong> orders on WhatsApp
              </li>
            </ul>
          </div>

          {/* Borderless Mannequin Scroll Showcase (transparent white via mix-blend-multiply) */}
          <div className="lg:col-span-5 flex flex-col items-center lg:items-end">
            <div
              className="relative w-full max-w-[360px] sm:max-w-[400px]"
              onMouseEnter={() => setIsHeroPaused(true)}
              onMouseLeave={() => setIsHeroPaused(false)}
              onFocusCapture={() => setIsHeroPaused(true)}
              onBlurCapture={() => setIsHeroPaused(false)}
            >
              <div
                ref={heroScrollRef}
                onScroll={handleHeroScroll}
                aria-label="Featured necklace showcase"
                className="flex overflow-x-auto snap-x snap-mandatory no-scrollbar scroll-smooth"
              >
                {(showcaseStats.heroSlides.length > 0
                  ? showcaseStats.heroSlides
                  : [
                      {
                        id: 'fallback',
                        image: '/og-image.png',
                        name: 'Handcrafted beaded necklace by Madhis Handcrafts',
                        sku: null,
                        price: 549,
                      },
                    ]
                ).map((slide) => (
                  <div
                    key={slide.id}
                    className="w-full shrink-0 snap-center flex flex-col items-center"
                  >
                    <div className="w-full aspect-[4/5] flex items-center justify-center">
                      <img
                        src={slide.image}
                        alt={slide.name}
                        className="w-full h-full object-contain mix-blend-multiply select-none"
                      />
                    </div>
                  </div>
                ))}
              </div>

              {showcaseStats.heroSlides.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => scrollToHeroSlide(heroSlideIdx === 0 ? 1 : 0)}
                    aria-label="Previous necklace"
                    className="absolute left-1 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-[#FBF5F4]/80 hover:bg-[#F4EAE8] border border-[#E8D5D3] text-[#232024] flex items-center justify-center transition-colors backdrop-blur-xs"
                  >
                    <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => scrollToHeroSlide(heroSlideIdx === 0 ? 1 : 0)}
                    aria-label="Next necklace"
                    className="absolute right-1 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-[#FBF5F4]/80 hover:bg-[#F4EAE8] border border-[#E8D5D3] text-[#232024] flex items-center justify-center transition-colors backdrop-blur-xs"
                  >
                    <ChevronRight className="w-4 h-4" aria-hidden="true" />
                  </button>

                  <div className="flex items-center justify-center gap-2 mt-2">
                    {showcaseStats.heroSlides.map((slide, idx) => (
                      <button
                        key={slide.id}
                        type="button"
                        onClick={() => scrollToHeroSlide(idx)}
                        aria-label={`Show ${slide.name}`}
                        aria-pressed={heroSlideIdx === idx}
                        className={`h-2 rounded-full transition-all ${
                          heroSlideIdx === idx
                            ? 'w-6 bg-[#232024]'
                            : 'w-2 bg-[#C0848A]/50 hover:bg-[#C0848A]'
                        }`}
                      />
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* CATEGORY TILES */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5 mt-10 sm:mt-12">
          <button
            type="button"
            onClick={() => jumpToCategory('necklace')}
            className="group relative rounded-2xl overflow-hidden border border-[#E8DFD3] bg-white min-h-[200px] sm:min-h-[230px] flex items-end text-left shadow-sm hover:shadow-md transition-all"
          >
            {showcaseStats.heroImage && (
              <img
                src={showcaseStats.heroImage}
                alt=""
                aria-hidden="true"
                className="absolute inset-0 w-full h-full object-cover object-center group-hover:scale-[1.04] transition-transform duration-500"
              />
            )}
            <div className="relative w-full p-5 sm:p-6 bg-gradient-to-t from-[#232024]/85 via-[#232024]/45 to-transparent text-[#FBF5F4]">
              <h2 className="font-display text-2xl sm:text-[28px]">Necklaces</h2>
              <p className="text-xs sm:text-sm text-[#F4EAE8] mt-1">
                {counts.necklace} designs · {formatInrPrice(showcaseStats.minNecklacePrice)} –{' '}
                {formatInrPrice(showcaseStats.maxNecklacePrice)}{' '}
                <span className="text-[#D8A3A8] font-semibold ml-1.5">Shop now →</span>
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => jumpToCategory('bracelet')}
            className="group relative rounded-2xl overflow-hidden border border-[#E8D5D3] bg-white min-h-[200px] sm:min-h-[230px] flex items-end text-left shadow-sm hover:shadow-md transition-all"
          >
            {showcaseStats.braceletImage && (
              <img
                src={showcaseStats.braceletImage}
                alt=""
                aria-hidden="true"
                className="absolute inset-0 w-full h-full object-cover object-center group-hover:scale-[1.04] transition-transform duration-500"
              />
            )}
            <div className="relative w-full p-5 sm:p-6 bg-gradient-to-t from-[#232024]/85 via-[#232024]/45 to-transparent text-[#FBF5F4]">
              <h2 className="font-display text-2xl sm:text-[28px]">Bracelets</h2>
              <p className="text-xs sm:text-sm text-[#F4EAE8] mt-1">
                {counts.bracelet} designs · {formatInrPrice(showcaseStats.minBraceletPrice)} –{' '}
                {formatInrPrice(showcaseStats.maxBraceletPrice)}{' '}
                <span className="text-[#D8A3A8] font-semibold ml-1.5">Shop now →</span>
              </p>
            </div>
          </button>
        </div>
      </section>

      {/* CATALOGUE GRID SECTION */}
      <section
        id="shop"
        aria-label="Product collection"
        className="scroll-mt-24 pt-6 sm:pt-8 border-t border-[#E8D5D3]"
      >
        <div className="mb-5">
          <p className="text-[11px] font-sans font-semibold uppercase tracking-[0.24em] text-[#9E5E66]">
            The Collection
          </p>
          <h2 className="font-display text-2xl sm:text-4xl text-[#232024] mt-1">
            Handcrafted Pieces
          </h2>
        </div>

        {/* Search & Sort Controls */}
        {!loading && !error && products.length > 0 && (
          <SearchSortBar
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            sortBy={sortBy}
            onSortChange={setSortBy}
            resultCount={filteredProducts.length}
            totalCount={products.length}
          />
        )}

        {/* Category Tabs Filter - Sticky under header */}
        {!loading && !error && products.length > 0 && (
          <CategoryFilter
            selectedCategory={selectedCategory}
            onSelectCategory={setSelectedCategory}
            counts={counts}
          />
        )}

        <ProductGrid
          products={filteredProducts}
          loading={loading}
          error={error}
          onRetry={refetch}
          onAddToCart={onAddToCart}
          emptyTitle={searchQuery.trim() ? 'No matching jewellery found' : 'No pieces found'}
          emptyDescription={
            searchQuery.trim()
              ? `We could not find any piece matching "${searchQuery.trim()}". Try searching for a different keyword or view our full collection.`
              : 'Our artisans are crafting new designs. Please check back soon.'
          }
          emptyActionLabel={searchQuery.trim() || selectedCategory !== 'all' ? 'Reset Filters' : undefined}
          onEmptyAction={handleResetFilters}
        />
      </section>

      {/* OUR STORY SECTION */}
      <section id="story" className="scroll-mt-24 pt-6 sm:pt-8 border-t border-[#E8D5D3]">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          <div className="lg:col-span-5">
            <div className="rounded-2xl overflow-hidden border border-[#E8D5D3] bg-[#F4EAE8] shadow-sm aspect-[4/5] max-w-[380px] mx-auto">
              <img
                src="/story-craft.webp"
                alt="Hands threading maroon and green beads into a necklace at a craft table"
                className="w-full h-full object-cover object-center"
                loading="lazy"
              />
            </div>
          </div>

          <div className="lg:col-span-7 space-y-4">
            <p className="text-[11px] font-sans font-semibold uppercase tracking-[0.24em] text-[#9E5E66]">
              Our Story
            </p>
            <h2 className="font-display text-3xl sm:text-4xl text-[#232024] leading-tight">
              Strung by hand,{' '}
              <span className="font-serif italic text-[#9E5E66]">made to be worn</span>
            </h2>
            <p className="text-sm sm:text-base text-[#6E6367] leading-relaxed">
              Every Madhis Handcrafts piece starts as loose beads — agate, crystal, pearl, and glass — and is{' '}
              <strong className="text-[#232024] font-semibold">threaded by hand, one bead at a time</strong>.
              No two pieces are identical, and that is exactly the charm.
            </p>
            <p className="text-sm sm:text-base text-[#6E6367] leading-relaxed">
              Our temple-pendant necklaces pair jewel tones with antique-gold and oxidized-silver pendants, while our charm bracelets bring everyday colour for work, college, or gifting.
            </p>

            <ul className="space-y-3 pt-2">
              <li className="flex items-start gap-3 text-sm text-[#232024]">
                <Sparkles className="w-4 h-4 text-[#C0848A] mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  <strong>Small batches:</strong> Made in limited numbers so your piece stays special.
                </span>
              </li>
              <li className="flex items-start gap-3 text-sm text-[#232024]">
                <Sparkles className="w-4 h-4 text-[#C0848A] mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  <strong>Colours for every outfit:</strong> Ruby, emerald, royal blue, magenta, pastel — tell us your saree colour.
                </span>
              </li>
              <li className="flex items-start gap-3 text-sm text-[#232024]">
                <Sparkles className="w-4 h-4 text-[#C0848A] mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  <strong>Bespoke &amp; custom designs:</strong> Need a custom length or colour combination? Ask us on WhatsApp.
                </span>
              </li>
            </ul>
          </div>
        </div>
      </section>

      {/* HOW TO ORDER SECTION */}
      <section
        id="order"
        className="scroll-mt-24 rounded-2xl bg-[#232024] text-[#FBF5F4] p-6 sm:p-10 shadow-sm border border-[#C0848A]/35"
      >
        <div className="max-w-xl mb-8">
          <p className="text-[11px] font-sans font-semibold uppercase tracking-[0.24em] text-[#D8A3A8]">
            How to Order
          </p>
          <h2 className="font-display text-2xl sm:text-4xl mt-1">Ordering is simple</h2>
          <p className="text-sm sm:text-base text-[#F4EAE8]/85 mt-2">
            No account, no complicated checkout. Your order goes straight to us on WhatsApp.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6">
          <div className="rounded-xl bg-[#2D292E] border border-[#C0848A]/30 p-5 space-y-2">
            <span className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-[#C0848A] text-[#232024] font-bold text-sm">
              1
            </span>
            <h3 className="font-display text-lg text-[#FBF5F4]">Pick your pieces</h3>
            <p className="text-xs sm:text-sm text-[#F4EAE8]/85 leading-relaxed">
              Browse the collection and add the necklaces and bracelets you love to your bag.
            </p>
          </div>

          <div className="rounded-xl bg-[#2D292E] border border-[#C0848A]/30 p-5 space-y-2">
            <span className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-[#C0848A] text-[#232024] font-bold text-sm">
              2
            </span>
            <h3 className="font-display text-lg text-[#FBF5F4]">Send on WhatsApp</h3>
            <p className="text-xs sm:text-sm text-[#F4EAE8]/85 leading-relaxed">
              Enter your name, phone, and address once — one tap sends your itemized order with SKUs directly to WhatsApp.
            </p>
          </div>

          <div className="rounded-xl bg-[#2D292E] border border-[#C0848A]/30 p-5 space-y-2">
            <span className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-[#C0848A] text-[#232024] font-bold text-sm">
              3
            </span>
            <h3 className="font-display text-lg text-[#FBF5F4]">Confirm &amp; relax</h3>
            <p className="text-xs sm:text-sm text-[#F4EAE8]/85 leading-relaxed">
              We confirm availability, delivery charge, and payment details on WhatsApp before anything is final.
            </p>
          </div>
        </div>
      </section>

      {/* FAQ SECTION */}
      <section id="faq" className="scroll-mt-24">
        <div className="mb-6">
          <p className="text-[11px] font-sans font-semibold uppercase tracking-[0.24em] text-[#9E5E66]">
            Good to Know
          </p>
          <h2 className="font-display text-2xl sm:text-4xl text-[#232024] mt-1">
            Questions, answered
          </h2>
        </div>

        <div className="space-y-3 max-w-3xl">
          {FAQ_ITEMS.map((item) => (
            <details
              key={item.question}
              className="group rounded-xl border border-[#E8D5D3] bg-[#FFFDFC] px-5 py-4 transition-colors open:border-[#C0848A]"
            >
              <summary className="cursor-pointer list-none flex items-center justify-between gap-4 font-medium text-sm sm:text-base text-[#232024]">
                <span>{item.question}</span>
                <span
                  aria-hidden="true"
                  className="text-[#9E5E66] text-lg font-light transition-transform duration-200 group-open:rotate-45 shrink-0"
                >
                  +
                </span>
              </summary>
              <p className="mt-3 text-xs sm:text-sm text-[#6E6367] leading-relaxed">
                {item.answer}
              </p>
            </details>
          ))}
        </div>
      </section>
      </div>
    </div>
  );
};
