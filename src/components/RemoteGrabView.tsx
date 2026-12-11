import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Clipboard,
  DownloadCloud,
  Play,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { BridgeSettings, BridgeVerifyResponse, GrabberSchedule } from '../types/omnigrid';
import { grabMedia } from '../services/bridge';
import {
  createGrabberSchedule,
  deleteGrabberSchedule,
  fetchGrabberSchedules,
  runGrabberScheduleNow,
} from '../services/bridge-pro';
import { isShortOrSocialVideoUrl } from '../utils/format';

interface RemoteGrabViewProps {
  bridgeSettings: BridgeSettings;
  connectedServer: BridgeVerifyResponse | null;
  initialUrl?: string;
  onClearInitialUrl?: () => void;
  onGoToSettings: () => void;
  onRefreshCatalog: () => void;
}

interface GrabHistoryItem {
  id: string;
  urls: string[];
  mode: 'video' | 'audio';
  destination: 'gallery' | 'youtube';
  status: 'queued' | 'error';
  message: string;
  timestamp: string;
}

export const RemoteGrabView: React.FC<RemoteGrabViewProps> = ({
  bridgeSettings,
  connectedServer,
  initialUrl,
  onClearInitialUrl,
  onGoToSettings,
  onRefreshCatalog,
}) => {
  const [urlInput, setUrlInput] = useState(initialUrl || '');
  const [mode, setMode] = useState<'video' | 'audio'>('video');
  const [formatPreset, setFormatPreset] = useState<'best-mp4' | 'audio-mp3' | 'shorts-vertical'>('best-mp4');
  const [destinationMode, setDestinationMode] = useState<'auto' | 'gallery' | 'youtube'>('auto');
  const [embedSubtitles, setEmbedSubtitles] = useState(true);
  const [sponsorBlock, setSponsorBlock] = useState(true);
  const [playlistMode, setPlaylistMode] = useState<'single' | 'playlist'>('single');
  const [submitting, setSubmitting] = useState(false);
  const [history, setHistory] = useState<GrabHistoryItem[]>([]);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);

  // Scheduled Channel / Playlist Auto-Sync
  const [schedules, setSchedules] = useState<GrabberSchedule[]>([]);
  const [schedUrl, setSchedUrl] = useState('');
  const [schedLabel, setSchedLabel] = useState('');
  const [schedPreset, setSchedPreset] = useState<'best-mp4' | 'audio-mp3' | 'shorts-vertical'>('best-mp4');
  const [schedHours, setSchedHours] = useState(24);
  const [schedNotice, setSchedNotice] = useState<string | null>(null);

  useEffect(() => {
    if (initialUrl) {
      setUrlInput(initialUrl);
      onClearInitialUrl?.();
    }
  }, [initialUrl, onClearInitialUrl]);

  useEffect(() => {
    fetchGrabberSchedules().then(setSchedules);
  }, []);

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

  const sendBatch = async (urls: string[], targetLibrary: 'gallery' | 'youtube') => {
    const isShortTarget = targetLibrary === 'gallery';
    const payload =
      urls.length === 1
        ? {
            url: urls[0],
            mode,
            target_library: targetLibrary,
            options: {
              embed_subtitles: embedSubtitles,
              sponsorblock: sponsorBlock,
              playlist_mode: playlistMode,
              target_library: targetLibrary,
              destination: targetLibrary,
              is_short: isShortTarget,
            },
          }
        : {
            urls,
            mode,
            target_library: targetLibrary,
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
    setHistory((prev) => [
      {
        id: `${Date.now()}_${targetLibrary}`,
        urls,
        mode,
        destination: targetLibrary,
        status: 'queued',
        message:
          typeof res.message === 'string'
            ? res.message
            : `Queued ${urls.length} ${mode} job${urls.length > 1 ? 's' : ''} → ${
                isShortTarget ? 'Gallery & Shorts' : 'YouTube Library'
              }.`,
        timestamp: new Date().toLocaleTimeString(),
      },
      ...prev,
    ]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (parsedUrls.length === 0) return;

    setSubmitting(true);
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
        const chosenTarget: 'gallery' | 'youtube' =
          destinationMode === 'gallery' ? 'gallery' : 'youtube';
        await sendBatch(parsedUrls, chosenTarget);
      }

      setUrlInput('');
      setTimeout(() => onRefreshCatalog(), 2500);
    } catch (err) {
      setHistory((prev) => [
        {
          id: `${Date.now()}`,
          urls: parsedUrls,
          mode,
          destination:
            destinationMode === 'gallery' ||
            (destinationMode === 'auto' && detectedShortUrls.length > 0)
              ? 'gallery'
              : 'youtube',
          status: 'error',
          message: err instanceof Error ? err.message : 'Failed to submit grab request.',
          timestamp: new Date().toLocaleTimeString(),
        },
        ...prev,
      ]);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6 pb-8">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#F1F5F9]">Remote Grab Queue</h1>
        <p className="text-sm text-[#94A3B8]">
          Queue video or audio downloads directly to your MediaGrabber v2.3 server (`POST /api/omnigrid/grab`).
        </p>
      </div>

      {!connectedServer ? (
        <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-8 text-center">
          <DownloadCloud size={28} className="mx-auto text-[#2563EB]" />
          <h2 className="font-display mt-3 text-base font-semibold text-[#F1F5F9]">
            MediaGrabber Bridge Not Connected
          </h2>
          <p className="mt-1 text-sm text-[#94A3B8]">
            Configure your MediaGrabber server URL and `mg_...` API token with `download` or
            `admin` scope to queue remote grabs.
          </p>
          <button
            type="button"
            onClick={onGoToSettings}
            className="mt-5 rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-medium text-white hover:bg-[#1D4ED8]"
          >
            Open Bridge Settings
          </button>
        </div>
      ) : !connectedServer.can_download ? (
        <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-5 text-sm text-amber-200">
          Your connected token (`{connectedServer.token_name}`) has `{connectedServer.scope}` scope
          and cannot queue downloads. Generate a token with `download` or `admin` scope in
          MediaGrabber.
        </div>
      ) : (
        <form
          onSubmit={handleSubmit}
          className="space-y-5 rounded-xl border border-[#1E293B] bg-[#111622] p-6"
        >
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="grab-urls" className="block text-sm font-medium text-[#F1F5F9]">
                Media URL(s) (one per line for batch)
              </label>
              <div className="flex items-center gap-2">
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
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-2.5 py-1 text-xs font-medium text-[#38BDF8] hover:border-[#38BDF8]"
                >
                  <Clipboard size={12} />
                  Paste Clipboard
                </button>
                {urlInput.trim().length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setUrlInput('');
                      setPasteNotice(null);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-2.5 py-1 text-xs font-medium text-[#94A3B8] hover:text-white"
                  >
                    <X size={12} />
                    Clear
                  </button>
                )}
              </div>
            </div>
            {pasteNotice && (
              <p className="text-xs text-amber-300">{pasteNotice}</p>
            )}
            <textarea
              id="grab-urls"
              rows={4}
              required
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://www.youtube.com/watch?v=... or /shorts/... or https://www.tiktok.com/..."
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
              <span className="block text-xs font-medium text-[#94A3B8]">Format Preset</span>
              <div className="flex gap-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] p-1">
                {(
                  [
                    { id: 'best-mp4', label: 'Best MP4', mode: 'video', dest: 'auto' },
                    { id: 'audio-mp3', label: 'Audio MP3', mode: 'audio', dest: 'youtube' },
                    { id: 'shorts-vertical', label: 'Shorts', mode: 'video', dest: 'gallery' },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setFormatPreset(p.id);
                      setMode(p.mode);
                      setDestinationMode(p.dest);
                    }}
                    className={`flex-1 rounded-md py-1.5 text-xs font-medium transition-colors ${
                      formatPreset === p.id
                        ? 'bg-[#2563EB] text-white'
                        : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-[#94A3B8]">Playlist Handling</span>
              <div className="flex gap-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] p-1">
                {(['single', 'playlist'] as const).map((pm) => (
                  <button
                    key={pm}
                    type="button"
                    onClick={() => setPlaylistMode(pm)}
                    className={`flex-1 rounded-md py-1.5 text-xs font-medium capitalize transition-colors ${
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

            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-[#94A3B8]">Destination Folder</span>
              <div className="flex gap-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] p-1">
                {(
                  [
                    { id: 'auto', label: 'Auto' },
                    { id: 'gallery', label: 'Gallery' },
                    { id: 'youtube', label: 'YouTube' },
                  ] as const
                ).map((dest) => (
                  <button
                    key={dest.id}
                    type="button"
                    onClick={() => setDestinationMode(dest.id)}
                    className={`flex-1 rounded-md py-1.5 text-xs font-medium transition-colors ${
                      destinationMode === dest.id
                        ? dest.id === 'gallery'
                          ? 'bg-[#EC4899] text-white'
                          : 'bg-[#2563EB] text-white'
                        : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                    }`}
                  >
                    {dest.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-6 pt-1">
            <label className="flex items-center gap-2 text-sm text-[#F1F5F9]">
              <input
                type="checkbox"
                checked={embedSubtitles}
                onChange={(e) => setEmbedSubtitles(e.target.checked)}
                className="h-4 w-4 accent-[#2563EB]"
              />
              Embed Subtitles
            </label>
            <label className="flex items-center gap-2 text-sm text-[#F1F5F9]">
              <input
                type="checkbox"
                checked={sponsorBlock}
                onChange={(e) => setSponsorBlock(e.target.checked)}
                className="h-4 w-4 accent-[#2563EB]"
              />
              SponsorBlock Cut
            </label>
          </div>

          <div className="flex justify-end border-t border-[#1E293B] pt-4">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Send size={15} />
              {submitting ? 'Queueing...' : 'Send to MediaGrabber'}
            </button>
          </div>
        </form>
      )}

      {history.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
              Recent Submissions
            </h2>
            <button
              type="button"
              onClick={() => setHistory([])}
              className="inline-flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 py-1 text-xs font-medium text-[#94A3B8] hover:text-white"
            >
              <Trash2 size={12} />
              Clear History
            </button>
          </div>
          <div className="space-y-2">
            {history.map((item) => (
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
                      {item.mode.toUpperCase()} →{' '}
                      {item.destination === 'gallery' ? 'GALLERY' : 'YOUTUBE'} · {item.urls[0]}
                      {item.urls.length > 1 ? ` (+${item.urls.length - 1} more)` : ''} ·{' '}
                      {item.timestamp}
                    </p>
                  </div>
                </div>
                {item.status === 'error' && (
                  <button
                    type="button"
                    onClick={() => sendBatch(item.urls, item.destination)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-950/30 px-2.5 py-1 text-xs font-medium text-amber-200 hover:bg-amber-900/40"
                  >
                    <RotateCcw size={12} />
                    Retry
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
              Scheduled Channel & Playlist Auto-Sync
            </h2>
            <p className="text-xs text-[#94A3B8]">
              Track recurring YouTube channels or playlists and sync new videos automatically.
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
                targetLibrary: schedPreset === 'shorts-vertical' ? 'gallery' : schedPreset === 'audio-mp3' ? 'music' : 'youtube',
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
            onChange={(e) => setSchedPreset(e.target.value as 'best-mp4' | 'audio-mp3' | 'shorts-vertical')}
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
            className="inline-flex h-9 items-center justify-center gap-1 rounded-lg bg-[#2563EB] px-3 text-xs font-medium text-white hover:bg-[#3B82F6] sm:col-span-2"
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
                      } catch (err) {
                        setSchedNotice(err instanceof Error ? err.message : 'Sync failed');
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded border border-[#1E293B] bg-[#121824] px-2.5 py-1 text-[11px] text-cyan-300 hover:border-cyan-500/40"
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
