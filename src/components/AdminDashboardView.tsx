import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  HardDrive,
  HeartPulse,
  KeyRound,
  Link2,
  Palette,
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
  AutoWatchConfig,
  HardwareTranscodeProbe,
  HealthAuditReport,
  HwAccelMode,
  MissingEpisodeGap,
  PluginConfig,
  RenamePreviewItem,
  RetentionRule,
  ServerCatalogResponse,
  StorageAnalyticsReport,
  TranscodeQuality,
  TranscodeTestResponse,
  TranscodingConfig,
} from '../types/omnigrid';
import {
  cleanHealthFiles,
  deleteCustomPlugin,
  fetchAdminOverview,
  fetchAutoWatchConfig,
  fetchHealthAudit,
  killActiveSession,
  refreshAllMetadata,
  saveAutoWatchConfig,
  savePluginConfig,
  saveTranscodingConfig,
  testTranscodingDiagnostics,
  triggerAutoWatchRun,
} from '../services/bridge';
import {
  applyBatchRename,
  fetchHardwareTranscodeProbe,
  fetchRenamePreview,
} from '../services/bridge-pro';
import {
  cleanServerCaches,
  createRetentionRule,
  deleteRetentionRule,
  fetchMissingEpisodes,
  fetchRetentionRules,
  fetchStorageAnalytics,
  runRetentionRulesNow,
} from '../services/bridge-mega';
import { formatBytes, formatDuration } from '../utils/format';
import { SettingsView, SettingsViewProps } from './SettingsView';
import { UpdateAndInstallCard } from './UpdateAndInstallCard';

export type AdminTab =
  | 'overview'
  | 'libraries'
  | 'integrations'
  | 'appearance'
  | 'transcoding'
  | 'plugins'
  | 'tasks'
  | 'health';

interface AdminDashboardViewProps {
  onServerCatalogUpdated: (catalog: ServerCatalogResponse) => void;
  onRescanAll: () => Promise<void>;
  onTranscodingSaved: (tc: TranscodingConfig) => void;
  onSendToGrabber?: (query: string) => void;
  activeTab?: AdminTab;
  onTabChange?: (tab: AdminTab) => void;
  settingsProps?: Omit<SettingsViewProps, 'visibleSection'>;
}

export const AdminDashboardView: React.FC<AdminDashboardViewProps> = ({
  onServerCatalogUpdated,
  onRescanAll,
  onTranscodingSaved,
  onSendToGrabber,
  activeTab,
  onTabChange,
  settingsProps,
}) => {
  const [internalTab, setInternalTab] = useState<AdminTab>(activeTab || 'overview');
  const tab = activeTab ?? internalTab;
  const setTab = (next: AdminTab) => {
    setInternalTab(next);
    onTabChange?.(next);
  };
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

  // Health, Auto-Watch, Hardware Probe & Batch Renamer state
  const [autoWatch, setAutoWatch] = useState<AutoWatchConfig | null>(null);
  const [healthReport, setHealthReport] = useState<HealthAuditReport | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [selectedCleanPaths, setSelectedCleanPaths] = useState<string[]>([]);
  const [cleaningFiles, setCleaningFiles] = useState(false);
  const [autoWatchBusy, setAutoWatchBusy] = useState(false);

  const [hwProbe, setHwProbe] = useState<HardwareTranscodeProbe | null>(null);
  const [hwProbing, setHwProbing] = useState(false);
  const [renameItems, setRenameItems] = useState<RenamePreviewItem[]>([]);
  const [selectedRenamePaths, setSelectedRenamePaths] = useState<string[]>([]);
  const [renameScanning, setRenameScanning] = useState(false);
  const [applyingRenames, setApplyingRenames] = useState(false);

  // Mega-Suite Health Analytics, Missing Episodes & Retention Rules
  const [missingGaps, setMissingGaps] = useState<MissingEpisodeGap[]>([]);
  const [storageStats, setStorageStats] = useState<StorageAnalyticsReport | null>(null);
  const [cacheCleaning, setCacheCleaning] = useState(false);
  const [retentionRules, setRetentionRules] = useState<RetentionRule[]>([]);
  const [retName, setRetName] = useState('');
  const [retTarget, setRetTarget] = useState<RetentionRule['target']>('dvr');
  const [retDays, setRetDays] = useState(14);
  const [retWatchedOnly, setRetWatchedOnly] = useState(true);
  const [retBusy, setRetBusy] = useState(false);

  const loadHealthAndAutoWatch = useCallback(async () => {
    setHealthLoading(true);
    try {
      const [aw, hr, gaps, storage, rules] = await Promise.all([
        fetchAutoWatchConfig(),
        fetchHealthAudit(),
        fetchMissingEpisodes(),
        fetchStorageAnalytics(),
        fetchRetentionRules(),
      ]);
      setAutoWatch(aw);
      setHealthReport(hr);
      setMissingGaps(gaps);
      setStorageStats(storage);
      setRetentionRules(rules);
      const defaults: string[] = [
        ...hr.orphanFiles.map((o) => o.filePath),
        ...hr.duplicateGroups.flatMap((g) => g.files.slice(1).map((f) => f.filePath)),
      ];
      setSelectedCleanPaths(defaults);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to run health audit.');
    } finally {
      setHealthLoading(false);
    }
  }, []);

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

  useEffect(() => {
    if (tab === 'health' && !healthReport && !healthLoading) {
      loadHealthAndAutoWatch();
    }
    if (tab === 'transcoding' && !hwProbe && !hwProbing) {
      setHwProbing(true);
      fetchHardwareTranscodeProbe()
        .then((res) => {
          if (res) setHwProbe(res);
        })
        .finally(() => setHwProbing(false));
    }
  }, [tab, healthReport, healthLoading, loadHealthAndAutoWatch, hwProbe, hwProbing]);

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
      <div className="flex flex-col gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F1F5F9]">
            Server Dashboard &amp; Settings
          </h1>
          <p className="text-xs text-[#94A3B8]">
            Manage media folders, MediaGrabber bridge keys, Live TV feeds, mobile bar layout,
            FFmpeg transcoding, plugins, and server health in one place.
          </p>
        </div>

        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar rounded-lg border border-[#1E293B] bg-[#111622] p-1">
          {(
            [
              { id: 'overview', label: 'Overview', icon: <Activity size={14} /> },
              { id: 'libraries', label: 'Libraries & Folders', icon: <HardDrive size={14} /> },
              { id: 'integrations', label: 'Integrations & Bridge', icon: <Link2 size={14} /> },
              { id: 'appearance', label: 'Appearance & Mobile Bar', icon: <Palette size={14} /> },
              { id: 'transcoding', label: 'Transcoding', icon: <Sliders size={14} /> },
              { id: 'plugins', label: 'Plugins', icon: <Puzzle size={14} /> },
              { id: 'tasks', label: 'Tasks', icon: <Wrench size={14} /> },
              { id: 'health', label: 'Health & Cleanup', icon: <HeartPulse size={14} /> },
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

          {/* Updates (Full Release & Nightly) & Install Instructions */}
          <UpdateAndInstallCard />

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

          {/* Hardware Acceleration Capability Probe */}
          <div className="rounded-lg border border-[#1E293B] bg-[#0A0D14]/80 p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#F1F5F9]">
                Hardware Encoder Capability Probe
              </span>
              <button
                type="button"
                disabled={hwProbing}
                onClick={() => {
                  setHwProbing(true);
                  fetchHardwareTranscodeProbe()
                    .then((res) => {
                      if (res) setHwProbe(res);
                    })
                    .finally(() => setHwProbing(false));
                }}
                className="rounded border border-[#1E293B] bg-[#111622] px-2.5 py-1 text-[11px] text-[#CBD5E1] hover:border-[#2563EB]"
              >
                {hwProbing ? 'Probing...' : 'Re-Probe Encoders'}
              </button>
            </div>
            {hwProbe && (
              <div className="flex flex-wrap items-center gap-2 font-mono-data text-[11px]">
                <span className="rounded bg-[#111622] px-2 py-1 text-cyan-300">
                  Recommended: {hwProbe.recommendedEncoder}
                </span>
                {(
                  [
                    ['VAAPI', hwProbe.encoders.vaapi],
                    ['NVENC', hwProbe.encoders.nvenc],
                    ['QSV', hwProbe.encoders.qsv],
                    ['VideoToolbox', hwProbe.encoders.videotoolbox],
                    ['libx264', hwProbe.encoders.libx264],
                  ] as const
                ).map(([label, supported]) => (
                  <span
                    key={label}
                    className={`rounded px-2 py-1 ${
                      supported ? 'bg-emerald-950/50 text-emerald-300' : 'bg-[#111622] text-[#64748B]'
                    }`}
                  >
                    {label}: {supported ? 'Yes' : 'No'}
                  </span>
                ))}
                {hwProbe.driDevices.length > 0 && (
                  <span className="text-[#94A3B8]">DRI: {hwProbe.driDevices.join(', ')}</span>
                )}
              </div>
            )}
          </div>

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

      {/* TAB 5: HEALTH AUDIT, DUPLICATES & AUTO-WATCH SCHEDULER */}
      {tab === 'health' && (
        <div className="space-y-6">
          {/* Auto-Watch & Auto-Organize Card */}
          <section className="rounded-xl border border-[#1E293B] bg-[#111622] p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
                  Auto-Watch &amp; Shorts Auto-Organize Scheduler
                </h2>
                <p className="text-xs text-[#94A3B8]">
                  Automatically rescans media libraries on an interval and routes vertical YouTube Shorts into your Gallery/Shorts folder.
                </p>
              </div>
              <button
                type="button"
                disabled={autoWatchBusy}
                onClick={async () => {
                  setAutoWatchBusy(true);
                  try {
                    const res = await triggerAutoWatchRun();
                    setAutoWatch(res.config);
                    await onRescanAll();
                    setStatusMessage(`Auto-watch completed: ${res.config.lastSummary}`);
                  } finally {
                    setAutoWatchBusy(false);
                  }
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <RefreshCw size={13} className={autoWatchBusy ? 'animate-spin' : ''} />
                Run Now
              </button>
            </div>

            {autoWatch && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 pt-1">
                <label className="flex items-center justify-between rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3.5 py-2.5 text-xs text-[#F1F5F9]">
                  <span>Enable Background Auto-Watch</span>
                  <input
                    type="checkbox"
                    checked={autoWatch.enabled}
                    onChange={async (e) => {
                      const next = await saveAutoWatchConfig({ enabled: e.target.checked });
                      setAutoWatch(next);
                      setStatusMessage(`Auto-Watch ${next.enabled ? 'enabled' : 'paused'}.`);
                    }}
                    className="h-4 w-4 accent-[#2563EB]"
                  />
                </label>

                <label className="flex items-center justify-between rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3.5 py-2.5 text-xs text-[#F1F5F9]">
                  <span>Auto-Move Shorts to Gallery</span>
                  <input
                    type="checkbox"
                    checked={autoWatch.autoOrganizeShorts}
                    onChange={async (e) => {
                      const next = await saveAutoWatchConfig({ autoOrganizeShorts: e.target.checked });
                      setAutoWatch(next);
                    }}
                    className="h-4 w-4 accent-[#2563EB]"
                  />
                </label>

                <div className="flex items-center justify-between rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3.5 py-2 text-xs text-[#F1F5F9]">
                  <span className="inline-flex items-center gap-1.5">
                    <Clock size={13} className="text-[#38BDF8]" />
                    Interval
                  </span>
                  <select
                    value={autoWatch.intervalMinutes}
                    onChange={async (e) => {
                      const next = await saveAutoWatchConfig({ intervalMinutes: Number(e.target.value) });
                      setAutoWatch(next);
                    }}
                    className="rounded border border-[#1E293B] bg-[#111622] px-2 py-1 font-mono-data text-xs text-white"
                  >
                    <option value={5}>Every 5m</option>
                    <option value={15}>Every 15m</option>
                    <option value={18}>Every 18m</option>
                    <option value={20}>Every 20m</option>
                    <option value={30}>Every 30m</option>
                    <option value={60}>Every 60m</option>
                  </select>
                </div>
              </div>
            )}

            {autoWatch?.lastSummary && (
              <p className="font-mono-data text-[11px] text-[#94A3B8]">
                Last run:{' '}
                {autoWatch.lastRunAt ? new Date(autoWatch.lastRunAt).toLocaleString() : 'Never'} ·{' '}
                {autoWatch.lastSummary}
              </p>
            )}
          </section>

          {/* Health Audit KPI & Cleaner */}
          <section className="rounded-xl border border-[#1E293B] bg-[#111622] p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
                  Library Health, Duplicates &amp; Temp Cleaner
                </h2>
                <p className="text-xs text-[#94A3B8]">
                  Audits configured storage paths for duplicate files, incomplete downloads (`.part`, `.ytdl`, `.tmp`), missing posters/subtitles, and disk capacity.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={healthLoading}
                  onClick={loadHealthAndAutoWatch}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3.5 text-xs font-medium text-[#F1F5F9] hover:bg-[#161D2D]"
                >
                  <RefreshCw size={13} className={healthLoading ? 'animate-spin' : ''} />
                  Re-Audit Libraries
                </button>
                {selectedCleanPaths.length > 0 && (
                  <button
                    type="button"
                    disabled={cleaningFiles}
                    onClick={async () => {
                      setCleaningFiles(true);
                      try {
                        const res = await cleanHealthFiles(selectedCleanPaths);
                        setStatusMessage(`Removed ${res.deletedCount} files cleanly.`);
                        await loadHealthAndAutoWatch();
                        await onRescanAll();
                      } finally {
                        setCleaningFiles(false);
                      }
                    }}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-red-600 px-3.5 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50"
                  >
                    <Trash2 size={13} />
                    Clean Selected ({selectedCleanPaths.length})
                  </button>
                )}
              </div>
            </div>

            {healthReport && (
              <>
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <div className="rounded-lg border border-[#1E293B] bg-[#0A0D14] p-3.5">
                    <p className="text-[11px] text-[#94A3B8]">Files Scanned</p>
                    <p className="font-mono-data mt-1 text-xl font-bold text-[#F1F5F9]">
                      {healthReport.totalFiles}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#1E293B] bg-[#0A0D14] p-3.5">
                    <p className="text-[11px] text-[#94A3B8]">Duplicate Groups</p>
                    <p className="font-mono-data mt-1 text-xl font-bold text-amber-300">
                      {healthReport.duplicateGroups.length} ({formatBytes(healthReport.reclaimableDuplicateBytes)})
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#1E293B] bg-[#0A0D14] p-3.5">
                    <p className="text-[11px] text-[#94A3B8]">Orphaned / 0-Byte Files</p>
                    <p className="font-mono-data mt-1 text-xl font-bold text-red-300">
                      {healthReport.orphanFiles.length}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#1E293B] bg-[#0A0D14] p-3.5">
                    <p className="text-[11px] text-[#94A3B8]">Missing Artwork / Subs</p>
                    <p className="font-mono-data mt-1 text-xl font-bold text-[#38BDF8]">
                      {healthReport.missingArtworkCount} · {healthReport.missingSubtitlesCount}
                    </p>
                  </div>
                </div>

                {/* Per-Library Disk Usage */}
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-[#94A3B8]">
                    Storage Paths &amp; Free Space
                  </h3>
                  <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                    {healthReport.libraryStats.map((stat) => (
                      <div
                        key={stat.library}
                        className="flex items-center justify-between gap-3 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3.5 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-medium capitalize text-[#F1F5F9]">{stat.library}</p>
                          <p className="font-mono-data truncate text-[11px] text-[#64748B]">
                            {stat.path}
                          </p>
                        </div>
                        <div className="text-right font-mono-data shrink-0">
                          <p className="text-[#F1F5F9]">
                            {stat.fileCount} files · {formatBytes(stat.totalBytes)}
                          </p>
                          {stat.freeBytes !== null && (
                            <p className="text-[11px] text-emerald-400">
                              {formatBytes(stat.freeBytes)} free
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Orphaned Files */}
                {healthReport.orphanFiles.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-red-300">
                      Incomplete / Zero-Byte Files ({healthReport.orphanFiles.length})
                    </h3>
                    <div className="max-h-56 divide-y divide-[#1E293B] overflow-y-auto rounded-lg border border-[#1E293B] bg-[#0A0D14]">
                      {healthReport.orphanFiles.map((orf) => {
                        const checked = selectedCleanPaths.includes(orf.filePath);
                        return (
                          <label
                            key={orf.filePath}
                            className="flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2 text-xs hover:bg-white/[0.03]"
                          >
                            <span className="flex min-w-0 items-center gap-2.5">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  setSelectedCleanPaths((prev) =>
                                    e.target.checked
                                      ? [...prev, orf.filePath]
                                      : prev.filter((p) => p !== orf.filePath)
                                  );
                                }}
                                className="h-3.5 w-3.5 accent-red-500"
                              />
                              <span className="truncate font-mono-data text-[#F1F5F9]">
                                {orf.filePath.split(/[\\/]/).pop()}
                              </span>
                            </span>
                            <span className="font-mono-data shrink-0 text-[11px] text-[#94A3B8]">
                              {orf.reason} · {formatBytes(orf.sizeBytes)}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Duplicates */}
                {healthReport.duplicateGroups.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-amber-300">
                      Exact Filename &amp; Size Duplicates ({healthReport.duplicateGroups.length} groups)
                    </h3>
                    <div className="max-h-72 space-y-2 overflow-y-auto">
                      {healthReport.duplicateGroups.map((grp) => (
                        <div
                          key={grp.key}
                          className="rounded-lg border border-[#1E293B] bg-[#0A0D14] p-3 text-xs space-y-1.5"
                        >
                          <p className="font-medium text-[#F1F5F9]">
                            {grp.key} · {formatBytes(grp.sizeBytes)} each
                          </p>
                          {grp.files.map((f, idx) => {
                            const checked = selectedCleanPaths.includes(f.filePath);
                            return (
                              <label
                                key={f.filePath}
                                className="flex cursor-pointer items-center justify-between gap-2 text-[11px] text-[#94A3B8]"
                              >
                                <span className="flex min-w-0 items-center gap-2">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) => {
                                      setSelectedCleanPaths((prev) =>
                                        e.target.checked
                                          ? [...prev, f.filePath]
                                          : prev.filter((p) => p !== f.filePath)
                                      );
                                    }}
                                    className="h-3.5 w-3.5 accent-amber-500"
                                  />
                                  <span className="truncate font-mono-data">{f.filePath}</span>
                                </span>
                                <span className="shrink-0 text-[10px]">
                                  {idx === 0 ? 'Primary (Keep)' : `Duplicate #${idx}`}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </section>

          {/* Batch Filename Cleaner & TV Season Sorter */}
          <section className="rounded-xl border border-[#1E293B] bg-[#111622] p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
                  Batch Filename Cleaner &amp; TV Season Sorter
                </h2>
                <p className="text-xs text-[#94A3B8]">
                  Dry-run preview to strip release scene tags and tidy TV episodes into Season folders.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={renameScanning}
                  onClick={async () => {
                    setRenameScanning(true);
                    try {
                      const items = await fetchRenamePreview();
                      setRenameItems(items);
                      setSelectedRenamePaths(items.map((it) => it.currentPath));
                    } finally {
                      setRenameScanning(false);
                    }
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3.5 text-xs font-medium text-[#F1F5F9] hover:border-[#2563EB] disabled:opacity-50"
                >
                  <RefreshCw size={13} className={renameScanning ? 'animate-spin' : ''} />
                  {renameScanning ? 'Scanning...' : 'Preview Clean Names'}
                </button>
                {selectedRenamePaths.length > 0 && (
                  <button
                    type="button"
                    disabled={applyingRenames}
                    onClick={async () => {
                      setApplyingRenames(true);
                      try {
                        const ops = renameItems
                          .filter((it) => selectedRenamePaths.includes(it.currentPath))
                          .map((it) => ({ currentPath: it.currentPath, proposedPath: it.proposedPath }));
                        const res = await applyBatchRename(ops);
                        if (res.catalog) onServerCatalogUpdated(res.catalog);
                        setStatusMessage(`Renamed ${res.renamedCount} media files cleanly.`);
                        const refreshed = await fetchRenamePreview();
                        setRenameItems(refreshed);
                        setSelectedRenamePaths(refreshed.map((it) => it.currentPath));
                      } finally {
                        setApplyingRenames(false);
                      }
                    }}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                  >
                    Apply Selected ({selectedRenamePaths.length})
                  </button>
                )}
              </div>
            </div>

            {renameItems.length > 0 ? (
              <div className="max-h-64 divide-y divide-[#1E293B] overflow-y-auto rounded-lg border border-[#1E293B] bg-[#0A0D14]">
                {renameItems.map((it) => {
                  const checked = selectedRenamePaths.includes(it.currentPath);
                  return (
                    <label
                      key={it.currentPath}
                      className="flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-xs hover:bg-white/[0.02]"
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setSelectedRenamePaths((prev) =>
                              e.target.checked
                                ? [...prev, it.currentPath]
                                : prev.filter((p) => p !== it.currentPath)
                            )
                          }
                          className="h-3.5 w-3.5 accent-[#2563EB]"
                        />
                        <span className="min-w-0 space-y-0.5">
                          <span className="block truncate font-mono-data text-[#94A3B8] line-through">
                            {it.currentName}
                          </span>
                          <span className="block truncate font-mono-data text-emerald-300">
                            {it.proposedName}
                          </span>
                        </span>
                      </span>
                      <span className="font-mono-data shrink-0 text-[10px] uppercase text-[#64748B]">
                        {it.category}
                      </span>
                    </label>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-[#64748B]">
                Click &ldquo;Preview Clean Names&rdquo; to inspect suggested filename cleanup &amp; Season folder sorting.
              </p>
            )}
          </section>

          {/* Storage Breakdown, Codec Stats & Cache Cleaner */}
          <section className="rounded-xl border border-[#1E293B] bg-[#111622] p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
                  Storage Breakdown, Codec Mix &amp; Cache Cleaner
                </h2>
                <p className="text-xs text-[#94A3B8]">
                  Inspect disk share by library, top largest media files, container/codec counts, and clean stale transcode or preview caches.
                </p>
              </div>
              <button
                type="button"
                disabled={cacheCleaning}
                onClick={async () => {
                  setCacheCleaning(true);
                  try {
                    const res = await cleanServerCaches();
                    setStatusMessage(`Cleaned ${formatBytes(res.reclaimedBytes)} of stale thumbnail/transcode caches.`);
                    const refreshed = await fetchStorageAnalytics();
                    setStorageStats(refreshed);
                  } finally {
                    setCacheCleaning(false);
                  }
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3.5 text-xs font-medium text-[#38BDF8] hover:border-[#38BDF8] disabled:opacity-50"
              >
                <Trash2 size={13} />
                {cacheCleaning ? 'Cleaning Caches...' : 'Clean Preview & Transcode Caches'}
              </button>
            </div>

            {storageStats && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#CBD5E1]">
                  <span>
                    Total Library Footprint:{' '}
                    <strong className="font-mono-data text-white">{formatBytes(storageStats.totalMediaBytes)}</strong>
                  </span>
                  <span className="font-mono-data text-[#94A3B8]">
                    Reclaimable Cache: {formatBytes(storageStats.cacheBytes)}
                  </span>
                </div>

                {/* Stacked Bar */}
                {storageStats.totalMediaBytes > 0 && (
                  <div className="flex h-3 w-full overflow-hidden rounded-full bg-[#07090F]">
                    {storageStats.byLibrary.map((lib, idx) => {
                      const pct = Math.max(2, (lib.bytes / storageStats.totalMediaBytes) * 100);
                      const colors = ['#2563EB', '#3B82F6', '#06B6D4', '#EC4899', '#8B5CF6', '#F59E0B', '#10B981'];
                      return (
                        <div
                          key={lib.library}
                          title={`${lib.library}: ${formatBytes(lib.bytes)} (${lib.fileCount} files)`}
                          style={{ width: `${pct}%`, backgroundColor: colors[idx % colors.length] }}
                        />
                      );
                    })}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <div className="space-y-2 rounded-lg border border-[#1E293B] bg-[#0A0D14] p-3.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-[#94A3B8]">
                      Codec &amp; Container Breakdown
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {storageStats.codecBreakdown.map((c) => (
                        <span
                          key={c.codec}
                          className="rounded-md border border-[#1E293B] bg-[#111622] px-2.5 py-1 font-mono-data text-[11px] text-[#F1F5F9]"
                        >
                          {c.codec}: {c.count} ({formatBytes(c.bytes)})
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2 rounded-lg border border-[#1E293B] bg-[#0A0D14] p-3.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-[#94A3B8]">
                      Largest Files
                    </p>
                    <div className="max-h-36 space-y-1.5 overflow-y-auto text-xs">
                      {storageStats.largestFiles.slice(0, 8).map((f) => (
                        <div key={f.id} className="flex items-center justify-between gap-2">
                          <span className="truncate font-mono-data text-[#CBD5E1]">
                            {f.title} ({f.ext.toUpperCase()})
                          </span>
                          <span className="font-mono-data shrink-0 text-[11px] text-[#38BDF8]">
                            {formatBytes(f.bytes)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* TV Missing Episode & Season Gap Detector */}
          <section className="rounded-xl border border-[#1E293B] bg-[#111622] p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
                  TV Missing Episode &amp; Season Gap Detector
                </h2>
                <p className="text-xs text-[#94A3B8]">
                  Scans TV series seasons for missing episode numbers (e.g. gaps between S01E02 and S01E04) and queues them for download.
                </p>
              </div>
              <span className="rounded-full border border-[#1E293B] bg-[#0A0D14] px-3 py-1 font-mono-data text-xs text-amber-300">
                {missingGaps.length} gaps detected
              </span>
            </div>

            {missingGaps.length === 0 ? (
              <p className="text-xs text-emerald-400">
                No missing episode numbering gaps found in your TV library.
              </p>
            ) : (
              <div className="max-h-60 divide-y divide-[#1E293B] overflow-y-auto rounded-lg border border-[#1E293B] bg-[#0A0D14]">
                {missingGaps.map((g, idx) => {
                  const codes = g.missingEpisodes
                    .map((n) => `S${String(g.season).padStart(2, '0')}E${String(n).padStart(2, '0')}`)
                    .join(', ');
                  return (
                    <div
                      key={`${g.showTitle}_${g.season}_${idx}`}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-[#F1F5F9]">
                          {g.showTitle} · Season {g.season}
                        </p>
                        <p className="font-mono-data text-[11px] text-amber-300">
                          Missing: {codes}
                        </p>
                      </div>
                      {onSendToGrabber && (
                        <button
                          type="button"
                          onClick={() => onSendToGrabber(`${g.showTitle} ${codes.split(',')[0]}`)}
                          className="rounded-lg bg-[#2563EB] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#1D4ED8]"
                        >
                          Send to Grabber
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Auto-Expiry & Retention Rules */}
          <section className="rounded-xl border border-[#1E293B] bg-[#111622] p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-[#F1F5F9]">
                  Auto-Expiry &amp; Retention Rules
                </h2>
                <p className="text-xs text-[#94A3B8]">
                  Automatically prune aged DVR recordings, downloaded Shorts, or split Radio recordings after N days.
                </p>
              </div>
              <button
                type="button"
                disabled={retBusy}
                onClick={async () => {
                  setRetBusy(true);
                  try {
                    const res = await runRetentionRulesNow();
                    setRetentionRules(res.rules || []);
                    if (res.catalog) onServerCatalogUpdated(res.catalog as ServerCatalogResponse);
                    setStatusMessage(`Retention sweep finished (${res.deletedCount} expired files removed).`);
                  } finally {
                    setRetBusy(false);
                  }
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3.5 text-xs font-medium text-white hover:border-[#2563EB] disabled:opacity-50"
              >
                <RefreshCw size={13} className={retBusy ? 'animate-spin' : ''} />
                Run Retention Sweep
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!retName.trim()) return;
                const next = await createRetentionRule({
                  name: retName.trim(),
                  target: retTarget,
                  maxAgeDays: retDays,
                  watchedOnly: retWatchedOnly,
                });
                setRetentionRules(next);
                setRetName('');
              }}
              className="grid grid-cols-1 gap-2 sm:grid-cols-5"
            >
              <input
                type="text"
                required
                value={retName}
                onChange={(e) => setRetName(e.target.value)}
                placeholder="Rule name (e.g. News DVR 7d)"
                className="sm:col-span-2 h-9 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 text-xs text-white"
              />
              <select
                value={retTarget}
                onChange={(e) => setRetTarget(e.target.value as RetentionRule['target'])}
                className="h-9 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-2.5 text-xs text-white"
              >
                <option value="dvr">Live TV DVR</option>
                <option value="shorts">Shorts &amp; Gallery</option>
                <option value="radio-recordings">Radio Recordings</option>
              </select>
              <input
                type="number"
                min={1}
                max={365}
                value={retDays}
                onChange={(e) => setRetDays(Math.max(1, Number(e.target.value) || 7))}
                className="h-9 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 font-mono-data text-xs text-white"
                title="Max age in days"
              />
              <button
                type="submit"
                className="h-9 rounded-lg bg-[#2563EB] px-3 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
              >
                Add Rule
              </button>
            </form>

            {retentionRules.length > 0 && (
              <div className="divide-y divide-[#1E293B] rounded-lg border border-[#1E293B] bg-[#0A0D14]">
                {retentionRules.map((rule) => (
                  <div key={rule.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                    <div>
                      <p className="font-semibold text-[#F1F5F9]">{rule.name}</p>
                      <p className="font-mono-data text-[11px] text-[#94A3B8]">
                        Target: {rule.target} · Delete after {rule.maxAgeDays} days · Deleted {rule.lastDeletedCount ?? 0}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={async () => setRetentionRules(await deleteRetentionRule(rule.id))}
                      className="rounded border border-[#1E293B] p-1.5 text-[#94A3B8] hover:text-red-400"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* CONSOLIDATED ADMIN SETTINGS TABS */}
      {tab === 'libraries' && settingsProps && (
        <SettingsView {...settingsProps} visibleSection="libraries" />
      )}
      {tab === 'integrations' && settingsProps && (
        <SettingsView {...settingsProps} visibleSection="integrations" />
      )}
      {tab === 'appearance' && settingsProps && (
        <SettingsView {...settingsProps} visibleSection="appearance" />
      )}
    </div>
  );
};
