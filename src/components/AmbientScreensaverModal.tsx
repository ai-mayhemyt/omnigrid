import React, { useEffect, useMemo, useState } from 'react';
import { Disc3, Sparkles, X } from 'lucide-react';
import { MediaItem } from '../types/omnigrid';

interface AmbientScreensaverModalProps {
  isOpen: boolean;
  items: MediaItem[];
  nowPlayingTitle?: string;
  onClose: () => void;
}

export const AmbientScreensaverModal: React.FC<AmbientScreensaverModalProps> = ({
  isOpen,
  items,
  nowPlayingTitle,
  onClose,
}) => {
  const slides = useMemo(
    () =>
      items
        .filter(
          (i) =>
            i.backdropUrl ||
            i.artworkUrl ||
            (i.sourceLibrary === 'gallery' && i.mediaType === 'image' && i.streamUrl)
        )
        .slice(0, 40)
        .map((i) => ({
          id: i.id,
          title: i.title,
          subtitle: i.year || i.artist || i.sourceLibrary,
          img: i.backdropUrl || i.artworkUrl || i.streamUrl,
        })),
    [items]
  );

  const [idx, setIdx] = useState(0);
  const [clock, setClock] = useState(() => new Date());

  useEffect(() => {
    if (!isOpen) return;
    const tClock = window.setInterval(() => setClock(new Date()), 15000);
    const tSlide = window.setInterval(() => {
      setIdx((prev) => (slides.length ? (prev + 1) % slides.length : 0));
    }, 9000);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === ' ') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearInterval(tClock);
      window.clearInterval(tSlide);
      window.removeEventListener('keydown', onKey);
    };
  }, [isOpen, slides.length, onClose]);

  if (!isOpen) return null;

  const current = slides[idx % Math.max(1, slides.length)];

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[70] flex cursor-pointer flex-col justify-between overflow-hidden bg-black p-8 sm:p-12 select-none"
    >
      {current?.img && (
        <img
          src={current.img}
          alt=""
          className="absolute inset-0 h-full w-full object-cover opacity-55 transition-opacity duration-1000"
        />
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/35 to-black/60" />

      <div className="relative flex items-center justify-between">
        <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-black/50 px-3.5 py-1.5 text-xs text-[#E2E8F0] backdrop-blur-md">
          <Sparkles size={13} className="text-[#38BDF8]" /> OmniGrid Ambient Frame · Tap anywhere to wake
        </span>
        <button
          type="button"
          onClick={onClose}
          className="rounded-full border border-white/15 bg-black/50 p-2 text-white/80 hover:text-white"
        >
          <X size={16} />
        </button>
      </div>

      <div className="relative flex flex-wrap items-end justify-between gap-6">
        <div>
          <p className="font-display text-5xl sm:text-7xl font-bold tracking-tight text-white drop-shadow-xl">
            {clock.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </p>
          <p className="mt-1 text-sm text-[#CBD5E1]">
            {clock.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}
          </p>
          {nowPlayingTitle && (
            <div className="mt-4 inline-flex items-center gap-2 rounded-full border border-[#06B6D4]/40 bg-[#06B6D4]/15 px-3.5 py-1.5 text-xs font-medium text-[#67E8F9] backdrop-blur-md">
              <Disc3 size={14} className="animate-spin" /> Now Playing: {nowPlayingTitle}
            </div>
          )}
        </div>

        {current && (
          <div className="text-right">
            <p className="font-display text-lg font-bold text-white drop-shadow">{current.title}</p>
            <p className="text-xs text-[#94A3B8]">{current.subtitle}</p>
          </div>
        )}
      </div>
    </div>
  );
};
