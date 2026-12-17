import React, { useEffect, useRef, useState } from 'react';
import {
  Disc3,
  FileText,
  Heart,
  ListMusic,
  Maximize2,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  RotateCw,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { ActiveAudioSession, MediaItem, RadioNowPlaying } from '../types/omnigrid';
import { formatDuration } from '../utils/format';
import { MediaArtwork } from './MediaArtwork';

interface PersistentAudioDockProps {
  session: ActiveAudioSession | null;
  nowPlaying: RadioNowPlaying | null;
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
  playbackRate: number;
  eqActive?: boolean;
  sleepRemainingSec?: number | null;
  isFavorite?: boolean;
  onToggleFavorite?: (item: MediaItem) => void;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrev: () => void;
  onSeek: (time: number) => void;
  onSkipDelta: (delta: number) => void;
  onVolumeChange: (val: number) => void;
  onToggleMute: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onPlaybackRateChange: (rate: number) => void;
  onOpenLyricsOrDeck: () => void;
  onOpenFullPlayer?: () => void;
  onOpenAudioControls?: () => void;
  onSelectQueueTrack?: (track: MediaItem, queue: MediaItem[]) => void;
  onGoToAlbum?: (item: MediaItem) => void;
  onOpenArtist?: (artistName: string) => void;
  onClose: () => void;
}

export const PersistentAudioDock: React.FC<PersistentAudioDockProps> = React.memo(({
  session,
  nowPlaying,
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
  playbackRate,
  eqActive = false,
  sleepRemainingSec = null,
  isFavorite = false,
  onToggleFavorite,
  onTogglePlay,
  onNext,
  onPrev,
  onSeek,
  onSkipDelta,
  onVolumeChange,
  onToggleMute,
  onToggleShuffle,
  onCycleRepeat,
  onPlaybackRateChange,
  onOpenLyricsOrDeck,
  onOpenFullPlayer,
  onOpenAudioControls,
  onSelectQueueTrack,
  onGoToAlbum,
  onOpenArtist,
  onClose,
}) => {
  const [showRemaining, setShowRemaining] = useState(false);
  const [showQueuePopover, setShowQueuePopover] = useState(false);
  const [liveTime, setLiveTime] = useState<number>(() =>
    getAudioTime ? getAudioTime() : currentTimeProp
  );
  const queueContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!subscribeAudioTime) {
      setLiveTime(currentTimeProp);
      return;
    }
    if (getAudioTime) setLiveTime(getAudioTime());
    return subscribeAudioTime(setLiveTime);
  }, [subscribeAudioTime, getAudioTime, currentTimeProp, session?.item?.id, session?.mode]);

  const currentTime = subscribeAudioTime ? liveTime : currentTimeProp;

  useEffect(() => {
    if (!session || session.mode === 'radio' || !session.queue?.length) {
      setShowQueuePopover(false);
    }
  }, [session]);

  useEffect(() => {
    if (!showQueuePopover) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowQueuePopover(false);
    };
    const onPointerDown = (e: MouseEvent) => {
      if (queueContainerRef.current && !queueContainerRef.current.contains(e.target as Node)) {
        setShowQueuePopover(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onPointerDown);
    };
  }, [showQueuePopover]);

  if (!session) return null;

  const isRadio = session.mode === 'radio';
  const isAudiobook = session.mode === 'audiobook';
  const progressPct =
    !isRadio && duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

  const title = isRadio
    ? nowPlaying?.trackTitle || nowPlaying?.streamTitle || session.station?.name || 'Live Radio'
    : session.item?.title || 'Audio';

  const subtitle = isRadio
    ? [nowPlaying?.artist, nowPlaying?.stationName || session.station?.name]
        .filter(Boolean)
        .join(' · ')
    : session.item?.artist || session.item?.album || 'OmniGrid Audio';

  const artwork = isRadio
    ? nowPlaying?.artworkUrl || nowPlaying?.stationFavicon || session.station?.favicon
    : session.item?.artworkUrl;

  const kind = isRadio ? 'radio' : isAudiobook ? 'audiobook' : 'music';
  const accentColor = isRadio ? '#F59E0B' : isAudiobook ? '#8B5CF6' : '#06B6D4';

  return (
    <div className="fixed right-0 bottom-[calc(3.75rem+env(safe-area-inset-bottom,0px))] left-0 z-40 border-t border-[#1E293B] bg-[#07090F]/95 px-3 sm:px-4 py-2 backdrop-blur-md lg:bottom-0 lg:left-64">
      {!isRadio && duration > 0 && (
        <div className="pointer-events-none absolute top-0 right-0 left-0 h-0.5 bg-[#1E293B]/70">
          <div
            className="h-full transition-[width] duration-300"
            style={{ width: `${progressPct}%`, backgroundColor: accentColor }}
          />
        </div>
      )}
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 sm:gap-4">
        {/* Left: Artwork + Title (Clicking opens Full Player for music/audiobooks, or Radio stage) */}
        <button
          type="button"
          onClick={() => {
            if (!isRadio && onOpenFullPlayer) onOpenFullPlayer();
            else onOpenLyricsOrDeck();
          }}
          className="flex min-w-0 flex-1 items-center gap-3 text-left sm:max-w-xs group"
        >
          <MediaArtwork
            src={artwork}
            fallbackSrc={isRadio ? undefined : fallbackArtworkUrl}
            alt={title}
            kind={kind}
            className="h-11 w-11 shrink-0 rounded-lg border border-[#1E293B] transition-transform group-hover:scale-105"
            iconSize={18}
          />
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-[#F1F5F9] group-hover:text-white">
              {title}
            </p>
            <div className="flex items-center gap-1.5 truncate text-xs text-[#94A3B8]">
              {!isRadio && session.item?.artist && onOpenArtist ? (
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenArtist(session.item!.artist!);
                  }}
                  className="truncate hover:text-[#06B6D4] hover:underline"
                >
                  {subtitle}
                </span>
              ) : (
                <span className="truncate">{subtitle}</span>
              )}
            </div>
          </div>
        </button>

        {/* Center: Transport & Scrubber */}
        <div className="flex flex-col items-center gap-1.5 sm:flex-1 sm:max-w-lg">
          <div className="flex items-center gap-3">
            {!isRadio && !isAudiobook && (
              <button
                type="button"
                onClick={onToggleShuffle}
                aria-label="Toggle Shuffle"
                className={`hidden sm:inline-flex p-1.5 rounded-md transition-colors ${
                  shuffle ? 'text-[#06B6D4]' : 'text-[#94A3B8] hover:text-white'
                }`}
              >
                <Shuffle size={15} />
              </button>
            )}

            {isAudiobook ? (
              <button
                type="button"
                onClick={() => onSkipDelta(-15)}
                aria-label="Back 15 seconds"
                className="flex h-8 w-8 items-center justify-center rounded-md text-[#94A3B8] hover:text-white"
              >
                <RotateCcw size={16} />
              </button>
            ) : !isRadio ? (
              <button
                type="button"
                onClick={onPrev}
                aria-label="Previous Track"
                className="flex h-8 w-8 items-center justify-center rounded-md text-[#94A3B8] hover:text-white"
              >
                <SkipBack size={16} />
              </button>
            ) : null}

            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className="flex h-9 w-9 items-center justify-center rounded-full text-[#07090F] transition-transform active:scale-95"
              style={{ backgroundColor: accentColor }}
            >
              {isPlaying ? <Pause size={16} /> : <Play size={16} />}
            </button>

            {isAudiobook ? (
              <button
                type="button"
                onClick={() => onSkipDelta(30)}
                aria-label="Forward 30 seconds"
                className="flex h-8 w-8 items-center justify-center rounded-md text-[#94A3B8] hover:text-white"
              >
                <RotateCw size={16} />
              </button>
            ) : !isRadio ? (
              <button
                type="button"
                onClick={onNext}
                aria-label="Next Track"
                className="flex h-8 w-8 items-center justify-center rounded-md text-[#94A3B8] hover:text-white"
              >
                <SkipForward size={16} />
              </button>
            ) : null}

            {!isRadio && !isAudiobook && (
              <button
                type="button"
                onClick={onCycleRepeat}
                aria-label={`Repeat: ${repeatMode}`}
                className={`hidden sm:inline-flex items-center gap-0.5 p-1.5 rounded-md transition-colors ${
                  repeatMode !== 'off' ? 'text-[#06B6D4]' : 'text-[#94A3B8] hover:text-white'
                }`}
              >
                <Repeat size={15} />
                {repeatMode === 'one' && <span className="font-mono-data text-[10px]">1</span>}
              </button>
            )}
          </div>

          {!isRadio && (
            <div className="hidden w-full items-center gap-2 sm:flex">
              <span className="font-mono-data w-10 text-right text-[11px] text-[#94A3B8]">
                {formatDuration(currentTime)}
              </span>
              <input
                type="range"
                aria-label="Seek Audio"
                min={0}
                max={duration > 0 ? duration : 100}
                value={Math.min(currentTime, duration || 100)}
                onChange={(e) => onSeek(Number(e.target.value))}
                className="h-1 flex-1 accent-[#06B6D4]"
                style={{ accentColor }}
              />
              <button
                type="button"
                onClick={() => setShowRemaining((v) => !v)}
                title={showRemaining ? 'Showing time remaining (click for total)' : 'Showing total length (click for remaining)'}
                className="font-mono-data w-11 text-left text-[11px] text-[#94A3B8] hover:text-white"
              >
                {showRemaining && duration > 0
                  ? `-${formatDuration(Math.max(0, duration - currentTime))}`
                  : formatDuration(duration)}
              </button>
            </div>
          )}
        </div>

        {/* Right: Speed / Lyrics / Volume / Close */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {isAudiobook && (
            <select
              aria-label="Audiobook Playback Speed"
              value={playbackRate}
              onChange={(e) => onPlaybackRateChange(Number(e.target.value))}
              className="hidden sm:block h-8 rounded-lg border border-[#1E293B] bg-[#111622] px-2 font-mono-data text-xs text-[#F1F5F9]"
            >
              <option value={1}>1.0x</option>
              <option value={1.25}>1.25x</option>
              <option value={1.5}>1.5x</option>
              <option value={1.75}>1.75x</option>
              <option value={2}>2.0x</option>
            </select>
          )}

          {session.mode === 'music' && session.item && onToggleFavorite && (
            <button
              type="button"
              onClick={() => onToggleFavorite(session.item!)}
              aria-label={isFavorite ? 'Remove from Favorites' : 'Add to Favorites'}
              className={`hidden sm:flex h-8 w-8 items-center justify-center rounded-lg border transition-colors ${
                isFavorite
                  ? 'border-[#EC4899]/50 bg-[#EC4899]/15 text-[#EC4899]'
                  : 'border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white'
              }`}
            >
              <Heart size={14} fill={isFavorite ? 'currentColor' : 'none'} />
            </button>
          )}

          {session.mode === 'music' && session.item && onGoToAlbum && (
            <button
              type="button"
              onClick={() => onGoToAlbum(session.item!)}
              aria-label="Open Album Page"
              className="hidden h-8 items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs text-[#94A3B8] hover:text-[#06B6D4] lg:inline-flex"
            >
              <Disc3 size={13} />
              Album
            </button>
          )}

          {session.mode === 'music' && (
            <button
              type="button"
              onClick={onOpenLyricsOrDeck}
              aria-label="Open Lyrics Studio"
              className="hidden h-8 items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs text-[#94A3B8] hover:text-white md:inline-flex"
            >
              <FileText size={13} />
              Lyrics
            </button>
          )}

          {onOpenAudioControls && (
            <button
              type="button"
              onClick={onOpenAudioControls}
              aria-label="Open 10-Band EQ and Sleep Timer"
              className={`hidden sm:inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs whitespace-nowrap shrink-0 ${
                eqActive || sleepRemainingSec !== null
                  ? 'border-[#06B6D4] bg-[#06B6D4]/15 text-[#22D3EE]'
                  : 'border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white'
              }`}
            >
              <Sliders size={13} />
              <span>
                {sleepRemainingSec !== null
                  ? `${Math.ceil(sleepRemainingSec / 60)}m`
                  : 'EQ'}
              </span>
            </button>
          )}

          {!isRadio && session.queue && session.queue.length > 1 && onSelectQueueTrack && (
            <div ref={queueContainerRef} className="relative hidden sm:block">
              <button
                type="button"
                onClick={() => setShowQueuePopover((v) => !v)}
                aria-label="Toggle Up Next Queue"
                aria-expanded={showQueuePopover}
                className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs whitespace-nowrap shrink-0 ${
                  showQueuePopover
                    ? 'border-[#06B6D4] bg-[#06B6D4]/15 text-[#22D3EE]'
                    : 'border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white'
                }`}
              >
                <ListMusic size={13} />
                <span className="font-mono-data">{session.queue.length}</span>
              </button>

              {showQueuePopover && (
                <div
                  role="dialog"
                  aria-label="Up Next Queue"
                  className="absolute right-0 bottom-full z-50 mb-2 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-[#1E293B] bg-[#0B0F18]/98 shadow-2xl backdrop-blur-md"
                >
                  <div className="flex items-center justify-between border-b border-[#1E293B] px-3.5 py-2.5">
                    <span className="font-display text-xs font-semibold tracking-wide text-[#F1F5F9] uppercase">
                      Play Queue ({session.queue.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowQueuePopover(false)}
                      aria-label="Close Queue"
                      className="text-[#94A3B8] hover:text-white"
                    >
                      <X size={13} />
                    </button>
                  </div>
                  <div className="max-h-72 divide-y divide-[#1E293B]/60 overflow-y-auto p-1.5">
                    {session.queue.map((qTrack, qIdx) => {
                      const isCurrent = session.item?.id === qTrack.id;
                      return (
                        <button
                          key={`${qTrack.id}_${qIdx}`}
                          type="button"
                          onClick={() => {
                            onSelectQueueTrack(qTrack, session.queue!);
                            setShowQueuePopover(false);
                          }}
                          className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
                            isCurrent
                              ? 'bg-[#06B6D4]/15 text-[#22D3EE]'
                              : 'text-[#CBD5E1] hover:bg-[#111622]'
                          }`}
                        >
                          <span className="font-mono-data w-5 shrink-0 text-[11px] text-[#94A3B8]">
                            {qIdx + 1}
                          </span>
                          <MediaArtwork
                            src={qTrack.artworkUrl}
                            fallbackSrc={fallbackArtworkUrl}
                            alt={qTrack.title}
                            kind={kind}
                            className="h-8 w-8 shrink-0 rounded border border-[#1E293B]"
                            iconSize={12}
                          />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-medium">{qTrack.title}</p>
                            <p className="truncate text-[11px] text-[#94A3B8]">
                              {qTrack.artist || qTrack.album || 'Track'}
                            </p>
                          </div>
                          {qTrack.durationSec ? (
                            <span className="font-mono-data shrink-0 text-[10px] text-[#94A3B8]">
                              {formatDuration(qTrack.durationSec)}
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {!isRadio && onOpenFullPlayer && (
            <button
              type="button"
              onClick={onOpenFullPlayer}
              aria-label="Open Full-Screen Player"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white"
            >
              <Maximize2 size={14} />
            </button>
          )}

          <div className="hidden items-center gap-1.5 md:flex">
            <button
              type="button"
              onClick={onToggleMute}
              aria-label={muted ? 'Unmute' : 'Mute'}
              className="p-1 text-[#94A3B8] hover:text-white"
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
              className="h-1 w-20 accent-[#F1F5F9]"
            />
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Stop and Close Audio Bar"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#94A3B8] hover:bg-[#111622] hover:text-white"
          >
            <X size={15} />
          </button>
        </div>
      </div>
    </div>
  );
});
