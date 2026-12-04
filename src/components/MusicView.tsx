import React, { useMemo, useRef, useState } from 'react';
import {
  Disc3,
  FileText,
  FolderOpen,
  Music2,
  Pause,
  Play,
  RefreshCw,
  Search,
} from 'lucide-react';
import { LrcLine, MediaItem } from '../types/omnigrid';
import { formatBytes, formatDuration, groupMusicByAlbum, parseLrc } from '../utils/format';
import { MediaArtwork } from './MediaArtwork';

interface MusicViewProps {
  tracks: MediaItem[];
  activeTrack: MediaItem | null;
  isPlaying: boolean;
  currentTime: number;
  lyricsText: string | null;
  isRefreshingMetadata?: boolean;
  onPlayTrack: (track: MediaItem, queue: MediaItem[]) => void;
  onTogglePlay: () => void;
  onSeekTo: (timeSec: number) => void;
  onAttachLocalLyrics: (trackId: string, text: string) => void;
  onOpenLocalFiles: () => void;
  onRefreshMetadata?: () => void;
}

export const MusicView: React.FC<MusicViewProps> = ({
  tracks,
  activeTrack,
  isPlaying,
  currentTime,
  lyricsText,
  isRefreshingMetadata = false,
  onPlayTrack,
  onTogglePlay,
  onSeekTo,
  onAttachLocalLyrics,
  onOpenLocalFiles,
  onRefreshMetadata,
}) => {
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<'albums' | 'tracks' | 'lyrics'>('albums');
  const [selectedAlbumKey, setSelectedAlbumKey] = useState<string | null>(null);
  const lrcInputRef = useRef<HTMLInputElement | null>(null);

  const filteredTracks = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return tracks;
    return tracks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        (t.artist || '').toLowerCase().includes(q) ||
        (t.album || '').toLowerCase().includes(q) ||
        (t.genres || []).some((g) => g.toLowerCase().includes(q))
    );
  }, [tracks, search]);

  const albums = useMemo(() => groupMusicByAlbum(filteredTracks), [filteredTracks]);

  const selectedAlbum = useMemo(() => {
    if (!selectedAlbumKey) return null;
    return albums.find((a) => `${a.album}::${a.artist}` === selectedAlbumKey) || null;
  }, [albums, selectedAlbumKey]);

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

  const handleUploadLrc = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeTrack) return;
    const text = await file.text();
    onAttachLocalLyrics(activeTrack.id, text);
  };

  const selectedAlbumYear = selectedAlbum?.tracks.find((t) => t.year)?.year;
  const selectedAlbumGenre = selectedAlbum?.tracks.find((t) => t.genres?.length)?.genres?.[0];

  return (
    <div className="space-y-6 pb-10">
      {/* Header & Controls */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F1F5F9]">Music Studio</h1>
          <p className="text-xs text-[#94A3B8]">
            {tracks.length} tracks · Embedded ID3/FLAC cover art, online scrapers & synced `.lrc`
            lyrics
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {onRefreshMetadata && tracks.length > 0 && (
            <button
              type="button"
              disabled={isRefreshingMetadata}
              onClick={onRefreshMetadata}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw size={13} className={isRefreshingMetadata ? 'animate-spin' : ''} />
              {isRefreshingMetadata ? 'Fetching Art...' : 'Fetch Covers & Tags'}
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
              placeholder="Filter tracks, artists, albums..."
              className="h-9 w-56 rounded-lg border border-[#1E293B] bg-[#111622] pr-3 pl-9 text-sm text-[#F1F5F9] placeholder:text-[#94A3B8]/60"
            />
          </div>

          <div className="flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] p-1">
            {(['albums', 'tracks', 'lyrics'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => {
                  setTab(t);
                  if (t !== 'albums') setSelectedAlbumKey(null);
                }}
                className={`rounded-md px-3 py-1 text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 ${
                  tab === t
                    ? 'bg-[#06B6D4] font-semibold text-[#07090F]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Empty State */}
      {tracks.length === 0 && tab !== 'lyrics' ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-[#1E293B] bg-[#111622] px-6 py-16 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#06B6D4]/15 text-[#06B6D4]">
            <Music2 size={24} />
          </div>
          <h2 className="font-display mt-4 text-lg font-semibold text-[#F1F5F9]">
            Music Studio is ready
          </h2>
          <p className="mt-2 max-w-md text-sm text-[#94A3B8]">
            Set your Music server folder in Settings or connect MediaGrabber to stream `.flac`,
            `.mp3`, `.m4a`, `.opus`, `.ogg`, or `.wav` files with cover art and `.lrc` lyrics.
          </p>
          <button
            type="button"
            onClick={onOpenLocalFiles}
            className="mt-6 inline-flex items-center gap-2 rounded-lg bg-[#06B6D4] px-4 py-2 text-sm font-semibold text-[#07090F] hover:bg-[#22D3EE] whitespace-nowrap shrink-0"
          >
            <FolderOpen size={16} />
            Load Local Music + .lrc
          </button>
        </div>
      ) : tab === 'albums' && !selectedAlbum ? (
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {albums.map((album) => {
            const key = `${album.album}::${album.artist}`;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setSelectedAlbumKey(key)}
                className="group text-left"
              >
                <div className="relative overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
                  <MediaArtwork
                    src={album.artworkUrl}
                    alt={album.album}
                    kind="music"
                    aspectClass="aspect-square"
                    className="transition-transform duration-300 group-hover:scale-105"
                  />
                  <div className="absolute right-3 bottom-3 flex h-11 w-11 translate-y-2 items-center justify-center rounded-full bg-[#06B6D4] text-[#07090F] opacity-0 shadow-xl transition-all group-hover:translate-y-0 group-hover:opacity-100">
                    <Play size={18} fill="currentColor" />
                  </div>
                </div>
                <p className="mt-2.5 truncate text-sm font-semibold text-[#F1F5F9]">
                  {album.album}
                </p>
                <p className="truncate text-xs text-[#94A3B8]">
                  {album.artist} · {album.tracks.length}{' '}
                  {album.tracks.length === 1 ? 'track' : 'tracks'}
                </p>
              </button>
            );
          })}
        </div>
      ) : tab === 'albums' && selectedAlbum ? (
        <div className="space-y-6">
          {/* Atmospheric Album Hero */}
          <div className="relative overflow-hidden rounded-2xl border border-[#1E293B] bg-[#0B111C]">
            <img
              src={
                selectedAlbum.artworkUrl ||
                '/src/assets/images/studio_vinyl_deck_1796330623023.jpg'
              }
              alt=""
              aria-hidden="true"
              referrerPolicy="no-referrer"
              className="absolute inset-0 h-full w-full scale-110 object-cover opacity-20 blur-2xl"
            />
            <div className="relative z-10 flex flex-col gap-6 p-6 sm:flex-row sm:items-end md:p-8">
              <MediaArtwork
                src={selectedAlbum.artworkUrl}
                alt={selectedAlbum.album}
                kind="music"
                className="h-40 w-40 shrink-0 rounded-xl shadow-2xl"
              />
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => setSelectedAlbumKey(null)}
                  className="text-xs font-medium text-[#06B6D4] hover:underline"
                >
                  All Albums
                </button>
                <h2 className="font-display text-3xl font-extrabold text-white">
                  {selectedAlbum.album}
                </h2>
                <p className="text-sm text-[#CBD5E1]">
                  {[
                    selectedAlbum.artist,
                    selectedAlbumYear ? String(selectedAlbumYear) : null,
                    selectedAlbumGenre || null,
                    `${selectedAlbum.tracks.length} tracks`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => onPlayTrack(selectedAlbum.tracks[0], selectedAlbum.tracks)}
                    className="inline-flex h-11 items-center gap-2 rounded-full bg-[#06B6D4] px-6 text-sm font-semibold text-[#07090F] transition-transform hover:scale-[1.03] hover:bg-[#22D3EE] whitespace-nowrap shrink-0"
                  >
                    <Play size={16} fill="currentColor" />
                    Play Album
                  </button>
                </div>
              </div>
            </div>
          </div>

          <TrackTable
            tracks={selectedAlbum.tracks}
            activeTrack={activeTrack}
            isPlaying={isPlaying}
            onPlayTrack={(t) => onPlayTrack(t, selectedAlbum.tracks)}
            onTogglePlay={onTogglePlay}
          />
        </div>
      ) : tab === 'tracks' ? (
        <TrackTable
          tracks={filteredTracks}
          activeTrack={activeTrack}
          isPlaying={isPlaying}
          onPlayTrack={(t) => onPlayTrack(t, filteredTracks)}
          onTogglePlay={onTogglePlay}
        />
      ) : (
        /* Synchronized Lyrics Theater */
        <div className="relative overflow-hidden rounded-2xl border border-[#1E293B] bg-[#0B111C] p-6 md:p-8">
          <img
            src={
              activeTrack?.artworkUrl ||
              '/src/assets/images/studio_vinyl_deck_1796330623023.jpg'
            }
            alt=""
            aria-hidden="true"
            referrerPolicy="no-referrer"
            className="absolute inset-0 h-full w-full scale-110 object-cover opacity-15 blur-3xl"
          />
          <div className="relative z-10 grid grid-cols-1 gap-8 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-4">
              <MediaArtwork
                src={activeTrack?.artworkUrl}
                alt={activeTrack?.title || 'Music Studio'}
                kind="music"
                className="rounded-2xl shadow-2xl"
              />
              <div className="space-y-1">
                <h2 className="font-display text-xl font-bold text-white">
                  {activeTrack ? activeTrack.title : 'No Track Active'}
                </h2>
                <p className="text-sm text-[#CBD5E1]">
                  {activeTrack
                    ? `${activeTrack.artist || 'Unknown Artist'} · ${activeTrack.album || 'Single'}`
                    : 'Select a track from Albums or Tracks to view synchronized lyrics.'}
                </p>
              </div>

              {activeTrack && (
                <div>
                  <input
                    ref={lrcInputRef}
                    type="file"
                    accept=".lrc,.txt"
                    onChange={handleUploadLrc}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => lrcInputRef.current?.click()}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-white/15 bg-black/40 px-4 py-2 text-xs font-medium text-[#F1F5F9] hover:bg-white/10"
                  >
                    <FileText size={14} />
                    Load Sidecar .lrc File
                  </button>
                </div>
              )}
            </div>

            <div className="lg:col-span-8">
              <div className="mb-4 flex items-center justify-between border-b border-white/10 pb-3">
                <h3 className="font-display text-base font-semibold text-white">
                  Synchronized Lyrics
                </h3>
                <span className="font-mono-data text-xs text-[#94A3B8]">
                  Click any line to seek
                </span>
              </div>

              {!activeTrack ? (
                <p className="py-16 text-center text-sm text-[#94A3B8]">
                  Play any music track to load synchronized `.lrc` lyrics.
                </p>
              ) : parsedLyrics.length > 0 ? (
                <div className="max-h-[480px] space-y-3 overflow-y-auto pr-2">
                  {parsedLyrics.map((line, i) => {
                    const isActive = i === activeLyricIdx;
                    return (
                      <button
                        key={`${line.timeSec}_${i}`}
                        type="button"
                        onClick={() => onSeekTo(line.timeSec)}
                        className={`flex w-full items-baseline gap-4 rounded-xl px-4 py-2.5 text-left transition-all ${
                          isActive
                            ? 'bg-white/10 text-white'
                            : 'text-white/45 hover:bg-white/5 hover:text-white/85'
                        }`}
                      >
                        <span className="font-mono-data w-12 shrink-0 text-xs text-[#06B6D4]">
                          {formatDuration(line.timeSec)}
                        </span>
                        <span
                          className={`font-display leading-snug ${
                            isActive ? 'text-xl font-bold md:text-2xl' : 'text-base font-medium md:text-lg'
                          }`}
                        >
                          {line.text}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : lyricsText ? (
                <pre className="max-h-[480px] overflow-y-auto whitespace-pre-wrap font-sans text-base leading-relaxed text-[#CBD5E1]">
                  {lyricsText}
                </pre>
              ) : (
                <div className="py-16 text-center">
                  <Disc3 size={28} className="mx-auto text-[#06B6D4]/70" />
                  <p className="mt-3 text-sm text-[#94A3B8]">
                    No `.lrc` lyrics found for this track. Attach a local `.lrc` file on the left.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

interface TrackTableProps {
  tracks: MediaItem[];
  activeTrack: MediaItem | null;
  isPlaying: boolean;
  onPlayTrack: (track: MediaItem) => void;
  onTogglePlay: () => void;
}

const TrackTable: React.FC<TrackTableProps> = ({
  tracks,
  activeTrack,
  isPlaying,
  onPlayTrack,
  onTogglePlay,
}) => {
  return (
    <div className="overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]/70">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-[#1E293B] text-xs text-[#94A3B8]">
          <tr>
            <th className="w-12 px-4 py-3 font-medium">#</th>
            <th className="px-4 py-3 font-medium">Title</th>
            <th className="hidden px-4 py-3 font-medium md:table-cell">Artist</th>
            <th className="hidden px-4 py-3 font-medium lg:table-cell">Album</th>
            <th className="px-4 py-3 text-right font-medium">Format / Size</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#1E293B]/40">
          {tracks.map((track, idx) => {
            const isCurrent = activeTrack?.id === track.id;
            return (
              <tr
                key={track.id}
                onClick={() => (isCurrent ? onTogglePlay() : onPlayTrack(track))}
                className={`group cursor-pointer transition-colors ${
                  isCurrent ? 'bg-[#06B6D4]/12' : 'hover:bg-white/[0.04]'
                }`}
              >
                <td className="font-mono-data px-4 py-3 text-xs text-[#94A3B8]">
                  {isCurrent ? (
                    isPlaying ? (
                      <Pause size={14} className="text-[#06B6D4]" />
                    ) : (
                      <Play size={14} className="text-[#06B6D4]" />
                    )
                  ) : (
                    <>
                      <span className="group-hover:hidden">{idx + 1}</span>
                      <Play size={14} className="hidden text-white group-hover:inline" />
                    </>
                  )}
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-3">
                    <MediaArtwork
                      src={track.artworkUrl}
                      alt={track.title}
                      kind="music"
                      className="h-10 w-10 shrink-0 rounded-md"
                      iconSize={15}
                    />
                    <span
                      className={`truncate font-medium ${
                        isCurrent ? 'text-[#06B6D4]' : 'text-[#F1F5F9]'
                      }`}
                    >
                      {track.title}
                    </span>
                  </div>
                </td>
                <td className="hidden px-4 py-3 text-xs text-[#94A3B8] md:table-cell">
                  {track.artist || 'Unknown Artist'}
                </td>
                <td className="hidden px-4 py-3 text-xs text-[#94A3B8] lg:table-cell">
                  {track.album || 'Single'}
                </td>
                <td className="font-mono-data px-4 py-3 text-right text-xs text-[#94A3B8]">
                  {track.extension.replace('.', '').toUpperCase()} · {formatBytes(track.sizeBytes)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};
