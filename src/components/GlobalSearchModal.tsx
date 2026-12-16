import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Clock,
  DownloadCloud,
  Film,
  Headphones,
  Layers,
  Music2,
  Podcast,
  Radio,
  Search,
  Tv,
  X,
} from 'lucide-react';
import {
  LiveTvChannel,
  MediaCollection,
  MediaItem,
  PodcastEpisode,
  PodcastFeed,
  RadioStation,
} from '../types/omnigrid';
import { getCleanMediaTitle, getTvSeriesName, isTvEpisode } from '../utils/format';

interface SearchResultEntry {
  id: string;
  scope: 'video' | 'music' | 'books' | 'live' | 'feeds';
  kindLabel: string;
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  onSelect: () => void;
}

type SearchScope = 'all' | 'video' | 'music' | 'books' | 'live' | 'feeds';

const RECENT_SEARCHES_KEY = 'omnigrid_recent_searches_v1';

function loadRecentSearches(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string').slice(0, 6) : [];
  } catch {
    return [];
  }
}

interface GlobalSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  cinemaItems: MediaItem[];
  shortsItems: MediaItem[];
  musicItems: MediaItem[];
  bookItems: MediaItem[];
  audiobookItems: MediaItem[];
  liveTvChannels: LiveTvChannel[];
  radioStations: RadioStation[];
  collections: MediaCollection[];
  podcastFeeds: PodcastFeed[];
  onPlayCinema: (item: MediaItem) => void;
  onPlayMusic: (item: MediaItem) => void;
  onOpenBook: (item: MediaItem) => void;
  onPlayLiveChannel: (ch: LiveTvChannel) => void;
  onPlayRadio: (st: RadioStation) => void;
  onPlayPodcast: (ep: PodcastEpisode, feed: PodcastFeed) => void;
  onOpenCollections: () => void;
  onSendToGrabber?: (queryOrUrl: string) => void;
}

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  isOpen,
  onClose,
  cinemaItems,
  shortsItems,
  musicItems,
  bookItems,
  audiobookItems,
  liveTvChannels,
  radioStations,
  collections,
  podcastFeeds,
  onPlayCinema,
  onPlayMusic,
  onOpenBook,
  onPlayLiveChannel,
  onPlayRadio,
  onPlayPodcast,
  onOpenCollections,
  onSendToGrabber,
}) => {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<SearchScope>('all');
  const [recentSearches, setRecentSearches] = useState<string[]>(loadRecentSearches);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setScope('all');
      setSelectedIndex(0);
      setRecentSearches(loadRecentSearches());
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [isOpen]);

  const recordSearchTerm = (term: string) => {
    const clean = term.trim();
    if (clean.length < 2) return;
    const next = [clean, ...recentSearches.filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 6);
    setRecentSearches(next);
    try {
      localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota
    }
  };

  const allMatchedResults = useMemo<SearchResultEntry[]>(() => {
    const q = query.trim().toLowerCase();
    const out: SearchResultEntry[] = [];
    const pushIfMatch = (entry: SearchResultEntry, haystack: string) => {
      if (!q || haystack.toLowerCase().includes(q)) out.push(entry);
    };

    for (const item of cinemaItems) {
      if (out.length >= 40) break;
      const cleanTitle = getCleanMediaTitle(item);
      const isTv = item.sourceLibrary === 'tv' || (item.sourceLibrary !== 'movies' && item.sourceLibrary !== 'youtube' && isTvEpisode(item));
      const tvSeries = isTv ? getTvSeriesName(item) : '';
      pushIfMatch(
        {
          id: `cin_${item.id}`,
          scope: 'video',
          kindLabel: item.sourceLibrary === 'youtube' ? 'YouTube' : isTv ? 'TV' : 'Movie',
          title: tvSeries && !cleanTitle.toLowerCase().includes(tvSeries.toLowerCase()) ? `${tvSeries} · ${cleanTitle}` : cleanTitle,
          subtitle: [item.year, item.genres?.slice(0, 2).join(', ')].filter(Boolean).join(' · ') || (item.artist || ''),
          icon: <Film size={15} className="text-blue-400" />,
          onSelect: () => {
            onPlayCinema(item);
            onClose();
          },
        },
        `${cleanTitle} ${tvSeries} ${item.title} ${(item.genres || []).join(' ')} ${item.year || ''} ${item.filename}`
      );
    }

    for (const item of musicItems) {
      if (out.length >= 60) break;
      pushIfMatch(
        {
          id: `mus_${item.id}`,
          scope: 'music',
          kindLabel: 'Music',
          title: item.title,
          subtitle: [item.artist, item.album].filter(Boolean).join(' · ') || 'Audio Track',
          icon: <Music2 size={15} className="text-cyan-400" />,
          onSelect: () => {
            onPlayMusic(item);
            onClose();
          },
        },
        `${item.title} ${item.artist || ''} ${item.album || ''}`
      );
    }

    for (const item of bookItems) {
      if (out.length >= 75) break;
      pushIfMatch(
        {
          id: `bk_${item.id}`,
          scope: 'books',
          kindLabel: item.extension.toUpperCase().replace('.', ''),
          title: item.title,
          subtitle: item.artist || item.filename,
          icon: <BookOpen size={15} className="text-amber-400" />,
          onSelect: () => {
            onOpenBook(item);
            onClose();
          },
        },
        `${item.title} ${item.artist || ''} ${item.filename}`
      );
    }

    for (const item of audiobookItems) {
      if (out.length >= 85) break;
      pushIfMatch(
        {
          id: `ab_${item.id}`,
          scope: 'books',
          kindLabel: 'Audiobook',
          title: item.title,
          subtitle: item.artist || item.album || 'Audiobook',
          icon: <Headphones size={15} className="text-violet-400" />,
          onSelect: () => {
            onPlayMusic(item);
            onClose();
          },
        },
        `${item.title} ${item.artist || ''}`
      );
    }

    for (const ch of liveTvChannels) {
      if (out.length >= 95) break;
      pushIfMatch(
        {
          id: `tv_${ch.id}`,
          scope: 'live',
          kindLabel: 'Live TV',
          title: ch.name,
          subtitle: ch.group || 'Live Broadcast',
          icon: <Tv size={15} className="text-emerald-400" />,
          onSelect: () => {
            onPlayLiveChannel(ch);
            onClose();
          },
        },
        `${ch.name} ${ch.group || ''}`
      );
    }

    for (const st of radioStations) {
      if (out.length >= 105) break;
      pushIfMatch(
        {
          id: `rad_${st.id}`,
          scope: 'live',
          kindLabel: 'Radio',
          title: st.name,
          subtitle: st.tags || st.country || 'Live Stream',
          icon: <Radio size={15} className="text-rose-400" />,
          onSelect: () => {
            onPlayRadio(st);
            onClose();
          },
        },
        `${st.name} ${st.tags || ''}`
      );
    }

    for (const feed of podcastFeeds) {
      for (const ep of feed.episodes.slice(0, 6)) {
        if (out.length >= 115) break;
        pushIfMatch(
          {
            id: `pod_${feed.id}_${ep.id}`,
            scope: 'feeds',
            kindLabel: 'Podcast',
            title: ep.title,
            subtitle: feed.title,
            icon: <Podcast size={15} className="text-pink-400" />,
            onSelect: () => {
              onPlayPodcast(ep, feed);
              onClose();
            },
          },
          `${ep.title} ${feed.title}`
        );
      }
    }

    for (const col of collections) {
      if (out.length >= 120) break;
      pushIfMatch(
        {
          id: `col_${col.id}`,
          scope: 'feeds',
          kindLabel: 'Collection',
          title: col.name,
          subtitle: col.description || `${col.itemIds.length} items`,
          icon: <Layers size={15} className="text-indigo-400" />,
          onSelect: () => {
            onOpenCollections();
            onClose();
          },
        },
        `${col.name} ${col.description || ''}`
      );
    }

    for (const s of shortsItems.slice(0, 20)) {
      if (out.length >= 125) break;
      const cleanTitle = getCleanMediaTitle(s);
      pushIfMatch(
        {
          id: `sht_${s.id}`,
          scope: 'feeds',
          kindLabel: s.mediaType === 'image' ? 'Photo' : 'Short',
          title: cleanTitle,
          subtitle: s.creatorHandle || s.artist || 'Gallery',
          icon: <Film size={15} className="text-fuchsia-400" />,
          onSelect: () => {
            onPlayCinema(s);
            onClose();
          },
        },
        `${cleanTitle} ${s.title} ${s.creatorHandle || ''} ${s.artist || ''} ${s.filename}`
      );
    }

    return out;
  }, [
    query,
    cinemaItems,
    musicItems,
    bookItems,
    audiobookItems,
    liveTvChannels,
    radioStations,
    podcastFeeds,
    collections,
    shortsItems,
    onPlayCinema,
    onPlayMusic,
    onOpenBook,
    onPlayLiveChannel,
    onPlayRadio,
    onPlayPodcast,
    onOpenCollections,
    onClose,
  ]);

  const scopeCounts = useMemo(() => {
    const counts: Record<SearchScope, number> = {
      all: allMatchedResults.length,
      video: 0,
      music: 0,
      books: 0,
      live: 0,
      feeds: 0,
    };
    for (const item of allMatchedResults) {
      counts[item.scope] += 1;
    }
    return counts;
  }, [allMatchedResults]);

  const results = useMemo(() => {
    const scoped = scope === 'all' ? allMatchedResults : allMatchedResults.filter((r) => r.scope === scope);
    return scoped.slice(0, 24);
  }, [allMatchedResults, scope]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, scope]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((i) => Math.min(Math.max(0, results.length - 1), i + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter' && results[selectedIndex]) {
        e.preventDefault();
        recordSearchTerm(query);
        results[selectedIndex].onSelect();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, results, selectedIndex, onClose, query]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/75 px-2.5 pt-[max(1rem,env(safe-area-inset-top))] backdrop-blur-md sm:px-4 sm:pt-16"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Global OmniGrid Search"
    >
      <div
        className="flex max-h-[85dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#1E293B] bg-[#0B0F17] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-[#1E293B] px-4 py-3.5">
          <Search size={18} className="text-[#64748B]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to movie, show, song, podcast, book, channel, or collection..."
            className="flex-1 bg-transparent text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none"
          />
          <kbd className="rounded border border-[#1E293B] bg-[#121824] px-1.5 py-0.5 text-[10px] font-mono text-[#94A3B8]">
            ESC
          </kbd>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-[#94A3B8] hover:bg-[#1E293B] hover:text-[#F1F5F9]"
          >
            <X size={16} />
          </button>
        </div>

        {/* Category Scope Filter Strip */}
        <div className="flex max-w-full items-center gap-1 overflow-x-auto no-scrollbar border-b border-[#1E293B] bg-[#090D15] px-3 py-2 sm:flex-wrap">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'video', label: 'Movies & TV' },
              { id: 'music', label: 'Music' },
              { id: 'books', label: 'Books' },
              { id: 'live', label: 'Live TV & Radio' },
              { id: 'feeds', label: 'Podcasts & Shorts' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setScope(t.id)}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                scope === t.id
                  ? 'bg-[#2563EB] text-white'
                  : 'text-[#94A3B8] hover:bg-[#121824] hover:text-[#F1F5F9]'
              }`}
            >
              {t.label} ({scopeCounts[t.id]})
            </button>
          ))}
        </div>

        {/* Recent Searches Strip */}
        {!query.trim() && recentSearches.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E293B] bg-[#0B0F17] px-4 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                <Clock size={11} /> Recent:
              </span>
              {recentSearches.map((term) => (
                <button
                  key={term}
                  type="button"
                  onClick={() => setQuery(term)}
                  className="rounded-md border border-[#1E293B] bg-[#121824] px-2 py-0.5 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] hover:text-white"
                >
                  {term}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                setRecentSearches([]);
                try {
                  localStorage.removeItem(RECENT_SEARCHES_KEY);
                } catch {
                  // ignore
                }
              }}
              className="text-[10px] text-[#64748B] hover:text-rose-400"
            >
              Clear
            </button>
          </div>
        )}

        <div className="max-h-[58vh] overflow-y-auto p-2">
          {results.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-10 text-center">
              <p className="text-sm text-[#64748B]">
                No matching media, channels, or collections found.
              </p>
              {onSendToGrabber && query.trim().length >= 2 && (
                <button
                  type="button"
                  onClick={() => {
                    const clean = query.trim();
                    recordSearchTerm(clean);
                    onClose();
                    onSendToGrabber(clean);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#06B6D4]/50 bg-[#06B6D4]/15 px-3.5 py-2 text-xs font-semibold text-[#67E8F9] hover:bg-[#06B6D4]/25 whitespace-nowrap"
                >
                  <DownloadCloud size={14} />
                  Grab "{query.trim()}" in Remote Grab
                </button>
              )}
            </div>
          ) : (
            results.map((r, idx) => (
              <button
                key={r.id}
                type="button"
                onClick={() => {
                  recordSearchTerm(query);
                  r.onSelect();
                }}
                onMouseEnter={() => setSelectedIndex(idx)}
                className={`flex w-full items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-left transition-colors ${
                  idx === selectedIndex ? 'bg-[#2563EB]/20 text-white' : 'hover:bg-[#121824]'
                }`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#121824]">
                    {r.icon}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-[#F1F5F9]">{r.title}</p>
                    <p className="truncate text-xs text-[#64748B]">{r.subtitle}</p>
                  </div>
                </div>
                <span className="shrink-0 rounded-md border border-[#1E293B] bg-[#121824] px-2 py-0.5 text-[10px] font-medium text-[#94A3B8]">
                  {r.kindLabel}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
