import React, { useState, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ShoppingBag, MessageCircle } from 'lucide-react';
import { env } from '@/config/env';

interface HeaderProps {
  cartItemCount?: number;
  onOpenCart?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  cartItemCount = 0,
  onOpenCart,
}) => {
  const location = useLocation();
  const isHome = location.pathname === '/';
  const [activeSection, setActiveSection] = useState<string>(location.hash || '#shop');

  useEffect(() => {
    if (!isHome) return;
    if (location.hash) {
      setActiveSection(location.hash);
    }
  }, [isHome, location.hash]);

  useEffect(() => {
    if (!isHome) return;
    const sectionIds = ['#shop', '#story', '#order', '#faq'];

    const handleScroll = () => {
      // If near the bottom of the page, highlight FAQ
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 80) {
        setActiveSection('#faq');
        return;
      }

      const scrollOffset = 180;
      let current = '#shop';
      for (const id of sectionIds) {
        const el = document.getElementById(id.slice(1));
        if (el && el.getBoundingClientRect().top <= scrollOffset) {
          current = id;
        }
      }
      setActiveSection(current);
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, [isHome]);

  const whatsappNumber = env.whatsappNumber;
  const cleanNumber = whatsappNumber ? whatsappNumber.replace(/[^0-9]/g, '') : '';
  const whatsappUrl = cleanNumber
    ? `https://wa.me/${cleanNumber}?text=${encodeURIComponent(
        `Hello ${env.shopName}! I would like to enquire about your jewellery collection.`
      )}`
    : `https://wa.me/?text=${encodeURIComponent(`Hello ${env.shopName}!`)}`;

  const navLinks = [
    { href: '#shop', label: 'Shop' },
    { href: '#story', label: 'Our Story' },
    { href: '#order', label: 'How to Order' },
    { href: '#faq', label: 'FAQ' },
  ];

  return (
    <header className="sticky top-0 z-30 bg-[#F4EAE8]/95 backdrop-blur-md border-b border-[#C0848A]/45 shadow-xs">
      {/* Top Announcement Bar in Deep Charcoal (#232024) with Rose-Gold Accent */}
      <div className="bg-[#232024] text-[#FBF5F4] text-xs py-1.5 px-3 sm:px-6 lg:px-8 border-b border-[#C0848A]/30">
        <div className="max-w-[1200px] mx-auto flex items-center justify-center sm:justify-between gap-2 sm:gap-4">
          <span className="text-[11px] sm:text-xs font-sans font-medium tracking-wide truncate text-[#FBF5F4] flex items-center gap-2">
            <span className="text-[#D8A3A8]" aria-hidden="true">✦</span>
            <span className="xs:hidden">Handmade in small batches • Order on WhatsApp</span>
            <span className="hidden xs:inline">
              Handmade in small batches • Bespoke colours &amp; lengths on WhatsApp
            </span>
          </span>
          <a
            href={isHome ? '#shop' : '/#shop'}
            className="hidden sm:inline-block text-[11px] font-sans font-bold uppercase tracking-[0.14em] text-[#D8A3A8] hover:text-white transition-colors shrink-0"
          >
            Explore Pieces →
          </a>
        </div>
      </div>

      <div className="max-w-[1200px] mx-auto px-3 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between min-h-[70px] sm:min-h-[82px] py-2 sm:py-2.5 gap-2 sm:gap-4">
          {/* Brand Logo & Wordmark ([M]adhis Handcrafts lockup with spilled animated beads & sparkles) */}
          <Link
            to="/"
            className="relative flex items-center group focus:outline-none focus-visible:ring-2 focus-visible:ring-gold rounded-xl py-0.5 transition-opacity hover:opacity-95 min-w-0"
            aria-label={`${env.shopName} home page`}
          >
            {/* Spilled animated beads & sparkles around the brand name */}
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-visible">
              <span
                style={{
                  top: '4px',
                  left: '2px',
                  width: '7px',
                  height: '7px',
                  background: 'radial-gradient(circle at 30% 30%, #FFFFFF 0%, #C0848A 65%, #232024 100%)',
                  '--twinkle-duration': '3.4s',
                  '--twinkle-delay': '0s',
                } as React.CSSProperties}
                className="absolute rounded-full animate-bead-twinkle"
              />
              <span
                style={{
                  bottom: '6px',
                  left: '14%',
                  width: '6px',
                  height: '6px',
                  background: 'radial-gradient(circle at 30% 30%, #FFFFFF 0%, #D4AF37 65%, #6B4E16 100%)',
                  '--twinkle-duration': '4.0s',
                  '--twinkle-delay': '0.6s',
                } as React.CSSProperties}
                className="absolute rounded-full animate-bead-twinkle"
              />
              <span
                style={{
                  top: '2px',
                  left: '48%',
                  width: '6px',
                  height: '6px',
                  background: 'radial-gradient(circle at 30% 30%, #FFFFFF 0%, #9E5E66 65%, #232024 100%)',
                  '--twinkle-duration': '3.7s',
                  '--twinkle-delay': '1.2s',
                } as React.CSSProperties}
                className="absolute rounded-full animate-bead-twinkle"
              />
              <span
                style={{
                  bottom: '4px',
                  right: '8%',
                  width: '7px',
                  height: '7px',
                  background: 'radial-gradient(circle at 30% 30%, #FFFFFF 0%, #C0848A 65%, #232024 100%)',
                  '--twinkle-duration': '4.3s',
                  '--twinkle-delay': '1.7s',
                } as React.CSSProperties}
                className="hidden sm:block absolute rounded-full animate-bead-twinkle"
              />
              <svg
                viewBox="0 0 24 24"
                style={{ '--twinkle-duration': '2.9s', '--twinkle-delay': '0.3s' } as React.CSSProperties}
                className="absolute -top-0.5 left-[28%] w-3 h-3 text-[#D4AF37] animate-bead-twinkle"
                fill="currentColor"
              >
                <path d="M12 1L14.6 9.4L23 12L14.6 14.6L12 23L9.4 14.6L1 12L9.4 9.4L12 1Z" />
              </svg>
              <svg
                viewBox="0 0 24 24"
                style={{ '--twinkle-duration': '3.3s', '--twinkle-delay': '1.0s' } as React.CSSProperties}
                className="absolute top-1 right-0 w-3 h-3 text-[#C0848A] animate-bead-twinkle"
                fill="currentColor"
              >
                <path d="M12 1L14.6 9.4L23 12L14.6 14.6L12 23L9.4 14.6L1 12L9.4 9.4L12 1Z" />
              </svg>
              <svg
                viewBox="0 0 24 24"
                style={{ '--twinkle-duration': '3.6s', '--twinkle-delay': '1.9s' } as React.CSSProperties}
                className="hidden sm:block absolute bottom-1 right-[26%] w-2.5 h-2.5 text-[#D4AF37] animate-bead-twinkle"
                fill="currentColor"
              >
                <path d="M12 1L14.6 9.4L23 12L14.6 14.6L12 23L9.4 14.6L1 12L9.4 9.4L12 1Z" />
              </svg>
            </div>

            <div className="relative z-10 w-14 h-14 xs:w-16 xs:h-16 sm:w-20 sm:h-20 shrink-0 flex items-center justify-center">
              <img
                src="/logo.png?v=6"
                alt=""
                aria-hidden="true"
                className="w-full h-full object-contain drop-shadow-[0_2px_6px_rgba(35,32,36,0.08)] transition-transform duration-200 group-hover:scale-105"
              />
            </div>
            <div className="relative z-10 flex flex-col min-w-0 -ml-2 sm:-ml-3 pt-1.5">
              <span className="font-display font-normal text-[22px] xs:text-[26px] sm:text-[31px] md:text-[35px] tracking-tight text-[#232024] leading-none whitespace-nowrap">
                <span className="sr-only">{env.shopName.charAt(0)}</span>
                {env.shopName.slice(1)}
              </span>
              <span className="font-serif italic font-semibold text-[11px] xs:text-[12px] sm:text-[13.5px] text-[#9E5E66] tracking-wide leading-tight mt-0.5 truncate max-w-[175px] xs:max-w-[240px] sm:max-w-none">
                Each piece, made by hand.
              </span>
            </div>
          </Link>

          {/* Desktop Bold & Colorful Navigation Menu */}
          {isHome && (
            <nav
              aria-label="Storefront sections"
              className="hidden lg:flex items-center gap-2 ml-auto mr-3"
            >
              {navLinks.map((item) => {
                const isActive = activeSection === item.href;
                return (
                  <a
                    key={item.href}
                    href={item.href}
                    onClick={() => setActiveSection(item.href)}
                    aria-current={isActive ? 'true' : undefined}
                    className={
                      isActive
                        ? 'px-4 py-2 rounded-full bg-[#9E5E66] hover:bg-[#844A52] text-white text-[13px] font-sans font-bold uppercase tracking-[0.08em] shadow-2xs transition-all hover:-translate-y-[1px]'
                        : 'px-3.5 py-2 rounded-full text-[13px] font-sans font-bold uppercase tracking-[0.08em] text-[#232024] hover:bg-[#9E5E66]/15 hover:text-[#9E5E66] transition-colors'
                    }
                  >
                    {item.label}
                  </a>
                );
              })}
            </nav>
          )}

          {/* Right Actions: Vivid Green WhatsApp + Charcoal/Rose-Gold Bag */}
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 sm:px-4 sm:py-2 rounded-full bg-[#1F7A4D] hover:bg-[#258C59] text-white text-xs sm:text-[13px] font-sans font-bold tracking-wide shadow-xs transition-all hover:-translate-y-[1px] active:translate-y-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1F7A4D] shrink-0"
              aria-label="Chat with us on WhatsApp"
            >
              <MessageCircle className="w-4 h-4 fill-white/15 stroke-white stroke-[2]" aria-hidden="true" />
              <span className="hidden xs:inline font-sans">WhatsApp</span>
            </a>

            <button
              type="button"
              onClick={onOpenCart}
              className="relative w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-[#232024] hover:bg-[#353037] text-[#FBF5F4] border-2 border-[#C0848A] focus:outline-none focus-visible:ring-2 focus-visible:ring-gold transition-all hover:-translate-y-[1px] flex items-center justify-center shadow-xs shrink-0"
              aria-label={`Shopping bag with ${cartItemCount} items`}
            >
              <ShoppingBag className="w-4 h-4 stroke-[#FBF5F4] stroke-[2]" aria-hidden="true" />
              {cartItemCount > 0 && (
                <span
                  className="absolute -top-1.5 -right-1.5 bg-[#9E5E66] text-white border-2 border-[#F4EAE8] text-[10px] font-sans font-bold rounded-full min-w-[20px] h-[20px] px-1 flex items-center justify-center shadow-xs animate-in zoom-in-50 duration-150"
                  aria-hidden="true"
                >
                  {cartItemCount > 99 ? '99+' : cartItemCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Mobile Bold & Colorful Quick-Jump Menu Strip */}
        {isHome && (
          <nav
            aria-label="Mobile storefront sections"
            className="lg:hidden flex items-center justify-center gap-2 py-2 border-t border-[#C0848A]/30 overflow-x-auto no-scrollbar"
          >
            {navLinks.map((item) => {
              const isActive = activeSection === item.href;
              return (
                <a
                  key={item.href}
                  href={item.href}
                  onClick={() => setActiveSection(item.href)}
                  aria-current={isActive ? 'true' : undefined}
                  className={
                    isActive
                      ? 'px-3.5 py-1 rounded-full bg-[#9E5E66] text-white text-[11px] font-sans font-bold uppercase tracking-[0.08em] whitespace-nowrap shadow-2xs transition-colors'
                      : 'px-3 py-1 rounded-full bg-white/80 border border-[#C0848A]/45 text-[11px] font-sans font-bold uppercase tracking-[0.08em] text-[#232024] hover:text-[#9E5E66] whitespace-nowrap transition-colors'
                  }
                >
                  {item.label}
                </a>
              );
            })}
          </nav>
        )}
      </div>
    </header>
  );
};
