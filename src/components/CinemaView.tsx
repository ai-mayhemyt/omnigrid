import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Captions,
  Download,
  Film,
  FolderOpen,
  Maximize2,
  PictureInPicture2,
  Play,
  Search,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { MediaItem, PlaybackProgress } from '../types/omnigrid';
import { formatBytes, formatDuration, groupCinemaByFolder } from '../utils/format';
import { MediaArtwork } from './MediaArtwork';
import { StreamingRail } from './StreamingRail';

interface CinemaViewProps {
  mode?: 'movies' | 'tv' | 'all';
  items: MediaItem[];
  activeVideo: MediaItem | null;
  progressMap: Record<string, PlaybackProgress>;
  onSelectVideo: (item: MediaItem | null) => void;
  onSaveProgress: (progress: PlaybackProgress) => void;
  onOpenLocalFiles: () => void;
}

export const CinemaView: React.FC<CinemaViewProps> = ({
  mode = 'all',
  items,
  activeVideo,
  progressMap,
  onSelectVideo,
  onSaveProgress,
  onOpenLocalFiles,
}) => {
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<'rails' | 'grid'>(mode === 'movies' ? 'grid' : 'rails');
  const [playbackRate, setPlaybackRate] = useState(1);
  const [subtitlesEnabled, setSubtitlesEnabled] = useState(true);
  const [localSubUrl, setLocalSubUrl] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const subInputRef = useRef<HTMLInputElement | null>(null);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.title.toLowerCase().includes(q) ||
        i.relativePath.toLowerCase().includes(q) ||
        i.filename.toLowerCase().includes(q)
    );
  }, [items, search]);

  const folderGroups = useMemo(() => groupCinemaByFolder(filteredItems), [filteredItems]);
  const spotlightItem = filteredItems[0] || items[0] || null;

  const activeGroup = useMemo(() => {
    if (!activeVideo) return null;
    return folderGroups.find((g) => g.items.some((i) => i.id === activeVideo.id)) || null;
  }, [activeVideo, folderGroups]);

  useEffect(() => {
    setLocalSubUrl(null);
    const el = videoRef.current;
    if (!el || !activeVideo) return;

    const saved = progressMap[activeVideo.id];
    const handleLoaded = () => {
      if (saved && saved.positionSec > 5 && saved.positionSec < (el.duration || Infinity) - 10) {
        el.currentTime = saved.positionSec;
      }
      el.playbackRate = playbackRate;
    };

    el.addEventListener('loadedmetadata', handleLoaded);
    return () => el.removeEventListener('loadedmetadata', handleLoaded);
  }, [activeVideo?.id]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  useEffect(() => {
    if (!activeVideo) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      const el = videoRef.current;
      if (!el) return;
      if (e.key === 'Escape') {
        onSelectVideo(null);
      } else if (e.key === ' ' || e.key === 'k') {
        e.preventDefault();
        if (el.paused) el.play().catch(() => {});
        else el.pause();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        el.currentTime = Math.min(el.duration || el.currentTime + 10, el.currentTime + 10);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        el.currentTime = Math.max(0, el.currentTime - 10);
      } else if (e.key === 'f') {
        e.preventDefault();
        el.requestFullscreen?.().catch(() => {});
      } else if (e.key === 'm') {
        e.preventDefault();
        el.muted = !el.muted;
        setMuted(el.muted);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeVideo, onSelectVideo]);

  const handleTimeUpdate = () => {
    const el = videoRef.current;
    if (!el || !activeVideo || !Number.isFinite(el.duration) || el.duration <= 0) return;
    onSaveProgress({
      itemId: activeVideo.id,
      kind: 'cinema',
      title: activeVideo.title,
      subtitle: activeVideo.relativePath,
      artworkUrl: activeVideo.artworkUrl,
      positionSec: el.currentTime,
      durationSec: el.duration,
      updatedAt: Date.now(),
    });
  };

  const handleAttachSubtitle = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLocalSubUrl(URL.createObjectURL(file));
    setSubtitlesEnabled(true);
  };

  const activeTrackUrl = localSubUrl || activeVideo?.subtitleUrl;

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
          {item.extension.replace('.', '').toUpperCase()} · {formatBytes(item.sizeBytes)}
          {prog && prog.positionSec > 5 ? ` · ${formatDuration(prog.positionSec)}` : ''}
        </p>
      </button>
    );
  };

  return (
    <div className="space-y-8 pb-10">
      {/* Cinema Spotlight Banner when items exist */}
      {spotlightItem && (
        <section className="relative overflow-hidden rounded-2xl border border-[#1E293B] bg-[#07090F]">
          <div className="relative min-h-[260px] md:min-h-[310px]">
            <img
              src={
                spotlightItem.artworkUrl ||
                '/src/assets/images/cinema_backdrop_obsidian_1796330621296.jpg'
              }
              alt={spotlightItem.title}
              referrerPolicy="no-referrer"
              className="absolute inset-0 h-full w-full object-cover opacity-50"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-[#0A0D14] via-[#0A0D14]/80 to-transparent" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0A0D14] via-transparent to-transparent" />
            <div className="relative z-10 flex min-h-[260px] flex-col justify-end p-6 md:min-h-[310px] md:p-8 lg:max-w-2xl">
              <p className="font-mono-data text-xs text-[#2563EB]">
                Featured Screening · {spotlightItem.extension.replace('.', '').toUpperCase()} ·{' '}
                {formatBytes(spotlightItem.sizeBytes)}
              </p>
              <h1
                className="font-display mt-2 text-2xl font-extrabold text-white md:text-4xl"
                style={{ textWrap: 'balance' }}
              >
                {spotlightItem.title}
              </h1>
              <p className="mt-2 truncate text-xs text-[#94A3B8]">
                {spotlightItem.relativePath}
              </p>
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
            {items.length} {mode === 'tv' ? 'episodes' : 'titles'} · HTTP 206 byte-range seeking and subtitles
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search
              size={15}
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[#94A3B8]"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search titles or series..."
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
            Your Cinema theater is ready
          </h3>
          <p className="mt-2 max-w-md text-sm text-[#94A3B8]">
            Connect your MediaGrabber server in Bridge Settings to stream `.mp4`, `.mkv`, `.webm`,
            `.mov`, or `.m4v` files, or open local videos directly.
          </p>
          <button
            type="button"
            onClick={onOpenLocalFiles}
            className="mt-6 inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-medium text-white hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
          >
            <FolderOpen size={16} />
            Open Local Video Files
          </button>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-10 text-center text-sm text-[#94A3B8]">
          No videos match "{search}".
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

      {/* Cinema Theater Player Modal */}
      {activeVideo && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-[#05070B]/98 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-label={`Playing ${activeVideo.title}`}
        >
          <div className="flex items-center justify-between gap-4 border-b border-[#1E293B] px-5 py-3">
            <div className="min-w-0">
              <p className="truncate font-display text-base font-semibold text-[#F1F5F9]">
                {activeVideo.title}
              </p>
              <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                {activeVideo.relativePath} · {formatBytes(activeVideo.sizeBytes)}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <input
                ref={subInputRef}
                type="file"
                accept=".vtt,.srt"
                onChange={handleAttachSubtitle}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => subInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D] whitespace-nowrap shrink-0"
              >
                <Captions size={14} />
                Load Subtitle
              </button>

              {activeTrackUrl && (
                <button
                  type="button"
                  onClick={() => setSubtitlesEnabled((s) => !s)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                    subtitlesEnabled
                      ? 'border-[#2563EB] bg-[#2563EB]/20 text-[#F1F5F9]'
                      : 'border-[#1E293B] bg-[#111622] text-[#94A3B8]'
                  }`}
                >
                  CC {subtitlesEnabled ? 'On' : 'Off'}
                </button>
              )}

              <select
                aria-label="Playback Speed"
                value={playbackRate}
                onChange={(e) => setPlaybackRate(Number(e.target.value))}
                className="h-8 rounded-lg border border-[#1E293B] bg-[#111622] px-2 font-mono-data text-xs text-[#F1F5F9]"
              >
                <option value={0.75}>0.75x</option>
                <option value={1}>1.0x</option>
                <option value={1.25}>1.25x</option>
                <option value={1.5}>1.5x</option>
                <option value={2}>2.0x</option>
              </select>

              <button
                type="button"
                onClick={() => {
                  const el = videoRef.current;
                  if (el) {
                    el.muted = !el.muted;
                    setMuted(el.muted);
                  }
                }}
                aria-label={muted ? 'Unmute' : 'Mute'}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-[#F1F5F9]"
              >
                {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
              </button>

              <button
                type="button"
                onClick={() => videoRef.current?.requestPictureInPicture?.().catch(() => {})}
                aria-label="Picture in Picture"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-[#F1F5F9]"
              >
                <PictureInPicture2 size={15} />
              </button>

              <button
                type="button"
                onClick={() => videoRef.current?.requestFullscreen?.().catch(() => {})}
                aria-label="Fullscreen"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-[#F1F5F9]"
              >
                <Maximize2 size={15} />
              </button>

              {activeVideo.downloadUrl && (
                <a
                  href={activeVideo.downloadUrl}
                  download={activeVideo.filename}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-[#F1F5F9]"
                  aria-label="Download Video"
                >
                  <Download size={15} />
                </a>
              )}

              <button
                type="button"
                onClick={() => onSelectVideo(null)}
                aria-label="Close Theater Player"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
            <div className="flex flex-1 items-center justify-center bg-black p-4">
              <video
                ref={videoRef}
                key={activeVideo.streamUrl}
                src={activeVideo.streamUrl}
                controls
                autoPlay
                playsInline
                crossOrigin="anonymous"
                onTimeUpdate={handleTimeUpdate}
                className="max-h-full w-full max-w-6xl rounded-lg bg-black shadow-2xl"
              >
                {activeTrackUrl && subtitlesEnabled && (
                  <track kind="subtitles" src={activeTrackUrl} default label="Subtitles" />
                )}
              </video>
            </div>

            {activeGroup && activeGroup.items.length > 1 && (
              <aside className="w-full shrink-0 overflow-y-auto border-t border-[#1E293B] bg-[#0A0D14] p-4 lg:w-80 lg:border-t-0 lg:border-l">
                <h3 className="font-display mb-3 text-sm font-semibold text-[#F1F5F9]">
                  {activeGroup.folder}
                </h3>
                <div className="space-y-1.5">
                  {activeGroup.items.map((ep, idx) => {
                    const isCurrent = ep.id === activeVideo.id;
                    return (
                      <button
                        key={ep.id}
                        type="button"
                        onClick={() => onSelectVideo(ep)}
                        className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-xs transition-colors ${
                          isCurrent
                            ? 'bg-[#2563EB]/20 text-white'
                            : 'text-[#94A3B8] hover:bg-[#111622] hover:text-[#F1F5F9]'
                        }`}
                      >
                        <span className="font-mono-data w-5 shrink-0 text-[#94A3B8]">
                          {isCurrent ? <Play size={12} className="text-[#2563EB]" /> : idx + 1}
                        </span>
                        <span className="truncate font-medium">{ep.title}</span>
                      </button>
                    );
                  })}
                </div>
              </aside>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
