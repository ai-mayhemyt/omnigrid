import React, { useEffect, useMemo, useState } from 'react';
import {
  Disc3,
  Film,
  Loader2,
  Music,
  Play,
  Radio,
  Sparkles,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { ArtistProfileSummary, MediaItem } from '../types/omnigrid';
import { fetchArtistProfile } from '../services/bridge-mega';
import { formatDuration } from '../utils/format';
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

export const ArtistPageModal: React.FC<ArtistPageModalProps> = ({
  artistName,
  allItems,
  onClose,
  onPlayTrack,
  onPlayVideo,
  onOpenAlbum,
  onOpenArtist,
}) => {
  const [profile, setProfile] = useState<ArtistProfileSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!artistName) {
      setProfile(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchArtistProfile(artistName)
      .then((res) => {
        if (!cancelled) setProfile(res);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load artist');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [artistName]);

  const itemMap = useMemo(() => new Map(allItems.map((i) => [i.id, i])), [allItems]);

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

  if (!artistName) return null;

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
                    {profile.totalTracks} tracks · {profile.totalAlbums} albums ·{' '}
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

            <div className="flex items-center gap-2">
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
          {loading ? (
            <div className="flex items-center justify-center py-16 text-sm text-[#94A3B8]">
              <Loader2 size={18} className="mr-2 animate-spin text-[#06B6D4]" /> Loading artist discography & bio...
            </div>
          ) : error ? (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-xs text-red-200">
              {error}
            </div>
          ) : profile ? (
            <>
              {/* Bio */}
              <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-4">
                <p className="text-xs leading-relaxed text-[#CBD5E1]">{profile.bio}</p>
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
                  <h3 className="mb-3 flex items-center gap-2 font-display text-sm font-semibold text-[#F1F5F9]">
                    <Disc3 size={15} className="text-[#06B6D4]" /> Albums & Releases ({profile.albums.length})
                  </h3>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                    {profile.albums.map((alb) => {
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
