import React, { useEffect, useMemo, useState } from 'react';
import { Film, Loader2, Play, Search, Shuffle, Tv, User, Users, X } from 'lucide-react';
import { ActorProfileSummary, MediaItem } from '../types/omnigrid';
import { fetchActorProfile } from '../services/bridge-mega';
import { getCleanMediaTitle, isTvEpisode, parseTvEpisodeInfo } from '../utils/format';
import { MediaArtwork } from './MediaArtwork';

interface ActorPageModalProps {
  actorName: string | null;
  allItems: MediaItem[];
  onClose: () => void;
  onOpenDetail: (item: MediaItem) => void;
  onPlayVideo: (item: MediaItem) => void;
  onOpenActor: (actorName: string) => void;
}

export const ActorPageModal: React.FC<ActorPageModalProps> = ({
  actorName,
  allItems,
  onClose,
  onOpenDetail,
  onPlayVideo,
  onOpenActor,
}) => {
  const [serverProfile, setServerProfile] = useState<ActorProfileSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [portraitFailed, setPortraitFailed] = useState(false);
  const [filmQuery, setFilmQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | 'movies' | 'tv'>('all');
  const [sortMode, setSortMode] = useState<'newest' | 'oldest' | 'title'>('newest');

  useEffect(() => {
    setPortraitFailed(false);
    setFilmQuery('');
    setKindFilter('all');
    if (!actorName) {
      setServerProfile(null);
      return;
    }
    let cancelled = false;
    setServerProfile(null);
    setLoading(true);
    fetchActorProfile(actorName)
      .then((res) => {
        if (!cancelled) setServerProfile(res);
      })
      .catch(() => {
        // localProfile stays active even if offline
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [actorName]);

  useEffect(() => {
    if (!actorName) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [actorName, onClose]);

  const itemMap = useMemo(() => new Map(allItems.map((i) => [i.id, i])), [allItems]);

  const localProfile = useMemo<ActorProfileSummary | null>(() => {
    if (!actorName) return null;
    const lower = actorName.trim().toLowerCase();
    const movies: ActorProfileSummary['movies'] = [];
    const seriesMap = new Map<
      string,
      {
        seriesName: string;
        episodeCount: number;
        year?: string;
        artworkUrl?: string;
        episodeIds: string[];
      }
    >();
    const genres = new Set<string>();
    const coStarCounts = new Map<string, { name: string; count: number; artworkUrl?: string }>();

    for (const item of allItems) {
      if (item.kind !== 'cinema') continue;
      const castList = (item.cast || []).map((c) => c.trim()).filter(Boolean);
      const matchesCast = castList.some((c) => c.toLowerCase() === lower);
      if (!matchesCast) continue;

      (item.genres || []).forEach((g) => genres.add(g));
      const art = item.artworkUrl || item.backdropUrl || item.thumbUrl;

      for (const co of castList) {
        if (co.toLowerCase() === lower) continue;
        const coKey = co.toLowerCase();
        const prev = coStarCounts.get(coKey) || { name: co, count: 0, artworkUrl: art };
        prev.count += 1;
        if (!prev.artworkUrl && art) prev.artworkUrl = art;
        coStarCounts.set(coKey, prev);
      }

      if (isTvEpisode(item)) {
        const info = parseTvEpisodeInfo(item);
        const seriesName = info.seriesName || getCleanMediaTitle(item);
        const key = seriesName.toLowerCase();
        const existing = seriesMap.get(key) || {
          seriesName,
          episodeCount: 0,
          year: item.year ? String(item.year) : undefined,
          artworkUrl: art,
          episodeIds: [],
        };
        existing.episodeCount += 1;
        if (!existing.artworkUrl && art) existing.artworkUrl = art;
        existing.episodeIds.push(item.id);
        seriesMap.set(key, existing);
      } else {
        movies.push({
          id: item.id,
          title: getCleanMediaTitle(item),
          year: item.year ? String(item.year) : undefined,
          artworkUrl: art,
          kind: 'movie',
        });
      }
    }

    const sortedMovies = movies.sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0));
    const sortedSeries = Array.from(seriesMap.values()).sort(
      (a, b) => b.episodeCount - a.episodeCount
    );
    const fallbackArt =
      sortedMovies.find((m) => m.artworkUrl)?.artworkUrl ||
      sortedSeries.find((s) => s.artworkUrl)?.artworkUrl;

    return {
      actorName,
      bio: `${actorName} · Appears in ${sortedMovies.length} movie(s) and ${sortedSeries.length} TV series in your library.`,
      imageUrl: fallbackArt,
      genres: Array.from(genres).slice(0, 8),
      totalTitles: sortedMovies.length + sortedSeries.length,
      movieCount: sortedMovies.length,
      tvCount: sortedSeries.length,
      movies: sortedMovies,
      seriesGroups: sortedSeries,
      coStars: Array.from(coStarCounts.values())
        .sort((a, b) => b.count - a.count)
        .slice(0, 10),
    };
  }, [actorName, allItems]);

  const profile = useMemo<ActorProfileSummary | null>(() => {
    if (!localProfile && !serverProfile) return null;
    if (!serverProfile) return localProfile;
    if (!localProfile) return serverProfile;
    const useServerCatalog =
      serverProfile.totalTitles > localProfile.totalTitles ||
      (localProfile.totalTitles === 0 && serverProfile.totalTitles > 0);
    return {
      actorName: serverProfile.actorName || localProfile.actorName,
      bio: serverProfile.bio || localProfile.bio,
      imageUrl: serverProfile.imageUrl || localProfile.imageUrl,
      genres: serverProfile.genres?.length ? serverProfile.genres : localProfile.genres,
      totalTitles: useServerCatalog ? serverProfile.totalTitles : localProfile.totalTitles,
      movieCount: useServerCatalog ? serverProfile.movieCount : localProfile.movieCount,
      tvCount: useServerCatalog ? serverProfile.tvCount : localProfile.tvCount,
      movies: localProfile.movies.length > 0 ? localProfile.movies : serverProfile.movies,
      seriesGroups:
        localProfile.seriesGroups.length > 0
          ? localProfile.seriesGroups
          : serverProfile.seriesGroups,
      coStars: localProfile.coStars.length > 0 ? localProfile.coStars : serverProfile.coStars,
    };
  }, [localProfile, serverProfile]);

  const playableActorItems = useMemo(() => {
    if (!profile) return [];
    const results: MediaItem[] = [];
    for (const mov of profile.movies) {
      const it = itemMap.get(mov.id);
      if (it) results.push(it);
    }
    for (const sg of profile.seriesGroups) {
      const ep = sg.episodeIds.map((id) => itemMap.get(id)).find((x): x is MediaItem => Boolean(x));
      if (ep) results.push(ep);
    }
    return results;
  }, [profile, itemMap]);

  const filteredMovies = useMemo(() => {
    if (!profile || kindFilter === 'tv') return [];
    const q = filmQuery.trim().toLowerCase();
    const list = profile.movies.filter((m) => !q || m.title.toLowerCase().includes(q));
    return [...list].sort((a, b) => {
      if (sortMode === 'title') return a.title.localeCompare(b.title);
      const ya = Number(a.year) || 0;
      const yb = Number(b.year) || 0;
      return sortMode === 'oldest' ? ya - yb : yb - ya;
    });
  }, [profile, kindFilter, filmQuery, sortMode]);

  const filteredSeries = useMemo(() => {
    if (!profile || kindFilter === 'movies') return [];
    const q = filmQuery.trim().toLowerCase();
    const list = profile.seriesGroups.filter((s) => !q || s.seriesName.toLowerCase().includes(q));
    return [...list].sort((a, b) => {
      if (sortMode === 'title') return a.seriesName.localeCompare(b.seriesName);
      const ya = Number(a.year) || 0;
      const yb = Number(b.year) || 0;
      if (ya !== yb) return sortMode === 'oldest' ? ya - yb : yb - ya;
      return b.episodeCount - a.episodeCount;
    });
  }, [profile, kindFilter, filmQuery, sortMode]);

  if (!actorName) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-3 sm:p-6 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label={`Cast & Crew: ${actorName}`}
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[#1E293B] bg-[#090D15] shadow-2xl">
        {/* Header */}
        <div className="relative overflow-hidden border-b border-[#1E293B] bg-gradient-to-br from-[#0F172A] via-[#0B1220] to-[#080B12] px-6 py-6">
          {profile?.imageUrl && !portraitFailed && (
            <img
              src={profile.imageUrl}
              alt=""
              aria-hidden="true"
              referrerPolicy="no-referrer"
              className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-15 blur-2xl"
            />
          )}
          <div className="relative flex flex-wrap items-center justify-between gap-4">
            <div className="flex min-w-0 items-center gap-5">
              <div className="h-24 w-24 shrink-0 overflow-hidden rounded-2xl border border-white/15 bg-[#111622] shadow-xl">
                {profile?.imageUrl && !portraitFailed ? (
                  <img
                    src={profile.imageUrl}
                    alt={actorName}
                    referrerPolicy="no-referrer"
                    onError={() => setPortraitFailed(true)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#111827] to-[#0B0F18] text-[#38BDF8]">
                    <User size={34} />
                  </div>
                )}
              </div>

              <div className="min-w-0">
                <p className="text-xs font-medium text-[#38BDF8]">Cast &amp; Crew</p>
                <h2
                  className="mt-1 truncate font-display text-2xl font-bold text-white sm:text-3xl"
                  style={{ textWrap: 'balance' }}
                >
                  {actorName}
                </h2>
                {profile && (
                  <p className="mt-1 font-mono-data text-xs text-[#94A3B8] tabular-nums">
                    {[
                      `${profile.movieCount} ${profile.movieCount === 1 ? 'movie' : 'movies'}`,
                      `${profile.tvCount} ${profile.tvCount === 1 ? 'series' : 'series'}`,
                      profile.genres.slice(0, 3).join(', ') || null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {playableActorItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const pick =
                      playableActorItems[Math.floor(Math.random() * playableActorItems.length)];
                    onPlayVideo(pick);
                    onClose();
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 text-xs font-semibold text-white hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
                >
                  <Shuffle size={14} />
                  Play Random
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Cast & Crew Page"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white"
              >
                <X size={16} />
              </button>
            </div>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 space-y-6 overflow-y-auto p-6">
          {profile ? (
            <>
              {/* Biography */}
              <section className="rounded-xl border border-[#1E293B] bg-[#111622] p-4">
                <div className="flex items-start justify-between gap-3">
                  <p className="text-xs leading-relaxed text-[#CBD5E1] sm:text-sm">{profile.bio}</p>
                  {loading && (
                    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-[#94A3B8]">
                      <Loader2 size={13} className="animate-spin text-[#38BDF8]" />
                      Loading bio
                    </span>
                  )}
                </div>
              </section>

              {(profile.movies.length > 0 || profile.seriesGroups.length > 0) && (
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] p-1 text-xs">
                    {([
                      ['all', `All (${profile.movies.length + profile.seriesGroups.length})`],
                      ['movies', `Movies (${profile.movies.length})`],
                      ['tv', `TV (${profile.seriesGroups.length})`],
                    ] as const).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setKindFilter(key)}
                        className={`rounded-md px-2.5 py-1 font-semibold transition-colors whitespace-nowrap ${
                          kindFilter === key
                            ? 'bg-[#2563EB] text-white'
                            : 'text-[#94A3B8] hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Search
                        size={13}
                        className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[#64748B]"
                      />
                      <input
                        type="text"
                        value={filmQuery}
                        onChange={(e) => setFilmQuery(e.target.value)}
                        placeholder="Filter filmography..."
                        aria-label="Filter actor filmography"
                        className="h-8 w-44 rounded-lg border border-[#1E293B] bg-[#111622] pl-8 pr-2.5 text-xs text-white placeholder:text-[#64748B]"
                      />
                    </div>
                    <select
                      value={sortMode}
                      onChange={(e) => setSortMode(e.target.value as typeof sortMode)}
                      aria-label="Sort actor filmography"
                      className="h-8 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs text-white"
                    >
                      <option value="newest">Newest First</option>
                      <option value="oldest">Oldest First</option>
                      <option value="title">Title A–Z</option>
                    </select>
                  </div>
                </div>
              )}

              {/* Movies */}
              {filteredMovies.length > 0 && (
                <section className="space-y-3">
                  <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-[#F1F5F9]">
                    <Film size={15} className="text-[#38BDF8]" />
                    Movies in Your Library ({filteredMovies.length})
                  </h3>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                    {filteredMovies.map((mov) => {
                      const item = itemMap.get(mov.id);
                      return (
                        <div
                          key={mov.id}
                          className="group flex flex-col rounded-xl border border-[#1E293B] bg-[#111622] p-2.5 transition-colors hover:border-[#38BDF8]/60"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              if (item) {
                                onOpenDetail(item);
                                onClose();
                              }
                            }}
                            className="text-left"
                          >
                            <MediaArtwork
                              src={item?.artworkUrl || mov.artworkUrl}
                              alt={mov.title}
                              kind="cinema"
                              aspectClass="aspect-[2/3]"
                              className="w-full rounded-lg"
                              iconSize={24}
                            />
                            <p className="mt-2 truncate text-xs font-semibold text-[#F1F5F9] group-hover:text-[#38BDF8]">
                              {mov.title}
                            </p>
                            <p className="font-mono-data text-[11px] text-[#94A3B8] tabular-nums">
                              {mov.year || 'Feature Film'}
                            </p>
                          </button>
                          {item && (
                            <button
                              type="button"
                              onClick={() => {
                                onPlayVideo(item);
                                onClose();
                              }}
                              className="mt-2 inline-flex items-center justify-center gap-1 rounded-lg border border-[#1E293B] bg-[#090D15] px-2.5 py-1.5 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-white whitespace-nowrap shrink-0"
                            >
                              <Play size={11} fill="currentColor" />
                              Play
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* TV Series */}
              {filteredSeries.length > 0 && (
                <section className="space-y-3">
                  <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-[#F1F5F9]">
                    <Tv size={15} className="text-[#38BDF8]" />
                    TV Series ({filteredSeries.length})
                  </h3>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {filteredSeries.map((sg) => {
                      const firstEpisode = sg.episodeIds
                        .map((id) => itemMap.get(id))
                        .find((x): x is MediaItem => Boolean(x));
                      return (
                        <div
                          key={sg.seriesName}
                          className="flex items-center gap-3 rounded-xl border border-[#1E293B] bg-[#111622] p-3"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              if (firstEpisode) {
                                onOpenDetail(firstEpisode);
                                onClose();
                              }
                            }}
                            className="flex min-w-0 flex-1 items-center gap-3 text-left group"
                          >
                            <MediaArtwork
                              src={firstEpisode?.artworkUrl || sg.artworkUrl}
                              alt={sg.seriesName}
                              kind="cinema"
                              aspectClass="aspect-video"
                              className="h-14 w-24 shrink-0 rounded-lg"
                              iconSize={16}
                            />
                            <div className="min-w-0">
                              <p className="truncate text-xs font-semibold text-[#F1F5F9] group-hover:text-[#38BDF8]">
                                {sg.seriesName}
                              </p>
                              <p className="font-mono-data text-[11px] text-[#94A3B8] tabular-nums">
                                {[sg.year, `${sg.episodeCount} episode${sg.episodeCount === 1 ? '' : 's'}`]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </p>
                            </div>
                          </button>
                          {firstEpisode && (
                            <button
                              type="button"
                              onClick={() => {
                                onPlayVideo(firstEpisode);
                                onClose();
                              }}
                              aria-label={`Play ${sg.seriesName}`}
                              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#2563EB] text-white hover:bg-[#1D4ED8]"
                            >
                              <Play size={12} fill="currentColor" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Co-Stars */}
              {profile.coStars.length > 0 && (
                <section className="space-y-3">
                  <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-[#F1F5F9]">
                    <Users size={15} className="text-[#A78BFA]" />
                    Frequent Co-Stars
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {profile.coStars.map((co) => (
                      <button
                        key={co.name}
                        type="button"
                        onClick={() => onOpenActor(co.name)}
                        className="inline-flex items-center gap-2 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-2 text-xs text-[#E2E8F0] transition-colors hover:border-[#38BDF8] hover:text-white whitespace-nowrap shrink-0"
                      >
                        <span className="font-medium">{co.name}</span>
                        <span className="font-mono-data text-[11px] text-[#94A3B8] tabular-nums">
                          {co.count}
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {profile.movies.length === 0 && profile.seriesGroups.length === 0 && !loading && (
                <p className="py-10 text-center text-xs text-[#94A3B8]">
                  No indexed movies or TV episodes in your library credit {actorName} yet. Run a
                  metadata scan or Identify titles to populate cast lists.
                </p>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
