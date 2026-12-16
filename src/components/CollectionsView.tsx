import React, { useEffect, useMemo, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  Copy,
  Dices,
  Download,
  DownloadCloud,
  FolderPlus,
  HardDriveDownload,
  Inbox,
  Layers,
  ListMusic,
  Play,
  Plus,
  Search,
  Share2,
  Shuffle,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  MediaCollection,
  MediaItem,
  OfflineCachedItem,
  PlaybackProgress,
  SmartCollectionRule,
  WatchlistEntry,
} from '../types/omnigrid';
import {
  addToWatchlist,
  createShareLink,
  fetchWatchlist,
  removeFromWatchlist,
} from '../services/bridge-pro';
import { formatBytes, getCleanMediaTitle, groupMoviesByBoxset } from '../utils/format';
import { MediaArtwork } from './MediaArtwork';

interface CollectionsViewProps {
  collections: MediaCollection[];
  allItems: MediaItem[];
  progressMap?: Record<string, PlaybackProgress>;
  offlineItems: Record<string, OfflineCachedItem>;
  totalOfflineBytes: number;
  onSaveCollection: (payload: Partial<MediaCollection> & { name: string }) => Promise<void>;
  onDeleteCollection: (id: string) => Promise<void>;
  onPlayMediaItem: (item: MediaItem) => void;
  onPlayCollectionQueue?: (items: MediaItem[], shuffle?: boolean) => void;
  onUnpinOffline: (id: string) => Promise<void>;
  onClearOffline: () => Promise<void>;
  onSendToGrabber?: (queryOrTitle: string) => void;
  onOpenRoulette?: () => void;
  onOpenRequests?: () => void;
}

function evaluateSmartRules(
  item: MediaItem,
  col: MediaCollection,
  progressMap: Record<string, PlaybackProgress>
): boolean {
  const rules = col.rules || [];
  if (rules.length === 0) return false;
  const nowMs = Date.now();
  return rules.every((rule) => {
    const val = rule.value.trim().toLowerCase();
    if (rule.field === 'unwatched') {
      const prog = progressMap[item.id];
      const watched = Boolean(prog && prog.durationSec > 0 && prog.positionSec / prog.durationSec >= 0.85);
      return val === 'false' ? watched : !watched;
    }
    if (rule.field === 'recentDays') {
      const days = Number(val) || 7;
      const modMs = new Date(item.modifiedAt || 0).getTime();
      return Number.isFinite(modMs) && nowMs - modMs <= days * 86400 * 1000;
    }
    if (rule.field === 'maxDurationMin') {
      const maxMin = Number(val);
      if (!Number.isFinite(maxMin) || !item.runtimeMin) return false;
      return item.runtimeMin <= maxMin;
    }
    if (rule.field === 'minDurationMin') {
      const minMin = Number(val);
      if (!Number.isFinite(minMin) || !item.runtimeMin) return false;
      return item.runtimeMin >= minMin;
    }
    if (!val) return true;
    if (rule.field === 'genre') {
      return (item.genres || []).some((g) => g.toLowerCase().includes(val));
    }
    if (rule.field === 'sourceLibrary') {
      return (item.sourceLibrary || '').toLowerCase() === val;
    }
    if (rule.field === 'kind') {
      return item.kind.toLowerCase() === val;
    }
    if (rule.field === 'year') {
      const y = Number(item.year || 0);
      const target = Number(val);
      if (rule.operator === 'gte') return y >= target;
      if (rule.operator === 'lte') return y > 0 && y <= target;
      return String(item.year || '') === val;
    }
    return item.title.toLowerCase().includes(val);
  });
}

const SMART_STARTER_PRESETS: Array<{
  label: string;
  name: string;
  description: string;
  rules: SmartCollectionRule[];
}> = [
  {
    label: 'Unwatched Under 100m',
    name: 'Quick Watch (Under 100m)',
    description: 'Unwatched titles with runtime 100 minutes or less.',
    rules: [
      { field: 'unwatched', operator: 'is', value: 'true' },
      { field: 'maxDurationMin', operator: 'lte', value: '100' },
    ],
  },
  {
    label: 'Added Last 14 Days',
    name: 'Fresh Additions (14d)',
    description: 'Media added or modified within the last two weeks.',
    rules: [{ field: 'recentDays', operator: 'lte', value: '14' }],
  },
  {
    label: 'Classic Cinema (<2000)',
    name: 'Classic Vault (Pre-2000)',
    description: 'Released before the year 2000.',
    rules: [{ field: 'year', operator: 'lte', value: '1999' }],
  },
  {
    label: 'Recent Decade (2020+)',
    name: '2020s Releases',
    description: 'Titles released in 2020 or later.',
    rules: [{ field: 'year', operator: 'gte', value: '2020' }],
  },
];

export const CollectionsView: React.FC<CollectionsViewProps> = ({
  collections,
  allItems,
  progressMap = {},
  offlineItems,
  totalOfflineBytes,
  onSaveCollection,
  onDeleteCollection,
  onPlayMediaItem,
  onPlayCollectionQueue,
  onUnpinOffline,
  onClearOffline,
  onSendToGrabber,
  onOpenRoulette,
  onOpenRequests,
}) => {
  const [tab, setTab] = useState<'collections' | 'smart' | 'watchlist' | 'offline'>('collections');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showCreator, setShowCreator] = useState(false);

  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newKind, setNewKind] = useState<'manual' | 'smart'>('manual');
  const [smartRules, setSmartRules] = useState<SmartCollectionRule[]>([
    { field: 'genre', operator: 'contains', value: '' },
  ]);
  const [saving, setSaving] = useState(false);

  // Watchlist & Share Collection state
  const [watchlist, setWatchlist] = useState<WatchlistEntry[]>([]);
  const [watchTitle, setWatchTitle] = useState('');
  const [watchType, setWatchType] = useState<'movie' | 'tv' | 'anime'>('movie');
  const [watchYear, setWatchYear] = useState('');
  const [collectionShareUrl, setCollectionShareUrl] = useState<string | null>(null);
  const [copiedColShare, setCopiedColShare] = useState(false);
  const [cloningCol, setCloningCol] = useState(false);
  const [collectionFilter, setCollectionFilter] = useState('');
  const [savedGenreKey, setSavedGenreKey] = useState<string | null>(null);

  useEffect(() => {
    fetchWatchlist().then(setWatchlist);
  }, []);

  const itemMap = useMemo(() => new Map(allItems.map((i) => [i.id, i])), [allItems]);

  // Auto-generated Franchise Boxsets + Genre Smart Collections from real metadata
  const movieBoxsets = useMemo(() => groupMoviesByBoxset(allItems), [allItems]);

  const autoSmartCollections = useMemo(() => {
    const byGenre = new Map<string, MediaItem[]>();
    for (const item of allItems) {
      for (const g of item.genres || []) {
        const clean = g.trim();
        if (!clean) continue;
        const list = byGenre.get(clean) || [];
        list.push(item);
        byGenre.set(clean, list);
      }
    }
    return Array.from(byGenre.entries())
      .filter(([, list]) => list.length >= 2)
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 12)
      .map(([genre, items]) => ({ genre, items }));
  }, [allItems]);

  const resolvedCollections = useMemo(
    () =>
      collections.map((c) => {
        const matched =
          c.kind === 'smart'
            ? allItems.filter((it) => evaluateSmartRules(it, c, progressMap))
            : (c.itemIds || []).map((id) => itemMap.get(id)).filter((x): x is MediaItem => Boolean(x));
        return { ...c, items: matched };
      }),
    [collections, allItems, itemMap, progressMap]
  );

  const activeCollection =
    resolvedCollections.find((c) => c.id === selectedId) || resolvedCollections[0] || null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setSaving(true);
    try {
      const cleanedRules = smartRules
        .map((r) => ({
          ...r,
          value: r.field === 'unwatched' && !r.value.trim() ? 'true' : r.value.trim(),
        }))
        .filter((r) => r.field === 'unwatched' || r.value.length > 0);
      await onSaveCollection({
        name: newName.trim(),
        description: newDesc.trim(),
        kind: newKind,
        itemIds: [],
        rules: newKind === 'smart' ? cleanedRules : [],
      });
      setNewName('');
      setNewDesc('');
      setSmartRules([{ field: 'genre', operator: 'contains', value: '' }]);
      setShowCreator(false);
    } finally {
      setSaving(false);
    }
  };

  const offlineList = Object.values(offlineItems).sort((a, b) => b.cachedAt - a.cachedAt);

  return (
    <div className="space-y-6 pb-10">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F1F5F9]">
            Collections, Playlists & Offline Vault
          </h1>
          <p className="text-sm text-[#94A3B8]">
            Organize custom playlists, rule-based smart collections, and browser-cached offline media.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] p-1">
            <button
              type="button"
              onClick={() => setTab('collections')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                tab === 'collections' ? 'bg-[#2563EB] text-white' : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              My Collections ({collections.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('smart')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                tab === 'smart' ? 'bg-[#2563EB] text-white' : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              Auto Genres ({autoSmartCollections.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('watchlist')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                tab === 'watchlist' ? 'bg-[#EC4899] text-white' : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              Watchlist ({watchlist.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('offline')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                tab === 'offline' ? 'bg-[#10B981] text-[#07090F] font-semibold' : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              Offline Vault ({offlineList.length})
            </button>
          </div>

          {onOpenRoulette && (
            <button
              type="button"
              onClick={onOpenRoulette}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-2 text-xs font-medium text-[#F59E0B] hover:border-[#F59E0B] whitespace-nowrap shrink-0"
            >
              <Dices size={13} />
              Watch Roulette
            </button>
          )}
          {onOpenRequests && (
            <button
              type="button"
              onClick={onOpenRequests}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-2 text-xs font-medium text-[#A855F7] hover:border-[#A855F7] whitespace-nowrap shrink-0"
            >
              <Inbox size={13} />
              Requests
            </button>
          )}

          <a
            href="/api/server/export/playlist.m3u?source=music"
            download="omnigrid-music.m3u"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-white whitespace-nowrap shrink-0"
          >
            <Download size={13} />
            M3U
          </a>

          <button
            type="button"
            onClick={() => setShowCreator((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
          >
            <Plus size={14} />
            New Collection
          </button>
        </div>
      </div>

      {showCreator && (
        <form
          onSubmit={handleCreate}
          className="rounded-xl border border-[#1E293B] bg-[#111622] p-5 space-y-4"
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs text-[#94A3B8]">Collection Name</label>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Weekend Sci-Fi, Synthwave Drive"
                className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#07090F] px-3 text-xs text-[#F1F5F9]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[#94A3B8]">Type</label>
              <select
                value={newKind}
                onChange={(e) => setNewKind(e.target.value === 'smart' ? 'smart' : 'manual')}
                className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#07090F] px-3 text-xs text-[#F1F5F9]"
              >
                <option value="manual">Manual Playlist / Collection</option>
                <option value="smart">Smart Rule Collection</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-[#94A3B8]">Description</label>
              <input
                type="text"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Optional note..."
                className="h-9 w-full rounded-lg border border-[#1E293B] bg-[#07090F] px-3 text-xs text-[#F1F5F9]"
              />
            </div>
          </div>

          {newKind === 'smart' && (
            <div className="space-y-2.5 border-t border-[#1E293B] pt-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-[#94A3B8]">Quick Templates:</span>
                {SMART_STARTER_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      setNewName(preset.name);
                      setNewDesc(preset.description);
                      setSmartRules(preset.rules.map((r) => ({ ...r })));
                    }}
                    className="rounded-md border border-[#1E293B] bg-[#07090F] px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] hover:border-[#F59E0B] hover:text-[#FCD34D]"
                  >
                    + {preset.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#94A3B8]">
                  Multi-Rule Filter (all rules must match)
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setSmartRules((prev) => [
                      ...prev,
                      { field: 'unwatched', operator: 'is', value: 'true' },
                    ])
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-[#1E293B] bg-[#07090F] px-2.5 py-1 text-[11px] font-medium text-[#38BDF8] hover:border-[#38BDF8]"
                >
                  <Plus size={11} /> Add Rule
                </button>
              </div>
              {smartRules.map((rule, rIdx) => (
                <div key={rIdx} className="grid gap-2.5 sm:grid-cols-12">
                  <select
                    value={rule.field === 'year' && rule.operator === 'lte' ? 'year_lte' : rule.field}
                    onChange={(e) => {
                      const rawVal = e.target.value;
                      const f = (rawVal === 'year_lte' ? 'year' : rawVal) as SmartCollectionRule['field'];
                      setSmartRules((prev) =>
                        prev.map((x, idx) =>
                          idx === rIdx
                            ? {
                                field: f,
                                operator:
                                  rawVal === 'year_lte'
                                    ? 'lte'
                                    : f === 'year'
                                    ? 'gte'
                                    : f === 'maxDurationMin'
                                    ? 'lte'
                                    : f === 'minDurationMin'
                                    ? 'gte'
                                    : 'contains',
                                value: f === 'unwatched' ? 'true' : x.value,
                              }
                            : x
                        )
                      );
                    }}
                    className="h-9 rounded-lg border border-[#1E293B] bg-[#07090F] px-3 text-xs text-[#F1F5F9] sm:col-span-5"
                  >
                    <option value="genre">Genre contains</option>
                    <option value="sourceLibrary">Library equals (movies, tv, music, comics, gallery)</option>
                    <option value="year">Release Year (&gt;=)</option>
                    <option value="year_lte">Release Year (&lt;=)</option>
                    <option value="unwatched">Unwatched status</option>
                    <option value="recentDays">Added in last N days</option>
                    <option value="maxDurationMin">Max Runtime (min)</option>
                    <option value="minDurationMin">Min Runtime (min)</option>
                    <option value="title">Title contains</option>
                  </select>
                  {rule.field === 'unwatched' ? (
                    <select
                      value={rule.value || 'true'}
                      onChange={(e) =>
                        setSmartRules((prev) =>
                          prev.map((x, idx) => (idx === rIdx ? { ...x, value: e.target.value } : x))
                        )
                      }
                      className="h-9 rounded-lg border border-[#1E293B] bg-[#07090F] px-3 text-xs text-[#F1F5F9] sm:col-span-6"
                    >
                      <option value="true">Unwatched Only</option>
                      <option value="false">Already Watched</option>
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={rule.value}
                      onChange={(e) =>
                        setSmartRules((prev) =>
                          prev.map((x, idx) => (idx === rIdx ? { ...x, value: e.target.value } : x))
                        )
                      }
                      placeholder={
                        rule.field === 'recentDays'
                          ? '7'
                          : rule.field === 'maxDurationMin'
                          ? '100'
                          : 'e.g. Sci-Fi, 1990, movies'
                      }
                      className="h-9 rounded-lg border border-[#1E293B] bg-[#07090F] px-3 text-xs text-[#F1F5F9] sm:col-span-6"
                    />
                  )}
                  <button
                    type="button"
                    disabled={smartRules.length <= 1}
                    onClick={() => setSmartRules((prev) => prev.filter((_, idx) => idx !== rIdx))}
                    className="flex h-9 items-center justify-center rounded-lg border border-[#1E293B] text-[#94A3B8] hover:text-red-300 disabled:opacity-30 sm:col-span-1"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreator(false)}
              className="rounded-lg border border-[#1E293B] px-3.5 py-1.5 text-xs text-[#94A3B8] hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-[#2563EB] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
            >
              Create Collection
            </button>
          </div>
        </form>
      )}

      {tab === 'collections' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-2 lg:col-span-4">
            {resolvedCollections.length === 0 ? (
              <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-6 text-center">
                <FolderPlus size={26} className="mx-auto text-[#2563EB]" />
                <p className="mt-3 text-sm font-semibold text-[#F1F5F9]">No custom collections yet</p>
                <p className="mt-1 text-xs text-[#94A3B8]">
                  Create a playlist above or add items directly from any movie, show, or track.
                </p>
              </div>
            ) : (
              resolvedCollections.map((col) => (
                <div
                  key={col.id}
                  className={`flex items-center justify-between gap-2 rounded-xl border p-3.5 transition-colors ${
                    activeCollection?.id === col.id
                      ? 'border-[#2563EB] bg-[#161D2D]'
                      : 'border-[#1E293B] bg-[#111622] hover:border-[#334155]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedId(col.id);
                      setCollectionFilter('');
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center gap-2">
                      {col.kind === 'smart' ? (
                        <Sparkles size={14} className="shrink-0 text-[#F59E0B]" />
                      ) : (
                        <ListMusic size={14} className="shrink-0 text-[#38BDF8]" />
                      )}
                      <p className="truncate font-display text-sm font-semibold text-[#F1F5F9]">
                        {col.name}
                      </p>
                    </div>
                    <p className="mt-0.5 text-xs text-[#94A3B8]">
                      {col.items.length} items · {col.kind === 'smart' ? 'Smart Rule' : 'Playlist'}
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteCollection(col.id)}
                    aria-label={`Delete ${col.name}`}
                    className="rounded-lg p-1.5 text-[#94A3B8] hover:bg-red-950/50 hover:text-red-300"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))
            )}
          </div>

          <div className="lg:col-span-8">
            {activeCollection ? (
              <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-lg font-bold text-[#F1F5F9]">
                      {activeCollection.name}
                    </h2>
                    {activeCollection.description && (
                      <p className="text-xs text-[#94A3B8]">{activeCollection.description}</p>
                    )}
                    {activeCollection.items.length > 0 && (() => {
                      const totalBytes = activeCollection.items.reduce(
                        (sum, it) => sum + (it.sizeBytes || 0),
                        0
                      );
                      const watchedCount = activeCollection.items.filter((it) => {
                        const prog = progressMap[it.id];
                        return Boolean(
                          prog && prog.durationSec > 0 && prog.positionSec / prog.durationSec >= 0.85
                        );
                      }).length;
                      const pct = Math.round((watchedCount / activeCollection.items.length) * 100);
                      return (
                        <p className="mt-0.5 font-mono-data tabular-nums text-xs text-[#94A3B8]">
                          {activeCollection.items.length} items · {watchedCount} completed ({pct}%)
                          {totalBytes > 0 ? ` · ${formatBytes(totalBytes)}` : ''}
                        </p>
                      );
                    })()}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {activeCollection.items.length > 0 && (
                      <>
                        <div className="relative">
                          <Search
                            size={12}
                            className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[#64748B]"
                          />
                          <input
                            type="text"
                            value={collectionFilter}
                            onChange={(e) => setCollectionFilter(e.target.value)}
                            placeholder="Filter items..."
                            aria-label="Filter collection items"
                            className="h-8 w-36 rounded-lg border border-[#1E293B] bg-[#0A0D14] pl-7 pr-6 text-xs text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#2563EB] focus:outline-none sm:w-44"
                          />
                          {collectionFilter && (
                            <button
                              type="button"
                              onClick={() => setCollectionFilter('')}
                              aria-label="Clear filter"
                              className="absolute top-1/2 right-2 -translate-y-1/2 text-[#64748B] hover:text-white"
                            >
                              <X size={11} />
                            </button>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const q = collectionFilter.trim().toLowerCase();
                            const matching = q
                              ? activeCollection.items.filter(
                                  (it) =>
                                    it.title.toLowerCase().includes(q) ||
                                    (it.artist || '').toLowerCase().includes(q) ||
                                    String(it.year || '').includes(q)
                                )
                              : activeCollection.items;
                            const pool = matching.length > 0 ? matching : activeCollection.items;
                            if (onPlayCollectionQueue) {
                              onPlayCollectionQueue(pool, false);
                            } else if (pool[0]) {
                              onPlayMediaItem(pool[0]);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
                        >
                          <Play size={12} fill="currentColor" />
                          Play Queue
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const q = collectionFilter.trim().toLowerCase();
                            const matching = q
                              ? activeCollection.items.filter(
                                  (it) =>
                                    it.title.toLowerCase().includes(q) ||
                                    (it.artist || '').toLowerCase().includes(q) ||
                                    String(it.year || '').includes(q)
                                )
                              : activeCollection.items;
                            const pool = matching.length > 0 ? matching : activeCollection.items;
                            if (onPlayCollectionQueue) {
                              onPlayCollectionQueue(pool, true);
                            } else if (pool.length > 0) {
                              onPlayMediaItem(pool[Math.floor(Math.random() * pool.length)]);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#2563EB] hover:text-white whitespace-nowrap shrink-0"
                        >
                          <Shuffle size={12} />
                          Shuffle
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const lines = ['#EXTM3U', `#PLAYLIST:${activeCollection.name}`];
                            for (const it of activeCollection.items) {
                              const label = it.artist
                                ? `${it.artist} - ${getCleanMediaTitle(it)}`
                                : getCleanMediaTitle(it);
                              const streamHref = it.streamUrl.startsWith('http')
                                ? it.streamUrl
                                : `${window.location.origin}${it.streamUrl.startsWith('/') ? '' : '/'}${it.streamUrl}`;
                              lines.push(`#EXTINF:-1,${label}`);
                              lines.push(streamHref);
                            }
                            const blob = new Blob([lines.join('\n')], { type: 'audio/x-mpegurl;charset=utf-8' });
                            const url = URL.createObjectURL(blob);
                            const a = document.createElement('a');
                            a.href = url;
                            a.download = `${activeCollection.name.replace(/[^a-z0-9_-]+/gi, '_').toLowerCase() || 'collection'}.m3u`;
                            a.click();
                            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-white whitespace-nowrap shrink-0"
                        >
                          <Download size={12} />
                          Export M3U
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      disabled={cloningCol}
                      onClick={async () => {
                        setCloningCol(true);
                        try {
                          await onSaveCollection({
                            name: `${activeCollection.name} (Copy)`,
                            description: activeCollection.description,
                            kind: activeCollection.kind,
                            itemIds: activeCollection.kind === 'manual' ? [...(activeCollection.itemIds || [])] : [],
                            rules: activeCollection.kind === 'smart' ? [...(activeCollection.rules || [])] : [],
                          });
                        } finally {
                          setCloningCol(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#2563EB] hover:text-white disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <Copy size={12} />
                      {cloningCol ? 'Cloning...' : 'Clone'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await createShareLink({
                          targetType: 'collection',
                          targetId: activeCollection.id,
                          title: activeCollection.name,
                          ttlHours: 72,
                        });
                        const url = `${window.location.origin}/?share=${encodeURIComponent(res.share.token)}`;
                        setCollectionShareUrl(url);
                        navigator.clipboard?.writeText(url).catch(() => {});
                        setCopiedColShare(true);
                        window.setTimeout(() => setCopiedColShare(false), 2500);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 py-1.5 text-xs font-medium text-[#38BDF8] hover:border-[#38BDF8] whitespace-nowrap shrink-0"
                    >
                      {copiedColShare ? <Check size={13} /> : <Share2 size={13} />}
                      {copiedColShare ? 'Copied Guest Link' : 'Share 72h Link'}
                    </button>
                  </div>
                </div>

                {collectionShareUrl && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-[#1E293B] bg-[#07090F] px-3 py-2 text-xs">
                    <span className="font-mono-data truncate text-cyan-300">{collectionShareUrl}</span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(collectionShareUrl).catch(() => {});
                        setCopiedColShare(true);
                      }}
                      className="inline-flex shrink-0 items-center gap-1 text-[#94A3B8] hover:text-white"
                    >
                      <Copy size={12} /> Copy
                    </button>
                  </div>
                )}

                {activeCollection.items.length === 0 ? (
                  <p className="py-10 text-center text-xs text-[#94A3B8]">
                    This collection has no matching items yet.
                  </p>
                ) : (() => {
                  const q = collectionFilter.trim().toLowerCase();
                  const visibleItems = q
                    ? activeCollection.items.filter(
                        (it) =>
                          it.title.toLowerCase().includes(q) ||
                          (it.artist || '').toLowerCase().includes(q) ||
                          String(it.year || '').includes(q)
                      )
                    : activeCollection.items;
                  if (visibleItems.length === 0) {
                    return (
                      <p className="py-8 text-center text-xs text-[#94A3B8]">
                        No items match "{collectionFilter}".
                      </p>
                    );
                  }
                  return (
                    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
                      {visibleItems.map((item) => (
                        <div key={item.id} className="group relative text-left">
                          <button
                            type="button"
                            onClick={() => onPlayMediaItem(item)}
                            className="w-full text-left"
                          >
                            <div className="overflow-hidden rounded-xl border border-[#1E293B] bg-[#07090F]">
                              <MediaArtwork
                                src={item.artworkUrl}
                                alt={item.title}
                                kind={item.kind}
                                aspectClass={item.kind === 'cinema' ? 'aspect-video' : 'aspect-square'}
                              />
                            </div>
                            <p className="mt-2 truncate text-xs font-medium text-[#F1F5F9]">
                              {item.title}
                            </p>
                            <p className="truncate text-[11px] text-[#94A3B8]">
                              {item.artist || item.year || item.sourceLibrary}
                            </p>
                          </button>
                          {activeCollection.kind === 'manual' && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void onSaveCollection({
                                  id: activeCollection.id,
                                  name: activeCollection.name,
                                  description: activeCollection.description,
                                  kind: 'manual',
                                  itemIds: (activeCollection.itemIds || []).filter((id) => id !== item.id),
                                });
                              }}
                              title="Remove from Collection"
                              aria-label={`Remove ${item.title} from ${activeCollection.name}`}
                              className="absolute top-2 right-2 flex h-7 w-7 items-center justify-center rounded-full bg-black/75 text-[#CBD5E1] opacity-90 backdrop-blur-md transition-opacity hover:text-red-400 sm:opacity-0 sm:group-hover:opacity-100"
                            >
                              <X size={13} />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  );
                })()}
              </div>
            ) : (
              <div className="flex h-full min-h-[220px] items-center justify-center rounded-xl border border-[#1E293B] bg-[#111622] p-8 text-center text-xs text-[#94A3B8]">
                Select or create a collection to browse its items.
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'smart' && (
        <div className="space-y-8">
          {movieBoxsets.length > 0 && (
            <div className="space-y-6">
              {movieBoxsets.map((box) => (
                <section key={box.key} className="space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <Sparkles size={15} className="text-[#F59E0B]" />
                      <h2 className="font-display text-base font-bold text-[#F1F5F9]">
                        {box.name}
                      </h2>
                      <span className="font-mono-data text-xs text-[#94A3B8]">
                        · {box.items.length} films
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void onSaveCollection({
                          name: box.name,
                          description: 'Auto-saved from Movie Boxsets',
                          kind: 'manual',
                          itemIds: box.items.map((i) => i.id),
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] hover:border-[#2563EB] hover:text-white"
                    >
                      <Plus size={12} />
                      Save List
                    </button>
                  </div>
                  <div className="flex gap-4 overflow-x-auto pb-2 no-scrollbar">
                    {box.items.map((item) => (
                      <button
                        key={`${box.key}-${item.id}`}
                        type="button"
                        onClick={() => onPlayMediaItem(item)}
                        className="w-36 shrink-0 text-left group"
                      >
                        <div className="relative overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
                          <MediaArtwork
                            src={item.artworkUrl || item.thumbUrl}
                            alt={getCleanMediaTitle(item)}
                            kind="cinema"
                            aspectClass="aspect-[2/3]"
                          />
                          <div className="absolute right-2 bottom-2 flex h-8 w-8 items-center justify-center rounded-full bg-[#2563EB] text-white opacity-0 transition-opacity group-hover:opacity-100">
                            <Play size={13} fill="currentColor" />
                          </div>
                        </div>
                        <p className="mt-1.5 truncate text-xs font-medium text-[#F1F5F9]">
                          {getCleanMediaTitle(item)}
                        </p>
                        {item.year && (
                          <p className="font-mono-data text-[11px] text-[#94A3B8]">{item.year}</p>
                        )}
                      </button>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}

          {autoSmartCollections.length === 0 && movieBoxsets.length === 0 ? (
            <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-10 text-center text-xs text-[#94A3B8]">
              Refresh metadata in Movies, TV, or Music to populate automatic boxsets and genre collections.
            </div>
          ) : (
            autoSmartCollections.map(({ genre, items }) => (
              <section key={genre} className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Layers size={15} className="text-[#38BDF8]" />
                    <h2 className="font-display text-base font-bold text-[#F1F5F9]">
                      {genre}
                    </h2>
                    <span className="font-mono-data text-xs text-[#94A3B8]">
                      · {items.length}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await onSaveCollection({
                        name: `${genre} Mix`,
                        description: `Auto-saved from ${genre} genre`,
                        kind: 'manual',
                        itemIds: items.map((i) => i.id),
                      });
                      setSavedGenreKey(genre);
                      window.setTimeout(() => setSavedGenreKey((cur) => (cur === genre ? null : cur)), 2500);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#111622] px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] hover:border-[#2563EB] hover:text-white"
                  >
                    {savedGenreKey === genre ? <Check size={12} className="text-emerald-400" /> : <Plus size={12} />}
                    {savedGenreKey === genre ? 'Saved' : 'Save List'}
                  </button>
                </div>
                <div className="flex gap-4 overflow-x-auto pb-2 no-scrollbar">
                  {items.slice(0, 12).map((item) => (
                    <button
                      key={`${genre}-${item.id}`}
                      type="button"
                      onClick={() => onPlayMediaItem(item)}
                      className="w-40 shrink-0 text-left group"
                    >
                      <div className="relative overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
                        <MediaArtwork
                          src={item.artworkUrl}
                          alt={item.title}
                          kind={item.kind}
                          aspectClass={item.kind === 'cinema' ? 'aspect-video' : 'aspect-[3/4]'}
                        />
                        <div className="absolute right-2 bottom-2 flex h-8 w-8 items-center justify-center rounded-full bg-[#2563EB] text-white opacity-0 transition-opacity group-hover:opacity-100">
                          <Play size={13} fill="currentColor" />
                        </div>
                      </div>
                      <p className="mt-1.5 truncate text-xs font-medium text-[#F1F5F9]">
                        {item.title}
                      </p>
                    </button>
                  ))}
                </div>
              </section>
            ))
          )}
        </div>
      )}

      {tab === 'watchlist' && (
        <div className="space-y-5">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!watchTitle.trim()) return;
              const next = await addToWatchlist({
                title: watchTitle.trim(),
                mediaType: watchType,
                year: watchYear.trim() || undefined,
                status: 'planned',
              });
              setWatchlist(next);
              setWatchTitle('');
              setWatchYear('');
            }}
            className="grid grid-cols-1 gap-2.5 rounded-xl border border-[#1E293B] bg-[#111622] p-4 sm:grid-cols-12"
          >
            <input
              type="text"
              required
              value={watchTitle}
              onChange={(e) => setWatchTitle(e.target.value)}
              placeholder="Title you plan to watch or download..."
              className="h-9 rounded-lg border border-[#1E293B] bg-[#07090F] px-3 text-xs text-[#F1F5F9] sm:col-span-6"
            />
            <select
              aria-label="Media Type"
              value={watchType}
              onChange={(e) => setWatchType(e.target.value as 'movie' | 'tv' | 'anime')}
              className="h-9 rounded-lg border border-[#1E293B] bg-[#07090F] px-2.5 text-xs text-[#F1F5F9] sm:col-span-2"
            >
              <option value="movie">Movie</option>
              <option value="tv">TV Series</option>
              <option value="anime">Anime</option>
            </select>
            <input
              type="text"
              value={watchYear}
              onChange={(e) => setWatchYear(e.target.value)}
              placeholder="Year"
              className="h-9 rounded-lg border border-[#1E293B] bg-[#07090F] px-3 font-mono-data text-xs text-[#F1F5F9] sm:col-span-2"
            />
            <button
              type="submit"
              className="inline-flex h-9 items-center justify-center gap-1 rounded-lg bg-[#EC4899] px-3 text-xs font-semibold text-white hover:bg-[#DB2777] sm:col-span-2"
            >
              <BookmarkPlus size={13} /> Add
            </button>
          </form>

          {watchlist.length === 0 ? (
            <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-10 text-center text-xs text-[#94A3B8]">
              Your Watchlist is empty. Add upcoming movies or missing episodes above.
            </div>
          ) : (
            <div className="divide-y divide-[#1E293B] overflow-hidden rounded-xl border border-[#1E293B] bg-[#111622]">
              {watchlist.map((entry) => (
                <div key={entry.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-[#F1F5F9]">
                      {entry.title} {entry.year ? `(${entry.year})` : ''}
                    </p>
                    <p className="font-mono-data text-[11px] uppercase text-[#94A3B8]">
                      {entry.mediaType} · {entry.status}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {onSendToGrabber && (
                      <button
                        type="button"
                        onClick={() => onSendToGrabber(entry.title)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#0A0D14] px-3 py-1.5 text-xs font-medium text-[#38BDF8] hover:border-[#38BDF8]"
                      >
                        <DownloadCloud size={12} /> Send to Grabber
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        const next = await removeFromWatchlist(entry.id);
                        setWatchlist(next);
                      }}
                      className="rounded-lg border border-[#1E293B] p-1.5 text-[#94A3B8] hover:text-rose-400"
                      aria-label={`Remove ${entry.title}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'offline' && (
        <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E293B] pb-4">
            <div className="flex items-center gap-2.5">
              <HardDriveDownload size={18} className="text-[#10B981]" />
              <div>
                <h2 className="font-display text-sm font-bold text-[#F1F5F9]">
                  Offline Cached Media ({offlineList.length} files · {formatBytes(totalOfflineBytes)})
                </h2>
                <p className="text-xs text-[#94A3B8]">
                  Pinned inside browser Cache Storage for playback without server connectivity.
                </p>
              </div>
            </div>
            {offlineList.length > 0 && (
              <button
                type="button"
                onClick={onClearOffline}
                className="rounded-lg border border-red-500/30 bg-red-950/30 px-3 py-1.5 text-xs font-medium text-red-200 hover:bg-red-950/50"
              >
                Clear Offline Cache
              </button>
            )}
          </div>

          {offlineList.length === 0 ? (
            <p className="py-10 text-center text-xs text-[#94A3B8]">
              No offline media pinned yet. Click &quot;Save Offline&quot; on any movie, track, or book.
            </p>
          ) : (
            <div className="divide-y divide-[#1E293B]">
              {offlineList.map((entry) => {
                const matchedItem = itemMap.get(entry.id);
                return (
                  <div
                    key={entry.id}
                    className="flex items-center justify-between gap-4 py-3"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <MediaArtwork
                        src={entry.artworkUrl}
                        alt={entry.title}
                        kind={entry.kind}
                        className="h-11 w-11 shrink-0 rounded-lg border border-[#1E293B]"
                        iconSize={16}
                      />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-[#F1F5F9]">
                          {entry.title}
                        </p>
                        <p className="font-mono-data text-xs text-[#94A3B8]">
                          {entry.kind} · {formatBytes(entry.sizeBytes)}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {matchedItem && (
                        <button
                          type="button"
                          onClick={() => onPlayMediaItem(matchedItem)}
                          className="rounded-lg bg-[#2563EB] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1D4ED8]"
                        >
                          Open
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onUnpinOffline(entry.id)}
                        aria-label={`Remove ${entry.title} from offline storage`}
                        className="rounded-lg border border-[#1E293B] p-1.5 text-[#94A3B8] hover:text-red-300"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
