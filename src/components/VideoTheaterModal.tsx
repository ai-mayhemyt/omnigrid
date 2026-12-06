import React, { useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  AlertCircle,
  Captions,
  Check,
  Cpu,
  Download,
  FastForward,
  Maximize2,
  PictureInPicture2,
  Play,
  RefreshCw,
  Search,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  MediaItem,
  MediaProbeResponse,
  PlaybackProgress,
  TranscodeQuality,
  TranscodingConfig,
} from '../types/omnigrid';
import {
  buildHlsTranscodeUrl,
  buildTranscodeUrl,
  identifyMetadata,
  probeMediaItem,
} from '../services/bridge';
import { formatBytes, formatDuration, groupCinemaByFolder, isTvEpisode } from '../utils/format';

interface VideoTheaterModalProps {
  activeVideo: MediaItem | null;
  playlistItems: MediaItem[];
  progressMap: Record<string, PlaybackProgress>;
  transcodingConfig?: TranscodingConfig;
  initialQuality?: TranscodeQuality;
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
  onSelectVideo,
  onSaveProgress,
  onMetadataUpdated,
}) => {
  const [playbackRate, setPlaybackRate] = useState(1);
  const [subtitlesEnabled, setSubtitlesEnabled] = useState(true);
  const [localSubUrl, setLocalSubUrl] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);

  // FFmpeg HLS / fMP4 Transcode & Probe state
  const [streamMode, setStreamMode] = useState<TranscodeQuality>('direct');
  const [seekOffsetSec, setSeekOffsetSec] = useState(0);
  const [probeInfo, setProbeInfo] = useState<MediaProbeResponse | null>(null);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [autoFallbackAttempted, setAutoFallbackAttempted] = useState(false);

  // Live playback time & TV Skip Intro state
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [savedIntroMarkers, setSavedIntroMarkers] = useState<Record<string, SavedSeriesIntro>>(
    loadSavedIntroMarkers
  );
  const [introDismissedForId, setIntroDismissedForId] = useState<string | null>(null);
  const [introSavedNotice, setIntroSavedNotice] = useState<string | null>(null);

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
  const stallTimerRef = useRef<number | null>(null);
  const playbackStartedRef = useRef(false);

  const activeGroup = useMemo(() => {
    if (!activeVideo) return null;
    const groups = groupCinemaByFolder(playlistItems);
    return groups.find((g) => g.items.some((i) => i.id === activeVideo.id)) || null;
  }, [activeVideo, playlistItems]);

  const nextEpisode = useMemo(() => {
    if (!activeVideo || !activeGroup || activeGroup.items.length <= 1) return null;
    const idx = activeGroup.items.findIndex((i) => i.id === activeVideo.id);
    if (idx < 0 || idx + 1 >= activeGroup.items.length) return null;
    return activeGroup.items[idx + 1];
  }, [activeVideo, activeGroup]);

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

  // Reset & Probe when activeVideo changes
  useEffect(() => {
    clearStallTimer();
    playbackStartedRef.current = false;
    setLocalSubUrl(null);
    setPlaybackError(null);
    setAutoFallbackAttempted(false);
    setProbeInfo(null);
    setShowIdentify(false);
    setIdentifyMsg(null);
    setSeekOffsetSec(0);
    setCurrentTimeSec(0);
    setIntroDismissedForId(null);
    setIntroSavedNotice(null);
    hlsFallbackMp4Ref.current = false;

    if (!activeVideo) return;
    setIdentifyQuery(activeVideo.title);
    setIdentifyYear(activeVideo.year ? String(activeVideo.year) : '');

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
        if (resumeSec > 0) setSeekOffsetSec(resumeSec);
      } else if (INCOMPATIBLE_VIDEO_EXTS.has(ext) && autoEnabled) {
        setStreamMode('720p');
        setAutoFallbackAttempted(true);
        if (resumeSec > 0) setSeekOffsetSec(resumeSec);
      } else if (ext === '.mkv' && !browserCanPlayMkvNatively() && autoEnabled) {
        // Safari/iPadOS cannot play MKV directly; start with low-CPU Direct Stream Remux
        setStreamMode('remux');
        if (resumeSec > 0) setSeekOffsetSec(resumeSec);
      } else {
        setStreamMode('direct');
      }

      let cancelled = false;
      probeMediaItem(activeVideo).then((info) => {
        if (cancelled || !info) return;
        setProbeInfo(info);
        if (autoEnabled && preferredQuality === 'direct') {
          if (info.remuxOnly) {
            setStreamMode((curr) => (curr === 'direct' ? 'remux' : curr));
            if (resumeSec > 0) setSeekOffsetSec((s) => (s > 0 ? s : resumeSec));
          } else if (info.needsTranscode) {
            setStreamMode('720p');
            setAutoFallbackAttempted(true);
            if (resumeSec > 0) setSeekOffsetSec((s) => (s > 0 ? s : resumeSec));
          }
        }
      });
      return () => {
        cancelled = true;
      };
    } else {
      setStreamMode('direct');
    }
  }, [activeVideo?.id, initialQuality]);

  const isTranscoding = streamMode !== 'direct' && canTranscode;

  // Bind Direct Play OR HLS (Safari Native + hls.js) / MP4 Transcode stream cleanly to <video>
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !activeVideo) return;

    clearStallTimer();
    playbackStartedRef.current = false;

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
      el.src = activeVideo.streamUrl;
      safePlay();

      // Watchdog: if Direct Play hangs without rendering frames for >5.5s, fall back to Remux or 720p
      if (canTranscode && !autoFallbackAttempted && transcodingConfig?.autoTranscodeUnsupported !== false) {
        stallTimerRef.current = window.setTimeout(() => {
          if (playbackStartedRef.current) return;
          const v = videoRef.current;
          if (!v || v.readyState >= 3 || v.currentTime > 0) return;
          const resumeAt = Math.floor(v.currentTime || progressMap[activeVideo.id]?.positionSec || 0);
          setAutoFallbackAttempted(true);
          setPlaybackError(null);
          if (resumeAt > 5) setSeekOffsetSec(resumeAt);
          setStreamMode(probeInfo?.remuxOnly ? 'remux' : '720p');
        }, 5500);
      }
      return () => clearStallTimer();
    }

    const hlsUrl = buildHlsTranscodeUrl(activeVideo, {
      quality: streamMode as Exclude<TranscodeQuality, 'direct'>,
      startTimeSec: seekOffsetSec,
    });
    const mp4Url = buildTranscodeUrl(activeVideo, {
      kind: 'video',
      quality: streamMode as Exclude<TranscodeQuality, 'direct'>,
      startTimeSec: seekOffsetSec,
    });

    if (!hlsFallbackMp4Ref.current && el.canPlayType('application/vnd.apple.mpegurl')) {
      // Native Safari / iPadOS / iOS HLS playback
      el.src = hlsUrl;
      safePlay();
    } else if (!hlsFallbackMp4Ref.current && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
      });
      hlsRef.current = hls;
      hls.loadSource(hlsUrl);
      hls.attachMedia(el);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        safePlay();
      });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal) {
          hls.destroy();
          hlsRef.current = null;
          if (!hlsFallbackMp4Ref.current) {
            hlsFallbackMp4Ref.current = true;
            el.src = mp4Url;
            safePlay();
          } else if (streamMode === 'remux') {
            // Remux failed (e.g., non-H264 stream); escalate to full 720p transcode
            hlsFallbackMp4Ref.current = false;
            setAutoFallbackAttempted(true);
            setStreamMode('720p');
          } else {
            setPlaybackError(
              'FFmpeg transcode failed. Run "Test FFmpeg & AMD 3000G" in Admin Dashboard → Transcoding.'
            );
          }
        }
      });
    } else {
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
  }, [activeVideo?.id, activeVideo?.streamUrl, isTranscoding, streamMode, seekOffsetSec]);

  // Restore position on direct play metadata load
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !activeVideo) return;

    const saved = progressMap[activeVideo.id];
    const handleLoaded = () => {
      if (
        streamMode === 'direct' &&
        saved &&
        saved.positionSec > 5 &&
        saved.positionSec < (el.duration || Infinity) - 10
      ) {
        el.currentTime = saved.positionSec;
      }
      el.playbackRate = playbackRate;
    };

    el.addEventListener('loadedmetadata', handleLoaded);
    return () => el.removeEventListener('loadedmetadata', handleLoaded);
  }, [activeVideo?.id, streamMode, seekOffsetSec]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  useEffect(() => {
    if (!activeVideo) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      const el = videoRef.current;
      if (!el) return;
      if (e.key === 'Escape') {
        onSelectVideo(null);
      } else if (e.key === ' ' || e.key === 'k') {
        e.preventDefault();
        if (el.paused) el.play().catch(() => {});
        else el.pause();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        el.currentTime = Math.min(el.duration || el.currentTime + 10, el.currentTime + 10);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        el.currentTime = Math.max(0, el.currentTime - 10);
      } else if (e.key === 'f') {
        e.preventDefault();
        el.requestFullscreen?.().catch(() => {});
      } else if (e.key === 'm') {
        e.preventDefault();
        el.muted = !el.muted;
        setMuted(el.muted);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeVideo, onSelectVideo]);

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

  const activeTrackUrl = localSubUrl || activeVideo.subtitleUrl;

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
    setIntroDismissedForId(activeVideo.id);
    setIntroSavedNotice(`Saved ${formatDuration(marker.endSec)} intro end for this series`);
    window.setTimeout(() => setIntroSavedNotice(null), 3500);
  };

  const handleTimeUpdate = () => {
    const el = videoRef.current;
    if (!el) return;
    if (el.currentTime > 0.2) {
      playbackStartedRef.current = true;
      clearStallTimer();
    }
    const absPos = isTranscoding ? seekOffsetSec + el.currentTime : el.currentTime;
    setCurrentTimeSec(absPos);

    const totalDur =
      probeInfo?.durationSec && probeInfo.durationSec > 0
        ? probeInfo.durationSec
        : Number.isFinite(el.duration) && el.duration > 0
        ? el.duration
        : 0;
    if (totalDur <= 0) return;

    onSaveProgress({
      itemId: activeVideo.id,
      kind: 'cinema',
      title: activeVideo.title,
      subtitle: activeVideo.relativePath,
      artworkUrl: activeVideo.artworkUrl,
      positionSec: absPos,
      durationSec: totalDur,
      updatedAt: Date.now(),
    });
  };

  const handleVideoError = () => {
    clearStallTimer();
    if (!isTranscoding && canTranscode && !autoFallbackAttempted) {
      setAutoFallbackAttempted(true);
      setPlaybackError(null);
      setStreamMode(probeInfo?.remuxOnly ? 'remux' : '720p');
      return;
    }
    if (isTranscoding && !hlsFallbackMp4Ref.current && videoRef.current) {
      hlsFallbackMp4Ref.current = true;
      setPlaybackError(null);
      videoRef.current.src = buildTranscodeUrl(activeVideo, {
        kind: 'video',
        quality: streamMode as Exclude<TranscodeQuality, 'direct'>,
        startTimeSec: seekOffsetSec,
      });
      videoRef.current.play().catch(() => {});
      return;
    }
    if (streamMode === 'remux' && canTranscode) {
      hlsFallbackMp4Ref.current = false;
      setPlaybackError(null);
      setAutoFallbackAttempted(true);
      setStreamMode('720p');
      return;
    }
    setPlaybackError(
      isTranscoding
        ? 'FFmpeg transcode failed. Verify FFmpeg & AMD 3000G VAAPI/CPU setup in Admin Dashboard → Transcoding.'
        : 'Browser could not decode this video format directly. Switch Stream Profile to Direct Stream Remux or Transcode 720p.'
    );
  };

  const handleAttachSubtitle = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLocalSubUrl(URL.createObjectURL(file));
    setSubtitlesEnabled(true);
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
      aria-label={`Playing ${activeVideo.title}`}
    >
      {/* Top Player Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1E293B] px-5 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2.5">
            <p className="truncate font-display text-base font-semibold text-[#F1F5F9]">
              {activeVideo.title}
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

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canTranscode && (
            <div className="flex items-center gap-1.5">
              <Cpu size={14} className={isTranscoding ? 'text-[#38BDF8]' : 'text-[#94A3B8]'} />
              <select
                aria-label="Stream Quality"
                value={streamMode}
                onChange={(e) => {
                  const next = e.target.value as TranscodeQuality;
                  const currentElPos = videoRef.current?.currentTime || 0;
                  const currentAbs = isTranscoding ? seekOffsetSec + currentElPos : currentElPos;
                  hlsFallbackMp4Ref.current = false;
                  setPlaybackError(null);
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
                <option value="original">Original Transcode (HLS)</option>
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
          <button
            type="button"
            onClick={() => subInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D] whitespace-nowrap shrink-0"
          >
            <Captions size={14} />
            Load Subtitle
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
            onClick={() => videoRef.current?.requestPictureInPicture?.().catch(() => {})}
            aria-label="Picture in Picture"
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

      {/* Inline Metadata Identify Bar */}
      {showIdentify && (
        <form
          onSubmit={handleIdentifySubmit}
          className="flex flex-wrap items-center gap-3 border-b border-[#1E293B] bg-[#0B0F18] px-5 py-2.5"
        >
          <span className="text-xs font-medium text-[#94A3B8]">Identify Title:</span>
          <input
            type="text"
            value={identifyQuery}
            onChange={(e) => setIdentifyQuery(e.target.value)}
            placeholder="Exact movie or show name..."
            className="h-8 min-w-[200px] flex-1 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs text-[#F1F5F9]"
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
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="flex flex-1 flex-col items-center justify-center bg-black p-4">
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

          <div className="relative flex w-full max-w-6xl items-center justify-center">
            <video
              ref={videoRef}
              key={activeVideo.id}
              controls
              autoPlay
              playsInline
              muted={muted}
              crossOrigin={activeTrackUrl ? 'anonymous' : undefined}
              onPlaying={() => {
                playbackStartedRef.current = true;
                clearStallTimer();
              }}
              onLoadedData={() => {
                clearStallTimer();
              }}
              onCanPlay={() => {
                clearStallTimer();
              }}
              onTimeUpdate={handleTimeUpdate}
              onError={handleVideoError}
              className="max-h-[75vh] w-full rounded-lg bg-black shadow-2xl"
            >
              {activeTrackUrl && subtitlesEnabled && (
                <track kind="subtitles" src={activeTrackUrl} default label="Subtitles" />
              )}
            </video>

            {/* Floating TV Skip Intro / Save Intro End / Next Episode */}
            {(showSkipIntro || showSetIntroEnd || showNextEpisode) && (
              <div className="pointer-events-none absolute right-5 bottom-14 z-20 flex flex-wrap items-center justify-end gap-2">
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

          {/* Seek Bar for Transcoded Streams + Metadata Overview */}
          {(isTranscoding && totalKnownDuration > 0) || activeVideo.description ? (
            <div className="mt-3 flex w-full max-w-6xl flex-col gap-2 px-1">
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
          ) : null}
        </div>

        {activeGroup && activeGroup.items.length > 1 && (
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
                    <span className="truncate font-medium">{ep.title}</span>
                  </button>
                );
              })}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};

