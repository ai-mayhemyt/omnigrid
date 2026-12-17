import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Bell,
  Check,
  Clock,
  DownloadCloud,
  ExternalLink,
  Film,
  Folder,
  FolderOpen,
  Link2,
  ListPlus,
  Music,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Settings,
  Star,
  Trash2,
  UserCheck,
  UserPlus,
  X,
  Youtube,
} from 'lucide-react';
import {
  BridgeSettings,
  BridgeVerifyResponse,
  MediaItem,
  ShortsFeedVideo,
  YouTubeChannel,
  YouTubeChannelSearchCandidate,
  YouTubeQueueEntry,
  YouTubeVideo,
} from '../types/omnigrid';
import { grabMedia, searchYouTubeChannels } from '../services/bridge';
import {
  extractYouTubeVideoId,
  formatBytes,
  getCleanMediaTitle,
  groupYouTubeFolderByChannel,
  isShortOrSocialVideoUrl,
  YouTubeFolderGroup,
} from '../utils/format';
import {
  findSimilarChannelNameGroups,
  matchFolderToChannel,
  normalizeChannelToken,
  rankChannelsForQuery,
  resolveVideoChannel as resolveVideoChannelStrict,
} from '../utils/youtubeChannelMatching';
import { MediaArtwork } from './MediaArtwork';

interface YouTubeViewProps {
  channels: YouTubeChannel[];
  downloadedVideos: MediaItem[];
  youtubeFolderHint: string;
  serverYoutubeDir: string;
  bridgeSettings: BridgeSettings;
  connectedServer: BridgeVerifyResponse | null;
  onAddChannel: (channel: YouTubeChannel) => void;
  onUpdateChannel?: (channelId: string, patch: Partial<YouTubeChannel>) => void;
  onReplaceChannel?: (oldChannelId: string, newChannel: YouTubeChannel) => void;
  onRemoveChannel: (channelId: string) => void;
  onRefreshChannel: (channel: YouTubeChannel) => Promise<void>;
  onGoToSettings: () => void;
  onOpenLocalVideos: () => void;
  onPlayDownloadedVideo: (item: MediaItem) => void;
  onRefreshCatalog: () => void;
  folderChannelOverrides?: Record<string, string>;
  videoChannelOverrides?: Record<string, string>;
  onAssignFolderChannel?: (folderName: string, channelId: string | null) => void;
  onAssignVideoChannel?: (videoId: string, channelId: string | null) => void;
  onAssignManyVideoChannels?: (videoIds: string[], channelId: string | null) => void;
  ytWatchQueue?: YouTubeQueueEntry[];
  onChangeYtWatchQueue?: (next: YouTubeQueueEntry[]) => void;
  requestedChannelQuery?: string | null;
  onClearRequestedChannel?: () => void;
}

interface ActiveEmbed {
  videoId: string;
  title: string;
  channelTitle: string;
  url: string;
  isLive?: boolean;
  isShort?: boolean;
}

const YT_WATCH_QUEUE_KEY = 'omnigrid_yt_queue_v1';

const GENERIC_FOLDER_NAMES = new Set([
  'youtube',
  'youtube uploads',
  'library root',
  'downloads',
  'videos',
]);

function normalizeName(val: string): string {
  return normalizeChannelToken(val);
}

export const YouTubeView: React.FC<YouTubeViewProps> = React.memo(({
  channels,
  downloadedVideos,
  youtubeFolderHint,
  serverYoutubeDir,
  bridgeSettings,
  connectedServer,
  onAddChannel,
  onUpdateChannel,
  onReplaceChannel,
  onRemoveChannel,
  onRefreshChannel,
  onGoToSettings,
  onOpenLocalVideos,
  onPlayDownloadedVideo,
  onRefreshCatalog,
  folderChannelOverrides = {},
  videoChannelOverrides = {},
  onAssignFolderChannel,
  onAssignVideoChannel,
  onAssignManyVideoChannels,
  ytWatchQueue,
  onChangeYtWatchQueue,
  requestedChannelQuery,
  onClearRequestedChannel,
}) => {
  const [tab, setTab] = useState<'recent' | 'channels' | 'videos' | 'shorts' | 'live' | 'queue'>(
    'recent'
  );
  const [channelFilter, setChannelFilter] = useState<'all' | 'favorites' | 'following'>('all');
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(null);
  const [selectedFolderOnly, setSelectedFolderOnly] = useState<YouTubeFolderGroup | null>(null);
  const [channelSubTab, setChannelSubTab] = useState<
    'downloaded' | 'videos' | 'shorts' | 'live' | 'about'
  >('downloaded');

  const [channelQuery, setChannelQuery] = useState('');
  const [addingChannel, setAddingChannel] = useState(false);
  const [isSyncingFolders, setIsSyncingFolders] = useState(false);
  const [syncingFollowed, setSyncingFollowed] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);

  const [linkingTarget, setLinkingTarget] = useState<
    | { kind: 'folder'; folderName: string; currentChannelId?: string | null }
    | { kind: 'video'; item: MediaItem; currentChannelId?: string | null }
    | { kind: 'videos'; items: MediaItem[]; currentChannelId?: string | null }
    | { kind: 'channel'; channel: YouTubeChannel; currentChannelId?: string | null }
    | null
  >(null);
  const [linkQuery, setLinkQuery] = useState('');
  const [linkFetching, setLinkFetching] = useState(false);
  const [searchingYt, setSearchingYt] = useState(false);
  const [ytSearchResults, setYtSearchResults] = useState<YouTubeChannelSearchCandidate[]>([]);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [batchSelectMode, setBatchSelectMode] = useState(false);
  const [selectedVideoIds, setSelectedVideoIds] = useState<string[]>([]);

  const [liveUrlInput, setLiveUrlInput] = useState('');
  const [recentSearch, setRecentSearch] = useState('');
  const [recentSort, setRecentSort] = useState<'recent' | 'title' | 'size'>('recent');
  const [recentVisibleCount, setRecentVisibleCount] = useState(48);
  const [feedSearch, setFeedSearch] = useState('');

  useEffect(() => {
    setRecentVisibleCount(48);
  }, [recentSearch, recentSort, tab]);
  const [feedChannelFilter, setFeedChannelFilter] = useState<string>('all');
  const [shortsFeedSearch, setShortsFeedSearch] = useState('');
  const [shortsChannelFilter, setShortsChannelFilter] = useState<string>('all');
  const [activeEmbed, setActiveEmbed] = useState<ActiveEmbed | null>(null);
  const [grabStatusMap, setGrabStatusMap] = useState<Record<string, 'queued' | 'error'>>({});
  const [grabNotice, setGrabNotice] = useState<string | null>(null);
  const [ytQueue, setYtQueue] = useState<YouTubeQueueEntry[]>(() => {
    if (Array.isArray(ytWatchQueue)) return ytWatchQueue;
    try {
      const raw = localStorage.getItem(YT_WATCH_QUEUE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const hydratedQueueSigRef = useRef<string>('');

  useEffect(() => {
    if (!Array.isArray(ytWatchQueue)) return;
    const sig = JSON.stringify(ytWatchQueue);
    if (sig === hydratedQueueSigRef.current) return;
    hydratedQueueSigRef.current = sig;
    setYtQueue(ytWatchQueue);
  }, [ytWatchQueue]);

  useEffect(() => {
    try {
      localStorage.setItem(YT_WATCH_QUEUE_KEY, JSON.stringify(ytQueue));
    } catch {
      // ignore storage errors
    }
    if (!onChangeYtWatchQueue) return;
    const sig = JSON.stringify(ytQueue);
    if (sig === hydratedQueueSigRef.current) return;
    hydratedQueueSigRef.current = sig;
    onChangeYtWatchQueue(ytQueue);
  }, [ytQueue, onChangeYtWatchQueue]);

  const ytQueueIds = useMemo(() => new Set(ytQueue.map((q) => q.videoId)), [ytQueue]);

  const toggleVideoSelection = (videoId: string) => {
    setSelectedVideoIds((prev) =>
      prev.includes(videoId) ? prev.filter((id) => id !== videoId) : [...prev, videoId]
    );
  };

  const toggleWatchQueue = (entry: Omit<YouTubeQueueEntry, 'addedAt'>) => {
    setYtQueue((prev) => {
      const exists = prev.some((q) => q.videoId === entry.videoId);
      if (exists) return prev.filter((q) => q.videoId !== entry.videoId);
      return [{ ...entry, addedAt: Date.now() }, ...prev];
    });
  };

  const attemptedFolderSyncRef = useRef<Set<string>>(new Set());

  const recentDownloadedVideos = useMemo(() => {
    const q = recentSearch.trim().toLowerCase();
    const base = !q
      ? downloadedVideos
      : downloadedVideos.filter((v) => {
          const clean = getCleanMediaTitle(v).toLowerCase();
          return (
            clean.includes(q) ||
            v.title.toLowerCase().includes(q) ||
            (v.artist || '').toLowerCase().includes(q) ||
            v.relativePath.toLowerCase().includes(q)
          );
        });
    return [...base].sort((a, b) => {
      if (recentSort === 'title') {
        return getCleanMediaTitle(a).localeCompare(getCleanMediaTitle(b), undefined, {
          numeric: true,
          sensitivity: 'base',
        });
      }
      if (recentSort === 'size') {
        return (b.sizeBytes || 0) - (a.sizeBytes || 0);
      }
      return (Date.parse(b.modifiedAt) || 0) - (Date.parse(a.modifiedAt) || 0);
    });
  }, [downloadedVideos, recentSearch, recentSort]);

  const folderGroups = useMemo(
    () => groupYouTubeFolderByChannel(downloadedVideos, youtubeFolderHint),
    [downloadedVideos, youtubeFolderHint]
  );

  const channelById = useMemo(
    () => new Map(channels.map((c) => [c.channelId, c])),
    [channels]
  );

  const similarChannelIds = useMemo(() => findSimilarChannelNameGroups(channels), [channels]);

  // Pair folder groups with manually overridden or strictly auto-matched YouTubeChannel profiles
  const folderChannelPairs = useMemo(() => {
    const matchedChannelIds = new Set<string>();
    const pairs = folderGroups.map((group) => {
      const folderKey = group.channelName.trim().toLowerCase();
      const overrideId = folderChannelOverrides[folderKey];
      let matched: YouTubeChannel | undefined;
      if (overrideId === '__unlinked__') {
        matched = undefined;
      } else if (overrideId) {
        matched = channelById.get(overrideId) || matchFolderToChannel(group.channelName, channels);
      } else {
        matched = matchFolderToChannel(group.channelName, channels);
      }
      if (matched) matchedChannelIds.add(matched.channelId);
      return { group, channel: matched || null, isManualOverride: Boolean(overrideId) };
    });
    const extraFollowedChannels = channels.filter((c) => !matchedChannelIds.has(c.channelId));
    return { pairs, extraFollowedChannels };
  }, [folderGroups, channels, channelById, folderChannelOverrides]);

  const folderChannelByVideoId = useMemo(() => {
    const map = new Map<string, YouTubeChannel>();
    for (const pair of folderChannelPairs.pairs) {
      if (!pair.channel) continue;
      for (const vid of pair.group.videos) {
        map.set(vid.id, pair.channel);
      }
    }
    return map;
  }, [folderChannelPairs]);

  const resolveVideoChannel = (item: MediaItem): YouTubeChannel | null =>
    resolveVideoChannelStrict(item, {
      channelById,
      folderChannelByVideoId,
      videoChannelOverrides,
    });

  // Automatically enrich newly discovered YouTube folder subfolders with real YouTube channel data
  useEffect(() => {
    let cancelled = false;
    const missing = folderGroups.filter((g) => {
      const lower = g.channelName.trim().toLowerCase();
      if (GENERIC_FOLDER_NAMES.has(lower)) return false;
      if (folderChannelOverrides[lower]) return false;
      if (attemptedFolderSyncRef.current.has(lower)) return false;
      return !matchFolderToChannel(g.channelName, channels);
    });

    if (missing.length === 0) return;

    const enrichNext = async () => {
      setIsSyncingFolders(true);
      for (const group of missing.slice(0, 6)) {
        if (cancelled) break;
        const lower = group.channelName.trim().toLowerCase();
        attemptedFolderSyncRef.current.add(lower);
        try {
          const res = await fetch(
            `/api/youtube/channel?q=${encodeURIComponent(group.channelName)}`
          );
          if (res.ok && !cancelled) {
            const ch = (await res.json()) as YouTubeChannel;
            onAddChannel(ch);
          }
        } catch {
          // Keep folder-only representation if YouTube lookup fails
        }
      }
      if (!cancelled) setIsSyncingFolders(false);
    };

    enrichNext();
    return () => {
      cancelled = true;
    };
  }, [folderGroups, channels, folderChannelOverrides, onAddChannel]);

  const selectedChannel = useMemo(
    () => channels.find((c) => c.channelId === selectedChannelId) || null,
    [channels, selectedChannelId]
  );

  const liveChannels = useMemo(() => channels.filter((c) => c.isLive && c.liveStream), [channels]);

  const sortedChannels = useMemo(
    () =>
      [...channels].sort((a, b) => {
        const favDiff = Number(Boolean(b.isFavorite)) - Number(Boolean(a.isFavorite));
        if (favDiff !== 0) return favDiff;
        const folDiff = Number(b.isFollowing !== false) - Number(a.isFollowing !== false);
        if (folDiff !== 0) return folDiff;
        return a.title.localeCompare(b.title);
      }),
    [channels]
  );

  const allLatestVideos = useMemo(() => {
    const combined: Array<{ channel: YouTubeChannel; video: YouTubeVideo }> = [];
    for (const ch of sortedChannels) {
      if (ch.isFollowing === false) continue;
      for (const vid of ch.videos || []) {
        combined.push({ channel: ch, video: vid });
      }
    }
    return combined.sort((a, b) => b.video.publishedAt.localeCompare(a.video.publishedAt));
  }, [sortedChannels]);

  const allChannelShorts = useMemo(() => {
    const combined: Array<{ channel: YouTubeChannel; short: ShortsFeedVideo }> = [];
    const seen = new Set<string>();
    for (const ch of sortedChannels) {
      for (const s of ch.shorts || []) {
        if (!s.videoId || seen.has(s.videoId)) continue;
        seen.add(s.videoId);
        combined.push({ channel: ch, short: s });
      }
    }
    return combined;
  }, [sortedChannels]);

  const localShortsItems = useMemo(
    () =>
      downloadedVideos.filter(
        (v) =>
          v.isShort ||
          /#shorts?\b/i.test(v.title) ||
          (v.relativePath || '').toLowerCase().includes('/shorts/')
      ),
    [downloadedVideos]
  );

  const feedChannelOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of allLatestVideos) {
      if (!map.has(entry.channel.channelId)) {
        map.set(entry.channel.channelId, entry.channel.title);
      }
    }
    return Array.from(map.entries()).map(([id, title]) => ({ id, title }));
  }, [allLatestVideos]);

  const filteredLatestVideos = useMemo(() => {
    const q = feedSearch.trim().toLowerCase();
    return allLatestVideos.filter(({ channel, video }) => {
      if (feedChannelFilter !== 'all' && channel.channelId !== feedChannelFilter) return false;
      if (!q) return true;
      return (
        video.title.toLowerCase().includes(q) ||
        channel.title.toLowerCase().includes(q) ||
        channel.handle.toLowerCase().includes(q)
      );
    });
  }, [allLatestVideos, feedSearch, feedChannelFilter]);

  const shortsChannelOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of allChannelShorts) {
      if (!map.has(entry.channel.channelId)) {
        map.set(entry.channel.channelId, entry.channel.title);
      }
    }
    return Array.from(map.entries()).map(([id, title]) => ({ id, title }));
  }, [allChannelShorts]);

  const filteredChannelShorts = useMemo(() => {
    if (shortsChannelFilter === '__local__') return [];
    const q = shortsFeedSearch.trim().toLowerCase();
    return allChannelShorts.filter(({ channel, short }) => {
      if (shortsChannelFilter !== 'all' && channel.channelId !== shortsChannelFilter) return false;
      if (!q) return true;
      return (
        short.title.toLowerCase().includes(q) ||
        channel.title.toLowerCase().includes(q) ||
        channel.handle.toLowerCase().includes(q)
      );
    });
  }, [allChannelShorts, shortsFeedSearch, shortsChannelFilter]);

  const filteredLocalShorts = useMemo(() => {
    if (shortsChannelFilter !== 'all' && shortsChannelFilter !== '__local__') return [];
    const q = shortsFeedSearch.trim().toLowerCase();
    if (!q) return localShortsItems;
    return localShortsItems.filter(
      (item) =>
        getCleanMediaTitle(item).toLowerCase().includes(q) ||
        item.title.toLowerCase().includes(q) ||
        (item.relativePath || '').toLowerCase().includes(q)
    );
  }, [localShortsItems, shortsFeedSearch, shortsChannelFilter]);

  const channelDownloadedVideos = useMemo(() => {
    if (!selectedChannel) return [];
    const seen = new Set<string>();
    const out: MediaItem[] = [];
    const targetTitleNorm = normalizeName(selectedChannel.title);
    const targetHandleNorm = normalizeName(selectedChannel.handle);

    for (const v of downloadedVideos) {
      const vidOverride = videoChannelOverrides[v.id];
      if (vidOverride) {
        if (vidOverride === selectedChannel.channelId && !seen.has(v.id)) {
          seen.add(v.id);
          out.push(v);
        }
        continue;
      }

      const folderMatched = folderChannelByVideoId.get(v.id);
      if (folderMatched) {
        if (folderMatched.channelId === selectedChannel.channelId && !seen.has(v.id)) {
          seen.add(v.id);
          out.push(v);
        }
        continue;
      }

      // Only fallback to exact normalized artist/path-segment match (never loose substring collisions)
      const artistNorm = normalizeName(v.artist || '');
      const segments = (v.relativePath || v.filename || '').split(/[\\/]/).filter(Boolean);
      const exactSegmentMatch = segments.some((seg) => {
        const segNorm = normalizeName(seg);
        return (
          segNorm.length > 0 &&
          (segNorm === targetTitleNorm || (targetHandleNorm && segNorm === targetHandleNorm))
        );
      });
      if (
        ((artistNorm && (artistNorm === targetTitleNorm || artistNorm === targetHandleNorm)) ||
          exactSegmentMatch) &&
        !seen.has(v.id)
      ) {
        seen.add(v.id);
        out.push(v);
      }
    }

    return out;
  }, [selectedChannel, downloadedVideos, videoChannelOverrides, folderChannelByVideoId]);

  const selectedChannelFolderName = useMemo(() => {
    if (!selectedChannel) return null;
    return (
      folderChannelPairs.pairs.find((p) => p.channel?.channelId === selectedChannel.channelId)?.group
        .channelName || null
    );
  }, [selectedChannel, folderChannelPairs]);

  const openLinkModal = (
    target:
      | { kind: 'folder'; folderName: string; currentChannelId?: string | null }
      | { kind: 'video'; item: MediaItem; currentChannelId?: string | null }
      | { kind: 'videos'; items: MediaItem[]; currentChannelId?: string | null }
      | { kind: 'channel'; channel: YouTubeChannel; currentChannelId?: string | null }
  ) => {
    setLinkQuery('');
    setLinkError(null);
    setYtSearchResults([]);
    setLinkingTarget(target);
  };

  const applyChannelLink = (channelId: string | null) => {
    if (!linkingTarget) return;
    if (linkingTarget.kind === 'folder') {
      onAssignFolderChannel?.(linkingTarget.folderName, channelId);
      if (channelId && channelId !== '__unlinked__') {
        setSelectedFolderOnly(null);
      }
    } else if (linkingTarget.kind === 'video') {
      onAssignVideoChannel?.(linkingTarget.item.id, channelId);
    } else if (linkingTarget.kind === 'videos') {
      const ids = linkingTarget.items.map((it) => it.id);
      if (onAssignManyVideoChannels) {
        onAssignManyVideoChannels(ids, channelId);
      } else {
        ids.forEach((id) => onAssignVideoChannel?.(id, channelId));
      }
      setSelectedVideoIds([]);
      setBatchSelectMode(false);
    } else if (linkingTarget.kind === 'channel' && channelId) {
      const targetCh = channelById.get(channelId);
      if (targetCh) {
        onReplaceChannel?.(linkingTarget.channel.channelId, targetCh);
        if (selectedChannelId === linkingTarget.channel.channelId) {
          setSelectedChannelId(targetCh.channelId);
        }
      }
    }
    setLinkingTarget(null);
    setLinkQuery('');
    setYtSearchResults([]);
    setLinkError(null);
  };

  const handleSearchYouTubeMatches = async (overrideQuery?: string) => {
    const clean = (overrideQuery ?? linkQuery).trim();
    if (!clean) return;
    setSearchingYt(true);
    setLinkError(null);
    try {
      const matches = await searchYouTubeChannels(clean);
      setYtSearchResults(matches);
      if (matches.length === 0) {
        setLinkError('No matching YouTube channels found. Try pasting the exact UC... Channel ID or @handle.');
      }
    } catch (err) {
      setLinkError(err instanceof Error ? err.message : 'YouTube channel search failed.');
    } finally {
      setSearchingYt(false);
    }
  };

  const resolveAndLinkChannelQuery = async (rawQuery: string) => {
    const clean = rawQuery.trim();
    if (!clean || !linkingTarget) return;
    setLinkFetching(true);
    setLinkError(null);
    try {
      const res = await fetch(`/api/youtube/channel?q=${encodeURIComponent(clean)}&refresh=1`);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Channel lookup failed (${res.status})`);
      }
      const ch: YouTubeChannel = { ...(data as YouTubeChannel), isFollowing: true };
      if (linkingTarget.kind === 'channel') {
        onReplaceChannel?.(linkingTarget.channel.channelId, ch);
        if (selectedChannelId === linkingTarget.channel.channelId) {
          setSelectedChannelId(ch.channelId);
        }
        setLinkingTarget(null);
        setLinkQuery('');
        setYtSearchResults([]);
        setLinkError(null);
      } else {
        onAddChannel(ch);
        applyChannelLink(ch.channelId);
      }
    } catch (err) {
      setLinkError(err instanceof Error ? err.message : 'Unable to locate YouTube channel.');
    } finally {
      setLinkFetching(false);
    }
  };

  const handleFetchAndLinkChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    await resolveAndLinkChannelQuery(linkQuery);
  };

  const fetchAndAddChannel = async (query: string) => {
    const clean = query.trim();
    if (!clean) return;
    setAddingChannel(true);
    setAddError(null);
    try {
      const res = await fetch(`/api/youtube/channel?q=${encodeURIComponent(clean)}`);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Failed to load channel (${res.status})`);
      }
      const ch: YouTubeChannel = {
        ...(data as YouTubeChannel),
        isFollowing: true,
      };
      onAddChannel(ch);
      setChannelQuery('');
      setSelectedFolderOnly(null);
      setSelectedChannelId(ch.channelId);
      setChannelSubTab('videos');
    } catch (err) {
      setAddError(err instanceof Error ? err.message : 'Unable to fetch YouTube channel.');
    } finally {
      setAddingChannel(false);
    }
  };

  // Pinpoint navigation from a YouTube Short directly to its creator's channel page
  useEffect(() => {
    const q = requestedChannelQuery?.trim();
    if (!q) return;
    const normQ = normalizeName(q.replace(/^@/, ''));
    const existing = channels.find((ch) => {
      const nTitle = normalizeName(ch.title);
      const nHandle = normalizeName(ch.handle.replace(/^@/, ''));
      return (
        ch.channelId === q ||
        ch.url === q ||
        (normQ.length > 0 && (nTitle === normQ || nHandle === normQ || nTitle.includes(normQ) || normQ.includes(nTitle)))
      );
    });
    setTab('channels');
    if (existing) {
      setSelectedFolderOnly(null);
      setSelectedChannelId(existing.channelId);
      setChannelSubTab(existing.videos?.length ? 'videos' : 'downloaded');
    } else {
      void fetchAndAddChannel(q);
    }
    onClearRequestedChannel?.();
  }, [requestedChannelQuery, channels]);

  const handleSyncAllFolderChannels = async () => {
    setIsSyncingFolders(true);
    setAddError(null);
    for (const group of folderGroups) {
      if (GENERIC_FOLDER_NAMES.has(group.channelName.trim().toLowerCase())) continue;
      try {
        const res = await fetch(
          `/api/youtube/channel?q=${encodeURIComponent(group.channelName)}&refresh=1`
        );
        if (res.ok) {
          const ch = (await res.json()) as YouTubeChannel;
          onAddChannel(ch);
        }
      } catch {
        // Continue syncing remaining folders
      }
    }
    setIsSyncingFolders(false);
  };

  const handleSyncFollowedChannels = async () => {
    const followed = channels.filter((c) => c.isFollowing !== false);
    if (followed.length === 0) return;
    setSyncingFollowed(true);
    try {
      for (const ch of followed) {
        await onRefreshChannel(ch);
      }
    } finally {
      setSyncingFollowed(false);
    }
  };

  const handleGrabToMediaGrabber = async (
    videoUrl: string,
    key: string,
    title?: string,
    mode: 'video' | 'audio' = 'video'
  ) => {
    setAddError(null);
    setGrabNotice(null);
    const isShort =
      mode === 'video' &&
      (isShortOrSocialVideoUrl(videoUrl) || (title ? /#shorts?\b/i.test(title) : false));
    const targetLibrary: 'gallery' | 'youtube' | 'music' =
      mode === 'audio' ? 'music' : isShort ? 'gallery' : 'youtube';
    try {
      await grabMedia(bridgeSettings, {
        url: videoUrl,
        mode,
        target_library: targetLibrary,
        format_preset: mode === 'audio' ? 'audio-mp3' : isShort ? 'shorts-vertical' : 'best-mp4',
        options: {
          embed_subtitles: mode === 'video',
          sponsorblock: mode === 'video',
          playlist_mode: 'single',
          target_library: targetLibrary,
          destination: targetLibrary,
          is_short: isShort,
          title,
        },
      });
      setGrabStatusMap((prev) => ({ ...prev, [key]: 'queued' }));
      setGrabNotice(
        `Queued ${title ? `"${title}"` : 'video'} to ${
          connectedServer?.can_download ? 'MediaGrabber Bridge' : 'OmniGrid Server'
        } (${targetLibrary}).`
      );
      setTimeout(() => onRefreshCatalog(), 3000);
    } catch (err) {
      setGrabStatusMap((prev) => ({ ...prev, [key]: 'error' }));
      setAddError(err instanceof Error ? err.message : 'Grab to Server failed.');
    }
  };

  const handleOpenLiveUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const vid = extractYouTubeVideoId(liveUrlInput.trim());
    if (!vid) {
      setAddError('Enter a valid YouTube watch, live, shorts, or youtu.be URL.');
      return;
    }
    setAddError(null);
    setActiveEmbed({
      videoId: vid,
      title: 'YouTube Live / Video Stream',
      channelTitle: 'YouTube Direct',
      url: liveUrlInput.trim(),
      isLive: liveUrlInput.toLowerCase().includes('live'),
    });
    setLiveUrlInput('');
  };

  const formatDate = (iso: string) => {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
    } catch {
      return '';
    }
  };

  const totalChannelsCount =
    folderChannelPairs.pairs.length + folderChannelPairs.extraFollowedChannels.length;

  return (
    <div className="space-y-6 pb-10">
      {!selectedChannel && !selectedFolderOnly ? (
        <>
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h1 className="font-display text-2xl font-bold text-[#F1F5F9]">
                YouTube Downloads & Channels
              </h1>
              <p className="text-xs text-[#94A3B8]">
                Shows all MediaGrabber downloads in your YouTube folder newest-first, groups channel
                subfolders, and syncs live YouTube channel data.
              </p>
            </div>

            <div className="flex max-w-full items-center gap-1 overflow-x-auto no-scrollbar rounded-lg border border-[#1E293B] bg-[#111622] p-1 self-start sm:flex-wrap">
              {(
                [
                  { id: 'recent', label: `Recently Added (${recentDownloadedVideos.length})` },
                  { id: 'channels', label: `Channels (${totalChannelsCount})` },
                  { id: 'videos', label: 'YouTube Feed' },
                  {
                    id: 'shorts',
                    label: `Shorts (${allChannelShorts.length + localShortsItems.length})`,
                  },
                  { id: 'live', label: `Live (${liveChannels.length})` },
                  { id: 'queue', label: `Watch Queue (${ytQueue.length})` },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    tab === t.id
                      ? 'bg-[#EF4444] text-white'
                      : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {/* Configured YouTube Folder Status Strip */}
          <div className="flex flex-col justify-between gap-3 rounded-xl border border-[#1E293B] bg-[#111622] p-4 sm:flex-row sm:items-center">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#EF4444]/15 text-[#EF4444]">
                <Folder size={18} />
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-[#F1F5F9]">
                  YouTube Server Folder:{' '}
                  <span className="font-mono-data text-[#F87171]">
                    {serverYoutubeDir || youtubeFolderHint || 'Not configured'}
                  </span>
                </p>
                <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                  {recentDownloadedVideos.length} downloaded videos · {folderGroups.length} folder
                  groups
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onGoToSettings}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#EF4444] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#DC2626] whitespace-nowrap shrink-0"
              >
                <Settings size={14} />
                {serverYoutubeDir ? 'Change Server Folder' : 'Set YouTube Folder'}
              </button>
              <button
                type="button"
                onClick={onRefreshCatalog}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3.5 py-2 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D] whitespace-nowrap shrink-0"
              >
                <RefreshCw size={13} />
                Rescan
              </button>
              <button
                type="button"
                onClick={onOpenLocalVideos}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3.5 py-2 text-xs font-medium text-[#94A3B8] hover:text-white whitespace-nowrap shrink-0"
              >
                <FolderOpen size={13} />
                Add Local Videos
              </button>
              {folderGroups.length > 0 && (
                <button
                  type="button"
                  disabled={isSyncingFolders}
                  onClick={handleSyncAllFolderChannels}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3.5 py-2 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D] disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <RefreshCw size={13} className={isSyncingFolders ? 'animate-spin' : ''} />
                  {isSyncingFolders ? 'Syncing...' : 'Match Channels'}
                </button>
              )}
            </div>
          </div>

          {/* Add Channel + Watch Direct Live URL Strip */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                fetchAndAddChannel(channelQuery);
              }}
              className="flex flex-col gap-2 rounded-xl border border-[#1E293B] bg-[#111622] p-3 sm:flex-row"
            >
              <input
                type="text"
                value={channelQuery}
                onChange={(e) => setChannelQuery(e.target.value)}
                placeholder="Sync any YouTube channel (@handle, URL, or UC...)"
                className="h-9 min-w-0 flex-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-sm text-[#F1F5F9] placeholder:text-[#94A3B8]/60"
              />
              <button
                type="submit"
                disabled={addingChannel}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-4 text-xs font-semibold text-[#F1F5F9] hover:border-[#EF4444] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Plus size={14} />
                {addingChannel ? 'Syncing...' : 'Add Channel'}
              </button>
            </form>

            <form
              onSubmit={handleOpenLiveUrl}
              className="flex flex-col gap-2 rounded-xl border border-[#1E293B] bg-[#111622] p-3 sm:flex-row"
            >
              <input
                type="url"
                value={liveUrlInput}
                onChange={(e) => setLiveUrlInput(e.target.value)}
                placeholder="Watch any YouTube Live or Video URL..."
                className="h-9 min-w-0 flex-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-sm text-[#F1F5F9] placeholder:text-[#94A3B8]/60"
              />
              <button
                type="submit"
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-4 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D] whitespace-nowrap shrink-0"
              >
                <Play size={14} />
                Watch Stream
              </button>
            </form>
          </div>

          {addError && (
            <div className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-950/25 px-4 py-3 text-xs text-red-200">
              <AlertCircle size={15} className="shrink-0 text-red-400" />
              <span>{addError}</span>
            </div>
          )}

          {grabNotice && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-950/20 px-4 py-3 text-xs text-emerald-200">
              <span>{grabNotice}</span>
              <button
                type="button"
                onClick={() => setGrabNotice(null)}
                className="text-emerald-300 hover:text-white"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* TAB 1: RECENTLY ADDED FROM YOUTUBE FOLDER */}
          {tab === 'recent' && (
            <div className="space-y-6">
              {liveChannels.length > 0 && (
                <div className="space-y-3">
                  <h2 className="flex items-center gap-2 font-display text-sm font-semibold text-[#F1F5F9]">
                    <Radio size={14} className="text-[#EF4444]" />
                    Live Channels Right Now
                  </h2>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {liveChannels.map((ch) => {
                      const live = ch.liveStream!;
                      return (
                        <button
                          key={`recent_live_${ch.channelId}`}
                          type="button"
                          onClick={() =>
                            setActiveEmbed({
                              videoId: live.videoId,
                              title: live.title,
                              channelTitle: ch.title,
                              url: `https://www.youtube.com/watch?v=${live.videoId}`,
                              isLive: true,
                            })
                          }
                          className="group flex items-center gap-3 rounded-xl border border-[#EF4444]/40 bg-[#111622] p-3 text-left hover:border-[#EF4444]"
                        >
                          <img
                            src={live.thumbnailUrl}
                            alt={live.title}
                            referrerPolicy="no-referrer"
                            className="aspect-video w-28 shrink-0 rounded-lg object-cover"
                          />
                          <div className="min-w-0">
                            <span className="inline-flex items-center gap-1 rounded bg-[#EF4444] px-1.5 py-0.5 text-[10px] font-bold text-white">
                              LIVE
                            </span>
                            <p className="mt-1 line-clamp-1 text-xs font-semibold text-[#F1F5F9]">
                              {live.title}
                            </p>
                            <p className="truncate text-[11px] text-[#94A3B8]">{ch.title}</p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {downloadedVideos.length > 0 && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="relative w-full max-w-xs sm:w-64">
                      <Search
                        size={14}
                        className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[#94A3B8]"
                      />
                      <input
                        type="search"
                        value={recentSearch}
                        onChange={(e) => setRecentSearch(e.target.value)}
                        placeholder="Filter downloaded videos..."
                        className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#111622] pr-3 pl-9 text-xs text-[#F1F5F9] placeholder:text-[#94A3B8]/60"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {(onAssignVideoChannel || onAssignManyVideoChannels) && (
                        <button
                          type="button"
                          onClick={() => {
                            setBatchSelectMode((prev) => {
                              if (prev) setSelectedVideoIds([]);
                              return !prev;
                            });
                          }}
                          className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                            batchSelectMode
                              ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-[#7DD3FC]'
                              : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1] hover:border-[#38BDF8]/60 hover:text-white'
                          }`}
                        >
                          <Link2 size={13} />
                          {batchSelectMode ? 'Done Selecting' : 'Batch Link Videos'}
                        </button>
                      )}
                      <select
                        aria-label="Sort YouTube downloads"
                        value={recentSort}
                        onChange={(e) => setRecentSort(e.target.value as 'recent' | 'title' | 'size')}
                        className="h-9 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs font-medium text-[#F1F5F9]"
                      >
                        <option value="recent">Sort: Newest Downloaded</option>
                        <option value="title">Sort: Title (A–Z)</option>
                        <option value="size">Sort: File Size</option>
                      </select>
                    </div>
                  </div>

                  {batchSelectMode && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#38BDF8]/40 bg-[#0F172A] px-3.5 py-2.5 text-xs">
                      <span className="font-medium text-[#E2E8F0]">
                        {selectedVideoIds.length} downloaded video
                        {selectedVideoIds.length === 1 ? '' : 's'} selected
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedVideoIds(recentDownloadedVideos.map((v) => v.id))
                          }
                          className="rounded-md border border-[#1E293B] bg-[#111622] px-2.5 py-1 text-xs text-[#CBD5E1] hover:text-white"
                        >
                          Select All ({recentDownloadedVideos.length})
                        </button>
                        <button
                          type="button"
                          disabled={selectedVideoIds.length === 0}
                          onClick={() => {
                            const items = downloadedVideos.filter((v) =>
                              selectedVideoIds.includes(v.id)
                            );
                            if (items.length === 0) return;
                            openLinkModal({
                              kind: 'videos',
                              items,
                              currentChannelId: null,
                            });
                          }}
                          className="inline-flex items-center gap-1 rounded-md bg-[#EF4444] px-3 py-1 text-xs font-semibold text-white hover:bg-[#DC2626] disabled:opacity-45"
                        >
                          <Link2 size={12} />
                          Link Selected to Channel
                        </button>
                        <button
                          type="button"
                          disabled={selectedVideoIds.length === 0}
                          onClick={() => {
                            if (onAssignManyVideoChannels) {
                              onAssignManyVideoChannels(selectedVideoIds, '__unlinked__');
                            } else {
                              selectedVideoIds.forEach((id) =>
                                onAssignVideoChannel?.(id, '__unlinked__')
                              );
                            }
                            setSelectedVideoIds([]);
                            setBatchSelectMode(false);
                          }}
                          className="rounded-md border border-[#1E293B] bg-[#111622] px-2.5 py-1 text-xs text-rose-300 hover:border-rose-500/40 disabled:opacity-45"
                        >
                          Unlink Selected
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {downloadedVideos.length === 0 ? (
                <div className="rounded-2xl border border-[#1E293B] bg-[#111622] p-8 text-center">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#EF4444]/15 text-[#EF4444]">
                    <Youtube size={24} />
                  </div>
                  <h2 className="font-display mt-4 text-lg font-semibold text-[#F1F5F9]">
                    No Downloaded YouTube Videos Found Yet
                  </h2>
                  <p className="mx-auto mt-1.5 max-w-lg text-sm text-[#94A3B8]">
                    Point OmniGrid to your MediaGrabber YouTube folder on the server (Linux or
                    Windows) in Settings, or add local videos directly. All downloads in that
                    folder appear here newest-first.
                  </p>
                  <div className="mt-5 flex flex-wrap justify-center gap-3">
                    <button
                      type="button"
                      onClick={onGoToSettings}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#EF4444] px-4 py-2 text-xs font-semibold text-white hover:bg-[#DC2626]"
                    >
                      <Settings size={15} />
                      Set YouTube Server Folder
                    </button>
                    <button
                      type="button"
                      onClick={onOpenLocalVideos}
                      className="inline-flex items-center gap-2 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-4 py-2 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D]"
                    >
                      <FolderOpen size={15} />
                      Add Local Video Files
                    </button>
                  </div>
                </div>
              ) : recentDownloadedVideos.length === 0 ? (
                <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-10 text-center text-sm text-[#94A3B8]">
                  No downloaded YouTube videos match &ldquo;{recentSearch}&rdquo;.
                </div>
              ) : (
                <>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {recentDownloadedVideos.slice(0, recentVisibleCount).map((item) => {
                    const resolvedCh = resolveVideoChannel(item);
                    const hasManualOverride = Boolean(videoChannelOverrides[item.id]);
                    const isSelected = selectedVideoIds.includes(item.id);
                    const isSimilarName = resolvedCh
                      ? similarChannelIds.has(resolvedCh.channelId)
                      : false;
                    return (
                      <div key={item.id} className="cv-auto group flex flex-col justify-between text-left">
                        <button
                          type="button"
                          onClick={() =>
                            batchSelectMode
                              ? toggleVideoSelection(item.id)
                              : onPlayDownloadedVideo(item)
                          }
                          className="w-full text-left"
                        >
                          <div
                            className={`relative overflow-hidden rounded-xl border bg-[#111622] ${
                              isSelected ? 'border-[#38BDF8] ring-2 ring-[#38BDF8]/40' : 'border-[#1E293B]'
                            }`}
                          >
                            <MediaArtwork
                              src={item.artworkUrl}
                              alt={item.title}
                              kind="cinema"
                              aspectClass="aspect-video"
                              className="transition-transform duration-300 group-hover:scale-105"
                            />
                            {batchSelectMode && (
                              <span
                                className={`absolute top-2 left-2 flex h-6 w-6 items-center justify-center rounded-md border text-xs font-bold ${
                                  isSelected
                                    ? 'border-[#38BDF8] bg-[#38BDF8] text-[#0A0D14]'
                                    : 'border-white/40 bg-black/65 text-transparent'
                                }`}
                              >
                                <Check size={14} />
                              </span>
                            )}
                            {!batchSelectMode && (
                              <div className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/45">
                                <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#EF4444] text-white opacity-0 shadow-xl transition-opacity group-hover:opacity-100">
                                  <Play size={18} fill="currentColor" />
                                </div>
                              </div>
                            )}
                          </div>
                          <p className="mt-2 line-clamp-2 text-sm font-medium text-[#F1F5F9] group-hover:text-white">
                            {getCleanMediaTitle(item)}
                          </p>
                          <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                            {resolvedCh ? `${resolvedCh.title} · ` : item.artist ? `${item.artist} · ` : ''}
                            {item.extension.replace('.', '').toUpperCase()} · {formatBytes(item.sizeBytes)}
                          </p>
                        </button>

                        {onAssignVideoChannel && (
                          <div className="mt-1.5 flex items-center justify-between gap-2">
                            {resolvedCh ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedFolderOnly(null);
                                  setSelectedChannelId(resolvedCh.channelId);
                                  setChannelSubTab('downloaded');
                                }}
                                className="min-w-0 truncate text-[11px] font-medium text-[#38BDF8] hover:underline"
                              >
                                {resolvedCh.handle || resolvedCh.title}
                                {hasManualOverride ? ' (Linked)' : ''}
                                {isSimilarName ? ' · Verify' : ''}
                              </button>
                            ) : (
                              <span className="truncate text-[11px] text-[#64748B]">
                                Unlinked video
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                openLinkModal({
                                  kind: 'video',
                                  item,
                                  currentChannelId:
                                    videoChannelOverrides[item.id] ?? resolvedCh?.channelId ?? null,
                                })
                              }
                              className="inline-flex min-h-[28px] shrink-0 items-center gap-1 rounded border border-[#1E293B] bg-[#111622] px-2 py-0.5 text-[11px] font-medium text-[#CBD5E1] hover:border-[#EF4444]/60 hover:text-white whitespace-nowrap"
                            >
                              <Link2 size={11} />
                              {resolvedCh ? 'Change Channel' : 'Link Channel'}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                {recentDownloadedVideos.length > recentVisibleCount && (
                  <div className="flex justify-center pt-2">
                    <button
                      type="button"
                      onClick={() => setRecentVisibleCount((n) => n + 48)}
                      className="rounded-xl border border-[#1E293B] bg-[#111622] px-5 py-2.5 text-xs font-semibold text-[#F1F5F9] hover:border-[#EF4444]/60 hover:bg-[#161D2D]"
                    >
                      Show More ({recentDownloadedVideos.length - recentVisibleCount} remaining)
                    </button>
                  </div>
                )}
                </>
              )}
            </div>
          )}

          {/* TAB 2: CHANNELS (Folder-sourced + Followed + Favorites) */}
          {tab === 'channels' && (
            <div className="space-y-4">
              {totalChannelsCount > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] p-1">
                    {(
                      [
                        { id: 'all', label: `All (${totalChannelsCount})` },
                        {
                          id: 'favorites',
                          label: `Favorites (${channels.filter((c) => c.isFavorite).length})`,
                        },
                        {
                          id: 'following',
                          label: `Following (${channels.filter((c) => c.isFollowing !== false).length})`,
                        },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setChannelFilter(f.id)}
                        className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          channelFilter === f.id
                            ? 'bg-[#1E293B] text-white'
                            : 'text-[#94A3B8] hover:text-white'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  {channels.some((c) => c.isFollowing !== false) && (
                    <div className="flex items-center gap-2">
                      <span className="hidden font-mono-data text-[11px] text-[#64748B] sm:inline">
                        Auto-sync 15m
                      </span>
                      <button
                        type="button"
                        disabled={syncingFollowed}
                        onClick={() => void handleSyncFollowedChannels()}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:border-[#EF4444] disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <RefreshCw size={12} className={syncingFollowed ? 'animate-spin' : ''} />
                        {syncingFollowed ? 'Syncing Followed...' : 'Sync Followed'}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {totalChannelsCount === 0 ? (
                <div className="rounded-2xl border border-[#1E293B] bg-[#111622] p-8 text-center">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#EF4444]/15 text-[#EF4444]">
                    <Youtube size={24} />
                  </div>
                  <h2 className="font-display mt-4 text-lg font-semibold text-[#F1F5F9]">
                    No YouTube Channels Added Yet
                  </h2>
                  <p className="mx-auto mt-1.5 max-w-lg text-sm text-[#94A3B8]">
                    Organize YouTube downloads into channel subfolders on your server, or add any
                    YouTube channel above (`@handle` or channel URL) to browse uploads & live
                    streams.
                  </p>
                  <div className="mt-5 flex flex-wrap justify-center gap-3">
                    <button
                      type="button"
                      onClick={onGoToSettings}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#EF4444] px-4 py-2 text-xs font-semibold text-white hover:bg-[#DC2626]"
                    >
                      <Settings size={15} />
                      Set Server Folder
                    </button>
                    <button
                      type="button"
                      onClick={onOpenLocalVideos}
                      className="inline-flex items-center gap-2 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-4 py-2 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D]"
                    >
                      <FolderOpen size={15} />
                      Add Local Video Files
                    </button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
                  {/* Folder Channels (Enriched or Unmatched) - Favorites Sorted First */}
                  {[...folderChannelPairs.pairs]
                    .sort(
                      (a, b) =>
                        Number(Boolean(b.channel?.isFavorite)) -
                        Number(Boolean(a.channel?.isFavorite))
                    )
                    .filter(({ channel }) => {
                      if (channelFilter === 'favorites') return Boolean(channel?.isFavorite);
                      if (channelFilter === 'following') return channel ? channel.isFollowing !== false : false;
                      return true;
                    })
                    .map(({ group, channel }) => {
                      if (channel) {
                        return (
                          <ChannelProfileCard
                            key={`folder_${group.channelName}_${channel.channelId}`}
                            channel={channel}
                            downloadedCount={group.videos.length}
                            folderName={group.channelName}
                            isSimilarName={similarChannelIds.has(channel.channelId)}
                            isRefreshing={refreshingId === channel.channelId}
                            onSelect={() => {
                              setSelectedFolderOnly(null);
                              setSelectedChannelId(channel.channelId);
                              setChannelSubTab(
                                channel.isLive
                                  ? 'live'
                                  : group.videos.length > 0
                                  ? 'downloaded'
                                  : 'videos'
                              );
                            }}
                            onRelinkFolder={() => {
                              if (onAssignFolderChannel) {
                                openLinkModal({
                                  kind: 'folder',
                                  folderName: group.channelName,
                                  currentChannelId: channel.channelId,
                                });
                              } else {
                                openLinkModal({
                                  kind: 'channel',
                                  channel,
                                  currentChannelId: channel.channelId,
                                });
                              }
                            }}
                            onChangeChannelId={() =>
                              openLinkModal({
                                kind: 'channel',
                                channel,
                                currentChannelId: channel.channelId,
                              })
                            }
                            onRefresh={async () => {
                              setRefreshingId(channel.channelId);
                              await onRefreshChannel(channel);
                              setRefreshingId(null);
                            }}
                            onToggleFavorite={() =>
                              onUpdateChannel?.(channel.channelId, {
                                isFavorite: !channel.isFavorite,
                              })
                            }
                            onToggleFollow={() =>
                              onUpdateChannel?.(channel.channelId, {
                                isFollowing: channel.isFollowing === false,
                              })
                            }
                            onToggleAutoGrab={() =>
                              onUpdateChannel?.(channel.channelId, {
                                autoGrab: !channel.autoGrab,
                              })
                            }
                            onRemove={() => onRemoveChannel(channel.channelId)}
                          />
                        );
                      }

                      // Folder exists locally/on server without YouTube metadata resolved yet
                      const coverThumb = group.videos[0]?.artworkUrl;
                      return (
                        <div
                          key={`folder_only_${group.channelName}`}
                          className="group overflow-hidden rounded-2xl border border-[#1E293B] bg-[#111622] transition-colors hover:border-[#EF4444]/60"
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedFolderOnly(group)}
                            className="block w-full text-left"
                          >
                            <div className="relative h-28 w-full overflow-hidden bg-[#07090F]">
                              {coverThumb ? (
                                <img
                                  src={coverThumb}
                                  alt={group.channelName}
                                  className="h-full w-full object-cover opacity-60 transition-transform duration-300 group-hover:scale-105"
                                />
                              ) : (
                                <div className="h-full w-full bg-gradient-to-r from-[#450A0A]/50 via-[#111622] to-[#0A0D14]" />
                              )}
                            </div>
                            <div className="flex items-start gap-3.5 p-4">
                              <div className="-mt-9 relative z-10 flex h-14 w-14 shrink-0 items-center justify-center rounded-full border-2 border-[#111622] bg-[#181E2E] text-[#EF4444]">
                                <Folder size={22} />
                              </div>
                              <div className="min-w-0 flex-1 space-y-1">
                                <p className="truncate font-display text-base font-bold text-[#F1F5F9]">
                                  {group.channelName}
                                </p>
                                <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                                  Folder · {group.videos.length} downloaded videos
                                </p>
                              </div>
                            </div>
                          </button>
                          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1E293B] px-4 py-2.5">
                            <button
                              type="button"
                              disabled={addingChannel}
                              onClick={() => fetchAndAddChannel(group.channelName)}
                              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#EF4444] hover:underline"
                            >
                              <RefreshCw size={12} />
                              Auto-Match
                            </button>
                            <div className="flex items-center gap-3">
                              {onAssignFolderChannel && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setLinkQuery('');
                                    setLinkError(null);
                                    setLinkingTarget({
                                      kind: 'folder',
                                      folderName: group.channelName,
                                      currentChannelId:
                                        folderChannelOverrides[
                                          group.channelName.trim().toLowerCase()
                                        ] ?? null,
                                    });
                                  }}
                                  className="inline-flex items-center gap-1 text-xs font-medium text-[#38BDF8] hover:underline"
                                >
                                  <Link2 size={12} />
                                  Link Channel
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setSelectedFolderOnly(group)}
                                className="text-xs text-[#94A3B8] hover:text-white"
                              >
                                Open Folder
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}

                  {/* Extra followed channels without downloaded videos yet */}
                  {[...folderChannelPairs.extraFollowedChannels]
                    .sort((a, b) => Number(Boolean(b.isFavorite)) - Number(Boolean(a.isFavorite)))
                    .filter((ch) => {
                      if (channelFilter === 'favorites') return Boolean(ch.isFavorite);
                      if (channelFilter === 'following') return ch.isFollowing !== false;
                      return true;
                    })
                    .map((ch) => (
                      <ChannelProfileCard
                        key={ch.channelId}
                        channel={ch}
                        downloadedCount={0}
                        isSimilarName={similarChannelIds.has(ch.channelId)}
                        isRefreshing={refreshingId === ch.channelId}
                        onSelect={() => {
                          setSelectedFolderOnly(null);
                          setSelectedChannelId(ch.channelId);
                          setChannelSubTab(ch.isLive ? 'live' : 'videos');
                        }}
                        onChangeChannelId={() =>
                          openLinkModal({
                            kind: 'channel',
                            channel: ch,
                            currentChannelId: ch.channelId,
                          })
                        }
                        onRefresh={async () => {
                          setRefreshingId(ch.channelId);
                          await onRefreshChannel(ch);
                          setRefreshingId(null);
                        }}
                        onToggleFavorite={() =>
                          onUpdateChannel?.(ch.channelId, { isFavorite: !ch.isFavorite })
                        }
                        onToggleFollow={() =>
                          onUpdateChannel?.(ch.channelId, { isFollowing: ch.isFollowing === false })
                        }
                        onToggleAutoGrab={() =>
                          onUpdateChannel?.(ch.channelId, { autoGrab: !ch.autoGrab })
                        }
                        onRemove={() => onRemoveChannel(ch.channelId)}
                      />
                    ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: LATEST YOUTUBE UPLOADS */}
          {tab === 'videos' && (
            <div className="space-y-4">
              {allLatestVideos.length > 0 && (
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-1 flex-wrap items-center gap-2">
                    <div className="relative min-w-0 w-full flex-1 sm:min-w-[200px] sm:max-w-sm">
                      <Search
                        size={14}
                        className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[#94A3B8]"
                      />
                      <input
                        type="text"
                        value={feedSearch}
                        onChange={(e) => setFeedSearch(e.target.value)}
                        placeholder="Search feed titles or channels..."
                        className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#111622] pr-8 pl-9 text-xs text-[#F1F5F9] placeholder:text-[#94A3B8]/60"
                      />
                      {feedSearch && (
                        <button
                          type="button"
                          onClick={() => setFeedSearch('')}
                          aria-label="Clear feed search"
                          className="absolute top-1/2 right-2.5 -translate-y-1/2 text-[#94A3B8] hover:text-white"
                        >
                          <X size={13} />
                        </button>
                      )}
                    </div>
                    <select
                      aria-label="Filter YouTube Feed by Channel"
                      value={feedChannelFilter}
                      onChange={(e) => setFeedChannelFilter(e.target.value)}
                      className="h-9 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs text-[#F1F5F9]"
                    >
                      <option value="all">All Followed Channels ({feedChannelOptions.length})</option>
                      {feedChannelOptions.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.title}
                        </option>
                      ))}
                    </select>
                    {(feedSearch || feedChannelFilter !== 'all') && (
                      <button
                        type="button"
                        onClick={() => {
                          setFeedSearch('');
                          setFeedChannelFilter('all');
                        }}
                        className="h-9 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs text-[#94A3B8] hover:text-white whitespace-nowrap shrink-0"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                  <p className="font-mono-data text-xs text-[#94A3B8]">
                    {filteredLatestVideos.length} of {allLatestVideos.length} uploads
                  </p>
                </div>
              )}

              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {allLatestVideos.length === 0 ? (
                  <div className="col-span-full rounded-xl border border-[#1E293B] bg-[#111622] p-12 text-center text-sm text-[#94A3B8]">
                    Sync your YouTube folder channels or add a channel above to view its live YouTube
                    uploads.
                  </div>
                ) : filteredLatestVideos.length === 0 ? (
                  <div className="col-span-full rounded-xl border border-[#1E293B] bg-[#111622] p-10 text-center text-sm text-[#94A3B8]">
                    No uploads match the active search or channel filter.
                  </div>
                ) : (
                  filteredLatestVideos.map(({ channel, video }) => (
                    <VideoFeedCard
                      key={`${channel.channelId}_${video.videoId}`}
                      video={video}
                      channelTitle={channel.title}
                      channelAvatar={channel.avatarUrl}
                      grabStatus={grabStatusMap[video.videoId]}
                      audioGrabStatus={grabStatusMap[`${video.videoId}_audio`]}
                      isQueued={ytQueueIds.has(video.videoId)}
                      onToggleQueue={() =>
                        toggleWatchQueue({
                          videoId: video.videoId,
                          title: video.title,
                          channelTitle: channel.title,
                          thumbnailUrl: video.thumbnailUrl,
                          url: video.url,
                        })
                      }
                      onWatch={() =>
                        setActiveEmbed({
                          videoId: video.videoId,
                          title: video.title,
                          channelTitle: channel.title,
                          url: video.url,
                        })
                      }
                      onGrab={() => handleGrabToMediaGrabber(video.url, video.videoId, video.title)}
                      onGrabAudio={() =>
                        handleGrabToMediaGrabber(
                          video.url,
                          `${video.videoId}_audio`,
                          video.title,
                          'audio'
                        )
                      }
                      formatDate={formatDate}
                    />
                  ))
                )}
              </div>
            </div>
          )}

          {/* TAB 3B: YOUTUBE SHORTS (Across Followed/Synced Channels & Downloaded Shorts) */}
          {tab === 'shorts' && (
            <div className="space-y-4">
              {(allChannelShorts.length > 0 || localShortsItems.length > 0) && (
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-1 flex-wrap items-center gap-2">
                    <div className="relative min-w-0 w-full flex-1 sm:min-w-[200px] sm:max-w-sm">
                      <Search
                        size={14}
                        className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[#94A3B8]"
                      />
                      <input
                        type="text"
                        value={shortsFeedSearch}
                        onChange={(e) => setShortsFeedSearch(e.target.value)}
                        placeholder="Search Shorts or creators..."
                        className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#111622] pr-8 pl-9 text-xs text-[#F1F5F9] placeholder:text-[#94A3B8]/60"
                      />
                      {shortsFeedSearch && (
                        <button
                          type="button"
                          onClick={() => setShortsFeedSearch('')}
                          aria-label="Clear Shorts search"
                          className="absolute top-1/2 right-2.5 -translate-y-1/2 text-[#94A3B8] hover:text-white"
                        >
                          <X size={13} />
                        </button>
                      )}
                    </div>
                    <select
                      aria-label="Filter Shorts by Channel"
                      value={shortsChannelFilter}
                      onChange={(e) => setShortsChannelFilter(e.target.value)}
                      className="h-9 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs text-[#F1F5F9]"
                    >
                      <option value="all">All Shorts Sources</option>
                      {localShortsItems.length > 0 && (
                        <option value="__local__">Saved Local ({localShortsItems.length})</option>
                      )}
                      {shortsChannelOptions.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.title}
                        </option>
                      ))}
                    </select>
                  </div>
                  <p className="font-mono-data text-xs text-[#94A3B8]">
                    {filteredChannelShorts.length + filteredLocalShorts.length} Shorts
                  </p>
                </div>
              )}

              {allChannelShorts.length === 0 && localShortsItems.length === 0 ? (
                <div className="rounded-2xl border border-[#1E293B] bg-[#111622] p-12 text-center">
                  <Film size={28} className="mx-auto text-[#EF4444]" />
                  <h2 className="font-display mt-3 text-base font-semibold text-[#F1F5F9]">
                    No YouTube Shorts Loaded Yet
                  </h2>
                  <p className="mt-1 text-sm text-[#94A3B8]">
                    Add or refresh any YouTube channel above to pull its vertical Shorts feed directly here.
                  </p>
                </div>
              ) : filteredChannelShorts.length === 0 && filteredLocalShorts.length === 0 ? (
                <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-10 text-center text-sm text-[#94A3B8]">
                  No Shorts match your filter criteria.
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                  {filteredChannelShorts.map(({ channel, short }) => (
                    <div
                      key={`yt_short_${channel.channelId}_${short.videoId}`}
                      className="group flex flex-col justify-between overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setActiveEmbed({
                            videoId: short.videoId,
                            title: short.title,
                            channelTitle: channel.title,
                            url: short.url,
                            isShort: true,
                          })
                        }
                        className="text-left"
                      >
                        <div className="relative aspect-[9/16] overflow-hidden bg-black">
                          <img
                            src={short.thumbnailUrl}
                            alt={short.title}
                            referrerPolicy="no-referrer"
                            loading="lazy"
                            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                          />
                          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent p-2.5 pt-10">
                            <p className="line-clamp-2 text-xs font-semibold text-white">
                              {short.title}
                            </p>
                            {short.viewsText && (
                              <p className="font-mono-data mt-0.5 text-[10px] text-[#CBD5E1]">
                                {short.viewsText}
                              </p>
                            )}
                          </div>
                        </div>
                      </button>
                      <div className="flex items-center justify-between gap-2 border-t border-[#1E293B] px-2.5 py-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedChannelId(channel.channelId);
                            setChannelSubTab('shorts');
                          }}
                          className="flex min-w-0 items-center gap-1.5 text-left text-[11px] text-[#CBD5E1] hover:text-white"
                        >
                          {channel.avatarUrl && (
                            <img
                              src={channel.avatarUrl}
                              alt=""
                              referrerPolicy="no-referrer"
                              className="h-4 w-4 shrink-0 rounded-full object-cover"
                            />
                          )}
                          <span className="truncate">{channel.title}</span>
                        </button>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            title={ytQueueIds.has(short.videoId) ? 'Remove from Watch Queue' : 'Add to Watch Queue'}
                            onClick={() =>
                              toggleWatchQueue({
                                videoId: short.videoId,
                                title: short.title,
                                channelTitle: channel.title,
                                thumbnailUrl: short.thumbnailUrl,
                                url: short.url,
                                isShort: true,
                              })
                            }
                            className={`p-1 transition-colors ${
                              ytQueueIds.has(short.videoId)
                                ? 'text-amber-300'
                                : 'text-[#94A3B8] hover:text-white'
                            }`}
                          >
                            {ytQueueIds.has(short.videoId) ? (
                              <Check size={13} />
                            ) : (
                              <ListPlus size={13} />
                            )}
                          </button>
                          <button
                            type="button"
                            title="Grab Short to Gallery"
                            onClick={() =>
                              handleGrabToMediaGrabber(short.url, short.videoId, short.title)
                            }
                            className={`shrink-0 p-1 text-[11px] font-medium ${
                              grabStatusMap[short.videoId] === 'queued'
                                ? 'text-emerald-400'
                                : 'text-[#94A3B8] hover:text-[#38BDF8]'
                            }`}
                          >
                            {grabStatusMap[short.videoId] === 'queued' ? (
                              <Check size={13} />
                            ) : (
                              <DownloadCloud size={13} />
                            )}
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                  {filteredLocalShorts.map((item) => (
                    <button
                      key={`loc_short_${item.id}`}
                      type="button"
                      onClick={() => onPlayDownloadedVideo(item)}
                      className="group overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622] text-left"
                    >
                      <div className="relative aspect-[9/16] overflow-hidden bg-black">
                        <MediaArtwork
                          src={item.artworkUrl}
                          alt={item.title}
                          kind="cinema"
                          aspectClass="aspect-[9/16]"
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                        />
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent p-2.5 pt-8">
                          <p className="line-clamp-2 text-xs font-semibold text-white">
                            {getCleanMediaTitle(item)}
                          </p>
                          <p className="font-mono-data mt-0.5 text-[10px] text-[#94A3B8]">
                            Saved Local · {formatBytes(item.sizeBytes)}
                          </p>
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: LIVE STREAMS */}
          {tab === 'live' && (
            <div className="space-y-6">
              {liveChannels.length === 0 ? (
                <div className="rounded-2xl border border-[#1E293B] bg-[#111622] p-12 text-center">
                  <Radio size={28} className="mx-auto text-[#EF4444]" />
                  <h2 className="font-display mt-3 text-base font-semibold text-[#F1F5F9]">
                    No channel livestreams active right now
                  </h2>
                  <p className="mt-1 text-sm text-[#94A3B8]">
                    Synced YouTube channels that are currently broadcasting live appear here
                    automatically, or paste any YouTube Live URL above.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
                  {liveChannels.map((ch) => {
                    const live = ch.liveStream!;
                    return (
                      <div
                        key={ch.channelId}
                        className="group overflow-hidden rounded-2xl border border-[#EF4444]/50 bg-[#111622]"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setActiveEmbed({
                              videoId: live.videoId,
                              title: live.title,
                              channelTitle: ch.title,
                              url: `https://www.youtube.com/watch?v=${live.videoId}`,
                              isLive: true,
                            })
                          }
                          className="relative block w-full text-left"
                        >
                          <div className="relative aspect-video overflow-hidden bg-black">
                            <img
                              src={live.thumbnailUrl}
                              alt={live.title}
                              referrerPolicy="no-referrer"
                              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                            />
                            <span className="absolute top-2.5 left-2.5 inline-flex items-center gap-1 rounded bg-[#EF4444] px-2 py-0.5 text-[11px] font-bold text-white">
                              <Radio size={11} />
                              LIVE
                            </span>
                            <div className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/40">
                              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#EF4444] text-white opacity-0 shadow-xl transition-opacity group-hover:opacity-100">
                                <Play size={18} fill="currentColor" />
                              </div>
                            </div>
                          </div>
                          <div className="flex items-start gap-3 p-4">
                            <img
                              src={ch.avatarUrl}
                              alt={ch.title}
                              referrerPolicy="no-referrer"
                              className="h-9 w-9 shrink-0 rounded-full object-cover"
                            />
                            <div className="min-w-0">
                              <p className="line-clamp-2 text-sm font-semibold text-[#F1F5F9]">
                                {live.title}
                              </p>
                              <p className="mt-1 text-xs text-[#94A3B8]">
                                {ch.title} · {live.watchingText || 'Live now'}
                              </p>
                            </div>
                          </div>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
          {/* TAB 5: PERSISTENT WATCH QUEUE */}
          {tab === 'queue' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
                    Saved Watch Queue ({ytQueue.length})
                  </h2>
                  <p className="text-xs text-[#94A3B8]">
                    Bookmark online YouTube uploads, Shorts, and streams to watch or batch-grab later.
                  </p>
                </div>
                {ytQueue.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        for (const entry of ytQueue) {
                          await handleGrabToMediaGrabber(entry.url, entry.videoId, entry.title);
                        }
                      }}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 text-xs font-semibold text-white hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
                    >
                      <DownloadCloud size={13} />
                      Grab All ({ytQueue.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setYtQueue([])}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs font-medium text-[#94A3B8] hover:text-white whitespace-nowrap shrink-0"
                    >
                      <Trash2 size={13} />
                      Clear Queue
                    </button>
                  </div>
                )}
              </div>

              {ytQueue.length === 0 ? (
                <div className="rounded-2xl border border-[#1E293B] bg-[#111622] p-12 text-center">
                  <Clock size={28} className="mx-auto text-[#EF4444]" />
                  <h3 className="font-display mt-3 text-base font-semibold text-[#F1F5F9]">
                    Your Watch Queue is Empty
                  </h3>
                  <p className="mt-1 text-sm text-[#94A3B8]">
                    Tap +Queue on any YouTube Feed video or Short to save it here for instant online viewing or batch downloading.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {ytQueue.map((entry) => (
                    <div
                      key={`yt_q_${entry.videoId}`}
                      className="group flex flex-col justify-between overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setActiveEmbed({
                            videoId: entry.videoId,
                            title: entry.title,
                            channelTitle: entry.channelTitle,
                            url: entry.url,
                            isShort: entry.isShort,
                          })
                        }
                        className="text-left"
                      >
                        <div className="relative aspect-video overflow-hidden bg-black">
                          <img
                            src={entry.thumbnailUrl}
                            alt={entry.title}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                          />
                          {entry.isShort && (
                            <span className="absolute top-2 left-2 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-bold text-[#EF4444]">
                              SHORT
                            </span>
                          )}
                          <div className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/40">
                            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#EF4444] text-white opacity-0 shadow-xl transition-opacity group-hover:opacity-100">
                              <Play size={17} fill="currentColor" />
                            </div>
                          </div>
                        </div>
                        <div className="space-y-1 p-3.5">
                          <p className="line-clamp-2 text-sm font-semibold text-[#F1F5F9]">
                            {entry.title}
                          </p>
                          <p className="truncate text-xs text-[#94A3B8]">{entry.channelTitle}</p>
                        </div>
                      </button>

                      <div className="flex items-center justify-between gap-2 border-t border-[#1E293B] px-3.5 py-2">
                        <button
                          type="button"
                          onClick={() =>
                            handleGrabToMediaGrabber(entry.url, entry.videoId, entry.title)
                          }
                          className={`inline-flex items-center gap-1 text-xs font-medium ${
                            grabStatusMap[entry.videoId] === 'queued'
                              ? 'text-emerald-400'
                              : 'text-[#38BDF8] hover:text-white'
                          }`}
                        >
                          {grabStatusMap[entry.videoId] === 'queued' ? (
                            <>
                              <Check size={12} />
                              Queued
                            </>
                          ) : (
                            <>
                              <DownloadCloud size={12} />
                              Grab MP4
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleWatchQueue(entry)}
                          className="inline-flex items-center gap-1 text-xs text-[#94A3B8] hover:text-rose-400"
                        >
                          <Trash2 size={12} />
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      ) : selectedFolderOnly && !selectedChannel ? (
        /* Unmatched Folder Channel Detail View */
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setSelectedFolderOnly(null)}
              className="inline-flex items-center gap-2 text-sm font-medium text-[#94A3B8] hover:text-white"
            >
              <ArrowLeft size={16} />
              Back to Channels
            </button>
            <div className="flex flex-wrap items-center gap-2">
              {onAssignFolderChannel && (
                <button
                  type="button"
                  onClick={() => {
                    setLinkQuery('');
                    setLinkError(null);
                    setLinkingTarget({
                      kind: 'folder',
                      folderName: selectedFolderOnly.channelName,
                      currentChannelId:
                        folderChannelOverrides[
                          selectedFolderOnly.channelName.trim().toLowerCase()
                        ] ?? null,
                    });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3.5 py-2 text-xs font-semibold text-[#F1F5F9] hover:border-[#38BDF8]"
                >
                  <Link2 size={13} />
                  Connect Specific Channel
                </button>
              )}
              <button
                type="button"
                disabled={addingChannel}
                onClick={() => fetchAndAddChannel(selectedFolderOnly.channelName)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#EF4444] px-4 py-2 text-xs font-semibold text-white hover:bg-[#DC2626]"
              >
                <RefreshCw size={13} className={addingChannel ? 'animate-spin' : ''} />
                Fetch YouTube Channel Data
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-[#1E293B] bg-[#111622] p-6">
            <h1 className="font-display text-2xl font-bold text-white">
              {selectedFolderOnly.channelName}
            </h1>
            <p className="font-mono-data mt-1 text-xs text-[#94A3B8]">
              {selectedFolderOnly.videos.length} local / MediaGrabber videos in folder
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {selectedFolderOnly.videos.map((item) => (
              <div key={item.id} className="group flex flex-col justify-between text-left">
                <button
                  type="button"
                  onClick={() => onPlayDownloadedVideo(item)}
                  className="w-full text-left"
                >
                  <div className="relative overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
                    <MediaArtwork
                      src={item.artworkUrl}
                      alt={item.title}
                      kind="cinema"
                      aspectClass="aspect-video"
                    />
                  </div>
                  <p className="mt-2 truncate text-sm font-medium text-[#F1F5F9]">
                    {getCleanMediaTitle(item)}
                  </p>
                  <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                    {formatBytes(item.sizeBytes)}
                  </p>
                </button>
                {onAssignVideoChannel && (
                  <button
                    type="button"
                    onClick={() => {
                      setLinkQuery('');
                      setLinkError(null);
                      setLinkingTarget({
                        kind: 'video',
                        item,
                        currentChannelId: videoChannelOverrides[item.id] ?? null,
                      });
                    }}
                    className="mt-1.5 inline-flex w-fit items-center gap-1 rounded border border-[#1E293B] bg-[#111622] px-2 py-1 text-[11px] font-medium text-[#CBD5E1] hover:border-[#EF4444]/60 hover:text-white"
                  >
                    <Link2 size={11} />
                    Link Video to Channel
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : (
        selectedChannel && (
          /* Enriched YouTube Channel Detail View */
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setSelectedChannelId(null)}
                className="inline-flex items-center gap-2 text-sm font-medium text-[#94A3B8] hover:text-white"
              >
                <ArrowLeft size={16} />
                Back to All Channels
              </button>

              <div className="flex flex-wrap items-center gap-2">
                {onUpdateChannel && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateChannel(selectedChannel.channelId, {
                          isFavorite: !selectedChannel.isFavorite,
                        })
                      }
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                        selectedChannel.isFavorite
                          ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                          : 'border-[#1E293B] bg-[#111622] text-[#F1F5F9] hover:bg-[#161D2D]'
                      }`}
                    >
                      <Star
                        size={13}
                        fill={selectedChannel.isFavorite ? 'currentColor' : 'none'}
                      />
                      {selectedChannel.isFavorite ? 'Favorited' : 'Favorite'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateChannel(selectedChannel.channelId, {
                          isFollowing: selectedChannel.isFollowing === false,
                        })
                      }
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                        selectedChannel.isFollowing !== false
                          ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                          : 'border-[#1E293B] bg-[#111622] text-[#F1F5F9] hover:bg-[#161D2D]'
                      }`}
                    >
                      {selectedChannel.isFollowing !== false ? (
                        <UserCheck size={13} />
                      ) : (
                        <UserPlus size={13} />
                      )}
                      {selectedChannel.isFollowing !== false ? 'Following' : 'Follow'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateChannel(selectedChannel.channelId, {
                          autoGrab: !selectedChannel.autoGrab,
                        })
                      }
                      title="Automatically queue new uploads & Shorts via MediaGrabber every 15-20 min"
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                        selectedChannel.autoGrab
                          ? 'border-[#38BDF8]/50 bg-[#38BDF8]/15 text-[#7DD3FC]'
                          : 'border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      <Bell size={13} />
                      {selectedChannel.autoGrab ? 'Auto-Grab On' : 'Auto-Grab'}
                    </button>
                  </>
                )}
                {selectedChannelFolderName && onAssignFolderChannel && (
                  <button
                    type="button"
                    onClick={() =>
                      openLinkModal({
                        kind: 'folder',
                        folderName: selectedChannelFolderName,
                        currentChannelId: selectedChannel.channelId,
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-white whitespace-nowrap shrink-0"
                  >
                    <Link2 size={13} />
                    Folder: {selectedChannelFolderName}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    openLinkModal({
                      kind: 'channel',
                      channel: selectedChannel,
                      currentChannelId: selectedChannel.channelId,
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#38BDF8] hover:border-[#38BDF8] hover:text-white whitespace-nowrap shrink-0"
                >
                  <Link2 size={13} />
                  Fix / Change Channel ID
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    setRefreshingId(selectedChannel.channelId);
                    await onRefreshChannel(selectedChannel);
                    setRefreshingId(null);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D] whitespace-nowrap shrink-0"
                >
                  <RefreshCw
                    size={13}
                    className={refreshingId === selectedChannel.channelId ? 'animate-spin' : ''}
                  />
                  Refresh Channel
                </button>
                <a
                  href={selectedChannel.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D] whitespace-nowrap shrink-0"
                >
                  <ExternalLink size={13} />
                  Open on YouTube
                </a>
              </div>
            </div>

            <section className="overflow-hidden rounded-2xl border border-[#1E293B] bg-[#111622]">
              <div className="h-36 w-full overflow-hidden bg-[#07090F] md:h-48">
                {selectedChannel.bannerUrl ? (
                  <img
                    src={selectedChannel.bannerUrl}
                    alt={`${selectedChannel.title} banner`}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="h-full w-full bg-gradient-to-r from-[#450A0A]/50 via-[#111622] to-[#0A0D14]" />
                )}
              </div>

              <div className="flex flex-col gap-5 p-6 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-5">
                  <img
                    src={selectedChannel.avatarUrl}
                    alt={selectedChannel.title}
                    referrerPolicy="no-referrer"
                    className="h-20 w-20 shrink-0 rounded-full border-2 border-[#1E293B] object-cover md:h-24 md:w-24"
                  />
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h1 className="font-display text-2xl font-bold text-white md:text-3xl">
                        {selectedChannel.title}
                      </h1>
                      {similarChannelIds.has(selectedChannel.channelId) && (
                        <span className="inline-flex items-center gap-1 rounded bg-amber-500/20 px-2 py-0.5 font-mono-data text-[11px] font-semibold text-amber-200">
                          Similar Name · {selectedChannel.channelId.slice(0, 12)}…
                        </span>
                      )}
                      {selectedChannel.isLive && (
                        <span className="inline-flex items-center gap-1 rounded bg-[#EF4444] px-2 py-0.5 text-xs font-bold text-white">
                          <Radio size={11} />
                          LIVE NOW
                        </span>
                      )}
                    </div>
                    <p className="font-mono-data text-xs text-[#94A3B8] md:text-sm">
                      {[
                        selectedChannel.handle,
                        selectedChannel.subscriberText,
                        selectedChannel.videoCountText,
                        `${channelDownloadedVideos.length} in folder`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                    {selectedChannel.description && (
                      <p className="line-clamp-2 max-w-2xl text-xs text-[#CBD5E1] md:text-sm">
                        {selectedChannel.description}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex max-w-full items-center gap-1 overflow-x-auto no-scrollbar border-t border-[#1E293B] px-3 py-2 sm:flex-wrap sm:px-6">
                {(
                  [
                    {
                      id: 'downloaded',
                      label: `Folder Videos (${channelDownloadedVideos.length})`,
                    },
                    { id: 'videos', label: `Latest on YouTube (${selectedChannel.videos.length})` },
                    {
                      id: 'shorts',
                      label: `Shorts (${selectedChannel.shorts?.length || 0})`,
                    },
                    { id: 'live', label: selectedChannel.isLive ? 'Live Now' : 'Live' },
                    { id: 'about', label: 'About' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setChannelSubTab(t.id)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      channelSubTab === t.id
                        ? 'bg-[#EF4444] text-white'
                        : 'text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </section>

            {channelSubTab === 'downloaded' && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {channelDownloadedVideos.length === 0 ? (
                  <div className="col-span-full rounded-xl border border-[#1E293B] bg-[#111622] p-12 text-center text-sm text-[#94A3B8]">
                    No downloaded videos matched to {selectedChannel.title} in `{youtubeFolderHint}`.
                  </div>
                ) : (
                  channelDownloadedVideos.map((item) => (
                    <div key={item.id} className="group flex flex-col justify-between text-left">
                      <button
                        type="button"
                        onClick={() => onPlayDownloadedVideo(item)}
                        className="w-full text-left"
                      >
                        <div className="relative overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
                          <MediaArtwork
                            src={item.artworkUrl}
                            alt={item.title}
                            kind="cinema"
                            aspectClass="aspect-video"
                          />
                          <div className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/45">
                            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-[#0A0D14] opacity-0 shadow-xl transition-opacity group-hover:opacity-100">
                              <Play size={18} fill="currentColor" />
                            </div>
                          </div>
                        </div>
                        <p className="mt-2 truncate text-sm font-medium text-[#F1F5F9]">
                          {getCleanMediaTitle(item)}
                        </p>
                        <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                          {formatBytes(item.sizeBytes)}
                        </p>
                      </button>
                      {onAssignVideoChannel && (
                        <button
                          type="button"
                          onClick={() => {
                            setLinkQuery('');
                            setLinkError(null);
                            setLinkingTarget({
                              kind: 'video',
                              item,
                              currentChannelId: selectedChannel.channelId,
                            });
                          }}
                          className="mt-1.5 inline-flex w-fit items-center gap-1 rounded border border-[#1E293B] bg-[#111622] px-2 py-0.5 text-[11px] font-medium text-[#CBD5E1] hover:border-[#EF4444]/60 hover:text-white"
                        >
                          <Link2 size={11} />
                          Change Channel
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}

            {channelSubTab === 'videos' && (
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {selectedChannel.videos.map((video) => (
                  <VideoFeedCard
                    key={video.videoId}
                    video={video}
                    channelTitle={selectedChannel.title}
                    channelAvatar={selectedChannel.avatarUrl}
                    grabStatus={grabStatusMap[video.videoId]}
                    isQueued={ytQueueIds.has(video.videoId)}
                    onToggleQueue={() =>
                      toggleWatchQueue({
                        videoId: video.videoId,
                        title: video.title,
                        channelTitle: selectedChannel.title,
                        thumbnailUrl: video.thumbnailUrl,
                        url: video.url,
                      })
                    }
                    onWatch={() =>
                      setActiveEmbed({
                        videoId: video.videoId,
                        title: video.title,
                        channelTitle: selectedChannel.title,
                        url: video.url,
                      })
                    }
                    onGrab={() => handleGrabToMediaGrabber(video.url, video.videoId, video.title)}
                    formatDate={formatDate}
                  />
                ))}
              </div>
            )}

            {channelSubTab === 'shorts' && (
              <div>
                {!selectedChannel.shorts || selectedChannel.shorts.length === 0 ? (
                  <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-12 text-center space-y-3">
                    <p className="text-sm text-[#94A3B8]">
                      No YouTube Shorts cached for {selectedChannel.title} yet.
                    </p>
                    <button
                      type="button"
                      onClick={async () => {
                        setRefreshingId(selectedChannel.channelId);
                        await onRefreshChannel(selectedChannel);
                        setRefreshingId(null);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#EF4444] px-4 py-2 text-xs font-semibold text-white hover:bg-[#DC2626]"
                    >
                      <RefreshCw
                        size={13}
                        className={refreshingId === selectedChannel.channelId ? 'animate-spin' : ''}
                      />
                      Fetch Channel Shorts
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                    {selectedChannel.shorts.map((short) => (
                      <div
                        key={`ch_short_${short.videoId}`}
                        className="group flex flex-col justify-between overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setActiveEmbed({
                              videoId: short.videoId,
                              title: short.title,
                              channelTitle: selectedChannel.title,
                              url: short.url,
                              isShort: true,
                            })
                          }
                          className="text-left"
                        >
                          <div className="relative aspect-[9/16] overflow-hidden bg-black">
                            <img
                              src={short.thumbnailUrl}
                              alt={short.title}
                              referrerPolicy="no-referrer"
                              loading="lazy"
                              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                            />
                            <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/35 to-transparent p-2.5 pt-10">
                              <p className="line-clamp-2 text-xs font-semibold text-white">
                                {short.title}
                              </p>
                              {short.viewsText && (
                                <p className="font-mono-data mt-0.5 text-[10px] text-[#CBD5E1]">
                                  {short.viewsText}
                                </p>
                              )}
                            </div>
                          </div>
                        </button>
                        <div className="flex items-center justify-between border-t border-[#1E293B] px-2.5 py-2">
                          <button
                            type="button"
                            onClick={() =>
                              setActiveEmbed({
                                videoId: short.videoId,
                                title: short.title,
                                channelTitle: selectedChannel.title,
                                url: short.url,
                                isShort: true,
                              })
                            }
                            className="text-[11px] font-medium text-[#F1F5F9] hover:text-white"
                          >
                            Watch Short
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleGrabToMediaGrabber(short.url, short.videoId, short.title)
                            }
                            className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                              grabStatusMap[short.videoId] === 'queued'
                                ? 'text-emerald-400'
                                : 'text-[#94A3B8] hover:text-[#38BDF8]'
                            }`}
                          >
                            {grabStatusMap[short.videoId] === 'queued' ? (
                              <Check size={12} />
                            ) : (
                              <DownloadCloud size={12} />
                            )}
                            Grab
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {channelSubTab === 'live' && (
              <div>
                {selectedChannel.isLive && selectedChannel.liveStream ? (
                  <div className="grid grid-cols-1 gap-6 rounded-2xl border border-[#EF4444]/50 bg-[#111622] p-6 lg:grid-cols-12">
                    <div className="lg:col-span-5">
                      <button
                        type="button"
                        onClick={() =>
                          setActiveEmbed({
                            videoId: selectedChannel.liveStream!.videoId,
                            title: selectedChannel.liveStream!.title,
                            channelTitle: selectedChannel.title,
                            url: `https://www.youtube.com/watch?v=${selectedChannel.liveStream!.videoId}`,
                            isLive: true,
                          })
                        }
                        className="group relative block w-full overflow-hidden rounded-xl"
                      >
                        <img
                          src={selectedChannel.liveStream.thumbnailUrl}
                          alt={selectedChannel.liveStream.title}
                          referrerPolicy="no-referrer"
                          className="aspect-video w-full object-cover transition-transform duration-300 group-hover:scale-105"
                        />
                        <div className="absolute inset-0 flex items-center justify-center bg-black/30">
                          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[#EF4444] text-white shadow-xl">
                            <Play size={22} fill="currentColor" />
                          </div>
                        </div>
                      </button>
                    </div>
                    <div className="flex flex-col justify-center space-y-4 lg:col-span-7">
                      <span className="inline-flex w-fit items-center gap-1.5 rounded bg-[#EF4444] px-2.5 py-1 text-xs font-bold text-white">
                        <Radio size={12} />
                        LIVE STREAM ACTIVE
                      </span>
                      <h2 className="font-display text-2xl font-bold text-white">
                        {selectedChannel.liveStream.title}
                      </h2>
                      <p className="font-mono-data text-xs text-[#94A3B8]">
                        {selectedChannel.title} ·{' '}
                        {selectedChannel.liveStream.watchingText || 'Streaming now'}
                      </p>
                      <div className="flex flex-wrap gap-3 pt-2">
                        <button
                          type="button"
                          onClick={() =>
                            setActiveEmbed({
                              videoId: selectedChannel.liveStream!.videoId,
                              title: selectedChannel.liveStream!.title,
                              channelTitle: selectedChannel.title,
                              url: `https://www.youtube.com/watch?v=${selectedChannel.liveStream!.videoId}`,
                              isLive: true,
                            })
                          }
                          className="inline-flex items-center gap-2 rounded-lg bg-[#EF4444] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#DC2626]"
                        >
                          <Play size={16} fill="currentColor" />
                          Watch Live Now
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleGrabToMediaGrabber(
                              `https://www.youtube.com/watch?v=${selectedChannel.liveStream!.videoId}`,
                              selectedChannel.liveStream!.videoId
                            )
                          }
                          className="inline-flex items-center gap-2 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-4 py-2.5 text-sm font-medium text-[#F1F5F9] hover:bg-[#161D2D]"
                        >
                          <DownloadCloud size={16} />
                          Archive via MediaGrabber
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-12 text-center text-sm text-[#94A3B8]">
                    {selectedChannel.title} is not currently streaming live.
                  </div>
                )}
              </div>
            )}

            {channelSubTab === 'about' && (
              <div className="max-w-3xl space-y-4 rounded-2xl border border-[#1E293B] bg-[#111622] p-6">
                <h2 className="font-display text-lg font-semibold text-white">Channel Details</h2>
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-[#CBD5E1]">
                  {selectedChannel.description || 'No channel description provided.'}
                </p>
                <div className="grid grid-cols-1 gap-3 border-t border-[#1E293B] pt-4 font-mono-data text-xs text-[#94A3B8] sm:grid-cols-2">
                  <div>Channel ID: {selectedChannel.channelId}</div>
                  <div>Handle: {selectedChannel.handle}</div>
                  <div>Subscribers: {selectedChannel.subscriberText || 'Hidden'}</div>
                  <div>Last Synced: {formatDate(selectedChannel.updatedAt)}</div>
                </div>
              </div>
            )}
          </div>
        )
      )}

      {/* YouTube / Live Stream Theater Modal */}
      {activeEmbed && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-[#05070B]/98 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-label={activeEmbed.title}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E293B] px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 sm:px-5">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                {activeEmbed.isLive && (
                  <span className="rounded bg-[#EF4444] px-2 py-0.5 text-[10px] font-bold text-white">
                    LIVE
                  </span>
                )}
                <p className="truncate font-display text-sm font-semibold text-white sm:text-base">
                  {activeEmbed.title}
                </p>
              </div>
              <p className="truncate text-xs text-[#94A3B8]">{activeEmbed.channelTitle}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() =>
                  toggleWatchQueue({
                    videoId: activeEmbed.videoId,
                    title: activeEmbed.title,
                    channelTitle: activeEmbed.channelTitle,
                    thumbnailUrl: `https://i.ytimg.com/vi/${activeEmbed.videoId}/hqdefault.jpg`,
                    url: activeEmbed.url,
                    isShort: activeEmbed.isShort,
                  })
                }
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                  ytQueueIds.has(activeEmbed.videoId)
                    ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                    : 'border-[#1E293B] bg-[#111622] text-[#F1F5F9] hover:border-amber-400/50'
                }`}
              >
                {ytQueueIds.has(activeEmbed.videoId) ? (
                  <>
                    <Check size={13} />
                    Queued
                  </>
                ) : (
                  <>
                    <ListPlus size={13} />
                    + Queue
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() =>
                  handleGrabToMediaGrabber(
                    activeEmbed.url,
                    activeEmbed.videoId,
                    activeEmbed.title,
                    'video'
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
              >
                {grabStatusMap[activeEmbed.videoId] === 'queued' ? (
                  <>
                    <Check size={14} />
                    Queued on Server
                  </>
                ) : (
                  <>
                    <DownloadCloud size={14} />
                    Grab MP4
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() =>
                  handleGrabToMediaGrabber(
                    activeEmbed.url,
                    `${activeEmbed.videoId}_mp3`,
                    activeEmbed.title,
                    'audio'
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:border-[#06B6D4] whitespace-nowrap shrink-0"
              >
                {grabStatusMap[`${activeEmbed.videoId}_mp3`] === 'queued' ? (
                  <>
                    <Check size={14} className="text-emerald-400" />
                    MP3 Queued
                  </>
                ) : (
                  <>
                    <DownloadCloud size={14} />
                    Grab MP3
                  </>
                )}
              </button>

              <a
                href={activeEmbed.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D]"
              >
                <ExternalLink size={13} />
                YouTube
              </a>

              <button
                type="button"
                onClick={() => setActiveEmbed(null)}
                aria-label="Close YouTube Player"
                className="rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#94A3B8] hover:text-white"
              >
                Close
              </button>
            </div>
          </div>

          <div className="flex flex-1 items-center justify-center bg-black p-2 sm:p-4 pb-safe">
            <iframe
              src={`https://www.youtube-nocookie.com/embed/${activeEmbed.videoId}?autoplay=1&rel=0`}
              title={activeEmbed.title}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
              allowFullScreen
              className={
                activeEmbed.isShort
                  ? 'aspect-[9/16] h-[74dvh] max-h-[820px] max-w-full rounded-xl border border-[#1E293B]'
                  : 'aspect-video w-full max-w-6xl rounded-xl border border-[#1E293B]'
              }
            />
          </div>
        </div>
      )}

      {/* Manual YouTube Channel Link / Reassign & Disambiguation Modal */}
      {linkingTarget && (() => {
        const rankedSaved = rankChannelsForQuery(linkQuery, sortedChannels);
        const currentChannelObj = linkingTarget.currentChannelId
          ? channelById.get(linkingTarget.currentChannelId) || null
          : null;
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-label="Connect or Change YouTube Channel"
          >
            <div className="w-full max-w-xl space-y-4 rounded-2xl border border-[#1E293B] bg-[#0B0F17] p-5 shadow-2xl">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#EF4444]">
                    {linkingTarget.kind === 'folder'
                      ? 'Connect Folder to YouTube Channel'
                      : linkingTarget.kind === 'videos'
                        ? `Batch Assign ${linkingTarget.items.length} Videos to Channel`
                        : linkingTarget.kind === 'channel'
                          ? 'Fix / Replace YouTube Channel ID'
                          : 'Assign Video to YouTube Channel'}
                  </p>
                  <h2 className="truncate font-display text-lg font-bold text-white">
                    {linkingTarget.kind === 'folder'
                      ? linkingTarget.folderName
                      : linkingTarget.kind === 'videos'
                        ? `${linkingTarget.items.length} Selected Downloaded Videos`
                        : linkingTarget.kind === 'channel'
                          ? linkingTarget.channel.title
                          : getCleanMediaTitle(linkingTarget.item)}
                  </h2>
                  {currentChannelObj ? (
                    <p className="mt-0.5 truncate font-mono-data text-[11px] text-[#38BDF8]">
                      Currently linked: {currentChannelObj.title} ({currentChannelObj.handle} ·{' '}
                      {currentChannelObj.channelId})
                    </p>
                  ) : (
                    <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                      Pick an exact saved channel below or search YouTube live to disambiguate similar names.
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setLinkingTarget(null)}
                  aria-label="Close"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white"
                >
                  <X size={15} />
                </button>
              </div>

              <form
                onSubmit={(e) => void handleFetchAndLinkChannel(e)}
                className="flex flex-col gap-2 sm:flex-row"
              >
                <input
                  type="text"
                  value={linkQuery}
                  onChange={(e) => setLinkQuery(e.target.value)}
                  placeholder="Paste UC... Channel ID, @handle, URL, or name to search..."
                  className="h-10 min-w-0 flex-1 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs sm:text-sm text-[#F1F5F9] placeholder:text-[#94A3B8]/60"
                />
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    disabled={searchingYt || !linkQuery.trim()}
                    onClick={() => void handleSearchYouTubeMatches()}
                    className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border border-[#38BDF8]/50 bg-[#111622] px-3 text-xs font-semibold text-[#7DD3FC] hover:bg-[#161D2D] disabled:opacity-50 whitespace-nowrap"
                  >
                    <Search size={13} />
                    {searchingYt ? 'Searching...' : 'Search YouTube'}
                  </button>
                  <button
                    type="submit"
                    disabled={linkFetching || !linkQuery.trim()}
                    className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-[#EF4444] px-3.5 text-xs font-semibold text-white hover:bg-[#DC2626] disabled:opacity-50 whitespace-nowrap"
                  >
                    <Plus size={14} />
                    {linkFetching ? 'Linking...' : 'Direct Link'}
                  </button>
                </div>
              </form>

              {linkError && (
                <div className="flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-950/25 px-3 py-2 text-xs text-red-200">
                  <AlertCircle size={14} className="shrink-0 text-red-400" />
                  <span>{linkError}</span>
                </div>
              )}

              <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                {ytSearchResults.length > 0 && (
                  <div className="space-y-1.5 pb-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#38BDF8]">
                      Live YouTube Search Results ({ytSearchResults.length})
                    </p>
                    {ytSearchResults.map((m) => (
                      <button
                        key={`yt_match_${m.channelId}`}
                        type="button"
                        disabled={linkFetching}
                        onClick={() => void resolveAndLinkChannelQuery(m.channelId)}
                        className="flex w-full items-center justify-between gap-3 rounded-xl border border-[#38BDF8]/30 bg-[#0F172A] p-2.5 text-left transition-colors hover:border-[#38BDF8]"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          {m.avatarUrl ? (
                            <img
                              src={m.avatarUrl}
                              alt={m.title}
                              referrerPolicy="no-referrer"
                              className="h-9 w-9 shrink-0 rounded-full object-cover"
                            />
                          ) : (
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#1E293B] text-xs font-bold text-white">
                              {m.title.charAt(0).toUpperCase()}
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-white">{m.title}</p>
                            <p className="truncate font-mono-data text-[11px] text-[#94A3B8]">
                              {[m.handle, m.subscriberText, m.channelId].filter(Boolean).join(' · ')}
                            </p>
                          </div>
                        </div>
                        <span className="shrink-0 rounded-md bg-[#38BDF8]/15 px-2.5 py-1 text-[11px] font-semibold text-[#7DD3FC]">
                          Select &amp; Link
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {rankedSaved.length > 0 && (
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                    Saved Channels ({rankedSaved.length})
                  </p>
                )}
                {rankedSaved.map(({ channel: ch, matchReason }) => {
                  const isCurrent = linkingTarget.currentChannelId === ch.channelId;
                  const isSimilar = similarChannelIds.has(ch.channelId);
                  return (
                    <button
                      key={ch.channelId}
                      type="button"
                      onClick={() => applyChannelLink(ch.channelId)}
                      className={`flex w-full items-center justify-between gap-3 rounded-xl border p-2.5 text-left transition-colors ${
                        isCurrent
                          ? 'border-[#EF4444]/60 bg-[#EF4444]/15'
                          : 'border-[#1E293B] bg-[#111622] hover:border-[#38BDF8]/50'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <img
                          src={ch.avatarUrl}
                          alt={ch.title}
                          referrerPolicy="no-referrer"
                          className="h-9 w-9 shrink-0 rounded-full object-cover"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <p className="truncate text-sm font-semibold text-white">{ch.title}</p>
                            {isSimilar && (
                              <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                                Similar Name
                              </span>
                            )}
                            {linkQuery.trim() && matchReason !== 'similar-name' && (
                              <span className="shrink-0 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-200">
                                {matchReason === 'exact-id'
                                  ? 'Exact ID'
                                  : matchReason === 'exact-handle'
                                    ? 'Exact @handle'
                                    : 'Exact Match'}
                              </span>
                            )}
                          </div>
                          <p className="truncate font-mono-data text-[11px] text-[#94A3B8]">
                            {[ch.handle, ch.subscriberText, ch.channelId].filter(Boolean).join(' · ')}
                          </p>
                        </div>
                      </div>
                      {isCurrent && (
                        <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-[#EF4444]">
                          <Check size={14} />
                          Linked
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1E293B] pt-3">
                {linkingTarget.kind !== 'channel' ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => applyChannelLink('__unlinked__')}
                      className="rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-red-300 hover:border-red-500/40"
                    >
                      Unlink Channel
                    </button>
                    <button
                      type="button"
                      onClick={() => applyChannelLink(null)}
                      className="rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#94A3B8] hover:text-white"
                    >
                      Reset to Auto-Match
                    </button>
                  </div>
                ) : (
                  <p className="font-mono-data text-[11px] text-[#64748B]">
                    Tip: Paste a YouTube channel&apos;s UC... ID to replace mismatched info.
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => setLinkingTarget(null)}
                  className="rounded-lg border border-[#1E293B] bg-[#111622] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#161D2D]"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
});

interface ChannelProfileCardProps {
  channel: YouTubeChannel;
  downloadedCount: number;
  folderName?: string;
  isSimilarName?: boolean;
  isRefreshing: boolean;
  onSelect: () => void;
  onRelinkFolder?: () => void;
  onChangeChannelId?: () => void;
  onRefresh: () => void;
  onToggleFavorite?: () => void;
  onToggleFollow?: () => void;
  onToggleAutoGrab?: () => void;
  onRemove: () => void;
}

const ChannelProfileCard: React.FC<ChannelProfileCardProps> = ({
  channel,
  downloadedCount,
  folderName,
  isSimilarName = false,
  isRefreshing,
  onSelect,
  onRelinkFolder,
  onChangeChannelId,
  onRefresh,
  onToggleFavorite,
  onToggleFollow,
  onToggleAutoGrab,
  onRemove,
}) => (
  <div className="group overflow-hidden rounded-2xl border border-[#1E293B] bg-[#111622] transition-colors hover:border-[#EF4444]/60">
    <button type="button" onClick={onSelect} className="block w-full text-left">
      <div className="relative h-28 w-full overflow-hidden bg-[#07090F]">
        {channel.bannerUrl ? (
          <img
            src={channel.bannerUrl}
            alt={`${channel.title} banner`}
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover opacity-80 transition-transform duration-300 group-hover:scale-105"
          />
        ) : (
          <div className="h-full w-full bg-gradient-to-r from-[#450A0A]/50 via-[#111622] to-[#0A0D14]" />
        )}
        {channel.isLive && (
          <span className="absolute top-2.5 right-2.5 inline-flex items-center gap-1.5 rounded-md bg-[#EF4444] px-2 py-0.5 text-[11px] font-bold tracking-wide text-white shadow">
            <Radio size={11} />
            LIVE
          </span>
        )}
        {isSimilarName && (
          <span className="absolute top-2.5 left-2.5 inline-flex items-center rounded bg-amber-500/90 px-2 py-0.5 text-[10px] font-bold text-[#0A0D14]">
            Similar Name · Check @handle
          </span>
        )}
      </div>

      <div className="flex items-start gap-3.5 p-4">
        <img
          src={channel.avatarUrl}
          alt={channel.title}
          referrerPolicy="no-referrer"
          className="-mt-9 relative z-10 h-14 w-14 shrink-0 rounded-full border-2 border-[#111622] bg-[#07090F] object-cover"
        />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-1.5">
            <p className="truncate font-display text-base font-bold text-[#F1F5F9]">
              {channel.title}
            </p>
            {channel.isFavorite && (
              <Star size={13} fill="currentColor" className="shrink-0 text-amber-400" />
            )}
          </div>
          <p className="font-mono-data truncate text-xs text-[#94A3B8]">
            {[
              channel.handle,
              channel.subscriberText,
              isSimilarName ? channel.channelId.slice(0, 12) + '…' : null,
              downloadedCount > 0 ? `${downloadedCount} local` : `${channel.videos.length} recent`,
              channel.shorts?.length ? `${channel.shorts.length} shorts` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {channel.description && (
            <p className="line-clamp-2 pt-1 text-xs text-[#94A3B8]/90">{channel.description}</p>
          )}
        </div>
      </div>
    </button>

    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1E293B] px-4 py-2.5">
      <div className="flex items-center gap-2.5">
        {onToggleFavorite && (
          <button
            type="button"
            onClick={onToggleFavorite}
            title={channel.isFavorite ? 'Remove Favorite' : 'Favorite Channel'}
            className={`inline-flex items-center gap-1 text-xs font-medium ${
              channel.isFavorite ? 'text-amber-400' : 'text-[#94A3B8] hover:text-amber-300'
            }`}
          >
            <Star size={12} fill={channel.isFavorite ? 'currentColor' : 'none'} />
          </button>
        )}
        {onToggleFollow && (
          <button
            type="button"
            onClick={onToggleFollow}
            className={`inline-flex items-center gap-1 text-xs font-medium ${
              channel.isFollowing !== false
                ? 'text-emerald-400'
                : 'text-[#94A3B8] hover:text-white'
            }`}
          >
            {channel.isFollowing !== false ? <UserCheck size={12} /> : <UserPlus size={12} />}
            {channel.isFollowing !== false ? 'Following' : 'Follow'}
          </button>
        )}
        {onToggleAutoGrab && (
          <button
            type="button"
            onClick={onToggleAutoGrab}
            title="Auto-Grab new uploads & Shorts every 15-20m"
            className={`inline-flex items-center gap-1 text-xs font-medium ${
              channel.autoGrab ? 'text-[#38BDF8]' : 'text-[#94A3B8] hover:text-[#38BDF8]'
            }`}
          >
            <Bell size={12} />
            Auto
          </button>
        )}
      </div>

      <div className="flex items-center gap-3">
        {folderName && onRelinkFolder ? (
          <button
            type="button"
            onClick={onRelinkFolder}
            title={`Change YouTube channel linked to folder "${folderName}"`}
            className="inline-flex items-center gap-1 text-xs text-[#38BDF8] hover:underline whitespace-nowrap"
          >
            <Link2 size={12} />
            Relink
          </button>
        ) : onChangeChannelId ? (
          <button
            type="button"
            onClick={onChangeChannelId}
            title="Fix or manually enter a different YouTube Channel ID"
            className="inline-flex items-center gap-1 text-xs text-[#38BDF8] hover:underline whitespace-nowrap"
          >
            <Link2 size={12} />
            Fix ID
          </button>
        ) : null}
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex items-center gap-1 text-xs text-[#94A3B8] hover:text-white whitespace-nowrap"
        >
          <RefreshCw size={12} className={isRefreshing ? 'animate-spin' : ''} />
          Sync
        </button>
        <button
          type="button"
          onClick={onRemove}
          className="inline-flex items-center gap-1 text-xs text-[#94A3B8] hover:text-red-400"
        >
          <Trash2 size={12} />
        </button>
      </div>
    </div>
  </div>
);

interface VideoFeedCardProps {
  video: YouTubeVideo;
  channelTitle: string;
  channelAvatar?: string;
  grabStatus?: 'queued' | 'error';
  audioGrabStatus?: 'queued' | 'error';
  isQueued?: boolean;
  onToggleQueue?: () => void;
  onWatch: () => void;
  onGrab: () => void;
  onGrabAudio?: () => void;
  formatDate: (iso: string) => string;
}

const VideoFeedCard: React.FC<VideoFeedCardProps> = ({
  video,
  channelTitle,
  channelAvatar,
  grabStatus,
  audioGrabStatus,
  isQueued = false,
  onToggleQueue,
  onWatch,
  onGrab,
  onGrabAudio,
  formatDate,
}) => {
  return (
    <div className="group flex flex-col justify-between overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
      <button type="button" onClick={onWatch} className="text-left">
        <div className="relative aspect-video overflow-hidden bg-black">
          <img
            src={video.thumbnailUrl}
            alt={video.title}
            referrerPolicy="no-referrer"
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
          <div className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/40">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#EF4444] text-white opacity-0 shadow-xl transition-opacity group-hover:opacity-100">
              <Play size={17} fill="currentColor" />
            </div>
          </div>
        </div>

        <div className="flex items-start gap-3 p-3.5">
          {channelAvatar && (
            <img
              src={channelAvatar}
              alt={channelTitle}
              referrerPolicy="no-referrer"
              className="h-8 w-8 shrink-0 rounded-full object-cover"
            />
          )}
          <div className="min-w-0 space-y-1">
            <p className="line-clamp-2 text-sm font-semibold text-[#F1F5F9] group-hover:text-white">
              {video.title}
            </p>
            <p className="truncate text-xs text-[#94A3B8]">{channelTitle}</p>
            <p className="font-mono-data truncate text-[11px] text-[#94A3B8]">
              {[video.viewsText, formatDate(video.publishedAt)].filter(Boolean).join(' · ')}
            </p>
          </div>
        </div>
      </button>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1E293B] px-3.5 py-2">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onWatch}
            className="text-xs font-medium text-[#F1F5F9] hover:text-white whitespace-nowrap shrink-0"
          >
            Watch
          </button>
          {onToggleQueue && (
            <button
              type="button"
              onClick={onToggleQueue}
              className={`inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap shrink-0 ${
                isQueued ? 'text-amber-300' : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              {isQueued ? <Check size={12} /> : <ListPlus size={12} />}
              {isQueued ? 'Saved' : 'Queue'}
            </button>
          )}
        </div>
        <div className="flex items-center gap-3 shrink-0">
          {onGrabAudio && (
            <button
              type="button"
              onClick={onGrabAudio}
              title="Grab Audio MP3 to Music Library"
              className={`inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap shrink-0 ${
                audioGrabStatus === 'queued'
                  ? 'text-emerald-400'
                  : audioGrabStatus === 'error'
                  ? 'text-red-400'
                  : 'text-[#94A3B8] hover:text-[#06B6D4]'
              }`}
            >
              {audioGrabStatus === 'queued' ? (
                <>
                  <Check size={12} />
                  MP3
                </>
              ) : (
                <>
                  <Music size={12} />
                  MP3
                </>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={onGrab}
            className={`inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap shrink-0 ${
              grabStatus === 'queued'
                ? 'text-emerald-400'
                : grabStatus === 'error'
                ? 'text-red-400'
                : 'text-[#94A3B8] hover:text-[#2563EB]'
            }`}
          >
            {grabStatus === 'queued' ? (
              <>
                <Check size={12} />
                Queued
              </>
            ) : grabStatus === 'error' ? (
              <>
                <DownloadCloud size={12} />
                Retry Grab
              </>
            ) : (
              <>
                <DownloadCloud size={12} />
                Grab to Server
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
