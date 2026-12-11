import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  DownloadCloud,
  ExternalLink,
  GitBranch,
  PackageCheck,
  RefreshCw,
  Rocket,
  RotateCw,
  Sparkles,
  Terminal,
  XCircle,
} from 'lucide-react';
import { UpdateChannel, UpdateCheckReport } from '../types/omnigrid';
import {
  applyServerUpdate,
  checkForUpdates,
  saveUpdateChannelConfig,
  UpdateApplyResult,
} from '../services/bridge-mega';

export const UpdateAndInstallCard: React.FC = () => {
  const [report, setReport] = useState<UpdateCheckReport | null>(null);
  const [repoInput, setRepoInput] = useState('ai-mayhemyt/omnigrid');
  const [channel, setChannel] = useState<UpdateChannel>('release');
  const [checking, setChecking] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applyResult, setApplyResult] = useState<UpdateApplyResult | null>(null);
  const [refreshingPwa, setRefreshingPwa] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [installTab, setInstallTab] = useState<'linux' | 'windows' | 'upgrade' | 'pwa'>('linux');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleApplyServerUpdate = async () => {
    setApplying(true);
    setErrorMsg(null);
    setApplyResult(null);
    try {
      const res = await applyServerUpdate(channel, repoInput.trim() || undefined);
      setApplyResult(res);
      if (res.ok) {
        void runCheck(repoInput.trim() || undefined);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to run server update.');
    } finally {
      setApplying(false);
    }
  };

  const handleRefreshPwaApp = async () => {
    setRefreshingPwa(true);
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.update().catch(() => {})));
        await Promise.all(regs.map((r) => r.unregister().catch(() => {})));
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k).catch(() => {})));
      }
    } catch {
      // Ignore cache API restrictions
    } finally {
      window.location.reload();
    }
  };

  const runCheck = async (overrideRepo?: string) => {
    setChecking(true);
    setErrorMsg(null);
    try {
      const res = await checkForUpdates(overrideRepo);
      setReport(res);
      setRepoInput(res.repo);
      setChannel(res.preferredChannel);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to check for updates.');
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    void runCheck();
  }, []);

  const handleChannelChange = async (next: UpdateChannel) => {
    setChannel(next);
    try {
      const saved = await saveUpdateChannelConfig(next, repoInput.trim() || undefined);
      setChannel(saved.preferredChannel);
      setRepoInput(saved.repo);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save update channel.');
    }
  };

  const copyCommand = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
    } catch {
      // Clipboard blocked in restricted iframe
    }
  };

  const repoSlug = repoInput.trim() || 'ai-mayhemyt/omnigrid';
  const latestReleaseTag = report?.release?.version || 'latest';

  const commandBlocks: Record<
    'linux' | 'windows' | 'upgrade' | 'pwa',
    Array<{ id: string; label: string; code: string }>
  > = {
    linux: [
      {
        id: 'lin-deps',
        label: '1. Install Node.js 20+, FFmpeg & AMD VA-API drivers (Ubuntu / Debian)',
        code: `sudo apt update\nsudo apt install -y git curl ffmpeg mesa-va-drivers vainfo\nsudo usermod -aG render,video "$USER"`,
      },
      {
        id: 'lin-build',
        label: '2. Clone & build OmniGrid',
        code: `git clone https://github.com/${repoSlug}.git\ncd ${repoSlug.split('/').pop() || 'omnigrid'}\nnpm install && npm run build`,
      },
      {
        id: 'lin-run',
        label: '3. Start 24/7 systemd service on port 8080',
        code: `sudo PORT=8080 bash scripts/install-service.sh\n# Or foreground test:\nPORT=8080 npm start`,
      },
    ],
    windows: [
      {
        id: 'win-build',
        label: '1. PowerShell: Install dependencies & build (requires Node.js 20+ & FFmpeg in PATH)',
        code: `git clone https://github.com/${repoSlug}.git\ncd ${repoSlug.split('/').pop() || 'omnigrid'}\nnpm install\nnpm run build`,
      },
      {
        id: 'win-bg',
        label: '2. Launch OmniGrid in the background on port 8080',
        code: `powershell -ExecutionPolicy Bypass -File scripts\\start-background.ps1 -Port 8080\n# Stop later with:\npowershell -ExecutionPolicy Bypass -File scripts\\stop-background.ps1`,
      },
    ],
    upgrade: [
      {
        id: 'upg-rel',
        label: 'Switch / Update to Full Release (Stable)',
        code: `git fetch --tags origin\ngit checkout ${latestReleaseTag === 'latest' ? '$(git describe --tags "$(git rev-list --tags --max-count=1)")' : latestReleaseTag}\nnpm install && npm run build\n# Restart service (preserves ~/.omnigrid saved media & settings)`,
      },
      {
        id: 'upg-nightly',
        label: 'Switch / Update to Nightly (Latest main branch commits)',
        code: `git checkout main\ngit pull origin main\nnpm install && npm run build\n# Restart service (preserves ~/.omnigrid saved media & settings)`,
      },
    ],
    pwa: [
      {
        id: 'pwa-notes',
        label: 'Install OmniGrid App on Desktop, iPhone/iPad & Android',
        code: `# Chrome / Edge (Desktop & Android): Click "Install App" in OmniGrid's left sidebar or address bar.\n# Safari (iPhone / iPad): Tap Share -> "Add to Home Screen" for full-screen CarPlay/standalone launch.`,
      },
    ],
  };

  return (
    <section className="space-y-5 rounded-xl border border-[#1E293B] bg-[#111622] p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E293B] pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#06B6D4]/15 text-[#06B6D4]">
            <Rocket size={20} />
          </div>
          <div>
            <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
              Updates (Full Release &amp; Nightly) &amp; Install Guide
            </h2>
            <p className="text-xs text-[#94A3B8]">
              Track stable Full Releases or Nightly development builds and view setup commands for Linux, Windows &amp; PWA.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={refreshingPwa}
            onClick={() => void handleRefreshPwaApp()}
            title="Clear cached service worker assets and load newest UI"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs font-medium text-[#CBD5E1] hover:border-[#06B6D4] hover:text-white disabled:opacity-50"
          >
            <RotateCw size={13} className={refreshingPwa ? 'animate-spin' : ''} />
            {refreshingPwa ? 'Refreshing App...' : 'Refresh PWA App'}
          </button>

          <button
            type="button"
            disabled={applying}
            onClick={() => void handleApplyServerUpdate()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#06B6D4] px-3.5 text-xs font-semibold text-[#07090F] hover:bg-[#22D3EE] disabled:opacity-50"
          >
            <DownloadCloud size={13} className={applying ? 'animate-pulse' : ''} />
            {applying
              ? 'Updating Server...'
              : `1-Click Update (${channel === 'nightly' ? 'Nightly' : 'Release'})`}
          </button>

          <button
            type="button"
            disabled={checking}
            onClick={() => void runCheck(repoInput.trim() || undefined)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50"
          >
            <RefreshCw size={13} className={checking ? 'animate-spin' : ''} />
            {checking ? 'Checking...' : 'Check for Updates'}
          </button>
        </div>
      </div>

      {/* Repo & Channel Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1E293B] bg-[#0A0D14] p-3.5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-medium text-[#94A3B8]">Installed:</span>
          <span className="rounded-md border border-[#1E293B] bg-[#111622] px-2.5 py-1 font-mono-data font-semibold text-[#F1F5F9]">
            v{report?.currentVersion || '3.0.0'}
            {report?.currentCommit ? ` (${report.currentCommit})` : ''}
          </span>
          <div className="flex items-center rounded-lg border border-[#1E293B] bg-[#111622] p-0.5">
            <button
              type="button"
              onClick={() => void handleChannelChange('release')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                channel === 'release'
                  ? 'bg-[#2563EB] text-white'
                  : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              <PackageCheck size={13} />
              Full Release
            </button>
            <button
              type="button"
              onClick={() => void handleChannelChange('nightly')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                channel === 'nightly'
                  ? 'bg-[#7C3AED] text-white'
                  : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              <Sparkles size={13} />
              Nightly
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <GitBranch size={13} className="text-[#64748B]" />
          <input
            type="text"
            value={repoInput}
            onChange={(e) => setRepoInput(e.target.value)}
            placeholder="owner/repo"
            className="h-8 w-52 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 font-mono-data text-xs text-white"
          />
          <button
            type="button"
            onClick={async () => {
              await handleChannelChange(channel);
              await runCheck(repoInput.trim());
            }}
            className="h-8 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 text-xs text-[#38BDF8] hover:border-[#38BDF8]"
          >
            Save Repo
          </button>
        </div>
      </div>

      {/* Release & Nightly Feed Comparison */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div
          className={`space-y-2 rounded-xl border p-4 ${
            channel === 'release'
              ? 'border-[#2563EB]/60 bg-[#0A0D14]'
              : 'border-[#1E293B] bg-[#0A0D14]/70'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-[#F1F5F9]">
              <PackageCheck size={14} className="text-[#38BDF8]" />
              Full Release Channel
            </span>
            {report?.release ? (
              report.release.updateAvailable ? (
                <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                  Update Available ({report.release.version})
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                  <CheckCircle2 size={11} /> Up to date
                </span>
              )
            ) : (
              <span className="text-[11px] text-[#64748B]">No stable tag published</span>
            )}
          </div>
          {report?.release ? (
            <>
              <p className="font-mono-data text-xs font-bold text-white">
                {report.release.title}
              </p>
              {report.release.notes && (
                <p className="line-clamp-3 text-[11px] text-[#94A3B8]">{report.release.notes}</p>
              )}
              <a
                href={report.release.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#38BDF8] hover:underline"
              >
                View Release on GitHub <ExternalLink size={11} />
              </a>
            </>
          ) : (
            <p className="text-[11px] text-[#94A3B8]">
              Stable tagged builds appear here when a release tag is published on GitHub.
            </p>
          )}
        </div>

        <div
          className={`space-y-2 rounded-xl border p-4 ${
            channel === 'nightly'
              ? 'border-[#7C3AED]/60 bg-[#0A0D14]'
              : 'border-[#1E293B] bg-[#0A0D14]/70'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-[#F1F5F9]">
              <Sparkles size={14} className="text-[#A78BFA]" />
              Nightly Channel
            </span>
            {report?.nightly ? (
              report.nightly.updateAvailable ? (
                <span className="rounded-full bg-[#7C3AED]/25 px-2 py-0.5 text-[10px] font-semibold text-[#C4B5FD]">
                  New Build ({report.nightly.version})
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                  <CheckCircle2 size={11} /> Up to date
                </span>
              )
            ) : (
              <span className="text-[11px] text-[#64748B]">Waiting for feed</span>
            )}
          </div>
          {report?.nightly ? (
            <>
              <p className="truncate font-mono-data text-xs font-bold text-white">
                {report.nightly.title}
              </p>
              {report.nightly.publishedAt && (
                <p className="font-mono-data text-[11px] text-[#94A3B8]">
                  Built: {new Date(report.nightly.publishedAt).toLocaleString()}
                </p>
              )}
              <a
                href={report.nightly.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#C4B5FD] hover:underline"
              >
                Inspect Nightly Build <ExternalLink size={11} />
              </a>
            </>
          ) : (
            <p className="text-[11px] text-[#94A3B8]">
              Tracks latest prereleases and bleeding-edge commits on the repository main branch.
            </p>
          )}
        </div>
      </div>

      {(errorMsg || report?.error) && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-950/20 px-3 py-2 text-xs text-amber-300">
          {errorMsg || report?.error}
        </p>
      )}

      {applyResult && (
        <div
          className={`space-y-2.5 rounded-xl border p-4 text-xs ${
            applyResult.ok
              ? 'border-emerald-500/40 bg-emerald-950/20 text-emerald-100'
              : 'border-amber-500/40 bg-amber-950/20 text-amber-100'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold">
              {applyResult.message}
              {applyResult.newCommit ? ` (${applyResult.newCommit})` : ''}
            </p>
            {applyResult.ok && (
              <button
                type="button"
                onClick={() => void handleRefreshPwaApp()}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-[#07090F] hover:bg-emerald-400"
              >
                <RotateCw size={11} />
                Reload App Now
              </button>
            )}
          </div>
          <div className="space-y-1">
            {applyResult.steps.map((s, idx) => (
              <div key={idx} className="flex items-start gap-2 text-[11px]">
                {s.ok ? (
                  <CheckCircle2 size={13} className="mt-0.5 shrink-0 text-emerald-400" />
                ) : (
                  <XCircle size={13} className="mt-0.5 shrink-0 text-amber-400" />
                )}
                <div className="min-w-0">
                  <span className="font-semibold">{s.label}:</span>{' '}
                  <span className="font-mono-data text-[#CBD5E1]">{s.detail}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Install & Update Instructions */}
      <div className="space-y-3 rounded-xl border border-[#1E293B] bg-[#0A0D14] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#F1F5F9]">
            <Terminal size={14} className="text-[#38BDF8]" />
            Installation &amp; Upgrade Instructions
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['linux', 'Linux / Athlon 3000G'],
                ['windows', 'Windows 10/11'],
                ['upgrade', 'Release vs Nightly'],
                ['pwa', 'Mobile / Desktop PWA'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setInstallTab(id)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-medium ${
                  installTab === id
                    ? 'bg-[#2563EB] text-white'
                    : 'border border-[#1E293B] bg-[#111622] text-[#94A3B8] hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-3">
          {commandBlocks[installTab].map((block) => (
            <div key={block.id} className="space-y-1.5 rounded-lg border border-[#1E293B] bg-[#111622] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[#CBD5E1]">{block.label}</span>
                <button
                  type="button"
                  onClick={() => void copyCommand(block.id, block.code)}
                  className="inline-flex items-center gap-1 rounded border border-[#1E293B] bg-[#0A0D14] px-2 py-0.5 text-[10px] text-[#38BDF8] hover:border-[#38BDF8]"
                >
                  {copiedId === block.id ? <Check size={11} /> : <Copy size={11} />}
                  {copiedId === block.id ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="overflow-x-auto whitespace-pre-wrap font-mono-data text-[11px] leading-relaxed text-[#E2E8F0]">
                {block.code}
              </pre>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
