import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  DownloadCloud,
  ExternalLink,
  Folder,
  FolderOpen,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Settings,
  Trash2,
  Youtube,
} from 'lucide-react';
import {
  BridgeSettings,
  BridgeVerifyResponse,
  MediaItem,
  YouTubeChannel,
  YouTubeVideo,
} from '../types/omnigrid';
import { grabMedia } from '../services/bridge';
import {
  extractYouTubeVideoId,
  formatBytes,
  getCleanMediaTitle,
  groupYouTubeFolderByChannel,
  isShortOrSocialVideoUrl,
  YouTubeFolderGroup,
} from '../utils/format';
import { MediaArtwork } from './MediaArtwork';

interface YouTubeViewProps {
  channels: YouTubeChannel[];
  downloadedVideos: MediaItem[];
  youtubeFolderHint: string;
  serverYoutubeDir: string;
  bridgeSettings: BridgeSettings;
  connectedServer: BridgeVerifyResponse | null;
  onAddChannel: (channel: YouTubeChannel) => void;
  onRemoveChannel: (channelId: string) => void;
  onRefreshChannel: (channel: YouTubeChannel) => Promise<void>;
  onGoToSettings: () => void;
  onOpenLocalVideos: () => void;
  onPlayDownloadedVideo: (item: MediaItem) => void;
  onRefreshCatalog: () => void;
  requestedChannelQuery?: string | null;
  onClearRequestedChannel?: () => void;
}

interface ActiveEmbed {
  videoId: string;
  title: string;
  channelTitle: string;
  url: string;
  isLive?: boolean;
}

const GENERIC_FOLDER_NAMES = new Set([
  'youtube',
  'youtube uploads',
  'library root',
  'downloads',
  'videos',
]);

function normalizeName(val: string): string {
  return val.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function matchFolderToChannel(
  folderName: string,
  channels: YouTubeChannel[]
): YouTubeChannel | undefined {
  const cleanFolder = normalizeName(folderName);
  if (!cleanFolder) return undefined;
  return channels.find((ch) => {
    const cleanTitle = normalizeName(ch.title);
    const cleanHandle = normalizeName(ch.handle.replace(/^@/, ''));
    return (
      cleanTitle === cleanFolder ||
      cleanHandle === cleanFolder ||
      (cleanFolder.length > 3 && (cleanTitle.includes(cleanFolder) || cleanFolder.includes(cleanTitle)))
    );
  });
}

export const YouTubeView: React.FC<YouTubeViewProps> = ({
  channels,
  downloadedVideos,
  youtubeFolderHint,
  serverYoutubeDir,
  bridgeSettings,
  connectedServer,
  onAddChannel,
  onRemoveChannel,
  onRefreshChannel,
  onGoToSettings,
  onOpenLocalVideos,
  onPlayDownloadedVideo,
  onRefreshCatalog,
  requestedChannelQuery,
  onClearRequestedChannel,
}) => {
  const [tab, setTab] = useState<'recent' | 'channels' | 'videos' | 'live'>('recent');
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(null);
  const [selectedFolderOnly, setSelectedFolderOnly] = useState<YouTubeFolderGroup | null>(null);
  const [channelSubTab, setChannelSubTab] = useState<'downloaded' | 'videos' | 'live' | 'about'>(
    'downloaded'
  );

  const [channelQuery, setChannelQuery] = useState('');
  const [addingChannel, setAddingChannel] = useState(false);
  const [isSyncingFolders, setIsSyncingFolders] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);

  const [liveUrlInput, setLiveUrlInput] = useState('');
  const [activeEmbed, setActiveEmbed] = useState<ActiveEmbed | null>(null);
  const [grabStatusMap, setGrabStatusMap] = useState<Record<string, 'queued' | 'error'>>({});

  const attemptedFolderSyncRef = useRef<Set<string>>(new Set());

  const recentDownloadedVideos = useMemo(
    () =>
      [...downloadedVideos].sort(
        (a, b) => (Date.parse(b.modifiedAt) || 0) - (Date.parse(a.modifiedAt) || 0)
      ),
    [downloadedVideos]
  );

  const folderGroups = useMemo(
    () => groupYouTubeFolderByChannel(downloadedVideos, youtubeFolderHint),
    [downloadedVideos, youtubeFolderHint]
  );

  // Pair folder groups with enriched YouTubeChannel profiles
  const folderChannelPairs = useMemo(() => {
    const matchedChannelIds = new Set<string>();
    const pairs = folderGroups.map((group) => {
      const matched = matchFolderToChannel(group.channelName, channels);
      if (matched) matchedChannelIds.add(matched.channelId);
      return { group, channel: matched || null };
    });
    const extraFollowedChannels = channels.filter((c) => !matchedChannelIds.has(c.channelId));
    return { pairs, extraFollowedChannels };
  }, [folderGroups, channels]);

  // Automatically enrich newly discovered YouTube folder subfolders with real YouTube channel data
  useEffect(() => {
    let cancelled = false;
    const missing = folderGroups.filter((g) => {
      const lower = g.channelName.trim().toLowerCase();
      if (GENERIC_FOLDER_NAMES.has(lower)) return false;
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
  }, [folderGroups, channels, onAddChannel]);

  const selectedChannel = useMemo(
    () => channels.find((c) => c.channelId === selectedChannelId) || null,
    [channels, selectedChannelId]
  );

  const liveChannels = useMemo(() => channels.filter((c) => c.isLive && c.liveStream), [channels]);

  const allLatestVideos = useMemo(() => {
    const combined: Array<{ channel: YouTubeChannel; video: YouTubeVideo }> = [];
    for (const ch of channels) {
      for (const vid of ch.videos || []) {
        combined.push({ channel: ch, video: vid });
      }
    }
    return combined.sort((a, b) => b.video.publishedAt.localeCompare(a.video.publishedAt));
  }, [channels]);

  const channelDownloadedVideos = useMemo(() => {
    if (!selectedChannel) return [];
    const matchedPair = folderChannelPairs.pairs.find(
      (p) => p.channel?.channelId === selectedChannel.channelId
    );
    if (matchedPair) return matchedPair.group.videos;

    const titleLower = selectedChannel.title.toLowerCase();
    const handleLower = selectedChannel.handle.toLowerCase();
    return downloadedVideos.filter((v) => {
      const p = (v.relativePath || v.filename).toLowerCase();
      return p.includes(titleLower) || (handleLower && p.includes(handleLower));
    });
  }, [selectedChannel, folderChannelPairs, downloadedVideos]);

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
      const ch = data as YouTubeChannel;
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

  const handleGrabToMediaGrabber = async (videoUrl: string, key: string, title?: string) => {
    if (!connectedServer) {
      setAddError('Connect your MediaGrabber server in Settings to send downloads remotely.');
      return;
    }
    const isShort =
      isShortOrSocialVideoUrl(videoUrl) || (title ? /#shorts?\b/i.test(title) : false);
    const targetLibrary: 'gallery' | 'youtube' = isShort ? 'gallery' : 'youtube';
    try {
      await grabMedia(bridgeSettings, {
        url: videoUrl,
        mode: 'video',
        target_library: targetLibrary,
        options: {
          embed_subtitles: true,
          sponsorblock: true,
          playlist_mode: 'single',
          target_library: targetLibrary,
          destination: targetLibrary,
          is_short: isShort,
        },
      });
      setGrabStatusMap((prev) => ({ ...prev, [key]: 'queued' }));
      setTimeout(() => onRefreshCatalog(), 3000);
    } catch {
      setGrabStatusMap((prev) => ({ ...prev, [key]: 'error' }));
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

            <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] p-1 self-start">
              {(
                [
                  { id: 'recent', label: `Recently Added (${recentDownloadedVideos.length})` },
                  { id: 'channels', label: `Channels (${totalChannelsCount})` },
                  { id: 'videos', label: 'YouTube Feed' },
                  { id: 'live', label: `Live (${liveChannels.length})` },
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
              className="flex gap-2 rounded-xl border border-[#1E293B] bg-[#111622] p-3"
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
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-4 text-xs font-semibold text-[#F1F5F9] hover:border-[#EF4444] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Plus size={14} />
                {addingChannel ? 'Syncing...' : 'Add Channel'}
              </button>
            </form>

            <form
              onSubmit={handleOpenLiveUrl}
              className="flex gap-2 rounded-xl border border-[#1E293B] bg-[#111622] p-3"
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
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-4 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D] whitespace-nowrap shrink-0"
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

              {recentDownloadedVideos.length === 0 ? (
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
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {recentDownloadedVideos.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onPlayDownloadedVideo(item)}
                      className="group text-left"
                    >
                      <div className="relative overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
                        <MediaArtwork
                          src={item.artworkUrl}
                          alt={item.title}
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
                      <p className="mt-2 line-clamp-2 text-sm font-medium text-[#F1F5F9] group-hover:text-white">
                        {getCleanMediaTitle(item)}
                      </p>
                      <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                        {item.artist ? `${item.artist} · ` : ''}
                        {item.extension.replace('.', '').toUpperCase()} · {formatBytes(item.sizeBytes)}
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: CHANNELS (Folder-sourced + Followed) */}
          {tab === 'channels' && (
            <>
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
                  {/* Folder Channels (Enriched or Unmatched) */}
                  {folderChannelPairs.pairs.map(({ group, channel }) => {
                    if (channel) {
                      return (
                        <ChannelProfileCard
                          key={`folder_${group.channelName}_${channel.channelId}`}
                          channel={channel}
                          downloadedCount={group.videos.length}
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
                          onRefresh={async () => {
                            setRefreshingId(channel.channelId);
                            await onRefreshChannel(channel);
                            setRefreshingId(null);
                          }}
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
                        <div className="flex items-center justify-between border-t border-[#1E293B] px-4 py-2.5">
                          <button
                            type="button"
                            disabled={addingChannel}
                            onClick={() => fetchAndAddChannel(group.channelName)}
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#EF4444] hover:underline"
                          >
                            <RefreshCw size={12} />
                            Match YouTube Channel
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedFolderOnly(group)}
                            className="text-xs text-[#94A3B8] hover:text-white"
                          >
                            Open Folder
                          </button>
                        </div>
                      </div>
                    );
                  })}

                  {/* Extra followed channels without downloaded videos yet */}
                  {folderChannelPairs.extraFollowedChannels.map((ch) => (
                    <ChannelProfileCard
                      key={ch.channelId}
                      channel={ch}
                      downloadedCount={0}
                      isRefreshing={refreshingId === ch.channelId}
                      onSelect={() => {
                        setSelectedFolderOnly(null);
                        setSelectedChannelId(ch.channelId);
                        setChannelSubTab(ch.isLive ? 'live' : 'videos');
                      }}
                      onRefresh={async () => {
                        setRefreshingId(ch.channelId);
                        await onRefreshChannel(ch);
                        setRefreshingId(null);
                      }}
                      onRemove={() => onRemoveChannel(ch.channelId)}
                    />
                  ))}
                </div>
              )}
            </>
          )}

          {/* TAB 3: LATEST YOUTUBE UPLOADS */}
          {tab === 'videos' && (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {allLatestVideos.length === 0 ? (
                <div className="col-span-full rounded-xl border border-[#1E293B] bg-[#111622] p-12 text-center text-sm text-[#94A3B8]">
                  Sync your YouTube folder channels or add a channel above to view its live YouTube
                  uploads.
                </div>
              ) : (
                allLatestVideos.map(({ channel, video }) => (
                  <VideoFeedCard
                    key={`${channel.channelId}_${video.videoId}`}
                    video={video}
                    channelTitle={channel.title}
                    channelAvatar={channel.avatarUrl}
                    grabStatus={grabStatusMap[video.videoId]}
                    onWatch={() =>
                      setActiveEmbed({
                        videoId: video.videoId,
                        title: video.title,
                        channelTitle: channel.title,
                        url: video.url,
                      })
                    }
                    onGrab={() => handleGrabToMediaGrabber(video.url, video.videoId, video.title)}
                    formatDate={formatDate}
                  />
                ))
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
        </>
      ) : selectedFolderOnly && !selectedChannel ? (
        /* Unmatched Folder Channel Detail View */
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setSelectedFolderOnly(null)}
              className="inline-flex items-center gap-2 text-sm font-medium text-[#94A3B8] hover:text-white"
            >
              <ArrowLeft size={16} />
              Back to Channels
            </button>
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
              <button
                key={item.id}
                type="button"
                onClick={() => onPlayDownloadedVideo(item)}
                className="group text-left"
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
            ))}
          </div>
        </div>
      ) : (
        selectedChannel && (
          /* Enriched YouTube Channel Detail View */
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setSelectedChannelId(null)}
                className="inline-flex items-center gap-2 text-sm font-medium text-[#94A3B8] hover:text-white"
              >
                <ArrowLeft size={16} />
                Back to All Channels
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    setRefreshingId(selectedChannel.channelId);
                    await onRefreshChannel(selectedChannel);
                    setRefreshingId(null);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D]"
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
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D]"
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

              <div className="flex gap-1 border-t border-[#1E293B] px-6 py-2">
                {(
                  [
                    {
                      id: 'downloaded',
                      label: `Folder Videos (${channelDownloadedVideos.length})`,
                    },
                    { id: 'videos', label: `Latest on YouTube (${selectedChannel.videos.length})` },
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
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onPlayDownloadedVideo(item)}
                      className="group text-left"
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
          <div className="flex items-center justify-between gap-4 border-b border-[#1E293B] px-5 py-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                {activeEmbed.isLive && (
                  <span className="rounded bg-[#EF4444] px-2 py-0.5 text-[10px] font-bold text-white">
                    LIVE
                  </span>
                )}
                <p className="truncate font-display text-base font-semibold text-white">
                  {activeEmbed.title}
                </p>
              </div>
              <p className="truncate text-xs text-[#94A3B8]">{activeEmbed.channelTitle}</p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() =>
                  handleGrabToMediaGrabber(
                    activeEmbed.url,
                    activeEmbed.videoId,
                    activeEmbed.title
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
              >
                {grabStatusMap[activeEmbed.videoId] === 'queued' ? (
                  <>
                    <Check size={14} />
                    Queued in MediaGrabber
                  </>
                ) : (
                  <>
                    <DownloadCloud size={14} />
                    Grab to Server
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

          <div className="flex flex-1 items-center justify-center bg-black p-4">
            <iframe
              src={`https://www.youtube-nocookie.com/embed/${activeEmbed.videoId}?autoplay=1&rel=0`}
              title={activeEmbed.title}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
              allowFullScreen
              className="aspect-video w-full max-w-6xl rounded-xl border border-[#1E293B]"
            />
          </div>
        </div>
      )}
    </div>
  );
};

interface ChannelProfileCardProps {
  channel: YouTubeChannel;
  downloadedCount: number;
  isRefreshing: boolean;
  onSelect: () => void;
  onRefresh: () => void;
  onRemove: () => void;
}

const ChannelProfileCard: React.FC<ChannelProfileCardProps> = ({
  channel,
  downloadedCount,
  isRefreshing,
  onSelect,
  onRefresh,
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
      </div>

      <div className="flex items-start gap-3.5 p-4">
        <img
          src={channel.avatarUrl}
          alt={channel.title}
          referrerPolicy="no-referrer"
          className="-mt-9 relative z-10 h-14 w-14 shrink-0 rounded-full border-2 border-[#111622] bg-[#07090F] object-cover"
        />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="truncate font-display text-base font-bold text-[#F1F5F9]">
            {channel.title}
          </p>
          <p className="font-mono-data truncate text-xs text-[#94A3B8]">
            {[
              channel.handle,
              channel.subscriberText,
              downloadedCount > 0 ? `${downloadedCount} local` : `${channel.videos.length} recent`,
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

    <div className="flex items-center justify-between border-t border-[#1E293B] px-4 py-2.5">
      <button
        type="button"
        onClick={onRefresh}
        className="inline-flex items-center gap-1.5 text-xs text-[#94A3B8] hover:text-white"
      >
        <RefreshCw size={12} className={isRefreshing ? 'animate-spin' : ''} />
        Sync Channel
      </button>
      <button
        type="button"
        onClick={onRemove}
        className="inline-flex items-center gap-1 text-xs text-[#94A3B8] hover:text-red-400"
      >
        <Trash2 size={12} />
        Remove
      </button>
    </div>
  </div>
);

interface VideoFeedCardProps {
  video: YouTubeVideo;
  channelTitle: string;
  channelAvatar?: string;
  grabStatus?: 'queued' | 'error';
  onWatch: () => void;
  onGrab: () => void;
  formatDate: (iso: string) => string;
}

const VideoFeedCard: React.FC<VideoFeedCardProps> = ({
  video,
  channelTitle,
  channelAvatar,
  grabStatus,
  onWatch,
  onGrab,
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

      <div className="flex items-center justify-between border-t border-[#1E293B] px-3.5 py-2">
        <button
          type="button"
          onClick={onWatch}
          className="text-xs font-medium text-[#F1F5F9] hover:text-white"
        >
          Watch
        </button>
        <button
          type="button"
          onClick={onGrab}
          className={`inline-flex items-center gap-1 text-xs font-medium ${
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
          ) : (
            <>
              <DownloadCloud size={12} />
              Grab to Server
            </>
          )}
        </button>
      </div>
    </div>
  );
};
