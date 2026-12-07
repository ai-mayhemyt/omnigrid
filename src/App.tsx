import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BookOpen,
  Cast,
  DownloadCloud,
  Film,
  FolderOpen,
  Home,
  Layers,
  Menu,
  Music2,
  Radio,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Smartphone,
  Tv,
  X,
  Youtube,
} from 'lucide-react';
import {
  ActiveAudioSession,
  BridgeSettings,
  BridgeVerifyResponse,
  CatalogResponse,
  LiveTvChannel,
  LiveTvProgram,
  MediaItem,
  PillarId,
  PlaybackProgress,
  RadioNowPlaying,
  RadioStation,
  ReadingProgress,
  ServerCatalogResponse,
  ServerDirectoryConfig,
  TranscodeQuality,
  TranscodingConfig,
  YouTubeChannel,
} from './types/omnigrid';
import {
  buildTranscodeUrl,
  DEFAULT_BRIDGE_SETTINGS,
  DEFAULT_SERVER_CONFIG,
  deleteServerRadioStation,
  enrichMetadataBatch,
  fetchBridgeGallery,
  fetchCatalog,
  fetchLyricsText,
  fetchRadioNowPlaying,
  fetchServerCatalog,
  fetchServerConfig,
  fetchServerRadio,
  organizeShortsToGallery,
  refreshAllMetadata,
  restoreServerRadioPresets,
  saveServerBridgeConfig,
  saveServerConfig,
  saveServerRadioStation,
  updateServerRadioStation,
  verifyBridge,
} from './services/bridge';
import { ingestLocalFiles } from './utils/localMedia';
import {
  isShortOrVerticalItem,
  isTvEpisode,
  isYouTubeItem,
  splitCinemaCategories,
} from './utils/format';
import {
  bindMediaSessionHandlers,
  updateMediaSessionMetadata,
  updateMediaSessionPlaybackState,
  updateMediaSessionPosition,
} from './utils/mediaSession';
import { useNotifications } from './hooks/useNotifications';
import { HomeHub } from './components/HomeHub';
import { CinemaView } from './components/CinemaView';
import { LiveTvView } from './components/LiveTvView';
import { MusicView } from './components/MusicView';
import { RadioView } from './components/RadioView';
import { LibraryView } from './components/LibraryView';
import { YouTubeView } from './components/YouTubeView';
import { ShortsView } from './components/ShortsView';
import { RemoteGrabView } from './components/RemoteGrabView';
import { AdminDashboardView } from './components/AdminDashboardView';
import { SettingsView } from './components/SettingsView';
import { PersistentAudioDock } from './components/PersistentAudioDock';
import { VideoTheaterModal } from './components/VideoTheaterModal';
import { MediaDetailModal } from './components/MediaDetailModal';
import { SpotifyFullPlayerModal } from './components/SpotifyFullPlayerModal';
import { MetadataEditorModal } from './components/MetadataEditorModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';

const STORAGE_KEYS = {
  BRIDGE: 'omnigrid_bridge_settings_v3',
  PROGRESS: 'omnigrid_playback_progress_v3',
  READING: 'omnigrid_reading_progress_v3',
  CUSTOM_RADIO: 'omnigrid_custom_radio_v3',
  HIDDEN_RADIO: 'omnigrid_hidden_radio_v3',
  RADIO_LOGOS: 'omnigrid_radio_logos_v3',
  YOUTUBE_CHANNELS: 'omnigrid_yt_channels_v3',
  LIVE_TV_CHANNELS: 'omnigrid_livetv_channels_v3',
  LIVE_TV_PROGRAMS: 'omnigrid_livetv_programs_v3',
};

const PUBLIC_RADIO_PRESETS: RadioStation[] = [
  {
    id: 'preset_somafm_groovesalad',
    name: 'SomaFM Groove Salad',
    url: 'https://ice1.somafm.com/groovesalad-128-mp3',
    favicon: 'https://somafm.com/img3/groovesalad-400.jpg',
    country: 'US',
    tags: 'Ambient · Downtempo · Chill',
    bitrate: 128,
    codec: 'MP3',
  },
  {
    id: 'preset_somafm_defcon',
    name: 'SomaFM DEF CON Radio',
    url: 'https://ice1.somafm.com/defcon-128-mp3',
    favicon: 'https://somafm.com/img3/defcon-400.jpg',
    country: 'US',
    tags: 'Electronic · Cyber · Ambient',
    bitrate: 128,
    codec: 'MP3',
  },
  {
    id: 'preset_somafm_lush',
    name: 'SomaFM Lush',
    url: 'https://ice1.somafm.com/lush-128-mp3',
    favicon: 'https://somafm.com/img3/lush-400.jpg',
    country: 'US',
    tags: 'Sensuous · Vocal Electronic',
    bitrate: 128,
    codec: 'MP3',
  },
  {
    id: 'preset_somafm_spacestation',
    name: 'SomaFM Space Station',
    url: 'https://ice1.somafm.com/spacestation-128-mp3',
    favicon: 'https://somafm.com/img3/spacestation-400.jpg',
    country: 'US',
    tags: 'Spaced-out Ambient · Electronica',
    bitrate: 128,
    codec: 'MP3',
  },
];

function loadJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [activePillar, setActivePillar] = useState<PillarId>('home');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [globalQuery, setGlobalQuery] = useState('');

  const [bridgeSettings, setBridgeSettings] = useState<BridgeSettings>(() => ({
    ...DEFAULT_BRIDGE_SETTINGS,
    ...loadJsonStorage<Partial<BridgeSettings>>(STORAGE_KEYS.BRIDGE, {}),
  }));
  const [connectedServer, setConnectedServer] = useState<BridgeVerifyResponse | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);

  // Server-side filesystem library config & scan catalog
  const [serverConfig, setServerConfig] = useState<ServerDirectoryConfig>(DEFAULT_SERVER_CONFIG);
  const [serverConfigLoaded, setServerConfigLoaded] = useState(false);
  const [serverPlatform, setServerPlatform] = useState<string>('linux');
  const [serverConfigPath, setServerConfigPath] = useState<string>('~/.omnigrid/omnigrid-config.json');
  const [serverCatalog, setServerCatalog] = useState<ServerCatalogResponse | null>(null);
  const [transcodingConfig, setTranscodingConfig] = useState<TranscodingConfig | undefined>(undefined);
  const [bridgeMetadataMap, setBridgeMetadataMap] = useState<
    Record<string, Partial<MediaItem>>
  >({});
  const [isRefreshingMetadata, setIsRefreshingMetadata] = useState(false);
  const [isOrganizingShorts, setIsOrganizingShorts] = useState(false);
  const [shortsOrganizeNotice, setShortsOrganizeNotice] = useState<string | null>(null);
  const [isSavingServerConfig, setIsSavingServerConfig] = useState(false);
  const [serverSaveMessage, setServerSaveMessage] = useState<string | null>(null);

  const [localItems, setLocalItems] = useState<MediaItem[]>([]);
  const [galleryBridgeItems, setGalleryBridgeItems] = useState<MediaItem[]>([]);
  const [customStations, setCustomStations] = useState<RadioStation[]>(() =>
    loadJsonStorage(STORAGE_KEYS.CUSTOM_RADIO, [])
  );
  const [hiddenRadioIds, setHiddenRadioIds] = useState<string[]>(() =>
    loadJsonStorage(STORAGE_KEYS.HIDDEN_RADIO, [])
  );
  const [radioLogoOverrides, setRadioLogoOverrides] = useState<Record<string, string>>(() =>
    loadJsonStorage(STORAGE_KEYS.RADIO_LOGOS, {})
  );
  const [serverRadioCustom, setServerRadioCustom] = useState<RadioStation[]>([]);
  const [serverRadioOverrides, setServerRadioOverrides] = useState<
    Record<string, Partial<RadioStation>>
  >({});
  const [serverHiddenRadioIds, setServerHiddenRadioIds] = useState<string[]>([]);
  const [bridgeRadioStations, setBridgeRadioStations] = useState<RadioStation[]>([]);
  const [isSyncingRadio, setIsSyncingRadio] = useState(false);

  const [youtubeChannels, setYoutubeChannels] = useState<YouTubeChannel[]>(() =>
    loadJsonStorage(STORAGE_KEYS.YOUTUBE_CHANNELS, [])
  );
  const [liveTvChannels, setLiveTvChannels] = useState<LiveTvChannel[]>(() =>
    loadJsonStorage(STORAGE_KEYS.LIVE_TV_CHANNELS, [])
  );
  const [liveTvPrograms, setLiveTvPrograms] = useState<LiveTvProgram[]>(() =>
    loadJsonStorage(STORAGE_KEYS.LIVE_TV_PROGRAMS, [])
  );
  const [isSyncingLiveTv, setIsSyncingLiveTv] = useState(false);
  const [pendingLiveTvChannelId, setPendingLiveTvChannelId] = useState<string | null>(null);

  const [progressMap, setProgressMap] = useState<Record<string, PlaybackProgress>>(() =>
    loadJsonStorage(STORAGE_KEYS.PROGRESS, {})
  );
  const [readingProgressMap, setReadingProgressMap] = useState<Record<string, ReadingProgress>>(() =>
    loadJsonStorage(STORAGE_KEYS.READING, {})
  );

  // Notifications & Reminders hook
  const {
    notifications,
    unreadCount,
    reminders,
    notificationsEnabled,
    permissionState,
    toggleNotifications,
    addNotification,
    markAllRead,
    clearNotifications,
    toggleReminder,
  } = useNotifications();
  const [showNotifPanel, setShowNotifPanel] = useState(false);
  const prevMediaCountRef = useRef<number | null>(null);

  // Active Cinema, Jellyfin Detail Page, Metadata Editor, Spotify Full Player & Library modal triggers
  const [detailMediaItem, setDetailMediaItem] = useState<MediaItem | null>(null);
  const [editingMetadataItem, setEditingMetadataItem] = useState<MediaItem | null>(null);
  const [pendingVideoQuality, setPendingVideoQuality] = useState<TranscodeQuality | undefined>(
    undefined
  );
  const [activeVideo, setActiveVideo] = useState<MediaItem | null>(null);
  const [externalOpenBook, setExternalOpenBook] = useState<MediaItem | null>(null);
  const [showSpotifyPlayer, setShowSpotifyPlayer] = useState(false);
  const [requestedMusicAlbum, setRequestedMusicAlbum] = useState<{
    album: string;
    artist: string;
  } | null>(null);

  // Unified Audio Engine State (Music, Live Radio, Audiobooks)
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioTranscodedRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [audioSession, setAudioSession] = useState<ActiveAudioSession | null>(null);
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);
  const [audioCurrentTime, setAudioCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const [audioVolume, setAudioVolume] = useState(0.9);
  const [audioMuted, setAudioMuted] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<'off' | 'all' | 'one'>('off');
  const [audiobookRate, setAudiobookRate] = useState(1);

  const [lyricsCache, setLyricsCache] = useState<Record<string, string>>({});
  const [isFetchingLyrics, setIsFetchingLyrics] = useState(false);
  const [radioNowPlaying, setRadioNowPlaying] = useState<RadioNowPlaying | null>(null);
  const [isRefreshingRadio, setIsRefreshingRadio] = useState(false);

  // Save settings, progress, custom stations, YouTube & Live TV cache
  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.BRIDGE, JSON.stringify(bridgeSettings));
  }, [bridgeSettings]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.PROGRESS, JSON.stringify(progressMap));
  }, [progressMap]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.READING, JSON.stringify(readingProgressMap));
  }, [readingProgressMap]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.CUSTOM_RADIO, JSON.stringify(customStations));
  }, [customStations]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.HIDDEN_RADIO, JSON.stringify(hiddenRadioIds));
  }, [hiddenRadioIds]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.RADIO_LOGOS, JSON.stringify(radioLogoOverrides));
  }, [radioLogoOverrides]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.YOUTUBE_CHANNELS, JSON.stringify(youtubeChannels));
  }, [youtubeChannels]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.LIVE_TV_CHANNELS, JSON.stringify(liveTvChannels));
  }, [liveTvChannels]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.LIVE_TV_PROGRAMS, JSON.stringify(liveTvPrograms));
  }, [liveTvPrograms]);

  const applyEnrichmentToBridge = useCallback(async (cat: CatalogResponse) => {
    const candidates = [...(cat.cinema || []), ...(cat.music || []), ...(cat.books || []), ...(cat.audiobooks || [])];
    if (candidates.length === 0) return;
    const enriched = await enrichMetadataBatch(candidates);
    if (Object.keys(enriched).length === 0) return;
    setBridgeMetadataMap((prev) => {
      const next = { ...prev };
      for (const [id, rec] of Object.entries(enriched)) {
        next[id] = {
          title: rec.title,
          artist: rec.artist,
          album: rec.album,
          year: rec.year,
          description: rec.overview,
          tagline: rec.tagline,
          runtimeMin: rec.runtimeMin,
          cast: rec.cast,
          genres: rec.genres,
          rating: rec.rating,
          artworkUrl: rec.posterUrl,
          backdropUrl: rec.backdropUrl,
          logoUrl: rec.logoUrl,
        };
      }
      return next;
    });
  }, []);

  const syncRadioState = useCallback(async (settingsToUse?: BridgeSettings) => {
    setIsSyncingRadio(true);
    try {
      const state = await fetchServerRadio(settingsToUse);
      setServerRadioCustom(state.customStations || []);
      setServerRadioOverrides(state.overrides || {});
      setServerHiddenRadioIds(state.hiddenIds || []);
      if (state.bridgeStations) {
        setBridgeRadioStations(state.bridgeStations);
      }
    } catch {
      // Keep cached stations if server temporarily unreachable
    } finally {
      setIsSyncingRadio(false);
    }
  }, []);

  const syncBridge = useCallback(
    async (settingsToUse: BridgeSettings) => {
      if (!settingsToUse.serverUrl.trim()) return;
      setIsSyncing(true);
      setConnectionError(null);
      try {
        await saveServerBridgeConfig(settingsToUse.serverUrl, settingsToUse.token);
        const verify = await verifyBridge(settingsToUse);
        setConnectedServer(verify);
        const [cat, galleryList] = await Promise.all([
          fetchCatalog(settingsToUse, 'all', 250),
          fetchBridgeGallery(settingsToUse),
        ]);
        setCatalog(cat);
        setGalleryBridgeItems(galleryList);
        applyEnrichmentToBridge(cat);
        syncRadioState(settingsToUse);
      } catch (err) {
        setConnectedServer(null);
        setConnectionError(
          err instanceof Error ? err.message : 'Unable to connect to MediaGrabber server.'
        );
      } finally {
        setIsSyncing(false);
      }
    },
    [applyEnrichmentToBridge, syncRadioState]
  );

  const syncLiveTvSources = useCallback(async (m3uUrl: string, epgUrl: string) => {
    const cleanM3u = m3uUrl.trim();
    const cleanEpg = epgUrl.trim();
    if (!cleanM3u && !cleanEpg) return;
    setIsSyncingLiveTv(true);
    try {
      await Promise.all([
        cleanM3u
          ? fetch(`/api/livetv/m3u?url=${encodeURIComponent(cleanM3u)}`)
              .then((r) => (r.ok ? r.json() : null))
              .then((data: { channels?: LiveTvChannel[] } | null) => {
                if (data?.channels) setLiveTvChannels(data.channels);
              })
          : Promise.resolve(),
        cleanEpg
          ? fetch(`/api/livetv/epg?url=${encodeURIComponent(cleanEpg)}`)
              .then((r) => (r.ok ? r.json() : null))
              .then((data: { programs?: LiveTvProgram[] } | null) => {
                if (data?.programs) setLiveTvPrograms(data.programs);
              })
          : Promise.resolve(),
      ]);
    } catch {
      // Errors surfaced in LiveTvView
    } finally {
      setIsSyncingLiveTv(false);
    }
  }, []);

  const syncServerDirectories = useCallback(async () => {
    try {
      const cat = await fetchServerCatalog();
      setServerCatalog(cat);
      const newTotal =
        cat.counts.movies +
        cat.counts.tvShows +
        cat.counts.youtube +
        (cat.counts.gallery || 0) +
        cat.counts.music +
        cat.counts.comics +
        cat.counts.books +
        cat.counts.audiobooks;
      if (prevMediaCountRef.current !== null && newTotal > prevMediaCountRef.current) {
        const added = newTotal - prevMediaCountRef.current;
        addNotification({
          title: 'New Media Indexed',
          body: `${added} new media ${added === 1 ? 'file' : 'files'} added to your server library.`,
          kind: 'media',
          targetPillar: 'home',
        });
      }
      prevMediaCountRef.current = newTotal;
      return cat;
    } catch {
      return null;
    }
  }, [addNotification]);

  const syncAllCatalogs = useCallback(
    async (settingsToUse: BridgeSettings) => {
      setIsSyncing(true);
      try {
        await syncServerDirectories();
        if (settingsToUse.serverUrl.trim() && settingsToUse.token.trim()) {
          await syncBridge(settingsToUse);
        } else {
          await syncRadioState(settingsToUse);
        }
      } finally {
        setIsSyncing(false);
      }
    },
    [syncBridge, syncRadioState, syncServerDirectories]
  );

  // Auto-load server directory config + scan local server folders + optional bridge & Live TV on launch
  useEffect(() => {
    let cancelled = false;
    const loadInitialConfig = async (attempt = 0) => {
      try {
        const res = await fetchServerConfig();
        if (cancelled) return;
        setServerConfig(res.config);
        setServerConfigLoaded(true);
        setServerPlatform(res.platform);
        setServerConfigPath(res.configPath);
        if (res.config.transcoding) {
          setTranscodingConfig(res.config.transcoding);
        }
        if (res.config.bridgeUrl && !bridgeSettings.serverUrl) {
          setBridgeSettings((prev) => ({
            ...prev,
            serverUrl: res.config.bridgeUrl || prev.serverUrl,
          }));
        }
        if (res.config.liveTvM3uUrl || res.config.liveTvEpgUrl || res.config.youtubeDir) {
          setBridgeSettings((prev) => ({
            ...prev,
            liveTvM3uUrl: res.config.liveTvM3uUrl || prev.liveTvM3uUrl,
            liveTvEpgUrl: res.config.liveTvEpgUrl || prev.liveTvEpgUrl,
            youtubeFolderName: res.config.youtubeDir || prev.youtubeFolderName,
          }));
          if (res.config.liveTvM3uUrl || res.config.liveTvEpgUrl) {
            syncLiveTvSources(
              res.config.liveTvM3uUrl || bridgeSettings.liveTvM3uUrl,
              res.config.liveTvEpgUrl || bridgeSettings.liveTvEpgUrl
            );
          }
        }
      } catch {
        if (!cancelled && attempt < 2) {
          window.setTimeout(() => loadInitialConfig(attempt + 1), 1200);
        }
      }
    };
    loadInitialConfig();

    syncServerDirectories();
    syncRadioState(bridgeSettings);

    if (bridgeSettings.autoConnect && bridgeSettings.token.trim()) {
      syncBridge(bridgeSettings);
    }
    if (bridgeSettings.liveTvM3uUrl || bridgeSettings.liveTvEpgUrl) {
      syncLiveTvSources(bridgeSettings.liveTvM3uUrl, bridgeSettings.liveTvEpgUrl);
    }
    return () => {
      cancelled = true;
    };
  }, []);

  const handleRefreshAllMetadata = useCallback(async () => {
    setIsRefreshingMetadata(true);
    try {
      const res = await refreshAllMetadata(false, false);
      setServerCatalog(res.catalog);
      if (catalog) {
        await applyEnrichmentToBridge(catalog);
      }
    } catch {
      // Ignore transient error
    } finally {
      setIsRefreshingMetadata(false);
    }
  }, [applyEnrichmentToBridge, catalog]);

  const handleSaveServerConfig = async (next: Partial<ServerDirectoryConfig>) => {
    setIsSavingServerConfig(true);
    setServerSaveMessage(null);
    try {
      const res = await saveServerConfig(next);
      setServerConfig(res.config);
      setServerConfigLoaded(true);
      if (res.configPath) setServerConfigPath(res.configPath);
      setServerCatalog(res.catalog);
      if (res.config.youtubeDir) {
        setBridgeSettings((prev) => ({
          ...prev,
          youtubeFolderName: res.config.youtubeDir,
        }));
      }
      const total =
        res.catalog.counts.movies +
        res.catalog.counts.tvShows +
        res.catalog.counts.youtube +
        res.catalog.counts.music +
        res.catalog.counts.comics +
        res.catalog.counts.books +
        res.catalog.counts.audiobooks;
      setServerSaveMessage(
        `Saved persistently to ${res.configPath || serverConfigPath} & indexed ${total} media files.`
      );
    } catch (err) {
      setServerSaveMessage(
        err instanceof Error ? err.message : 'Failed to save server folder configuration.'
      );
    } finally {
      setIsSavingServerConfig(false);
    }
  };

  const handleSaveAndTestSettings = async (next: BridgeSettings) => {
    setBridgeSettings(next);
    await syncBridge(next);
  };

  const handleSaveSourcesAndLiveTv = async (next: BridgeSettings) => {
    setBridgeSettings(next);
    await syncLiveTvSources(next.liveTvM3uUrl, next.liveTvEpgUrl);
  };

  const effectiveYoutubeFolderHint =
    serverConfig.youtubeDirs?.[0]?.trim() ||
    serverConfig.youtubeDir?.trim() ||
    bridgeSettings.youtubeFolderName?.trim() ||
    connectedServer?.libraries?.youtube ||
    'YouTube';

  const dedupeById = useCallback(
    (lists: MediaItem[][]): MediaItem[] => {
      const map = new Map<string, MediaItem>();
      for (const list of lists) {
        for (const item of list) {
          if (!map.has(item.id)) {
            const patch = bridgeMetadataMap[item.id];
            if (patch) {
              map.set(item.id, {
                ...item,
                title: patch.title || item.title,
                artist:
                  item.artist && item.artist !== 'Unknown Artist' && item.artist !== 'Local Library'
                    ? item.artist
                    : patch.artist || item.artist,
                album:
                  item.album && item.album !== 'Single' && item.album !== 'Singles'
                    ? item.album
                    : patch.album || item.album,
                year: item.year || patch.year,
                description: item.description || patch.description,
                tagline: item.tagline || patch.tagline,
                runtimeMin: item.runtimeMin || patch.runtimeMin,
                cast: item.cast?.length ? item.cast : patch.cast,
                genres: item.genres?.length ? item.genres : patch.genres,
                rating: item.rating || patch.rating,
                artworkUrl: item.artworkUrl || patch.artworkUrl,
                backdropUrl: item.backdropUrl || patch.backdropUrl,
                logoUrl: item.logoUrl || patch.logoUrl,
              });
            } else {
              map.set(item.id, item);
            }
          }
        }
      }
      return Array.from(map.values());
    },
    [bridgeMetadataMap]
  );

  // Merge Server Directories + MediaGrabber catalog + Browser local files
  const cinemaItems = useMemo(
    () =>
      dedupeById([
        serverCatalog?.movies || [],
        serverCatalog?.tvShows || [],
        serverCatalog?.youtube || [],
        catalog?.cinema || [],
        localItems.filter((i) => i.kind === 'cinema'),
      ]),
    [serverCatalog, catalog, localItems, dedupeById]
  );
  const musicItems = useMemo(
    () =>
      dedupeById([
        serverCatalog?.music || [],
        catalog?.music || [],
        localItems.filter((i) => i.kind === 'music'),
      ]),
    [serverCatalog, catalog, localItems, dedupeById]
  );
  const audiobookItems = useMemo(
    () =>
      dedupeById([
        serverCatalog?.audiobooks || [],
        catalog?.audiobooks || [],
        localItems.filter((i) => i.kind === 'audiobook'),
      ]),
    [serverCatalog, catalog, localItems, dedupeById]
  );
  const bookItems = useMemo(
    () =>
      dedupeById([
        serverCatalog?.comics || [],
        serverCatalog?.books || [],
        catalog?.books || [],
        localItems.filter((i) => i.kind === 'book'),
      ]),
    [serverCatalog, catalog, localItems, dedupeById]
  );

  const shortsAndGalleryItems = useMemo(
    () =>
      dedupeById([
        serverCatalog?.gallery || [],
        galleryBridgeItems,
        cinemaItems.filter((i) => isShortOrVerticalItem(i)),
      ]),
    [serverCatalog, galleryBridgeItems, cinemaItems, dedupeById]
  );

  const youtubeSourceShortsCount = useMemo(
    () => shortsAndGalleryItems.filter((i) => i.sourceLibrary === 'youtube').length,
    [shortsAndGalleryItems]
  );

  const handleOrganizeShortsToGallery = useCallback(async () => {
    setIsOrganizingShorts(true);
    setShortsOrganizeNotice(null);
    try {
      const res = await organizeShortsToGallery();
      if (res.catalog) setServerCatalog(res.catalog);
      if (res.movedCount > 0) {
        setShortsOrganizeNotice(
          `Moved ${res.movedCount} Short${res.movedCount > 1 ? 's' : ''} into ${res.targetDir}`
        );
      } else if (res.errors.length > 0) {
        setShortsOrganizeNotice(`Completed with warnings: ${res.errors[0]}`);
      } else {
        setShortsOrganizeNotice('All detected Shorts are already in your Gallery folder.');
      }
    } catch (err) {
      setShortsOrganizeNotice(
        err instanceof Error ? err.message : 'Unable to move YouTube Shorts into Gallery.'
      );
    } finally {
      setIsOrganizingShorts(false);
    }
  }, []);

  const serverTotalCount = serverCatalog
    ? serverCatalog.counts.movies +
      serverCatalog.counts.tvShows +
      serverCatalog.counts.youtube +
      (serverCatalog.counts.gallery || 0) +
      serverCatalog.counts.music +
      serverCatalog.counts.comics +
      serverCatalog.counts.books +
      serverCatalog.counts.audiobooks
    : 0;

  const effectiveHiddenIds = useMemo(
    () => Array.from(new Set([...serverHiddenRadioIds, ...hiddenRadioIds])),
    [serverHiddenRadioIds, hiddenRadioIds]
  );
  const hiddenSet = useMemo(() => new Set(effectiveHiddenIds), [effectiveHiddenIds]);

  const radioStations = useMemo(() => {
    const serverStations = [...bridgeRadioStations, ...(catalog?.radio || [])];
    const seen = new Set<string>();
    const merged: RadioStation[] = [];
    for (const s of [
      ...serverRadioCustom,
      ...customStations,
      ...serverStations,
      ...PUBLIC_RADIO_PRESETS,
    ]) {
      if (hiddenSet.has(s.id)) continue;
      const srvPatch = serverRadioOverrides[s.id];
      const logoOverride = radioLogoOverrides[s.id];
      const mergedStation: RadioStation = {
        ...s,
        ...(srvPatch || {}),
        ...(logoOverride !== undefined && !srvPatch?.favicon
          ? { favicon: logoOverride || undefined }
          : {}),
      };
      const key = `${mergedStation.id}::${mergedStation.url.toLowerCase()}`;
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(mergedStation);
      }
    }
    return merged;
  }, [
    bridgeRadioStations,
    catalog,
    serverRadioCustom,
    customStations,
    hiddenSet,
    serverRadioOverrides,
    radioLogoOverrides,
  ]);

  const handleAddCustomRadioStation = useCallback(
    async (station: Omit<RadioStation, 'id' | 'isCustom'>) => {
      const localStation: RadioStation = {
        ...station,
        id: `custom_${Date.now()}`,
        isCustom: true,
      };
      setServerRadioCustom((prev) => [localStation, ...prev]);
      try {
        const res = await saveServerRadioStation(localStation, bridgeSettings);
        setServerRadioCustom(res.customStations || []);
        setServerRadioOverrides(res.overrides || {});
        setServerHiddenRadioIds(res.hiddenIds || []);
      } catch {
        setCustomStations((prev) => [localStation, ...prev]);
      }
    },
    [bridgeSettings]
  );

  const handleUpdateRadioStation = useCallback(
    async (id: string, updates: Partial<RadioStation>) => {
      setServerRadioOverrides((prev) => ({
        ...prev,
        [id]: { ...(prev[id] || {}), ...updates },
      }));
      setServerRadioCustom((prev) => prev.map((s) => (s.id === id ? { ...s, ...updates } : s)));
      setCustomStations((prev) => prev.map((s) => (s.id === id ? { ...s, ...updates } : s)));
      if (updates.favicon !== undefined) {
        setRadioLogoOverrides((prev) => ({ ...prev, [id]: updates.favicon || '' }));
      }
      setAudioSession((prev) =>
        prev?.mode === 'radio' && prev.station?.id === id
          ? { ...prev, station: { ...prev.station, ...updates } }
          : prev
      );
      try {
        const res = await updateServerRadioStation(id, updates, bridgeSettings);
        setServerRadioCustom(res.customStations || []);
        setServerRadioOverrides(res.overrides || {});
        setServerHiddenRadioIds(res.hiddenIds || []);
      } catch {
        // Already updated optimistically
      }
    },
    [bridgeSettings]
  );

  const handleDeleteRadioStation = useCallback(
    async (id: string) => {
      setCustomStations((prev) => prev.filter((s) => s.id !== id));
      setServerRadioCustom((prev) => prev.filter((s) => s.id !== id));
      setHiddenRadioIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
      setServerHiddenRadioIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
      if (audioSession?.mode === 'radio' && audioSession.station?.id === id) {
        const el = audioRef.current;
        if (el) {
          el.pause();
          el.removeAttribute('src');
          el.load();
        }
        setAudioSession(null);
        setIsAudioPlaying(false);
        setRadioNowPlaying(null);
      }
      try {
        const res = await deleteServerRadioStation(id, bridgeSettings);
        setServerRadioCustom(res.customStations || []);
        setServerRadioOverrides(res.overrides || {});
        setServerHiddenRadioIds(res.hiddenIds || []);
      } catch {
        // Optimistic delete applied
      }
    },
    [audioSession, bridgeSettings]
  );

  const handleRestoreRadioPresets = useCallback(async () => {
    setHiddenRadioIds([]);
    setServerHiddenRadioIds([]);
    try {
      const res = await restoreServerRadioPresets();
      setServerHiddenRadioIds(res.hiddenIds || []);
    } catch {
      // Optimistic restore applied
    }
  }, []);

  const handleOpenAlbumFromTrack = useCallback((track: MediaItem) => {
    const normalized = (track.relativePath || track.filename).replace(/\\/g, '/');
    const parts = normalized.split('/').filter(Boolean);
    const parentFolder = parts.length > 1 ? parts.slice(0, -1).join(' / ') : 'Singles';
    const albumName = track.album?.trim() || parentFolder || 'Singles';
    const artistName = track.artist?.trim() || 'Unknown Artist';
    setShowSpotifyPlayer(false);
    setRequestedMusicAlbum({ album: albumName, artist: artistName });
    setActivePillar('music');
  }, []);

  const handleSaveProgress = useCallback((prog: PlaybackProgress) => {
    setProgressMap((prev) => ({
      ...prev,
      [prog.itemId]: prog,
    }));
  }, []);

  const handleSaveReadingProgress = useCallback((prog: ReadingProgress) => {
    setReadingProgressMap((prev) => ({
      ...prev,
      [prog.itemId]: prog,
    }));
  }, []);

  // Local file & YouTube folder ingestion
  const handleLocalFilesSelected = async (files: FileList | File[], isYouTubeFolder = false) => {
    const fileArr = Array.from(files);
    let pickedFolderRoot = '';
    if (isYouTubeFolder && fileArr.length > 0) {
      const firstRel = (fileArr[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
      pickedFolderRoot = firstRel.split('/').filter(Boolean)[0] || '';
      if (pickedFolderRoot) {
        setBridgeSettings((prev) => ({
          ...prev,
          youtubeFolderName: pickedFolderRoot,
        }));
      }
    }

    const ingested = await ingestLocalFiles(fileArr);
    if (ingested.length === 0) return;
    setLocalItems((prev) => {
      const map = new Map(prev.map((i) => [i.id, i]));
      ingested.forEach((item) => map.set(item.id, item));
      return Array.from(map.values());
    });

    if (isYouTubeFolder) {
      setActivePillar('youtube');
      return;
    }

    const first = ingested[0];
    if (first && activePillar === 'home') {
      if (first.kind === 'cinema') {
        if (isYouTubeItem(first, pickedFolderRoot || effectiveYoutubeFolderHint)) {
          setActivePillar('youtube');
        } else {
          setActivePillar(isTvEpisode(first) ? 'tv' : 'movies');
        }
      } else if (first.kind === 'music') {
        setActivePillar('music');
      } else if (
        first.extension.toLowerCase() === '.cbz' ||
        first.extension.toLowerCase() === '.cbr'
      ) {
        setActivePillar('comics');
      } else {
        setActivePillar('books');
      }
    }
  };

  // Music / Audiobook / Radio Audio Engine controls
  const startTrack = useCallback(
    async (track: MediaItem, queue: MediaItem[]) => {
      const idx = Math.max(
        0,
        queue.findIndex((t) => t.id === track.id)
      );
      setRadioNowPlaying(null);
      setAudioSession({
        mode: track.kind === 'audiobook' ? 'audiobook' : 'music',
        item: track,
        queue,
        queueIndex: idx,
      });

      const el = audioRef.current;
      if (el) {
        audioTranscodedRef.current = null;
        const ext = track.extension.toLowerCase();
        const needsAudioTranscode =
          !track.isLocal &&
          transcodingConfig?.enabled !== false &&
          (ext === '.wma' || ext === '.alac' || ext === '.ape');
        el.src = needsAudioTranscode
          ? buildTranscodeUrl(track, { kind: 'audio' })
          : track.streamUrl;
        if (needsAudioTranscode) {
          audioTranscodedRef.current = track.id;
        }
        el.playbackRate = track.kind === 'audiobook' ? audiobookRate : 1;
        const saved = progressMap[track.id];
        el.onloadedmetadata = () => {
          setAudioDuration(el.duration || 0);
          if (
            track.kind === 'audiobook' &&
            saved &&
            saved.positionSec > 5 &&
            saved.positionSec < (el.duration || Infinity) - 10
          ) {
            el.currentTime = saved.positionSec;
          }
        };
        el.play().catch(() => {});
      }

      updateMediaSessionMetadata({
        title: track.title,
        artist: track.artist || 'Unknown Artist',
        album: track.album || (track.kind === 'audiobook' ? 'Audiobook' : 'OmniGrid Studio'),
        artworkUrl: track.artworkUrl || '/src/assets/images/studio_vinyl_deck_1796330623023.jpg',
      });

      if (track.kind === 'music' && !lyricsCache[track.id]) {
        setIsFetchingLyrics(true);
        try {
          const text = await fetchLyricsText(bridgeSettings, track);
          if (text) {
            setLyricsCache((prev) => ({ ...prev, [track.id]: text }));
          }
        } finally {
          setIsFetchingLyrics(false);
        }
      }
    },
    [audiobookRate, bridgeSettings, lyricsCache, progressMap]
  );

  const handleFetchLyricsForTrack = useCallback(
    async (track: MediaItem) => {
      setIsFetchingLyrics(true);
      try {
        const text = await fetchLyricsText(bridgeSettings, track);
        if (text) {
          setLyricsCache((prev) => ({ ...prev, [track.id]: text }));
        }
      } finally {
        setIsFetchingLyrics(false);
      }
    },
    [bridgeSettings]
  );

  const startRadioStation = useCallback((station: RadioStation) => {
    setRadioNowPlaying(null);
    setAudioSession({
      mode: 'radio',
      station,
    });
    setAudioCurrentTime(0);
    setAudioDuration(0);

    const el = audioRef.current;
    if (el) {
      el.playbackRate = 1;
      el.src = `/api/radio/stream?url=${encodeURIComponent(station.url)}`;
      el.play().catch(() => {});
    }

    updateMediaSessionMetadata({
      title: station.name,
      artist: station.tags || 'Live Radio',
      album: 'OmniGrid Radio',
      artworkUrl: station.favicon,
    });
  }, []);

  const pollRadioMetadata = useCallback(
    async (station: RadioStation, forceRefresh = false) => {
      setIsRefreshingRadio(true);
      try {
        const data = await fetchRadioNowPlaying(bridgeSettings, Boolean(connectedServer), {
          url: station.url,
          station_id: station.id.startsWith('preset_') || station.isCustom ? undefined : station.id,
          name: station.name,
          favicon: station.favicon,
          refresh: forceRefresh,
        });
        setRadioNowPlaying(data);
        updateMediaSessionMetadata({
          title: data.trackTitle || data.streamTitle || data.stationName || station.name,
          artist: data.artist || data.stationName || station.name,
          album: data.stationName || station.name,
          artworkUrl: data.artworkUrl || data.stationFavicon || station.favicon,
        });
      } catch {
        // Keep current metadata if transient network blip occurs
      } finally {
        setIsRefreshingRadio(false);
      }
    },
    [bridgeSettings, connectedServer]
  );

  // Poll ICY metadata periodically while a radio station is active
  useEffect(() => {
    if (audioSession?.mode !== 'radio' || !audioSession.station) return;
    const station = audioSession.station;
    pollRadioMetadata(station, false);

    const intervalMs = Math.max(8, bridgeSettings.radioPollIntervalSec) * 1000;
    const timer = window.setInterval(() => {
      pollRadioMetadata(station, false);
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [
    audioSession?.mode,
    audioSession?.station?.id,
    bridgeSettings.radioPollIntervalSec,
    pollRadioMetadata,
  ]);

  const toggleAudioPlay = useCallback(() => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) el.play().catch(() => {});
    else el.pause();
  }, []);

  const handleNextTrack = useCallback(() => {
    if (!audioSession || audioSession.mode === 'radio' || !audioSession.queue?.length) return;
    const queue = audioSession.queue;
    const currentIdx = audioSession.queueIndex ?? 0;
    let nextIdx = currentIdx + 1;

    if (shuffle && queue.length > 1) {
      nextIdx = Math.floor(Math.random() * queue.length);
    } else if (nextIdx >= queue.length) {
      if (repeatMode === 'all') nextIdx = 0;
      else return;
    }
    startTrack(queue[nextIdx], queue);
  }, [audioSession, repeatMode, shuffle, startTrack]);

  const handlePrevTrack = useCallback(() => {
    if (!audioSession || audioSession.mode === 'radio' || !audioSession.queue?.length) return;
    const el = audioRef.current;
    if (el && el.currentTime > 3) {
      el.currentTime = 0;
      return;
    }
    const queue = audioSession.queue;
    const currentIdx = audioSession.queueIndex ?? 0;
    const prevIdx = currentIdx > 0 ? currentIdx - 1 : queue.length - 1;
    startTrack(queue[prevIdx], queue);
  }, [audioSession, startTrack]);

  const handleSeekAudio = useCallback((timeSec: number) => {
    const el = audioRef.current;
    if (!el) return;
    el.currentTime = Math.max(0, timeSec);
    setAudioCurrentTime(el.currentTime);
  }, []);

  const handleSkipDelta = useCallback((deltaSec: number) => {
    const el = audioRef.current;
    if (!el) return;
    el.currentTime = Math.max(0, Math.min(el.duration || Infinity, el.currentTime + deltaSec));
  }, []);

  // Wire OS lockscreen / CarPlay MediaSession action handlers
  useEffect(() => {
    bindMediaSessionHandlers({
      onPlay: () => audioRef.current?.play().catch(() => {}),
      onPause: () => audioRef.current?.pause(),
      onNextTrack: audioSession?.mode === 'music' ? handleNextTrack : undefined,
      onPreviousTrack: audioSession?.mode === 'music' ? handlePrevTrack : undefined,
      onSeekTo: audioSession?.mode !== 'radio' ? handleSeekAudio : undefined,
      onSeekForward:
        audioSession?.mode === 'audiobook' ? (off) => handleSkipDelta(off || 30) : undefined,
      onSeekBackward:
        audioSession?.mode === 'audiobook' ? (off) => handleSkipDelta(-(off || 15)) : undefined,
    });
  }, [audioSession?.mode, handleNextTrack, handlePrevTrack, handleSeekAudio, handleSkipDelta]);

  // Keep volume & audiobook speed synced to <audio>
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.volume = audioVolume;
    el.muted = audioMuted;
  }, [audioVolume, audioMuted]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el || audioSession?.mode !== 'audiobook') return;
    el.playbackRate = audiobookRate;
  }, [audiobookRate, audioSession?.mode]);

  const {
    movies: movieItems,
    tvShows: tvShowItems,
    youtubeVideos: youtubeDownloadedItems,
  } = useMemo(
    () => splitCinemaCategories(cinemaItems, effectiveYoutubeFolderHint),
    [cinemaItems, effectiveYoutubeFolderHint]
  );

  const navItems: Array<{
    id: PillarId;
    label: string;
    icon: React.ReactNode;
    accent: string;
  }> = [
    { id: 'home', label: 'Home', icon: <Home size={18} />, accent: '#2563EB' },
    { id: 'movies', label: 'Movies', icon: <Film size={18} />, accent: '#2563EB' },
    { id: 'tv', label: 'TV Shows', icon: <Tv size={18} />, accent: '#3B82F6' },
    { id: 'livetv', label: 'Live TV', icon: <Cast size={18} />, accent: '#38BDF8' },
    { id: 'youtube', label: 'YouTube', icon: <Youtube size={18} />, accent: '#EF4444' },
    { id: 'shorts', label: 'Shorts & Gallery', icon: <Smartphone size={18} />, accent: '#EC4899' },
    { id: 'music', label: 'Music', icon: <Music2 size={18} />, accent: '#06B6D4' },
    { id: 'comics', label: 'Comics', icon: <Layers size={18} />, accent: '#A855F7' },
    { id: 'books', label: 'Books & Audio', icon: <BookOpen size={18} />, accent: '#8B5CF6' },
    { id: 'radio', label: 'Live Radio', icon: <Radio size={18} />, accent: '#F59E0B' },
    { id: 'grab', label: 'Remote Grab', icon: <DownloadCloud size={18} />, accent: '#2563EB' },
    { id: 'admin', label: 'Admin Dashboard', icon: <Shield size={18} />, accent: '#10B981' },
    { id: 'settings', label: 'Settings', icon: <Settings size={18} />, accent: '#94A3B8' },
  ];

  const activeLyricsText =
    audioSession?.item?.id
      ? lyricsCache[audioSession.item.id] || audioSession.item.localLyricsText || null
      : null;

  const globalResults = useMemo(() => {
    const q = globalQuery.trim().toLowerCase();
    if (!q) {
      return {
        media: [] as MediaItem[],
        stations: [] as RadioStation[],
        channels: [] as YouTubeChannel[],
        liveTv: [] as LiveTvChannel[],
      };
    }
    const media = [...cinemaItems, ...musicItems, ...bookItems, ...audiobookItems]
      .filter(
        (i) =>
          i.title.toLowerCase().includes(q) ||
          (i.artist || '').toLowerCase().includes(q) ||
          (i.album || '').toLowerCase().includes(q)
      )
      .slice(0, 6);
    const stations = radioStations
      .filter((s) => s.name.toLowerCase().includes(q) || (s.tags || '').toLowerCase().includes(q))
      .slice(0, 4);
    const channels = youtubeChannels
      .filter((c) => c.title.toLowerCase().includes(q) || c.handle.toLowerCase().includes(q))
      .slice(0, 4);
    const liveTv = liveTvChannels
      .filter(
        (c) =>
          c.name.toLowerCase().includes(q) || (c.group || '').toLowerCase().includes(q)
      )
      .slice(0, 4);
    return { media, stations, channels, liveTv };
  }, [
    globalQuery,
    cinemaItems,
    musicItems,
    bookItems,
    audiobookItems,
    radioStations,
    youtubeChannels,
    liveTvChannels,
  ]);

  return (
    <div
      className="flex min-h-screen bg-[#0A0D14] text-[#F1F5F9]"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer.files?.length) {
          handleLocalFilesSelected(e.dataTransfer.files);
        }
      }}
    >
      {/* Hidden Shared HTML5 Audio Element */}
      <audio
        ref={audioRef}
        onPlay={() => {
          setIsAudioPlaying(true);
          updateMediaSessionPlaybackState('playing');
        }}
        onPause={() => {
          setIsAudioPlaying(false);
          updateMediaSessionPlaybackState('paused');
        }}
        onTimeUpdate={() => {
          const el = audioRef.current;
          if (!el) return;
          setAudioCurrentTime(el.currentTime);
          if (Number.isFinite(el.duration) && el.duration > 0) {
            setAudioDuration(el.duration);
            if (audioSession?.mode !== 'radio') {
              updateMediaSessionPosition(el.duration, el.currentTime, el.playbackRate);
            }
          }
          if (
            audioSession?.mode === 'audiobook' &&
            audioSession.item &&
            Number.isFinite(el.duration) &&
            el.duration > 0
          ) {
            handleSaveProgress({
              itemId: audioSession.item.id,
              kind: 'audiobook',
              title: audioSession.item.title,
              subtitle: audioSession.item.artist || 'Audiobook',
              artworkUrl: audioSession.item.artworkUrl,
              positionSec: el.currentTime,
              durationSec: el.duration,
              updatedAt: Date.now(),
            });
          }
        }}
        onEnded={() => {
          if (audioSession?.mode === 'music') {
            if (repeatMode === 'one' && audioRef.current) {
              audioRef.current.currentTime = 0;
              audioRef.current.play().catch(() => {});
            } else {
              handleNextTrack();
            }
          } else {
            setIsAudioPlaying(false);
            updateMediaSessionPlaybackState('paused');
          }
        }}
        onError={() => {
          const el = audioRef.current;
          const item = audioSession?.item;
          if (
            el &&
            item &&
            !item.isLocal &&
            audioSession?.mode !== 'radio' &&
            transcodingConfig?.enabled !== false &&
            audioTranscodedRef.current !== item.id
          ) {
            audioTranscodedRef.current = item.id;
            el.src = buildTranscodeUrl(item, { kind: 'audio' });
            el.play().catch(() => {});
          }
        }}
      />

      {/* General Local Files Picker */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".mp4,.mkv,.webm,.mov,.m4v,.mp3,.flac,.m4a,.opus,.ogg,.wav,.aac,.lrc,.vtt,.srt,.epub,.pdf,.cbz,.cbr,.mobi,.azw3,.m4b"
        onChange={(e) => {
          if (e.target.files?.length) {
            handleLocalFilesSelected(e.target.files, false);
            e.target.value = '';
          }
        }}
        className="hidden"
      />

      {/* Mobile Sidebar Overlay */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      {/* Left Sidebar Navigation */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-[#1E293B] bg-[#07090F] transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between border-b border-[#1E293B] px-5 py-4">
          <button
            type="button"
            onClick={() => {
              setActivePillar('home');
              setMobileNavOpen(false);
            }}
            className="flex items-center gap-3 text-left"
          >
            <img
              src="/omnigrid-logo.svg"
              alt="OmniGrid Logo"
              className="h-9 w-9 rounded-lg border border-[#1E293B] object-cover"
            />
            <span className="font-display text-lg font-bold tracking-tight text-[#F1F5F9] whitespace-nowrap shrink-0">
              OmniGrid
            </span>
          </button>

          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close Navigation"
            className="rounded-lg p-1 text-[#94A3B8] hover:text-white lg:hidden"
          >
            <X size={18} />
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto p-3">
          {navItems.map((item) => {
            const isActive = activePillar === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActivePillar(item.id);
                  setMobileNavOpen(false);
                }}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-[#111622] text-[#F1F5F9]'
                    : 'text-[#94A3B8] hover:bg-[#111622]/60 hover:text-[#F1F5F9]'
                }`}
              >
                <span style={{ color: isActive ? item.accent : undefined }}>{item.icon}</span>
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Bottom Connection & Library Summary */}
        <div className="border-t border-[#1E293B] p-4">
          <button
            type="button"
            onClick={() => {
              setActivePillar('settings');
              setMobileNavOpen(false);
            }}
            className="w-full rounded-lg border border-[#1E293B] bg-[#111622] p-3 text-left transition-colors hover:border-[#2563EB]/60"
          >
            <p className="truncate text-xs font-medium text-[#F1F5F9]">
              {connectedServer
                ? `${connectedServer.engine} ${connectedServer.version}`
                : serverTotalCount > 0
                ? `${serverTotalCount} Server Files Indexed`
                : 'Configure Folders & Bridge'}
            </p>
            <p className="font-mono-data mt-0.5 truncate text-[11px] text-[#94A3B8]">
              {connectedServer
                ? bridgeSettings.serverUrl
                : serverTotalCount > 0
                ? `${serverPlatform === 'win32' ? 'Windows' : 'Linux'} Media Server`
                : 'Set folders in Settings'}
            </p>
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Floating Translucent Streaming Top Bar */}
        <header className="sticky top-0 z-30 flex items-center justify-between gap-4 border-b border-[#1E293B]/80 bg-[#0A0D14]/80 px-4 py-3 backdrop-blur-xl lg:px-8">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open Navigation"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#F1F5F9] lg:hidden"
            >
              <Menu size={18} />
            </button>

            <div className="relative w-full max-w-md">
              <Search
                size={15}
                className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-[#94A3B8]"
              />
              <input
                type="search"
                value={globalQuery}
                onChange={(e) => setGlobalQuery(e.target.value)}
                placeholder="Search cinema, Live TV, YouTube, music, books..."
                className="h-9 w-full rounded-full border border-[#1E293B] bg-[#111622]/90 pr-4 pl-10 text-sm text-[#F1F5F9] placeholder:text-[#94A3B8]/60 transition-colors focus:border-[#2563EB]"
              />

              {globalQuery.trim().length > 0 && (
                <div className="absolute top-11 right-0 left-0 z-50 max-h-80 overflow-y-auto rounded-xl border border-[#1E293B] bg-[#0B0F18] p-2 shadow-2xl">
                  {globalResults.media.length === 0 &&
                  globalResults.stations.length === 0 &&
                  globalResults.channels.length === 0 &&
                  globalResults.liveTv.length === 0 ? (
                    <p className="px-3 py-4 text-center text-xs text-[#94A3B8]">
                      No matches for "{globalQuery}"
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {globalResults.liveTv.map((ch) => (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => {
                            setGlobalQuery('');
                            setPendingLiveTvChannelId(ch.id);
                            setActivePillar('livetv');
                          }}
                          className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-xs hover:bg-[#161D2D]"
                        >
                          <span className="truncate font-medium text-[#F1F5F9]">{ch.name}</span>
                          <span className="font-mono-data shrink-0 uppercase text-[#38BDF8]">
                            Live TV
                          </span>
                        </button>
                      ))}
                      {globalResults.channels.map((ch) => (
                        <button
                          key={ch.channelId}
                          type="button"
                          onClick={() => {
                            setGlobalQuery('');
                            setActivePillar('youtube');
                          }}
                          className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-xs hover:bg-[#161D2D]"
                        >
                          <span className="truncate font-medium text-[#F1F5F9]">
                            {ch.title} ({ch.handle})
                          </span>
                          <span className="font-mono-data shrink-0 uppercase text-[#EF4444]">
                            YouTube
                          </span>
                        </button>
                      ))}
                      {globalResults.media.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setGlobalQuery('');
                            if (item.kind === 'cinema') {
                              setDetailMediaItem(item);
                            } else if (item.kind === 'music') {
                              setActivePillar('music');
                              startTrack(item, musicItems);
                            } else if (item.kind === 'audiobook') {
                              setDetailMediaItem(item);
                            } else {
                              setDetailMediaItem(item);
                            }
                          }}
                          className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-xs hover:bg-[#161D2D]"
                        >
                          <span className="truncate font-medium text-[#F1F5F9]">
                            {item.title}
                          </span>
                          <span className="font-mono-data shrink-0 uppercase text-[#94A3B8]">
                            {item.kind}
                          </span>
                        </button>
                      ))}
                      {globalResults.stations.map((station) => (
                        <button
                          key={station.id}
                          type="button"
                          onClick={() => {
                            setGlobalQuery('');
                            setActivePillar('radio');
                            startRadioStation(station);
                          }}
                          className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-xs hover:bg-[#161D2D]"
                        >
                          <span className="truncate font-medium text-[#F1F5F9]">
                            {station.name}
                          </span>
                          <span className="font-mono-data shrink-0 uppercase text-[#F59E0B]">
                            Radio
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton compact />

            {/* Notifications Bell & Inbox Popover */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowNotifPanel((v) => !v);
                  if (unreadCount > 0) markAllRead();
                }}
                aria-label="Notifications"
                className="relative flex h-9 w-9 items-center justify-center rounded-full border border-[#1E293B] bg-[#111622] text-[#CBD5E1] hover:border-[#2563EB] hover:text-white"
              >
                <Bell size={15} />
                {unreadCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#EC4899] px-1 font-mono-data text-[10px] font-bold text-white">
                    {unreadCount}
                  </span>
                )}
              </button>

              {showNotifPanel && (
                <div className="absolute top-11 right-0 z-50 w-80 overflow-hidden rounded-2xl border border-[#1E293B] bg-[#0B0F18] shadow-2xl">
                  <div className="flex items-center justify-between border-b border-[#1E293B] px-4 py-3">
                    <span className="font-display text-xs font-bold text-[#F1F5F9]">
                      Notifications ({notifications.length})
                    </span>
                    <div className="flex items-center gap-2">
                      {!notificationsEnabled && (
                        <button
                          type="button"
                          onClick={() => toggleNotifications(true)}
                          className="text-[11px] font-semibold text-[#38BDF8] hover:underline"
                        >
                          Enable Push
                        </button>
                      )}
                      {notifications.length > 0 && (
                        <button
                          type="button"
                          onClick={clearNotifications}
                          className="text-[11px] text-[#94A3B8] hover:text-white"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="max-h-72 divide-y divide-[#1E293B]/70 overflow-y-auto">
                    {notifications.length === 0 ? (
                      <p className="px-4 py-6 text-center text-xs text-[#94A3B8]">
                        No notifications yet. New media scans and Live TV reminders appear here.
                      </p>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => {
                            if (n.targetPillar) setActivePillar(n.targetPillar);
                            setShowNotifPanel(false);
                          }}
                          className="block w-full px-4 py-3 text-left hover:bg-[#111622]"
                        >
                          <p className="text-xs font-semibold text-[#F1F5F9]">{n.title}</p>
                          <p className="mt-0.5 text-[11px] text-[#94A3B8]">{n.body}</p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => syncAllCatalogs(bridgeSettings)}
              disabled={isSyncing}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-[#1E293B] bg-[#111622] px-3.5 py-1.5 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw size={13} className={isSyncing ? 'animate-spin' : ''} />
              Rescan Server
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="hidden md:inline-flex items-center gap-1.5 rounded-full bg-[#2563EB] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
            >
              <FolderOpen size={14} />
              Open Local Media
            </button>
          </div>
        </header>

        {/* Active Pillar Viewport */}
        <main
          className={`mx-auto w-full max-w-7xl flex-1 px-4 pt-5 lg:px-8 ${
            audioSession ? 'pb-36 lg:pb-24' : 'pb-24 lg:pb-8'
          }`}
        >
          {activePillar === 'home' && (
            <HomeHub
              connectedServer={connectedServer}
              hasServerMedia={serverTotalCount > 0}
              cinemaItems={cinemaItems}
              shortsItems={shortsAndGalleryItems}
              musicItems={musicItems}
              audiobookItems={audiobookItems}
              bookItems={bookItems}
              radioStations={radioStations}
              youtubeChannels={youtubeChannels}
              youtubeFolderHint={effectiveYoutubeFolderHint}
              liveTvChannels={liveTvChannels}
              liveTvPrograms={liveTvPrograms}
              progressList={Object.values(progressMap)}
              onNavigate={setActivePillar}
              onPlayCinema={(item) => {
                setPendingVideoQuality(undefined);
                setActiveVideo(item);
              }}
              onOpenDetail={(item) => setDetailMediaItem(item)}
              onPlayMusic={(item) => {
                setActivePillar('music');
                startTrack(item, musicItems);
              }}
              onPlayAudiobook={(item) => {
                setActivePillar('books');
                startTrack(item, audiobookItems);
              }}
              onPlayRadio={(station) => {
                setActivePillar('radio');
                startRadioStation(station);
              }}
              onPlayLiveTv={(ch) => {
                setPendingLiveTvChannelId(ch.id);
                setActivePillar('livetv');
              }}
              onOpenBook={(item) => {
                const isComic =
                  item.sourceLibrary === 'comics' ||
                  item.extension.toLowerCase() === '.cbz' ||
                  item.extension.toLowerCase() === '.cbr';
                setActivePillar(isComic ? 'comics' : 'books');
                setExternalOpenBook(item);
              }}
              onOpenLocalFiles={() => fileInputRef.current?.click()}
            />
          )}

          {(activePillar === 'movies' || activePillar === 'tv') && (
            <CinemaView
              key={activePillar}
              mode={activePillar}
              items={activePillar === 'movies' ? movieItems : tvShowItems}
              progressMap={progressMap}
              isRefreshingMetadata={isRefreshingMetadata}
              onSelectVideo={(item) => setDetailMediaItem(item)}
              onQuickPlay={(item) => {
                setPendingVideoQuality(undefined);
                setActiveVideo(item);
              }}
              onEditMetadata={(item) => setEditingMetadataItem(item)}
              onOpenLocalFiles={() => fileInputRef.current?.click()}
              onGoToSettings={() => setActivePillar('settings')}
              onRefreshMetadata={handleRefreshAllMetadata}
            />
          )}

          {activePillar === 'livetv' && (
            <LiveTvView
              channels={liveTvChannels}
              programs={liveTvPrograms}
              reminders={reminders}
              bridgeSettings={bridgeSettings}
              connectedServer={connectedServer}
              initialChannelId={pendingLiveTvChannelId}
              onClearInitialChannel={() => setPendingLiveTvChannelId(null)}
              onSetChannels={setLiveTvChannels}
              onAddChannel={(channel) =>
                setLiveTvChannels((prev) => [channel, ...prev.filter((c) => c.id !== channel.id)])
              }
              onRemoveChannel={(channelId) =>
                setLiveTvChannels((prev) => prev.filter((c) => c.id !== channelId))
              }
              onSetPrograms={setLiveTvPrograms}
              onToggleReminder={toggleReminder}
              onUpdateBridgeSettings={setBridgeSettings}
              onGoToSettings={() => setActivePillar('settings')}
            />
          )}

          {activePillar === 'youtube' && (
            <YouTubeView
              channels={youtubeChannels}
              downloadedVideos={youtubeDownloadedItems}
              youtubeFolderHint={effectiveYoutubeFolderHint}
              serverYoutubeDir={
                serverConfig.youtubeDirs && serverConfig.youtubeDirs.length > 0
                  ? serverConfig.youtubeDirs.join(' · ')
                  : serverConfig.youtubeDir
              }
              bridgeSettings={bridgeSettings}
              connectedServer={connectedServer}
              onAddChannel={(channel) =>
                setYoutubeChannels((prev) => {
                  const filtered = prev.filter((c) => c.channelId !== channel.channelId);
                  return [channel, ...filtered];
                })
              }
              onRemoveChannel={(channelId) =>
                setYoutubeChannels((prev) => prev.filter((c) => c.channelId !== channelId))
              }
              onRefreshChannel={async (channel) => {
                try {
                  const res = await fetch(
                    `/api/youtube/channel?q=${encodeURIComponent(channel.url)}&refresh=1`
                  );
                  if (!res.ok) return;
                  const updated = (await res.json()) as YouTubeChannel;
                  setYoutubeChannels((prev) =>
                    prev.map((c) => (c.channelId === updated.channelId ? updated : c))
                  );
                } catch {
                  // Ignore refresh error
                }
              }}
              onGoToSettings={() => setActivePillar('settings')}
              onOpenLocalVideos={() => fileInputRef.current?.click()}
              onPlayDownloadedVideo={(item) => setDetailMediaItem(item)}
              onRefreshCatalog={() => syncAllCatalogs(bridgeSettings)}
            />
          )}

          {activePillar === 'shorts' && (
            <ShortsView
              items={shortsAndGalleryItems}
              hasGalleryDir={Boolean(
                serverConfig.galleryDir ||
                  (serverConfig.galleryDirs && serverConfig.galleryDirs.length > 0) ||
                  connectedServer?.libraries?.gallery
              )}
              youtubeShortsCount={youtubeSourceShortsCount}
              isRefreshing={isSyncing}
              isOrganizing={isOrganizingShorts}
              organizeNotice={shortsOrganizeNotice}
              onOpenDetail={(item) => setDetailMediaItem(item)}
              onEditMetadata={(item) => setEditingMetadataItem(item)}
              onOpenTheater={(item) => {
                setPendingVideoQuality(undefined);
                setActiveVideo(item);
              }}
              onRefresh={() => syncAllCatalogs(bridgeSettings)}
              onOrganizeToGallery={handleOrganizeShortsToGallery}
              onGoToSettings={() => setActivePillar('settings')}
              onOpenLocalFiles={() => fileInputRef.current?.click()}
            />
          )}

          {activePillar === 'music' && (
            <MusicView
              tracks={musicItems}
              activeTrack={audioSession?.mode === 'music' ? audioSession.item || null : null}
              isPlaying={audioSession?.mode === 'music' && isAudioPlaying}
              currentTime={audioSession?.mode === 'music' ? audioCurrentTime : 0}
              lyricsText={activeLyricsText}
              isRefreshingMetadata={isRefreshingMetadata}
              isFetchingLyrics={isFetchingLyrics}
              requestedAlbumKey={requestedMusicAlbum}
              onClearRequestedAlbum={() => setRequestedMusicAlbum(null)}
              onOpenFullPlayer={() => setShowSpotifyPlayer(true)}
              onPlayTrack={(track, queue) => startTrack(track, queue)}
              onTogglePlay={toggleAudioPlay}
              onSeekTo={handleSeekAudio}
              onAttachLocalLyrics={(trackId, text) =>
                setLyricsCache((prev) => ({ ...prev, [trackId]: text }))
              }
              onFetchLyrics={handleFetchLyricsForTrack}
              onOpenLocalFiles={() => fileInputRef.current?.click()}
              onRefreshMetadata={handleRefreshAllMetadata}
            />
          )}

          {activePillar === 'radio' && (
            <RadioView
              stations={radioStations}
              activeStation={audioSession?.mode === 'radio' ? audioSession.station || null : null}
              nowPlaying={radioNowPlaying}
              isPlaying={audioSession?.mode === 'radio' && isAudioPlaying}
              isRefreshingMeta={isRefreshingRadio}
              isSyncingBridge={isSyncingRadio}
              pollIntervalSec={bridgeSettings.radioPollIntervalSec}
              hiddenCount={effectiveHiddenIds.length}
              onPlayStation={startRadioStation}
              onTogglePlay={toggleAudioPlay}
              onRefreshNowPlaying={() => {
                if (audioSession?.station) pollRadioMetadata(audioSession.station, true);
              }}
              onSyncBridge={() => syncRadioState(bridgeSettings)}
              onAddCustomStation={handleAddCustomRadioStation}
              onDeleteStation={handleDeleteRadioStation}
              onUpdateStation={handleUpdateRadioStation}
              onRestoreHiddenPresets={handleRestoreRadioPresets}
            />
          )}

          {(activePillar === 'comics' || activePillar === 'books') && (
            <LibraryView
              initialFilter={activePillar === 'comics' ? 'comics' : 'all'}
              books={bookItems}
              audiobooks={audiobookItems}
              bridgeSettings={bridgeSettings}
              activeAudiobook={
                audioSession?.mode === 'audiobook' ? audioSession.item || null : null
              }
              isPlaying={audioSession?.mode === 'audiobook' && isAudioPlaying}
              progressMap={progressMap}
              readingProgressMap={readingProgressMap}
              onPlayAudiobook={(book) => startTrack(book, audiobookItems)}
              onTogglePlay={toggleAudioPlay}
              onSaveReadingProgress={handleSaveReadingProgress}
              onOpenLocalFiles={() => fileInputRef.current?.click()}
              externalOpenBook={externalOpenBook}
              onClearExternalOpenBook={() => setExternalOpenBook(null)}
            />
          )}

          {activePillar === 'grab' && (
            <RemoteGrabView
              bridgeSettings={bridgeSettings}
              connectedServer={connectedServer}
              onGoToSettings={() => setActivePillar('settings')}
              onRefreshCatalog={() => syncBridge(bridgeSettings)}
            />
          )}

          {activePillar === 'admin' && (
            <AdminDashboardView
              onServerCatalogUpdated={(updatedCatalog) => setServerCatalog(updatedCatalog)}
              onRescanAll={() => syncAllCatalogs(bridgeSettings)}
              onTranscodingSaved={(tc) => setTranscodingConfig(tc)}
            />
          )}

          {activePillar === 'settings' && (
            <SettingsView
              settings={bridgeSettings}
              serverConfig={serverConfig}
              serverConfigLoaded={serverConfigLoaded}
              serverPlatform={serverPlatform}
              serverConfigPath={serverConfigPath}
              serverCatalogCounts={serverCatalog?.counts}
              serverCatalogErrors={serverCatalog?.errors}
              connectedServer={connectedServer}
              connectionError={connectionError}
              isConnecting={isSyncing}
              isSavingServerConfig={isSavingServerConfig}
              serverSaveMessage={serverSaveMessage}
              isSyncingLiveTv={isSyncingLiveTv}
              localItemCount={localItems.length}
              liveTvChannelCount={liveTvChannels.length}
              liveTvProgramCount={liveTvPrograms.length}
              notificationsEnabled={notificationsEnabled}
              notificationPermission={permissionState}
              onToggleNotifications={toggleNotifications}
              onTestNotification={() =>
                addNotification({
                  title: 'OmniGrid Test Notification',
                  body: 'Push alerts and in-app notifications are active on this device.',
                  kind: 'system',
                  targetPillar: 'settings',
                })
              }
              onSaveServerConfig={handleSaveServerConfig}
              onSaveAndTest={handleSaveAndTestSettings}
              onSaveSourcesAndLiveTv={handleSaveSourcesAndLiveTv}
              onOpenLocalFiles={() => fileInputRef.current?.click()}
              onClearLocalFiles={() => setLocalItems([])}
            />
          )}
        </main>
      </div>

      {/* Jellyfin-Style Media Detail Page */}
      <MediaDetailModal
        item={detailMediaItem}
        allItems={[...cinemaItems, ...shortsAndGalleryItems, ...bookItems, ...audiobookItems]}
        progressMap={progressMap}
        transcodingConfig={transcodingConfig}
        onClose={() => setDetailMediaItem(null)}
        onPlayVideo={(item, quality) => {
          setPendingVideoQuality(quality);
          setDetailMediaItem(null);
          setActiveVideo(item);
        }}
        onOpenBookOrAudio={(item) => {
          setDetailMediaItem(null);
          if (item.kind === 'audiobook' || item.extension.toLowerCase() === '.m4b') {
            setActivePillar('books');
            startTrack(item, audiobookItems);
          } else {
            const isComic =
              item.sourceLibrary === 'comics' ||
              item.extension.toLowerCase() === '.cbz' ||
              item.extension.toLowerCase() === '.cbr';
            setActivePillar(isComic ? 'comics' : 'books');
            setExternalOpenBook(item);
          }
        }}
        onSelectSuggestion={(nextItem) => setDetailMediaItem(nextItem)}
        onOpenMetadataEditor={(item) => setEditingMetadataItem(item)}
        onMetadataUpdated={(itemId, patch) => {
          setDetailMediaItem((prev) => (prev && prev.id === itemId ? { ...prev, ...patch } : prev));
          setActiveVideo((prev) => (prev && prev.id === itemId ? { ...prev, ...patch } : prev));
          setBridgeMetadataMap((prev) => ({
            ...prev,
            [itemId]: { ...(prev[itemId] || {}), ...patch },
          }));
          syncServerDirectories();
        }}
      />

      {/* Jellyfin-Style Metadata Editor Modal */}
      <MetadataEditorModal
        item={editingMetadataItem}
        onClose={() => setEditingMetadataItem(null)}
        onSaved={(itemId, patch, updatedCatalog) => {
          if (updatedCatalog) {
            setServerCatalog(updatedCatalog);
          } else {
            syncServerDirectories();
          }
          setDetailMediaItem((prev) => (prev && prev.id === itemId ? { ...prev, ...patch } : prev));
          setActiveVideo((prev) => (prev && prev.id === itemId ? { ...prev, ...patch } : prev));
          setBridgeMetadataMap((prev) => ({
            ...prev,
            [itemId]: { ...(prev[itemId] || {}), ...patch },
          }));
          setLocalItems((prev) =>
            prev.map((it) => (it.id === itemId ? { ...it, ...patch } : it))
          );
        }}
      />

      {/* Global Video Theater Modal (Movies, TV, YouTube Folder, Home Recently Added & Search) */}
      <VideoTheaterModal
        activeVideo={activeVideo}
        playlistItems={cinemaItems}
        progressMap={progressMap}
        transcodingConfig={transcodingConfig}
        initialQuality={pendingVideoQuality}
        onSelectVideo={(next) => {
          if (!next) setPendingVideoQuality(undefined);
          setActiveVideo(next);
        }}
        onSaveProgress={handleSaveProgress}
        onMetadataUpdated={(itemId, patch) => {
          setActiveVideo((prev) => (prev && prev.id === itemId ? { ...prev, ...patch } : prev));
          setDetailMediaItem((prev) => (prev && prev.id === itemId ? { ...prev, ...patch } : prev));
          setBridgeMetadataMap((prev) => ({
            ...prev,
            [itemId]: { ...(prev[itemId] || {}), ...patch },
          }));
          syncServerDirectories();
        }}
      />

      {/* Spotify-Style Full-Screen Music Player */}
      <SpotifyFullPlayerModal
        isOpen={showSpotifyPlayer}
        session={audioSession}
        isPlaying={isAudioPlaying}
        currentTime={audioCurrentTime}
        duration={audioDuration}
        volume={audioVolume}
        muted={audioMuted}
        shuffle={shuffle}
        repeatMode={repeatMode}
        lyricsText={activeLyricsText}
        isFetchingLyrics={isFetchingLyrics}
        onClose={() => setShowSpotifyPlayer(false)}
        onTogglePlay={toggleAudioPlay}
        onNext={handleNextTrack}
        onPrev={handlePrevTrack}
        onSeek={handleSeekAudio}
        onVolumeChange={(v) => {
          setAudioVolume(v);
          if (v > 0 && audioMuted) setAudioMuted(false);
        }}
        onToggleMute={() => setAudioMuted((m) => !m)}
        onToggleShuffle={() => setShuffle((s) => !s)}
        onCycleRepeat={() =>
          setRepeatMode((m) => (m === 'off' ? 'all' : m === 'all' ? 'one' : 'off'))
        }
        onSelectQueueTrack={(track, queue) => startTrack(track, queue)}
        onGoToAlbum={handleOpenAlbumFromTrack}
        onFetchLyrics={handleFetchLyricsForTrack}
      />

      {/* Persistent Audio Dock */}
      <PersistentAudioDock
        session={audioSession}
        nowPlaying={radioNowPlaying}
        isPlaying={isAudioPlaying}
        currentTime={audioCurrentTime}
        duration={audioDuration}
        volume={audioVolume}
        muted={audioMuted}
        shuffle={shuffle}
        repeatMode={repeatMode}
        playbackRate={audiobookRate}
        onTogglePlay={toggleAudioPlay}
        onNext={handleNextTrack}
        onPrev={handlePrevTrack}
        onSeek={handleSeekAudio}
        onSkipDelta={handleSkipDelta}
        onVolumeChange={(v) => {
          setAudioVolume(v);
          if (v > 0 && audioMuted) setAudioMuted(false);
        }}
        onToggleMute={() => setAudioMuted((m) => !m)}
        onToggleShuffle={() => setShuffle((s) => !s)}
        onCycleRepeat={() =>
          setRepeatMode((m) => (m === 'off' ? 'all' : m === 'all' ? 'one' : 'off'))
        }
        onPlaybackRateChange={setAudiobookRate}
        onOpenLyricsOrDeck={() => {
          if (audioSession?.mode === 'radio') setActivePillar('radio');
          else if (audioSession?.mode === 'audiobook') setActivePillar('books');
          else setActivePillar('music');
        }}
        onOpenFullPlayer={() => setShowSpotifyPlayer(true)}
        onGoToAlbum={handleOpenAlbumFromTrack}
        onClose={() => {
          const el = audioRef.current;
          if (el) {
            el.pause();
            el.removeAttribute('src');
            el.load();
          }
          setAudioSession(null);
          setShowSpotifyPlayer(false);
          setIsAudioPlaying(false);
          setRadioNowPlaying(null);
          updateMediaSessionPlaybackState('none');
        }}
      />

      {/* Thumb-Friendly Mobile Bottom Tab Bar */}
      <nav
        aria-label="Mobile Quick Navigation"
        className="fixed inset-x-0 bottom-0 z-40 flex h-16 items-center justify-around border-t border-[#1E293B] bg-[#07090F]/95 px-2 pb-safe backdrop-blur-xl lg:hidden"
      >
        {(
          [
            { id: 'home', label: 'Home', icon: <Home size={19} />, accent: '#2563EB' },
            { id: 'movies', label: 'Movies', icon: <Film size={19} />, accent: '#2563EB' },
            { id: 'shorts', label: 'Shorts', icon: <Smartphone size={19} />, accent: '#EC4899' },
            { id: 'music', label: 'Music', icon: <Music2 size={19} />, accent: '#06B6D4' },
          ] as const
        ).map((tabItem) => {
          const isActive = activePillar === tabItem.id;
          return (
            <button
              key={tabItem.id}
              type="button"
              onClick={() => {
                setActivePillar(tabItem.id);
                setMobileNavOpen(false);
              }}
              className="flex min-h-[48px] flex-1 flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] font-medium transition-colors"
              style={{ color: isActive ? tabItem.accent : '#94A3B8' }}
            >
              {tabItem.icon}
              <span>{tabItem.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileNavOpen(true)}
          className="flex min-h-[48px] flex-1 flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] font-medium text-[#94A3B8] hover:text-white"
        >
          <Menu size={19} />
          <span>More</span>
        </button>
      </nav>

      <OfflineIndicator />
    </div>
  );
}
