import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Database,
  HardDrive,
  KeyRound,
  Plus,
  Puzzle,
  RefreshCw,
  Server,
  Sliders,
  Square,
  Trash2,
  Wrench,
} from 'lucide-react';
import {
  AdminOverviewResponse,
  HwAccelMode,
  PluginConfig,
  ServerCatalogResponse,
  TranscodeQuality,
  TranscodeTestResponse,
  TranscodingConfig,
} from '../types/omnigrid';
import {
  deleteCustomPlugin,
  fetchAdminOverview,
  killActiveSession,
  refreshAllMetadata,
  savePluginConfig,
  saveTranscodingConfig,
  testTranscodingDiagnostics,
} from '../services/bridge';
import { formatDuration } from '../utils/format';

interface AdminDashboardViewProps {
  onServerCatalogUpdated: (catalog: ServerCatalogResponse) => void;
  onRescanAll: () => Promise<void>;
  onTranscodingSaved: (tc: TranscodingConfig) => void;
}

type AdminTab = 'overview' | 'transcoding' | 'plugins' | 'tasks';

export const AdminDashboardView: React.FC<AdminDashboardViewProps> = ({
  onServerCatalogUpdated,
  onRescanAll,
  onTranscodingSaved,
}) => {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Transcoding form draft & diagnostics
  const [tcDraft, setTcDraft] = useState<TranscodingConfig | null>(null);
  const [savingTc, setSavingTc] = useState(false);
  const [testingTc, setTestingTc] = useState(false);
  const [tcTestResult, setTcTestResult] = useState<TranscodeTestResponse | null>(null);

  // Plugin config inline drawer
  const [editingPluginId, setEditingPluginId] = useState<string | null>(null);
  const [pluginKeyDraft, setPluginKeyDraft] = useState('');
  const [pluginEndpointDraft, setPluginEndpointDraft] = useState('');
  const [savingPluginId, setSavingPluginId] = useState<string | null>(null);

  // Add custom plugin form
  const [showAddPlugin, setShowAddPlugin] = useState(false);
  const [newPlugin, setNewPlugin] = useState({
    id: '',
    name: '',
    author: 'Custom Provider',
    version: '1.0.0',
    category: 'metadata',
    description: '',
    endpointUrl: '',
    apiKey: '',
    supports: 'movies, tv, music',
  });

  // Tasks state
  const [runningTask, setRunningTask] = useState<string | null>(null);

  const loadOverview = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await fetchAdminOverview();
      setOverview(data);
      setTcDraft((prev) => prev || data.transcoding);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Admin Dashboard.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
    const timer = window.setInterval(() => {
      loadOverview(true);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [loadOverview]);

  const handleSaveTranscoding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tcDraft) return;
    setSavingTc(true);
    setStatusMessage(null);
    try {
      const res = await saveTranscodingConfig(tcDraft);
      setTcDraft(res.transcoding);
      onTranscodingSaved(res.transcoding);
      await loadOverview(true);
      setStatusMessage('Transcoding settings saved to server config.');
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to save transcoding settings.');
    } finally {
      setSavingTc(false);
    }
  };

  const handleRunTranscodeTest = async () => {
    if (!tcDraft) return;
    setTestingTc(true);
    setStatusMessage(null);
    try {
      const res = await testTranscodingDiagnostics({
        ffmpegPath: tcDraft.ffmpegPath,
        ffprobePath: tcDraft.ffprobePath,
        hwAccel: tcDraft.hwAccel,
      });
      setTcTestResult(res);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'FFmpeg diagnostics failed.');
    } finally {
      setTestingTc(false);
    }
  };

  const handleApplyRecommendedTranscode = async () => {
    if (!tcDraft || !tcTestResult) return;
    const updated: TranscodingConfig = {
      ...tcDraft,
      enabled: true,
      autoTranscodeUnsupported: true,
      ffmpegPath: tcTestResult.ffmpegPath || tcDraft.ffmpegPath,
      ffprobePath: tcTestResult.ffprobePath || tcDraft.ffprobePath,
      hwAccel: tcTestResult.recommendedHwAccel,
    };
    setTcDraft(updated);
    setSavingTc(true);
    try {
      const res = await saveTranscodingConfig(updated);
      setTcDraft(res.transcoding);
      onTranscodingSaved(res.transcoding);
      await loadOverview(true);
      setStatusMessage(
        `Applied detected FFmpeg paths & ${res.transcoding.hwAccel.toUpperCase()} encoder profile.`
      );
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to apply recommended settings.');
    } finally {
      setSavingTc(false);
    }
  };

  const handleTogglePlugin = async (plugin: PluginConfig) => {
    setSavingPluginId(plugin.id);
    setStatusMessage(null);
    try {
      const res = await savePluginConfig({
        id: plugin.id,
        enabled: !plugin.enabled,
      });
      setOverview((prev) => (prev ? { ...prev, plugins: res.plugins } : prev));
      setStatusMessage(`${plugin.name} ${!plugin.enabled ? 'enabled' : 'disabled'}.`);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to update plugin.');
    } finally {
      setSavingPluginId(null);
    }
  };

  const handleSavePluginConfig = async (plugin: PluginConfig) => {
    setSavingPluginId(plugin.id);
    setStatusMessage(null);
    try {
      const res = await savePluginConfig({
        id: plugin.id,
        apiKey: pluginKeyDraft.trim() || undefined,
        endpointUrl: pluginEndpointDraft.trim() || undefined,
      });
      setOverview((prev) => (prev ? { ...prev, plugins: res.plugins } : prev));
      setEditingPluginId(null);
      setPluginKeyDraft('');
      setStatusMessage(`Updated configuration for ${plugin.name}.`);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to save plugin configuration.');
    } finally {
      setSavingPluginId(null);
    }
  };

  const handleCreatePlugin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPlugin.name.trim()) return;
    const id =
      newPlugin.id.trim() ||
      newPlugin.name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-');
    setSavingPluginId(id);
    try {
      const res = await savePluginConfig({
        id,
        name: newPlugin.name.trim(),
        author: newPlugin.author.trim() || 'Custom Provider',
        version: newPlugin.version.trim() || '1.0.0',
        category: newPlugin.category,
        description: newPlugin.description.trim() || 'User-configured metadata or streaming plugin.',
        endpointUrl: newPlugin.endpointUrl.trim() || undefined,
        apiKey: newPlugin.apiKey.trim() || undefined,
        supports: newPlugin.supports
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        enabled: true,
      });
      setOverview((prev) => (prev ? { ...prev, plugins: res.plugins } : prev));
      setShowAddPlugin(false);
      setNewPlugin({
        id: '',
        name: '',
        author: 'Custom Provider',
        version: '1.0.0',
        category: 'metadata',
        description: '',
        endpointUrl: '',
        apiKey: '',
        supports: 'movies, tv, music',
      });
      setStatusMessage(`Installed plugin "${newPlugin.name.trim()}".`);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to add plugin.');
    } finally {
      setSavingPluginId(null);
    }
  };

  const handleDeletePlugin = async (plugin: PluginConfig) => {
    setSavingPluginId(plugin.id);
    try {
      const res = await deleteCustomPlugin(plugin.id);
      setOverview((prev) => (prev ? { ...prev, plugins: res.plugins } : prev));
      setStatusMessage(`Removed custom plugin "${plugin.name}".`);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to remove plugin.');
    } finally {
      setSavingPluginId(null);
    }
  };

  const handleKillSession = async (sessionId: string) => {
    await killActiveSession(sessionId);
    await loadOverview(true);
  };

  const runMetadataTask = async (taskId: string, force: boolean, clear: boolean) => {
    setRunningTask(taskId);
    setStatusMessage(null);
    try {
      const res = await refreshAllMetadata(force, clear);
      onServerCatalogUpdated(res.catalog);
      await loadOverview(true);
      setStatusMessage(
        `Metadata scan complete · Updated ${res.refreshed} titles · Cache size ${res.cachedTotal}.`
      );
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Metadata task failed.');
    } finally {
      setRunningTask(null);
    }
  };

  if (loading && !overview) {
    return (
      <div className="flex items-center justify-center py-20 text-sm text-[#94A3B8]">
        <RefreshCw size={16} className="mr-2 animate-spin" />
        Loading Admin Dashboard...
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-12">
      {/* Header & Tabs */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F1F5F9]">Admin Dashboard</h1>
          <p className="text-xs text-[#94A3B8]">
            Manage FFmpeg hardware/software transcoding, active client streams, metadata scrapers,
            and server plugins.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] p-1">
          {(
            [
              { id: 'overview', label: 'Overview', icon: <Activity size={14} /> },
              { id: 'transcoding', label: 'Transcoding', icon: <Sliders size={14} /> },
              { id: 'plugins', label: 'Plugins', icon: <Puzzle size={14} /> },
              { id: 'tasks', label: 'Metadata Tasks', icon: <Wrench size={14} /> },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                tab === t.id
                  ? 'bg-[#2563EB] text-white'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-500/30 bg-red-950/20 px-4 py-3 text-xs text-red-200">
          {error}
        </div>
      )}

      {statusMessage && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/20 px-4 py-2.5 text-xs text-emerald-300">
          {statusMessage}
        </div>
      )}

      {/* TAB 1: OVERVIEW & ACTIVE STREAMS */}
      {tab === 'overview' && overview && (
        <div className="space-y-6">
          {/* KPI Metric Strip */}
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-5">
              <div className="flex items-center justify-between text-xs text-[#94A3B8]">
                <span>Indexed Library Files</span>
                <HardDrive size={15} className="text-[#2563EB]" />
              </div>
              <p className="font-mono-data mt-2 text-2xl font-bold text-[#F1F5F9]">
                {overview.indexedFilesCount}
              </p>
              <p className="font-mono-data mt-1 text-[11px] text-[#94A3B8]">
                {overview.bridge.configured ? 'Bridge + Local Folders' : 'Server Folders'}
              </p>
            </div>

            <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-5">
              <div className="flex items-center justify-between text-xs text-[#94A3B8]">
                <span>Cached Artwork & Tags</span>
                <Database size={15} className="text-[#06B6D4]" />
              </div>
              <p className="font-mono-data mt-2 text-2xl font-bold text-[#F1F5F9]">
                {overview.metadataCacheCount}
              </p>
              <p className="font-mono-data mt-1 text-[11px] text-[#94A3B8]">
                {overview.plugins.filter((p) => p.enabled).length} active providers
              </p>
            </div>

            <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-5">
              <div className="flex items-center justify-between text-xs text-[#94A3B8]">
                <span>Active Streams</span>
                <Activity size={15} className="text-emerald-400" />
              </div>
              <p className="font-mono-data mt-2 text-2xl font-bold text-[#F1F5F9]">
                {overview.activeSessions.length}
              </p>
              <p className="font-mono-data mt-1 text-[11px] text-[#94A3B8]">
                Port {overview.system.port} · HTTP Range + FFmpeg
              </p>
            </div>

            <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-5">
              <div className="flex items-center justify-between text-xs text-[#94A3B8]">
                <span>FFmpeg Transcoder</span>
                <Cpu size={15} className={overview.ffmpeg.available ? 'text-emerald-400' : 'text-amber-400'} />
              </div>
              <p className="font-mono-data mt-2 text-2xl font-bold text-[#F1F5F9]">
                {overview.ffmpeg.available ? 'Ready' : 'Not Found'}
              </p>
              <p className="font-mono-data mt-1 truncate text-[11px] text-[#94A3B8]">
                {overview.ffmpeg.available
                  ? `${overview.transcoding.hwAccel === 'none' ? 'CPU libx264' : overview.transcoding.hwAccel.toUpperCase()} · ${overview.transcoding.defaultQuality}`
                  : 'Install ffmpeg or set path'}
              </p>
            </div>
          </div>

          {/* Host Hardware & Server Info */}
          <section className="rounded-xl border border-[#1E293B] bg-[#111622] p-6">
            <div className="mb-4 flex items-center justify-between border-b border-[#1E293B] pb-3">
              <div className="flex items-center gap-2.5">
                <Server size={17} className="text-[#2563EB]" />
                <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
                  Server Environment
                </h2>
              </div>
              <button
                type="button"
                onClick={() => loadOverview(false)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:text-white"
              >
                <RefreshCw size={13} />
                Refresh
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <p className="text-[#94A3B8]">Host / OS</p>
                <p className="font-mono-data mt-0.5 text-[#F1F5F9]">
                  {overview.system.hostname} · {overview.system.platform} ({overview.system.arch})
                </p>
              </div>
              <div>
                <p className="text-[#94A3B8]">CPU & Memory</p>
                <p className="font-mono-data mt-0.5 text-[#F1F5F9]">
                  {overview.system.cpus} cores · {overview.system.freeMemMb} / {overview.system.totalMemMb} MB free
                </p>
              </div>
              <div>
                <p className="text-[#94A3B8]">Runtime & Uptime</p>
                <p className="font-mono-data mt-0.5 text-[#F1F5F9]">
                  Node {overview.system.nodeVersion} · Up {formatDuration(overview.system.uptimeSec)}
                </p>
              </div>
              <div>
                <p className="text-[#94A3B8]">FFmpeg Binary</p>
                <p className="font-mono-data mt-0.5 truncate text-[#F1F5F9]">
                  {overview.ffmpeg.ffmpegPath || 'Not detected on PATH'}
                </p>
              </div>
              <div>
                <p className="text-[#94A3B8]">MediaGrabber Bridge</p>
                <p className="font-mono-data mt-0.5 truncate text-[#F1F5F9]">
                  {overview.bridge.url || 'Not configured'}
                </p>
              </div>
              <div>
                <p className="text-[#94A3B8]">Server Config File</p>
                <p className="font-mono-data mt-0.5 truncate text-[#F1F5F9]">
                  {overview.system.configPath}
                </p>
              </div>
            </div>

            <div className="mt-4 border-t border-[#1E293B] pt-4 text-xs text-[#94A3B8]">
              Keep running after closing SSH:{' '}
              <span className="font-mono-data text-[#38BDF8]">
                sudo PORT={overview.system.port} bash scripts/install-service.sh
              </span>{' '}
              or{' '}
              <span className="font-mono-data text-[#CBD5E1]">
                PORT={overview.system.port} npm run start:bg
              </span>
            </div>
          </section>

          {/* Active Streams Table */}
          <section className="overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
            <div className="flex items-center justify-between border-b border-[#1E293B] px-6 py-4">
              <div>
                <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
                  Active Playback & Transcode Sessions
                </h2>
                <p className="text-xs text-[#94A3B8]">
                  Live streams across Direct Play, FFmpeg Transcode, and MediaGrabber Bridge Proxy.
                </p>
              </div>
            </div>

            {overview.activeSessions.length === 0 ? (
              <p className="px-6 py-10 text-center text-xs text-[#94A3B8]">
                No active streams right now. Start playing a movie, episode, or track to monitor
                client playback here.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#1E293B] text-[#94A3B8]">
                    <tr>
                      <th className="px-6 py-3 font-medium">Media Title</th>
                      <th className="px-4 py-3 font-medium">Mode</th>
                      <th className="px-4 py-3 font-medium">Profile</th>
                      <th className="px-4 py-3 font-medium">Client IP</th>
                      <th className="px-4 py-3 font-medium">Elapsed</th>
                      <th className="px-6 py-3 text-right font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E293B]/60">
                    {overview.activeSessions.map((sess) => {
                      const elapsedSec = Math.max(0, Math.round((Date.now() - sess.startedAt) / 1000));
                      return (
                        <tr key={sess.id} className="hover:bg-white/[0.02]">
                          <td className="max-w-xs truncate px-6 py-3 font-medium text-[#F1F5F9]">
                            {sess.title}
                          </td>
                          <td className="font-mono-data px-4 py-3 text-[#38BDF8]">{sess.mode}</td>
                          <td className="font-mono-data px-4 py-3 text-[#CBD5E1]">
                            {sess.quality}
                          </td>
                          <td className="font-mono-data px-4 py-3 text-[#94A3B8]">
                            {sess.clientIp}
                          </td>
                          <td className="font-mono-data px-4 py-3 text-[#94A3B8]">
                            {formatDuration(elapsedSec)}
                          </td>
                          <td className="px-6 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => handleKillSession(sess.id)}
                              className="inline-flex items-center gap-1 rounded-md border border-red-500/30 bg-red-950/30 px-2.5 py-1 text-[11px] font-medium text-red-300 hover:bg-red-900/40"
                            >
                              <Square size={10} fill="currentColor" />
                              Stop
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: TRANSCODING */}
      {tab === 'transcoding' && overview && tcDraft && (
        <form
          onSubmit={handleSaveTranscoding}
          className="space-y-6 rounded-xl border border-[#1E293B] bg-[#111622] p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E293B] pb-4">
            <div>
              <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
                FFmpeg Real-Time Transcoding Engine
              </h2>
              <p className="text-xs text-[#94A3B8]">
                HLS + fragmented MP4 transcoding on Linux (AMD Athlon 3000G VAAPI) & Windows (AMD
                AMF / CPU libx264) for Safari/iPadOS and desktop browsers.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                disabled={testingTc}
                onClick={handleRunTranscodeTest}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#2563EB]/50 bg-[#2563EB]/15 px-3 py-1.5 text-xs font-medium text-[#93C5FD] hover:bg-[#2563EB]/25 disabled:opacity-50"
              >
                <RefreshCw size={13} className={testingTc ? 'animate-spin' : ''} />
                {testingTc ? 'Testing Encoder...' : 'Test FFmpeg & AMD 3000G'}
              </button>
              <span
                className={`font-mono-data text-xs ${
                  overview.ffmpeg.available ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {overview.ffmpeg.available ? 'FFmpeg Detected' : 'FFmpeg Missing'}
              </span>
            </div>
          </div>

          {!overview.ffmpeg.available && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 p-4 text-xs text-amber-200">
              <p className="font-semibold">FFmpeg was not auto-detected on this host.</p>
              <p className="mt-1 text-amber-200/80">
                On Linux run <span className="font-mono-data">sudo apt install -y ffmpeg</span> (for
                AMD Athlon 3000G Vega iGPU VAAPI also ensure your user is in{' '}
                <span className="font-mono-data">render</span> and{' '}
                <span className="font-mono-data">video</span> groups). On Windows run{' '}
                <span className="font-mono-data">winget install Gyan.FFmpeg</span> or set{' '}
                <span className="font-mono-data">C:\ffmpeg\bin\ffmpeg.exe</span> below.
              </p>
            </div>
          )}

          {tcTestResult && (
            <div
              className={`space-y-3 rounded-lg border p-4 text-xs ${
                tcTestResult.encoderOk
                  ? 'border-emerald-500/35 bg-emerald-950/20 text-emerald-200'
                  : 'border-amber-500/35 bg-amber-950/20 text-amber-200'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold">
                  {tcTestResult.encoderOk ? (
                    <CheckCircle2 size={15} className="text-emerald-400" />
                  ) : (
                    <AlertTriangle size={15} className="text-amber-400" />
                  )}
                  <span>
                    Encoder Check ({tcTestResult.testedHwAccel.toUpperCase()} ·{' '}
                    {tcTestResult.platform})
                  </span>
                </div>
                {tcTestResult.ffmpegAvailable && (
                  <button
                    type="button"
                    onClick={handleApplyRecommendedTranscode}
                    className="rounded-md bg-white px-3 py-1 text-[11px] font-semibold text-[#0A0D14] hover:bg-[#E2E8F0]"
                  >
                    Use Detected Paths &amp; {tcTestResult.recommendedHwAccel.toUpperCase()}
                  </button>
                )}
              </div>
              <p className="font-mono-data text-[11px] opacity-90">{tcTestResult.encoderMessage}</p>
              <div className="grid grid-cols-1 gap-2 pt-1 font-mono-data text-[11px] sm:grid-cols-2">
                <div>
                  FFmpeg: {tcTestResult.ffmpegPath || 'Not Found'}{' '}
                  {tcTestResult.ffmpegVersion ? `(${tcTestResult.ffmpegVersion})` : ''}
                </div>
                <div>FFprobe: {tcTestResult.ffprobePath || 'Not Found'}</div>
                {tcTestResult.driNodes.length > 0 && (
                  <div className="sm:col-span-2">
                    Linux DRI Nodes:{' '}
                    {tcTestResult.driNodes
                      .map((n) => `${n.path} (${n.writable ? 'writable' : 'run usermod -aG render,video'})`)
                      .join(', ')}
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <label className="flex items-start gap-3 rounded-lg border border-[#1E293B] bg-[#0A0D14]/60 p-4">
              <input
                type="checkbox"
                checked={tcDraft.enabled}
                onChange={(e) => setTcDraft({ ...tcDraft, enabled: e.target.checked })}
                className="mt-0.5 h-4 w-4 accent-[#2563EB]"
              />
              <div>
                <p className="text-sm font-medium text-[#F1F5F9]">Enable FFmpeg Transcoding</p>
                <p className="text-xs text-[#94A3B8]">
                  Allow HLS quality switching (1080p / 720p / 480p) and on-the-fly container remuxing.
                </p>
              </div>
            </label>

            <label className="flex items-start gap-3 rounded-lg border border-[#1E293B] bg-[#0A0D14]/60 p-4">
              <input
                type="checkbox"
                checked={tcDraft.autoTranscodeUnsupported}
                onChange={(e) =>
                  setTcDraft({ ...tcDraft, autoTranscodeUnsupported: e.target.checked })
                }
                className="mt-0.5 h-4 w-4 accent-[#2563EB]"
              />
              <div>
                <p className="text-sm font-medium text-[#F1F5F9]">
                  Auto-Transcode Incompatible Streams
                </p>
                <p className="text-xs text-[#94A3B8]">
                  Probe codecs with FFprobe and fallback automatically when browser playback fails.
                </p>
              </div>
            </label>

            <div className="space-y-1.5">
              <label htmlFor="hw-accel" className="block text-xs font-medium text-[#94A3B8]">
                Hardware Acceleration
              </label>
              <select
                id="hw-accel"
                value={tcDraft.hwAccel}
                onChange={(e) =>
                  setTcDraft({ ...tcDraft, hwAccel: e.target.value as HwAccelMode })
                }
                className="h-10 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-sm text-[#F1F5F9]"
              >
                <option value="none">Software CPU (libx264 — Most Compatible / Fallback)</option>
                <option value="vaapi">
                  Linux VAAPI (/dev/dri/renderD128 — AMD Athlon 3000G Vega / Intel)
                </option>
                <option value="amf">
                  AMD AMF (h264_amf — Windows Athlon 3000G / Radeon Vega)
                </option>
                <option value="nvenc">NVIDIA NVENC (h264_nvenc)</option>
                <option value="qsv">Intel Quick Sync Video (h264_qsv)</option>
                <option value="videotoolbox">Apple VideoToolbox</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="default-quality" className="block text-xs font-medium text-[#94A3B8]">
                Default Video Playback Mode
              </label>
              <select
                id="default-quality"
                value={tcDraft.defaultQuality}
                onChange={(e) =>
                  setTcDraft({ ...tcDraft, defaultQuality: e.target.value as TranscodeQuality })
                }
                className="h-10 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-sm text-[#F1F5F9]"
              >
                <option value="direct">Auto / Direct Play First (Smart Remux/HLS Fallback)</option>
                <option value="remux">Direct Stream Remux (Copy Video + AAC)</option>
                <option value="1080p">Transcode 1080p (8 Mbps H.264)</option>
                <option value="720p">Transcode 720p (4 Mbps H.264)</option>
                <option value="480p">Transcode 480p (2 Mbps Mobile)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="x264-preset" className="block text-xs font-medium text-[#94A3B8]">
                CPU Encoder Speed Preset
              </label>
              <select
                id="x264-preset"
                value={tcDraft.preset}
                onChange={(e) =>
                  setTcDraft({
                    ...tcDraft,
                    preset: e.target.value as TranscodingConfig['preset'],
                  })
                }
                className="h-10 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-sm text-[#F1F5F9]"
              >
                <option value="ultrafast">ultrafast (Lowest CPU)</option>
                <option value="superfast">superfast</option>
                <option value="veryfast">veryfast (Recommended)</option>
                <option value="fast">fast</option>
                <option value="medium">medium (Highest Quality)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="audio-bitrate" className="block text-xs font-medium text-[#94A3B8]">
                Transcoded Audio Bitrate
              </label>
              <select
                id="audio-bitrate"
                value={tcDraft.audioBitrate}
                onChange={(e) =>
                  setTcDraft({
                    ...tcDraft,
                    audioBitrate: e.target.value as TranscodingConfig['audioBitrate'],
                  })
                }
                className="h-10 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-sm text-[#F1F5F9]"
              >
                <option value="128k">128 kbps</option>
                <option value="192k">192 kbps (Recommended)</option>
                <option value="256k">256 kbps</option>
                <option value="320k">320 kbps</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ffmpeg-path" className="block text-xs font-medium text-[#94A3B8]">
                Custom FFmpeg Binary Path (Optional)
              </label>
              <input
                id="ffmpeg-path"
                type="text"
                value={tcDraft.ffmpegPath}
                onChange={(e) => setTcDraft({ ...tcDraft, ffmpegPath: e.target.value })}
                placeholder={
                  overview.system.platform === 'win32'
                    ? 'C:\\ffmpeg\\bin\\ffmpeg.exe'
                    : '/usr/bin/ffmpeg'
                }
                className="h-10 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-xs text-[#F1F5F9]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ffprobe-path" className="block text-xs font-medium text-[#94A3B8]">
                Custom FFprobe Binary Path (Optional)
              </label>
              <input
                id="ffprobe-path"
                type="text"
                value={tcDraft.ffprobePath}
                onChange={(e) => setTcDraft({ ...tcDraft, ffprobePath: e.target.value })}
                placeholder={
                  overview.system.platform === 'win32'
                    ? 'C:\\ffmpeg\\bin\\ffprobe.exe'
                    : '/usr/bin/ffprobe'
                }
                className="h-10 w-full rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-xs text-[#F1F5F9]"
              />
            </div>
          </div>

          <div className="flex justify-end border-t border-[#1E293B] pt-4">
            <button
              type="submit"
              disabled={savingTc}
              className="inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
            >
              <RefreshCw size={15} className={savingTc ? 'animate-spin' : ''} />
              {savingTc ? 'Saving Settings...' : 'Save Transcoding Settings'}
            </button>
          </div>
        </form>
      )}

      {/* TAB 3: PLUGINS */}
      {tab === 'plugins' && overview && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
                Metadata & Provider Plugins
              </h2>
              <p className="text-xs text-[#94A3B8]">
                Built-in scrapers fetch movie posters, album covers, TV summaries, book covers, and
                embedded ID3/FLAC tags. Add optional TMDB / OMDb keys or install custom plugins.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowAddPlugin((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-medium text-white hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
            >
              <Plus size={14} />
              Install Plugin
            </button>
          </div>

          {showAddPlugin && (
            <form
              onSubmit={handleCreatePlugin}
              className="space-y-4 rounded-xl border border-[#1E293B] bg-[#111622] p-5"
            >
              <h3 className="font-display text-sm font-semibold text-[#F1F5F9]">
                Register Custom Plugin
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <input
                  type="text"
                  required
                  value={newPlugin.name}
                  onChange={(e) => setNewPlugin({ ...newPlugin, name: e.target.value })}
                  placeholder="Plugin Name (e.g. Fanart.tv Provider)"
                  className="h-9 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs text-[#F1F5F9]"
                />
                <input
                  type="text"
                  value={newPlugin.author}
                  onChange={(e) => setNewPlugin({ ...newPlugin, author: e.target.value })}
                  placeholder="Author"
                  className="h-9 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs text-[#F1F5F9]"
                />
                <select
                  aria-label="Plugin Category"
                  value={newPlugin.category}
                  onChange={(e) => setNewPlugin({ ...newPlugin, category: e.target.value })}
                  className="h-9 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs text-[#F1F5F9]"
                >
                  <option value="metadata">Category: Metadata Scraper</option>
                  <option value="lyrics">Category: Synced Lyrics (LRCLIB / LRC)</option>
                  <option value="subtitles">Category: Subtitles</option>
                  <option value="streaming">Category: Streaming Provider</option>
                </select>
                <input
                  type="url"
                  value={newPlugin.endpointUrl}
                  onChange={(e) => setNewPlugin({ ...newPlugin, endpointUrl: e.target.value })}
                  placeholder="Endpoint URL (optional)"
                  className="h-9 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-xs text-[#F1F5F9]"
                />
                <input
                  type="password"
                  value={newPlugin.apiKey}
                  onChange={(e) => setNewPlugin({ ...newPlugin, apiKey: e.target.value })}
                  placeholder="API Key (stored encrypted/masked on server)"
                  className="h-9 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-xs text-[#F1F5F9]"
                />
                <input
                  type="text"
                  value={newPlugin.supports}
                  onChange={(e) => setNewPlugin({ ...newPlugin, supports: e.target.value })}
                  placeholder="Libraries (movies, tv, music, books)"
                  className="h-9 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-xs text-[#F1F5F9]"
                />
                <input
                  type="text"
                  value={newPlugin.description}
                  onChange={(e) => setNewPlugin({ ...newPlugin, description: e.target.value })}
                  placeholder="Short description"
                  className="h-9 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs text-[#F1F5F9] sm:col-span-2"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddPlugin(false)}
                  className="rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 py-1.5 text-xs text-[#94A3B8] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#2563EB] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#1D4ED8]"
                >
                  Add Plugin
                </button>
              </div>
            </form>
          )}

          <div className="divide-y divide-[#1E293B] overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
            {overview.plugins.map((plugin) => {
              const isEditing = editingPluginId === plugin.id;
              return (
                <div key={plugin.id} className="p-5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-display text-sm font-semibold text-[#F1F5F9]">
                          {plugin.name}
                        </h3>
                        <span className="font-mono-data text-xs text-[#94A3B8]">
                          v{plugin.version} · {plugin.author}
                        </span>
                        {plugin.hasApiKey && (
                          <span className="font-mono-data text-xs text-emerald-400">
                            · Key Configured
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#94A3B8]">{plugin.description}</p>
                      {plugin.id === 'tmdb-movies' && !plugin.hasApiKey && (
                        <p className="text-[11px] text-[#38BDF8]">
                          Add a free TMDB API key via Configure to unlock Netflix-style transparent
                          title logos, high-res backdrops, cast &amp; runtime metadata.
                        </p>
                      )}
                      <p className="font-mono-data text-[11px] text-[#64748B]">
                        Category: {plugin.category} · Supports: {plugin.supports.join(' · ')}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {(plugin.id === 'tmdb-movies' ||
                        plugin.id === 'omdb-ratings' ||
                        plugin.id === 'lrclib-lyrics' ||
                        !plugin.builtIn) && (
                        <button
                          type="button"
                          onClick={() => {
                            if (isEditing) {
                              setEditingPluginId(null);
                            } else {
                              setEditingPluginId(plugin.id);
                              setPluginKeyDraft('');
                              setPluginEndpointDraft(plugin.endpointUrl || '');
                            }
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:text-white"
                        >
                          <KeyRound size={13} />
                          Configure
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={savingPluginId === plugin.id}
                        onClick={() => handleTogglePlugin(plugin)}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                          plugin.enabled
                            ? 'border-emerald-500/40 bg-emerald-950/30 text-emerald-300'
                            : 'border-[#1E293B] bg-[#0A0D14] text-[#94A3B8]'
                        }`}
                      >
                        {plugin.enabled ? 'Enabled' : 'Disabled'}
                      </button>

                      {!plugin.builtIn && (
                        <button
                          type="button"
                          onClick={() => handleDeletePlugin(plugin)}
                          aria-label={`Remove ${plugin.name}`}
                          className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#0A0D14] text-[#94A3B8] hover:text-red-400"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>

                  {isEditing && (
                    <div className="mt-4 flex flex-col gap-3 rounded-lg border border-[#1E293B] bg-[#0A0D14] p-4 sm:flex-row sm:items-end">
                      {plugin.id !== 'lrclib-lyrics' && (
                        <div className="flex-1 space-y-1">
                          <label className="block text-[11px] font-medium text-[#94A3B8]">
                            API Key {plugin.hasApiKey ? '(leave blank to keep existing)' : ''}
                          </label>
                          <input
                            type="password"
                            value={pluginKeyDraft}
                            onChange={(e) => setPluginKeyDraft(e.target.value)}
                            placeholder={plugin.hasApiKey ? '••••••••' : 'Paste provider API key'}
                            className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#07090F] px-3 font-mono-data text-xs text-[#F1F5F9]"
                          />
                        </div>
                      )}
                      {(!plugin.builtIn || plugin.id === 'lrclib-lyrics') && (
                        <div className="flex-1 space-y-1">
                          <label className="block text-[11px] font-medium text-[#94A3B8]">
                            Endpoint URL
                          </label>
                          <input
                            type="url"
                            value={pluginEndpointDraft}
                            onChange={(e) => setPluginEndpointDraft(e.target.value)}
                            placeholder="https://lrclib.net/api"
                            className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#07090F] px-3 font-mono-data text-xs text-[#F1F5F9]"
                          />
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => handleSavePluginConfig(plugin)}
                        className="h-9 rounded-lg bg-[#2563EB] px-4 text-xs font-medium text-white hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
                      >
                        Save Config
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 4: METADATA TASKS */}
      {tab === 'tasks' && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="flex flex-col justify-between gap-4 rounded-xl border border-[#1E293B] bg-[#111622] p-6">
            <div>
              <h3 className="font-display text-base font-semibold text-[#F1F5F9]">
                Scan Libraries & Fetch Missing Metadata
              </h3>
              <p className="mt-1 text-xs text-[#94A3B8]">
                Indexes server folders, extracts ID3/FLAC/M4A cover art, and scrapes posters,
                overviews, ratings, and release years for unmatched items.
              </p>
            </div>
            <button
              type="button"
              disabled={runningTask !== null}
              onClick={() => runMetadataTask('missing', false, false)}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
            >
              <RefreshCw size={14} className={runningTask === 'missing' ? 'animate-spin' : ''} />
              {runningTask === 'missing' ? 'Fetching Metadata...' : 'Fetch Missing Metadata'}
            </button>
          </div>

          <div className="flex flex-col justify-between gap-4 rounded-xl border border-[#1E293B] bg-[#111622] p-6">
            <div>
              <h3 className="font-display text-base font-semibold text-[#F1F5F9]">
                Force Refresh All Posters & Tags
              </h3>
              <p className="mt-1 text-xs text-[#94A3B8]">
                Re-queries enabled metadata providers for every movie, TV show, album, and book
                even if an entry is already cached.
              </p>
            </div>
            <button
              type="button"
              disabled={runningTask !== null}
              onClick={() => runMetadataTask('force', true, false)}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-4 py-2.5 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D] disabled:opacity-50"
            >
              <RefreshCw size={14} className={runningTask === 'force' ? 'animate-spin' : ''} />
              {runningTask === 'force' ? 'Refreshing All...' : 'Replace All Metadata'}
            </button>
          </div>

          <div className="flex flex-col justify-between gap-4 rounded-xl border border-[#1E293B] bg-[#111622] p-6">
            <div>
              <h3 className="font-display text-base font-semibold text-[#F1F5F9]">
                Rescan MediaGrabber Bridge & Server
              </h3>
              <p className="mt-1 text-xs text-[#94A3B8]">
                Pulls fresh file lists from configured Linux/Windows directories and MediaGrabber
                companion API.
              </p>
            </div>
            <button
              type="button"
              disabled={runningTask !== null}
              onClick={async () => {
                setRunningTask('rescan');
                await onRescanAll();
                await loadOverview(true);
                setRunningTask(null);
                setStatusMessage('Full library rescan completed.');
              }}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-4 py-2.5 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D] disabled:opacity-50"
            >
              <RefreshCw size={14} className={runningTask === 'rescan' ? 'animate-spin' : ''} />
              Rescan All Libraries
            </button>
          </div>

          <div className="flex flex-col justify-between gap-4 rounded-xl border border-[#1E293B] bg-[#111622] p-6">
            <div>
              <h3 className="font-display text-base font-semibold text-[#F1F5F9]">
                Reset Metadata Cache
              </h3>
              <p className="mt-1 text-xs text-[#94A3B8]">
                Clears `metadata-cache.json` and immediately rebuilds clean posters and metadata
                entries.
              </p>
            </div>
            <button
              type="button"
              disabled={runningTask !== null}
              onClick={() => runMetadataTask('clear', true, true)}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-red-500/30 bg-red-950/20 px-4 py-2.5 text-xs font-medium text-red-200 hover:bg-red-900/30 disabled:opacity-50"
            >
              <Trash2 size={14} />
              Clear Cache & Rebuild
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
