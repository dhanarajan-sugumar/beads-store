import React from 'react';
import type { ProductCategory } from '@/types/database';

export type FilterCategory = 'all' | ProductCategory | 'under150';

interface CategoryFilterProps {
  selectedCategory: FilterCategory;
  onSelectCategory: (category: FilterCategory) => void;
  counts: {
    all: number;
    necklace: number;
    bracelet: number;
    other: number;
    under150?: number;
  };
}

export const CategoryFilter: React.FC<CategoryFilterProps> = ({
  selectedCategory,
  onSelectCategory,
  counts,
}) => {
  const under150Count = counts.under150 ?? 0;
  const categories: Array<{ id: FilterCategory; label: string; count: number }> = [
    { id: 'all', label: 'All pieces', count: counts.all },
    { id: 'necklace', label: 'Necklaces', count: counts.necklace },
    { id: 'bracelet', label: 'Bracelets', count: counts.bracelet },
    ...(counts.other > 0 ? [{ id: 'other' as FilterCategory, label: 'Other', count: counts.other }] : []),
    ...(under150Count > 0 ? [{ id: 'under150' as FilterCategory, label: 'Under ₹150', count: under150Count }] : []),
  ];

  return (
    <nav
      aria-label="Product categories"
      className="sticky top-[74px] sm:top-[88px] z-20 bg-[#FBF5F4]/95 backdrop-blur-md -mx-4 px-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8 py-2.5 border-b border-[#E8D5D3] mb-4 sm:mb-6 transition-all"
    >
      <div className="flex items-center gap-2.5 sm:gap-3 overflow-x-auto pb-0.5 no-scrollbar sm:justify-center">
        {categories.map((cat) => {
          const isSelected = selectedCategory === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => onSelectCategory(cat.id)}
              aria-pressed={isSelected}
              className={`min-h-[40px] px-4 py-1.5 rounded-full border text-xs font-sans tracking-wide transition-colors whitespace-nowrap flex items-center gap-1.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-gold shrink-0 ${
                isSelected
                  ? 'bg-[#232024] border-[#C0848A] text-[#FBF5F4] font-semibold shadow-2xs'
                  : 'bg-white/85 border-[#C0848A]/60 text-[#232024] hover:bg-[#F4EAE8] font-medium'
              }`}
            >
              <span>{cat.label}</span>
              <span
                className={`text-[11px] font-sans ${
                  isSelected ? 'text-[#D8A3A8]' : 'text-[#6E6367]'
                }`}
              >
                ({cat.count})
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
