import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  DownloadCloud,
  Edit3,
  ExternalLink,
  FastForward,
  Film,
  Folder,
  FolderOpen,
  Grid,
  Image as ImageIcon,
  Info,
  Maximize2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  Settings,
  Shuffle,
  Smartphone,
  Trash2,
  Users,
  Volume2,
  VolumeX,
  X,
  Youtube,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  MediaGallerySpecs,
  MediaItem,
  ShortsCreatorFeed,
  ShortsFeedVideo,
  YouTubeChannel,
} from '../types/omnigrid';
import { fetchShortsCreatorFeed } from '../services/bridge';
import { fetchGallerySpecs } from '../services/bridge-mega';
import {
  extractShortsCreatorInfo,
  formatBytes,
  getCleanMediaTitle,
  ShortsCreatorInfo,
} from '../utils/format';

interface ShortsViewProps {
  items: MediaItem[];
  hasGalleryDir: boolean;
  youtubeShortsCount?: number;
  creatorFeeds: ShortsCreatorFeed[];
  youtubeChannels?: YouTubeChannel[];
  isRefreshing?: boolean;
  isOrganizing?: boolean;
  organizeNotice?: string | null;
  onAddCreatorFeed: (feed: ShortsCreatorFeed) => void;
  onRemoveCreatorFeed: (id: string) => void;
  onRefreshCreatorFeed: (feed: ShortsCreatorFeed) => Promise<void>;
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

function normCreatorKey(val: string): string {
  return val.toLowerCase().replace(/^@/, '').replace(/[^a-z0-9]/g, '');
}

interface MergedCreatorEntry {
  key: string;
  name: string;
  handle: string;
  platform: ShortsCreatorInfo['platform'];
  feed: ShortsCreatorFeed | null;
  localVideos: MediaItem[];
  youtubeQuery?: string;
  channelUrl?: string;
}

export const ShortsView: React.FC<ShortsViewProps> = ({
  items,
  hasGalleryDir,
  youtubeShortsCount = 0,
  creatorFeeds,
  youtubeChannels = [],
  isRefreshing = false,
  isOrganizing = false,
  organizeNotice = null,
  onAddCreatorFeed,
  onRemoveCreatorFeed,
  onRefreshCreatorFeed,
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
  const [aspectFilter, setAspectFilter] = useState<'all' | 'portrait' | 'landscape'>('all');
  const [shortsSearch, setShortsSearch] = useState('');
  const [platformFilter, setPlatformFilter] = useState<'all' | 'youtube' | 'tiktok' | 'instagram' | 'local'>('all');
  const [creatorFilterKey, setCreatorFilterKey] = useState<string | null>(null);

  const [specsMap, setSpecsMap] = useState<Record<string, MediaGallerySpecs>>({});
  const [inspectSpecsItem, setInspectSpecsItem] = useState<MediaItem | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);

  // Vertical Snap Player state
  const [activeIndex, setActiveIndex] = useState(0);
  const [muted, setMuted] = useState(false);
  const [pausedByTap, setPausedByTap] = useState(false);
  const [autoAdvance, setAutoAdvance] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<0.75 | 1 | 1.5 | 2>(1);
  const [shuffleSeed, setShuffleSeed] = useState<number>(0);

  // Gallery Photos Lightbox state
  const [lightboxImage, setLightboxImage] = useState<MediaItem | null>(null);
  const [lightboxZoom, setLightboxZoom] = useState(1);
  const [slideshowActive, setSlideshowActive] = useState(false);
  const [slideshowIntervalSec, setSlideshowIntervalSec] = useState<3 | 5 | 10>(5);

  // Creator Feeds ("Feeds & Channels" tab) state
  const [feedQuery, setFeedQuery] = useState('');
  const [feedPlatform, setFeedPlatform] = useState<'auto' | 'youtube' | 'tiktok'>('auto');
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
  const [grabbedMap, setGrabbedMap] = useState<Record<string, boolean>>({});

  const feedContainerRef = useRef<HTMLDivElement | null>(null);
  const slideRefs = useRef<Array<HTMLDivElement | null>>([]);
  const videoRefs = useRef<Array<HTMLVideoElement | null>>([]);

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

  // Group local Shorts + subscribed creator feeds + YouTube channel avatars
  const mergedCreators = useMemo<MergedCreatorEntry[]>(() => {
    const map = new Map<string, MergedCreatorEntry>();

    for (const feed of creatorFeeds) {
      const k = normCreatorKey(feed.handle || feed.title) || feed.id.toLowerCase();
      const normPlatform: ShortsCreatorInfo['platform'] =
        feed.platform === 'youtube' || feed.platform === 'tiktok' || feed.platform === 'instagram'
          ? feed.platform
          : 'gallery';
      map.set(k, {
        key: k,
        name: feed.title,
        handle: feed.handle.startsWith('@') ? feed.handle : `@${feed.handle}`,
        platform: normPlatform,
        feed,
        localVideos: [],
        youtubeQuery: normPlatform === 'youtube' ? feed.channelId || feed.handle : undefined,
        channelUrl: feed.url,
      });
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
          localVideos: [],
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
        (b.feed?.shorts.length || 0) -
        (a.localVideos.length + (a.feed?.shorts.length || 0))
    );
  }, [creatorFeeds, shortsVideos]);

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

  // Filter Shorts videos by search, platform, aspect ratio & optional creator filter
  const filteredShorts = useMemo(() => {
    let base = shortsVideos;
    if (creatorFilterKey) {
      base = base.filter((i) => {
        const info = extractShortsCreatorInfo(i);
        return normCreatorKey(info.handle || info.name) === creatorFilterKey;
      });
    }
    if (platformFilter !== 'all') {
      base = base.filter((i) => {
        const info = extractShortsCreatorInfo(i);
        return info.platform === platformFilter;
      });
    }
    const q = shortsSearch.trim().toLowerCase();
    if (q) {
      base = base.filter((i) => {
        const info = extractShortsCreatorInfo(i);
        return (
          getCleanMediaTitle(i).toLowerCase().includes(q) ||
          info.name.toLowerCase().includes(q) ||
          info.handle.toLowerCase().includes(q) ||
          i.filename.toLowerCase().includes(q)
        );
      });
    }
    if (aspectFilter === 'portrait') {
      base = base.filter((i) => {
        const sp = specsMap[i.id];
        return sp ? sp.aspectCategory === 'portrait' : true;
      });
    } else if (aspectFilter === 'landscape') {
      base = base.filter((i) => {
        const sp = specsMap[i.id];
        return sp ? sp.aspectCategory === 'landscape' : false;
      });
    }
    if (shuffleSeed > 0 && base.length > 1) {
      const shuffled = [...base];
      let seed = shuffleSeed;
      for (let i = shuffled.length - 1; i > 0; i -= 1) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        const j = seed % (i + 1);
        const tmp = shuffled[i];
        shuffled[i] = shuffled[j];
        shuffled[j] = tmp;
      }
      return shuffled;
    }
    return base;
  }, [shortsVideos, creatorFilterKey, platformFilter, shortsSearch, aspectFilter, specsMap, shuffleSeed]);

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

  // Snap-scroll IntersectionObserver for Shorts auto-play
  useEffect(() => {
    if (activeTab !== 'shorts' || shortsLayout !== 'feed' || filteredShorts.length === 0) return;
    const container = feedContainerRef.current;
    if (!container) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
            const idxStr = entry.target.getAttribute('data-index');
            if (idxStr !== null) {
              const idx = Number(idxStr);
              if (Number.isFinite(idx)) {
                setActiveIndex(idx);
                setPausedByTap(false);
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
  }, [activeTab, shortsLayout, filteredShorts.length]);

  // Synchronize active video playback cleanly
  useEffect(() => {
    if (activeTab !== 'shorts' || shortsLayout !== 'feed') {
      videoRefs.current.forEach((v) => v?.pause());
      return;
    }
    videoRefs.current.forEach((v, idx) => {
      if (!v) return;
      v.muted = muted;
      v.playbackRate = playbackRate;
      if (idx === activeIndex && !pausedByTap) {
        v.play().catch(() => {
          v.muted = true;
          setMuted(true);
          v.play().catch(() => {});
        });
      } else {
        v.pause();
      }
    });
  }, [activeIndex, muted, pausedByTap, playbackRate, activeTab, shortsLayout, filteredShorts]);

  const cyclePlaybackRate = () => {
    const order: Array<0.75 | 1 | 1.5 | 2> = [1, 1.5, 2, 0.75];
    const nextIdx = (order.indexOf(playbackRate) + 1) % order.length;
    setPlaybackRate(order[nextIdx]);
  };

  const scrollToSlide = (targetIdx: number) => {
    const clamped = Math.max(0, Math.min(filteredShorts.length - 1, targetIdx));
    setActiveIndex(clamped);
    setPausedByTap(false);
    slideRefs.current[clamped]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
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

  const handleAddFeed = async (query: string, platformHint: 'auto' | 'youtube' | 'tiktok' = feedPlatform) => {
    const clean = query.trim();
    if (!clean) return;
    setAddingFeed(true);
    setFeedError(null);
    try {
      const feed = await fetchShortsCreatorFeed(clean, true, platformHint === 'auto' ? undefined : platformHint);
      onAddCreatorFeed(feed);
      setFeedQuery('');
      const k = normCreatorKey(feed.handle || feed.title) || feed.id.toLowerCase();
      setSelectedCreatorKey(k);
      setCreatorSubTab('online');
      setActiveTab('channels');
    } catch (err) {
      setFeedError(err instanceof Error ? err.message : 'Unable to load Shorts creator feed.');
    } finally {
      setAddingFeed(false);
    }
  };

  const handleSyncAllFeeds = async () => {
    if (creatorFeeds.length === 0) return;
    setSyncingAllFeeds(true);
    try {
      for (const feed of creatorFeeds) {
        await onRefreshCreatorFeed(feed);
      }
    } finally {
      setSyncingAllFeeds(false);
    }
  };

  // Pinpoint straight from any Short/TikTok clip -> its YouTube channel or Creator Feed page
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
    setCreatorSubTab(existing?.feed?.shorts.length ? 'online' : 'local');
    if (!existing?.feed && (info.platform === 'tiktok' || info.platform === 'youtube')) {
      void handleAddFeed(info.channelUrl || info.handle || info.name, info.platform === 'tiktok' ? 'tiktok' : 'youtube');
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
    return { label: 'Shorts Clip', cls: 'bg-[#2563EB] text-white' };
  };

  const activeFilterCreator = creatorFilterKey
    ? mergedCreators.find((c) => c.key === creatorFilterKey)
    : null;

  return (
    <div className="space-y-5 pb-6">
      {/* Header Toolbar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F1F5F9]">
            Shorts &amp; Gallery
          </h1>
          <p className="text-xs text-[#94A3B8]">
            Vertical Shorts &amp; TikTok clips ({shortsVideos.length}) separated from Gallery
            Photos ({galleryPhotos.length}) · Follow creator feeds and jump straight to their
            channel.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Primary Section Tabs */}
          <div className="flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] p-1">
            <button
              type="button"
              onClick={() => setActiveTab('shorts')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'shorts'
                  ? 'bg-[#EC4899] text-white'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              <Smartphone size={13} />
              Shorts Feed ({shortsVideos.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('channels');
                setSelectedCreatorKey(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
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
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'photos'
                  ? 'bg-[#EC4899] text-white'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              <ImageIcon size={13} />
              Gallery Photos ({galleryPhotos.length})
            </button>
          </div>

          {activeTab === 'shorts' && (
            <>
              <div className="flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] p-1">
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
              {shortsLayout === 'feed' && (
                <>
                  <button
                    type="button"
                    onClick={() => setAutoAdvance((a) => !a)}
                    title={autoAdvance ? 'Auto-Advance to next short' : 'Loop current short'}
                    className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                      autoAdvance
                        ? 'border-[#EC4899]/60 bg-[#EC4899]/15 text-pink-200'
                        : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1] hover:text-white'
                    }`}
                  >
                    {autoAdvance ? <FastForward size={12} /> : <Repeat size={12} />}
                    {autoAdvance ? 'Auto-Next' : 'Loop Clip'}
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
              {shortsVideos.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    setShuffleSeed((s) => (s > 0 ? 0 : Date.now() >>> 0));
                    setActiveIndex(0);
                    feedContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  title={shuffleSeed > 0 ? 'Restore chronological order' : 'Shuffle Shorts order'}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                    shuffleSeed > 0
                      ? 'border-[#EC4899]/60 bg-[#EC4899]/15 text-pink-200'
                      : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1] hover:text-white'
                  }`}
                >
                  <Shuffle size={12} />
                  {shuffleSeed > 0 ? 'Shuffled' : 'Shuffle'}
                </button>
              )}
              <select
                aria-label="Platform Filter"
                value={platformFilter}
                onChange={(e) =>
                  setPlatformFilter(
                    e.target.value as 'all' | 'youtube' | 'tiktok' | 'instagram' | 'local'
                  )
                }
                className="h-9 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs font-medium text-[#F1F5F9]"
              >
                <option value="all">All Platforms</option>
                <option value="youtube">YouTube Shorts</option>
                <option value="tiktok">TikTok</option>
                <option value="instagram">Reels</option>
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
              <div className="relative">
                <Search
                  size={13}
                  className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[#94A3B8]"
                />
                <input
                  type="search"
                  value={shortsSearch}
                  onChange={(e) => setShortsSearch(e.target.value)}
                  placeholder={activeTab === 'photos' ? 'Search photos...' : 'Search clips or creator...'}
                  aria-label={activeTab === 'photos' ? 'Search gallery photos' : 'Search shorts'}
                  className="h-9 w-44 rounded-lg border border-[#1E293B] bg-[#111622] pr-2.5 pl-8 text-xs text-[#F1F5F9] placeholder:text-[#94A3B8]/60"
                />
              </div>
              <select
                aria-label="Aspect Ratio Filter"
                value={aspectFilter}
                onChange={(e) => setAspectFilter(e.target.value as 'all' | 'portrait' | 'landscape')}
                className="h-9 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs font-medium text-[#F1F5F9]"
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

      {/* Organize YouTube Shorts -> Gallery Folder Strip */}
      {(youtubeShortsCount > 0 || organizeNotice) && (
        <div className="flex flex-col justify-between gap-3 rounded-xl border border-[#EC4899]/35 bg-[#111622] px-4 py-3 sm:flex-row sm:items-center">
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
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#EC4899] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#DB2777] disabled:opacity-50 whitespace-nowrap"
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
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#EC4899]/50 bg-[#EC4899]/15 px-3.5 py-1.5 text-xs font-semibold text-pink-200 hover:bg-[#EC4899]/25 whitespace-nowrap"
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
          TAB 1: SHORTS FEED (VIDEOS ONLY — SEPARATED FROM GALLERY PHOTOS)
         ======================================================================== */}
      {activeTab === 'shorts' && (
        <div className="space-y-4">
          {activeFilterCreator && (
            <div className="flex items-center justify-between rounded-xl border border-[#EC4899]/40 bg-[#111622] px-4 py-2.5 text-xs">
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
                {shortsVideos.length > 0 ? 'No Shorts match this filter' : 'Shorts Feed Ready'}
              </h2>
              <p className="mt-2 max-w-lg text-sm text-[#94A3B8]">
                {hasGalleryDir
                  ? 'Grab TikToks or YouTube Shorts via Remote Grab, subscribe to a Creator Feed in Feeds & Channels, or drop vertical videos into your Gallery / Shorts folders.'
                  : 'Set your Shorts & Gallery folder in Settings, or add Creator Feeds inside the Feeds & Channels tab.'}
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setActiveTab('channels')}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#EC4899] px-4 py-2 text-xs font-semibold text-white hover:bg-[#DB2777]"
                >
                  <Users size={15} />
                  Add Creator Feeds
                </button>
                <button
                  type="button"
                  onClick={onGoToSettings}
                  className="inline-flex items-center gap-2 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-4 py-2 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D]"
                >
                  <Settings size={15} />
                  Set Gallery Folder
                </button>
                <button
                  type="button"
                  onClick={onOpenLocalFiles}
                  className="inline-flex items-center gap-2 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-4 py-2 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D]"
                >
                  <FolderOpen size={15} />
                  Open Local Clips
                </button>
              </div>
            </div>
          ) : shortsLayout === 'feed' ? (
            /* Vertical 9:16 TikTok / Shorts Snap Player */
            <div className="relative flex justify-center">
              <div
                ref={feedContainerRef}
                className="h-[calc(100vh-14.5rem)] min-h-[520px] w-full max-w-2xl snap-y snap-mandatory overflow-y-auto rounded-2xl border border-[#1E293B] bg-[#05070B] no-scrollbar"
              >
                {filteredShorts.map((item, idx) => {
                  const isActive = idx === activeIndex;
                  const creator = extractShortsCreatorInfo(item);
                  const badge = getPlatformBadge(creator);
                  const avatarUrl = resolveCreatorAvatar(creator);
                  const cleanTitle = getCleanMediaTitle(item);

                  return (
                    <div
                      key={item.id}
                      data-index={idx}
                      ref={(el) => {
                        slideRefs.current[idx] = el;
                      }}
                      className="relative flex h-full w-full snap-start items-center justify-center p-2 sm:p-4"
                    >
                      <div className="relative flex aspect-[9/16] h-full max-h-full w-auto max-w-full items-center justify-center overflow-hidden rounded-2xl border border-[#1E293B] bg-black shadow-2xl">
                        <video
                          ref={(el) => {
                            videoRefs.current[idx] = el;
                          }}
                          src={Math.abs(idx - activeIndex) <= 1 ? item.streamUrl : undefined}
                          poster={item.thumbUrl || item.artworkUrl}
                          playsInline
                          loop={!autoAdvance}
                          onEnded={() => {
                            if (autoAdvance && idx < filteredShorts.length - 1) {
                              scrollToSlide(idx + 1);
                            }
                          }}
                          muted={muted}
                          preload="metadata"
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

                        {isActive && pausedByTap && (
                          <button
                            type="button"
                            aria-label="Resume Short"
                            onClick={() => {
                              setPausedByTap(false);
                              videoRefs.current[idx]?.play().catch(() => {});
                            }}
                            className="absolute inset-0 flex items-center justify-center bg-black/25 text-white"
                          >
                            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-black/65 backdrop-blur-md">
                              <Play size={26} fill="currentColor" />
                            </div>
                          </button>
                        )}

                        {/* Bottom Gradient + Pinpoint Clickable Creator Channel Link */}
                        <div className="pointer-events-none absolute right-0 bottom-0 left-0 bg-gradient-to-t from-black/95 via-black/55 to-transparent p-4 pr-16">
                          {/* Clickable Channel Attribution (Social-app style pinpoint to channel) */}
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
                            className="pointer-events-auto group/ch mb-2 inline-flex min-h-[44px] max-w-full items-center gap-2.5 rounded-xl pr-2 text-left transition-colors hover:bg-white/10"
                          >
                            {avatarUrl ? (
                              <img
                                src={avatarUrl}
                                alt={creator.name}
                                referrerPolicy="no-referrer"
                                className="h-9 w-9 shrink-0 rounded-full border border-white/25 object-cover"
                              />
                            ) : (
                              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/25 bg-[#EC4899]/80 font-display text-xs font-bold text-white">
                                {creator.name.charAt(0).toUpperCase()}
                              </div>
                            )}
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate font-display text-sm font-bold text-white group-hover/ch:text-[#38BDF8]">
                                  {creator.name}
                                </span>
                                <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${badge.cls}`}>
                                  {badge.label}
                                </span>
                              </div>
                              <p className="truncate font-mono-data text-[11px] text-[#CBD5E1] group-hover/ch:underline">
                                {creator.handle} ·{' '}
                                {creator.platform === 'youtube' ? 'View Channel →' : 'View Creator →'}
                              </p>
                            </div>
                          </button>

                          <p className="line-clamp-2 font-display text-sm font-semibold text-white drop-shadow">
                            {cleanTitle}
                          </p>
                          <p className="mt-0.5 truncate font-mono-data text-[11px] text-[#CBD5E1]">
                            {idx + 1}/{filteredShorts.length} · {item.extension.replace('.', '').toUpperCase()} ·{' '}
                            {formatBytes(item.sizeBytes)}
                          </p>
                        </div>

                        {/* Right Action Rail (>= 44x44px hitboxes) */}
                        <div className="absolute right-2.5 bottom-4 flex flex-col items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => setMuted((m) => !m)}
                            aria-label={muted ? 'Unmute' : 'Mute'}
                            className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white backdrop-blur-md hover:bg-black/80"
                          >
                            {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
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
                            className={`flex h-11 w-11 items-center justify-center rounded-full border backdrop-blur-md transition-colors ${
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
                            className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 font-mono-data text-[11px] font-bold text-white backdrop-blur-md hover:bg-black/80"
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
                            className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white backdrop-blur-md hover:bg-black/80"
                          >
                            <Info size={17} />
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleInspectSpecs(item)}
                            aria-label="Video Specs Inspector"
                            title="Inspect Codec / Resolution Specs"
                            className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white backdrop-blur-md hover:bg-[#EC4899]"
                          >
                            <Activity size={17} />
                          </button>

                          {onEditMetadata && (
                            <button
                              type="button"
                              onClick={() => onEditMetadata(item)}
                              aria-label={`Edit metadata for ${cleanTitle}`}
                              title="Edit Metadata"
                              className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white backdrop-blur-md hover:bg-[#EC4899]"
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
                              className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white backdrop-blur-md hover:bg-black/80"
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
            /* 9:16 Shorts Grid with Clickable Creator Link */
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {filteredShorts.map((item, idx) => {
                const creator = extractShortsCreatorInfo(item);
                const badge = getPlatformBadge(creator);
                const cleanTitle = getCleanMediaTitle(item);
                const thumbSrc = item.thumbUrl || item.artworkUrl;
                return (
                  <div key={item.id} className="group relative text-left">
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

                        <span className={`absolute top-2 left-2 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold backdrop-blur-sm ${badge.cls}`}>
                          <Play size={10} fill="currentColor" />
                          {badge.label}
                        </span>
                      </div>
                      <p className="mt-2 line-clamp-2 text-sm font-medium text-[#F1F5F9]">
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

                    {onEditMetadata && (
                      <button
                        type="button"
                        aria-label={`Edit metadata for ${cleanTitle}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onEditMetadata(item);
                        }}
                        className="absolute top-2 right-2 flex h-8 w-8 items-center justify-center rounded-full bg-black/75 text-[#CBD5E1] opacity-90 backdrop-blur-md transition-opacity hover:bg-[#EC4899] hover:text-white sm:opacity-0 sm:group-hover:opacity-100"
                      >
                        <Edit3 size={13} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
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
                  onChange={(e) => setFeedPlatform(e.target.value as 'auto' | 'youtube' | 'tiktok')}
                  className="h-9 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs font-medium text-[#F1F5F9]"
                >
                  <option value="auto">Auto (YouTube Shorts / TikTok)</option>
                  <option value="youtube">YouTube Shorts</option>
                  <option value="tiktok">TikTok Creator</option>
                </select>
                <input
                  type="text"
                  value={feedQuery}
                  onChange={(e) => setFeedQuery(e.target.value)}
                  placeholder="Add Shorts/TikTok creator feed (@handle, youtube.com/@name/shorts, or tiktok.com/@name)"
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
                <div className="rounded-xl border border-red-500/30 bg-red-950/25 px-4 py-3 text-xs text-red-200">
                  {feedError}
                </div>
              )}

              {creatorFeeds.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#1E293B] bg-[#0B0F18] px-4 py-2.5 text-xs">
                  <span className="text-[#94A3B8]">
                    {creatorFeeds.length} creator {creatorFeeds.length === 1 ? 'feed' : 'feeds'} tracked · Auto-sync 15m
                  </span>
                  <button
                    type="button"
                    disabled={syncingAllFeeds}
                    onClick={() => void handleSyncAllFeeds()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:border-[#EC4899] disabled:opacity-50"
                  >
                    <RefreshCw size={12} className={syncingAllFeeds ? 'animate-spin' : ''} />
                    {syncingAllFeeds ? 'Syncing Feeds...' : 'Sync All Feeds'}
                  </button>
                </div>
              )}

              {mergedCreators.length === 0 ? (
                <div className="rounded-2xl border border-[#1E293B] bg-[#111622] p-12 text-center">
                  <Users size={28} className="mx-auto text-[#EC4899]" />
                  <h2 className="font-display mt-3 text-lg font-semibold text-[#F1F5F9]">
                    No Shorts Creator Feeds Added Yet
                  </h2>
                  <p className="mx-auto mt-1.5 max-w-lg text-sm text-[#94A3B8]">
                    Add any YouTube Shorts channel or TikTok creator above using their{' '}
                    <span className="font-mono-data text-[#CBD5E1]">@handle</span> or profile URL, or
                    organize downloaded clips into creator subfolders.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
                  {mergedCreators.map((creator) => {
                    const feed = creator.feed;
                    const coverBanner = feed?.bannerUrl || creator.localVideos[0]?.thumbUrl || creator.localVideos[0]?.artworkUrl;
                    const avatar = feed?.avatarUrl || resolveCreatorAvatar({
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
                            setCreatorSubTab(creator.localVideos.length > 0 ? 'local' : 'online');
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
                                    : 'bg-[#2563EB] text-white'
                              }`}
                            >
                              {isYouTube ? 'YouTube Shorts' : creator.platform === 'tiktok' ? 'TikTok' : 'Folder Creator'}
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
                                  feed?.subscriberText,
                                  `${creator.localVideos.length} local`,
                                  feed?.shorts.length ? `${feed.shorts.length} online` : '',
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </p>
                              {feed?.description && (
                                <p className="line-clamp-2 pt-1 text-xs text-[#94A3B8]/90">
                                  {feed.description}
                                </p>
                              )}
                            </div>
                          </div>
                        </button>

                        <div className="flex items-center justify-between gap-2 border-t border-[#1E293B] px-4 py-2.5">
                          <div className="flex items-center gap-3">
                            {feed ? (
                              <button
                                type="button"
                                onClick={async () => {
                                  setRefreshingFeedId(feed.id);
                                  await onRefreshCreatorFeed(feed);
                                  setRefreshingFeedId(null);
                                }}
                                className="inline-flex items-center gap-1.5 text-xs text-[#94A3B8] hover:text-white"
                              >
                                <RefreshCw
                                  size={12}
                                  className={refreshingFeedId === feed.id ? 'animate-spin' : ''}
                                />
                                Sync Feed
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={addingFeed}
                                onClick={() =>
                                  void handleAddFeed(
                                    creator.youtubeQuery || creator.handle,
                                    creator.platform === 'tiktok' ? 'tiktok' : 'youtube'
                                  )
                                }
                                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#EC4899] hover:underline"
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
                                className="inline-flex items-center gap-1 text-xs font-medium text-[#EF4444] hover:underline"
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
                              className="inline-flex items-center gap-1 text-xs text-[#94A3B8] hover:text-red-400"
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
                  className="inline-flex items-center gap-2 text-sm font-medium text-[#94A3B8] hover:text-white"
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
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#EF4444] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#DC2626]"
                    >
                      <Youtube size={13} />
                      Open Channel on YouTube Side
                    </button>
                  )}

                  {selectedCreator.feed ? (
                    <button
                      type="button"
                      onClick={async () => {
                        const f = selectedCreator.feed!;
                        setRefreshingFeedId(f.id);
                        await onRefreshCreatorFeed(f);
                        setRefreshingFeedId(null);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D]"
                    >
                      <RefreshCw
                        size={13}
                        className={refreshingFeedId === selectedCreator.feed.id ? 'animate-spin' : ''}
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
                          selectedCreator.platform === 'tiktok' ? 'tiktok' : 'youtube'
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#EC4899] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#DB2777]"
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
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D]"
                    >
                      <ExternalLink size={13} />
                      Profile
                    </a>
                  )}
                </div>
              </div>

              <section className="overflow-hidden rounded-2xl border border-[#1E293B] bg-[#111622]">
                <div className="h-36 w-full overflow-hidden bg-[#07090F] md:h-44">
                  {selectedCreator.feed?.bannerUrl ? (
                    <img
                      src={selectedCreator.feed.bannerUrl}
                      alt={selectedCreator.name}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="h-full w-full bg-gradient-to-r from-[#831843]/40 via-[#111622] to-[#0A0D14]" />
                  )}
                </div>

                <div className="flex flex-col gap-4 p-6 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-4">
                    {selectedCreator.feed?.avatarUrl ? (
                      <img
                        src={selectedCreator.feed.avatarUrl}
                        alt={selectedCreator.name}
                        referrerPolicy="no-referrer"
                        className="h-20 w-20 shrink-0 rounded-full border-2 border-[#1E293B] object-cover"
                      />
                    ) : (
                      <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-full border-2 border-[#1E293B] bg-[#181E2E] font-display text-2xl font-bold text-[#EC4899]">
                        {selectedCreator.name.charAt(0).toUpperCase()}
                      </div>
                    )}
                    <div className="space-y-1">
                      <h2 className="font-display text-2xl font-bold text-white">
                        {selectedCreator.name}
                      </h2>
                      <p className="font-mono-data text-xs text-[#94A3B8]">
                        {[
                          selectedCreator.handle,
                          selectedCreator.feed?.subscriberText,
                          `${selectedCreator.localVideos.length} saved locally`,
                          `${selectedCreator.feed?.shorts.length || 0} online shorts`,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                      {selectedCreator.feed?.description && (
                        <p className="line-clamp-2 max-w-2xl text-xs text-[#CBD5E1]">
                          {selectedCreator.feed.description}
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex gap-1 border-t border-[#1E293B] px-6 py-2">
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
                    Latest Online Shorts ({selectedCreator.feed?.shorts.length || 0})
                  </button>
                </div>
              </section>

              {creatorSubTab === 'local' ? (
                selectedCreator.localVideos.length === 0 ? (
                  <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-10 text-center text-sm text-[#94A3B8]">
                    No local Shorts saved for {selectedCreator.handle} yet. Grab clips from the
                    Latest Online Shorts tab.
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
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
              ) : !selectedCreator.feed || selectedCreator.feed.shorts.length === 0 ? (
                <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-10 text-center text-sm text-[#94A3B8]">
                  No online Shorts found for this feed yet. Click Subscribe / Refresh Feed above.
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                  {selectedCreator.feed.shorts.map((v) => (
                    <div
                      key={v.videoId}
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
                          className="text-[11px] font-medium text-[#F1F5F9] hover:text-white"
                        >
                          Watch
                        </button>
                        {onQueueRemoteGrab && (
                          <button
                            type="button"
                            onClick={() => {
                              setGrabbedMap((prev) => ({ ...prev, [v.videoId]: true }));
                              onQueueRemoteGrab(v.url, v.title);
                            }}
                            className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                              grabbedMap[v.videoId]
                                ? 'text-emerald-400'
                                : 'text-[#38BDF8] hover:text-white'
                            }`}
                          >
                            {grabbedMap[v.videoId] ? (
                              <>
                                <Check size={11} /> Sent
                              </>
                            ) : (
                              <>
                                <DownloadCloud size={11} /> Grab
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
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
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {filteredPhotos.map((item) => {
              const cleanTitle = getCleanMediaTitle(item);
              return (
                <div key={item.id} className="group relative text-left">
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
                    className="absolute top-2 right-2 flex h-8 w-8 items-center justify-center rounded-full bg-black/75 text-[#CBD5E1] opacity-90 backdrop-blur-md transition-opacity hover:bg-[#EC4899] hover:text-white sm:opacity-0 sm:group-hover:opacity-100"
                  >
                    <Activity size={13} />
                  </button>
                </div>
              );
            })}
          </div>
        )
      )}

      {/* Online Short Preview Modal (for Feeds & Channels) */}
      {activeOnlineShort && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-[#05070B]/95 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-label={activeOnlineShort.video.title}
        >
          <div className="flex items-center justify-between gap-4 border-b border-[#1E293B] px-5 py-3">
            <div className="min-w-0">
              <p className="truncate font-display text-base font-semibold text-white">
                {activeOnlineShort.video.title}
              </p>
              <p className="truncate text-xs text-[#94A3B8]">
                {activeOnlineShort.creatorName} ({activeOnlineShort.creatorHandle})
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {onQueueRemoteGrab && (
                <button
                  type="button"
                  onClick={() => onQueueRemoteGrab(activeOnlineShort.video.url, activeOnlineShort.video.title)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1D4ED8]"
                >
                  <DownloadCloud size={14} />
                  Grab Short to Gallery
                </button>
              )}
              <a
                href={activeOnlineShort.video.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9]"
              >
                <ExternalLink size={13} />
                Open Link
              </a>
              <button
                type="button"
                onClick={() => setActiveOnlineShort(null)}
                className="rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#94A3B8] hover:text-white"
              >
                Close
              </button>
            </div>
          </div>

          <div className="flex flex-1 items-center justify-center bg-black p-4">
            <iframe
              src={`https://www.youtube-nocookie.com/embed/${activeOnlineShort.video.videoId}?autoplay=1&rel=0`}
              title={activeOnlineShort.video.title}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
              allowFullScreen
              className="aspect-[9/16] h-full max-h-[82vh] w-auto rounded-xl border border-[#1E293B]"
            />
          </div>
        </div>
      )}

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
            className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/95 p-4 backdrop-blur-md"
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
};
