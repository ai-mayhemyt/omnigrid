import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Edit3,
  Film,
  FolderOpen,
  Info,
  Layers,
  Play,
  RefreshCw,
  Search,
  Settings,
  Shuffle,
  Sparkles,
  Tv,
  X,
} from 'lucide-react';
import { MediaItem, PlaybackProgress } from '../types/omnigrid';
import {
  formatBytes,
  formatDuration,
  getCleanMediaTitle,
  groupCinemaByFolder,
  groupMoviesByBoxset,
  groupTvShowsBySeries,
  isMediaWatched,
  isYouTubeItem,
  MovieBoxsetGroup,
  parseTvEpisodeInfo,
  TvSeriesGroup,
} from '../utils/format';
import { MediaArtwork } from './MediaArtwork';
import { StreamingRail } from './StreamingRail';

interface CinemaViewProps {
  mode?: 'movies' | 'tv' | 'all';
  titleOverride?: string;
  items: MediaItem[];
  progressMap: Record<string, PlaybackProgress>;
  isRefreshingMetadata?: boolean;
  hoverPreviews?: boolean;
  onSelectVideo: (item: MediaItem) => void;
  onQuickPlay?: (item: MediaItem) => void;
  onEditMetadata?: (item: MediaItem) => void;
  onToggleWatched?: (item: MediaItem, watched: boolean) => void;
  onMarkManyWatched?: (items: MediaItem[], watched: boolean) => void;
  onOpenLocalFiles: () => void;
  onGoToSettings: () => void;
  onRefreshMetadata?: () => void;
}

export const CinemaView: React.FC<CinemaViewProps> = React.memo(({
  mode = 'all',
  titleOverride,
  items,
  progressMap,
  isRefreshingMetadata = false,
  hoverPreviews = true,
  onSelectVideo,
  onQuickPlay,
  onEditMetadata,
  onToggleWatched,
  onMarkManyWatched,
  onOpenLocalFiles,
  onGoToSettings,
  onRefreshMetadata,
}) => {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const [search, setSearch] = useState('');
  const [watchFilter, setWatchFilter] = useState<'all' | 'unwatched' | 'in_progress' | 'watched'>('all');
  const [selectedGenre, setSelectedGenre] = useState<string>('all');
  const [selectedEra, setSelectedEra] = useState<'all' | '2020s' | '2010s' | '2000s' | 'classic'>('all');
  const [minRating, setMinRating] = useState<'all' | '6' | '7' | '8'>('all');
  const [sortBy, setSortBy] = useState<'default' | 'title' | 'year-desc' | 'rating' | 'recent' | 'size'>('default');
  const [activeTab, setActiveTab] = useState<'library' | 'suggestions'>('library');
  const [viewMode, setViewMode] = useState<'rails' | 'grid'>(mode === 'movies' ? 'grid' : 'rails');
  const [thumbLayout, setThumbLayout] = useState<'poster' | 'landscape'>(
    mode === 'movies' ? 'poster' : mode === 'tv' ? 'poster' : 'landscape'
  );
  const [gridVisibleCount, setGridVisibleCount] = useState(60);
  const [selectedSeriesKey, setSelectedSeriesKey] = useState<string | null>(null);
  const [selectedSeasonNum, setSelectedSeasonNum] = useState<number | null>(null);
  const [selectedBoxsetKey, setSelectedBoxsetKey] = useState<string | null>(null);
  const [logoFailed, setLogoFailed] = useState(false);

  useEffect(() => {
    setGridVisibleCount(60);
  }, [search, watchFilter, selectedGenre, selectedEra, minRating, sortBy, mode, viewMode]);

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
    };
  }, []);

  const availableGenres = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) {
      for (const g of item.genres || []) {
        const clean = g.trim();
        if (clean) set.add(clean);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matched = items.filter((i) => {
      if (selectedGenre !== 'all' && !(i.genres || []).some((g) => g.trim() === selectedGenre)) {
        return false;
      }
      if (selectedEra !== 'all') {
        const y = Number(i.year) || 0;
        if (selectedEra === '2020s' && y < 2020) return false;
        if (selectedEra === '2010s' && (y < 2010 || y >= 2020)) return false;
        if (selectedEra === '2000s' && (y < 2000 || y >= 2010)) return false;
        if (selectedEra === 'classic' && (y === 0 || y >= 2000)) return false;
      }
      if (minRating !== 'all') {
        const r = parseFloat(i.rating || '0') || 0;
        if (r < Number(minRating)) return false;
      }
      if (watchFilter !== 'all') {
        const prog = progressMap[i.id];
        const watched = isMediaWatched(prog);
        const inProgress = !watched && (prog?.positionSec || 0) > 5;
        if (watchFilter === 'watched' && !watched) return false;
        if (watchFilter === 'in_progress' && !inProgress) return false;
        if (watchFilter === 'unwatched' && (watched || inProgress)) return false;
      }
      if (!q) return true;
      const clean = getCleanMediaTitle(i).toLowerCase();
      const series = mode === 'tv' ? parseTvEpisodeInfo(i).seriesName.toLowerCase() : '';
      return (
        clean.includes(q) ||
        series.includes(q) ||
        (i.collectionName || '').toLowerCase().includes(q) ||
        i.title.toLowerCase().includes(q) ||
        i.relativePath.toLowerCase().includes(q) ||
        i.filename.toLowerCase().includes(q) ||
        (i.genres || []).some((g) => g.toLowerCase().includes(q))
      );
    });
    if (sortBy === 'default') return matched;
    return [...matched].sort((a, b) => {
      if (sortBy === 'title') {
        return getCleanMediaTitle(a).localeCompare(getCleanMediaTitle(b), undefined, { numeric: true, sensitivity: 'base' });
      }
      if (sortBy === 'year-desc') {
        return (Number(b.year) || 0) - (Number(a.year) || 0);
      }
      if (sortBy === 'rating') {
        return (parseFloat(b.rating || '0') || 0) - (parseFloat(a.rating || '0') || 0);
      }
      if (sortBy === 'recent') {
        return (Date.parse(b.modifiedAt) || 0) - (Date.parse(a.modifiedAt) || 0);
      }
      if (sortBy === 'size') {
        return (b.sizeBytes || 0) - (a.sizeBytes || 0);
      }
      return 0;
    });
  }, [items, search, mode, watchFilter, selectedGenre, selectedEra, minRating, sortBy, progressMap]);

  const hasActiveFilters = Boolean(
    search.trim() ||
      watchFilter !== 'all' ||
      selectedGenre !== 'all' ||
      selectedEra !== 'all' ||
      minRating !== 'all' ||
      sortBy !== 'default'
  );

  const libraryStats = useMemo(() => {
    let totalBytes = 0;
    let watchedCount = 0;
    let unwatchedMinutes = 0;
    for (const item of filteredItems) {
      totalBytes += item.sizeBytes || 0;
      const prog = progressMap[item.id];
      if (isMediaWatched(prog)) {
        watchedCount += 1;
      } else if (item.runtimeMin && item.runtimeMin > 0) {
        const watchedMin = Math.floor((prog?.positionSec || 0) / 60);
        unwatchedMinutes += Math.max(0, item.runtimeMin - watchedMin);
      }
    }
    const watchedPct =
      filteredItems.length > 0 ? Math.round((watchedCount / filteredItems.length) * 100) : 0;
    return {
      count: filteredItems.length,
      totalBytes,
      watchedCount,
      watchedPct,
      unwatchedMinutes,
    };
  }, [filteredItems, progressMap]);

  const nextMarathonItem = useMemo(() => {
    const inProg = filteredItems.find((i) => {
      const p = progressMap[i.id];
      return p && !isMediaWatched(p) && (p.positionSec || 0) > 5;
    });
    if (inProg) return inProg;
    return filteredItems.find((i) => !isMediaWatched(progressMap[i.id])) || filteredItems[0] || null;
  }, [filteredItems, progressMap]);

  const movieBoxsets = useMemo<MovieBoxsetGroup[]>(
    () => (mode === 'movies' || mode === 'all' ? groupMoviesByBoxset(filteredItems) : []),
    [mode, filteredItems]
  );

  const activeBoxset = useMemo(
    () => (selectedBoxsetKey ? movieBoxsets.find((b) => b.key === selectedBoxsetKey) || null : null),
    [movieBoxsets, selectedBoxsetKey]
  );

  const tvSeriesGroups = useMemo(() => {
    if (mode !== 'tv') return [];
    const grouped = groupTvShowsBySeries(filteredItems);
    if (sortBy === 'default' || sortBy === 'size') return grouped;
    return [...grouped].sort((a, b) => {
      if (sortBy === 'title') {
        return a.seriesName.localeCompare(b.seriesName, undefined, { numeric: true, sensitivity: 'base' });
      }
      if (sortBy === 'year-desc') {
        return (Number(b.year) || 0) - (Number(a.year) || 0);
      }
      if (sortBy === 'rating') {
        return (parseFloat(b.rating || '0') || 0) - (parseFloat(a.rating || '0') || 0);
      }
      if (sortBy === 'recent') {
        const aMax = Math.max(...a.episodes.map((e) => Date.parse(e.modifiedAt) || 0), 0);
        const bMax = Math.max(...b.episodes.map((e) => Date.parse(e.modifiedAt) || 0), 0);
        return bMax - aMax;
      }
      return 0;
    });
  }, [mode, filteredItems, sortBy]);

  const activeSeries: TvSeriesGroup | null = useMemo(() => {
    if (mode !== 'tv' || !selectedSeriesKey) return null;
    return tvSeriesGroups.find((s) => s.key === selectedSeriesKey) || null;
  }, [mode, selectedSeriesKey, tvSeriesGroups]);

  useEffect(() => {
    if (activeSeries && activeSeries.seasons.length > 0) {
      const hasSeason = activeSeries.seasons.some((s) => s.seasonNumber === selectedSeasonNum);
      if (!hasSeason) setSelectedSeasonNum(activeSeries.seasons[0].seasonNumber);
    }
  }, [activeSeries, selectedSeasonNum]);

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
        .filter((i) => !isMediaWatched(progressMap[i.id]) && (progressMap[i.id]?.positionSec || 0) > 5)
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
    const watched = isMediaWatched(prog);
    const pct =
      prog && prog.durationSec > 0
        ? Math.min(100, Math.round((prog.positionSec / prog.durationSec) * 100))
        : 0;
    const isYt = isYouTubeItem(item);
    const useLandscape = forceLandscape || isYt || thumbLayout === 'landscape';
    const aspectClass = useLandscape ? 'aspect-video' : 'aspect-[2/3]';
    const cardImage = useLandscape
      ? item.thumbUrl || item.backdropUrl || item.artworkUrl
      : item.artworkUrl || item.thumbUrl;
    const displayTitle = getCleanMediaTitle(item);
    const tvSub = mode === 'tv' ? parseTvEpisodeInfo(item).seriesName : null;

    const showHoverTeaser =
      hoverPreviews &&
      hoveredId === item.id &&
      !item.isLocal &&
      item.streamUrl.startsWith('/api/server/');

    return (
      <div
        key={item.id}
        onMouseEnter={() => {
          if (!hoverPreviews) return;
          if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
          hoverTimerRef.current = window.setTimeout(() => setHoveredId(item.id), 350);
        }}
        onMouseLeave={() => {
          if (hoverTimerRef.current) {
            window.clearTimeout(hoverTimerRef.current);
            hoverTimerRef.current = null;
          }
          setHoveredId((prev) => (prev === item.id ? null : prev));
        }}
        className={`cv-auto group relative ${widthClass} shrink-0 text-left`}
      >
        <button
          type="button"
          onClick={() => onSelectVideo(item)}
          className="w-full text-left"
        >
          <div className="relative overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
            <MediaArtwork
              src={cardImage}
              alt={displayTitle}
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
                <div
                  className={`h-full ${watched ? 'bg-emerald-500' : 'bg-[#2563EB]'}`}
                  style={{ width: `${watched ? 100 : pct}%` }}
                />
              </div>
            )}
            {watched && (
              <span className="absolute top-2.5 left-2.5 inline-flex items-center gap-1 rounded-md bg-emerald-500/95 px-1.5 py-0.5 text-[10px] font-bold text-[#07090F] shadow">
                <Check size={10} strokeWidth={3} />
                Watched
              </span>
            )}
          </div>
          <p className="mt-2 truncate text-sm font-medium text-[#F1F5F9] group-hover:text-white">
            {displayTitle}
          </p>
          <p className="font-mono-data truncate text-xs text-[#94A3B8]">
            {[
              tvSub,
              item.year ? String(item.year) : null,
              item.rating ? `★ ${item.rating}` : null,
              item.extension.replace('.', '').toUpperCase(),
              formatBytes(item.sizeBytes),
              prog && prog.positionSec > 5 && !watched ? formatDuration(prog.positionSec) : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </button>

        <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5 opacity-90 transition-opacity sm:opacity-0 sm:group-hover:opacity-100">
          {onToggleWatched && (
            <button
              type="button"
              aria-label={watched ? `Mark ${displayTitle} unwatched` : `Mark ${displayTitle} watched`}
              title={watched ? 'Mark Unwatched' : 'Mark Watched'}
              onClick={(e) => {
                e.stopPropagation();
                onToggleWatched(item, !watched);
              }}
              className={`flex h-8 w-8 items-center justify-center rounded-full shadow-lg backdrop-blur-md transition-colors ${
                watched
                  ? 'bg-emerald-500 text-[#07090F] hover:bg-emerald-400'
                  : 'bg-black/75 text-[#CBD5E1] hover:bg-[#1E293B] hover:text-white'
              }`}
            >
              <Check size={13} strokeWidth={3} />
            </button>
          )}
          {onEditMetadata && (
            <button
              type="button"
              aria-label={`Edit metadata for ${displayTitle}`}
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
              aria-label={`Quick play ${displayTitle}`}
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

  const renderSeriesCard = (series: TvSeriesGroup) => {
    const useLandscape = thumbLayout === 'landscape';
    const cardImage = useLandscape
      ? series.backdropUrl || series.artworkUrl || series.episodes[0]?.thumbUrl
      : series.artworkUrl || series.backdropUrl || series.episodes[0]?.thumbUrl;
    const watchedEps = series.episodes.filter((ep) => isMediaWatched(progressMap[ep.id])).length;
    const allWatched = series.episodes.length > 0 && watchedEps === series.episodes.length;

    return (
      <button
        key={`tv_series_${series.key}`}
        type="button"
        onClick={() => {
          setSelectedSeriesKey(series.key);
          setSelectedSeasonNum(series.seasons[0]?.seasonNumber ?? 1);
        }}
        className="group w-full text-left"
      >
        <div className="relative overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
          <MediaArtwork
            src={cardImage}
            alt={series.seriesName}
            kind="cinema"
            aspectClass={useLandscape ? 'aspect-video' : 'aspect-[2/3]'}
            className="transition-transform duration-300 group-hover:scale-105"
          />
          {useLandscape && series.logoUrl && (
            <>
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/85 via-black/35 to-transparent" />
              <img
                src={series.logoUrl}
                alt=""
                referrerPolicy="no-referrer"
                className="pointer-events-none absolute bottom-2.5 left-3 max-h-10 max-w-[72%] object-contain object-left drop-shadow-xl"
              />
            </>
          )}
          <span
            className={`absolute top-2 right-2 rounded px-1.5 py-0.5 font-mono-data text-[10px] font-semibold backdrop-blur-sm ${
              allWatched
                ? 'bg-emerald-500/90 text-[#07090F]'
                : 'bg-black/75 text-[#38BDF8]'
            }`}
          >
            {allWatched
              ? 'Watched'
              : watchedEps > 0
              ? `${watchedEps}/${series.episodes.length} eps`
              : `${series.episodes.length} eps`}
          </span>
          <div className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/35">
            <div className="flex h-11 w-11 scale-90 items-center justify-center rounded-full bg-[#3B82F6] text-white opacity-0 shadow-xl transition-all group-hover:scale-100 group-hover:opacity-100">
              <Tv size={18} />
            </div>
          </div>
        </div>
        <p className="mt-2 truncate text-sm font-medium text-[#F1F5F9] group-hover:text-white">
          {series.seriesName}
        </p>
        <p className="font-mono-data truncate text-xs text-[#94A3B8]">
          {[
            series.year ? String(series.year) : null,
            `${series.seasons.length} ${series.seasons.length === 1 ? 'Season' : 'Seasons'}`,
            series.rating ? `★ ${series.rating}` : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </button>
    );
  };

  // Dedicated Jellyfin-style Series & Season View when a TV series is selected
  if (mode === 'tv' && activeSeries) {
    const activeSeason =
      activeSeries.seasons.find((s) => s.seasonNumber === selectedSeasonNum) ||
      activeSeries.seasons[0];
    const firstEp = activeSeason?.episodes[0] || activeSeries.episodes[0];
    const inProgressEp = activeSeries.episodes.find((ep) => {
      const p = progressMap[ep.id];
      return p && !isMediaWatched(p) && p.positionSec > 5;
    });
    const nextUnwatchedEp = activeSeries.episodes.find((ep) => !isMediaWatched(progressMap[ep.id]));
    const nextUpEp = inProgressEp || nextUnwatchedEp || firstEp;
    const nextUpCode = nextUpEp ? parseTvEpisodeInfo(nextUpEp).episodeCode : '';
    const nextUpIsResume = Boolean(inProgressEp && nextUpEp && inProgressEp.id === nextUpEp.id);

    return (
      <div className="space-y-6 pb-12">
        <button
          type="button"
          onClick={() => setSelectedSeriesKey(null)}
          className="inline-flex items-center gap-2 rounded-lg border border-[#1E293B] bg-[#111622] px-3.5 py-2 text-xs font-medium text-[#F1F5F9] hover:border-[#38BDF8]"
        >
          <ArrowLeft size={14} />
          Back to All TV Series
        </button>

        {/* Series Banner */}
        <section className="relative overflow-hidden rounded-2xl border border-[#1E293B] bg-[#07090F]">
          <div className="relative min-h-[260px] md:min-h-[320px]">
            <img
              src={
                activeSeries.backdropUrl ||
                activeSeries.artworkUrl ||
                '/src/assets/images/cinema_backdrop_obsidian_1796330621296.jpg'
              }
              alt={activeSeries.seriesName}
              referrerPolicy="no-referrer"
              className="absolute inset-0 h-full w-full object-cover opacity-45"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-[#0A0D14] via-[#0A0D14]/88 to-transparent" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0A0D14] via-transparent to-transparent" />

            <div className="relative z-10 flex min-h-[260px] flex-col justify-end gap-4 p-6 md:min-h-[320px] md:flex-row md:items-end md:p-8">
              {activeSeries.artworkUrl && (
                <img
                  src={activeSeries.artworkUrl}
                  alt={activeSeries.seriesName}
                  referrerPolicy="no-referrer"
                  className="hidden aspect-[2/3] w-32 shrink-0 rounded-xl border border-[#1E293B] object-cover shadow-2xl md:block"
                />
              )}
              <div className="max-w-2xl space-y-2.5">
                <p className="font-mono-data text-xs text-[#38BDF8]">
                  {[
                    'TV Series',
                    activeSeries.year ? String(activeSeries.year) : null,
                    `${activeSeries.seasons.length} ${activeSeries.seasons.length === 1 ? 'Season' : 'Seasons'}`,
                    `${activeSeries.episodes.length} Episodes`,
                    activeSeries.rating ? `★ ${activeSeries.rating}` : null,
                    activeSeries.genres?.slice(0, 3).join(', ') || null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                {activeSeries.logoUrl ? (
                  <img
                    src={activeSeries.logoUrl}
                    alt={activeSeries.seriesName}
                    referrerPolicy="no-referrer"
                    className="max-h-16 w-auto max-w-sm object-contain object-left drop-shadow-2xl"
                  />
                ) : (
                  <h1 className="font-display text-2xl font-extrabold text-white md:text-4xl">
                    {activeSeries.seriesName}
                  </h1>
                )}
                {activeSeries.description && (
                  <p className="line-clamp-3 text-xs leading-relaxed text-[#CBD5E1] md:text-sm">
                    {activeSeries.description}
                  </p>
                )}
                {nextUpEp && (
                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => (onQuickPlay ? onQuickPlay(nextUpEp) : onSelectVideo(nextUpEp))}
                      className="inline-flex items-center gap-2 rounded-lg bg-white px-5 py-2 text-xs font-semibold text-[#0A0D14] hover:bg-[#F1F5F9] whitespace-nowrap shrink-0"
                    >
                      <Play size={14} fill="currentColor" />
                      {nextUpIsResume
                        ? `Resume ${nextUpCode || 'Episode'}`
                        : nextUnwatchedEp && firstEp && nextUnwatchedEp.id !== firstEp.id
                        ? `Next Up ${nextUpCode || 'Episode'}`
                        : `Play ${nextUpCode || 'First Episode'}`}
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectVideo(nextUpEp)}
                      className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-black/50 px-4 py-2 text-xs font-medium text-[#F1F5F9] hover:bg-white/10 whitespace-nowrap shrink-0"
                    >
                      <Info size={14} />
                      Series Info &amp; Cast
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Season Selector & Whole-Season Watched Toggle */}
        {activeSeries.seasons.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {activeSeries.seasons.map((season) => (
                <button
                  key={season.seasonNumber}
                  type="button"
                  onClick={() => setSelectedSeasonNum(season.seasonNumber)}
                  className={`rounded-lg px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    activeSeason?.seasonNumber === season.seasonNumber
                      ? 'bg-[#2563EB] text-white'
                      : 'border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white'
                  }`}
                >
                  {season.label} ({season.episodes.length})
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {onQuickPlay && activeSeason && (() => {
                const seasonNextEp =
                  activeSeason.episodes.find((ep) => !isMediaWatched(progressMap[ep.id])) ||
                  activeSeason.episodes[0];
                if (!seasonNextEp) return null;
                const hasUnwatched = activeSeason.episodes.some((ep) => !isMediaWatched(progressMap[ep.id]));
                return (
                  <button
                    type="button"
                    onClick={() => onQuickPlay(seasonNextEp)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
                  >
                    <Play size={13} fill="currentColor" />
                    {hasUnwatched ? `Play Unwatched` : `Play ${activeSeason.label}`}
                  </button>
                );
              })()}
              {onMarkManyWatched && activeSeason && (() => {
                const seasonAllWatched =
                  activeSeason.episodes.length > 0 &&
                  activeSeason.episodes.every((ep) => isMediaWatched(progressMap[ep.id]));
                return (
                  <button
                    type="button"
                    onClick={() => onMarkManyWatched(activeSeason.episodes, !seasonAllWatched)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      seasonAllWatched
                        ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                        : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1] hover:border-emerald-500/50 hover:text-white'
                    }`}
                  >
                    <Check size={14} />
                    {seasonAllWatched
                      ? `${activeSeason.label} Watched`
                      : `Mark ${activeSeason.label} Watched`}
                  </button>
                );
              })()}
            </div>
          </div>
        )}

        {/* Episode Stills Grid */}
        {activeSeason && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {activeSeason.episodes.map((ep) => {
              const info = parseTvEpisodeInfo(ep);
              const epTitle = info.episodeCode
                ? `${info.episodeCode} · ${info.episodeTitle}`
                : getCleanMediaTitle(ep);
              const epProg = progressMap[ep.id];
              const epWatched = isMediaWatched(epProg);
              const pct =
                epProg && epProg.durationSec > 0
                  ? Math.min(100, Math.round((epProg.positionSec / epProg.durationSec) * 100))
                  : 0;
              return (
                <div
                  key={ep.id}
                  className="group relative overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]"
                >
                  <button
                    type="button"
                    onClick={() => onSelectVideo(ep)}
                    className="w-full text-left"
                  >
                    <div className="relative overflow-hidden bg-[#0A0D14]">
                      <MediaArtwork
                        src={ep.thumbUrl || ep.backdropUrl || ep.artworkUrl}
                        alt={epTitle}
                        kind="cinema"
                        aspectClass="aspect-video"
                        className="transition-transform duration-300 group-hover:scale-105"
                      />
                      <div className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/40">
                        <div className="flex h-11 w-11 scale-90 items-center justify-center rounded-full bg-[#2563EB] text-white opacity-0 shadow-xl transition-all group-hover:scale-100 group-hover:opacity-100">
                          <Play size={18} fill="currentColor" />
                        </div>
                      </div>
                      {epWatched && (
                        <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded bg-emerald-500/95 px-1.5 py-0.5 text-[10px] font-bold text-[#07090F]">
                          <Check size={10} strokeWidth={3} />
                          Watched
                        </span>
                      )}
                      {pct > 0 && (
                        <div className="absolute right-0 bottom-0 left-0 h-1 bg-black/60">
                          <div
                            className={`h-full ${epWatched ? 'bg-emerald-500' : 'bg-[#2563EB]'}`}
                            style={{ width: `${epWatched ? 100 : pct}%` }}
                          />
                        </div>
                      )}
                    </div>
                    <div className="p-3.5">
                      <p className="truncate text-sm font-semibold text-[#F1F5F9] group-hover:text-white">
                        {epTitle}
                      </p>
                      {ep.description && (
                        <p className="mt-1 line-clamp-2 text-xs text-[#94A3B8]">
                          {ep.description}
                        </p>
                      )}
                      <p className="font-mono-data mt-1.5 truncate text-[11px] text-[#94A3B8]">
                        {[
                          ep.runtimeMin ? `${ep.runtimeMin}m` : null,
                          ep.extension.replace('.', '').toUpperCase(),
                          formatBytes(ep.sizeBytes),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                  </button>
                  <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5 opacity-90 transition-opacity sm:opacity-0 sm:group-hover:opacity-100">
                    {onToggleWatched && (
                      <button
                        type="button"
                        aria-label={epWatched ? `Mark ${epTitle} unwatched` : `Mark ${epTitle} watched`}
                        title={epWatched ? 'Mark Unwatched' : 'Mark Watched'}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleWatched(ep, !epWatched);
                        }}
                        className={`flex h-8 w-8 items-center justify-center rounded-full shadow-lg backdrop-blur-md transition-colors ${
                          epWatched
                            ? 'bg-emerald-500 text-[#07090F] hover:bg-emerald-400'
                            : 'bg-black/75 text-[#CBD5E1] hover:text-white'
                        }`}
                      >
                        <Check size={13} strokeWidth={3} />
                      </button>
                    )}
                    {onEditMetadata && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onEditMetadata(ep);
                        }}
                        className="flex h-8 w-8 items-center justify-center rounded-full bg-black/75 text-[#CBD5E1] hover:text-white"
                        aria-label={`Edit metadata for ${epTitle}`}
                      >
                        <Edit3 size={13} />
                      </button>
                    )}
                    {onQuickPlay && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onQuickPlay(ep);
                        }}
                        className="flex h-8 w-8 items-center justify-center rounded-full bg-[#2563EB] text-white hover:bg-[#1D4ED8]"
                        aria-label={`Quick play ${epTitle}`}
                      >
                        <Play size={14} fill="currentColor" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  const spotlightDisplayTitle = spotlightItem
    ? mode === 'tv'
      ? parseTvEpisodeInfo(spotlightItem).seriesName
      : getCleanMediaTitle(spotlightItem)
    : '';

  return (
    <div className="space-y-8 pb-10">
      {/* Cinema Spotlight Banner with Netflix-style Logo Support */}
      {spotlightItem && (
        <section className="relative overflow-hidden rounded-2xl border border-[#1E293B] bg-[#07090F]">
          <div className="relative min-h-[280px] md:min-h-[340px]">
            <img
              src={
                spotlightItem.backdropUrl ||
                spotlightItem.thumbUrl ||
                spotlightItem.artworkUrl ||
                '/src/assets/images/cinema_backdrop_obsidian_1796330621296.jpg'
              }
              alt={spotlightDisplayTitle}
              referrerPolicy="no-referrer"
              className="absolute inset-0 h-full w-full object-cover opacity-50"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-[#0A0D14] via-[#0A0D14]/85 to-transparent" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0A0D14] via-transparent to-transparent" />
            <div className="relative z-10 flex min-h-[280px] flex-col justify-end p-6 md:min-h-[340px] md:p-8 lg:max-w-2xl">
              <p className="font-mono-data text-xs text-[#38BDF8]">
                {[
                  mode === 'tv' ? 'Featured Series' : 'Featured Screening',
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
                  alt={spotlightDisplayTitle}
                  referrerPolicy="no-referrer"
                  onError={() => setLogoFailed(true)}
                  className="mt-3 max-h-20 w-auto max-w-sm object-contain object-left drop-shadow-2xl md:max-h-24"
                />
              ) : (
                <h1
                  className="font-display mt-2 text-2xl font-extrabold text-white md:text-4xl"
                  style={{ textWrap: 'balance' }}
                >
                  {spotlightDisplayTitle}
                </h1>
              )}

              {spotlightItem.description ? (
                <p className="mt-3 line-clamp-2 text-xs leading-relaxed text-[#CBD5E1] md:text-sm">
                  {spotlightItem.description}
                </p>
              ) : (
                <p className="mt-2 truncate text-xs text-[#94A3B8]">
                  {getCleanMediaTitle(spotlightItem)}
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
              {titleOverride || (mode === 'movies' ? 'Movies' : mode === 'tv' ? 'TV Shows' : 'Cinema & TV')}
            </h2>
            <p className="text-xs text-[#94A3B8]">
              {mode === 'tv'
                ? `${tvSeriesGroups.length} series · ${items.length} episodes · Select any series to browse seasons`
                : `${items.length} titles · Click any title for Jellyfin detail page, cast & HLS transcode options`}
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
              <div className="relative w-full sm:w-56">
                <Search
                  size={15}
                  className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[#94A3B8]"
                />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search titles, genres, series..."
                  className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#111622] pr-3 pl-9 text-sm text-[#F1F5F9] placeholder:text-[#94A3B8]/60"
                />
              </div>

              <div className="flex max-w-full items-center gap-1 overflow-x-auto no-scrollbar rounded-lg border border-[#1E293B] bg-[#111622] p-1">
                {(
                  [
                    ['all', 'All'],
                    ['unwatched', 'Unwatched'],
                    ['in_progress', 'In Progress'],
                    ['watched', 'Watched'],
                  ] as const
                ).map(([wf, label]) => (
                  <button
                    key={wf}
                    type="button"
                    onClick={() => setWatchFilter(wf)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      watchFilter === wf
                        ? 'bg-[#1E293B] text-white'
                        : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {availableGenres.length > 0 && (
                <select
                  aria-label="Filter by genre"
                  value={selectedGenre}
                  onChange={(e) => setSelectedGenre(e.target.value)}
                  className="h-9 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs font-medium text-[#F1F5F9]"
                >
                  <option value="all">All Genres</option>
                  {availableGenres.map((genre) => (
                    <option key={genre} value={genre}>
                      {genre}
                    </option>
                  ))}
                </select>
              )}

              <select
                aria-label="Filter by decade"
                value={selectedEra}
                onChange={(e) =>
                  setSelectedEra(e.target.value as 'all' | '2020s' | '2010s' | '2000s' | 'classic')
                }
                className="h-9 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs font-medium text-[#F1F5F9]"
              >
                <option value="all">All Eras</option>
                <option value="2020s">2020s</option>
                <option value="2010s">2010s</option>
                <option value="2000s">2000s</option>
                <option value="classic">90s &amp; Classic</option>
              </select>

              <select
                aria-label="Filter by minimum rating"
                value={minRating}
                onChange={(e) => setMinRating(e.target.value as 'all' | '6' | '7' | '8')}
                className="h-9 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs font-medium text-[#F1F5F9]"
              >
                <option value="all">All Ratings</option>
                <option value="6">Rated 6.0+</option>
                <option value="7">Rated 7.0+</option>
                <option value="8">Rated 8.0+</option>
              </select>

              <select
                aria-label="Sort library"
                value={sortBy}
                onChange={(e) =>
                  setSortBy(e.target.value as 'default' | 'title' | 'year-desc' | 'rating' | 'recent' | 'size')
                }
                className="h-9 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs font-medium text-[#F1F5F9]"
              >
                <option value="default">Sort: Default</option>
                <option value="title">Sort: Title (A–Z)</option>
                <option value="year-desc">Sort: Release Year</option>
                <option value="rating">Sort: Highest Rated</option>
                <option value="recent">Sort: Recently Added</option>
                {mode !== 'tv' && <option value="size">Sort: File Size</option>}
              </select>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setWatchFilter('all');
                    setSelectedGenre('all');
                    setSelectedEra('all');
                    setMinRating('all');
                    setSortBy('default');
                  }}
                  className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs font-medium text-[#CBD5E1] hover:border-rose-400/50 hover:text-white whitespace-nowrap shrink-0"
                >
                  <X size={12} />
                  Reset Filters
                </button>
              )}

              {onQuickPlay && nextMarathonItem && (
                <button
                  type="button"
                  onClick={() => onQuickPlay(nextMarathonItem)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 text-xs font-semibold text-white hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
                >
                  <Play size={13} fill="currentColor" />
                  Play Unwatched
                </button>
              )}

              {onQuickPlay && filteredItems.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    const pick = filteredItems[Math.floor(Math.random() * filteredItems.length)];
                    if (pick) onQuickPlay(pick);
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs font-medium text-[#F1F5F9] hover:border-[#38BDF8] whitespace-nowrap shrink-0"
                >
                  <Shuffle size={13} />
                  Shuffle
                </button>
              )}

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
                  {mode === 'tv' ? 'Series' : 'Folder Rails'}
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
                  {mode === 'tv' ? 'All Episodes' : 'All Grid'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Unboxed Library Telemetry Summary */}
      {items.length > 0 && activeTab === 'library' && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-y border-[#1E293B] py-2 font-mono-data tabular-nums text-xs text-[#94A3B8]">
          <span>
            {libraryStats.count} {mode === 'tv' ? 'episodes' : 'titles'} matching ·{' '}
            {libraryStats.watchedCount} watched ({libraryStats.watchedPct}%)
            {libraryStats.unwatchedMinutes > 0
              ? ` · ~${Math.floor(libraryStats.unwatchedMinutes / 60)}h ${libraryStats.unwatchedMinutes % 60}m left`
              : ''}
            {libraryStats.totalBytes > 0 ? ` · ${formatBytes(libraryStats.totalBytes)}` : ''}
          </span>
          {(search || selectedGenre !== 'all' || selectedEra !== 'all' || watchFilter !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setSelectedGenre('all');
                setSelectedEra('all');
                setWatchFilter('all');
              }}
              className="font-sans text-xs font-medium text-[#38BDF8] hover:text-white"
            >
              Reset Filters
            </button>
          )}
        </div>
      )}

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
      ) : activeBoxset ? (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#1E293B] bg-[#111622] p-5">
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => setSelectedBoxsetKey(null)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:text-white"
              >
                <ArrowLeft size={14} />
                All Movies
              </button>
              <div>
                <h3 className="font-display text-lg font-bold text-white">{activeBoxset.name}</h3>
                <p className="text-xs text-[#94A3B8]">
                  {activeBoxset.items.length} films · Chronological franchise order
                </p>
              </div>
            </div>
            {onQuickPlay && activeBoxset.items[0] && (
              <button
                type="button"
                onClick={() => onQuickPlay(activeBoxset.items[0])}
                className="inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
              >
                <Play size={14} fill="currentColor" />
                Start Marathon
              </button>
            )}
          </div>
          <div
            className={
              thumbLayout === 'landscape'
                ? 'grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'
                : 'grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5'
            }
          >
            {activeBoxset.items.map((item) => renderVideoCard(item))}
          </div>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-10 text-center text-sm text-[#94A3B8]">
          No videos match &ldquo;{search}&rdquo;.
        </div>
      ) : mode === 'tv' && viewMode === 'rails' ? (
        <div
          className={
            thumbLayout === 'landscape'
              ? 'grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'
              : 'grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5'
          }
        >
          {tvSeriesGroups.map((series) => renderSeriesCard(series))}
        </div>
      ) : viewMode === 'rails' ? (
        <div className="space-y-8">
          {movieBoxsets.length > 0 && (
            <StreamingRail
              title="Franchise Boxsets"
              subtitle="Auto-grouped from TMDB Collections & sequels"
            >
              {movieBoxsets.map((box) => (
                <button
                  key={box.key}
                  type="button"
                  onClick={() => setSelectedBoxsetKey(box.key)}
                  className="group w-48 shrink-0 text-left"
                >
                  <div className="relative overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
                    <MediaArtwork
                      src={box.artworkUrl || box.backdropUrl}
                      alt={box.name}
                      kind="cinema"
                      aspectClass="aspect-[2/3]"
                      className="transition-transform duration-300 group-hover:scale-105"
                    />
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/85 to-transparent" />
                    <span className="font-mono-data absolute bottom-2.5 left-3 flex items-center gap-1 text-[11px] font-semibold text-[#38BDF8]">
                      <Layers size={11} />
                      {box.items.length} films
                    </span>
                  </div>
                  <p className="mt-2 truncate text-sm font-medium text-[#F1F5F9] group-hover:text-white">
                    {box.name}
                  </p>
                </button>
              ))}
            </StreamingRail>
          )}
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
        <div className="space-y-8">
          {movieBoxsets.length > 0 && !search.trim() && (
            <StreamingRail
              title="Franchise Boxsets"
              subtitle="Auto-grouped from TMDB Collections & sequels"
            >
              {movieBoxsets.map((box) => (
                <button
                  key={box.key}
                  type="button"
                  onClick={() => setSelectedBoxsetKey(box.key)}
                  className="group w-44 shrink-0 text-left"
                >
                  <div className="relative overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
                    <MediaArtwork
                      src={box.artworkUrl || box.backdropUrl}
                      alt={box.name}
                      kind="cinema"
                      aspectClass="aspect-[2/3]"
                      className="transition-transform duration-300 group-hover:scale-105"
                    />
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/85 to-transparent" />
                    <span className="font-mono-data absolute bottom-2.5 left-3 flex items-center gap-1 text-[11px] font-semibold text-[#38BDF8]">
                      <Layers size={11} />
                      {box.items.length} films
                    </span>
                  </div>
                  <p className="mt-2 truncate text-sm font-medium text-[#F1F5F9] group-hover:text-white">
                    {box.name}
                  </p>
                </button>
              ))}
            </StreamingRail>
          )}
          <div
            className={
              thumbLayout === 'landscape'
                ? 'grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'
                : 'grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5'
            }
          >
            {filteredItems.slice(0, gridVisibleCount).map((item) => renderVideoCard(item))}
          </div>
          {filteredItems.length > gridVisibleCount && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={() => setGridVisibleCount((n) => n + 60)}
                className="rounded-xl border border-[#1E293B] bg-[#111622] px-5 py-2.5 text-xs font-semibold text-[#F1F5F9] hover:border-[#2563EB]/60 hover:bg-[#161D2D]"
              >
                Show More ({filteredItems.length - gridVisibleCount} remaining)
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
});

