import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FolderOpen,
  RefreshCw,
  Server,
  Tv,
  Youtube,
} from 'lucide-react';
import { BridgeSettings, BridgeVerifyResponse } from '../types/omnigrid';

interface SettingsViewProps {
  settings: BridgeSettings;
  connectedServer: BridgeVerifyResponse | null;
  connectionError: string | null;
  isConnecting: boolean;
  isSyncingLiveTv: boolean;
  localItemCount: number;
  liveTvChannelCount: number;
  liveTvProgramCount: number;
  onSaveAndTest: (next: BridgeSettings) => Promise<void>;
  onSaveSourcesAndLiveTv: (next: BridgeSettings) => Promise<void>;
  onOpenLocalFiles: () => void;
  onOpenYouTubeFolder: () => void;
  onClearLocalFiles: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  connectedServer,
  connectionError,
  isConnecting,
  isSyncingLiveTv,
  localItemCount,
  liveTvChannelCount,
  liveTvProgramCount,
  onSaveAndTest,
  onSaveSourcesAndLiveTv,
  onOpenLocalFiles,
  onOpenYouTubeFolder,
  onClearLocalFiles,
}) => {
  const [draft, setDraft] = useState<BridgeSettings>(settings);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSaveAndTest(draft);
  };

  const handleSaveSources = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSaveSourcesAndLiveTv(draft);
  };

  return (
    <div className="max-w-3xl space-y-8 pb-10">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#F1F5F9]">
          Server, Library Folders & Live TV Settings
        </h1>
        <p className="text-sm text-[#94A3B8]">
          Connect OmniGrid 3.0 to an upstream MediaGrabber v2.3+ server, set your YouTube download
          folder, and configure Live TV M3U & XMLTV EPG sources.
        </p>
      </div>

      {/* MediaGrabber Companion Connection Form */}
      <form
        onSubmit={handleSubmit}
        className="space-y-5 rounded-xl border border-[#1E293B] bg-[#111622] p-6"
      >
        <div className="flex items-center gap-3 border-b border-[#1E293B] pb-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#2563EB]/15 text-[#2563EB]">
            <Server size={20} />
          </div>
          <div>
            <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
              MediaGrabber Companion Bridge
            </h2>
            <p className="text-xs text-[#94A3B8]">
              Authenticates via `Authorization: Bearer &lt;token&gt;` against `/api/omnigrid/verify`.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <label htmlFor="bridge-url" className="block text-xs font-medium text-[#94A3B8]">
              MediaGrabber Server URL
            </label>
            <input
              id="bridge-url"
              type="url"
              required
              value={draft.serverUrl}
              onChange={(e) => setDraft({ ...draft, serverUrl: e.target.value })}
              placeholder="http://127.0.0.1:3000"
              className="h-10 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-sm text-[#F1F5F9]"
            />
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <label htmlFor="bridge-token" className="block text-xs font-medium text-[#94A3B8]">
              Scoped API Token (`mg_...`)
            </label>
            <input
              id="bridge-token"
              type="password"
              value={draft.token}
              onChange={(e) => setDraft({ ...draft, token: e.target.value })}
              placeholder="mg_..."
              className="h-10 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-sm text-[#F1F5F9]"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="poll-interval" className="block text-xs font-medium text-[#94A3B8]">
              Radio ICY Poll Interval (seconds)
            </label>
            <input
              id="poll-interval"
              type="number"
              min={8}
              max={60}
              value={draft.radioPollIntervalSec}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  radioPollIntervalSec: Math.max(8, Math.min(60, Number(e.target.value) || 12)),
                })
              }
              className="h-10 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-sm text-[#F1F5F9]"
            />
          </div>

          <div className="flex flex-col justify-end gap-2">
            <label className="flex items-center gap-2 text-sm text-[#F1F5F9]">
              <input
                type="checkbox"
                checked={draft.useRelay}
                onChange={(e) => setDraft({ ...draft, useRelay: e.target.checked })}
                className="h-4 w-4 accent-[#2563EB]"
              />
              Use OmniGrid Express Relay (for remote CORS)
            </label>
            <label className="flex items-center gap-2 text-sm text-[#F1F5F9]">
              <input
                type="checkbox"
                checked={draft.autoConnect}
                onChange={(e) => setDraft({ ...draft, autoConnect: e.target.checked })}
                className="h-4 w-4 accent-[#2563EB]"
              />
              Auto-sync catalog on launch
            </label>
          </div>
        </div>

        {connectionError && (
          <div className="flex items-start gap-2.5 rounded-lg border border-red-500/30 bg-red-950/20 p-3 text-xs text-red-200">
            <AlertCircle size={16} className="mt-0.5 shrink-0 text-red-400" />
            <span>{connectionError}</span>
          </div>
        )}

        {connectedServer && !connectionError && (
          <div className="space-y-3 rounded-lg border border-emerald-500/30 bg-emerald-950/15 p-4 text-xs">
            <div className="flex items-center gap-2 font-medium text-emerald-300">
              <CheckCircle2 size={16} />
              <span>
                Verified {connectedServer.engine} {connectedServer.version} · Token "
                {connectedServer.token_name}" ({connectedServer.scope} scope)
              </span>
            </div>
            <div className="grid grid-cols-1 gap-1.5 font-mono-data text-[#94A3B8] sm:grid-cols-2">
              {Object.entries(connectedServer.libraries || {}).map(([key, val]) => (
                <div key={key} className="truncate">
                  {key}: <span className="text-[#F1F5F9]">{val}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex justify-end border-t border-[#1E293B] pt-4">
          <button
            type="submit"
            disabled={isConnecting}
            className="inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw size={15} className={isConnecting ? 'animate-spin' : ''} />
            {isConnecting ? 'Verifying Bridge...' : 'Verify & Sync Catalog'}
          </button>
        </div>
      </form>

      {/* YouTube Folder & Live TV Tuners Card */}
      <form
        onSubmit={handleSaveSources}
        className="space-y-5 rounded-xl border border-[#1E293B] bg-[#111622] p-6"
      >
        <div className="flex items-center gap-3 border-b border-[#1E293B] pb-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#EF4444]/15 text-[#EF4444]">
            <Youtube size={20} />
          </div>
          <div>
            <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
              YouTube Folder & Live TV Tuners
            </h2>
            <p className="text-xs text-[#94A3B8]">
              Set the YouTube folder name/path (auto-groups channel subfolders) and attach M3U /
              XMLTV EPG feeds for Live TV.
            </p>
          </div>
        </div>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="yt-folder" className="block text-xs font-medium text-[#94A3B8]">
                YouTube Download Folder Name or Path
              </label>
              {connectedServer?.libraries?.youtube && (
                <button
                  type="button"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      youtubeFolderName: connectedServer.libraries.youtube || 'YouTube',
                    })
                  }
                  className="font-mono-data text-[11px] text-[#38BDF8] hover:underline"
                >
                  Use MediaGrabber path: {connectedServer.libraries.youtube}
                </button>
              )}
            </div>
            <div className="flex gap-2">
              <input
                id="yt-folder"
                type="text"
                value={draft.youtubeFolderName}
                onChange={(e) => setDraft({ ...draft, youtubeFolderName: e.target.value })}
                placeholder="YouTube (e.g. /media/YouTube or C:\MediaGrabber\YouTube)"
                className="h-10 min-w-0 flex-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-sm text-[#F1F5F9]"
              />
              <button
                type="button"
                onClick={onOpenYouTubeFolder}
                className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3.5 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D] whitespace-nowrap shrink-0"
              >
                <FolderOpen size={14} className="text-[#EF4444]" />
                Load Local YouTube Folder
              </button>
            </div>
            <p className="text-[11px] text-[#94A3B8]">
              Works with Linux and Windows paths (e.g. `YouTube/MKBHD/...` or `YouTube\MKBHD\...`).
              Subfolders are detected as channels and enriched with live YouTube avatars, banners,
              subscribers, and uploads.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 border-t border-[#1E293B] pt-4 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <div className="flex items-center gap-2">
                <Tv size={14} className="text-[#2563EB]" />
                <label htmlFor="m3u-url" className="block text-xs font-medium text-[#94A3B8]">
                  Live TV M3U / M3U8 Tuner Playlist URL
                </label>
              </div>
              <input
                id="m3u-url"
                type="url"
                value={draft.liveTvM3uUrl}
                onChange={(e) => setDraft({ ...draft, liveTvM3uUrl: e.target.value })}
                placeholder="https://example.com/channels.m3u8"
                className="h-10 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-xs text-[#F1F5F9]"
              />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label htmlFor="epg-url" className="block text-xs font-medium text-[#94A3B8]">
                Live TV XMLTV Guide (EPG) URL
              </label>
              <input
                id="epg-url"
                type="url"
                value={draft.liveTvEpgUrl}
                onChange={(e) => setDraft({ ...draft, liveTvEpgUrl: e.target.value })}
                placeholder="https://example.com/epg.xml"
                className="h-10 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-xs text-[#F1F5F9]"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1E293B] pt-4">
          <p className="font-mono-data text-xs text-[#94A3B8]">
            Live TV: {liveTvChannelCount} channels · {liveTvProgramCount} EPG listings
          </p>
          <button
            type="submit"
            disabled={isSyncingLiveTv}
            className="inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw size={15} className={isSyncingLiveTv ? 'animate-spin' : ''} />
            {isSyncingLiveTv ? 'Syncing Sources...' : 'Save Folder & Sync Live TV'}
          </button>
        </div>
      </form>

      {/* Local Media Files Card */}
      <section className="flex flex-col justify-between gap-4 rounded-xl border border-[#1E293B] bg-[#111622] p-6 sm:flex-row sm:items-center">
        <div className="space-y-1">
          <h2 className="font-display text-base font-semibold text-[#F1F5F9]">Local Media Files</h2>
          <p className="text-xs text-[#94A3B8]">
            Load `.mp4`, `.mkv`, `.flac`, `.mp3`, `.lrc`, `.epub`, `.cbz`, `.pdf`, or `.m4b` files
            directly from your device. Currently loaded:{' '}
            <span className="font-mono-data text-[#F1F5F9]">{localItemCount}</span> items.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {localItemCount > 0 && (
            <button
              type="button"
              onClick={onClearLocalFiles}
              className="rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 py-2 text-xs font-medium text-[#94A3B8] hover:text-white whitespace-nowrap shrink-0"
            >
              Clear Local
            </button>
          )}
          <button
            type="button"
            onClick={onOpenLocalFiles}
            className="inline-flex items-center gap-2 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-4 py-2 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D] whitespace-nowrap shrink-0"
          >
            <FolderOpen size={15} />
            Select Media Files
          </button>
        </div>
      </section>
    </div>
  );
};
