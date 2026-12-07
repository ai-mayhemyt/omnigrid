import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Download,
  Edit3,
  Film,
  FolderOpen,
  Grid,
  Image as ImageIcon,
  Info,
  Maximize2,
  Pause,
  Play,
  RefreshCw,
  Settings,
  Smartphone,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { MediaItem } from '../types/omnigrid';
import { formatBytes } from '../utils/format';

interface ShortsViewProps {
  items: MediaItem[];
  hasGalleryDir: boolean;
  youtubeShortsCount?: number;
  isRefreshing?: boolean;
  isOrganizing?: boolean;
  organizeNotice?: string | null;
  onOpenDetail: (item: MediaItem) => void;
  onEditMetadata?: (item: MediaItem) => void;
  onOpenTheater?: (item: MediaItem) => void;
  onRefresh?: () => void;
  onOrganizeToGallery?: () => void;
  onGoToSettings: () => void;
  onOpenLocalFiles: () => void;
}

export const ShortsView: React.FC<ShortsViewProps> = ({
  items,
  hasGalleryDir,
  youtubeShortsCount = 0,
  isRefreshing = false,
  isOrganizing = false,
  organizeNotice = null,
  onOpenDetail,
  onEditMetadata,
  onOpenTheater,
  onRefresh,
  onOrganizeToGallery,
  onGoToSettings,
  onOpenLocalFiles,
}) => {
  const [viewMode, setViewMode] = useState<'feed' | 'grid'>('feed');
  const [filterKind, setFilterKind] = useState<'all' | 'videos' | 'images'>('all');
  const [activeIndex, setActiveIndex] = useState(0);
  const [muted, setMuted] = useState(false);
  const [pausedByTap, setPausedByTap] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<MediaItem | null>(null);

  const feedContainerRef = useRef<HTMLDivElement | null>(null);
  const slideRefs = useRef<Array<HTMLDivElement | null>>([]);
  const videoRefs = useRef<Array<HTMLVideoElement | null>>([]);

  const filteredItems = useMemo(() => {
    if (filterKind === 'videos') return items.filter((i) => i.mediaType !== 'image');
    if (filterKind === 'images') return items.filter((i) => i.mediaType === 'image');
    return items;
  }, [items, filterKind]);

  const videoCount = useMemo(() => items.filter((i) => i.mediaType !== 'image').length, [items]);
  const imageCount = useMemo(() => items.filter((i) => i.mediaType === 'image').length, [items]);

  useEffect(() => {
    if (activeIndex >= filteredItems.length && filteredItems.length > 0) {
      setActiveIndex(0);
    }
  }, [filteredItems.length, activeIndex]);

  // Snap-scroll IntersectionObserver for TikTok/Shorts auto-play behavior
  useEffect(() => {
    if (viewMode !== 'feed' || filteredItems.length === 0) return;
    const container = feedContainerRef.current;
    if (!container) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
            const idxStr = entry.target.getAttribute('data-index');
            if (idxStr !== null) {
              const idx = Number(idxStr);
              if (Number.isFinite(idx)) {
                setActiveIndex(idx);
                setPausedByTap(false);
              }
            }
          }
        }
      },
      { root: container, threshold: 0.65 }
    );

    slideRefs.current.forEach((el) => {
      if (el) observer.observe(el);
    });

    return () => observer.disconnect();
  }, [viewMode, filteredItems.length]);

  // Synchronize active video playback cleanly
  useEffect(() => {
    if (viewMode !== 'feed') {
      videoRefs.current.forEach((v) => v?.pause());
      return;
    }
    videoRefs.current.forEach((v, idx) => {
      if (!v) return;
      v.muted = muted;
      if (idx === activeIndex && !pausedByTap) {
        v.play().catch(() => {
          // If unmuted autoplay is blocked, retry muted
          v.muted = true;
          setMuted(true);
          v.play().catch(() => {});
        });
      } else {
        v.pause();
      }
    });
  }, [activeIndex, muted, pausedByTap, viewMode, filteredItems]);

  const scrollToSlide = (targetIdx: number) => {
    const clamped = Math.max(0, Math.min(filteredItems.length - 1, targetIdx));
    setActiveIndex(clamped);
    setPausedByTap(false);
    slideRefs.current[clamped]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  useEffect(() => {
    if (viewMode !== 'feed' || filteredItems.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        scrollToSlide(activeIndex + 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        scrollToSlide(activeIndex - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const getBadgeLabel = (item: MediaItem): string => {
    const text = `${item.relativePath} ${item.title}`.toLowerCase();
    if (item.mediaType === 'image') return 'Gallery Photo';
    if (text.includes('tiktok')) return 'TikTok';
    if (item.sourceLibrary === 'gallery') return 'Gallery Clip';
    return 'YouTube Short';
  };

  return (
    <div className="space-y-5 pb-6">
      {/* Header Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F1F5F9]">
            Shorts, TikTok &amp; Gallery
          </h1>
          <p className="text-xs text-[#94A3B8]">
            Vertical 9:16 swipe feed powered by MediaGrabber Gallery, TikTok grabs &amp; YouTube
            Shorts ({items.length} items).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] p-1">
            <button
              type="button"
              onClick={() => setViewMode('feed')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                viewMode === 'feed'
                  ? 'bg-[#EC4899] text-white'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              <Smartphone size={13} />
              Vertical Feed
            </button>
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                viewMode === 'grid'
                  ? 'bg-[#EC4899] text-white'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              <Grid size={13} />
              Gallery Grid ({items.length})
            </button>
          </div>

          <div className="flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] p-1">
            {(
              [
                { id: 'all', label: `All (${items.length})` },
                { id: 'videos', label: `Clips (${videoCount})` },
                { id: 'images', label: `Photos (${imageCount})` },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilterKind(f.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  filterKind === f.id
                    ? 'bg-[#1E293B] text-white'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {onRefresh && (
            <button
              type="button"
              disabled={isRefreshing}
              onClick={onRefresh}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs font-medium text-[#F1F5F9] hover:border-[#EC4899]/60 whitespace-nowrap shrink-0"
            >
              <RefreshCw size={13} className={isRefreshing ? 'animate-spin' : ''} />
              Sync Gallery
            </button>
          )}
        </div>
      </div>

      {/* Organize YouTube Shorts -> Gallery Folder Strip */}
      {(youtubeShortsCount > 0 || organizeNotice) && (
        <div className="flex flex-col justify-between gap-3 rounded-xl border border-[#EC4899]/35 bg-[#111622] px-4 py-3 sm:flex-row sm:items-center">
          <div className="min-w-0 space-y-0.5">
            {youtubeShortsCount > 0 ? (
              <p className="text-xs font-medium text-[#F1F5F9]">
                {youtubeShortsCount} Short{youtubeShortsCount > 1 ? 's' : ''} detected inside your
                YouTube folder{' '}
                <span className="text-[#94A3B8]">
                  (already filtered out of 16:9 YouTube view).
                </span>
              </p>
            ) : null}
            {organizeNotice && (
              <p className="text-xs text-emerald-300">{organizeNotice}</p>
            )}
          </div>
          {youtubeShortsCount > 0 && (
            <div className="flex shrink-0 items-center gap-2">
              {hasGalleryDir && onOrganizeToGallery ? (
                <button
                  type="button"
                  disabled={isOrganizing}
                  onClick={onOrganizeToGallery}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#EC4899] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#DB2777] disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw size={13} className={isOrganizing ? 'animate-spin' : ''} />
                  {isOrganizing
                    ? 'Moving Shorts...'
                    : `Move ${youtubeShortsCount} Short${youtubeShortsCount > 1 ? 's' : ''} → Gallery`}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onGoToSettings}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#EC4899]/50 bg-[#EC4899]/15 px-3.5 py-1.5 text-xs font-semibold text-pink-200 hover:bg-[#EC4899]/25 whitespace-nowrap"
                >
                  <Settings size={13} />
                  Set Gallery Folder to Move Files
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Empty State */}
      {filteredItems.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-[#1E293B] bg-[#111622] px-6 py-16 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#EC4899]/15 text-[#EC4899]">
            <Smartphone size={24} />
          </div>
          <h2 className="font-display mt-4 text-lg font-semibold text-[#F1F5F9]">
            {items.length > 0
              ? 'No items match this filter'
              : 'Shorts, TikTok & Gallery Feed Ready'}
          </h2>
          <p className="mt-2 max-w-lg text-sm text-[#94A3B8]">
            {hasGalleryDir
              ? 'No vertical clips or gallery images were found yet. Grab TikTok/Shorts in Remote Grab or add files to your Gallery / Shorts server folders.'
              : 'Set your Shorts & Gallery folder in Settings, connect your MediaGrabber Companion Bridge (with Gallery enabled), or add #shorts / TikTok clips.'}
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={onGoToSettings}
              className="inline-flex items-center gap-2 rounded-lg bg-[#EC4899] px-4 py-2 text-xs font-semibold text-white hover:bg-[#DB2777]"
            >
              <Settings size={15} />
              Set Gallery Folder
            </button>
            <button
              type="button"
              onClick={onOpenLocalFiles}
              className="inline-flex items-center gap-2 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-4 py-2 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D]"
            >
              <FolderOpen size={15} />
              Open Local Clips
            </button>
          </div>
        </div>
      ) : viewMode === 'feed' ? (
        /* TikTok / YouTube Shorts Vertical Snap Feed */
        <div className="relative flex justify-center">
          <div
            ref={feedContainerRef}
            className="h-[calc(100vh-14.5rem)] min-h-[520px] w-full max-w-2xl snap-y snap-mandatory overflow-y-auto rounded-2xl border border-[#1E293B] bg-[#05070B] no-scrollbar"
          >
            {filteredItems.map((item, idx) => {
              const isImage = item.mediaType === 'image';
              const isActive = idx === activeIndex;

              return (
                <div
                  key={item.id}
                  data-index={idx}
                  ref={(el) => {
                    slideRefs.current[idx] = el;
                  }}
                  className="relative flex h-full w-full snap-start items-center justify-center p-2 sm:p-4"
                >
                  <div className="relative flex aspect-[9/16] h-full max-h-full w-auto max-w-full items-center justify-center overflow-hidden rounded-2xl border border-[#1E293B] bg-black shadow-2xl">
                    {isImage ? (
                      <img
                        src={item.streamUrl}
                        alt={item.title}
                        referrerPolicy="no-referrer"
                        onClick={() => setLightboxImage(item)}
                        className="h-full w-full cursor-pointer object-contain"
                      />
                    ) : (
                      <>
                        <video
                          ref={(el) => {
                            videoRefs.current[idx] = el;
                          }}
                          src={Math.abs(idx - activeIndex) <= 1 ? item.streamUrl : undefined}
                          poster={item.artworkUrl}
                          playsInline
                          loop
                          muted={muted}
                          preload="metadata"
                          onClick={() => {
                            const v = videoRefs.current[idx];
                            if (!v) return;
                            if (v.paused) {
                              setPausedByTap(false);
                              v.play().catch(() => {});
                            } else {
                              setPausedByTap(true);
                              v.pause();
                            }
                          }}
                          className="h-full w-full cursor-pointer object-cover"
                        />
                        {isActive && pausedByTap && (
                          <button
                            type="button"
                            aria-label="Resume Short"
                            onClick={() => {
                              setPausedByTap(false);
                              videoRefs.current[idx]?.play().catch(() => {});
                            }}
                            className="absolute inset-0 flex items-center justify-center bg-black/25 text-white"
                          >
                            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-black/65 backdrop-blur-md">
                              <Play size={26} fill="currentColor" />
                            </div>
                          </button>
                        )}
                      </>
                    )}

                    {/* Bottom Gradient + Creator/Title Metadata */}
                    <div className="pointer-events-none absolute right-0 bottom-0 left-0 bg-gradient-to-t from-black/90 via-black/45 to-transparent p-4 pr-16">
                      <div className="mb-1.5 flex items-center gap-2">
                        <span className="rounded bg-[#EC4899] px-2 py-0.5 text-[10px] font-bold tracking-wide text-white">
                          {getBadgeLabel(item)}
                        </span>
                        <span className="font-mono-data text-[11px] text-[#CBD5E1]">
                          {idx + 1} / {filteredItems.length}
                        </span>
                      </div>
                      <p className="line-clamp-2 font-display text-sm font-bold text-white drop-shadow">
                        {item.title}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-[#CBD5E1]">
                        {item.artist ? `@${item.artist} · ` : ''}
                        {item.extension.replace('.', '').toUpperCase()} ·{' '}
                        {formatBytes(item.sizeBytes)}
                      </p>
                    </div>

                    {/* Right Action Rail (Thumb-Friendly Hitboxes >= 44px) */}
                    <div className="absolute right-2.5 bottom-4 flex flex-col items-center gap-2.5">
                      {!isImage && (
                        <button
                          type="button"
                          onClick={() => setMuted((m) => !m)}
                          aria-label={muted ? 'Unmute' : 'Mute'}
                          className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white backdrop-blur-md hover:bg-black/80"
                        >
                          {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => scrollToSlide(idx - 1)}
                        aria-label="Previous Short"
                        className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white backdrop-blur-md hover:bg-black/80 disabled:opacity-35"
                      >
                        <ArrowUp size={18} />
                      </button>

                      <button
                        type="button"
                        disabled={idx >= filteredItems.length - 1}
                        onClick={() => scrollToSlide(idx + 1)}
                        aria-label="Next Short"
                        className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white backdrop-blur-md hover:bg-black/80 disabled:opacity-35"
                      >
                        <ArrowDown size={18} />
                      </button>

                      {!isImage && onOpenTheater && (
                        <button
                          type="button"
                          onClick={() => onOpenTheater(item)}
                          aria-label="Open Full Player"
                          title="Full Theater Player"
                          className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white backdrop-blur-md hover:bg-black/80"
                        >
                          <Maximize2 size={17} />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => (isImage ? setLightboxImage(item) : onOpenDetail(item))}
                        aria-label="Details"
                        title="Media Details"
                        className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white backdrop-blur-md hover:bg-black/80"
                      >
                        <Info size={17} />
                      </button>

                      {onEditMetadata && (
                        <button
                          type="button"
                          onClick={() => onEditMetadata(item)}
                          aria-label={`Edit metadata for ${item.title}`}
                          title="Edit Metadata"
                          className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white backdrop-blur-md hover:bg-[#EC4899]"
                        >
                          <Edit3 size={17} />
                        </button>
                      )}

                      {(item.downloadUrl || (!item.isLocal && item.streamUrl)) && (
                        <a
                          href={item.downloadUrl || item.streamUrl}
                          download={item.filename}
                          aria-label={`Download ${item.title}`}
                          title="Download"
                          className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white backdrop-blur-md hover:bg-black/80"
                        >
                          <Download size={17} />
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        /* Gallery 9:16 Grid */
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {filteredItems.map((item, idx) => {
            const isImage = item.mediaType === 'image';
            return (
              <div key={item.id} className="group relative text-left">
                <button
                  type="button"
                  onClick={() => {
                    if (isImage) {
                      setLightboxImage(item);
                    } else {
                      setViewMode('feed');
                      window.setTimeout(() => scrollToSlide(idx), 60);
                    }
                  }}
                  className="w-full text-left"
                >
                  <div className="relative aspect-[9/16] overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
                    {isImage ? (
                      <img
                        src={item.artworkUrl || item.streamUrl}
                        alt={item.title}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                    ) : item.artworkUrl ? (
                      <img
                        src={item.artworkUrl}
                        alt={item.title}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                    ) : (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#1E293B]/60 to-[#07090F] text-[#94A3B8]">
                        <Film size={28} />
                        <span className="font-mono-data text-[10px]">9:16 CLIP</span>
                      </div>
                    )}

                    <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-semibold text-white backdrop-blur-sm">
                      {isImage ? <ImageIcon size={10} /> : <Play size={10} fill="currentColor" />}
                      {getBadgeLabel(item)}
                    </span>
                  </div>
                  <p className="mt-2 truncate text-sm font-medium text-[#F1F5F9]">{item.title}</p>
                  <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                    {item.extension.replace('.', '').toUpperCase()} · {formatBytes(item.sizeBytes)}
                  </p>
                </button>

                {onEditMetadata && (
                  <button
                    type="button"
                    aria-label={`Edit metadata for ${item.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onEditMetadata(item);
                    }}
                    className="absolute top-2 right-2 flex h-8 w-8 items-center justify-center rounded-full bg-black/75 text-[#CBD5E1] opacity-90 backdrop-blur-md transition-opacity hover:bg-[#EC4899] hover:text-white sm:opacity-0 sm:group-hover:opacity-100"
                  >
                    <Edit3 size={13} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Gallery Image Lightbox */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/90 p-4 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-label={lightboxImage.title}
        >
          <div className="mb-3 flex w-full max-w-4xl items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="truncate font-display text-base font-bold text-white">
                {lightboxImage.title}
              </p>
              <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                {lightboxImage.relativePath} · {formatBytes(lightboxImage.sizeBytes)}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {onEditMetadata && (
                <button
                  type="button"
                  onClick={() => onEditMetadata(lightboxImage)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#111622] px-3 py-1.5 text-xs font-medium text-white hover:border-[#EC4899]"
                >
                  <Edit3 size={13} />
                  Edit
                </button>
              )}
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                aria-label="Close Lightbox"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 bg-[#111622] text-white"
              >
                <X size={16} />
              </button>
            </div>
          </div>
          <img
            src={lightboxImage.streamUrl}
            alt={lightboxImage.title}
            referrerPolicy="no-referrer"
            className="max-h-[82vh] max-w-full rounded-xl border border-[#1E293B] object-contain shadow-2xl"
          />
        </div>
      )}
    </div>
  );
};
