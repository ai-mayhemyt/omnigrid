import React, { useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Bell,
  BellRing,
  CalendarDays,
  CalendarClock,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Clock,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FastForward,
  FileText,
  LayoutGrid,
  Maximize,
  Minimize,
  PictureInPicture2,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Repeat,
  Rewind,
  Search,
  Shuffle,
  Star,
  Trash2,
  Tv,
  Upload,
  X,
} from 'lucide-react';
import {
  BridgeSettings,
  BridgeVerifyResponse,
  DvrRecording,
  DvrSeriesPass,
  LiveTvChannel,
  LiveTvChannelOverride,
  LiveTvPreferences,
  LiveTvProgram,
  ProgramReminder,
  StreamHealthResult,
  VirtualChannel,
} from '../types/omnigrid';
import {
  cancelOrDeleteDvrRecording,
  createDvrSeriesPass,
  deleteDvrSeriesPass,
  fetchDvrRecordings,
  fetchDvrSeriesPasses,
  grabMedia,
  matchDvrSeriesPasses,
  scheduleDvrRecording,
  updateDvrSeriesPass,
} from '../services/bridge';
import {
  checkStreamsHealth,
  createVirtualChannel,
  deleteVirtualChannel,
  fetchLiveTvPrefs,
  fetchVirtualChannels,
  saveLiveTvPrefs,
  tuneVirtualChannelNow,
} from '../services/bridge-pro';
import { fetchChannelOverrides, saveChannelOverride } from '../services/bridge-mega';

interface LiveTvViewProps {
  channels: LiveTvChannel[];
  programs: LiveTvProgram[];
  reminders?: ProgramReminder[];
  bridgeSettings: BridgeSettings;
  connectedServer: BridgeVerifyResponse | null;
  initialChannelId?: string | null;
  onClearInitialChannel?: () => void;
  onSetChannels: (channels: LiveTvChannel[]) => void;
  onAddChannel: (channel: LiveTvChannel) => void;
  onRemoveChannel: (channelId: string) => void;
  onSetPrograms: (programs: LiveTvProgram[]) => void;
  onToggleReminder?: (channel: LiveTvChannel, program: LiveTvProgram) => void;
  onUpdateBridgeSettings: (next: BridgeSettings) => void;
  onGoToSettings: () => void;
  onOpenMultiView?: () => void;
  onOpenCalendar?: () => void;
}

const PUBLIC_M3U_PRESETS = [
  {
    label: 'IPTV-Org · News',
    url: 'https://iptv-org.github.io/iptv/categories/news.m3u',
  },
  {
    label: 'IPTV-Org · Science',
    url: 'https://iptv-org.github.io/iptv/categories/science.m3u',
  },
  {
    label: 'IPTV-Org · Music',
    url: 'https://iptv-org.github.io/iptv/categories/music.m3u',
  },
  {
    label: 'IPTV-Org · Documentary',
    url: 'https://iptv-org.github.io/iptv/categories/documentary.m3u',
  },
];

function matchChannelPrograms(
  channel: LiveTvChannel,
  programs: LiveTvProgram[]
): LiveTvProgram[] {
  const tvgLower = (channel.tvgId || '').trim().toLowerCase();
  const nameLower = channel.name.trim().toLowerCase();
  return programs
    .filter((p) => {
      const pChan = p.channelId.trim().toLowerCase();
      if (tvgLower && pChan === tvgLower) return true;
      return pChan === nameLower || pChan.includes(nameLower) || nameLower.includes(pChan);
    })
    .sort((a, b) => a.startMs - b.startMs);
}

function formatClock(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export const LiveTvView: React.FC<LiveTvViewProps> = ({
  channels: rawChannels,
  programs,
  reminders = [],
  bridgeSettings,
  connectedServer,
  initialChannelId,
  onClearInitialChannel,
  onSetChannels,
  onAddChannel,
  onRemoveChannel,
  onSetPrograms,
  onToggleReminder,
  onUpdateBridgeSettings,
  onGoToSettings,
  onOpenMultiView,
  onOpenCalendar,
}) => {
  const [tab, setTab] = useState<'channels' | 'guide' | 'onnow' | 'dvr' | 'virtual' | 'tuners'>('channels');
  const [groupFilter, setGroupFilter] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState('');

  // Favorites, Hidden channels, Channel Overrides, Backup Failover, Stream Health, Timeshift
  const [channelOverrides, setChannelOverrides] = useState<LiveTvChannelOverride[]>([]);
  const [editingChannel, setEditingChannel] = useState<LiveTvChannel | null>(null);
  const [editChNumber, setEditChNumber] = useState('');
  const [editChName, setEditChName] = useState('');
  const [editChGroup, setEditChGroup] = useState('');
  const [editChLogo, setEditChLogo] = useState('');
  const [editChBackupUrl, setEditChBackupUrl] = useState('');
  const [usingBackupStream, setUsingBackupStream] = useState(false);

  const [prefs, setPrefs] = useState<LiveTvPreferences>({ favoriteChannelIds: [], hiddenChannelIds: [] });
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [showHiddenChannels, setShowHiddenChannels] = useState(false);
  const [healthMap, setHealthMap] = useState<Record<string, StreamHealthResult>>({});
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [behindLiveSec, setBehindLiveSec] = useState(0);
  const [virtualChannels, setVirtualChannels] = useState<VirtualChannel[]>([]);
  const [vcName, setVcName] = useState('');
  const [vcSource, setVcSource] = useState<'movies' | 'tv' | 'youtube' | 'music'>('tv');
  const virtualSeekRef = useRef<number | null>(null);

  const channels = useMemo(() => {
    const ovMap = new Map(channelOverrides.map((o) => [o.channelId, o]));
    return rawChannels.map((c) => {
      const ov = ovMap.get(c.id);
      if (!ov) return c;
      return {
        ...c,
        number: ov.customNumber || c.number,
        name: ov.customName || c.name,
        logo: ov.customLogo || c.logo,
        group: ov.customGroup || c.group,
        backupUrl: ov.backupUrl || c.backupUrl,
      };
    });
  }, [rawChannels, channelOverrides]);

  const [m3uUrlInput, setM3uUrlInput] = useState(bridgeSettings.liveTvM3uUrl || '');
  const [epgUrlInput, setEpgUrlInput] = useState(bridgeSettings.liveTvEpgUrl || '');
  const [isLoadingM3u, setIsLoadingM3u] = useState(false);
  const [isLoadingEpg, setIsLoadingEpg] = useState(false);
  const [tunerError, setTunerError] = useState<string | null>(null);
  const [tunerMessage, setTunerMessage] = useState<string | null>(null);

  const [customName, setCustomName] = useState('');
  const [customUrl, setCustomUrl] = useState('');
  const [customGroup, setCustomGroup] = useState('General');
  const [customNumber, setCustomNumber] = useState('');
  const [customLogo, setCustomLogo] = useState('');

  const [activeChannel, setActiveChannel] = useState<LiveTvChannel | null>(null);
  const [playbackMode, setPlaybackMode] = useState<'auto' | 'proxy' | 'ffmpeg-hls' | 'direct'>('auto');
  const [liveFitMode, setLiveFitMode] = useState<'contain' | 'cover'>('contain');
  const [isPipActive, setIsPipActive] = useState(false);
  const [drawerSearch, setDrawerSearch] = useState('');
  const [drawerFavOnly, setDrawerFavOnly] = useState(false);
  const [streamStatus, setStreamStatus] = useState<string | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [isMutedAutoplay, setIsMutedAutoplay] = useState(false);
  const [dvrQueuedId, setDvrQueuedId] = useState<string | null>(null);
  const [dvrRecordings, setDvrRecordings] = useState<DvrRecording[]>([]);
  const [dvrSeriesPasses, setDvrSeriesPasses] = useState<DvrSeriesPass[]>([]);
  const [dvrLoading, setDvrLoading] = useState(false);
  const [dvrDurationMin, setDvrDurationMin] = useState<number>(30);
  const [dvrPadBeforeMin, setDvrPadBeforeMin] = useState<number>(2);
  const [dvrPadAfterMin, setDvrPadAfterMin] = useState<number>(5);
  const [dvrBusyChannelId, setDvrBusyChannelId] = useState<string | null>(null);
  const [passTitleInput, setPassTitleInput] = useState('');
  const [passChannelId, setPassChannelId] = useState('any');
  const [passMatchMode, setPassMatchMode] = useState<'all' | 'new-window'>('all');
  const [passKeepMax, setPassKeepMax] = useState<number>(10);
  const [passBusy, setPassBusy] = useState(false);
  const [previewDvrId, setPreviewDvrId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const lastAutoMatchedEpgRef = useRef<string>('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const m3uFileRef = useRef<HTMLInputElement | null>(null);
  const epgFileRef = useRef<HTMLInputElement | null>(null);

  const selectChannel = (ch: LiveTvChannel) => {
    setPlaybackMode('auto');
    setStreamError(null);
    setIsMutedAutoplay(false);
    setBehindLiveSec(0);
    setUsingBackupStream(false);
    setActiveChannel(ch);
  };

  const loadDvr = async () => {
    setDvrLoading(true);
    try {
      const [list, passes] = await Promise.all([
        fetchDvrRecordings(),
        fetchDvrSeriesPasses(),
      ]);
      setDvrRecordings(list);
      setDvrSeriesPasses(passes);
    } catch {
      // ignore transient
    } finally {
      setDvrLoading(false);
    }
  };

  useEffect(() => {
    loadDvr();
    fetchLiveTvPrefs().then(setPrefs);
    fetchVirtualChannels().then(setVirtualChannels);
    fetchChannelOverrides().then(setChannelOverrides);
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (tab !== 'dvr') return;
    loadDvr();
    const timer = window.setInterval(loadDvr, 5000);
    return () => window.clearInterval(timer);
  }, [tab]);

  useEffect(() => {
    setM3uUrlInput(bridgeSettings.liveTvM3uUrl || '');
    setEpgUrlInput(bridgeSettings.liveTvEpgUrl || '');
  }, [bridgeSettings.liveTvM3uUrl, bridgeSettings.liveTvEpgUrl]);

  useEffect(() => {
    if (initialChannelId && channels.length > 0) {
      const found = channels.find((c) => c.id === initialChannelId);
      if (found) {
        selectChannel(found);
      }
      onClearInitialChannel?.();
    }
  }, [initialChannelId, channels, onClearInitialChannel]);

  // Wire Native Safari HLS (first for iPadOS/iOS!), Hls.js, Direct, and FFmpeg Live HLS fallback
  useEffect(() => {
    const video = videoRef.current;
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    setStreamError(null);
    setStreamStatus(null);
    setIsMutedAutoplay(false);

    if (!activeChannel || !video) return;

    const rawUrl = (usingBackupStream && activeChannel.backupUrl ? activeChannel.backupUrl : activeChannel.url).trim();
    const looksDirectMp4 = /\.(mp4|webm|mkv)(\?|$)/i.test(rawUrl);
    const looksRawTsFeed = /\.ts(\?|$)/i.test(rawUrl) && !/\.m3u8?/i.test(rawUrl);
    const effectiveMode =
      playbackMode === 'auto' && looksRawTsFeed ? 'ffmpeg-hls' : playbackMode;

    const targetUrl =
      effectiveMode === 'direct'
        ? rawUrl
        : effectiveMode === 'ffmpeg-hls'
        ? `/api/livetv/hls/playlist.m3u8?url=${encodeURIComponent(rawUrl)}`
        : `/api/livetv/proxy?url=${encodeURIComponent(rawUrl)}`;

    setStreamStatus(
      usingBackupStream
        ? 'Primary stream failed — tuning backup failover stream...'
        : effectiveMode === 'ffmpeg-hls'
        ? 'Transcoding live stream via FFmpeg HLS...'
        : effectiveMode === 'direct'
        ? 'Connecting direct stream...'
        : 'Tuning broadcast stream...'
    );

    let cancelled = false;
    const clearTimer = () => {
      if (stallTimer) window.clearTimeout(stallTimer);
    };

    const advanceFallback = (reason: string) => {
      if (cancelled) return;
      clearTimer();
      if (!usingBackupStream && activeChannel.backupUrl && activeChannel.backupUrl.trim() !== activeChannel.url.trim()) {
        setUsingBackupStream(true);
        setPlaybackMode('auto');
        return;
      }
      if (playbackMode === 'auto' && effectiveMode !== 'ffmpeg-hls') {
        setPlaybackMode('ffmpeg-hls');
      } else if (playbackMode === 'auto' || playbackMode === 'ffmpeg-hls') {
        setPlaybackMode('direct');
      } else {
        setStreamStatus(null);
        setStreamError(reason);
      }
    };

    const stallTimer = window.setTimeout(() => {
      if (!cancelled && video.readyState < 2) {
        advanceFallback('Stream timed out. Try switching Stream Mode above.');
      }
    }, effectiveMode === 'ffmpeg-hls' ? 16000 : 8000);

    const handlePlaying = () => {
      clearTimer();
      setStreamStatus(null);
      setStreamError(null);
      if (virtualSeekRef.current !== null && Number.isFinite(virtualSeekRef.current)) {
        const target = virtualSeekRef.current;
        virtualSeekRef.current = null;
        if (target > 1) {
          try {
            video.currentTime = target;
          } catch {
            // ignore seek error on live streams
          }
        }
      }
    };

    const handleVideoError = () => {
      advanceFallback('Live TV stream failed to decode in this browser mode.');
    };

    const safePlay = () => {
      video.play().catch((err) => {
        if (err?.name === 'NotAllowedError' && !video.muted) {
          video.muted = true;
          setIsMutedAutoplay(true);
          video.play().catch(() => {});
        }
      });
    };

    video.addEventListener('playing', handlePlaying);
    video.addEventListener('loadeddata', handlePlaying);
    video.addEventListener('canplay', handlePlaying);
    video.addEventListener('error', handleVideoError);

    // Check native Safari / iPadOS HLS BEFORE Hls.js to avoid MSE --:-- stalls on Apple WebKit
    const canNativeHls = Boolean(
      video.canPlayType('application/vnd.apple.mpegurl') ||
        video.canPlayType('application/x-mpegurl')
    );

    if (canNativeHls || looksDirectMp4) {
      video.src = looksDirectMp4 && effectiveMode !== 'ffmpeg-hls' ? rawUrl : targetUrl;
      safePlay();
    } else if (Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: effectiveMode !== 'ffmpeg-hls',
        manifestLoadingTimeOut: 12000,
        fragLoadingTimeOut: 16000,
      });
      hlsRef.current = hls;
      hls.loadSource(targetUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        safePlay();
      });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal) {
          advanceFallback(
            'Stream manifest or segment failed to load. Try FFmpeg HLS or Direct mode.'
          );
        }
      });
    } else {
      video.src = targetUrl;
      safePlay();
    }

    return () => {
      cancelled = true;
      clearTimer();
      video.removeEventListener('playing', handlePlaying);
      video.removeEventListener('loadeddata', handlePlaying);
      video.removeEventListener('canplay', handlePlaying);
      video.removeEventListener('error', handleVideoError);
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [activeChannel, playbackMode, usingBackupStream]);

  const groups = useMemo(() => {
    const set = new Set<string>(['All']);
    for (const c of channels) {
      if (c.group?.trim()) set.add(c.group.trim());
    }
    return Array.from(set);
  }, [channels]);

  const favoriteSet = useMemo(() => new Set(prefs.favoriteChannelIds), [prefs.favoriteChannelIds]);
  const hiddenSet = useMemo(() => new Set(prefs.hiddenChannelIds), [prefs.hiddenChannelIds]);

  const toggleFavoriteChannel = async (channelId: string) => {
    const nextFavs = favoriteSet.has(channelId)
      ? prefs.favoriteChannelIds.filter((id) => id !== channelId)
      : [...prefs.favoriteChannelIds, channelId];
    const next = await saveLiveTvPrefs({ ...prefs, favoriteChannelIds: nextFavs });
    setPrefs(next);
  };

  const toggleHideChannel = async (channelId: string) => {
    const nextHidden = hiddenSet.has(channelId)
      ? prefs.hiddenChannelIds.filter((id) => id !== channelId)
      : [...prefs.hiddenChannelIds, channelId];
    const next = await saveLiveTvPrefs({ ...prefs, hiddenChannelIds: nextHidden });
    setPrefs(next);
  };

  const channelEpgSummary = useMemo(() => {
    const map = new Map<
      string,
      { current?: LiveTvProgram; next?: LiveTvProgram; upcoming: LiveTvProgram[] }
    >();
    if (programs.length === 0) return map;

    for (const ch of channels) {
      const list = matchChannelPrograms(ch, programs);
      const current = list.find((p) => p.startMs <= nowMs && p.stopMs > nowMs);
      const upcoming = list.filter((p) => p.startMs >= nowMs);
      const next = upcoming.find((p) => !current || p.startMs >= current.stopMs);
      map.set(ch.id, { current, next, upcoming: list.slice(0, 6) });
    }
    return map;
  }, [channels, programs, nowMs]);

  const filteredChannels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return channels
      .filter((c) => {
        if (!showHiddenChannels && hiddenSet.has(c.id)) return false;
        if (favoritesOnly && !favoriteSet.has(c.id)) return false;
        if (groupFilter !== 'All' && (c.group || 'General') !== groupFilter) return false;
        if (!q) return true;
        const epg = channelEpgSummary.get(c.id);
        const matchesEpg = Boolean(
          epg &&
            ((epg.current?.title || '').toLowerCase().includes(q) ||
              epg.upcoming.some((u) => u.title.toLowerCase().includes(q)))
        );
        return (
          c.name.toLowerCase().includes(q) ||
          (c.group || '').toLowerCase().includes(q) ||
          (c.number || '').toLowerCase().includes(q) ||
          matchesEpg
        );
      })
      .sort((a, b) => Number(favoriteSet.has(b.id)) - Number(favoriteSet.has(a.id)));
  }, [channels, groupFilter, searchQuery, favoritesOnly, showHiddenChannels, favoriteSet, hiddenSet, channelEpgSummary]);

  const surfChannels = filteredChannels.length > 0 ? filteredChannels : channels;
  const activeChannelIndex = activeChannel
    ? surfChannels.findIndex((c) => c.id === activeChannel.id)
    : -1;

  const handleRandomSurf = () => {
    if (surfChannels.length === 0) return;
    const pool =
      surfChannels.length > 1 && activeChannel
        ? surfChannels.filter((c) => c.id !== activeChannel.id)
        : surfChannels;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    if (pick) selectChannel(pick);
  };

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeChannel) {
      setIsPipActive(false);
      return;
    }
    const onEnterPip = () => setIsPipActive(true);
    const onLeavePip = () => setIsPipActive(false);
    video.addEventListener('enterpictureinpicture', onEnterPip);
    video.addEventListener('leavepictureinpicture', onLeavePip);
    setIsPipActive(document.pictureInPictureElement === video);
    return () => {
      video.removeEventListener('enterpictureinpicture', onEnterPip);
      video.removeEventListener('leavepictureinpicture', onLeavePip);
    };
  }, [activeChannel]);

  const handleTogglePip = async () => {
    const video = videoRef.current;
    if (!video || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement === video) {
        await document.exitPictureInPicture();
      } else {
        await video.requestPictureInPicture();
      }
    } catch {
      // Browser blocked or unsupported PiP on current stream state
    }
  };

  const stepChannel = (delta: -1 | 1) => {
    if (surfChannels.length <= 1) return;
    const base = activeChannelIndex >= 0 ? activeChannelIndex : 0;
    const nextIdx = (base + delta + surfChannels.length) % surfChannels.length;
    selectChannel(surfChannels[nextIdx]);
  };

  useEffect(() => {
    if (!activeChannel) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        stepChannel(-1);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        stepChannel(1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleCheckChannelHealth = async () => {
    if (filteredChannels.length === 0) return;
    setCheckingHealth(true);
    try {
      const results = await checkStreamsHealth(
        filteredChannels.slice(0, 40).map((c) => ({ id: c.id, url: c.url }))
      );
      const nextMap: Record<string, StreamHealthResult> = { ...healthMap };
      for (const r of results) nextMap[r.id] = r;
      setHealthMap(nextMap);
      const okCount = results.filter((r) => r.online).length;
      setTunerMessage(`Stream health check complete: ${okCount}/${results.length} online.`);
    } catch (err) {
      setTunerError(err instanceof Error ? err.message : 'Health check failed');
    } finally {
      setCheckingHealth(false);
    }
  };

  const handleTimeshiftDelta = (deltaSec: number | 'live') => {
    const v = videoRef.current;
    if (!v || !v.seekable || v.seekable.length === 0) return;
    const end = v.seekable.end(v.seekable.length - 1);
    const start = v.seekable.start(0);
    if (deltaSec === 'live') {
      v.currentTime = Math.max(start, end - 1);
      setBehindLiveSec(0);
      return;
    }
    const target = Math.min(end, Math.max(start, v.currentTime + deltaSec));
    v.currentTime = target;
    setBehindLiveSec(Math.max(0, Math.round(end - target)));
  };

  const drawerChannels = useMemo(() => {
    const q = drawerSearch.trim().toLowerCase();
    return channels
      .filter((ch) => {
        if (!showHiddenChannels && hiddenSet.has(ch.id)) return false;
        if (drawerFavOnly && !favoriteSet.has(ch.id)) return false;
        if (!q) return true;
        const epgTitle = (channelEpgSummary.get(ch.id)?.current?.title || '').toLowerCase();
        return (
          ch.name.toLowerCase().includes(q) ||
          (ch.number || '').toLowerCase().includes(q) ||
          (ch.group || '').toLowerCase().includes(q) ||
          epgTitle.includes(q)
        );
      })
      .sort((a, b) => Number(favoriteSet.has(b.id)) - Number(favoriteSet.has(a.id)));
  }, [channels, drawerSearch, drawerFavOnly, showHiddenChannels, hiddenSet, favoriteSet, channelEpgSummary]);

  const loadM3uFromUrl = async (urlToLoad: string) => {
    const clean = urlToLoad.trim();
    if (!clean) return;
    setIsLoadingM3u(true);
    setTunerError(null);
    setTunerMessage(null);
    try {
      const res = await fetch(`/api/livetv/m3u?url=${encodeURIComponent(clean)}`);
      const data = (await res.json()) as { channels?: LiveTvChannel[]; error?: string };
      if (!res.ok) throw new Error(data.error || `Failed to load M3U (${res.status})`);
      const loaded = data.channels || [];
      onSetChannels(loaded);
      onUpdateBridgeSettings({ ...bridgeSettings, liveTvM3uUrl: clean });
      setM3uUrlInput(clean);
      setTunerMessage(`Loaded ${loaded.length} channels from M3U playlist.`);
      setTab('channels');
    } catch (err) {
      setTunerError(err instanceof Error ? err.message : 'Unable to parse M3U playlist.');
    } finally {
      setIsLoadingM3u(false);
    }
  };

  const loadEpgFromUrl = async (urlToLoad: string) => {
    const clean = urlToLoad.trim();
    if (!clean) return;
    setIsLoadingEpg(true);
    setTunerError(null);
    setTunerMessage(null);
    try {
      const res = await fetch(`/api/livetv/epg?url=${encodeURIComponent(clean)}`);
      const data = (await res.json()) as { programs?: LiveTvProgram[]; error?: string };
      if (!res.ok) throw new Error(data.error || `Failed to load EPG (${res.status})`);
      const loaded = data.programs || [];
      onSetPrograms(loaded);
      onUpdateBridgeSettings({ ...bridgeSettings, liveTvEpgUrl: clean });
      setEpgUrlInput(clean);
      setTunerMessage(`Loaded ${loaded.length} XMLTV program entries.`);
    } catch (err) {
      setTunerError(err instanceof Error ? err.message : 'Unable to parse XMLTV guide.');
    } finally {
      setIsLoadingEpg(false);
    }
  };

  const handleM3uFileUpload = async (file: File) => {
    setIsLoadingM3u(true);
    setTunerError(null);
    try {
      const content = await file.text();
      const res = await fetch('/api/livetv/m3u', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content }),
      });
      const data = (await res.json()) as { channels?: LiveTvChannel[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to parse uploaded M3U.');
      const loaded = data.channels || [];
      onSetChannels(loaded);
      setTunerMessage(`Imported ${loaded.length} channels from ${file.name}.`);
      setTab('channels');
    } catch (err) {
      setTunerError(err instanceof Error ? err.message : 'Unable to parse M3U file.');
    } finally {
      setIsLoadingM3u(false);
    }
  };

  const handleEpgFileUpload = async (file: File) => {
    setIsLoadingEpg(true);
    setTunerError(null);
    try {
      const content = await file.text();
      const res = await fetch('/api/livetv/epg', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content }),
      });
      const data = (await res.json()) as { programs?: LiveTvProgram[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to parse uploaded XMLTV file.');
      const loaded = data.programs || [];
      onSetPrograms(loaded);
      setTunerMessage(`Imported ${loaded.length} TV guide listings from ${file.name}.`);
    } catch (err) {
      setTunerError(err instanceof Error ? err.message : 'Unable to parse XMLTV file.');
    } finally {
      setIsLoadingEpg(false);
    }
  };

  const handleAddCustomChannel = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customName.trim() || !customUrl.trim()) return;
    onAddChannel({
      id: `livetv_custom_${Date.now()}`,
      name: customName.trim(),
      url: customUrl.trim(),
      group: customGroup.trim() || 'General',
      number: customNumber.trim() || undefined,
      logo: customLogo.trim() || undefined,
      isCustom: true,
    });
    setCustomName('');
    setCustomUrl('');
    setCustomNumber('');
    setCustomLogo('');
    setTunerMessage(`Added channel "${customName.trim()}".`);
  };

  const buildMatchableEpgPrograms = () => {
    const out: Array<{
      id: string;
      channelId: string;
      channelName: string;
      streamUrl: string;
      title: string;
      startMs: number;
      stopMs: number;
    }> = [];
    for (const ch of channels) {
      const matched = matchChannelPrograms(ch, programs);
      for (const p of matched) {
        out.push({
          id: `${ch.id}_${p.startMs}`,
          channelId: ch.id,
          channelName: ch.name,
          streamUrl: ch.url,
          title: p.title,
          startMs: p.startMs,
          stopMs: p.stopMs,
        });
      }
    }
    return out;
  };

  useEffect(() => {
    if (channels.length === 0 || programs.length === 0 || dvrSeriesPasses.length === 0) return;
    const sig = `${channels.length}_${programs.length}_${dvrSeriesPasses.length}`;
    if (lastAutoMatchedEpgRef.current === sig) return;
    lastAutoMatchedEpgRef.current = sig;
    const payload = buildMatchableEpgPrograms();
    if (payload.length === 0) return;
    matchDvrSeriesPasses(payload)
      .then((res) => {
        if (res.newlyScheduled.length > 0) {
          setDvrRecordings(res.recordings);
          setDvrSeriesPasses(res.passes);
          setTunerMessage(
            `Series Passes queued ${res.newlyScheduled.length} upcoming recording(s).`
          );
        }
      })
      .catch(() => {});
  }, [channels, programs, dvrSeriesPasses.length]);

  const conflictingDvrIds = useMemo(() => {
    const activeJobs = dvrRecordings.filter(
      (r) => r.status === 'scheduled' || r.status === 'recording'
    );
    const conflicts = new Set<string>();
    for (let i = 0; i < activeJobs.length; i++) {
      for (let j = i + 1; j < activeJobs.length; j++) {
        const a = activeJobs[i];
        const b = activeJobs[j];
        if (a.startMs < b.endMs && b.startMs < a.endMs) {
          conflicts.add(a.id);
          conflicts.add(b.id);
        }
      }
    }
    return conflicts;
  }, [dvrRecordings]);

  const handleCreateSeriesPassForProgram = async (
    seriesTitle: string,
    channel?: LiveTvChannel
  ) => {
    const cleanTitle = seriesTitle.trim();
    if (!cleanTitle) return;
    setPassBusy(true);
    setTunerError(null);
    try {
      const res = await createDvrSeriesPass({
        seriesTitle: cleanTitle,
        channelId: channel?.id || passChannelId || 'any',
        channelName: channel?.name || (passChannelId === 'any' ? 'Any Channel' : undefined),
        matchMode: passMatchMode,
        padBeforeMin: dvrPadBeforeMin,
        padAfterMin: dvrPadAfterMin,
        keepMaxEpisodes: passKeepMax,
        programs: buildMatchableEpgPrograms(),
      });
      setDvrSeriesPasses(res.passes);
      if (res.newlyScheduled.length > 0) {
        await loadDvr();
      }
      setTunerMessage(
        `Series Pass saved for "${cleanTitle}" (${res.newlyScheduled.length} episode(s) queued).`
      );
      setPassTitleInput('');
    } catch (err) {
      setTunerError(err instanceof Error ? err.message : 'Unable to save Series Pass.');
    } finally {
      setPassBusy(false);
    }
  };

  const handleRecordChannel = async (
    channel: LiveTvChannel,
    opts?: { durationMin?: number; startAtMs?: number; programTitle?: string }
  ) => {
    setDvrBusyChannelId(channel.id);
    setTunerError(null);
    try {
      const rec = await scheduleDvrRecording({
        channelId: channel.id,
        channelName: channel.name,
        streamUrl: channel.url,
        title: opts?.programTitle || channel.name,
        startMs: opts?.startAtMs,
        durationMin: opts?.durationMin ?? dvrDurationMin,
        padBeforeMin: dvrPadBeforeMin,
        padAfterMin: dvrPadAfterMin,
      });
      setDvrQueuedId(channel.id);
      setTunerMessage(
        opts?.startAtMs && opts.startAtMs > Date.now() + 5000
          ? `Scheduled DVR recording for "${rec.title}" at ${formatClock(rec.startMs)}.`
          : `Recording "${rec.title}" directly via server FFmpeg DVR.`
      );
      await loadDvr();
    } catch (err) {
      if (connectedServer) {
        try {
          await grabMedia(bridgeSettings, {
            url: channel.url,
            mode: 'video',
            options: { playlist_mode: 'single' },
          });
          setDvrQueuedId(channel.id);
          return;
        } catch {
          // fall through
        }
      }
      setTunerError(
        err instanceof Error
          ? err.message
          : `Unable to start server DVR recording for ${channel.name}.`
      );
    } finally {
      setDvrBusyChannelId(null);
    }
  };

  const activeEpg = activeChannel ? channelEpgSummary.get(activeChannel.id) : undefined;

  return (
    <div className="space-y-6 pb-10">
      <input
        ref={m3uFileRef}
        type="file"
        accept=".m3u,.m3u8"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleM3uFileUpload(f);
          e.target.value = '';
        }}
      />
      <input
        ref={epgFileRef}
        type="file"
        accept=".xml,.xmltv"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleEpgFileUpload(f);
          e.target.value = '';
        }}
      />

      {/* Header & Tabs */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F1F5F9]">Live TV & Guide</h1>
          <p className="text-xs text-[#94A3B8]">
            Jellyfin-style M3U IPTV tuners, XMLTV Electronic Program Guide, and HLS stream playback.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start">
          {onOpenMultiView && (
            <button
              type="button"
              onClick={onOpenMultiView}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs font-medium text-[#38BDF8] hover:border-[#38BDF8] whitespace-nowrap"
            >
              <LayoutGrid size={13} />
              Multi-View Split
            </button>
          )}
          {onOpenCalendar && (
            <button
              type="button"
              onClick={onOpenCalendar}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs font-medium text-[#CBD5E1] hover:border-[#2563EB] hover:text-white whitespace-nowrap"
            >
              <CalendarDays size={13} />
              Schedule Calendar
            </button>
          )}

          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] p-1">
            {(
              [
                { id: 'channels', label: `Channels (${channels.length})` },
                { id: 'guide', label: 'Guide' },
                { id: 'onnow', label: 'On Now' },
                { id: 'dvr', label: `DVR (${dvrRecordings.length})` },
                { id: 'virtual', label: `24/7 Channels (${virtualChannels.length})` },
                { id: 'tuners', label: 'Tuners & Sources' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  tab === t.id
                    ? 'bg-[#2563EB] text-white'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {tunerError && (
        <div className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-950/25 px-4 py-3 text-xs text-red-200">
          <AlertCircle size={15} className="shrink-0 text-red-400" />
          <span>{tunerError}</span>
        </div>
      )}

      {tunerMessage && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-950/20 px-4 py-3 text-xs text-emerald-200">
          <span>{tunerMessage}</span>
          <button
            type="button"
            onClick={() => setTunerMessage(null)}
            className="text-emerald-300 hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Search + Group Strip + Favorites/Hidden/Health Controls */}
      {channels.length > 0 && tab !== 'tuners' && tab !== 'dvr' && tab !== 'virtual' && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full max-w-xs sm:w-56">
              <Search
                size={14}
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[#94A3B8]"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter channels, numbers, or shows..."
                className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#111622] pr-3 pl-9 text-xs text-[#F1F5F9] placeholder:text-[#94A3B8]/60"
              />
            </div>
            <button
              type="button"
              onClick={() => setFavoritesOnly((f) => !f)}
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium ${
                favoritesOnly
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                  : 'border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white'
              }`}
            >
              <Star size={13} fill={favoritesOnly ? 'currentColor' : 'none'} />
              Favorites ({prefs.favoriteChannelIds.length})
            </button>
            <button
              type="button"
              onClick={() => setShowHiddenChannels((s) => !s)}
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium ${
                showHiddenChannels
                  ? 'border-[#38BDF8]/50 bg-[#38BDF8]/15 text-[#38BDF8]'
                  : 'border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white'
              }`}
            >
              {showHiddenChannels ? <Eye size={13} /> : <EyeOff size={13} />}
              Hidden ({prefs.hiddenChannelIds.length})
            </button>
            <button
              type="button"
              disabled={checkingHealth}
              onClick={handleCheckChannelHealth}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs font-medium text-[#CBD5E1] hover:border-cyan-500/40 disabled:opacity-50"
            >
              <Activity size={13} className={checkingHealth ? 'animate-pulse text-cyan-400' : 'text-cyan-400'} />
              {checkingHealth ? 'Probing...' : 'Check Stream Health'}
            </button>
            {surfChannels.length > 1 && (
              <button
                type="button"
                onClick={handleRandomSurf}
                title="Tune a random channel from the current list"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs font-medium text-[#CBD5E1] hover:border-[#2563EB] hover:text-white whitespace-nowrap shrink-0"
              >
                <Shuffle size={13} className="text-[#38BDF8]" />
                Random Surf
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {groups.slice(0, 12).map((grp) => (
              <button
                key={grp}
                type="button"
                onClick={() => setGroupFilter(grp)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                  groupFilter === grp
                    ? 'bg-[#1E293B] text-white'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {grp}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Empty Tuner Prompt */}
      {channels.length === 0 && tab !== 'tuners' && tab !== 'dvr' && (
        <div className="rounded-2xl border border-[#1E293B] bg-[#111622] p-8 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#2563EB]/15 text-[#2563EB]">
            <Tv size={24} />
          </div>
          <h2 className="font-display mt-4 text-lg font-semibold text-[#F1F5F9]">
            Add an M3U Tuner or IPTV Playlist
          </h2>
          <p className="mx-auto mt-1.5 max-w-lg text-sm text-[#94A3B8]">
            Import your own `.m3u` / `.m3u8` tuner list and XMLTV EPG guide, add a custom HLS channel,
            or load one of the open-source IPTV-Org feeds below:
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            {PUBLIC_M3U_PRESETS.map((preset) => (
              <button
                key={preset.url}
                type="button"
                disabled={isLoadingM3u}
                onClick={() => loadM3uFromUrl(preset.url)}
                className="rounded-lg border border-[#1E293B] bg-[#0A0D14] px-4 py-2 text-xs font-medium text-[#F1F5F9] transition-colors hover:border-[#2563EB] disabled:opacity-50"
              >
                {isLoadingM3u ? 'Loading...' : preset.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setTab('tuners')}
              className="rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
            >
              Configure Tuner & EPG
            </button>
          </div>
        </div>
      )}

      {/* TAB 1: CHANNELS */}
      {tab === 'channels' && channels.length > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filteredChannels.map((ch) => {
            const epg = channelEpgSummary.get(ch.id);
            const prog = epg?.current;
            const pct =
              prog && prog.stopMs > prog.startMs
                ? Math.min(
                    100,
                    Math.max(
                      0,
                      Math.round(((nowMs - prog.startMs) / (prog.stopMs - prog.startMs)) * 100)
                    )
                  )
                : 0;

            return (
              <div
                key={ch.id}
                className="group flex flex-col justify-between overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622] transition-colors hover:border-[#2563EB]/60"
              >
                <button
                  type="button"
                  onClick={() => selectChannel(ch)}
                  className="flex flex-1 flex-col p-4 text-left"
                >
                  <div className="flex items-center gap-3.5">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[#1E293B] bg-[#07090F]">
                      {ch.logo ? (
                        <img
                          src={ch.logo}
                          alt={ch.name}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-contain p-1"
                        />
                      ) : (
                        <Tv size={20} className="text-[#94A3B8]" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-display text-sm font-semibold text-[#F1F5F9] group-hover:text-white">
                        {ch.number ? `${ch.number} · ` : ''}
                        {ch.name}
                      </p>
                      <p className="truncate text-xs text-[#94A3B8]">
                        {ch.group || 'General'}
                      </p>
                    </div>
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#2563EB]/15 text-[#2563EB] transition-colors group-hover:bg-[#2563EB] group-hover:text-white">
                      <Play size={14} fill="currentColor" />
                    </div>
                  </div>

                  {prog ? (
                    <div className="mt-4 space-y-1.5 border-t border-[#1E293B] pt-3">
                      <p className="truncate text-xs font-medium text-[#F1F5F9]">{prog.title}</p>
                      <p className="font-mono-data text-[11px] text-[#94A3B8]">
                        {formatClock(prog.startMs)} – {formatClock(prog.stopMs)}
                      </p>
                      <div className="h-1 w-full overflow-hidden rounded-full bg-[#0A0D14]">
                        <div className="h-full bg-[#2563EB]" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  ) : (
                    <p className="mt-4 border-t border-[#1E293B] pt-3 text-xs text-[#94A3B8]/80">
                      Live HLS / IPTV broadcast
                    </p>
                  )}
                </button>
                <div className="flex items-center justify-between border-t border-[#1E293B]/60 bg-[#0A0D14]/60 px-3 py-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => toggleFavoriteChannel(ch.id)}
                      title={favoriteSet.has(ch.id) ? 'Remove Favorite' : 'Favorite Channel'}
                      className={`rounded p-1 transition-colors ${
                        favoriteSet.has(ch.id) ? 'text-amber-400' : 'text-[#64748B] hover:text-amber-300'
                      }`}
                    >
                      <Star size={13} fill={favoriteSet.has(ch.id) ? 'currentColor' : 'none'} />
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleHideChannel(ch.id)}
                      title={hiddenSet.has(ch.id) ? 'Unhide Channel' : 'Hide Channel'}
                      className={`rounded p-1 transition-colors ${
                        hiddenSet.has(ch.id) ? 'text-cyan-400' : 'text-[#64748B] hover:text-white'
                      }`}
                    >
                      {hiddenSet.has(ch.id) ? <Eye size={13} /> : <EyeOff size={13} />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingChannel(ch);
                        setEditChNumber(ch.number || '');
                        setEditChName(ch.name);
                        setEditChGroup(ch.group || '');
                        setEditChLogo(ch.logo || '');
                        setEditChBackupUrl(ch.backupUrl || '');
                      }}
                      title="Edit Channel Number, Logo & Backup Stream"
                      className="rounded p-1 text-[#64748B] hover:text-[#38BDF8]"
                    >
                      <Edit3 size={13} />
                    </button>
                    {ch.backupUrl && (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300">
                        Failover
                      </span>
                    )}
                    {healthMap[ch.id] && (
                      <span
                        className={`font-mono-data text-[10px] ${
                          healthMap[ch.id].online ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {healthMap[ch.id].online ? `${healthMap[ch.id].latencyMs}ms` : 'Offline'}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={dvrBusyChannelId === ch.id}
                    onClick={() =>
                      handleRecordChannel(ch, {
                        durationMin: dvrDurationMin,
                        programTitle: prog?.title,
                      })
                    }
                    className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-[#CBD5E1] hover:bg-red-500/15 hover:text-red-300"
                  >
                    <CircleDot size={11} className="text-red-400" />
                    {dvrBusyChannelId === ch.id ? 'Starting...' : 'Record'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* TAB 2: JELLYFIN-STYLE TV GUIDE (EPG TIMELINE) */}
      {tab === 'guide' && channels.length > 0 && (
        <div className="overflow-hidden rounded-2xl border border-[#1E293B] bg-[#111622]">
          <div className="flex items-center justify-between border-b border-[#1E293B] px-5 py-3">
            <div className="flex items-center gap-2 text-xs text-[#94A3B8]">
              <CalendarClock size={15} className="text-[#2563EB]" />
              <span>
                {programs.length > 0
                  ? `${programs.length} EPG listings synced`
                  : 'No XMLTV guide loaded yet — attach an XMLTV URL in Tuners & Sources to populate schedules.'}
              </span>
            </div>
            {programs.length === 0 && (
              <button
                type="button"
                onClick={() => setTab('tuners')}
                className="text-xs font-medium text-[#2563EB] hover:underline whitespace-nowrap shrink-0"
              >
                Add XMLTV Guide
              </button>
            )}
          </div>

          {/* Horizontal Hourly Timeline Header */}
          <div className="hidden lg:flex items-center border-b border-[#1E293B] bg-[#0A0D14] px-4 py-2 font-mono-data text-[11px] text-[#64748B]">
            <div className="w-60 shrink-0">CHANNEL</div>
            <div className="grid flex-1 grid-cols-5 gap-2">
              {[0, 30, 60, 90, 120].map((offsetMin) => (
                <div key={offsetMin} className="border-l border-[#1E293B] pl-2">
                  {offsetMin === 0 ? `NOW (${formatClock(nowMs)})` : formatClock(nowMs + offsetMin * 60000)}
                </div>
              ))}
            </div>
          </div>

          <div className="divide-y divide-[#1E293B]">
            {filteredChannels.map((ch) => {
              const epg = channelEpgSummary.get(ch.id);
              const slots = epg?.upcoming.length ? epg.upcoming : [];

              return (
                <div
                  key={ch.id}
                  className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center"
                >
                  {/* Channel Column */}
                  <button
                    type="button"
                    onClick={() => selectChannel(ch)}
                    className="flex w-full shrink-0 items-center gap-3 text-left lg:w-60"
                  >
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[#1E293B] bg-[#07090F]">
                      {ch.logo ? (
                        <img
                          src={ch.logo}
                          alt={ch.name}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-contain p-1"
                        />
                      ) : (
                        <Tv size={16} className="text-[#94A3B8]" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[#F1F5F9] hover:text-[#2563EB]">
                        {ch.number ? `${ch.number} · ` : ''}
                        {ch.name}
                      </p>
                      <p className="truncate text-xs text-[#94A3B8]">{ch.group || 'Live TV'}</p>
                    </div>
                  </button>

                  {/* Program Slots */}
                  <div className="flex flex-1 gap-2 overflow-x-auto no-scrollbar">
                    {slots.length > 0 ? (
                      slots.map((slot, idx) => {
                        const isAiring = slot.startMs <= nowMs && slot.stopMs > nowMs;
                        const reminderId = `${ch.id}_${slot.startMs}`;
                        const isReminded = reminders.some((r) => r.id === reminderId);
                        return (
                          <div
                            key={`${ch.id}_${slot.startMs}_${idx}`}
                            className={`flex min-w-[210px] max-w-[270px] shrink-0 items-start justify-between gap-2 rounded-lg border p-2.5 text-left transition-colors ${
                              isAiring
                                ? 'border-[#2563EB] bg-[#2563EB]/15'
                                : 'border-[#1E293B] bg-[#0A0D14] hover:border-[#334155]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setPlaybackMode('auto');
                                setActiveChannel(ch);
                              }}
                              className="min-w-0 flex-1 text-left"
                            >
                              <p className="font-mono-data text-[11px] text-[#94A3B8]">
                                {formatClock(slot.startMs)} – {formatClock(slot.stopMs)}
                              </p>
                              <p className="mt-0.5 truncate text-xs font-semibold text-[#F1F5F9]">
                                {slot.title}
                              </p>
                              {slot.category && (
                                <p className="truncate text-[11px] text-[#94A3B8]">
                                  {slot.category}
                                </p>
                              )}
                            </button>
                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleCreateSeriesPassForProgram(slot.title, ch)}
                                title={`Create Series Pass for ${slot.title}`}
                                aria-label={`Create Series Pass for ${slot.title}`}
                                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#1E293B] text-[#94A3B8] hover:border-[#38BDF8] hover:text-[#38BDF8]"
                              >
                                <Repeat size={12} />
                              </button>
                              {!isAiring && slot.startMs > nowMs && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const dur = Math.max(
                                      5,
                                      Math.min(240, Math.round((slot.stopMs - slot.startMs) / 60000))
                                    );
                                    handleRecordChannel(ch, {
                                      durationMin: dur,
                                      startAtMs: slot.startMs,
                                      programTitle: slot.title,
                                    });
                                  }}
                                  title="Schedule DVR Recording"
                                  aria-label={`Schedule DVR recording for ${slot.title}`}
                                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#1E293B] text-[#94A3B8] hover:border-red-500/40 hover:text-red-400"
                                >
                                  <CircleDot size={13} />
                                </button>
                              )}
                              {!isAiring && slot.startMs > nowMs && onToggleReminder && (
                                <button
                                  type="button"
                                  onClick={() => onToggleReminder(ch, slot)}
                                  aria-label={
                                    isReminded
                                      ? `Remove reminder for ${slot.title}`
                                      : `Remind me when ${slot.title} starts`
                                  }
                                  title={isReminded ? 'Reminder set' : 'Remind Me'}
                                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md border transition-colors ${
                                    isReminded
                                      ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-[#38BDF8]'
                                      : 'border-[#1E293B] text-[#94A3B8] hover:text-white'
                                  }`}
                                >
                                  {isReminded ? <BellRing size={13} /> : <Bell size={13} />}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })
                    ) : (
                      <button
                        type="button"
                        onClick={() => selectChannel(ch)}
                        className="flex min-w-[240px] items-center justify-between gap-4 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3.5 py-2.5 text-left hover:border-[#2563EB]"
                      >
                        <div>
                          <p className="text-xs font-medium text-[#F1F5F9]">
                            {ch.name} Live Feed
                          </p>
                          <p className="font-mono-data text-[11px] text-[#94A3B8]">
                            No EPG data matched (`{ch.tvgId || ch.name}`)
                          </p>
                        </div>
                        <Play size={14} className="text-[#2563EB]" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: ON NOW */}
      {tab === 'onnow' && channels.length > 0 && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filteredChannels.map((ch) => {
            const epg = channelEpgSummary.get(ch.id);
            const current = epg?.current;
            const next = epg?.next;
            const pct =
              current && current.stopMs > current.startMs
                ? Math.min(
                    100,
                    Math.max(
                      0,
                      Math.round(((nowMs - current.startMs) / (current.stopMs - current.startMs)) * 100)
                    )
                  )
                : 0;

            return (
              <div
                key={ch.id}
                className="flex items-center justify-between gap-4 rounded-xl border border-[#1E293B] bg-[#111622] p-4"
              >
                <div className="flex min-w-0 flex-1 items-center gap-4">
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[#1E293B] bg-[#07090F]">
                    {ch.logo ? (
                      <img
                        src={ch.logo}
                        alt={ch.name}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-contain p-1.5"
                      />
                    ) : (
                      <Tv size={22} className="text-[#94A3B8]" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="truncate font-display text-sm font-bold text-[#F1F5F9]">
                      {ch.number ? `${ch.number} · ` : ''}
                      {ch.name}
                    </p>
                    <p className="truncate text-xs font-medium text-[#CBD5E1]">
                      {current ? current.title : 'Live Broadcast'}
                    </p>
                    {current && (
                      <div className="space-y-1 pt-0.5">
                        <div className="h-1 w-full overflow-hidden rounded-full bg-[#0A0D14]">
                          <div className="h-full bg-[#2563EB]" style={{ width: `${pct}%` }} />
                        </div>
                        <p className="font-mono-data truncate text-[11px] text-[#94A3B8]">
                          {formatClock(current.startMs)} – {formatClock(current.stopMs)}
                          {next ? ` · Next: ${next.title}` : ''}
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {current && (
                    <button
                      type="button"
                      onClick={() => handleCreateSeriesPassForProgram(current.title, ch)}
                      title={`Series Pass: ${current.title}`}
                      className="inline-flex h-10 items-center gap-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-2.5 text-xs text-[#CBD5E1] hover:border-[#38BDF8] hover:text-white whitespace-nowrap shrink-0"
                    >
                      <Repeat size={13} />
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={dvrBusyChannelId === ch.id}
                    onClick={() =>
                      handleRecordChannel(ch, {
                        programTitle: current?.title || ch.name,
                        durationMin: current
                          ? Math.max(5, Math.min(240, Math.round((current.stopMs - Date.now()) / 60000)))
                          : dvrDurationMin,
                      })
                    }
                    title="Record Now"
                    className="inline-flex h-10 items-center gap-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-2.5 text-xs text-red-400 hover:border-red-500/40 whitespace-nowrap shrink-0"
                  >
                    <CircleDot size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => selectChannel(ch)}
                    className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 text-xs font-semibold text-white hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
                  >
                    <Play size={14} fill="currentColor" />
                    Tune In
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* TAB: SERVER FFmpeg DVR RECORDINGS & SERIES PASSES */}
      {tab === 'dvr' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1E293B] bg-[#111622] p-4">
            <div>
              <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
                Live TV DVR &amp; Series Passes
              </h2>
              <p className="text-xs text-[#94A3B8]">
                FFmpeg server capture with pre/post broadcast padding, overlap detection, and watch-while-recording playback.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs text-[#94A3B8]">Duration</label>
              <select
                value={dvrDurationMin}
                onChange={(e) => setDvrDurationMin(Number(e.target.value))}
                className="h-8 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-2 font-mono-data text-xs text-[#F1F5F9]"
              >
                <option value={15}>15 min</option>
                <option value={30}>30 min</option>
                <option value={60}>60 min</option>
                <option value={120}>120 min</option>
              </select>
              <label className="text-xs text-[#94A3B8]">Pre-Pad</label>
              <select
                aria-label="Pre-padding minutes"
                value={dvrPadBeforeMin}
                onChange={(e) => setDvrPadBeforeMin(Number(e.target.value))}
                className="h-8 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-2 font-mono-data text-xs text-[#F1F5F9]"
              >
                <option value={0}>0m</option>
                <option value={1}>1m</option>
                <option value={2}>2m</option>
                <option value={5}>5m</option>
              </select>
              <label className="text-xs text-[#94A3B8]">Post-Pad</label>
              <select
                aria-label="Post-padding minutes"
                value={dvrPadAfterMin}
                onChange={(e) => setDvrPadAfterMin(Number(e.target.value))}
                className="h-8 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-2 font-mono-data text-xs text-[#F1F5F9]"
              >
                <option value={0}>0m</option>
                <option value={3}>3m</option>
                <option value={5}>5m</option>
                <option value={10}>10m</option>
              </select>
              <button
                type="button"
                onClick={loadDvr}
                disabled={dvrLoading}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D] whitespace-nowrap shrink-0"
              >
                <RefreshCw size={12} className={dvrLoading ? 'animate-spin' : ''} />
                Refresh
              </button>
            </div>
          </div>

          {/* Series Passes Panel */}
          <section className="rounded-xl border border-[#1E293B] bg-[#111622] p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-[#F1F5F9]">
                  <Repeat size={15} className="text-[#38BDF8]" />
                  Series Passes ({dvrSeriesPasses.length})
                </h3>
                <p className="text-xs text-[#94A3B8]">
                  Automatically schedules upcoming EPG broadcasts matching a show title.
                </p>
              </div>
              {dvrSeriesPasses.length > 0 && programs.length > 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    const res = await matchDvrSeriesPasses(buildMatchableEpgPrograms());
                    setDvrRecordings(res.recordings);
                    setDvrSeriesPasses(res.passes);
                    setTunerMessage(
                      res.newlyScheduled.length > 0
                        ? `Scheduled ${res.newlyScheduled.length} matching broadcast(s).`
                        : 'All matching EPG broadcasts are already scheduled.'
                    );
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs font-medium text-[#38BDF8] hover:border-[#38BDF8] whitespace-nowrap shrink-0"
                >
                  <RefreshCw size={12} />
                  Scan EPG Now
                </button>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const selectedChannel =
                  passChannelId === 'any'
                    ? undefined
                    : channels.find((c) => c.id === passChannelId);
                handleCreateSeriesPassForProgram(passTitleInput, selectedChannel);
              }}
              className="grid grid-cols-1 gap-2.5 sm:grid-cols-12"
            >
              <input
                type="text"
                required
                value={passTitleInput}
                onChange={(e) => setPassTitleInput(e.target.value)}
                placeholder="Show or keyword (e.g. Evening News)"
                className="h-9 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs text-[#F1F5F9] sm:col-span-4"
              />
              <select
                aria-label="Channel Scope"
                value={passChannelId}
                onChange={(e) => setPassChannelId(e.target.value)}
                className="h-9 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-2.5 text-xs text-[#F1F5F9] sm:col-span-3"
              >
                <option value="any">Any Channel</option>
                {channels.map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    {ch.name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Episode Match Mode"
                value={passMatchMode}
                onChange={(e) => setPassMatchMode(e.target.value as 'all' | 'new-window')}
                className="h-9 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-2.5 text-xs text-[#F1F5F9] sm:col-span-2"
              >
                <option value="all">All Airings</option>
                <option value="new-window">Skip Back-to-Back</option>
              </select>
              <select
                aria-label="Keep Max Episodes"
                value={passKeepMax}
                onChange={(e) => setPassKeepMax(Number(e.target.value))}
                className="h-9 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-2.5 font-mono-data text-xs text-[#F1F5F9] sm:col-span-1"
              >
                <option value={5}>5 ep</option>
                <option value={10}>10 ep</option>
                <option value={25}>25 ep</option>
                <option value={0}>All</option>
              </select>
              <button
                type="submit"
                disabled={passBusy}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[#2563EB] px-3 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50 sm:col-span-2 whitespace-nowrap shrink-0"
              >
                <Plus size={13} />
                Add Pass
              </button>
            </form>

            {dvrSeriesPasses.length > 0 && (
              <div className="divide-y divide-[#1E293B] rounded-lg border border-[#1E293B] bg-[#0A0D14]">
                {dvrSeriesPasses.map((pass) => (
                  <div
                    key={pass.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-[#F1F5F9]">
                        {pass.seriesTitle}
                      </p>
                      <p className="font-mono-data text-[11px] text-[#94A3B8] tabular-nums">
                        {[
                          pass.channelName || 'Any Channel',
                          `-${pass.padBeforeMin}m / +${pass.padAfterMin}m pad`,
                          pass.keepMaxEpisodes > 0 ? `Keep ${pass.keepMaxEpisodes}` : 'Keep all',
                          pass.enabled ? 'Active' : 'Paused',
                        ].join(' · ')}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={async () => {
                          const updated = await updateDvrSeriesPass(pass.id, {
                            enabled: !pass.enabled,
                          });
                          setDvrSeriesPasses(updated);
                        }}
                        className={`rounded-md border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 ${
                          pass.enabled
                            ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                            : 'border-[#1E293B] bg-[#111622] text-[#94A3B8]'
                        }`}
                      >
                        {pass.enabled ? 'Enabled' : 'Paused'}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const updated = await deleteDvrSeriesPass(pass.id);
                          setDvrSeriesPasses(updated);
                        }}
                        aria-label={`Delete Series Pass ${pass.seriesTitle}`}
                        className="rounded-md border border-[#1E293B] p-1.5 text-[#94A3B8] hover:text-rose-400"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Overlap Conflict Warning */}
          {conflictingDvrIds.size > 0 && (
            <div className="flex items-center gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
              <AlertTriangle size={16} className="shrink-0 text-amber-400" />
              <span>
                Overlapping DVR schedules detected ({conflictingDvrIds.size} jobs share time windows
                including padding). Check highlighted rows below if your IPTV source limits
                concurrent streams.
              </span>
            </div>
          )}

          {/* Inline Watch-While-Recording / Finished Recording Player */}
          {previewDvrId && (() => {
            const activePreview = dvrRecordings.find((r) => r.id === previewDvrId);
            if (!activePreview) return null;
            return (
              <div className="overflow-hidden rounded-xl border border-[#38BDF8]/40 bg-[#0A0D14]">
                <div className="flex items-center justify-between border-b border-[#1E293B] px-4 py-2.5">
                  <p className="truncate text-xs font-semibold text-[#F1F5F9]">
                    DVR Playback · {activePreview.title}
                    {activePreview.status === 'recording' ? ' (Watch While Recording)' : ''}
                  </p>
                  <button
                    type="button"
                    onClick={() => setPreviewDvrId(null)}
                    className="rounded-md border border-[#1E293B] px-2.5 py-1 text-[11px] text-[#CBD5E1] hover:text-white"
                  >
                    Close Player
                  </button>
                </div>
                <video
                  key={activePreview.id}
                  src={`/api/server/dvr/${encodeURIComponent(activePreview.id)}/stream`}
                  controls
                  autoPlay
                  playsInline
                  className="aspect-video max-h-[380px] w-full bg-black"
                />
              </div>
            );
          })()}

          {dvrRecordings.length === 0 ? (
            <div className="rounded-xl border border-[#1E293B] bg-[#111622] px-6 py-14 text-center">
              <CircleDot size={28} className="mx-auto text-red-400" />
              <p className="mt-3 text-sm font-medium text-[#F1F5F9]">No DVR recordings yet</p>
              <p className="mt-1 text-xs text-[#94A3B8]">
                Click Record Now on any channel, click the record icon on an upcoming Guide slot, or create a Series Pass above.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#1E293B] overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
              {dvrRecordings.map((rec) => {
                const statusColor =
                  rec.status === 'recording'
                    ? 'text-red-400'
                    : rec.status === 'completed'
                    ? 'text-emerald-400'
                    : rec.status === 'scheduled'
                    ? 'text-[#38BDF8]'
                    : 'text-amber-400';
                const hasOverlap = conflictingDvrIds.has(rec.id);
                const canStreamDvr = rec.status === 'completed' || rec.status === 'recording';
                return (
                  <div
                    key={rec.id}
                    className={`flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 ${
                      hasOverlap ? 'bg-amber-500/[0.06]' : ''
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`font-mono-data text-[11px] font-bold uppercase ${statusColor}`}>
                          {rec.status}
                        </span>
                        <span className="truncate text-sm font-semibold text-[#F1F5F9]">
                          {rec.title}
                        </span>
                        {hasOverlap && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-300">
                            <AlertTriangle size={11} /> Overlap
                          </span>
                        )}
                      </div>
                      <p className="font-mono-data truncate text-xs text-[#94A3B8] tabular-nums">
                        {[
                          rec.channelName,
                          `${Math.max(1, Math.round((rec.endMs - rec.startMs) / 60000))}m`,
                          rec.padBeforeMin || rec.padAfterMin
                            ? `pad -${rec.padBeforeMin || 0}m/+${rec.padAfterMin || 0}m`
                            : null,
                          new Date(rec.startMs).toLocaleString(),
                          rec.outputPath ? rec.outputPath.split(/[\\/]/).pop() : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                      {rec.error && <p className="text-xs text-red-300">{rec.error}</p>}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {canStreamDvr && (
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewDvrId((cur) => (cur === rec.id ? null : rec.id))
                          }
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 text-xs font-semibold text-white hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
                        >
                          <Play size={12} fill="currentColor" />
                          {rec.status === 'recording' ? 'Watch Live' : 'Watch'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          await cancelOrDeleteDvrRecording(rec.id);
                          if (previewDvrId === rec.id) setPreviewDvrId(null);
                          await loadDvr();
                        }}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs text-[#CBD5E1] hover:border-red-500/40 hover:text-red-300 whitespace-nowrap shrink-0"
                      >
                        {rec.status === 'recording' ? <Clock size={12} /> : <Trash2 size={12} />}
                        {rec.status === 'recording'
                          ? 'Stop'
                          : rec.status === 'scheduled'
                          ? 'Cancel'
                          : 'Remove'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB: VIRTUAL 24/7 CHANNELS & M3U EXPORT */}
      {tab === 'virtual' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1E293B] bg-[#111622] p-5">
            <div>
              <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
                Virtual 24/7 Channels &amp; Custom M3U Export
              </h2>
              <p className="text-xs text-[#94A3B8]">
                Spin up continuous pseudo-live channels looping your Movies, TV Shows, YouTube, or Music libraries.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href="/api/server/export/playlist.m3u?source=cinema"
                download="omnigrid-cinema.m3u"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-white"
              >
                <Download size={12} /> Export Cinema M3U
              </a>
              <a
                href="/api/server/export/playlist.m3u?source=music"
                download="omnigrid-music.m3u"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-white"
              >
                <Download size={12} /> Export Music M3U
              </a>
            </div>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!vcName.trim()) return;
              const next = await createVirtualChannel({
                name: vcName.trim(),
                sourceLibrary: vcSource,
              });
              setVirtualChannels(next);
              setVcName('');
            }}
            className="grid grid-cols-1 gap-3 rounded-xl border border-[#1E293B] bg-[#111622] p-4 sm:grid-cols-12"
          >
            <input
              type="text"
              required
              value={vcName}
              onChange={(e) => setVcName(e.target.value)}
              placeholder="Channel Name (e.g. OmniGrid Sitcom Loop)"
              className="h-9 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs text-[#F1F5F9] sm:col-span-6"
            />
            <select
              aria-label="Library Source"
              value={vcSource}
              onChange={(e) => setVcSource(e.target.value as 'movies' | 'tv' | 'youtube' | 'music')}
              className="h-9 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs text-[#F1F5F9] sm:col-span-4"
            >
              <option value="tv">TV Shows Marathon</option>
              <option value="movies">Movies 24/7</option>
              <option value="youtube">YouTube Downloads</option>
              <option value="music">Music Shuffle Radio</option>
            </select>
            <button
              type="submit"
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[#2563EB] px-4 text-xs font-semibold text-white hover:bg-[#1D4ED8] sm:col-span-2"
            >
              <Plus size={13} /> Create
            </button>
          </form>

          {virtualChannels.length === 0 ? (
            <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-10 text-center text-xs text-[#94A3B8]">
              No virtual 24/7 channels created yet. Add one above to jump into a live continuous rotation.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {virtualChannels.map((vc) => (
                <div
                  key={vc.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-[#1E293B] bg-[#111622] p-4"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-display text-sm font-semibold text-[#F1F5F9]">
                      {vc.name}
                    </p>
                    <p className="font-mono-data text-[11px] uppercase text-[#94A3B8]">
                      24/7 · {vc.sourceLibrary}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const tuned = await tuneVirtualChannelNow(vc.id);
                          if (tuned.currentItem) {
                            virtualSeekRef.current = tuned.offsetSec;
                            selectChannel({
                              id: vc.id,
                              name: `${vc.name} — ${tuned.currentItem.title}`,
                              url: tuned.currentItem.streamUrl,
                              group: 'Virtual 24/7',
                              isCustom: true,
                            });
                          }
                        } catch (err) {
                          setTunerError(err instanceof Error ? err.message : 'Unable to tune virtual channel');
                        }
                      }}
                      className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#2563EB] px-3 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
                    >
                      <Play size={12} fill="currentColor" /> Watch Now
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const next = await deleteVirtualChannel(vc.id);
                        setVirtualChannels(next);
                      }}
                      className="rounded-lg border border-[#1E293B] p-1.5 text-[#94A3B8] hover:text-rose-400"
                      aria-label={`Delete ${vc.name}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: TUNERS & SOURCES */}
      {tab === 'tuners' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* M3U Playlist Tuner */}
          <section className="space-y-4 rounded-xl border border-[#1E293B] bg-[#111622] p-6">
            <div className="flex items-center justify-between border-b border-[#1E293B] pb-3">
              <div>
                <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
                  M3U / M3U8 IPTV Tuner
                </h2>
                <p className="text-xs text-[#94A3B8]">
                  Load channels from a remote M3U URL or import a local `.m3u` / `.m3u8` file.
                </p>
              </div>
              <button
                type="button"
                onClick={() => m3uFileRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D] whitespace-nowrap shrink-0"
              >
                <Upload size={13} />
                Upload M3U
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                loadM3uFromUrl(m3uUrlInput);
              }}
              className="flex gap-2"
            >
              <input
                type="url"
                value={m3uUrlInput}
                onChange={(e) => setM3uUrlInput(e.target.value)}
                placeholder="https://example.com/playlist.m3u8"
                className="h-10 min-w-0 flex-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-xs text-[#F1F5F9]"
              />
              <button
                type="submit"
                disabled={isLoadingM3u}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <RefreshCw size={13} className={isLoadingM3u ? 'animate-spin' : ''} />
                Load M3U
              </button>
            </form>

            <div className="space-y-2 pt-1">
              <p className="text-xs font-medium text-[#94A3B8]">Public IPTV-Org Feeds</p>
              <div className="flex flex-wrap gap-2">
                {PUBLIC_M3U_PRESETS.map((preset) => (
                  <button
                    key={preset.url}
                    type="button"
                    disabled={isLoadingM3u}
                    onClick={() => loadM3uFromUrl(preset.url)}
                    className="rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 py-1.5 text-xs text-[#F1F5F9] hover:border-[#2563EB]"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* XMLTV EPG Guide Source */}
          <section className="space-y-4 rounded-xl border border-[#1E293B] bg-[#111622] p-6">
            <div className="flex items-center justify-between border-b border-[#1E293B] pb-3">
              <div>
                <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
                  XMLTV Guide Data (EPG)
                </h2>
                <p className="text-xs text-[#94A3B8]">
                  Maps `&lt;programme&gt;` schedule listings to channel `tvg-id` or channel names.
                </p>
              </div>
              <button
                type="button"
                onClick={() => epgFileRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D] whitespace-nowrap shrink-0"
              >
                <FileText size={13} />
                Upload XMLTV
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                loadEpgFromUrl(epgUrlInput);
              }}
              className="flex gap-2"
            >
              <input
                type="url"
                value={epgUrlInput}
                onChange={(e) => setEpgUrlInput(e.target.value)}
                placeholder="https://example.com/guide.xml"
                className="h-10 min-w-0 flex-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-xs text-[#F1F5F9]"
              />
              <button
                type="submit"
                disabled={isLoadingEpg}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <RefreshCw size={13} className={isLoadingEpg ? 'animate-spin' : ''} />
                Sync EPG
              </button>
            </form>

            <p className="font-mono-data text-xs text-[#94A3B8]">
              Active listings cached: <span className="text-[#F1F5F9]">{programs.length}</span>
            </p>
          </section>

          {/* Add Single Channel Manually */}
          <form
            onSubmit={handleAddCustomChannel}
            className="space-y-4 rounded-xl border border-[#1E293B] bg-[#111622] p-6 lg:col-span-2"
          >
            <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
              Add Custom Live TV Channel
            </h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <input
                type="text"
                required
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="Channel Name (e.g. NASA TV)"
                className="h-9 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs text-[#F1F5F9]"
              />
              <input
                type="url"
                required
                value={customUrl}
                onChange={(e) => setCustomUrl(e.target.value)}
                placeholder="HLS .m3u8 or Stream URL"
                className="h-9 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-xs text-[#F1F5F9] lg:col-span-2"
              />
              <input
                type="text"
                value={customGroup}
                onChange={(e) => setCustomGroup(e.target.value)}
                placeholder="Group (News, Sports)"
                className="h-9 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs text-[#F1F5F9]"
              />
              <input
                type="text"
                value={customNumber}
                onChange={(e) => setCustomNumber(e.target.value)}
                placeholder="Ch # (e.g. 101)"
                className="h-9 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-xs text-[#F1F5F9]"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <input
                type="url"
                value={customLogo}
                onChange={(e) => setCustomLogo(e.target.value)}
                placeholder="Optional Channel Logo URL"
                className="h-9 min-w-0 w-full flex-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-xs text-[#F1F5F9] sm:min-w-[260px]"
              />
              <button
                type="submit"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 text-xs font-semibold text-white hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
              >
                <Plus size={14} />
                Add Channel
              </button>
            </div>
          </form>

          {/* Manage Loaded Channels */}
          {channels.length > 0 && (
            <section className="space-y-3 rounded-xl border border-[#1E293B] bg-[#111622] p-6 lg:col-span-2">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
                  Loaded Channels ({channels.length})
                </h2>
                <button
                  type="button"
                  onClick={() => onSetChannels([])}
                  className="text-xs font-medium text-red-400 hover:underline"
                >
                  Clear All Channels
                </button>
              </div>
              <div className="grid max-h-64 grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
                {channels.map((ch) => (
                  <div
                    key={ch.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 py-2 text-xs"
                  >
                    <span className="truncate text-[#F1F5F9]">{ch.name}</span>
                    <button
                      type="button"
                      onClick={() => onRemoveChannel(ch.id)}
                      aria-label={`Remove ${ch.name}`}
                      className="text-[#94A3B8] hover:text-red-400"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* Live TV HLS Theater Modal with Channel Switcher */}
      {activeChannel && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-[#05070B]/98 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-label={activeChannel.name}
        >
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#1E293B] px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 sm:px-5">
            <div className="flex min-w-0 items-center gap-3">
              <span className="inline-flex items-center gap-1 rounded bg-[#2563EB] px-2 py-0.5 text-[10px] font-bold tracking-wide text-white">
                <Radio size={11} />
                LIVE TV
              </span>
              <div className="min-w-0">
                <p className="truncate font-display text-sm font-semibold text-white sm:text-base">
                  {activeChannel.number ? `${activeChannel.number} · ` : ''}
                  {activeChannel.name}
                </p>
                <p className="truncate text-xs text-[#94A3B8]">
                  {activeEpg?.current
                    ? `${activeEpg.current.title} (${formatClock(activeEpg.current.startMs)} – ${formatClock(activeEpg.current.stopMs)})`
                    : activeChannel.group || 'Live Broadcast'}
                </p>
              </div>
            </div>

            <div className="flex max-w-full items-center gap-2 overflow-x-auto no-scrollbar shrink-0 sm:flex-wrap">
              {surfChannels.length > 1 && (
                <div className="flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => stepChannel(-1)}
                    aria-label="Previous Channel"
                    title="Previous Channel (ArrowUp)"
                    className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[#CBD5E1] hover:bg-[#1E293B] hover:text-white"
                  >
                    <ChevronLeft size={14} />
                    Prev
                  </button>
                  {activeChannelIndex >= 0 && (
                    <span className="px-1.5 font-mono-data text-[11px] text-[#94A3B8]">
                      {activeChannelIndex + 1}/{surfChannels.length}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => stepChannel(1)}
                    aria-label="Next Channel"
                    title="Next Channel (ArrowDown)"
                    className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[#CBD5E1] hover:bg-[#1E293B] hover:text-white"
                  >
                    Next
                    <ChevronRight size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={handleRandomSurf}
                    aria-label="Tune Random Channel"
                    title="Tune Random Channel"
                    className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[#38BDF8] hover:bg-[#1E293B] hover:text-white"
                  >
                    <Shuffle size={13} />
                    Surf
                  </button>
                </div>
              )}

              <div className="flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] p-0.5 text-[11px]">
                {(
                  [
                    { id: 'auto', label: 'Auto' },
                    { id: 'proxy', label: 'Proxy' },
                    { id: 'ffmpeg-hls', label: 'FFmpeg HLS' },
                    { id: 'direct', label: 'Direct' },
                  ] as const
                ).map((modeOpt) => (
                  <button
                    key={modeOpt.id}
                    type="button"
                    onClick={() => setPlaybackMode(modeOpt.id)}
                    className={`rounded-md px-2 py-1 font-medium transition-colors whitespace-nowrap ${
                      playbackMode === modeOpt.id
                        ? 'bg-[#2563EB] text-white'
                        : 'text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    {modeOpt.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setLiveFitMode((m) => (m === 'contain' ? 'cover' : 'contain'))}
                title={liveFitMode === 'contain' ? 'Switch to Fill Crop' : 'Switch to Fit Frame'}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                  liveFitMode === 'cover'
                    ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-[#38BDF8]'
                    : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1] hover:text-white'
                }`}
              >
                {liveFitMode === 'cover' ? <Minimize size={13} /> : <Maximize size={13} />}
                {liveFitMode === 'cover' ? 'Fill' : 'Fit'}
              </button>

              {typeof document !== 'undefined' && document.pictureInPictureEnabled && (
                <button
                  type="button"
                  onClick={handleTogglePip}
                  title={isPipActive ? 'Exit Picture-in-Picture' : 'Open Picture-in-Picture'}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                    isPipActive
                      ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-[#38BDF8]'
                      : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1] hover:text-white'
                  }`}
                >
                  <PictureInPicture2 size={13} />
                  PiP
                </button>
              )}

              <button
                type="button"
                disabled={dvrBusyChannelId === activeChannel.id}
                onClick={() =>
                  handleRecordChannel(activeChannel, {
                    durationMin: dvrDurationMin,
                    programTitle: activeEpg?.current?.title,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D] whitespace-nowrap shrink-0"
              >
                {dvrQueuedId === activeChannel.id ? (
                  <>
                    <Check size={14} className="text-emerald-400" />
                    DVR Active
                  </>
                ) : (
                  <>
                    <CircleDot size={14} className="text-red-400" />
                    Record DVR ({dvrDurationMin}m)
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setActiveChannel(null)}
                aria-label="Close Live TV Player"
                className="inline-flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#94A3B8] hover:text-white"
              >
                <X size={14} />
                Close
              </button>
            </div>
          </div>

          <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
            <div className="relative flex flex-1 flex-col items-center justify-center gap-3 bg-black p-4">
              <video
                ref={videoRef}
                controls
                autoPlay
                playsInline
                className={`max-h-full w-full max-w-6xl rounded-xl border border-[#1E293B] bg-black ${
                  liveFitMode === 'cover' ? 'aspect-video object-cover' : 'object-contain'
                }`}
              />
              {/* Live Timeshift Scrub / Go-Live Bar */}
              <div className="flex flex-wrap items-center justify-center gap-2 rounded-full border border-[#1E293B] bg-[#0B0F18]/90 px-4 py-1.5 text-xs">
                <span className="font-mono-data text-[11px] text-[#94A3B8]">
                  {behindLiveSec > 3 ? `${behindLiveSec}s behind live` : 'At Live Edge'}
                </span>
                <button
                  type="button"
                  onClick={() => handleTimeshiftDelta(-30)}
                  className="inline-flex items-center gap-1 rounded bg-[#111622] px-2 py-0.5 text-[11px] text-[#CBD5E1] hover:text-white"
                >
                  <Rewind size={11} /> -30s
                </button>
                <button
                  type="button"
                  onClick={() => handleTimeshiftDelta(-10)}
                  className="rounded bg-[#111622] px-2 py-0.5 text-[11px] text-[#CBD5E1] hover:text-white"
                >
                  -10s
                </button>
                <button
                  type="button"
                  onClick={() => handleTimeshiftDelta(10)}
                  className="inline-flex items-center gap-1 rounded bg-[#111622] px-2 py-0.5 text-[11px] text-[#CBD5E1] hover:text-white"
                >
                  +10s <FastForward size={11} />
                </button>
                <button
                  type="button"
                  onClick={() => handleTimeshiftDelta('live')}
                  className="rounded bg-[#2563EB] px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-[#3B82F6]"
                >
                  Jump to Live
                </button>
              </div>
              {isMutedAutoplay && !streamError && (
                <button
                  type="button"
                  onClick={() => {
                    if (videoRef.current) {
                      videoRef.current.muted = false;
                    }
                    setIsMutedAutoplay(false);
                  }}
                  className="absolute top-6 right-6 rounded-full border border-white/25 bg-[#0A0D14]/90 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xl hover:bg-[#2563EB]"
                >
                  Tap to Unmute
                </button>
              )}
              {streamStatus && !streamError && (
                <div className="pointer-events-none absolute top-6 left-1/2 -translate-x-1/2 flex items-center gap-2 rounded-full border border-[#1E293B] bg-[#0A0D14]/90 px-4 py-1.5 text-xs text-[#38BDF8] shadow-xl">
                  <RefreshCw size={12} className="animate-spin" />
                  <span>{streamStatus}</span>
                </div>
              )}
              {streamError && (
                <div className="absolute bottom-8 left-1/2 -translate-x-1/2 flex flex-wrap items-center gap-3 rounded-lg border border-red-500/40 bg-[#0A0D14]/95 px-4 py-2.5 text-xs text-red-200 shadow-xl">
                  <span>{streamError}</span>
                  <button
                    type="button"
                    onClick={() => setPlaybackMode('ffmpeg-hls')}
                    className="rounded bg-[#2563EB] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#1D4ED8]"
                  >
                    Try FFmpeg HLS
                  </button>
                </div>
              )}
            </div>

            {/* Channel Switcher Drawer */}
            <aside className="flex w-full shrink-0 flex-col border-t border-[#1E293B] bg-[#07090F] lg:w-76 lg:border-t-0 lg:border-l">
              <div className="space-y-2 border-b border-[#1E293B] p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-display text-xs font-semibold tracking-wide text-[#94A3B8] uppercase">
                    Channels ({drawerChannels.length})
                  </p>
                  <button
                    type="button"
                    onClick={() => setDrawerFavOnly((v) => !v)}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      drawerFavOnly
                        ? 'border-amber-400/50 bg-amber-500/15 text-amber-300'
                        : 'border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    <Star size={11} fill={drawerFavOnly ? 'currentColor' : 'none'} />
                    Favs
                  </button>
                </div>
                <div className="relative">
                  <Search
                    size={13}
                    className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[#94A3B8]"
                  />
                  <input
                    type="text"
                    value={drawerSearch}
                    onChange={(e) => setDrawerSearch(e.target.value)}
                    placeholder="Filter channels or live show..."
                    className="h-8 w-full rounded-lg border border-[#1E293B] bg-[#111622] pr-7 pl-8 text-xs text-[#F1F5F9] placeholder:text-[#94A3B8]/60"
                  />
                  {drawerSearch && (
                    <button
                      type="button"
                      onClick={() => setDrawerSearch('')}
                      aria-label="Clear channel search"
                      className="absolute top-1/2 right-2 -translate-y-1/2 text-[#94A3B8] hover:text-white"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
              </div>
              <div className="flex-1 space-y-1 overflow-y-auto p-2.5">
                {drawerChannels.length === 0 ? (
                  <p className="px-2 py-6 text-center text-xs text-[#94A3B8]">
                    No matching channels.
                  </p>
                ) : (
                  drawerChannels.slice(0, 120).map((ch) => {
                    const isSelected = ch.id === activeChannel.id;
                    const chEpg = channelEpgSummary.get(ch.id)?.current;
                    const isFav = favoriteSet.has(ch.id);
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => {
                          selectChannel(ch);
                        }}
                        className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                          isSelected
                            ? 'bg-[#2563EB] text-white'
                            : 'text-[#CBD5E1] hover:bg-[#111622]'
                        }`}
                      >
                        <Tv size={14} className="shrink-0" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            {ch.number && (
                              <span
                                className={`font-mono-data text-[10px] shrink-0 ${
                                  isSelected ? 'text-white/80' : 'text-[#94A3B8]'
                                }`}
                              >
                                {ch.number}
                              </span>
                            )}
                            <p className="truncate font-medium">{ch.name}</p>
                            {isFav && (
                              <Star
                                size={10}
                                fill="currentColor"
                                className={`shrink-0 ${isSelected ? 'text-amber-200' : 'text-amber-400'}`}
                              />
                            )}
                          </div>
                          {chEpg && (
                            <p
                              className={`truncate text-[11px] ${
                                isSelected ? 'text-white/80' : 'text-[#94A3B8]'
                              }`}
                            >
                              {chEpg.title}
                            </p>
                          )}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </aside>
          </div>
        </div>
      )}

      {/* Channel Number, Logo & Backup Stream Editor Modal */}
      {editingChannel && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label={`Edit Channel: ${editingChannel.name}`}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                const updated = await saveChannelOverride({
                  channelId: editingChannel.id,
                  customNumber: editChNumber.trim() || undefined,
                  customName: editChName.trim() || undefined,
                  customGroup: editChGroup.trim() || undefined,
                  customLogo: editChLogo.trim() || undefined,
                  backupUrl: editChBackupUrl.trim() || undefined,
                });
                setChannelOverrides(updated);
                setEditingChannel(null);
                setTunerMessage(`Saved custom channel settings for "${editChName.trim() || editingChannel.name}".`);
              } catch (err) {
                setTunerError(err instanceof Error ? err.message : 'Failed to save channel settings.');
              }
            }}
            className="w-full max-w-md rounded-2xl border border-[#1E293B] bg-[#0B0F18] p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#1E293B] pb-3">
              <div>
                <h3 className="font-display text-sm font-bold text-white">
                  Edit Channel &amp; Backup Failover
                </h3>
                <p className="truncate text-[11px] text-[#94A3B8]">{editingChannel.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingChannel(null)}
                className="flex h-7 w-7 items-center justify-center rounded-lg border border-[#1E293B] text-[#94A3B8] hover:text-white"
              >
                <X size={14} />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="mb-1 block text-[11px] text-[#94A3B8]">Ch #</label>
                <input
                  type="text"
                  value={editChNumber}
                  onChange={(e) => setEditChNumber(e.target.value)}
                  placeholder="101"
                  className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 font-mono-data text-xs text-white"
                />
              </div>
              <div className="col-span-2">
                <label className="mb-1 block text-[11px] text-[#94A3B8]">Display Name</label>
                <input
                  type="text"
                  value={editChName}
                  onChange={(e) => setEditChName(e.target.value)}
                  className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs text-white"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[#94A3B8]">Category / Group</label>
              <input
                type="text"
                value={editChGroup}
                onChange={(e) => setEditChGroup(e.target.value)}
                placeholder="Sports, News, Movies..."
                className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[#94A3B8]">Custom Logo Image URL</label>
              <input
                type="url"
                value={editChLogo}
                onChange={(e) => setEditChLogo(e.target.value)}
                placeholder="https://..."
                className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 font-mono-data text-xs text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[#94A3B8]">
                Backup Failover Stream URL (auto-switches if primary drops)
              </label>
              <input
                type="url"
                value={editChBackupUrl}
                onChange={(e) => setEditChBackupUrl(e.target.value)}
                placeholder="https://backup-mirror.example.com/live.m3u8"
                className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 font-mono-data text-xs text-white"
              />
            </div>
            <div className="flex justify-end gap-2 border-t border-[#1E293B] pt-3">
              <button
                type="button"
                onClick={() => setEditingChannel(null)}
                className="rounded-lg border border-[#1E293B] px-3.5 py-1.5 text-xs text-[#94A3B8] hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#2563EB] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
              >
                Save Override
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
