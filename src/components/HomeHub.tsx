import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Cast,
  ChevronLeft,
  ChevronRight,
  DownloadCloud,
  Film,
  FolderOpen,
  FolderSearch,
  HardDrive,
  Headphones,
  Info,
  Layers,
  Music2,
  Play,
  Radio,
  RotateCcw,
  Server,
  Shuffle,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Tv,
  Youtube,
} from 'lucide-react';
import {
  BridgeVerifyResponse,
  CustomLibraryConfig,
  LiveTvChannel,
  LiveTvProgram,
  MediaItem,
  PillarId,
  PlaybackProgress,
  RadioStation,
  YouTubeChannel,
} from '../types/omnigrid';
import {
  AlbumGroup,
  formatBytes,
  formatDuration,
  getCleanMediaTitle,
  getReleaseTypeLabel,
  groupMusicByAlbum,
  groupTvShowsBySeries,
  groupYouTubeFolderByChannel,
  parseTvEpisodeInfo,
  splitBooksAndComics,
  splitCinemaCategories,
} from '../utils/format';
import { MediaArtwork } from './MediaArtwork';
import { StreamingRail } from './StreamingRail';

interface HomeHubProps {
  connectedServer: BridgeVerifyResponse | null;
  hasServerMedia: boolean;
  cinemaItems: MediaItem[];
  shortsItems?: MediaItem[];
  musicItems: MediaItem[];
  audiobookItems: MediaItem[];
  bookItems: MediaItem[];
  radioStations: RadioStation[];
  youtubeChannels: YouTubeChannel[];
  youtubeFolderHint: string;
  liveTvChannels: LiveTvChannel[];
  liveTvPrograms: LiveTvProgram[];
  progressList: PlaybackProgress[];
  visibleLibraryIds?: Set<string>;
  customLibraries?: Array<{ config: CustomLibraryConfig; items: MediaItem[]; visible: boolean }>;
  onNavigate: (pillar: PillarId) => void;
  onPlayCinema: (item: MediaItem) => void;
  onPlayMusic: (item: MediaItem) => void;
  onOpenMusicAlbum?: (album: string, artist: string) => void;
  onPlayAudiobook: (item: MediaItem) => void;
  onPlayRadio: (station: RadioStation) => void;
  onPlayLiveTv: (channel: LiveTvChannel) => void;
  onOpenBook: (item: MediaItem) => void;
  onOpenDetail?: (item: MediaItem) => void;
  onOpenLocalFiles: () => void;
  hiddenSections?: Record<string, boolean>;
  onChangeHiddenSections?: (next: Record<string, boolean>) => void;
}

const HOME_SECTIONS_STORAGE_KEY = 'omnigrid_home_sections_v1';

const HUB_SECTION_OPTIONS = [
  { id: 'myMedia', label: 'My Media Tiles' },
  { id: 'recentlyAdded', label: 'Recently Added' },
  { id: 'continueWatching', label: 'Continue Watching' },
  { id: 'suggested', label: 'Suggested For You' },
  { id: 'movies', label: 'Movies Rail' },
  { id: 'tv', label: 'TV Shows Rail' },
  { id: 'livetv', label: 'Live TV Rail' },
  { id: 'youtube', label: 'YouTube Rail' },
  { id: 'shorts', label: 'Shorts Feed' },
  { id: 'music', label: 'Music Rail' },
  { id: 'comics', label: 'Comics Rail' },
  { id: 'books', label: 'Books & Audio' },
  { id: 'radio', label: 'Live Radio' },
] as const;

export const HomeHub: React.FC<HomeHubProps> = React.memo(({
  connectedServer,
  hasServerMedia,
  cinemaItems,
  shortsItems = [],
  musicItems,
  audiobookItems,
  bookItems,
  radioStations,
  youtubeChannels,
  youtubeFolderHint,
  liveTvChannels,
  liveTvPrograms,
  progressList,
  visibleLibraryIds,
  customLibraries = [],
  onNavigate,
  onPlayCinema,
  onPlayMusic,
  onOpenMusicAlbum,
  onPlayAudiobook,
  onPlayRadio,
  onPlayLiveTv,
  onOpenBook,
  onOpenDetail,
  onOpenLocalFiles,
  hiddenSections: externalHiddenSections,
  onChangeHiddenSections,
}) => {
  const [localHiddenSections, setLocalHiddenSections] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem(HOME_SECTIONS_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  });
  const [showHubCustomizer, setShowHubCustomizer] = useState(false);
  const [showStorageSummary, setShowStorageSummary] = useState(false);

  const hiddenSections = externalHiddenSections ?? localHiddenSections;

  useEffect(() => {
    try {
      localStorage.setItem(HOME_SECTIONS_STORAGE_KEY, JSON.stringify(hiddenSections));
    } catch {
      // ignore storage quota errors
    }
  }, [hiddenSections]);

  const isHubSectionVisible = (sectionId: string) => hiddenSections[sectionId] !== true;
  const toggleHubSection = (sectionId: string) => {
    const next = {
      ...hiddenSections,
      [sectionId]: hiddenSections[sectionId] ? false : true,
    };
    setLocalHiddenSections(next);
    onChangeHiddenSections?.(next);
  };
  const { movies, tvShows, youtubeVideos } = useMemo(
    () => splitCinemaCategories(cinemaItems, youtubeFolderHint),
    [cinemaItems, youtubeFolderHint]
  );
  const tvSeriesGroups = useMemo(() => groupTvShowsBySeries(tvShows), [tvShows]);
  const youtubeFolderGroups = useMemo(
    () => groupYouTubeFolderByChannel(youtubeVideos, youtubeFolderHint),
    [youtubeVideos, youtubeFolderHint]
  );
  const { comics, ebooks } = useMemo(() => splitBooksAndComics(bookItems), [bookItems]);
  const booksAndAudio = useMemo(
    () => [...ebooks, ...audiobookItems],
    [ebooks, audiobookItems]
  );
  const shortsVideosOnly = useMemo(
    () => shortsItems.filter((i) => i.mediaType !== 'image'),
    [shortsItems]
  );
  const galleryPhotosOnly = useMemo(
    () => shortsItems.filter((i) => i.mediaType === 'image'),
    [shortsItems]
  );

  const storageBreakdown = useMemo(() => {
    const sumBytes = (arr: MediaItem[]) =>
      arr.reduce((acc, item) => acc + (Number(item.sizeBytes) || 0), 0);
    const categories = [
      { label: 'Movies', count: movies.length, bytes: sumBytes(movies), color: '#2563EB' },
      { label: 'TV Episodes', count: tvShows.length, bytes: sumBytes(tvShows), color: '#3B82F6' },
      { label: 'YouTube', count: youtubeVideos.length, bytes: sumBytes(youtubeVideos), color: '#EF4444' },
      { label: 'Shorts & Gallery', count: shortsItems.length, bytes: sumBytes(shortsItems), color: '#EC4899' },
      { label: 'Music', count: musicItems.length, bytes: sumBytes(musicItems), color: '#06B6D4' },
      { label: 'Comics', count: comics.length, bytes: sumBytes(comics), color: '#A855F7' },
      { label: 'Books & Audio', count: booksAndAudio.length, bytes: sumBytes(booksAndAudio), color: '#8B5CF6' },
    ];
    const totalBytes = categories.reduce((acc, c) => acc + c.bytes, 0);
    const totalFiles = categories.reduce((acc, c) => acc + c.count, 0);
    return { categories, totalBytes, totalFiles };
  }, [movies, tvShows, youtubeVideos, shortsItems, musicItems, comics, booksAndAudio]);

  const musicAlbums = useMemo(() => groupMusicByAlbum(musicItems), [musicItems]);
  const recentMusicAlbums = useMemo(
    () =>
      musicAlbums
        .map((albumGroup) => {
          let latestMs = 0;
          for (const t of albumGroup.tracks) {
            const ms = Date.parse(t.modifiedAt) || 0;
            if (ms > latestMs) latestMs = ms;
          }
          return { albumGroup, latestMs };
        })
        .sort((a, b) => b.latestMs - a.latestMs),
    [musicAlbums]
  );

  type RecentHomeEntry =
    | {
        kind: 'media';
        key: string;
        item: MediaItem;
        modifiedAtMs: number;
        categoryLabel: string;
        accent: string;
      }
    | {
        kind: 'album';
        key: string;
        albumGroup: AlbumGroup;
        modifiedAtMs: number;
        categoryLabel: string;
        accent: string;
      };

  // Recently Added across ALL server/local media libraries EXCEPT Live TV (Music grouped by album/release)
  const recentlyAddedEntries = useMemo<RecentHomeEntry[]>(() => {
    const entries = new Map<string, RecentHomeEntry>();
    const addMedia = (item: MediaItem, categoryLabel: string, accent: string) => {
      if (entries.has(item.id)) return;
      entries.set(item.id, {
        kind: 'media',
        key: item.id,
        item,
        modifiedAtMs: Date.parse(item.modifiedAt) || 0,
        categoryLabel,
        accent,
      });
    };

    movies.forEach((item) => addMedia(item, 'Movie', '#2563EB'));
    tvShows.forEach((item) => addMedia(item, 'TV Show', '#3B82F6'));
    youtubeVideos.forEach((item) => addMedia(item, 'YouTube', '#EF4444'));
    recentMusicAlbums.forEach(({ albumGroup, latestMs }) => {
      const albKey = `album::${albumGroup.album.toLowerCase()}::${albumGroup.artist.toLowerCase()}`;
      entries.set(albKey, {
        kind: 'album',
        key: albKey,
        albumGroup,
        modifiedAtMs: latestMs,
        categoryLabel: getReleaseTypeLabel(albumGroup.releaseType),
        accent: '#06B6D4',
      });
    });
    comics.forEach((item) => addMedia(item, 'Comic', '#A855F7'));
    ebooks.forEach((item) => addMedia(item, 'Book', '#8B5CF6'));
    audiobookItems.forEach((item) => addMedia(item, 'Audiobook', '#F59E0B'));
    customLibraries.forEach(({ config, items, visible }) => {
      if (!visible) return;
      items.slice(0, 12).forEach((item) => {
        addMedia(item, config.name, config.accentColor || '#10B981');
      });
    });

    return Array.from(entries.values())
      .sort((a, b) => b.modifiedAtMs - a.modifiedAtMs)
      .slice(0, 18);
  }, [movies, tvShows, youtubeVideos, recentMusicAlbums, comics, ebooks, audiobookItems, customLibraries]);

  const spotlightCandidates = useMemo(() => {
    const list: Array<
      | { type: 'movie'; item: MediaItem }
      | { type: 'tv'; item: MediaItem }
      | { type: 'youtube'; item: MediaItem }
      | { type: 'music'; item: MediaItem }
      | { type: 'book'; item: MediaItem }
    > = [];
    movies.slice(0, 2).forEach((item) => list.push({ type: 'movie', item }));
    tvShows.slice(0, 2).forEach((item) => list.push({ type: 'tv', item }));
    if (list.length < 2 && youtubeVideos.length > 0) {
      youtubeVideos.slice(0, 2).forEach((item) => list.push({ type: 'youtube', item }));
    }
    if (list.length === 0 && musicItems.length > 0) {
      musicItems.slice(0, 2).forEach((item) => list.push({ type: 'music', item }));
    }
    if (list.length === 0 && booksAndAudio.length > 0) {
      booksAndAudio.slice(0, 1).forEach((item) => list.push({ type: 'book', item }));
    }
    return list;
  }, [movies, tvShows, youtubeVideos, musicItems, booksAndAudio]);

  const [spotlightIdx, setSpotlightIdx] = useState(0);
  const currentSpotlight =
    spotlightCandidates[spotlightIdx % Math.max(1, spotlightCandidates.length)] || null;
  const [heroLogoFailed, setHeroLogoFailed] = useState(false);

  useEffect(() => {
    setHeroLogoFailed(false);
  }, [currentSpotlight?.item.id]);

  // Suggested For You across Movies, TV Shows, Music Albums & Books (diverse rated / artwork-rich picks)
  const suggestedEntries = useMemo(() => {
    const albumRepresentatives = recentMusicAlbums
      .slice(0, 10)
      .map(({ albumGroup }) => ({
        item: albumGroup.tracks[0],
        albumGroup,
        categoryLabel: getReleaseTypeLabel(albumGroup.releaseType),
        accent: '#06B6D4',
      }))
      .filter((x) => Boolean(x.item));

    const pool: Array<{
      item: MediaItem;
      albumGroup?: AlbumGroup;
      categoryLabel: string;
      accent: string;
    }> = [
      ...movies.map((item) => ({ item, categoryLabel: 'Movie', accent: '#2563EB' })),
      ...tvShows.map((item) => ({ item, categoryLabel: 'TV Show', accent: '#3B82F6' })),
      ...albumRepresentatives,
      ...comics.slice(0, 8).map((item) => ({ item, categoryLabel: 'Comic', accent: '#A855F7' })),
      ...ebooks.slice(0, 8).map((item) => ({ item, categoryLabel: 'Book', accent: '#8B5CF6' })),
    ];
    return pool
      .sort((a, b) => {
        const aArt = a.albumGroup?.artworkUrl || a.item.artworkUrl;
        const bArt = b.albumGroup?.artworkUrl || b.item.artworkUrl;
        const aScore =
          (a.item.logoUrl ? 5 : 0) +
          (aArt ? 3 : 0) +
          (parseFloat(a.item.rating || '0') || 0);
        const bScore =
          (b.item.logoUrl ? 5 : 0) +
          (bArt ? 3 : 0) +
          (parseFloat(b.item.rating || '0') || 0);
        return bScore - aScore;
      })
      .slice(0, 14);
  }, [movies, tvShows, recentMusicAlbums, comics, ebooks]);

  const allPlayableMap = useMemo(() => {
    const map = new Map<string, MediaItem>();
    [
      ...cinemaItems,
      ...musicItems,
      ...audiobookItems,
      ...bookItems,
      ...customLibraries.flatMap((c) => c.items),
    ].forEach((item) => {
      map.set(item.id, item);
    });
    return map;
  }, [cinemaItems, musicItems, audiobookItems, bookItems, customLibraries]);

  const resumableItems = useMemo(
    () =>
      progressList
        .filter((p) => p.positionSec > 5 && allPlayableMap.has(p.itemId))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 12),
    [progressList, allPlayableMap]
  );

  const currentProgramsByChannel = useMemo(() => {
    const map = new Map<string, LiveTvProgram>();
    if (liveTvPrograms.length === 0) return map;
    const now = Date.now();
    for (const ch of liveTvChannels) {
      const tvg = (ch.tvgId || '').trim().toLowerCase();
      const name = ch.name.trim().toLowerCase();
      const hit = liveTvPrograms.find((p) => {
        if (p.startMs > now || p.stopMs <= now) return false;
        const pid = p.channelId.trim().toLowerCase();
        return (tvg && pid === tvg) || pid === name || pid.includes(name);
      });
      if (hit) map.set(ch.id, hit);
    }
    return map;
  }, [liveTvChannels, liveTvPrograms]);

  const openMediaItem = (item: MediaItem) => {
    if (item.kind === 'cinema') {
      if (onOpenDetail) onOpenDetail(item);
      else onPlayCinema(item);
    } else if (item.kind === 'music') {
      onPlayMusic(item);
    } else if (item.kind === 'audiobook') {
      onPlayAudiobook(item);
    } else if (onOpenDetail) {
      onOpenDetail(item);
    } else {
      onOpenBook(item);
    }
  };

  const handleResume = (prog: PlaybackProgress) => {
    const item = allPlayableMap.get(prog.itemId);
    if (!item) return;
    openMediaItem(item);
  };

  const surprisePool = useMemo(() => {
    const completedIds = new Set(progressList.filter((p) => p.completed).map((p) => p.itemId));
    const candidates: Array<{ item: MediaItem; albumGroup?: AlbumGroup }> = [
      ...movies.map((item) => ({ item })),
      ...tvSeriesGroups
        .map((s) => s.episodes[0])
        .filter((ep): ep is MediaItem => Boolean(ep))
        .map((item) => ({ item })),
      ...musicAlbums
        .filter((a) => a.tracks.length > 0)
        .map((albumGroup) => ({ item: albumGroup.tracks[0], albumGroup })),
      ...comics.map((item) => ({ item })),
      ...ebooks.map((item) => ({ item })),
      ...audiobookItems.map((item) => ({ item })),
      ...youtubeVideos.slice(0, 30).map((item) => ({ item })),
    ];
    const uncompleted = candidates.filter((c) => !completedIds.has(c.item.id));
    return uncompleted.length > 0 ? uncompleted : candidates;
  }, [movies, tvSeriesGroups, musicAlbums, comics, ebooks, audiobookItems, youtubeVideos, progressList]);

  const handleSurpriseMe = () => {
    if (surprisePool.length === 0) return;
    const pick = surprisePool[Math.floor(Math.random() * surprisePool.length)];
    if (pick.albumGroup && onOpenMusicAlbum) {
      onOpenMusicAlbum(pick.albumGroup.album, pick.albumGroup.artist);
      return;
    }
    openMediaItem(pick.item);
  };

  const heroImage =
    currentSpotlight?.item.backdropUrl ||
    currentSpotlight?.item.artworkUrl ||
    '/src/assets/images/cinema_backdrop_obsidian_1796330621296.jpg';

  const heroKicker =
    currentSpotlight?.type === 'movie'
      ? `Movie · ${currentSpotlight.item.year ? `${currentSpotlight.item.year} · ` : ''}${currentSpotlight.item.extension.replace('.', '').toUpperCase()} · ${formatBytes(currentSpotlight.item.sizeBytes)}`
      : currentSpotlight?.type === 'tv'
      ? `TV Series · ${parseTvEpisodeInfo(currentSpotlight.item).seriesName}${parseTvEpisodeInfo(currentSpotlight.item).episodeCode ? ` · ${parseTvEpisodeInfo(currentSpotlight.item).episodeCode}` : ''}`
      : currentSpotlight?.type === 'youtube'
      ? `YouTube · ${currentSpotlight.item.artist || 'Channel Upload'}`
      : currentSpotlight?.type === 'music'
      ? `Music · ${currentSpotlight.item.artist || 'Lossless Audio'}`
      : currentSpotlight?.type === 'book'
      ? `Library · ${currentSpotlight.item.extension.replace('.', '').toUpperCase()}`
      : connectedServer
      ? `${connectedServer.engine} ${connectedServer.version} · Self-Hosted Media Server`
      : 'Self-Hosted Streaming · Cinema · Live TV · YouTube · Music · Comics · Books';

  const heroTitle =
    currentSpotlight
      ? getCleanMediaTitle(currentSpotlight.item)
      : 'Stream your movies, TV shows, Live TV, YouTube, music, comics, books, and radio in one place.';

  const heroDescription =
    currentSpotlight?.item.description ||
    (currentSpotlight
      ? `Streaming ${getCleanMediaTitle(currentSpotlight.item)} directly from your library.`
      : 'Configure your Linux/Windows library folders in Settings (or link a MediaGrabber server) to populate Movies, TV Shows, YouTube downloads, Music, Comics, and Books.');

  const myMediaLibraries: Array<{
    id: PillarId;
    label: string;
    count: number;
    unit: string;
    accent: string;
    icon: React.ReactNode;
    gradient: string;
    previewSrc?: string;
  }> = [
    {
      id: 'movies',
      label: 'Movies',
      count: movies.length,
      unit: movies.length === 1 ? 'film' : 'films',
      accent: '#2563EB',
      icon: <Film size={20} />,
      gradient: 'from-[#1E3A8A]/60 via-[#111622] to-[#0A0D14]',
      previewSrc: movies.find((m) => m.backdropUrl || m.artworkUrl)?.backdropUrl || movies[0]?.artworkUrl,
    },
    {
      id: 'tv',
      label: 'TV Shows',
      count: tvSeriesGroups.length || tvShows.length,
      unit: tvSeriesGroups.length > 0 ? (tvSeriesGroups.length === 1 ? 'series' : 'series') : 'episodes',
      accent: '#3B82F6',
      icon: <Tv size={20} />,
      gradient: 'from-[#1D4ED8]/50 via-[#111622] to-[#0A0D14]',
      previewSrc: tvSeriesGroups[0]?.backdropUrl || tvSeriesGroups[0]?.artworkUrl || tvShows[0]?.thumbUrl || tvShows[0]?.artworkUrl,
    },
    {
      id: 'livetv',
      label: 'Live TV',
      count: liveTvChannels.length,
      unit: liveTvChannels.length === 1 ? 'channel' : 'channels',
      accent: '#38BDF8',
      icon: <Cast size={20} />,
      gradient: 'from-[#0369A1]/55 via-[#111622] to-[#0A0D14]',
    },
    {
      id: 'youtube',
      label: 'YouTube',
      count: youtubeVideos.length || youtubeChannels.length,
      unit: youtubeVideos.length > 0 ? 'folder vids' : 'channels',
      accent: '#EF4444',
      icon: <Youtube size={20} />,
      gradient: 'from-[#991B1B]/55 via-[#111622] to-[#0A0D14]',
      previewSrc: youtubeVideos[0]?.thumbUrl || youtubeVideos[0]?.artworkUrl || youtubeChannels[0]?.bannerUrl,
    },
    {
      id: 'shorts',
      label: 'Shorts & Gallery',
      count: shortsVideosOnly.length || shortsItems.length,
      unit:
        galleryPhotosOnly.length > 0
          ? `shorts · ${galleryPhotosOnly.length} photos`
          : shortsVideosOnly.length === 1
            ? 'short'
            : 'shorts',
      accent: '#EC4899',
      icon: <Smartphone size={20} />,
      gradient: 'from-[#9D174D]/55 via-[#111622] to-[#0A0D14]',
      previewSrc: shortsVideosOnly[0]?.thumbUrl || shortsVideosOnly[0]?.artworkUrl || galleryPhotosOnly[0]?.artworkUrl,
    },
    {
      id: 'music',
      label: 'Music',
      count: musicItems.length,
      unit: musicItems.length === 1 ? 'track' : 'tracks',
      accent: '#06B6D4',
      icon: <Music2 size={20} />,
      gradient: 'from-[#0E7490]/55 via-[#111622] to-[#0A0D14]',
      previewSrc: musicItems.find((t) => Boolean(t.artworkUrl))?.artworkUrl,
    },
    {
      id: 'comics',
      label: 'Comics',
      count: comics.length,
      unit: comics.length === 1 ? 'issue' : 'issues',
      accent: '#A855F7',
      icon: <Layers size={20} />,
      gradient: 'from-[#6B21A8]/55 via-[#111622] to-[#0A0D14]',
      previewSrc: comics.find((c) => Boolean(c.artworkUrl))?.artworkUrl,
    },
    {
      id: 'books',
      label: 'Books & Audio',
      count: booksAndAudio.length,
      unit: booksAndAudio.length === 1 ? 'title' : 'titles',
      accent: '#8B5CF6',
      icon: <BookOpen size={20} />,
      gradient: 'from-[#4C1D95]/55 via-[#111622] to-[#0A0D14]',
      previewSrc: booksAndAudio.find((b) => Boolean(b.artworkUrl))?.artworkUrl,
    },
    {
      id: 'radio',
      label: 'Live Radio (Music)',
      count: radioStations.length,
      unit: radioStations.length === 1 ? 'station' : 'stations',
      accent: '#F59E0B',
      icon: <Radio size={20} />,
      gradient: 'from-[#78350F]/55 via-[#111622] to-[#0A0D14]',
    },
    {
      id: 'grab',
      label: 'Remote Grab',
      count: connectedServer ? 1 : 0,
      unit: connectedServer ? 'bridge ready' : 'downloader',
      accent: '#10B981',
      icon: <DownloadCloud size={20} />,
      gradient: 'from-[#065F46]/55 via-[#111622] to-[#0A0D14]',
    },
  ];

  const isLibShown = (id: string) =>
    !visibleLibraryIds || visibleLibraryIds.has(id) || (id === 'radio' && visibleLibraryIds.has('music'));

  const visibleMyMediaLibraries = [
    ...myMediaLibraries.filter((lib) => isLibShown(lib.id)),
    ...customLibraries
      .filter((c) => c.visible)
      .map((c) => {
        const accent = c.config.accentColor || '#10B981';
        const icon =
          c.config.kind === 'music' ? (
            <Music2 size={20} />
          ) : c.config.kind === 'tv' ? (
            <Tv size={20} />
          ) : c.config.kind === 'youtube' ? (
            <Youtube size={20} />
          ) : c.config.kind === 'shorts' ? (
            <Smartphone size={20} />
          ) : c.config.kind === 'comics' ? (
            <Layers size={20} />
          ) : c.config.kind === 'books' ? (
            <BookOpen size={20} />
          ) : c.config.kind === 'audiobooks' ? (
            <Headphones size={20} />
          ) : (
            <Film size={20} />
          );
        return {
          id: `custom:${c.config.id}` as PillarId,
          label: c.config.name,
          count: c.items.length,
          unit: c.items.length === 1 ? 'item' : 'items',
          accent,
          icon,
          gradient: 'from-[#0F172A] via-[#111622] to-[#0A0D14]',
          previewSrc:
            c.items.find((i) => i.backdropUrl || i.thumbUrl || i.artworkUrl)?.backdropUrl ||
            c.items.find((i) => i.thumbUrl || i.artworkUrl)?.thumbUrl ||
            c.items.find((i) => i.artworkUrl)?.artworkUrl,
        };
      }),
  ];

  const renderEmptyShelf = (
    formats: string,
    description: string,
    pillar: PillarId,
    accent: string
  ) => (
    <div className="flex w-full flex-col justify-between gap-4 rounded-xl border border-dashed border-[#1E293B] bg-[#111622]/60 p-5 sm:flex-row sm:items-center">
      <div className="space-y-1">
        <p className="text-sm font-medium text-[#F1F5F9]">{description}</p>
        <p className="font-mono-data text-xs text-[#94A3B8]">Supported: {formats}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2.5 shrink-0">
        <button
          type="button"
          onClick={() => onNavigate('settings')}
          className="rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3.5 py-2 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D] whitespace-nowrap shrink-0"
        >
          Set Server Folders
        </button>
        <button
          type="button"
          onClick={onOpenLocalFiles}
          className="rounded-lg px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0"
          style={{ backgroundColor: accent }}
        >
          Add Local Files
        </button>
        <button
          type="button"
          onClick={() => onNavigate(pillar)}
          className="rounded-lg border border-[#1E293B] bg-[#111622] px-3.5 py-2 text-xs font-medium text-[#94A3B8] hover:text-white whitespace-nowrap shrink-0"
        >
          Open View
        </button>
      </div>
    </div>
  );

  return (
    <div className="space-y-10 pb-10">
      {/* Full-Bleed Theatrical Spotlight Banner */}
      <section className="relative overflow-hidden rounded-2xl border border-[#1E293B] bg-[#07090F]">
        <div className="relative min-h-[320px] md:min-h-[370px]">
          <img
            src={heroImage}
            alt={heroTitle}
            referrerPolicy="no-referrer"
            className="absolute inset-0 h-full w-full object-cover opacity-50 transition-opacity duration-500"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#0A0D14] via-[#0A0D14]/82 to-transparent" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0A0D14] via-transparent to-[#0A0D14]/40" />

          <div className="relative z-10 flex min-h-[320px] flex-col justify-end p-6 md:min-h-[370px] md:p-10 lg:max-w-3xl">
            <p className="text-xs font-medium tracking-wide text-[#94A3B8]">{heroKicker}</p>
            {currentSpotlight?.item.logoUrl && !heroLogoFailed ? (
              <img
                src={currentSpotlight.item.logoUrl}
                alt={heroTitle}
                referrerPolicy="no-referrer"
                onError={() => setHeroLogoFailed(true)}
                className="mt-3 max-h-24 w-auto max-w-md object-contain object-left drop-shadow-2xl md:max-h-28"
              />
            ) : (
              <h1
                className="font-display mt-2 text-3xl font-extrabold tracking-tight text-white md:text-5xl"
                style={{ textWrap: 'balance' }}
              >
                {heroTitle}
              </h1>
            )}
            <p className="mt-3 max-w-xl text-sm leading-relaxed text-[#CBD5E1] md:text-base">
              {heroDescription}
            </p>

            <div className="mt-6 flex flex-wrap items-center gap-3">
              {currentSpotlight && (
                <button
                  type="button"
                  onClick={() => {
                    if (
                      currentSpotlight.type === 'movie' ||
                      currentSpotlight.type === 'tv' ||
                      currentSpotlight.type === 'youtube'
                    ) {
                      onPlayCinema(currentSpotlight.item);
                    } else if (currentSpotlight.type === 'music') {
                      onPlayMusic(currentSpotlight.item);
                    } else {
                      onOpenBook(currentSpotlight.item);
                    }
                  }}
                  className="inline-flex items-center gap-2 rounded-lg bg-white px-5 py-2.5 text-sm font-semibold text-[#0A0D14] transition-transform hover:scale-[1.02] hover:bg-[#F1F5F9] whitespace-nowrap shrink-0"
                >
                  <Play size={16} fill="currentColor" />
                  Play Now
                </button>
              )}

              {currentSpotlight && onOpenDetail && currentSpotlight.type !== 'music' && (
                <button
                  type="button"
                  onClick={() => onOpenDetail(currentSpotlight.item)}
                  className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-black/50 px-4 py-2.5 text-sm font-medium text-[#F1F5F9] backdrop-blur-md hover:bg-white/10 whitespace-nowrap shrink-0"
                >
                  <Info size={16} />
                  More Info
                </button>
              )}

              {(!hasServerMedia || !connectedServer) && (
                <button
                  type="button"
                  onClick={() => onNavigate('settings')}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
                >
                  <Server size={16} />
                  Set Server Folders & Bridge
                </button>
              )}

              {surprisePool.length > 0 && (
                <button
                  type="button"
                  onClick={handleSurpriseMe}
                  className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-black/50 px-4 py-2.5 text-sm font-medium text-[#38BDF8] backdrop-blur-md transition-colors hover:border-[#38BDF8]/60 hover:bg-white/10 whitespace-nowrap shrink-0"
                >
                  <Shuffle size={15} />
                  Surprise Me
                </button>
              )}

              <button
                type="button"
                onClick={onOpenLocalFiles}
                className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-black/45 px-4 py-2.5 text-sm font-medium text-[#F1F5F9] backdrop-blur-md transition-colors hover:bg-white/10 whitespace-nowrap shrink-0"
              >
                <FolderOpen size={16} />
                Open Local Media
              </button>
            </div>

            {spotlightCandidates.length > 1 && (
              <div className="mt-6 flex items-center gap-3">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Previous Spotlight"
                    onClick={() =>
                      setSpotlightIdx(
                        (prev) =>
                          (prev - 1 + spotlightCandidates.length) % spotlightCandidates.length
                      )
                    }
                    className="flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-black/50 text-[#CBD5E1] backdrop-blur-md transition-colors hover:bg-white/15 hover:text-white"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <button
                    type="button"
                    aria-label="Next Spotlight"
                    onClick={() =>
                      setSpotlightIdx((prev) => (prev + 1) % spotlightCandidates.length)
                    }
                    className="flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-black/50 text-[#CBD5E1] backdrop-blur-md transition-colors hover:bg-white/15 hover:text-white"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  {spotlightCandidates.map((_, idx) => (
                    <button
                      key={idx}
                      type="button"
                      aria-label={`Spotlight ${idx + 1}`}
                      onClick={() => setSpotlightIdx(idx)}
                      className={`h-1.5 rounded-full transition-all ${
                        idx === spotlightIdx % spotlightCandidates.length
                          ? 'w-7 bg-white'
                          : 'w-2 bg-white/30 hover:bg-white/60'
                      }`}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Jellyfin-Style "My Media" Libraries Row + Hub Customizer & Storage Drawer */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-lg font-semibold tracking-tight text-[#F1F5F9] md:text-xl">
            My Media
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowStorageSummary((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                showStorageSummary
                  ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-white'
                  : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1] hover:border-[#334155] hover:text-white'
              }`}
            >
              <HardDrive size={13} className="text-[#38BDF8]" />
              Storage · {formatBytes(storageBreakdown.totalBytes)}
            </button>
            <button
              type="button"
              onClick={() => setShowHubCustomizer((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                showHubCustomizer
                  ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-white'
                  : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1] hover:border-[#334155] hover:text-white'
              }`}
            >
              <SlidersHorizontal size={13} />
              Customize Hub
            </button>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#38BDF8] hover:border-[#2563EB] hover:text-white whitespace-nowrap shrink-0"
            >
              <FolderSearch size={13} />
              Add / Auto-Detect Libraries
            </button>
          </div>
        </div>

        {showStorageSummary && (
          <div className="rounded-xl border border-[#1E293B] bg-[#0B0F18] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-[#F1F5F9]">
                Library Storage Breakdown
              </p>
              <p className="font-mono-data text-xs text-[#94A3B8] tabular-nums">
                {storageBreakdown.totalFiles.toLocaleString()} indexed files ·{' '}
                {formatBytes(storageBreakdown.totalBytes)} total
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
              {storageBreakdown.categories.map((cat) => {
                const pct =
                  storageBreakdown.totalBytes > 0
                    ? Math.round((cat.bytes / storageBreakdown.totalBytes) * 100)
                    : 0;
                return (
                  <div
                    key={cat.label}
                    className="rounded-lg border border-[#1E293B] bg-[#111622] p-2.5"
                  >
                    <p className="truncate text-[11px] font-medium text-[#CBD5E1]">{cat.label}</p>
                    <p className="mt-1 font-mono-data text-xs font-semibold text-white tabular-nums">
                      {formatBytes(cat.bytes)}
                    </p>
                    <p className="font-mono-data text-[10px] text-[#64748B] tabular-nums">
                      {cat.count} files · {pct}%
                    </p>
                    <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-[#07090F]">
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${pct}%`, backgroundColor: cat.color }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {showHubCustomizer && (
          <div className="rounded-xl border border-[#1E293B] bg-[#0B0F18] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-[#F1F5F9]">
                Show or Hide Home Hub Shelves
              </p>
              <button
                type="button"
                onClick={() => {
                  setLocalHiddenSections({});
                  onChangeHiddenSections?.({});
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] hover:text-white"
              >
                <RotateCcw size={11} />
                Reset Default Layout
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {HUB_SECTION_OPTIONS.map((sec) => {
                const active = isHubSectionVisible(sec.id);
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => toggleHubSection(sec.id)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'border-[#2563EB]/60 bg-[#2563EB]/20 text-white'
                        : 'border-[#1E293B] bg-[#111622] text-[#64748B] hover:text-[#CBD5E1]'
                    }`}
                  >
                    {active ? '✓ ' : '+ '}
                    {sec.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {isHubSectionVisible('myMedia') && (
          visibleMyMediaLibraries.length > 0 ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {visibleMyMediaLibraries.map((lib) => (
                <button
                  key={lib.id}
                  type="button"
                  onClick={() => onNavigate(lib.id)}
                  className={`group relative overflow-hidden rounded-xl border border-[#1E293B] bg-gradient-to-br ${lib.gradient} p-4 text-left transition-all hover:-translate-y-0.5 hover:border-[#334155]`}
                >
                  {lib.previewSrc && (
                    <>
                      <img
                        src={lib.previewSrc}
                        alt=""
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-25 transition-opacity duration-300 group-hover:opacity-40"
                      />
                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0A0D14]/95 via-[#0A0D14]/60 to-[#0A0D14]/35" />
                    </>
                  )}
                  <div
                    className="relative z-10 flex h-10 w-10 items-center justify-center rounded-lg bg-black/45 backdrop-blur-sm"
                    style={{ color: lib.accent }}
                  >
                    {lib.icon}
                  </div>
                  <div className="relative z-10 mt-4">
                    <p className="font-display text-sm font-semibold text-[#F1F5F9]">{lib.label}</p>
                    <p className="font-mono-data mt-0.5 text-xs text-[#CBD5E1]">
                      {lib.count} {lib.unit}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <div className="flex flex-col justify-between gap-3 rounded-xl border border-dashed border-[#1E293B] bg-[#111622]/60 p-5 sm:flex-row sm:items-center">
              <p className="text-xs text-[#94A3B8]">
                Empty libraries stay hidden by default. Run Auto-Detect Libraries or toggle any library On in Settings.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                className="rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
              >
                Configure Libraries
              </button>
            </div>
          )
        )}
      </section>

      {/* Recently Added Across All Libraries (Excludes Live TV) */}
      {isHubSectionVisible('recentlyAdded') && (
      <StreamingRail
        title="Recently Added"
        subtitle="Newest movies, TV shows, YouTube downloads, albums, comics & books (Live TV excluded)"
      >
        {recentlyAddedEntries.length > 0
          ? recentlyAddedEntries.map((entry) => {
              if (entry.kind === 'album') {
                const { albumGroup, categoryLabel, accent } = entry;
                const firstTrack = albumGroup.tracks[0];
                return (
                  <div key={`recent_${entry.key}`} className="group relative w-44 shrink-0 text-left">
                    <button
                      type="button"
                      onClick={() =>
                        onOpenMusicAlbum
                          ? onOpenMusicAlbum(albumGroup.album, albumGroup.artist)
                          : firstTrack && onPlayMusic(firstTrack)
                      }
                      className="w-full text-left"
                    >
                      <div className="relative overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
                        <MediaArtwork
                          src={albumGroup.artworkUrl || firstTrack?.artworkUrl}
                          alt={albumGroup.album}
                          kind="music"
                          aspectClass="aspect-square"
                          className="transition-transform duration-300 group-hover:scale-105"
                        />
                        <span
                          className="absolute top-2 left-2 rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white shadow"
                          style={{ backgroundColor: accent }}
                        >
                          {categoryLabel}
                        </span>
                      </div>
                      <p className="mt-2 truncate text-sm font-medium text-[#F1F5F9] group-hover:text-[#06B6D4]">
                        {albumGroup.album}
                      </p>
                      <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                        {albumGroup.artist} · {albumGroup.tracks.length}{' '}
                        {albumGroup.tracks.length === 1 ? 'track' : 'tracks'}
                      </p>
                    </button>
                    {firstTrack && (
                      <button
                        type="button"
                        aria-label={`Play ${albumGroup.album}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onPlayMusic(firstTrack);
                        }}
                        className="absolute right-2.5 bottom-12 flex h-10 w-10 translate-y-2 items-center justify-center rounded-full bg-[#06B6D4] text-[#07090F] opacity-0 shadow-xl transition-all group-hover:translate-y-0 group-hover:opacity-100"
                      >
                        <Play size={16} fill="currentColor" />
                      </button>
                    )}
                  </div>
                );
              }

              const { item, categoryLabel, accent } = entry;
              const isWide = item.kind === 'cinema';
              const widthClass = isWide ? 'w-60' : 'w-44';
              const aspectClass =
                item.kind === 'cinema'
                  ? 'aspect-video'
                  : item.kind === 'audiobook'
                  ? 'aspect-square'
                  : 'aspect-[2/3]';
              const displayTitle = getCleanMediaTitle(item);
              const recentThumb = isWide
                ? item.thumbUrl || item.backdropUrl || item.artworkUrl
                : item.artworkUrl;
              return (
                <button
                  key={`recent_${entry.key}`}
                  type="button"
                  onClick={() => openMediaItem(item)}
                  className={`group ${widthClass} shrink-0 text-left`}
                >
                  <div className="relative overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
                    <MediaArtwork
                      src={recentThumb}
                      alt={displayTitle}
                      kind={item.kind}
                      aspectClass={aspectClass}
                      className="transition-transform duration-300 group-hover:scale-105"
                    />
                    <span
                      className="absolute top-2 left-2 rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white shadow"
                      style={{ backgroundColor: accent }}
                    >
                      {categoryLabel}
                    </span>
                    <div className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/40">
                      <div className="flex h-11 w-11 scale-90 items-center justify-center rounded-full bg-white text-[#0A0D14] opacity-0 shadow-xl transition-all group-hover:scale-100 group-hover:opacity-100">
                        <Play size={18} fill="currentColor" />
                      </div>
                    </div>
                  </div>
                  <p className="mt-2 truncate text-sm font-medium text-[#F1F5F9] group-hover:text-white">
                    {displayTitle}
                  </p>
                  <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                    {item.sourceLibrary === 'tv'
                      ? parseTvEpisodeInfo(item).seriesName
                      : item.artist
                        ? item.artist
                        : item.year
                          ? String(item.year)
                          : item.extension.replace('.', '').toUpperCase()}{' '}
                    · {item.extension.replace('.', '').toUpperCase()} · {formatBytes(item.sizeBytes)}
                  </p>
                </button>
              );
            })
          : renderEmptyShelf(
              'Movies, TV Shows, YouTube folder, Music, Comics, Books & Audiobooks',
              'No media indexed yet. Configure your server directories in Settings or open local files.',
              'settings',
              '#2563EB'
            )}
      </StreamingRail>
      )}

      {/* Continue Watching & Listening Swimlane */}
      {isHubSectionVisible('continueWatching') && resumableItems.length > 0 && (
        <StreamingRail title="Continue Watching & Listening">
          {resumableItems.map((prog) => {
            const matchedItem = allPlayableMap.get(prog.itemId);
            const displayTitle = matchedItem ? getCleanMediaTitle(matchedItem) : prog.title;
            const thumb =
              matchedItem?.thumbUrl || matchedItem?.backdropUrl || matchedItem?.artworkUrl || prog.artworkUrl;
            const pct =
              prog.durationSec > 0
                ? Math.min(100, Math.round((prog.positionSec / prog.durationSec) * 100))
                : 0;
            return (
              <button
                key={prog.itemId}
                type="button"
                onClick={() => handleResume(prog)}
                className="group w-64 shrink-0 text-left"
              >
                <div className="relative overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
                  <MediaArtwork
                    src={thumb}
                    alt={displayTitle}
                    kind={prog.kind}
                    aspectClass="aspect-video"
                    className="transition-transform duration-300 group-hover:scale-105"
                  />
                  <div className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/40">
                    <div className="flex h-11 w-11 scale-90 items-center justify-center rounded-full bg-white text-[#0A0D14] opacity-0 shadow-xl transition-all group-hover:scale-100 group-hover:opacity-100">
                      <Play size={18} fill="currentColor" />
                    </div>
                  </div>
                  <div className="absolute right-0 bottom-0 left-0 h-1 bg-black/60">
                    <div className="h-full bg-[#2563EB]" style={{ width: `${pct}%` }} />
                  </div>
                </div>
                <p className="mt-2 truncate text-sm font-medium text-[#F1F5F9] group-hover:text-white">
                  {displayTitle}
                </p>
                <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                  {matchedItem && matchedItem.sourceLibrary === 'tv'
                    ? `${parseTvEpisodeInfo(matchedItem).seriesName} · `
                    : ''}
                  {formatDuration(prog.positionSec)} / {formatDuration(prog.durationSec)}
                </p>
              </button>
            );
          })}
        </StreamingRail>
      )}

      {/* Suggested For You Rail (Upper Jellyfin/Netflix-Style Landscape Showcase with ClearLogos) */}
      {isHubSectionVisible('suggested') && suggestedEntries.length > 0 && (
        <StreamingRail
          title="Suggested For You"
          subtitle="Featured picks & wide showcase thumbnails with film logos"
        >
          {suggestedEntries.map(({ item, albumGroup, categoryLabel, accent }) => {
            const isCinema = item.kind === 'cinema';
            const widthClass = isCinema ? 'w-72 sm:w-80' : 'w-44';
            const aspectClass = isCinema
              ? 'aspect-video'
              : item.kind === 'music' || item.kind === 'audiobook'
              ? 'aspect-square'
              : 'aspect-[2/3]';
            const displayTitle = albumGroup ? albumGroup.album : getCleanMediaTitle(item);
            const displaySrc = isCinema
              ? item.backdropUrl || item.thumbUrl || item.artworkUrl
              : albumGroup?.artworkUrl || item.artworkUrl;
            return (
              <button
                key={`sug_${albumGroup ? `${albumGroup.album}::${albumGroup.artist}` : item.id}`}
                type="button"
                onClick={() =>
                  albumGroup && onOpenMusicAlbum
                    ? onOpenMusicAlbum(albumGroup.album, albumGroup.artist)
                    : openMediaItem(item)
                }
                className={`group ${widthClass} shrink-0 text-left`}
              >
                <div className="relative overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
                  <MediaArtwork
                    src={displaySrc}
                    alt={displayTitle}
                    kind={item.kind}
                    aspectClass={aspectClass}
                    className="transition-transform duration-300 group-hover:scale-105"
                  />
                  {isCinema && item.logoUrl && (
                    <>
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/85 via-black/35 to-transparent" />
                      <img
                        src={item.logoUrl}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="pointer-events-none absolute bottom-3 left-3 max-h-11 max-w-[75%] object-contain object-left drop-shadow-2xl"
                      />
                    </>
                  )}
                  <span
                    className="absolute top-2 left-2 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white shadow"
                    style={{ backgroundColor: accent }}
                  >
                    <Sparkles size={9} />
                    {categoryLabel}
                  </span>
                </div>
                <p className="mt-2 truncate text-sm font-medium text-[#F1F5F9] group-hover:text-white">
                  {displayTitle}
                </p>
                <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                  {albumGroup
                    ? `${albumGroup.artist} · ${albumGroup.tracks.length} ${albumGroup.tracks.length === 1 ? 'track' : 'tracks'}`
                    : [
                        item.sourceLibrary === 'tv' ? parseTvEpisodeInfo(item).seriesName : null,
                        item.year ? String(item.year) : null,
                        item.rating ? `★ ${item.rating}` : null,
                        item.artist || item.extension.replace('.', '').toUpperCase(),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                </p>
              </button>
            );
          })}
        </StreamingRail>
      )}

      {/* 1. Movies Rail */}
      {isLibShown('movies') && isHubSectionVisible('movies') && (
      <StreamingRail
        title="Movies"
        actionLabel="All Movies"
        onAction={() => onNavigate('movies')}
      >
        {movies.length > 0
          ? movies.slice(0, 14).map((item) => {
              const displayTitle = getCleanMediaTitle(item);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => (onOpenDetail ? onOpenDetail(item) : onPlayCinema(item))}
                  className="group w-44 shrink-0 text-left"
                >
                  <div className="relative overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
                    <MediaArtwork
                      src={item.artworkUrl || item.thumbUrl}
                      alt={displayTitle}
                      kind="cinema"
                      aspectClass="aspect-[2/3]"
                      className="transition-transform duration-300 group-hover:scale-105"
                    />
                    <div className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/45">
                      <div className="flex h-11 w-11 scale-90 items-center justify-center rounded-full bg-[#2563EB] text-white opacity-0 shadow-xl transition-all group-hover:scale-100 group-hover:opacity-100">
                        <Play size={18} fill="currentColor" />
                      </div>
                    </div>
                  </div>
                  <p className="mt-2 truncate text-sm font-medium text-[#F1F5F9] group-hover:text-white">
                    {displayTitle}
                  </p>
                  <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                    {[
                      item.year ? String(item.year) : null,
                      item.rating ? `★ ${item.rating}` : null,
                      item.extension.replace('.', '').toUpperCase(),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </button>
              );
            })
          : renderEmptyShelf(
              '.mp4, .mkv, .webm, .mov, .m4v',
              'No movies indexed yet. Sync your MediaGrabber video library or load local films.',
              'movies',
              '#2563EB'
            )}
      </StreamingRail>
      )}

      {/* 2. TV Shows Rail (Jellyfin-Style Series Cards) */}
      {isLibShown('tv') && isHubSectionVisible('tv') && (
      <StreamingRail
        title="TV Shows"
        subtitle={`${tvSeriesGroups.length} ${tvSeriesGroups.length === 1 ? 'series' : 'series'} · ${tvShows.length} episodes`}
        actionLabel="All TV Shows"
        onAction={() => onNavigate('tv')}
      >
        {tvSeriesGroups.length > 0
          ? tvSeriesGroups.slice(0, 14).map((series) => {
              const firstEp = series.episodes[0];
              return (
                <button
                  key={`series_${series.key}`}
                  type="button"
                  onClick={() => {
                    if (onOpenDetail && firstEp) onOpenDetail(firstEp);
                    else onNavigate('tv');
                  }}
                  className="group w-44 shrink-0 text-left"
                >
                  <div className="relative overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
                    <MediaArtwork
                      src={series.artworkUrl || series.backdropUrl || firstEp?.thumbUrl}
                      alt={series.seriesName}
                      kind="cinema"
                      aspectClass="aspect-[2/3]"
                      className="transition-transform duration-300 group-hover:scale-105"
                    />
                    <span className="absolute top-2 right-2 rounded bg-black/75 px-1.5 py-0.5 font-mono-data text-[10px] font-semibold text-[#38BDF8] backdrop-blur-sm">
                      {series.episodes.length} eps
                    </span>
                    <div className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/45">
                      <div className="flex h-11 w-11 scale-90 items-center justify-center rounded-full bg-[#3B82F6] text-white opacity-0 shadow-xl transition-all group-hover:scale-100 group-hover:opacity-100">
                        <Play size={18} fill="currentColor" />
                      </div>
                    </div>
                  </div>
                  <p className="mt-2 truncate text-sm font-medium text-[#F1F5F9] group-hover:text-white">
                    {series.seriesName}
                  </p>
                  <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                    {[
                      series.year ? String(series.year) : null,
                      `${series.seasons.length} ${series.seasons.length === 1 ? 'Season' : 'Seasons'}`,
                      series.rating ? `★ ${series.rating}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </button>
              );
            })
          : renderEmptyShelf(
              'Series folders & S01E01 episodes (.mp4, .mkv, .webm)',
              'No TV series or episodes indexed yet. Series folders auto-group into season rails.',
              'tv',
              '#3B82F6'
            )}
      </StreamingRail>
      )}

      {/* 3. Live TV & EPG Rail */}
      {isLibShown('livetv') && isHubSectionVisible('livetv') && (
      <StreamingRail
        title="Live TV & On Now"
        subtitle="M3U IPTV tuners, XMLTV EPG guide & HLS streaming"
        actionLabel="Open Guide"
        onAction={() => onNavigate('livetv')}
      >
        {liveTvChannels.length > 0 ? (
          liveTvChannels.slice(0, 14).map((ch) => {
            const prog = currentProgramsByChannel.get(ch.id);
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => onPlayLiveTv(ch)}
                className="group w-60 shrink-0 rounded-xl border border-[#1E293B] bg-[#111622] p-4 text-left transition-colors hover:border-[#38BDF8]/60"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[#1E293B] bg-[#07090F]">
                    {ch.logo ? (
                      <img
                        src={ch.logo}
                        alt={ch.name}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-contain p-1"
                      />
                    ) : (
                      <Cast size={18} className="text-[#38BDF8]" />
                    )}
                  </div>
                  <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#2563EB]/20 text-[#38BDF8] group-hover:bg-[#2563EB] group-hover:text-white">
                    <Play size={14} fill="currentColor" />
                  </div>
                </div>
                <p className="mt-3 truncate text-sm font-semibold text-[#F1F5F9]">
                  {ch.number ? `${ch.number} · ` : ''}
                  {ch.name}
                </p>
                <p className="truncate text-xs text-[#94A3B8]">
                  {prog ? prog.title : ch.group || 'Live HLS Broadcast'}
                </p>
              </button>
            );
          })
        ) : (
          <div className="flex w-full flex-col justify-between gap-4 rounded-xl border border-dashed border-[#1E293B] bg-[#111622]/60 p-5 sm:flex-row sm:items-center">
            <div className="space-y-1">
              <p className="text-sm font-medium text-[#F1F5F9]">
                Watch Live TV channels with M3U playlists, XMLTV program guide, and HLS stream playback.
              </p>
              <p className="font-mono-data text-xs text-[#94A3B8]">
                Supports .m3u / .m3u8 tuners, XMLTV EPG schedules, and DVR grab
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('livetv')}
              className="rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
            >
              Setup Live TV
            </button>
          </div>
        )}
      </StreamingRail>
      )}

      {/* 4. YouTube Channels & Folder Rail */}
      {isLibShown('youtube') && isHubSectionVisible('youtube') && (
      <StreamingRail
        title="YouTube Channels & Live"
        subtitle={`Sourced from "${youtubeFolderHint}" folder & enriched with live YouTube profiles`}
        actionLabel="Open YouTube"
        onAction={() => onNavigate('youtube')}
      >
        {youtubeChannels.length > 0 || youtubeVideos.length > 0 ? (
          <>
            {youtubeChannels.map((ch) => (
              <button
                key={ch.channelId}
                type="button"
                onClick={() => onNavigate('youtube')}
                className="group w-60 shrink-0 overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622] text-left transition-colors hover:border-[#EF4444]/60"
              >
                <div className="relative h-24 w-full overflow-hidden bg-[#07090F]">
                  {ch.bannerUrl ? (
                    <img
                      src={ch.bannerUrl}
                      alt={ch.title}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover opacity-80 transition-transform duration-300 group-hover:scale-105"
                    />
                  ) : (
                    <div className="h-full w-full bg-gradient-to-r from-[#450A0A]/60 to-[#0A0D14]" />
                  )}
                  {ch.isLive && (
                    <span className="absolute top-2 right-2 rounded bg-[#EF4444] px-1.5 py-0.5 text-[10px] font-bold text-white">
                      LIVE
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3 p-3">
                  <img
                    src={ch.avatarUrl}
                    alt={ch.title}
                    referrerPolicy="no-referrer"
                    className="h-10 w-10 shrink-0 rounded-full object-cover"
                  />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-[#F1F5F9]">{ch.title}</p>
                    <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                      {ch.subscriberText || ch.handle}
                    </p>
                  </div>
                </div>
              </button>
            ))}
            {youtubeFolderGroups.length > 0 &&
              youtubeChannels.length === 0 &&
              youtubeFolderGroups.map((grp) => (
                <button
                  key={grp.channelName}
                  type="button"
                  onClick={() => onNavigate('youtube')}
                  className="group w-56 shrink-0 rounded-xl border border-[#1E293B] bg-[#111622] p-4 text-left hover:border-[#EF4444]/60"
                >
                  <p className="truncate font-display text-sm font-semibold text-[#F1F5F9]">
                    {grp.channelName}
                  </p>
                  <p className="font-mono-data mt-1 text-xs text-[#94A3B8]">
                    {grp.videos.length} folder videos
                  </p>
                </button>
              ))}
            {youtubeVideos.slice(0, 10).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => (onOpenDetail ? onOpenDetail(item) : onPlayCinema(item))}
                className="group w-64 shrink-0 text-left"
              >
                <div className="relative overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
                  <MediaArtwork
                    src={item.artworkUrl}
                    alt={getCleanMediaTitle(item)}
                    kind="cinema"
                    aspectClass="aspect-video"
                    className="transition-transform duration-300 group-hover:scale-105"
                  />
                  <div className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/45">
                    <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#EF4444] text-white opacity-0 shadow-xl transition-opacity group-hover:opacity-100">
                      <Play size={18} fill="currentColor" />
                    </div>
                  </div>
                </div>
                <p className="mt-2 truncate text-sm font-medium text-[#F1F5F9]">
                  {getCleanMediaTitle(item)}
                </p>
                <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                  YouTube Folder · {formatBytes(item.sizeBytes)}
                </p>
              </button>
            ))}
          </>
        ) : (
          <div className="flex w-full flex-col justify-between gap-4 rounded-xl border border-dashed border-[#1E293B] bg-[#111622]/60 p-5 sm:flex-row sm:items-center">
            <div className="space-y-1">
              <p className="text-sm font-medium text-[#F1F5F9]">
                Auto-group channel folders from your YouTube folder and enrich them with real
                YouTube banners, avatars, subscribers, and live streams.
              </p>
              <p className="font-mono-data text-xs text-[#94A3B8]">
                Configured folder: {youtubeFolderHint}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('youtube')}
              className="rounded-lg bg-[#EF4444] px-4 py-2 text-xs font-semibold text-white hover:bg-[#DC2626] whitespace-nowrap shrink-0"
            >
              Open YouTube
            </button>
          </div>
        )}
      </StreamingRail>
      )}

      {/* 4b. Shorts Video Feed Rail (Separated from Gallery Photos) */}
      {isLibShown('shorts') && isHubSectionVisible('shorts') && (
      <StreamingRail
        title="Shorts & TikTok Feed"
        subtitle={`${shortsVideosOnly.length} vertical 9:16 videos${galleryPhotosOnly.length > 0 ? ` · ${galleryPhotosOnly.length} gallery photos in Gallery tab` : ''}`}
        actionLabel="Open Shorts"
        onAction={() => onNavigate('shorts')}
      >
        {shortsVideosOnly.length > 0
          ? shortsVideosOnly.slice(0, 14).map((item) => {
              const displayTitle = getCleanMediaTitle(item);
              return (
                <button
                  key={`short_${item.id}`}
                  type="button"
                  onClick={() => onNavigate('shorts')}
                  className="group w-36 shrink-0 text-left"
                >
                  <div className="relative aspect-[9/16] overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
                    <MediaArtwork
                      src={item.thumbUrl || item.artworkUrl}
                      alt={displayTitle}
                      kind="cinema"
                      aspectClass="aspect-[9/16]"
                      className="transition-transform duration-300 group-hover:scale-105"
                    />
                    <span className="absolute top-2 left-2 rounded bg-[#EC4899] px-1.5 py-0.5 text-[10px] font-bold text-white">
                      9:16 Short
                    </span>
                  </div>
                  <p className="mt-2 truncate text-xs font-medium text-[#F1F5F9]">{displayTitle}</p>
                </button>
              );
            })
          : renderEmptyShelf(
              'YouTube #Shorts, TikTok grabs & MediaGrabber Gallery',
              'Vertical 9:16 swipe feed & gallery viewer. Set a Gallery folder or grab Shorts/TikToks.',
              'shorts',
              '#EC4899'
            )}
      </StreamingRail>
      )}

      {/* 5. Music Rail (Grouped by Album & Release Type) */}
      {isLibShown('music') && isHubSectionVisible('music') && (
      <StreamingRail
        title="Music"
        subtitle={`${musicAlbums.length} releases · ${musicItems.length} tracks`}
        actionLabel="Open Music"
        onAction={() => onNavigate('music')}
      >
        {recentMusicAlbums.length > 0
          ? recentMusicAlbums.slice(0, 14).map(({ albumGroup }) => {
              const firstTrack = albumGroup.tracks[0];
              return (
                <div
                  key={`home_alb_${albumGroup.album}::${albumGroup.artist}`}
                  className="group relative w-44 shrink-0 text-left"
                >
                  <button
                    type="button"
                    onClick={() =>
                      onOpenMusicAlbum
                        ? onOpenMusicAlbum(albumGroup.album, albumGroup.artist)
                        : firstTrack && onPlayMusic(firstTrack)
                    }
                    className="w-full text-left"
                  >
                    <div className="relative overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
                      <MediaArtwork
                        src={albumGroup.artworkUrl || firstTrack?.artworkUrl}
                        alt={albumGroup.album}
                        kind="music"
                        aspectClass="aspect-square"
                        className="transition-transform duration-300 group-hover:scale-105"
                      />
                      {albumGroup.releaseType !== 'album' && (
                        <span className="absolute bottom-2 left-2 rounded bg-[#07090F]/85 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#67E8F9] backdrop-blur-sm">
                          {getReleaseTypeLabel(albumGroup.releaseType)}
                        </span>
                      )}
                    </div>
                    <p className="mt-2 truncate text-sm font-medium text-[#F1F5F9] group-hover:text-[#06B6D4]">
                      {albumGroup.album}
                    </p>
                    <p className="truncate text-xs text-[#94A3B8]">
                      {albumGroup.artist} · {albumGroup.tracks.length}{' '}
                      {albumGroup.tracks.length === 1 ? 'track' : 'tracks'}
                    </p>
                  </button>
                  {firstTrack && (
                    <button
                      type="button"
                      aria-label={`Play ${albumGroup.album}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onPlayMusic(firstTrack);
                      }}
                      className="absolute right-2.5 bottom-12 flex h-10 w-10 translate-y-2 items-center justify-center rounded-full bg-[#06B6D4] text-[#07090F] opacity-0 shadow-xl transition-all group-hover:translate-y-0 group-hover:opacity-100"
                    >
                      <Play size={16} fill="currentColor" />
                    </button>
                  )}
                </div>
              );
            })
          : renderEmptyShelf(
              '.flac, .mp3, .m4a, .opus, .ogg, .wav, .lrc',
              'No music tracks indexed yet. Supports lossless FLAC, album art, and synced .lrc lyrics.',
              'music',
              '#06B6D4'
            )}
      </StreamingRail>
      )}

      {/* 6. Comics Rail */}
      {isLibShown('comics') && isHubSectionVisible('comics') && (
      <StreamingRail
        title="Comics"
        actionLabel="All Comics"
        onAction={() => onNavigate('comics')}
      >
        {comics.length > 0
          ? comics.slice(0, 14).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onOpenBook(item)}
                className="group w-40 shrink-0 text-left"
              >
                <div className="relative overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622] transition-transform duration-200 group-hover:-translate-y-1">
                  <MediaArtwork
                    src={item.artworkUrl}
                    alt={item.title}
                    kind="book"
                    aspectClass="aspect-[2/3]"
                  />
                  <div className="absolute right-2 bottom-2 flex h-9 w-9 items-center justify-center rounded-full bg-[#A855F7] text-white opacity-0 shadow-lg transition-opacity group-hover:opacity-100">
                    <Layers size={15} />
                  </div>
                </div>
                <p className="mt-2 line-clamp-1 text-sm font-medium text-[#F1F5F9]">
                  {item.title}
                </p>
                <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                  {item.extension.replace('.', '').toUpperCase()} · {formatBytes(item.sizeBytes)}
                </p>
              </button>
            ))
          : renderEmptyShelf(
              '.cbz, .cbr comic archives',
              'No comics loaded yet. Open local .cbz archives or sync your MediaGrabber Books folder.',
              'comics',
              '#A855F7'
            )}
      </StreamingRail>
      )}

      {/* 7. Books & Audiobooks Rail */}
      {isLibShown('books') && isHubSectionVisible('books') && (
      <StreamingRail
        title="Books & Audiobooks"
        actionLabel="All Books"
        onAction={() => onNavigate('books')}
      >
        {booksAndAudio.length > 0
          ? booksAndAudio.slice(0, 14).map((item) => {
              const isAudio =
                item.kind === 'audiobook' || item.extension.toLowerCase() === '.m4b';
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => (isAudio ? onPlayAudiobook(item) : onOpenBook(item))}
                  className="group w-40 shrink-0 text-left"
                >
                  <div className="relative overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622] transition-transform duration-200 group-hover:-translate-y-1">
                    <MediaArtwork
                      src={item.artworkUrl}
                      alt={item.title}
                      kind={isAudio ? 'audiobook' : 'book'}
                      aspectClass={isAudio ? 'aspect-square' : 'aspect-[2/3]'}
                    />
                    <div className="absolute right-2 bottom-2 flex h-9 w-9 items-center justify-center rounded-full bg-[#8B5CF6] text-white opacity-0 shadow-lg transition-opacity group-hover:opacity-100">
                      {isAudio ? <Headphones size={15} /> : <BookOpen size={15} />}
                    </div>
                  </div>
                  <p className="mt-2 line-clamp-1 text-sm font-medium text-[#F1F5F9]">
                    {item.title}
                  </p>
                  <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                    {item.extension.replace('.', '').toUpperCase()} · {formatBytes(item.sizeBytes)}
                  </p>
                </button>
              );
            })
          : renderEmptyShelf(
              '.epub, .pdf, .mobi, .azw3, .m4b audiobooks',
              'No e-books or audiobooks loaded yet. Includes built-in EPUB reader, PDF viewer, and M4B audio.',
              'books',
              '#8B5CF6'
            )}
      </StreamingRail>
      )}

      {/* 8. Live Radio Rail */}
      {isLibShown('radio') && isHubSectionVisible('radio') && (
      <StreamingRail
        title="Live Radio"
        subtitle="Dynamic ICY track art & CarPlay MediaSession sync"
        actionLabel="Open Radio"
        onAction={() => onNavigate('radio')}
      >
        {radioStations.map((station) => (
          <button
            key={station.id}
            type="button"
            onClick={() => onPlayRadio(station)}
            className="group w-44 shrink-0 text-left"
          >
            <div className="relative overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
              <MediaArtwork
                src={station.favicon}
                alt={station.name}
                kind="radio"
                aspectClass="aspect-square"
                className="transition-transform duration-300 group-hover:scale-105"
              />
              <div className="absolute right-2.5 bottom-2.5 flex h-10 w-10 translate-y-2 items-center justify-center rounded-full bg-[#F59E0B] text-[#07090F] opacity-0 shadow-xl transition-all group-hover:translate-y-0 group-hover:opacity-100">
                <Play size={16} fill="currentColor" />
              </div>
            </div>
            <p className="mt-2 truncate text-sm font-medium text-[#F1F5F9]">{station.name}</p>
            <p className="truncate text-xs text-[#94A3B8]">{station.tags || 'Live Radio'}</p>
          </button>
        ))}
      </StreamingRail>
      )}

      {/* 9. Custom User-Defined Library Shelves */}
      {customLibraries
        .filter((c) => c.visible && c.items.length > 0)
        .map(({ config, items }) => {
          const isSquare = config.kind === 'music' || config.kind === 'audiobooks';
          const isLandscape = config.kind === 'youtube';
          const aspectClass = isSquare
            ? 'aspect-square'
            : isLandscape
              ? 'aspect-video'
              : 'aspect-[2/3]';
          const widthClass = isLandscape ? 'w-64' : 'w-44';
          return (
            <StreamingRail
              key={`custom_rail_${config.id}`}
              title={config.name}
              subtitle={`${items.length} ${items.length === 1 ? 'item' : 'items'}`}
              actionLabel={`Open ${config.name}`}
              onAction={() => onNavigate(`custom:${config.id}`)}
            >
              {items.slice(0, 14).map((item) => {
                const displayTitle = getCleanMediaTitle(item);
                const cardImg = isLandscape
                  ? item.thumbUrl || item.backdropUrl || item.artworkUrl
                  : item.artworkUrl || item.thumbUrl;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => openMediaItem(item)}
                    className={`group ${widthClass} shrink-0 text-left`}
                  >
                    <div className="relative overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
                      <MediaArtwork
                        src={cardImg}
                        alt={displayTitle}
                        kind={item.kind}
                        aspectClass={aspectClass}
                        className="transition-transform duration-300 group-hover:scale-105"
                      />
                    </div>
                    <p className="mt-2 truncate text-sm font-medium text-[#F1F5F9] group-hover:text-white">
                      {displayTitle}
                    </p>
                    <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                      {[item.artist, item.year ? String(item.year) : null, formatBytes(item.sizeBytes)]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </button>
                );
              })}
            </StreamingRail>
          );
        })}
    </div>
  );
});
