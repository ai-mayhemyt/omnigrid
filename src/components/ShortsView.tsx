import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  Compass,
  Download,
  DownloadCloud,
  Edit3,
  ExternalLink,
  EyeOff,
  FastForward,
  Film,
  FolderOpen,
  Globe,
  Grid,
  Heart,
  Image as ImageIcon,
  Info,
  Link2,
  Maximize2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  Settings,
  Shuffle,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  X,
  Youtube,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  BridgeSettings,
  BridgeVerifyResponse,
  DiscoveredShortItem,
  MediaGallerySpecs,
  MediaItem,
  ServerDirectoryConfig,
  ShortsCreatorFeed,
  ShortsFeedVideo,
  YouTubeChannel,
} from '../types/omnigrid';
import {
  fetchDiscoveredShorts,
  fetchShortsCreatorFeed,
  fetchShortsStreamCapabilities,
  grabMedia,
  resolveOnlineShortUrl,
  warmShortDirectStream,
} from '../services/bridge';
import { fetchGallerySpecs } from '../services/bridge-mega';
import {
  extractShortsCreatorInfo,
  extractYouTubeVideoId,
  formatBytes,
  getCleanMediaTitle,
  ShortsCreatorInfo,
} from '../utils/format';
import {
  detectSocialPlatformFromQuery,
  orderShortsFeed,
  ShortsFeedOrderMode,
  SocialSourcePlatform,
} from '../utils/shortsFeed';
import {
  DISCOVER_DEFAULT_PLATFORMS,
  DISCOVER_DEFAULT_TOPICS,
  DISCOVER_TOPIC_PRESETS,
  DiscoverPlatformId,
  filterDiscoveredShorts,
  normalizeCreatorIdentifier,
} from '../utils/shortsDiscovery';

interface ShortsViewProps {
  items: MediaItem[];
  hasGalleryDir: boolean;
  youtubeShortsCount?: number;
  creatorFeeds: ShortsCreatorFeed[];
  youtubeChannels?: YouTubeChannel[];
  bridgeSettings?: BridgeSettings;
  connectedServer?: BridgeVerifyResponse | null;
  shortsPreferences?: NonNullable<ServerDirectoryConfig['clientPreferences']>['shortsPreferences'];
  onChangeShortsPreferences?: (
    next: NonNullable<ServerDirectoryConfig['clientPreferences']>['shortsPreferences']
  ) => void;
  isRefreshing?: boolean;
  isOrganizing?: boolean;
  organizeNotice?: string | null;
  onAddCreatorFeed: (feed: ShortsCreatorFeed) => void;
  onRemoveCreatorFeed: (id: string) => void;
  onRefreshCreatorFeed: (feed: ShortsCreatorFeed) => Promise<void>;
  onAddYouTubeChannel?: (channel: YouTubeChannel) => void;
  onRefreshYouTubeChannel?: (channel: YouTubeChannel) => Promise<void>;
  onOpenYouTubeChannel?: (query: string) => void;
  onQueueRemoteGrab?: (url: string, title?: string) => void;
  onOpenDetail: (item: MediaItem) => void;
  onEditMetadata?: (item: MediaItem) => void;
  onOpenTheater?: (item: MediaItem) => void;
  onRefresh?: () => void;
  onOrganizeToGallery?: () => void;
  onGoToSettings: () => void;
  onOpenLocalFiles: () => void;
}

type ShortsSectionTab = 'shorts' | 'channels' | 'photos';
type ShortsSourceFilter = 'all' | 'discover' | 'online' | 'local' | 'liked';

const LIKED_SHORTS_KEY = 'omnigrid_liked_shorts_v1';
const VIEWED_SHORTS_KEY = 'omnigrid_viewed_shorts_v1';
const SHORTS_ORDER_KEY = 'omnigrid_shorts_order_v2';
const DISCOVER_TOPICS_KEY = 'omnigrid_shorts_discover_topics_v1';
const DISCOVER_ENABLED_KEY = 'omnigrid_shorts_discover_enabled_v1';
const SHORTS_MUTED_KEY = 'omnigrid_shorts_muted_v1';
const SHORTS_MUTED_USER_KEY = 'omnigrid_shorts_muted_user_v1';

function normCreatorKey(val: string): string {
  return val.toLowerCase().replace(/^@/, '').replace(/[^a-z0-9]/g, '');
}

interface MergedCreatorEntry {
  key: string;
  name: string;
  handle: string;
  platform: ShortsCreatorInfo['platform'];
  feed: ShortsCreatorFeed | null;
  youtubeChannel?: YouTubeChannel | null;
  localVideos: MediaItem[];
  onlineShorts: ShortsFeedVideo[];
  avatarUrl?: string;
  bannerUrl?: string;
  subscriberText?: string;
  description?: string;
  youtubeQuery?: string;
  channelUrl?: string;
}

type UnifiedShortEntry =
  | {
      uid: string;
      kind: 'local';
      item: MediaItem;
      creator: ShortsCreatorInfo;
      creatorKey: string;
      avatarUrl?: string;
      title: string;
      platform: ShortsCreatorInfo['platform'];
      isDiscovered?: false;
    }
  | {
      uid: string;
      kind: 'online';
      short: ShortsFeedVideo;
      ytId: string | null;
      creator: ShortsCreatorInfo;
      creatorKey: string;
      avatarUrl?: string;
      title: string;
      platform: ShortsCreatorInfo['platform'];
      isDiscovered?: boolean;
      topic?: string;
    };

function buildAutoplayEmbedUrl(rawUrl: string, isMuted: boolean): string {
  try {
    const u = new URL(rawUrl);
    u.searchParams.set('autoplay', '1');
    u.searchParams.set('playsinline', '1');
    if (isMuted) {
      u.searchParams.set('muted', '1');
      u.searchParams.set('mute', '1');
    } else {
      u.searchParams.delete('muted');
      u.searchParams.delete('mute');
    }
    return u.toString();
  } catch {
    const sep = rawUrl.includes('?') ? '&' : '?';
    return `${rawUrl}${sep}autoplay=1&playsinline=1${isMuted ? '&muted=1&mute=1' : ''}`;
  }
}

function buildYouTubeEmbedUrl(ytId: string, autoAdvance: boolean, initialMuted: boolean): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const params = new URLSearchParams({
    autoplay: '1',
    playsinline: '1',
    rel: '0',
    enablejsapi: '1',
    mute: initialMuted ? '1' : '0',
  });
  if (!autoAdvance) {
    params.set('loop', '1');
    params.set('playlist', ytId);
  }
  if (origin) {
    params.set('origin', origin);
    params.set('widget_referrer', origin);
  }
  return `https://www.youtube.com/embed/${ytId}?${params.toString()}`;
}

export const ShortsView: React.FC<ShortsViewProps> = React.memo(({
  items,
  hasGalleryDir,
  youtubeShortsCount = 0,
  creatorFeeds,
  youtubeChannels = [],
  bridgeSettings,
  connectedServer,
  shortsPreferences,
  onChangeShortsPreferences,
  isRefreshing = false,
  isOrganizing = false,
  organizeNotice = null,
  onAddCreatorFeed,
  onRemoveCreatorFeed,
  onRefreshCreatorFeed,
  onAddYouTubeChannel,
  onRefreshYouTubeChannel,
  onOpenYouTubeChannel,
  onQueueRemoteGrab,
  onOpenDetail,
  onEditMetadata,
  onOpenTheater,
  onRefresh,
  onOrganizeToGallery,
  onGoToSettings,
  onOpenLocalFiles,
}) => {
  // Separate 9:16 Videos ("Shorts Feed") cleanly from Gallery Photos ("Gallery Photos")
  const shortsVideos = useMemo(() => items.filter((i) => i.mediaType !== 'image'), [items]);
  const galleryPhotos = useMemo(() => items.filter((i) => i.mediaType === 'image'), [items]);

  const [activeTab, setActiveTab] = useState<ShortsSectionTab>('shorts');
  const [shortsLayout, setShortsLayout] = useState<'feed' | 'grid'>('feed');
  const [gridVisibleCount, setGridVisibleCount] = useState(60);
  const [photosVisibleCount, setPhotosVisibleCount] = useState(80);
  const [aspectFilter, setAspectFilter] = useState<'all' | 'portrait' | 'landscape'>('all');
  const [sourceFilter, setSourceFilter] = useState<ShortsSourceFilter>('all');
  const [shortsSearch, setShortsSearch] = useState('');
  const [platformFilter, setPlatformFilter] = useState<
    'all' | 'youtube' | 'tiktok' | 'instagram' | 'reddit' | 'vimeo' | 'rss' | 'local'
  >('all');
  const [creatorFilterKey, setCreatorFilterKey] = useState<string | null>(null);

  useEffect(() => {
    setGridVisibleCount(60);
    setPhotosVisibleCount(80);
  }, [shortsSearch, platformFilter, sourceFilter, aspectFilter, creatorFilterKey, activeTab]);
  const [likedIds, setLikedIds] = useState<string[]>(() => {
    if (Array.isArray(shortsPreferences?.likedIds)) return shortsPreferences.likedIds;
    try {
      const raw = localStorage.getItem(LIKED_SHORTS_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  // Freeze likedIds snapshot for active feed ordering so tapping Heart never re-sorts or mutes the playing Short
  const [likedSnapshot, setLikedSnapshot] = useState<string[]>(() => likedIds);

  const [directUrlInput, setDirectUrlInput] = useState('');
  const [directUrlError, setDirectUrlError] = useState<string | null>(null);
  const [feedNotice, setFeedNotice] = useState<string | null>(null);
  const [grabNotice, setGrabNotice] = useState<string | null>(null);
  const [grabbingIdMap, setGrabbingIdMap] = useState<Record<string, boolean>>({});

  const [specsMap, setSpecsMap] = useState<Record<string, MediaGallerySpecs>>({});
  const [inspectSpecsItem, setInspectSpecsItem] = useState<MediaItem | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);

  // Vertical Snap Player state (default sound ON + autoAdvance=true; transient autoplayMuted handles browser pre-gesture blocks cleanly)
  const [activeIndex, setActiveIndex] = useState(0);
  const [soundPrefSetByUser, setSoundPrefSetByUser] = useState<boolean>(() => {
    if (typeof shortsPreferences?.soundPrefSetByUser === 'boolean') {
      return shortsPreferences.soundPrefSetByUser;
    }
    try {
      return localStorage.getItem(SHORTS_MUTED_USER_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [muted, setMuted] = useState<boolean>(() => {
    if (shortsPreferences?.soundPrefSetByUser === true && typeof shortsPreferences.muted === 'boolean') {
      return shortsPreferences.muted;
    }
    try {
      return (
        localStorage.getItem(SHORTS_MUTED_KEY) === 'true' &&
        localStorage.getItem(SHORTS_MUTED_USER_KEY) === 'true'
      );
    } catch {
      return false;
    }
  });
  const [autoplayMuted, setAutoplayMuted] = useState(false);
  const effectiveMuted = muted || autoplayMuted;
  const [pausedByTap, setPausedByTap] = useState(false);
  const [autoAdvance, setAutoAdvance] = useState<boolean>(() =>
    typeof shortsPreferences?.autoAdvance === 'boolean' ? shortsPreferences.autoAdvance : true
  );
  const [playbackRate, setPlaybackRate] = useState<0.75 | 1 | 1.5 | 2>(() => {
    const r = shortsPreferences?.playbackRate;
    return r === 0.75 || r === 1 || r === 1.5 || r === 2 ? r : 1;
  });
  const [feedOrderMode, setFeedOrderMode] = useState<ShortsFeedOrderMode>(() => {
    if (
      shortsPreferences?.orderMode === 'algorithm' ||
      shortsPreferences?.orderMode === 'random' ||
      shortsPreferences?.orderMode === 'latest'
    ) {
      return shortsPreferences.orderMode;
    }
    try {
      const saved = localStorage.getItem(SHORTS_ORDER_KEY);
      if (saved === 'algorithm' || saved === 'random' || saved === 'latest') return saved;
    } catch {
      // ignore storage read
    }
    return 'random';
  });
  const [feedSeed, setFeedSeed] = useState<number>(() => (Date.now() ^ 0x9e3779b9) >>> 0);
  const [viewedAtMap, setViewedAtMap] = useState<Record<string, number>>(() => {
    if (shortsPreferences?.viewedAtMap && typeof shortsPreferences.viewedAtMap === 'object') {
      return shortsPreferences.viewedAtMap;
    }
    try {
      const raw = localStorage.getItem(VIEWED_SHORTS_KEY);
      return raw ? (JSON.parse(raw) as Record<string, number>) : {};
    } catch {
      return {};
    }
  });
  // Freeze viewed snapshot per session / reshuffle so watching a Short for 1.8s never jumps the feed mid-playback
  const [viewedSnapshot, setViewedSnapshot] = useState<Record<string, number>>(() => viewedAtMap);
  const [streamFailedMap, setStreamFailedMap] = useState<Record<string, boolean>>({});
  const [resolvingDirectUrl, setResolvingDirectUrl] = useState(false);

  // Unlisted Multi-Platform Discovery State ("TV Show Clips", custom topics, TikTok/YT/Reddit/IG)
  const [discoverEnabled, setDiscoverEnabled] = useState<boolean>(() => {
    if (typeof shortsPreferences?.discoverEnabled === 'boolean') {
      return shortsPreferences.discoverEnabled;
    }
    try {
      const saved = localStorage.getItem(DISCOVER_ENABLED_KEY);
      if (saved === 'false') return false;
    } catch {
      // ignore
    }
    return true;
  });
  const [discoverTopics, setDiscoverTopics] = useState<string[]>(() => {
    if (
      Array.isArray(shortsPreferences?.discoverTopics) &&
      shortsPreferences.discoverTopics.length > 0
    ) {
      return shortsPreferences.discoverTopics;
    }
    try {
      const raw = localStorage.getItem(DISCOVER_TOPICS_KEY);
      const parsed = raw ? (JSON.parse(raw) as unknown) : null;
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.filter((t): t is string => typeof t === 'string' && Boolean(t.trim()));
      }
    } catch {
      // ignore
    }
    return DISCOVER_DEFAULT_TOPICS;
  });
  const [discoverPlatforms, setDiscoverPlatforms] = useState<DiscoverPlatformId[]>(() => {
    if (
      Array.isArray(shortsPreferences?.discoverPlatforms) &&
      shortsPreferences.discoverPlatforms.length > 0
    ) {
      return shortsPreferences.discoverPlatforms;
    }
    return [...DISCOVER_DEFAULT_PLATFORMS];
  });
  const [dismissedDiscoverIds, setDismissedDiscoverIds] = useState<string[]>(() =>
    Array.isArray(shortsPreferences?.dismissedDiscoverIds)
      ? shortsPreferences.dismissedDiscoverIds
      : []
  );
  const [blockedCreatorKeys, setBlockedCreatorKeys] = useState<string[]>(() =>
    Array.isArray(shortsPreferences?.blockedCreatorKeys) ? shortsPreferences.blockedCreatorKeys : []
  );
  const [discoveredRaw, setDiscoveredRaw] = useState<DiscoveredShortItem[]>([]);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [discoverWarnings, setDiscoverWarnings] = useState<string[]>([]);
  const [customTopicInput, setCustomTopicInput] = useState('');
  const [followingCreatorKeyMap, setFollowingCreatorKeyMap] = useState<Record<string, boolean>>({});

  // Gallery Photos Lightbox state
  const [lightboxImage, setLightboxImage] = useState<MediaItem | null>(null);
  const [lightboxZoom, setLightboxZoom] = useState(1);
  const [slideshowActive, setSlideshowActive] = useState(false);
  const [slideshowIntervalSec, setSlideshowIntervalSec] = useState<3 | 5 | 10>(5);

  // Creator Feeds ("Feeds & Channels" tab) state
  const [feedQuery, setFeedQuery] = useState('');
  const [feedPlatform, setFeedPlatform] = useState<SocialSourcePlatform>('auto');
  const [addingFeed, setAddingFeed] = useState(false);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [selectedCreatorKey, setSelectedCreatorKey] = useState<string | null>(null);
  const [creatorSubTab, setCreatorSubTab] = useState<'local' | 'online'>('local');
  const [refreshingFeedId, setRefreshingFeedId] = useState<string | null>(null);
  const [syncingAllFeeds, setSyncingAllFeeds] = useState(false);
  const [activeOnlineShort, setActiveOnlineShort] = useState<{
    video: ShortsFeedVideo;
    creatorName: string;
    creatorHandle: string;
  } | null>(null);
  const [modalStreamFailed, setModalStreamFailed] = useState(false);
  const [grabbedMap, setGrabbedMap] = useState<Record<string, boolean>>({});
  const [mobileControlsOpen, setMobileControlsOpen] = useState(false);
  const [resolvedMediaMap, setResolvedMediaMap] = useState<
    Record<string, { streamUrl?: string; embedUrl?: string; thumbnailUrl?: string; resolved?: boolean }>
  >({});
  const [ytDlpAvailable, setYtDlpAvailable] = useState(false);
  const [ytPlayingUid, setYtPlayingUid] = useState<string | null>(null);
  const [ytUnavailableMap, setYtUnavailableMap] = useState<Record<string, boolean>>({});
  const isMobileAutoplayRestricted = useMemo(
    () =>
      typeof window !== 'undefined' &&
      (Boolean(window.matchMedia?.('(pointer: coarse)').matches) ||
        /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '')),
    []
  );

  const feedContainerRef = useRef<HTMLDivElement | null>(null);
  const slideRefs = useRef<Array<HTMLDivElement | null>>([]);
  const videoRefs = useRef<Array<HTMLVideoElement | null>>([]);
  const ytIframeRef = useRef<HTMLIFrameElement | null>(null);
  const ytAutoplayTimerRef = useRef<number | null>(null);
  const ytAutoSkipTimerRef = useRef<number | null>(null);
  const ytUnmuteTimerRef = useRef<number | null>(null);
  const ytHandshakeTimersRef = useRef<number[]>([]);
  const ytWidgetReadyRef = useRef<boolean>(false);
  const ytStateRef = useRef<number | null>(null);
  const ytPlayerMutedRef = useRef<boolean | null>(null);
  const ytAutoUnmuteTriedRef = useRef<string | null>(null);
  const programmaticScrollUntilRef = useRef<number>(0);
  const scrollSyncTimerRef = useRef<number | null>(null);
  const resolvingUidsRef = useRef<Set<string>>(new Set());
  const warmingUidsRef = useRef<Set<string>>(new Set());
  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;
  const resolvedMediaMapRef = useRef(resolvedMediaMap);
  resolvedMediaMapRef.current = resolvedMediaMap;
  const streamFailedMapRef = useRef(streamFailedMap);
  streamFailedMapRef.current = streamFailedMap;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const effectiveMutedRef = useRef(effectiveMuted);
  effectiveMutedRef.current = effectiveMuted;
  const ytDlpAvailableRef = useRef(ytDlpAvailable);
  ytDlpAvailableRef.current = ytDlpAvailable;
  const pausedByTapRef = useRef(pausedByTap);
  pausedByTapRef.current = pausedByTap;
  const autoAdvanceRef = useRef(autoAdvance);
  autoAdvanceRef.current = autoAdvance;
  const hydratedPrefsSigRef = useRef<string>('');

  // Hydrate Shorts preferences when loaded from the server after initial mount
  useEffect(() => {
    if (!shortsPreferences) return;
    const sig = JSON.stringify(shortsPreferences);
    if (sig === hydratedPrefsSigRef.current) return;
    hydratedPrefsSigRef.current = sig;
    if (
      shortsPreferences.orderMode === 'algorithm' ||
      shortsPreferences.orderMode === 'random' ||
      shortsPreferences.orderMode === 'latest'
    ) {
      setFeedOrderMode(shortsPreferences.orderMode);
    }
    if (typeof shortsPreferences.autoAdvance === 'boolean') {
      setAutoAdvance(shortsPreferences.autoAdvance);
    }
    if (shortsPreferences.soundPrefSetByUser === true) {
      setSoundPrefSetByUser(true);
      if (typeof shortsPreferences.muted === 'boolean') {
        setMuted(shortsPreferences.muted);
      }
    } else if (shortsPreferences.soundPrefSetByUser === false) {
      setSoundPrefSetByUser(false);
      setMuted(false);
    }
    if (
      shortsPreferences.playbackRate === 0.75 ||
      shortsPreferences.playbackRate === 1 ||
      shortsPreferences.playbackRate === 1.5 ||
      shortsPreferences.playbackRate === 2
    ) {
      setPlaybackRate(shortsPreferences.playbackRate);
    }
    if (Array.isArray(shortsPreferences.likedIds)) {
      setLikedIds(shortsPreferences.likedIds);
    }
    if (shortsPreferences.viewedAtMap && typeof shortsPreferences.viewedAtMap === 'object') {
      setViewedAtMap(shortsPreferences.viewedAtMap);
    }
    if (typeof shortsPreferences.discoverEnabled === 'boolean') {
      setDiscoverEnabled(shortsPreferences.discoverEnabled);
    }
    if (
      Array.isArray(shortsPreferences.discoverTopics) &&
      shortsPreferences.discoverTopics.length > 0
    ) {
      setDiscoverTopics(shortsPreferences.discoverTopics);
    }
    if (
      Array.isArray(shortsPreferences.discoverPlatforms) &&
      shortsPreferences.discoverPlatforms.length > 0
    ) {
      setDiscoverPlatforms(shortsPreferences.discoverPlatforms);
    }
    if (Array.isArray(shortsPreferences.dismissedDiscoverIds)) {
      setDismissedDiscoverIds(shortsPreferences.dismissedDiscoverIds);
    }
    if (Array.isArray(shortsPreferences.blockedCreatorKeys)) {
      setBlockedCreatorKeys(shortsPreferences.blockedCreatorKeys);
    }
  }, [shortsPreferences]);

  useEffect(() => {
    try {
      localStorage.setItem(LIKED_SHORTS_KEY, JSON.stringify(likedIds));
    } catch {
      // Ignore storage quota errors
    }
  }, [likedIds]);

  useEffect(() => {
    try {
      localStorage.setItem(SHORTS_ORDER_KEY, feedOrderMode);
    } catch {
      // ignore storage error
    }
  }, [feedOrderMode]);

  useEffect(() => {
    try {
      localStorage.setItem(VIEWED_SHORTS_KEY, JSON.stringify(viewedAtMap));
    } catch {
      // ignore storage error
    }
  }, [viewedAtMap]);

  useEffect(() => {
    try {
      localStorage.setItem(DISCOVER_ENABLED_KEY, discoverEnabled ? 'true' : 'false');
      localStorage.setItem(DISCOVER_TOPICS_KEY, JSON.stringify(discoverTopics));
    } catch {
      // ignore storage error
    }
  }, [discoverEnabled, discoverTopics]);

  // Persist Shorts settings to parent/server clientPreferences whenever changed
  useEffect(() => {
    if (!onChangeShortsPreferences) return;
    const nextPrefs: NonNullable<ServerDirectoryConfig['clientPreferences']>['shortsPreferences'] = {
      orderMode: feedOrderMode,
      autoAdvance,
      muted,
      soundPrefSetByUser,
      playbackRate,
      likedIds,
      viewedAtMap,
      discoverEnabled,
      discoverTopics,
      discoverPlatforms,
      dismissedDiscoverIds,
      blockedCreatorKeys,
    };
    const nextSig = JSON.stringify(nextPrefs);
    if (nextSig === hydratedPrefsSigRef.current) return;
    hydratedPrefsSigRef.current = nextSig;
    onChangeShortsPreferences(nextPrefs);
  }, [
    feedOrderMode,
    autoAdvance,
    muted,
    soundPrefSetByUser,
    playbackRate,
    likedIds,
    viewedAtMap,
    discoverEnabled,
    discoverTopics,
    discoverPlatforms,
    dismissedDiscoverIds,
    blockedCreatorKeys,
    onChangeShortsPreferences,
  ]);

  const persistSoundChoice = useCallback((nextMuted: boolean) => {
    setSoundPrefSetByUser(true);
    setMuted(nextMuted);
    setAutoplayMuted(false);
    try {
      localStorage.setItem(SHORTS_MUTED_KEY, nextMuted ? 'true' : 'false');
      localStorage.setItem(SHORTS_MUTED_USER_KEY, 'true');
    } catch {
      // ignore storage error
    }
  }, []);

  const toggleMuted = useCallback(() => {
    const nextMuted = !effectiveMutedRef.current;
    persistSoundChoice(nextMuted);
  }, [persistSoundChoice]);

  const unmuteShorts = useCallback(() => {
    persistSoundChoice(false);
    const activeVideo = videoRefs.current[activeIndex];
    if (activeVideo) {
      activeVideo.muted = false;
      activeVideo.play().catch(() => {});
    }
    const ytWin = ytIframeRef.current?.contentWindow;
    if (ytWin) {
      try {
        ytWin.postMessage(JSON.stringify({ event: 'command', func: 'unMute', args: [] }), '*');
        ytWin.postMessage(JSON.stringify({ event: 'command', func: 'playVideo', args: [] }), '*');
      } catch {
        // ignore cross-origin postMessage failures
      }
    }
  }, [activeIndex, persistSoundChoice]);

  useEffect(() => {
    let cancelled = false;
    void fetchShortsStreamCapabilities().then((caps) => {
      if (!cancelled && caps.ytDlpAvailable) {
        setYtDlpAvailable(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const loadDiscoveredShorts = useCallback(
    async (refresh = false) => {
      if (!discoverEnabled) {
        setDiscoveredRaw([]);
        return;
      }
      setDiscoverLoading(true);
      try {
        const res = await fetchDiscoveredShorts({
          topics: discoverTopics.length > 0 ? discoverTopics : DISCOVER_DEFAULT_TOPICS,
          platforms:
            discoverPlatforms.length > 0 ? discoverPlatforms : [...DISCOVER_DEFAULT_PLATFORMS],
          refresh,
        });
        setDiscoveredRaw(Array.isArray(res.items) ? res.items : []);
        setDiscoverWarnings(Array.isArray(res.partialWarnings) ? res.partialWarnings : []);
        if (typeof res.ytDlpAvailable === 'boolean') {
          setYtDlpAvailable(res.ytDlpAvailable);
        }
      } catch {
        setDiscoverWarnings(['Unable to reach multi-platform discovery feed right now.']);
      } finally {
        setDiscoverLoading(false);
      }
    },
    [discoverEnabled, discoverTopics, discoverPlatforms]
  );

  useEffect(() => {
    void loadDiscoveredShorts(false);
  }, [loadDiscoveredShorts]);

  // Reset tap-pause when entering Shorts swipe mode so playback starts immediately
  useEffect(() => {
    if (activeTab === 'shorts' && shortsLayout === 'feed') {
      setPausedByTap(false);
    }
  }, [activeTab, shortsLayout]);

  useEffect(() => {
    setModalStreamFailed(false);
  }, [activeOnlineShort]);

  const likedSet = useMemo(() => new Set(likedIds), [likedIds]);
  const likedSnapshotSet = useMemo(() => new Set(likedSnapshot), [likedSnapshot]);

  useEffect(() => {
    if (sourceFilter === 'liked') {
      setLikedSnapshot(likedIds);
    }
  }, [sourceFilter, likedIds]);

  const toggleLikeShort = (uid: string) => {
    setLikedIds((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [uid, ...prev]
    );
  };

  // Prefetch specs when aspect filter is active
  useEffect(() => {
    if (aspectFilter === 'all') return;
    const pool = activeTab === 'photos' ? galleryPhotos : shortsVideos;
    const missing = pool.filter((i) => !i.isLocal && !specsMap[i.id]).slice(0, 12);
    if (missing.length === 0) return;
    let cancelled = false;
    void (async () => {
      const updates: Record<string, MediaGallerySpecs> = {};
      for (const it of missing) {
        const sp = await fetchGallerySpecs(it.id);
        if (cancelled) return;
        if (sp) updates[it.id] = sp;
      }
      if (!cancelled && Object.keys(updates).length > 0) {
        setSpecsMap((prev) => ({ ...prev, ...updates }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [aspectFilter, activeTab, galleryPhotos, shortsVideos, specsMap]);

  const handleInspectSpecs = async (item: MediaItem) => {
    setInspectSpecsItem(item);
    if (!specsMap[item.id] && !item.isLocal) {
      setInspectLoading(true);
      try {
        const sp = await fetchGallerySpecs(item.id);
        if (sp) setSpecsMap((prev) => ({ ...prev, [item.id]: sp }));
      } finally {
        setInspectLoading(false);
      }
    }
  };

  // Group local Shorts + subscribed creator feeds + followed YouTube channels cleanly
  const mergedCreators = useMemo<MergedCreatorEntry[]>(() => {
    const map = new Map<string, MergedCreatorEntry>();

    const dedupeShorts = (list: ShortsFeedVideo[]): ShortsFeedVideo[] => {
      const seen = new Set<string>();
      const out: ShortsFeedVideo[] = [];
      for (const s of list) {
        const key = s.videoId || s.url;
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push(s);
      }
      return out;
    };

    for (const feed of creatorFeeds) {
      const k = normCreatorKey(feed.handle || feed.title) || feed.id.toLowerCase();
      const normPlatform: ShortsCreatorInfo['platform'] =
        feed.platform === 'youtube' ||
        feed.platform === 'tiktok' ||
        feed.platform === 'instagram' ||
        feed.platform === 'reddit' ||
        feed.platform === 'vimeo' ||
        feed.platform === 'rss'
          ? feed.platform
          : 'gallery';
      map.set(k, {
        key: k,
        name: feed.title,
        handle: feed.handle.startsWith('@') ? feed.handle : `@${feed.handle}`,
        platform: normPlatform,
        feed,
        youtubeChannel: null,
        localVideos: [],
        onlineShorts: dedupeShorts(feed.shorts || []),
        avatarUrl: feed.avatarUrl,
        bannerUrl: feed.bannerUrl,
        subscriberText: feed.subscriberText,
        description: feed.description,
        youtubeQuery: normPlatform === 'youtube' ? feed.channelId || feed.handle : undefined,
        channelUrl: feed.url,
      });
    }

    for (const ch of youtubeChannels) {
      const handleKey = normCreatorKey(ch.handle || ch.title);
      const titleKey = normCreatorKey(ch.title);
      let entry =
        map.get(handleKey) ||
        map.get(titleKey) ||
        Array.from(map.values()).find((e) => ch.channelId && e.feed?.channelId === ch.channelId);
      const chHandle = ch.handle.startsWith('@') ? ch.handle : `@${ch.handle || ch.title}`;
      const chShorts = ch.shorts || [];
      if (!entry) {
        entry = {
          key: handleKey || ch.channelId.toLowerCase(),
          name: ch.title,
          handle: chHandle,
          platform: 'youtube',
          feed: null,
          youtubeChannel: ch,
          localVideos: [],
          onlineShorts: dedupeShorts(chShorts),
          avatarUrl: ch.avatarUrl,
          bannerUrl: ch.bannerUrl,
          subscriberText: ch.subscriberText,
          description: ch.description,
          youtubeQuery: ch.channelId || ch.handle,
          channelUrl: ch.url,
        };
        map.set(entry.key, entry);
      } else {
        entry.youtubeChannel = ch;
        entry.onlineShorts = dedupeShorts([...entry.onlineShorts, ...chShorts]);
        if (!entry.avatarUrl) entry.avatarUrl = ch.avatarUrl;
        if (!entry.bannerUrl) entry.bannerUrl = ch.bannerUrl;
        if (!entry.subscriberText) entry.subscriberText = ch.subscriberText;
        if (!entry.description) entry.description = ch.description;
        if (!entry.youtubeQuery) entry.youtubeQuery = ch.channelId || ch.handle;
        if (!entry.channelUrl) entry.channelUrl = ch.url;
      }
    }

    for (const item of shortsVideos) {
      const info = extractShortsCreatorInfo(item);
      const k = normCreatorKey(info.handle || info.name) || 'localcreator';
      let entry = map.get(k);
      if (!entry) {
        entry = {
          key: k,
          name: info.name,
          handle: info.handle,
          platform: info.platform,
          feed: null,
          youtubeChannel: null,
          localVideos: [],
          onlineShorts: [],
          youtubeQuery: info.youtubeQuery,
          channelUrl: info.channelUrl,
        };
        map.set(k, entry);
      }
      entry.localVideos.push(item);
      if (!entry.youtubeQuery && info.youtubeQuery) entry.youtubeQuery = info.youtubeQuery;
      if (!entry.channelUrl && info.channelUrl) entry.channelUrl = info.channelUrl;
    }

    return Array.from(map.values()).sort(
      (a, b) =>
        b.localVideos.length +
        b.onlineShorts.length -
        (a.localVideos.length + a.onlineShorts.length)
    );
  }, [creatorFeeds, youtubeChannels, shortsVideos]);

  const resolveCreatorAvatar = (info: ShortsCreatorInfo): string | undefined => {
    const k = normCreatorKey(info.handle || info.name);
    const feedMatch = creatorFeeds.find(
      (f) =>
        normCreatorKey(f.handle) === k ||
        normCreatorKey(f.title) === k ||
        (info.channelId && f.channelId === info.channelId)
    );
    if (feedMatch?.avatarUrl) return feedMatch.avatarUrl;
    const ytMatch = youtubeChannels.find(
      (ch) =>
        normCreatorKey(ch.handle) === k ||
        normCreatorKey(ch.title) === k ||
        (info.channelId && ch.channelId === info.channelId)
    );
    return ytMatch?.avatarUrl;
  };

  const selectedCreator = useMemo(
    () => (selectedCreatorKey ? mergedCreators.find((c) => c.key === selectedCreatorKey) || null : null),
    [mergedCreators, selectedCreatorKey]
  );

  const filteredDiscoveredItems = useMemo(() => {
    if (!discoverEnabled) return [];
    return filterDiscoveredShorts(discoveredRaw, {
      subscribedChannels: youtubeChannels,
      creatorFeeds,
      dismissedIds: dismissedDiscoverIds,
      blockedCreatorKeys,
      allowedPlatforms: discoverPlatforms,
      excludeSubscribed: true,
    });
  }, [
    discoverEnabled,
    discoveredRaw,
    youtubeChannels,
    creatorFeeds,
    dismissedDiscoverIds,
    blockedCreatorKeys,
    discoverPlatforms,
  ]);

  // Unified Shorts pool: Local server/picked files + Subscribed Creator Feeds + Unlisted Multi-Platform Discovery
  const { unifiedShorts, onlineCount, subscribedOnlineCount, discoveredCount } = useMemo(() => {
    const entries: UnifiedShortEntry[] = [];
    const seenOnlineIds = new Set<string>();
    let subOnlineCount = 0;
    let discCount = 0;

    for (const item of shortsVideos) {
      const creator = extractShortsCreatorInfo(item);
      const creatorKey = normCreatorKey(creator.handle || creator.name) || 'localcreator';
      entries.push({
        uid: `local_${item.id}`,
        kind: 'local',
        item,
        creator,
        creatorKey,
        avatarUrl: resolveCreatorAvatar(creator),
        title: getCleanMediaTitle(item),
        platform: creator.platform,
        isDiscovered: false,
      });
    }

    for (const creatorEntry of mergedCreators) {
      if (creatorEntry.youtubeChannel && creatorEntry.youtubeChannel.isFollowing === false) {
        continue;
      }
      for (const s of creatorEntry.onlineShorts) {
        const key = s.videoId || s.url;
        if (!key || seenOnlineIds.has(key)) continue;
        seenOnlineIds.add(key);

        const inferredPlatform: ShortsCreatorInfo['platform'] =
          s.platform === 'tiktok' ||
          s.platform === 'instagram' ||
          s.platform === 'youtube' ||
          s.platform === 'reddit' ||
          s.platform === 'vimeo' ||
          s.platform === 'rss'
            ? s.platform
            : creatorEntry.platform === 'tiktok' ||
                creatorEntry.platform === 'instagram' ||
                creatorEntry.platform === 'reddit' ||
                creatorEntry.platform === 'vimeo' ||
                creatorEntry.platform === 'rss'
              ? creatorEntry.platform
              : 'youtube';

        const ytId =
          extractYouTubeVideoId(s.url) ||
          (/^[A-Za-z0-9_-]{11}$/.test(s.videoId) && inferredPlatform === 'youtube'
            ? s.videoId
            : null);

        subOnlineCount += 1;
        entries.push({
          uid: `online_${key}`,
          kind: 'online',
          short: s,
          ytId,
          creator: {
            name: creatorEntry.name,
            handle: creatorEntry.handle,
            platform: inferredPlatform,
            channelId: creatorEntry.youtubeChannel?.channelId || creatorEntry.feed?.channelId,
            youtubeQuery: creatorEntry.youtubeQuery,
            channelUrl: creatorEntry.channelUrl,
          },
          creatorKey: creatorEntry.key,
          avatarUrl: creatorEntry.avatarUrl,
          title: s.title,
          platform: inferredPlatform,
          isDiscovered: false,
        });
      }
    }

    for (const d of filteredDiscoveredItems) {
      const key = d.videoId || d.url;
      if (!key || seenOnlineIds.has(key)) continue;
      seenOnlineIds.add(key);

      const dPlatform: ShortsCreatorInfo['platform'] =
        d.platform === 'tiktok' ||
        d.platform === 'instagram' ||
        d.platform === 'reddit' ||
        d.platform === 'youtube'
          ? d.platform
          : 'youtube';

      const ytId =
        extractYouTubeVideoId(d.url) ||
        (/^[A-Za-z0-9_-]{11}$/.test(d.videoId) && dPlatform === 'youtube' ? d.videoId : null);
      const creatorKey =
        normalizeCreatorIdentifier(d.creatorHandle || d.creatorName || d.creatorChannelId) ||
        `discover_${dPlatform}`;

      discCount += 1;
      entries.push({
        uid: `online_${key}`,
        kind: 'online',
        short: d,
        ytId,
        creator: {
          name: d.creatorName || 'Online Discovery',
          handle: d.creatorHandle || '@discover',
          platform: dPlatform,
          channelId: d.creatorChannelId,
          youtubeQuery: d.creatorChannelId || d.creatorHandle,
          channelUrl: d.creatorUrl,
        },
        creatorKey,
        avatarUrl: d.creatorAvatarUrl,
        title: d.title,
        platform: dPlatform,
        isDiscovered: true,
        topic: d.topic,
      });
    }

    return {
      unifiedShorts: entries,
      onlineCount: seenOnlineIds.size,
      subscribedOnlineCount: subOnlineCount,
      discoveredCount: discCount,
    };
  }, [shortsVideos, mergedCreators, filteredDiscoveredItems]);

  // Filter unified Shorts by source, search, platform, aspect ratio & optional creator filter
  const filteredShorts = useMemo(() => {
    let base = unifiedShorts;
    if (sourceFilter === 'discover') {
      base = base.filter((e) => e.kind === 'online' && Boolean(e.isDiscovered));
    } else if (sourceFilter === 'local') {
      base = base.filter((e) => e.kind === 'local');
    } else if (sourceFilter === 'online') {
      base = base.filter((e) => e.kind === 'online' && !e.isDiscovered);
    } else if (sourceFilter === 'liked') {
      base = base.filter((e) => likedSnapshotSet.has(e.uid));
    }
    if (creatorFilterKey) {
      base = base.filter((e) => e.creatorKey === creatorFilterKey);
    }
    if (platformFilter !== 'all') {
      base = base.filter((e) => e.platform === platformFilter);
    }
    const q = shortsSearch.trim().toLowerCase();
    if (q) {
      base = base.filter(
        (e) =>
          e.title.toLowerCase().includes(q) ||
          e.creator.name.toLowerCase().includes(q) ||
          e.creator.handle.toLowerCase().includes(q) ||
          (e.kind === 'local' && e.item.filename.toLowerCase().includes(q))
      );
    }
    if (aspectFilter === 'portrait') {
      base = base.filter((e) => {
        if (e.kind === 'online') return true;
        const sp = specsMap[e.item.id];
        return sp ? sp.aspectCategory === 'portrait' : true;
      });
    } else if (aspectFilter === 'landscape') {
      base = base.filter((e) => {
        if (e.kind === 'online') return false;
        const sp = specsMap[e.item.id];
        return sp ? sp.aspectCategory === 'landscape' : false;
      });
    }
    const withTimestamps = base.map((entry) => ({
      ...entry,
      timestampMs:
        entry.kind === 'local'
          ? Date.parse(entry.item.modifiedAt) || 0
          : Date.parse(entry.short.publishedAt || '') || 0,
    }));
    return orderShortsFeed(withTimestamps, {
      mode: feedOrderMode,
      feedSeed,
      likedIds: likedSnapshotSet,
      viewedSnapshot,
    });
  }, [
    unifiedShorts,
    sourceFilter,
    likedSnapshotSet,
    creatorFilterKey,
    platformFilter,
    shortsSearch,
    aspectFilter,
    specsMap,
    feedOrderMode,
    feedSeed,
    viewedSnapshot,
  ]);
  const filteredShortsRef = useRef(filteredShorts);
  filteredShortsRef.current = filteredShorts;
  const activeEntryUid = filteredShorts[activeIndex]?.uid || null;

  // Filter Gallery Photos by search & aspect ratio
  const filteredPhotos = useMemo(() => {
    let base = galleryPhotos;
    const q = shortsSearch.trim().toLowerCase();
    if (q) {
      base = base.filter(
        (i) =>
          getCleanMediaTitle(i).toLowerCase().includes(q) ||
          i.filename.toLowerCase().includes(q)
      );
    }
    if (aspectFilter === 'portrait') {
      base = base.filter((i) => {
        const sp = specsMap[i.id];
        return sp ? sp.aspectCategory === 'portrait' : false;
      });
    } else if (aspectFilter === 'landscape') {
      base = base.filter((i) => {
        const sp = specsMap[i.id];
        return sp ? sp.aspectCategory === 'landscape' : false;
      });
    }
    return base;
  }, [galleryPhotos, shortsSearch, aspectFilter, specsMap]);

  useEffect(() => {
    if (activeIndex >= filteredShorts.length && filteredShorts.length > 0) {
      setActiveIndex(0);
    }
  }, [filteredShorts.length, activeIndex]);

  // On touch/mobile browsers, YouTube iframes block unmuted autoplay at mount time; start iframes muted so video autoplays immediately, then test auto-unmute once playing
  const ytInitialMute = useMemo(
    () => mutedRef.current || isMobileAutoplayRestricted,
    // Keep iframe src stable across mute toggles on the active slide
    [activeIndex, activeTab, shortsLayout, autoAdvance, isMobileAutoplayRestricted]
  );

  useEffect(() => {
    if (activeTab !== 'shorts' || shortsLayout !== 'feed' || !isMobileAutoplayRestricted) return;
    const activeEntry = filteredShortsRef.current[activeIndex];
    if (!activeEntry || activeEntry.kind !== 'online' || !activeEntry.ytId) return;
    if (ytPlayerMutedRef.current === false) return;
    const resolved = resolvedMediaMapRef.current[activeEntry.uid];
    const hasNativeStream = Boolean(
      (activeEntry.short.streamUrl || resolved?.streamUrl) && !streamFailedMapRef.current[activeEntry.uid]
    );
    if (!hasNativeStream && !mutedRef.current) {
      setAutoplayMuted(true);
    }
  }, [
    activeTab,
    shortsLayout,
    activeIndex,
    activeEntryUid,
    isMobileAutoplayRestricted,
  ]);

  const sendYouTubeCommand = useCallback((func: string, args: unknown[] = []) => {
    const win = ytIframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(JSON.stringify({ event: 'command', func, args }), '*');
    } catch {
      // ignore cross-origin postMessage failures
    }
  }, []);

  const scrollToSlide = useCallback(
    (targetIdx: number) => {
      const list = filteredShortsRef.current;
      const clamped = Math.max(0, Math.min(list.length - 1, targetIdx));
      if (ytAutoSkipTimerRef.current) {
        window.clearTimeout(ytAutoSkipTimerRef.current);
        ytAutoSkipTimerRef.current = null;
      }
      if (ytUnmuteTimerRef.current) {
        window.clearTimeout(ytUnmuteTimerRef.current);
        ytUnmuteTimerRef.current = null;
      }
      ytHandshakeTimersRef.current.forEach((id) => window.clearTimeout(id));
      ytHandshakeTimersRef.current = [];
      ytWidgetReadyRef.current = false;
      programmaticScrollUntilRef.current = Date.now() + 700;
      const targetEntry = list[clamped];
      const willUseMobileYtIframe = Boolean(
        isMobileAutoplayRestricted &&
          targetEntry?.kind === 'online' &&
          targetEntry.ytId &&
          !(targetEntry.short.streamUrl || resolvedMediaMapRef.current[targetEntry.uid]?.streamUrl)
      );
      setActiveIndex(clamped);
      setPausedByTap(false);
      setAutoplayMuted(willUseMobileYtIframe && !mutedRef.current);
      setYtPlayingUid(null);
      ytAutoUnmuteTriedRef.current = null;
      slideRefs.current[clamped]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [isMobileAutoplayRestricted]
  );
  const scrollToSlideRef = useRef(scrollToSlide);
  scrollToSlideRef.current = scrollToSlide;

  // Snap-scroll IntersectionObserver for Shorts auto-play
  useEffect(() => {
    if (activeTab !== 'shorts' || shortsLayout !== 'feed' || filteredShorts.length === 0) return;
    const container = feedContainerRef.current;
    if (!container) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (Date.now() < programmaticScrollUntilRef.current) return;
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
            const idxStr = entry.target.getAttribute('data-index');
            if (idxStr !== null) {
              const idx = Number(idxStr);
              if (Number.isFinite(idx) && idx !== activeIndexRef.current) {
                if (ytAutoSkipTimerRef.current) {
                  window.clearTimeout(ytAutoSkipTimerRef.current);
                  ytAutoSkipTimerRef.current = null;
                }
                if (ytUnmuteTimerRef.current) {
                  window.clearTimeout(ytUnmuteTimerRef.current);
                  ytUnmuteTimerRef.current = null;
                }
                ytHandshakeTimersRef.current.forEach((id) => window.clearTimeout(id));
                ytHandshakeTimersRef.current = [];
                ytWidgetReadyRef.current = false;
                const targetEntry = filteredShortsRef.current[idx];
                const willUseMobileYtIframe = Boolean(
                  isMobileAutoplayRestricted &&
                    targetEntry?.kind === 'online' &&
                    targetEntry.ytId &&
                    !(
                      targetEntry.short.streamUrl ||
                      resolvedMediaMapRef.current[targetEntry.uid]?.streamUrl
                    )
                );
                setActiveIndex(idx);
                setPausedByTap(false);
                setAutoplayMuted(willUseMobileYtIframe && !mutedRef.current);
                setYtPlayingUid(null);
                ytAutoUnmuteTriedRef.current = null;
              }
            }
          }
        }
      },
      { root: container, threshold: 0.65 }
    );

    slideRefs.current.forEach((el) => {
      if (el) observer.observe(el);
    });

    return () => observer.disconnect();
  }, [activeTab, shortsLayout, filteredShorts.length, isMobileAutoplayRestricted]);

  useEffect(() => {
    return () => {
      if (scrollSyncTimerRef.current) window.clearTimeout(scrollSyncTimerRef.current);
      if (ytAutoplayTimerRef.current) window.clearTimeout(ytAutoplayTimerRef.current);
      if (ytAutoSkipTimerRef.current) window.clearTimeout(ytAutoSkipTimerRef.current);
      if (ytUnmuteTimerRef.current) window.clearTimeout(ytUnmuteTimerRef.current);
      ytHandshakeTimersRef.current.forEach((id) => window.clearTimeout(id));
      ytHandshakeTimersRef.current = [];
    };
  }, []);

  // Auto-resolve online non-YouTube Shorts & pre-warm upcoming YouTube streams when yt-dlp is available
  useEffect(() => {
    if (activeTab !== 'shorts' || shortsLayout !== 'feed' || filteredShorts.length === 0) return;
    const candidates = [
      filteredShorts[activeIndex],
      filteredShorts[activeIndex + 1],
      filteredShorts[activeIndex + 2],
    ].filter((e): e is (typeof filteredShorts)[number] => Boolean(e));
    let cancelled = false;
    for (let offset = 0; offset < candidates.length; offset += 1) {
      const entry = candidates[offset];
      if (entry.kind !== 'online') continue;
      const resolved = resolvedMediaMap[entry.uid];
      const streamFailed = Boolean(streamFailedMap[entry.uid]);
      const hasUsableStream = Boolean((entry.short.streamUrl || resolved?.streamUrl) && !streamFailed);

      if (entry.ytId) {
        if (
          !ytDlpAvailable ||
          hasUsableStream ||
          streamFailed ||
          warmingUidsRef.current.has(entry.uid)
        ) {
          continue;
        }
        warmingUidsRef.current.add(entry.uid);
        void warmShortDirectStream(entry.short.url)
          .then((warm) => {
            if (cancelled || !warm.ready || !warm.streamUrl) return;
            setResolvedMediaMap((prev) => ({
              ...prev,
              [entry.uid]: {
                ...prev[entry.uid],
                streamUrl: warm.streamUrl,
                resolved: true,
              },
            }));
          })
          .finally(() => {
            warmingUidsRef.current.delete(entry.uid);
          });
        continue;
      }

      if (offset > 1) continue;
      const hasEmbed = Boolean(entry.short.embedUrl || resolved?.embedUrl);
      if (hasUsableStream || hasEmbed || resolved?.resolved || resolvingUidsRef.current.has(entry.uid)) {
        continue;
      }
      resolvingUidsRef.current.add(entry.uid);
      void resolveOnlineShortUrl(entry.short.url)
        .then((res) => {
          if (cancelled) return;
          setResolvedMediaMap((prev) => ({
            ...prev,
            [entry.uid]: {
              streamUrl: res.video.streamUrl,
              embedUrl: res.video.embedUrl,
              thumbnailUrl: res.video.thumbnailUrl,
              resolved: true,
            },
          }));
        })
        .catch(() => {
          if (cancelled) return;
          setResolvedMediaMap((prev) => ({
            ...prev,
            [entry.uid]: {
              ...prev[entry.uid],
              resolved: true,
            },
          }));
        })
        .finally(() => {
          resolvingUidsRef.current.delete(entry.uid);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [
    activeTab,
    shortsLayout,
    activeIndex,
    filteredShorts,
    resolvedMediaMap,
    streamFailedMap,
    ytDlpAvailable,
    isMobileAutoplayRestricted,
  ]);

  // Listen for YouTube embed JS API events (ensure autoplay even if unmuted is blocked, test automatic unmute once playing, handle unavailable errors, and auto-advance on end)
  useEffect(() => {
    if (activeTab !== 'shorts' || shortsLayout !== 'feed') return;
    ytStateRef.current = null;
    ytPlayerMutedRef.current = null;
    ytAutoUnmuteTriedRef.current = null;
    ytWidgetReadyRef.current = false;
    const activeEntry = filteredShortsRef.current[activeIndex];
    const activeUid = activeEntry?.uid || null;

    const handleYtEmbedError = () => {
      if (ytAutoplayTimerRef.current) {
        window.clearTimeout(ytAutoplayTimerRef.current);
        ytAutoplayTimerRef.current = null;
      }
      if (ytUnmuteTimerRef.current) {
        window.clearTimeout(ytUnmuteTimerRef.current);
        ytUnmuteTimerRef.current = null;
      }
      if (!activeEntry || activeEntry.kind !== 'online' || !activeEntry.ytId || !activeUid) return;
      if (
        ytDlpAvailableRef.current &&
        !streamFailedMapRef.current[activeUid] &&
        !resolvedMediaMapRef.current[activeUid]?.streamUrl
      ) {
        setResolvedMediaMap((prev) => ({
          ...prev,
          [activeUid]: {
            ...prev[activeUid],
            streamUrl: `/api/shorts/stream?url=${encodeURIComponent(activeEntry.short.url)}`,
            resolved: true,
          },
        }));
        return;
      }
      setYtUnavailableMap((prev) => ({ ...prev, [activeUid]: true }));
      if (autoAdvanceRef.current && activeIndex < filteredShortsRef.current.length - 1) {
        if (ytAutoSkipTimerRef.current) window.clearTimeout(ytAutoSkipTimerRef.current);
        ytAutoSkipTimerRef.current = window.setTimeout(() => {
          scrollToSlideRef.current(activeIndex + 1);
        }, 1200);
      }
    };

    if (
      activeEntry?.kind === 'online' &&
      activeEntry.ytId &&
      activeEntry.short.embedDisabled &&
      !(activeEntry.short.streamUrl || resolvedMediaMapRef.current[activeEntry.uid]?.streamUrl)
    ) {
      handleYtEmbedError();
    }

    const onMessage = (e: MessageEvent) => {
      if (typeof e.origin === 'string' && !e.origin.includes('youtube')) return;
      let payload: {
        event?: string;
        info?:
          | {
              playerState?: number;
              muted?: boolean;
              errorCode?: string | number;
              videoData?: { errorCode?: string | number };
            }
          | number;
      } | null = null;
      try {
        payload =
          typeof e.data === 'string'
            ? (JSON.parse(e.data) as {
                event?: string;
                info?:
                  | {
                      playerState?: number;
                      muted?: boolean;
                      errorCode?: string | number;
                      videoData?: { errorCode?: string | number };
                    }
                  | number;
              })
            : (e.data as {
                event?: string;
                info?:
                  | {
                      playerState?: number;
                      muted?: boolean;
                      errorCode?: string | number;
                      videoData?: { errorCode?: string | number };
                    }
                  | number;
              });
      } catch {
        return;
      }
      if (!payload) return;
      ytWidgetReadyRef.current = true;
      if (
        payload.event === 'infoDelivery' &&
        payload.info &&
        typeof payload.info === 'object' &&
        typeof payload.info.muted === 'boolean'
      ) {
        ytPlayerMutedRef.current = payload.info.muted;
      }
      if (payload.event === 'onError') {
        handleYtEmbedError();
        return;
      }
      if (
        payload.event === 'infoDelivery' &&
        payload.info &&
        typeof payload.info === 'object' &&
        (payload.info.errorCode || payload.info.videoData?.errorCode)
      ) {
        handleYtEmbedError();
        return;
      }
      if (payload.event === 'onReady' && !pausedByTapRef.current) {
        sendYouTubeCommand('playVideo');
        return;
      }
      const stateNum =
        payload.event === 'onStateChange' && typeof payload.info === 'number'
          ? payload.info
          : payload.event === 'infoDelivery' &&
              payload.info &&
              typeof payload.info === 'object' &&
              typeof payload.info.playerState === 'number'
            ? payload.info.playerState
            : null;
      if (stateNum === null) return;
      ytStateRef.current = stateNum;
      if (stateNum === 1 || stateNum === 3) {
        if (stateNum === 1 && activeUid) {
          setYtPlayingUid(activeUid);
          // On mobile/touch devices that started muted for guaranteed autoplay, automatically attempt unMute once playing if user wants sound ON
          if (
            isMobileAutoplayRestricted &&
            !mutedRef.current &&
            effectiveMutedRef.current &&
            ytAutoUnmuteTriedRef.current !== activeUid
          ) {
            ytAutoUnmuteTriedRef.current = activeUid;
            if (ytUnmuteTimerRef.current) window.clearTimeout(ytUnmuteTimerRef.current);
            ytUnmuteTimerRef.current = window.setTimeout(() => {
              if (pausedByTapRef.current || ytStateRef.current !== 1) return;
              sendYouTubeCommand('unMute');
              window.setTimeout(() => {
                if (pausedByTapRef.current) return;
                if (ytStateRef.current === 1 && ytPlayerMutedRef.current === false) {
                  setAutoplayMuted(false);
                } else {
                  sendYouTubeCommand('mute');
                  sendYouTubeCommand('playVideo');
                  setAutoplayMuted(true);
                }
              }, 350);
            }, 250);
          }
        }
        if (ytAutoplayTimerRef.current) {
          window.clearTimeout(ytAutoplayTimerRef.current);
          ytAutoplayTimerRef.current = null;
        }
      } else if (stateNum === 0) {
        if (autoAdvanceRef.current && activeIndex < filteredShortsRef.current.length - 1) {
          scrollToSlideRef.current(activeIndex + 1);
        } else {
          sendYouTubeCommand('seekTo', [0, true]);
          sendYouTubeCommand('playVideo');
        }
      } else if ((stateNum === -1 || stateNum === 5) && !pausedByTapRef.current) {
        sendYouTubeCommand('playVideo');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [
    activeTab,
    shortsLayout,
    activeIndex,
    activeEntryUid,
    sendYouTubeCommand,
    isMobileAutoplayRestricted,
  ]);

  // Sync mute & pause state to active YouTube iframe without remounting (never unMute mobile iframe before playback starts)
  useEffect(() => {
    if (activeTab !== 'shorts' || shortsLayout !== 'feed') return;
    if (isMobileAutoplayRestricted && !effectiveMuted && ytPlayingUid !== activeEntryUid) return;
    sendYouTubeCommand(effectiveMuted ? 'mute' : 'unMute');
  }, [
    effectiveMuted,
    activeTab,
    shortsLayout,
    activeEntryUid,
    ytPlayingUid,
    sendYouTubeCommand,
    isMobileAutoplayRestricted,
  ]);

  useEffect(() => {
    if (activeTab !== 'shorts' || shortsLayout !== 'feed') return;
    sendYouTubeCommand(pausedByTap ? 'pauseVideo' : 'playVideo');
  }, [pausedByTap, activeTab, shortsLayout, sendYouTubeCommand]);

  // Mark active short as viewed for the "For You" recommendation engine (avoids burying watched clips as top priority)
  useEffect(() => {
    if (activeTab !== 'shorts' || shortsLayout !== 'feed') return;
    const active = filteredShortsRef.current[activeIndex];
    if (!active) return;
    const t = window.setTimeout(() => {
      setViewedAtMap((prev) => {
        if (prev[active.uid]) return prev;
        return { ...prev, [active.uid]: Date.now() };
      });
    }, 1800);
    return () => window.clearTimeout(t);
  }, [activeTab, shortsLayout, activeEntryUid, activeIndex]);

  const tryAutoplayVideo = useCallback(
    (v: HTMLVideoElement | null, idx: number) => {
      if (
        !v ||
        idx !== activeIndex ||
        pausedByTapRef.current ||
        activeTab !== 'shorts' ||
        shortsLayout !== 'feed'
      ) {
        return;
      }
      v.playbackRate = playbackRate;
      if (!v.paused && !v.ended) {
        v.muted = effectiveMutedRef.current;
        return;
      }
      v.muted = effectiveMutedRef.current;
      const playPromise = v.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          v.muted = true;
          setAutoplayMuted(true);
          v.play().catch(() => {});
        });
      }
    },
    [activeIndex, activeTab, shortsLayout, playbackRate]
  );

  // Synchronize active video playback cleanly (handles both local clips and native TikTok/Instagram streams)
  useEffect(() => {
    if (activeTab !== 'shorts' || shortsLayout !== 'feed') {
      videoRefs.current.forEach((v) => v?.pause());
      return;
    }
    videoRefs.current.forEach((v, idx) => {
      if (!v) return;
      v.muted = effectiveMuted;
      v.playbackRate = playbackRate;
      if (idx === activeIndex && !pausedByTap) {
        if (v.paused) {
          tryAutoplayVideo(v, idx);
        }
      } else {
        v.pause();
      }
    });
  }, [
    activeIndex,
    activeEntryUid,
    effectiveMuted,
    pausedByTap,
    playbackRate,
    activeTab,
    shortsLayout,
    tryAutoplayVideo,
  ]);

  const handleYtIframeLoad = useCallback(
    (ytId: string) => {
      const sendHandshake = () => {
        const win = ytIframeRef.current?.contentWindow;
        if (!win) return;
        try {
          win.postMessage(JSON.stringify({ event: 'listening', id: ytId }), '*');
          win.postMessage(
            JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onReady'] }),
            '*'
          );
          win.postMessage(
            JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onStateChange'] }),
            '*'
          );
          win.postMessage(
            JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onError'] }),
            '*'
          );
          if (!pausedByTapRef.current && ytStateRef.current !== 1 && ytStateRef.current !== 3) {
            win.postMessage(JSON.stringify({ event: 'command', func: 'playVideo', args: [] }), '*');
          }
        } catch {
          // ignore
        }
      };

      ytHandshakeTimersRef.current.forEach((id) => window.clearTimeout(id));
      ytHandshakeTimersRef.current = [];
      sendHandshake();
      ytHandshakeTimersRef.current.push(
        window.setTimeout(() => {
          if (!ytWidgetReadyRef.current || ytStateRef.current === null) sendHandshake();
        }, 260),
        window.setTimeout(() => {
          if (!ytWidgetReadyRef.current || (ytStateRef.current !== 1 && ytStateRef.current !== 3)) {
            sendHandshake();
          }
        }, 650)
      );

      if (ytAutoplayTimerRef.current) {
        window.clearTimeout(ytAutoplayTimerRef.current);
      }
      ytAutoplayTimerRef.current = window.setTimeout(() => {
        if (pausedByTapRef.current) return;
        if (ytStateRef.current !== 1 && ytStateRef.current !== 3) {
          if (!effectiveMutedRef.current) {
            sendYouTubeCommand('mute');
            setAutoplayMuted(true);
          }
          sendYouTubeCommand('playVideo');
        }
      }, 950);
    },
    [sendYouTubeCommand]
  );

  const cyclePlaybackRate = () => {
    const order: Array<0.75 | 1 | 1.5 | 2> = [1, 1.5, 2, 0.75];
    const nextIdx = (order.indexOf(playbackRate) + 1) % order.length;
    setPlaybackRate(order[nextIdx]);
  };

  useEffect(() => {
    if (!lightboxImage) {
      setSlideshowActive(false);
      setLightboxZoom(1);
      return;
    }
    const stepImage = (delta: 1 | -1) => {
      if (filteredPhotos.length <= 1) return;
      const idx = filteredPhotos.findIndex((i) => i.id === lightboxImage.id);
      if (idx < 0) return;
      const nextIdx = (idx + delta + filteredPhotos.length) % filteredPhotos.length;
      setLightboxImage(filteredPhotos[nextIdx]);
      setLightboxZoom(1);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxImage(null);
      else if (e.key === 'ArrowRight') stepImage(1);
      else if (e.key === 'ArrowLeft') stepImage(-1);
    };
    window.addEventListener('keydown', onKey);
    const slideTimer = slideshowActive
      ? window.setInterval(() => stepImage(1), slideshowIntervalSec * 1000)
      : null;
    return () => {
      window.removeEventListener('keydown', onKey);
      if (slideTimer) window.clearInterval(slideTimer);
    };
  }, [lightboxImage, filteredPhotos, slideshowActive, slideshowIntervalSec]);

  useEffect(() => {
    if (activeTab !== 'shorts' || shortsLayout !== 'feed' || filteredShorts.length === 0 || lightboxImage) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        scrollToSlide(activeIndex + 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        scrollToSlide(activeIndex - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleGrabShortInPlace = async (videoUrl: string, key: string, title?: string) => {
    setDirectUrlError(null);
    if (!bridgeSettings) {
      setGrabbedMap((prev) => ({ ...prev, [key]: true }));
      onQueueRemoteGrab?.(videoUrl, title);
      return;
    }
    setGrabbingIdMap((prev) => ({ ...prev, [key]: true }));
    try {
      await grabMedia(bridgeSettings, {
        url: videoUrl,
        mode: 'video',
        target_library: 'gallery',
        format_preset: 'shorts-vertical',
        options: {
          embed_subtitles: false,
          sponsorblock: false,
          playlist_mode: 'single',
          target_library: 'gallery',
          destination: 'gallery',
          is_short: true,
          title,
        },
      });
      setGrabbedMap((prev) => ({ ...prev, [key]: true }));
      setGrabNotice(
        `Queued ${title ? `"${title}"` : 'Short'} to ${
          connectedServer?.can_download ? 'MediaGrabber Bridge' : 'OmniGrid Server'
        } (Gallery / Shorts).`
      );
      if (onRefresh) window.setTimeout(() => onRefresh(), 3000);
    } catch {
      if (onQueueRemoteGrab) {
        onQueueRemoteGrab(videoUrl, title);
      } else {
        setDirectUrlError('Unable to queue Short on server.');
      }
    } finally {
      setGrabbingIdMap((prev) => ({ ...prev, [key]: false }));
    }
  };

  const handleWatchDirectShortUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = directUrlInput.trim();
    if (!raw) return;
    const vid = extractYouTubeVideoId(raw);
    if (vid) {
      setDirectUrlError(null);
      setActiveOnlineShort({
        video: {
          videoId: vid,
          title: 'Direct YouTube Short Stream',
          thumbnailUrl: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
          url: raw,
          platform: 'youtube',
        },
        creatorName: 'YouTube Direct',
        creatorHandle: '@youtube',
      });
      setDirectUrlInput('');
      return;
    }

    setResolvingDirectUrl(true);
    setDirectUrlError(null);
    try {
      const resolved = await resolveOnlineShortUrl(raw);
      setActiveOnlineShort(resolved);
      setDirectUrlInput('');
    } catch (err) {
      setDirectUrlError(
        err instanceof Error
          ? err.message
          : 'Enter a valid YouTube Shorts, TikTok, Instagram Reel, or direct video URL.'
      );
    } finally {
      setResolvingDirectUrl(false);
    }
  };

  const handleAddFeed = async (
    query: string,
    platformHint: SocialSourcePlatform = feedPlatform,
    options?: { stayInShorts?: boolean }
  ) => {
    const clean = query.trim();
    if (!clean) return;
    setAddingFeed(true);
    setFeedError(null);
    setFeedNotice(null);
    try {
      const detectedSocial = detectSocialPlatformFromQuery(clean, platformHint);
      const isHashtagAuto = clean.startsWith('#') && platformHint === 'auto' && !detectedSocial;

      // If YouTube or auto handle/URL (when not explicitly a non-YT social source or hashtag), sync into main YouTube channels first
      const looksYouTube =
        !isHashtagAuto &&
        (detectedSocial === 'youtube' || (!detectedSocial && platformHint === 'auto'));

      if (looksYouTube && onAddYouTubeChannel) {
        try {
          const ytRes = await fetch(`/api/youtube/channel?q=${encodeURIComponent(clean)}`);
          if (ytRes.ok) {
            const ch = (await ytRes.json()) as YouTubeChannel;
            onAddYouTubeChannel({ ...ch, isFollowing: true });
            const k = normCreatorKey(ch.handle || ch.title) || ch.channelId.toLowerCase();
            setFeedQuery('');
            setFeedNotice(`Synced ${ch.title} (${ch.shorts?.length || 0} Shorts) to your feed.`);
            if (!options?.stayInShorts) {
              setSelectedCreatorKey(k);
              setCreatorSubTab('online');
              setActiveTab('channels');
            }
            return;
          }
        } catch {
          // Fall back to /api/shorts/feed
        }
      }

      const explicitPlatform =
        detectedSocial ||
        (isHashtagAuto ? 'tiktok' : platformHint === 'auto' ? undefined : platformHint);
      const feed = await fetchShortsCreatorFeed(clean, true, explicitPlatform);
      onAddCreatorFeed(feed);
      setFeedQuery('');
      setFeedNotice(
        `Added ${feed.title} (${feed.platform.toUpperCase()} · ${feed.shorts.length} clips) to Shorts.`
      );
      if (!options?.stayInShorts) {
        const k = normCreatorKey(feed.handle || feed.title) || feed.id.toLowerCase();
        setSelectedCreatorKey(k);
        setCreatorSubTab('online');
        setActiveTab('channels');
      }
    } catch (err) {
      setFeedError(err instanceof Error ? err.message : 'Unable to load Shorts creator feed.');
    } finally {
      setAddingFeed(false);
    }
  };

  const handleFollowDiscoveredCreator = async (creator: ShortsCreatorInfo) => {
    const key = normalizeCreatorIdentifier(creator.handle || creator.name || creator.channelId);
    if (!key) return;
    setFollowingCreatorKeyMap((prev) => ({ ...prev, [key]: true }));
    try {
      const targetQuery = creator.channelId || creator.channelUrl || creator.handle || creator.name;
      const hint: SocialSourcePlatform =
        creator.platform === 'youtube' ||
        creator.platform === 'tiktok' ||
        creator.platform === 'instagram' ||
        creator.platform === 'reddit' ||
        creator.platform === 'vimeo' ||
        creator.platform === 'rss'
          ? creator.platform
          : 'auto';
      await handleAddFeed(targetQuery, hint, { stayInShorts: true });
    } finally {
      setFollowingCreatorKeyMap((prev) => ({ ...prev, [key]: false }));
    }
  };

  const handleHideDiscoveredCreator = (creator: ShortsCreatorInfo, uid: string) => {
    const key = normalizeCreatorIdentifier(creator.handle || creator.name);
    if (key) {
      setBlockedCreatorKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
    } else {
      setDismissedDiscoverIds((prev) => (prev.includes(uid) ? prev : [...prev, uid]));
    }
    setFeedNotice(`Hid ${creator.name} from Unlisted Discovery.`);
  };

  const handleToggleDiscoverTopic = (topicLabel: string) => {
    setDiscoverTopics((prev) => {
      const exists = prev.some((t) => t.toLowerCase() === topicLabel.toLowerCase());
      if (exists) {
        return prev.length > 1
          ? prev.filter((t) => t.toLowerCase() !== topicLabel.toLowerCase())
          : prev;
      }
      return [...prev, topicLabel].slice(0, 6);
    });
  };

  const handleAddCustomDiscoverTopic = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = customTopicInput.trim();
    if (!clean) return;
    setDiscoverEnabled(true);
    setDiscoverTopics((prev) => {
      if (prev.some((t) => t.toLowerCase() === clean.toLowerCase())) return prev;
      return [clean, ...prev].slice(0, 6);
    });
    setCustomTopicInput('');
  };

  const handleToggleDiscoverPlatform = (plat: DiscoverPlatformId) => {
    setDiscoverPlatforms((prev) => {
      if (prev.includes(plat)) {
        return prev.length > 1 ? prev.filter((p) => p !== plat) : prev;
      }
      return [...prev, plat];
    });
  };

  const handleSyncAllFeeds = async () => {
    if (creatorFeeds.length === 0 && youtubeChannels.length === 0) return;
    setSyncingAllFeeds(true);
    try {
      for (const feed of creatorFeeds) {
        await onRefreshCreatorFeed(feed);
      }
      if (onRefreshYouTubeChannel) {
        for (const ch of youtubeChannels.filter((c) => c.isFollowing !== false)) {
          await onRefreshYouTubeChannel(ch);
        }
      }
    } finally {
      setSyncingAllFeeds(false);
    }
  };

  // Pinpoint straight from any Short/TikTok/Reel/Reddit/Vimeo clip -> its YouTube channel or Creator Feed page
  const handlePinpointCreator = (info: ShortsCreatorInfo) => {
    videoRefs.current.forEach((v) => v?.pause());
    if (info.platform === 'youtube' && onOpenYouTubeChannel) {
      onOpenYouTubeChannel(info.youtubeQuery || info.handle || info.name);
      return;
    }
    const k = normCreatorKey(info.handle || info.name) || 'localcreator';
    const existing = mergedCreators.find((c) => c.key === k);
    setActiveTab('channels');
    setSelectedCreatorKey(k);
    setCreatorSubTab(existing?.onlineShorts.length ? 'online' : 'local');
    if (
      !existing?.feed &&
      !existing?.youtubeChannel &&
      (info.platform === 'tiktok' ||
        info.platform === 'instagram' ||
        info.platform === 'youtube' ||
        info.platform === 'reddit' ||
        info.platform === 'vimeo' ||
        info.platform === 'rss')
    ) {
      void handleAddFeed(info.channelUrl || info.handle || info.name, info.platform);
    }
  };

  const getPlatformBadge = (info: ShortsCreatorInfo) => {
    if (info.platform === 'youtube') {
      return { label: 'YouTube Short', cls: 'bg-[#EF4444] text-white' };
    }
    if (info.platform === 'tiktok') {
      return { label: 'TikTok', cls: 'bg-[#EC4899] text-white' };
    }
    if (info.platform === 'instagram') {
      return { label: 'Reel', cls: 'bg-fuchsia-600 text-white' };
    }
    if (info.platform === 'reddit') {
      return { label: 'Reddit', cls: 'bg-orange-600 text-white' };
    }
    if (info.platform === 'vimeo') {
      return { label: 'Vimeo', cls: 'bg-sky-600 text-white' };
    }
    if (info.platform === 'rss') {
      return { label: 'RSS Feed', cls: 'bg-amber-600 text-white' };
    }
    return { label: 'Shorts Clip', cls: 'bg-[#2563EB] text-white' };
  };

  const activeFilterCreator = creatorFilterKey
    ? mergedCreators.find((c) => c.key === creatorFilterKey)
    : null;

  const isMobileFullscreenFeed =
    activeTab === 'shorts' && shortsLayout === 'feed' && filteredShorts.length > 0;

  return (
    <div className={isMobileFullscreenFeed ? 'space-y-0 lg:space-y-5 lg:pb-6' : 'space-y-5 pb-6'}>
      {/* Header Toolbar */}
      <div
        className={
          isMobileFullscreenFeed
            ? 'hidden gap-3 lg:flex lg:flex-row lg:items-center lg:justify-between'
            : 'flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between'
        }
      >
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F1F5F9]">
            Shorts &amp; Gallery
          </h1>
          <p className="text-xs text-[#94A3B8]">
            {shortsVideos.length} local clips · {subscribedOnlineCount} subscribed · {discoveredCount} unlisted discovery ·{' '}
            {galleryPhotos.length} Gallery photos
          </p>
        </div>

        <div className="flex w-full max-w-full flex-col gap-2 lg:w-auto lg:items-end">
          {/* Primary Section Tabs */}
          <div className="flex max-w-full flex-wrap items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] p-1">
            <button
              type="button"
              onClick={() => setActiveTab('shorts')}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'shorts'
                  ? 'bg-[#EC4899] text-white'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              <Smartphone size={13} />
              Shorts Feed ({unifiedShorts.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('channels');
                setSelectedCreatorKey(null);
              }}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'channels'
                  ? 'bg-[#EC4899] text-white'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              <Users size={13} />
              Feeds &amp; Channels ({mergedCreators.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('photos')}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'photos'
                  ? 'bg-[#EC4899] text-white'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              <ImageIcon size={13} />
              Gallery Photos ({galleryPhotos.length})
            </button>
          </div>

          {/* Secondary Filter & Playback Bar (wraps cleanly on all viewports) */}
          <div className="flex max-w-full flex-wrap items-center gap-2 pb-0.5">
            {activeTab === 'shorts' && (
              <>
                <div className="flex shrink-0 items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] p-1">
                  <button
                    type="button"
                    onClick={() => setShortsLayout('feed')}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                      shortsLayout === 'feed'
                        ? 'bg-[#1E293B] text-white'
                        : 'text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    <Play size={12} />
                    Swipe
                  </button>
                  <button
                    type="button"
                    onClick={() => setShortsLayout('grid')}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                      shortsLayout === 'grid'
                        ? 'bg-[#1E293B] text-white'
                        : 'text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    <Grid size={12} />
                    Grid
                  </button>
                </div>

                <select
                  aria-label="Shorts Source Filter"
                  value={sourceFilter}
                  onChange={(e) => {
                    setSourceFilter(e.target.value as ShortsSourceFilter);
                    setActiveIndex(0);
                  }}
                  className="h-9 shrink-0 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs font-medium text-[#F1F5F9]"
                >
                  <option value="all">All Sources ({unifiedShorts.length})</option>
                  <option value="discover">Unlisted Discover ({discoveredCount})</option>
                  <option value="online">Subscribed ({subscribedOnlineCount})</option>
                  <option value="local">Local Server ({shortsVideos.length})</option>
                  <option value="liked">Liked ({likedIds.length})</option>
                </select>

                {shortsLayout === 'feed' && (
                  <>
                    <button
                      type="button"
                      aria-pressed={autoAdvance}
                      onClick={() => setAutoAdvance((a) => !a)}
                      title={autoAdvance ? 'Auto-Advance to next short' : 'Loop current short'}
                      className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                        autoAdvance
                          ? 'border-[#EC4899]/60 bg-[#EC4899]/15 text-pink-200'
                          : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1] hover:text-white'
                      }`}
                    >
                      {autoAdvance ? <FastForward size={12} /> : <Repeat size={12} />}
                      {autoAdvance ? 'Auto-Next' : 'Loop'}
                    </button>
                    <button
                      type="button"
                      onClick={cyclePlaybackRate}
                      title="Cycle Shorts playback speed"
                      className="inline-flex h-9 items-center rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 font-mono-data text-xs font-semibold text-[#F1F5F9] hover:border-[#EC4899]/60 whitespace-nowrap shrink-0"
                    >
                      {playbackRate}x
                    </button>
                  </>
                )}

                <div className="flex shrink-0 items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] p-1">
                  <button
                    type="button"
                    aria-pressed={feedOrderMode === 'random'}
                    onClick={() => {
                      setFeedOrderMode('random');
                      setViewedSnapshot({ ...viewedAtMap });
                      setLikedSnapshot([...likedIds]);
                      setFeedSeed((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0);
                      setActiveIndex(0);
                      feedContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    title="Random feed shuffle"
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                      feedOrderMode === 'random'
                        ? 'bg-[#EC4899] text-white'
                        : 'text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    <Shuffle size={12} />
                    Random
                  </button>
                  <button
                    type="button"
                    aria-pressed={feedOrderMode === 'algorithm'}
                    onClick={() => {
                      setFeedOrderMode('algorithm');
                      setViewedSnapshot({ ...viewedAtMap });
                      setLikedSnapshot([...likedIds]);
                      setActiveIndex(0);
                      feedContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    title="Personalized algorithmic For You ordering"
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                      feedOrderMode === 'algorithm'
                        ? 'bg-[#EC4899] text-white'
                        : 'text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    <Sparkles size={12} />
                    For You
                  </button>
                  <button
                    type="button"
                    aria-pressed={feedOrderMode === 'latest'}
                    onClick={() => {
                      setFeedOrderMode('latest');
                      setActiveIndex(0);
                      feedContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    title="Newest clips first"
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                      feedOrderMode === 'latest'
                        ? 'bg-[#1E293B] text-white'
                        : 'text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    Latest
                  </button>
                </div>

                {(unifiedShorts.length > 1 || discoverEnabled) && (
                  <button
                    type="button"
                    disabled={discoverLoading}
                    onClick={() => {
                      setFeedSeed((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0);
                      setViewedSnapshot({ ...viewedAtMap });
                      setLikedSnapshot([...likedIds]);
                      setActiveIndex(0);
                      feedContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                      if (discoverEnabled) {
                        void loadDiscoveredShorts(true);
                      }
                    }}
                    title="Pull fresh online Shorts & reshuffle"
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs font-medium text-[#CBD5E1] hover:border-[#EC4899]/60 hover:text-white disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <RefreshCw size={12} className={discoverLoading ? 'animate-spin' : ''} />
                    {discoverLoading ? 'Loading Mix...' : 'New Mix'}
                  </button>
                )}

                <select
                  aria-label="Platform Filter"
                  value={platformFilter}
                  onChange={(e) =>
                    setPlatformFilter(
                      e.target.value as
                        | 'all'
                        | 'youtube'
                        | 'tiktok'
                        | 'instagram'
                        | 'reddit'
                        | 'vimeo'
                        | 'rss'
                        | 'local'
                    )
                  }
                  className="h-9 shrink-0 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs font-medium text-[#F1F5F9]"
                >
                  <option value="all">All Platforms</option>
                  <option value="youtube">YouTube Shorts</option>
                  <option value="tiktok">TikTok</option>
                  <option value="instagram">Reels</option>
                  <option value="reddit">Reddit Video</option>
                  <option value="vimeo">Vimeo</option>
                  <option value="rss">RSS Video Feeds</option>
                  <option value="local">Local Clips</option>
                </select>
              </>
            )}

            {activeTab === 'photos' && filteredPhotos.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setLightboxImage(filteredPhotos[0]);
                  setLightboxZoom(1);
                  setSlideshowActive(true);
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#EC4899] px-3 text-xs font-semibold text-white hover:bg-[#DB2777] whitespace-nowrap shrink-0"
              >
                <Play size={12} fill="currentColor" />
                Start Slideshow
              </button>
            )}

            {activeTab !== 'channels' && (
              <>
                <div className="relative shrink-0">
                  <Search
                    size={13}
                    className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[#94A3B8]"
                  />
                  <input
                    type="search"
                    value={shortsSearch}
                    onChange={(e) => setShortsSearch(e.target.value)}
                    placeholder={activeTab === 'photos' ? 'Search photos...' : 'Search clips...'}
                    aria-label={activeTab === 'photos' ? 'Search gallery photos' : 'Search shorts'}
                    className="h-9 w-36 sm:w-44 rounded-lg border border-[#1E293B] bg-[#111622] pr-2.5 pl-8 text-xs text-[#F1F5F9] placeholder:text-[#94A3B8]/60"
                  />
                </div>
                <select
                  aria-label="Aspect Ratio Filter"
                  value={aspectFilter}
                  onChange={(e) => setAspectFilter(e.target.value as 'all' | 'portrait' | 'landscape')}
                  className="h-9 shrink-0 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs font-medium text-[#F1F5F9]"
                >
                  <option value="all">All Aspects</option>
                  <option value="portrait">Portrait (9:16)</option>
                  <option value="landscape">Landscape (16:9)</option>
                </select>
              </>
            )}

            {onRefresh && (
              <button
                type="button"
                disabled={isRefreshing}
                onClick={onRefresh}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs font-medium text-[#F1F5F9] hover:border-[#EC4899]/60 whitespace-nowrap shrink-0"
              >
                <RefreshCw size={13} className={isRefreshing ? 'animate-spin' : ''} />
                Sync
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Quick Online Short / TikTok / Reel Streamer & Multi-Platform Creator Sync Bar */}
      {activeTab === 'shorts' && (
        <div className={isMobileFullscreenFeed ? 'hidden space-y-2.5 lg:block' : 'space-y-2.5'}>
          <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
            <form
              onSubmit={(e) => void handleWatchDirectShortUrl(e)}
              className="flex items-center gap-2 rounded-xl border border-[#1E293B] bg-[#111622] p-2.5"
            >
              <Link2 size={14} className="ml-1 shrink-0 text-[#EC4899]" />
              <input
                type="url"
                value={directUrlInput}
                onChange={(e) => setDirectUrlInput(e.target.value)}
                placeholder="Paste Short, TikTok, or Reel URL..."
                className="h-9 min-w-0 flex-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs sm:text-sm text-[#F1F5F9] placeholder:text-[#94A3B8]/60"
              />
              <button
                type="submit"
                disabled={resolvingDirectUrl || !directUrlInput.trim()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#EC4899] px-3.5 text-xs font-semibold text-white hover:bg-[#DB2777] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Play size={13} />
                {resolvingDirectUrl ? 'Loading...' : 'Watch'}
              </button>
            </form>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleAddFeed(feedQuery, feedPlatform);
              }}
              className="flex flex-wrap items-center gap-2 rounded-xl border border-[#1E293B] bg-[#111622] p-2.5 sm:flex-nowrap"
            >
              <select
                aria-label="Quick Add Platform"
                value={feedPlatform}
                onChange={(e) => setFeedPlatform(e.target.value as SocialSourcePlatform)}
                className="h-9 shrink-0 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-2.5 text-xs font-medium text-[#F1F5F9]"
              >
                <option value="auto">Auto</option>
                <option value="youtube">YouTube</option>
                <option value="tiktok">TikTok</option>
                <option value="instagram">Instagram</option>
                <option value="reddit">Reddit</option>
                <option value="vimeo">Vimeo</option>
                <option value="rss">RSS</option>
              </select>
              <input
                type="text"
                value={feedQuery}
                onChange={(e) => setFeedQuery(e.target.value)}
                placeholder="@handle, #tag, URL (TikTok / IG / YT / r/...)"
                className="h-9 min-w-[160px] flex-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs sm:text-sm text-[#F1F5F9] placeholder:text-[#94A3B8]/60"
              />
              <button
                type="submit"
                disabled={addingFeed || !feedQuery.trim()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3.5 text-xs font-semibold text-[#F1F5F9] hover:border-[#EC4899] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Plus size={13} />
                {addingFeed ? 'Adding...' : 'Add Source'}
              </button>
            </form>
          </div>

          {/* Unlisted Channels & Interests Discovery Strip */}
          <div className="flex flex-col gap-2.5 rounded-xl border border-[#1E293B] bg-[#111622] px-3 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  aria-pressed={discoverEnabled}
                  onClick={() => setDiscoverEnabled((prev) => !prev)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    discoverEnabled
                      ? 'border-[#EC4899]/60 bg-[#EC4899]/20 text-pink-200'
                      : 'border-[#1E293B] bg-[#0A0D14] text-[#94A3B8] hover:text-white'
                  }`}
                >
                  <Compass size={13} />
                  Discover Unlisted: {discoverEnabled ? 'On' : 'Off'}
                </button>

                {discoverEnabled && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(['youtube', 'tiktok', 'instagram', 'reddit'] as DiscoverPlatformId[]).map(
                      (plat) => {
                        const active = discoverPlatforms.includes(plat);
                        const label =
                          plat === 'youtube'
                            ? 'YouTube'
                            : plat === 'tiktok'
                              ? 'TikTok'
                              : plat === 'instagram'
                                ? 'Instagram'
                                : 'Reddit';
                        return (
                          <button
                            key={plat}
                            type="button"
                            aria-pressed={active}
                            onClick={() => handleToggleDiscoverPlatform(plat)}
                            className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors whitespace-nowrap ${
                              active
                                ? 'border-[#38BDF8]/50 bg-[#38BDF8]/15 text-sky-200'
                                : 'border-[#1E293B] bg-[#0A0D14] text-[#64748B] hover:text-[#CBD5E1]'
                            }`}
                          >
                            <Globe size={10} />
                            {label}
                          </button>
                        );
                      }
                    )}
                  </div>
                )}
              </div>

              {discoverEnabled && (
                <div className="flex flex-wrap items-center gap-2">
                  <form onSubmit={handleAddCustomDiscoverTopic} className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={customTopicInput}
                      onChange={(e) => setCustomTopicInput(e.target.value)}
                      placeholder="Add topic (e.g. Sitcoms, Marvel)..."
                      aria-label="Custom Discovery Topic"
                      className="h-8 w-44 sm:w-52 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-2.5 text-xs text-[#F1F5F9] placeholder:text-[#94A3B8]/60"
                    />
                    <button
                      type="submit"
                      disabled={!customTopicInput.trim()}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-2.5 text-xs font-medium text-[#F1F5F9] hover:border-[#EC4899] disabled:opacity-45 whitespace-nowrap"
                    >
                      <Plus size={12} />
                      Topic
                    </button>
                  </form>
                  <button
                    type="button"
                    disabled={discoverLoading}
                    onClick={() => void loadDiscoveredShorts(true)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-2.5 text-xs font-medium text-[#CBD5E1] hover:border-[#EC4899]/60 hover:text-white disabled:opacity-50 whitespace-nowrap"
                  >
                    <RefreshCw size={12} className={discoverLoading ? 'animate-spin' : ''} />
                    {discoverLoading ? 'Discovering...' : 'Refresh Discover'}
                  </button>
                </div>
              )}
            </div>

            {discoverEnabled && (
              <div className="flex flex-wrap items-center gap-1.5">
                {DISCOVER_TOPIC_PRESETS.map((preset) => {
                  const selected = discoverTopics.some(
                    (t) => t.toLowerCase() === preset.label.toLowerCase()
                  );
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => handleToggleDiscoverTopic(preset.label)}
                      className={`inline-flex h-7 items-center gap-1 rounded-md border px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                        selected
                          ? 'border-[#EC4899]/60 bg-[#EC4899] text-white'
                          : 'border-[#1E293B] bg-[#0A0D14] text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
                {discoverTopics
                  .filter(
                    (t) =>
                      !DISCOVER_TOPIC_PRESETS.some(
                        (p) => p.label.toLowerCase() === t.toLowerCase()
                      )
                  )
                  .map((customTopic) => (
                    <button
                      key={customTopic}
                      type="button"
                      aria-pressed={true}
                      onClick={() => handleToggleDiscoverTopic(customTopic)}
                      title="Click to remove custom discovery topic"
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-[#EC4899]/60 bg-[#EC4899] px-2.5 text-[11px] font-medium text-white whitespace-nowrap"
                    >
                      {customTopic}
                      <X size={11} />
                    </button>
                  ))}
                {discoverWarnings.length > 0 && (
                  <span className="ml-auto text-[11px] text-[#94A3B8]">
                    {discoverWarnings[0]}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {directUrlError && (
        <div
          className={`${
            isMobileFullscreenFeed ? 'hidden lg:flex' : 'flex'
          } items-center justify-between gap-2 rounded-xl border border-red-500/30 bg-red-950/25 px-4 py-2.5 text-xs text-red-200`}
        >
          <span>{directUrlError}</span>
          <button
            type="button"
            onClick={() => setDirectUrlError(null)}
            className="shrink-0 font-medium text-red-300 hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {activeTab === 'shorts' && feedError && (
        <div
          className={`${
            isMobileFullscreenFeed ? 'hidden lg:flex' : 'flex'
          } items-center justify-between gap-2 rounded-xl border border-red-500/30 bg-red-950/25 px-4 py-2.5 text-xs text-red-200`}
        >
          <span>{feedError}</span>
          <button
            type="button"
            onClick={() => setFeedError(null)}
            className="shrink-0 font-medium text-red-300 hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {feedNotice && (
        <div
          className={`${
            isMobileFullscreenFeed ? 'hidden lg:flex' : 'flex'
          } items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-950/20 px-4 py-2.5 text-xs text-emerald-200`}
        >
          <span>{feedNotice}</span>
          <button
            type="button"
            onClick={() => setFeedNotice(null)}
            className="shrink-0 font-medium text-emerald-300 hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {grabNotice && (
        <div
          className={`${
            isMobileFullscreenFeed ? 'hidden lg:flex' : 'flex'
          } items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-950/20 px-4 py-2.5 text-xs text-emerald-200`}
        >
          <span>{grabNotice}</span>
          <button
            type="button"
            onClick={() => setGrabNotice(null)}
            className="shrink-0 font-medium text-emerald-300 hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Organize YouTube Shorts -> Gallery Folder Strip */}
      {(youtubeShortsCount > 0 || organizeNotice) && (
        <div
          className={`${
            isMobileFullscreenFeed ? 'hidden lg:flex' : 'flex'
          } flex-col justify-between gap-3 rounded-xl border border-[#EC4899]/35 bg-[#111622] px-4 py-3 sm:flex-row sm:items-center`}
        >
          <div className="min-w-0 space-y-0.5">
            {youtubeShortsCount > 0 && (
              <p className="text-xs font-medium text-[#F1F5F9]">
                {youtubeShortsCount} Short{youtubeShortsCount > 1 ? 's' : ''} detected inside your
                YouTube folder{' '}
                <span className="text-[#94A3B8]">
                  (filtered out of 16:9 YouTube view and shown here in Shorts).
                </span>
              </p>
            )}
            {organizeNotice && <p className="text-xs text-emerald-300">{organizeNotice}</p>}
          </div>
          {youtubeShortsCount > 0 && (
            <div className="flex shrink-0 items-center gap-2">
              {hasGalleryDir && onOrganizeToGallery ? (
                <button
                  type="button"
                  disabled={isOrganizing}
                  onClick={onOrganizeToGallery}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#EC4899] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#DB2777] disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw size={13} className={isOrganizing ? 'animate-spin' : ''} />
                  {isOrganizing
                    ? 'Moving Shorts...'
                    : `Move ${youtubeShortsCount} Short${youtubeShortsCount > 1 ? 's' : ''} → Gallery`}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onGoToSettings}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#EC4899]/50 bg-[#EC4899]/15 px-3.5 py-1.5 text-xs font-semibold text-pink-200 hover:bg-[#EC4899]/25 whitespace-nowrap"
                >
                  <Settings size={13} />
                  Set Gallery Folder
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* ========================================================================
          TAB 1: SHORTS FEED (UNIFIED LOCAL + ONLINE YOUTUBE SHORTS)
         ======================================================================== */}
      {activeTab === 'shorts' && (
        <div className={isMobileFullscreenFeed ? 'space-y-0 lg:space-y-4' : 'space-y-4'}>
          {activeFilterCreator && (
            <div
              className={`${
                isMobileFullscreenFeed ? 'hidden lg:flex' : 'flex'
              } flex-wrap items-center justify-between gap-2 rounded-xl border border-[#EC4899]/40 bg-[#111622] px-4 py-2.5 text-xs`}
            >
              <span className="text-[#F1F5F9]">
                Filtering Shorts by creator{' '}
                <strong className="text-[#EC4899]">{activeFilterCreator.handle}</strong> (
                {filteredShorts.length} clips)
              </span>
              <button
                type="button"
                onClick={() => setCreatorFilterKey(null)}
                className="inline-flex items-center gap-1 rounded-md border border-[#1E293B] bg-[#0A0D14] px-2.5 py-1 text-xs text-[#CBD5E1] hover:text-white"
              >
                <X size={12} />
                Show All Creators
              </button>
            </div>
          )}

          {filteredShorts.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-[#1E293B] bg-[#111622] px-6 py-16 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#EC4899]/15 text-[#EC4899]">
                <Smartphone size={24} />
              </div>
              <h2 className="font-display mt-4 text-lg font-semibold text-[#F1F5F9]">
                {discoverLoading
                  ? 'Loading Online Shorts Mix...'
                  : unifiedShorts.length > 0
                    ? 'No Shorts match this filter'
                    : 'Shorts Feed Ready'}
              </h2>
              <p className="mt-2 max-w-lg text-sm text-[#94A3B8]">
                {discoverLoading
                  ? 'Fetching random online YouTube Shorts, TikToks, and Reels for autoplay...'
                  : hasGalleryDir
                    ? 'Turn on Online Mix for automatic random YouTube/TikTok/Reels discovery, sync creators above, or drop vertical videos into your Gallery folder.'
                    : 'Turn on Online Mix to stream random Shorts immediately online, or configure your local Gallery / Shorts folder in Dashboard & Settings.'}
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  disabled={discoverLoading}
                  onClick={() => {
                    setDiscoverEnabled(true);
                    setSourceFilter('all');
                    setPlatformFilter('all');
                    setCreatorFilterKey(null);
                    setShortsSearch('');
                    void loadDiscoveredShorts(true);
                  }}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#EC4899] px-4 py-2 text-xs font-semibold text-white hover:bg-[#DB2777] disabled:opacity-50"
                >
                  <RefreshCw size={15} className={discoverLoading ? 'animate-spin' : ''} />
                  {discoverLoading ? 'Loading Online Mix...' : 'Load Random Online Mix'}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('channels')}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-4 py-2 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D]"
                >
                  <Users size={15} />
                  Feeds &amp; Channels
                </button>
                <button
                  type="button"
                  onClick={onGoToSettings}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-4 py-2 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D]"
                >
                  <Settings size={15} />
                  Set Gallery Folder
                </button>
              </div>
            </div>
          ) : shortsLayout === 'feed' ? (
            /* Vertical 9:16 TikTok / YouTube Shorts Snap Player (Edge-to-Edge Fullscreen on Mobile) */
            <div className="fixed inset-x-0 top-0 bottom-[calc(3.75rem+env(safe-area-inset-bottom,0px))] z-[35] bg-black lg:static lg:inset-auto lg:z-auto lg:flex lg:justify-center lg:bg-transparent">
              {/* Floating Mobile Top Bar & Controls Sheet */}
              <div className="pointer-events-none absolute inset-x-0 top-0 z-30 bg-gradient-to-b from-black/85 via-black/45 to-transparent px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-4 lg:hidden">
                <div className="pointer-events-auto flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1 rounded-lg border border-white/15 bg-black/55 p-0.5 backdrop-blur-md">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('shorts');
                        setMobileControlsOpen(false);
                      }}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-md bg-[#EC4899] px-2.5 py-1 text-[11px] font-semibold text-white"
                    >
                      Shorts
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('channels');
                        setSelectedCreatorKey(null);
                        setMobileControlsOpen(false);
                      }}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] hover:text-white"
                    >
                      Channels
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('photos');
                        setMobileControlsOpen(false);
                      }}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] hover:text-white"
                    >
                      Photos
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setMobileControlsOpen((o) => !o)}
                      aria-label="Shorts Filters & Controls"
                      aria-expanded={mobileControlsOpen}
                      className={`inline-flex h-9 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold backdrop-blur-md transition-colors ${
                        mobileControlsOpen ||
                        sourceFilter !== 'all' ||
                        platformFilter !== 'all' ||
                        aspectFilter !== 'all' ||
                        shortsSearch.trim() ||
                        activeFilterCreator
                          ? 'border-[#EC4899]/70 bg-[#EC4899] text-white'
                          : 'border-white/15 bg-black/55 text-white hover:bg-black/80'
                      }`}
                    >
                      <SlidersHorizontal size={14} />
                      <span>Feed</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileControlsOpen(false);
                        setShortsLayout('grid');
                      }}
                      aria-label="Switch to Grid View"
                      className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 bg-black/55 text-white backdrop-blur-md hover:bg-black/80"
                    >
                      <Grid size={15} />
                    </button>
                  </div>
                </div>

                {(directUrlError || feedError || feedNotice || grabNotice || activeFilterCreator) && (
                  <div className="pointer-events-auto mt-2 space-y-1.5">
                    {activeFilterCreator && (
                      <div className="flex items-center justify-between gap-2 rounded-lg border border-[#EC4899]/50 bg-black/80 px-3 py-1.5 text-[11px] text-white backdrop-blur-md">
                        <span className="truncate">
                          Creator: <strong className="text-[#EC4899]">{activeFilterCreator.handle}</strong>
                        </span>
                        <button
                          type="button"
                          onClick={() => setCreatorFilterKey(null)}
                          className="shrink-0 font-semibold text-pink-200 hover:text-white"
                        >
                          Show All
                        </button>
                      </div>
                    )}
                    {(directUrlError || feedError) && (
                      <div className="flex items-center justify-between gap-2 rounded-lg border border-red-500/40 bg-red-950/90 px-3 py-1.5 text-[11px] text-red-100 backdrop-blur-md">
                        <span className="truncate">{directUrlError || feedError}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setDirectUrlError(null);
                            setFeedError(null);
                          }}
                          className="shrink-0 font-semibold text-red-200"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}
                    {(feedNotice || grabNotice) && (
                      <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/40 bg-emerald-950/90 px-3 py-1.5 text-[11px] text-emerald-100 backdrop-blur-md">
                        <span className="truncate">{grabNotice || feedNotice}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setFeedNotice(null);
                            setGrabNotice(null);
                          }}
                          className="shrink-0 font-semibold text-emerald-200"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {mobileControlsOpen && (
                  <div className="pointer-events-auto mt-2 max-h-[66dvh] space-y-3 overflow-y-auto rounded-2xl border border-[#1E293B] bg-[#0B0F17]/95 p-3 shadow-2xl backdrop-blur-xl">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#F1F5F9]">
                        Feed Mix &amp; Sources
                      </span>
                      <button
                        type="button"
                        onClick={() => setMobileControlsOpen(false)}
                        aria-label="Close Feed Controls"
                        className="flex h-7 w-7 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white"
                      >
                        <X size={14} />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setFeedOrderMode('random');
                          setViewedSnapshot({ ...viewedAtMap });
                          setLikedSnapshot([...likedIds]);
                          setFeedSeed((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0);
                          setActiveIndex(0);
                          feedContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className={`inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium ${
                          feedOrderMode === 'random'
                            ? 'bg-[#EC4899] text-white'
                            : 'border border-[#1E293B] bg-[#111622] text-[#94A3B8]'
                        }`}
                      >
                        <Shuffle size={12} />
                        Random
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setFeedOrderMode('algorithm');
                          setViewedSnapshot({ ...viewedAtMap });
                          setLikedSnapshot([...likedIds]);
                          setActiveIndex(0);
                          feedContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className={`inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium ${
                          feedOrderMode === 'algorithm'
                            ? 'bg-[#EC4899] text-white'
                            : 'border border-[#1E293B] bg-[#111622] text-[#94A3B8]'
                        }`}
                      >
                        <Sparkles size={12} />
                        For You
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setFeedOrderMode('latest');
                          setActiveIndex(0);
                          feedContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className={`inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium ${
                          feedOrderMode === 'latest'
                            ? 'bg-[#1E293B] text-white'
                            : 'border border-[#1E293B] bg-[#111622] text-[#94A3B8]'
                        }`}
                      >
                        Latest
                      </button>
                      <button
                        type="button"
                        disabled={discoverLoading}
                        onClick={() => {
                          setFeedSeed((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0);
                          setViewedSnapshot({ ...viewedAtMap });
                          setLikedSnapshot([...likedIds]);
                          setActiveIndex(0);
                          feedContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                          if (discoverEnabled) void loadDiscoveredShorts(true);
                        }}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs font-medium text-[#CBD5E1]"
                      >
                        <RefreshCw size={12} className={discoverLoading ? 'animate-spin' : ''} />
                        New Mix
                      </button>
                      <button
                        type="button"
                        onClick={() => setAutoAdvance((a) => !a)}
                        className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium ${
                          autoAdvance
                            ? 'border-[#EC4899]/60 bg-[#EC4899]/20 text-pink-200'
                            : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1]'
                        }`}
                      >
                        {autoAdvance ? <FastForward size={12} /> : <Repeat size={12} />}
                        {autoAdvance ? 'Auto-Next' : 'Loop'}
                      </button>
                      <button
                        type="button"
                        onClick={cyclePlaybackRate}
                        className="inline-flex h-8 items-center rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 font-mono-data text-xs font-semibold text-white"
                      >
                        {playbackRate}x
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <select
                        aria-label="Mobile Source Filter"
                        value={sourceFilter}
                        onChange={(e) => {
                          setSourceFilter(e.target.value as ShortsSourceFilter);
                          setActiveIndex(0);
                        }}
                        className="h-9 rounded-lg border border-[#1E293B] bg-[#111622] px-2 text-xs text-[#F1F5F9]"
                      >
                        <option value="all">All Sources ({unifiedShorts.length})</option>
                        <option value="discover">Unlisted ({discoveredCount})</option>
                        <option value="online">Subscribed ({subscribedOnlineCount})</option>
                        <option value="local">Local ({shortsVideos.length})</option>
                        <option value="liked">Liked ({likedIds.length})</option>
                      </select>
                      <select
                        aria-label="Mobile Platform Filter"
                        value={platformFilter}
                        onChange={(e) =>
                          setPlatformFilter(
                            e.target.value as
                              | 'all'
                              | 'youtube'
                              | 'tiktok'
                              | 'instagram'
                              | 'reddit'
                              | 'vimeo'
                              | 'rss'
                              | 'local'
                          )
                        }
                        className="h-9 rounded-lg border border-[#1E293B] bg-[#111622] px-2 text-xs text-[#F1F5F9]"
                      >
                        <option value="all">All Platforms</option>
                        <option value="youtube">YouTube Shorts</option>
                        <option value="tiktok">TikTok</option>
                        <option value="instagram">Reels</option>
                        <option value="reddit">Reddit Video</option>
                        <option value="vimeo">Vimeo</option>
                        <option value="rss">RSS Video</option>
                        <option value="local">Local Clips</option>
                      </select>
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="search"
                        value={shortsSearch}
                        onChange={(e) => setShortsSearch(e.target.value)}
                        placeholder="Search clips or creators..."
                        className="h-9 min-w-0 flex-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs text-[#F1F5F9] placeholder:text-[#94A3B8]/60"
                      />
                      {onRefresh && (
                        <button
                          type="button"
                          disabled={isRefreshing}
                          onClick={onRefresh}
                          className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs text-[#F1F5F9]"
                        >
                          <RefreshCw size={12} className={isRefreshing ? 'animate-spin' : ''} />
                          Sync
                        </button>
                      )}
                    </div>

                    <form
                      onSubmit={(e) => void handleWatchDirectShortUrl(e)}
                      className="flex items-center gap-2"
                    >
                      <input
                        type="url"
                        value={directUrlInput}
                        onChange={(e) => setDirectUrlInput(e.target.value)}
                        placeholder="Paste Short, TikTok, or Reel URL..."
                        className="h-9 min-w-0 flex-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs text-[#F1F5F9] placeholder:text-[#94A3B8]/60"
                      />
                      <button
                        type="submit"
                        disabled={resolvingDirectUrl || !directUrlInput.trim()}
                        className="inline-flex h-9 items-center gap-1 rounded-lg bg-[#EC4899] px-3 text-xs font-semibold text-white disabled:opacity-50"
                      >
                        <Play size={12} />
                        Watch
                      </button>
                    </form>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void handleAddFeed(feedQuery, feedPlatform, { stayInShorts: true });
                      }}
                      className="flex items-center gap-2"
                    >
                      <input
                        type="text"
                        value={feedQuery}
                        onChange={(e) => setFeedQuery(e.target.value)}
                        placeholder="Add @creator, #tag, or URL..."
                        className="h-9 min-w-0 flex-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs text-[#F1F5F9] placeholder:text-[#94A3B8]/60"
                      />
                      <button
                        type="submit"
                        disabled={addingFeed || !feedQuery.trim()}
                        className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs font-semibold text-white disabled:opacity-50"
                      >
                        <Plus size={12} />
                        Add
                      </button>
                    </form>

                    <div className="space-y-2 border-t border-[#1E293B] pt-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setDiscoverEnabled((prev) => !prev)}
                          className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-semibold ${
                            discoverEnabled
                              ? 'border-[#EC4899]/60 bg-[#EC4899]/20 text-pink-200'
                              : 'border-[#1E293B] bg-[#0A0D14] text-[#94A3B8]'
                          }`}
                        >
                          <Compass size={12} />
                          Discover Unlisted: {discoverEnabled ? 'On' : 'Off'}
                        </button>
                        {discoverEnabled && (
                          <div className="flex flex-wrap items-center gap-1">
                            {(['youtube', 'tiktok', 'instagram', 'reddit'] as DiscoverPlatformId[]).map(
                              (plat) => (
                                <button
                                  key={plat}
                                  type="button"
                                  onClick={() => handleToggleDiscoverPlatform(plat)}
                                  className={`rounded-md border px-2 py-0.5 text-[10px] font-medium capitalize ${
                                    discoverPlatforms.includes(plat)
                                      ? 'border-[#38BDF8]/50 bg-[#38BDF8]/15 text-sky-200'
                                      : 'border-[#1E293B] bg-[#0A0D14] text-[#64748B]'
                                  }`}
                                >
                                  {plat}
                                </button>
                              )
                            )}
                          </div>
                        )}
                      </div>
                      {discoverEnabled && (
                        <div className="flex flex-wrap gap-1">
                          {DISCOVER_TOPIC_PRESETS.map((preset) => {
                            const selected = discoverTopics.some(
                              (t) => t.toLowerCase() === preset.label.toLowerCase()
                            );
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                onClick={() => handleToggleDiscoverTopic(preset.label)}
                                className={`rounded-md border px-2 py-0.5 text-[10px] font-medium ${
                                  selected
                                    ? 'border-[#EC4899]/60 bg-[#EC4899] text-white'
                                    : 'border-[#1E293B] bg-[#0A0D14] text-[#94A3B8]'
                                }`}
                              >
                                {preset.label}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div
                ref={feedContainerRef}
                onScroll={() => {
                  const el = feedContainerRef.current;
                  if (!el || el.clientHeight <= 0) return;
                  if (scrollSyncTimerRef.current) {
                    window.clearTimeout(scrollSyncTimerRef.current);
                  }
                  scrollSyncTimerRef.current = window.setTimeout(() => {
                    if (Date.now() < programmaticScrollUntilRef.current) return;
                    const container = feedContainerRef.current;
                    if (!container || container.clientHeight <= 0) return;
                    const nextIdx = Math.max(
                      0,
                      Math.min(
                        filteredShorts.length - 1,
                        Math.round(container.scrollTop / container.clientHeight)
                      )
                    );
                    if (nextIdx !== activeIndexRef.current) {
                      if (ytAutoSkipTimerRef.current) {
                        window.clearTimeout(ytAutoSkipTimerRef.current);
                        ytAutoSkipTimerRef.current = null;
                      }
                      if (ytUnmuteTimerRef.current) {
                        window.clearTimeout(ytUnmuteTimerRef.current);
                        ytUnmuteTimerRef.current = null;
                      }
                      ytHandshakeTimersRef.current.forEach((id) => window.clearTimeout(id));
                      ytHandshakeTimersRef.current = [];
                      ytWidgetReadyRef.current = false;
                      const targetEntry = filteredShorts[nextIdx];
                      const willUseMobileYtIframe = Boolean(
                        isMobileAutoplayRestricted &&
                          targetEntry?.kind === 'online' &&
                          targetEntry.ytId &&
                          !(
                            targetEntry.short.streamUrl ||
                            resolvedMediaMapRef.current[targetEntry.uid]?.streamUrl
                          )
                      );
                      setActiveIndex(nextIdx);
                      setPausedByTap(false);
                      setAutoplayMuted(willUseMobileYtIframe && !mutedRef.current);
                      setYtPlayingUid(null);
                      ytAutoUnmuteTriedRef.current = null;
                    }
                  }, 75);
                }}
                className="h-full w-full snap-y snap-mandatory overflow-y-auto overscroll-y-contain touch-pan-y bg-[#05070B] no-scrollbar lg:h-[calc(100dvh-14.5rem)] lg:min-h-[520px] lg:max-w-2xl lg:rounded-2xl lg:border lg:border-[#1E293B]"
              >
                {filteredShorts.map((entry, idx) => {
                  const isActive = idx === activeIndex;
                  if (Math.abs(idx - activeIndex) > 2) {
                    return (
                      <div
                        key={entry.uid}
                        data-index={idx}
                        ref={(el) => {
                          slideRefs.current[idx] = el;
                        }}
                        className="h-full w-full snap-start shrink-0"
                      />
                    );
                  }
                  const isLiked = likedSet.has(entry.uid);
                  const creator = entry.creator;
                  const badge = getPlatformBadge(creator);
                  const avatarUrl = entry.avatarUrl || resolveCreatorAvatar(creator);

                  if (entry.kind === 'online') {
                    const ytId = entry.ytId;
                    const grabKey = entry.short.videoId || entry.short.url;
                    const isGrabbing = Boolean(grabbingIdMap[grabKey]);
                    const isGrabbed = Boolean(grabbedMap[grabKey]);
                    const resolvedMedia = resolvedMediaMap[entry.uid];
                    const effectiveStreamUrl = entry.short.streamUrl || resolvedMedia?.streamUrl;
                    const effectiveEmbedUrl = entry.short.embedUrl || resolvedMedia?.embedUrl;
                    const effectiveThumbUrl = entry.short.thumbnailUrl || resolvedMedia?.thumbnailUrl;
                    const canPlayNativeStream = Boolean(effectiveStreamUrl && !streamFailedMap[entry.uid]);
                    const isYtPlayingThis = ytPlayingUid === entry.uid;
                    const isYtUnavailable = Boolean(
                      ytUnavailableMap[entry.uid] ||
                        (entry.short.embedDisabled && !canPlayNativeStream)
                    );
                    const useNativeOverYt = Boolean(
                      canPlayNativeStream && (!ytId || !isYtPlayingThis)
                    );
                    const isAutoResolving =
                      isActive && !ytId && !canPlayNativeStream && !effectiveEmbedUrl && !resolvedMedia?.resolved;

                    return (
                      <div
                        key={entry.uid}
                        data-index={idx}
                        ref={(el) => {
                          slideRefs.current[idx] = el;
                        }}
                        className="relative flex h-full w-full snap-start items-center justify-center p-0 lg:p-4"
                      >
                        <div className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-none border-0 bg-black lg:aspect-[9/16] lg:max-h-full lg:w-auto lg:max-w-full lg:rounded-2xl lg:border lg:border-[#1E293B] lg:shadow-2xl">
                          {isActive && useNativeOverYt ? (
                            <>
                              <video
                                ref={(el) => {
                                  videoRefs.current[idx] = el;
                                }}
                                src={effectiveStreamUrl}
                                poster={effectiveThumbUrl}
                                autoPlay
                                playsInline
                                preload="auto"
                                loop={!autoAdvance}
                                muted={effectiveMuted}
                                onLoadedMetadata={(e) => tryAutoplayVideo(e.currentTarget, idx)}
                                onCanPlay={(e) => tryAutoplayVideo(e.currentTarget, idx)}
                                onLoadedData={(e) => tryAutoplayVideo(e.currentTarget, idx)}
                                onError={() => {
                                  setStreamFailedMap((prev) => ({ ...prev, [entry.uid]: true }));
                                  if (ytId && isYtUnavailable && autoAdvance && idx < filteredShorts.length - 1) {
                                    scrollToSlide(idx + 1);
                                  }
                                }}
                                onEnded={() => {
                                  if (autoAdvance && idx < filteredShorts.length - 1) {
                                    scrollToSlide(idx + 1);
                                  }
                                }}
                                onClick={() => {
                                  const v = videoRefs.current[idx];
                                  if (!v) return;
                                  if (v.paused) {
                                    setPausedByTap(false);
                                    v.play().catch(() => {});
                                  } else {
                                    setPausedByTap(true);
                                    v.pause();
                                  }
                                }}
                                className="h-full w-full cursor-pointer object-cover"
                              />
                              {pausedByTap && (
                                <button
                                  type="button"
                                  aria-label="Resume Short"
                                  onClick={() => {
                                    setPausedByTap(false);
                                    videoRefs.current[idx]?.play().catch(() => {});
                                  }}
                                  className="absolute inset-0 z-10 flex items-center justify-center bg-black/25 text-white"
                                >
                                  <div className="flex h-14 w-14 items-center justify-center rounded-full bg-black/65 backdrop-blur-md">
                                    <Play size={26} fill="currentColor" />
                                  </div>
                                </button>
                              )}
                            </>
                          ) : isActive && ytId && isYtUnavailable ? (
                            <div className="relative flex h-full w-full flex-col items-center justify-center overflow-hidden bg-[#090D16] p-6 text-center">
                              {effectiveThumbUrl && (
                                <img
                                  src={effectiveThumbUrl}
                                  alt={entry.title}
                                  referrerPolicy="no-referrer"
                                  className="absolute inset-0 h-full w-full scale-105 object-cover opacity-25 blur-lg"
                                />
                              )}
                              <div className="relative z-10 flex max-w-xs flex-col items-center gap-3 rounded-2xl border border-white/15 bg-black/75 p-5 text-white backdrop-blur-md">
                                <Film size={28} className="text-[#EC4899]" />
                                <p className="font-display text-sm font-semibold">
                                  Creator disabled external embed playback
                                </p>
                                <p className="text-xs text-[#CBD5E1]">
                                  This YouTube Short restricts in-app embeds. Watch directly on YouTube or skip ahead.
                                </p>
                                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                                  <a
                                    href={entry.short.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#EC4899] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#DB2777]"
                                  >
                                    <ExternalLink size={13} />
                                    Watch on YouTube
                                  </a>
                                  {idx < filteredShorts.length - 1 && (
                                    <button
                                      type="button"
                                      onClick={() => scrollToSlide(idx + 1)}
                                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-white/20 bg-white/10 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-white/20"
                                    >
                                      Skip Next
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          ) : isActive && ytId ? (
                            <>
                              <iframe
                                ref={ytIframeRef}
                                key={ytId}
                                src={buildYouTubeEmbedUrl(ytId, autoAdvance, ytInitialMute)}
                                onLoad={() => handleYtIframeLoad(ytId)}
                                title={entry.title}
                                referrerPolicy="strict-origin-when-cross-origin"
                                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen; web-share"
                                allowFullScreen
                                className="h-full w-full border-0"
                              />
                              {/* While playing on mobile, full-surface touch-pan-y enables fluid vertical swipe + tap-to-pause; while unstarted, keep center tappable and edge rails swipeable */}
                              {isYtPlayingThis ? (
                                <div
                                  role="button"
                                  tabIndex={-1}
                                  aria-label={pausedByTap ? 'Resume Short' : 'Pause Short'}
                                  onClick={() => setPausedByTap((p) => !p)}
                                  className="absolute inset-0 z-10 touch-pan-y lg:hidden"
                                />
                              ) : (
                                <>
                                  <div className="pointer-events-auto absolute inset-y-24 left-0 z-10 w-10 touch-pan-y lg:hidden" />
                                  <div className="pointer-events-auto absolute inset-y-24 right-16 z-10 w-10 touch-pan-y lg:hidden" />
                                </>
                              )}
                              {pausedByTap && (
                                <button
                                  type="button"
                                  aria-label="Resume Short"
                                  onClick={() => setPausedByTap(false)}
                                  className="absolute inset-0 z-10 flex items-center justify-center bg-black/25 text-white lg:hidden"
                                >
                                  <div className="flex h-14 w-14 items-center justify-center rounded-full bg-black/65 backdrop-blur-md">
                                    <Play size={26} fill="currentColor" />
                                  </div>
                                </button>
                              )}
                            </>
                          ) : isActive && effectiveEmbedUrl ? (
                            <>
                              <iframe
                                key={`${entry.uid}_embed`}
                                src={buildAutoplayEmbedUrl(effectiveEmbedUrl, effectiveMuted)}
                                title={entry.title}
                                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                                allowFullScreen
                                className="h-full w-full border-0 bg-black"
                              />
                              {/* Side swipe margins on mobile so vertical touch-scroll works reliably around cross-origin social embeds */}
                              <div className="pointer-events-auto absolute inset-y-24 left-0 z-10 w-6 touch-pan-y lg:hidden" />
                              <div className="pointer-events-auto absolute inset-y-24 right-14 z-10 w-6 touch-pan-y lg:hidden" />
                            </>
                          ) : (
                            <div className="relative h-full w-full">
                              {effectiveThumbUrl ? (
                                <img
                                  src={effectiveThumbUrl}
                                  alt={entry.title}
                                  referrerPolicy="no-referrer"
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center bg-[#090D16] text-[#94A3B8]">
                                  <Film size={32} />
                                </div>
                              )}
                              {isAutoResolving ? (
                                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/35 text-white">
                                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-black/70 backdrop-blur-md">
                                    <RefreshCw size={20} className="animate-spin text-[#EC4899]" />
                                  </div>
                                  <span className="rounded-lg bg-black/70 px-2.5 py-1 text-[11px] font-medium text-[#E2E8F0]">
                                    Starting autoplay...
                                  </span>
                                </div>
                              ) : isActive ? (
                                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/35 p-4 text-center text-white">
                                  <a
                                    href={entry.short.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#EC4899] px-4 py-2 text-xs font-semibold text-white hover:bg-[#DB2777]"
                                  >
                                    <ExternalLink size={14} />
                                    Open Clip
                                  </a>
                                </div>
                              ) : null}
                            </div>
                          )}

                          {isActive && effectiveMuted && !isYtUnavailable && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                unmuteShorts();
                              }}
                              className="absolute top-[calc(max(0.75rem,env(safe-area-inset-top))+3.5rem)] left-3 z-20 inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-white/20 bg-black/75 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur-md hover:bg-black/90 lg:top-3"
                            >
                              <VolumeX size={14} />
                              Tap for Sound
                            </button>
                          )}

                          {/* Bottom Attribution Gradient (compact when active iframe plays so YT controls stay unobstructed) */}
                          <div className="pointer-events-none absolute right-0 bottom-0 left-0 z-20 bg-gradient-to-t from-black/95 via-black/55 to-transparent p-3.5 pr-16 sm:p-4 sm:pr-16">
                            <div className="mb-1.5 flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handlePinpointCreator(creator);
                                }}
                                className="pointer-events-auto group/ch inline-flex min-h-[44px] max-w-full items-center gap-2 rounded-xl pr-2 text-left transition-colors hover:bg-white/10"
                              >
                                {avatarUrl ? (
                                  <img
                                    src={avatarUrl}
                                    alt={creator.name}
                                    referrerPolicy="no-referrer"
                                    className="h-8 w-8 sm:h-9 sm:w-9 shrink-0 rounded-full border border-white/25 object-cover"
                                  />
                                ) : (
                                  <div className="flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-full border border-white/25 bg-[#EF4444]/85 font-display text-xs font-bold text-white">
                                    {creator.name.charAt(0).toUpperCase()}
                                  </div>
                                )}
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="truncate font-display text-xs sm:text-sm font-bold text-white group-hover/ch:text-[#38BDF8]">
                                      {creator.name}
                                    </span>
                                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${badge.cls}`}>
                                      {badge.label}
                                    </span>
                                    {entry.isDiscovered && (
                                      <span className="rounded border border-sky-400/40 bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-sky-200">
                                        Unlisted
                                      </span>
                                    )}
                                  </div>
                                  <p className="truncate font-mono-data text-[10px] sm:text-[11px] text-[#CBD5E1] group-hover/ch:underline">
                                    {creator.handle} ·{' '}
                                    {creator.platform === 'youtube' ? 'View Channel →' : 'View Creator →'}
                                  </p>
                                </div>
                              </button>

                              {entry.isDiscovered && (
                                <div className="pointer-events-auto flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={Boolean(
                                      followingCreatorKeyMap[
                                        normalizeCreatorIdentifier(
                                          creator.handle || creator.name || creator.channelId
                                        )
                                      ]
                                    )}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void handleFollowDiscoveredCreator(creator);
                                    }}
                                    className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-[#EC4899] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#DB2777] disabled:opacity-50"
                                  >
                                    <UserPlus size={12} />
                                    Follow
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleHideDiscoveredCreator(creator, entry.uid);
                                    }}
                                    title="Hide this creator from Unlisted Discovery"
                                    aria-label={`Hide creator ${creator.name}`}
                                    className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-white/20 bg-black/70 px-2 py-1 text-[11px] font-medium text-[#CBD5E1] hover:bg-black/90 hover:text-white"
                                  >
                                    <EyeOff size={12} />
                                    Hide
                                  </button>
                                </div>
                              )}
                            </div>

                            <p className="line-clamp-2 font-display text-xs sm:text-sm font-semibold text-white drop-shadow">
                              {entry.title}
                            </p>
                            <p className="mt-0.5 truncate font-mono-data text-[10px] sm:text-[11px] text-[#CBD5E1]">
                              {idx + 1}/{filteredShorts.length}
                              {entry.short.viewsText ? ` · ${entry.short.viewsText}` : ''} · Streamed Online
                            </p>
                          </div>

                          {/* Right Action Rail (>= 44x44px touch targets) */}
                          <div className="absolute right-2 bottom-4 z-20 flex flex-col items-center gap-2 sm:right-2.5 sm:gap-2.5">
                            <button
                              type="button"
                              onClick={toggleMuted}
                              aria-label={effectiveMuted ? 'Unmute' : 'Mute'}
                              className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/65 text-white backdrop-blur-md hover:bg-black/85"
                            >
                              {effectiveMuted ? <VolumeX size={18} /> : <Volume2 size={18} />}
                            </button>

                            <button
                              type="button"
                              onClick={() => toggleLikeShort(entry.uid)}
                              aria-label={isLiked ? 'Unlike Short' : 'Like Short'}
                              className={`flex h-11 w-11 items-center justify-center rounded-full border backdrop-blur-md transition-colors ${
                                isLiked
                                  ? 'border-[#EC4899]/70 bg-[#EC4899] text-white'
                                  : 'border-white/15 bg-black/65 text-white hover:bg-black/85'
                              }`}
                            >
                              <Heart size={17} fill={isLiked ? 'currentColor' : 'none'} />
                            </button>

                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => scrollToSlide(idx - 1)}
                              aria-label="Previous Short"
                              className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/65 text-white backdrop-blur-md hover:bg-black/85 disabled:opacity-35"
                            >
                              <ArrowUp size={18} />
                            </button>

                            <button
                              type="button"
                              disabled={idx >= filteredShorts.length - 1}
                              onClick={() => scrollToSlide(idx + 1)}
                              aria-label="Next Short"
                              className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/65 text-white backdrop-blur-md hover:bg-black/85 disabled:opacity-35"
                            >
                              <ArrowDown size={18} />
                            </button>

                            <button
                              type="button"
                              disabled={isGrabbing}
                              onClick={() =>
                                void handleGrabShortInPlace(entry.short.url, grabKey, entry.title)
                              }
                              aria-label="Grab Short to Gallery"
                              title="Grab Short directly to Gallery folder"
                              className={`flex h-11 w-11 items-center justify-center rounded-full border backdrop-blur-md ${
                                isGrabbed
                                  ? 'border-emerald-400/70 bg-emerald-600/85 text-white'
                                  : 'border-white/15 bg-black/65 text-white hover:bg-[#2563EB]'
                              }`}
                            >
                              {isGrabbed ? <Check size={17} /> : <DownloadCloud size={17} />}
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                setActiveOnlineShort({
                                  video: entry.short,
                                  creatorName: creator.name,
                                  creatorHandle: creator.handle,
                                })
                              }
                              aria-label="Open Theater Preview"
                              title="Expanded Online Player"
                              className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/65 text-white backdrop-blur-md hover:bg-black/85"
                            >
                              <Maximize2 size={17} />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  }

                  const item = entry.item;
                  const cleanTitle = entry.title;

                  return (
                    <div
                      key={entry.uid}
                      data-index={idx}
                      ref={(el) => {
                        slideRefs.current[idx] = el;
                      }}
                      className="relative flex h-full w-full snap-start items-center justify-center p-0 lg:p-4"
                    >
                      <div className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-none border-0 bg-black lg:aspect-[9/16] lg:max-h-full lg:w-auto lg:max-w-full lg:rounded-2xl lg:border lg:border-[#1E293B] lg:shadow-2xl">
                        <video
                          ref={(el) => {
                            videoRefs.current[idx] = el;
                          }}
                          src={Math.abs(idx - activeIndex) <= 1 ? item.streamUrl : undefined}
                          poster={item.thumbUrl || item.artworkUrl}
                          autoPlay={isActive && !pausedByTap}
                          playsInline
                          loop={!autoAdvance}
                          onLoadedMetadata={(e) => tryAutoplayVideo(e.currentTarget, idx)}
                          onCanPlay={(e) => tryAutoplayVideo(e.currentTarget, idx)}
                          onLoadedData={(e) => tryAutoplayVideo(e.currentTarget, idx)}
                          onEnded={() => {
                            if (autoAdvance && idx < filteredShorts.length - 1) {
                              scrollToSlide(idx + 1);
                            }
                          }}
                          muted={effectiveMuted}
                          preload={Math.abs(idx - activeIndex) <= 1 ? 'auto' : 'metadata'}
                          onClick={() => {
                            const v = videoRefs.current[idx];
                            if (!v) return;
                            if (v.paused) {
                              setPausedByTap(false);
                              v.play().catch(() => {});
                            } else {
                              setPausedByTap(true);
                              v.pause();
                            }
                          }}
                          className="h-full w-full cursor-pointer object-cover"
                        />

                        {isActive && effectiveMuted && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              unmuteShorts();
                            }}
                            className="absolute top-[calc(max(0.75rem,env(safe-area-inset-top))+3.5rem)] left-3 z-20 inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-white/20 bg-black/75 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur-md hover:bg-black/90 lg:top-3"
                          >
                            <VolumeX size={14} />
                            Tap for Sound
                          </button>
                        )}

                        {isActive && pausedByTap && (
                          <button
                            type="button"
                            aria-label="Resume Short"
                            onClick={() => {
                              setPausedByTap(false);
                              videoRefs.current[idx]?.play().catch(() => {});
                            }}
                            className="absolute inset-0 z-10 flex items-center justify-center bg-black/25 text-white"
                          >
                            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-black/65 backdrop-blur-md">
                              <Play size={26} fill="currentColor" />
                            </div>
                          </button>
                        )}

                        {/* Bottom Gradient + Pinpoint Clickable Creator Channel Link */}
                        <div className="pointer-events-none absolute right-0 bottom-0 left-0 z-20 bg-gradient-to-t from-black/95 via-black/55 to-transparent p-3.5 pr-16 sm:p-4 sm:pr-16">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handlePinpointCreator(creator);
                            }}
                            title={
                              creator.platform === 'youtube'
                                ? `Open ${creator.name} on YouTube tab`
                                : `Open ${creator.handle} feed`
                            }
                            className="pointer-events-auto group/ch mb-1.5 inline-flex min-h-[44px] max-w-full items-center gap-2 rounded-xl pr-2 text-left transition-colors hover:bg-white/10"
                          >
                            {avatarUrl ? (
                              <img
                                src={avatarUrl}
                                alt={creator.name}
                                referrerPolicy="no-referrer"
                                className="h-8 w-8 sm:h-9 sm:w-9 shrink-0 rounded-full border border-white/25 object-cover"
                              />
                            ) : (
                              <div className="flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-full border border-white/25 bg-[#EC4899]/80 font-display text-xs font-bold text-white">
                                {creator.name.charAt(0).toUpperCase()}
                              </div>
                            )}
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate font-display text-xs sm:text-sm font-bold text-white group-hover/ch:text-[#38BDF8]">
                                  {creator.name}
                                </span>
                                <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${badge.cls}`}>
                                  {badge.label}
                                </span>
                              </div>
                              <p className="truncate font-mono-data text-[10px] sm:text-[11px] text-[#CBD5E1] group-hover/ch:underline">
                                {creator.handle} ·{' '}
                                {creator.platform === 'youtube' ? 'View Channel →' : 'View Creator →'}
                              </p>
                            </div>
                          </button>

                          <p className="line-clamp-2 font-display text-xs sm:text-sm font-semibold text-white drop-shadow">
                            {cleanTitle}
                          </p>
                          <p className="mt-0.5 truncate font-mono-data text-[10px] sm:text-[11px] text-[#CBD5E1]">
                            {idx + 1}/{filteredShorts.length} · {item.extension.replace('.', '').toUpperCase()} ·{' '}
                            {formatBytes(item.sizeBytes)}
                          </p>
                        </div>

                        {/* Right Action Rail (>= 44x44px hitboxes) */}
                        <div className="absolute right-2 bottom-4 z-20 flex flex-col items-center gap-2 sm:right-2.5 sm:gap-2.5">
                          <button
                            type="button"
                            onClick={toggleMuted}
                            aria-label={effectiveMuted ? 'Unmute' : 'Mute'}
                            className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white backdrop-blur-md hover:bg-black/80"
                          >
                            {effectiveMuted ? <VolumeX size={18} /> : <Volume2 size={18} />}
                          </button>

                          <button
                            type="button"
                            onClick={() => toggleLikeShort(entry.uid)}
                            aria-label={isLiked ? 'Unlike Short' : 'Like Short'}
                            className={`flex h-11 w-11 items-center justify-center rounded-full border backdrop-blur-md transition-colors ${
                              isLiked
                                ? 'border-[#EC4899]/70 bg-[#EC4899] text-white'
                                : 'border-white/15 bg-black/60 text-white hover:bg-black/80'
                            }`}
                          >
                            <Heart size={17} fill={isLiked ? 'currentColor' : 'none'} />
                          </button>

                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => scrollToSlide(idx - 1)}
                            aria-label="Previous Short"
                            className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white backdrop-blur-md hover:bg-black/80 disabled:opacity-35"
                          >
                            <ArrowUp size={18} />
                          </button>

                          <button
                            type="button"
                            onClick={() => setAutoAdvance((a) => !a)}
                            aria-label={autoAdvance ? 'Switch to Loop Clip' : 'Switch to Auto-Advance Next'}
                            title={autoAdvance ? 'Auto-Advance ON' : 'Loop Clip ON'}
                            className={`hidden sm:flex h-11 w-11 items-center justify-center rounded-full border backdrop-blur-md transition-colors ${
                              autoAdvance
                                ? 'border-[#EC4899]/70 bg-[#EC4899]/80 text-white'
                                : 'border-white/15 bg-black/60 text-white hover:bg-black/80'
                            }`}
                          >
                            {autoAdvance ? <FastForward size={17} /> : <Repeat size={17} />}
                          </button>

                          <button
                            type="button"
                            onClick={cyclePlaybackRate}
                            aria-label={`Playback speed ${playbackRate}x`}
                            title="Cycle Speed (0.75x / 1x / 1.5x / 2x)"
                            className="hidden sm:flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 font-mono-data text-[11px] font-bold text-white backdrop-blur-md hover:bg-black/80"
                          >
                            {playbackRate}x
                          </button>

                          <button
                            type="button"
                            disabled={idx >= filteredShorts.length - 1}
                            onClick={() => scrollToSlide(idx + 1)}
                            aria-label="Next Short"
                            className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white backdrop-blur-md hover:bg-black/80 disabled:opacity-35"
                          >
                            <ArrowDown size={18} />
                          </button>

                          {onOpenTheater && (
                            <button
                              type="button"
                              onClick={() => onOpenTheater(item)}
                              aria-label="Open Full Player"
                              title="Full Theater Player & Clip Exporter"
                              className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white backdrop-blur-md hover:bg-black/80"
                            >
                              <Maximize2 size={17} />
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => onOpenDetail(item)}
                            aria-label="Details"
                            title="Media Details"
                            className="hidden sm:flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white backdrop-blur-md hover:bg-black/80"
                          >
                            <Info size={17} />
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleInspectSpecs(item)}
                            aria-label="Video Specs Inspector"
                            title="Inspect Codec / Resolution Specs"
                            className="hidden sm:flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white backdrop-blur-md hover:bg-[#EC4899]"
                          >
                            <Activity size={17} />
                          </button>

                          {onEditMetadata && (
                            <button
                              type="button"
                              onClick={() => onEditMetadata(item)}
                              aria-label={`Edit metadata for ${cleanTitle}`}
                              title="Edit Metadata"
                              className="hidden sm:flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white backdrop-blur-md hover:bg-[#EC4899]"
                            >
                              <Edit3 size={17} />
                            </button>
                          )}

                          {(item.downloadUrl || (!item.isLocal && item.streamUrl)) && (
                            <a
                              href={item.downloadUrl || item.streamUrl}
                              download={item.filename}
                              aria-label={`Download ${cleanTitle}`}
                              title="Download"
                              className="hidden sm:flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white backdrop-blur-md hover:bg-black/80"
                            >
                              <Download size={17} />
                            </a>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            /* 9:16 Unified Shorts Grid (Local + Online YouTube Shorts) */
            <>
            <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {filteredShorts.slice(0, gridVisibleCount).map((entry, idx) => {
                const creator = entry.creator;
                const badge = getPlatformBadge(creator);
                const isLiked = likedSet.has(entry.uid);

                if (entry.kind === 'online') {
                  const grabKey = entry.short.videoId || entry.short.url;
                  const isGrabbed = Boolean(grabbedMap[grabKey]);
                  return (
                    <div key={entry.uid} className="group relative text-left">
                      <button
                        type="button"
                        onClick={() => {
                          setShortsLayout('feed');
                          window.setTimeout(() => scrollToSlide(idx), 60);
                        }}
                        className="w-full text-left"
                      >
                        <div className="relative aspect-[9/16] overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
                          {entry.short.thumbnailUrl ? (
                            <img
                              src={entry.short.thumbnailUrl}
                              alt={entry.title}
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                            />
                          ) : (
                            <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[#090D16] text-[#94A3B8]">
                              <Film size={26} />
                              <span className="font-mono-data text-[10px]">{badge.label}</span>
                            </div>
                          )}
                          <span
                            className={`absolute top-2 left-2 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold ${badge.cls}`}
                          >
                            <Play size={10} fill="currentColor" />
                            {entry.isDiscovered ? `Unlisted · ${badge.label}` : badge.label}
                          </span>
                        </div>
                        <p className="mt-2 line-clamp-2 text-xs sm:text-sm font-medium text-[#F1F5F9]">
                          {entry.title}
                        </p>
                      </button>

                      <div className="mt-1 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => handlePinpointCreator(creator)}
                          className="min-w-0 truncate text-xs text-[#38BDF8] hover:underline"
                        >
                          {creator.handle}
                        </button>
                        <div className="flex shrink-0 items-center gap-2">
                          {entry.isDiscovered && (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleFollowDiscoveredCreator(creator)}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#EC4899] hover:text-pink-300"
                              >
                                <UserPlus size={11} />
                                Follow
                              </button>
                              <button
                                type="button"
                                aria-label={`Hide creator ${creator.name}`}
                                onClick={() => handleHideDiscoveredCreator(creator, entry.uid)}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#94A3B8] hover:text-white"
                              >
                                <EyeOff size={11} />
                                Hide
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            aria-label="Grab Short to Gallery"
                            onClick={() =>
                              void handleGrabShortInPlace(entry.short.url, grabKey, entry.title)
                            }
                            className={`inline-flex shrink-0 items-center gap-1 text-[11px] font-medium ${
                              isGrabbed ? 'text-emerald-400' : 'text-[#94A3B8] hover:text-[#38BDF8]'
                            }`}
                          >
                            {isGrabbed ? <Check size={12} /> : <DownloadCloud size={12} />}
                            {isGrabbed ? 'Sent' : 'Grab'}
                          </button>
                        </div>
                      </div>

                      <button
                        type="button"
                        aria-label={isLiked ? 'Unlike Short' : 'Like Short'}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleLikeShort(entry.uid);
                        }}
                        className={`absolute top-2 right-2 flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
                          isLiked
                            ? 'bg-[#EC4899] text-white'
                            : 'bg-black/80 text-[#CBD5E1] hover:bg-[#EC4899] hover:text-white'
                        }`}
                      >
                        <Heart size={13} fill={isLiked ? 'currentColor' : 'none'} />
                      </button>
                    </div>
                  );
                }

                const item = entry.item;
                const cleanTitle = entry.title;
                const thumbSrc = item.thumbUrl || item.artworkUrl;
                return (
                  <div key={entry.uid} className="cv-auto group relative text-left">
                    <button
                      type="button"
                      onClick={() => {
                        setShortsLayout('feed');
                        window.setTimeout(() => scrollToSlide(idx), 60);
                      }}
                      className="w-full text-left"
                    >
                      <div className="relative aspect-[9/16] overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
                        {thumbSrc ? (
                          <img
                            src={thumbSrc}
                            alt={cleanTitle}
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                          />
                        ) : (
                          <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#1E293B]/60 to-[#07090F] text-[#94A3B8]">
                            <Film size={28} />
                            <span className="font-mono-data text-[10px]">9:16 SHORT</span>
                          </div>
                        )}

                        <span className={`absolute top-2 left-2 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold ${badge.cls}`}>
                          <Play size={10} fill="currentColor" />
                          {badge.label}
                        </span>
                      </div>
                      <p className="mt-2 line-clamp-2 text-xs sm:text-sm font-medium text-[#F1F5F9]">
                        {cleanTitle}
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => handlePinpointCreator(creator)}
                      className="mt-1 flex max-w-full items-center gap-1.5 truncate text-xs text-[#38BDF8] hover:underline"
                    >
                      <span className="truncate font-medium">{creator.handle}</span>
                      <span className="text-[#64748B]">·</span>
                      <span className="font-mono-data text-[#94A3B8]">
                        {formatBytes(item.sizeBytes)}
                      </span>
                    </button>

                    <button
                      type="button"
                      aria-label={isLiked ? 'Unlike Short' : 'Like Short'}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleLikeShort(entry.uid);
                      }}
                      className={`absolute top-2 right-2 flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
                        isLiked
                          ? 'bg-[#EC4899] text-white'
                          : 'bg-black/80 text-[#CBD5E1] hover:bg-[#EC4899] hover:text-white'
                      }`}
                    >
                      <Heart size={13} fill={isLiked ? 'currentColor' : 'none'} />
                    </button>

                    {onEditMetadata && (
                      <button
                        type="button"
                        aria-label={`Edit metadata for ${cleanTitle}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onEditMetadata(item);
                        }}
                        className="absolute top-12 right-2 flex h-9 w-9 items-center justify-center rounded-full bg-black/80 text-[#CBD5E1] opacity-90 transition-opacity hover:bg-[#EC4899] hover:text-white sm:opacity-0 sm:group-hover:opacity-100"
                      >
                        <Edit3 size={13} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            {filteredShorts.length > gridVisibleCount && (
              <div className="mt-5 flex justify-center">
                <button
                  type="button"
                  onClick={() => setGridVisibleCount((n) => n + 60)}
                  className="rounded-xl border border-[#1E293B] bg-[#111622] px-5 py-2.5 text-xs font-semibold text-[#F1F5F9] hover:border-[#EC4899]/60 hover:bg-[#161D2D]"
                >
                  Show More ({filteredShorts.length - gridVisibleCount} remaining)
                </button>
              </div>
            )}
            </>
          )}
        </div>
      )}

      {/* ========================================================================
          TAB 2: FEEDS & CHANNELS (SETUP LIKE YOUTUBE VIEW FOR CREATOR SHORTS)
         ======================================================================== */}
      {activeTab === 'channels' && (
        <div className="space-y-6">
          {!selectedCreator ? (
            <>
              {/* Add Creator Feed Form (just like YouTubeView) */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleAddFeed(feedQuery, feedPlatform);
                }}
                className="flex flex-col gap-2.5 rounded-xl border border-[#1E293B] bg-[#111622] p-3.5 sm:flex-row sm:items-center"
              >
                <select
                  aria-label="Creator Platform"
                  value={feedPlatform}
                  onChange={(e) => setFeedPlatform(e.target.value as SocialSourcePlatform)}
                  className="h-9 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs font-medium text-[#F1F5F9]"
                >
                  <option value="auto">Auto (YouTube / TikTok / Instagram / Reddit / Vimeo / RSS)</option>
                  <option value="youtube">YouTube Shorts</option>
                  <option value="tiktok">TikTok Creator</option>
                  <option value="instagram">Instagram Reels</option>
                  <option value="reddit">Reddit (r/sub or u/user)</option>
                  <option value="vimeo">Vimeo Creator / Channel</option>
                  <option value="rss">Video RSS / Atom Feed</option>
                </select>
                <input
                  type="text"
                  value={feedQuery}
                  onChange={(e) => setFeedQuery(e.target.value)}
                  placeholder="Add TikTok, Instagram, YT, Reddit (r/...), Vimeo, or RSS feed..."
                  className="h-9 min-w-0 flex-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-sm text-[#F1F5F9] placeholder:text-[#94A3B8]/60"
                />
                <button
                  type="submit"
                  disabled={addingFeed || !feedQuery.trim()}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[#EC4899] px-4 text-xs font-semibold text-white hover:bg-[#DB2777] disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Plus size={14} />
                  {addingFeed ? 'Adding Feed...' : 'Add Creator Feed'}
                </button>
              </form>

              {feedError && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-red-500/30 bg-red-950/25 px-4 py-3 text-xs text-red-200">
                  <span>{feedError}</span>
                  <button
                    type="button"
                    onClick={() => setFeedError(null)}
                    className="shrink-0 font-medium text-red-300 hover:text-white"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              {(creatorFeeds.length > 0 || youtubeChannels.length > 0) && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#1E293B] bg-[#0B0F18] px-4 py-2.5 text-xs">
                  <span className="text-[#94A3B8]">
                    {mergedCreators.length} creator {mergedCreators.length === 1 ? 'feed' : 'feeds'} tracked ·{' '}
                    {onlineCount} online Shorts ready to stream
                  </span>
                  <button
                    type="button"
                    disabled={syncingAllFeeds}
                    onClick={() => void handleSyncAllFeeds()}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:border-[#EC4899] disabled:opacity-50"
                  >
                    <RefreshCw size={12} className={syncingAllFeeds ? 'animate-spin' : ''} />
                    {syncingAllFeeds ? 'Syncing Feeds...' : 'Sync All Feeds'}
                  </button>
                </div>
              )}

              {mergedCreators.length === 0 ? (
                <div className="rounded-2xl border border-[#1E293B] bg-[#111622] p-8 sm:p-12 text-center">
                  <Users size={28} className="mx-auto text-[#EC4899]" />
                  <h2 className="font-display mt-3 text-lg font-semibold text-[#F1F5F9]">
                    No Shorts Creator Feeds Added Yet
                  </h2>
                  <p className="mx-auto mt-1.5 max-w-lg text-sm text-[#94A3B8]">
                    Add any TikTok, Instagram, YouTube Shorts, Reddit subreddit, Vimeo, or video RSS feed above using a{' '}
                    <span className="font-mono-data text-[#CBD5E1]">@handle</span>,{' '}
                    <span className="font-mono-data text-[#CBD5E1]">r/subreddit</span>, or profile URL.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
                  {mergedCreators.map((creator) => {
                    const feed = creator.feed;
                    const ytCh = creator.youtubeChannel;
                    const coverBanner =
                      creator.bannerUrl ||
                      creator.localVideos[0]?.thumbUrl ||
                      creator.localVideos[0]?.artworkUrl ||
                      creator.onlineShorts[0]?.thumbnailUrl;
                    const avatar =
                      creator.avatarUrl ||
                      resolveCreatorAvatar({
                        name: creator.name,
                        handle: creator.handle,
                        platform: creator.platform,
                        youtubeQuery: creator.youtubeQuery,
                      });
                    const isYouTube = creator.platform === 'youtube';

                    return (
                      <div
                        key={creator.key}
                        className="group overflow-hidden rounded-2xl border border-[#1E293B] bg-[#111622] transition-colors hover:border-[#EC4899]/60"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedCreatorKey(creator.key);
                            setCreatorSubTab(creator.onlineShorts.length > 0 && creator.localVideos.length === 0 ? 'online' : creator.localVideos.length > 0 ? 'local' : 'online');
                          }}
                          className="block w-full text-left"
                        >
                          <div className="relative h-28 w-full overflow-hidden bg-[#07090F]">
                            {coverBanner ? (
                              <img
                                src={coverBanner}
                                alt={`${creator.name} banner`}
                                referrerPolicy="no-referrer"
                                className="h-full w-full object-cover opacity-75 transition-transform duration-300 group-hover:scale-105"
                              />
                            ) : (
                              <div className="h-full w-full bg-gradient-to-r from-[#831843]/40 via-[#111622] to-[#0A0D14]" />
                            )}
                            <span
                              className={`absolute top-2.5 right-2.5 rounded px-2 py-0.5 text-[10px] font-bold ${
                                isYouTube
                                  ? 'bg-[#EF4444] text-white'
                                  : creator.platform === 'tiktok'
                                    ? 'bg-[#EC4899] text-white'
                                    : creator.platform === 'instagram'
                                      ? 'bg-fuchsia-600 text-white'
                                      : creator.platform === 'reddit'
                                        ? 'bg-orange-600 text-white'
                                        : creator.platform === 'vimeo'
                                          ? 'bg-sky-600 text-white'
                                          : creator.platform === 'rss'
                                            ? 'bg-amber-600 text-white'
                                            : 'bg-[#2563EB] text-white'
                              }`}
                            >
                              {isYouTube
                                ? 'YouTube Shorts'
                                : creator.platform === 'tiktok'
                                  ? 'TikTok'
                                  : creator.platform === 'instagram'
                                    ? 'Instagram Reels'
                                    : creator.platform === 'reddit'
                                      ? 'Reddit Video'
                                      : creator.platform === 'vimeo'
                                        ? 'Vimeo'
                                        : creator.platform === 'rss'
                                          ? 'RSS Feed'
                                          : 'Folder Creator'}
                            </span>
                          </div>

                          <div className="flex items-start gap-3.5 p-4">
                            {avatar ? (
                              <img
                                src={avatar}
                                alt={creator.name}
                                referrerPolicy="no-referrer"
                                className="-mt-9 relative z-10 h-14 w-14 shrink-0 rounded-full border-2 border-[#111622] bg-[#07090F] object-cover"
                              />
                            ) : (
                              <div className="-mt-9 relative z-10 flex h-14 w-14 shrink-0 items-center justify-center rounded-full border-2 border-[#111622] bg-[#181E2E] font-display text-lg font-bold text-[#EC4899]">
                                {creator.name.charAt(0).toUpperCase()}
                              </div>
                            )}
                            <div className="min-w-0 flex-1 space-y-1">
                              <p className="truncate font-display text-base font-bold text-[#F1F5F9]">
                                {creator.name}
                              </p>
                              <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                                {[
                                  creator.handle,
                                  creator.subscriberText,
                                  `${creator.localVideos.length} local`,
                                  creator.onlineShorts.length ? `${creator.onlineShorts.length} online` : '',
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </p>
                              {creator.description && (
                                <p className="line-clamp-2 pt-1 text-xs text-[#94A3B8]/90">
                                  {creator.description}
                                </p>
                              )}
                            </div>
                          </div>
                        </button>

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1E293B] px-4 py-2.5">
                          <div className="flex items-center gap-3">
                            {feed || ytCh ? (
                              <button
                                type="button"
                                onClick={async () => {
                                  const syncId = feed?.id || ytCh!.channelId;
                                  setRefreshingFeedId(syncId);
                                  if (feed) await onRefreshCreatorFeed(feed);
                                  if (ytCh && onRefreshYouTubeChannel) await onRefreshYouTubeChannel(ytCh);
                                  setRefreshingFeedId(null);
                                }}
                                className="inline-flex min-h-[32px] items-center gap-1.5 text-xs text-[#94A3B8] hover:text-white"
                              >
                                <RefreshCw
                                  size={12}
                                  className={
                                    refreshingFeedId === (feed?.id || ytCh?.channelId)
                                      ? 'animate-spin'
                                      : ''
                                  }
                                />
                                Sync Shorts
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={addingFeed}
                                onClick={() =>
                                  void handleAddFeed(
                                    creator.youtubeQuery || creator.handle,
                                    creator.platform === 'tiktok' ||
                                      creator.platform === 'instagram' ||
                                      creator.platform === 'reddit' ||
                                      creator.platform === 'vimeo' ||
                                      creator.platform === 'rss'
                                      ? creator.platform
                                      : 'youtube'
                                  )
                                }
                                className="inline-flex min-h-[32px] items-center gap-1.5 text-xs font-medium text-[#EC4899] hover:underline"
                              >
                                <Plus size={12} />
                                Fetch Live Shorts
                              </button>
                            )}

                            {isYouTube && onOpenYouTubeChannel && (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenYouTubeChannel(creator.youtubeQuery || creator.handle)
                                }
                                className="inline-flex min-h-[32px] items-center gap-1 text-xs font-medium text-[#EF4444] hover:underline"
                              >
                                <Youtube size={12} />
                                YouTube Side
                              </button>
                            )}
                          </div>

                          {feed && (
                            <button
                              type="button"
                              onClick={() => onRemoveCreatorFeed(feed.id)}
                              className="inline-flex min-h-[32px] items-center gap-1 text-xs text-[#94A3B8] hover:text-red-400"
                            >
                              <Trash2 size={12} />
                              Remove
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            /* Selected Creator Detail View */
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setSelectedCreatorKey(null)}
                  className="inline-flex min-h-[36px] items-center gap-2 text-sm font-medium text-[#94A3B8] hover:text-white"
                >
                  <ArrowLeft size={16} />
                  Back to Feeds &amp; Channels
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  {selectedCreator.platform === 'youtube' && onOpenYouTubeChannel && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenYouTubeChannel(selectedCreator.youtubeQuery || selectedCreator.handle)
                      }
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#EF4444] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#DC2626]"
                    >
                      <Youtube size={13} />
                      Open on YouTube Side
                    </button>
                  )}

                  {selectedCreator.feed || selectedCreator.youtubeChannel ? (
                    <button
                      type="button"
                      onClick={async () => {
                        const syncId =
                          selectedCreator.feed?.id || selectedCreator.youtubeChannel!.channelId;
                        setRefreshingFeedId(syncId);
                        if (selectedCreator.feed) await onRefreshCreatorFeed(selectedCreator.feed);
                        if (selectedCreator.youtubeChannel && onRefreshYouTubeChannel) {
                          await onRefreshYouTubeChannel(selectedCreator.youtubeChannel);
                        }
                        setRefreshingFeedId(null);
                      }}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D]"
                    >
                      <RefreshCw
                        size={13}
                        className={
                          refreshingFeedId ===
                          (selectedCreator.feed?.id || selectedCreator.youtubeChannel?.channelId)
                            ? 'animate-spin'
                            : ''
                        }
                      />
                      Refresh Feed
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={addingFeed}
                      onClick={() =>
                        void handleAddFeed(
                          selectedCreator.youtubeQuery || selectedCreator.handle,
                          selectedCreator.platform === 'tiktok' ||
                            selectedCreator.platform === 'instagram' ||
                            selectedCreator.platform === 'reddit' ||
                            selectedCreator.platform === 'vimeo' ||
                            selectedCreator.platform === 'rss'
                            ? selectedCreator.platform
                            : 'youtube'
                        )
                      }
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#EC4899] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#DB2777]"
                    >
                      <Plus size={13} />
                      Subscribe &amp; Fetch Online Shorts
                    </button>
                  )}

                  {selectedCreator.channelUrl && (
                    <a
                      href={selectedCreator.channelUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D]"
                    >
                      <ExternalLink size={13} />
                      Profile
                    </a>
                  )}
                </div>
              </div>

              <section className="overflow-hidden rounded-2xl border border-[#1E293B] bg-[#111622]">
                <div className="h-32 sm:h-36 w-full overflow-hidden bg-[#07090F] md:h-44">
                  {selectedCreator.bannerUrl ? (
                    <img
                      src={selectedCreator.bannerUrl}
                      alt={selectedCreator.name}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="h-full w-full bg-gradient-to-r from-[#831843]/40 via-[#111622] to-[#0A0D14]" />
                  )}
                </div>

                <div className="flex flex-col gap-4 p-4 sm:p-6 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-4">
                    {selectedCreator.avatarUrl ? (
                      <img
                        src={selectedCreator.avatarUrl}
                        alt={selectedCreator.name}
                        referrerPolicy="no-referrer"
                        className="h-16 w-16 sm:h-20 sm:w-20 shrink-0 rounded-full border-2 border-[#1E293B] object-cover"
                      />
                    ) : (
                      <div className="flex h-16 w-16 sm:h-20 sm:w-20 shrink-0 items-center justify-center rounded-full border-2 border-[#1E293B] bg-[#181E2E] font-display text-2xl font-bold text-[#EC4899]">
                        {selectedCreator.name.charAt(0).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0 space-y-1">
                      <h2 className="truncate font-display text-xl sm:text-2xl font-bold text-white">
                        {selectedCreator.name}
                      </h2>
                      <p className="font-mono-data text-xs text-[#94A3B8]">
                        {[
                          selectedCreator.handle,
                          selectedCreator.subscriberText,
                          `${selectedCreator.localVideos.length} saved locally`,
                          `${selectedCreator.onlineShorts.length} online shorts`,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                      {selectedCreator.description && (
                        <p className="line-clamp-2 max-w-2xl text-xs text-[#CBD5E1]">
                          {selectedCreator.description}
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex gap-1 overflow-x-auto border-t border-[#1E293B] px-4 sm:px-6 py-2 no-scrollbar">
                  <button
                    type="button"
                    onClick={() => setCreatorSubTab('local')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                      creatorSubTab === 'local'
                        ? 'bg-[#EC4899] text-white'
                        : 'text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    Saved Shorts ({selectedCreator.localVideos.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreatorSubTab('online')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                      creatorSubTab === 'online'
                        ? 'bg-[#EC4899] text-white'
                        : 'text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    Latest Online Shorts ({selectedCreator.onlineShorts.length})
                  </button>
                </div>
              </section>

              {creatorSubTab === 'local' ? (
                selectedCreator.localVideos.length === 0 ? (
                  <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-8 sm:p-10 text-center text-sm text-[#94A3B8]">
                    No local Shorts saved for {selectedCreator.handle} yet. Grab clips from the
                    Latest Online Shorts tab.
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                    {selectedCreator.localVideos.map((item) => {
                      const cleanTitle = getCleanMediaTitle(item);
                      const thumbSrc = item.thumbUrl || item.artworkUrl;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setCreatorFilterKey(selectedCreator.key);
                            setActiveTab('shorts');
                            setShortsLayout('feed');
                            setActiveIndex(0);
                          }}
                          className="group text-left"
                        >
                          <div className="relative aspect-[9/16] overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
                            {thumbSrc ? (
                              <img
                                src={thumbSrc}
                                alt={cleanTitle}
                                loading="lazy"
                                className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                              />
                            ) : (
                              <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-[#94A3B8]">
                                <Film size={24} />
                              </div>
                            )}
                          </div>
                          <p className="mt-2 line-clamp-2 text-xs font-medium text-[#F1F5F9]">
                            {cleanTitle}
                          </p>
                          <p className="font-mono-data text-[11px] text-[#94A3B8]">
                            {formatBytes(item.sizeBytes)}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                )
              ) : selectedCreator.onlineShorts.length === 0 ? (
                <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-8 sm:p-10 text-center text-sm text-[#94A3B8]">
                  No online Shorts found for this feed yet. Click Subscribe / Refresh Feed above.
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                  {selectedCreator.onlineShorts.map((v) => {
                    const grabKey = v.videoId || v.url;
                    const isGrabbed = Boolean(grabbedMap[grabKey]);
                    return (
                      <div
                        key={grabKey}
                        className="group flex flex-col justify-between overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setActiveOnlineShort({
                              video: v,
                              creatorName: selectedCreator.name,
                              creatorHandle: selectedCreator.handle,
                            })
                          }
                          className="text-left"
                        >
                          <div className="relative aspect-[9/16] overflow-hidden bg-black">
                            <img
                              src={v.thumbnailUrl}
                              alt={v.title}
                              referrerPolicy="no-referrer"
                              loading="lazy"
                              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                            />
                            <div className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/40">
                              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#EC4899] text-white opacity-0 shadow-xl transition-opacity group-hover:opacity-100">
                                <Play size={17} fill="currentColor" />
                              </div>
                            </div>
                          </div>
                          <div className="p-2.5">
                            <p className="line-clamp-2 text-xs font-semibold text-[#F1F5F9]">
                              {v.title}
                            </p>
                            {v.viewsText && (
                              <p className="font-mono-data mt-0.5 truncate text-[10px] text-[#94A3B8]">
                                {v.viewsText}
                              </p>
                            )}
                          </div>
                        </button>

                        <div className="flex items-center justify-between border-t border-[#1E293B] px-2.5 py-2">
                          <button
                            type="button"
                            onClick={() =>
                              setActiveOnlineShort({
                                video: v,
                                creatorName: selectedCreator.name,
                                creatorHandle: selectedCreator.handle,
                              })
                            }
                            className="min-h-[32px] text-[11px] font-medium text-[#F1F5F9] hover:text-white"
                          >
                            Watch
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleGrabShortInPlace(v.url, grabKey, v.title)}
                            className={`inline-flex min-h-[32px] items-center gap-1 text-[11px] font-medium ${
                              isGrabbed ? 'text-emerald-400' : 'text-[#38BDF8] hover:text-white'
                            }`}
                          >
                            {isGrabbed ? (
                              <>
                                <Check size={11} /> Sent
                              </>
                            ) : (
                              <>
                                <DownloadCloud size={11} /> Grab
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ========================================================================
          TAB 3: GALLERY PHOTOS (IMAGES ONLY — SEPARATED FROM SHORTS VIDEOS)
         ======================================================================== */}
      {activeTab === 'photos' && (
        filteredPhotos.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-[#1E293B] bg-[#111622] px-6 py-16 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#EC4899]/15 text-[#EC4899]">
              <ImageIcon size={24} />
            </div>
            <h2 className="font-display mt-4 text-lg font-semibold text-[#F1F5F9]">
              {galleryPhotos.length > 0 ? 'No photos match this filter' : 'No Gallery Photos Found'}
            </h2>
            <p className="mt-2 max-w-lg text-sm text-[#94A3B8]">
              Gallery Photos (.jpg, .png, .webp, .heic) live here separately from vertical Shorts
              videos. Set your Gallery folder in Settings to browse photos with Zoom &amp; EXIF
              specs.
            </p>
            <button
              type="button"
              onClick={onGoToSettings}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-[#EC4899] px-4 py-2 text-xs font-semibold text-white hover:bg-[#DB2777]"
            >
              <Settings size={15} />
              Set Gallery Folder
            </button>
          </div>
        ) : (
          <>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {filteredPhotos.slice(0, photosVisibleCount).map((item) => {
              const cleanTitle = getCleanMediaTitle(item);
              return (
                <div key={item.id} className="cv-auto group relative text-left">
                  <button
                    type="button"
                    onClick={() => setLightboxImage(item)}
                    className="w-full text-left"
                  >
                    <div className="relative aspect-[4/5] overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
                      <img
                        src={item.artworkUrl || item.streamUrl}
                        alt={cleanTitle}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                    </div>
                    <p className="mt-2 truncate text-sm font-medium text-[#F1F5F9]">{cleanTitle}</p>
                    <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                      {item.extension.replace('.', '').toUpperCase()} · {formatBytes(item.sizeBytes)}
                    </p>
                  </button>
                  <button
                    type="button"
                    aria-label={`Inspect EXIF specs for ${cleanTitle}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleInspectSpecs(item);
                    }}
                    className="absolute top-2 right-2 flex h-8 w-8 items-center justify-center rounded-full bg-black/80 text-[#CBD5E1] opacity-90 transition-opacity hover:bg-[#EC4899] hover:text-white sm:opacity-0 sm:group-hover:opacity-100"
                  >
                    <Activity size={13} />
                  </button>
                </div>
              );
            })}
          </div>
          {filteredPhotos.length > photosVisibleCount && (
            <div className="mt-5 flex justify-center">
              <button
                type="button"
                onClick={() => setPhotosVisibleCount((n) => n + 80)}
                className="rounded-xl border border-[#1E293B] bg-[#111622] px-5 py-2.5 text-xs font-semibold text-[#F1F5F9] hover:border-[#EC4899]/60 hover:bg-[#161D2D]"
              >
                Show More ({filteredPhotos.length - photosVisibleCount} remaining)
              </button>
            </div>
          )}
          </>
        )
      )}

      {/* Online Short / TikTok / Reel Preview Modal (Mobile Safe-Area + Direct Grab to Gallery) */}
      {activeOnlineShort && (() => {
        const ytId =
          extractYouTubeVideoId(activeOnlineShort.video.url) ||
          (activeOnlineShort.video.platform === 'youtube' ||
          /^[A-Za-z0-9_-]{11}$/.test(activeOnlineShort.video.videoId)
            ? activeOnlineShort.video.videoId
            : null);
        const grabKey = activeOnlineShort.video.videoId || activeOnlineShort.video.url;
        const isGrabbed = Boolean(grabbedMap[grabKey]);
        const resolvedModal = resolvedMediaMap[`online_${grabKey}`];
        const streamSrc = activeOnlineShort.video.streamUrl || resolvedModal?.streamUrl;
        const rawEmbedSrc =
          activeOnlineShort.video.embedUrl ||
          resolvedModal?.embedUrl ||
          (ytId ? buildYouTubeEmbedUrl(ytId, false, effectiveMuted) : '');
        const embedSrc = rawEmbedSrc
          ? ytId
            ? rawEmbedSrc
            : buildAutoplayEmbedUrl(rawEmbedSrc, effectiveMuted)
          : '';
        return (
          <div
            className="fixed inset-0 z-50 flex flex-col bg-[#05070B]/95 backdrop-blur-md pb-safe"
            role="dialog"
            aria-modal="true"
            aria-label={activeOnlineShort.video.title}
          >
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#1E293B] px-3 sm:px-5 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3">
              <div className="min-w-0 flex-1">
                <p className="truncate font-display text-sm sm:text-base font-semibold text-white">
                  {activeOnlineShort.video.title}
                </p>
                <p className="truncate text-xs text-[#94A3B8]">
                  {activeOnlineShort.creatorName} ({activeOnlineShort.creatorHandle})
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    void handleGrabShortInPlace(
                      activeOnlineShort.video.url,
                      grabKey,
                      activeOnlineShort.video.title
                    )
                  }
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-white ${
                    isGrabbed ? 'bg-emerald-600' : 'bg-[#2563EB] hover:bg-[#1D4ED8]'
                  }`}
                >
                  {isGrabbed ? <Check size={14} /> : <DownloadCloud size={14} />}
                  {isGrabbed ? 'Queued' : 'Grab to Gallery'}
                </button>
                <a
                  href={activeOnlineShort.video.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9]"
                >
                  <ExternalLink size={13} />
                  Open
                </a>
                <button
                  type="button"
                  onClick={() => setActiveOnlineShort(null)}
                  className="min-h-[36px] rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#94A3B8] hover:text-white"
                >
                  Close
                </button>
              </div>
            </div>

            <div className="flex flex-1 items-center justify-center bg-black p-3 sm:p-4">
              {!ytId && streamSrc && !modalStreamFailed ? (
                <video
                  src={streamSrc}
                  poster={activeOnlineShort.video.thumbnailUrl}
                  controls
                  autoPlay
                  playsInline
                  loop
                  muted={effectiveMuted}
                  onLoadedMetadata={(e) => {
                    const v = e.currentTarget;
                    v.play().catch(() => {
                      v.muted = true;
                      v.play().catch(() => {});
                    });
                  }}
                  onError={() => setModalStreamFailed(true)}
                  className="aspect-[9/16] h-full max-h-[78dvh] w-auto max-w-full rounded-xl border border-[#1E293B] bg-black object-contain"
                />
              ) : embedSrc ? (
                <iframe
                  src={embedSrc}
                  title={activeOnlineShort.video.title}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                  allowFullScreen
                  className="aspect-[9/16] h-full max-h-[78dvh] w-auto max-w-full rounded-xl border border-[#1E293B] bg-black"
                />
              ) : (
                <div className="flex flex-col items-center gap-3 text-center text-sm text-[#94A3B8]">
                  <Film size={32} className="text-[#EC4899]" />
                  <p>Direct inline preview unavailable for this source. Use Grab to Gallery or Open above.</p>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Full Photo Gallery Lightbox (Zoom, Slideshow, Prev/Next) */}
      {lightboxImage && (() => {
        const currentIdx = filteredPhotos.findIndex((i) => i.id === lightboxImage.id);
        const goRelative = (delta: 1 | -1) => {
          if (filteredPhotos.length <= 1 || currentIdx < 0) return;
          const next = filteredPhotos[(currentIdx + delta + filteredPhotos.length) % filteredPhotos.length];
          setLightboxImage(next);
          setLightboxZoom(1);
        };
        return (
          <div
            className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/95 px-3 sm:px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-safe backdrop-blur-md"
            role="dialog"
            aria-modal="true"
            aria-label={lightboxImage.title}
          >
            <div className="mb-3 flex w-full max-w-5xl flex-wrap items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="truncate font-display text-base font-bold text-white">
                  {getCleanMediaTitle(lightboxImage)}
                  {filteredPhotos.length > 1 && currentIdx >= 0
                    ? ` (${currentIdx + 1}/${filteredPhotos.length})`
                    : ''}
                </p>
                <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                  {lightboxImage.relativePath} · {lightboxImage.extension.toUpperCase()} ·{' '}
                  {formatBytes(lightboxImage.sizeBytes)}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setLightboxZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-[#111622] text-white"
                  title="Zoom Out"
                >
                  <ZoomOut size={14} />
                </button>
                <span className="font-mono-data text-xs text-[#CBD5E1]">{lightboxZoom}x</span>
                <button
                  type="button"
                  onClick={() => setLightboxZoom((z) => Math.min(3.5, Number((z + 0.5).toFixed(1))))}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-[#111622] text-white"
                  title="Zoom In"
                >
                  <ZoomIn size={14} />
                </button>
                {filteredPhotos.length > 1 && (
                  <div className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-[#111622] p-0.5">
                    <button
                      type="button"
                      onClick={() => setSlideshowActive((s) => !s)}
                      className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium ${
                        slideshowActive
                          ? 'bg-[#EC4899] text-white'
                          : 'text-white hover:bg-white/10'
                      }`}
                    >
                      {slideshowActive ? <Pause size={13} /> : <Play size={13} />}
                      {slideshowActive ? 'Stop Slideshow' : 'Slideshow'}
                    </button>
                    <select
                      aria-label="Slideshow Interval"
                      value={slideshowIntervalSec}
                      onChange={(e) => setSlideshowIntervalSec(Number(e.target.value) as 3 | 5 | 10)}
                      className="h-7 rounded-md bg-transparent px-1.5 font-mono-data text-xs text-[#CBD5E1] focus:outline-none"
                    >
                      <option value={3} className="bg-[#111622]">3s</option>
                      <option value={5} className="bg-[#111622]">5s</option>
                      <option value={10} className="bg-[#111622]">10s</option>
                    </select>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => void handleInspectSpecs(lightboxImage)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#111622] px-3 py-1.5 text-xs font-medium text-white hover:border-[#EC4899]"
                >
                  <Activity size={13} />
                  Specs / EXIF
                </button>
                {onEditMetadata && (
                  <button
                    type="button"
                    onClick={() => onEditMetadata(lightboxImage)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#111622] px-3 py-1.5 text-xs font-medium text-white hover:border-[#EC4899]"
                  >
                    <Edit3 size={13} />
                    Edit
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setLightboxImage(null)}
                  aria-label="Close Lightbox"
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 bg-[#111622] text-white"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="relative flex w-full max-w-5xl flex-1 items-center justify-center overflow-auto">
              {filteredPhotos.length > 1 && (
                <button
                  type="button"
                  onClick={() => goRelative(-1)}
                  className="absolute left-3 z-10 flex h-11 w-11 items-center justify-center rounded-full border border-white/20 bg-black/70 text-white hover:bg-black"
                >
                  <ChevronLeft size={20} />
                </button>
              )}
              <img
                src={lightboxImage.streamUrl}
                alt={lightboxImage.title}
                referrerPolicy="no-referrer"
                onClick={() => setLightboxZoom((z) => (z > 1 ? 1 : 2))}
                style={{ transform: `scale(${lightboxZoom})` }}
                className="max-h-[80vh] max-w-full cursor-zoom-in rounded-xl border border-[#1E293B] object-contain shadow-2xl transition-transform duration-200"
              />
              {filteredPhotos.length > 1 && (
                <button
                  type="button"
                  onClick={() => goRelative(1)}
                  className="absolute right-3 z-10 flex h-11 w-11 items-center justify-center rounded-full border border-white/20 bg-black/70 text-white hover:bg-black"
                >
                  <ChevronRight size={20} />
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {/* EXIF & Codec Specs Inspector Modal */}
      {inspectSpecsItem && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Media Technical Specs Inspector"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#1E293B] bg-[#0B0F17] p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wider text-[#EC4899]">
                  EXIF &amp; Codec Inspector
                </p>
                <p className="truncate font-display text-base font-bold text-white">
                  {getCleanMediaTitle(inspectSpecsItem)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectSpecsItem(null)}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white"
              >
                <X size={15} />
              </button>
            </div>

            {inspectLoading ? (
              <p className="py-6 text-center text-xs text-[#94A3B8]">
                Reading media container streams...
              </p>
            ) : (() => {
              const sp = specsMap[inspectSpecsItem.id];
              if (!sp) {
                return (
                  <p className="rounded-xl border border-[#1E293B] bg-[#111622] p-4 text-xs text-[#94A3B8]">
                    Deep ffprobe inspection is available for server library files. Basic info:{' '}
                    {inspectSpecsItem.extension.toUpperCase()} ·{' '}
                    {formatBytes(inspectSpecsItem.sizeBytes)}.
                  </p>
                );
              }
              return (
                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-3">
                    <p className="text-[10px] uppercase text-[#64748B]">Dimensions</p>
                    <p className="font-mono-data mt-0.5 text-sm font-semibold text-white">
                      {sp.width && sp.height ? `${sp.width} × ${sp.height}` : 'Unknown'}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-3">
                    <p className="text-[10px] uppercase text-[#64748B]">Orientation</p>
                    <p className="font-mono-data mt-0.5 text-sm font-semibold capitalize text-white">
                      {sp.aspectCategory}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-3">
                    <p className="text-[10px] uppercase text-[#64748B]">Video / Audio Codec</p>
                    <p className="font-mono-data mt-0.5 text-sm font-semibold text-white">
                      {sp.videoCodec || 'Image'} {sp.audioCodec ? `/ ${sp.audioCodec}` : ''}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-3">
                    <p className="text-[10px] uppercase text-[#64748B]">Frame Rate / Bitrate</p>
                    <p className="font-mono-data mt-0.5 text-sm font-semibold text-white">
                      {sp.fps ? `${sp.fps} fps` : 'Still'} ·{' '}
                      {sp.bitrateKbps ? `${sp.bitrateKbps} kbps` : '—'}
                    </p>
                  </div>
                  <div className="col-span-2 rounded-xl border border-[#1E293B] bg-[#111622] p-3">
                    <p className="text-[10px] uppercase text-[#64748B]">
                      Size &amp; Captured / Modified
                    </p>
                    <p className="font-mono-data mt-0.5 text-xs text-[#E2E8F0]">
                      {formatBytes(sp.sizeBytes)}
                      {sp.durationSec ? ` · ${Math.round(sp.durationSec)}s` : ''} ·{' '}
                      {new Date(sp.modifiedAt).toLocaleString()}
                    </p>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
});
