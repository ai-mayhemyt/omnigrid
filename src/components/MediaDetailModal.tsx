import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  BookmarkPlus,
  Check,
  ChevronDown,
  Copy,
  Cpu,
  Download,
  Edit3,
  FileText,
  Film,
  FolderPlus,
  HardDriveDownload,
  Headphones,
  Play,
  RefreshCw,
  Search,
  Share2,
  Sparkles,
  Trash2,
  Tv,
  Users,
  X,
} from 'lucide-react';
import {
  GuestShareLink,
  MediaCollection,
  MediaItem,
  MediaProbeResponse,
  PlaybackProgress,
  TranscodeQuality,
  TranscodingConfig,
} from '../types/omnigrid';
import {
  editItemMetadata,
  identifyMetadata,
  probeMediaItem,
  searchAniList,
} from '../services/bridge';
import {
  addToWatchlist,
  createShareLink,
  fetchShareLinks,
  revokeShareLink,
} from '../services/bridge-pro';
import {
  extractYouTubeVideoId,
  formatBytes,
  formatDuration,
  getCleanMediaTitle,
  getParentFolder,
  isMediaWatched,
  isTvEpisode,
  isYouTubeItem,
  parseTvEpisodeInfo,
} from '../utils/format';
import { MediaArtwork } from './MediaArtwork';

interface MediaDetailModalProps {
  item: MediaItem | null;
  allItems: MediaItem[];
  progressMap: Record<string, PlaybackProgress>;
  transcodingConfig?: TranscodingConfig;
  onClose: () => void;
  onPlayVideo: (item: MediaItem, quality: TranscodeQuality) => void;
  onOpenBookOrAudio: (item: MediaItem) => void;
  onSelectSuggestion: (item: MediaItem) => void;
  onToggleWatched?: (item: MediaItem, watched: boolean) => void;
  onMetadataUpdated?: (itemId: string, patch: Partial<MediaItem>) => void;
  onOpenMetadataEditor?: (item: MediaItem) => void;
  collections?: MediaCollection[];
  onAddToCollection?: (collectionId: string, itemId: string) => void;
  isOfflinePinned?: boolean;
  isOfflineDownloading?: boolean;
  onToggleOffline?: (item: MediaItem) => void;
  onOpenActor?: (actorName: string) => void;
  onStartWatchParty?: (item: MediaItem) => void;
}

export const MediaDetailModal: React.FC<MediaDetailModalProps> = ({
  item,
  allItems,
  progressMap,
  transcodingConfig,
  onClose,
  onPlayVideo,
  onOpenBookOrAudio,
  onSelectSuggestion,
  onToggleWatched,
  onMetadataUpdated,
  onOpenMetadataEditor,
  collections = [],
  onAddToCollection,
  isOfflinePinned = false,
  isOfflineDownloading = false,
  onToggleOffline,
  onOpenActor,
  onStartWatchParty,
}) => {
  const [selectedQuality, setSelectedQuality] = useState<TranscodeQuality>('direct');
  const [probeInfo, setProbeInfo] = useState<MediaProbeResponse | null>(null);
  const [logoFailed, setLogoFailed] = useState(false);

  // Identify / Fix Match state
  const [showIdentify, setShowIdentify] = useState(false);
  const [identifyQuery, setIdentifyQuery] = useState('');
  const [identifyYear, setIdentifyYear] = useState('');
  const [identifying, setIdentifying] = useState(false);
  const [identifyMsg, setIdentifyMsg] = useState<string | null>(null);
  const [showCollectionMenu, setShowCollectionMenu] = useState(false);
  const [showSharePanel, setShowSharePanel] = useState(false);
  const [shareTtlHours, setShareTtlHours] = useState(24);
  const [shareLinks, setShareLinks] = useState<GuestShareLink[]>([]);
  const [copiedShareToken, setCopiedShareToken] = useState<string | null>(null);
  const [watchlistAdded, setWatchlistAdded] = useState(false);
  const [showTrailer, setShowTrailer] = useState(false);
  const [copiedStreamUrl, setCopiedStreamUrl] = useState(false);
  const [selectedSeasonFilter, setSelectedSeasonFilter] = useState<number | 'all'>('all');
  const [showTechSpecs, setShowTechSpecs] = useState(false);
  const [copiedSpecs, setCopiedSpecs] = useState(false);

  useEffect(() => {
    setLogoFailed(false);
    setShowIdentify(false);
    setIdentifyMsg(null);
    setProbeInfo(null);
    setShowSharePanel(false);
    setWatchlistAdded(false);
    setShowTrailer(false);
    setSelectedSeasonFilter('all');
    setShowTechSpecs(false);
    setCopiedSpecs(false);

    if (!item) return;
    setIdentifyQuery(getCleanMediaTitle(item));
    setIdentifyYear(item.year ? String(item.year) : '');
    const defaultQual = transcodingConfig?.defaultQuality || 'direct';
    setSelectedQuality(defaultQual);
    if (!item.isLocal) {
      fetchShareLinks()
        .then((all) => setShareLinks(all.filter((s) => s.targetId === item.id)))
        .catch(() => {});
    }

    if (item.kind === 'cinema' && !item.isLocal) {
      let cancelled = false;
      probeMediaItem(item).then((info) => {
        if (!cancelled && info) {
          setProbeInfo(info);
          if (defaultQual === 'direct' && transcodingConfig?.autoTranscodeUnsupported !== false) {
            if (info.remuxOnly) setSelectedQuality('remux');
            else if (info.needsTranscode) setSelectedQuality('720p');
          }
        }
      });
      return () => {
        cancelled = true;
      };
    }
  }, [item?.id, transcodingConfig?.defaultQuality, transcodingConfig?.autoTranscodeUnsupported]);

  useEffect(() => {
    if (!item) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [item, onClose]);

  const folderEpisodes = useMemo(() => {
    if (!item || item.kind !== 'cinema') return [];
    if (isTvEpisode(item)) {
      const targetSeries = parseTvEpisodeInfo(item).seriesName.toLowerCase();
      return allItems
        .filter(
          (other) =>
            other.kind === 'cinema' &&
            isTvEpisode(other) &&
            parseTvEpisodeInfo(other).seriesName.toLowerCase() === targetSeries
        )
        .sort((a, b) => {
          const pa = parseTvEpisodeInfo(a);
          const pb = parseTvEpisodeInfo(b);
          const sa = pa.seasonNumber ?? 1;
          const sb = pb.seasonNumber ?? 1;
          if (sa !== sb) return sa - sb;
          const ea = pa.episodeNumber ?? 9999;
          const eb = pb.episodeNumber ?? 9999;
          if (ea !== eb) return ea - eb;
          return a.filename.localeCompare(b.filename, undefined, { numeric: true });
        });
    }
    const targetFolder = getParentFolder(item.relativePath || item.filename);
    if (targetFolder === 'Library Root') return [];
    return allItems
      .filter(
        (other) =>
          other.kind === 'cinema' &&
          getParentFolder(other.relativePath || other.filename) === targetFolder
      )
      .sort((a, b) => getCleanMediaTitle(a).localeCompare(getCleanMediaTitle(b), undefined, { numeric: true }));
  }, [item, allItems]);

  const suggestedItems = useMemo(() => {
    if (!item) return [];
    const myGenres = new Set((item.genres || []).map((g) => g.toLowerCase()));
    return allItems
      .filter((other) => other.id !== item.id && other.kind === item.kind)
      .map((other) => {
        let score = 0;
        if (other.sourceLibrary && other.sourceLibrary === item.sourceLibrary) score += 2;
        for (const g of other.genres || []) {
          if (myGenres.has(g.toLowerCase())) score += 3;
        }
        if (other.year && item.year && String(other.year) === String(item.year)) score += 1;
        if (other.artworkUrl) score += 1;
        return { other, score };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 10)
      .map((entry) => entry.other);
  }, [item, allItems]);

  const availableSeasons = useMemo(() => {
    if (!item || !isTvEpisode(item) || folderEpisodes.length <= 1) return [];
    const set = new Set<number>();
    for (const ep of folderEpisodes) {
      set.add(parseTvEpisodeInfo(ep).seasonNumber ?? 1);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [item, folderEpisodes]);

  const visibleFolderEpisodes = useMemo(() => {
    if (selectedSeasonFilter === 'all' || availableSeasons.length <= 1) {
      return folderEpisodes;
    }
    return folderEpisodes.filter(
      (ep) => (parseTvEpisodeInfo(ep).seasonNumber ?? 1) === selectedSeasonFilter
    );
  }, [folderEpisodes, selectedSeasonFilter, availableSeasons.length]);

  const nextUnwatchedEpisode = useMemo(() => {
    const pool = visibleFolderEpisodes.length > 0 ? visibleFolderEpisodes : folderEpisodes;
    return pool.find((ep) => !isMediaWatched(progressMap[ep.id])) || null;
  }, [visibleFolderEpisodes, folderEpisodes, progressMap]);

  if (!item) return null;

  const isVideo = item.kind === 'cinema';
  const isAudiobook = item.kind === 'audiobook' || item.extension.toLowerCase() === '.m4b';
  const isWideThumb = isTvEpisode(item) || isYouTubeItem(item);
  const savedProgress = progressMap[item.id];
  const hasResume = Boolean(savedProgress && savedProgress.positionSec > 5);

  const heroBackdrop =
    item.backdropUrl ||
    item.artworkUrl ||
    '/src/assets/images/cinema_backdrop_obsidian_1796330621296.jpg';

  const runtimeLabel = item.runtimeMin
    ? `${item.runtimeMin} min`
    : probeInfo?.durationSec
    ? formatDuration(probeInfo.durationSec)
    : null;

  const handleIdentifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifyQuery.trim()) return;
    setIdentifying(true);
    setIdentifyMsg(null);
    try {
      const res = await identifyMetadata({
        kind: item.kind,
        sourceLibrary: item.sourceLibrary,
        title: item.title,
        year: identifyYear.trim() || item.year,
        relativePath: item.relativePath,
        searchQuery: identifyQuery.trim(),
      });
      if (res.record) {
        const ts = Date.now();
        const isServer = item.streamUrl.startsWith('/api/server/');
        onMetadataUpdated?.(item.id, {
          title: res.record.title || item.title,
          year: res.record.year || item.year,
          description: res.record.overview || item.description,
          tagline: res.record.tagline || item.tagline,
          runtimeMin: res.record.runtimeMin || item.runtimeMin,
          cast: res.record.cast || item.cast,
          genres: res.record.genres || item.genres,
          rating: res.record.rating || item.rating,
          artworkUrl: isServer
            ? `/api/server/artwork?id=${encodeURIComponent(item.id)}&t=${ts}`
            : res.record.posterUrl || item.artworkUrl,
          backdropUrl: isServer
            ? `/api/server/artwork?id=${encodeURIComponent(item.id)}&variant=backdrop&t=${ts}`
            : res.record.backdropUrl || item.backdropUrl,
          logoUrl: isServer
            ? `/api/server/artwork?id=${encodeURIComponent(item.id)}&variant=logo&t=${ts}`
            : res.record.logoUrl || item.logoUrl,
        });
        setLogoFailed(false);
        setIdentifyMsg(`Matched via ${res.record.provider || 'Metadata Provider'}.`);
        setShowIdentify(false);
      } else {
        setIdentifyMsg('No match found. Try a shorter title.');
      }
    } catch (err) {
      setIdentifyMsg(err instanceof Error ? err.message : 'Identify failed.');
    } finally {
      setIdentifying(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-[#07090F] text-[#F1F5F9]"
      role="dialog"
      aria-modal="true"
      aria-label={`Details: ${item.title}`}
    >
      {/* Full-Bleed Jellyfin Backdrop Hero */}
      <div className="relative min-h-[420px] w-full overflow-hidden border-b border-[#1E293B] md:min-h-[480px]">
        <img
          src={heroBackdrop}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full object-cover opacity-45"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-[#07090F] via-[#07090F]/82 to-[#07090F]/35" />
        <div className="absolute inset-0 bg-gradient-to-t from-[#07090F] via-transparent to-[#07090F]/55" />

        {/* Top Bar */}
        <div className="relative z-10 mx-auto flex max-w-7xl items-center justify-between gap-4 px-5 pt-[max(1rem,env(safe-area-inset-top))] pb-4 lg:px-10">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-black/50 px-4 py-1.5 text-xs font-medium text-white backdrop-blur-md hover:bg-white/10"
          >
            <ArrowLeft size={15} />
            Back to Library
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Detail Page"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-black/50 text-[#CBD5E1] backdrop-blur-md hover:bg-white/10 hover:text-white"
          >
            <X size={16} />
          </button>
        </div>

        {/* Hero Content */}
        <div className="relative z-10 mx-auto flex max-w-7xl flex-col gap-7 px-5 pt-4 pb-10 md:flex-row md:items-end lg:px-10">
          {/* Poster / Horizontal Thumbnail */}
          <div className={isWideThumb ? 'w-64 shrink-0 sm:w-72 md:w-80' : 'w-40 shrink-0 sm:w-48 md:w-56'}>
            <MediaArtwork
              src={isWideThumb ? item.backdropUrl || item.artworkUrl : item.artworkUrl}
              alt={getCleanMediaTitle(item)}
              kind={item.kind}
              aspectClass={isWideThumb ? 'aspect-video' : 'aspect-[2/3]'}
              className="rounded-xl border border-white/15 shadow-2xl"
              iconSize={40}
            />
          </div>

          {/* Info & Primary Actions */}
          <div className="min-w-0 flex-1 space-y-4">
            {/* Netflix-Style Logo or Fallback Title */}
            {item.logoUrl && !logoFailed ? (
              <img
                src={item.logoUrl}
                alt={getCleanMediaTitle(item)}
                referrerPolicy="no-referrer"
                onError={() => setLogoFailed(true)}
                className="max-h-24 w-auto max-w-md object-contain object-left drop-shadow-2xl md:max-h-32"
              />
            ) : (
              <h1
                className="font-display text-3xl font-extrabold tracking-tight text-white md:text-5xl"
                style={{ textWrap: 'balance' }}
              >
                {getCleanMediaTitle(item)}
              </h1>
            )}

            {/* Metadata Line */}
            <p className="font-mono-data flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#CBD5E1] md:text-sm">
              {[
                item.year ? String(item.year) : null,
                runtimeLabel,
                item.rating ? `★ ${item.rating}` : null,
                item.collectionName || null,
                item.genres?.slice(0, 3).join(', ') || null,
                item.extension.replace('.', '').toUpperCase(),
                formatBytes(item.sizeBytes),
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>

            {item.tagline && (
              <p className="text-sm italic text-[#94A3B8]">&ldquo;{item.tagline}&rdquo;</p>
            )}

            {item.description ? (
              <p className="max-w-3xl text-sm leading-relaxed text-[#E2E8F0]">
                {item.description}
              </p>
            ) : (
              <p className="text-xs text-[#94A3B8]">
                {item.seriesName
                  ? `${item.seriesName}${item.seasonNumber ? ` · Season ${item.seasonNumber}` : ''}${
                      item.episodeNumber ? ` Episode ${item.episodeNumber}` : ''
                    }`
                  : getParentFolder(item.relativePath || item.filename)}
              </p>
            )}

            {item.cast && item.cast.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-[#94A3B8]">
                <span className="font-semibold text-[#CBD5E1]">Starring:</span>
                {item.cast.map((actor, idx) => (
                  <React.Fragment key={`${actor}_${idx}`}>
                    {onOpenActor ? (
                      <button
                        type="button"
                        onClick={() => onOpenActor(actor)}
                        className="text-left text-[#CBD5E1] underline-offset-2 transition-colors hover:text-[#38BDF8] hover:underline"
                      >
                        {actor}
                      </button>
                    ) : (
                      <span>{actor}</span>
                    )}
                    {idx < item.cast!.length - 1 && (
                      <span aria-hidden="true" className="text-[#64748B]">
                        ·
                      </span>
                    )}
                  </React.Fragment>
                ))}
              </div>
            )}

            {/* Primary Controls */}
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  if (isVideo) onPlayVideo(item, selectedQuality);
                  else onOpenBookOrAudio(item);
                }}
                className="inline-flex h-11 items-center gap-2 rounded-lg bg-white px-6 text-sm font-semibold text-[#07090F] transition-transform hover:scale-[1.02] hover:bg-[#E2E8F0] whitespace-nowrap shrink-0"
              >
                {isVideo ? (
                  <Play size={16} fill="currentColor" />
                ) : isAudiobook ? (
                  <Headphones size={16} />
                ) : (
                  <BookOpen size={16} />
                )}
                {isVideo
                  ? hasResume
                    ? `Resume · ${formatDuration(savedProgress!.positionSec)}`
                    : 'Play'
                  : isAudiobook
                  ? 'Listen'
                  : 'Open Reader'}
              </button>

              {isVideo && onToggleWatched && (() => {
                const watched = isMediaWatched(savedProgress);
                return (
                  <button
                    type="button"
                    onClick={() => onToggleWatched(item, !watched)}
                    className={`inline-flex h-11 items-center gap-1.5 rounded-lg border px-4 text-xs font-semibold backdrop-blur-md transition-colors whitespace-nowrap shrink-0 ${
                      watched
                        ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                        : 'border-white/15 bg-black/45 text-[#F1F5F9] hover:bg-white/10'
                    }`}
                  >
                    <Check size={14} strokeWidth={watched ? 3 : 2} />
                    {watched ? 'Watched' : 'Mark Watched'}
                  </button>
                );
              })()}

              {isVideo && (item.trailerKey || item.trailerUrl) && (
                <button
                  type="button"
                  onClick={() => setShowTrailer(true)}
                  className="inline-flex h-11 items-center gap-1.5 rounded-lg border border-[#38BDF8]/40 bg-[#38BDF8]/15 px-4 text-xs font-semibold text-[#38BDF8] backdrop-blur-md hover:bg-[#38BDF8]/25 whitespace-nowrap shrink-0"
                >
                  <Film size={14} />
                  Watch Trailer
                </button>
              )}

              {isVideo && onStartWatchParty && (
                <button
                  type="button"
                  onClick={() => onStartWatchParty(item)}
                  className="inline-flex h-11 items-center gap-1.5 rounded-lg border border-white/15 bg-black/45 px-4 text-xs font-semibold text-[#F1F5F9] backdrop-blur-md hover:border-[#38BDF8]/50 hover:bg-white/10 whitespace-nowrap shrink-0"
                >
                  <Users size={14} className="text-[#38BDF8]" />
                  Watch Party
                </button>
              )}

              {isVideo && !item.isLocal && (
                <div className="flex h-11 items-center gap-2 rounded-lg border border-white/15 bg-black/45 px-3 backdrop-blur-md">
                  <Cpu size={14} className="text-[#38BDF8]" />
                  <select
                    aria-label="Stream Quality"
                    value={selectedQuality}
                    onChange={(e) => setSelectedQuality(e.target.value as TranscodeQuality)}
                    className="bg-transparent font-mono-data text-xs text-white focus:outline-none"
                  >
                    <option value="direct" className="bg-[#0A0D14]">
                      Auto (Direct / HLS Fallback)
                    </option>
                    <option value="remux" className="bg-[#0A0D14]">
                      Direct Stream Remux (Copy Video + AAC)
                    </option>
                    <option value="1080p" className="bg-[#0A0D14]">
                      HLS Transcode 1080p
                    </option>
                    <option value="720p" className="bg-[#0A0D14]">
                      HLS Transcode 720p
                    </option>
                    <option value="480p" className="bg-[#0A0D14]">
                      HLS Transcode 480p
                    </option>
                    <option value="360p" className="bg-[#0A0D14]">
                      HLS Transcode 360p (Data Saver)
                    </option>
                  </select>
                </div>
              )}

              {!item.isLocal && (
                <button
                  type="button"
                  onClick={() => setShowIdentify((v) => !v)}
                  className="inline-flex h-11 items-center gap-1.5 rounded-lg border border-white/15 bg-black/45 px-4 text-xs font-medium text-[#F1F5F9] backdrop-blur-md hover:bg-white/10 whitespace-nowrap shrink-0"
                >
                  <Search size={14} />
                  Identify
                </button>
              )}

              {onOpenMetadataEditor && (
                <button
                  type="button"
                  onClick={() => onOpenMetadataEditor(item)}
                  className="inline-flex h-11 items-center gap-1.5 rounded-lg border border-white/15 bg-black/45 px-4 text-xs font-medium text-[#F1F5F9] backdrop-blur-md hover:bg-white/10 whitespace-nowrap shrink-0"
                >
                  <Edit3 size={14} />
                  Edit Metadata
                </button>
              )}

              {(item.downloadUrl || (!item.isLocal && item.streamUrl)) && (
                <>
                  <a
                    href={item.downloadUrl || item.streamUrl}
                    download={item.filename}
                    className="inline-flex h-11 items-center gap-1.5 rounded-lg border border-white/15 bg-black/45 px-4 text-xs font-medium text-[#F1F5F9] backdrop-blur-md hover:bg-white/10 whitespace-nowrap shrink-0"
                  >
                    <Download size={14} />
                    Download
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      const targetUrl = item.streamUrl.startsWith('http')
                        ? item.streamUrl
                        : `${window.location.origin}${item.streamUrl}`;
                      navigator.clipboard?.writeText(targetUrl).catch(() => {});
                      setCopiedStreamUrl(true);
                      window.setTimeout(() => setCopiedStreamUrl(false), 2000);
                    }}
                    title="Copy direct stream URL for VLC / Infuse / MPV"
                    className={`inline-flex h-11 items-center gap-1.5 rounded-lg border px-4 text-xs font-medium backdrop-blur-md whitespace-nowrap shrink-0 ${
                      copiedStreamUrl
                        ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                        : 'border-white/15 bg-black/45 text-[#F1F5F9] hover:bg-white/10'
                    }`}
                  >
                    {copiedStreamUrl ? <Check size={14} /> : <Copy size={14} />}
                    {copiedStreamUrl ? 'Copied URL' : 'Copy Stream'}
                  </button>
                </>
              )}

              {onToggleOffline && !item.isLocal && (
                <button
                  type="button"
                  disabled={isOfflineDownloading}
                  onClick={() => onToggleOffline(item)}
                  className={`inline-flex h-11 items-center gap-1.5 rounded-lg border px-4 text-xs font-medium backdrop-blur-md whitespace-nowrap shrink-0 ${
                    isOfflinePinned
                      ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                      : 'border-white/15 bg-black/45 text-[#F1F5F9] hover:bg-white/10'
                  }`}
                >
                  {isOfflineDownloading ? (
                    <RefreshCw size={14} className="animate-spin" />
                  ) : isOfflinePinned ? (
                    <Check size={14} />
                  ) : (
                    <HardDriveDownload size={14} />
                  )}
                  {isOfflineDownloading
                    ? 'Caching...'
                    : isOfflinePinned
                    ? 'Saved Offline'
                    : 'Save Offline'}
                </button>
              )}

              {onAddToCollection && collections.length > 0 && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowCollectionMenu((v) => !v)}
                    className="inline-flex h-11 items-center gap-1.5 rounded-lg border border-white/15 bg-black/45 px-4 text-xs font-medium text-[#F1F5F9] backdrop-blur-md hover:bg-white/10 whitespace-nowrap shrink-0"
                  >
                    <FolderPlus size={14} />
                    Add to List
                  </button>
                  {showCollectionMenu && (
                    <div className="absolute left-0 top-12 z-30 w-56 rounded-xl border border-[#1E293B] bg-[#0B0F18] p-1.5 shadow-2xl">
                      {collections
                        .filter((c) => c.kind !== 'smart')
                        .map((col) => {
                          const has = col.itemIds.includes(item.id);
                          return (
                            <button
                              key={col.id}
                              type="button"
                              onClick={() => {
                                onAddToCollection(col.id, item.id);
                                setShowCollectionMenu(false);
                              }}
                              className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs text-[#F1F5F9] hover:bg-[#161D2D]"
                            >
                              <span className="truncate">{col.name}</span>
                              {has && <Check size={12} className="text-emerald-400 shrink-0" />}
                            </button>
                          );
                        })}
                      {collections.filter((c) => c.kind !== 'smart').length === 0 && (
                        <p className="px-3 py-2 text-[11px] text-[#94A3B8]">
                          Create a custom list in Collections first.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {!item.isLocal && (
                <button
                  type="button"
                  onClick={async () => {
                    await addToWatchlist({
                      id: item.id,
                      title: item.title,
                      mediaType: isTvEpisode(item) ? 'tv' : 'movie',
                      year: item.year ? String(item.year) : undefined,
                      posterUrl: item.artworkUrl,
                      overview: item.description,
                      status: 'grabbed',
                    });
                    setWatchlistAdded(true);
                  }}
                  className={`inline-flex h-11 items-center gap-1.5 rounded-lg border px-4 text-xs font-medium backdrop-blur-md whitespace-nowrap shrink-0 ${
                    watchlistAdded
                      ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                      : 'border-white/15 bg-black/45 text-[#F1F5F9] hover:bg-white/10'
                  }`}
                >
                  {watchlistAdded ? <Check size={14} /> : <BookmarkPlus size={14} />}
                  {watchlistAdded ? 'In Watchlist' : 'Watchlist'}
                </button>
              )}

              {!item.isLocal && item.streamUrl.startsWith('/api/server/') && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowSharePanel((v) => !v)}
                    className={`inline-flex h-11 items-center gap-1.5 rounded-lg border px-4 text-xs font-medium backdrop-blur-md whitespace-nowrap shrink-0 ${
                      showSharePanel
                        ? 'border-[#38BDF8]/50 bg-[#38BDF8]/20 text-white'
                        : 'border-white/15 bg-black/45 text-[#F1F5F9] hover:bg-white/10'
                    }`}
                  >
                    <Share2 size={14} />
                    Share Link
                  </button>
                  {showSharePanel && (
                    <div className="absolute right-0 top-12 z-30 w-80 space-y-3 rounded-xl border border-[#1E293B] bg-[#0B0F18] p-3.5 shadow-2xl">
                      <p className="text-xs font-semibold text-[#F1F5F9]">Create Expiring Guest Link</p>
                      <div className="flex items-center gap-2">
                        <select
                          aria-label="Share Expiration"
                          value={shareTtlHours}
                          onChange={(e) => setShareTtlHours(Number(e.target.value))}
                          className="h-8 flex-1 rounded-lg border border-[#1E293B] bg-[#111622] px-2 text-xs text-[#F1F5F9]"
                        >
                          <option value={1}>Expires in 1 hour</option>
                          <option value={24}>Expires in 24 hours</option>
                          <option value={168}>Expires in 7 days</option>
                        </select>
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await createShareLink({
                              targetType: 'item',
                              targetId: item.id,
                              title: item.title,
                              ttlHours: shareTtlHours,
                            });
                            setShareLinks(res.shares.filter((s) => s.targetId === item.id));
                          }}
                          className="h-8 rounded-lg bg-[#2563EB] px-3 text-xs font-semibold text-white hover:bg-[#3B82F6]"
                        >
                          Generate
                        </button>
                      </div>
                      {shareLinks.length > 0 && (
                        <div className="max-h-40 space-y-1.5 overflow-y-auto pt-1">
                          {shareLinks.map((sh) => {
                            const shareUrl = `${window.location.origin}/?share=${encodeURIComponent(sh.token)}`;
                            return (
                              <div
                                key={sh.token}
                                className="flex items-center justify-between gap-2 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 py-1.5 text-[11px]"
                              >
                                <span className="font-mono-data truncate text-[#CBD5E1]">
                                  ?share={sh.token.slice(0, 8)}… · exp {new Date(sh.expiresAt).toLocaleDateString()}
                                </span>
                                <div className="flex shrink-0 items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      navigator.clipboard?.writeText(shareUrl).catch(() => {});
                                      setCopiedShareToken(sh.token);
                                      window.setTimeout(() => setCopiedShareToken(null), 2000);
                                    }}
                                    className="rounded p-1 text-[#38BDF8] hover:bg-white/10"
                                    title="Copy Share URL"
                                  >
                                    {copiedShareToken === sh.token ? <Check size={12} /> : <Copy size={12} />}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      const updated = await revokeShareLink(sh.token);
                                      setShareLinks(updated.filter((s) => s.targetId === item.id));
                                    }}
                                    className="rounded p-1 text-[#94A3B8] hover:text-rose-400"
                                    title="Revoke Share Link"
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-2.5 pt-1">
              <div className="flex flex-wrap items-center gap-3">
                {probeInfo?.available && (
                  <p className="font-mono-data text-[11px] text-[#94A3B8] tabular-nums">
                    Media Info ·{' '}
                    {[
                      probeInfo.videoCodec
                        ? `Video ${probeInfo.videoCodec.toUpperCase()}${probeInfo.pixelFormat ? ` (${probeInfo.pixelFormat})` : ''}`
                        : null,
                      probeInfo.width && probeInfo.height
                        ? `${probeInfo.width}×${probeInfo.height}`
                        : null,
                      probeInfo.fps ? `${probeInfo.fps} fps` : null,
                      probeInfo.audioCodec ? `Audio ${probeInfo.audioCodec.toUpperCase()}` : null,
                      probeInfo.bitrateKbps ? `${probeInfo.bitrateKbps} kbps` : null,
                      probeInfo.introChapter
                        ? 'Intro Chapter Detected'
                        : probeInfo.chapters && probeInfo.chapters.length > 0
                        ? `${probeInfo.chapters.length} Chapters`
                        : null,
                      probeInfo.remuxOnly
                        ? 'Recommended: Direct Stream Remux'
                        : probeInfo.needsTranscode
                        ? 'Recommended: HLS Transcode 720p'
                        : 'Direct Play Ready',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                )}

                <button
                  type="button"
                  onClick={() => setShowTechSpecs((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-black/45 px-3 py-1 text-[11px] font-medium text-[#CBD5E1] transition-colors hover:border-[#38BDF8]/50 hover:text-white whitespace-nowrap shrink-0"
                >
                  <FileText size={12} className="text-[#38BDF8]" />
                  {showTechSpecs ? 'Hide File & Track Specs' : 'Inspect File & Tracks'}
                  <ChevronDown
                    size={12}
                    className={`transition-transform ${showTechSpecs ? 'rotate-180' : ''}`}
                  />
                </button>
              </div>

              {showTechSpecs && (
                <div className="rounded-xl border border-[#1E293B] bg-[#0B0F18]/90 p-4 text-xs shadow-xl backdrop-blur-md">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#1E293B] pb-2.5">
                    <span className="font-semibold text-[#F1F5F9]">
                      File &amp; Stream Technical Breakdown
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const lines = [
                          `Title: ${getCleanMediaTitle(item)}`,
                          `File: ${item.relativePath || item.filename}`,
                          `Container: ${probeInfo?.container || item.extension.replace('.', '').toUpperCase()}`,
                          `Size: ${formatBytes(item.sizeBytes)}`,
                          runtimeLabel ? `Runtime: ${runtimeLabel}` : '',
                          probeInfo?.videoCodec
                            ? `Video: ${probeInfo.videoCodec.toUpperCase()} ${probeInfo.width || '?'}x${probeInfo.height || '?'} ${probeInfo.fps ? `@ ${probeInfo.fps} fps` : ''} ${probeInfo.pixelFormat ? `(${probeInfo.pixelFormat})` : ''}`
                            : '',
                          probeInfo?.bitrateKbps ? `Bitrate: ${probeInfo.bitrateKbps} kbps` : '',
                          probeInfo?.audioTracks?.length
                            ? `Audio Tracks: ${probeInfo.audioTracks
                                .map(
                                  (a) =>
                                    `#${a.streamIndex} ${a.language.toUpperCase()} ${a.codec.toUpperCase()} ${a.channels}ch${a.title ? ` (${a.title})` : ''}`
                                )
                                .join(' | ')}`
                            : '',
                          probeInfo?.subtitleTracks?.length
                            ? `Subtitles: ${probeInfo.subtitleTracks
                                .map(
                                  (s) =>
                                    `#${s.streamIndex} ${s.language.toUpperCase()} ${s.codec.toUpperCase()}${s.title ? ` (${s.title})` : ''}`
                                )
                                .join(' | ')}`
                            : '',
                        ]
                          .filter(Boolean)
                          .join('\n');
                        navigator.clipboard?.writeText(lines).catch(() => {});
                        setCopiedSpecs(true);
                        window.setTimeout(() => setCopiedSpecs(false), 2000);
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                        copiedSpecs
                          ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                          : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1] hover:border-[#38BDF8] hover:text-white'
                      }`}
                    >
                      {copiedSpecs ? <Check size={12} /> : <Copy size={12} />}
                      {copiedSpecs ? 'Copied Specs' : 'Copy Technical Specs'}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 font-mono-data text-[11px] tabular-nums">
                    <div>
                      <p className="text-[#64748B]">Relative Path</p>
                      <p className="mt-0.5 break-all text-[#E2E8F0]">
                        {item.relativePath || item.filename}
                      </p>
                    </div>
                    <div>
                      <p className="text-[#64748B]">Container &amp; Size</p>
                      <p className="mt-0.5 text-[#E2E8F0]">
                        {(probeInfo?.container || item.extension.replace('.', '')).toUpperCase()} ·{' '}
                        {formatBytes(item.sizeBytes)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[#64748B]">Video Stream</p>
                      <p className="mt-0.5 text-[#E2E8F0]">
                        {probeInfo?.videoCodec
                          ? `${probeInfo.videoCodec.toUpperCase()} · ${probeInfo.width || '?'}×${probeInfo.height || '?'}${probeInfo.fps ? ` · ${probeInfo.fps} fps` : ''}${probeInfo.pixelFormat ? ` · ${probeInfo.pixelFormat}` : ''}`
                          : 'Not probed (browser native)'}
                      </p>
                    </div>
                    <div>
                      <p className="text-[#64748B]">Bitrate &amp; Play Mode</p>
                      <p className="mt-0.5 text-[#E2E8F0]">
                        {probeInfo?.bitrateKbps ? `${probeInfo.bitrateKbps} kbps` : 'Variable'} ·{' '}
                        {probeInfo?.remuxOnly
                          ? 'Remux Suggested'
                          : probeInfo?.needsTranscode
                          ? 'HLS Transcode Suggested'
                          : 'Direct Play'}
                      </p>
                    </div>
                  </div>

                  {probeInfo?.audioTracks && probeInfo.audioTracks.length > 0 && (
                    <div className="mt-3 border-t border-[#1E293B] pt-2.5">
                      <p className="mb-1.5 text-[11px] font-semibold text-[#94A3B8]">
                        Audio Streams ({probeInfo.audioTracks.length})
                      </p>
                      <div className="flex flex-wrap gap-2 font-mono-data text-[11px] text-[#CBD5E1] tabular-nums">
                        {probeInfo.audioTracks.map((trk) => (
                          <span
                            key={`aud_${trk.streamIndex}`}
                            className="rounded-md border border-[#1E293B] bg-[#111622] px-2 py-1"
                          >
                            #{trk.streamIndex} · {trk.language.toUpperCase()} ·{' '}
                            {trk.codec.toUpperCase()} · {trk.channels}ch
                            {trk.title ? ` · ${trk.title}` : ''}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {probeInfo?.subtitleTracks && probeInfo.subtitleTracks.length > 0 && (
                    <div className="mt-3 border-t border-[#1E293B] pt-2.5">
                      <p className="mb-1.5 text-[11px] font-semibold text-[#94A3B8]">
                        Embedded Subtitles ({probeInfo.subtitleTracks.length})
                      </p>
                      <div className="flex flex-wrap gap-2 font-mono-data text-[11px] text-[#CBD5E1] tabular-nums">
                        {probeInfo.subtitleTracks.map((sub) => (
                          <span
                            key={`sub_${sub.streamIndex}`}
                            className="rounded-md border border-[#1E293B] bg-[#111622] px-2 py-1"
                          >
                            #{sub.streamIndex} · {sub.language.toUpperCase()} ·{' '}
                            {sub.codec.toUpperCase()} · {sub.textBased ? 'Text' : 'Bitmap'}
                            {sub.title ? ` · ${sub.title}` : ''}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Inline Identify Bar */}
      {showIdentify && (
        <div className="border-b border-[#1E293B] bg-[#0B0F18]">
          <form
            onSubmit={handleIdentifySubmit}
            className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-5 py-3.5 lg:px-10"
          >
            <span className="text-xs font-medium text-[#94A3B8]">Fix Match / Identify:</span>
            <input
              type="text"
              value={identifyQuery}
              onChange={(e) => setIdentifyQuery(e.target.value)}
              placeholder="Exact movie, series, or title name..."
              className="h-9 min-w-[220px] flex-1 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs text-[#F1F5F9]"
            />
            <input
              type="text"
              value={identifyYear}
              onChange={(e) => setIdentifyYear(e.target.value)}
              placeholder="Year"
              className="h-9 w-24 rounded-lg border border-[#1E293B] bg-[#111622] px-3 font-mono-data text-xs text-[#F1F5F9]"
            />
            <button
              type="submit"
              disabled={identifying}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
            >
              <RefreshCw size={12} className={identifying ? 'animate-spin' : ''} />
              {identifying ? 'Searching...' : 'Search & Apply'}
            </button>
            <button
              type="button"
              disabled={identifying}
              onClick={async () => {
                if (!identifyQuery.trim()) return;
                setIdentifying(true);
                setIdentifyMsg(null);
                try {
                  const matches = await searchAniList(identifyQuery.trim(), 'ANIME');
                  const top = matches[0];
                  if (!top) {
                    setIdentifyMsg('No AniList anime match found.');
                  } else {
                    await editItemMetadata({
                      id: item.id,
                      kind: item.kind,
                      sourceLibrary: item.sourceLibrary,
                      relativePath: item.relativePath,
                      title: top.title,
                      year: top.year ? String(top.year) : undefined,
                      overview: top.description || undefined,
                      genres: top.genres,
                      rating: top.averageScore ? (top.averageScore / 10).toFixed(1) : undefined,
                      posterUrl: top.coverImage,
                      backdropUrl: top.bannerImage,
                    });
                    onMetadataUpdated?.(item.id, {
                      title: top.title,
                      year: top.year ? String(top.year) : item.year,
                      description: top.description || item.description,
                      genres: top.genres && top.genres.length > 0 ? top.genres : item.genres,
                      rating: top.averageScore ? (top.averageScore / 10).toFixed(1) : item.rating,
                      artworkUrl: top.coverImage || item.artworkUrl,
                      backdropUrl: top.bannerImage || item.backdropUrl,
                    });
                    setIdentifyMsg(`Synced with AniList: ${top.title}`);
                  }
                } catch (err) {
                  setIdentifyMsg(err instanceof Error ? err.message : 'AniList lookup failed.');
                } finally {
                  setIdentifying(false);
                }
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#38BDF8]/40 bg-[#38BDF8]/10 px-3.5 text-xs font-medium text-[#38BDF8] hover:bg-[#38BDF8]/20 disabled:opacity-50"
            >
              <Sparkles size={12} />
              AniList Anime
            </button>
            {identifyMsg && <span className="text-xs text-emerald-300">{identifyMsg}</span>}
          </form>
        </div>
      )}

      {/* Body Sections: Episodes / Folder List & More Like This */}
      <div className="mx-auto max-w-7xl space-y-10 px-5 py-8 lg:px-10">
        {folderEpisodes.length > 1 && (
          <section className="space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2">
                  <Tv size={17} className="text-[#38BDF8]" />
                  <h2 className="font-display text-lg font-bold text-[#F1F5F9]">
                    Episodes &amp; Related Files ({visibleFolderEpisodes.length})
                  </h2>
                </div>
                {availableSeasons.length > 1 && (
                  <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] p-0.5">
                    <button
                      type="button"
                      onClick={() => setSelectedSeasonFilter('all')}
                      className={`rounded-md px-2.5 py-1 font-mono-data text-[11px] font-medium transition-colors whitespace-nowrap ${
                        selectedSeasonFilter === 'all'
                          ? 'bg-[#2563EB] text-white'
                          : 'text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      All
                    </button>
                    {availableSeasons.map((seasonNum) => (
                      <button
                        key={seasonNum}
                        type="button"
                        onClick={() => setSelectedSeasonFilter(seasonNum)}
                        className={`rounded-md px-2.5 py-1 font-mono-data text-[11px] font-medium transition-colors whitespace-nowrap ${
                          selectedSeasonFilter === seasonNum
                            ? 'bg-[#2563EB] text-white'
                            : 'text-[#94A3B8] hover:text-white'
                        }`}
                      >
                        S{seasonNum}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {nextUnwatchedEpisode && (
                <button
                  type="button"
                  onClick={() => onPlayVideo(nextUnwatchedEpisode, selectedQuality)}
                  className="inline-flex h-9 items-center gap-1.5 self-start rounded-lg bg-[#2563EB] px-3.5 text-xs font-semibold text-white hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
                >
                  <Play size={13} fill="currentColor" />
                  Play Next Unwatched
                </button>
              )}
            </div>
            <div className="divide-y divide-[#1E293B] overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
              {visibleFolderEpisodes.map((ep, idx) => {
                const isCurrent = ep.id === item.id;
                const epProg = progressMap[ep.id];
                const epWatched = isMediaWatched(epProg);
                const epPct =
                  epProg && epProg.durationSec > 0
                    ? Math.min(100, Math.round((epProg.positionSec / epProg.durationSec) * 100))
                    : 0;
                const tvInfo = isTvEpisode(ep) ? parseTvEpisodeInfo(ep) : null;
                const epCode =
                  tvInfo?.seasonNumber != null && tvInfo?.episodeNumber != null
                    ? `S${String(tvInfo.seasonNumber).padStart(2, '0')}E${String(tvInfo.episodeNumber).padStart(2, '0')}`
                    : null;

                return (
                  <div
                    key={ep.id}
                    className={`flex items-center justify-between gap-4 px-4 py-3 ${
                      isCurrent ? 'bg-[#2563EB]/12' : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectSuggestion(ep)}
                      className="flex min-w-0 flex-1 items-center gap-4 text-left"
                    >
                      <span className="font-mono-data w-12 shrink-0 text-xs text-[#94A3B8]">
                        {epCode || idx + 1}
                      </span>
                      <div className="relative h-14 w-24 shrink-0 overflow-hidden rounded-lg border border-[#1E293B] bg-[#0A0D14]">
                        <MediaArtwork
                          src={ep.thumbUrl || ep.backdropUrl || ep.artworkUrl}
                          alt={getCleanMediaTitle(ep)}
                          kind="cinema"
                          aspectClass="aspect-video"
                          iconSize={16}
                        />
                        {epPct > 0 && (
                          <div className="absolute right-0 bottom-0 left-0 h-1 bg-black/60">
                            <div
                              className={`h-full ${epWatched ? 'bg-emerald-400' : 'bg-[#2563EB]'}`}
                              style={{ width: `${epPct}%` }}
                            />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p
                            className={`truncate text-sm font-medium ${
                              isCurrent ? 'text-[#38BDF8]' : 'text-[#F1F5F9]'
                            }`}
                          >
                            {getCleanMediaTitle(ep)}
                          </p>
                          {epWatched && (
                            <span className="inline-flex items-center gap-0.5 font-mono-data text-[11px] font-medium text-emerald-400 shrink-0">
                              <Check size={11} />
                              Watched
                            </span>
                          )}
                        </div>
                        <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                          {tvInfo ? `${tvInfo.seriesName} · ` : ''}
                          {ep.extension.replace('.', '').toUpperCase()} · {formatBytes(ep.sizeBytes)}
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => onPlayVideo(ep, selectedQuality)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 text-xs font-medium text-white hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
                    >
                      <Play size={13} fill="currentColor" />
                      Play
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {suggestedItems.length > 0 && (
          <section className="space-y-4">
            <h2 className="font-display text-lg font-bold text-[#F1F5F9]">More Like This</h2>
            <div className="flex gap-4 overflow-x-auto pb-2">
              {suggestedItems.map((sug) => {
                const sugWide = isTvEpisode(sug) || isYouTubeItem(sug);
                const aspectClass = sugWide ? 'aspect-video' : 'aspect-[2/3]';
                const widthClass = sugWide ? 'w-56' : 'w-40';
                const cleanSugTitle = getCleanMediaTitle(sug);
                return (
                  <button
                    key={sug.id}
                    type="button"
                    onClick={() => onSelectSuggestion(sug)}
                    className={`group ${widthClass} shrink-0 text-left`}
                  >
                    <div className="relative overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
                      <MediaArtwork
                        src={sugWide ? sug.thumbUrl || sug.backdropUrl || sug.artworkUrl : sug.artworkUrl || sug.thumbUrl}
                        alt={cleanSugTitle}
                        kind={sug.kind}
                        aspectClass={aspectClass}
                        className="transition-transform duration-300 group-hover:scale-105"
                      />
                      {sugWide && sug.logoUrl && (
                        <>
                          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/80 to-transparent" />
                          <img
                            src={sug.logoUrl}
                            alt=""
                            referrerPolicy="no-referrer"
                            className="pointer-events-none absolute bottom-2 left-2.5 max-h-8 max-w-[70%] object-contain drop-shadow-lg"
                          />
                        </>
                      )}
                    </div>
                    <p className="mt-2 truncate text-sm font-medium text-[#F1F5F9] group-hover:text-white">
                      {cleanSugTitle}
                    </p>
                    <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                      {[
                        isTvEpisode(sug) ? parseTvEpisodeInfo(sug).seriesName : null,
                        sug.year ? String(sug.year) : null,
                        sug.rating ? `★ ${sug.rating}` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ') || sug.extension.replace('.', '').toUpperCase()}
                    </p>
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </div>

      {/* Inline Trailer Modal Overlay */}
      {showTrailer && (() => {
        const ytKey =
          item.trailerKey ||
          (item.trailerUrl ? extractYouTubeVideoId(item.trailerUrl) : null);
        if (!ytKey) return null;
        return (
          <div
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 p-4 backdrop-blur-md"
            role="dialog"
            aria-modal="true"
            aria-label={`${getCleanMediaTitle(item)} Trailer`}
          >
            <div className="w-full max-w-4xl space-y-3">
              <div className="flex items-center justify-between">
                <p className="font-display text-sm font-bold text-white">
                  {getCleanMediaTitle(item)} · Official Trailer
                </p>
                <button
                  type="button"
                  onClick={() => setShowTrailer(false)}
                  aria-label="Close Trailer"
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-[#111622] text-white hover:bg-[#1E293B]"
                >
                  <X size={16} />
                </button>
              </div>
              <div className="aspect-video w-full overflow-hidden rounded-2xl border border-[#1E293B] bg-black shadow-2xl">
                <iframe
                  src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(ytKey)}?autoplay=1&rel=0`}
                  title={`${getCleanMediaTitle(item)} Trailer`}
                  allow="autoplay; encrypted-media; picture-in-picture"
                  allowFullScreen
                  className="h-full w-full border-0"
                />
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
