import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Database,
  Disc3,
  Download,
  FileText,
  FolderOpen,
  Heart,
  Info,
  ListMusic,
  ListPlus,
  Maximize2,
  Music2,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Shuffle,
  SkipForward,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { parseBlob } from 'music-metadata';
import { LrcLine, MediaCollection, MediaItem, MusicReleaseType, MusicSmartRule } from '../types/omnigrid';
import {
  AlbumGroup,
  compareLibraryTracksByMetadata,
  extractReleaseMetadataFromTags,
  findMatchingAlbumForTrack,
  formatBytes,
  formatDuration,
  getParentFolder,
  getReleaseBucket,
  getReleaseTypeLabel,
  groupMusicByAlbum,
  MusicReleaseBucket,
  normalizeAlbumTitleForMatch,
  parseLrc,
  stripExtension,
} from '../utils/format';
import {
  AutoMixCollection,
  buildAutoMusicMixes,
  evaluateMusicSmartRule,
} from '../utils/musicMixes';
import { AudioVisualizerCanvas } from './AudioVisualizerCanvas';
import { MediaArtwork } from './MediaArtwork';
import { RadioView } from './RadioView';

export type MusicTabId =
  | 'albums'
  | 'artists'
  | 'tracks'
  | 'favorites'
  | 'playlists'
  | 'suggestions'
  | 'lyrics'
  | 'radio';

interface MusicViewProps {
  titleOverride?: string;
  tracks: MediaItem[];
  activeTrack: MediaItem | null;
  isPlaying: boolean;
  currentTime?: number;
  getAudioElement?: () => HTMLAudioElement | null;
  lyricsText: string | null;
  isRefreshingMetadata?: boolean;
  isFetchingLyrics?: boolean;
  requestedAlbumKey?: { album: string; artist: string } | null;
  requestedTab?: MusicTabId | null;
  favoriteIds?: string[];
  playlists?: MediaCollection[];
  radioProps?: React.ComponentProps<typeof RadioView>;
  analyserRef?: React.RefObject<AnalyserNode | null>;
  crossfadeSec?: number;
  onChangeCrossfadeSec?: (sec: number) => void;
  musicPlaybackRate?: number;
  onChangeMusicPlaybackRate?: (rate: number) => void;
  onToggleFavorite?: (track: MediaItem) => void;
  onSavePlaylist?: (payload: Partial<MediaCollection> & { name: string }) => Promise<void>;
  onDeletePlaylist?: (id: string) => Promise<void>;
  onAddToPlaylist?: (playlistId: string, itemId: string) => Promise<void>;
  onClearRequestedAlbum?: () => void;
  onClearRequestedTab?: () => void;
  onOpenFullPlayer?: () => void;
  onPlayTrack: (track: MediaItem, queue: MediaItem[]) => void;
  onPlayNext?: (track: MediaItem) => void;
  onAddToQueue?: (track: MediaItem) => void;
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

const RELEASE_OVERRIDES_STORAGE_KEY = 'omnigrid_release_type_overrides_v1';

interface InspectedTrackReleaseInfo {
  id: string;
  title: string;
  trackNumber?: number;
  trackTotal?: number;
  discNumber?: number;
  discTotal?: number;
  releaseType?: MusicReleaseType;
  releaseTypesRaw: string[];
  releaseStatus?: string;
  isCompilation: boolean;
  releaseTypeSource?: 'tag' | 'inferred';
  container?: string;
  codec?: string;
  tagTypes: string[];
  nativeReleaseTags: Array<{ format: string; id: string; value: string }>;
  error?: string;
}

function getReleaseBadgeStyle(type: MusicReleaseType): string {
  switch (type) {
    case 'single':
      return 'border-amber-400/40 bg-amber-500/15 text-amber-300';
    case 'ep':
      return 'border-violet-400/40 bg-violet-500/15 text-violet-300';
    case 'compilation':
      return 'border-sky-400/40 bg-sky-500/15 text-sky-300';
    case 'live':
      return 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300';
    case 'soundtrack':
      return 'border-pink-400/40 bg-pink-500/15 text-pink-300';
    case 'remix':
      return 'border-fuchsia-400/40 bg-fuchsia-500/15 text-fuchsia-300';
    case 'other':
      return 'border-slate-400/40 bg-slate-500/15 text-slate-300';
    default:
      return 'border-[#06B6D4]/40 bg-[#06B6D4]/15 text-[#67E8F9]';
  }
}

export const MusicView: React.FC<MusicViewProps> = React.memo(({
  titleOverride,
  tracks,
  activeTrack,
  isPlaying,
  currentTime = 0,
  getAudioElement,
  lyricsText,
  isRefreshingMetadata = false,
  isFetchingLyrics = false,
  requestedAlbumKey = null,
  requestedTab = null,
  favoriteIds = [],
  playlists = [],
  radioProps,
  analyserRef,
  crossfadeSec = 2,
  onChangeCrossfadeSec,
  musicPlaybackRate = 1,
  onChangeMusicPlaybackRate,
  onToggleFavorite,
  onSavePlaylist,
  onDeletePlaylist,
  onAddToPlaylist,
  onClearRequestedAlbum,
  onClearRequestedTab,
  onOpenFullPlayer,
  onPlayTrack,
  onPlayNext,
  onAddToQueue,
  onTogglePlay,
  onSeekTo,
  onAttachLocalLyrics,
  onFetchLyrics,
  onOpenLocalFiles,
  onRefreshMetadata,
  onOpenArtist,
}) => {
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [tab, setTab] = useState<MusicTabId>('albums');
  const [liveAudioTime, setLiveAudioTime] = useState(currentTime);
  const [albumSort, setAlbumSort] = useState<'title' | 'year-desc' | 'year-asc' | 'artist' | 'recent'>('title');
  const [releaseFilter, setReleaseFilter] = useState<'all' | MusicReleaseBucket>('all');
  const [trackEraFilter, setTrackEraFilter] = useState<'all' | '2020s' | '2010s' | '2000s' | '1990s' | 'classic'>('all');
  const [trackSaveFeedback, setTrackSaveFeedback] = useState<string | null>(null);
  const [albumVisibleLimit, setAlbumVisibleLimit] = useState(60);
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({});
  const [artistVisibleLimit, setArtistVisibleLimit] = useState(72);
  const [inspectorVisibleLimit, setInspectorVisibleLimit] = useState(120);
  const [showReleaseInspectorModal, setShowReleaseInspectorModal] = useState(false);
  const [showAlbumMetaPanel, setShowAlbumMetaPanel] = useState(false);
  const [releaseOverrides, setReleaseOverrides] = useState<Record<string, MusicReleaseType>>(() => {
    try {
      const raw = localStorage.getItem(RELEASE_OVERRIDES_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  });
  const [liveReleaseScanByTrackId, setLiveReleaseScanByTrackId] = useState<
    Record<string, InspectedTrackReleaseInfo>
  >({});
  const [isInspectingRelease, setIsInspectingRelease] = useState(false);
  const [selectedAlbumKey, setSelectedAlbumKey] = useState<string | null>(null);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);
  const [selectedAutoMixId, setSelectedAutoMixId] = useState<string | null>(null);
  const [mixKindFilter, setMixKindFilter] = useState<'all' | 'mood' | 'decade' | 'genre'>('all');
  const [showSmartBuilder, setShowSmartBuilder] = useState(false);
  const [smartName, setSmartName] = useState('');
  const [smartGenres, setSmartGenres] = useState<string[]>([]);
  const [smartDecades, setSmartDecades] = useState<number[]>([]);
  const [smartReleaseTypes, setSmartReleaseTypes] = useState<MusicReleaseType[]>([]);
  const [smartFavoritesOnly, setSmartFavoritesOnly] = useState(false);
  const [smartSortBy, setSmartSortBy] = useState<MusicSmartRule['sortBy']>('recent');
  const [smartLimit, setSmartLimit] = useState<number>(50);
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [playlistStatus, setPlaylistStatus] = useState<string | null>(null);
  const [albumQueueNotice, setAlbumQueueNotice] = useState<string | null>(null);
  const [lyricsAutoScroll, setLyricsAutoScroll] = useState(true);
  const lyricRowRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const lrcInputRef = useRef<HTMLInputElement | null>(null);
  const m3uInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!requestedTab) return;
    setTab(requestedTab);
    if (requestedTab !== 'albums') setSelectedAlbumKey(null);
    onClearRequestedTab?.();
  }, [requestedTab, onClearRequestedTab]);

  useEffect(() => {
    if (tab !== 'lyrics') return;
    const el = getAudioElement?.();
    if (!el) {
      setLiveAudioTime(currentTime);
      return;
    }
    setLiveAudioTime(el.currentTime || 0);
    const onTime = () => setLiveAudioTime(el.currentTime || 0);
    el.addEventListener('timeupdate', onTime);
    return () => {
      el.removeEventListener('timeupdate', onTime);
    };
  }, [tab, getAudioElement, currentTime, activeTrack?.id]);

  useEffect(() => {
    setAlbumVisibleLimit(60);
    setExpandedSections({});
  }, [releaseFilter, deferredSearch, albumSort]);

  const persistReleaseOverride = useCallback((albumKeyLower: string, nextType: MusicReleaseType | 'auto') => {
    setReleaseOverrides((prev) => {
      const next = { ...prev };
      if (nextType === 'auto') {
        delete next[albumKeyLower];
      } else {
        next[albumKeyLower] = nextType;
      }
      try {
        localStorage.setItem(RELEASE_OVERRIDES_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  const playShuffledList = (list: MediaItem[]) => {
    if (list.length === 0) return;
    const copy = [...list];
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    onPlayTrack(copy[0], copy);
  };

  const sortedTracks = useMemo(() => [...tracks].sort(compareLibraryTracksByMetadata), [tracks]);

  const filteredTracks = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return sortedTracks.filter((t) => {
      if (trackEraFilter !== 'all') {
        const y = Number(t.year) || 0;
        if (trackEraFilter === '2020s' && y < 2020) return false;
        if (trackEraFilter === '2010s' && (y < 2010 || y >= 2020)) return false;
        if (trackEraFilter === '2000s' && (y < 2000 || y >= 2010)) return false;
        if (trackEraFilter === '1990s' && (y < 1990 || y >= 2000)) return false;
        if (trackEraFilter === 'classic' && (y === 0 || y >= 1990)) return false;
      }
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        (t.artist || '').toLowerCase().includes(q) ||
        (t.albumArtist || '').toLowerCase().includes(q) ||
        (t.album || '').toLowerCase().includes(q) ||
        (t.genres || []).some((g) => g.toLowerCase().includes(q))
      );
    });
  }, [sortedTracks, deferredSearch, trackEraFilter]);

  const applyOverridesAndLiveMeta = useCallback(
    (groups: AlbumGroup[]): (AlbumGroup & { releaseBucket: MusicReleaseBucket; isOverridden: boolean })[] => {
      return groups.map((g) => {
        const overrideKey = `${g.album.toLowerCase()}::${g.artist.toLowerCase()}`;
        const overrideType = releaseOverrides[overrideKey];

        // Incorporate any live-scanned track release metadata if user inspected this release
        const liveScanned = g.tracks
          .map((t) => liveReleaseScanByTrackId[t.id])
          .filter((info): info is InspectedTrackReleaseInfo => Boolean(info && !info.error));

        let releaseType = g.releaseType;
        let releaseTypesRaw = g.releaseTypesRaw;
        let releaseStatus = g.releaseStatus;
        let isCompilation = g.isCompilation;
        let releaseTypeSource = g.releaseTypeSource;
        let releaseReason = g.releaseReason;
        let trackTotal = g.trackTotal;
        let discTotal = g.discTotal;

        if (liveScanned.length > 0) {
          const tagged = liveScanned.find((l) => l.releaseTypeSource === 'tag' && l.releaseType);
          const firstRaw = Array.from(new Set(liveScanned.flatMap((l) => l.releaseTypesRaw || [])));
          if (firstRaw.length > 0) releaseTypesRaw = firstRaw;
          const firstStatus = liveScanned.find((l) => l.releaseStatus)?.releaseStatus;
          if (firstStatus) releaseStatus = firstStatus;
          if (liveScanned.some((l) => l.isCompilation)) isCompilation = true;
          const maxTT = Math.max(trackTotal || 0, ...liveScanned.map((l) => l.trackTotal || 0));
          if (maxTT > 0) trackTotal = maxTT;
          const maxDT = Math.max(discTotal || 0, ...liveScanned.map((l) => l.discTotal || 0));
          if (maxDT > 0) discTotal = maxDT;
          if (tagged?.releaseType) {
            releaseType = tagged.releaseType;
            releaseTypeSource = 'tag';
            releaseReason =
              firstRaw.length > 0
                ? `Live file tag: ${firstRaw.join(', ')}`
                : `Live file tag: ${getReleaseTypeLabel(tagged.releaseType)}`;
          }
        }

        if (overrideType) {
          releaseType = overrideType;
          releaseReason = `Manual override: ${getReleaseTypeLabel(overrideType)}`;
        }

        return {
          ...g,
          releaseType,
          releaseTypesRaw,
          releaseStatus,
          isCompilation,
          releaseTypeSource,
          releaseReason,
          trackTotal,
          discTotal,
          releaseBucket: getReleaseBucket(releaseType),
          isOverridden: Boolean(overrideType),
        };
      });
    },
    [releaseOverrides, liveReleaseScanByTrackId]
  );

  const baseAllAlbums = useMemo(() => groupMusicByAlbum(tracks), [tracks]);
  const allAlbums = useMemo(
    () => applyOverridesAndLiveMeta(baseAllAlbums),
    [baseAllAlbums, applyOverridesAndLiveMeta]
  );

  const sortedFilteredGroups = useMemo(() => {
    const grouped = deferredSearch.trim()
      ? applyOverridesAndLiveMeta(groupMusicByAlbum(filteredTracks))
      : allAlbums;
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
  }, [deferredSearch, filteredTracks, allAlbums, albumSort, applyOverridesAndLiveMeta]);

  const releaseBucketCounts = useMemo(() => {
    const counts = { all: sortedFilteredGroups.length, album: 0, single: 0, ep: 0, other: 0 };
    for (const g of sortedFilteredGroups) {
      counts[g.releaseBucket] += 1;
    }
    return counts;
  }, [sortedFilteredGroups]);

  const albums = useMemo(() => {
    if (releaseFilter === 'all') return sortedFilteredGroups;
    return sortedFilteredGroups.filter((g) => g.releaseBucket === releaseFilter);
  }, [sortedFilteredGroups, releaseFilter]);

  const separatedReleaseSections = useMemo(() => {
    if (releaseFilter !== 'all') return [];
    const defs: Array<{ bucket: MusicReleaseBucket; title: string; subtitle: string }> = [
      { bucket: 'album', title: 'Albums', subtitle: 'Studio LPs and full-length releases' },
      { bucket: 'single', title: 'Singles', subtitle: 'Standalone tracks and 1–2 track single releases' },
      { bucket: 'ep', title: 'EPs', subtitle: 'Extended plays (3–6 tracks)' },
      { bucket: 'other', title: 'Compilations, Live & Other Releases', subtitle: 'Greatest hits, live recordings, soundtracks, and remixes' },
    ];
    return defs
      .map((def) => ({
        ...def,
        items: sortedFilteredGroups.filter((g) => g.releaseBucket === def.bucket),
      }))
      .filter((sec) => sec.items.length > 0);
  }, [sortedFilteredGroups, releaseFilter]);

  const allReleaseCounts = useMemo(() => {
    const counts = { all: allAlbums.length, album: 0, single: 0, ep: 0, other: 0 };
    for (const g of allAlbums) {
      counts[g.releaseBucket] += 1;
    }
    return counts;
  }, [allAlbums]);

  const albumArtworkByTrackId = useMemo(() => {
    const map = new Map<string, string>();
    for (const alb of allAlbums) {
      const cover = alb.artworkUrl || alb.tracks.find((t) => Boolean(t.artworkUrl))?.artworkUrl;
      if (!cover) continue;
      for (const tr of alb.tracks) {
        map.set(tr.id, cover);
      }
    }
    return map;
  }, [allAlbums]);

  // Navigate cleanly to an album page when requested externally (e.g., from Full Player, Dock, or Home)
  useEffect(() => {
    if (!requestedAlbumKey) return;
    const reqAlbumLower = (
      normalizeAlbumTitleForMatch(requestedAlbumKey.album) || requestedAlbumKey.album
    ).toLowerCase();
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
    const keyLower = selectedAlbumKey.toLowerCase();
    const albumPart = keyLower.split('::')[0] || '';
    return (
      albums.find((a) => `${a.album.toLowerCase()}::${a.artist.toLowerCase()}` === keyLower) ||
      allAlbums.find((a) => `${a.album.toLowerCase()}::${a.artist.toLowerCase()}` === keyLower) ||
      allAlbums.find((a) => a.album.toLowerCase() === albumPart) ||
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

  const autoMixes = useMemo<AutoMixCollection[]>(
    () => buildAutoMusicMixes(tracks, favoriteIds),
    [tracks, favoriteIds]
  );

  const visibleAutoMixes = useMemo(
    () => (mixKindFilter === 'all' ? autoMixes : autoMixes.filter((m) => m.kind === mixKindFilter)),
    [autoMixes, mixKindFilter]
  );

  const availableSmartGenres = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of tracks) {
      for (const g of t.genres || []) {
        const clean = g.trim();
        if (!clean) continue;
        counts.set(clean, (counts.get(clean) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 14)
      .map(([name]) => name);
  }, [tracks]);

  const availableSmartDecades = useMemo(() => {
    const set = new Set<number>();
    for (const t of tracks) {
      const m = String(t.year || '').match(/\b(19\d{2}|20\d{2})\b/);
      if (m) set.add(Math.floor(Number(m[1]) / 10) * 10);
    }
    return Array.from(set).sort((a, b) => b - a);
  }, [tracks]);

  const draftSmartRule = useMemo<MusicSmartRule>(
    () => ({
      genres: smartGenres.length > 0 ? smartGenres : undefined,
      decades: smartDecades.length > 0 ? smartDecades : undefined,
      releaseTypes: smartReleaseTypes.length > 0 ? smartReleaseTypes : undefined,
      favoritesOnly: smartFavoritesOnly || undefined,
      sortBy: smartSortBy,
      limit: smartLimit,
    }),
    [smartGenres, smartDecades, smartReleaseTypes, smartFavoritesOnly, smartSortBy, smartLimit]
  );

  const draftSmartMatches = useMemo(
    () => (showSmartBuilder ? evaluateMusicSmartRule(tracks, draftSmartRule, favoriteIds) : []),
    [showSmartBuilder, tracks, draftSmartRule, favoriteIds]
  );

  const parsedLyrics = useMemo<LrcLine[]>(() => {
    if (!lyricsText) return [];
    return parseLrc(lyricsText);
  }, [lyricsText]);

  const activeLyricIdx = useMemo(() => {
    if (parsedLyrics.length === 0) return -1;
    let idx = -1;
    for (let i = 0; i < parsedLyrics.length; i += 1) {
      if (liveAudioTime >= parsedLyrics[i].timeSec) idx = i;
      else break;
    }
    return idx;
  }, [parsedLyrics, liveAudioTime]);

  useEffect(() => {
    if (tab !== 'lyrics' || !lyricsAutoScroll || activeLyricIdx < 0) return;
    const rowEl = lyricRowRefs.current.get(activeLyricIdx);
    rowEl?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [tab, lyricsAutoScroll, activeLyricIdx]);

  const favoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);
  const favoriteTracks = useMemo(
    () => filteredTracks.filter((t) => favoriteSet.has(t.id)),
    [filteredTracks, favoriteSet]
  );

  const trackById = useMemo(() => new Map(tracks.map((t) => [t.id, t])), [tracks]);
  const musicPlaylists = useMemo(() => {
    return playlists
      .filter((p) => p.kind === 'manual' || Boolean(p.musicRules))
      .map((pl) => ({
        ...pl,
        resolvedTracks:
          pl.kind === 'smart' && pl.musicRules
            ? evaluateMusicSmartRule(tracks, pl.musicRules, favoriteIds)
            : (pl.itemIds || [])
                .map((id) => trackById.get(id))
                .filter((t): t is MediaItem => Boolean(t)),
      }))
      .filter(
        (pl) =>
          Boolean(pl.musicRules) ||
          pl.resolvedTracks.length > 0 ||
          (pl.itemIds?.length || 0) === 0 ||
          pl.description?.toLowerCase().includes('music') ||
          pl.description?.toLowerCase().includes('m3u')
      );
  }, [playlists, trackById, tracks, favoriteIds]);

  const selectedAutoMix = useMemo(
    () => autoMixes.find((m) => m.id === selectedAutoMixId) || null,
    [autoMixes, selectedAutoMixId]
  );

  const activePlaylist = useMemo(
    () =>
      musicPlaylists.find((p) => p.id === selectedPlaylistId) || musicPlaylists[0] || null,
    [musicPlaylists, selectedPlaylistId]
  );

  const handleImportM3u = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !onSavePlaylist) return;
    try {
      const content = await file.text();
      const lines = content
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => Boolean(l));

      const matchedIds: string[] = [];
      const seen = new Set<string>();
      const trackEntries = tracks.map((t) => ({
        id: t.id,
        relLower: (t.relativePath || '').replace(/\\/g, '/').toLowerCase(),
        fileLower: (t.filename || '').toLowerCase(),
        baseLower: stripExtension(t.filename || '').toLowerCase(),
        titleLower: (t.title || '').toLowerCase(),
      }));

      let lastExtInfTitle = '';
      for (const line of lines) {
        if (line.startsWith('#EXTINF')) {
          const commaIdx = line.indexOf(',');
          lastExtInfTitle = commaIdx >= 0 ? line.slice(commaIdx + 1).trim().toLowerCase() : '';
          continue;
        }
        if (line.startsWith('#')) continue;
        const cleanPath = line.replace(/\\/g, '/').toLowerCase();
        const fileNamePart = cleanPath.split('/').pop() || cleanPath;
        const basePart = stripExtension(fileNamePart);

        const match =
          trackEntries.find((te) => te.relLower && (te.relLower === cleanPath || cleanPath.endsWith(`/${te.relLower}`) || te.relLower.endsWith(`/${fileNamePart}`))) ||
          trackEntries.find((te) => te.fileLower === fileNamePart) ||
          trackEntries.find((te) => te.baseLower === basePart) ||
          (lastExtInfTitle
            ? trackEntries.find(
                (te) =>
                  te.titleLower === lastExtInfTitle ||
                  (lastExtInfTitle.includes(' - ') &&
                    te.titleLower === lastExtInfTitle.split(' - ').slice(1).join(' - ').trim())
              )
            : undefined);

        lastExtInfTitle = '';
        if (match && !seen.has(match.id)) {
          seen.add(match.id);
          matchedIds.push(match.id);
        }
      }

      const basePlaylistName = stripExtension(file.name) || 'Imported Playlist';
      await onSavePlaylist({
        name: basePlaylistName,
        description: `Imported Music M3U (${matchedIds.length} matched tracks)`,
        kind: 'manual',
        itemIds: matchedIds,
      });
      setPlaylistStatus(
        matchedIds.length > 0
          ? `Imported "${basePlaylistName}" with ${matchedIds.length} matched tracks.`
          : `Created "${basePlaylistName}" (0 matching local tracks found for M3U paths).`
      );
    } catch (err) {
      setPlaylistStatus(err instanceof Error ? err.message : 'Failed to parse M3U playlist.');
    } finally {
      if (m3uInputRef.current) m3uInputRef.current.value = '';
    }
  };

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

  const inspectReleaseTracks = useCallback(async (albumTracks: MediaItem[]) => {
    if (albumTracks.length === 0) return;
    setIsInspectingRelease(true);
    try {
      const sample = albumTracks.slice(0, 20);
      const nextEntries: Record<string, InspectedTrackReleaseInfo> = {};
      await Promise.all(
        sample.map(async (track) => {
          if (track.isLocal && track.localFile) {
            try {
              const meta = await parseBlob(track.localFile, { skipCovers: true });
              const extracted = extractReleaseMetadataFromTags(meta, {
                album: track.album,
                albumArtist: track.albumArtist,
                relativePath: track.relativePath,
                trackNumber: track.trackNumber,
                trackTotal: track.trackTotal,
              });
              const nativeReleaseTags: Array<{ format: string; id: string; value: string }> = [];
              if (meta.native && typeof meta.native === 'object') {
                for (const [format, tagList] of Object.entries(meta.native)) {
                  if (!Array.isArray(tagList)) continue;
                  for (const tag of tagList) {
                    const id = String(tag?.id || '');
                    if (/release.?type|release.?status|musicbrainz|tcmp|cpil|compilation|album.?type/i.test(id)) {
                      nativeReleaseTags.push({
                        format,
                        id,
                        value:
                          typeof tag.value === 'string' || typeof tag.value === 'number' || typeof tag.value === 'boolean'
                            ? String(tag.value)
                            : JSON.stringify(tag.value),
                      });
                    }
                  }
                }
              }
              nextEntries[track.id] = {
                id: track.id,
                title: track.title,
                trackNumber: meta.common.trackNumber || track.trackNumber,
                trackTotal: meta.common.trackTotal || track.trackTotal,
                discNumber: meta.common.discNumber || track.discNumber,
                discTotal: meta.common.discTotal || track.discTotal,
                releaseType: extracted.releaseType || track.releaseType,
                releaseTypesRaw: extracted.releaseTypesRaw || track.releaseTypesRaw || [],
                releaseStatus: extracted.releaseStatus || track.releaseStatus,
                isCompilation: Boolean(extracted.isCompilation || track.isCompilation),
                releaseTypeSource: extracted.releaseTypeSource || track.releaseTypeSource,
                container: meta.format.container,
                codec: meta.format.codec,
                tagTypes: meta.format.tagTypes || [],
                nativeReleaseTags,
              };
            } catch (err) {
              nextEntries[track.id] = {
                id: track.id,
                title: track.title,
                releaseTypesRaw: track.releaseTypesRaw || [],
                isCompilation: Boolean(track.isCompilation),
                tagTypes: [],
                nativeReleaseTags: [],
                error: err instanceof Error ? err.message : 'Unable to parse local audio tags',
              };
            }
          } else {
            try {
              const resp = await fetch(`/api/server/music/release-metadata?id=${encodeURIComponent(track.id)}`);
              const data = (await resp.json()) as Partial<InspectedTrackReleaseInfo> & { ok?: boolean; error?: string };
              if (!resp.ok || !data.ok) {
                nextEntries[track.id] = {
                  id: track.id,
                  title: track.title,
                  releaseTypesRaw: track.releaseTypesRaw || [],
                  isCompilation: Boolean(track.isCompilation),
                  tagTypes: [],
                  nativeReleaseTags: [],
                  error: data.error || 'Unable to inspect server audio tags',
                };
              } else {
                nextEntries[track.id] = {
                  id: track.id,
                  title: data.title || track.title,
                  trackNumber: data.trackNumber,
                  trackTotal: data.trackTotal,
                  discNumber: data.discNumber,
                  discTotal: data.discTotal,
                  releaseType: data.releaseType,
                  releaseTypesRaw: data.releaseTypesRaw || [],
                  releaseStatus: data.releaseStatus,
                  isCompilation: Boolean(data.isCompilation),
                  releaseTypeSource: data.releaseTypeSource,
                  container: data.container,
                  codec: data.codec,
                  tagTypes: data.tagTypes || [],
                  nativeReleaseTags: data.nativeReleaseTags || [],
                };
              }
            } catch (err) {
              nextEntries[track.id] = {
                id: track.id,
                title: track.title,
                releaseTypesRaw: track.releaseTypesRaw || [],
                isCompilation: Boolean(track.isCompilation),
                tagTypes: [],
                nativeReleaseTags: [],
                error: err instanceof Error ? err.message : 'Network error inspecting track tags',
              };
            }
          }
        })
      );
      setLiveReleaseScanByTrackId((prev) => ({ ...prev, ...nextEntries }));
    } finally {
      setIsInspectingRelease(false);
    }
  }, []);

  const selectedAlbumYear = selectedAlbum?.tracks.find((t) => t.year)?.year;
  const selectedAlbumGenre = selectedAlbum?.tracks.find((t) => t.genres?.length)?.genres?.[0];

  const renderReleaseCard = (album: AlbumGroup & { releaseBucket: MusicReleaseBucket; isOverridden: boolean }) => {
    const key = `${album.album}::${album.artist}`;
    const showBadge = album.releaseType !== 'album' || releaseFilter === 'all';
    return (
      <div key={key} className="group relative text-left">
        <button
          type="button"
          onClick={() => {
            setSelectedAlbumKey(key);
            setShowAlbumMetaPanel(false);
          }}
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
            {showBadge && (
              <span
                className={`absolute bottom-2 left-2 rounded-md border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider backdrop-blur-md ${getReleaseBadgeStyle(
                  album.releaseType
                )}`}
              >
                {getReleaseTypeLabel(album.releaseType)}
              </span>
            )}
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
  };

  return (
    <div className="space-y-6 pb-10">
      {/* Header & Controls */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F1F5F9]">
            {titleOverride || 'Music Studio'}
          </h1>
          <p className="text-xs text-[#94A3B8]">
            {[
              `${tracks.length} tracks`,
              `${allReleaseCounts.album} albums`,
              allReleaseCounts.single > 0 ? `${allReleaseCounts.single} singles` : null,
              allReleaseCounts.ep > 0 ? `${allReleaseCounts.ep} EPs` : null,
              allReleaseCounts.other > 0 ? `${allReleaseCounts.other} other releases` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {filteredTracks.length > 1 && (
            <button
              type="button"
              onClick={() => playShuffledList(filteredTracks)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#06B6D4] px-3 text-xs font-semibold text-[#07090F] hover:bg-[#22D3EE] whitespace-nowrap shrink-0"
            >
              <Shuffle size={13} />
              Shuffle All
            </button>
          )}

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

          <div className="relative w-full sm:w-56">
            <Search
              size={15}
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[#94A3B8]"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter tracks, artists, albums..."
              className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#111622] pr-3 pl-9 text-sm text-[#F1F5F9] placeholder:text-[#94A3B8]/60"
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

          <div className="flex max-w-full items-center gap-1 overflow-x-auto no-scrollbar rounded-lg border border-[#1E293B] bg-[#111622] p-1 sm:flex-wrap">
            {([
              { id: 'albums', label: 'Albums' },
              { id: 'artists', label: 'Artists' },
              { id: 'tracks', label: 'Tracks' },
              { id: 'favorites', label: `Favorites${favoriteTracks.length ? ` (${favoriteTracks.length})` : ''}` },
              { id: 'playlists', label: `Playlists${musicPlaylists.length ? ` (${musicPlaylists.length})` : ''}` },
              { id: 'suggestions', label: 'Suggestions' },
              { id: 'lyrics', label: 'Lyrics' },
              ...(radioProps
                ? [
                    {
                      id: 'radio' as const,
                      label: `Live Radio${radioProps.stations.length ? ` (${radioProps.stations.length})` : ''}`,
                    },
                  ]
                : []),
            ] as const).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id);
                  if (t.id !== 'albums') setSelectedAlbumKey(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  tab === t.id
                    ? t.id === 'radio'
                      ? 'bg-[#F59E0B] font-semibold text-[#07090F]'
                      : 'bg-[#06B6D4] font-semibold text-[#07090F]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {t.id === 'radio' && <Radio size={12} />}
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Empty State */}
      {tracks.length === 0 && tab !== 'lyrics' && tab !== 'playlists' && tab !== 'radio' ? (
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
        <div className="space-y-6">
          {/* Release Type Filter Bar & Metadata Audit Trigger */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1E293B] bg-[#111622]/80 px-3.5 py-2.5">
            <div className="flex max-w-full items-center gap-1.5 overflow-x-auto no-scrollbar sm:flex-wrap">
              {([
                { id: 'all', label: `All Releases (${releaseBucketCounts.all})` },
                { id: 'album', label: `Albums (${releaseBucketCounts.album})` },
                { id: 'single', label: `Singles (${releaseBucketCounts.single})` },
                { id: 'ep', label: `EPs (${releaseBucketCounts.ep})` },
                { id: 'other', label: `Other Releases (${releaseBucketCounts.other})` },
              ] as const).map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setReleaseFilter(chip.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    releaseFilter === chip.id
                      ? 'bg-[#06B6D4] font-semibold text-[#07090F]'
                      : 'border border-[#1E293B] bg-[#0B0F18] text-[#94A3B8] hover:border-[#334155] hover:text-[#F1F5F9]'
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowReleaseInspectorModal((v) => !v)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                showReleaseInspectorModal
                  ? 'border-[#06B6D4] bg-[#06B6D4]/15 text-[#67E8F9]'
                  : 'border-[#1E293B] bg-[#0B0F18] text-[#CBD5E1] hover:border-[#06B6D4]/60 hover:text-white'
              }`}
            >
              <Tag size={13} />
              {showReleaseInspectorModal ? 'Hide Release Metadata Check' : 'Check Release Metadata'}
            </button>
          </div>

          {/* Expandable Release Metadata Audit Table */}
          {showReleaseInspectorModal && (
            <div className="space-y-3 rounded-2xl border border-[#1E293B] bg-[#0B111C] p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-sm font-bold text-white">
                    Release Type Metadata Inspector ({albums.length} shown)
                  </h2>
                  <p className="text-xs text-[#94A3B8]">
                    Inspect embedded <span className="font-mono-data text-[#CBD5E1]">RELEASETYPE</span> / MusicBrainz album tags, track totals, and compilation flags, or reclassify any release.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowReleaseInspectorModal(false)}
                  aria-label="Close release metadata inspector"
                  className="rounded-lg border border-[#1E293B] bg-[#111622] p-1.5 text-[#94A3B8] hover:text-white"
                >
                  <X size={14} />
                </button>
              </div>
              <div className="max-h-80 overflow-auto rounded-xl border border-[#1E293B] bg-[#07090F]">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 border-b border-[#1E293B] bg-[#111622] text-[#94A3B8]">
                    <tr>
                      <th className="px-3 py-2 font-medium">Release</th>
                      <th className="px-3 py-2 font-medium">Detected Type</th>
                      <th className="hidden px-3 py-2 font-medium md:table-cell">Source & Reason</th>
                      <th className="hidden px-3 py-2 font-medium lg:table-cell">Raw Tags</th>
                      <th className="px-3 py-2 text-right font-medium">Classification</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E293B]/60">
                    {albums.slice(0, inspectorVisibleLimit).map((alb) => {
                      const overrideKey = `${alb.album.toLowerCase()}::${alb.artist.toLowerCase()}`;
                      const currentOverride = releaseOverrides[overrideKey] || 'auto';
                      return (
                        <tr key={`audit_${overrideKey}`} className="hover:bg-white/[0.03]">
                          <td className="px-3 py-2">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedAlbumKey(`${alb.album}::${alb.artist}`);
                                setShowAlbumMetaPanel(true);
                              }}
                              className="text-left hover:text-[#06B6D4]"
                            >
                              <p className="font-semibold text-[#F1F5F9]">{alb.album}</p>
                              <p className="text-[11px] text-[#64748B]">
                                {alb.artist} · {alb.tracks.length}
                                {alb.trackTotal ? `/${alb.trackTotal}` : ''} tracks
                              </p>
                            </button>
                          </td>
                          <td className="px-3 py-2">
                            <span
                              className={`inline-flex rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase ${getReleaseBadgeStyle(
                                alb.releaseType
                              )}`}
                            >
                              {getReleaseTypeLabel(alb.releaseType)}
                            </span>
                          </td>
                          <td className="hidden px-3 py-2 text-[#94A3B8] md:table-cell">
                            <span
                              className={`mr-1.5 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                                alb.isOverridden
                                  ? 'bg-[#06B6D4]/20 text-[#67E8F9]'
                                  : alb.releaseTypeSource === 'tag'
                                    ? 'bg-emerald-500/15 text-emerald-300'
                                    : 'bg-slate-700/60 text-slate-300'
                              }`}
                            >
                              {alb.isOverridden ? 'Override' : alb.releaseTypeSource === 'tag' ? 'File Tag' : 'Inferred'}
                            </span>
                            <span>{alb.releaseReason}</span>
                          </td>
                          <td className="hidden px-3 py-2 font-mono-data text-[11px] text-[#94A3B8] lg:table-cell">
                            {alb.releaseTypesRaw.length > 0
                              ? alb.releaseTypesRaw.join(', ')
                              : alb.isCompilation
                                ? 'compilation=true'
                                : '—'}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <select
                              aria-label={`Set release type for ${alb.album}`}
                              value={currentOverride}
                              onChange={(e) =>
                                persistReleaseOverride(
                                  overrideKey,
                                  e.target.value as MusicReleaseType | 'auto'
                                )
                              }
                              className="h-7 rounded-md border border-[#1E293B] bg-[#111622] px-2 text-[11px] text-[#F1F5F9]"
                            >
                              <option value="auto">Auto</option>
                              <option value="album">Album</option>
                              <option value="single">Single</option>
                              <option value="ep">EP</option>
                              <option value="compilation">Compilation</option>
                              <option value="live">Live</option>
                              <option value="soundtrack">Soundtrack</option>
                              <option value="remix">Remix</option>
                              <option value="other">Other</option>
                            </select>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {albums.length > inspectorVisibleLimit && (
                <div className="flex items-center justify-between text-xs text-[#94A3B8]">
                  <span>Showing {inspectorVisibleLimit} of {albums.length} releases</span>
                  <button
                    type="button"
                    onClick={() => setInspectorVisibleLimit(albums.length)}
                    className="rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1 font-medium text-[#06B6D4] hover:border-[#06B6D4]"
                  >
                    Show All {albums.length}
                  </button>
                </div>
              )}
            </div>
          )}

          {albums.length === 0 ? (
            <div className="rounded-2xl border border-[#1E293B] bg-[#111622] px-6 py-12 text-center">
              <Disc3 size={26} className="mx-auto text-[#06B6D4]" />
              <p className="mt-3 text-sm font-semibold text-[#F1F5F9]">
                No releases match this filter
              </p>
              <p className="mt-1 text-xs text-[#94A3B8]">
                Switch back to All Releases or adjust your search query.
              </p>
            </div>
          ) : releaseFilter === 'all' && separatedReleaseSections.length > 1 ? (
            <div className="space-y-8">
              {separatedReleaseSections.map((section) => {
                const isExpanded = Boolean(expandedSections[section.bucket]);
                const sectionCap = 25;
                const shownItems =
                  isExpanded || section.items.length <= sectionCap
                    ? section.items
                    : section.items.slice(0, sectionCap);
                return (
                  <section key={section.bucket} className="space-y-4">
                    <div className="flex flex-wrap items-end justify-between gap-2 border-b border-[#1E293B] pb-2">
                      <div>
                        <h2 className="font-display text-lg font-bold text-[#F1F5F9]">
                          {section.title}{' '}
                          <span className="font-mono-data text-sm font-medium text-[#06B6D4]">
                            ({section.items.length})
                          </span>
                        </h2>
                        <p className="text-xs text-[#64748B]">{section.subtitle}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setReleaseFilter(section.bucket)}
                        className="text-xs font-medium text-[#06B6D4] hover:underline"
                      >
                        Show Only {section.title}
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                      {shownItems.map((album) => renderReleaseCard(album))}
                    </div>
                    {section.items.length > shownItems.length && (
                      <div className="flex items-center justify-center pt-1">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedSections((prev) => ({ ...prev, [section.bucket]: true }))
                          }
                          className="rounded-lg border border-[#1E293B] bg-[#111622] px-4 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#06B6D4] hover:text-white"
                        >
                          Show All {section.items.length} {section.title}
                        </button>
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          ) : (
            <div className="space-y-5">
              <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                {albums.slice(0, albumVisibleLimit).map((album) => renderReleaseCard(album))}
              </div>
              {albums.length > albumVisibleLimit && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1E293B] bg-[#111622] px-4 py-3 text-xs text-[#94A3B8]">
                  <span>
                    Showing {Math.min(albumVisibleLimit, albums.length)} of {albums.length} releases
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setAlbumVisibleLimit((n) => n + 60)}
                      className="rounded-lg border border-[#1E293B] bg-[#0B0F18] px-3 py-1.5 font-medium text-[#F1F5F9] hover:border-[#06B6D4]"
                    >
                      Load +60 More
                    </button>
                    <button
                      type="button"
                      onClick={() => setAlbumVisibleLimit(albums.length)}
                      className="rounded-lg bg-[#06B6D4] px-3 py-1.5 font-semibold text-[#07090F] hover:bg-[#22D3EE]"
                    >
                      Show All ({albums.length})
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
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
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedAlbumKey(null);
                      setShowAlbumMetaPanel(false);
                    }}
                    className="text-xs font-medium text-[#06B6D4] hover:underline"
                  >
                    All Releases
                  </button>
                  <span
                    className={`rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${getReleaseBadgeStyle(
                      selectedAlbum.releaseType
                    )}`}
                  >
                    {getReleaseTypeLabel(selectedAlbum.releaseType)}
                  </span>
                  <span className="text-[11px] text-[#94A3B8]">
                    {selectedAlbum.isOverridden
                      ? 'Manual override'
                      : selectedAlbum.releaseTypeSource === 'tag'
                        ? 'Embedded tag'
                        : 'Inferred'}
                  </span>
                </div>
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
                    `${selectedAlbum.tracks.length}${selectedAlbum.trackTotal ? `/${selectedAlbum.trackTotal}` : ''} tracks`,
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
                    Play {getReleaseTypeLabel(selectedAlbum.releaseType)}
                  </button>
                  {selectedAlbum.tracks.length > 1 && (
                    <button
                      type="button"
                      onClick={() => playShuffledList(selectedAlbum.tracks)}
                      className="inline-flex h-11 items-center gap-2 rounded-full border border-white/15 bg-black/40 px-5 text-sm font-medium text-white backdrop-blur-md hover:bg-white/10 whitespace-nowrap shrink-0"
                    >
                      <Shuffle size={15} />
                      Shuffle
                    </button>
                  )}
                  {onAddToQueue && (
                    <button
                      type="button"
                      onClick={() => {
                        selectedAlbum.tracks.forEach((t) => onAddToQueue(t));
                        setAlbumQueueNotice(`Queued ${selectedAlbum.tracks.length} tracks`);
                        window.setTimeout(() => setAlbumQueueNotice(null), 2600);
                      }}
                      className="inline-flex h-11 items-center gap-2 rounded-full border border-white/15 bg-black/40 px-5 text-sm font-medium text-white backdrop-blur-md hover:bg-white/10 whitespace-nowrap shrink-0"
                    >
                      {albumQueueNotice ? <Check size={15} className="text-emerald-400" /> : <ListPlus size={15} />}
                      {albumQueueNotice || 'Queue'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const next = !showAlbumMetaPanel;
                      setShowAlbumMetaPanel(next);
                      if (next) {
                        void inspectReleaseTracks(selectedAlbum.tracks);
                      }
                    }}
                    className={`inline-flex h-11 items-center gap-2 rounded-full border px-5 text-sm font-medium backdrop-blur-md transition-colors whitespace-nowrap shrink-0 ${
                      showAlbumMetaPanel
                        ? 'border-[#06B6D4] bg-[#06B6D4]/20 text-[#67E8F9]'
                        : 'border-white/15 bg-black/40 text-white hover:bg-white/10'
                    }`}
                  >
                    <Info size={15} />
                    Release Metadata
                    {showAlbumMetaPanel ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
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

          {/* Release Metadata Inspector Drawer for Selected Release */}
          {showAlbumMetaPanel && (
            <div className="space-y-4 rounded-2xl border border-[#1E293B] bg-[#0B111C] p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Database size={16} className="text-[#06B6D4]" />
                  <h3 className="font-display text-base font-bold text-white">
                    Release Type Metadata Inspector
                  </h3>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-2 text-xs text-[#94A3B8]">
                    <span>Classification:</span>
                    <select
                      aria-label="Override release classification"
                      value={
                        releaseOverrides[
                          `${selectedAlbum.album.toLowerCase()}::${selectedAlbum.artist.toLowerCase()}`
                        ] || 'auto'
                      }
                      onChange={(e) =>
                        persistReleaseOverride(
                          `${selectedAlbum.album.toLowerCase()}::${selectedAlbum.artist.toLowerCase()}`,
                          e.target.value as MusicReleaseType | 'auto'
                        )
                      }
                      className="h-8 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs font-medium text-[#F1F5F9]"
                    >
                      <option value="auto">Auto (Tags + Heuristics)</option>
                      <option value="album">Album</option>
                      <option value="single">Single</option>
                      <option value="ep">EP</option>
                      <option value="compilation">Compilation</option>
                      <option value="live">Live</option>
                      <option value="soundtrack">Soundtrack</option>
                      <option value="remix">Remix</option>
                      <option value="other">Other Release</option>
                    </select>
                  </label>
                  <button
                    type="button"
                    disabled={isInspectingRelease}
                    onClick={() => void inspectReleaseTracks(selectedAlbum.tracks)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#06B6D4]/40 bg-[#06B6D4]/15 px-3 text-xs font-medium text-[#67E8F9] hover:bg-[#06B6D4]/25 disabled:opacity-50"
                  >
                    <RefreshCw size={12} className={isInspectingRelease ? 'animate-spin' : ''} />
                    {isInspectingRelease ? 'Reading File Tags...' : 'Re-Scan File Tags'}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-3">
                  <p className="text-[11px] text-[#64748B]">Release Type</p>
                  <p className="mt-1 text-sm font-bold text-white">
                    {getReleaseTypeLabel(selectedAlbum.releaseType)}
                  </p>
                </div>
                <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-3">
                  <p className="text-[11px] text-[#64748B]">Library Section</p>
                  <p className="mt-1 text-sm font-semibold capitalize text-[#06B6D4]">
                    {selectedAlbum.releaseBucket === 'other' ? 'Other Releases' : `${selectedAlbum.releaseBucket}s`}
                  </p>
                </div>
                <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-3">
                  <p className="text-[11px] text-[#64748B]">Detection Source</p>
                  <p className="mt-1 text-sm font-semibold text-[#F1F5F9]">
                    {selectedAlbum.isOverridden
                      ? 'Manual Override'
                      : selectedAlbum.releaseTypeSource === 'tag'
                        ? 'Embedded Tag'
                        : 'Inferred'}
                  </p>
                </div>
                <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-3">
                  <p className="text-[11px] text-[#64748B]">Track / Disc Count</p>
                  <p className="font-mono-data mt-1 text-sm font-semibold text-[#F1F5F9]">
                    {selectedAlbum.tracks.length}
                    {selectedAlbum.trackTotal ? ` / ${selectedAlbum.trackTotal}` : ''}
                    {selectedAlbum.discTotal ? ` · ${selectedAlbum.discTotal} discs` : ''}
                  </p>
                </div>
                <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-3">
                  <p className="text-[11px] text-[#64748B]">Compilation Flag</p>
                  <p className="mt-1 text-sm font-semibold text-[#F1F5F9]">
                    {selectedAlbum.isCompilation ? 'Yes (TCMP/cpil)' : 'No'}
                  </p>
                </div>
                <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-3">
                  <p className="text-[11px] text-[#64748B]">Raw Release Tags</p>
                  <p className="font-mono-data mt-1 truncate text-xs text-[#CBD5E1]" title={selectedAlbum.releaseTypesRaw.join(', ')}>
                    {selectedAlbum.releaseTypesRaw.length > 0
                      ? selectedAlbum.releaseTypesRaw.join(', ')
                      : selectedAlbum.releaseStatus || 'None embedded'}
                  </p>
                </div>
              </div>

              <p className="text-xs text-[#94A3B8]">
                <span className="font-semibold text-[#CBD5E1]">Reason:</span> {selectedAlbum.releaseReason}
              </p>

              <div className="max-h-64 overflow-auto rounded-xl border border-[#1E293B] bg-[#07090F]">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 border-b border-[#1E293B] bg-[#111622] text-[#94A3B8]">
                    <tr>
                      <th className="px-3 py-2 font-medium">#</th>
                      <th className="px-3 py-2 font-medium">Track</th>
                      <th className="px-3 py-2 font-medium">Container / Tags</th>
                      <th className="px-3 py-2 font-medium">Track / Disc Meta</th>
                      <th className="px-3 py-2 font-medium">Native Release Frames</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E293B]/60">
                    {selectedAlbum.tracks.map((tr, i) => {
                      const live = liveReleaseScanByTrackId[tr.id];
                      const tt = live?.trackTotal ?? tr.trackTotal;
                      const dt = live?.discTotal ?? tr.discTotal;
                      const tn = live?.trackNumber ?? tr.trackNumber;
                      const dn = live?.discNumber ?? tr.discNumber;
                      const rawTags = live?.releaseTypesRaw?.length
                        ? live.releaseTypesRaw
                        : tr.releaseTypesRaw || [];
                      return (
                        <tr key={`relmeta_${tr.id}`}>
                          <td className="font-mono-data px-3 py-2 text-[#94A3B8]">{tn ?? i + 1}</td>
                          <td className="px-3 py-2 font-medium text-[#F1F5F9]">{tr.title}</td>
                          <td className="font-mono-data px-3 py-2 text-[11px] text-[#94A3B8]">
                            {live?.error ? (
                              <span className="text-amber-300">{live.error}</span>
                            ) : live ? (
                              [live.codec || live.container, live.tagTypes.join(', ')].filter(Boolean).join(' · ') || 'Audio'
                            ) : (
                              tr.extension.replace('.', '').toUpperCase()
                            )}
                          </td>
                          <td className="font-mono-data px-3 py-2 text-[11px] text-[#CBD5E1]">
                            {`Trk ${tn ?? '—'}${tt ? `/${tt}` : ''} · Disc ${dn ?? 1}${dt ? `/${dt}` : ''}`}
                          </td>
                          <td className="font-mono-data px-3 py-2 text-[11px] text-[#94A3B8]">
                            {live?.nativeReleaseTags?.length ? (
                              live.nativeReleaseTags.map((nt, idx) => (
                                <span
                                  key={`${nt.id}_${idx}`}
                                  className="mr-1.5 inline-block rounded bg-[#111622] px-1.5 py-0.5 text-[10px] text-[#67E8F9]"
                                >
                                  {nt.id}={nt.value}
                                </span>
                              ))
                            ) : rawTags.length > 0 ? (
                              rawTags.join(', ')
                            ) : (
                              <span>No releaseType tag</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <TrackTable
            tracks={selectedAlbum.tracks}
            activeTrack={activeTrack}
            isPlaying={isPlaying}
            favoriteSet={favoriteSet}
            playlists={musicPlaylists}
            albumArtworkMap={albumArtworkByTrackId}
            fallbackAlbumArtwork={selectedAlbum.artworkUrl}
            onToggleFavorite={onToggleFavorite}
            onAddToPlaylist={onAddToPlaylist}
            onPlayTrack={(t) => onPlayTrack(t, selectedAlbum.tracks)}
            onPlayNext={onPlayNext}
            onAddToQueue={onAddToQueue}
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
              {artistDirectory.slice(0, artistVisibleLimit).map((a) => (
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
            {artistDirectory.length > artistVisibleLimit && (
              <div className="flex items-center justify-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setArtistVisibleLimit((n) => n + 72)}
                  className="rounded-lg border border-[#1E293B] bg-[#111622] px-4 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#06B6D4]"
                >
                  Load +72 Artists ({artistDirectory.length - artistVisibleLimit} more)
                </button>
                <button
                  type="button"
                  onClick={() => setArtistVisibleLimit(artistDirectory.length)}
                  className="rounded-lg bg-[#06B6D4] px-4 py-2 text-xs font-semibold text-[#07090F] hover:bg-[#22D3EE]"
                >
                  Show All ({artistDirectory.length})
                </button>
              </div>
            )}
          </section>

          {(() => {
            const moodOnly = autoMixes.filter((m) => m.kind === 'mood');
            const items = moodOnly.length > 0 ? moodOnly : autoMixes.slice(0, 4);
            if (items.length === 0) return null;
            return (
              <section className="space-y-4">
                <h2 className="font-display text-lg font-bold text-[#F1F5F9]">Mood &amp; Auto-Mixes</h2>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {items.map((mix) => (
                    <button
                      key={mix.id}
                      type="button"
                      onClick={() => onPlayTrack(mix.tracks[0], mix.tracks)}
                      className="rounded-xl border border-[#1E293B] bg-gradient-to-br from-[#111622] to-[#0B1220] p-4 text-left hover:border-[#06B6D4]"
                    >
                      <p className="font-display text-sm font-bold text-white">{mix.title}</p>
                      <p className="mt-1 text-xs text-[#94A3B8]">
                        {mix.tracks.length} tracks · {mix.subtitle}
                      </p>
                    </button>
                  ))}
                </div>
              </section>
            );
          })()}
        </div>
      ) : tab === 'tracks' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1E293B] bg-[#111622]/80 px-3.5 py-2.5">
            <div className="flex max-w-full items-center gap-1.5 overflow-x-auto no-scrollbar sm:flex-wrap">
              {(
                [
                  { id: 'all', label: 'All Eras' },
                  { id: '2020s', label: '2020s' },
                  { id: '2010s', label: '2010s' },
                  { id: '2000s', label: '2000s' },
                  { id: '1990s', label: '90s' },
                  { id: 'classic', label: 'Classic' },
                ] as const
              ).map((era) => (
                <button
                  key={era.id}
                  type="button"
                  onClick={() => setTrackEraFilter(era.id)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    trackEraFilter === era.id
                      ? 'bg-[#06B6D4] font-semibold text-[#07090F]'
                      : 'border border-[#1E293B] bg-[#0B0F18] text-[#94A3B8] hover:text-white'
                  }`}
                >
                  {era.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono-data tabular-nums text-xs text-[#94A3B8]">
                {filteredTracks.length} tracks
                {(() => {
                  const totalSec = filteredTracks.reduce((acc, t) => acc + (t.durationSec || 0), 0);
                  return totalSec > 0 ? ` · ${formatDuration(totalSec)}` : '';
                })()}
              </span>
              {onSavePlaylist && filteredTracks.length > 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    const labelParts = [
                      search.trim() ? `"${search.trim()}"` : null,
                      trackEraFilter !== 'all' ? trackEraFilter.toUpperCase() : null,
                    ].filter(Boolean);
                    const name = labelParts.length > 0 ? `Mix: ${labelParts.join(' · ')}` : `Track Mix (${filteredTracks.length})`;
                    await onSavePlaylist({
                      name,
                      description: 'Saved from filtered Music tracks',
                      kind: 'manual',
                      itemIds: filteredTracks.slice(0, 200).map((t) => t.id),
                    });
                    setTrackSaveFeedback(`Saved "${name}"`);
                    window.setTimeout(() => setTrackSaveFeedback(null), 2600);
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#06B6D4]/40 bg-[#06B6D4]/15 px-3 text-xs font-medium text-[#67E8F9] hover:bg-[#06B6D4]/25 whitespace-nowrap shrink-0"
                >
                  {trackSaveFeedback ? <Check size={12} /> : <ListPlus size={12} />}
                  {trackSaveFeedback || 'Save Filter as Playlist'}
                </button>
              )}
            </div>
          </div>

          <TrackTable
            tracks={filteredTracks}
            activeTrack={activeTrack}
            isPlaying={isPlaying}
            favoriteSet={favoriteSet}
            playlists={musicPlaylists}
            albumArtworkMap={albumArtworkByTrackId}
            onToggleFavorite={onToggleFavorite}
            onAddToPlaylist={onAddToPlaylist}
            onPlayTrack={(t) => onPlayTrack(t, filteredTracks)}
            onPlayNext={onPlayNext}
            onAddToQueue={onAddToQueue}
            onTogglePlay={onTogglePlay}
            onOpenAlbum={openAlbumForTrack}
            onOpenArtist={onOpenArtist}
          />
        </div>
      ) : tab === 'favorites' ? (
        favoriteTracks.length === 0 ? (
          <div className="rounded-2xl border border-[#1E293B] bg-[#111622] px-6 py-16 text-center">
            <Heart size={28} className="mx-auto text-[#EC4899]" />
            <h2 className="font-display mt-3 text-lg font-semibold text-[#F1F5F9]">
              No Favorite Tracks Yet
            </h2>
            <p className="mt-1 text-xs text-[#94A3B8]">
              Tap the heart icon on any track row, dock bar, or full-screen player to save favorites to your profile.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-xs text-[#94A3B8]">
                {favoriteTracks.length} liked {favoriteTracks.length === 1 ? 'track' : 'tracks'}
              </p>
              <button
                type="button"
                onClick={() => onPlayTrack(favoriteTracks[0], favoriteTracks)}
                className="inline-flex items-center gap-2 rounded-full bg-[#EC4899] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#DB2777]"
              >
                <Play size={13} fill="currentColor" />
                Play All Favorites
              </button>
            </div>
            <TrackTable
              tracks={favoriteTracks}
              activeTrack={activeTrack}
              isPlaying={isPlaying}
              favoriteSet={favoriteSet}
              playlists={musicPlaylists}
              albumArtworkMap={albumArtworkByTrackId}
              onToggleFavorite={onToggleFavorite}
              onAddToPlaylist={onAddToPlaylist}
              onPlayTrack={(t) => onPlayTrack(t, favoriteTracks)}
              onPlayNext={onPlayNext}
              onAddToQueue={onAddToQueue}
              onTogglePlay={onTogglePlay}
              onOpenAlbum={openAlbumForTrack}
              onOpenArtist={onOpenArtist}
            />
          </div>
        )
      ) : tab === 'playlists' ? (
        <div className="space-y-6">
          {/* Top Playlist & Smart Rule Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1E293B] bg-[#111622] p-4">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!newPlaylistName.trim() || !onSavePlaylist) return;
                await onSavePlaylist({
                  name: newPlaylistName.trim(),
                  description: 'Music Playlist',
                  kind: 'manual',
                  itemIds: [],
                });
                setPlaylistStatus(`Created playlist "${newPlaylistName.trim()}".`);
                setNewPlaylistName('');
              }}
              className="flex flex-1 flex-wrap items-center gap-2"
            >
              <input
                type="text"
                value={newPlaylistName}
                onChange={(e) => setNewPlaylistName(e.target.value)}
                placeholder="New music playlist name..."
                className="h-9 min-w-0 w-full flex-1 rounded-lg border border-[#1E293B] bg-[#07090F] px-3 text-xs text-[#F1F5F9] sm:min-w-[200px]"
              />
              <button
                type="submit"
                disabled={!newPlaylistName.trim()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#06B6D4] px-3.5 text-xs font-semibold text-[#07090F] hover:bg-[#22D3EE] disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Plus size={14} />
                Create Playlist
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowSmartBuilder((v) => !v)}
                className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  showSmartBuilder
                    ? 'border-[#06B6D4] bg-[#06B6D4]/15 text-[#67E8F9]'
                    : 'border-[#1E293B] bg-[#0A0D14] text-[#CBD5E1] hover:border-[#06B6D4] hover:text-white'
                }`}
              >
                <Sparkles size={13} />
                New Smart Playlist
              </button>
              <input
                ref={m3uInputRef}
                type="file"
                accept=".m3u,.m3u8"
                onChange={handleImportM3u}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => m3uInputRef.current?.click()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs font-medium text-[#CBD5E1] hover:border-[#06B6D4] hover:text-white whitespace-nowrap shrink-0"
              >
                <Upload size={13} />
                Import .M3U / .M3U8
              </button>
            </div>
          </div>

          {showSmartBuilder && (
            <div className="space-y-4 rounded-xl border border-[#06B6D4]/40 bg-[#0B111C] p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-bold text-[#F1F5F9]">
                    Smart Playlist Rule Builder
                  </h3>
                  <p className="text-xs text-[#94A3B8]">
                    Auto-updates whenever matching tracks are added to your music library.
                  </p>
                </div>
                <span className="font-mono-data text-xs font-semibold text-[#06B6D4]">
                  {draftSmartMatches.length} matching track{draftSmartMatches.length === 1 ? '' : 's'}
                </span>
              </div>

              <div className="grid gap-4 md:grid-cols-3">
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-[#CBD5E1]">Playlist Name</span>
                  <input
                    type="text"
                    value={smartName}
                    onChange={(e) => setSmartName(e.target.value)}
                    placeholder="e.g. 90s Alt Rock Rotation"
                    className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#07090F] px-3 text-xs text-[#F1F5F9]"
                  />
                </label>
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-[#CBD5E1]">Sort Order</span>
                  <select
                    value={smartSortBy}
                    onChange={(e) => setSmartSortBy(e.target.value as MusicSmartRule['sortBy'])}
                    className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#07090F] px-3 text-xs text-[#F1F5F9]"
                  >
                    <option value="recent">Recently Added</option>
                    <option value="year">Release Year (Newest)</option>
                    <option value="title">Title (A–Z)</option>
                    <option value="random">Shuffled Mix</option>
                  </select>
                </label>
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-[#CBD5E1]">Track Limit</span>
                  <select
                    value={smartLimit}
                    onChange={(e) => setSmartLimit(Number(e.target.value) || 50)}
                    className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#07090F] px-3 text-xs text-[#F1F5F9]"
                  >
                    <option value={25}>25 Tracks</option>
                    <option value={50}>50 Tracks</option>
                    <option value={100}>100 Tracks</option>
                    <option value={200}>200 Tracks</option>
                  </select>
                </label>
              </div>

              {availableSmartGenres.length > 0 && (
                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-[#CBD5E1]">Genres (optional)</span>
                  <div className="flex flex-wrap gap-1.5">
                    {availableSmartGenres.map((genre) => {
                      const active = smartGenres.includes(genre);
                      return (
                        <button
                          key={genre}
                          type="button"
                          onClick={() =>
                            setSmartGenres((prev) =>
                              active ? prev.filter((g) => g !== genre) : [...prev, genre]
                            )
                          }
                          className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                            active
                              ? 'border-[#06B6D4] bg-[#06B6D4] text-[#07090F]'
                              : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1] hover:border-[#334155]'
                          }`}
                        >
                          {genre}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {availableSmartDecades.length > 0 && (
                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-[#CBD5E1]">Decades (optional)</span>
                  <div className="flex flex-wrap gap-1.5">
                    {availableSmartDecades.map((dec) => {
                      const active = smartDecades.includes(dec);
                      return (
                        <button
                          key={dec}
                          type="button"
                          onClick={() =>
                            setSmartDecades((prev) =>
                              active ? prev.filter((d) => d !== dec) : [...prev, dec]
                            )
                          }
                          className={`font-mono-data rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                            active
                              ? 'border-[#06B6D4] bg-[#06B6D4] text-[#07090F]'
                              : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1] hover:border-[#334155]'
                          }`}
                        >
                          {dec}s
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1E293B] pt-3">
                <div className="flex flex-wrap items-center gap-3">
                  {(['album', 'single', 'ep', 'live'] as MusicReleaseType[]).map((rt) => {
                    const active = smartReleaseTypes.includes(rt);
                    return (
                      <button
                        key={rt}
                        type="button"
                        onClick={() =>
                          setSmartReleaseTypes((prev) =>
                            active ? prev.filter((r) => r !== rt) : [...prev, rt]
                          )
                        }
                        className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                          active
                            ? 'border-[#06B6D4] bg-[#06B6D4]/20 text-[#67E8F9]'
                            : 'border-[#1E293B] bg-[#111622] text-[#94A3B8]'
                        }`}
                      >
                        {getReleaseTypeLabel(rt)}
                      </button>
                    );
                  })}
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#CBD5E1]">
                    <input
                      type="checkbox"
                      checked={smartFavoritesOnly}
                      onChange={(e) => setSmartFavoritesOnly(e.target.checked)}
                      className="accent-[#06B6D4]"
                    />
                    Favorites only
                  </label>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowSmartBuilder(false)}
                    className="rounded-lg border border-[#1E293B] px-3 py-1.5 text-xs text-[#CBD5E1] hover:text-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={!smartName.trim() || !onSavePlaylist}
                    onClick={async () => {
                      if (!onSavePlaylist || !smartName.trim()) return;
                      const summaryParts: string[] = [];
                      if (smartGenres.length > 0) summaryParts.push(smartGenres.join(', '));
                      if (smartDecades.length > 0) summaryParts.push(smartDecades.map((d) => `${d}s`).join(', '));
                      if (smartFavoritesOnly) summaryParts.push('Favorites');
                      await onSavePlaylist({
                        name: smartName.trim(),
                        description: summaryParts.join(' · ') || 'Smart Rule Playlist',
                        kind: 'smart',
                        itemIds: [],
                        musicRules: draftSmartRule,
                      });
                      setPlaylistStatus(`Saved Smart Playlist "${smartName.trim()}" (${draftSmartMatches.length} tracks).`);
                      setSmartName('');
                      setSmartGenres([]);
                      setSmartDecades([]);
                      setSmartReleaseTypes([]);
                      setSmartFavoritesOnly(false);
                      setShowSmartBuilder(false);
                      setSelectedAutoMixId(null);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#06B6D4] px-3.5 py-1.5 text-xs font-semibold text-[#07090F] hover:bg-[#22D3EE] disabled:opacity-40"
                  >
                    <Check size={13} />
                    Save Smart Playlist
                  </button>
                </div>
              </div>
            </div>
          )}

          {playlistStatus && (
            <p className="text-xs text-[#38BDF8]">{playlistStatus}</p>
          )}

          {/* Auto-Generated Genre, Mood & Decade Mixes */}
          {autoMixes.length > 0 && (
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-bold text-[#F1F5F9]">
                    Auto-Generated Mixes
                  </h2>
                  <p className="text-xs text-[#94A3B8]">
                    Instant genre, mood, and decade mixes built from your library metadata.
                  </p>
                </div>
                <div className="flex items-center gap-1 rounded-lg bg-[#111622] p-1">
                  {(['all', 'mood', 'decade', 'genre'] as const).map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      onClick={() => setMixKindFilter(kind)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors whitespace-nowrap ${
                        mixKindFilter === kind
                          ? 'bg-[#06B6D4] text-[#07090F]'
                          : 'text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      {kind === 'all' ? 'All Mixes' : `${kind}s`}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {visibleAutoMixes.map((mix) => {
                  const isSelected = selectedAutoMix?.id === mix.id;
                  return (
                    <div
                      key={mix.id}
                      className={`flex items-center gap-3 rounded-xl border p-3 transition-colors ${
                        isSelected
                          ? 'border-[#06B6D4] bg-[#0B1824]'
                          : 'border-[#1E293B] bg-[#111622] hover:border-[#334155]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedAutoMixId(mix.id)}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      >
                        <MediaArtwork
                          src={mix.artworkUrl}
                          alt={mix.title}
                          kind="music"
                          className="h-12 w-12 shrink-0 rounded-lg"
                          iconSize={18}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-[#F1F5F9]">
                            {mix.title}
                          </p>
                          <p className="font-mono-data truncate text-[11px] text-[#94A3B8]">
                            {mix.kind.toUpperCase()} · {mix.tracks.length} tracks
                          </p>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (mix.tracks.length > 0) onPlayTrack(mix.tracks[0], mix.tracks);
                        }}
                        aria-label={`Play ${mix.title}`}
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#06B6D4] text-[#07090F] hover:bg-[#22D3EE]"
                      >
                        <Play size={13} fill="currentColor" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          <div className="grid gap-6 lg:grid-cols-12">
            <div className="space-y-2 lg:col-span-4">
              {musicPlaylists.length === 0 ? (
                <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-6 text-center">
                  <ListMusic size={24} className="mx-auto text-[#06B6D4]" />
                  <p className="mt-2 text-sm font-semibold text-[#F1F5F9]">No custom playlists yet</p>
                  <p className="mt-1 text-xs text-[#94A3B8]">
                    Create a manual or smart playlist above, or pick an auto-mix.
                  </p>
                </div>
              ) : (
                musicPlaylists.map((pl) => (
                  <div
                    key={pl.id}
                    className={`flex items-center justify-between gap-2 rounded-xl border p-3.5 transition-colors ${
                      !selectedAutoMix && activePlaylist?.id === pl.id
                        ? 'border-[#06B6D4] bg-[#0B1824]'
                        : 'border-[#1E293B] bg-[#111622] hover:border-[#334155]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedAutoMixId(null);
                        setSelectedPlaylistId(pl.id);
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="truncate font-display text-sm font-semibold text-[#F1F5F9]">
                        {pl.name}
                      </p>
                      <p className="font-mono-data mt-0.5 text-[11px] text-[#94A3B8]">
                        {pl.kind === 'smart' ? 'Smart · ' : ''}
                        {pl.resolvedTracks.length} {pl.resolvedTracks.length === 1 ? 'track' : 'tracks'}
                      </p>
                    </button>
                    {onDeletePlaylist && (
                      <button
                        type="button"
                        onClick={() => onDeletePlaylist(pl.id)}
                        aria-label={`Delete ${pl.name}`}
                        className="rounded-lg p-1.5 text-[#94A3B8] hover:bg-red-950/50 hover:text-red-300"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="lg:col-span-8">
              {selectedAutoMix ? (
                <div className="space-y-4 rounded-xl border border-[#1E293B] bg-[#111622] p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="font-display text-lg font-bold text-white">
                        {selectedAutoMix.title}
                      </h2>
                      <p className="font-mono-data text-xs text-[#94A3B8]">
                        {selectedAutoMix.tracks.length} tracks · {formatDuration(selectedAutoMix.totalDurationSec)} · {selectedAutoMix.subtitle}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {selectedAutoMix.tracks.length > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={() => onPlayTrack(selectedAutoMix.tracks[0], selectedAutoMix.tracks)}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#06B6D4] px-3 text-xs font-semibold text-[#07090F] hover:bg-[#22D3EE]"
                          >
                            <Play size={13} fill="currentColor" />
                            Play Mix
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const shuffled = [...selectedAutoMix.tracks].sort(() => Math.random() - 0.5);
                              onPlayTrack(shuffled[0], shuffled);
                            }}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs font-medium text-[#CBD5E1] hover:text-white"
                          >
                            <Shuffle size={13} />
                            Shuffle
                          </button>
                        </>
                      )}
                      {onSavePlaylist && (
                        <button
                          type="button"
                          onClick={async () => {
                            await onSavePlaylist({
                              name: selectedAutoMix.title,
                              description: selectedAutoMix.subtitle,
                              kind: 'manual',
                              itemIds: selectedAutoMix.tracks.map((t) => t.id),
                            });
                            setPlaylistStatus(`Saved "${selectedAutoMix.title}" to your playlists.`);
                          }}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs font-medium text-[#CBD5E1] hover:border-[#06B6D4] hover:text-white"
                        >
                          <Plus size={13} />
                          Save Copy
                        </button>
                      )}
                    </div>
                  </div>
                  <TrackTable
                    tracks={selectedAutoMix.tracks}
                    activeTrack={activeTrack}
                    isPlaying={isPlaying}
                    favoriteSet={favoriteSet}
                    playlists={musicPlaylists}
                    albumArtworkMap={albumArtworkByTrackId}
                    onToggleFavorite={onToggleFavorite}
                    onAddToPlaylist={onAddToPlaylist}
                    onPlayTrack={(t) => onPlayTrack(t, selectedAutoMix.tracks)}
                    onPlayNext={onPlayNext}
                    onAddToQueue={onAddToQueue}
                    onTogglePlay={onTogglePlay}
                    onOpenAlbum={openAlbumForTrack}
                    onOpenArtist={onOpenArtist}
                  />
                </div>
              ) : activePlaylist ? (
                <div className="space-y-4 rounded-xl border border-[#1E293B] bg-[#111622] p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="font-display text-lg font-bold text-white">
                        {activePlaylist.name}
                      </h2>
                      <p className="text-xs text-[#94A3B8]">
                        {activePlaylist.kind === 'smart' ? 'Auto-Updated Smart Playlist · ' : ''}
                        {activePlaylist.resolvedTracks.length} tracks
                        {activePlaylist.description ? ` · ${activePlaylist.description}` : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {activePlaylist.resolvedTracks.length > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              onPlayTrack(
                                activePlaylist.resolvedTracks[0],
                                activePlaylist.resolvedTracks
                              )
                            }
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#06B6D4] px-3 text-xs font-semibold text-[#07090F] hover:bg-[#22D3EE]"
                          >
                            <Play size={13} fill="currentColor" />
                            Play
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const shuffled = [...activePlaylist.resolvedTracks].sort(
                                () => Math.random() - 0.5
                              );
                              onPlayTrack(shuffled[0], shuffled);
                            }}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs font-medium text-[#CBD5E1] hover:text-white"
                          >
                            <Shuffle size={13} />
                            Shuffle
                          </button>
                        </>
                      )}
                      {activePlaylist.kind !== 'smart' && (
                        <a
                          href={`/api/server/export/playlist.m3u?collectionId=${encodeURIComponent(activePlaylist.id)}`}
                          download={`${activePlaylist.name.replace(/[^\w.-]+/g, '_')}.m3u`}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs font-medium text-[#CBD5E1] hover:text-white"
                        >
                          <Download size={13} />
                          Export .M3U
                        </a>
                      )}
                    </div>
                  </div>

                  {activePlaylist.resolvedTracks.length === 0 ? (
                    <p className="py-10 text-center text-xs text-[#94A3B8]">
                      {activePlaylist.kind === 'smart'
                        ? 'No tracks currently match this smart playlist rule.'
                        : 'Add tracks from Albums or Tracks using the + button on any song row.'}
                    </p>
                  ) : (
                    <TrackTable
                      tracks={activePlaylist.resolvedTracks}
                      activeTrack={activeTrack}
                      isPlaying={isPlaying}
                      favoriteSet={favoriteSet}
                      playlists={musicPlaylists}
                      albumArtworkMap={albumArtworkByTrackId}
                      onToggleFavorite={onToggleFavorite}
                      onAddToPlaylist={onAddToPlaylist}
                      onPlayTrack={(t) => onPlayTrack(t, activePlaylist.resolvedTracks)}
                      onPlayNext={onPlayNext}
                      onAddToQueue={onAddToQueue}
                      onTogglePlay={onTogglePlay}
                      onOpenAlbum={openAlbumForTrack}
                      onOpenArtist={onOpenArtist}
                    />
                  )}
                </div>
              ) : (
                <div className="flex min-h-[200px] items-center justify-center rounded-xl border border-[#1E293B] bg-[#111622] p-8 text-xs text-[#94A3B8]">
                  Create a playlist, smart rule, or pick an auto-mix above.
                </div>
              )}
            </div>
          </div>
        </div>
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

          {autoMixes.length > 0 && (
            <section className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-lg font-bold text-[#F1F5F9]">
                  Genre, Mood & Decade Mixes
                </h2>
                <button
                  type="button"
                  onClick={() => setTab('playlists')}
                  className="text-xs font-medium text-[#06B6D4] hover:underline"
                >
                  Open Mixes & Smart Playlists
                </button>
              </div>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                {autoMixes.slice(0, 8).map((mix) => (
                  <button
                    key={`sug_mix_${mix.id}`}
                    type="button"
                    onClick={() => {
                      if (mix.tracks.length > 0) onPlayTrack(mix.tracks[0], mix.tracks);
                    }}
                    className="group flex items-center gap-3 rounded-xl border border-[#1E293B] bg-[#111622] p-3 text-left transition-colors hover:border-[#06B6D4]/60"
                  >
                    <MediaArtwork
                      src={mix.artworkUrl}
                      alt={mix.title}
                      kind="music"
                      className="h-12 w-12 shrink-0 rounded-lg"
                      iconSize={18}
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[#F1F5F9] group-hover:text-[#06B6D4]">
                        {mix.title}
                      </p>
                      <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                        {mix.kind} · {mix.tracks.length} tracks
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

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
                        fallbackSrc={albumArtworkByTrackId.get(track.id)}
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
      ) : tab === 'radio' && radioProps ? (
        <RadioView {...radioProps} />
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
                      Open Full-Screen Player & Visualizer
                    </button>
                  )}
                </div>
              )}

              {activeTrack && (
                <div className="space-y-2 rounded-xl border border-white/10 bg-black/35 p-3">
                  <AudioVisualizerCanvas
                    analyserRef={analyserRef}
                    isPlaying={isPlaying}
                    mode="bars"
                    height={46}
                  />
                  {onChangeCrossfadeSec && (
                    <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-[#94A3B8]">
                      <span>Crossfade</span>
                      <div className="flex items-center gap-1">
                        {[0, 2, 4, 8].map((sec) => (
                          <button
                            key={sec}
                            type="button"
                            onClick={() => onChangeCrossfadeSec(sec)}
                            className={`font-mono-data rounded px-1.5 py-0.5 transition-colors ${
                              crossfadeSec === sec
                                ? 'bg-[#06B6D4] font-semibold text-[#07090F]'
                                : 'bg-white/5 text-[#CBD5E1] hover:bg-white/10'
                            }`}
                          >
                            {sec === 0 ? 'Off' : `${sec}s`}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {onChangeMusicPlaybackRate && (
                    <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-[#94A3B8]">
                      <span>Tempo</span>
                      <div className="flex flex-wrap items-center gap-1">
                        {[0.8, 0.9, 1, 1.1, 1.25, 1.5].map((rate) => (
                          <button
                            key={rate}
                            type="button"
                            onClick={() => onChangeMusicPlaybackRate(rate)}
                            className={`font-mono-data rounded px-1.5 py-0.5 transition-colors ${
                              (musicPlaybackRate ?? 1) === rate
                                ? 'bg-[#06B6D4] font-semibold text-[#07090F]'
                                : 'bg-white/5 text-[#CBD5E1] hover:bg-white/10'
                            }`}
                          >
                            {rate === 1 ? '1.0x' : `${rate}x`}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="lg:col-span-8">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
                <h3 className="font-display text-base font-semibold text-white">
                  Synchronized Lyrics
                </h3>
                <div className="flex items-center gap-3">
                  <span className="font-mono-data text-xs text-[#94A3B8]">
                    LRCLIB + Embedded + .lrc · Click line to seek
                  </span>
                  {parsedLyrics.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setLyricsAutoScroll((v) => !v)}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 ${
                        lyricsAutoScroll
                          ? 'border-[#06B6D4]/50 bg-[#06B6D4]/15 text-[#67E8F9]'
                          : 'border-white/15 bg-white/5 text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      {lyricsAutoScroll ? 'Auto-Follow On' : 'Auto-Follow Off'}
                    </button>
                  )}
                </div>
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
                        ref={(node) => {
                          if (node) lyricRowRefs.current.set(i, node);
                          else lyricRowRefs.current.delete(i);
                        }}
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
});

interface TrackTableProps {
  tracks: MediaItem[];
  activeTrack: MediaItem | null;
  isPlaying: boolean;
  favoriteSet?: Set<string>;
  playlists?: MediaCollection[];
  albumArtworkMap?: Map<string, string>;
  fallbackAlbumArtwork?: string;
  onToggleFavorite?: (track: MediaItem) => void;
  onAddToPlaylist?: (playlistId: string, itemId: string) => Promise<void>;
  onPlayTrack: (track: MediaItem) => void;
  onPlayNext?: (track: MediaItem) => void;
  onAddToQueue?: (track: MediaItem) => void;
  onTogglePlay: () => void;
  onOpenAlbum?: (track: MediaItem) => void;
  onOpenArtist?: (artistName: string) => void;
}

const TrackTable: React.FC<TrackTableProps> = React.memo(({
  tracks,
  activeTrack,
  isPlaying,
  favoriteSet,
  playlists = [],
  albumArtworkMap,
  fallbackAlbumArtwork,
  onToggleFavorite,
  onAddToPlaylist,
  onPlayTrack,
  onPlayNext,
  onAddToQueue,
  onTogglePlay,
  onOpenAlbum,
  onOpenArtist,
}) => {
  const [menuTrackId, setMenuTrackId] = useState<string | null>(null);
  const [queueToast, setQueueToast] = useState<{ id: string; label: string } | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(400);

  useEffect(() => {
    setVisibleLimit(400);
  }, [tracks]);

  useEffect(() => {
    if (!queueToast) return;
    const t = window.setTimeout(() => setQueueToast(null), 1600);
    return () => window.clearTimeout(t);
  }, [queueToast]);

  const displayedTracks = tracks.length > visibleLimit ? tracks.slice(0, visibleLimit) : tracks;

  return (
    <div className="overflow-visible rounded-xl border border-[#1E293B] bg-[#111622]/70">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-[#1E293B] text-xs text-[#94A3B8]">
          <tr>
            <th className="w-12 px-4 py-3 font-medium">#</th>
            <th className="px-4 py-3 font-medium">Title</th>
            <th className="hidden px-4 py-3 font-medium md:table-cell">Artist</th>
            <th className="hidden px-4 py-3 font-medium lg:table-cell">Album</th>
            <th className="px-4 py-3 text-right font-medium">Format / Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#1E293B]/40">
          {(() => {
            const hasMultipleDiscs = new Set(tracks.map((t) => t.discNumber || 1)).size > 1;
            return displayedTracks.map((track, idx) => {
              const isCurrent = activeTrack?.id === track.id;
              const isFav = Boolean(favoriteSet?.has(track.id));
              const trackFallbackArt = albumArtworkMap?.get(track.id) || fallbackAlbumArtwork;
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
                          fallbackSrc={trackFallbackArt}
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
                  <td className="px-4 py-3 text-right">
                    <div className="flex items-center justify-end gap-2">
                      <span className="font-mono-data hidden sm:inline text-xs text-[#94A3B8]">
                        {track.durationSec ? `${formatDuration(track.durationSec)} · ` : ''}
                        {track.extension.replace('.', '').toUpperCase()} · {formatBytes(track.sizeBytes)}
                      </span>
                      {queueToast?.id === track.id && (
                        <span className="rounded bg-[#06B6D4]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#22D3EE]">
                          {queueToast.label}
                        </span>
                      )}
                      {onPlayNext && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onPlayNext(track);
                            setQueueToast({ id: track.id, label: 'Playing Next' });
                          }}
                          title="Play Next"
                          aria-label={`Play ${track.title} next`}
                          className="rounded-md p-1.5 text-[#64748B] transition-colors hover:text-[#22D3EE]"
                        >
                          <SkipForward size={14} />
                        </button>
                      )}
                      {onAddToQueue && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onAddToQueue(track);
                            setQueueToast({ id: track.id, label: 'Queued' });
                          }}
                          title="Add to Queue"
                          aria-label={`Add ${track.title} to queue`}
                          className="rounded-md p-1.5 text-[#64748B] transition-colors hover:text-[#22D3EE]"
                        >
                          <ListPlus size={14} />
                        </button>
                      )}
                      {onToggleFavorite && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleFavorite(track);
                          }}
                          aria-label={isFav ? `Unfavorite ${track.title}` : `Favorite ${track.title}`}
                          className={`rounded-md p-1.5 transition-colors ${
                            isFav
                              ? 'text-[#EC4899]'
                              : 'text-[#64748B] hover:text-white'
                          }`}
                        >
                          <Heart size={14} fill={isFav ? 'currentColor' : 'none'} />
                        </button>
                      )}
                      {onAddToPlaylist && playlists.length > 0 && (
                        <div className="relative">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setMenuTrackId((prev) => (prev === track.id ? null : track.id));
                            }}
                            aria-label={`Add ${track.title} to playlist`}
                            className="rounded-md p-1.5 text-[#64748B] hover:text-[#06B6D4]"
                          >
                            <Plus size={14} />
                          </button>
                          {menuTrackId === track.id && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className="absolute right-0 top-8 z-30 w-48 rounded-xl border border-[#1E293B] bg-[#0B0F18] p-1.5 text-left shadow-2xl"
                            >
                              {playlists.map((pl) => {
                                const already = pl.itemIds.includes(track.id);
                                return (
                                  <button
                                    key={pl.id}
                                    type="button"
                                    onClick={() => {
                                      void onAddToPlaylist(pl.id, track.id);
                                      setMenuTrackId(null);
                                    }}
                                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[#F1F5F9] hover:bg-[#161D2D]"
                                  >
                                    <span className="truncate">{pl.name}</span>
                                    {already && <Check size={12} className="shrink-0 text-emerald-400" />}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </td>
                </tr>
              );
            });
          })()}
        </tbody>
      </table>
      {tracks.length > displayedTracks.length && (
        <div className="flex items-center justify-between border-t border-[#1E293B] px-4 py-3 text-xs text-[#94A3B8]">
          <span>
            Showing {displayedTracks.length} of {tracks.length} tracks
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setVisibleLimit((n) => n + 600)}
              className="rounded-lg border border-[#1E293B] bg-[#0B0F18] px-3 py-1.5 font-medium text-[#F1F5F9] hover:border-[#06B6D4]"
            >
              Load +600 More
            </button>
            <button
              type="button"
              onClick={() => setVisibleLimit(tracks.length)}
              className="rounded-lg bg-[#06B6D4] px-3 py-1.5 font-semibold text-[#07090F] hover:bg-[#22D3EE]"
            >
              Show All ({tracks.length})
            </button>
          </div>
        </div>
      )}
    </div>
  );
});
