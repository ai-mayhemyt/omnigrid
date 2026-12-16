import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Clipboard,
  DownloadCloud,
  Link2,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Settings,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  BridgeSettings,
  BridgeVerifyResponse,
  GrabberSchedule,
  GrabFormatPreset,
  GrabTargetLibrary,
  ServerGrabJob,
  ServerGrabStatusResponse,
} from '../types/omnigrid';
import { grabMedia } from '../services/bridge';
import {
  cancelServerGrabJob,
  createGrabberSchedule,
  deleteGrabberSchedule,
  deleteServerGrabJob,
  fetchGrabberSchedules,
  fetchServerGrabQueue,
  runGrabberScheduleNow,
} from '../services/bridge-pro';
import { formatBytes, isShortOrSocialVideoUrl } from '../utils/format';

interface RemoteGrabViewProps {
  bridgeSettings: BridgeSettings;
  connectedServer: BridgeVerifyResponse | null;
  initialUrl?: string;
  onClearInitialUrl?: () => void;
  onGoToSettings: () => void;
  onRefreshCatalog: () => void;
}

interface BridgeHistoryItem {
  id: string;
  urls: string[];
  mode: 'video' | 'audio' | 'direct';
  destination: GrabTargetLibrary;
  status: 'queued' | 'error';
  message: string;
  timestamp: string;
}

const FORMAT_PRESETS: Array<{
  id: GrabFormatPreset;
  label: string;
  mode: 'video' | 'audio' | 'direct';
  defaultDest: 'auto' | GrabTargetLibrary;
}> = [
  { id: 'best-mp4', label: 'Best MP4', mode: 'video', defaultDest: 'auto' },
  { id: '1080p-mp4', label: '1080p MP4', mode: 'video', defaultDest: 'auto' },
  { id: '720p-mp4', label: '720p MP4', mode: 'video', defaultDest: 'auto' },
  { id: 'audio-mp3', label: 'Audio MP3', mode: 'audio', defaultDest: 'music' },
  { id: 'shorts-vertical', label: 'Shorts', mode: 'video', defaultDest: 'gallery' },
  { id: 'direct-file', label: 'Direct File', mode: 'direct', defaultDest: 'movies' },
];

export const RemoteGrabView: React.FC<RemoteGrabViewProps> = ({
  bridgeSettings,
  connectedServer,
  initialUrl,
  onClearInitialUrl,
  onGoToSettings,
  onRefreshCatalog,
}) => {
  const hasBridgeDownload = Boolean(connectedServer?.can_download);
  const [targetEngine, setTargetEngine] = useState<'server' | 'bridge'>(
    hasBridgeDownload ? 'bridge' : 'server'
  );
  const [urlInput, setUrlInput] = useState(initialUrl || '');
  const [mode, setMode] = useState<'video' | 'audio' | 'direct'>('video');
  const [formatPreset, setFormatPreset] = useState<GrabFormatPreset>('best-mp4');
  const [destinationMode, setDestinationMode] = useState<'auto' | GrabTargetLibrary>('auto');
  const [embedSubtitles, setEmbedSubtitles] = useState(true);
  const [sponsorBlock, setSponsorBlock] = useState(true);
  const [playlistMode, setPlaylistMode] = useState<'single' | 'playlist'>('single');
  const [submitting, setSubmitting] = useState(false);
  const [submitNotice, setSubmitNotice] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);

  const [serverStatus, setServerStatus] = useState<ServerGrabStatusResponse | null>(null);
  const [bridgeHistory, setBridgeHistory] = useState<BridgeHistoryItem[]>([]);
  const [jobFilter, setJobFilter] = useState<'all' | 'active' | 'completed' | 'failed'>('all');
  const [jobSearch, setJobSearch] = useState('');
  const [bulkJobBusy, setBulkJobBusy] = useState(false);
  const completedJobIdsRef = useRef<Set<string>>(new Set());

  // Scheduled Channel / Playlist Auto-Sync
  const [schedules, setSchedules] = useState<GrabberSchedule[]>([]);
  const [schedUrl, setSchedUrl] = useState('');
  const [schedLabel, setSchedLabel] = useState('');
  const [schedPreset, setSchedPreset] = useState<'best-mp4' | 'audio-mp3' | 'shorts-vertical'>('best-mp4');
  const [schedHours, setSchedHours] = useState(24);
  const [schedNotice, setSchedNotice] = useState<string | null>(null);

  const loadServerQueue = useCallback(async () => {
    try {
      const data = await fetchServerGrabQueue();
      setServerStatus(data);
      let newlyCompleted = false;
      for (const job of data.jobs) {
        if (job.status === 'completed' && !completedJobIdsRef.current.has(job.id)) {
          completedJobIdsRef.current.add(job.id);
          newlyCompleted = true;
        }
      }
      if (newlyCompleted) {
        onRefreshCatalog();
      }
    } catch {
      // keep existing state on transient error
    }
  }, [onRefreshCatalog]);

  useEffect(() => {
    if (initialUrl) {
      setUrlInput(initialUrl);
      onClearInitialUrl?.();
    }
  }, [initialUrl, onClearInitialUrl]);

  useEffect(() => {
    loadServerQueue();
    fetchGrabberSchedules().then(setSchedules);
  }, [loadServerQueue]);

  const hasActiveServerJobs = useMemo(
    () =>
      Boolean(
        serverStatus?.jobs.some(
          (j) => j.status === 'queued' || j.status === 'downloading' || j.status === 'processing'
        )
      ),
    [serverStatus?.jobs]
  );

  useEffect(() => {
    const intervalMs = hasActiveServerJobs ? 1600 : 10000;
    const timer = window.setInterval(() => {
      void loadServerQueue();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [hasActiveServerJobs, loadServerQueue]);

  const parsedUrls = useMemo(
    () =>
      urlInput
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean),
    [urlInput]
  );

  const detectedShortUrls = useMemo(
    () => parsedUrls.filter((u) => isShortOrSocialVideoUrl(u)),
    [parsedUrls]
  );

  const jobCounts = useMemo(() => {
    const jobs = serverStatus?.jobs || [];
    let active = 0;
    let completed = 0;
    let failed = 0;
    for (const j of jobs) {
      if (j.status === 'queued' || j.status === 'downloading' || j.status === 'processing') {
        active += 1;
      } else if (j.status === 'completed') {
        completed += 1;
      } else if (j.status === 'failed' || j.status === 'cancelled') {
        failed += 1;
      }
    }
    return { all: jobs.length, active, completed, failed };
  }, [serverStatus?.jobs]);

  const filteredServerJobs = useMemo(() => {
    const jobs = serverStatus?.jobs || [];
    const q = jobSearch.trim().toLowerCase();
    return jobs.filter((job) => {
      if (
        jobFilter === 'active' &&
        job.status !== 'queued' &&
        job.status !== 'downloading' &&
        job.status !== 'processing'
      ) {
        return false;
      }
      if (jobFilter === 'completed' && job.status !== 'completed') return false;
      if (jobFilter === 'failed' && job.status !== 'failed' && job.status !== 'cancelled') {
        return false;
      }
      if (!q) return true;
      return (
        (job.filename || '').toLowerCase().includes(q) ||
        job.title.toLowerCase().includes(q) ||
        job.url.toLowerCase().includes(q) ||
        job.targetLibrary.toLowerCase().includes(q)
      );
    });
  }, [serverStatus?.jobs, jobFilter, jobSearch]);

  const sendBatch = async (
    urls: string[],
    targetLibrary: GrabTargetLibrary,
    engineOverride?: 'server' | 'bridge'
  ) => {
    const chosenEngine = engineOverride || targetEngine;
    const isShortTarget = targetLibrary === 'gallery';
    const payload = {
      ...(urls.length === 1 ? { url: urls[0] } : { urls }),
      mode,
      target_library: targetLibrary,
      format_preset: formatPreset,
      destination_engine: chosenEngine,
      options: {
        embed_subtitles: embedSubtitles,
        sponsorblock: sponsorBlock,
        playlist_mode: playlistMode,
        target_library: targetLibrary,
        destination: targetLibrary,
        is_short: isShortTarget,
      },
    };

    const res = await grabMedia(bridgeSettings, payload);
    if (chosenEngine === 'bridge' && hasBridgeDownload) {
      setBridgeHistory((prev) => [
        {
          id: `${Date.now()}_${targetLibrary}`,
          urls,
          mode,
          destination: targetLibrary,
          status: 'queued',
          message:
            typeof res.message === 'string'
              ? res.message
              : `Sent ${urls.length} job${urls.length > 1 ? 's' : ''} to MediaGrabber Bridge → ${targetLibrary}.`,
          timestamp: new Date().toLocaleTimeString(),
        },
        ...prev,
      ]);
    }
    await loadServerQueue();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (parsedUrls.length === 0) return;

    setSubmitting(true);
    setSubmitError(null);
    setSubmitNotice(null);
    try {
      if (destinationMode === 'auto' && mode === 'video') {
        const shortUrls = parsedUrls.filter((u) => isShortOrSocialVideoUrl(u));
        const regularUrls = parsedUrls.filter((u) => !isShortOrSocialVideoUrl(u));
        if (shortUrls.length > 0) {
          await sendBatch(shortUrls, 'gallery');
        }
        if (regularUrls.length > 0) {
          await sendBatch(regularUrls, 'youtube');
        }
      } else {
        const chosenTarget: GrabTargetLibrary =
          destinationMode === 'auto'
            ? mode === 'audio'
              ? 'music'
              : mode === 'direct'
              ? 'movies'
              : 'youtube'
            : destinationMode;
        await sendBatch(parsedUrls, chosenTarget);
      }

      setSubmitNotice(
        `Queued ${parsedUrls.length} URL${parsedUrls.length > 1 ? 's' : ''} to ${
          targetEngine === 'bridge' && hasBridgeDownload ? 'MediaGrabber Bridge' : 'OmniGrid Server'
        }.`
      );
      setUrlInput('');
      setTimeout(() => onRefreshCatalog(), 2500);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to submit grab request.';
      setSubmitError(msg);
      if (targetEngine === 'bridge') {
        setBridgeHistory((prev) => [
          {
            id: `${Date.now()}`,
            urls: parsedUrls,
            mode,
            destination:
              destinationMode === 'auto'
                ? detectedShortUrls.length > 0
                  ? 'gallery'
                  : 'youtube'
                : destinationMode,
            status: 'error',
            message: msg,
            timestamp: new Date().toLocaleTimeString(),
          },
          ...prev,
        ]);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const renderStatusText = (job: ServerGrabJob) => {
    if (job.status === 'completed') return 'Completed';
    if (job.status === 'failed') return 'Failed';
    if (job.status === 'cancelled') return 'Cancelled';
    if (job.status === 'processing') return 'Processing';
    if (job.status === 'downloading') return `Downloading ${job.progressPct}%`;
    return 'Queued';
  };

  const renderStatusColor = (job: ServerGrabJob) => {
    switch (job.status) {
      case 'completed':
        return 'text-emerald-400';
      case 'failed':
        return 'text-rose-400';
      case 'cancelled':
        return 'text-[#94A3B8]';
      case 'downloading':
      case 'processing':
        return 'text-[#38BDF8]';
      default:
        return 'text-amber-300';
    }
  };

  return (
    <div className="max-w-4xl space-y-6 pb-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F1F5F9]">Grab to Server Queue</h1>
          <p className="mt-1 text-sm text-[#94A3B8]">
            Download direct media files (.mp4, .mp3, .epub, .pdf) or video pages straight into OmniGrid libraries.
          </p>
        </div>

        <button
          type="button"
          onClick={onGoToSettings}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs font-medium text-[#F1F5F9] hover:border-[#38BDF8] whitespace-nowrap shrink-0"
        >
          <Settings size={13} />
          Folders &amp; Bridge
        </button>
      </div>

      {/* Server Capabilities Summary Strip (Zero-pill unboxed metadata) */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1E293B] bg-[#111622] px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono-data tabular-nums text-[#94A3B8]">
          <span className="text-[#F1F5F9] font-sans font-medium">Server Engines:</span>
          <span>Direct Stream Ready</span>
          <span>·</span>
          <span className={serverStatus?.ffmpegAvailable ? 'text-emerald-400' : 'text-amber-300'}>
            {serverStatus?.ffmpegAvailable ? 'FFmpeg Ready' : 'FFmpeg Not Found'}
          </span>
          <span>·</span>
          <span className={serverStatus?.ytDlp.available ? 'text-emerald-400' : 'text-[#94A3B8]'}>
            {serverStatus?.ytDlp.available
              ? `yt-dlp (${serverStatus.ytDlp.command})`
              : 'yt-dlp Not Installed'}
          </span>
          <span>·</span>
          <span className={hasBridgeDownload ? 'text-[#38BDF8]' : 'text-[#94A3B8]'}>
            {hasBridgeDownload
              ? `MediaGrabber Bridge (${connectedServer?.token_name || 'Connected'})`
              : 'Bridge Optional'}
          </span>
        </div>

        <button
          type="button"
          onClick={() => loadServerQueue()}
          className="inline-flex items-center gap-1 text-xs font-medium text-[#38BDF8] hover:text-white whitespace-nowrap shrink-0"
        >
          <RefreshCw size={12} />
          Refresh Queue
        </button>
      </div>

      {/* Grab Composer Form */}
      <form
        onSubmit={handleSubmit}
        className="space-y-5 rounded-xl border border-[#1E293B] bg-[#111622] p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs font-medium text-[#94A3B8]">Execution Target</span>
          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] p-1">
            <button
              type="button"
              onClick={() => setTargetEngine('server')}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                targetEngine === 'server'
                  ? 'bg-[#2563EB] text-white'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              OmniGrid Server (Built-in)
            </button>
            <button
              type="button"
              disabled={!hasBridgeDownload}
              onClick={() => setTargetEngine('bridge')}
              title={
                hasBridgeDownload
                  ? 'Route via connected MediaGrabber Bridge'
                  : 'Configure MediaGrabber Bridge in Settings to enable remote bridge routing'
              }
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 ${
                targetEngine === 'bridge'
                  ? 'bg-[#2563EB] text-white'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              MediaGrabber Bridge
            </button>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="grab-urls" className="block text-sm font-medium text-[#F1F5F9]">
              Media URL(s) (one per line for batch)
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  setPasteNotice(null);
                  try {
                    const clip = await navigator.clipboard?.readText();
                    const trimmed = clip?.trim();
                    if (!trimmed) {
                      setPasteNotice('Clipboard is empty.');
                      return;
                    }
                    setUrlInput((prev) => (prev.trim() ? `${prev.trimEnd()}\n${trimmed}` : trimmed));
                  } catch {
                    setPasteNotice('Browser blocked clipboard access — paste manually with Ctrl/Cmd+V.');
                  }
                }}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-2.5 py-1 text-xs font-medium text-[#38BDF8] hover:border-[#38BDF8] whitespace-nowrap shrink-0"
              >
                <Clipboard size={12} />
                Paste Clipboard
              </button>
              {urlInput.trim().length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const matches = urlInput.match(/https?:\/\/[^\s"'<>()[\]]+/gi) || [];
                      const cleaned = Array.from(
                        new Set(
                          matches
                            .map((u) => u.replace(/[.,;:!?)]+$/, '').trim())
                            .filter((u) => u.length > 8)
                        )
                      );
                      if (cleaned.length === 0) {
                        setPasteNotice('No valid http(s) URLs found in the text.');
                        return;
                      }
                      setUrlInput(cleaned.join('\n'));
                      setPasteNotice(
                        `Extracted ${cleaned.length} unique URL${cleaned.length === 1 ? '' : 's'} cleanly.`
                      );
                    }}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-2.5 py-1 text-xs font-medium text-emerald-300 hover:border-emerald-400/50 whitespace-nowrap shrink-0"
                  >
                    <Link2 size={12} />
                    Extract URLs
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUrlInput('');
                      setPasteNotice(null);
                    }}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-2.5 py-1 text-xs font-medium text-[#94A3B8] hover:text-white whitespace-nowrap shrink-0"
                  >
                    <X size={12} />
                    Clear
                  </button>
                </>
              )}
            </div>
          </div>
          {pasteNotice && <p className="text-xs text-amber-300">{pasteNotice}</p>}
          <textarea
            id="grab-urls"
            rows={3}
            required
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="https://example.com/movie.mp4, podcast .mp3 URL, .epub/.pdf URL, or YouTube/TikTok link..."
            className="w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] p-3 font-mono-data text-sm text-[#F1F5F9] placeholder:text-[#94A3B8]/50"
          />
          {detectedShortUrls.length > 0 && mode === 'video' && (
            <div className="flex items-center gap-2 rounded-lg border border-[#EC4899]/35 bg-[#EC4899]/10 px-3 py-2 text-xs text-pink-200">
              <Sparkles size={14} className="shrink-0 text-[#EC4899]" />
              <span>
                Detected {detectedShortUrls.length} Short / TikTok / Reel link
                {detectedShortUrls.length > 1 ? 's' : ''} —{' '}
                {destinationMode === 'youtube'
                  ? 'manual override set to YouTube folder.'
                  : 'routing to Gallery & Shorts folder.'}
              </span>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <label htmlFor="grab-preset" className="block text-xs font-medium text-[#94A3B8]">
              Format Preset
            </label>
            <select
              id="grab-preset"
              value={formatPreset}
              onChange={(e) => {
                const next = e.target.value as GrabFormatPreset;
                setFormatPreset(next);
                const def = FORMAT_PRESETS.find((p) => p.id === next);
                if (def) {
                  setMode(def.mode);
                  setDestinationMode(def.defaultDest);
                }
              }}
              className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs font-medium text-[#F1F5F9]"
            >
              {FORMAT_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="grab-dest" className="block text-xs font-medium text-[#94A3B8]">
              Target Library
            </label>
            <select
              id="grab-dest"
              value={destinationMode}
              onChange={(e) => setDestinationMode(e.target.value as 'auto' | GrabTargetLibrary)}
              className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs font-medium text-[#F1F5F9]"
            >
              <option value="auto">Auto (Shorts → Gallery, Video → YouTube)</option>
              <option value="youtube">YouTube Library</option>
              <option value="gallery">Gallery &amp; Shorts</option>
              <option value="music">Music Library</option>
              <option value="movies">Movies Library</option>
              <option value="books">Books &amp; PDFs</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-[#94A3B8]">Playlist Handling</span>
            <div className="flex h-9 gap-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] p-1">
              {(['single', 'playlist'] as const).map((pm) => (
                <button
                  key={pm}
                  type="button"
                  onClick={() => setPlaylistMode(pm)}
                  className={`flex-1 rounded-md text-xs font-medium capitalize transition-colors ${
                    playlistMode === pm
                      ? 'bg-[#2563EB] text-white'
                      : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  {pm}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[#1E293B] pt-4">
          <div className="flex flex-wrap gap-5">
            <label className="flex items-center gap-2 text-xs text-[#F1F5F9]">
              <input
                type="checkbox"
                checked={embedSubtitles}
                onChange={(e) => setEmbedSubtitles(e.target.checked)}
                className="h-4 w-4 accent-[#2563EB]"
              />
              Embed Subtitles
            </label>
            <label className="flex items-center gap-2 text-xs text-[#F1F5F9]">
              <input
                type="checkbox"
                checked={sponsorBlock}
                onChange={(e) => setSponsorBlock(e.target.checked)}
                className="h-4 w-4 accent-[#2563EB]"
              />
              SponsorBlock Cut
            </label>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Send size={15} />
            {submitting
              ? 'Queueing...'
              : targetEngine === 'bridge' && hasBridgeDownload
              ? 'Send to MediaGrabber'
              : 'Grab to Server'}
          </button>
        </div>

        {submitError && (
          <div className="flex items-center gap-2 rounded-lg border border-rose-500/35 bg-rose-950/25 px-3.5 py-2.5 text-xs text-rose-200">
            <AlertCircle size={15} className="shrink-0 text-rose-400" />
            <span>{submitError}</span>
          </div>
        )}
        {submitNotice && (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-500/35 bg-emerald-950/20 px-3.5 py-2.5 text-xs text-emerald-200">
            <CheckCircle2 size={15} className="shrink-0 text-emerald-400" />
            <span>{submitNotice}</span>
          </div>
        )}
      </form>

      {/* Live Server Grab Queue */}
      <div className="space-y-4 rounded-xl border border-[#1E293B] bg-[#111622] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <DownloadCloud size={18} className="text-[#38BDF8]" />
            <div>
              <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
                Server Download Queue &amp; History
              </h2>
              <p className="text-xs text-[#94A3B8]">
                Completed files are automatically saved into their target library folder and indexed.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {jobCounts.failed > 0 && (
              <button
                type="button"
                disabled={bulkJobBusy}
                onClick={async () => {
                  const failedJobs = (serverStatus?.jobs || []).filter((j) => j.status === 'failed');
                  if (failedJobs.length === 0) return;
                  setBulkJobBusy(true);
                  try {
                    for (const fj of failedJobs) {
                      await sendBatch([fj.url], fj.targetLibrary, 'server');
                    }
                  } finally {
                    setBulkJobBusy(false);
                  }
                }}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#38BDF8]/40 bg-[#0A0D14] px-2.5 text-xs font-medium text-[#38BDF8] hover:border-[#38BDF8] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <RotateCcw size={12} />
                Retry Failed ({jobCounts.failed})
              </button>
            )}
            {(jobCounts.completed > 0 || jobCounts.failed > 0) && (
              <button
                type="button"
                disabled={bulkJobBusy}
                onClick={async () => {
                  const finished = (serverStatus?.jobs || []).filter(
                    (j) =>
                      j.status === 'completed' ||
                      j.status === 'cancelled' ||
                      j.status === 'failed'
                  );
                  if (finished.length === 0) return;
                  setBulkJobBusy(true);
                  try {
                    for (const job of finished) {
                      await deleteServerGrabJob(job.id);
                    }
                    await loadServerQueue();
                  } finally {
                    setBulkJobBusy(false);
                  }
                }}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-2.5 text-xs font-medium text-[#94A3B8] hover:text-white disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Trash2 size={12} />
                Clear Finished
              </button>
            )}
            <span className="font-mono-data tabular-nums text-xs text-[#94A3B8]">
              {jobCounts.all} jobs
            </span>
          </div>
        </div>

        {(serverStatus?.jobs.length || 0) > 0 && (
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex max-w-full items-center gap-1 overflow-x-auto no-scrollbar rounded-lg border border-[#1E293B] bg-[#0A0D14] p-1 self-start sm:flex-wrap">
              {(
                [
                  { id: 'all', label: `All (${jobCounts.all})` },
                  { id: 'active', label: `Active (${jobCounts.active})` },
                  { id: 'completed', label: `Done (${jobCounts.completed})` },
                  { id: 'failed', label: `Failed (${jobCounts.failed})` },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setJobFilter(t.id)}
                  className={`rounded-md px-2.5 py-1 font-mono-data tabular-nums text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    jobFilter === t.id
                      ? 'bg-[#2563EB] text-white'
                      : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="relative min-w-0 w-full sm:min-w-[200px] sm:w-64">
              <Search
                size={13}
                className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[#94A3B8]"
              />
              <input
                type="text"
                value={jobSearch}
                onChange={(e) => setJobSearch(e.target.value)}
                placeholder="Filter queue by title or URL..."
                className="h-8 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] pr-7 pl-8 text-xs text-[#F1F5F9] placeholder:text-[#94A3B8]/60"
              />
              {jobSearch && (
                <button
                  type="button"
                  onClick={() => setJobSearch('')}
                  aria-label="Clear job search"
                  className="absolute top-1/2 right-2 -translate-y-1/2 text-[#94A3B8] hover:text-white"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          </div>
        )}

        {!serverStatus || serverStatus.jobs.length === 0 ? (
          <p className="rounded-lg border border-[#1E293B] bg-[#0A0D14] px-4 py-6 text-center text-xs text-[#94A3B8]">
            No server grab jobs yet. Paste any direct media link or channel URL above to begin.
          </p>
        ) : filteredServerJobs.length === 0 ? (
          <p className="rounded-lg border border-[#1E293B] bg-[#0A0D14] px-4 py-6 text-center text-xs text-[#94A3B8]">
            No grab jobs match the selected filter.
          </p>
        ) : (
          <div className="space-y-2.5">
            {filteredServerJobs.map((job) => {
              const isRunning =
                job.status === 'queued' ||
                job.status === 'downloading' ||
                job.status === 'processing';
              return (
                <div
                  key={job.id}
                  className="space-y-2 rounded-lg border border-[#1E293B] bg-[#0A0D14] p-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`font-mono-data text-xs font-semibold ${renderStatusColor(job)}`}>
                          {renderStatusText(job)}
                        </span>
                        <span className="truncate text-sm font-medium text-[#F1F5F9]">
                          {job.filename || job.title}
                        </span>
                      </div>
                      <p className="font-mono-data tabular-nums truncate text-[11px] text-[#94A3B8]">
                        {[
                          job.engine,
                          job.formatPreset,
                          `→ ${job.targetLibrary}`,
                          job.downloadedBytes > 0
                            ? job.totalBytes
                              ? `${formatBytes(job.downloadedBytes)} / ${formatBytes(job.totalBytes)}`
                              : formatBytes(job.downloadedBytes)
                            : null,
                          job.speedText || null,
                          job.etaText ? `ETA ${job.etaText}` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                      <p className="font-mono-data truncate text-[11px] text-[#64748B]">
                        {job.url}
                      </p>
                      {job.error && (
                        <p className="text-xs text-rose-300">{job.error}</p>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {isRunning ? (
                        <button
                          type="button"
                          onClick={async () => {
                            const updated = await cancelServerGrabJob(job.id);
                            setServerStatus((prev) => (prev ? { ...prev, jobs: updated } : prev));
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-950/30 px-2.5 py-1 text-xs font-medium text-amber-200 hover:bg-amber-900/40 whitespace-nowrap shrink-0"
                        >
                          <X size={12} />
                          Cancel
                        </button>
                      ) : (
                        <>
                          {(job.status === 'failed' || job.status === 'cancelled') && (
                            <button
                              type="button"
                              onClick={() => sendBatch([job.url], job.targetLibrary, 'server')}
                              className="inline-flex items-center gap-1 rounded-md border border-[#1E293B] bg-[#111622] px-2.5 py-1 text-xs font-medium text-[#38BDF8] hover:border-[#38BDF8] whitespace-nowrap shrink-0"
                            >
                              <RotateCcw size={12} />
                              Retry
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label={`Remove grab job ${job.title}`}
                            onClick={async () => {
                              const updated = await deleteServerGrabJob(job.id);
                              setServerStatus((prev) =>
                                prev ? { ...prev, jobs: updated } : prev
                              );
                            }}
                            className="rounded-md p-1.5 text-[#64748B] hover:bg-[#111622] hover:text-rose-400"
                          >
                            <Trash2 size={13} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {isRunning && (
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1E293B]">
                      <div
                        className="h-full bg-[#2563EB] transition-all duration-300"
                        style={{ width: `${Math.max(4, job.progressPct)}%` }}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Bridge History (if MediaGrabber Bridge submissions were sent) */}
      {bridgeHistory.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
              MediaGrabber Bridge Submissions
            </h2>
            <button
              type="button"
              onClick={() => setBridgeHistory([])}
              className="inline-flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 py-1 text-xs font-medium text-[#94A3B8] hover:text-white whitespace-nowrap shrink-0"
            >
              <Trash2 size={12} />
              Clear Bridge Log
            </button>
          </div>
          <div className="space-y-2">
            {bridgeHistory.map((item) => (
              <div
                key={item.id}
                className="flex items-start justify-between gap-3 rounded-xl border border-[#1E293B] bg-[#111622] p-4"
              >
                <div className="flex min-w-0 items-start gap-3">
                  {item.status === 'queued' ? (
                    <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-emerald-400" />
                  ) : (
                    <AlertCircle size={18} className="mt-0.5 shrink-0 text-red-400" />
                  )}
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-sm font-medium text-[#F1F5F9]">{item.message}</p>
                    <p className="font-mono-data truncate text-xs text-[#94A3B8]">
                      {item.mode.toUpperCase()} → {item.destination.toUpperCase()} · {item.urls[0]}
                      {item.urls.length > 1 ? ` (+${item.urls.length - 1} more)` : ''} ·{' '}
                      {item.timestamp}
                    </p>
                  </div>
                </div>
                {item.status === 'error' && (
                  <button
                    type="button"
                    onClick={() => sendBatch(item.urls, item.destination, 'server')}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-950/30 px-2.5 py-1 text-xs font-medium text-amber-200 hover:bg-amber-900/40 whitespace-nowrap"
                  >
                    <RotateCcw size={12} />
                    Try Built-in Server
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Scheduled Channel / Playlist Auto-Sync */}
      <div className="space-y-4 rounded-xl border border-[#1E293B] bg-[#111622] p-6">
        <div className="flex items-center gap-2">
          <CalendarClock size={18} className="text-cyan-400" />
          <div>
            <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
              Scheduled Channel &amp; Playlist Auto-Sync
            </h2>
            <p className="text-xs text-[#94A3B8]">
              Track recurring channels or playlists and sync new videos using OmniGrid Server or MediaGrabber Bridge.
            </p>
          </div>
        </div>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!schedUrl.trim()) return;
            setSchedNotice(null);
            try {
              const list = await createGrabberSchedule({
                url: schedUrl.trim(),
                label: schedLabel.trim() || schedUrl.trim(),
                preset: schedPreset,
                targetLibrary:
                  schedPreset === 'shorts-vertical'
                    ? 'gallery'
                    : schedPreset === 'audio-mp3'
                    ? 'music'
                    : 'youtube',
                intervalHours: schedHours,
              });
              setSchedules(list);
              setSchedUrl('');
              setSchedLabel('');
            } catch (err) {
              setSchedNotice(err instanceof Error ? err.message : 'Failed to save schedule');
            }
          }}
          className="grid grid-cols-1 gap-2.5 sm:grid-cols-12"
        >
          <input
            type="url"
            required
            value={schedUrl}
            onChange={(e) => setSchedUrl(e.target.value)}
            placeholder="Channel or Playlist URL"
            className="h-9 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs text-[#F1F5F9] sm:col-span-4"
          />
          <input
            type="text"
            value={schedLabel}
            onChange={(e) => setSchedLabel(e.target.value)}
            placeholder="Label (optional)"
            className="h-9 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs text-[#F1F5F9] sm:col-span-2"
          />
          <select
            aria-label="Schedule Format Preset"
            value={schedPreset}
            onChange={(e) =>
              setSchedPreset(e.target.value as 'best-mp4' | 'audio-mp3' | 'shorts-vertical')
            }
            className="h-9 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-2 text-xs text-[#F1F5F9] sm:col-span-2"
          >
            <option value="best-mp4">Best MP4</option>
            <option value="audio-mp3">Audio MP3</option>
            <option value="shorts-vertical">Shorts</option>
          </select>
          <select
            aria-label="Sync Interval"
            value={schedHours}
            onChange={(e) => setSchedHours(Number(e.target.value))}
            className="h-9 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-2 font-mono-data text-xs text-[#F1F5F9] sm:col-span-2"
          >
            <option value={6}>Every 6h</option>
            <option value={12}>Every 12h</option>
            <option value={24}>Every 24h</option>
            <option value={168}>Weekly</option>
          </select>
          <button
            type="submit"
            className="inline-flex h-9 items-center justify-center gap-1 rounded-lg bg-[#2563EB] px-3 text-xs font-medium text-white hover:bg-[#3B82F6] sm:col-span-2 whitespace-nowrap shrink-0"
          >
            <Plus size={13} /> Add
          </button>
        </form>

        {schedNotice && <p className="text-xs text-cyan-300">{schedNotice}</p>}

        {schedules.length > 0 && (
          <div className="space-y-2">
            {schedules.map((s) => (
              <div
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3.5 py-2.5 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-[#F1F5F9]">{s.label}</p>
                  <p className="font-mono-data truncate text-[11px] text-[#64748B]">
                    {s.preset} · every {s.intervalHours}h {s.lastStatus ? `· ${s.lastStatus}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const list = await runGrabberScheduleNow(s.id);
                        setSchedules(list);
                        setSchedNotice(`Triggered sync for ${s.label}`);
                        void loadServerQueue();
                      } catch (err) {
                        setSchedNotice(err instanceof Error ? err.message : 'Sync failed');
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded border border-[#1E293B] bg-[#121824] px-2.5 py-1 text-[11px] text-cyan-300 hover:border-cyan-500/40 whitespace-nowrap shrink-0"
                  >
                    <Play size={11} /> Sync Now
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const list = await deleteGrabberSchedule(s.id);
                      setSchedules(list);
                    }}
                    className="p-1 text-[#64748B] hover:text-rose-400"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
