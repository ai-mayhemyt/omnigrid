import React, { useEffect, useMemo, useState } from 'react';
import {
  Disc3,
  Film,
  Loader2,
  Music,
  Play,
  Radio,
  Search,
  Shuffle,
  Sparkles,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { ArtistProfileSummary, MediaItem } from '../types/omnigrid';
import { fetchArtistProfile } from '../services/bridge-mega';
import { formatDuration, groupMusicByAlbum } from '../utils/format';
import { MediaArtwork } from './MediaArtwork';

interface ArtistPageModalProps {
  artistName: string | null;
  allItems: MediaItem[];
  onClose: () => void;
  onPlayTrack: (track: MediaItem, queue: MediaItem[]) => void;
  onPlayVideo: (item: MediaItem) => void;
  onOpenAlbum: (album: string, artist: string) => void;
  onOpenArtist: (artistName: string) => void;
}

function splitArtistCollabTokens(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .toLowerCase()
    .replace(/\((?:feat|ft|with)\.?\s+[^)]+\)/gi, '')
    .split(/\s*(?:[,;&/]|\band\b|\bfeat\.?\b|\bft\.?\b|\bx\b)\s*/i)
    .map((p) => p.trim())
    .filter(Boolean);
}

export const ArtistPageModal: React.FC<ArtistPageModalProps> = ({
  artistName,
  allItems,
  onClose,
  onPlayTrack,
  onPlayVideo,
  onOpenAlbum,
  onOpenArtist,
}) => {
  const [serverProfile, setServerProfile] = useState<ArtistProfileSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [discographyQuery, setDiscographyQuery] = useState('');
  const [albumSort, setAlbumSort] = useState<'newest' | 'oldest' | 'title' | 'tracks'>('newest');

  useEffect(() => {
    setDiscographyQuery('');
    if (!artistName) {
      setServerProfile(null);
      return;
    }
    let cancelled = false;
    setServerProfile(null);
    setLoading(true);
    fetchArtistProfile(artistName)
      .then((res) => {
        if (!cancelled) setServerProfile(res);
      })
      .catch(() => {
        // Client-side localProfile remains active even if server lookup fails/is offline
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [artistName]);

  const itemMap = useMemo(() => new Map(allItems.map((i) => [i.id, i])), [allItems]);

  const localProfile = useMemo<ArtistProfileSummary | null>(() => {
    if (!artistName) return null;
    const lower = artistName.trim().toLowerCase();
    const mainTracks: MediaItem[] = [];
    const appearsOn: MediaItem[] = [];
    const relatedVideos: MediaItem[] = [];
    const artistGenres = new Set<string>();
    const otherArtistCounts = new Map<
      string,
      { name: string; genres: string[]; artworkUrl?: string; count: number }
    >();
    let totalDurationSec = 0;

    for (const item of allItems) {
      const isMusic = item.kind === 'music' || item.kind === 'audiobook';
      const isVideo = item.kind === 'cinema';
      const entryArtist = (item.artist || '').trim();
      const entryAlbumArtist = (item.albumArtist || '').trim();
      const entryArtistLower = entryArtist.toLowerCase();
      const entryAlbumArtistLower = entryAlbumArtist.toLowerCase();

      if (isMusic) {
        const matchesMain =
          entryArtistLower === lower ||
          entryAlbumArtistLower === lower ||
          splitArtistCollabTokens(entryArtist).some((p) => p === lower) ||
          splitArtistCollabTokens(entryAlbumArtist).some((p) => p === lower);

        if (matchesMain) {
          mainTracks.push(item);
          totalDurationSec += Number(item.durationSec || (item.runtimeMin || 0) * 60);
          (item.genres || []).forEach((g) => artistGenres.add(g));
        } else if (
          item.title.toLowerCase().includes(`feat. ${lower}`) ||
          item.title.toLowerCase().includes(`ft. ${lower}`) ||
          entryArtistLower.includes(lower)
        ) {
          appearsOn.push(item);
        } else if (entryArtist && entryArtistLower !== 'unknown artist') {
          const curOther = otherArtistCounts.get(entryArtistLower) || {
            name: entryArtist,
            genres: item.genres || [],
            artworkUrl: item.artworkUrl,
            count: 0,
          };
          curOther.count += 1;
          if (!curOther.artworkUrl && item.artworkUrl) curOther.artworkUrl = item.artworkUrl;
          otherArtistCounts.set(entryArtistLower, curOther);
        }
      } else if (isVideo) {
        if (
          item.title.toLowerCase().includes(lower) ||
          entryArtistLower.includes(lower) ||
          (item.description || '').toLowerCase().includes(lower)
        ) {
          relatedVideos.push(item);
        }
      }
    }

    const groupedAlbums = groupMusicByAlbum(mainTracks)
      .sort((a, b) => {
        const ya = Number(a.year) || 0;
        const yb = Number(b.year) || 0;
        if (ya !== yb) return yb - ya;
        return a.album.localeCompare(b.album, undefined, { numeric: true, sensitivity: 'base' });
      })
      .map((g) => ({
        album: g.album,
        year: g.year !== undefined ? String(g.year) : undefined,
        artworkUrl: g.artworkUrl,
        trackIds: g.tracks.map((t) => t.id),
      }));

    const similarArtists = Array.from(otherArtistCounts.values())
      .map((oa) => {
        const overlap = oa.genres.filter((g) => artistGenres.has(g)).length;
        return { ...oa, score: overlap * 10 + oa.count };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 6)
      .map((a) => ({ name: a.name, artworkUrl: a.artworkUrl, trackCount: a.count }));

    const fallbackArt =
      groupedAlbums.find((a) => Boolean(a.artworkUrl))?.artworkUrl ||
      mainTracks.find((t) => Boolean(t.artworkUrl))?.artworkUrl;

    return {
      artistName,
      bio: `${artistName} · ${mainTracks.length} track(s) across ${groupedAlbums.length} release(s) in your library.`,
      imageUrl: fallbackArt,
      genres: Array.from(artistGenres).slice(0, 8),
      totalTracks: mainTracks.length,
      totalAlbums: groupedAlbums.length,
      totalDurationSec,
      playCount: 0,
      albums: groupedAlbums,
      topTrackIds: mainTracks.slice(0, 10).map((t) => t.id),
      appearsOnIds: appearsOn.slice(0, 12).map((t) => t.id),
      relatedVideoIds: relatedVideos.slice(0, 12).map((v) => v.id),
      similarArtists,
    };
  }, [artistName, allItems]);

  const profile = useMemo<ArtistProfileSummary | null>(() => {
    if (!localProfile && !serverProfile) return null;
    if (!serverProfile) return localProfile;
    if (!localProfile) return serverProfile;
    const useServerCatalog =
      serverProfile.totalTracks > localProfile.totalTracks ||
      (localProfile.totalTracks === 0 && serverProfile.totalTracks > 0);
    return {
      artistName: serverProfile.artistName || localProfile.artistName,
      bio: serverProfile.bio || localProfile.bio,
      imageUrl: serverProfile.imageUrl || localProfile.imageUrl,
      genres: serverProfile.genres?.length ? serverProfile.genres : localProfile.genres,
      totalTracks: useServerCatalog ? serverProfile.totalTracks : localProfile.totalTracks,
      totalAlbums: localProfile.albums.length > 0 ? localProfile.albums.length : serverProfile.totalAlbums,
      totalDurationSec:
        localProfile.totalDurationSec > 0 ? localProfile.totalDurationSec : serverProfile.totalDurationSec,
      playCount: serverProfile.playCount || localProfile.playCount,
      albums: localProfile.albums.length > 0 ? localProfile.albums : serverProfile.albums,
      topTrackIds: localProfile.topTrackIds.length > 0 ? localProfile.topTrackIds : serverProfile.topTrackIds,
      appearsOnIds:
        localProfile.appearsOnIds.length > 0 ? localProfile.appearsOnIds : serverProfile.appearsOnIds,
      relatedVideoIds:
        localProfile.relatedVideoIds.length > 0
          ? localProfile.relatedVideoIds
          : serverProfile.relatedVideoIds,
      similarArtists:
        localProfile.similarArtists.length > 0
          ? localProfile.similarArtists
          : serverProfile.similarArtists,
    };
  }, [localProfile, serverProfile]);

  const topTracks = useMemo(
    () =>
      (profile?.topTrackIds || [])
        .map((id) => itemMap.get(id))
        .filter((x): x is MediaItem => Boolean(x)),
    [profile, itemMap]
  );

  const appearsOn = useMemo(
    () =>
      (profile?.appearsOnIds || [])
        .map((id) => itemMap.get(id))
        .filter((x): x is MediaItem => Boolean(x)),
    [profile, itemMap]
  );

  const relatedVideos = useMemo(
    () =>
      (profile?.relatedVideoIds || [])
        .map((id) => itemMap.get(id))
        .filter((x): x is MediaItem => Boolean(x)),
    [profile, itemMap]
  );

  const allArtistTracks = useMemo(() => {
    if (!artistName) return [];
    const lower = artistName.trim().toLowerCase();
    return allItems.filter((item) => {
      if (item.kind !== 'music' && item.kind !== 'audiobook') return false;
      const entryArtist = (item.artist || '').trim();
      const entryAlbumArtist = (item.albumArtist || '').trim();
      return (
        entryArtist.toLowerCase() === lower ||
        entryAlbumArtist.toLowerCase() === lower ||
        splitArtistCollabTokens(entryArtist).some((p) => p === lower) ||
        splitArtistCollabTokens(entryAlbumArtist).some((p) => p === lower)
      );
    });
  }, [artistName, allItems]);

  const filteredAlbums = useMemo(() => {
    if (!profile) return [];
    const q = discographyQuery.trim().toLowerCase();
    const list = profile.albums.filter((a) => !q || a.album.toLowerCase().includes(q));
    return [...list].sort((a, b) => {
      if (albumSort === 'title') return a.album.localeCompare(b.album);
      if (albumSort === 'tracks') return b.trackIds.length - a.trackIds.length;
      const ya = Number(a.year) || 0;
      const yb = Number(b.year) || 0;
      return albumSort === 'oldest' ? ya - yb : yb - ya;
    });
  }, [profile, discographyQuery, albumSort]);

  if (!artistName) return null;

  const handleShuffleDiscography = () => {
    const source = allArtistTracks.length > 0 ? [...allArtistTracks] : [...topTracks];
    if (source.length === 0) return;
    for (let i = source.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [source[i], source[j]] = [source[j], source[i]];
    }
    onPlayTrack(source[0], source);
  };

  const handleStartArtistRadio = () => {
    if (!profile) return;
    const simSet = new Set(profile.similarArtists.map((s) => s.name.toLowerCase()));
    const pool = allItems.filter(
      (i) =>
        (i.kind === 'music' || i.kind === 'audiobook') &&
        ((i.artist || '').toLowerCase().includes(artistName.toLowerCase()) ||
          simSet.has((i.artist || '').toLowerCase()))
    );
    const shuffled = [...pool].sort(() => Math.random() - 0.5);
    if (shuffled.length > 0) {
      onPlayTrack(shuffled[0], shuffled);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-3 sm:p-6 backdrop-blur-md">
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[#1E293B] bg-[#090D15] shadow-2xl">
        {/* Hero Banner */}
        <div className="relative overflow-hidden border-b border-[#1E293B] bg-gradient-to-br from-[#0E1728] via-[#0B1220] to-[#080B12] px-6 py-6">
          {profile?.imageUrl && (
            <img
              src={profile.imageUrl}
              alt=""
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-15 blur-2xl scale-110"
            />
          )}
          <div className="relative flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-5 min-w-0">
              <div className="h-24 w-24 shrink-0 overflow-hidden rounded-2xl border border-white/15 bg-[#111622] shadow-xl">
                {profile?.imageUrl ? (
                  <img
                    src={profile.imageUrl}
                    alt={artistName}
                    className="h-full w-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-[#06B6D4]">
                    <Music size={34} />
                  </div>
                )}
              </div>
              <div className="min-w-0">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#06B6D4]/15 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-[#67E8F9]">
                  <UserCheck size={12} /> Artist Hub
                </span>
                <h2 className="mt-1 truncate font-display text-2xl sm:text-3xl font-bold text-white">
                  {artistName}
                </h2>
                {profile && (
                  <p className="mt-1 text-xs text-[#94A3B8]">
                    {profile.totalTracks} tracks · {profile.totalAlbums} releases ·{' '}
                    {formatDuration(profile.totalDurationSec)} · {profile.playCount} plays
                  </p>
                )}
                {profile?.genres && profile.genres.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {profile.genres.map((g) => (
                      <span
                        key={g}
                        className="rounded-md border border-[#1E293B] bg-[#111622]/90 px-2 py-0.5 text-[10px] text-[#CBD5E1]"
                      >
                        {g}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {topTracks.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => onPlayTrack(topTracks[0], topTracks)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#06B6D4] px-4 py-2 text-xs font-semibold text-[#04141A] hover:bg-[#22D3EE]"
                  >
                    <Play size={14} fill="currentColor" /> Play Artist
                  </button>
                  <button
                    type="button"
                    onClick={handleShuffleDiscography}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#06B6D4]/40 bg-[#06B6D4]/15 px-3.5 py-2 text-xs font-semibold text-[#67E8F9] hover:bg-[#06B6D4]/25"
                  >
                    <Shuffle size={14} /> Shuffle All
                  </button>
                  <button
                    type="button"
                    onClick={handleStartArtistRadio}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-3.5 py-2 text-xs font-semibold text-[#FCD34D] hover:bg-[#F59E0B]/25"
                  >
                    <Radio size={14} /> Artist Radio
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Artist Page"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white"
              >
                <X size={16} />
              </button>
            </div>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {profile ? (
            <>
              {/* Bio */}
              <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-4">
                <div className="flex items-start justify-between gap-3">
                  <p className="text-xs leading-relaxed text-[#CBD5E1]">{profile.bio}</p>
                  {loading && (
                    <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] text-[#94A3B8]">
                      <Loader2 size={12} className="animate-spin text-[#06B6D4]" /> Updating bio
                    </span>
                  )}
                </div>
              </div>

              {/* Top Tracks */}
              {topTracks.length > 0 && (
                <div>
                  <h3 className="mb-3 flex items-center gap-2 font-display text-sm font-semibold text-[#F1F5F9]">
                    <Sparkles size={15} className="text-[#06B6D4]" /> Popular in Your Library
                  </h3>
                  <div className="divide-y divide-[#1E293B] rounded-xl border border-[#1E293B] bg-[#111622]">
                    {topTracks.map((t, idx) => (
                      <div
                        key={t.id}
                        className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-[#161D2D]"
                      >
                        <button
                          type="button"
                          onClick={() => onPlayTrack(t, topTracks)}
                          className="flex min-w-0 flex-1 items-center gap-3 text-left"
                        >
                          <span className="w-5 text-center font-mono-data text-xs text-[#64748B]">
                            {idx + 1}
                          </span>
                          <MediaArtwork
                            src={t.artworkUrl}
                            alt={t.title}
                            kind={t.kind}
                            aspectClass="aspect-square"
                            className="h-10 w-10 shrink-0 rounded-md"
                            iconSize={16}
                          />
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-[#F1F5F9]">{t.title}</p>
                            <p className="truncate text-[11px] text-[#94A3B8]">{t.album || 'Single'}</p>
                          </div>
                        </button>
                        <span className="font-mono-data text-[11px] text-[#64748B]">
                          {t.runtimeMin ? `${t.runtimeMin}m` : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Discography */}
              {profile.albums.length > 0 && (
                <div>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
                    <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-[#F1F5F9]">
                      <Disc3 size={15} className="text-[#06B6D4]" /> Albums &amp; Releases (
                      {filteredAlbums.length})
                    </h3>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative">
                        <Search
                          size={12}
                          className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[#64748B]"
                        />
                        <input
                          type="text"
                          value={discographyQuery}
                          onChange={(e) => setDiscographyQuery(e.target.value)}
                          placeholder="Filter releases..."
                          aria-label="Filter artist discography"
                          className="h-7 w-40 rounded-lg border border-[#1E293B] bg-[#111622] pl-7 pr-2 text-xs text-white placeholder:text-[#64748B]"
                        />
                      </div>
                      <select
                        value={albumSort}
                        onChange={(e) => setAlbumSort(e.target.value as typeof albumSort)}
                        aria-label="Sort artist discography"
                        className="h-7 rounded-lg border border-[#1E293B] bg-[#111622] px-2 text-xs text-white"
                      >
                        <option value="newest">Newest Year</option>
                        <option value="oldest">Oldest Year</option>
                        <option value="title">Title A–Z</option>
                        <option value="tracks">Most Tracks</option>
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                    {filteredAlbums.map((alb) => {
                      const firstTrack = itemMap.get(alb.trackIds[0]);
                      return (
                        <button
                          key={alb.album}
                          type="button"
                          onClick={() => {
                            onOpenAlbum(alb.album, artistName);
                            onClose();
                          }}
                          className="group rounded-xl border border-[#1E293B] bg-[#111622] p-3 text-left hover:border-[#06B6D4]"
                        >
                          <div className="aspect-square overflow-hidden rounded-lg bg-[#0A0D14]">
                            {firstTrack ? (
                              <MediaArtwork
                                src={firstTrack.artworkUrl || alb.artworkUrl}
                                alt={alb.album}
                                kind={firstTrack.kind}
                                aspectClass="aspect-square"
                                className="h-full w-full"
                              />
                            ) : null}
                          </div>
                          <p className="mt-2 truncate text-xs font-semibold text-[#F1F5F9] group-hover:text-[#06B6D4]">
                            {alb.album}
                          </p>
                          <p className="text-[11px] text-[#64748B]">
                            {alb.year || 'Album'} · {alb.trackIds.length} tracks
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Linked Videos & Concerts */}
              {relatedVideos.length > 0 && (
                <div>
                  <h3 className="mb-3 flex items-center gap-2 font-display text-sm font-semibold text-[#F1F5F9]">
                    <Film size={15} className="text-[#38BDF8]" /> Music Videos, Concerts & Clips
                  </h3>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {relatedVideos.map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => {
                          onPlayVideo(v);
                          onClose();
                        }}
                        className="flex items-center gap-3 rounded-xl border border-[#1E293B] bg-[#111622] p-2.5 text-left hover:border-[#38BDF8]"
                      >
                        <MediaArtwork
                          src={v.artworkUrl}
                          alt={v.title}
                          kind={v.kind}
                          aspectClass="aspect-video"
                          className="h-14 w-24 shrink-0 rounded-lg"
                          iconSize={18}
                        />
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-[#F1F5F9]">{v.title}</p>
                          <p className="text-[11px] text-[#94A3B8]">{v.sourceLibrary}</p>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Appears On */}
              {appearsOn.length > 0 && (
                <div>
                  <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">
                    Appears On / Features
                  </h3>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {appearsOn.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => onPlayTrack(t, appearsOn)}
                        className="flex items-center gap-3 rounded-xl border border-[#1E293B] bg-[#111622] p-2.5 text-left hover:border-[#06B6D4]"
                      >
                        <MediaArtwork
                          src={t.artworkUrl}
                          alt={t.title}
                          kind={t.kind}
                          aspectClass="aspect-square"
                          className="h-10 w-10 shrink-0 rounded-md"
                          iconSize={16}
                        />
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-[#F1F5F9]">{t.title}</p>
                          <p className="truncate text-[11px] text-[#94A3B8]">{t.artist}</p>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Similar Artists */}
              {profile.similarArtists.length > 0 && (
                <div>
                  <h3 className="mb-3 flex items-center gap-2 font-display text-sm font-semibold text-[#F1F5F9]">
                    <Users size={15} className="text-[#A78BFA]" /> Similar Artists in Library
                  </h3>
                  <div className="flex flex-wrap gap-2.5">
                    {profile.similarArtists.map((sa) => (
                      <button
                        key={sa.name}
                        type="button"
                        onClick={() => onOpenArtist(sa.name)}
                        className="flex items-center gap-2 rounded-full border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs text-[#E2E8F0] hover:border-[#A78BFA]"
                      >
                        <span className="font-semibold">{sa.name}</span>
                        <span className="text-[10px] text-[#64748B]">{sa.trackCount}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
