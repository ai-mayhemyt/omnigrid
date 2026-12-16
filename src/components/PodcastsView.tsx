import React, { useMemo, useState } from 'react';
import {
  Bookmark,
  Check,
  Download,
  DownloadCloud,
  Pause,
  Play,
  Plus,
  Podcast,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  Zap,
} from 'lucide-react';
import {
  BridgeSettings,
  MediaItem,
  PodcastEpisode,
  PodcastFeed,
} from '../types/omnigrid';
import {
  deletePodcastFeed,
  grabMedia,
  refreshPodcastFeed,
  subscribePodcastFeed,
} from '../services/bridge';
import { formatDuration } from '../utils/format';

interface PodcastsViewProps {
  feeds: PodcastFeed[];
  activeAudioId?: string;
  isPlaying: boolean;
  bridgeSettings: BridgeSettings;
  silenceSkip?: boolean;
  onToggleSilenceSkip?: () => void;
  onFeedsChange: (feeds: PodcastFeed[]) => void;
  onPlayEpisode: (feed: PodcastFeed, episode: PodcastEpisode, startSec?: number) => void;
  onPlayQueue?: (feed: PodcastFeed, episodes: PodcastEpisode[]) => void;
  onTogglePlay: () => void;
}

interface ParsedChapter {
  label: string;
  sec: number;
  timeText: string;
}

function parsePodcastChapters(description?: string): ParsedChapter[] {
  if (!description) return [];
  const results: ParsedChapter[] = [];
  const regex = /(?:^|\s|\(|\[)(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:\)|\])?\s*[-–:]?\s*([^\n\r<]{2,48})?/gm;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(description)) !== null && results.length < 16) {
    const hrs = m[1] ? Number(m[1]) : 0;
    const mins = Number(m[2]);
    const secs = Number(m[3]);
    if (mins >= 60 || secs >= 60) continue;
    const total = hrs * 3600 + mins * 60 + secs;
    const timeText = m[1] ? `${m[1]}:${m[2]}:${m[3]}` : `${m[2]}:${m[3]}`;
    const rawLabel = (m[4] || '').trim().replace(/^[-–:\s]+/, '').slice(0, 32);
    if (!results.some((r) => r.sec === total)) {
      results.push({ label: rawLabel || 'Chapter', sec: total, timeText });
    }
  }
  return results;
}

const SUGGESTED_RSS_FEEDS = [
  {
    name: 'Changelog Podcasts',
    url: 'https://changelog.com/podcast/feed',
  },
  {
    name: 'Syntax.fm',
    url: 'https://feed.syntax.fm/rss',
  },
  {
    name: 'Darknet Diaries',
    url: 'https://feeds.megaphone.fm/darknetdiaries',
  },
];

export const PodcastsView: React.FC<PodcastsViewProps> = ({
  feeds,
  activeAudioId,
  isPlaying,
  bridgeSettings,
  silenceSkip = false,
  onToggleSilenceSkip,
  onFeedsChange,
  onPlayEpisode,
  onPlayQueue,
  onTogglePlay,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(feeds[0]?.id || null);
  const [feedUrl, setFeedUrl] = useState('');
  const [episodeSearch, setEpisodeSearch] = useState('');
  const [hidePlayed, setHidePlayed] = useState(false);
  const [playedIds, setPlayedIds] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem('omnigrid_podcast_played_v1');
      return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  });
  const [busy, setBusy] = useState(false);
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [importingOpml, setImportingOpml] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [grabStatus, setGrabStatus] = useState<string | null>(null);
  const opmlInputRef = React.useRef<HTMLInputElement | null>(null);

  const activeFeed = feeds.find((f) => f.id === selectedId) || feeds[0] || null;

  const filteredEpisodes = useMemo(() => {
    if (!activeFeed) return [];
    const q = episodeSearch.trim().toLowerCase();
    return activeFeed.episodes.filter((ep) => {
      if (hidePlayed && playedIds[ep.id]) return false;
      if (!q) return true;
      return (
        ep.title.toLowerCase().includes(q) ||
        (ep.description || '').toLowerCase().includes(q)
      );
    });
  }, [activeFeed, episodeSearch, hidePlayed, playedIds]);

  const toggleEpisodePlayed = (epId: string) => {
    setPlayedIds((prev) => {
      const next = { ...prev, [epId]: !prev[epId] };
      if (!next[epId]) delete next[epId];
      try {
        localStorage.setItem('omnigrid_podcast_played_v1', JSON.stringify(next));
      } catch {
        // ignore storage quota
      }
      return next;
    });
  };

  const unplayedEpisodes = useMemo(
    () => (activeFeed ? activeFeed.episodes.filter((ep) => !playedIds[ep.id]) : []),
    [activeFeed, playedIds]
  );

  const handleToggleAllShowPlayed = () => {
    if (!activeFeed || activeFeed.episodes.length === 0) return;
    const allMarked = unplayedEpisodes.length === 0;
    setPlayedIds((prev) => {
      const next = { ...prev };
      for (const ep of activeFeed.episodes) {
        if (allMarked) delete next[ep.id];
        else next[ep.id] = true;
      }
      try {
        localStorage.setItem('omnigrid_podcast_played_v1', JSON.stringify(next));
      } catch {
        // ignore storage quota
      }
      return next;
    });
  };

  const handleRefreshAll = async () => {
    if (feeds.length === 0) return;
    setRefreshingAll(true);
    setError(null);
    try {
      let latest = feeds;
      for (const feed of feeds) {
        latest = await refreshPodcastFeed(feed.id);
      }
      onFeedsChange(latest);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed refreshing feeds.');
    } finally {
      setRefreshingAll(false);
    }
  };

  const handleSubscribe = async (urlToAdd: string) => {
    const clean = urlToAdd.trim();
    if (!clean) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await subscribePodcastFeed(clean);
      onFeedsChange(updated);
      if (updated[0]) setSelectedId(updated[0].id);
      setFeedUrl('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to subscribe to RSS feed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRefresh = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      const updated = await refreshPodcastFeed(id);
      onFeedsChange(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed refreshing podcast.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    const updated = await deletePodcastFeed(id);
    onFeedsChange(updated);
    if (selectedId === id) setSelectedId(updated[0]?.id || null);
  };

  const handleDownloadEpisode = async (ep: PodcastEpisode) => {
    setGrabStatus(null);
    try {
      await grabMedia(bridgeSettings, {
        url: ep.audioUrl,
        mode: 'audio',
        target_library: 'music',
        format_preset: 'audio-mp3',
        options: {
          title: ep.title,
          target_library: 'music',
          destination: 'music',
        },
      });
      setGrabStatus(`Queued "${ep.title}" for server download → Music library.`);
    } catch (err) {
      setGrabStatus(err instanceof Error ? err.message : 'Unable to queue podcast episode download.');
    }
  };

  const handleExportOpml = () => {
    if (feeds.length === 0) return;
    const escapeAttr = (v: string) =>
      v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const outlines = feeds
      .map(
        (f) =>
          `      <outline type="rss" text="${escapeAttr(f.title)}" title="${escapeAttr(f.title)}" xmlUrl="${escapeAttr(f.feedUrl)}" />`
      )
      .join('\n');
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">\n  <head>\n    <title>OmniGrid Podcast Subscriptions</title>\n    <dateCreated>${new Date().toUTCString()}</dateCreated>\n  </head>\n  <body>\n${outlines}\n  </body>\n</opml>\n`;
    const blob = new Blob([xml], { type: 'text/x-opml+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'omnigrid-podcasts.opml';
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setGrabStatus(`Exported ${feeds.length} podcast subscription${feeds.length === 1 ? '' : 's'} to OPML.`);
  };

  const handleImportOpmlFile = async (file: File) => {
    setImportingOpml(true);
    setError(null);
    setGrabStatus(null);
    try {
      const text = await file.text();
      const doc = new DOMParser().parseFromString(text, 'text/xml');
      const outlines = Array.from(doc.querySelectorAll('outline'));
      const urls = Array.from(
        new Set(
          outlines
            .map((el) => (el.getAttribute('xmlUrl') || el.getAttribute('xmlurl') || '').trim())
            .filter((u) => /^https?:\/\//i.test(u))
        )
      );
      if (urls.length === 0) {
        setError('No RSS feed URLs (xmlUrl) found in that OPML file.');
        return;
      }
      const existing = new Set(feeds.map((f) => f.feedUrl.trim().toLowerCase()));
      let added = 0;
      let latest = feeds;
      for (const u of urls) {
        if (existing.has(u.toLowerCase())) continue;
        try {
          latest = await subscribePodcastFeed(u);
          existing.add(u.toLowerCase());
          added += 1;
        } catch {
          // continue importing remaining feeds cleanly
        }
      }
      onFeedsChange(latest);
      if (latest[0] && !selectedId) setSelectedId(latest[0].id);
      setGrabStatus(
        added > 0
          ? `Imported ${added} new podcast feed${added === 1 ? '' : 's'} from ${file.name}.`
          : `All ${urls.length} feed${urls.length === 1 ? '' : 's'} in ${file.name} are already subscribed.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to parse OPML file.');
    } finally {
      setImportingOpml(false);
    }
  };

  return (
    <div className="space-y-6 pb-10">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F1F5F9]">
            Podcasts & RSS Audio Feeds
          </h1>
          <p className="text-sm text-[#94A3B8]">
            Subscribe to any RSS 2.0 podcast feed, stream in the global Audio Dock, or download episodes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={opmlInputRef}
            type="file"
            accept=".opml,.xml"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImportOpmlFile(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={importingOpml || busy}
            onClick={() => opmlInputRef.current?.click()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs font-medium text-[#CBD5E1] hover:border-[#06B6D4] hover:text-white disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Upload size={13} />
            {importingOpml ? 'Importing...' : 'Import OPML'}
          </button>
          {feeds.length > 0 && (
            <button
              type="button"
              onClick={handleExportOpml}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs font-medium text-[#CBD5E1] hover:border-[#06B6D4] hover:text-white whitespace-nowrap shrink-0"
            >
              <Download size={13} />
              Export OPML
            </button>
          )}
          {feeds.length > 0 && (
            <button
              type="button"
              disabled={refreshingAll || busy}
              onClick={() => void handleRefreshAll()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs font-medium text-[#CBD5E1] hover:border-[#06B6D4] hover:text-white disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw size={13} className={refreshingAll ? 'animate-spin' : ''} />
              {refreshingAll ? 'Syncing All...' : 'Refresh All'}
            </button>
          )}
          {onToggleSilenceSkip && (
            <button
              type="button"
              onClick={onToggleSilenceSkip}
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium whitespace-nowrap ${
                silenceSkip
                  ? 'border-[#06B6D4] bg-[#06B6D4]/20 text-[#22D3EE]'
                  : 'border-[#1E293B] bg-[#111622] text-[#CBD5E1] hover:text-white'
              }`}
              title="Automatically speed past quiet pauses during podcasts"
            >
              <Zap size={13} />
              Silence Skip: {silenceSkip ? 'ON' : 'OFF'}
            </button>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSubscribe(feedUrl);
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <input
              type="url"
              required
              value={feedUrl}
              onChange={(e) => setFeedUrl(e.target.value)}
              placeholder="Paste RSS feed URL (https://...)"
              className="h-9 w-64 rounded-lg border border-[#1E293B] bg-[#111622] px-3 text-xs text-[#F1F5F9]"
            />
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#06B6D4] px-3.5 text-xs font-semibold text-[#07090F] hover:bg-[#22D3EE] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Plus size={14} />
              {busy ? 'Loading...' : 'Subscribe'}
            </button>
          </form>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-950/30 px-4 py-3 text-xs text-red-200">
          {error}
        </div>
      )}
      {grabStatus && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/30 px-4 py-3 text-xs text-emerald-200">
          {grabStatus}
        </div>
      )}

      {feeds.length === 0 ? (
        <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-10 text-center space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#06B6D4]/15 text-[#06B6D4]">
            <Podcast size={24} />
          </div>
          <div>
            <h2 className="font-display text-lg font-semibold text-[#F1F5F9]">
              No podcast subscriptions yet
            </h2>
            <p className="mt-1 text-xs text-[#94A3B8]">
              Paste any RSS feed URL above or subscribe to one of these open feeds:
            </p>
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            {SUGGESTED_RSS_FEEDS.map((s) => (
              <button
                key={s.url}
                type="button"
                disabled={busy}
                onClick={() => handleSubscribe(s.url)}
                className="rounded-lg border border-[#1E293B] bg-[#07090F] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#06B6D4] hover:text-white"
              >
                + {s.name}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Feed List */}
          <div className="space-y-2 lg:col-span-4">
            {feeds.map((feed) => (
              <div
                key={feed.id}
                className={`flex items-center justify-between gap-3 rounded-xl border p-3 transition-colors ${
                  activeFeed?.id === feed.id
                    ? 'border-[#06B6D4] bg-[#161D2D]'
                    : 'border-[#1E293B] bg-[#111622] hover:border-[#334155]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setSelectedId(feed.id)}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                  {feed.artworkUrl ? (
                    <img
                      src={feed.artworkUrl}
                      alt={feed.title}
                      className="h-12 w-12 shrink-0 rounded-lg object-cover border border-[#1E293B]"
                    />
                  ) : (
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-[#07090F] text-[#06B6D4]">
                      <Podcast size={18} />
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="truncate font-display text-sm font-semibold text-[#F1F5F9]">
                      {feed.title}
                    </p>
                    <p className="truncate text-xs text-[#94A3B8]">
                      {feed.author} · {feed.episodes.length} eps
                    </p>
                  </div>
                </button>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleRefresh(feed.id)}
                    aria-label={`Refresh ${feed.title}`}
                    className="rounded-md p-1.5 text-[#94A3B8] hover:text-white"
                  >
                    <RefreshCw size={13} className={busy ? 'animate-spin' : ''} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(feed.id)}
                    aria-label={`Unsubscribe ${feed.title}`}
                    className="rounded-md p-1.5 text-[#94A3B8] hover:text-red-300"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Episode List */}
          <div className="lg:col-span-8">
            {activeFeed && (
              <div className="rounded-xl border border-[#1E293B] bg-[#111622] p-5 space-y-4">
                <div className="flex items-start gap-4 border-b border-[#1E293B] pb-4">
                  {activeFeed.artworkUrl && (
                    <img
                      src={activeFeed.artworkUrl}
                      alt={activeFeed.title}
                      className="h-20 w-20 shrink-0 rounded-xl border border-[#1E293B] object-cover"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <h2 className="font-display text-lg font-bold text-[#F1F5F9]">
                          {activeFeed.title}
                        </h2>
                        <p className="text-xs text-[#06B6D4]">
                          {activeFeed.author}
                          <span className="font-mono-data tabular-nums text-[#94A3B8]">
                            {' '}· {unplayedEpisodes.length} of {activeFeed.episodes.length} unplayed
                          </span>
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {unplayedEpisodes.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              if (onPlayQueue) {
                                onPlayQueue(activeFeed, unplayedEpisodes);
                              } else {
                                onPlayEpisode(activeFeed, unplayedEpisodes[0]);
                              }
                            }}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#06B6D4] px-3 text-xs font-semibold text-[#07090F] hover:bg-[#22D3EE] whitespace-nowrap"
                          >
                            <Play size={12} fill="currentColor" />
                            Play Unplayed ({unplayedEpisodes.length})
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={handleToggleAllShowPlayed}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#07090F] px-3 text-xs font-medium text-[#CBD5E1] hover:border-[#06B6D4] hover:text-white whitespace-nowrap"
                        >
                          <Check size={12} />
                          {unplayedEpisodes.length === 0 ? 'Reset All Unplayed' : 'Mark All Played'}
                        </button>
                      </div>
                    </div>
                    {activeFeed.description && (
                      <p className="mt-1.5 line-clamp-2 text-xs text-[#94A3B8]">
                        {activeFeed.description}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="relative min-w-[200px] flex-1">
                    <Search
                      size={13}
                      className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[#94A3B8]"
                    />
                    <input
                      type="search"
                      value={episodeSearch}
                      onChange={(e) => setEpisodeSearch(e.target.value)}
                      placeholder="Filter episodes in this show..."
                      className="h-8 w-full rounded-lg border border-[#1E293B] bg-[#07090F] pr-3 pl-8 text-xs text-[#F1F5F9] placeholder:text-[#64748B]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setHidePlayed((v) => !v)}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium whitespace-nowrap ${
                      hidePlayed
                        ? 'border-[#06B6D4] bg-[#06B6D4]/20 text-[#22D3EE]'
                        : 'border-[#1E293B] bg-[#07090F] text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    <Check size={12} />
                    {hidePlayed ? 'Hiding Played' : 'Hide Played'}
                  </button>
                </div>

                <div className="divide-y divide-[#1E293B] max-h-[60vh] overflow-y-auto pr-1">
                  {filteredEpisodes.length === 0 ? (
                    <p className="py-10 text-center text-xs text-[#94A3B8]">
                      No episodes match your current filter.
                    </p>
                  ) : filteredEpisodes.map((ep) => {
                    const isActive = activeAudioId === ep.id;
                    const isPlayed = Boolean(playedIds[ep.id]);
                    const chapters = parsePodcastChapters(ep.description);
                    return (
                      <div key={ep.id} className={`flex flex-col gap-2 py-3 ${isPlayed ? 'opacity-60' : ''}`}>
                        <div className="flex items-center justify-between gap-4">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-[#F1F5F9]">{ep.title}</p>
                            <p className="mt-0.5 text-xs text-[#94A3B8]">
                              {ep.pubDate ? ep.pubDate.slice(0, 16) : 'Recent'}
                              {ep.durationSec ? ` · ${formatDuration(ep.durationSec)}` : ''}
                              {isPlayed ? ' · Played' : ''}
                            </p>
                            {ep.description && (
                              <p className="mt-1 line-clamp-1 text-[11px] text-[#94A3B8]/80">
                                {ep.description}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => toggleEpisodePlayed(ep.id)}
                              title={isPlayed ? 'Mark Episode Unplayed' : 'Mark Episode Played'}
                              aria-label={isPlayed ? `Mark ${ep.title} unplayed` : `Mark ${ep.title} played`}
                              className={`flex h-8 w-8 items-center justify-center rounded-lg border transition-colors ${
                                isPlayed
                                  ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
                                  : 'border-[#1E293B] bg-[#07090F] text-[#94A3B8] hover:text-white'
                              }`}
                            >
                              <Check size={13} strokeWidth={2.5} />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (isActive) onTogglePlay();
                                else onPlayEpisode(activeFeed, ep);
                              }}
                              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#06B6D4] px-3 text-xs font-semibold text-[#07090F] hover:bg-[#22D3EE]"
                            >
                              {isActive && isPlaying ? <Pause size={13} /> : <Play size={13} />}
                              {isActive && isPlaying ? 'Pause' : 'Play'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadEpisode(ep)}
                              title="Download episode to OmniGrid Server Music folder"
                              aria-label={`Download ${ep.title} to server`}
                              className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#07090F] text-[#94A3B8] hover:border-[#06B6D4] hover:text-white"
                            >
                              <DownloadCloud size={14} />
                            </button>
                          </div>
                        </div>
                        {chapters.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 pl-0.5">
                            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[#06B6D4]">
                              <Bookmark size={10} />
                              Chapters:
                            </span>
                            {chapters.map((ch) => (
                              <button
                                key={`${ep.id}_${ch.sec}`}
                                type="button"
                                onClick={() => onPlayEpisode(activeFeed, ep, ch.sec)}
                                className="rounded border border-[#1E293B] bg-[#07090F] px-2 py-0.5 font-mono-data text-[10px] text-[#CBD5E1] hover:border-[#06B6D4] hover:text-white"
                              >
                                {ch.timeText} {ch.label}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export function podcastEpisodeToMediaItem(feed: PodcastFeed, ep: PodcastEpisode): MediaItem {
  return {
    id: ep.id,
    kind: 'audiobook',
    sourceLibrary: 'podcasts',
    filename: `${ep.title}.mp3`,
    extension: '.mp3',
    relativePath: `${feed.title}/${ep.title}`,
    sizeBytes: 0,
    modifiedAt: ep.pubDate || new Date().toISOString(),
    title: ep.title,
    artist: feed.author,
    album: feed.title,
    description: ep.description,
    streamUrl: ep.audioUrl,
    artworkUrl: ep.artworkUrl || feed.artworkUrl,
  };
}
