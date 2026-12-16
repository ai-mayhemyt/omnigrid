import React, { useMemo, useState } from 'react';
import { Dices, Play, Search, Sparkles, X } from 'lucide-react';
import { MediaItem, PlaybackProgress } from '../types/omnigrid';
import { MediaArtwork } from './MediaArtwork';

interface WatchRouletteModalProps {
  isOpen: boolean;
  items: MediaItem[];
  progressMap: Record<string, PlaybackProgress>;
  onClose: () => void;
  onPlay: (item: MediaItem) => void;
}

export const WatchRouletteModal: React.FC<WatchRouletteModalProps> = ({
  isOpen,
  items,
  progressMap,
  onClose,
  onPlay,
}) => {
  const [kindFilter, setKindFilter] = useState<'all' | 'movie' | 'tv' | 'anime'>('all');
  const [genreFilter, setGenreFilter] = useState('all');
  const [decadeFilter, setDecadeFilter] = useState<'all' | '2020s' | '2010s' | '2000s' | 'classic'>('all');
  const [keyword, setKeyword] = useState('');
  const [unwatchedOnly, setUnwatchedOnly] = useState(true);
  const [maxMinutes, setMaxMinutes] = useState<number>(0);
  const [minRating, setMinRating] = useState<number>(0);
  const [avoidRepeats, setAvoidRepeats] = useState(true);
  const [picked, setPicked] = useState<MediaItem | null>(null);
  const [recentSpins, setRecentSpins] = useState<MediaItem[]>([]);
  const [spinning, setSpinning] = useState(false);

  const genres = useMemo(() => {
    const s = new Set<string>();
    items.forEach((i) => (i.genres || []).forEach((g) => s.add(g)));
    return Array.from(s).sort().slice(0, 24);
  }, [items]);

  const pool = useMemo(() => {
    return items.filter((i) => {
      if (i.kind !== 'cinema') return false;
      const isAnime =
        (i.genres || []).some((g) => g.toLowerCase().includes('anime')) ||
        i.relativePath.toLowerCase().includes('anime');
      const isTv =
        i.sourceLibrary === 'tv' ||
        /s\d{1,2}e\d{1,3}|\d{1,2}x\d{2}/i.test(i.filename || i.relativePath || '');
      if (kindFilter === 'movie' && (isTv || isAnime)) return false;
      if (kindFilter === 'tv' && !isTv) return false;
      if (kindFilter === 'anime' && !isAnime) return false;
      if (genreFilter !== 'all' && !(i.genres || []).includes(genreFilter)) return false;
      if (decadeFilter !== 'all') {
        const y = Number(i.year || 0);
        if (!y) return false;
        if (decadeFilter === '2020s' && y < 2020) return false;
        if (decadeFilter === '2010s' && (y < 2010 || y > 2019)) return false;
        if (decadeFilter === '2000s' && (y < 2000 || y > 2009)) return false;
        if (decadeFilter === 'classic' && y >= 2000) return false;
      }
      if (keyword.trim()) {
        const q = keyword.trim().toLowerCase();
        const hay = `${i.title} ${i.description || ''} ${(i.cast || []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (unwatchedOnly) {
        const prog = progressMap[i.id];
        if (prog && prog.durationSec > 0 && prog.positionSec / prog.durationSec >= 0.85) {
          return false;
        }
      }
      if (maxMinutes > 0 && i.runtimeMin && i.runtimeMin > maxMinutes) return false;
      if (minRating > 0) {
        const numericRating = parseFloat(String(i.rating || '0')) || 0;
        if (numericRating < minRating) return false;
      }
      return true;
    });
  }, [items, kindFilter, genreFilter, decadeFilter, keyword, unwatchedOnly, maxMinutes, minRating, progressMap]);

  if (!isOpen) return null;

  const spin = () => {
    if (pool.length === 0) return;
    const recentIds = new Set(recentSpins.map((s) => s.id));
    const filteredPool =
      avoidRepeats && pool.some((item) => !recentIds.has(item.id))
        ? pool.filter((item) => !recentIds.has(item.id))
        : pool;

    setSpinning(true);
    let ticks = 0;
    const timer = window.setInterval(() => {
      ticks++;
      const candidate = filteredPool[Math.floor(Math.random() * filteredPool.length)];
      setPicked(candidate);
      if (ticks >= 10) {
        window.clearInterval(timer);
        setSpinning(false);
        setRecentSpins((prev) => [candidate, ...prev.filter((p) => p.id !== candidate.id)].slice(0, 5));
      }
    }, 80);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md">
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-[#1E293B] bg-[#0B0F18] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#1E293B] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Dices size={18} className="text-[#A78BFA]" />
            <div>
              <h2 className="font-display text-base font-bold text-white">
                "What Should We Watch?" Roulette
              </h2>
              <p className="text-[11px] text-[#94A3B8]">
                {pool.length} matching titles ready in your library
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#1E293B] bg-[#111622] p-2 text-[#94A3B8] hover:text-white"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <select
              value={kindFilter}
              onChange={(e) => setKindFilter(e.target.value as typeof kindFilter)}
              className="h-9 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-white"
            >
              <option value="all">Movies + Shows + Anime</option>
              <option value="movie">Movies Only</option>
              <option value="tv">TV Episodes Only</option>
              <option value="anime">Anime Only</option>
            </select>
            <select
              value={genreFilter}
              onChange={(e) => setGenreFilter(e.target.value)}
              className="h-9 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-white"
            >
              <option value="all">Any Genre</option>
              {genres.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
            <select
              value={maxMinutes}
              onChange={(e) => setMaxMinutes(Number(e.target.value))}
              className="h-9 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-white"
            >
              <option value={0}>Any Runtime</option>
              <option value={45}>Under 45 min</option>
              <option value={100}>Under 100 min</option>
              <option value={130}>Under 130 min</option>
            </select>
            <select
              value={decadeFilter}
              onChange={(e) => setDecadeFilter(e.target.value as typeof decadeFilter)}
              className="h-9 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-white"
            >
              <option value="all">Any Release Era</option>
              <option value="2020s">2020s (New)</option>
              <option value="2010s">2010s</option>
              <option value="2000s">2000s</option>
              <option value="classic">Classic (&lt;2000)</option>
            </select>
            <select
              value={minRating}
              onChange={(e) => setMinRating(Number(e.target.value))}
              aria-label="Minimum rating filter"
              className="h-9 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-white"
            >
              <option value={0}>Any Rating</option>
              <option value={6}>6.0+ Rating</option>
              <option value={7}>7.0+ Rating</option>
              <option value={8}>8.0+ Rating</option>
            </select>
            <div className="relative col-span-2">
              <Search size={12} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[#64748B]" />
              <input
                type="text"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="Actor or keyword..."
                aria-label="Filter roulette by keyword"
                className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#111622] pl-7 pr-2.5 text-xs text-white placeholder:text-[#64748B]"
              />
            </div>
            <label className="flex items-center gap-2 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-2 text-xs text-[#CBD5E1]">
              <input
                type="checkbox"
                checked={unwatchedOnly}
                onChange={(e) => setUnwatchedOnly(e.target.checked)}
                className="accent-[#A78BFA]"
              />
              Unwatched only
            </label>
            <label className="flex items-center gap-2 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-2 text-xs text-[#CBD5E1]">
              <input
                type="checkbox"
                checked={avoidRepeats}
                onChange={(e) => setAvoidRepeats(e.target.checked)}
                className="accent-[#A78BFA]"
              />
              Skip recent spins
            </label>
          </div>

          <button
            type="button"
            disabled={pool.length === 0 || spinning}
            onClick={spin}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#7C3AED] to-[#2563EB] py-3 text-sm font-bold text-white shadow-lg hover:opacity-95 disabled:opacity-40"
          >
            <Sparkles size={16} className={spinning ? 'animate-spin' : ''} />
            {spinning ? 'Spinning...' : picked ? 'Spin Again' : 'Pick Something Tonight'}
          </button>

          {picked && (
            <div className="flex items-center gap-4 rounded-xl border border-[#A78BFA]/40 bg-[#111622] p-3.5">
              <MediaArtwork
                src={picked.artworkUrl}
                alt={picked.title}
                kind={picked.kind}
                aspectClass="aspect-[2/3]"
                className="h-24 w-16 shrink-0 rounded-lg"
                iconSize={20}
              />
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#C4B5FD]">
                  Tonight&apos;s Pick
                </p>
                <p className="truncate font-display text-sm font-bold text-white">{picked.title}</p>
                <p className="mt-0.5 font-mono-data text-[11px] text-[#94A3B8] tabular-nums">
                  {[
                    picked.year || picked.kind,
                    picked.runtimeMin ? `${picked.runtimeMin}m` : picked.sourceLibrary,
                    picked.rating ? `★ ${picked.rating}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    onPlay(picked);
                    onClose();
                  }}
                  className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
                >
                  <Play size={13} fill="currentColor" /> Play Now
                </button>
              </div>
            </div>
          )}

          {recentSpins.length > 1 && (
            <div className="space-y-1.5 pt-1">
              <p className="text-[11px] font-semibold text-[#94A3B8]">Recent Spins</p>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {recentSpins.map((spinItem) => (
                  <button
                    key={spinItem.id}
                    type="button"
                    onClick={() => setPicked(spinItem)}
                    className={`shrink-0 rounded-lg border px-2.5 py-1.5 text-left text-[11px] transition-colors max-w-[140px] ${
                      picked?.id === spinItem.id
                        ? 'border-[#A78BFA] bg-[#A78BFA]/15 text-white'
                        : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1] hover:border-[#334155]'
                    }`}
                  >
                    <p className="truncate font-medium">{spinItem.title}</p>
                    <p className="font-mono-data text-[10px] text-[#64748B]">
                      {spinItem.year || spinItem.sourceLibrary}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
