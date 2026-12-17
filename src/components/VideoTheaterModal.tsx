import React, { useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  Activity,
  AlertCircle,
  Bookmark,
  Camera,
  Captions,
  Cast,
  Check,
  Clock,
  Cpu,
  Download,
  FastForward,
  Headphones,
  HelpCircle,
  Languages,
  ListChecks,
  Maximize2,
  MessageSquare,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  Repeat,
  RotateCcw,
  RotateCw,
  Save,
  Scissors,
  Search,
  Send,
  SkipBack,
  SkipForward,
  Sliders,
  Sparkles,
  Trash2,
  Tv,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  CastDeviceInfo,
  MediaBookmark,
  MediaChapter,
  MediaItem,
  MediaProbeResponse,
  PlaybackProgress,
  RemoteSubtitleResult,
  TranscodeQuality,
  TranscodingConfig,
  WatchPartyChatMessage,
  WatchPartyReaction,
  WatchPartyRoom,
} from '../types/omnigrid';
import {
  buildEmbeddedSubtitleUrl,
  buildHlsTranscodeUrl,
  buildTranscodeUrl,
  downloadSubtitleToMedia,
  identifyMetadata,
  probeMediaItem,
  searchRemoteSubtitles,
} from '../services/bridge';
import {
  castToLanDevice,
  createBookmark,
  deleteBookmark,
  deleteIntroMarker,
  fetchBookmarks,
  fetchCastDevices,
  fetchIntroMarkers,
  fetchMediaChapters,
  fetchThumbnailCues,
  saveIntroMarker,
  ThumbnailCue,
} from '../services/bridge-pro';
import { exportMediaClip, saveSubtitleSidecar } from '../services/bridge-mega';
import { formatBytes, formatDuration, getCleanMediaTitle, groupCinemaByFolder, isTvEpisode } from '../utils/format';

interface ParsedCue {
  startSec: number;
  endSec: number;
  text: string;
}

function parseSubtitleCues(rawText: string): ParsedCue[] {
  const lines = rawText.replace(/\r/g, '').split('\n');
  const cues: ParsedCue[] = [];
  const toSec = (ts: string): number => {
    const clean = ts.trim().replace(',', '.');
    const parts = clean.split(':').map(Number);
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return 0;
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    const match = line.match(
      /^(\d{1,2}:?\d{2}:\d{2}[.,]\d{3})\s+-->\s+(\d{1,2}:?\d{2}:\d{2}[.,]\d{3})/
    );
    if (match) {
      const startSec = toSec(match[1]);
      const endSec = toSec(match[2]);
      const textLines: string[] = [];
      i++;
      while (i < lines.length && lines[i].trim() !== '') {
        textLines.push(lines[i].replace(/<[^>]+>/g, '').trim());
        i++;
      }
      if (textLines.length > 0) {
        cues.push({ startSec, endSec, text: textLines.join('\n') });
      }
    }
    i++;
  }
  return cues;
}

interface VideoTheaterModalProps {
  activeVideo: MediaItem | null;
  playlistItems: MediaItem[];
  progressMap: Record<string, PlaybackProgress>;
  transcodingConfig?: TranscodingConfig;
  initialQuality?: TranscodeQuality;
  activeProfileId?: string;
  biasLighting?: boolean;
  watchPartyRoom?: WatchPartyRoom | null;
  watchPartyTransport?: 'websocket' | 'sse';
  watchPartyChat?: WatchPartyChatMessage[];
  watchPartyReactions?: WatchPartyReaction[];
  watchPartyError?: string | null;
  isWatchPartyRemoteRef?: React.MutableRefObject<boolean>;
  onStartWatchParty?: (item: MediaItem, posSec: number, paused: boolean) => Promise<WatchPartyRoom | null>;
  onJoinWatchParty?: (code: string) => Promise<WatchPartyRoom | null>;
  onLeaveWatchParty?: () => void;
  onResyncWatchParty?: () => Promise<void>;
  onSyncWatchParty?: (patch: { positionSec?: number; paused?: boolean; playbackRate?: number; mediaId?: string; mediaTitle?: string }) => void;
  onSendWatchPartyChat?: (text: string) => Promise<void>;
  onSendWatchPartyReaction?: (emoji: string) => Promise<void>;
  onListenAudioOnly?: (item: MediaItem, currentSec: number) => void;
  onMinimizeToMiniPlayer?: (item: MediaItem, currentSec: number) => void;
  onSelectVideo: (item: MediaItem | null) => void;
  onSaveProgress: (progress: PlaybackProgress) => void;
  onMetadataUpdated?: (itemId: string, patch: Partial<MediaItem>) => void;
}

const INCOMPATIBLE_VIDEO_EXTS = new Set(['.avi', '.wmv', '.flv', '.ts', '.m2ts', '.mpg', '.mpeg']);
const TV_INTRO_STORAGE_KEY = 'omnigrid_tv_intro_markers_v1';

interface SavedSeriesIntro {
  startSec: number;
  endSec: number;
}

function loadSavedIntroMarkers(): Record<string, SavedSeriesIntro> {
  try {
    const raw = localStorage.getItem(TV_INTRO_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, SavedSeriesIntro>;
  } catch {
    return {};
  }
}

function getTvSeriesKey(item: MediaItem): string {
  const normalized = (item.relativePath || item.filename).replace(/\\/g, '/');
  const parts = normalized.split('/').filter(Boolean);
  if (parts.length >= 3) {
    // e.g. "Breaking Bad/Season 01/S01E01.mkv" -> "Breaking Bad"
    const maybeSeason = parts[parts.length - 2];
    if (/^(season|series|s)\s*\d+/i.test(maybeSeason)) {
      return parts[parts.length - 3].toLowerCase();
    }
    return maybeSeason.toLowerCase();
  }
  if (parts.length === 2) {
    return parts[0].toLowerCase();
  }
  return item.title
    .replace(/\b(s\d{1,2}e\d{1,3}|\d{1,2}x\d{2}|episode\s*\d+|ep\s*\d+)\b.*$/i, '')
    .trim()
    .toLowerCase();
}

function browserCanPlayMkvNatively(): boolean {
  if (typeof document === 'undefined') return false;
  const v = document.createElement('video');
  return Boolean(
    v.canPlayType('video/x-matroska; codecs="avc1.42E01E, mp4a.40.2"') ||
      v.canPlayType('video/x-matroska')
  );
}

export const VideoTheaterModal: React.FC<VideoTheaterModalProps> = ({
  activeVideo,
  playlistItems,
  progressMap,
  transcodingConfig,
  initialQuality,
  activeProfileId = 'default',
  biasLighting = false,
  watchPartyRoom,
  watchPartyTransport = 'websocket',
  watchPartyChat = [],
  watchPartyReactions = [],
  watchPartyError,
  isWatchPartyRemoteRef,
  onStartWatchParty,
  onJoinWatchParty,
  onLeaveWatchParty,
  onResyncWatchParty,
  onSyncWatchParty,
  onSendWatchPartyChat,
  onSendWatchPartyReaction,
  onListenAudioOnly,
  onMinimizeToMiniPlayer,
  onSelectVideo,
  onSaveProgress,
  onMetadataUpdated,
}) => {
  const [playbackRate, setPlaybackRate] = useState(1);
  const [subtitlesEnabled, setSubtitlesEnabled] = useState(true);
  const [localSubUrl, setLocalSubUrl] = useState<string | null>(null);
  const [rawSubtitleText, setRawSubtitleText] = useState('');
  const [selectedEmbeddedSubIdx, setSelectedEmbeddedSubIdx] = useState<number | null>(null);
  const [selectedAudioStreamIdx, setSelectedAudioStreamIdx] = useState<number | null>(null);
  const [muted, setMuted] = useState(false);

  // Remote Subtitle Search + Sync/Style + Secondary Track + Sidecar Export
  const [showSubDrawer, setShowSubDrawer] = useState(false);
  const [subSearchQuery, setSubSearchQuery] = useState('');
  const [subResults, setSubResults] = useState<RemoteSubtitleResult[]>([]);
  const [searchingSubs, setSearchingSubs] = useState(false);
  const [subStatusMsg, setSubStatusMsg] = useState<string | null>(null);
  const [subOffsetSec, setSubOffsetSec] = useState(0);
  const [subFontSizePx, setSubFontSizePx] = useState(18);
  const [subBgOpacity, setSubBgOpacity] = useState(0.75);
  const [primaryCues, setPrimaryCues] = useState<ParsedCue[]>([]);
  const [secondarySubUrl, setSecondarySubUrl] = useState<string | null>(null);
  const [secondaryCues, setSecondaryCues] = useState<ParsedCue[]>([]);
  const [savingSidecar, setSavingSidecar] = useState(false);

  // Chapters, Up Next Countdown, Thumbnails, Bookmarks, A-B Loop, Picture Filters & Touch Seek
  const [chapters, setChapters] = useState<MediaChapter[]>([]);
  const [showProToolsBar, setShowProToolsBar] = useState(false);
  const [bookmarks, setBookmarks] = useState<MediaBookmark[]>([]);
  const [bookmarkLabel, setBookmarkLabel] = useState('');
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const [thumbSpriteUrl, setThumbSpriteUrl] = useState('');
  const [thumbCues, setThumbCues] = useState<ThumbnailCue[]>([]);
  const [hoverScrubSec, setHoverScrubSec] = useState<number | null>(null);
  const [hoverScrubX, setHoverScrubX] = useState(0);
  const [upNextCountdown, setUpNextCountdown] = useState<number | null>(null);
  const [upNextCancelled, setUpNextCancelled] = useState(false);

  // Theater Sleep Timer & Keyboard Shortcuts Modal
  const [sleepTimerMode, setSleepTimerMode] = useState<'off' | '15' | '30' | '45' | '60' | 'end'>('off');
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);
  const [autoSkipCredits, setAutoSkipCredits] = useState(false);
  const [showShortcutsHelp, setShowShortcutsHelp] = useState(false);
  const [hotkeyToast, setHotkeyToast] = useState<string | null>(null);
  const autoCreditsTriggeredForIdRef = useRef<string | null>(null);
  const lastProgressSavedAtRef = useRef<number>(0);
  const lastProgressSavedItemIdRef = useRef<string | null>(null);

  // Mega-Suite: Bias Lighting, Clip/GIF/PNG Exporter & Watch Party Chat
  const [localBiasGlow, setLocalBiasGlow] = useState(biasLighting);
  useEffect(() => {
    setLocalBiasGlow(biasLighting);
  }, [biasLighting]);
  const [showClipExporter, setShowClipExporter] = useState(false);
  const [clipStartSec, setClipStartSec] = useState(0);
  const [clipEndSec, setClipEndSec] = useState(15);
  const [clipFormat, setClipFormat] = useState<'mp4' | 'gif' | 'png'>('mp4');
  const [clipSaveToGallery, setClipSaveToGallery] = useState(false);
  const [clipExporting, setClipExporting] = useState(false);
  const [clipResult, setClipResult] = useState<{ downloadUrl: string; fileName: string; savedToGallery: boolean } | null>(null);
  const [clipError, setClipError] = useState<string | null>(null);

  const [brightness, setBrightness] = useState(1);
  const [contrast, setContrast] = useState(1);
  const [saturate, setSaturate] = useState(1);
  const [warmNight, setWarmNight] = useState(0);
  const [audioBoost, setAudioBoost] = useState<1 | 1.5 | 2 | 2.5>(1);
  const [aspectFit, setAspectFit] = useState<'fit' | 'fill' | 'cinema'>('fit');
  const [touchSeekFlash, setTouchSeekFlash] = useState<'back' | 'fwd' | null>(null);
  const lastTapRef = useRef<{ ts: number; side: 'back' | 'fwd' }>({ ts: 0, side: 'back' });
  const videoGainNodesRef = useRef<WeakMap<HTMLVideoElement, { ctx: AudioContext; gain: GainNode }>>(
    new WeakMap()
  );

  // Watch Party popover & live chat state
  const [showPartyPanel, setShowPartyPanel] = useState(false);
  const [showPartyChat, setShowPartyChat] = useState(false);
  const [chatDraft, setChatDraft] = useState('');
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [castNotice, setCastNotice] = useState<string | null>(null);
  const [showCastDrawer, setShowCastDrawer] = useState(false);
  const [castDevices, setCastDevices] = useState<CastDeviceInfo[]>([]);
  const [scanningCast, setScanningCast] = useState(false);
  const [castingDeviceId, setCastingDeviceId] = useState<string | null>(null);
  const [castError, setCastError] = useState<string | null>(null);

  // FFmpeg HLS / fMP4 Transcode & Probe state
  const [streamMode, setStreamMode] = useState<TranscodeQuality>('direct');
  const [seekOffsetSec, setSeekOffsetSec] = useState(0);
  const [probeInfo, setProbeInfo] = useState<MediaProbeResponse | null>(null);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [autoFallbackAttempted, setAutoFallbackAttempted] = useState(false);

  // Custom Jellyfin/Plex Video Loader, Playback Data HUD & Configurable Skip Step
  const [loaderPhase, setLoaderPhase] = useState<'probing' | 'loading' | 'buffering' | 'ready' | 'error'>('probing');
  const [loaderDetail, setLoaderDetail] = useState<string>('Initializing stream...');
  const [loaderElapsedSec, setLoaderElapsedSec] = useState(0);
  const [loaderRetryNonce, setLoaderRetryNonce] = useState(0);
  const [hlsTransportKind, setHlsTransportKind] = useState<'direct' | 'hls-native' | 'hls-js' | 'fmp4'>('direct');
  const [showStatsHud, setShowStatsHud] = useState(false);
  const [statsTick, setStatsTick] = useState(0);
  const [skipStepSec, setSkipStepSec] = useState<10 | 15 | 30 | 60>(() => {
    try {
      const saved = Number(localStorage.getItem('omnigrid_skip_step_sec') || '10');
      return saved === 15 || saved === 30 || saved === 60 ? saved : 10;
    } catch {
      return 10;
    }
  });
  const [isPaused, setIsPaused] = useState(false);
  const [splashLogoFailed, setSplashLogoFailed] = useState(false);

  // Live playback time & TV Skip Intro state
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [savedIntroMarkers, setSavedIntroMarkers] = useState<Record<string, SavedSeriesIntro>>(
    loadSavedIntroMarkers
  );
  const [introDismissedForId, setIntroDismissedForId] = useState<string | null>(null);
  const [introSavedNotice, setIntroSavedNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchIntroMarkers().then((serverMarkers) => {
      if (cancelled || !serverMarkers || Object.keys(serverMarkers).length === 0) return;
      setSavedIntroMarkers((prev) => {
        const merged: Record<string, SavedSeriesIntro> = { ...prev };
        for (const [key, val] of Object.entries(serverMarkers)) {
          if (val && Number.isFinite(val.endSec)) {
            merged[key] = { startSec: val.startSec ?? 2, endSec: val.endSec };
          }
        }
        try {
          localStorage.setItem(TV_INTRO_STORAGE_KEY, JSON.stringify(merged));
        } catch {
          // Ignore storage quota errors
        }
        return merged;
      });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Jellyfin-style Identify / Fix Match state
  const [showIdentify, setShowIdentify] = useState(false);
  const [identifyQuery, setIdentifyQuery] = useState('');
  const [identifyYear, setIdentifyYear] = useState('');
  const [identifying, setIdentifying] = useState(false);
  const [identifyMsg, setIdentifyMsg] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const hlsFallbackMp4Ref = useRef(false);
  const subInputRef = useRef<HTMLInputElement | null>(null);
  const secondarySubInputRef = useRef<HTMLInputElement | null>(null);
  const stallTimerRef = useRef<number | null>(null);
  const playbackStartedRef = useRef(false);
  const probeInfoRef = useRef<MediaProbeResponse | null>(null);
  const userSelectedModeRef = useRef(false);
  const hlsRecoverCountRef = useRef({ network: 0, media: 0 });
  const initialDirectResumeDoneRef = useRef(false);

  useEffect(() => {
    probeInfoRef.current = probeInfo;
  }, [probeInfo]);

  const activeGroup = useMemo(() => {
    if (!activeVideo) return null;
    const groups = groupCinemaByFolder(playlistItems);
    return groups.find((g) => g.items.some((i) => i.id === activeVideo.id)) || null;
  }, [activeVideo, playlistItems]);

  const currentEpisodeIdx = useMemo(() => {
    if (!activeVideo || !activeGroup) return -1;
    return activeGroup.items.findIndex((i) => i.id === activeVideo.id);
  }, [activeVideo, activeGroup]);

  const prevEpisode = useMemo(() => {
    if (!activeGroup || currentEpisodeIdx <= 0) return null;
    return activeGroup.items[currentEpisodeIdx - 1];
  }, [activeGroup, currentEpisodeIdx]);

  const nextEpisode = useMemo(() => {
    if (!activeGroup || currentEpisodeIdx < 0 || currentEpisodeIdx + 1 >= activeGroup.items.length) return null;
    return activeGroup.items[currentEpisodeIdx + 1];
  }, [activeGroup, currentEpisodeIdx]);

  // Always expose Stream Quality / HLS Transcode for server & bridge videos
  const canTranscode = Boolean(
    activeVideo &&
      !activeVideo.isLocal &&
      (activeVideo.streamUrl.startsWith('/api/server/') || activeVideo.originalStreamPath)
  );

  const clearStallTimer = () => {
    if (stallTimerRef.current !== null) {
      window.clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
  };

  // Track elapsed loader wait time & live Playback Data HUD metrics
  useEffect(() => {
    if (loaderPhase === 'ready' || loaderPhase === 'error') {
      setLoaderElapsedSec(0);
      return;
    }
    const id = window.setInterval(() => {
      setLoaderElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [loaderPhase]);

  useEffect(() => {
    if (!showStatsHud || !activeVideo) return;
    const id = window.setInterval(() => {
      setStatsTick((t) => (t + 1) % 10000);
    }, 1000);
    return () => window.clearInterval(id);
  }, [showStatsHud, activeVideo?.id]);

  // Reset & Probe when activeVideo changes
  useEffect(() => {
    clearStallTimer();
    playbackStartedRef.current = false;
    userSelectedModeRef.current = Boolean(initialQuality && initialQuality !== 'direct');
    initialDirectResumeDoneRef.current = false;
    hlsRecoverCountRef.current = { network: 0, media: 0 };
    setLocalSubUrl(null);
    setSecondarySubUrl(null);
    setPrimaryCues([]);
    setSecondaryCues([]);
    setSubOffsetSec(0);
    setSelectedEmbeddedSubIdx(null);
    setSelectedAudioStreamIdx(null);
    setShowSubDrawer(false);
    setSubResults([]);
    setSubStatusMsg(null);
    setCastNotice(null);
    setShowCastDrawer(false);
    setCastError(null);
    setPlaybackError(null);
    setAutoFallbackAttempted(false);
    setProbeInfo(null);
    probeInfoRef.current = null;
    setChapters([]);
    setBookmarks([]);
    setLoopA(null);
    setLoopB(null);
    setThumbSpriteUrl('');
    setThumbCues([]);
    setUpNextCountdown(null);
    setUpNextCancelled(false);
    setShowIdentify(false);
    setIdentifyMsg(null);
    setSeekOffsetSec(0);
    setCurrentTimeSec(0);
    setIntroDismissedForId(null);
    setIntroSavedNotice(null);
    setSplashLogoFailed(false);
    setIsPaused(false);
    hlsFallbackMp4Ref.current = false;

    if (!activeVideo) return;
    setLoaderPhase(activeVideo.isLocal ? 'loading' : 'probing');
    setLoaderDetail(activeVideo.isLocal ? 'Opening local media file...' : 'Analyzing container & codecs...');

    const cleanTitle = getCleanMediaTitle(activeVideo);
    setIdentifyQuery(cleanTitle);
    setSubSearchQuery(cleanTitle);
    setIdentifyYear(activeVideo.year ? String(activeVideo.year) : '');

    if (!activeVideo.isLocal) {
      fetchMediaChapters(activeVideo.id).then(setChapters);
      fetchBookmarks(activeVideo.id, activeProfileId).then(setBookmarks);
    }

    const saved = progressMap[activeVideo.id];
    const resumeSec = saved && saved.positionSec > 5 ? Math.floor(saved.positionSec) : 0;

    const ext = activeVideo.extension.toLowerCase();
    const preferredQuality =
      initialQuality && initialQuality !== 'direct'
        ? initialQuality
        : transcodingConfig?.defaultQuality || 'direct';

    if (!activeVideo.isLocal) {
      const autoEnabled = transcodingConfig?.autoTranscodeUnsupported !== false;
      if (preferredQuality !== 'direct') {
        setStreamMode(preferredQuality);
        setLoaderPhase('loading');
        setLoaderDetail(
          preferredQuality === 'remux'
            ? 'Starting Direct Stream Remux...'
            : `Preparing HLS ${preferredQuality} stream...`
        );
        if (resumeSec > 0) setSeekOffsetSec(resumeSec);
      } else if (INCOMPATIBLE_VIDEO_EXTS.has(ext) && autoEnabled) {
        setStreamMode('720p');
        setAutoFallbackAttempted(true);
        setLoaderPhase('loading');
        setLoaderDetail(`Incompatible container (${ext}) · Preparing HLS 720p...`);
        if (resumeSec > 0) setSeekOffsetSec(resumeSec);
      } else if (ext === '.mkv' && !browserCanPlayMkvNatively() && autoEnabled) {
        setStreamMode('remux');
        setLoaderPhase('loading');
        setLoaderDetail('Remuxing MKV container (Direct Stream)...');
        if (resumeSec > 0) setSeekOffsetSec(resumeSec);
      } else {
        setStreamMode('direct');
      }

      let cancelled = false;
      probeMediaItem(activeVideo)
        .then((info) => {
          if (cancelled) return;
          if (!info) {
            setLoaderPhase((p) => (p === 'probing' ? 'loading' : p));
            setLoaderDetail('Starting Direct Play...');
            return;
          }
          setProbeInfo(info);
          probeInfoRef.current = info;
          if (autoEnabled && preferredQuality === 'direct' && !userSelectedModeRef.current) {
            if (info.remuxOnly) {
              setStreamMode((curr) => {
                if (curr !== 'direct') return curr;
                setLoaderPhase('loading');
                setLoaderDetail('Container requires remux · Direct Streaming (Copy Video + AAC)...');
                if (resumeSec > 0) setSeekOffsetSec((s) => (s > 0 ? s : resumeSec));
                return 'remux';
              });
            } else if (info.needsTranscode) {
              setStreamMode((curr) => {
                if (curr !== 'direct') return curr;
                setAutoFallbackAttempted(true);
                setLoaderPhase('loading');
                setLoaderDetail(
                  `${(info.videoCodec || 'Video').toUpperCase()} needs transcode · Encoding HLS 720p...`
                );
                if (resumeSec > 0) setSeekOffsetSec((s) => (s > 0 ? s : resumeSec));
                return '720p';
              });
            } else {
              setLoaderPhase((p) => (p === 'probing' ? 'loading' : p));
              setLoaderDetail('Direct Play verified · Buffering first frames...');
            }
          } else {
            setLoaderPhase((p) => (p === 'probing' ? 'loading' : p));
          }
        })
        .catch(() => {
          if (!cancelled) {
            setLoaderPhase((p) => (p === 'probing' ? 'loading' : p));
          }
        });
      return () => {
        cancelled = true;
      };
    } else {
      setStreamMode('direct');
      setLoaderDetail('Opening local video...');
    }
  }, [activeVideo?.id, initialQuality]);

  const isTranscoding = streamMode !== 'direct' && canTranscode;

  // Bind Direct Play OR HLS (Safari Native + hls.js) / MP4 Transcode stream cleanly to <video>
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !activeVideo) return;

    clearStallTimer();
    playbackStartedRef.current = false;
    hlsRecoverCountRef.current = { network: 0, media: 0 };

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    const safePlay = () => {
      el.play().catch((err) => {
        if (err?.name === 'NotAllowedError' && !el.muted) {
          el.muted = true;
          setMuted(true);
          el.play().catch(() => {});
        }
      });
    };

    if (!isTranscoding) {
      hlsFallbackMp4Ref.current = false;
      setHlsTransportKind('direct');
      setLoaderPhase((prev) => (prev === 'probing' ? 'probing' : 'loading'));
      setLoaderDetail(
        seekOffsetSec > 0
          ? `Seeking to ${formatDuration(seekOffsetSec)}...`
          : 'Connecting Direct Play stream...'
      );
      el.src = activeVideo.streamUrl;
      safePlay();

      // Watchdog: if Direct Play hangs without rendering frames for >5.5s, fall back to Remux or 720p
      if (canTranscode && !autoFallbackAttempted && transcodingConfig?.autoTranscodeUnsupported !== false) {
        stallTimerRef.current = window.setTimeout(() => {
          if (playbackStartedRef.current) return;
          const v = videoRef.current;
          if (!v || v.readyState >= 3 || v.currentTime > 0.2) return;
          const resumeAt = Math.floor(v.currentTime || progressMap[activeVideo.id]?.positionSec || 0);
          const nextFallback = probeInfoRef.current?.remuxOnly ? 'remux' : '720p';
          setAutoFallbackAttempted(true);
          setPlaybackError(null);
          setLoaderPhase('loading');
          setLoaderDetail(
            nextFallback === 'remux'
              ? 'Direct Play stalled · Switching to Direct Stream Remux...'
              : 'Direct Play stalled · Switching to HLS 720p transcode...'
          );
          if (resumeAt > 5) setSeekOffsetSec(resumeAt);
          setStreamMode(nextFallback);
        }, 5500);
      }
      return () => clearStallTimer();
    }

    const hlsUrl = buildHlsTranscodeUrl(activeVideo, {
      quality: streamMode as Exclude<TranscodeQuality, 'direct'>,
      startTimeSec: seekOffsetSec,
      audioStreamIndex: selectedAudioStreamIdx ?? undefined,
    });
    const mp4Url = buildTranscodeUrl(activeVideo, {
      kind: 'video',
      quality: streamMode as Exclude<TranscodeQuality, 'direct'>,
      startTimeSec: seekOffsetSec,
      audioStreamIndex: selectedAudioStreamIdx ?? undefined,
    });

    setLoaderPhase('loading');
    setLoaderDetail(
      seekOffsetSec > 0
        ? `Seeking ${streamMode === 'remux' ? 'Remux' : streamMode} to ${formatDuration(seekOffsetSec)}...`
        : streamMode === 'remux'
        ? 'Remuxing stream via FFmpeg HLS...'
        : `Encoding ${streamMode} HLS segments...`
    );

    if (!hlsFallbackMp4Ref.current && el.canPlayType('application/vnd.apple.mpegurl')) {
      setHlsTransportKind('hls-native');
      el.src = hlsUrl;
      safePlay();
    } else if (!hlsFallbackMp4Ref.current && Hls.isSupported()) {
      setHlsTransportKind('hls-js');
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        manifestLoadingMaxRetry: 3,
        manifestLoadingRetryDelay: 700,
        fragLoadingMaxRetry: 4,
        fragLoadingRetryDelay: 600,
      });
      hlsRef.current = hls;
      hls.loadSource(hlsUrl);
      hls.attachMedia(el);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        setLoaderDetail('Playlist ready · Buffering first video segment...');
        safePlay();
      });
      hls.on(Hls.Events.FRAG_BUFFERED, () => {
        if (!playbackStartedRef.current) {
          setLoaderDetail('Segment buffered · Starting playback...');
        }
      });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && hlsRecoverCountRef.current.network < 1) {
          hlsRecoverCountRef.current.network += 1;
          setLoaderPhase('buffering');
          setLoaderDetail('Retrying HLS segment request...');
          hls.startLoad();
          return;
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && hlsRecoverCountRef.current.media < 1) {
          hlsRecoverCountRef.current.media += 1;
          setLoaderPhase('buffering');
          setLoaderDetail('Recovering HLS media buffer...');
          hls.recoverMediaError();
          return;
        }

        hls.destroy();
        hlsRef.current = null;
        if (!hlsFallbackMp4Ref.current) {
          hlsFallbackMp4Ref.current = true;
          setHlsTransportKind('fmp4');
          setLoaderPhase('loading');
          setLoaderDetail('Switching to fMP4 Direct Pipe transcode...');
          el.src = mp4Url;
          safePlay();
        } else if (streamMode === 'remux') {
          hlsFallbackMp4Ref.current = false;
          setAutoFallbackAttempted(true);
          setLoaderPhase('loading');
          setLoaderDetail('Remux incompatible · Escalating to 720p transcode...');
          setStreamMode('720p');
        } else {
          setLoaderPhase('error');
          setPlaybackError(
            'FFmpeg transcode failed. Run FFmpeg diagnostics in Admin Dashboard → Transcoding.'
          );
        }
      });
    } else {
      setHlsTransportKind('fmp4');
      el.src = mp4Url;
      safePlay();
    }

    return () => {
      clearStallTimer();
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [activeVideo?.id, activeVideo?.streamUrl, isTranscoding, streamMode, seekOffsetSec, selectedAudioStreamIdx, loaderRetryNonce]);

  // Apply incoming Watch Party SSE state changes to video element cleanly
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !watchPartyRoom || !activeVideo) return;
    if (!isWatchPartyRemoteRef?.current) return;
    if (Math.abs(el.currentTime - watchPartyRoom.positionSec) > 1.8) {
      el.currentTime = Math.max(0, watchPartyRoom.positionSec);
    }
    if (watchPartyRoom.paused && !el.paused) {
      el.pause();
    } else if (!watchPartyRoom.paused && el.paused) {
      el.play().catch(() => {});
    }
  }, [watchPartyRoom?.updatedAt, watchPartyRoom?.paused, watchPartyRoom?.positionSec]);

  // Restore position on direct play metadata load (also catches cached readyState >= 1)
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !activeVideo) return;

    const saved = progressMap[activeVideo.id];
    const handleLoaded = () => {
      if (
        !initialDirectResumeDoneRef.current &&
        streamMode === 'direct' &&
        saved &&
        saved.positionSec > 5 &&
        saved.positionSec < (el.duration || Infinity) - 10
      ) {
        initialDirectResumeDoneRef.current = true;
        el.currentTime = saved.positionSec;
      }
      el.playbackRate = playbackRate;
    };

    if (el.readyState >= 1) {
      handleLoaded();
    }
    el.addEventListener('loadedmetadata', handleLoaded);
    return () => el.removeEventListener('loadedmetadata', handleLoaded);
  }, [activeVideo?.id, streamMode, seekOffsetSec]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  // Fetch sprite sheet thumbnail cues once duration/probe is known
  useEffect(() => {
    if (!activeVideo || activeVideo.isLocal || !activeVideo.streamUrl.startsWith('/api/server/')) return;
    const dur = probeInfo?.durationSec || (activeVideo.runtimeMin ? activeVideo.runtimeMin * 60 : 1200);
    fetchThumbnailCues(activeVideo.id, dur).then((res) => {
      setThumbSpriteUrl(res.spriteUrl);
      setThumbCues(res.cues);
    });
  }, [activeVideo?.id, probeInfo?.durationSec]);

  // Auto-load primary subtitle cues when active track URL changes
  useEffect(() => {
    if (!activeVideo) {
      setPrimaryCues([]);
      return;
    }
    const trackUrl =
      localSubUrl ||
      (selectedEmbeddedSubIdx !== null
        ? buildEmbeddedSubtitleUrl(activeVideo, selectedEmbeddedSubIdx)
        : activeVideo.subtitleUrl);
    if (!trackUrl) {
      setPrimaryCues([]);
      return;
    }
    let cancelled = false;
    fetch(trackUrl)
      .then((r) => (r.ok ? r.text() : ''))
      .then((text) => {
        if (!cancelled && text) {
          setPrimaryCues(parseSubtitleCues(text));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeVideo?.id, activeVideo?.subtitleUrl, localSubUrl, selectedEmbeddedSubIdx]);

  // Up Next 10s binge countdown timer
  useEffect(() => {
    if (upNextCountdown === null) return;
    if (upNextCountdown <= 0) {
      setUpNextCountdown(null);
      if (nextEpisode) onSelectVideo(nextEpisode);
      return;
    }
    const timer = window.setTimeout(() => setUpNextCountdown((c) => (c !== null ? c - 1 : null)), 1000);
    return () => window.clearTimeout(timer);
  }, [upNextCountdown, nextEpisode, onSelectVideo]);

  useEffect(() => {
    if (watchPartyRoom) {
      setShowPartyPanel(true);
    }
  }, [watchPartyRoom?.roomId]);

  // Apply remote Watch Party play/pause/seek events
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !watchPartyRoom || !isWatchPartyRemoteRef?.current) return;
    if (Math.abs(el.currentTime - watchPartyRoom.positionSec) > 2.2) {
      el.currentTime = Math.max(0, watchPartyRoom.positionSec);
    }
    if (watchPartyRoom.paused && !el.paused) {
      el.pause();
    } else if (!watchPartyRoom.paused && el.paused) {
      el.play().catch(() => {});
    }
  }, [watchPartyRoom?.updatedAt, watchPartyRoom?.paused, watchPartyRoom?.positionSec, isWatchPartyRemoteRef]);

  // Theater Sleep Timer countdown
  useEffect(() => {
    if (sleepTimerMode === 'off' || sleepTimerMode === 'end') {
      setSleepRemainingSec(null);
      return;
    }
    setSleepRemainingSec(Number(sleepTimerMode) * 60);
    const id = window.setInterval(() => {
      setSleepRemainingSec((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          window.clearInterval(id);
          videoRef.current?.pause();
          setSleepTimerMode('off');
          setHotkeyToast('Sleep timer ended — paused playback');
          return null;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [sleepTimerMode]);

  useEffect(() => {
    if (!hotkeyToast) return;
    const t = window.setTimeout(() => setHotkeyToast(null), 2200);
    return () => window.clearTimeout(t);
  }, [hotkeyToast]);

  const theaterHotkeyActionsRef = useRef({
    skipIntroOrChapter: () => {},
    toggleSubtitles: () => {},
    cycleSpeed: (_delta: number) => {},
    stepSeek: (_deltaSec: number) => {},
  });

  useEffect(() => {
    if (!activeVideo) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.key === '?' || (e.key === '/' && e.shiftKey)) {
        e.preventDefault();
        setShowShortcutsHelp((v) => !v);
        return;
      }
      const el = videoRef.current;
      if (!el) return;
      if (e.key === 'Escape') {
        if (showShortcutsHelp) setShowShortcutsHelp(false);
        else if (showStatsHud) setShowStatsHud(false);
        else onSelectVideo(null);
      } else if (e.key === ' ' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (el.paused) el.play().catch(() => {});
        else el.pause();
      } else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'l') {
        e.preventDefault();
        theaterHotkeyActionsRef.current.stepSeek(skipStepSec);
      } else if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'j') {
        e.preventDefault();
        theaterHotkeyActionsRef.current.stepSeek(-skipStepSec);
      } else if (e.key.toLowerCase() === 'i') {
        e.preventDefault();
        setShowStatsHud((v) => {
          const next = !v;
          setHotkeyToast(next ? 'Playback Data On' : 'Playback Data Off');
          return next;
        });
      } else if (e.key === '[') {
        e.preventDefault();
        theaterHotkeyActionsRef.current.cycleSpeed(-0.25);
      } else if (e.key === ']') {
        e.preventDefault();
        theaterHotkeyActionsRef.current.cycleSpeed(0.25);
      } else if (e.key.toLowerCase() === 's') {
        e.preventDefault();
        theaterHotkeyActionsRef.current.skipIntroOrChapter();
      } else if (e.key.toLowerCase() === 'c') {
        e.preventDefault();
        theaterHotkeyActionsRef.current.toggleSubtitles();
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        el.requestFullscreen?.().catch(() => {});
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        el.muted = !el.muted;
        setMuted(el.muted);
        setHotkeyToast(el.muted ? 'Muted' : 'Unmuted');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeVideo, onSelectVideo, showShortcutsHelp, showStatsHud, skipStepSec]);

  const totalKnownDuration =
    probeInfo?.durationSec && probeInfo.durationSec > 0
      ? probeInfo.durationSec
      : Number.isFinite(videoRef.current?.duration) && (videoRef.current?.duration || 0) > 0
      ? videoRef.current!.duration
      : 0;

  const isTv = Boolean(activeVideo && (activeVideo.sourceLibrary === 'tv' || isTvEpisode(activeVideo)));
  const seriesKey = activeVideo && isTv ? getTvSeriesKey(activeVideo) : '';
  const savedSeriesIntro = seriesKey ? savedIntroMarkers[seriesKey] : undefined;

  // Determine Skip Intro window: embedded FFprobe chapter > saved series marker > default TV intro window
  // Keep this hook unconditionally above the early null return so React hook order never changes.
  const introWindow = useMemo(() => {
    if (!activeVideo || !isTv) return null;
    if (probeInfo?.introChapter) {
      return {
        startSec: Math.max(0, probeInfo.introChapter.startSec),
        endSec: probeInfo.introChapter.endSec,
        source: 'chapter' as const,
      };
    }
    if (savedSeriesIntro) {
      return {
        startSec: savedSeriesIntro.startSec,
        endSec: savedSeriesIntro.endSec,
        source: 'saved' as const,
      };
    }
    if (totalKnownDuration === 0 || totalKnownDuration > 180) {
      return {
        startSec: 2,
        endSec: 85,
        source: 'default' as const,
      };
    }
    return null;
  }, [activeVideo, isTv, probeInfo?.introChapter, savedSeriesIntro, totalKnownDuration]);

  if (!activeVideo) return null;

  const activeTrackUrl =
    localSubUrl ||
    (selectedEmbeddedSubIdx !== null
      ? buildEmbeddedSubtitleUrl(activeVideo, selectedEmbeddedSubIdx)
      : activeVideo.subtitleUrl);

  const customSubtitleOverlayActive = Boolean(
    subtitlesEnabled &&
      (subOffsetSec !== 0 || subFontSizePx !== 18 || subBgOpacity !== 0.75 || secondarySubUrl)
  );

  const showSkipIntro = Boolean(
    introWindow &&
      introDismissedForId !== activeVideo.id &&
      currentTimeSec >= introWindow.startSec &&
      currentTimeSec < introWindow.endSec - 1 &&
      (totalKnownDuration === 0 || introWindow.endSec < totalKnownDuration - 10)
  );

  const showSetIntroEnd = Boolean(
    isTv &&
      !probeInfo?.introChapter &&
      currentTimeSec >= 10 &&
      currentTimeSec <= 240 &&
      introDismissedForId !== activeVideo.id
  );

  const showNextEpisode = Boolean(
    nextEpisode &&
      ((probeInfo?.creditsChapter && currentTimeSec >= probeInfo.creditsChapter.startSec) ||
        (totalKnownDuration > 120 &&
          currentTimeSec > 30 &&
          totalKnownDuration - currentTimeSec <= 45))
  );

  const jumpToSeconds = (targetSec: number) => {
    const safeTarget =
      totalKnownDuration > 0 ? Math.min(totalKnownDuration - 2, Math.max(0, targetSec)) : targetSec;
    setCurrentTimeSec(safeTarget);
    if (!isTranscoding && videoRef.current) {
      videoRef.current.currentTime = safeTarget;
      videoRef.current.play().catch(() => {});
    } else {
      hlsFallbackMp4Ref.current = false;
      setSeekOffsetSec(Math.floor(safeTarget));
    }
  };

  const handleSkipIntro = () => {
    if (!introWindow) return;
    setIntroDismissedForId(activeVideo.id);
    jumpToSeconds(introWindow.endSec);
  };

  theaterHotkeyActionsRef.current = {
    skipIntroOrChapter: () => {
      if (showSkipIntro && introWindow) {
        handleSkipIntro();
        setHotkeyToast('Skipped Intro');
        return;
      }
      const activeCh = chapters.find(
        (c) =>
          (c.kind === 'intro' || c.kind === 'recap' || c.kind === 'credits') &&
          currentTimeSec >= c.startSec &&
          currentTimeSec < c.endSec - 1
      );
      if (activeCh) {
        jumpToSeconds(activeCh.endSec);
        setHotkeyToast(`Skipped ${activeCh.kind}`);
      }
    },
    toggleSubtitles: () => {
      setSubtitlesEnabled((prev) => {
        const next = !prev;
        setHotkeyToast(next ? 'Subtitles On' : 'Subtitles Off');
        return next;
      });
    },
    cycleSpeed: (delta: number) => {
      setPlaybackRate((prev) => {
        const next = Math.max(0.5, Math.min(2.5, Number((prev + delta).toFixed(2))));
        if (videoRef.current) videoRef.current.playbackRate = next;
        setHotkeyToast(`Speed ${next}x`);
        return next;
      });
    },
    stepSeek: (deltaSec: number) => {
      const target = Math.max(0, currentTimeSec + deltaSec);
      jumpToSeconds(target);
      setHotkeyToast(`${deltaSec >= 0 ? '+' : ''}${deltaSec}s`);
    },
  };

  const handleSaveIntroEndHere = () => {
    if (!seriesKey || currentTimeSec < 10) return;
    const marker: SavedSeriesIntro = {
      startSec: 2,
      endSec: Math.round(currentTimeSec),
    };
    const next = { ...savedIntroMarkers, [seriesKey]: marker };
    setSavedIntroMarkers(next);
    try {
      localStorage.setItem(TV_INTRO_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
    saveIntroMarker(seriesKey, marker.startSec, marker.endSec).catch(() => {});
    setIntroDismissedForId(activeVideo.id);
    setIntroSavedNotice(`Saved ${formatDuration(marker.endSec)} intro end for this series`);
    window.setTimeout(() => setIntroSavedNotice(null), 3500);
  };

  const handleResetIntroMarker = () => {
    if (!seriesKey) return;
    const next = { ...savedIntroMarkers };
    delete next[seriesKey];
    setSavedIntroMarkers(next);
    try {
      localStorage.setItem(TV_INTRO_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
    deleteIntroMarker(seriesKey).catch(() => {});
    setIntroSavedNotice('Cleared custom intro marker for this series');
    window.setTimeout(() => setIntroSavedNotice(null), 3500);
  };

  const handleTimeUpdate = () => {
    const el = videoRef.current;
    if (!el) return;
    if (el.currentTime > 0.2 || el.readyState >= 3) {
      playbackStartedRef.current = true;
      clearStallTimer();
      setLoaderPhase((prev) => (prev === 'ready' ? prev : 'ready'));
    }
    const absPos = isTranscoding ? seekOffsetSec + el.currentTime : el.currentTime;
    setCurrentTimeSec(absPos);

    // Enforce A-B loop playback
    if (loopA !== null && loopB !== null && loopB > loopA + 0.5 && absPos >= loopB) {
      jumpToSeconds(loopA);
      return;
    }

    const totalDur =
      probeInfo?.durationSec && probeInfo.durationSec > 0
        ? probeInfo.durationSec
        : Number.isFinite(el.duration) && el.duration > 0
        ? el.duration
        : 0;
    if (totalDur <= 0) return;

    // Auto-skip credits straight into next episode if enabled
    if (
      autoSkipCredits &&
      nextEpisode &&
      !upNextCancelled &&
      probeInfo?.creditsChapter &&
      absPos >= probeInfo.creditsChapter.startSec &&
      autoCreditsTriggeredForIdRef.current !== activeVideo.id
    ) {
      autoCreditsTriggeredForIdRef.current = activeVideo.id;
      setHotkeyToast(`Auto-Next: ${getCleanMediaTitle(nextEpisode)}`);
      onSelectVideo(nextEpisode);
      return;
    }

    // Trigger 10s Up Next countdown near end of TV episode
    if (
      nextEpisode &&
      !upNextCancelled &&
      upNextCountdown === null &&
      totalDur > 60 &&
      totalDur - absPos <= 12
    ) {
      setUpNextCountdown(10);
    }

    const nowMs = Date.now();
    if (
      lastProgressSavedItemIdRef.current !== activeVideo.id ||
      nowMs - lastProgressSavedAtRef.current >= 3000
    ) {
      lastProgressSavedAtRef.current = nowMs;
      lastProgressSavedItemIdRef.current = activeVideo.id;
      onSaveProgress({
        itemId: activeVideo.id,
        kind: 'cinema',
        title: getCleanMediaTitle(activeVideo),
        subtitle: activeVideo.seriesName || activeVideo.artist || '',
        artworkUrl: activeVideo.thumbUrl || activeVideo.artworkUrl,
        positionSec: absPos,
        durationSec: totalDur,
        updatedAt: nowMs,
      });
    }
  };

  const handleVideoError = () => {
    clearStallTimer();
    if (!isTranscoding && canTranscode && !autoFallbackAttempted) {
      const nextMode = probeInfoRef.current?.remuxOnly ? 'remux' : '720p';
      setAutoFallbackAttempted(true);
      setPlaybackError(null);
      setLoaderPhase('loading');
      setLoaderDetail(
        nextMode === 'remux'
          ? 'Direct Play unsupported · Switching to Direct Stream Remux...'
          : 'Direct Play unsupported · Switching to HLS 720p transcode...'
      );
      setStreamMode(nextMode);
      return;
    }
    if (isTranscoding && !hlsFallbackMp4Ref.current && videoRef.current) {
      hlsFallbackMp4Ref.current = true;
      setHlsTransportKind('fmp4');
      setPlaybackError(null);
      setLoaderPhase('loading');
      setLoaderDetail('Retrying stream via fMP4 Direct Pipe...');
      videoRef.current.src = buildTranscodeUrl(activeVideo, {
        kind: 'video',
        quality: streamMode as Exclude<TranscodeQuality, 'direct'>,
        startTimeSec: seekOffsetSec,
        audioStreamIndex: selectedAudioStreamIdx ?? undefined,
      });
      videoRef.current.play().catch(() => {});
      return;
    }
    if (streamMode === 'remux' && canTranscode) {
      hlsFallbackMp4Ref.current = false;
      setPlaybackError(null);
      setAutoFallbackAttempted(true);
      setLoaderPhase('loading');
      setLoaderDetail('Remux failed · Escalating to HLS 720p transcode...');
      setStreamMode('720p');
      return;
    }
    setLoaderPhase('error');
    setPlaybackError(
      isTranscoding
        ? 'FFmpeg transcode failed. Verify FFmpeg & hardware acceleration in Admin Dashboard → Transcoding.'
        : 'Browser could not decode this video format directly. Switch Stream Profile to Direct Stream Remux or Transcode 720p.'
    );
  };

  const loadSubtitleUrlForOverlay = async (url: string, target: 'primary' | 'secondary') => {
    try {
      const r = await fetch(url);
      if (!r.ok) return;
      const text = await r.text();
      if (target === 'primary') setRawSubtitleText(text);
      const cues = parseSubtitleCues(text);
      if (target === 'primary') setPrimaryCues(cues);
      else setSecondaryCues(cues);
    } catch {
      // fallback silently
    }
  };

  const handleAttachSubtitle = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const objUrl = URL.createObjectURL(file);
    setSelectedEmbeddedSubIdx(null);
    setLocalSubUrl(objUrl);
    setSubtitlesEnabled(true);
    void loadSubtitleUrlForOverlay(objUrl, 'primary');
  };

  const handleAttachSecondarySubtitle = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const objUrl = URL.createObjectURL(file);
    setSecondarySubUrl(objUrl);
    setSubtitlesEnabled(true);
    void loadSubtitleUrlForOverlay(objUrl, 'secondary');
  };

  const handleVideoSurfaceTap = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, a, select, input')) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = e.clientX - rect.left;
    const side: 'back' | 'fwd' = relX < rect.width / 2 ? 'back' : 'fwd';
    const now = Date.now();
    if (now - lastTapRef.current.ts < 320 && lastTapRef.current.side === side) {
      lastTapRef.current.ts = 0;
      const target = Math.max(0, currentTimeSec + (side === 'back' ? -skipStepSec : skipStepSec));
      jumpToSeconds(target);
      setTouchSeekFlash(side);
      window.setTimeout(() => setTouchSeekFlash(null), 650);
    } else {
      lastTapRef.current = { ts: now, side };
    }
  };

  const handleSaveBookmarkHere = async () => {
    if (!activeVideo) return;
    const label = bookmarkLabel.trim() || `Moment @ ${formatDuration(currentTimeSec)}`;
    const list = await createBookmark({
      mediaId: activeVideo.id,
      profileId: activeProfileId,
      positionSec: currentTimeSec,
      label,
    });
    setBookmarks(list);
    setBookmarkLabel('');
  };

  const handleSearchSubtitles = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subSearchQuery.trim()) return;
    setSearchingSubs(true);
    setSubStatusMsg(null);
    try {
      const results = await searchRemoteSubtitles(subSearchQuery.trim(), 'en');
      setSubResults(results);
      if (results.length === 0) {
        setSubStatusMsg('No remote subtitles found. Add an OpenSubtitles API key in Admin → Plugins or attach a local .srt/.vtt file.');
      }
    } catch (err) {
      setSubStatusMsg(err instanceof Error ? err.message : 'Subtitle search failed.');
    } finally {
      setSearchingSubs(false);
    }
  };

  const handleDownloadSubtitle = async (sub: RemoteSubtitleResult) => {
    setSubStatusMsg('Downloading subtitle sidecar...');
    try {
      const res = await downloadSubtitleToMedia({
        mediaId: activeVideo.id,
        downloadUrl: sub.downloadUrl,
        format: sub.format,
        language: sub.language,
      });
      setSelectedEmbeddedSubIdx(null);
      setLocalSubUrl(`${res.subtitleUrl}&t=${Date.now()}`);
      setSubtitlesEnabled(true);
      onMetadataUpdated?.(activeVideo.id, { subtitleUrl: res.subtitleUrl });
      setSubStatusMsg(`Saved & activated: ${sub.title}`);
    } catch (err) {
      setSubStatusMsg(err instanceof Error ? err.message : 'Failed downloading subtitle.');
    }
  };

  const handleScanLanCastDevices = async () => {
    setScanningCast(true);
    setCastError(null);
    try {
      const devices = await fetchCastDevices();
      setCastDevices(devices);
      if (devices.length === 0) {
        setCastError('No UPnP / DLNA renderers responded on LAN. Ensure TV & OmniGrid share the same subnet.');
      }
    } catch (err) {
      setCastError(err instanceof Error ? err.message : 'LAN Smart TV scan failed.');
    } finally {
      setScanningCast(false);
    }
  };

  const handleCastToLanDevice = async (dev: CastDeviceInfo) => {
    setCastingDeviceId(dev.id);
    setCastError(null);
    try {
      const res = await castToLanDevice(dev.id, activeVideo.id, activeVideo.title);
      setCastNotice(`Casting "${activeVideo.title}" to ${res.deviceName} over LAN DLNA.`);
      setShowCastDrawer(false);
    } catch (err) {
      setCastError(err instanceof Error ? err.message : `Failed to cast to ${dev.name}`);
    } finally {
      setCastingDeviceId(null);
    }
  };

  const handleCastTrigger = () => {
    const el = videoRef.current as (HTMLVideoElement & {
      webkitShowPlaybackTargetPicker?: () => void;
      remote?: { prompt?: () => Promise<void> };
    }) | null;
    if (el?.webkitShowPlaybackTargetPicker) {
      el.webkitShowPlaybackTargetPicker();
      return;
    }
    if (el?.remote?.prompt) {
      el.remote.prompt().catch(() => {
        setCastNotice('Use your browser Cast / AirPlay menu to send this video to a TV.');
      });
      return;
    }
    setCastNotice('Open Chrome Cast or Safari AirPlay icon to cast this stream to your TV.');
  };

  const handleIdentifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifyQuery.trim()) return;
    setIdentifying(true);
    setIdentifyMsg(null);
    try {
      const res = await identifyMetadata({
        kind: activeVideo.kind,
        sourceLibrary: activeVideo.sourceLibrary,
        title: activeVideo.title,
        year: identifyYear.trim() || activeVideo.year,
        relativePath: activeVideo.relativePath,
        searchQuery: identifyQuery.trim(),
      });
      if (res.record) {
        const ts = Date.now();
        const isServer = activeVideo.streamUrl.startsWith('/api/server/');
        onMetadataUpdated?.(activeVideo.id, {
          title: res.record.title || activeVideo.title,
          year: res.record.year || activeVideo.year,
          description: res.record.overview || activeVideo.description,
          tagline: res.record.tagline || activeVideo.tagline,
          runtimeMin: res.record.runtimeMin || activeVideo.runtimeMin,
          cast: res.record.cast || activeVideo.cast,
          genres: res.record.genres || activeVideo.genres,
          rating: res.record.rating || activeVideo.rating,
          artworkUrl: isServer
            ? `/api/server/artwork?id=${encodeURIComponent(activeVideo.id)}&t=${ts}`
            : res.record.posterUrl || activeVideo.artworkUrl,
          backdropUrl: isServer
            ? `/api/server/artwork?id=${encodeURIComponent(activeVideo.id)}&variant=backdrop&t=${ts}`
            : res.record.backdropUrl || activeVideo.backdropUrl,
          logoUrl: isServer
            ? `/api/server/artwork?id=${encodeURIComponent(activeVideo.id)}&variant=logo&t=${ts}`
            : res.record.logoUrl || activeVideo.logoUrl,
        });
        setIdentifyMsg(`Matched via ${res.record.provider || 'Metadata Provider'}.`);
        setShowIdentify(false);
      } else {
        setIdentifyMsg('No match found. Try a shorter movie or show title.');
      }
    } catch (err) {
      setIdentifyMsg(err instanceof Error ? err.message : 'Identify failed.');
    } finally {
      setIdentifying(false);
    }
  };

  const streamLabel = !isTranscoding
    ? 'Direct Play'
    : streamMode === 'remux'
    ? 'Direct Stream Remux (Copy Video + AAC)'
    : `HLS Transcoding ${streamMode}`;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#05070B]/98 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label={`Playing ${getCleanMediaTitle(activeVideo)}`}
    >
      {/* Top Player Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#1E293B] px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2.5 sm:px-5 sm:pb-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2.5">
            <p className="truncate font-display text-sm font-semibold text-[#F1F5F9] sm:text-base">
              {getCleanMediaTitle(activeVideo)}
            </p>
            {activeVideo.year && (
              <span className="font-mono-data shrink-0 text-xs text-[#94A3B8]">
                ({activeVideo.year})
              </span>
            )}
            {activeVideo.rating && (
              <span className="font-mono-data shrink-0 text-xs text-amber-400">
                ★ {activeVideo.rating}
              </span>
            )}
          </div>
          <p className="font-mono-data truncate text-xs text-[#94A3B8]">
            {streamLabel}
            {probeInfo?.videoCodec ? ` · ${probeInfo.videoCodec.toUpperCase()}` : ''}
            {probeInfo?.pixelFormat ? ` (${probeInfo.pixelFormat})` : ''}
            {probeInfo?.audioCodec ? ` / ${probeInfo.audioCodec.toUpperCase()}` : ''}
            {` · ${formatBytes(activeVideo.sizeBytes)}`}
          </p>
        </div>

        <div className="flex max-w-full items-center gap-2 overflow-x-auto no-scrollbar shrink-0 sm:flex-wrap">
          {canTranscode && (
            <div className="flex items-center gap-1.5">
              <Cpu size={14} className={isTranscoding ? 'text-[#38BDF8]' : 'text-[#94A3B8]'} />
              <select
                aria-label="Stream Quality"
                value={streamMode}
                onChange={(e) => {
                  const next = e.target.value as TranscodeQuality;
                  userSelectedModeRef.current = true;
                  const currentElPos = videoRef.current?.currentTime || 0;
                  const currentAbs = isTranscoding ? seekOffsetSec + currentElPos : currentElPos;
                  hlsFallbackMp4Ref.current = false;
                  setPlaybackError(null);
                  setLoaderPhase('loading');
                  setLoaderDetail(
                    next === 'direct'
                      ? 'Switching to Direct Play...'
                      : next === 'remux'
                      ? 'Switching to Direct Stream Remux...'
                      : `Switching to HLS ${next} transcode...`
                  );
                  if (next !== 'direct') {
                    setSeekOffsetSec(Math.floor(currentAbs));
                  } else {
                    setSeekOffsetSec(0);
                  }
                  setStreamMode(next);
                }}
                className="h-8 rounded-lg border border-[#1E293B] bg-[#111622] px-2 font-mono-data text-xs text-[#F1F5F9]"
              >
                <option value="direct">Auto (Direct Play)</option>
                <option value="remux">Direct Stream Remux (Copy Video + AAC)</option>
                <option value="1080p">Transcode 1080p (HLS)</option>
                <option value="720p">Transcode 720p (HLS)</option>
                <option value="480p">Transcode 480p (HLS)</option>
                <option value="360p">Transcode 360p (Data Saver · HLS)</option>
                <option value="original">Original Transcode (HLS)</option>
              </select>
            </div>
          )}

          {/* Multi-Audio Track Picker */}
          {canTranscode && probeInfo?.audioTracks && probeInfo.audioTracks.length > 1 && (
            <div className="flex items-center gap-1.5">
              <Languages size={14} className="text-[#94A3B8]" />
              <select
                aria-label="Audio Track"
                value={selectedAudioStreamIdx ?? ''}
                onChange={(e) => {
                  const val = e.target.value === '' ? null : Number(e.target.value);
                  setSelectedAudioStreamIdx(val);
                  if (val !== null && streamMode === 'direct') {
                    const currentElPos = videoRef.current?.currentTime || 0;
                    if (currentElPos > 2) setSeekOffsetSec(Math.floor(currentElPos));
                    setStreamMode('remux');
                  }
                }}
                className="h-8 rounded-lg border border-[#1E293B] bg-[#111622] px-2 font-mono-data text-xs text-[#F1F5F9]"
              >
                <option value="">Audio: Default</option>
                {probeInfo.audioTracks.map((tr) => (
                  <option key={tr.streamIndex} value={tr.streamIndex}>
                    {tr.language.toUpperCase()} {tr.title ? `· ${tr.title}` : ''} ({tr.codec})
                  </option>
                ))}
              </select>
            </div>
          )}

          {!activeVideo.isLocal && (
            <button
              type="button"
              onClick={() => setShowIdentify((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D] whitespace-nowrap shrink-0"
            >
              <Search size={13} />
              Identify
            </button>
          )}

          <input
            ref={subInputRef}
            type="file"
            accept=".vtt,.srt"
            onChange={handleAttachSubtitle}
            className="hidden"
          />
          <input
            ref={secondarySubInputRef}
            type="file"
            accept=".vtt,.srt"
            onChange={handleAttachSecondarySubtitle}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => {
              setShowSubDrawer((v) => !v);
              if (activeTrackUrl && primaryCues.length === 0) {
                void loadSubtitleUrlForOverlay(activeTrackUrl, 'primary');
              }
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
              showSubDrawer
                ? 'border-[#2563EB] bg-[#2563EB]/20 text-white'
                : 'border-[#1E293B] bg-[#111622] text-[#F1F5F9] hover:bg-[#161D2D]'
            }`}
          >
            <Captions size={14} />
            Subtitles
          </button>

          <button
            type="button"
            onClick={() => setShowProToolsBar((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
              showProToolsBar || loopB !== null || bookmarks.length > 0
                ? 'border-cyan-500/40 bg-cyan-950/30 text-cyan-300'
                : 'border-[#1E293B] bg-[#111622] text-[#F1F5F9] hover:bg-[#161D2D]'
            }`}
          >
            <Sliders size={13} />
            Tools & Bookmarks
          </button>

          {activeTrackUrl && (
            <button
              type="button"
              onClick={() => setSubtitlesEnabled((s) => !s)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                subtitlesEnabled
                  ? 'border-[#2563EB] bg-[#2563EB]/20 text-[#F1F5F9]'
                  : 'border-[#1E293B] bg-[#111622] text-[#94A3B8]'
              }`}
            >
              CC {subtitlesEnabled ? 'On' : 'Off'}
            </button>
          )}

          {onStartWatchParty && (
            <button
              type="button"
              onClick={() => setShowPartyPanel((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                watchPartyRoom
                  ? 'border-emerald-500/40 bg-emerald-950/30 text-emerald-300'
                  : 'border-[#1E293B] bg-[#111622] text-[#F1F5F9] hover:bg-[#161D2D]'
              }`}
            >
              <Users size={13} />
              {watchPartyRoom
                ? `Party ${watchPartyRoom.roomId} (${watchPartyRoom.participants.length})`
                : 'Watch Party'}
            </button>
          )}

          <select
            aria-label="Playback Speed"
            value={playbackRate}
            onChange={(e) => setPlaybackRate(Number(e.target.value))}
            className="h-8 rounded-lg border border-[#1E293B] bg-[#111622] px-2 font-mono-data text-xs text-[#F1F5F9]"
          >
            <option value={0.75}>0.75x</option>
            <option value={1}>1.0x</option>
            <option value={1.25}>1.25x</option>
            <option value={1.5}>1.5x</option>
            <option value={2}>2.0x</option>
          </select>

          <button
            type="button"
            onClick={() => {
              const el = videoRef.current;
              if (el) {
                el.muted = !el.muted;
                setMuted(el.muted);
              }
            }}
            aria-label={muted ? 'Unmute' : 'Mute'}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-[#F1F5F9]"
          >
            {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
          </button>

          <button
            type="button"
            onClick={() => {
              const next = !showCastDrawer;
              setShowCastDrawer(next);
              if (next && castDevices.length === 0) {
                void handleScanLanCastDevices();
              }
            }}
            aria-label="Cast to TV or AirPlay"
            title="Cast to LAN Smart TV or AirPlay"
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap shrink-0 ${
              showCastDrawer
                ? 'border-[#38BDF8] bg-[#38BDF8]/20 text-[#38BDF8]'
                : 'border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-[#F1F5F9]'
            }`}
          >
            <Cast size={14} />
            <span className="hidden sm:inline">Cast</span>
          </button>

          {!activeVideo.isLocal && activeVideo.streamUrl.startsWith('/api/server/') && (
            <button
              type="button"
              onClick={() => {
                const start = loopA !== null ? Math.floor(loopA) : Math.max(0, Math.floor(currentTimeSec));
                const end =
                  loopB !== null && loopB > start
                    ? Math.ceil(loopB)
                    : Math.min(totalKnownDuration || start + 15, start + 15);
                setClipStartSec(start);
                setClipEndSec(Math.max(start + 1, end));
                setClipResult(null);
                setClipError(null);
                setShowClipExporter((v) => !v);
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                showClipExporter
                  ? 'border-[#EC4899] bg-[#EC4899]/20 text-pink-200'
                  : 'border-[#1E293B] bg-[#111622] text-[#F1F5F9] hover:bg-[#161D2D]'
              }`}
            >
              <Scissors size={13} />
              Clip / GIF
            </button>
          )}

          <button
            type="button"
            onClick={() => setLocalBiasGlow((v) => !v)}
            title="Cinema Ambient Bias Lighting"
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
              localBiasGlow
                ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-[#38BDF8]'
                : 'border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white'
            }`}
          >
            <Sparkles size={13} />
            Glow
          </button>

          {onListenAudioOnly && (
            <button
              type="button"
              onClick={() => onListenAudioOnly(activeVideo, currentTimeSec)}
              title="Listen Audio-Only in background dock"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#06B6D4] hover:text-white whitespace-nowrap shrink-0"
            >
              <Headphones size={13} />
              Audio Only
            </button>
          )}

          {onMinimizeToMiniPlayer && (
            <button
              type="button"
              onClick={() => onMinimizeToMiniPlayer(activeVideo, currentTimeSec)}
              aria-label="Minimize to Floating Mini-Player"
              title="Float Mini-Player"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-[#F1F5F9]"
            >
              <Minimize2 size={15} />
            </button>
          )}

          {isTv && nextEpisode && (
            <button
              type="button"
              onClick={() => {
                setAutoSkipCredits((v) => {
                  const next = !v;
                  setHotkeyToast(next ? 'Auto-Skip Credits On' : 'Auto-Skip Credits Off');
                  return next;
                });
              }}
              title="Automatically jump to next episode when end credits begin"
              className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                autoSkipCredits
                  ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-200'
                  : 'border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              <FastForward size={13} />
              <span className="hidden md:inline">Auto-Next</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              const video = videoRef.current;
              if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
                setHotkeyToast('Frame not ready');
                return;
              }
              try {
                const canvas = document.createElement('canvas');
                canvas.width = video.videoWidth;
                canvas.height = video.videoHeight;
                const ctx = canvas.getContext('2d');
                if (!ctx) throw new Error('Canvas unavailable');
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                const dataUrl = canvas.toDataURL('image/png');
                const a = document.createElement('a');
                const base = getCleanMediaTitle(activeVideo)
                  .replace(/[^\w.-]+/g, '_')
                  .slice(0, 48);
                a.href = dataUrl;
                a.download = `${base}_${Math.floor(currentTimeSec)}s.png`;
                document.body.appendChild(a);
                a.click();
                a.remove();
                setHotkeyToast('Saved Frame PNG');
              } catch {
                setHotkeyToast('Use Clip/GIF → PNG for cross-origin streams');
              }
            }}
            aria-label="Capture Video Frame PNG"
            title="Capture Instant Frame PNG"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-[#F1F5F9]"
          >
            <Camera size={15} />
          </button>

          <button
            type="button"
            onClick={() => videoRef.current?.requestPictureInPicture?.().catch(() => {})}
            aria-label="Browser Picture in Picture"
            title="Native Browser PiP"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-[#F1F5F9]"
          >
            <PictureInPicture2 size={15} />
          </button>

          <button
            type="button"
            onClick={() => videoRef.current?.requestFullscreen?.().catch(() => {})}
            aria-label="Fullscreen"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-[#F1F5F9]"
          >
            <Maximize2 size={15} />
          </button>

          {activeVideo.downloadUrl && (
            <a
              href={activeVideo.downloadUrl}
              download={activeVideo.filename}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-[#F1F5F9]"
              aria-label="Download Video"
            >
              <Download size={15} />
            </a>
          )}

          <div className="flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] px-2 h-8">
            <Clock size={13} className={sleepTimerMode !== 'off' ? 'text-amber-400' : 'text-[#94A3B8]'} />
            <select
              aria-label="Video Sleep Timer"
              value={sleepTimerMode}
              onChange={(e) =>
                setSleepTimerMode(e.target.value as 'off' | '15' | '30' | '45' | '60' | 'end')
              }
              className="bg-transparent font-mono-data text-xs text-[#F1F5F9] focus:outline-none"
            >
              <option value="off" className="bg-[#0A0D14]">
                Sleep: Off
              </option>
              <option value="15" className="bg-[#0A0D14]">
                15m{sleepTimerMode === '15' && sleepRemainingSec !== null ? ` (${formatDuration(sleepRemainingSec)})` : ''}
              </option>
              <option value="30" className="bg-[#0A0D14]">
                30m{sleepTimerMode === '30' && sleepRemainingSec !== null ? ` (${formatDuration(sleepRemainingSec)})` : ''}
              </option>
              <option value="45" className="bg-[#0A0D14]">
                45m{sleepTimerMode === '45' && sleepRemainingSec !== null ? ` (${formatDuration(sleepRemainingSec)})` : ''}
              </option>
              <option value="60" className="bg-[#0A0D14]">
                60m{sleepTimerMode === '60' && sleepRemainingSec !== null ? ` (${formatDuration(sleepRemainingSec)})` : ''}
              </option>
              <option value="end" className="bg-[#0A0D14]">
                End of Video
              </option>
            </select>
          </div>

          <button
            type="button"
            onClick={() => setShowStatsHud((v) => !v)}
            aria-label="Playback Data Stats"
            title="Playback Data / Stats for Nerds (I)"
            className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium whitespace-nowrap shrink-0 ${
              showStatsHud
                ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-[#38BDF8]'
                : 'border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-[#F1F5F9]'
            }`}
          >
            <Activity size={13} />
            <span className="hidden xl:inline">Stats</span>
          </button>

          <button
            type="button"
            onClick={() => setShowShortcutsHelp((v) => !v)}
            aria-label="Keyboard Shortcuts"
            title="Keyboard Shortcuts (?)"
            className={`flex h-8 w-8 items-center justify-center rounded-lg border ${
              showShortcutsHelp
                ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-[#38BDF8]'
                : 'border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-[#F1F5F9]'
            }`}
          >
            <HelpCircle size={15} />
          </button>

          <button
            type="button"
            onClick={() => onSelectVideo(null)}
            aria-label="Close Theater Player"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {/* Subtitles Picker & Remote Downloader Drawer */}
      {showSubDrawer && (
        <div className="border-b border-[#1E293B] bg-[#0B0F18] px-5 py-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-[#F1F5F9]">Subtitles:</span>
              {probeInfo?.subtitleTracks?.filter((s) => s.textBased).map((sub) => (
                <button
                  key={sub.streamIndex}
                  type="button"
                  onClick={() => {
                    setLocalSubUrl(null);
                    setSelectedEmbeddedSubIdx(sub.streamIndex);
                    setSubtitlesEnabled(true);
                  }}
                  className={`rounded-lg border px-2.5 py-1 text-xs ${
                    selectedEmbeddedSubIdx === sub.streamIndex
                      ? 'border-[#2563EB] bg-[#2563EB]/20 text-white'
                      : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1]'
                  }`}
                >
                  Embedded: {sub.language.toUpperCase()} {sub.title ? `· ${sub.title}` : ''}
                </button>
              ))}
              <button
                type="button"
                onClick={() => subInputRef.current?.click()}
                className="rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 py-1 text-xs text-[#CBD5E1] hover:text-white"
              >
                Attach Local .srt / .vtt
              </button>
              <button
                type="button"
                onClick={() => secondarySubInputRef.current?.click()}
                className="rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 py-1 text-xs text-cyan-300 hover:border-cyan-500/40"
              >
                + Dual Subtitle Track
              </button>
            </div>

            {!activeVideo.isLocal && (
              <form onSubmit={handleSearchSubtitles} className="flex items-center gap-2">
                <input
                  type="text"
                  value={subSearchQuery}
                  onChange={(e) => setSubSearchQuery(e.target.value)}
                  placeholder="Search OpenSubtitles..."
                  className="h-8 w-52 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs text-[#F1F5F9]"
                />
                <button
                  type="submit"
                  disabled={searchingSubs}
                  className="h-8 rounded-lg bg-[#2563EB] px-3 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                >
                  {searchingSubs ? 'Searching...' : 'Search Online'}
                </button>
              </form>
            )}
          </div>

          {/* Subtitle Timing Sync & Caption Style Controls */}
          <div className="flex flex-wrap items-center gap-4 border-t border-[#1E293B] pt-2.5 text-xs">
            <div className="flex items-center gap-1.5">
              <span className="text-[#94A3B8]">Timing Sync:</span>
              <button
                type="button"
                onClick={() => {
                  if (activeTrackUrl && primaryCues.length === 0) {
                    void loadSubtitleUrlForOverlay(activeTrackUrl, 'primary');
                  }
                  setSubOffsetSec((v) => Number((v - 0.5).toFixed(1)));
                }}
                className="rounded border border-[#1E293B] bg-[#111622] px-2 py-0.5 font-mono-data text-[#F1F5F9]"
              >
                -0.5s
              </button>
              <span className="font-mono-data w-12 text-center text-cyan-300">
                {subOffsetSec >= 0 ? `+${subOffsetSec.toFixed(1)}s` : `${subOffsetSec.toFixed(1)}s`}
              </span>
              <button
                type="button"
                onClick={() => {
                  if (activeTrackUrl && primaryCues.length === 0) {
                    void loadSubtitleUrlForOverlay(activeTrackUrl, 'primary');
                  }
                  setSubOffsetSec((v) => Number((v + 0.5).toFixed(1)));
                }}
                className="rounded border border-[#1E293B] bg-[#111622] px-2 py-0.5 font-mono-data text-[#F1F5F9]"
              >
                +0.5s
              </button>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[#94A3B8]">Size:</span>
              <select
                value={subFontSizePx}
                onChange={(e) => {
                  if (activeTrackUrl && primaryCues.length === 0) {
                    void loadSubtitleUrlForOverlay(activeTrackUrl, 'primary');
                  }
                  setSubFontSizePx(Number(e.target.value));
                }}
                className="rounded border border-[#1E293B] bg-[#111622] px-2 py-0.5 text-xs text-[#F1F5F9]"
              >
                <option value={14}>Small</option>
                <option value={18}>Medium</option>
                <option value={22}>Large</option>
                <option value={28}>XL</option>
              </select>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[#94A3B8]">Backdrop:</span>
              <input
                type="range"
                min={0}
                max={0.95}
                step={0.05}
                value={subBgOpacity}
                onChange={(e) => {
                  if (activeTrackUrl && primaryCues.length === 0) {
                    void loadSubtitleUrlForOverlay(activeTrackUrl, 'primary');
                  }
                  setSubBgOpacity(Number(e.target.value));
                }}
                className="w-20 accent-[#2563EB]"
              />
            </div>

            {!activeVideo.isLocal && (rawSubtitleText || primaryCues.length > 0) && (
              <div className="flex items-center gap-1.5">
                {(['vtt', 'srt'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    disabled={savingSidecar}
                    onClick={async () => {
                      setSavingSidecar(true);
                      try {
                        const raw =
                          rawSubtitleText ||
                          primaryCues
                            .map((c, idx) => `${idx + 1}\n00:00:00,000 --> 00:00:05,000\n${c.text}`)
                            .join('\n\n');
                        const res = await saveSubtitleSidecar({
                          mediaId: activeVideo.id,
                          rawText: raw,
                          format: fmt,
                          offsetSec: subOffsetSec,
                          lang: 'en',
                        });
                        setSubStatusMsg(`Saved converted .${fmt} sidecar (${res.cueCount} cues) next to video!`);
                      } catch (err) {
                        setSubStatusMsg(err instanceof Error ? err.message : 'Sidecar export failed.');
                      } finally {
                        setSavingSidecar(false);
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded border border-[#1E293B] bg-[#111622] px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:border-emerald-400 disabled:opacity-50"
                  >
                    <Save size={11} />
                    Save .{fmt.toUpperCase()} Sidecar
                  </button>
                ))}
              </div>
            )}
          </div>

          {subStatusMsg && <p className="text-xs text-[#38BDF8]">{subStatusMsg}</p>}
          {subResults.length > 0 && (
            <div className="grid max-h-40 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
              {subResults.map((sub) => (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => handleDownloadSubtitle(sub)}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-left text-xs hover:border-[#2563EB]"
                >
                  <span className="truncate text-[#F1F5F9]">{sub.title}</span>
                  <span className="font-mono-data shrink-0 text-[10px] text-[#38BDF8]">
                    {sub.language.toUpperCase()} · {sub.format}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Pro Playback Tools: Bookmarks, A-B Loop, Chapters, Video Picture Filters */}
      {showProToolsBar && (
        <div className="border-b border-[#1E293B] bg-[#0B0F18] px-5 py-3 space-y-3 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            {/* A-B Section Loop */}
            <div className="flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 py-1.5">
              <Repeat size={13} className="text-cyan-400" />
              <span className="text-[#94A3B8]">A-B Loop:</span>
              <button
                type="button"
                onClick={() => setLoopA(currentTimeSec)}
                className="rounded bg-[#1E293B] px-2 py-0.5 font-mono-data text-[#F1F5F9] hover:bg-[#2563EB]"
              >
                {loopA !== null ? `A: ${formatDuration(loopA)}` : 'Set A'}
              </button>
              <button
                type="button"
                onClick={() => setLoopB(currentTimeSec)}
                className="rounded bg-[#1E293B] px-2 py-0.5 font-mono-data text-[#F1F5F9] hover:bg-[#2563EB]"
              >
                {loopB !== null ? `B: ${formatDuration(loopB)}` : 'Set B'}
              </button>
              {(loopA !== null || loopB !== null) && (
                <button
                  type="button"
                  onClick={() => {
                    setLoopA(null);
                    setLoopB(null);
                  }}
                  className="text-rose-400 hover:underline"
                >
                  Clear
                </button>
              )}
            </div>

            {/* Bookmark Saver */}
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={bookmarkLabel}
                onChange={(e) => setBookmarkLabel(e.target.value)}
                placeholder={`Bookmark @ ${formatDuration(currentTimeSec)}`}
                className="h-8 w-44 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs text-[#F1F5F9]"
              />
              <button
                type="button"
                onClick={handleSaveBookmarkHere}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 font-medium text-white hover:bg-[#3B82F6]"
              >
                <Bookmark size={12} /> Save Moment
              </button>
            </div>

            {/* Video Picture Filters */}
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5">
              <span className="text-[#94A3B8]">Brightness</span>
              <input
                type="range"
                min={0.5}
                max={1.6}
                step={0.05}
                value={brightness}
                onChange={(e) => setBrightness(Number(e.target.value))}
                className="w-16 accent-cyan-400"
              />
              <span className="text-[#94A3B8]">Contrast</span>
              <input
                type="range"
                min={0.6}
                max={1.6}
                step={0.05}
                value={contrast}
                onChange={(e) => setContrast(Number(e.target.value))}
                className="w-16 accent-cyan-400"
              />
              <span className="text-[#94A3B8]">Color</span>
              <input
                type="range"
                min={0.5}
                max={1.8}
                step={0.05}
                value={saturate}
                onChange={(e) => setSaturate(Number(e.target.value))}
                className="w-16 accent-cyan-400"
              />
              <span className="text-[#94A3B8]">Warmth</span>
              <input
                type="range"
                min={0}
                max={0.45}
                step={0.05}
                value={warmNight}
                onChange={(e) => setWarmNight(Number(e.target.value))}
                className="w-14 accent-amber-400"
              />
              <button
                type="button"
                onClick={() => {
                  setBrightness(1);
                  setContrast(1);
                  setSaturate(1);
                  setWarmNight(0);
                }}
                className="text-[11px] text-[#94A3B8] hover:text-white"
              >
                Reset
              </button>
            </div>

            {/* Dialogue Audio Boost Preamp */}
            <div className="flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 py-1.5">
              <Volume2 size={13} className="text-emerald-400" />
              <span className="text-[#94A3B8]">Audio Boost:</span>
              {([1, 1.5, 2, 2.5] as const).map((gainVal) => (
                <button
                  key={gainVal}
                  type="button"
                  onClick={() => {
                    setAudioBoost(gainVal);
                    const el = videoRef.current;
                    if (!el) return;
                    const existing = videoGainNodesRef.current.get(el);
                    if (existing) {
                      if (existing.ctx.state === 'suspended') {
                        existing.ctx.resume().catch(() => {});
                      }
                      existing.gain.gain.value = gainVal;
                      return;
                    }
                    if (gainVal <= 1) return;
                    try {
                      const AudioCtx =
                        window.AudioContext ||
                        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
                      const ctx = new AudioCtx();
                      const src = ctx.createMediaElementSource(el);
                      const gainNode = ctx.createGain();
                      gainNode.gain.value = gainVal;
                      src.connect(gainNode);
                      gainNode.connect(ctx.destination);
                      videoGainNodesRef.current.set(el, { ctx, gain: gainNode });
                    } catch {
                      // fallback gracefully if element is cross-origin without CORS
                    }
                  }}
                  className={`rounded px-2 py-0.5 font-mono-data tabular-nums transition-colors ${
                    audioBoost === gainVal
                      ? 'bg-emerald-500 font-semibold text-[#07090F]'
                      : 'bg-[#1E293B] text-[#CBD5E1] hover:text-white'
                  }`}
                >
                  {Math.round(gainVal * 100)}%
                </button>
              ))}
            </div>

            {/* Video Aspect Fit / Crop Modes */}
            <div className="flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 py-1.5">
              <Maximize2 size={12} className="text-[#38BDF8]" />
              <span className="text-[#94A3B8]">Aspect:</span>
              {(
                [
                  ['fit', 'Fit'],
                  ['fill', 'Fill Crop'],
                  ['cinema', '21:9 Cinema'],
                ] as const
              ).map(([modeKey, label]) => (
                <button
                  key={modeKey}
                  type="button"
                  onClick={() => setAspectFit(modeKey)}
                  className={`rounded px-2 py-0.5 transition-colors whitespace-nowrap ${
                    aspectFit === modeKey
                      ? 'bg-[#2563EB] font-semibold text-white'
                      : 'bg-[#1E293B] text-[#CBD5E1] hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Saved Bookmarks & Chapters Pills */}
          {(bookmarks.length > 0 || chapters.length > 0) && (
            <div className="flex flex-wrap items-center gap-2">
              {chapters.map((ch) => (
                <button
                  key={`ch_${ch.index}`}
                  type="button"
                  onClick={() => jumpToSeconds(ch.startSec)}
                  className="inline-flex items-center gap-1 rounded-md border border-[#1E293B] bg-[#121824] px-2.5 py-1 text-[11px] text-[#CBD5E1] hover:border-[#2563EB]"
                >
                  <ListChecks size={11} className="text-blue-400" />
                  {ch.title} ({formatDuration(ch.startSec)})
                </button>
              ))}
              {bookmarks.map((bm) => (
                <div
                  key={bm.id}
                  className="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/30 bg-cyan-950/25 px-2.5 py-1 text-[11px] text-cyan-200"
                >
                  <button type="button" onClick={() => jumpToSeconds(bm.positionSec)} className="hover:underline">
                    {bm.label} · {formatDuration(bm.positionSec)}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await deleteBookmark(bm.id);
                      setBookmarks((prev) => prev.filter((x) => x.id !== bm.id));
                    }}
                    className="text-cyan-400/70 hover:text-rose-400"
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Video Clip / GIF / Screenshot Exporter */}
      {showClipExporter && (
        <div className="border-b border-[#1E293B] bg-[#0B0F18] px-5 py-3 space-y-2 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-semibold text-[#EC4899]">Clip &amp; GIF Exporter</span>
            <label className="flex items-center gap-1.5 text-[#94A3B8]">
              Start (s):
              <input
                type="number"
                min={0}
                value={clipStartSec}
                onChange={(e) => setClipStartSec(Math.max(0, Number(e.target.value)))}
                className="h-8 w-20 rounded-lg border border-[#1E293B] bg-[#111622] px-2 font-mono-data text-white"
              />
            </label>
            <label className="flex items-center gap-1.5 text-[#94A3B8]">
              End (s):
              <input
                type="number"
                min={clipStartSec + 1}
                value={clipEndSec}
                onChange={(e) => setClipEndSec(Number(e.target.value))}
                className="h-8 w-20 rounded-lg border border-[#1E293B] bg-[#111622] px-2 font-mono-data text-white"
              />
            </label>
            <select
              value={clipFormat}
              onChange={(e) => setClipFormat(e.target.value as 'mp4' | 'gif' | 'png')}
              className="h-8 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-white"
            >
              <option value="mp4">MP4 Video Clip</option>
              <option value="gif">Animated Reaction GIF</option>
              <option value="png">PNG Frame Screenshot</option>
            </select>
            <label className="inline-flex items-center gap-1.5 text-[#CBD5E1]">
              <input
                type="checkbox"
                checked={clipSaveToGallery}
                onChange={(e) => setClipSaveToGallery(e.target.checked)}
                className="accent-[#EC4899]"
              />
              Save to Gallery/Shorts Folder
            </label>
            <button
              type="button"
              disabled={clipExporting}
              onClick={async () => {
                setClipExporting(true);
                setClipError(null);
                try {
                  const res = await exportMediaClip({
                    mediaId: activeVideo.id,
                    startSec: clipStartSec,
                    endSec: clipEndSec,
                    format: clipFormat,
                    saveToGallery: clipSaveToGallery,
                  });
                  setClipResult({
                    downloadUrl: res.downloadUrl,
                    fileName: res.fileName,
                    savedToGallery: res.savedToGallery,
                  });
                } catch (err) {
                  setClipError(err instanceof Error ? err.message : 'Export failed');
                } finally {
                  setClipExporting(false);
                }
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#EC4899] px-3.5 font-semibold text-white hover:bg-[#DB2777] disabled:opacity-50"
            >
              <Scissors size={12} />
              {clipExporting ? 'Rendering...' : 'Export Clip'}
            </button>
          </div>
          {clipError && <p className="text-red-300">{clipError}</p>}
          {clipResult && (
            <div className="flex flex-wrap items-center gap-3 text-emerald-300">
              <span>
                Exported {clipResult.fileName}
                {clipResult.savedToGallery ? ' (also saved in Gallery)' : ''}
              </span>
              <a
                href={clipResult.downloadUrl}
                download={clipResult.fileName}
                className="inline-flex items-center gap-1 rounded bg-emerald-500/20 px-2.5 py-1 font-semibold text-emerald-200 hover:bg-emerald-500/30"
              >
                <Download size={12} /> Download Now
              </a>
            </div>
          )}
        </div>
      )}

      {/* Watch-Together Party Sync Bar */}
      {showPartyPanel && onStartWatchParty && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E293B] bg-[#0B0F18] px-5 py-2.5">
          {watchPartyRoom ? (
            <>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <span className="inline-flex items-center gap-1.5 font-mono-data rounded-lg border border-emerald-500/40 bg-emerald-950/30 px-2.5 py-1 font-bold text-emerald-300 tabular-nums">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      watchPartyError ? 'bg-amber-400' : 'bg-emerald-400'
                    }`}
                  />
                  Room {watchPartyRoom.roomId} · {watchPartyTransport === 'websocket' ? 'Live WS' : 'Live SSE'}
                </span>
                <span className="text-[#CBD5E1]">
                  Host: {watchPartyRoom.hostName}
                  {watchPartyRoom.participants.length > 0
                    ? ` · ${watchPartyRoom.participants.length} watching (${watchPartyRoom.participants
                        .map((p) => p.name)
                        .join(', ')})`
                    : ''}
                </span>
                {onSendWatchPartyReaction && (
                  <div className="flex items-center gap-1">
                    {['🔥', '😂', '😮', '❤️', '👏'].map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => void onSendWatchPartyReaction(em)}
                        className="rounded-md border border-[#1E293B] bg-[#111622] px-2 py-0.5 text-sm hover:border-[#38BDF8]"
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                )}
                {watchPartyError && <span className="text-amber-300">{watchPartyError}</span>}
              </div>
              <div className="flex items-center gap-2">
                {onResyncWatchParty && (
                  <button
                    type="button"
                    onClick={() => void onResyncWatchParty()}
                    title="Snap playback to room timestamp"
                    className="inline-flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 py-1 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-white whitespace-nowrap shrink-0"
                  >
                    <RefreshCw size={12} />
                    Resync
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowPartyChat((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-medium whitespace-nowrap shrink-0 ${
                    showPartyChat
                      ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-[#38BDF8]'
                      : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1]'
                  }`}
                >
                  <MessageSquare size={12} />
                  Party Chat ({watchPartyChat.length})
                </button>
                <button
                  type="button"
                  onClick={onLeaveWatchParty}
                  className="rounded-lg border border-red-500/30 bg-red-950/30 px-3 py-1 text-xs text-red-200 hover:bg-red-950/50 whitespace-nowrap shrink-0"
                >
                  Leave Watch Party
                </button>
              </div>
            </>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() =>
                  onStartWatchParty(
                    activeVideo,
                    videoRef.current?.currentTime || 0,
                    Boolean(videoRef.current?.paused)
                  )
                }
                className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
              >
                Host Watch Party
              </button>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  onJoinWatchParty?.(joinCodeInput);
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  value={joinCodeInput}
                  onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                  placeholder="Room Code (e.g. A4F29C)"
                  className="h-8 w-44 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 font-mono-data text-xs text-[#F1F5F9]"
                />
                <button
                  type="submit"
                  className="h-8 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs font-medium text-[#F1F5F9] hover:border-[#2563EB]"
                >
                  Join
                </button>
              </form>
              {watchPartyError && <span className="text-xs text-red-300">{watchPartyError}</span>}
            </div>
          )}
        </div>
      )}

      {showCastDrawer && (
        <div className="space-y-2.5 border-b border-[#1E293B] bg-[#0B0F18] px-5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Tv size={15} className="text-[#38BDF8]" />
              <span className="text-xs font-semibold text-[#F1F5F9]">
                Cast to TV (LAN Smart TVs &amp; AirPlay)
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCastTrigger}
                className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs font-medium text-[#F1F5F9] hover:border-[#38BDF8]"
              >
                <Cast size={12} />
                Browser AirPlay / Cast
              </button>
              <button
                type="button"
                onClick={handleScanLanCastDevices}
                disabled={scanningCast}
                className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-[#2563EB] px-2.5 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
              >
                <RefreshCw size={12} className={scanningCast ? 'animate-spin' : ''} />
                {scanningCast ? 'Scanning LAN...' : 'Scan LAN Smart TVs'}
              </button>
              <button
                type="button"
                onClick={() => setShowCastDrawer(false)}
                className="inline-flex h-7 items-center rounded-lg border border-[#1E293B] px-2 text-xs text-[#94A3B8] hover:text-white"
              >
                Close
              </button>
            </div>
          </div>

          {castDevices.length > 0 && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {castDevices.map((dev) => {
                const isCasting = castingDeviceId === dev.id;
                return (
                  <button
                    key={dev.id}
                    type="button"
                    disabled={isCasting || activeVideo.isLocal}
                    onClick={() => handleCastToLanDevice(dev)}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-2 text-left transition-colors hover:border-[#38BDF8] disabled:opacity-50"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-[#F1F5F9]">
                        {dev.name}
                      </p>
                      <p className="truncate font-mono-data text-[11px] text-[#94A3B8]">
                        {[dev.manufacturer, dev.host].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    <span className="shrink-0 rounded bg-[#2563EB] px-2 py-1 text-[11px] font-semibold text-white">
                      {isCasting ? 'Sending...' : 'Cast'}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {castError && <p className="text-xs text-amber-300">{castError}</p>}
          {activeVideo.isLocal && (
            <p className="text-xs text-[#94A3B8]">
              Browser-local files must use Browser AirPlay / Cast instead of server LAN DLNA.
            </p>
          )}
        </div>
      )}

      {castNotice && (
        <div className="border-b border-[#1E293B] bg-[#0B0F18] px-5 py-2 text-xs text-[#38BDF8]">
          {castNotice}
        </div>
      )}

      {/* Inline Metadata Identify Bar */}
      {showIdentify && (
        <form
          onSubmit={handleIdentifySubmit}
          className="flex flex-wrap items-center gap-2.5 border-b border-[#1E293B] bg-[#0B0F18] px-3 py-2.5 sm:px-5"
        >
          <span className="text-xs font-medium text-[#94A3B8]">Identify Title:</span>
          <input
            type="text"
            value={identifyQuery}
            onChange={(e) => setIdentifyQuery(e.target.value)}
            placeholder="Exact movie or show name..."
            className="h-8 min-w-0 w-full flex-1 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs text-[#F1F5F9] sm:min-w-[200px]"
          />
          <input
            type="text"
            value={identifyYear}
            onChange={(e) => setIdentifyYear(e.target.value)}
            placeholder="Year"
            className="h-8 w-20 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 font-mono-data text-xs text-[#F1F5F9]"
          />
          <button
            type="submit"
            disabled={identifying}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
          >
            <RefreshCw size={12} className={identifying ? 'animate-spin' : ''} />
            {identifying ? 'Searching...' : 'Match & Update'}
          </button>
          {identifyMsg && <span className="text-xs text-emerald-300">{identifyMsg}</span>}
        </form>
      )}

      {/* Video & Episode Queue */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
        <div className="flex flex-1 flex-col items-center justify-center bg-black p-2 sm:p-4">
          {playbackError && (
            <div className="mb-3 flex max-w-2xl flex-wrap items-center justify-between gap-2.5 rounded-lg border border-red-500/30 bg-red-950/30 px-4 py-2.5 text-xs text-red-200">
              <div className="flex items-center gap-2">
                <AlertCircle size={16} className="shrink-0 text-red-400" />
                <span>{playbackError}</span>
              </div>
              {canTranscode && streamMode !== '720p' && (
                <button
                  type="button"
                  onClick={() => {
                    hlsFallbackMp4Ref.current = false;
                    setPlaybackError(null);
                    setStreamMode('720p');
                  }}
                  className="rounded-md bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0A0D14] hover:bg-[#E2E8F0]"
                >
                  Force 720p Transcode
                </button>
              )}
            </div>
          )}

          {introSavedNotice && (
            <div className="mb-2 flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-950/40 px-3 py-1.5 text-xs text-emerald-300">
              <Check size={13} />
              <span>{introSavedNotice}</span>
            </div>
          )}

          <div
            className={`relative flex w-full max-w-6xl items-center justify-center rounded-xl transition-shadow duration-700 ${
              localBiasGlow
                ? 'ring-1 ring-[#38BDF8]/30 shadow-[0_0_110px_-10px_rgba(56,189,248,0.45)]'
                : ''
            }`}
            onClick={handleVideoSurfaceTap}
          >
            <video
              ref={videoRef}
              key={activeVideo.id}
              controls
              autoPlay
              playsInline
              muted={muted}
              crossOrigin={
                activeTrackUrl &&
                (activeTrackUrl.startsWith('/') || activeTrackUrl.startsWith('blob:'))
                  ? 'anonymous'
                  : undefined
              }
              style={{
                filter: `brightness(${brightness}) contrast(${contrast}) saturate(${saturate}) sepia(${warmNight})`,
              }}
              onLoadStart={() => {
                if (!playbackStartedRef.current) {
                  setLoaderPhase((p) => (p === 'probing' ? 'probing' : 'loading'));
                }
              }}
              onLoadedMetadata={() => {
                const el = videoRef.current;
                if (!el) return;
                el.playbackRate = playbackRate;
                const saved = progressMap[activeVideo.id];
                if (
                  !initialDirectResumeDoneRef.current &&
                  streamMode === 'direct' &&
                  saved &&
                  saved.positionSec > 5 &&
                  saved.positionSec < (el.duration || Infinity) - 10
                ) {
                  initialDirectResumeDoneRef.current = true;
                  el.currentTime = saved.positionSec;
                }
              }}
              onPlaying={() => {
                playbackStartedRef.current = true;
                clearStallTimer();
                setIsPaused(false);
                setLoaderPhase('ready');
              }}
              onLoadedData={() => {
                clearStallTimer();
                if ((videoRef.current?.readyState || 0) >= 3) {
                  playbackStartedRef.current = true;
                  setLoaderPhase('ready');
                }
              }}
              onCanPlay={() => {
                clearStallTimer();
                playbackStartedRef.current = true;
                setLoaderPhase('ready');
              }}
              onWaiting={() => {
                if (!playbackError) {
                  setLoaderPhase(playbackStartedRef.current ? 'buffering' : 'loading');
                  setLoaderDetail(
                    playbackStartedRef.current
                      ? 'Buffering next video frames...'
                      : 'Buffering stream...'
                  );
                }
              }}
              onStalled={() => {
                if (!playbackError) {
                  setLoaderPhase(playbackStartedRef.current ? 'buffering' : 'loading');
                  setLoaderDetail('Stream stalled — waiting for server data...');
                }
              }}
              onSeeking={() => {
                if (playbackStartedRef.current && !isTranscoding) {
                  setLoaderPhase('buffering');
                  setLoaderDetail('Seeking stream...');
                }
              }}
              onEnded={() => {
                if (sleepTimerMode === 'end') {
                  setSleepTimerMode('off');
                  setUpNextCountdown(null);
                  setUpNextCancelled(true);
                  setHotkeyToast('Sleep timer ended after video');
                  return;
                }
                if (nextEpisode && !upNextCancelled) {
                  onSelectVideo(nextEpisode);
                }
              }}
              onPlay={() => {
                setIsPaused(false);
                if (watchPartyRoom && !isWatchPartyRemoteRef?.current) {
                  onSyncWatchParty?.({ paused: false, positionSec: videoRef.current?.currentTime || 0 });
                }
              }}
              onPause={() => {
                setIsPaused(true);
                const el = videoRef.current;
                if (el && Number.isFinite(el.duration) && el.duration > 0) {
                  const absPos = isTranscoding ? seekOffsetSec + el.currentTime : el.currentTime;
                  lastProgressSavedAtRef.current = Date.now();
                  lastProgressSavedItemIdRef.current = activeVideo.id;
                  onSaveProgress({
                    itemId: activeVideo.id,
                    kind: 'cinema',
                    title: getCleanMediaTitle(activeVideo),
                    subtitle: activeVideo.seriesName || activeVideo.artist || '',
                    artworkUrl: activeVideo.thumbUrl || activeVideo.artworkUrl,
                    positionSec: absPos,
                    durationSec: probeInfo?.durationSec || el.duration,
                    updatedAt: Date.now(),
                  });
                }
                if (watchPartyRoom && !isWatchPartyRemoteRef?.current) {
                  onSyncWatchParty?.({ paused: true, positionSec: el?.currentTime || 0 });
                }
              }}
              onSeeked={() => {
                const el = videoRef.current;
                if (el && el.readyState >= 3) {
                  setLoaderPhase('ready');
                }
                if (el && Number.isFinite(el.duration) && el.duration > 0) {
                  const absPos = isTranscoding ? seekOffsetSec + el.currentTime : el.currentTime;
                  lastProgressSavedAtRef.current = Date.now();
                  lastProgressSavedItemIdRef.current = activeVideo.id;
                  onSaveProgress({
                    itemId: activeVideo.id,
                    kind: 'cinema',
                    title: getCleanMediaTitle(activeVideo),
                    subtitle: activeVideo.seriesName || activeVideo.artist || '',
                    artworkUrl: activeVideo.thumbUrl || activeVideo.artworkUrl,
                    positionSec: absPos,
                    durationSec: probeInfo?.durationSec || el.duration,
                    updatedAt: Date.now(),
                  });
                }
                if (watchPartyRoom && !isWatchPartyRemoteRef?.current) {
                  onSyncWatchParty?.({ positionSec: el?.currentTime || 0 });
                }
              }}
              onTimeUpdate={handleTimeUpdate}
              onError={handleVideoError}
              className={`max-h-[48dvh] sm:max-h-[75vh] w-full rounded-lg bg-black shadow-2xl ${
                aspectFit === 'fill'
                  ? 'h-[48dvh] sm:h-[75vh] object-cover'
                  : aspectFit === 'cinema'
                  ? 'aspect-[21/9] object-cover'
                  : 'object-contain'
              }`}
            >
              {activeTrackUrl && subtitlesEnabled && !customSubtitleOverlayActive && (
                <track kind="subtitles" src={activeTrackUrl} default label="Subtitles" />
              )}
            </video>

            {/* Custom Jellyfin / Plex Cinema Video Loader Overlay */}
            {loaderPhase !== 'ready' && loaderPhase !== 'error' && !playbackError && (() => {
              const backdropSrc = activeVideo.backdropUrl || activeVideo.thumbUrl || activeVideo.artworkUrl;
              const isInitialLoad = !playbackStartedRef.current || loaderPhase === 'probing' || loaderPhase === 'loading';
              const epInfoMeta = [
                activeVideo.seriesName || null,
                activeVideo.seasonNumber && activeVideo.episodeNumber
                  ? `S${String(activeVideo.seasonNumber).padStart(2, '0')} · E${String(activeVideo.episodeNumber).padStart(2, '0')}`
                  : null,
                activeVideo.year ? String(activeVideo.year) : null,
                totalKnownDuration > 0 ? formatDuration(totalKnownDuration) : null,
              ]
                .filter(Boolean)
                .join(' · ');
              const streamSpecLine = [
                probeInfo?.videoCodec ? probeInfo.videoCodec.toUpperCase() : activeVideo.extension.replace('.', '').toUpperCase(),
                probeInfo?.width && probeInfo?.height ? `${probeInfo.width}×${probeInfo.height}` : null,
                probeInfo?.fps ? `${probeInfo.fps} fps` : null,
                probeInfo?.audioCodec ? probeInfo.audioCodec.toUpperCase() : null,
                isTranscoding ? (streamMode === 'remux' ? 'Direct Stream Remux' : `HLS ${streamMode}`) : 'Direct Play',
              ]
                .filter(Boolean)
                .join(' · ');

              if (!isInitialLoad && loaderPhase === 'buffering') {
                return (
                  <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
                    <div className="pointer-events-auto flex flex-col items-center gap-3 rounded-2xl border border-white/15 bg-[#070A12]/85 px-6 py-4 shadow-2xl backdrop-blur-md">
                      <div className="relative flex h-12 w-12 items-center justify-center">
                        <div className="absolute inset-0 rounded-full border-2 border-white/10" />
                        <div className="h-12 w-12 animate-spin rounded-full border-2 border-transparent border-t-[#38BDF8] border-r-[#2563EB]" />
                        <Play size={14} className="absolute text-[#F1F5F9]/85" />
                      </div>
                      <div className="text-center">
                        <p className="text-xs font-semibold text-white">{loaderDetail}</p>
                        <p className="mt-0.5 font-mono-data text-[11px] text-[#94A3B8] tabular-nums">
                          {streamSpecLine}
                        </p>
                      </div>
                      {loaderElapsedSec >= 3 && canTranscode && (
                        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                          {streamMode !== '720p' && (
                            <button
                              type="button"
                              onClick={() => {
                                userSelectedModeRef.current = true;
                                hlsFallbackMp4Ref.current = false;
                                setSeekOffsetSec(Math.floor(currentTimeSec));
                                setStreamMode('720p');
                              }}
                              className="rounded-lg bg-[#2563EB] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#1D4ED8] whitespace-nowrap"
                            >
                              Switch to 720p HLS
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              hlsFallbackMp4Ref.current = false;
                              setLoaderRetryNonce((n) => n + 1);
                            }}
                            className="rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-white/20 whitespace-nowrap"
                          >
                            Retry Stream
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              }

              return (
                <div className="absolute inset-0 z-20 flex flex-col items-center justify-center overflow-hidden rounded-lg bg-[#05070B]">
                  {backdropSrc && (
                    <img
                      src={backdropSrc}
                      alt=""
                      aria-hidden="true"
                      referrerPolicy="no-referrer"
                      className="pointer-events-none absolute inset-0 h-full w-full scale-105 object-cover opacity-35 blur-[2px]"
                    />
                  )}
                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#05070B] via-[#05070B]/70 to-[#05070B]/60" />

                  <div className="relative z-10 flex max-w-xl flex-col items-center px-6 text-center">
                    {activeVideo.logoUrl && !splashLogoFailed ? (
                      <img
                        src={activeVideo.logoUrl}
                        alt={getCleanMediaTitle(activeVideo)}
                        referrerPolicy="no-referrer"
                        onError={() => setSplashLogoFailed(true)}
                        className="mb-3 max-h-20 w-auto max-w-xs object-contain drop-shadow-2xl sm:max-h-24"
                      />
                    ) : (
                      <h2
                        className="font-display mb-2 text-2xl font-bold tracking-tight text-white sm:text-3xl"
                        style={{ textWrap: 'balance' }}
                      >
                        {getCleanMediaTitle(activeVideo)}
                      </h2>
                    )}

                    {epInfoMeta && (
                      <p className="mb-5 font-mono-data text-xs text-[#CBD5E1] tabular-nums">
                        {epInfoMeta}
                      </p>
                    )}

                    {/* Custom Jellyfin/Plex Dual-Ring Cinema Loader */}
                    <div className="relative mb-4 flex h-16 w-16 items-center justify-center">
                      <div className="absolute inset-0 rounded-full border-2 border-white/10" />
                      <div className="h-16 w-16 animate-spin rounded-full border-[2.5px] border-transparent border-t-[#38BDF8] border-r-[#2563EB]" />
                      <div
                        className="absolute h-10 w-10 animate-spin rounded-full border-2 border-transparent border-b-[#A78BFA]/70"
                        style={{ animationDirection: 'reverse', animationDuration: '1.6s' }}
                      />
                      <Play size={15} fill="currentColor" className="absolute text-white/90" />
                    </div>

                    <p className="text-sm font-semibold text-[#F1F5F9]">{loaderDetail}</p>
                    <p className="mt-1 font-mono-data text-xs text-[#94A3B8] tabular-nums">
                      {streamSpecLine}
                    </p>

                    <div className="mt-4 h-1 w-56 overflow-hidden rounded-full bg-white/10">
                      <div className="h-full w-1/2 animate-pulse rounded-full bg-gradient-to-r from-[#2563EB] via-[#38BDF8] to-[#2563EB]" />
                    </div>

                    {loaderElapsedSec >= 2 && canTranscode && (
                      <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                        {streamMode === 'direct' && (
                          <button
                            type="button"
                            onClick={() => {
                              userSelectedModeRef.current = true;
                              hlsFallbackMp4Ref.current = false;
                              setSeekOffsetSec(Math.floor(progressMap[activeVideo.id]?.positionSec || 0));
                              setStreamMode('remux');
                            }}
                            className="rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/20 whitespace-nowrap"
                          >
                            Switch to Remux
                          </button>
                        )}
                        {streamMode !== '720p' && (
                          <button
                            type="button"
                            onClick={() => {
                              userSelectedModeRef.current = true;
                              hlsFallbackMp4Ref.current = false;
                              setSeekOffsetSec(Math.floor(progressMap[activeVideo.id]?.positionSec || 0));
                              setStreamMode('720p');
                            }}
                            className="rounded-lg bg-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8] whitespace-nowrap"
                          >
                            Transcode 720p
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            hlsFallbackMp4Ref.current = false;
                            setLoaderRetryNonce((n) => n + 1);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-black/50 px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:text-white whitespace-nowrap"
                        >
                          <RefreshCw size={12} />
                          Retry
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* Plex / Jellyfin Playback Data ("Stats for Nerds") Live HUD */}
            {showStatsHud && (() => {
              void statsTick;
              const el = videoRef.current;
              let bufferedAheadSec = 0;
              if (el && el.buffered.length > 0) {
                for (let b = 0; b < el.buffered.length; b++) {
                  if (el.currentTime >= el.buffered.start(b) && el.currentTime <= el.buffered.end(b)) {
                    bufferedAheadSec = Math.max(0, el.buffered.end(b) - el.currentTime);
                    break;
                  }
                }
              }
              const qualityInfo = el?.getVideoPlaybackQuality?.();
              const droppedFrames = qualityInfo?.droppedVideoFrames ?? 0;
              const totalFrames = qualityInfo?.totalVideoFrames ?? 0;
              const renderedRes =
                el && el.videoWidth > 0 ? `${el.videoWidth}×${el.videoHeight}` : 'Pending';
              const sourceRes =
                probeInfo?.width && probeInfo?.height
                  ? `${probeInfo.width}×${probeInfo.height}`
                  : renderedRes;
              const transportLabel =
                hlsTransportKind === 'hls-js'
                  ? 'HLS.js (2s MPEG-TS Segments)'
                  : hlsTransportKind === 'hls-native'
                  ? 'Native Apple HLS'
                  : hlsTransportKind === 'fmp4'
                  ? 'FFmpeg fMP4 Pipe'
                  : 'HTTP 206 Byte-Range Direct';

              return (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute top-3 left-3 z-30 w-80 max-w-[calc(100%-1.5rem)] rounded-xl border border-white/15 bg-[#070B12]/90 p-3.5 text-[11px] shadow-2xl backdrop-blur-md"
                >
                  <div className="mb-2 flex items-center justify-between border-b border-white/10 pb-1.5">
                    <span className="flex items-center gap-1.5 font-semibold text-[#38BDF8]">
                      <Activity size={13} />
                      Playback Data
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowStatsHud(false)}
                      className="text-[#94A3B8] hover:text-white"
                      aria-label="Close Playback Data"
                    >
                      <X size={13} />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1 font-mono-data tabular-nums">
                    <span className="text-[#94A3B8]">Play Method</span>
                    <span className="truncate text-right text-white">{streamLabel}</span>
                    <span className="text-[#94A3B8]">Transport</span>
                    <span className="truncate text-right text-[#CBD5E1]">{transportLabel}</span>
                    <span className="text-[#94A3B8]">Container</span>
                    <span className="truncate text-right text-[#CBD5E1]">
                      {probeInfo?.container || activeVideo.extension.replace('.', '').toUpperCase()}
                    </span>
                    <span className="text-[#94A3B8]">Video Codec</span>
                    <span className="truncate text-right text-[#CBD5E1]">
                      {(probeInfo?.videoCodec || 'Native').toUpperCase()}
                      {probeInfo?.pixelFormat ? ` · ${probeInfo.pixelFormat}` : ''}
                    </span>
                    <span className="text-[#94A3B8]">Resolution</span>
                    <span className="truncate text-right text-[#CBD5E1]">
                      {renderedRes} (Src: {sourceRes})
                    </span>
                    <span className="text-[#94A3B8]">Frame Rate</span>
                    <span className="truncate text-right text-[#CBD5E1]">
                      {probeInfo?.fps ? `${probeInfo.fps} fps` : 'Auto'}
                    </span>
                    <span className="text-[#94A3B8]">Audio Stream</span>
                    <span className="truncate text-right text-[#CBD5E1]">
                      {(probeInfo?.audioCodec || 'Native').toUpperCase()}
                      {probeInfo?.audioChannels ? ` · ${probeInfo.audioChannels}ch` : ''}
                    </span>
                    <span className="text-[#94A3B8]">Bitrate</span>
                    <span className="truncate text-right text-[#CBD5E1]">
                      {probeInfo?.bitrateKbps ? `${probeInfo.bitrateKbps} kbps` : 'Variable'}
                    </span>
                    <span className="text-[#94A3B8]">Buffer Ahead</span>
                    <span className="truncate text-right text-emerald-300">
                      {bufferedAheadSec.toFixed(1)}s
                    </span>
                    <span className="text-[#94A3B8]">Dropped Frames</span>
                    <span className={`truncate text-right ${droppedFrames > 10 ? 'text-amber-300' : 'text-[#CBD5E1]'}`}>
                      {droppedFrames} / {totalFrames}
                    </span>
                    <span className="text-[#94A3B8]">Speed · Preamp</span>
                    <span className="truncate text-right text-[#CBD5E1]">
                      {playbackRate}x · {Math.round(audioBoost * 100)}%
                    </span>
                  </div>
                </div>
              );
            })()}

            {/* Watch Party Floating Emoji Reactions */}
            {watchPartyReactions.length > 0 && (
              <div className="pointer-events-none absolute right-6 bottom-16 z-30 flex flex-col items-end gap-1.5">
                {watchPartyReactions.map((rx) => (
                  <div
                    key={rx.id}
                    className="animate-bounce rounded-full border border-white/15 bg-black/75 px-3 py-1 text-sm shadow-lg backdrop-blur-md"
                  >
                    <span>{rx.emoji}</span>{' '}
                    <span className="text-[10px] font-medium text-[#CBD5E1]">{rx.sender}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Double-tap Touch Seek Visual Ripple */}
            {touchSeekFlash && (
              <div
                className={`pointer-events-none absolute top-1/2 -translate-y-1/2 rounded-full bg-black/70 px-5 py-3 text-sm font-bold text-white backdrop-blur-md ${
                  touchSeekFlash === 'back' ? 'left-10' : 'right-10'
                }`}
              >
                {touchSeekFlash === 'back' ? `« -${skipStepSec}s` : `+${skipStepSec}s »`}
              </div>
            )}

            {/* Custom Styled / Shifted / Dual Subtitle Overlay */}
            {customSubtitleOverlayActive && (() => {
              const adjTime = currentTimeSec - subOffsetSec;
              const pMatch = primaryCues.find((c) => adjTime >= c.startSec && adjTime <= c.endSec);
              const sMatch = secondaryCues.find((c) => adjTime >= c.startSec && adjTime <= c.endSec);
              if (!pMatch && !sMatch) return null;
              return (
                <div className="pointer-events-none absolute inset-x-8 bottom-16 z-10 flex flex-col items-center gap-1 text-center">
                  {sMatch && (
                    <span
                      className="rounded px-2.5 py-1 text-cyan-200 whitespace-pre-line"
                      style={{
                        fontSize: `${Math.max(12, subFontSizePx - 3)}px`,
                        backgroundColor: `rgba(0,0,0,${subBgOpacity})`,
                      }}
                    >
                      {sMatch.text}
                    </span>
                  )}
                  {pMatch && (
                    <span
                      className="rounded px-3 py-1 font-medium text-white whitespace-pre-line"
                      style={{
                        fontSize: `${subFontSizePx}px`,
                        backgroundColor: `rgba(0,0,0,${subBgOpacity})`,
                      }}
                    >
                      {pMatch.text}
                    </span>
                  )}
                </div>
              );
            })()}

            {/* Up Next 10s Binge Countdown Card */}
            {upNextCountdown !== null && nextEpisode && (
              <div className="absolute right-5 bottom-24 z-30 flex items-center gap-3 rounded-xl border border-[#2563EB]/60 bg-[#0B0F17]/95 p-3 shadow-2xl backdrop-blur-md">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-cyan-400">
                    Up Next in {upNextCountdown}s
                  </p>
                  <p className="max-w-[180px] truncate text-xs font-semibold text-white">
                    {getCleanMediaTitle(nextEpisode)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectVideo(nextEpisode)}
                  className="rounded-lg bg-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#3B82F6]"
                >
                  Play Now
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setUpNextCountdown(null);
                    setUpNextCancelled(true);
                  }}
                  className="rounded-lg border border-[#1E293B] px-2 py-1.5 text-xs text-[#94A3B8] hover:text-white"
                >
                  Cancel
                </button>
              </div>
            )}

            {/* Floating TV Skip Intro / Save Intro End / Next Episode */}
            {(showSkipIntro || showSetIntroEnd || showNextEpisode || chapters.some((c) => c.kind === 'intro' && currentTimeSec >= c.startSec && currentTimeSec < c.endSec)) && (
              <div className="pointer-events-none absolute right-5 bottom-14 z-20 flex flex-wrap items-center justify-end gap-2">
                {savedSeriesIntro && !probeInfo?.introChapter && (
                  <button
                    type="button"
                    onClick={handleResetIntroMarker}
                    className="pointer-events-auto rounded-lg border border-white/15 bg-black/75 px-2.5 py-2 text-xs font-medium text-[#94A3B8] backdrop-blur-md transition-colors hover:border-red-400/50 hover:text-red-300"
                  >
                    Reset Intro
                  </button>
                )}

                {showSetIntroEnd && (
                  <button
                    type="button"
                    onClick={handleSaveIntroEndHere}
                    className="pointer-events-auto rounded-lg border border-white/20 bg-black/75 px-3 py-2 text-xs font-medium text-[#CBD5E1] backdrop-blur-md transition-colors hover:border-white/40 hover:text-white"
                  >
                    Set Intro End ({formatDuration(currentTimeSec)})
                  </button>
                )}

                {showSkipIntro && (
                  <button
                    type="button"
                    onClick={handleSkipIntro}
                    className="pointer-events-auto inline-flex items-center gap-2 rounded-lg border border-white/25 bg-white px-4 py-2 text-xs font-bold text-[#07090F] shadow-2xl transition-transform hover:scale-[1.03] hover:bg-[#E2E8F0]"
                  >
                    <FastForward size={14} fill="currentColor" />
                    Skip Intro
                  </button>
                )}

                {(() => {
                  const activeCh = chapters.find(
                    (c) => (c.kind === 'intro' || c.kind === 'recap' || c.kind === 'credits') && currentTimeSec >= c.startSec && currentTimeSec < c.endSec - 1
                  );
                  if (!activeCh || showSkipIntro) return null;
                  return (
                    <button
                      type="button"
                      onClick={() => jumpToSeconds(activeCh.endSec)}
                      className="pointer-events-auto inline-flex items-center gap-2 rounded-lg border border-white/25 bg-white px-4 py-2 text-xs font-bold text-[#07090F] shadow-2xl"
                    >
                      <FastForward size={14} fill="currentColor" />
                      Skip {activeCh.kind === 'credits' ? 'Credits' : activeCh.kind === 'recap' ? 'Recap' : 'Intro'}
                    </button>
                  );
                })()}

                {showNextEpisode && nextEpisode && (
                  <button
                    type="button"
                    onClick={() => onSelectVideo(nextEpisode)}
                    className="pointer-events-auto inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white shadow-2xl transition-transform hover:scale-[1.03] hover:bg-[#1D4ED8]"
                  >
                    <SkipForward size={14} fill="currentColor" />
                    Next Episode
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Custom Transport Controls, Configurable Skip Step, Timeline Scrub & Chapters */}
          <div className="mt-3 flex w-full max-w-6xl flex-col gap-2.5 px-1">
            {/* Transport Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#1E293B] bg-[#0B0F18] px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                {prevEpisode && (
                  <button
                    type="button"
                    onClick={() => onSelectVideo(prevEpisode)}
                    title={`Previous: ${getCleanMediaTitle(prevEpisode)}`}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-white whitespace-nowrap shrink-0"
                  >
                    <SkipBack size={13} />
                    <span className="hidden sm:inline">Prev</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => jumpToSeconds(Math.max(0, currentTimeSec - skipStepSec))}
                  title={`Rewind ${skipStepSec}s (J / ←)`}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 font-mono-data text-xs text-[#CBD5E1] hover:border-[#38BDF8] hover:text-white whitespace-nowrap shrink-0"
                >
                  <RotateCcw size={13} />
                  -{skipStepSec}s
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const el = videoRef.current;
                    if (!el) return;
                    if (el.paused) el.play().catch(() => {});
                    else el.pause();
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 text-xs font-semibold text-white hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
                >
                  {isPaused ? <Play size={13} fill="currentColor" /> : <Pause size={13} />}
                  {isPaused ? 'Play' : 'Pause'}
                </button>

                <button
                  type="button"
                  onClick={() => jumpToSeconds(currentTimeSec + skipStepSec)}
                  title={`Forward ${skipStepSec}s (L / →)`}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 font-mono-data text-xs text-[#CBD5E1] hover:border-[#38BDF8] hover:text-white whitespace-nowrap shrink-0"
                >
                  <RotateCw size={13} />
                  +{skipStepSec}s
                </button>

                {nextEpisode && (
                  <button
                    type="button"
                    onClick={() => onSelectVideo(nextEpisode)}
                    title={`Next: ${getCleanMediaTitle(nextEpisode)}`}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-white whitespace-nowrap shrink-0"
                  >
                    <span className="hidden sm:inline">Next</span>
                    <SkipForward size={13} />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono-data text-xs text-[#94A3B8] tabular-nums">
                  {formatDuration(currentTimeSec)}
                  {totalKnownDuration > 0 ? ` / ${formatDuration(totalKnownDuration)}` : ''}
                </span>
                <label className="flex items-center gap-1.5 text-[11px] text-[#94A3B8]">
                  <span>Skip Step:</span>
                  <select
                    aria-label="Skip Step Interval"
                    value={skipStepSec}
                    onChange={(e) => {
                      const val = Number(e.target.value) as 10 | 15 | 30 | 60;
                      setSkipStepSec(val);
                      try {
                        localStorage.setItem('omnigrid_skip_step_sec', String(val));
                      } catch {
                        // Ignore storage errors
                      }
                    }}
                    className="h-7 rounded-md border border-[#1E293B] bg-[#111622] px-1.5 font-mono-data text-xs text-[#F1F5F9]"
                  >
                    <option value={10}>10s</option>
                    <option value={15}>15s</option>
                    <option value={30}>30s</option>
                    <option value={60}>60s</option>
                  </select>
                </label>
              </div>
            </div>

            {totalKnownDuration > 0 && (thumbCues.length > 0 || chapters.length > 0) && (
              <div
                className="relative flex items-center gap-3"
                onMouseLeave={() => setHoverScrubSec(null)}
              >
                <span className="font-mono-data text-[11px] text-[#94A3B8]">
                  {thumbCues.length > 0 ? 'Timeline & Storyboard' : 'Chapter Timeline'}
                </span>
                <div
                  className="relative h-3 sm:h-2.5 flex-1 cursor-pointer touch-none rounded-full bg-[#1E293B]"
                  onMouseMove={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                    setHoverScrubSec(pct * totalKnownDuration);
                    setHoverScrubX(e.clientX - rect.left);
                  }}
                  onTouchMove={(e) => {
                    const touch = e.touches[0];
                    if (!touch) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const pct = Math.max(0, Math.min(1, (touch.clientX - rect.left) / rect.width));
                    setHoverScrubSec(pct * totalKnownDuration);
                    setHoverScrubX(touch.clientX - rect.left);
                  }}
                  onTouchEnd={(e) => {
                    const touch = e.changedTouches[0];
                    if (touch) {
                      const rect = e.currentTarget.getBoundingClientRect();
                      const pct = Math.max(0, Math.min(1, (touch.clientX - rect.left) / rect.width));
                      jumpToSeconds(pct * totalKnownDuration);
                    }
                    setHoverScrubSec(null);
                  }}
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                    jumpToSeconds(pct * totalKnownDuration);
                  }}
                >
                  <div
                    className="h-full rounded-full bg-[#38BDF8]"
                    style={{ width: `${Math.min(100, (currentTimeSec / totalKnownDuration) * 100)}%` }}
                  />
                  {/* Chapter Marker Notches */}
                  {chapters.map((ch, idx) => {
                    const leftPct = Math.max(0, Math.min(99.5, (ch.startSec / totalKnownDuration) * 100));
                    return (
                      <div
                        key={`tick_${idx}_${ch.startSec}`}
                        title={`${ch.title} (${formatDuration(ch.startSec)})`}
                        className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-amber-300/80"
                        style={{ left: `${leftPct}%` }}
                      />
                    );
                  })}
                  {hoverScrubSec !== null && (() => {
                    const cue =
                      thumbCues.length > 0
                        ? thumbCues.find((c) => hoverScrubSec >= c.startSec && hoverScrubSec <= c.endSec) ||
                          thumbCues[thumbCues.length - 1]
                        : null;
                    const hoveredChapter = chapters.find(
                      (c) => hoverScrubSec >= c.startSec && hoverScrubSec <= c.endSec
                    );
                    return (
                      <div
                        className="pointer-events-none absolute bottom-5 z-30 -translate-x-1/2 overflow-hidden rounded-lg border border-white/25 bg-black shadow-2xl"
                        style={{ left: `${hoverScrubX}px` }}
                      >
                        {cue && thumbSpriteUrl && (
                          <div
                            style={{
                              width: `${cue.w}px`,
                              height: `${cue.h}px`,
                              backgroundImage: `url(${thumbSpriteUrl})`,
                              backgroundPosition: `-${cue.x}px -${cue.y}px`,
                            }}
                          />
                        )}
                        <div className="bg-black/90 px-2.5 py-1 text-center font-mono-data text-[10px] text-white whitespace-nowrap">
                          {hoveredChapter ? `${hoveredChapter.title} · ` : ''}
                          {formatDuration(hoverScrubSec)}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>
            )}

            {isTranscoding && totalKnownDuration > 0 && (
              <div className="flex items-center gap-3">
                <span className="font-mono-data text-xs text-[#94A3B8]">
                  {streamMode === 'remux' ? 'Remux' : 'Transcode'} Seek ·{' '}
                  {formatDuration(seekOffsetSec)} / {formatDuration(totalKnownDuration)}
                </span>
                <input
                  type="range"
                  min={0}
                  max={Math.floor(totalKnownDuration)}
                  value={seekOffsetSec}
                  onChange={(e) => {
                    hlsFallbackMp4Ref.current = false;
                    setSeekOffsetSec(Number(e.target.value));
                  }}
                  className="h-1 flex-1 cursor-pointer accent-[#38BDF8]"
                  aria-label="Seek transcoded stream position"
                />
              </div>
            )}
            {activeVideo.description && (
              <p className="line-clamp-2 text-xs text-[#94A3B8]">{activeVideo.description}</p>
            )}
          </div>
        </div>

        {watchPartyRoom && showPartyChat && (
          <aside className="flex w-full shrink-0 flex-col border-t border-[#1E293B] bg-[#0A0D14] lg:w-80 lg:border-t-0 lg:border-l">
            <div className="flex items-center justify-between border-b border-[#1E293B] px-4 py-3">
              <p className="font-display text-xs font-bold uppercase tracking-wider text-emerald-300">
                Watch Party Chat ({watchPartyRoom.participants.length})
              </p>
              <button
                type="button"
                onClick={() => setShowPartyChat(false)}
                className="text-[#94A3B8] hover:text-white"
              >
                <X size={14} />
              </button>
            </div>
            <div className="flex-1 space-y-2 overflow-y-auto p-3 max-h-[300px] lg:max-h-none">
              {watchPartyChat.length === 0 ? (
                <p className="py-6 text-center text-xs text-[#64748B]">
                  No messages yet. Say hello or react with emojis!
                </p>
              ) : (
                watchPartyChat.map((m) => (
                  <div key={m.id} className="rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 py-1.5 text-xs">
                    <span className="font-semibold text-[#38BDF8]">{m.sender}: </span>
                    <span className="text-[#E2E8F0]">{m.text}</span>
                  </div>
                ))
              )}
            </div>
            {onSendWatchPartyChat && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!chatDraft.trim()) return;
                  void onSendWatchPartyChat(chatDraft.trim());
                  setChatDraft('');
                }}
                className="flex gap-1.5 border-t border-[#1E293B] p-2.5"
              >
                <input
                  type="text"
                  value={chatDraft}
                  onChange={(e) => setChatDraft(e.target.value)}
                  placeholder="Chat with Watch Party..."
                  className="h-8 min-w-0 flex-1 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs text-white"
                />
                <button
                  type="submit"
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 text-white hover:bg-emerald-500"
                >
                  <Send size={13} />
                </button>
              </form>
            )}
          </aside>
        )}

        {activeGroup && activeGroup.items.length > 1 && !(watchPartyRoom && showPartyChat) && (
          <aside className="w-full shrink-0 overflow-y-auto border-t border-[#1E293B] bg-[#0A0D14] p-4 lg:w-80 lg:border-t-0 lg:border-l">
            <h3 className="font-display mb-3 text-sm font-semibold text-[#F1F5F9]">
              {activeGroup.folder}
            </h3>
            <div className="space-y-1.5">
              {activeGroup.items.map((ep, idx) => {
                const isCurrent = ep.id === activeVideo.id;
                return (
                  <button
                    key={ep.id}
                    type="button"
                    onClick={() => onSelectVideo(ep)}
                    className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-xs transition-colors ${
                      isCurrent
                        ? 'bg-[#2563EB]/20 text-white'
                        : 'text-[#94A3B8] hover:bg-[#111622] hover:text-[#F1F5F9]'
                    }`}
                  >
                    <span className="font-mono-data w-5 shrink-0 text-[#94A3B8]">
                      {isCurrent ? <Play size={12} className="text-[#2563EB]" /> : idx + 1}
                    </span>
                    <span className="truncate font-medium">{getCleanMediaTitle(ep)}</span>
                  </button>
                );
              })}
            </div>
          </aside>
        )}
      </div>

      {hotkeyToast && (
        <div className="pointer-events-none fixed bottom-24 left-1/2 z-[65] -translate-x-1/2 rounded-full border border-white/15 bg-black/85 px-4 py-1.5 font-mono-data text-xs font-semibold text-white shadow-xl backdrop-blur-md">
          {hotkeyToast}
        </div>
      )}

      {showShortcutsHelp && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          onClick={() => setShowShortcutsHelp(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-2xl border border-[#1E293B] bg-[#0B0F18] p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#1E293B] pb-3">
              <h3 className="font-display text-sm font-bold text-white">Theater Keyboard Shortcuts</h3>
              <button
                type="button"
                onClick={() => setShowShortcutsHelp(false)}
                className="text-[#94A3B8] hover:text-white"
              >
                <X size={16} />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              {[
                ['Space / K', 'Play or Pause'],
                ['J / ←', `Rewind ${skipStepSec}s`],
                ['L / →', `Forward ${skipStepSec}s`],
                ['[ / ]', 'Speed -0.25x / +0.25x'],
                ['S', 'Skip Intro / Recap'],
                ['C', 'Toggle Subtitles'],
                ['I', 'Playback Data HUD'],
                ['M', 'Mute / Unmute'],
                ['F', 'Toggle Fullscreen'],
                ['?', 'Shortcuts Help'],
                ['Esc', 'Close Modal / Player'],
              ].map(([keyLabel, desc]) => (
                <div
                  key={keyLabel}
                  className="flex items-center justify-between rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-2"
                >
                  <span className="text-[#CBD5E1]">{desc}</span>
                  <kbd className="rounded bg-[#1E293B] px-1.5 py-0.5 font-mono-data text-[10px] font-semibold text-[#38BDF8]">
                    {keyLabel}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

