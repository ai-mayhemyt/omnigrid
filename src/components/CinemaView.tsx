import React, { useEffect, useMemo, useState } from 'react';
import {
  Edit3,
  Film,
  FolderOpen,
  Info,
  Play,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
} from 'lucide-react';
import { MediaItem, PlaybackProgress } from '../types/omnigrid';
import {
  formatBytes,
  formatDuration,
  groupCinemaByFolder,
  isYouTubeItem,
} from '../utils/format';
import { MediaArtwork } from './MediaArtwork';
import { StreamingRail } from './StreamingRail';

interface CinemaViewProps {
  mode?: 'movies' | 'tv' | 'all';
  items: MediaItem[];
  progressMap: Record<string, PlaybackProgress>;
  isRefreshingMetadata?: boolean;
  hoverPreviews?: boolean;
  onSelectVideo: (item: MediaItem) => void;
  onQuickPlay?: (item: MediaItem) => void;
  onEditMetadata?: (item: MediaItem) => void;
  onOpenLocalFiles: () => void;
  onGoToSettings: () => void;
  onRefreshMetadata?: () => void;
}

export const CinemaView: React.FC<CinemaViewProps> = ({
  mode = 'all',
  items,
  progressMap,
  isRefreshingMetadata = false,
  hoverPreviews = true,
  onSelectVideo,
  onQuickPlay,
  onEditMetadata,
  onOpenLocalFiles,
  onGoToSettings,
  onRefreshMetadata,
}) => {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] = useState<'library' | 'suggestions'>('library');
  const [viewMode, setViewMode] = useState<'rails' | 'grid'>(mode === 'movies' ? 'grid' : 'rails');
  const [thumbLayout, setThumbLayout] = useState<'poster' | 'landscape'>(
    mode === 'movies' ? 'poster' : 'landscape'
  );
  const [logoFailed, setLogoFailed] = useState(false);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.title.toLowerCase().includes(q) ||
        i.relativePath.toLowerCase().includes(q) ||
        i.filename.toLowerCase().includes(q) ||
        (i.genres || []).some((g) => g.toLowerCase().includes(q))
    );
  }, [items, search]);

  const folderGroups = useMemo(() => groupCinemaByFolder(filteredItems), [filteredItems]);
  const spotlightItem =
    filteredItems.find((i) => Boolean(i.logoUrl || i.backdropUrl || i.artworkUrl)) ||
    filteredItems[0] ||
    items[0] ||
    null;

  useEffect(() => {
    setLogoFailed(false);
  }, [spotlightItem?.id]);

  // Suggestions derivations
  const continueWatchingItems = useMemo(
    () =>
      items
        .filter((i) => (progressMap[i.id]?.positionSec || 0) > 5)
        .sort((a, b) => (progressMap[b.id]?.updatedAt || 0) - (progressMap[a.id]?.updatedAt || 0))
        .slice(0, 12),
    [items, progressMap]
  );

  const recentlyAddedItems = useMemo(
    () =>
      [...items]
        .sort((a, b) => (Date.parse(b.modifiedAt) || 0) - (Date.parse(a.modifiedAt) || 0))
        .slice(0, 14),
    [items]
  );

  const topRatedItems = useMemo(
    () =>
      [...items]
        .filter((i) => i.rating || i.artworkUrl)
        .sort((a, b) => (parseFloat(b.rating || '0') || 0) - (parseFloat(a.rating || '0') || 0))
        .slice(0, 14),
    [items]
  );

  const genreCollections = useMemo(() => {
    const map = new Map<string, MediaItem[]>();
    for (const item of items) {
      for (const g of item.genres || []) {
        const list = map.get(g) || [];
        list.push(item);
        map.set(g, list);
      }
    }
    return Array.from(map.entries())
      .filter(([, list]) => list.length >= 1)
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 4);
  }, [items]);

  const featuredLogoShowcase = useMemo(
    () =>
      [...items]
        .filter((i) => i.logoUrl || i.backdropUrl || i.artworkUrl)
        .sort((a, b) => {
          const aScore = (a.logoUrl ? 6 : 0) + (a.backdropUrl ? 3 : 0) + (parseFloat(a.rating || '0') || 0);
          const bScore = (b.logoUrl ? 6 : 0) + (b.backdropUrl ? 3 : 0) + (parseFloat(b.rating || '0') || 0);
          return bScore - aScore;
        })
        .slice(0, 10),
    [items]
  );

  const renderVideoCard = (
    item: MediaItem,
    widthClass = 'w-full',
    forceLandscape = false
  ) => {
    const prog = progressMap[item.id];
    const pct =
      prog && prog.durationSec > 0
        ? Math.min(100, Math.round((prog.positionSec / prog.durationSec) * 100))
        : 0;
    const isYt = isYouTubeItem(item);
    const useLandscape = forceLandscape || isYt || thumbLayout === 'landscape';
    const aspectClass = useLandscape ? 'aspect-video' : 'aspect-[2/3]';
    const cardImage = useLandscape ? item.backdropUrl || item.artworkUrl : item.artworkUrl;

    const showHoverTeaser = hoverPreviews && hoveredId === item.id && !item.isLocal && item.streamUrl.startsWith('/api/server/');

    return (
      <div
        key={item.id}
        onMouseEnter={() => hoverPreviews && setHoveredId(item.id)}
        onMouseLeave={() => setHoveredId((prev) => (prev === item.id ? null : prev))}
        className={`group relative ${widthClass} shrink-0 text-left`}
      >
        <button
          type="button"
          onClick={() => onSelectVideo(item)}
          className="w-full text-left"
        >
          <div className="relative overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
            <MediaArtwork
              src={cardImage}
              alt={item.title}
              kind="cinema"
              aspectClass={aspectClass}
              className="transition-transform duration-300 group-hover:scale-105"
            />
            {showHoverTeaser && (
              <video
                src={`/api/server/media/preview-clip?id=${encodeURIComponent(item.id)}`}
                autoPlay
                muted
                loop
                playsInline
                className="pointer-events-none absolute inset-0 h-full w-full object-cover"
              />
            )}
            {useLandscape && item.logoUrl && (
              <>
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/85 via-black/35 to-transparent" />
                <img
                  src={item.logoUrl}
                  alt=""
                  referrerPolicy="no-referrer"
                  className="pointer-events-none absolute bottom-2.5 left-3 max-h-10 max-w-[72%] object-contain object-left drop-shadow-xl"
                />
              </>
            )}
            <div className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/35">
              <div className="flex h-11 w-11 scale-90 items-center justify-center rounded-full bg-white/90 text-[#0A0D14] opacity-0 shadow-xl transition-all group-hover:scale-100 group-hover:opacity-100">
                <Info size={18} />
              </div>
            </div>
            {pct > 0 && (
              <div className="absolute right-0 bottom-0 left-0 h-1 bg-black/60">
                <div className="h-full bg-[#2563EB]" style={{ width: `${pct}%` }} />
              </div>
            )}
          </div>
          <p className="mt-2 truncate text-sm font-medium text-[#F1F5F9] group-hover:text-white">
            {item.title}
          </p>
          <p className="font-mono-data truncate text-xs text-[#94A3B8]">
            {[
              item.year ? String(item.year) : null,
              item.rating ? `★ ${item.rating}` : null,
              item.extension.replace('.', '').toUpperCase(),
              formatBytes(item.sizeBytes),
              prog && prog.positionSec > 5 ? formatDuration(prog.positionSec) : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </button>

        <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5 opacity-90 transition-opacity sm:opacity-0 sm:group-hover:opacity-100">
          {onEditMetadata && (
            <button
              type="button"
              aria-label={`Edit metadata for ${item.title}`}
              title="Edit Metadata"
              onClick={(e) => {
                e.stopPropagation();
                onEditMetadata(item);
              }}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-black/75 text-[#CBD5E1] shadow-lg backdrop-blur-md hover:bg-[#1E293B] hover:text-white"
            >
              <Edit3 size={13} />
            </button>
          )}
          {onQuickPlay && (
            <button
              type="button"
              aria-label={`Quick play ${item.title}`}
              onClick={(e) => {
                e.stopPropagation();
                onQuickPlay(item);
              }}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#2563EB] text-white shadow-lg hover:bg-[#1D4ED8]"
            >
              <Play size={14} fill="currentColor" />
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-8 pb-10">
      {/* Cinema Spotlight Banner with Netflix-style Logo Support */}
      {spotlightItem && (
        <section className="relative overflow-hidden rounded-2xl border border-[#1E293B] bg-[#07090F]">
          <div className="relative min-h-[280px] md:min-h-[340px]">
            <img
              src={
                spotlightItem.backdropUrl ||
                spotlightItem.artworkUrl ||
                '/src/assets/images/cinema_backdrop_obsidian_1796330621296.jpg'
              }
              alt={spotlightItem.title}
              referrerPolicy="no-referrer"
              className="absolute inset-0 h-full w-full object-cover opacity-50"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-[#0A0D14] via-[#0A0D14]/85 to-transparent" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0A0D14] via-transparent to-transparent" />
            <div className="relative z-10 flex min-h-[280px] flex-col justify-end p-6 md:min-h-[340px] md:p-8 lg:max-w-2xl">
              <p className="font-mono-data text-xs text-[#38BDF8]">
                {[
                  'Featured Screening',
                  spotlightItem.year ? String(spotlightItem.year) : null,
                  spotlightItem.runtimeMin ? `${spotlightItem.runtimeMin}m` : null,
                  spotlightItem.rating ? `★ ${spotlightItem.rating}` : null,
                  spotlightItem.genres?.slice(0, 2).join(', ') || null,
                  spotlightItem.extension.replace('.', '').toUpperCase(),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>

              {spotlightItem.logoUrl && !logoFailed ? (
                <img
                  src={spotlightItem.logoUrl}
                  alt={spotlightItem.title}
                  referrerPolicy="no-referrer"
                  onError={() => setLogoFailed(true)}
                  className="mt-3 max-h-20 w-auto max-w-sm object-contain object-left drop-shadow-2xl md:max-h-24"
                />
              ) : (
                <h1
                  className="font-display mt-2 text-2xl font-extrabold text-white md:text-4xl"
                  style={{ textWrap: 'balance' }}
                >
                  {spotlightItem.title}
                </h1>
              )}

              {spotlightItem.description ? (
                <p className="mt-3 line-clamp-2 text-xs leading-relaxed text-[#CBD5E1] md:text-sm">
                  {spotlightItem.description}
                </p>
              ) : (
                <p className="mt-2 truncate text-xs text-[#94A3B8]">
                  {spotlightItem.relativePath}
                </p>
              )}

              <div className="mt-5 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => (onQuickPlay ? onQuickPlay(spotlightItem) : onSelectVideo(spotlightItem))}
                  className="inline-flex items-center gap-2 rounded-lg bg-white px-5 py-2.5 text-sm font-semibold text-[#0A0D14] transition-transform hover:scale-[1.02] whitespace-nowrap shrink-0"
                >
                  <Play size={16} fill="currentColor" />
                  Play Now
                </button>
                <button
                  type="button"
                  onClick={() => onSelectVideo(spotlightItem)}
                  className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-black/50 px-4 py-2.5 text-sm font-medium text-[#F1F5F9] backdrop-blur-md hover:bg-white/10 whitespace-nowrap shrink-0"
                >
                  <Info size={15} />
                  Details &amp; Cast
                </button>
                {onEditMetadata && (
                  <button
                    type="button"
                    onClick={() => onEditMetadata(spotlightItem)}
                    className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-black/50 px-4 py-2.5 text-sm font-medium text-[#F1F5F9] backdrop-blur-md hover:bg-white/10 whitespace-nowrap shrink-0"
                  >
                    <Edit3 size={15} />
                    Edit Metadata
                  </button>
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Filter, Suggestions Tab & Layout Toolbar */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-4">
          <div>
            <h2 className="font-display text-xl font-bold text-[#F1F5F9]">
              {mode === 'movies' ? 'Movies' : mode === 'tv' ? 'TV Shows' : 'Cinema & TV'}
            </h2>
            <p className="text-xs text-[#94A3B8]">
              {items.length} {mode === 'tv' ? 'episodes' : 'titles'} · Click any title for Jellyfin
              detail page, cast &amp; HLS transcode options
            </p>
          </div>

          <div className="flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] p-1">
            <button
              type="button"
              onClick={() => setActiveTab('library')}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'library'
                  ? 'bg-[#2563EB] text-white'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              Library
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('suggestions')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'suggestions'
                  ? 'bg-[#2563EB] text-white'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              <Sparkles size={12} />
              Suggestions
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {onRefreshMetadata && items.length > 0 && (
            <button
              type="button"
              disabled={isRefreshingMetadata}
              onClick={onRefreshMetadata}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw size={13} className={isRefreshingMetadata ? 'animate-spin' : ''} />
              {isRefreshingMetadata ? 'Fetching Covers...' : 'Fetch Metadata'}
            </button>
          )}

          {activeTab === 'library' && (
            <>
              <div className="relative">
                <Search
                  size={15}
                  className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[#94A3B8]"
                />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search titles, genres, series..."
                  className="h-9 w-56 rounded-lg border border-[#1E293B] bg-[#111622] pr-3 pl-9 text-sm text-[#F1F5F9] placeholder:text-[#94A3B8]/60"
                />
              </div>

              <div className="flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] p-1">
                <button
                  type="button"
                  onClick={() => setThumbLayout('poster')}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    thumbLayout === 'poster'
                      ? 'bg-[#1E293B] text-white'
                      : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  Poster (2:3)
                </button>
                <button
                  type="button"
                  onClick={() => setThumbLayout('landscape')}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    thumbLayout === 'landscape'
                      ? 'bg-[#1E293B] text-white'
                      : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  Landscape (16:9)
                </button>
              </div>

              <div className="flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] p-1">
                <button
                  type="button"
                  onClick={() => setViewMode('rails')}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    viewMode === 'rails'
                      ? 'bg-[#2563EB] text-white'
                      : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  Series Rails
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    viewMode === 'grid'
                      ? 'bg-[#2563EB] text-white'
                      : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  All Grid
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Empty State */}
      {items.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-[#1E293B] bg-[#111622] px-6 py-16 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#2563EB]/15 text-[#2563EB]">
            <Film size={24} />
          </div>
          <h3 className="font-display mt-4 text-lg font-semibold text-[#F1F5F9]">
            {mode === 'tv' ? 'Your TV Shows library is ready' : 'Your Movies theater is ready'}
          </h3>
          <p className="mt-2 max-w-md text-sm text-[#94A3B8]">
            Set your {mode === 'tv' ? 'TV Shows' : 'Movies'} server folder in Settings to stream
            `.mp4`, `.mkv`, `.webm`, `.mov`, or `.avi` files, or open local videos directly.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={onGoToSettings}
              className="inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-medium text-white hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
            >
              <Settings size={16} />
              Set Server Folder
            </button>
            <button
              type="button"
              onClick={onOpenLocalFiles}
              className="inline-flex items-center gap-2 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-4 py-2 text-sm font-medium text-[#F1F5F9] hover:bg-[#161D2D] whitespace-nowrap shrink-0"
            >
              <FolderOpen size={16} />
              Open Local Files
            </button>
          </div>
        </div>
      ) : activeTab === 'suggestions' ? (
        <div className="space-y-8">
          {featuredLogoShowcase.length > 0 && (
            <StreamingRail
              title="Top Picks & Featured Showcase"
              subtitle="Wide 16:9 thumbnails with transparent title logos"
            >
              {featuredLogoShowcase.map((item) => renderVideoCard(item, 'w-72 sm:w-80', true))}
            </StreamingRail>
          )}

          {continueWatchingItems.length > 0 && (
            <StreamingRail title="Continue Watching" subtitle="Pick up right where you left off">
              {continueWatchingItems.map((item) =>
                renderVideoCard(item, thumbLayout === 'landscape' ? 'w-64' : 'w-44')
              )}
            </StreamingRail>
          )}

          <StreamingRail title="Recently Added" subtitle="Latest arrivals in your library">
            {recentlyAddedItems.map((item) =>
              renderVideoCard(item, thumbLayout === 'landscape' ? 'w-64' : 'w-44')
            )}
          </StreamingRail>

          {topRatedItems.length > 0 && (
            <StreamingRail title="Featured & Highest Rated">
              {topRatedItems.map((item) =>
                renderVideoCard(item, thumbLayout === 'landscape' ? 'w-64' : 'w-44')
              )}
            </StreamingRail>
          )}

          {genreCollections.map(([genre, genreItems]) => (
            <StreamingRail
              key={genre}
              title={`Because You Watch ${genre}`}
              subtitle={`${genreItems.length} ${genreItems.length === 1 ? 'title' : 'titles'}`}
            >
              {genreItems.slice(0, 14).map((item) =>
                renderVideoCard(item, thumbLayout === 'landscape' ? 'w-64' : 'w-44')
              )}
            </StreamingRail>
          ))}
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-10 text-center text-sm text-[#94A3B8]">
          No videos match &ldquo;{search}&rdquo;.
        </div>
      ) : viewMode === 'rails' ? (
        <div className="space-y-8">
          {folderGroups.map((group) => (
            <StreamingRail
              key={group.folder}
              title={group.folder}
              subtitle={`${group.items.length} ${group.items.length === 1 ? 'video' : 'videos'}`}
            >
              {group.items.map((item) => renderVideoCard(item, 'w-64'))}
            </StreamingRail>
          ))}
        </div>
      ) : (
        <div
          className={
            thumbLayout === 'landscape'
              ? 'grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'
              : 'grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5'
          }
        >
          {filteredItems.map((item) => renderVideoCard(item))}
        </div>
      )}
    </div>
  );
};
