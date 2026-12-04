import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  Disc3,
  FileText,
  ListMusic,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { ActiveAudioSession, LrcLine, MediaItem } from '../types/omnigrid';
import { formatDuration, getParentFolder, parseLrc } from '../utils/format';
import { MediaArtwork } from './MediaArtwork';

interface SpotifyFullPlayerModalProps {
  isOpen: boolean;
  session: ActiveAudioSession | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeatMode: 'off' | 'all' | 'one';
  lyricsText: string | null;
  isFetchingLyrics?: boolean;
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
  onGoToAlbum: (track: MediaItem) => void;
  onFetchLyrics?: (track: MediaItem) => Promise<void>;
}

export const SpotifyFullPlayerModal: React.FC<SpotifyFullPlayerModalProps> = ({
  isOpen,
  session,
  isPlaying,
  currentTime,
  duration,
  volume,
  muted,
  shuffle,
  repeatMode,
  lyricsText,
  isFetchingLyrics = false,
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
  onGoToAlbum,
  onFetchLyrics,
}) => {
  const [rightPanel, setRightPanel] = useState<'queue' | 'lyrics'>('queue');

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

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#06090F] text-[#F1F5F9]"
      role="dialog"
      aria-modal="true"
      aria-label={`Now Playing: ${track.title}`}
    >
      {/* Dynamic Blurred Album Artwork Backdrop */}
      {track.artworkUrl && (
        <img
          src={track.artworkUrl}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          className="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover opacity-30 blur-3xl transition-all duration-700"
        />
      )}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#07090F]/75 via-[#07090F]/90 to-[#06090F]" />

      {/* Header Bar */}
      <header className="relative z-10 flex items-center justify-between gap-4 border-b border-white/10 px-5 py-3.5 lg:px-10">
        <button
          type="button"
          onClick={onClose}
          aria-label="Minimize Player"
          className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-black/40 px-3.5 py-1.5 text-xs font-medium text-[#CBD5E1] backdrop-blur-md hover:bg-white/10 hover:text-white"
        >
          <ChevronDown size={16} />
          Minimize
        </button>

        <button
          type="button"
          onClick={() => onGoToAlbum(track)}
          className="min-w-0 text-center group"
        >
          <p className="text-[11px] font-medium uppercase tracking-wider text-[#94A3B8]">
            {isAudiobook ? 'Playing Audiobook' : 'Playing From Album'}
          </p>
          <p className="truncate text-xs font-semibold text-white group-hover:text-[#06B6D4] group-hover:underline">
            {albumLabel}
          </p>
        </button>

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
      </header>

      {/* Main Split Stage */}
      <div className="relative z-10 mx-auto grid min-h-0 w-full max-w-7xl flex-1 grid-cols-1 gap-8 overflow-y-auto px-6 py-6 lg:grid-cols-12 lg:items-center lg:px-10">
        {/* Left/Center: Cover Art & Spotify Transport Controls */}
        <div className="flex flex-col items-center justify-center space-y-6 lg:col-span-7">
          <button
            type="button"
            onClick={() => onGoToAlbum(track)}
            title="View Album Page"
            className="group relative w-full max-w-[340px] sm:max-w-[380px] text-left"
          >
            <MediaArtwork
              src={track.artworkUrl}
              alt={track.title}
              kind={isAudiobook ? 'audiobook' : 'music'}
              aspectClass="aspect-square"
              className="w-full rounded-2xl border border-white/15 shadow-2xl transition-transform duration-300 group-hover:scale-[1.02]"
              iconSize={64}
            />
          </button>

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
                  {artistLabel}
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

            {/* Volume */}
            <div className="flex items-center justify-center gap-3 pt-1">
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
            </div>
          </div>
        </div>

        {/* Right Panel: Up Next Queue OR Synchronized Lyrics */}
        <aside className="flex h-[360px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-black/35 backdrop-blur-xl lg:col-span-5 lg:h-[520px]">
          <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
            <h2 className="font-display text-sm font-semibold text-white">
              {rightPanel === 'queue' ? `Up Next (${queue.length})` : 'Synchronized Lyrics'}
            </h2>
            <div className="flex items-center gap-2">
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
              <span className="font-mono-data text-[11px] text-[#94A3B8]">
                {rightPanel === 'queue' ? 'Tap track to play' : 'Tap line to seek'}
              </span>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {rightPanel === 'queue' ? (
              <div className="space-y-1">
                {queue.map((qItem, idx) => {
                  const isCurrent = qItem.id === track.id;
                  return (
                    <button
                      key={`${qItem.id}_${idx}`}
                      type="button"
                      onClick={() => (isCurrent ? onTogglePlay() : onSelectQueueTrack(qItem, queue))}
                      className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors ${
                        isCurrent ? 'bg-white/12 text-white' : 'hover:bg-white/5 text-[#CBD5E1]'
                      }`}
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
                  );
                })}
              </div>
            ) : parsedLyrics.length > 0 ? (
              <div className="space-y-2 p-2">
                {parsedLyrics.map((line, idx) => {
                  const isActive = idx === activeLyricIdx;
                  return (
                    <button
                      key={`${line.timeSec}_${idx}`}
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
    </div>
  );
};
