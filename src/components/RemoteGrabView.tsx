import React, { useMemo, useState } from 'react';
import { CheckCircle2, DownloadCloud, AlertCircle, Send, Sparkles } from 'lucide-react';
import { BridgeSettings, BridgeVerifyResponse } from '../types/omnigrid';
import { grabMedia } from '../services/bridge';
import { isShortOrSocialVideoUrl } from '../utils/format';

interface RemoteGrabViewProps {
  bridgeSettings: BridgeSettings;
  connectedServer: BridgeVerifyResponse | null;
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
  onGoToSettings,
  onRefreshCatalog,
}) => {
  const [urlInput, setUrlInput] = useState('');
  const [mode, setMode] = useState<'video' | 'audio'>('video');
  const [destinationMode, setDestinationMode] = useState<'auto' | 'gallery' | 'youtube'>('auto');
  const [embedSubtitles, setEmbedSubtitles] = useState(true);
  const [sponsorBlock, setSponsorBlock] = useState(true);
  const [playlistMode, setPlaylistMode] = useState<'single' | 'playlist'>('single');
  const [submitting, setSubmitting] = useState(false);
  const [history, setHistory] = useState<GrabHistoryItem[]>([]);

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
            <label htmlFor="grab-urls" className="block text-sm font-medium text-[#F1F5F9]">
              Media URL(s) (one per line for batch)
            </label>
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
              <span className="block text-xs font-medium text-[#94A3B8]">Download Mode</span>
              <div className="flex gap-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] p-1">
                {(['video', 'audio'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMode(m)}
                    className={`flex-1 rounded-md py-1.5 text-xs font-medium capitalize transition-colors ${
                      mode === m
                        ? 'bg-[#2563EB] text-white'
                        : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                    }`}
                  >
                    {m}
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
          <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
            Recent Submissions
          </h2>
          <div className="space-y-2">
            {history.map((item) => (
              <div
                key={item.id}
                className="flex items-start gap-3 rounded-xl border border-[#1E293B] bg-[#111622] p-4"
              >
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
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
