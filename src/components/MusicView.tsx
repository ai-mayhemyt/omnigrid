import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Disc3,
  FileText,
  FolderOpen,
  Maximize2,
  Music2,
  Pause,
  Play,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react';
import { LrcLine, MediaItem } from '../types/omnigrid';
import {
  compareLibraryTracksByMetadata,
  findMatchingAlbumForTrack,
  formatBytes,
  formatDuration,
  getParentFolder,
  groupMusicByAlbum,
  parseLrc,
} from '../utils/format';
import { MediaArtwork } from './MediaArtwork';

interface MusicViewProps {
  titleOverride?: string;
  tracks: MediaItem[];
  activeTrack: MediaItem | null;
  isPlaying: boolean;
  currentTime: number;
  lyricsText: string | null;
  isRefreshingMetadata?: boolean;
  isFetchingLyrics?: boolean;
  requestedAlbumKey?: { album: string; artist: string } | null;
  onClearRequestedAlbum?: () => void;
  onOpenFullPlayer?: () => void;
  onPlayTrack: (track: MediaItem, queue: MediaItem[]) => void;
  onTogglePlay: () => void;
  onSeekTo: (timeSec: number) => void;
  onAttachLocalLyrics: (trackId: string, text: string) => void;
  onFetchLyrics?: (track: MediaItem) => Promise<void>;
  onOpenLocalFiles: () => void;
  onRefreshMetadata?: () => void;
  onOpenArtist?: (artistName: string) => void;
}

export function computeTrackAlbumKey(track: MediaItem): string {
  const albumName =
    track.album?.trim() || getParentFolder(track.relativePath || track.filename) || 'Singles';
  const artistName = (track.albumArtist || track.artist)?.trim() || 'Unknown Artist';
  return `${albumName}::${artistName}`;
}

export const MusicView: React.FC<MusicViewProps> = ({
  titleOverride,
  tracks,
  activeTrack,
  isPlaying,
  currentTime,
  lyricsText,
  isRefreshingMetadata = false,
  isFetchingLyrics = false,
  requestedAlbumKey = null,
  onClearRequestedAlbum,
  onOpenFullPlayer,
  onPlayTrack,
  onTogglePlay,
  onSeekTo,
  onAttachLocalLyrics,
  onFetchLyrics,
  onOpenLocalFiles,
  onRefreshMetadata,
  onOpenArtist,
}) => {
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<'albums' | 'artists' | 'tracks' | 'suggestions' | 'lyrics'>('albums');
  const [albumSort, setAlbumSort] = useState<'title' | 'year-desc' | 'year-asc' | 'artist' | 'recent'>('title');
  const [selectedAlbumKey, setSelectedAlbumKey] = useState<string | null>(null);
  const lrcInputRef = useRef<HTMLInputElement | null>(null);

  const filteredTracks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matched = !q
      ? tracks
      : tracks.filter(
          (t) =>
            t.title.toLowerCase().includes(q) ||
            (t.artist || '').toLowerCase().includes(q) ||
            (t.albumArtist || '').toLowerCase().includes(q) ||
            (t.album || '').toLowerCase().includes(q) ||
            (t.genres || []).some((g) => g.toLowerCase().includes(q))
        );
    return [...matched].sort(compareLibraryTracksByMetadata);
  }, [tracks, search]);

  const albums = useMemo(() => {
    const grouped = groupMusicByAlbum(filteredTracks);
    if (albumSort === 'year-desc') {
      return [...grouped].sort((a, b) => {
        const ya = Number(a.year) || 0;
        const yb = Number(b.year) || 0;
        if (ya !== yb) return yb - ya;
        return (a.albumSort || a.album).localeCompare(b.albumSort || b.album, undefined, { numeric: true, sensitivity: 'base' });
      });
    }
    if (albumSort === 'year-asc') {
      return [...grouped].sort((a, b) => {
        const ya = Number(a.year) || 9999;
        const yb = Number(b.year) || 9999;
        if (ya !== yb) return ya - yb;
        return (a.albumSort || a.album).localeCompare(b.albumSort || b.album, undefined, { numeric: true, sensitivity: 'base' });
      });
    }
    if (albumSort === 'artist') {
      return [...grouped].sort((a, b) => {
        const artCmp = a.artist.localeCompare(b.artist, undefined, { sensitivity: 'base' });
        if (artCmp !== 0) return artCmp;
        const ya = Number(a.year) || 0;
        const yb = Number(b.year) || 0;
        if (ya !== yb) return yb - ya;
        return (a.albumSort || a.album).localeCompare(b.albumSort || b.album, undefined, { numeric: true, sensitivity: 'base' });
      });
    }
    if (albumSort === 'recent') {
      return [...grouped].sort((a, b) => {
        const aMax = Math.max(...a.tracks.map((t) => Date.parse(t.modifiedAt) || 0));
        const bMax = Math.max(...b.tracks.map((t) => Date.parse(t.modifiedAt) || 0));
        return bMax - aMax;
      });
    }
    return grouped;
  }, [filteredTracks, albumSort]);
  const allAlbums = useMemo(() => groupMusicByAlbum(tracks), [tracks]);

  // Navigate cleanly to an album page when requested externally (e.g., from Full Player, Dock, or Home)
  useEffect(() => {
    if (!requestedAlbumKey) return;
    const reqAlbumLower = requestedAlbumKey.album.toLowerCase();
    const reqArtistLower = requestedAlbumKey.artist.toLowerCase();
    const match =
      allAlbums.find(
        (a) => a.album.toLowerCase() === reqAlbumLower && a.artist.toLowerCase() === reqArtistLower
      ) || allAlbums.find((a) => a.album.toLowerCase() === reqAlbumLower);

    setSearch('');
    setTab('albums');
    if (match) {
      setSelectedAlbumKey(`${match.album}::${match.artist}`);
    } else {
      setSelectedAlbumKey(`${requestedAlbumKey.album}::${requestedAlbumKey.artist}`);
    }
    onClearRequestedAlbum?.();
  }, [requestedAlbumKey, allAlbums, onClearRequestedAlbum]);

  const selectedAlbum = useMemo(() => {
    if (!selectedAlbumKey) return null;
    return (
      albums.find(
        (a) => `${a.album.toLowerCase()}::${a.artist.toLowerCase()}` === selectedAlbumKey.toLowerCase()
      ) ||
      allAlbums.find(
        (a) => `${a.album.toLowerCase()}::${a.artist.toLowerCase()}` === selectedAlbumKey.toLowerCase()
      ) ||
      null
    );
  }, [albums, allAlbums, selectedAlbumKey]);

  const suggestedAlbums = useMemo(() => {
    return [...allAlbums]
      .sort((a, b) => {
        const aMax = Math.max(...a.tracks.map((t) => Date.parse(t.modifiedAt) || 0));
        const bMax = Math.max(...b.tracks.map((t) => Date.parse(t.modifiedAt) || 0));
        return bMax - aMax;
      })
      .slice(0, 10);
  }, [allAlbums]);

  const quickPickTracks = useMemo(() => {
    const picked: MediaItem[] = [];
    const seenArtists = new Set<string>();
    const sorted = [...tracks].sort(
      (a, b) => (Date.parse(b.modifiedAt) || 0) - (Date.parse(a.modifiedAt) || 0)
    );
    for (const t of sorted) {
      const artistKey = (t.artist || t.album || t.id).toLowerCase();
      if (!seenArtists.has(artistKey) || picked.length < 8) {
        seenArtists.add(artistKey);
        picked.push(t);
      }
      if (picked.length >= 12) break;
    }
    return picked;
  }, [tracks]);

  const artistDirectory = useMemo(() => {
    const map = new Map<string, { artist: string; artworkUrl?: string; tracks: MediaItem[]; albumCount: Set<string> }>();
    for (const t of filteredTracks) {
      const artist = t.artist?.trim();
      if (!artist || artist === 'Unknown Artist') continue;
      const key = artist.toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.tracks.push(t);
        if (t.album) existing.albumCount.add(t.album.toLowerCase());
        if (!existing.artworkUrl && t.artworkUrl) existing.artworkUrl = t.artworkUrl;
      } else {
        const albumCount = new Set<string>();
        if (t.album) albumCount.add(t.album.toLowerCase());
        map.set(key, { artist, artworkUrl: t.artworkUrl, tracks: [t], albumCount });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.tracks.length - a.tracks.length);
  }, [filteredTracks]);

  const artistMixes = useMemo(() => artistDirectory.slice(0, 8), [artistDirectory]);

  const moodMixes = useMemo(() => {
    const defs = [
      { id: 'workout', title: 'Workout & High Energy', tags: ['rock', 'hip', 'rap', 'edm', 'dance', 'pop', 'metal', 'electronic'] },
      { id: 'chill', title: 'Chill & Acoustic', tags: ['chill', 'acoustic', 'indie', 'folk', 'ambient', 'lo-fi', 'soul'] },
      { id: 'focus', title: 'Deep Focus & Instrumental', tags: ['classical', 'jazz', 'score', 'soundtrack', 'instrumental', 'piano'] },
      { id: 'latenight', title: 'Late Night Drive', tags: ['r&b', 'synth', 'trip', 'wave', 'blues', 'alternative'] },
    ];
    return defs
      .map((d) => {
        const matched = tracks.filter((t) => {
          const text = [...(t.genres || []), t.title, t.album || ''].join(' ').toLowerCase();
          return d.tags.some((tg) => text.includes(tg));
        });
        return { ...d, tracks: matched.length > 0 ? matched : tracks.slice(0, 12) };
      })
      .filter((m) => m.tracks.length > 0);
  }, [tracks]);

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

  const openAlbumForTrack = (track: MediaItem) => {
    setSearch('');
    setTab('albums');
    const matched = findMatchingAlbumForTrack(allAlbums, track);
    setSelectedAlbumKey(
      matched ? `${matched.album}::${matched.artist}` : computeTrackAlbumKey(track)
    );
  };

  const selectedAlbumYear = selectedAlbum?.tracks.find((t) => t.year)?.year;
  const selectedAlbumGenre = selectedAlbum?.tracks.find((t) => t.genres?.length)?.genres?.[0];

  return (
    <div className="space-y-6 pb-10">
      {/* Header & Controls */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F1F5F9]">
            {titleOverride || 'Music Studio'}
          </h1>
          <p className="text-xs text-[#94A3B8]">
            {tracks.length} tracks · {allAlbums.length} albums · Click any cover art to open its Album Page or launch Full-Screen
            Player
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {activeTrack && onOpenFullPlayer && (
            <button
              type="button"
              onClick={onOpenFullPlayer}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#06B6D4]/40 bg-[#06B6D4]/15 px-3 text-xs font-medium text-[#67E8F9] hover:bg-[#06B6D4]/25 whitespace-nowrap shrink-0"
            >
              <Maximize2 size={13} />
              Full Player
            </button>
          )}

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

          {tab === 'albums' && !selectedAlbum && (
            <select
              aria-label="Sort albums by metadata"
              value={albumSort}
              onChange={(e) =>
                setAlbumSort(e.target.value as 'title' | 'year-desc' | 'year-asc' | 'artist' | 'recent')
              }
              className="h-9 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs font-medium text-[#F1F5F9]"
            >
              <option value="title">Sort: Album Title (Metadata)</option>
              <option value="artist">Sort: Artist → Year</option>
              <option value="year-desc">Sort: Release Year (Newest)</option>
              <option value="year-asc">Sort: Release Year (Oldest)</option>
              <option value="recent">Sort: Recently Added</option>
            </select>
          )}

          <div className="flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] p-1">
            {(['albums', 'artists', 'tracks', 'suggestions', 'lyrics'] as const).map((t) => (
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
              <div key={key} className="group relative text-left">
                <button
                  type="button"
                  onClick={() => setSelectedAlbumKey(key)}
                  className="w-full text-left"
                >
                  <div className="relative overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
                    <MediaArtwork
                      src={album.artworkUrl}
                      alt={album.album}
                      kind="music"
                      aspectClass="aspect-square"
                      className="transition-transform duration-300 group-hover:scale-105"
                    />
                  </div>
                  <p className="mt-2.5 truncate text-sm font-semibold text-[#F1F5F9] group-hover:text-[#06B6D4]">
                    {album.album}
                  </p>
                  <p className="truncate text-xs text-[#94A3B8]">
                    {album.artist}
                    {album.year ? ` · ${album.year}` : ''} · {album.tracks.length}{' '}
                    {album.tracks.length === 1 ? 'track' : 'tracks'}
                  </p>
                </button>
                <button
                  type="button"
                  aria-label={`Play ${album.album}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onPlayTrack(album.tracks[0], album.tracks);
                  }}
                  className="absolute right-3 bottom-14 flex h-11 w-11 translate-y-2 items-center justify-center rounded-full bg-[#06B6D4] text-[#07090F] opacity-0 shadow-xl transition-all group-hover:translate-y-0 group-hover:opacity-100"
                >
                  <Play size={18} fill="currentColor" />
                </button>
              </div>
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
                className="h-44 w-44 shrink-0 rounded-xl shadow-2xl"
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
                  {onOpenArtist && selectedAlbum.artist !== 'Unknown Artist' ? (
                    <button
                      type="button"
                      onClick={() => onOpenArtist(selectedAlbum.artist)}
                      className="font-semibold text-[#06B6D4] hover:underline"
                    >
                      {selectedAlbum.artist}
                    </button>
                  ) : (
                    <span>{selectedAlbum.artist}</span>
                  )}
                  {[
                    selectedAlbumYear ? String(selectedAlbumYear) : null,
                    selectedAlbumGenre || null,
                    `${selectedAlbum.tracks.length} tracks`,
                  ]
                    .filter(Boolean)
                    .map((p) => ` · ${p}`)
                    .join('')}
                </p>
                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => onPlayTrack(selectedAlbum.tracks[0], selectedAlbum.tracks)}
                    className="inline-flex h-11 items-center gap-2 rounded-full bg-[#06B6D4] px-6 text-sm font-semibold text-[#07090F] transition-transform hover:scale-[1.03] hover:bg-[#22D3EE] whitespace-nowrap shrink-0"
                  >
                    <Play size={16} fill="currentColor" />
                    Play Album
                  </button>
                  {onOpenFullPlayer && activeTrack && (
                    <button
                      type="button"
                      onClick={onOpenFullPlayer}
                      className="inline-flex h-11 items-center gap-2 rounded-full border border-white/15 bg-black/40 px-5 text-sm font-medium text-white backdrop-blur-md hover:bg-white/10 whitespace-nowrap shrink-0"
                    >
                      <Maximize2 size={15} />
                      Full-Screen Player
                    </button>
                  )}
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
            onOpenAlbum={openAlbumForTrack}
            onOpenArtist={onOpenArtist}
          />
        </div>
      ) : tab === 'artists' ? (
        <div className="space-y-8">
          <section className="space-y-4">
            <h2 className="font-display text-lg font-bold text-[#F1F5F9]">
              Artists Directory ({artistDirectory.length})
            </h2>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
              {artistDirectory.map((a) => (
                <button
                  key={a.artist}
                  type="button"
                  onClick={() =>
                    onOpenArtist ? onOpenArtist(a.artist) : onPlayTrack(a.tracks[0], a.tracks)
                  }
                  className="group rounded-2xl border border-[#1E293B] bg-[#111622] p-3 text-center hover:border-[#06B6D4]"
                >
                  <MediaArtwork
                    src={a.artworkUrl}
                    alt={a.artist}
                    kind="music"
                    aspectClass="aspect-square"
                    className="mx-auto w-full rounded-full transition-transform duration-300 group-hover:scale-105"
                  />
                  <p className="mt-2.5 truncate text-xs font-semibold text-[#F1F5F9] group-hover:text-[#06B6D4]">
                    {a.artist}
                  </p>
                  <p className="text-[11px] text-[#64748B]">
                    {a.tracks.length} tracks · {a.albumCount.size} albums
                  </p>
                </button>
              ))}
            </div>
          </section>

          {moodMixes.length > 0 && (
            <section className="space-y-4">
              <h2 className="font-display text-lg font-bold text-[#F1F5F9]">Mood & Tempo Mixes</h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {moodMixes.map((mix) => (
                  <button
                    key={mix.id}
                    type="button"
                    onClick={() => onPlayTrack(mix.tracks[0], mix.tracks)}
                    className="rounded-xl border border-[#1E293B] bg-gradient-to-br from-[#111622] to-[#0B1220] p-4 text-left hover:border-[#06B6D4]"
                  >
                    <p className="font-display text-sm font-bold text-white">{mix.title}</p>
                    <p className="mt-1 text-xs text-[#94A3B8]">
                      {mix.tracks.length} tracks · Instant Shuffle
                    </p>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      ) : tab === 'tracks' ? (
        <TrackTable
          tracks={filteredTracks}
          activeTrack={activeTrack}
          isPlaying={isPlaying}
          onPlayTrack={(t) => onPlayTrack(t, filteredTracks)}
          onTogglePlay={onTogglePlay}
          onOpenAlbum={openAlbumForTrack}
          onOpenArtist={onOpenArtist}
        />
      ) : tab === 'suggestions' ? (
        /* Spotify-Style Suggestions Section */
        <div className="space-y-8">
          <section className="space-y-4">
            <div className="flex items-center gap-2">
              <Sparkles size={16} className="text-[#06B6D4]" />
              <h2 className="font-display text-lg font-bold text-[#F1F5F9]">
                Recently Added Albums
              </h2>
            </div>
            <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-5">
              {suggestedAlbums.map((album) => {
                const key = `${album.album}::${album.artist}`;
                return (
                  <button
                    key={`sug_${key}`}
                    type="button"
                    onClick={() => {
                      setTab('albums');
                      setSelectedAlbumKey(key);
                    }}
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
                    </div>
                    <p className="mt-2 truncate text-sm font-semibold text-[#F1F5F9] group-hover:text-[#06B6D4]">
                      {album.album}
                    </p>
                    <p className="truncate text-xs text-[#94A3B8]">{album.artist}</p>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="space-y-4">
            <h2 className="font-display text-lg font-bold text-[#F1F5F9]">Quick Picks For You</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {quickPickTracks.map((track) => {
                const isCurrent = activeTrack?.id === track.id;
                return (
                  <div
                    key={`qp_${track.id}`}
                    className={`flex items-center gap-3 rounded-xl border p-3 transition-colors ${
                      isCurrent
                        ? 'border-[#06B6D4] bg-[#06B6D4]/10'
                        : 'border-[#1E293B] bg-[#111622] hover:border-[#334155]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => openAlbumForTrack(track)}
                      title="Open Album Page"
                      className="shrink-0"
                    >
                      <MediaArtwork
                        src={track.artworkUrl}
                        alt={track.title}
                        kind="music"
                        className="h-12 w-12 rounded-lg"
                        iconSize={18}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        isCurrent ? onTogglePlay() : onPlayTrack(track, quickPickTracks)
                      }
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="truncate text-sm font-semibold text-[#F1F5F9]">{track.title}</p>
                      <p className="truncate text-xs text-[#94A3B8]">
                        {track.artist || 'Unknown Artist'} · {track.album || 'Single'}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        isCurrent ? onTogglePlay() : onPlayTrack(track, quickPickTracks)
                      }
                      aria-label={`Play ${track.title}`}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#06B6D4] text-[#07090F]"
                    >
                      {isCurrent && isPlaying ? (
                        <Pause size={14} fill="currentColor" />
                      ) : (
                        <Play size={14} fill="currentColor" />
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>

          {artistMixes.length > 0 && (
            <section className="space-y-4">
              <h2 className="font-display text-lg font-bold text-[#F1F5F9]">Artist Mixes</h2>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                {artistMixes.map((mix) => (
                  <button
                    key={mix.artist}
                    type="button"
                    onClick={() => onPlayTrack(mix.tracks[0], mix.tracks)}
                    className="group flex items-center gap-3 rounded-xl border border-[#1E293B] bg-[#111622] p-3 text-left hover:border-[#06B6D4]/60"
                  >
                    <MediaArtwork
                      src={mix.artworkUrl}
                      alt={mix.artist}
                      kind="music"
                      className="h-12 w-12 shrink-0 rounded-full"
                      iconSize={18}
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[#F1F5F9]">
                        {mix.artist} Mix
                      </p>
                      <p className="font-mono-data text-xs text-[#94A3B8]">
                        {mix.tracks.length} tracks
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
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
              <button
                type="button"
                disabled={!activeTrack}
                onClick={() => activeTrack && openAlbumForTrack(activeTrack)}
                className="block w-full text-left disabled:cursor-default"
              >
                <MediaArtwork
                  src={activeTrack?.artworkUrl}
                  alt={activeTrack?.title || 'Music Studio'}
                  kind="music"
                  className="rounded-2xl shadow-2xl"
                />
              </button>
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
                <div className="space-y-2">
                  {onFetchLyrics && (
                    <button
                      type="button"
                      disabled={isFetchingLyrics}
                      onClick={() => onFetchLyrics(activeTrack)}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#06B6D4]/40 bg-[#06B6D4]/15 px-4 py-2 text-xs font-medium text-[#67E8F9] hover:bg-[#06B6D4]/25 disabled:opacity-50"
                    >
                      <RefreshCw size={13} className={isFetchingLyrics ? 'animate-spin' : ''} />
                      {isFetchingLyrics ? 'Searching LRCLIB...' : 'Fetch Lyrics via LRCLIB'}
                    </button>
                  )}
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
                  {onOpenFullPlayer && (
                    <button
                      type="button"
                      onClick={onOpenFullPlayer}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#06B6D4] px-4 py-2 text-xs font-semibold text-[#07090F] hover:bg-[#22D3EE]"
                    >
                      <Maximize2 size={14} />
                      Open Full-Screen Player
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="lg:col-span-8">
              <div className="mb-4 flex items-center justify-between border-b border-white/10 pb-3">
                <h3 className="font-display text-base font-semibold text-white">
                  Synchronized Lyrics
                </h3>
                <span className="font-mono-data text-xs text-[#94A3B8]">
                  LRCLIB + Embedded + .lrc · Click line to seek
                </span>
              </div>

              {!activeTrack ? (
                <p className="py-16 text-center text-sm text-[#94A3B8]">
                  Play any music track to auto-fetch synchronized lyrics via LRCLIB, embedded tags,
                  or `.lrc` sidecars.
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
                    {isFetchingLyrics
                      ? 'Searching LRCLIB synced lyrics database...'
                      : 'No lyrics found yet from .lrc, embedded tags, or LRCLIB.'}
                  </p>
                  {onFetchLyrics && !isFetchingLyrics && (
                    <button
                      type="button"
                      onClick={() => onFetchLyrics(activeTrack)}
                      className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#06B6D4] px-4 py-2 text-xs font-semibold text-[#07090F] hover:bg-[#22D3EE]"
                    >
                      <RefreshCw size={13} />
                      Retry LRCLIB Lyrics
                    </button>
                  )}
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
  onOpenAlbum?: (track: MediaItem) => void;
  onOpenArtist?: (artistName: string) => void;
}

const TrackTable: React.FC<TrackTableProps> = ({
  tracks,
  activeTrack,
  isPlaying,
  onPlayTrack,
  onTogglePlay,
  onOpenAlbum,
  onOpenArtist,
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
          {(() => {
            const hasMultipleDiscs = new Set(tracks.map((t) => t.discNumber || 1)).size > 1;
            return tracks.map((track, idx) => {
              const isCurrent = activeTrack?.id === track.id;
              const displayTrackNo =
                typeof track.trackNumber === 'number' && track.trackNumber > 0
                  ? hasMultipleDiscs
                    ? `${track.discNumber || 1}.${String(track.trackNumber).padStart(2, '0')}`
                    : String(track.trackNumber)
                  : String(idx + 1);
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
                        <span className="group-hover:hidden">{displayTrackNo}</span>
                        <Play size={14} className="hidden text-white group-hover:inline" />
                      </>
                    )}
                  </td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      title="Open Album Page"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenAlbum?.(track);
                      }}
                      className="shrink-0 rounded-md ring-0 transition-transform hover:scale-105"
                    >
                      <MediaArtwork
                        src={track.artworkUrl}
                        alt={track.title}
                        kind="music"
                        className="h-10 w-10 shrink-0 rounded-md"
                        iconSize={15}
                      />
                    </button>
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
                  {onOpenArtist && track.artist ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenArtist(track.artist!);
                      }}
                      className="hover:text-[#06B6D4] hover:underline"
                    >
                      {track.artist}
                    </button>
                  ) : (
                    track.artist || 'Unknown Artist'
                  )}
                </td>
                <td className="hidden px-4 py-3 text-xs text-[#94A3B8] lg:table-cell">
                  {onOpenAlbum ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenAlbum(track);
                      }}
                      className="hover:text-[#06B6D4] hover:underline"
                    >
                      {track.album || 'Single'}
                    </button>
                  ) : (
                    track.album || 'Single'
                  )}
                </td>
                <td className="font-mono-data px-4 py-3 text-right text-xs text-[#94A3B8]">
                  {track.durationSec ? `${formatDuration(track.durationSec)} · ` : ''}
                  {track.extension.replace('.', '').toUpperCase()} · {formatBytes(track.sizeBytes)}
                </td>
              </tr>
              );
            });
          })()}
        </tbody>
      </table>
    </div>
  );
};
