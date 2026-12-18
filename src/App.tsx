import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Bell,
  BookOpen,
  Calendar,
  Cast,
  Dices,
  DownloadCloud,
  Film,
  FolderHeart,
  FolderOpen,
  Gamepad2,
  Headphones,
  Home,
  Inbox,
  Keyboard,
  Layers,
  LayoutGrid,
  Menu,
  MonitorSmartphone,
  Music2,
  Podcast,
  QrCode,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Smartphone,
  Sparkles,
  Tv,
  Upload,
  X,
  Youtube,
} from 'lucide-react';
import {
  ActiveAudioSession,
  AutoWatchConfig,
  BridgeSettings,
  BridgeVerifyResponse,
  CatalogResponse,
  CustomLibraryConfig,
  LibraryVisibilityMode,
  LiveTvChannel,
  LiveTvProgram,
  MediaCollection,
  MediaItem,
  OmniGridThemePreset,
  ParentalPolicy,
  PillarId,
  PlaybackProgress,
  PodcastEpisode,
  PodcastFeed,
  RadioNowPlaying,
  RadioStation,
  ReadingProgress,
  RemoteControlCommand,
  ServerCatalogResponse,
  ServerDirectoryConfig,
  ShortsCreatorFeed,
  TranscodeQuality,
  TranscodingConfig,
  UiDensityPreset,
  UserProfile,
  YouTubeChannel,
  YouTubeQueueEntry,
} from './types/omnigrid';
import {
  buildTranscodeUrl,
  createServerProfile,
  DEFAULT_BRIDGE_SETTINGS,
  DEFAULT_SERVER_CONFIG,
  deleteCollection,
  deleteServerProfile,
  deleteServerRadioStation,
  enrichMetadataBatch,
  fetchAutoWatchConfig,
  fetchBridgeGallery,
  fetchCatalog,
  fetchCollections,
  fetchLyricsText,
  fetchPodcastFeeds,
  fetchProfileState,
  fetchRadioNowPlaying,
  fetchServerCatalog,
  fetchServerConfig,
  fetchServerProfiles,
  fetchServerRadio,
  fetchServerShortsFeeds,
  fetchServerYouTubeChannels,
  fetchShortsCreatorFeed,
  organizeShortsToGallery,
  refreshAllMetadata,
  restoreServerRadioPresets,
  saveCollection,
  saveProfileState,
  saveServerBridgeConfig,
  saveServerCatalogSnapshot,
  saveServerConfig,
  saveServerRadioStation,
  syncServerShortsFeeds,
  syncServerYouTubeChannels,
  updateServerRadioStation,
  verifyBridge,
  verifyServerProfilePin,
} from './services/bridge';
import {
  clearSavedLocalItemsDb,
  ingestLocalFiles,
  loadCatalogSnapshotFromDb,
  loadSavedLocalItemsFromDb,
  saveCatalogSnapshotToDb,
  saveLocalItemsToDb,
} from './utils/localMedia';
import {
  extractYouTubeVideoId,
  getCleanMediaTitle,
  isShortOrVerticalItem,
  isTvEpisode,
  isYouTubeItem,
  normalizeAlbumTitleForMatch,
  splitBooksAndComics,
  splitCinemaCategories,
} from './utils/format';
import {
  bindMediaSessionHandlers,
  updateMediaSessionMetadata,
  updateMediaSessionPlaybackState,
  updateMediaSessionPosition,
} from './utils/mediaSession';
import { useNotifications } from './hooks/useNotifications';
import { useAudioEngineEq } from './hooks/useAudioEngineEq';
import { useOfflineMedia } from './hooks/useOfflineMedia';
import { useTvDpadNavigation } from './hooks/useTvDpadNavigation';
import { useTvGamepadNav } from './hooks/useTvGamepadNav';
import { useWatchParty } from './hooks/useWatchParty';
import { fetchParentalPolicy, sendRemoteHeartbeat } from './services/bridge-mega';
import originalOmniGridLogo from './assets/images/omnigrid_isometric_stack_1796330620886.jpg';
import { HomeHub } from './components/HomeHub';
import { CinemaView } from './components/CinemaView';
import { LiveTvView } from './components/LiveTvView';
import { MusicTabId, MusicView } from './components/MusicView';
import { LibraryView } from './components/LibraryView';
import { YouTubeView } from './components/YouTubeView';
import { ShortsView } from './components/ShortsView';
import { CollectionsView } from './components/CollectionsView';
import { PodcastsView, podcastEpisodeToMediaItem } from './components/PodcastsView';
import { RemoteGrabView } from './components/RemoteGrabView';
import { AdminDashboardView, AdminTab } from './components/AdminDashboardView';
import { PersistentAudioDock } from './components/PersistentAudioDock';
import { VideoTheaterModal } from './components/VideoTheaterModal';
import { VideoMiniPlayer } from './components/VideoMiniPlayer';
import { MediaDetailModal } from './components/MediaDetailModal';
import { SpotifyFullPlayerModal } from './components/SpotifyFullPlayerModal';
import { MetadataEditorModal } from './components/MetadataEditorModal';
import { ProfileGateModal } from './components/ProfileGateModal';
import { AudioControlsModal } from './components/AudioControlsModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { GlobalSearchModal } from './components/GlobalSearchModal';
import { UploadModal } from './components/UploadModal';
import { QrConnectBackupModal } from './components/QrConnectBackupModal';
import { AnalyticsWrappedModal } from './components/AnalyticsWrappedModal';
import { GuestShareView } from './components/GuestShareView';
import { ArtistPageModal } from './components/ArtistPageModal';
import { ActorPageModal } from './components/ActorPageModal';
import { RemoteControlModal } from './components/RemoteControlModal';
import { MultiViewModal } from './components/MultiViewModal';
import { AmbientScreensaverModal } from './components/AmbientScreensaverModal';
import { CalendarModal } from './components/CalendarModal';
import { WatchRouletteModal } from './components/WatchRouletteModal';
import { RequestsBoardModal } from './components/RequestsBoardModal';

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
  THEME: 'omnigrid_theme_preset_v1',
  DENSITY: 'omnigrid_ui_density_v1',
  BIAS_LIGHTING: 'omnigrid_bias_lighting_v1',
  HOVER_PREVIEWS: 'omnigrid_hover_previews_v1',
  SCREENSAVER_MIN: 'omnigrid_screensaver_min_v1',
  TV_MODE: 'omnigrid_tv_mode_v1',
  DEVICE_ID: 'omnigrid_remote_device_id_v1',
  SHORTS_FEEDS: 'omnigrid_shorts_feeds_v1',
  YT_FOLDER_OVERRIDES: 'omnigrid_yt_folder_overrides_v1',
  YT_VIDEO_OVERRIDES: 'omnigrid_yt_video_overrides_v1',
  MOBILE_NAV_TABS: 'omnigrid_mobile_nav_tabs_v1',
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
  const [adminTab, setAdminTab] = useState<AdminTab>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [globalQuery, setGlobalQuery] = useState('');
  const [mobileNavMiddleTabs, setMobileNavMiddleTabs] = useState<PillarId[]>(() => {
    const saved = loadJsonStorage<PillarId[]>(STORAGE_KEYS.MOBILE_NAV_TABS, ['shorts']);
    return Array.isArray(saved) && saved.length > 0 ? saved.slice(0, 3) : ['shorts'];
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.MOBILE_NAV_TABS, JSON.stringify(mobileNavMiddleTabs));
    } catch {
      // ignore storage failure
    }
  }, [mobileNavMiddleTabs]);

  const [bridgeSettings, setBridgeSettings] = useState<BridgeSettings>(() => ({
    ...DEFAULT_BRIDGE_SETTINGS,
    ...loadJsonStorage<Partial<BridgeSettings>>(STORAGE_KEYS.BRIDGE, {}),
  }));
  const bridgeSettingsRef = useRef(bridgeSettings);
  useEffect(() => {
    bridgeSettingsRef.current = bridgeSettings;
  }, [bridgeSettings]);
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
  const [isSavingMediaSnapshot, setIsSavingMediaSnapshot] = useState(false);
  const [serverSaveMessage, setServerSaveMessage] = useState<string | null>(null);

  const [localItems, setLocalItems] = useState<MediaItem[]>([]);
  const [localItemsHydrated, setLocalItemsHydrated] = useState(false);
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
  const [shortsCreatorFeeds, setShortsCreatorFeeds] = useState<ShortsCreatorFeed[]>(() =>
    loadJsonStorage(STORAGE_KEYS.SHORTS_FEEDS, [])
  );
  const [ytFolderChannelOverrides, setYtFolderChannelOverrides] = useState<Record<string, string>>(
    () => loadJsonStorage(STORAGE_KEYS.YT_FOLDER_OVERRIDES, {})
  );
  const [ytVideoChannelOverrides, setYtVideoChannelOverrides] = useState<Record<string, string>>(
    () => loadJsonStorage(STORAGE_KEYS.YT_VIDEO_OVERRIDES, {})
  );
  const [shortsPreferences, setShortsPreferences] = useState<
    NonNullable<ServerDirectoryConfig['clientPreferences']>['shortsPreferences']
  >(() => {
    const rawOrder =
      localStorage.getItem('omnigrid_shorts_order_v2') ||
      localStorage.getItem('omnigrid_shorts_order_v1');
    const orderMode: 'algorithm' | 'random' | 'latest' =
      rawOrder === 'random' || rawOrder === 'latest' || rawOrder === 'algorithm'
        ? rawOrder
        : 'random';
    const rawRate = Number(localStorage.getItem('omnigrid_shorts_rate_v1') || '1');
    const playbackRate: 0.75 | 1 | 1.5 | 2 =
      rawRate === 0.75 || rawRate === 1.5 || rawRate === 2 ? rawRate : 1;
    return {
      orderMode,
      autoAdvance: localStorage.getItem('omnigrid_shorts_autonext_v1') !== 'false',
      muted:
        localStorage.getItem('omnigrid_shorts_muted_v1') === 'true' &&
        localStorage.getItem('omnigrid_shorts_muted_user_v1') === 'true',
      soundPrefSetByUser: localStorage.getItem('omnigrid_shorts_muted_user_v1') === 'true',
      playbackRate,
      likedIds: loadJsonStorage<string[]>('omnigrid_shorts_liked_v1', []),
      viewedAtMap: loadJsonStorage<Record<string, number>>('omnigrid_shorts_viewed_v1', {}),
    };
  });
  const [ytWatchQueue, setYtWatchQueue] = useState<YouTubeQueueEntry[]>(() =>
    loadJsonStorage<YouTubeQueueEntry[]>('omnigrid_yt_queue_v1', [])
  );
  const [homeHiddenSections, setHomeHiddenSections] = useState<Record<string, boolean>>(() =>
    loadJsonStorage<Record<string, boolean>>('omnigrid_home_sections_v1', {})
  );
  const shortsFeedsHydratedRef = useRef(false);
  const initialBridgeAutoSyncDoneRef = useRef(false);
  const [requestedYouTubeChannelQuery, setRequestedYouTubeChannelQuery] = useState<string | null>(
    null
  );
  const [autoWatchConfig, setAutoWatchConfig] = useState<AutoWatchConfig | null>(null);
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
  const [profileFavorites, setProfileFavorites] = useState<string[]>([]);

  // Notifications & Reminders hook
  const {
    notifications,
    unreadCount,
    reminders,
    notificationsEnabled,
    permissionState,
    toggleNotifications,
    hydrateNotificationsEnabled,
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
  const [requestedMusicTab, setRequestedMusicTab] = useState<MusicTabId | null>(null);

  useEffect(() => {
    if (activePillar === 'radio') {
      setActivePillar('music');
      setRequestedMusicTab('radio');
    }
  }, [activePillar]);

  // Unified Dual-Deck Audio Engine State (Music, Live Radio, Audiobooks)
  const deckARef = useRef<HTMLAudioElement | null>(null);
  const deckBRef = useRef<HTMLAudioElement | null>(null);
  const activeDeckRef = useRef<'A' | 'B'>('A');
  const [activeDeckKey, setActiveDeckKey] = useState<'A' | 'B'>('A');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioTranscodedRef = useRef<string | null>(null);
  const crossfadeAutoTriggeredForIdRef = useRef<string | null>(null);
  const handleNextTrackRef = useRef<() => void>(() => {});
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [audioSession, setAudioSession] = useState<ActiveAudioSession | null>(null);
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);
  const audioTimeRef = useRef(0);
  const audioTimeListenersRef = useRef<Set<(sec: number) => void>>(new Set());
  const lastAudioTimeEmitAtRef = useRef(0);
  const lastAudiobookProgressSavedAtRef = useRef(0);
  const getAudioTime = useCallback(() => audioTimeRef.current, []);
  const subscribeAudioTime = useCallback((listener: (sec: number) => void) => {
    audioTimeListenersRef.current.add(listener);
    return () => {
      audioTimeListenersRef.current.delete(listener);
    };
  }, []);
  const emitAudioTime = useCallback((sec: number, force = false) => {
    audioTimeRef.current = sec;
    const now = performance.now();
    if (!force && now - lastAudioTimeEmitAtRef.current < 240) return;
    lastAudioTimeEmitAtRef.current = now;
    audioTimeListenersRef.current.forEach((fn) => fn(sec));
  }, []);
  const [audioDuration, setAudioDuration] = useState(0);
  const [audioVolume, setAudioVolume] = useState(0.9);
  const [audioMuted, setAudioMuted] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<'off' | 'all' | 'one'>('off');
  const [audiobookRate, setAudiobookRate] = useState(1);
  const [musicPlaybackRate, setMusicPlaybackRate] = useState(1);

  const [lyricsCache, setLyricsCache] = useState<Record<string, string>>({});
  const [isFetchingLyrics, setIsFetchingLyrics] = useState(false);
  const [radioNowPlaying, setRadioNowPlaying] = useState<RadioNowPlaying | null>(null);
  const [isRefreshingRadio, setIsRefreshingRadio] = useState(false);

  // Profiles, Collections, Podcasts, TV Mode, Mini-Player & Audio DSP states
  const DEFAULT_PROFILE: UserProfile = {
    id: 'default',
    name: 'Primary',
    avatarColor: '#2563EB',
    avatarEmoji: '🎬',
    hasPin: false,
    kidSafe: false,
    allowedLibraries: [],
    createdAt: 0,
  };
  const [profiles, setProfiles] = useState<UserProfile[]>([DEFAULT_PROFILE]);
  const [activeProfile, setActiveProfile] = useState<UserProfile>(DEFAULT_PROFILE);
  const [showProfileGate, setShowProfileGate] = useState(false);
  const [collections, setCollections] = useState<MediaCollection[]>([]);
  const [podcastFeeds, setPodcastFeeds] = useState<PodcastFeed[]>([]);
  const [tvMode, setTvMode] = useState<boolean>(
    () => localStorage.getItem(STORAGE_KEYS.TV_MODE) === 'true'
  );
  const [showAudioControls, setShowAudioControls] = useState(false);
  const [miniPlayerItem, setMiniPlayerItem] = useState<MediaItem | null>(null);
  const [miniPlayerResumeSec, setMiniPlayerResumeSec] = useState(0);
  const [showGlobalSearch, setShowGlobalSearch] = useState(false);
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [showQrBackup, setShowQrBackup] = useState(false);
  const [showAnalytics, setShowAnalytics] = useState(false);
  const [pendingGrabUrl, setPendingGrabUrl] = useState('');

  // Mega-Suite Experience, Theme, Parental Controls & Modal states
  const [themePreset, setThemePreset] = useState<OmniGridThemePreset>(
    () => (localStorage.getItem(STORAGE_KEYS.THEME) as OmniGridThemePreset) || 'cyan'
  );
  const [uiDensity, setUiDensity] = useState<UiDensityPreset>(
    () => (localStorage.getItem(STORAGE_KEYS.DENSITY) as UiDensityPreset) || 'balanced'
  );
  const [biasLighting, setBiasLighting] = useState<boolean>(
    () => localStorage.getItem(STORAGE_KEYS.BIAS_LIGHTING) !== 'false'
  );
  const [hoverPreviews, setHoverPreviews] = useState<boolean>(
    () => localStorage.getItem(STORAGE_KEYS.HOVER_PREVIEWS) !== 'false'
  );
  const [screensaverMinutes, setScreensaverMinutes] = useState<number>(
    () => Number(localStorage.getItem(STORAGE_KEYS.SCREENSAVER_MIN) || 0) || 0
  );
  const [parentalPolicy, setParentalPolicy] = useState<ParentalPolicy | null>(null);
  const [artistModalName, setArtistModalName] = useState<string | null>(null);
  const [actorModalName, setActorModalName] = useState<string | null>(null);
  const [showRemoteModal, setShowRemoteModal] = useState(false);
  const [showMultiViewModal, setShowMultiViewModal] = useState(false);
  const [showScreensaver, setShowScreensaver] = useState(false);
  const [showCalendarModal, setShowCalendarModal] = useState(false);
  const [showRouletteModal, setShowRouletteModal] = useState(false);
  const [showRequestsModal, setShowRequestsModal] = useState(false);
  const [showGlobalShortcuts, setShowGlobalShortcuts] = useState(false);
  const [localDeviceId] = useState<string>(() => {
    const existing = localStorage.getItem(STORAGE_KEYS.DEVICE_ID);
    if (existing) return existing;
    const next = `og_dev_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(STORAGE_KEYS.DEVICE_ID, next);
    return next;
  });
  const radioFailoverTriedRef = useRef<string | null>(null);
  const shareToken = useMemo(() => {
    try {
      return new URLSearchParams(window.location.search).get('share')?.trim() || '';
    } catch {
      return '';
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowGlobalSearch((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const offlineMedia = useOfflineMedia();
  const watchParty = useWatchParty(activeProfile.name);
  const downloadingIdsSet = useMemo(
    () => new Set(Object.keys(offlineMedia.downloadingIds).filter((k) => offlineMedia.downloadingIds[k])),
    [offlineMedia.downloadingIds]
  );

  const activeAudioSrc =
    audioSession?.mode === 'radio' && audioSession.station
      ? `/api/radio/stream?url=${encodeURIComponent(audioSession.station.url)}`
      : audioSession?.item?.streamUrl;

  const pauseAudioForSleep = useCallback(() => {
    const el = audioRef.current;
    if (el) el.pause();
    setIsAudioPlaying(false);
    updateMediaSessionPlaybackState('paused');
  }, []);

  const audioDsp = useAudioEngineEq(
    audioRef,
    activeAudioSrc,
    isAudioPlaying,
    pauseAudioForSleep,
    activeDeckKey
  );

  const handleTvBack = useCallback(() => {
    if (showAudioControls) return setShowAudioControls(false);
    if (showProfileGate) return setShowProfileGate(false);
    if (editingMetadataItem) return setEditingMetadataItem(null);
    if (actorModalName) return setActorModalName(null);
    if (artistModalName) return setArtistModalName(null);
    if (showSpotifyPlayer) return setShowSpotifyPlayer(false);
    if (activeVideo) return setActiveVideo(null);
    if (detailMediaItem) return setDetailMediaItem(null);
    if (activePillar !== 'home') setActivePillar('home');
  }, [
    showAudioControls,
    showProfileGate,
    editingMetadataItem,
    actorModalName,
    artistModalName,
    showSpotifyPlayer,
    activeVideo,
    detailMediaItem,
    activePillar,
  ]);

  useTvDpadNavigation(tvMode, handleTvBack);
  useTvGamepadNav(tvMode);

  // Sync Theme Preset & UI Density onto <html> dataset
  useEffect(() => {
    document.documentElement.dataset.theme = themePreset;
    localStorage.setItem(STORAGE_KEYS.THEME, themePreset);
  }, [themePreset]);

  useEffect(() => {
    document.documentElement.dataset.density = uiDensity;
    localStorage.setItem(STORAGE_KEYS.DENSITY, uiDensity);
  }, [uiDensity]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.BIAS_LIGHTING, String(biasLighting));
  }, [biasLighting]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.HOVER_PREVIEWS, String(hoverPreviews));
  }, [hoverPreviews]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.SCREENSAVER_MIN, String(screensaverMinutes));
  }, [screensaverMinutes]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.TV_MODE, String(tvMode));
  }, [tvMode]);

  const pendingStorageWritesRef = useRef<Map<string, () => string>>(new Map());
  const storageFlushTimersRef = useRef<Map<string, number>>(new Map());

  const scheduleStorageJsonWrite = useCallback((key: string, value: unknown, delayMs = 700) => {
    pendingStorageWritesRef.current.set(key, () => JSON.stringify(value));
    const prevTimer = storageFlushTimersRef.current.get(key);
    if (prevTimer) window.clearTimeout(prevTimer);
    const timer = window.setTimeout(() => {
      storageFlushTimersRef.current.delete(key);
      const serialize = pendingStorageWritesRef.current.get(key);
      pendingStorageWritesRef.current.delete(key);
      if (!serialize) return;
      try {
        localStorage.setItem(key, serialize());
      } catch {
        // Ignore storage quota errors
      }
    }, delayMs);
    storageFlushTimersRef.current.set(key, timer);
  }, []);

  useEffect(() => {
    const flushPendingWrites = () => {
      storageFlushTimersRef.current.forEach((timerId) => window.clearTimeout(timerId));
      storageFlushTimersRef.current.clear();
      pendingStorageWritesRef.current.forEach((serialize, key) => {
        try {
          localStorage.setItem(key, serialize());
        } catch {
          // Ignore
        }
      });
      pendingStorageWritesRef.current.clear();
    };
    window.addEventListener('pagehide', flushPendingWrites);
    window.addEventListener('beforeunload', flushPendingWrites);
    return () => {
      window.removeEventListener('pagehide', flushPendingWrites);
      window.removeEventListener('beforeunload', flushPendingWrites);
      flushPendingWrites();
    };
  }, []);

  useEffect(() => {
    scheduleStorageJsonWrite(STORAGE_KEYS.YT_FOLDER_OVERRIDES, ytFolderChannelOverrides, 500);
  }, [ytFolderChannelOverrides, scheduleStorageJsonWrite]);

  useEffect(() => {
    scheduleStorageJsonWrite(STORAGE_KEYS.YT_VIDEO_OVERRIDES, ytVideoChannelOverrides, 500);
  }, [ytVideoChannelOverrides, scheduleStorageJsonWrite]);

  // Ambient Idle Screensaver timer
  useEffect(() => {
    if (screensaverMinutes <= 0 || activeVideo) return;
    let timer = window.setTimeout(() => setShowScreensaver(true), screensaverMinutes * 60_000);
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setShowScreensaver(true), screensaverMinutes * 60_000);
    };
    window.addEventListener('mousemove', reset, { passive: true });
    window.addEventListener('keydown', reset, { passive: true });
    window.addEventListener('touchstart', reset, { passive: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('mousemove', reset);
      window.removeEventListener('keydown', reset);
      window.removeEventListener('touchstart', reset);
    };
  }, [screensaverMinutes, activeVideo]);

  // Save settings, progress, custom stations, YouTube & Live TV cache (debounced to keep main thread responsive)
  useEffect(() => {
    scheduleStorageJsonWrite(STORAGE_KEYS.BRIDGE, bridgeSettings, 400);
  }, [bridgeSettings, scheduleStorageJsonWrite]);

  useEffect(() => {
    scheduleStorageJsonWrite(STORAGE_KEYS.PROGRESS, progressMap, 900);
  }, [progressMap, scheduleStorageJsonWrite]);

  useEffect(() => {
    scheduleStorageJsonWrite(STORAGE_KEYS.READING, readingProgressMap, 900);
  }, [readingProgressMap, scheduleStorageJsonWrite]);

  useEffect(() => {
    scheduleStorageJsonWrite(STORAGE_KEYS.CUSTOM_RADIO, customStations, 600);
  }, [customStations, scheduleStorageJsonWrite]);

  useEffect(() => {
    scheduleStorageJsonWrite(STORAGE_KEYS.HIDDEN_RADIO, hiddenRadioIds, 600);
  }, [hiddenRadioIds, scheduleStorageJsonWrite]);

  useEffect(() => {
    scheduleStorageJsonWrite(STORAGE_KEYS.RADIO_LOGOS, radioLogoOverrides, 600);
  }, [radioLogoOverrides, scheduleStorageJsonWrite]);

  useEffect(() => {
    scheduleStorageJsonWrite(STORAGE_KEYS.YOUTUBE_CHANNELS, youtubeChannels, 900);
  }, [youtubeChannels, scheduleStorageJsonWrite]);

  useEffect(() => {
    scheduleStorageJsonWrite(STORAGE_KEYS.SHORTS_FEEDS, shortsCreatorFeeds, 700);
    if (!shortsFeedsHydratedRef.current) return;
    const t = window.setTimeout(() => {
      void syncServerShortsFeeds(shortsCreatorFeeds);
    }, 500);
    return () => window.clearTimeout(t);
  }, [shortsCreatorFeeds, scheduleStorageJsonWrite]);

  useEffect(() => {
    scheduleStorageJsonWrite(STORAGE_KEYS.LIVE_TV_CHANNELS, liveTvChannels, 900);
  }, [liveTvChannels, scheduleStorageJsonWrite]);

  useEffect(() => {
    scheduleStorageJsonWrite(STORAGE_KEYS.LIVE_TV_PROGRAMS, liveTvPrograms, 1000);
  }, [liveTvPrograms, scheduleStorageJsonWrite]);

  // Restore saved browser-loaded local media + cached catalogs immediately across restarts
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [savedLocal, savedSrvCat, savedBridgeCat] = await Promise.all([
          loadSavedLocalItemsFromDb(),
          loadCatalogSnapshotFromDb<ServerCatalogResponse>('server_catalog'),
          loadCatalogSnapshotFromDb<CatalogResponse>('bridge_catalog'),
        ]);
        if (!active) return;
        if (savedLocal.length > 0) {
          setLocalItems((prev) => {
            const map = new Map(savedLocal.map((i) => [i.id, i]));
            prev.forEach((i) => map.set(i.id, i));
            return Array.from(map.values());
          });
        }
        if (savedSrvCat) {
          setServerCatalog((prev) => prev || savedSrvCat);
        }
        if (savedBridgeCat) {
          setCatalog((prev) => prev || savedBridgeCat);
        }
      } finally {
        if (active) setLocalItemsHydrated(true);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!localItemsHydrated) return;
    saveLocalItemsToDb(localItems).catch(() => {});
  }, [localItems, localItemsHydrated]);

  useEffect(() => {
    if (serverCatalog) {
      saveCatalogSnapshotToDb('server_catalog', serverCatalog).catch(() => {});
    }
  }, [serverCatalog]);

  useEffect(() => {
    if (catalog) {
      saveCatalogSnapshotToDb('bridge_catalog', catalog).catch(() => {});
    }
  }, [catalog]);

  const applyEnrichmentToBridge = useCallback(async (cat: CatalogResponse) => {
    const uniqueMusicByAlbum = new Map<string, MediaItem>();
    for (const track of cat.music || []) {
      const key = `${(track.albumArtist || track.artist || '').toLowerCase()}::${(track.album || track.title).toLowerCase()}`;
      if (!uniqueMusicByAlbum.has(key)) uniqueMusicByAlbum.set(key, track);
    }
    const candidates = [
      ...(cat.cinema || []).slice(0, 120),
      ...Array.from(uniqueMusicByAlbum.values()).slice(0, 90),
      ...(cat.books || []).slice(0, 20),
      ...(cat.audiobooks || []).slice(0, 20),
    ];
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
          collectionName: rec.collectionName,
          trailerKey: rec.trailerKey,
          trailerUrl: rec.trailerUrl,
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
          fetchCatalog(settingsToUse, 'all', 10000),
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

  const syncServerDirectories = useCallback(async (forceRefresh = false) => {
    try {
      const cat = await fetchServerCatalog(forceRefresh);
      setServerCatalog(cat);
      const customTotal = Object.values(cat.customCounts || {}).reduce((s, n) => s + n, 0);
      const newTotal =
        cat.counts.movies +
        cat.counts.tvShows +
        cat.counts.youtube +
        (cat.counts.gallery || 0) +
        cat.counts.music +
        cat.counts.comics +
        cat.counts.books +
        cat.counts.audiobooks +
        customTotal;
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
    async (settingsToUse: BridgeSettings, forceRefresh = true) => {
      setIsSyncing(true);
      try {
        await syncServerDirectories(forceRefresh);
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
        setServerPlatform(res.platform);
        setServerConfigPath(res.configPath);
        if (res.config.transcoding) {
          setTranscodingConfig(res.config.transcoding);
        }

        const srvBridge = res.config.bridgeSettings;
        const srvToken =
          (res.config.bridgeToken && res.config.bridgeToken.trim()) ||
          (srvBridge?.token && srvBridge.token.trim()) ||
          '';

        const mergedBridge: BridgeSettings = {
          ...DEFAULT_BRIDGE_SETTINGS,
          ...bridgeSettingsRef.current,
          ...(srvBridge || {}),
          serverUrl:
            srvBridge?.serverUrl ||
            res.config.bridgeUrl ||
            bridgeSettingsRef.current.serverUrl ||
            DEFAULT_BRIDGE_SETTINGS.serverUrl,
          token: srvToken || bridgeSettingsRef.current.token || '',
          liveTvM3uUrl:
            res.config.liveTvM3uUrl ||
            bridgeSettingsRef.current.liveTvM3uUrl ||
            '',
          liveTvEpgUrl:
            res.config.liveTvEpgUrl ||
            bridgeSettingsRef.current.liveTvEpgUrl ||
            '',
          youtubeFolderName:
            res.config.youtubeDir ||
            srvBridge?.youtubeFolderName ||
            bridgeSettingsRef.current.youtubeFolderName ||
            'YouTube',
        };
        setBridgeSettings(mergedBridge);

        const cp = res.config.clientPreferences;
        if (cp) {
          if (cp.themePreset) setThemePreset(cp.themePreset);
          if (cp.uiDensity) setUiDensity(cp.uiDensity);
          if (typeof cp.biasLighting === 'boolean') setBiasLighting(cp.biasLighting);
          if (typeof cp.hoverPreviews === 'boolean') setHoverPreviews(cp.hoverPreviews);
          if (typeof cp.screensaverMinutes === 'number') {
            setScreensaverMinutes(cp.screensaverMinutes);
          }
          if (typeof cp.tvMode === 'boolean') setTvMode(cp.tvMode);
          if (Array.isArray(cp.mobileNavMiddleTabs) && cp.mobileNavMiddleTabs.length > 0) {
            setMobileNavMiddleTabs(cp.mobileNavMiddleTabs.slice(0, 3));
          }
          if (typeof cp.notificationsEnabled === 'boolean') {
            hydrateNotificationsEnabled(cp.notificationsEnabled);
          }
          if (cp.audioEqSettings) {
            audioDsp.hydrateEqSettings(cp.audioEqSettings);
          }
          if (cp.shortsPreferences && typeof cp.shortsPreferences === 'object') {
            setShortsPreferences((prev) => ({
              ...(prev || {}),
              ...cp.shortsPreferences,
              viewedAtMap: {
                ...(prev?.viewedAtMap || {}),
                ...(cp.shortsPreferences?.viewedAtMap || {}),
              },
            }));
          }
          if (Array.isArray(cp.ytWatchQueue) && cp.ytWatchQueue.length > 0) {
            setYtWatchQueue(cp.ytWatchQueue);
          }
          if (cp.homeHiddenSections && typeof cp.homeHiddenSections === 'object') {
            setHomeHiddenSections((prev) => ({
              ...prev,
              ...cp.homeHiddenSections,
            }));
          }
        }

        if (res.config.ytFolderChannelOverrides) {
          setYtFolderChannelOverrides((prev) => ({
            ...prev,
            ...res.config.ytFolderChannelOverrides,
          }));
        }
        if (res.config.ytVideoChannelOverrides) {
          setYtVideoChannelOverrides((prev) => ({
            ...prev,
            ...res.config.ytVideoChannelOverrides,
          }));
        }

        // Mark serverConfigLoaded after hydrating preferences so auto-save won't push stale client defaults
        window.setTimeout(() => {
          if (!cancelled) setServerConfigLoaded(true);
        }, 50);

        syncRadioState(mergedBridge);

        if (mergedBridge.liveTvM3uUrl || mergedBridge.liveTvEpgUrl) {
          syncLiveTvSources(mergedBridge.liveTvM3uUrl, mergedBridge.liveTvEpgUrl);
        }
        if (
          !initialBridgeAutoSyncDoneRef.current &&
          mergedBridge.autoConnect &&
          mergedBridge.token.trim() &&
          mergedBridge.serverUrl.trim()
        ) {
          initialBridgeAutoSyncDoneRef.current = true;
          syncBridge(mergedBridge);
        }
      } catch {
        if (!cancelled && attempt < 2) {
          window.setTimeout(() => loadInitialConfig(attempt + 1), 1200);
        } else if (!cancelled) {
          const fallbackBridge = bridgeSettingsRef.current;
          syncRadioState(fallbackBridge);
          if (
            !initialBridgeAutoSyncDoneRef.current &&
            fallbackBridge.autoConnect &&
            fallbackBridge.token.trim() &&
            fallbackBridge.serverUrl.trim()
          ) {
            initialBridgeAutoSyncDoneRef.current = true;
            syncBridge(fallbackBridge);
          }
          if (fallbackBridge.liveTvM3uUrl || fallbackBridge.liveTvEpgUrl) {
            syncLiveTvSources(fallbackBridge.liveTvM3uUrl, fallbackBridge.liveTvEpgUrl);
          }
        }
      }
    };
    loadInitialConfig();

    syncServerDirectories();
    // Boot server profiles, collections, podcasts, and SSE live notifications
    fetchServerProfiles()
      .then((list) => {
        if (!cancelled && list.length > 0) {
          setProfiles(list);
          const storedId = localStorage.getItem('omnigrid_active_profile_id');
          const matched = list.find((p) => p.id === storedId) || list[0];
          setActiveProfile(matched);
        }
      })
      .catch(() => {});

    fetchCollections()
      .then((cols) => {
        if (!cancelled) setCollections(cols);
      })
      .catch(() => {});

    fetchPodcastFeeds()
      .then((feeds) => {
        if (!cancelled) setPodcastFeeds(feeds);
      })
      .catch(() => {});

    fetchAutoWatchConfig()
      .then((cfg) => {
        if (!cancelled) setAutoWatchConfig(cfg);
      })
      .catch(() => {});

    fetchServerShortsFeeds()
      .then((srvFeeds) => {
        if (cancelled) return;
        if (srvFeeds.length > 0) {
          setShortsCreatorFeeds((prev) => {
            const map = new Map<string, ShortsCreatorFeed>();
            for (const f of prev) map.set(f.id, f);
            for (const s of srvFeeds) {
              if (!map.has(s.id) || (s.shorts?.length || 0) >= (map.get(s.id)?.shorts?.length || 0)) {
                map.set(s.id, s);
              }
            }
            return Array.from(map.values());
          });
        }
        shortsFeedsHydratedRef.current = true;
      })
      .catch(() => {
        shortsFeedsHydratedRef.current = true;
      });

    fetchServerYouTubeChannels()
      .then((srvChannels) => {
        if (cancelled || srvChannels.length === 0) return;
        setYoutubeChannels((prev) => {
          const map = new Map<string, YouTubeChannel>();
          for (const ch of prev) {
            map.set(ch.channelId, ch);
          }
          for (const srv of srvChannels) {
            const existing = map.get(srv.channelId);
            if (existing) {
              map.set(srv.channelId, {
                ...existing,
                isFavorite: srv.isFavorite ?? existing.isFavorite,
                isFollowing: srv.isFollowing ?? existing.isFollowing,
                autoGrab: srv.autoGrab ?? existing.autoGrab,
              });
            } else {
              map.set(srv.channelId, {
                ...srv,
                videos: srv.videos || [],
                shorts: srv.shorts || [],
              });
            }
          }
          return Array.from(map.values());
        });
      })
      .catch(() => {});

    let sse: EventSource | null = null;
    try {
      sse = new EventSource('/api/server/events');
      sse.addEventListener('library:updated', (evt) => {
        try {
          const info = JSON.parse((evt as MessageEvent).data) as { summary?: string };
          syncServerDirectories();
          if (info?.summary) {
            addNotification({
              title: 'Library Auto-Watch',
              body: info.summary,
              kind: 'media',
              targetPillar: 'home',
            });
          }
        } catch {
          // Ignore malformed event
        }
      });
      sse.addEventListener('dvr:completed', (evt) => {
        try {
          const job = JSON.parse((evt as MessageEvent).data) as { title?: string };
          syncServerDirectories();
          addNotification({
            title: 'DVR Recording Finished',
            body: `${job?.title || 'Live TV recording'} is ready in your library.`,
            kind: 'livetv',
            targetPillar: 'livetv',
          });
        } catch {
          // Ignore
        }
      });
    } catch {
      // SSE optional if unavailable
    }

    return () => {
      cancelled = true;
      sse?.close();
    };
  }, []);

  // Periodic automatic library + Live TV + followed channels/feeds + bridge rescan every 15-20 minutes (respecting autoWatchConfig)
  const syncAllRef = useRef(syncAllCatalogs);
  const youtubeChannelsRef = useRef(youtubeChannels);
  const shortsFeedsRef = useRef(shortsCreatorFeeds);
  useEffect(() => {
    syncAllRef.current = syncAllCatalogs;
  }, [syncAllCatalogs]);
  useEffect(() => {
    youtubeChannelsRef.current = youtubeChannels;
  }, [youtubeChannels]);
  useEffect(() => {
    shortsFeedsRef.current = shortsCreatorFeeds;
  }, [shortsCreatorFeeds]);

  useEffect(() => {
    if (autoWatchConfig && !autoWatchConfig.enabled) return;
    const mins = Math.max(5, Math.min(60, autoWatchConfig?.intervalMinutes ?? 15));
    const timer = window.setInterval(() => {
      void syncAllRef.current(bridgeSettingsRef.current, true);
      // Silently refresh followed YouTube channels & Shorts creator feeds in the background
      void (async () => {
        const followed = youtubeChannelsRef.current.filter((c) => c.isFollowing !== false).slice(0, 12);
        for (const ch of followed) {
          try {
            const resp = await fetch(
              `/api/youtube/channel?q=${encodeURIComponent(ch.url || ch.handle || ch.channelId)}&refresh=1`
            );
            if (!resp.ok) continue;
            const fresh = (await resp.json()) as YouTubeChannel;
            setYoutubeChannels((prev) =>
              prev.map((c) =>
                c.channelId === fresh.channelId
                  ? {
                      ...fresh,
                      isFavorite: c.isFavorite ?? fresh.isFavorite,
                      isFollowing: c.isFollowing ?? fresh.isFollowing,
                      autoGrab: c.autoGrab ?? fresh.autoGrab,
                    }
                  : c
              )
            );
          } catch {
            // Keep cached channel if offline
          }
        }
        const feeds = shortsFeedsRef.current.slice(0, 12);
        for (const feed of feeds) {
          try {
            const platformArg =
              feed.platform === 'youtube' ||
              feed.platform === 'tiktok' ||
              feed.platform === 'instagram' ||
              feed.platform === 'reddit' ||
              feed.platform === 'vimeo' ||
              feed.platform === 'rss'
                ? feed.platform
                : undefined;
            const updated = await fetchShortsCreatorFeed(
              feed.url || feed.handle,
              true,
              platformArg
            );
            setShortsCreatorFeeds((prev) =>
              prev.map((f) => (f.id === updated.id || f.id === feed.id ? updated : f))
            );
          } catch {
            // Keep cached feed if offline
          }
        }
      })();
    }, mins * 60_000);
    return () => window.clearInterval(timer);
  }, [autoWatchConfig?.enabled, autoWatchConfig?.intervalMinutes]);

  // Load & persist active profile watch state
  const profileLoadedRef = useRef<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    localStorage.setItem('omnigrid_active_profile_id', activeProfile.id);
    fetchProfileState(activeProfile.id)
      .then((st) => {
        if (cancelled) return;
        profileLoadedRef.current = activeProfile.id;
        if (Object.keys(st.progressMap || {}).length > 0 || activeProfile.id !== 'default') {
          setProgressMap(st.progressMap || {});
        }
        if (Object.keys(st.readingProgressMap || {}).length > 0 || activeProfile.id !== 'default') {
          setReadingProgressMap(st.readingProgressMap || {});
        }
        setProfileFavorites(Array.isArray(st.favorites) ? st.favorites : []);
      })
      .catch(() => {
        profileLoadedRef.current = activeProfile.id;
      });
    fetchParentalPolicy(activeProfile.id)
      .then((pol) => {
        if (!cancelled) setParentalPolicy(pol);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeProfile.id, showProfileGate]);

  useEffect(() => {
    if (profileLoadedRef.current !== activeProfile.id) return;
    const timer = window.setTimeout(() => {
      saveProfileState(activeProfile.id, {
        progressMap,
        readingProgressMap,
        favorites: profileFavorites,
      }).catch(() => {});
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [activeProfile.id, progressMap, readingProgressMap, profileFavorites]);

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

  // Debounced server-side persistence for all client preferences, bridge settings, and YouTube overrides
  useEffect(() => {
    if (!serverConfigLoaded) return;
    const timer = window.setTimeout(() => {
      void saveServerConfig({
        skipScan: true,
        bridgeUrl: bridgeSettings.serverUrl,
        ...(bridgeSettings.token.trim() ? { bridgeToken: bridgeSettings.token.trim() } : {}),
        bridgeSettings,
        liveTvM3uUrl: bridgeSettings.liveTvM3uUrl,
        liveTvEpgUrl: bridgeSettings.liveTvEpgUrl,
        clientPreferences: {
          themePreset,
          uiDensity,
          biasLighting,
          hoverPreviews,
          screensaverMinutes,
          tvMode,
          mobileNavMiddleTabs,
          notificationsEnabled,
          audioEqSettings: audioDsp.eqSettings,
          shortsPreferences,
          ytWatchQueue,
          homeHiddenSections,
        },
        ytFolderChannelOverrides,
        ytVideoChannelOverrides,
      }).catch(() => {});
    }, 250);
    return () => window.clearTimeout(timer);
  }, [
    serverConfigLoaded,
    bridgeSettings,
    themePreset,
    uiDensity,
    biasLighting,
    hoverPreviews,
    screensaverMinutes,
    tvMode,
    mobileNavMiddleTabs,
    notificationsEnabled,
    audioDsp.eqSettings,
    shortsPreferences,
    ytWatchQueue,
    homeHiddenSections,
    ytFolderChannelOverrides,
    ytVideoChannelOverrides,
  ]);

  const handleSaveServerConfig = async (next: Partial<ServerDirectoryConfig>) => {
    setIsSavingServerConfig(true);
    setServerSaveMessage(null);
    try {
      const res = await saveServerConfig(next);
      setServerConfig(res.config);
      setServerConfigLoaded(true);
      if (res.configPath) setServerConfigPath(res.configPath);
      if (res.catalog) setServerCatalog(res.catalog);
      if (res.config.youtubeDir) {
        setBridgeSettings((prev) => ({
          ...prev,
          youtubeFolderName: res.config.youtubeDir,
        }));
      }
      const counts = res.catalog?.counts;
      const customTotal = Object.values(res.catalog?.customCounts || {}).reduce(
        (s, n) => s + n,
        0
      );
      const total = counts
        ? counts.movies +
          counts.tvShows +
          counts.youtube +
          (counts.gallery || 0) +
          counts.music +
          counts.comics +
          counts.books +
          counts.audiobooks +
          customTotal
        : 0;
      setServerSaveMessage(
        `Saved persistently to ${res.configPath || serverConfigPath}${counts ? ` & indexed ${total} media files.` : '.'}`
      );
    } catch (err) {
      setServerSaveMessage(
        err instanceof Error ? err.message : 'Failed to save server folder configuration.'
      );
    } finally {
      setIsSavingServerConfig(false);
    }
  };

  const handleSaveExistingMedia = useCallback(async () => {
    setIsSavingMediaSnapshot(true);
    setServerSaveMessage(null);
    try {
      const [srvRes, localSavedCount] = await Promise.all([
        saveServerCatalogSnapshot(),
        saveLocalItemsToDb(localItems),
      ]);
      if (serverCatalog) {
        await saveCatalogSnapshotToDb('server_catalog', serverCatalog);
      }
      if (catalog) {
        await saveCatalogSnapshotToDb('bridge_catalog', catalog);
      }
      setServerSaveMessage(
        `Saved ${srvRes.totalItems} server media items and ${localSavedCount} browser media files for instant restore on restart.`
      );
    } catch (err) {
      setServerSaveMessage(
        err instanceof Error ? err.message : 'Failed to save existing media snapshot.'
      );
    } finally {
      setIsSavingMediaSnapshot(false);
    }
  }, [catalog, localItems, serverCatalog]);

  const handleSaveBridgeOnly = async (next: BridgeSettings, clearKey = false) => {
    const cleaned: BridgeSettings = {
      ...next,
      token: clearKey ? '' : next.token.trim(),
    };
    setBridgeSettings(cleaned);
    const res = await saveServerConfig({
      skipScan: true,
      bridgeUrl: cleaned.serverUrl,
      bridgeToken: clearKey ? '' : cleaned.token,
      clearBridgeToken: clearKey,
      bridgeSettings: cleaned,
    });
    setServerConfig(res.config);
    if (res.configPath) setServerConfigPath(res.configPath);
  };

  const handleSaveAndTestSettings = async (next: BridgeSettings) => {
    await handleSaveBridgeOnly(next, false);
    await syncBridge(next);
  };

  const handleSaveSourcesAndLiveTv = async (next: BridgeSettings) => {
    setBridgeSettings(next);
    await saveServerConfig({
      skipScan: true,
      liveTvM3uUrl: next.liveTvM3uUrl,
      liveTvEpgUrl: next.liveTvEpgUrl,
      bridgeSettings: next,
    }).catch(() => {});
    await syncLiveTvSources(next.liveTvM3uUrl, next.liveTvEpgUrl);
  };

  const handleAssignFolderYouTubeChannel = useCallback(
    (folderName: string, channelId: string | null) => {
      const key = folderName.trim().toLowerCase();
      if (!key) return;
      setYtFolderChannelOverrides((prev) => {
        const next = { ...prev };
        if (!channelId) {
          delete next[key];
        } else {
          next[key] = channelId;
        }
        return next;
      });
    },
    []
  );

  const handleAssignVideoYouTubeChannel = useCallback(
    (videoId: string, channelId: string | null) => {
      if (!videoId) return;
      setYtVideoChannelOverrides((prev) => {
        const next = { ...prev };
        if (!channelId) {
          delete next[videoId];
        } else {
          next[videoId] = channelId;
        }
        return next;
      });
    },
    []
  );

  const handleAssignManyVideosYouTubeChannel = useCallback(
    (videoIds: string[], channelId: string | null) => {
      if (!videoIds.length) return;
      setYtVideoChannelOverrides((prev) => {
        const next = { ...prev };
        for (const videoId of videoIds) {
          if (!videoId) continue;
          if (!channelId) {
            delete next[videoId];
          } else {
            next[videoId] = channelId;
          }
        }
        return next;
      });
    },
    []
  );

  const effectiveYoutubeFolderHint =
    serverConfig.youtubeDirs?.[0]?.trim() ||
    serverConfig.youtubeDir?.trim() ||
    bridgeSettings.youtubeFolderName?.trim() ||
    connectedServer?.libraries?.youtube ||
    'YouTube';

  const isLibraryAllowed = useCallback(
    (libKey: string) => {
      if (parentalPolicy?.blockedLibraries?.includes(libKey)) return false;
      if (!activeProfile.kidSafe || activeProfile.allowedLibraries.length === 0) return true;
      return activeProfile.allowedLibraries.includes(libKey);
    },
    [activeProfile, parentalPolicy]
  );

  const isItemAllowedByParental = useCallback(
    (item: MediaItem) => {
      if (!parentalPolicy) return true;
      const blockedGenres = new Set(
        (parentalPolicy.blockedGenres || []).map((g) => g.trim().toLowerCase()).filter(Boolean)
      );
      if (
        blockedGenres.size > 0 &&
        (item.genres || []).some((g) => blockedGenres.has(g.trim().toLowerCase()))
      ) {
        return false;
      }
      if (parentalPolicy.maxAgeRating && parentalPolicy.maxAgeRating !== 'ALL') {
        const order: Record<string, number> = {
          G: 1,
          'TV-G': 1,
          'TV-Y': 1,
          PG: 2,
          'TV-PG': 2,
          'PG-13': 3,
          'TV-14': 3,
          R: 4,
          'NC-17': 5,
          'TV-MA': 5,
        };
        const cap = order[parentalPolicy.maxAgeRating] ?? 99;
        const raw = (item.rating || '').toUpperCase().trim();
        const itemRank = order[raw];
        if (itemRank !== undefined && itemRank > cap) return false;
      }
      return true;
    },
    [parentalPolicy]
  );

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
                collectionName: item.collectionName || patch.collectionName,
                trailerKey: item.trailerKey || patch.trailerKey,
                trailerUrl: item.trailerUrl || patch.trailerUrl,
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

  // Merge Server Directories + MediaGrabber catalog + Browser local files (applying profile kid-safe & parental filters)
  const filteredBridgeCinema = useMemo(() => {
    const raw = catalog?.cinema || [];
    if (raw.length === 0) return [] as MediaItem[];
    const serverCinemaList = [
      ...(serverCatalog?.movies || []),
      ...(serverCatalog?.tvShows || []),
      ...(serverCatalog?.youtube || []),
      ...(serverCatalog?.gallery || []),
    ];
    const seenYtIds = new Set<string>();
    const seenRelPaths = new Set<string>();
    const seenFileSig = new Set<string>();
    for (const s of serverCinemaList) {
      const ytId = extractYouTubeVideoId(`${s.filename} ${s.relativePath} ${s.title}`);
      if (ytId) seenYtIds.add(ytId);
      const rel = (s.relativePath || s.filename).replace(/\\/g, '/').toLowerCase();
      if (rel) seenRelPaths.add(rel);
      seenFileSig.add(`${s.filename.toLowerCase()}::${s.sizeBytes}`);
    }
    return raw.filter((item) => {
      const ytId = extractYouTubeVideoId(`${item.filename} ${item.relativePath} ${item.title}`);
      if (ytId && seenYtIds.has(ytId)) return false;
      const rel = (item.relativePath || item.filename).replace(/\\/g, '/').toLowerCase();
      if (rel && seenRelPaths.has(rel)) return false;
      if (seenFileSig.has(`${item.filename.toLowerCase()}::${item.sizeBytes}`)) return false;
      return true;
    });
  }, [catalog?.cinema, serverCatalog]);

  const cinemaItems = useMemo(
    () =>
      dedupeById([
        isLibraryAllowed('movies') ? serverCatalog?.movies || [] : [],
        isLibraryAllowed('tv') ? serverCatalog?.tvShows || [] : [],
        isLibraryAllowed('youtube') ? serverCatalog?.youtube || [] : [],
        filteredBridgeCinema,
        localItems.filter((i) => i.kind === 'cinema'),
      ]).filter(isItemAllowedByParental),
    [
      serverCatalog,
      filteredBridgeCinema,
      localItems,
      dedupeById,
      isLibraryAllowed,
      isItemAllowedByParental,
    ]
  );
  const musicItems = useMemo(
    () =>
      dedupeById([
        isLibraryAllowed('music') ? serverCatalog?.music || [] : [],
        isLibraryAllowed('music') ? catalog?.music || [] : [],
        localItems.filter((i) => i.kind === 'music'),
      ]).filter(isItemAllowedByParental),
    [serverCatalog, catalog, localItems, dedupeById, isLibraryAllowed, isItemAllowedByParental]
  );
  const audiobookItems = useMemo(
    () =>
      dedupeById([
        isLibraryAllowed('books') ? serverCatalog?.audiobooks || [] : [],
        isLibraryAllowed('books') ? catalog?.audiobooks || [] : [],
        localItems.filter((i) => i.kind === 'audiobook'),
      ]).filter(isItemAllowedByParental),
    [serverCatalog, catalog, localItems, dedupeById, isLibraryAllowed, isItemAllowedByParental]
  );
  const bookItems = useMemo(
    () =>
      dedupeById([
        isLibraryAllowed('comics') ? serverCatalog?.comics || [] : [],
        isLibraryAllowed('books') ? serverCatalog?.books || [] : [],
        isLibraryAllowed('books') ? catalog?.books || [] : [],
        localItems.filter((i) => i.kind === 'book'),
      ]).filter(isItemAllowedByParental),
    [serverCatalog, catalog, localItems, dedupeById, isLibraryAllowed, isItemAllowedByParental]
  );

  const shortsAndGalleryItems = useMemo(
    () =>
      dedupeById([
        isLibraryAllowed('gallery') ? serverCatalog?.gallery || [] : [],
        isLibraryAllowed('gallery') ? galleryBridgeItems : [],
        cinemaItems.filter((i) => isShortOrVerticalItem(i)),
      ]).filter(isItemAllowedByParental),
    [serverCatalog, galleryBridgeItems, cinemaItems, dedupeById, isLibraryAllowed, isItemAllowedByParental]
  );

  const customLibraryEntries = useMemo(() => {
    const defs: CustomLibraryConfig[] = serverConfig.customLibraries || [];
    return defs.map((config) => {
      const raw = serverCatalog?.customLibraries?.[config.id] || [];
      const items = dedupeById([raw]).filter(isItemAllowedByParental);
      const visMode: LibraryVisibilityMode =
        config.visibility || serverConfig.libraryStates?.[`custom:${config.id}`] || 'auto';
      const allowed = isLibraryAllowed(`custom:${config.id}`);
      const visible =
        allowed &&
        (visMode === 'enabled' ? true : visMode === 'disabled' ? false : items.length > 0);
      return { config, items, visible };
    });
  }, [
    serverConfig.customLibraries,
    serverConfig.libraryStates,
    serverCatalog?.customLibraries,
    dedupeById,
    isItemAllowedByParental,
    isLibraryAllowed,
  ]);

  const allCollectionMediaItems = useMemo(
    () =>
      dedupeById([
        cinemaItems,
        shortsAndGalleryItems,
        musicItems,
        bookItems,
        audiobookItems,
        ...customLibraryEntries.map((c) => c.items),
      ]),
    [
      cinemaItems,
      shortsAndGalleryItems,
      musicItems,
      bookItems,
      audiobookItems,
      customLibraryEntries,
      dedupeById,
    ]
  );

  const handleToggleOfflineMedia = useCallback(
    async (item: MediaItem) => {
      if (offlineMedia.isOfflinePinned(item.id)) {
        await offlineMedia.unpinMediaOffline(item.id);
      } else {
        await offlineMedia.pinMediaOffline(item);
      }
    },
    [offlineMedia]
  );

  const handleAddToCollection = useCallback(
    async (collectionId: string, itemId: string) => {
      const target = collections.find((c) => c.id === collectionId);
      if (!target) return;
      const nextIds = target.itemIds.includes(itemId)
        ? target.itemIds
        : [...target.itemIds, itemId];
      const updated = await saveCollection({
        ...target,
        itemIds: nextIds,
      });
      setCollections(updated);
    },
    [collections]
  );

  const handleToggleFavoriteMedia = useCallback((item: MediaItem) => {
    setProfileFavorites((prev) =>
      prev.includes(item.id) ? prev.filter((id) => id !== item.id) : [item.id, ...prev]
    );
  }, []);

  const handleAddYouTubeChannel = useCallback((channel: YouTubeChannel) => {
    setYoutubeChannels((prev) => {
      const existing = prev.find((c) => c.channelId === channel.channelId);
      const merged: YouTubeChannel = {
        ...channel,
        isFavorite: channel.isFavorite ?? existing?.isFavorite ?? false,
        isFollowing: channel.isFollowing ?? existing?.isFollowing ?? true,
        autoGrab: channel.autoGrab ?? existing?.autoGrab ?? false,
      };
      const next = [merged, ...prev.filter((c) => c.channelId !== channel.channelId)];
      void syncServerYouTubeChannels(next);
      return next;
    });
  }, []);

  const handleUpdateYouTubeChannel = useCallback(
    (channelId: string, patch: Partial<YouTubeChannel>) => {
      setYoutubeChannels((prev) => {
        const next = prev.map((c) => (c.channelId === channelId ? { ...c, ...patch } : c));
        void syncServerYouTubeChannels(next);
        return next;
      });
    },
    []
  );

  const handleRemoveYouTubeChannel = useCallback((channelId: string) => {
    setYoutubeChannels((prev) => {
      const next = prev.filter((c) => c.channelId !== channelId);
      void syncServerYouTubeChannels(next);
      return next;
    });
  }, []);

  const handleReplaceYouTubeChannel = useCallback(
    (oldChannelId: string, newChannel: YouTubeChannel) => {
      setYoutubeChannels((prev) => {
        const prevCh = prev.find((c) => c.channelId === oldChannelId);
        const existingTarget = prev.find((c) => c.channelId === newChannel.channelId);
        const merged: YouTubeChannel = {
          ...newChannel,
          isFavorite: prevCh?.isFavorite ?? existingTarget?.isFavorite ?? newChannel.isFavorite ?? false,
          isFollowing: prevCh?.isFollowing ?? existingTarget?.isFollowing ?? newChannel.isFollowing ?? true,
          autoGrab: prevCh?.autoGrab ?? existingTarget?.autoGrab ?? newChannel.autoGrab ?? false,
        };
        const next = [
          merged,
          ...prev.filter((c) => c.channelId !== oldChannelId && c.channelId !== newChannel.channelId),
        ];
        void syncServerYouTubeChannels(next);
        return next;
      });
      setYtFolderChannelOverrides((prev) => {
        const next = { ...prev };
        for (const [k, v] of Object.entries(next)) {
          if (v === oldChannelId) next[k] = newChannel.channelId;
        }
        return next;
      });
      setYtVideoChannelOverrides((prev) => {
        const next = { ...prev };
        for (const [k, v] of Object.entries(next)) {
          if (v === oldChannelId) next[k] = newChannel.channelId;
        }
        return next;
      });
    },
    []
  );

  const handleRefreshYouTubeChannel = useCallback(async (channel: YouTubeChannel) => {
    try {
      const res = await fetch(
        `/api/youtube/channel?q=${encodeURIComponent(channel.url)}&refresh=1`
      );
      if (!res.ok) return;
      const updated = (await res.json()) as YouTubeChannel;
      setYoutubeChannels((prev) => {
        const next = prev.map((c) =>
          c.channelId === updated.channelId
            ? {
                ...updated,
                isFavorite: c.isFavorite,
                isFollowing: c.isFollowing,
                autoGrab: c.autoGrab,
              }
            : c
        );
        void syncServerYouTubeChannels(next);
        return next;
      });
    } catch {
      // Ignore refresh error
    }
  }, []);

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
      serverCatalog.counts.audiobooks +
      Object.values(serverCatalog.customCounts || {}).reduce((s, n) => s + n, 0)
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

  const handleToggleWatchedItem = useCallback((item: MediaItem, watched: boolean) => {
    setProgressMap((prev) => {
      const next = { ...prev };
      if (!watched) {
        delete next[item.id];
      } else {
        const dur = prev[item.id]?.durationSec || (item.runtimeMin ? item.runtimeMin * 60 : 100);
        next[item.id] = {
          itemId: item.id,
          kind: 'cinema',
          title: getCleanMediaTitle(item),
          subtitle: item.seriesName || item.artist || '',
          artworkUrl: item.thumbUrl || item.artworkUrl,
          positionSec: dur,
          durationSec: dur,
          completed: true,
          updatedAt: Date.now(),
        };
      }
      return next;
    });
  }, []);

  const handleSetManyWatched = useCallback((items: MediaItem[], watched: boolean) => {
    setProgressMap((prev) => {
      const next = { ...prev };
      const now = Date.now();
      for (const item of items) {
        if (!watched) {
          delete next[item.id];
        } else {
          const dur = prev[item.id]?.durationSec || (item.runtimeMin ? item.runtimeMin * 60 : 100);
          next[item.id] = {
            itemId: item.id,
            kind: 'cinema',
            title: getCleanMediaTitle(item),
            subtitle: item.seriesName || item.artist || '',
            artworkUrl: item.thumbUrl || item.artworkUrl,
            positionSec: dur,
            durationSec: dur,
            completed: true,
            updatedAt: now,
          };
        }
      }
      return next;
    });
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

  // Music / Audiobook / Radio Audio Engine controls (Dual-Deck Crossfade ready)
  const startTrack = useCallback(
    async (track: MediaItem, queue: MediaItem[]) => {
      const idx = Math.max(
        0,
        queue.findIndex((t) => t.id === track.id)
      );
      crossfadeAutoTriggeredForIdRef.current = null;

      const currentEl = audioRef.current;
      const shouldCrossfadeDeck =
        track.kind === 'music' &&
        audioDsp.eqSettings.crossfadeSec > 0 &&
        audioSession?.mode === 'music' &&
        audioSession.item?.id !== track.id &&
        Boolean(currentEl && !currentEl.paused && currentEl.src);

      let el = currentEl;
      if (shouldCrossfadeDeck && currentEl) {
        audioDsp.triggerDeckFadeOut(currentEl, audioMuted);
        const nextDeck: 'A' | 'B' = activeDeckRef.current === 'A' ? 'B' : 'A';
        activeDeckRef.current = nextDeck;
        setActiveDeckKey(nextDeck);
        el = nextDeck === 'A' ? deckARef.current : deckBRef.current;
        audioRef.current = el;
      } else {
        const idleEl = activeDeckRef.current === 'A' ? deckBRef.current : deckARef.current;
        if (idleEl && !idleEl.paused) {
          audioDsp.clearDeckFade(idleEl);
          idleEl.pause();
        }
      }

      setRadioNowPlaying(null);
      setAudioSession({
        mode: track.kind === 'audiobook' ? 'audiobook' : 'music',
        item: track,
        queue,
        queueIndex: idx,
      });

      if (el) {
        audioDsp.clearDeckFade(el);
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
        el.playbackRate =
          track.kind === 'audiobook'
            ? audiobookRate
            : track.kind === 'music'
            ? musicPlaybackRate
            : 1;
        el.muted = audioMuted;
        if (track.kind !== 'music' || audioDsp.eqSettings.crossfadeSec <= 0) {
          el.volume = audioVolume;
        }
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
        if (track.kind === 'music' && audioDsp.eqSettings.crossfadeSec > 0) {
          audioDsp.triggerVolumeFadeIn(audioVolume, audioMuted, el);
        }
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
    [
      audiobookRate,
      musicPlaybackRate,
      audioDsp,
      audioMuted,
      audioSession?.item?.id,
      audioSession?.mode,
      audioVolume,
      bridgeSettings,
      lyricsCache,
      progressMap,
      transcodingConfig?.enabled,
    ]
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

  const startRadioStation = useCallback(
    (station: RadioStation) => {
      crossfadeAutoTriggeredForIdRef.current = null;
      radioFailoverTriedRef.current = null;
      setRadioNowPlaying(null);
      setAudioSession({
        mode: 'radio',
        station,
      });
      emitAudioTime(0, true);
      setAudioDuration(0);

      const idleEl = activeDeckRef.current === 'A' ? deckBRef.current : deckARef.current;
      if (idleEl && !idleEl.paused) {
        audioDsp.clearDeckFade(idleEl);
        idleEl.pause();
      }

      const el = audioRef.current;
      if (el) {
        audioDsp.clearDeckFade(el);
        el.volume = audioVolume;
        el.muted = audioMuted;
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
    },
    [audioDsp, audioMuted, audioVolume]
  );

  // Background Audio-Only Mode for Videos (concerts, podcasts, YouTube essays)
  const handleListenAudioOnly = useCallback(
    (item: MediaItem, currentSec: number) => {
      crossfadeAutoTriggeredForIdRef.current = null;
      setActiveVideo(null);
      setMiniPlayerItem(null);
      setRadioNowPlaying(null);
      setAudioSession({
        mode: 'music',
        item,
        queue: [item],
        queueIndex: 0,
      });
      const idleEl = activeDeckRef.current === 'A' ? deckBRef.current : deckARef.current;
      if (idleEl && !idleEl.paused) {
        audioDsp.clearDeckFade(idleEl);
        idleEl.pause();
      }
      const el = audioRef.current;
      if (el) {
        audioDsp.clearDeckFade(el);
        el.muted = audioMuted;
        el.src = item.streamUrl;
        el.onloadedmetadata = () => {
          setAudioDuration(el.duration || 0);
          if (currentSec > 1 && currentSec < (el.duration || Infinity)) {
            el.currentTime = currentSec;
          }
        };
        el.play().catch(() => {});
        audioDsp.triggerVolumeFadeIn(audioVolume, audioMuted, el);
      }
      updateMediaSessionMetadata({
        title: item.title,
        artist: item.artist || 'Audio-Only Video Stream',
        album: item.album || 'OmniGrid Background Audio',
        artworkUrl: item.artworkUrl,
      });
    },
    [audioDsp, audioMuted, audioVolume]
  );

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

  useEffect(() => {
    handleNextTrackRef.current = handleNextTrack;
  }, [handleNextTrack]);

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

  useEffect(() => {
    const onGlobalHotkey = (e: KeyboardEvent) => {
      if (activeVideo) return;
      const target = e.target as HTMLElement | null;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target?.isContentEditable
      ) {
        return;
      }
      if (e.key === '?' || (e.key === '/' && e.shiftKey)) {
        e.preventDefault();
        setShowGlobalShortcuts((v) => !v);
        return;
      }
      if (e.key === 'Escape' && showGlobalShortcuts) {
        e.preventDefault();
        setShowGlobalShortcuts(false);
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const lower = e.key.toLowerCase();
        if (lower === 'p') {
          e.preventDefault();
          toggleAudioPlay();
        } else if (lower === 'm') {
          e.preventDefault();
          setAudioMuted((m) => !m);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          handleNextTrack();
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          handlePrevTrack();
        } else if (e.key === '1') {
          e.preventDefault();
          setActivePillar('home');
        } else if (e.key === '2') {
          e.preventDefault();
          setActivePillar('movies');
        } else if (e.key === '3') {
          e.preventDefault();
          setActivePillar('tv');
        } else if (e.key === '4') {
          e.preventDefault();
          setActivePillar('music');
        } else if (e.key === '5') {
          e.preventDefault();
          setActivePillar('livetv');
        }
      }
    };
    window.addEventListener('keydown', onGlobalHotkey);
    return () => window.removeEventListener('keydown', onGlobalHotkey);
  }, [activeVideo, showGlobalShortcuts, toggleAudioPlay, handleNextTrack, handlePrevTrack]);

  const handleSeekAudio = useCallback((timeSec: number) => {
    const el = audioRef.current;
    if (!el) return;
    el.currentTime = Math.max(0, timeSec);
    emitAudioTime(el.currentTime, true);
  }, [emitAudioTime]);

  const handleSkipDelta = useCallback((deltaSec: number) => {
    const el = audioRef.current;
    if (!el) return;
    el.currentTime = Math.max(0, Math.min(el.duration || Infinity, el.currentTime + deltaSec));
  }, []);

  const handleReorderQueue = useCallback((nextQueue: MediaItem[]) => {
    setAudioSession((prev) => {
      if (!prev) return prev;
      const curId = prev.item?.id;
      const nextIdx = curId ? Math.max(0, nextQueue.findIndex((i) => i.id === curId)) : 0;
      return { ...prev, queue: nextQueue, queueIndex: nextIdx };
    });
  }, []);

  const handlePlayNextAudio = useCallback(
    (track: MediaItem) => {
      setAudioSession((prev) => {
        if (!prev || prev.mode === 'radio') {
          return {
            mode: track.kind === 'audiobook' ? 'audiobook' : 'music',
            item: track,
            queue: [track],
            queueIndex: 0,
          };
        }
        const queue = [...(prev.queue || [])].filter((t) => t.id !== track.id);
        const curId = prev.item?.id;
        const curIdx = curId ? queue.findIndex((t) => t.id === curId) : -1;
        const insertAt = curIdx >= 0 ? curIdx + 1 : 0;
        queue.splice(insertAt, 0, track);
        return {
          ...prev,
          queue,
          queueIndex: curIdx >= 0 ? curIdx : 0,
        };
      });
    },
    []
  );

  const handleAddAudioToQueue = useCallback(
    (track: MediaItem) => {
      setAudioSession((prev) => {
        if (!prev || prev.mode === 'radio') {
          return {
            mode: track.kind === 'audiobook' ? 'audiobook' : 'music',
            item: track,
            queue: [track],
            queueIndex: 0,
          };
        }
        const queue = [...(prev.queue || [])];
        if (!queue.some((t) => t.id === track.id)) {
          queue.push(track);
        }
        return { ...prev, queue };
      });
    },
    []
  );

  const handlePlaySimilar = useCallback(
    (seed: MediaItem) => {
      const seedGenres = new Set((seed.genres || []).map((g) => g.toLowerCase()));
      const seedArtist = (seed.artist || '').toLowerCase();
      const similar = musicItems
        .filter((m) => m.id !== seed.id)
        .map((m) => {
          let score = 0;
          if (seedArtist && (m.artist || '').toLowerCase() === seedArtist) score += 3;
          for (const g of m.genres || []) {
            if (seedGenres.has(g.toLowerCase())) score += 2;
          }
          if (seed.year && m.year && String(seed.year) === String(m.year)) score += 1;
          return { m, score };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, 24)
        .map((x) => x.m);
      startTrack(seed, [seed, ...similar]);
    },
    [musicItems, startTrack]
  );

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
    if (!el || !audioSession) return;
    if (audioSession.mode === 'audiobook') {
      el.playbackRate = audiobookRate;
    } else if (audioSession.mode === 'music') {
      el.playbackRate = musicPlaybackRate;
    }
  }, [audiobookRate, musicPlaybackRate, audioSession?.mode]);

  // Phone-to-TV Remote Control heartbeat & incoming SSE command handler
  useEffect(() => {
    const pushBeat = () => {
      sendRemoteHeartbeat({
        deviceId: localDeviceId,
        name: `${activeProfile.name} (${navigator.platform || 'Browser'})`,
        platform: navigator.platform || 'Web Browser',
        activePillar,
        nowPlayingTitle:
          activeVideo?.title || audioSession?.station?.name || audioSession?.item?.title || undefined,
        nowPlayingKind: activeVideo ? 'video' : audioSession?.mode || undefined,
        positionSec: Math.round(audioTimeRef.current),
        paused: !(activeVideo || isAudioPlaying),
        volume: audioMuted ? 0 : audioVolume,
      });
    };
    pushBeat();
    const hbTimer = window.setInterval(pushBeat, 10000);
    return () => window.clearInterval(hbTimer);
  }, [
    localDeviceId,
    activeProfile.name,
    activePillar,
    activeVideo?.id,
    activeVideo?.title,
    audioSession?.mode,
    audioSession?.item?.title,
    audioSession?.station?.name,
    isAudioPlaying,
    audioVolume,
    audioMuted,
  ]);

  useEffect(() => {
    let remoteSse: EventSource | null = null;
    try {
      remoteSse = new EventSource(
        `/api/server/remote/events?deviceId=${encodeURIComponent(localDeviceId)}`
      );
      remoteSse.addEventListener('command', (evt) => {
        try {
          const cmd = JSON.parse((evt as MessageEvent).data) as RemoteControlCommand;
          const el = audioRef.current;
          switch (cmd.action) {
            case 'play':
              el?.play().catch(() => {});
              break;
            case 'pause':
              el?.pause();
              break;
            case 'toggle':
              toggleAudioPlay();
              break;
            case 'seek':
              if (typeof cmd.value === 'number') handleSkipDelta(cmd.value);
              break;
            case 'volume':
              if (typeof cmd.value === 'number') {
                setAudioVolume(Math.max(0, Math.min(1, cmd.value)));
                if (cmd.value > 0) setAudioMuted(false);
              }
              break;
            case 'mute':
              setAudioMuted((m) => !m);
              break;
            case 'next':
              handleNextTrack();
              break;
            case 'prev':
              handlePrevTrack();
              break;
            case 'load_item':
              if (cmd.mediaId) {
                const target = allCollectionMediaItems.find((i) => i.id === cmd.mediaId);
                if (target) {
                  if (target.kind === 'cinema') {
                    setActiveVideo(target);
                  } else if (target.kind === 'music') {
                    setActivePillar('music');
                    startTrack(target, musicItems);
                  } else if (target.kind === 'audiobook') {
                    setActivePillar('books');
                    startTrack(target, audiobookItems);
                  }
                }
              }
              break;
          }
        } catch {
          // ignore malformed remote command
        }
      });
    } catch {
      // ignore SSE error
    }
    return () => {
      remoteSse?.close();
    };
  }, [
    localDeviceId,
    toggleAudioPlay,
    handleSkipDelta,
    handleNextTrack,
    handlePrevTrack,
    allCollectionMediaItems,
    musicItems,
    audiobookItems,
    startTrack,
  ]);

  const {
    movies: movieItems,
    tvShows: tvShowItems,
    youtubeVideos: youtubeDownloadedItems,
  } = useMemo(
    () => splitCinemaCategories(cinemaItems, effectiveYoutubeFolderHint),
    [cinemaItems, effectiveYoutubeFolderHint]
  );

  const { comics: comicBookItems, ebooks: ebookItems } = useMemo(
    () => splitBooksAndComics(bookItems),
    [bookItems]
  );

  const libraryItemCounts = useMemo<Record<string, number>>(
    () => ({
      movies: movieItems.length,
      tv: tvShowItems.length,
      livetv: liveTvChannels.length,
      youtube: youtubeDownloadedItems.length + youtubeChannels.length,
      shorts: shortsAndGalleryItems.length,
      music: musicItems.length,
      podcasts: podcastFeeds.length,
      comics: comicBookItems.length,
      books: ebookItems.length + audiobookItems.length,
      collections: collections.length + Object.keys(offlineMedia.cachedItems).length,
      radio: radioStations.length,
      grab: connectedServer ? 1 : 0,
    }),
    [
      movieItems.length,
      tvShowItems.length,
      liveTvChannels.length,
      youtubeDownloadedItems.length,
      youtubeChannels.length,
      shortsAndGalleryItems.length,
      musicItems.length,
      podcastFeeds.length,
      comicBookItems.length,
      ebookItems.length,
      audiobookItems.length,
      collections.length,
      offlineMedia.cachedItems,
      radioStations.length,
      connectedServer,
    ]
  );

  const isBuiltInLibVisible = useCallback(
    (id: string) => {
      if (id === 'home' || id === 'admin' || id === 'settings') return true;
      if (!isLibraryAllowed(id)) return false;
      const mode: LibraryVisibilityMode = serverConfig.libraryStates?.[id] || 'auto';
      if (mode === 'enabled') return true;
      if (mode === 'disabled') return false;
      return (libraryItemCounts[id] ?? 0) > 0;
    },
    [isLibraryAllowed, serverConfig.libraryStates, libraryItemCounts]
  );

  const visibleLibraryIds = useMemo(() => {
    const set = new Set<string>();
    for (const key of Object.keys(libraryItemCounts)) {
      if (isBuiltInLibVisible(key)) set.add(key);
    }
    return set;
  }, [libraryItemCounts, isBuiltInLibVisible]);

  const builtInMediaNavItems: Array<{
    id: PillarId;
    label: string;
    icon: React.ReactNode;
    accent: string;
  }> = [
    { id: 'movies', label: 'Movies', icon: <Film size={18} />, accent: '#2563EB' },
    { id: 'tv', label: 'TV Shows', icon: <Tv size={18} />, accent: '#3B82F6' },
    { id: 'livetv', label: 'Live TV', icon: <Cast size={18} />, accent: '#38BDF8' },
    { id: 'youtube', label: 'YouTube', icon: <Youtube size={18} />, accent: '#EF4444' },
    { id: 'shorts', label: 'Shorts & Gallery', icon: <Smartphone size={18} />, accent: '#EC4899' },
    { id: 'music', label: 'Music', icon: <Music2 size={18} />, accent: '#06B6D4' },
    { id: 'podcasts', label: 'Podcasts', icon: <Podcast size={18} />, accent: '#06B6D4' },
    { id: 'comics', label: 'Comics', icon: <Layers size={18} />, accent: '#A855F7' },
    { id: 'books', label: 'Books & Audio', icon: <BookOpen size={18} />, accent: '#8B5CF6' },
    { id: 'collections', label: 'Collections & Offline', icon: <FolderHeart size={18} />, accent: '#EC4899' },
    { id: 'grab', label: 'Remote Grab', icon: <DownloadCloud size={18} />, accent: '#2563EB' },
  ];

  const hiddenBuiltInCount = builtInMediaNavItems.filter(
    (item) => !isBuiltInLibVisible(item.id)
  ).length;

  const customNavItems: Array<{
    id: PillarId;
    label: string;
    icon: React.ReactNode;
    accent: string;
  }> = customLibraryEntries
    .filter((c) => c.visible)
    .map(({ config }) => ({
      id: `custom:${config.id}` as PillarId,
      label: config.name,
      accent: config.accentColor || '#10B981',
      icon:
        config.kind === 'music' ? (
          <Music2 size={18} />
        ) : config.kind === 'tv' ? (
          <Tv size={18} />
        ) : config.kind === 'youtube' ? (
          <Youtube size={18} />
        ) : config.kind === 'shorts' ? (
          <Smartphone size={18} />
        ) : config.kind === 'comics' ? (
          <Layers size={18} />
        ) : config.kind === 'books' ? (
          <BookOpen size={18} />
        ) : config.kind === 'audiobooks' ? (
          <Headphones size={18} />
        ) : (
          <Film size={18} />
        ),
    }));

  const navItems: Array<{
    id: PillarId;
    label: string;
    icon: React.ReactNode;
    accent: string;
  }> = [
    { id: 'home', label: 'Home', icon: <Home size={18} />, accent: '#2563EB' },
    ...builtInMediaNavItems.filter((item) => isBuiltInLibVisible(item.id)),
    ...customNavItems,
    { id: 'admin', label: 'Dashboard & Settings', icon: <Shield size={18} />, accent: '#10B981' },
  ];

  const activeCustomLibrary = activePillar.startsWith('custom:')
    ? customLibraryEntries.find((c) => `custom:${c.config.id}` === activePillar) || null
    : null;

  const activeLyricsText =
    audioSession?.item?.id
      ? lyricsCache[audioSession.item.id] || audioSession.item.localLyricsText || null
      : null;

  const getAudioElement = useCallback(() => audioRef.current, []);

  const openAdminSettings = useCallback((tab: AdminTab = 'libraries') => {
    setAdminTab(tab);
    setActivePillar('admin');
    setMobileNavOpen(false);
  }, []);

  const navigateToPillar = useCallback(
    (pillar: PillarId) => {
      if (pillar === 'radio') {
        setActivePillar('music');
        setRequestedMusicTab('radio');
      } else if (pillar === 'settings') {
        openAdminSettings('libraries');
      } else {
        setActivePillar(pillar);
      }
    },
    [openAdminSettings]
  );

  const progressList = useMemo(() => Object.values(progressMap), [progressMap]);

  const handleHomePlayCinema = useCallback((item: MediaItem) => {
    setPendingVideoQuality(undefined);
    setActiveVideo(item);
  }, []);

  const handleHomeOpenDetail = useCallback((item: MediaItem) => {
    setDetailMediaItem(item);
  }, []);

  const handleHomePlayMusic = useCallback(
    (item: MediaItem) => {
      setActivePillar('music');
      startTrack(item, musicItems);
    },
    [musicItems, startTrack]
  );

  const handleHomeOpenMusicAlbum = useCallback((album: string, artist: string) => {
    setRequestedMusicAlbum({ album, artist });
    setActivePillar('music');
  }, []);

  const handleHomePlayAudiobook = useCallback(
    (item: MediaItem) => {
      setActivePillar('books');
      startTrack(item, audiobookItems);
    },
    [audiobookItems, startTrack]
  );

  const handleHomePlayRadio = useCallback(
    (station: RadioStation) => {
      setActivePillar('music');
      setRequestedMusicTab('radio');
      startRadioStation(station);
    },
    [startRadioStation]
  );

  const handleHomePlayLiveTv = useCallback((ch: LiveTvChannel) => {
    setPendingLiveTvChannelId(ch.id);
    setActivePillar('livetv');
  }, []);

  const handleHomeOpenBook = useCallback((item: MediaItem) => {
    const isComic =
      item.sourceLibrary === 'comics' ||
      item.extension.toLowerCase() === '.cbz' ||
      item.extension.toLowerCase() === '.cbr';
    setActivePillar(isComic ? 'comics' : 'books');
    setExternalOpenBook(item);
  }, []);

  const handleOpenLocalMediaDialog = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleSaveMusicPlaylist = useCallback(
    async (payload: Partial<MediaCollection> & { name: string }) => {
      const next = await saveCollection(payload);
      setCollections(next);
    },
    []
  );

  const handleDeleteMusicPlaylist = useCallback(async (id: string) => {
    const next = await deleteCollection(id);
    setCollections(next);
  }, []);

  const handleClearRequestedMusicAlbum = useCallback(() => setRequestedMusicAlbum(null), []);
  const handleClearRequestedMusicTab = useCallback(() => setRequestedMusicTab(null), []);
  const handleOpenSpotifyPlayer = useCallback(() => setShowSpotifyPlayer(true), []);

  const handlePlayMusicTrack = useCallback(
    (track: MediaItem, queue: MediaItem[]) => {
      startTrack(track, queue);
    },
    [startTrack]
  );

  const handleAttachLocalLyrics = useCallback((trackId: string, text: string) => {
    setLyricsCache((prev) => ({ ...prev, [trackId]: text }));
  }, []);

  const handleOpenArtistModal = useCallback((name: string) => {
    setArtistModalName(name);
  }, []);

  const handleSendToGrabber = useCallback((q: string) => {
    setPendingGrabUrl(q);
    setActivePillar('grab');
  }, []);

  const handlePlayCollectionQueue = useCallback(
    (items: MediaItem[], shuffleQueue = false) => {
      if (items.length === 0) return;
      const ordered = [...items];
      if (shuffleQueue && ordered.length > 1) {
        for (let i = ordered.length - 1; i > 0; i -= 1) {
          const j = Math.floor(Math.random() * (i + 1));
          const tmp = ordered[i];
          ordered[i] = ordered[j];
          ordered[j] = tmp;
        }
      }
      const audioOnly = ordered.filter((it) => it.kind === 'music' || it.kind === 'audiobook');
      if (audioOnly.length > 0 && audioOnly.length >= ordered.length / 2) {
        const first = audioOnly[0];
        setActivePillar(first.kind === 'audiobook' ? 'books' : 'music');
        startTrack(first, audioOnly);
        return;
      }
      const first = ordered[0];
      if (first.kind === 'cinema') {
        setPendingVideoQuality(undefined);
        setActiveVideo(first);
      } else if (first.kind === 'music') {
        setActivePillar('music');
        startTrack(first, musicItems);
      } else if (first.kind === 'audiobook') {
        setActivePillar('books');
        startTrack(first, audiobookItems);
      } else {
        setActivePillar('books');
        setExternalOpenBook(first);
      }
    },
    [audiobookItems, musicItems, startTrack]
  );

  const handleRefreshRadioNowPlaying = useCallback(() => {
    if (audioSession?.station) pollRadioMetadata(audioSession.station, true);
  }, [audioSession?.station, pollRadioMetadata]);

  const handleSyncRadioBridge = useCallback(() => {
    syncRadioState(bridgeSettings);
  }, [bridgeSettings, syncRadioState]);

  const musicRadioProps = useMemo<NonNullable<React.ComponentProps<typeof MusicView>['radioProps']>>(
    () => ({
      stations: radioStations,
      activeStation: audioSession?.mode === 'radio' ? audioSession.station || null : null,
      nowPlaying: radioNowPlaying,
      isPlaying: audioSession?.mode === 'radio' && isAudioPlaying,
      isRefreshingMeta: isRefreshingRadio,
      isSyncingBridge: isSyncingRadio,
      pollIntervalSec: bridgeSettings.radioPollIntervalSec,
      hiddenCount: effectiveHiddenIds.length,
      sleepRemainingSec: audioDsp.sleepRemainingSec,
      onSetSleepMinutes: audioDsp.setSleepTimerMinutes,
      onCancelSleep: audioDsp.cancelSleepTimer,
      onOpenArtist: handleOpenArtistModal,
      onSendToGrabber: handleSendToGrabber,
      onPlayStation: startRadioStation,
      onTogglePlay: toggleAudioPlay,
      onRefreshNowPlaying: handleRefreshRadioNowPlaying,
      onSyncBridge: handleSyncRadioBridge,
      onAddCustomStation: handleAddCustomRadioStation,
      onDeleteStation: handleDeleteRadioStation,
      onUpdateStation: handleUpdateRadioStation,
      onRestoreHiddenPresets: handleRestoreRadioPresets,
    }),
    [
      radioStations,
      audioSession?.mode,
      audioSession?.station,
      radioNowPlaying,
      isAudioPlaying,
      isRefreshingRadio,
      isSyncingRadio,
      bridgeSettings.radioPollIntervalSec,
      effectiveHiddenIds.length,
      audioDsp.sleepRemainingSec,
      audioDsp.setSleepTimerMinutes,
      audioDsp.cancelSleepTimer,
      handleOpenArtistModal,
      handleSendToGrabber,
      startRadioStation,
      toggleAudioPlay,
      handleRefreshRadioNowPlaying,
      handleSyncRadioBridge,
      handleAddCustomRadioStation,
      handleDeleteRadioStation,
      handleUpdateRadioStation,
      handleRestoreRadioPresets,
    ]
  );

  const activeAudioFallbackArtwork = useMemo(() => {
    const active = audioSession?.item;
    if (!active || audioSession?.mode === 'radio') return undefined;
    const bridgePatchArt = bridgeMetadataMap[active.id]?.artworkUrl;
    if (bridgePatchArt && bridgePatchArt !== active.artworkUrl) return bridgePatchArt;

    const targetAlb = (
      normalizeAlbumTitleForMatch(active.album) ||
      active.album ||
      ''
    )
      .trim()
      .toLowerCase();
    const isGeneric = !targetAlb || targetAlb === 'single' || targetAlb === 'singles';
    const pool = [...(audioSession.queue || []), ...musicItems, ...audiobookItems];
    for (const candidate of pool) {
      if (!candidate.artworkUrl || candidate.artworkUrl === active.artworkUrl) continue;
      if (!isGeneric) {
        const candAlb = (
          normalizeAlbumTitleForMatch(candidate.album) ||
          candidate.album ||
          ''
        )
          .trim()
          .toLowerCase();
        if (candAlb === targetAlb) return candidate.artworkUrl;
      }
    }
    return bridgePatchArt || undefined;
  }, [audioSession, bridgeMetadataMap, musicItems, audiobookItems]);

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
    const media = allCollectionMediaItems
      .filter((i) => {
        const clean = getCleanMediaTitle(i).toLowerCase();
        return (
          clean.includes(q) ||
          i.title.toLowerCase().includes(q) ||
          (i.seriesName || '').toLowerCase().includes(q) ||
          (i.artist || '').toLowerCase().includes(q) ||
          (i.album || '').toLowerCase().includes(q)
        );
      })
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
    allCollectionMediaItems,
    radioStations,
    youtubeChannels,
    liveTvChannels,
  ]);

  if (shareToken) {
    return <GuestShareView token={shareToken} />;
  }

  return (
    <div
      className="flex min-h-screen overflow-x-hidden bg-[#0A0D14] text-[#F1F5F9]"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer.files?.length) {
          handleLocalFilesSelected(e.dataTransfer.files);
        }
      }}
    >
      {/* Hidden Dual-Deck HTML5 Audio Elements for Gapless & Crossfade Playback */}
      {(['A', 'B'] as const).map((deckId) => (
        <audio
          key={deckId}
          data-deck={deckId}
          ref={(node) => {
            if (deckId === 'A') deckARef.current = node;
            else deckBRef.current = node;
            if (activeDeckRef.current === deckId) {
              audioRef.current = node;
            }
          }}
          onPlay={() => {
            if (activeDeckRef.current !== deckId) return;
            setIsAudioPlaying(true);
            updateMediaSessionPlaybackState('playing');
          }}
          onPause={() => {
            if (activeDeckRef.current !== deckId) return;
            setIsAudioPlaying(false);
            updateMediaSessionPlaybackState('paused');
            const el = audioRef.current;
            if (
              el &&
              audioSession?.mode === 'audiobook' &&
              audioSession.item &&
              Number.isFinite(el.duration) &&
              el.duration > 0
            ) {
              lastAudiobookProgressSavedAtRef.current = Date.now();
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
          onTimeUpdate={(e) => {
            if (activeDeckRef.current !== deckId) return;
            const el = e.currentTarget;
            emitAudioTime(el.currentTime);
            if (Number.isFinite(el.duration) && el.duration > 0) {
              if (Math.abs(audioDuration - el.duration) > 0.5) {
                setAudioDuration(el.duration);
              }
              if (audioSession?.mode !== 'radio') {
                updateMediaSessionPosition(el.duration, el.currentTime, el.playbackRate);
              }
            }
            if (
              audioSession?.mode === 'music' &&
              audioSession.item &&
              audioDsp.eqSettings.crossfadeSec > 0 &&
              repeatMode !== 'one' &&
              !audioDsp.sleepEndOfTrack &&
              Number.isFinite(el.duration) &&
              el.duration > audioDsp.eqSettings.crossfadeSec + 2 &&
              el.duration - el.currentTime <= audioDsp.eqSettings.crossfadeSec &&
              crossfadeAutoTriggeredForIdRef.current !== audioSession.item.id
            ) {
              const q = audioSession.queue || [];
              const idx = audioSession.queueIndex ?? 0;
              const hasNext =
                q.length > 1 && (shuffle || repeatMode === 'all' || idx + 1 < q.length);
              if (hasNext) {
                crossfadeAutoTriggeredForIdRef.current = audioSession.item.id;
                handleNextTrackRef.current();
              }
            }
            if (
              audioSession?.mode === 'audiobook' &&
              audioSession.item &&
              Number.isFinite(el.duration) &&
              el.duration > 0
            ) {
              const nowMs = Date.now();
              if (nowMs - lastAudiobookProgressSavedAtRef.current >= 3000) {
                lastAudiobookProgressSavedAtRef.current = nowMs;
                handleSaveProgress({
                  itemId: audioSession.item.id,
                  kind: 'audiobook',
                  title: audioSession.item.title,
                  subtitle: audioSession.item.artist || 'Audiobook',
                  artworkUrl: audioSession.item.artworkUrl,
                  positionSec: el.currentTime,
                  durationSec: el.duration,
                  updatedAt: nowMs,
                });
              }
            }
          }}
          onEnded={() => {
            if (activeDeckRef.current !== deckId) return;
            if (audioDsp.sleepEndOfTrack) {
              audioDsp.cancelSleepTimer();
              setIsAudioPlaying(false);
              updateMediaSessionPlaybackState('paused');
              return;
            }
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
          onError={(e) => {
            if (activeDeckRef.current !== deckId) return;
            const el = e.currentTarget;
            const item = audioSession?.item;
            if (
              audioSession?.mode === 'radio' &&
              audioSession.station?.backupUrl &&
              radioFailoverTriedRef.current !== audioSession.station.id
            ) {
              radioFailoverTriedRef.current = audioSession.station.id;
              el.src = `/api/radio/stream?url=${encodeURIComponent(audioSession.station.backupUrl)}`;
              el.play().catch(() => {});
              return;
            }
            if (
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
      ))}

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
        <div className="flex items-center justify-between border-b border-[#1E293B] px-5 pt-[max(1rem,env(safe-area-inset-top))] pb-4">
          <button
            type="button"
            onClick={() => {
              setActivePillar('home');
              setMobileNavOpen(false);
            }}
            className="flex items-center gap-3 text-left"
          >
            <img
              src={originalOmniGridLogo}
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
                className={`flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-[#111622] text-[#F1F5F9]'
                    : 'text-[#94A3B8] hover:bg-[#111622]/60 hover:text-[#F1F5F9]'
                }`}
              >
                <span style={{ color: isActive ? item.accent : undefined }}>{item.icon}</span>
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
          {hiddenBuiltInCount > 0 && (
            <button
              type="button"
              onClick={() => openAdminSettings('libraries')}
              className="mt-2 flex w-full items-center justify-between rounded-lg border border-dashed border-[#1E293B] px-3 py-2 text-[11px] text-[#64748B] hover:border-[#334155] hover:text-[#94A3B8]"
            >
              <span>{hiddenBuiltInCount} empty hidden</span>
              <span className="text-[#38BDF8]">Manage</span>
            </button>
          )}
        </nav>

        {/* Mega-Suite Quick Launch Strip */}
        <div className="border-t border-[#1E293B] px-3 py-2.5">
          <p className="mb-1.5 px-1 font-mono-data text-[10px] uppercase tracking-wider text-[#64748B]">
            Quick Utilities
          </p>
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() => {
                setShowRemoteModal(true);
                setMobileNavOpen(false);
              }}
              title="Phone-to-TV Remote Control"
              className="flex flex-col items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] py-1.5 text-[10px] text-[#CBD5E1] hover:border-[#38BDF8] hover:text-white"
            >
              <MonitorSmartphone size={13} className="text-[#38BDF8]" />
              Remote
            </button>
            <button
              type="button"
              onClick={() => {
                setShowMultiViewModal(true);
                setMobileNavOpen(false);
              }}
              title="Multi-View 4-Screen Grid"
              className="flex flex-col items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] py-1.5 text-[10px] text-[#CBD5E1] hover:border-[#38BDF8] hover:text-white"
            >
              <LayoutGrid size={13} className="text-[#2563EB]" />
              Multi-View
            </button>
            <button
              type="button"
              onClick={() => {
                setShowCalendarModal(true);
                setMobileNavOpen(false);
              }}
              title="DVR, Grabber & Release Calendar"
              className="flex flex-col items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] py-1.5 text-[10px] text-[#CBD5E1] hover:border-[#38BDF8] hover:text-white"
            >
              <Calendar size={13} className="text-[#F59E0B]" />
              Calendar
            </button>
            <button
              type="button"
              onClick={() => {
                setShowRouletteModal(true);
                setMobileNavOpen(false);
              }}
              title="What Should We Watch? Roulette"
              className="flex flex-col items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] py-1.5 text-[10px] text-[#CBD5E1] hover:border-[#38BDF8] hover:text-white"
            >
              <Dices size={13} className="text-[#EC4899]" />
              Roulette
            </button>
            <button
              type="button"
              onClick={() => {
                setShowRequestsModal(true);
                setMobileNavOpen(false);
              }}
              title="Household Media Requests"
              className="flex flex-col items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] py-1.5 text-[10px] text-[#CBD5E1] hover:border-[#38BDF8] hover:text-white"
            >
              <Inbox size={13} className="text-[#10B981]" />
              Requests
            </button>
            <button
              type="button"
              onClick={() => {
                setShowScreensaver(true);
                setMobileNavOpen(false);
              }}
              title="Ambient TV Photo Frame Screensaver"
              className="flex flex-col items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] py-1.5 text-[10px] text-[#CBD5E1] hover:border-[#38BDF8] hover:text-white"
            >
              <Sparkles size={13} className="text-[#8B5CF6]" />
              Frame
            </button>
          </div>
        </div>

        {/* Bottom Connection & Library Summary + Mobile Bottom Bar Shortcut */}
        <div className="space-y-2 border-t border-[#1E293B] p-4">
          <button
            type="button"
            onClick={() => openAdminSettings('appearance')}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 py-2 text-xs font-medium text-[#38BDF8] hover:border-[#38BDF8] lg:hidden"
          >
            <Settings size={13} />
            Customize Bottom Bar
          </button>
          <button
            type="button"
            onClick={() => openAdminSettings('integrations')}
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
                : 'Open Dashboard Settings'}
            </p>
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Floating Translucent Streaming Top Bar */}
        <header className="sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-[#1E293B]/80 bg-[#0A0D14]/95 px-3 pt-[max(0.625rem,env(safe-area-inset-top))] pb-2.5 backdrop-blur-xl sm:px-4 lg:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open Navigation"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#F1F5F9] lg:hidden"
            >
              <Menu size={18} />
            </button>

            <div className="relative flex min-w-0 flex-1 max-w-md items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <Search
                  size={15}
                  className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-[#94A3B8]"
                />
                <input
                  type="search"
                  value={globalQuery}
                  onChange={(e) => setGlobalQuery(e.target.value)}
                  placeholder="Search cinema, Live TV, YouTube, music..."
                  className="h-9 w-full min-w-0 rounded-full border border-[#1E293B] bg-[#111622]/90 pr-3 pl-9 text-sm text-[#F1F5F9] placeholder:text-[#94A3B8]/60 transition-colors focus:border-[#2563EB]"
                />
              </div>
              <button
                type="button"
                onClick={() => setShowGlobalSearch(true)}
                title="Command Palette Search (Cmd/Ctrl + K)"
                className="hidden xl:inline-flex h-9 items-center gap-1 rounded-full border border-[#1E293B] bg-[#111622] px-3 font-mono-data text-[11px] text-[#94A3B8] hover:border-[#2563EB] hover:text-white whitespace-nowrap shrink-0"
              >
                ⌘K
              </button>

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
                            setRequestedYouTubeChannelQuery(ch.channelId);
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
                            {getCleanMediaTitle(item)}
                          </span>
                          <span className="font-mono-data shrink-0 uppercase text-[#94A3B8]">
                            {item.sourceLibrary === 'tv' ? 'TV' : item.kind}
                          </span>
                        </button>
                      ))}
                      {globalResults.stations.map((station) => (
                        <button
                          key={station.id}
                          type="button"
                          onClick={() => {
                            setGlobalQuery('');
                            setActivePillar('music');
                            setRequestedMusicTab('radio');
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

          <div className="flex shrink-0 items-center justify-end gap-1.5">
            <PWAInstallButton compact />

            <button
              type="button"
              onClick={() => setTvMode((t) => !t)}
              title="Toggle TV / Remote D-Pad Mode"
              aria-label="Toggle TV D-Pad Mode"
              className={`hidden sm:inline-flex h-9 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                tvMode
                  ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-[#38BDF8]'
                  : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1] hover:text-white'
              }`}
            >
              <Gamepad2 size={14} />
              <span className="hidden 2xl:inline">{tvMode ? 'TV Mode On' : 'TV Mode'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowProfileGate(true)}
              aria-label={`Active Profile: ${activeProfile.name}`}
              title={`Profile: ${activeProfile.name}`}
              className="inline-flex h-9 items-center gap-2 rounded-full border border-[#1E293B] bg-[#111622] px-1.5 xl:pr-3 text-xs font-medium text-[#F1F5F9] hover:border-[#2563EB] whitespace-nowrap shrink-0"
            >
              <span
                className="flex h-6 w-6 items-center justify-center rounded-full text-xs"
                style={{ backgroundColor: activeProfile.avatarColor }}
              >
                {activeProfile.avatarEmoji || activeProfile.name.charAt(0).toUpperCase()}
              </span>
              <span className="hidden xl:inline">{activeProfile.name}</span>
            </button>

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
                <div className="absolute top-11 right-0 z-50 w-80 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-2xl border border-[#1E293B] bg-[#0B0F18] shadow-2xl">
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
              onClick={() => setShowUploadModal(true)}
              title="Upload Media to Server"
              aria-label="Upload Media to Server"
              className="flex h-9 w-9 items-center justify-center rounded-full border border-[#1E293B] bg-[#111622] text-[#CBD5E1] hover:border-[#2563EB] hover:text-white shrink-0"
            >
              <Upload size={15} />
            </button>

            <button
              type="button"
              onClick={() => setShowAnalytics(true)}
              title="Activity & Wrapped Stats"
              aria-label="Activity & Wrapped Stats"
              className="hidden sm:flex h-9 w-9 items-center justify-center rounded-full border border-[#1E293B] bg-[#111622] text-[#CBD5E1] hover:border-violet-400 hover:text-white shrink-0"
            >
              <BarChart3 size={15} />
            </button>

            <button
              type="button"
              onClick={() => setShowGlobalShortcuts(true)}
              title="Keyboard Shortcuts (?)"
              aria-label="Keyboard Shortcuts"
              className="hidden sm:flex h-9 w-9 items-center justify-center rounded-full border border-[#1E293B] bg-[#111622] text-[#CBD5E1] hover:border-[#38BDF8] hover:text-white shrink-0"
            >
              <Keyboard size={15} />
            </button>

            <button
              type="button"
              onClick={() => setShowQrBackup(true)}
              title="QR Connect & Backup"
              aria-label="QR Connect & Backup"
              className="hidden sm:flex h-9 w-9 items-center justify-center rounded-full border border-[#1E293B] bg-[#111622] text-[#CBD5E1] hover:border-[#38BDF8] hover:text-white shrink-0"
            >
              <QrCode size={15} />
            </button>

            <button
              type="button"
              onClick={() => syncAllCatalogs(bridgeSettings)}
              disabled={isSyncing}
              title="Rescan Server"
              aria-label="Rescan Server"
              className="hidden sm:inline-flex h-9 items-center gap-1.5 rounded-full border border-[#1E293B] bg-[#111622] px-2.5 xl:px-3.5 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw size={13} className={isSyncing ? 'animate-spin' : ''} />
              <span className="hidden xl:inline">Rescan Server</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Open Local Media"
              aria-label="Open Local Media"
              className="hidden md:inline-flex h-9 items-center gap-1.5 rounded-full bg-[#2563EB] px-2.5 xl:px-4 text-xs font-medium text-white hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
            >
              <FolderOpen size={14} />
              <span className="hidden xl:inline">Open Local Media</span>
            </button>
          </div>
        </header>

        {/* Active Pillar Viewport */}
        <main
          className={`mx-auto w-full max-w-7xl flex-1 px-3 sm:px-4 pt-4 sm:pt-5 lg:px-8 ${
            audioSession ? 'pb-40 lg:pb-24' : 'pb-24 lg:pb-8'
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
              progressList={progressList}
              visibleLibraryIds={visibleLibraryIds}
              customLibraries={customLibraryEntries}
              onNavigate={navigateToPillar}
              onPlayCinema={handleHomePlayCinema}
              onOpenDetail={handleHomeOpenDetail}
              onPlayMusic={handleHomePlayMusic}
              onOpenMusicAlbum={handleHomeOpenMusicAlbum}
              onPlayAudiobook={handleHomePlayAudiobook}
              onPlayRadio={handleHomePlayRadio}
              onPlayLiveTv={handleHomePlayLiveTv}
              onOpenBook={handleHomeOpenBook}
              onOpenLocalFiles={handleOpenLocalMediaDialog}
              hiddenSections={homeHiddenSections}
              onChangeHiddenSections={setHomeHiddenSections}
            />
          )}

          {(activePillar === 'movies' || activePillar === 'tv') && (
            <CinemaView
              key={activePillar}
              mode={activePillar}
              items={activePillar === 'movies' ? movieItems : tvShowItems}
              progressMap={progressMap}
              isRefreshingMetadata={isRefreshingMetadata}
              hoverPreviews={hoverPreviews}
              onSelectVideo={(item) => setDetailMediaItem(item)}
              onQuickPlay={(item) => {
                setPendingVideoQuality(undefined);
                setActiveVideo(item);
              }}
              onEditMetadata={(item) => setEditingMetadataItem(item)}
              onToggleWatched={handleToggleWatchedItem}
              onMarkManyWatched={handleSetManyWatched}
              onOpenLocalFiles={() => fileInputRef.current?.click()}
              onGoToSettings={() => openAdminSettings('libraries')}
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
              onGoToSettings={() => openAdminSettings('integrations')}
              onOpenMultiView={() => setShowMultiViewModal(true)}
              onOpenCalendar={() => setShowCalendarModal(true)}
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
              onAddChannel={handleAddYouTubeChannel}
              onUpdateChannel={handleUpdateYouTubeChannel}
              onReplaceChannel={handleReplaceYouTubeChannel}
              onRemoveChannel={handleRemoveYouTubeChannel}
              onRefreshChannel={handleRefreshYouTubeChannel}
              onGoToSettings={() => openAdminSettings('libraries')}
              onOpenLocalVideos={() => fileInputRef.current?.click()}
              onPlayDownloadedVideo={(item) => setDetailMediaItem(item)}
              onRefreshCatalog={() => syncAllCatalogs(bridgeSettings)}
              folderChannelOverrides={ytFolderChannelOverrides}
              videoChannelOverrides={ytVideoChannelOverrides}
              onAssignFolderChannel={handleAssignFolderYouTubeChannel}
              onAssignVideoChannel={handleAssignVideoYouTubeChannel}
              onAssignManyVideoChannels={handleAssignManyVideosYouTubeChannel}
              ytWatchQueue={ytWatchQueue}
              onChangeYtWatchQueue={setYtWatchQueue}
              requestedChannelQuery={requestedYouTubeChannelQuery}
              onClearRequestedChannel={() => setRequestedYouTubeChannelQuery(null)}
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
              creatorFeeds={shortsCreatorFeeds}
              youtubeChannels={youtubeChannels}
              bridgeSettings={bridgeSettings}
              connectedServer={connectedServer}
              shortsPreferences={shortsPreferences}
              onChangeShortsPreferences={setShortsPreferences}
              isRefreshing={isSyncing}
              isOrganizing={isOrganizingShorts}
              organizeNotice={shortsOrganizeNotice}
              onAddYouTubeChannel={handleAddYouTubeChannel}
              onRefreshYouTubeChannel={handleRefreshYouTubeChannel}
              onAddCreatorFeed={(feed) =>
                setShortsCreatorFeeds((prev) => [feed, ...prev.filter((f) => f.id !== feed.id)])
              }
              onRemoveCreatorFeed={(id) =>
                setShortsCreatorFeeds((prev) => prev.filter((f) => f.id !== id))
              }
              onRefreshCreatorFeed={async (feed) => {
                try {
                  const platformArg =
                    feed.platform === 'youtube' ||
                    feed.platform === 'tiktok' ||
                    feed.platform === 'instagram' ||
                    feed.platform === 'reddit' ||
                    feed.platform === 'vimeo' ||
                    feed.platform === 'rss'
                      ? feed.platform
                      : undefined;
                  const updated = await fetchShortsCreatorFeed(
                    feed.url || feed.handle,
                    true,
                    platformArg
                  );
                  setShortsCreatorFeeds((prev) =>
                    prev.map((f) => (f.id === updated.id || f.id === feed.id ? updated : f))
                  );
                } catch {
                  // Keep cached feed if refresh fails
                }
              }}
              onOpenYouTubeChannel={(query) => {
                setRequestedYouTubeChannelQuery(query);
                setActivePillar('youtube');
              }}
              onQueueRemoteGrab={(url) => {
                setPendingGrabUrl(url);
                setActivePillar('grab');
              }}
              onOpenDetail={(item) => setDetailMediaItem(item)}
              onEditMetadata={(item) => setEditingMetadataItem(item)}
              onOpenTheater={(item) => {
                setPendingVideoQuality(undefined);
                setActiveVideo(item);
              }}
              onRefresh={() => syncAllCatalogs(bridgeSettings)}
              onOrganizeToGallery={handleOrganizeShortsToGallery}
              onGoToSettings={() => openAdminSettings('libraries')}
              onOpenLocalFiles={() => fileInputRef.current?.click()}
            />
          )}

          {activePillar === 'music' && (
            <MusicView
              tracks={musicItems}
              activeTrack={audioSession?.mode === 'music' ? audioSession.item || null : null}
              isPlaying={audioSession?.mode === 'music' && isAudioPlaying}
              getAudioElement={getAudioElement}
              lyricsText={activeLyricsText}
              isRefreshingMetadata={isRefreshingMetadata}
              isFetchingLyrics={isFetchingLyrics}
              requestedAlbumKey={requestedMusicAlbum}
              requestedTab={requestedMusicTab}
              favoriteIds={profileFavorites}
              playlists={collections}
              radioProps={musicRadioProps}
              analyserRef={audioDsp.analyserRef}
              crossfadeSec={audioDsp.eqSettings.crossfadeSec}
              onChangeCrossfadeSec={audioDsp.setCrossfadeSec}
              musicPlaybackRate={musicPlaybackRate}
              onChangeMusicPlaybackRate={setMusicPlaybackRate}
              onToggleFavorite={handleToggleFavoriteMedia}
              onSavePlaylist={handleSaveMusicPlaylist}
              onDeletePlaylist={handleDeleteMusicPlaylist}
              onAddToPlaylist={handleAddToCollection}
              onClearRequestedAlbum={handleClearRequestedMusicAlbum}
              onClearRequestedTab={handleClearRequestedMusicTab}
              onOpenFullPlayer={handleOpenSpotifyPlayer}
              onPlayTrack={handlePlayMusicTrack}
              onPlayNext={handlePlayNextAudio}
              onAddToQueue={handleAddAudioToQueue}
              onTogglePlay={toggleAudioPlay}
              onSeekTo={handleSeekAudio}
              onAttachLocalLyrics={handleAttachLocalLyrics}
              onFetchLyrics={handleFetchLyricsForTrack}
              onOpenLocalFiles={handleOpenLocalMediaDialog}
              onRefreshMetadata={handleRefreshAllMetadata}
              onOpenArtist={handleOpenArtistModal}
            />
          )}

          {activePillar === 'podcasts' && (
            <PodcastsView
              feeds={podcastFeeds}
              activeAudioId={audioSession?.item?.id}
              isPlaying={isAudioPlaying}
              bridgeSettings={bridgeSettings}
              silenceSkip={audioDsp.eqSettings.silenceSkip}
              onToggleSilenceSkip={audioDsp.toggleSilenceSkip}
              onFeedsChange={setPodcastFeeds}
              onPlayEpisode={(feed: PodcastFeed, episode: PodcastEpisode, startSec?: number) => {
                const queue = feed.episodes.map((e) => podcastEpisodeToMediaItem(feed, e));
                const target = podcastEpisodeToMediaItem(feed, episode);
                startTrack(target, queue);
                if (typeof startSec === 'number' && startSec > 0) {
                  window.setTimeout(() => {
                    if (audioRef.current) audioRef.current.currentTime = startSec;
                  }, 350);
                }
              }}
              onPlayQueue={(feed: PodcastFeed, episodes: PodcastEpisode[]) => {
                if (episodes.length === 0) return;
                const queue = episodes.map((e) => podcastEpisodeToMediaItem(feed, e));
                startTrack(queue[0], queue);
              }}
              onTogglePlay={toggleAudioPlay}
            />
          )}

          {activePillar === 'collections' && (
            <CollectionsView
              collections={collections}
              allItems={allCollectionMediaItems}
              progressMap={progressMap}
              offlineItems={offlineMedia.cachedItems}
              totalOfflineBytes={offlineMedia.totalCachedBytes}
              onSaveCollection={async (payload) => {
                const next = await saveCollection(payload);
                setCollections(next);
              }}
              onDeleteCollection={async (id) => {
                const next = await deleteCollection(id);
                setCollections(next);
              }}
              onPlayMediaItem={(item) => {
                if (item.kind === 'cinema') {
                  setPendingVideoQuality(undefined);
                  setActiveVideo(item);
                } else if (item.kind === 'music') {
                  setActivePillar('music');
                  startTrack(item, musicItems);
                } else if (item.kind === 'audiobook') {
                  setActivePillar('books');
                  startTrack(item, audiobookItems);
                } else {
                  setActivePillar('books');
                  setExternalOpenBook(item);
                }
              }}
              onPlayCollectionQueue={handlePlayCollectionQueue}
              onUnpinOffline={offlineMedia.unpinMediaOffline}
              onClearOffline={offlineMedia.clearAllOfflineMedia}
              onSendToGrabber={(queryOrTitle) => {
                setPendingGrabUrl(queryOrTitle);
                setActivePillar('grab');
              }}
              onOpenRoulette={() => setShowRouletteModal(true)}
              onOpenRequests={() => setShowRequestsModal(true)}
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
              isOfflinePinned={offlineMedia.isOfflinePinned}
              offlineDownloadingIds={downloadingIdsSet}
              onToggleOffline={handleToggleOfflineMedia}
            />
          )}

          {activePillar === 'grab' && (
            <RemoteGrabView
              bridgeSettings={bridgeSettings}
              connectedServer={connectedServer}
              initialUrl={pendingGrabUrl}
              onClearInitialUrl={() => setPendingGrabUrl('')}
              onGoToSettings={() => openAdminSettings('integrations')}
              onRefreshCatalog={() => syncBridge(bridgeSettings)}
            />
          )}

          {(activePillar === 'admin' || activePillar === 'settings') && (
            <AdminDashboardView
              activeTab={activePillar === 'settings' && adminTab === 'overview' ? 'libraries' : adminTab}
              onTabChange={setAdminTab}
              onServerCatalogUpdated={(updatedCatalog) => setServerCatalog(updatedCatalog)}
              onRescanAll={() => syncAllCatalogs(bridgeSettings)}
              onTranscodingSaved={(tc) => setTranscodingConfig(tc)}
              onSendToGrabber={(q) => {
                setPendingGrabUrl(q);
                setActivePillar('grab');
              }}
              settingsProps={{
                settings: bridgeSettings,
                serverConfig,
                serverConfigLoaded,
                serverPlatform,
                serverConfigPath,
                serverCatalogCounts: serverCatalog?.counts,
                serverCatalogErrors: serverCatalog?.errors,
                serverCustomCounts: serverCatalog?.customCounts,
                libraryItemCounts,
                connectedServer,
                connectionError,
                isConnecting: isSyncing,
                isSavingServerConfig,
                isSavingMediaSnapshot,
                serverSaveMessage,
                isSyncingLiveTv,
                localItemCount: localItems.length,
                liveTvChannelCount: liveTvChannels.length,
                liveTvProgramCount: liveTvPrograms.length,
                notificationsEnabled,
                notificationPermission: permissionState,
                onToggleNotifications: toggleNotifications,
                onTestNotification: () =>
                  addNotification({
                    title: 'OmniGrid Test Notification',
                    body: 'Push alerts and in-app notifications are active on this device.',
                    kind: 'system',
                    targetPillar: 'admin',
                  }),
                onOpenQrBackup: () => setShowQrBackup(true),
                onSaveServerConfig: handleSaveServerConfig,
                onSaveMediaSnapshot: handleSaveExistingMedia,
                onSaveBridgeOnly: handleSaveBridgeOnly,
                onSaveAndTest: handleSaveAndTestSettings,
                onSaveSourcesAndLiveTv: handleSaveSourcesAndLiveTv,
                onOpenLocalFiles: () => fileInputRef.current?.click(),
                onClearLocalFiles: () => {
                  setLocalItems([]);
                  clearSavedLocalItemsDb().catch(() => {});
                },
                activeProfileId: activeProfile.id,
                themePreset,
                uiDensity,
                tvMode,
                biasLighting,
                hoverPreviews,
                screensaverMinutes,
                onThemePresetChange: setThemePreset,
                onUiDensityChange: setUiDensity,
                onToggleTvMode: setTvMode,
                onToggleBiasLighting: setBiasLighting,
                onToggleHoverPreviews: setHoverPreviews,
                onScreensaverMinutesChange: setScreensaverMinutes,
                onWatchHistoryImported: () => {
                  fetchProfileState(activeProfile.id)
                    .then((st) => setProgressMap(st.progressMap || {}))
                    .catch(() => {});
                },
                onAutoWatchUpdated: (cfg) => setAutoWatchConfig(cfg),
                onRescanNow: () => syncAllCatalogs(bridgeSettings, true),
                mobileNavMiddleTabs,
                onChangeMobileNavMiddleTabs: (next) =>
                  setMobileNavMiddleTabs(next.length > 0 ? next.slice(0, 3) : ['shorts']),
              }}
            />
          )}

          {activeCustomLibrary && (
            <>
              {(activeCustomLibrary.config.kind === 'movies' ||
                activeCustomLibrary.config.kind === 'tv' ||
                activeCustomLibrary.config.kind === 'mixed') && (
                <CinemaView
                  key={activeCustomLibrary.config.id}
                  mode={activeCustomLibrary.config.kind === 'tv' ? 'tv' : 'movies'}
                  titleOverride={activeCustomLibrary.config.name}
                  items={activeCustomLibrary.items}
                  progressMap={progressMap}
                  isRefreshingMetadata={isRefreshingMetadata}
                  hoverPreviews={hoverPreviews}
                  onSelectVideo={(item) => setDetailMediaItem(item)}
                  onQuickPlay={(item) => {
                    setPendingVideoQuality(undefined);
                    setActiveVideo(item);
                  }}
                  onEditMetadata={(item) => setEditingMetadataItem(item)}
                  onToggleWatched={handleToggleWatchedItem}
                  onMarkManyWatched={handleSetManyWatched}
                  onOpenLocalFiles={() => fileInputRef.current?.click()}
                  onGoToSettings={() => openAdminSettings('libraries')}
                  onRefreshMetadata={handleRefreshAllMetadata}
                />
              )}

              {activeCustomLibrary.config.kind === 'music' && (
                <MusicView
                  key={activeCustomLibrary.config.id}
                  titleOverride={activeCustomLibrary.config.name}
                  tracks={activeCustomLibrary.items}
                  activeTrack={audioSession?.mode === 'music' ? audioSession.item || null : null}
                  isPlaying={audioSession?.mode === 'music' && isAudioPlaying}
                  getAudioElement={getAudioElement}
                  lyricsText={activeLyricsText}
                  isRefreshingMetadata={isRefreshingMetadata}
                  isFetchingLyrics={isFetchingLyrics}
                  requestedAlbumKey={requestedMusicAlbum}
                  favoriteIds={profileFavorites}
                  playlists={collections}
                  analyserRef={audioDsp.analyserRef}
                  crossfadeSec={audioDsp.eqSettings.crossfadeSec}
                  onChangeCrossfadeSec={audioDsp.setCrossfadeSec}
                  musicPlaybackRate={musicPlaybackRate}
                  onChangeMusicPlaybackRate={setMusicPlaybackRate}
                  onToggleFavorite={handleToggleFavoriteMedia}
                  onSavePlaylist={handleSaveMusicPlaylist}
                  onDeletePlaylist={handleDeleteMusicPlaylist}
                  onAddToPlaylist={handleAddToCollection}
                  onClearRequestedAlbum={handleClearRequestedMusicAlbum}
                  onOpenFullPlayer={handleOpenSpotifyPlayer}
                  onPlayTrack={handlePlayMusicTrack}
                  onPlayNext={handlePlayNextAudio}
                  onAddToQueue={handleAddAudioToQueue}
                  onTogglePlay={toggleAudioPlay}
                  onSeekTo={handleSeekAudio}
                  onAttachLocalLyrics={handleAttachLocalLyrics}
                  onFetchLyrics={handleFetchLyricsForTrack}
                  onOpenLocalFiles={handleOpenLocalMediaDialog}
                  onRefreshMetadata={handleRefreshAllMetadata}
                  onOpenArtist={handleOpenArtistModal}
                />
              )}

              {activeCustomLibrary.config.kind === 'youtube' && (
                <YouTubeView
                  key={activeCustomLibrary.config.id}
                  channels={youtubeChannels}
                  downloadedVideos={activeCustomLibrary.items}
                  youtubeFolderHint={activeCustomLibrary.config.name}
                  serverYoutubeDir={activeCustomLibrary.config.dirs.join(' · ')}
                  bridgeSettings={bridgeSettings}
                  connectedServer={connectedServer}
                  onAddChannel={handleAddYouTubeChannel}
                  onUpdateChannel={handleUpdateYouTubeChannel}
                  onReplaceChannel={handleReplaceYouTubeChannel}
                  onRemoveChannel={handleRemoveYouTubeChannel}
                  onRefreshChannel={handleRefreshYouTubeChannel}
                  onGoToSettings={() => openAdminSettings('libraries')}
                  onOpenLocalVideos={() => fileInputRef.current?.click()}
                  onPlayDownloadedVideo={(item) => setDetailMediaItem(item)}
                  onRefreshCatalog={() => syncAllCatalogs(bridgeSettings)}
                  folderChannelOverrides={ytFolderChannelOverrides}
                  videoChannelOverrides={ytVideoChannelOverrides}
                  onAssignFolderChannel={handleAssignFolderYouTubeChannel}
                  onAssignVideoChannel={handleAssignVideoYouTubeChannel}
                  onAssignManyVideoChannels={handleAssignManyVideosYouTubeChannel}
                  ytWatchQueue={ytWatchQueue}
                  onChangeYtWatchQueue={setYtWatchQueue}
                  requestedChannelQuery={requestedYouTubeChannelQuery}
                  onClearRequestedChannel={() => setRequestedYouTubeChannelQuery(null)}
                />
              )}

              {activeCustomLibrary.config.kind === 'shorts' && (
                <ShortsView
                  key={activeCustomLibrary.config.id}
                  items={activeCustomLibrary.items}
                  hasGalleryDir={activeCustomLibrary.config.dirs.length > 0}
                  youtubeShortsCount={0}
                  creatorFeeds={shortsCreatorFeeds}
                  youtubeChannels={youtubeChannels}
                  bridgeSettings={bridgeSettings}
                  connectedServer={connectedServer}
                  shortsPreferences={shortsPreferences}
                  onChangeShortsPreferences={setShortsPreferences}
                  isRefreshing={isSyncing}
                  onAddYouTubeChannel={handleAddYouTubeChannel}
                  onRefreshYouTubeChannel={handleRefreshYouTubeChannel}
                  onAddCreatorFeed={(feed) =>
                    setShortsCreatorFeeds((prev) => [
                      feed,
                      ...prev.filter((f) => f.id !== feed.id),
                    ])
                  }
                  onRemoveCreatorFeed={(id) =>
                    setShortsCreatorFeeds((prev) => prev.filter((f) => f.id !== id))
                  }
                  onRefreshCreatorFeed={async (feed) => {
                    try {
                      const platformArg =
                        feed.platform === 'youtube' ||
                        feed.platform === 'tiktok' ||
                        feed.platform === 'instagram' ||
                        feed.platform === 'reddit' ||
                        feed.platform === 'vimeo' ||
                        feed.platform === 'rss'
                          ? feed.platform
                          : undefined;
                      const updated = await fetchShortsCreatorFeed(
                        feed.url || feed.handle,
                        true,
                        platformArg
                      );
                      setShortsCreatorFeeds((prev) =>
                        prev.map((f) => (f.id === updated.id || f.id === feed.id ? updated : f))
                      );
                    } catch {
                      // Keep cached feed if refresh fails
                    }
                  }}
                  onOpenYouTubeChannel={(query) => {
                    setRequestedYouTubeChannelQuery(query);
                    setActivePillar('youtube');
                  }}
                  onQueueRemoteGrab={(url) => {
                    setPendingGrabUrl(url);
                    setActivePillar('grab');
                  }}
                  onOpenDetail={(item) => setDetailMediaItem(item)}
                  onEditMetadata={(item) => setEditingMetadataItem(item)}
                  onOpenTheater={(item) => {
                    setPendingVideoQuality(undefined);
                    setActiveVideo(item);
                  }}
                  onRefresh={() => syncAllCatalogs(bridgeSettings)}
                  onGoToSettings={() => openAdminSettings('libraries')}
                  onOpenLocalFiles={() => fileInputRef.current?.click()}
                />
              )}

              {(activeCustomLibrary.config.kind === 'comics' ||
                activeCustomLibrary.config.kind === 'books' ||
                activeCustomLibrary.config.kind === 'audiobooks') && (
                <LibraryView
                  key={activeCustomLibrary.config.id}
                  initialFilter={
                    activeCustomLibrary.config.kind === 'comics'
                      ? 'comics'
                      : activeCustomLibrary.config.kind === 'audiobooks'
                        ? 'audiobooks'
                        : 'ebooks'
                  }
                  books={
                    activeCustomLibrary.config.kind === 'audiobooks'
                      ? []
                      : activeCustomLibrary.items
                  }
                  audiobooks={
                    activeCustomLibrary.config.kind === 'audiobooks'
                      ? activeCustomLibrary.items
                      : []
                  }
                  bridgeSettings={bridgeSettings}
                  activeAudiobook={
                    audioSession?.mode === 'audiobook' ? audioSession.item || null : null
                  }
                  isPlaying={audioSession?.mode === 'audiobook' && isAudioPlaying}
                  progressMap={progressMap}
                  readingProgressMap={readingProgressMap}
                  onPlayAudiobook={(book) => startTrack(book, activeCustomLibrary.items)}
                  onTogglePlay={toggleAudioPlay}
                  onSaveReadingProgress={handleSaveReadingProgress}
                  onOpenLocalFiles={() => fileInputRef.current?.click()}
                  externalOpenBook={externalOpenBook}
                  onClearExternalOpenBook={() => setExternalOpenBook(null)}
                  isOfflinePinned={offlineMedia.isOfflinePinned}
                  offlineDownloadingIds={downloadingIdsSet}
                  onToggleOffline={handleToggleOfflineMedia}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Jellyfin-Style Media Detail Page */}
      <MediaDetailModal
        item={detailMediaItem}
        allItems={allCollectionMediaItems}
        progressMap={progressMap}
        transcodingConfig={transcodingConfig}
        collections={collections}
        onAddToCollection={handleAddToCollection}
        isOfflinePinned={detailMediaItem ? offlineMedia.isOfflinePinned(detailMediaItem.id) : false}
        isOfflineDownloading={
          detailMediaItem ? Boolean(offlineMedia.downloadingIds[detailMediaItem.id]) : false
        }
        onToggleOffline={handleToggleOfflineMedia}
        onClose={() => setDetailMediaItem(null)}
        onPlayVideo={(item, quality) => {
          setPendingVideoQuality(quality);
          setDetailMediaItem(null);
          setMiniPlayerItem(null);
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
        onToggleWatched={handleToggleWatchedItem}
        onOpenActor={(name) => setActorModalName(name)}
        onStartWatchParty={(item) => {
          setDetailMediaItem(null);
          setMiniPlayerItem(null);
          setPendingVideoQuality(undefined);
          setActiveVideo(item);
          watchParty.startRoom(
            item.id,
            item.title,
            progressMap[item.id]?.positionSec || 0,
            false
          );
        }}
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
        playlistItems={allCollectionMediaItems.filter((i) => i.kind === 'cinema')}
        progressMap={progressMap}
        transcodingConfig={transcodingConfig}
        initialQuality={pendingVideoQuality}
        activeProfileId={activeProfile.id}
        biasLighting={biasLighting}
        watchPartyRoom={watchParty.room}
        watchPartyTransport={watchParty.transportMode}
        watchPartyChat={watchParty.chatMessages}
        watchPartyReactions={watchParty.reactions}
        watchPartyError={watchParty.partyError}
        isWatchPartyRemoteRef={watchParty.isRemoteUpdateRef}
        onStartWatchParty={(item, posSec, paused) =>
          watchParty.startRoom(item.id, item.title, posSec, paused)
        }
        onJoinWatchParty={async (code) => {
          const joined = await watchParty.joinRoom(code);
          if (joined?.mediaId && (!activeVideo || activeVideo.id !== joined.mediaId)) {
            const match = cinemaItems.find((c) => c.id === joined.mediaId);
            if (match) setActiveVideo(match);
          }
          return joined;
        }}
        onLeaveWatchParty={watchParty.leaveRoom}
        onResyncWatchParty={watchParty.resyncToRoom}
        onSyncWatchParty={watchParty.publishSync}
        onSendWatchPartyChat={watchParty.sendChat}
        onSendWatchPartyReaction={watchParty.sendReaction}
        onListenAudioOnly={handleListenAudioOnly}
        onMinimizeToMiniPlayer={(item, currentSec) => {
          setActiveVideo(null);
          setMiniPlayerResumeSec(currentSec);
          setMiniPlayerItem(item);
        }}
        onSelectVideo={(next) => {
          if (!next) setPendingVideoQuality(undefined);
          setMiniPlayerItem(null);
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

      {/* Floating Draggable Video Mini-Player */}
      <VideoMiniPlayer
        item={miniPlayerItem}
        resumeTimeSec={miniPlayerResumeSec}
        onExpand={(currentSec) => {
          if (!miniPlayerItem) return;
          handleSaveProgress({
            itemId: miniPlayerItem.id,
            kind: 'cinema',
            title: getCleanMediaTitle(miniPlayerItem),
            subtitle: miniPlayerItem.seriesName || miniPlayerItem.artist || '',
            artworkUrl: miniPlayerItem.artworkUrl,
            positionSec: currentSec,
            durationSec: progressMap[miniPlayerItem.id]?.durationSec || 0,
            updatedAt: Date.now(),
          });
          setActiveVideo(miniPlayerItem);
          setMiniPlayerItem(null);
        }}
        onClose={() => setMiniPlayerItem(null)}
        onProgressTick={(currentSec, durationSec) => {
          if (!miniPlayerItem || durationSec <= 0) return;
          handleSaveProgress({
            itemId: miniPlayerItem.id,
            kind: 'cinema',
            title: getCleanMediaTitle(miniPlayerItem),
            subtitle: miniPlayerItem.seriesName || miniPlayerItem.artist || '',
            artworkUrl: miniPlayerItem.artworkUrl,
            positionSec: currentSec,
            durationSec,
            updatedAt: Date.now(),
          });
        }}
      />

      {/* Profile Switcher & Creator Gate */}
      <ProfileGateModal
        isOpen={showProfileGate}
        profiles={profiles}
        activeProfile={activeProfile}
        onClose={() => setShowProfileGate(false)}
        onSelectProfile={async (profile, pin) => {
          if (profile.hasPin) {
            const valid = await verifyServerProfilePin(profile.id, pin || '');
            if (!valid) return { ok: false, error: 'Incorrect PIN.' };
          }
          setActiveProfile(profile);
          setShowProfileGate(false);
          return { ok: true };
        }}
        onCreateProfile={async (payload) => {
          const created = await createServerProfile(payload);
          setProfiles((prev) => [...prev, created]);
          setActiveProfile(created);
          setShowProfileGate(false);
        }}
        onDeleteProfile={async (profileId) => {
          await deleteServerProfile(profileId);
          setProfiles((prev) => prev.filter((p) => p.id !== profileId));
          if (activeProfile.id === profileId) {
            setActiveProfile(DEFAULT_PROFILE);
          }
        }}
      />

      {/* Audio 10-Band EQ, Presets, Crossfade & Sleep Timer Modal */}
      <AudioControlsModal
        isOpen={showAudioControls}
        eqSettings={audioDsp.eqSettings}
        sleepRemainingSec={audioDsp.sleepRemainingSec}
        sleepEndOfTrack={audioDsp.sleepEndOfTrack}
        silenceBoosting={audioDsp.silenceBoosting}
        onClose={() => setShowAudioControls(false)}
        onToggleEq={audioDsp.toggleEqEnabled}
        onToggleLoudness={audioDsp.toggleLoudnessNormalize}
        onToggleVocalReducer={audioDsp.toggleVocalReducer}
        onToggleSilenceSkip={audioDsp.toggleSilenceSkip}
        onApplyPreset={audioDsp.applyEqPreset}
        onBandChange={audioDsp.setBandGain}
        onCrossfadeChange={audioDsp.setCrossfadeSec}
        onSetSleepMinutes={audioDsp.setSleepTimerMinutes}
        onToggleSleepEndOfTrack={() => {
          audioDsp.cancelSleepTimer();
          audioDsp.setSleepEndOfTrack((prev) => !prev);
        }}
        onCancelSleep={audioDsp.cancelSleepTimer}
      />

      {/* Spotify-Style Full-Screen Music Player */}
      <SpotifyFullPlayerModal
        isOpen={showSpotifyPlayer}
        session={audioSession}
        fallbackArtworkUrl={activeAudioFallbackArtwork}
        isPlaying={isAudioPlaying}
        getAudioTime={getAudioTime}
        subscribeAudioTime={subscribeAudioTime}
        duration={audioDuration}
        volume={audioVolume}
        muted={audioMuted}
        shuffle={shuffle}
        repeatMode={repeatMode}
        lyricsText={activeLyricsText}
        isFetchingLyrics={isFetchingLyrics}
        analyserRef={audioDsp.analyserRef}
        activeProfileId={activeProfile.id}
        audiobookRate={audiobookRate}
        onChangeAudiobookRate={setAudiobookRate}
        musicPlaybackRate={musicPlaybackRate}
        onChangeMusicPlaybackRate={setMusicPlaybackRate}
        eqActive={audioDsp.eqSettings.enabled}
        crossfadeSec={audioDsp.eqSettings.crossfadeSec}
        vocalReducer={audioDsp.eqSettings.vocalReducer}
        onToggleVocalReducer={audioDsp.toggleVocalReducer}
        biasLighting={biasLighting}
        sleepRemainingSec={audioDsp.sleepRemainingSec}
        isFavorite={Boolean(audioSession?.item && profileFavorites.includes(audioSession.item.id))}
        onToggleFavorite={handleToggleFavoriteMedia}
        onOpenAudioControls={() => setShowAudioControls(true)}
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
        onReorderQueue={handleReorderQueue}
        onPlaySimilar={handlePlaySimilar}
        onGoToAlbum={handleOpenAlbumFromTrack}
        onOpenArtist={(name) => {
          setShowSpotifyPlayer(false);
          setArtistModalName(name);
        }}
        onFetchLyrics={handleFetchLyricsForTrack}
      />

      {/* Persistent Audio Dock */}
      <PersistentAudioDock
        session={audioSession}
        nowPlaying={radioNowPlaying}
        fallbackArtworkUrl={activeAudioFallbackArtwork}
        isPlaying={isAudioPlaying}
        getAudioTime={getAudioTime}
        subscribeAudioTime={subscribeAudioTime}
        duration={audioDuration}
        volume={audioVolume}
        muted={audioMuted}
        shuffle={shuffle}
        repeatMode={repeatMode}
        playbackRate={audiobookRate}
        eqActive={audioDsp.eqSettings.enabled}
        sleepRemainingSec={audioDsp.sleepRemainingSec}
        isFavorite={Boolean(audioSession?.item && profileFavorites.includes(audioSession.item.id))}
        onToggleFavorite={handleToggleFavoriteMedia}
        onOpenAudioControls={() => setShowAudioControls(true)}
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
          if (audioSession?.mode === 'radio') {
            setActivePillar('music');
            setRequestedMusicTab('radio');
          } else if (audioSession?.mode === 'audiobook') {
            setActivePillar('books');
          } else {
            setActivePillar('music');
          }
        }}
        onOpenFullPlayer={() => setShowSpotifyPlayer(true)}
        onSelectQueueTrack={(track, queue) => startTrack(track, queue)}
        onGoToAlbum={handleOpenAlbumFromTrack}
        onOpenArtist={(name) => setArtistModalName(name)}
        onClose={() => {
          crossfadeAutoTriggeredForIdRef.current = null;
          for (const el of [deckARef.current, deckBRef.current]) {
            if (el) {
              audioDsp.clearDeckFade(el);
              el.pause();
              el.removeAttribute('src');
              el.load();
            }
          }
          setAudioSession(null);
          setShowSpotifyPlayer(false);
          setIsAudioPlaying(false);
          setRadioNowPlaying(null);
          updateMediaSessionPlaybackState('none');
        }}
      />

      {/* Thumb-Friendly Customizable Mobile Bottom Tab Bar (Home left · Custom middle [Shorts default] · More right) */}
      <nav
        aria-label="Mobile Quick Navigation"
        className="fixed inset-x-0 bottom-0 z-40 flex min-h-[60px] h-[calc(3.75rem+env(safe-area-inset-bottom,0px))] items-center justify-around border-t border-[#1E293B] bg-[#07090F]/95 px-2 pb-safe backdrop-blur-xl lg:hidden"
      >
        {(() => {
          const allMobileCandidates: Record<
            string,
            { id: PillarId; label: string; icon: React.ReactNode; accent: string }
          > = {
            home: { id: 'home', label: 'Home', icon: <Home size={19} />, accent: '#2563EB' },
            shorts: { id: 'shorts', label: 'Shorts', icon: <Smartphone size={19} />, accent: '#EC4899' },
            movies: { id: 'movies', label: 'Movies', icon: <Film size={19} />, accent: '#2563EB' },
            tv: { id: 'tv', label: 'TV Shows', icon: <Tv size={19} />, accent: '#3B82F6' },
            livetv: { id: 'livetv', label: 'Live TV', icon: <Cast size={19} />, accent: '#38BDF8' },
            youtube: { id: 'youtube', label: 'YouTube', icon: <Youtube size={19} />, accent: '#EF4444' },
            music: { id: 'music', label: 'Music', icon: <Music2 size={19} />, accent: '#06B6D4' },
            podcasts: { id: 'podcasts', label: 'Podcasts', icon: <Podcast size={19} />, accent: '#06B6D4' },
            comics: { id: 'comics', label: 'Comics', icon: <Layers size={19} />, accent: '#A855F7' },
            books: { id: 'books', label: 'Books', icon: <BookOpen size={19} />, accent: '#8B5CF6' },
            collections: { id: 'collections', label: 'Collections', icon: <FolderHeart size={19} />, accent: '#EC4899' },
            grab: { id: 'grab', label: 'Remote Grab', icon: <DownloadCloud size={19} />, accent: '#2563EB' },
            admin: { id: 'admin', label: 'Dashboard', icon: <Shield size={19} />, accent: '#10B981' },
          };
          const chosenMiddle = (mobileNavMiddleTabs.length > 0 ? mobileNavMiddleTabs : (['shorts'] as PillarId[]))
            .slice(0, 3)
            .map((id) => allMobileCandidates[id] || allMobileCandidates.shorts);
          const tabs = [allMobileCandidates.home, ...chosenMiddle];
          return tabs.map((tabItem) => {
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
                <span className="truncate max-w-full px-1">{tabItem.label}</span>
              </button>
            );
          });
        })()}
        <button
          type="button"
          onClick={() => setMobileNavOpen(true)}
          className="flex min-h-[48px] flex-1 flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] font-medium text-[#94A3B8] hover:text-white"
        >
          <Menu size={19} />
          <span>More</span>
        </button>
      </nav>

      <GlobalSearchModal
        isOpen={showGlobalSearch}
        onClose={() => setShowGlobalSearch(false)}
        cinemaItems={cinemaItems}
        shortsItems={shortsAndGalleryItems}
        musicItems={musicItems}
        bookItems={bookItems}
        audiobookItems={audiobookItems}
        liveTvChannels={liveTvChannels}
        radioStations={radioStations}
        collections={collections}
        podcastFeeds={podcastFeeds}
        onPlayCinema={(item) => setDetailMediaItem(item)}
        onPlayMusic={(item) => {
          setActivePillar('music');
          startTrack(item, musicItems);
        }}
        onOpenBook={(item) => {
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
        onPlayLiveChannel={(ch) => {
          setPendingLiveTvChannelId(ch.id);
          setActivePillar('livetv');
        }}
        onPlayRadio={(st) => {
          setActivePillar('music');
          setRequestedMusicTab('radio');
          startRadioStation(st);
        }}
        onPlayPodcast={(ep, feed) => {
          setActivePillar('podcasts');
          const q = feed.episodes.map((e) => podcastEpisodeToMediaItem(feed, e));
          startTrack(podcastEpisodeToMediaItem(feed, ep), q);
        }}
        onOpenCollections={() => setActivePillar('collections')}
        onSendToGrabber={handleSendToGrabber}
      />

      <UploadModal
        isOpen={showUploadModal}
        onClose={() => setShowUploadModal(false)}
        onUploaded={(updatedCatalog) => {
          if (updatedCatalog) setServerCatalog(updatedCatalog);
          else syncServerDirectories();
        }}
      />

      <QrConnectBackupModal
        isOpen={showQrBackup}
        onClose={() => setShowQrBackup(false)}
      />

      <AnalyticsWrappedModal
        isOpen={showAnalytics}
        profileId={activeProfile.id}
        profileName={activeProfile.name}
        onClose={() => setShowAnalytics(false)}
      />

      <ArtistPageModal
        artistName={artistModalName}
        allItems={allCollectionMediaItems}
        onClose={() => setArtistModalName(null)}
        onPlayTrack={(track, queue) => {
          setArtistModalName(null);
          setActivePillar('music');
          startTrack(track, queue);
        }}
        onPlayVideo={(item) => {
          setArtistModalName(null);
          setActiveVideo(item);
        }}
        onOpenAlbum={(album, artist) => {
          setArtistModalName(null);
          setRequestedMusicAlbum({ album, artist });
          setActivePillar('music');
        }}
        onOpenArtist={(nextArtist) => setArtistModalName(nextArtist)}
      />

      <ActorPageModal
        actorName={actorModalName}
        allItems={allCollectionMediaItems}
        onClose={() => setActorModalName(null)}
        onOpenDetail={(item) => {
          setActorModalName(null);
          setDetailMediaItem(item);
        }}
        onPlayVideo={(item) => {
          setActorModalName(null);
          setPendingVideoQuality(undefined);
          setActiveVideo(item);
        }}
        onOpenActor={(nextActor) => setActorModalName(nextActor)}
      />

      <RemoteControlModal
        isOpen={showRemoteModal}
        localDeviceId={localDeviceId}
        allItems={allCollectionMediaItems}
        onClose={() => setShowRemoteModal(false)}
      />

      <MultiViewModal
        isOpen={showMultiViewModal}
        channels={liveTvChannels}
        videos={cinemaItems}
        onClose={() => setShowMultiViewModal(false)}
      />

      <AmbientScreensaverModal
        isOpen={showScreensaver}
        items={[...shortsAndGalleryItems, ...cinemaItems]}
        nowPlayingTitle={
          radioNowPlaying?.trackTitle ||
          audioSession?.item?.title ||
          audioSession?.station?.name ||
          undefined
        }
        onClose={() => setShowScreensaver(false)}
      />

      <CalendarModal
        isOpen={showCalendarModal}
        onClose={() => setShowCalendarModal(false)}
      />

      <WatchRouletteModal
        isOpen={showRouletteModal}
        items={cinemaItems}
        progressMap={progressMap}
        onClose={() => setShowRouletteModal(false)}
        onPlay={(item) => {
          setShowRouletteModal(false);
          setPendingVideoQuality(undefined);
          setActiveVideo(item);
        }}
      />

      <RequestsBoardModal
        isOpen={showRequestsModal}
        activeProfileName={activeProfile.name}
        onClose={() => setShowRequestsModal(false)}
        onSendToGrabber={(q) => {
          setShowRequestsModal(false);
          setPendingGrabUrl(q);
          setActivePillar('grab');
        }}
      />

      {showGlobalShortcuts && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Global Keyboard Shortcuts"
          onClick={() => setShowGlobalShortcuts(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-[#1E293B] bg-[#0B0F18] p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between border-b border-[#1E293B] pb-3">
              <div className="flex items-center gap-2.5">
                <Keyboard size={17} className="text-[#38BDF8]" />
                <div>
                  <h2 className="font-display text-base font-bold text-[#F1F5F9]">
                    Keyboard Shortcuts
                  </h2>
                  <p className="text-xs text-[#94A3B8]">
                    Quick navigation and persistent audio controls across OmniGrid
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGlobalShortcuts(false)}
                aria-label="Close Keyboard Shortcuts"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white"
              >
                <X size={15} />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-xs">
              {(
                [
                  ['Ctrl / Cmd + K', 'Global Search'],
                  ['?', 'Toggle This Guide'],
                  ['Alt + P', 'Play / Pause Audio'],
                  ['Alt + M', 'Mute / Unmute Audio'],
                  ['Alt + Right', 'Next Track'],
                  ['Alt + Left', 'Previous Track'],
                  ['Alt + 1', 'Home Hub'],
                  ['Alt + 2', 'Movies'],
                  ['Alt + 3', 'TV Shows'],
                  ['Alt + 4', 'Music & Radio'],
                  ['Alt + 5', 'Live TV & DVR'],
                  ['Space / K (Video)', 'Theater Play / Pause'],
                ] as const
              ).map(([combo, desc]) => (
                <div
                  key={combo}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-2"
                >
                  <span className="text-[#CBD5E1]">{desc}</span>
                  <kbd className="rounded border border-[#334155] bg-[#07090F] px-2 py-0.5 font-mono-data text-[11px] font-semibold text-[#38BDF8] whitespace-nowrap shrink-0">
                    {combo}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
}
