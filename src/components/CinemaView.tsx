import React, { useMemo, useState } from 'react';
import { Film, FolderOpen, Play, RefreshCw, Search, Settings } from 'lucide-react';
import { MediaItem, PlaybackProgress } from '../types/omnigrid';
import { formatBytes, formatDuration, groupCinemaByFolder } from '../utils/format';
import { MediaArtwork } from './MediaArtwork';
import { StreamingRail } from './StreamingRail';

interface CinemaViewProps {
  mode?: 'movies' | 'tv' | 'all';
  items: MediaItem[];
  progressMap: Record<string, PlaybackProgress>;
  isRefreshingMetadata?: boolean;
  onSelectVideo: (item: MediaItem | null) => void;
  onOpenLocalFiles: () => void;
  onGoToSettings: () => void;
  onRefreshMetadata?: () => void;
}

export const CinemaView: React.FC<CinemaViewProps> = ({
  mode = 'all',
  items,
  progressMap,
  isRefreshingMetadata = false,
  onSelectVideo,
  onOpenLocalFiles,
  onGoToSettings,
  onRefreshMetadata,
}) => {
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<'rails' | 'grid'>(mode === 'movies' ? 'grid' : 'rails');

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
    filteredItems.find((i) => Boolean(i.artworkUrl || i.description)) ||
    filteredItems[0] ||
    items[0] ||
    null;

  const renderVideoCard = (item: MediaItem, widthClass = 'w-full') => {
    const prog = progressMap[item.id];
    const pct =
      prog && prog.durationSec > 0
        ? Math.min(100, Math.round((prog.positionSec / prog.durationSec) * 100))
        : 0;
    const aspectClass = mode === 'movies' ? 'aspect-[2/3]' : 'aspect-video';
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => onSelectVideo(item)}
        className={`group ${widthClass} shrink-0 text-left`}
      >
        <div className="relative overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
          <MediaArtwork
            src={item.artworkUrl}
            alt={item.title}
            kind="cinema"
            aspectClass={aspectClass}
            className="transition-transform duration-300 group-hover:scale-105"
          />
          <div className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/45">
            <div className="flex h-12 w-12 scale-90 items-center justify-center rounded-full bg-white text-[#0A0D14] opacity-0 shadow-xl transition-all group-hover:scale-100 group-hover:opacity-100">
              <Play size={18} fill="currentColor" />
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
    );
  };

  return (
    <div className="space-y-8 pb-10">
      {/* Cinema Spotlight Banner when items exist */}
      {spotlightItem && (
        <section className="relative overflow-hidden rounded-2xl border border-[#1E293B] bg-[#07090F]">
          <div className="relative min-h-[260px] md:min-h-[320px]">
            <img
              src={
                spotlightItem.artworkUrl ||
                '/src/assets/images/cinema_backdrop_obsidian_1796330621296.jpg'
              }
              alt={spotlightItem.title}
              referrerPolicy="no-referrer"
              className="absolute inset-0 h-full w-full object-cover opacity-50"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-[#0A0D14] via-[#0A0D14]/85 to-transparent" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0A0D14] via-transparent to-transparent" />
            <div className="relative z-10 flex min-h-[260px] flex-col justify-end p-6 md:min-h-[320px] md:p-8 lg:max-w-2xl">
              <p className="font-mono-data text-xs text-[#38BDF8]">
                {[
                  'Featured Screening',
                  spotlightItem.year ? String(spotlightItem.year) : null,
                  spotlightItem.rating ? `★ ${spotlightItem.rating}` : null,
                  spotlightItem.genres?.slice(0, 2).join(', ') || null,
                  spotlightItem.extension.replace('.', '').toUpperCase(),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <h1
                className="font-display mt-2 text-2xl font-extrabold text-white md:text-4xl"
                style={{ textWrap: 'balance' }}
              >
                {spotlightItem.title}
              </h1>
              {spotlightItem.description ? (
                <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-[#CBD5E1]">
                  {spotlightItem.description}
                </p>
              ) : (
                <p className="mt-2 truncate text-xs text-[#94A3B8]">
                  {spotlightItem.relativePath}
                </p>
              )}
              <div className="mt-5">
                <button
                  type="button"
                  onClick={() => onSelectVideo(spotlightItem)}
                  className="inline-flex items-center gap-2 rounded-lg bg-white px-5 py-2.5 text-sm font-semibold text-[#0A0D14] transition-transform hover:scale-[1.02] whitespace-nowrap shrink-0"
                >
                  <Play size={16} fill="currentColor" />
                  Watch Feature
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Filter & Layout Toolbar */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-xl font-bold text-[#F1F5F9]">
            {mode === 'movies' ? 'Movies' : mode === 'tv' ? 'TV Shows' : 'Cinema & TV'}
          </h2>
          <p className="text-xs text-[#94A3B8]">
            {items.length} {mode === 'tv' ? 'episodes' : 'titles'} · Direct Play, FFmpeg
            Transcoding & Metadata Posters
          </p>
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
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filteredItems.map((item) => renderVideoCard(item))}
        </div>
      )}
    </div>
  );
};
