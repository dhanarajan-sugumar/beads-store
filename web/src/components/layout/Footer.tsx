import React from 'react';
import { Link } from 'react-router-dom';
import { env } from '@/config/env';

export const Footer: React.FC = () => {
  const currentYear = new Date().getFullYear();

  return (
    <footer className="bg-[#232024] text-[#F4EAE8] mt-auto border-t border-[#353037] py-7">
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-3 text-center sm:text-left">
        <div>
          <p className="font-display text-base text-[#FBF5F4]">{env.shopName}</p>
          <p className="text-xs text-[#F4EAE8]/75 font-sans mt-0.5">
            Handmade bead necklaces &amp; bracelets • Strung one bead at a time
          </p>
        </div>

        <div className="flex items-center gap-4 text-xs font-sans text-[#F4EAE8]/80">
          <span>© {currentYear} {env.shopName}</span>
          <span aria-hidden="true" className="text-[#C0848A]/70">•</span>
          <Link
            to="/admin"
            className="hover:text-[#D8A3A8] transition-colors underline-offset-4 hover:underline"
          >
            Admin
          </Link>
        </div>
      </div>
    </footer>
  );
};
