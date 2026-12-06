import React, { useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  AlertCircle,
  Bell,
  BellRing,
  CalendarClock,
  Check,
  DownloadCloud,
  FileText,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Trash2,
  Tv,
  Upload,
  X,
} from 'lucide-react';
import {
  BridgeSettings,
  BridgeVerifyResponse,
  LiveTvChannel,
  LiveTvProgram,
  ProgramReminder,
} from '../types/omnigrid';
import { grabMedia } from '../services/bridge';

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
  channels,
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
}) => {
  const [tab, setTab] = useState<'channels' | 'guide' | 'onnow' | 'tuners'>('channels');
  const [groupFilter, setGroupFilter] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState('');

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
  const [streamStatus, setStreamStatus] = useState<string | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [isMutedAutoplay, setIsMutedAutoplay] = useState(false);
  const [dvrQueuedId, setDvrQueuedId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const m3uFileRef = useRef<HTMLInputElement | null>(null);
  const epgFileRef = useRef<HTMLInputElement | null>(null);

  const selectChannel = (ch: LiveTvChannel) => {
    setPlaybackMode('auto');
    setStreamError(null);
    setIsMutedAutoplay(false);
    setActiveChannel(ch);
  };

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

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

    const rawUrl = activeChannel.url.trim();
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
      effectiveMode === 'ffmpeg-hls'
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
  }, [activeChannel, playbackMode]);

  const groups = useMemo(() => {
    const set = new Set<string>(['All']);
    for (const c of channels) {
      if (c.group?.trim()) set.add(c.group.trim());
    }
    return Array.from(set);
  }, [channels]);

  const filteredChannels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return channels.filter((c) => {
      if (groupFilter !== 'All' && (c.group || 'General') !== groupFilter) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.group || '').toLowerCase().includes(q) ||
        (c.number || '').toLowerCase().includes(q)
      );
    });
  }, [channels, groupFilter, searchQuery]);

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

  const handleRecordChannel = async (channel: LiveTvChannel) => {
    if (!connectedServer) {
      onGoToSettings();
      return;
    }
    try {
      await grabMedia(bridgeSettings, {
        url: channel.url,
        mode: 'video',
        options: { playlist_mode: 'single' },
      });
      setDvrQueuedId(channel.id);
    } catch {
      setTunerError(`Unable to send ${channel.name} to MediaGrabber DVR queue.`);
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

        <div className="flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] p-1 self-start">
          {(
            [
              { id: 'channels', label: `Channels (${channels.length})` },
              { id: 'guide', label: 'Guide' },
              { id: 'onnow', label: 'On Now' },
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

      {/* Search + Group Strip */}
      {channels.length > 0 && tab !== 'tuners' && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full max-w-sm">
            <Search
              size={14}
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[#94A3B8]"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter channels or numbers..."
              className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#111622] pr-3 pl-9 text-xs text-[#F1F5F9] placeholder:text-[#94A3B8]/60"
            />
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
      {channels.length === 0 && tab !== 'tuners' && (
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
              </div>
            );
          })}
        </div>
      )}

      {/* TAB 2: JELLYFIN-STYLE TV GUIDE (EPG) */}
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

                <button
                  type="button"
                  onClick={() => selectChannel(ch)}
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 text-xs font-semibold text-white hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
                >
                  <Play size={14} fill="currentColor" />
                  Tune In
                </button>
              </div>
            );
          })}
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
                className="h-9 min-w-[260px] flex-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-xs text-[#F1F5F9]"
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
          <div className="flex items-center justify-between gap-4 border-b border-[#1E293B] px-5 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="inline-flex items-center gap-1 rounded bg-[#2563EB] px-2 py-0.5 text-[10px] font-bold tracking-wide text-white">
                <Radio size={11} />
                LIVE TV
              </span>
              <div className="min-w-0">
                <p className="truncate font-display text-base font-semibold text-white">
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

            <div className="flex flex-wrap items-center gap-2 shrink-0">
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
                onClick={() => handleRecordChannel(activeChannel)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D] whitespace-nowrap shrink-0"
              >
                {dvrQueuedId === activeChannel.id ? (
                  <>
                    <Check size={14} className="text-emerald-400" />
                    Queued DVR
                  </>
                ) : (
                  <>
                    <DownloadCloud size={14} />
                    Record / Grab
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
            <div className="relative flex flex-1 items-center justify-center bg-black p-4">
              <video
                ref={videoRef}
                controls
                autoPlay
                playsInline
                className="max-h-full w-full max-w-6xl rounded-xl border border-[#1E293B] bg-black"
              />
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
            <aside className="w-full shrink-0 overflow-y-auto border-t border-[#1E293B] bg-[#07090F] p-3 lg:w-72 lg:border-t-0 lg:border-l">
              <p className="px-2 pb-2 font-display text-xs font-semibold tracking-wide text-[#94A3B8] uppercase">
                Channels ({channels.length})
              </p>
              <div className="space-y-1">
                {channels.slice(0, 80).map((ch) => {
                  const isSelected = ch.id === activeChannel.id;
                  const chEpg = channelEpgSummary.get(ch.id)?.current;
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => {
                        setPlaybackMode('auto');
                        setActiveChannel(ch);
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                        isSelected
                          ? 'bg-[#2563EB] text-white'
                          : 'text-[#CBD5E1] hover:bg-[#111622]'
                      }`}
                    >
                      <Tv size={14} className="shrink-0" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">{ch.name}</p>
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
                })}
              </div>
            </aside>
          </div>
        </div>
      )}
    </div>
  );
};
