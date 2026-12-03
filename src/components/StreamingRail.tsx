import React, { useRef } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface StreamingRailProps {
  title: string;
  subtitle?: string;
  actionLabel?: string;
  onAction?: () => void;
  children: React.ReactNode;
}

export const StreamingRail: React.FC<StreamingRailProps> = ({
  title,
  subtitle,
  actionLabel,
  onAction,
  children,
}) => {
  const scrollerRef = useRef<HTMLDivElement | null>(null);

  const scrollByAmount = (direction: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el) return;
    const distance = Math.max(320, el.clientWidth * 0.78);
    el.scrollBy({ left: direction * distance, behavior: 'smooth' });
  };

  return (
    <section className="group/rail space-y-3">
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-0">
          <h2 className="font-display text-lg font-semibold tracking-tight text-[#F1F5F9] md:text-xl">
            {title}
          </h2>
          {subtitle && (
            <p className="mt-0.5 text-xs text-[#94A3B8]">{subtitle}</p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {actionLabel && onAction && (
            <button
              type="button"
              onClick={onAction}
              className="mr-1 text-xs font-medium text-[#94A3B8] transition-colors hover:text-[#F1F5F9] whitespace-nowrap shrink-0"
            >
              {actionLabel}
            </button>
          )}
          <div className="hidden items-center gap-1 sm:flex">
            <button
              type="button"
              onClick={() => scrollByAmount(-1)}
              aria-label={`Scroll ${title} left`}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-[#1E293B] bg-[#111622]/90 text-[#94A3B8] transition-colors hover:border-[#334155] hover:text-white"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              onClick={() => scrollByAmount(1)}
              aria-label={`Scroll ${title} right`}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-[#1E293B] bg-[#111622]/90 text-[#94A3B8] transition-colors hover:border-[#334155] hover:text-white"
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
      </div>

      <div
        ref={scrollerRef}
        className="no-scrollbar flex gap-4 overflow-x-auto scroll-smooth pb-2"
      >
        {children}
      </div>
    </section>
  );
};
