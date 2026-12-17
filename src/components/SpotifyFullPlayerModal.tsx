import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  Car,
  ChevronDown,
  Disc3,
  FileText,
  Heart,
  ListChecks,
  ListMusic,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  RotateCcw,
  RotateCw,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  ActiveAudioSession,
  LrcLine,
  MediaBookmark,
  MediaChapter,
  MediaItem,
} from '../types/omnigrid';
import {
  createBookmark,
  deleteBookmark,
  fetchBookmarks,
  fetchMediaChapters,
} from '../services/bridge-pro';
import { formatDuration, getParentFolder, parseLrc } from '../utils/format';
import { AudioVisualizerCanvas, AudioVisualizerMode } from './AudioVisualizerCanvas';
import { MediaArtwork } from './MediaArtwork';

interface SpotifyFullPlayerModalProps {
  isOpen: boolean;
  session: ActiveAudioSession | null;
  fallbackArtworkUrl?: string;
  isPlaying: boolean;
  currentTime?: number;
  getAudioTime?: () => number;
  subscribeAudioTime?: (listener: (sec: number) => void) => () => void;
  duration: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeatMode: 'off' | 'all' | 'one';
  lyricsText: string | null;
  isFetchingLyrics?: boolean;
  analyserRef?: React.RefObject<AnalyserNode | null>;
  activeProfileId?: string;
  audiobookRate?: number;
  onChangeAudiobookRate?: (rate: number) => void;
  musicPlaybackRate?: number;
  onChangeMusicPlaybackRate?: (rate: number) => void;
  onClose: () => void;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrev: () => void;
  onSeek: (timeSec: number) => void;
  onVolumeChange: (val: number) => void;
  onToggleMute: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onSelectQueueTrack: (track: MediaItem, queue: MediaItem[]) => void;
  onReorderQueue?: (nextQueue: MediaItem[]) => void;
  onPlaySimilar?: (seed: MediaItem) => void;
  onGoToAlbum: (track: MediaItem) => void;
  onOpenArtist?: (artistName: string) => void;
  onFetchLyrics?: (track: MediaItem) => Promise<void>;
  eqActive?: boolean;
  crossfadeSec?: number;
  vocalReducer?: boolean;
  onToggleVocalReducer?: () => void;
  biasLighting?: boolean;
  sleepRemainingSec?: number | null;
  isFavorite?: boolean;
  onToggleFavorite?: (item: MediaItem) => void;
  onOpenAudioControls?: () => void;
}

export const SpotifyFullPlayerModal: React.FC<SpotifyFullPlayerModalProps> = React.memo(({
  isOpen,
  session,
  fallbackArtworkUrl,
  isPlaying,
  currentTime: currentTimeProp = 0,
  getAudioTime,
  subscribeAudioTime,
  duration,
  volume,
  muted,
  shuffle,
  repeatMode,
  lyricsText,
  isFetchingLyrics = false,
  analyserRef,
  activeProfileId = 'default',
  audiobookRate = 1,
  onChangeAudiobookRate,
  musicPlaybackRate = 1,
  onChangeMusicPlaybackRate,
  onClose,
  onTogglePlay,
  onNext,
  onPrev,
  onSeek,
  onVolumeChange,
  onToggleMute,
  onToggleShuffle,
  onCycleRepeat,
  onSelectQueueTrack,
  onReorderQueue,
  onPlaySimilar,
  onGoToAlbum,
  onOpenArtist,
  onFetchLyrics,
  eqActive = false,
  crossfadeSec = 0,
  vocalReducer = false,
  onToggleVocalReducer,
  biasLighting = true,
  sleepRemainingSec = null,
  isFavorite = false,
  onToggleFavorite,
  onOpenAudioControls,
}) => {
  const [rightPanel, setRightPanel] = useState<'queue' | 'lyrics' | 'chapters'>('queue');
  const [queueFilter, setQueueFilter] = useState('');
  const [commuteMode, setCommuteMode] = useState(false);
  const [stageMode, setStageMode] = useState(false);
  const [visualStageMode, setVisualStageMode] = useState<'artwork' | AudioVisualizerMode>('artwork');
  const [chapters, setChapters] = useState<MediaChapter[]>([]);
  const [bookmarks, setBookmarks] = useState<MediaBookmark[]>([]);
  const [lyricsAutoScroll, setLyricsAutoScroll] = useState(true);
  const [liveTime, setLiveTime] = useState<number>(() =>
    getAudioTime ? getAudioTime() : currentTimeProp
  );
  const lyricRowRefs = useRef<Map<number, HTMLButtonElement>>(new Map());

  useEffect(() => {
    if (!isOpen) return;
    if (!subscribeAudioTime) {
      setLiveTime(currentTimeProp);
      return;
    }
    if (getAudioTime) setLiveTime(getAudioTime());
    return subscribeAudioTime(setLiveTime);
  }, [isOpen, subscribeAudioTime, getAudioTime, currentTimeProp, session?.item?.id]);

  const currentTime = subscribeAudioTime ? liveTime : currentTimeProp;

  const trackId = session?.item?.id;
  const trackIsLocal = session?.item?.isLocal;

  useEffect(() => {
    if (!isOpen || !trackId || trackIsLocal) {
      setChapters([]);
      setBookmarks([]);
      return;
    }
    fetchMediaChapters(trackId).then(setChapters);
    fetchBookmarks(trackId, activeProfileId).then(setBookmarks);
  }, [isOpen, trackId, trackIsLocal, activeProfileId]);

  const parsedLyrics = useMemo<LrcLine[]>(() => {
    if (!lyricsText) return [];
    return parseLrc(lyricsText);
  }, [lyricsText]);

  const activeLyricIdx = useMemo(() => {
    if (parsedLyrics.length === 0) return -1;
    let idx = -1;
    for (let i = 0; i < parsedLyrics.length; i += 1) {
      if (currentTime >= parsedLyrics[i].timeSec) idx = i;
      else break;
    }
    return idx;
  }, [parsedLyrics, currentTime]);

  useEffect(() => {
    if (!isOpen || rightPanel !== 'lyrics' || !lyricsAutoScroll || activeLyricIdx < 0) return;
    const rowEl = lyricRowRefs.current.get(activeLyricIdx);
    rowEl?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [isOpen, rightPanel, lyricsAutoScroll, activeLyricIdx]);

  if (!isOpen || !session || !session.item || session.mode === 'radio') {
    return null;
  }

  const track = session.item;
  const queue = session.queue || [track];
  const albumLabel =
    track.album?.trim() || getParentFolder(track.relativePath || track.filename) || 'Singles';
  const artistLabel = track.artist?.trim() || 'Unknown Artist';
  const isAudiobook = session.mode === 'audiobook';
  const accentColor = isAudiobook ? '#8B5CF6' : '#06B6D4';

  const moveQueueItem = (fromIdx: number, delta: -1 | 1) => {
    if (!onReorderQueue) return;
    const toIdx = fromIdx + delta;
    if (toIdx < 0 || toIdx >= queue.length) return;
    const copy = [...queue];
    const [moved] = copy.splice(fromIdx, 1);
    copy.splice(toIdx, 0, moved);
    onReorderQueue(copy);
  };

  const removeQueueItem = (idx: number) => {
    if (!onReorderQueue || queue.length <= 1) return;
    onReorderQueue(queue.filter((_, i) => i !== idx));
  };

  const shuffleUpcomingQueue = () => {
    if (!onReorderQueue || queue.length <= 2) return;
    const curIdx = queue.findIndex((q) => q.id === track.id);
    if (curIdx >= 0) {
      const beforeAndCur = queue.slice(0, curIdx + 1);
      const upcoming = [...queue.slice(curIdx + 1)];
      if (upcoming.length <= 1) {
        const rest = queue.filter((_, i) => i !== curIdx).sort(() => Math.random() - 0.5);
        onReorderQueue([queue[curIdx], ...rest]);
        return;
      }
      for (let i = upcoming.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [upcoming[i], upcoming[j]] = [upcoming[j], upcoming[i]];
      }
      onReorderQueue([...beforeAndCur, ...upcoming]);
    } else {
      onReorderQueue([...queue].sort(() => Math.random() - 0.5));
    }
  };

  const clearUpcomingQueue = () => {
    if (!onReorderQueue || queue.length <= 1) return;
    setQueueFilter('');
    onReorderQueue([track]);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#06090F] text-[#F1F5F9]"
      role="dialog"
      aria-modal="true"
      aria-label={`Now Playing: ${track.title}`}
    >
      {/* Dynamic Blurred Album Artwork Backdrop */}
      {(track.artworkUrl || fallbackArtworkUrl) && (
        <img
          src={track.artworkUrl || fallbackArtworkUrl}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          className="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover opacity-30 blur-3xl transition-all duration-700"
        />
      )}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#07090F]/75 via-[#07090F]/90 to-[#06090F]" />

      {/* Header Bar */}
      <header className="relative z-10 flex flex-wrap items-center justify-between gap-2.5 border-b border-white/10 px-3 pt-[max(0.875rem,env(safe-area-inset-top))] pb-3 sm:px-5 sm:pb-3.5 lg:px-10">
        <button
          type="button"
          onClick={onClose}
          aria-label="Minimize Player"
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-white/15 bg-black/40 px-3 py-1.5 text-xs font-medium text-[#CBD5E1] backdrop-blur-md hover:bg-white/10 hover:text-white shrink-0"
        >
          <ChevronDown size={16} />
          <span className="hidden sm:inline">Minimize</span>
        </button>

        <button
          type="button"
          onClick={() => onGoToAlbum(track)}
          className="min-w-0 flex-1 text-center group"
        >
          <p className="text-[11px] font-medium uppercase tracking-wider text-[#94A3B8]">
            {isAudiobook ? 'Playing Audiobook' : 'Playing From Album'}
          </p>
          <p className="truncate text-xs font-semibold text-white group-hover:text-[#06B6D4] group-hover:underline">
            {albumLabel}
          </p>
        </button>

        <div className="flex max-w-full items-center gap-2 overflow-x-auto no-scrollbar sm:flex-wrap">
          <button
            type="button"
            onClick={() => setCommuteMode((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium backdrop-blur-md transition-colors ${
              commuteMode
                ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                : 'border-white/15 bg-black/40 text-[#CBD5E1] hover:text-white'
            }`}
          >
            <Car size={13} />
            Commute
          </button>
          {onToggleVocalReducer && !isAudiobook && (
            <button
              type="button"
              onClick={onToggleVocalReducer}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium backdrop-blur-md transition-colors ${
                vocalReducer
                  ? 'border-[#EC4899]/60 bg-[#EC4899]/20 text-[#F9A8D4]'
                  : 'border-white/15 bg-black/40 text-[#CBD5E1] hover:text-white'
              }`}
              title="Karaoke Vocal Reducer"
            >
              <Sparkles size={13} />
              {vocalReducer ? 'Karaoke On' : 'Karaoke'}
            </button>
          )}
          {!isAudiobook && (
            <button
              type="button"
              onClick={() => setStageMode((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium backdrop-blur-md transition-colors ${
                stageMode
                  ? 'border-[#06B6D4]/60 bg-[#06B6D4]/20 text-[#67E8F9]'
                  : 'border-white/15 bg-black/40 text-[#CBD5E1] hover:text-white'
              }`}
              title="Fullscreen Lyrics Stage Mode"
            >
              <FileText size={13} />
              Stage
            </button>
          )}
          {onOpenAudioControls && (
            <button
              type="button"
              onClick={onOpenAudioControls}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium backdrop-blur-md transition-colors ${
                eqActive || sleepRemainingSec !== null
                  ? 'border-[#06B6D4]/50 bg-[#06B6D4]/15 text-[#06B6D4]'
                  : 'border-white/15 bg-black/40 text-[#CBD5E1] hover:text-white'
              }`}
            >
              <SlidersHorizontal size={13} />
              {sleepRemainingSec !== null ? formatDuration(sleepRemainingSec) : 'EQ & Sleep'}
            </button>
          )}
          <div className="flex items-center gap-1 rounded-lg border border-white/15 bg-black/40 p-1 backdrop-blur-md">
            <button
              type="button"
              onClick={() => setRightPanel('queue')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                rightPanel === 'queue'
                  ? 'bg-white text-[#07090F]'
                  : 'text-[#CBD5E1] hover:text-white'
              }`}
            >
              <ListMusic size={13} />
              Queue
            </button>
            {isAudiobook || chapters.length > 0 ? (
              <button
                type="button"
                onClick={() => setRightPanel('chapters')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  rightPanel === 'chapters'
                    ? 'bg-white text-[#07090F]'
                    : 'text-[#CBD5E1] hover:text-white'
                }`}
              >
                <ListChecks size={13} />
                Chapters
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setRightPanel('lyrics')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                rightPanel === 'lyrics'
                  ? 'bg-white text-[#07090F]'
                  : 'text-[#CBD5E1] hover:text-white'
              }`}
            >
              <FileText size={13} />
              Lyrics
            </button>
          </div>
        </div>
      </header>

      {/* Main Split Stage */}
      <div className="relative z-10 mx-auto grid min-h-0 w-full max-w-7xl flex-1 grid-cols-1 gap-6 overflow-y-auto px-4 py-4 pb-safe sm:gap-8 sm:px-6 sm:py-6 lg:grid-cols-12 lg:items-center lg:px-10">
        {/* Left/Center: Cover Art / Live Visualizer Stage & Transport Controls */}
        <div className="flex flex-col items-center justify-center space-y-5 lg:col-span-7">
          {visualStageMode === 'artwork' ? (
            <button
              type="button"
              onClick={() => onGoToAlbum(track)}
              title="View Album Page"
              className={`group relative w-full max-w-[340px] sm:max-w-[380px] text-left rounded-2xl ${
                biasLighting && isPlaying ? 'shadow-[0_0_70px_rgba(6,182,212,0.35)]' : ''
              }`}
            >
              <MediaArtwork
                src={track.artworkUrl}
                fallbackSrc={fallbackArtworkUrl}
                alt={track.title}
                kind={isAudiobook ? 'audiobook' : 'music'}
                aspectClass="aspect-square"
                className="w-full rounded-2xl border border-white/15 shadow-2xl transition-transform duration-300 group-hover:scale-[1.02]"
                iconSize={64}
              />
            </button>
          ) : (
            <div className="relative flex aspect-square w-full max-w-[340px] sm:max-w-[380px] flex-col items-center justify-center overflow-hidden rounded-2xl border border-white/15 bg-[#090E18]/90 p-5 shadow-2xl">
              {(track.artworkUrl || fallbackArtworkUrl) && (
                <img
                  src={track.artworkUrl || fallbackArtworkUrl}
                  alt=""
                  aria-hidden="true"
                  referrerPolicy="no-referrer"
                  className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-15 blur-xl"
                />
              )}
              <div className="relative z-10 w-full">
                <AudioVisualizerCanvas
                  analyserRef={analyserRef}
                  isPlaying={isPlaying}
                  mode={visualStageMode}
                  height={280}
                  accentColor={accentColor}
                  secondaryColor={isAudiobook ? '#38BDF8' : '#3B82F6'}
                />
              </div>
              <p className="relative z-10 mt-2 font-mono-data text-[11px] text-[#94A3B8]">
                {visualStageMode === 'bars'
                  ? 'Live Frequency Spectrum'
                  : visualStageMode === 'wave'
                  ? 'Live Waveform Oscilloscope'
                  : 'Live Radial Visualizer'}
              </p>
            </div>
          )}

          {/* Stage Mode & Crossfade Bar */}
          <div className="flex flex-wrap items-center justify-center gap-2">
            <div className="flex items-center gap-1 rounded-lg border border-white/15 bg-black/40 p-1 backdrop-blur-md">
              {(
                [
                  { id: 'artwork', label: 'Artwork' },
                  { id: 'bars', label: 'Spectrum' },
                  { id: 'wave', label: 'Waveform' },
                  { id: 'radial', label: 'Radial' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setVisualStageMode(opt.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    visualStageMode === opt.id
                      ? 'bg-white text-[#07090F]'
                      : 'text-[#CBD5E1] hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {onOpenAudioControls && !isAudiobook && (
              <button
                type="button"
                onClick={onOpenAudioControls}
                className="rounded-lg border border-white/15 bg-black/40 px-2.5 py-1.5 font-mono-data text-[11px] text-[#CBD5E1] hover:border-[#06B6D4] hover:text-white whitespace-nowrap shrink-0"
              >
                {crossfadeSec > 0 ? `Crossfade ${crossfadeSec}s` : 'Crossfade Off'}
              </button>
            )}
          </div>

          <div className="w-full max-w-[460px] space-y-5">
            {/* Track Info & Album Jump */}
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <h1
                  className="font-display truncate text-2xl font-extrabold text-white md:text-3xl"
                  style={{ textWrap: 'balance' }}
                >
                  {track.title}
                </h1>
                <p className="mt-1 truncate text-sm text-[#CBD5E1]">
                  {onOpenArtist && !isAudiobook && artistLabel !== 'Unknown Artist' ? (
                    <button
                      type="button"
                      onClick={() => {
                        onOpenArtist(artistLabel);
                        onClose();
                      }}
                      className="font-semibold text-white hover:text-[#06B6D4] hover:underline"
                    >
                      {artistLabel}
                    </button>
                  ) : (
                    <span>{artistLabel}</span>
                  )}
                  {!isAudiobook && (
                    <>
                      {' · '}
                      <button
                        type="button"
                        onClick={() => onGoToAlbum(track)}
                        className="font-medium text-[#06B6D4] hover:underline"
                      >
                        {albumLabel}
                      </button>
                    </>
                  )}
                </p>
                <p className="font-mono-data mt-1 text-xs text-[#94A3B8]">
                  {[
                    track.year ? String(track.year) : null,
                    track.genres?.[0] || null,
                    track.extension.replace('.', '').toUpperCase(),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {onToggleFavorite && !isAudiobook && (
                  <button
                    type="button"
                    onClick={() => onToggleFavorite(track)}
                    aria-label={isFavorite ? 'Remove from Favorites' : 'Favorite Track'}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                      isFavorite
                        ? 'border-[#EC4899]/60 bg-[#EC4899]/20 text-[#F9A8D4]'
                        : 'border-white/15 bg-white/5 text-[#F1F5F9] hover:bg-white/15'
                    }`}
                  >
                    <Heart size={13} fill={isFavorite ? 'currentColor' : 'none'} />
                    {isFavorite ? 'Liked' : 'Like'}
                  </button>
                )}
                {!track.isLocal && (
                  <button
                    type="button"
                    onClick={async () => {
                      const list = await createBookmark({
                        mediaId: track.id,
                        profileId: activeProfileId,
                        positionSec: currentTime,
                        label: `Note @ ${formatDuration(currentTime)}`,
                      });
                      setBookmarks(list);
                    }}
                    title="Save Timestamp Bookmark"
                    className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:bg-white/15"
                  >
                    <Bookmark size={13} className="text-amber-400" />
                    Bookmark
                  </button>
                )}
                {!isAudiobook && (
                  <button
                    type="button"
                    onClick={() => onGoToAlbum(track)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3.5 py-1.5 text-xs font-medium text-[#F1F5F9] hover:bg-white/15"
                  >
                    <Disc3 size={14} className="text-[#06B6D4]" />
                    Album
                  </button>
                )}
              </div>
            </div>

            {/* Compact Live Frequency Spectrum Strip (shown when Artwork stage is active) */}
            {visualStageMode === 'artwork' && (
              <div className="rounded-lg bg-black/25 px-2 py-1">
                <AudioVisualizerCanvas
                  analyserRef={analyserRef}
                  isPlaying={isPlaying}
                  mode="bars"
                  height={32}
                  accentColor={accentColor}
                  secondaryColor={isAudiobook ? '#38BDF8' : '#3B82F6'}
                />
              </div>
            )}

            {/* Scrubber */}
            <div className="space-y-1.5">
              <input
                type="range"
                aria-label="Seek Track Position"
                min={0}
                max={duration > 0 ? duration : 100}
                value={Math.min(currentTime, duration || 100)}
                onChange={(e) => onSeek(Number(e.target.value))}
                className="h-1.5 w-full cursor-pointer"
                style={{ accentColor }}
              />
              <div className="flex items-center justify-between font-mono-data text-xs text-[#94A3B8]">
                <span>{formatDuration(currentTime)}</span>
                <span>{formatDuration(duration)}</span>
              </div>
            </div>

            {/* Transport */}
            <div className="flex items-center justify-between px-2">
              <button
                type="button"
                onClick={onToggleShuffle}
                aria-label="Shuffle"
                className={`p-2 transition-colors ${
                  shuffle ? 'text-[#06B6D4]' : 'text-[#94A3B8] hover:text-white'
                }`}
              >
                <Shuffle size={18} />
              </button>

              <button
                type="button"
                onClick={onPrev}
                aria-label="Previous Track"
                className="p-2 text-[#CBD5E1] transition-colors hover:text-white"
              >
                <SkipBack size={26} fill="currentColor" />
              </button>

              {isAudiobook && (
                <button
                  type="button"
                  onClick={() => onSeek(Math.max(0, currentTime - 15))}
                  aria-label="Skip back 15 seconds"
                  title="-15s"
                  className="inline-flex items-center gap-0.5 rounded-lg p-2 text-xs font-mono-data text-[#CBD5E1] transition-colors hover:bg-white/10 hover:text-white"
                >
                  <RotateCcw size={17} />
                  <span>15</span>
                </button>
              )}

              <button
                type="button"
                onClick={onTogglePlay}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="flex h-14 w-14 items-center justify-center rounded-full bg-white text-[#07090F] shadow-xl transition-transform hover:scale-105 active:scale-95"
              >
                {isPlaying ? (
                  <Pause size={24} fill="currentColor" />
                ) : (
                  <Play size={24} fill="currentColor" className="ml-0.5" />
                )}
              </button>

              {isAudiobook && (
                <button
                  type="button"
                  onClick={() => onSeek(Math.min(duration || currentTime + 30, currentTime + 30))}
                  aria-label="Skip forward 30 seconds"
                  title="+30s"
                  className="inline-flex items-center gap-0.5 rounded-lg p-2 text-xs font-mono-data text-[#CBD5E1] transition-colors hover:bg-white/10 hover:text-white"
                >
                  <RotateCw size={17} />
                  <span>30</span>
                </button>
              )}

              <button
                type="button"
                onClick={onNext}
                aria-label="Next Track"
                className="p-2 text-[#CBD5E1] transition-colors hover:text-white"
              >
                <SkipForward size={26} fill="currentColor" />
              </button>

              <button
                type="button"
                onClick={onCycleRepeat}
                aria-label={`Repeat: ${repeatMode}`}
                className={`flex items-center gap-0.5 p-2 transition-colors ${
                  repeatMode !== 'off' ? 'text-[#06B6D4]' : 'text-[#94A3B8] hover:text-white'
                }`}
              >
                <Repeat size={18} />
                {repeatMode === 'one' && <span className="font-mono-data text-[10px]">1</span>}
              </button>
            </div>

            {/* Volume + Audiobook Speed */}
            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <button
                type="button"
                onClick={onToggleMute}
                aria-label={muted ? 'Unmute' : 'Mute'}
                className="text-[#94A3B8] hover:text-white"
              >
                {muted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
              </button>
              <input
                type="range"
                aria-label="Volume"
                min={0}
                max={1}
                step={0.02}
                value={muted ? 0 : volume}
                onChange={(e) => onVolumeChange(Number(e.target.value))}
                className="h-1 w-40 cursor-pointer accent-white"
              />
              {isAudiobook && onChangeAudiobookRate && (
                <select
                  aria-label="Audiobook Playback Speed"
                  value={audiobookRate}
                  onChange={(e) => onChangeAudiobookRate(Number(e.target.value))}
                  className="h-7 rounded-lg border border-white/15 bg-black/45 px-2 font-mono-data text-xs text-[#E2E8F0]"
                >
                  <option value={1} className="bg-[#0A0D14]">1.0x</option>
                  <option value={1.25} className="bg-[#0A0D14]">1.25x</option>
                  <option value={1.5} className="bg-[#0A0D14]">1.5x</option>
                  <option value={1.75} className="bg-[#0A0D14]">1.75x</option>
                  <option value={2} className="bg-[#0A0D14]">2.0x</option>
                </select>
              )}
              {!isAudiobook && onChangeMusicPlaybackRate && (
                <select
                  aria-label="Music Tempo Speed"
                  value={musicPlaybackRate}
                  onChange={(e) => onChangeMusicPlaybackRate(Number(e.target.value))}
                  className="h-7 rounded-lg border border-white/15 bg-black/45 px-2 font-mono-data text-xs text-[#E2E8F0]"
                >
                  <option value={0.8} className="bg-[#0A0D14]">0.8x</option>
                  <option value={0.9} className="bg-[#0A0D14]">0.9x</option>
                  <option value={1} className="bg-[#0A0D14]">1.0x</option>
                  <option value={1.1} className="bg-[#0A0D14]">1.1x</option>
                  <option value={1.25} className="bg-[#0A0D14]">1.25x</option>
                  <option value={1.5} className="bg-[#0A0D14]">1.5x</option>
                </select>
              )}
            </div>
          </div>
        </div>

        {/* Right Panel: Up Next Queue, Audiobook Chapters, OR Synchronized Lyrics */}
        <aside className="flex h-[360px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-black/35 backdrop-blur-xl lg:col-span-5 lg:h-[520px]">
          <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
            <h2 className="font-display text-sm font-semibold text-white">
              {rightPanel === 'queue'
                ? `Up Next (${queue.length})`
                : rightPanel === 'chapters'
                ? `Chapters & Bookmarks (${chapters.length + bookmarks.length})`
                : 'Synchronized Lyrics'}
            </h2>
            <div className="flex flex-wrap items-center gap-1.5">
              {rightPanel === 'queue' && onReorderQueue && queue.length > 2 && (
                <button
                  type="button"
                  onClick={shuffleUpcomingQueue}
                  title="Shuffle Upcoming Tracks"
                  className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/5 px-2 py-0.5 text-[11px] font-medium text-[#CBD5E1] hover:bg-white/15 hover:text-white"
                >
                  <Shuffle size={11} />
                  Shuffle
                </button>
              )}
              {rightPanel === 'queue' && onReorderQueue && queue.length > 1 && (
                <button
                  type="button"
                  onClick={clearUpcomingQueue}
                  title="Clear Up Next Queue"
                  className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/5 px-2 py-0.5 text-[11px] font-medium text-[#CBD5E1] hover:border-rose-400/40 hover:text-rose-300"
                >
                  <Trash2 size={11} />
                  Clear
                </button>
              )}
              {rightPanel === 'queue' && onPlaySimilar && !isAudiobook && (
                <button
                  type="button"
                  onClick={() => onPlaySimilar(track)}
                  className="inline-flex items-center gap-1 rounded-md border border-cyan-500/35 bg-cyan-950/35 px-2 py-0.5 text-[11px] font-medium text-cyan-300 hover:bg-cyan-900/40"
                >
                  <Sparkles size={11} />
                  Similar Mix
                </button>
              )}
              {rightPanel === 'lyrics' && parsedLyrics.length > 0 && (
                <button
                  type="button"
                  onClick={() => setLyricsAutoScroll((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                    lyricsAutoScroll
                      ? 'border-[#06B6D4]/50 bg-[#06B6D4]/15 text-[#67E8F9]'
                      : 'border-white/15 bg-white/5 text-[#94A3B8] hover:text-white'
                  }`}
                >
                  {lyricsAutoScroll ? 'Follow On' : 'Follow Off'}
                </button>
              )}
              {rightPanel === 'lyrics' && onFetchLyrics && !isAudiobook && (
                <button
                  type="button"
                  disabled={isFetchingLyrics}
                  onClick={() => onFetchLyrics(track)}
                  className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/5 px-2 py-0.5 text-[11px] text-[#67E8F9] hover:bg-white/15 disabled:opacity-50"
                >
                  <RefreshCw size={10} className={isFetchingLyrics ? 'animate-spin' : ''} />
                  LRCLIB
                </button>
              )}
            </div>
          </div>

          {rightPanel === 'queue' && queue.length > 6 && (
            <div className="border-b border-white/10 px-3 py-2">
              <div className="relative">
                <Search
                  size={12}
                  className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[#94A3B8]"
                />
                <input
                  type="text"
                  value={queueFilter}
                  onChange={(e) => setQueueFilter(e.target.value)}
                  placeholder="Filter queue by title or artist..."
                  aria-label="Filter playback queue"
                  className="h-7 w-full rounded-lg border border-white/10 bg-black/40 pl-7 pr-7 text-xs text-white placeholder:text-[#64748B] focus:border-[#06B6D4] focus:outline-none"
                />
                {queueFilter && (
                  <button
                    type="button"
                    onClick={() => setQueueFilter('')}
                    aria-label="Clear queue filter"
                    className="absolute top-1/2 right-2 -translate-y-1/2 text-[#94A3B8] hover:text-white"
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {rightPanel === 'chapters' ? (
              <div className="space-y-2">
                {chapters.length === 0 && bookmarks.length === 0 ? (
                  <p className="py-12 text-center text-xs text-[#94A3B8]">
                    No embedded M4B/audio chapters or bookmarks saved for this file yet.
                  </p>
                ) : (
                  <>
                    {chapters.map((ch) => (
                      <button
                        key={`ch_${ch.index}`}
                        type="button"
                        onClick={() => onSeek(ch.startSec)}
                        className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-left text-xs ${
                          currentTime >= ch.startSec && currentTime < ch.endSec
                            ? 'bg-violet-500/20 text-white'
                            : 'bg-white/5 text-[#CBD5E1] hover:bg-white/10'
                        }`}
                      >
                        <span className="truncate font-medium">{ch.title}</span>
                        <span className="font-mono-data shrink-0 text-[#94A3B8]">
                          {formatDuration(ch.startSec)}
                        </span>
                      </button>
                    ))}
                    {bookmarks.map((bm) => (
                      <div
                        key={bm.id}
                        className="flex items-center justify-between rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200"
                      >
                        <button
                          type="button"
                          onClick={() => onSeek(bm.positionSec)}
                          className="truncate text-left hover:underline"
                        >
                          {bm.label} · {formatDuration(bm.positionSec)}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteBookmark(bm.id);
                            setBookmarks((prev) => prev.filter((x) => x.id !== bm.id));
                          }}
                          className="text-amber-300/70 hover:text-rose-400"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                  </>
                )}
              </div>
            ) : rightPanel === 'queue' ? (
              <div className="space-y-1">
                {(() => {
                  const qLower = queue.length > 6 ? queueFilter.trim().toLowerCase() : '';
                  const indexed = queue
                    .map((qItem, idx) => ({ qItem, idx }))
                    .filter(({ qItem }) => {
                      if (!qLower) return true;
                      return (
                        qItem.title.toLowerCase().includes(qLower) ||
                        (qItem.artist || '').toLowerCase().includes(qLower) ||
                        (qItem.album || '').toLowerCase().includes(qLower)
                      );
                    });
                  if (indexed.length === 0) {
                    return (
                      <p className="py-10 text-center text-xs text-[#94A3B8]">
                        No queued tracks match "{queueFilter}".
                      </p>
                    );
                  }
                  return indexed.map(({ qItem, idx }) => {
                    const isCurrent = qItem.id === track.id;
                    return (
                      <div
                        key={`${qItem.id}_${idx}`}
                        className={`group flex w-full items-center gap-2 rounded-xl px-2.5 py-2 transition-colors ${
                          isCurrent ? 'bg-white/12 text-white' : 'hover:bg-white/5 text-[#CBD5E1]'
                        }`}
                      >
                      <button
                        type="button"
                        onClick={() => (isCurrent ? onTogglePlay() : onSelectQueueTrack(qItem, queue))}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      >
                        <span className="font-mono-data w-5 shrink-0 text-xs text-[#94A3B8]">
                          {isCurrent ? (
                            isPlaying ? (
                              <Pause size={12} className="text-[#06B6D4]" />
                            ) : (
                              <Play size={12} className="text-[#06B6D4]" />
                            )
                          ) : (
                            idx + 1
                          )}
                        </span>
                        <MediaArtwork
                          src={qItem.artworkUrl}
                          alt={qItem.title}
                          kind={isAudiobook ? 'audiobook' : 'music'}
                          className="h-10 w-10 shrink-0 rounded-md"
                          iconSize={14}
                        />
                        <div className="min-w-0 flex-1">
                          <p
                            className={`truncate text-sm font-medium ${
                              isCurrent ? 'text-[#06B6D4]' : 'text-white'
                            }`}
                          >
                            {qItem.title}
                          </p>
                          <p className="truncate text-xs text-[#94A3B8]">
                            {qItem.artist || 'Unknown Artist'}
                          </p>
                        </div>
                      </button>
                      {onReorderQueue && queue.length > 1 && (
                        <div className="flex items-center gap-0.5 opacity-60 group-hover:opacity-100">
                          <button
                            type="button"
                            onClick={() => moveQueueItem(idx, -1)}
                            disabled={idx === 0}
                            className="rounded p-1 hover:bg-white/10 disabled:opacity-30"
                            title="Move Up"
                          >
                            <ArrowUp size={12} />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveQueueItem(idx, 1)}
                            disabled={idx === queue.length - 1}
                            className="rounded p-1 hover:bg-white/10 disabled:opacity-30"
                            title="Move Down"
                          >
                            <ArrowDown size={12} />
                          </button>
                          {!isCurrent && (
                            <button
                              type="button"
                              onClick={() => removeQueueItem(idx)}
                              className="rounded p-1 hover:bg-white/10 hover:text-rose-400"
                              title="Remove"
                            >
                              <X size={12} />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                });
                })()}
              </div>
            ) : parsedLyrics.length > 0 ? (
              <div className="space-y-2 p-2">
                {parsedLyrics.map((line, idx) => {
                  const isActive = idx === activeLyricIdx;
                  return (
                    <button
                      key={`${line.timeSec}_${idx}`}
                      ref={(node) => {
                        if (node) lyricRowRefs.current.set(idx, node);
                        else lyricRowRefs.current.delete(idx);
                      }}
                      type="button"
                      onClick={() => onSeek(line.timeSec)}
                      className={`flex w-full items-baseline gap-3 rounded-xl px-3 py-2 text-left transition-colors ${
                        isActive
                          ? 'bg-white/12 text-white'
                          : 'text-white/45 hover:bg-white/5 hover:text-white/85'
                      }`}
                    >
                      <span className="font-mono-data w-10 shrink-0 text-[11px] text-[#06B6D4]">
                        {formatDuration(line.timeSec)}
                      </span>
                      <span
                        className={`font-display leading-snug ${
                          isActive ? 'text-lg font-bold' : 'text-sm font-medium'
                        }`}
                      >
                        {line.text}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : lyricsText ? (
              <pre className="whitespace-pre-wrap p-3 font-sans text-sm leading-relaxed text-[#CBD5E1]">
                {lyricsText}
              </pre>
            ) : (
              <div className="flex h-full flex-col items-center justify-center p-6 text-center text-[#94A3B8]">
                <Disc3 size={28} className="text-[#06B6D4]/70" />
                <p className="mt-2 text-sm">
                  {isFetchingLyrics
                    ? 'Searching LRCLIB synced lyrics...'
                    : 'No lyrics found yet for this track.'}
                </p>
                <p className="mt-1 text-xs text-[#64748B]">
                  Checks `.lrc` sidecars, embedded audio tags, and LRCLIB plugin.
                </p>
                {onFetchLyrics && !isAudiobook && !isFetchingLyrics && (
                  <button
                    type="button"
                    onClick={() => onFetchLyrics(track)}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#06B6D4] px-4 py-2 text-xs font-semibold text-[#07090F] hover:bg-[#22D3EE]"
                  >
                    <RefreshCw size={12} />
                    Fetch Lyrics (LRCLIB)
                  </button>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Fullscreen Karaoke Stage Mode */}
      {stageMode && (
        <div className="fixed inset-0 z-50 flex flex-col bg-[#05070B]/95 p-6 sm:p-10 backdrop-blur-2xl">
          <div className="flex items-center justify-between gap-4 border-b border-white/10 pb-4">
            <div className="min-w-0">
              <p className="truncate font-display text-xl font-bold text-white">{track.title}</p>
              <p className="truncate text-xs text-[#06B6D4]">{artistLabel}</p>
            </div>
            <div className="flex items-center gap-2">
              {onToggleVocalReducer && (
                <button
                  type="button"
                  onClick={onToggleVocalReducer}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                    vocalReducer
                      ? 'border-[#EC4899] bg-[#EC4899]/20 text-[#F9A8D4]'
                      : 'border-white/20 bg-white/10 text-white'
                  }`}
                >
                  {vocalReducer ? 'Karaoke Vocal Off: ON' : 'Karaoke Vocal Off'}
                </button>
              )}
              <button
                type="button"
                onClick={onTogglePlay}
                className="rounded-lg bg-[#06B6D4] px-4 py-1.5 text-xs font-semibold text-[#04141A]"
              >
                {isPlaying ? 'Pause' : 'Play'}
              </button>
              <button
                type="button"
                onClick={() => setStageMode(false)}
                className="rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs text-white"
              >
                Exit Stage
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto py-8 text-center space-y-5">
            {parsedLyrics.length > 0 ? (
              parsedLyrics.map((line, idx) => {
                const isActive = idx === activeLyricIdx;
                return (
                  <button
                    key={`stg_${line.timeSec}_${idx}`}
                    type="button"
                    onClick={() => onSeek(line.timeSec)}
                    className={`block mx-auto max-w-3xl font-display transition-all ${
                      isActive
                        ? 'scale-105 text-2xl sm:text-4xl font-extrabold text-white'
                        : 'text-lg sm:text-2xl text-white/35 hover:text-white/75'
                    }`}
                  >
                    {line.text}
                  </button>
                );
              })
            ) : (
              <p className="py-20 text-base text-slate-400">
                {lyricsText || 'No synchronized lyrics loaded for this track yet.'}
              </p>
            )}
          </div>
        </div>
      )}

      {/* High-Contrast Car / Commute Mode Overlay */}
      {commuteMode && (
        <div className="fixed inset-0 z-50 flex flex-col justify-between bg-black p-6 text-white">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 rounded-lg bg-amber-500/20 px-3 py-1.5 text-sm font-bold text-amber-300">
              <Car size={18} /> Commute Mode
            </span>
            <button
              type="button"
              onClick={() => setCommuteMode(false)}
              className="rounded-xl border border-white/20 bg-white/10 px-4 py-2 text-sm font-semibold"
            >
              Exit Commute Mode
            </button>
          </div>

          <div className="text-center space-y-2">
            <p className="truncate text-3xl font-extrabold">{track.title}</p>
            <p className="truncate text-lg text-slate-300">{artistLabel}</p>
            <p className="font-mono-data text-base text-cyan-400">
              {formatDuration(currentTime)} / {formatDuration(duration)}
            </p>
          </div>

          <div className="grid grid-cols-3 gap-4 max-w-2xl mx-auto w-full">
            <button
              type="button"
              onClick={() => onSeek(Math.max(0, currentTime - 15))}
              className="flex h-28 flex-col items-center justify-center gap-1 rounded-2xl border border-white/20 bg-white/10 text-lg font-bold active:scale-95"
            >
              <RotateCcw size={30} />
              -15s
            </button>
            <button
              type="button"
              onClick={onTogglePlay}
              className="flex h-28 flex-col items-center justify-center gap-1 rounded-2xl bg-white text-xl font-bold text-black active:scale-95"
            >
              {isPlaying ? <Pause size={38} fill="currentColor" /> : <Play size={38} fill="currentColor" />}
              {isPlaying ? 'PAUSE' : 'PLAY'}
            </button>
            <button
              type="button"
              onClick={() => onSeek(Math.min(duration || currentTime + 30, currentTime + 30))}
              className="flex h-28 flex-col items-center justify-center gap-1 rounded-2xl border border-white/20 bg-white/10 text-lg font-bold active:scale-95"
            >
              <RotateCw size={30} />
              +30s
            </button>
          </div>

          <div className="flex items-center justify-center gap-4">
            <button
              type="button"
              onClick={onPrev}
              className="rounded-2xl border border-white/20 bg-white/10 px-8 py-4 text-base font-bold"
            >
              Previous
            </button>
            {isAudiobook && onChangeAudiobookRate && (
              <button
                type="button"
                onClick={() =>
                  onChangeAudiobookRate(
                    audiobookRate === 1 ? 1.25 : audiobookRate === 1.25 ? 1.5 : audiobookRate === 1.5 ? 2 : 1
                  )
                }
                className="rounded-2xl border border-cyan-400/40 bg-cyan-500/20 px-6 py-4 font-mono-data text-base font-bold text-cyan-200"
              >
                {audiobookRate}x Speed
              </button>
            )}
            <button
              type="button"
              onClick={onNext}
              className="rounded-2xl border border-white/20 bg-white/10 px-8 py-4 text-base font-bold"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
});
