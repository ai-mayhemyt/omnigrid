import React, { useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  AlertCircle,
  Captions,
  Cpu,
  Download,
  Maximize2,
  PictureInPicture2,
  Play,
  RefreshCw,
  Search,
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
import { formatBytes, formatDuration, groupCinemaByFolder } from '../utils/format';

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

const INCOMPATIBLE_VIDEO_EXTS = new Set(['.avi', '.wmv', '.flv', '.ts', '.mpg', '.mpeg']);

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

  const activeGroup = useMemo(() => {
    if (!activeVideo) return null;
    const groups = groupCinemaByFolder(playlistItems);
    return groups.find((g) => g.items.some((i) => i.id === activeVideo.id)) || null;
  }, [activeVideo, playlistItems]);

  // Always expose Stream Quality / HLS Transcode for server & bridge videos
  const canTranscode = Boolean(
    activeVideo &&
      !activeVideo.isLocal &&
      (activeVideo.streamUrl.startsWith('/api/server/') || activeVideo.originalStreamPath)
  );

  // Reset & Probe when activeVideo changes
  useEffect(() => {
    setLocalSubUrl(null);
    setPlaybackError(null);
    setAutoFallbackAttempted(false);
    setProbeInfo(null);
    setShowIdentify(false);
    setIdentifyMsg(null);
    setSeekOffsetSec(0);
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
      if (preferredQuality !== 'direct') {
        setStreamMode(preferredQuality);
        if (resumeSec > 0) setSeekOffsetSec(resumeSec);
      } else if (
        INCOMPATIBLE_VIDEO_EXTS.has(ext) &&
        transcodingConfig?.autoTranscodeUnsupported !== false
      ) {
        setStreamMode('720p');
        setAutoFallbackAttempted(true);
        if (resumeSec > 0) setSeekOffsetSec(resumeSec);
      } else {
        setStreamMode('direct');
      }

      let cancelled = false;
      probeMediaItem(activeVideo).then((info) => {
        if (cancelled || !info) return;
        setProbeInfo(info);
        if (
          info.needsTranscode &&
          transcodingConfig?.autoTranscodeUnsupported !== false &&
          preferredQuality === 'direct'
        ) {
          setStreamMode('720p');
          setAutoFallbackAttempted(true);
          if (resumeSec > 0) setSeekOffsetSec(resumeSec);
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

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    if (!isTranscoding) {
      hlsFallbackMp4Ref.current = false;
      el.src = activeVideo.streamUrl;
      el.play().catch(() => {});
      return;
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
      el.play().catch(() => {});
    } else if (!hlsFallbackMp4Ref.current && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
      });
      hlsRef.current = hls;
      hls.loadSource(hlsUrl);
      hls.attachMedia(el);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        el.play().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal) {
          hls.destroy();
          hlsRef.current = null;
          if (!hlsFallbackMp4Ref.current) {
            hlsFallbackMp4Ref.current = true;
            el.src = mp4Url;
            el.play().catch(() => {});
          } else {
            setPlaybackError(
              'FFmpeg transcode failed. Run "Test FFmpeg & AMD 3000G" in Admin Dashboard → Transcoding.'
            );
          }
        }
      });
    } else {
      el.src = mp4Url;
      el.play().catch(() => {});
    }

    return () => {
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

  if (!activeVideo) return null;

  const activeTrackUrl = localSubUrl || activeVideo.subtitleUrl;

  const handleTimeUpdate = () => {
    const el = videoRef.current;
    if (!el) return;
    const totalDur =
      probeInfo?.durationSec && probeInfo.durationSec > 0
        ? probeInfo.durationSec
        : Number.isFinite(el.duration) && el.duration > 0
        ? el.duration
        : 0;
    if (totalDur <= 0) return;

    const absPos = isTranscoding ? seekOffsetSec + el.currentTime : el.currentTime;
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
    if (!isTranscoding && canTranscode && !autoFallbackAttempted) {
      setAutoFallbackAttempted(true);
      setPlaybackError(null);
      setStreamMode('720p');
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
    setPlaybackError(
      isTranscoding
        ? 'FFmpeg transcode failed. Verify FFmpeg & AMD 3000G VAAPI/CPU setup in Admin Dashboard → Transcoding.'
        : 'Browser could not decode this video format directly. Switch Stream Profile to Transcode 720p or download.'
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

  const totalKnownDuration = probeInfo?.durationSec || 0;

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
            {isTranscoding ? `HLS Transcoding ${streamMode}` : 'Direct Play'}
            {probeInfo?.videoCodec ? ` · ${probeInfo.videoCodec.toUpperCase()}` : ''}
            {probeInfo?.audioCodec ? `/${probeInfo.audioCodec.toUpperCase()}` : ''}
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
            <div className="mb-3 flex max-w-2xl items-center gap-2.5 rounded-lg border border-red-500/30 bg-red-950/30 px-4 py-2.5 text-xs text-red-200">
              <AlertCircle size={16} className="shrink-0 text-red-400" />
              <span>{playbackError}</span>
            </div>
          )}

          <video
            ref={videoRef}
            key={activeVideo.id}
            controls
            autoPlay
            playsInline
            crossOrigin="anonymous"
            onTimeUpdate={handleTimeUpdate}
            onError={handleVideoError}
            className="max-h-full w-full max-w-6xl rounded-lg bg-black shadow-2xl"
          >
            {activeTrackUrl && subtitlesEnabled && (
              <track kind="subtitles" src={activeTrackUrl} default label="Subtitles" />
            )}
          </video>

          {/* Seek Bar for Transcoded Streams + Metadata Overview */}
          {(isTranscoding && totalKnownDuration > 0) || activeVideo.description ? (
            <div className="mt-3 flex w-full max-w-6xl flex-col gap-2 px-1">
              {isTranscoding && totalKnownDuration > 0 && (
                <div className="flex items-center gap-3">
                  <span className="font-mono-data text-xs text-[#94A3B8]">
                    Transcode Seek · {formatDuration(seekOffsetSec)} /{' '}
                    {formatDuration(totalKnownDuration)}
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
