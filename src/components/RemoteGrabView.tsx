import React, { useState } from 'react';
import { CheckCircle2, DownloadCloud, AlertCircle, Send } from 'lucide-react';
import { BridgeSettings, BridgeVerifyResponse } from '../types/omnigrid';
import { grabMedia } from '../services/bridge';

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
  const [embedSubtitles, setEmbedSubtitles] = useState(true);
  const [sponsorBlock, setSponsorBlock] = useState(true);
  const [playlistMode, setPlaylistMode] = useState<'single' | 'playlist'>('single');
  const [submitting, setSubmitting] = useState(false);
  const [history, setHistory] = useState<GrabHistoryItem[]>([]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const lines = urlInput
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return;

    setSubmitting(true);
    try {
      const payload =
        lines.length === 1
          ? {
              url: lines[0],
              mode,
              options: {
                embed_subtitles: embedSubtitles,
                sponsorblock: sponsorBlock,
                playlist_mode: playlistMode,
              },
            }
          : {
              urls: lines,
              mode,
              options: {
                embed_subtitles: embedSubtitles,
                sponsorblock: sponsorBlock,
                playlist_mode: playlistMode,
              },
            };

      const res = await grabMedia(bridgeSettings, payload);
      setHistory((prev) => [
        {
          id: `${Date.now()}`,
          urls: lines,
          mode,
          status: 'queued',
          message:
            typeof res.message === 'string'
              ? res.message
              : `Queued ${lines.length} ${mode} job${lines.length > 1 ? 's' : ''} in MediaGrabber.`,
          timestamp: new Date().toLocaleTimeString(),
        },
        ...prev,
      ]);
      setUrlInput('');
      setTimeout(() => onRefreshCatalog(), 2500);
    } catch (err) {
      setHistory((prev) => [
        {
          id: `${Date.now()}`,
          urls: lines,
          mode,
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
              placeholder="https://www.youtube.com/watch?v=..."
              className="w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] p-3 font-mono-data text-sm text-[#F1F5F9] placeholder:text-[#94A3B8]/50"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
                    {item.mode.toUpperCase()} · {item.urls[0]}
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
